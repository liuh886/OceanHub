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
import {
  AttributionControl,
  Map as MapLibreMap,
  NavigationControl,
  ScaleControl,
  setWorkerUrl,
  type GeoJSONSource,
  type MapGeoJSONFeature
} from 'maplibre-gl';
// Vite emits the self-contained MapLibre worker as a standalone asset. Without
// this explicit URL, pre-bundled dependencies resolve the worker next to the
// optimized dep file and fail to load it.
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { seedDataset } from '../../data/opportunity-map/seed';
import {
  aggregateCountries,
  computeStats,
  getCountryDossier,
  getOpportunityDetail
} from './aggregate';
import { countActiveFilters, defaultFilters, filterRecords, type FilterLookup } from './filters';
import { createStaticRepository } from './staticRepository';
import { createSupabaseRepository } from './supabaseRepository';
import { opportunityMapSupabase } from './supabaseConfig';
import { DEFAULT_VIEW, readViewState, writeViewState } from './urlState';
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
import { ui } from './i18n';
import { createFamilyIconImages } from './icons';
import {
  getBasemapStyle,
  getFallbackStyle,
  MAP_ATTRIBUTION,
  observeThemeChange,
  resolveTheme,
  type MapTheme
} from './mapStyle';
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
  FilterState,
  LayerState,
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
  getMap: () => MapLibreMap | null;
}

declare global {
  interface Window {
    __opportunityMap?: MapQaHook;
  }
}

const SIZE_TIERS: SizeTier[] = ['S', 'M', 'L', 'XL'];
const CONFIDENCE_VALUES: LocationConfidence[] = ['exact', 'approx', 'country'];
const DEGRADED_STATUS = '底图不可用 · 数据可用';
const DEFAULT_LAYERS: LayerState = {
  countryFill: 'stage',
  opportunities: true,
  countryBubbles: true
};

let liveMode = false;
function dataModeLabel(): string {
  return liveMode ? ui.dataModeSupabase : ui.dataModeSeed;
}
function isLiveMode(): boolean {
  const value = new URLSearchParams(window.location.search).get('data');
  if (value === 'supabase') return true;
  if (value === 'static') return false;
  return import.meta.env.PUBLIC_OM_DATA_SOURCE === 'supabase';
}
function renderDataMode(shell: HTMLElement): void {
  shell.dataset.source = liveMode ? 'supabase' : 'static';
  const notice = el<HTMLElement>('om-data-notice');
  const badge = el<HTMLElement>('om-data-badge');
  const header = el<HTMLElement>('om-source-header');
  const link = el<HTMLAnchorElement>('om-source-switch');
  notice.textContent = liveMode ? '仅展示公开且通过审核的非样例数据。无记录不代表没有市场机会。' : ui.sampleNotice;
  header.textContent = liveMode ? '实时数据' : ui.prototypeBadge;
  badge.textContent = liveMode ? 'Supabase · 加载中' : '样例数据，非真实招标';
  link.href = liveMode ? '?data=static' : '?data=supabase';
  link.textContent = liveMode ? '样例地图' : '实时数据';
}

let dataset: MapDataset | null = null;
let allRecords: MapIndexRecord[] = [];
let filtered: MapIndexRecord[] = [];
let stats: MapStats = {
  opportunityCount: 0,
  countryCount: 0,
  knownValueUsd: 0,
  closingSoonCount: 0
};
let filters: FilterState = cloneFilters(defaultFilters);
let layers: LayerState = { ...DEFAULT_LAYERS };
let countryFeatures: CountryFeature[] = [];
let countryAggregates = new Map<string, CountryAggregate>();
let countryByCode = new Map<string, CountryProfile>();
let detailByRef = new Map<string, OpportunityDetail>();
let searchLookup: FilterLookup = {};

let map: MapLibreMap | null = null;
let currentTheme: MapTheme = 'dark';
let selectedCountry: string | null = null;
let selectedOpportunity: string | null = null;
let hoveredCountryId: string | number | null = null;

