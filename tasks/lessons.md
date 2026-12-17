# Engineering Lessons Learned

## PR #51: Multi-Archetype Scoper & Constraint-Aware Sourcing Hardening

### 1. Zero Backwards-Compatibility Tolerance in Greenfield/Evolving Architectures
- **Pattern**: When transitioning from a 2-tuple key (`stage:focus`) to a 3-tuple canonical key (`archetype:stage:focus`), adding fallback lookups or dual-key storage weakens architectural guarantees and creates phantom data bugs.
- **Rule**: Never keep backwards-compatibility bridges or fallback keys when the underlying model is upgraded. Upgrade all consumers to the canonical format in one atomic refactor and remove legacy fallbacks immediately.

### 2. Strict Frontend Data Boundary Adherence
- **Pattern**: Accumulating dozens of combinations into a single inlined JSON payload degrades initial page load performance and violates payload boundaries.
- **Rule**: Enforce a strict threshold (≤ 50 combinations) for inlined page state. Non-default domains and large matrices must be statically bundled and fetched on-demand with service worker runtime caching (`staleWhileRevalidate`).

### 3. Semantic Honesty & Avoiding Unfinished Stubs
- **Pattern**: Leaving phantom classification tiers (e.g. `desirable`) or unexposed procurement parameters (`localContentPercentage`, deadlines) creates misleading UI/UX and misleading PR descriptions.
- **Rule**: If a tier or parameter is not actively sourced, validated, and rendered in the UI, do not leave it in the codebase as a "placeholder for the future". Keep the data model 100% faithful to the current product capabilities.

### 4. CI Contract Synchronization as a Release Gate
- **Pattern**: Changing UI output structure (e.g., Markdown formatting) without updating test assertions causes CI failures; adding new test suites (e.g., `test:eoi`) without wiring them into CI jobs leaves critical paths unprotected.
- **Rule**: Always update product contract assertions in the same PR where output formatting changes, and immediately register all test scripts in `.github/workflows/ci.yml` and change-detection regexes.

### 5. Document Authority Alignment
- **Pattern**: README or documentation asserting single-domain restrictions becomes obsolete when multi-domain features ship.
- **Rule**: Documentation must always reflect actual shipped capabilities at merge time. Never merge a PR whose code contradicts the README claims.

## Opportunity Map v0.1: Parallel Agent Delivery

### 1. Freeze Shared Contracts Before Fan-Out
- **Pattern**: Parallel agents editing a shared domain drift on type names, export signatures and DOM IDs; integration becomes a merge repair job.
- **Rule**: The architect writes and freezes `types.ts`, repository interfaces, constants, i18n and the DOM contract first, then assigns disjoint file ownership. Agents code against the contract, not against each other.

### 2. MapLibre Workers Need an Explicit URL Under Vite
- **Pattern**: Vite's dependency pre-bundling can break MapLibre's default worker URL, producing a map that never loads.
- **Rule**: Import `maplibre-gl/dist/maplibre-gl-worker.mjs?url` and call `setWorkerUrl(...)` before constructing the map; verify the worker asset is emitted in the production build.

### 3. Separate URL Selection From URL Filtering
- **Pattern**: Reusing one `country` parameter for both the open country dossier and the country filter makes a shared link silently narrow the map on reload.
- **Rule**: Use distinct parameters (`sel` for selection, `country` for filters) and keep legacy-link compatibility only as an explicit fallback branch.

### 4. The Static Repository Must Mirror the Production Read Gate
- **Pattern**: Seeding all demo rows while `om_map_index` excludes `pending_review` makes static and Supabase modes disagree about what is visible.
- **Rule**: Apply the same `review_status` visibility rule in the static repository, and label curated seed rows `auto`/`reviewed` so the demo is complete without weakening the gate.

### 5. Mobile World View Needs a Fitted Zoom, Not a Constant
- **Pattern**: A fixed initial zoom that fits a 1440 px desktop viewport shows only Europe/Africa on a 390 px phone.
- **Rule**: Compute initial zoom from the visible container width (`log2(usableWidth / 512)`), set `minZoom: 0`, and verify at 390/768/1440.

### 6. Verify Theme CSS by Computed Background Image
- **Pattern**: A theme override can set `background: linear-gradient(...)`; `getComputedStyle().backgroundColor` then reads transparent even though the surface is correct. Playwright also defaults to `colorScheme: 'light'`, hiding dark-theme defects.
- **Rule**: Check `backgroundImage` as well as `backgroundColor`, and force `colorScheme`/localStorage per theme in visual QA.

### 7. State the Network Profile With Every Performance Claim
- **Pattern**: "Under 2 seconds on 4G" is meaningless without throughput and latency; the same build measured 1.9 s at 10 Mbps/70 ms and 4.7 s at 1.6 Mbps/150 ms.
- **Rule**: Record the profile (down/up Mbps, latency) next to every performance result, and keep slow-4G numbers as an explicit gap rather than averaging them away.
