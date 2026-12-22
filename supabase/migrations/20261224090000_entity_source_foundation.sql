-- ============================================================================
-- OceanHub convergence: unified entity / alias / source-batch foundation
-- ============================================================================
-- Source of truth: docs/prd/oceanhub-convergence.md §05,
-- docs/prd/convergence-data-foundation.md §1-2 and
-- docs/prd/entity-source-foundation.md.
--
-- This migration is additive and standalone:
--   * no foreign keys to private business data (om_opportunities, ITTer
--     ledger, local business drives) or external/private tables;
--   * no existing table, policy, function or grant is modified;
--   * all three base tables are service_role-only (no anon/authenticated
--     grants or write policies); the single public read surface is the
--     security_invoker view om_public_entities, which exposes safe columns
--     only for active rows explicitly approved via the admin RPC.
--
-- Workflow RPCs are service_role-only and authorize an explicit p_actor using
-- the same membership conventions as the existing OceanHub admin/editor
-- functions (active membership_admins owner/operator, or active om_memberships
-- admin/analyst). Viewer, partner and unlisted accounts are rejected.
-- Every successful write is recorded in public.om_admin_events.
--
-- DDL is idempotent/re-runnable (IF NOT EXISTS / OR REPLACE / DROP IF EXISTS).
-- ============================================================================

-- ============================================================================
-- 01. Enums
-- ============================================================================
do $$
begin
  create type public.om_entity_type as enum (
    'company', 'vessel', 'project', 'country', 'basin', 'capability'
  );
exception when duplicate_object then null;
end $$;

do $$
begin
  create type public.om_entity_status as enum (
    'active', 'inactive', 'merged', 'deprecated'
  );
exception when duplicate_object then null;
end $$;

do $$
begin
  create type public.om_alias_verification_status as enum (
    'unverified', 'pending', 'verified', 'rejected'
  );
exception when duplicate_object then null;
end $$;

do $$
begin
  create type public.om_source_batch_status as enum (
    'running', 'succeeded', 'partial', 'failed', 'quarantined'
  );
exception when duplicate_object then null;
end $$;

-- ============================================================================
-- 02. Entity registry
-- ============================================================================
-- One row per real-world object, keyed by a stable canonical ID. External
-- identifiers (IMO, MMSI, domain, ITTer PUB-/INV-, capability slug, ...) live
-- in om_entity_aliases, never in the canonical ID or display label.
-- Canonical ID conventions:
--   company:<slug> | vessel:<slug> (bind IMO via alias) | country:<ISO2>
--   basin:<slug> | capability:<capability-id>
--   project:<source_system>:<source_id>
create table if not exists public.om_entities (
  entity_id     uuid primary key default gen_random_uuid(),
  canonical_id  text not null unique
                  check (
                    length(canonical_id) between 3 and 240
                    and canonical_id ~ '^[a-z][a-z0-9_]*:[^[:space:]]+$'
                  ),
  entity_type   public.om_entity_type not null,
  label         text not null
                  check (length(label) between 1 and 300 and length(btrim(label)) >= 1),
  label_zh      text check (label_zh is null or length(label_zh) between 1 and 300),
  label_en      text check (label_en is null or length(label_en) between 1 and 300),
  country_code  char(2) check (country_code is null or country_code ~ '^[A-Z]{2}$'),
  status        public.om_entity_status not null default 'active',
  -- Only set through the admin-only om_set_entity_public RPC. metadata is
  -- internal-only and is never present in any public read surface.
  is_public     boolean not null default false,
  metadata      jsonb not null default '{}'::jsonb
                  check (jsonb_typeof(metadata) = 'object'),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint om_entities_canonical_prefix_chk check (
    split_part(canonical_id, ':', 1) = entity_type::text
  ),
  constraint om_entities_public_active_chk check (
    not is_public or status = 'active'
  ),
  constraint om_entities_country_code_chk check (
    entity_type <> 'country' or country_code is not null
  )
);

create index if not exists om_entities_type_idx
  on public.om_entities (entity_type);
