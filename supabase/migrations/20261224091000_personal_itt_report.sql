-- ============================================================================
-- OceanHub convergence P4: personal ITT ownership and my_itt_report/my_itt_detail
-- ============================================================================
-- Source of truth: docs/prd/oceanhub-convergence.md §03 (ITT tracking) and §05
-- (my_itt_report / my_itt_detail contract, personal ownership boundary).
-- Design notes: docs/prd/personal-itt-report.md.
--
-- Additive only:
--   * No existing table, column, policy, function or row is modified or deleted.
--   * Ownership lives in a new table public.om_itt_assignments referenced to
--     public.om_opportunities(opportunity_id) and auth.users(id).
--   * At most one active owner per opportunity (partial unique index). An owner
--     may hold many assignments across opportunities and revoked history rows.
--   * Only service-role administrator RPCs assign or revoke ownership. Every
--     state change is audited in public.om_admin_events.
--   * authenticated may read only their own assignment rows via RLS; anon is
--     denied at the grant layer.
--   * om_my_itt_report / om_my_itt_detail are SECURITY DEFINER with pinned
--     search_path and enforce auth.uid() strictly. They only ever expose rows
--     backed by the caller's active assignments. Report counts are per unique
--     opportunity and detail events are de-duplicated.
--
-- DDL is idempotent/re-runnable (IF NOT EXISTS / OR REPLACE / DROP IF EXISTS).
-- ============================================================================

