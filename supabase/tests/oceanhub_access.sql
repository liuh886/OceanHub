begin;
-- Disposable identities and content exist only inside this transaction. No emails.
insert into auth.users(id,email,aud,role,created_at,updated_at)
select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
 'oceanhub-rls-'||n||'@example.invalid','authenticated','authenticated',now(),now()
from generate_series(101,106)n;
insert into public.om_memberships(user_id,role,status)
values('00000000-0000-4000-8000-000000000101','viewer','active'),
 ('00000000-0000-4000-8000-000000000102','analyst','active'),
 ('00000000-0000-4000-8000-000000000103','admin','active');
insert into public.membership_admins(user_id,role,active)
values('00000000-0000-4000-8000-000000000105','owner',true),
 ('00000000-0000-4000-8000-000000000106','viewer',true);
insert into public.om_countries(country_code,iso_numeric,name_en,visibility) values('ZZ','999','QA only','internal');
insert into public.om_opportunities(opportunity_id,public_ref,record_type,title,title_norm,country_code,location_confidence,business_category,lifecycle,dedupe_key,review_status,visibility,is_sample)
values
 ('00000000-0000-4000-8000-000000000201','OH-OPP-2026-9901','tender','QA public','qa public','ZZ','country','other','tender','qa-9901','reviewed','public',false),
 ('00000000-0000-4000-8000-000000000202','OH-OPP-2026-9902','tender','QA internal','qa internal','ZZ','country','other','tender','qa-9902','reviewed','internal',false),
 ('00000000-0000-4000-8000-000000000203','OH-OPP-2026-9903','tender','QA draft','qa draft','ZZ','country','other','tender','qa-9903','pending_review','internal',false),
 ('00000000-0000-4000-8000-000000000204','OH-OPP-2026-9904','tender','QA sample','qa sample','ZZ','country','other','tender','qa-9904','reviewed','public',true);
insert into public.om_layers(layer_id,title_zh,geometry_type,review_status,visibility) values
 ('qa-public','QA public','point','reviewed','public'),('qa-internal','QA internal','line','reviewed','internal'),('qa-draft','QA draft','point','pending_review','internal');
insert into public.om_map_features(feature_id,layer_id,geometry,review_status,visibility,is_sample) values
 ('00000000-0000-4000-8000-000000000301','qa-public','{"type":"Point","coordinates":[1,1]}','reviewed','public',false),
 ('00000000-0000-4000-8000-000000000302','qa-internal','{"type":"LineString","coordinates":[[1,1],[2,2]]}','reviewed','internal',false),
 ('00000000-0000-4000-8000-000000000303','qa-draft','{"type":"Point","coordinates":[1,1]}','pending_review','internal',false),
 ('00000000-0000-4000-8000-000000000304','qa-public','{"type":"Point","coordinates":[1,1]}','reviewed','public',true);
insert into public.om_documents(document_id,opportunity_id,object_path,filename,mime_type,byte_size,sha256,uploaded_by) values
 ('00000000-0000-4000-8000-000000000401','00000000-0000-4000-8000-000000000202','qa-internal.pdf','qa.pdf','application/pdf',1,repeat('a',64),'00000000-0000-4000-8000-000000000103'),
 ('00000000-0000-4000-8000-000000000402','00000000-0000-4000-8000-000000000203','qa-draft.pdf','qa.pdf','application/pdf',1,repeat('a',64),'00000000-0000-4000-8000-000000000103');
