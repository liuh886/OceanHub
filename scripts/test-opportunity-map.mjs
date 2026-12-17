import { mockSharedAccount } from './helpers/mock-shared-account.mjs';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

function normalizeBaseUrl(value) {
  const url = new URL(value);
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  url.search = '';
  url.hash = '';
  return url.href;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const origin = process.env.OCEANHUB_TEST_ORIGIN ?? 'http://127.0.0.1:4321';
const base = normalizeBaseUrl(process.env.OCEANHUB_TEST_BASE_URL ?? `${origin.replace(/\/+$/, '')}/OceanHub/`);
const mapUrl = new URL('opportunity-map/', base).href;
const failureShot = path.resolve('test-results/opportunity-map-failure.png');

const SEED_REFERENCE_DAY = '2026-12-04';
const SEED_OPPORTUNITY_COUNT = 28;
const SEED_COUNTRY_COUNT = 25;
const SEED_CLOSING_SOON_COUNT = 3;
const READY_TIMEOUT = 20000;
const SETTLE_MS = 400;

// Only basemap/network failures are tolerated. Everything else is reported.
const IGNORABLE_CONSOLE_ERRORS = [
  /carto/i,
  /cartocdn/i,
  /AJAXError/i,
  /WebGL/i,
  /Failed to load resource/i,
  /Failed to fetch/i,
  /NetworkError/i,
  /net::ERR_/i,
  /ERR_NAME_NOT_RESOLVED/i,
  /ERR_CONNECTION_REFUSED/i,
  /ERR_INTERNET_DISCONNECTED/i,
  /ERR_NETWORK_CHANGED/i,
  /tiles\.basemaps/i
];

function isIgnorableConsoleError(text) {
  return IGNORABLE_CONSOLE_ERRORS.some((pattern) => pattern.test(text));
}

function todayIsoDay() {
  return new Date().toISOString().slice(0, 10);
}

/** The seed's closing-soon count is only exact on the fixed reference day. */
function assertClosingSoonCount(stats) {
  const observed = stats.closingSoonCount;
  if (todayIsoDay() === SEED_REFERENCE_DAY) {
    assert(
      observed === SEED_CLOSING_SOON_COUNT,
      `closingSoonCount expected ${SEED_CLOSING_SOON_COUNT} on seed day ${SEED_REFERENCE_DAY}, observed ${observed}.`
    );
    return observed;
  }
  // Clock has moved past the fixed seed day: never fail on time-derived status.
  assert(observed >= 0, `closingSoonCount must be non-negative, observed ${observed}.`);
  console.log(
    `[info] closingSoonCount=${observed} (clock is ${todayIsoDay()}, seed reference day is ${SEED_REFERENCE_DAY}; exact value not enforced).`
  );
  return observed;
}

function parseCount(text) {
  return Number((text ?? '').replace(/[^0-9]/g, ''));
}

async function waitForReady(page) {
  await page.waitForSelector('#opportunity-map[data-ready="true"]', {
    state: 'attached',
    timeout: READY_TIMEOUT
  });
  await page.waitForFunction(
    () => Boolean(window.__opportunityMap) && typeof window.__opportunityMap.getStats === 'function',
    null,
    { timeout: READY_TIMEOUT }
  );
}

async function filteredCount(page) {
  return page.evaluate(() => window.__opportunityMap.getFilteredCount());
}

async function waitForFilteredCount(page, expected) {
  await page.waitForFunction(
    (value) => window.__opportunityMap.getFilteredCount() === value,
    expected,
    { timeout: 5000 }
  );
}

async function waitForFilteredCountBelow(page, limit) {
  await page.waitForFunction(
    (value) => window.__opportunityMap.getFilteredCount() < value,
    limit,
    { timeout: 5000 }
  );
}

async function statText(page, id) {
  const text = await page.locator(id).textContent();
  return (text ?? '').trim();
}

async function assertStatMatches(page, id, expected, label) {
  await page.waitForFunction(
    ([selector, value]) => {
      const node = document.querySelector(selector);
      const text = (node?.textContent ?? '').replace(/[^0-9]/g, '');
      return text !== '' && Number(text) === value;
    },
    [id, expected],
    { timeout: 5000 }
  );
  const text = await statText(page, id);
  assert(parseCount(text) === expected, `${label}: expected ${expected}, observed "${text}".`);
}

async function panelOpen(page, panelId) {
  await page.waitForFunction(
    (selector) => document.querySelector(selector)?.getAttribute('data-open') === 'true',
    panelId,
    { timeout: 5000 }
  );
  return page.locator(panelId).getAttribute('data-open');
}

async function clickCountry(page, code) {
  const button = page.locator(`#om-country-list button[data-country-code="${code}"]`);
  await button.waitFor({ state: 'visible', timeout: 5000 });
  await button.click();
}

async function main(page) {
  const observed = {
    opportunities: 0,
    countries: 0,
    closingSoon: 0,
    countryIntel: 0,
    seismic: 0,
    pttep: 0
  };

  page.setDefaultTimeout(READY_TIMEOUT);

  // 1. Load and assert the map shell is real.
  await page.goto(mapUrl, { waitUntil: 'domcontentloaded' });
  await waitForReady(page);

  assert((await page.locator('#om-map canvas').count()) > 0, '#om-map does not contain a map canvas.');
  const mapBox = await page.locator('#om-map').boundingBox();
  assert(mapBox != null, '#om-map has no bounding box.');
  assert(mapBox.width > 0 && mapBox.height > 0, `#om-map size is zero: ${mapBox.width}x${mapBox.height}.`);

  // 2. Seed stats (fixed seed: 28 opportunities / 25 countries / 3 closing soon).
  const stats = await page.evaluate(() => window.__opportunityMap.getStats());
  assert(
    stats.opportunityCount === SEED_OPPORTUNITY_COUNT,
    `opportunityCount expected ${SEED_OPPORTUNITY_COUNT}, observed ${stats.opportunityCount}.`
  );
  assert(
    stats.countryCount === SEED_COUNTRY_COUNT,
    `countryCount expected ${SEED_COUNTRY_COUNT}, observed ${stats.countryCount}.`
  );
  observed.opportunities = stats.opportunityCount;
  observed.countries = stats.countryCount;
  observed.closingSoon = assertClosingSoonCount(stats);

  // 3. Visible stats strip mirrors the hook.
  await assertStatMatches(page, '#om-stat-opportunities', stats.opportunityCount, 'opportunities stat');
  await assertStatMatches(page, '#om-stat-countries', stats.countryCount, 'countries stat');

  const camera = () => page.evaluate(() => {
    const map = window.__opportunityMap.getMap();
    return [map.getCenter().lng, map.getCenter().lat, map.getZoom()];
  });
  const before = await camera();
  await page.locator('#om-report-open').click();
  assert(await page.locator('#om-report-mode').getByText(/样例数据/).count() || (await statText(page, '#om-report-mode')).includes('样例'), 'Report missing sample label.');
  assert(!(await page.locator('#om-left-rail').isVisible()), 'Report must hide account and filters.');
  await assertStatMatches(page, '#om-report-count', stats.opportunityCount, 'report total');
  await page.keyboard.press('Escape');
  const restored = await camera();
  assert(restored.every((value, i) => Math.abs(value - before[i]) < 0.001), 'Report exit moved the camera.');
  await page.locator('#om-filter-region').selectOption('东南亚');
  const regionalCount = await filteredCount(page);
  assert(regionalCount > 0 && regionalCount < stats.opportunityCount, 'Region filter did not narrow the map.');
  await page.locator('#om-report-open').click();
  await assertStatMatches(page, '#om-report-count', regionalCount, 'regional report');
  await page.locator('#om-report-close').click();
  assert(await page.locator('#om-filter-region').inputValue() === '东南亚', 'Exit lost the region filter.');
  await page.locator('#om-clear-filters').click();
  assert(await filteredCount(page) === stats.opportunityCount, 'Clearing region did not restore the list.');

  // 4. Country dossier for China.
  await clickCountry(page, 'CN');
  assert((await panelOpen(page, '#om-country-panel')) === 'true', 'Country panel did not open for CN.');
  const countryTitle = await page.locator('#om-country-title').textContent();
  assert(
    (countryTitle ?? '').includes('中国'),
    `Country panel title does not contain 中国: "${countryTitle}".`
  );
  const countryBody = await page.locator('#om-country-body').textContent();
  assert(
    (countryBody ?? '').includes('市场情报'),
    'Country dossier body does not contain 市场情报.'
  );
  assert((countryBody ?? '').includes('CNOOC'), 'Country dossier body does not contain CNOOC.');
  const intelCards = await page.locator('#om-country-body article.om-intel').count();
  assert(intelCards >= 3, `Country dossier expected >= 3 market-intel cards, observed ${intelCards}.`);
  observed.countryIntel = intelCards;

  // 4b. Every opportunity-bearing country must have minimum market context,
  // not only the eight hand-written dossier countries.
  await clickCountry(page, 'AU');
  assert((await panelOpen(page, '#om-country-panel')) === 'true', 'Country panel did not open for AU.');
  const auIntelCards = await page.locator('#om-country-body article.om-intel').count();
  assert(auIntelCards >= 3, `AU dossier expected >= 3 market-intel cards, observed ${auIntelCards}.`);

  // Return to CN so the filter-refresh assertion below targets the open dossier.
  await clickCountry(page, 'CN');
  assert((await panelOpen(page, '#om-country-panel')) === 'true', 'Country panel did not reopen for CN.');

  // 5. Opportunity detail from the first list card.
  const firstCard = page.locator('#om-list button[data-public-ref]').first();
  await firstCard.waitFor({ state: 'visible', timeout: 5000 });
  await firstCard.click();
  assert(
    (await panelOpen(page, '#om-opportunity-panel')) === 'true',
    'Opportunity panel did not open from the first list card.'
  );
  const opportunityTitle = (await page.locator('#om-opportunity-title').textContent())?.trim();
  assert(Boolean(opportunityTitle), 'Opportunity panel title is empty.');
  const opportunityBody = await page.locator('#om-opportunity-body').textContent();
  for (const token of ['来源', '置信度', '样例']) {
    assert(
      (opportunityBody ?? '').includes(token),
      `Opportunity detail body does not contain ${token}.`
    );
  }

  // 6. Category filter changes the filtered count and stats, then clears.
  const seismicChip = page.locator(
    '#om-filter-categories button[data-filter-group="category"][data-value="seismic"]'
  );
  await seismicChip.click();
  await waitForFilteredCountBelow(page, SEED_OPPORTUNITY_COUNT);
  const seismicCount = await filteredCount(page);
  assert(seismicCount > 0, `Category filter seismic returned no records.`);
  assert(
    seismicCount < SEED_OPPORTUNITY_COUNT,
    `Category filter seismic did not narrow the dataset (observed ${seismicCount}).`
  );
  await assertStatMatches(page, '#om-stat-opportunities', seismicCount, 'filtered opportunities stat');
  observed.seismic = seismicCount;

  // 6b. The open country dossier follows the active filter.
  const filteredDossier = await page.locator('#om-country-body').textContent();
  assert(
    (filteredDossier ?? '').includes('湛江湾'),
    'Open country dossier did not keep the matching CN opportunity.'
  );
  assert(
    !(filteredDossier ?? '').includes('揭阳'),
    'Open country dossier still shows a wind opportunity excluded by the seismic filter.'
  );

  await seismicChip.click();
  await waitForFilteredCount(page, SEED_OPPORTUNITY_COUNT);
  await assertStatMatches(page, '#om-stat-opportunities', SEED_OPPORTUNITY_COUNT, 'cleared filter stat');

  // 6c. Back/forward restores the previous filter state.
  await seismicChip.click();
  await waitForFilteredCountBelow(page, SEED_OPPORTUNITY_COUNT);
  await page.waitForTimeout(350);
  await page.evaluate(() => history.back());
  await waitForFilteredCount(page, SEED_OPPORTUNITY_COUNT);

  // 7. Search narrows the list, then clears.
  await page.fill('#om-search', 'PTTEP');
  await waitForFilteredCountBelow(page, SEED_OPPORTUNITY_COUNT);
  const pttepCount = await filteredCount(page);
  assert(pttepCount > 0, 'Search PTTEP returned no records.');
  assert(
    pttepCount < SEED_OPPORTUNITY_COUNT,
    `Search PTTEP did not narrow the dataset (observed ${pttepCount}).`
  );
  const pttepListCount = await page.locator('#om-list button[data-public-ref]').count();
  assert(pttepListCount >= pttepCount, `Search list shows ${pttepListCount} cards for ${pttepCount} records.`);
  observed.pttep = pttepCount;

  await page.fill('#om-search', '');
  await waitForFilteredCount(page, SEED_OPPORTUNITY_COUNT);

  // 7b. Search also matches the category vocabulary.
  await page.fill('#om-search', '无人平台');
  await waitForFilteredCountBelow(page, SEED_OPPORTUNITY_COUNT);
  const categorySearchCount = await filteredCount(page);
  assert(categorySearchCount > 0, 'Category search 无人平台 returned no records.');
  await page.fill('#om-search', '');
  await waitForFilteredCount(page, SEED_OPPORTUNITY_COUNT);

  // 8. Canonical deep link: selected country + opportunity.
  const canonicalDeepLink = `${mapUrl}?sel=CN&opp=OH-OPP-2026-0001`;
  await page.goto(canonicalDeepLink, { waitUntil: 'domcontentloaded' });
  await waitForReady(page);
  assert((await panelOpen(page, '#om-country-panel')) === 'true', 'Deep link did not open the country panel.');
  assert(
    (await panelOpen(page, '#om-opportunity-panel')) === 'true',
    'Deep link did not open the opportunity panel.'
  );
  const deepCountryTitle = await page.locator('#om-country-title').textContent();
  assert(
    (deepCountryTitle ?? '').includes('中国'),
    `Deep link country title does not contain 中国: "${deepCountryTitle}".`
  );
  const deepOpportunityTitle = await page.locator('#om-opportunity-title').textContent();
  assert(
    (deepOpportunityTitle ?? '').includes('湛江湾'),
    `Deep link opportunity title does not contain 湛江湾: "${deepOpportunityTitle}".`
  );
  if (todayIsoDay() === SEED_REFERENCE_DAY) {
    const deepOpportunityBody = await page.locator('#om-opportunity-body').textContent();
    assert(
      (deepOpportunityBody ?? '').includes('临近截止'),
      'Deep-link detail did not derive closing_soon from the stored lifecycle/deadline.'
    );
  }

  // 9. Legacy deep link still restores both drawers.
  const legacyDeepLink = `${mapUrl}?country=CN&opp=OH-OPP-2026-0001`;
  await page.goto(legacyDeepLink, { waitUntil: 'domcontentloaded' });
  await waitForReady(page);
  assert(
    (await panelOpen(page, '#om-country-panel')) === 'true',
    'Legacy deep link did not open the country panel.'
  );
  assert(
    (await panelOpen(page, '#om-opportunity-panel')) === 'true',
    'Legacy deep link did not open the opportunity panel.'
  );

  // 10. Layer toggles update visible controls + URL state and persist.
  await page.goto(mapUrl, { waitUntil: 'domcontentloaded' });
  await waitForReady(page);

  const opportunitiesToggle = page.locator('#om-layer-opportunities');
  const fillSelect = page.locator('#om-layer-fill');

  await opportunitiesToggle.uncheck();
  await page.waitForURL(url => url.searchParams.get('opps') === '0', { timeout: 5000 });
  assert(!(await opportunitiesToggle.isChecked()), 'Opportunities layer checkbox did not turn off.');
  assert(
    new URL(page.url()).searchParams.get('opps') === '0',
    `Opportunities layer state did not persist in the URL: ${page.url()}`
  );

  await opportunitiesToggle.check();
  await page.waitForURL(url => !url.searchParams.has('opps'), { timeout: 5000 });
  assert(await opportunitiesToggle.isChecked(), 'Opportunities layer checkbox did not turn back on.');
  assert(
    !new URL(page.url()).searchParams.has('opps'),
    `Restored opportunities layer should drop the opps param: ${page.url()}`
  );

  await fillSelect.selectOption('density');
  await page.waitForURL(url => url.searchParams.get('fill') === 'density', { timeout: 5000 });
  assert(
    (await fillSelect.inputValue()) === 'density',
    'Country fill select did not switch to density.'
  );
  assert(
    new URL(page.url()).searchParams.get('fill') === 'density',
    `Country fill density did not persist in the URL: ${page.url()}`
  );

  await fillSelect.selectOption('stage');
  await page.waitForURL(url => !url.searchParams.has('fill'), { timeout: 5000 });
  assert((await fillSelect.inputValue()) === 'stage', 'Country fill select did not return to stage.');
  assert(
    !new URL(page.url()).searchParams.has('fill'),
    `Restored stage fill should drop the fill param: ${page.url()}`
  );

  // 11. 3000-point synthetic source render (map performance budget).
  const renderMs = await page.evaluate(async () => {
    const map = window.__opportunityMap.getMap();
    const source = map?.getSource('om-opportunities');
    if (!source || typeof source.setData !== 'function') return null;
    const categories = ['seismic', 'geotech_site', 'pipeline_cable', 'wind', 'ccus', 'positioning_rental', 'usv', 'offshore_eng', 'other'];
    const sizes = ['S', 'M', 'L', 'XL'];
    const statuses = ['tender', 'bidding', 'watch', 'awarded', 'closed'];
    const features = Array.from({ length: 3000 }, (_, index) => ({
      type: 'Feature',
      id: `PERF-${index}`,
      geometry: {
        type: 'Point',
        coordinates: [-180 + ((index * 37) % 360), -60 + ((index * 53) % 120)]
      },
      properties: {
        publicRef: `PERF-${index}`,
        title: `Perf ${index}`,
        countryCode: 'CN',
        category: categories[index % categories.length],
        family: 'survey',
        sizeTier: sizes[index % sizes.length],
        lifecycle: statuses[index % statuses.length],
        displayStatus: statuses[index % statuses.length],
        confidence: 'exact'
      }
    }));
    const started = performance.now();
    await source.setData({ type: 'FeatureCollection', features });
    // Let the cluster layer paint two frames without waiting for CARTO tiles.
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return Math.round(performance.now() - started);
  });
  assert(renderMs != null, '3000-point benchmark could not access the opportunity source.');
  assert(renderMs < 2000, `3000-point source render took ${renderMs}ms (budget 2000ms).`);
  console.log(`[perf] 3000-point source render: ${renderMs}ms`);

  // 12. Mobile layout: rail starts hidden, the legend stays text-accessible,
  // and the rail toggle opens the sheet.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(mapUrl, { waitUntil: 'domcontentloaded' });
  await waitForReady(page);
  assert(await page.locator('#om-rail-toggle').isVisible(), 'Mobile rail toggle is not visible.');
  assert(
    (await page.locator('#om-left-rail').getAttribute('aria-hidden')) === 'true',
    'Mobile rail should start hidden.'
  );
  assert(await page.locator('#om-legend').isVisible(), 'Mobile legend is not visible.');
  await page.locator('#om-report-open').click();
  const footer = await page.locator('#om-report footer').boundingBox();
  const reportMap = await page.locator('#om-map').boundingBox();
  assert(footer && reportMap && footer.y >= reportMap.y + reportMap.height - 1 && footer.y + footer.height <= 845, 'Mobile legend overlaps map or escapes the viewport.');
  await page.locator('#om-report-close').click();
  await page.locator('#om-rail-toggle').click();
  await page.waitForFunction(
    () => document.querySelector('#om-left-rail')?.getAttribute('aria-hidden') === 'false',
    null,
    { timeout: 5000 }
  );

  return observed;
}


/** Public live-mode contract with deterministic mocked REST payloads.
 * The real database RLS is verified separately in the migration runbook.
 */
async function testLiveMode(context) {
  const live = await context.newPage();
  await mockSharedAccount(live);
  const errors = [];
  live.on('pageerror', error => errors.push(error.message));
  let scenario = 'empty';
  let requests = [];

  const index = {
    opportunity_id: '00000000-0000-4000-8000-000000000001',
    public_ref: 'OH-OPP-2026-9998', record_type: 'tender',
    title: 'Mock live contract opportunity', country_code: 'GB',
    lat: 56, lon: 1, location_confidence: 'approx',
    business_category: 'seismic', size_tier: 'M', lifecycle: 'tender',
    display_status: 'tender', deadline_at: null, value_usd_est: null,
    visibility: 'public', updated_at: '2026-12-04T12:00:00Z', is_sample: false
  };
  const detail = {
    ...index, summary: 'Test-only payload', size_source: 'unknown',
    service_types: [], value_amount: null, value_currency: null,
    offshore_area: null, location_note: null, deadline_timezone: null,
    client_org_id: '00000000-0000-4000-8000-000000000101',
    source_id: '00000000-0000-4000-8000-000000000201',
    source_ref: 'MOCK-1', parse_confidence: 0.5,
    source_url: null, is_sample: false, review_status: 'reviewed'
  };
  const sampleIndex = {
    ...index, opportunity_id: '00000000-0000-4000-8000-000000000002',
    public_ref: 'OH-OPP-2026-9997', title: 'Must not appear in live mode',
    is_sample: true
  };
  const sampleDetail = { ...detail, ...sampleIndex, is_sample: true };
  const internalIndex = {
    ...index, opportunity_id: '00000000-0000-4000-8000-000000000003',
    public_ref: 'OH-OPP-2026-9996', title: 'Internal index row must not appear',
    visibility: 'internal', is_sample: false
  };
  const internalDetail = {
    ...detail, ...internalIndex, visibility: 'internal', review_status: 'reviewed'
  };
  const internalIntel = {
    intel_id: '00000000-0000-4000-8000-000000000302', country_code: 'GB',
    intel_type: 'note', title: 'Internal intel must not appear', body_md: 'Internal body',
    org_id: null, opportunity_id: null, source_id: null, source_url: null,
    confidence: 0.2, valid_from: null, valid_to: null, visibility: 'internal',
    review_status: 'reviewed'
  };
  const pendingIntel = {
    intel_id: '00000000-0000-4000-8000-000000000303', country_code: 'GB',
    intel_type: 'note', title: 'Pending intel must not appear', body_md: 'Pending body',
    org_id: null, opportunity_id: null, source_id: null, source_url: null,
    confidence: 0.2, valid_from: null, valid_to: null, visibility: 'public',
    review_status: 'pending_review'
  };
  const internalOrg = {
    org_id: '00000000-0000-4000-8000-000000000103', name: 'Internal Org must not appear',
    name_norm: 'internal org', org_type: 'partner', hq_country_code: 'GB',
    website: null, summary: '', visibility: 'internal'
  };
  const internalPresence = {
    presence_id: '00000000-0000-4000-8000-000000000402',
    org_id: internalOrg.org_id, country_code: 'GB', role: 'partner',
    strength: 'active', note: 'Internal presence', source_id: null,
    confidence: 0.2, valid_from: null, valid_to: null, visibility: 'internal'
  };
  const country = {
    country_code: 'GB', iso_numeric: '826', name_zh: '英国', name_en: 'United Kingdom',
    region: 'Europe', market_stage: 'active', summary_zh: '',
    centroid_lat: 54, centroid_lon: -2, map_enabled: true, visibility: 'public'
  };
  const clientOrg = {
    org_id: detail.client_org_id, name: 'Mock Client', name_norm: 'mock client',
    org_type: 'client', hq_country_code: 'GB', website: null, summary: '',
    visibility: 'public'
  };
  const partnerOrg = {
    org_id: '00000000-0000-4000-8000-000000000102', name: 'Mock Partner',
    name_norm: 'mock partner', org_type: 'epc', hq_country_code: 'GB',
    website: null, summary: '', visibility: 'public'
  };
  const source = {
    source_id: detail.source_id, source_type: 'portal', name: 'Mock Source',
    url: 'https://example.com/tender', publisher: null, license_note: null,
    reliability: 'medium', visibility: 'public'
  };
  const link = {
    opportunity_id: index.opportunity_id, org_id: partnerOrg.org_id,
    role: 'epc', note: 'Delivery partner', confidence: 0.8
  };
  const intel = {
    intel_id: '00000000-0000-4000-8000-000000000301', country_code: 'GB',
    intel_type: 'market_stage', title: 'Mock market context',
    body_md: 'Mock intel body', org_id: null, opportunity_id: null,
    source_id: source.source_id, source_url: null, confidence: 0.7,
    valid_from: '2026-01-01', valid_to: null, visibility: 'public',
    review_status: 'reviewed'
  };
  const presence = {
    presence_id: '00000000-0000-4000-8000-000000000401',
    org_id: partnerOrg.org_id, country_code: 'GB', role: 'epc',
    strength: 'active', note: 'Active in region', source_id: source.source_id,
    confidence: 0.8, valid_from: '2026-01-01', valid_to: null,
    visibility: 'public'
  };
  const largeIndex = Array.from({ length: 3000 }, (_, position) => ({
    opportunity_id: `00000000-0000-4000-8000-${String(position).padStart(12, '0')}`,
    public_ref: `OH-OPP-2026-L${String(position).padStart(4, '0')}`,
    record_type: 'tender', title: `Large mock ${position}`, country_code: 'GB',
    lat: 50 + (position % 10), lon: -5 + (position % 20),
    location_confidence: 'approx', business_category: 'seismic', size_tier: 'M',
    lifecycle: 'tender', display_status: 'tender', deadline_at: null,
    value_usd_est: null, visibility: 'public', updated_at: '2026-12-04T12:00:00Z',
    is_sample: false
  }));

  // Include one repeated id. Filter and report must agree even if a page overlaps.
  const fixedIndex = [
    { ...index, deadline_at: '2026-12-19T00:00:00Z' },
    { ...index, opportunity_id: 'b', public_ref:'OH-OPP-2026-0202', lifecycle:'identified', record_type:'lead' },
    { ...index, opportunity_id: 'c', public_ref:'OH-OPP-2026-0203', lifecycle:'bidding', lat:null, lon:null, location_confidence:'country', deadline_at:'2027-01-01T08:00:00+08:00' },
    { ...index, opportunity_id: 'd', public_ref:'OH-OPP-2026-0204', lifecycle:'closed' },
    { ...index, opportunity_id: 'e', public_ref:'OH-OPP-2026-0205', lifecycle:'submitted', business_category:'wind' },
    { ...index, opportunity_id: 'f', public_ref:'OH-OPP-2026-0206', lifecycle:'watch', business_category:'ccus' }
  ];
  function rowsFor(table) {
    if (scenario === 'report') {
      if (table === 'om_countries') return [{...country, region:''}];
      if (table === 'om_map_index') return [...fixedIndex, fixedIndex[0]];
      return [];
    }
    if (scenario === 'populated') {
      return {
        om_countries: [country],
        om_map_index: [index, sampleIndex, internalIndex],
        om_opportunities: [detail, sampleDetail, internalDetail],
        om_opportunity_organizations: [link],
        om_organizations: [clientOrg, partnerOrg, internalOrg],
        om_sources: [source],
        om_market_intel: [intel, internalIntel, pendingIntel],
        om_organization_presence: [presence, internalPresence]
      }[table] ?? [];
    }
    if (scenario === 'large') {
      if (table === 'om_countries') return [country];
      if (table === 'om_map_index') return largeIndex;
      return [];
    }
    return [];
  }

  /** Honour the simple PostgREST filters the adapter emits so the mock
   * exercises the same public/ref/sample gates as the real API. */
  function applyQuery(rows, params) {
    let result = rows;
    for (const [column, raw] of params.entries()) {
      if (column === 'select' || column === 'order' || column === 'limit' || column === 'offset') continue;
      if (raw.startsWith('eq.')) {
        const value = raw.slice(3);
        result = result.filter(row => String(row[column]) === value);
      } else if (raw.startsWith('in.(') && raw.endsWith(')')) {
        const values = raw.slice(4, -1).split(',').map(value => value.replace(/^"|"$/g, ''));
        result = result.filter(row => values.includes(String(row[column])));
      }
    }
    return result;
  }

  const headers = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'apikey,accept',
    'access-control-allow-methods': 'GET,OPTIONS'
  };
  try {
    await live.route(url => url.pathname.startsWith('/rest/v1/om_'), async route => {
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({ status: 204, headers });
        return;
      }
      const parsed = new URL(route.request().url());
      const table = parsed.pathname.split('/').at(-1);
      requests.push({ table, url: parsed.toString() });
      if (scenario === 'failure') {
        await route.fulfill({ status: 503, headers, contentType: 'application/json', body: '{}' });
        return;
      }
      const offset = Number(parsed.searchParams.get('offset') ?? '0');
      const limit = Number(parsed.searchParams.get('limit') ?? '250');
      const page = applyQuery(rowsFor(table), parsed.searchParams).slice(offset, offset + limit);
      await route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify(page) });
    });

    const liveUrl = new URL(mapUrl);
    liveUrl.searchParams.set('data', 'supabase');
    const assertBootIsIndexOnly = (label) => {
      const tables = [...new Set(requests.map(request => request.table).filter(table => table !== 'om_layers'))].sort();
      assert(
        tables.length === 2 && tables[0] === 'om_countries' && tables[1] === 'om_map_index',
        `${label}: boot must request only om_countries + om_map_index, observed ${tables.join(', ') || 'none'}.`
      );
      for (const forbidden of ['om_opportunities', 'om_opportunity_organizations',
        'om_market_intel', 'om_organization_presence', 'om_organizations', 'om_sources']) {
        assert(!tables.includes(forbidden), `${label}: boot must not request ${forbidden}.`);
      }
    };

    // Empty database: explicit empty state, no seed fallback, index-only boot.
    requests = [];
    await live.goto(liveUrl.href, { waitUntil: 'domcontentloaded' });
    await waitForReady(live);
    assert(await live.locator('#opportunity-map').getAttribute('data-source') === 'supabase', 'Live source not selected.');
    assert(await filteredCount(live) === 0, 'Empty live DB must not show sample data.');
    assert((await statText(live, '#om-data-badge')).includes('暂无公开商机'), 'Empty source is not labeled.');
    assertBootIsIndexOnly('empty');
    assert(
      requests.filter(request => request.table === 'om_map_index').length === 1,
      'Empty live boot must issue one bounded index request.'
    );

    // Populated database: sample rows stay out, boot stays index-only.
    scenario = 'populated';
    requests = [];
    await live.goto(liveUrl.href, { waitUntil: 'domcontentloaded' });
    await waitForReady(live);
    assert(await filteredCount(live) === 1, 'Live index must show exactly one public opportunity.');
    assert(await live.locator('#om-list button[data-public-ref="OH-OPP-2026-9998"]').count() === 1, 'Live index row missing.');
    assert(await live.locator('#om-list button[data-public-ref="OH-OPP-2026-9997"]').count() === 0, 'Sample leaked into live list.');
    assert(await live.locator('#om-list button[data-public-ref="OH-OPP-2026-9996"]').count() === 0, 'Internal row leaked into live list.');
    assertBootIsIndexOnly('populated');
    const bootIndexRequest = requests.find(request => request.table === 'om_map_index');
    const bootIndexParams = new URL(bootIndexRequest.url).searchParams;
    assert(bootIndexParams.get('visibility') === 'eq.public', 'Live index must filter visibility=public.');
    assert(bootIndexParams.get('is_sample') === 'eq.false', 'Live index must filter is_sample=false.');

    // Opportunity click triggers an on-demand detail read (links + org + source).
    requests = [];
    await live.locator('#om-list button[data-public-ref="OH-OPP-2026-9998"]').click();
    await panelOpen(live, '#om-opportunity-panel');
    await live.waitForFunction(
      () => (document.querySelector('#om-opportunity-body')?.textContent ?? '').includes('来源'),
      null,
      { timeout: 5000 }
    );
    const opportunityTables = [...new Set(requests.map(request => request.table))];
    for (const required of ['om_opportunities', 'om_opportunity_organizations', 'om_organizations', 'om_sources']) {
      assert(opportunityTables.includes(required), `Opportunity click must request ${required}.`);
    }
    assert(!opportunityTables.includes('om_market_intel'), 'Opportunity click must not request country intel.');
    const detailRequest = requests.find(request => request.table === 'om_opportunities');
    const detailParams = new URL(detailRequest.url).searchParams;
    assert(detailParams.get('visibility') === 'eq.public', 'Live detail must filter visibility=public.');
    assert(detailParams.get('is_sample') === 'eq.false', 'Live detail must filter is_sample=false.');
    assert(
      detailParams.get('review_status') === 'in.(auto,reviewed)',
      'Live detail must filter review_status to auto/reviewed.'
    );
    assert(
      (await live.locator('#om-opportunity-title').textContent() ?? '').includes('Mock live contract opportunity'),
      'Live detail title did not render.'
    );
    const liveDetailBody = await live.locator('#om-opportunity-body').textContent();
    for (const token of ['来源', '置信度']) {
      assert((liveDetailBody ?? '').includes(token), `Live detail body does not contain ${token}.`);
    }
    await live.waitForFunction(() => {
      const params = new URLSearchParams(location.search);
      return params.get('data') === 'supabase' && params.get('opp') === 'OH-OPP-2026-9998';
    }, null, { timeout: 5000 });

    // Country click triggers intel + presence reads and renders the dossier.
    requests = [];
    await clickCountry(live, 'GB');
    await panelOpen(live, '#om-country-panel');
    await live.waitForFunction(
      () => (document.querySelector('#om-country-body')?.textContent ?? '').includes('市场情报'),
      null,
      { timeout: 5000 }
    );
    const countryTables = [...new Set(requests.map(request => request.table))];
    for (const required of ['om_market_intel', 'om_organization_presence', 'om_organizations']) {
      assert(countryTables.includes(required), `Country click must request ${required}.`);
    }
    const liveCountryBody = await live.locator('#om-country-body').textContent();
    assert((liveCountryBody ?? '').includes('Mock market context'), 'Live dossier intel did not render.');
    assert((liveCountryBody ?? '').includes('Mock Partner'), 'Live dossier presence did not render.');
    for (const forbidden of ['Internal intel must not appear', 'Pending intel must not appear', 'Internal Org must not appear']) {
      assert(!(liveCountryBody ?? '').includes(forbidden), `Live dossier leaked ${forbidden}.`);
    }
    const intelRequest = requests.find(request => request.table === 'om_market_intel');
    const intelParams = new URL(intelRequest.url).searchParams;
    assert(intelParams.get('visibility') === 'eq.public', 'Live intel must filter visibility=public.');
    assert(
      intelParams.get('review_status') === 'in.(auto,reviewed)',
      'Live intel must filter review_status to auto/reviewed.'
    );
    const presenceRequest = requests.find(request => request.table === 'om_organization_presence');
    const presenceParams = new URL(presenceRequest.url).searchParams;
    assert(presenceParams.get('visibility') === 'eq.public', 'Live presence must filter visibility=public.');

    // Filter changes reuse the cached dossier base instead of re-reading intel.
    const intelRequestsBefore = requests.filter(request => request.table === 'om_market_intel').length;
    await live.locator('#om-filter-categories button[data-value="seismic"]').click();
    await live.waitForTimeout(SETTLE_MS);
    const intelRequestsAfter = requests.filter(request => request.table === 'om_market_intel').length;
    assert(
      intelRequestsAfter === intelRequestsBefore,
      `Dossier filter change re-read intel (${intelRequestsBefore} -> ${intelRequestsAfter}).`
    );

    // Deep link fetches the detail on demand and preserves the data mode.
    requests = [];
    const deepLink = new URL(liveUrl.href);
    deepLink.searchParams.set('opp', 'OH-OPP-2026-9998');
    await live.goto(deepLink.href, { waitUntil: 'domcontentloaded' });
    await waitForReady(live);
    assert((await panelOpen(live, '#om-opportunity-panel')) === 'true', 'Live deep link did not open the detail panel.');
    assert(
      (await live.locator('#om-opportunity-title').textContent() ?? '').includes('Mock live contract opportunity'),
      'Live deep link detail did not render.'
    );
    assert(
      (await live.locator('#opportunity-map').getAttribute('data-source')) === 'supabase',
      'Live deep link lost its data mode.'
    );
    assert(
      requests.some(request => request.table === 'om_opportunities'),
      'Live deep link did not fetch the detail on demand.'
    );

    // A sample public ref resolves to no detail (defence in depth).
    requests = [];
    const sampleLink = new URL(liveUrl.href);
    sampleLink.searchParams.set('opp', 'OH-OPP-2026-9997');
    await live.goto(sampleLink.href, { waitUntil: 'domcontentloaded' });
    await waitForReady(live);
    const sampleTitle = (await live.locator('#om-opportunity-title').textContent()) ?? '';
    const sampleBody = (await live.locator('#om-opportunity-body').textContent()) ?? '';
    assert(!sampleTitle.includes('Must not appear in live mode'), 'Sample title leaked into the live panel.');
    assert(!sampleBody.includes('Must not appear in live mode'), 'Sample body leaked into the live panel.');
    assert(sampleBody.includes('未找到该商机'), 'Missing sample detail did not show the explicit empty state.');
    assert(
      requests.some(request => request.table === 'om_opportunities'),
      'Sample deep link did not attempt the on-demand detail read.'
    );

    scenario = 'report';
    await live.clock.setFixedTime(new Date('2026-12-12T00:00:00Z'));
    const reportUrl = new URL(liveUrl.href);
    reportUrl.searchParams.set('pipeline','active');
    const openReport = async (count, fields, early, bidding, submitted) => {
      assert(await filteredCount(live) === count, 'Pipeline filter or ID deduplication failed.');
      await live.locator('#om-report-open').click();
      for (const [key, expected] of Object.entries({count, countries:1, 'fields-count':fields, early, bidding, submitted})) {
        await assertStatMatches(live, '#om-report-' + key, expected, 'fixed ' + key);
      }
      assert((await statText(live,'#om-report-regions')).includes('区域待确认'), 'Missing regions must remain counted.');
    };
    const checkReport = async (soon, month, overdue = 0) => {
      await live.goto(reportUrl.href, { waitUntil: 'domcontentloaded' });
      await waitForReady(live);
      await openReport(5, 3, 2, 2, 1);
      const deadlines = await statText(live, '#om-report-deadlines');
      assert(deadlines.includes(`14 天内截止 ${soon}`) && deadlines.includes(`30 天内截止 ${month}`)
        && deadlines.includes(`已到期待核实 ${overdue}`), `Deadline summary mismatch: ${deadlines}`);
      await live.locator('#om-report-close').click();
    };
    await checkReport(1, 2);
    fixedIndex[0].deadline_at = '2027-01-16T00:00:00Z';
    await checkReport(0, 1);
    await live.locator('#om-filter-due').selectOption('14');
    assert(await filteredCount(live) === 0, 'Extended opportunity still closing in 14 days.');
    await live.locator('#om-filter-due').selectOption('30');
    assert(await filteredCount(live) === 1, '30-day filter mismatch.');
    await live.locator('#om-filter-due').selectOption('90');
    assert(await filteredCount(live) === 2, '90-day filter mismatch.');
    await live.locator('#om-filter-due').selectOption('unknown');
    assert(await filteredCount(live) === 3, 'Unknown deadline filter mismatch.');
    await live.locator('#om-filter-kind').selectOption('lead');
    assert(await filteredCount(live) === 1, 'Lead with unknown deadline missing.');
    await live.locator('#om-clear-filters').click();
    await openReport(6, 3, 2, 2, 1);
    assert((await statText(live, '#om-report-deadlines')).includes('历史项目 1'), 'Mixed report omitted historical count.');
    await live.locator('#om-report-close').click();
    await live.locator('#om-filter-pipeline').selectOption('history');
    await openReport(1, 1, 0, 1, 0);
    assert((await statText(live, '#om-report-bidding-label')).includes('关闭'), 'History report retained active labels.');
    await live.locator('#om-report-close').click();
    fixedIndex[0].deadline_at = '2026-12-26T08:00:00+08:00';
    await checkReport(1, 2);
    fixedIndex[0].deadline_at = '2026-12-12T00:00:00Z';
    await checkReport(0, 1, 1);
    await live.locator('#om-filter-due').selectOption('overdue');
    assert(await filteredCount(live) === 1, 'Overdue filter must include exact cutoff.');
    fixedIndex[0].deadline_at = fixedIndex[2].deadline_at = null;
    await live.goto(reportUrl.href, { waitUntil: 'domcontentloaded' });
    await waitForReady(live);
    await openReport(5, 3, 2, 2, 1);
    assert((await statText(live, '#om-report-deadlines')).includes('截止日期待确认'), 'Unknown tender deadlines should not read as zero.');
    await live.locator('#om-report-close').click();
    console.log('[report] camera, region, mobile layout, fixed-time filters, duplicate and extension checks passed');

    // Failure: explicit error badge, no seed fallback.
    scenario = 'failure';
    requests = [];
    await live.goto(liveUrl.href, { waitUntil: 'domcontentloaded' });
    await live.waitForSelector('#opportunity-map[data-source="error"]', { state: 'attached' });
    assert((await statText(live, '#om-data-badge')).includes('读取失败'), 'Live failure is not labeled.');
    assert(await live.locator('#om-list button[data-public-ref]').count() === 0, 'Live failure silently fell back to seed.');

    // 3000-row mocked index: bounded pagination, boot completes without
    // requiring CARTO tiles (the QA hook is installed after the index read).
    scenario = 'large';
    requests = [];
    const bootStarted = Date.now();
    await live.goto(liveUrl.href, { waitUntil: 'domcontentloaded' });
    await live.waitForFunction(
      () => Boolean(window.__opportunityMap) && typeof window.__opportunityMap.getStats === 'function',
      null,
      { timeout: READY_TIMEOUT }
    );
    const bootMs = Date.now() - bootStarted;
    assert(await filteredCount(live) === 3000, `Large index expected 3000 records, observed ${await filteredCount(live)}.`);
    const indexRequests = requests.filter(request => request.table === 'om_map_index');
    assert(indexRequests.length > 0, 'Large boot issued no index requests.');
    assert(indexRequests.length <= 4, `Large boot made ${indexRequests.length} index requests (expected <= 4).`);
    for (const request of indexRequests) {
      const pageSize = Number(new URL(request.url).searchParams.get('limit'));
      assert(pageSize === 1000, `Index page requested ${pageSize} rows (expected 1000).`);
    }
    assert(bootMs < 2000, `3000-row index boot took ${bootMs}ms (budget 2000ms in the mock harness).`);
    console.log(`[live] 3000-row index boot: ${bootMs}ms, index requests=${indexRequests.length}`);

    assert(errors.length === 0, 'Live-mode page errors: ' + errors.join(' | '));
    console.log('[live] index-only boot, on-demand detail/dossier, sample exclusion, deep link and failure contracts passed');
  } finally {
    await live.close();
  }
}

