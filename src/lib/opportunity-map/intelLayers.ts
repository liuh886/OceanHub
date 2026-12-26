/**
 * Internal-only intelligence map layers (Layer 1 fleet/company dynamics,
 * Layer 2 market opportunities; Layer 3 tracked ITT remains the existing
 * opportunity dataset).
 *
 * Data is loaded from a private internal bundle (never committed, never public).
 * Map rendering follows Map Atlas recipe patterns: lines/symbols/circle layers
 * driven by declarative GeoJSON sources.
 */
import type { LayerSpecification } from 'maplibre-gl';
import type { MapTheme } from './mapStyle';

// Kept local so Node 24 direct TS execution (`test-intel-map.mjs`) needs no bundler resolution.
const INTEL_ICON_IDS = {
  vesselArrow: 'om-intel-vessel-arrow',
  vesselStandby: 'om-intel-vessel-standby',
  fleetZone: 'om-intel-fleet-zone',
  eventPin: 'om-intel-event-pin'
} as const;

export interface CompanyEvent {
  event_id: string;
  company: string;
  is_self_benchmark?: boolean;
  is_tier2_tracker?: boolean;
  status?: string;
  related_opp_id?: string;
  date: string;
  title: string;
  event_type: string;
  region: string;
  location: string;
  lat: number | null;
  lng: number | null;
  geo_precision?: string;
  client: string;
  vessels: string;
  specs: string;
  summary: string;
  signal: string;
  source: string;
  source_file: string;
}

export interface FleetActivity {
  id: string;
  company: string;
  entity_role: string;
  vessels: string[] | string;
  vessel_role: string;
  status: string;
  region: string;
  country: string;
  basin_or_field: string;
  client: string;
  survey_type: string;
  area_sqkm: number | null;
  window: string;
  lat: number | null;
  lon: number | null;
  source_file: string;
  source_id: string;
}

export interface MarketOpportunity {
  // v1.1 fields
  id?: string;
  basin_or_block?: string | null;
  operator?: string | null;
  opportunity_type?: string | null;
  lon?: number | null;
  source_id?: string | null;
  // v1.2 fields
  opp_id?: string;
  opp_type?: string;
  status?: string;
  title?: string;
  location?: string;
  lng?: number | null;
  geo_precision?: string;
  agency?: string | null;
  summary?: string;
  bgp_angle?: string;
  source?: string;
  // shared fields
  region: string;
  country: string;
  survey_type?: string | null;
  area_sqkm?: number | string | null;
  budget_usd_m?: number | string | null;
  window?: string | null;
  deadline?: string | null;
  priority?: string | null;
  lat: number | null;
  source_file: string;
}

/** Normalized market opportunity used by map/detail rendering (supports KB v1.1 and v1.2). */
export interface NormalizedMarketOpportunity {
  id: string;
  title: string;
  region: string;
  country: string;
  location: string;
  operator: string;
  opportunityType: string;
  status: string;
  surveyType: string;
  areaSqkm: string;
  budgetUsdM: string;
  window: string;
  deadline: string;
  priority: string;
  lat: number | null;
  lon: number | null;
  summary: string;
  bgpAngle: string;
  source: string;
  sourceFile: string;
  geoPrecision: string;
}

export function normalizeMarketOpportunity(row: MarketOpportunity): NormalizedMarketOpportunity {
  const lat = finite(row.lat) ? row.lat : null;
  const lon = finite(row.lng) ? row.lng : finite(row.lon) ? row.lon : null;
  const id = text(row.opp_id) || text(row.id);
  const basin = text(row.basin_or_block) || text(row.location);
  const operator = text(row.agency) || text(row.operator);
  const title =
    text(row.title) ||
    basin ||
    operator ||
    `${text(row.country)} ${text(row.survey_type)}`.trim() ||
    id;
  return {
    id,
    title,
    region: text(row.region),
    country: text(row.country),
    location: basin,
    operator,
    opportunityType: text(row.opp_type) || text(row.opportunity_type),
    status: text(row.status),
    surveyType: text(row.survey_type),
    areaSqkm: row.area_sqkm == null ? '' : String(row.area_sqkm),
    budgetUsdM: row.budget_usd_m == null ? '' : String(row.budget_usd_m),
    window: text(row.window),
    deadline: text(row.deadline),
    priority: text(row.priority) || 'none',
    lat,
    lon,
    summary: text(row.summary),
    bgpAngle: text(row.bgp_angle),
    source: text(row.source) || text(row.source_id),
    sourceFile: text(row.source_file),
    geoPrecision: text(row.geo_precision)
  };
}

export interface FleetTrackPosition {
  observed_at: string;
  lat: number;
  lon: number;
  sog: number | null;
  cog: number | null;
  source_provider: string;
  source_url: string | null;
  within_window?: boolean;
}