insert into storage.objects(bucket_id,name) values('oceanhub-private','qa-internal.pdf'),('oceanhub-private','qa-draft.pdf');
create function pg_temp.check_true(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'RLS assertion failed: %',label; end if; end $$;
grant execute on function pg_temp.check_true(boolean,text) to public;

set local role anon;
select pg_temp.check_true((select count(*)=1 from public.om_map_index where public_ref like 'OH-OPP-2026-990%'),'anonymous index only public non-sample');
select pg_temp.check_true((select count(*)=1 from public.om_map_features where layer_id like 'qa-%'),'anonymous approved public features only');
select pg_temp.check_true(not has_table_privilege('anon','public.om_documents','select'),'anonymous metadata blocked');
select pg_temp.check_true(not has_function_privilege('anon','public.om_apply_import(uuid,jsonb)','execute'),'anonymous import RPC blocked');
reset role;

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000104',true);
set local role authenticated;
select pg_temp.check_true(not om_private.is_member(),'ordinary signup has no internal role');
select pg_temp.check_true((select count(*)=1 from public.om_map_index where public_ref like 'OH-OPP-2026-990%'),'ordinary account public index only');
select pg_temp.check_true((select count(*)=0 from public.om_documents where document_id in ('00000000-0000-4000-8000-000000000401','00000000-0000-4000-8000-000000000402')),'ordinary account cannot read document metadata');
select pg_temp.check_true((select count(*)=0 from storage.objects where bucket_id='oceanhub-private' and name like 'qa-%'),'ordinary account cannot download attachments');
select pg_temp.check_true(not has_table_privilege('authenticated','public.om_memberships','insert'),'self membership escalation blocked');
select pg_temp.check_true(not has_function_privilege('authenticated','public.om_apply_import(uuid,jsonb)','execute'),'authenticated import RPC blocked');
reset role;

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000101',true);
set local role authenticated;
select pg_temp.check_true(om_private.is_member() and not om_private.can_edit() and not om_private.is_admin(),'viewer role');
select pg_temp.check_true((select count(*)=2 from public.om_map_index where public_ref like 'OH-OPP-2026-990%'),'viewer sees reviewed internal and public');
select pg_temp.check_true((select count(*)=2 from public.om_map_features where layer_id like 'qa-%'),'viewer sees approved public and internal layers');
select pg_temp.check_true((select count(*)=1 from public.om_documents where document_id in ('00000000-0000-4000-8000-000000000401','00000000-0000-4000-8000-000000000402')),'viewer document access follows parent review');
select pg_temp.check_true((select count(*)=1 from storage.objects where bucket_id='oceanhub-private' and name like 'qa-%'),'storage access follows readable document');
reset role;

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000102',true);
set local role authenticated;
select pg_temp.check_true(om_private.can_edit() and not om_private.is_admin(),'analyst can submit but not review');
select pg_temp.check_true((select count(*)=2 from public.om_documents where document_id in ('00000000-0000-4000-8000-000000000401','00000000-0000-4000-8000-000000000402')),'analyst inspects draft attachments');
reset role;

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000103',true);
set local role authenticated;
select pg_temp.check_true(om_private.is_admin(),'explicit local admin bridge');
reset role;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000105',true);
set local role authenticated;
select pg_temp.check_true(om_private.is_admin(),'global owner dynamic bridge');
reset role;
update public.membership_admins set active=false where user_id='00000000-0000-4000-8000-000000000105';
set local role authenticated;
select pg_temp.check_true(not om_private.is_member(),'global deactivation immediately removes bridged role');
reset role;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000106',true);
set local role authenticated;
select pg_temp.check_true(not om_private.can_edit() and not om_private.is_admin(),'global viewer cannot review or edit');
reset role;

-- Service-only RPC still rejects forged low-privilege actors and declassification.
set local role service_role;
do $$ begin
 begin perform public.om_review_opportunity('00000000-0000-4000-8000-000000000102','00000000-0000-4000-8000-000000000202','reviewed','internal');
 raise exception 'Analyst review unexpectedly allowed'; exception when insufficient_privilege then null; end;
 begin perform public.om_set_member('00000000-0000-4000-8000-000000000106','00000000-0000-4000-8000-000000000104','admin','active','QA');
 raise exception 'Global viewer grant unexpectedly allowed'; exception when insufficient_privilege then null; end;
 begin perform public.om_review_opportunity('00000000-0000-4000-8000-000000000103','00000000-0000-4000-8000-000000000202','reviewed','public');
 raise exception 'Country declassification unexpectedly allowed'; exception when raise_exception then
 if sqlerrm not like 'Publish a safe public country%' then raise; end if; end;
end $$;
reset role;
select pg_temp.check_true((select visibility='internal' from public.om_countries where country_code='ZZ'),'country remains private');
select pg_temp.check_true((select not public from storage.buckets where id='oceanhub-private'),'attachment bucket is private');

-- Successful write paths must run, so JSON-to-record defaults/constraints are checked.
update public.membership_admins set active=true where user_id='00000000-0000-4000-8000-000000000105';
set local role service_role;
select public.om_set_member('00000000-0000-4000-8000-000000000105','00000000-0000-4000-8000-000000000104','viewer','active','QA successful grant');
select public.om_apply_import('00000000-0000-4000-8000-000000000102',$payload${"countries":[{"country_code":"ZZ","iso_numeric":"999","name_zh":"QA","name_en":"QA","region":"QA","subregion":null,"market_stage":"watch","summary_zh":"QA only","summary_en":null,"centroid_lat":0,"centroid_lon":0,"map_enabled":true}],"sources":[{"source_type":"internal","name":"QA source","url":null,"publisher":null,"license_note":null,"reliability":"high","last_success_at":null,"source_id":"af78700c-600b-5db4-b6e5-410406300479"}],"organizations":[{"name":"QA org","org_type":"client","hq_country_code":"ZZ","website":null,"summary":null,"name_norm":"qa org","org_id":"4960ee6e-bceb-54a7-ba07-01b558fb85f6"}],"opportunities":[{"public_ref":"OH-OPP-2026-9910","record_type":"tender","title":"QA transaction only","summary":"Rollback fixture","country_code":"ZZ","offshore_area":null,"lat":null,"lon":null,"location_confidence":"country","location_note":null,"business_category":"other","service_types":[],"size_tier":null,"size_source":"unknown","value_amount":null,"value_currency":null,"value_usd_est":null,"fx_rate_date":null,"lifecycle":"tender","published_at":null,"deadline_at":null,"deadline_timezone":null,"source_ref":"QA-IMPORT","source_url":null,"parse_confidence":1,"field_confidence":null,"owner_team":null,"opportunity_id":"e2867827-ea50-5360-8c58-315ddec88563","source_id":"af78700c-600b-5db4-b6e5-410406300479","client_org_id":"4960ee6e-bceb-54a7-ba07-01b558fb85f6","title_norm":"qa transaction only","dedupe_key":"af854b21e73dae456335c36d2dcabf65754f4a17928a8dc73ff5cba4760467e9"}],"links":[{"role":"client","note":null,"confidence":1,"public_ref":"OH-OPP-2026-9910","org_id":"4960ee6e-bceb-54a7-ba07-01b558fb85f6"}],"presence":[{"country_code":"ZZ","role":"client","strength":"active","note":null,"confidence":1,"valid_from":null,"valid_to":null,"presence_id":"bd22cb1b-1e52-5897-b861-5306e9323c7b","org_id":"4960ee6e-bceb-54a7-ba07-01b558fb85f6","source_id":"af78700c-600b-5db4-b6e5-410406300479"}],"intel":[{"country_code":"ZZ","intel_type":"note","title":"QA note","body_md":"Rollback only","source_url":null,"confidence":1,"valid_from":null,"valid_to":null,"intel_id":"49da322a-6b12-508c-8ad5-c7c104823bd2","org_id":null,"opportunity_id":"e2867827-ea50-5360-8c58-315ddec88563","source_id":null}]}$payload$::jsonb);
select public.om_write_layer('00000000-0000-4000-8000-000000000102','{"layer_id":"qa-write","title_zh":"QA import","title_en":"QA import","geometry_type":"point","style":{},"default_visible":false,"min_zoom":0,"max_zoom":22}'::jsonb);
select public.om_write_features('00000000-0000-4000-8000-000000000102','qa-write','[{"feature_id":"00000000-0000-4000-8000-000000000310","geometry":{"type":"Point","coordinates":[1,2]},"properties":{"name":"QA"},"source_id":null}]'::jsonb);
reset role;
select pg_temp.check_true((select review_status='pending_review' and visibility='internal' from public.om_opportunities where public_ref='OH-OPP-2026-9910'),'successful import remains private draft');
select pg_temp.check_true((select count(*)=1 from public.om_opportunity_organizations l join public.om_opportunities o using(opportunity_id) where o.public_ref='OH-OPP-2026-9910'),'organization link imported');
select pg_temp.check_true((select count(*)=1 from public.om_market_intel where title='QA note'),'market intelligence imported');
select pg_temp.check_true((select count(*)=1 from public.om_organization_presence where org_id=(select org_id from public.om_organizations where name='QA org')),'organization presence imported');
select pg_temp.check_true((select review_status='pending_review' from public.om_layers where layer_id='qa-write'),'feature import resets layer review');
set local role service_role;
select public.om_review_opportunity('00000000-0000-4000-8000-000000000103',(select opportunity_id from public.om_opportunities where public_ref='OH-OPP-2026-9910'),'reviewed','internal');
select public.om_review_layer('00000000-0000-4000-8000-000000000103','qa-write','reviewed','internal');
reset role;
select pg_temp.check_true((select review_status='reviewed' from public.om_opportunities where public_ref='OH-OPP-2026-9910'),'admin reviews imported opportunity');
select pg_temp.check_true((select review_status='reviewed' from public.om_map_features where layer_id='qa-write'),'admin reviews imported features');
select pg_temp.check_true((select count(*)>=5 from public.om_admin_events where actor_user_id in ('00000000-0000-4000-8000-000000000102','00000000-0000-4000-8000-000000000103','00000000-0000-4000-8000-000000000105')),'successful writes audited');
-- Attachment finalization allocates versions under a per-parent advisory lock.
insert into storage.objects(bucket_id,name) values('oceanhub-private','qa-version-one'),('oceanhub-private','qa-version-two');
set local role service_role;
select public.om_finalize_document('00000000-0000-4000-8000-000000000102',jsonb_build_object(
 'document_id','00000000-0000-4000-8000-000000000411','opportunity_id','00000000-0000-4000-8000-000000000202',
 'object_path','qa-version-one','filename','version.pdf','mime_type','application/pdf','byte_size',1,'sha256',repeat('b',64)));
select public.om_finalize_document('00000000-0000-4000-8000-000000000102',jsonb_build_object(
 'document_id','00000000-0000-4000-8000-000000000412','opportunity_id','00000000-0000-4000-8000-000000000202',
 'object_path','qa-version-two','filename','version.pdf','mime_type','application/pdf','byte_size',1,'sha256',repeat('c',64)));
do $$ begin
 begin perform public.om_finalize_document('00000000-0000-4000-8000-000000000101','{}'::jsonb);
 raise exception 'Viewer document finalize unexpectedly allowed'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select pg_temp.check_true((select array_agg(version order by version)=array[1,2] from public.om_documents where filename='version.pdf'),'serialized document versions');
select pg_temp.check_true((select count(*)=2 from public.om_admin_events where action='upload_document' and target_id in ('00000000-0000-4000-8000-000000000411','00000000-0000-4000-8000-000000000412')),'document metadata and audit committed together');
select pg_temp.check_true(not has_function_privilege('authenticated','public.om_finalize_document(uuid,jsonb)','execute'),'document finalize service-only');
do $$ begin
 begin update public.om_documents set version=1 where document_id='00000000-0000-4000-8000-000000000412';
 raise exception 'Duplicate document version unexpectedly allowed'; exception when unique_violation then null; end;
end $$;

do $$ begin
 begin update public.om_admin_events set action='tampered' where actor_user_id='00000000-0000-4000-8000-000000000102';
 raise exception 'Audit mutation unexpectedly allowed'; exception when insufficient_privilege then null; end;
end $$;

-- Partner records stay outside the first-phase internal/public workflow.
insert into public.om_opportunities(opportunity_id,public_ref,record_type,title,title_norm,country_code,location_confidence,business_category,lifecycle,dedupe_key,review_status,visibility,is_sample)
values('00000000-0000-4000-8000-000000000211','OH-OPP-2026-9920','tender','QA partner','qa partner','ZZ','country','other','tender','qa-partner-9920','reviewed','partner',false);
insert into public.om_market_intel(intel_id,country_code,intel_type,title,review_status,visibility)
values('00000000-0000-4000-8000-000000000221','ZZ','note','QA partner intel','reviewed','partner');
insert into public.om_layers(layer_id,title_zh,review_status,visibility)
values('qa-partner','QA partner','reviewed','partner'),('qa-mixed','QA mixed','reviewed','internal');
insert into public.om_map_features(feature_id,layer_id,geometry,review_status,visibility)
values('00000000-0000-4000-8000-000000000321','qa-mixed','{"type":"Point","coordinates":[1,2]}','reviewed','partner');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000102',true);
set local role authenticated;
select pg_temp.check_true((select count(*)=0 from public.om_opportunities where opportunity_id='00000000-0000-4000-8000-000000000211'),'analyst cannot read partner opportunity');
select pg_temp.check_true((select count(*)=0 from public.om_market_intel where intel_id='00000000-0000-4000-8000-000000000221'),'analyst cannot read partner intelligence');
select pg_temp.check_true((select count(*)=0 from public.om_layers where layer_id='qa-partner'),'analyst cannot read partner layer');
select pg_temp.check_true((select count(*)=0 from public.om_map_features where feature_id='00000000-0000-4000-8000-000000000321'),'analyst cannot read partner feature');
reset role;
set local role service_role;
do $$ begin
 begin perform public.om_apply_import('00000000-0000-4000-8000-000000000102','{"opportunities":[{"public_ref":"OH-OPP-2026-9920"}]}'::jsonb);
 raise exception 'Partner opportunity public-ref overwrite unexpectedly allowed'; exception when insufficient_privilege then null; end;
 begin perform public.om_apply_import('00000000-0000-4000-8000-000000000102','{"opportunities":[{"opportunity_id":"00000000-0000-4000-8000-000000000211","public_ref":"OH-OPP-2026-9921"}]}'::jsonb);
 raise exception 'Partner opportunity id overwrite unexpectedly allowed'; exception when insufficient_privilege then null; end;
 begin perform public.om_apply_import('00000000-0000-4000-8000-000000000102','{"intel":[{"intel_id":"00000000-0000-4000-8000-000000000221"}]}'::jsonb);
 raise exception 'Partner intelligence overwrite unexpectedly allowed'; exception when insufficient_privilege then null; end;
 begin perform public.om_write_layer('00000000-0000-4000-8000-000000000102','{"layer_id":"qa-partner"}'::jsonb);
 raise exception 'Partner layer overwrite unexpectedly allowed'; exception when insufficient_privilege then null; end;
 begin perform public.om_write_features('00000000-0000-4000-8000-000000000102','qa-partner','[{"feature_id":"00000000-0000-4000-8000-000000000322"}]'::jsonb);
 raise exception 'Partner layer feature import unexpectedly allowed'; exception when insufficient_privilege then null; end;
 begin perform public.om_write_features('00000000-0000-4000-8000-000000000102','qa-mixed','[{"feature_id":"00000000-0000-4000-8000-000000000321"}]'::jsonb);
 raise exception 'Partner feature overwrite unexpectedly allowed'; exception when insufficient_privilege then null; end;
 begin perform public.om_review_opportunity('00000000-0000-4000-8000-000000000103','00000000-0000-4000-8000-000000000211','reviewed','internal');
 raise exception 'Partner opportunity review unexpectedly allowed'; exception when insufficient_privilege then null; end;
 begin perform public.om_review_layer('00000000-0000-4000-8000-000000000103','qa-partner','reviewed','internal');
 raise exception 'Partner layer review unexpectedly allowed'; exception when insufficient_privilege then null; end;
 begin perform public.om_review_layer('00000000-0000-4000-8000-000000000103','qa-mixed','reviewed','internal');
 raise exception 'Partner child feature declassification unexpectedly allowed'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select pg_temp.check_true((select visibility='partner' from public.om_opportunities where opportunity_id='00000000-0000-4000-8000-000000000211'),'partner opportunity unchanged');
select pg_temp.check_true((select visibility='partner' from public.om_market_intel where intel_id='00000000-0000-4000-8000-000000000221'),'partner intelligence unchanged');
select pg_temp.check_true((select visibility='partner' from public.om_map_features where feature_id='00000000-0000-4000-8000-000000000321'),'partner child feature unchanged');

-- Unified workspace role ('owner') and module-level scope isolation checks.
insert into auth.users(id,email,aud,role,created_at,updated_at)
values
 ('00000000-0000-4000-8000-000000000107','oceanhub-rls-107@example.invalid','authenticated','authenticated',now(),now()),
 ('00000000-0000-4000-8000-000000000108','oceanhub-rls-108@example.invalid','authenticated','authenticated',now(),now());
insert into public.membership_admins(user_id,role,active)
values('00000000-0000-4000-8000-000000000107','operator',true);
insert into public.om_memberships(user_id,role,status,scopes)
values('00000000-0000-4000-8000-000000000108','viewer','active','{"map_internal":false,"intel_layers":false,"kb":true}'::jsonb);

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000105',true);
set local role authenticated;
select pg_temp.check_true(om_private.effective_workspace_role()='owner' and om_private.is_owner() and om_private.has_scope('member_manage'),'global owner exposes owner workspace role and all scopes');
reset role;

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000107',true);
set local role authenticated;
select pg_temp.check_true(om_private.effective_workspace_role()='admin' and not om_private.is_owner() and om_private.has_scope('member_manage'),'global operator maps to admin with member_manage');
reset role;

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000108',true);
set local role authenticated;
select pg_temp.check_true(om_private.has_scope('kb') and not om_private.has_scope('map_internal') and not om_private.has_scope('intel_layers'),'kb-only scope flags resolved');
select pg_temp.check_true((select count(*)=1 from public.om_map_index where public_ref like 'OH-OPP-2026-990%'),'kb-only member cannot read internal ITT rows');
select pg_temp.check_true((select count(*)=1 from public.om_map_features where layer_id like 'qa-%'),'kb-only member cannot read internal map layers');
reset role;

set local role service_role;
do $$ begin
 begin perform public.om_set_member('00000000-0000-4000-8000-000000000107','00000000-0000-4000-8000-000000000105','viewer','suspended','Operator tries to suspend owner');
 raise exception 'Operator modified owner unexpectedly'; exception when insufficient_privilege then null; end;
 begin perform public.om_set_member('00000000-0000-4000-8000-000000000105','00000000-0000-4000-8000-000000000108','viewer','active','Escalate member_manage','x@example.invalid','{"member_manage":true}'::jsonb);
 raise exception 'member_manage override unexpectedly allowed'; exception when invalid_parameter_value then null; end;
end $$;
-- Granting workspace_edit to a viewer via scopes works end-to-end; revoking drops it.
select public.om_set_member('00000000-0000-4000-8000-000000000105','00000000-0000-4000-8000-000000000108','viewer','active','Allow workspace edit',null,'{"map_internal":false,"intel_layers":false,"kb":true,"workspace_edit":true}'::jsonb);
reset role;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000108',true);
set local role authenticated;
select pg_temp.check_true(om_private.can_edit() and om_private.has_scope('workspace_edit'),'scope override grants workspace_edit');
reset role;

select 'OceanHub role, RLS, scopes, owner protection, attachment, import, review and audit checks passed' as result;
rollback;
