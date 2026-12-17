-- OceanHub unified identity, nonbilling catalog and private business data.
-- Shared nonbilling catalog registration is owned by the admin repository's
-- 20261206090706_oceanhub_nonbilling_catalog migration.

-- The global admin bridge is evaluated on every request, so deactivation is
-- immediate and never leaves stale copied admin grants in om_memberships.
create or replace function om_private.effective_role()
returns text language sql stable security definer set search_path=public,pg_temp as $$
  select case
    when auth.uid() is null then null
    when exists(select 1 from public.membership_admins a where a.user_id=auth.uid()
                and a.active and a.role in ('owner','operator')) then 'admin'
    else (select m.role::text from public.om_memberships m
          where m.user_id=auth.uid() and m.status='active'
            and m.role in ('admin','analyst','viewer')) end;
$$;
revoke all on function om_private.effective_role() from public,anon,authenticated;
grant execute on function om_private.effective_role() to authenticated;
create or replace function om_private.is_admin()
returns boolean language sql stable security invoker set search_path=public,pg_temp as $$
  select coalesce(om_private.effective_role()='admin',false);
$$;
revoke all on function om_private.is_admin() from public,anon,authenticated;
grant execute on function om_private.is_admin() to authenticated;
create or replace function om_private.is_member()
returns boolean language sql stable security invoker set search_path=public,pg_temp as $$
  select coalesce(om_private.effective_role() in ('admin','analyst','viewer'),false);
$$;
create or replace function om_private.can_edit()
returns boolean language sql stable security invoker set search_path=public,pg_temp as $$
  select coalesce(om_private.effective_role() in ('admin','analyst'),false);
$$;
revoke all on function om_private.is_member(),om_private.can_edit() from public,anon,authenticated;
grant execute on function om_private.is_member(),om_private.can_edit() to authenticated;
-- All member changes must pass the auditable global-admin service endpoint.
revoke insert,update,delete on public.om_memberships from authenticated;

