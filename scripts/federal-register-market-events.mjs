#!/usr/bin/env node
/**
 * Federal Register public-market draft collector.
 *
 * Fetches official U.S. Federal Register metadata for BOEM and NOAA/NMFS
 * offshore / marine geophysical survey documents and turns NEW documents into
 * review drafts shaped for `public.om_write_market_event`.
 *
 * Security / publication boundary:
 *   - Uses only the public `api.federalregister.gov` JSON API (no secrets).
 *   - Never writes to Supabase and never publishes anything. Output is a
 *     private draft queue for editorial review, license approval and the
 *     service-role workflow RPCs.
 *   - Does not invent coordinates, dates or locations; unclassified fields are
 *     left explicitly for editorial review.
 *   - Deduplicates by official document number using an optional seen file.
 *
 * CLI:
 *   node scripts/federal-register-market-events.mjs \
 *     --out .private/market/federal_register_drafts.json \
 *     --seen-file .private/market/federal_register_seen.json \
 *     [--since YYYY-MM-DD] [--as-of YYYY-MM-DD] [--max 50]
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const API_URL = 'https://www.federalregister.gov/api/v1/documents.json';
export const LICENSE_NOTE =
  'U.S. Federal Government work — public domain (17 U.S.C. §105); official Federal Register document; draft metadata collected via api.federalregister.gov; editorial review and license approval are still required before publication.';

const FIELDS = [
  'title',
  'publication_date',
  'html_url',
  'document_number',
  'abstract',
  'type',
  'agencies',
  'citation',
  'dates',
  'raw_text_url'
];

export const SOURCE_QUERIES = [
  {
    key: 'boem',
    params: { 'conditions[agencies][]': 'ocean-energy-management-bureau' },
    match: (doc) => {
      const text = `${doc.title ?? ''} ${doc.abstract ?? ''}`.toLowerCase();
      if (/information collection|paperwork reduction/.test(text)) return false;
      return /lease sale|notice of sale|geophysical|geotechnical|survey|offshore wind|renewable energy|oil and gas|mineral|outer continental shelf|geohazard|environmental impact/.test(text);
    }
  },
  {
    key: 'nmfs_geophysical',
    params: { 'conditions[agencies][]': 'national-oceanic-and-atmospheric-administration', 'conditions[term]': 'marine geophysical survey' },
    match: (doc) => {
      const text = `${doc.title ?? ''} ${doc.abstract ?? ''}`.toLowerCase();
      return /geophysical survey/.test(text) && /marine mammal|incidental/.test(text);
    }
  }
];

export function isoDate(date) {
  return date.toISOString().slice(0, 10);
}

export function defaultSince(asOf = new Date()) {
  return isoDate(new Date(asOf.getTime() - 120 * 24 * 60 * 60 * 1000));
}

export function sourceNameFor(doc) {
  const names = (doc.agencies ?? []).map((agency) => agency?.name).filter(Boolean);
  if (names.includes('Ocean Energy Management Bureau')) {
    return 'Federal Register — Bureau of Ocean Energy Management (BOEM)';
  }
  if (names.includes('National Oceanic and Atmospheric Administration')) {
    return 'Federal Register — National Marine Fisheries Service (NMFS)';
  }
  return `Federal Register — ${names[0] ?? 'U.S. Government'}`;
}

function cleanText(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

/**
 * Shape one Federal Register document as a pending editorial draft compatible
 * with the market event write payload. Deliberately leaves region/country/
 * topic/date refinements for the editor instead of guessing.
 */
export function normalizeDocument(doc, asOf = new Date()) {
  const ref = cleanText(doc?.document_number, 80);
  const title = cleanText(doc?.title, 500);
  const url = typeof doc?.html_url === 'string' ? doc.html_url.trim() : '';
  const published = cleanText(doc?.publication_date, 10);
  if (!ref || !title || !published || !/^https?:\/\//.test(url)) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(published)) return null;
  const agencyNames = (doc.agencies ?? []).map((agency) => agency?.raw_name || agency?.name).filter(Boolean).join('; ');
  const citation = cleanText(doc.citation, 80);
  const docType = cleanText(doc.type, 80);
  const dates = cleanText(doc.dates, 500);
  const notes = [
    `Federal Register document ${ref}${citation ? ` (${citation})` : ''}${docType ? `; type: ${docType}` : ''}${agencyNames ? `; agency: ${agencyNames}` : ''}.`,
    dates ? `Official dates note: ${dates}` : '',
    'Collected as an internal draft only; classify region/country/date precision, write the Chinese summary, set related topics, then approve license and publish through service-role RPCs.'
  ].filter(Boolean).join(' ');
  return {
    source_key: 'federal_register',
    source_event_ref: ref,
    source_name: sourceNameFor(doc),
    source_url: url,
    occurred_on: published,
    occurred_date_precision: 'day',
    published_on: published,
    verified_on: isoDate(asOf),
    region: '待编辑复核',
    country_code: null,
    geometry_precision: 'unknown',
    public_summary: `【待编辑摘要】${title}`.slice(0, 2000),
    internal_notes: notes.slice(0, 2000),
    related_topic_ids: [],
    license_note: LICENSE_NOTE
  };
}

export function filterDocuments(docs, query) {
  return (Array.isArray(docs) ? docs : []).filter((doc) => {
    if (!doc || typeof doc !== 'object') return false;
    if (doc.publication_date && query.since && doc.publication_date < query.since) return false;
    return query.match(doc);
  });
}

export function loadSeen(raw) {
  if (!raw) return new Set();
  let parsed;
  try { parsed = JSON.parse(raw); } catch { return new Set(); }
  const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.seen) ? parsed.seen : [];
  return new Set(list.filter((item) => typeof item === 'string' && item.trim()).map((item) => item.trim()));
}

