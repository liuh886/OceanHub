-- Entity / alias / source-batch foundation: schema constraints, idempotent
-- upsert + merge semantics, batch replay, actor authorization, audit events,
-- API-role denial and public whitelist view. Synthetic rows only; all rolls back.
begin;

insert into auth.users(id,email,aud,role,created_at,updated_at)
select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
       'oceanhub-entity-'||n||'@example.invalid','authenticated','authenticated',now(),now()
from generate_series(1101,1108) n;

insert into public.om_memberships(user_id,role,status)
values
  ('00000000-0000-4000-8000-000000001101','viewer','active'),
  ('00000000-0000-4000-8000-000000001102','analyst','active'),
  ('00000000-0000-4000-8000-000000001103','admin','active'),
  ('00000000-0000-4000-8000-000000001104','partner','active');

insert into public.membership_admins(user_id,role,active)
values
  ('00000000-0000-4000-8000-000000001106','viewer',true),
  ('00000000-0000-4000-8000-000000001107','owner',true),
  ('00000000-0000-4000-8000-000000001108','owner',false);

create function pg_temp.check_true(ok boolean,label text) returns void language plpgsql as $$
begin
  if ok is distinct from true then
    raise exception 'Entity source foundation assertion failed: %',label;
  end if;
end $$;
grant execute on function pg_temp.check_true(boolean,text) to public;

-- ============================================================================
-- 1. Schema and enum checks
-- ============================================================================
select pg_temp.check_true((
  select array_agg(enumlabel::text order by enumsortorder)
  from pg_enum e join pg_type t on t.oid=e.enumtypid
  where t.typname='om_entity_type'
) = array['company','vessel','project','country','basin','capability'],
  'om_entity_type enum labels');

select pg_temp.check_true((
  select array_agg(enumlabel::text order by enumsortorder)
  from pg_enum e join pg_type t on t.oid=e.enumtypid
  where t.typname='om_source_batch_status'
) = array['running','succeeded','partial','failed','quarantined'],
  'om_source_batch_status enum labels');

select pg_temp.check_true((
  select array_agg(enumlabel::text order by enumsortorder)
  from pg_enum e join pg_type t on t.oid=e.enumtypid
  where t.typname='om_entity_status'
) = array['active','inactive','merged','deprecated'],
  'om_entity_status enum labels');

select pg_temp.check_true((
  select array_agg(enumlabel::text order by enumsortorder)
  from pg_enum e join pg_type t on t.oid=e.enumtypid
  where t.typname='om_alias_verification_status'
) = array['unverified','pending','verified','rejected'],
  'om_alias_verification_status enum labels');

-- Base-table defaults: statuses and safe defaults are conservative.
select pg_temp.check_true((
  select column_default is not null
  from information_schema.columns
  where table_schema='public' and table_name='om_entities' and column_name='is_public'
) and (
  select column_default = 'false'
  from information_schema.columns
  where table_schema='public' and table_name='om_entities' and column_name='is_public'
), 'entities default is_public=false');

do $$
begin
  begin
    insert into public.om_entities(canonical_id,entity_type,label)
    values('company:qa-prefix-mismatch','vessel','QA mismatch');
    raise exception 'Canonical prefix mismatch unexpectedly accepted';
  exception when check_violation then null; end;
  begin
    insert into public.om_entities(canonical_id,entity_type,label)
    values('country:qa-missing-code','country','QA missing country code');
    raise exception 'Country without country_code unexpectedly accepted';
  exception when check_violation then null; end;
  begin
    insert into public.om_entities(canonical_id,entity_type,label,country_code)
    values('country:qa-lower-code','country','QA lower code','no');
    raise exception 'Lowercase country_code unexpectedly accepted';
  exception when check_violation then null; end;
  begin
    insert into public.om_entities(canonical_id,entity_type,label,metadata)
    values('company:qa-bad-metadata','company','QA bad metadata','[]'::jsonb);
    raise exception 'Non-object metadata unexpectedly accepted';
  exception when check_violation then null; end;
  begin
    insert into public.om_entities(canonical_id,entity_type,label)
    values('company:qa-inactive-public','company','QA inactive public');
    update public.om_entities set status='inactive', is_public=true
      where canonical_id='company:qa-inactive-public';
    raise exception 'Inactive entity with is_public unexpectedly accepted';
  exception when check_violation then null; end;
  begin
    insert into public.om_entities(canonical_id,entity_type,label,country_code)
    values('company:qa-empty-label','company','   ','NO');
    raise exception 'Blank label unexpectedly accepted';
  exception when check_violation then null; end;
end $$;

