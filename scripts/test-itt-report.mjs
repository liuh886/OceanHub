import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mockSharedAccount } from './helpers/mock-shared-account.mjs';

const configured = process.env.OCEANHUB_TEST_BASE_URL || 'http://127.0.0.1:4321/OceanHub/';
const base = new URL(configured.endsWith('/') ? configured : `${configured}/`);
base.search = '';
base.hash = '';

const AS_OF = '2026-12-24T00:00:00+00:00';
const session = (role) => role
  ? { access_token: `${role}-token`, user: { id: `${role}-user`, email: `${role}@example.test` } }
  : null;

const futureRow = {
  opportunity_id: 'opp-future',
  public_ref: 'OH-ITT-2026-9001',
  title: 'Sensitive future ITT',
  record_type: 'tender',
  stage: 'tender',
  lifecycle: 'tender',
  country_code: 'NO',
  deadline_at: '2026-12-27T04:00:00+00:00',
  deadline_timezone: 'Europe/Oslo',
  bucket: 'future_7d',
  time_to_deadline_hours: 76,
  is_closed: false,
  value_amount: 500,
  value_currency: 'EUR',
  next_step: 'Submit technical annex',
  blocker: 'Clarification pending',
  needs_decision: true,
  updated_at: '2026-12-23T10:00:00+00:00',
  version: 'row-version-future'
};
const overdueRow = {
  opportunity_id: 'opp-overdue',
  public_ref: 'OH-ITT-2026-9002',
  title: 'Sensitive overdue ITT',
  record_type: 'tender',
  stage: 'bidding',
  lifecycle: 'bidding',
  country_code: 'NO',
  deadline_at: '2026-12-23T22:00:00+00:00',
  deadline_timezone: 'UTC',
  bucket: 'overdue',
  time_to_deadline_hours: -2,
  is_closed: false,
  value_amount: 1000,
  value_currency: 'USD',
  next_step: 'Call client',
  blocker: null,
  needs_decision: false,
  updated_at: '2026-12-23T09:00:00+00:00',
  version: 'row-version-overdue'
};
const missingRow = {
  opportunity_id: 'opp-missing',
  public_ref: 'OH-ITT-2026-9003',
  title: 'Sensitive missing-deadline ITT',
  record_type: 'lead',
  stage: 'identified',
  lifecycle: 'identified',
  country_code: 'NO',
  deadline_at: null,
  deadline_timezone: null,
  bucket: 'missing_deadline',
  time_to_deadline_hours: null,
  is_closed: false,
  value_amount: null,
  value_currency: null,
  next_step: null,
  blocker: null,
  needs_decision: false,
  updated_at: '2026-12-22T08:00:00+00:00',
  version: 'row-version-missing'
};

const ownerReport = {
  as_of: AS_OF,
  window_start: AS_OF,
  window_end: '2026-12-31T00:00:00+00:00',
  display_timezone: 'Asia/Shanghai',
  version: 'abc123def4567890aaaa',
  updated_at: '2026-12-23T12:00:00+00:00',
  summary: {
    unique_itt: 4,
    active_open: 3,
    future_7d: 1,
    overdue_open: 1,
    needs_decision: 1,
    missing_deadline: 1,
    closed: 1,
    amounts_by_currency: [
      { currency: 'EUR', total: 500, count: 1 },
      { currency: 'USD', total: 1000, count: 1 }
    ]
  },
  // Deliberately unsorted to verify the client sorts by deadline.
  rows: [
    { ...futureRow, deadline_at: '2026-12-27T04:00:00+00:00' },
    missingRow,
    overdueRow
  ]
};

const emptyReport = {
  as_of: AS_OF,
  window_start: AS_OF,
  window_end: '2026-12-31T00:00:00+00:00',
  display_timezone: 'Asia/Shanghai',
  version: 'empty-version-000',
  updated_at: null,
  summary: {
    unique_itt: 0,
    active_open: 0,
    future_7d: 0,
    overdue_open: 0,
    needs_decision: 0,
    missing_deadline: 0,
    closed: 0,
    amounts_by_currency: []
  },
  rows: []
};

