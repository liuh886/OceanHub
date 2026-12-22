-- Personal ITT report/ownership checks. Synthetic rows only; everything rolls back.
begin;

-- Owners, an unrelated account, global/member admins and non-admin actors.
insert into auth.users (id, email, aud, role, created_at, updated_at)
values
  ('00000000-0000-4000-8000-000000008201', 'itt-owner-1@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('00000000-0000-4000-8000-000000008202', 'itt-owner-2@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('00000000-0000-4000-8000-000000008203', 'itt-unrelated@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('00000000-0000-4000-8000-000000008204', 'itt-global-admin@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('00000000-0000-4000-8000-000000008205', 'itt-viewer@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('00000000-0000-4000-8000-000000008206', 'itt-inactive-admin@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('00000000-0000-4000-8000-000000008207', 'itt-member-admin@example.invalid', 'authenticated', 'authenticated', now(), now());

insert into public.membership_admins (user_id, role, active)
values
  ('00000000-0000-4000-8000-000000008204', 'owner', true),
  ('00000000-0000-4000-8000-000000008206', 'owner', false);

insert into public.om_memberships (user_id, email, role, status)
values
  ('00000000-0000-4000-8000-000000008205', 'itt-viewer@example.invalid', 'viewer', 'active'),
  ('00000000-0000-4000-8000-000000008207', 'itt-member-admin@example.invalid', 'admin', 'active');

insert into public.om_countries (country_code, name_en, visibility)
values ('NO', 'Norway', 'internal');

-- Scenario ledger around as_of = 2026-12-24T00:00:00Z.
-- O1  deadline = as_of (inclusive start of [as_of, as_of+168h))
-- O2  deadline = as_of + 168h - 1s (inside window)
-- O3  deadline = as_of + 168h exactly (outside window -> later)
-- O4  deadline = as_of - 1s (overdue, open)
-- O5  no deadline (missing separate)
-- O6  lifecycle closed with past deadline (closed, excluded from rows)
-- O7  lifecycle cancelled with near deadline (closed, excluded from rows)
-- O8  owner 2 owned
-- O9  owner 1 then revoked
-- O10 owner 1 then reassigned to owner 2
insert into public.om_opportunities (
  opportunity_id, public_ref, record_type, title, title_norm, country_code,
  location_confidence, business_category, lifecycle, deadline_at, deadline_timezone,
  value_amount, value_currency, dedupe_key, visibility, review_status, is_sample
)
values
  ('00000000-0000-4000-8000-000000008301', 'OH-ITT-2026-8301', 'tender', 'Boundary start ITT', 'boundary start itt', 'NO',
   'country', 'seismic', 'tender', '2026-12-24T00:00:00+00', 'UTC',
   1000, 'USD', 'qa-itt-8301', 'internal', 'reviewed', false),
  ('00000000-0000-4000-8000-000000008302', 'OH-ITT-2026-8302', 'tender', 'Window end minus one second ITT', 'window end minus one second itt', 'NO',
   'country', 'seismic', 'bidding', '2026-12-30T23:59:59+00', 'Europe/Oslo',
   500, 'EUR', 'qa-itt-8302', 'internal', 'reviewed', false),
  ('00000000-0000-4000-8000-000000008303', 'OH-ITT-2026-8303', 'tender', 'Window end boundary ITT', 'window end boundary itt', 'NO',
   'country', 'seismic', 'bidding', '2026-12-31T00:00:00+00', 'Europe/Oslo',
   250, 'EUR', 'qa-itt-8303', 'internal', 'reviewed', false),
  ('00000000-0000-4000-8000-000000008304', 'OH-ITT-2026-8304', 'tender', 'Overdue open ITT', 'overdue open itt', 'NO',
   'country', 'seismic', 'tender', '2026-12-23T23:59:59+00', 'Europe/Oslo',
   1000, 'USD', 'qa-itt-8304', 'internal', 'reviewed', false),
  ('00000000-0000-4000-8000-000000008305', 'OH-ITT-2026-8305', 'lead', 'Missing deadline ITT', 'missing deadline itt', 'NO',
   'country', 'seismic', 'identified', null, null,
   null, null, 'qa-itt-8305', 'internal', 'reviewed', false),
  ('00000000-0000-4000-8000-000000008306', 'OH-ITT-2026-8306', 'tender', 'Closed ITT must not be listed', 'closed itt must not be listed', 'NO',
   'country', 'seismic', 'closed', '2026-12-22T00:00:00+00', 'UTC',
   9999, 'USD', 'qa-itt-8306', 'internal', 'reviewed', false),
  ('00000000-0000-4000-8000-000000008307', 'OH-ITT-2026-8307', 'tender', 'Cancelled ITT must not be listed', 'cancelled itt must not be listed', 'NO',
   'country', 'seismic', 'cancelled', '2026-12-25T00:00:00+00', 'UTC',
   8888, 'USD', 'qa-itt-8307', 'internal', 'reviewed', false),
  ('00000000-0000-4000-8000-000000008308', 'OH-ITT-2026-8308', 'tender', 'Owner two ITT', 'owner two itt', 'NO',
   'country', 'seismic', 'tender', '2026-12-25T00:00:00+00', 'UTC',
   300, 'GBP', 'qa-itt-8308', 'internal', 'reviewed', false),
  ('00000000-0000-4000-8000-000000008309', 'OH-ITT-2026-8309', 'tender', 'Revoked owner one ITT', 'revoked owner one itt', 'NO',
   'country', 'seismic', 'tender', '2026-12-25T00:00:00+00', 'UTC',
   400, 'USD', 'qa-itt-8309', 'internal', 'reviewed', false),
  ('00000000-0000-4000-8000-000000008310', 'OH-ITT-2026-8310', 'tender', 'Reassigned ITT', 'reassigned itt', 'NO',
   'country', 'seismic', 'tender', '2026-12-26T00:00:00+00', 'UTC',
   200, 'USD', 'qa-itt-8310', 'internal', 'reviewed', false);

-- Events: two identical milestone events on O1 (must de-duplicate), two
-- successive next steps on O2 (latest wins), and one note on O4.
insert into public.om_opportunity_events (opportunity_id, event_type, payload, actor, created_at)
values
  ('00000000-0000-4000-8000-000000008301', 'milestone',
   '{"next_step":"Submit bid","blocker":"Clarification pending","needs_decision":true}'::jsonb,
   '00000000-0000-4000-8000-000000008201', '2026-12-23T10:00:00+00'),
  ('00000000-0000-4000-8000-000000008301', 'milestone',
   '{"next_step":"Submit bid","blocker":"Clarification pending","needs_decision":true}'::jsonb,
   '00000000-0000-4000-8000-000000008201', '2026-12-23T10:00:00+00'),
  ('00000000-0000-4000-8000-000000008302', 'update',
   '{"next_step":"Prepare annex A"}'::jsonb,
   '00000000-0000-4000-8000-000000008201', '2026-12-23T09:00:00+00'),
  ('00000000-0000-4000-8000-000000008302', 'update',
   '{"next_step":"Prepare annex B"}'::jsonb,
   '00000000-0000-4000-8000-000000008201', '2026-12-23T12:00:00+00'),
  ('00000000-0000-4000-8000-000000008304', 'note',
   '{"next_step":"Clarify scope"}'::jsonb,
   '00000000-0000-4000-8000-000000008201', '2026-12-23T11:00:00+00');

create function pg_temp.check_true(ok boolean, label text) returns void language plpgsql as $$
begin
  if ok is distinct from true then
    raise exception 'Personal ITT report assertion failed: %', label;
  end if;
end $$;
grant execute on function pg_temp.check_true(boolean, text) to public;

-- ============================================================================
-- Assignment/revocation administration
-- ============================================================================
set local role service_role;

select public.om_assign_itt_owner('00000000-0000-4000-8000-000000008204',
  '00000000-0000-4000-8000-000000008301', '00000000-0000-4000-8000-000000008201', true);
select public.om_assign_itt_owner('00000000-0000-4000-8000-000000008204',
  '00000000-0000-4000-8000-000000008302', '00000000-0000-4000-8000-000000008201', true);
select public.om_assign_itt_owner('00000000-0000-4000-8000-000000008204',
  '00000000-0000-4000-8000-000000008303', '00000000-0000-4000-8000-000000008201', true);
select public.om_assign_itt_owner('00000000-0000-4000-8000-000000008204',
  '00000000-0000-4000-8000-000000008304', '00000000-0000-4000-8000-000000008201', true);
select public.om_assign_itt_owner('00000000-0000-4000-8000-000000008204',
  '00000000-0000-4000-8000-000000008305', '00000000-0000-4000-8000-000000008201', true);
select public.om_assign_itt_owner('00000000-0000-4000-8000-000000008204',
  '00000000-0000-4000-8000-000000008306', '00000000-0000-4000-8000-000000008201', true);
select public.om_assign_itt_owner('00000000-0000-4000-8000-000000008204',
  '00000000-0000-4000-8000-000000008307', '00000000-0000-4000-8000-000000008201', true);
select public.om_assign_itt_owner('00000000-0000-4000-8000-000000008204',
  '00000000-0000-4000-8000-000000008308', '00000000-0000-4000-8000-000000008202', true);
select public.om_assign_itt_owner('00000000-0000-4000-8000-000000008204',
  '00000000-0000-4000-8000-000000008309', '00000000-0000-4000-8000-000000008201', true);
select public.om_assign_itt_owner('00000000-0000-4000-8000-000000008204',
  '00000000-0000-4000-8000-000000008310', '00000000-0000-4000-8000-000000008201', true);

-- Idempotent repeat for the same active owner: no new row and no extra audit.
do $$
declare
  first_id uuid;
  second_result jsonb;
  audit_before int;
  audit_after int;
begin
  select assignment_id into first_id
  from public.om_itt_assignments
  where opportunity_id = '00000000-0000-4000-8000-000000008301' and active;

  select count(*) into audit_before
  from public.om_admin_events
  where action = 'assign_itt_owner' and target_id = '00000000-0000-4000-8000-000000008301';

  second_result := public.om_assign_itt_owner(
    '00000000-0000-4000-8000-000000008204',
    '00000000-0000-4000-8000-000000008301',
    '00000000-0000-4000-8000-000000008201',
    true
  );

  select count(*) into audit_after
  from public.om_admin_events
  where action = 'assign_itt_owner' and target_id = '00000000-0000-4000-8000-000000008301';

  perform pg_temp.check_true((second_result->>'changed')::boolean = false,
    'repeat assign reports unchanged');
  perform pg_temp.check_true((second_result->>'assignment_id')::uuid = first_id,
    'repeat assign keeps the assignment id');
  perform pg_temp.check_true(
    (select count(*) from public.om_itt_assignments
     where opportunity_id = '00000000-0000-4000-8000-000000008301' and active) = 1,
    'repeat assign leaves one active assignment');
  perform pg_temp.check_true(audit_before = 1 and audit_after = 1,
    'repeat assign does not duplicate audit');
end $$;

-- Reassign O10 from owner 1 to owner 2 via an om_memberships admin actor.
select public.om_assign_itt_owner('00000000-0000-4000-8000-000000008207',
  '00000000-0000-4000-8000-000000008310', '00000000-0000-4000-8000-000000008202', true);

select pg_temp.check_true(
  (select count(*) from public.om_itt_assignments
   where opportunity_id = '00000000-0000-4000-8000-000000008310' and active) = 1
  and (select owner_user_id from public.om_itt_assignments
       where opportunity_id = '00000000-0000-4000-8000-000000008310' and active)
      = '00000000-0000-4000-8000-000000008202'
  and (select count(*) from public.om_itt_assignments
       where opportunity_id = '00000000-0000-4000-8000-000000008310'
         and owner_user_id = '00000000-0000-4000-8000-000000008201'
         and active = false and revoked_at is not null) = 1,
  'reassign revokes the previous owner and activates the new one');

-- Revoke O9 from owner 1; repeat is idempotent.
select public.om_assign_itt_owner('00000000-0000-4000-8000-000000008204',
  '00000000-0000-4000-8000-000000008309', '00000000-0000-4000-8000-000000008201', false);
do $$
declare
  repeat_result jsonb;
  unassign_audit int;
begin
  repeat_result := public.om_assign_itt_owner(
    '00000000-0000-4000-8000-000000008204',
    '00000000-0000-4000-8000-000000008309',
    '00000000-0000-4000-8000-000000008201',
    false
  );
  select count(*) into unassign_audit
  from public.om_admin_events
  where action = 'unassign_itt_owner' and target_id = '00000000-0000-4000-8000-000000008309';
  perform pg_temp.check_true((repeat_result->>'changed')::boolean = false,
    'repeat unassign reports unchanged');
  perform pg_temp.check_true(unassign_audit = 1,
    'repeat unassign does not duplicate audit');
  perform pg_temp.check_true(
    (select count(*) from public.om_itt_assignments
     where opportunity_id = '00000000-0000-4000-8000-000000008309' and active = false
       and revoked_at is not null and revoked_by = '00000000-0000-4000-8000-000000008204') = 1,
    'unassign records revocation actor and timestamp');
end $$;

-- Non-admin actors are rejected, even if they are active viewers/members.
do $$
declare
  actor uuid;
begin
  foreach actor in array array[
    '00000000-0000-4000-8000-000000008205'::uuid,  -- viewer
    '00000000-0000-4000-8000-000000008206'::uuid,  -- inactive global admin
    '00000000-0000-4000-8000-000000008203'::uuid   -- unrelated account
  ] loop
    begin
      perform public.om_assign_itt_owner(actor,
        '00000000-0000-4000-8000-000000008301',
        '00000000-0000-4000-8000-000000008202', false);
      raise exception 'Unauthorized actor unexpectedly assigned/revoked ownership';
    exception when insufficient_privilege then null;
    end;
  end loop;

  -- Revoking an active assignment requires naming its current owner.
  begin
    perform public.om_assign_itt_owner('00000000-0000-4000-8000-000000008204',
      '00000000-0000-4000-8000-000000008301',
      '00000000-0000-4000-8000-000000008202', false);
    raise exception 'Unassign by wrong owner unexpectedly allowed';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Audit trail captures assignment and revocation state changes only.
select pg_temp.check_true(
  (select count(*) from public.om_admin_events
   where action = 'assign_itt_owner'
     and target_id = '00000000-0000-4000-8000-000000008301') = 1
  and (select count(*) from public.om_admin_events
       where action = 'assign_itt_owner'
         and target_id = '00000000-0000-4000-8000-000000008310') = 2
  and (select count(*) from public.om_admin_events
       where action = 'unassign_itt_owner') = 1,
  'assignment and revocation changes are audited once');

reset role;

-- Partial unique index rejects a second active assignment.
do $$
begin
  begin
    insert into public.om_itt_assignments (opportunity_id, owner_user_id, active)
    values ('00000000-0000-4000-8000-000000008301',
            '00000000-0000-4000-8000-000000008202', true);
    raise exception 'Duplicate active assignment unexpectedly allowed';
  exception when unique_violation then null;
  end;
end $$;

-- ============================================================================
-- Authenticated owner 1: report boundaries, counts, currencies and detail
-- ============================================================================
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000008201', true);
set local role authenticated;

select pg_temp.check_true(
  has_function_privilege('authenticated', 'public.om_my_itt_report(timestamptz)', 'execute')
  and has_function_privilege('authenticated', 'public.om_my_itt_detail(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.om_assign_itt_owner(uuid,uuid,uuid,boolean)', 'execute'),
  'authenticated can execute report/detail but not assignment');

do $$
declare
  v_as_of timestamptz := '2026-12-24T00:00:00+00'::timestamptz;
  r jsonb;
  r_again jsonb;
  s jsonb;
  rows jsonb;
  amt jsonb;
  total_amounts int;
  detail jsonb;
begin
  r := public.om_my_itt_report(v_as_of);
  r_again := public.om_my_itt_report(v_as_of);
  s := r->'summary';
  rows := r->'rows';

  perform pg_temp.check_true((r->>'as_of')::timestamptz = v_as_of, 'as_of echoes requested cutoff');
  perform pg_temp.check_true((r->>'window_start')::timestamptz = v_as_of, 'window starts at as_of');
  perform pg_temp.check_true((r->>'window_end')::timestamptz = v_as_of + interval '168 hours',
    'window ends at as_of + 168h');
  perform pg_temp.check_true(r->>'display_timezone' = 'Asia/Shanghai', 'display timezone recorded');
  perform pg_temp.check_true(coalesce(r->>'version', '') <> '', 'report exposes stable version');
  perform pg_temp.check_true(r->>'updated_at' is not null, 'report exposes data updated_at');
  perform pg_temp.check_true((r->>'version') = (r_again->>'version'), 'same data and cutoff give same version');
  perform pg_temp.check_true(not (r ? 'week_over_week') and not (r ? 'previous_week')
    and not (s ? 'week_over_week') and not (s ? 'previous_week'),
    'no historical snapshot means no fabricated week-over-week');

  perform pg_temp.check_true((s->>'unique_itt')::int = 7, 'unique ITT count from active assignments');
  perform pg_temp.check_true((s->>'active_open')::int = 5, 'open active rows exclude closed/cancelled');
  perform pg_temp.check_true((s->>'future_7d')::int = 2, 'future 7d window is [as_of, as_of+168h)');
  perform pg_temp.check_true((s->>'overdue_open')::int = 1, 'overdue open excludes closed/cancelled');
  perform pg_temp.check_true((s->>'needs_decision')::int = 1, 'needs decision count is unique');
  perform pg_temp.check_true((s->>'missing_deadline')::int = 1, 'missing deadline counted separately');
  perform pg_temp.check_true((s->>'closed')::int = 2, 'closed and cancelled counted but excluded from rows');

  perform pg_temp.check_true(jsonb_array_length(rows) = 5, 'rows contain only open active items');
  perform pg_temp.check_true(rows->0->>'opportunity_id' = '00000000-0000-4000-8000-000000008304',
    'rows sorted by deadline: overdue first');
  perform pg_temp.check_true(rows->1->>'opportunity_id' = '00000000-0000-4000-8000-000000008301',
    'deadline exactly at as_of is inside window');
  perform pg_temp.check_true(rows->2->>'opportunity_id' = '00000000-0000-4000-8000-000000008302',
    'deadline one second before window end is inside');
  perform pg_temp.check_true(rows->3->>'opportunity_id' = '00000000-0000-4000-8000-000000008303',
    'deadline exactly at window end is outside window');
  perform pg_temp.check_true(rows->4->>'opportunity_id' = '00000000-0000-4000-8000-000000008305',
    'missing deadline sorts last');

  perform pg_temp.check_true(rows->0->>'bucket' = 'overdue', 'overdue bucket');
  perform pg_temp.check_true(rows->1->>'bucket' = 'future_7d', 'window start boundary bucket');
  perform pg_temp.check_true(rows->2->>'bucket' = 'future_7d', 'window inner boundary bucket');
  perform pg_temp.check_true(rows->3->>'bucket' = 'later', 'window end boundary bucket');
  perform pg_temp.check_true(rows->4->>'bucket' = 'missing_deadline', 'missing deadline bucket');

  perform pg_temp.check_true(rows->0->>'stage' = 'tender', 'stage exposed');
  perform pg_temp.check_true((rows->1->>'time_to_deadline_hours')::numeric = 0,
    'deadline at as_of has zero hours remaining');
  perform pg_temp.check_true((rows->3->>'time_to_deadline_hours')::numeric = 168,
    'deadline at window end has 168 hours remaining');
  perform pg_temp.check_true(rows->4->>'time_to_deadline_hours' is null,
    'missing deadline has no time-to-deadline');

  perform pg_temp.check_true(rows->1->>'next_step' = 'Submit bid'
    and rows->1->>'blocker' = 'Clarification pending'
    and (rows->1->>'needs_decision')::boolean,
    'latest event next step/blocker/decision exposed');
  perform pg_temp.check_true(rows->2->>'next_step' = 'Prepare annex B',
    'latest next_step event wins');
  perform pg_temp.check_true(rows->0->>'next_step' = 'Clarify scope',
    'next step from event payload exposed');

  -- Closed/cancelled and other owners' rows are absent.
  perform pg_temp.check_true(not exists (
    select 1 from jsonb_array_elements(rows) e
    where e->>'opportunity_id' in (
      '00000000-0000-4000-8000-000000008306',
      '00000000-0000-4000-8000-000000008307',
      '00000000-0000-4000-8000-000000008308',
      '00000000-0000-4000-8000-000000008309',
      '00000000-0000-4000-8000-000000008310'
    )
  ), 'closed, revoked and other-owner rows excluded');

  -- Currency totals over open rows; null amount omitted, not zero.
  perform pg_temp.check_true(jsonb_array_length(s->'amounts_by_currency') = 2,
    'amounts grouped by currency only for rows with amounts');
  select e into amt from jsonb_array_elements(s->'amounts_by_currency') e
   where e->>'currency' = 'USD';
  perform pg_temp.check_true(amt is not null
    and (amt->>'total')::numeric = 2000
    and (amt->>'count')::int = 2,
    'USD total excludes closed row and null amount');
  select e into amt from jsonb_array_elements(s->'amounts_by_currency') e
   where e->>'currency' = 'EUR';
  perform pg_temp.check_true(amt is not null
    and (amt->>'total')::numeric = 750
    and (amt->>'count')::int = 2,
    'EUR total combines two open rows');
  select coalesce(sum((e->>'count')::int), 0) into total_amounts
  from jsonb_array_elements(s->'amounts_by_currency') e;
  perform pg_temp.check_true(total_amounts = 4,
    'missing amount row is not counted as a zero amount');

  -- Detail is owner-scoped and de-duplicates identical events.
  detail := public.om_my_itt_detail('00000000-0000-4000-8000-000000008301');
  perform pg_temp.check_true(detail->'row'->>'opportunity_id' = '00000000-0000-4000-8000-000000008301',
    'detail returns the owned row');
  perform pg_temp.check_true(jsonb_array_length(detail->'events') = 1
    and jsonb_array_length(detail->'milestones') = 1
    and jsonb_array_length(detail->'changes') = 0,
    'detail de-duplicates repeated events');
  perform pg_temp.check_true(detail->'events'->0->>'event_type' = 'milestone'
    and detail->'events'->0->'payload'->>'next_step' = 'Submit bid',
    'detail exposes milestone payload');

  -- Other owners and revoked assignments are denied with a role error.
  begin
    perform public.om_my_itt_detail('00000000-0000-4000-8000-000000008308');
    raise exception 'Detail for another owner unexpectedly allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.om_my_itt_detail('00000000-0000-4000-8000-000000008309');
    raise exception 'Detail for revoked assignment unexpectedly allowed';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Direct table RLS: owner 1 sees only their own rows, and cannot mutate.
do $$
begin
  perform pg_temp.check_true((select count(*) from public.om_itt_assignments) = 9,
    'owner 1 RLS sees own active and revoked rows only');
  perform pg_temp.check_true(not exists (
    select 1 from public.om_itt_assignments
    where owner_user_id <> '00000000-0000-4000-8000-000000008201'
  ), 'owner 1 cannot see another owner assignment');

  begin
    insert into public.om_itt_assignments (opportunity_id, owner_user_id, active)
    values ('00000000-0000-4000-8000-000000008305',
            '00000000-0000-4000-8000-000000008201', true);
    raise exception 'Authenticated assignment insert unexpectedly allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.om_itt_assignments set active = false
    where owner_user_id = '00000000-0000-4000-8000-000000008201';
    raise exception 'Authenticated assignment update unexpectedly allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.om_assign_itt_owner(
      '00000000-0000-4000-8000-000000008201',
      '00000000-0000-4000-8000-000000008301',
      '00000000-0000-4000-8000-000000008201', false);
    raise exception 'Authenticated assignment RPC unexpectedly allowed';
  exception when insufficient_privilege then null;
  end;
end $$;

-- ============================================================================
-- Owner 2: only sees their active assignments
-- ============================================================================
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000008202', true);
do $$
declare
  r jsonb;
begin
  r := public.om_my_itt_report('2026-12-24T00:00:00+00'::timestamptz);
  perform pg_temp.check_true((r->'summary'->>'unique_itt')::int = 2,
    'owner 2 unique ITT count');
  perform pg_temp.check_true((r->'summary'->>'active_open')::int = 2,
    'owner 2 open row count');
  perform pg_temp.check_true(jsonb_array_length(r->'rows') = 2,
    'owner 2 rows only include assigned ITTs');
  perform pg_temp.check_true(r->'rows'->0->>'opportunity_id' = '00000000-0000-4000-8000-000000008308'
    and r->'rows'->1->>'opportunity_id' = '00000000-0000-4000-8000-000000008310',
    'owner 2 rows sorted by deadline and include reassigned ITT');
  perform pg_temp.check_true(not exists (
    select 1 from jsonb_array_elements(r->'rows') e
    where e->>'opportunity_id' = '00000000-0000-4000-8000-000000008301'
  ), 'owner 2 cannot see owner 1 ITT');
  perform pg_temp.check_true(
    public.om_my_itt_detail('00000000-0000-4000-8000-000000008308')->'row'->>'opportunity_id'
      = '00000000-0000-4000-8000-000000008308',
    'owner 2 can read own detail');
  begin
    perform public.om_my_itt_detail('00000000-0000-4000-8000-000000008301');
    raise exception 'Cross-owner detail unexpectedly allowed';
  exception when insufficient_privilege then null;
  end;
end $$;

-- ============================================================================
-- Unrelated authenticated account, missing auth claim and anon
-- ============================================================================
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000008203', true);
do $$
declare
  r jsonb;
begin
  r := public.om_my_itt_report('2026-12-24T00:00:00+00'::timestamptz);
  perform pg_temp.check_true((r->'summary'->>'unique_itt')::int = 0
    and (r->'summary'->>'closed')::int = 0
    and jsonb_array_length(r->'rows') = 0
    and jsonb_array_length(r->'summary'->'amounts_by_currency') = 0,
    'unrelated account receives an empty report');
  perform pg_temp.check_true((select count(*) from public.om_itt_assignments) = 0,
    'unrelated account sees no assignment rows');
  begin
    perform public.om_my_itt_detail('00000000-0000-4000-8000-000000008301');
    raise exception 'Unrelated account detail unexpectedly allowed';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Authenticated role without an auth.uid() claim is rejected inside the RPCs.
select set_config('request.jwt.claim.sub', '', true);
do $$
begin
  begin
    perform public.om_my_itt_report('2026-12-24T00:00:00+00'::timestamptz);
    raise exception 'Report without auth.uid() unexpectedly allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.om_my_itt_detail('00000000-0000-4000-8000-000000008301');
    raise exception 'Detail without auth.uid() unexpectedly allowed';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;
set local role anon;

select pg_temp.check_true(
  not has_function_privilege('anon', 'public.om_my_itt_report(timestamptz)', 'execute')
  and not has_function_privilege('anon', 'public.om_my_itt_detail(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.om_assign_itt_owner(uuid,uuid,uuid,boolean)', 'execute'),
  'anonymous cannot execute personal ITT RPCs');
select pg_temp.check_true(
  not has_table_privilege('anon', 'public.om_itt_assignments', 'select'),
  'anonymous has no assignment table grant');

do $$
begin
  begin
    perform public.om_my_itt_report(now());
    raise exception 'Anonymous report unexpectedly allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.om_my_itt_detail('00000000-0000-4000-8000-000000008301');
    raise exception 'Anonymous detail unexpectedly allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.om_itt_assignments;
    raise exception 'Anonymous assignment read unexpectedly allowed';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;

select 'OceanHub personal ITT report ownership, boundaries, detail isolation and RPC authorization checks passed' as result;
rollback;