-- Alias table constraints.
do $$
begin
  begin
    insert into public.om_entity_aliases(entity_type,scheme,value,normalized_value)
    values('vessel','imo','  ',' ');
    raise exception 'Blank alias value unexpectedly accepted';
  exception when check_violation then null; end;
  begin
    insert into public.om_entity_aliases(entity_type,scheme,value,normalized_value)
    values('vessel','imo','9876543','9876543');
    insert into public.om_entity_aliases(entity_type,scheme,value,normalized_value,source_key)
    values('vessel','imo','9876543','9876543','qa-other');
    raise exception 'Duplicate alias identity unexpectedly accepted';
  exception when unique_violation then null; end;
  begin
    insert into public.om_entity_aliases(entity_type,scheme,value,normalized_value)
    values('vessel','imo','QA-upper','QA-UPPER');
    raise exception 'Un-normalized alias value unexpectedly accepted';
  exception when check_violation then null; end;
  begin
    insert into public.om_entity_aliases(entity_type,scheme,value,normalized_value,confidence)
    values('vessel','mmsi','123456789','123456789',1.500);
    raise exception 'Out-of-range alias confidence unexpectedly accepted';
  exception when check_violation then null; end;
  begin
    insert into public.om_entity_aliases(entity_type,scheme,value,normalized_value,
      first_observed_at,last_observed_at)
    values('vessel','callsign','QDQA','qdqa',now(),now()-interval '1 day');
    raise exception 'last_observed_at before first_observed_at unexpectedly accepted';
  exception when check_violation then null; end;
end $$;

-- Source batch table constraints.
do $$
begin
  begin
    insert into public.om_source_batches(idempotency_key,source_key,status)
    values('qa-constraint-missing-ref','qa-src','running');
    raise exception 'Missing source ref unexpectedly accepted';
  exception when check_violation then null; end;
  begin
    insert into public.om_source_batches(idempotency_key,source_key,source_version,
      observed_count,ingested_count,accepted_count,rejected_count,duplicate_count,
      quarantined_count,status,finished_at)
    values('qa-constraint-counts','qa-src','v1',10,8,6,1,2,0,'succeeded',now());
    raise exception 'Inconsistent counts unexpectedly accepted';
  exception when check_violation then null; end;
  begin
    insert into public.om_source_batches(idempotency_key,source_key,source_version,
      observed_count,ingested_count,accepted_count,status,finished_at)
    values('qa-constraint-ingested','qa-src','v1',2,3,2,'succeeded',now());
    raise exception 'ingested != accepted+duplicate unexpectedly accepted';
  exception when check_violation then null; end;
  begin
    insert into public.om_source_batches(idempotency_key,source_key,source_version,status)
    values('qa-constraint-finished','qa-src','v1','succeeded');
    raise exception 'Finished status without finished_at unexpectedly accepted';
  exception when check_violation then null; end;
  begin
    insert into public.om_source_batches(idempotency_key,source_key,source_version,status,finished_at)
    values('qa-constraint-running','qa-src','v1','running',now());
    raise exception 'Running batch with finished_at unexpectedly accepted';
  exception when check_violation then null; end;
  begin
    insert into public.om_source_batches(idempotency_key,source_key,source_version,
      started_at,finished_at,status)
    values('qa-constraint-window','qa-src','v1',now(),now()-interval '1 hour','failed');
    raise exception 'finished_at before started_at unexpectedly accepted';
  exception when check_violation then null; end;
  begin
    insert into public.om_source_batches(idempotency_key,source_key,source_version,status)
    values('qa-constraint-dupe','qa-src','v1','running');
    insert into public.om_source_batches(idempotency_key,source_key,source_version,status)
    values('qa-constraint-dupe','qa-src','v2','running');
    raise exception 'Duplicate idempotency_key unexpectedly accepted';
  exception when unique_violation then null; end;
end $$;

-- ============================================================================
-- 2. Authorized entity upserts (analyst/admin conventions) and type coverage
-- ============================================================================
set local role service_role;

select public.om_upsert_entity('00000000-0000-4000-8000-000000001102', jsonb_build_object(
  'canonical_id','company:qa-alpha','entity_type','company',
  'label','QA Alpha Offshore AS','label_zh','QA 阿尔法海洋',
  'country_code','NO','metadata',jsonb_build_object('internal_note','qa-secret-metadata')));
select public.om_upsert_entity('00000000-0000-4000-8000-000000001102', jsonb_build_object(
  'canonical_id','company:qa-beta','entity_type','company',
  'label','QA Beta Marine','country_code','GB'));
select public.om_upsert_entity('00000000-0000-4000-8000-000000001102', jsonb_build_object(
  'canonical_id','vessel:qa-vessel-1','entity_type','vessel',
  'label','QA Vessel One','country_code','NO',
  'metadata',jsonb_build_object('flag','qa-flag')));
select public.om_upsert_entity('00000000-0000-4000-8000-000000001102', jsonb_build_object(
  'canonical_id','vessel:qa-vessel-2','entity_type','vessel',
  'label','QA Vessel Two','country_code','NO'));
select public.om_upsert_entity('00000000-0000-4000-8000-000000001102', jsonb_build_object(
  'canonical_id','country:NO','entity_type','country',
  'label','Norway','label_en','Norway','country_code','NO'));
select public.om_upsert_entity('00000000-0000-4000-8000-000000001102', jsonb_build_object(
  'canonical_id','basin:qa-north-sea','entity_type','basin',
  'label','QA North Sea'));
select public.om_upsert_entity('00000000-0000-4000-8000-000000001102', jsonb_build_object(
  'canonical_id','capability:qa-shallow-survey','entity_type','capability',
  'label','QA Shallow Survey'));
select public.om_upsert_entity('00000000-0000-4000-8000-000000001102', jsonb_build_object(
  'canonical_id','project:itter:PUB-QA-001','entity_type','project',
  'label','QA Public Tender','country_code','NO'));

