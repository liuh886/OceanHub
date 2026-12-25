#!/usr/bin/env node
/*
 * Stage the three Europe Atlas static maps from storytelling-map builds into
 * OceanHub public/europe-atlas.
 *
 * Mapping:
 *   atlas-output/europe-tz/web            -> public/europe-atlas/tz/
 *   atlas-output/europe-geothermal/web    -> public/europe-atlas/geothermal/
 *   atlas-output/cee-ukraine-energy/web   -> public/europe-atlas/cee-ukraine/
 *   <source>/web/assets/*                 -> public/europe-atlas/assets/ (shared)
 *   <source>/exports/<id>.png (QA fallback) -> public/europe-atlas/<slug>.jpg (1200x675)
 *
 * Usage:
 *   node scripts/stage-europe-atlas.mjs [options]
 *
 * Options:
 *   --source-root <dir>   storytelling-map atlas-output directory
 *                         (default: STAGE_EUROPE_ATLAS_SOURCE or ../storytelling-map/atlas-output)
 *   --check               Verify staged output without writing. When the source
 *                         directory is unavailable (e.g. OceanHub-only CI), verify
 *                         staged files against the committed manifest instead.
 *   --json                Print the staging/check report as JSON.
 *   --help                Show this help.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const OCEANHUB_ROOT = path.resolve(SCRIPT_DIR, '..');
const OUT_ROOT = path.join(OCEANHUB_ROOT, 'public/europe-atlas');
const MANIFEST_NAME = 'staging-manifest.json';
const PREVIEW_WIDTH = 1200;
const PREVIEW_HEIGHT = 675;
const PREVIEW_QUALITY = 82;

const MAPS = [
  {
    slug: 'tz',
    sourceDir: 'europe-tz',
    exportPng: 'europe-tz.png',
    qaPng: 'europe-tz-1440x900.png',
  },
  {
    slug: 'geothermal',
    sourceDir: 'europe-geothermal',
    exportPng: 'europe-geothermal.png',
    qaPng: 'europe-geothermal-1440x900.png',
  },
  {
    slug: 'cee-ukraine',
    sourceDir: 'cee-ukraine-energy',
    exportPng: 'cee-ukraine-energy.png',
    qaPng: 'cee-ukraine-energy-1440x900.png',
  },
];

const BACK_LINK = `<a href="../" class="atlas-back-link" aria-label="返回欧洲图集 / Back to Europe Atlas">← 欧洲图集</a>
<style>.atlas-back-link{position:fixed;bottom:20px;left:50%;transform:translateX(-50%);z-index:7;display:none;align-items:center;min-height:36px;padding:6px 14px;border-radius:var(--atlas-radius-sm,4px);background:var(--atlas-panel-bg,var(--atlas-surface,#fff));-webkit-backdrop-filter:var(--atlas-panel-blur,none);backdrop-filter:var(--atlas-panel-blur,none);color:var(--atlas-ink,#222);border:1px solid var(--atlas-line,#ccc);border-left:3px solid var(--atlas-accent,#1f6f8a);text-decoration:none;font:600 12px/1.3 var(--atlas-font-sans,sans-serif);box-shadow:0 2px 8px rgba(15,23,32,.14)}.atlas-back-link:hover{color:var(--atlas-accent-text,#175a72);border-color:var(--atlas-accent,#1f6f8a)}@media(min-width:760px){.atlas-back-link{display:inline-flex}}</style>`;

function parseArgs(argv) {
  const opts = {
    sourceRoot:
      process.env.STAGE_EUROPE_ATLAS_SOURCE ||
      path.resolve(OCEANHUB_ROOT, '../storytelling-map/atlas-output'),
    sourceExplicit: Boolean(process.env.STAGE_EUROPE_ATLAS_SOURCE),
    check: false,
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--source-root') {
      opts.sourceRoot = path.resolve(process.cwd(), argv[++i]);
      opts.sourceExplicit = true;
    } else if (arg === '--check') opts.check = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--help' || arg === '-h') {
      console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0].replace(/^#!.*\n/, ''));
      process.exit(0);
    } else throw new Error(`unknown argument: ${arg}`);
  }
  return opts;
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

const TEXT_HASH_EXTENSIONS = new Set(['.html', '.htm', '.json', '.js', '.mjs', '.css', '.svg', '.txt']);

function normalizedBytes(name, buffer) {
  if (!TEXT_HASH_EXTENSIONS.has(path.extname(name).toLowerCase())) return buffer;
  return Buffer.from(buffer.toString('utf8').replace(/\r\n?/g, '\n'), 'utf8');
}

/** Hash text files with LF normalization so Windows CRLF checkouts do not drift. */
function hashFor(name, buffer) {
  return sha256(normalizedBytes(name, buffer));
}