/** Local-only private preview: internal + pending records are visible, labelled. */
async function testLocalPreview(context) {
  const preview = await context.newPage();
  await mockSharedAccount(preview);
  const errors = [];
  preview.on('pageerror', (error) => errors.push(error.message));

  const country = {
    countryCode: 'GB', isoNumeric: '826', nameZh: '英国', nameEn: 'United Kingdom',
    region: 'Europe', marketStage: 'active', summaryZh: 'Local preview country',
    centroidLat: 54, centroidLon: -2, mapEnabled: true, visibility: 'internal'
  };
  const base = {
    recordType: 'tender', summary: 'Local preview record', countryCode: 'GB',
    offshoreArea: null, lat: 54, lon: -2, locationConfidence: 'approx', locationNote: null,
    businessCategory: 'geotech_site', serviceTypes: [], sizeTier: 'M', sizeSource: 'unknown',
    valueAmount: null, valueCurrency: null, valueUsdEst: null, lifecycle: 'bidding',
    displayStatus: 'bidding', deadlineAt: '2026-12-20T00:00:00Z', deadlineTimezone: null,
    clientName: 'Mock Client', clientOrgId: null, sourceId: null,
    sourceName: '内部 ITT 资料库', sourceUrl: null, sourceRef: 'PREVIEW',
    parseConfidence: 0.7, isSample: false, visibility: 'internal',
    updatedAt: '2026-12-05T00:00:00Z', organizations: []
  };
  const reviewed = {
    ...base, opportunityId: 'preview-reviewed', publicRef: 'OH-OPP-2026-9978',
    title: 'Reviewed local preview', reviewStatus: 'reviewed'
  };
  const pending = {
    ...base, opportunityId: 'preview-pending', publicRef: 'OH-OPP-2026-9979',
    title: 'Pending local preview', reviewStatus: 'pending_review'
  };
  const bundle = {
    countries: [country], opportunities: [reviewed, pending],
    organizations: [], presence: [], intel: [], sources: []
  };
  const headers = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type',
    'access-control-allow-methods': 'GET,OPTIONS'
  };

  try {
    await preview.route('http://127.0.0.1:8787/opportunity-bundle.json', async (route) => {
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({ status: 204, headers });
        return;
      }
      await route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify(bundle) });
    });

    const localUrl = new URL(mapUrl);
    localUrl.searchParams.set('data', 'local');
    localUrl.searchParams.set('bundle', 'http://127.0.0.1:8787/opportunity-bundle.json');
    await preview.goto(localUrl.href, { waitUntil: 'domcontentloaded' });
    await waitForReady(preview);

    assert(await preview.locator('#opportunity-map').getAttribute('data-source') === 'local', 'Local preview source not selected.');
    assert(await filteredCount(preview) === 2, 'Local preview must include reviewed and pending records.');
    assert(!await preview.locator('#om-report-open').isVisible(), 'Local pending preview must not enable reports.');
    assert((await statText(preview, '#om-data-badge')).includes('内部预览'), 'Local preview is not labelled.');
    assert(await preview.locator('#om-list button[data-public-ref="OH-OPP-2026-9979"]').count() === 1, 'Pending preview record missing.');
    await preview.locator('#om-list button[data-public-ref="OH-OPP-2026-9979"]').click();
    await panelOpen(preview, '#om-opportunity-panel');
    const pendingBody = await preview.locator('#om-opportunity-body').textContent();
    assert((pendingBody ?? '').includes('待复核'), 'Pending preview detail is not labelled 待复核.');
    assert(errors.length === 0, 'Local preview page errors: ' + errors.join(' | '));
    console.log('[preview] local private bundle, pending visibility and labelling contracts passed');
  } finally {
    await preview.close();
  }
}

