#!/usr/bin/env node
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectDrafts,
  filterDocuments,
  loadSeen,
  normalizeDocument,
  sourceNameFor,
  SOURCE_QUERIES,
  LICENSE_NOTE
} from './federal-register-market-events.mjs';

const sampleDoc = {
  document_number: '2026-99999',
  title: 'Notice of Availability of a Geophysical Survey Authorization',
  publication_date: '2026-12-20',
  html_url: 'https://www.federalregister.gov/documents/2026/12/20/2026-99999/example',
  abstract: 'NMFS announces a marine geophysical survey incidental take authorization in the Gulf of America.',
  type: 'Notice',
  agencies: [
    { raw_name: 'DEPARTMENT OF COMMERCE', name: 'Commerce Department' },
    { raw_name: 'National Oceanic and Atmospheric Administration', name: 'National Oceanic and Atmospheric Administration' }
  ],
  citation: '91 FR 12345',
  dates: 'Comments due January 20, 2027.',
  raw_text_url: 'https://www.federalregister.gov/documents/full_text/text/2026/12/20/2026-99999.txt'
};

test('normalizeDocument creates an internal review draft without guessing geography', () => {
  const draft = normalizeDocument(sampleDoc, new Date('2026-12-23T00:00:00Z'));
  assert.ok(draft);
  assert.equal(draft.source_key, 'federal_register');
  assert.equal(draft.source_event_ref, '2026-99999');
  assert.equal(draft.source_name, 'Federal Register — National Marine Fisheries Service (NMFS)');
  assert.equal(draft.source_url, sampleDoc.html_url);
  assert.equal(draft.occurred_on, '2026-12-20');
  assert.equal(draft.occurred_date_precision, 'day');
  assert.equal(draft.published_on, '2026-12-20');
  assert.equal(draft.verified_on, '2026-12-23');
  assert.equal(draft.region, '待编辑复核');
  assert.equal(draft.country_code, null);
  assert.equal(draft.geometry_precision, 'unknown');
  assert.equal('lat' in draft, false);
  assert.equal('lon' in draft, false);
  assert.ok(draft.public_summary.startsWith('【待编辑摘要】'));
  assert.equal(draft.license_note, LICENSE_NOTE);
  assert.deepEqual(draft.related_topic_ids, []);
  // Draft payload must never carry workflow/publication fields.
  for (const key of ['review_status', 'visibility', 'license_status', 'is_public_visible', 'published_at', 'reviewed_by']) {
    assert.equal(key in draft, false, `draft must not include ${key}`);
  }
});

test('normalizeDocument rejects missing identity or invalid URL/date', () => {
  assert.equal(normalizeDocument({ ...sampleDoc, document_number: '' }), null);
  assert.equal(normalizeDocument({ ...sampleDoc, html_url: 'javascript:alert(1)' }), null);
  assert.equal(normalizeDocument({ ...sampleDoc, publication_date: '2026/12/20' }), null);
  assert.equal(normalizeDocument({ ...sampleDoc, title: '   ' }), null);
});

test('sourceNameFor maps BOEM and generic agencies', () => {
  assert.equal(
    sourceNameFor({ agencies: [{ name: 'Ocean Energy Management Bureau' }] }),
    'Federal Register — Bureau of Ocean Energy Management (BOEM)'
  );
  assert.equal(
    sourceNameFor({ agencies: [{ name: 'Example Agency' }] }),
    'Federal Register — Example Agency'
  );
});

test('filterDocuments excludes paperwork and unrelated documents', () => {
  const boem = SOURCE_QUERIES.find((query) => query.key === 'boem');
  const docs = [
    { title: 'Agency Information Collection Activities; Oil Spill Financial Responsibility', abstract: 'Paperwork Reduction Act information collection request.' },
    { title: 'American Samoa Outer Continental Shelf Pacific Mineral Lease Sale 1', abstract: 'Final lease sale notice.' },
    { title: 'Cook Inlet Outer Continental Shelf Oil and Gas Lease Sale 2', abstract: 'Proposed notice of sale.' },
    { title: 'Unrelated Notice', abstract: 'Nothing relevant here.' }
  ];
  const kept = filterDocuments(docs, { since: '2026-12-01', match: boem.match });
  assert.deepEqual(kept.map((doc) => doc.title), [
    'American Samoa Outer Continental Shelf Pacific Mineral Lease Sale 1',
    'Cook Inlet Outer Continental Shelf Oil and Gas Lease Sale 2'
  ]);
});

test('collectDrafts deduplicates seen documents, respects max, and does not mark truncated drafts seen', async () => {
  const docs = [
    sampleDoc,
    { ...sampleDoc, document_number: '2026-10000', publication_date: '2026-12-19' },
    { ...sampleDoc, document_number: '2026-10001', publication_date: '2026-12-18' }
  ];
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({ results: docs }) });
  const result = await collectDrafts({
    since: '2026-12-01',
    asOf: new Date('2026-12-23T00:00:00Z'),
    seen: new Set(['2026-10000']),
    max: 1,
    fetchImpl,
    queries: [SOURCE_QUERIES[1]]
  });
  assert.equal(result.observed, 3);
  assert.equal(result.draft_count, 1);
  assert.equal(result.drafts[0].source_event_ref, '2026-99999');
  assert.deepEqual(result.seen, ['2026-10000', '2026-99999']);
  assert.deepEqual(result.errors, []);
});

test('collectDrafts records query errors without inventing drafts', async () => {
  const fetchImpl = async () => ({ ok: false, status: 503, json: async () => ({}) });
  const result = await collectDrafts({
    since: '2026-12-01',
    asOf: new Date('2026-12-23T00:00:00Z'),
    fetchImpl,
    queries: [SOURCE_QUERIES[0], SOURCE_QUERIES[1]]
  });
  assert.equal(result.draft_count, 0);
  assert.equal(result.errors.length, 2);
  assert.equal(result.seen.length, 0);
});

test('loadSeen accepts object or array forms and ignores malformed input', () => {
  assert.deepEqual([...loadSeen('{"seen":["2026-1","2026-2"]}')], ['2026-1', '2026-2']);
  assert.deepEqual([...loadSeen('["2026-3"]')], ['2026-3']);
  assert.deepEqual([...loadSeen('not json')], []);
  assert.deepEqual([...loadSeen('')], []);
});
