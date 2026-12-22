#!/usr/bin/env python3
"""Local-only AIS tracking mini database for OceanHub internal intelligence map.

Stdlib only (Python 3.10+). Data stays under OceanHub/.private/ais and is never
committed or exported to partners.

Commands:
  sync-kb   Import 225_Strategy/_资料/oceanhub_map_layers.json watchlist + KB layers
  collect   Fetch current public ship position from VesselFinder vessel pages
  export    Export last-N-days tracks (default 30) + internal intel map bundle
"""
from __future__ import annotations

import argparse
import difflib
import html as html_lib
import json
import math
import os
import re
import sqlite3
import struct
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DB = ROOT / ".private" / "ais" / "fleet_tracking.sqlite"
DEFAULT_EXPORT = ROOT / ".private" / "ais" / "fleet_tracks_30d.json"
DEFAULT_INTEL_BUNDLE = ROOT / ".private" / "itt-extraction" / "intel-map-bundle.json"
KB_DATA_DIR = Path(r"D:\Documents\zhihaol\200_Area\225_Strategy\_资料")
DEFAULT_SEARCH_HINTS = ROOT / ".private" / "ais" / "search_hints.json"
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
)
PLACEHOLDER_VESSEL_RE = re.compile(r"^(?:TBD|UNKNOWN|N/A)\b", re.IGNORECASE)
DEFAULT_STANDBY_DAYS = 28.0
SEARCH_HINTS: dict[str, list[str]] = {}


def load_search_hints(path: Path | None = None) -> None:
    """Load optional private vessel search hints; never hardcode watchlist names in source."""
    global SEARCH_HINTS
    SEARCH_HINTS = {}
    hints_path = path or DEFAULT_SEARCH_HINTS
    if not hints_path.is_file():
        return
    raw = json.loads(hints_path.read_text(encoding="utf-8-sig"))
    if not isinstance(raw, dict):
        raise ValueError("search hints JSON must be an object")
    for name, values in raw.items():
        if isinstance(name, str) and name.strip() and isinstance(values, list):
            SEARCH_HINTS[name.strip()] = [str(value).strip() for value in values if str(value).strip()]


def utc_now() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def iso_now() -> str:
    return utc_now().isoformat(timespec="seconds")