export interface FleetTrackVessel {
  vessel_key: string;
  name: string;
  company: string;
  entity_role?: string;
  vessel_role?: string;
  status?: string;
  activity_status?: string;
  last_seen_age_days?: number | null;
  imo?: string | null;
  mmsi?: string | null;
  callsign?: string | null;
  flag?: string | null;
  vessel_type?: string | null;
  latest_position?: FleetTrackPosition | null;
  track?: { type: 'MultiLineString'; coordinates: number[][][] } | null;
  window_point_count?: number;
  first_seen_in_window?: string | null;
  last_seen_in_window?: string | null;
  collect_status?: string | null;
}

export interface FleetTracks30d {
  window_days: number;
  standby_threshold_days?: number;
  standby_rule?: string;
  generated_at?: string;
  source?: string;
  track_rule?: string;
  vessels: FleetTrackVessel[];
}

export interface IntelMapBundle {
  schema_version: string;
  audience?: string;
  generated_at?: string;
  kb_generated_at?: string;
  kb_schema_version?: string | number;
  source_ledger_ref?: string;
  layer_company_events?: CompanyEvent[];
  layer_fleet_activity?: FleetActivity[];
  layer_market_opportunities?: MarketOpportunity[];
  fleet_tracks_30d?: FleetTracks30d | null;
  layer_tracked_itts?: Record<string, unknown>;
}

export const INTEL_SOURCE_IDS = {
  companyEvents: 'om-intel-company-events',
  fleetActivity: 'om-intel-fleet-activity',
  aisTracks: 'om-intel-ais-tracks',
  aisLatest: 'om-intel-ais-latest',
  market: 'om-intel-market'
} as const;

export const INTEL_LAYER_IDS = {
  aisTracks: 'om-intel-ais-track-line',
  aisStandbyTracks: 'om-intel-ais-standby-track',
  market: 'om-intel-market-point',
  fleetActivity: 'om-intel-fleet-activity-point',
  companyEvents: 'om-intel-company-event-point',
  aisLatest: 'om-intel-ais-latest-point'
} as const;

export const INTEL_LAYER_ID_LIST = Object.values(INTEL_LAYER_IDS);

/**
 * Reserved Supabase business-layer IDs used to deliver the internal intel
 * bundle through the existing reviewed `om_layers` / `om_map_features`
 * channel. These layers are forced internal-only by a database constraint and
 * are consumed by the intel UI rather than the generic business overlay.
 */
export const INTEL_PROD_LAYER_IDS = {
  companyEvents: 'oc-intel-company-events',
  fleetActivity: 'oc-intel-fleet-activity',
  aisTracks: 'oc-intel-ais-tracks',
  aisLatest: 'oc-intel-ais-latest',
  market: 'oc-intel-market'
} as const;

export const INTEL_PROD_LAYER_ID_LIST = Object.values(INTEL_PROD_LAYER_IDS);

export function isIntelProductionLayerId(layerId: string | undefined | null): boolean {
  return Boolean(layerId) && (INTEL_PROD_LAYER_ID_LIST as readonly string[]).includes(layerId as string);
}

export interface IntelImportLayerDefinition {
  layerId: string;
  titleZh: string;
  titleEn: string;
  geometryType: 'point' | 'line';
  style: { color: string; opacity: number; width?: number; radius?: number };
  defaultVisible: boolean;
  minZoom: number;
  maxZoom: number;
}

export interface IntelImportFeature {
  type: 'Feature';
  id: string;
  geometry: { type: string; coordinates: unknown };
  properties: Record<string, unknown>;
}

export interface IntelImportLayer {
  layer: IntelImportLayerDefinition;
  features: IntelImportFeature[];
}

export interface ProductionIntelFeature {
  id?: string;
  geometry?: { type?: string; coordinates?: unknown } | null;
  properties?: Record<string, unknown> | null;
}

const INTEL_PROD_LAYER_DEFS: IntelImportLayerDefinition[] = [
  {
    layerId: INTEL_PROD_LAYER_IDS.companyEvents,
    titleZh: '内部情报 · 公司事件',
    titleEn: 'Internal Intel - Company Events',
    geometryType: 'point',
    style: { color: '#22d3ee', opacity: 0.9, radius: 5 },
    defaultVisible: false,
    minZoom: 0,
    maxZoom: 22
  },
  {
    layerId: INTEL_PROD_LAYER_IDS.fleetActivity,
    titleZh: '内部情报 · 船队活动',
    titleEn: 'Internal Intel - Fleet Activity',
    geometryType: 'point',
    style: { color: '#a78bfa', opacity: 0.85, radius: 5 },
    defaultVisible: false,
    minZoom: 0,
    maxZoom: 22
  },
  {
    layerId: INTEL_PROD_LAYER_IDS.aisTracks,
    titleZh: '内部情报 · AIS 近 30 天轨迹',
    titleEn: 'Internal Intel - AIS 30d Tracks',
    geometryType: 'line',
    style: { color: '#38bdf8', opacity: 0.75, width: 1.5 },
    defaultVisible: false,
    minZoom: 0,
    maxZoom: 22
  },
  {
    layerId: INTEL_PROD_LAYER_IDS.aisLatest,
    titleZh: '内部情报 · AIS 最新船位',
    titleEn: 'Internal Intel - AIS Latest Positions',
    geometryType: 'point',
    style: { color: '#38bdf8', opacity: 0.95, radius: 5 },
    defaultVisible: false,
    minZoom: 0,
    maxZoom: 22
  },
  {
    layerId: INTEL_PROD_LAYER_IDS.market,
    titleZh: '内部情报 · 市场机会',
    titleEn: 'Internal Intel - Market Opportunities',
    geometryType: 'point',
    style: { color: '#ef4444', opacity: 0.9, radius: 6 },
    defaultVisible: false,
    minZoom: 0,
    maxZoom: 22
  }
];