let initializing = true;
let restoring = false;
let styleReady = false;
let fallbackApplied = false;
let controlsBound = false;
let historyBound = false;
let urlTimer: number | undefined;
let searchTimer: number | undefined;
let pendingPush = false;
let disconnectTheme: (() => void) | null = null;
const LIST_PAGE_SIZE = 120;
let listLimit = LIST_PAGE_SIZE;

let countryReturnFocus: HTMLElement | null = null;
let opportunityReturnFocus: HTMLElement | null = null;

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

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function isMobileViewport(): boolean {
  return window.matchMedia('(max-width: 768px)').matches;
}

function toggleIn<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

function cloneFilters(source: FilterState): FilterState {
  return {
    categories: [...source.categories],
    lifecycles: [...source.lifecycles],
    sizes: [...source.sizes],
    confidence: [...source.confidence],
    countries: [...source.countries],
    query: source.query
  };
}

function normalizeFilters(input?: Partial<FilterState> | null): FilterState {
  if (!input) return cloneFilters(defaultFilters);
  return {
    categories: Array.isArray(input.categories) ? [...input.categories] : [...defaultFilters.categories],
    lifecycles: Array.isArray(input.lifecycles) ? [...input.lifecycles] : [...defaultFilters.lifecycles],
    sizes: Array.isArray(input.sizes) ? [...input.sizes] : [...defaultFilters.sizes],
    confidence: Array.isArray(input.confidence) ? [...input.confidence] : [...defaultFilters.confidence],
    countries: Array.isArray(input.countries) ? [...input.countries] : [...defaultFilters.countries],
    query: typeof input.query === 'string' ? input.query : defaultFilters.query
  };
}

function normalizeLayers(input?: Partial<LayerState> | null): LayerState {
  if (!input) return { ...DEFAULT_LAYERS };
  const countryFill: LayerState['countryFill'] =
    input.countryFill === 'density' || input.countryFill === 'off' ? input.countryFill : 'stage';
  return {
    countryFill,
    opportunities: input.opportunities !== false,
    countryBubbles: input.countryBubbles !== false
  };
}

