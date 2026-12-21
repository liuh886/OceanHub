# Opportunity Map — Import Bundle Format

Status: S2-B deliverable for Sprint 2. Tool and tests merged with the
Opportunity Map v0.1 branch.

Sources of truth:

- Domain shapes: [`src/lib/opportunity-map/types.ts`](../../src/lib/opportunity-map/types.ts)
- Field rules and dedupe contract: [`opportunity-map-data-contract.md`](./opportunity-map-data-contract.md)
- Deployed schema: [`supabase/migrations/20261204170552_opportunity_map.sql`](../../supabase/migrations/20261204170552_opportunity_map.sql)

The importer is `scripts/import-opportunity-map.mjs`; its Node-only test is
`scripts/test-import-opportunity-map.mjs` (`npm run test:opportunity-map-import`).

---

## 1. What the tool does

The CLI:

1. reads a normalized JSON bundle matching `MapDataset`;
2. validates every row against the deployed enums, foreign keys, location,
   currency, date and mode rules;
3. computes `title_norm` and `dedupe_key` for every opportunity;
4. prints a dry-run report with per-table counts, warnings, duplicate
   candidates and actionable errors;
5. optionally emits a normalized JSON bundle or an idempotent SQL upsert file.

Boundaries:

- **It never connects to Supabase and performs no network I/O.**
- **It never reads an environment variable or a service-role/secret key.**
- The only file write is the explicit `--out <file>` payload.
- It never deletes rows. Cross-bundle conflicts (for example a `dedupe_key`
  already used by another import) are reported as database errors when the SQL
  runs, not silently overwritten.
- Current business ingestion uses the deployed `/manage/` workbench and its
  authenticated Edge Function. The service forces `internal / pending_review`
  and requires a separate admin review, regardless of the bundle's old review
  flags. See [operations](../oceanhub-operations.md). The CLI itself never writes
  to the database; its SQL output is a maintenance artifact, not the routine
  business intake path.

Requirements: Node.js built-ins only (`node:fs`, `node:path`, `node:crypto`,
`node:process`). No new npm dependencies.

---

## 2. CLI usage

```bash
node scripts/import-opportunity-map.mjs --input <bundle.json> [options]
```

| Option | Meaning |
|---|---|
| `-i, --input <file>` | Required. Normalized `MapDataset` JSON bundle. |
| `--mode seed\|production` | Default `seed`. See §4. |
| `--dry-run` | Explicit dry run. This is the default and the only database mode. |
| `--emit json\|sql` | Emit a payload. |
| `-o, --out <file>` | Write the payload to a file instead of stdout. Requires `--emit`. |
| `-h, --help` | Show usage. |

Exit codes:

| Code | Meaning |
|---|---|
| `0` | Validation passed. A payload may have been written. |
| `1` | Validation failed. No payload was emitted. |
| `2` | Usage, input-read or JSON-parse error. |

When `--emit` is used without `--out`, the payload goes to **stdout** and the
report goes to **stderr**. When `--out` is used, the report stays on stdout and
only the payload is written to the file.

Examples:

```bash
# Validate only (default)
node scripts/import-opportunity-map.mjs --input data/om-bundle.json

# Validate a real-data bundle
node scripts/import-opportunity-map.mjs --input data/om-bundle.json --mode production

# Produce an idempotent SQL file for the Supabase SQL editor/CLI
node scripts/import-opportunity-map.mjs \
  --input data/om-bundle.json --mode production --emit sql --out data/om-import.sql

# Produce the normalized bundle with title_norm/dedupe_key added
node scripts/import-opportunity-map.mjs \
  --input data/om-bundle.json --mode production --emit json --out data/om-normalized.json
```

---

## 3. Input bundle

The input is one JSON object with the six `MapDataset` arrays. Every array is
required (a missing array is treated as empty with a warning; a non-array is an
error).

```json
{
  "countries": [],
  "sources": [],
  "organizations": [],
  "opportunities": [],
  "presence": [],
  "intel": []
}
```

| Bundle array | TypeScript shape | SQL table |
|---|---|---|
| `countries` | `CountryProfile` | `om_countries` |
| `sources` | `SourceRecord` | `om_sources` |
| `organizations` | `Organization` | `om_organizations` |
| `opportunities` | `OpportunityDetail` | `om_opportunities` + `om_opportunity_organizations` |
| `presence` | `OrganizationPresence` | `om_organization_presence` |
| `intel` | `MarketIntelCard` | `om_market_intel` |