function intelSnapshotMeta(bundle: IntelMapBundle): Record<string, unknown> {
  const tracks = bundle.fleet_tracks_30d ?? null;
  const vessels = tracks?.vessels ?? [];
  const unlocated = vessels
    .filter((vessel) => {
      const hasTrack = Boolean(vessel.track?.coordinates?.length);
      const latest = vessel.latest_position;
      const hasLatest = Boolean(latest && finite(latest.lat) && finite(latest.lon));
      return Boolean(vessel.vessel_key) && !hasTrack && !hasLatest;
    })
    .map((vessel) => ({ ...vessel, track: null }));
  return {
    schema_version: bundle.schema_version || 'oceanhub.intel_map_bundle.v1',
    audience: bundle.audience ?? 'internal_full',
    generated_at: bundle.generated_at ?? null,
    kb_generated_at: bundle.kb_generated_at ?? null,
    kb_schema_version: bundle.kb_schema_version ?? null,
    source_ledger_ref: bundle.source_ledger_ref ?? null,
    window_days: tracks?.window_days ?? 30,
    standby_threshold_days: tracks?.standby_threshold_days ?? 28,
    standby_rule: tracks?.standby_rule ?? null,
    source: tracks?.source ?? null,
    track_rule: tracks?.track_rule ?? null,
    ...(unlocated.length ? { unlocated_vessels: unlocated } : {})
  };
}

/**
 * Convert the private intel bundle into import-ready layers/features that pass
 * `cleanLayer` + `cleanFeatures` in supabase/functions/_shared/data-validation.mjs.
 * Feature properties carry the original record plus `intelKind`, `intel_meta`
 * (snapshot metadata) and `intel_order` (vessel ordering); geometry holds the
 * mapped coordinates / MultiLineString track.
 */
export function buildIntelImportLayers(bundle: IntelMapBundle): IntelImportLayer[] {
  const meta = intelSnapshotMeta(bundle);
  const featuresById = new Map<string, IntelImportFeature[]>();
  const add = (layerId: string, feature: IntelImportFeature) => {
    const list = featuresById.get(layerId);
    if (list) list.push(feature);
    else featuresById.set(layerId, [feature]);
  };

  (bundle.layer_company_events ?? []).forEach((event, index) => {
    if (!finite(event.lat) || !finite(event.lng)) return;
    add(INTEL_PROD_LAYER_IDS.companyEvents, {
      type: 'Feature',
      id: event.event_id || `event-${index + 1}`,
      geometry: { type: 'Point', coordinates: [event.lng, event.lat] },
      properties: { ...event, intelKind: 'company_event', intel_meta: meta }
    });
  });

  (bundle.layer_fleet_activity ?? []).forEach((activity, index) => {
    if (!finite(activity.lat) || !finite(activity.lon)) return;
    add(INTEL_PROD_LAYER_IDS.fleetActivity, {
      type: 'Feature',
      id: activity.id || `activity-${index + 1}`,
      geometry: { type: 'Point', coordinates: [activity.lon, activity.lat] },
      properties: { ...activity, intelKind: 'fleet_activity', intel_meta: meta }
    });
  });

  (bundle.layer_market_opportunities ?? []).forEach((raw, index) => {
    const normalized = normalizeMarketOpportunity(raw);
    if (!finite(normalized.lat) || !finite(normalized.lon)) return;
    add(INTEL_PROD_LAYER_IDS.market, {
      type: 'Feature',
      id: normalized.id || `market-${index + 1}`,
      geometry: { type: 'Point', coordinates: [normalized.lon, normalized.lat] },
      properties: { ...raw, intelKind: 'market_opportunity', intel_meta: meta }
    });
  });

  (bundle.fleet_tracks_30d?.vessels ?? []).forEach((vessel, index) => {
    if (!vessel.vessel_key) return;
    const base: Record<string, unknown> = { ...vessel };
    delete base.track;
    const shared = { ...base, intel_meta: meta, intel_order: index };
    const track = vessel.track;
    if (track && track.type === 'MultiLineString' && Array.isArray(track.coordinates) && track.coordinates.length) {
      add(INTEL_PROD_LAYER_IDS.aisTracks, {
        type: 'Feature',
        id: `track-${vessel.vessel_key}`,
        geometry: { type: 'MultiLineString', coordinates: track.coordinates },
        properties: { ...shared, intelKind: 'ais_track' }
      });
    }
    const latest = vessel.latest_position;
    if (latest && finite(latest.lat) && finite(latest.lon)) {
      add(INTEL_PROD_LAYER_IDS.aisLatest, {
        type: 'Feature',
        id: `latest-${vessel.vessel_key}`,
        geometry: { type: 'Point', coordinates: [latest.lon, latest.lat] },
        properties: { ...shared, intelKind: 'ais_position' }
      });
    }
  });

  return INTEL_PROD_LAYER_DEFS.map((layer) => ({
    layer,
    features: featuresById.get(layer.layerId) ?? []
  }));
}

