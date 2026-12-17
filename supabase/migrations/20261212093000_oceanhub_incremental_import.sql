-- The same database comparison powers preview and commit. A snapshot binds the
-- actor, exact converted payload, review state and existing business records.
-- Keep the existing atomic writer and its editor / partner checks.
create or replace function public.om_import_delta(
  p_actor uuid, p_rows jsonb, p_commit boolean default false, p_snapshot text default null
) returns jsonb language plpgsql security invoker set search_path=public,pg_temp set timezone='UTC' as $$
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
  if not exists (select 1 from public.membership_admins where user_id=p_actor and active and role in ('owner','operator'))
     and not exists (select 1 from public.om_memberships where user_id=p_actor and status='active' and role in ('admin','analyst'))
  then raise exception 'OceanHub editor required' using errcode='42501'; end if;
  if jsonb_typeof(p_rows) is distinct from 'object' then raise exception 'Invalid import payload'; end if;

  -- A short commit-only lock serializes competing inserts, reviews and updates.
  -- Preview never locks rows or writes any table. Readers remain available.
  if p_commit then
    lock table public.om_opportunities, public.om_opportunity_organizations, public.om_market_intel
      in share row exclusive mode;
  end if;

  for x,idx in select value, ordinality-1 from jsonb_array_elements(p_rows->'opportunities') with ordinality loop
    ref := x->>'public_ref';
    incoming := jsonb_populate_record(null::public.om_opportunities,x);
    select * into existing from public.om_opportunities where public_ref=ref;
    fields := '[]'; reason := null; problem_field := 'publicRef';
    if existing.opportunity_id is not null and
       (existing.visibility='partner' or existing.is_sample or existing.opportunity_id<>incoming.opportunity_id)
       or exists (select 1 from public.om_opportunities where opportunity_id=incoming.opportunity_id and public_ref<>ref)
    then
      reason := '编号与已有记录不匹配，请在 ITTer 核对编号绑定。';
    elsif exists (select 1 from public.om_opportunities where dedupe_key=incoming.dedupe_key and public_ref<>ref)
       or (existing.opportunity_id is null and incoming.source_ref is null and exists (
         select 1 from public.om_opportunities where title_norm=incoming.title_norm
           and country_code=incoming.country_code and client_org_id is not distinct from incoming.client_org_id
       ))
    then
      reason := '疑似重复机会，请核对原始招标编号和标段。'; problem_field := 'sourceRef';
    elsif existing.opportunity_id is null then
      kind := 'added';
    else
      -- Filter by actual update columns. Technical metadata and workflow flags
      -- are not business changes. Compare typed database values, including dates.
      select jsonb_object_agg(key,to_jsonb(existing)->key), jsonb_object_agg(key,to_jsonb(incoming)->key)
        into before_row,after_row from jsonb_object_keys(x) k(key)
        where key not in ('dedupe_key','title_norm','owner_team','field_confidence','clear_fields');
      select coalesce(jsonb_agg(jsonb_build_object('org_id',org_id,'role',role,'confidence',confidence,'note',note)
        order by org_id,role::text),'[]') into before_links
        from public.om_opportunity_organizations where opportunity_id=existing.opportunity_id;
      select coalesce(jsonb_agg(jsonb_build_object('org_id',org_id,'role',role,'confidence',confidence,'note',note)
        order by org_id,role::text),'[]') into after_links
        from jsonb_to_recordset(p_rows->'links') l(public_ref text,org_id uuid,role text,confidence numeric(3,2),note text)
        where l.public_ref=ref;
      before_row := before_row || jsonb_build_object('organizations',before_links);
      after_row := after_row || jsonb_build_object('organizations',after_links);
      versions := versions || jsonb_build_array(jsonb_build_array(ref,existing.updated_at,existing.review_status,
        existing.visibility,before_row));
      select coalesce(jsonb_agg(jsonb_build_object('field',key,'before',before_row->key,'after',value) order by key),'[]')
        into fields from jsonb_each(after_row) where value is distinct from before_row->key;
      -- Never silently erase known values when a sparse upstream file arrives.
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
      kind := case when fields='[]' then 'unchanged' else 'changed' end;
    end if;
    if reason is not null then
      kind := 'conflict';
      errors := errors || jsonb_build_array(jsonb_build_object('table','opportunities','index',idx,
        'ref',ref,'field',problem_field,'message',reason));
    end if;
    totals := jsonb_set(totals,array[kind],to_jsonb((totals->>kind)::int+1));
    changes := changes || jsonb_build_array(jsonb_build_object('index',idx,'ref',ref,'kind',kind,'fields',fields));
    if kind in ('added','changed') then to_write := to_write || jsonb_build_array(x-'clear_fields'); end if;
  end loop;
  select coalesce(jsonb_agg(l.value),'[]') into write_links from jsonb_array_elements(p_rows->'links') l
    join jsonb_array_elements(to_write) o on l.value->>'public_ref'=o.value->>'public_ref';

  -- The legacy writer updates only title/body on existing intelligence cards.
  for x in select value from jsonb_array_elements(p_rows->'intel') loop
    select * into intel_record from public.om_market_intel where intel_id=(x->>'intel_id')::uuid;
    if intel_record.visibility='partner' then raise exception 'Unavailable record' using errcode='42501'; end if;
    versions := versions || jsonb_build_array(jsonb_build_array(intel_record.intel_id,intel_record.updated_at));
    if intel_record.intel_id is null or (intel_record.title,intel_record.body_md) is distinct from (x->>'title',x->>'body_md')
    then write_intel := write_intel || jsonb_build_array(x); end if;
  end loop;
  snapshot := encode(sha256(convert_to(jsonb_build_array(p_actor,p_rows,versions,totals)::text,'UTF8')),'hex');
  if p_commit and snapshot is distinct from p_snapshot then
    errors := errors || jsonb_build_array(jsonb_build_object('table','bundle','message','资料或审核状态已变化，请重新检查。'));
  end if;
  result := jsonb_build_object('ok',errors='[]','snapshot',snapshot,'changes',changes,'summary',totals,'errors',errors);
  if p_commit and errors='[]' then
    written := public.om_apply_import(p_actor,p_rows || jsonb_build_object(
      'opportunities',to_write,'links',write_links,'intel',write_intel));
    result := result || jsonb_build_object('counts',written);
  end if;
  return result;
end $$;
revoke all on function public.om_import_delta(uuid,jsonb,boolean,text) from public,anon,authenticated;
grant execute on function public.om_import_delta(uuid,jsonb,boolean,text) to service_role;
