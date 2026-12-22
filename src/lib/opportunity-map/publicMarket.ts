/**
 * P2 public market read adapter (read-only).
 *
 * Maps rows from the public whitelist views in
 * `public.om_public_market_events` / `public.om_public_market_detail`
 * (supabase/migrations/20261223090000_public_market_read_model.sql) into typed
 * UI records. Pure validation/sanitization; never fabricates coordinates,
 * dates or precision, and never carries internal/base-table fields. The REST
 * fetcher uses only a browser-safe publishable key plus an optional caller
 * access token, with no-store requests and an HTTPS/loopback restriction.
 *
 * Not wired into the public UI yet: there are currently 0 approved public
 * events; the map continues to use existing reviewed data.
 */

export type PublicMarketDatePrecision = 'day' | 'month' | 'year' | 'unknown';
export type PublicMarketGeometryPrecision = 'exact' | 'approx' | 'region' | 'unknown';
export type PublicMarketClassification = 'located' | 'unlocated' | 'undated';

export type PublicMarketGeometryType =
  | 'Point'
  | 'MultiPoint'
  | 'LineString'
  | 'MultiLineString'
  | 'Polygon'
  | 'MultiPolygon';

export interface PublicMarketGeometry {
  type: PublicMarketGeometryType;
  coordinates: unknown;
}

export interface PublicMarketEvent {
  eventId: string;
  occurredOn: string | null;
  occurredDatePrecision: PublicMarketDatePrecision;
  publishedOn: string | null;
  verifiedOn: string | null;
  region: string;
  countryCode: string | null;
  /** Point coordinates only; null when the row is region-level or unknown. */
  lat: number | null;
  lon: number | null;
  geometry: PublicMarketGeometry | null;
  geometryPrecision: PublicMarketGeometryPrecision;
  sourceName: string;
  sourceUrl: string | null;
  sourceLicenseStatus: 'approved';
  publicSummary: string;
  relatedTopicIds: string[];
  publishedAt: string | null;
  updatedAt: string | null;
  isLocated: boolean;
  isUndated: boolean;
  classification: PublicMarketClassification;
}

export interface PublicMarketSplit {
  /** Dated records with explicit point coordinates (plottable). */
  located: PublicMarketEvent[];
  /** Dated records without point coordinates; never given a country centroid. */
  unlocated: PublicMarketEvent[];
  /** Unknown-date records (occurred_on null / precision unknown), listed apart. */
  undated: PublicMarketEvent[];
}

export const PUBLIC_MARKET_DATE_PRECISIONS: readonly PublicMarketDatePrecision[] = [
  'day',
  'month',
  'year',
  'unknown'
];
export const PUBLIC_MARKET_GEOMETRY_PRECISIONS: readonly PublicMarketGeometryPrecision[] = [
  'exact',
  'approx',
  'region',
  'unknown'
];

export const PUBLIC_MARKET_EVENT_COLUMNS = [
  'event_id',
  'occurred_on',
  'occurred_date_precision',
  'published_on',
  'verified_on',
  'region',
  'country_code',
  'lat',
  'lon',
  'geometry',
  'geometry_precision',
  'source_name',
  'source_url',
  'source_license_status',
  'public_summary',
  'related_topic_ids',
  'published_at',
  'updated_at'
].join(',');

export const PUBLIC_MARKET_DETAIL_COLUMNS = PUBLIC_MARKET_EVENT_COLUMNS;
export const PUBLIC_MARKET_EVENTS_VIEW = 'om_public_market_events';
export const PUBLIC_MARKET_DETAIL_VIEW = 'om_public_market_detail';

type RawRow = Record<string, unknown>;

const GEOMETRY_TYPES: readonly PublicMarketGeometryType[] = [
  'Point',
  'MultiPoint',
  'LineString',
  'MultiLineString',
  'Polygon',
  'MultiPolygon'
];

function isPlainObject(value: unknown): value is RawRow {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .trim()
    .slice(0, maxLength);
}

function sanitizeLine(value: unknown, maxLength: number): string {
  return sanitizeText(value, maxLength).replace(/\s+/g, ' ').trim();
}

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function sanitizeDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return isValidIsoDate(trimmed) ? trimmed : null;
}

function sanitizeTimestamp(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const ms = Date.parse(value.trim());
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function sanitizeDatePrecision(value: unknown): PublicMarketDatePrecision {
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if ((PUBLIC_MARKET_DATE_PRECISIONS as readonly string[]).includes(normalized)) {
      return normalized as PublicMarketDatePrecision;
    }
  }
  return 'unknown';
}

