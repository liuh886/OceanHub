/**
 * OceanHub Geotech KB authenticating Worker core handler.
 *
 * Pure Web Standards (no `cloudflare:workers` imports) so it can be unit-tested
 * directly with `node --test` as well as run inside Cloudflare Workers.
 *
 * Security invariants:
 *   - Fail-closed: missing secrets, invalid JWT, non-member accounts, bad
 *     origins, expired/tampered cookies, and unsafe paths are all rejected.
 *   - No Supabase service_role key lives in Cloudflare. Membership is verified
 *     via the existing `oceanhub-data` Edge Function `whoami` endpoint using
 *     the caller's own Bearer JWT + browser-safe publishable key.
 *   - Private R2 objects are served strictly behind a short-lived HMAC-signed
 *     `__Secure-ohkb` HttpOnly cookie scoped to `Path=/kb/`.
 *   - Every response carries `Cache-Control: private, no-store`,
 *     `X-Robots-Tag: noindex, nofollow, noarchive`, and `X-Content-Type-Options`.
 */

export interface KbR2Object {
  body: ReadableStream<Uint8Array> | ArrayBuffer | string | null;
  size?: number;
  httpMetadata?: { contentType?: string };
}

export interface KbR2Bucket {
  get(key: string): Promise<KbR2Object | null>;
}

export interface KbEnv {
  KB_BUCKET: KbR2Bucket;
  KB_SESSION_SECRET: string;
  SUPABASE_URL: string;
  SUPABASE_PUBLISHABLE_KEY: string;
  KB_PREFIX?: string;
  ALLOWED_ORIGINS?: string;
}

export interface SessionPayload {
  sub: string;
  role: string;
  isOwner?: boolean;
  exp: number;
  iat: number;
}

export const COOKIE_NAME = '__Secure-ohkb';
export const SESSION_TTL_SECONDS = 15 * 60;
const DEFAULT_PREFIX = 'geotech/current';
const DEFAULT_ORIGINS = new Set(['https://oceanhub.zhihaol.eu.org']);
const ALLOWED_MEMBER_ROLES = new Set(['owner', 'admin', 'analyst', 'viewer']);
const ALLOWED_GLOBAL_ROLES = new Set(['owner', 'operator']);

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp'
};

const READER_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "frame-src 'self'",
  "connect-src 'none'",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'"
].join('; ');

const SANDBOX_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "connect-src 'none'",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self'"
].join('; ');

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(str: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9\-_]+$/.test(str)) return null;
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function signSessionToken(payload: SessionPayload, secret: string): Promise<string> {
  const key = await importHmacKey(secret);
  const body = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(body)));
  return `${body}.${base64UrlEncode(sig)}`;
}

export async function verifySessionToken(token: string, secret: string, nowSec = Math.floor(Date.now() / 1000)): Promise<SessionPayload | null> {
  if (!token || !secret || secret.length < 16) return null;
  const dot = token.indexOf('.');
  if (dot <= 0 || token.indexOf('.', dot + 1) !== -1) return null;
  const bodyPart = token.slice(0, dot);
  const sigPart = token.slice(dot + 1);
  const sigBytes = base64UrlDecode(sigPart);
  if (!sigBytes) return null;
  const key = await importHmacKey(secret);
  const valid = await crypto.subtle.verify('HMAC', key, sigBytes, encoder.encode(bodyPart));
  if (!valid) return null;
  const bodyBytes = base64UrlDecode(bodyPart);
  if (!bodyBytes) return null;
  try {
    const parsed = JSON.parse(decoder.decode(bodyBytes)) as Partial<SessionPayload>;
    if (
      typeof parsed.sub !== 'string' || !parsed.sub ||
      typeof parsed.role !== 'string' || !ALLOWED_MEMBER_ROLES.has(parsed.role) ||
      typeof parsed.exp !== 'number' || !Number.isFinite(parsed.exp) ||
      typeof parsed.iat !== 'number' || !Number.isFinite(parsed.iat)
    ) {
      return null;
    }
    if (parsed.exp <= nowSec || parsed.iat > nowSec + 60) return null;
    return parsed as SessionPayload;
  } catch {
    return null;
  }
}

