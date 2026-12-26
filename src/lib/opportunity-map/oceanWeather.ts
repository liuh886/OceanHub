/**
 * OceanHub Ocean Weather & Vector Field Overlay (Windy-style).
 *
 * Adapted from Storytelling-map's `windy-field.js` (7d98e66) for MapLibre GL JS:
 *   - Lazy-loads `ocean-data/vector-fields/manifest.json` + lossless RGBA PNGs
 *     (`atlas-vector-field-v1`: R=u, G=v, B=255 valid / 0 masked) only when the
 *     user turns on wind or currents. Zero bytes fetched and zero RAF loops
 *     when disabled.
 *   - Renders two cooperating HiDPI Canvas2D layers inside the MapLibre host
 *     container: an OKLab perceptual speed heatmap (0.25x buffer upscaled) and
 *     decay-trail streamline particles with wind vs currents personalities.
 *   - Supports automatic regional LOD switching (China Seas, North Sea, Persian
 *     Gulf), both 2D Mercator and 3D Globe projections, live cursor readout,
 *     and `prefers-reduced-motion` static prewarm.
 */
import type { Map as MapLibreMap } from 'maplibre-gl';

export type WeatherMode = 'off' | 'wind-gfs' | 'wind-ascat' | 'currents';

interface FieldSlice {
  id?: string;
  label?: { zh?: string; en?: string };
  minZoom?: number;
  file: string;
  bounds: [number, number, number, number];
  width: number;
  height: number;
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  resolutionDeg?: number;
  sourceTime?: string;
  units?: string;
  attribution?: string;
}

interface FieldSpec {
  kind: 'wind' | 'currents';
  label?: { zh?: string; en?: string };
  global: FieldSlice;
  regions?: FieldSlice[];
}

interface VectorManifest {
  format: string;
  generatedAt?: string;
  fields: Record<string, FieldSpec>;
}

interface DecodedGrid {
  slice: FieldSlice;
  width: number;
  height: number;
  u: Float32Array;
  v: Float32Array;
  valid: Uint8Array;
}

interface ColorStop {
  v: number;
  hex: string;
  alphaDark: number;
  alphaLight: number;
}

interface OklabStop {
  v: number;
  L: number;
  a: number;
  b: number;
  alphaDark: number;
  alphaLight: number;
}

interface Particle {
  lon: number;
  lat: number;
  age: number;
  maxAge: number;
}

export interface WeatherProbe {
  mode: Exclude<WeatherMode, 'off'>;
  speed: number;
  knots: number;
  beaufort?: number;
  bearingDeg: number;
  cardinal: string;
  units: string;
  sourceTime?: string;
  regionLabel?: string;
  attribution?: string;
}

const MAX_DPR = 2;
const HEAT_SCALE = 4;
const REDUCED_MOTION_TICKS = 38;
const WIND_MAX_SPEED = 30;
const CURRENTS_MAX_SPEED = 1.2;
const CARDINALS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
const BEAUFORT = [0.3, 1.6, 3.4, 5.5, 8.0, 10.8, 13.9, 17.2, 20.8, 24.5, 28.5, 32.7];

const WIND_STOPS: ColorStop[] = [
  { v: 0, hex: '#1d3f7a', alphaDark: 0.24, alphaLight: 0.16 },
  { v: 4, hex: '#1f8fa8', alphaDark: 0.3, alphaLight: 0.22 },
  { v: 8, hex: '#2bc48a', alphaDark: 0.36, alphaLight: 0.28 },
  { v: 13, hex: '#e6b938', alphaDark: 0.42, alphaLight: 0.34 },
  { v: 18, hex: '#ee6c2e', alphaDark: 0.46, alphaLight: 0.38 },
  { v: 25, hex: '#c82d8e', alphaDark: 0.5, alphaLight: 0.42 },
  { v: 30, hex: '#8a2be2', alphaDark: 0.5, alphaLight: 0.42 }
];

const CURRENTS_STOPS: ColorStop[] = [
  { v: 0, hex: '#0b1e3d', alphaDark: 0.2, alphaLight: 0.12 },
  { v: 0.12, hex: '#164b9a', alphaDark: 0.26, alphaLight: 0.18 },
  { v: 0.3, hex: '#08a9d6', alphaDark: 0.34, alphaLight: 0.25 },
  { v: 0.55, hex: '#2ee0b8', alphaDark: 0.42, alphaLight: 0.32 },
  { v: 0.95, hex: '#f6d465', alphaDark: 0.49, alphaLight: 0.39 },
  { v: 1.2, hex: '#fff1a8', alphaDark: 0.52, alphaLight: 0.42 }
];

