/**
 * Cartographic Settings & Dynamic Ocean Layers controller for OpportunityMap.
 *
 * Bridges Storytelling-map's signature controls onto OceanHub's MapLibre map:
 *   - Projection switch: 2D Mercator vs 3D Globe
 *   - Curated basemap presets: Auto / 图志·浅滩 / 墨海 / 蓝图 / 素墨
 *   - NOAA ETOPO1 0.1° bathymetry relief toggle (default ON)
 *   - 20° cartographic graticule toggle (default OFF)
 *   - Windy-style lazy ocean wind (GFS / ASCAT) & geostrophic currents overlay
 *     with OKLab ramp bar and live speed/kt/Beaufort/bearing probe.
 */
import type { Map as MapLibreMap } from 'maplibre-gl';
import {
  applyCartographicChrome,
  harmonizeCartoBasemap,
  type MapPreset,
  type MapTheme
} from './mapStyle';
import {
  OceanWeatherOverlay,
  legendGradientCss,
  type WeatherMode,
  type WeatherProbe
} from './oceanWeather';

export type ProjectionMode = 'mercator' | 'globe';

export interface CartographicState {
  projection: ProjectionMode;
  preset: MapPreset;
  bathymetry: boolean;
  graticule: boolean;
  weather: WeatherMode;
}

const state: CartographicState = {
  projection: 'mercator',
  preset: 'auto',
  bathymetry: true,
  graticule: false,
  weather: 'off'
};

let bound = false;
let currentMap: MapLibreMap | null = null;
let currentTheme: MapTheme = 'light';
let currentBaseUrl = '/';
let weatherOverlay: OceanWeatherOverlay | null = null;

function isDarkVisual(): boolean {
  if (state.preset === 'ink-sea' || state.preset === 'blueprint') return true;
  if (state.preset === 'shoal' || state.preset === 'mono') return false;
  return currentTheme === 'dark';
}

function updateWeatherHudMeta(
  meta: { label: string; sourceTime?: string; attribution?: string; mode: WeatherMode } | null
): void {
  const hud = document.getElementById('om-weather-hud');
  const label = document.getElementById('om-weather-label');
  const ramp = document.getElementById('om-weather-ramp');
  const ticks = document.getElementById('om-weather-ticks');
  const timeEl = document.getElementById('om-weather-time');
  const probe = document.getElementById('om-weather-probe');
  if (!hud || !label || !ramp || !ticks) return;
  if (!meta || meta.mode === 'off') {
    hud.hidden = true;
    if (probe) probe.textContent = '';
    return;
  }
  hud.hidden = false;
  label.textContent = meta.label;
  ramp.style.background = legendGradientCss(meta.mode);
  ticks.textContent = meta.mode === 'currents' ? '0 · 0.3 · 0.6 · 1.2 m/s' : '0 · 5 · 10 · 18 · 30 m/s';
  if (timeEl) {
    timeEl.textContent = meta.sourceTime ? `快照 ${meta.sourceTime.slice(0, 16).replace('T', ' ')}Z` : '';
  }
}

function updateWeatherProbe(probeData: WeatherProbe | null): void {
  const probe = document.getElementById('om-weather-probe');
  if (!probe) return;
  if (!probeData) {
    probe.textContent = '移动指针读取风速 / 流速';
    return;
  }
  const bft = probeData.beaufort !== undefined ? ` · Bft ${probeData.beaufort}` : '';
  probe.textContent = `${probeData.speed.toFixed(probeData.mode === 'currents' ? 2 : 1)} ${probeData.units} (${probeData.knots.toFixed(1)} kt${bft}) · ${Math.round(probeData.bearingDeg)}° ${probeData.cardinal}`;
}

function applyAllToMap(): void {
  if (!currentMap) return;
  try {
    currentMap.setProjection({ type: state.projection });
  } catch {
    // Older fallback styles may briefly reject projection swaps before load.
  }
  const statusEl = document.getElementById('om-map-status');
  if (statusEl && statusEl.textContent) {
    statusEl.textContent = statusEl.textContent
      .replace(/平面视图|三维地球/g, state.projection === 'globe' ? '三维地球' : '平面视图');
  }
  harmonizeCartoBasemap(currentMap, currentTheme, { insertOfflineLand: true, preset: state.preset });
  applyCartographicChrome(currentMap, currentBaseUrl, currentTheme, {
    bathymetry: state.bathymetry,
    graticule: state.graticule,
    preset: state.preset
  });
  weatherOverlay?.setTheme(isDarkVisual());
}

