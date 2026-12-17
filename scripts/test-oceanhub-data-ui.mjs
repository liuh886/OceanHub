import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mockSharedAccount } from './helpers/mock-shared-account.mjs';

const base = new URL(process.env.OCEANHUB_TEST_BASE_URL || 'http://127.0.0.1:4321/OceanHub/');
const session = role => role ? { access_token: `${role}-token`, user: { id: `${role}-user`, email: `${role}@example.test` } } : null;
const country = { country_code: 'GB', iso_numeric: '826', name_zh: '英国', name_en: 'United Kingdom',
  region: 'Europe', market_stage: 'active', summary_zh: 'Test context', centroid_lat: 54, centroid_lon: -2, map_enabled: true, visibility: 'public' };
const opportunity = (id, visibility, title) => ({ opportunity_id: `00000000-0000-4000-8000-${id.padStart(12, '0')}`,
  public_ref: `OH-OPP-2026-${id}`, record_type: 'tender', title, country_code: 'GB', lat: 55, lon: -1,
  location_confidence: 'approx', business_category: 'seismic', size_tier: 'S', lifecycle: 'tender', display_status: 'tender',
  deadline_at: null, value_usd_est: null, visibility, updated_at: '2026-12-06T00:00:00Z', is_sample: false,
  review_status: 'reviewed', summary: `${title} detail`, service_types: [], size_source: 'unknown', value_amount: null,
  value_currency: null, client_org_id: null, source_id: null, parse_confidence: 1 });
const publicOpportunity = opportunity('9001', 'public', 'Public opportunity');
const privateOpportunity = opportunity('9002', 'internal', 'Private ITT title');
const layer = (id, geometry_type) => ({ layer_id: id, title_zh: `内部 ${id}`, title_en: id, geometry_type,
  style: { color: '#a78bfa' }, default_visible: true, min_zoom: 0, max_zoom: 22, visibility: 'internal', review_status: 'reviewed' });
const feature = (id, geometry) => ({ feature_id: id, layer_id: id, geometry,
  properties: { title: `Private ${id}`, sourceName: 'Fixture source' }, visibility: 'internal', review_status: 'reviewed', is_sample: false });
const layers = [layer('facilities', 'point'), layer('corridors', 'line'), layer('leaseblocks', 'polygon')];
const features = [feature('facilities', { type: 'Point', coordinates: [-1, 55] }),
  feature('corridors', { type: 'LineString', coordinates: [[-2, 54], [1, 55]] }),
  feature('leaseblocks', { type: 'Polygon', coordinates: [[[-2, 54], [1, 54], [1, 55], [-2, 54]]] }),
  { ...feature('facilities', { type: 'Point', coordinates: [10, 60] }), feature_id: 'sample-feature', is_sample: true, properties: { title: 'Sample must never render' } }];
const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'apikey,authorization,content-type,accept',
  'access-control-allow-methods': 'GET,POST,OPTIONS' };
const browser = await chromium.launch();
const errors = [];
const pages = [];
let releaseIndex = null, releaseDetail = null, releaseDocuments = null;
let blockedIndex = false, blockedDetail = false, documentsRequested = false;
let validateRequests = 0, importRequests = 0;

