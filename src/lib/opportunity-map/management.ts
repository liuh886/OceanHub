import { getOceanHubAccountState, openOceanHubAccount, subscribeOceanHubAccount } from '../account';
import { oceanhubBackend } from '../oceanhubBackend';
import { callOceanHubData, type OceanHubAccess } from './dataApi';
import { ADMIN_CONSOLE_URL, formatWorkspaceRoleZh, listActiveScopeLabelsZh } from '../accessLabels';
import { intakeIssues } from '../../../supabase/functions/_shared/import-privacy.mjs';

type QueueRow = Record<string, unknown>;
type Queue = { opportunities: QueueRow[]; layers: QueueRow[]; total?:number };
type Issue = { table:string; index?:number|null; ref?:string|null; field?:string|null; message:string };
type Report = {
  ok:boolean; snapshot?:string; errors?:Issue[]; warnings?:Issue[];
  summary?:Record<string,number>;
  changes?:{index:number;ref:string;kind:string;fields:{field:string;before:unknown;after:unknown}[]}[];
};
const labels: Record<string,string> = {added:'新增',changed:'变更',unchanged:'不变',conflict:'冲突',pending_review:'待审核',reviewed:'已通过',rejected:'已退回',internal:'内部',public:'公开',deadline_at:'截止时间',deadline_timezone:'截止时区',title:'标题',summary:'摘要',lifecycle:'阶段',country_code:'国家',business_category:'领域'};
const formatValue = (value:unknown) => value == null ? '空' : typeof value === 'string' ? value : JSON.stringify(value);
function renderReport(report: Report,bundle: {opportunities?:{title:string;countryCode:string}[];countries?:{countryCode:string;nameZh:string}[]}) {
  const panel = node('manage-import-report'); panel.replaceChildren();
  if (report.summary) {
    const metrics = document.createElement('div'); metrics.className='grid grid-cols-2 gap-2 sm:grid-cols-4';
    for(const key of ['added','changed','unchanged','conflict']){
      const metric=document.createElement('div'); metric.className='flex items-center justify-between rounded-xl border border-white/10 px-3 py-2 text-slate-400';
      const amount=document.createElement('strong'); amount.className=key==='conflict' && report.summary[key] ? 'text-xl text-amber-200':'text-xl text-white';
      amount.textContent=String(report.summary[key] ?? 0);
      metric.append(labels[key],amount); metrics.append(metric);
    }
    panel.append(metrics);
  }
  const log=document.createElement('div');log.className='max-h-36 overflow-y-auto text-sm';
  for(const item of [...report.errors ?? [], ...report.warnings ?? []]){
    const row=document.createElement('p');row.className='text-amber-200';
    row.textContent=[item.table,item.index!=null ? '第 '+(item.index+1)+' 条':null,item.ref,item.field,item.message].filter(Boolean).join(' · ');
    log.append(row);
  }
  for (const change of report.changes ?? []) {
    if(change.kind==='unchanged' || change.kind==='conflict')continue;
    const row=document.createElement('div');row.className='border-b border-white/10 py-1.5 text-cyan-200';
    const op=bundle.opportunities?.[change.index];
    const country=bundle.countries?.find(c=>c.countryCode===op?.countryCode)?.nameZh || op?.countryCode;
    const title=document.createElement('strong');title.className='text-white';title.textContent=op?.title??'';
    const meta=document.createElement('span');meta.className='ml-2 text-xs text-slate-400';meta.textContent=[country,change.ref].filter(Boolean).join(' · ');
    row.append(labels[change.kind]+'　',title,meta);
    for(const field of change.fields){
      const detail=document.createElement('p');detail.className='mt-1 text-xs text-slate-400';
      detail.textContent=(labels[field.field] ?? field.field)+' · '+formatValue(field.before)+' → '+formatValue(field.after);
      row.append(detail);
    }
    log.append(row);
  }
  if (log.childElementCount) panel.append(log);
}
const node = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const string = (row: QueueRow, snake: string, camel?: string) => String(row[snake] ?? row[camel ?? snake] ?? '');
const button = (label: string) => {
  const el = document.createElement('button'); el.type = 'button'; el.textContent = label;
  el.className = 'rounded-lg border border-white/20 px-3 py-2 text-xs text-cyan-200'; return el;
};

