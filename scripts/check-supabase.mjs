import assert from 'node:assert/strict';
import defaults from '../src/lib/supabasePublicConfig.json' with { type: 'json' };

// Read-only live probes. Never creates EOIs, users, memberships or sample data.
const baseUrl = process.env.PUBLIC_SUPABASE_URL || defaults.url;
const key = process.env.PUBLIC_SUPABASE_PUBLISHABLE_KEY || defaults.publishableKey;
const mapUrl = process.env.PUBLIC_OM_SUPABASE_URL || baseUrl;
const mapKey = process.env.PUBLIC_OM_SUPABASE_PUBLISHABLE_KEY || key;
for (const [url, apiKey] of [[baseUrl, key], [mapUrl, mapKey]]) {
  const parsed = new URL(url);
  assert(parsed.protocol === 'https:' && !parsed.username && !parsed.password && !parsed.search && !parsed.hash,
    'Use an HTTPS Supabase project URL without credentials.');
  assert(apiKey.startsWith('sb_publishable_'), 'Only browser-safe publishable keys are accepted.');
}

async function probe(path, { map = false, method = 'GET', body, origin } = {}) {
  const response = await fetch(new URL(path, map ? mapUrl : baseUrl), {
    method,
    headers: {
      apikey: map ? mapKey : key,
      'Content-Type': 'application/json',
      ...(origin ? { Origin: origin } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15000)
  });
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : null };
}

const checks = [];
checks.push(['Auth email login', async () => {
  const result = await probe('/auth/v1/settings');
  assert.equal(result.status, 200);
  assert.equal(result.body.external.email, true);
}]);

for (const [table, columns] of [
  ['om_map_index', 'public_ref,is_sample,display_status'],
  ['om_countries', 'country_code,iso_numeric,centroid_lat,centroid_lon'],
  ['om_opportunities', 'public_ref,summary,is_sample,review_status'],
  ['om_organizations', 'org_id,name'],
  ['om_organization_presence', 'presence_id,org_id,country_code'],
  ['om_sources', 'source_id,name'],
  ['om_market_intel', 'intel_id,body_md,review_status'],
  ['om_opportunity_organizations', 'opportunity_id,org_id,role'],
  ['om_layers', 'layer_id,title_zh,geometry_type,review_status'],
  ['om_map_features', 'feature_id,layer_id,review_status,is_sample']
]) {
  checks.push([`Public read: ${table}`, async () => {
    const filter = table === 'om_map_index' ? '&is_sample=eq.false' : '';
    const result = await probe(`/rest/v1/${table}?select=${columns}&limit=1${filter}`, { map: true });
    assert.equal(result.status, 200, `HTTP ${result.status}: ${result.body?.code || 'unexpected response'}`);
    assert(Array.isArray(result.body));
    if (table === 'om_map_index') assert(result.body.every(row => row.is_sample === false));
  }]);
}

for (const table of ['oceanhub_eoi_requests', 'oceanhub_supplier_responses', 'oceanhub_capability_assertions']) {
  checks.push([`Private table denies anonymous read: ${table}`, async () => {
    const result = await probe(`/rest/v1/${table}?select=id&limit=1`);
    assert([401, 403].includes(result.status), `Expected permission denied, got HTTP ${result.status}`);
    assert.equal(result.body.code, '42501');
  }]);
}
checks.push(['Intake validates payload without inserting data', async () => {
  const result = await probe('/functions/v1/oceanhub-intake', {
    method: 'POST', body: { action: 'create_request' }, origin: 'https://liuh886.github.io'
  });
  assert.equal(result.status, 400);
  assert.equal(result.body.error, 'EOI request context or capability requirements are invalid.');
  assert.equal(result.headers.get('access-control-allow-origin'), 'https://liuh886.github.io');
}]);
checks.push(['Review denies unauthenticated callers', async () => {
  const result = await probe('/functions/v1/oceanhub-review', { method: 'POST', body: { action: 'queue' } });
  assert.equal(result.status, 401);
  assert.equal(result.body.error, 'Active OceanHub reviewer authentication required.');
}]);
checks.push(['Intake rejects unapproved origins', async () => {
  const result = await probe('/functions/v1/oceanhub-intake', {
    method: 'POST', body: { action: 'create_request' }, origin: 'https://example.invalid'
  });
  assert.equal(result.status, 403);
  assert.equal(result.body.error, 'Origin not allowed.');
}]);
checks.push(['Private document metadata denies anonymous read', async () => {
  const result = await probe('/rest/v1/om_documents?select=document_id&limit=1');
  assert([401, 403].includes(result.status));
  assert.equal(result.body.code, '42501');
}]);
checks.push(['Data workspace denies unauthenticated callers', async () => {
  const result = await probe('/functions/v1/oceanhub-data', { method: 'POST', body: { action: 'whoami' } });
  assert.equal(result.status, 401);
}]);

const results = await Promise.allSettled(checks.map(async ([name, check]) => {
  await check();
  return name;
}));
let failures = 0;
results.forEach((result, index) => {
  if (result.status === 'fulfilled') console.log(`PASS ${result.value}`);
  else {
    failures++;
    console.error(`FAIL ${checks[index][0]}: ${result.reason.message}`);
  }
});
console.log(`${checks.length - failures}/${checks.length} Supabase checks passed.`);
if (failures) process.exitCode = 1;