function sizeFor(name, buffer) {
  return normalizedBytes(name, buffer).length;
}

function relPosix(from, to) {
  return path.relative(from, to).split(path.sep).join('/');
}

function listFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function fileRecord(name, buffer) {
  return { bytes: sizeFor(name, buffer), sha256: hashFor(name, buffer) };
}

function rewriteHtml(sourceHtml) {
  let html = sourceHtml.replaceAll('./assets/', '../assets/');
  if (!html.includes('atlas-back-link')) {
    if (!/<\/body>/i.test(html)) throw new Error('source index.html has no closing </body>');
    html = html.replace(/<\/body>/i, `${BACK_LINK}\n</body>`);
  }
  if (/(^|[^./])\.\/assets\//.test(html)) throw new Error('source index.html still contains ./assets/ after rewrite');
  if (!html.includes('../assets/')) throw new Error('source index.html has no ./assets/ references to rewrite');
  if (!html.includes('__ATLAS_BOOT__')) throw new Error('source index.html is missing __ATLAS_BOOT__');
  return html;
}

function choosePreviewSource(sourceRoot, map, webIndexMtime) {
  const exportFile = path.join(sourceRoot, map.sourceDir, 'exports', map.exportPng);
  const qaFile = path.join(sourceRoot, map.sourceDir, 'qa', map.qaPng);
  const exportStat = fs.existsSync(exportFile) ? fs.statSync(exportFile) : null;
  const qaStat = fs.existsSync(qaFile) ? fs.statSync(qaFile) : null;
  const freshEnough = (stat) => stat && stat.mtimeMs + 1000 >= webIndexMtime;
  let chosen = null;
  if (exportStat && freshEnough(exportStat)) chosen = { file: exportFile, kind: 'exports' };
  else if (qaStat && freshEnough(qaStat)) chosen = { file: qaFile, kind: 'qa' };
  else if (exportStat && qaStat) {
    chosen = qaStat.mtimeMs > exportStat.mtimeMs
      ? { file: qaFile, kind: 'qa' }
      : { file: exportFile, kind: 'exports' };
  } else if (exportStat) chosen = { file: exportFile, kind: 'exports' };
  else if (qaStat) chosen = { file: qaFile, kind: 'qa' };
  if (!chosen) {
    throw new Error(
      `no preview image found for ${map.sourceDir}; expected exports/${map.exportPng} or qa/${map.qaPng}`
    );
  }
  const buffer = fs.readFileSync(chosen.file);
  return {
    ...chosen,
    relPath: relPosix(sourceRoot, chosen.file),
    buffer,
    sha256: sha256(buffer),
  };
}

async function buildPreviewJpeg(sourceBuffer) {
  return sharp(sourceBuffer, { failOn: 'error' })
    .resize(PREVIEW_WIDTH, PREVIEW_HEIGHT, { fit: 'cover', position: 'centre' })
    .jpeg({ quality: PREVIEW_QUALITY, progressive: true, chromaSubsampling: '4:2:0' })
    .toBuffer();
}

function collectFromSource(sourceRoot, { encodePreviews }) {
  const contentFiles = new Map(); // relative to OUT_ROOT -> Buffer (non-preview)
  const sharedAssets = new Map(); // filename -> { buffer, sources: [] }
  const dataBySlug = new Map();
  const mapRecords = {};
  const previewJobs = [];

  for (const map of MAPS) {
    const sourceMapRoot = path.join(sourceRoot, map.sourceDir);
    const webDir = path.join(sourceMapRoot, 'web');
    const indexFile = path.join(webDir, 'index.html');
    const mapFile = path.join(webDir, 'data/map.json');
    for (const required of [indexFile, mapFile, path.join(webDir, 'assets')]) {
      if (!fs.existsSync(required)) {
        throw new Error(`storytelling-map build missing for ${map.slug}: ${required}`);
      }
    }

    const sourceFiles = {};
    for (const file of listFiles(webDir)) {
      const rel = relPosix(webDir, file);
      sourceFiles[`web/${rel}`] = hashFor(rel, fs.readFileSync(file));
    }

    const sourceHtml = fs.readFileSync(indexFile, 'utf8');
    const stagedHtml = rewriteHtml(sourceHtml);
    const htmlBuffer = Buffer.from(stagedHtml, 'utf8');
    const htmlRel = `${map.slug}/index.html`;
    contentFiles.set(htmlRel, htmlBuffer);

    const assetsDir = path.join(webDir, 'assets');
    for (const assetFile of listFiles(assetsDir)) {
      const name = relPosix(assetsDir, assetFile);
      const buffer = fs.readFileSync(assetFile);
      const digest = hashFor(name, buffer);
      const existing = sharedAssets.get(name);
      if (existing && existing.sha256 !== digest) {
        throw new Error(`conflicting shared asset ${name} across maps (${digest} vs ${existing.sha256})`);
      }
      if (existing) existing.sources.push(map.slug);
      else sharedAssets.set(name, { name, buffer, bytes: buffer.length, sha256: digest, sources: [map.slug] });
      contentFiles.set(`assets/${name}`, buffer);
    }

    const dataFiles = {};
    const dataDir = path.join(webDir, 'data');
    for (const dataFile of listFiles(dataDir)) {
      const rel = relPosix(dataDir, dataFile);
      const buffer = fs.readFileSync(dataFile);
      dataFiles[rel] = buffer;
      contentFiles.set(`${map.slug}/data/${rel}`, buffer);
    }
    dataBySlug.set(map.slug, dataFiles);

    const previewSource = choosePreviewSource(sourceRoot, map, fs.statSync(indexFile).mtimeMs);
    sourceFiles[previewSource.relPath] = previewSource.sha256;

    const mapRecord = {
      slug: map.slug,
      sourceDir: map.sourceDir,
      staged: {
        index: { path: htmlRel, ...fileRecord('index.html', htmlBuffer) },
        data: Object.fromEntries(
          Object.entries(dataFiles).map(([rel, buffer]) => [rel, fileRecord(rel, buffer)])
        ),
      },
      source: {
        files: sourceFiles,
        indexSha256: hashFor('index.html', Buffer.from(sourceHtml, 'utf8')),
        mapJsonSha256: sourceFiles['web/data/map.json'],
        previewSource: {
          kind: previewSource.kind,
          path: previewSource.relPath,
          sha256: previewSource.sha256,
          bytes: previewSource.buffer.length,
        },
      },
    };
    mapRecords[map.slug] = mapRecord;

    if (encodePreviews) {
      previewJobs.push({
        map,
        sourceBuffer: previewSource.buffer,
        mapRecord,
      });
    }
  }

  return { contentFiles, sharedAssets, dataBySlug, mapRecords, previewJobs };
}

function manifestFromRecords(sharedAssets, mapRecords) {
  const assets = {};
  for (const [name, asset] of [...sharedAssets.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    assets[name] = { bytes: asset.bytes, sha256: asset.sha256 };
  }
  const maps = {};
  for (const slug of Object.keys(mapRecords).sort()) {
    const record = mapRecords[slug];
    maps[slug] = {
      sourceDir: record.sourceDir,
      source: record.source,
      staged: {
        ...record.staged,
        preview: record.staged.preview || null,
      },
    };
  }
  return {
    schemaVersion: 1,
    preview: { width: PREVIEW_WIDTH, height: PREVIEW_HEIGHT, format: 'jpeg', quality: PREVIEW_QUALITY },
    assets,
    maps,
  };
}

function serializeManifest(manifest) {
  return Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
}

async function stage(opts) {
  const sourceRoot = opts.sourceRoot;
  if (!fs.existsSync(sourceRoot)) {
    throw new Error(`storytelling-map atlas-output not found: ${sourceRoot} (use --source-root)`);
  }
  const collected = collectFromSource(sourceRoot, { encodePreviews: true });

  for (const job of collected.previewJobs) {
    const jpeg = await buildPreviewJpeg(job.sourceBuffer);
    const meta = await sharp(jpeg).metadata();
    if (meta.width !== PREVIEW_WIDTH || meta.height !== PREVIEW_HEIGHT || meta.format !== 'jpeg') {
      throw new Error(`generated preview for ${job.map.slug} has unexpected format ${meta.format} ${meta.width}x${meta.height}`);
    }
    const previewRel = `${job.map.slug}.jpg`;
    collected.contentFiles.set(previewRel, jpeg);
    job.mapRecord.staged.preview = {
      path: previewRel,
      ...fileRecord(previewRel, jpeg),
      sourceKind: job.mapRecord.source.previewSource.kind,
      sourcePath: job.mapRecord.source.previewSource.path,
    };
  }

  const manifest = manifestFromRecords(collected.sharedAssets, collected.mapRecords);
  const manifestBuffer = serializeManifest(manifest);
  collected.contentFiles.set(MANIFEST_NAME, manifestBuffer);

  fs.mkdirSync(OUT_ROOT, { recursive: true });

  // Write exact staged files.
  for (const [rel, buffer] of collected.contentFiles) {
    const dest = path.join(OUT_ROOT, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, buffer);
  }

  // Prune stale shared assets and per-map data files from earlier builds.
  const expectedAssets = new Set([...collected.sharedAssets.keys()]);
  const assetsDir = path.join(OUT_ROOT, 'assets');
  const removed = [];
  for (const file of listFiles(assetsDir)) {
    const rel = relPosix(assetsDir, file);
    if (!expectedAssets.has(rel)) {
      fs.rmSync(file);
      removed.push(`assets/${rel}`);
    }
  }
  for (const map of MAPS) {
    const dataDir = path.join(OUT_ROOT, map.slug, 'data');
    const expected = new Set(Object.keys(collected.dataBySlug.get(map.slug)));
    for (const file of listFiles(dataDir)) {
      const rel = relPosix(dataDir, file);
      if (!expected.has(rel)) {
        fs.rmSync(file);
        removed.push(`${map.slug}/data/${rel}`);
      }
    }
    // Remove now-empty data subdirectories.
    const pruneEmpty = (dir) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) pruneEmpty(path.join(dir, entry.name));
      }
      if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
    };
    pruneEmpty(dataDir);
  }

  return {
    ok: true,
    mode: 'stage',
    outRoot: OUT_ROOT,
    sourceRoot,
    assets: manifest.assets,
    maps: manifest.maps,
    removed,
    manifest: MANIFEST_NAME,
  };
}

