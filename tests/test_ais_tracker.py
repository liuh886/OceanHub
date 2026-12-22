#!/usr/bin/env python3
"""Offline unit tests for scripts/ais_tracker.py (stdlib unittest only)."""
from __future__ import annotations

import contextlib
import io
import json
import sqlite3
import struct
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import ais_tracker  # noqa: E402


def xor_bytes(payload: bytes, mask: int = 0x55) -> bytes:
    return bytes(b ^ mask for b in payload)


def encode_current(sog: float, lon: float, lat: float, trailing: bytes = b"") -> bytes:
    return (
        struct.pack(">h", int(round(sog * 10)))
        + struct.pack(">i", int(round(lon * 600000)))
        + struct.pack(">i", int(round(lat * 600000)))
        + trailing
    )


def encode_track(records: list[tuple[int, float, float, float, float]]) -> bytes:
    chunks = []
    for ts, lon, lat, cog, sog in records:
        chunks.append(struct.pack(">I", ts))
        chunks.append(xor_bytes(struct.pack(">i", int(round(lon * 600000)))))
        chunks.append(xor_bytes(struct.pack(">i", int(round(lat * 600000)))))
        chunks.append(xor_bytes(struct.pack(">H", int(round(cog * 10)))))
        chunks.append(xor_bytes(struct.pack(">H", int(round(sog * 10)))))
    return b"".join(chunks)


class ParseCurrentLocationTests(unittest.TestCase):
    def test_decodes_ml3_payload(self) -> None:
        data = encode_current(12.3, 115.5, -7.25, trailing=b"\x00" * 9)
        point = ais_tracker.parse_current_location(data)
        self.assertEqual(
            point,
            {"lat": -7.25, "lon": 115.5, "sog": 12.3, "cog": None},
        )

    def test_rejects_short_zero_and_out_of_range(self) -> None:
        self.assertIsNone(ais_tracker.parse_current_location(b"\x00" * 9))
        self.assertIsNone(ais_tracker.parse_current_location(encode_current(0.0, 0.0, 0.0)))
        self.assertIsNone(ais_tracker.parse_current_location(encode_current(1.0, 181.0, 10.0)))
        self.assertIsNone(ais_tracker.parse_current_location(encode_current(1.0, 10.0, -91.0)))


class ParseTrackTests(unittest.TestCase):
    def test_decodes_sorts_dedupes_and_filters(self) -> None:
        ts = 1_700_000_000
        data = encode_track(
            [
                (ts + 60, 116.5, -7.5, 101.4, 4.7),
                (ts, 115.25, 30.5, 45.0, 2.0),
                # Same timestamp as first point: later point should win.
                (ts + 60, 116.75, -7.25, 102.0, 5.5),
                (ts + 120, 0.0, 0.0, 0.0, 0.0),  # filtered invalid coordinate
                (ts + 180, 200.0, 10.0, 0.0, 0.0),  # filtered out of range
            ]
        ) + b"\x01\x02\x03\x04\x05"  # trailing partial record ignored

        points = ais_tracker.parse_track(data)
        self.assertEqual(len(points), 2)
        expected_ts = [
            datetime.fromtimestamp(t, timezone.utc).isoformat(timespec="seconds")
            for t in (ts, ts + 60)
        ]
        self.assertEqual([p["observed_at"] for p in points], expected_ts)
        self.assertEqual(points[0]["lat"], 30.5)
        self.assertEqual(points[0]["lon"], 115.25)
        self.assertEqual(points[0]["cog"], 45.0)
        self.assertEqual(points[0]["sog"], 2.0)
        self.assertEqual(points[1]["lat"], -7.25)
        self.assertEqual(points[1]["lon"], 116.75)
        self.assertEqual(points[1]["cog"], 102.0)
        self.assertEqual(points[1]["sog"], 5.5)

    def test_short_payload_returns_empty(self) -> None:
        self.assertEqual(ais_tracker.parse_track(b""), [])
        self.assertEqual(ais_tracker.parse_track(b"\x00" * 15), [])


