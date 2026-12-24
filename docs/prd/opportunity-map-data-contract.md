# Opportunity Map — Data Contract

Status: M3 deployed to the existing shared Supabase project; public live repository implemented in PR #53. No real data has been imported.
Source of truth: [`archive/opportunity-map-prd-v0.1.md`](./archive/opportunity-map-prd-v0.1.md) §7, §9, §13.
Schema migration: [`../../supabase/migrations/20261204170552_opportunity_map.sql`](../../supabase/migrations/20261204170552_opportunity_map.sql).

---

## 1. Boundary

The frontend never reads Supabase tables directly. It reads through the
`OpportunityMapRepository` interface and the domain types in
`src/lib/opportunity-map/types.ts`:

```
UI (Astro + vanilla TS)
  │
  ├── OpportunityMapRepository        ← contract
  │     ├── StaticRepository          ← v0.1: bundled seed
  │     └── SupabaseRepository        ← public live mode: PostgREST + RLS
  │
  └── MapDataset / MapIndexRecord / CountryDossier / ...
        │
        └── Supabase Postgres (om_* tables, om_map_index view, RLS)
```

Rules:

- `MapDataset`, `MapIndexRecord`, `CountryDossier`, `OpportunityDetail`,
  `MarketIntelCard`, `CountryProfile`, `Organization`, `OrganizationPresence`,
  and `SourceRecord` are the only shapes the UI knows.
- Supabase column names are snake_case; the TypeScript contract is camelCase.
  The Supabase adapter owns the mapping. Components must not learn SQL names.
- Static mode still exposes the bundled dataset through `loadDataset()` so
  filtering, search and dossier rendering can stay synchronous. Live mode does
  **not** call `loadDataset()` at boot: `listCountries()` and `listMapIndex()`
  are the only first-paint reads. Country dossiers and opportunity details are
  fetched on demand.
- `visibility` and RLS are the security boundary. Hiding UI is not
  authorization.

The live read path is index-first:

| Phase | Repository call | Tables |
|---|---|---|
| First paint | `listCountries()` | `om_countries` (public, `map_enabled`) |
| First paint | `listMapIndex()` | `om_map_index` (public) |
| Country panel open / filter change | `getCountryDossier(code, records?)` | `om_market_intel`, `om_organization_presence`, `om_organizations`, `om_sources`; stats/opportunities come from the caller's filtered index slice |
| Opportunity panel open / deep link | `getOpportunity(publicRef)` | `om_opportunities`, `om_opportunity_organizations`, `om_organizations`, `om_sources` |

Live mode never requests opportunity detail, links, intel or presence before
the user opens a panel. `getCountryDossier()` reuses the caller-supplied
`records` (the active filter slice) so the open dossier matches the map/list.

Search degradation: `om_map_index` intentionally carries no client name. In
live mode, search matches title, public ref, country code, category label and
country name only. Client-name search remains available in static mode. Do not
fix this by downloading every detail row; if client search becomes a live-mode
requirement, add a searchable server-side projection instead.

Sample rows: `om_map_index` now exposes `is_sample` and the deployed view
filters `is_sample = false` (migration `20261205120000_opportunity_map_sample_gate`).
The browser also sends `is_sample = eq.false` on the index and detail reads as
defence in depth. A production import must still keep sample rows out of the
public live project; detail reads continue to reject sample/unreviewed rows.

---

## 2. JSON examples

### 2.1 One opportunity (`OpportunityDetail`, which extends `MapIndexRecord`)

The first sixteen fields (`opportunityId` through `updatedAt`) are exactly the
`MapIndexRecord` shape returned by `om_map_index`. The remaining fields are
the detail payload fetched by `public_ref`.