-- ============================================================================
-- 01. Personal ITT ownership table
-- ============================================================================
create table if not exists public.om_itt_assignments (
  assignment_id   uuid primary key default gen_random_uuid(),
  opportunity_id  uuid not null
                    references public.om_opportunities(opportunity_id) on delete cascade,
  owner_user_id   uuid not null
                    references auth.users(id) on delete cascade,
  active          boolean not null default true,

  -- Optional personal tracking overlay. Never copied onto the shared
  -- om_opportunities row. The report falls back to event payload keys when
  -- these are empty.
  next_step       text,
  blocker         text,
  needs_decision  boolean not null default false,

  assigned_by     uuid references auth.users(id) on delete set null,
  assigned_at     timestamptz not null default now(),
  revoked_at      timestamptz,
  revoked_by      uuid references auth.users(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  constraint om_itt_assignments_active_revoked_chk
    check (active = false or revoked_at is null)
);

-- One active owner per ITT. Revoked history rows may accumulate per owner.
create unique index if not exists om_itt_assignments_active_opportunity_uidx
  on public.om_itt_assignments (opportunity_id)
  where active;

create index if not exists om_itt_assignments_owner_active_idx
  on public.om_itt_assignments (owner_user_id, active);

create index if not exists om_itt_assignments_opportunity_idx
  on public.om_itt_assignments (opportunity_id);

drop trigger if exists om_itt_assignments_set_updated_at on public.om_itt_assignments;
create trigger om_itt_assignments_set_updated_at
  before update on public.om_itt_assignments
  for each row execute function public.om_set_updated_at();

-- ============================================================================
-- 02. Row level security and grants (new table only)
-- ============================================================================
alter table public.om_itt_assignments enable row level security;

revoke all on table public.om_itt_assignments from public, anon, authenticated;
grant select on table public.om_itt_assignments to authenticated;
grant select, insert, update, delete on table public.om_itt_assignments to service_role;

-- Authenticated users can only read rows where they are the owner. There are
-- no insert/update/delete policies for API roles; writes go through the
-- service-role assignment RPC below.
drop policy if exists "om itt assignments owner read" on public.om_itt_assignments;
create policy "om itt assignments owner read"
  on public.om_itt_assignments
  for select
  to authenticated
  using (owner_user_id = auth.uid());

-- ============================================================================
-- 03. Internal row builder shared by report and detail
-- ============================================================================
drop function if exists om_private.om_itt_rows(uuid, timestamptz);
create function om_private.om_itt_rows(p_owner uuid, p_as_of timestamptz)
returns table (
  opportunity_id          uuid,
  public_ref              text,
  title                   text,
  record_type             text,
  stage                   text,
  country_code            char(2),
  offshore_area           text,
  location_confidence     text,
  lat                     double precision,
  lon                     double precision,
  deadline_at             timestamptz,
  deadline_timezone       text,
  value_amount            numeric,
  value_currency          char(3),
  next_step               text,
  blocker                 text,
  needs_decision          boolean,
  is_closed               boolean,
  bucket                  text,
  updated_at              timestamptz,
  assignment_id           uuid,
  assigned_at             timestamptz,
  assignment_updated_at   timestamptz
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
with owned as (
  -- DISTINCT ON is defensive: the partial unique index already guarantees at
  -- most one active assignment per opportunity.
  select distinct on (o.opportunity_id)
    o.opportunity_id,
    o.public_ref,
    o.title,
    o.record_type::text as record_type,
    o.lifecycle::text as stage,
    o.country_code,
    o.offshore_area,
    o.location_confidence::text as location_confidence,
    o.lat,
    o.lon,
    o.deadline_at,
    o.deadline_timezone,
    o.value_amount,
    o.value_currency,
    o.updated_at,
    a.assignment_id,
    a.assigned_at,
    a.updated_at as assignment_updated_at,
    a.next_step as a_next_step,
    a.blocker as a_blocker,
    a.needs_decision as a_needs_decision,
    (o.lifecycle in ('closed', 'cancelled')) as is_closed
  from public.om_itt_assignments a
  join public.om_opportunities o
    on o.opportunity_id = a.opportunity_id
  where a.owner_user_id = p_owner
    and a.active
  order by o.opportunity_id, a.assigned_at desc, a.assignment_id desc
),
latest_next_step as (
  select distinct on (e.opportunity_id)
    e.opportunity_id,
    nullif(e.payload->>'next_step', '') as next_step
  from public.om_opportunity_events e
  join owned o on o.opportunity_id = e.opportunity_id
  where e.payload ? 'next_step'
    and nullif(e.payload->>'next_step', '') is not null
  order by e.opportunity_id, e.created_at desc, e.event_id desc
),
latest_blocker as (
  select distinct on (e.opportunity_id)
    e.opportunity_id,
    nullif(e.payload->>'blocker', '') as blocker
  from public.om_opportunity_events e
  join owned o on o.opportunity_id = e.opportunity_id
  where e.payload ? 'blocker'
    and nullif(e.payload->>'blocker', '') is not null
  order by e.opportunity_id, e.created_at desc, e.event_id desc
),
latest_decision as (
  select distinct on (e.opportunity_id)
    e.opportunity_id,
    lower(coalesce(e.payload->>'needs_decision', '')) in ('true', 't', 'yes', '1') as needs_decision
  from public.om_opportunity_events e
  join owned o on o.opportunity_id = e.opportunity_id
  where e.payload ? 'needs_decision'
  order by e.opportunity_id, e.created_at desc, e.event_id desc
)
select
  o.opportunity_id,
  o.public_ref,
  o.title,
  o.record_type,
  o.stage,
  o.country_code,
  o.offshore_area,
  o.location_confidence,
  o.lat,
  o.lon,
  o.deadline_at,
  o.deadline_timezone,
  o.value_amount,
  o.value_currency,
  coalesce(nullif(o.a_next_step, ''), ns.next_step) as next_step,
  coalesce(nullif(o.a_blocker, ''), lb.blocker) as blocker,
  (coalesce(o.a_needs_decision, false) or coalesce(ld.needs_decision, false)) as needs_decision,
  o.is_closed,
  case
    when o.is_closed then 'closed'
    when o.deadline_at is null then 'missing_deadline'
    when o.deadline_at < p_as_of then 'overdue'
    when o.deadline_at < p_as_of + interval '168 hours' then 'future_7d'
    else 'later'
  end as bucket,
  o.updated_at,
  o.assignment_id,
  o.assigned_at,
  o.assignment_updated_at
from owned o
left join latest_next_step ns on ns.opportunity_id = o.opportunity_id
left join latest_blocker lb on lb.opportunity_id = o.opportunity_id
left join latest_decision ld on ld.opportunity_id = o.opportunity_id;
$$;

revoke all on function om_private.om_itt_rows(uuid, timestamptz) from public, anon, authenticated;

-- ============================================================================
-- 04. Service-role administrator assignment RPC
-- ============================================================================
create or replace function public.om_assign_itt_owner(
  p_actor uuid,
  p_opportunity_id uuid,
  p_owner_user_id uuid,
  p_active boolean
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_role text;
  v_existing public.om_itt_assignments;
  v_created public.om_itt_assignments;
  v_previous_owner uuid;
begin
  select case
    when exists (
      select 1 from public.membership_admins a
      where a.user_id = p_actor and a.active and a.role in ('owner', 'operator')
    ) then 'admin'
    else (
      select m.role::text from public.om_memberships m
      where m.user_id = p_actor and m.status = 'active'
    )
  end into v_role;

  if v_role is distinct from 'admin' then
    raise exception 'OceanHub administrator required' using errcode = '42501';
  end if;

  if p_actor is null or p_opportunity_id is null
     or p_owner_user_id is null or p_active is null then
    raise exception 'Invalid ITT assignment arguments';
  end if;

  if not exists (
    select 1 from public.om_opportunities o where o.opportunity_id = p_opportunity_id
  ) then
    raise exception 'Opportunity not found';
  end if;

  -- Serialize concurrent assignment changes for the same opportunity.
  perform pg_advisory_xact_lock(
    hashtextextended('om_itt_assignment:' || p_opportunity_id::text, 0)
  );

  select * into v_existing
  from public.om_itt_assignments a
  where a.opportunity_id = p_opportunity_id
    and a.active
  order by a.assigned_at desc, a.assignment_id desc
  limit 1
  for update;

  if p_active then
    -- Idempotent repeat: same active owner returns the same assignment.
    if v_existing.assignment_id is not null
       and v_existing.owner_user_id = p_owner_user_id then
      return jsonb_build_object(
        'opportunity_id', v_existing.opportunity_id,
        'owner_user_id', v_existing.owner_user_id,
        'active', true,
        'assignment_id', v_existing.assignment_id,
        'changed', false
      );
    end if;

    if v_existing.assignment_id is not null then
      update public.om_itt_assignments
         set active = false,
             revoked_at = now(),
             revoked_by = p_actor,
             updated_at = now()
       where assignment_id = v_existing.assignment_id;
      v_previous_owner := v_existing.owner_user_id;
    end if;

    begin
      insert into public.om_itt_assignments (
        opportunity_id, owner_user_id, active, assigned_by, assigned_at
      ) values (
        p_opportunity_id, p_owner_user_id, true, p_actor, now()
      )
      returning * into v_created;
    exception when foreign_key_violation then
      raise exception 'Owner user not found' using errcode = '23503';
    end;

    insert into public.om_admin_events (actor_user_id, action, target_id, payload)
    values (
      p_actor,
      'assign_itt_owner',
      p_opportunity_id::text,
      jsonb_build_object(
        'owner_user_id', p_owner_user_id,
        'assignment_id', v_created.assignment_id,
        'active', true,
        'previous_owner_user_id', v_previous_owner
      )
    );

    return jsonb_build_object(
      'opportunity_id', v_created.opportunity_id,
      'owner_user_id', v_created.owner_user_id,
      'active', true,
      'assignment_id', v_created.assignment_id,
      'changed', true
    );
  end if;

  -- Revocation is idempotent when no active assignment remains.
  if v_existing.assignment_id is null then
    return jsonb_build_object(
      'opportunity_id', p_opportunity_id,
      'owner_user_id', p_owner_user_id,
      'active', false,
      'assignment_id', null,
      'changed', false
    );
  end if;

  if v_existing.owner_user_id <> p_owner_user_id then
    raise exception 'Opportunity is assigned to another owner' using errcode = '42501';
  end if;

  update public.om_itt_assignments
     set active = false,
         revoked_at = now(),
         revoked_by = p_actor,
         updated_at = now()
   where assignment_id = v_existing.assignment_id;

  insert into public.om_admin_events (actor_user_id, action, target_id, payload)
  values (
    p_actor,
    'unassign_itt_owner',
    p_opportunity_id::text,
    jsonb_build_object(
      'owner_user_id', p_owner_user_id,
      'assignment_id', v_existing.assignment_id,
      'active', false
    )
  );

  return jsonb_build_object(
    'opportunity_id', v_existing.opportunity_id,
    'owner_user_id', v_existing.owner_user_id,
    'active', false,
    'assignment_id', v_existing.assignment_id,
    'changed', true
  );
end $$;

revoke all on function public.om_assign_itt_owner(uuid, uuid, uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.om_assign_itt_owner(uuid, uuid, uuid, boolean)
  to service_role;

-- ============================================================================
-- 05. Authenticated personal report RPC
-- ============================================================================
create or replace function public.om_my_itt_report(p_as_of timestamptz default now())
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_as_of timestamptz := coalesce(p_as_of, now());
  v_window_end timestamptz := coalesce(p_as_of, now()) + interval '168 hours';
  v_rows jsonb := '[]'::jsonb;
  v_summary jsonb;
  v_amounts jsonb := '[]'::jsonb;
  v_version text;
  v_updated_at timestamptz;
begin
  if v_user is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  -- Active non-closed rows sorted by deadline (missing deadlines last).
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'opportunity_id', r.opportunity_id,
        'public_ref', r.public_ref,
        'title', r.title,
        'record_type', r.record_type,
        'stage', r.stage,
        'lifecycle', r.stage,
        'country_code', r.country_code,
        'offshore_area', r.offshore_area,
        'location_confidence', r.location_confidence,
        'lat', r.lat,
        'lon', r.lon,
        'deadline_at', r.deadline_at,
        'deadline_timezone', r.deadline_timezone,
        'bucket', r.bucket,
        'time_to_deadline_hours', case
          when r.deadline_at is null then null
          else round(extract(epoch from (r.deadline_at - v_as_of)) / 3600.0, 2)
        end,
        'is_closed', r.is_closed,
        'value_amount', r.value_amount,
        'value_currency', r.value_currency,
        'next_step', r.next_step,
        'blocker', r.blocker,
        'needs_decision', r.needs_decision,
        'updated_at', r.updated_at,
        'assignment_id', r.assignment_id,
        'assigned_at', r.assigned_at,
        'version', md5(
          r.opportunity_id::text || '|' ||
          coalesce(r.updated_at::text, '') || '|' ||
          coalesce(r.assignment_id::text, '') || '|' ||
          coalesce(r.assignment_updated_at::text, '') || '|' ||
          coalesce(r.next_step, '') || '|' ||
          coalesce(r.blocker, '') || '|' ||
          r.needs_decision::text
        )
      )
      order by r.deadline_at asc nulls last, r.opportunity_id asc
    ),
    '[]'::jsonb
  )
  into v_rows
  from om_private.om_itt_rows(v_user, v_as_of) r
  where not r.is_closed;

  -- Summary is computed per unique opportunity from active assignments.
  -- Closed/cancelled rows are excluded from the active row list and counts
  -- except the explicit closed count. No week-over-week comparison is
  -- fabricated: there is no historical snapshot.
  select jsonb_build_object(
    'unique_itt', count(distinct r.opportunity_id),
    'active_open', count(*) filter (where not r.is_closed),
    'future_7d', count(*) filter (where r.bucket = 'future_7d'),
    'overdue_open', count(*) filter (where r.bucket = 'overdue'),
    'needs_decision', count(*) filter (where not r.is_closed and r.needs_decision),
    'missing_deadline', count(*) filter (where r.bucket = 'missing_deadline'),
    'closed', count(*) filter (where r.is_closed)
  )
  into v_summary
  from om_private.om_itt_rows(v_user, v_as_of) r;

  -- Amounts are grouped by original currency over open rows. Missing amounts
  -- are omitted rather than summed as zero.
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'currency', x.currency,
        'total', x.total,
        'count', x.n
      )
      order by x.currency
    ),
    '[]'::jsonb
  )
  into v_amounts
  from (
    select
      coalesce(r.value_currency::text, 'UNSPECIFIED') as currency,
      sum(r.value_amount) as total,
      count(*)::int as n
    from om_private.om_itt_rows(v_user, v_as_of) r
    where not r.is_closed
      and r.value_amount is not null
    group by coalesce(r.value_currency::text, 'UNSPECIFIED')
  ) x;

  select greatest(
    (select max(r.updated_at) from om_private.om_itt_rows(v_user, v_as_of) r),
    (select max(r.assignment_updated_at) from om_private.om_itt_rows(v_user, v_as_of) r),
    (
      select max(e.created_at)
      from public.om_opportunity_events e
      join public.om_itt_assignments a
        on a.opportunity_id = e.opportunity_id
      where a.owner_user_id = v_user
        and a.active
    )
  ) into v_updated_at;

  v_summary := v_summary || jsonb_build_object('amounts_by_currency', v_amounts);

  v_version := md5(
    v_as_of::text || '|' ||
    v_rows::text || '|' ||
    v_summary::text || '|' ||
    coalesce(v_updated_at::text, '')
  );

  return jsonb_build_object(
    'as_of', v_as_of,
    'window_start', v_as_of,
    'window_end', v_window_end,
    'display_timezone', 'Asia/Shanghai',
    'version', v_version,
    'updated_at', v_updated_at,
    'summary', v_summary,
    'rows', v_rows
  );