function safeReadViewState(): Partial<MapViewState> {
  try {
    return readViewState(window.location.search);
  } catch (error) {
    console.warn('[opportunity-map] could not parse view state', error);
    return {};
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
  if (map) map.getCanvas().style.cursor = value;
}

// ---------------------------------------------------------------------------
// URL state
// ---------------------------------------------------------------------------

function currentViewState(): MapViewState {
  const center: [number, number] = map
    ? [map.getCenter().lng, map.getCenter().lat]
    : [DEFAULT_VIEW.center[0], DEFAULT_VIEW.center[1]];
  return {
    center,
    zoom: map ? map.getZoom() : DEFAULT_VIEW.zoom,
    selectedCountry,
    selectedOpportunity,
    filters: cloneFilters(filters),
    layers: { ...layers }
  };
}

function writeUrlNow(push = false): void {
  if (restoring || initializing) return;
  try {
    const params = new URLSearchParams(writeViewState(currentViewState()));
    // Preserve explicit data-mode deep links as filters and camera change.
    const mode = new URLSearchParams(window.location.search).get('data');
    if (mode === 'static' || mode === 'supabase') params.set('data', mode);
    const query = params.toString();
    const search = query ? `?${query}` : '';
    const url = `${window.location.pathname}${search}${window.location.hash}`;
    if (push) {
      history.pushState(null, '', url);
    } else {
      history.replaceState(null, '', url);
    }
  } catch (error) {
    console.warn('[opportunity-map] could not update the URL', error);
  }
}

function scheduleUrlWrite(push = false): void {
  if (restoring || initializing) return;
  if (push) pendingPush = true;
  window.clearTimeout(urlTimer);
  urlTimer = window.setTimeout(() => {
    const shouldPush = pendingPush;
    pendingPush = false;
    writeUrlNow(shouldPush);
  }, 180);
}

function bindHistory(): void {
  if (historyBound) return;
  historyBound = true;
  window.addEventListener('popstate', () => {
    const view = safeReadViewState();
    restoring = true;
    try {
      filters = normalizeFilters(view.filters);
      layers = normalizeLayers(view.layers);
      if (map) {
        const center: [number, number] = view.center ?? [map.getCenter().lng, map.getCenter().lat];
        map.jumpTo({ center, zoom: view.zoom ?? map.getZoom() });
      }
      applyFilters(false);
      if (view.selectedCountry) openCountry(view.selectedCountry, { silent: true });
      else closeCountry({ silent: true, restoreFocus: false });
      if (view.selectedOpportunity) openOpportunity(view.selectedOpportunity, { silent: true });
      else closeOpportunity({ silent: true, restoreFocus: false });
    } finally {
      restoring = false;
    }
  });
}

// ---------------------------------------------------------------------------
// Filtering + rendering
// ---------------------------------------------------------------------------

function applyFilters(writeUrl = true): void {
  if (!dataset) return;
  filtered = filterRecords(allRecords, filters, new Date(), searchLookup);
  stats = computeStats(filtered);
  countryAggregates = aggregateCountries(dataset, filtered);
  listLimit = LIST_PAGE_SIZE;

  renderStats();
  renderFeed();
  renderList();
  renderCountryList();
  refreshCountryDossier();
  syncFilterControls();

  if (map) updateMapData(map, countryAggregates);
  if (writeUrl) scheduleUrlWrite(true);
}

function renderStats(): void {
  el<HTMLElement>('om-stat-opportunities').textContent = stats.opportunityCount.toLocaleString('zh-CN');
  el<HTMLElement>('om-stat-countries').textContent = stats.countryCount.toLocaleString('zh-CN');
  el<HTMLElement>('om-stat-value').textContent = formatUsd(stats.knownValueUsd);
  el<HTMLElement>('om-stat-closing').textContent = stats.closingSoonCount.toLocaleString('zh-CN');
}

function statusMarkup(record: MapIndexRecord): string {
  const color = LIFECYCLE_COLORS[record.displayStatus] ?? LIFECYCLE_COLORS.identified;
  return `<span class="om-status" style="color:${color}">${escapeHtml(LIFECYCLE_LABELS_ZH[record.displayStatus])}</span>`;
}

/**
 * One opportunity card, used by feed/list. Always carries source, location
 * confidence and sample status so the map never hides data provenance.
 */
function recordCardMarkup(record: MapIndexRecord): string {
  const detail = detailByRef.get(record.publicRef);
  const source = detail?.sourceName ?? ui.internalLead;
  const size = record.sizeTier ? SIZE_TIER_LABELS[record.sizeTier] : ui.valueUndisclosed;
  const sample = detail?.isSample ?? true;

  return `<button type="button" data-public-ref="${escapeHtml(record.publicRef)}" class="om-card">
    <span class="om-card-top">
      <span class="om-card-title">${escapeHtml(record.title)}</span>
      ${statusMarkup(record)}
    </span>
    <span class="om-card-meta">${escapeHtml(countryName(record.countryCode))} · ${escapeHtml(CATEGORY_LABELS_ZH[record.businessCategory])} · ${escapeHtml(size)}</span>
    <span class="om-card-meta">${ui.deadline} ${escapeHtml(formatDeadline(record.deadlineAt))} · ${formatUsd(record.valueUsdEst)}</span>
    <span class="om-card-provenance">${ui.source}：${escapeHtml(source)} · ${ui.confidence}：${escapeHtml(confidenceLabel(record.locationConfidence))}${sample ? ` · <span class="om-sample">${ui.sample}</span>` : ''}</span>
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
      const selected = selectedCountry === aggregate.countryCode ? ' data-selected="true"' : '';
      return `<button type="button" data-country-code="${escapeHtml(aggregate.countryCode)}"${selected} class="om-card">
        <span class="om-card-top">
          <span class="om-card-title">${escapeHtml(profile?.nameZh ?? aggregate.countryCode)}</span>
          <span class="om-country-count">${aggregate.opportunityCount}</span>
        </span>
        <span class="om-card-meta">${escapeHtml(profile?.nameEn ?? '')}${profile?.region ? ` · ${escapeHtml(profile.region)}` : ''}</span>
        <span class="om-card-meta"><span style="color:${stageColor}">${escapeHtml(stageLabel)}</span> · ${formatUsd(aggregate.knownValueUsd)}</span>
        <span class="om-card-provenance">${ui.source}：${dataModeLabel()} · ${ui.confidence}：聚合${liveMode ? '' : ` · <span class="om-sample">${ui.sample}</span>`}</span>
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
      setPressed(button, Boolean(value && filters.categories.includes(value)));
    });
  document
    .querySelectorAll<HTMLButtonElement>('#om-filter-lifecycles button[data-value]')
    .forEach((button) => {
      const value = button.dataset.value as DisplayStatus | undefined;
      setPressed(button, Boolean(value && filters.lifecycles.includes(value)));
    });
  document
    .querySelectorAll<HTMLButtonElement>('#om-filter-sizes button[data-value]')
    .forEach((button) => {
      const value = button.dataset.value as SizeTier | undefined;
      setPressed(button, Boolean(value && filters.sizes.includes(value)));
    });
  document
    .querySelectorAll<HTMLButtonElement>('#om-filter-confidence button[data-value]')
    .forEach((button) => {
      const value = button.dataset.value as LocationConfidence | undefined;
      setPressed(button, Boolean(value && filters.confidence.includes(value)));
    });

  const countrySelect = el<HTMLSelectElement>('om-filter-country');
  const countryValue = filters.countries[0] ?? '';
  if (countrySelect.value !== countryValue) countrySelect.value = countryValue;

  const search = el<HTMLInputElement>('om-search');
  if (document.activeElement !== search && search.value !== filters.query) search.value = filters.query;

  const clear = el<HTMLButtonElement>('om-clear-filters');
  clear.disabled = countActiveFilters(filters) === 0;

  el<HTMLSelectElement>('om-layer-fill').value = layers.countryFill;
  el<HTMLInputElement>('om-layer-opportunities').checked = layers.opportunities;
  el<HTMLInputElement>('om-layer-bubbles').checked = layers.countryBubbles;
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
  const label = escapeHtml(name ?? ui.internalLead);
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
    <p class="om-provenance">${ui.source}：${sourceMarkup(card.sourceName, card.sourceUrl)} · ${ui.confidence}：${escapeHtml(confidence)}${liveMode ? '' : ` · <span class="om-sample">${ui.sample}</span>`}</p>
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
        ${liveMode ? '' : `<span class="om-sample">${ui.sample}</span>`}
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
  const source = detail.sourceName ?? ui.internalLead;

  return `<div class="om-detail">
    <div class="om-dossier-badges">
      <span class="om-chip-inline" style="color:${statusColor}">${escapeHtml(LIFECYCLE_LABELS_ZH[derivedStatus])}</span>
      <span class="om-chip-inline">${escapeHtml(VISIBILITY_LABELS_ZH[detail.visibility])}</span>
      ${detail.isSample ? `<span class="om-sample">${ui.sample}</span>` : ''}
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

function refreshCountryDossier(): void {
  if (!dataset || !selectedCountry) return;
  const panel = document.getElementById('om-country-panel');
  if (!panel || panel.dataset.open !== 'true') return;
  const dossier = getCountryDossier(dataset, selectedCountry, filtered);
  if (!dossier) return;
  const title = document.getElementById('om-country-title');
  const body = document.getElementById('om-country-body');
  if (title) title.textContent = `${dossier.country.nameZh} · ${dossier.country.nameEn}`;
  if (body) body.innerHTML = renderCountryDossier(dossier);
}

function openCountry(countryCode: string, options: { silent?: boolean } = {}): void {
  if (!dataset) return;
  const dossier = getCountryDossier(dataset, countryCode, filtered);
  if (!dossier) return;

  selectedCountry = countryCode;
  if (selectedOpportunity) closeOpportunity({ silent: true, restoreFocus: false });
  hideTooltip();

  const panel = el<HTMLElement>('om-country-panel');
  const title = el<HTMLElement>('om-country-title');
  const body = el<HTMLElement>('om-country-body');
  const wasOpen = panel.dataset.open === 'true';

  title.textContent = `${dossier.country.nameZh} · ${dossier.country.nameEn}`;
  body.innerHTML = renderCountryDossier(dossier);
  panel.inert = false;
  panel.dataset.open = 'true';
  panel.setAttribute('aria-hidden', 'false');

  if (!options.silent && !wasOpen && document.activeElement instanceof HTMLElement) {
    countryReturnFocus = document.activeElement;
  }

  applySelectionFilters();
  syncFilterControls();
  renderCountryList();
  if (!options.silent) {
    if (isMobileViewport()) setRail(false);
    title.focus({ preventScroll: true });
    flyToCountry(countryCode);
    scheduleUrlWrite(true);
  }
}

function closeCountry(options: { silent?: boolean; restoreFocus?: boolean } = {}): void {
  const panel = el<HTMLElement>('om-country-panel');
  const wasOpen = panel.dataset.open === 'true';
  selectedCountry = null;
  panel.dataset.open = 'false';
  applySelectionFilters();
  renderCountryList();
  if (!options.silent && wasOpen && options.restoreFocus !== false && countryReturnFocus?.isConnected) {
    restoreFocusTo(countryReturnFocus);
  }
  panel.setAttribute('aria-hidden', 'true');
  panel.inert = true;
  if (!options.silent) scheduleUrlWrite(true);
  countryReturnFocus = null;
}

function openOpportunity(publicRef: string, options: { silent?: boolean } = {}): void {
  if (!dataset) return;
  const detail = getOpportunityDetail(dataset, publicRef);
  if (!detail) return;
  if (detail.reviewStatus !== 'auto' && detail.reviewStatus !== 'reviewed') return;

  selectedOpportunity = publicRef;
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

  applySelectionFilters();
  if (!options.silent) {
    if (isMobileViewport()) setRail(false);
    title.focus({ preventScroll: true });
    flyToOpportunity(detail);
    scheduleUrlWrite(true);
  }
}

function closeOpportunity(options: { silent?: boolean; restoreFocus?: boolean } = {}): void {
  const panel = el<HTMLElement>('om-opportunity-panel');
  const wasOpen = panel.dataset.open === 'true';
  selectedOpportunity = null;
  panel.dataset.open = 'false';
  applySelectionFilters();
  if (!options.silent && wasOpen && options.restoreFocus !== false && opportunityReturnFocus?.isConnected) {
    restoreFocusTo(opportunityReturnFocus);
  }
  panel.setAttribute('aria-hidden', 'true');
  panel.inert = true;
  if (!options.silent) scheduleUrlWrite(true);
  opportunityReturnFocus = null;
}

function closeAllPanels(): void {
  const hadCountry = selectedCountry != null;
  const hadOpportunity = selectedOpportunity != null;
  if (hadOpportunity) closeOpportunity({ silent: true, restoreFocus: false });
  if (hadCountry) closeCountry({ silent: true, restoreFocus: false });
  if (hadCountry || hadOpportunity) scheduleUrlWrite(true);
}

function moveCamera(center: [number, number], zoom: number, animate = true): void {
  if (!map) return;
  if (animate && !prefersReducedMotion()) {
    map.flyTo({ center, zoom, duration: 850 });
  } else {
    map.jumpTo({ center, zoom });
  }
}

function flyToCountry(countryCode: string): void {
  const profile = countryByCode.get(countryCode);
  if (!profile || !map) return;
  const zoom = Math.max(map.getZoom(), 3.2);
  moveCamera([profile.centroidLon, profile.centroidLat], zoom);
}

function flyToOpportunity(detail: OpportunityDetail): void {
  if (!map) return;
  const profile = countryByCode.get(detail.countryCode);
  const center: [number, number] | null =
    detail.lat != null && detail.lon != null
      ? [detail.lon, detail.lat]
      : profile
        ? [profile.centroidLon, profile.centroidLat]
        : null;
  if (!center) return;
  moveCamera(center, Math.max(map.getZoom(), 5));
}

// ---------------------------------------------------------------------------
// Map assembly
// ---------------------------------------------------------------------------

function queryableLayers(instance: MapLibreMap): string[] {
  return [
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

function installIcons(instance: MapLibreMap): void {
  try {
    for (const icon of createFamilyIconImages()) {
      if (!instance.hasImage(icon.id)) {
        instance.addImage(icon.id, icon.image, { sdf: true, pixelRatio: 1 });
      }
    }
  } catch (error) {
    console.warn('[opportunity-map] SDF icons could not be installed', error);
  }
}

function installSourcesAndLayers(instance: MapLibreMap): void {
  if (!instance.getSource(COUNTRY_SOURCE_ID)) {
    instance.addSource(COUNTRY_SOURCE_ID, { type: 'geojson', data: EMPTY_FEATURE_COLLECTION });
  }
  if (!instance.getSource(OPPORTUNITY_SOURCE_ID)) {
    instance.addSource(OPPORTUNITY_SOURCE_ID, {
      type: 'geojson',
      data: EMPTY_FEATURE_COLLECTION,
      cluster: true,
      clusterRadius: 48,
      clusterMaxZoom: 6
    });
  }
  if (!instance.getSource(BUBBLE_SOURCE_ID)) {
    instance.addSource(BUBBLE_SOURCE_ID, { type: 'geojson', data: EMPTY_FEATURE_COLLECTION });
  }

  const allLayers = [
    ...createCountryLayers(currentTheme),
    ...createBubbleLayers(currentTheme),
    ...createOpportunityLayers(currentTheme)
  ];
  for (const layer of allLayers) {
    if (!instance.getLayer(layer.id)) instance.addLayer(layer);
  }
}

function updateMapData(instance: MapLibreMap, aggregates: Map<string, CountryAggregate>): void {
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
  if (!map || !map.getLayer(layerId)) return;
  map.setLayoutProperty(layerId, 'visibility', visible ? 'visible' : 'none');
}

function applyLayerVisibility(): void {
  setLayerVisible(COUNTRY_FILL_STAGE_LAYER, layers.countryFill === 'stage');
  setLayerVisible(COUNTRY_FILL_DENSITY_LAYER, layers.countryFill === 'density');
  for (const layerId of OPPORTUNITY_LAYER_IDS) setLayerVisible(layerId, layers.opportunities);
  for (const layerId of BUBBLE_LAYER_IDS) setLayerVisible(layerId, layers.countryBubbles);
  syncLegendMode();
}

function syncLegendMode(): void {
  document.querySelectorAll<HTMLElement>('[data-om-legend]').forEach((node) => {
    node.hidden = node.dataset.omLegend !== layers.countryFill;
  });
}

function applySelectionFilters(): void {
  if (!map) return;
  if (map.getLayer(COUNTRY_SELECTED_LAYER)) {
    map.setFilter(COUNTRY_SELECTED_LAYER, selectedCountryFilter(selectedCountry));
  }
  if (map.getLayer(OPPORTUNITY_SELECTED_LAYER)) {
    map.setFilter(OPPORTUNITY_SELECTED_LAYER, selectedOpportunityFilter(selectedOpportunity));
  }
}

function onStyleLoad(): void {
  if (!map) return;
  styleReady = true;
  currentTheme = resolveTheme();

  installIcons(map);
  installSourcesAndLayers(map);

  const aggregates = dataset ? aggregateCountries(dataset, filtered) : new Map<string, CountryAggregate>();
  countryAggregates = aggregates;
  updateMapData(map, aggregates);

  const shell = document.getElementById('opportunity-map');
  if (shell && shell.dataset.ready !== 'true') shell.dataset.ready = 'true';
  setMapStatus(fallbackApplied ? DEGRADED_STATUS : `${dataModeLabel()} · ${ui.globeDisabled}`);
}

function applyFallback(): void {
  if (!map || styleReady || fallbackApplied) return;
  fallbackApplied = true;
  setMapStatus(DEGRADED_STATUS);
  map.setStyle(getFallbackStyle(currentTheme));
}

function expandCluster(instance: MapLibreMap, feature: MapGeoJSONFeature): void {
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
    .then((zoom) => moveCamera(coordinates, zoom))
    .catch(() => undefined);
}

function clearCountryHover(): void {
  if (!map || hoveredCountryId == null) return;
  try {
    map.setFeatureState({ source: COUNTRY_SOURCE_ID, id: hoveredCountryId }, { hover: false });
  } catch {
    // The style may have been swapped while the pointer was moving.
  }
  hoveredCountryId = null;
}

function setCountryHover(feature: MapGeoJSONFeature): void {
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
  const detail = detailByRef.get(publicRef);
  const title = detail?.title ?? readPropString(properties, 'title');
  const client = detail?.clientName ?? ui.internalLead;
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
  if (!map) return;
  const layersNow = queryableLayers(map);
  const features = layersNow.length ? map.queryRenderedFeatures([point.x, point.y], { layers: layersNow }) : [];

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

function fittedWorldZoom(shell: HTMLElement): number {
  // The rail overlays the map on desktop, so fit against the visible area.
  const railWidth = isMobileViewport() ? 0 : 320;
  const usableWidth = Math.max(shell.clientWidth - railWidth - 48, 256);
  const fitted = Math.log2(usableWidth / 512);
  return Math.max(0, Math.min(1.4, fitted));
}

function createMap(shell: HTMLElement, center: [number, number], zoom: number): void {
  currentTheme = resolveTheme();
  const container = el<HTMLElement>('om-map');

  try {
    setWorkerUrl(maplibreWorkerUrl);
    map = new MapLibreMap({
      container,
      style: getBasemapStyle(currentTheme),
      center,
      zoom,
      minZoom: 0,
      maxZoom: 16,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      maxPitch: 0,
      maplibreLogo: false,
      attributionControl: false
    });
  } catch (error) {
    console.error('[opportunity-map] map initialization failed', error);
    shell.dataset.ready = 'true';
    setMapStatus(ui.loadError);
    return;
  }

  map.addControl(new NavigationControl({ showCompass: false, showZoom: true, visualizePitch: false }), 'top-right');
  map.addControl(new ScaleControl({ maxWidth: 110, unit: 'metric' }), 'bottom-left');
  map.addControl(
    new AttributionControl({ compact: true, customAttribution: MAP_ATTRIBUTION }),
    'bottom-right'
  );
  map.touchZoomRotate.disableRotation();
  map.dragRotate.disable();
  map.keyboard.enable();
  map.getCanvas().setAttribute('aria-label', ui.mapAria);

  map.on('style.load', onStyleLoad);
  map.on('error', () => {
    if (!styleReady) applyFallback();
  });
  map.on('moveend', () => scheduleUrlWrite());
  map.on('click', (event) => handleMapClick(event.point));
  map.on('mousemove', (event) => handleMapHover(event.point));
  map.getCanvas().addEventListener('mouseleave', () => {
    clearCountryHover();
    hideTooltip();
    setCursor('');
  });

  window.setTimeout(() => {
    if (!styleReady) applyFallback();
  }, 4500);

  // Graceful degradation: never leave the page stuck on the loading badge if
  // WebGL or the style fetch fails in a way MapLibre cannot recover from.
  window.setTimeout(() => {
    if (shell.dataset.ready !== 'true') {
      shell.dataset.ready = 'true';
      setMapStatus(DEGRADED_STATUS);
    }
  }, 8000);

  disconnectTheme = observeThemeChange((theme) => {
    if (!map || theme === currentTheme) return;
    currentTheme = theme;
    styleReady = false;
    // Give the network basemap another chance after a theme change; an
    // offline environment will simply fall back again.
    fallbackApplied = false;
    map.setStyle(getBasemapStyle(theme));
  });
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

function bindControls(): void {
  if (controlsBound) return;
  controlsBound = true;

  const search = el<HTMLInputElement>('om-search');
  search.addEventListener('input', () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
      filters.query = search.value;
      applyFilters();
    }, 160);
  });
  search.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      window.clearTimeout(searchTimer);
      filters.query = search.value;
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
    filters.categories = toggleIn(filters.categories, value as BusinessCategory);
    applyFilters();
  });
  bindChips('om-filter-lifecycles', (value) => {
    if (!(DISPLAY_STATUS_ORDER as readonly string[]).includes(value)) return;
    filters.lifecycles = toggleIn(filters.lifecycles, value as DisplayStatus);
    applyFilters();
  });
  bindChips('om-filter-sizes', (value) => {
    if (!(SIZE_TIERS as readonly string[]).includes(value)) return;
    filters.sizes = toggleIn(filters.sizes, value as SizeTier);
    applyFilters();
  });
  bindChips('om-filter-confidence', (value) => {
    if (!(CONFIDENCE_VALUES as readonly string[]).includes(value)) return;
    filters.confidence = toggleIn(filters.confidence, value as LocationConfidence);
    applyFilters();
  });

  el<HTMLSelectElement>('om-filter-country').addEventListener('change', (event) => {
    const value = (event.target as HTMLSelectElement).value;
    filters.countries = value ? [value] : [];
    applyFilters();
  });

  el<HTMLButtonElement>('om-clear-filters').addEventListener('click', () => {
    filters = cloneFilters(defaultFilters);
    el<HTMLInputElement>('om-search').value = '';
    applyFilters();
  });

  el<HTMLSelectElement>('om-layer-fill').addEventListener('change', (event) => {
    const value = (event.target as HTMLSelectElement).value;
    if (value === 'stage' || value === 'density' || value === 'off') {
      layers.countryFill = value;
      applyLayerVisibility();
      scheduleUrlWrite(true);
    }
  });
  el<HTMLInputElement>('om-layer-opportunities').addEventListener('change', (event) => {
    layers.opportunities = (event.target as HTMLInputElement).checked;
    applyLayerVisibility();
    scheduleUrlWrite(true);
  });
  el<HTMLInputElement>('om-layer-bubbles').addEventListener('change', (event) => {
    layers.countryBubbles = (event.target as HTMLInputElement).checked;
    applyLayerVisibility();
    scheduleUrlWrite(true);
  });

  const openRefFromEvent = (event: Event): void => {
    const button = closestButton(event, 'button[data-public-ref]');
    const publicRef = button?.dataset.publicRef;
    if (publicRef) openOpportunity(publicRef);
  };
  document.getElementById('om-list')?.addEventListener('click', openRefFromEvent);
  document.getElementById('om-feed')?.addEventListener('click', openRefFromEvent);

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
    moveCamera([DEFAULT_VIEW.center[0], DEFAULT_VIEW.center[1]], DEFAULT_VIEW.zoom);
    scheduleUrlWrite();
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
    map?.resize();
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
    map?.resize();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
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

function restoreSelection(view: Partial<MapViewState>): void {
  if (view.selectedCountry) openCountry(view.selectedCountry, { silent: true });
  if (view.selectedOpportunity) openOpportunity(view.selectedOpportunity, { silent: true });
}

function installQaHook(): void {
  window.__opportunityMap = {
    getStats: () => stats,
    getFilteredCount: () => filtered.length,
    selectCountry: (countryCode: string) => openCountry(countryCode),
    selectOpportunity: (publicRef: string) => openOpportunity(publicRef),
    getMap: () => map
  };
}

async function boot(shell: HTMLElement): Promise<void> {
  const view = safeReadViewState();
  filters = normalizeFilters(view.filters);
  layers = normalizeLayers(view.layers);

  liveMode = isLiveMode();
  renderDataMode(shell);
  const repository = liveMode
    ? createSupabaseRepository(opportunityMapSupabase)
    : createStaticRepository(seedDataset);
  dataset = await repository.loadDataset();
  allRecords = await repository.listMapIndex();
  if (liveMode) {
    el<HTMLElement>('om-data-badge').textContent = allRecords.length
      ? 'Supabase · 公开数据'
      : 'Supabase · 暂无公开商机';
  }
  countryByCode = new Map(dataset.countries.map((country) => [country.countryCode, country] as const));
  detailByRef = new Map(
    dataset.opportunities.map((opportunity) => [opportunity.publicRef, opportunity] as const)
  );
  searchLookup = {
    clientNameByRef: new Map(
      dataset.opportunities.map((opportunity) => [opportunity.publicRef, opportunity.clientName ?? ''] as const)
    ),
    countryNameByCode: new Map(
      dataset.countries.map((country) => [country.countryCode, `${country.nameZh} ${country.nameEn}`] as const)
    )
  };
  countryFeatures = buildBaseCountryFeatures(dataset);
  currentTheme = resolveTheme();

  populateCountrySelect();
  bindControls();
  bindHistory();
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

  restoreSelection(view);
  installQaHook();
  initializing = false;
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
    }
    disconnectTheme?.();
    disconnectTheme = null;
  }
}
