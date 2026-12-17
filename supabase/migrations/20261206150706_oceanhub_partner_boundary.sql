-- Restrict first-phase service workflows to public/internal records.
-- Existing partner records require their own scoped workflow and are never declassified.

create or replace function public.om_apply_import(p_actor uuid,p_rows jsonb)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare x jsonb; r text; op uuid; counts jsonb; begin
 select case when exists(select 1 from public.membership_admins where user_id=p_actor and active and role in ('owner','operator'))
   then 'admin' else (select role::text from public.om_memberships where user_id=p_actor and status='active') end into r;
 if r is null or r not in ('admin','analyst') then raise exception 'OceanHub editor required' using errcode='42501'; end if;
 if jsonb_typeof(p_rows)<>'object' then raise exception 'Invalid import payload'; end if;
 if exists(select 1 from public.om_opportunities o join jsonb_array_elements(coalesce(p_rows->'opportunities','[]')) i
   on o.public_ref=i->>'public_ref' or o.opportunity_id=(i->>'opportunity_id')::uuid where o.visibility='partner')
 or exists(select 1 from public.om_market_intel t join jsonb_array_elements(coalesce(p_rows->'intel','[]')) i
   on t.intel_id=(i->>'intel_id')::uuid where t.visibility='partner')
 then raise exception 'Partner records are outside this workflow' using errcode='42501'; end if;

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
   if not found then raise exception 'Partner records are outside this workflow' using errcode='42501'; end if;
   delete from public.om_opportunity_organizations where opportunity_id=op;
   insert into public.om_opportunity_events(opportunity_id,event_type,payload,actor)
   values(op,'imported',jsonb_build_object('review_status','pending_review','visibility','internal'),p_actor);
 end loop;
 for x in select value from jsonb_array_elements(coalesce(p_rows->'links','[]')) loop
   select opportunity_id into op from public.om_opportunities where public_ref=x->>'public_ref';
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
   if not found then raise exception 'Partner records are outside this workflow' using errcode='42501'; end if;
 end loop;
 counts=jsonb_build_object('countries',jsonb_array_length(coalesce(p_rows->'countries','[]')),
  'sources',jsonb_array_length(coalesce(p_rows->'sources','[]')),
  'organizations',jsonb_array_length(coalesce(p_rows->'organizations','[]')),
  'opportunities',jsonb_array_length(coalesce(p_rows->'opportunities','[]')),
  'presence',jsonb_array_length(coalesce(p_rows->'presence','[]')),
  'intel',jsonb_array_length(coalesce(p_rows->'intel','[]')));
 insert into public.om_admin_events(actor_user_id,action,payload) values(p_actor,'import_bundle',counts);
 return counts;
end $$;

create or replace function public.om_write_layer(p_actor uuid,p_layer jsonb)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare r text; result public.om_layers; begin
 select case when exists(select 1 from public.membership_admins where user_id=p_actor and active and role in ('owner','operator'))
 then 'admin' else (select role::text from public.om_memberships where user_id=p_actor and status='active') end into r;
 if r is null or r not in ('admin','analyst') then raise exception 'OceanHub editor required' using errcode='42501'; end if;
 if exists(select 1 from public.om_layers where layer_id=p_layer->>'layer_id' and visibility='partner')
 then raise exception 'Partner records are outside this workflow' using errcode='42501'; end if;
 insert into public.om_layers select (jsonb_populate_record(null::public.om_layers,
 p_layer || jsonb_build_object('created_by',p_actor,'review_status','pending_review','visibility','internal','updated_at',now()))).*
 on conflict(layer_id) do update set title_zh=excluded.title_zh,title_en=excluded.title_en,geometry_type=excluded.geometry_type,
 style=excluded.style,default_visible=excluded.default_visible,min_zoom=excluded.min_zoom,max_zoom=excluded.max_zoom,
 review_status='pending_review',visibility='internal',updated_at=now()
 where public.om_layers.visibility in ('public','internal') returning * into result;
 if not found then raise exception 'Partner records are outside this workflow' using errcode='42501'; end if;
 insert into public.om_admin_events(actor_user_id,action,target_id,payload)
 values(p_actor,'upsert_layer',result.layer_id,jsonb_build_object('review_status','pending_review'));
 return to_jsonb(result);
end $$;