function pointCoordinate(geometry: ProductionIntelFeature['geometry']): [number, number] | null {
  if (!geometry || typeof geometry !== 'object' || geometry.type !== 'Point' || !Array.isArray(geometry.coordinates)) {
    return null;
  }
  const [lon, lat] = geometry.coordinates;
  return finite(lon) && finite(lat) ? [lon, lat] : null;
}

function stripIntelKeys(properties: Record<string, unknown> | null | undefined): Record<string, unknown> {
  const copy = { ...(properties ?? {}) };
  delete copy.intelKind;
  delete copy.intel_meta;
  delete copy.intel_order;
  return copy;
}

function readIntelMeta(byLayer: Record<string, ProductionIntelFeature[]>): Record<string, unknown> {
  for (const features of Object.values(byLayer)) {
    for (const feature of features ?? []) {
      const meta = feature.properties?.intel_meta;
      if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
        return meta as Record<string, unknown>;
      }
    }
  }
  return {};
}

/**
 * Reconstruct the same IntelMapBundle shape from reviewed Supabase
 * `om_map_features` rows returned by the existing business-layer repository.
 */
export function buildIntelBundleFromLayerFeatures(
  byLayer: Record<string, ProductionIntelFeature[]>
): IntelMapBundle | null {
  const events = (byLayer[INTEL_PROD_LAYER_IDS.companyEvents] ?? []).map((feature) => {
    const properties = stripIntelKeys(feature.properties);
    const point = pointCoordinate(feature.geometry);
    if (point) {
      if (!finite(properties.lng)) properties.lng = point[0];
      if (!finite(properties.lat)) properties.lat = point[1];
    }
    return properties as unknown as CompanyEvent;
  });
  const activities = (byLayer[INTEL_PROD_LAYER_IDS.fleetActivity] ?? []).map((feature) => {
    const properties = stripIntelKeys(feature.properties);
    const point = pointCoordinate(feature.geometry);
    if (point) {
      if (!finite(properties.lon)) properties.lon = point[0];
      if (!finite(properties.lat)) properties.lat = point[1];
    }
    return properties as unknown as FleetActivity;
  });
  const market = (byLayer[INTEL_PROD_LAYER_IDS.market] ?? []).map((feature) => {
    const properties = stripIntelKeys(feature.properties);
    const point = pointCoordinate(feature.geometry);
    if (point) {
      if (!finite(properties.lng) && !finite(properties.lon)) properties.lng = point[0];
      if (!finite(properties.lat)) properties.lat = point[1];
    }
    return properties as unknown as MarketOpportunity;
  });

  const vesselMap = new Map<string, FleetTrackVessel>();
  const vesselOrder: string[] = [];
  const orderByKey = new Map<string, number>();
  const ingestVessel = (feature: ProductionIntelFeature, kind: 'ais_track' | 'ais_position') => {
    const rawOrder = Number(feature.properties?.intel_order);
    const properties = stripIntelKeys(feature.properties);
    const key = text(properties.vessel_key);
    if (!key) return;
    if (!vesselMap.has(key)) vesselOrder.push(key);
    if (Number.isFinite(rawOrder)) orderByKey.set(key, rawOrder);
    const existing = vesselMap.get(key) as unknown as Record<string, unknown> | undefined;
    const merged: Record<string, unknown> = { ...(existing ?? {}), ...properties };
    if (kind === 'ais_track') {
      const geometry = feature.geometry;
      if (geometry?.type === 'MultiLineString' && Array.isArray(geometry.coordinates)) {
        merged.track = { type: 'MultiLineString', coordinates: geometry.coordinates };
      } else if (geometry?.type === 'LineString' && Array.isArray(geometry.coordinates)) {
        merged.track = { type: 'MultiLineString', coordinates: [geometry.coordinates] };
      }
    } else {
      const point = pointCoordinate(feature.geometry);
      if (point) {
        const fromProps = properties.latest_position;
        const existingLatest =
          fromProps && typeof fromProps === 'object' && !Array.isArray(fromProps)
            ? { ...(fromProps as Record<string, unknown>) }
            : existing?.latest_position && typeof existing.latest_position === 'object'
              ? { ...(existing.latest_position as Record<string, unknown>) }
              : {};
        merged.latest_position = {
          ...existingLatest,
          lat: finite(existingLatest.lat) ? existingLatest.lat : point[1],
          lon: finite(existingLatest.lon) ? existingLatest.lon : point[0]
        };
      }
    }
    vesselMap.set(key, merged as unknown as FleetTrackVessel);
  };
  for (const feature of byLayer[INTEL_PROD_LAYER_IDS.aisTracks] ?? []) ingestVessel(feature, 'ais_track');
  for (const feature of byLayer[INTEL_PROD_LAYER_IDS.aisLatest] ?? []) ingestVessel(feature, 'ais_position');

  const meta = readIntelMeta(byLayer);
  const unlocated = Array.isArray(meta.unlocated_vessels) ? meta.unlocated_vessels : [];
  for (const raw of unlocated) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const props = stripIntelKeys(raw as Record<string, unknown>);
    const key = text(props.vessel_key);
    if (!key || vesselMap.has(key)) continue;
    vesselOrder.push(key);
    vesselMap.set(key, { ...props, track: null } as unknown as FleetTrackVessel);
  }

  if (!events.length && !activities.length && !market.length && !vesselOrder.length) return null;

  const metaText = (key: string): string | undefined => {
    const value = meta[key];
    return typeof value === 'string' && value ? value : undefined;
  };
  const metaNumber = (key: string, fallback: number): number => {
    const value = meta[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  };
  const kbSchema = meta.kb_schema_version;
  const orderedVessels = [...vesselOrder].sort((a, b) => {
    const ao = orderByKey.get(a);
    const bo = orderByKey.get(b);
    if (ao !== undefined && bo !== undefined) return ao - bo;
    return vesselOrder.indexOf(a) - vesselOrder.indexOf(b);
  }).map((key) => vesselMap.get(key)!).filter(Boolean);

  const tracks: FleetTracks30d = {
    window_days: metaNumber('window_days', 30),
    standby_threshold_days: metaNumber('standby_threshold_days', 28),
    ...(metaText('standby_rule') ? { standby_rule: metaText('standby_rule') } : {}),
    ...(metaText('generated_at') ? { generated_at: metaText('generated_at') } : {}),
    ...(metaText('source') ? { source: metaText('source') } : {}),
    ...(metaText('track_rule') ? { track_rule: metaText('track_rule') } : {}),
    vessels: orderedVessels
  };

  return {
    schema_version: metaText('schema_version') ?? 'oceanhub.intel_map_bundle.v1',
    ...(metaText('audience') ? { audience: metaText('audience') } : {}),
    ...(metaText('generated_at') ? { generated_at: metaText('generated_at') } : {}),
    ...(metaText('kb_generated_at') ? { kb_generated_at: metaText('kb_generated_at') } : {}),
    ...(typeof kbSchema === 'number' || typeof kbSchema === 'string' ? { kb_schema_version: kbSchema } : {}),
    ...(metaText('source_ledger_ref') ? { source_ledger_ref: metaText('source_ledger_ref') } : {}),
    layer_company_events: events,
    layer_fleet_activity: activities,
    layer_market_opportunities: market,
    fleet_tracks_30d: tracks
  };
}

