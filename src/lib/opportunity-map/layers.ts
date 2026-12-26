/**
 * GeoJSON builders and MapLibre layer definitions for the Opportunity Map.
 *
 * The module keeps three data sources separate:
 *  - `om-countries`   Natural Earth polygons joined to country profiles
 *  - `om-opportunities` clustered point opportunities (exact/approx only)
 *  - `om-country-bubbles` country-confidence aggregates drawn at centroids
 *
 * Country geometry is parsed once; filtering only replaces properties/source
 * data so the map is not rebuilt.
 */
import { feature } from 'topojson-client';
import countriesTopo from 'world-atlas/countries-110m.json';
import type {
  ExpressionSpecification,
  FilterSpecification,
  LayerSpecification
} from 'maplibre-gl';
import type { Feature, FeatureCollection, Geometry, Point } from 'geojson';
import type { GeometryCollection, Topology } from 'topojson-specification';
import {
  CATEGORY_FAMILY,
  FAMILY_ICON_IDS,
  LIFECYCLE_COLORS,
  MARKET_STAGE_COLORS,
  MARKET_STAGE_FILL_OPACITY,
  SIZE_TIER_RADIUS,
  type CategoryFamily
} from './constants';
import type {
  CountryAggregate,
  DisplayStatus,
  Lifecycle,
  LocationConfidence,
  MapDataset,
  MapIndexRecord,
  MarketStage,
  SizeTier
} from './types';
import type { MapTheme } from './mapStyle';

export const COUNTRY_SOURCE_ID = 'om-countries';
export const OPPORTUNITY_SOURCE_ID = 'om-opportunities';
export const BUBBLE_SOURCE_ID = 'om-country-bubbles';

export const COUNTRY_HIT_LAYER = 'om-country-hit';
export const COUNTRY_FILL_STAGE_LAYER = 'om-country-fill-stage';
export const COUNTRY_FILL_DENSITY_LAYER = 'om-country-fill-density';
export const COUNTRY_OUTLINE_LAYER = 'om-country-outline';
export const COUNTRY_SELECTED_LAYER = 'om-country-selected';
export const BUBBLE_CIRCLE_LAYER = 'om-country-bubble-circle';
export const BUBBLE_LABEL_LAYER = 'om-country-bubble-label';
export const OPPORTUNITY_CLUSTER_LAYER = 'om-opp-cluster';
export const OPPORTUNITY_CLUSTER_COUNT_LAYER = 'om-opp-cluster-count';
export const OPPORTUNITY_CLOSING_LAYER = 'om-opp-closing';
export const OPPORTUNITY_POINT_LAYER = 'om-opp-point';
export const OPPORTUNITY_SELECTED_LAYER = 'om-opp-selected';

export const OPPORTUNITY_LAYER_IDS = [
  OPPORTUNITY_CLUSTER_LAYER,
  OPPORTUNITY_CLUSTER_COUNT_LAYER,
  OPPORTUNITY_CLOSING_LAYER,
  OPPORTUNITY_POINT_LAYER,
  OPPORTUNITY_SELECTED_LAYER
] as const;

export const BUBBLE_LAYER_IDS = [BUBBLE_CIRCLE_LAYER, BUBBLE_LABEL_LAYER] as const;

const TEXT_FONT = ['Montserrat SemiBold', 'Open Sans Bold', 'Noto Sans Regular'];
const SELECTED_FALLBACK = '__om_none__';

const DENSITY_FILL_STOPS = {
  low: '#7fb5bc',
  medium: '#2c8391',
  high: '#0b5e68'
} as const;

const ICON_SIZE_BY_TIER: Record<SizeTier, number> = {
  S: 0.34,
  M: 0.45,
  L: 0.58,
  XL: 0.76
};

export interface CountryFeatureProperties {
  isoNumeric: string;
  countryCode: string;
  nameZh: string;
  nameEn: string;
  marketStage: MarketStage;
  count: number;
  valueUsd: number;
  closingSoon: number;
}

export type CountryFeature = Feature<Geometry, CountryFeatureProperties>;

export interface OpportunityFeatureProperties {
  publicRef: string;
  title: string;
  countryCode: string;
  category: string;
  family: CategoryFamily;
  sizeTier: SizeTier | null;
  lifecycle: Lifecycle;
  displayStatus: DisplayStatus;
  confidence: LocationConfidence;
}

