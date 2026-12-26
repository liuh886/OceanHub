import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {intakeIssues} from '../supabase/functions/_shared/import-privacy.mjs';
import {validateBundle,stableUuid} from '../supabase/functions/_shared/opportunity-validator.mjs';
import {toImportRows,cleanLayer,cleanFeatures} from '../supabase/functions/_shared/data-validation.mjs';
import {buildWorkspaceAccess,resolveScopes,sanitizeScopeOverrides,SCOPE_CATALOG} from '../supabase/functions/_shared/access-model.mjs';
import {validateBundle as sourceValidate} from './import-opportunity-map.mjs';
const importer=readFileSync(new URL('./import-opportunity-map.mjs',import.meta.url),'utf8').replace(/\r\n/g,'\n');
const generated=readFileSync(new URL('../supabase/functions/_shared/opportunity-validator.mjs',import.meta.url),'utf8').replace(/\r\n/g,'\n');
const start=importer.indexOf('// ---------------------------------------------------------------------------\n// Enums');
const end=importer.indexOf('// ---------------------------------------------------------------------------\n// SQL emission.');
assert(generated.trimEnd().endsWith(importer.slice(start,end).trimEnd()),'Edge validator must match canonical importer exactly.');
let count=1;
function test(name,fn){fn();count++;console.log(`PASS ${name}`);}
const layer=()=>({layerId:'pipelines',titleZh:'管线',titleEn:'Pipelines',geometryType:'line',style:{color:'#22d3ee',width:3},defaultVisible:true});
test('layer edits are always internal pending review',()=>{const result=cleanLayer({...layer(),visibility:'public',reviewStatus:'reviewed'});assert.equal(result.visibility,'internal');assert.equal(result.review_status,'pending_review');});
test('invalid layer and style rejected',()=>{for(const value of [{...layer(),layerId:'../../escape'},{...layer(),style:{color:'url(https://invalid)'}},{...layer(),minZoom:20,maxZoom:2}])assert.throws(()=>cleanLayer(value));});
const feature={type:'Feature',id:'line-a',geometry:{type:'LineString',coordinates:[[1,2],[3,4]]},properties:{name:'QA'}};
test('feature drafts and stable IDs',()=>{const [a]=cleanFeatures('pipelines',[feature],'line');const [b]=cleanFeatures('pipelines',[feature],'line');assert.equal(a.feature_id,b.feature_id);assert.equal(a.visibility,'internal');assert.equal(a.review_status,'pending_review');assert.equal(a.is_sample,false);});
test('coordinate limits and type matching',()=>{assert.throws(()=>cleanFeatures('pipelines',[{...feature,geometry:{type:'LineString',coordinates:[[181,2],[3,4]]}}],'line'));assert.throws(()=>cleanFeatures('pipelines',[feature],'point'));assert.throws(()=>cleanFeatures('pipelines',[feature,feature],'line'));});
test('closed polygon required',()=>{assert.throws(()=>cleanFeatures('blocks',[{type:'Feature',geometry:{type:'Polygon',coordinates:[[[0,0],[1,0],[1,1],[0,1]]]},properties:{}}],'polygon'));const result=cleanFeatures('blocks',[{type:'Feature',geometry:{type:'Polygon',coordinates:[[[0,0],[1,0],[1,1],[0,0]]]},properties:{}}],'polygon');assert.equal(result.length,1);});
test('production validator parity and samples rejected',()=>{for(const b of [{},{opportunities:[{isSample:true}]},null])assert.deepEqual(validateBundle(b,{mode:'production'}),sourceValidate(b,{mode:'production'}));});
test('parameterized rows map references and do not accept review flags',()=>{
 const rows=toImportRows({countries:[{countryCode:'CN',isoNumeric:'156'}],sources:[{sourceId:'src',sourceType:'internal',name:'ITT'}],organizations:[{orgId:'client',name:'Client',orgType:'client'}],opportunities:[{opportunityId:'opp',publicRef:'OH-OPP-2026-0001',title:"Quoted ' title",sourceId:'src',sourceRef:'R1',clientOrgId:'client',organizations:[{orgId:'client',role:'client'}],visibility:'public',reviewStatus:'reviewed'}]});
 assert.equal(rows.opportunities[0].source_id,stableUuid('source','src'));assert.equal(rows.links[0].org_id,stableUuid('organization','client'));assert.equal(rows.opportunities[0].review_status,undefined);assert.match(rows.opportunities[0].dedupe_key,/^[a-f0-9]{64}$/);assert.equal(rows.opportunities[0].title,"Quoted ' title");
});