IDs are logical bundle IDs. They may be any stable string (the bundled seed
uses values like `org-cnooc`), or real UUIDs. The SQL emitter maps non-UUID
logical IDs to deterministic UUIDs; see §7.3.

### 3.1 `countries[]`

| Field | Required | Rule |
|---|---|---|
| `countryCode` | yes | ISO 3166-1 alpha-2, uppercase, unique. |
| `isoNumeric` | yes | Zero-padded 3-digit string (`"156"`), unique. |
| `nameZh`, `nameEn`, `region`, `summaryZh` | yes | Non-empty strings. |
| `subregion`, `summaryEn` | no | String or null. |
| `marketStage` | yes | `core`, `active`, `emerging`, `watch`, `none`. |
| `centroidLat`, `centroidLon` | yes | Finite; `-90..90` / `-180..180`. |
| `mapEnabled` | no | Boolean; defaults to `true` in SQL. |
| `visibility` | yes | `public`, `internal`, `partner`. |

### 3.2 `sources[]`

| Field | Required | Rule |
|---|---|---|
| `sourceId` | yes | String, unique. |
| `sourceType` | yes | `internal`, `portal`, `email`, `partner`, `public_report`, `news`, `database`. |
| `name` | yes | Non-empty string. |
| `url`, `publisher`, `licenseNote` | no | String or null. Never fabricate URLs. |
| `reliability` | no | `high`, `medium`, `low`. |
| `visibility` | yes | `public`, `internal`, `partner`. |

The data contract's natural key is `(source_type, name)`; the CLI reports a
duplicate candidate for it, but the SQL upsert keys on `source_id` because the
deployed schema has no unique constraint on the natural key.

### 3.3 `organizations[]`

| Field | Required | Rule |
|---|---|---|
| `orgId` | yes | String, unique. |
| `name` | yes | Non-empty string. |
| `nameNorm` | no | String; computed from `name` when absent. |
| `orgType` | yes | `client`, `competitor`, `partner`, `regulator`, `operator`, `epc`, `government`, `other`. |
| `hqCountryCode` | no | Must resolve to `countries[].countryCode` when present. |
| `website`, `summary` | no | String or null. |
| `visibility` | yes | `public`, `internal`, `partner`. |

The natural key is `(name_norm, org_type)`. As with sources, duplicates are
reported but the SQL upsert keys on `org_id`.

### 3.4 `opportunities[]`

Identity, location, category and lifecycle:

| Field | Required | Rule |
|---|---|---|
| `opportunityId` | yes | String, unique within the bundle. |
| `publicRef` | yes | `OH-OPP-YYYY-NNNN`, unique. Deep-link key. |
| `recordType` | yes | `tender`, `pre_tender`, `lead`, `framework`, `award`. |
| `title` | yes | Non-empty string. |
| `summary` | no | String. |
| `countryCode` | yes | Must resolve to `countries[].countryCode`. |
| `offshoreArea`, `locationNote` | no | String or null. |
| `lat`, `lon` | conditional | See location confidence below. |
| `locationConfidence` | yes | `exact`, `approx`, `country`. |
| `businessCategory` | yes | Nine-value enum from the migration. |
| `serviceTypes` | no | Array of strings. |
| `sizeTier` | no | `S`, `M`, `L`, `XL`, or null. |
| `sizeSource` | yes | `published`, `estimated`, `unknown`. |
| `lifecycle` | yes | Stored lifecycle (never `closing_soon`). |

Location confidence:

- `exact` / `approx`: both `lat` and `lon` are finite numbers in range.
- `country`: both `lat` and `lon` are `null`; never invent a point.

Value:

| Field | Rule |
|---|---|
| `valueAmount` | Number or null. |
| `valueCurrency` | 3-letter uppercase ISO 4217, or null. |
| `valueAmount` / `valueCurrency` | Both present or both null. |
| `valueUsdEst` | Finite number or null. Null means unknown, not zero. |
| `fxRateDate` | Optional ISO date. |

Dates:

- `updatedAt` is required and must be ISO 8601: a `YYYY-MM-DD` date or a full
  `YYYY-MM-DDTHH:MM[:SS]` timestamp. Partial or locale-ambiguous values such as
  `"2026"` or `"12/16/2026"` are rejected.