export function isIntelLayerId(layerId: string | undefined): boolean {
  return Boolean(layerId) && (INTEL_LAYER_ID_LIST as readonly string[]).includes(layerId!);
}

export const EVENT_TYPE_LABELS: Record<string, string> = {
  contract_award: '合同授标',
  multi_client: '多用户资料',
  obn: 'OBN 节点',
  fleet_move: '船队调动',
  wind_ccs: '海风 / CCS',
  corporate: '公司动态',
  vessel_sale: '船舶交易',
  financing: '融资 / 财务',
  partnership: '合作 / 联盟',
  other: '其他'
};

export const OPPORTUNITY_TYPE_LABELS: Record<string, string> = {
  active_tender: '在投招标',
  pre_itt_ep: 'Pre-ITT / 环评窗口',
  licensing_round: '区块许可轮次',
  psc_commitment: 'PSC 硬承诺',
  multi_client_prefund: '多用户预融资',
  national_program: '国家计划',
  ccs_storage: 'CCS 封存',
  frontier_seismic: '前沿地震',
  pre_itt: 'Pre-ITT',
  tender: '招标'
};

// Restrained semantic colors (Visual Grammar 2.0):
//   Market opportunities carry priority hue; vessels, fleet activity zones and
//   corporate events are distinguished by geometry (chevron / square / diamond)
//   and stay calm slate/teal unless focused.
export const PRIORITY_COLORS: Record<string, string> = {
  P0: '#F59E0B',
  P1: '#0EA5E9',
  P2: '#64748B'
};

export const VESSEL_ROLE_LABELS: Record<string, string> = {
  streamer: '拖缆',
  obn: 'OBN',
  source: '震源',
  csem: 'CSEM',
  das: 'DAS'
};

export const FLEET_STATUS_LABELS: Record<string, string> = {
  active: '在营',
  mobilizing: '动员中',
  upcoming_2027: '2027 预定',
  repair: '维修'
};

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function companyColor(_company: string): string {
  // Rainbow 14-company hashing removed in Visual Grammar 2.0 to avoid confetti maps.
  return '#0F6A5B';
}