```json
{
  "opportunityId": "0f2b9c1e-6a5d-4c7e-9b2a-4d1f8e7a3c10",
  "publicRef": "OH-OPP-2026-0001",
  "recordType": "tender",
  "title": "湛江湾 OBN 三维地震采集",
  "countryCode": "CN",
  "lat": 21.0,
  "lon": 110.4,
  "locationConfidence": "approx",
  "businessCategory": "seismic",
  "sizeTier": "M",
  "lifecycle": "tender",
  "displayStatus": "closing_soon",
  "deadlineAt": "2026-12-15T09:00:00+08:00",
  "valueUsdEst": null,
  "visibility": "public",
  "updatedAt": "2026-12-04T00:00:00Z",
  "summary": "海底节点三维地震采集，用于深水区构造精细成像。",
  "clientName": "CNOOC",
  "clientOrgId": "6d9e2a44-1b3f-4a80-9f1c-2e7b5d0a9c31",
  "offshoreArea": "湛江湾",
  "locationNote": "按湛江湾中心暂标",
  "serviceTypes": ["OBN", "3D seismic"],
  "sizeSource": "estimated",
  "valueAmount": null,
  "valueCurrency": null,
  "deadlineTimezone": "Asia/Shanghai",
  "sourceId": "a1c7e5f2-8d4b-4e6a-b3c9-7f0d2a1e5b88",
  "sourceName": "内部机会地图（种子）",
  "sourceUrl": null,
  "sourceRef": null,
  "parseConfidence": 0.6,
  "reviewStatus": "auto",
  "isSample": true,
  "organizations": [
    {
      "orgId": "6d9e2a44-1b3f-4a80-9f1c-2e7b5d0a9c31",
      "name": "CNOOC",
      "role": "client",
      "note": "招标方",
      "confidence": 0.8
    }
  ]
}
```

`displayStatus` is not stored. It is `closing_soon` when `lifecycle` is
`tender` or `bidding` and `deadlineAt` is in `(now, now + 14 days]`; otherwise
it equals `lifecycle`.

### 2.2 One country dossier (`CountryDossier`)

```json
{
  "country": {
    "countryCode": "CN",
    "isoNumeric": "156",
    "nameZh": "中国",
    "nameEn": "China",
    "region": "东亚",
    "subregion": "东亚",
    "marketStage": "active",
    "summaryZh": "海上油气与海上风电并行，深水地球物理与海工需求稳定。",
    "summaryEn": "Parallel offshore oil and gas and offshore wind demand.",
    "centroidLat": 35.0,
    "centroidLon": 103.0,
    "mapEnabled": true,
    "visibility": "public"
  },
  "stats": {
    "opportunityCount": 1,
    "knownValueUsd": 0,
    "closingSoonCount": 1,
    "categories": {
      "seismic": 1
    }
  },
  "intel": [
    {
      "intelId": "c3f8a1d2-5e6b-4a7c-9d0e-1b2a3c4d5e6f",
      "countryCode": "CN",
      "intelType": "local_content",
      "title": "本地化率要求",
      "bodyMd": "部分海上项目要求一定比例的本地采购与本地服务。",
      "orgId": null,
      "opportunityId": null,
      "sourceName": "内部机会地图（种子）",
      "sourceUrl": null,
      "confidence": 0.7,
      "validFrom": "2026-01-01",
      "validTo": null,
      "visibility": "public"
    }
  ],
  "organizations": [
    {
      "presenceId": "e4b7c2a9-3f1d-4a68-8c5b-9d0e7f2a1b34",
      "orgId": "6d9e2a44-1b3f-4a80-9f1c-2e7b5d0a9c31",
      "countryCode": "CN",
      "role": "client",
      "strength": "dominant",
      "note": "主要海上油气甲方",
      "sourceId": "a1c7e5f2-8d4b-4e6a-b3c9-7f0d2a1e5b88",
      "confidence": 0.8,
      "validFrom": "2026-01-01",
      "validTo": null,
      "visibility": "public",
      "organization": {
        "orgId": "6d9e2a44-1b3f-4a80-9f1c-2e7b5d0a9c31",
        "name": "CNOOC",
        "nameNorm": "cnooc",
        "orgType": "client",
        "hqCountryCode": "CN",
        "website": null,
        "summary": "中国海上油气作业者。",
        "visibility": "public"
      }
    }
  ],
  "opportunities": [
    {
      "opportunityId": "0f2b9c1e-6a5d-4c7e-9b2a-4d1f8e7a3c10",
      "publicRef": "OH-OPP-2026-0001",
      "recordType": "tender",
      "title": "湛江湾 OBN 三维地震采集",
      "countryCode": "CN",
      "lat": 21.0,
      "lon": 110.4,
      "locationConfidence": "approx",
      "businessCategory": "seismic",
      "sizeTier": "M",
      "lifecycle": "tender",
      "displayStatus": "closing_soon",
      "deadlineAt": "2026-12-15T09:00:00+08:00",
      "valueUsdEst": null,
      "visibility": "public",
      "updatedAt": "2026-12-04T00:00:00Z"
    }
  ]
}
```

