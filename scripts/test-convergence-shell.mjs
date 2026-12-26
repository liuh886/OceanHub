import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mockSharedAccount } from './helpers/mock-shared-account.mjs';

const origin = process.env.OCEANHUB_TEST_ORIGIN ?? 'http://127.0.0.1:4321';
const configured = process.env.OCEANHUB_TEST_BASE_URL ?? `${origin.replace(/\/+$/, '')}/OceanHub/`;
const base = new URL(configured.endsWith('/') ? configured : `${configured}/`);
base.search = '';
base.hash = '';

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockSharedAccount(page);

  await page.goto(new URL('overview/', base).href, { waitUntil: 'networkidle' });
  const navState = await page.evaluate(() => {
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    };
    const nav = document.getElementById('main-nav');
    const visibleNavLinks = nav
      ? [...nav.querySelectorAll('a')].filter(visible).map((link) => (link.textContent ?? '').trim()).filter(Boolean)
      : [];
    const footerLinks = [...document.querySelectorAll('footer a')]
      .map((link) => ({ text: (link.textContent ?? '').trim(), href: link.getAttribute('href') ?? '' }));
    return { visibleNavLinks, footerLinks };
  });
  assert.deepEqual(navState.visibleNavLinks, ['机会地图', 'Atlas 专题图', '能力与方案', '知识库']);
  for (const target of ['europe-atlas/', 'jips/', 'partners/', 'about/', 'scope/', 'kb/']) {
    assert(navState.footerLinks.some((link) => link.href.endsWith(`/${target}`)), `footer missing route ${target}`);
  }
  console.log('PASS primary navigation has four entries (incl. gated KB) and footer retains legacy routes');
  const rootResponse = await page.request.get(base.href);
  assert.equal(rootResponse.status(), 200);
  assert.match(await rootResponse.text(), /id="opportunity-map"/, 'root should render the map-centric home component');
  assert.equal((await page.request.get(new URL('overview/', base).href)).status(), 200, 'overview fallback route must remain available');
  const marketResponse = await page.request.get(new URL('market/', base).href);
  assert.equal(marketResponse.status(), 200, 'public market preview route must be available');
  console.log('PASS root map home, overview fallback and market preview routes');

  await page.goto(new URL('atlas/', base).href, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { level: 1, name: '欧洲哪里分布着 0–5 米极浅水带？' }).waitFor();
  assert.equal(await page.locator('[data-map-slug]').count(), 4, 'Atlas hub must show featured + three region cards');
  assert.equal(await page.locator('a[href$="/europe-atlas/tz/"]').count() > 0, true);
  const order = await page.evaluate(() => {
    const cards = document.querySelector('#europe');
    const methods = document.querySelector('#methods');
    return Boolean(cards && methods && (cards.compareDocumentPosition(methods) & Node.DOCUMENT_POSITION_FOLLOWING));
  });
  assert.equal(order, true, 'Atlas methods/licence content must follow the map index');
  for (const oldRoute of ['europe-atlas/', 'europe-atlas/tz/']) {
    const response = await page.request.get(new URL(oldRoute, base).href);
    assert.equal(response.status(), 200, `legacy route ${oldRoute} must stay available`);
  }
  console.log('PASS Atlas hub problem-first feature, index, legacy routes and methods order');

  await page.goto(new URL('capabilities/', base).href, { waitUntil: 'networkidle' });
  const totalBefore = await page.locator('[data-capability]').count();
  assert(totalBefore >= 45);
  assert.equal(await page.locator('[id^="topic-"]').count(), 3, 'three core capability topics expected');
  await page.locator('#capability-search').fill('fiber');
  await page.waitForFunction(() => {
    const cards = [...document.querySelectorAll('[data-capability]')];
    return cards.some((card) => card.id === 'distributed-fiber-sensing' && !card.hidden) &&
      cards.some((card) => card.hidden);
  });
  const fiberVisible = await page.locator('#distributed-fiber-sensing').evaluate((element) => !element.hidden);
  assert.equal(fiberVisible, true);
  await page.locator('#capability-search').fill('zzzzqqqq');
  await page.locator('#capability-empty').waitFor({ state: 'visible' });
  assert.equal(await page.locator('[data-capability]:visible').count(), 0);
  await page.locator('[data-clear-capability-search]').click();
  assert.equal(await page.locator('[data-capability]:visible').count(), totalBefore);
  assert.equal(await page.locator('#capability-directory').count(), 1);
  console.log('PASS capabilities question search, empty state, clear action and directory');

  const worker = await page.request.get(new URL('sw.js', base).href);
  assert.equal(worker.status(), 200);
  const workerText = await worker.text();
  assert.match(workerText, /isPrivateRequest/);
  assert.match(workerText, /dataMode === 'supabase'/);
  assert.match(workerText, /relativePath === '\/kb'/);
  assert.match(workerText, /Private OceanHub pages and data cannot be saved offline/);
  console.log('PASS service worker declares private-path cache bypass (incl. /kb/)');
  assert.deepEqual(errors, [], `convergence shell page errors: ${errors.join(' | ')}`);
  console.log('PASS OceanHub convergence shell contract');
} finally {
  await browser.close();
}