create index if not exists om_entities_country_idx
  on public.om_entities (country_code);
create index if not exists om_entities_public_idx
  on public.om_entities (entity_id)
  where is_public and status = 'active';

-- ============================================================================
-- 03. Entity aliases / external identifiers
-- ============================================================================
-- entity_id is nullable on purpose: an alias may be observed, quarantined or
-- pending verification before it is linked to a canonical entity. Uniqueness
-- is per (entity_type, scheme, normalized_value), so the same real-world
-- identifier cannot silently point at two entities; re-registering it updates
-- or reassigns (editorial merge) the single alias row.
create table if not exists public.om_entity_aliases (
  alias_id             uuid primary key default gen_random_uuid(),
  entity_id            uuid references public.om_entities(entity_id) on delete set null,
  entity_type          public.om_entity_type not null,
  scheme               text not null
                         check (scheme ~ '^[a-z0-9][a-z0-9_.-]{0,63}$'),
  value                text not null
                         check (length(value) between 1 and 240
                           and length(btrim(value)) >= 1),
  normalized_value     text not null
                         check (length(normalized_value) between 1 and 240
                           and normalized_value = lower(btrim(normalized_value))),
  source_key           text not null default 'manual'
                         check (source_key ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  source_url           text
                         check (source_url is null or source_url ~ '^https?://[^[:space:]]+$'),
  confidence           numeric(4,3) not null default 0.500
                         check (confidence between 0 and 1),
  verification_status  public.om_alias_verification_status not null default 'unverified',
  first_observed_at    timestamptz not null default now(),
  last_observed_at     timestamptz not null default now(),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint om_entity_aliases_identity_key
    unique (entity_type, scheme, normalized_value),
  constraint om_entity_aliases_observed_chk
    check (last_observed_at >= first_observed_at)
);

create index if not exists om_entity_aliases_entity_idx
  on public.om_entity_aliases (entity_id);
create index if not exists om_entity_aliases_scheme_idx
  on public.om_entity_aliases (scheme);

-- ============================================================================
-- 04. Source batches
-- ============================================================================
-- One row per importer run / source snapshot. idempotency_key is the replay
-- guard (e.g. "<source_key>:<batch_ref>:<source_hash>"). Count contract:
--   observed_count = accepted + rejected + duplicate + quarantined
--   ingested_count = accepted + duplicate
-- A failed/partial/quarantined run never overwrites the last successful
-- timestamp; last_success_at is stamped only when status = 'succeeded'.
create table if not exists public.om_source_batches (
  batch_id            uuid primary key default gen_random_uuid(),
  idempotency_key     text not null unique
                        check (length(idempotency_key) between 1 and 500
                          and length(btrim(idempotency_key)) >= 1),
  source_key          text not null
                        check (source_key ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  batch_ref           text check (batch_ref is null or length(batch_ref) between 1 and 240),
  source_version      text check (source_version is null or length(source_version) between 1 and 240),
  source_hash         text check (source_hash is null or length(source_hash) between 1 and 240),
  started_at          timestamptz not null default now(),
  finished_at         timestamptz,
  observed_count      integer not null default 0 check (observed_count >= 0),
  ingested_count      integer not null default 0 check (ingested_count >= 0),
  accepted_count      integer not null default 0 check (accepted_count >= 0),
  rejected_count      integer not null default 0 check (rejected_count >= 0),
  duplicate_count     integer not null default 0 check (duplicate_count >= 0),
  quarantined_count   integer not null default 0 check (quarantined_count >= 0),
  status              public.om_source_batch_status not null default 'running',
  last_success_at     timestamptz,
  error_summary       text check (error_summary is null or length(error_summary) <= 2000),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint om_source_batches_source_ref_chk check (
    num_nonnulls(batch_ref, source_version, source_hash) >= 1
  ),
  constraint om_source_batches_counts_chk check (
    accepted_count + rejected_count + duplicate_count + quarantined_count = observed_count
    and ingested_count = accepted_count + duplicate_count
  ),
  constraint om_source_batches_finished_chk check (
    (status = 'running' and finished_at is null)
    or (status <> 'running' and finished_at is not null)
  ),
  constraint om_source_batches_window_chk check (
    finished_at is null or finished_at >= started_at
  )
);

create index if not exists om_source_batches_source_idx
  on public.om_source_batches (source_key, started_at desc);

-- ============================================================================
-- 05. updated_at triggers
-- ============================================================================
create or replace function public.om_entity_source_touch_updated_at()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.om_entity_source_touch_updated_at() from public,anon,authenticated;

drop trigger if exists om_entities_touch_updated_at on public.om_entities;
create trigger om_entities_touch_updated_at
  before update on public.om_entities
  for each row execute function public.om_entity_source_touch_updated_at();

drop trigger if exists om_entity_aliases_touch_updated_at on public.om_entity_aliases;
create trigger om_entity_aliases_touch_updated_at
  before update on public.om_entity_aliases
  for each row execute function public.om_entity_source_touch_updated_at();

drop trigger if exists om_source_batches_touch_updated_at on public.om_source_batches;
create trigger om_source_batches_touch_updated_at
  before update on public.om_source_batches
  for each row execute function public.om_entity_source_touch_updated_at();

-- ============================================================================
-- 06. RLS, grants and public whitelist view
-- ============================================================================
alter table public.om_entities enable row level security;
alter table public.om_entity_aliases enable row level security;
alter table public.om_source_batches enable row level security;

-- Base tables: service_role only. Aliases and batches have no API-role grants
-- or policies at all. om_entities exposes safe columns of approved public rows
-- to anon/authenticated through RLS + the security_invoker public view.
revoke all on table public.om_entities, public.om_entity_aliases, public.om_source_batches
  from public, anon, authenticated;
grant select, insert, update, delete on table
  public.om_entities, public.om_entity_aliases, public.om_source_batches
  to service_role;

grant select (
  entity_id,
  canonical_id,
  entity_type,
  label,
  label_zh,
  label_en,
  country_code,
  status,
  is_public,
  created_at,
  updated_at
) on public.om_entities to anon, authenticated;

drop policy if exists "om entities public read" on public.om_entities;
create policy "om entities public read"
  on public.om_entities
  for select
  to anon, authenticated
  using (is_public and status = 'active');

-- Public whitelist view: safe columns only, never metadata or is_public.
drop view if exists public.om_public_entities;
create view public.om_public_entities
with (security_invoker = true) as
select
  e.entity_id,
  e.canonical_id,
  e.entity_type,
  e.label,
  e.label_zh,
  e.label_en,
  e.country_code,
  e.status,
  e.created_at,
  e.updated_at
from public.om_entities e
where e.is_public and e.status = 'active';

revoke all on table public.om_public_entities from public, anon, authenticated;
grant select on table public.om_public_entities to anon, authenticated, service_role;

-- ============================================================================
-- 07. Service-role-only workflow functions
-- ============================================================================
-- Shared actor authorization helper, matching existing OceanHub conventions.
create or replace function public.om_entity_actor_role(p_actor uuid)
returns text language sql stable security invoker set search_path=public,pg_temp as $$
  select case
    when p_actor is null then null
    when exists(
      select 1 from public.membership_admins a
      where a.user_id = p_actor and a.active and a.role in ('owner', 'operator')
    ) then 'admin'
    else (
      select m.role::text from public.om_memberships m
      where m.user_id = p_actor and m.status = 'active'
    )
  end;
$$;
revoke all on function public.om_entity_actor_role(uuid) from public,anon,authenticated;
grant execute on function public.om_entity_actor_role(uuid) to service_role;

-- Upsert an entity by stable canonical_id. Editors (admin/analyst) only;
-- partner/external scopes are explicitly rejected. New rows always start
-- is_public = false; is_public is only changed through the admin RPC below.
create or replace function public.om_upsert_entity(p_actor uuid, p_entity jsonb)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  r text;
  v_canonical_id text;
  v_entity_type public.om_entity_type;
  v_label text;
  v_label_zh text;
  v_label_en text;
  v_country_code char(2);
  v_status text;
  v_status_enum public.om_entity_status;
  v_metadata jsonb;
  result public.om_entities;
begin
  r := public.om_entity_actor_role(p_actor);
  if r = 'partner' then
    raise exception 'Partner/external accounts cannot modify OceanHub entity registry'
      using errcode = '42501';
  end if;
  if r is null or r not in ('admin', 'analyst') then
    raise exception 'OceanHub editor required' using errcode = '42501';
  end if;
  if jsonb_typeof(p_entity) is distinct from 'object' then
    raise exception 'Invalid entity payload' using errcode = '22023';
  end if;

  v_canonical_id := btrim(coalesce(p_entity->>'canonical_id', ''));
  v_label := btrim(coalesce(p_entity->>'label', ''));
  if v_canonical_id = '' or btrim(coalesce(p_entity->>'entity_type', '')) = '' or v_label = '' then
    raise exception 'canonical_id, entity_type and label are required' using errcode = '22023';
  end if;
  v_entity_type := (p_entity->>'entity_type')::public.om_entity_type;
  v_label_zh := nullif(btrim(coalesce(p_entity->>'label_zh', '')), '');
  v_label_en := nullif(btrim(coalesce(p_entity->>'label_en', '')), '');
  v_country_code := nullif(upper(btrim(coalesce(p_entity->>'country_code', ''))), '');
  v_status := coalesce(nullif(btrim(coalesce(p_entity->>'status', '')), ''), 'active');
  if v_status not in ('active', 'inactive', 'merged', 'deprecated') then
    raise exception 'Invalid entity status' using errcode = '22023';
  end if;
  v_status_enum := v_status::public.om_entity_status;
  v_metadata := coalesce(p_entity->'metadata', '{}'::jsonb);
  if jsonb_typeof(v_metadata) <> 'object' then
    raise exception 'Entity metadata must be a JSON object' using errcode = '22023';
  end if;

  insert into public.om_entities(
    canonical_id, entity_type, label, label_zh, label_en, country_code,
    status, is_public, metadata, created_at, updated_at
  ) values (
    v_canonical_id, v_entity_type, v_label, v_label_zh, v_label_en, v_country_code,
    v_status_enum, false, v_metadata, now(), now()
  )
  on conflict (canonical_id) do update set
    entity_type = excluded.entity_type,
    label = excluded.label,
    label_zh = excluded.label_zh,
    label_en = excluded.label_en,
    country_code = excluded.country_code,
    status = excluded.status,
    is_public = case
      when excluded.status = 'active' then om_entities.is_public
      else false
    end,
    metadata = excluded.metadata,
    updated_at = now()
  returning * into result;

  insert into public.om_admin_events(actor_user_id, action, target_id, payload)
  values (
    p_actor,
    'upsert_entity',
    result.entity_id::text,
    jsonb_build_object(
      'canonical_id', result.canonical_id,
      'entity_type', result.entity_type,
      'status', result.status
    )
  );

  return jsonb_build_object(
    'entityId', result.entity_id,
    'canonicalId', result.canonical_id,
    'entityType', result.entity_type,
    'status', result.status,
    'isPublic', result.is_public
  );
end $$;
revoke all on function public.om_upsert_entity(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.om_upsert_entity(uuid,jsonb) to service_role;

-- Upsert an alias/identifier by (entity_type, scheme, normalized_value).
-- normalized_value is derived as lower(collapse-whitespace(btrim(value))) so
-- casing/whitespace variants collapse onto one row. entity_id is optional; a
-- non-null entity_id must exist and match entity_type. Re-registering an
-- existing alias updates its observations and, when entity_id is supplied,
-- reassigns it to that entity (editorial merge of duplicate entities).
create or replace function public.om_upsert_entity_alias(p_actor uuid, p_alias jsonb)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  r text;
  v_entity_type public.om_entity_type;
  v_scheme text;
  v_value text;
  v_normalized text;
  v_entity_id uuid;
  v_entity_type_lookup public.om_entity_type;
  v_source_key text;
  v_source_url text;
  v_confidence numeric(4,3);
  v_verification public.om_alias_verification_status;
  v_first_observed timestamptz;
  v_last_observed timestamptz;
  result public.om_entity_aliases;
begin
  r := public.om_entity_actor_role(p_actor);
  if r = 'partner' then
    raise exception 'Partner/external accounts cannot modify OceanHub entity registry'
      using errcode = '42501';
  end if;
  if r is null or r not in ('admin', 'analyst') then
    raise exception 'OceanHub editor required' using errcode = '42501';
  end if;
  if jsonb_typeof(p_alias) is distinct from 'object' then
    raise exception 'Invalid alias payload' using errcode = '22023';
  end if;

  if btrim(coalesce(p_alias->>'entity_type', '')) = ''
     or btrim(coalesce(p_alias->>'scheme', '')) = ''
     or btrim(coalesce(p_alias->>'value', '')) = '' then
    raise exception 'entity_type, scheme and value are required' using errcode = '22023';
  end if;
  v_entity_type := (p_alias->>'entity_type')::public.om_entity_type;
  v_scheme := lower(btrim(p_alias->>'scheme'));
  v_value := btrim(p_alias->>'value');
  v_normalized := lower(regexp_replace(v_value, '[[:space:]]+', ' ', 'g'));
  if length(v_value) < 1 or length(v_value) > 240 or length(v_normalized) < 1 then
    raise exception 'Invalid alias value' using errcode = '22023';
  end if;

  v_entity_id := nullif(btrim(coalesce(p_alias->>'entity_id', '')), '')::uuid;
  if v_entity_id is not null then
    select e.entity_type into v_entity_type_lookup
    from public.om_entities e where e.entity_id = v_entity_id;
    if v_entity_type_lookup is null then
      raise exception 'Referenced entity not found' using errcode = '23503';
    end if;
    if v_entity_type_lookup <> v_entity_type then
      raise exception 'Alias entity_type does not match referenced entity' using errcode = '22023';
    end if;
  end if;

  v_source_key := coalesce(nullif(btrim(coalesce(p_alias->>'source_key', '')), ''), 'manual');
  v_source_url := nullif(btrim(coalesce(p_alias->>'source_url', '')), '');
  v_confidence := coalesce((p_alias->>'confidence')::numeric(4,3), 0.500);
  v_verification := coalesce(
    nullif(btrim(coalesce(p_alias->>'verification_status', '')), ''),
    'unverified'
  )::public.om_alias_verification_status;
  v_first_observed := coalesce((p_alias->>'first_observed_at')::timestamptz, now());
  v_last_observed := coalesce((p_alias->>'last_observed_at')::timestamptz, now());
  if v_last_observed < v_first_observed then
    raise exception 'last_observed_at is before first_observed_at' using errcode = '22023';
  end if;

  insert into public.om_entity_aliases(
    entity_id, entity_type, scheme, value, normalized_value,
    source_key, source_url, confidence, verification_status,
    first_observed_at, last_observed_at, created_at, updated_at
  ) values (
    v_entity_id, v_entity_type, v_scheme, v_value, v_normalized,
    v_source_key, v_source_url, v_confidence, v_verification,
    v_first_observed, v_last_observed, now(), now()
  )
  on conflict (entity_type, scheme, normalized_value) do update set
    entity_id = coalesce(excluded.entity_id, om_entity_aliases.entity_id),
    value = excluded.value,
    source_key = excluded.source_key,
    source_url = excluded.source_url,
    confidence = excluded.confidence,
    verification_status = case
      when om_entity_aliases.verification_status = 'verified'
       and excluded.verification_status in ('unverified', 'pending')
      then om_entity_aliases.verification_status
      else excluded.verification_status
    end,
    first_observed_at = least(om_entity_aliases.first_observed_at, excluded.first_observed_at),
    last_observed_at = greatest(om_entity_aliases.last_observed_at, excluded.last_observed_at),
    updated_at = now()
  returning * into result;

  insert into public.om_admin_events(actor_user_id, action, target_id, payload)
  values (
    p_actor,
    'upsert_entity_alias',
    result.alias_id::text,
    jsonb_build_object(
      'entity_id', result.entity_id,
      'entity_type', result.entity_type,
      'scheme', result.scheme
    )
  );

  return jsonb_build_object(
    'aliasId', result.alias_id,
    'entityId', result.entity_id,
    'entityType', result.entity_type,
    'scheme', result.scheme,
    'normalizedValue', result.normalized_value,
    'verificationStatus', result.verification_status,
    'confidence', result.confidence
  );
end $$;
revoke all on function public.om_upsert_entity_alias(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.om_upsert_entity_alias(uuid,jsonb) to service_role;

-- Record (or replay) a source batch by unique idempotency_key. First write
-- wins: replaying the same key returns the existing row with replayed=true,
-- writes no duplicate row and emits no duplicate audit event. A key reused for
-- a different source_key is rejected. last_success_at is stamped only for a
-- succeeded batch; failed/partial/quarantined runs leave it null on their row
-- and never alter previously recorded batches.
create or replace function public.om_record_source_batch(p_actor uuid, p_batch jsonb)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  r text;
  v_idempotency_key text;
  v_source_key text;
  v_batch_ref text;
  v_source_version text;
  v_source_hash text;
  v_started_at timestamptz;
  v_finished_at timestamptz;
  v_status text;
  v_status_enum public.om_source_batch_status;
  v_observed integer;
  v_ingested integer;
  v_accepted integer;
  v_rejected integer;
  v_duplicate integer;
  v_quarantined integer;
  v_last_success_at timestamptz;
  v_error_summary text;
  result public.om_source_batches;
  existing public.om_source_batches;
begin
  r := public.om_entity_actor_role(p_actor);
  if r = 'partner' then
    raise exception 'Partner/external accounts cannot record OceanHub source batches'
      using errcode = '42501';
  end if;
  if r is null or r not in ('admin', 'analyst') then
    raise exception 'OceanHub editor required' using errcode = '42501';
  end if;
  if jsonb_typeof(p_batch) is distinct from 'object' then
    raise exception 'Invalid source batch payload' using errcode = '22023';
  end if;

  v_idempotency_key := btrim(coalesce(p_batch->>'idempotency_key', ''));
  v_source_key := btrim(coalesce(p_batch->>'source_key', ''));
  if v_idempotency_key = '' or v_source_key = '' then
    raise exception 'idempotency_key and source_key are required' using errcode = '22023';
  end if;
  v_batch_ref := nullif(btrim(coalesce(p_batch->>'batch_ref', '')), '');
  v_source_version := nullif(btrim(coalesce(p_batch->>'source_version', '')), '');
  v_source_hash := nullif(btrim(coalesce(p_batch->>'source_hash', '')), '');
  if num_nonnulls(v_batch_ref, v_source_version, v_source_hash) = 0 then
    raise exception 'One of batch_ref, source_version or source_hash is required'
      using errcode = '22023';
  end if;

  v_status := coalesce(nullif(btrim(coalesce(p_batch->>'status', '')), ''), 'running');
  if v_status not in ('running', 'succeeded', 'partial', 'failed', 'quarantined') then
    raise exception 'Invalid source batch status' using errcode = '22023';
  end if;
  v_status_enum := v_status::public.om_source_batch_status;

  v_started_at := coalesce((p_batch->>'started_at')::timestamptz, now());
  v_finished_at := case
    when v_status = 'running' then null
    else coalesce((p_batch->>'finished_at')::timestamptz, now())
  end;
  if v_finished_at is not null and v_finished_at < v_started_at then
    raise exception 'finished_at is before started_at' using errcode = '22023';
  end if;

  v_observed := coalesce((p_batch->>'observed_count')::integer, 0);
  v_ingested := coalesce((p_batch->>'ingested_count')::integer, 0);
  v_accepted := coalesce((p_batch->>'accepted_count')::integer, 0);
  v_rejected := coalesce((p_batch->>'rejected_count')::integer, 0);
  v_duplicate := coalesce((p_batch->>'duplicate_count')::integer, 0);
  v_quarantined := coalesce((p_batch->>'quarantined_count')::integer, 0);
  if least(v_observed, v_ingested, v_accepted, v_rejected, v_duplicate, v_quarantined) < 0 then
    raise exception 'Source batch counts must be non-negative' using errcode = '22023';
  end if;
  if v_accepted + v_rejected + v_duplicate + v_quarantined <> v_observed
     or v_ingested <> v_accepted + v_duplicate then
    raise exception 'Inconsistent source batch counts' using errcode = '23514';
  end if;

  v_last_success_at := case when v_status = 'succeeded' then v_finished_at else null end;
  v_error_summary := nullif(left(btrim(coalesce(p_batch->>'error_summary', '')), 2000), '');

  insert into public.om_source_batches(
    idempotency_key, source_key, batch_ref, source_version, source_hash,
    started_at, finished_at, observed_count, ingested_count,
    accepted_count, rejected_count, duplicate_count, quarantined_count,
    status, last_success_at, error_summary, created_at, updated_at
  ) values (
    v_idempotency_key, v_source_key, v_batch_ref, v_source_version, v_source_hash,
    v_started_at, v_finished_at, v_observed, v_ingested,
    v_accepted, v_rejected, v_duplicate, v_quarantined,
    v_status_enum, v_last_success_at, v_error_summary, now(), now()
  )
  on conflict (idempotency_key) do nothing
  returning * into result;

  if result.batch_id is null then
    select * into existing from public.om_source_batches
      where idempotency_key = v_idempotency_key;
    if existing.batch_id is null then
      raise exception 'Source batch replay lookup failed' using errcode = 'P0001';
    end if;
    if existing.source_key <> v_source_key then
      raise exception 'Idempotency key already used for a different source'
        using errcode = '23505';
    end if;
    return jsonb_build_object(
      'batchId', existing.batch_id,
      'idempotencyKey', existing.idempotency_key,
      'sourceKey', existing.source_key,
      'status', existing.status,
      'observedCount', existing.observed_count,
      'ingestedCount', existing.ingested_count,
      'acceptedCount', existing.accepted_count,
      'rejectedCount', existing.rejected_count,
      'duplicateCount', existing.duplicate_count,
      'quarantinedCount', existing.quarantined_count,
      'lastSuccessAt', existing.last_success_at,
      'replayed', true
    );
  end if;

  insert into public.om_admin_events(actor_user_id, action, target_id, payload)
  values (
    p_actor,
    'record_source_batch',
    result.batch_id::text,
    jsonb_build_object(
      'source_key', result.source_key,
      'status', result.status,
      'observed_count', result.observed_count,
      'ingested_count', result.ingested_count,
      'accepted_count', result.accepted_count,
      'rejected_count', result.rejected_count,
      'duplicate_count', result.duplicate_count,
      'quarantined_count', result.quarantined_count
    )
  );

  return jsonb_build_object(
    'batchId', result.batch_id,
    'idempotencyKey', result.idempotency_key,
    'sourceKey', result.source_key,
    'status', result.status,
    'observedCount', result.observed_count,
    'ingestedCount', result.ingested_count,
    'acceptedCount', result.accepted_count,
    'rejectedCount', result.rejected_count,
    'duplicateCount', result.duplicate_count,
    'quarantinedCount', result.quarantined_count,
    'lastSuccessAt', result.last_success_at,
    'replayed', false
  );
end $$;
revoke all on function public.om_record_source_batch(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.om_record_source_batch(uuid,jsonb) to service_role;

-- Admin-only explicit public approval for an active entity. Public view only
-- ever exposes rows approved here; metadata stays internal.
create or replace function public.om_set_entity_public(
  p_actor uuid, p_entity_id uuid, p_public boolean
) returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  r text;
  e public.om_entities;
begin
  r := public.om_entity_actor_role(p_actor);
  if r = 'partner' then
    raise exception 'Partner/external accounts cannot publish OceanHub entities'
      using errcode = '42501';
  end if;
  if r is distinct from 'admin' then
    raise exception 'OceanHub administrator required' using errcode = '42501';
  end if;
  select * into e from public.om_entities where entity_id = p_entity_id for update;
  if e.entity_id is null then
    raise exception 'Entity not found' using errcode = 'P0002';
  end if;
  if p_public and e.status <> 'active' then
    raise exception 'Only active entities can be exposed publicly' using errcode = '23514';
  end if;

  update public.om_entities
    set is_public = p_public, updated_at = now()
    where entity_id = p_entity_id
    returning * into e;

  insert into public.om_admin_events(actor_user_id, action, target_id, payload)
  values (
    p_actor,
    'set_entity_public',
    e.entity_id::text,
    jsonb_build_object('is_public', e.is_public)
  );

  return jsonb_build_object(
    'entityId', e.entity_id,
    'canonicalId', e.canonical_id,
    'isPublic', e.is_public
  );
end $$;
revoke all on function public.om_set_entity_public(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.om_set_entity_public(uuid,uuid,boolean) to service_role;

-- ============================================================================
-- 08. Comments
-- ============================================================================
comment on table public.om_entities is
  'Unified entity registry (company/vessel/project/country/basin/capability) with stable canonical_id. Service-role-only; metadata is internal-only.';

comment on column public.om_entities.canonical_id is
  'Stable canonical ID: company:<slug>, vessel:<slug>, project:<source_system>:<source_id>, country:<ISO2>, basin:<slug>, capability:<id>. Prefix must match entity_type.';

comment on column public.om_entities.is_public is
  'Public whitelist approval flag. Set only through admin-only om_set_entity_public; forced false when status is not active.';

comment on column public.om_entities.metadata is
  'Internal governance metadata. Never granted to anon/authenticated and absent from om_public_entities.';

comment on table public.om_entity_aliases is
  'External identifiers/aliases for entities (IMO, MMSI, callsign, domain, ticker, ITTer public_ref, capability id, names). Uniqueness per (entity_type, scheme, normalized_value); entity_id is nullable until linked.';

comment on column public.om_entity_aliases.normalized_value is
  'Derived lower(collapse-whitespace(btrim(value))); forms the uniqueness key with entity_type and scheme.';

comment on table public.om_source_batches is
  'Append-style source batch/version ledger. idempotency_key is unique; replay returns the existing row without duplication. Failed/partial/quarantined runs never overwrite last success.';

comment on view public.om_public_entities is
  'Public whitelist view (security_invoker). Safe columns only for is_public and active entities; metadata is never exposed.';

comment on function public.om_entity_actor_role(uuid) is
  'Service-role helper resolving explicit p_actor to admin/analyst/viewer/partner from membership_admins + om_memberships.';

comment on function public.om_upsert_entity(uuid,jsonb) is
  'Service-role editor upsert by canonical_id. Starts unlisted (is_public=false); preserves is_public on active updates, clears it on inactive status. Audited.';

comment on function public.om_upsert_entity_alias(uuid,jsonb) is
  'Service-role editor alias upsert by (entity_type, scheme, normalized_value). Optional entity_id link; re-registration can reassign the alias to merge duplicates. Audited.';

comment on function public.om_record_source_batch(uuid,jsonb) is
  'Service-role editor source batch recorder. Unique idempotency_key; replay is side-effect free; counts must satisfy observed=accepted+rejected+duplicate+quarantined and ingested=accepted+duplicate. Audited on first write only.';

comment on function public.om_set_entity_public(uuid,uuid,boolean) is
  'Service-role administrator public approval toggle for active entities. Audited.';
