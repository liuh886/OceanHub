/**
 * Opportunity Map client assembly.
 *
 * Responsibilities:
 *  - create the flat MapLibre map and swap the basemap on theme changes
 *  - keep map sources, filter chips, lists, feed and stats in sync
 *  - render country dossier / opportunity detail as DOM panels
 *  - persist selection, filters, layers and camera in the URL
 *
 * Data selection lives in WS1 modules (`aggregate`, `filters`, `staticRepository`,
 * `urlState`); this file only wires state to the map and DOM.
 */
import type { GeoJSONSource, MapGeoJSONFeature } from 'maplibre-gl';
// Vite emits the self-contained MapLibre worker as a standalone asset. Without
// this explicit URL, pre-bundled dependencies resolve the worker next to the
// optimized dep file and fail to load it.
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import type { AtlasMapComponent } from './atlas-map-component.js';
import { seedDataset } from '../../data/opportunity-map/seed';
import {
  aggregateCountries,
  computeStats,
  getCountryDossier,
  getOpportunityDetail
} from './aggregate';
import { countActiveFilters, defaultFilters, filterRecords, UNKNOWN_REGION, withinDeadline, type FilterLookup } from './filters';
import { showReport } from './report';
import type { OpportunityMapRepository } from './repository';
import { createStaticRepository } from './staticRepository';
import { createSupabaseRepository } from './supabaseRepository';
import { opportunityMapSupabase } from './supabaseConfig';
import { getOceanHubAccountState, openOceanHubAccount } from '../account';
import { callOceanHubData } from './dataApi';
import {
  createBusinessLayerRepository, businessFeatureCollection, businessMapLayers,
  businessLayerIds, businessSourceId, type BusinessLayer, type BusinessFeature
} from './businessLayers';
import { DEFAULT_VIEW } from './urlState';
import { MapRuntime, fittedWorldZoom, isMobileViewport } from './runtime/mapRuntime';
import { SessionLifecycle } from './runtime/session';
import {
  WorkspaceState,
  cloneFilters,
  safeReadViewState,
  toggleIn
} from './runtime/workspaceState';
import {
  CATEGORY_LABELS_ZH,
  CATEGORY_ORDER,
  DISPLAY_STATUS_ORDER,
  INTEL_TYPE_LABELS_ZH,
  LIFECYCLE_COLORS,
  LIFECYCLE_LABELS_ZH,
  LOCATION_CONFIDENCE_LABELS_ZH,
  MARKET_STAGE_COLORS,
  MARKET_STAGE_LABELS_ZH,
  ORG_TYPE_LABELS_ZH,
  PRESENCE_STRENGTH_LABELS_ZH,
  SIZE_TIER_LABELS,
  VISIBILITY_LABELS_ZH
} from './constants';
import { formatDeadline, formatUpdated, formatUsd, deriveDisplayStatus } from './derive';
import { initBdPanel, type BdPanelController } from './bdPanel';
import { findHistoricalAwards, toBdRecord, type BdRecord } from './bdViews';
import {
  EVENT_TYPE_LABELS,
  FLEET_STATUS_LABELS,
  INTEL_LAYER_IDS,
  INTEL_LAYER_ID_LIST,
  INTEL_SOURCE_IDS,
  OPPORTUNITY_TYPE_LABELS,
  PRIORITY_COLORS,
  VESSEL_ROLE_LABELS,
  buildIntelBundleFromLayerFeatures,
  buildIntelFeatureCollections,
  createIntelLayerSpecs,
  defaultIntelBundleUrl,
  fetchIntelBundle,
  intelBundleCounts,
  isIntelLayerId,
  isIntelProductionLayerId,
  type FleetTrackVessel,
  type IntelMapBundle
} from './intelLayers';
import {
  VESSEL_NO_IDLE_INFERENCE_NOTE,
  VESSEL_NO_SIGNAL_NOTICE,
  buildVesselTimeline,
  formatVesselBounds,
  formatVesselGapSummary,
  isVesselTimelineRange,
  type VesselTimelineModel,
  type VesselTimelineRange
} from './vesselTimeline';
import { ui } from './i18n';
import { createFamilyIconImages, createIntelIconImages } from './icons';
import { resolveTheme, type MapTheme } from './mapStyle';
import { attachCartographicChrome } from './cartographicControls';
import {
  applyCountryAggregates,
  buildBaseCountryFeatures,
  buildBubbleFeatures,
  buildOpportunityFeatures,
  createBubbleLayers,
  createCountryLayers,
  createOpportunityLayers,
  selectedCountryFilter,
  selectedOpportunityFilter,
  BUBBLE_CIRCLE_LAYER,
  BUBBLE_LABEL_LAYER,
  BUBBLE_LAYER_IDS,
  BUBBLE_SOURCE_ID,
  COUNTRY_FILL_DENSITY_LAYER,
  COUNTRY_FILL_STAGE_LAYER,
  COUNTRY_HIT_LAYER,
  COUNTRY_SELECTED_LAYER,
  COUNTRY_SOURCE_ID,
  EMPTY_FEATURE_COLLECTION,
  OPPORTUNITY_CLUSTER_LAYER,
  OPPORTUNITY_LAYER_IDS,
  OPPORTUNITY_POINT_LAYER,
  OPPORTUNITY_SELECTED_LAYER,
  OPPORTUNITY_SOURCE_ID,
  type CountryFeature
} from './layers';
import type {
  BusinessCategory,
  CountryAggregate,
  CountryDossier,
  CountryProfile,
  DisplayStatus,
  LocationConfidence,
  MapDataset,
  MapIndexRecord,
  MapStats,
  MapViewState,
  MarketStage,
  OpportunityDetail,
  SizeTier
} from './types';

type QueryProperties = Record<string, unknown>;
type ScreenPoint = { x: number; y: number };

interface MapQaHook {
  getStats: () => MapStats;
  getFilteredCount: () => number;
  selectCountry: (countryCode: string) => void;
  selectOpportunity: (publicRef: string) => void;
  getMap: () => AtlasMapComponent | null;
}

declare global {
  interface Window {
    __opportunityMap?: MapQaHook;
  }
}

const SIZE_TIERS: SizeTier[] = ['S', 'M', 'L', 'XL'];
const CONFIDENCE_VALUES: LocationConfidence[] = ['exact', 'approx', 'country'];
const DEGRADED_STATUS = '底图不可用 · 数据可用';

type DataMode = 'static' | 'supabase' | 'local';
let dataMode: DataMode = 'static';
let liveMode = false;
let previewMode = false;
let restoreReport: (() => void) | null = null;
let asOf = new Date();

const mapRuntime = new MapRuntime();
const workspace = new WorkspaceState(mapRuntime);
const session = new SessionLifecycle();

function dataModeLabel(): string {
  if (dataMode === 'supabase') return ui.dataModeSupabase;
  if (dataMode === 'local') return ui.dataModeLocalPreview;
  return ui.dataModeSeed;
}

function resolveDataMode(): DataMode {
  const value = new URLSearchParams(window.location.search).get('data');
  if (value === 'supabase' || value === 'local' || value === 'static') return value;
  return getOceanHubAccountState().user || import.meta.env.PUBLIC_OM_DATA_SOURCE === 'supabase' ? 'supabase' : 'static';
}

function renderDataMode(shell: HTMLElement): void {
  shell.dataset.source = dataMode;
  const notice = el<HTMLElement>('om-data-notice');
  const badge = el<HTMLElement>('om-data-badge');
  const header = el<HTMLElement>('om-source-header');
  const link = el<HTMLAnchorElement>('om-source-switch');

  if (dataMode === 'local') {
    notice.textContent = ui.localPreviewNotice;
    header.textContent = ui.dataModeLocalPreview;
    badge.textContent = '内部预览 · 加载中';
    link.href = '?data=static';
    link.textContent = '样例地图';
    return;
  }
  if (dataMode === 'supabase') {
    notice.textContent = '展示当前账号有权查看且通过审核的资料。登录与内部成员授权分别校验；无记录不代表没有市场机会。';
    header.textContent = '实时数据';
    badge.textContent = 'Supabase · 加载中';
    link.href = '?data=static';
    link.textContent = '样例地图';
    return;
  }
  notice.textContent = ui.sampleNotice;
  header.textContent = ui.prototypeBadge;
  badge.textContent = '样例数据，非真实招标';
  link.href = '?data=supabase';
  link.textContent = '实时数据';
}

let dataset: MapDataset | null = null;
let repository: OpportunityMapRepository | null = null;
let allRecords: MapIndexRecord[] = [];
let filtered: MapIndexRecord[] = [];
let stats: MapStats = {
  opportunityCount: 0,
  countryCount: 0,
  knownValueUsd: 0,
  closingSoonCount: 0
};
let countryFeatures: CountryFeature[] = [];
let countryAggregates = new Map<string, CountryAggregate>();
let countryByCode = new Map<string, CountryProfile>();
let detailByRef = new Map<string, OpportunityDetail>();
let searchLookup: FilterLookup = {};
let bdRecords: BdRecord[] = [];
let bdPanel: BdPanelController | null = null;
let intelBundle: IntelMapBundle | null = null;
let intelVisibility = { fleet: true, market: true };

let hoveredCountryId: string | number | null = null;
let focusedIntelCompany: string | null = null;

let controlsBound = false;
let searchTimer: number | undefined;
const LIST_PAGE_SIZE = 120;
let listLimit = LIST_PAGE_SIZE;

let countryReturnFocus: HTMLElement | null = null;
let opportunityReturnFocus: HTMLElement | null = null;

let businessCatalog: BusinessLayer[] = [];
const businessFeatures = new Map<string, BusinessFeature[]>();
const businessEnabled = new Map<string, boolean>();
let sessionCleanupRegistered = false;

const LIVE_LOADING = '正在读取实时数据…';
const LIVE_READ_FAILED = '读取失败';
const COUNTRY_NOT_FOUND = '未找到该国家的公开市场画像。';
const OPPORTUNITY_NOT_FOUND = '未找到该商机，或该商机尚未公开。';

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Opportunity Map: missing #${id}`);
  return node as T;
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#039;'
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => HTML_ESCAPES[character] ?? character);
}

function safeUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value, window.location.href);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
  } catch {
    return null;
  }
}

function closestButton(event: Event, selector: string): HTMLButtonElement | null {
  const target = event.target;
  if (!(target instanceof Element)) return null;
  return target.closest<HTMLButtonElement>(selector);
}

function readPropString(properties: QueryProperties | null | undefined, key: string): string {
  const value = properties?.[key];
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return '';
}

function readPropNumber(properties: QueryProperties | null | undefined, key: string): number {
  const value = properties?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function countryName(countryCode: string): string {
  return countryByCode.get(countryCode)?.nameZh ?? countryCode;
}

function confidenceLabel(confidence: LocationConfidence): string {
  return LOCATION_CONFIDENCE_LABELS_ZH[confidence];
}

function deadlineTimestamp(value: string | null): number {
  if (!value) return Number.POSITIVE_INFINITY;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.POSITIVE_INFINITY;
}

function setMapStatus(message: string): void {
  const status = document.getElementById('om-map-status');
  if (status) status.textContent = message;
}

function setCursor(value: string): void {
  mapRuntime.setCursor(value);
}

// ---------------------------------------------------------------------------
// Lightweight BD views (timeline + partner capability pack)
// ---------------------------------------------------------------------------

function collectBdRecords(): BdRecord[] {
  if (!dataset) return [];
  if (dataset.opportunities.length) {
    return dataset.opportunities.map((opportunity) => toBdRecord(opportunity));
  }
  return allRecords.map((record) =>
    toBdRecord(record, detailByRef.get(record.publicRef))
  );
}

// ---------------------------------------------------------------------------
// Internal intelligence layers (225_Strategy KB + AIS 30-day tracks)
// ---------------------------------------------------------------------------

async function loadIntelBundleForMode(): Promise<void> {
  // Production/live mode receives intel only from reviewed internal Supabase
  // layers after authentication; URL bundle loading is loopback-local only.
  if (dataMode !== 'local') return;
  const params = new URLSearchParams(window.location.search);
  let intelUrl = params.get('intel');
  if (!intelUrl) {
    const bundleParam =
      params.get('bundle') ?? 'http://127.0.0.1:8787/opportunity-bundle.json';
    intelUrl = defaultIntelBundleUrl(bundleParam);
  }
  if (!intelUrl) return;
  try {
    const bundle = await fetchIntelBundle(intelUrl);
    if (!bundle) return;
    intelBundle = bundle;
    updateIntelUi();
    if (mapRuntime.styleReady) installIntelLayers();
  } catch (error) {
    console.warn('[opportunity-map] intel bundle unavailable', error);
  }
}

function clearIntelLayers(): void {
  const map = mapRuntime.instance;
  if (map) {
    for (const layerId of INTEL_LAYER_ID_LIST) {
      if (map.getLayer(layerId)) map.removeLayer(layerId);
    }
    for (const sourceId of Object.values(INTEL_SOURCE_IDS)) {
      if (map.getSource(sourceId)) map.removeSource(sourceId);
    }
  }
  intelBundle = null;
  updateIntelUi();
}

function updateIntelUi(): void {
  const section = document.getElementById('om-intel-layers');
  if (!section) return;
  if (!intelBundle) {
    focusedIntelCompany = null;
    section.hidden = true;
    const legend = document.getElementById('om-intel-legend');
    const items = document.getElementById('om-intel-legend-items');
    const note = document.getElementById('om-intel-legend-note');
    if (legend) legend.hidden = true;
    if (items) items.replaceChildren();
    if (note) note.textContent = '';
    return;
  }
  section.hidden = false;
  const counts = intelBundleCounts(intelBundle);
  const fleetCount = counts.events + counts.fleetActivities;
  el<HTMLElement>('om-intel-fleet-count').textContent = String(fleetCount);
  el<HTMLElement>('om-intel-market-count').textContent = String(counts.marketOpportunities);
  el<HTMLElement>('om-intel-itt-count').textContent = String(allRecords.length);
  el<HTMLElement>('om-intel-fleet-meta').textContent =
    `事件卡 ${counts.events} · 船队活动 ${counts.fleetActivities} · AIS ${counts.trackedVessels} 艘 / ${counts.trackPoints} 点（近 ${counts.windowDays} 天）· 疑似 standby ${counts.standbyVessels} 艘（>${counts.standbyThresholdDays} 天未更新）`;
  el<HTMLElement>('om-intel-note').textContent =
    `完全对内 · 不向伙伴或公开导出 · 快照 ${intelBundle.generated_at ?? '未标注'}`;
  const fleetToggle = document.getElementById('om-intel-fleet-toggle') as HTMLInputElement | null;
  const marketToggle = document.getElementById('om-intel-market-toggle') as HTMLInputElement | null;
  const ittToggle = document.getElementById('om-intel-itt-toggle') as HTMLInputElement | null;
  if (fleetToggle) fleetToggle.checked = intelVisibility.fleet;
  if (marketToggle) marketToggle.checked = intelVisibility.market;
  if (ittToggle) ittToggle.checked = workspace.layers.opportunities;
  populateIntelLegend();
}

function populateIntelLegend(): void {
  const legend = document.getElementById('om-intel-legend');
  const items = document.getElementById('om-intel-legend-items');
  const note = document.getElementById('om-intel-legend-note');
  if (!legend || !items) return;
  legend.hidden = !intelBundle;
  if (!intelBundle) {
    focusedIntelCompany = null;
    return;
  }
  const companies = [
    ...new Set(
      [
        ...(intelBundle.layer_company_events ?? []).map((item) => item.company),
        ...(intelBundle.layer_fleet_activity ?? []).map((item) => item.company),
        ...(intelBundle.fleet_tracks_30d?.vessels ?? []).map((item) => item.company)
      ].filter(Boolean)
    )
  ].sort();

  const geometrySwatches = [
    `<span class="om-legend-item"><svg class="om-shape" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><polygon points="8,1.5 13.5,14 8,10.5 2.5,14" fill="var(--oh-accent-vessel)"/></svg>船舶航向（AIS）</span>`,
    `<span class="om-legend-item"><svg class="om-shape" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><polygon points="8,2 14,8 8,14 2,8" fill="none" stroke="var(--oh-accent-warn)" stroke-width="1.8"/><circle cx="8" cy="8" r="2" fill="var(--oh-accent-warn)"/></svg>疑似待泊船</span>`,
    `<span class="om-legend-item"><svg class="om-shape" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="3" width="10" height="10" fill="none" stroke="var(--oh-ink-secondary)" stroke-width="1.8"/></svg>船队活动区</span>`,
    `<span class="om-legend-item"><svg class="om-shape" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><polygon points="8,2.5 13.5,8 8,13.5 2.5,8" fill="none" stroke="var(--oh-ink-secondary)" stroke-width="1.6"/></svg>公司动态事件</span>`
  ].join('');

  const prioritySwatches = Object.entries(PRIORITY_COLORS)
    .map(
      ([priority, color]) =>
        `<span class="om-legend-item"><span class="om-swatch" style="background:${color};width:0.55rem;height:0.55rem;border-radius:9999px;display:inline-block"></span>市场机会 ${priority}</span>`
    )
    .join('');

  const companyChips = companies
    .map((company) => {
      const active = focusedIntelCompany === company;
      return `<button type="button" class="om-legend-focus-btn${active ? ' is-active' : ''}" data-intel-focus="${escapeHtml(company)}" aria-pressed="${String(active)}">${escapeHtml(company)}</button>`;
    })
    .join('');

  items.innerHTML = `${geometrySwatches}${prioritySwatches}${companyChips}`;
  items.querySelectorAll<HTMLButtonElement>('[data-intel-focus]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.intelFocus ?? '';
      focusedIntelCompany = focusedIntelCompany === target ? null : target;
      applyIntelLayerStyle();
      populateIntelLegend();
    });
  });

  if (note) {
    note.textContent = focusedIntelCompany
      ? `已聚焦「${focusedIntelCompany}」相关航迹、船位、动态与事件；再次点击取消聚焦。`
      : `以几何形态区分图层（箭头 = 航向船位 / 空心方框 = 船队活动 / 空心菱形 = 公司事件 / 实心圆点 = 市场机会）；点击公司名可单独高亮该公司。虚线与琥珀符号表示 >${intelStandbyThresholdDays()} 天未更新，疑似待泊。`;
  }
}