- `deadlineAt` and `publishedAt` use the same rule when present.
- `deadlineAt` is never fabricated; use null when unknown.

Source and client:

- Provide a resolvable `sourceId`, or a non-empty `sourceName` that matches
  exactly one `sources[].name`. If neither condition holds, validation fails
  rather than importing an opportunity with a silently dropped source.
- `clientOrgId`, when present, must resolve to `organizations[].orgId`.
- `sourceRef` is the agency tender/reference number used by the dedupe key.

Organization links:

- `organizations` is optional. Each entry needs a resolvable `orgId` and a valid
  `role` (`org_type` enum); `note` and `confidence` (0–1) are optional.
- Each link becomes one `om_opportunity_organizations` row keyed by
  `(opportunity_id, org_id, role)`.

Optional schema-aligned fields accepted on an opportunity:
`publishedAt`, `fxRateDate`, `fieldConfidence` (JSON object), `reviewedBy`
(UUID), `reviewedAt`, `sourceDocumentId` (UUID) and `ownerTeam`. They are
validated and emitted when present. `lastSeenAt` is accepted and validated but
the SQL always sets `last_seen_at = now()` rather than trusting it.

Mode fields:

- `isSample` (boolean) is required.
- `visibility` is required.
- `reviewStatus` is required: `auto`, `pending_review`, `reviewed`, `rejected`.

### 3.5 `presence[]`

| Field | Required | Rule |
|---|---|---|
| `presenceId` | yes | String, unique. |
| `orgId` | yes | Must resolve to `organizations[].orgId`. |
| `countryCode` | yes | Must resolve to `countries[].countryCode`. |
| `role` | yes | `org_type` enum. |
| `strength` | yes | `dominant`, `active`, `emerging`, `watch`. |
| `note` | no | String or null. |
| `sourceId` | no | Must resolve to `sources[].sourceId` when present. |
| `confidence` | no | Number 0–1 or null. |
| `validFrom`, `validTo` | no | ISO date or null. |
| `visibility` | yes | `public`, `internal`, `partner`. |

The SQL key is `(org_id, country_code, role)`.

### 3.6 `intel[]`

| Field | Required | Rule |
|---|---|---|
| `intelId` | yes | String, unique. |
| `countryCode` | yes | Must resolve to `countries[].countryCode`. |
| `intelType` | yes | One of the eleven deployed `om_intel_type` values. |
| `title` | yes | Non-empty string. |
| `bodyMd` | yes | String (may be empty). |
| `orgId`, `opportunityId` | no | Must resolve when present. |
| `sourceName`, `sourceUrl` | no | String or null. |
| `sourceId` | no | Optional explicit source reference; must resolve. |
| `confidence` | no | Number 0–1 or null. |
| `validFrom`, `validTo` | no | ISO date or null. |
| `visibility` | yes | `public`, `internal`, `partner`. |
| `reviewStatus` | no | Defaults to `auto` in SQL. |

`sourceId` is not part of the frozen `MarketIntelCard` type. If it is absent,
the emitter resolves `source_id` by exact `sourceName` match when that match is
unique; otherwise it writes null. Opportunities use the same unique-name
resolution, but validation requires a resolvable source (sourceId or one
unique sourceName) so the source is never silently lost. Add new knowledge
types as `intel_type` enum values, not columns.

---

## 4. Modes

| Mode | `isSample` | `visibility` | `reviewStatus` |
|---|---|---|---|
| `seed` (default) | Must be `true` for every opportunity. | Must be `public` for every row in every table. | Validated and emitted as-is; `auto`/`reviewed` are the useful values because `om_map_index` excludes `pending_review`/`rejected`. |
| `production` | Must be `false` for every opportunity. | `public`, `internal` or `partner`. | Validated and emitted as-is (never silently changed). A public row with `pending_review`/`rejected` is reported as a warning because it will not reach `om_map_index` until reviewed. |

Seed mode is a public prototype bundle: it rejects non-public rows and
non-sample opportunities. Use production mode for real data.

---

## 5. Validation summary

The CLI reports every problem with the table, row index and, for opportunities,
the `publicRef` (for example
`opportunities[3] OH-OPP-2026-0004 (valueAmount/valueCurrency): ...`).

