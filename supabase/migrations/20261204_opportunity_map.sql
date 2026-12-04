-- ============================================================================
-- OceanHub Opportunity Map — schema draft (v0.1, M3)
-- ============================================================================
-- Source of truth: docs/prd/opportunity-map-prd-v0.1.md §7.
-- Reviewed for deployment on the shared Supabase project (2026-12-05).
--
-- Design rules:
--   * One row = one sourced, dated, confidence-bearing assertion.
--   * Country market knowledge is an extensible intel stream, not fixed
--     columns (add `intel_type` values instead of altering the table).
--   * Opportunities and organizations are decoupled; roles live in
--     om_opportunity_organizations.
--   * Visibility is a first-class field on every content table.
--   * Lifecycle is stored once. `closing_soon` is derived from deadline_at.
--   * Never fabricate coordinates: location_confidence='country' => lat/lon null.
--
-- This migration uses IF NOT EXISTS / OR REPLACE / DROP ... IF EXISTS where
-- Postgres supports it. It is intentionally non-destructive and re-runnable.
-- ============================================================================

-- ============================================================================
-- 01. Extensions
-- ============================================================================

create extension if not exists pgcrypto;

-- ============================================================================
-- 02. Enums
-- ============================================================================
-- `create type` has no IF NOT EXISTS; the duplicate_object guard keeps the
-- migration re-runnable. Existing enum values are never dropped.
-- ============================================================================

do $$
begin
  create type public.om_visibility as enum ('public', 'internal', 'partner');
exception when duplicate_object then null;
end $$;

do $$
begin
  create type public.om_market_stage as enum ('core', 'active', 'emerging', 'watch', 'none');
exception when duplicate_object then null;
end $$;

do $$
begin
  create type public.om_org_type as enum (
    'client', 'competitor', 'partner', 'regulator',
    'operator', 'epc', 'government', 'other'
  );
exception when duplicate_object then null;
end $$;

-- Note: the PRD role note for om_opportunity_organizations mentions `jv`, but
-- `jv` is absent from both the org_type enum below and the frozen TS OrgType.
-- Keep the enum exact; use 'partner' for JV links in v0.1, or add `jv` to
-- this enum and the shared TS contract together.

do $$
begin
  create type public.om_presence_strength as enum ('dominant', 'active', 'emerging', 'watch');
exception when duplicate_object then null;
end $$;

do $$
begin
  create type public.om_record_type as enum ('tender', 'pre_tender', 'lead', 'framework', 'award');
exception when duplicate_object then null;
end $$;

do $$
begin
  create type public.om_lifecycle as enum (
    'watch', 'identified', 'tender', 'bidding',
    'submitted', 'awarded', 'closed', 'cancelled'
  );
exception when duplicate_object then null;
end $$;

-- Nine categories. `processing` was deliberately dropped in the PRD decision;
-- adding a category later only requires ALTER TYPE ... ADD VALUE.
do $$
begin
  create type public.om_business_category as enum (
    'seismic', 'geotech_site', 'pipeline_cable', 'wind',
    'ccus', 'positioning_rental', 'usv', 'offshore_eng', 'other'
  );
exception when duplicate_object then null;
end $$;

do $$
begin
  create type public.om_location_confidence as enum ('exact', 'approx', 'country');
exception when duplicate_object then null;
end $$;

do $$
begin
  create type public.om_size_tier as enum ('S', 'M', 'L', 'XL');
exception when duplicate_object then null;
end $$;

do $$
begin
  create type public.om_size_source as enum ('published', 'estimated', 'unknown');
exception when duplicate_object then null;
end $$;

do $$
begin
  create type public.om_review_status as enum ('auto', 'pending_review', 'reviewed', 'rejected');
exception when duplicate_object then null;
end $$;

do $$
begin
  create type public.om_source_type as enum (
    'internal', 'portal', 'email', 'partner',
    'public_report', 'news', 'database'
  );
exception when duplicate_object then null;
end $$;

do $$
begin
  create type public.om_reliability as enum ('high', 'medium', 'low');
exception when duplicate_object then null;
end $$;

do $$
begin
  create type public.om_intel_type as enum (
    'market_stage', 'regulation', 'local_content', 'entry_barrier',
    'pipeline', 'competitor_presence', 'key_client', 'pricing',
    'demand_driver', 'risk', 'note'
  );
exception when duplicate_object then null;
end $$;

do $$
begin
  create type public.om_membership_role as enum ('admin', 'analyst', 'viewer', 'partner');
exception when duplicate_object then null;
end $$;

do $$
begin
  create type public.om_membership_status as enum ('invited', 'active', 'suspended');
