#!/usr/bin/env node
/*
 * Export the OceanHub weekly opportunity report figure through the Map Atlas
 * rendering component (storytelling-map) and optionally package a PPTX slide
 * with the existing html2pptx pipeline.
 *
 * Usage:
 *   node scripts/opportunity-atlas-report.mjs [options]
 *
 * Options:
 *   --bundle <path>          JSON MapDataset (public/de-identified export); default: public seed
 *   --as-of <YYYY-MM-DD>     Report reference day for closing-soon aggregation (default: today UTC)
 *   --out <dir>              Output directory (default: docs/prd/assets)
 *   --name <basename>        Output file basename without extension (default: opportunity-atlas-report)
 *   --qa                     Also run Map Atlas QA (screenshots + report) and archive the report
 *   --pptx                   Also build a one-slide PPTX via scripts/html2pptx.cjs
 *   --keep-work              Keep the temporary generated Map Atlas work directory
 *   --map-atlas-root <dir>   storytelling-map root (default: MAP_ATLAS_ROOT or ../storytelling-map)
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import module from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildAtlasArtifacts } from './lib/opportunity-atlas-adapter.mjs';

const require = createRequire(import.meta.url);
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const OCEANHUB_ROOT = path.resolve(SCRIPT_DIR, '..');

function parseArgs(argv) {
  const opts = {
    bundle: null,
    asOf: new Date().toISOString().slice(0, 10),
    out: path.join(OCEANHUB_ROOT, 'docs/prd/assets'),
    name: 'opportunity-atlas-report',
    qa: false,
    pptx: false,
    keepWork: false,
    mapAtlasRoot: process.env.MAP_ATLAS_ROOT || path.resolve(OCEANHUB_ROOT, '../storytelling-map'),
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--bundle') opts.bundle = path.resolve(process.cwd(), argv[++i]);
    else if (arg === '--as-of') opts.asOf = argv[++i];
    else if (arg === '--out') opts.out = path.resolve(process.cwd(), argv[++i]);
    else if (arg === '--name') opts.name = argv[++i];
    else if (arg === '--qa') opts.qa = true;
    else if (arg === '--pptx') opts.pptx = true;
    else if (arg === '--keep-work') opts.keepWork = true;
    else if (arg === '--map-atlas-root') opts.mapAtlasRoot = path.resolve(process.cwd(), argv[++i]);
    else if (arg === '--help' || arg === '-h') {
      console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0]);
      process.exit(0);
    } else throw new Error(`unknown argument: ${arg}`);
  }
  return opts;
}

let tsResolverRegistered = false;

/**
 * Node 24 strips TypeScript types when importing .ts files directly, but its
 * ESM resolver does not add the .ts extension to extensionless relative
 * imports (seed.ts imports '../../lib/opportunity-map/bdViews'). Register a
 * small resolve hook so the default public seed works without a bundler.
 */
function registerTypeScriptResolver() {
  if (tsResolverRegistered || typeof module.registerHooks !== 'function') return;
  tsResolverRegistered = true;
  module.registerHooks({
    resolve(specifier, context, nextResolve) {
      if (!context.parentURL || !specifier.startsWith('.')) return nextResolve(specifier, context);
      try {
        return nextResolve(specifier, context);
      } catch (error) {
        if (error?.code !== 'ERR_MODULE_NOT_FOUND') throw error;
        const base = new URL(specifier, context.parentURL);
        if (base.protocol !== 'file:') throw error;
        for (const ext of ['.ts', '.mts', '.js', '.mjs']) {
          const candidate = new URL(`${base.href}${ext}`);
          if (fs.existsSync(fileURLToPath(candidate))) {
            return nextResolve(`${specifier}${ext}`, context);
          }
        }
        throw error;
      }
    },
  });
}

