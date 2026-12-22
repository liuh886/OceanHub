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
import { buildIntelImportLayers } from '../src/lib/opportunity-map/intelLayers.ts';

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
  coordinates: [[[4.8, 52.0], [4.9, 52.1], [5.0, 52.2]]]
};
const standbyTrack = {
  type: 'MultiLineString',
  coordinates: [[[5.1, 52.3], [5.2, 52.4]]]
};

const intelBundle = {
  schema_version: 'oceanhub.intel_map_bundle.v1',
  audience: 'internal_full',
  generated_at: '2026-12-22T00:00:00+00:00',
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
    generated_at: '2026-12-22T00:00:00+00:00',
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
          source_url: 'https://example.invalid/test',
          within_window: true,
          activity_status: 'active',
          last_seen_age_days: 0.2
        },
        track: activeTrack,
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
          source_url: 'https://example.invalid/test',
          within_window: true,
          activity_status: 'suspected_standby',
          last_seen_age_days: 30.5
        },
        track: standbyTrack,
        window_point_count: 2,
        first_seen_in_window: '2026-11-21T10:00:00+00:00',
        last_seen_in_window: '2026-11-21T12:00:00+00:00',
        collect_status: 'ok'
      }
    ]
  }
};

async function main() {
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
    assert.equal(ui.fleetCount, '2');
    assert.equal(ui.marketCount, '1');
    assert.equal(ui.ittCount, '1');
    assert.match(ui.fleetMeta, /疑似 standby 1 艘（>28 天未更新）/);
    for (const [layerId, exists] of Object.entries(ui.layers)) {
      assert.equal(exists, true, `missing MapLibre layer ${layerId}`);
    }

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
    assert.deepEqual(errors, [], `browser errors: ${errors.join(' | ')}`);
    console.log('PASS local intel map Layer 1/2/3 counts, standby layer and independent toggles');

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
      window.__qaAuth = { user: { id: '00000000-0000-4000-8000-000000000901', email: 'qa@example.invalid' } };
      window.HaoAccount = {
        getState: () => ({ user: window.__qaAuth.user, loading: false }),
        getClient: async () => ({
          auth: {
            getSession: async () => ({
              data: { session: window.__qaAuth.user ? { access_token: 'qa-access-token' } : null }
            }),
            signOut: async () => ({})
          }
        }),
        open() {},
        close() {},
        refresh: async () => ({})
      };
    });
    await livePage.route('https://liuh886.github.io/**', (route) => route.abort());
    await livePage.route('**/rest/v1/**', async (route) => {
      const target = new URL(route.request().url());
      const table = target.pathname.split('/').pop() ?? '';
      const authorized = Boolean(route.request().headers().authorization);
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
    assert.equal(liveUi.fleetCount, '2');
    assert.equal(liveUi.marketCount, '1');
    assert.match(liveUi.fleetMeta, /疑似 standby 1 艘（>28 天未更新）/);
    assert.equal(liveUi.businessContainerHidden, true, 'reserved intel layers should not appear as generic business layers');
    assert.equal(liveRequests.some((url) => new URL(url).pathname.endsWith('/intel-map-bundle.json')), false, 'live mode must not load bundle URL');
    assert(liveRequests.some((url) => url.includes('/rest/v1/om_layers')), 'live mode should read om_layers');
    assert(liveRequests.some((url) => url.includes('/rest/v1/om_map_features')), 'live mode should read om_map_features');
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
    await liveContext.close();
    console.log('PASS live Supabase channel reconstructs intel layers from authorized oc-intel features');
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