exception when duplicate_object then null;
end $$;

-- ============================================================================
-- 03. Core tables
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 3.1 om_countries — country/region market container
-- ----------------------------------------------------------------------------
create table if not exists public.om_countries (
  country_code    char(2) primary key,
  iso_numeric     char(3) unique,
  name_zh         text,
  name_en         text,
  region          text,
  subregion       text,
  market_stage    public.om_market_stage,
  summary_zh      text,
  summary_en      text,
  centroid_lat    double precision,
  centroid_lon    double precision,
  map_enabled     boolean not null default true,
  visibility      public.om_visibility not null default 'internal',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint om_countries_centroid_lat_chk
    check (centroid_lat is null or centroid_lat between -90 and 90),
  constraint om_countries_centroid_lon_chk
    check (centroid_lon is null or centroid_lon between -180 and 180)
);

-- ----------------------------------------------------------------------------
-- 3.2 om_organizations — clients, competitors, partners, regulators, ...
-- ----------------------------------------------------------------------------
create table if not exists public.om_organizations (
  org_id           uuid primary key default gen_random_uuid(),
  name             text not null,
  name_norm        text,
  org_type         public.om_org_type not null,
  hq_country_code  char(2)
                     references public.om_countries(country_code) on delete set null,
  website          text,
  summary          text,
  visibility       public.om_visibility not null default 'internal',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 3.3 om_sources — source catalogue
-- ----------------------------------------------------------------------------
create table if not exists public.om_sources (
  source_id        uuid primary key default gen_random_uuid(),
  source_type      public.om_source_type not null,
  name             text not null,
  url              text,
  publisher        text,
  license_note     text,
  reliability      public.om_reliability,
  last_success_at  timestamptz,
  visibility       public.om_visibility not null default 'internal'
);

-- ----------------------------------------------------------------------------
-- 3.4 om_organization_presence — an organization's presence in a country
-- ----------------------------------------------------------------------------
create table if not exists public.om_organization_presence (
  presence_id      uuid primary key default gen_random_uuid(),
  org_id           uuid not null
                     references public.om_organizations(org_id) on delete cascade,
  country_code     char(2) not null
                     references public.om_countries(country_code),
  role             public.om_org_type not null,
  strength         public.om_presence_strength,
  note             text,
  source_id        uuid references public.om_sources(source_id) on delete set null,
  confidence       numeric(3,2),
  valid_from       date,
  valid_to         date,
  visibility       public.om_visibility not null default 'internal',
  constraint om_organization_presence_org_country_role_key
    unique (org_id, country_code, role)
);

-- ----------------------------------------------------------------------------
-- 3.5 om_opportunities — one row per opportunity
-- ----------------------------------------------------------------------------
create table if not exists public.om_opportunities (
  opportunity_id       uuid primary key default gen_random_uuid(),
  public_ref           text not null,
  record_type          public.om_record_type not null,
  title                text not null,
  title_norm           text not null,
  summary              text,
  country_code         char(2) not null
                         references public.om_countries(country_code),
  offshore_area        text,
  lat                  double precision,
  lon                  double precision,
  location_confidence  public.om_location_confidence not null,
  location_note        text,
  business_category    public.om_business_category not null,
  service_types        text[],
  size_tier            public.om_size_tier,
  size_source          public.om_size_source not null default 'unknown',
  value_amount         numeric(14,2),
  value_currency       char(3),
  value_usd_est        numeric(14,2),
  fx_rate_date         date,
  lifecycle            public.om_lifecycle not null,
  published_at         date,
  deadline_at          timestamptz,
  deadline_timezone    text,
  client_org_id        uuid references public.om_organizations(org_id) on delete set null,
  source_id            uuid references public.om_sources(source_id) on delete set null,
  source_ref           text,
  source_url           text,
  source_document_id   uuid,
  dedupe_key           text not null,
  parse_confidence     numeric(3,2),
  field_confidence     jsonb,
  review_status        public.om_review_status not null default 'pending_review',
  reviewed_by          uuid,
  reviewed_at          timestamptz,
  visibility           public.om_visibility not null default 'internal',
  owner_team           text,
  is_sample            boolean not null default false,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  last_seen_at         timestamptz not null default now(),
  constraint om_opportunities_public_ref_key unique (public_ref),
  constraint om_opportunities_dedupe_key_key unique (dedupe_key),
  constraint om_opportunities_location_confidence_chk check (
    (location_confidence = 'country' and lat is null and lon is null)
    or (location_confidence in ('exact', 'approx') and lat is not null and lon is not null)
  ),
  constraint om_opportunities_lat_chk
    check (lat is null or lat between -90 and 90),
  constraint om_opportunities_lon_chk
    check (lon is null or lon between -180 and 180)
);

-- ----------------------------------------------------------------------------
-- 3.6 om_opportunity_organizations — organization roles on an opportunity
-- ----------------------------------------------------------------------------
create table if not exists public.om_opportunity_organizations (
  opportunity_id  uuid not null
                    references public.om_opportunities(opportunity_id) on delete cascade,
  org_id          uuid not null
                    references public.om_organizations(org_id) on delete cascade,
  role            public.om_org_type not null,
  note            text,
  confidence      numeric(3,2),
  primary key (opportunity_id, org_id, role)
);

-- ----------------------------------------------------------------------------
-- 3.7 om_market_intel — extensible country market intelligence
-- ----------------------------------------------------------------------------
create table if not exists public.om_market_intel (
  intel_id        uuid primary key default gen_random_uuid(),
  country_code    char(2) not null
                    references public.om_countries(country_code),
  intel_type      public.om_intel_type not null,
  title           text not null,
  body_md         text,
  org_id          uuid references public.om_organizations(org_id) on delete set null,
  opportunity_id  uuid references public.om_opportunities(opportunity_id) on delete set null,
  source_id       uuid references public.om_sources(source_id) on delete set null,
  source_url      text,
  confidence      numeric(3,2),
  valid_from      date,
  valid_to        date,
  visibility      public.om_visibility not null default 'internal',
  review_status   public.om_review_status not null default 'auto',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 3.8 om_opportunity_events — activity stream and audit trail
-- ----------------------------------------------------------------------------
create table if not exists public.om_opportunity_events (
  event_id        uuid primary key default gen_random_uuid(),
  opportunity_id  uuid not null
                    references public.om_opportunities(opportunity_id) on delete cascade,
  event_type      text not null,
  payload         jsonb,
  actor           uuid,
  created_at      timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 3.9 om_saved_views — per-user saved filters (v0.2)
-- ----------------------------------------------------------------------------
create table if not exists public.om_saved_views (
  view_id     uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  name        text not null,
  filters     jsonb not null default '{}'::jsonb,
  is_shared   boolean not null default false,
  created_at  timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 3.10 om_memberships — Opportunity Map user access (v0.2)
-- ----------------------------------------------------------------------------
create table if not exists public.om_memberships (
  user_id          uuid primary key references auth.users(id) on delete cascade,
  email            text,
  role             public.om_membership_role not null default 'viewer',
  status           public.om_membership_status not null default 'invited',
  partner_org_id   uuid references public.om_organizations(org_id) on delete set null,
  invited_by       uuid,
  created_at       timestamptz not null default now(),
  last_seen_at     timestamptz
);

-- ----------------------------------------------------------------------------
-- 3.11 om_map_features — future non-opportunity map layers (v0.3+)
-- ----------------------------------------------------------------------------
create table if not exists public.om_map_features (
  feature_id   uuid primary key default gen_random_uuid(),
  layer_id     text not null,
  geometry     jsonb,
  properties   jsonb,
  visibility   public.om_visibility not null default 'internal',
  source_id    uuid references public.om_sources(source_id) on delete set null,
  updated_at   timestamptz not null default now()
);

-- ============================================================================
-- 04. Functions
-- ============================================================================

-- Derive the display status. `closing_soon` is never stored.
-- closing_soon: lifecycle is tender/bidding and deadline is in the next 14 days.
create or replace function public.om_display_status(
  l public.om_lifecycle,
  d timestamptz
)
returns text
language sql
stable
set search_path = public, pg_temp
as $$
  select case
    when l in ('tender', 'bidding')
      and d is not null
      and d > now()
      and d <= now() + interval '14 days'
    then 'closing_soon'
    else l::text
  end;
$$;

-- Generic updated_at trigger.
create or replace function public.om_set_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Admin predicate for om_memberships policies.
-- SECURITY DEFINER is required so the lookup is not blocked by (or recursive
-- with) the caller's RLS. search_path is pinned to prevent object hijacking.
create schema if not exists om_private;
revoke all on schema om_private from public, anon, authenticated;
grant usage on schema om_private to authenticated;

create or replace function om_private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.om_memberships m
    where m.user_id = auth.uid()
      and m.status = 'active'
      and m.role = 'admin'
  );
$$;

revoke all on function om_private.is_admin() from PUBLIC, anon, authenticated;
grant execute on function om_private.is_admin() to authenticated;

-- ============================================================================
-- 05. Triggers
-- ============================================================================

drop trigger if exists om_countries_set_updated_at on public.om_countries;
create trigger om_countries_set_updated_at
  before update on public.om_countries
  for each row execute function public.om_set_updated_at();

drop trigger if exists om_organizations_set_updated_at on public.om_organizations;
create trigger om_organizations_set_updated_at
  before update on public.om_organizations
  for each row execute function public.om_set_updated_at();

drop trigger if exists om_opportunities_set_updated_at on public.om_opportunities;
create trigger om_opportunities_set_updated_at
  before update on public.om_opportunities
  for each row execute function public.om_set_updated_at();

drop trigger if exists om_market_intel_set_updated_at on public.om_market_intel;
create trigger om_market_intel_set_updated_at
  before update on public.om_market_intel
  for each row execute function public.om_set_updated_at();

drop trigger if exists om_map_features_set_updated_at on public.om_map_features;
create trigger om_map_features_set_updated_at
  before update on public.om_map_features
  for each row execute function public.om_set_updated_at();

-- ============================================================================
-- 06. Indexes (PRD §7.7 plus map/index access paths)
-- ============================================================================

create index if not exists om_opportunities_country_lifecycle_idx
  on public.om_opportunities (country_code, lifecycle);

create index if not exists om_opportunities_business_category_idx
  on public.om_opportunities (business_category);

create index if not exists om_opportunities_deadline_at_idx
  on public.om_opportunities (deadline_at)
  where deadline_at is not null;

create index if not exists om_opportunities_updated_at_idx
  on public.om_opportunities (updated_at desc);

create index if not exists om_opportunities_visibility_lifecycle_idx
  on public.om_opportunities (visibility, lifecycle);

create index if not exists om_opportunities_country_business_category_idx
  on public.om_opportunities (country_code, business_category);

create index if not exists om_market_intel_country_type_idx
  on public.om_market_intel (country_code, intel_type);

create index if not exists om_market_intel_country_type_visibility_idx
  on public.om_market_intel (country_code, intel_type, visibility);

create index if not exists om_organization_presence_country_role_idx
  on public.om_organization_presence (country_code, role);

create index if not exists om_opportunity_events_opportunity_created_idx
  on public.om_opportunity_events (opportunity_id, created_at desc);

-- public_ref and dedupe_key already have unique indexes from their UNIQUE
-- constraints, so no duplicate indexes are created here.

-- ============================================================================
-- 07. Lightweight map index view (PRD §7.6)
-- ============================================================================
-- security_invoker = true makes the caller's RLS apply to the base table.
-- The frontend reads this view for the first paint; full detail is fetched
-- separately by public_ref.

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
  o.updated_at
from public.om_opportunities o
-- Low-confidence / unreviewed rows must not reach the map. Seed imports that
-- are intentionally visible set review_status to 'auto' or 'reviewed'.
where o.review_status not in ('pending_review', 'rejected');

-- ============================================================================
-- 07b. Grants
-- ============================================================================
-- Supabase normally sets default privileges, but state them explicitly so the
-- migration is self-contained. RLS still decides which rows are visible.
-- Content tables are read-only for API roles; writes stay in Edge Functions.

-- Reset only Opportunity Map grants; never change shared default ACLs.
revoke all on public.om_countries,
  public.om_organizations,
  public.om_sources,
  public.om_organization_presence,
  public.om_opportunities,
  public.om_opportunity_organizations,
  public.om_market_intel,
  public.om_opportunity_events,
  public.om_saved_views,
  public.om_memberships,
  public.om_map_features,
  public.om_map_index from public, anon, authenticated;
grant select, insert, update, delete on public.om_countries,
  public.om_organizations,
  public.om_sources,
  public.om_organization_presence,
  public.om_opportunities,
  public.om_opportunity_organizations,
  public.om_market_intel,
  public.om_opportunity_events,
  public.om_saved_views,
  public.om_memberships,
  public.om_map_features to service_role;
grant select on public.om_map_index to service_role;
revoke all on function public.om_set_updated_at() from public, anon, authenticated;
revoke all on function public.om_display_status(public.om_lifecycle, timestamptz) from public, anon, authenticated;
grant execute on function public.om_display_status(public.om_lifecycle, timestamptz) to service_role;

grant select on public.om_countries,
                 public.om_organizations,
                 public.om_organization_presence,
                 public.om_sources,
                 public.om_opportunity_organizations,
                 public.om_market_intel,
                 public.om_map_features
  to anon, authenticated;

-- `om_opportunities` is column-granted, not table-granted: internal columns
-- (dedupe_key, title_norm, field_confidence, owner_team, source_document_id,
-- reviewed_by) must not be selectable by anon/authenticated. The list below is
-- exactly the map-index + detail-contract surface. RLS still filters rows.
revoke select on public.om_opportunities from anon, authenticated;
grant select (
  opportunity_id,
  public_ref,
  record_type,
  title,
  summary,
  country_code,
  offshore_area,
  lat,
  lon,
  location_confidence,
  location_note,
  business_category,
  service_types,
  size_tier,
  size_source,
  value_amount,
  value_currency,
  value_usd_est,
  lifecycle,
  published_at,
  deadline_at,
  deadline_timezone,
  client_org_id,
  source_id,
  source_ref,
  source_url,
  parse_confidence,
  review_status,
  visibility,
  is_sample,
  updated_at
) on public.om_opportunities to anon, authenticated;

grant select on public.om_opportunity_events to authenticated;

grant select on public.om_map_index to anon, authenticated;

grant select, insert, update, delete on public.om_saved_views to authenticated;
grant select, insert, update, delete on public.om_memberships to authenticated;

grant execute on function public.om_display_status(public.om_lifecycle, timestamptz)
  to anon, authenticated;

-- ============================================================================
-- 08. Row level security
-- ============================================================================
-- RLS is enabled on every om_* table. Tables without a matching policy deny
-- access by default. The service role bypasses RLS and is only used inside
-- Edge Functions.

alter table public.om_countries enable row level security;
alter table public.om_organizations enable row level security;
alter table public.om_organization_presence enable row level security;
alter table public.om_sources enable row level security;
alter table public.om_opportunities enable row level security;
alter table public.om_opportunity_organizations enable row level security;
alter table public.om_market_intel enable row level security;
alter table public.om_opportunity_events enable row level security;
alter table public.om_saved_views enable row level security;
alter table public.om_memberships enable row level security;
alter table public.om_map_features enable row level security;

-- ============================================================================
-- 09. Policies
-- ============================================================================
-- Content tables carry `visibility` and get two read policies:
--   * public read:   anon + authenticated, visibility = 'public'
--   * internal read: authenticated active members (admin/analyst/viewer),
--                    visibility in ('public', 'internal')
--
-- No INSERT/UPDATE/DELETE policies are defined for content tables.
-- Writes go through Edge Functions using the service role (or the admin
-- dashboard), never directly from the browser.
--
-- The membership predicate is inlined (rather than a SECURITY DEFINER helper)
-- because om_memberships exposes a user's own row through its self policy.
-- There is no recursion: content -> memberships -> auth.uid() only.

-- ----------------------------------------------------------------------------
-- 9.1 om_countries
-- ----------------------------------------------------------------------------
drop policy if exists "om countries public read" on public.om_countries;
create policy "om countries public read"
  on public.om_countries
  for select
  to anon, authenticated
  using (visibility = 'public');

drop policy if exists "om countries internal read" on public.om_countries;
create policy "om countries internal read"
  on public.om_countries
  for select
  to authenticated
  using (
    visibility in ('public', 'internal')
    and exists (
      select 1 from public.om_memberships m
      where m.user_id = auth.uid()
        and m.status = 'active'
        and m.role in ('admin', 'analyst', 'viewer')
    )
  );

-- ----------------------------------------------------------------------------
-- 9.2 om_organizations
-- ----------------------------------------------------------------------------
drop policy if exists "om organizations public read" on public.om_organizations;
create policy "om organizations public read"
  on public.om_organizations
  for select
  to anon, authenticated
  using (visibility = 'public');

drop policy if exists "om organizations internal read" on public.om_organizations;
create policy "om organizations internal read"
  on public.om_organizations
  for select
  to authenticated
  using (
    visibility in ('public', 'internal')
    and exists (
      select 1 from public.om_memberships m
      where m.user_id = auth.uid()
        and m.status = 'active'
        and m.role in ('admin', 'analyst', 'viewer')
    )
  );

-- ----------------------------------------------------------------------------
-- 9.3 om_organization_presence
-- ----------------------------------------------------------------------------
drop policy if exists "om organization presence public read" on public.om_organization_presence;
create policy "om organization presence public read"
  on public.om_organization_presence
  for select
  to anon, authenticated
  using (visibility = 'public'
    and exists (select 1 from public.om_organizations g where g.org_id = om_organization_presence.org_id and g.visibility = 'public')
    and exists (select 1 from public.om_countries c where c.country_code = om_organization_presence.country_code and c.visibility = 'public'));

drop policy if exists "om organization presence internal read" on public.om_organization_presence;
create policy "om organization presence internal read"
  on public.om_organization_presence
  for select
  to authenticated
  using (
    visibility in ('public', 'internal')
    and exists (select 1 from public.om_organizations g where g.org_id = om_organization_presence.org_id and g.visibility in ('public', 'internal'))
    and exists (select 1 from public.om_countries c where c.country_code = om_organization_presence.country_code and c.visibility in ('public', 'internal'))
    and exists (
      select 1 from public.om_memberships m
      where m.user_id = auth.uid()
        and m.status = 'active'
        and m.role in ('admin', 'analyst', 'viewer')
    )
  );

-- ----------------------------------------------------------------------------
-- 9.4 om_sources
-- ----------------------------------------------------------------------------
drop policy if exists "om sources public read" on public.om_sources;
create policy "om sources public read"
  on public.om_sources
  for select
  to anon, authenticated
  using (visibility = 'public');

drop policy if exists "om sources internal read" on public.om_sources;
create policy "om sources internal read"
  on public.om_sources
  for select
  to authenticated
  using (
    visibility in ('public', 'internal')
    and exists (
      select 1 from public.om_memberships m
      where m.user_id = auth.uid()
        and m.status = 'active'
        and m.role in ('admin', 'analyst', 'viewer')
    )
  );

-- ----------------------------------------------------------------------------
-- 9.5 om_opportunities
-- ----------------------------------------------------------------------------
drop policy if exists "om opportunities public read" on public.om_opportunities;
create policy "om opportunities public read"
  on public.om_opportunities
  for select
  to anon, authenticated
  using (
    visibility = 'public'
    and review_status in ('auto', 'reviewed')
  );

drop policy if exists "om opportunities internal read" on public.om_opportunities;
create policy "om opportunities internal read"
  on public.om_opportunities
  for select
  to authenticated
  using (
    visibility in ('public', 'internal')
    and review_status in ('auto', 'reviewed')
    and exists (
      select 1 from public.om_memberships m
      where m.user_id = auth.uid()
        and m.status = 'active'
        and m.role in ('admin', 'analyst', 'viewer')
    )
  );

-- ----------------------------------------------------------------------------
-- 9.6 om_opportunity_organizations
-- ----------------------------------------------------------------------------
-- The link table has no visibility column. Read access is derived from both
-- the parent opportunity and the organization it points at, so a public
-- opportunity never leaks an internal-only organization link.

drop policy if exists "om opportunity organizations public read" on public.om_opportunity_organizations;
create policy "om opportunity organizations public read"
  on public.om_opportunity_organizations
  for select
  to anon, authenticated
  using (
    exists (
      select 1 from public.om_opportunities o
      where o.opportunity_id = om_opportunity_organizations.opportunity_id
        and o.visibility = 'public'
        and o.review_status in ('auto', 'reviewed')
    )
    and exists (
      select 1 from public.om_organizations g
      where g.org_id = om_opportunity_organizations.org_id
        and g.visibility = 'public'
    )
  );

drop policy if exists "om opportunity organizations internal read" on public.om_opportunity_organizations;
create policy "om opportunity organizations internal read"
  on public.om_opportunity_organizations
  for select
  to authenticated
  using (
    exists (
      select 1 from public.om_opportunities o
      where o.opportunity_id = om_opportunity_organizations.opportunity_id
        and o.visibility in ('public', 'internal')
        and o.review_status in ('auto', 'reviewed')
    )
    and exists (
      select 1 from public.om_organizations g
      where g.org_id = om_opportunity_organizations.org_id
        and g.visibility in ('public', 'internal')
    )
    and exists (
      select 1 from public.om_memberships m
      where m.user_id = auth.uid()
        and m.status = 'active'
        and m.role in ('admin', 'analyst', 'viewer')
    )
  );

-- ----------------------------------------------------------------------------
-- 9.7 om_market_intel
-- ----------------------------------------------------------------------------
drop policy if exists "om market intel public read" on public.om_market_intel;
create policy "om market intel public read"
  on public.om_market_intel
  for select
  to anon, authenticated
  using (
    visibility = 'public'
    and review_status in ('auto', 'reviewed')
  );

drop policy if exists "om market intel internal read" on public.om_market_intel;
create policy "om market intel internal read"
  on public.om_market_intel
  for select
  to authenticated
  using (
    visibility in ('public', 'internal')
    and review_status in ('auto', 'reviewed')
    and exists (
      select 1 from public.om_memberships m
      where m.user_id = auth.uid()
        and m.status = 'active'
        and m.role in ('admin', 'analyst', 'viewer')
    )
  );

-- ----------------------------------------------------------------------------
-- 9.8 om_opportunity_events
-- ----------------------------------------------------------------------------
-- Audit/activity rows have no visibility column and are internal only. Access
-- is derived from the parent opportunity so partner-only rows stay hidden.
-- There is intentionally no public read policy.

drop policy if exists "om opportunity events internal read" on public.om_opportunity_events;
create policy "om opportunity events internal read"
  on public.om_opportunity_events
  for select
  to authenticated
  using (
    exists (
      select 1 from public.om_opportunities o
      where o.opportunity_id = om_opportunity_events.opportunity_id
        and o.visibility in ('public', 'internal')
        and o.review_status in ('auto', 'reviewed')
    )
    and exists (
      select 1 from public.om_memberships m
      where m.user_id = auth.uid()
        and m.status = 'active'
        and m.role in ('admin', 'analyst', 'viewer')
    )
  );

-- ----------------------------------------------------------------------------
-- 9.9 om_map_features
-- ----------------------------------------------------------------------------
drop policy if exists "om map features public read" on public.om_map_features;
create policy "om map features public read"
  on public.om_map_features
  for select
  to anon, authenticated
  using (visibility = 'public');

drop policy if exists "om map features internal read" on public.om_map_features;
create policy "om map features internal read"
  on public.om_map_features
  for select
  to authenticated
  using (
    visibility in ('public', 'internal')
    and exists (
      select 1 from public.om_memberships m
      where m.user_id = auth.uid()
        and m.status = 'active'
        and m.role in ('admin', 'analyst', 'viewer')
    )
  );

-- ----------------------------------------------------------------------------
-- 9.10 om_saved_views
-- ----------------------------------------------------------------------------
-- Owner-only for every command. Shared views are not enabled in v0.1/v0.2,
-- even though `is_shared` exists for forward compatibility.

drop policy if exists "om saved views owner" on public.om_saved_views;
create policy "om saved views owner"
  on public.om_saved_views
  for all
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- ----------------------------------------------------------------------------
-- 9.11 om_memberships
-- ----------------------------------------------------------------------------
-- Users can read their own membership. Admins can read and manage all rows.
-- The first admin row must be seeded with the service role.

drop policy if exists "om memberships self read" on public.om_memberships;
create policy "om memberships self read"
  on public.om_memberships
  for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "om memberships admin manage" on public.om_memberships;
create policy "om memberships admin manage"
  on public.om_memberships
  for all
  to authenticated
  using (om_private.is_admin())
  with check (om_private.is_admin());

-- ----------------------------------------------------------------------------
-- 9.12 Partner visibility template (v0.3) — NOT ENABLED
-- ----------------------------------------------------------------------------
-- Partner visibility needs an explicit scoping model (partner_org_id plus a
-- grants/scope table) before any policy is created. Do not copy this into the
-- migration until that model is designed and reviewed. Template shape:
--
-- create policy "om opportunities partner read" on public.om_opportunities
--   for select to authenticated
--   using (
--     visibility = 'partner'
--     and exists (
--       select 1 from public.om_memberships m
--       where m.user_id = auth.uid()
--         and m.status = 'active'
--         and m.role = 'partner'
--         and m.partner_org_id is not null
--         -- and exists (
--         --   select 1 from public.om_partner_grants g
--         --   where g.partner_org_id = m.partner_org_id
--         --     and g.opportunity_id = om_opportunities.opportunity_id
--         -- )
--     )
--   );
--
-- Apply the same shape to every content table carrying `visibility`.

-- ============================================================================
-- 10. Comments
-- ============================================================================

comment on table public.om_countries is
  'Country/region market container. iso_numeric joins to the Natural Earth 110m TopoJSON feature id (zero-padded to 3 chars).';

comment on column public.om_countries.iso_numeric is
  'ISO 3166-1 numeric code, zero-padded to 3 characters. Map join key; unique per country.';

comment on column public.om_countries.market_stage is
  'Market posture shown by the country fill layer: core / active / emerging / watch / none.';

comment on column public.om_countries.visibility is
  'public = safe for the anonymous map; internal = active members only; partner = reserved for v0.3 scoping.';

comment on table public.om_organizations is
  'Clients, competitors, partners, regulators, operators, EPCs and other actors. Organizations are decoupled from opportunities; roles live in om_opportunity_organizations.';

comment on table public.om_organization_presence is
  'An organization''s presence and role in a country. Unique on (org_id, country_code, role).';

comment on table public.om_sources is
  'Source catalogue. license_note records redistribution/copyright caveats; only metadata plus source links should be shown publicly.';

comment on column public.om_sources.license_note is
  'Redistribution or copyright note for this source. Confirm per-source terms before exposing host documents to partners.';

comment on table public.om_opportunities is
  'One row per opportunity (tender, pre-tender, lead, framework, award). Display status is derived, not stored.';

comment on column public.om_opportunities.public_ref is
  'Stable public identifier, format OH-OPP-YYYY-NNNN. Used for deep links and detail lookups.';

comment on column public.om_opportunities.lifecycle is
  'Stored lifecycle. closing_soon is derived by om_display_status() from deadline_at and is never stored.';

comment on column public.om_opportunities.location_confidence is
  'exact/approx require both lat and lon; country requires both to be null so the map can draw a country bubble instead of a fabricated point.';

comment on column public.om_opportunities.dedupe_key is
  'Application-computed SHA-256 dedupe key. With source_ref: sha256(source_id::text || '':'' || source_ref). Without: sha256(client_org_id::text || '':'' || title_norm || '':'' || coalesce(deadline_at::date::text, ''no-deadline'')). Never null, so the unique constraint cannot be bypassed by NULLs.';

comment on column public.om_opportunities.value_amount is
  'Disclosed amount in the original currency. Leave null when the amount was not disclosed.';

comment on column public.om_opportunities.value_currency is
  'ISO 4217 currency for value_amount. Null unless value_amount is present.';

comment on column public.om_opportunities.value_usd_est is
  'USD estimate used for map aggregation. Pair with fx_rate_date and size_source = ''estimated''. Null means unknown, not zero.';

comment on column public.om_opportunities.is_sample is
  'True for prototype/seed rows. The UI must label these as sample data and they must not be mixed with real tenders without a visible marker.';

comment on column public.om_opportunities.reviewed_by is
  'Reviewer user id. Deliberately not FK-constrained so system/batch actors can be recorded without an auth.users row.';

comment on column public.om_opportunities.visibility is
  'public = anonymous read; internal = active members; partner = reserved for v0.3 scoping.';

comment on table public.om_opportunity_organizations is
  'Organization roles on an opportunity (client, competitor, partner, regulator, ...). Primary key is (opportunity_id, org_id, role).';

comment on table public.om_market_intel is
  'Extensible country market intelligence. New information types are added as intel_type enum values plus frontend card rendering; the table shape does not change.';

comment on column public.om_market_intel.intel_type is
  'Extensibility point: add a new enum value (ALTER TYPE ... ADD VALUE) instead of adding columns. v0.1 renders 5-6 card types.';

comment on column public.om_market_intel.body_md is
  'Markdown body. Render as sanitized Markdown; never publish host-document content without a license check.';

comment on table public.om_opportunity_events is
  'Activity stream and audit trail (created/updated/lifecycle_changed/reviewed/visibility_changed). Internal only; access derives from the parent opportunity.';

comment on column public.om_opportunity_events.actor is
  'User or system actor id. Deliberately not FK-constrained so batch/system events can be recorded.';

comment on table public.om_saved_views is
  'Per-user saved filter sets. RLS is owner-only; shared views are not enabled yet.';

comment on column public.om_saved_views.user_id is
  'References auth.users(id) on delete cascade. A row is visible only to this user.';

comment on table public.om_memberships is
  'Opportunity Map access control. Enable in v0.2 when Supabase Auth is introduced. The first admin row must be seeded with the service role.';

comment on column public.om_memberships.user_id is
  'References auth.users(id) on delete cascade.';

comment on column public.om_memberships.partner_org_id is
  'Partner organization binding, used by v0.3 partner scoping. Null for internal users.';

comment on table public.om_map_features is
  'Future non-opportunity layers (facility, block, user_db). Designed in v0.1, not enabled.';

comment on column public.om_map_features.layer_id is
  'Layer key: facility / block / user_db. Layer visibility and permissions are added in a later milestone.';

comment on view public.om_map_index is
  'Lightweight first-paint map index. security_invoker = true so the caller''s RLS applies. display_status is derived at read time. Excludes pending_review/rejected rows; seed imports set auto/reviewed.';

comment on function public.om_display_status(public.om_lifecycle, timestamptz) is
  'Returns closing_soon when lifecycle is tender/bidding and the deadline is in (now, now + 14 days]; otherwise returns the lifecycle text. Stable and derived, never stored.';

comment on function public.om_set_updated_at() is
  'Sets NEW.updated_at = now() on UPDATE. Attached to tables that expose updated_at.';

comment on function om_private.is_admin() is
  'SECURITY DEFINER with pinned search_path. True when auth.uid() is an active admin in om_memberships. Used only by membership RLS policies.';