async function loadDataset(bundlePath) {
  if (bundlePath) {
    const parsed = JSON.parse(fs.readFileSync(bundlePath, 'utf8'));
    const dataset = parsed && parsed.dataset ? parsed.dataset : parsed;
    if (!dataset || !Array.isArray(dataset.countries) || !Array.isArray(dataset.opportunities)) {
      throw new Error('--bundle must be a MapDataset JSON with countries[] and opportunities[]');
    }
    return { dataset, source: `bundle:${path.basename(bundlePath)}` };
  }
  registerTypeScriptResolver();
  let seedModule;
  try {
    seedModule = await import(pathToFileURL(path.join(OCEANHUB_ROOT, 'src/data/opportunity-map/seed.ts')).href);
  } catch (error) {
    if (error?.code === 'ERR_MODULE_NOT_FOUND') {
      throw new Error(
        `could not import src/data/opportunity-map/seed.ts (${error.message}); ` +
          'run with Node 24+ or pass an explicit public bundle with --bundle <path>'
      );
    }
    throw error;
  }
  if (!seedModule.seedDataset) throw new Error('seedDataset export not found in src/data/opportunity-map/seed.ts');
  return { dataset: seedModule.seedDataset, source: 'public seed:src/data/opportunity-map/seed.ts' };
}