const browser = await chromium.launch();
const pageContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await pageContext.newPage();
await mockSharedAccount(page);
const pageErrors = [];
const consoleErrors = [];

page.on('pageerror', (error) => {
  pageErrors.push(error?.message ?? String(error));
});
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text());
});

let failure = null;
let observed = null;

try {
  observed = await main(page);
  await testLiveMode(pageContext);
  await testLocalPreview(pageContext);

  assert(pageErrors.length === 0, `Page errors: ${pageErrors.join(' | ')}`);
  const fatalConsoleErrors = consoleErrors.filter((text) => !isIgnorableConsoleError(text));
  assert(fatalConsoleErrors.length === 0, `Console errors: ${fatalConsoleErrors.join(' | ')}`);
} catch (error) {
  failure = error;
  try {
    mkdirSync(path.dirname(failureShot), { recursive: true });
    await page.screenshot({ path: failureShot, fullPage: false });
    console.error(`Failure screenshot: ${failureShot}`);
  } catch (screenshotError) {
    console.error(`Could not capture failure screenshot: ${screenshotError.message}`);
  }
} finally {
  await pageContext.close().catch(() => undefined);
  await browser.close().catch(() => undefined);
}

if (failure) {
  console.error(`\nOpportunity Map contract FAILED against ${mapUrl}`);
  console.error(failure.message);
  process.exit(1);
}

const ignoredConsoleErrors = consoleErrors.filter((text) => isIgnorableConsoleError(text));
console.log(`Opportunity Map contract passed against ${mapUrl}`);
console.log(
  `  stats: opportunities=${observed.opportunities}, countries=${observed.countries}, closingSoon=${observed.closingSoon}`
);
console.log(
  `  CN dossier: intel=${observed.countryIntel}; category=seismic filtered=${observed.seismic}; search=PTTEP filtered=${observed.pttep}`
);
console.log(
  `  errors: pageErrors=0, consoleErrorsIgnored=${ignoredConsoleErrors.length}, consoleErrorsFatal=0`
);
