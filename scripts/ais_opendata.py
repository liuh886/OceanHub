#!/usr/bin/env python3
"""Licensed open-data AIS history pilot (Fintraffic Digitraffic, CC BY 4.0).

Completely separate from the paused VesselFinder watchlist collector:
  * Source: https://meri.digitraffic.fi/api/ais/v1/{locations,vessels}
  * License: Fintraffic open data, Creative Commons Attribution 4.0 (CC BY 4.0)
    https://www.digitraffic.fi/en/terms-of-service/
  * Attribution: "Source: Fintraffic / digitraffic.fi, license CC BY 4.0"
  * Scope: public Finnish waters AIS positions for a conservative set of
    offshore / subsea / survey / research support vessel candidates selected
    from public Digitraffic vessel metadata name keywords plus an optional
    operator-supplied extra watchlist.
  * Storage: private OceanHub data only (never committed to the public repo).
    This pilot proves a legally cleared historical accumulation path without
    touching the unlicensed VesselFinder data or publishing public track points.

Commands:
  collect   Fetch Digitraffic locations + vessel metadata, upsert into SQLite
  export    Export last-N-days tracks (default 30) with attribution metadata
"""
from __future__ import annotations

import argparse
import gzip
import json
import math
import os
import re
import sqlite3
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DB = ROOT / ".private" / "ais" / "opendata_tracking.sqlite"
DEFAULT_EXPORT = ROOT / ".private" / "ais" / "opendata_tracks_30d.json"
DEFAULT_EXTRA = ROOT / ".private" / "ais" / "opendata_extra_watchlist.json"
LOCATIONS_URL = "https://meri.digitraffic.fi/api/ais/v1/locations"
VESSELS_URL = "https://meri.digitraffic.fi/api/ais/v1/vessels"
TERMS_URL = "https://www.digitraffic.fi/en/terms-of-service/"
SOURCE_PROVIDER = "digitraffic_ais"
LICENSE_NAME = "CC BY 4.0"
ATTRIBUTION = "Source: Fintraffic / digitraffic.fi, license CC BY 4.0"
USER_AGENT = "OceanHub/1.0 (open-data AIS pilot; contact via repository)"
# Conservative public-metadata selection: offshore / marine survey support words.
CANDIDATE_NAME_RE = re.compile(
    r"\b(?:survey|subsea|seismic|research|explorer|offshore|geophys\w*|geotech\w*|hydrograph\w*)\b",
    re.IGNORECASE,
)
DEFAULT_GAP_HOURS = 12.0


def utc_now() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def iso_now() -> str:
    return utc_now().isoformat(timespec="seconds")


def parse_time(value: str | None) -> datetime | None:
    if not value or not isinstance(value, str):
        return None
    text = value.strip()
    if not text:
        return None
    try:
        if text.endswith("Z"):
            text = text[:-1] + "+00:00"
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc).replace(microsecond=0)


def iso_from_epoch_ms(value) -> str | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if not math.isfinite(value) or value <= 0:
        return None
    try:
        date = datetime.fromtimestamp(value / 1000.0, tz=timezone.utc).replace(microsecond=0)
    except (OverflowError, OSError, ValueError):
        return None
    return date.isoformat(timespec="seconds")


def valid_coordinate(lat, lon) -> bool:
    if isinstance(lat, bool) or isinstance(lon, bool):
        return False
    if not isinstance(lat, (int, float)) or not isinstance(lon, (int, float)):
        return False
    if not (math.isfinite(lat) and math.isfinite(lon)):
        return False
    if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
        return False
    return not (lat == 0 and lon == 0)


def normalize_mmsi(value) -> str | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        value = str(value)
    if not isinstance(value, str):
        return None
    digits = value.strip()
    return digits if re.fullmatch(r"\d{9}", digits) else None


def select_candidates(metadata: list[dict], extra: list[dict] | None = None) -> list[dict]:
    """Select public vessel metadata rows by name keywords or extra watchlist."""
    selected: dict[str, dict] = {}
    for item in metadata or []:
        if not isinstance(item, dict):
            continue
        mmsi = normalize_mmsi(item.get("mmsi"))
        if not mmsi:
            continue
        name = str(item.get("name") or "").strip()
        reason = "public_metadata_name_keyword" if name and CANDIDATE_NAME_RE.search(name) else None
        if not reason:
            continue
        selected[mmsi] = _vessel_row(mmsi, item, name, reason)
    for item in extra or []:
        if not isinstance(item, dict):
            continue
        mmsi = normalize_mmsi(item.get("mmsi"))
        if not mmsi:
            continue
        base = next((m for m in metadata or [] if isinstance(m, dict) and normalize_mmsi(m.get("mmsi")) == mmsi), {})
        name = str(item.get("name") or base.get("name") or "").strip()
        reason = str(item.get("reason") or "extra_watchlist").strip() or "extra_watchlist"
        selected[mmsi] = _vessel_row(mmsi, base, name, reason)
    return [selected[mmsi] for mmsi in sorted(selected)]