const otherReport = {
  as_of: AS_OF,
  window_start: AS_OF,
  window_end: '2026-12-31T00:00:00+00:00',
  display_timezone: 'Asia/Shanghai',
  version: 'other-version-000',
  updated_at: '2026-12-23T11:00:00+00:00',
  summary: {
    unique_itt: 1,
    active_open: 1,
    future_7d: 1,
    overdue_open: 0,
    needs_decision: 0,
    missing_deadline: 0,
    closed: 0,
    amounts_by_currency: []
  },
  rows: [{
    opportunity_id: 'opp-other',
    public_ref: 'OH-ITT-2026-9004',
    title: 'Sensitive other ITT',
    record_type: 'tender',
    stage: 'tender',
    lifecycle: 'tender',
    country_code: 'NO',
    deadline_at: '2026-12-26T00:00:00+00:00',
    deadline_timezone: 'UTC',
    bucket: 'future_7d',
    time_to_deadline_hours: 48,
    is_closed: false,
    value_amount: null,
    value_currency: null,
    next_step: null,
    blocker: null,
    needs_decision: false,
    updated_at: '2026-12-23T11:00:00+00:00',
    version: 'row-version-other'
  }]
};

const ownerDetail = {
  as_of: AS_OF,
  version: 'detail-version-000',
  updated_at: '2026-12-23T12:00:00+00:00',
  opportunity_id: 'opp-future',
  row: futureRow,
  events: [{
    event_id: 'ev-1',
    event_type: 'milestone',
    payload: { next_step: 'Submit technical annex', detail_marker: 'DETAIL_MARKER' },
    actor: 'owner-user',
    created_at: '2026-12-23T10:00:00+00:00',
    is_milestone: true
  }],
  milestones: [{
    event_id: 'ev-1',
    event_type: 'milestone',
    payload: { next_step: 'Submit technical annex', detail_marker: 'DETAIL_MARKER' },
    actor: 'owner-user',
    created_at: '2026-12-23T10:00:00+00:00',
    is_milestone: true
  }],
  changes: []
};

const headers = {
  'content-type': 'application/json',
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'apikey,authorization,content-type,accept',
  'access-control-allow-methods': 'POST,OPTIONS'
};

const browser = await chromium.launch();
const errors = [];
const pages = [];
const pendingGates = [];

function gate() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve, hit: false };
}

async function newIttPage({ role = null, reportGate = null } = {}) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  pages.push(page);
  if (reportGate) pendingGates.push(reportGate);
  const calls = { report: [], detail: [] };
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    const original = window.fetch;
    window.__ittFetchCalls = [];
    window.fetch = function patchedFetch(input, init) {
      const url = typeof input === 'string' ? input : input?.url;
      if (typeof url === 'string' && url.includes('/rest/v1/rpc/om_my_itt_')) {
        window.__ittFetchCalls.push({ url, cache: init?.cache ?? null, credentials: init?.credentials ?? null });
      }
      return original.apply(this, arguments);
    };
  });
  await mockSharedAccount(page, { session: session(role) });
  await page.route((url) => url.origin !== base.origin
    && url.hostname !== 'liuh886.github.io'
    && !url.hostname.endsWith('.supabase.co'), (route) => route.abort());
  await page.route((url) => url.pathname.startsWith('/rest/v1/rpc/om_my_itt_'), async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers });
      return;
    }
    const url = new URL(request.url());
    const token = request.headers().authorization || '';
    const body = request.postDataJSON?.() ?? {};
    assert.equal(request.method(), 'POST', 'personal ITT RPC must be POST');
    const apikey = request.headers().apikey || '';
    assert(apikey.startsWith('sb_publishable_'), 'RPC must use the browser-safe publishable key');
    if (url.pathname.endsWith('/om_my_itt_report')) {
      calls.report.push({ token, body });
      if (reportGate && token === 'Bearer owner-token') {
        reportGate.hit = true;
        await reportGate.promise;
      }
      if (token === 'Bearer owner-token') {
        await route.fulfill({ status: 200, headers, body: JSON.stringify(ownerReport) });
      } else if (token === 'Bearer empty-token') {
        await route.fulfill({ status: 200, headers, body: JSON.stringify(emptyReport) });
      } else if (token === 'Bearer other-token') {
        await route.fulfill({ status: 200, headers, body: JSON.stringify(otherReport) });
      } else if (token === 'Bearer unauthorized-token') {
        await route.fulfill({
          status: 403,
          headers,
          body: JSON.stringify({ code: '42501', message: 'permission denied for function om_my_itt_report' })
        });
      } else {
        await route.fulfill({
          status: 401,
          headers,
          body: JSON.stringify({ code: '42501', message: 'Authentication required' })
        });
      }
      return;
    }
    if (url.pathname.endsWith('/om_my_itt_detail')) {
      calls.detail.push({ token, body });
      if (token === 'Bearer owner-token' && body.p_opportunity_id === 'opp-future') {
        await route.fulfill({ status: 200, headers, body: JSON.stringify(ownerDetail) });
      } else {
        await route.fulfill({
          status: 403,
          headers,
          body: JSON.stringify({ code: '42501', message: 'ITT detail not available to current owner' })
        });
      }
      return;
    }
    await route.fulfill({ status: 404, headers, body: '{}' });
  });
  return { page, calls };
}

