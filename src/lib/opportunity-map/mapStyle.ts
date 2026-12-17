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
          'background-color': theme === 'light' ? '#eef3f8' : '#040812'
        }
      }
    ]
  };
}

/**
 * Listens for the site-wide `data-theme` attribute. Returns an unsubscribe
 * function so the map can be torn down cleanly in tests/HMR.
 */
export function observeThemeChange(listener: (theme: MapTheme) => void): () => void {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
    return () => undefined;
  }
  const root = document.documentElement;
  const observer = new MutationObserver(() => listener(resolveTheme()));
  observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
}