def _vessel_row(mmsi: str, meta: dict, name: str, reason: str) -> dict:
    return {
        "mmsi": mmsi,
        "name": name,
        "imo": str(meta.get("imo") or "").strip() or None,
        "callsign": str(meta.get("callSign") or "").strip() or None,
        "ship_type": meta.get("shipType"),
        "selection_reason": reason,
        "metadata_json": json.dumps({k: meta.get(k) for k in ("mmsi", "name", "imo", "callSign", "shipType")}, ensure_ascii=False),
    }


def parse_locations(payload, selected_mmsis: set[str] | None = None) -> list[dict]:
    features = payload.get("features", []) if isinstance(payload, dict) else payload if isinstance(payload, list) else []
    rows: list[dict] = []
    seen: set[tuple] = set()
    for feature in features:
        if not isinstance(feature, dict):
            continue
        props = feature.get("properties") if isinstance(feature.get("properties"), dict) else {}
        mmsi = normalize_mmsi(props.get("mmsi") or feature.get("mmsi"))
        if not mmsi:
            continue
        if selected_mmsis is not None and mmsi not in selected_mmsis:
            continue
        geometry = feature.get("geometry") if isinstance(feature.get("geometry"), dict) else {}
        coords = geometry.get("coordinates")
        if not isinstance(coords, list) or len(coords) < 2:
            continue
        lon, lat = coords[0], coords[1]
        if not valid_coordinate(lat, lon):
            continue
        observed_at = iso_from_epoch_ms(props.get("timestampExternal"))
        if not observed_at:
            continue
        key = (mmsi, observed_at, round(float(lat), 6), round(float(lon), 6))
        if key in seen:
            continue
        seen.add(key)
        rows.append(
            {
                "mmsi": mmsi,
                "observed_at": observed_at,
                "lat": float(lat),
                "lon": float(lon),
                "sog": _number(props.get("sog")),
                "cog": _number(props.get("cog")),
                "heading": _number(props.get("heading")),
                "nav_status": None if props.get("navStat") is None else str(props.get("navStat")),
            }
        )
    return rows