function syncControlsDom(): void {
  document.querySelectorAll<HTMLButtonElement>('[data-om-proj]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.omProj === state.projection));
  });
  document.querySelectorAll<HTMLButtonElement>('[data-om-preset]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.omPreset === state.preset));
  });
  document.querySelectorAll<HTMLButtonElement>('[data-om-weather]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.omWeather === state.weather));
  });
  const bathyToggle = document.getElementById('om-opt-bathy') as HTMLInputElement | null;
  if (bathyToggle) bathyToggle.checked = state.bathymetry;
  const gratToggle = document.getElementById('om-opt-graticule') as HTMLInputElement | null;
  if (gratToggle) gratToggle.checked = state.graticule;
}

function bindControlsOnce(): void {
  if (bound) return;
  bound = true;

  const openBtn = document.getElementById('om-settings-open');
  const closeBtn = document.getElementById('om-settings-close');
  const panel = document.getElementById('om-settings-panel');

  const setOpen = (open: boolean) => {
    if (!panel || !openBtn) return;
    panel.hidden = !open;
    openBtn.setAttribute('aria-expanded', String(open));
  };

  openBtn?.addEventListener('click', () => setOpen(Boolean(panel?.hidden)));
  closeBtn?.addEventListener('click', () => setOpen(false));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && panel && !panel.hidden) setOpen(false);
  });

  document.querySelectorAll<HTMLButtonElement>('[data-om-proj]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.omProj === 'globe' ? 'globe' : 'mercator';
      state.projection = next;
      syncControlsDom();
      applyAllToMap();
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-om-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const raw = btn.dataset.omPreset as MapPreset | undefined;
      state.preset = raw && ['auto', 'shoal', 'ink-sea', 'blueprint', 'mono'].includes(raw) ? raw : 'auto';
      syncControlsDom();
      applyAllToMap();
    });
  });

  const bathyToggle = document.getElementById('om-opt-bathy') as HTMLInputElement | null;
  bathyToggle?.addEventListener('change', () => {
    state.bathymetry = bathyToggle.checked;
    applyAllToMap();
  });

  const gratToggle = document.getElementById('om-opt-graticule') as HTMLInputElement | null;
  gratToggle?.addEventListener('change', () => {
    state.graticule = gratToggle.checked;
    applyAllToMap();
  });

  document.querySelectorAll<HTMLButtonElement>('[data-om-weather]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const raw = (btn.dataset.omWeather || 'off') as WeatherMode;
      const next: WeatherMode = ['off', 'wind-gfs', 'wind-ascat', 'currents'].includes(raw) ? raw : 'off';
      state.weather = next;
      syncControlsDom();
      void weatherOverlay?.setMode(next);
    });
  });

  syncControlsDom();
}

export function attachCartographicChrome(
  map: MapLibreMap,
  theme: MapTheme,
  options: { fallback: boolean }
): void {
  const shell = document.getElementById('opportunity-map');
  const mapHost = document.getElementById('om-map');
  currentBaseUrl = shell?.dataset.base || '/';
  currentTheme = theme;

  if (currentMap !== map && mapHost) {
    weatherOverlay?.detach();
    weatherOverlay = new OceanWeatherOverlay({
      baseUrl: currentBaseUrl,
      onMeta: updateWeatherHudMeta,
      onProbe: updateWeatherProbe
    });
    weatherOverlay.attach(map, mapHost, isDarkVisual());
    currentMap = map;
  }

  bindControlsOnce();

  if (!options.fallback) {
    harmonizeCartoBasemap(map, theme, { insertOfflineLand: true, preset: state.preset });
  }
  applyCartographicChrome(map, currentBaseUrl, theme, {
    bathymetry: state.bathymetry,
    graticule: state.graticule,
    preset: state.preset
  });
  try {
    map.setProjection({ type: state.projection });
  } catch {}
  weatherOverlay?.setTheme(isDarkVisual());
}