-- Global active owner (membership_admins) is also an admin editor.
select public.om_upsert_entity('00000000-0000-4000-8000-000000001107', jsonb_build_object(
  'canonical_id','basin:qa-global-admin','entity_type','basin',
  'label','QA Global Admin Basin'));

do $$
declare
  v_id uuid;
begin
  select entity_id into v_id from public.om_entities where canonical_id='company:qa-alpha';
  if v_id is null then raise exception 'Entity upsert did not create row'; end if;
  if (select is_public from public.om_entities where canonical_id='company:qa-alpha') then
    raise exception 'New entity unexpectedly public';
  end if;
  if (select count(*) from public.om_entities) <> 9 then
    raise exception 'Unexpected entity count after upserts: %',
      (select count(*) from public.om_entities);
  end if;
  -- Re-upsert by canonical_id is idempotent: same UUID, updated label, still one row.
  perform public.om_upsert_entity('00000000-0000-4000-8000-000000001102', jsonb_build_object(
    'canonical_id','company:qa-alpha','entity_type','company',
    'label','QA Alpha Offshore Renamed','label_zh','QA 阿尔法海洋',
    'country_code','NO','metadata',jsonb_build_object('internal_note','qa-secret-metadata-v2')));
  if (select entity_id from public.om_entities where canonical_id='company:qa-alpha') is distinct from v_id then
    raise exception 'Entity canonical_id re-upsert changed entity_id';
  end if;
  if (select count(*) from public.om_entities where canonical_id='company:qa-alpha') <> 1 then
    raise exception 'Entity canonical_id re-upsert duplicated row';
  end if;
  if (select label from public.om_entities where canonical_id='company:qa-alpha')
     <> 'QA Alpha Offshore Renamed' then
    raise exception 'Entity re-upsert did not update label';
  end if;
end $$;

-- ============================================================================
-- 3. Alias uniqueness, normalization, optional link and editorial merge
-- ============================================================================
do $$
declare
  a1 jsonb;
  a2 jsonb;
  a3 jsonb;
  v_alias_id uuid;
  v_vessel1 uuid;
  v_vessel2 uuid;
  v_conflict boolean := false;
