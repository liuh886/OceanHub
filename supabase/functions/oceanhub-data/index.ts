import { createClient } from 'npm:@supabase/supabase-js@2.111.0';
import { validateBundle } from '../_shared/opportunity-validator.mjs';
import { intakeIssues } from '../_shared/import-privacy.mjs';
import { toImportRows, cleanLayer, cleanFeatures } from '../_shared/data-validation.mjs';
import { buildWorkspaceAccess, resolveScopes, sanitizeScopeOverrides, SCOPE_CATALOG } from '../_shared/access-model.mjs';

type Item = Record<string, any>;
const allowedOrigins = new Set(['https://liuh886.github.io','https://oceanhub.zhihaol.eu.org','http://localhost:4321','http://127.0.0.1:4321','http://localhost:4329','http://127.0.0.1:4329']);
const url = Deno.env.get('SUPABASE_URL')!;
const secrets = Deno.env.get('SUPABASE_SECRET_KEYS');
const secret = (secrets ? JSON.parse(secrets).default : null) || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
if (!url || !secret) throw new Error('Supabase function credentials unavailable.');
const admin = createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false}});
const bucket = 'oceanhub-private';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
class HttpError extends Error { constructor(public status:number,message:string){super(message);} }
function check(value:unknown,message:string,status=400): asserts value {if(!value)throw new HttpError(status,message);}
function response(origin:string|null,status:number,body:unknown){return new Response(status===204?null:JSON.stringify(body),{status,headers:{
  'Content-Type':'application/json','Cache-Control':'private, no-store','Vary':'Origin',
  'Access-Control-Allow-Origin':origin && allowedOrigins.has(origin)?origin:'https://liuh886.github.io',
  'Access-Control-Allow-Headers':'authorization, apikey, content-type','Access-Control-Allow-Methods':'POST, OPTIONS'
}});}
function dbError(error:any){if(error){console.error('OceanHub database operation failed',error.code,error.message);throw new HttpError(error.code==='42501'?403:500,error.code==='42501'?'Record is unavailable to this workflow.':'OceanHub database operation failed.');}}
function userClient(token:string){return createClient(url,secret,{global:{headers:{Authorization:`Bearer ${token}`}},auth:{persistSession:false,autoRefreshToken:false}});}
async function actorFor(request:Request){
 const token=(request.headers.get('authorization')||'').replace(/^Bearer\s+/i,'');
 check(token && token!==request.headers.get('authorization'),'Sign in to OceanHub first.',401);
 const {data,error}=await admin.auth.getUser(token);
 check(!error && data.user && !data.user.is_anonymous,'A verified OceanHub account is required.',401);
 const user=data.user!;
 const [global,member]=await Promise.all([
  admin.from('membership_admins').select('role,active').eq('user_id',user.id).eq('active',true).maybeSingle(),
  admin.from('om_memberships').select('role,status,scopes').eq('user_id',user.id).maybeSingle()
 ]);
 dbError(global.error);dbError(member.error);
 const access=buildWorkspaceAccess(global.data,member.data);
 return {user,token,client:userClient(token),...access};
}
function parentFilter(body:Item){
 const opportunityId=body.opportunityId,layerId=body.layerId;
 check(Boolean(opportunityId)!==Boolean(layerId),'Select exactly one opportunity or layer.');
 if(opportunityId)check(uuid.test(opportunityId),'Invalid opportunity ID.');
 else check(/^[a-z][a-z0-9_-]{0,63}$/.test(layerId),'Invalid layer ID.');
 return {column:opportunityId?'opportunity_id':'layer_id',value:opportunityId||layerId,table:opportunityId?'om_opportunities':'om_layers'};
}
async function readableParent(actor:any,body:Item){
 const p=parentFilter(body);
 let query=actor.client.from(p.table).select(p.column).eq(p.column,p.value);
 if(p.table==='om_opportunities')query=query.eq('is_sample',false);
 const {data,error}=await query.maybeSingle();
 check(!error && data,'The parent record is unavailable to this account.',404);return p;
}