const WIND_PARTICLE_DARK = 'rgba(232, 246, 255, 0.78)';
const WIND_PARTICLE_LIGHT = 'rgba(18, 72, 92, 0.66)';
const CURRENTS_PARTICLE_DARK = 'rgba(130, 244, 232, 0.78)';
const CURRENTS_PARTICLE_LIGHT = 'rgba(10, 108, 118, 0.68)';

function hexToRgb(hex: string): [number, number, number] {
  const c = hex.replace('#', '');
  const n = Number.parseInt(c, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function srgbToLin(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
function linToSrgb(c: number): number {
  const x = Math.max(0, Math.min(1, c));
  return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
}
function toOklab(stops: ColorStop[]): OklabStop[] {
  return stops.map((st) => {
    const [r, g, b] = hexToRgb(st.hex);
    const lr = srgbToLin(r / 255);
    const lg = srgbToLin(g / 255);
    const lb = srgbToLin(b / 255);
    const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
    const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
    const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
    return {
      v: st.v,
      L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
      alphaDark: st.alphaDark,
      alphaLight: st.alphaLight
    };
  });
}

const WIND_OKLAB = toOklab(WIND_STOPS);
const CURRENTS_OKLAB = toOklab(CURRENTS_STOPS);

function sampleRamp(speed: number, stops: OklabStop[], dark: boolean): [number, number, number, number] {
  let lo = stops[0];
  let hi = stops[stops.length - 1];
  if (speed <= lo.v) hi = lo;
  else if (speed >= hi.v) lo = hi;
  else {
    for (let i = 0; i < stops.length - 1; i += 1) {
      if (speed >= stops[i].v && speed <= stops[i + 1].v) {
        lo = stops[i];
        hi = stops[i + 1];
        break;
      }
    }
  }
  const t = hi.v > lo.v ? (speed - lo.v) / (hi.v - lo.v) : 0;
  const L = lo.L + (hi.L - lo.L) * t;
  const a = lo.a + (hi.a - lo.a) * t;
  const b = lo.b + (hi.b - lo.b) * t;
  const alpha = (dark ? lo.alphaDark + (hi.alphaDark - lo.alphaDark) * t : lo.alphaLight + (hi.alphaLight - lo.alphaLight) * t);

  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const r = Math.round(linToSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s) * 255);
  const g = Math.round(linToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s) * 255);
  // Fixed OKLab blue-channel matrix coeff matching storytelling-map 2a7699c.
  const bl = Math.round(linToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s) * 255);
  return [r, g, bl, Math.round(alpha * 255)];
}

export function legendGradientCss(mode: Exclude<WeatherMode, 'off'>): string {
  const stops = mode === 'currents' ? CURRENTS_STOPS : WIND_STOPS;
  const max = mode === 'currents' ? CURRENTS_MAX_SPEED : WIND_MAX_SPEED;
  return `linear-gradient(90deg, ${stops.map((s) => `${s.hex} ${Math.round((s.v / max) * 100)}%`).join(', ')})`;
}

function beaufortOf(ms: number): number {
  for (let i = 0; i < BEAUFORT.length; i += 1) {
    if (ms < BEAUFORT[i]) return i;
  }
  return 12;
}

function cardinalOf(deg: number): string {
  const norm = ((deg % 360) + 360) % 360;
  return CARDINALS[Math.round(norm / 45) % 8];
}