`stats` are recomputed on the client from the currently filtered records
(`aggregate.ts`). The dossier response is not a stored statistics row.

### 2.3 One market intel card (`MarketIntelCard`)

```json
{
  "intelId": "c3f8a1d2-5e6b-4a7c-9d0e-1b2a3c4d5e6f",
  "countryCode": "SA",
  "intelType": "entry_barrier",
  "title": "本地代理与资质门槛",
  "bodyMd": "部分项目要求本地代理或特定资质，进入前需确认伙伴结构。",
  "orgId": null,
  "opportunityId": null,
  "sourceName": "内部机会地图（种子）",
  "sourceUrl": null,
  "confidence": 0.55,
  "validFrom": "2026-01-01",
  "validTo": null,
  "visibility": "public"
}
```

New knowledge types must be added as `intel_type` enum values, not columns.

### 2.4 `MapDataset` envelope (static mode only)

```json
{
  "countries": [],
  "opportunities": [],
  "organizations": [],
  "presence": [],
  "intel": [],
  "sources": []
}
```

Each array uses `CountryProfile`, `OpportunityDetail`, `Organization`,
`OrganizationPresence`, `MarketIntelCard`, and `SourceRecord` respectively.
This envelope exists only for the bundled seed. Supabase mode composes the
repository methods instead of downloading a whole dataset.

---

## 3. Table mapping

### 3.1 `MapIndexRecord` (`om_map_index` view)

| TypeScript field | SQL source | Notes |
|---|---|---|
| `opportunityId` | `om_opportunities.opportunity_id` | UUID serialized as a string. |
| `publicRef` | `om_opportunities.public_ref` | Unique; deep-link key. |
| `recordType` | `om_opportunities.record_type` | `record_type` enum. |
| `title` | `om_opportunities.title` | Display title. |
| `countryCode` | `om_opportunities.country_code` | ISO alpha-2. |
| `lat` | `om_opportunities.lat` | Null when confidence is `country`. |
| `lon` | `om_opportunities.lon` | Null when confidence is `country`. |
| `locationConfidence` | `om_opportunities.location_confidence` | `exact` / `approx` / `country`. |
| `businessCategory` | `om_opportunities.business_category` | Nine-value enum. |
| `sizeTier` | `om_opportunities.size_tier` | Null when unknown. |
| `lifecycle` | `om_opportunities.lifecycle` | Stored. |
| `displayStatus` | `om_display_status(lifecycle, deadline_at)` | Derived in the view; never a column. |
| `deadlineAt` | `om_opportunities.deadline_at` | ISO timestamp or null. |
| `valueUsdEst` | `om_opportunities.value_usd_est` | Null means unknown, not zero. |
| `visibility` | `om_opportunities.visibility` | RLS also filters rows. |
| `updatedAt` | `om_opportunities.updated_at` | ISO timestamp. |

The view is `security_invoker = true`, so the caller's `om_opportunities`
RLS policy applies.

### 3.2 `OpportunityDetail` (base columns + joins)

| TypeScript field | SQL source | Notes |
|---|---|---|
| all `MapIndexRecord` fields | as above | Fetched from `om_opportunities` (not the view) plus `om_display_status`. |
| `summary` | `om_opportunities.summary` | One-line scope. |
| `clientName` | `om_organizations.name` via `client_org_id` | Derived by join, not stored on the opportunity. |
| `clientOrgId` | `om_opportunities.client_org_id` | Nullable FK. |
| `offshoreArea` | `om_opportunities.offshore_area` | Free text in v0.1; no polygon. |
| `locationNote` | `om_opportunities.location_note` | Basis for `approx`. |
| `serviceTypes` | `om_opportunities.service_types` | `text[]`. |
| `sizeSource` | `om_opportunities.size_source` | `published` / `estimated` / `unknown`. |
| `valueAmount` | `om_opportunities.value_amount` | Original currency. |
| `valueCurrency` | `om_opportunities.value_currency` | ISO 4217. |
| `deadlineTimezone` | `om_opportunities.deadline_timezone` | Original timezone, e.g. `Asia/Riyadh`. |
| `sourceId` | `om_opportunities.source_id` | Nullable FK. |
| `sourceName` | `om_sources.name` via `source_id` | Fallback for seeds: `内部机会地图（种子）`. |
| `sourceUrl` | `om_opportunities.source_url` | Null for internal-only leads. Never fabricated. |
| `sourceRef` | `om_opportunities.source_ref` | Agency tender/reference number. |
| `parseConfidence` | `om_opportunities.parse_confidence` | 0–1. |
| `reviewStatus` | `om_opportunities.review_status` | `auto` / `pending_review` / `reviewed` / `rejected`. |
| `isSample` | `om_opportunities.is_sample` | UI must label sample rows. |
| `organizations` | `om_opportunity_organizations` joined to `om_organizations` | `orgId`, `name`, `role`, `note`, `confidence`. |