function applyIntelVisibility(): void {
  const map = mapRuntime.instance;
  if (!map) return;
  for (const layerId of INTEL_LAYER_ID_LIST) {
    if (!map.getLayer(layerId)) continue;
    const isFleet =
      layerId === INTEL_LAYER_IDS.aisTracks ||
      layerId === INTEL_LAYER_IDS.aisStandbyTracks ||
      layerId === INTEL_LAYER_IDS.aisLatest ||
      layerId === INTEL_LAYER_IDS.companyEvents ||
      layerId === INTEL_LAYER_IDS.fleetActivity;
    const visible = isFleet ? intelVisibility.fleet : intelVisibility.market;
    map.setLayoutProperty(layerId, 'visibility', visible ? 'visible' : 'none');
  }
}

function applyIntelLayerStyle(): void {
  const map = mapRuntime.instance;
  if (!map || !mapRuntime.styleReady || !intelBundle) return;
  const specs = createIntelLayerSpecs(intelBundle, mapRuntime.theme, focusedIntelCompany);
  for (const spec of specs) {
    if (!map.getLayer(spec.id)) continue;
    const paint = (spec as { paint?: Record<string, unknown> }).paint ?? {};
    for (const [key, value] of Object.entries(paint)) {
      map.setPaintProperty(spec.id, key, value as never);
    }
  }
}

function installIntelLayers(): void {
  const map = mapRuntime.instance;
  if (!map || !mapRuntime.styleReady || !intelBundle) return;
  const collections = buildIntelFeatureCollections(intelBundle);
  for (const [sourceId, data] of Object.entries(collections)) {
    const source = map.getSource(sourceId) as { setData?: (value: unknown) => void } | undefined;
    if (source?.setData) source.setData(data);
    else if (!source) map.addSource(sourceId, { type: 'geojson', data } as never);
  }
  for (const layer of createIntelLayerSpecs(intelBundle, mapRuntime.theme, focusedIntelCompany)) {
    if (!map.getLayer(layer.id)) map.addLayer(layer as never);
  }
  applyIntelLayerStyle();
  applyIntelVisibility();
}

function intelDetailRow(label: string, value: unknown): string {
  const display = value === null || value === undefined || value === '' ? '未披露' : String(value);
  return `<div class="om-intel-detail-row"><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(display)}</dd></div>`;
}

function intelDetailSection(title: string, rows: Array<[string, unknown]>, text?: string): string {
  return `<section class="om-intel-detail-section">
    <h4>${escapeHtml(title)}</h4>
    <dl class="m-0">${rows.map(([label, value]) => intelDetailRow(label, value)).join('')}</dl>
    ${text ? `<p class="mt-2">${escapeHtml(text)}</p>` : ''}
  </section>`;
}

function intelStandbyThresholdDays(): number {
  const value = Number(intelBundle?.fleet_tracks_30d?.standby_threshold_days);
  return Number.isFinite(value) && value > 0 ? value : 28;
}

function activityStatusLabel(value: unknown): string {
  if (value === 'suspected_standby') return '疑似 standby（非活动）';
  if (value === 'active') return '近期活跃';
  return '未知';
}

function intelTooltipMarkup(feature: MapGeoJSONFeature): string {
  const p = feature.properties as QueryProperties;
  const kind = String(p.intelKind ?? '');
  if (kind === 'company_event') {
    return `<p class="om-tooltip-title">${escapeHtml(String(p.title ?? ''))}</p>
      <p class="om-tooltip-meta">${escapeHtml(String(p.company ?? ''))} · ${escapeHtml(EVENT_TYPE_LABELS[String(p.event_type)] ?? String(p.event_type ?? ''))} · ${escapeHtml(String(p.date ?? ''))}</p>`;
  }
  if (kind === 'fleet_activity') {
    return `<p class="om-tooltip-title">${escapeHtml(String(p.company ?? ''))} · ${escapeHtml(VESSEL_ROLE_LABELS[String(p.vessel_role)] ?? String(p.vessel_role ?? ''))}</p>
      <p class="om-tooltip-meta">${escapeHtml(String(p.basin_or_field ?? p.country ?? ''))} · ${escapeHtml(FLEET_STATUS_LABELS[String(p.status)] ?? String(p.status ?? ''))}</p>`;
  }
  if (kind === 'market_opportunity') {
    return `<p class="om-tooltip-title">${escapeHtml(String(p.title ?? ''))}</p>
      <p class="om-tooltip-meta">${escapeHtml(String(p.country ?? ''))} · ${escapeHtml(OPPORTUNITY_TYPE_LABELS[String(p.opportunity_type)] ?? String(p.opportunity_type ?? ''))}${p.priority && p.priority !== 'none' ? ` · ${escapeHtml(String(p.priority))}` : ''}</p>`;
  }
  if (kind === 'ais_position') {
    const standby = p.activity_status === 'suspected_standby' ? ' · 疑似 standby' : '';
    return `<p class="om-tooltip-title">${escapeHtml(String(p.name ?? ''))}</p>
      <p class="om-tooltip-meta">${escapeHtml(String(p.company ?? ''))} · AIS ${escapeHtml(String(p.observed_at ?? ''))}${standby}</p>`;
  }
  return `<p class="om-tooltip-title">${escapeHtml(String(p.name ?? 'Ship track'))}</p>
    <p class="om-tooltip-meta">${escapeHtml(String(p.company ?? ''))} · ${escapeHtml(String(p.point_count ?? 0))} 点 · 近 30 天${p.activity_status === 'suspected_standby' ? ' · 疑似 standby' : ''}</p>`;
}

function findIntelVessel(feature: MapGeoJSONFeature, p: QueryProperties): FleetTrackVessel | null {
  const vesselKey = String(p.vessel_key ?? '');
  const fromBundle = (intelBundle?.fleet_tracks_30d?.vessels ?? []).find(
    (vessel) => vessel.vessel_key === vesselKey
  );
  if (fromBundle) return fromBundle;
  // Fallback for a feature without the bundle record: only use real geometry
  // already attached to the clicked feature; never synthesize positions.
  const geometry = feature.geometry;
  let latestPosition: FleetTrackVessel['latest_position'] = null;
  if (geometry?.type === 'Point' && Array.isArray(geometry.coordinates)) {
    const [lon, lat] = geometry.coordinates;
    if (typeof lon === 'number' && typeof lat === 'number' && Number.isFinite(lon) && Number.isFinite(lat)) {
      latestPosition = {
        observed_at: String(p.observed_at ?? p.last_seen ?? ''),
        lat,
        lon,
        sog: typeof p.sog === 'number' ? p.sog : null,
        cog: typeof p.cog === 'number' ? p.cog : null,
        source_provider: String(p.source_provider ?? ''),
        source_url: typeof p.source_url === 'string' && p.source_url ? p.source_url : null
      };
    }
  }
  let track: FleetTrackVessel['track'] = null;
  if (geometry?.type === 'MultiLineString' && Array.isArray(geometry.coordinates)) {
    track = { type: 'MultiLineString', coordinates: geometry.coordinates as number[][][] };
  } else if (geometry?.type === 'LineString' && Array.isArray(geometry.coordinates)) {
    track = { type: 'MultiLineString', coordinates: [geometry.coordinates as number[][]] };
  }
  if (!vesselKey && !latestPosition && !track) return null;
  return {
    vessel_key: vesselKey,
    name: String(p.name ?? ''),
    company: String(p.company ?? ''),
    entity_role: String(p.entity_role ?? ''),
    vessel_role: String(p.vessel_role ?? ''),
    status: String(p.status ?? ''),
    activity_status: String(p.activity_status ?? ''),
    last_seen_age_days: typeof p.last_seen_age_days === 'number' ? p.last_seen_age_days : null,
    latest_position: latestPosition,
    track,
    window_point_count: typeof p.point_count === 'number' ? p.point_count : undefined,
    first_seen_in_window: typeof p.first_seen === 'string' && p.first_seen ? p.first_seen : null,
    last_seen_in_window:
      typeof p.last_seen === 'string' && p.last_seen
        ? p.last_seen
        : typeof p.observed_at === 'string' && p.observed_at
          ? p.observed_at
          : null
  };
}

function vesselTimelineStateText(model: VesselTimelineModel): string {
  const staleText = model.stale
    ? `；观测已过期（>${model.staleThresholdDays} 天阈值或超出窗口），不等同于闲置、停租或退出市场`
    : '';
  if (model.status === 'no-signal') {
    return `无信号：${VESSEL_NO_SIGNAL_NOTICE}`;
  }
  if (model.status === 'out-of-window') {
    return `窗口外：所选 ${model.range} 范围内无观测；最后观测 ${model.observedAt ?? '未标注'}（窗口外仅列最后记录，不补造位置）${staleText}`;
  }
  if (model.status === 'partial') {
    return `部分覆盖：${model.slice.note}${staleText}`;
  }
  return `窗口内：所选 ${model.range} 范围内有观测（${model.observedAt ?? model.lastSeenAt ?? '未标注'}）${staleText}`;
}

function vesselTimelineMarkup(vessel: FleetTrackVessel): string {
  const buttons = (['24h', '7d', '30d'] as const)
    .map(
      (range) =>
        `<button type="button" class="om-vessel-range-button" id="om-vessel-range-${range}" data-om-vessel-range="${range}" aria-pressed="false">${range}</button>`
    )
    .join('');
  return `<section class="om-vessel-timeline" id="om-vessel-timeline" data-vessel-key="${escapeHtml(vessel.vessel_key)}" data-range="30d" aria-label="船舶观测时间轴">
    <div class="om-vessel-timeline-head">
      <h4>船舶时间轴</h4>
      <div class="om-vessel-range-group" role="group" aria-label="时间范围">${buttons}</div>
    </div>
    <label class="om-vessel-timeline-label" for="om-vessel-timeline-slider">时间轴截止位置</label>
    <input id="om-vessel-timeline-slider" class="om-vessel-timeline-slider" type="range" min="0" max="1000" step="1" value="1000" aria-label="时间轴截止位置" />
    <div class="om-vessel-timeline-meta">
      <span>截止：<b id="om-vessel-timeline-cutoff"></b></span>
      <span>位置：<b id="om-vessel-timeline-position"></b></span>
    </div>
    <div class="om-vessel-timeline-meta">
      <span>原始观测时刻：<b id="om-vessel-observed-at"></b></span>
      <span>最后观测距当前：<b id="om-vessel-last-seen-age"></b></span>
    </div>
    <p id="om-vessel-timeline-state" class="om-vessel-timeline-state" aria-live="polite"></p>
    <p id="om-vessel-timeline-gaps" class="om-vessel-timeline-gaps"></p>
    <p id="om-vessel-timeline-bounds" class="om-vessel-timeline-bounds"></p>
    <p id="om-vessel-timeline-cutoff-message" class="om-vessel-timeline-message"></p>
    <p class="om-provenance">${escapeHtml(VESSEL_NO_IDLE_INFERENCE_NOTE)}</p>
  </section>`;
}

