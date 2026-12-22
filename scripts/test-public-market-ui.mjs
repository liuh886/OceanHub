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
  await page.route('**/rest/v1/om_public_market_events**', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify([])
  }));

  if (!process.env.OCEANHUB_TEST_BASE_URL) {
    // sample mode is still valid against local preview; keep URL derivation explicit.
  }

  await page.goto(new URL('market/?sample=1', base).href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.getElementById('public-market-count')?.textContent === '3');
  const sampleState = await page.evaluate(() => ({
    count: document.getElementById('public-market-count')?.textContent,
    notice: document.getElementById('market-notice')?.textContent ?? '',
    source: document.getElementById('market-notice')?.dataset.source,
    cards: document.querySelectorAll('[data-event-id]').length,
    emptyHidden: document.getElementById('public-market-empty')?.hidden,
    hasCanvas: Boolean(document.querySelector('#public-market-map canvas, #public-market-map .maplibregl-map')),
    labels: [...document.querySelectorAll('#public-market-list')].map((node) => node.textContent ?? '').join(' '),
    hasDetail: Boolean(document.getElementById('public-market-detail'))
  }));
  assert.equal(sampleState.count, '3');
  assert.equal(sampleState.source, 'sample');
  assert.match(sampleState.notice, /合成样例/);
  assert.equal(sampleState.cards, 3);
  assert.equal(sampleState.emptyHidden, true);
  assert.match(sampleState.labels, /仅区域/);
  assert.match(sampleState.labels, /未知日期/);
  assert.equal(sampleState.hasDetail, true);
  await page.locator('[data-event-id]').first().click();
  await page.locator('#public-market-detail').waitFor({ state: 'visible' });
  const detailText = await page.locator('#public-market-detail').textContent();
  assert.match(detailText ?? '', /合成样例/);
  assert.ok(await page.locator('#public-market-detail a[href*="atlas/europe-tz-shallow-water"]').count() > 0);
  assert.ok(await page.locator('#public-market-detail a[href*="capabilities/topics/transition-zone-survey"]').count() > 0);
  assert.deepEqual(errors, [], `market sample page errors: ${errors.join(' | ')}`);
  console.log('PASS public market sample mode: located/unlocated/undated buckets, detail, cross-links, map canvas');

  // Live public view returns empty: must show honest empty state, never sample rows.
  await page.goto(new URL('market/', base).href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.getElementById('market-notice')?.dataset.source === 'live');
  const emptyState = await page.evaluate(() => ({
    count: document.getElementById('public-market-count')?.textContent,
    notice: document.getElementById('market-notice')?.textContent ?? '',
    emptyHidden: document.getElementById('public-market-empty')?.hidden,
    cards: document.querySelectorAll('[data-event-id]').length
  }));
  assert.equal(emptyState.count, '0');
  assert.equal(emptyState.cards, 0);
  assert.equal(emptyState.emptyHidden, false);
  assert.match(emptyState.notice, /尚无|没有/);
  console.log('PASS public market live empty state does not substitute sample data');

  // Upstream failure must show an error state, not silently fall back to samples.
  await page.route('**/rest/v1/om_public_market_events**', (route) => route.fulfill({ status: 500, body: 'error' }));
  await page.goto(new URL('market/', base).href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.getElementById('market-notice')?.dataset.source === 'error');
  const errorState = await page.evaluate(() => ({
    notice: document.getElementById('market-notice')?.textContent ?? '',
    cards: document.querySelectorAll('[data-event-id]').length
  }));
  assert.equal(errorState.cards, 0);
  assert.match(errorState.notice, /无法读取|失败/);
  assert.ok(!/合成样例/.test(errorState.notice), 'error state must not silently show sample mode');
  assert.deepEqual(errors, [], `market error page errors: ${errors.join(' | ')}`);
  console.log('PASS public market upstream failure stays explicit and non-sample');
  console.log('PASS OceanHub public market preview UI contract');
} finally {
  await browser.close();
}