### 3.3 `CountryProfile` (`om_countries`)

| TypeScript field | SQL column |
|---|---|
| `countryCode` | `country_code` |
| `isoNumeric` | `iso_numeric` (unique, zero-padded 3 chars) |
| `nameZh` | `name_zh` |
| `nameEn` | `name_en` |
| `region` | `region` |
| `subregion` | `subregion` |
| `marketStage` | `market_stage` |
| `summaryZh` | `summary_zh` |
| `summaryEn` | `summary_en` |
| `centroidLat` | `centroid_lat` |
| `centroidLon` | `centroid_lon` |
| `mapEnabled` | `map_enabled` |
| `visibility` | `visibility` |

### 3.4 `Organization` (`om_organizations`)

| TypeScript field | SQL column |
|---|---|
| `orgId` | `org_id` |
| `name` | `name` |
| `nameNorm` | `name_norm` |
| `orgType` | `org_type` |
| `hqCountryCode` | `hq_country_code` |
| `website` | `website` |
| `summary` | `summary` |
| `visibility` | `visibility` |

### 3.5 `OrganizationPresence` (`om_organization_presence`)

| TypeScript field | SQL column |
|---|---|
| `presenceId` | `presence_id` |
| `orgId` | `org_id` |
| `countryCode` | `country_code` |
| `role` | `role` |
| `strength` | `strength` |
| `note` | `note` |
| `sourceId` | `source_id` |
| `confidence` | `confidence` |
| `validFrom` | `valid_from` |
| `validTo` | `valid_to` |
| `visibility` | `visibility` |

`OrganizationPresenceWithOrg` adds the embedded `organization` object from the
`om_organizations` join.

### 3.6 `MarketIntelCard` (`om_market_intel`)

| TypeScript field | SQL column / source |
|---|---|
| `intelId` | `intel_id` |
| `countryCode` | `country_code` |
| `intelType` | `intel_type` |
| `title` | `title` |
| `bodyMd` | `body_md` |
| `orgId` | `org_id` |
| `opportunityId` | `opportunity_id` |
| `sourceName` | `om_sources.name` via `source_id` |
| `sourceUrl` | `source_url` |
| `confidence` | `confidence` |
| `validFrom` | `valid_from` |
| `validTo` | `valid_to` |
| `visibility` | `visibility` |

### 3.7 `SourceRecord` (`om_sources`)

| TypeScript field | SQL column |
|---|---|
| `sourceId` | `source_id` |
| `sourceType` | `source_type` |
| `name` | `name` |
| `url` | `url` |
| `publisher` | `publisher` |
| `licenseNote` | `license_note` |
| `reliability` | `reliability` |
| `visibility` | `visibility` |

### 3.8 `MapDataset`

| TypeScript field | SQL table(s) |
|---|---|
| `countries` | `om_countries` |
| `opportunities` | `om_opportunities` + `om_opportunity_organizations` |
| `organizations` | `om_organizations` |
| `presence` | `om_organization_presence` |
| `intel` | `om_market_intel` |
| `sources` | `om_sources` |

`MapDataset` is the static v0.1 shape. It is not required from Supabase.

---

## 4. Rules

### 4.1 Location confidence

- `exact`: both `lat` and `lon` are present; the map draws a point at full
  opacity.
- `approx`: both `lat` and `lon` are present; the map draws a point at reduced
  opacity (0.72) and the detail panel shows `locationNote`.
- `country`: `lat` and `lon` must both be `null`. The map draws a country
  bubble at `om_countries.centroid_lat/centroid_lon`; it never invents a point.
- The database enforces the rule with
  `om_opportunities_location_confidence_chk`. Lat/lon ranges are also checked.
- When converting a seed record to `location_confidence = 'country'`, set
  `lat` and `lon` to `null`; do not keep a centroid as a point.

