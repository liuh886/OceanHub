# OceanHub Personal ITT Report (P4)

Implementation

- Migration: `supabase/migrations/20261224091000_personal_itt_report.sql`
- SQL test: `supabase/tests/personal_itt_report.sql`
- Page: `src/pages/itt/index.astro`
- Client: `scripts/itt-report-client.mjs`
- Browser/contract test: `scripts/test-itt-report.mjs`

Source of truth: `docs/prd/oceanhub-convergence.md` §03 (ITT tracking) and §05
(`my_itt_report / my_itt_detail` contract, personal ownership boundary);
`tasks/convergence.md` P4.

## Scope and boundary

- Additive only. No existing table, row, column, policy, function, migration,
  page, Layout, package script, CI workflow or stylesheet is changed. The new
  ownership table writes only its own rows; shared `om_opportunities` data is
  never updated or deleted by this feature.
- Personal ownership is intentionally separate from shared opportunity
  visibility and from membership roles. Being an internal member does not grant
  access to anyone else's ITT report; only an active assignment to the caller's
  own `auth.uid()` does.
- No private business detail is logged, written to `localStorage`,
  `sessionStorage`, IndexedDB, URLs, document titles or share previews. No
  private response is cached by the client; every RPC request uses
  `cache: 'no-store'`, `credentials: 'omit'`.

## Ownership table and RLS

`public.om_itt_assignments`:

| Column | Purpose |
|---|---|
| `assignment_id` | Stable UUID for the assignment/revocation history row |
| `opportunity_id` | References `public.om_opportunities(opportunity_id)` (`on delete cascade`) |
| `owner_user_id` | References `auth.users(id)` (`on delete cascade`) |
| `active` | Current owner flag; partial unique index enforces at most one active owner per opportunity |
| `next_step`, `blocker`, `needs_decision` | Optional personal tracking overlay stored only here; report falls back to latest event payloads |
| `assigned_by`, `assigned_at`, `revoked_by`, `revoked_at` | Assignment provenance |
| `created_at`, `updated_at` | Maintained by the existing `om_set_updated_at()` trigger |

- Multiple rows are allowed per owner across opportunities, and revoked history
  rows are preserved. A single opportunity has at most one active owner
  (`om_itt_assignments_active_opportunity_uidx` on `(opportunity_id) where active`).
- `service_role` holds DML grants on the new table. `authenticated` holds only
  `SELECT` with RLS policy `owner_user_id = auth.uid()`. `anon` has no table
  privilege and no policy. There are no `INSERT`/`UPDATE`/`DELETE` policies or
  grants for API roles.

## RPC contracts

### `om_assign_itt_owner(p_actor uuid, p_opportunity_id uuid, p_owner_user_id uuid, p_active boolean)`

- `service_role` execute only; `authenticated`/`anon` execution revoked.
- Actor must be an active administrator: active `membership_admins` with role
  `owner`/`operator`, or active `om_memberships` with role `admin`.
- `p_active = true`: assigns the opportunity to `p_owner_user_id`. Repeating the
  same active owner is idempotent (`changed: false`, same `assignment_id`, no
  duplicate row or audit). Assigning a different owner revokes the previous
  active row and inserts the new active row in one transaction.
- `p_active = false`: revokes only when `p_owner_user_id` is the current active
  owner; wrong owner raises `42501`. Repeating revocation is idempotent
  (`changed: false`, no extra audit).
- Every real state change appends an `om_admin_events` row (`assign_itt_owner`
  or `unassign_itt_owner`) with only ids/boolean metadata, not ITT titles or
  document contents.
- Per-opportunity advisory transaction lock serializes concurrent changes.
- Success JSON:
  `{ opportunity_id, owner_user_id, active, assignment_id, changed }`.

### `om_my_itt_report(p_as_of timestamptz default now()) returns jsonb`

