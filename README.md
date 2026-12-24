# OceanHub

**Current focus · 2026-12-23** — Convergence phases **P0–P5** are live in production (`main`). OceanHub now centers on three top-level public pillars — **Opportunity Map** (root `/`), **Atlas** (`/atlas/`), and **Solutions and Capabilities** (`/capabilities/`) — backed by a whitelisted public market feed (`/market/`), an authenticated personal ITT weekly report (`/itt/`), and strictly isolated internal intelligence layers. Current work is in **P6** (operational cadence, real weekly reporting closure, public source expansion, and legacy route governance). See the [convergence board](tasks/convergence.md), [P6 closure plan](tasks/p6-closure.md), and [governance review](docs/prd/convergence-license-and-ownership.md).

## Product Surfaces

### 1. Opportunity Map (`/` and `/opportunity-map/`)
- **Map-first entry:** Root `/` renders the MapLibre GL JS Opportunity Map (`/opportunity-map/` remains canonical-compatible; the previous landing page is preserved at `/overview/`).
- **Public Market Intelligence (`/market/`):** Whitelisted public read model (`om_public_market_events`) serving editorially reviewed, license-approved events (currently 8 Federal Register BOEM/NMFS region-level notices with no fabricated coordinates). A twice-daily collector (`market-collect.yml`) writes new drafts to a private review repository; nothing is auto-published.
- **Vessel Intelligence (Internal Retention Only):** Timeline UI (24h/7d/**30d default**, gap segmentation, >28-day standby markers) for authorized internal snapshots. The mini AIS database accumulates private history every 2 days (`15 3 */2 * *` UTC, 30-day export window) under an owner personal, non-commercial, internal-retention-only licence — **no redistribution, no public vessel display**. A separate open-data AIS pilot (`Fintraffic Digitraffic`, CC BY 4.0, Finnish waters) accumulates private history every 12 hours without exposing public points.
- **Personal ITT Weekly Report (`/itt/`):** Authenticated, owner-isolated (`om_my_itt_report`) reporting view covering 7-day due, overdue, decision-needed, and missing-deadline items, with a 16:9 frozen presentation mode and strict logout/cache clearing.
- **Internal 3-Layer Intelligence (`?data=supabase`):** Authenticated members access RLS-isolated `oc-intel-*` layers (company events, fleet activity, historical AIS snapshot, regional market opportunities, and tracked ITTs) without leaking any internal data into public builds or APIs.

### 2. Atlas (`/atlas/` and `/europe-atlas/`)
- Topic and region index linking to three interactive European thematic maps (`tz`, `geothermal`, `cee-ukraine`) built with the updated 4-projection / 9-style Map Atlas engine.
- Editorially reviewed Atlas topic briefs (`/atlas/<slug>/`) with schema-validated observations, boundaries, method limits, and source attributions.

### 3. Solutions and Capabilities (`/capabilities/`)
- Problem-oriented search, canonical capability library (`src/data/capabilities.ts`), and editorially reviewed capability topics (`/capabilities/topics/<slug>/`) linked across market events, Atlas briefs, and reference cases.
- **Retained Engineering Sourcing Workflow (`/scope/`, `/respond/`, `/review/`, `/jips/`, `/references/`, `/briefcase/`, `/partners/`):** Full decision-to-evidence scoping, constraint-aware supplier EOI, capability-specific review (`supported | partially-supported | insufficient`), and proposed JIP links remain accessible during the P6 observation window.

## Architecture & Data Boundaries

- **Frontend:** Astro 7 + Tailwind CSS 4 + TypeScript + MapLibre GL JS, deployed as a static site on GitHub Pages (`/OceanHub/`).
- **Backend & Security:** Supabase PostgreSQL + Edge Functions + shared Hao Apps Auth. Privileged writes and admin reviews run inside authenticated Edge Functions / service-role RPCs; no secret keys ship to the browser.
- **Strict Isolation:** Public repository holds only code, reviewed public content, and synthetic test fixtures. Internal KB exports, AIS archives, ITT records, and private bundles live outside the public build (`.private/` is gitignored; private data syncs to a separate private repository). PWA Service Worker (`v1.4.0`) explicitly bypasses caching for `/manage/`, `/review/`, `/itt/`, and `data=supabase|local`.
- **Verification Gates:** Astro type checks, content/theme/sourcing/atlas contract checks, Python AIS offline unit tests, Federal Register collector tests, local PostgreSQL 16 Supabase RLS/migration tests, and Playwright browser contracts run in GitHub Actions CI.

## Development & Verification

```bash
npm ci
npm run dev
npm run ci
```

Key test and verification commands:

```bash
npm run test:convergence
npm run test:opportunity-map
npm run test:intel-map
npm run test:public-market
npm run test:public-market-ui
npm run test:federal-register
npm run test:itt-report
npm run test:atlas-assets
npm run test:atlas-interactive
npm run test:oceanhub-backend
npm run test:supabase-local
python3 -m unittest discover -s tests -p "test_ais*.py" -v
```

## Key Documentation

- **Docs Index:** [`docs/README.md`](docs/README.md) · **Product & Convergence:** [`docs/prd/oceanhub-convergence.md`](docs/prd/oceanhub-convergence.md) · [`tasks/convergence.md`](tasks/convergence.md) · [`tasks/p6-closure.md`](tasks/p6-closure.md)
- **Governance & Licensing:** [`docs/prd/convergence-license-and-ownership.md`](docs/prd/convergence-license-and-ownership.md) · [`docs/prd/convergence-editorial-review.md`](docs/prd/convergence-editorial-review.md)
- **Operations:** [`docs/ops/public-market-collection.md`](docs/ops/public-market-collection.md) · [`docs/ops/ais-opendata-collection.md`](docs/ops/ais-opendata-collection.md) · [`docs/ops/intel-supabase-delivery.md`](docs/ops/intel-supabase-delivery.md) · [`docs/oceanhub-operations.md`](docs/oceanhub-operations.md)
- **Backend Setup:** [`docs/supabase-setup.md`](docs/supabase-setup.md) (`node --env-file-if-exists=.env.local scripts/check-supabase.mjs`)
