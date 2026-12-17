import { CATEGORY_ORDER, DISPLAY_STATUS_ORDER } from './constants';
import { RECORD_LABELS, WINDOW_LABELS, PIPELINE_LABELS } from './filters';
import type {
  CountryFillMode,
  FilterState,
  LayerState,
  LocationConfidence,
  MapViewState,
  SizeTier
} from './types';

/**
 * Default map view. `center` follows MapLibre's [longitude, latitude] order.
 */
export const DEFAULT_VIEW: Pick<MapViewState, 'center' | 'zoom'> = {
  center: [10, 18],
  zoom: 1.1
};

const DEFAULT_COUNTRY_FILL: CountryFillMode = 'stage';
const DEFAULT_OPPORTUNITIES = true;
const DEFAULT_COUNTRY_BUBBLES = true;

const SIZE_TIERS: SizeTier[] = ['S', 'M', 'L', 'XL'];
const CONFIDENCE_LEVELS: LocationConfidence[] = ['exact', 'approx', 'country'];
const COUNTRY_FILL_MODES: CountryFillMode[] = ['stage', 'density', 'off'];

const PUBLIC_REF_PATTERN = /^OH-OPP-\d{4}-\d{4}$/;
const COUNTRY_CODE_PATTERN = /^[A-Z]{2}$/;

function parseEnumList<T extends string>(raw: string | null, allowed: readonly T[]): T[] {
  if (!raw) return [];
  const seen = new Set<T>();
  for (const token of raw.split(',')) {
    const normalized = token.trim().toLowerCase();
    if (!normalized) continue;
    const match = allowed.find((value) => value.toLowerCase() === normalized);
    if (match) seen.add(match);
  }
  return [...seen];
}

function parseCountryCodes(raw: string | null): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  for (const token of raw.split(',')) {
    const code = token.trim().toUpperCase();
    if (COUNTRY_CODE_PATTERN.test(code)) seen.add(code);
  }
  return [...seen];
}

