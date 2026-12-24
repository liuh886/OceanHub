/**
 * Basemap configuration for the Opportunity Map.
 *
 * The CARTO vector styles are deliberately plain string constants so they can
 * be replaced with a self-hosted PMTiles / domestic-compliant endpoint later
 * without touching the map assembly code.
 */
import type { StyleSpecification } from 'maplibre-gl';

export type MapTheme = 'dark' | 'light';

export const BASEMAP_URLS: Record<MapTheme, string> = {
  dark: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json',
  light: 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json'
};

/** Required attribution: CARTO basemap, OpenStreetMap data, Natural Earth borders. */
export const MAP_ATTRIBUTION = 'CARTO · OpenStreetMap · Natural Earth';

/**
 * Font atlas used by the CARTO styles. The same endpoint is reused by the
 * offline fallback so cluster/bubble counts keep rendering when the basemap
 * style request itself fails.
 */
const GLYPHS_URL = 'https://tiles.basemaps.cartocdn.com/v/20261118-01/fonts/{fontstack}/{range}.pbf';

export function resolveTheme(): MapTheme {
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

export function getBasemapStyle(theme: MapTheme): string {
  return BASEMAP_URLS[theme];
}

/**
 * Minimal style used when the network basemap cannot be reached. Country
 * geometry and opportunity data are local GeoJSON, so the analytical layers
 * remain fully usable without tiles.
 */
export function getFallbackStyle(theme: MapTheme): StyleSpecification {
  return {
    version: 8,
    glyphs: GLYPHS_URL,
    sources: {},
    layers: [
      {
        id: 'om-fallback-background',
        type: 'background',
        paint: {
          'background-color': theme === 'light' ? '#EAF2F6' : '#0E1C2A'
        }
      }
    ]
  };
}

/**
 * Listens for the site-wide `data-theme` attribute and `oceanhub:theme-change`
 * event, deduplicating notifications so MapLibre swaps the style without
 * destroying or rebuilding the instance. Returns an unsubscribe function.
 */
export function observeThemeChange(listener: (theme: MapTheme) => void): () => void {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
    return () => undefined;
  }
  const root = document.documentElement;
  let lastTheme: MapTheme = resolveTheme();
  const notify = () => {
    const next = resolveTheme();
    if (next === lastTheme) return;
    lastTheme = next;
    listener(next);
  };
  const onThemeEvent = () => notify();
  const observer = new MutationObserver(notify);
  observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  window.addEventListener('oceanhub:theme-change', onThemeEvent);
  return () => {
    observer.disconnect();
    window.removeEventListener('oceanhub:theme-change', onThemeEvent);
  };
}
