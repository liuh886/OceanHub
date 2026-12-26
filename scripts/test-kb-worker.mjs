import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  COOKIE_NAME,
  handleKbRequest,
  resolveReaderAssetPath,
  signSessionToken,
  verifySessionToken
} from '../workers/kb-proxy/src/handler.ts';

const SECRET = 'unit-test-hmac-secret-0123456789abcdef';
const ORIGIN = 'https://oceanhub.zhihaol.eu.org';

function createMemoryBucket(entries) {
  const map = new Map(Object.entries(entries));
  return {
    async get(key) {
      const value = map.get(key);
      if (!value) return null;
      return {
        body: value.body,
        size: value.body.length,
        httpMetadata: { contentType: value.contentType }
      };
    }
  };
}

function makeEnv(bucketEntries = {}) {
  return {
    KB_BUCKET: createMemoryBucket({
      'geotech/current/manifest.json': { body: JSON.stringify({ title_zh: '海洋工程勘察知识库', chapters: [] }), contentType: 'application/json; charset=utf-8' },
      'geotech/current/index.html': { body: '<!doctype html><title>KB</title>', contentType: 'text/html; charset=utf-8' },
      'geotech/current/sandbox-3d.html': { body: '<!doctype html><title>3D</title>', contentType: 'text/html; charset=utf-8' },
      'geotech/current/vendor/three.min.js': { body: '/* three */', contentType: 'application/javascript; charset=utf-8' },
      'geotech/current/_资料/插图/海床剖面示意.svg': { body: '<svg/>', contentType: 'image/svg+xml; charset=utf-8' },
      'geotech/current/sanitization-report.json': { body: '{"secret":true}', contentType: 'application/json' },
      ...bucketEntries
    }),
    KB_SESSION_SECRET: SECRET,
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_testkey',
    KB_PREFIX: 'geotech/current'
  };
}

