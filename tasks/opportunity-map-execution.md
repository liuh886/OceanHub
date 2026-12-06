# Opportunity Map — Execution Plan (v0.1)

Owner: chief architect (this session).
Source of truth: `docs/prd/opportunity-map-prd-v0.1.md`.
Scope of this execution: **M0 + M1 + M2** (frontend v0.1) plus **M3 deployed schema + public live repository**.

## Status — 2026-12-05

| Milestone | Status | Notes |
|---|---|---|
| M0 data contract + skeleton | Done | `types.ts`, `repository.ts`, seed dataset, `/opportunity-map/` route |
| M1 map shell | Done | MapLibre flat map, CARTO basemaps, country fill, clusters, bubbles, theme swap |
| M2 sandbox UX | Done | filters/search/feed/list, country dossier, opportunity detail, URL state, mobile, a11y |
| M3 Supabase schema + public repository | Deployed; adapter committed | 11 tables / 16 enums / RLS / invoker view; live mode via `?data=supabase`, source remains empty until real ingestion |
| S2-A live read path | Done | Live boot reads `om_countries` + `om_map_index` only; country dossier and opportunity detail are on-demand |
| S2-C local private preview | Done | `?data=local` + `npm run preview:bundle` loopback; pending rows visible and labelled; no data deployed |
| M4 auth | Deferred | Login is intentionally deferred; a dedicated agent will own the user system |
| M5 ingest/review | Not started | Needs source formats + owners |

Verification completed:

- `npm run ci`: 0 errors, 0 warnings, 15 pre-existing hints; 23 routes build.
- `npm run test:opportunity-map`: pass (28 opportunities / 25 countries / 3 closing soon; CN + AU dossiers; filter-driven dossier refresh; category and client search; canonical and legacy deep links; Back/forward filter restore; layer toggles; 390 px rail/legend; 3000-point source render; 0 page errors).
- S2-A live contract (same script): pass. The mock records request tables **and query parameters**, asserts live boot requests only `om_countries` + `om_map_index` with `visibility=public`/`is_sample=false`; opening an opportunity requests `om_opportunities`, `om_opportunity_organizations`, `om_organizations`, `om_sources` with public/reviewed/non-sample filters; opening a country requests `om_market_intel` + `om_organization_presence` and excludes internal/pending rows; filter changes reuse the cached dossier base.
- S2-A boot benchmark: a 3000-row mocked index completes boot in **426 ms** (4 bounded 1000-row index pages + one country page), measured to the QA hook so it does not depend on CARTO tiles. The 3000-point source `setData` + two-frame render measured **138 ms**.
- `npm run test:opportunity-map-import`: 32/32 pass, including strict ISO dates, sourceName-only resolution, ambiguous sourceName rejection, sample-in-index exclusion and SQL safety.
- S2-C local private preview: 23 internal opportunities / 15 countries, 19 pending badges, 0 sample badges, 2 closing-soon records, 0 console/page errors. The bundle and SQL remain in git-ignored `.private/itt-extraction/`; no business data is committed or deployed.
- Reviewer blocker fixed: `om_map_index` now exposes `is_sample` and filters samples server-side (`20261205120000_opportunity_map_sample_gate`); the browser also sends `is_sample = eq.false`.
- Existing browser contracts: `test:deployed`, `test:theme`, `test:scoper`, `test:eoi`, `test:jips`, `test:references`, `test:capabilities`, `test:conversion`, `test:review`, `test:briefcase` all pass.
- Visual QA: 1440×900 and 390×844, dark and light themes, no console/page errors.

Performance observations (local preview, CDP throttling):

- Map page assets: ~526 KB gzip (358 KB main JS + 156 KB worker + 25 KB CSS), within the 800 KB gzip budget.
- Typical 4G (10 Mbps, 70 ms): `data-ready` ~1.9–2.0 s.
- Slow 4G (1.6 Mbps, 150 ms): `data-ready` ~4.7 s; the <2 s target is not met on this profile.
- 3000-point synthetic source render: **138 ms** (`setData` + two frames; CARTO tile idle excluded), under the 2 s budget. This validates map rendering, not a 3000-row initial document; the static build still ships 28 full-detail rows.

Known limitations:

