import { getOceanHubAccountState, openOceanHubAccount, subscribeOceanHubAccount } from '../account';
import { oceanhubBackend } from '../oceanhubBackend';
import { callOceanHubData, type OceanHubAccess } from './dataApi';

type QueueRow = Record<string, unknown>;
type Queue = { opportunities: QueueRow[]; layers: QueueRow[] };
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
  let queue: Queue = { opportunities: [], layers: [] };
  const status = (message: string) => { node('manage-status').textContent = message; };
  const run = async (task: () => Promise<void>) => {
    const current = epoch;
    try { await task(); } catch (error) { if (current === epoch) status(error instanceof Error ? error.message : '操作失败，请重试。'); }
  };
  function clearPrivateState(): void {
    epoch++;
    access = null;
    validatedBundle = '';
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
      node('manage-identity').textContent = `${result.user.email || '已登录'} · ${result.membership?.role || (result.canReview ? 'admin' : result.isGlobalAdmin ? '共享后台只读角色' : '未获内部授权')}`;
      node('manage-editor').hidden = !result.canEdit;
      status(result.canEdit ? '资料导入后保持内部待审核，发布需管理员审核。'
        : '此账号没有编辑权限。请联系管理员授权；已授权的浏览成员可在实时地图查看资料。');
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
    const result = await callOceanHubData<Queue>('queue');
    if (current !== epoch) return;
    queue = { opportunities: result.opportunities ?? [], layers: result.layers ?? [] };
    const container = node('manage-queue'); container.replaceChildren();
    for (const [kind, rows] of [['opportunity', queue.opportunities], ['layer', queue.layers]] as const) {
      for (const row of rows) {
        const id = string(row, kind === 'layer' ? 'layer_id' : 'opportunity_id', kind === 'layer' ? 'layerId' : 'opportunityId');
        const card = document.createElement('article'); card.className = 'rounded-xl border border-white/10 p-4';
        const title = document.createElement('h3'); title.className = 'font-bold text-white';
        title.textContent = kind === 'layer' ? string(row, 'title_zh', 'titleZh') || id : string(row, 'title');
        const metadata = document.createElement('p'); metadata.className = 'mt-1 text-xs text-slate-400';
        metadata.textContent = `${kind === 'layer' ? '图层' : string(row, 'public_ref', 'publicRef')} · ${string(row, 'review_status', 'reviewStatus')} · ${string(row, 'visibility')}`;
        card.append(title, metadata);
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
            const review = button(label);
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
    if (!container.children.length) container.textContent = '尚无已导入的 ITT 或业务图层。';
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
  node<HTMLTextAreaElement>('manage-bundle').addEventListener('input', () => { validatedBundle = ''; node<HTMLButtonElement>('manage-import').disabled = true; });
  node<HTMLInputElement>('manage-bundle-file').addEventListener('change', () => void run(async () => {
    const current = epoch;
    const file = node<HTMLInputElement>('manage-bundle-file').files?.[0]; if (!file) return;
    if (file.size > 8 * 1024 * 1024) throw new Error('资料包超过 8 MiB，请拆分后导入。');
    const text = await file.text();
    if (current !== epoch || !access?.canEdit) return;
    node<HTMLTextAreaElement>('manage-bundle').value = text;
    validatedBundle = ''; node<HTMLButtonElement>('manage-import').disabled = true;
  }));
  async function importBundle(dryRun: boolean): Promise<void> {
    if (!access?.canEdit) throw new Error('没有资料导入权限。');
    const raw = node<HTMLTextAreaElement>('manage-bundle').value;
    if (!dryRun && validatedBundle !== raw) throw new Error('资料已变更，请重新检查。');
    const current = epoch;
    const result = await callOceanHubData<{ ok: boolean; errors?: unknown[]; warnings?: unknown[]; counts?: unknown }>('import_bundle', { bundle: JSON.parse(raw), dryRun });
    if (current !== epoch) return;
    node('manage-import-report').textContent = JSON.stringify({ ok: result.ok, counts: result.counts, errors: result.errors, warnings: result.warnings }, null, 2);
    validatedBundle = dryRun && result.ok !== false && !result.errors?.length ? raw : '';
    node<HTMLButtonElement>('manage-import').disabled = !validatedBundle;
    if (result.ok === false || result.errors?.length) { status('请修正资料包后重新检查。'); return; }
    status(dryRun ? (validatedBundle ? '检查通过，可导入内部待审核区。' : '请修正资料包后重新检查。') : '资料已导入内部待审核区。');
    if (!dryRun) await loadQueue();
  }
  node('manage-validate').addEventListener('click', () => void run(() => importBundle(true)));
  node('manage-import').addEventListener('click', () => void run(() => importBundle(false)));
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