begin
  select entity_id into v_vessel1 from public.om_entities where canonical_id='vessel:qa-vessel-1';
  select entity_id into v_vessel2 from public.om_entities where canonical_id='vessel:qa-vessel-2';

  -- Unlinked alias is allowed (entity_id nullable).
  a1 := public.om_upsert_entity_alias('00000000-0000-4000-8000-000000001102', jsonb_build_object(
    'entity_type','vessel','scheme','imo','value',' 9876543 ',
    'source_key','ais','confidence',0.900,'verification_status','pending'));
  v_alias_id := (a1->>'aliasId')::uuid;
  if (a1->>'entityId') is not null then raise exception 'Unlinked alias unexpectedly linked'; end if;
  if (a1->>'normalizedValue') <> '9876543' then
    raise exception 'Alias normalization wrong: %', a1->>'normalizedValue';
  end if;

  -- Same scheme/type/normalized value merges (casing/whitespace variants), no duplicate.
  a2 := public.om_upsert_entity_alias('00000000-0000-4000-8000-000000001102', jsonb_build_object(
    'entity_type','vessel','scheme','imo','value','9876543',
    'source_key','ais-2','confidence',0.950,'verification_status','pending'));
  if (a2->>'aliasId')::uuid is distinct from v_alias_id then
    raise exception 'Alias re-registration created a new alias row';
  end if;
  if (select count(*) from public.om_entity_aliases
      where entity_type='vessel' and scheme='imo' and normalized_value='9876543') <> 1 then
    raise exception 'Alias uniqueness violated after merge';
  end if;

  -- Link the alias to vessel 1.
  perform public.om_upsert_entity_alias('00000000-0000-4000-8000-000000001102', jsonb_build_object(
    'entity_type','vessel','scheme','imo','value','9876543',
    'entity_id',v_vessel1,'source_key','ais','confidence',0.950,
    'verification_status','pending'));
  if (select entity_id from public.om_entity_aliases where alias_id=v_alias_id) is distinct from v_vessel1 then
    raise exception 'Alias link to vessel 1 failed';
  end if;

  -- Editorial merge: re-registering the same identifier onto vessel 2 reassigns
  -- the single alias row and preserves verified status on weaker re-observation.
  perform public.om_upsert_entity_alias('00000000-0000-4000-8000-000000001102', jsonb_build_object(
    'entity_type','vessel','scheme','imo','value','9876543',
    'entity_id',v_vessel2,'source_key','ais','confidence',0.990,
    'verification_status','verified'));
  perform public.om_upsert_entity_alias('00000000-0000-4000-8000-000000001102', jsonb_build_object(
    'entity_type','vessel','scheme','imo','value','9876543',
    'source_key','ais-late','confidence',0.600,
    'verification_status','unverified'));
  if (select entity_id from public.om_entity_aliases where alias_id=v_alias_id) is distinct from v_vessel2 then
    raise exception 'Alias merge did not reassign entity_id';
  end if;
  if (select count(*) from public.om_entity_aliases
      where entity_type='vessel' and scheme='imo' and normalized_value='9876543') <> 1 then
    raise exception 'Alias merge duplicated row';
  end if;
  if (select verification_status from public.om_entity_aliases where alias_id=v_alias_id) <> 'verified' then
    raise exception 'Alias merge downgraded verified status';
  end if;

  -- Name alias: whitespace + case collapse; same identifier in another scheme is distinct.
  a3 := public.om_upsert_entity_alias('00000000-0000-4000-8000-000000001102', jsonb_build_object(
    'entity_type','vessel','scheme','name','value','QA Vessel One',
    'entity_id',v_vessel1));
  if (a3->>'normalizedValue') <> 'qa vessel one' then
    raise exception 'Name alias normalization wrong: %', a3->>'normalizedValue';
  end if;
  a3 := public.om_upsert_entity_alias('00000000-0000-4000-8000-000000001102', jsonb_build_object(
    'entity_type','vessel','scheme','name','value',' qa   vessel one ',
    'entity_id',v_vessel1));
  if (select count(*) from public.om_entity_aliases where scheme='name' and normalized_value='qa vessel one') <> 1 then
    raise exception 'Name alias variants did not merge';
  end if;
  perform public.om_upsert_entity_alias('00000000-0000-4000-8000-000000001102', jsonb_build_object(
    'entity_type','company','scheme','name','value','QA Vessel One'));
  if (select count(*) from public.om_entity_aliases where scheme='name' and normalized_value='qa vessel one') <> 2 then
    raise exception 'Same normalized value across entity types should be distinct';
  end if;

  -- Optional relation validation: wrong entity type and missing entity rejected.
  begin
    perform public.om_upsert_entity_alias('00000000-0000-4000-8000-000000001102', jsonb_build_object(
      'entity_type','company','scheme','domain','value','qa.example.invalid',
      'entity_id',v_vessel1));
    raise exception 'Mismatched alias entity_type unexpectedly accepted';
  exception when invalid_parameter_value then v_conflict := true; end;
  if not v_conflict then raise exception 'Alias mismatch not rejected'; end if;
  v_conflict := false;
  begin
    perform public.om_upsert_entity_alias('00000000-0000-4000-8000-000000001102', jsonb_build_object(
      'entity_type','company','scheme','domain','value','qa.example.invalid',
      'entity_id','00000000-0000-4000-8000-00000000dead'));
    raise exception 'Missing alias entity unexpectedly accepted';
  exception when foreign_key_violation then v_conflict := true; end;
  if not v_conflict then raise exception 'Alias missing entity not rejected'; end if;

  -- Other alias schemes documented in the contract.
  perform public.om_upsert_entity_alias('00000000-0000-4000-8000-000000001102', jsonb_build_object(
    'entity_type','company','scheme','domain','value','https://www.qabeta.example.invalid',
    'entity_id',(select entity_id from public.om_entities where canonical_id='company:qa-beta')));
  perform public.om_upsert_entity_alias('00000000-0000-4000-8000-000000001102', jsonb_build_object(
    'entity_type','project','scheme','itter_public_ref','value','PUB-QA-001',
    'entity_id',(select entity_id from public.om_entities where canonical_id='project:itter:PUB-QA-001')));
  perform public.om_upsert_entity_alias('00000000-0000-4000-8000-000000001102', jsonb_build_object(
    'entity_type','capability','scheme','capability_id','value','qa-shallow-survey',
    'entity_id',(select entity_id from public.om_entities where canonical_id='capability:qa-shallow-survey')));
  perform public.om_upsert_entity_alias('00000000-0000-4000-8000-000000001102', jsonb_build_object(
    'entity_type','vessel','scheme','mmsi','value','999000111'));
  perform public.om_upsert_entity_alias('00000000-0000-4000-8000-000000001102', jsonb_build_object(
    'entity_type','vessel','scheme','callsign','value','QDCALL'));
end $$;

-- ============================================================================
-- 4. Source batch recording: counts, last_success_at, idempotent replay
-- ============================================================================
do $$
declare
  first_json jsonb;
  replay_json jsonb;
  first_id uuid;
  replay_finished timestamptz;
  v_success timestamptz;
