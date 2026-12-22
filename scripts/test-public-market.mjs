#!/usr/bin/env node
/**
 * Unit/contract checks for the P2 public market read adapter.
 * Synthetic rows only; no network, no files, no database.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PUBLIC_MARKET_DETAIL_COLUMNS,
  PUBLIC_MARKET_EVENT_COLUMNS,
  PUBLIC_MARKET_EVENTS_VIEW,
  PUBLIC_MARKET_DETAIL_VIEW,
  createPublicMarketFetcher,
  sanitizePublicMarketRow,
  sanitizePublicMarketRows,
  splitPublicMarketEvents
} from '../src/lib/opportunity-map/publicMarket.ts';

const baseRow = {
  event_id: '11111111-1111-4111-8111-111111111111',
  occurred_on: '2026-12-01',
  occurred_date_precision: 'day',
  published_on: '2026-12-02',
  verified_on: '2026-12-03',
  region: '北 海',
  country_code: 'nl',
  lat: 52.1,
  lon: 4.2,
  geometry: { type: 'Point', coordinates: [4.2, 52.1], bbox: [4, 52, 4.3, 52.2], properties: { internal: 'x' } },
  geometry_precision: 'exact',
  source_name: 'Synthetic Source',
  source_url: 'https://example.invalid/event?id=1',
  source_license_status: 'approved',
  public_summary: 'Synthetic public summary\nsecond line',
  related_topic_ids: ['topic-a', 'topic-b', 'topic-a', '  '],
  published_at: '2026-12-02T10:00:00+00:00',
  updated_at: '2026-12-03T12:00:00+00:00'
};

const internalRow = {
  ...baseRow,
  event_id: '22222222-2222-4222-8222-222222222222',
  internal_notes: 'SECRET_INTERNAL_NOTE',
  owner_user_id: '00000000-0000-4000-8000-000000000001',
  assignee_user_id: '00000000-0000-4000-8000-000000000002',
  local_path: 'D:/private/internal/path.md',
  license_note: 'SECRET_LICENSE_NOTE',
  source_key: 'internal_source_key',
  source_event_ref: 'internal-ref-99',
  withdrawal_reason: 'SECRET_WITHDRAWAL_REASON',
  reviewed_by: '00000000-0000-4000-8000-000000000003',
  reviewed_at: '2026-12-03T00:00:00+00:00',
  published_by: '00000000-0000-4000-8000-000000000004',
  visibility: 'internal',
  review_status: 'pending',
  license_status: 'pending',
  is_public_visible: true
};

test('sanitizes a located public event and strips non-whitelist fields', () => {
  const event = sanitizePublicMarketRow({
    ...baseRow,
    internal_notes: 'SECRET_INTERNAL_NOTE',
    owner_user_id: '00000000-0000-4000-8000-000000000001',
    local_path: 'D:/private/internal/path.md',
    license_note: 'SECRET_LICENSE_NOTE',
    source_key: 'internal_source_key',
    source_event_ref: 'internal-ref-99',
    withdrawal_reason: 'SECRET_WITHDRAWAL_REASON'
  });
  assert.ok(event);
  assert.equal(event.eventId, baseRow.event_id);
  assert.equal(event.occurredOn, '2026-12-01');
  assert.equal(event.occurredDatePrecision, 'day');
  assert.equal(event.publishedOn, '2026-12-02');
  assert.equal(event.verifiedOn, '2026-12-03');
  assert.equal(event.region, '北 海');
  assert.equal(event.countryCode, 'NL');
  assert.equal(event.lat, 52.1);
  assert.equal(event.lon, 4.2);
  assert.equal(event.geometryPrecision, 'exact');
  assert.deepEqual(event.geometry, { type: 'Point', coordinates: [4.2, 52.1] });
  assert.equal(event.sourceName, 'Synthetic Source');
  assert.equal(event.sourceUrl, 'https://example.invalid/event?id=1');
  assert.equal(event.sourceLicenseStatus, 'approved');
  assert.equal(event.publicSummary, 'Synthetic public summary\nsecond line');
  assert.deepEqual(event.relatedTopicIds, ['topic-a', 'topic-b']);
  assert.equal(event.publishedAt, '2026-12-02T10:00:00.000Z');
  assert.equal(event.updatedAt, '2026-12-03T12:00:00.000Z');
  assert.equal(event.isLocated, true);
  assert.equal(event.isUndated, false);
  assert.equal(event.classification, 'located');

  const serialized = JSON.stringify(event);
  for (const secret of [
    'SECRET_INTERNAL_NOTE',
    'SECRET_LICENSE_NOTE',
    'SECRET_WITHDRAWAL_REASON',
    'internal_source_key',
    'internal-ref-99',
    'D:/private/internal/path.md',
    'owner_user_id',
    'assignee_user_id',
    'internal_notes',
    'local_path',
    'license_note',
    'source_key',
    'source_event_ref',
    'withdrawal_reason'
  ]) {
    assert.equal(serialized.includes(secret), false, `internal field leaked: ${secret}`);
  }
  assert.deepEqual(
    Object.keys(event).sort(),
    [
      'classification',
      'countryCode',
      'eventId',
      'geometry',
      'geometryPrecision',
      'isLocated',
      'isUndated',
      'lat',
      'lon',
      'occurredDatePrecision',
      'occurredOn',
      'publicSummary',
      'publishedAt',
      'publishedOn',
      'region',
      'relatedTopicIds',
      'sourceLicenseStatus',
      'sourceName',
      'sourceUrl',
      'updatedAt',
      'verifiedOn'
    ].sort()
  );
});

test('unlocated region-level rows keep null coordinates and never get a centroid', () => {
  const event = sanitizePublicMarketRow({
    ...baseRow,
    event_id: '33333333-3333-4333-8333-333333333333',
    lat: null,
    lon: null,
    geometry: null,
    geometry_precision: 'region'
  });
  assert.ok(event);
  assert.equal(event.lat, null);
  assert.equal(event.lon, null);
  assert.equal(event.geometry, null);
  assert.equal(event.geometryPrecision, 'region');
  assert.equal(event.isLocated, false);
  assert.equal(event.classification, 'unlocated');
});

test('invalid, partial or out-of-range coordinates are cleared, never fabricated', () => {
  const partial = sanitizePublicMarketRow({ ...baseRow, lat: 52.1, lon: null });
  assert.equal(partial.lat, null);
  assert.equal(partial.lon, null);
  assert.equal(partial.geometryPrecision, 'unknown', 'exact precision downgraded when coords are unusable');

  const outOfRange = sanitizePublicMarketRow({ ...baseRow, lat: 95, lon: 4.2, geometry: null });
  assert.equal(outOfRange.lat, null);
  assert.equal(outOfRange.lon, null);
  assert.equal(outOfRange.geometryPrecision, 'unknown');

  const invalidGeometry = sanitizePublicMarketRow({
    ...baseRow,
    geometry: { type: 'Point', coordinates: [999, 52.1] }
  });
  assert.equal(invalidGeometry.geometry, null);
  assert.equal(invalidGeometry.lat, 52.1, 'lat/lon columns are not derived from or altered by geometry');
});

test('unknown-date rows are explicit and never assigned a fabricated date or precision', () => {
  const unknown = sanitizePublicMarketRow({
    ...baseRow,
    event_id: '44444444-4444-4444-8444-444444444444',
    occurred_on: null,
    occurred_date_precision: 'unknown'
  });
  assert.ok(unknown);
  assert.equal(unknown.occurredOn, null);
  assert.equal(unknown.occurredDatePrecision, 'unknown');
  assert.equal(unknown.isUndated, true);
  assert.equal(unknown.classification, 'undated');

  const inconsistent = sanitizePublicMarketRow({
    ...baseRow,
    event_id: '55555555-5555-4555-8555-555555555555',
    occurred_on: '2026-12-01',
    occurred_date_precision: 'unknown'
  });
  assert.equal(inconsistent.occurredOn, null);
  assert.equal(inconsistent.occurredDatePrecision, 'unknown');

  const invalidDate = sanitizePublicMarketRow({
    ...baseRow,
    event_id: '66666666-6666-4666-8666-666666666666',
    occurred_on: '2026-02-30',
    occurred_date_precision: 'day'
  });
  assert.equal(invalidDate.occurredOn, null);
  assert.equal(invalidDate.occurredDatePrecision, 'unknown');
});

test('withdrawn / unreviewed / non-public rows are rejected if passed to the adapter', () => {
  const withdrawn = { ...baseRow, event_id: '77777777-7777-4777-8777-777777777777', withdrawn_at: '2026-12-04T00:00:00+00:00' };
  assert.equal(sanitizePublicMarketRow(withdrawn), null);
  assert.equal(
    sanitizePublicMarketRow({
      ...baseRow,
      event_id: '88888888-8888-4888-8888-888888888888',
      license_withdrawn_at: '2026-12-04T00:00:00+00:00'
    }),
    null
  );
  assert.equal(sanitizePublicMarketRow({ ...internalRow }), null);
  assert.equal(sanitizePublicMarketRow({ ...baseRow, source_license_status: 'withdrawn' }), null);
  assert.equal(sanitizePublicMarketRow({ ...baseRow, is_public_visible: false }), null);
});

test('required fields and source URLs are validated/sanitized', () => {
  assert.equal(sanitizePublicMarketRow({ ...baseRow, event_id: '' }), null);
  assert.equal(sanitizePublicMarketRow({ ...baseRow, region: '   ' }), null);
  assert.equal(sanitizePublicMarketRow({ ...baseRow, source_name: '' }), null);
  assert.equal(sanitizePublicMarketRow({ ...baseRow, public_summary: '' }), null);
  assert.equal(sanitizePublicMarketRow(null), null);
  assert.equal(sanitizePublicMarketRow('not a row'), null);

  assert.equal(sanitizePublicMarketRow({ ...baseRow, source_url: 'javascript:alert(1)' }).sourceUrl, null);
  assert.equal(sanitizePublicMarketRow({ ...baseRow, source_url: 'ftp://example.invalid/a' }).sourceUrl, null);
  assert.equal(sanitizePublicMarketRow({ ...baseRow, source_url: 'https://user:pass@example.invalid/a' }).sourceUrl, null);
  assert.equal(sanitizePublicMarketRow({ ...baseRow, source_url: 'not a url' }).sourceUrl, null);
  assert.equal(
    sanitizePublicMarketRow({ ...baseRow, source_url: 'http://example.invalid/a' }).sourceUrl,
    'http://example.invalid/a'
  );

  const topics = sanitizePublicMarketRow({ ...baseRow, related_topic_ids: [' a ', '', 42, 'b', 'a'] });
  assert.deepEqual(topics.relatedTopicIds, ['a', 'b']);
  assert.deepEqual(sanitizePublicMarketRow({ ...baseRow, related_topic_ids: 'not-array' }).relatedTopicIds, []);
});

test('split separates located, unlocated and undated records into exclusive buckets', () => {
  const locatedRaw = { ...baseRow };
  const unlocatedRaw = {
    ...baseRow,
    event_id: '99999999-9999-4999-8999-999999999999',
    lat: null,
    lon: null,
    geometry: null,
    geometry_precision: 'region'
  };
  const undatedRaw = {
    ...baseRow,
    event_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    occurred_on: null,
    occurred_date_precision: 'unknown'
  };
  const withdrawnRaw = {
    ...baseRow,
    event_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    withdrawn_at: '2026-12-04T00:00:00+00:00'
  };
  const deduped = sanitizePublicMarketRows([locatedRaw, locatedRaw, unlocatedRaw, undatedRaw, internalRow, withdrawnRaw]);
  assert.equal(deduped.length, 3);
  const split = splitPublicMarketEvents(deduped);
  assert.deepEqual(split.located.map((e) => e.eventId), [baseRow.event_id]);
  assert.deepEqual(split.unlocated.map((e) => e.eventId), [unlocatedRaw.event_id]);
  assert.deepEqual(split.undated.map((e) => e.eventId), [undatedRaw.event_id]);

  // An undated record that happens to have coordinates is still listed in the
  // undated bucket, not the located bucket.
  const undatedLocated = sanitizePublicMarketRow({
    ...baseRow,
    event_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    occurred_on: null,
    occurred_date_precision: 'unknown'
  });
  assert.equal(undatedLocated.classification, 'undated');
  const split2 = splitPublicMarketEvents([undatedLocated]);
  assert.equal(split2.located.length, 0);
  assert.equal(split2.undated.length, 1);
});

test('whitelist select columns contain no internal/base-table fields', () => {
  assert.equal(PUBLIC_MARKET_EVENT_COLUMNS, PUBLIC_MARKET_DETAIL_COLUMNS);
  const selected = PUBLIC_MARKET_EVENT_COLUMNS.split(',').map((column) => column.trim());
  for (const column of [
    'internal_notes',
    'owner_user_id',
    'assignee_user_id',
    'local_path',
    'license_note',
    'source_key',
    'source_event_ref',
    'withdrawal_reason',
    'visibility',
    'review_status',
    'license_status',
    'withdrawn_at',
    'reviewed_by',
    'withdrawn_by'
  ]) {
    assert.equal(selected.includes(column), false, `internal column in select: ${column}`);
  }
  for (const column of ['event_id', 'occurred_on', 'occurred_date_precision', 'geometry_precision', 'source_name', 'source_url', 'public_summary', 'related_topic_ids', 'updated_at']) {
    assert.ok(selected.includes(column), `missing public column: ${column}`);
  }
});

function makeFetchRecorder(responseBody, status = 200, contentType = 'application/json') {
  const calls = [];
  const fetcher = async (url, init) => {
    calls.push({ url, init });
    const body = typeof responseBody === 'string' ? responseBody : JSON.stringify(responseBody);
    return new Response(body, { status, headers: { 'content-type': contentType } });
  };
  return { calls, fetcher };
}

test('REST fetcher lists and reads detail rows with publishable key, optional token and no-store', async () => {
  const { calls, fetcher } = makeFetchRecorder([
    baseRow,
    { ...baseRow, event_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', withdrawn_at: '2026-12-04T00:00:00+00:00' }
  ]);
  const client = createPublicMarketFetcher({
    url: 'https://project-ref.supabase.co',
    publishableKey: 'sb_publishable_test_key',
    accessToken: 'qa-access-token',
    fetcher
  });
  const events = await client.listEvents({ limit: 10, offset: 5, region: '北海', countryCode: 'nl' });
  assert.equal(events.length, 1, 'withdrawn row must not be returned');
  assert.equal(events[0].eventId, baseRow.event_id);
  assert.equal(calls.length, 1);
  const url = new URL(calls[0].url);
  assert.equal(url.origin, 'https://project-ref.supabase.co');
  assert.equal(url.pathname, `/rest/v1/${PUBLIC_MARKET_EVENTS_VIEW}`);
  assert.equal(url.searchParams.get('select'), PUBLIC_MARKET_EVENT_COLUMNS);
  assert.equal(url.searchParams.get('limit'), '10');
  assert.equal(url.searchParams.get('offset'), '5');
  assert.equal(url.searchParams.get('region'), 'eq.北海');
  assert.equal(url.searchParams.get('country_code'), 'eq.NL');
  assert.match(url.searchParams.get('order') ?? '', /^occurred_on\.desc/);
  const init = calls[0].init;
  assert.equal(init.method, 'GET');
  assert.equal(init.cache, 'no-store');
  assert.equal(init.credentials, 'omit');
  assert.equal(init.redirect, 'error');
  assert.ok(init.signal, 'request must carry an abort timeout signal');
  assert.equal(init.headers.apikey, 'sb_publishable_test_key');
  assert.equal(init.headers.Authorization, 'Bearer qa-access-token');
  assert.equal(init.headers.Accept, 'application/json');

  const detailRecorder = makeFetchRecorder([baseRow]);
  const detailClient = createPublicMarketFetcher({
    url: 'https://project-ref.supabase.co',
    publishableKey: 'sb_publishable_test_key',
    fetcher: detailRecorder.fetcher
  });
  const detail = await detailClient.getEvent(baseRow.event_id);
  assert.equal(detail.eventId, baseRow.event_id);
  const detailUrl = new URL(detailRecorder.calls[0].url);
  assert.equal(detailUrl.pathname, `/rest/v1/${PUBLIC_MARKET_DETAIL_VIEW}`);
  assert.equal(detailUrl.searchParams.get('event_id'), `eq.${baseRow.event_id}`);
  assert.equal(detailUrl.searchParams.get('limit'), '1');
  assert.equal(detailRecorder.calls[0].init.headers.Authorization, undefined, 'token is optional');
  assert.equal(detailRecorder.calls[0].init.cache, 'no-store');

  const emptyClient = createPublicMarketFetcher({
    url: 'https://project-ref.supabase.co',
    publishableKey: 'sb_publishable_test_key',
    fetcher: makeFetchRecorder([]).fetcher
  });
  assert.equal(await emptyClient.getEvent(baseRow.event_id), null);
  assert.equal(await emptyClient.getEvent('   '), null);
});

test('REST fetcher rejects non-publishable keys, insecure origins and bad responses', async () => {
  const { fetcher } = makeFetchRecorder([]);
  const base = { url: 'https://project-ref.supabase.co', fetcher };
  assert.throws(
    () => createPublicMarketFetcher({ ...base, publishableKey: 'sb_secret_xxx' }),
    /publishable key/
  );
  assert.throws(
    () => createPublicMarketFetcher({ ...base, publishableKey: 'eyJhbGciOiJIUzI1NiJ9.service_role' }),
    /publishable key/
  );
  assert.throws(
    () => createPublicMarketFetcher({ ...base, publishableKey: '' }),
    /publishable key/
  );
  assert.throws(
    () => createPublicMarketFetcher({ url: 'http://example.invalid', publishableKey: 'sb_publishable_test_key', fetcher }),
    /HTTPS/
  );
  assert.throws(
    () => createPublicMarketFetcher({ url: 'https://project-ref.supabase.co/?x=1', publishableKey: 'sb_publishable_test_key', fetcher }),
    /credentials|query|fragment/
  );
  assert.throws(
    () => createPublicMarketFetcher({ url: 'https://user:pass@project-ref.supabase.co', publishableKey: 'sb_publishable_test_key', fetcher }),
    /credentials|query|fragment/
  );
  assert.throws(
    () =>
      createPublicMarketFetcher({
        url: 'https://project-ref.supabase.co',
        publishableKey: 'sb_publishable_test_key',
        accessToken: 'bad token\n',
        fetcher
      }),
    /access token/
  );

  const loopback = createPublicMarketFetcher({
    url: 'http://127.0.0.1:54321',
    publishableKey: 'sb_publishable_test_key',
    fetcher: makeFetchRecorder([]).fetcher
  });
  assert.deepEqual(await loopback.listEvents(), []);

  const failing = createPublicMarketFetcher({
    url: 'https://project-ref.supabase.co',
    publishableKey: 'sb_publishable_test_key',
    fetcher: makeFetchRecorder([], 503).fetcher
  });
  await assert.rejects(() => failing.listEvents(), /Public market data unavailable/);

  const malformed = createPublicMarketFetcher({
    url: 'https://project-ref.supabase.co',
    publishableKey: 'sb_publishable_test_key',
    fetcher: makeFetchRecorder({ error: 'not-an-array' }).fetcher
  });
  await assert.rejects(() => malformed.listEvents(), /Unexpected public market response/);
});