class SplitTrackSegmentsTests(unittest.TestCase):
    def test_splits_on_gap_over_12h_and_drops_singletons(self) -> None:
        base = datetime(2026, 1, 1, tzinfo=timezone.utc)

        def row(hours: float, lon: float, lat: float):
            return {
                "observed_at": (base + timedelta(hours=hours)).isoformat(timespec="seconds"),
                "lon": lon,
                "lat": lat,
            }

        points = [
            row(0, 1.234567, 2.345678),
            row(1, 1.234567, 2.345678),  # duplicate coordinate skipped
            row(2, 1.3, 2.4),
            row(15, 1.4, 2.5),  # 13h gap -> new segment
            row(27, 1.5, 2.6),  # exactly 12h after previous -> same segment
            row(40, 1.6, 2.7),  # 13h gap -> singleton segment dropped
        ]
        segments = ais_tracker.split_track_segments(points)
        self.assertEqual(
            segments,
            [
                [[1.23457, 2.34568], [1.3, 2.4]],
                [[1.4, 2.5], [1.5, 2.6]],
            ],
        )

        # A rows-from-SQLite connection must work too.
        conn = sqlite3.connect(":memory:")
        conn.row_factory = sqlite3.Row
        conn.execute("CREATE TABLE p(observed_at TEXT, lon REAL, lat REAL)")
        for point in points:
            conn.execute(
                "INSERT INTO p VALUES (?,?,?)",
                (point["observed_at"], point["lon"], point["lat"]),
            )
        sqlite_points = conn.execute("SELECT * FROM p ORDER BY observed_at").fetchall()
        self.assertEqual(ais_tracker.split_track_segments(sqlite_points), segments)
        # Custom gap threshold: lower threshold splits the 12h interval too,
        # leaving only the first 2-point segment.
        six_hour = ais_tracker.split_track_segments(points, max_gap_hours=6.0)
        self.assertEqual(six_hour, [[[1.23457, 2.34568], [1.3, 2.4]]])


class DetailPageTests(unittest.TestCase):
    def _page(self, djson: dict) -> str:
        raw = json.dumps(djson).replace("'", "&#39;")
        return (
            "<html><div id=\"djson\" data-json='"
            + raw
            + "'></div><meta name=\"description\" content=\"Vessel IMO 9441532\"></html>"
        )

    def test_parses_valid_and_rejects_nan_or_zero(self) -> None:
        page = self._page(
            {"ship_lat": 12.5, "ship_lon": 56.25, "mmsi": 123456789, "ship_sog": 4.2}
        )
        parsed = ais_tracker.parse_detail_page(page, "2026-01-01T00:00:00+00:00")
        self.assertIsNotNone(parsed)
        self.assertEqual(parsed["mmsi"], "123456789")
        self.assertEqual(parsed["imo"], "9441532")
        self.assertEqual(parsed["lat"], 12.5)
        self.assertEqual(parsed["lon"], 56.25)

        self.assertIsNone(
            ais_tracker.parse_detail_page(
                self._page({"ship_lat": float("nan"), "ship_lon": 56.25}),
                "2026-01-01T00:00:00+00:00",
            )
        )
        self.assertIsNone(
            ais_tracker.parse_detail_page(
                self._page({"ship_lat": 0, "ship_lon": 0}),
                "2026-01-01T00:00:00+00:00",
            )
        )


class ActivityStatusTests(unittest.TestCase):
    def test_standby_threshold_is_strictly_over_28_days(self) -> None:
        as_of = datetime(2026, 12, 22, 0, 0, tzinfo=timezone.utc)
        just_under = (as_of - timedelta(days=27, hours=23)).isoformat(timespec="seconds")
        exactly = (as_of - timedelta(days=28)).isoformat(timespec="seconds")
        over = (as_of - timedelta(days=28, minutes=1)).isoformat(timespec="seconds")
        self.assertEqual(ais_tracker.vessel_activity_status(just_under, as_of), ("active", 27.96))
        self.assertEqual(ais_tracker.vessel_activity_status(exactly, as_of), ("active", 28.0))
        self.assertEqual(ais_tracker.vessel_activity_status(over, as_of), ("suspected_standby", 28.0))
        self.assertEqual(ais_tracker.vessel_activity_status(None, as_of), ("unknown", None))
        self.assertEqual(ais_tracker.vessel_activity_status("not-a-date", as_of), ("unknown", None))


