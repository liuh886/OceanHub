-- ============================================================================
-- OceanHub unified workspace roles & module scopes (Option A + module scopes)
-- ============================================================================
-- Goals:
--   1. Preserve `public.membership_admins` as the shared global authority
--      without touching Hao Apps billing tables or other products.
--   2. Expose `'owner'` distinctly in workspace role helpers while keeping
--      `om_private.effective_role()` returning `'admin'` for full backwards
--      compatibility with existing migrations and RPCs.
--   3. Add optional per-user module scope overrides (`om_memberships.scopes`).
--      An empty `{}` preserves exact role defaults for every existing member.
--   4. Enforce module scopes in Postgres RLS AND service-role RPCs so a
--      KB-only member cannot read internal ITT rows or intelligence layers
--      even via direct PostgREST calls.
--   5. Prevent global operators from modifying an active global owner row via
--      `om_set_member`, and reject untrusted `member_manage` scope overrides.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 01. Module scopes column on om_memberships
-- ----------------------------------------------------------------------------
alter table public.om_memberships
  add column if not exists scopes jsonb not null default '{}'::jsonb;

alter table public.om_memberships
  drop constraint if exists om_memberships_scopes_object_chk;
alter table public.om_memberships
  add constraint om_memberships_scopes_object_chk
  check (jsonb_typeof(scopes) = 'object');

comment on column public.om_memberships.scopes is
  'Optional per-user boolean overrides for OceanHub modules (map_internal, intel_layers, kb, supplier_review, workspace_edit, publish_review). Empty {} inherits role defaults. member_manage is strictly global owner/operator only.';

-- ----------------------------------------------------------------------------
-- 02. Canonical internal role & scope helpers
-- ----------------------------------------------------------------------------
-- Note on security: zero-arg / p_scope-only functions bound to auth.uid() are
-- granted to `authenticated` so callers can never probe another user's roles.
-- Explicit `p_actor` helpers are strictly revoked from public/anon/authenticated
-- and granted only to `service_role`.
grant usage on schema om_private to service_role;