export async function fetchDocuments(params, fetchImpl = fetch) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) search.set(key, value);
  search.set('order', 'newest');
  search.set('per_page', '100');
  for (const field of FIELDS) search.append('fields[]', field);
  const response = await fetchImpl(`${API_URL}?${search.toString()}`, {
    headers: { Accept: 'application/json', 'User-Agent': 'OceanHub-FederalRegister-Collector/1.0' },
    signal: AbortSignal.timeout(30000)
  });
  if (!response.ok) throw new Error(`Federal Register API error ${response.status}`);
  const body = await response.json();
  if (!body || !Array.isArray(body.results)) throw new Error('Federal Register API returned an unexpected payload');
  return body.results;
}

export async function collectDrafts({ since, asOf = new Date(), seen = new Set(), max = 50, fetchImpl = fetch, queries = SOURCE_QUERIES } = {}) {
  const sinceDate = since || defaultSince(asOf);
  const seenSet = new Set(seen);
  const drafts = [];
  const errors = [];
  let observed = 0;
  for (const query of queries) {
    try {
      const params = { ...query.params, 'conditions[publication_date][gte]': sinceDate };
      const docs = await fetchDocuments(params, fetchImpl);
      observed += docs.length;
      for (const doc of filterDocuments(docs, { since: sinceDate, match: query.match })) {
        const ref = cleanText(doc?.document_number, 80);
        if (!ref || seenSet.has(ref)) continue;
        const draft = normalizeDocument(doc, asOf);
        if (!draft) continue;
        seenSet.add(ref);
        drafts.push(draft);
      }
    } catch (error) {
      errors.push(`${query.key}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  drafts.sort((a, b) => b.published_on.localeCompare(a.published_on) || b.source_event_ref.localeCompare(a.source_event_ref));
  const limited = drafts.slice(0, Math.max(0, max));
  // Only mark documents actually emitted as seen; truncated items stay eligible next run.
  const emittedSeen = new Set(seen);
  for (const draft of limited) emittedSeen.add(draft.source_event_ref);
  return {
    schema_version: 1,
    generated_at: new Date().toISOString(),
    source: API_URL,
    since: sinceDate,
    observed,
    draft_count: limited.length,
    drafts: limited,
    seen: [...emittedSeen].sort(),
    errors
  };
}

export function parseArgs(argv) {
  const options = { out: '', seenFile: '', since: '', asOf: new Date(), max: 50, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--out') options.out = argv[++index] ?? '';
    else if (arg === '--seen-file') options.seenFile = argv[++index] ?? '';
    else if (arg === '--since') options.since = argv[++index] ?? '';
    else if (arg === '--as-of') options.asOf = new Date(`${argv[++index]}T00:00:00Z`);
    else if (arg === '--max') options.max = Math.max(0, Number(argv[++index]) || 0);
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (options.since && !/^\d{4}-\d{2}-\d{2}$/.test(options.since)) throw new Error('--since must be YYYY-MM-DD');
  if (Number.isNaN(options.asOf.getTime())) throw new Error('--as-of must be YYYY-MM-DD');
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log('Usage: node scripts/federal-register-market-events.mjs --out <file> [--seen-file <file>] [--since YYYY-MM-DD] [--as-of YYYY-MM-DD] [--max 50]');
    return;
  }
  if (!options.out) throw new Error('--out is required');
  let seenRaw = '';
  if (options.seenFile) {
    try { seenRaw = await readFile(options.seenFile, 'utf8'); } catch { seenRaw = ''; }
  }
  const result = await collectDrafts({
    since: options.since,
    asOf: options.asOf,
    seen: loadSeen(seenRaw),
    max: options.max
  });
  await mkdir(path.dirname(path.resolve(options.out)), { recursive: true });
  await writeFile(options.out, JSON.stringify(result, null, 2) + '\n', 'utf8');
  if (options.seenFile) {
    await mkdir(path.dirname(path.resolve(options.seenFile)), { recursive: true });
    await writeFile(options.seenFile, JSON.stringify({ version: 1, seen: result.seen }, null, 2) + '\n', 'utf8');
  }
  console.log(`Federal Register drafts: observed=${result.observed} new=${result.draft_count} seen=${result.seen.length} errors=${result.errors.length}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Federal Register collector failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