export async function initOceanHubManagement(): Promise<void> {
  let access: OceanHubAccess | null = null;
  let epoch = 0;
  let validatedBundle = '';
  let snapshot = '';
  let queueGeneration=0, importGeneration=0, page=0, search='';
  const pageSize=20;
  const rawInput=node<HTMLTextAreaElement>('manage-bundle');
  const fileInput=node<HTMLInputElement>('manage-bundle-file');
  const validate=node<HTMLButtonElement>('manage-validate'), commit=node<HTMLButtonElement>('manage-import');
  const pending=node<HTMLInputElement>('manage-pending'), jump=node('manage-review-jump');
  const feedback=(text:string)=>{node('manage-feedback').textContent=text;};
  function resetPreview(){
    importGeneration++;
    validatedBundle=''; snapshot=''; commit.disabled=true; validate.disabled=false;
    jump.hidden=true;
    node('manage-import-report').replaceChildren();
    feedback('检查不会写入数据库。');
    node('manage-file-label').textContent='选择或拖入资料包';
  }
  let queue: Queue = { opportunities: [], layers: [] };
  const status = (message: string) => { node('manage-status').textContent = message; };
  const run = async (task: () => Promise<void>) => {
    const current = epoch;
    try { await task(); } catch (error) { if (current === epoch) status(error instanceof Error ? error.message : '操作失败，请重试。'); }
  };
  function clearPrivateState(): void {
    epoch++;
    access = null;
    resetPreview();
    page=0;search='';pending.checked=false;
    node<HTMLFormElement>('manage-search').reset();
    node('manage-layer-queue').replaceChildren();node('manage-count').replaceChildren();
    queue = { opportunities: [], layers: [] };
    node('manage-editor').hidden = true;
    for (const id of ['manage-queue', 'manage-documents', 'manage-import-report']) node(id).replaceChildren();
    node<HTMLTextAreaElement>('manage-bundle').value = '';
    node<HTMLFormElement>('manage-layer-form').reset();
    for (const id of ['manage-feature-layer', 'manage-document-target']) node(id).replaceChildren();
    for (const id of ['manage-bundle-file', 'manage-feature-file', 'manage-document-file']) node<HTMLInputElement>(id).value = '';
    node<HTMLButtonElement>('manage-import').disabled = true;
  }
  async function refreshAccess(): Promise<void> {
    const current = ++epoch;
    node('manage-editor').hidden = true;
    const account = getOceanHubAccountState();
    if (!account?.user) {
      clearPrivateState();
      node('manage-identity').textContent = '请登录统一账号。内部资料仅向授权成员开放。';
      return;
    }
    try {
      const result = await callOceanHubData<OceanHubAccess>('whoami');
      if (current !== epoch) return;
      access = result;
      const roleLabel = formatWorkspaceRoleZh(
        result.workspaceRole ?? (result.canReview ? 'admin' : result.membership?.role),
        result.globalRole,
        result.isOwner
      );
      const activeModules = listActiveScopeLabelsZh(result.scopes);
      const identityEl = node('manage-identity');
      identityEl.replaceChildren();
      identityEl.append(`${result.user.email || '已登录'} · ${roleLabel}`);
      if (activeModules.length) {
        const modSpan = document.createElement('span');
        modSpan.className = 'ml-2 text-xs text-[var(--oh-ink-muted)]';
        modSpan.textContent = `[${activeModules.join(' / ')}]`;
        identityEl.append(modSpan);
      }
      if (result.canManageMembers || result.isOwner) {
        const adminLink = document.createElement('a');
        adminLink.href = ADMIN_CONSOLE_URL;
        adminLink.target = '_blank';
        adminLink.rel = 'noopener noreferrer';
        adminLink.className = 'ml-3 text-xs font-medium text-[var(--oh-accent-market)] underline';
        adminLink.textContent = '后台权限管理 ↗';
        identityEl.append(adminLink);
      }
      node('manage-editor').hidden = !result.canEdit;
      status(result.canEdit ? '资料导入后保持内部待审核，发布需管理员审核。'
        : '此账号没有数据工作台编辑权限（workspace_edit）。请联系 Owner 授权；已授权的浏览成员可在实时地图查看资料。');
      if (result.canEdit) await loadQueue(current);
    } catch (error) {
      if (current !== epoch) return;
      clearPrivateState();
      node('manage-identity').textContent = '无法确认工作台权限。';
      throw error;
    }
  }
  const target = (): Record<string, string> => {
    const raw = node<HTMLSelectElement>('manage-document-target').value;
    if (raw.startsWith('opportunity:')) return { opportunityId: raw.slice(12) };
    if (raw.startsWith('layer:')) return { layerId: raw.slice(6) };
    throw new Error('请先选择要关联的资料。');
  };
  async function loadQueue(current = epoch): Promise<void> {
    if (!access?.canEdit) return;
    const gen=++queueGeneration;
    const result = await callOceanHubData<Queue>('queue',{page,pageSize,search,pendingOnly:pending.checked});
    if (current !== epoch || gen!==queueGeneration) return;
    queue = { opportunities: result.opportunities ?? [], layers: result.layers ?? [] };
    const total=result.total ?? queue.opportunities.length;
    if(page>0 && !queue.opportunities.length){page=0;return loadQueue(current);}
    node('manage-count').textContent='共 '+total+' 条机会 · 第 '+(page+1)+' / '+Math.max(1,Math.ceil(total/pageSize))+' 页';
    node<HTMLButtonElement>('manage-next').disabled=(page+1)*pageSize>=total;
    node<HTMLButtonElement>('manage-prev').disabled=page===0;
    for (const [kind, rows] of [['opportunity', queue.opportunities], ['layer', queue.layers]] as const) {
      const container=node(kind==='opportunity'?'manage-queue':'manage-layer-queue'); container.replaceChildren();
      if(!rows.length)container.textContent=kind==='opportunity'?'没有符合条件的机会。':'尚无业务图层。';
      for (const row of rows) {
        const id = string(row, kind === 'layer' ? 'layer_id' : 'opportunity_id', kind === 'layer' ? 'layerId' : 'opportunityId');
        const card = document.createElement('article'); card.className = 'rounded-xl border border-white/10 p-4';
        const title = document.createElement('h3'); title.className = 'font-bold text-white';
        title.textContent = kind === 'layer' ? string(row, 'title_zh', 'titleZh') || id : string(row, 'title');
        const metadata = document.createElement('p'); metadata.className = 'mt-1 text-xs text-slate-400';
        const deadline=Date.parse(string(row,'deadline_at','deadlineAt'));
        const formatted=Number.isFinite(deadline)?'截止 '+new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',timeZoneName:'shortOffset'}).format(deadline):'';
        metadata.textContent = [kind === 'layer' ? '图层' : string(row, 'public_ref', 'publicRef'),string(row,'country_code'),string(row,'review_status','reviewStatus'),string(row,'visibility'),formatted].filter(Boolean).map(key=>labels[key]??key).join(' · ');
        card.append(title, metadata);
        if(row.summary){
          const info=document.createElement('p');info.className='mt-2 text-sm';info.textContent=string(row,'summary');card.append(info);
        }
        if(kind==='opportunity'){
          const binding=document.createElement('details');binding.className='mt-2 text-xs';
          const summary=document.createElement('summary');summary.className='cursor-pointer text-cyan-200';
          summary.textContent='ITTer 绑定信息';binding.append(summary);
          for(const [name,value] of [['公开编号',string(row,'public_ref','publicRef')],['已有UUID',id]]){
            const line=document.createElement('div');line.className='mt-2 flex flex-wrap items-center gap-2';
            const code=document.createElement('code');code.className='select-all break-all';code.textContent=value;
            const copy=button('复制'+name);
            copy.addEventListener('click',async()=>{
              if(!access?.canEdit || current!==epoch || !binding.isConnected)return;
              try{
                await navigator.clipboard.writeText(value);
                copy.textContent='已复制'+name;
              }catch{
                const range=document.createRange();range.selectNodeContents(code);
                window.getSelection()?.removeAllRanges();window.getSelection()?.addRange(range);
                copy.textContent='请手动复制选中内容';
              }
            });
            line.append(name,code,copy);binding.append(line);
          }
          card.append(binding);
        }
        if (kind === 'layer' && access?.canEdit) {
          const edit = button('编辑图层设置'); edit.classList.add('mt-3');
          edit.addEventListener('click', () => {
            if (!access?.canEdit) return;
            const form = node<HTMLFormElement>('manage-layer-form');
            for (const [name, value] of Object.entries({ layerId: id, titleZh: string(row, 'title_zh', 'titleZh'), titleEn: string(row, 'title_en', 'titleEn'), geometryType: string(row, 'geometry_type', 'geometryType') })) {
              const field = form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | null;
              if (field) field.value = value;
            }
            const style = row.style as { color?: string } | undefined;
            (form.elements.namedItem('color') as HTMLInputElement).value = style?.color || '#a78bfa';
            (form.elements.namedItem('defaultVisible') as HTMLInputElement).checked = Boolean(row.default_visible ?? row.defaultVisible);
            node<HTMLDetailsElement>('manage-layer-tools').open=true;
            form.scrollIntoView({ behavior: 'smooth', block: 'center' });
            (form.elements.namedItem('titleZh') as HTMLInputElement).focus();
          });
          card.appendChild(edit);
        }
        if (access?.canReview) {
          const controls = document.createElement('div'); controls.className = 'mt-3 flex flex-wrap gap-2';
          for (const [label, reviewStatus, visibility] of [
            ['通过 · 内部成员可见', 'reviewed', 'internal'], ['通过 · 公开可见', 'reviewed', 'public'], ['退回', 'rejected', 'internal']
          ]) {
            if(reviewStatus===string(row,'review_status','reviewStatus') && visibility===string(row,'visibility'))continue;
            const review = button(label);
            if(visibility==='internal' && reviewStatus==='reviewed')review.className='rounded-lg bg-cyan-300 px-3 py-2 text-xs font-bold text-slate-950';
            review.addEventListener('click', () => void run(async () => {
              if (!access?.canReview) throw new Error('审核权限已失效，请刷新权限。');
              if (visibility === 'public' && !window.confirm('将此资料及已审核内容公开展示，确认已核查来源与公开范围？')) return;
              const current = epoch;
              review.disabled = true;
              try {
                await callOceanHubData(kind === 'layer' ? 'review_layer' : 'review_opportunity', {
                  [kind === 'layer' ? 'layerId' : 'opportunityId']: id, reviewStatus, visibility
                });
                if (current !== epoch) return;
                status('审核状态已更新。'); await loadQueue(current);
              } finally { review.disabled = false; }
            }));
            controls.appendChild(review);
          }
          card.appendChild(controls);
        }
        container.appendChild(card);
      }
    }
    node('manage-documents').replaceChildren();
    const featureSelect = node<HTMLSelectElement>('manage-feature-layer');
    const documentSelect = node<HTMLSelectElement>('manage-document-target');
    const previousFeature = featureSelect.value; const previousDocument = documentSelect.value;
    featureSelect.replaceChildren(); documentSelect.replaceChildren();
    const addOption = (select: HTMLSelectElement, value: string, label: string) => {
      const option = document.createElement('option'); option.value = value; option.textContent = label; select.appendChild(option);
    };
    for (const row of queue.layers) {
      const id = string(row, 'layer_id', 'layerId'); const label = string(row, 'title_zh', 'titleZh') || id;
      addOption(featureSelect, id, label); addOption(documentSelect, `layer:${id}`, `图层 · ${label}`);
    }
    for (const row of queue.opportunities) addOption(documentSelect, `opportunity:${string(row, 'opportunity_id', 'opportunityId')}`, `ITT · ${string(row, 'title')}`);
    if ([...featureSelect.options].some(option => option.value === previousFeature)) featureSelect.value = previousFeature;
    if ([...documentSelect.options].some(option => option.value === previousDocument)) documentSelect.value = previousDocument;
  }

  node('manage-login').addEventListener('click', openOceanHubAccount);
  node('manage-refresh').addEventListener('click', () => void run(refreshAccess));
  node('manage-load-queue').addEventListener('click', () => void run(() => loadQueue()));
  const searchForm=node<HTMLFormElement>('manage-search');
  searchForm.addEventListener('submit',event=>{
    event.preventDefault(); search=String(new FormData(searchForm).get('search')??'').trim();
    page=0;void run(()=>loadQueue());
  });
  searchForm.addEventListener('reset',()=>{search='';pending.checked=false;page=0;if(access?.canEdit)void run(()=>loadQueue());});
  pending.addEventListener('change',()=>{page=0;void run(()=>loadQueue());});
  jump.addEventListener('click',()=>{
    search='';searchForm.querySelector('input')!.value='';pending.checked=true;
    pending.dispatchEvent(new Event('change'));
    node('queue-title').scrollIntoView({block:'start'});
  });
  for(const [id,offset] of [['manage-prev',-1],['manage-next',1]] as const){
    node(id).addEventListener('click',()=>{page=Math.max(0,page+offset);void run(()=>loadQueue());});
  }
  rawInput.addEventListener('input',()=>{fileInput.value=''; resetPreview();});
  fileInput.addEventListener('change',()=>void run(async()=>{
    resetPreview(); rawInput.value='';
    node<HTMLDetailsElement>('manage-advanced').open=false;
    const file=fileInput.files?.[0]; if(!file)return;
    if(file.size>8*1024*1024){feedback('资料包超过 8 MiB，请拆分后导入。');return;}
    const gen=importGeneration,current=epoch;
    const text=await file.text();
    if(gen!==importGeneration || current!==epoch || !access?.canEdit)return;
    rawInput.value=text.replace(/^\uFEFF/,'');
    node('manage-file-label').textContent=file.name;
    await importBundle(true);
  }));
  async function importBundle(dryRun: boolean): Promise<void> {
    if (!access?.canEdit) throw new Error('没有资料导入权限。');
    const raw=rawInput.value;
    if(!dryRun && (!validatedBundle || validatedBundle!==raw))throw new Error('资料已变更，请重新检查。');
    const current=epoch,gen=++importGeneration;
    validate.disabled=commit.disabled=true;
    const expected=snapshot;
    validatedBundle=snapshot='';
    feedback(dryRun?'正在检查资料…':'正在提交…');
    try{
      let bundle;
      try {bundle=JSON.parse(raw);} catch {throw new Error('无法解析 JSON，请检查文件格式。');}
      const issues=intakeIssues(bundle);
      const result:Report=issues.length?{ok:false,errors:issues}:
        await callOceanHubData<Report>('import_bundle',{bundle,dryRun,...(!dryRun?{snapshot:expected}:{})});
      if(current!==epoch || gen!==importGeneration)return;
      renderReport(result,bundle);
      if(!result.ok || result.errors?.length){feedback('检查未通过，请修正后重试。');return;}
      if(dryRun){
        if(!result.snapshot){feedback('服务端暂不支持增量导入，请更新后再试。');return;}
        validatedBundle=raw;snapshot=result.snapshot;
        commit.disabled=false;
        feedback(result.summary?.changed?'变更记录将暂时从地图撤下，复审后恢复。':'检查通过。未变更的机会保留审核状态。');
      }else{
        const message='资料已导入内部待审核区。未变更的机会保留审核状态。';
        feedback(message); status(message);
        page=0;search='';searchForm.querySelector('input')!.value='';jump.hidden=false;
        await loadQueue(current);
      }
    }catch(error){
      if(current===epoch && gen===importGeneration)feedback(error instanceof Error?error.message:'操作失败，请重试。');
    }finally{if(current===epoch && gen===importGeneration)validate.disabled=false;}
  }
  validate.addEventListener('click',()=>void run(()=>importBundle(true)));
  commit.addEventListener('click',()=>void run(()=>importBundle(false)));
  node<HTMLFormElement>('manage-layer-form').addEventListener('submit', event => {
    event.preventDefault(); void run(async () => {
      if (!access?.canEdit) throw new Error('没有图层编辑权限。');
      const current = epoch;
      const form = new FormData(event.currentTarget as HTMLFormElement);
      await callOceanHubData('upsert_layer', { layer: {
        layerId: form.get('layerId'), titleZh: form.get('titleZh'), titleEn: form.get('titleEn'), geometryType: form.get('geometryType'),
        style: { color: form.get('color') }, defaultVisible: form.has('defaultVisible'), minZoom: 0, maxZoom: 22, visibility: 'internal'
      } });
      if (current !== epoch) return;
      status('图层已保存为内部待审核草稿。'); await loadQueue(current);
    });
  });
  node<HTMLFormElement>('manage-feature-form').addEventListener('submit', event => {
    event.preventDefault(); void run(async () => {
      if (!access?.canEdit) throw new Error('没有图层编辑权限。');
      const current = epoch;
      const layerId = node<HTMLSelectElement>('manage-feature-layer').value;
      const file = node<HTMLInputElement>('manage-feature-file').files?.[0]; if (!file) throw new Error('请选择 GeoJSON 文件。');
      if (file.size > 8 * 1024 * 1024) throw new Error('文件超过 8 MiB，请拆分后导入。');
      const raw = JSON.parse(await file.text());
      if (current !== epoch || !access?.canEdit) return;
      const features = Array.isArray(raw) ? raw : raw.type === 'FeatureCollection' ? raw.features : raw.type === 'Feature' ? [raw] : null;
      if (!Array.isArray(features)) throw new Error('文件须为 GeoJSON Feature 或 FeatureCollection。');
      await callOceanHubData('import_features', { layerId, features });
      if (current !== epoch) return;
      status('图层要素已提交，等待管理员审核。'); await loadQueue(current);
    });
  });
  node<HTMLFormElement>('manage-document-form').addEventListener('submit', event => {
    event.preventDefault(); void run(async () => {
      if (!access?.canEdit) throw new Error('没有附件上传权限。');
      const current = epoch;
      const documentTarget = target();
      const file = node<HTMLInputElement>('manage-document-file').files?.[0]; if (!file) throw new Error('请选择附件。');
      if (file.size > 8 * 1024 * 1024) throw new Error('附件超过 8 MiB，请拆分后上传。');
      const buffer = await file.arrayBuffer();
      const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buffer))].map(value => value.toString(16).padStart(2, '0')).join('');
      if (current !== epoch || !access?.canEdit) return;
      let binary = ''; const bytes = new Uint8Array(buffer);
      for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
      await callOceanHubData('upload_document', { ...documentTarget, filename: file.name, mimeType: file.type || 'application/octet-stream', base64: btoa(binary), sha256 });
      if (current !== epoch) return;
      status('私有附件已上传，访问范围跟随所关联资料。');
      node<HTMLInputElement>('manage-document-file').value = '';
    });
  });
  node('manage-list-documents').addEventListener('click', () => void run(async () => {
    const current = epoch;
    const result = await callOceanHubData<{ documents: QueueRow[] }>('list_documents', target());
    if (current !== epoch) return;
    const container = node('manage-documents'); container.replaceChildren();
    for (const attachment of result.documents ?? []) {
      const row = document.createElement('div'); row.className = 'flex flex-wrap items-center gap-3';
      const label = document.createElement('span'); label.textContent = string(attachment, 'filename', 'fileName');
      const download = button('获取短时下载链接');
      download.addEventListener('click', () => void run(async () => {
        const result = await callOceanHubData<{ signedUrl: string; expiresIn: number }>('sign_document', { documentId: string(attachment, 'document_id', 'documentId') || string(attachment, 'id') });
        if (current !== epoch) return;
        const url = new URL(result.signedUrl);
        if (url.origin !== new URL(oceanhubBackend.supabaseUrl).origin || url.protocol !== 'https:') throw new Error('下载链接来源无效。');
        const link = document.createElement('a'); link.href = url.href; link.target = '_blank'; link.rel = 'noopener noreferrer';
        link.className = 'text-cyan-300 underline'; link.textContent = `打开附件（${result.expiresIn} 秒有效）`;
        row.appendChild(link); download.remove();
      }));
      row.append(label, download); container.appendChild(row);
    }
    if (!container.children.length) container.textContent = '暂无附件。';
  }));
  let userId = getOceanHubAccountState()?.user?.id ?? null;
  subscribeOceanHubAccount(state => {
    const next = state.user?.id ?? null;
    if (next !== userId) { userId = next; clearPrivateState(); status(''); void run(refreshAccess); }
  });
  await run(refreshAccess);
}
