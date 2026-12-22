#!/usr/bin/env node
/**
 * Build import-ready payloads for the internal intel map (Layer 1/2 + AIS)
 * using the existing Supabase om_layers / om_map_features workflow.
 *
 * This never uploads data. It reads the private bundle, converts it into the
 * reserved oc-intel-* layers, validates every layer/feature with the same
 * data-validation.mjs used by the Edge Function, and writes GeoJSON files plus
 * a manifest under .private/ for manual import via /manage/.
 *
 * Usage:
 *   node scripts/build-intel-map-import.mjs
 *   node scripts/build-intel-map-import.mjs --bundle <path> --out <dir> --check
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { cleanFeatures, cleanLayer } from '../supabase/functions/_shared/data-validation.mjs';
import { buildIntelImportLayers } from '../src/lib/opportunity-map/intelLayers.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_FEATURES_PER_BATCH = 1000;

function parseArgs(argv) {
  const options = {
    bundle: path.join(repoRoot, '.private', 'itt-extraction', 'intel-map-bundle.json'),
    out: path.join(repoRoot, '.private', 'itt-extraction', 'intel-map-import'),
    check: false
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--bundle') options.bundle = path.resolve(argv[++index] ?? '');
    else if (arg === '--out') options.out = path.resolve(argv[++index] ?? '');
    else if (arg === '--check') options.check = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

function safeOutDir(outDir) {
  const privateRoot = path.join(repoRoot, '.private');
  const resolved = path.resolve(outDir);
  if (resolved === privateRoot || !resolved.startsWith(`${privateRoot}${path.sep}`)) {
    throw new Error('--out must be a subdirectory inside .private/ so private intel payloads stay local and gitignored.');
  }
  return resolved;
}

function writeJson(filePath, value) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log('Usage: node scripts/build-intel-map-import.mjs [--bundle <file>] [--out <dir>] [--check]');
    return;
  }
  if (!existsSync(options.bundle)) throw new Error(`Intel bundle not found: ${options.bundle}`);
  const bundle = JSON.parse(readFileSync(options.bundle, 'utf8'));
  if (!bundle || typeof bundle !== 'object') throw new Error('Intel bundle must be a JSON object.');
  const layers = buildIntelImportLayers(bundle);
  if (!Array.isArray(layers) || !layers.length) throw new Error('No intel layers generated.');

  const outDir = safeOutDir(options.out);

  // Validate every layer/feature before touching the output directory so a
  // failed run never deletes a previous valid payload.
  const prepared = layers.map((entry) => {
    const cleanedLayer = cleanLayer(entry.layer);
    const layerId = entry.layer.layerId;
    if (!entry.features.length) return { entry, cleanedLayer, batches: [] };
    const seen = new Set();
    for (const feature of entry.features) {
      if (!feature.id || seen.has(feature.id)) throw new Error(`Duplicate or empty feature id in ${layerId}: ${feature.id}`);
      seen.add(feature.id);
    }
    const batches = [];
    for (let offset = 0; offset < entry.features.length; offset += MAX_FEATURES_PER_BATCH) {
      const batch = entry.features.slice(offset, offset + MAX_FEATURES_PER_BATCH);
      // Validates coordinates, geometry/type compatibility, property size and IDs
      // using the exact production Edge Function rules.
      const validated = cleanFeatures(layerId, batch, entry.layer.geometryType);
      batches.push({ features: batch, validatedCount: validated.length });
    }
    return { entry, cleanedLayer, batches };
  });

  if (!options.check) rmSync(outDir, { recursive: true, force: true });

  const manifestLayers = [];
  let totalFeatures = 0;
  for (const { entry, cleanedLayer, batches } of prepared) {
    const layerId = entry.layer.layerId;
    if (!entry.features.length) {
      manifestLayers.push({
        layerId,
        titleZh: entry.layer.titleZh,
        titleEn: entry.layer.titleEn,
        geometryType: entry.layer.geometryType,
        style: entry.layer.style,
        featureCount: 0,
        layerFile: null,
        featureFiles: [],
        batches: []
      });
      continue;
    }
    const layerFile = `layers/${layerId}.layer.json`;
    const featureFiles = [];
    if (!options.check) {
      writeJson(path.join(outDir, layerFile), {
        ...entry.layer,
        // Kept for reference only; the manage UI form posts the same fields.
        clean_layer_preview: cleanedLayer
      });
      batches.forEach((batch, index) => {
        const suffix = batches.length === 1 ? '' : `-part-${String(index + 1).padStart(3, '0')}`;
        const relativeFile = `features/${layerId}${suffix}.geojson`;
        writeJson(path.join(outDir, relativeFile), {
          type: 'FeatureCollection',
          features: batch.features
        });
        featureFiles.push(relativeFile);
      });
    }
    totalFeatures += entry.features.length;
    manifestLayers.push({
      layerId,
      titleZh: entry.layer.titleZh,
      titleEn: entry.layer.titleEn,
      geometryType: entry.layer.geometryType,
      style: entry.layer.style,
      featureCount: entry.features.length,
      layerFile,
      featureFiles,
      batches: batches.map((batch) => batch.validatedCount)
    });
  }

  const manifest = {
    schema_version: 'oceanhub.intel_map_import_manifest.v1',
    generated_at: new Date().toISOString(),
    source_bundle: path.basename(options.bundle),
    bundle_generated_at: bundle.generated_at ?? null,
    visibility: 'internal',
    workflow: 'upsert_layer -> import_features -> review_layer(internal)',
    summary: {
      layers: manifestLayers.filter((layer) => layer.featureCount > 0).length,
      totalFeatures
    },
    layers: manifestLayers
  };
  if (!options.check) {
    writeJson(path.join(outDir, 'manifest.json'), manifest);
  }

  console.log(`Intel import payloads ${options.check ? 'validated' : 'written'}:`);
  for (const layer of manifestLayers) {
    console.log(`- ${layer.layerId}: ${layer.featureCount} feature(s), ${layer.featureFiles.length} file(s)`);
  }
  console.log(`Total: ${manifest.summary.layers} layer(s), ${totalFeatures} feature(s)`);
  console.log(options.check ? 'CHECK ONLY: nothing written.' : `Output: ${outDir}`);
  if (options.check) {
    console.log('PASS intel map import payload validation');
  }
}

try {
  main();
} catch (error) {
  console.error(`FAIL build intel map import: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