Checks include:

- `publicRef` format and uniqueness;
- `countryCode` resolution and `isoNumeric` presence/format;
- location-confidence invariants and lat/lon ranges;
- all deployed enum values;
- `valueAmount`/`valueCurrency` pairing and finite numbers;
- `updatedAt`, `deadlineAt`, `publishedAt` and other dates parsing;
- source, organization, presence, intel and opportunity reference resolution;
- duplicate `publicRef`, `dedupe_key`, IDs and natural-key candidates;
- production-mode sample rejection and seed-mode public/sample requirements.

The report contains counts for `countries`, `sources`, `organizations`,
`opportunities`, `opportunity_organizations`, `presence` and `intel`.

---

## 6. Derived fields

### 6.1 `title_norm`

Unicode NFKC normalization, trim, collapse internal whitespace (`\s+`) to one
space, then lowercase. CJK characters are preserved; no transliteration or
punctuation stripping is performed.

Example:

```
"  湛江湾   OBN  三维地震采集 " -> "湛江湾 obn 三维地震采集"
```

### 6.2 `dedupe_key`

Lowercase SHA-256 hex digest.

With `sourceRef`:

```
sha256(sourceId + ":" + sourceRef)
```

Without `sourceRef`:

```
sha256(clientOrgId + ":" + titleNorm + ":" + deadlineDateOrNoDeadline)
```

Fixed conventions:

- A missing/null `sourceId` or `clientOrgId` is the literal string `null`.
- A missing/null/empty `deadlineAt` is `no-deadline`.
- `deadlineDateOrNoDeadline` is the calendar date written in an ISO timestamp
  (the first `YYYY-MM-DD` characters, so an offset timestamp keeps its local
  date), falling back to the UTC date, then to `no-deadline`.
- The input is UTF-8; the digest is lowercase hex.

The dedupe key uses the identifiers **as written in the bundle**. Production
bundles should therefore use the real database UUIDs for `sourceId` and
`clientOrgId` if another tool must reproduce the key. Seed bundles may use
logical IDs; the SQL emitter maps those to deterministic UUIDs (see §7.3), and
the dedupe key remains stable for that bundle.

---

## 7. Payloads

### 7.1 Normalized JSON (`--emit json`)

The output is the input bundle with `title_norm` and `dedupe_key` added to each
opportunity. Other rows and fields are unchanged. Pretty-printed with two-space
indentation.

### 7.2 SQL (`--emit sql`)

The output is one idempotent `insert ... on conflict ... do update` file in
dependency order:

1. `om_countries`
2. `om_sources`
3. `om_organizations`
4. `om_opportunities`
5. `om_opportunity_organizations`
6. `om_organization_presence`
7. `om_market_intel`

It is wrapped in `begin; ... commit;`. It contains data only; no credentials,
environment values or API keys. It does not delete rows.

Conflict targets:

| Table | Conflict target | Notes |
|---|---|---|
| `om_countries` | `country_code` | `updated_at = now()`. |
| `om_sources` | `source_id` | Upsert by ID; natural-key duplicates are reported, not merged. |
| `om_organizations` | `org_id` | `updated_at = now()`. |
| `om_opportunities` | `public_ref` | `opportunity_id` is not rewritten; `last_seen_at = now()`. |
| `om_opportunity_organizations` | `(opportunity_id, org_id, role)` | Opportunity resolved from `public_ref`. |
| `om_organization_presence` | `(org_id, country_code, role)` | `presence_id` is not rewritten. |
| `om_market_intel` | `intel_id` | `updated_at = now()`. |

### 7.3 IDs in SQL

- A valid UUID in the bundle is preserved.
- A non-UUID logical ID is mapped to a deterministic UUID derived from
  `sha256("<kind>:<logicalId>")`, with RFC 4122 version/variant bits set. The
  kinds are `country` (not used for IDs), `source`, `organization`, `presence`,
  `intel` and `opportunity`.
- `om_opportunities.opportunity_id` is derived from `public_ref` (the stable,
  unique key), so re-importing the same public reference is idempotent even if
  the bundle's logical `opportunityId` changes. Child rows resolve the
  opportunity through `public_ref`.

Because the conflict target for opportunities is `public_ref`, a pre-existing
row with the same reference keeps its existing `opportunity_id`. The generated
file is intended for an empty or consistent database; it does not attempt to
repair an ID mismatch created by another importer.