class ExportWindowTests(unittest.TestCase):
    def _insert_vessel(self, conn: sqlite3.Connection, key: str, name: str, company: str) -> None:
        ts = "2026-01-01T00:00:00+00:00"
        conn.execute(
            """
            INSERT INTO vessels(
                vessel_key, canonical_name, company, status, created_at, updated_at,
                last_collect_status
            ) VALUES (?,?,?,?,?,?,?)
            """,
            (key, name, company, "active", ts, ts, "ok"),
        )

    def _insert_position(
        self, conn: sqlite3.Connection, key: str, observed_at: str, lat: float, lon: float,
        provider: str = "vesselfinder_public_track",
    ) -> None:
        conn.execute(
            """
            INSERT OR IGNORE INTO ais_positions(
                vessel_key, observed_at, fetched_at, lat, lon, sog, cog,
                source_provider, source_url
            ) VALUES (?,?,?,?,?,?,?,?,?)
            """,
            (key, observed_at, observed_at, lat, lon, 5.0, 90.0, provider, "https://example.test"),
        )

    def test_30_day_filter_and_bundle_contract(self) -> None:
        now = ais_tracker.utc_now()
        inside_old = (now - timedelta(hours=2)).isoformat(timespec="seconds")
        inside_new = (now - timedelta(hours=1)).isoformat(timespec="seconds")
        outside = (now - timedelta(days=45)).isoformat(timespec="seconds")
        stale_latest = (now - timedelta(days=40)).isoformat(timespec="seconds")

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            db_path = tmp_path / "test.sqlite"
            export_path = tmp_path / "tracks.json"
            bundle_path = tmp_path / "bundle.json"
            kb_path = tmp_path / "kb.json"
            kb_path.write_text(
                json.dumps(
                    {
                        "schema_version": 1.2,
                        "generated_at": "2026-01-01T00:00:00+08:00",
                        "source_ledger_ref": "_资料/来源台账.md",
                        "counts": {"layer_fleet_activity": 1},
                        "layer_tracked_itts": {"source_system": "test"},
                        "layer_company_events": [{"event_id": "e1"}],
                        "layer_fleet_activity": [{"id": "a1"}],
                        "layer_market_opportunities": [{"opp_id": "o1"}],
                    }
                ),
                encoding="utf-8",
            )

            conn = ais_tracker.connect(db_path)
            try:
                self._insert_vessel(conn, "vessel-a", "Vessel A", "BGP")
                self._insert_vessel(conn, "vessel-b", "Vessel B", "TGS")
                self._insert_position(conn, "vessel-a", inside_old, 10.1, 20.1)
                self._insert_position(conn, "vessel-a", inside_new, 10.2, 20.2)
                self._insert_position(conn, "vessel-a", outside, 10.3, 20.3)
                self._insert_position(conn, "vessel-b", stale_latest, 30.1, 40.1)
                # Duplicate insert is idempotent via UNIQUE constraint.
                self._insert_position(conn, "vessel-a", inside_new, 10.2, 20.2)
                conn.commit()
                self.assertEqual(
                    conn.execute("SELECT COUNT(*) FROM ais_positions").fetchone()[0], 4
                )

                export = ais_tracker.export_tracks(
                    conn,
                    window_days=30,
                    export_path=export_path,
                    intel_bundle_path=bundle_path,
                    kb_path=kb_path,
                )
            finally:
                conn.close()

            exported = json.loads(export_path.read_text(encoding="utf-8"))
            bundle = json.loads(bundle_path.read_text(encoding="utf-8"))

        self.assertEqual(exported, export)
        self.assertEqual(exported["window_days"], 30)
        self.assertEqual(exported["schema_version"], "oceanhub.fleet_tracks.v1")
        self.assertEqual(exported["audience"], "internal_full")
        self.assertEqual(len(exported["vessels"]), 2)
        vessels = {v["vessel_key"]: v for v in exported["vessels"]}

        a = vessels["vessel-a"]
        self.assertEqual(a["window_point_count"], 2)
        self.assertEqual(a["first_seen_in_window"], inside_old)
        self.assertEqual(a["last_seen_in_window"], inside_new)
        self.assertEqual(a["track"]["type"], "MultiLineString")
        self.assertEqual(a["track"]["coordinates"], [[[20.1, 10.1], [20.2, 10.2]]])
        self.assertTrue(a["latest_position"]["within_window"])
        self.assertEqual(a["latest_position"]["observed_at"], inside_new)
        self.assertEqual(a["activity_status"], "active")
        self.assertLessEqual(a["last_seen_age_days"], 1)
        self.assertEqual(a["latest_position"]["activity_status"], "active")

        b = vessels["vessel-b"]
        self.assertEqual(b["window_point_count"], 0)
        self.assertIsNone(b["track"])
        self.assertIsNone(b["first_seen_in_window"])
        self.assertIsNone(b["last_seen_in_window"])
        self.assertIsNotNone(b["latest_position"])
        self.assertFalse(b["latest_position"]["within_window"])
        self.assertEqual(b["latest_position"]["observed_at"], stale_latest)
        self.assertEqual(b["activity_status"], "suspected_standby")
        self.assertGreater(b["last_seen_age_days"], 30)
        self.assertEqual(exported["standby_threshold_days"], 28.0)
        self.assertIn("suspected_standby", exported["standby_rule"])

        for key in (
            "layer_company_events",
            "layer_fleet_activity",
            "layer_market_opportunities",
            "fleet_tracks_30d",
        ):
            self.assertIn(key, bundle)
        self.assertEqual(bundle["fleet_tracks_30d"], exported)
        self.assertEqual(bundle["layer_market_opportunities"], [{"opp_id": "o1"}])
        self.assertEqual(bundle["schema_version"], "oceanhub.intel_map_bundle.v1")

        export_text = json.dumps(exported)
        bundle_text = json.dumps(bundle)
        for text in (export_text, bundle_text):
            self.assertNotIn(str(tmp_path), text)
            self.assertNotIn("test.sqlite", text)

    def test_export_bundle_requires_kb_path(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            conn = ais_tracker.connect(tmp_path / "test.sqlite")
            try:
                with self.assertRaises(ValueError):
                    ais_tracker.export_tracks(
                        conn,
                        window_days=30,
                        export_path=tmp_path / "tracks.json",
                        intel_bundle_path=tmp_path / "bundle.json",
                        kb_path=None,
                    )
            finally:
                conn.close()


class CollectFallbackTests(unittest.TestCase):
    def test_falls_back_to_detail_position_when_endpoints_empty(self) -> None:
        page = (
            "<html><div id=\"lastrep\" data-title=\"Dec 21, 2026 10:00 UTC\"></div>"
            "<div id=\"djson\" data-json='"
            + json.dumps(
                {
                    "ship_lat": 12.34,
                    "ship_lon": 56.78,
                    "mmsi": 123456789,
                    "ship_sog": 5.5,
                    "ship_cog": 90.0,
                }
            )
            + "'></div><meta name=\"description\" content=\"Test IMO 9441532\"></html>"
        )
        with tempfile.TemporaryDirectory() as tmp:
            conn = ais_tracker.connect(Path(tmp) / "test.sqlite")
            try:
                conn.execute(
                    """
                    INSERT INTO vessels(
                        vessel_key, canonical_name, company, source_url,
                        created_at, updated_at
                    ) VALUES (?,?,?,?,?,?)
                    """,
                    (
                        "vessel-a",
                        "Vessel A",
                        "BGP",
                        "https://www.vesselfinder.com/vessels/details/9441532",
                        "2026-01-01T00:00:00+00:00",
                        "2026-01-01T00:00:00+00:00",
                    ),
                )
                conn.commit()
                with mock.patch.object(ais_tracker, "fetch_url", return_value=page), mock.patch.object(
                    ais_tracker, "fetch_vessel_positions", return_value=(None, [])
                ):
                    ais_tracker.collect(conn, delay=0.0)
                row = conn.execute("SELECT * FROM ais_positions").fetchone()
                self.assertIsNotNone(row)
                self.assertEqual(row["lat"], 12.34)
                self.assertEqual(row["lon"], 56.78)
                self.assertEqual(row["source_provider"], "vesselfinder_public_detail")
                self.assertEqual(row["observed_at"], "2026-12-21T10:00:00+00:00")
                vessel = conn.execute(
                    "SELECT last_collect_status, mmsi, imo FROM vessels WHERE vessel_key='vessel-a'"
                ).fetchone()
                self.assertEqual(vessel["last_collect_status"], "ok")
                self.assertEqual(vessel["mmsi"], "123456789")
                self.assertEqual(vessel["imo"], "9441532")
            finally:
                conn.close()


class WatchlistAndQuietTests(unittest.TestCase):
    def _kb(self, activities):
        return {
            "schema_version": 1.2,
            "generated_at": "2026-01-01T00:00:00+08:00",
            "layer_fleet_activity": activities,
            "layer_company_events": [],
            "layer_market_opportunities": [],
        }

    def test_sync_reconciles_removed_renamed_vessels_and_status(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            db_path = root / "test.sqlite"
            kb1 = root / "kb1.json"
            kb2 = root / "kb2.json"
            kb1.write_text(json.dumps(self._kb([
                {"id": "a1", "company": "Co", "vessels": ["Old Vessel"], "status": "mobilizing"},
                {"id": "a2", "company": "Co", "vessels": ["Active Vessel"], "status": "active"},
            ])), encoding="utf-8")
            kb2.write_text(json.dumps(self._kb([
                {"id": "a2", "company": "Co", "vessels": ["Renamed Vessel"], "status": "repair"},
            ])), encoding="utf-8")
            conn = ais_tracker.connect(db_path)
            try:
                with contextlib.redirect_stdout(io.StringIO()):
                    ais_tracker.sync_kb(conn, kb1, quiet=True)
                rows = {row["vessel_key"]: row for row in conn.execute("SELECT * FROM vessels")}
                self.assertEqual(rows["active-vessel"]["status"], "active")
                self.assertEqual(rows["old-vessel"]["in_watchlist"], 1)

                buf = io.StringIO()
                with contextlib.redirect_stdout(buf):
                    ais_tracker.sync_kb(conn, kb2, quiet=True)
                self.assertEqual(buf.getvalue(), "")
                rows = {row["vessel_key"]: row for row in conn.execute("SELECT * FROM vessels")}
                self.assertEqual(rows["old-vessel"]["in_watchlist"], 0)
                self.assertEqual(rows["active-vessel"]["in_watchlist"], 0)
                self.assertEqual(rows["renamed-vessel"]["in_watchlist"], 1)
                self.assertEqual(rows["renamed-vessel"]["status"], "repair")

                export_path = root / "tracks.json"
                buf = io.StringIO()
                with contextlib.redirect_stdout(buf):
                    exported = ais_tracker.export_tracks(
                        conn, 30, export_path, None, kb2, quiet=True
                    )
                self.assertEqual(buf.getvalue(), "")
                self.assertEqual([v["vessel_key"] for v in exported["vessels"]], ["renamed-vessel"])
            finally:
                conn.close()

    def test_search_hints_load_from_explicit_private_json_only(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            hints_path = Path(tmp) / "hints.json"
            hints_path.write_text(json.dumps({"Vessel X (Alias)": ["Alias X", "Vessel X"]}), encoding="utf-8")
            try:
                ais_tracker.load_search_hints(hints_path)
                self.assertIn("Alias X", ais_tracker.query_variants("Vessel X (Alias)"))
            finally:
                ais_tracker.load_search_hints(Path(tmp) / "missing.json")
                self.assertEqual(ais_tracker.SEARCH_HINTS, {})


if __name__ == "__main__":
    unittest.main()