function sanitizeGeometryPrecision(value: unknown): PublicMarketGeometryPrecision {
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if ((PUBLIC_MARKET_GEOMETRY_PRECISIONS as readonly string[]).includes(normalized)) {
      return normalized as PublicMarketGeometryPrecision;
    }
  }
  return 'unknown';
}

function sanitizeCountryCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(normalized) ? normalized : null;
}

function finiteCoord(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function sanitizeCoordinates(rawLat: unknown, rawLon: unknown): { lat: number; lon: number } | null {
  const lat = finiteCoord(rawLat);
  const lon = finiteCoord(rawLon);
  if (lat === null || lon === null) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { lat, lon };
}

function sanitizeSourceUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || /[\s\u0000-\u001f]/.test(trimmed)) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (!url.hostname || url.username || url.password) return null;
  return trimmed;
}

function sanitizeTopicIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    const id = sanitizeLine(entry, 120);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (ids.length >= 64) break;
  }
  return ids;
}

function isPosition(value: unknown): value is number[] {
  if (!Array.isArray(value) || value.length < 2) return false;
  const lon = value[0];
  const lat = value[1];
  if (typeof lon !== 'number' || !Number.isFinite(lon) || lon < -180 || lon > 180) return false;
  if (typeof lat !== 'number' || !Number.isFinite(lat) || lat < -90 || lat > 90) return false;
  for (let i = 2; i < value.length; i += 1) {
    if (typeof value[i] !== 'number' || !Number.isFinite(value[i])) return false;
  }
  return true;
}

function sanitizePositionList(value: unknown): number[][] | null {
  if (!Array.isArray(value)) return null;
  const positions: number[][] = [];
  for (const entry of value) {
    if (!isPosition(entry)) return null;
    positions.push(entry.map((n) => n) as number[]);
  }
  return positions;
}

function sanitizeGeometry(raw: unknown): PublicMarketGeometry | null {
  if (!isPlainObject(raw)) return null;
  const type = raw.type;
  if (typeof type !== 'string' || !(GEOMETRY_TYPES as readonly string[]).includes(type)) return null;
  let coordinates: unknown;
  if (type === 'Point') {
    if (!isPosition(raw.coordinates)) return null;
    coordinates = (raw.coordinates as number[]).map((n) => n);
  } else if (type === 'MultiPoint' || type === 'LineString') {
    const list = sanitizePositionList(raw.coordinates);
    if (!list) return null;
    if (type === 'LineString' && list.length < 2) return null;
    coordinates = list;
  } else if (type === 'MultiLineString' || type === 'Polygon') {
    if (!Array.isArray(raw.coordinates)) return null;
    const lines: number[][][] = [];
    for (const line of raw.coordinates) {
      const list = sanitizePositionList(line);
      if (!list) return null;
      if (type === 'MultiLineString' && list.length < 2) return null;
      if (type === 'Polygon' && list.length < 3) return null;
      lines.push(list);
    }
    coordinates = lines;
  } else if (type === 'MultiPolygon') {
    if (!Array.isArray(raw.coordinates)) return null;
    const polygons: number[][][][] = [];
    for (const polygon of raw.coordinates) {
      if (!Array.isArray(polygon)) return null;
      const rings: number[][][] = [];
      for (const ring of polygon) {
        const list = sanitizePositionList(ring);
        if (!list || list.length < 3) return null;
        rings.push(list);
      }
      polygons.push(rings);
    }
    coordinates = polygons;
  } else {
    return null;
  }
  return { type: type as PublicMarketGeometryType, coordinates };
}

function hasForbiddenWorkflowState(row: RawRow): boolean {
  // Defensive checks for accidentally passed base-table/internal rows. The
  // public views should already exclude these; the adapter must not render
  // withdrawn, unreviewed or internal rows if they ever reach it.
  if (row.withdrawn_at != null && row.withdrawn_at !== '') return true;
  if (row.license_withdrawn_at != null && row.license_withdrawn_at !== '') return true;
  if (typeof row.visibility === 'string' && row.visibility !== 'public') return true;
  if (typeof row.review_status === 'string' && row.review_status !== 'reviewed') return true;
  if (typeof row.license_status === 'string' && row.license_status !== 'approved') return true;
  if (row.is_public_visible === false) return true;
  if (typeof row.source_license_status === 'string' && row.source_license_status !== 'approved') {
    return true;
  }
  return false;
}