function verifyStagedAgainstManifest(manifest) {
  const drift = [];
  for (const [name, expected] of Object.entries(manifest.assets || {})) {
    const file = path.join(OUT_ROOT, 'assets', name);
    if (!fs.existsSync(file)) {
      drift.push(`missing staged asset assets/${name}`);
      continue;
    }
    const buffer = fs.readFileSync(file);
    if (sizeFor(name, buffer) !== expected.bytes || hashFor(name, buffer) !== expected.sha256) {
      drift.push(`staged asset differs from manifest: assets/${name}`);
    }
  }
  const extraAssets = listFiles(path.join(OUT_ROOT, 'assets'))
    .map((file) => relPosix(path.join(OUT_ROOT, 'assets'), file))
    .filter((name) => !Object.hasOwn(manifest.assets || {}, name));
  for (const name of extraAssets) drift.push(`unexpected staged asset: assets/${name}`);

  for (const [slug, record] of Object.entries(manifest.maps || {})) {
    const htmlFile = path.join(OUT_ROOT, record.staged.index.path);
    if (!fs.existsSync(htmlFile)) drift.push(`missing ${record.staged.index.path}`);
    else {
      const buffer = fs.readFileSync(htmlFile);
      if (sizeFor(record.staged.index.path, buffer) !== record.staged.index.bytes || hashFor(record.staged.index.path, buffer) !== record.staged.index.sha256) drift.push(`${record.staged.index.path} differs from manifest`);
    }
    for (const [rel, expected] of Object.entries(record.staged.data || {})) {
      const file = path.join(OUT_ROOT, slug, 'data', rel);
      if (!fs.existsSync(file)) {
        drift.push(`missing staged data ${slug}/data/${rel}`);
        continue;
      }
      const buffer = fs.readFileSync(file);
      if (sizeFor(rel, buffer) !== expected.bytes || hashFor(rel, buffer) !== expected.sha256) {
        drift.push(`staged data differs from manifest: ${slug}/data/${rel}`);
      }
    }
    const extraData = listFiles(path.join(OUT_ROOT, slug, 'data'))
      .map((file) => relPosix(path.join(OUT_ROOT, slug, 'data'), file))
      .filter((rel) => !Object.hasOwn(record.staged.data || {}, rel));
    for (const rel of extraData) drift.push(`unexpected staged data: ${slug}/data/${rel}`);

    const preview = record.staged.preview;
    if (!preview || !preview.path) drift.push(`manifest has no preview record for ${slug}`);
    else {
      const file = path.join(OUT_ROOT, preview.path);
      if (!fs.existsSync(file)) drift.push(`missing preview ${preview.path}`);
      else {
        const buffer = fs.readFileSync(file);
        if (sizeFor(preview.path, buffer) !== preview.bytes || hashFor(preview.path, buffer) !== preview.sha256) {
          drift.push(`preview differs from manifest: ${preview.path}`);
        }
      }
    }
  }
  return drift;
}