end $$;

revoke all on function public.om_my_itt_report(timestamptz) from public, anon, authenticated;
grant execute on function public.om_my_itt_report(timestamptz) to authenticated;

-- ============================================================================
-- 06. Authenticated owner-scoped detail RPC
-- ============================================================================
create or replace function public.om_my_itt_detail(p_opportunity_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_as_of timestamptz := now();
  v_assignment public.om_itt_assignments;
  v_row jsonb;
  v_events jsonb := '[]'::jsonb;
  v_milestones jsonb := '[]'::jsonb;
  v_changes jsonb := '[]'::jsonb;
  v_updated_at timestamptz;
  v_version text;
begin
  if v_user is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if p_opportunity_id is null then
    raise exception 'Opportunity id required';
  end if;

  select * into v_assignment
  from public.om_itt_assignments a
  where a.opportunity_id = p_opportunity_id
    and a.owner_user_id = v_user
    and a.active
  limit 1;

  -- Same generic error whether the ITT is missing, unassigned or owned by
  -- another user so detail lookups cannot probe ownership.
  if v_assignment.assignment_id is null then
    raise exception 'ITT detail not available to current owner' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'opportunity_id', r.opportunity_id,
    'public_ref', r.public_ref,
    'title', r.title,
    'record_type', r.record_type,
    'stage', r.stage,
    'lifecycle', r.stage,
    'country_code', r.country_code,
    'offshore_area', r.offshore_area,
    'location_confidence', r.location_confidence,
    'lat', r.lat,
    'lon', r.lon,
    'deadline_at', r.deadline_at,
    'deadline_timezone', r.deadline_timezone,
    'bucket', r.bucket,
    'time_to_deadline_hours', case
      when r.deadline_at is null then null
      else round(extract(epoch from (r.deadline_at - v_as_of)) / 3600.0, 2)
    end,
    'is_closed', r.is_closed,
    'value_amount', r.value_amount,
    'value_currency', r.value_currency,
    'next_step', r.next_step,
    'blocker', r.blocker,
    'needs_decision', r.needs_decision,
    'updated_at', r.updated_at,
    'assignment_id', r.assignment_id,
    'assigned_at', r.assigned_at,
    'version', md5(
      r.opportunity_id::text || '|' ||
      coalesce(r.updated_at::text, '') || '|' ||
      coalesce(r.assignment_id::text, '') || '|' ||
      coalesce(r.assignment_updated_at::text, '') || '|' ||
      coalesce(r.next_step, '') || '|' ||
      coalesce(r.blocker, '') || '|' ||
      r.needs_decision::text
    )
  )
  into v_row
  from om_private.om_itt_rows(v_user, v_as_of) r
  where r.opportunity_id = p_opportunity_id
  limit 1;

  -- De-duplicate events with the same type, payload and timestamp so repeated
  -- imports cannot inflate the milestone/change history.
  with deduped as (
    select *
    from (
      select distinct on (
        e.event_type,
        md5(coalesce(e.payload, '{}'::jsonb)::text),
        e.created_at
      )
        e.event_id,
        e.event_type,
        coalesce(e.payload, '{}'::jsonb) as payload,
        e.actor,
        e.created_at,
        (
          e.event_type in (
            'milestone', 'stage_changed', 'lifecycle_changed', 'deadline_changed',
            'submitted', 'awarded', 'closed', 'cancelled', 'reviewed', 'imported'
          )
          or coalesce(e.payload, '{}'::jsonb) ? 'milestone'
        ) as is_milestone
      from public.om_opportunity_events e
      where e.opportunity_id = p_opportunity_id
      order by
        e.event_type,
        md5(coalesce(e.payload, '{}'::jsonb)::text),
        e.created_at,
        e.event_id
    ) d
  ),
  shaped as (
    select
      event_id,
      event_type,
      payload,
      actor,
      created_at,
      is_milestone,
      jsonb_build_object(
        'event_id', event_id,
        'event_type', event_type,
        'payload', payload,
        'actor', actor,
        'created_at', created_at,
        'is_milestone', is_milestone
      ) as obj
    from deduped
  )
  select
    coalesce(
      jsonb_agg(obj order by created_at desc, event_id desc),
      '[]'::jsonb
    ),
    coalesce(
      jsonb_agg(obj order by created_at desc, event_id desc)
        filter (where is_milestone),
      '[]'::jsonb
    ),
    coalesce(
      jsonb_agg(obj order by created_at desc, event_id desc)
        filter (where not is_milestone),
      '[]'::jsonb
    )
  into v_events, v_milestones, v_changes
  from shaped;

  select greatest(
    (v_row ->> 'updated_at')::timestamptz,
    v_assignment.updated_at,
    (
      select max(e.created_at)
      from public.om_opportunity_events e
      where e.opportunity_id = p_opportunity_id
    )
  ) into v_updated_at;

  v_version := md5(
    v_as_of::text || '|' ||
    coalesce(v_row::text, '') || '|' ||
    v_events::text || '|' ||
    coalesce(v_updated_at::text, '')
  );

  return jsonb_build_object(
    'as_of', v_as_of,
    'version', v_version,
    'updated_at', v_updated_at,
    'opportunity_id', p_opportunity_id,
    'row', v_row,
    'events', v_events,
    'milestones', v_milestones,
    'changes', v_changes
  );