function runAtlas(atlasBin, args, label) {
  const result = spawnSync(process.execPath, [atlasBin, ...args], {
    cwd: OCEANHUB_ROOT,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.status !== 0) {
    throw new Error(`atlas ${label} failed (exit ${result.status}):\n${result.stderr}\n${result.stdout}`);
  }
  return result.stdout;
}

function buildSlideHtml(pngPath, slideHtmlPath) {
  const imageUrl = pathToFileURL(pngPath).href;
  fs.writeFileSync(
    slideHtmlPath,
    `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<style>
  html, body { margin: 0; padding: 0; width: 960pt; height: 540pt; overflow: hidden; background: #06111e; }
  img { display: block; width: 960pt; height: 540pt; object-fit: cover; }
</style>
</head>
<body><img src="${imageUrl}" alt="OceanHub weekly opportunity report"></body>
</html>
`,
    'utf8'
  );
}

async function buildPptx(pngPath, pptxPath, workRoot) {
  const pptxgen = require('pptxgenjs');
  const html2pptx = require('./html2pptx.cjs');
  const slideHtmlPath = path.join(workRoot, 'weekly-report-slide.html');
  buildSlideHtml(pngPath, slideHtmlPath);
  const pptx = new pptxgen();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = 'OceanHub';
  pptx.company = 'OceanHub';
  pptx.title = 'OceanHub Weekly Opportunity Report';
  await html2pptx(slideHtmlPath, pptx);
  await pptx.writeFile({ fileName: pptxPath });
}

/**
 * The adapter emits the v0.1 spec shape used when the report integration was
 * authored. Newer Map Atlas engines require an explicit bilingual i18n block;
 * fill that default on the generated temporary spec without mutating the
 * OceanHub adapter or widening the public data surface.
 */
function ensureEngineSpecCompatibility(specPath) {
  const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
  let changed = false;
  if (!spec.i18n) {
    spec.i18n = {
      default: 'zh',
      locales: ['zh', 'en'],
      labels: { zh: '中', en: 'EN' },
    };
    changed = true;
  }
  if (typeof spec.title === 'string') {
    spec.title = { zh: spec.title, en: 'Global Ocean Business Opportunity Map' };
    changed = true;
  }
  if (typeof spec.subtitle === 'string') {
    spec.subtitle = {
      zh: spec.subtitle,
      en: Array.isArray(spec.tags) && spec.tags.includes('sample')
        ? 'OceanHub public sample data · illustrative weekly report'
        : 'OceanHub public data · weekly opportunity report',
    };
    changed = true;
  }
  if (changed) fs.writeFileSync(specPath, `${JSON.stringify(spec, null, 2)}\n`, 'utf8');
  return spec;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const atlasBin = path.join(opts.mapAtlasRoot, 'atlas-engine/bin/atlas.mjs');
  const recipesRoot = path.join(opts.mapAtlasRoot, 'atlas-recipes');
  const naturalEarthPath = path.join(
    opts.mapAtlasRoot,
    'atlas-data/datasets/natural-earth-110m/countries.geojson'
  );
  for (const required of [atlasBin, recipesRoot, naturalEarthPath]) {
    if (!fs.existsSync(required)) {
      throw new Error(`Map Atlas asset not found: ${required} (set --map-atlas-root or MAP_ATLAS_ROOT)`);
    }
  }
  if (!fs.existsSync(path.join(opts.mapAtlasRoot, 'atlas-engine/node_modules'))) {
    throw new Error(`Map Atlas dependencies missing; run: npm install --prefix "${opts.mapAtlasRoot}/atlas-engine"`);
  }

  const { dataset, source } = await loadDataset(opts.bundle);
  const workRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'oceanhub-atlas-report-'));
  const outRoot = path.join(workRoot, 'atlas-output');
  console.log(`OceanHub → Map Atlas report (${source}, as-of ${opts.asOf})`);
  try {
    const artifacts = buildAtlasArtifacts(dataset, {
      asOf: opts.asOf,
      naturalEarthPath,
      workRoot,
    });
    ensureEngineSpecCompatibility(artifacts.specPath);
    const { stats } = artifacts;
    console.log(
      `  public rows: countries ${stats.countries} opportunities ${stats.opportunities}; matched geometry ${stats.matchedCountries}; points ${stats.coordinatePoints} (value ${stats.numericValuePoints})`
    );
    if (stats.excludedCountries || stats.excludedOpportunities) {
      console.log(
        `  excluded non-public/unreviewed: countries ${stats.excludedCountries} opportunities ${stats.excludedOpportunities}`
      );
    }
    const common = [
      '--root',
      workRoot,
      '--data-root',
      path.join(workRoot, 'atlas-data'),
      '--recipes-root',
      recipesRoot,
      '--out',
      outRoot,
    ];
    const exported = runAtlas(atlasBin, ['export', artifacts.specPath, ...common], 'export');
    const exportedPng = path.join(outRoot, artifacts.spec.id, 'exports', artifacts.spec.outputs.png.filename);
    if (!fs.existsSync(exportedPng)) throw new Error('Map Atlas export did not produce the expected PNG');

    fs.mkdirSync(opts.out, { recursive: true });
    const finalPng = path.join(opts.out, `${opts.name}.png`);
    fs.copyFileSync(exportedPng, finalPng);
    console.log(`  PNG: ${finalPng}`);
    console.log(exported.trim().split('\n').map((line) => `  [atlas] ${line}`).join('\n'));

    if (opts.qa) {
      const qaJsonPath = path.join(outRoot, artifacts.spec.id, 'qa', `${artifacts.spec.id}-qa-report.json`);
      const qa = spawnSync(
        process.execPath,
        [atlasBin, 'qa', artifacts.specPath, ...common, '--json'],
        { cwd: OCEANHUB_ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }
      );
      if (qa.status !== 0) throw new Error(`atlas qa failed (exit ${qa.status}):\n${qa.stdout}\n${qa.stderr}`);
      const report = JSON.parse(qa.stdout);
      const archived = path.join(opts.out, `${opts.name}-qa-report.json`);
      fs.writeFileSync(archived, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
      const failed = report.checks.filter((check) => !check.pass);
      console.log(`  QA: ${report.ok ? 'PASS' : 'FAIL'} · ${report.checks.length - failed.length}/${report.checks.length} checks · ${archived}`);
      if (!report.ok) throw new Error(`Map Atlas QA failed: ${failed.map((check) => check.name).join('; ')}`);
    }

    if (opts.pptx) {
      const finalPptx = path.join(opts.out, `${opts.name}.pptx`);
      await buildPptx(finalPng, finalPptx, workRoot);
      console.log(`  PPTX: ${finalPptx}`);
    }
  } finally {
    if (opts.keepWork) console.log(`  work dir kept: ${workRoot}`);
    else fs.rmSync(workRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
