-- PR-04 public-market whitelist read model: visibility, withdrawal, grants and
-- reviewer authorization. Synthetic rows only; everything rolls back.
begin;
insert into auth.users(id,email,aud,role,created_at,updated_at)
select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
 'oceanhub-market-'||n||'@example.invalid','authenticated','authenticated',now(),now()
from generate_series(901,907)n;

insert into public.om_memberships(user_id,role,status)
values('00000000-0000-4000-8000-000000000901','viewer','active'),
 ('00000000-0000-4000-8000-000000000902','analyst','active'),
 ('00000000-0000-4000-8000-000000000903','admin','active');
insert into public.membership_admins(user_id,role,active)
values('00000000-0000-4000-8000-000000000905','owner',true),
 ('00000000-0000-4000-8000-000000000906','viewer',true),
 ('00000000-0000-4000-8000-000000000907','owner',false);

create function pg_temp.check_true(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Public market read model assertion failed: %',label; end if; end $$;
grant execute on function pg_temp.check_true(boolean,text) to public;

-- Directly constructed restricted/unapproved governance states. These rows have
-- public/reviewed flags but must still be hidden because license state fails.
insert into public.om_market_events(
  event_id,source_key,source_event_ref,source_name,license_status,
  license_approved_at,license_withdrawn_at,occurred_on,occurred_date_precision,
  region,country_code,geometry_precision,public_summary,internal_notes,
  review_status,visibility)
values
 ('00000000-0000-4000-8000-000000001006','qa-market','qa-restricted-1','QA Restricted Source',
  'restricted',now()-interval '1 day',now(),'2026-12-18','day','North Sea','GB','region',
  'QA restricted-license event','QA restricted internal note','reviewed','public'),
 ('00000000-0000-4000-8000-000000001012','qa-market','qa-unapproved-1','QA Unapproved Source',
  'pending',null,null,'2026-12-17','day','Baltic','SE','region',
  'QA unapproved-license event','QA unapproved internal note','reviewed','public'),
 ('00000000-0000-4000-8000-000000001013','qa-market','qa-license-withdrawn-1','QA License Withdrawn Source',
  'approved',now()-interval '2 days',now(),'2026-12-16','day','North Sea','DK','region',
  'QA license-withdrawn event','QA license-withdrawn internal note','reviewed','public');

-- Normal workflow rows. Every write starts internal/pending; license approval,
-- review/publish and withdrawal are separate audited service-role calls.
set local role service_role;

select public.om_write_market_event('00000000-0000-4000-8000-000000000902', jsonb_build_object(
  'event_id','00000000-0000-4000-8000-000000001001',
  'source_key','qa-market','source_event_ref','qa-public-1',
  'source_name','QA Public Source','source_url','https://example.invalid/events/1',
  'occurred_on','2026-12-20','occurred_date_precision','day',
  'published_on','2026-12-21','verified_on','2026-12-22',
  'region','North Sea','country_code','NO',
  'lat',58.1,'lon',2.2,
  'geometry','{"type":"Point","coordinates":[2.2,58.1]}'::jsonb,
  'geometry_precision','approx',
  'public_summary','QA public market event',
  'internal_notes','QA internal note must never leak',
  'related_topic_ids','["topic-a","topic-b"]'::jsonb,
  'owner_user_id','00000000-0000-4000-8000-000000000905',
  'assignee_user_id','00000000-0000-4000-8000-000000000903',
  'local_path','D:/private/qa-event.pdf',
  'license_note','QA internal license note'));

-- Unknown date and absent coordinates are explicit: no fabricated country center.
select public.om_write_market_event('00000000-0000-4000-8000-000000000902', jsonb_build_object(
  'event_id','00000000-0000-4000-8000-000000001002',
  'source_key','qa-market','source_event_ref','qa-public-unknown-date',
  'source_name','QA Public Source','source_url','https://example.invalid/events/2',
  'occurred_date_precision','unknown',
  'published_on','2026-12-21','verified_on','2026-12-22',
  'region','Baltic','country_code','SE',
  'geometry_precision','unknown',
  'public_summary','QA undated unmapped public event',
  'internal_notes','QA undated internal note',
  'related_topic_ids','["topic-c"]'::jsonb));

select public.om_write_market_event('00000000-0000-4000-8000-000000000902', jsonb_build_object(
  'event_id','00000000-0000-4000-8000-000000001007',
  'source_key','qa-market','source_event_ref','qa-to-withdraw',
  'source_name','QA Public Source',
  'occurred_on','2026-12-19','occurred_date_precision','day',
  'region','North Sea','country_code','NL',
  'lat',53.1,'lon',4.1,'geometry_precision','exact',
  'public_summary','QA event to be withdrawn'));

-- Pending draft, rejected, and reviewed-but-internal variants.
select public.om_write_market_event('00000000-0000-4000-8000-000000000902', jsonb_build_object(
  'event_id','00000000-0000-4000-8000-000000001003',
  'source_key','qa-market','source_event_ref','qa-pending',
  'source_name','QA Draft Source',
  'occurred_on','2026-12-15','occurred_date_precision','day',
  'region','North Sea','country_code','NO','geometry_precision','region',
  'public_summary','QA pending draft event'));

select public.om_write_market_event('00000000-0000-4000-8000-000000000902', jsonb_build_object(
  'event_id','00000000-0000-4000-8000-000000001004',
  'source_key','qa-market','source_event_ref','qa-rejected',
  'source_name','QA Rejected Source',
  'occurred_on','2026-12-14','occurred_date_precision','day',
  'region','North Sea','country_code','NO','geometry_precision','region',
  'public_summary','QA rejected event'));
select public.om_set_market_event_license('00000000-0000-4000-8000-000000000905',
  '00000000-0000-4000-8000-000000001004','approved','QA license');
select public.om_review_market_event('00000000-0000-4000-8000-000000000905',
  '00000000-0000-4000-8000-000000001004','rejected','internal');

select public.om_write_market_event('00000000-0000-4000-8000-000000000902', jsonb_build_object(
  'event_id','00000000-0000-4000-8000-000000001005',
  'source_key','qa-market','source_event_ref','qa-internal',
  'source_name','QA Internal Source',
  'occurred_on','2026-12-13','occurred_date_precision','day',
  'region','North Sea','country_code','NO','geometry_precision','region',
  'public_summary','QA reviewed internal event'));
select public.om_set_market_event_license('00000000-0000-4000-8000-000000000905',
  '00000000-0000-4000-8000-000000001005','approved','QA license');
select public.om_review_market_event('00000000-0000-4000-8000-000000000905',
  '00000000-0000-4000-8000-000000001005','reviewed','internal');

select pg_temp.check_true((select review_status='pending' and visibility='internal'
  and license_status='pending' and is_public_visible=false
  from public.om_market_events where event_id='00000000-0000-4000-8000-000000001003'),
  'editor write starts as internal pending-license draft');

-- Approve licenses and publish the three public events (E7 is withdrawn later).
select public.om_set_market_event_license('00000000-0000-4000-8000-000000000905',
  '00000000-0000-4000-8000-000000001001','approved','QA license approved');
select public.om_review_market_event('00000000-0000-4000-8000-000000000905',
  '00000000-0000-4000-8000-000000001001','reviewed','public');
select public.om_set_market_event_license('00000000-0000-4000-8000-000000000905',
  '00000000-0000-4000-8000-000000001002','approved','QA license approved');
select public.om_review_market_event('00000000-0000-4000-8000-000000000905',
  '00000000-0000-4000-8000-000000001002','reviewed','public');
select public.om_set_market_event_license('00000000-0000-4000-8000-000000000905',
  '00000000-0000-4000-8000-000000001007','approved','QA license approved');
select public.om_review_market_event('00000000-0000-4000-8000-000000000905',
  '00000000-0000-4000-8000-000000001007','reviewed','public');

-- Source-ID upsert is idempotent and preserves the stable event_id while
-- resetting workflow state to internal/pending.
do $$
declare first_id uuid; updated jsonb;
begin
  perform public.om_write_market_event('00000000-0000-4000-8000-000000000902', jsonb_build_object(
    'source_key','qa-idem','source_event_ref','qa-idem-1',
    'source_name','QA Idempotent Source',
    'occurred_on','2026-12-10','occurred_date_precision','day',
    'region','North Sea','country_code','NO','geometry_precision','region',
    'public_summary','QA idempotent first'));
  select event_id into first_id from public.om_market_events
    where source_key='qa-idem' and source_event_ref='qa-idem-1';
  updated := public.om_write_market_event('00000000-0000-4000-8000-000000000902', jsonb_build_object(
    'source_key','qa-idem','source_event_ref','qa-idem-1',
    'source_name','QA Idempotent Source',
    'occurred_on','2026-12-10','occurred_date_precision','day',
    'region','North Sea','country_code','NO','geometry_precision','region',
    'public_summary','QA idempotent updated'));
  if (updated->>'eventId')::uuid is distinct from first_id then
    raise exception 'Source idempotent upsert changed event_id';
  end if;
  if (select count(*) from public.om_market_events
      where source_key='qa-idem' and source_event_ref='qa-idem-1')<>1 then
    raise exception 'Source idempotent upsert duplicated rows';
  end if;
  if (select public_summary from public.om_market_events where event_id=first_id)
     <> 'QA idempotent updated' then
    raise exception 'Source idempotent upsert did not update content';
  end if;
end $$;

-- Write/review/license actor authorization checks.
do $$
begin
  begin
    perform public.om_write_market_event('00000000-0000-4000-8000-000000000901', '{"source_key":"qa-x","source_event_ref":"x","source_name":"x","region":"x","public_summary":"x"}'::jsonb);
    raise exception 'Viewer write unexpectedly allowed';
  exception when insufficient_privilege then null; end;
  begin
    perform public.om_write_market_event('00000000-0000-4000-8000-000000000904', '{"source_key":"qa-x","source_event_ref":"x","source_name":"x","region":"x","public_summary":"x"}'::jsonb);
    raise exception 'Ordinary account write unexpectedly allowed';
  exception when insufficient_privilege then null; end;
  begin
    perform public.om_write_market_event('00000000-0000-4000-8000-000000000906', '{"source_key":"qa-x","source_event_ref":"x","source_name":"x","region":"x","public_summary":"x"}'::jsonb);
    raise exception 'Global viewer write unexpectedly allowed';
  exception when insufficient_privilege then null; end;
  begin
    perform public.om_review_market_event('00000000-0000-4000-8000-000000000902',
      '00000000-0000-4000-8000-000000001003','reviewed','internal');
    raise exception 'Analyst review unexpectedly allowed';
  exception when insufficient_privilege then null; end;
  begin
    perform public.om_review_market_event('00000000-0000-4000-8000-000000000901',
      '00000000-0000-4000-8000-000000001003','reviewed','internal');
    raise exception 'Viewer review unexpectedly allowed';
  exception when insufficient_privilege then null; end;
  begin
    perform public.om_review_market_event('00000000-0000-4000-8000-000000000906',
      '00000000-0000-4000-8000-000000001003','reviewed','internal');
    raise exception 'Global viewer review unexpectedly allowed';
  exception when insufficient_privilege then null; end;
  begin
    perform public.om_review_market_event('00000000-0000-4000-8000-000000000907',
      '00000000-0000-4000-8000-000000001003','reviewed','internal');
    raise exception 'Inactive owner review unexpectedly allowed';
  exception when insufficient_privilege then null; end;
  begin
    perform public.om_set_market_event_license('00000000-0000-4000-8000-000000000902',
      '00000000-0000-4000-8000-000000001003','approved','forged');
    raise exception 'Analyst license approval unexpectedly allowed';
  exception when insufficient_privilege then null; end;
  begin
    perform public.om_withdraw_market_event('00000000-0000-4000-8000-000000000902',
      '00000000-0000-4000-8000-000000001001','forged');
    raise exception 'Analyst withdrawal unexpectedly allowed';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select pg_temp.check_true((select review_status='pending' and visibility='internal'
  from public.om_market_events where event_id='00000000-0000-4000-8000-000000001003'),
  'unauthorized review attempts left draft untouched');

-- Whitelist view shape: exact public columns only.
select pg_temp.check_true((
  select array_agg(column_name::text order by ordinal_position)
  from information_schema.columns
  where table_schema='public' and table_name='om_public_market_events'
) = array['event_id','occurred_on','occurred_date_precision','published_on','verified_on',
  'region','country_code','lat','lon','geometry','geometry_precision','source_name',
  'source_url','source_license_status','public_summary','related_topic_ids',
  'published_at','updated_at'],
  'market_events exposes only whitelist columns');
select pg_temp.check_true((
  select array_agg(column_name::text order by ordinal_position)
  from information_schema.columns
  where table_schema='public' and table_name='om_public_market_detail'
) = array['event_id','occurred_on','occurred_date_precision','published_on','verified_on',
  'region','country_code','lat','lon','geometry','geometry_precision','source_name',
  'source_url','source_license_status','public_summary','related_topic_ids',
  'published_at','updated_at'],
  'market_detail exposes only whitelist columns');
select pg_temp.check_true(not exists(
  select 1 from information_schema.columns
  where table_schema='public' and table_name in ('om_public_market_events','om_public_market_detail')
    and column_name in ('internal_notes','owner_user_id','owner_team','assignee_user_id',
      'local_path','license_note','license_approved_at','license_approved_by',
      'license_withdrawn_at','withdrawn_by','withdrawal_reason','reviewed_by',
      'reviewed_at','review_status','visibility','source_key','source_event_ref')),
  'public views expose no internal/sensitive columns');

-- Anonymous visibility and whitelist values.
set local role anon;
select pg_temp.check_true((select count(*)=3 from public.om_public_market_events),'anonymous sees only the three eligible public events');
select pg_temp.check_true((select count(*)=3 from public.om_public_market_detail),'anonymous detail sees only eligible public events');
select pg_temp.check_true((select count(*)=1 from public.om_public_market_events where event_id='00000000-0000-4000-8000-000000001001'),'approved reviewed public row visible');
select pg_temp.check_true((select source_license_status='approved' and public_summary='QA public market event'
  and related_topic_ids=array['topic-a','topic-b'] and geometry_precision='approx'
  from public.om_public_market_events where event_id='00000000-0000-4000-8000-000000001001'),
  'visible row exposes safe whitelist values');
select pg_temp.check_true((select occurred_on is null and occurred_date_precision='unknown'
  and lat is null and lon is null and geometry is null and geometry_precision='unknown'
  from public.om_public_market_events where event_id='00000000-0000-4000-8000-000000001002'),
  'unknown date and absent coordinates preserved without fabricated center');
select pg_temp.check_true((select count(*)=0 from public.om_public_market_events where event_id in (
  '00000000-0000-4000-8000-000000001003','00000000-0000-4000-8000-000000001004',
  '00000000-0000-4000-8000-000000001005','00000000-0000-4000-8000-000000001006',
  '00000000-0000-4000-8000-000000001012','00000000-0000-4000-8000-000000001013')),
  'anonymous cannot see pending/rejected/internal/restricted/unapproved/license-withdrawn rows');
select pg_temp.check_true((select count(*)=0 from public.om_public_market_detail where event_id in (
  '00000000-0000-4000-8000-000000001003','00000000-0000-4000-8000-000000001004',
  '00000000-0000-4000-8000-000000001005','00000000-0000-4000-8000-000000001006',
  '00000000-0000-4000-8000-000000001012','00000000-0000-4000-8000-000000001013')),
  'anonymous detail hides non-public rows');

select pg_temp.check_true(not has_column_privilege('anon','public.om_market_events','internal_notes','select'),'anonymous cannot select internal notes');
select pg_temp.check_true(not has_column_privilege('anon','public.om_market_events','owner_user_id','select'),'anonymous cannot select owner');
select pg_temp.check_true(not has_column_privilege('anon','public.om_market_events','assignee_user_id','select'),'anonymous cannot select assignee');
select pg_temp.check_true(not has_column_privilege('anon','public.om_market_events','local_path','select'),'anonymous cannot select local paths');
select pg_temp.check_true(not has_column_privilege('anon','public.om_market_events','license_note','select'),'anonymous cannot select license internals');
select pg_temp.check_true(not has_column_privilege('anon','public.om_market_events','license_approved_at','select'),'anonymous cannot select license approval timestamp');
select pg_temp.check_true(not has_column_privilege('anon','public.om_market_events','license_withdrawn_at','select'),'anonymous cannot select license withdrawal timestamp');
select pg_temp.check_true(not has_table_privilege('anon','public.om_market_events','insert')
  and not has_table_privilege('anon','public.om_market_events','update')
  and not has_table_privilege('anon','public.om_market_events','delete'),'anonymous has no base table write grants');
select pg_temp.check_true(not has_table_privilege('anon','public.om_public_market_events','insert')
  and not has_table_privilege('anon','public.om_public_market_events','update')
  and not has_table_privilege('anon','public.om_public_market_events','delete'),'anonymous has no market_events write grants');
select pg_temp.check_true(not has_table_privilege('anon','public.om_public_market_detail','insert')
  and not has_table_privilege('anon','public.om_public_market_detail','update')
  and not has_table_privilege('anon','public.om_public_market_detail','delete'),'anonymous has no market_detail write grants');
select pg_temp.check_true(not has_function_privilege('anon','public.om_write_market_event(uuid,jsonb)','execute')
  and not has_function_privilege('anon','public.om_set_market_event_license(uuid,uuid,text,text)','execute')
  and not has_function_privilege('anon','public.om_review_market_event(uuid,uuid,text,text)','execute')
  and not has_function_privilege('anon','public.om_withdraw_market_event(uuid,uuid,text)','execute'),
  'anonymous cannot execute admin functions');
do $$
begin
  begin
    insert into public.om_market_events(source_key,source_event_ref,source_name,region,public_summary)
    values('qa-deny','x','x','x','x');
    raise exception 'Anonymous insert unexpectedly allowed';
  exception when insufficient_privilege then null; end;
  begin
    update public.om_market_events set public_summary='hacked'
      where event_id='00000000-0000-4000-8000-000000001001';
    raise exception 'Anonymous update unexpectedly allowed';
  exception when insufficient_privilege then null; end;
  begin
    delete from public.om_market_events where event_id='00000000-0000-4000-8000-000000001001';
    raise exception 'Anonymous delete unexpectedly allowed';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.om_public_market_events(event_id,region,public_summary)
    values('00000000-0000-4000-8000-000000001099','x','x');
    raise exception 'Anonymous view insert unexpectedly allowed';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- Ordinary authenticated account (no membership) sees only public rows and
-- still has no write/function grants.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000904',true);
set local role authenticated;
select pg_temp.check_true((select count(*)=3 from public.om_public_market_events),'authenticated account sees only public events');
select pg_temp.check_true((select count(*)=0 from public.om_public_market_events where event_id in (
  '00000000-0000-4000-8000-000000001003','00000000-0000-4000-8000-000000001004',
  '00000000-0000-4000-8000-000000001005','00000000-0000-4000-8000-000000001006',
  '00000000-0000-4000-8000-000000001012','00000000-0000-4000-8000-000000001013')),
  'authenticated account cannot see hidden rows');
select pg_temp.check_true(not has_column_privilege('authenticated','public.om_market_events','internal_notes','select'),'authenticated cannot select internal notes');
select pg_temp.check_true(not has_table_privilege('authenticated','public.om_market_events','insert')
  and not has_table_privilege('authenticated','public.om_market_events','update')
  and not has_table_privilege('authenticated','public.om_market_events','delete'),'authenticated has no base write grants');
select pg_temp.check_true(not has_function_privilege('authenticated','public.om_review_market_event(uuid,uuid,text,text)','execute')
  and not has_function_privilege('authenticated','public.om_withdraw_market_event(uuid,uuid,text)','execute'),
  'authenticated cannot execute admin functions');
do $$
begin
  begin
    insert into public.om_market_events(source_key,source_event_ref,source_name,region,public_summary)
    values('qa-deny','x','x','x','x');
    raise exception 'Authenticated insert unexpectedly allowed';
  exception when insufficient_privilege then null; end;
  begin
    update public.om_public_market_events set public_summary='hacked'
      where event_id='00000000-0000-4000-8000-000000001001';
    raise exception 'Authenticated update unexpectedly allowed';
  exception when insufficient_privilege then null; end;
  begin
    delete from public.om_public_market_events where event_id='00000000-0000-4000-8000-000000001001';
    raise exception 'Authenticated delete unexpectedly allowed';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- Active member accounts also only get public rows from the public view.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000901',true);
set local role authenticated;
select pg_temp.check_true((select count(*)=3 from public.om_public_market_events),'member authenticated account public view hides drafts/internal');
reset role;

-- Withdrawal hides immediately (same transaction, checked as anon after role switch).
select set_config('request.jwt.claim.sub','',true);
set local role service_role;
select public.om_withdraw_market_event('00000000-0000-4000-8000-000000000905',
  '00000000-0000-4000-8000-000000001007','QA withdrawal');
reset role;
set local role anon;
select pg_temp.check_true((select count(*)=0 from public.om_public_market_events where event_id='00000000-0000-4000-8000-000000001007'),'withdrawal hides event immediately');
select pg_temp.check_true((select count(*)=0 from public.om_public_market_detail where event_id='00000000-0000-4000-8000-000000001007'),'withdrawal hides event from detail immediately');
select pg_temp.check_true((select count(*)=2 from public.om_public_market_events),'remaining public events after withdrawal');
reset role;
select pg_temp.check_true((select withdrawn_at is not null and withdrawn_by='00000000-0000-4000-8000-000000000905'
  from public.om_market_events where event_id='00000000-0000-4000-8000-000000001007'),'withdrawal audit fields recorded');

-- License restriction hides an already-public event immediately, and public
-- publish without license approval is rejected.
set local role service_role;
select public.om_write_market_event('00000000-0000-4000-8000-000000000902', jsonb_build_object(
  'event_id','00000000-0000-4000-8000-000000001011',
  'source_key','qa-market','source_event_ref','qa-license-restrict',
  'source_name','QA Public Source',
  'occurred_on','2026-12-12','occurred_date_precision','day',
  'region','North Sea','country_code','NO','geometry_precision','region',
  'public_summary','QA event to license-restrict'));
select public.om_set_market_event_license('00000000-0000-4000-8000-000000000905',
  '00000000-0000-4000-8000-000000001011','approved','QA license approved');
select public.om_review_market_event('00000000-0000-4000-8000-000000000905',
  '00000000-0000-4000-8000-000000001011','reviewed','public');
reset role;
set local role anon;
select pg_temp.check_true((select count(*)=1 from public.om_public_market_events where event_id='00000000-0000-4000-8000-000000001011'),'newly published event visible');
reset role;
set local role service_role;
select public.om_set_market_event_license('00000000-0000-4000-8000-000000000905',
  '00000000-0000-4000-8000-000000001011','restricted','QA license restricted');
reset role;
set local role anon;
select pg_temp.check_true((select count(*)=0 from public.om_public_market_events where event_id='00000000-0000-4000-8000-000000001011'),'restricted license hides event immediately');
select pg_temp.check_true((select count(*)=2 from public.om_public_market_events),'remaining public events after license restriction');
reset role;

set local role service_role;
select public.om_write_market_event('00000000-0000-4000-8000-000000000902', jsonb_build_object(
  'event_id','00000000-0000-4000-8000-000000001009',
  'source_key','qa-market','source_event_ref','qa-needs-license',
  'source_name','QA Needs License Source',
  'occurred_on','2026-12-11','occurred_date_precision','day',
  'region','North Sea','country_code','NO','geometry_precision','region',
  'public_summary','QA public publish requires license'));
do $$
begin
  begin
    perform public.om_review_market_event('00000000-0000-4000-8000-000000000905',
      '00000000-0000-4000-8000-000000001009','reviewed','public');
    raise exception 'Public publish without license unexpectedly allowed';
  exception when insufficient_privilege then
    if sqlerrm not like 'Approved source license required%' then raise; end if;
  end;
end $$;
-- Approved license + explicit om_memberships admin (not global owner) can publish.
select public.om_set_market_event_license('00000000-0000-4000-8000-000000000905',
  '00000000-0000-4000-8000-000000001009','approved','QA license approved');
do $$
begin
  begin
    perform public.om_review_market_event('00000000-0000-4000-8000-000000000902',
      '00000000-0000-4000-8000-000000001009','reviewed','public');
    raise exception 'Analyst public publish unexpectedly allowed';
  exception when insufficient_privilege then null; end;
end $$;
select public.om_review_market_event('00000000-0000-4000-8000-000000000903',
  '00000000-0000-4000-8000-000000001009','reviewed','public');
reset role;

set local role anon;
select pg_temp.check_true((select count(*)=3 from public.om_public_market_events),'explicit admin publish visible to anonymous');
select pg_temp.check_true((select count(*)=1 from public.om_public_market_events where event_id='00000000-0000-4000-8000-000000001009'),'new public event readable');
select pg_temp.check_true((select count(*)=0 from public.om_public_market_events where event_id in (
  '00000000-0000-4000-8000-000000001003','00000000-0000-4000-8000-000000001004',
  '00000000-0000-4000-8000-000000001005','00000000-0000-4000-8000-000000001006',
  '00000000-0000-4000-8000-000000001007','00000000-0000-4000-8000-000000001011',
  '00000000-0000-4000-8000-000000001012','00000000-0000-4000-8000-000000001013')),
  'all drafts/internal/restricted/withdrawn remain hidden');
reset role;

select pg_temp.check_true((select count(*)>=4 from public.om_admin_events
  where action in ('write_market_event','set_market_event_license','review_market_event','withdraw_market_event')),
  'market event workflow writes are audited');

select 'OceanHub public market read model whitelist, visibility and governance checks passed' as result;
rollback;
