/**
 * Basemap configuration for the Opportunity Map.
 *
 * The CARTO vector styles are deliberately plain string constants so they can
 * be replaced with a self-hosted PMTiles / domestic-compliant endpoint later
 * without touching the map assembly code.
 */
import { feature } from 'topojson-client';
import countriesTopo from 'world-atlas/countries-110m.json';
import type { Map as MapLibreMap, StyleSpecification } from 'maplibre-gl';
import type { FeatureCollection, Geometry } from 'geojson';
import type { GeometryCollection, Topology } from 'topojson-specification';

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

export const FALLBACK_PALETTE: Record<MapTheme, { water: string; land: string; outline: string }> = {
  dark: {
    water: '#0E1C2A',
    land: '#142333',
    outline: '#253A4F'
  },
  light: {
    water: '#EAF2F6',
    land: '#F8FAFC',
    outline: '#C5D5E0'
  }
};

export function resolveTheme(): MapTheme {
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

export function getBasemapStyle(theme: MapTheme): string {
  return BASEMAP_URLS[theme];
}

type WorldTopology = Topology<{ countries: GeometryCollection }>;

let cachedOfflineCountries: FeatureCollection<Geometry> | null = null;

/**
 * Lazily converts the bundled Natural Earth 110m TopoJSON to GeoJSON once
 * per session so normal online loads pay zero parsing CPU.
 */
export function getOfflineCountriesGeoJson(): FeatureCollection<Geometry> {
  if (cachedOfflineCountries) return cachedOfflineCountries;
  const worldTopology = countriesTopo as unknown as WorldTopology;
  const collection = feature<{ name?: string }>(
    worldTopology,
    worldTopology.objects.countries
  ) as unknown as FeatureCollection<Geometry, { name?: string }>;

  // Unwrap rings crossing ±180° (Fiji, eastern Russia) so closing edges
  // do not draw horizontal streaks across unrelated regions on a flat map.
  for (const country of collection.features) {
    const { geometry } = country;
    if (country.properties?.name === 'Antarctica') continue;
    const polygons =
      geometry.type === 'MultiPolygon'
        ? geometry.coordinates
        : geometry.type === 'Polygon'
          ? [geometry.coordinates]
          : [];
    for (const polygon of polygons) {
      for (const ring of polygon) {
        if (!ring.length) continue;
        let previous = ring[0][0];
        for (const point of ring) {
          point[0] += 360 * Math.round((previous - point[0]) / 360);
          previous = point[0];
        }
      }
    }
  }

  cachedOfflineCountries = collection;
  return cachedOfflineCountries;
}

/**
 * Offline cartographic fallback style used when the network basemap cannot be
 * reached or stalls. Renders bundled Natural Earth coastlines in OceanHub's
 * nautical-slate palette so analytical layers sit on a crisp chart base.
 */
export function getFallbackStyle(theme: MapTheme): StyleSpecification {
  const palette = FALLBACK_PALETTE[theme];
  return {
    version: 8,
    glyphs: GLYPHS_URL,
    sources: {
      'om-offline-land': {
        type: 'geojson',
        data: getOfflineCountriesGeoJson()
      }
    },
    layers: [
      {
        id: 'om-fallback-background',
        type: 'background',
        paint: {
          'background-color': palette.water
        }
      },
      {
        id: 'om-fallback-land-fill',
        type: 'fill',
        source: 'om-offline-land',
        paint: {
          'fill-color': palette.land
        }
      },
      {
        id: 'om-fallback-land-outline',
        type: 'line',
        source: 'om-offline-land',
        paint: {
          'line-color': palette.outline,
          'line-width': 0.7
        }
      }
    ]
  };
}

/**
 * Harmonizes a loaded CARTO vector basemap with OceanHub's nautical-slate
 * palette and optionally inserts bundled Natural Earth coastlines right above
 * the background layer so slow or missing vector tiles never reveal grey seams
 * or dark empty voids. Safe to call repeatedly across style reloads.
 */
export function harmonizeCartoBasemap(
  map: MapLibreMap,
  theme: MapTheme,
  options?: { insertOfflineLand?: boolean }
): void {
  if (!map) return;
  const style = map.getStyle();
  if (!style) return;
  const layers = style.layers ?? [];
  const palette = FALLBACK_PALETTE[theme];

  const backgroundLayer = layers.find((layer) => layer.type === 'background');
  if (backgroundLayer) {
    try {
      map.setPaintProperty(backgroundLayer.id, 'background-color', palette.water);
    } catch {
      // Ignore style variations where background paint cannot be updated.
    }
  }

  if (options?.insertOfflineLand !== false) {
    if (!map.getSource('om-offline-land')) {
      map.addSource('om-offline-land', {
        type: 'geojson',
        data: getOfflineCountriesGeoJson()
      });
    }

    const beforeLayer = layers.find(
      (layer) =>
        layer.type !== 'background' &&
        layer.id !== 'om-offline-land-fill' &&
        layer.id !== 'om-offline-land-outline'
    );
    const beforeId = beforeLayer?.id;

    if (!map.getLayer('om-offline-land-fill')) {
      map.addLayer(
        {
          id: 'om-offline-land-fill',
          type: 'fill',
          source: 'om-offline-land',
          paint: {
            'fill-color': palette.land
          }
        },
        beforeId
      );
    } else {
      try {
        map.setPaintProperty('om-offline-land-fill', 'fill-color', palette.land);
      } catch {
        // Ignore style variations where fill paint cannot be updated.
      }
    }

    if (!map.getLayer('om-offline-land-outline')) {
      map.addLayer(
        {
          id: 'om-offline-land-outline',
          type: 'line',
          source: 'om-offline-land',
          paint: {
            'line-color': palette.outline,
            'line-width': 0.7
          }
        },
        beforeId
      );
    } else {
      try {
        map.setPaintProperty('om-offline-land-outline', 'line-color', palette.outline);
        map.setPaintProperty('om-offline-land-outline', 'line-width', 0.7);
      } catch {
        // Ignore style variations where line paint cannot be updated.
      }
    }
  }

  const waterLayer = layers.find((layer) => layer.id === 'water' && layer.type === 'fill');
  if (waterLayer) {
    try {
      map.setPaintProperty(waterLayer.id, 'fill-color', palette.water);
    } catch {
      // Ignore style variations where water paint cannot be updated.
    }
  }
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
