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
