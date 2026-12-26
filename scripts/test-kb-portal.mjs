/**
 * Browser contract test for the internal-member-only `/kb/` portal.
 *
 * Verifies:
 *   1. Zero Geotech KB payload exists in built `dist/`.
 *   2. Anonymous visitor sees login prompt; private card & buttons stay hidden.
 *   3. Authenticated non-member (403 on POST /kb/session) is denied.
 *   4. Active internal member sees KPIs, quick routes, part-filterable drawer.
 *   5. When `.private/geotech-kb-publish/` is present locally, opens both the
 *      reader (verifying Chinese-named images load) and the 3D sandbox (verifying
 *      zero external CDN requests and zero CSP/console errors).
 *   6. Account sign-out clears the portal DOM and sends DELETE /kb/session.
 *   7. Service Worker declares `/kb/` as private (never cached offline).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { mockSharedAccount } from './helpers/mock-shared-account.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST_DIR = path.join(REPO_ROOT, 'dist');
const PRIVATE_KB_DIR = path.join(REPO_ROOT, '.private', 'geotech-kb-publish');

// 1. Static isolation check: dist/ must never contain Geotech KB payload.
function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const distFiles = walk(DIST_DIR).map((f) => path.relative(DIST_DIR, f).replace(/\\/g, '/'));
assert(!distFiles.some((f) => f.includes('sandbox-3d') || f.includes('kb/reader') || f.includes('海洋勘察')),
  'Built dist/ must never contain Geotech KB reader or 3D sandbox assets.');
console.log('PASS dist/ contains zero Geotech KB payload');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json'
};

const syntheticManifest = {
  schema_version: '1.0',
  id: 'oceanhub-geotech-kb',
  title_zh: '海洋工程勘察知识库',
  title_en: 'Offshore Site Investigation Handbook (Sanitized)',
  summary_zh: '合成测试清单',
  version: '2026.12.25',
  updated_at: '2026-12-25',
  entry_url: 'kb/reader/',
  sandbox_url: 'kb/reader/sandbox-3d.html',
  stats: { parts: 2, chapters: 2, sections: 4, tables: 2, campaigns: 1, images: 1 },
  quick_routes: [
    { label_zh: '技术选型', label_en: 'Selection', href: 'kb/reader/#c0' },
    { label_zh: '3D 沙盘', label_en: '3D Sandbox', href: 'kb/reader/sandbox-3d.html' }
  ],
  parts: [
    { code: 'PART I', name: '第一篇 · 测试', range: [1, 1] },
    { code: 'PART II', name: '第二篇 · 测试', range: [2, 2] }
  ],
  chapters: [
    { number: 1, id: 'ch01', deep_link: 'kb/reader/#c0', title: '第一章 测试', question: '问题一？', section_count: 2 },
    { number: 2, id: 'ch02', deep_link: 'kb/reader/#c1', title: '第二章 测试', question: '问题二？', section_count: 2 }
  ],
  redaction_notice: '测试脱敏说明'
};

const hasLocalPrivate = fs.existsSync(path.join(PRIVATE_KB_DIR, 'manifest.json'));
const liveManifest = hasLocalPrivate
  ? JSON.parse(fs.readFileSync(path.join(PRIVATE_KB_DIR, 'manifest.json'), 'utf8'))
  : syntheticManifest;

let sessionStatus = 401;
let sessionCookieActive = false;
let deleteCalled = false;

const server = http.createServer((req, res) => {
  const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
  const pathname = reqUrl.pathname;

  if (pathname === '/kb/session') {
    if (req.method === 'DELETE') {
      deleteCalled = true;
      sessionCookieActive = false;
      res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': '__Secure-ohkb=; Path=/kb/; Max-Age=0' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.method === 'POST') {
      if (sessionStatus === 200) {
        sessionCookieActive = true;
        res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': '__Secure-ohkb=test; Path=/kb/; HttpOnly' });
        res.end(JSON.stringify({ ok: true, role: 'viewer' }));
      } else {
        sessionCookieActive = false;
        res.writeHead(sessionStatus, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'denied' }));
      }
      return;
    }
  }

  if (pathname === '/kb/api/manifest') {
    if (!sessionCookieActive) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'unauthorized' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store' });
    res.end(JSON.stringify(liveManifest));
    return;
  }

  if (pathname.startsWith('/kb/reader/') && hasLocalPrivate) {
    if (!sessionCookieActive) {
      res.writeHead(401);
      res.end('unauthorized');
      return;
    }
    const rel = decodeURIComponent(pathname.slice('/kb/reader/'.length)) || 'index.html';
    const target = path.resolve(PRIVATE_KB_DIR, rel);
    if (!target.startsWith(PRIVATE_KB_DIR) || !fs.existsSync(target) || fs.statSync(target).isDirectory()) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    const ext = path.extname(target).toLowerCase();
    const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'private, no-store' };
    if (rel === 'index.html') {
      headers['Content-Security-Policy'] = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src 'self'; connect-src 'none'; font-src 'self' data:; object-src 'none'; base-uri 'self'";
    } else if (rel === 'sandbox-3d.html') {
      headers['Content-Security-Policy'] = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'none'; font-src 'self' data:; object-src 'none'; base-uri 'self'";
    }
    res.writeHead(200, headers);
    fs.createReadStream(target).pipe(res);
    return;
  }

  // Static OceanHub dist files (strip optional /OceanHub prefix for default build).
  let relDist = pathname.startsWith('/OceanHub/') ? pathname.slice('/OceanHub/'.length) : pathname.replace(/^\/+/, '');
  let target = path.join(DIST_DIR, relDist);
  if (fs.existsSync(target) && fs.statSync(target).isDirectory()) target = path.join(target, 'index.html');
  if (!fs.existsSync(target) && fs.existsSync(target + '/index.html')) target = target + '/index.html';
  if (!fs.existsSync(target) || !target.startsWith(DIST_DIR)) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  const ext = path.extname(target).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(target).pipe(res);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}/`;
const browser = await chromium.launch();

try {
  // Anonymous check.
  const ctxAnon = await browser.newContext();
  const pageAnon = await ctxAnon.newPage();
  await mockSharedAccount(pageAnon, { session: null });
  await pageAnon.goto(`${baseUrl}OceanHub/kb/`, { waitUntil: 'networkidle' });
  assert.equal(await pageAnon.locator('#kb-card-wrap').isHidden(), true);
  assert.equal(await pageAnon.locator('#kb-open-reader').isHidden(), true);
  assert.match(await pageAnon.locator('#kb-state').textContent(), /请使用统一 Hao Apps 账号登录/);
  console.log('PASS anonymous user sees sign-in gate only');
  await ctxAnon.close();

  // Authenticated non-member check.
  sessionStatus = 403;
  const ctxNonMember = await browser.newContext();
  const pageNM = await ctxNonMember.newPage();
  await mockSharedAccount(pageNM, { session: { access_token: 'non-member-token', user: { id: 'non-member', email: 'outsider@example.com' } } });
  await pageNM.goto(`${baseUrl}OceanHub/kb/`, { waitUntil: 'networkidle' });
  await pageNM.locator('#kb-state[data-kind="unauthorized"]').waitFor();
  assert.equal(await pageNM.locator('#kb-card-wrap').isHidden(), true);
  console.log('PASS non-member authenticated user is denied (403)');
  await ctxNonMember.close();

  // Authorized internal member check.
  sessionStatus = 200;
  const ctxMember = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctxMember.newPage();
  const pageErrors = [];
  const externalRequests = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('request', (req) => {
    const u = req.url();
    if (u.startsWith('https://') && !u.includes('liuh886.github.io') && !u.includes('fonts.')) {
      externalRequests.push(u);
    }
  });
  await mockSharedAccount(page, { session: { access_token: 'member-token', user: { id: 'member-1', email: 'member@example.com' } } });
  await page.goto(`${baseUrl}OceanHub/kb/`, { waitUntil: 'networkidle' });
  await page.locator('#kb-card-wrap').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#kb-title').textContent(), liveManifest.title_zh);
  assert.equal(await page.locator('#kb-open-reader').isVisible(), true);
  assert.equal(await page.locator('#kb-open-sandbox').isVisible(), true);

  await page.locator('#kb-drawer-toggle').click();
  const totalCards = await page.locator('[data-kb-chapter]').count();
  assert.equal(totalCards, liveManifest.chapters.length);
  await page.locator('[data-kb-tab="PART I"]').click();
  const part1Visible = await page.locator('[data-kb-chapter]:visible').count();
  assert(part1Visible > 0 && part1Visible < totalCards, 'part filter should narrow chapter grid');
  console.log(`PASS member portal renders ${totalCards} chapters and part filter (${part1Visible} in PART I)`);

  // Sign-out clears DOM and hits DELETE /kb/session.
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('hao:account-changed', { detail: { user: null, loading: false } }));
  });
  await page.locator('#kb-state[data-kind="signed_out"]').waitFor();
  assert.equal(await page.locator('#kb-card-wrap').isHidden(), true);
  assert.equal(deleteCalled, true, 'sign-out must call DELETE /kb/session');
  console.log('PASS sign-out clears DOM and calls DELETE /kb/session');

  // Reader + 3D sandbox smoke check (when local sanitized package exists).
  if (hasLocalPrivate) {
    sessionCookieActive = true;
    await page.goto(`${baseUrl}kb/reader/#c0`, { waitUntil: 'networkidle' });
    const readerTitle = await page.title();
    assert.match(readerTitle, /海洋工程勘察知识库/);
    for (const hash of ['#home', '#c12', '#c16', '#calc', '#tco', '#cases', '#models', '#data', '#n04.2.2', '#sandbox']) {
      await page.goto(`${baseUrl}kb/reader/${hash}`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(150);
    }
    const brokenImgs = await page.evaluate(() =>
      [...document.querySelectorAll('img')].filter((img) => !img.complete || img.naturalWidth === 0).map((img) => img.getAttribute('src'))
    );
    assert.deepEqual(brokenImgs, [], `broken Chinese-named images in reader: ${brokenImgs.join(', ')}`);
    console.log('PASS reader loads Chinese-named images under strict CSP');

    const sandboxExternal = [];
    page.on('request', (req) => {
      if (/^https?:\/\//.test(req.url()) && !req.url().startsWith(baseUrl)) sandboxExternal.push(req.url());
    });
    const sandboxErrors = [];
    page.on('pageerror', (e) => sandboxErrors.push(e.message));
    await page.goto(`${baseUrl}kb/reader/sandbox-3d.html`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(600);
    assert.deepEqual(sandboxExternal, [], `3D sandbox made external requests: ${sandboxExternal.join(', ')}`);
    assert.deepEqual(sandboxErrors, [], `3D sandbox page errors: ${sandboxErrors.join(' | ')}`);
    console.log('PASS 3D sandbox runs with zero external CDN requests under strict CSP');
  }

  assert.deepEqual(pageErrors, [], `kb portal page errors: ${pageErrors.join(' | ')}`);
  const swText = fs.readFileSync(path.join(DIST_DIR, 'sw.js'), 'utf8');
  assert.match(swText, /relativePath === '\/kb'/);
  console.log('PASS service worker bypasses /kb/');
  await ctxMember.close();
} finally {
  await browser.close();
  server.close();
}
