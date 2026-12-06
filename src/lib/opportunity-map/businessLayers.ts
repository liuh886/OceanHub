import type { Feature, FeatureCollection, Geometry } from 'geojson';
import type { LayerSpecification } from 'maplibre-gl';
import type { SupabaseRepositoryOptions } from './supabaseRepository';

export interface BusinessLayer {
  layerId: string;
  titleZh: string;
  titleEn: string;
  geometryType: 'point' | 'line' | 'polygon' | 'mixed';
  style: { color?: string; opacity?: number; width?: number; radius?: number };
  defaultVisible: boolean;
  minZoom: number;
  maxZoom: number;
  visibility: string;
  reviewStatus: string;
}
export interface BusinessFeature {
  featureId: string;
  layerId: string;
  geometry: Geometry;
  properties: Record<string, unknown>;
  sourceId?: string | null;
  visibility: string;
  reviewStatus: string;
  isSample: boolean;
}
const camel = <T>(row: Record<string, unknown>): T => Object.fromEntries(
  Object.entries(row).map(([key, value]) => [key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()), value])
) as T;

export function createBusinessLayerRepository(options: SupabaseRepositoryOptions) {
  const base = new URL(options.url);
  if (base.protocol !== 'https:' || !options.publishableKey.startsWith('sb_publishable_')) throw new Error('Invalid layer project configuration');
  const visible: Record<string, string> = options.accessToken ? {} : { visibility: 'eq.public' };
  async function rows<T>(table: string, select: string, filters: Record<string, string> = {}): Promise<T[]> {
    const all: T[] = [];
    for (let offset = 0; offset < 10000; offset += 1000) {
      const url = new URL(`/rest/v1/${table}`, base);
      url.search = new URLSearchParams({ select, order: table === 'om_layers' ? 'layer_id.asc' : 'feature_id.asc',
        limit: '1000', offset: String(offset), ...visible, ...filters }).toString();
      const response = await (options.fetcher ?? fetch)(url, {
        headers: { apikey: options.publishableKey, Accept: 'application/json',
          ...(options.accessToken ? { Authorization: `Bearer ${options.accessToken}` } : {}) },
        credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000)
      });
      if (!response.ok) throw new Error(`图层读取失败 (${response.status})`);
      const page: unknown = await response.json();
      if (!Array.isArray(page)) throw new Error('Unexpected layer response');
      all.push(...page.map(row => camel<T>(row)));
      if (page.length < 1000) return all;
    }
    throw new Error('图层数据量超过本次读取上限，请缩小图层范围');
  }
  return {
    async listLayers(): Promise<BusinessLayer[]> {
      return (await rows<BusinessLayer>('om_layers', 'layer_id,title_zh,title_en,geometry_type,style,default_visible,min_zoom,max_zoom,visibility,review_status',
        { review_status: 'eq.reviewed' }))
        .filter(layer => /^[a-z][a-z0-9_-]{0,63}$/.test(layer.layerId) && layer.reviewStatus === 'reviewed');
    },
    async listFeatures(layerId: string): Promise<BusinessFeature[]> {
      if (!/^[a-z][a-z0-9_-]{0,63}$/.test(layerId)) throw new Error('Invalid layer ID');
      return (await rows<BusinessFeature>('om_map_features', 'feature_id,layer_id,geometry,properties,visibility,review_status,source_id,is_sample',
        { layer_id: `eq.${layerId}`, review_status: 'eq.reviewed', is_sample: 'eq.false' }))
        .filter(feature => feature.reviewStatus === 'reviewed' && feature.isSample === false && feature.layerId === layerId && validGeometry(feature.geometry));
    }
  };
}

function validGeometry(geometry: Geometry | null): geometry is Geometry {
  if (!geometry || !['Point', 'MultiPoint', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon'].includes(geometry.type)) return false;
  let positions = 0;
  const scan = (value: unknown): boolean => {
    if (!Array.isArray(value) || !value.length) return false;
    if (typeof value[0] === 'number') {
      positions++;
      return positions <= 100000 && value.length >= 2 && Number.isFinite(value[0]) && Number.isFinite(value[1])
        && Math.abs(value[0]) <= 180 && Math.abs(value[1]) <= 90;
    }
    return value.every(scan);
  };
  return 'coordinates' in geometry && scan(geometry.coordinates);
}

export const businessSourceId = (id: string) => `om-business-${id}`;
export const businessLayerIds = (id: string) => ['fill', 'line', 'point'].map(kind => `${businessSourceId(id)}-${kind}`);

export function businessFeatureCollection(features: BusinessFeature[], layer: BusinessLayer): FeatureCollection {
  return { type: 'FeatureCollection', features: features.filter(feature => validGeometry(feature.geometry)).map(feature => ({
    type: 'Feature', id: feature.featureId, geometry: feature.geometry,
    properties: { layerId: layer.layerId, layerTitle: layer.titleZh || layer.titleEn || layer.layerId,
      title: String(feature.properties?.title ?? feature.properties?.name ?? layer.titleZh ?? layer.layerId).slice(0, 500),
      sourceName: String(feature.properties?.sourceName ?? feature.properties?.source_name ?? '来源未注明').slice(0, 500) }
  } as Feature)) };
}

export function businessMapLayers(layer: BusinessLayer): LayerSpecification[] {
  const color = /^#[a-fA-F0-9]{6}$/.test(layer.style?.color ?? '') ? layer.style.color! : '#a78bfa';
  const bounded = (value: unknown, fallback: number, max: number) => typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(max, value)) : fallback;
  const minzoom = bounded(layer.minZoom, 0, 22);
  const maxzoom = Math.max(minzoom, bounded(layer.maxZoom, 22, 24));
  const ids = businessLayerIds(layer.layerId);
  const source = businessSourceId(layer.layerId);
  const opacity = bounded(layer.style?.opacity, 0.7, 1);
  return [
    { id: ids[0], type: 'fill', source, minzoom, maxzoom, filter: ['==', ['geometry-type'], 'Polygon'],
      paint: { 'fill-color': color, 'fill-opacity': opacity * 0.45 } },
    { id: ids[1], type: 'line', source, minzoom, maxzoom, filter: ['in', ['geometry-type'], ['literal', ['LineString', 'Polygon']]],
      paint: { 'line-color': color, 'line-opacity': opacity, 'line-width': bounded(layer.style?.width, 2, 12) } },
    { id: ids[2], type: 'circle', source, minzoom, maxzoom, filter: ['==', ['geometry-type'], 'Point'],
      paint: { 'circle-color': color, 'circle-opacity': opacity, 'circle-radius': bounded(layer.style?.radius, 5, 20),
        'circle-stroke-color': '#0f172a', 'circle-stroke-width': 1 } }
  ];
}