function bindVesselTimelineControls(vessel: FleetTrackVessel): void {
  const root = document.getElementById('om-vessel-timeline');
  if (!root) return;
  const now = Date.now();
  const slider = document.getElementById('om-vessel-timeline-slider') as HTMLInputElement | null;
  const cutoffNode = document.getElementById('om-vessel-timeline-cutoff');
  const positionNode = document.getElementById('om-vessel-timeline-position');
  const observedNode = document.getElementById('om-vessel-observed-at');
  const ageNode = document.getElementById('om-vessel-last-seen-age');
  const stateNode = document.getElementById('om-vessel-timeline-state');
  const gapsNode = document.getElementById('om-vessel-timeline-gaps');
  const boundsNode = document.getElementById('om-vessel-timeline-bounds');
  const cutoffMessageNode = document.getElementById('om-vessel-timeline-cutoff-message');
  const rangeButtons = Array.from(
    root.querySelectorAll<HTMLButtonElement>('[data-om-vessel-range]')
  );
  let range: VesselTimelineRange = '30d';
  let ratio = 1;
  const render = (): void => {
    const model = buildVesselTimeline(vessel, {
      now,
      range,
      cutoffRatio: ratio,
      staleThresholdDays: intelStandbyThresholdDays(),
      windowDays: Number(intelBundle?.fleet_tracks_30d?.window_days) || 30
    });
    root.dataset.range = model.range;
    root.dataset.status = model.status;
    root.dataset.stale = String(model.stale);
    root.dataset.noSignal = String(model.noSignal);
    root.dataset.inWindow = String(model.inWindow);
    root.dataset.outOfWindow = String(model.outOfWindow);
    root.dataset.segmentCount = String(model.segmentCount);
    root.dataset.gapCount = String(model.gapCount);
    root.dataset.pointCount = String(model.pointCount);
    root.dataset.cutoffRatio = String(model.cutoff.ratio);
    root.dataset.cutoffPhase = model.cutoff.phase;
    for (const button of rangeButtons) {
      const buttonRange = button.dataset.omVesselRange;
      button.setAttribute('aria-pressed', String(buttonRange === model.range));
    }
    if (slider) {
      const sliderValue = String(Math.round(model.cutoff.ratio * 1000));
      if (slider.value !== sliderValue) slider.value = sliderValue;
      slider.setAttribute('aria-valuetext', model.cutoff.at);
    }
    if (cutoffNode) cutoffNode.textContent = model.cutoff.at;
    if (positionNode) {
      positionNode.textContent = `${Math.round(model.cutoff.ratio * 100)}%（${model.range} 窗口内）`;
    }
    if (observedNode) observedNode.textContent = model.observedAt ?? '未提供';
    if (ageNode) {
      ageNode.textContent =
        model.observedAgeDays == null
          ? '未提供'
          : `${model.observedAgeDays} 天（${model.observedAgeHours} 小时）`;
    }
    if (stateNode) stateNode.textContent = vesselTimelineStateText(model);
    if (gapsNode) {
      const gapList = model.gaps.length
        ? `（${model.gaps.map((gap) => `段 ${gap.afterSegmentIndex + 1}→段 ${gap.beforeSegmentIndex + 1}`).join('、')}）`
        : '';
      gapsNode.textContent = `轨迹分段：${formatVesselGapSummary(model)}${gapList}`;
    }
    if (boundsNode) {
      const boundsText = formatVesselBounds(model.bounds);
      const lastRecord = model.lastRecord;
      const lastRecordText =
        model.status === 'out-of-window' && lastRecord
          ? ` · 最后记录坐标：${lastRecord.lat}, ${lastRecord.lon}`
          : '';
      boundsNode.textContent = `坐标范围：${boundsText}${lastRecordText}`;
    }
    if (cutoffMessageNode) cutoffMessageNode.textContent = model.cutoff.message;
  };
  for (const button of rangeButtons) {
    button.addEventListener('click', () => {
      const next = button.dataset.omVesselRange;
      if (!isVesselTimelineRange(next)) return;
      range = next;
      ratio = 1;
      if (slider) slider.value = '1000';
      render();
    });
  }
  slider?.addEventListener('input', () => {
    const value = Number(slider.value);
    ratio = Number.isFinite(value) ? Math.min(1, Math.max(0, value / 1000)) : 1;
    render();
  });
  render();
}

function openIntelDetail(feature: MapGeoJSONFeature): void {
  const p = feature.properties as QueryProperties;
  const kind = String(p.intelKind ?? '');
  let title = '内部情报详情';
  let markup = '';
  let vesselTimelineVessel: FleetTrackVessel | null = null;
  if (kind === 'company_event') {
    title = String(p.title ?? '公司事件');
    markup = `<div class="om-intel-detail">
      <div class="om-dossier-badges">
        <span class="om-chip-inline">Layer 1 · 公司事件</span>
        <span class="om-chip-inline">${escapeHtml(String(p.company ?? ''))}</span>
        ${Number(p.is_self_benchmark) === 1 ? '<span class="om-chip-inline">自身基准</span>' : ''}
        ${Number(p.is_tier2_tracker) === 1 ? '<span class="om-chip-inline">Tier 2 跟踪</span>' : ''}
        ${p.status ? `<span class="om-chip-inline">${escapeHtml(String(p.status))}</span>` : ''}
      </div>
      ${intelDetailSection('事件信息', [
        ['日期', p.date],
        ['事件类型', EVENT_TYPE_LABELS[String(p.event_type)] ?? p.event_type],
        ['区域', p.region],
        ['位置', p.location],
        ['定位精度', p.geo_precision],
        ['客户 / 业主', p.client],
        ['涉及船舶 / 队伍', p.vessels],
        ['规格 / 规模', p.specs],
        ['关联机会', p.related_opp_id],
        ['来源', p.source],
        ['来源文件', p.source_file]
      ], String(p.summary ?? ''))}
      ${intelDetailSection('信号解读', [['信号', p.signal]])}
    </div>`;
  } else if (kind === 'fleet_activity') {
    title = `${String(p.company ?? '')} · ${String(p.basin_or_field ?? '船队活动')}`;
    markup = `<div class="om-intel-detail">
      <div class="om-dossier-badges">
        <span class="om-chip-inline">Layer 1 · 船队活动</span>
        <span class="om-chip-inline">${escapeHtml(String(p.company ?? ''))}</span>
      </div>
      ${intelDetailSection('部署信息', [
        ['船队角色', VESSEL_ROLE_LABELS[String(p.vessel_role)] ?? p.vessel_role],
        ['状态', FLEET_STATUS_LABELS[String(p.status)] ?? p.status],
        ['船舶', p.vessels],
        ['海域 / 区块', p.basin_or_field],
        ['国家 / 区域', `${String(p.country ?? '')} · ${String(p.region ?? '')}`],
        ['客户', p.client],
        ['调查类型', p.survey_type],
        ['面积 km²', p.area_sqkm],
        ['时间窗', p.window],
        ['来源', `${String(p.source_file ?? '')} ${String(p.source_id ?? '')}`]
      ])}
    </div>`;
  } else if (kind === 'market_opportunity') {
    title = String(p.title ?? p.id ?? '市场机会');
    markup = `<div class="om-intel-detail">
      <div class="om-dossier-badges">
        <span class="om-chip-inline">Layer 2 · 市场机会</span>
        <span class="om-chip-inline">${escapeHtml(String(p.id ?? ''))}</span>
        ${p.priority && p.priority !== 'none' ? `<span class="om-chip-inline">${escapeHtml(String(p.priority))}</span>` : ''}
        ${p.status ? `<span class="om-chip-inline">${escapeHtml(String(p.status))}</span>` : ''}
      </div>
      ${intelDetailSection('机会信息', [
        ['区域 / 国家', `${String(p.region ?? '')} · ${String(p.country ?? '')}`],
        ['区块 / 地点', p.basin_or_block],
        ['作业者 / 机构', p.operator],
        ['机会类型', OPPORTUNITY_TYPE_LABELS[String(p.opportunity_type)] ?? p.opportunity_type],
        ['调查类型', p.survey_type],
        ['面积 km²', p.area_sqkm],
        ['预算 USD m', p.budget_usd_m],
        ['时间窗', p.window],
        ['截止 / 节点', p.deadline],
        ['定位精度', p.geo_precision],
        ['来源', p.source],
        ['来源文件', p.source_file]
      ])}
      ${p.summary ? intelDetailSection('摘要', [], String(p.summary)) : ''}
      ${p.bgp_angle ? intelDetailSection('BGP 切入角度', [], String(p.bgp_angle)) : ''}
    </div>`;
  } else if (kind === 'ais_position' || kind === 'ais_track') {
    title = String(p.name ?? 'AIS 船舶');
    const rows: Array<[string, unknown]> = [
      ['公司', p.company],
      ['船队角色', VESSEL_ROLE_LABELS[String(p.vessel_role)] ?? p.vessel_role],
      ['知识库状态', FLEET_STATUS_LABELS[String(p.status)] ?? p.status],
      ['活动状态', activityStatusLabel(p.activity_status)],
      ['最近更新距今', p.last_seen_age_days !== '' && p.last_seen_age_days != null ? `${p.last_seen_age_days} 天` : '未披露'],
      ['IMO / MMSI', `${String(p.imo ?? '')} / ${String(p.mmsi ?? '')}`]
    ];
    if (kind === 'ais_position') {
      rows.push(
        ['最近观测', p.observed_at],
        ['航速 kn', p.sog],
        ['航向 °', p.cog],
        ['船旗', p.flag],
        ['船型', p.vessel_type],
        ['来源', `${String(p.source_provider ?? '')} ${String(p.source_url ?? '')}`]
      );
    } else {
      rows.push(
        ['近 30 天点数', p.point_count],
        ['窗口起始', p.first_seen],
        ['窗口结束', p.last_seen]
      );
    }
    vesselTimelineVessel = findIntelVessel(feature, p);
    markup = `<div class="om-intel-detail">
      <div class="om-dossier-badges">
        <span class="om-chip-inline">Layer 1 · AIS ${kind === 'ais_track' ? '近 30 天轨迹' : '最新船位'}</span>
        <span class="om-chip-inline">完全对内</span>
      </div>
      ${intelDetailSection('船舶信息', rows)}
      ${vesselTimelineVessel ? vesselTimelineMarkup(vesselTimelineVessel) : ''}
      ${p.activity_status === 'suspected_standby' ? `<p class="om-provenance">该船最近一次 AIS 位置更新已超过 ${intelStandbyThresholdDays()} 天，按规则标记为“疑似 standby / 非活动”；不等同于确认停租或退出市场。</p>` : ''}
      ${kind === 'ais_track' ? '<p class="om-provenance">轨迹点来自公开船舶页面近 24 小时回传；AIS 中断超过 12 小时断开轨迹段。仅展示最近 30 天；更早数据保留在本地 mini DB。</p>' : ''}
    </div>`;
  }
  const panel = el<HTMLElement>('om-opportunity-panel');
  const titleNode = el<HTMLElement>('om-opportunity-title');
  const body = el<HTMLElement>('om-opportunity-body');
  if (workspace.selectedCountry) closeCountry({ silent: true, restoreFocus: false });
  session.opportunityRequests.invalidate();
  session.countryRequests.invalidate();
  workspace.selectedOpportunity = null;
  titleNode.textContent = title;
  body.innerHTML = markup;
  panel.inert = false;
  panel.dataset.open = 'true';
  panel.setAttribute('aria-hidden', 'false');
  if (vesselTimelineVessel) bindVesselTimelineControls(vesselTimelineVessel);
  if (isMobileViewport()) setRail(false);
}

// ---------------------------------------------------------------------------
// Filtering + rendering
// ---------------------------------------------------------------------------

function applyFilters(writeUrl = true): void {
  if (!dataset) return;
  asOf = new Date();
  filtered = filterRecords(allRecords, workspace.filters, asOf, searchLookup);
  el<HTMLButtonElement>('om-report-open').disabled = previewMode || filtered.length === 0 || !mapRuntime.instance;
  stats = computeStats(filtered);
  countryAggregates = aggregateCountries(dataset, filtered);
  listLimit = LIST_PAGE_SIZE;
  bdRecords = collectBdRecords();
  bdPanel?.render(bdRecords, asOf);

  renderStats();
  renderFeed();
  renderList();
  renderCountryList();
  refreshCountryDossier();
  syncFilterControls();
  updateIntelUi();

  const map = mapRuntime.instance;
  if (map) updateMapData(map, countryAggregates);
  if (writeUrl) workspace.scheduleUrlWrite(true);
}

function renderStats(): void {
  el<HTMLElement>('om-stat-opportunities').textContent = stats.opportunityCount.toLocaleString('zh-CN');
  el<HTMLElement>('om-stat-countries').textContent = stats.countryCount.toLocaleString('zh-CN');
  el<HTMLElement>('om-stat-value').textContent = formatUsd(stats.knownValueUsd);
  el<HTMLElement>('om-stat-closing').textContent = stats.closingSoonCount.toLocaleString('zh-CN');
}

function statusMarkup(record: MapIndexRecord): string {
  if (withinDeadline(record, 'overdue', asOf)) return '<span class="om-status" style="color:var(--theme-amber,#e3952a)">已到期 · 待核实</span>';
  const color = LIFECYCLE_COLORS[record.displayStatus] ?? LIFECYCLE_COLORS.identified;
  return `<span class="om-status" style="color:${color}">${escapeHtml(LIFECYCLE_LABELS_ZH[record.displayStatus])}</span>`;
}

/**
 * One opportunity card, used by feed/list. Always carries source, location
 * confidence and sample status so the map never hides data provenance.
 */
function recordCardMarkup(record: MapIndexRecord): string {
  const detail = detailByRef.get(record.publicRef);
  const source = detail?.sourceName ?? (liveMode ? ui.publicData : ui.internalLead);
  const size = record.sizeTier ? SIZE_TIER_LABELS[record.sizeTier] : ui.valueUndisclosed;
  // The live index never carries `is_sample`; only render the badge when a
  // fetched detail explicitly says the row is a sample.
  const sample = detail?.isSample ?? false;
  const pending = detail?.reviewStatus === 'pending_review'
    ? ` · <span class="om-chip-inline">${ui.pendingReview}</span>`
    : '';

  return `<button type="button" data-public-ref="${escapeHtml(record.publicRef)}" class="om-card">
    <span class="om-card-top">
      <span class="om-card-title">${escapeHtml(record.title)}</span>
      ${statusMarkup(record)}
    </span>
    <span class="om-card-meta">${escapeHtml(countryName(record.countryCode))} · ${escapeHtml(CATEGORY_LABELS_ZH[record.businessCategory])} · ${escapeHtml(size)}</span>
    <span class="om-card-meta">${ui.deadline} ${escapeHtml(formatDeadline(record.deadlineAt))} · ${formatUsd(record.valueUsdEst)}</span>
    <span class="om-card-provenance">${ui.source}：${escapeHtml(source)} · ${ui.confidence}：${escapeHtml(confidenceLabel(record.locationConfidence))}${sample ? ` · <span class="om-sample">${ui.sample}</span>` : ''}${pending}</span>
  </button>`;
}