- Natural Earth antimeridian rings can show faint seam lines in the outline layer (cosmetic).
- Mobile at zoom 0 shows most, not all, of the Pacific; full-world mobile needs a negative-zoom/basemap check.
- Supabase M3 applied as migration `20261204170552_opportunity_map`; the filename matches remote history. All existing shared application objects left unchanged. Anonymous and ordinary authenticated (non-member) review/visibility checks passed in a rolled-back test transaction. The live database has zero country/opportunity/member records.
- Live mode boots from the lightweight index + country profiles; cost scales with index rows, not with detail/link/intel/presence volume. Opening a panel pays one focused read for that country or opportunity.
- Client-name search degrades in live mode because `om_map_index` carries no client name. Title/ref/country/category search still works; do not restore the old full snapshot to compensate. A server-side search projection is the future fix.
- `om_map_index` now exposes `is_sample` and the new migration `20261205120000_opportunity_map_sample_gate` filters sample rows server-side; the client also sends `is_sample = eq.false`. Apply the new migration before deploying the frontend that sends this filter.
- On-demand panel reads add a short loading state on slow networks. Static mode stays synchronous-compatible; live `openCountry`/`openOpportunity` use request tokens so a stale response cannot overwrite a newer selection. Dossier intel/presence/org reads are cached per country for the page lifetime; filter changes only recompute stats/opportunities.
- Clustered sources need `setData` rather than `setFilter` to keep cluster counts correct; the PRD's setFilter wording applies to unclustered layers. 3000 features measured at 138 ms (`setData` + two frames).
- Offline fallback has no local glyph atlas, so cluster/bubble count labels disappear when the CARTO glyph endpoint is unreachable.

Next: obtain real source-backed data and implement M5 import + review queue; hand the user system to the dedicated auth agent. Keep the bundled prototype explicitly separate. No seed data was copied into the live database.

## Shared contracts (already written, do not edit)

- `src/lib/opportunity-map/types.ts` — domain types, `MapDataset`, `MapViewState`, `FilterState`.
- `src/lib/opportunity-map/repository.ts` — `OpportunityMapRepository` interface.
- `src/lib/opportunity-map/derive.ts` — `deriveDisplayStatus`, `toMapIndex`, formatters.
- `src/lib/opportunity-map/constants.ts` — category/family/lifecycle/stage labels, colors, radii, icon ids.
- `src/lib/opportunity-map/i18n.ts` — all UI copy.

## Workstreams

### WS1 — Data and selectors

Owner: data sub-agent.
Files (only these):
- `src/data/opportunity-map/seed.ts`
- `src/lib/opportunity-map/staticRepository.ts`
- `src/lib/opportunity-map/aggregate.ts`
- `src/lib/opportunity-map/filters.ts`
- `src/lib/opportunity-map/urlState.ts`

Required exports:
- `seedDataset: MapDataset` (all records `visibility: 'public'`, `isSample: true`).
- `createStaticRepository(dataset?: MapDataset): OpportunityMapRepository`.
- `aggregateCountries(dataset, records): Map<string, CountryAggregate>`.
- `computeStats(records): MapStats`.
- `getCountryDossier(dataset, countryCode, records?): CountryDossier | null`.
- `getOpportunityDetail(dataset, publicRef): OpportunityDetail | null`.
- `defaultFilters: FilterState`, `filterRecords(records, filters): MapIndexRecord[]`, `countActiveFilters(filters): number`.
- `readViewState(search: string): Partial<MapViewState>`, `writeViewState(state: MapViewState): string`.

Seed data requirements:
- 20–30 opportunities across ≥12 countries, all 9 categories, all 4 size tiers.
- ≥3 opportunities with `deadlineAt` within 14 days of 2026-12-04 (for `closing_soon`).
- ≥3 with `locationConfidence: 'country'` and `lat/lon: null`.
- Mix of `exact` and `approx` coordinates; mix of lifecycles.
- Country profiles for every country used, plus 3–5 countries with no opportunities (to show `none` stage).
- ≥10 organizations (clients, competitors, partners, regulators) and ≥12 presence rows.
- ≥20 market intel cards covering ≥6 `intelType` values; key countries get ≥4 cards each.
- Every record has `sourceId` pointing at a source, or `sourceName` set. No fabricated tender URLs — use `sourceUrl: null` + `sourceName: '内部机会地图（种子）'`.
- Real examples from the PRD: 湛江湾 OBN, 揭阳风电, 海南海缆, YPF 阿根廷, 安哥拉调查, 荷兰 6/7 风电, UAE 导航定位租赁, USV RAK, 沙特海工, PTTEP CCS, ENI Ravenna CCS, 印尼 Masela CCS, 里海海管, 巴西 pre-salt, 挪威漂浮风电, 英国 CCS, 澳洲海缆, 马来西亚 OBN, 越南风电, 卡塔尔海工, 埃及地中海, 圭亚那深水, 纳米比亚 Orange 盆地, 莫桑比克 LNG 海管, 韩国风电, 日本 CCS, 丹麦风电, 尼日利亚海工.

### WS2 — Map and UI

Owner: frontend sub-agent.
Files (only these):
- `src/pages/opportunity-map.astro`
- `src/components/opportunity-map/OpportunityMap.astro`
- `src/lib/opportunity-map/client.ts`
- `src/lib/opportunity-map/mapStyle.ts`
- `src/lib/opportunity-map/layers.ts`
- `src/lib/opportunity-map/icons.ts`