function decodePngToGrid(img: HTMLImageElement, slice: FieldSlice): DecodedGrid {
  const w = img.naturalWidth || slice.width;
  const h = img.naturalHeight || slice.height;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas2D context unavailable for vector field decoding.');
  ctx.drawImage(img, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  const u = new Float32Array(w * h);
  const v = new Float32Array(w * h);
  const valid = new Uint8Array(w * h);
  const uSpan = slice.uMax - slice.uMin;
  const vSpan = slice.vMax - slice.vMin;
  for (let i = 0; i < w * h; i += 1) {
    const p = i * 4;
    if (data[p + 2] > 127) {
      valid[i] = 1;
      u[i] = slice.uMin + (data[p] / 255) * uSpan;
      v[i] = slice.vMin + (data[p + 1] / 255) * vSpan;
    }
  }
  return { slice, width: w, height: h, u, v, valid };
}

function sampleGrid(grid: DecodedGrid, lon: number, lat: number): [number, number] | null {
  const [west, south, east, north] = grid.slice.bounds;
  let wrappedLon = lon;
  if (east - west >= 359) {
    while (wrappedLon < -180) wrappedLon += 360;
    while (wrappedLon > 180) wrappedLon -= 360;
  }
  if (wrappedLon < west || wrappedLon > east || lat < south || lat > north) return null;
  const x = ((wrappedLon - west) / (east - west)) * (grid.width - 1);
  const y = ((north - lat) / (north - south)) * (grid.height - 1);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(grid.width - 1, x0 + 1);
  const y1 = Math.min(grid.height - 1, y0 + 1);
  const fx = x - x0;
  const fy = y - y0;
  const i00 = y0 * grid.width + x0;
  const i10 = y0 * grid.width + x1;
  const i01 = y1 * grid.width + x0;
  const i11 = y1 * grid.width + x1;
  if (!grid.valid[i00] || !grid.valid[i10] || !grid.valid[i01] || !grid.valid[i11]) return null;
  const u = (grid.u[i00] * (1 - fx) + grid.u[i10] * fx) * (1 - fy) + (grid.u[i01] * (1 - fx) + grid.u[i11] * fx) * fy;
  const v = (grid.v[i00] * (1 - fx) + grid.v[i10] * fx) * (1 - fy) + (grid.v[i01] * (1 - fx) + grid.v[i11] * fx) * fy;
  return [u, v];
}

function globeVisible(map: MapLibreMap, lon: number, lat: number): boolean {
  const proj = map.getProjection?.();
  if (!proj || proj.type !== 'globe') return true;
  const c = map.getCenter();
  const d2r = Math.PI / 180;
  const lat1 = c.lat * d2r;
  const lat2 = lat * d2r;
  const dLon = (lon - c.lng) * d2r;
  const cos = Math.sin(lat1) * Math.sin(lat2) + Math.cos(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return cos > 0.04;
}

export class OceanWeatherOverlay {
  private map: MapLibreMap | null = null;
  private host: HTMLElement | null = null;
  private baseUrl: string;
  private mode: WeatherMode = 'off';
  private dark = false;
  private manifest: VectorManifest | null = null;
  private gridCache = new Map<string, DecodedGrid>();
  private heatCanvas: HTMLCanvasElement;
  private heatOff: HTMLCanvasElement;
  private particleCanvas: HTMLCanvasElement;
  private particles: Particle[] = [];
  private rafId: number | null = null;
  private width = 0;
  private height = 0;
  private activeGrid: DecodedGrid | null = null;
  private globalGrid: DecodedGrid | null = null;
  private onMeta?: (meta: { label: string; sourceTime?: string; attribution?: string; mode: WeatherMode } | null) => void;
  private onProbe?: (probe: WeatherProbe | null) => void;
  private reducedMotion = false;
  private moving = false;

  constructor(options: {
    baseUrl: string;
    onMeta?: (meta: { label: string; sourceTime?: string; attribution?: string; mode: WeatherMode } | null) => void;
    onProbe?: (probe: WeatherProbe | null) => void;
  }) {
    this.baseUrl = options.baseUrl.endsWith('/') ? options.baseUrl : `${options.baseUrl}/`;
    this.onMeta = options.onMeta;
    this.onProbe = options.onProbe;
    this.heatCanvas = document.createElement('canvas');
    this.heatCanvas.className = 'om-weather-canvas om-weather-heat';
    this.heatOff = document.createElement('canvas');
    this.particleCanvas = document.createElement('canvas');
    this.particleCanvas.className = 'om-weather-canvas om-weather-particles';
    this.reducedMotion = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  attach(map: MapLibreMap, host: HTMLElement, dark: boolean): void {
    this.map = map;
    this.host = host;
    this.dark = dark;
    this.heatCanvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:2;opacity:0;transition:opacity 200ms ease;';
    this.particleCanvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:3;opacity:0;transition:opacity 200ms ease;';
    host.append(this.heatCanvas, this.particleCanvas);
    this.resize();
    map.on('resize', this.handleResize);
    map.on('movestart', this.handleMoveStart);
    map.on('moveend', this.handleMoveEnd);
    map.on('mousemove', this.handleMouseMove);
    map.on('mouseout', this.handleMouseOut);
    if (this.mode !== 'off') void this.activate(this.mode);
  }

  detach(): void {
    this.stopLoop();
    if (this.map) {
      this.map.off('resize', this.handleResize);
      this.map.off('movestart', this.handleMoveStart);
      this.map.off('moveend', this.handleMoveEnd);
      this.map.off('mousemove', this.handleMouseMove);
      this.map.off('mouseout', this.handleMouseOut);
    }
    this.heatCanvas.remove();
    this.particleCanvas.remove();
    this.map = null;
    this.host = null;
  }

  setTheme(dark: boolean): void {
    if (this.dark === dark) return;
    this.dark = dark;
    if (this.mode !== 'off' && this.activeGrid) {
      this.renderHeatmap();
      this.clearParticles();
      if (this.reducedMotion) this.prewarmStatic();
    }
  }

  async setMode(mode: WeatherMode): Promise<void> {
    this.mode = mode;
    if (mode === 'off') {
      this.stopLoop();
      this.heatCanvas.style.opacity = '0';
      this.particleCanvas.style.opacity = '0';
      this.activeGrid = null;
      this.onMeta?.(null);
      this.onProbe?.(null);
      return;
    }
    await this.activate(mode);
  }

  getMode(): WeatherMode {
    return this.mode;
  }

  private async ensureManifest(): Promise<VectorManifest> {
    if (this.manifest) return this.manifest;
    const res = await fetch(`${this.baseUrl}ocean-data/vector-fields/manifest.json`, { cache: 'force-cache' });
    if (!res.ok) throw new Error(`Vector field manifest unavailable (${res.status}).`);
    this.manifest = (await res.json()) as VectorManifest;
    return this.manifest;
  }

  private async loadGrid(slice: FieldSlice): Promise<DecodedGrid> {
    const cached = this.gridCache.get(slice.file);
    if (cached) return cached;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error(`Failed to load vector field ${slice.file}`));
      img.src = `${this.baseUrl}ocean-data/vector-fields/${slice.file}`;
    });
    const grid = decodePngToGrid(img, slice);
    this.gridCache.set(slice.file, grid);
    return grid;
  }

  private pickRegion(spec: FieldSpec): FieldSlice {
    if (!this.map || !spec.regions?.length) return spec.global;
    const zoom = this.map.getZoom();
    const c = this.map.getCenter();
    for (const r of spec.regions) {
      const [w, s, e, n] = r.bounds;
      if (zoom >= (r.minZoom ?? 3.2) && c.lng >= w && c.lng <= e && c.lat >= s && c.lat <= n) {
        return r;
      }
    }
    return spec.global;
  }

  private async activate(mode: Exclude<WeatherMode, 'off'>): Promise<void> {
    if (!this.map) return;
    const manifest = await this.ensureManifest();
    const spec = manifest.fields[mode];
    if (!spec) return;
    this.globalGrid = await this.loadGrid(spec.global);
    const chosen = this.pickRegion(spec);
    this.activeGrid = chosen === spec.global ? this.globalGrid : await this.loadGrid(chosen);
    if (this.mode !== mode) return;

    this.resize();
    this.renderHeatmap();
    this.seedParticles();
    this.heatCanvas.style.opacity = '1';
    this.particleCanvas.style.opacity = '1';
    const label = chosen.label?.zh || spec.label?.zh || mode;
    this.onMeta?.({
      mode,
      label,
      sourceTime: chosen.sourceTime || manifest.generatedAt,
      attribution: chosen.attribution
    });

    if (this.reducedMotion) {
      this.stopLoop();
      this.prewarmStatic();
    } else {
      this.startLoop();
    }
  }

  private handleResize = (): void => {
    this.resize();
    if (this.mode !== 'off' && this.activeGrid) {
      this.renderHeatmap();
      this.seedParticles();
      if (this.reducedMotion) this.prewarmStatic();
    }
  };

  private handleMoveStart = (): void => {
    this.moving = true;
    if (this.mode !== 'off') {
      this.clearParticles();
      this.heatCanvas.style.opacity = '0.35';
    }
  };

  private handleMoveEnd = (): void => {
    this.moving = false;
    if (this.mode === 'off' || !this.manifest) return;
    const spec = this.manifest.fields[this.mode];
    if (!spec) return;
    const chosen = this.pickRegion(spec);
    void (chosen.file === this.activeGrid?.slice.file
      ? Promise.resolve(this.activeGrid)
      : this.loadGrid(chosen)
    ).then((grid) => {
      if (!grid || this.mode === 'off') return;
      this.activeGrid = grid;
      this.renderHeatmap();
      this.seedParticles();
      this.heatCanvas.style.opacity = '1';
      this.onMeta?.({
        mode: this.mode,
        label: chosen.label?.zh || spec.label?.zh || this.mode,
        sourceTime: chosen.sourceTime || this.manifest?.generatedAt,
        attribution: chosen.attribution
      });
      if (this.reducedMotion) this.prewarmStatic();
    });
  };

  private handleMouseMove = (ev: { lngLat: { lng: number; lat: number } }): void => {
    if (this.mode === 'off' || !this.activeGrid || !this.onProbe) return;
    const vec = sampleGrid(this.activeGrid, ev.lngLat.lng, ev.lngLat.lat)
      || (this.globalGrid && this.globalGrid !== this.activeGrid ? sampleGrid(this.globalGrid, ev.lngLat.lng, ev.lngLat.lat) : null);
    if (!vec) {
      this.onProbe(null);
      return;
    }
    const [u, v] = vec;
    const speed = Math.hypot(u, v);
    const bearingDeg = ((Math.atan2(u, v) * 180) / Math.PI + 360) % 360;
    const isCurrents = this.mode === 'currents';
    this.onProbe({
      mode: this.mode,
      speed,
      knots: speed * 1.943844,
      beaufort: isCurrents ? undefined : beaufortOf(speed),
      bearingDeg,
      cardinal: cardinalOf(bearingDeg),
      units: this.activeGrid.slice.units || 'm/s',
      sourceTime: this.activeGrid.slice.sourceTime,
      regionLabel: this.activeGrid.slice.label?.zh,
      attribution: this.activeGrid.slice.attribution
    });
  };

  private handleMouseOut = (): void => {
    this.onProbe?.(null);
  };

  private resize(): void {
    if (!this.host) return;
    const rect = this.host.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
    this.width = w;
    this.height = h;
    this.heatCanvas.width = Math.round(w * dpr);
    this.heatCanvas.height = Math.round(h * dpr);
    this.particleCanvas.width = Math.round(w * dpr);
    this.particleCanvas.height = Math.round(h * dpr);
    const pCtx = this.particleCanvas.getContext('2d');
    pCtx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private sampleActive(lon: number, lat: number): [number, number] | null {
    if (this.activeGrid) {
      const hit = sampleGrid(this.activeGrid, lon, lat);
      if (hit) return hit;
    }
    if (this.globalGrid && this.globalGrid !== this.activeGrid) {
      return sampleGrid(this.globalGrid, lon, lat);
    }
    return null;
  }

  private renderHeatmap(): void {
    if (!this.map || !this.activeGrid || this.width <= 0 || this.height <= 0) return;
    const hw = Math.max(24, Math.round(this.width / HEAT_SCALE));
    const hh = Math.max(24, Math.round(this.height / HEAT_SCALE));
    this.heatOff.width = hw;
    this.heatOff.height = hh;
    const octx = this.heatOff.getContext('2d');
    if (!octx) return;
    const imgData = octx.createImageData(hw, hh);
    const buf = imgData.data;
    const stops = this.mode === 'currents' ? CURRENTS_OKLAB : WIND_OKLAB;
    const isGlobe = this.map.getProjection?.()?.type === 'globe';
    for (let y = 0; y < hh; y += 1) {
      const sy = (y + 0.5) * (this.height / hh);
      for (let x = 0; x < hw; x += 1) {
        const sx = (x + 0.5) * (this.width / hw);
        const ll = this.map.unproject([sx, sy]);
        if (!Number.isFinite(ll.lng) || !Number.isFinite(ll.lat) || Math.abs(ll.lat) > 85) continue;
        if (isGlobe) {
          if (!globeVisible(this.map, ll.lng, ll.lat)) continue;
          // Reject sky pixels outside the globe sphere (MapLibre clamps unproject to the horizon).
          const rt = this.map.project([ll.lng, ll.lat]);
          if (!Number.isFinite(rt.x) || !Number.isFinite(rt.y) || Math.hypot(rt.x - sx, rt.y - sy) > 2.5) continue;
        }
        const vec = this.sampleActive(ll.lng, ll.lat);
        if (!vec) continue;
        const spd = Math.hypot(vec[0], vec[1]);
        const [r, g, b, a] = sampleRamp(spd, stops, this.dark);
        const idx = (y * hw + x) * 4;
        buf[idx] = r;
        buf[idx + 1] = g;
        buf[idx + 2] = b;
        buf[idx + 3] = a;
      }
    }
    octx.putImageData(imgData, 0, 0);
    const ctx = this.heatCanvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, this.heatCanvas.width, this.heatCanvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.heatOff, 0, 0, this.heatCanvas.width, this.heatCanvas.height);
  }

  private randomParticle(): Particle {
    if (!this.map) return { lon: 0, lat: 0, age: 0, maxAge: 60 };
    const sx = Math.random() * this.width;
    const sy = Math.random() * this.height;
    const ll = this.map.unproject([sx, sy]);
    return {
      lon: Math.max(-180, Math.min(180, ll.lng)),
      lat: Math.max(-80, Math.min(80, ll.lat)),
      age: Math.floor(Math.random() * 60),
      maxAge: 55 + Math.floor(Math.random() * 55)
    };
  }

  private seedParticles(): void {
    const count = this.mode === 'currents' ? 950 : 1400;
    this.particles = Array.from({ length: count }, () => this.randomParticle());
    this.clearParticles();
  }

  private clearParticles(): void {
    const ctx = this.particleCanvas.getContext('2d');
    ctx?.clearRect(0, 0, this.width, this.height);
  }

  private stepParticles(): void {
    if (!this.map || this.moving || this.mode === 'off') return;
    const ctx = this.particleCanvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.globalCompositeOperation = 'destination-in';
    ctx.fillStyle = this.mode === 'currents' ? 'rgba(0,0,0,0.92)' : 'rgba(0,0,0,0.90)';
    ctx.fillRect(0, 0, this.width, this.height);
    ctx.restore();

    const isCurrents = this.mode === 'currents';
    const zoom = this.map.getZoom();
    const scale = isCurrents ? 0.42 / Math.max(1, 2 ** (zoom - 2) * 0.45) : 0.055 / Math.max(1, 2 ** (zoom - 2) * 0.45);
    ctx.lineWidth = isCurrents ? 1.35 : 1.05;
    ctx.lineCap = 'round';
    ctx.strokeStyle = isCurrents
      ? (this.dark ? CURRENTS_PARTICLE_DARK : CURRENTS_PARTICLE_LIGHT)
      : (this.dark ? WIND_PARTICLE_DARK : WIND_PARTICLE_LIGHT);

    ctx.beginPath();
    for (let i = 0; i < this.particles.length; i += 1) {
      const p = this.particles[i];
      p.age += 1;
      if (p.age > p.maxAge) {
        this.particles[i] = this.randomParticle();
        continue;
      }
      if (!globeVisible(this.map, p.lon, p.lat)) {
        this.particles[i] = this.randomParticle();
        continue;
      }
      const vec = this.sampleActive(p.lon, p.lat);
      if (!vec) {
        this.particles[i] = this.randomParticle();
        continue;
      }
      const cosLat = Math.max(0.25, Math.cos((p.lat * Math.PI) / 180));
      const nextLon = p.lon + (vec[0] * scale) / cosLat;
      const nextLat = p.lat + vec[1] * scale;
      if (Math.abs(nextLat) > 82 || Math.abs(nextLon - p.lon) > 15) {
        this.particles[i] = this.randomParticle();
        continue;
      }
      const pt0 = this.map.project([p.lon, p.lat]);
      const pt1 = this.map.project([nextLon, nextLat]);
      if (
        pt0.x >= -20 && pt0.x <= this.width + 20 &&
        pt0.y >= -20 && pt0.y <= this.height + 20 &&
        Math.hypot(pt1.x - pt0.x, pt1.y - pt0.y) < 40
      ) {
        ctx.moveTo(pt0.x, pt0.y);
        ctx.lineTo(pt1.x, pt1.y);
      }
      p.lon = nextLon > 180 ? nextLon - 360 : nextLon < -180 ? nextLon + 360 : nextLon;
      p.lat = nextLat;
    }
    ctx.stroke();
  }

  private prewarmStatic(): void {
    this.clearParticles();
    for (let i = 0; i < REDUCED_MOTION_TICKS; i += 1) this.stepParticles();
  }

  private startLoop(): void {
    this.stopLoop();
    const tick = () => {
      if (this.mode === 'off') return;
      this.stepParticles();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }
}