create or replace function public.om_write_features(p_actor uuid,p_layer text,p_features jsonb)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare r text; x jsonb; n integer=0; begin
 select case when exists(select 1 from public.membership_admins where user_id=p_actor and active and role in ('owner','operator'))
 then 'admin' else (select role::text from public.om_memberships where user_id=p_actor and status='active') end into r;
 if r is null or r not in ('admin','analyst') then raise exception 'OceanHub editor required' using errcode='42501'; end if;
 if jsonb_typeof(p_features)<>'array' or jsonb_array_length(p_features) not between 1 and 1000 then raise exception 'Invalid feature batch'; end if;
 if exists(select 1 from public.om_layers where layer_id=p_layer and visibility='partner')
 or exists(select 1 from public.om_map_features f join jsonb_array_elements(p_features) i
   on f.feature_id=(i->>'feature_id')::uuid where f.visibility='partner')
 then raise exception 'Partner records are outside this workflow' using errcode='42501'; end if;
 perform 1 from public.om_layers where layer_id=p_layer and visibility in ('public','internal') for update;
 if not found then raise exception 'Layer not found'; end if;
 for x in select value from jsonb_array_elements(p_features) loop
 insert into public.om_map_features select (jsonb_populate_record(null::public.om_map_features,
 x || jsonb_build_object('layer_id',p_layer,'visibility','internal','review_status','pending_review','is_sample',false,'updated_at',now()))).*
 on conflict(feature_id) do update set geometry=excluded.geometry,properties=excluded.properties,visibility='internal',review_status='pending_review',updated_at=now()
 where public.om_map_features.layer_id=p_layer and public.om_map_features.visibility in ('public','internal');
 if not found then raise exception 'Feature ID belongs to another layer'; end if;
 n=n+1;
 end loop;
 update public.om_layers set review_status='pending_review',visibility='internal',updated_at=now() where layer_id=p_layer and visibility in ('public','internal');
 if not found then raise exception 'Partner records are outside this workflow' using errcode='42501'; end if;
 insert into public.om_admin_events(actor_user_id,action,target_id,payload) values(p_actor,'import_features',p_layer,jsonb_build_object('count',n));
 return jsonb_build_object('count',n,'reviewStatus','pending_review');
end $$;

create or replace function public.om_review_opportunity(p_actor uuid,p_opportunity uuid,p_status text,p_visibility text)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare r text; o public.om_opportunities; begin
 select case when exists(select 1 from public.membership_admins where user_id=p_actor and active and role in ('owner','operator'))
 then 'admin' else (select role::text from public.om_memberships where user_id=p_actor and status='active') end into r;
 if r is distinct from 'admin' then raise exception 'OceanHub administrator required' using errcode='42501'; end if;
 if p_status not in ('reviewed','rejected') or p_visibility not in ('internal','public') then raise exception 'Invalid review'; end if;
 if exists(select 1 from public.om_opportunities where opportunity_id=p_opportunity and visibility='partner')
 then raise exception 'Partner records are outside this workflow' using errcode='42501'; end if;
 update public.om_opportunities set review_status=p_status::public.om_review_status,
 visibility=p_visibility::public.om_visibility,reviewed_by=p_actor,reviewed_at=now()
 where opportunity_id=p_opportunity and not is_sample and visibility in ('public','internal') returning * into o;
 if o.opportunity_id is null then raise exception 'Opportunity not found'; end if;
 -- Do not implicitly declassify contextual country/source/organization content.
 if p_status='reviewed' and p_visibility='public' and not exists(
   select 1 from public.om_countries where country_code=o.country_code and visibility='public')
 then raise exception 'Publish a safe public country profile before publishing this opportunity publicly'; end if;
 insert into public.om_opportunity_events(opportunity_id,event_type,payload,actor)
 values(o.opportunity_id,'reviewed',jsonb_build_object('status',p_status,'visibility',p_visibility),p_actor);
 insert into public.om_admin_events(actor_user_id,action,target_id,payload)
 values(p_actor,'review_opportunity',p_opportunity::text,jsonb_build_object('status',p_status,'visibility',p_visibility));
 return jsonb_build_object('opportunityId',o.opportunity_id,'reviewStatus',o.review_status,'visibility',o.visibility);
end $$;

create or replace function public.om_review_layer(p_actor uuid,p_layer text,p_status text,p_visibility text)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare r text; affected integer; begin
 select case when exists(select 1 from public.membership_admins where user_id=p_actor and active and role in ('owner','operator'))
 then 'admin' else (select role::text from public.om_memberships where user_id=p_actor and status='active') end into r;
 if r is distinct from 'admin' then raise exception 'OceanHub administrator required' using errcode='42501'; end if;
 if p_status not in ('reviewed','rejected') or p_visibility not in ('internal','public') then raise exception 'Invalid review'; end if;
 if exists(select 1 from public.om_layers where layer_id=p_layer and visibility='partner')
 or exists(select 1 from public.om_map_features where layer_id=p_layer and visibility='partner')
 then raise exception 'Partner records are outside this workflow' using errcode='42501'; end if;
 perform 1 from public.om_layers where layer_id=p_layer and visibility in ('public','internal') for update;
 update public.om_layers set review_status=p_status::public.om_review_status,visibility=p_visibility::public.om_visibility,updated_at=now()
 where layer_id=p_layer and visibility in ('public','internal');
 if not found then raise exception 'Layer not found'; end if;
 update public.om_map_features set review_status=p_status::public.om_review_status,
 visibility=p_visibility::public.om_visibility,updated_at=now() where layer_id=p_layer and not is_sample and visibility in ('public','internal');
 get diagnostics affected=row_count;
 insert into public.om_admin_events(actor_user_id,action,target_id,payload)
 values(p_actor,'review_layer',p_layer,jsonb_build_object('status',p_status,'visibility',p_visibility,'features',affected));
 return jsonb_build_object('layerId',p_layer,'reviewStatus',p_status,'visibility',p_visibility,'features',affected);
end $$;