export type OpportunityFeature = Feature<Point, OpportunityFeatureProperties>;

export interface BubbleFeatureProperties {
  countryCode: string;
  nameZh: string;
  nameEn: string;
  count: number;
  valueUsd: number;
  closingSoon: number;
}

export type BubbleFeature = Feature<Point, BubbleFeatureProperties>;

type WorldTopology = Topology<{ countries: GeometryCollection }>;

const worldTopology = countriesTopo as unknown as WorldTopology;
const worldFeatures = feature<{ name?: string }>(worldTopology, worldTopology.objects.countries) as unknown as FeatureCollection<
  Geometry,
  { name?: string }
>;

// TopoJSON joins some rings across ±180° (Fiji and eastern Russia).
// Keep successive vertices in the nearest world copy so the closing edges
// don't draw horizontal lines across unrelated countries on a flat map.
for (const country of worldFeatures.features) {
  const { geometry } = country;
  if (country.properties.name === 'Antarctica') continue; // polar cap spans the full world
  const polygons = geometry.type === 'MultiPolygon' ? geometry.coordinates
    : geometry.type === 'Polygon' ? [geometry.coordinates] : [];
  for (const polygon of polygons) for (const ring of polygon) {
    let previous = ring[0][0];
    for (const point of ring) {
      point[0] += 360 * Math.round((previous - point[0]) / 360);
      previous = point[0];
    }
  }
}

function expr(value: unknown): ExpressionSpecification {
  return value as ExpressionSpecification;
}

function filter(value: unknown): FilterSpecification {
  return value as FilterSpecification;
}

function matchStrings(property: string, values: Record<string, string>, fallback: string): ExpressionSpecification {
  const pairs: string[] = [];
  for (const [key, value] of Object.entries(values)) pairs.push(key, value);
  return expr(['match', ['get', property], ...pairs, fallback]);
}

function matchNumbers(property: string, values: Record<string, number>, fallback: number): ExpressionSpecification {
  const pairs: Array<string | number> = [];
  for (const [key, value] of Object.entries(values)) pairs.push(key, value);
  return expr(['match', ['get', property], ...pairs, fallback]);
}

function eqFilter(property: string, value: string): FilterSpecification {
  return filter(['==', ['get', property], value || SELECTED_FALLBACK]);
}

/** Reusable empty collection for source initialization. */
export const EMPTY_FEATURE_COLLECTION: FeatureCollection<Geometry> = {
  type: 'FeatureCollection',
  features: []
};

/**
 * Parses Natural Earth 110m polygons once and joins each polygon to a country
 * profile by zero-padded ISO numeric id. Features without a profile remain
 * visible as neutral land so the map never looks broken.
 */
export function buildBaseCountryFeatures(dataset: MapDataset): CountryFeature[] {
  const profilesByNumeric = new globalThis.Map<string, MapDataset['countries'][number]>();
  for (const country of dataset.countries) {
    profilesByNumeric.set(country.isoNumeric.padStart(3, '0'), country);
  }

  return worldFeatures.features.map((worldFeature, index) => {
    const isoNumeric = worldFeature.id == null ? '' : String(worldFeature.id).padStart(3, '0');
    const profile = profilesByNumeric.get(isoNumeric);
    const fallbackName = worldFeature.properties?.name ?? '';
    const featureId = isoNumeric || `world-${index}`;

    return {
      type: 'Feature',
      id: featureId,
      geometry: worldFeature.geometry,
      properties: {
        isoNumeric,
        countryCode: profile?.countryCode ?? '',
        nameZh: profile?.nameZh ?? fallbackName,
        nameEn: profile?.nameEn ?? fallbackName,
        marketStage: profile?.marketStage ?? 'none',
        count: 0,
        valueUsd: 0,
        closingSoon: 0
      }
    } satisfies CountryFeature;
  });
}