def _number(value):
    if isinstance(value, bool) or value is None:
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def connect(db_path: Path) -> sqlite3.Connection:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path), timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA synchronous=NORMAL")
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS opendata_vessels (
            mmsi TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            imo TEXT,
            callsign TEXT,
            ship_type INTEGER,
            selection_reason TEXT NOT NULL,
            metadata_json TEXT NOT NULL,
            first_seen_at TEXT NOT NULL,
            last_seen_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS opendata_positions (
            position_id INTEGER PRIMARY KEY AUTOINCREMENT,
            mmsi TEXT NOT NULL,
            observed_at TEXT NOT NULL,
            fetched_at TEXT NOT NULL,
            lat REAL NOT NULL,
            lon REAL NOT NULL,
            sog REAL,
            cog REAL,
            heading REAL,
            nav_status TEXT,
            source_provider TEXT NOT NULL,
            source_url TEXT NOT NULL,
            license TEXT NOT NULL,
            attribution TEXT NOT NULL,
            UNIQUE(mmsi, observed_at, lat, lon)
        );
        CREATE INDEX IF NOT EXISTS idx_opendata_positions_mmsi_time
            ON opendata_positions(mmsi, observed_at);
        CREATE TABLE IF NOT EXISTS opendata_runs (
            run_id INTEGER PRIMARY KEY AUTOINCREMENT,
            started_at TEXT NOT NULL,
            finished_at TEXT NOT NULL,
            status TEXT NOT NULL,
            observed_vessels INTEGER NOT NULL,
            selected_vessels INTEGER NOT NULL,
            inserted_positions INTEGER NOT NULL,
            errors_json TEXT NOT NULL
        );
        """
    )
    return conn


def load_extra_watchlist(path: Path | None) -> list[dict]:
    if path is None or not path.is_file():
        return []
    raw = json.loads(path.read_text(encoding="utf-8-sig"))
    items = raw.get("vessels", []) if isinstance(raw, dict) else raw
    if not isinstance(items, list):
        raise ValueError("extra watchlist must be a JSON list or {vessels: [...]}")
    return [item for item in items if isinstance(item, dict)]


def store_snapshot(
    conn: sqlite3.Connection,
    metadata: list[dict],
    locations_payload,
    extra: list[dict] | None = None,
    now: str | None = None,
    errors: list[str] | None = None,
) -> dict:
    fetched_at = now or iso_now()
    started = fetched_at
    candidates = select_candidates(metadata, extra)
    selected_mmsis = {row["mmsi"] for row in candidates}
    positions = parse_locations(locations_payload, selected_mmsis)
    inserted = 0
    with conn:
        for vessel in candidates:
            conn.execute(
                """
                INSERT INTO opendata_vessels(
                    mmsi, name, imo, callsign, ship_type, selection_reason,
                    metadata_json, first_seen_at, last_seen_at
                ) VALUES (?,?,?,?,?,?,?,?,?)
                ON CONFLICT(mmsi) DO UPDATE SET
                    name=excluded.name, imo=excluded.imo, callsign=excluded.callsign,
                    ship_type=excluded.ship_type, selection_reason=excluded.selection_reason,
                    metadata_json=excluded.metadata_json, last_seen_at=excluded.last_seen_at
                """,
                (
                    vessel["mmsi"], vessel["name"], vessel["imo"], vessel["callsign"],
                    vessel["ship_type"], vessel["selection_reason"], vessel["metadata_json"],
                    fetched_at, fetched_at,
                ),
            )
        for point in positions:
            before = conn.total_changes
            conn.execute(
                """
                INSERT OR IGNORE INTO opendata_positions(
                    mmsi, observed_at, fetched_at, lat, lon, sog, cog, heading, nav_status,
                    source_provider, source_url, license, attribution
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                (
                    point["mmsi"], point["observed_at"], fetched_at, point["lat"], point["lon"],
                    point["sog"], point["cog"], point["heading"], point["nav_status"],
                    SOURCE_PROVIDER, LOCATIONS_URL, LICENSE_NAME, ATTRIBUTION,
                ),
            )
            if conn.total_changes > before:
                inserted += 1
        observed_vessels = len({normalize_mmsi((f.get("properties") or {}).get("mmsi") or f.get("mmsi"))
                                for f in (locations_payload.get("features", []) if isinstance(locations_payload, dict) else [])
                                if isinstance(f, dict)} - {None})
        conn.execute(
            """
            INSERT INTO opendata_runs(
                started_at, finished_at, status, observed_vessels,
                selected_vessels, inserted_positions, errors_json
            ) VALUES (?,?,?,?,?,?,?)
            """,
            (
                started, fetched_at, "partial" if errors else "succeeded",
                observed_vessels, len(candidates), inserted,
                json.dumps(errors or [], ensure_ascii=False),
            ),
        )
    return {
        "observed_vessels": observed_vessels,
        "selected_vessels": len(candidates),
        "positions": len(positions),
        "inserted_positions": inserted,
        "errors": list(errors or []),
    }


def split_segments(points: list[dict], max_gap_hours: float = DEFAULT_GAP_HOURS) -> list[list[list[float]]]:
    """Split ordered points on AIS observation gaps; drop one-point fragments."""
    segments: list[list[dict]] = []
    current: list[dict] = []
    previous: datetime | None = None
    for point in sorted(points, key=lambda p: p["observed_at"]):
        current_dt = parse_time(point["observed_at"])
        if current_dt is None:
            continue
        if previous is not None and (current_dt - previous) > timedelta(hours=max_gap_hours):
            if current:
                segments.append(current)
            current = []
        current.append(point)
        previous = current_dt
    if current:
        segments.append(current)
    return [[[round(p["lon"], 5), round(p["lat"], 5)] for p in segment] for segment in segments if len(segment) >= 2]


def export_tracks(conn: sqlite3.Connection, now: datetime | None = None, days: float = 30.0) -> dict:
    end = (now or utc_now()).astimezone(timezone.utc).replace(microsecond=0)
    start = end - timedelta(days=days)
    vessels = conn.execute("SELECT * FROM opendata_vessels ORDER BY mmsi").fetchall()
    out_vessels = []
    for vessel in vessels:
        points = conn.execute(
            """
            SELECT observed_at, lat, lon, sog, cog, heading, nav_status
            FROM opendata_positions
            WHERE mmsi=? AND observed_at >= ? AND observed_at <= ?
            ORDER BY observed_at ASC, position_id ASC
            """,
            (vessel["mmsi"], start.isoformat(timespec="seconds"), end.isoformat(timespec="seconds")),
        ).fetchall()
        point_rows = [dict(row) for row in points]
        out_vessels.append(
            {
                "mmsi": vessel["mmsi"],
                "name": vessel["name"],
                "imo": vessel["imo"],
                "callsign": vessel["callsign"],
                "ship_type": vessel["ship_type"],
                "selection_reason": vessel["selection_reason"],
                "last_seen_at": vessel["last_seen_at"],
                "points": point_rows,
                "segments": split_segments(point_rows),
            }
        )
    return {
        "schema_version": 1,
        "generated_at": end.isoformat(timespec="seconds"),
        "window_days": days,
        "window_start": start.isoformat(timespec="seconds"),
        "source_provider": SOURCE_PROVIDER,
        "source_url": LOCATIONS_URL,
        "license": LICENSE_NAME,
        "attribution": ATTRIBUTION,
        "terms_url": TERMS_URL,
        "vessel_count": len(out_vessels),
        "point_count": sum(len(vessel["points"]) for vessel in out_vessels),
        "vessels": out_vessels,
    }


def fetch_json(url: str, timeout: int = 30, retries: int = 2) -> object:
    headers = {
        "User-Agent": USER_AGENT,
        "Digitraffic-User": USER_AGENT,
        "Accept": "application/json",
        "Accept-Encoding": "gzip",
    }
    last_error: Exception | None = None
    for attempt in range(retries + 1):
        try:
            request = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(request, timeout=timeout) as response:
                raw = response.read()
                if response.headers.get("Content-Encoding", "").lower() == "gzip":
                    raw = gzip.decompress(raw)
                return json.loads(raw.decode("utf-8"))
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError) as error:
            last_error = error
            if attempt < retries:
                continue
            break
    raise RuntimeError(f"fetch failed: {url}: {last_error}")