- `authenticated` execute only; `anon` execution revoked. Security definer with
  pinned `search_path`, strictly scoped to `auth.uid()` active assignments; a
  missing `auth.uid()` raises `42501`.
- Semantics:
  - `as_of` defaults to `now()`; `window_start = as_of`;
    `window_end = as_of + 168 hours`.
  - `future_7d` is exactly the half-open window `[as_of, as_of + 168h)`:
    a deadline equal to `as_of` is inside; a deadline equal to `as_of + 168h`
    is outside (`bucket: "later"`).
  - `overdue_open`: `deadline_at < as_of` and lifecycle not `closed`/`cancelled`.
  - `missing_deadline`: active open rows with `deadline_at is null`, listed
    separately and never counted as overdue/future.
  - `closed`/`cancelled`: excluded from `rows`, counted in `summary.closed`.
  - Counts are per unique opportunity (`count(distinct opportunity_id)`);
    duplicate active assignments are impossible by index and additionally
    guarded with `distinct on`; repeated states do not double count.
  - Amounts are grouped by original currency over open rows with a non-null
    `value_amount`; null amounts are omitted, never treated as zero.
  - `version` is a deterministic hash of `as_of`, rows, summary and
    `updated_at`, so a frozen response can be compared/kept stable. `updated_at`
    is the latest opportunity/assignment/relevant event timestamp, or null.
  - There is no historical snapshot table and no week-over-week field is
    invented.
- Response shape:

```json
{
  "as_of": "2026-12-24T09:10:00+08:00",
  "window_start": "2026-12-24T09:10:00+08:00",
  "window_end": "2026-12-31T09:10:00+08:00",
  "display_timezone": "Asia/Shanghai",
  "version": "md5hex",
  "updated_at": "2026-12-23T12:00:00+00:00",
  "summary": {
    "unique_itt": 4,
    "active_open": 3,
    "future_7d": 1,
    "overdue_open": 1,
    "needs_decision": 1,
    "missing_deadline": 1,
    "closed": 1,
    "amounts_by_currency": [
      { "currency": "EUR", "total": 500.00, "count": 1 },
      { "currency": "USD", "total": 1000.00, "count": 1 }
    ]
  },
  "rows": [
    {
      "opportunity_id": "uuid",
      "public_ref": "OH-ITT-2026-0001",
      "title": "…",
      "record_type": "tender",
      "stage": "tender",
      "lifecycle": "tender",
      "country_code": "NO",
      "offshore_area": null,
      "location_confidence": "country",
      "lat": null,
      "lon": null,
      "deadline_at": "2026-12-27T04:00:00+00:00",
      "deadline_timezone": "Europe/Oslo",
      "bucket": "future_7d",
      "time_to_deadline_hours": 76.0,
      "is_closed": false,
      "value_amount": 500.00,
      "value_currency": "EUR",
      "next_step": "…",
      "blocker": "…",
      "needs_decision": true,
      "updated_at": "2026-12-23T10:00:00+00:00",
      "assignment_id": "uuid",
      "assigned_at": "2026-12-20T00:00:00+00:00",
      "version": "md5hex"
    }
  ]
}
```

`bucket` is one of `overdue`, `future_7d`, `later`, `missing_deadline`
(`closed` appears only on detail rows). Rows are sorted by `deadline_at asc nulls
last`, then `opportunity_id`.

### `om_my_itt_detail(p_opportunity_id uuid) returns jsonb`

- `authenticated` execute only; security definer, pinned `search_path`.
- Requires an active assignment owned by `auth.uid()`. Missing, revoked,
  unassigned or another owner's ITT returns the same `42501` role error so
  ownership cannot be probed.
- Returns `{ as_of, version, updated_at, opportunity_id, row, events,
  milestones, changes }`.
  - `row` is the same row shape as the report (closed rows are allowed here).
  - Events come from `om_opportunity_events` ordered newest first and
    de-duplicated by `(event_type, payload, created_at)` so duplicate imports do
    not inflate history.
  - `milestones` are milestone-like event types (or payload with `milestone`);
    `changes` are the remaining events; `events` is the full de-duplicated list.
  - No events is a valid empty list, not an error.