def normalize_name(value: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", value.upper())


def vessel_key(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.casefold()).strip("-")


def valid_coordinate(lat, lon) -> bool:
    if not isinstance(lat, (int, float)) or not isinstance(lon, (int, float)):
        return False
    if not (math.isfinite(lat) and math.isfinite(lon)):
        return False
    if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
        return False
    return not (lat == 0 and lon == 0)


def connect(db_path: Path) -> sqlite3.Connection:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path), timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA synchronous=NORMAL")
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS fleet_activities (
            activity_id TEXT PRIMARY KEY,
            company TEXT, entity_role TEXT, vessels_json TEXT, vessel_role TEXT,
            status TEXT, region TEXT, country TEXT, basin_or_field TEXT, client TEXT,
            survey_type TEXT, area_sqkm REAL, window TEXT, lat REAL, lon REAL,
            source_file TEXT, source_id TEXT, snapshot_date TEXT, raw_json TEXT
        );
        CREATE TABLE IF NOT EXISTS vessels (
            vessel_key TEXT PRIMARY KEY,
            canonical_name TEXT NOT NULL,
            aliases_json TEXT NOT NULL DEFAULT '[]',
            company TEXT, entity_role TEXT, vessel_role TEXT, status TEXT,
            imo TEXT, mmsi TEXT, callsign TEXT, flag TEXT, vessel_type TEXT,
            length_m REAL, beam_m REAL, built_year INTEGER,
            identity_confidence TEXT NOT NULL DEFAULT 'name_only',
            source_url TEXT,
            in_watchlist INTEGER NOT NULL DEFAULT 1,
            last_collected_at TEXT, last_collect_status TEXT, last_position_at TEXT,
            created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS vessel_identifiers (
            identifier_type TEXT NOT NULL,
            identifier_value TEXT NOT NULL,
            vessel_key TEXT NOT NULL,
            source TEXT,
            confidence TEXT,
            observed_at TEXT NOT NULL,
            PRIMARY KEY(identifier_type, identifier_value)
        );
        CREATE TABLE IF NOT EXISTS ais_positions (
            position_id INTEGER PRIMARY KEY AUTOINCREMENT,
            vessel_key TEXT NOT NULL,
            mmsi TEXT, imo TEXT,
            observed_at TEXT NOT NULL,
            fetched_at TEXT NOT NULL,
            lat REAL NOT NULL, lon REAL NOT NULL,
            sog REAL, cog REAL, heading REAL, nav_status TEXT, destination TEXT,
            source_provider TEXT NOT NULL,
            source_url TEXT,
            raw_json TEXT,
            UNIQUE(vessel_key, observed_at, lat, lon)
        );
        CREATE INDEX IF NOT EXISTS idx_ais_positions_vessel_time
            ON ais_positions(vessel_key, observed_at);
        """
    )
    columns = {row[1] for row in conn.execute("PRAGMA table_info(vessels)").fetchall()}
    if "in_watchlist" not in columns:
        conn.execute("ALTER TABLE vessels ADD COLUMN in_watchlist INTEGER NOT NULL DEFAULT 1")
        conn.commit()
    return conn


def resolve_kb_json(explicit: Path | None = None) -> Path:
    if explicit is not None:
        if not explicit.is_file():
            raise FileNotFoundError(f"KB JSON not found: {explicit}")
        return explicit
    candidates = sorted(
        KB_DATA_DIR.glob("oceanhub_map_layers*.json"),
        key=lambda path: (path.stat().st_mtime_ns, path.name),
    )
    if not candidates:
        raise FileNotFoundError(f"No oceanhub_map_layers*.json under {KB_DATA_DIR}")
    return candidates[-1]


def atomic_write_json(path: Path, payload) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    os.replace(tmp, path)


def sync_kb(conn: sqlite3.Connection, kb_path: Path, quiet: bool = False) -> dict:
    kb = json.loads(kb_path.read_text(encoding="utf-8-sig"))
    now = iso_now()
    target_keys: set[str] = set()
    key_statuses: dict[str, list[str]] = defaultdict(list)
    with conn:
        for row in kb.get("layer_fleet_activity", []):
            conn.execute(
                """
                INSERT INTO fleet_activities(
                    activity_id, company, entity_role, vessels_json, vessel_role, status,
                    region, country, basin_or_field, client, survey_type, area_sqkm,
                    window, lat, lon, source_file, source_id, snapshot_date, raw_json
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                ON CONFLICT(activity_id) DO UPDATE SET
                    company=excluded.company, entity_role=excluded.entity_role,
                    vessels_json=excluded.vessels_json, vessel_role=excluded.vessel_role,
                    status=excluded.status, region=excluded.region, country=excluded.country,
                    basin_or_field=excluded.basin_or_field, client=excluded.client,
                    survey_type=excluded.survey_type, area_sqkm=excluded.area_sqkm,
                    window=excluded.window, lat=excluded.lat, lon=excluded.lon,
                    source_file=excluded.source_file, source_id=excluded.source_id,
                    snapshot_date=excluded.snapshot_date, raw_json=excluded.raw_json
                """,
                (
                    row["id"], row.get("company"), row.get("entity_role"),
                    json.dumps(row.get("vessels") or [], ensure_ascii=False),
                    row.get("vessel_role"), row.get("status"), row.get("region"),
                    row.get("country"), row.get("basin_or_field"), row.get("client"),
                    row.get("survey_type"), row.get("area_sqkm"), row.get("window"),
                    row.get("lat"), row.get("lon"), row.get("source_file"),
                    row.get("source_id"), kb.get("generated_at"),
                    json.dumps(row, ensure_ascii=False),
                ),
            )
            for name in row.get("vessels") or []:
                if not isinstance(name, str) or not name.strip():
                    continue
                if PLACEHOLDER_VESSEL_RE.match(name.strip()):
                    continue
                key = vessel_key(name.strip())
                target_keys.add(key)
                if isinstance(row.get("status"), str) and row.get("status").strip():
                    key_statuses[key].append(row["status"].strip())
                existing = conn.execute(
                    "SELECT * FROM vessels WHERE vessel_key=?", (key,)
                ).fetchone()
                if existing is None:
                    conn.execute(
                        """
                        INSERT INTO vessels(
                            vessel_key, canonical_name, company, entity_role,
                            vessel_role, status, in_watchlist, created_at, updated_at
                        ) VALUES (?,?,?,?,?,?,1,?,?)
                        """,
                        (
                            key, name.strip(), row.get("company"), row.get("entity_role"),
                            row.get("vessel_role"), row.get("status"), now, now,
                        ),
                    )
                else:
                    conn.execute(
                        """
                        UPDATE vessels SET company=COALESCE(company, ?),
                            entity_role=COALESCE(entity_role, ?),
                            vessel_role=COALESCE(vessel_role, ?),
                            in_watchlist=1, updated_at=? WHERE vessel_key=?
                        """,
                        (
                            row.get("company"), row.get("entity_role"),
                            row.get("vessel_role"), now, key,
                        ),
                    )
        # Reconcile the watchlist: omitted/renamed vessels stop being collected
        # and exported but keep their historical positions for audit.
        if target_keys:
            placeholders = ",".join("?" for _ in sorted(target_keys))
            conn.execute(
                f"UPDATE vessels SET in_watchlist=0, updated_at=? "
                f"WHERE vessel_key NOT IN ({placeholders})",
                (now, *sorted(target_keys)),
            )
        else:
            conn.execute("UPDATE vessels SET in_watchlist=0, updated_at=?", (now,))
        for key in target_keys:
            statuses = key_statuses.get(key, [])
            if "active" in statuses:
                status = "active"
            elif statuses:
                status = statuses[0]
            else:
                status = None
            if status is not None:
                conn.execute(
                    "UPDATE vessels SET status=?, updated_at=? WHERE vessel_key=?",
                    (status, now, key),
                )
    total = conn.execute("SELECT COUNT(*) FROM vessels WHERE in_watchlist=1").fetchone()[0]
    activities = conn.execute("SELECT COUNT(*) FROM fleet_activities").fetchone()[0]
    if not quiet:
        print(f"KB synced: {activities} fleet_activity rows, {total} unique target vessels")
    return kb


def fetch_url(url: str, timeout: int = 25, retries: int = 2) -> str:
    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "text/html,application/xhtml+xml",
        "Accept-Language": "en-US,en;q=0.8",
    }
    last_error: Exception | None = None
    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                charset = resp.headers.get_content_charset() or "utf-8"
                return resp.read().decode(charset, errors="replace")
        except urllib.error.HTTPError as exc:
            last_error = exc
            if exc.code in (403, 404):
                break
            if exc.code in (429, 500, 502, 503, 504) and attempt < retries:
                time.sleep(2.0 * (attempt + 1))
                continue
            break
        except (urllib.error.URLError, TimeoutError) as exc:
            last_error = exc
            if attempt < retries:
                time.sleep(1.5 * (attempt + 1))
                continue
            break
    raise RuntimeError(f"fetch failed: {url}: {last_error}")


SEARCH_ROW_RE = re.compile(
    r'<a class="ship-link" href="/vessels/details/(\d+)">(.*?)</a>',
    re.S,
)
SEARCH_NAME_RE = re.compile(r'class="slna">\s*([^<]+?)\s*</div>', re.S)
SEARCH_TYPE_RE = re.compile(r'class="slty">\s*([^<]*?)\s*</div>', re.S)


def parse_search_results(page: str) -> list[dict]:
    results = []
    for match in SEARCH_ROW_RE.finditer(page):
        vessel_id, block = match.groups()
        name_match = SEARCH_NAME_RE.search(block)
        type_match = SEARCH_TYPE_RE.search(block)
        if not name_match:
            continue
        name = html_lib.unescape(name_match.group(1)).strip()
        vessel_type = html_lib.unescape(type_match.group(1)).strip() if type_match else ""
        results.append({"id": vessel_id, "name": name, "vessel_type": vessel_type})
    return results


def query_variants(name: str) -> list[str]:
    hints = SEARCH_HINTS.get(name, [])
    variants = list(hints) + [name]
    stripped = re.sub(r"\s*\([^)]*\)\s*$", "", name).strip()
    if stripped and stripped not in variants:
        variants.append(stripped)
    without_no = re.sub(r"\bNo\.\s*(\d+)", r"\1", name, flags=re.I)
    if without_no != name:
        variants.append(without_no)
    return variants


def search_vessel(client_delay: float, name: str) -> tuple[dict | None, list[dict]]:
    all_results: list[dict] = []
    seen_ids = set()
    target_norm = normalize_name(name)
    best: tuple[float, dict] | None = None
    for query in query_variants(name):
        url = "https://www.vesselfinder.com/vessels?name=" + urllib.parse.quote_plus(query)
        try:
            page = fetch_url(url)
        except RuntimeError:
            continue
        time.sleep(client_delay)
        results = parse_search_results(page)
        for item in results:
            if item["id"] not in seen_ids:
                seen_ids.add(item["id"])
                all_results.append(item)
            n = normalize_name(item["name"])
            score = 0.0
            if n == target_norm:
                score = 100.0
            elif n and (n in target_norm or target_norm in n):
                score = 85.0 - abs(len(n) - len(target_norm)) * 0.1
            else:
                score = difflib.SequenceMatcher(None, n, target_norm).ratio() * 80.0
            vessel_type = item.get("vessel_type", "").lower()
            if any(token in vessel_type for token in ("research vessel", "offshore support", "survey ship", "seismic")):
                score += 5.0
            elif any(token in vessel_type for token in ("hsc", "high speed", "fishing", "cargo", "tanker")):
                score -= 8.0
            if best is None or score > best[0]:
                best = (score, item)
        if best and best[0] >= 99.5:
            break
    if best and best[0] >= 82.0:
        return best[1], all_results
    return None, all_results


def parse_last_report_timestamp(page: str) -> str | None:
    match = re.search(
        r'id="lastrep".*?data-title="([A-Z][a-z]{2} \d{1,2}, \d{4} \d{2}:\d{2}) UTC"',
        page,
        re.S,
    )
    if not match:
        return None
    try:
        parsed = datetime.strptime(match.group(1), "%b %d, %Y %H:%M").replace(
            tzinfo=timezone.utc
        )
        return parsed.isoformat(timespec="seconds")
    except ValueError:
        return None


def fetch_bytes(url: str, timeout: int = 25, retries: int = 2) -> bytes:
    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "*/*",
        "Referer": "https://www.vesselfinder.com/",
    }
    last_error: Exception | None = None
    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read()
        except urllib.error.HTTPError as exc:
            last_error = exc
            if exc.code in (403, 404):
                break
            if exc.code in (429, 500, 502, 503, 504) and attempt < retries:
                time.sleep(1.5 * (attempt + 1))
                continue
            break
        except (urllib.error.URLError, TimeoutError) as exc:
            last_error = exc
            if attempt < retries:
                time.sleep(1.2 * (attempt + 1))
                continue
            break
    raise RuntimeError(f"fetch failed: {url}: {last_error}")


def parse_current_location(data: bytes) -> dict | None:
    """Decode /api/pub/ml3/{mmsi}: int16 sog/10, int32 lon*6e5, int32 lat*6e5."""
    if len(data) < 10:
        return None
    sog = struct.unpack(">h", data[0:2])[0] / 10.0
    lon = struct.unpack(">i", data[2:6])[0] / 600000.0
    lat = struct.unpack(">i", data[6:10])[0] / 600000.0
    if not valid_coordinate(lat, lon):
        return None
    return {"lat": round(lat, 6), "lon": round(lon, 6), "sog": sog, "cog": None}


def parse_track(data: bytes) -> list[dict]:
    """Decode /api/pub/track/{mmsi}: 16-byte records XOR-encoded coordinates."""
    points: list[dict] = []
    for offset in range(0, len(data) - 15, 16):
        ts = struct.unpack(">I", data[offset:offset + 4])[0]
        lon = (struct.unpack(">i", data[offset + 4:offset + 8])[0] ^ 1431655765) / 600000.0
        lat = (struct.unpack(">i", data[offset + 8:offset + 12])[0] ^ 1431655765) / 600000.0
        cog = (struct.unpack(">H", data[offset + 12:offset + 14])[0] ^ 21845) / 10.0
        sog = (struct.unpack(">H", data[offset + 14:offset + 16])[0] ^ 21845) / 10.0
        if not valid_coordinate(lat, lon):
            continue
        try:
            observed = datetime.fromtimestamp(ts, timezone.utc).isoformat(timespec="seconds")
        except (OverflowError, OSError, ValueError):
            continue
        points.append(
            {
                "observed_at": observed,
                "lat": round(lat, 6),
                "lon": round(lon, 6),
                "sog": round(sog, 1),
                "cog": round(cog, 1),
            }
        )
    # Keep sorted unique timestamp points.
    unique: dict[str, dict] = {}
    for point in points:
        unique[point["observed_at"]] = point
    return [unique[key] for key in sorted(unique)]


def fetch_vessel_positions(mmsi: str, delay: float) -> tuple[dict | None, list[dict]]:
    current = None
    track: list[dict] = []
    try:
        current = parse_current_location(
            fetch_bytes(f"https://www.vesselfinder.com/api/pub/ml3/{mmsi}")
        )
    except RuntimeError:
        current = None
    time.sleep(delay)
    try:
        track = parse_track(
            fetch_bytes(f"https://www.vesselfinder.com/api/pub/track/{mmsi}")
        )
    except RuntimeError:
        track = []
    time.sleep(delay)
    return current, track


def parse_detail_page(page: str, fetched_at: str) -> dict | None:
    match = re.search(r'<div id="djson"[^>]*data-json=\'([^\']+)\'', page)
    if not match:
        return None
    try:
        djson = json.loads(html_lib.unescape(match.group(1)))
    except json.JSONDecodeError:
        return None
    lat = djson.get("ship_lat")
    lon = djson.get("ship_lon")
    if not valid_coordinate(lat, lon):
        return None
    description_match = re.search(
        r'<meta name="description" content="([^"]+)"', page
    )
    description = html_lib.unescape(description_match.group(1)) if description_match else ""
    imo_match = re.search(r"\bIMO\s*(\d{7})\b", description)
    if not imo_match:
        imo_match = re.search(r"\bIMO\s*(\d{7})\b", page)
    mmsi = str(djson.get("mmsi")) if djson.get("mmsi") not in (None, "") else None
    if not mmsi:
        mmsi_match = re.search(r"\bMMSI\s*(\d{9})\b", description)
        mmsi = mmsi_match.group(1) if mmsi_match else None
    callsign_match = re.search(
        r"Callsign</td>\s*<td[^>]*>\s*([^<]+?)\s*</td>", page
    )
    flag_match = re.search(r"AIS Flag</td>\s*<td[^>]*>\s*([^<]+?)\s*</td>", page)
    type_match = re.search(r"AIS Type</td>\s*<td[^>]*>\s*([^<]+?)\s*</td>", page)
    dims_match = re.search(
        r"Length / Beam</td>\s*<td[^>]*>\s*([\d.]+)\s*/\s*([\d.]+)\s*m", page
    )
    built_match = re.search(r"built in (\d{4})", description)
    vessel_type = ""
    desc_type = re.search(r"is a (.+?) built in", description)
    if desc_type:
        vessel_type = desc_type.group(1).strip()
    elif type_match:
        vessel_type = type_match.group(1).strip()
    observed_at = parse_last_report_timestamp(page)
    precision = "reported_utc" if observed_at else "fetch_time"
    if not observed_at:
        observed_at = fetched_at
    return {
        "lat": float(lat),
        "lon": float(lon),
        "cog": float(djson["ship_cog"]) if isinstance(djson.get("ship_cog"), (int, float)) else None,
        "sog": float(djson["ship_sog"]) if isinstance(djson.get("ship_sog"), (int, float)) else None,
        "imo": imo_match.group(1) if imo_match else None,
        "mmsi": mmsi,
        "callsign": html_lib.unescape(callsign_match.group(1)).strip() if callsign_match else None,
        "flag": html_lib.unescape(flag_match.group(1)).strip() if flag_match else None,
        "vessel_type": vessel_type or None,
        "length_m": float(dims_match.group(1)) if dims_match else None,
        "beam_m": float(dims_match.group(2)) if dims_match else None,
        "built_year": int(built_match.group(1)) if built_match else None,
        "observed_at": observed_at,
        "time_precision": precision,
        "raw": djson,
    }


def record_identifier(conn, id_type: str, value: str | None, key: str, source: str, confidence: str) -> None:
    if not value:
        return
    conn.execute(
        """
        INSERT INTO vessel_identifiers(
            identifier_type, identifier_value, vessel_key, source, confidence, observed_at
        ) VALUES (?,?,?,?,?,?)
        ON CONFLICT(identifier_type, identifier_value) DO UPDATE SET
            vessel_key=excluded.vessel_key, source=excluded.source,
            confidence=excluded.confidence, observed_at=excluded.observed_at
        """,
        (id_type, str(value), key, source, confidence, iso_now()),
    )


def collect(
    conn: sqlite3.Connection,
    delay: float,
    only: list[str] | None = None,
    limit: int | None = None,
    quiet: bool = False,
) -> None:
    params: list = []
    sql = "SELECT * FROM vessels WHERE in_watchlist=1"
    if only:
        keys = [vessel_key(name) for name in only]
        sql += " AND vessel_key IN (" + ",".join("?" for _ in keys) + ")"
        params.extend(keys)
    sql += " ORDER BY company, canonical_name"
    rows = conn.execute(sql, params).fetchall()
    if limit:
        rows = rows[:limit]
    ok = failed = 0
    for row in rows:
        key = row["vessel_key"]
        name = row["canonical_name"]
        fetched_at = iso_now()
        try:
            detail_url = row["source_url"]
            page = None
            search_results: list[dict] = []
            if detail_url:
                try:
                    page = fetch_url(detail_url)
                    time.sleep(delay)
                except RuntimeError:
                    page = None
            if page is None:
                chosen, search_results = search_vessel(delay, name)
                if not chosen:
                    status = "not_found" if not search_results else "ambiguous"
                    with conn:
                        conn.execute(
                            "UPDATE vessels SET last_collected_at=?, last_collect_status=?, updated_at=? WHERE vessel_key=?",
                            (fetched_at, status, fetched_at, key),
                        )
                    if not quiet:
                        print(
                            f"[MISS] {name} ({row['company']}): {status}; "
                            f"candidates={[r['name'] for r in search_results[:5]]}"
                        )
                    failed += 1
                    continue
                detail_url = f"https://www.vesselfinder.com/vessels/details/{chosen['id']}"
                page = fetch_url(detail_url)
                time.sleep(delay)
            parsed = parse_detail_page(page, fetched_at)
            if not parsed:
                with conn:
                    conn.execute(
                        "UPDATE vessels SET last_collected_at=?, last_collect_status=?, updated_at=? WHERE vessel_key=?",
                        (fetched_at, "no_position", fetched_at, key),
                    )
                if not quiet:
                    print(f"[NOPOS] {name} ({row['company']}): page has no position")
                failed += 1
                continue
            mmsi = parsed.get("mmsi")
            if not mmsi:
                with conn:
                    conn.execute(
                        "UPDATE vessels SET last_collected_at=?, last_collect_status='no_mmsi', updated_at=? WHERE vessel_key=?",
                        (fetched_at, fetched_at, key),
                    )
                if not quiet:
                    print(f"[NOMMSI] {name} ({row['company']}): cannot resolve MMSI")
                failed += 1
                continue
            current, track = fetch_vessel_positions(mmsi, delay)
            if current is None and not track:
                # Both binary endpoints failed/empty: keep the detail-page position
                # instead of reporting a misleading "ok" with no new data.
                current = {
                    "lat": parsed["lat"],
                    "lon": parsed["lon"],
                    "sog": parsed["sog"],
                    "cog": parsed["cog"],
                }
                current_provider = "vesselfinder_public_detail"
                current_url = detail_url
            else:
                current_provider = "vesselfinder_public_current"
                current_url = f"https://www.vesselfinder.com/api/pub/ml3/{mmsi}"
            confidence = "name_match_verified"
            latest_observed = track[-1]["observed_at"] if track else parsed["observed_at"]
            with conn:
                conn.execute(
                    """
                    UPDATE vessels SET
                        imo=COALESCE(?, imo), mmsi=COALESCE(?, mmsi),
                        callsign=COALESCE(?, callsign), flag=COALESCE(?, flag),
                        vessel_type=COALESCE(?, vessel_type),
                        length_m=COALESCE(?, length_m), beam_m=COALESCE(?, beam_m),
                        built_year=COALESCE(?, built_year),
                        identity_confidence=?, source_url=?,
                        last_collected_at=?, last_collect_status='ok',
                        last_position_at=?, updated_at=?
                    WHERE vessel_key=?
                    """,
                    (
                        parsed["imo"], mmsi, parsed["callsign"], parsed["flag"],
                        parsed["vessel_type"], parsed["length_m"], parsed["beam_m"],
                        parsed["built_year"], confidence, detail_url, fetched_at,
                        latest_observed, fetched_at, key,
                    ),
                )
                record_identifier(conn, "imo", parsed["imo"], key, "vesselfinder", confidence)
                record_identifier(conn, "mmsi", mmsi, key, "vesselfinder", confidence)
                if parsed["callsign"]:
                    record_identifier(conn, "callsign", parsed["callsign"], key, "vesselfinder", confidence)
                inserted = 0
                for point in track:
                    cur = conn.execute(
                        """
                        INSERT OR IGNORE INTO ais_positions(
                            vessel_key, mmsi, imo, observed_at, fetched_at, lat, lon,
                            sog, cog, heading, nav_status, destination,
                            source_provider, source_url, raw_json
                        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                        """,
                        (
                            key, mmsi, parsed["imo"], point["observed_at"], fetched_at,
                            point["lat"], point["lon"], point["sog"], point["cog"],
                            None, None, None, "vesselfinder_public_track",
                            f"https://www.vesselfinder.com/api/pub/track/{mmsi}",
                            json.dumps(point, ensure_ascii=False),
                        ),
                    )
                    inserted += cur.rowcount
                if current:
                    last_track = track[-1] if track else None
                    if (
                        last_track is None
                        or abs(current["lat"] - last_track["lat"]) > 0.0005
                        or abs(current["lon"] - last_track["lon"]) > 0.0005
                    ):
                        cur = conn.execute(
                            """
                            INSERT OR IGNORE INTO ais_positions(
                                vessel_key, mmsi, imo, observed_at, fetched_at, lat, lon,
                                sog, cog, heading, nav_status, destination,
                                source_provider, source_url, raw_json
                            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                            """,
                            (
                                key, mmsi, parsed["imo"], parsed["observed_at"], fetched_at,
                                current["lat"], current["lon"], current["sog"],
                                current["cog"], None, None, None,
                                current_provider, current_url,
                                json.dumps(current, ensure_ascii=False),
                            ),
                        )
                        inserted += cur.rowcount
            ok += 1
            latest = track[-1] if track else current
            if latest and not quiet:
                print(
                    f"[OK] {name} ({row['company']}) IMO={parsed['imo']} MMSI={mmsi} "
                    f"lat={latest['lat']:.4f} lon={latest['lon']:.4f} "
                    f"obs={latest.get('observed_at', parsed['observed_at'])} "
                    f"track={len(track)}pts(+{inserted} new)"
                )
            elif not quiet:
                print(f"[NOPOS] {name} ({row['company']}): endpoints returned no position")
        except Exception as exc:  # noqa: BLE001 - collection must not abort whole batch
            with conn:
                conn.execute(
                    "UPDATE vessels SET last_collected_at=?, last_collect_status=?, updated_at=? WHERE vessel_key=?",
                    (fetched_at, f"error:{type(exc).__name__}", fetched_at, key),
                )
            if not quiet:
                print(f"[ERR] {name} ({row['company']}): {exc}")
            failed += 1
    if quiet:
        print("Collect finished.")
    else:
        print(f"Collect finished: ok={ok} failed={failed} total={len(rows)}")


def vessel_activity_status(
    last_observed_at: str | None,
    as_of: datetime,
    standby_days: float = DEFAULT_STANDBY_DAYS,
) -> tuple[str, float | None]:
    """Derive activity state from the latest AIS observation time.

    A vessel whose latest AIS position is older than `standby_days` days is
    flagged `suspected_standby` (suspected non-active/standby). This is a
    derived export field only; it never overwrites the KB editorial status.
    """
    if not last_observed_at:
        return "unknown", None
    try:
        observed = datetime.fromisoformat(str(last_observed_at).replace("Z", "+00:00"))
        if observed.tzinfo is None:
            observed = observed.replace(tzinfo=timezone.utc)
    except ValueError:
        return "unknown", None
    age_days = (as_of - observed).total_seconds() / 86400.0
    status = "suspected_standby" if age_days > standby_days else "active"
    return status, round(age_days, 2)


def split_track_segments(points: list[sqlite3.Row], max_gap_hours: float = 12.0) -> list[list[list[float]]]:
    segments: list[list[list[float]]] = []
    current: list[list[float]] = []
    prev_time: datetime | None = None
    for point in points:
        obs = datetime.fromisoformat(point["observed_at"].replace("Z", "+00:00"))
        coord = [round(float(point["lon"]), 5), round(float(point["lat"]), 5)]
        if prev_time is not None and (obs - prev_time).total_seconds() > max_gap_hours * 3600:
            if len(current) >= 2:
                segments.append(current)
            current = []
        if not current or current[-1] != coord:
            current.append(coord)
        prev_time = obs
    if len(current) >= 2:
        segments.append(current)
    return segments


def export_tracks(
    conn: sqlite3.Connection,
    window_days: int,
    export_path: Path,
    intel_bundle_path: Path | None,
    kb_path: Path | None,
    standby_days: float = DEFAULT_STANDBY_DAYS,
    quiet: bool = False,
) -> dict:
    now = utc_now()
    cutoff = (now - timedelta(days=window_days)).isoformat(timespec="seconds")
    vessels = conn.execute(
        "SELECT * FROM vessels WHERE in_watchlist=1 ORDER BY company, canonical_name"
    ).fetchall()
    vessel_payload = []
    for vessel in vessels:
        points = conn.execute(
            """
            SELECT * FROM ais_positions
            WHERE vessel_key=? AND observed_at>=?
            ORDER BY observed_at ASC, position_id ASC
            """,
            (vessel["vessel_key"], cutoff),
        ).fetchall()
        latest = conn.execute(
            """
            SELECT * FROM ais_positions WHERE vessel_key=?
            ORDER BY observed_at DESC, position_id DESC LIMIT 1
            """,
            (vessel["vessel_key"],),
        ).fetchone()
        segments = split_track_segments(points)
        latest_payload = None
        activity_status, last_seen_age_days = vessel_activity_status(
            latest["observed_at"] if latest is not None else None, now, standby_days
        )
        if latest is not None:
            latest_payload = {
                "observed_at": latest["observed_at"],
                "lat": latest["lat"],
                "lon": latest["lon"],
                "sog": latest["sog"],
                "cog": latest["cog"],
                "source_provider": latest["source_provider"],
                "source_url": latest["source_url"],
                "within_window": latest["observed_at"] >= cutoff,
                "activity_status": activity_status,
                "last_seen_age_days": last_seen_age_days,
            }
        vessel_payload.append(
            {
                "vessel_key": vessel["vessel_key"],
                "name": vessel["canonical_name"],
                "company": vessel["company"],
                "entity_role": vessel["entity_role"],
                "vessel_role": vessel["vessel_role"],
                "status": vessel["status"],
                "activity_status": activity_status,
                "last_seen_age_days": last_seen_age_days,
                "imo": vessel["imo"],
                "mmsi": vessel["mmsi"],
                "callsign": vessel["callsign"],
                "flag": vessel["flag"],
                "vessel_type": vessel["vessel_type"],
                "latest_position": latest_payload,
                "track": (
                    {"type": "MultiLineString", "coordinates": segments}
                    if segments
                    else None
                ),
                "window_point_count": len(points),
                "first_seen_in_window": points[0]["observed_at"] if points else None,
                "last_seen_in_window": points[-1]["observed_at"] if points else None,
                "collect_status": vessel["last_collect_status"],
            }
        )
    standby_count = sum(1 for item in vessel_payload if item["activity_status"] == "suspected_standby")
    export = {
        "schema_version": "oceanhub.fleet_tracks.v1",
        "audience": "internal_full",
        "generated_at": now.isoformat(timespec="seconds"),
        "window_days": window_days,
        "standby_threshold_days": standby_days,
        "source": "VesselFinder public vessel pages (public AIS-derived current position)",
        "track_rule": "只导出最近窗口内观测点；AIS 中断超过 12 小时断开轨迹段；无坐标不补造",
        "standby_rule": f"AIS 最近观测超过 {standby_days:g} 天未更新 → suspected_standby（疑似 standby/非活动，派生字段，不改写知识库 status）",
        "vessels": vessel_payload,
    }
    atomic_write_json(export_path, export)
    if intel_bundle_path is not None:
        if kb_path is None:
            raise ValueError("kb_path is required to build the intel map bundle")
        kb = json.loads(kb_path.read_text(encoding="utf-8-sig"))
        bundle = {
            "schema_version": "oceanhub.intel_map_bundle.v1",
            "audience": "internal_full",
            "generated_at": now.isoformat(timespec="seconds"),
            "kb_generated_at": kb.get("generated_at"),
            "kb_schema_version": kb.get("schema_version"),
            "source_ledger_ref": kb.get("source_ledger_ref"),
            "counts": kb.get("counts"),
            "layer_tracked_itts": kb.get("layer_tracked_itts"),
            "layer_company_events": kb.get("layer_company_events", []),
            "layer_fleet_activity": kb.get("layer_fleet_activity", []),
            "layer_market_opportunities": kb.get("layer_market_opportunities", []),
            "fleet_tracks_30d": export,
        }
        atomic_write_json(intel_bundle_path, bundle)
    if not quiet:
        print(
            f"Exported {len(vessel_payload)} vessels "
            f"(with latest position: {sum(1 for v in vessel_payload if v['latest_position'])}, "
            f"with ≥2-point track: {sum(1 for v in vessel_payload if v['track'])}, "
            f"suspected_standby: {standby_count}) "
            f"window={window_days}d -> {export_path}"
        )
        if intel_bundle_path is not None:
            print(f"Intel bundle -> {intel_bundle_path}")
    return export


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["sync-kb", "collect", "export"])
    parser.add_argument("--db", type=Path, default=DEFAULT_DB)
    parser.add_argument("--kb-json", type=Path, default=None)
    parser.add_argument("--export-json", type=Path, default=DEFAULT_EXPORT)
    parser.add_argument("--intel-bundle", type=Path, default=DEFAULT_INTEL_BUNDLE)
    parser.add_argument("--no-intel-bundle", action="store_true")
    parser.add_argument("--delay", type=float, default=0.8, help="seconds between HTTP requests")
    parser.add_argument("--only", nargs="*", help="limit collection to vessel name(s)")
    parser.add_argument("--limit", type=int, default=None)
    parser.add_argument("--window-days", type=int, default=30)
    parser.add_argument("--standby-days", type=float, default=DEFAULT_STANDBY_DAYS,
                        help="AIS latest position older than this many days is flagged suspected_standby")
    parser.add_argument("--search-hints", type=Path, default=None,
                        help="optional private JSON of vessel search aliases")
    parser.add_argument("--quiet", action="store_true",
                        help="suppress per-vessel names/positions and paths (use in public CI logs)")
    args = parser.parse_args(argv)
    load_search_hints(args.search_hints)
    kb_path = None
    if args.command == "sync-kb" or (args.command == "export" and not args.no_intel_bundle):
        kb_path = resolve_kb_json(args.kb_json)
        if not args.quiet:
            print(f"KB JSON: {kb_path}")
    conn = connect(args.db)
    try:
        if args.command == "sync-kb":
            sync_kb(conn, kb_path, quiet=args.quiet)
        elif args.command == "collect":
            collect(conn, delay=args.delay, only=args.only, limit=args.limit, quiet=args.quiet)
        elif args.command == "export":
            export_tracks(
                conn,
                window_days=args.window_days,
                export_path=args.export_json,
                intel_bundle_path=None if args.no_intel_bundle else args.intel_bundle,
                kb_path=kb_path,
                standby_days=args.standby_days,
                quiet=args.quiet,
            )
    finally:
        conn.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
