#!/usr/bin/env node
/**
 * Local-only static server for private Opportunity Map bundles.
 *
 * Serves only the two internal JSON snapshots:
 *   /opportunity-bundle.json -> .private/itt-extraction/opportunity-bundle.json
 *   /intel-map-bundle.json   -> .private/itt-extraction/intel-map-bundle.json
 * The server binds to 127.0.0.1 and never exposes SQL/review files.
 * Run `npm run preview:bundle` and keep it running while using ?data=local.
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const privateDir = process.env.OM_BUNDLE_DIR
  ? path.resolve(process.env.OM_BUNDLE_DIR)
  : path.resolve(here, '..', '.private', 'itt-extraction');
const bundleFiles = new Map([
  ['/opportunity-bundle.json', path.join(privateDir, 'opportunity-bundle.json')],
  ['/intel-map-bundle.json', path.join(privateDir, 'intel-map-bundle.json')]
]);
const allowedOrigins = new Set(
  (process.env.OM_BUNDLE_ALLOWED_ORIGINS ??
    'http://localhost:4321,http://127.0.0.1:4321,http://localhost:4322,http://127.0.0.1:4322')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)
);
const port = Number(process.env.OM_BUNDLE_PORT ?? 8787);

function corsHeaders(origin) {
  const allowed = origin && allowedOrigins.has(origin) ? origin : 'http://localhost:4321';
  return {
    'Access-Control-Allow-Origin': allowed,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin'
  };
}

const server = http.createServer((request, response) => {
  const host = String(request.headers.host ?? '').trim().toLowerCase();
  const loopbackHost =
    /^(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(host) || /^\[::1\](?::\d+)?$/.test(host);
  if (!loopbackHost) {
    response.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Only loopback Host headers are served');
    return;
  }
  const origin = request.headers.origin;
  const headers = corsHeaders(typeof origin === 'string' ? origin : undefined);

  if (request.method === 'OPTIONS') {
    response.writeHead(204, headers);
    response.end();
    return;
  }
  if (request.method !== 'GET') {
    response.writeHead(405, { ...headers, 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Method not allowed');
    return;
  }

  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  const bundlePath = bundleFiles.get(url.pathname);
  if (!bundlePath) {
    response.writeHead(404, { ...headers, 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Only private bundle endpoints are served');
    return;
  }
  if (!fs.existsSync(bundlePath)) {
    response.writeHead(404, { ...headers, 'Content-Type': 'text/plain; charset=utf-8' });
    response.end(`Private bundle not found: ${url.pathname}`);
    return;
  }

  response.writeHead(200, {
    ...headers,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  fs.createReadStream(bundlePath).pipe(response);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Private Opportunity Map bundles: http://127.0.0.1:${port}/opportunity-bundle.json (+ /intel-map-bundle.json)`);
  console.log('Open: http://localhost:4321/OceanHub/opportunity-map/?data=local&bundle=http://127.0.0.1:8787/opportunity-bundle.json');
});