begin
  v_success := now() - interval '50 minutes';
  first_json := public.om_record_source_batch(
    '00000000-0000-4000-8000-000000001102', jsonb_build_object(
      'idempotency_key','qa-src:batch-1:hash-a',
      'source_key','qa-src','batch_ref','batch-1',
      'source_version','v1','source_hash','hash-a',
      'started_at', now() - interval '1 hour',
      'finished_at', v_success,
      'observed_count',10,'ingested_count',8,
      'accepted_count',6,'rejected_count',1,'duplicate_count',2,'quarantined_count',1,
      'status','succeeded'));
  first_id := (first_json->>'batchId')::uuid;
  if coalesce((first_json->>'replayed')::boolean,true) then
    raise exception 'First batch record reported replayed=true';
  end if;
  if (first_json->>'status') <> 'succeeded' or (first_json->>'lastSuccessAt') is null then
    raise exception 'Succeeded batch missing status/lastSuccessAt';
  end if;
  if (select count(*) from public.om_source_batches where idempotency_key='qa-src:batch-1:hash-a') <> 1 then
    raise exception 'Batch record did not insert exactly one row';
  end if;

  -- Replay with the same idempotency key (even with different payload) returns
  -- the original row, writes no duplicate and emits no duplicate audit event.
  replay_json := public.om_record_source_batch(
    '00000000-0000-4000-8000-000000001102', jsonb_build_object(
      'idempotency_key','qa-src:batch-1:hash-a',
      'source_key','qa-src','batch_ref','batch-1-replay',
      'source_hash','hash-b',
      'observed_count',4,'ingested_count',4,
      'accepted_count',4,'rejected_count',0,'duplicate_count',0,'quarantined_count',0,
      'status','failed','error_summary','QA replay payload must be ignored'));
  if (replay_json->>'batchId')::uuid is distinct from first_id then
    raise exception 'Batch replay changed batchId';
  end if;
  if not coalesce((replay_json->>'replayed')::boolean,false) then
    raise exception 'Batch replay did not report replayed=true';
  end if;
  if (replay_json->>'status') <> 'succeeded' or (replay_json->>'observedCount')::int <> 10 then
    raise exception 'Batch replay mutated stored batch';
  end if;
  if (select count(*) from public.om_source_batches where idempotency_key='qa-src:batch-1:hash-a') <> 1 then
    raise exception 'Batch replay duplicated row';
  end if;
  if (select count(*) from public.om_admin_events
      where action='record_source_batch' and target_id=first_id::text) <> 1 then
    raise exception 'Batch replay emitted duplicate audit event';
  end if;

  -- Reusing an idempotency key for a different source is rejected.
  begin
    perform public.om_record_source_batch('00000000-0000-4000-8000-000000001102',
      jsonb_build_object(
        'idempotency_key','qa-src:batch-1:hash-a','source_key','qa-other',
        'source_version','v1','status','running'));
    raise exception 'Cross-source idempotency key reuse unexpectedly accepted';
  exception when unique_violation then null; end;

  -- Failed run: counts recorded, error summary kept, last_success_at stays null
  -- and the earlier successful batch's last_success_at is untouched.
  perform public.om_record_source_batch(
    '00000000-0000-4000-8000-000000001102', jsonb_build_object(
      'idempotency_key','qa-src:batch-2:hash-c',
      'source_key','qa-src','source_version','v2',
      'observed_count',5,'ingested_count',0,
      'accepted_count',0,'rejected_count',4,'duplicate_count',0,'quarantined_count',1,
      'status','failed','error_summary','QA malformed rows'));
  if (select count(*) from public.om_source_batches where source_key='qa-src') <> 2 then
    raise exception 'Failed batch should be kept alongside successful batch';
  end if;
  if (select last_success_at from public.om_source_batches where idempotency_key='qa-src:batch-2:hash-c') is not null then
    raise exception 'Failed batch should not set last_success_at';
  end if;
  replay_finished := (select last_success_at from public.om_source_batches where batch_id=first_id);
  if replay_finished is null then
    raise exception 'Earlier successful last_success_at lost after failed batch';
  end if;

  -- Default status is running with null finished_at; partial/quarantined reset last_success_at on their own row.
  perform public.om_record_source_batch(
    '00000000-0000-4000-8000-000000001102', jsonb_build_object(
      'idempotency_key','qa-src:batch-3:running',
      'source_key','qa-src','source_version','v3'));
  if (select status='running' and finished_at is null and last_success_at is null
      from public.om_source_batches where idempotency_key='qa-src:batch-3:running') is not true then
    raise exception 'Running batch defaults wrong';
  end if;
  perform public.om_record_source_batch(
    '00000000-0000-4000-8000-000000001102', jsonb_build_object(
      'idempotency_key','qa-src:batch-4:quarantine',
      'source_key','qa-src','source_hash','hash-d',
      'observed_count',2,'ingested_count',0,
      'accepted_count',0,'rejected_count',0,'duplicate_count',0,'quarantined_count',2,
      'status','quarantined'));
  if (select status='quarantined' and finished_at is not null and last_success_at is null
      from public.om_source_batches where idempotency_key='qa-src:batch-4:quarantine') is not true then
    raise exception 'Quarantined batch fields wrong';
  end if;

  -- Counts consistency, missing source ref, invalid status and time window are rejected.
  begin
    perform public.om_record_source_batch('00000000-0000-4000-8000-000000001102',
      jsonb_build_object(
        'idempotency_key','qa-src:batch-bad-counts','source_key','qa-src',
        'source_version','v1','observed_count',5,'ingested_count',4,
        'accepted_count',4,'rejected_count',0,'duplicate_count',0,'quarantined_count',0,
        'status','succeeded'));
    raise exception 'Inconsistent counts accepted by RPC';
  exception when check_violation then null; end;
  if exists(select 1 from public.om_source_batches where idempotency_key='qa-src:batch-bad-counts') then
    raise exception 'Rejected batch was persisted';
  end if;
  begin
    perform public.om_record_source_batch('00000000-0000-4000-8000-000000001102',
      jsonb_build_object('idempotency_key','qa-src:no-ref','source_key','qa-src',
        'status','succeeded'));
    raise exception 'Batch without source ref accepted by RPC';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.om_record_source_batch('00000000-0000-4000-8000-000000001102',
      jsonb_build_object('idempotency_key','qa-src:bad-status','source_key','qa-src',
        'source_version','v1','status','unknown'));
    raise exception 'Invalid batch status accepted by RPC';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.om_record_source_batch('00000000-0000-4000-8000-000000001102',
      jsonb_build_object('idempotency_key','qa-src:bad-window','source_key','qa-src',
        'source_version','v1','status','failed',
        'started_at',now(),'finished_at',now()-interval '1 hour'));
    raise exception 'finished_at before started_at accepted by RPC';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.om_record_source_batch('00000000-0000-4000-8000-000000001102',
      jsonb_build_object('idempotency_key','qa-src:negative','source_key','qa-src',
        'source_version','v1','observed_count',-1,'status','running'));
    raise exception 'Negative counts accepted by RPC';
  exception when invalid_parameter_value then null; end;
