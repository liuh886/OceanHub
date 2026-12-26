/**
 * Basemap configuration & cartographic presets for the Opportunity Map.
 *
 * Visual language: 「墨海 × 图志」 (Ink Sea × Maritime Atlas).
 * Integrates NOAA ETOPO1 0.1° bathymetry raster overlay, subtle graticule,
 * and curated cartographic palette presets aligned with Storytelling-map.
 */
import { feature } from 'topojson-client';
import countriesTopo from 'world-atlas/countries-110m.json';
import type { Map as MapLibreMap, StyleSpecification } from 'maplibre-gl';
import type { FeatureCollection, Geometry } from 'geojson';
import type { GeometryCollection, Topology } from 'topojson-specification';

export type MapTheme = 'dark' | 'light';
export type MapPreset = 'auto' | 'shoal' | 'ink-sea' | 'blueprint' | 'mono';

export const BASEMAP_URLS: Record<MapTheme, string> = {
  dark: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json',
  light: 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json'
};

export const MAP_ATTRIBUTION = 'CARTO · OpenStreetMap · Natural Earth · NOAA ETOPO1 / GFS / ASCAT';

const GLYPHS_URL = 'https://tiles.basemaps.cartocdn.com/v/20261118-01/fonts/{fontstack}/{range}.pbf';

export interface CartoPalette {
  water: string;
  land: string;
  outline: string;
  graticule: string;
  bathyOpacity: number;
}

export const FALLBACK_PALETTE: Record<MapTheme, CartoPalette> = {
  dark: {
    water: '#06182E',
    land: '#102234',
    outline: '#24405C',
    graticule: 'rgba(186, 224, 255, 0.14)',
    bathyOpacity: 0.92
  },
  light: {
    water: '#C2DCE6',
    land: '#EAE5D9',
    outline: '#B0BCC4',
    graticule: 'rgba(27, 36, 48, 0.14)',
    bathyOpacity: 0.78
  }
};

export const PRESET_PALETTES: Record<Exclude<MapPreset, 'auto'>, CartoPalette> = {
  shoal: FALLBACK_PALETTE.light,
  'ink-sea': FALLBACK_PALETTE.dark,
  blueprint: {
    water: '#0B213D',
    land: '#102C4F',
    outline: '#4DA3FF',
    graticule: 'rgba(103, 200, 234, 0.24)',
    bathyOpacity: 0.62
  },
  mono: {
    water: '#E8ECEF',
    land: '#F7F7F5',
    outline: '#9AA5B1',
    graticule: 'rgba(27, 36, 48, 0.14)',
    bathyOpacity: 0.24
  }
};

export const BATHYMETRY_SOURCE_ID = 'om-etopo1-bathymetry';
export const BATHYMETRY_LAYER_ID = 'om-etopo1-bathymetry-layer';
export const GRATICULE_SOURCE_ID = 'om-graticule-source';
export const GRATICULE_LAYER_ID = 'om-graticule-layer';

