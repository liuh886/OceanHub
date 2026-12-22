import { defaultFilters } from '../filters';
import { readViewState, writeViewState } from '../urlState';
import type { FilterState, LayerState, MapViewState } from '../types';

export const DEFAULT_LAYERS: LayerState = {
  countryFill: 'stage',
  opportunities: true,
  countryBubbles: true
};

export interface WorkspaceViewport {
  getCenter(): [number, number];
  getZoom(): number;
  jumpTo(center: [number, number], zoom: number): void;
}

export function toggleIn<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

export function cloneFilters(source: FilterState): FilterState {
  return {
    ...source,
    categories: [...source.categories],
    lifecycles: [...source.lifecycles],
    sizes: [...source.sizes],
    confidence: [...source.confidence],
    countries: [...source.countries],
    query: source.query
  };
}

export function normalizeFilters(input?: Partial<FilterState> | null): FilterState {
  if (!input) return cloneFilters(defaultFilters);
  return {
    ...input,
    categories: Array.isArray(input.categories) ? [...input.categories] : [...defaultFilters.categories],
    lifecycles: Array.isArray(input.lifecycles) ? [...input.lifecycles] : [...defaultFilters.lifecycles],
    sizes: Array.isArray(input.sizes) ? [...input.sizes] : [...defaultFilters.sizes],
    confidence: Array.isArray(input.confidence) ? [...input.confidence] : [...defaultFilters.confidence],
    countries: Array.isArray(input.countries) ? [...input.countries] : [...defaultFilters.countries],
    query: typeof input.query === 'string' ? input.query : defaultFilters.query
  };
}

export function normalizeLayers(input?: Partial<LayerState> | null): LayerState {
  if (!input) return { ...DEFAULT_LAYERS };
  const countryFill: LayerState['countryFill'] =
    input.countryFill === 'density' || input.countryFill === 'off' ? input.countryFill : 'stage';
  return {
    countryFill,
    opportunities: input.opportunities !== false,
    countryBubbles: input.countryBubbles !== false
  };
}

export function safeReadViewState(): Partial<MapViewState> {
  try {
    return readViewState(window.location.search);
  } catch (error) {
    console.warn('[opportunity-map] could not parse view state', error);
    return {};
  }
}

export interface WorkspaceHistoryHandlers {
  exitReport(): void;
  applyFilters(writeUrl: boolean): void;
  openCountry(countryCode: string, options?: { silent?: boolean }): Promise<void>;
  closeCountry(options?: { silent?: boolean; restoreFocus?: boolean }): void;
  openOpportunity(publicRef: string, options?: { silent?: boolean }): Promise<void>;
  closeOpportunity(options?: { silent?: boolean; restoreFocus?: boolean }): void;
}

/**
 * Workspace state shared by the map runtime and URL layer: filters, layer
 * toggles, selected country/opportunity, lifecycle flags and URL/history sync.
 */
export class WorkspaceState {
  filters: FilterState = cloneFilters(defaultFilters);
  layers: LayerState = { ...DEFAULT_LAYERS };
  selectedCountry: string | null = null;
  selectedOpportunity: string | null = null;
  initializing = true;
  restoring = false;
  reporting = false;

  private urlTimer: number | undefined;
  private pendingPush = false;
  private historyBound = false;
  private readonly viewport: WorkspaceViewport;

  constructor(viewport: WorkspaceViewport) {
    this.viewport = viewport;
  }

  applyView(view: Partial<MapViewState>): void {
    this.filters = normalizeFilters(view.filters);
    this.layers = normalizeLayers(view.layers);
  }

  currentViewState(): MapViewState {
    return {
      center: this.viewport.getCenter(),
      zoom: this.viewport.getZoom(),
      selectedCountry: this.selectedCountry,
      selectedOpportunity: this.selectedOpportunity,
      filters: cloneFilters(this.filters),
      layers: { ...this.layers }
    };
  }

  writeUrlNow(push = false): void {
    if (this.reporting) return;
    if (this.restoring || this.initializing) return;
    try {
      const params = new URLSearchParams(writeViewState(this.currentViewState()));
      // Preserve explicit data-mode deep links as filters and camera change.
      const current = new URLSearchParams(window.location.search);
      const mode = current.get('data');
      if (mode === 'static' || mode === 'supabase' || mode === 'local') {
        params.set('data', mode);
        if (mode === 'local') {
          const bundle = current.get('bundle');
          if (bundle) params.set('bundle', bundle);
        }
      }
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

  scheduleUrlWrite(push = false): void {
    if (this.reporting) return;
    if (this.restoring || this.initializing) return;
    if (push) this.pendingPush = true;
    window.clearTimeout(this.urlTimer);
    this.urlTimer = window.setTimeout(() => {
      const shouldPush = this.pendingPush;
      this.pendingPush = false;
      this.writeUrlNow(shouldPush);
    }, 180);
  }

  flushPendingUrlWrite(): void {
    window.clearTimeout(this.urlTimer);
    this.writeUrlNow(this.pendingPush);
    this.pendingPush = false;
  }

  bindHistory(handlers: WorkspaceHistoryHandlers): void {
    if (this.historyBound) return;
    this.historyBound = true;
    window.addEventListener('popstate', () => {
      void (async () => {
        const view = safeReadViewState();
        this.restoring = true;
        handlers.exitReport();
        try {
          this.filters = normalizeFilters(view.filters);
          this.layers = normalizeLayers(view.layers);
          const center = view.center ?? this.viewport.getCenter();
          this.viewport.jumpTo(center, view.zoom ?? this.viewport.getZoom());
          handlers.applyFilters(false);
          // Await sequentially so the country open cannot close a freshly
          // selected opportunity when both are restored.
          if (view.selectedCountry) await handlers.openCountry(view.selectedCountry, { silent: true });
          else handlers.closeCountry({ silent: true, restoreFocus: false });
          if (view.selectedOpportunity) await handlers.openOpportunity(view.selectedOpportunity, { silent: true });
          else handlers.closeOpportunity({ silent: true, restoreFocus: false });
        } finally {
          this.restoring = false;
        }
      })();
    });
  }
}