end $$;

-- ============================================================================
-- 5. Actor authorization: partner/external and non-editors rejected
-- ============================================================================
do $$
declare
  v_entities_before integer;
  v_aliases_before integer;
  v_batches_before integer;
  v_audit_before integer;
  v_denied uuid;
begin
  select count(*) into v_entities_before from public.om_entities;
  select count(*) into v_aliases_before from public.om_entity_aliases;
  select count(*) into v_batches_before from public.om_source_batches;
  select count(*) into v_audit_before from public.om_admin_events;

  -- Viewer, partner, ordinary account, global viewer, inactive owner, and
  -- admin role attempted on entity upsert: all denied.
  foreach v_denied in array array[
    '00000000-0000-4000-8000-000000001101'::uuid,
    '00000000-0000-4000-8000-000000001104'::uuid,
    '00000000-0000-4000-8000-000000001105'::uuid,
    '00000000-0000-4000-8000-000000001106'::uuid,
    '00000000-0000-4000-8000-000000001108'::uuid,
    '00000000-0000-4000-8000-000000000000'::uuid
  ] loop
    begin
      perform public.om_upsert_entity(v_denied, jsonb_build_object(
        'canonical_id','company:qa-forbidden','entity_type','company','label','QA Forbidden'));
      raise exception 'Unauthorized entity upsert unexpectedly allowed for %', v_denied
        using errcode='P0001';
    exception when insufficient_privilege then null; end;
    begin
      perform public.om_upsert_entity_alias(v_denied, jsonb_build_object(
        'entity_type','company','scheme','name','value','QA Forbidden Alias'));
      raise exception 'Unauthorized alias upsert unexpectedly allowed for %', v_denied
        using errcode='P0001';
    exception when insufficient_privilege then null; end;
    begin
      perform public.om_record_source_batch(v_denied, jsonb_build_object(
        'idempotency_key','qa-forbidden-batch','source_key','qa-src',
        'source_version','v1','status','running'));
      raise exception 'Unauthorized batch record unexpectedly allowed for %', v_denied
        using errcode='P0001';
    exception when insufficient_privilege then null; end;
  end loop;

  -- Analyst cannot approve public exposure (admin-only).
  begin
    perform public.om_set_entity_public('00000000-0000-4000-8000-000000001102',
      (select entity_id from public.om_entities where canonical_id='company:qa-alpha'), true);
    raise exception 'Analyst public approval unexpectedly allowed';
  exception when insufficient_privilege then null; end;

  if (select count(*) from public.om_entities) <> v_entities_before then
    raise exception 'Denied actor changed entity rows';
  end if;
  if (select count(*) from public.om_entity_aliases) <> v_aliases_before then
    raise exception 'Denied actor changed alias rows';
  end if;
  if (select count(*) from public.om_source_batches) <> v_batches_before then
    raise exception 'Denied actor changed source batch rows';
  end if;
  if (select count(*) from public.om_admin_events) <> v_audit_before then
    raise exception 'Denied actor wrote audit events';
  end if;
end $$;

-- ============================================================================
-- 6. Public approval and whitelist view
-- ============================================================================
do $$
declare
  v_alpha uuid;
begin
  select entity_id into v_alpha from public.om_entities where canonical_id='company:qa-alpha';
  perform public.om_set_entity_public('00000000-0000-4000-8000-000000001103', v_alpha, true);
  if (select is_public from public.om_entities where entity_id=v_alpha) is not true then
    raise exception 'Admin public approval did not set is_public';
  end if;

  -- Analyst upsert of an already-public active entity preserves approval and changes label.
  perform public.om_upsert_entity('00000000-0000-4000-8000-000000001102', jsonb_build_object(
    'canonical_id','company:qa-alpha','entity_type','company',
    'label','QA Alpha Offshore Public','country_code','NO',
    'metadata',jsonb_build_object('internal_note','qa-secret-metadata-public')));
  if (select is_public from public.om_entities where entity_id=v_alpha) is not true then
    raise exception 'Active re-upsert cleared public approval';
  end if;

  -- Mark country:NO public as the second readable entity, then deactivate it:
  -- status change forces is_public=false and it disappears from the public view.
  perform public.om_set_entity_public('00000000-0000-4000-8000-000000001103',
    (select entity_id from public.om_entities where canonical_id='country:NO'), true);
  if (select count(*) from public.om_public_entities) <> 2 then
    raise exception 'Expected two public entities before deactivation';
  end if;
  perform public.om_upsert_entity('00000000-0000-4000-8000-000000001102', jsonb_build_object(
    'canonical_id','country:NO','entity_type','country',
    'label','Norway (inactive)','country_code','NO','status','inactive'));
  if (select is_public from public.om_entities where canonical_id='country:NO') then
    raise exception 'Inactive entity kept is_public=true';
  end if;
  if (select count(*) from public.om_public_entities) <> 1 then
    raise exception 'Inactive entity still exposed in public view';
  end if;
  begin
    perform public.om_set_entity_public('00000000-0000-4000-8000-000000001103',
      (select entity_id from public.om_entities where canonical_id='country:NO'), true);
    raise exception 'Public approval of inactive entity unexpectedly allowed';
  exception when check_violation then null; end;
  -- Reactivating does not implicitly restore public approval.
  perform public.om_upsert_entity('00000000-0000-4000-8000-000000001102', jsonb_build_object(
    'canonical_id','country:NO','entity_type','country',
    'label','Norway','country_code','NO','status','active'));
  if (select is_public from public.om_entities where canonical_id='country:NO') then
    raise exception 'Reactivation implicitly restored public approval';
  end if;
