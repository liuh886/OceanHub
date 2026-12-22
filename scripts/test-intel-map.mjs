#!/usr/bin/env node
/**
 * Browser regression for the internal-only intelligence map (3 layers).
 *
 * Uses a synthetic private bundle in a temporary directory + the local loopback
 * bundle server + Astro preview. No real internal data, no network, no writes
 * outside the temp directory.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { preview } from 'astro';
import { chromium } from 'playwright';
import { cleanFeatures } from '../supabase/functions/_shared/data-validation.mjs';
import {
  INTEL_SOURCE_IDS,
  buildIntelFeatureCollections,
  buildIntelImportLayers
} from '../src/lib/opportunity-map/intelLayers.ts';
import {
  VESSEL_GAP_HOURS,
  buildVesselTimeline,
  extractVesselTrackSegments
} from '../src/lib/opportunity-map/vesselTimeline.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function readSourceFeatures(page, sourceId) {
  return page.evaluate(async (id) => {
    const map = window.__opportunityMap?.getMap?.();
    const source = map?.getSource?.(id);
    if (!source) return null;
    const data = typeof source.getData === 'function' ? await source.getData() : source.serialize?.().data;
    const features = Array.isArray(data?.features) ? data.features : [];
    return features.map((feature) => ({
      id: feature.id,
      geometry: feature.geometry,
      properties: feature.properties ?? {}
    }));
  }, sourceId);
}

function assertFiniteCoordinates(features, label) {
  const finitePositions = (value) => {
    if (!Array.isArray(value)) return false;
    if (value.length >= 2 && value.every((entry) => typeof entry === 'number')) {
      return value.every(Number.isFinite);
    }
    return value.length > 0 && value.every(finitePositions);
  };
  for (const feature of features) {
    assert.ok(
      feature.geometry && finitePositions(feature.geometry.coordinates),
      `${label}: invalid coordinates for ${feature.id}`
    );
  }
}

async function waitUrl(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function clickMapVessel(page, lngLat) {
  const [lon, lat] = lngLat;
  await page.evaluate(([lng, lat]) => {
    const map = window.__opportunityMap.getMap();
    map.jumpTo({ center: [lng, lat], zoom: 9 });
  }, [lon, lat]);
  await page.waitForTimeout(700);
  await page.evaluate(([lng, lat]) => {
    const map = window.__opportunityMap.getMap();
    const native = map.getNativeMap();
    const point = map.project([lng, lat]);
    native.fire('click', { point, lngLat: { lng, lat } });
  }, [lon, lat]);
}

async function readVesselTimeline(page) {
  return page.evaluate(() => {
    const root = document.getElementById('om-vessel-timeline');
    if (!root) return null;
    const buttons = [...root.querySelectorAll('[data-om-vessel-range]')];
    return {
      vesselKey: root.dataset.vesselKey,
      range: root.dataset.range,
      status: root.dataset.status,
      stale: root.dataset.stale,
      noSignal: root.dataset.noSignal,
      inWindow: root.dataset.inWindow,
      outOfWindow: root.dataset.outOfWindow,
      segmentCount: root.dataset.segmentCount,
      gapCount: root.dataset.gapCount,
      pointCount: root.dataset.pointCount,
      cutoffPhase: root.dataset.cutoffPhase,
      cutoffRatio: root.dataset.cutoffRatio,
      ranges: buttons.map((button) => button.dataset.omVesselRange),
      pressed: buttons.filter((button) => button.getAttribute('aria-pressed') === 'true').map((button) => button.dataset.omVesselRange),
      slider: document.getElementById('om-vessel-timeline-slider')?.value,
      observedAt: document.getElementById('om-vessel-observed-at')?.textContent,
      cutoff: document.getElementById('om-vessel-timeline-cutoff')?.textContent,
      position: document.getElementById('om-vessel-timeline-position')?.textContent,
      state: document.getElementById('om-vessel-timeline-state')?.textContent,
      gaps: document.getElementById('om-vessel-timeline-gaps')?.textContent,
      bounds: document.getElementById('om-vessel-timeline-bounds')?.textContent,
      cutoffMessage: document.getElementById('om-vessel-timeline-cutoff-message')?.textContent,
      provenance: root.textContent
    };
  });
}

const country = {
  countryCode: 'NL',
  isoNumeric: '528',
  nameZh: '荷兰',
  nameEn: 'Netherlands',
  region: '西欧',
  centroidLat: 52.2,
  centroidLon: 5.3,
  marketStage: 'core',
  summaryZh: '合成测试国家',
  visibility: 'internal',
  mapEnabled: true
};

const opportunityBundle = {
  countries: [country],
  sources: [{ sourceId: 'test-source', sourceType: 'internal', name: 'ITTer', visibility: 'internal' }],
  opportunities: [
    {
      opportunityId: '11111111-1111-5111-8111-111111111111',
      publicRef: 'OH-OPP-2026-9001',
      recordType: 'tender',
      title: '合成测试 ITT 项目',
      summary: '用于三图层回归的合成 ITT 记录。',
      countryCode: 'NL',
      offshoreArea: '测试海域',
      lat: null,
      lon: null,
      locationConfidence: 'country',
      locationNote: null,
      businessCategory: 'geotech_site',
      serviceTypes: ['岩土工程'],
      sizeTier: null,
      sizeSource: 'unknown',
      valueAmount: null,
      valueCurrency: null,
      valueUsdEst: null,
      lifecycle: 'tender',
      displayStatus: 'tender',
      deadlineAt: '2027-06-30T17:00:00+02:00',
      deadlineTimezone: null,
      clientName: '合成业主',
      clientOrgId: null,
      sourceId: 'test-source',
      sourceName: 'ITTer',
      sourceUrl: null,
      sourceRef: null,
      parseConfidence: null,
      reviewStatus: 'pending_review',
      isSample: false,
      visibility: 'internal',
      updatedAt: '2026-12-21T00:00:00+00:00',
      organizations: []
    }
  ],
  organizations: [],
  presence: [],
  intel: []
};

const activeTrack = {
  type: 'MultiLineString',
  // Two segments separated by an exporter >12h gap (synthetic coordinates).
  coordinates: [[[4.8, 52.0], [4.9, 52.1]], [[4.95, 52.15], [5.0, 52.2]]]
};
const standbyTrack = {
  type: 'MultiLineString',
  coordinates: [[[5.1, 52.3], [5.2, 52.4]]]
};
const testNow = Date.now();
const isoAt = (offsetMs) => new Date(testNow + offsetMs).toISOString();
const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;

const intelBundle = {
  schema_version: 'oceanhub.intel_map_bundle.v1',
  audience: 'internal_full',
  generated_at: isoAt(0),
  kb_generated_at: '2026-12-22T00:00:00+08:00',
  kb_schema_version: 1.2,
  source_ledger_ref: '合成测试来源',
  layer_company_events: [
    {
      event_id: 'EVT-TEST-20261222-01',
      company: 'TGS',
      is_self_benchmark: false,
      is_tier2_tracker: false,
      status: 'confirmed',
      date: '2026-12-22',
      title: '合成测试公司事件',
      event_type: 'contract_award',
      region: '西欧',
      location: '测试海域',
      lat: 52.05,
      lng: 4.95,
      geo_precision: 'basin',
      client: '合成业主',
      vessels: 'Synthetic Vessel',
      specs: '3D 测试',
      summary: '事件摘要',
      signal: '事件信号',
      source: '[S-TEST]',
      source_file: '_竞争对手/TGS.md'
    },
    {
      // Same company/title/date as EVT-01, distinct id and location: both are
      // independent events and must both be counted and rendered.
      event_id: 'EVT-TEST-20261222-02',
      company: 'TGS',
      is_self_benchmark: false,
      is_tier2_tracker: false,
      status: 'confirmed',
      date: '2026-12-22',
      title: '合成测试公司事件',
      event_type: 'contract_award',
      region: '西欧',
      location: '测试海域',
      lat: 52.06,
      lng: 4.96,
      geo_precision: 'basin',
      client: '合成业主',
      vessels: 'Synthetic Vessel',
      specs: '3D 测试',
      summary: '事件摘要',
      signal: '事件信号',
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
      region: '西欧',
      country: 'Netherlands',
      basin_or_field: '测试海域',
      client: '合成业主',
      survey_type: '3D 测试',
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
      title: '合成测试市场机会',
      region: '西欧',
      country: 'Netherlands',
      location: '测试区块',
      lat: 52.15,
      lng: 5.05,
      geo_precision: 'basin',
      agency: '合成机构',
      survey_type: '2D 测试',
      area_sqkm: '200',
      budget_usd_m: '12.5',
      window: '2027',
      deadline: '2027-03-01',
      summary: '市场机会摘要',
      bgp_angle: '测试切入角度',
      source: '[S-TEST]',
      source_file: '_区域市场/欧洲.md'
    }
  ],
  fleet_tracks_30d: {
    schema_version: 'oceanhub.fleet_tracks.v1',
    audience: 'internal_full',
    generated_at: isoAt(0),
    window_days: 30,
    standby_threshold_days: 28,
    standby_rule: 'AIS 最近观测超过 28 天未更新 → suspected_standby',
    vessels: [
      {
        vessel_key: 'synthetic-active',
        name: 'Synthetic Active',
        company: 'TGS',
        entity_role: 'competitor',
        vessel_role: 'streamer',
        status: 'active',
        activity_status: 'active',
        last_seen_age_days: 0.04,
        imo: '9000001',
        mmsi: '123456789',
        flag: 'NL',
        vessel_type: 'Research Vessel',
        latest_position: {
          observed_at: isoAt(-HOUR_MS),
          lat: 52.2,
          lon: 5.0,
          sog: 5,
          cog: 90,
          source_provider: 'test',
          source_url: 'https://example.invalid/test',
          within_window: true,
          activity_status: 'active',
          last_seen_age_days: 0.04
        },
        track: activeTrack,
        window_point_count: 4,
        first_seen_in_window: isoAt(-3 * HOUR_MS),
        last_seen_in_window: isoAt(-HOUR_MS),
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
          observed_at: isoAt(-30.5 * DAY_MS),
          lat: 52.4,
          lon: 5.2,
          sog: 0,
          cog: 0,
          source_provider: 'test',
          source_url: 'https://example.invalid/test',
          within_window: true,
          activity_status: 'suspected_standby',
          last_seen_age_days: 30.5
        },
        track: standbyTrack,
        window_point_count: 2,
        first_seen_in_window: isoAt(-30.5 * DAY_MS),
        last_seen_in_window: isoAt(-30.5 * DAY_MS),
        collect_status: 'ok'
      }
    ]
  }
};

async function main() {
  // P3 vessel timeline pure helpers (synthetic vessel, deterministic clock).
  const timelineNow = Date.parse('2026-12-22T00:00:00Z');
  const timelineVessel = {
    vessel_key: 'synthetic-timeline',
    name: 'Synthetic Timeline',
    company: 'TGS',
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
    track: {
      type: 'MultiLineString',
      coordinates: [
        [[4.8, 52.0], [4.9, 52.1]],
        [[4.95, 52.15], [5.0, 52.2]],
        [[5.1, 52.3], [5.2, 52.4]]
      ]
    },
    window_point_count: 6,
    first_seen_in_window: '2026-12-21T20:00:00+00:00',
    last_seen_in_window: '2026-12-21T23:00:00+00:00',
    activity_status: 'active'
  };
  for (const range of ['24h', '7d', '30d']) {
    const model = buildVesselTimeline(timelineVessel, { now: timelineNow, range });
    assert.equal(model.status, 'in-window', `${range}: recent observation must be in window`);
    assert.equal(model.inWindow, true);
    assert.equal(model.outOfWindow, false);
    assert.equal(model.stale, false);
    assert.equal(model.observedAt, '2026-12-21T23:00:00+00:00', 'original observation timestamp must be preserved');
    assert.equal(model.observedAgeHours, 1, 'observed age must be computed from observed_at');
    assert.equal(model.observedAgeDays, 0.04);
    assert.equal(model.segmentCount, 3);
    assert.equal(model.gapCount, 2, 'each >12h segment break is a gap');
    assert.equal(model.gaps[0].thresholdHours, VESSEL_GAP_HOURS);
    assert.deepEqual(model.bounds, { minLon: 4.8, maxLon: 5.2, minLat: 52.0, maxLat: 52.4 });
    assert.equal(model.cutoff.phase, 'at-or-after-latest');
    assert.equal(model.cutoff.nearestKnownObservationAt, '2026-12-21T23:00:00+00:00');
  }
  const beforeCutoff = buildVesselTimeline(timelineVessel, {
    now: timelineNow,
    range: '24h',
    cutoffRatio: 0
  });
  assert.equal(beforeCutoff.cutoff.phase, 'before-observations');
  assert.equal(beforeCutoff.cutoff.nearestKnownObservationAt, null);
  assert.equal(beforeCutoff.cutoff.ratio, 0);
  const midCutoff = buildVesselTimeline(timelineVessel, {
    now: timelineNow,
    range: '24h',
    cutoff: '2026-12-21T21:00:00Z'
  });
  assert.equal(midCutoff.cutoff.phase, 'within-observation-window');
  assert.equal(midCutoff.cutoff.nearestKnownObservationAt, '2026-12-21T20:00:00+00:00');
  assert.match(midCutoff.cutoff.message, /未提供逐点观测时刻/);

  const staleVessel = {
    vessel_key: 'synthetic-stale',
    name: 'Synthetic Stale',
    company: 'TGS',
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
    activity_status: 'suspected_standby'
  };
  for (const range of ['24h', '7d', '30d']) {
    const stale = buildVesselTimeline(staleVessel, { now: timelineNow, range });
    assert.equal(stale.status, 'out-of-window', `${range}: 30.5-day-old observation must be outside range`);
    assert.equal(stale.outOfWindow, true);
    assert.equal(stale.stale, true);
    assert.equal(stale.segmentCount, 0, 'out-of-window slice must not list positions');
    assert.equal(stale.slice.pointCount, 0);
    assert.equal(stale.lastRecord?.lat, 52.4, 'out-of-window shows last record only');
    assert.ok(stale.notices.some((notice) => /窗口|超出/.test(notice)));
    assert.ok(stale.notices.some((notice) => /闲置|停租/.test(notice)));
  }
  const noSignal = buildVesselTimeline(
    { vessel_key: 'synthetic-nosignal', name: 'No Signal', company: 'TGS', latest_position: null, track: null },
    { now: timelineNow, range: '30d' }
  );
  assert.equal(noSignal.status, 'no-signal');
  assert.equal(noSignal.noSignal, true);
  assert.equal(noSignal.observedAt, null);
  assert.equal(noSignal.cutoff.phase, 'no-signal');
  assert.ok(noSignal.notices.some((notice) => /不能据此判断闲置/.test(notice)));

  const partial = buildVesselTimeline(
    {
      ...timelineVessel,
      vessel_key: 'synthetic-partial',
      first_seen_in_window: '2026-12-11T23:00:00+00:00',
      last_seen_in_window: '2026-12-21T23:00:00+00:00'
    },
    { now: timelineNow, range: '24h' }
  );
  assert.equal(partial.status, 'partial');
  assert.equal(partial.pointCountExact, false);
  assert.equal(partial.segmentCount, 3, 'real track points retained without time-based fabrication');
  assert.match(partial.slice.note, /未提供逐点观测时刻/);

  const invalidTrack = extractVesselTrackSegments({
    vessel_key: 'synthetic-invalid-track',
    name: 'Invalid Track',
    company: 'TGS',
    track: {
      type: 'MultiLineString',
      coordinates: [
        [[999, 52.0], [4.0, 95]],
        [[4.1, 52.1], [4.2, Number.NaN], [4.3, 52.2]]
      ]
    }
  });
  assert.equal(invalidTrack.length, 1, 'invalid coordinates must not fabricate a segment');
  assert.deepEqual(invalidTrack[0].coordinates, [[4.1, 52.1], [4.3, 52.2]]);
  console.log('PASS vessel timeline pure helpers: ranges, ages, gaps, bounds, cutoff, stale/no-signal/out-of-window');

  // Missing-coordinate records must never be plotted or fabricated at 0,0.
  const missingCoordsBundle = {
    ...intelBundle,
    layer_company_events: [
      ...intelBundle.layer_company_events,
      { ...intelBundle.layer_company_events[0], event_id: 'EVT-TEST-MISSING-LOC', title: '缺坐标公司事件', lat: null, lng: null }
    ],
    layer_fleet_activity: [
      ...intelBundle.layer_fleet_activity,
      { ...intelBundle.layer_fleet_activity[0], id: 'FLT-TEST-MISSING-LOC', lat: null, lon: null }
    ],
    layer_market_opportunities: [
      ...intelBundle.layer_market_opportunities,
      { ...intelBundle.layer_market_opportunities[0], opp_id: 'OPP-TEST-MISSING-LOC', title: '缺坐标市场机会', lat: null, lng: null }
    ],
    fleet_tracks_30d: {
      ...intelBundle.fleet_tracks_30d,
      vessels: [
        ...intelBundle.fleet_tracks_30d.vessels,
        {
          ...intelBundle.fleet_tracks_30d.vessels[0],
          vessel_key: 'synthetic-missing-position',
          name: 'Synthetic Missing Position',
          latest_position: { ...intelBundle.fleet_tracks_30d.vessels[0].latest_position, lat: null, lon: null },
          track: null,
          window_point_count: 0
        }
      ]
    }
  };
  const missingCollections = buildIntelFeatureCollections(missingCoordsBundle);
  assert.equal(missingCollections[INTEL_SOURCE_IDS.companyEvents].features.length, 2, 'missing-coordinate company event must not be plotted');
  assert.equal(missingCollections[INTEL_SOURCE_IDS.fleetActivity].features.length, 1, 'missing-coordinate fleet activity must not be plotted');
  assert.equal(missingCollections[INTEL_SOURCE_IDS.market].features.length, 1, 'missing-coordinate market opportunity must not be plotted');
  assert.equal(missingCollections[INTEL_SOURCE_IDS.aisLatest].features.length, 2, 'missing-position vessel must not be plotted');
  assert.ok(
    !missingCollections[INTEL_SOURCE_IDS.companyEvents].features.some((feature) => feature.id === 'EVT-TEST-MISSING-LOC'),
    'missing-coordinate event leaked into the source'
  );
  assert.ok(
    !missingCollections[INTEL_SOURCE_IDS.aisLatest].features.some((feature) => feature.properties.vessel_key === 'synthetic-missing-position'),
    'missing-position vessel leaked into latest positions'
  );
  for (const collection of Object.values(missingCollections)) {
    for (const feature of collection.features) {
      const coordinates = feature.geometry.coordinates;
      const flat = [];
      const collect = (value) => {
        if (typeof value === 'number') flat.push(value);
        else if (Array.isArray(value)) value.forEach(collect);
      };
      collect(coordinates);
      assert.ok(flat.length > 0 && flat.every(Number.isFinite), `fabricated or non-finite coordinates for ${feature.id}`);
    }
  }
  for (const entry of buildIntelImportLayers(missingCoordsBundle)) {
    for (const feature of entry.features) {
      assert.ok(
        feature.id !== 'EVT-TEST-MISSING-LOC' && feature.id !== 'FLT-TEST-MISSING-LOC' && feature.id !== 'OPP-TEST-MISSING-LOC',
        `missing-coordinate record imported into ${entry.layer.layerId}`
      );
    }
  }
  console.log('PASS missing-coordinate records are excluded from plotted/imported features');

  const tmp = mkdtempSync(path.join(os.tmpdir(), 'oceanhub-intel-test-'));
  const bundlePort = await freePort();
  const previewPort = await freePort();
  let server;
  let browser;
  let srv;
  try {
    writeFileSync(path.join(tmp, 'opportunity-bundle.json'), JSON.stringify(opportunityBundle));
    writeFileSync(path.join(tmp, 'intel-map-bundle.json'), JSON.stringify(intelBundle));
    server = spawn(process.execPath, [path.join(repoRoot, 'scripts', 'serve-private-opportunity-bundle.mjs')], {
      cwd: repoRoot,
      env: {
        ...process.env,
        OM_BUNDLE_DIR: tmp,
        OM_BUNDLE_PORT: String(bundlePort),
        OM_BUNDLE_ALLOWED_ORIGINS: `http://127.0.0.1:${previewPort},http://localhost:${previewPort}`
      },
      stdio: 'ignore'
    });
    await waitUrl(`http://127.0.0.1:${bundlePort}/intel-map-bundle.json`);
    srv = await preview({ server: { port: previewPort, host: '127.0.0.1' } });
    const base = `http://127.0.0.1:${previewPort}/OceanHub/opportunity-map/`;
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    const requests = [];
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
    page.on('console', (message) => {
      if (message.type() === 'error' && !/carto|WebGL|Failed to load resource|net::ERR|AJAX|ERR_/.test(message.text())) {
        errors.push(`console: ${message.text()}`);
      }
    });
    page.on('request', (request) => requests.push(request.url()));

    await page.goto(`${base}?data=local&bundle=http://127.0.0.1:${bundlePort}/opportunity-bundle.json`, {
      waitUntil: 'domcontentloaded'
    });
    await page.waitForSelector('#opportunity-map[data-ready="true"]', { state: 'attached', timeout: 20000 });
    await page.waitForFunction(() => Boolean(window.__opportunityMap));
    await page.waitForTimeout(1600);

    const ui = await page.evaluate(() => {
      const map = window.__opportunityMap.getMap();
      const layerIds = [
        'om-intel-ais-track-line',
        'om-intel-ais-standby-track',
        'om-intel-market-point',
        'om-intel-fleet-activity-point',
        'om-intel-company-event-point',
        'om-intel-ais-latest-point'
      ];
      return {
        sectionHidden: document.getElementById('om-intel-layers').hidden,
        fleetCount: document.getElementById('om-intel-fleet-count').textContent,
        marketCount: document.getElementById('om-intel-market-count').textContent,
        ittCount: document.getElementById('om-intel-itt-count').textContent,
        fleetMeta: document.getElementById('om-intel-fleet-meta').textContent,
        layers: Object.fromEntries(layerIds.map((id) => [id, Boolean(map?.getLayer?.(id))]))
      };
    });
    assert.equal(ui.sectionHidden, false, 'intel section must be visible in local internal preview');
    assert.equal(ui.fleetCount, '3');
    assert.equal(ui.marketCount, '1');
    assert.equal(ui.ittCount, '1');
    assert.match(ui.fleetMeta, /疑似 standby 1 艘（>28 天未更新）/);
    for (const [layerId, exists] of Object.entries(ui.layers)) {
      assert.equal(exists, true, `missing MapLibre layer ${layerId}`);
    }

    await page.evaluate(() => { window.__qaIntelMap = window.__opportunityMap.getMap(); });
    const localEvents = await readSourceFeatures(page, INTEL_SOURCE_IDS.companyEvents);
    assert.equal(localEvents.length, 2, 'same-name events with distinct IDs must both be plotted');
    assert.deepEqual(
      new Set(localEvents.map((feature) => feature.id)),
      new Set(['EVT-TEST-20261222-01', 'EVT-TEST-20261222-02'])
    );
    assert.ok(localEvents.every((feature) => feature.properties.company === 'TGS' && feature.properties.title === '合成测试公司事件'));
    assertFiniteCoordinates(localEvents, 'local company events');

    const visibility = async (id) => page.evaluate((layerId) => {
      const map = window.__opportunityMap.getMap();
      return map?.getLayoutProperty?.(layerId, 'visibility') ?? 'visible';
    }, id);
    await page.locator('#om-intel-market-toggle').uncheck();
    assert.equal(await visibility('om-intel-market-point'), 'none');
    await page.locator('#om-intel-market-toggle').check();
    assert.equal(await visibility('om-intel-market-point'), 'visible');

    await page.locator('#om-intel-fleet-toggle').uncheck();
    assert.equal(await visibility('om-intel-ais-track-line'), 'none');
    assert.equal(await visibility('om-intel-ais-standby-track'), 'none');
    assert.equal(await visibility('om-intel-ais-latest-point'), 'none');
    assert.equal(await visibility('om-intel-company-event-point'), 'none');
    await page.locator('#om-intel-fleet-toggle').check();
    assert.equal(await visibility('om-intel-ais-standby-track'), 'visible');

    await page.locator('#om-intel-itt-toggle').uncheck();
    const ittHidden = await page.evaluate(() => {
      const map = window.__opportunityMap.getMap();
      const ids = ['om-opp-cluster', 'om-opp-point', 'om-country-bubble-circle'];
      return ids.map((id) => ({ id, exists: Boolean(map?.getLayer?.(id)), visibility: map?.getLayoutProperty?.(id, 'visibility') ?? 'visible' }));
    });
    assert(ittHidden.some((item) => item.exists && item.visibility === 'none'), 'Layer 3 toggle must hide ITT layers');
    await page.locator('#om-intel-itt-toggle').check();
    assert.equal(
      await page.evaluate(() => window.__opportunityMap.getMap() === window.__qaIntelMap),
      true,
      'switching layers must not recreate the map instance'
    );
    assert.deepEqual(errors, [], `browser errors: ${errors.join(' | ')}`);
    console.log('PASS local intel map Layer 1/2/3 counts, standby layer and independent toggles');

    // P3 vessel timeline: selecting an AIS latest position / track opens the
    // existing detail panel with timeline controls, cutoff state and gap info.
    const activeVessel = intelBundle.fleet_tracks_30d.vessels[0];
    const standbyVessel = intelBundle.fleet_tracks_30d.vessels[1];
    await clickMapVessel(page, [activeVessel.latest_position.lon, activeVessel.latest_position.lat]);
    await page.waitForSelector('#om-vessel-timeline[data-vessel-key="synthetic-active"]', { timeout: 5000 });
    const activeTimeline = await readVesselTimeline(page);
    assert.ok(activeTimeline, 'AIS detail must render vessel timeline controls');
    assert.equal(activeTimeline.vesselKey, 'synthetic-active');
    assert.deepEqual(activeTimeline.ranges, ['24h', '7d', '30d']);
    assert.deepEqual(activeTimeline.pressed, ['30d']);
    assert.equal(activeTimeline.range, '30d');
    assert.equal(activeTimeline.status, 'in-window');
    assert.equal(activeTimeline.stale, 'false');
    assert.equal(activeTimeline.inWindow, 'true');
    assert.equal(activeTimeline.outOfWindow, 'false');
    assert.equal(activeTimeline.segmentCount, '2');
    assert.equal(activeTimeline.gapCount, '1');
    assert.equal(activeTimeline.pointCount, '4');
    assert.equal(activeTimeline.slider, '1000');
    assert.equal(activeTimeline.cutoffRatio, '1');
    assert.equal(activeTimeline.cutoffPhase, 'at-or-after-latest');
    assert.equal(activeTimeline.observedAt, activeVessel.latest_position.observed_at);
    assert.match(activeTimeline.state, /窗口内/);
    assert.match(activeTimeline.gaps, /2 段/);
    assert.match(activeTimeline.gaps, /缺口 1 处/);
    assert.match(activeTimeline.gaps, /段 1→段 2/);
    assert.match(activeTimeline.bounds, /4\.8000/);
    assert.match(activeTimeline.bounds, /5\.0000/);
    assert.match(activeTimeline.provenance, /不等同于闲置、停租或未来运力/);

    await page.evaluate(() => {
      const slider = document.getElementById('om-vessel-timeline-slider');
      slider.value = '0';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const beforeCutoffTimeline = await readVesselTimeline(page);
    assert.equal(beforeCutoffTimeline.slider, '0');
    assert.equal(beforeCutoffTimeline.cutoffPhase, 'before-observations');
    assert.equal(beforeCutoffTimeline.cutoffRatio, '0');
    assert.notEqual(beforeCutoffTimeline.cutoff, activeTimeline.cutoff, 'slider must move the timeline cutoff');
    assert.match(beforeCutoffTimeline.cutoffMessage, /早于已知首次观测/);

    await page.locator('#om-vessel-range-24h').click();
    const range24Timeline = await readVesselTimeline(page);
    assert.equal(range24Timeline.range, '24h');
    assert.deepEqual(range24Timeline.pressed, ['24h']);
    assert.equal(range24Timeline.slider, '1000');
    assert.equal(range24Timeline.cutoffPhase, 'at-or-after-latest');
    assert.equal(range24Timeline.status, 'in-window');
    assert.equal(
      await page.evaluate(() => window.__opportunityMap.getMap() === window.__qaIntelMap),
      true,
      'selecting vessel timeline must not recreate the map instance'
    );

    await clickMapVessel(page, [standbyVessel.latest_position.lon, standbyVessel.latest_position.lat]);
    await page.waitForSelector('#om-vessel-timeline[data-vessel-key="synthetic-standby"]', { timeout: 5000 });
    const standbyTimeline = await readVesselTimeline(page);
    assert.equal(standbyTimeline.range, '30d');
    assert.equal(standbyTimeline.status, 'out-of-window');
    assert.equal(standbyTimeline.stale, 'true');
    assert.equal(standbyTimeline.outOfWindow, 'true');
    assert.equal(standbyTimeline.inWindow, 'false');
    assert.equal(standbyTimeline.segmentCount, '0');
    assert.equal(standbyTimeline.gapCount, '0');
    assert.equal(standbyTimeline.observedAt, standbyVessel.latest_position.observed_at);
    assert.match(standbyTimeline.state, /窗口外/);
    assert.match(standbyTimeline.state, /过期/);
    assert.match(standbyTimeline.state, /不补造位置/);
    assert.match(standbyTimeline.bounds, /最后记录坐标/);
    assert.match(standbyTimeline.gaps, /所选范围无轨迹段/);
    assert.match(standbyTimeline.provenance, /不等同于闲置、停租或未来运力/);
    assert.deepEqual(errors, [], `browser errors after vessel timeline: ${errors.join(' | ')}`);
    console.log('PASS vessel timeline detail: controls, cutoff, gap segments, stale/out-of-window and no-idle caveat');

    // Static/public mode must never request or create the internal bundle/layers.
    const staticRequests = [];
    const staticPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    staticPage.on('request', (req) => staticRequests.push(req.url()));
    await staticPage.goto(`${base}?data=static&intel=http://127.0.0.1:${bundlePort}/intel-map-bundle.json`, { waitUntil: 'domcontentloaded' });
    await staticPage.waitForSelector('#opportunity-map[data-ready="true"]', { state: 'attached', timeout: 20000 });
    await staticPage.waitForFunction(() => Boolean(window.__opportunityMap));
    await staticPage.waitForTimeout(600);
    const staticState = await staticPage.evaluate(() => {
      const map = window.__opportunityMap.getMap();
      return {
        sectionHidden: document.getElementById('om-intel-layers').hidden,
        internalLayer: Boolean(map?.getLayer?.('om-intel-ais-latest-point'))
      };
    });
    assert.equal(staticState.sectionHidden, true);
    assert.equal(staticState.internalLayer, false);
    assert.equal(staticRequests.some((url) => new URL(url).pathname.endsWith('/intel-map-bundle.json')), false);
    assert.deepEqual(errors, [], `browser errors after static check: ${errors.join(' | ')}`);
    console.log('PASS static/public mode hides intel section and requests no internal bundle');
    assert(requests.some((url) => url.includes('intel-map-bundle.json')), 'local preview should load intel bundle');

    // Production/live channel: authenticated internal member reads the
    // reserved oc-intel-* layers through existing reviewed om_layers /
    // om_map_features REST tables (mocked here); no bundle URL is requested.
    const prodLayers = buildIntelImportLayers(intelBundle);
    const prodLayerRows = prodLayers.map(({ layer }) => ({
      layer_id: layer.layerId,
      title_zh: layer.titleZh,
      title_en: layer.titleEn,
      geometry_type: layer.geometryType,
      style: layer.style,
      default_visible: layer.defaultVisible,
      min_zoom: layer.minZoom,
      max_zoom: layer.maxZoom,
      visibility: 'internal',
      review_status: 'reviewed'
    }));
    const prodFeatureRows = Object.fromEntries(
      prodLayers.map(({ layer, features }) => [
        layer.layerId,
        cleanFeatures(layer.layerId, features, layer.geometryType).map((row) => ({
          ...row,
          review_status: 'reviewed',
          visibility: 'internal'
        }))
      ])
    );
    const liveContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const livePage = await liveContext.newPage();
    const liveErrors = [];
    const liveRequests = [];
    livePage.on('pageerror', (error) => liveErrors.push(`pageerror: ${error.message}`));
    livePage.on('console', (message) => {
      if (message.type() === 'error' && !/carto|WebGL|Failed to load resource|net::ERR|AJAX|ERR_|account-shell/.test(message.text())) {
        liveErrors.push(`console: ${message.text()}`);
      }
    });
    livePage.on('request', (request) => liveRequests.push(request.url()));
    await livePage.addInitScript(() => {
      window.__qaAuth = {
        user: { id: '00000000-0000-4000-8000-000000000901', email: 'qa@example.invalid' },
        token: 'qa-access-token',
        sessionError: false
      };
      window.HaoAccount = {
        getState: () => ({ user: window.__qaAuth.user, loading: false }),
        getClient: async () => ({
          auth: {
            getSession: async () => {
              if (window.__qaAuth.sessionError) {
                return { data: { session: null }, error: { message: 'session expired' } };
              }
              return {
                data: {
                  session: window.__qaAuth.user ? { access_token: window.__qaAuth.token } : null
                }
              };
            },
            signOut: async () => ({})
          }
        }),
        open() {},
        close() {},
        refresh: async () => ({})
      };
    });
    let failDataRequests = false;
    const authorizedTokens = new Set(['qa-access-token']);
    await livePage.route('https://liuh886.github.io/**', (route) => route.abort());
    await livePage.route('**/rest/v1/**', async (route) => {
      if (failDataRequests) {
        return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
      }
      const target = new URL(route.request().url());
      const table = target.pathname.split('/').pop() ?? '';
      const authorization = route.request().headers().authorization ?? '';
      const token = authorization.replace(/^Bearer\s+/i, '');
      const authorized = authorizedTokens.has(token);
      if (table === 'om_layers') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(authorized ? prodLayerRows : []) });
      }
      if (table === 'om_map_features') {
        const layerId = (target.searchParams.get('layer_id') ?? '').replace(/^eq\./, '');
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(authorized ? (prodFeatureRows[layerId] ?? []) : []) });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    });
    await livePage.goto(`${base}?data=supabase&intel=http://127.0.0.1:${bundlePort}/intel-map-bundle.json`, { waitUntil: 'domcontentloaded' });
    await livePage.waitForSelector('#opportunity-map[data-ready="true"]', { state: 'attached', timeout: 20000 });
    await livePage.waitForFunction(() => Boolean(window.__opportunityMap));
    await livePage.waitForFunction(() => {
      const section = document.getElementById('om-intel-layers');
      return section && section.hidden === false && Boolean(window.__opportunityMap.getMap()?.getLayer?.('om-intel-ais-standby-track'));
    }, null, { timeout: 15000 });
    const liveUi = await livePage.evaluate(() => {
      const map = window.__opportunityMap.getMap();
      return {
        sectionHidden: document.getElementById('om-intel-layers').hidden,
        fleetCount: document.getElementById('om-intel-fleet-count').textContent,
        marketCount: document.getElementById('om-intel-market-count').textContent,
        fleetMeta: document.getElementById('om-intel-fleet-meta').textContent,
        layers: ['om-intel-ais-track-line', 'om-intel-ais-standby-track', 'om-intel-market-point',
          'om-intel-fleet-activity-point', 'om-intel-company-event-point', 'om-intel-ais-latest-point']
          .every((id) => Boolean(map?.getLayer?.(id))),
        businessContainerHidden: document.getElementById('om-business-layers').hidden
      };
    });
    assert.equal(liveUi.sectionHidden, false, 'live intel section should render from authorized layers');
    assert.equal(liveUi.layers, true, 'all intel layers should be installed from production features');
    assert.equal(liveUi.fleetCount, '3');
    assert.equal(liveUi.marketCount, '1');
    assert.match(liveUi.fleetMeta, /疑似 standby 1 艘（>28 天未更新）/);
    assert.equal(liveUi.businessContainerHidden, true, 'reserved intel layers should not appear as generic business layers');
    assert.equal(liveRequests.some((url) => new URL(url).pathname.endsWith('/intel-map-bundle.json')), false, 'live mode must not load bundle URL');
    assert(liveRequests.some((url) => url.includes('/rest/v1/om_layers')), 'live mode should read om_layers');
    assert(liveRequests.some((url) => url.includes('/rest/v1/om_map_features')), 'live mode should read om_map_features');
    const liveEvents = await readSourceFeatures(livePage, INTEL_SOURCE_IDS.companyEvents);
    assert.equal(liveEvents.length, 2, 'live same-name events with distinct IDs must both be plotted');
    assert.deepEqual(
      new Set(liveEvents.map((feature) => feature.id)),
      new Set(['EVT-TEST-20261222-01', 'EVT-TEST-20261222-02'])
    );
    assertFiniteCoordinates(liveEvents, 'live company events');
    assert.deepEqual(liveErrors, [], `live browser errors: ${liveErrors.join(' | ')}`);

    // Logout must clear the intel legend/items, not just hide the layer panel.
    await livePage.evaluate(() => {
      window.__qaAuth.user = null;
      window.dispatchEvent(new CustomEvent('hao:account-changed', { detail: { user: null, loading: false } }));
    });
    await livePage.waitForFunction(() => {
      const section = document.getElementById('om-intel-layers');
      const legend = document.getElementById('om-intel-legend');
      const items = document.getElementById('om-intel-legend-items');
      return section?.hidden === true && legend?.hidden === true && items?.children.length === 0;
    }, null, { timeout: 15000 });
    const logoutState = await livePage.evaluate(() => ({
      sectionHidden: document.getElementById('om-intel-layers').hidden,
      legendHidden: document.getElementById('om-intel-legend').hidden,
      legendItems: document.getElementById('om-intel-legend-items').children.length,
      intelLayer: Boolean(window.__opportunityMap.getMap()?.getLayer?.('om-intel-ais-latest-point'))
    }));
    assert.equal(logoutState.sectionHidden, true);
    assert.equal(logoutState.legendHidden, true);
    assert.equal(logoutState.legendItems, 0);
    assert.equal(logoutState.intelLayer, false);
    assert.deepEqual(liveErrors, [], `live browser errors after logout: ${liveErrors.join(' | ')}`);
    await livePage.waitForFunction(
      () => (document.getElementById('om-data-badge')?.textContent ?? '').includes('暂无公开商机'),
      null,
      { timeout: 15000 }
    );

    // Switching to a second account without internal access must not retain
    // the first account's intel layers, legend or counters.
    await livePage.evaluate(() => {
      window.__qaAuth.sessionError = false;
      window.__qaAuth.user = { id: '00000000-0000-4000-8000-000000000901', email: 'qa@example.invalid' };
      window.__qaAuth.token = 'qa-access-token';
      window.dispatchEvent(new CustomEvent('hao:account-changed', { detail: window.HaoAccount.getState() }));
    });
    await livePage.waitForFunction(() => {
      const section = document.getElementById('om-intel-layers');
      return section?.hidden === false && Boolean(window.__opportunityMap.getMap()?.getLayer?.('om-intel-ais-latest-point'));
    }, null, { timeout: 15000 });
    await livePage.evaluate(() => {
      window.__qaAuth.user = { id: '00000000-0000-4000-8000-000000000902', email: 'qa2@example.invalid' };
      window.__qaAuth.token = 'qa-access-token-b';
      window.dispatchEvent(new CustomEvent('hao:account-changed', { detail: window.HaoAccount.getState() }));
    });
    await livePage.waitForFunction(() => {
      const section = document.getElementById('om-intel-layers');
      const legend = document.getElementById('om-intel-legend');
      const items = document.getElementById('om-intel-legend-items');
      const map = window.__opportunityMap.getMap();
      const layerIds = [
        'om-intel-ais-track-line', 'om-intel-ais-standby-track', 'om-intel-market-point',
        'om-intel-fleet-activity-point', 'om-intel-company-event-point', 'om-intel-ais-latest-point'
      ];
      return section?.hidden === true && legend?.hidden === true && items?.children.length === 0 &&
        layerIds.every((id) => !map?.getLayer?.(id)) &&
        (document.getElementById('om-data-badge')?.textContent ?? '').includes('暂无可见商机');
    }, null, { timeout: 15000 });
    await livePage.waitForTimeout(300);
    const secondAccountState = await livePage.evaluate(() => ({
      sectionHidden: document.getElementById('om-intel-layers').hidden,
      legendHidden: document.getElementById('om-intel-legend').hidden,
      legendItems: document.getElementById('om-intel-legend-items').children.length,
      intelLayers: [
        'om-intel-ais-track-line', 'om-intel-ais-standby-track', 'om-intel-market-point',
        'om-intel-fleet-activity-point', 'om-intel-company-event-point', 'om-intel-ais-latest-point'
      ].filter((id) => Boolean(window.__opportunityMap.getMap()?.getLayer?.(id)))
    }));
    assert.equal(secondAccountState.sectionHidden, true, 'second account must not see intel panel');
    assert.equal(secondAccountState.legendHidden, true, 'second account must not see intel legend');
    assert.equal(secondAccountState.legendItems, 0);
    assert.deepEqual(secondAccountState.intelLayers, [], 'second account must not retain intel layers');
    assert.deepEqual(liveErrors, [], `live browser errors after account switch: ${liveErrors.join(' | ')}`);

    // Re-authorize the first account, then expire/fail its session while intel
    // is visible: stale intel/legend/layers must be cleared immediately.
    await livePage.evaluate(() => {
      window.__qaAuth.user = { id: '00000000-0000-4000-8000-000000000901', email: 'qa@example.invalid' };
      window.__qaAuth.token = 'qa-access-token';
      window.dispatchEvent(new CustomEvent('hao:account-changed', { detail: window.HaoAccount.getState() }));
    });
    await livePage.waitForFunction(() => {
      const section = document.getElementById('om-intel-layers');
      return section?.hidden === false && Boolean(window.__opportunityMap.getMap()?.getLayer?.('om-intel-ais-latest-point'));
    }, null, { timeout: 15000 });
    failDataRequests = true;
    await livePage.evaluate(() => {
      window.__qaAuth.sessionError = true;
      window.dispatchEvent(new CustomEvent('hao:account-changed', { detail: window.HaoAccount.getState() }));
    });
    await livePage.waitForFunction(() => {
      const section = document.getElementById('om-intel-layers');
      const legend = document.getElementById('om-intel-legend');
      const items = document.getElementById('om-intel-legend-items');
      const map = window.__opportunityMap.getMap();
      const layerIds = [
        'om-intel-ais-track-line', 'om-intel-ais-standby-track', 'om-intel-market-point',
        'om-intel-fleet-activity-point', 'om-intel-company-event-point', 'om-intel-ais-latest-point'
      ];
      return section?.hidden === true && legend?.hidden === true && items?.children.length === 0 &&
        layerIds.every((id) => !map?.getLayer?.(id)) &&
        (document.getElementById('om-data-badge')?.textContent ?? '').includes('读取失败');
    }, null, { timeout: 15000 });
    await livePage.waitForTimeout(400);
    const expiredState = await livePage.evaluate(() => ({
      sectionHidden: document.getElementById('om-intel-layers').hidden,
      legendHidden: document.getElementById('om-intel-legend').hidden,
      legendItems: document.getElementById('om-intel-legend-items').children.length,
      badge: document.getElementById('om-data-badge').textContent,
      intelLayers: [
        'om-intel-ais-track-line', 'om-intel-ais-standby-track', 'om-intel-market-point',
        'om-intel-fleet-activity-point', 'om-intel-company-event-point', 'om-intel-ais-latest-point'
      ].filter((id) => Boolean(window.__opportunityMap.getMap()?.getLayer?.(id)))
    }));
    assert.equal(expiredState.sectionHidden, true, 'expired session must clear intel panel');
    assert.equal(expiredState.legendHidden, true, 'expired session must clear intel legend');
    assert.equal(expiredState.legendItems, 0);
    assert.equal(expiredState.intelLayers.length, 0, 'expired session must remove intel layers');
    assert.match(expiredState.badge, /读取失败/);
    assert.deepEqual(liveErrors, [], `live browser errors after expired session: ${liveErrors.join(' | ')}`);
    await liveContext.close();
    console.log('PASS live Supabase channel reconstructs intel layers from authorized oc-intel features');
    console.log('PASS account switch and expired session clear intel state without stale layers or legend');
    console.log('PASS intel map browser regression');
  } finally {
    try { await browser?.close(); } catch {}
    try { await srv?.stop(); } catch {}
    try { server?.kill(); } catch {}
    rmSync(tmp, { recursive: true, force: true });
  }
}

try {
  await main();
} catch (error) {
  console.error(`FAIL intel map browser regression: ${error.stack || error.message}`);
  process.exitCode = 1;
}