/** Applies filtered aggregates without rebuilding polygon geometry. */
export function applyCountryAggregates(
  features: CountryFeature[],
  aggregates: Map<string, CountryAggregate>
): FeatureCollection<Geometry, CountryFeatureProperties> {
  return {
    type: 'FeatureCollection',
    features: features.map((countryFeature) => {
      const aggregate = aggregates.get(countryFeature.properties.countryCode);
      return {
        ...countryFeature,
        properties: {
          ...countryFeature.properties,
          marketStage: aggregate?.marketStage ?? countryFeature.properties.marketStage,
          count: aggregate?.opportunityCount ?? 0,
          valueUsd: aggregate?.knownValueUsd ?? 0,
          closingSoon: aggregate?.closingSoonCount ?? 0
        }
      } satisfies CountryFeature;
    })
  };
}

/**
 * Only exact/approx records become points. Country-confidence records must not
 * invent coordinates; they are rendered by `buildBubbleFeatures` instead.
 */
export function buildOpportunityFeatures(
  records: MapIndexRecord[]
): FeatureCollection<Point, OpportunityFeatureProperties> {
  const features: Array<OpportunityFeature> = [];

  for (const record of records) {
    if (record.locationConfidence === 'country') continue;
    if (record.lat == null || record.lon == null) continue;

    features.push({
      type: 'Feature',
      id: record.publicRef,
      geometry: { type: 'Point', coordinates: [record.lon, record.lat] },
      properties: {
        publicRef: record.publicRef,
        title: record.title,
        countryCode: record.countryCode,
        category: record.businessCategory,
        family: CATEGORY_FAMILY[record.businessCategory],
        sizeTier: record.sizeTier,
        lifecycle: record.lifecycle,
        displayStatus: record.displayStatus,
        confidence: record.locationConfidence
      }
    });
  }

  return { type: 'FeatureCollection', features };
}

/** Aggregates country-confidence records at the country centroid. */
export function buildBubbleFeatures(
  dataset: MapDataset,
  records: MapIndexRecord[]
): FeatureCollection<Point, BubbleFeatureProperties> {
  const totals = new globalThis.Map<
    string,
    { count: number; valueUsd: number; closingSoon: number }
  >();

  for (const record of records) {
    if (record.locationConfidence !== 'country') continue;
    const current = totals.get(record.countryCode) ?? { count: 0, valueUsd: 0, closingSoon: 0 };
    current.count += 1;
    current.valueUsd += record.valueUsdEst ?? 0;
    if (record.displayStatus === 'closing_soon') current.closingSoon += 1;
    totals.set(record.countryCode, current);
  }

  const features: Array<BubbleFeature> = [];
  for (const country of dataset.countries) {
    const total = totals.get(country.countryCode);
    if (!total) continue;

    features.push({
      type: 'Feature',
      // Match the country source id so hover feature-state applies to the
      // country polygon as well as the bubble. Click handling still reads the
      // `countryCode` property.
      id: country.isoNumeric,
      geometry: {
        type: 'Point',
        coordinates: [country.centroidLon, country.centroidLat]
      },
      properties: {
        countryCode: country.countryCode,
        nameZh: country.nameZh,
        nameEn: country.nameEn,
        count: total.count,
        valueUsd: total.valueUsd,
        closingSoon: total.closingSoon
      }
    });
  }

  return { type: 'FeatureCollection', features };
}

function stageFillColorExpression(): ExpressionSpecification {
  return matchStrings('marketStage', MARKET_STAGE_COLORS, MARKET_STAGE_COLORS.none);
}

function stageFillOpacityExpression(): ExpressionSpecification {
  return expr([
    'match',
    ['get', 'marketStage'],
    'core',
    MARKET_STAGE_FILL_OPACITY.core,
    'active',
    MARKET_STAGE_FILL_OPACITY.active,
    'emerging',
    MARKET_STAGE_FILL_OPACITY.emerging,
    'watch',
    MARKET_STAGE_FILL_OPACITY.watch,
    'none',
    MARKET_STAGE_FILL_OPACITY.none,
    MARKET_STAGE_FILL_OPACITY.none
  ]);
}

function densityFillColorExpression(): ExpressionSpecification {
  return expr([
    'step',
    ['get', 'count'],
    'rgba(34, 211, 238, 0)',
    1,
    DENSITY_FILL_STOPS.low,
    3,
    DENSITY_FILL_STOPS.medium,
    6,
    DENSITY_FILL_STOPS.high
  ]);
}

