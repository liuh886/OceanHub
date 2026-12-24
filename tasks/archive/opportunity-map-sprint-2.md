# Opportunity Map — Sprint 2 Plan

Owner: product/architect (this session)
Date: 2026-12-05
Base: PR #53 (`feat/opportunity-map-v0.1`, head `ce823c2`)
Sprint goal: **make live mode scale to real data, and make real data enterable.**

## Why this order

The v0.1 sandbox and the deployed Supabase schema are in place. Live mode currently
loads a full paginated snapshot (all opportunity details, links, intel) at boot. That
works while the live database is empty, but it contradicts the PRD's first-paint
budget and will become the bottleneck as soon as real opportunities arrive. Fixing the
read path before data volume grows is cheaper than refactoring after ingestion.

In parallel, the live database has zero rows and no import path. A deterministic
JSON import + validation tool is the next prerequisite for the business team to load
real market data without hand-editing SQL.

## Workstreams

### S2-A — Live-mode read path (P0)

Goal: first paint reads only the lightweight index and country profiles; country
dossier and opportunity detail are fetched on demand.

Acceptance:

- Live boot requests `om_map_index` + `om_countries` only (no `om_opportunities`,
  links, intel, presence at first paint).
- Clicking an opportunity fetches `om_opportunities` + its links/source on demand.
- Clicking a country fetches its intel + presence on demand.
- No silent fallback to seed data; empty/failure states unchanged.
- Static mode behavior and all existing tests unchanged.
- Mocked 3000-row index boot remains within the 2 s interaction budget.

Files: `supabaseRepository.ts`, `repository.ts`, `staticRepository.ts`,
`client.ts`, `aggregate.ts` (export stats helper if needed),
`scripts/test-opportunity-map.mjs`, data contract, execution plan.

### S2-B — Import + validation tool (P1)

Goal: a dependency-free Node CLI that validates a normalized data bundle, computes
`title_norm` / `dedupe_key`, and emits a dry-run report plus SQL/JSON payloads.

Acceptance:

- Rejects broken location confidence, currency pairs, duplicate public refs,
  unknown countries/orgs/sources, invalid enums, and sample rows in production mode.
- Reports counts, errors and duplicate candidates without writing to the database.
- Never reads or logs a service-role key; no network calls in tests.
- Fixture tests pass; documented input format for the business team.

Files: `scripts/import-opportunity-map.mjs`, its Node test,
`docs/prd/opportunity-map-import-format.md`, `package.json`, CI wiring.

## Sequence and pacing

| Step | Work | Parallel? | Gate |
|---|---|---|---|
| 1 | S2-A live read path + S2-B import tool | Yes, disjoint files | Agent self-checks |
| 2 | Architect integration: type-check, build, static + live tests | No | `npm run ci` + `test:opportunity-map` |
| 3 | Independent review of the diff | No | No blockers/high findings |
| 4 | Visual QA: live empty/populated, static, mobile, light/dark | No | No console errors |
| 5 | Update PR #53 (only after user confirmation) | No | CI green |

Ideal effort: S2-A 2–3 days, S2-B 1–2 days, integration/review 0.5–1 day.

## Explicitly out of scope

- User system / login (deferred to the dedicated agent).
- Parser / automated portal ingestion (M5 later; import tool first).
- Auth-gated internal/partner data.
- UX polish (antimeridian seams, offline glyph atlas, full-Pacific mobile).
- Merging or deploying the PR.

## Risks

- S2-A touches the client boot and panel lifecycle; async panel reads introduce race
  conditions. Use request tokens and keep static mode synchronous-compatible.
- Search by client name in live mode depends on detail data; if it is not available
  at boot, document the degradation rather than shipping a full snapshot.
- S2-B's SQL emitter must match the deployed migration's column/enum names exactly;
  keep the contract doc as the single source of truth.
