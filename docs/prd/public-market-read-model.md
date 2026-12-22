# OceanHub Public Market Read Model (PR-04)

Implementation: `supabase/migrations/20261223090000_public_market_read_model.sql`
Tests: `supabase/tests/public_market_read_model.sql`

## Purpose

An independent public-market source event model aligned with the PRD logical
contract `market_events` / `market_detail` (`docs/prd/oceanhub-convergence.md`
§04–05). The physical Supabase objects are prefixed to stay inside OceanHub's
namespace: `public.om_market_events` (base), `public.om_public_market_events`
(list read surface), and `public.om_public_market_detail` (detail read surface).
Public data is generated as a strict whitelist from its own table; it is never
produced by deleting columns from an internal bundle, and no existing
`om_opportunities` / `oc-intel-*` table or view is modified.

## Public read surfaces

`public.om_public_market_events` and `public.om_public_market_detail` are `security_invoker` views
over `public.om_market_events`. Both return only rows where:

- `visibility = 'public'`
- `review_status = 'reviewed'`
- `license_status = 'approved'` and `license_approved_at is not null`
- `license_withdrawn_at is null`
- `withdrawn_at is null`

Both views expose the same whitelist columns:

| Column | Meaning |
|---|---|
| `event_id` | Stable event UUID (survives source re-imports) |
| `occurred_on` | Occurrence date; null only when precision is `unknown` |
| `occurred_date_precision` | `day` / `month` / `year` / `unknown` |
| `published_on` | Source publication date |
| `verified_on` | Editorial verification date |
| `region` | Region label |
| `country_code` | Optional ISO 3166-1 alpha-2 code |
| `lat`, `lon` | Optional point coordinates; never fabricated from a country centroid |
| `geometry` | Optional GeoJSON object |
| `geometry_precision` | `exact` / `approx` / `region` / `unknown` |
| `source_name`, `source_url` | Public source attribution/link |
| `source_license_status` | Safe display value of the license state (`approved` on readable rows) |
| `public_summary` | Editorial public summary |
| `related_topic_ids` | Related public topic IDs |
| `published_at`, `updated_at` | Public publication / update timestamps |

Internal-only base-table fields (`internal_notes`, `owner_user_id`,
`assignee_user_id`, `local_path`, `license_note`, license approval/withdrawal
timestamps and actors, review actors/timestamps, `source_key`,
`source_event_ref`, raw workflow statuses) are not granted to `anon` or
`authenticated` and are absent from both views. Public rows with unknown dates
are returned with `occurred_on = null` and `occurred_date_precision = 'unknown'`
so the UI can list them separately. Missing coordinates remain null.

## Write / review / withdraw rules

All workflow functions are service-role only (execute revoked from `public`,
`anon`, `authenticated`). Actor authorization follows existing conventions:
`membership_admins` (`owner`/`operator`, active) or active `om_memberships`
roles.

- `om_write_market_event(p_actor, p_event)` — editor (`admin`/`analyst`).
  Upserts by `(source_key, source_event_ref)` so source IDs are idempotent and
  `event_id` stays stable. Every write resets the row to an internal,
  pending-review draft with a pending license, clearing publication/withdrawal
  workflow fields. Cross-source duplicates remain editorial merges.
- `om_set_market_event_license(p_actor, p_event_id, p_status, p_note)` —
  administrator. Sets `unknown` / `pending` / `approved` / `restricted` /
  `withdrawn`, recording approval or restriction/withdrawal timestamps.
- `om_review_market_event(p_actor, p_event_id, p_status, p_visibility)` —
  administrator. Reviews (`pending`/`reviewed`/`rejected`) and sets visibility
  (`public`/`internal`/`restricted`). Public publish requires `reviewed`,
  an approved non-withdrawn license, and a non-withdrawn event.
- `om_withdraw_market_event(p_actor, p_event_id, p_reason)` — administrator.
  Stamps `withdrawn_at`; the generated visibility predicate becomes false and
  both public views hide the row immediately in the same transaction.

There are no write grants or write RLS policies for `anon`/`authenticated` on
the base table or views. All mutations go through the service-role functions
and are recorded in `om_admin_events`; workflow updates are audited without
copying private business details or withdrawal reasons.

## Why existing tables stay untouched

- `om_opportunities` and `oc-intel-*` layers carry internal fields, review and
  visibility semantics that predate the public-market contract. Repurposing or
  stripping them for public release would risk accidental declassification and
  mix internal opportunity/intel lifecycles with public source events.
- The convergence PRD requires public market data to come from a separate model
  with per-source license approval and immediate withdrawal. A separate table
  plus whitelist views gives one explicit eligibility predicate
  (`om_market_events.is_public_visible`) shared by RLS and both public views.
- Existing migrations, tests and frontend remain unchanged, keeping the change
  additive, low-risk, and independently reversible.

## UI preview and production status

- Preview route: `/market/` uses `src/lib/opportunity-map/publicMarket.ts` to
  read `om_public_market_events`. It separates located / region-only / undated
  events, renders explicit empty and error states (never silently falling back
  to samples), and links safe related topic IDs to existing Atlas/capability
  pages. `?sample=1` is a clearly-labelled synthetic preview only.
- Production migration `20261223090000_public_market_read_model.sql` has been
  applied. On 2026-12-23, eight verified Federal Register events (U.S.
  Government public-domain documents) were reviewed, licensed, published and
  verified through the anonymous view; all are region-level without
  coordinates. A scheduled draft collector (`docs/ops/public-market-collection.md`)
  now discovers new Federal Register notices into a private review queue; it
  never auto-publishes. See `docs/prd/convergence-license-and-ownership.md` for
  the source/license record. Any further real public event still requires
  per-event license approval and editorial review.