end $$;

-- View shape: exact safe columns only, excluding metadata and approval flag.
select pg_temp.check_true((
  select array_agg(column_name::text order by ordinal_position)
  from information_schema.columns
  where table_schema='public' and table_name='om_public_entities'
) = array['entity_id','canonical_id','entity_type','label','label_zh','label_en',
  'country_code','status','created_at','updated_at'],
  'om_public_entities exposes only whitelist columns');

select pg_temp.check_true(not exists(
  select 1 from information_schema.columns
  where table_schema='public' and table_name='om_public_entities'
    and column_name in ('metadata','is_public','updated_at_internal')),
  'public entity view has no private metadata columns');

-- ============================================================================
-- 7. anon / authenticated cannot read internal tables or write anything
-- ============================================================================
set local role anon;
select pg_temp.check_true((select count(*)=1 from public.om_public_entities),
  'anonymous sees only approved active public entity');
select pg_temp.check_true((select canonical_id='company:qa-alpha'
  and entity_type='company' and label='QA Alpha Offshore Public'
  and country_code='NO' and status='active'
  from public.om_public_entities),
  'anonymous sees safe whitelist values of approved entity');
select pg_temp.check_true((select count(*)=0 from public.om_public_entities
  where canonical_id in ('company:qa-beta','vessel:qa-vessel-1','country:NO',
    'project:itter:PUB-QA-001','basin:qa-north-sea')),
  'anonymous cannot see unapproved or inactive entities');
-- Direct base-table read is limited to safe columns of approved public rows.
select pg_temp.check_true((select count(*)=1 from public.om_entities),
  'anonymous base table RLS limits rows to approved public entities');
select pg_temp.check_true(not has_column_privilege('anon','public.om_entities','metadata','select'),
  'anonymous cannot select entity metadata');
select pg_temp.check_true(has_column_privilege('anon','public.om_entities','is_public','select')
  and (select bool_and(is_public) from public.om_entities),
  'anonymous base-table approval flag only visible on already-public rows');
select pg_temp.check_true(has_column_privilege('anon','public.om_entities','label','select'),
  'anonymous can select safe label column');
select pg_temp.check_true(not has_table_privilege('anon','public.om_entity_aliases','select')
  and not has_table_privilege('anon','public.om_entity_aliases','insert')
  and not has_table_privilege('anon','public.om_entity_aliases','update')
  and not has_table_privilege('anon','public.om_entity_aliases','delete'),
  'anonymous has no alias table privileges');
select pg_temp.check_true(not has_table_privilege('anon','public.om_source_batches','select')
  and not has_table_privilege('anon','public.om_source_batches','insert')
  and not has_table_privilege('anon','public.om_source_batches','update')
  and not has_table_privilege('anon','public.om_source_batches','delete'),
  'anonymous has no source batch table privileges');
select pg_temp.check_true(not has_table_privilege('anon','public.om_entities','insert')
  and not has_table_privilege('anon','public.om_entities','update')
  and not has_table_privilege('anon','public.om_entities','delete'),
  'anonymous has no entity base write grants');
select pg_temp.check_true(not has_table_privilege('anon','public.om_public_entities','insert')
  and not has_table_privilege('anon','public.om_public_entities','update')
  and not has_table_privilege('anon','public.om_public_entities','delete'),
  'anonymous has no public view write grants');
select pg_temp.check_true(
  not has_function_privilege('anon','public.om_upsert_entity(uuid,jsonb)','execute')
  and not has_function_privilege('anon','public.om_upsert_entity_alias(uuid,jsonb)','execute')
  and not has_function_privilege('anon','public.om_record_source_batch(uuid,jsonb)','execute')
  and not has_function_privilege('anon','public.om_set_entity_public(uuid,uuid,boolean)','execute')
  and not has_function_privilege('anon','public.om_entity_actor_role(uuid)','execute'),
  'anonymous cannot execute workflow functions');

