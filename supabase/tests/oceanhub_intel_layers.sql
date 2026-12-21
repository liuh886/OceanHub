-- Internal intel layers use the existing om_layers/om_map_features workflow:
-- analyst imports pending internal drafts, admin reviews internal, and only
-- authenticated members can read them. Public/ordinary accounts see nothing.
begin;
insert into auth.users(id,email,aud,role,created_at,updated_at)
select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
 'oceanhub-intel-'||n||'@example.invalid','authenticated','authenticated',now(),now()
from generate_series(811,815)n;
insert into public.om_memberships(user_id,role,status)
values('00000000-0000-4000-8000-000000000811','viewer','active'),
 ('00000000-0000-4000-8000-000000000812','analyst','active');
insert into public.membership_admins(user_id,role,active)
values('00000000-0000-4000-8000-000000000813','owner',true);
create function pg_temp.check_true(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Intel layer assertion failed: %',label; end if; end $$;
grant execute on function pg_temp.check_true(boolean,text) to public;

set local role service_role;
select public.om_write_layer('00000000-0000-4000-8000-000000000812', jsonb_build_object(
  'layer_id','oc-intel-company-events','title_zh','内部情报 · 公司事件','title_en','Internal Intel - Company Events',
  'geometry_type','point','style','{"color":"#22d3ee","opacity":0.9,"radius":5}'::jsonb,
  'default_visible',false,'min_zoom',0,'max_zoom',22));
select public.om_write_features('00000000-0000-4000-8000-000000000812','oc-intel-company-events', jsonb_build_array(
  jsonb_build_object('feature_id','00000000-0000-4000-8000-000000000821',
    'geometry','{"type":"Point","coordinates":[4.95,52.05]}'::jsonb,
    'properties','{"event_id":"EVT-QA-01","company":"TGS","title":"QA intel event","intelKind":"company_event","intel_meta":{"schema_version":"oceanhub.intel_map_bundle.v1","generated_at":"2026-12-22T00:00:00Z","standby_threshold_days":28}}'::jsonb,
    'source_id',null)));
reset role;
select pg_temp.check_true((select review_status='pending_review' and visibility='internal' from public.om_layers where layer_id='oc-intel-company-events'),'imported intel layer stays internal draft');
select pg_temp.check_true((select review_status='pending_review' and visibility='internal' from public.om_map_features where feature_id='00000000-0000-4000-8000-000000000821'),'imported intel feature stays internal draft');

-- Anonymous and ordinary authenticated accounts cannot read internal intel.
set local role anon;
select pg_temp.check_true((select count(*)=0 from public.om_layers where layer_id='oc-intel-company-events'),'anonymous sees no intel layer');
select pg_temp.check_true((select count(*)=0 from public.om_map_features where layer_id='oc-intel-company-events'),'anonymous sees no intel feature');
reset role;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000814',true);
set local role authenticated;
select pg_temp.check_true((select count(*)=0 from public.om_layers where layer_id='oc-intel-company-events'),'ordinary account sees no intel layer');
select pg_temp.check_true((select count(*)=0 from public.om_map_features where layer_id='oc-intel-company-events'),'ordinary account sees no intel feature');
reset role;

-- Viewer cannot see unreviewed drafts; analyst (editor) can inspect drafts.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000811',true);
set local role authenticated;
select pg_temp.check_true((select count(*)=0 from public.om_map_features where layer_id='oc-intel-company-events'),'viewer cannot read pending intel feature');
reset role;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000812',true);
set local role authenticated;
select pg_temp.check_true((select count(*)=1 from public.om_map_features where layer_id='oc-intel-company-events'),'analyst can inspect pending intel feature');
reset role;

-- Admin review internal publishes to authenticated members only.
set local role service_role;
select public.om_review_layer('00000000-0000-4000-8000-000000000813','oc-intel-company-events','reviewed','internal');
-- Publishing reserved intel layers publicly or to partners must be rejected.
do $$ begin
 begin perform public.om_review_layer('00000000-0000-4000-8000-000000000813','oc-intel-company-events','reviewed','public');
 raise exception 'Public intel layer unexpectedly allowed'; exception when check_violation then null; end;
 begin perform public.om_review_layer('00000000-0000-4000-8000-000000000813','oc-intel-company-events','reviewed','partner');
 raise exception 'Partner intel layer unexpectedly allowed'; exception when raise_exception then
   if sqlerrm not like 'Invalid review%' then raise; end if; end;
end $$;
reset role;
select pg_temp.check_true((select visibility='internal' and review_status='reviewed' from public.om_layers where layer_id='oc-intel-company-events'),'intel layer remains internal after rejected public/partner review');

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000811',true);
set local role authenticated;
select pg_temp.check_true((select count(*)=1 from public.om_layers where layer_id='oc-intel-company-events' and visibility='internal' and review_status='reviewed'),'viewer member reads reviewed internal intel layer');
select pg_temp.check_true((select count(*)=1 from public.om_map_features where layer_id='oc-intel-company-events'),'viewer member reads reviewed internal intel feature');
reset role;
set local role anon;
select pg_temp.check_true((select count(*)=0 from public.om_layers where layer_id='oc-intel-company-events'),'anonymous still sees no reviewed intel layer');
select pg_temp.check_true((select count(*)=0 from public.om_map_features where layer_id='oc-intel-company-events'),'anonymous still sees no reviewed intel feature');
reset role;

select 'OceanHub internal intel layer RLS and internal-only constraint checks passed' as result;
rollback;