/**
 * Validate and sanitize one row from the public market view. Returns null when
 * required attribution/identity/content is missing or the row is in a
 * non-public/withdrawn state. Only whitelist fields are copied.
 */
export function sanitizePublicMarketRow(raw: unknown): PublicMarketEvent | null {
  if (!isPlainObject(raw)) return null;
  if (hasForbiddenWorkflowState(raw)) return null;

  const eventId = sanitizeLine(raw.event_id, 128);
  if (!eventId || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(eventId)) return null;

  const region = sanitizeLine(raw.region, 120);
  if (!region) return null;

  const sourceName = sanitizeLine(raw.source_name, 200);
  if (!sourceName) return null;

  const publicSummary = sanitizeText(raw.public_summary, 2000);
  if (!publicSummary) return null;

  let occurredDatePrecision = sanitizeDatePrecision(raw.occurred_date_precision);
  let occurredOn = sanitizeDate(raw.occurred_on);
  if (occurredDatePrecision === 'unknown' || !occurredOn) {
    occurredDatePrecision = 'unknown';
    occurredOn = null;
  }

  const coords = sanitizeCoordinates(raw.lat, raw.lon);
  const lat = coords ? coords.lat : null;
  const lon = coords ? coords.lon : null;

  const geometry = sanitizeGeometry(raw.geometry);
  let geometryPrecision = sanitizeGeometryPrecision(raw.geometry_precision);
  if ((geometryPrecision === 'exact' || geometryPrecision === 'approx') && (lat === null || lon === null)) {
    // Do not claim precise geography for a row without valid point coordinates.
    geometryPrecision = 'unknown';
  }

  const isUndated = occurredDatePrecision === 'unknown' || occurredOn === null;
  const isLocated = lat !== null && lon !== null;
  const classification: PublicMarketClassification = isUndated
    ? 'undated'
    : isLocated
      ? 'located'
      : 'unlocated';

  return {
    eventId,
    occurredOn,
    occurredDatePrecision,
    publishedOn: sanitizeDate(raw.published_on),
    verifiedOn: sanitizeDate(raw.verified_on),
    region,
    countryCode: sanitizeCountryCode(raw.country_code),
    lat,
    lon,
    geometry,
    geometryPrecision,
    sourceName,
    sourceUrl: sanitizeSourceUrl(raw.source_url),
    sourceLicenseStatus: 'approved',
    publicSummary,
    relatedTopicIds: sanitizeTopicIds(raw.related_topic_ids),
    publishedAt: sanitizeTimestamp(raw.published_at),
    updatedAt: sanitizeTimestamp(raw.updated_at),
    isLocated,
    isUndated,
    classification
  };
}

export function sanitizePublicMarketRows(rows: unknown): PublicMarketEvent[] {
  if (!Array.isArray(rows)) return [];
  const events: PublicMarketEvent[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const event = sanitizePublicMarketRow(row);
    if (!event || seen.has(event.eventId)) continue;
    seen.add(event.eventId);
    events.push(event);
  }
  return events;
}

/**
 * Split sanitized records into exclusive UI buckets:
 *  - undated: occurred_on null / precision unknown (listed apart per PRD)
 *  - unlocated: dated but without valid point coordinates (region-level only)
 *  - located: dated with explicit point coordinates
 */
export function splitPublicMarketEvents(events: readonly PublicMarketEvent[]): PublicMarketSplit {
  const split: PublicMarketSplit = { located: [], unlocated: [], undated: [] };
  for (const event of events) {
    if (event.classification === 'undated') split.undated.push(event);
    else if (event.classification === 'unlocated') split.unlocated.push(event);
    else split.located.push(event);
  }
  return split;
}

export interface PublicMarketFetcherOptions {
  url: string;
  publishableKey: string;
  accessToken?: string | null;
  fetcher?: typeof fetch;
  timeoutMs?: number;
  pageSize?: number;
}

export interface PublicMarketListQuery {
  limit?: number;
  offset?: number;
  region?: string;
  countryCode?: string;
}

export interface PublicMarketFetcher {
  listEvents(query?: PublicMarketListQuery): Promise<PublicMarketEvent[]>;
  getEvent(eventId: string): Promise<PublicMarketEvent | null>;
}

function isLoopbackHost(hostname: string): boolean {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1' || hostname === '[::1]';
}