export function resolveTheme(): MapTheme {
  if (typeof document === 'undefined') return 'light';
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

export function resolvePalette(theme: MapTheme, preset: MapPreset = 'auto'): CartoPalette {
  if (preset === 'auto') return FALLBACK_PALETTE[theme];
  return PRESET_PALETTES[preset];
}

export function getBasemapStyle(theme: MapTheme): string {
  return BASEMAP_URLS[theme];
}

type WorldTopology = Topology<{ countries: GeometryCollection }>;
let cachedOfflineCountries: FeatureCollection<Geometry> | null = null;
let cachedGraticule: FeatureCollection<Geometry> | null = null;

export function getOfflineCountriesGeoJson(): FeatureCollection<Geometry> {
  if (cachedOfflineCountries) return cachedOfflineCountries;
  const worldTopology = countriesTopo as unknown as WorldTopology;
  const collection = feature<{ name?: string }>(
    worldTopology,
    worldTopology.objects.countries
  ) as unknown as FeatureCollection<Geometry, { name?: string }>;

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

export function getGraticuleGeoJson(stepDeg = 20): FeatureCollection<Geometry> {
  if (cachedGraticule) return cachedGraticule;
  const features: FeatureCollection<Geometry>['features'] = [];
  for (let lon = -180; lon <= 180; lon += stepDeg) {
    const coords: [number, number][] = [];
    for (let lat = -80; lat <= 80; lat += 4) coords.push([lon, lat]);
    features.push({ type: 'Feature', properties: { kind: 'meridian' }, geometry: { type: 'LineString', coordinates: coords } });
  }
  for (let lat = -60; lat <= 80; lat += stepDeg) {
    const coords: [number, number][] = [];
    for (let lon = -180; lon <= 180; lon += 4) coords.push([lon, lat]);
    features.push({ type: 'Feature', properties: { kind: 'parallel' }, geometry: { type: 'LineString', coordinates: coords } });
  }
  cachedGraticule = { type: 'FeatureCollection', features };
  return cachedGraticule;
}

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
        paint: { 'background-color': palette.water }
      },
      {
        id: 'om-fallback-land-fill',
        type: 'fill',
        source: 'om-offline-land',
        paint: { 'fill-color': palette.land }
      },
      {
        id: 'om-fallback-land-outline',
        type: 'line',
        source: 'om-offline-land',
        paint: { 'line-color': palette.outline, 'line-width': 0.7 }
      }
    ]
  };
}

export function harmonizeCartoBasemap(
  map: MapLibreMap,
  theme: MapTheme,
  options?: { insertOfflineLand?: boolean; preset?: MapPreset }
): void {
  if (!map) return;
  const style = map.getStyle();
  if (!style) return;
  const layers = style.layers ?? [];
  const palette = resolvePalette(theme, options?.preset ?? 'auto');

  const backgroundLayer = layers.find((layer) => layer.type === 'background');
  if (backgroundLayer) {
    try { map.setPaintProperty(backgroundLayer.id, 'background-color', palette.water); } catch {}
  }

  if (options?.insertOfflineLand !== false) {
    if (!map.getSource('om-offline-land')) {
      map.addSource('om-offline-land', { type: 'geojson', data: getOfflineCountriesGeoJson() });
    }
    const beforeLayer = layers.find(
      (layer) =>
        layer.type !== 'background' &&
        layer.id !== BATHYMETRY_LAYER_ID &&
        layer.id !== 'om-offline-land-fill' &&
        layer.id !== 'om-offline-land-outline'
    );
    const beforeId = beforeLayer?.id;

    if (!map.getLayer('om-offline-land-fill')) {
      map.addLayer(
        { id: 'om-offline-land-fill', type: 'fill', source: 'om-offline-land', paint: { 'fill-color': palette.land } },
        beforeId
      );
    } else {
      try { map.setPaintProperty('om-offline-land-fill', 'fill-color', palette.land); } catch {}
    }

    if (!map.getLayer('om-offline-land-outline')) {
      map.addLayer(
        { id: 'om-offline-land-outline', type: 'line', source: 'om-offline-land', paint: { 'line-color': palette.outline, 'line-width': 0.7 } },
        beforeId
      );
    } else {
      try {
        map.setPaintProperty('om-offline-land-outline', 'line-color', palette.outline);
        map.setPaintProperty('om-offline-land-outline', 'line-width', 0.7);
      } catch {}
    }
  }

  const waterLayer = layers.find((layer) => layer.id === 'water' && layer.type === 'fill');
  if (waterLayer) {
    try { map.setPaintProperty(waterLayer.id, 'fill-color', palette.water); } catch {}
  }
}

/**
 * Installs (or updates) NOAA ETOPO1 0.1° ocean bathymetry relief and optional
 * 20° cartographic graticule right above ocean background and below land.
 */