create table if not exists public.om_admin_events(
  event_id uuid primary key default gen_random_uuid(),
  actor_user_id uuid not null references auth.users(id),
  action text not null,
  target_id text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.om_admin_events enable row level security;
revoke all on public.om_admin_events from public,anon,authenticated;
grant select,insert on public.om_admin_events to service_role;
grant select on public.om_admin_events to authenticated;
create policy "om admins read audit" on public.om_admin_events for select to authenticated
  using (om_private.is_admin());

-- Existing business RLS remains in force. Add the dynamic admin bridge and allow
-- analysts/admins to inspect drafts through their authenticated API client.
do $$ declare t text; begin
  foreach t in array array['om_countries','om_organizations','om_sources','om_organization_presence'] loop
    execute format('create policy "om active members read" on public.%I for select to authenticated using (visibility in (''public'',''internal'') and om_private.is_member())',t);
  end loop;
  foreach t in array array['om_opportunities','om_market_intel'] loop
    execute format('create policy "om active members read" on public.%I for select to authenticated using (visibility in (''public'',''internal'') and review_status in (''auto'',''reviewed'') and om_private.is_member())',t);
    execute format('create policy "om editors inspect drafts" on public.%I for select to authenticated using (visibility in (''public'',''internal'') and om_private.can_edit())',t);
  end loop;
end $$;

create table if not exists public.om_layers(
  layer_id text primary key check(layer_id ~ '^[a-z][a-z0-9_-]{0,63}$'),
  title_zh text not null check(length(title_zh) between 1 and 200),
  title_en text not null default '' check(length(title_en)<=200),
  geometry_type text not null default 'mixed' check(geometry_type in ('point','line','polygon','mixed')),
  style jsonb not null default '{}'::jsonb check(jsonb_typeof(style)='object'),
  default_visible boolean not null default false,
  min_zoom numeric not null default 0 check(min_zoom between 0 and 22),
  max_zoom numeric not null default 22 check(max_zoom between 0 and 22),
  visibility public.om_visibility not null default 'internal',
  review_status public.om_review_status not null default 'pending_review',
  created_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  check(min_zoom<=max_zoom)
);
alter table public.om_layers enable row level security;
revoke all on public.om_layers from public,anon,authenticated;
grant select on public.om_layers to anon,authenticated;
grant select,insert,update,delete on public.om_layers to service_role;
create policy "om layers approved public" on public.om_layers for select to anon,authenticated
  using(visibility='public' and review_status='reviewed');
create policy "om layers approved internal" on public.om_layers for select to authenticated
  using(visibility in ('public','internal') and review_status='reviewed' and om_private.is_member());
create policy "om layers editor drafts" on public.om_layers for select to authenticated
  using(visibility in ('public','internal') and om_private.can_edit());

alter table public.om_map_features add column if not exists review_status public.om_review_status not null default 'pending_review';
alter table public.om_map_features add column if not exists is_sample boolean not null default false;
-- Preserve any preexisting feature layer keys as private drafts before adding FK.
insert into public.om_layers(layer_id,title_zh,title_en)
select distinct layer_id,layer_id,layer_id from public.om_map_features
on conflict(layer_id) do nothing;
alter table public.om_map_features add constraint om_map_features_layer_fk
  foreign key(layer_id) references public.om_layers(layer_id) on delete cascade;
create index if not exists om_map_features_layer_id_idx on public.om_map_features(layer_id);
drop policy if exists "om map features public read" on public.om_map_features;
drop policy if exists "om map features internal read" on public.om_map_features;
create policy "om features approved public" on public.om_map_features for select to anon,authenticated
 using(visibility='public' and review_status='reviewed' and not is_sample
   and exists(select 1 from public.om_layers l where l.layer_id=om_map_features.layer_id
              and l.visibility='public' and l.review_status='reviewed'));
create policy "om features approved internal" on public.om_map_features for select to authenticated
 using(visibility in ('public','internal') and review_status='reviewed' and not is_sample
   and om_private.is_member() and exists(select 1 from public.om_layers l
      where l.layer_id=om_map_features.layer_id and l.visibility in ('public','internal') and l.review_status='reviewed'));
create policy "om features editor drafts" on public.om_map_features for select to authenticated
 using(visibility in ('public','internal') and om_private.can_edit()
   and exists(select 1 from public.om_layers l where l.layer_id=om_map_features.layer_id));

create table if not exists public.om_documents(
  document_id uuid primary key default gen_random_uuid(),
  opportunity_id uuid references public.om_opportunities(opportunity_id) on delete cascade,
  layer_id text references public.om_layers(layer_id) on delete cascade,
  bucket_id text not null default 'oceanhub-private' check(bucket_id='oceanhub-private'),
  object_path text not null unique,
  filename text not null check(length(filename) between 1 and 240),
  mime_type text not null,
  byte_size bigint not null check(byte_size between 1 and 8388608),
  sha256 text not null check(sha256 ~ '^[a-f0-9]{64}$'),
  version integer not null default 1 check(version>0),
  source_id uuid references public.om_sources(source_id) on delete set null,
  uploaded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  check((opportunity_id is not null)::integer + (layer_id is not null)::integer = 1)
);
alter table public.om_documents enable row level security;
revoke all on public.om_documents from public,anon,authenticated;
grant select on public.om_documents to authenticated;
grant select,insert,delete on public.om_documents to service_role;
create policy "om documents follow readable parent" on public.om_documents for select to authenticated
 using((opportunity_id is not null and exists(select 1 from public.om_opportunities o
   where o.opportunity_id=om_documents.opportunity_id and not o.is_sample))
   or (layer_id is not null and exists(select 1 from public.om_layers l where l.layer_id=om_documents.layer_id)));
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('oceanhub-private','oceanhub-private',false,8388608,
 array['application/pdf','application/json','application/geo+json','text/csv','text/plain','image/png','image/jpeg','application/zip','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
create policy "om storage follows readable document" on storage.objects for select to authenticated
 using(bucket_id='oceanhub-private' and exists(select 1 from public.om_documents d
   where d.bucket_id=storage.objects.bucket_id and d.object_path=storage.objects.name));

-- Only the Edge Function service role calls this operation. Actor authorization
-- is checked again in SQL and membership change + audit commit atomically.
create or replace function public.om_set_member(p_actor uuid,p_target uuid,p_role text,p_status text,p_reason text default '',p_email text default null)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare result public.om_memberships; begin
 if not exists(select 1 from public.membership_admins where user_id=p_actor and active and role in ('owner','operator'))
 then raise exception 'Global administrator required' using errcode='42501'; end if;
 if p_role not in ('admin','analyst','viewer') or p_status not in ('active','suspended')
 then raise exception 'Invalid membership'; end if;
 insert into public.om_memberships(user_id,email,role,status,invited_by)
 values(p_target,p_email,p_role::public.om_membership_role,p_status::public.om_membership_status,p_actor)
 on conflict(user_id) do update set role=excluded.role,status=excluded.status,email=excluded.email
 returning * into result;
 if result.user_id is null then raise exception 'User not found'; end if;
 insert into public.om_admin_events(actor_user_id,action,target_id,payload)
 values(p_actor,'set_member',p_target::text,jsonb_build_object('role',p_role,'status',p_status,'reason',left(p_reason,500)));
 return to_jsonb(result);
end $$;
revoke all on function public.om_set_member(uuid,uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.om_set_member(uuid,uuid,text,text,text,text) to service_role;
-- Transactions from the import endpoint are parameterized JSON, never raw SQL.
create or replace function public.om_apply_import(p_actor uuid,p_rows jsonb)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare x jsonb; r text; op uuid; counts jsonb; begin
 select case when exists(select 1 from public.membership_admins where user_id=p_actor and active and role in ('owner','operator'))
   then 'admin' else (select role::text from public.om_memberships where user_id=p_actor and status='active') end into r;
 if r is null or r not in ('admin','analyst') then raise exception 'OceanHub editor required' using errcode='42501'; end if;
 if jsonb_typeof(p_rows)<>'object' then raise exception 'Invalid import payload'; end if;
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
   returning opportunity_id into op;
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
   on conflict(intel_id) do update set title=excluded.title,body_md=excluded.body_md,visibility='internal',review_status='pending_review',updated_at=now();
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
revoke all on function public.om_apply_import(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.om_apply_import(uuid,jsonb) to service_role;
alter table public.om_market_intel alter column review_status set default 'pending_review';

-- Event updates are intentionally append-only, including service-role callers.
create or replace function om_private.protect_admin_events()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
begin raise exception 'OceanHub audit events are append-only' using errcode='42501'; end $$;
revoke all on function om_private.protect_admin_events() from public,anon,authenticated;
create trigger om_admin_events_append_only before update or delete on public.om_admin_events
for each row execute function om_private.protect_admin_events();
create or replace function public.om_review_opportunity(p_actor uuid,p_opportunity uuid,p_status text,p_visibility text)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare r text; o public.om_opportunities; begin
 select case when exists(select 1 from public.membership_admins where user_id=p_actor and active and role in ('owner','operator'))
 then 'admin' else (select role::text from public.om_memberships where user_id=p_actor and status='active') end into r;
 if r is distinct from 'admin' then raise exception 'OceanHub administrator required' using errcode='42501'; end if;
 if p_status not in ('reviewed','rejected') or p_visibility not in ('internal','public') then raise exception 'Invalid review'; end if;
 update public.om_opportunities set review_status=p_status::public.om_review_status,
 visibility=p_visibility::public.om_visibility,reviewed_by=p_actor,reviewed_at=now()
 where opportunity_id=p_opportunity and not is_sample returning * into o;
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
revoke all on function public.om_review_opportunity(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.om_review_opportunity(uuid,uuid,text,text) to service_role;

create or replace function public.om_review_layer(p_actor uuid,p_layer text,p_status text,p_visibility text)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare r text; affected integer; begin
 select case when exists(select 1 from public.membership_admins where user_id=p_actor and active and role in ('owner','operator'))
 then 'admin' else (select role::text from public.om_memberships where user_id=p_actor and status='active') end into r;
 if r is distinct from 'admin' then raise exception 'OceanHub administrator required' using errcode='42501'; end if;
 if p_status not in ('reviewed','rejected') or p_visibility not in ('internal','public') then raise exception 'Invalid review'; end if;
 update public.om_layers set review_status=p_status::public.om_review_status,visibility=p_visibility::public.om_visibility,updated_at=now()
 where layer_id=p_layer;
 if not found then raise exception 'Layer not found'; end if;
 update public.om_map_features set review_status=p_status::public.om_review_status,
 visibility=p_visibility::public.om_visibility,updated_at=now() where layer_id=p_layer and not is_sample;
 get diagnostics affected=row_count;
 insert into public.om_admin_events(actor_user_id,action,target_id,payload)
 values(p_actor,'review_layer',p_layer,jsonb_build_object('status',p_status,'visibility',p_visibility,'features',affected));
 return jsonb_build_object('layerId',p_layer,'reviewStatus',p_status,'visibility',p_visibility,'features',affected);
end $$;
revoke all on function public.om_review_layer(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.om_review_layer(uuid,text,text,text) to service_role;
create or replace function public.om_write_layer(p_actor uuid,p_layer jsonb)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare r text; result public.om_layers; begin
 select case when exists(select 1 from public.membership_admins where user_id=p_actor and active and role in ('owner','operator'))
 then 'admin' else (select role::text from public.om_memberships where user_id=p_actor and status='active') end into r;
 if r is null or r not in ('admin','analyst') then raise exception 'OceanHub editor required' using errcode='42501'; end if;
 insert into public.om_layers select (jsonb_populate_record(null::public.om_layers,
 p_layer || jsonb_build_object('created_by',p_actor,'review_status','pending_review','visibility','internal','updated_at',now()))).*
 on conflict(layer_id) do update set title_zh=excluded.title_zh,title_en=excluded.title_en,geometry_type=excluded.geometry_type,
 style=excluded.style,default_visible=excluded.default_visible,min_zoom=excluded.min_zoom,max_zoom=excluded.max_zoom,
 review_status='pending_review',visibility='internal',updated_at=now() returning * into result;
 insert into public.om_admin_events(actor_user_id,action,target_id,payload)
 values(p_actor,'upsert_layer',result.layer_id,jsonb_build_object('review_status','pending_review'));
 return to_jsonb(result);
end $$;
revoke all on function public.om_write_layer(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.om_write_layer(uuid,jsonb) to service_role;

create or replace function public.om_write_features(p_actor uuid,p_layer text,p_features jsonb)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare r text; x jsonb; n integer=0; begin
 select case when exists(select 1 from public.membership_admins where user_id=p_actor and active and role in ('owner','operator'))
 then 'admin' else (select role::text from public.om_memberships where user_id=p_actor and status='active') end into r;
 if r is null or r not in ('admin','analyst') then raise exception 'OceanHub editor required' using errcode='42501'; end if;
 if jsonb_typeof(p_features)<>'array' or jsonb_array_length(p_features) not between 1 and 1000 then raise exception 'Invalid feature batch'; end if;
 perform 1 from public.om_layers where layer_id=p_layer;
 if not found then raise exception 'Layer not found'; end if;
 for x in select value from jsonb_array_elements(p_features) loop
 insert into public.om_map_features select (jsonb_populate_record(null::public.om_map_features,
 x || jsonb_build_object('layer_id',p_layer,'visibility','internal','review_status','pending_review','is_sample',false,'updated_at',now()))).*
 on conflict(feature_id) do update set geometry=excluded.geometry,properties=excluded.properties,visibility='internal',review_status='pending_review',updated_at=now()
 where public.om_map_features.layer_id=p_layer;
 if not found then raise exception 'Feature ID belongs to another layer'; end if;
 n=n+1;
 end loop;
 update public.om_layers set review_status='pending_review',visibility='internal',updated_at=now() where layer_id=p_layer;
 insert into public.om_admin_events(actor_user_id,action,target_id,payload) values(p_actor,'import_features',p_layer,jsonb_build_object('count',n));
 return jsonb_build_object('count',n,'reviewStatus','pending_review');
end $$;
revoke all on function public.om_write_features(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.om_write_features(uuid,text,jsonb) to service_role;

-- Allocate attachment versions and commit metadata/audit in one transaction.
create unique index om_documents_opportunity_version_key
 on public.om_documents(opportunity_id,filename,version) where opportunity_id is not null;
create unique index om_documents_layer_version_key
 on public.om_documents(layer_id,filename,version) where layer_id is not null;
create or replace function public.om_finalize_document(p_actor uuid,p_document jsonb)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare r text; d public.om_documents; next_version integer; parent_key text; begin
 select case when exists(select 1 from public.membership_admins where user_id=p_actor and active and role in ('owner','operator'))
 then 'admin' else (select role::text from public.om_memberships where user_id=p_actor and status='active') end into r;
 if r is null or r not in ('admin','analyst') then raise exception 'OceanHub editor required' using errcode='42501'; end if;
 d=jsonb_populate_record(null::public.om_documents,p_document);
 if (d.opportunity_id is not null)::integer+(d.layer_id is not null)::integer<>1 then raise exception 'Exactly one document parent required'; end if;
 if d.opportunity_id is not null then
   if not exists(select 1 from public.om_opportunities where opportunity_id=d.opportunity_id and not is_sample and visibility in ('public','internal'))
   then raise exception 'Document parent unavailable' using errcode='42501'; end if;
   parent_key='opportunity:'||d.opportunity_id::text;
 else
   if not exists(select 1 from public.om_layers where layer_id=d.layer_id and visibility in ('public','internal'))
   then raise exception 'Document parent unavailable' using errcode='42501'; end if;
   parent_key='layer:'||d.layer_id;
 end if;
 if d.filename is null or length(d.filename) not between 1 and 240 then raise exception 'Invalid document filename'; end if;
 perform pg_advisory_xact_lock(hashtextextended(parent_key||chr(31)||d.filename,0));
 select coalesce(max(version),0)+1 into next_version from public.om_documents
 where filename=d.filename and (opportunity_id=d.opportunity_id or layer_id=d.layer_id);
 if not exists(select 1 from storage.objects where bucket_id='oceanhub-private' and name=d.object_path)
 then raise exception 'Uploaded object not found'; end if;
 insert into public.om_documents(document_id,opportunity_id,layer_id,bucket_id,object_path,filename,mime_type,byte_size,sha256,version,source_id,uploaded_by)
 values(d.document_id,d.opportunity_id,d.layer_id,'oceanhub-private',d.object_path,d.filename,d.mime_type,d.byte_size,d.sha256,next_version,d.source_id,p_actor)
 returning * into d;
 insert into public.om_admin_events(actor_user_id,action,target_id,payload)
 values(p_actor,'upload_document',d.document_id::text,jsonb_build_object('parent',parent_key,'sha256',d.sha256,'bytes',d.byte_size,'version',d.version));
 return jsonb_build_object('document_id',d.document_id,'filename',d.filename,'sha256',d.sha256,'version',d.version,'byte_size',d.byte_size);
end $$;
revoke all on function public.om_finalize_document(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.om_finalize_document(uuid,jsonb) to service_role;