export function getAllowedOrigins(env: KbEnv): Set<string> {
  if (!env.ALLOWED_ORIGINS?.trim()) return DEFAULT_ORIGINS;
  return new Set(
    env.ALLOWED_ORIGINS.split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
}

function isOriginAllowed(request: Request, url: URL, env: KbEnv): boolean {
  const origin = request.headers.get('Origin');
  if (!origin) return true;
  if (origin === url.origin) return true;
  return getAllowedOrigins(env).has(origin);
}

function parseCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    if (k === name) return part.slice(eq + 1).trim();
  }
  return null;
}

function securityHeaders(extra: Record<string, string> = {}): Headers {
  const headers = new Headers({
    'Cache-Control': 'private, no-store, max-age=0',
    Pragma: 'no-cache',
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin',
    ...extra
  });
  return headers;
}

function jsonResponse(status: number, body: unknown, extraHeaders: Record<string, string> = {}): Response {
  const headers = securityHeaders({
    'Content-Type': 'application/json; charset=utf-8',
    ...extraHeaders
  });
  return new Response(JSON.stringify(body), { status, headers });
}

function buildCookie(value: string, maxAge: number, isHttps: boolean): string {
  const attrs = [
    `${COOKIE_NAME}=${value}`,
    'Path=/kb/',
    `Max-Age=${maxAge}`,
    'HttpOnly',
    'SameSite=Lax'
  ];
  if (isHttps) attrs.push('Secure');
  return attrs.join('; ');
}

function logEvent(event: string, fields: Record<string, unknown>): void {
  console.log(JSON.stringify({ event, ...fields }));
}

async function shortHash(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return base64UrlEncode(new Uint8Array(digest)).slice(0, 12);
}

/**
 * Resolve and strictly whitelist a `/kb/reader/<path>` relative key.
 * Returns null for traversal attempts, control characters, or non-whitelisted files.
 */
export function resolveReaderAssetPath(pathname: string): string | null {
  const prefix = '/kb/reader/';
  if (!pathname.startsWith(prefix)) return null;
  const rawRest = pathname.slice(prefix.length);
  if (!rawRest) return 'index.html';

  let decoded: string;
  try {
    decoded = decodeURIComponent(rawRest);
  } catch {
    return null;
  }

  if (decoded.includes('\\') || decoded.includes('\0') || /[\x00-\x1f\x7f]/.test(decoded)) {
    return null;
  }
  if (decoded.startsWith('/')) return null;
  const segments = decoded.split('/');
  if (segments.some((seg) => !seg || seg === '.' || seg === '..')) return null;

  const clean = segments.join('/');
  if (clean === 'index.html' || clean === 'sandbox-3d.html') return clean;
  if (/^vendor\/[A-Za-z0-9._-]+\.js$/.test(clean)) return clean;
  if (clean.startsWith('_资料/插图/') && segments.length === 3) {
    const ext = clean.slice(clean.lastIndexOf('.')).toLowerCase();
    if (ext in MIME_BY_EXT && ext !== '.html' && ext !== '.js') return clean;
  }
  return null;
}

function contentTypeFor(relPath: string, fallback?: string): string {
  const dot = relPath.lastIndexOf('.');
  const ext = dot >= 0 ? relPath.slice(dot).toLowerCase() : '';
  return MIME_BY_EXT[ext] || fallback || 'application/octet-stream';
}

interface VerifiedMember {
  userId: string;
  role: string;
  isOwner: boolean;
  scopes: Record<string, boolean> | null;
}