async function check(opts) {
  const sourceRoot = opts.sourceRoot;
  const manifestPath = path.join(OUT_ROOT, MANIFEST_NAME);
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`staged manifest missing: ${manifestPath}; run scripts/stage-europe-atlas.mjs first`);
  }
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    throw new Error(`staged manifest is not valid JSON: ${error.message}`);
  }

  const drift = verifyStagedAgainstManifest(manifest);
  const sourceAvailable = fs.existsSync(sourceRoot);
  if (!sourceAvailable && opts.sourceExplicit) {
    throw new Error(`storytelling-map atlas-output not found: ${sourceRoot}`);
  }

  if (sourceAvailable) {
    const collected = collectFromSource(sourceRoot, { encodePreviews: false });
    const desiredManifest = manifestFromRecords(collected.sharedAssets, collected.mapRecords);

    // Compare source hashes for each map (web build + preview source).
    for (const slug of Object.keys(desiredManifest.maps).sort()) {
      const expected = desiredManifest.maps[slug];
      const actual = manifest.maps?.[slug];
      if (!actual) {
        drift.push(`manifest missing map ${slug}`);
        continue;
      }
      if (expected.sourceDir !== actual.sourceDir) {
        drift.push(`${slug}: sourceDir changed (${actual.sourceDir} -> ${expected.sourceDir})`);
      }
      const expectedSourceFiles = expected.source.files || {};
      const actualSourceFiles = actual.source?.files || {};
      for (const [key, hash] of Object.entries(expectedSourceFiles)) {
        if (actualSourceFiles[key] !== hash) {
          drift.push(`${slug}: source changed (${key} expected ${hash.slice(0, 12)}, staged ${String(actualSourceFiles[key] || 'missing').slice(0, 12)})`);
        }
      }
      for (const key of Object.keys(actualSourceFiles)) {
        if (!Object.hasOwn(expectedSourceFiles, key)) {
          drift.push(`${slug}: staged source no longer exists (${key})`);
        }
      }
      const expectedPreview = expected.source.previewSource;
      const actualPreview = actual.source?.previewSource;
      if (
        !actualPreview ||
        actualPreview.kind !== expectedPreview.kind ||
        actualPreview.path !== expectedPreview.path ||
        actualPreview.sha256 !== expectedPreview.sha256
      ) {
        drift.push(
          `${slug}: preview source changed (staged ${actualPreview?.kind}:${actualPreview?.path} ${String(actualPreview?.sha256 || '').slice(0, 12)} -> ${expectedPreview.kind}:${expectedPreview.path} ${expectedPreview.sha256.slice(0, 12)})`
        );
      }
      // Staged non-preview content must match desired bytes.
      const desiredIndex = collected.contentFiles.get(`${slug}/index.html`);
      if (desiredIndex) {
        const expectedIndex = expected.staged.index;
        const actualIndex = actual.staged?.index;
        if (
          !actualIndex ||
          actualIndex.bytes !== expectedIndex.bytes ||
          actualIndex.sha256 !== expectedIndex.sha256
        ) {
          drift.push(`${slug}: staged index.html would change (staged ${String(actualIndex?.sha256 || '').slice(0, 12)} -> ${expectedIndex.sha256.slice(0, 12)})`);
        }
      }
      const expectedData = expected.staged.data || {};
      const actualData = actual.staged?.data || {};
      for (const [rel, record] of Object.entries(expectedData)) {
        if (!actualData[rel] || actualData[rel].bytes !== record.bytes || actualData[rel].sha256 !== record.sha256) {
          drift.push(`${slug}: staged data would change (${rel})`);
        }
      }
      for (const rel of Object.keys(actualData)) {
        if (!Object.hasOwn(expectedData, rel)) drift.push(`${slug}: staged data no longer present in source (${rel})`);
      }
    }

    const expectedAssets = desiredManifest.assets;
    const actualAssets = manifest.assets || {};
    for (const [name, record] of Object.entries(expectedAssets)) {
      if (!actualAssets[name] || actualAssets[name].sha256 !== record.sha256 || actualAssets[name].bytes !== record.bytes) {
        drift.push(`shared asset would change: assets/${name}`);
      }
    }
    for (const name of Object.keys(actualAssets)) {
      if (!Object.hasOwn(expectedAssets, name)) drift.push(`shared asset no longer present in source: assets/${name}`);
    }
  }

  return {
    ok: drift.length === 0,
    mode: sourceAvailable ? 'check' : 'check-manifest-only',
    sourceAvailable,
    outRoot: OUT_ROOT,
    sourceRoot,
    assets: manifest.assets,
    maps: manifest.maps,
    drift,
  };
}