Rules:
- MapLibre GL JS, flat Mercator, `minZoom: 1`, `maxZoom: 16`, `dragRotate: false`, `pitchWithRotate: false`, `touchPitch: false`.
- Basemap: CARTO Dark Matter (dark) / Positron (light), switch on `data-theme`. Keep URLs configurable in `mapStyle.ts`.
- Country geometry: `world-atlas/countries-110m.json` + `topojson-client`; join by `isoNumeric` to `feature.id` zero-padded to 3 chars.
- Layers: country fill (stage/density/off), country outline, opportunity clusters, opportunity points (SDF icons by family, size by tier, color by lifecycle, opacity by confidence), country bubbles for `country` confidence, selected highlight.
- Use `seedDataset` via `createStaticRepository` (WS1). If WS1 is not ready, code against the interface and import the expected names.
- Use only shared types/constants/i18n/derive. Do not duplicate labels/colors.
- Use `Layout` with `fullBleed` (architect adds the prop).
- Set `#opportunity-map[data-ready="true"]` after map load + first render.
- Theme changes must swap style and re-add data layers without losing state.
- No React/Vue; vanilla TS modules.
- Mobile ≤ 768px: left rail becomes a collapsible bottom sheet; detail panels overlay full width.
- Do not modify `package.json`, `Layout.astro`, nav, CI, or WS1 files.

DOM contract (tests depend on these IDs):

```
#opportunity-map[data-ready]
#om-map
#om-left-rail            #om-rail-toggle
#om-search
#om-filter-categories    button[data-filter-group="category"][data-value]
#om-filter-lifecycles    button[data-filter-group="lifecycle"][data-value]
#om-filter-sizes         button[data-filter-group="size"][data-value]
#om-filter-confidence    button[data-filter-group="confidence"][data-value]
#om-filter-country       option[value]
#om-clear-filters
#om-layer-fill           (select: stage|density|off)
#om-layer-opportunities  (checkbox)
#om-layer-bubbles        (checkbox)
#om-feed                 button[data-public-ref]
#om-list                 button[data-public-ref]
#om-country-list         button[data-country-code]
#om-stat-opportunities
#om-stat-countries
#om-stat-value
#om-stat-closing
#om-country-panel        #om-country-title #om-country-body #om-close-country
#om-opportunity-panel    #om-opportunity-title #om-opportunity-body #om-close-opportunity
#om-tooltip
#om-legend
#om-reset-view
#om-data-badge
#om-map-status
```

Optional test hook: `window.__opportunityMap = { getStats(), selectCountry(code), selectOpportunity(ref), getFilteredCount() }`.

### WS3 — Supabase schema and data contract

Owner: data-platform sub-agent.
Files (only these):
- `supabase/migrations/20261204170552_opportunity_map.sql`
- `docs/prd/opportunity-map-data-contract.md`

Rules:
- Match PRD §7 exactly: enums, `om_countries`, `om_organizations`, `om_organization_presence`, `om_sources`, `om_opportunities`, `om_opportunity_organizations`, `om_market_intel`, `om_opportunity_events`, `om_saved_views`, `om_memberships`, `om_map_features`.
- Add `om_display_status(lifecycle, timestamptz)` function, `om_set_updated_at()` trigger, indexes, `om_map_index` view with `security_invoker = true`.
- Enable RLS; public-read policy for `visibility='public'`; internal-read policy for active memberships; no direct insert/update/delete policies (writes via Edge Function/service role).
- Add table/column comments for the `om_market_intel` extensibility rule.
- Data contract doc: JSON examples for `MapIndexRecord`, `CountryDossier`, `MapDataset`; mapping table from TS fields to SQL columns; rules for location confidence, currency, dedupe, visibility.
- Do not modify application code.

### WS4 — Tests and CI (after WS1+WS2 integrate)

Owner: QA sub-agent.
Files:
- `scripts/test-opportunity-map.mjs`
- `package.json` (add one script)
- `.github/workflows/ci.yml` (add test step + scope regex)

Tests assert:
- page loads, `data-ready="true"`, map canvas exists.
- stats counts match seed totals.
- click `#om-country-list button[data-country-code="CN"]` opens country panel.
- click first `#om-list button[data-public-ref]` opens opportunity panel with matching title.
- toggle a category filter chip changes stats and filtered count.
- search filters the list.
- deep link `?country=CN&opp=<ref>` restores selection.
- no `pageerror`.
- Screenshot on failure to `test-results/opportunity-map.png`.

## Coordination rules

1. Only edit files listed under your workstream. Shared contracts are frozen; request changes through the architect.
2. Do not run `npm install`, `npm run build`, or `npm run ci` (the architect runs integration builds). You may run targeted read-only checks.
3. Do not commit or push.
4. Follow existing code style: no semicolon-heavy formatting beyond repo norm, 2-space indent, named exports, explicit types for public functions.
5. User-facing copy is Chinese-first; data labels come from `constants.ts` / `i18n.ts`.
6. Every visual encoding must have a text equivalent in legend/detail.

## Quality gates (architect runs)

- `npm run ci` — astro check + data checks + build.
- `npm run test:opportunity-map` — new product contract.
- Existing tests: `test:theme`, `test:scoper`, `test:review`, `test:briefcase`.
- Visual QA at 390 / 768 / 1440 widths, dark/light.
- Independent review sub-agent over the full diff.
