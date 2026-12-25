#!/usr/bin/env node
/*
 * Static asset contract for the three staged Europe Atlas pages.
 *
 * Verifies:
 *   - /OceanHub/europe-atlas/{tz,geothermal,cee-ukraine}/ return HTTP 200
 *   - /OceanHub/europe-atlas/ and /OceanHub/atlas/ legacy/index routes remain 200
 *   - staged pages reference content-hashed shared assets with hashes matching bytes
 *   - engine bundle exposes the new settings/projection/style markers
 *   - map.json exposes expected layers and toggleable layer flags
 *   - all referenced assets, data variants, workers and preview JPEGs resolve
 *
 * Usage:
 *   node scripts/test-atlas-assets.mjs
 *   OCEANHUB_TEST_BASE_URL=http://127.0.0.1:4321/OceanHub/ node scripts/test-atlas-assets.mjs
 *
 * Without OCEANHUB_TEST_BASE_URL the script serves ./dist at http://127.0.0.1:<port>/OceanHub/
 * on an ephemeral port and closes it before exit (run `npm run build` first).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, '..');
const DIST_ROOT = path.join(ROOT, 'dist');

const MAPS = [
  {
    slug: 'tz',
    sourceId: 'europe-tz',
    rasterLayer: 'bathymetry',
    layers: [
      ['bathymetry', 'raster', true],
      ['countries', 'polygons', false],
      ['graticule', 'lines', false],
      ['shallow', 'polygons', true],
      ['tz-projects', 'polygons', true],
      ['labels', 'labels', false],
    ],
  },
  {
    slug: 'geothermal',
    sourceId: 'europe-geothermal',
    rasterLayer: 'heatflow',
    layers: [
      ['heatflow', 'raster', true],
      ['countries', 'polygons', false],
      ['graticule', 'lines', false],
      ['basins', 'polygons', true],
      ['sites', 'symbols', true],
      ['labels', 'labels', false],
    ],
  },
  {
    slug: 'cee-ukraine',
    sourceId: 'cee-ukraine-energy',
    rasterLayer: null,
    layers: [
      ['countries', 'polygons', false],
      ['graticule', 'lines', false],
      ['basins', 'polygons', true],
      ['pipelines', 'lines', true],
      ['points', 'symbols', true],
      ['labels', 'labels', false],
    ],
  },
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

function normalizeBase(value) {
  const url = new URL(value);
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  url.search = '';
  url.hash = '';
  return url;
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

const TEXT_HASH_EXTENSIONS = new Set(['.html', '.htm', '.json', '.js', '.mjs', '.css', '.svg', '.txt']);

function hashFor(name, buffer) {
  if (!TEXT_HASH_EXTENSIONS.has(path.extname(name).toLowerCase())) return sha256(buffer);
  return sha256(Buffer.from(buffer.toString('utf8').replace(/\r\n?/g, '\n'), 'utf8'));
}

async function startStaticServer(mountPath) {
  const root = DIST_ROOT;
  const server = http.createServer((req, res) => {
    try {
      const requestUrl = new URL(req.url, 'http://127.0.0.1');
      let pathname = decodeURIComponent(requestUrl.pathname);
      if (!pathname.startsWith(mountPath)) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('not found');
        return;
      }
      pathname = pathname.slice(mountPath.length);
      let filePath = path.resolve(root, `.${pathname.startsWith('/') ? pathname : `/${pathname}`}`);
      if (filePath !== root && !filePath.startsWith(root + path.sep)) {
        res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('forbidden');
        return;
      }
      if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
        filePath = path.join(filePath, 'index.html');
      }
      if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('not found');
        return;
      }
      const body = fs.readFileSync(filePath);
      res.writeHead(200, {
        'content-type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
        'content-length': body.length,
      });
      res.end(body);
    } catch (error) {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(String(error && error.message ? error.message : error));
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  return {
    base: new URL(`http://127.0.0.1:${port}${mountPath}`),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

const failures = [];
function check(condition, message) {
  if (condition) return true;
  failures.push(message);
  return false;
}

let activeServer = null;

async function main() {
  const configuredBase = process.env.OCEANHUB_TEST_BASE_URL;
  let base;
  if (configuredBase) {
    base = normalizeBase(configuredBase);
  } else {
    if (!fs.existsSync(path.join(DIST_ROOT, 'atlas/index.html'))) {
      throw new Error(`dist build not found at ${DIST_ROOT}; run npm run build first`);
    }
    activeServer = await startStaticServer('/OceanHub/');
    base = activeServer.base;
  }

  const pageCache = new Map();
  async function get(url) {
    const href = url instanceof URL ? url.href : new URL(url, base).href;
    if (!pageCache.has(href)) {
      const response = await fetch(href);
      const buffer = Buffer.from(await response.arrayBuffer());
      pageCache.set(href, { response, buffer, text: buffer.toString('utf8') });
    }
    return pageCache.get(href);
  }

  try {
    // 1. Legacy collection and Atlas hub routes stay available.
    for (const route of ['europe-atlas/', 'atlas/']) {
      const url = new URL(route, base);
      const { response, text } = await get(url);
      check(response.status === 200, `${url.pathname} expected 200, got ${response.status}`);
      for (const map of MAPS) {
        check(
          text.includes(`europe-atlas/${map.slug}/`),
          `${url.pathname} must link to ${map.slug} detail page`
        );
        check(text.includes(`europe-atlas/${map.slug}.jpg`), `${url.pathname} must reference ${map.slug}.jpg preview`);
      }
    }
    console.log('PASS legacy /europe-atlas/ and /atlas/ routes link all three maps and previews');

    const manifestUrl = new URL('europe-atlas/staging-manifest.json', base);
    const manifestRes = await get(manifestUrl);
    const manifestOk = check(manifestRes.response.status === 200, `staging manifest expected 200, got ${manifestRes.response.status}`);
    let manifest = null;
    if (manifestOk) {
      try {
        manifest = JSON.parse(manifestRes.text);
      } catch (error) {
        check(false, `staging manifest is not valid JSON: ${error.message}`);
      }
    }
    if (manifest) {
      check(manifest.schemaVersion === 1, 'staging manifest schemaVersion must be 1');
      for (const map of MAPS) {
        check(Boolean(manifest.maps && manifest.maps[map.slug]), `staging manifest missing map ${map.slug}`);
      }
    }

    for (const map of MAPS) {
      const pageUrl = new URL(`europe-atlas/${map.slug}/`, base);
      const { response, text, buffer: pageBuffer } = await get(pageUrl);
      if (!check(response.status === 200, `${pageUrl.pathname} expected 200, got ${response.status}`)) continue;

      // Return-to-collection link retained for OceanHub.
      check(/<a\s+href="\.\.\/"[^>]*class="atlas-back-link"/.test(text), `${map.slug}: missing OceanHub back link to ../`);
      check(text.includes('返回欧洲图集'), `${map.slug}: missing back link label`);

      // HTML must use ../assets/ rewritten hashed assets and worker map.
      check(!/(^|[^./])\.\/assets\//.test(text), `${map.slug}: page still references ./assets/`);
      const assetRefs = [...text.matchAll(/(?:href|src)="\.\.\/assets\/([^"]+)"/g)]
        .map((match) => match[1])
        .filter((name, index, list) => list.indexOf(name) === index);
      check(assetRefs.length >= 2, `${map.slug}: expected hashed CSS and JS asset references`);
      const engineJs = assetRefs.find((name) => /^engine\.[0-9a-f]{16}\.js$/.test(name));
      const engineCss = assetRefs.find((name) => /^engine\.[0-9a-f]{16}\.css$/.test(name));
      check(Boolean(engineJs), `${map.slug}: missing content-hashed engine.<hash>.js reference`);
      check(Boolean(engineCss), `${map.slug}: missing content-hashed engine.<hash>.css reference`);

      let workerRefs = {};
      const workerMatch = text.match(/window\.__ATLAS_WORKERS__\s*=\s*(\{[^;]*\});/);
      if (check(Boolean(workerMatch), `${map.slug}: missing __ATLAS_WORKERS__ inline configuration`)) {
        try {
          workerRefs = JSON.parse(workerMatch[1]);
        } catch (error) {
          check(false, `${map.slug}: __ATLAS_WORKERS__ is not valid JSON: ${error.message}`);
        }
      }
      check(
        /^\.\.\/assets\/maplibre-gl-worker\.[0-9a-f]{16}\.mjs$/.test(workerRefs.map || ''),
        `${map.slug}: map worker must be content-hashed under ../assets/ (got ${workerRefs.map})`
      );
      check(
        /^\.\.\/assets\/atlas-projection-worker\.[0-9a-f]{16}\.js$/.test(workerRefs.projection || ''),
        `${map.slug}: projection worker must be content-hashed under ../assets/ (got ${workerRefs.projection})`
      );

      // Every asset referenced by HTML/workers must load and match its hash prefix.
      const allAssetRefs = [
        ...assetRefs.map((name) => ({ name, url: new URL(`../assets/${name}`, pageUrl) })),
        ...Object.values(workerRefs).map((ref) => ({
          name: String(ref).replace(/^\.\.\/assets\//, ''),
          url: new URL(String(ref), pageUrl),
        })),
      ];
      const seenAssets = new Set();
      for (const { name, url } of allAssetRefs) {
        if (seenAssets.has(url.href)) continue;
        seenAssets.add(url.href);
        const asset = await get(url);
        if (!check(asset.response.status === 200, `${map.slug}: asset ${url.pathname} expected 200, got ${asset.response.status}`)) continue;
        const hashMatch = name.match(/^[a-z0-9-]+\.([0-9a-f]{16})(?:\.[a-z0-9-]+)?\.(?:js|css|mjs)$/i);
        if (hashMatch) {
          const actual = hashFor(name, asset.buffer).slice(0, 16);
          check(actual === hashMatch[1], `${map.slug}: asset ${name} hash prefix ${hashMatch[1]} does not match content ${actual}`);
        }
        if (name === engineJs) {
          for (const marker of ['getProjections', 'getStyles', 'getSettings', 'setProjection', 'setStyle', 'equal-area', 'equirectangular']) {
            check(asset.text.includes(marker), `${map.slug}: engine bundle missing marker ${marker}`);
          }
          check(asset.text.includes('atlas-style-btn'), `${map.slug}: engine bundle missing settings style controls`);
        }
      }

      // All local href/src references resolve (including ../ back link).
      for (const match of text.matchAll(/(?:href|src)="([^"]+)"/g)) {
        const ref = match[1];
        if (!ref || ref.startsWith('#') || ref.startsWith('data:') || /^(https?:|mailto:|javascript:)/i.test(ref)) continue;
        const url = new URL(ref, pageUrl);
        const target = await get(url);
        check(target.response.status === 200, `${map.slug}: referenced file ${url.pathname} expected 200, got ${target.response.status}`);
      }

      // Map payload: layers, toggles and data variants.
      const mapPayloadUrl = new URL('./data/map.json', pageUrl);
      const mapPayloadRes = await get(mapPayloadUrl);
      if (check(mapPayloadRes.response.status === 200, `${map.slug}: data/map.json expected 200, got ${mapPayloadRes.response.status}`)) {
        let doc;
        try {
          doc = JSON.parse(mapPayloadRes.text);
        } catch (error) {
          check(false, `${map.slug}: data/map.json is not valid JSON: ${error.message}`);
        }
        if (doc) {
          check(doc.spec?.id === map.sourceId, `${map.slug}: map.json spec.id expected ${map.sourceId}, got ${doc.spec?.id}`);
          const actualLayers = (doc.layers || []).map((layer) => ({
            id: layer.id,
            recipe: layer.recipe,
            toggleable: layer.toggleable === true,
          }));
          check(actualLayers.length === map.layers.length, `${map.slug}: expected ${map.layers.length} layers, got ${actualLayers.length}`);
          for (const [id, recipe, toggleable] of map.layers) {
            const layer = actualLayers.find((item) => item.id === id);
            if (!check(Boolean(layer), `${map.slug}: missing layer ${id}`)) continue;
            check(layer.recipe === recipe, `${map.slug}: layer ${id} recipe expected ${recipe}, got ${layer.recipe}`);
            check(layer.toggleable === toggleable, `${map.slug}: layer ${id} toggleable expected ${toggleable}, got ${layer.toggleable}`);
          }
          if (map.rasterLayer) {
            const raster = (doc.layers || []).find((layer) => layer.id === map.rasterLayer);
            if (check(Boolean(raster), `${map.slug}: missing raster layer ${map.rasterLayer}`)) {
              const image = raster.render?.image || '';
              check(/^\.\/data\/[^/]+\.[0-9a-f]{16}\.webp$/.test(image), `${map.slug}: raster image must be hashed under ./data/ (got ${image})`);
              for (const projection of ['equirectangular', 'equal-area']) {
                const variant = raster.render?.projectionImages?.[projection] || '';
                check(
                  new RegExp(`^\\./data/[^/]+\\.[0-9a-f]{16}\\.${projection}\\.webp$`).test(variant),
                  `${map.slug}: raster ${projection} variant must be hashed under ./data/ (got ${variant})`
                );
              }
            }
          }
          // Every local ./data/... string anywhere in map.json must exist.
          const dataRefs = new Set();
          const walk = (value) => {
            if (typeof value === 'string') {
              if (/^\.\/data\/[^/]+$/.test(value)) dataRefs.add(value);
              else if (value.includes('./data/') || value.startsWith('./assets/')) {
                check(false, `${map.slug}: unexpected relative reference in map.json: ${value}`);
              }
            } else if (Array.isArray(value)) value.forEach(walk);
            else if (value && typeof value === 'object') Object.values(value).forEach(walk);
          };
          walk(doc);
          for (const ref of [...dataRefs].sort()) {
            const url = new URL(ref, pageUrl);
            const dataRes = await get(url);
            check(dataRes.response.status === 200, `${map.slug}: data reference ${url.pathname} expected 200, got ${dataRes.response.status}`);
            const name = ref.replace('./data/', '');
            const hashMatch = name.match(/^[a-z0-9-]+\.([0-9a-f]{16})(?:\.[a-z0-9-]+)?\.webp$/i);
            if (hashMatch) {
              const actual = hashFor(name, dataRes.buffer).slice(0, 16);
              check(actual === hashMatch[1], `${map.slug}: data file ${name} hash prefix ${hashMatch[1]} does not match content ${actual}`);
            }
          }
        }
      }

      // Preview JPEG used by /atlas/ and /europe-atlas/ cards.
      const previewUrl = new URL(`europe-atlas/${map.slug}.jpg`, base);
      const previewRes = await get(previewUrl);
      if (check(previewRes.response.status === 200, `${map.slug}: preview ${previewUrl.pathname} expected 200, got ${previewRes.response.status}`)) {
        try {
          const meta = await sharp(previewRes.buffer).metadata();
          check(meta.format === 'jpeg' && meta.width === 1200 && meta.height === 675, `${map.slug}: preview expected 1200x675 JPEG, got ${meta.format} ${meta.width}x${meta.height}`);
        } catch (error) {
          check(false, `${map.slug}: preview is not a readable JPEG: ${error.message}`);
        }
      }

      // Manifest hashes for staged index/preview/assets must match served bytes.
      if (manifest && manifest.maps?.[map.slug]) {
        const record = manifest.maps[map.slug];
        check(hashFor('index.html', pageBuffer) === record.staged?.index?.sha256, `${map.slug}: staged index hash differs from manifest`);
        check(sha256(previewRes.buffer) === record.staged?.preview?.sha256, `${map.slug}: staged preview hash differs from manifest`);
        for (const [name, recordAsset] of Object.entries(manifest.assets || {})) {
          const assetRes = await get(new URL(`europe-atlas/assets/${name}`, base));
          check(assetRes.response.status === 200, `${map.slug}: manifest asset ${name} missing (HTTP ${assetRes.response.status})`);
          if (assetRes.response.status === 200) {
            check(hashFor(name, assetRes.buffer) === recordAsset.sha256, `${map.slug}: manifest asset ${name} hash mismatch`);
          }
        }
      }

      console.log(`PASS ${map.slug}: page, hashed assets, ${map.layers.length} layers/toggles, data variants, preview and manifest`);
    }

    if (failures.length) {
      console.error(`FAIL atlas asset contract (${failures.length} issue${failures.length === 1 ? '' : 's'}):`);
      for (const failure of failures) console.error(`  - ${failure}`);
      process.exitCode = 1;
    } else {
      console.log('PASS Europe Atlas static asset contract');
    }
  } finally {
    if (activeServer) {
      await activeServer.close();
      activeServer = null;
    }
  }
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  if (activeServer) activeServer.close().catch(() => {});
  process.exitCode = 1;
});
