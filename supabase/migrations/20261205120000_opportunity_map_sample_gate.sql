-- ============================================================================
-- Opportunity Map — gate sample rows out of the live map index
-- ============================================================================
-- The original view filtered review_status only. A public sample row
-- (is_sample = true, visibility = 'public', review_status = 'reviewed')
-- could therefore reach the live map/list while the detail endpoint rejected
-- it (`is_sample = eq.false`). That produced unlabeled fake tenders that
-- opened an empty detail panel.
--
-- This migration replaces the view and exposes `is_sample` so the browser can
-- also filter defensively. The view is security_invoker, so RLS still applies.

create or replace view public.om_map_index
with (security_invoker = true) as
select
  o.opportunity_id,
  o.public_ref,
  o.record_type,
  o.title,
  o.country_code,
  o.lat,
  o.lon,
  o.location_confidence,
  o.business_category,
  o.size_tier,
  o.lifecycle,
  public.om_display_status(o.lifecycle, o.deadline_at) as display_status,
  o.deadline_at,
  o.value_usd_est,
  o.visibility,
  o.updated_at,
  o.is_sample
from public.om_opportunities o
-- Low-confidence / unreviewed rows must not reach the map.
-- Sample rows are prototype/demo data and must never appear in live mode.
where o.review_status not in ('pending_review', 'rejected')
  and o.is_sample = false;

grant select on public.om_map_index to anon, authenticated;

comment on view public.om_map_index is
  'Lightweight first-paint map index. security_invoker = true. Excludes pending/rejected rows and sample rows; exposes is_sample so clients can filter defensively.';