end $$;

revoke all on function public.om_my_itt_detail(uuid) from public, anon, authenticated;
grant execute on function public.om_my_itt_detail(uuid) to authenticated;

-- ============================================================================
-- 07. Comments
-- ============================================================================
comment on table public.om_itt_assignments is
  'Personal ITT ownership overlay. At most one active owner per opportunity; revoked history rows are retained. Writes only via service-role om_assign_itt_owner.';

comment on column public.om_itt_assignments.active is
  'True for the current owner. Partial unique index om_itt_assignments_active_opportunity_uidx enforces one active owner per opportunity.';

comment on column public.om_itt_assignments.next_step is
  'Optional owner-specific next step. Report falls back to the latest om_opportunity_events payload next_step when empty.';

comment on column public.om_itt_assignments.blocker is
  'Optional owner-specific blocker. Report falls back to the latest om_opportunity_events payload blocker when empty.';

comment on column public.om_itt_assignments.needs_decision is
  'Owner-specific decision flag. Report also honors latest event payload needs_decision=true.';

comment on function public.om_assign_itt_owner(uuid, uuid, uuid, boolean) is
  'Service-role administrator assignment/revocation RPC. Idempotent; audits every state change to om_admin_events.';

comment on function public.om_my_itt_report(timestamptz) is
  'Authenticated personal ITT report scoped strictly to auth.uid() active assignments. Future 7d window is [as_of, as_of + 168h). Closed excluded from rows but counted. Missing amounts omitted, not zero. No fabricated week-over-week history.';

comment on function public.om_my_itt_detail(uuid) is
  'Authenticated owner-only ITT detail with de-duplicated milestones/changes from om_opportunity_events. Raises 42501 for non-owners.';