export function createIntelLayerSpecs(
  _bundle?: IntelMapBundle | null,
  theme: MapTheme = 'light',
  focusedCompany?: string | null
): LayerSpecification[] {
  const isLight = theme === 'light';
  const vesselColor = isLight ? '#0F6A5B' : '#38D2C6';
  const standbyColor = isLight ? '#B45309' : '#ECC45E';
  const trackColor = isLight ? '#0B5E68' : '#38D2C6';
  const contextColor = isLight ? '#485866' : '#94A3B8';
  const focusColor = isLight ? '#0B5E68' : '#4DA3FF';
  const benchmarkColor = isLight ? '#B45309' : '#ECC45E';
  const haloColor = isLight ? '#FFFFFF' : '#06101B';
  const focus = text(focusedCompany ?? '');

  const matchFocusOpacity = (base: number, dim: number) =>
    focus
      ? (['case', ['==', ['get', 'company'], focus], 1, dim] as never)
      : base;

  const matchFocusColor = (base: string) =>
    focus
      ? (['case', ['==', ['get', 'company'], focus], focusColor, base] as never)
      : base;

  return [
    {
      id: INTEL_LAYER_IDS.aisTracks,
      type: 'line',
      source: INTEL_SOURCE_IDS.aisTracks,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': matchFocusColor(trackColor),
        'line-width': focus ? (['case', ['==', ['get', 'company'], focus], 2.4, 1.1] as never) : 1.4,
        'line-opacity': matchFocusOpacity(0.55, 0.14)
      },
      filter: ['!=', ['get', 'activity_status'], 'suspected_standby'] as never
    },
    {
      id: INTEL_LAYER_IDS.aisStandbyTracks,
      type: 'line',
      source: INTEL_SOURCE_IDS.aisTracks,
      filter: ['==', ['get', 'activity_status'], 'suspected_standby'] as never,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': standbyColor,
        'line-width': 1.2,
        'line-opacity': matchFocusOpacity(0.45, 0.12),
        'line-dasharray': [2, 3]
      }
    },
    {
      id: INTEL_LAYER_IDS.market,
      type: 'circle',
      source: INTEL_SOURCE_IDS.market,
      paint: {
        'circle-color': [
          'match',
          ['get', 'priority'],
          'P0',
          PRIORITY_COLORS.P0,
          'P1',
          PRIORITY_COLORS.P1,
          'P2',
          PRIORITY_COLORS.P2,
          '#64748B'
        ] as never,
        'circle-radius': 6,
        'circle-opacity': 0.94,
        'circle-stroke-color': haloColor,
        'circle-stroke-width': 1.5
      }
    },
    {
      id: INTEL_LAYER_IDS.fleetActivity,
      type: 'symbol',
      source: INTEL_SOURCE_IDS.fleetActivity,
      layout: {
        'icon-image': INTEL_ICON_IDS.fleetZone,
        'icon-size': 0.44,
        'icon-allow-overlap': true,
        'icon-ignore-placement': true
      },
      paint: {
        'icon-color': matchFocusColor(contextColor),
        'icon-opacity': matchFocusOpacity(0.76, 0.16),
        'icon-halo-color': haloColor,
        'icon-halo-width': 0.8
      }
    },
    {
      id: INTEL_LAYER_IDS.companyEvents,
      type: 'symbol',
      source: INTEL_SOURCE_IDS.companyEvents,
      layout: {
        'icon-image': INTEL_ICON_IDS.eventPin,
        'icon-size': [
          'case',
          ['==', ['get', 'is_self_benchmark'], 1], 0.56,
          ['==', ['get', 'is_tier2_tracker'], 1], 0.34,
          0.42
        ] as never,
        'icon-allow-overlap': true,
        'icon-ignore-placement': true
      },
      paint: {
        'icon-color': focus
          ? ([
              'case',
              ['==', ['get', 'company'], focus], focusColor,
              ['==', ['get', 'is_self_benchmark'], 1], benchmarkColor,
              contextColor
            ] as never)
          : ([
              'case',
              ['==', ['get', 'is_self_benchmark'], 1], benchmarkColor,
              contextColor
            ] as never),
        'icon-opacity': matchFocusOpacity(0.78, 0.16),
        'icon-halo-color': haloColor,
        'icon-halo-width': 0.9
      }
    },
    {
      id: INTEL_LAYER_IDS.aisLatest,
      type: 'symbol',
      source: INTEL_SOURCE_IDS.aisLatest,
      layout: {
        'icon-image': [
          'case',
          ['==', ['get', 'activity_status'], 'suspected_standby'], INTEL_ICON_IDS.vesselStandby,
          INTEL_ICON_IDS.vesselArrow
        ] as never,
        'icon-size': [
          'case',
          ['==', ['get', 'activity_status'], 'suspected_standby'], 0.46,
          0.52
        ] as never,
        'icon-rotate': [
          'case',
          ['==', ['get', 'activity_status'], 'suspected_standby'], 0,
          ['coalesce', ['to-number', ['get', 'cog']], 0]
        ] as never,
        'icon-rotation-alignment': 'map',
        'icon-allow-overlap': true,
        'icon-ignore-placement': true
      },
      paint: {
        'icon-color': focus
          ? ([
              'case',
              ['==', ['get', 'company'], focus], focusColor,
              ['==', ['get', 'activity_status'], 'suspected_standby'], standbyColor,
              vesselColor
            ] as never)
          : ([
              'case',
              ['==', ['get', 'activity_status'], 'suspected_standby'], standbyColor,
              vesselColor
            ] as never),
        'icon-opacity': matchFocusOpacity(0.95, 0.18),
        'icon-halo-color': haloColor,
        'icon-halo-width': 1
      }
    }
  ];
}

