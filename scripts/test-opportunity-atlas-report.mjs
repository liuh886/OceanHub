import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildAtlasArtifacts,
  deriveCountryMetrics,
  filterPublicDataset,
} from './lib/opportunity-atlas-adapter.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const OCEANHUB_ROOT = path.resolve(SCRIPT_DIR, '..');
const NATURAL_EARTH = path.resolve(
  process.env.MAP_ATLAS_ROOT || path.resolve(OCEANHUB_ROOT, '../storytelling-map'),
  'atlas-data/datasets/natural-earth-110m/countries.geojson'
);

function fixtureDataset() {
  return {
    countries: [
      {
        countryCode: 'QA',
        isoNumeric: '634',
        nameZh: '卡塔尔',
        nameEn: 'Qatar',
        region: '中东',
        marketStage: 'core',
        summaryZh: 'fixture',
        visibility: 'public',
      },
      {
        countryCode: 'XX',
        isoNumeric: '999',
        nameZh: '内部示例',
        nameEn: 'Internal Example',
        region: '测试',
        marketStage: 'watch',
        summaryZh: 'internal',
        visibility: 'internal',
      },
    ],
    opportunities: [
      {
        publicRef: 'T-1',
        title: 'Public tender A',
        countryCode: 'QA',
        lat: 25.2,
        lon: 51.1,
        locationConfidence: 'exact',
        businessCategory: 'seismic',
        lifecycle: 'tender',
        deadlineAt: '2026-12-10T10:00:00+08:00',
        valueUsdEst: 1000000,
        visibility: 'public',
        reviewStatus: 'reviewed',
        isSample: true,
      },
      {
        publicRef: 'T-2',
        title: 'Pending public A',
        countryCode: 'QA',
        lat: 25.3,
        lon: 51.2,
        locationConfidence: 'approx',
        businessCategory: 'wind',
        lifecycle: 'bidding',
        deadlineAt: null,
        valueUsdEst: null,
        visibility: 'public',
        reviewStatus: 'pending_review',
        isSample: true,
      },
      {
        publicRef: 'T-3',
        title: 'Country-confidence row',
        countryCode: 'QA',
        lat: null,
        lon: null,
        locationConfidence: 'country',
        businessCategory: 'other',
        lifecycle: 'identified',
        deadlineAt: null,
        valueUsdEst: 500000,
        visibility: 'public',
        reviewStatus: 'auto',
        isSample: true,
      },
      {
        publicRef: 'T-4',
        title: 'Internal lead',
        countryCode: 'XX',
        lat: 1,
        lon: 1,
        locationConfidence: 'approx',
        businessCategory: 'other',
        lifecycle: 'tender',
        deadlineAt: '2026-12-11T10:00:00Z',
        valueUsdEst: 999,
        visibility: 'internal',
        reviewStatus: 'reviewed',
        isSample: false,
      },
    ],
  };
}

test('filterPublicDataset removes non-public and pending rows without mutating input', () => {
  const source = fixtureDataset();
  const { dataset, stats } = filterPublicDataset(source);
  assert.equal(source.opportunities.length, 4);
  assert.equal(dataset.countries.length, 1);
  assert.equal(dataset.opportunities.length, 2);
  assert.deepEqual(dataset.opportunities.map((row) => row.publicRef), ['T-1', 'T-3']);
  assert.equal(stats.excludedCountries, 1);
  assert.equal(stats.excludedOpportunities, 2);
});

test('deriveCountryMetrics applies the 14-day closing-soon window and open-pipeline rules', () => {
  const country = fixtureDataset().countries[0];
  const rows = fixtureDataset().opportunities.filter((row) => row.visibility === 'public' && row.reviewStatus !== 'pending_review');
  const metrics = deriveCountryMetrics(country, rows, '2026-12-04');
  assert.equal(metrics.opportunityCount, 2);
  assert.equal(metrics.openOpportunityCount, 2);
  assert.equal(metrics.closingSoonCount, 1);
  assert.equal(metrics.valueKnownCount, 2);
  assert.equal(metrics.valueUsdEstMillions, 1.5);
  assert.equal(metrics.marketStageRank, 4);
});

test('buildAtlasArtifacts produces Map Atlas spec + registry + geojson without inventing coordinates', () => {
  if (!fs.existsSync(NATURAL_EARTH)) {
    // Sibling storytelling-map cache is required for this integration test.
    console.log(`[skip] Natural Earth cache not found at ${NATURAL_EARTH}`);
    return;
  }
  const workRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'oceanhub-atlas-adapter-test-'));
  try {
    const artifacts = buildAtlasArtifacts(fixtureDataset(), {
      asOf: '2026-12-04',
      naturalEarthPath: NATURAL_EARTH,
      workRoot,
    });
    assert.equal(artifacts.spec.id, 'oceanhub-atlas-report');
    assert.equal(artifacts.spec.layers.length, 2);
    assert.equal(artifacts.registry.datasets.length, 2);
    assert.equal(artifacts.stats.matchedCountries, 1);
    assert.equal(artifacts.stats.coordinatePoints, 1);
    assert.equal(artifacts.stats.excludedOpportunities, 2);
    assert.match(artifacts.spec.annotations.disclaimer, /公开样例数据/);
    assert.match(artifacts.spec.annotations.source, /OceanHub/);
    assert.ok(fs.existsSync(artifacts.specPath));
    const countries = JSON.parse(fs.readFileSync(path.join(workRoot, artifacts.registry.datasets[0].path), 'utf8'));
    assert.equal(countries.features.length, 1);
    assert.equal(countries.features[0].properties.countryCode, 'QA');
    assert.equal(countries.features[0].properties.openOpportunityCount, 2);
    const points = JSON.parse(fs.readFileSync(path.join(workRoot, artifacts.registry.datasets[1].path), 'utf8'));
    assert.equal(points.features.length, 1);
    assert.equal(points.features[0].properties.publicRef, 'T-1');
    assert.deepEqual(points.features[0].geometry.coordinates, [51.1, 25.2]);
  } finally {
    fs.rmSync(workRoot, { recursive: true, force: true });
  }
});