function densityFillOpacityExpression(): ExpressionSpecification {
  return expr(['step', ['get', 'count'], 0, 1, 0.24, 3, 0.34, 6, 0.44]);
}

function ringRadiusExpression(): ExpressionSpecification {
  return expr([
    'match',
    ['get', 'sizeTier'],
    'S',
    SIZE_TIER_RADIUS.S + 5,
    'M',
    SIZE_TIER_RADIUS.M + 5,
    'L',
    SIZE_TIER_RADIUS.L + 5,
    'XL',
    SIZE_TIER_RADIUS.XL + 5,
    SIZE_TIER_RADIUS.M + 5
  ]);
}

function selectedRingRadiusExpression(): ExpressionSpecification {
  return expr([
    'match',
    ['get', 'sizeTier'],
    'S',
    SIZE_TIER_RADIUS.S + 8,
    'M',
    SIZE_TIER_RADIUS.M + 8,
    'L',
    SIZE_TIER_RADIUS.L + 8,
    'XL',
    SIZE_TIER_RADIUS.XL + 8,
    SIZE_TIER_RADIUS.M + 8
  ]);
}

function countryOutlineLayers(theme: MapTheme): LayerSpecification[] {
  const baseColor = theme === 'light' ? '#64748b' : '#94a3b8';
  const hoverColor = theme === 'light' ? '#0f172a' : '#f8fafc';
  const selectedColor = theme === 'light' ? '#0e7490' : '#22d3ee';
  const hovered = expr(['boolean', ['feature-state', 'hover'], false]);

  return [
    {
      id: COUNTRY_OUTLINE_LAYER,
      type: 'line',
      source: COUNTRY_SOURCE_ID,
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': expr(['case', hovered, hoverColor, baseColor]),
        'line-width': expr(['case', hovered, 1.7, 0.6]),
        'line-opacity': expr(['case', hovered, 0.95, 0.55])
      }
    },
    {
      id: COUNTRY_SELECTED_LAYER,
      type: 'line',
      source: COUNTRY_SOURCE_ID,
      filter: eqFilter('countryCode', ''),
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': selectedColor,
        'line-width': 2.5,
        'line-opacity': 0.95
      }
    }
  ];
}

/** Country fill/outline/selection layers. Both fill modes coexist; visibility is toggled. */
export function createCountryLayers(theme: MapTheme): LayerSpecification[] {
  return [
    {
      id: COUNTRY_HIT_LAYER,
      type: 'fill',
      source: COUNTRY_SOURCE_ID,
      paint: {
        'fill-color': theme === 'light' ? '#0f172a' : '#f8fafc',
        'fill-opacity': 0.01
      }
    },
    {
      id: COUNTRY_FILL_STAGE_LAYER,
      type: 'fill',
      source: COUNTRY_SOURCE_ID,
      paint: {
        'fill-color': stageFillColorExpression(),
        'fill-opacity': stageFillOpacityExpression()
      }
    },
    {
      id: COUNTRY_FILL_DENSITY_LAYER,
      type: 'fill',
      source: COUNTRY_SOURCE_ID,
      paint: {
        'fill-color': densityFillColorExpression(),
        'fill-opacity': densityFillOpacityExpression()
      }
    },
    ...countryOutlineLayers(theme)
  ];
}

/** Country bubble layers for records that only have country-level location.
 * Styled as restrained Ink-Sea/Chart-Shoal outline badges instead of neon purple dots. */
export function createBubbleLayers(theme: MapTheme): LayerSpecification[] {
  const fillColor = theme === 'light' ? '#EFEBE1' : '#13263B';
  const strokeColor = theme === 'light' ? '#0B5E68' : '#38D2C6';
  const labelColor = theme === 'light' ? '#1B2430' : '#E8F1F8';

  return [
    {
      id: BUBBLE_CIRCLE_LAYER,
      type: 'circle',
      source: BUBBLE_SOURCE_ID,
      paint: {
        'circle-color': fillColor,
        'circle-opacity': 0.92,
        'circle-radius': expr(['step', ['get', 'count'], 10, 2, 13, 5, 17, 10, 22]),
        'circle-stroke-color': strokeColor,
        'circle-stroke-width': 1.6
      }
    },
    {
      id: BUBBLE_LABEL_LAYER,
      type: 'symbol',
      source: BUBBLE_SOURCE_ID,
      layout: {
        'text-field': expr(['to-string', ['get', 'count']]),
        'text-font': TEXT_FONT,
        'text-size': 11,
        'text-allow-overlap': true,
        'text-ignore-placement': true
      },
      paint: {
        'text-color': labelColor
      }
    }
  ];
}