function featureCollection(features: unknown[]): { type: 'FeatureCollection'; features: unknown[] } {
  return { type: 'FeatureCollection', features };
}

export function defaultIntelBundleUrl(bundleUrl: string): string {
  try {
    return new URL('intel-map-bundle.json', new URL(bundleUrl, window.location.href)).href;
  } catch {
    return 'http://127.0.0.1:8787/intel-map-bundle.json';
  }
}

export function parseIntelBundle(raw: unknown): IntelMapBundle {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Intel bundle must be an object');
  }
  const bundle = raw as Record<string, unknown>;
  for (const key of ['layer_company_events', 'layer_fleet_activity', 'layer_market_opportunities']) {
    if (bundle[key] !== undefined && !Array.isArray(bundle[key])) {
      throw new Error(`Intel bundle ${key} must be an array`);
    }
  }
  return bundle as unknown as IntelMapBundle;
}

export async function fetchIntelBundle(url: string): Promise<IntelMapBundle | null> {
  const parsed = new URL(url, window.location.href);
  const loopback =
    parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '::1';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback)) {
    throw new Error('Intel bundle must use HTTPS or loopback HTTP');
  }
  const response = await fetch(parsed.toString(), {
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(12000)
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Intel bundle unavailable (${response.status})`);
  return parseIntelBundle(await response.json());
}

export function buildIntelFeatureCollections(bundle: IntelMapBundle | null) {
  const events = bundle?.layer_company_events ?? [];
  const activities = bundle?.layer_fleet_activity ?? [];
  const opportunities = bundle?.layer_market_opportunities ?? [];
  const tracks = bundle?.fleet_tracks_30d?.vessels ?? [];

  const eventFeatures = events
    .filter((event) => finite(event.lat) && finite(event.lng))
    .map((event) => ({
      type: 'Feature',
      id: event.event_id,
      geometry: { type: 'Point', coordinates: [event.lng, event.lat] },
      properties: {
        intelKind: 'company_event',
        event_id: event.event_id,
        company: event.company,
        is_self_benchmark: event.is_self_benchmark ? 1 : 0,
        is_tier2_tracker: event.is_tier2_tracker ? 1 : 0,
        status: event.status ?? '',
        related_opp_id: event.related_opp_id ?? '',
        date: event.date,
        title: event.title,
        event_type: event.event_type,
        region: event.region,
        location: event.location,
        geo_precision: event.geo_precision ?? '',
        client: event.client ?? '',
        vessels: text(event.vessels),
        specs: event.specs ?? '',
        summary: event.summary ?? '',
        signal: event.signal ?? '',
        source: event.source ?? '',
        source_file: event.source_file ?? ''
      }
    }));

  const activityFeatures = activities
    .filter((activity) => finite(activity.lat) && finite(activity.lon))
    .map((activity) => ({
      type: 'Feature',
      id: activity.id,
      geometry: { type: 'Point', coordinates: [activity.lon, activity.lat] },
      properties: {
        intelKind: 'fleet_activity',
        id: activity.id,
        company: activity.company,
        entity_role: activity.entity_role ?? '',
        vessel_role: activity.vessel_role ?? '',
        status: activity.status ?? '',
        region: activity.region ?? '',
        country: activity.country ?? '',
        basin_or_field: activity.basin_or_field ?? '',
        client: activity.client ?? '',
        survey_type: activity.survey_type ?? '',
        area_sqkm: activity.area_sqkm ?? '',
        window: activity.window ?? '',
        vessels: Array.isArray(activity.vessels)
          ? activity.vessels.join(', ')
          : text(activity.vessels),
        source_file: activity.source_file ?? '',
        source_id: activity.source_id ?? ''
      }
    }));

  const marketFeatures = opportunities
    .map((raw) => normalizeMarketOpportunity(raw))
    .filter((opportunity) => finite(opportunity.lat) && finite(opportunity.lon))
    .map((opportunity) => ({
      type: 'Feature',
      id: opportunity.id,
      geometry: { type: 'Point', coordinates: [opportunity.lon, opportunity.lat] },
      properties: {
        intelKind: 'market_opportunity',
        id: opportunity.id,
        title: opportunity.title,
        region: opportunity.region,
        country: opportunity.country,
        basin_or_block: opportunity.location,
        operator: opportunity.operator,
        opportunity_type: opportunity.opportunityType,
        status: opportunity.status,
        survey_type: opportunity.surveyType,
        area_sqkm: opportunity.areaSqkm,
        budget_usd_m: opportunity.budgetUsdM,
        window: opportunity.window,
        deadline: opportunity.deadline,
        priority: opportunity.priority,
        summary: opportunity.summary,
        bgp_angle: opportunity.bgpAngle,
        geo_precision: opportunity.geoPrecision,
        source: opportunity.source,
        source_file: opportunity.sourceFile
      }
    }));

  const aisTrackFeatures: unknown[] = [];
  const aisLatestFeatures: unknown[] = [];
  for (const vessel of tracks) {
    if (vessel.track && Array.isArray(vessel.track.coordinates) && vessel.track.coordinates.length) {
      aisTrackFeatures.push({
        type: 'Feature',
        id: `track-${vessel.vessel_key}`,
        geometry: vessel.track,
        properties: {
          intelKind: 'ais_track',
          vessel_key: vessel.vessel_key,
          name: vessel.name,
          company: vessel.company,
          entity_role: vessel.entity_role ?? '',
          vessel_role: vessel.vessel_role ?? '',
          status: vessel.status ?? '',
          imo: vessel.imo ?? '',
          mmsi: vessel.mmsi ?? '',
          point_count: vessel.window_point_count ?? 0,
          first_seen: vessel.first_seen_in_window ?? '',
          last_seen: vessel.last_seen_in_window ?? '',
          activity_status: vessel.activity_status ?? 'unknown',
          last_seen_age_days: vessel.last_seen_age_days ?? ''
        }
      });
    }
    const latest = vessel.latest_position;
    if (latest && finite(latest.lat) && finite(latest.lon) && latest.within_window !== false) {
      aisLatestFeatures.push({
        type: 'Feature',
        id: `latest-${vessel.vessel_key}`,
        geometry: { type: 'Point', coordinates: [latest.lon, latest.lat] },
        properties: {
          intelKind: 'ais_position',
          vessel_key: vessel.vessel_key,
          name: vessel.name,
          company: vessel.company,
          entity_role: vessel.entity_role ?? '',
          vessel_role: vessel.vessel_role ?? '',
          status: vessel.status ?? '',
          activity_status: vessel.activity_status ?? 'unknown',
          last_seen_age_days: vessel.last_seen_age_days ?? '',
          imo: vessel.imo ?? '',
          mmsi: vessel.mmsi ?? '',
          flag: vessel.flag ?? '',
          vessel_type: vessel.vessel_type ?? '',
          observed_at: latest.observed_at,
          sog: latest.sog ?? '',
          cog: latest.cog ?? '',
          source_provider: latest.source_provider,
          source_url: latest.source_url ?? '',
          point_count: vessel.window_point_count ?? 0
        }
      });
    }
  }

  return {
    [INTEL_SOURCE_IDS.companyEvents]: featureCollection(eventFeatures),
    [INTEL_SOURCE_IDS.fleetActivity]: featureCollection(activityFeatures),
    [INTEL_SOURCE_IDS.aisTracks]: featureCollection(aisTrackFeatures),
    [INTEL_SOURCE_IDS.aisLatest]: featureCollection(aisLatestFeatures),
    [INTEL_SOURCE_IDS.market]: featureCollection(marketFeatures)
  };
}

export function intelBundleCounts(bundle: IntelMapBundle | null) {
  const events = bundle?.layer_company_events?.length ?? 0;
  const fleetActivities = bundle?.layer_fleet_activity?.length ?? 0;
  const marketOpportunities = bundle?.layer_market_opportunities?.length ?? 0;
  const mappedMarket = (bundle?.layer_market_opportunities ?? []).filter((raw) => {
    const item = normalizeMarketOpportunity(raw);
    return finite(item.lat) && finite(item.lon);
  }).length;
  const trackVessels = bundle?.fleet_tracks_30d?.vessels ?? [];
  const trackedVessels = trackVessels.filter(
    (vessel) => vessel.latest_position && vessel.latest_position.within_window !== false
  ).length;
  const standbyVessels = trackVessels.filter(
    (vessel) => vessel.activity_status === 'suspected_standby'
  ).length;
  const trackPoints = trackVessels.reduce((sum, vessel) => sum + (vessel.window_point_count ?? 0), 0);
  const rawWindowDays = Number(bundle?.fleet_tracks_30d?.window_days);
  const windowDays = Number.isFinite(rawWindowDays) && rawWindowDays > 0 ? rawWindowDays : 30;
  const rawThresholdDays = Number(bundle?.fleet_tracks_30d?.standby_threshold_days);
  const standbyThresholdDays = Number.isFinite(rawThresholdDays) && rawThresholdDays > 0 ? rawThresholdDays : 28;
  return {
    events,
    fleetActivities,
    marketOpportunities,
    mappedMarket,
    trackedVessels,
    standbyVessels,
    trackPoints,
    windowDays,
    standbyThresholdDays
  };
}