### 4.2 Currency and value

- `value_amount` + `value_currency` represent a disclosed amount in its
  original currency.
- `value_usd_est` is a separately estimated USD value used for map
  aggregation. Pair it with `fx_rate_date`; set `size_source = 'estimated'`
  when the size tier is derived from the estimate.
- Unknown is `null` everywhere. Never encode unknown as `0`.
- The UI renders null as `未披露`, not as a zero value.
- A `value_currency` without `value_amount` (or the reverse) is a data error;
  the importer should reject it.

### 4.3 Dedupe key

`dedupe_key` is computed by the importer/Edge Function before insert. It is
`text not null unique`, so a missing key cannot bypass uniqueness through
SQL `NULL` semantics.

```
with source_ref:
  sha256(source_id::text || ':' || source_ref)

without source_ref:
  sha256(
    client_org_id::text || ':' ||
    title_norm || ':' ||
    coalesce(deadline_at::date::text, 'no-deadline')
  )
```

Both `source_id` and `client_org_id` are used even when null; use the literal
string `'null'` (or another fixed convention) so the input is unambiguous.
Normalize `title_norm` consistently (trim, case-fold, collapse whitespace)
before hashing. Store the lowercase hex digest.

### 4.4 Visibility

- `public`: safe for the anonymous GitHub Pages build and anonymous PostgREST
  reads.
- `internal`: active members only (`admin`, `analyst`, `viewer`).
- `partner`: reserved. The schema stores it, but no partner RLS policy is
  enabled until scoping is designed.
- Every content table carries `visibility`. RLS is the enforcement point;
  row filtering in the UI is only a convenience.
- The base `om_opportunities` and `om_market_intel` policies also require
  `review_status in ('auto','reviewed')`, so a `pending_review` row is not
  readable through PostgREST even if its `visibility` is `public`. The map
  index view is not the only gate.
- `om_opportunities` is column-granted to `anon`/`authenticated`; internal
  columns (`dedupe_key`, `title_norm`, `field_confidence`, `owner_team`,
  `source_document_id`, `reviewed_by`) are not selectable through the API.
- Seed data shipped with the public site must be `visibility = 'public'`.
- `om_saved_views` and `om_memberships` are user-scoped rather than
  visibility-scoped.

### 4.5 Lifecycle vs display status

- `lifecycle` is stored once and is one of `watch`, `identified`, `tender`,
  `bidding`, `submitted`, `awarded`, `closed`, `cancelled`.
- `closing_soon` is not a lifecycle and is never stored.
- `om_display_status(lifecycle, deadline_at)` returns `closing_soon` when:
  `lifecycle in ('tender', 'bidding')`, `deadline_at > now()`, and
  `deadline_at <= now() + interval '14 days'`.
- Otherwise it returns `lifecycle::text`.
- The frontend `deriveDisplayStatus` mirrors this rule so static and Supabase
  modes agree. If the 14-day window changes, change both places.
- `closing_soon` is included in the filter vocabulary (`FilterState.lifecycles`
  accepts `DisplayStatus`), but the filter is applied on the derived value.

### 4.6 `is_sample`

- `true` means prototype/seed data. The UI must show the sample-data badge
  and must not present it as a real tender.
- Public seed rows are `visibility = 'public'` and `is_sample = true`.
- Real imported rows are `is_sample = false`.
- Do not silently mix sample and real rows in the same public build without a
  visible marker; the acceptance criteria require the sample label.
- `om_map_index` exposes `is_sample` and filters `is_sample = false` in the
  view (migration `20261205120000_opportunity_map_sample_gate`). The client
  additionally sends `is_sample = eq.false` on index and detail reads. A
  live-data build must still keep public sample rows out of the database; the
  detail endpoint filters `is_sample = eq.false` as well.

### 4.7 Other invariants

- `public_ref` format is `OH-OPP-YYYY-NNNN`, unique and stable. It is the deep
  link key (`?opp=...`).
- `review_status` moves `auto → pending_review → reviewed | rejected`; only
  `auto` or `reviewed` rows are exposed by `om_map_index`. `pending_review`
  and `rejected` rows are in the database but do not reach the map.
- New opportunity rows default to `review_status = 'pending_review'`. An
  importer that intentionally publishes a seed row sets `auto` (pre-validated)
  or `reviewed` (human-checked). This keeps unreviewed real data off the map.
