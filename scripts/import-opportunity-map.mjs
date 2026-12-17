#!/usr/bin/env node
/**
 * Opportunity Map import validator and payload emitter.
 *
 * Reads a normalized JSON bundle shaped like `MapDataset`
 * (src/lib/opportunity-map/types.ts), validates it against the deployed
 * Supabase schema (supabase/migrations/20261204170552_opportunity_map.sql),
 * computes `title_norm` / `dedupe_key`, and prints a dry-run report.
 *
 * It can also emit a normalized JSON bundle or an idempotent SQL upsert file.
 * It never connects to Supabase, never performs network I/O, and never reads
 * or logs a service-role/secret key. The SQL file is meant to be executed by
 * an operator through the Supabase SQL editor or the Supabase CLI.
 *
 * Input format is documented in docs/prd/opportunity-map-import-format.md.
 */

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// ---------------------------------------------------------------------------
// Enums copied from the deployed migration. Keep these in sync with
// supabase/migrations/20261204170552_opportunity_map.sql.
// ---------------------------------------------------------------------------

const ENUMS = {
  visibility: ['public', 'internal', 'partner'],
  marketStage: ['core', 'active', 'emerging', 'watch', 'none'],
  orgType: [
    'client',
    'competitor',
    'partner',
    'regulator',
    'operator',
    'epc',
    'government',
    'other'
  ],
  presenceStrength: ['dominant', 'active', 'emerging', 'watch'],
  recordType: ['tender', 'pre_tender', 'lead', 'framework', 'award'],
  lifecycle: [
    'watch',
    'identified',
    'tender',
    'bidding',
    'submitted',
    'awarded',
    'closed',
    'cancelled'
  ],
  businessCategory: [
    'seismic',
    'geotech_site',
    'pipeline_cable',
    'wind',
    'ccus',
    'positioning_rental',
    'usv',
    'offshore_eng',
    'other'
  ],
  locationConfidence: ['exact', 'approx', 'country'],
  sizeTier: ['S', 'M', 'L', 'XL'],
  sizeSource: ['published', 'estimated', 'unknown'],
  reviewStatus: ['auto', 'pending_review', 'reviewed', 'rejected'],
  sourceType: ['internal', 'portal', 'email', 'partner', 'public_report', 'news', 'database'],
  reliability: ['high', 'medium', 'low'],
  intelType: [
    'market_stage',
    'regulation',
    'local_content',
    'entry_barrier',
    'pipeline',
    'competitor_presence',
    'key_client',
    'pricing',
    'demand_driver',
    'risk',
    'note'
  ]
};

const ENUM_SETS = Object.fromEntries(
  Object.entries(ENUMS).map(([key, values]) => [key, new Set(values)])
);

const PUBLIC_REF_RE = /^OH-OPP-\d{4}-\d{4}$/;
const COUNTRY_CODE_RE = /^[A-Z]{2}$/;
const ISO_NUMERIC_RE = /^\d{3}$/;
const CURRENCY_RE = /^[A-Z]{3}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TABLES = ['countries', 'sources', 'organizations', 'opportunities', 'presence', 'intel'];

const USAGE = `Opportunity Map import validator / payload emitter

Usage:
  node scripts/import-opportunity-map.mjs --input <bundle.json> [options]

Options:
  -i, --input <file>   Normalized MapDataset JSON bundle (required)
      --mode <mode>    seed (default) or production
      --dry-run        Validate and report only (default and only database mode)
      --emit <format>  Emit a payload: json | sql
  -o, --out <file>     Write the emitted payload to a file
  -h, --help           Show this help

Behavior:
  * The default run validates the bundle, prints counts/warnings/errors and
    exits non-zero when any error is found.
  * With --emit and --out, the payload is written to the file. Without --out,
    the payload is printed to stdout and the report is printed to stderr.
  * The tool never writes to Supabase. Execute the emitted SQL with the
    Supabase SQL editor/CLI (or a future Edge Function).
  * The tool reads no environment variables and no service-role key.

Dedupe key convention (implemented here and documented):
  with sourceRef:
    sha256(sourceId + ':' + sourceRef)
  without sourceRef:
    sha256(clientOrgId + ':' + titleNorm + ':' + deadlineDateOrNoDeadline)
  where missing sourceId/clientOrgId use the literal string 'null', a missing
  deadline uses 'no-deadline', and the deadline date is the calendar date as
  written in an ISO timestamp (first ten characters, e.g. 2026-12-16).
`;

// ---------------------------------------------------------------------------
// Tiny validation helpers.
// ---------------------------------------------------------------------------

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function describe(value) {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') return String(value);
  try {
    const json = JSON.stringify(value);
    return json.length > 120 ? `${json.slice(0, 117)}...` : json;
  } catch {
    return String(value);
  }
}

function issue(table, index, ref, message, field = null) {
  return { table, index: index ?? null, ref: ref ?? null, field, message };
}

function formatIssue(item) {
  const location = item.index == null ? item.table : `${item.table}[${item.index}]`;
  const ref = item.ref ? ` ${item.ref}` : '';
  const field = item.field ? ` (${item.field})` : '';
  return `${location}${ref}${field}: ${item.message}`;
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

function isValidDateString(value) {
  if (typeof value !== 'string' || value.trim() === '') return false;
  if (!ISO_DATE_RE.test(value.trim())) return false;
  return !Number.isNaN(Date.parse(value));
}

function isNullableString(value) {
  return value === null || value === undefined || typeof value === 'string';
}

function requireEnum(ctx, table, index, ref, field, value, enumKey) {
  if (!ENUM_SETS[enumKey].has(value)) {
    ctx.errors.push(
      issue(
        table,
        index,
        ref,
        `${field} must be one of ${ENUMS[enumKey].join(', ')}; received ${describe(value)}.`,
        field
      )
    );
  }
}

function requireString(ctx, table, index, ref, field, value, { allowEmpty = false } = {}) {
  if (typeof value !== 'string' || (!allowEmpty && value.trim() === '')) {
    ctx.errors.push(
      issue(
        table,
        index,
        ref,
        `${field} is required and must be a non-empty string; received ${describe(value)}.`,
        field
      )
    );
  }
}

function optionalString(ctx, table, index, ref, field, value) {
  if (!isNullableString(value)) {
    ctx.errors.push(
      issue(table, index, ref, `${field} must be a string or null; received ${describe(value)}.`, field)
    );
  }
}

function requireBoolean(ctx, table, index, ref, field, value) {
  if (typeof value !== 'boolean') {
    ctx.errors.push(
      issue(table, index, ref, `${field} is required and must be a boolean; received ${describe(value)}.`, field)
    );
  }
}

function requireFiniteNumber(ctx, table, index, ref, field, value, { min, max } = {}) {
  if (!isFiniteNumber(value)) {
    ctx.errors.push(
      issue(table, index, ref, `${field} must be a finite number; received ${describe(value)}.`, field)
    );
    return;
  }
  if (min !== undefined && value < min) {
    ctx.errors.push(issue(table, index, ref, `${field} must be >= ${min}; received ${value}.`, field));
  }
  if (max !== undefined && value > max) {
    ctx.errors.push(issue(table, index, ref, `${field} must be <= ${max}; received ${value}.`, field));
  }
}

function optionalConfidence(ctx, table, index, ref, field, value) {
  if (value === null || value === undefined) return;
  if (!isFiniteNumber(value) || value < 0 || value > 1) {
    ctx.errors.push(
      issue(table, index, ref, `${field} must be a number between 0 and 1; received ${describe(value)}.`, field)
    );
  }
}

function optionalDate(ctx, table, index, ref, field, value, { warning = false } = {}) {
  if (value === null || value === undefined) return;
  if (!isValidDateString(value)) {
    const item = issue(
      table,
      index,
      ref,
      `${field} must be an ISO date/timestamp string; received ${describe(value)}.`,
      field
    );
    if (warning) ctx.warnings.push(item);
    else ctx.errors.push(item);
  }
}

function optionalUuid(ctx, table, index, ref, field, value) {
  if (value === null || value === undefined) return;
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    ctx.errors.push(
      issue(table, index, ref, `${field} must be a UUID string or null; received ${describe(value)}.`, field)
    );
  }
}

function modeRequiresPublic(ctx, table, index, ref, visibility) {
  if (ctx.mode === 'seed' && visibility !== 'public') {
    ctx.errors.push(
      issue(
        table,
        index,
        ref,
        `seed mode requires visibility "public"; received ${describe(visibility)}. Use --mode production for internal/partner rows.`,
        'visibility'
      )
    );
  }
}

function recordDuplicate(ctx, table, key, value, rows) {
  ctx.duplicateCandidates.push({ table, key, value, rows });
}