def atomic_write_json(path: Path, payload) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def run_collect(args) -> dict:
    conn = connect(Path(args.db))
    try:
        metadata = (
            json.loads(Path(args.metadata_file).read_text(encoding="utf-8-sig"))
            if args.metadata_file
            else fetch_json(VESSELS_URL)
        )
        locations = (
            json.loads(Path(args.locations_file).read_text(encoding="utf-8-sig"))
            if args.locations_file
            else fetch_json(LOCATIONS_URL)
        )
        if not isinstance(metadata, list):
            raise ValueError("Digitraffic vessel metadata must be a list")
        extra = load_extra_watchlist(Path(args.extra_watchlist) if args.extra_watchlist else None)
        now = parse_time(args.now)
        result = store_snapshot(conn, metadata, locations, extra=extra, now=now.isoformat(timespec="seconds") if now else None)
        if not args.quiet:
            print(
                f"Open AIS collect: observed={result['observed_vessels']} selected={result['selected_vessels']} "
                f"positions={result['positions']} new={result['inserted_positions']}"
            )
        return result
    finally:
        conn.close()


def run_export(args) -> dict:
    conn = connect(Path(args.db))
    try:
        now = parse_time(args.now)
        payload = export_tracks(conn, now=now, days=args.days)
        atomic_write_json(Path(args.export_json), payload)
        if not args.quiet:
            print(f"Open AIS export: vessels={payload['vessel_count']} points={payload['point_count']} window_days={args.days}")
        return payload
    finally:
        conn.close()


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Licensed open-data AIS history pilot (Digitraffic CC BY 4.0)")
    sub = parser.add_subparsers(dest="command", required=True)
    collect = sub.add_parser("collect")
    collect.add_argument("--db", default=str(DEFAULT_DB))
    collect.add_argument("--extra-watchlist", default=str(DEFAULT_EXTRA))
    collect.add_argument("--locations-file")
    collect.add_argument("--metadata-file")
    collect.add_argument("--now")
    collect.add_argument("--quiet", action="store_true")
    export = sub.add_parser("export")
    export.add_argument("--db", default=str(DEFAULT_DB))
    export.add_argument("--export-json", default=str(DEFAULT_EXPORT))
    export.add_argument("--days", type=float, default=30.0)
    export.add_argument("--now")
    export.add_argument("--quiet", action="store_true")
    return parser


def main() -> int:
    args = build_parser().parse_args()
    if args.command == "collect":
        run_collect(args)
    else:
        run_export(args)
    return 0


if __name__ == "__main__":
    sys.exit(main())