- `confidence`, `parse_confidence`, and `field_confidence` values are 0–1.
  `field_confidence` is a JSON object keyed by field name.
- `source_name` is derived from `source_id → om_sources.name`. When there is
  no source row, static seeds use `内部机会地图（种子）`. Internal leads keep
  `source_url = null`; no fabricated URLs.
- `deadline_at` is null when the deadline is unknown. Do not substitute a
  guessed date. Keep `deadline_timezone` as the original source timezone.
- `om_opportunity_events.event_type` is free text in v0.1 but should use
  `created`, `updated`, `lifecycle_changed`, `reviewed`, or
  `visibility_changed`.

---

## 5. Switching the frontend from static to Supabase

- Default: bundled sample data; use the rail's **实时数据** link or `?data=supabase` for the public database. `?data=static` returns to the sample map. The mode parameter survives filters and deep links.
- Build default: `PUBLIC_OM_DATA_SOURCE=static|supabase`. Override the existing browser-safe project configuration with `PUBLIC_OM_SUPABASE_URL` and `PUBLIC_OM_SUPABASE_PUBLISHABLE_KEY`. Never supply a service-role/secret key.
- `createSupabaseRepository()` uses the publishable key in the `apikey` header and explicit REST selects. Only public rows are requested. First paint reads `om_countries` and `om_map_index`; a country dossier or opportunity detail is fetched only when its panel opens (or a deep link restores it). Source and organization names are resolved from visible metadata on that on-demand read.
- Every read is paginated by stable order (1,000 rows/page, 10,000 rows/table limit). Country profiles and the map index are cached for the page lifetime; dossier/detail reads are not cached across panels. Missing map-enabled country centroids/ISO identifiers are errors, not invented coordinates.
- Live boot also drops index rows whose `country_code` has no public map-enabled profile, matching the previous snapshot intersection. `loadDataset()` remains implemented for compatibility but is not part of the live boot path.
- Local private preview: `?data=local&bundle=http://127.0.0.1:8787/opportunity-bundle.json` loads a local `MapDataset` with pending rows included. Run `npm run preview:bundle` and keep it on loopback; the server exposes only the bundle file. This mode is not deployed and is not an auth boundary — see `docs/prd/archive/opportunity-map-local-preview.md`.
- A successful empty result shows “暂无公开商机”; failed requests show “读取失败”. No automatic seed fallback. The static dataset is never written into Supabase.
- Auth and service-side ingestion/review remain separate workstreams. For real ingestion, prepare source-backed country profiles, organizations/sources and opportunities, set unreviewed items to `pending_review`, and only publish rows explicitly reviewed for public visibility.

---

## 6. Seed import expectations (CSV/JSON → tables)

The importer runs with the service role (CLI or Edge Function), never in the
browser. It should be idempotent.

1. Read a normalized JSON bundle matching `MapDataset`, or one CSV per table.
2. Validate before writing:
   - enum values exist in the database enums;
   - `lat`/`lon` satisfy the location-confidence rule;
   - lat/lon ranges;
   - `value_amount` and `value_currency` are both present or both null;
   - `public_ref` matches the expected format;
   - `is_sample` is explicit.
3. Compute `title_norm` and `dedupe_key` for every opportunity.
4. Upsert in dependency order:
   1. `om_countries` (key: `country_code`, also unique `iso_numeric`)
   2. `om_sources` (natural key: `source_type` + `name`)
   3. `om_organizations` (natural key: `name_norm` + `org_type`)
   4. `om_opportunities` (key: `public_ref`; conflict target should not
      rewrite `dedupe_key` blindly — detect duplicates first)
   5. `om_opportunity_organizations` (key: opportunity + org + role)
   6. `om_organization_presence` (key: org + country + role)
   7. `om_market_intel` (stable `intel_id` or a documented natural key)
   8. `om_opportunity_events` (append-only; do not upsert over history)
5. Use `on conflict do update` for dimensions and opportunities, and
   `on conflict do nothing` for append-only events.
6. Do not delete rows during import. Report conflicts and rejected rows
   instead.
7. Seed/prototype imports set `visibility = 'public'`, `is_sample = true`, and
   `review_status = 'auto'` (or `reviewed` if human-checked); otherwise the row
   stays out of `om_map_index`. Production imports set `is_sample = false`,
   the intended visibility, and `review_status = 'pending_review'` until a
   reviewer accepts it.