function validateSupabaseUrl(value: string): URL {
  let base: URL;
  try {
    base = new URL(value);
  } catch {
    throw new Error('Public market reads require a valid Supabase project URL');
  }
  const allowed = base.protocol === 'https:' || (base.protocol === 'http:' && isLoopbackHost(base.hostname));
  if (!allowed) {
    throw new Error('Public market reads require HTTPS (or loopback HTTP) Supabase URL');
  }
  if (base.username || base.password || base.search || base.hash) {
    throw new Error('Public market Supabase URL must not include credentials, query or fragment');
  }
  return base;
}

function validatePublishableKey(value: string): string {
  if (typeof value !== 'string') throw new Error('Public market requires a browser-safe publishable key');
  const key = value.trim();
  if (!key.startsWith('sb_publishable_') || key.length <= 'sb_publishable_'.length || /[\s\u0000-\u001f]/.test(key)) {
    throw new Error('Public market requires a browser-safe publishable key');
  }
  return key;
}

function validateAccessToken(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const token = value.trim();
  if (!token) return null;
  if (/[\s\u0000-\u001f]/.test(token)) throw new Error('Public market access token is invalid');
  return token;
}

function positiveInt(value: unknown, fallback: number, max: number): number {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return fallback;
  return Math.min(max, Math.trunc(number));
}

/**
 * Read-only PostgREST adapter for the public market views. Uses only the
 * publishable key and an optional caller access token (never a service-role or
 * secret key), sends no-store/no-credentials requests, rejects redirects, and
 * refuses non-HTTPS origins except loopback local development.
 */
export function createPublicMarketFetcher(options: PublicMarketFetcherOptions): PublicMarketFetcher {
  const base = validateSupabaseUrl(options.url);
  const publishableKey = validatePublishableKey(options.publishableKey);
  const accessToken = validateAccessToken(options.accessToken);
  const request = options.fetcher ?? fetch;
  const timeoutMs =
    typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? options.timeoutMs
      : 12000;
  const defaultPageSize = positiveInt(options.pageSize, 200, 1000);

  async function requestRows(table: typeof PUBLIC_MARKET_EVENTS_VIEW | typeof PUBLIC_MARKET_DETAIL_VIEW, params: URLSearchParams) {
    const url = new URL('/rest/v1/' + table, base);
    url.search = params.toString();
    const headers: Record<string, string> = {
      apikey: publishableKey,
      Accept: 'application/json'
    };
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    const response = await request(url.toString(), {
      method: 'GET',
      headers,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!response.ok) {
      throw new Error(`Public market data unavailable: ${table} (${response.status})`);
    }
    const body: unknown = await response.json();
    if (!Array.isArray(body)) {
      throw new Error(`Unexpected public market response: ${table}`);
    }
    return body;
  }

  return {
    async listEvents(query: PublicMarketListQuery = {}): Promise<PublicMarketEvent[]> {
      const limit = positiveInt(query.limit, defaultPageSize, 1000) || defaultPageSize;
      const offset = positiveInt(query.offset, 0, 1000000);
      const params = new URLSearchParams({
        select: PUBLIC_MARKET_EVENT_COLUMNS,
        order: 'occurred_on.desc.nullslast,published_on.desc.nullslast,event_id.asc',
        limit: String(limit),
        offset: String(offset)
      });
      if (typeof query.region === 'string' && query.region.trim()) {
        params.set('region', 'eq.' + query.region.trim());
      }
      if (typeof query.countryCode === 'string' && /^[A-Za-z]{2}$/.test(query.countryCode.trim())) {
        params.set('country_code', 'eq.' + query.countryCode.trim().toUpperCase());
      }
      const rows = await requestRows(PUBLIC_MARKET_EVENTS_VIEW, params);
      return sanitizePublicMarketRows(rows);
    },

    async getEvent(eventId: string): Promise<PublicMarketEvent | null> {
      const id = typeof eventId === 'string' ? eventId.trim() : '';
      if (!id) return null;
      const params = new URLSearchParams({
        select: PUBLIC_MARKET_DETAIL_COLUMNS,
        event_id: 'eq.' + id,
        limit: '1',
        order: 'event_id.asc'
      });
      const rows = await requestRows(PUBLIC_MARKET_DETAIL_VIEW, params);
      if (!rows.length) return null;
      return sanitizePublicMarketRow(rows[0]);
    }
  };
}
