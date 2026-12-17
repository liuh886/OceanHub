#!/usr/bin/env node
/**
 * Node-only tests for scripts/import-opportunity-map.mjs.
 *
 * No browser, no network, no Supabase. Fixtures are written to the OS temp
 * directory; emitted payloads are read back from the temp directory.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildSql,
  computeDedupeKey,
  computeTitleNorm,
  deadlineDatePart,
  sha256Hex,
  validateBundle
} from './import-opportunity-map.mjs';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(scriptDir, 'import-opportunity-map.mjs');
const IMPORTER_SOURCE = readFileSync(CLI, 'utf8');

const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'oceanhub-om-import-'));

function writeJson(name, value) {
  const file = path.join(tmpRoot, name);
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  return file;
}

function runCli(args) {
  return spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    timeout: 30000
  });
}

function combined(result) {
  return `${result.stdout ?? ''}${result.stderr ?? ''}`;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function makeValidBundle() {
  return {
    countries: [
      {
        countryCode: 'CN',
        isoNumeric: '156',
        nameZh: '中国',
        nameEn: 'China',
        region: '东亚',
        subregion: '中国近海',
        marketStage: 'core',
        summaryZh: '核心市场，南海与渤海并行。',
        summaryEn: 'Core market.',
        centroidLat: 35,
        centroidLon: 104,
        mapEnabled: true,
        visibility: 'public'
      },
      {
        countryCode: 'NO',
        isoNumeric: '578',
        nameZh: '挪威',
        nameEn: 'Norway',
        region: '北欧',
        subregion: '北海',
        marketStage: 'active',
        summaryZh: '北海油气与漂浮风电并存。',
        centroidLat: 61,
        centroidLon: 9,
        mapEnabled: true,
        visibility: 'public'
      }
    ],
    sources: [
      {
        sourceId: 'src-seed',
        sourceType: 'internal',
        name: '内部机会地图（种子）',
        url: null,
        publisher: 'OceanHub',
        licenseNote: '样例数据，非真实招标。',
        reliability: 'high',
        visibility: 'public'
      }
    ],
    organizations: [
      {
        orgId: 'org-client',
        name: 'CNOOC',
        nameNorm: 'cnooc',
        orgType: 'client',
        hqCountryCode: 'CN',
        website: null,
        summary: '中国海上油气主要作业者。',
        visibility: 'public'
      },
      {
        orgId: 'org-comp',
        name: 'Fugro',
        nameNorm: 'fugro',
        orgType: 'competitor',
        hqCountryCode: 'NO',
        website: null,
        summary: '海洋调查服务商。',
        visibility: 'public'
      }
    ],
    opportunities: [
      {
        opportunityId: 'opp-1',
        publicRef: 'OH-OPP-2026-0001',
        recordType: 'tender',
        title: '湛江湾 OBN 三维地震采集',
        summary: '海底节点三维地震采集。',
        countryCode: 'CN',
        offshoreArea: '湛江湾',
        lat: 21,
        lon: 110.4,
        locationConfidence: 'approx',
        locationNote: '按湛江湾中心近似标注。',
        businessCategory: 'seismic',
        serviceTypes: ['OBN', '三维地震采集'],
        sizeTier: 'M',
        sizeSource: 'estimated',
        valueAmount: 23000000,
        valueCurrency: 'CNY',
        valueUsdEst: 3200000,
        lifecycle: 'tender',
        displayStatus: 'tender',
        deadlineAt: '2026-12-16T09:00:00+08:00',
        deadlineTimezone: 'Asia/Shanghai',
        clientName: 'CNOOC',
        clientOrgId: 'org-client',
        sourceId: 'src-seed',
        sourceName: '内部机会地图（种子）',
        sourceUrl: null,
        sourceRef: null,
        parseConfidence: 0.8,
        reviewStatus: 'reviewed',
        isSample: true,
        visibility: 'public',
        updatedAt: '2026-12-03T10:20:00+08:00',
        organizations: [
          { orgId: 'org-client', name: 'CNOOC', role: 'client', confidence: 0.9 },
          { orgId: 'org-comp', name: 'Fugro', role: 'competitor', note: '本地服务商', confidence: 0.7 }
        ]
      },
      {
        opportunityId: 'opp-2',
        publicRef: 'OH-OPP-2026-0002',
        recordType: 'lead',
        title: '挪威漂浮风电场址调查',
        summary: '北海漂浮式风电示范场址调查。',
        countryCode: 'NO',
        offshoreArea: '挪威北海',
        lat: null,
        lon: null,
        locationConfidence: 'country',
        locationNote: '仅国家级位置。',
        businessCategory: 'wind',
        serviceTypes: ['漂浮式风电', '场址调查'],
        sizeTier: 'L',
        sizeSource: 'unknown',
        valueAmount: null,
        valueCurrency: null,
        valueUsdEst: null,
        lifecycle: 'watch',
        displayStatus: 'watch',
        deadlineAt: '2027-02-01T12:00:00+00:00',
        deadlineTimezone: 'Europe/Oslo',
        clientName: 'Equinor',
        clientOrgId: null,
        sourceId: 'src-seed',
        sourceName: '内部机会地图（种子）',
        sourceUrl: null,
        sourceRef: 'ITT-42',
        parseConfidence: 0.6,
        reviewStatus: 'auto',
        isSample: true,
        visibility: 'public',
        updatedAt: '2026-12-02T08:00:00+01:00',
        organizations: []
      }
    ],
    presence: [
      {
        presenceId: 'pres-1',
        orgId: 'org-client',
        countryCode: 'CN',
        role: 'client',
        strength: 'dominant',
        note: '主要业主。',
        sourceId: 'src-seed',
        confidence: 0.9,
        validFrom: '2026-01-01',
        validTo: null,
        visibility: 'public'
      }
    ],
    intel: [
      {
        intelId: 'intel-1',
        countryCode: 'CN',
        intelType: 'regulation',
        title: '采购规则与资质前置',
        bodyMd: '资质与 HSE 记录是资格预审重点。',
        orgId: null,
        opportunityId: 'opp-1',
        sourceName: '内部机会地图（种子）',
        sourceUrl: null,
        confidence: 0.7,
        validFrom: '2026-01-01',
        validTo: null,
        visibility: 'public'
      }
    ]
  };
}

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

// ---------------------------------------------------------------------------
// Derived fields and validation.
// ---------------------------------------------------------------------------

test('title_norm trims, collapses whitespace, case-folds and preserves CJK', () => {
  assert.equal(computeTitleNorm('  湛江湾   OBN  三维地震采集 '), '湛江湾 obn 三维地震采集');
  assert.equal(computeTitleNorm('NORTH SEA\tWind'), 'north sea wind');
  assert.equal(computeTitleNorm(null), null);
});

test('deadlineDatePart uses the written calendar date and the no-deadline fallback', () => {
  assert.equal(deadlineDatePart('2026-12-16T09:00:00+08:00'), '2026-12-16');
  assert.equal(deadlineDatePart(null), 'no-deadline');
  assert.equal(deadlineDatePart(undefined), 'no-deadline');
});

test('valid seed bundle passes with correct counts', () => {
  const result = validateBundle(makeValidBundle(), { mode: 'seed' });
  assert.equal(result.ok, true, JSON.stringify(result.errors, null, 2));
  assert.equal(result.errors.length, 0);
  assert.deepEqual(result.counts, {
    countries: 2,
    sources: 1,
    organizations: 2,
    opportunities: 2,
    opportunity_organizations: 2,
    presence: 1,
    intel: 1
  });
  assert.equal(result.duplicateCandidates.length, 0);
});

test('dedupe keys follow the documented sha256 conventions deterministically', () => {
  const bundle = makeValidBundle();
  const result = validateBundle(bundle, { mode: 'seed' });

  const first = result.normalized.opportunities[0];
  const second = result.normalized.opportunities[1];

  assert.equal(first.title_norm, '湛江湾 obn 三维地震采集');
  assert.equal(
    first.dedupe_key,
    sha256Hex('org-client:湛江湾 obn 三维地震采集:2026-12-16')
  );
  assert.equal(second.dedupe_key, sha256Hex('src-seed:ITT-42'));
  assert.match(first.dedupe_key, /^[0-9a-f]{64}$/);
  assert.equal(computeDedupeKey(bundle.opportunities[0], first.title_norm), first.dedupe_key);

  const again = validateBundle(bundle, { mode: 'seed' });
  assert.equal(again.normalized.opportunities[0].dedupe_key, first.dedupe_key);
  assert.equal(again.normalized.opportunities[1].dedupe_key, second.dedupe_key);
});

test('location confidence country requires null coordinates', () => {
  const bundle = makeValidBundle();
  bundle.opportunities[1].lat = 60.5;
  bundle.opportunities[1].lon = 3.2;
  const result = validateBundle(bundle, { mode: 'seed' });
  assert.equal(result.ok, false);
  assert.ok(
    result.errors.some(
      (error) =>
        error.table === 'opportunities' &&
        error.index === 1 &&
        error.ref === 'OH-OPP-2026-0002' &&
        error.field === 'lat/lon'
    ),
    JSON.stringify(result.errors, null, 2)
  );
});

test('exact/approx require finite coordinates in range', () => {
  const bundle = makeValidBundle();
  bundle.opportunities[0].lat = null;
  const result = validateBundle(bundle, { mode: 'seed' });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.field === 'lat/lon'));

  bundle.opportunities[0].lat = 123;
  const outOfRange = validateBundle(bundle, { mode: 'seed' });
  assert.ok(outOfRange.errors.some((error) => error.field === 'lat'));
});

test('value amount and currency must be paired', () => {
  const bundle = makeValidBundle();
  bundle.opportunities[0].valueAmount = null;
  const result = validateBundle(bundle, { mode: 'seed' });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.field === 'valueAmount/valueCurrency'));
});

test('valueUsdEst must be finite or null', () => {
  const bundle = makeValidBundle();
  bundle.opportunities[0].valueUsdEst = 'lots';
  const result = validateBundle(bundle, { mode: 'seed' });
  assert.ok(result.errors.some((error) => error.field === 'valueUsdEst'));
});

test('publicRef format is enforced', () => {
  const bundle = makeValidBundle();
  bundle.opportunities[0].publicRef = 'OH-OPP-26-1';
  const result = validateBundle(bundle, { mode: 'seed' });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.field === 'publicRef'));
});

test('duplicate publicRef is rejected and reported', () => {
  const bundle = makeValidBundle();
  bundle.opportunities[1].publicRef = bundle.opportunities[0].publicRef;
  const result = validateBundle(bundle, { mode: 'seed' });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.field === 'publicRef'));
  assert.ok(
    result.duplicateCandidates.some(
      (candidate) => candidate.table === 'om_opportunities' && candidate.key === 'public_ref'
    )
  );
});

test('duplicate dedupe_key is rejected and reported', () => {
  const bundle = makeValidBundle();
  const duplicate = clone(bundle.opportunities[0]);
  duplicate.opportunityId = 'opp-3';
  duplicate.publicRef = 'OH-OPP-2026-0003';
  bundle.opportunities.push(duplicate);
  const result = validateBundle(bundle, { mode: 'seed' });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.field === 'dedupe_key'));
  assert.ok(
    result.duplicateCandidates.some(
      (candidate) => candidate.table === 'om_opportunities' && candidate.key === 'dedupe_key'
    )
  );
});

test('unknown country is rejected', () => {
  const bundle = makeValidBundle();
  bundle.opportunities[0].countryCode = 'ZZ';
  const result = validateBundle(bundle, { mode: 'seed' });
  assert.equal(result.ok, false);
  assert.ok(
    result.errors.some(
      (error) => error.table === 'opportunities' && error.field === 'countryCode'
    )
  );
});

test('unknown organization is rejected', () => {
  const bundle = makeValidBundle();
  bundle.opportunities[0].clientOrgId = 'org-missing';
  const result = validateBundle(bundle, { mode: 'seed' });
  assert.equal(result.ok, false);
  assert.ok(
    result.errors.some(
      (error) => error.table === 'opportunities' && error.field === 'clientOrgId'
    )
  );
});

test('unknown source is rejected unless a sourceName is supplied', () => {
  const bundle = makeValidBundle();
  bundle.opportunities[0].sourceId = 'src-missing';
  bundle.opportunities[0].sourceName = null;
  const result = validateBundle(bundle, { mode: 'seed' });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.field === 'sourceId'));
});

test('sourceName-only opportunity resolves exactly one source', () => {
  const bundle = makeValidBundle();
  bundle.opportunities[0].sourceId = null;
  bundle.opportunities[0].sourceName = bundle.sources[0].name;
  const result = validateBundle(bundle, { mode: 'seed' });
  assert.equal(result.ok, true);
  const sql = buildSql(result.normalized);
  assert.ok(!sql.includes('undefined'), 'SQL emitter leaked undefined for a sourceName-only opportunity.');
});

test('ambiguous sourceName is rejected instead of silently dropping the source', () => {
  const bundle = makeValidBundle();
  bundle.sources.push({ ...bundle.sources[0], sourceId: 'src-same-name' });
  bundle.opportunities[0].sourceId = null;
  bundle.opportunities[0].sourceName = bundle.sources[0].name;
  const result = validateBundle(bundle, { mode: 'seed' });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.field === 'sourceId/sourceName'));
});

test('partial or locale dates are rejected', () => {
  const bundle = makeValidBundle();
  bundle.opportunities[0].updatedAt = '2026';
  bundle.opportunities[0].deadlineAt = '12/16/2026';
  const result = validateBundle(bundle, { mode: 'seed' });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.field === 'updatedAt'));
  assert.ok(result.errors.some((error) => error.field === 'deadlineAt'));
});

test('presence references must resolve', () => {
  const bundle = makeValidBundle();
  bundle.presence[0].orgId = 'org-missing';
  bundle.presence[0].countryCode = 'ZZ';
  const result = validateBundle(bundle, { mode: 'seed' });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.table === 'presence' && error.field === 'orgId'));
  assert.ok(
    result.errors.some((error) => error.table === 'presence' && error.field === 'countryCode')
  );
});

test('intel references must resolve', () => {
  const bundle = makeValidBundle();
  bundle.intel[0].countryCode = 'ZZ';
  bundle.intel[0].opportunityId = 'opp-missing';
  const result = validateBundle(bundle, { mode: 'seed' });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.table === 'intel' && error.field === 'countryCode'));
  assert.ok(
    result.errors.some((error) => error.table === 'intel' && error.field === 'opportunityId')
  );
});

test('invalid enum values are rejected', () => {
  const bundle = makeValidBundle();
  bundle.opportunities[0].recordType = 'tenderrr';
  bundle.opportunities[0].businessCategory = 'processing';
  bundle.opportunities[0].lifecycle = 'open';
  const result = validateBundle(bundle, { mode: 'seed' });
  assert.equal(result.ok, false);
  for (const field of ['recordType', 'businessCategory', 'lifecycle']) {
    assert.ok(result.errors.some((error) => error.field === field), field);
  }
});

test('updatedAt and deadlineAt must parse when present', () => {
  const bundle = makeValidBundle();
  bundle.opportunities[0].updatedAt = 'not-a-date';
  bundle.opportunities[0].deadlineAt = 'also-not-a-date';
  const result = validateBundle(bundle, { mode: 'seed' });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.field === 'updatedAt'));
  assert.ok(result.errors.some((error) => error.field === 'deadlineAt'));
});

test('production mode rejects isSample: true rows', () => {
  const result = validateBundle(makeValidBundle(), { mode: 'production' });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.field === 'isSample'));
});

test('production mode accepts non-sample internal rows', () => {
  const bundle = makeValidBundle();
  for (const opportunity of bundle.opportunities) {
    opportunity.isSample = false;
    opportunity.visibility = 'internal';
    opportunity.reviewStatus = 'pending_review';
  }
  const result = validateBundle(bundle, { mode: 'production' });
  assert.equal(result.ok, true, JSON.stringify(result.errors, null, 2));
});

// ---------------------------------------------------------------------------
// CLI behavior and payloads.
// ---------------------------------------------------------------------------

test('CLI exits non-zero on invalid input and prints the row reference', () => {
  const bundle = makeValidBundle();
  bundle.opportunities[0].lat = null;
  const input = writeJson('invalid-location.json', bundle);
  const result = runCli(['--input', input]);
  assert.notEqual(result.status, 0);
  const output = combined(result);
  assert.match(output, /opportunities\[0\]/);
  assert.match(output, /OH-OPP-2026-0001/);
  assert.match(output, /locationConfidence "approx" requires both lat and lon/);
});

test('CLI prints counts for a valid run', () => {
  const input = writeJson('valid-report.json', makeValidBundle());
  const result = runCli(['--input', input]);
  assert.equal(result.status, 0, combined(result));
  assert.match(result.stdout, /countries\s+2/);
  assert.match(result.stdout, /opportunities\s+2/);
  assert.match(result.stdout, /opportunity_organizations\s+2/);
  assert.match(result.stdout, /Result: OK/);
  assert.match(result.stdout, /No database writes were performed/);
});

test('CLI --help exits zero', () => {
  const result = runCli(['--help']);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Usage:/);
  assert.match(result.stdout, /--emit/);
});

test('CLI rejects sample rows in production mode', () => {
  const input = writeJson('production-sample.json', makeValidBundle());
  const result = runCli(['--input', input, '--mode', 'production']);
  assert.notEqual(result.status, 0);
  assert.match(combined(result), /production mode rejects rows with isSample: true/);
});

test('CLI rejects --out without --emit', () => {
  const input = writeJson('out-without-emit.json', makeValidBundle());
  const result = runCli(['--input', input, '--out', path.join(tmpRoot, 'nope.sql')]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /--out requires --emit/);
});

test('SQL emission contains expected tables, upserts and no secrets', () => {
  const input = writeJson('valid-sql.json', makeValidBundle());
  const out = path.join(tmpRoot, 'bundle.sql');
  const result = runCli(['--input', input, '--emit', 'sql', '--out', out]);
  assert.equal(result.status, 0, combined(result));

  const sql = readFileSync(out, 'utf8');
  const expectedOrder = [
    'insert into public.om_countries (',
    'insert into public.om_sources (',
    'insert into public.om_organizations (',
    'insert into public.om_opportunities (',
    'insert into public.om_opportunity_organizations (',
    'insert into public.om_organization_presence (',
    'insert into public.om_market_intel ('
  ];
  let cursor = -1;
  for (const marker of expectedOrder) {
    const index = sql.indexOf(marker);
    assert.ok(index !== -1, `missing SQL marker: ${marker}`);
    assert.ok(index > cursor, `SQL dependency order broken at: ${marker}`);
    cursor = index;
  }

  assert.match(sql, /on conflict \(public_ref\) do update set/);
  assert.match(sql, /on conflict \(country_code\) do update set/);
  assert.match(sql, /on conflict \(intel_id\) do update set/);
  assert.match(sql, /begin;/);
  assert.match(sql, /commit;/);
  assert.ok(sql.includes(sha256Hex('org-client:湛江湾 obn 三维地震采集:2026-12-16')));

  assert.doesNotMatch(sql, /service[-_ ]?role/i);
  assert.doesNotMatch(sql, /SERVICE_ROLE_KEY/);
  assert.doesNotMatch(sql, /SUPABASE_SERVICE/);
  assert.doesNotMatch(sql, /apikey|api_key|password|secret/i);
});

test('JSON emission adds title_norm and dedupe_key', () => {
  const input = writeJson('valid-json.json', makeValidBundle());
  const out = path.join(tmpRoot, 'bundle.json');
  const result = runCli(['--input', input, '--emit', 'json', '--out', out]);
  assert.equal(result.status, 0, combined(result));

  const bundle = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(bundle.opportunities[0].title_norm, '湛江湾 obn 三维地震采集');
  assert.equal(
    bundle.opportunities[0].dedupe_key,
    sha256Hex('org-client:湛江湾 obn 三维地震采集:2026-12-16')
  );
  assert.match(bundle.opportunities[0].dedupe_key, /^[0-9a-f]{64}$/);
});

test('emitting to stdout writes no files', () => {
  const dir = mkdtempSync(path.join(tmpRoot, 'stdout-only-'));
  const input = path.join(dir, 'bundle.json');
  writeFileSync(input, `${JSON.stringify(makeValidBundle(), null, 2)}\n`, 'utf8');
  const before = readdirSync(dir).sort();

  const result = runCli(['--input', input, '--emit', 'sql']);
  assert.equal(result.status, 0, combined(result));
  assert.match(result.stdout, /insert into public\.om_countries/);
  assert.match(result.stderr, /validation report/);

  const after = readdirSync(dir).sort();
  assert.deepEqual(after, before);
});

test('importer performs no network I/O and reads no environment secrets', () => {
  assert.doesNotMatch(IMPORTER_SOURCE, /\bfetch\s*\(/);
  assert.doesNotMatch(IMPORTER_SOURCE, /node:https?/);
  assert.doesNotMatch(IMPORTER_SOURCE, /require\(['"]https?/);
  assert.doesNotMatch(IMPORTER_SOURCE, /@supabase\//);
  assert.doesNotMatch(IMPORTER_SOURCE, /supabase-js/);
  assert.doesNotMatch(IMPORTER_SOURCE, /process\.env\b/);
  assert.doesNotMatch(IMPORTER_SOURCE, /SERVICE_ROLE_KEY|SUPABASE_SERVICE_ROLE/i);
});

// ---------------------------------------------------------------------------
// Tiny runner.
// ---------------------------------------------------------------------------

async function main() {
  let passed = 0;
  const failures = [];

  for (const { name, fn } of tests) {
    try {
      await fn();
      passed += 1;
      console.log(`ok - ${name}`);
    } catch (error) {
      failures.push({ name, error });
      console.error(`not ok - ${name}`);
      console.error(error?.stack ?? error);
    }
  }

  rmSync(tmpRoot, { recursive: true, force: true });

  console.log(`\n${passed}/${tests.length} tests passed.`);
  if (failures.length > 0) {
    console.error(`${failures.length} test(s) failed.`);
    process.exitCode = 1;
  }
}

main();