async function waitForPrivateBody(page, marker) {
  return page.locator('body').textContent().then((text) => Boolean(text && text.includes(marker)));
}

async function assertNoPrivateStorage(page) {
  const storage = await page.evaluate(() => ({
    local: Object.entries(localStorage),
    session: Object.entries(sessionStorage),
    title: document.title,
    href: location.href
  }));
  const serialized = JSON.stringify(storage);
  for (const marker of ['Sensitive', 'Submit technical annex', 'DETAIL_MARKER', 'opp-future']) {
    assert(!serialized.includes(marker), `Private marker leaked into browser storage/title/url: ${marker}`);
  }
}

try {
  // -------------------------------------------------------------------------
  // 1. Signed-out state: no RPC, no private DOM, no cached data.
  // -------------------------------------------------------------------------
  const guest = await newIttPage({ role: null });
  await guest.page.goto(new URL('itt/', base).href, { waitUntil: 'domcontentloaded' });
  await guest.page.waitForFunction(() =>
    document.querySelector('#itt-state')?.textContent.includes('请使用统一账号登录'));
  assert.equal(await guest.page.locator('#itt-content').isVisible(), false, 'private content must stay hidden while signed out');
  assert.equal(await guest.page.locator('#itt-login-primary').isVisible(), true, 'signed-out login action visible');
  assert.equal(guest.calls.report.length, 0, 'signed-out visitor must not call report RPC');
  assert.equal(await waitForPrivateBody(guest.page, 'Sensitive future ITT'), false);
  await assertNoPrivateStorage(guest.page);
  console.log('PASS signed-out state hides private content and makes no private RPC');

  // -------------------------------------------------------------------------
  // 2. Unauthorized authenticated account.
  // -------------------------------------------------------------------------
  await guest.page.evaluate((value) => window.__mockOceanHubAccount.setSession(value), session('unauthorized'));
  await guest.page.waitForFunction(() =>
    document.querySelector('#itt-state')?.textContent.includes('无权读取个人 ITT 汇报'));
  assert.equal(await guest.page.locator('#itt-content').isVisible(), false);
  assert.equal(guest.calls.report.length, 1);
  assert.equal(guest.calls.report[0].token, 'Bearer unauthorized-token');
  await assertNoPrivateStorage(guest.page);
  console.log('PASS unauthorized account shows role error without private data');

  // -------------------------------------------------------------------------
  // 3. Owner report: header, summary, amounts, sorted rows, detail, 16:9.
  // -------------------------------------------------------------------------
  const owner = await newIttPage({ role: 'owner' });
  await owner.page.goto(new URL('itt/', base).href, { waitUntil: 'domcontentloaded' });
  await owner.page.waitForSelector('#itt-content', { state: 'visible' });
  await owner.page.waitForSelector('#itt-rows .itt-row');

  assert.equal(await owner.page.getByRole('heading', { level: 1 }).textContent(), '本周汇报');
  assert.equal(await owner.page.locator('#itt-as-of').textContent(), '2026-12-24 08:00',
    'as-of must display in Asia/Shanghai');
  assert.match(await owner.page.locator('#itt-asof-original').textContent(), /2026-12-24T00:00:00\+00:00/,
    'original timestamp retained');
  assert.match(await owner.page.locator('#itt-version').textContent(), /abc123def456/);

  assert.equal(await owner.page.locator('#itt-card-future7d').textContent(), '1');
  assert.equal(await owner.page.locator('#itt-card-overdue').textContent(), '1');
  assert.equal(await owner.page.locator('#itt-card-decision').textContent(), '1');
  assert.equal(await owner.page.locator('#itt-card-missing').textContent(), '1');
  assert.match(await owner.page.locator('#itt-summary-note').textContent(), /唯一 ITT 4 项.*已关闭 1 项/);

  const amountsText = await owner.page.locator('#itt-amounts').textContent();
  assert.match(amountsText, /EUR 500\.00/);
  assert.match(amountsText, /USD 1,000\.00/);
  assert.match(await owner.page.locator('#itt-amounts-note').textContent(), /未披露金额不计为 0/);
  assert.match(await owner.page.locator('#itt-content').textContent(), /不显示周环比/,
    'no invented week-over-week comparison');

  const rows = owner.page.locator('#itt-rows .itt-row');
  assert.equal(await rows.count(), 3, 'closed rows are not rendered');
  assert.match(await rows.nth(0).textContent(), /Sensitive overdue ITT/, 'rows sorted by deadline (overdue first)');
  assert.match(await rows.nth(0).textContent(), /已逾期未关闭/);
  assert.match(await rows.nth(0).textContent(), /已逾期 2 小时/);
  assert.match(await rows.nth(1).textContent(), /Sensitive future ITT/);
  assert.match(await rows.nth(1).textContent(), /未来 7 天到期/);
  assert.match(await rows.nth(1).textContent(), /剩余 3 天 4 小时/);
  assert.match(await rows.nth(1).textContent(), /阶段：招标/);
  assert.match(await rows.nth(1).textContent(), /截止（Asia\/Shanghai）：2026-12-27 12:00/);
  assert.match(await rows.nth(1).textContent(), /原始时区：Europe\/Oslo/);
  assert.match(await rows.nth(1).textContent(), /下一步：Submit technical annex/);
  assert.match(await rows.nth(1).textContent(), /阻塞项：Clarification pending/);
  assert.match(await rows.nth(1).textContent(), /需要决策/);
  assert.match(await rows.nth(2).textContent(), /Sensitive missing-deadline ITT/);
  assert.match(await rows.nth(2).textContent(), /缺截止日期/);

  const fetchCalls = await owner.page.evaluate(() => window.__ittFetchCalls);
  assert(fetchCalls.length >= 1, 'report fetch recorded');
  assert(fetchCalls.every((call) => call.cache === 'no-store'), 'private RPC fetch must use no-store');
  assert(fetchCalls.every((call) => call.credentials === 'omit'), 'private RPC fetch omits credentials');
  await assertNoPrivateStorage(owner.page);

  // Detail is owner-scoped and renders milestones/changes.
  await rows.nth(1).click();
  await owner.page.waitForSelector('#itt-detail', { state: 'visible' });
  await owner.page.waitForFunction(() =>
    document.querySelector('#itt-detail-body')?.textContent.includes('DETAIL_MARKER'));
  assert.equal(owner.calls.detail.length, 1);
  assert.equal(owner.calls.detail[0].token, 'Bearer owner-token');
  assert.equal(owner.calls.detail[0].body.p_opportunity_id, 'opp-future');
  assert.match(await owner.page.locator('#itt-detail-body').textContent(), /里程碑/);
  await owner.page.locator('#itt-detail-close').click();
  assert.equal(await owner.page.locator('#itt-detail').isVisible(), false);

  // 16:9 presentation freezes the same response and hides nav/sensitive fields.
  const reportCallsBeforePresent = owner.calls.report.length;
  await owner.page.locator('#itt-present').click();
  await owner.page.waitForFunction(() => document.body.classList.contains('itt-presenting'));
  assert.equal(owner.calls.report.length, reportCallsBeforePresent, 'presentation must not refetch');
  assert.equal(await owner.page.locator('#main-nav').isVisible(), false, 'presentation hides navigation');
  assert.equal(await owner.page.locator('#itt-top-actions').isVisible(), false);
  assert.equal(await owner.page.locator('#itt-exit-present').isVisible(), true);
  assert.equal(await owner.page.locator('#itt-rows .itt-row').nth(1).locator('[data-sensitive="true"]').first().isVisible(), false,
    'presentation hides sensitive row fields');
  assert.equal(await owner.page.locator('#itt-amounts').isVisible(), false, 'presentation hides amount detail');
  const stageBox = await owner.page.locator('#itt-report').boundingBox();
  assert(stageBox, 'presentation stage exists');
  const ratio = stageBox.width / stageBox.height;
  assert(Math.abs(ratio - 16 / 9) < 0.03, `presentation stage must be 16:9, got ${ratio}`);
  assert.equal(owner.calls.report.length, reportCallsBeforePresent, 'frozen response reused during presentation');

  await owner.page.locator('#itt-exit-present').click();
  await owner.page.waitForFunction(() => !document.body.classList.contains('itt-presenting'));
  assert.equal(owner.page.url(), new URL('itt/', base).href, 'presentation does not leak state into URL');
  assert.equal(await owner.page.locator('#main-nav').isVisible(), true, 'exit restores navigation');
  assert.equal(await owner.page.locator('#itt-rows .itt-row').nth(1).locator('[data-sensitive="true"]').first().isVisible(), true,
    'exit restores sensitive fields');
  assert.equal(owner.calls.report.length, reportCallsBeforePresent, 'exit uses loaded response without refetch');

  // Print is disabled by default; only the internal notice prints.
  await owner.page.emulateMedia({ media: 'print' });
  assert.equal(await owner.page.locator('#itt-content').isVisible(), false, 'private report hidden in print');
  assert.equal(await owner.page.locator('#itt-print-notice').isVisible(), true, 'print shows internal notice');
  await owner.page.emulateMedia({ media: 'screen' });
  assert.equal(await owner.page.locator('#itt-content').isVisible(), true);
  assert.equal(await owner.page.locator('a[download]').count(), 0, 'no download links by default');

  // Mobile width has no horizontal overflow.
  await owner.page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await owner.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true,
    'normal report must not overflow at 390px');
  await owner.page.setViewportSize({ width: 1280, height: 900 });
  console.log('PASS owner report renders summary, sorted rows, detail, 16:9 freeze, print lock and mobile width');

  // -------------------------------------------------------------------------
  // 4. Empty state.
  // -------------------------------------------------------------------------
  const empty = await newIttPage({ role: 'empty' });
  await empty.page.goto(new URL('itt/', base).href, { waitUntil: 'domcontentloaded' });
  await empty.page.waitForSelector('#itt-content', { state: 'visible' });
  await empty.page.waitForSelector('#itt-empty', { state: 'visible' });
  assert.match(await empty.page.locator('#itt-empty').textContent(), /当前没有归属到你的 ITT/);
  assert.equal(await empty.page.locator('#itt-rows .itt-row').count(), 0);
  assert.equal(await empty.page.locator('#itt-card-future7d').textContent(), '0');
  console.log('PASS empty report state');

  // -------------------------------------------------------------------------
  // 5. Other owner sees only own report; detail denial is isolated.
  // -------------------------------------------------------------------------
  const other = await newIttPage({ role: 'other' });
  await other.page.goto(new URL('itt/', base).href, { waitUntil: 'domcontentloaded' });
  await other.page.waitForSelector('#itt-rows .itt-row');
  assert.match(await other.page.locator('#itt-rows').textContent(), /Sensitive other ITT/);
  assert.equal(await waitForPrivateBody(other.page, 'Sensitive future ITT'), false, 'other account never sees owner fixture data');
  await other.page.locator('#itt-rows .itt-row').first().click();
  await other.page.waitForFunction(() =>
    document.querySelector('#itt-detail-body')?.textContent.includes('无权查看该 ITT 明细'));
  assert.equal(other.calls.detail[0].body.p_opportunity_id, 'opp-other');
  assert.equal(await waitForPrivateBody(other.page, 'DETAIL_MARKER'), false);
  console.log('PASS detail isolation for other owner');

  // -------------------------------------------------------------------------
  // 6. Logout clears private DOM immediately and discards late responses.
  // -------------------------------------------------------------------------
  const delayed = gate();
  const slow = await newIttPage({ role: 'owner', reportGate: delayed });
  await slow.page.goto(new URL('itt/', base).href, { waitUntil: 'domcontentloaded' });
  const deadline = Date.now() + 10000;
  while (!delayed.hit) {
    if (Date.now() > deadline) throw new Error('Delayed report request never reached the mock');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  await slow.page.evaluate(() => window.__mockOceanHubAccount.setSession(null));
  await slow.page.waitForFunction(() =>
    document.querySelector('#itt-state')?.textContent.includes('请使用统一账号登录'));
  delayed.resolve();
  await slow.page.waitForTimeout(150);
  assert.equal(await slow.page.locator('#itt-content').isVisible(), false, 'late report must not repopulate after logout');
  assert.equal(await waitForPrivateBody(slow.page, 'Sensitive future ITT'), false);
  await assertNoPrivateStorage(slow.page);
  assert.deepEqual(errors, []);
  console.log('PASS logout clears private report and discards late response');

  console.log('OceanHub personal ITT report browser contract passed.');
} finally {
  for (const pending of pendingGates) pending?.resolve?.();
  await Promise.all(pages.map((page) => page.close()));
  await browser.close();
}