function printHumanReport(report, { json }) {
  if (json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  const label =
    report.mode === 'stage'
      ? 'STAGED'
      : report.ok
        ? report.mode === 'check'
          ? 'CHECK PASS (source + staged)'
          : 'CHECK PASS (manifest only; source unavailable)'
        : 'CHECK FAIL';
  console.log(`${label} Europe Atlas -> ${report.outRoot}`);
  console.log(`  source: ${report.sourceRoot}${report.mode === 'check-manifest-only' ? ' (not found; staged manifest verified)' : ''}`);
  const assetLines = Object.entries(report.assets || {});
  const assetBytes = assetLines.reduce((sum, [, item]) => sum + item.bytes, 0);
  console.log(`  shared assets: ${assetLines.length} files, ${assetBytes} bytes`);
  for (const [name, item] of assetLines) {
    console.log(`    assets/${name} ${item.bytes} bytes sha256=${item.sha256}`);
  }
  for (const [slug, record] of Object.entries(report.maps || {})) {
    const sourcePreview = record.source.previewSource;
    const stagedPreview = record.staged.preview;
    console.log(`  ${slug} <- ${record.sourceDir}`);
    console.log(`    source index sha256=${record.source.indexSha256}`);
    console.log(`    source map.json sha256=${record.source.mapJsonSha256}`);
    console.log(
      `    source preview (${sourcePreview.kind}) ${sourcePreview.path} sha256=${sourcePreview.sha256}`
    );
    console.log(
      `    staged data ${Object.keys(record.staged.data || {}).length} files; preview ${stagedPreview?.bytes} bytes sha256=${stagedPreview?.sha256}`
    );
  }
  if (report.removed?.length) {
    console.log(`  removed stale files: ${report.removed.join(', ')}`);
  }
  if (report.drift?.length) {
    console.log(`  drift (${report.drift.length}):`);
    for (const item of report.drift) console.log(`    - ${item}`);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const report = opts.check ? await check(opts) : await stage(opts);
  printHumanReport(report, opts);
  if (!report.ok) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
