-- ============================================================================
-- OceanHub convergence PR-04: independent public-market whitelist read model
-- ============================================================================
-- Source of truth: docs/prd/oceanhub-convergence.md §04-05 and
-- docs/prd/public-market-read-model.md.
--
-- This migration is additive and intentionally standalone from om_opportunities
-- and the oc-intel-* layers. Internal/restricted data is never declassified by
-- dropping columns from an internal table; public market events live in their
-- own table and are published through a strict whitelist view only after
-- review, public visibility and source-license approval.
--
-- Workflow:
--   * Editors (membership_admins owner/operator or active om_memberships
--     admin/analyst) upsert source records by (source_key, source_event_ref).
--     Every write starts as an internal, pending-review draft with a pending
--     license.
--   * Administrators approve/restrict/withdraw the source license, review and
--     publish (public publish requires an approved, non-withdrawn license), or
--     withdraw an event. Withdrawal hides the event immediately.
--   * anon/authenticated can only SELECT the whitelist columns of approved,
--     reviewed, public, license-approved, non-withdrawn rows. All writes and
--     admin RPCs are service_role only.
--
-- DDL is idempotent/re-runnable (IF NOT EXISTS / OR REPLACE / DROP IF EXISTS).
-- ============================================================================

-- ============================================================================
-- 01. Enums
-- ============================================================================
do $$
begin
  create type public.om_market_event_visibility as enum ('public', 'internal', 'restricted');
exception when duplicate_object then null;
end $$;

do $$
begin
  create type public.om_market_event_review_status as enum ('pending', 'reviewed', 'rejected');
exception when duplicate_object then null;
end $$;

do $$
begin
  create type public.om_market_event_license_status as enum (
    'unknown', 'pending', 'approved', 'restricted', 'withdrawn'
  );
exception when duplicate_object then null;
end $$;

do $$
begin
  create type public.om_market_event_date_precision as enum ('day', 'month', 'year', 'unknown');
exception when duplicate_object then null;
end $$;

do $$
begin
  create type public.om_market_event_geometry_precision as enum ('exact', 'approx', 'region', 'unknown');
exception when duplicate_object then null;
end $$;