function updatedTimestamp(value: string): number {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function renderFeed(): void {
  const closing = filtered
    .filter((record) => record.displayStatus === 'closing_soon')
    .sort((a, b) => deadlineTimestamp(a.deadlineAt) - deadlineTimestamp(b.deadlineAt))
    .slice(0, 5);
  const updated = [...filtered]
    .sort((a, b) => updatedTimestamp(b.updatedAt) - updatedTimestamp(a.updatedAt))
    .slice(0, 5);
  const watch = filtered
    .filter((record) => record.lifecycle === 'watch')
    .sort((a, b) => updatedTimestamp(b.updatedAt) - updatedTimestamp(a.updatedAt))
    .slice(0, 5);

  const sections: string[] = [];
  const section = (label: string, records: MapIndexRecord[]): void => {
    if (!records.length) return;
    sections.push(`<section class="om-feed-section">
      <h3 class="om-section-label">${escapeHtml(label)}</h3>
      <div class="space-y-2">${records.map(recordCardMarkup).join('')}</div>
    </section>`);
  };
  section(ui.feedClosing, closing);
  section(ui.feedUpdated, updated);
  section(ui.feedWatch, watch);

  el<HTMLElement>('om-feed').innerHTML = sections.length
    ? sections.join('')
    : `<p class="om-empty">${escapeHtml(ui.feedEmpty)}</p>`;
}

function renderList(): void {
  const now = Date.now();
  const sorted = [...filtered].sort((a, b) => {
    const aDeadline = deadlineTimestamp(a.deadlineAt);
    const bDeadline = deadlineTimestamp(b.deadlineAt);
    const aPast = aDeadline < now;
    const bPast = bDeadline < now;
    // Upcoming first (soonest), then unknown deadlines, then recently expired.
    if (aPast !== bPast) return aPast ? 1 : -1;
    if (aPast) return bDeadline - aDeadline;
    if (aDeadline !== bDeadline) return aDeadline - bDeadline;
    return updatedTimestamp(b.updatedAt) - updatedTimestamp(a.updatedAt);
  });

  const visible = sorted.slice(0, listLimit);
  const remaining = sorted.length - visible.length;
  const header = `<p class="om-section-label">${escapeHtml(ui.listLabel)} · ${filtered.length}</p>`;
  const more = remaining > 0
    ? `<button id="om-list-more" type="button" class="om-secondary-button w-full">显示更多 · 剩余 ${remaining}</button>`
    : '';
  el<HTMLElement>('om-list').innerHTML = sorted.length
    ? `${header}<div class="space-y-2">${visible.map(recordCardMarkup).join('')}</div>${more}`
    : `${header}<p class="om-empty">${escapeHtml(ui.listEmpty)}</p>`;

  document.getElementById('om-list-more')?.addEventListener('click', () => {
    listLimit += LIST_PAGE_SIZE;
    renderList();
  });
}

function renderCountryList(): void {
  const aggregates = [...countryAggregates.values()]
    .filter((aggregate) => aggregate.opportunityCount > 0)
    .sort((a, b) => {
      if (b.opportunityCount !== a.opportunityCount) return b.opportunityCount - a.opportunityCount;
      return countryName(a.countryCode).localeCompare(countryName(b.countryCode), 'zh-CN');
    });

  const header = `<p class="om-section-label">${escapeHtml(ui.countriesLabel)} · ${aggregates.length}</p>`;
  if (!aggregates.length) {
    el<HTMLElement>('om-country-list').innerHTML = `${header}<p class="om-empty">${escapeHtml(ui.listEmpty)}</p>`;
    return;
  }

  const cards = aggregates
    .map((aggregate) => {
      const profile = countryByCode.get(aggregate.countryCode);
      const stageLabel = MARKET_STAGE_LABELS_ZH[aggregate.marketStage as MarketStage] ?? '';
      const stageColor = MARKET_STAGE_COLORS[aggregate.marketStage as MarketStage] ?? MARKET_STAGE_COLORS.none;
      const selected = workspace.selectedCountry === aggregate.countryCode ? ' data-selected="true"' : '';
      return `<button type="button" data-country-code="${escapeHtml(aggregate.countryCode)}"${selected} class="om-card">
        <span class="om-card-top">
          <span class="om-card-title">${escapeHtml(profile?.nameZh ?? aggregate.countryCode)}</span>
          <span class="om-country-count">${aggregate.opportunityCount}</span>
        </span>
        <span class="om-card-meta">${escapeHtml(profile?.nameEn ?? '')}${profile?.region ? ` · ${escapeHtml(profile.region)}` : ''}</span>
        <span class="om-card-meta"><span style="color:${stageColor}">${escapeHtml(stageLabel)}</span> · ${formatUsd(aggregate.knownValueUsd)}</span>
        <span class="om-card-provenance">${ui.source}：${dataModeLabel()} · ${ui.confidence}：聚合${dataMode === 'static' ? ` · <span class="om-sample">${ui.sample}</span>` : ''}</span>
      </button>`;
    })
    .join('');

  el<HTMLElement>('om-country-list').innerHTML = `${header}<div class="space-y-2">${cards}</div>`;
}

function syncFilterControls(): void {
  document
    .querySelectorAll<HTMLButtonElement>('#om-filter-categories button[data-value]')
    .forEach((button) => {
      const value = button.dataset.value as BusinessCategory | undefined;
      setPressed(button, Boolean(value && workspace.filters.categories.includes(value)));
    });
  document
    .querySelectorAll<HTMLButtonElement>('#om-filter-lifecycles button[data-value]')
    .forEach((button) => {
      const value = button.dataset.value as DisplayStatus | undefined;
      setPressed(button, Boolean(value && workspace.filters.lifecycles.includes(value)));
    });
  document
    .querySelectorAll<HTMLButtonElement>('#om-filter-sizes button[data-value]')
    .forEach((button) => {
      const value = button.dataset.value as SizeTier | undefined;
      setPressed(button, Boolean(value && workspace.filters.sizes.includes(value)));
    });
  document
    .querySelectorAll<HTMLButtonElement>('#om-filter-confidence button[data-value]')
    .forEach((button) => {
      const value = button.dataset.value as LocationConfidence | undefined;
      setPressed(button, Boolean(value && workspace.filters.confidence.includes(value)));
    });

  el<HTMLSelectElement>('om-filter-region').value = workspace.filters.region ?? '';
  el<HTMLSelectElement>('om-filter-pipeline').value = workspace.filters.pipeline ?? 'all';
  el<HTMLSelectElement>('om-filter-kind').value = workspace.filters.recordType ?? '';
  el<HTMLSelectElement>('om-filter-due').value = workspace.filters.deadline ?? '';
  const countrySelect = el<HTMLSelectElement>('om-filter-country');
  const countryValue = workspace.filters.countries[0] ?? '';
  if (countrySelect.value !== countryValue) countrySelect.value = countryValue;

  const search = el<HTMLInputElement>('om-search');
  if (document.activeElement !== search && search.value !== workspace.filters.query) search.value = workspace.filters.query;

  const clear = el<HTMLButtonElement>('om-clear-filters');
  clear.disabled = countActiveFilters(workspace.filters) === 0;

  el<HTMLSelectElement>('om-layer-fill').value = workspace.layers.countryFill;
  el<HTMLInputElement>('om-layer-opportunities').checked = workspace.layers.opportunities;
  el<HTMLInputElement>('om-layer-bubbles').checked = workspace.layers.countryBubbles;
  const intelItt = document.getElementById('om-intel-itt-toggle') as HTMLInputElement | null;
  if (intelItt) intelItt.checked = workspace.layers.opportunities;
  const intelFleet = document.getElementById('om-intel-fleet-toggle') as HTMLInputElement | null;
  if (intelFleet) intelFleet.checked = intelVisibility.fleet;
  const intelMarket = document.getElementById('om-intel-market-toggle') as HTMLInputElement | null;
  if (intelMarket) intelMarket.checked = intelVisibility.market;
}

function setPressed(button: HTMLButtonElement, pressed: boolean): void {
  if (button.getAttribute('aria-pressed') !== String(pressed)) {
    button.setAttribute('aria-pressed', String(pressed));
  }
}

// ---------------------------------------------------------------------------
// Country dossier / opportunity detail panels
// ---------------------------------------------------------------------------

function sourceMarkup(name: string | null | undefined, url: string | null | undefined): string {
  const safe = safeUrl(url);
  const label = escapeHtml(name ?? (liveMode ? ui.publicData : ui.internalLead));
  return safe
    ? `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer" class="om-link">${label} ↗</a>`
    : label;
}

function renderIntelCard(card: CountryDossier['intel'][number]): string {
  const typeLabel = INTEL_TYPE_LABELS_ZH[card.intelType] ?? card.intelType;
  const confidence = card.confidence != null ? `${Math.round(card.confidence * 100)}%` : ui.valueUndisclosed;
  const body = escapeHtml(card.bodyMd).replace(/\n/g, '<br />');
  return `<article class="om-intel">
    <p class="om-section-label">${escapeHtml(typeLabel)}</p>
    <h4>${escapeHtml(card.title)}</h4>
    <p>${body}</p>
    <p class="om-provenance">${ui.source}：${sourceMarkup(card.sourceName, card.sourceUrl)} · ${ui.confidence}：${escapeHtml(confidence)}${dataMode === 'static' ? ` · <span class="om-sample">${ui.sample}</span>` : ''}</p>
  </article>`;
}

function renderCountryDossier(dossier: CountryDossier): string {
  const country = dossier.country;
  const stageLabel = MARKET_STAGE_LABELS_ZH[country.marketStage];
  const stageColor = MARKET_STAGE_COLORS[country.marketStage];

  const intel = dossier.intel.length
    ? dossier.intel.map(renderIntelCard).join('')
    : `<p class="om-empty">${escapeHtml(ui.noIntel)}</p>`;

  const organizations = dossier.organizations.length
    ? dossier.organizations
        .map((presence) => {
          const confidence =
            presence.confidence != null ? `${Math.round(presence.confidence * 100)}%` : ui.valueUndisclosed;
          return `<li class="om-org">
            <p><strong>${escapeHtml(presence.organization.name)}</strong> <span class="om-chip-inline">${escapeHtml(ORG_TYPE_LABELS_ZH[presence.role])}</span></p>
            <p class="om-provenance">${escapeHtml(PRESENCE_STRENGTH_LABELS_ZH[presence.strength])}${presence.note ? ` · ${escapeHtml(presence.note)}` : ''} · ${ui.confidence}：${escapeHtml(confidence)}</p>
          </li>`;
        })
        .join('')
    : `<li class="om-empty">${escapeHtml(ui.noOrganizations)}</li>`;

  const opportunities = dossier.opportunities.length
    ? dossier.opportunities.map(recordCardMarkup).join('')
    : `<p class="om-empty">${escapeHtml(ui.listEmpty)}</p>`;

  return `<div class="om-dossier">
    <section class="om-dossier-head">
      <p class="om-section-label">${escapeHtml(country.region)}${country.subregion ? ` · ${escapeHtml(country.subregion)}` : ''}</p>
      <p class="om-dossier-en">${escapeHtml(country.nameEn)}</p>
      <p class="om-dossier-summary">${escapeHtml(country.summaryZh)}</p>
      <p class="om-dossier-badges">
        <span class="om-chip-inline" style="color:${stageColor}">${escapeHtml(stageLabel)}</span>
        <span class="om-chip-inline">${dataModeLabel()}</span>
        ${dataMode === 'static' ? `<span class="om-sample">${ui.sample}</span>` : ''}
      </p>
    </section>

    <div class="om-stat-grid">
      <div><span>${escapeHtml(ui.statsOpportunities)}</span><strong>${dossier.stats.opportunityCount}</strong></div>
      <div><span>${escapeHtml(ui.statsValue)}</span><strong>${formatUsd(dossier.stats.knownValueUsd)}</strong></div>
      <div><span>${escapeHtml(ui.statsClosing)}</span><strong>${dossier.stats.closingSoonCount}</strong></div>
    </div>

    <section class="om-panel-section">
      <h3 class="om-panel-heading">${escapeHtml(ui.marketIntel)}</h3>
      <div class="space-y-3">${intel}</div>
    </section>

    <section class="om-panel-section">
      <h3 class="om-panel-heading">${escapeHtml(ui.organizationsPresent)}</h3>
      <ul class="om-org-list">${organizations}</ul>
    </section>

    <section class="om-panel-section">
      <h3 class="om-panel-heading">${escapeHtml(ui.opportunitiesHere)}</h3>
      <div class="space-y-2">${opportunities}</div>
    </section>
  </div>`;
}

function renderOpportunityDetail(detail: OpportunityDetail): string {
  const country = countryByCode.get(detail.countryCode);
  const parseConfidence =
    detail.parseConfidence != null ? `${Math.round(detail.parseConfidence * 100)}%` : ui.valueUndisclosed;
  const locationConfidence = `${LOCATION_CONFIDENCE_LABELS_ZH[detail.locationConfidence]} · ${parseConfidence}`;
  const originalValue =
    detail.valueAmount != null && detail.valueCurrency
      ? `${detail.valueAmount.toLocaleString('zh-CN')} ${detail.valueCurrency}`
      : null;
  const size = detail.sizeTier ? SIZE_TIER_LABELS[detail.sizeTier] : ui.valueUndisclosed;
  const derivedStatus = deriveDisplayStatus(detail.lifecycle, detail.deadlineAt);
  const statusColor = LIFECYCLE_COLORS[derivedStatus] ?? LIFECYCLE_COLORS.identified;
  const deadlineLabel = `${formatDeadline(detail.deadlineAt, new Date(), detail.deadlineTimezone)}${
    detail.deadlineTimezone ? ` · ${detail.deadlineTimezone}` : ''
  }`;

  const meta: Array<[string, string]> = [
    [ui.client, detail.clientName ?? ui.valueUndisclosed],
    ['国家 / 海域', `${country?.nameZh ?? detail.countryCode}${detail.offshoreArea ? ` · ${detail.offshoreArea}` : ''}`],
    [ui.category, CATEGORY_LABELS_ZH[detail.businessCategory]],
    [ui.size, size],
    [ui.lifecycle, LIFECYCLE_LABELS_ZH[derivedStatus]],
    [ui.deadline, deadlineLabel],
    [ui.statsValue, `${formatUsd(detail.valueUsdEst)}${originalValue ? `（${originalValue}）` : ''}`],
    [ui.location, locationConfidence],
    [ui.source, detail.sourceRef ?? '']
  ];

  const rows = meta
    .filter(([, value]) => value !== '')
    .map(
      ([label, value]) =>
        `<div class="om-detail-row"><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`
    )
    .join('');

  const services = detail.serviceTypes.length
    ? detail.serviceTypes.map((service) => `<span class="om-chip-inline">${escapeHtml(service)}</span>`).join(' ')
    : `<span class="om-empty-inline">${escapeHtml(ui.valueUndisclosed)}</span>`;

  const organizations = detail.organizations.length
    ? `<ul class="om-org-list">${detail.organizations
        .map(
          (organization) => `<li class="om-org">
            <p><strong>${escapeHtml(organization.name)}</strong> <span class="om-chip-inline">${escapeHtml(ORG_TYPE_LABELS_ZH[organization.role])}</span></p>
            ${organization.note ? `<p class="om-provenance">${escapeHtml(organization.note)}</p>` : ''}
          </li>`
        )
        .join('')}</ul>`
    : `<p class="om-empty">${escapeHtml(ui.noOrganizations)}</p>`;

  const sourceUrl = safeUrl(detail.sourceUrl);
  const source = detail.sourceName ?? (liveMode ? ui.publicData : ui.internalLead);

  const targetBd = toBdRecord(detail);
  const historicalAwards = findHistoricalAwards(bdRecords, targetBd);
  const geotechRef = targetBd.geotechCmpId;
  const historyMarkup = historicalAwards.length
    ? `<div>${historicalAwards
        .map(({ record, matchedBy }) => {
          const award = record.award;
          const winner = award.winner ?? '未披露';
          const originalAmount =
            award.valueAmount != null && award.valueCurrency
              ? `${award.valueAmount.toLocaleString('zh-CN')} ${award.valueCurrency}`
              : null;
          const amountUsd = formatUsd(award.valueUsdEst ?? record.valueUsdEst);
          const valueText = originalAmount ? `${amountUsd}（${originalAmount}）` : amountUsd;
          const configuration =
            award.spread ??
            (record.serviceTypes.length ? record.serviceTypes.join(' / ') : '未披露');
          const awardSource = sourceMarkup(
            award.sourceName ?? record.sourceName,
            award.sourceUrl ?? record.sourceUrl
          );
          return `<article class="om-award-item">
            <p><strong>${escapeHtml(record.title)}</strong> · ${escapeHtml(record.publicRef)}</p>
            <p>匹配依据：${matchedBy === 'area' ? '同海域' : '同业主'} · ${escapeHtml(record.area)} · ${escapeHtml(record.stageLabel)}</p>
            <p>中标方：${escapeHtml(winner)}</p>
            <p>合同额：${escapeHtml(valueText)}</p>
            <p>船机 / 配置：${escapeHtml(configuration)}</p>
            <p class="om-provenance">出处：${awardSource}</p>
          </article>`;
        })
        .join('')}</div>`
    : '<p class="om-empty">同海域 / 同业主暂无已授标历史记录。</p>';

  return `<div class="om-detail">
    <div class="om-dossier-badges">
      <span class="om-chip-inline" style="color:${statusColor}">${escapeHtml(LIFECYCLE_LABELS_ZH[derivedStatus])}</span>
      <span class="om-chip-inline">${escapeHtml(VISIBILITY_LABELS_ZH[detail.visibility])}</span>
      ${detail.isSample ? `<span class="om-sample">${ui.sample}</span>` : ''}
      ${detail.reviewStatus === 'pending_review' ? `<span class="om-chip-inline">${ui.pendingReview}</span>` : ''}
    </div>
    <p class="om-dossier-summary">${escapeHtml(detail.summary)}</p>
    <dl class="om-detail-grid">${rows}</dl>

    <section class="om-panel-section">
      <h3 class="om-panel-heading">服务类型</h3>
      <p class="flex flex-wrap gap-1.5">${services}</p>
    </section>

    <section class="om-panel-section">
      <h3 class="om-panel-heading">${escapeHtml(ui.associatedOrganizations)}</h3>
      ${organizations}
    </section>

    <section class="om-panel-section">
      <h3 class="om-panel-heading">${escapeHtml(ui.source)} & ${escapeHtml(ui.confidence)}</h3>
      <p class="om-provenance">${ui.source}：${sourceMarkup(source, sourceUrl)}${detail.sourceRef ? ` · ${escapeHtml(detail.sourceRef)}` : ''}</p>
      <p class="om-provenance">${ui.confidence}：${escapeHtml(locationConfidence)}${detail.locationNote ? ` · ${escapeHtml(detail.locationNote)}` : ''}</p>
      <p class="om-provenance">${ui.feedUpdated}：${escapeHtml(formatUpdated(detail.updatedAt))}</p>
    </section>

    <details class="om-award-history">
      <summary>同海域 / 同业主历史授标画像 · ${historicalAwards.length}</summary>
      ${geotechRef ? `<p><span class="om-geotech-ref">Geotech Ref · ${escapeHtml(geotechRef)}</span></p>` : ''}
      ${historyMarkup}
    </details>

    <button type="button" data-om-copy class="om-secondary-button">${escapeHtml(ui.copyLink)}</button>
  </div>`;
}

// ---------------------------------------------------------------------------
// Selection + panels
// ---------------------------------------------------------------------------

function isPanelOpen(id: string): boolean {
  return document.getElementById(id)?.dataset.open === 'true';
}

function restoreFocusTo(element: HTMLElement | null): void {
  if (element?.isConnected && !element.closest('[inert]')) {
    element.focus({ preventScroll: true });
  }
}

function updateCountryPanel(dossier: CountryDossier): void {
  const title = document.getElementById('om-country-title');
  const body = document.getElementById('om-country-body');
  if (title) title.textContent = `${dossier.country.nameZh} · ${dossier.country.nameEn}`;
  if (body) body.innerHTML = renderCountryDossier(dossier);
}

function showPanelMessage(panelId: string, titleId: string, bodyId: string, label: string, message: string): void {
  const panel = document.getElementById(panelId);
  const title = document.getElementById(titleId);
  const body = document.getElementById(bodyId);
  if (!panel || !body) return;
  if (title) title.textContent = label;
  body.innerHTML = `<p class="om-empty">${escapeHtml(message)}</p>`;
  panel.inert = false;
  panel.dataset.open = 'true';
  panel.setAttribute('aria-hidden', 'false');
  applySelectionFilters();
}

/**
 * Static mode keeps the synchronous aggregate path. Live mode refetches the
 * country slice (index records come from the caller so the open dossier stays
 * consistent with the active filters).
 */
function refreshCountryDossier(): void {
  const countryCode = workspace.selectedCountry;
  if (!countryCode || !dataset || !repository) return;
  const panel = document.getElementById('om-country-panel');
  if (!panel || panel.dataset.open !== 'true') return;

  if (!liveMode) {
    const dossier = getCountryDossier(dataset, countryCode, filtered);
    if (dossier) updateCountryPanel(dossier);
    return;
  }

  const token = session.countryRequests.next();
  void repository
    .getCountryDossier(countryCode, filtered)
    .then((dossier) => {
      if (!session.countryRequests.isCurrent(token) || workspace.selectedCountry !== countryCode) return;
      if (dossier) updateCountryPanel(dossier);
    })
    .catch(() => {
      // Keep the last successful dossier; the next filter change retries.
    });
}

async function openCountry(countryCode: string, options: { silent?: boolean } = {}): Promise<void> {
  if (!dataset || !repository) return;
  const token = session.countryRequests.next();
  const recordsAtRequest = filtered;
  const panel = el<HTMLElement>('om-country-panel');
  const wasOpen = panel.dataset.open === 'true';
  const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  // Live mode pays one focused read; show a loading state instead of leaving
  // the click with no visible response. Silent restores skip the flash.
  if (liveMode && !options.silent) {
    showPanelMessage('om-country-panel', 'om-country-title', 'om-country-body', ui.countryPanelLabel, LIVE_LOADING);
  }

  let dossier: CountryDossier | null;
  if (liveMode) {
    try {
      dossier = await repository.getCountryDossier(countryCode, recordsAtRequest);
    } catch (error) {
      if (!session.countryRequests.isCurrent(token)) return;
      console.warn('[opportunity-map] country dossier unavailable', error);
      showPanelMessage('om-country-panel', 'om-country-title', 'om-country-body', ui.countryPanelLabel, LIVE_READ_FAILED);
      return;
    }
    if (!session.countryRequests.isCurrent(token)) return;
  } else {
    dossier = getCountryDossier(dataset, countryCode, filtered);
  }
  if (!dossier) {
    if (liveMode) {
      showPanelMessage('om-country-panel', 'om-country-title', 'om-country-body', ui.countryPanelLabel, COUNTRY_NOT_FOUND);
    }
    return;
  }

  workspace.selectedCountry = countryCode;
  if (workspace.selectedOpportunity) closeOpportunity({ silent: true, restoreFocus: false });
  hideTooltip();

  const title = el<HTMLElement>('om-country-title');

  updateCountryPanel(dossier);
  panel.inert = false;
  panel.dataset.open = 'true';
  panel.setAttribute('aria-hidden', 'false');

  if (!options.silent && !wasOpen && returnFocus) {
    countryReturnFocus = returnFocus;
  }

  applySelectionFilters();
  syncFilterControls();
  renderCountryList();
  if (!options.silent) {
    if (isMobileViewport()) setRail(false);
    title.focus({ preventScroll: true });
    flyToCountry(countryCode);
    workspace.scheduleUrlWrite(true);
  }

  // A filter change while the first dossier was in flight would otherwise
  // leave the panel on a pre-filter slice.
  if (liveMode && recordsAtRequest !== filtered) refreshCountryDossier();
}

function closeCountry(options: { silent?: boolean; restoreFocus?: boolean } = {}): void {
  // Invalidate any in-flight dossier so it cannot reopen the panel.
  session.countryRequests.invalidate();
  const panel = el<HTMLElement>('om-country-panel');
  const wasOpen = panel.dataset.open === 'true';
  workspace.selectedCountry = null;
  panel.dataset.open = 'false';
  applySelectionFilters();
  renderCountryList();
  if (!options.silent && wasOpen && options.restoreFocus !== false && countryReturnFocus?.isConnected) {
    restoreFocusTo(countryReturnFocus);
  }
  panel.setAttribute('aria-hidden', 'true');
  panel.inert = true;
  if (!options.silent) workspace.scheduleUrlWrite(true);
  countryReturnFocus = null;
}

/** Shared focus/camera/URL side effects after the detail has been rendered. */
function completeOpportunityOpen(detail: OpportunityDetail, options: { silent?: boolean }): void {
  applySelectionFilters();
  if (!options.silent) {
    if (isMobileViewport()) setRail(false);
    el<HTMLElement>('om-opportunity-title').focus({ preventScroll: true });
    flyToOpportunity(detail);
    workspace.scheduleUrlWrite(true);
  }
}

async function openOpportunity(publicRef: string, options: { silent?: boolean } = {}): Promise<void> {
  if (!dataset || !repository) return;
  bdPanel?.setOpen(false);
  const token = session.opportunityRequests.next();

  if (!liveMode) {
    const detail = getOpportunityDetail(dataset, publicRef);
    if (!detail) return;
    if (!previewMode && detail.reviewStatus !== 'auto' && detail.reviewStatus !== 'reviewed') return;

    workspace.selectedOpportunity = publicRef;
    hideTooltip();

    const panel = el<HTMLElement>('om-opportunity-panel');
    const title = el<HTMLElement>('om-opportunity-title');
    const body = el<HTMLElement>('om-opportunity-body');
    const wasOpen = panel.dataset.open === 'true';

    title.textContent = detail.title;
    body.innerHTML = renderOpportunityDetail(detail);
    panel.inert = false;
    panel.dataset.open = 'true';
    panel.setAttribute('aria-hidden', 'false');

    if (!options.silent && !wasOpen && document.activeElement instanceof HTMLElement) {
      opportunityReturnFocus = document.activeElement;
    }
    completeOpportunityOpen(detail, options);
    return;
  }

  // Live mode: the lightweight index has no detail. Show a loading state,
  // then replace it when the on-demand row arrives.
  workspace.selectedOpportunity = publicRef;
  hideTooltip();
  applySelectionFilters();

  const panel = el<HTMLElement>('om-opportunity-panel');
  const title = el<HTMLElement>('om-opportunity-title');
  const body = el<HTMLElement>('om-opportunity-body');
  const wasOpen = panel.dataset.open === 'true';
  const indexRecord = allRecords.find(
    (record) => record.publicRef.toUpperCase() === publicRef.toUpperCase()
  );

  title.textContent = indexRecord?.title ?? ui.opportunityPanelLabel;
  body.innerHTML = `<p class="om-empty">${escapeHtml(LIVE_LOADING)}</p>`;
  panel.inert = false;
  panel.dataset.open = 'true';
  panel.setAttribute('aria-hidden', 'false');

  if (!options.silent && !wasOpen && document.activeElement instanceof HTMLElement) {
    opportunityReturnFocus = document.activeElement;
  }

  let detail: OpportunityDetail | null;
  try {
    detail = await repository.getOpportunity(publicRef);
  } catch (error) {
    if (!session.opportunityRequests.isCurrent(token)) return;
    console.warn('[opportunity-map] opportunity detail unavailable', error);
    showPanelMessage('om-opportunity-panel', 'om-opportunity-title', 'om-opportunity-body', ui.opportunityPanelLabel, LIVE_READ_FAILED);
    return;
  }
  if (!session.opportunityRequests.isCurrent(token)) return;
  if (!detail) {
    showPanelMessage('om-opportunity-panel', 'om-opportunity-title', 'om-opportunity-body', ui.opportunityPanelLabel, OPPORTUNITY_NOT_FOUND);
    return;
  }

  detailByRef.set(detail.publicRef, detail);
  title.textContent = detail.title;
  body.innerHTML = renderOpportunityDetail(detail);
  bdRecords = collectBdRecords();
  bdPanel?.render(bdRecords, asOf);
  void renderOpportunityDocuments(detail, token);
  completeOpportunityOpen(detail, options);
}

async function renderOpportunityDocuments(detail: OpportunityDetail, requestToken: number): Promise<void> {
  if (!session.activeAccessToken) return;
  const generation = session.liveGeneration;
  const current = () =>
    session.isLiveCurrent(generation) && session.opportunityRequests.isCurrent(requestToken);
  try {
    const result = await callOceanHubData<{ documents: Array<Record<string, unknown>> }>('list_documents', { opportunityId: detail.opportunityId });
    if (!current() || !result.documents?.length) return;
    const section = document.createElement('section'); section.className = 'mt-5 space-y-2';
    const title = document.createElement('h3'); title.className = 'om-label'; title.textContent = '原文与附件'; section.appendChild(title);
    for (const attachment of result.documents) {
      const row = document.createElement('div'); row.className = 'flex flex-wrap items-center gap-2 text-xs';
      const name = document.createElement('span'); name.textContent = String(attachment.filename ?? attachment.file_name ?? '附件');
      const button = document.createElement('button'); button.type = 'button'; button.className = 'om-link'; button.textContent = '获取下载链接';
      button.addEventListener('click', () => {
        if (!current()) return;
        button.disabled = true;
        void callOceanHubData<{ signedUrl: string; expiresIn: number }>('sign_document', { documentId: attachment.document_id ?? attachment.documentId ?? attachment.id })
          .then(result => {
            if (!current()) return;
            const url = new URL(result.signedUrl);
            if (url.protocol !== 'https:' || url.origin !== new URL(opportunityMapSupabase.url).origin) throw new Error('Invalid download origin');
            const link = document.createElement('a'); link.href = url.href; link.target = '_blank'; link.rel = 'noopener noreferrer';
            link.className = 'om-link'; link.textContent = `打开附件（${result.expiresIn} 秒有效）`;
            row.appendChild(link); button.remove();
          }).catch(() => { if (current()) { button.disabled = false; button.textContent = '暂时无法下载，重试'; } });
      });
      row.append(name, button); section.appendChild(row);
    }
    if (current()) el<HTMLElement>('om-opportunity-body').appendChild(section);
  } catch { /* The authenticated record remains readable if attachments fail. */ }
}

function closeOpportunity(options: { silent?: boolean; restoreFocus?: boolean } = {}): void {
  // Invalidate any in-flight detail so it cannot reopen the panel.
  session.opportunityRequests.invalidate();
  const panel = el<HTMLElement>('om-opportunity-panel');
  const wasOpen = panel.dataset.open === 'true';
  workspace.selectedOpportunity = null;
  panel.dataset.open = 'false';
  applySelectionFilters();
  if (!options.silent && wasOpen && options.restoreFocus !== false && opportunityReturnFocus?.isConnected) {
    restoreFocusTo(opportunityReturnFocus);
  }
  panel.setAttribute('aria-hidden', 'true');
  panel.inert = true;
  if (!options.silent) workspace.scheduleUrlWrite(true);
  opportunityReturnFocus = null;
}

function closeAllPanels(): void {
  const hadCountry = workspace.selectedCountry != null;
  const hadOpportunity = workspace.selectedOpportunity != null;
  if (hadOpportunity) closeOpportunity({ silent: true, restoreFocus: false });
  if (hadCountry) closeCountry({ silent: true, restoreFocus: false });
  if (hadCountry || hadOpportunity) workspace.scheduleUrlWrite(true);
}

function flyToCountry(countryCode: string): void {
  const profile = countryByCode.get(countryCode);
  const map = mapRuntime.instance;
  if (!profile || !map) return;
  const zoom = Math.max(map.getZoom(), 3.2);
  mapRuntime.moveCamera([profile.centroidLon, profile.centroidLat], zoom);
}

function flyToOpportunity(detail: OpportunityDetail): void {
  const map = mapRuntime.instance;
  if (!map) return;
  const profile = countryByCode.get(detail.countryCode);
  const center: [number, number] | null =
    detail.lat != null && detail.lon != null
      ? [detail.lon, detail.lat]
      : profile
        ? [profile.centroidLon, profile.centroidLat]
        : null;
  if (!center) return;
  mapRuntime.moveCamera(center, Math.max(map.getZoom(), 5));
}

// ---------------------------------------------------------------------------
// Map assembly
// ---------------------------------------------------------------------------

function queryableLayers(instance: AtlasMapComponent): string[] {
  return [
    ...businessCatalog.flatMap(layer => businessLayerIds(layer.layerId)),
    ...INTEL_LAYER_ID_LIST,
    OPPORTUNITY_CLUSTER_LAYER,
    OPPORTUNITY_POINT_LAYER,
    BUBBLE_LABEL_LAYER,
    BUBBLE_CIRCLE_LAYER,
    COUNTRY_HIT_LAYER
  ].filter((layerId) => Boolean(instance.getLayer(layerId)));
}

function findLayerFeature(features: MapGeoJSONFeature[], layerId: string): MapGeoJSONFeature | undefined {
  return features.find((feature) => feature.layer?.id === layerId);
}

function updateMapData(instance: AtlasMapComponent, aggregates: Map<string, CountryAggregate>): void {
  if (!dataset) return;

  const countrySource = instance.getSource<GeoJSONSource>(COUNTRY_SOURCE_ID);
  if (countrySource) {
    void countrySource
      .setData(applyCountryAggregates(countryFeatures, aggregates))
      .catch(() => undefined);
  }

  const opportunitySource = instance.getSource<GeoJSONSource>(OPPORTUNITY_SOURCE_ID);
  if (opportunitySource) {
    void opportunitySource.setData(buildOpportunityFeatures(filtered)).catch(() => undefined);
  }

  const bubbleSource = instance.getSource<GeoJSONSource>(BUBBLE_SOURCE_ID);
  if (bubbleSource) {
    void bubbleSource.setData(buildBubbleFeatures(dataset, filtered)).catch(() => undefined);
  }

  applySelectionFilters();
  applyLayerVisibility();
}

function setLayerVisible(layerId: string, visible: boolean): void {
  const map = mapRuntime.instance;
  if (!map || !map.getLayer(layerId)) return;
  map.setLayoutProperty(layerId, 'visibility', visible ? 'visible' : 'none');
}

function applyLayerVisibility(): void {
  const map = mapRuntime.instance;
  if (map?.getLayer(COUNTRY_HIT_LAYER)) {
    const light = mapRuntime.theme === 'light';
    map.setPaintProperty(COUNTRY_HIT_LAYER, 'fill-color', workspace.reporting
      ? (light ? '#cadbea' : '#1d3650') : (light ? '#0f172a' : '#f8fafc'));
    map.setPaintProperty(COUNTRY_HIT_LAYER, 'fill-opacity', workspace.reporting ? 0.88 : 0.01);
  }
  setLayerVisible(COUNTRY_FILL_STAGE_LAYER, !workspace.reporting && workspace.layers.countryFill === 'stage');
  setLayerVisible(COUNTRY_FILL_DENSITY_LAYER, workspace.reporting || workspace.layers.countryFill === 'density');
  setLayerVisible(COUNTRY_SELECTED_LAYER, !workspace.reporting);
  for (const layerId of OPPORTUNITY_LAYER_IDS) setLayerVisible(layerId, !workspace.reporting && workspace.layers.opportunities);
  for (const layerId of BUBBLE_LAYER_IDS) setLayerVisible(layerId, !workspace.reporting && workspace.layers.countryBubbles);
  syncLegendMode();
  applyIntelVisibility();
}

function syncLegendMode(): void {
  document.querySelectorAll<HTMLElement>('[data-om-legend]').forEach((node) => {
    node.hidden = node.dataset.omLegend !== workspace.layers.countryFill;
  });
}

function applySelectionFilters(): void {
  const map = mapRuntime.instance;
  if (!map) return;
  if (map.getLayer(COUNTRY_SELECTED_LAYER)) {
    map.setFilter(COUNTRY_SELECTED_LAYER, selectedCountryFilter(workspace.selectedCountry));
  }
  if (map.getLayer(OPPORTUNITY_SELECTED_LAYER)) {
    map.setFilter(OPPORTUNITY_SELECTED_LAYER, selectedOpportunityFilter(workspace.selectedOpportunity));
  }
}

function onStyleLoad(theme: MapTheme, info: { fallback: boolean }): void {
  const map = mapRuntime.instance;
  if (!map) return;
  const native = map.getNativeMap?.();
  if (native) attachCartographicChrome(native, theme, info);
  installBusinessLayers();
  installIntelLayers();

  const aggregates = dataset ? aggregateCountries(dataset, filtered) : new Map<string, CountryAggregate>();
  countryAggregates = aggregates;
  updateMapData(map, aggregates);

  const shell = document.getElementById('opportunity-map');
  if (shell && shell.dataset.ready !== 'true') shell.dataset.ready = 'true';
  setMapStatus(info.fallback ? DEGRADED_STATUS : `${dataModeLabel()} · ${ui.globeDisabled}`);
}

function expandCluster(instance: AtlasMapComponent, feature: MapGeoJSONFeature): void {
  const properties = feature.properties as QueryProperties | null;
  const clusterId = properties?.cluster_id;
  if (typeof clusterId !== 'number') return;
  const geometry = feature.geometry;
  if (geometry.type !== 'Point') return;
  const source = instance.getSource<GeoJSONSource>(OPPORTUNITY_SOURCE_ID);
  if (!source) return;
  const coordinates: [number, number] = [Number(geometry.coordinates[0]), Number(geometry.coordinates[1])];
  if (!Number.isFinite(coordinates[0]) || !Number.isFinite(coordinates[1])) return;

  void source
    .getClusterExpansionZoom(clusterId)
    .then((zoom) => mapRuntime.moveCamera(coordinates, zoom))
    .catch(() => undefined);
}

function clearCountryHover(): void {
  const map = mapRuntime.instance;
  if (!map || hoveredCountryId == null) return;
  try {
    map.setFeatureState({ source: COUNTRY_SOURCE_ID, id: hoveredCountryId }, { hover: false });
  } catch {
    // The style may have been swapped while the pointer was moving.
  }
  hoveredCountryId = null;
}

function setCountryHover(feature: MapGeoJSONFeature): void {
  const map = mapRuntime.instance;
  if (!map) return;
  const id = feature.id ?? readPropString(feature.properties as QueryProperties | null, 'isoNumeric');
  if (id == null || id === '') return;
  if (hoveredCountryId === id) return;
  clearCountryHover();
  try {
    map.setFeatureState({ source: COUNTRY_SOURCE_ID, id }, { hover: true });
    hoveredCountryId = id;
  } catch {
    hoveredCountryId = null;
  }
}

function countryTooltip(feature: MapGeoJSONFeature): string {
  const properties = feature.properties as QueryProperties | null;
  const countryCode = readPropString(properties, 'countryCode');
  const nameZh = readPropString(properties, 'nameZh');
  const nameEn = readPropString(properties, 'nameEn');
  if (!countryCode) {
    return `<p class="om-tooltip-title">${escapeHtml(nameZh || nameEn)}</p><p class="om-tooltip-meta">${escapeHtml(ui.noIntel)}</p>`;
  }
  const stage = readPropString(properties, 'marketStage') as MarketStage;
  const stageLabel = MARKET_STAGE_LABELS_ZH[stage] ?? '';
  const count = readPropNumber(properties, 'count');
  const value = readPropNumber(properties, 'valueUsd');
  return `<p class="om-tooltip-title">${escapeHtml(nameZh)}<span>${escapeHtml(nameEn)}</span></p>
    <p class="om-tooltip-meta">${ui.statsOpportunities} ${count} · ${ui.statsValue} ${formatUsd(value)}</p>
    <p class="om-tooltip-meta">${escapeHtml(ui.marketStage)}：${escapeHtml(stageLabel)}</p>`;
}

function opportunityTooltip(feature: MapGeoJSONFeature): string {
  const properties = feature.properties as QueryProperties | null;
  const publicRef = readPropString(properties, 'publicRef');
  // Live mode has no full detail map; rely on the map feature payload only.
  const detail = liveMode ? undefined : detailByRef.get(publicRef);
  const title = detail?.title ?? readPropString(properties, 'title');
  const client = detail?.clientName ?? (liveMode ? ui.valueUndisclosed : ui.internalLead);
  return `<p class="om-tooltip-title">${escapeHtml(title)}</p>
    <p class="om-tooltip-meta">${escapeHtml(client)}</p>
    <p class="om-tooltip-meta">${ui.deadline}：${escapeHtml(formatDeadline(detail?.deadlineAt ?? (readPropString(properties, 'deadlineAt') || null), new Date(), detail?.deadlineTimezone))}</p>`;
}

function clusterTooltip(feature: MapGeoJSONFeature): string {
  const properties = feature.properties as QueryProperties | null;
  const count = readPropNumber(properties, 'point_count');
  return `<p class="om-tooltip-title">${count} ${ui.statsOpportunities}</p><p class="om-tooltip-meta">点击放大</p>`;
}

function bubbleTooltip(feature: MapGeoJSONFeature): string {
  const properties = feature.properties as QueryProperties | null;
  const nameZh = readPropString(properties, 'nameZh');
  const count = readPropNumber(properties, 'count');
  const value = readPropNumber(properties, 'valueUsd');
  return `<p class="om-tooltip-title">${escapeHtml(nameZh)}</p>
    <p class="om-tooltip-meta">${ui.statsOpportunities} ${count} · ${ui.statsValue} ${formatUsd(value)}</p>
    <p class="om-tooltip-meta">${ui.legendCountryBubble}</p>`;
}

function showTooltip(markup: string, point: ScreenPoint): void {
  const tooltip = el<HTMLElement>('om-tooltip');
  tooltip.innerHTML = markup;
  tooltip.hidden = false;

  const shell = el<HTMLElement>('opportunity-map');
  const bounds = shell.getBoundingClientRect();
  const width = tooltip.offsetWidth;
  const height = tooltip.offsetHeight;
  let left = point.x + 14;
  let top = point.y + 14;
  if (left + width > bounds.width - 12) left = Math.max(12, point.x - width - 14);
  if (top + height > bounds.height - 12) top = Math.max(12, point.y - height - 14);
  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${top}px`;
}

function hideTooltip(): void {
  const tooltip = document.getElementById('om-tooltip');
  if (!tooltip) return;
  tooltip.hidden = true;
  tooltip.innerHTML = '';
}

function handleMapHover(point: ScreenPoint): void {
  const map = mapRuntime.instance;
  if (!map) return;
  const layersNow = queryableLayers(map);
  if (!layersNow.length) return;
  const features = map.queryRenderedFeatures([point.x, point.y], { layers: layersNow });
  if (!features.length) {
    clearCountryHover();
    hideTooltip();
    setCursor('');
    return;
  }

  const intel = features.find(feature => isIntelLayerId(feature.layer?.id));
  if (intel) {
    clearCountryHover();
    setCursor('pointer');
    showTooltip(intelTooltipMarkup(intel), point);
    return;
  }

  const business = features.find(feature => feature.layer?.id.startsWith('om-business-'));
  if (business) {
    clearCountryHover(); setCursor('pointer');
    showTooltip(`<strong>${escapeHtml(readPropString(business.properties, 'title'))}</strong><p>${escapeHtml(readPropString(business.properties, 'sourceName'))}</p>`, point);
    return;
  }

  const cluster = findLayerFeature(features, OPPORTUNITY_CLUSTER_LAYER);
  if (cluster) {
    clearCountryHover();
    setCursor('pointer');
    showTooltip(clusterTooltip(cluster), point);
    return;
  }

  const opportunity = findLayerFeature(features, OPPORTUNITY_POINT_LAYER);
  if (opportunity) {
    clearCountryHover();
    setCursor('pointer');
    showTooltip(opportunityTooltip(opportunity), point);
    return;
  }

  const bubble = findLayerFeature(features, BUBBLE_LABEL_LAYER) ?? findLayerFeature(features, BUBBLE_CIRCLE_LAYER);
  if (bubble) {
    setCountryHover(bubble);
    setCursor('pointer');
    showTooltip(bubbleTooltip(bubble), point);
    return;
  }

  const country = findLayerFeature(features, COUNTRY_HIT_LAYER);
  if (country) {
    setCountryHover(country);
    setCursor('pointer');
    showTooltip(countryTooltip(country), point);
    return;
  }

  clearCountryHover();
  hideTooltip();
  setCursor('');
}

function handleMapClick(point: ScreenPoint): void {
  const map = mapRuntime.instance;
  if (!map) return;
  const layersNow = queryableLayers(map);
  const features = layersNow.length ? map.queryRenderedFeatures([point.x, point.y], { layers: layersNow }) : [];

  const intel = features.find(feature => isIntelLayerId(feature.layer?.id));
  if (intel) {
    openIntelDetail(intel);
    return;
  }

  const business = features.find(feature => feature.layer?.id.startsWith('om-business-'));
  if (business) {
    const info = el<HTMLElement>('om-business-feature-info');
    info.hidden = false;
    info.textContent = `${readPropString(business.properties, 'layerTitle')} · ${readPropString(business.properties, 'title')}\n来源：${readPropString(business.properties, 'sourceName')}`;
    return;
  }

  const cluster = findLayerFeature(features, OPPORTUNITY_CLUSTER_LAYER);
  if (cluster) {
    expandCluster(map, cluster);
    return;
  }

  const opportunity = findLayerFeature(features, OPPORTUNITY_POINT_LAYER);
  if (opportunity) {
    const publicRef = readPropString(opportunity.properties as QueryProperties | null, 'publicRef');
    if (publicRef) openOpportunity(publicRef);
    return;
  }

  const bubble = findLayerFeature(features, BUBBLE_LABEL_LAYER) ?? findLayerFeature(features, BUBBLE_CIRCLE_LAYER);
  if (bubble) {
    const countryCode = readPropString(bubble.properties as QueryProperties | null, 'countryCode');
    if (countryCode) openCountry(countryCode);
    return;
  }

  const country = findLayerFeature(features, COUNTRY_HIT_LAYER);
  if (country) {
    const countryCode = readPropString(country.properties as QueryProperties | null, 'countryCode');
    if (countryCode) openCountry(countryCode);
    else closeAllPanels();
    return;
  }

  closeAllPanels();
}

function createMap(shell: HTMLElement, center: [number, number], zoom: number): void {
  try {
    mapRuntime.create({
      container: el<HTMLElement>('om-map'),
      center,
      zoom,
      workerUrl: maplibreWorkerUrl,
      sources: [
        { id: COUNTRY_SOURCE_ID, definition: { type: 'geojson', data: EMPTY_FEATURE_COLLECTION } },
        {
          id: OPPORTUNITY_SOURCE_ID,
          definition: {
            type: 'geojson',
            data: EMPTY_FEATURE_COLLECTION,
            cluster: true,
            clusterRadius: 48,
            clusterMaxZoom: 6
          }
        },
        { id: BUBBLE_SOURCE_ID, definition: { type: 'geojson', data: EMPTY_FEATURE_COLLECTION } }
      ],
      images: () => [
        ...createFamilyIconImages().map((icon) => ({
          id: icon.id,
          image: icon.image,
          options: { sdf: true, pixelRatio: 1 }
        })),
        ...createIntelIconImages().map((icon) => ({
          id: icon.id,
          image: icon.image,
          options: { sdf: true, pixelRatio: 1 }
        }))
      ],
      layersForTheme: (theme: MapTheme) => [
        ...createCountryLayers(theme),
        ...createBubbleLayers(theme),
        ...createOpportunityLayers(theme)
      ],
      onStyleLoad,
      onFallback: () => setMapStatus(DEGRADED_STATUS),
      onMoveEnd: () => workspace.scheduleUrlWrite(),
      onClick: (point) => handleMapClick(point),
      onMouseMove: (point) => handleMapHover(point),
      onMouseLeave: () => {
        clearCountryHover();
        hideTooltip();
        setCursor('');
      },
      onReadyTimeout: () => {
        if (shell.dataset.ready !== 'true') {
          shell.dataset.ready = 'true';
          setMapStatus(DEGRADED_STATUS);
        }
      }
    });
    el<HTMLButtonElement>('om-report-open').disabled = previewMode || filtered.length === 0;
  } catch (error) {
    console.error('[opportunity-map] map initialization failed', error);
    shell.dataset.ready = 'true';
    setMapStatus(ui.loadError);
  }
}

// ---------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------

function setRail(open: boolean): void {
  const rail = el<HTMLElement>('om-left-rail');
  const toggle = el<HTMLButtonElement>('om-rail-toggle');
  rail.dataset.open = String(open);
  toggle.setAttribute('aria-expanded', String(open));
  const hiddenOnMobile = !open && isMobileViewport();
  rail.setAttribute('aria-hidden', String(hiddenOnMobile));
  rail.inert = hiddenOnMobile;
}

function enterReport() {
  const map = mapRuntime.instance;
  if (!map || workspace.reporting || previewMode) return;
  bdPanel?.setOpen(false);
  window.clearTimeout(searchTimer);
  workspace.filters.query = el<HTMLInputElement>('om-search').value;
  applyFilters(false);
  if (!filtered.length) return;
  workspace.flushPendingUrlWrite();
  clearCountryHover();
  hideTooltip();
  workspace.reporting = true;
  applyLayerVisibility();
  installBusinessLayers();
  const mode = !liveMode ? '样例数据 · 非真实招标'
    : filtered.some(item => item.visibility !== 'public') ? '内部资料 · 请勿外传' : '公开数据';
  restoreReport = showReport({ map, records: filtered, countries: countryByCode, stats,
    aggregates: countryAggregates, filters: workspace.filters, mode, now: asOf });
}

function exitReport() {
  if (!workspace.reporting) return;
  restoreReport?.();
  restoreReport = null;
  workspace.reporting = false;
  applyLayerVisibility();
  installBusinessLayers();
}

function bindControls(): void {
  if (controlsBound) return;
  controlsBound = true;
  bdPanel = initBdPanel((publicRef) => {
    void openOpportunity(publicRef);
  });
  el('om-report-open').addEventListener('click', enterReport);
  el('om-report-close').addEventListener('click', exitReport);
  for (const [id, field] of [['region','region'], ['kind','recordType'], ['pipeline','pipeline'], ['due','deadline']] as const) {
    const select = el<HTMLSelectElement>('om-filter-' + id);
    select.addEventListener('change', () => {
      workspace.filters = { ...workspace.filters, [field]: select.value || undefined };
      applyFilters();
    });
  }

  const search = el<HTMLInputElement>('om-search');
  search.addEventListener('input', () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
      workspace.filters.query = search.value;
      applyFilters();
    }, 160);
  });
  search.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      window.clearTimeout(searchTimer);
      workspace.filters.query = search.value;
      applyFilters();
    }
  });

  const bindChips = (rootId: string, toggle: (value: string) => void): void => {
    const root = document.getElementById(rootId);
    if (!root) return;
    root.addEventListener('click', (event) => {
      const button = closestButton(event, 'button[data-value]');
      if (!button || !root.contains(button)) return;
      const value = button.dataset.value;
      if (value) toggle(value);
    });
  };

  bindChips('om-filter-categories', (value) => {
    if (!(CATEGORY_ORDER as readonly string[]).includes(value)) return;
    workspace.filters.categories = toggleIn(workspace.filters.categories, value as BusinessCategory);
    applyFilters();
  });
  bindChips('om-filter-lifecycles', (value) => {
    if (!(DISPLAY_STATUS_ORDER as readonly string[]).includes(value)) return;
    workspace.filters.lifecycles = toggleIn(workspace.filters.lifecycles, value as DisplayStatus);
    applyFilters();
  });
  bindChips('om-filter-sizes', (value) => {
    if (!(SIZE_TIERS as readonly string[]).includes(value)) return;
    workspace.filters.sizes = toggleIn(workspace.filters.sizes, value as SizeTier);
    applyFilters();
  });
  bindChips('om-filter-confidence', (value) => {
    if (!(CONFIDENCE_VALUES as readonly string[]).includes(value)) return;
    workspace.filters.confidence = toggleIn(workspace.filters.confidence, value as LocationConfidence);
    applyFilters();
  });

  el<HTMLSelectElement>('om-filter-country').addEventListener('change', (event) => {
    const value = (event.target as HTMLSelectElement).value;
    workspace.filters.countries = value ? [value] : [];
    applyFilters();
  });

  el<HTMLButtonElement>('om-clear-filters').addEventListener('click', () => {
    workspace.filters = { ...cloneFilters(defaultFilters), pipeline: 'all' };
    el<HTMLInputElement>('om-search').value = '';
    applyFilters();
  });

  el<HTMLSelectElement>('om-layer-fill').addEventListener('change', (event) => {
    const value = (event.target as HTMLSelectElement).value;
    if (value === 'stage' || value === 'density' || value === 'off') {
      workspace.layers.countryFill = value;
      applyLayerVisibility();
      workspace.scheduleUrlWrite(true);
    }
  });
  el<HTMLInputElement>('om-layer-opportunities').addEventListener('change', (event) => {
    workspace.layers.opportunities = (event.target as HTMLInputElement).checked;
    syncFilterControls();
    applyLayerVisibility();
    workspace.scheduleUrlWrite(true);
  });
  el<HTMLInputElement>('om-layer-bubbles').addEventListener('change', (event) => {
    workspace.layers.countryBubbles = (event.target as HTMLInputElement).checked;
    applyLayerVisibility();
    workspace.scheduleUrlWrite(true);
  });

  const openRefFromEvent = (event: Event): void => {
    const button = closestButton(event, 'button[data-public-ref]');
    const publicRef = button?.dataset.publicRef;
    if (publicRef) openOpportunity(publicRef);
  };
  document.getElementById('om-list')?.addEventListener('click', openRefFromEvent);
  document.getElementById('om-feed')?.addEventListener('click', openRefFromEvent);

  const intelFleetToggle = document.getElementById('om-intel-fleet-toggle') as HTMLInputElement | null;
  intelFleetToggle?.addEventListener('change', () => {
    intelVisibility = { ...intelVisibility, fleet: intelFleetToggle.checked };
    applyIntelVisibility();
  });
  const intelMarketToggle = document.getElementById('om-intel-market-toggle') as HTMLInputElement | null;
  intelMarketToggle?.addEventListener('change', () => {
    intelVisibility = { ...intelVisibility, market: intelMarketToggle.checked };
    applyIntelVisibility();
  });
  const intelIttToggle = document.getElementById('om-intel-itt-toggle') as HTMLInputElement | null;
  intelIttToggle?.addEventListener('change', () => {
    workspace.layers = {
      ...workspace.layers,
      opportunities: intelIttToggle.checked,
      countryBubbles: intelIttToggle.checked
    };
    syncFilterControls();
    applyLayerVisibility();
    workspace.scheduleUrlWrite(true);
  });

  document.getElementById('om-country-list')?.addEventListener('click', (event) => {
    const button = closestButton(event, 'button[data-country-code]');
    const countryCode = button?.dataset.countryCode;
    if (countryCode) openCountry(countryCode);
  });

  document.getElementById('om-country-body')?.addEventListener('click', (event) => {
    const copy = closestButton(event, '[data-om-copy]');
    if (copy) {
      void copyCurrentLink(copy);
      return;
    }
    openRefFromEvent(event);
  });
  document.getElementById('om-opportunity-body')?.addEventListener('click', (event) => {
    const copy = closestButton(event, '[data-om-copy]');
    if (copy) void copyCurrentLink(copy);
  });

  el<HTMLButtonElement>('om-close-country').addEventListener('click', () => closeCountry());
  el<HTMLButtonElement>('om-close-opportunity').addEventListener('click', () => closeOpportunity());

  el<HTMLButtonElement>('om-rail-toggle').addEventListener('click', () => {
    setRail(el<HTMLElement>('om-left-rail').dataset.open !== 'true');
  });
  document.querySelectorAll<HTMLElement>('[data-om-rail-close]').forEach((button) => {
    button.addEventListener('click', () => setRail(false));
  });

  el<HTMLButtonElement>('om-reset-view').addEventListener('click', () => {
    mapRuntime.moveCamera([DEFAULT_VIEW.center[0], DEFAULT_VIEW.center[1]], DEFAULT_VIEW.zoom);
    workspace.scheduleUrlWrite();
  });

  const fullscreenButton = document.getElementById('om-fullscreen');
  if (fullscreenButton) {
    fullscreenButton.addEventListener('click', () => {
      const shell = el<HTMLElement>('opportunity-map');
      if (document.fullscreenElement) {
        void document.exitFullscreen?.();
        return;
      }
      const request = shell.requestFullscreen?.bind(shell);
      if (request) void request().catch(() => undefined);
    });
  }
  document.addEventListener('fullscreenchange', () => {
    fullscreenButton?.setAttribute('aria-pressed', String(document.fullscreenElement != null));
    mapRuntime.resize();
  });

  // Keep the mobile sheet's inert/aria state correct when the viewport crosses
  // the desktop breakpoint without a reload.
  window.addEventListener('resize', () => {
    const rail = document.getElementById('om-left-rail');
    if (rail) {
      const mobile = isMobileViewport();
      const open = rail.dataset.open === 'true';
      const hidden = mobile && !open;
      rail.inert = hidden;
      rail.setAttribute('aria-hidden', String(hidden));
    }
    mapRuntime.resize();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (workspace.reporting) {
      exitReport();
      event.preventDefault();
      return;
    }
    if (isPanelOpen('om-opportunity-panel')) {
      closeOpportunity();
      event.preventDefault();
      return;
    }
    if (isPanelOpen('om-country-panel')) {
      closeCountry();
      event.preventDefault();
      return;
    }
    if (el<HTMLElement>('om-left-rail').dataset.open === 'true') {
      setRail(false);
    }
  });
}

async function copyCurrentLink(button: HTMLButtonElement): Promise<void> {
  const text = window.location.href;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try {
      document.execCommand('copy');
    } catch {
      // Clipboard access is best-effort.
    }
    area.remove();
  }
  button.textContent = ui.copied;
  window.setTimeout(() => {
    button.textContent = ui.copyLink;
  }, 1600);
}

function populateCountrySelect(): void {
  if (!dataset) return;
  const regions = new Set(dataset.countries.map(c => c.region?.trim() || UNKNOWN_REGION));
  const region = el<HTMLSelectElement>('om-filter-region');
  region.replaceChildren(new Option('全球', ''), ...[...regions].sort((a,b) => a.localeCompare(b, 'zh-CN')).map(r => new Option(r, r)));
  if (workspace.filters.region && !regions.has(workspace.filters.region)) workspace.filters.region = undefined;
  const select = el<HTMLSelectElement>('om-filter-country');
  const previous = select.value;
  const countries = [...dataset.countries].sort((a, b) => a.nameZh.localeCompare(b.nameZh, 'zh-CN'));
  select.innerHTML = [
    `<option value="">${escapeHtml(ui.allCountries)}</option>`,
    ...countries.map(
      (country) =>
        `<option value="${escapeHtml(country.countryCode)}">${escapeHtml(country.nameZh)} · ${escapeHtml(country.nameEn)}</option>`
    )
  ].join('');
  if ([...select.options].some((option) => option.value === previous)) select.value = previous;
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

function indexLoadedDataset(): void {
  if (!dataset) return;
  countryByCode = new Map(dataset.countries.map(country => [country.countryCode, country] as const));
  detailByRef = new Map(dataset.opportunities.map(opportunity => [opportunity.publicRef, opportunity] as const));
  searchLookup = {
    regionByCode: new Map(dataset.countries.map(c => [c.countryCode, c.region])),
    clientNameByRef: new Map(dataset.opportunities.map(opportunity => [opportunity.publicRef, opportunity.clientName ?? ''] as const)),
    countryNameByCode: new Map(dataset.countries.map(country => [country.countryCode, `${country.nameZh} ${country.nameEn}`] as const))
  };
  countryFeatures = buildBaseCountryFeatures(dataset);
}

function clearBusinessLayers(): void {
  session.invalidateOverlays();
  const map = mapRuntime.instance;
  if (map) for (const layer of businessCatalog) {
    for (const id of businessLayerIds(layer.layerId)) if (map.getLayer(id)) map.removeLayer(id);
    const source = businessSourceId(layer.layerId);
    if (map.getSource(source)) map.removeSource(source);
  }
  businessCatalog = [];
  businessFeatures.clear(); businessEnabled.clear();
  el<HTMLElement>('om-business-layers').replaceChildren();
  const info = el<HTMLElement>('om-business-feature-info'); info.hidden = true; info.textContent = '';
}

function installBusinessLayers(): void {
  const map = mapRuntime.instance;
  if (!map || !mapRuntime.styleReady) return;
  for (const layer of businessCatalog) {
    const features = businessFeatures.get(layer.layerId);
    if (!features) continue;
    const source = businessSourceId(layer.layerId);
    if (!map.getSource(source)) map.addSource(source, { type: 'geojson', data: businessFeatureCollection(features, layer) });
    for (const specification of businessMapLayers(layer)) {
      if (!map.getLayer(specification.id)) map.addLayer(specification);
      map.setLayoutProperty(specification.id, 'visibility', !workspace.reporting && businessEnabled.get(layer.layerId) ? 'visible' : 'none');
    }
  }
}

async function loadProductionIntelLayers(
  layerRepository: ReturnType<typeof createBusinessLayerRepository>,
  catalog: BusinessLayer[],
  generation: number
): Promise<void> {
  const intelLayers = catalog.filter((layer) => isIntelProductionLayerId(layer.layerId));
  if (!intelLayers.length) {
    if (intelBundle) clearIntelLayers();
    return;
  }
  try {
    const byLayer: Record<string, BusinessFeature[]> = {};
    for (const layer of intelLayers) {
      byLayer[layer.layerId] = await layerRepository.listFeatures(layer.layerId);
      if (!session.isOverlayCurrent(generation)) return;
    }
    if (!session.isOverlayCurrent(generation)) return;
    const bundle = buildIntelBundleFromLayerFeatures(byLayer);
    if (!bundle) {
      clearIntelLayers();
      return;
    }
    intelBundle = bundle;
    updateIntelUi();
    if (mapRuntime.styleReady) installIntelLayers();
  } catch (error) {
    if (!session.isOverlayCurrent(generation)) return;
    console.warn('[opportunity-map] production intel layers unavailable', error);
  }
}

async function refreshBusinessLayers(): Promise<void> {
  if (!liveMode) return;
  const generation = session.beginOverlayGeneration();
  const layerRepository = createBusinessLayerRepository({
    ...opportunityMapSupabase,
    accessToken: session.activeAccessToken,
    fetcher: session.createFetcher()
  });
  const container = el<HTMLElement>('om-business-layers');
  try {
    const catalog = await layerRepository.listLayers();
    if (!session.isOverlayCurrent(generation)) return;
    const businessLayers = catalog.filter((layer) => !isIntelProductionLayerId(layer.layerId));
    const intelLayers = catalog.filter((layer) => isIntelProductionLayerId(layer.layerId));
    businessCatalog = businessLayers;
    container.replaceChildren();
    container.hidden = false;
    void loadProductionIntelLayers(layerRepository, catalog, generation);
    if (!businessLayers.length) {
      if (intelLayers.length) container.hidden = true;
      else container.textContent = '当前账号暂无可用业务图层。';
      return;
    }
    const title = document.createElement('p'); title.className = 'om-label'; title.textContent = '业务图层'; container.appendChild(title);
    for (const layer of businessLayers) {
      businessEnabled.set(layer.layerId, Boolean(layer.defaultVisible));
      const label = document.createElement('label'); label.className = 'flex cursor-pointer items-start gap-2 rounded-lg border border-white/10 px-3 py-2 text-xs text-slate-200';
      const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.checked = Boolean(layer.defaultVisible); checkbox.dataset.businessLayer = layer.layerId;
      const copy = document.createElement('span'); copy.textContent = `${layer.titleZh || layer.titleEn || layer.layerId} · ${layer.visibility === 'internal' ? '内部' : '公开'}`;
      label.append(checkbox, copy); container.appendChild(label);
      const load = async () => {
        if (!businessEnabled.get(layer.layerId)) { installBusinessLayers(); return; }
        try {
          if (!businessFeatures.has(layer.layerId)) {
            const features = await layerRepository.listFeatures(layer.layerId);
            if (!session.isOverlayCurrent(generation)) return;
            businessFeatures.set(layer.layerId, features);
          }
          if (session.isOverlayCurrent(generation)) installBusinessLayers();
        } catch {
          if (!session.isOverlayCurrent(generation)) return;
          checkbox.checked = false; businessEnabled.set(layer.layerId, false);
          copy.textContent = `${layer.titleZh || layer.layerId} · 读取失败，重新勾选可重试`; installBusinessLayers();
        }
      };
      checkbox.addEventListener('change', () => { businessEnabled.set(layer.layerId, checkbox.checked); void load(); });
      if (checkbox.checked) void load();
    }
  } catch {
    if (session.isOverlayCurrent(generation)) container.textContent = '业务图层读取失败，请刷新重试。';
  }
}

function clearLiveData(): void {
  session.clearSession();
}

function registerSessionCleanup(): void {
  if (sessionCleanupRegistered) return;
  sessionCleanupRegistered = true;
  session.registerCleanup(() => {
    exitReport();
    closeCountry({ silent: true, restoreFocus: false });
    closeOpportunity({ silent: true, restoreFocus: false });
    for (const id of ['om-country-title', 'om-country-body', 'om-opportunity-title', 'om-opportunity-body']) el<HTMLElement>(id).replaceChildren();
    bdPanel?.setOpen(false);
    clearBusinessLayers();
    clearIntelLayers();
    hideTooltip();
    repository = null;
    dataset = { countries: [], opportunities: [], organizations: [], presence: [], intel: [], sources: [] };
    allRecords = []; filtered = [];
    indexLoadedDataset(); populateCountrySelect(); applyFilters(false);
  });
}

async function refreshLiveSession(force = false): Promise<void> {
  if (!liveMode) return;
  const userId = getOceanHubAccountState().user?.id ?? null;
  const token = await session.resolveAccessToken(userId);
  // Do not apply a token restored for an account that has already changed.
  if ((getOceanHubAccountState().user?.id ?? null) !== userId) return;
  if (!force && token === session.activeAccessToken && userId === session.activeUserId) return;
  clearLiveData();
  session.activeAccessToken = token; session.activeUserId = userId;
  const generation = session.liveGeneration;
  el<HTMLElement>('om-data-badge').textContent = 'Supabase · 正在更新权限';
  try {
    const nextRepository = createSupabaseRepository({
      ...opportunityMapSupabase,
      accessToken: token,
      fetcher: session.createFetcher()
    });
    const countries = await nextRepository.listCountries();
    const countryCodes = new Set(countries.map(country => country.countryCode.toUpperCase()));
    const records = await nextRepository.listMapIndex();
    if (!session.isLiveCurrent(generation)) return;
    repository = nextRepository;
    dataset = { countries, opportunities: [], organizations: [], presence: [], intel: [], sources: [] };
    allRecords = records.filter(record => countryCodes.has(record.countryCode.toUpperCase()));
    indexLoadedDataset(); populateCountrySelect(); applyFilters(false);
    el<HTMLElement>('om-data-badge').textContent = allRecords.length
      ? (token ? 'Supabase · 已授权数据' : 'Supabase · 公开数据')
      : (token ? 'Supabase · 暂无可见商机' : 'Supabase · 暂无公开商机');
    void refreshBusinessLayers();
  } catch {
    if (!session.isLiveCurrent(generation)) return;
    el<HTMLElement>('om-data-badge').textContent = 'Supabase · 读取失败';
    setMapStatus('权限已更新，资料读取失败，请刷新重试。');
  }
}

async function restoreSelection(view: Partial<MapViewState>): Promise<void> {
  // Sequential so the country open cannot close the opportunity restored next.
  if (view.selectedCountry) await openCountry(view.selectedCountry, { silent: true });
  if (view.selectedOpportunity) await openOpportunity(view.selectedOpportunity, { silent: true });
}

function installQaHook(): void {
  window.__opportunityMap = {
    getStats: () => stats,
    getFilteredCount: () => filtered.length,
    selectCountry: (countryCode: string) => openCountry(countryCode),
    selectOpportunity: (publicRef: string) => openOpportunity(publicRef),
    getMap: () => mapRuntime.instance
  };
}

function parseLocalBundle(raw: unknown): MapDataset {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Local bundle must be a MapDataset object');
  }
  const bundle = raw as Record<string, unknown>;
  for (const key of ['countries', 'opportunities', 'organizations', 'presence', 'intel', 'sources'] as const) {
    if (!Array.isArray(bundle[key])) throw new Error(`Local bundle is missing ${key}`);
  }
  return bundle as unknown as MapDataset;
}

async function fetchLocalBundle(rawUrl: string): Promise<MapDataset> {
  const url = new URL(rawUrl, window.location.href);
  const loopback = url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '::1';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error('Local bundle must use HTTPS or a loopback HTTP origin');
  }
  const response = await fetch(url.toString(), {
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`Local bundle unavailable (${response.status})`);
  return parseLocalBundle(await response.json());
}

async function boot(shell: HTMLElement): Promise<void> {
  const view = safeReadViewState();
  workspace.applyView(view);

  dataMode = resolveDataMode();
  liveMode = dataMode === 'supabase';
  previewMode = dataMode === 'local';
  renderDataMode(shell);

  if (liveMode) {
    if (!view.filters && getOceanHubAccountState().user && !view.selectedOpportunity) workspace.filters.pipeline = 'active';
    const generation = session.beginLiveGeneration();
    const bootUserId = getOceanHubAccountState().user?.id ?? null;
    session.activeUserId = bootUserId;
    session.activeAccessToken = await session.resolveAccessToken(bootUserId);
    if (!session.isLiveCurrent(generation) || (getOceanHubAccountState().user?.id ?? null) !== bootUserId) return boot(shell);
    const bootRepository = createSupabaseRepository({
      ...opportunityMapSupabase,
      accessToken: session.activeAccessToken,
      fetcher: session.createFetcher()
    });
    // First paint reads only the lightweight index + country profiles. Every
    // detail/dossier read is deferred until a panel opens.
    let countries: CountryProfile[];
    let records: MapIndexRecord[];
    try {
      countries = await bootRepository.listCountries();
      records = await bootRepository.listMapIndex();
      if (!session.isLiveCurrent(generation) || (getOceanHubAccountState().user?.id ?? null) !== bootUserId) return boot(shell);
    } catch (error) {
      if (!session.isLiveCurrent(generation) || (getOceanHubAccountState().user?.id ?? null) !== bootUserId) return boot(shell);
      throw error;
    }
    const countryCodes = new Set(countries.map((country) => country.countryCode.toUpperCase()));
    allRecords = records.filter((record) =>
      countryCodes.has(record.countryCode.toUpperCase())
    );
    repository = bootRepository;
    // Minimal envelope so aggregation and layers can treat both modes alike.
    dataset = { countries, opportunities: [], organizations: [], presence: [], intel: [], sources: [] };
  } else if (previewMode) {
    const bundleUrl = new URLSearchParams(window.location.search).get('bundle')
      ?? 'http://127.0.0.1:8787/opportunity-bundle.json';
    const localBundle = await fetchLocalBundle(bundleUrl);
    repository = createStaticRepository(localBundle, { includePending: true });
    dataset = await repository.loadDataset();
    allRecords = await repository.listMapIndex();
  } else {
    repository = createStaticRepository(seedDataset);
    dataset = await repository.loadDataset();
    allRecords = await repository.listMapIndex();
  }

  if (liveMode) {
    el<HTMLElement>('om-data-badge').textContent = allRecords.length
      ? (session.activeAccessToken ? 'Supabase · 已授权数据' : 'Supabase · 公开数据')
      : (session.activeAccessToken ? 'Supabase · 暂无可见商机' : 'Supabase · 暂无公开商机');
  } else if (previewMode) {
    el<HTMLElement>('om-data-badge').textContent = allRecords.length
      ? `内部预览 · ${allRecords.length} 条`
      : '内部预览 · 暂无机会';
  }
  indexLoadedDataset();
  await loadIntelBundleForMode();
  mapRuntime.theme = resolveTheme();

  populateCountrySelect();
  bindControls();
  workspace.bindHistory({
    exitReport,
    applyFilters,
    openCountry,
    closeCountry,
    openOpportunity,
    closeOpportunity
  });
  if (isMobileViewport()) {
    setRail(false);
    const legend = document.getElementById('om-legend') as HTMLDetailsElement | null;
    if (legend) legend.open = false;
  }
  applyFilters(false);

  const center: [number, number] = [
    view.center?.[0] ?? DEFAULT_VIEW.center[0],
    view.center?.[1] ?? DEFAULT_VIEW.center[1]
  ];
  createMap(shell, center, view.zoom ?? fittedWorldZoom(shell));

  // Await deep-link panels before exposing the QA hook so readiness means the
  // selected dossier/detail has actually rendered.
  await restoreSelection(view);
  if (liveMode && (getOceanHubAccountState().user?.id ?? null) !== session.activeUserId) {
    clearLiveData();
    await refreshLiveSession(true);
  }
  installQaHook();
  workspace.initializing = false;
  el<HTMLElement>('om-account').addEventListener('click', openOceanHubAccount);
  if (liveMode) {
    // Overlay metadata and content are deferred until the first index draw.
    void refreshBusinessLayers();
    void refreshLiveSession(!repository);
  }
}

/**
 * Entry point called by the Astro component. Safe to call once per page.
 */
export async function initOpportunityMap(): Promise<void> {
  if (document.readyState === 'loading') {
    await new Promise<void>((resolve) => {
      document.addEventListener('DOMContentLoaded', () => resolve(), { once: true });
    });
  }

  const shell = document.getElementById('opportunity-map');
  if (!shell) {
    console.error('[opportunity-map] shell #opportunity-map not found');
    return;
  }
  if (shell.dataset.omInitialized === 'true') return;
  shell.dataset.omInitialized = 'true';
  registerSessionCleanup();
  session.bindAccount({
    isLiveMode: () => liveMode,
    isInitializing: () => workspace.initializing,
    onNonLiveAccountState: (state) => {
      const url = new URL(location.href);
      if (state.user && !url.searchParams.has('data') && dataMode === 'static') {
        url.searchParams.set('data', 'supabase');
        location.replace(url);
      }
    },
    clearSessionData: clearLiveData,
    refreshLiveSession
  });

  try {
    await boot(shell);
  } catch (error) {
    console.error('[opportunity-map] initialization failed', error);
    shell.dataset.ready = 'true';
    setMapStatus(ui.loadError);
    if (liveMode) {
      shell.dataset.source = 'error';
      el<HTMLElement>('om-data-badge').textContent = 'Supabase · 读取失败';
      el<HTMLElement>('om-data-notice').textContent = '实时数据读取失败，请刷新重试，或切换到样例地图。';
      el<HTMLElement>('om-data-notice').classList.add('om-data-notice-error');
    } else if (previewMode) {
      shell.dataset.source = 'error';
      el<HTMLElement>('om-data-badge').textContent = '内部预览 · 读取失败';
      el<HTMLElement>('om-data-notice').textContent = '本地 bundle 读取失败：请确认本地 bundle 服务已启动，且 URL 为 http://127.0.0.1:8787/opportunity-bundle.json。';
      el<HTMLElement>('om-data-notice').classList.add('om-data-notice-error');
    }
    mapRuntime.destroy();
  }
}
