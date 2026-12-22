#!/usr/bin/env python3
"""Offline unit tests for scripts/ais_opendata.py (stdlib unittest only)."""
from __future__ import annotations

import json
import sqlite3
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import ais_opendata  # noqa: E402


def ts_ms(iso: str) -> int:
    return int(datetime.fromisoformat(iso.replace("Z", "+00:00")).timestamp() * 1000)


def feature(mmsi: int, lon: float, lat: float, observed: str, sog: float = 3.2, cog: float = 120.0, nav: int = 0):
    return {
        "mmsi": mmsi,
        "type": "Feature",
        "geometry": {"type": "Point", "coordinates": [lon, lat]},
        "properties": {
            "mmsi": mmsi,
            "sog": sog,
            "cog": cog,
            "heading": 125,
            "navStat": nav,
            "timestampExternal": ts_ms(observed),
        },
    }


META = [
    {"mmsi": 230143150, "name": "SURVEY 7", "imo": 9876543, "callSign": "OH8214", "shipType": 33},
    {"mmsi": 230155020, "name": "SUBSEA TENDER", "imo": 9123456, "callSign": "OH9449", "shipType": 90},
    {"mmsi": 230987940, "name": "JOANNA SATURNA", "imo": 9000001, "callSign": "OJ2044", "shipType": 36},
    {"mmsi": 266450000, "name": "POLAR EXPLORER", "imo": 9000002, "callSign": "SBET", "shipType": 52},
]

LOCATIONS = {
    "type": "FeatureCollection",
    "features": [
        feature(230143150, 24.95, 60.15, "2026-12-20T10:00:00+00:00"),
        feature(230143150, 24.96, 60.16, "2026-12-20T11:00:00+00:00"),
        feature(230155020, 25.10, 60.20, "2026-12-20T10:30:00+00:00"),
        feature(230987940, 25.00, 60.00, "2026-12-20T10:00:00+00:00"),
        feature(266450000, 21.50, 63.10, "2026-12-20T09:00:00+00:00"),
        # Invalid coordinates/timestamps must be ignored.
        feature(230143150, 0.0, 0.0, "2026-12-20T12:00:00+00:00"),
        feature(230143150, 24.97, 60.17, "2026-12-20T12:00:00+00:00") | {"properties": {"mmsi": 230143150, "timestampExternal": 0}},
        feature(230143150, 25.0, 60.18, "2026-12-20T12:00:00+00:00") | {"properties": {"mmsi": 230143150}},
    ],
}


class SelectionTests(unittest.TestCase):
    def test_select_candidates_uses_public_metadata_keywords_and_extra(self) -> None:
        selected = ais_opendata.select_candidates(META)
        self.assertEqual([v["mmsi"] for v in selected], ["230143150", "230155020", "266450000"])
        self.assertTrue(all(v["selection_reason"] == "public_metadata_name_keyword" for v in selected))
        selected_extra = ais_opendata.select_candidates(
            META,
            [{"mmsi": "230987940", "reason": "operator_extra"}],
        )
        by_mmsi = {v["mmsi"]: v for v in selected_extra}
        self.assertIn("230987940", by_mmsi)
        self.assertEqual(by_mmsi["230987940"]["selection_reason"], "operator_extra")
        self.assertEqual(by_mmsi["230987940"]["name"], "JOANNA SATURNA")

    def test_invalid_mmsi_or_metadata_is_ignored(self) -> None:
        self.assertEqual(ais_opendata.select_candidates([{"mmsi": "123", "name": "SURVEY 7"}, None, "bad"]), [])


class ParseLocationTests(unittest.TestCase):
    def test_parse_filters_to_selected_and_rejects_invalid(self) -> None:
        rows = ais_opendata.parse_locations(LOCATIONS, {"230143150", "230155020"})
        self.assertEqual(len(rows), 3)
        self.assertEqual({r["mmsi"] for r in rows}, {"230143150", "230155020"})
        first = rows[0]
        self.assertEqual(first["observed_at"], "2026-12-20T10:00:00+00:00")
        self.assertAlmostEqual(first["lat"], 60.15)
        self.assertAlmostEqual(first["lon"], 24.95)
        self.assertEqual(first["sog"], 3.2)
        self.assertEqual(first["cog"], 120.0)

    def test_parse_deduplicates_same_point_and_handles_plain_list(self) -> None:
        features = LOCATIONS["features"][:1] * 2
        rows = ais_opendata.parse_locations(features, {"230143150"})
        self.assertEqual(len(rows), 1)


class DatabaseTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp.name) / "opendata.sqlite"
        self.conn = ais_opendata.connect(self.db_path)

    def tearDown(self) -> None:
        self.conn.close()
        self.tmp.cleanup()

    def test_store_snapshot_is_idempotent_and_records_attribution(self) -> None:
        result = ais_opendata.store_snapshot(
            self.conn, META, LOCATIONS, now="2026-12-20T12:30:00+00:00"
        )
        self.assertEqual(result["selected_vessels"], 3)
        self.assertEqual(result["positions"], 4)
        self.assertEqual(result["inserted_positions"], 4)
        again = ais_opendata.store_snapshot(
            self.conn, META, LOCATIONS, now="2026-12-20T13:00:00+00:00"
        )
        self.assertEqual(again["inserted_positions"], 0)
        row = self.conn.execute(
            "SELECT source_provider, source_url, license, attribution FROM opendata_positions LIMIT 1"
        ).fetchone()
        self.assertEqual(row["source_provider"], "digitraffic_ais")
        self.assertEqual(row["license"], "CC BY 4.0")
        self.assertIn("Fintraffic", row["attribution"])
        runs = self.conn.execute("SELECT COUNT(*) FROM opendata_runs").fetchone()[0]
        self.assertEqual(runs, 2)
        vessels = self.conn.execute("SELECT COUNT(*) FROM opendata_vessels").fetchone()[0]
        self.assertEqual(vessels, 3)

    def test_store_snapshot_with_extra_watchlist(self) -> None:
        result = ais_opendata.store_snapshot(
            self.conn, META, LOCATIONS,
            extra=[{"mmsi": "230987940", "reason": "operator_extra"}],
            now="2026-12-20T12:30:00+00:00",
        )
        self.assertEqual(result["selected_vessels"], 4)
        self.assertEqual(result["positions"], 5)
        reason = self.conn.execute(
            "SELECT selection_reason FROM opendata_vessels WHERE mmsi='230987940'"
        ).fetchone()[0]
        self.assertEqual(reason, "operator_extra")

    def test_export_window_segments_and_empty_when_outside(self) -> None:
        ais_opendata.store_snapshot(self.conn, META, LOCATIONS, now="2026-12-20T12:30:00+00:00")
        payload = ais_opendata.export_tracks(
            self.conn, now=datetime(2026, 12, 20, 13, 0, tzinfo=timezone.utc), days=30
        )
        self.assertEqual(payload["license"], "CC BY 4.0")
        self.assertEqual(payload["source_provider"], "digitraffic_ais")
        self.assertEqual(payload["attribution"], "Source: Fintraffic / digitraffic.fi, license CC BY 4.0")
        self.assertEqual(payload["vessel_count"], 3)
        self.assertEqual(payload["point_count"], 4)
        survey = next(v for v in payload["vessels"] if v["mmsi"] == "230143150")
        self.assertEqual(len(survey["points"]), 2)
        self.assertEqual(survey["segments"], [[[24.95, 60.15], [24.96, 60.16]]])
        expired = ais_opendata.export_tracks(
            self.conn, now=datetime(2027, 2, 1, 0, 0, tzinfo=timezone.utc), days=30
        )
        self.assertEqual(expired["point_count"], 0)
        self.assertEqual(expired["vessels"][0]["points"], [])

    def test_split_segments_breaks_on_gap_and_drops_singleton(self) -> None:
        points = [
            {"observed_at": "2026-12-20T00:00:00+00:00", "lat": 60.0, "lon": 24.0},
            {"observed_at": "2026-12-20T01:00:00+00:00", "lat": 60.1, "lon": 24.1},
            {"observed_at": "2026-12-20T14:00:00+00:00", "lat": 60.2, "lon": 24.2},
            {"observed_at": "2026-12-20T15:00:00+00:00", "lat": 60.3, "lon": 24.3},
            {"observed_at": "2026-12-21T05:00:00+00:00", "lat": 60.4, "lon": 24.4},
        ]
        self.assertEqual(
            ais_opendata.split_segments(points),
            [[[24.0, 60.0], [24.1, 60.1]], [[24.2, 60.2], [24.3, 60.3]]],
        )

    def test_load_extra_watchlist_accepts_list_or_object(self) -> None:
        path = Path(self.tmp.name) / "extra.json"
        path.write_text(json.dumps([{"mmsi": 230987940}]), encoding="utf-8")
        self.assertEqual(ais_opendata.load_extra_watchlist(path), [{"mmsi": 230987940}])
        path.write_text(json.dumps({"vessels": [{"mmsi": 230987940, "reason": "x"}]}), encoding="utf-8")
        self.assertEqual(ais_opendata.load_extra_watchlist(path), [{"mmsi": 230987940, "reason": "x"}])
        self.assertEqual(ais_opendata.load_extra_watchlist(None), [])


if __name__ == "__main__":
    unittest.main()