---

## 8. Executing the SQL

1. Validate and emit:

   ```bash
   node scripts/import-opportunity-map.mjs \
     --input data/om-bundle.json --mode production --emit sql --out data/om-import.sql
   ```

2. Review the report and the SQL file. Confirm the mode, counts, warnings and
   duplicate candidates.
3. Execute it with one of:
   - the Supabase SQL editor (paste the file and run);
   - the Supabase CLI (`supabase db execute --file data/om-import.sql`, subject
     to your CLI version/project setup);
   - a future Edge Function that performs the same validated upserts.
4. After execution, run the verification queries from data contract §6, item 8:
   counts per table, orphan checks, location-rule violations, duplicate
   `dedupe_key`, and unexpected public sample rows in a real-data build.

The importer never runs these steps itself.

---

## 9. Minimal example

```json
{
  "countries": [
    {
      "countryCode": "CN",
      "isoNumeric": "156",
      "nameZh": "中国",
      "nameEn": "China",
      "region": "东亚",
      "marketStage": "core",
      "summaryZh": "核心市场。",
      "centroidLat": 35,
      "centroidLon": 104,
      "visibility": "public"
    }
  ],
  "sources": [
    {
      "sourceId": "src-internal",
      "sourceType": "internal",
      "name": "内部机会地图",
      "visibility": "public"
    }
  ],
  "organizations": [
    {
      "orgId": "org-client",
      "name": "CNOOC",
      "orgType": "client",
      "hqCountryCode": "CN",
      "visibility": "public"
    }
  ],
  "opportunities": [
    {
      "opportunityId": "opp-1",
      "publicRef": "OH-OPP-2026-0001",
      "recordType": "tender",
      "title": "湛江湾 OBN 三维地震采集",
      "countryCode": "CN",
      "lat": 21,
      "lon": 110.4,
      "locationConfidence": "approx",
      "businessCategory": "seismic",
      "serviceTypes": ["OBN"],
      "sizeTier": "M",
      "sizeSource": "estimated",
      "valueAmount": 23000000,
      "valueCurrency": "CNY",
      "valueUsdEst": 3200000,
      "lifecycle": "tender",
      "deadlineAt": "2026-12-16T09:00:00+08:00",
      "clientOrgId": "org-client",
      "sourceId": "src-internal",
      "reviewStatus": "reviewed",
      "isSample": true,
      "visibility": "public",
      "updatedAt": "2026-12-03T10:20:00+08:00",
      "organizations": [{ "orgId": "org-client", "role": "client", "confidence": 0.9 }]
    }
  ],
  "presence": [
    {
      "presenceId": "pres-1",
      "orgId": "org-client",
      "countryCode": "CN",
      "role": "client",
      "strength": "dominant",
      "sourceId": "src-internal",
      "visibility": "public"
    }
  ],
  "intel": [
    {
      "intelId": "intel-1",
      "countryCode": "CN",
      "intelType": "regulation",
      "title": "采购规则",
      "bodyMd": "资格预审重点。",
      "sourceName": "内部机会地图",
      "visibility": "public"
    }
  ]
}
```

---

## 10. Resolved contract ambiguities

1. **Dedupe input IDs**: the formula uses the bundle's `sourceId`/`clientOrgId`
   verbatim (with the fixed `null` fallback). For seed bundles these are logical
   IDs; for production bundles they should be the real UUIDs.
2. **Deadline date**: the key uses the calendar date as written in an ISO
   timestamp, not the database session timezone. This avoids machine-dependent
   keys.
3. **`title_norm` normalization**: NFKC + trim + whitespace collapse + lowercase
   (the contract's trim/case-fold/collapse rule, plus NFKC for stable
   full-width/half-width handling).
4. **Seed scope**: seed mode requires `public` visibility on every table and
   `isSample: true` on every opportunity; production mode rejects samples and
   permits all three visibility values.
5. **Review status**: both modes preserve the bundle's `reviewStatus`; the tool
   never promotes or demotes it. It warns when a public production row would
   be excluded from `om_map_index`.
6. **Intel source resolution**: `MarketIntelCard` has no `sourceId`; the emitter
   resolves `source_id` by a unique exact `sourceName` match, or accepts the
   optional extra `sourceId`, otherwise writes null.