async function verifyOceanHubMember(
  bearerToken: string,
  env: KbEnv,
  fetchFn: typeof fetch
): Promise<{ ok: true; member: VerifiedMember } | { ok: false; status: number; error: string }> {
  const supabaseUrl = (env.SUPABASE_URL || '').replace(/\/+$/, '');
  const publishableKey = env.SUPABASE_PUBLISHABLE_KEY || '';
  if (!supabaseUrl || !publishableKey.startsWith('sb_publishable_')) {
    return { ok: false, status: 500, error: 'Knowledge base auth backend is misconfigured.' };
  }

  let whoamiRes: Response;
  try {
    whoamiRes = await fetchFn(`${supabaseUrl}/functions/v1/oceanhub-data`, {
      method: 'POST',
      headers: {
        apikey: publishableKey,
        Authorization: `Bearer ${bearerToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({ action: 'whoami' })
    });
  } catch {
    return { ok: false, status: 502, error: 'Unable to reach identity service.' };
  }

  if (whoamiRes.status === 401) {
    return { ok: false, status: 401, error: 'Valid OceanHub sign-in required.' };
  }
  if (!whoamiRes.ok) {
    return { ok: false, status: 502, error: 'Identity verification failed.' };
  }

  const data = (await whoamiRes.json().catch(() => null)) as {
    user?: { id?: string };
    membership?: { role?: string; status?: string } | null;
    workspaceRole?: string | null;
    isOwner?: boolean;
    isGlobalAdmin?: boolean;
    globalRole?: string | null;
    scopes?: Record<string, boolean> | null;
  } | null;

  const userId = typeof data?.user?.id === 'string' ? data.user.id : '';
  if (!userId) return { ok: false, status: 401, error: 'Valid OceanHub sign-in required.' };

  const isActiveGlobalAdmin = data?.isGlobalAdmin === true && ALLOWED_GLOBAL_ROLES.has(String(data.globalRole || ''));
  const isOwner = data?.isOwner === true || data?.globalRole === 'owner' || data?.workspaceRole === 'owner';
  const isActiveMember =
    data?.membership?.status === 'active' && ALLOWED_MEMBER_ROLES.has(String(data.membership.role || ''));

  const hasScopeMap = Boolean(data?.scopes && typeof data.scopes === 'object' && !Array.isArray(data.scopes));
  const kbScopeAllowed = hasScopeMap ? data!.scopes!.kb === true : (isActiveGlobalAdmin || isActiveMember);

  if (!kbScopeAllowed) {
    return { ok: false, status: 403, error: 'Knowledge base module access (kb) is required.' };
  }

  const workspaceRole = isOwner
    ? 'owner'
    : isActiveGlobalAdmin
      ? 'admin'
      : ALLOWED_MEMBER_ROLES.has(String(data?.workspaceRole || ''))
        ? String(data!.workspaceRole)
        : isActiveMember
          ? String(data!.membership!.role)
          : 'viewer';

  return {
    ok: true,
    member: {
      userId,
      role: workspaceRole,
      isOwner,
      scopes: hasScopeMap ? data!.scopes! : null
    }
  };
}

async function readSession(request: Request, env: KbEnv, nowSec?: number): Promise<SessionPayload | null> {
  const token = parseCookie(request.headers.get('Cookie'), COOKIE_NAME);
  if (!token) return null;
  return verifySessionToken(token, env.KB_SESSION_SECRET, nowSec);
}

export async function handleKbRequest(
  request: Request,
  env: KbEnv,
  options: { fetchFn?: typeof fetch; nowSec?: number } = {}
): Promise<Response> {
  const url = new URL(request.url);
  const fetchFn = options.fetchFn ?? fetch;
  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  const isHttps = url.protocol === 'https:';
  const r2Prefix = (env.KB_PREFIX || DEFAULT_PREFIX).replace(/^\/+|\/+$/g, '');

  if (!env.KB_SESSION_SECRET || env.KB_SESSION_SECRET.length < 16) {
    logEvent('kb_config_error', { path: url.pathname, reason: 'missing_session_secret' });
    return jsonResponse(500, { error: 'Knowledge base session secret is not configured.' });
  }

  // Session lifecycle endpoint: POST exchanges Supabase JWT -> HttpOnly cookie; DELETE clears; GET checks.
  if (url.pathname === '/kb/session') {
    if (request.method === 'DELETE') {
      if (!isOriginAllowed(request, url, env)) {
        return jsonResponse(403, { error: 'Origin not allowed.' });
      }
      logEvent('kb_session_cleared', { status: 200 });
      return jsonResponse(200, { ok: true }, { 'Set-Cookie': buildCookie('', 0, isHttps) });
    }

    if (request.method === 'GET') {
      const session = await readSession(request, env, nowSec);
      if (!session) return jsonResponse(401, { authenticated: false });
      return jsonResponse(200, {
        authenticated: true,
        role: session.role,
        workspaceRole: session.role,
        isOwner: session.isOwner === true || session.role === 'owner',
        expiresAt: session.exp
      });
    }

    if (request.method === 'POST') {
      if (!isOriginAllowed(request, url, env)) {
        logEvent('kb_auth_denied', { status: 403, reason: 'origin_not_allowed' });
        return jsonResponse(403, { error: 'Origin not allowed.' });
      }
      const authHeader = request.headers.get('Authorization') || '';
      const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!bearer) {
        logEvent('kb_auth_denied', { status: 401, reason: 'missing_bearer' });
        return jsonResponse(401, { error: 'Bearer access token required.' });
      }

      const verified = await verifyOceanHubMember(bearer, env, fetchFn);
      if (!verified.ok) {
        logEvent('kb_auth_denied', { status: verified.status, reason: verified.error });
        return jsonResponse(verified.status, { error: verified.error }, {
          'Set-Cookie': buildCookie('', 0, isHttps)
        });
      }

      const exp = nowSec + SESSION_TTL_SECONDS;
      const token = await signSessionToken(
        {
          sub: verified.member.userId,
          role: verified.member.role,
          isOwner: verified.member.isOwner,
          iat: nowSec,
          exp
        },
        env.KB_SESSION_SECRET
      );
      logEvent('kb_session_issued', {
        status: 200,
        role: verified.member.role,
        is_owner: verified.member.isOwner,
        uid_hash: await shortHash(verified.member.userId)
      });
      return jsonResponse(
        200,
        {
          ok: true,
          role: verified.member.role,
          workspaceRole: verified.member.role,
          isOwner: verified.member.isOwner,
          scopes: verified.member.scopes,
          expiresAt: exp
        },
        { 'Set-Cookie': buildCookie(token, SESSION_TTL_SECONDS, isHttps) }
      );
    }

    return jsonResponse(405, { error: 'Method not allowed.' }, { Allow: 'GET, POST, DELETE' });
  }

  // Protected manifest API.
  if (url.pathname === '/kb/api/manifest') {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return jsonResponse(405, { error: 'Method not allowed.' }, { Allow: 'GET, HEAD' });
    }
    const session = await readSession(request, env, nowSec);
    if (!session) {
      return jsonResponse(401, { error: 'Internal member session required.' });
    }
    const obj = await env.KB_BUCKET.get(`${r2Prefix}/manifest.json`);
    if (!obj || obj.body === null) {
      return jsonResponse(404, { error: 'Knowledge base manifest is unavailable.' });
    }
    const headers = securityHeaders({
      'Content-Type': 'application/json; charset=utf-8'
    });
    return new Response(request.method === 'HEAD' ? null : obj.body, { status: 200, headers });
  }

  // Canonical redirect for `/kb/reader` (without trailing slash) so relative paths resolve cleanly.
  if (url.pathname === '/kb/reader') {
    const session = await readSession(request, env, nowSec);
    if (!session) {
      return new Response(null, {
        status: 302,
        headers: securityHeaders({ Location: '/kb/?reason=auth_required' })
      });
    }
    return new Response(null, {
      status: 302,
      headers: securityHeaders({ Location: `/kb/reader/${url.search}` })
    });
  }

  // Protected reader assets (`/kb/reader/*`).
  if (url.pathname.startsWith('/kb/reader/')) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return jsonResponse(405, { error: 'Method not allowed.' }, { Allow: 'GET, HEAD' });
    }
    const session = await readSession(request, env, nowSec);
    if (!session) {
      const accept = request.headers.get('Accept') || '';
      if (accept.includes('text/html') && (url.pathname === '/kb/reader/' || url.pathname.endsWith('.html'))) {
        return new Response(null, {
          status: 302,
          headers: securityHeaders({ Location: '/kb/?reason=auth_required' })
        });
      }
      logEvent('kb_asset_denied', { status: 401, reason: 'missing_or_expired_session' });
      return jsonResponse(401, { error: 'Internal member session required.' });
    }

    const relPath = resolveReaderAssetPath(url.pathname);
    if (!relPath) {
      logEvent('kb_asset_blocked', { status: 400, reason: 'invalid_or_disallowed_path' });
      return jsonResponse(400, { error: 'Invalid or disallowed knowledge base asset path.' });
    }

    const obj = await env.KB_BUCKET.get(`${r2Prefix}/${relPath}`);
    if (!obj || obj.body === null) {
      return jsonResponse(404, { error: 'Asset not found.' });
    }

    const extra: Record<string, string> = {
      'Content-Type': contentTypeFor(relPath, obj.httpMetadata?.contentType)
    };
    if (relPath === 'index.html') {
      extra['X-Frame-Options'] = 'DENY';
      extra['Content-Security-Policy'] = READER_CSP;
    } else if (relPath === 'sandbox-3d.html') {
      extra['X-Frame-Options'] = 'SAMEORIGIN';
      extra['Content-Security-Policy'] = SANDBOX_CSP;
    }

    return new Response(request.method === 'HEAD' ? null : obj.body, {
      status: 200,
      headers: securityHeaders(extra)
    });
  }

  return jsonResponse(404, { error: 'Not found.' });
}