8. After import, run a verification query: counts per table, orphan checks,
   rows violating the location rule, duplicate `dedupe_key`, and sample rows
   accidentally marked public in a real-data build.

---

## 7. PostgREST, keys, and RLS behavior

- The browser may use only the Supabase **publishable/anon** key. It is safe
  to ship because RLS decides row access.
- The **service-role** key bypasses RLS. It must never appear in the Astro
  bundle, a public env var, a client module, or a Git commit. It lives only in
  Edge Function secrets and operator tooling.
- All `om_*` tables have RLS enabled. Tables with no matching policy deny
  access. Content tables expose only `public` reads to `anon`; internal reads
  require an authenticated active membership. Both paths additionally require
  `review_status in ('auto','reviewed')`.
- `om_opportunities` has column-level grants, not table-level grants. A
  `select=*` request returns only the map-index/detail contract columns; the
  dedupe key, owner team, field confidence, raw document id and reviewer id
  stay internal.
- `om_map_index` uses `security_invoker = true`, so querying the view is
  equivalent to querying `om_opportunities` as the caller. An anonymous
  caller sees only public rows.
- `om_saved_views` is owner-only for select/insert/update/delete. No shared
  views yet, even if `is_shared` is true.
- `om_memberships` allows a user to read their own row. Active admins can
  read and manage all rows through `om_private.is_admin()`, a `security definer`
  function with `search_path = public, pg_temp`.
- No INSERT/UPDATE/DELETE policies exist on content tables. Writes go through
  Edge Functions using the service role, including parser imports and review
  actions. Direct browser writes are denied.
- Partner visibility (`visibility = 'partner'`) is stored but not readable by
  any policy until the v0.3 scoping model is designed. The commented template
  in the migration is documentation, not an active policy.
- Realtime is not used. If it is added later, it must respect the same RLS
  rules and must not broadcast internal rows to public channels.

---

## 8. Ambiguities resolved in the schema draft

1. **`processing` category**: omitted. The PRD decision is nine categories
   without `processing`; adding it later is `ALTER TYPE ... ADD VALUE`.
2. **Link table visibility**: `om_opportunity_organizations` has no
   `visibility` column in the PRD. Read policies derive access from both the
   parent opportunity and the organization, so a public opportunity cannot
   leak an internal organization link.
3. **Event visibility**: `om_opportunity_events` has no `visibility` column.
   It is internal-only, and access derives from the parent opportunity's
   `public`/`internal` visibility. There is no public event read policy.
4. **Partner policy**: intentionally commented out. Storing
   `visibility = 'partner'` is safe because no policy grants access to it.
5. **`clientName` / `sourceName`**: not stored on `om_opportunities`. They are
   joins (`client_org_id → om_organizations.name`,
   `source_id → om_sources.name`). Static seeds keep denormalized copies.
6. **`hq_country_code`**: the PRD calls it a country code but does not list a
   FK. The draft adds `references om_countries(country_code) on delete set
   null`, which is the expected integrity behavior.
7. **Missing audit columns**: `om_sources`, `om_organization_presence`,
   `om_opportunity_organizations`, `om_opportunity_events`,
   `om_saved_views`, and `om_memberships` have no `updated_at` in the PRD, so
   they do not get the `om_set_updated_at` trigger.
8. **`dedupe_key` nullability**: the PRD only says unique. The draft makes it
   `not null` to preserve uniqueness (SQL unique constraints allow multiple
   NULLs).
9. **`reviewed_by` / `actor`**: left as plain `uuid` without an
   `auth.users` FK so batch/system actors can be recorded. `saved_views` and
   `memberships` do have explicit `auth.users(id)` FKs.
10. **`display_status`**: derived at read time in `om_map_index`; it is not a
    column and is not part of `lifecycle`.
11. **`map_enabled` and `visibility`**: both default to map-safe behavior
    (`true` / `internal`). Public seed import must explicitly set
    `visibility = 'public'`.
12. **`om_market_intel` extensibility**: new knowledge types are enum values,
    not columns; the migration comment records this rule.
13. **`jv` organization role**: the PRD's
    `om_opportunity_organizations.role` note mentions `jv`, but the `org_type`
    enum and the frozen TypeScript `OrgType` do not include it. The schema
    keeps the PRD enum exactly; use `partner` for joint-venture links in v0.1.
    If `jv` is required later, add it to the enum and the shared TS contract
    together.