/** Cluster + point + selection layers for mappable opportunities. */
export function createOpportunityLayers(theme: MapTheme): LayerSpecification[] {
  const clusterColor = theme === 'light' ? '#0B5E68' : '#4DA3FF';
  const clusterStroke = theme === 'light' ? '#FFFFFF' : '#06101B';
  const clusterText = theme === 'light' ? '#FFFFFF' : '#06101B';
  const selectedColor = theme === 'light' ? '#1B2430' : '#E8F1F8';

  return [
    {
      id: OPPORTUNITY_CLUSTER_LAYER,
      type: 'circle',
      source: OPPORTUNITY_SOURCE_ID,
      filter: filter(['has', 'point_count']),
      paint: {
        'circle-color': clusterColor,
        'circle-opacity': 0.92,
        'circle-radius': expr(['step', ['get', 'point_count'], 15, 10, 20, 50, 26]),
        'circle-stroke-color': clusterStroke,
        'circle-stroke-width': 1.6
      }
    },
    {
      id: OPPORTUNITY_CLUSTER_COUNT_LAYER,
      type: 'symbol',
      source: OPPORTUNITY_SOURCE_ID,
      filter: filter(['has', 'point_count']),
      layout: {
        'text-field': expr(['to-string', ['get', 'point_count_abbreviated']]),
        'text-font': TEXT_FONT,
        'text-size': expr(['step', ['get', 'point_count'], 11, 10, 12, 50, 13]),
        'text-allow-overlap': true,
        'text-ignore-placement': true
      },
      paint: {
        'text-color': clusterText
      }
    },
    {
      id: OPPORTUNITY_CLOSING_LAYER,
      type: 'circle',
      source: OPPORTUNITY_SOURCE_ID,
      filter: filter(['==', ['get', 'displayStatus'], 'closing_soon']),
      paint: {
        'circle-color': 'rgba(0, 0, 0, 0)',
        'circle-radius': ringRadiusExpression(),
        'circle-stroke-color': LIFECYCLE_COLORS.closing_soon,
        'circle-stroke-width': 2,
        'circle-opacity': 1
      }
    },
    {
      id: OPPORTUNITY_POINT_LAYER,
      type: 'symbol',
      source: OPPORTUNITY_SOURCE_ID,
      filter: filter(['!', ['has', 'point_count']]),
      layout: {
        'icon-image': matchStrings('family', FAMILY_ICON_IDS, FAMILY_ICON_IDS.other),
        'icon-size': matchNumbers('sizeTier', ICON_SIZE_BY_TIER, ICON_SIZE_BY_TIER.M),
        'icon-allow-overlap': true,
        'icon-ignore-placement': true
      },
      paint: {
        'icon-color': matchStrings('lifecycle', LIFECYCLE_COLORS, LIFECYCLE_COLORS.identified),
        'icon-opacity': expr(['match', ['get', 'confidence'], 'approx', 0.72, 1])
      }
    },
    {
      id: OPPORTUNITY_SELECTED_LAYER,
      type: 'circle',
      source: OPPORTUNITY_SOURCE_ID,
      filter: eqFilter('publicRef', ''),
      paint: {
        'circle-color': 'rgba(0, 0, 0, 0)',
        'circle-radius': selectedRingRadiusExpression(),
        'circle-stroke-color': selectedColor,
        'circle-stroke-width': 2.4,
        'circle-opacity': 1
      }
    }
  ];
}

/** Filter that highlights the selected country, or nothing when null. */
export function selectedCountryFilter(countryCode: string | null): FilterSpecification {
  return eqFilter('countryCode', countryCode ?? '');
}

/** Filter that highlights the selected opportunity, or nothing when null. */
export function selectedOpportunityFilter(publicRef: string | null): FilterSpecification {
  return eqFilter('publicRef', publicRef ?? '');
}