function readNumber(raw: string | null): number | null {
  if (raw == null || raw.trim() === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '';
  return String(Math.round(value * 10000) / 10000);
}

/**
 * Reads the supported URL parameters and ignores malformed values instead of
 * throwing. `country` is the country filter list; `sel` is the country whose
 * dossier is open. Keeping them separate means opening a dossier does not
 * silently narrow the map on reload.
 */
export function readViewState(search: string): Partial<MapViewState> {
  const result: Partial<MapViewState> = {};

  let params: URLSearchParams;
  try {
    params = new URLSearchParams(search);
  } catch {
    return result;
  }

  const countryCodes = parseCountryCodes(params.get('country'));
  const explicitSelection = parseCountryCodes(params.get('sel'));
  if (explicitSelection.length === 1) {
    result.selectedCountry = explicitSelection[0];
  } else if (
    !params.has('sel') &&
    params.has('opp') &&
    countryCodes.length === 1
  ) {
    // Backward compatibility for early links like ?country=CN&opp=...:
    // only treat `country` as a selection when an opportunity is also named.
    result.selectedCountry = countryCodes[0];
  }

  if (params.has('opp')) {
    const ref = (params.get('opp') ?? '').trim().toUpperCase();
    if (ref === '') {
      result.selectedOpportunity = null;
    } else if (PUBLIC_REF_PATTERN.test(ref)) {
      result.selectedOpportunity = ref;
    }
  }

  const hasFilterParams =
    ['region', 'kind', 'due', 'pipeline'].some(key => params.has(key)) ||
    params.has('cat') ||
    params.has('status') ||
    params.has('size') ||
    params.has('conf') ||
    params.has('q') ||
    params.has('country');

  if (hasFilterParams) {
    const filters: FilterState = {
      categories: parseEnumList(params.get('cat'), CATEGORY_ORDER),
      lifecycles: parseEnumList(params.get('status'), DISPLAY_STATUS_ORDER),
      sizes: parseEnumList(params.get('size'), SIZE_TIERS),
      confidence: parseEnumList(params.get('conf'), CONFIDENCE_LEVELS),
      countries: countryCodes,
      region: params.get('region')?.trim().slice(0, 80) || undefined,
      recordType: parseEnumList(params.get('kind'), Object.keys(RECORD_LABELS) as (keyof typeof RECORD_LABELS)[])[0],
      deadline: parseEnumList(params.get('due'), Object.keys(WINDOW_LABELS) as (keyof typeof WINDOW_LABELS)[])[0],
      pipeline: parseEnumList(params.get('pipeline'), Object.keys(PIPELINE_LABELS) as (keyof typeof PIPELINE_LABELS)[])[0],
      query: params.get('q') ?? ''
    };
    result.filters = filters;
  }

  if (params.has('fill') || params.has('opps') || params.has('bubbles')) {
    const layers: LayerState = {
      countryFill: DEFAULT_COUNTRY_FILL,
      opportunities: DEFAULT_OPPORTUNITIES,
      countryBubbles: DEFAULT_COUNTRY_BUBBLES
    };

    const fill = parseEnumList(params.get('fill'), COUNTRY_FILL_MODES)[0];
    if (fill) layers.countryFill = fill;

    const opportunities = params.get('opps');
    if (opportunities === '0') layers.opportunities = false;
    else if (opportunities === '1') layers.opportunities = true;

    const bubbles = params.get('bubbles');
    if (bubbles === '0') layers.countryBubbles = false;
    else if (bubbles === '1') layers.countryBubbles = true;

    result.layers = layers;
  }

  const zoom = readNumber(params.get('z'));
  if (zoom != null && zoom >= 0 && zoom <= 16) {
    result.zoom = zoom;
  }

  const lat = readNumber(params.get('lat'));
  const lng = readNumber(params.get('lng'));
  if (lat != null && lng != null && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
    result.center = [lng, lat];
  }

  return result;
}

/**
 * Serializes only non-default values. Returns an empty string when the state
 * matches the defaults. Does not touch `history`.
 */
export function writeViewState(state: MapViewState): string {
  const params = new URLSearchParams();

  if (state.filters.countries.length > 0) {
    params.set('country', state.filters.countries.map((code) => code.toUpperCase()).join(','));
  }
  if (state.selectedCountry) {
    params.set('sel', state.selectedCountry.toUpperCase());
  }

  if (state.selectedOpportunity) {
    params.set('opp', state.selectedOpportunity.toUpperCase());
  }
  if (state.filters.categories.length > 0) {
    params.set('cat', state.filters.categories.join(','));
  }
  if (state.filters.lifecycles.length > 0) {
    params.set('status', state.filters.lifecycles.join(','));
  }
  if (state.filters.sizes.length > 0) {
    params.set('size', state.filters.sizes.join(','));
  }
  if (state.filters.confidence.length > 0) {
    params.set('conf', state.filters.confidence.join(','));
  }

  if (state.filters.region) params.set('region', state.filters.region);
  if (state.filters.recordType) params.set('kind', state.filters.recordType);
  if (state.filters.deadline) params.set('due', state.filters.deadline);
  if (state.filters.pipeline) params.set('pipeline', state.filters.pipeline);
  const query = state.filters.query.trim();
  if (query) params.set('q', query);

  if (state.layers.countryFill !== DEFAULT_COUNTRY_FILL) {
    params.set('fill', state.layers.countryFill);
  }
  if (state.layers.opportunities !== DEFAULT_OPPORTUNITIES) {
    params.set('opps', state.layers.opportunities ? '1' : '0');
  }
  if (state.layers.countryBubbles !== DEFAULT_COUNTRY_BUBBLES) {
    params.set('bubbles', state.layers.countryBubbles ? '1' : '0');
  }

  if (Number.isFinite(state.zoom) && state.zoom !== DEFAULT_VIEW.zoom) {
    params.set('z', formatNumber(state.zoom));
  }

  const [lng, lat] = state.center;
  if (
    Number.isFinite(lng) &&
    Number.isFinite(lat) &&
    (lng !== DEFAULT_VIEW.center[0] || lat !== DEFAULT_VIEW.center[1])
  ) {
    params.set('lat', formatNumber(lat));
    params.set('lng', formatNumber(lng));
  }

  return params.toString();
}