// Execute the actual Edge handler with a stubbed Auth/database boundary. These
// requests prove ordinary accounts / viewers / analysts cannot invoke writes.
const source=readFileSync(new URL('../supabase/functions/oceanhub-data/index.ts',import.meta.url),'utf8');
let current={global:null,member:null};
let allowRpc=false;const rpcCalls=[];const verifiedTargets=[];
const fakeAdmin={auth:{admin:{getUserById:async id=>{verifiedTargets.push(id);return {data:{user:{id,email:'verified-target@example.invalid'}},error:null};}},getUser:async token=>token==='valid-token'?{data:{user:{id:'00000000-0000-4000-8000-000000000001',email:'qa@example.invalid',is_anonymous:false}},error:null}:{data:{user:null},error:{message:'invalid'}}},from(table){
 const filters={};
 const matches=row=>Object.entries(filters).every(([k,v])=>Array.isArray(v)?v.includes(row[k]):row[k]===v);
 const collection=table==='om_opportunities'?[{opportunity_id:'public-op',visibility:'public',is_sample:false},{opportunity_id:'internal-op',visibility:'internal',is_sample:false},{opportunity_id:'partner-op',visibility:'partner',is_sample:false}]:table==='om_layers'?[{layer_id:'public-layer',geometry_type:'point',visibility:'public'},{layer_id:'internal-layer',geometry_type:'point',visibility:'internal'},{layer_id:'qa-partner',geometry_type:'point',visibility:'partner'}]:null;
 const query={select(){return query;},eq(k,v){filters[k]=v;return query;},in(k,v){filters[k]=v;return query;},order(){return query;},limit(){return query;},range(from,to){query.from=from;query.to=to;return query;},or(value){query.orTerm=value;return query;},then(resolve,reject){return Promise.resolve({data:(collection||[]).filter(matches),error:null}).then(resolve,reject);},async maybeSingle(){
  if(collection)return {data:collection.find(matches)||null,error:null};
  const raw=table==='membership_admins'?current.global:current.member;
  const row=raw?{user_id:'00000000-0000-4000-8000-000000000001',...raw}:null;
  return {data:row&&matches(row)?row:null,error:null};
 }};return query;
},rpc(name,args){if(!allowRpc)throw new Error('Unauthorized request reached mutation RPC');rpcCalls.push({name,args});return Promise.resolve({data:name==='om_import_delta'?{ok:true,snapshot:'a'.repeat(64)}:args,error:null});}};
let handler;
const code=ts.transpileModule(source.replace(/^import .*;\r?$/gm,''),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText;
new Function('createClient','validateBundle','toImportRows','cleanLayer','cleanFeatures','intakeIssues','buildWorkspaceAccess','resolveScopes','sanitizeScopeOverrides','SCOPE_CATALOG','Deno',code)(()=>fakeAdmin,validateBundle,toImportRows,cleanLayer,cleanFeatures,intakeIssues,buildWorkspaceAccess,resolveScopes,sanitizeScopeOverrides,SCOPE_CATALOG,{env:{get:key=>key==='SUPABASE_URL'?'https://example.supabase.co':key==='SUPABASE_SERVICE_ROLE_KEY'?'server-test-key':undefined},serve:fn=>{handler=fn;}});
async function request(action,roles={},token='valid-token',origin='https://liuh886.github.io'){
 current={global:roles.global||null,member:roles.member||null};
 const r=await handler(new Request('https://example.supabase.co/functions/v1/oceanhub-data',{method:'POST',headers:{Origin:origin,...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify({action,...roles.body})}));
 return {status:r.status,body:await r.json()};
}
for(const [name,roles] of [['ordinary',{}],['global viewer',{global:{role:'viewer',active:true}}],['analyst',{member:{role:'analyst',status:'active'}}]]){
 const review=await request('review_opportunity',roles);assert.equal(review.status,403,name+' must not review');count++;
 const grant=await request('set_member',roles);assert.equal(grant.status,403,name+' must not grant members');count++;
}
assert.equal((await request('whoami',{},'')).status,401);count++;
assert.equal((await request('whoami',{},'invalid')).status,401);count++;
assert.equal((await request('whoami',{},'valid-token','https://example.invalid')).status,403);count++;
const ordinary=await request('whoami');assert.equal(ordinary.body.canEdit,false);assert.equal(ordinary.body.canReview,false);count++;
const owner=await request('whoami',{global:{role:'owner',active:true}});assert.equal(owner.body.canReview,true);assert.equal(owner.body.membership.role,'admin');assert.equal(owner.body.workspaceRole,'owner');assert.equal(owner.body.isOwner,true);assert.equal(owner.body.canManageMembers,true);assert.equal(owner.body.scopes.kb,true);count++;
const kbOnly=await request('whoami',{member:{role:'viewer',status:'active',scopes:{map_internal:false,intel_layers:false,kb:true}}});assert.equal(kbOnly.body.scopes.kb,true);assert.equal(kbOnly.body.scopes.map_internal,false);assert.equal(kbOnly.body.canEdit,false);count++;
const badScope=await request('set_member',{global:{role:'owner',active:true},body:{userId:'00000000-0000-4000-8000-000000000008',role:'viewer',status:'active',scopes:{member_manage:true}}});assert.equal(badScope.status,400);count++;
const options=await handler(new Request('https://example.supabase.co/functions/v1/oceanhub-data',{method:'OPTIONS',headers:{Origin:'https://liuh886.github.io'}}));assert.equal(options.status,204);assert.equal(await options.text(),'');count++;
allowRpc=true;
const targetId='00000000-0000-4000-8000-000000000008';
const grant=await request('set_member',{global:{role:'owner',active:true},body:{userId:targetId,email:'untrusted@example.invalid',role:'viewer',status:'active'}});
assert.equal(grant.status,200);assert.deepEqual(verifiedTargets,[targetId]);
assert.equal(rpcCalls.at(-1).name,'om_set_member');assert.equal(rpcCalls.at(-1).args.p_email,'verified-target@example.invalid');count++;
allowRpc=false;
const queueResult=await request('queue',{global:{role:'owner',active:true}});
assert.equal(queueResult.status,200);assert.deepEqual(queueResult.body.opportunities.map(row=>row.visibility),['public','internal']);assert.deepEqual(queueResult.body.layers.map(row=>row.visibility),['public','internal']);count++;
const blockedPartner=await request('import_features',{global:{role:'owner',active:true},body:{layerId:'qa-partner',features:[]}});
assert.equal(blockedPartner.status,404);count++;
test('private data blocked at every depth without echoing values',()=>{
 const privateValue='never-echo-this';
 for(const b of [[{path:privateValue}],{opportunities:[],primary_contact:privateValue},
   {opportunities:[{meta:[{localPath:privateValue}]}]},
   {opportunities:[],extra:{path:privateValue}},{opportunities:[{summary:'D:\\private\\'+privateValue}]},
   {opportunities:[{title:privateValue+'@mail.invalid'}]}]){
   const issues=intakeIssues(b);assert(issues.length);assert(!JSON.stringify(issues).includes(privateValue));
 }
 assert.deepEqual(intakeIssues({opportunities:[{sourceUrl:'https://example.org'}]}),[]);
});
test('clearing requires explicit nullable fields, mapped to SQL names',()=>{
 const row={title:'A',opportunityId:'a',publicRef:'OH-OPP-2026-0001',clearFields:['deadlineAt'],deadlineAt:null};
 assert.deepEqual(intakeIssues({opportunities:[row]}),[]);
 assert.deepEqual(toImportRows({opportunities:[row]}).opportunities[0].clear_fields,['deadline_at']);
 assert(intakeIssues({opportunities:[{...row,clearFields:['title']}]}).length);
 assert(intakeIssues({opportunities:[{...row,clearFields:['summary']}]}).length);
});
const analyst={member:{role:'analyst',status:'active'}};
assert.equal((await request('import_bundle',{})).status,403);count++;
assert.equal((await request('queue',{...analyst,body:{search:'x,y'}})).status,400);count++;
assert.equal((await request('queue',{...analyst,body:{page:10,pageSize:20,search:'OH-OPP-2026-0001'}})).status,200);count++;
assert.equal((await request('import_bundle',{...analyst,body:{bundle:[{path:'test'}]}})).status,400);count++;
const bundle={opportunities:[],countries:[],sources:[],organizations:[],intel:[],presence:[]};
assert.equal((await request('import_bundle',{...analyst,body:{bundle,dryRun:false}})).status,400);count++;
allowRpc=true;
const preview=await request('import_bundle',{...analyst,body:{bundle,dryRun:true}});
assert.equal(preview.status,200);assert.equal(rpcCalls.at(-1).name,'om_import_delta');assert.equal(rpcCalls.at(-1).args.p_commit,false);count++;
const applied=await request('import_bundle',{...analyst,body:{bundle,dryRun:false,snapshot:preview.body.snapshot}});
assert.equal(applied.status,200);assert.equal(rpcCalls.at(-1).args.p_commit,true);assert.equal(rpcCalls.at(-1).args.p_snapshot,'a'.repeat(64));count++;
console.log(`${count} OceanHub backend validation and authorization checks passed.`);