do $$
begin
  begin
    perform 1 from public.om_entity_aliases;
    raise exception 'Anonymous alias select unexpectedly allowed';
  exception when insufficient_privilege then null; end;
  begin
    perform 1 from public.om_source_batches;
    raise exception 'Anonymous batch select unexpectedly allowed';
  exception when insufficient_privilege then null; end;
  begin
    perform metadata from public.om_entities;
    raise exception 'Anonymous metadata select unexpectedly allowed';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.om_entities(canonical_id,entity_type,label)
    values('company:qa-anon','company','QA anon');
    raise exception 'Anonymous entity insert unexpectedly allowed';
  exception when insufficient_privilege then null; end;
  begin
    update public.om_entities set label='hacked'
      where canonical_id='company:qa-alpha';
    raise exception 'Anonymous entity update unexpectedly allowed';
  exception when insufficient_privilege then null; end;
  begin
    delete from public.om_entities where canonical_id='company:qa-alpha';
    raise exception 'Anonymous entity delete unexpectedly allowed';
  exception when insufficient_privilege then null; end;
  begin
    update public.om_public_entities set label='hacked'
      where canonical_id='company:qa-alpha';
    raise exception 'Anonymous public view update unexpectedly allowed';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.om_public_entities(entity_id,canonical_id,entity_type,label)
    values(gen_random_uuid(),'company:qa-anon','company','QA anon');
    raise exception 'Anonymous public view insert unexpectedly allowed';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- Authenticated account (ordinary and even an active member/admin) gets only
-- the same public subset; no internal table or metadata access.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000001105',true);
set local role authenticated;
select pg_temp.check_true((select count(*)=1 from public.om_public_entities),
  'ordinary authenticated account sees only public entities');
select pg_temp.check_true(not has_column_privilege('authenticated','public.om_entities','metadata','select'),
  'authenticated cannot select entity metadata');
select pg_temp.check_true(not has_table_privilege('authenticated','public.om_entity_aliases','select')
  and not has_table_privilege('authenticated','public.om_source_batches','select'),
  'authenticated has no internal alias/batch read grants');
select pg_temp.check_true(not has_table_privilege('authenticated','public.om_entities','insert')
  and not has_table_privilege('authenticated','public.om_entities','update')
  and not has_table_privilege('authenticated','public.om_entities','delete'),
  'authenticated has no entity write grants');
select pg_temp.check_true(
  not has_function_privilege('authenticated','public.om_upsert_entity(uuid,jsonb)','execute')
  and not has_function_privilege('authenticated','public.om_record_source_batch(uuid,jsonb)','execute')
  and not has_function_privilege('authenticated','public.om_set_entity_public(uuid,uuid,boolean)','execute'),
  'authenticated cannot execute workflow functions');
do $$
begin
  begin
    perform 1 from public.om_entity_aliases;
    raise exception 'Authenticated alias select unexpectedly allowed';
  exception when insufficient_privilege then null; end;
  begin
    perform 1 from public.om_source_batches;
    raise exception 'Authenticated batch select unexpectedly allowed';
  exception when insufficient_privilege then null; end;
  begin
    perform metadata from public.om_entities;
    raise exception 'Authenticated metadata select unexpectedly allowed';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.om_entities(canonical_id,entity_type,label)
    values('company:qa-auth','company','QA auth');
    raise exception 'Authenticated entity insert unexpectedly allowed';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000001103',true);
set local role authenticated;
select pg_temp.check_true((select count(*)=1 from public.om_public_entities),
  'authenticated active admin still sees only public entities through API');
do $$
begin
  begin
    perform 1 from public.om_source_batches;
    raise exception 'Authenticated admin batch select unexpectedly allowed';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claim.sub','',true);

-- ============================================================================
-- 8. Audit trail checks
-- ============================================================================
set local role service_role;
select pg_temp.check_true((select count(*)>=8 from public.om_admin_events
  where action='upsert_entity' and actor_user_id='00000000-0000-4000-8000-000000001102'),
  'entity upserts audited for analyst actor');
select pg_temp.check_true((select count(*)>=1 from public.om_admin_events
  where action='upsert_entity' and actor_user_id='00000000-0000-4000-8000-000000001107'),
  'entity upsert audited for global owner actor');
select pg_temp.check_true((select count(*)>=4 from public.om_admin_events
  where action='upsert_entity_alias' and actor_user_id='00000000-0000-4000-8000-000000001102'),
  'alias upserts audited');
select pg_temp.check_true((select count(*)=2 from public.om_admin_events
  where action='set_entity_public' and actor_user_id='00000000-0000-4000-8000-000000001103'),
  'public approval audited only for accepted calls');
select pg_temp.check_true((select count(*)>=3 from public.om_admin_events
  where action='record_source_batch' and actor_user_id='00000000-0000-4000-8000-000000001102'),
  'source batch first writes audited');
select pg_temp.check_true(not exists(
  select 1 from public.om_admin_events
  where actor_user_id in ('00000000-0000-4000-8000-000000001101',
      '00000000-0000-4000-8000-000000001104','00000000-0000-4000-8000-000000001105',
      '00000000-0000-4000-8000-000000001106','00000000-0000-4000-8000-000000001108')
), 'no audit events from denied actors');
select pg_temp.check_true(not exists(
  select 1 from public.om_admin_events
  where action='upsert_entity' and (payload ? 'metadata')
), 'entity audit payload does not copy metadata');
select pg_temp.check_true(exists(
  select 1 from public.om_admin_events
  where action='upsert_entity' and target_id = (
    select entity_id::text from public.om_entities where canonical_id='company:qa-alpha')
    and payload->>'canonical_id'='company:qa-alpha'
), 'entity audit event targets entity with canonical id');

reset role;
select 'OceanHub entity source foundation schema, governance, RLS and audit checks passed' as result;
rollback;