// ---------------------------------------------------------------------------
// Derived fields.
// ---------------------------------------------------------------------------

/** Trim, collapse internal whitespace, case-fold; CJK characters are preserved. */
export function computeTitleNorm(title) {
  if (typeof title !== 'string') return null;
  return title.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Calendar date used by the dedupe key, with the documented fixed fallbacks. */
export function deadlineDatePart(deadlineAt) {
  if (deadlineAt === null || deadlineAt === undefined || deadlineAt === '') return 'no-deadline';
  if (typeof deadlineAt === 'string') {
    const match = deadlineAt.match(/^(\d{4}-\d{2}-\d{2})/);
    if (match) return match[1];
  }
  const parsed = new Date(deadlineAt);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
  return 'no-deadline';
}

export function sha256Hex(value) {
  return createHash('sha256').update(String(value), 'utf8').digest('hex');
}

/**
 * daa5e6a2b3f2... -> deterministic UUID (v5-like) for non-UUID logical ids.
 * UUIDs from the bundle are preserved so production bundles can reference
 * existing rows.
 */
export function stableUuid(kind, logicalId) {
  if (typeof logicalId === 'string' && UUID_RE.test(logicalId)) return logicalId.toLowerCase();
  const hex = sha256Hex(`${kind}:${logicalId}`).slice(0, 32);
  const bytes = Buffer.from(hex, 'hex');
  bytes[6] = (bytes[6] & 0x0f) | 0x50; // version 5
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
  const out = bytes.toString('hex');
  return `${out.slice(0, 8)}-${out.slice(8, 12)}-${out.slice(12, 16)}-${out.slice(16, 20)}-${out.slice(20, 32)}`;
}

export function computeDedupeKey(opportunity, titleNorm) {
  const sourceId = opportunity?.sourceId === null || opportunity?.sourceId === undefined
    ? 'null'
    : String(opportunity.sourceId);
  const sourceRef = opportunity?.sourceRef;
  if (typeof sourceRef === 'string' && sourceRef.trim() !== '') {
    return sha256Hex(`${sourceId}:${sourceRef}`);
  }
  const clientOrgId = opportunity?.clientOrgId === null || opportunity?.clientOrgId === undefined
    ? 'null'
    : String(opportunity.clientOrgId);
  return sha256Hex(`${clientOrgId}:${titleNorm ?? ''}:${deadlineDatePart(opportunity?.deadlineAt)}`);
}

// ---------------------------------------------------------------------------
// Entity validators.
// ---------------------------------------------------------------------------

function validateCountries(ctx, input) {
  const byCode = new Map();
  const byIso = new Map();

  input.forEach((country, index) => {
    const ref = isPlainObject(country) && typeof country.countryCode === 'string'
      ? country.countryCode
      : null;

    if (!isPlainObject(country)) {
      ctx.errors.push(issue('countries', index, ref, 'Country row must be an object.'));
      return;
    }

    const codeOk = typeof country.countryCode === 'string' && COUNTRY_CODE_RE.test(country.countryCode);
    if (!codeOk) {
      ctx.errors.push(
        issue(
          'countries',
          index,
          ref,
          `countryCode must be an ISO 3166-1 alpha-2 uppercase code; received ${describe(country.countryCode)}.`,
          'countryCode'
        )
      );
    }

    const isoOk = typeof country.isoNumeric === 'string' && ISO_NUMERIC_RE.test(country.isoNumeric);
    if (!isoOk) {
      ctx.errors.push(
        issue(
          'countries',
          index,
          ref,
          `isoNumeric must be a zero-padded 3-digit string (e.g. "156"); received ${describe(country.isoNumeric)}.`,
          'isoNumeric'
        )
      );
    }

    if (codeOk) {
      if (byCode.has(country.countryCode)) {
        const first = byCode.get(country.countryCode).index;
        recordDuplicate(ctx, 'om_countries', 'country_code', country.countryCode, [first, index]);
        ctx.errors.push(
          issue(
            'countries',
            index,
            ref,
            `duplicate countryCode ${country.countryCode}; first seen at countries[${first}].`,
            'countryCode'
          )
        );
      } else {
        byCode.set(country.countryCode, { row: country, index });
      }
    }

    if (isoOk) {
      if (byIso.has(country.isoNumeric)) {
        const first = byIso.get(country.isoNumeric).index;
        recordDuplicate(ctx, 'om_countries', 'iso_numeric', country.isoNumeric, [first, index]);
        ctx.errors.push(
          issue(
            'countries',
            index,
            ref,
            `duplicate isoNumeric ${country.isoNumeric}; first seen at countries[${first}].`,
            'isoNumeric'
          )
        );
      } else {
        byIso.set(country.isoNumeric, { row: country, index });
      }
    }

    requireEnum(ctx, 'countries', index, ref, 'marketStage', country.marketStage, 'marketStage');
    requireEnum(ctx, 'countries', index, ref, 'visibility', country.visibility, 'visibility');
    modeRequiresPublic(ctx, 'countries', index, ref, country.visibility);
    requireString(ctx, 'countries', index, ref, 'nameZh', country.nameZh);
    requireString(ctx, 'countries', index, ref, 'nameEn', country.nameEn);
    requireString(ctx, 'countries', index, ref, 'region', country.region);
    requireString(ctx, 'countries', index, ref, 'summaryZh', country.summaryZh);
    optionalString(ctx, 'countries', index, ref, 'subregion', country.subregion);
    optionalString(ctx, 'countries', index, ref, 'summaryEn', country.summaryEn);

    requireFiniteNumber(ctx, 'countries', index, ref, 'centroidLat', country.centroidLat, {
      min: -90,
      max: 90
    });
    requireFiniteNumber(ctx, 'countries', index, ref, 'centroidLon', country.centroidLon, {
      min: -180,
      max: 180
    });

    if (country.mapEnabled !== undefined && typeof country.mapEnabled !== 'boolean') {
      ctx.errors.push(
        issue(
          'countries',
          index,
          ref,
          `mapEnabled must be a boolean when present; received ${describe(country.mapEnabled)}.`,
          'mapEnabled'
        )
      );
    }
  });

  return byCode;
}

function validateSources(ctx, input) {
  const byId = new Map();
  const byNaturalKey = new Map();

  input.forEach((source, index) => {
    const ref = isPlainObject(source) && typeof source.sourceId === 'string' ? source.sourceId : null;

    if (!isPlainObject(source)) {
      ctx.errors.push(issue('sources', index, ref, 'Source row must be an object.'));
      return;
    }

    requireString(ctx, 'sources', index, ref, 'sourceId', source.sourceId);
    if (typeof source.sourceId === 'string') {
      if (byId.has(source.sourceId)) {
        const first = byId.get(source.sourceId).index;
        recordDuplicate(ctx, 'om_sources', 'source_id', source.sourceId, [first, index]);
        ctx.errors.push(
          issue(
            'sources',
            index,
            ref,
            `duplicate sourceId ${source.sourceId}; first seen at sources[${first}].`,
            'sourceId'
          )
        );
      } else {
        byId.set(source.sourceId, { row: source, index });
      }
    }

    requireEnum(ctx, 'sources', index, ref, 'sourceType', source.sourceType, 'sourceType');
    requireString(ctx, 'sources', index, ref, 'name', source.name);
    requireEnum(ctx, 'sources', index, ref, 'visibility', source.visibility, 'visibility');
    modeRequiresPublic(ctx, 'sources', index, ref, source.visibility);
    optionalString(ctx, 'sources', index, ref, 'url', source.url);
    optionalString(ctx, 'sources', index, ref, 'publisher', source.publisher);
    optionalString(ctx, 'sources', index, ref, 'licenseNote', source.licenseNote);
    if (source.reliability !== undefined && source.reliability !== null) {
      requireEnum(ctx, 'sources', index, ref, 'reliability', source.reliability, 'reliability');
    }
    optionalDate(ctx, 'sources', index, ref, 'lastSuccessAt', source.lastSuccessAt);

    if (typeof source.name === 'string' && typeof source.sourceType === 'string') {
      const naturalKey = `${source.sourceType}\u0000${source.name}`;
      if (byNaturalKey.has(naturalKey)) {
        const first = byNaturalKey.get(naturalKey).index;
        recordDuplicate(ctx, 'om_sources', 'source_type+name', source.name, [first, index]);
        ctx.warnings.push(
          issue(
            'sources',
            index,
            ref,
            `natural key (source_type, name) duplicates sources[${first}]; the SQL upsert still keys on source_id, so this is only a duplicate candidate.`,
            'name'
          )
        );
      } else {
        byNaturalKey.set(naturalKey, { row: source, index });
      }
    }
  });

  return byId;
}

function validateOrganizations(ctx, input, countriesByCode) {
  const byId = new Map();
  const byNaturalKey = new Map();

  input.forEach((org, index) => {
    const ref = isPlainObject(org) && typeof org.orgId === 'string' ? org.orgId : null;

    if (!isPlainObject(org)) {
      ctx.errors.push(issue('organizations', index, ref, 'Organization row must be an object.'));
      return;
    }

    requireString(ctx, 'organizations', index, ref, 'orgId', org.orgId);
    if (typeof org.orgId === 'string') {
      if (byId.has(org.orgId)) {
        const first = byId.get(org.orgId).index;
        recordDuplicate(ctx, 'om_organizations', 'org_id', org.orgId, [first, index]);
        ctx.errors.push(
          issue(
            'organizations',
            index,
            ref,
            `duplicate orgId ${org.orgId}; first seen at organizations[${first}].`,
            'orgId'
          )
        );
      } else {
        byId.set(org.orgId, { row: org, index });
      }
    }

    requireString(ctx, 'organizations', index, ref, 'name', org.name);
    requireEnum(ctx, 'organizations', index, ref, 'orgType', org.orgType, 'orgType');
    requireEnum(ctx, 'organizations', index, ref, 'visibility', org.visibility, 'visibility');
    modeRequiresPublic(ctx, 'organizations', index, ref, org.visibility);
    optionalString(ctx, 'organizations', index, ref, 'nameNorm', org.nameNorm);
    optionalString(ctx, 'organizations', index, ref, 'website', org.website);
    optionalString(ctx, 'organizations', index, ref, 'summary', org.summary);

    if (org.hqCountryCode !== null && org.hqCountryCode !== undefined) {
      if (typeof org.hqCountryCode !== 'string' || !countriesByCode.has(org.hqCountryCode)) {
        ctx.errors.push(
          issue(
            'organizations',
            index,
            ref,
            `hqCountryCode ${describe(org.hqCountryCode)} does not resolve to a countries[].countryCode.`,
            'hqCountryCode'
          )
        );
      }
    }

    const nameNorm = typeof org.nameNorm === 'string' ? org.nameNorm : computeTitleNorm(org.name);
    if (typeof org.name === 'string' && typeof org.orgType === 'string' && nameNorm) {
      const naturalKey = `${nameNorm}\u0000${org.orgType}`;
      if (byNaturalKey.has(naturalKey)) {
        const first = byNaturalKey.get(naturalKey).index;
        recordDuplicate(ctx, 'om_organizations', 'name_norm+org_type', nameNorm, [first, index]);
        ctx.warnings.push(
          issue(
            'organizations',
            index,
            ref,
            `natural key (name_norm, org_type) duplicates organizations[${first}]; the SQL upsert keys on org_id, so this is only a duplicate candidate.`,
            'name'
          )
        );
      } else {
        byNaturalKey.set(naturalKey, { row: org, index });
      }
    }
  });

  return byId;
}

function validateOpportunities(ctx, input, countriesByCode, organizationsById, sourcesById) {
  const byId = new Map();
  const byPublicRef = new Map();
  const byDedupeKey = new Map();
  const normalized = [];

  input.forEach((opportunity, index) => {
    const ref = isPlainObject(opportunity) && typeof opportunity.publicRef === 'string'
      ? opportunity.publicRef
      : null;

    if (!isPlainObject(opportunity)) {
      ctx.errors.push(issue('opportunities', index, ref, 'Opportunity row must be an object.'));
      normalized.push(opportunity);
      return;
    }

    // Identity.
    requireString(ctx, 'opportunities', index, ref, 'opportunityId', opportunity.opportunityId);
    if (typeof opportunity.opportunityId === 'string') {
      if (byId.has(opportunity.opportunityId)) {
        const first = byId.get(opportunity.opportunityId).index;
        recordDuplicate(ctx, 'om_opportunities', 'opportunity_id', opportunity.opportunityId, [first, index]);
        ctx.errors.push(
          issue(
            'opportunities',
            index,
            ref,
            `duplicate opportunityId ${opportunity.opportunityId}; first seen at opportunities[${first}].`,
            'opportunityId'
          )
        );
      } else {
        byId.set(opportunity.opportunityId, { row: opportunity, index });
      }
    }

    const publicRefOk = typeof opportunity.publicRef === 'string' && PUBLIC_REF_RE.test(opportunity.publicRef);
    if (!publicRefOk) {
      ctx.errors.push(
        issue(
          'opportunities',
          index,
          ref,
          `publicRef must match OH-OPP-YYYY-NNNN; received ${describe(opportunity.publicRef)}.`,
          'publicRef'
        )
      );
    } else if (byPublicRef.has(opportunity.publicRef)) {
      const first = byPublicRef.get(opportunity.publicRef).index;
      recordDuplicate(ctx, 'om_opportunities', 'public_ref', opportunity.publicRef, [first, index]);
      ctx.errors.push(
        issue(
          'opportunities',
          index,
          ref,
          `duplicate publicRef ${opportunity.publicRef}; first seen at opportunities[${first}].`,
          'publicRef'
        )
      );
    } else {
      byPublicRef.set(opportunity.publicRef, { row: opportunity, index });
    }

    requireEnum(ctx, 'opportunities', index, ref, 'recordType', opportunity.recordType, 'recordType');
    requireString(ctx, 'opportunities', index, ref, 'title', opportunity.title);
    optionalString(ctx, 'opportunities', index, ref, 'summary', opportunity.summary);

    // Country.
    if (typeof opportunity.countryCode !== 'string' || !countriesByCode.has(opportunity.countryCode)) {
      ctx.errors.push(
        issue(
          'opportunities',
          index,
          ref,
          `countryCode ${describe(opportunity.countryCode)} does not resolve to a countries[].countryCode.`,
          'countryCode'
        )
      );
    }

    // Location confidence.
    requireEnum(
      ctx,
      'opportunities',
      index,
      ref,
      'locationConfidence',
      opportunity.locationConfidence,
      'locationConfidence'
    );
    const hasLat = opportunity.lat !== null && opportunity.lat !== undefined;
    const hasLon = opportunity.lon !== null && opportunity.lon !== undefined;
    if (opportunity.locationConfidence === 'country') {
      if (hasLat || hasLon) {
        ctx.errors.push(
          issue(
            'opportunities',
            index,
            ref,
            'locationConfidence "country" requires lat and lon to both be null; never invent a point.',
            'lat/lon'
          )
        );
      }
    } else if (
      opportunity.locationConfidence === 'exact' ||
      opportunity.locationConfidence === 'approx'
    ) {
      if (!hasLat || !hasLon) {
        ctx.errors.push(
          issue(
            'opportunities',
            index,
            ref,
            `locationConfidence "${opportunity.locationConfidence}" requires both lat and lon.`,
            'lat/lon'
          )
        );
      }
    }
    if (hasLat) requireFiniteNumber(ctx, 'opportunities', index, ref, 'lat', opportunity.lat, { min: -90, max: 90 });
    if (hasLon) requireFiniteNumber(ctx, 'opportunities', index, ref, 'lon', opportunity.lon, { min: -180, max: 180 });

    requireEnum(
      ctx,
      'opportunities',
      index,
      ref,
      'businessCategory',
      opportunity.businessCategory,
      'businessCategory'
    );
    requireEnum(ctx, 'opportunities', index, ref, 'sizeSource', opportunity.sizeSource, 'sizeSource');
    if (opportunity.sizeTier !== null && opportunity.sizeTier !== undefined) {
      requireEnum(ctx, 'opportunities', index, ref, 'sizeTier', opportunity.sizeTier, 'sizeTier');
    }
    requireEnum(ctx, 'opportunities', index, ref, 'lifecycle', opportunity.lifecycle, 'lifecycle');

    // Value / currency pair.
    const hasAmount = opportunity.valueAmount !== null && opportunity.valueAmount !== undefined;
    const hasCurrency = opportunity.valueCurrency !== null && opportunity.valueCurrency !== undefined;
    if (hasAmount !== hasCurrency) {
      ctx.errors.push(
        issue(
          'opportunities',
          index,
          ref,
          'valueAmount and valueCurrency must both be present or both be null.',
          'valueAmount/valueCurrency'
        )
      );
    }
    if (hasAmount) requireFiniteNumber(ctx, 'opportunities', index, ref, 'valueAmount', opportunity.valueAmount);
    if (
      hasCurrency &&
      (typeof opportunity.valueCurrency !== 'string' || !CURRENCY_RE.test(opportunity.valueCurrency))
    ) {
      ctx.errors.push(
        issue(
          'opportunities',
          index,
          ref,
          `valueCurrency must be a 3-letter uppercase ISO 4217 code; received ${describe(opportunity.valueCurrency)}.`,
          'valueCurrency'
        )
      );
    }
    if (opportunity.valueUsdEst !== null && opportunity.valueUsdEst !== undefined) {
      requireFiniteNumber(ctx, 'opportunities', index, ref, 'valueUsdEst', opportunity.valueUsdEst);
    }
    optionalDate(ctx, 'opportunities', index, ref, 'fxRateDate', opportunity.fxRateDate);

    // Dates.
    if (typeof opportunity.updatedAt !== 'string' || !isValidDateString(opportunity.updatedAt)) {
      ctx.errors.push(
        issue(
          'opportunities',
          index,
          ref,
          `updatedAt is required and must parse as a date; received ${describe(opportunity.updatedAt)}.`,
          'updatedAt'
        )
      );
    }
    optionalDate(ctx, 'opportunities', index, ref, 'deadlineAt', opportunity.deadlineAt);
    optionalDate(ctx, 'opportunities', index, ref, 'publishedAt', opportunity.publishedAt);
    optionalDate(ctx, 'opportunities', index, ref, 'reviewedAt', opportunity.reviewedAt);

    // Source and client references.
    let sourceOk = false;
    if (opportunity.sourceId !== null && opportunity.sourceId !== undefined) {
      if (typeof opportunity.sourceId === 'string' && sourcesById.has(opportunity.sourceId)) {
        sourceOk = true;
      } else {
        ctx.errors.push(
          issue(
            'opportunities',
            index,
            ref,
            `sourceId ${describe(opportunity.sourceId)} does not resolve to a sources[].sourceId.`,
            'sourceId'
          )
        );
      }
    }
    const hasSourceName = typeof opportunity.sourceName === 'string' && opportunity.sourceName.trim() !== '';
    if (!sourceOk) {
      const matchingSources = hasSourceName
        ? [...sourcesById.values()].filter((entry) => entry.row?.name === opportunity.sourceName)
        : [];
      if (matchingSources.length !== 1) {
        ctx.errors.push(
          issue(
            'opportunities',
            index,
            ref,
            hasSourceName
              ? `sourceName ${describe(opportunity.sourceName)} must match exactly one sources[].name when sourceId is absent; matched ${matchingSources.length}.`
              : 'A source is required: set a resolvable sourceId or a sourceName matching exactly one source.',
            'sourceId/sourceName'
          )
        );
      }
    }
    if (opportunity.sourceRef !== null && opportunity.sourceRef !== undefined) {
      if (typeof opportunity.sourceRef !== 'string' || opportunity.sourceRef.trim() === '') {
        ctx.errors.push(
          issue(
            'opportunities',
            index,
            ref,
            `sourceRef must be a non-empty string or null; received ${describe(opportunity.sourceRef)}.`,
            'sourceRef'
          )
        );
      }
    }
    optionalString(ctx, 'opportunities', index, ref, 'sourceUrl', opportunity.sourceUrl);
    optionalUuid(ctx, 'opportunities', index, ref, 'sourceDocumentId', opportunity.sourceDocumentId);

    if (opportunity.clientOrgId !== null && opportunity.clientOrgId !== undefined) {
      if (
        typeof opportunity.clientOrgId !== 'string' ||
        !organizationsById.has(opportunity.clientOrgId)
      ) {
        ctx.errors.push(
          issue(
            'opportunities',
            index,
            ref,
            `clientOrgId ${describe(opportunity.clientOrgId)} does not resolve to an organizations[].orgId.`,
            'clientOrgId'
          )
        );
      }
    }
    optionalString(ctx, 'opportunities', index, ref, 'clientName', opportunity.clientName);
    optionalConfidence(ctx, 'opportunities', index, ref, 'parseConfidence', opportunity.parseConfidence);
    optionalUuid(ctx, 'opportunities', index, ref, 'reviewedBy', opportunity.reviewedBy);
    optionalString(ctx, 'opportunities', index, ref, 'ownerTeam', opportunity.ownerTeam);
    optionalDate(ctx, 'opportunities', index, ref, 'lastSeenAt', opportunity.lastSeenAt, { warning: true });

    if (
      opportunity.fieldConfidence !== null &&
      opportunity.fieldConfidence !== undefined &&
      !isPlainObject(opportunity.fieldConfidence)
    ) {
      ctx.errors.push(
        issue(
          'opportunities',
          index,
          ref,
          `fieldConfidence must be a JSON object or null; received ${describe(opportunity.fieldConfidence)}.`,
          'fieldConfidence'
        )
      );
    }

    // Service types are optional, but must be strings when provided.
    if (opportunity.serviceTypes !== undefined && opportunity.serviceTypes !== null) {
      if (!Array.isArray(opportunity.serviceTypes)) {
        ctx.errors.push(
          issue(
            'opportunities',
            index,
            ref,
            `serviceTypes must be an array of strings when present; received ${describe(opportunity.serviceTypes)}.`,
            'serviceTypes'
          )
        );
      } else {
        opportunity.serviceTypes.forEach((value, serviceIndex) => {
          if (typeof value !== 'string') {
            ctx.errors.push(
              issue(
                'opportunities',
                index,
                ref,
                `serviceTypes[${serviceIndex}] must be a string; received ${describe(value)}.`,
                'serviceTypes'
              )
            );
          }
        });
      }
    }

    // Organization links.
    const links = Array.isArray(opportunity.organizations) ? opportunity.organizations : [];
    if (opportunity.organizations !== undefined && opportunity.organizations !== null && !Array.isArray(opportunity.organizations)) {
      ctx.errors.push(
        issue(
          'opportunities',
          index,
          ref,
          `organizations must be an array when present; received ${describe(opportunity.organizations)}.`,
          'organizations'
        )
      );
    }
    const linkKeys = new Map();
    links.forEach((link, linkIndex) => {
      const label = `organizations[${linkIndex}]`;
      if (!isPlainObject(link)) {
        ctx.errors.push(issue('opportunities', index, ref, `${label} must be an object.`, 'organizations'));
        return;
      }
      if (typeof link.orgId !== 'string' || !organizationsById.has(link.orgId)) {
        ctx.errors.push(
          issue(
            'opportunities',
            index,
            ref,
            `${label}.orgId ${describe(link.orgId)} does not resolve to an organizations[].orgId.`,
            'organizations'
          )
        );
      }
      requireEnum(ctx, 'opportunities', index, ref, `${label}.role`, link.role, 'orgType');
      optionalString(ctx, 'opportunities', index, ref, `${label}.note`, link.note);
      optionalConfidence(ctx, 'opportunities', index, ref, `${label}.confidence`, link.confidence);

      if (typeof link.orgId === 'string' && typeof link.role === 'string' && publicRefOk) {
        const key = `${opportunity.publicRef}\u0000${link.orgId}\u0000${link.role}`;
        if (linkKeys.has(key)) {
          const first = linkKeys.get(key);
          recordDuplicate(
            ctx,
            'om_opportunity_organizations',
            'opportunity+org+role',
            `${opportunity.publicRef}/${link.orgId}/${link.role}`,
            [first, linkIndex]
          );
          ctx.warnings.push(
            issue(
              'opportunities',
              index,
              ref,
              `duplicate organization link (orgId, role) at organizations[${first}]; the SQL upsert collapses it.`,
              'organizations'
            )
          );
        } else {
          linkKeys.set(key, linkIndex);
        }
      }
    });

    // Mode-specific semantics.
    requireBoolean(ctx, 'opportunities', index, ref, 'isSample', opportunity.isSample);
    requireEnum(ctx, 'opportunities', index, ref, 'visibility', opportunity.visibility, 'visibility');
    requireEnum(ctx, 'opportunities', index, ref, 'reviewStatus', opportunity.reviewStatus, 'reviewStatus');

    if (ctx.mode === 'production') {
      if (opportunity.isSample === true) {
        ctx.errors.push(
          issue(
            'opportunities',
            index,
            ref,
            'production mode rejects rows with isSample: true. Use --mode seed for prototype data.',
            'isSample'
          )
        );
      }
      if (
        opportunity.visibility === 'public' &&
        (opportunity.reviewStatus === 'pending_review' || opportunity.reviewStatus === 'rejected')
      ) {
        ctx.warnings.push(
          issue(
            'opportunities',
            index,
            ref,
            `reviewStatus "${opportunity.reviewStatus}" with visibility "public" will not appear in om_map_index until reviewed.`,
            'reviewStatus'
          )
        );
      }
    } else {
      if (opportunity.isSample !== true) {
        ctx.errors.push(
          issue(
            'opportunities',
            index,
            ref,
            'seed mode requires isSample: true. Use --mode production for real data.',
            'isSample'
          )
        );
      }
      if (opportunity.visibility !== 'public') {
        ctx.errors.push(
          issue(
            'opportunities',
            index,
            ref,
            'seed mode requires visibility: "public". Use --mode production for internal/partner rows.',
            'visibility'
          )
        );
      }
    }

    // Derived fields.
    const titleNorm = typeof opportunity.title === 'string' ? computeTitleNorm(opportunity.title) : null;
    const dedupeKey = titleNorm === null ? null : computeDedupeKey(opportunity, titleNorm);
    if (dedupeKey) {
      if (byDedupeKey.has(dedupeKey)) {
        const first = byDedupeKey.get(dedupeKey).index;
        recordDuplicate(ctx, 'om_opportunities', 'dedupe_key', dedupeKey, [first, index]);
        ctx.errors.push(
          issue(
            'opportunities',
            index,
            ref,
            `duplicate dedupe_key ${dedupeKey}; collides with opportunities[${first}]. Change the sourceRef or the client/title/deadline identity.`,
            'dedupe_key'
          )
        );
      } else {
        byDedupeKey.set(dedupeKey, { row: opportunity, index });
      }
    }

    normalized.push({ ...opportunity, title_norm: titleNorm, dedupe_key: dedupeKey });
  });

  return { byId, byPublicRef, normalized };
}

function validatePresence(ctx, input, organizationsById, countriesByCode, sourcesById) {
  const byId = new Map();
  const byTriple = new Map();

  input.forEach((presence, index) => {
    const ref = isPlainObject(presence) && typeof presence.presenceId === 'string'
      ? presence.presenceId
      : null;

    if (!isPlainObject(presence)) {
      ctx.errors.push(issue('presence', index, ref, 'Presence row must be an object.'));
      return;
    }

    requireString(ctx, 'presence', index, ref, 'presenceId', presence.presenceId);
    if (typeof presence.presenceId === 'string') {
      if (byId.has(presence.presenceId)) {
        const first = byId.get(presence.presenceId).index;
        recordDuplicate(ctx, 'om_organization_presence', 'presence_id', presence.presenceId, [first, index]);
        ctx.errors.push(
          issue(
            'presence',
            index,
            ref,
            `duplicate presenceId ${presence.presenceId}; first seen at presence[${first}].`,
            'presenceId'
          )
        );
      } else {
        byId.set(presence.presenceId, { row: presence, index });
      }
    }

    if (typeof presence.orgId !== 'string' || !organizationsById.has(presence.orgId)) {
      ctx.errors.push(
        issue(
          'presence',
          index,
          ref,
          `orgId ${describe(presence.orgId)} does not resolve to an organizations[].orgId.`,
          'orgId'
        )
      );
    }
    if (typeof presence.countryCode !== 'string' || !countriesByCode.has(presence.countryCode)) {
      ctx.errors.push(
        issue(
          'presence',
          index,
          ref,
          `countryCode ${describe(presence.countryCode)} does not resolve to a countries[].countryCode.`,
          'countryCode'
        )
      );
    }

    requireEnum(ctx, 'presence', index, ref, 'role', presence.role, 'orgType');
    requireEnum(ctx, 'presence', index, ref, 'strength', presence.strength, 'presenceStrength');
    requireEnum(ctx, 'presence', index, ref, 'visibility', presence.visibility, 'visibility');
    modeRequiresPublic(ctx, 'presence', index, ref, presence.visibility);
    optionalString(ctx, 'presence', index, ref, 'note', presence.note);
    optionalConfidence(ctx, 'presence', index, ref, 'confidence', presence.confidence);
    optionalDate(ctx, 'presence', index, ref, 'validFrom', presence.validFrom);
    optionalDate(ctx, 'presence', index, ref, 'validTo', presence.validTo);

    if (presence.sourceId !== null && presence.sourceId !== undefined) {
      if (typeof presence.sourceId !== 'string' || !sourcesById.has(presence.sourceId)) {
        ctx.errors.push(
          issue(
            'presence',
            index,
            ref,
            `sourceId ${describe(presence.sourceId)} does not resolve to a sources[].sourceId.`,
            'sourceId'
          )
        );
      }
    }

    if (
      typeof presence.orgId === 'string' &&
      typeof presence.countryCode === 'string' &&
      typeof presence.role === 'string'
    ) {
      const triple = `${presence.orgId}\u0000${presence.countryCode}\u0000${presence.role}`;
      if (byTriple.has(triple)) {
        const first = byTriple.get(triple).index;
        recordDuplicate(
          ctx,
          'om_organization_presence',
          'org_id+country_code+role',
          `${presence.orgId}/${presence.countryCode}/${presence.role}`,
          [first, index]
        );
        ctx.warnings.push(
          issue(
            'presence',
            index,
            ref,
            `duplicate presence key (org_id, country_code, role) at presence[${first}]; the SQL upsert collapses it.`,
            'role'
          )
        );
      } else {
        byTriple.set(triple, { row: presence, index });
      }
    }
  });

  return byId;
}

function validateIntel(ctx, input, countriesByCode, organizationsById, opportunitiesById, sources) {
  const byId = new Map();

  input.forEach((intel, index) => {
    const ref = isPlainObject(intel) && typeof intel.intelId === 'string' ? intel.intelId : null;

    if (!isPlainObject(intel)) {
      ctx.errors.push(issue('intel', index, ref, 'Intel row must be an object.'));
      return;
    }

    requireString(ctx, 'intel', index, ref, 'intelId', intel.intelId);
    if (typeof intel.intelId === 'string') {
      if (byId.has(intel.intelId)) {
        const first = byId.get(intel.intelId).index;
        recordDuplicate(ctx, 'om_market_intel', 'intel_id', intel.intelId, [first, index]);
        ctx.errors.push(
          issue(
            'intel',
            index,
            ref,
            `duplicate intelId ${intel.intelId}; first seen at intel[${first}].`,
            'intelId'
          )
        );
      } else {
        byId.set(intel.intelId, { row: intel, index });
      }
    }

    if (typeof intel.countryCode !== 'string' || !countriesByCode.has(intel.countryCode)) {
      ctx.errors.push(
        issue(
          'intel',
          index,
          ref,
          `countryCode ${describe(intel.countryCode)} does not resolve to a countries[].countryCode.`,
          'countryCode'
        )
      );
    }
    requireEnum(ctx, 'intel', index, ref, 'intelType', intel.intelType, 'intelType');
    requireString(ctx, 'intel', index, ref, 'title', intel.title);
    requireString(ctx, 'intel', index, ref, 'bodyMd', intel.bodyMd, { allowEmpty: true });
    requireEnum(ctx, 'intel', index, ref, 'visibility', intel.visibility, 'visibility');
    modeRequiresPublic(ctx, 'intel', index, ref, intel.visibility);
    optionalString(ctx, 'intel', index, ref, 'sourceName', intel.sourceName);
    optionalString(ctx, 'intel', index, ref, 'sourceUrl', intel.sourceUrl);
    optionalConfidence(ctx, 'intel', index, ref, 'confidence', intel.confidence);
    optionalDate(ctx, 'intel', index, ref, 'validFrom', intel.validFrom);
    optionalDate(ctx, 'intel', index, ref, 'validTo', intel.validTo);
    if (intel.reviewStatus !== undefined && intel.reviewStatus !== null) {
      requireEnum(ctx, 'intel', index, ref, 'reviewStatus', intel.reviewStatus, 'reviewStatus');
    }

    if (intel.orgId !== null && intel.orgId !== undefined) {
      if (typeof intel.orgId !== 'string' || !organizationsById.has(intel.orgId)) {
        ctx.errors.push(
          issue(
            'intel',
            index,
            ref,
            `orgId ${describe(intel.orgId)} does not resolve to an organizations[].orgId.`,
            'orgId'
          )
        );
      }
    }
    if (intel.opportunityId !== null && intel.opportunityId !== undefined) {
      if (typeof intel.opportunityId !== 'string' || !opportunitiesById.has(intel.opportunityId)) {
        ctx.errors.push(
          issue(
            'intel',
            index,
            ref,
            `opportunityId ${describe(intel.opportunityId)} does not resolve to an opportunities[].opportunityId.`,
            'opportunityId'
          )
        );
      }
    }
    if (intel.sourceId !== null && intel.sourceId !== undefined) {
      if (typeof intel.sourceId !== 'string' || !sources.some((source) => source.sourceId === intel.sourceId)) {
        ctx.errors.push(
          issue(
            'intel',
            index,
            ref,
            `sourceId ${describe(intel.sourceId)} does not resolve to a sources[].sourceId.`,
            'sourceId'
          )
        );
      }
    } else if (typeof intel.sourceName === 'string' && intel.sourceName.trim() !== '') {
      const matches = sources.filter((source) => source.name === intel.sourceName);
      if (matches.length > 1) {
        ctx.warnings.push(
          issue(
            'intel',
            index,
            ref,
            `sourceName ${describe(intel.sourceName)} matches multiple sources; source_id will stay null.`,
            'sourceName'
          )
        );
      }
    }
  });

  return byId;
}

// ---------------------------------------------------------------------------
// Public validation entry point.
// ---------------------------------------------------------------------------

export function validateBundle(bundle, options = {}) {
  const mode = options.mode === 'production' ? 'production' : 'seed';
  const ctx = { mode, errors: [], warnings: [], duplicateCandidates: [] };

  if (!isPlainObject(bundle)) {
    ctx.errors.push(issue('bundle', null, null, 'Input must be a JSON object shaped like MapDataset.'));
    return summarize(ctx, null, bundle);
  }

  const data = {};
  for (const key of TABLES) {
    if (!(key in bundle)) {
      ctx.warnings.push(
        issue('bundle', null, null, `bundle.${key} is missing; treating it as an empty array.`, key)
      );
      data[key] = [];
    } else if (!Array.isArray(bundle[key])) {
      ctx.errors.push(issue('bundle', null, null, `bundle.${key} must be an array.`, key));
      data[key] = [];
    } else {
      data[key] = bundle[key];
    }
  }

  const countriesByCode = validateCountries(ctx, data.countries);
  const sourcesById = validateSources(ctx, data.sources);
  const organizationsById = validateOrganizations(ctx, data.organizations, countriesByCode);
  const { byId: opportunitiesById, normalized: normalizedOpportunities } = validateOpportunities(
    ctx,
    data.opportunities,
    countriesByCode,
    organizationsById,
    sourcesById
  );
  validatePresence(ctx, data.presence, organizationsById, countriesByCode, sourcesById);
  validateIntel(
    ctx,
    data.intel,
    countriesByCode,
    organizationsById,
    opportunitiesById,
    data.sources
  );

  const normalized = {
    ...bundle,
    countries: data.countries,
    sources: data.sources,
    organizations: data.organizations,
    opportunities: normalizedOpportunities,
    presence: data.presence,
    intel: data.intel
  };

  return summarize(ctx, normalized, data);
}

function summarize(ctx, normalized, data) {
  const counts = {
    countries: data?.countries?.length ?? 0,
    sources: data?.sources?.length ?? 0,
    organizations: data?.organizations?.length ?? 0,
    opportunities: data?.opportunities?.length ?? 0,
    opportunity_organizations: (data?.opportunities ?? []).reduce(
      (total, opportunity) =>
        total + (Array.isArray(opportunity?.organizations) ? opportunity.organizations.length : 0),
      0
    ),
    presence: data?.presence?.length ?? 0,
    intel: data?.intel?.length ?? 0
  };

  return {
    ok: ctx.errors.length === 0,
    mode: ctx.mode,
    counts,
    errors: ctx.errors,
    warnings: ctx.warnings,
    duplicateCandidates: ctx.duplicateCandidates,
    normalized
  };
}

// ---------------------------------------------------------------------------
// SQL emission. Column and table names mirror the deployed migration exactly.
// ---------------------------------------------------------------------------

function sqlLiteral(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 'null';
    return String(value);
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return `'${String(value).replace(/'/g, "''")}'`;
}

function sqlTextArray(values) {
  if (!Array.isArray(values)) return 'null';
  if (values.length === 0) return 'array[]::text[]';
  return `array[${values.map(sqlLiteral).join(', ')}]::text[]`;
}

function sqlJsonb(value) {
  if (value === null || value === undefined) return 'null';
  return `${sqlLiteral(JSON.stringify(value))}::jsonb`;
}

function insertStatement(table, columns, values, conflictClause) {
  return [
    `insert into public.${table} (`,
    `  ${columns.join(',\n  ')}`,
    ') values (',
    `  ${values.join(',\n  ')}`,
    ')',
    conflictClause
  ].join('\n') + ';';
}

function conflictUpdate(keys, assignments) {
  return [
    `on conflict (${keys.join(', ')}) do update set`,
    `  ${assignments.join(',\n  ')}`
  ].join('\n');
}

function organizationNameNorm(org) {
  return typeof org.nameNorm === 'string' ? org.nameNorm : computeTitleNorm(org.name) ?? '';
}

function resolveIntelSourceId(intel, sources) {
  if (intel.sourceId) return stableUuid('source', intel.sourceId);
  if (typeof intel.sourceName === 'string' && intel.sourceName.trim() !== '') {
    const matches = sources.filter((source) => source.name === intel.sourceName);
    if (matches.length === 1) return stableUuid('source', matches[0].sourceId);
  }
  return null;
}

function resolveOpportunitySourceId(opportunity, sources) {
  if (opportunity.sourceId) return stableUuid('source', opportunity.sourceId);
  if (typeof opportunity.sourceName === 'string' && opportunity.sourceName.trim() !== '') {
    const matches = sources.filter((source) => source.name === opportunity.sourceName);
    if (matches.length === 1) return stableUuid('source', matches[0].sourceId);
  }
  return null;
}

export function buildSql(normalized) {
  const bundle = normalized ?? {};
  const countries = Array.isArray(bundle.countries) ? bundle.countries : [];
  const sources = Array.isArray(bundle.sources) ? bundle.sources : [];
  const organizations = Array.isArray(bundle.organizations) ? bundle.organizations : [];
  const opportunities = Array.isArray(bundle.opportunities) ? bundle.opportunities : [];
  const presence = Array.isArray(bundle.presence) ? bundle.presence : [];
  const intel = Array.isArray(bundle.intel) ? bundle.intel : [];

  const lines = [
    '-- OceanHub Opportunity Map import payload',
    '-- Generated by scripts/import-opportunity-map.mjs. Do not edit by hand.',
    '-- Schema: supabase/migrations/20261204170552_opportunity_map.sql',
    '-- Contains data only; no credentials or API keys.',
    '-- Execute with the Supabase SQL editor or the Supabase CLI.',
    ''
  ];

  lines.push('begin;');
  lines.push('');

  // 1. Countries ------------------------------------------------------------
  const countryColumns = [
    'country_code',
    'iso_numeric',
    'name_zh',
    'name_en',
    'region',
    'subregion',
    'market_stage',
    'summary_zh',
    'summary_en',
    'centroid_lat',
    'centroid_lon',
    'map_enabled',
    'visibility'
  ];
  const countryConflict = conflictUpdate(['country_code'], [
    'iso_numeric = excluded.iso_numeric',
    'name_zh = excluded.name_zh',
    'name_en = excluded.name_en',
    'region = excluded.region',
    'subregion = excluded.subregion',
    'market_stage = excluded.market_stage',
    'summary_zh = excluded.summary_zh',
    'summary_en = excluded.summary_en',
    'centroid_lat = excluded.centroid_lat',
    'centroid_lon = excluded.centroid_lon',
    'map_enabled = excluded.map_enabled',
    'visibility = excluded.visibility',
    'updated_at = now()'
  ]);

  for (const country of countries) {
    lines.push(
      insertStatement(
        'om_countries',
        countryColumns,
        [
          sqlLiteral(country.countryCode),
          sqlLiteral(country.isoNumeric),
          sqlLiteral(country.nameZh ?? null),
          sqlLiteral(country.nameEn ?? null),
          sqlLiteral(country.region ?? null),
          sqlLiteral(country.subregion ?? null),
          sqlLiteral(country.marketStage ?? null),
          sqlLiteral(country.summaryZh ?? null),
          sqlLiteral(country.summaryEn ?? null),
          sqlLiteral(country.centroidLat ?? null),
          sqlLiteral(country.centroidLon ?? null),
          sqlLiteral(country.mapEnabled !== false),
          sqlLiteral(country.visibility)
        ],
        countryConflict
      )
    );
    lines.push('');
  }

  // 2. Sources --------------------------------------------------------------
  const sourceColumns = [
    'source_id',
    'source_type',
    'name',
    'url',
    'publisher',
    'license_note',
    'reliability',
    'last_success_at',
    'visibility'
  ];
  const sourceConflict = conflictUpdate(['source_id'], [
    'source_type = excluded.source_type',
    'name = excluded.name',
    'url = excluded.url',
    'publisher = excluded.publisher',
    'license_note = excluded.license_note',
    'reliability = excluded.reliability',
    'last_success_at = excluded.last_success_at',
    'visibility = excluded.visibility'
  ]);

  for (const source of sources) {
    lines.push(
      insertStatement(
        'om_sources',
        sourceColumns,
        [
          sqlLiteral(stableUuid('source', source.sourceId)),
          sqlLiteral(source.sourceType),
          sqlLiteral(source.name),
          sqlLiteral(source.url ?? null),
          sqlLiteral(source.publisher ?? null),
          sqlLiteral(source.licenseNote ?? null),
          sqlLiteral(source.reliability ?? null),
          sqlLiteral(source.lastSuccessAt ?? null),
          sqlLiteral(source.visibility)
        ],
        sourceConflict
      )
    );
    lines.push('');
  }

  // 3. Organizations --------------------------------------------------------
  const organizationColumns = [
    'org_id',
    'name',
    'name_norm',
    'org_type',
    'hq_country_code',
    'website',
    'summary',
    'visibility'
  ];
  const organizationConflict = conflictUpdate(['org_id'], [
    'name = excluded.name',
    'name_norm = excluded.name_norm',
    'org_type = excluded.org_type',
    'hq_country_code = excluded.hq_country_code',
    'website = excluded.website',
    'summary = excluded.summary',
    'visibility = excluded.visibility',
    'updated_at = now()'
  ]);

  for (const organization of organizations) {
    lines.push(
      insertStatement(
        'om_organizations',
        organizationColumns,
        [
          sqlLiteral(stableUuid('organization', organization.orgId)),
          sqlLiteral(organization.name),
          sqlLiteral(organizationNameNorm(organization)),
          sqlLiteral(organization.orgType),
          sqlLiteral(organization.hqCountryCode ?? null),
          sqlLiteral(organization.website ?? null),
          sqlLiteral(organization.summary ?? null),
          sqlLiteral(organization.visibility)
        ],
        organizationConflict
      )
    );
    lines.push('');
  }

  // 4. Opportunities --------------------------------------------------------
  const opportunityColumns = [
    'opportunity_id',
    'public_ref',
    'record_type',
    'title',
    'title_norm',
    'summary',
    'country_code',
    'offshore_area',
    'lat',
    'lon',
    'location_confidence',
    'location_note',
    'business_category',
    'service_types',
    'size_tier',
    'size_source',
    'value_amount',
    'value_currency',
    'value_usd_est',
    'fx_rate_date',
    'lifecycle',
    'published_at',
    'deadline_at',
    'deadline_timezone',
    'client_org_id',
    'source_id',
    'source_ref',
    'source_url',
    'source_document_id',
    'dedupe_key',
    'parse_confidence',
    'field_confidence',
    'review_status',
    'reviewed_by',
    'reviewed_at',
    'visibility',
    'owner_team',
    'is_sample',
    'updated_at'
  ];
  const opportunityConflict = conflictUpdate(['public_ref'], [
    'record_type = excluded.record_type',
    'title = excluded.title',
    'title_norm = excluded.title_norm',
    'summary = excluded.summary',
    'country_code = excluded.country_code',
    'offshore_area = excluded.offshore_area',
    'lat = excluded.lat',
    'lon = excluded.lon',
    'location_confidence = excluded.location_confidence',
    'location_note = excluded.location_note',
    'business_category = excluded.business_category',
    'service_types = excluded.service_types',
    'size_tier = excluded.size_tier',
    'size_source = excluded.size_source',
    'value_amount = excluded.value_amount',
    'value_currency = excluded.value_currency',
    'value_usd_est = excluded.value_usd_est',
    'fx_rate_date = excluded.fx_rate_date',
    'lifecycle = excluded.lifecycle',
    'published_at = excluded.published_at',
    'deadline_at = excluded.deadline_at',
    'deadline_timezone = excluded.deadline_timezone',
    'client_org_id = excluded.client_org_id',
    'source_id = excluded.source_id',
    'source_ref = excluded.source_ref',
    'source_url = excluded.source_url',
    'source_document_id = excluded.source_document_id',
    'dedupe_key = excluded.dedupe_key',
    'parse_confidence = excluded.parse_confidence',
    'field_confidence = excluded.field_confidence',
    'review_status = excluded.review_status',
    'reviewed_by = excluded.reviewed_by',
    'reviewed_at = excluded.reviewed_at',
    'visibility = excluded.visibility',
    'owner_team = excluded.owner_team',
    'is_sample = excluded.is_sample',
    'updated_at = excluded.updated_at',
    'last_seen_at = now()'
  ]);

  for (const opportunity of opportunities) {
    lines.push(
      insertStatement(
        'om_opportunities',
        opportunityColumns,
        [
          sqlLiteral(stableUuid('opportunity', opportunity.publicRef)),
          sqlLiteral(opportunity.publicRef),
          sqlLiteral(opportunity.recordType),
          sqlLiteral(opportunity.title),
          sqlLiteral(opportunity.title_norm),
          sqlLiteral(opportunity.summary ?? null),
          sqlLiteral(opportunity.countryCode),
          sqlLiteral(opportunity.offshoreArea ?? null),
          sqlLiteral(opportunity.lat ?? null),
          sqlLiteral(opportunity.lon ?? null),
          sqlLiteral(opportunity.locationConfidence),
          sqlLiteral(opportunity.locationNote ?? null),
          sqlLiteral(opportunity.businessCategory),
          sqlTextArray(opportunity.serviceTypes),
          sqlLiteral(opportunity.sizeTier ?? null),
          sqlLiteral(opportunity.sizeSource),
          sqlLiteral(opportunity.valueAmount ?? null),
          sqlLiteral(opportunity.valueCurrency ?? null),
          sqlLiteral(opportunity.valueUsdEst ?? null),
          sqlLiteral(opportunity.fxRateDate ?? null),
          sqlLiteral(opportunity.lifecycle),
          sqlLiteral(opportunity.publishedAt ?? null),
          sqlLiteral(opportunity.deadlineAt ?? null),
          sqlLiteral(opportunity.deadlineTimezone ?? null),
          sqlLiteral(
            opportunity.clientOrgId
              ? stableUuid('organization', opportunity.clientOrgId)
              : null
          ),
          sqlLiteral(resolveOpportunitySourceId(opportunity, sources)),
          sqlLiteral(opportunity.sourceRef ?? null),
          sqlLiteral(opportunity.sourceUrl ?? null),
          sqlLiteral(opportunity.sourceDocumentId ?? null),
          sqlLiteral(opportunity.dedupe_key),
          sqlLiteral(opportunity.parseConfidence ?? null),
          sqlJsonb(opportunity.fieldConfidence),
          sqlLiteral(opportunity.reviewStatus),
          sqlLiteral(opportunity.reviewedBy ?? null),
          sqlLiteral(opportunity.reviewedAt ?? null),
          sqlLiteral(opportunity.visibility),
          sqlLiteral(opportunity.ownerTeam ?? null),
          sqlLiteral(opportunity.isSample),
          sqlLiteral(opportunity.updatedAt)
        ],
        opportunityConflict
      )
    );
    lines.push('');
  }

  // 5. Opportunity ↔ organization links ------------------------------------
  for (const opportunity of opportunities) {
    const links = Array.isArray(opportunity.organizations) ? opportunity.organizations : [];
    for (const link of links) {
      const orgId = stableUuid('organization', link.orgId);
      const note = sqlLiteral(link.note ?? null);
      const confidence = sqlLiteral(link.confidence ?? null);
      lines.push(
        [
          'insert into public.om_opportunity_organizations (',
          '  opportunity_id, org_id, role, note, confidence',
          ')',
          'select o.opportunity_id, ' +
            [
              `${sqlLiteral(orgId)}::uuid`,
              sqlLiteral(link.role),
              note,
              confidence
            ].join(', '),
          'from public.om_opportunities o',
          `where o.public_ref = ${sqlLiteral(opportunity.publicRef)}`,
          conflictUpdate(['opportunity_id', 'org_id', 'role'], [
            'note = excluded.note',
            'confidence = excluded.confidence'
          ]) + ';'
        ].join('\n')
      );
      lines.push('');
    }
  }

  // 6. Organization presence ------------------------------------------------
  const presenceColumns = [
    'presence_id',
    'org_id',
    'country_code',
    'role',
    'strength',
    'note',
    'source_id',
    'confidence',
    'valid_from',
    'valid_to',
    'visibility'
  ];
  const presenceConflict = conflictUpdate(['org_id', 'country_code', 'role'], [
    'strength = excluded.strength',
    'note = excluded.note',
    'source_id = excluded.source_id',
    'confidence = excluded.confidence',
    'valid_from = excluded.valid_from',
    'valid_to = excluded.valid_to',
    'visibility = excluded.visibility'
  ]);

  for (const row of presence) {
    lines.push(
      insertStatement(
        'om_organization_presence',
        presenceColumns,
        [
          sqlLiteral(stableUuid('presence', row.presenceId)),
          sqlLiteral(stableUuid('organization', row.orgId)),
          sqlLiteral(row.countryCode),
          sqlLiteral(row.role),
          sqlLiteral(row.strength),
          sqlLiteral(row.note ?? null),
          sqlLiteral(row.sourceId ? stableUuid('source', row.sourceId) : null),
          sqlLiteral(row.confidence ?? null),
          sqlLiteral(row.validFrom ?? null),
          sqlLiteral(row.validTo ?? null),
          sqlLiteral(row.visibility)
        ],
        presenceConflict
      )
    );
    lines.push('');
  }

  // 7. Market intel ---------------------------------------------------------
  const intelColumns = [
    'intel_id',
    'country_code',
    'intel_type',
    'title',
    'body_md',
    'org_id',
    'opportunity_id',
    'source_id',
    'source_url',
    'confidence',
    'valid_from',
    'valid_to',
    'visibility',
    'review_status'
  ];
  const intelConflict = conflictUpdate(['intel_id'], [
    'country_code = excluded.country_code',
    'intel_type = excluded.intel_type',
    'title = excluded.title',
    'body_md = excluded.body_md',
    'org_id = excluded.org_id',
    'opportunity_id = excluded.opportunity_id',
    'source_id = excluded.source_id',
    'source_url = excluded.source_url',
    'confidence = excluded.confidence',
    'valid_from = excluded.valid_from',
    'valid_to = excluded.valid_to',
    'visibility = excluded.visibility',
    'review_status = excluded.review_status',
    'updated_at = now()'
  ]);

  for (const row of intel) {
    const sourceId = resolveIntelSourceId(row, sources);
    const opportunityLookup = row.opportunityId
      ? `(select opportunity_id from public.om_opportunities where public_ref = ${sqlLiteral(
          opportunities.find((item) => item.opportunityId === row.opportunityId)?.publicRef ?? ''
        )})`
      : 'null';

    lines.push(
      insertStatement(
        'om_market_intel',
        intelColumns,
        [
          sqlLiteral(stableUuid('intel', row.intelId)),
          sqlLiteral(row.countryCode),
          sqlLiteral(row.intelType),
          sqlLiteral(row.title),
          sqlLiteral(row.bodyMd ?? null),
          sqlLiteral(row.orgId ? stableUuid('organization', row.orgId) : null),
          opportunityLookup,
          sqlLiteral(sourceId),
          sqlLiteral(row.sourceUrl ?? null),
          sqlLiteral(row.confidence ?? null),
          sqlLiteral(row.validFrom ?? null),
          sqlLiteral(row.validTo ?? null),
          sqlLiteral(row.visibility),
          sqlLiteral(row.reviewStatus ?? 'auto')
        ],
        intelConflict
      )
    );
    lines.push('');
  }

  lines.push('commit;');
  lines.push('');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Report and CLI.
// ---------------------------------------------------------------------------

export function formatReport(result, options = {}) {
  const lines = [];
  lines.push('Opportunity Map import — validation report');
  lines.push(`Mode: ${result.mode}`);
  if (options.input) lines.push(`Input: ${options.input}`);
  lines.push('');
  lines.push('Counts:');
  for (const table of [
    'countries',
    'sources',
    'organizations',
    'opportunities',
    'opportunity_organizations',
    'presence',
    'intel'
  ]) {
    lines.push(`  ${table.padEnd(28, ' ')} ${result.counts[table] ?? 0}`);
  }

  const warnings = result.warnings ?? [];
  const duplicates = result.duplicateCandidates ?? [];
  const errors = result.errors ?? [];

  lines.push('');
  lines.push(`Warnings (${warnings.length}):`);
  if (warnings.length === 0) {
    lines.push('  (none)');
  } else {
    for (const warning of warnings) lines.push(`  - ${formatIssue(warning)}`);
  }

  lines.push('');
  lines.push(`Duplicate candidates (${duplicates.length}):`);
  if (duplicates.length === 0) {
    lines.push('  (none)');
  } else {
    for (const duplicate of duplicates) {
      lines.push(
        `  - ${duplicate.table} ${duplicate.key} rows ${duplicate.rows.join(
          ', '
        )}: ${duplicate.value}`
      );
    }
  }

  lines.push('');
  lines.push(`Errors (${errors.length}):`);
  if (errors.length === 0) {
    lines.push('  (none)');
  } else {
    for (const error of errors) lines.push(`  - ${formatIssue(error)}`);
  }

  lines.push('');
  if (result.ok) {
    lines.push(
      `Result: OK — ${result.counts.opportunities} opportunities validated. No database writes were performed.`
    );
  } else {
    lines.push(
      `Result: INVALID — ${errors.length} error(s). No payload was emitted and no database writes were performed.`
    );
  }
  lines.push(
    'Next: execute the emitted SQL with the Supabase SQL editor/CLI, or hand it to a future Edge Function.'
  );

  return lines.join('\n');
}

function usageError(message) {
  const error = new Error(message);
  error.code = 'USAGE';
  return error;
}

export function parseArgs(argv = []) {
  const options = {
    input: null,
    mode: 'seed',
    dryRun: true,
    emit: null,
    out: null,
    help: false
  };

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    const separator = token.indexOf('=');
    const name = separator === -1 ? token : token.slice(0, separator);
    const inlineValue = separator === -1 ? undefined : token.slice(separator + 1);
    const takeValue = () => {
      if (inlineValue !== undefined) return inlineValue;
      if (index + 1 >= argv.length) throw usageError(`${name} requires a value.`);
      index += 1;
      return argv[index];
    };

    switch (name) {
      case '-h':
      case '--help':
        if (inlineValue !== undefined) throw usageError(`${name} does not take a value.`);
        options.help = true;
        break;
      case '-i':
      case '--input':
        options.input = takeValue();
        break;
      case '--mode': {
        const value = takeValue();
        if (value !== 'seed' && value !== 'production') {
          throw usageError(`--mode must be "seed" or "production"; received "${value}".`);
        }
        options.mode = value;
        break;
      }
      case '--dry-run':
        if (inlineValue !== undefined) throw usageError(`${name} does not take a value.`);
        options.dryRun = true;
        break;
      case '--emit': {
        const value = takeValue();
        if (value !== 'json' && value !== 'sql') {
          throw usageError(`--emit must be "json" or "sql"; received "${value}".`);
        }
        options.emit = value;
        break;
      }
      case '-o':
      case '--out':
        options.out = takeValue();
        break;
      default:
        throw usageError(`Unknown option "${token}". Use --help for usage.`);
    }
  }

  if (options.help) return options;
  if (!options.input) throw usageError('--input <bundle.json> is required.');
  if (options.out && !options.emit) throw usageError('--out requires --emit json|sql.');
  return options;
}

export function runCli(argv = process.argv.slice(2), io = process) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    io.stderr.write(`Error: ${error.message}\n\n${USAGE}`);
    return 2;
  }

  if (options.help) {
    io.stdout.write(USAGE);
    return 0;
  }

  let raw;
  try {
    raw = readFileSync(options.input, 'utf8');
  } catch (error) {
    io.stderr.write(`Error: cannot read input "${options.input}": ${error.message}\n`);
    return 2;
  }

  let bundle;
  try {
    bundle = JSON.parse(raw);
  } catch (error) {
    io.stderr.write(`Error: input is not valid JSON: ${error.message}\n`);
    return 2;
  }

  const result = validateBundle(bundle, { mode: options.mode });
  const report = formatReport(result, { input: options.input });

  if (!result.ok) {
    io.stdout.write(`${report}\n`);
    return 1;
  }

  let payload = null;
  if (options.emit === 'json') {
    payload = `${JSON.stringify(result.normalized, null, 2)}\n`;
  } else if (options.emit === 'sql') {
    payload = buildSql(result.normalized);
  }

  if (payload !== null && options.out) {
    try {
      writeFileSync(options.out, payload, 'utf8');
    } catch (error) {
      io.stderr.write(`Error: cannot write "${options.out}": ${error.message}\n`);
      return 2;
    }
    io.stdout.write(`${report}\n`);
    io.stdout.write(`Wrote ${options.emit.toUpperCase()} payload to ${options.out}\n`);
    return 0;
  }

  if (payload !== null) {
    io.stderr.write(`${report}\n`);
    io.stdout.write(payload);
    return 0;
  }

  io.stdout.write(`${report}\n`);
  return 0;
}

const isMain =
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  process.exitCode = runCli();
}