## Frontend `/itt/`

- `src/pages/itt/index.astro` uses the existing `Layout`, so the unified Hao
  Apps account slot and `src/lib/account` helpers provide login/session. The
  static HTML contains no private data.
- Signed-out: shows login action, makes no report RPC.
- Unauthorized (`401`/`403`/`42501`): shows a role error and clears private DOM;
  never falls back to a wider dataset.
- Empty: shows zero summary cards and an explicit empty message (including
  closed count note when applicable).
- Loaded weekly report (`本周汇报`):
  - Header shows as-of in Asia/Shanghai plus the original timestamp note,
    version and data update time.
  - Summary cards: 未来 7 天到期 / 逾期未关闭 / 需要决策 / 缺日期, plus unique,
    open and closed counts and currency-grouped amounts (null not zero).
  - Rows sorted by deadline with stage, bucket label, time-to-deadline,
    Asia/Shanghai deadline, original timezone note, and next step/blocker/decision
    when present. No week-over-week is rendered.
  - Clicking a row calls `om_my_itt_detail` and shows milestones and changes;
    detail errors are isolated from the loaded report.
- 16:9 presentation mode: freezes the already-loaded report object (same query
  response, no refetch), hides navigation/footer/actions and marks sensitive
  fields (`data-sensitive`: public ref, original timezone/ISO, amounts, next
  step, blocker, payloads), and restores on exit/Escape. This is
  in-memory only; no URL or storage state is written.
- Print/download: no download/copy links; `@media print` hides the private
  content and shows an internal-only notice.
- On sign-out/account switch, DOM and in-memory state clear synchronously and
  late responses are discarded by generation/AbortController.

## Tests

- `supabase/tests/personal_itt_report.sql` (runs in a rolled-back transaction)
  covers two owners, an unrelated account, admin/global-admin actors, anon,
  assignment idempotency, reassignment/revocation, duplicate active assignment
  rejection, exact `[as_of, as_of+168h)` boundaries, overdue/missing/closed
  classification, duplicate event/assignment de-duplication, currency totals
  with null amounts, detail owner isolation, RLS, function execution grants and
  anonymous denial.
- `scripts/test-itt-report.mjs` mocks the shared account shell and Supabase REST
  RPCs to verify signed-out/unauthorized/empty/loaded states, header/as-of/
  timezone/amount/sorted rows, `no-store` fetch, storage non-leakage, detail
  isolation, 16:9 freeze/restore and print hiding.

Run locally:

```powershell
npm run test:supabase-local
npm run ci
npm run preview -- --host 127.0.0.1 --port 4321
$env:OCEANHUB_TEST_BASE_URL = 'http://127.0.0.1:4321/OceanHub/'
node scripts/test-itt-report.mjs
```

## Integration status

1. [x] `package.json`: `test:itt-report` script added.
2. [x] `.github/workflows/ci.yml`: browser-contract invocation and changed-file trigger added.
3. [x] `public/sw.js`: `/itt/` added to `isPrivateRequest` (SW bumped to v1.4.0).
4. [x] Entry: footer adds `ITT 周报（登录）` linking to `/itt/`; the page itself enforces account/RPC isolation. Primary nav remains three entries.
5. [x] Deployment migration: `20261224091000_personal_itt_report.sql` applied to production Supabase on 2026-12-24 (migration record verified; RPC returns a safe empty report for an owner with no assignments).
6. [x] Production ownership (2026-12-23): all 15 `reviewed/internal` ITT records were individually assigned to the active owner via service-role `om_assign_itt_owner` (15 active assignments, 15 audit events; 1 rejected/internal legacy merge record excluded). Production owner report returned `unique_itt=15`; a second account returned `unique_itt=0`. See `docs/prd/convergence-license-and-ownership.md`.
