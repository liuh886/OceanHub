import type { LayerSpecification } from 'maplibre-gl';
import {
  createAtlasMap,
  type AtlasImage,
  type AtlasMapComponent,
  type AtlasSourceDefinition
} from '../atlas-map-component.js';
import { ui } from '../i18n';
import {
  getBasemapStyle,
  getFallbackStyle,
  MAP_ATTRIBUTION,
  resolveTheme,
  type MapTheme
} from '../mapStyle';
import { DEFAULT_VIEW } from '../urlState';

export interface MapRuntimeCreateOptions {
  container: HTMLElement;
  center: [number, number];
  zoom: number;
  workerUrl: string | null;
  sources: AtlasSourceDefinition[];
  images: () => AtlasImage[];
  layersForTheme: (theme: MapTheme) => LayerSpecification[];
  onStyleLoad: (theme: MapTheme, info: { fallback: boolean }) => void;
  onFallback: () => void;
  onMoveEnd: () => void;
  onClick: (point: { x: number; y: number }) => void;
  onMouseMove: (point: { x: number; y: number }) => void;
  onMouseLeave: () => void;
  onReadyTimeout: () => void;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function isMobileViewport(): boolean {
  return window.matchMedia('(max-width: 768px)').matches;
}

export function fittedWorldZoom(shell: HTMLElement): number {
  // The rail overlays the map on desktop, so fit against the visible area.
  const railWidth = isMobileViewport() ? 0 : 320;
  const usableWidth = Math.max(shell.clientWidth - railWidth - 48, 256);
  const fitted = Math.log2(usableWidth / 512);
  return Math.max(0, Math.min(1.4, fitted));
}

/**
 * Owns the single MapLibre instance for the opportunity map: theme/style
 * readiness, camera movement, resize and destruction. Layer toggles mutate
 * this instance instead of recreating it.
 */
export class MapRuntime {
  private map: AtlasMapComponent | null = null;
  theme: MapTheme = 'dark';
  styleReady = false;

  get instance(): AtlasMapComponent | null {
    return this.map;
  }

  create(options: MapRuntimeCreateOptions): AtlasMapComponent {
    this.theme = resolveTheme();
    const map = createAtlasMap({
      container: options.container,
      center: options.center,
      zoom: options.zoom,
      minZoom: 0,
      maxZoom: 16,
      workerUrl: options.workerUrl,
      attribution: MAP_ATTRIBUTION,
      ariaLabel: ui.mapAria,
      resolveTheme,
      styleForTheme: getBasemapStyle,
      fallbackStyleForTheme: getFallbackStyle,
      fallbackTimeoutMs: 2500,
      sources: options.sources,
      images: options.images,
      layersForTheme: options.layersForTheme,
      onStyleChangeStart: (theme) => {
        this.theme = theme;
        this.styleReady = false;
      },
      onStyleLoad: (theme, info) => {
        this.styleReady = true;
        this.theme = theme;
        options.onStyleLoad(theme, info);
      },
      onFallback: options.onFallback,
      onMoveEnd: options.onMoveEnd,
      onClick: options.onClick,
      onMouseMove: options.onMouseMove,
      onMouseLeave: options.onMouseLeave,
      onReadyTimeout: options.onReadyTimeout
    });
    this.map = map;
    return map;
  }

  destroy(): void {
    this.map?.destroy();
    this.map = null;
    this.styleReady = false;
  }

  resize(): void {
    this.map?.resize();
  }

  getCenter(): [number, number] {
    if (!this.map) return [DEFAULT_VIEW.center[0], DEFAULT_VIEW.center[1]];
    const center = this.map.getCenter();
    return [center.lng, center.lat];
  }

  getZoom(): number {
    return this.map ? this.map.getZoom() : DEFAULT_VIEW.zoom;
  }

  jumpTo(center: [number, number], zoom: number): void {
    this.map?.jumpTo({ center, zoom });
  }

  moveCamera(center: [number, number], zoom: number, animate = true): void {
    if (!this.map) return;
    if (animate && !prefersReducedMotion()) {
      this.map.flyTo({ center, zoom, duration: 850 });
    } else {
      this.map.jumpTo({ center, zoom });
    }
  }

  setCursor(value: string): void {
    if (this.map) this.map.getCanvas().style.cursor = value;
  }
}