create or replace function om_private.resolve_scopes(
  p_role text,
  p_global_role text,
  p_overrides jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  base jsonb;
  k text;
  allowed_override text[] := array[
    'map_internal',
    'intel_layers',
    'kb',
    'supplier_review',
    'workspace_edit',
    'publish_review'
  ];
begin
  if p_global_role in ('owner', 'operator') then
    return jsonb_build_object(
      'map_internal', true,
      'intel_layers', true,
      'kb', true,
      'supplier_review', true,
      'workspace_edit', true,
      'publish_review', true,
      'member_manage', true
    );
  end if;

  if p_role = 'admin' then
    base := jsonb_build_object(
      'map_internal', true,
      'intel_layers', true,
      'kb', true,
      'supplier_review', true,
      'workspace_edit', true,
      'publish_review', true,
      'member_manage', false
    );
  elsif p_role = 'analyst' then
    base := jsonb_build_object(
      'map_internal', true,
      'intel_layers', true,
      'kb', true,
      'supplier_review', false,
      'workspace_edit', true,
      'publish_review', false,
      'member_manage', false
    );
  elsif p_role = 'viewer' then
    base := jsonb_build_object(
      'map_internal', true,
      'intel_layers', true,
      'kb', true,
      'supplier_review', false,
      'workspace_edit', false,
      'publish_review', false,
      'member_manage', false
    );
  else
    return jsonb_build_object(
      'map_internal', false,
      'intel_layers', false,
      'kb', false,
      'supplier_review', false,
      'workspace_edit', false,
      'publish_review', false,
      'member_manage', false
    );
  end if;

  if p_overrides is not null and jsonb_typeof(p_overrides) = 'object' then
    foreach k in array allowed_override loop
      if p_overrides ? k and jsonb_typeof(p_overrides -> k) = 'boolean' then
        base := jsonb_set(base, array[k], p_overrides -> k, true);
      end if;
    end loop;
  end if;

  return base;
end;
$$;
revoke all on function om_private.resolve_scopes(text, text, jsonb) from public, anon, authenticated;
grant execute on function om_private.resolve_scopes(text, text, jsonb) to service_role;

create or replace function om_private.validate_scope_overrides(p_scopes jsonb)
returns jsonb
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  entry record;
  allowed_override text[] := array[
    'map_internal',
    'intel_layers',
    'kb',
    'supplier_review',
    'workspace_edit',
    'publish_review'
  ];
begin
  if p_scopes is null then
    return '{}'::jsonb;
  end if;
  if jsonb_typeof(p_scopes) <> 'object' then
    raise exception 'Scopes must be a JSON object' using errcode = '22023';
  end if;
  for entry in select key, value from jsonb_each(p_scopes) loop
    if not (entry.key = any(allowed_override)) then
      raise exception 'Disallowed scope key: %', entry.key using errcode = '22023';
    end if;
    if jsonb_typeof(entry.value) <> 'boolean' then
      raise exception 'Scope value must be boolean for key: %', entry.key using errcode = '22023';
    end if;
  end loop;
  return p_scopes;
end;
$$;
revoke all on function om_private.validate_scope_overrides(jsonb) from public, anon, authenticated;
grant execute on function om_private.validate_scope_overrides(jsonb) to service_role;

create or replace function om_private.actor_scopes(p_actor uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select om_private.resolve_scopes(
    (select m.role::text from public.om_memberships m
      where m.user_id = p_actor and m.status = 'active'
        and m.role in ('admin', 'analyst', 'viewer')),
    (select a.role::text from public.membership_admins a
      where a.user_id = p_actor and a.active
        and a.role in ('owner', 'operator', 'viewer')),
    (select m.scopes from public.om_memberships m
      where m.user_id = p_actor and m.status = 'active'
        and m.role in ('admin', 'analyst', 'viewer'))
  );
$$;
revoke all on function om_private.actor_scopes(uuid) from public, anon, authenticated;
grant execute on function om_private.actor_scopes(uuid) to service_role;

create or replace function om_private.actor_has_scope(p_actor uuid, p_scope text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when p_actor is null then false
    else coalesce((om_private.actor_scopes(p_actor) ->> p_scope)::boolean, false)
  end;
$$;
revoke all on function om_private.actor_has_scope(uuid, text) from public, anon, authenticated;
grant execute on function om_private.actor_has_scope(uuid, text) to service_role;

-- Caller-scoped helpers bound strictly to auth.uid()
create or replace function om_private.effective_global_role()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when auth.uid() is null then null
    else (select a.role::text from public.membership_admins a
          where a.user_id = auth.uid() and a.active
            and a.role in ('owner', 'operator', 'viewer'))
  end;
$$;
revoke all on function om_private.effective_global_role() from public, anon, authenticated;
grant execute on function om_private.effective_global_role() to authenticated;

create or replace function om_private.effective_workspace_role()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when auth.uid() is null then null
    when exists(select 1 from public.membership_admins a
                where a.user_id = auth.uid() and a.active and a.role = 'owner') then 'owner'
    when exists(select 1 from public.membership_admins a
                where a.user_id = auth.uid() and a.active and a.role = 'operator') then 'admin'
    else (select m.role::text from public.om_memberships m
          where m.user_id = auth.uid() and m.status = 'active'
            and m.role in ('admin', 'analyst', 'viewer'))
  end;
$$;
revoke all on function om_private.effective_workspace_role() from public, anon, authenticated;
grant execute on function om_private.effective_workspace_role() to authenticated;

create or replace function om_private.is_owner()
returns boolean
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select coalesce(om_private.effective_global_role() = 'owner', false);
$$;
revoke all on function om_private.is_owner() from public, anon, authenticated;
grant execute on function om_private.is_owner() to authenticated;

create or replace function om_private.effective_scopes()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when auth.uid() is null then om_private.resolve_scopes(null, null, '{}'::jsonb)
    else om_private.actor_scopes(auth.uid())
  end;
$$;
revoke all on function om_private.effective_scopes() from public, anon, authenticated;
grant execute on function om_private.effective_scopes() to authenticated;

create or replace function om_private.has_scope(p_scope text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when auth.uid() is null then false
    else coalesce((om_private.actor_scopes(auth.uid()) ->> p_scope)::boolean, false)
  end;
$$;
revoke all on function om_private.has_scope(text) from public, anon, authenticated;
grant execute on function om_private.has_scope(text) to authenticated;

create or replace function om_private.can_edit()
returns boolean
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select coalesce(om_private.has_scope('workspace_edit'), false);
$$;
revoke all on function om_private.can_edit() from public, anon, authenticated;
grant execute on function om_private.can_edit() to authenticated;

-- ----------------------------------------------------------------------------
-- 03. Replace legacy inline internal RLS policies with scope-aware policies
-- ----------------------------------------------------------------------------
drop policy if exists "om countries internal read" on public.om_countries;
drop policy if exists "om active members read" on public.om_countries;
create policy "om countries scope read" on public.om_countries
  for select to authenticated
  using (visibility in ('public', 'internal') and (om_private.has_scope('map_internal') or om_private.has_scope('workspace_edit')));

drop policy if exists "om organizations internal read" on public.om_organizations;
drop policy if exists "om active members read" on public.om_organizations;
create policy "om organizations scope read" on public.om_organizations
  for select to authenticated
  using (visibility in ('public', 'internal') and (om_private.has_scope('map_internal') or om_private.has_scope('workspace_edit')));

drop policy if exists "om organization presence internal read" on public.om_organization_presence;
drop policy if exists "om active members read" on public.om_organization_presence;
create policy "om organization presence scope read" on public.om_organization_presence
  for select to authenticated
  using (
    visibility in ('public', 'internal')
    and exists (select 1 from public.om_organizations g where g.org_id = om_organization_presence.org_id and g.visibility in ('public', 'internal'))
    and exists (select 1 from public.om_countries c where c.country_code = om_organization_presence.country_code and c.visibility in ('public', 'internal'))
    and (om_private.has_scope('map_internal') or om_private.has_scope('workspace_edit'))
  );

drop policy if exists "om sources internal read" on public.om_sources;
drop policy if exists "om active members read" on public.om_sources;
create policy "om sources scope read" on public.om_sources
  for select to authenticated
  using (visibility in ('public', 'internal') and (om_private.has_scope('map_internal') or om_private.has_scope('workspace_edit')));

drop policy if exists "om opportunities internal read" on public.om_opportunities;
drop policy if exists "om active members read" on public.om_opportunities;
drop policy if exists "om editors inspect drafts" on public.om_opportunities;
create policy "om opportunities scope read" on public.om_opportunities
  for select to authenticated
  using (visibility in ('public', 'internal') and review_status in ('auto', 'reviewed') and om_private.has_scope('map_internal'));
create policy "om opportunities editor drafts" on public.om_opportunities
  for select to authenticated
  using (visibility in ('public', 'internal') and om_private.has_scope('workspace_edit'));

drop policy if exists "om opportunity organizations internal read" on public.om_opportunity_organizations;
create policy "om opportunity organizations scope read" on public.om_opportunity_organizations
  for select to authenticated
  using (
    exists (
      select 1 from public.om_opportunities o
      where o.opportunity_id = om_opportunity_organizations.opportunity_id
        and o.visibility in ('public', 'internal')
        and (
          (o.review_status in ('auto', 'reviewed') and om_private.has_scope('map_internal'))
          or om_private.has_scope('workspace_edit')
        )
    )
    and exists (
      select 1 from public.om_organizations g
      where g.org_id = om_opportunity_organizations.org_id
        and g.visibility in ('public', 'internal')
    )
  );

drop policy if exists "om market intel internal read" on public.om_market_intel;
drop policy if exists "om active members read" on public.om_market_intel;
drop policy if exists "om editors inspect drafts" on public.om_market_intel;
create policy "om market intel scope read" on public.om_market_intel
  for select to authenticated
  using (visibility in ('public', 'internal') and review_status in ('auto', 'reviewed') and om_private.has_scope('map_internal'));
create policy "om market intel editor drafts" on public.om_market_intel
  for select to authenticated
  using (visibility in ('public', 'internal') and om_private.has_scope('workspace_edit'));

drop policy if exists "om opportunity events internal read" on public.om_opportunity_events;
create policy "om opportunity events scope read" on public.om_opportunity_events
  for select to authenticated
  using (
    exists (
      select 1 from public.om_opportunities o
      where o.opportunity_id = om_opportunity_events.opportunity_id
        and o.visibility in ('public', 'internal')
        and (
          (o.review_status in ('auto', 'reviewed') and om_private.has_scope('map_internal'))
          or om_private.has_scope('workspace_edit')
        )
    )
  );

drop policy if exists "om layers approved internal" on public.om_layers;
drop policy if exists "om layers editor drafts" on public.om_layers;
create policy "om layers scope internal" on public.om_layers
  for select to authenticated
  using (visibility in ('public', 'internal') and review_status = 'reviewed' and om_private.has_scope('intel_layers'));
create policy "om layers editor drafts" on public.om_layers
  for select to authenticated
  using (visibility in ('public', 'internal') and om_private.has_scope('workspace_edit'));

drop policy if exists "om features approved internal" on public.om_map_features;
drop policy if exists "om features editor drafts" on public.om_map_features;
create policy "om features scope internal" on public.om_map_features
  for select to authenticated
  using (
    visibility in ('public', 'internal')
    and review_status = 'reviewed'
    and not is_sample
    and om_private.has_scope('intel_layers')
    and exists (
      select 1 from public.om_layers l
      where l.layer_id = om_map_features.layer_id
        and l.visibility in ('public', 'internal')
        and l.review_status = 'reviewed'
    )
  );
create policy "om features editor drafts" on public.om_map_features
  for select to authenticated
  using (
    visibility in ('public', 'internal')
    and om_private.has_scope('workspace_edit')
    and exists (
      select 1 from public.om_layers l
      where l.layer_id = om_map_features.layer_id
    )
  );

-- ----------------------------------------------------------------------------
-- 04. Upgrade om_set_member with scope validation and owner protection
-- ----------------------------------------------------------------------------
drop function if exists public.om_set_member(uuid, uuid, text, text, text, text);
create or replace function public.om_set_member(
  p_actor uuid,
  p_target uuid,
  p_role text,
  p_status text,
  p_reason text default '',
  p_email text default null,
  p_scopes jsonb default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  actor_global text;
  target_global text;
  clean_scopes jsonb;
  result public.om_memberships;
begin
  select a.role::text into actor_global
  from public.membership_admins a
  where a.user_id = p_actor and a.active and a.role in ('owner', 'operator');

  if actor_global is null then
    raise exception 'Global administrator required' using errcode = '42501';
  end if;

  if p_role not in ('admin', 'analyst', 'viewer') or p_status not in ('active', 'suspended') then
    raise exception 'Invalid membership';
  end if;

  select a.role::text into target_global
  from public.membership_admins a
  where a.user_id = p_target and a.active and a.role = 'owner';

  if target_global = 'owner' and actor_global <> 'owner' then
    raise exception 'Global owner membership cannot be modified by an operator' using errcode = '42501';
  end if;

  if p_scopes is not null then
    clean_scopes := om_private.validate_scope_overrides(p_scopes);
  end if;

  insert into public.om_memberships(user_id, email, role, status, scopes, invited_by)
  values(
    p_target,
    p_email,
    p_role::public.om_membership_role,
    p_status::public.om_membership_status,
    coalesce(clean_scopes, '{}'::jsonb),
    p_actor
  )
  on conflict(user_id) do update set
    role = excluded.role,
    status = excluded.status,
    email = excluded.email,
    scopes = case when p_scopes is null then public.om_memberships.scopes else excluded.scopes end
  returning * into result;

  if result.user_id is null then
    raise exception 'User not found';
  end if;

  insert into public.om_admin_events(actor_user_id, action, target_id, payload)
  values(
    p_actor,
    'set_member',
    p_target::text,
    jsonb_build_object(
      'role', p_role,
      'status', p_status,
      'scopes', result.scopes,
      'reason', left(p_reason, 500)
    )
  );
  return to_jsonb(result);
end;
$$;
revoke all on function public.om_set_member(uuid, uuid, text, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.om_set_member(uuid, uuid, text, text, text, text, jsonb) to service_role;

-- ----------------------------------------------------------------------------
-- 05. Align service-role RPC authorization checks with module scopes
-- ----------------------------------------------------------------------------
create or replace function public.om_apply_import(p_actor uuid, p_rows jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare x jsonb; op uuid; counts jsonb; begin
 if not om_private.actor_has_scope(p_actor, 'workspace_edit') then
   raise exception 'OceanHub editor required' using errcode = '42501';
 end if;
 if jsonb_typeof(p_rows) <> 'object' then raise exception 'Invalid import payload'; end if;
 if exists(select 1 from public.om_opportunities o join jsonb_array_elements(coalesce(p_rows->'opportunities','[]')) i
   on o.public_ref = i->>'public_ref' or o.opportunity_id = (i->>'opportunity_id')::uuid where o.visibility = 'partner')
 or exists(select 1 from public.om_market_intel t join jsonb_array_elements(coalesce(p_rows->'intel','[]')) i
   on t.intel_id = (i->>'intel_id')::uuid where t.visibility = 'partner')
 then raise exception 'Partner records are outside this workflow' using errcode = '42501'; end if;

 for x in select value from jsonb_array_elements(coalesce(p_rows->'countries','[]')) loop
   insert into public.om_countries select (jsonb_populate_record(null::public.om_countries,
    x || jsonb_build_object('visibility','internal','created_at',now(),'updated_at',now()))).*
   on conflict(country_code) do nothing;
 end loop;
 for x in select value from jsonb_array_elements(coalesce(p_rows->'sources','[]')) loop
   insert into public.om_sources select (jsonb_populate_record(null::public.om_sources,
    x || jsonb_build_object('visibility','internal','created_at',now()))).*
   on conflict(source_id) do nothing;
 end loop;
 for x in select value from jsonb_array_elements(coalesce(p_rows->'organizations','[]')) loop
   insert into public.om_organizations select (jsonb_populate_record(null::public.om_organizations,
    x || jsonb_build_object('visibility','internal','created_at',now(),'updated_at',now()))).*
   on conflict(org_id) do nothing;
 end loop;
 for x in select value from jsonb_array_elements(coalesce(p_rows->'opportunities','[]')) loop
   insert into public.om_opportunities select (jsonb_populate_record(null::public.om_opportunities,
    x || jsonb_build_object('visibility','internal','review_status','pending_review','is_sample',false,
    'reviewed_by',null,'reviewed_at',null,'created_at',now(),'updated_at',now(),'last_seen_at',now()))).*
   on conflict(public_ref) do update set title=excluded.title,title_norm=excluded.title_norm,
    summary=excluded.summary,country_code=excluded.country_code,record_type=excluded.record_type,
    offshore_area=excluded.offshore_area,lat=excluded.lat,lon=excluded.lon,
    location_confidence=excluded.location_confidence,location_note=excluded.location_note,
    business_category=excluded.business_category,service_types=excluded.service_types,size_tier=excluded.size_tier,
    size_source=excluded.size_source,value_amount=excluded.value_amount,value_currency=excluded.value_currency,
    value_usd_est=excluded.value_usd_est,fx_rate_date=excluded.fx_rate_date,lifecycle=excluded.lifecycle,
    published_at=excluded.published_at,deadline_at=excluded.deadline_at,deadline_timezone=excluded.deadline_timezone,
    client_org_id=excluded.client_org_id,source_id=excluded.source_id,source_ref=excluded.source_ref,
    source_url=excluded.source_url,dedupe_key=excluded.dedupe_key,parse_confidence=excluded.parse_confidence,
    visibility='internal',review_status='pending_review',reviewed_by=null,reviewed_at=null,updated_at=now(),last_seen_at=now()
   where public.om_opportunities.visibility in ('public','internal')
   returning opportunity_id into op;
   if not found then raise exception 'Partner records are outside this workflow' using errcode = '42501'; end if;
   delete from public.om_opportunity_organizations where opportunity_id = op;
   insert into public.om_opportunity_events(opportunity_id,event_type,payload,actor)
   values(op,'imported',jsonb_build_object('review_status','pending_review','visibility','internal'),p_actor);
 end loop;
 for x in select value from jsonb_array_elements(coalesce(p_rows->'links','[]')) loop
   select opportunity_id into op from public.om_opportunities where public_ref = x->>'public_ref';
   insert into public.om_opportunity_organizations(opportunity_id,org_id,role,note,confidence)
   values(op,(x->>'org_id')::uuid,(x->>'role')::public.om_org_type,x->>'note',(x->>'confidence')::numeric)
   on conflict(opportunity_id,org_id,role) do update set note=excluded.note,confidence=excluded.confidence;
 end loop;
 for x in select value from jsonb_array_elements(coalesce(p_rows->'presence','[]')) loop
   insert into public.om_organization_presence select (jsonb_populate_record(null::public.om_organization_presence,
    x || jsonb_build_object('visibility','internal','created_at',now(),'updated_at',now()))).*
   on conflict(org_id,country_code,role) do nothing;
 end loop;
 for x in select value from jsonb_array_elements(coalesce(p_rows->'intel','[]')) loop
   insert into public.om_market_intel select (jsonb_populate_record(null::public.om_market_intel,
    x || jsonb_build_object('visibility','internal','review_status','pending_review','created_at',now(),'updated_at',now()))).*
   on conflict(intel_id) do update set title=excluded.title,body_md=excluded.body_md,visibility='internal',review_status='pending_review',updated_at=now()
   where public.om_market_intel.visibility in ('public','internal');
   if not found then raise exception 'Partner records are outside this workflow' using errcode = '42501'; end if;
 end loop;
 counts = jsonb_build_object('countries',jsonb_array_length(coalesce(p_rows->'countries','[]')),
  'sources',jsonb_array_length(coalesce(p_rows->'sources','[]')),
  'organizations',jsonb_array_length(coalesce(p_rows->'organizations','[]')),
  'opportunities',jsonb_array_length(coalesce(p_rows->'opportunities','[]')),
  'presence',jsonb_array_length(coalesce(p_rows->'presence','[]')),
  'intel',jsonb_array_length(coalesce(p_rows->'intel','[]')));
 insert into public.om_admin_events(actor_user_id,action,payload) values(p_actor,'import_bundle',counts);
 return counts;
end;
$$;

create or replace function public.om_write_layer(p_actor uuid, p_layer jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare result public.om_layers; begin
 if not om_private.actor_has_scope(p_actor, 'workspace_edit') then
   raise exception 'OceanHub editor required' using errcode = '42501';
 end if;
 if exists(select 1 from public.om_layers where layer_id = p_layer->>'layer_id' and visibility = 'partner')
 then raise exception 'Partner records are outside this workflow' using errcode = '42501'; end if;
 insert into public.om_layers select (jsonb_populate_record(null::public.om_layers,
 p_layer || jsonb_build_object('created_by',p_actor,'review_status','pending_review','visibility','internal','updated_at',now()))).*
 on conflict(layer_id) do update set title_zh=excluded.title_zh,title_en=excluded.title_en,geometry_type=excluded.geometry_type,
 style=excluded.style,default_visible=excluded.default_visible,min_zoom=excluded.min_zoom,max_zoom=excluded.max_zoom,
 review_status='pending_review',visibility='internal',updated_at=now()
 where public.om_layers.visibility in ('public','internal') returning * into result;
 if not found then raise exception 'Partner records are outside this workflow' using errcode = '42501'; end if;
 insert into public.om_admin_events(actor_user_id,action,target_id,payload)
 values(p_actor,'upsert_layer',result.layer_id,jsonb_build_object('review_status','pending_review'));
 return to_jsonb(result);
end;
$$;

create or replace function public.om_write_features(p_actor uuid, p_layer text, p_features jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare x jsonb; n integer = 0; begin
 if not om_private.actor_has_scope(p_actor, 'workspace_edit') then
   raise exception 'OceanHub editor required' using errcode = '42501';
 end if;
 if jsonb_typeof(p_features) <> 'array' or jsonb_array_length(p_features) not between 1 and 1000 then raise exception 'Invalid feature batch'; end if;
 if exists(select 1 from public.om_layers where layer_id = p_layer and visibility = 'partner')
 or exists(select 1 from public.om_map_features f join jsonb_array_elements(p_features) i
   on f.feature_id = (i->>'feature_id')::uuid where f.visibility = 'partner')
 then raise exception 'Partner records are outside this workflow' using errcode = '42501'; end if;
 perform 1 from public.om_layers where layer_id = p_layer and visibility in ('public','internal') for update;
 if not found then raise exception 'Layer not found'; end if;
 for x in select value from jsonb_array_elements(p_features) loop
 insert into public.om_map_features select (jsonb_populate_record(null::public.om_map_features,
 x || jsonb_build_object('layer_id',p_layer,'visibility','internal','review_status','pending_review','is_sample',false,'updated_at',now()))).*
 on conflict(feature_id) do update set geometry=excluded.geometry,properties=excluded.properties,visibility='internal',review_status='pending_review',updated_at=now()
 where public.om_map_features.layer_id = p_layer and public.om_map_features.visibility in ('public','internal');
 if not found then raise exception 'Feature ID belongs to another layer'; end if;
 n = n + 1;
 end loop;
 update public.om_layers set review_status='pending_review',visibility='internal',updated_at=now() where layer_id = p_layer and visibility in ('public','internal');
 if not found then raise exception 'Partner records are outside this workflow' using errcode = '42501'; end if;
 insert into public.om_admin_events(actor_user_id,action,target_id,payload) values(p_actor,'import_features',p_layer,jsonb_build_object('count',n));
 return jsonb_build_object('count',n,'reviewStatus','pending_review');
end;
$$;

create or replace function public.om_review_opportunity(p_actor uuid, p_opportunity uuid, p_status text, p_visibility text)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare o public.om_opportunities; begin
 if not om_private.actor_has_scope(p_actor, 'publish_review') then
   raise exception 'OceanHub administrator required' using errcode = '42501';
 end if;
 if p_status not in ('reviewed','rejected') or p_visibility not in ('internal','public') then raise exception 'Invalid review'; end if;
 if exists(select 1 from public.om_opportunities where opportunity_id = p_opportunity and visibility = 'partner')
 then raise exception 'Partner records are outside this workflow' using errcode = '42501'; end if;
 update public.om_opportunities set review_status=p_status::public.om_review_status,
 visibility=p_visibility::public.om_visibility,reviewed_by=p_actor,reviewed_at=now()
 where opportunity_id = p_opportunity and not is_sample and visibility in ('public','internal') returning * into o;
 if o.opportunity_id is null then raise exception 'Opportunity not found'; end if;
 if p_status = 'reviewed' and p_visibility = 'public' and not exists(
   select 1 from public.om_countries where country_code = o.country_code and visibility = 'public')
 then raise exception 'Publish a safe public country profile before publishing this opportunity publicly'; end if;
 insert into public.om_opportunity_events(opportunity_id,event_type,payload,actor)
 values(o.opportunity_id,'reviewed',jsonb_build_object('status',p_status,'visibility',p_visibility),p_actor);
 insert into public.om_admin_events(actor_user_id,action,target_id,payload)
 values(p_actor,'review_opportunity',p_opportunity::text,jsonb_build_object('status',p_status,'visibility',p_visibility));
 return jsonb_build_object('opportunityId',o.opportunity_id,'reviewStatus',o.review_status,'visibility',o.visibility);
end;
$$;

create or replace function public.om_review_layer(p_actor uuid, p_layer text, p_status text, p_visibility text)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare affected integer; begin
 if not om_private.actor_has_scope(p_actor, 'publish_review') then
   raise exception 'OceanHub administrator required' using errcode = '42501';
 end if;
 if p_status not in ('reviewed','rejected') or p_visibility not in ('internal','public') then raise exception 'Invalid review'; end if;
 if exists(select 1 from public.om_layers where layer_id = p_layer and visibility = 'partner')
 or exists(select 1 from public.om_map_features where layer_id = p_layer and visibility = 'partner')
 then raise exception 'Partner records are outside this workflow' using errcode = '42501'; end if;
 perform 1 from public.om_layers where layer_id = p_layer and visibility in ('public','internal') for update;
 update public.om_layers set review_status=p_status::public.om_review_status,visibility=p_visibility::public.om_visibility,updated_at=now()
 where layer_id = p_layer and visibility in ('public','internal');
 if not found then raise exception 'Layer not found'; end if;
 update public.om_map_features set review_status=p_status::public.om_review_status,
 visibility=p_visibility::public.om_visibility,updated_at=now() where layer_id = p_layer and not is_sample and visibility in ('public','internal');
 get diagnostics affected = row_count;
 insert into public.om_admin_events(actor_user_id,action,target_id,payload)
 values(p_actor,'review_layer',p_layer,jsonb_build_object('status',p_status,'visibility',p_visibility,'features',affected));
 return jsonb_build_object('layerId',p_layer,'reviewStatus',p_status,'visibility',p_visibility,'features',affected);
end;
$$;

create or replace function public.om_finalize_document(p_actor uuid, p_document jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare d public.om_documents; next_version integer; parent_key text; begin
 if not om_private.actor_has_scope(p_actor, 'workspace_edit') then
   raise exception 'OceanHub editor required' using errcode = '42501';
 end if;
 d = jsonb_populate_record(null::public.om_documents, p_document);
 if (d.opportunity_id is not null)::integer + (d.layer_id is not null)::integer <> 1 then raise exception 'Exactly one document parent required'; end if;
 if d.opportunity_id is not null then
   if not exists(select 1 from public.om_opportunities where opportunity_id = d.opportunity_id and not is_sample and visibility in ('public','internal'))
   then raise exception 'Document parent unavailable' using errcode = '42501'; end if;
   parent_key = 'opportunity:' || d.opportunity_id::text;
 else
   if not exists(select 1 from public.om_layers where layer_id = d.layer_id and visibility in ('public','internal'))
   then raise exception 'Document parent unavailable' using errcode = '42501'; end if;
   parent_key = 'layer:' || d.layer_id;
 end if;
 if d.filename is null or length(d.filename) not between 1 and 240 then raise exception 'Invalid document filename'; end if;
 perform pg_advisory_xact_lock(hashtextextended(parent_key || chr(31) || d.filename, 0));
 select coalesce(max(version), 0) + 1 into next_version from public.om_documents
 where filename = d.filename and (opportunity_id = d.opportunity_id or layer_id = d.layer_id);
 if not exists(select 1 from storage.objects where bucket_id = 'oceanhub-private' and name = d.object_path)
 then raise exception 'Uploaded object not found'; end if;
 insert into public.om_documents(document_id,opportunity_id,layer_id,bucket_id,object_path,filename,mime_type,byte_size,sha256,version,source_id,uploaded_by)
 values(d.document_id,d.opportunity_id,d.layer_id,'oceanhub-private',d.object_path,d.filename,d.mime_type,d.byte_size,d.sha256,next_version,d.source_id,p_actor)
 returning * into d;
 insert into public.om_admin_events(actor_user_id,action,target_id,payload)
 values(p_actor,'upload_document',d.document_id::text,jsonb_build_object('parent',parent_key,'sha256',d.sha256,'bytes',d.byte_size,'version',d.version));
 return jsonb_build_object('document_id',d.document_id,'filename',d.filename,'sha256',d.sha256,'version',d.version,'byte_size',d.byte_size);
end;
$$;

create or replace function public.om_import_delta(
  p_actor uuid, p_rows jsonb, p_commit boolean default false, p_snapshot text default null
) returns jsonb language plpgsql security invoker set search_path = public, pg_temp set timezone = 'UTC' as $$
declare
  existing public.om_opportunities;
  incoming public.om_opportunities;
  x jsonb; idx integer; ref text; kind text; reason text; problem_field text;
  before_row jsonb; after_row jsonb; before_links jsonb; after_links jsonb;
  fields jsonb; snapshot text; result jsonb; written jsonb;
  changes jsonb := '[]'; errors jsonb := '[]'; versions jsonb := '[]';
  totals jsonb := '{"added":0,"changed":0,"unchanged":0,"conflict":0}';
  to_write jsonb := '[]'; write_links jsonb := '[]'; write_intel jsonb := '[]';
  intel_record public.om_market_intel;
begin
  if not om_private.actor_has_scope(p_actor, 'workspace_edit') then
    raise exception 'OceanHub editor required' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'object' then raise exception 'Invalid import payload'; end if;

  if p_commit then
    lock table public.om_opportunities, public.om_opportunity_organizations, public.om_market_intel
      in share row exclusive mode;
  end if;

  for x, idx in select value, ordinality - 1 from jsonb_array_elements(p_rows->'opportunities') with ordinality loop
    ref := x->>'public_ref';
    incoming := jsonb_populate_record(null::public.om_opportunities, x);
    select * into existing from public.om_opportunities where public_ref = ref;
    fields := '[]'; reason := null; problem_field := 'publicRef';
    if existing.opportunity_id is not null and
       (existing.visibility = 'partner' or existing.is_sample or existing.opportunity_id <> incoming.opportunity_id)
       or exists (select 1 from public.om_opportunities where opportunity_id = incoming.opportunity_id and public_ref <> ref)
    then
      reason := '编号与已有记录不匹配，请在 ITTer 核对编号绑定。';
    elsif exists (select 1 from public.om_opportunities where dedupe_key = incoming.dedupe_key and public_ref <> ref)
       or (existing.opportunity_id is null and incoming.source_ref is null and exists (
         select 1 from public.om_opportunities where title_norm = incoming.title_norm
           and country_code = incoming.country_code and client_org_id is not distinct from incoming.client_org_id
       ))
    then
      reason := '疑似重复机会，请核对原始招标编号和标段。'; problem_field := 'sourceRef';
    elsif existing.opportunity_id is null then
      kind := 'added';
    else
      select jsonb_object_agg(key, to_jsonb(existing)->key), jsonb_object_agg(key, to_jsonb(incoming)->key)
        into before_row, after_row from jsonb_object_keys(x) k(key)
        where key not in ('dedupe_key','title_norm','owner_team','field_confidence','clear_fields');
      select coalesce(jsonb_agg(jsonb_build_object('org_id',org_id,'role',role,'confidence',confidence,'note',note)
        order by org_id,role::text),'[]') into before_links
        from public.om_opportunity_organizations where opportunity_id = existing.opportunity_id;
      select coalesce(jsonb_agg(jsonb_build_object('org_id',org_id,'role',role,'confidence',confidence,'note',note)
        order by org_id,role::text),'[]') into after_links
        from jsonb_to_recordset(p_rows->'links') l(public_ref text,org_id uuid,role text,confidence numeric(3,2),note text)
        where l.public_ref = ref;
      before_row := before_row || jsonb_build_object('organizations', before_links);
      after_row := after_row || jsonb_build_object('organizations', after_links);
      versions := versions || jsonb_build_array(jsonb_build_array(ref, existing.updated_at, existing.review_status,
        existing.visibility, before_row));
      select coalesce(jsonb_agg(jsonb_build_object('field',key,'before',before_row->key,'after',value) order by key),'[]')
        into fields from jsonb_each(after_row) where value is distinct from before_row->key;
      select key into reason from jsonb_each(after_row)
        where value in ('null'::jsonb,'""'::jsonb,'[]'::jsonb)
          and before_row->key not in ('null'::jsonb,'""'::jsonb,'[]'::jsonb)
          and not (coalesce(x->'clear_fields','[]'::jsonb) ? key) order by key limit 1;
      if reason is not null then
        problem_field := reason;
        reason := '已有值将被清空，请补齐原值或在 clearFields 中明确指定清空字段。';
      elsif existing.source_ref is not null and incoming.source_ref is not null
        and (incoming.source_ref, incoming.source_id) is distinct from (existing.source_ref, existing.source_id) then
        problem_field := 'sourceRef'; reason := '原始招标编号或来源不匹配，请核对绑定。';
      end if;
      kind := case when fields = '[]' then 'unchanged' else 'changed' end;
    end if;
    if reason is not null then
      kind := 'conflict';
      errors := errors || jsonb_build_array(jsonb_build_object('table','opportunities','index',idx,
        'ref',ref,'field',problem_field,'message',reason));
    end if;
    totals := jsonb_set(totals, array[kind], to_jsonb((totals->>kind)::int + 1));
    changes := changes || jsonb_build_array(jsonb_build_object('index',idx,'ref',ref,'kind',kind,'fields',fields));
    if kind in ('added','changed') then to_write := to_write || jsonb_build_array(x-'clear_fields'); end if;
  end loop;
  select coalesce(jsonb_agg(l.value),'[]') into write_links from jsonb_array_elements(p_rows->'links') l
    join jsonb_array_elements(to_write) o on l.value->>'public_ref' = o.value->>'public_ref';

  for x in select value from jsonb_array_elements(p_rows->'intel') loop
    select * into intel_record from public.om_market_intel where intel_id = (x->>'intel_id')::uuid;
    if intel_record.visibility = 'partner' then raise exception 'Unavailable record' using errcode = '42501'; end if;
    versions := versions || jsonb_build_array(jsonb_build_array(intel_record.intel_id, intel_record.updated_at));
    if intel_record.intel_id is null or (intel_record.title, intel_record.body_md) is distinct from (x->>'title', x->>'body_md')
    then write_intel := write_intel || jsonb_build_array(x); end if;
  end loop;

  snapshot := encode(sha256(convert_to(jsonb_build_array(p_actor, p_rows, versions, totals)::text, 'UTF8')), 'hex');
  if p_commit and snapshot is distinct from p_snapshot then
    errors := errors || jsonb_build_array(jsonb_build_object('table','bundle','message','资料或审核状态已变化，请重新检查。'));
  end if;
  result := jsonb_build_object('ok', errors = '[]', 'snapshot', snapshot, 'changes', changes, 'summary', totals, 'errors', errors);
  if p_commit and errors = '[]' then
    written := public.om_apply_import(p_actor, p_rows || jsonb_build_object(
      'opportunities', to_write, 'links', write_links, 'intel', write_intel));
    result := result || jsonb_build_object('counts', written);
  end if;
  return result;
end;
$$;
revoke all on function public.om_import_delta(uuid, jsonb, boolean, text) from public, anon, authenticated;
grant execute on function public.om_import_delta(uuid, jsonb, boolean, text) to service_role;