-- ============================================================================
-- 02. Base table (internal; never directly writable by API roles)
-- ============================================================================
create table if not exists public.om_market_events (
  event_id                  uuid primary key default gen_random_uuid(),
  -- Idempotency key per publishing source. Cross-source duplicates are merged
  -- editorially rather than automatically.
  source_key                text not null
                              check (source_key ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  source_event_ref          text not null
                              check (length(source_event_ref) between 1 and 240),
  source_name               text not null
                              check (length(source_name) between 1 and 200),
  source_url                text
                              check (source_url is null or source_url ~ '^https?://[^[:space:]]+$'),

  -- Per-source license and governance timestamps. license_note is internal.
  license_status            public.om_market_event_license_status not null default 'pending',
  license_approved_at       timestamptz,
  license_approved_by       uuid,
  license_withdrawn_at      timestamptz,
  license_note              text,

  -- Occurrence date + precision. Unknown dates are explicit and listed apart.
  occurred_on               date,
  occurred_date_precision   public.om_market_event_date_precision not null default 'unknown',
  published_on              date,
  verified_on               date,

  -- Region/country and geometry. Coordinates are nullable; a country/region
  -- row must never be given a fabricated country-centroid point.
  region                    text not null check (length(region) between 1 and 120),
  country_code              char(2) check (country_code is null or country_code ~ '^[A-Z]{2}$'),
  lat                       double precision,
  lon                       double precision,
  geometry                  jsonb check (geometry is null or jsonb_typeof(geometry) = 'object'),
  geometry_precision        public.om_market_event_geometry_precision not null default 'unknown',

  -- Public whitelist content plus internal-only fields that are never exposed.
  public_summary            text not null check (length(public_summary) between 1 and 2000),
  internal_notes            text,
  related_topic_ids         text[] not null default '{}'::text[]
                              check (array_position(related_topic_ids, null) is null),

  review_status             public.om_market_event_review_status not null default 'pending',
  visibility                public.om_market_event_visibility not null default 'internal',
  reviewed_by               uuid,
  reviewed_at               timestamptz,
  published_at              timestamptz,
  published_by              uuid,
  withdrawn_at              timestamptz,
  withdrawn_by              uuid,
  withdrawal_reason         text,

  -- Internal ownership/handling metadata excluded from the public projection.
  owner_user_id             uuid,
  assignee_user_id          uuid,
  local_path                text,

  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  last_seen_at              timestamptz,

  -- Single source of truth for public eligibility. Also used by RLS and the
  -- security_invoker public views so every path applies the exact same rule.
  is_public_visible         boolean generated always as (
    visibility = 'public'::public.om_market_event_visibility
    and review_status = 'reviewed'::public.om_market_event_review_status
    and license_status = 'approved'::public.om_market_event_license_status
    and license_approved_at is not null
    and license_withdrawn_at is null
    and withdrawn_at is null
  ) stored,

  constraint om_market_events_source_ref_key unique (source_key, source_event_ref),
  constraint om_market_events_occurred_precision_chk check (
    (occurred_date_precision = 'unknown' and occurred_on is null)
    or (occurred_date_precision <> 'unknown' and occurred_on is not null)
  ),
  constraint om_market_events_license_chk check (
    license_status <> 'approved' or license_approved_at is not null
  ),
  constraint om_market_events_coordinates_chk check (
    (lat is null) = (lon is null)
  ),
  constraint om_market_events_lat_chk check (lat is null or lat between -90 and 90),
  constraint om_market_events_lon_chk check (lon is null or lon between -180 and 180),
  constraint om_market_events_geometry_precision_chk check (
    (
      geometry_precision in ('exact', 'approx')
      and lat is not null and lon is not null
    )
    or geometry_precision = 'region'
    or (
      geometry_precision = 'unknown'
      and lat is null and lon is null and geometry is null
    )
  )
);

create index if not exists om_market_events_source_ref_idx
  on public.om_market_events (source_key, source_event_ref);
create index if not exists om_market_events_occurred_on_idx
  on public.om_market_events (occurred_on desc);
create index if not exists om_market_events_published_on_idx
  on public.om_market_events (published_on desc);
create index if not exists om_market_events_region_country_idx
  on public.om_market_events (region, country_code);
create index if not exists om_market_events_public_visible_idx
  on public.om_market_events (event_id)
  where is_public_visible;

-- ============================================================================
-- 03. Triggers
-- ============================================================================
create or replace function public.om_market_events_touch_updated_at()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.om_market_events_touch_updated_at() from public,anon,authenticated;

drop trigger if exists om_market_events_touch_updated_at on public.om_market_events;
create trigger om_market_events_touch_updated_at
  before update on public.om_market_events
  for each row execute function public.om_market_events_touch_updated_at();

-- ============================================================================
-- 04. Row level security and grants
-- ============================================================================
alter table public.om_market_events enable row level security;

-- Reset grants on this table only; never change shared default ACLs.
revoke all on table public.om_market_events from public,anon,authenticated;
grant select,insert,update,delete on table public.om_market_events to service_role;

-- Whitelist read columns only. Internal notes, ownership, local paths, license
-- notes/timestamps, review/audit fields and workflow internals are not granted.
grant select (
  event_id,
  occurred_on,
  occurred_date_precision,
  published_on,
  verified_on,
  region,
  country_code,
  lat,
  lon,
  geometry,
  geometry_precision,
  source_name,
  source_url,
  license_status,
  public_summary,
  related_topic_ids,
  published_at,
  updated_at,
  is_public_visible
) on public.om_market_events to anon,authenticated;

drop policy if exists "om market events public read" on public.om_market_events;
create policy "om market events public read"
  on public.om_market_events
  for select
  to anon,authenticated
  using (is_public_visible);

-- ============================================================================
-- 05. Public whitelist views (logical contract: market_events / market_detail)
-- ============================================================================
-- security_invoker = true makes the caller's RLS and column grants apply.
-- The WHERE clause repeats the visibility rule so even privileged callers of
-- the public views only see publishable rows. Both views expose the exact same
-- public whitelist columns; market_detail is the by-ID detail surface.
drop view if exists public.om_public_market_detail;
drop view if exists public.om_public_market_events;

create view public.om_public_market_events
with (security_invoker = true) as
select
  e.event_id,
  e.occurred_on,
  e.occurred_date_precision,
  e.published_on,
  e.verified_on,
  e.region,
  e.country_code,
  e.lat,
  e.lon,
  e.geometry,
  e.geometry_precision,
  e.source_name,
  e.source_url,
  e.license_status as source_license_status,
  e.public_summary,
  e.related_topic_ids,
  e.published_at,
  e.updated_at
from public.om_market_events e
where e.is_public_visible;

create view public.om_public_market_detail
with (security_invoker = true) as
select
  e.event_id,
  e.occurred_on,
  e.occurred_date_precision,
  e.published_on,
  e.verified_on,
  e.region,
  e.country_code,
  e.lat,
  e.lon,
  e.geometry,
  e.geometry_precision,
  e.source_name,
  e.source_url,
  e.license_status as source_license_status,
  e.public_summary,
  e.related_topic_ids,
  e.published_at,
  e.updated_at
from public.om_market_events e
where e.is_public_visible;

revoke all on table public.om_public_market_events, public.om_public_market_detail from public,anon,authenticated;
grant select on table public.om_public_market_events, public.om_public_market_detail to anon,authenticated,service_role;

-- ============================================================================
-- 06. Service-role-only workflow functions
-- ============================================================================
-- Editors upsert source records by source_key + source_event_ref. The stable
-- event_id survives updates; every write resets to an internal pending draft
-- with a pending license so approval/review cannot be bypassed by re-import.
create or replace function public.om_write_market_event(p_actor uuid, p_event jsonb)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  r text;
  incoming public.om_market_events;
  result public.om_market_events;
begin
  select case
    when exists(select 1 from public.membership_admins a
                where a.user_id=p_actor and a.active and a.role in ('owner','operator'))
    then 'admin'
    else (select m.role::text from public.om_memberships m
          where m.user_id=p_actor and m.status='active')
  end into r;
  if r is null or r not in ('admin','analyst') then
    raise exception 'OceanHub editor required' using errcode='42501';
  end if;
  if jsonb_typeof(p_event) is distinct from 'object' then
    raise exception 'Invalid market event payload';
  end if;

  incoming := jsonb_populate_record(null::public.om_market_events, p_event);
  if incoming.source_key is null or incoming.source_event_ref is null then
    raise exception 'source_key and source_event_ref are required';
  end if;
  if incoming.event_id is null then
    incoming.event_id := gen_random_uuid();
  end if;
  if incoming.occurred_date_precision is null then
    incoming.occurred_date_precision := 'unknown';
  end if;
  if incoming.geometry_precision is null then
    incoming.geometry_precision := 'unknown';
  end if;
  if incoming.related_topic_ids is null then
    incoming.related_topic_ids := '{}'::text[];
  end if;

  insert into public.om_market_events(
    event_id, source_key, source_event_ref, source_name, source_url,
    license_status, license_approved_at, license_approved_by, license_withdrawn_at, license_note,
    occurred_on, occurred_date_precision, published_on, verified_on,
    region, country_code, lat, lon, geometry, geometry_precision,
    public_summary, internal_notes, related_topic_ids,
    review_status, visibility, reviewed_by, reviewed_at, published_at, published_by,
    withdrawn_at, withdrawn_by, withdrawal_reason,
    owner_user_id, assignee_user_id, local_path, created_at, updated_at, last_seen_at
  ) values (
    incoming.event_id, incoming.source_key, incoming.source_event_ref, incoming.source_name,
    incoming.source_url,
    'pending', null, null, null, incoming.license_note,
    incoming.occurred_on, incoming.occurred_date_precision, incoming.published_on, incoming.verified_on,
    incoming.region, incoming.country_code, incoming.lat, incoming.lon, incoming.geometry,
    incoming.geometry_precision,
    incoming.public_summary, incoming.internal_notes, incoming.related_topic_ids,
    'pending', 'internal', null, null, null, null,
    null, null, null,
    incoming.owner_user_id, incoming.assignee_user_id, incoming.local_path,
    now(), now(), now()
  )
  on conflict (source_key, source_event_ref) do update set
    source_name = excluded.source_name,
    source_url = excluded.source_url,
    occurred_on = excluded.occurred_on,
    occurred_date_precision = excluded.occurred_date_precision,
    published_on = excluded.published_on,
    verified_on = excluded.verified_on,
    region = excluded.region,
    country_code = excluded.country_code,
    lat = excluded.lat,
    lon = excluded.lon,
    geometry = excluded.geometry,
    geometry_precision = excluded.geometry_precision,
    public_summary = excluded.public_summary,
    internal_notes = excluded.internal_notes,
    related_topic_ids = excluded.related_topic_ids,
    owner_user_id = excluded.owner_user_id,
    assignee_user_id = excluded.assignee_user_id,
    local_path = excluded.local_path,
    license_status = 'pending',
    license_approved_at = null,
    license_approved_by = null,
    license_withdrawn_at = null,
    license_note = excluded.license_note,
    review_status = 'pending',
    visibility = 'internal',
    reviewed_by = null,
    reviewed_at = null,
    published_at = null,
    published_by = null,
    withdrawn_at = null,
    withdrawn_by = null,
    withdrawal_reason = null,
    updated_at = now(),
    last_seen_at = now()
  returning * into result;

  insert into public.om_admin_events(actor_user_id,action,target_id,payload)
  values(p_actor,'write_market_event',result.event_id::text,
    jsonb_build_object('source_key',result.source_key,'source_event_ref',result.source_event_ref));
  return jsonb_build_object(
    'eventId',result.event_id,
    'sourceKey',result.source_key,
    'sourceEventRef',result.source_event_ref,
    'reviewStatus',result.review_status,
    'visibility',result.visibility,
    'licenseStatus',result.license_status
  );
end $$;
revoke all on function public.om_write_market_event(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.om_write_market_event(uuid,jsonb) to service_role;

-- Administrators manage per-event source license approval/restriction. Public
-- publishing additionally requires approved status with no withdrawal.
create or replace function public.om_set_market_event_license(
  p_actor uuid, p_event_id uuid, p_status text, p_note text default null
) returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare r text; e public.om_market_events; begin
  select case
    when exists(select 1 from public.membership_admins a
                where a.user_id=p_actor and a.active and a.role in ('owner','operator'))
    then 'admin'
    else (select m.role::text from public.om_memberships m
          where m.user_id=p_actor and m.status='active')
  end into r;
  if r is distinct from 'admin' then
    raise exception 'OceanHub administrator required' using errcode='42501';
  end if;
  if p_status not in ('unknown','pending','approved','restricted','withdrawn') then
    raise exception 'Invalid license status';
  end if;
  select * into e from public.om_market_events where event_id=p_event_id for update;
  if e.event_id is null then raise exception 'Market event not found'; end if;

  update public.om_market_events set
    license_status = p_status::public.om_market_event_license_status,
    license_approved_at = case
      when p_status='approved' then now()
      when p_status in ('unknown','pending') then null
      else license_approved_at
    end,
    license_approved_by = case
      when p_status='approved' then p_actor
      when p_status in ('unknown','pending') then null
      else license_approved_by
    end,
    license_withdrawn_at = case
      when p_status in ('restricted','withdrawn') then now()
      else null
    end,
    license_note = case when p_note is null then license_note else left(p_note,500) end,
    updated_at = now()
  where event_id=p_event_id
  returning * into e;

  insert into public.om_admin_events(actor_user_id,action,target_id,payload)
  values(p_actor,'set_market_event_license',p_event_id::text,
    jsonb_build_object('license_status',e.license_status));
  return jsonb_build_object(
    'eventId',e.event_id,
    'licenseStatus',e.license_status,
    'licenseApprovedAt',e.license_approved_at,
    'licenseWithdrawnAt',e.license_withdrawn_at
  );
end $$;
revoke all on function public.om_set_market_event_license(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.om_set_market_event_license(uuid,uuid,text,text) to service_role;

-- Review/publish. Public visibility requires approved license, non-withdrawn
-- license and a non-withdrawn event; rejected/internal/restricted stay hidden.
create or replace function public.om_review_market_event(
  p_actor uuid, p_event_id uuid, p_status text, p_visibility text
) returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare r text; e public.om_market_events; begin
  select case
    when exists(select 1 from public.membership_admins a
                where a.user_id=p_actor and a.active and a.role in ('owner','operator'))
    then 'admin'
    else (select m.role::text from public.om_memberships m
          where m.user_id=p_actor and m.status='active')
  end into r;
  if r is distinct from 'admin' then
    raise exception 'OceanHub administrator required' using errcode='42501';
  end if;
  if p_status not in ('pending','reviewed','rejected')
     or p_visibility not in ('public','internal','restricted') then
    raise exception 'Invalid review';
  end if;
  if p_visibility='public' and p_status<>'reviewed' then
    raise exception 'Public market event must be reviewed';
  end if;

  select * into e from public.om_market_events where event_id=p_event_id for update;
  if e.event_id is null then raise exception 'Market event not found'; end if;

  if p_status='reviewed' and p_visibility='public' then
    if e.license_status<>'approved'
       or e.license_approved_at is null
       or e.license_withdrawn_at is not null then
      raise exception 'Approved source license required to publish public market event'
        using errcode='42501';
    end if;
    if e.withdrawn_at is not null then
      raise exception 'Withdrawn market event cannot be published publicly'
        using errcode='42501';
    end if;
  end if;

  update public.om_market_events set
    review_status = p_status::public.om_market_event_review_status,
    visibility = p_visibility::public.om_market_event_visibility,
    reviewed_by = p_actor,
    reviewed_at = now(),
    published_at = case when p_status='reviewed' and p_visibility='public' then now() else null end,
    published_by = case when p_status='reviewed' and p_visibility='public' then p_actor else null end,
    updated_at = now()
  where event_id=p_event_id
  returning * into e;

  insert into public.om_admin_events(actor_user_id,action,target_id,payload)
  values(p_actor,'review_market_event',p_event_id::text,
    jsonb_build_object('status',p_status,'visibility',p_visibility));
  return jsonb_build_object(
    'eventId',e.event_id,
    'reviewStatus',e.review_status,
    'visibility',e.visibility,
    'publishedAt',e.published_at
  );
end $$;
revoke all on function public.om_review_market_event(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.om_review_market_event(uuid,uuid,text,text) to service_role;

-- Withdrawal is immediate: is_public_visible becomes false and public views
-- stop returning the row in the same transaction.
create or replace function public.om_withdraw_market_event(
  p_actor uuid, p_event_id uuid, p_reason text default ''
) returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare r text; e public.om_market_events; begin
  select case
    when exists(select 1 from public.membership_admins a
                where a.user_id=p_actor and a.active and a.role in ('owner','operator'))
    then 'admin'
    else (select m.role::text from public.om_memberships m
          where m.user_id=p_actor and m.status='active')
  end into r;
  if r is distinct from 'admin' then
    raise exception 'OceanHub administrator required' using errcode='42501';
  end if;
  select * into e from public.om_market_events where event_id=p_event_id for update;
  if e.event_id is null then raise exception 'Market event not found'; end if;

  update public.om_market_events set
    withdrawn_at = now(),
    withdrawn_by = p_actor,
    withdrawal_reason = left(coalesce(p_reason,''),500),
    updated_at = now()
  where event_id=p_event_id
  returning * into e;

  insert into public.om_admin_events(actor_user_id,action,target_id,payload)
  values(p_actor,'withdraw_market_event',p_event_id::text,jsonb_build_object('withdrawn',true));
  return jsonb_build_object('eventId',e.event_id,'withdrawnAt',e.withdrawn_at);
end $$;
revoke all on function public.om_withdraw_market_event(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.om_withdraw_market_event(uuid,uuid,text) to service_role;

-- ============================================================================
-- 07. Comments
-- ============================================================================
comment on table public.om_market_events is
  'Independent public-market source event model. Internal drafts and governance fields stay here; only is_public_visible rows reach market_events/market_detail.';

comment on column public.om_market_events.source_key is
  'Publishing source key. With source_event_ref forms the idempotent upsert key.';

comment on column public.om_market_events.license_status is
  'Per-source license state. Public visibility requires approved with license_approved_at set and no license_withdrawn_at.';

comment on column public.om_market_events.occurred_date_precision is
  'day/month/year/unknown. unknown requires occurred_on null so undated events are listed separately.';

comment on column public.om_market_events.geometry_precision is
  'exact/approx require lat and lon; region/unknown may leave coordinates null and never fabricate a country centroid.';

comment on column public.om_market_events.is_public_visible is
  'Generated eligibility predicate: public + reviewed + license approved/not withdrawn + event not withdrawn.';

comment on view public.om_public_market_events is
  'Public whitelist read model (security_invoker). Only approved, reviewed, public, license-approved, non-withdrawn events; no internal fields.';

comment on view public.om_public_market_detail is
  'Public whitelist detail read model (security_invoker). Same columns and visibility as market_events.';

comment on function public.om_write_market_event(uuid,jsonb) is
  'Service-role editor upsert by source_key/source_event_ref. Always resets to internal pending draft with pending license.';

comment on function public.om_set_market_event_license(uuid,uuid,text,text) is
  'Service-role administrator license approval/restriction/withdrawal for a market event.';

comment on function public.om_review_market_event(uuid,uuid,text,text) is
  'Service-role administrator review/publish. Public publish requires approved, non-withdrawn source license.';

comment on function public.om_withdraw_market_event(uuid,uuid,text) is
  'Service-role administrator withdrawal. Immediately removes the event from public views.';