function mockWhoami({ status = 200, body = {} } = {}) {
  return async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function extractCookie(response) {
  const setCookie = response.headers.get('Set-Cookie') || '';
  const match = setCookie.match(new RegExp(`${COOKIE_NAME}=([^;]+)`));
  return match ? `${COOKIE_NAME}=${match[1]}` : '';
}

describe('oceanhub-kb worker path whitelist', () => {
  it('allows reader HTML, sandbox HTML, vendor JS, and Chinese image filenames', () => {
    assert.equal(resolveReaderAssetPath('/kb/reader/'), 'index.html');
    assert.equal(resolveReaderAssetPath('/kb/reader/index.html'), 'index.html');
    assert.equal(resolveReaderAssetPath('/kb/reader/sandbox-3d.html'), 'sandbox-3d.html');
    assert.equal(resolveReaderAssetPath('/kb/reader/vendor/three.min.js'), 'vendor/three.min.js');
    assert.equal(
      resolveReaderAssetPath(`/kb/reader/${encodeURIComponent('_资料')}/${encodeURIComponent('插图')}/${encodeURIComponent('海床剖面示意.svg')}`),
      '_资料/插图/海床剖面示意.svg'
    );
  });

  it('blocks traversal, non-whitelisted files, and malformed encodings', () => {
    for (const bad of [
      '/kb/reader/../secret',
      '/kb/reader/%2e%2e/secret',
      '/kb/reader/_资料/插图/../manifest.json',
      '/kb/reader/manifest.json',
      '/kb/reader/sanitization-report.json',
      '/kb/reader/_资料/专业出版物/test.pdf',
      '/kb/reader/vendor/sub/a.js',
      '/kb/reader/%E0%A4%A',
      '/kb/reader/_资料/插图/evil.html'
    ]) {
      assert.equal(resolveReaderAssetPath(bad), null, `should block ${bad}`);
    }
  });
});

describe('oceanhub-kb worker auth and session cookie enforcement', () => {
  it('fails closed when KB_SESSION_SECRET is missing or short', async () => {
    const env = makeEnv();
    env.KB_SESSION_SECRET = 'short';
    const res = await handleKbRequest(new Request(`${ORIGIN}/kb/api/manifest`), env);
    assert.equal(res.status, 500);
  });

  it('rejects anonymous requests to manifest, HTML, sandbox, and Chinese images', async () => {
    const env = makeEnv();
    const manifest = await handleKbRequest(new Request(`${ORIGIN}/kb/api/manifest`), env);
    assert.equal(manifest.status, 401);

    const img = await handleKbRequest(
      new Request(`${ORIGIN}/kb/reader/_%E8%B5%84%E6%96%99/%E6%8F%92%E5%9B%BE/%E6%B5%B7%E5%BA%8A%E5%89%96%E9%9D%A2%E7%A4%BA%E6%84%8F.svg`),
      env
    );
    assert.equal(img.status, 401);

    const htmlRedirect = await handleKbRequest(
      new Request(`${ORIGIN}/kb/reader/`, { headers: { Accept: 'text/html' } }),
      env
    );
    assert.equal(htmlRedirect.status, 302);
    assert.equal(htmlRedirect.headers.get('Location'), '/kb/?reason=auth_required');
  });

  it('rejects foreign Origin on POST /kb/session', async () => {
    const env = makeEnv();
    const res = await handleKbRequest(
      new Request(`${ORIGIN}/kb/session`, {
        method: 'POST',
        headers: { Origin: 'https://evil.example', Authorization: 'Bearer fake' }
      }),
      env
    );
    assert.equal(res.status, 403);
  });

  it('rejects authenticated non-member Hao Apps users with 403', async () => {
    const env = makeEnv();
    const res = await handleKbRequest(
      new Request(`${ORIGIN}/kb/session`, {
        method: 'POST',
        headers: { Origin: ORIGIN, Authorization: 'Bearer user-jwt' }
      }),
      env,
      {
        fetchFn: mockWhoami({
          status: 200,
          body: { user: { id: 'u1' }, membership: null, isGlobalAdmin: false, globalRole: null }
        })
      }
    );
    assert.equal(res.status, 403);
    assert.match(res.headers.get('Set-Cookie') || '', /Max-Age=0/);
  });

  it('rejects suspended members with 403', async () => {
    const env = makeEnv();
    const res = await handleKbRequest(
      new Request(`${ORIGIN}/kb/session`, {
        method: 'POST',
        headers: { Origin: ORIGIN, Authorization: 'Bearer user-jwt' }
      }),
      env,
      {
        fetchFn: mockWhoami({
          status: 200,
          body: { user: { id: 'u2' }, membership: { role: 'viewer', status: 'suspended' }, isGlobalAdmin: false }
        })
      }
    );
    assert.equal(res.status, 403);
  });

  it('issues HttpOnly Secure cookie for active members and serves reader, sandbox, and Chinese images with strict headers', async () => {
    const env = makeEnv();
    const sessionRes = await handleKbRequest(
      new Request(`${ORIGIN}/kb/session`, {
        method: 'POST',
        headers: { Origin: ORIGIN, Authorization: 'Bearer member-jwt' }
      }),
      env,
      {
        nowSec: 1000,
        fetchFn: mockWhoami({
          status: 200,
          body: { user: { id: 'u-member' }, membership: { role: 'viewer', status: 'active' }, isGlobalAdmin: false }
        })
      }
    );
    assert.equal(sessionRes.status, 200);
    const setCookie = sessionRes.headers.get('Set-Cookie') || '';
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /Secure/);
    assert.match(setCookie, /SameSite=Lax/);
    assert.match(setCookie, /Path=\/kb\//);
    const cookie = extractCookie(sessionRes);
    assert.ok(cookie);

    const manifestRes = await handleKbRequest(
      new Request(`${ORIGIN}/kb/api/manifest`, { headers: { Cookie: cookie } }),
      env,
      { nowSec: 1050 }
    );
    assert.equal(manifestRes.status, 200);
    assert.equal(manifestRes.headers.get('Cache-Control'), 'private, no-store, max-age=0');
    assert.match(manifestRes.headers.get('X-Robots-Tag') || '', /noindex/);

    const readerRes = await handleKbRequest(
      new Request(`${ORIGIN}/kb/reader/`, { headers: { Cookie: cookie } }),
      env,
      { nowSec: 1050 }
    );
    assert.equal(readerRes.status, 200);
    assert.equal(readerRes.headers.get('X-Frame-Options'), 'DENY');
    assert.match(readerRes.headers.get('Content-Security-Policy') || '', /connect-src 'none'/);

    const sandboxRes = await handleKbRequest(
      new Request(`${ORIGIN}/kb/reader/sandbox-3d.html`, { headers: { Cookie: cookie } }),
      env,
      { nowSec: 1050 }
    );
    assert.equal(sandboxRes.status, 200);
    assert.equal(sandboxRes.headers.get('X-Frame-Options'), 'SAMEORIGIN');

    const imgRes = await handleKbRequest(
      new Request(`${ORIGIN}/kb/reader/${encodeURIComponent('_资料')}/${encodeURIComponent('插图')}/${encodeURIComponent('海床剖面示意.svg')}`, {
        headers: { Cookie: cookie }
      }),
      env,
      { nowSec: 1050 }
    );
    assert.equal(imgRes.status, 200);
    assert.equal(imgRes.headers.get('Content-Type'), 'image/svg+xml; charset=utf-8');

    const blockedRes = await handleKbRequest(
      new Request(`${ORIGIN}/kb/reader/sanitization-report.json`, { headers: { Cookie: cookie } }),
      env,
      { nowSec: 1050 }
    );
    assert.equal(blockedRes.status, 400);

    // Expired cookie must fail.
    const expiredRes = await handleKbRequest(
      new Request(`${ORIGIN}/kb/api/manifest`, { headers: { Cookie: cookie } }),
      env,
      { nowSec: 1000 + 15 * 60 + 1 }
    );
    assert.equal(expiredRes.status, 401);

    // Logout clears cookie.
    const logoutRes = await handleKbRequest(
      new Request(`${ORIGIN}/kb/session`, { method: 'DELETE', headers: { Origin: ORIGIN, Cookie: cookie } }),
      env
    );
    assert.equal(logoutRes.status, 200);
    assert.match(logoutRes.headers.get('Set-Cookie') || '', /Max-Age=0/);
  });

  it('rejects tampered HMAC session tokens', async () => {
    const token = await signSessionToken({ sub: 'u1', role: 'viewer', iat: 100, exp: 999 }, SECRET);
    const tampered = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`;
    assert.equal(await verifySessionToken(tampered, SECRET, 200), null);
    assert.deepEqual((await verifySessionToken(token, SECRET, 200))?.role, 'viewer');
  });

  it('accepts global owner/operator admins and preserves owner role', async () => {
    const env = makeEnv();
    const res = await handleKbRequest(
      new Request(`${ORIGIN}/kb/session`, {
        method: 'POST',
        headers: { Origin: ORIGIN, Authorization: 'Bearer owner-jwt' }
      }),
      env,
      {
        fetchFn: mockWhoami({
          status: 200,
          body: {
            user: { id: 'u-owner' },
            membership: { role: 'admin', status: 'active' },
            workspaceRole: 'owner',
            isOwner: true,
            isGlobalAdmin: true,
            globalRole: 'owner',
            scopes: { kb: true, map_internal: true, member_manage: true }
          }
        })
      }
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.role, 'owner');
    assert.equal(body.workspaceRole, 'owner');
    assert.equal(body.isOwner, true);
  });

  it('denies active members whose kb scope is explicitly disabled', async () => {
    const env = makeEnv();
    const res = await handleKbRequest(
      new Request(`${ORIGIN}/kb/session`, {
        method: 'POST',
        headers: { Origin: ORIGIN, Authorization: 'Bearer no-kb-jwt' }
      }),
      env,
      {
        fetchFn: mockWhoami({
          status: 200,
          body: {
            user: { id: 'u-no-kb' },
            membership: { role: 'analyst', status: 'active' },
            workspaceRole: 'analyst',
            isGlobalAdmin: false,
            scopes: { map_internal: true, intel_layers: true, kb: false }
          }
        })
      }
    );
    assert.equal(res.status, 403);
  });
});
