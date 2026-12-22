#!/usr/bin/env node
/**
 * Pure unit/contract checks for the internal intel production delivery:
 * bundle -> reserved oc-intel-* layers/features -> validation -> reconstruction.
 * Synthetic data only; no files written, no network, no database.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanFeatures, cleanLayer } from '../supabase/functions/_shared/data-validation.mjs';
import {
  INTEL_PROD_LAYER_IDS,
  buildIntelBundleFromLayerFeatures,
  buildIntelImportLayers,
  companyColor,
  createIntelLayerSpecs,
  intelBundleCounts
} from '../src/lib/opportunity-map/intelLayers.ts';

const bundle = {
  schema_version: 'oceanhub.intel_map_bundle.v1',
  audience: 'internal_full',
  generated_at: '2026-12-22T00:00:00+00:00',
  kb_generated_at: '2026-12-22T08:00:00+08:00',
  kb_schema_version: 1.2,
  source_ledger_ref: 'Synthetic test ledger',
  layer_company_events: [
    {
      event_id: 'EVT-TEST-01',
      company: 'TGS',
      is_self_benchmark: false,
      is_tier2_tracker: false,
      status: 'confirmed',
      date: '2026-12-22',
      title: 'Synthetic event',
      event_type: 'contract_award',
      region: 'Europe',
      location: 'Synthetic basin',
      lat: 52.05,
      lng: 4.95,
      geo_precision: 'basin',
      client: 'Synthetic client',
      vessels: 'Synthetic Vessel',
      specs: '3D',
      summary: 'Event summary',
      signal: 'Signal',
      source: '[S-TEST]',
      source_file: '_竞争对手/TGS.md'
    }
  ],
  layer_fleet_activity: [
    {
      id: 'FLT-TEST-01',
      company: 'TGS',
      entity_role: 'competitor',
      vessels: ['Synthetic Vessel'],
      vessel_role: 'streamer',
      status: 'active',
      region: 'Europe',
      country: 'Netherlands',
      basin_or_field: 'Synthetic basin',
      client: 'Synthetic client',
      survey_type: '3D',
      area_sqkm: 100,
      window: '2026-12',
      lat: 52.1,
      lon: 5.0,
      source_file: '_竞争对手/TGS.md',
      source_id: 'S-TEST'
    }
  ],
  layer_market_opportunities: [
    {
      opp_id: 'OPP-TEST-01',
      opp_type: 'active_tender',
      status: 'active',
      priority: 'P0',
      title: 'Synthetic market opportunity',
      region: 'Europe',
      country: 'Netherlands',
      location: 'Synthetic block',
      lat: 52.15,
      lng: 5.05,
      geo_precision: 'basin',
      agency: 'Synthetic agency',
      survey_type: '2D',
      area_sqkm: '200',
      budget_usd_m: '12.5',
      window: '2027',
      deadline: '2027-03-01',
      summary: 'Market summary',
      bgp_angle: 'BGP angle',
      source: '[S-TEST]',
      source_file: '_区域市场/Europe.md'
    }
  ],
  fleet_tracks_30d: {
    window_days: 30,
    standby_threshold_days: 28,
    standby_rule: 'No AIS update for >28 days => suspected_standby',
    generated_at: '2026-12-22T00:00:00+00:00',
    source: 'synthetic',
    vessels: [
      {
        vessel_key: 'synthetic-active',
        name: 'Synthetic Active',
        company: 'TGS',
        entity_role: 'competitor',
        vessel_role: 'streamer',
        status: 'active',
        activity_status: 'active',
        last_seen_age_days: 0.2,
        imo: '9000001',
        mmsi: '123456789',
        flag: 'NL',
        vessel_type: 'Research Vessel',
        latest_position: {
          observed_at: '2026-12-21T23:00:00+00:00',
          lat: 52.2,
          lon: 5.0,
          sog: 5,
          cog: 90,
          source_provider: 'test',
          source_url: null,
          within_window: true
        },
        track: { type: 'MultiLineString', coordinates: [[[4.8, 52.0], [4.9, 52.1], [5.0, 52.2]]] },
        window_point_count: 3,
        first_seen_in_window: '2026-12-21T20:00:00+00:00',
        last_seen_in_window: '2026-12-21T23:00:00+00:00',
        collect_status: 'ok'
      },
      {
        vessel_key: 'synthetic-standby',
        name: 'Synthetic Standby',
        company: 'TGS',
        entity_role: 'competitor',
        vessel_role: 'obn',
        status: 'active',
        activity_status: 'suspected_standby',
        last_seen_age_days: 30.5,
        imo: '9000002',
        mmsi: '123456780',
        flag: 'NL',
        vessel_type: 'Research Vessel',
        latest_position: {
          observed_at: '2026-11-21T12:00:00+00:00',
          lat: 52.4,
          lon: 5.2,
          sog: 0,
          cog: 0,
          source_provider: 'test',
          source_url: null,
          within_window: true
        },
        track: { type: 'MultiLineString', coordinates: [[[5.1, 52.3], [5.2, 52.4]]] },
        window_point_count: 2,
        first_seen_in_window: '2026-11-21T10:00:00+00:00',
        last_seen_in_window: '2026-11-21T12:00:00+00:00',
        collect_status: 'ok'
      }
    ]
  }
};

test('import layers use reserved IDs and pass production validation rules', () => {
  const layers = buildIntelImportLayers(bundle);
  assert.equal(layers.length, 5);
  const byId = new Map(layers.map((entry) => [entry.layer.layerId, entry]));
  assert.deepEqual(new Set(byId.keys()), new Set(Object.values(INTEL_PROD_LAYER_IDS)));

  const expectedCounts = {
    [INTEL_PROD_LAYER_IDS.companyEvents]: 1,
    [INTEL_PROD_LAYER_IDS.fleetActivity]: 1,
    [INTEL_PROD_LAYER_IDS.aisTracks]: 2,
    [INTEL_PROD_LAYER_IDS.aisLatest]: 2,
    [INTEL_PROD_LAYER_IDS.market]: 1
  };
  for (const [layerId, count] of Object.entries(expectedCounts)) {
    const entry = byId.get(layerId);
    assert.ok(entry, `missing layer ${layerId}`);
    assert.equal(entry.features.length, count, `feature count for ${layerId}`);
    const cleaned = cleanLayer(entry.layer);
    assert.equal(cleaned.layer_id, layerId);
    assert.equal(cleaned.visibility, 'internal');
    assert.equal(cleaned.review_status, 'pending_review');
    const validated = cleanFeatures(layerId, entry.features, entry.layer.geometryType);
    assert.equal(validated.length, count);
    assert.ok(validated.every((row) => row.visibility === 'internal'));
    for (const feature of entry.features) {
      assert.ok(JSON.stringify(feature.properties).length <= 10000, `properties too large for ${feature.id}`);
    }
  }
  const trackEntry = byId.get(INTEL_PROD_LAYER_IDS.aisTracks);
  assert.equal(trackEntry.layer.geometryType, 'line');
  assert.ok(trackEntry.features.every((feature) => feature.geometry.type === 'MultiLineString'));
  assert.ok(trackEntry.features.every((feature) => feature.properties.intelKind === 'ais_track'));
});

test('layer features reconstruct the original intel bundle shape and counts', () => {
  const layers = buildIntelImportLayers(bundle);
  const byLayer = Object.fromEntries(layers.map((entry) => [entry.layer.layerId, entry.features]));
  const rebuilt = buildIntelBundleFromLayerFeatures(byLayer);
  assert.ok(rebuilt);
  const originalCounts = intelBundleCounts(bundle);
  const rebuiltCounts = intelBundleCounts(rebuilt);
  assert.deepEqual(rebuiltCounts, originalCounts);
  assert.equal(rebuiltCounts.events, 1);
  assert.equal(rebuiltCounts.fleetActivities, 1);
  assert.equal(rebuiltCounts.marketOpportunities, 1);
  assert.equal(rebuiltCounts.mappedMarket, 1);
  assert.equal(rebuiltCounts.trackedVessels, 2);
  assert.equal(rebuiltCounts.standbyVessels, 1);
  assert.equal(rebuiltCounts.trackPoints, 5);
  assert.equal(rebuiltCounts.windowDays, 30);
  assert.equal(rebuiltCounts.standbyThresholdDays, 28);

  const event = rebuilt.layer_company_events[0];
  assert.equal(event.event_id, 'EVT-TEST-01');
  assert.equal(event.lng, 4.95);
  assert.equal(event.lat, 52.05);
  assert.equal('intelKind' in event, false);
  assert.equal('intel_meta' in event, false);

  const market = rebuilt.layer_market_opportunities[0];
  assert.equal(market.opp_id, 'OPP-TEST-01');
  assert.equal(market.lng, 5.05);
  assert.equal('intelKind' in market, false);

  const vessels = rebuilt.fleet_tracks_30d.vessels;
  assert.equal(vessels.length, 2);
  assert.equal(vessels[0].vessel_key, 'synthetic-active');
  assert.equal(vessels[0].track.type, 'MultiLineString');
  assert.equal(vessels[0].track.coordinates[0].length, 3);
  assert.equal(vessels[0].latest_position.lon, 5.0);
  assert.equal(vessels[1].vessel_key, 'synthetic-standby');
  assert.equal(vessels[1].activity_status, 'suspected_standby');
  assert.equal(vessels[1].latest_position.lat, 52.4);
  assert.equal(rebuilt.fleet_tracks_30d.standby_rule, 'No AIS update for >28 days => suspected_standby');
  assert.equal(rebuilt.generated_at, '2026-12-22T00:00:00+00:00');
  assert.equal(rebuilt.kb_schema_version, 1.2);
});

test('empty/partial layer payloads are handled without inventing coordinates', () => {
  const partial = {
    schema_version: 'oceanhub.intel_map_bundle.v1',
    layer_company_events: [
      { event_id: 'EVT-NULL', company: 'TGS', date: '2026-12-22', title: 'No coordinates', lat: null, lng: null }
    ],
    layer_fleet_activity: [],
    layer_market_opportunities: [],
    fleet_tracks_30d: null
  };
  const layers = buildIntelImportLayers(partial);
  assert.equal(layers.find((entry) => entry.layer.layerId === INTEL_PROD_LAYER_IDS.companyEvents).features.length, 0);
  const rebuilt = buildIntelBundleFromLayerFeatures(Object.fromEntries(layers.map((entry) => [entry.layer.layerId, entry.features])));
  assert.equal(rebuilt, null);
});

test('a vessel without track or latest geometry survives production round-trip', () => {
  const partial = {
    ...bundle,
    fleet_tracks_30d: {
      ...bundle.fleet_tracks_30d,
      vessels: [
        ...bundle.fleet_tracks_30d.vessels,
        {
          vessel_key: 'synthetic-unlocated',
          name: 'Synthetic Unlocated',
          company: 'TGS',
          entity_role: 'competitor',
          vessel_role: 'obsm',
          status: 'active',
          activity_status: 'unknown',
          last_seen_age_days: null,
          latest_position: null,
          track: null,
          window_point_count: 0,
          first_seen_in_window: null,
          last_seen_in_window: null,
          collect_status: 'no_position'
        }
      ]
    }
  };
  const layers = buildIntelImportLayers(partial);
  const eventLayer = layers.find((entry) => entry.layer.layerId === INTEL_PROD_LAYER_IDS.companyEvents);
  assert.equal(eventLayer.features[0].properties.intel_meta.unlocated_vessels.length, 1);
  const byLayer = Object.fromEntries(layers.map((entry) => [entry.layer.layerId, entry.features]));
  const rebuilt = buildIntelBundleFromLayerFeatures(byLayer);
  assert.ok(rebuilt);
  const vessels = rebuilt.fleet_tracks_30d.vessels;
  assert.equal(vessels.length, 3);
  const unlocated = vessels.find((vessel) => vessel.vessel_key === 'synthetic-unlocated');
  assert.ok(unlocated, 'unlocated vessel metadata must survive');
  assert.equal(unlocated.collect_status, 'no_position');
  assert.equal(unlocated.track, null);
  assert.equal(intelBundleCounts(rebuilt).trackedVessels, intelBundleCounts(partial).trackedVessels);
});

test('company colors are assigned dynamically from runtime company strings', () => {
  const colors = ['Acme Offshore', 'Beta Surveys', 'Acme Offshore'].map((name) => companyColor(name));
  assert.match(colors[0], /^#[0-9a-f]{6}$/);
  assert.equal(colors[0], colors[2]);
  assert.match(companyColor(''), /^#[0-9a-f]{6}$/);
  const specs = createIntelLayerSpecs(bundle);
  assert.equal(specs.length, 6);
});