async function pageFor(role = null) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } }); pages.push(page);
  await mockSharedAccount(page, { session: session(role) });
  page.on('pageerror', error => errors.push(error.message));
  await page.route(/https:\/\/[^/]*carto[^/]*\/.*style\.json/, route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ version: 8, sources: {}, layers: [] }) }));
  await page.route(url => url.pathname.startsWith('/rest/v1/om_'), async route => {
    if (route.request().method() === 'OPTIONS') { await route.fulfill({ status: 204, headers }); return; }
    const request = route.request(); const url = new URL(request.url()); const table = url.pathname.split('/').at(-1);
    const token = request.headers().authorization || '';
    const member = token === 'Bearer member-token' || token === 'Bearer admin-token';
    if (member && table === 'om_map_index' && releaseIndex) { blockedIndex = true; await releaseIndex.promise; }
    if (member && table === 'om_opportunities' && releaseDetail) { blockedDetail = true; await releaseDetail.promise; }
    let rows = table === 'om_countries' ? [country]
      : table === 'om_map_index' || table === 'om_opportunities' ? [publicOpportunity, ...(member ? [privateOpportunity] : [])]
      : table === 'om_layers' ? member ? layers : []
      : table === 'om_map_features' ? member ? features : [] : [];
    for (const [key, value] of url.searchParams) {
      if (value.startsWith('eq.')) rows = rows.filter(row => String(row[key]) === value.slice(3));
      if (value.startsWith('in.(')) rows = rows.filter(row => value.slice(4, -1).split(',').includes(String(row[key])));
    }
    await route.fulfill({ headers, contentType: 'application/json', body: JSON.stringify(rows) });
  });
  await page.route('**/functions/v1/oceanhub-data', async route => {
    if (route.request().method() === 'OPTIONS') { await route.fulfill({ status: 204, headers }); return; }
    const body = route.request().postDataJSON();
    const admin = route.request().headers().authorization === 'Bearer admin-token';
    let result;
    if (body.action === 'whoami') result = { user: session(admin ? 'admin' : 'ordinary').user, membership: admin ? { role: 'admin', status: 'active' } : null,
      isGlobalAdmin: admin, canEdit: admin, canReview: admin };
    else if (body.action === 'queue') {
      assert(admin);
      const old = { ...privateOpportunity, title:'Historical ITT 201', public_ref:'OH-OPP-2026-0201' };
      const hit=body.search === old.public_ref;
      result = { opportunities: [hit || body.page>0 ? old : { ...privateOpportunity, review_status: 'pending_review' }], layers, total:hit?1:201 };
    } else if (body.action === 'import_bundle') {
      assert(admin);
      if (body.dryRun) validateRequests++; else {assert.equal(body.snapshot,'a'.repeat(64));importRequests++;}
      assert(!body.reviewStatus && !body.visibility, 'Import must not set publication state from the browser');
      result = { ok: true, counts: { opportunities: 1 }, errors: [], warnings: [],snapshot:'a'.repeat(64),
        summary:{added:0,changed:1,unchanged:3,conflict:0},changes:[{index:0,ref:'OH-OPP-2026-0001',kind:'changed',
          fields:[{field:'deadline_at',before:'2026-12-19',after:'2027-01-16'}]}] };
    } else if (body.action === 'list_documents') {
      if (releaseDocuments) { documentsRequested = true; await releaseDocuments.promise; }
      result = { documents: [{ document_id: 'private-doc', filename: 'Private original.pdf' }] };
    } else if (body.action === 'sign_document') result = { signedUrl: 'https://blgwlycfcwvsupmqyqwn.supabase.co/storage/v1/object/sign/test?token=fixture', expiresIn: 60 };
    else result = { ok: true };
    await route.fulfill({ headers, contentType: 'application/json', body: JSON.stringify(result) });
  });
  return page;
}
const waitMap = page => page.waitForFunction(() => Boolean(window.__opportunityMap), null, { timeout: 20000 });
const setSession = (page, role) => page.evaluate(value => window.__mockOceanHubAccount.setSession(value), session(role));
const gate = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
async function waitServer(condition) {
  const deadline = Date.now() + 10000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('Expected request did not reach the delayed server fixture');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

try {
  const map = await pageFor();
  await map.goto(new URL('opportunity-map/?data=supabase', base).href, { waitUntil: 'domcontentloaded' }); await waitMap(map);
  assert.equal(await map.locator('#om-list [data-public-ref="OH-OPP-2026-9001"]').count(), 1);
  assert.equal(await map.locator('#om-list [data-public-ref="OH-OPP-2026-9002"]').count(), 0);
  await setSession(map, 'ordinary');
  await map.waitForFunction(() => document.querySelector('#om-data-badge')?.textContent.includes('已授权数据'));
  assert.equal(await map.locator('#om-list [data-public-ref="OH-OPP-2026-9002"]').count(), 0, 'Ordinary login must not grant internal access');
  await setSession(map, 'member');
  await map.waitForSelector('#om-list [data-public-ref="OH-OPP-2026-9002"]');
  await map.waitForFunction(() => window.__opportunityMap.getMap()?.getLayer('om-business-corridors-line'));
  assert(await map.evaluate(() => Boolean(window.__opportunityMap.getMap().getLayer('om-business-facilities-point'))));
  await map.waitForFunction(() => window.__opportunityMap.getMap()?.getLayer('om-business-leaseblocks-fill'));
  const pointData = await map.evaluate(() => window.__opportunityMap.getMap().getSource('om-business-facilities').getData());
  assert.equal(pointData.features.length, 1, 'Samples must stay out of live business layers for privileged accounts');
  await map.locator('[data-business-layer="corridors"]').uncheck();
  assert.equal(await map.evaluate(() => window.__opportunityMap.getMap().getLayoutProperty('om-business-corridors-line', 'visibility')), 'none');
  await map.locator('[data-business-layer="corridors"]').check();
  assert.equal(await map.evaluate(() => window.__opportunityMap.getMap().getLayoutProperty('om-business-corridors-line', 'visibility')), 'visible');
  releaseDetail = gate();
  await map.locator('#om-list [data-public-ref="OH-OPP-2026-9002"]').click();
  await waitServer(() => blockedDetail);
  await setSession(map, null);
  assert(!(await map.locator('body').textContent()).includes('Private ITT title'), 'Logout must synchronously clear list and open panel titles');
  assert(!(await map.locator('body').textContent()).includes('内部 facilities'));
  releaseDetail.resolve(); releaseDetail = null;
  await map.waitForFunction(() => document.querySelector('#om-data-badge')?.textContent.includes('公开数据'));
  assert(!(await map.locator('body').textContent()).includes('Private ITT title detail'), 'Late private detail must not repopulate logged-out UI');
  assert.equal(await map.evaluate(() => Boolean(window.__opportunityMap.getMap().getSource('om-business-facilities'))), false);

  const initial = await pageFor('member'); releaseIndex = gate();
  await initial.goto(new URL('opportunity-map/?data=supabase&opp=OH-OPP-2026-9002', base).href, { waitUntil: 'domcontentloaded' });
  await waitServer(() => blockedIndex);
  await setSession(initial, null); releaseIndex.resolve(); releaseIndex = null;
  await waitMap(initial);
  assert(!(await initial.locator('body').textContent()).includes('Private ITT title'), 'Initial delayed authenticated boot must not adopt rows after logout');

  const ordinary = await pageFor('ordinary');
  await ordinary.goto(new URL('manage/', base).href, { waitUntil: 'domcontentloaded' });
  await ordinary.waitForFunction(() => document.querySelector('#manage-identity')?.textContent.includes('未获内部授权'));
  assert.equal(await ordinary.locator('#manage-editor').isVisible(), false);
  const admin = await pageFor('admin');
  await admin.goto(new URL('manage/', base).href, { waitUntil: 'domcontentloaded' });
  await admin.waitForSelector('#manage-editor', { state: 'visible' });
  await admin.waitForSelector('#manage-queue article');
  await admin.locator('#manage-queue summary').first().click();
  assert.deepEqual(await admin.locator('#manage-queue article').first().locator('code').allTextContents(),
    [privateOpportunity.public_ref,privateOpportunity.opportunity_id]);
  await admin.locator('#manage-next').click();
  await admin.locator('#manage-queue').getByText('Historical ITT 201').waitFor();
  await admin.locator('#manage-search input').fill('OH-OPP-2026-0201');
  await admin.locator('#manage-search input').press('Enter');
  await admin.waitForFunction(()=>document.querySelector('#manage-count')?.textContent.includes('共 1 条'));
  await admin.locator('#manage-advanced summary').click();
  await admin.locator('#manage-bundle').fill('{"opportunities":[{"extra":{"primary_contact":"PRIVATE_VALUE"}}]}');
  await admin.locator('#manage-validate').click();
  await admin.waitForFunction(()=>document.querySelector('#manage-import-report')?.textContent.includes('脱敏'));
  assert(!((await admin.locator('#manage-import-report').textContent()).includes('PRIVATE_VALUE')));
  assert.equal(validateRequests,0);
  await admin.locator('#manage-bundle-file').setInputFiles({name:'accepted.json',mimeType:'application/json',
    buffer:Buffer.from('{"countries":[],"opportunities":[]}')});
  await admin.waitForFunction(() => !document.querySelector('#manage-import').disabled);
  assert.match(await admin.locator('#manage-import-report').textContent(),/2026-12-19 → 2027-01-16/);
  await admin.setViewportSize({width:390,height:844});
  assert(await admin.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Workspace overflows at 390px');
  await admin.setViewportSize({width:1280,height:900});
  await admin.locator('#manage-import').click();
  await admin.waitForFunction(() => document.querySelector('#manage-status')?.textContent.includes('已导入内部待审核'));
  assert.equal(validateRequests, 1); assert.equal(importRequests, 1);
  releaseDocuments = gate();
  await admin.locator('#manage-list-documents').click();
  await waitServer(() => documentsRequested);
  await setSession(admin, null); releaseDocuments.resolve(); releaseDocuments = null;
  await admin.waitForTimeout(100);
  assert.equal(await admin.locator('#manage-editor').isVisible(), false);
  assert.equal(await admin.locator('#manage-bundle').inputValue(), '');
  assert(!(await admin.locator('body').textContent()).includes('Private original.pdf'), 'Late private attachment metadata must not repopulate after logout');
  assert(!(await admin.locator('body').textContent()).includes('Private ITT title'));
  assert(!(await admin.locator('body').textContent()).includes(privateOpportunity.opportunity_id));
  assert.deepEqual(errors, []);
  console.log('OceanHub authenticated data UI passed: anonymous/ordinary/member/admin isolation, point/line/polygon overlays, sample exclusion, delayed initial boot and detail logout, validate/import, private attachment clearing.');
} finally {
  releaseIndex?.resolve(); releaseDetail?.resolve(); releaseDocuments?.resolve();
  await Promise.all(pages.map(page => page.close())); await browser.close();
}