export function applyCartographicChrome(
  map: MapLibreMap,
  baseUrl: string,
  theme: MapTheme,
  opts: { bathymetry: boolean; graticule: boolean; preset: MapPreset }
): void {
  if (!map) return;
  const palette = resolvePalette(theme, opts.preset);
  const root = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const styleLayers = map.getStyle()?.layers ?? [];
  // Insert ETOPO1 ocean bathymetry right above CARTO's opaque `water` / `water_shadow`
  // layers so ocean depth relief renders vividly while vector coastlines, borders,
  // country choropleths and labels sit cleanly on top (ETOPO1 land pixels are transparent).
  const waterIdx = styleLayers.reduce((acc, l, idx) => (l.id === 'water' || l.id === 'water_shadow' ? idx : acc), -1);
  const aboveWaterLayer = waterIdx >= 0 ? styleLayers[waterIdx + 1]?.id : undefined;
  const bathyAnchor =
    aboveWaterLayer ||
    (map.getLayer('om-countries-fill') ? 'om-countries-fill' : undefined) ||
    (map.getLayer('om-offline-land-fill') ? 'om-offline-land-fill' : undefined);

  const darkPalette = opts.preset === 'ink-sea' || opts.preset === 'blueprint' || (opts.preset === 'auto' && theme === 'dark');
  const bathyFile = darkPalette ? 'bathymetry-dark.webp' : 'bathymetry-light.webp';
  const bathyUrl = `${root}ocean-data/${bathyFile}`;
  const existingSource = map.getSource(BATHYMETRY_SOURCE_ID) as { updateImage?: (opts: { url: string }) => void } | undefined;

  if (!existingSource) {
    map.addSource(BATHYMETRY_SOURCE_ID, {
      type: 'image',
      url: bathyUrl,
      coordinates: [
        [-180, 84.05],
        [180, 84.05],
        [180, -80.05],
        [-180, -80.05]
      ]
    });
  } else if (typeof existingSource.updateImage === 'function') {
    try { existingSource.updateImage({ url: bathyUrl }); } catch {}
  }
  if (!map.getLayer(BATHYMETRY_LAYER_ID)) {
    map.addLayer(
      {
        id: BATHYMETRY_LAYER_ID,
        type: 'raster',
        source: BATHYMETRY_SOURCE_ID,
        layout: { visibility: opts.bathymetry ? 'visible' : 'none' },
        paint: {
          'raster-opacity': palette.bathyOpacity,
          'raster-fade-duration': 200
        }
      },
      bathyAnchor
    );
  } else {
    map.setLayoutProperty(BATHYMETRY_LAYER_ID, 'visibility', opts.bathymetry ? 'visible' : 'none');
    try { map.setPaintProperty(BATHYMETRY_LAYER_ID, 'raster-opacity', palette.bathyOpacity); } catch {}
    if (bathyAnchor) {
      try { map.moveLayer(BATHYMETRY_LAYER_ID, bathyAnchor); } catch {}
    }
  }

  if (!map.getSource(GRATICULE_SOURCE_ID)) {
    map.addSource(GRATICULE_SOURCE_ID, { type: 'geojson', data: getGraticuleGeoJson(20) });
  }
  if (!map.getLayer(GRATICULE_LAYER_ID)) {
    map.addLayer(
      {
        id: GRATICULE_LAYER_ID,
        type: 'line',
        source: GRATICULE_SOURCE_ID,
        layout: { visibility: opts.graticule ? 'visible' : 'none' },
        paint: { 'line-color': palette.graticule, 'line-width': 0.7 }
      },
      map.getLayer('om-countries-fill') ? 'om-countries-fill' : undefined
    );
  } else {
    map.setLayoutProperty(GRATICULE_LAYER_ID, 'visibility', opts.graticule ? 'visible' : 'none');
    try { map.setPaintProperty(GRATICULE_LAYER_ID, 'line-color', palette.graticule); } catch {}
  }
}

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
