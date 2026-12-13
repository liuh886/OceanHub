-- Run with psql -X -v ON_ERROR_STOP=1 against an isolated migrated database.
-- All data is synthetic, and nothing survives the transaction.
begin;
insert into auth.users(id,email) values ('00000000-0000-4000-8000-000000000711','delta-test@example.invalid');
insert into public.om_memberships(user_id,role,status)
  values ('00000000-0000-4000-8000-000000000711','admin','active');
insert into public.om_countries(country_code,name_en) values('ZZ','Local test');
do $test$
declare
  actor constant uuid := '00000000-0000-4000-8000-000000000711';
  op constant uuid := '00000000-0000-4000-8000-000000000712';
  payload jsonb := '{"links":[],"opportunities":[{
    "public_ref":"OH-OPP-2026-9777","opportunity_id":"00000000-0000-4000-8000-000000000712",
    "title":"Delta example","title_norm":"delta example","record_type":"tender","country_code":"ZZ",
    "summary":"Keep","location_confidence":"country","business_category":"other","size_source":"unknown",
    "lifecycle":"tender","dedupe_key":"qa-delta-9777","deadline_at":"2026-12-19T00:00:00Z"
  }]}';
  preview jsonb; tx jsonb; edited jsonb;
begin
  if has_function_privilege('anon','public.om_import_delta(uuid,jsonb,boolean,text)','execute') or
     has_function_privilege('authenticated','public.om_import_delta(uuid,jsonb,boolean,text)','execute')
    then raise exception 'Direct client access'; end if;
  begin
    perform public.om_import_delta(gen_random_uuid(),payload);
    raise exception 'Non-member preview allowed';
  exception when insufficient_privilege then null; end;
  preview := public.om_import_delta(actor,payload);
  if preview#>>'{summary,added}' is distinct from '1' or exists (select from public.om_opportunities where opportunity_id=op)
    then raise exception 'Unexpected preview %',preview; end if;
  tx := public.om_import_delta(actor,payload,true,preview->>'snapshot');
  if tx->>'ok' is distinct from 'true' then raise exception 'Add failed %',tx; end if;
  preview := public.om_import_delta(actor,payload);
  perform public.om_review_opportunity(actor,op,'reviewed','internal');
  tx := public.om_import_delta(actor,payload,true,preview->>'snapshot');
  if tx->>'ok' is distinct from 'false' then raise exception 'Stale preview accepted'; end if;
  preview := public.om_import_delta(actor,payload);
  tx := public.om_import_delta(actor,payload,true,preview->>'snapshot');
  if tx#>>'{summary,unchanged}' is distinct from '1' or not exists
    (select from public.om_opportunities where opportunity_id=op and review_status='reviewed')
    then raise exception 'Replay reset review %',tx; end if;
  edited := jsonb_set(payload,'{opportunities,0,opportunity_id}',to_jsonb(gen_random_uuid()));
  preview := public.om_import_delta(actor,edited);
  tx := public.om_import_delta(actor,edited,true,preview->>'snapshot');
  if tx#>>'{summary,conflict}' is distinct from '1' or tx->>'ok' is distinct from 'false'
    then raise exception 'Overwrote conflicting identity'; end if;
  edited := jsonb_set(payload,'{opportunities,0,summary}','null');
  preview := public.om_import_delta(actor,edited);
  if preview->>'ok' is distinct from 'false' then raise exception 'Implicit clearing allowed'; end if;
  edited := jsonb_set(edited,'{opportunities,0,clear_fields}','["summary"]');
  edited := jsonb_set(edited,'{opportunities,0,deadline_at}','"2027-01-16T00:00:00Z"');
  preview := public.om_import_delta(actor,edited);
  tx := public.om_import_delta(actor,edited,true,preview->>'snapshot');
  if tx#>>'{summary,changed}' is distinct from '1' or not exists(select from public.om_opportunities
      where opportunity_id=op and summary is null and deadline_at='2027-01-16T00:00:00Z' and review_status='pending_review')
    then raise exception 'Extension / explicit clear failed %',tx; end if;
end $test$;
rollback;