Deno.serve(async(request:Request)=>{
 const origin=request.headers.get('origin');
 if(request.method==='OPTIONS')return response(origin,204,null);
 try {
  check(request.method==='POST','Method not allowed.',405);
  check(!origin || allowedOrigins.has(origin),'Origin not allowed.',403);
  const actor=await actorFor(request);
  const raw=await request.text();check(new TextEncoder().encode(raw).length<=12*1024*1024,'Request exceeds 12 MiB.',413);
  let body:Item;try{body=JSON.parse(raw);}catch{throw new HttpError(400,'Invalid JSON body.');}
  check(body && typeof body==='object'&&!Array.isArray(body),'JSON object required.');
  const action=body.action;
  if(action==='whoami')return response(origin,200,{user:{id:actor.user.id,email:actor.user.email},membership:actor.membership,workspaceRole:actor.workspaceRole,globalRole:actor.globalRole,isOwner:actor.isOwner,isGlobalAdmin:actor.isGlobalAdmin,scopes:actor.scopes,canEdit:actor.canEdit,canReview:actor.canReview,canManageMembers:actor.canManageMembers});
  if(action==='members'){
   check(actor.isGlobalAdmin,'Global administrator access required.',403);
   const [{data,error},globals]=await Promise.all([
    admin.from('om_memberships').select('user_id,email,role,status,scopes,created_at,last_seen_at').order('created_at').limit(1000),
    admin.from('membership_admins').select('user_id,role,active').eq('active',true)
   ]);dbError(error);dbError(globals.error);
   const globalByUser=new Map((globals.data||[]).filter((g:any)=>['owner','operator'].includes(g.role)).map((g:any)=>[g.user_id,g.role]));
   const members=(data||[]).map((m:any)=>{
    const gRole=globalByUser.get(m.user_id)||null;
    const rawScopes=m.scopes&&typeof m.scopes==='object'&&!Array.isArray(m.scopes)?m.scopes:{};
    const isOwner=gRole==='owner';
    const effectiveRole=isOwner?'owner':gRole==='operator'?'admin':m.role;
    const effectiveScopes=resolveScopes(m.status==='active'?m.role:null,gRole,rawScopes);
    return {...m,scopes:rawScopes,global_role:gRole,workspace_role:effectiveRole,is_owner:isOwner,protected:isOwner,effective_scopes:effectiveScopes};
   });
   for(const [uid,gRole] of globalByUser.entries()){
    if(members.some((m:any)=>m.user_id===uid))continue;
    const {data:user}=await admin.auth.admin.getUserById(uid);
    const isOwner=gRole==='owner';
    members.push({user_id:uid,email:user.user?.email||'',role:'admin',status:'active',scopes:{},global_role:gRole,workspace_role:isOwner?'owner':'admin',is_owner:isOwner,protected:isOwner,effective_scopes:resolveScopes('admin',gRole,{})} as any);
   }
   members.sort((a:any,b:any)=>(b.is_owner?1:0)-(a.is_owner?1:0)||String(a.created_at||'').localeCompare(String(b.created_at||'')));
   return response(origin,200,{members,globalAdmin:true,actorRole:actor.workspaceRole,canManage:actor.canManageMembers,scopeCatalog:SCOPE_CATALOG});
  }
  if(action==='set_member'){
   check(actor.canManageMembers,'Global owner or operator required.',403);
   check(['admin','analyst','viewer'].includes(body.role)&&['active','suspended'].includes(body.status),'Invalid membership role or status.');
   const cleanScopes=sanitizeScopeOverrides(body.scopes);
   check(cleanScopes.ok,cleanScopes.error||'Invalid scopes.',400);
   let target=body.userId;
   if(!target){
    const email=String(body.email||'').trim().toLowerCase();check(email.includes('@')&&email.length<=320,'User ID or email required.');
    for(let page=1;page<=20&&!target;page++){
     const {data,error}=await admin.auth.admin.listUsers({page,perPage:200});dbError(error);
     target=data.users.find(u=>u.email?.toLowerCase()===email)?.id;
     if(data.users.length<200)break;
    }
   }
   check(typeof target==='string'&&uuid.test(target),'Registered user not found.',404);
   const [{data:targetUser,error:targetError},{data:targetGlobal,error:targetGlobalError}]=await Promise.all([
    admin.auth.admin.getUserById(target),
    admin.from('membership_admins').select('role,active').eq('user_id',target).eq('active',true).maybeSingle()
   ]);
   dbError(targetGlobalError);
   check(!targetError && targetUser.user,'Registered user not found.',404);
   if(targetGlobal?.role==='owner' && !actor.isOwner){
    throw new HttpError(403,'Global owner membership cannot be modified by an operator.');
   }
   const rpcArgs:Record<string,unknown>={p_actor:actor.user.id,p_target:target,p_role:body.role,p_status:body.status,p_reason:String(body.reason||'').slice(0,500),p_email:targetUser.user!.email||null};
   if(cleanScopes.value!==null)rpcArgs.p_scopes=cleanScopes.value;
   const {data,error}=await admin.rpc('om_set_member',rpcArgs);dbError(error);
   return response(origin,200,{membership:data});
  }
  if(action==='queue'){
   check(actor.canEdit,'OceanHub editor access required.',403);
   const page = body.page ?? 0;
   const size = body.pageSize ?? 200;
   const search = String(body.search ?? '').trim();
   check(Number.isSafeInteger(page) && page >= 0 && page < 100000 && Number.isSafeInteger(size) && size >= 1 && size <= 200,'Invalid page.');
   check(/^[\p{L}\p{N}\p{M} \-_.]{0,100}$/u.test(search),'请使用编号或标题关键词搜索。');
   let query = admin.from('om_opportunities').select('opportunity_id,public_ref,title,country_code,review_status,visibility,updated_at,deadline_at,lifecycle,summary',{count:'exact'})
     .eq('is_sample',false).in('visibility',['public','internal']).order('updated_at',{ascending:false}).order('opportunity_id');
   if(body.pendingOnly===true)query=query.eq('review_status','pending_review');
   if(search){
    const term=search.replaceAll('_','\\_');
    query=query.or('public_ref.ilike.*'+term+'*,title.ilike.*'+term+'*');
   }
   const [opportunities,layers]=await Promise.all([
    query.range(page*size,(page+1)*size-1),
    admin.from('om_layers').select('*').in('visibility',['public','internal']).order('updated_at',{ascending:false}).limit(200)
   ]);dbError(opportunities.error);dbError(layers.error);
   return response(origin,200,{opportunities:opportunities.data,layers:layers.data,total:opportunities.count,page,pageSize:size});
  }
  if(action==='import_bundle'){
   check(actor.canEdit,'OceanHub editor access required.',403);
   const errors=intakeIssues(body.bundle);
   if(errors.length)return response(origin,400,{ok:false,errors});
   const report=validateBundle(body.bundle,{mode:'production'});
   check(Object.values(report.counts).reduce((a:any,b:any)=>a+b,0)<=2000,'Import exceeds 2000 records.');
   const output={ok:report.ok,counts:report.counts,errors:report.errors,warnings:report.warnings,duplicateCandidates:report.duplicateCandidates,dryRun:body.dryRun!==false};
   if(!report.ok)return response(origin,400,output);
   const commit=body.dryRun===false;
   if(commit && !/^[a-f0-9]{64}$/.test(body.snapshot ?? ''))return response(origin,400,{...output,ok:false,errors:[{table:'bundle',message:'请先重新检查资料包。'}]});
   const {data,error}=await admin.rpc('om_import_delta',{p_actor:actor.user.id,p_rows:toImportRows(report.normalized),
     p_commit:commit,p_snapshot:commit?body.snapshot:null});
   dbError(error);
   return response(origin,data.ok?200:400,{...output,...data,...(commit && data.ok ? {reviewStatus:'pending_review',visibility:'internal'} : {})});
  }
  if(action==='review_opportunity'){
   check(actor.canReview,'OceanHub administrator access required.',403);
   check(uuid.test(body.opportunityId),'Invalid opportunity ID.');
   check(['reviewed','rejected'].includes(body.reviewStatus)&&['internal','public'].includes(body.visibility),'Invalid review status or visibility.');
   const {data,error}=await admin.rpc('om_review_opportunity',{p_actor:actor.user.id,p_opportunity:body.opportunityId,p_status:body.reviewStatus,p_visibility:body.visibility});
   if(error?.message?.includes('safe public country'))throw new HttpError(400,'A safe public country profile must be published separately before publishing this opportunity publicly.');
   dbError(error);return response(origin,200,data);
  }
  if(action==='upsert_layer'){
   check(actor.canEdit,'OceanHub editor access required.',403);
   const layer=cleanLayer(body.layer);
   const {data,error}=await admin.rpc('om_write_layer',{p_actor:actor.user.id,p_layer:layer});dbError(error);
   return response(origin,200,{layer:data});
  }
  if(action==='import_features'){
   check(actor.canEdit,'OceanHub editor access required.',403);
   const {data:layer,error:layerError}=await admin.from('om_layers').select('layer_id,geometry_type').eq('layer_id',body.layerId).in('visibility',['public','internal']).maybeSingle();dbError(layerError);check(layer,'Layer not found.',404);
   const features=cleanFeatures(body.layerId,body.features,layer.geometry_type);
   const {error}=await admin.rpc('om_write_features',{p_actor:actor.user.id,p_layer:body.layerId,p_features:features});dbError(error);
   return response(origin,200,{ok:true,count:features.length,reviewStatus:'pending_review'});
  }
  if(action==='review_layer'){
   check(actor.canReview,'OceanHub administrator access required.',403);
   check(typeof body.layerId==='string'&&/^[a-z][a-z0-9_-]{0,63}$/.test(body.layerId),'Invalid layer ID.');
   check(['reviewed','rejected'].includes(body.reviewStatus)&&['internal','public'].includes(body.visibility),'Invalid review status or visibility.');
   const {data,error}=await admin.rpc('om_review_layer',{p_actor:actor.user.id,p_layer:body.layerId,p_status:body.reviewStatus,p_visibility:body.visibility});dbError(error);
   return response(origin,200,data);
  }
  if(action==='list_documents'){
   const p=await readableParent(actor,body);
   const {data,error}=await actor.client.from('om_documents').select('document_id,opportunity_id,layer_id,filename,mime_type,byte_size,sha256,version,created_at').eq(p.column,p.value).order('created_at',{ascending:false});dbError(error);
   return response(origin,200,{documents:data});
  }
  if(action==='upload_document'){
   check(actor.canEdit,'OceanHub editor access required.',403);
   const p=await readableParent(actor,body);
   const filename=String(body.filename||'').trim();
   check(filename.length>0&&filename.length<=240&&!/[\\/\x00-\x1f]/.test(filename),'Invalid filename.');
   const mime=String(body.mimeType||'');
   check(['application/pdf','application/json','application/geo+json','text/csv','text/plain','image/png','image/jpeg','application/zip','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'].includes(mime),'Unsupported file type.');
   check(typeof body.base64==='string'&&body.base64.length<=12*1024*1024,'Invalid file content.');
   let binary:string;try{binary=atob(body.base64);}catch{throw new HttpError(400,'Invalid base64 content.');}
   const bytes=Uint8Array.from(binary,c=>c.charCodeAt(0));check(bytes.length>0&&bytes.length<=8388608,'File must be between 1 byte and 8 MiB.');
   const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(b=>b.toString(16).padStart(2,'0')).join('');
   check(!body.sha256||body.sha256===hash,'File SHA256 does not match.');
   const id=crypto.randomUUID(),objectPath=`${id}/${filename.replace(/[^a-zA-Z0-9._-]/g,'_')}`;
   const {error:uploadError}=await admin.storage.from(bucket).upload(objectPath,bytes,{contentType:mime,upsert:false});dbError(uploadError);
   try{
    const record={document_id:id,[p.column]:p.value,object_path:objectPath,filename,mime_type:mime,byte_size:bytes.length,sha256:hash,uploaded_by:actor.user.id};
    const {data,error}=await admin.rpc('om_finalize_document',{p_actor:actor.user.id,p_document:record});dbError(error);
    return response(origin,200,{document:data});
   }catch(error){
    await admin.storage.from(bucket).remove([objectPath]);throw error;
   }
  }
  if(action==='sign_document'){
   check(uuid.test(body.documentId),'Invalid document ID.');
   const {data,error}=await actor.client.from('om_documents').select('document_id,object_path').eq('document_id',body.documentId).maybeSingle();
   check(!error&&data,'Document is unavailable to this account.',404);
   const {data:signed,error:signError}=await admin.storage.from(bucket).createSignedUrl(data.object_path,60,{download:true});dbError(signError);
   return response(origin,200,{signedUrl:signed?.signedUrl,expiresIn:60});
  }
  throw new HttpError(400,'Unknown action.');
 }catch(error){
  const status=error instanceof HttpError?error.status:400;
  return response(origin,status,{error:error instanceof Error?error.message:'Request failed.'});
 }
});
