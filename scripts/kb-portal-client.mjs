/**
 * Internal-member-only Knowledge Base portal client.
 *
 * Security invariants:
 *   - Uses the shared Hao Apps account shell (`src/lib/account.ts`).
 *   - Exchanges the user's Supabase Bearer JWT via same-origin `POST /kb/session`
 *     for a short-lived HttpOnly cookie scoped to `/kb/`.
 *   - Fetches the chapter manifest strictly from `GET /kb/api/manifest` with
 *     `cache: 'no-store'` — nothing sensitive is bundled in the static site.
 *   - Clears DOM state AND calls `DELETE /kb/session` synchronously on sign-out
 *     or account switch; late responses are discarded via generation counter.
 *   - Does not persist KB metadata or content to localStorage/sessionStorage/IDB.
 */
import {
  getOceanHubAccountState,
  getOceanHubAccessToken,
  openOceanHubAccount,
  subscribeOceanHubAccount
} from '../src/lib/account.ts';

const PRIMARY_KB_ORIGIN = 'https://oceanhub.zhihaol.eu.org';
const ADMIN_CONSOLE_URL = 'https://liuh886.github.io/admin/';

const STATUS_LABELS = {
  checking: '正在校验统一账号与内部授权…',
  signed_out: '请使用统一 Hao Apps 账号登录。本知识库仅向 OceanHub 内部授权成员开放。',
  unauthorized: '当前账号无权访问知识库（需开通 kb 模块权限或 OceanHub 内部授权）。请联系 Owner 在统一后台配置。',
  unavailable: '知识库服务暂不可用，请稍后重试。',
  wrong_host: `知识库受服务端鉴权与私有存储保护，仅在 ${PRIMARY_KB_ORIGIN}/kb/ 提供访问。`
};

function formatKbRoleLabel(role, isOwner) {
  if (isOwner || role === 'owner') return 'Owner · 最高权限';
  if (role === 'admin') return 'Admin · 管理员';
  if (role === 'analyst') return 'Analyst · 分析编辑';
  if (role === 'viewer') return 'Viewer · 只读成员';
  return `内部授权 · ${String(role || 'member')}`;
}

function byId(id) {
  return document.getElementById(id);
}

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== '') node.textContent = text;
  return node;
}

function pad2(num) {
  return String(num).padStart(2, '0');
}

function safeKbHref(rawHref) {
  const clean = String(rawHref || '').trim().replace(/^\/+/, '');
  if (!clean.startsWith('kb/reader/')) return '/kb/';
  if (clean.includes('..') || clean.includes('\\')) return '/kb/';
  return `/${clean}`;
}

export function initKbPortal() {
  const root = byId('kb-portal');
  if (!root) return;

  const els = {
    stateWrap: byId('kb-state-wrap'),
    state: byId('kb-state'),
    loginPrimary: byId('kb-login-primary'),
    hostLink: byId('kb-host-link'),
    loginBtn: byId('kb-login'),
    adminLink: byId('kb-admin-link'),
    refreshBtn: byId('kb-refresh'),
    openReaderBtn: byId('kb-open-reader'),
    openSandboxBtn: byId('kb-open-sandbox'),
    cardWrap: byId('kb-card-wrap'),
    roleBadge: byId('kb-role-badge'),
    version: byId('kb-version'),
    title: byId('kb-title'),
    subtitle: byId('kb-subtitle'),
    summary: byId('kb-summary'),
    kpis: byId('kb-kpis'),
    routes: byId('kb-routes'),
    drawerToggle: byId('kb-drawer-toggle'),
    drawerChevron: byId('kb-drawer-chevron'),
    drawer: byId('kb-drawer'),
    tabs: byId('kb-part-tabs'),
    chapters: byId('kb-chapter-grid'),
    notice: byId('kb-redaction-notice')
  };

  const allowLocalMock = root.dataset.allowLocalMock === '1';
  const onSupportedHost =
    window.location.origin === PRIMARY_KB_ORIGIN ||
    ((window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost') && allowLocalMock);

  const state = {
    generation: 0,
    controller: null,
    userId: null,
    activeTab: 'ALL',
    manifest: null
  };

  function setStatus(kind, message) {
    if (!els.state) return;
    els.state.dataset.kind = kind;
    els.state.textContent = message;
  }

  function clearPrivateDom() {
    state.manifest = null;
    state.activeTab = 'ALL';
    if (els.cardWrap) els.cardWrap.hidden = true;
    if (els.adminLink) els.adminLink.hidden = true;
    if (els.openReaderBtn) els.openReaderBtn.hidden = true;
    if (els.openSandboxBtn) els.openSandboxBtn.hidden = true;
    if (els.refreshBtn) els.refreshBtn.hidden = true;
    if (els.kpis) els.kpis.replaceChildren();
    if (els.routes) els.routes.replaceChildren();
    if (els.tabs) els.tabs.replaceChildren();
    if (els.chapters) els.chapters.replaceChildren();
    if (els.title) els.title.textContent = '';
    if (els.subtitle) els.subtitle.textContent = '';
    if (els.summary) els.summary.textContent = '';
    if (els.version) els.version.textContent = '';
    if (els.roleBadge) {
      els.roleBadge.textContent = '';
      els.roleBadge.classList.remove('is-owner');
    }
    if (els.notice) els.notice.textContent = '';
    if (els.drawer) els.drawer.hidden = true;
    if (els.drawerToggle) els.drawerToggle.setAttribute('aria-expanded', 'false');
    if (els.drawerChevron) els.drawerChevron.classList.remove('is-open');
  }

  async function clearServerSession() {
    if (!onSupportedHost) return;
    try {
      await fetch('/kb/session', {
        method: 'DELETE',
        credentials: 'same-origin',
        cache: 'no-store'
      });
    } catch {
      // Best-effort clear; short cookie TTL bounds exposure even offline.
    }
  }

  function showWrongHost() {
    clearPrivateDom();
    setStatus('wrong_host', STATUS_LABELS.wrong_host);
    if (els.stateWrap) els.stateWrap.hidden = false;
    if (els.loginPrimary) els.loginPrimary.hidden = true;
    if (els.loginBtn) els.loginBtn.hidden = true;
    if (els.hostLink) {
      els.hostLink.href = `${PRIMARY_KB_ORIGIN}/kb/`;
      els.hostLink.hidden = false;
    }
  }

  function showState(kind, message, { showLogin = false, showRefresh = false } = {}) {
    clearPrivateDom();
    setStatus(kind, message);
    if (els.stateWrap) els.stateWrap.hidden = false;
    if (els.loginPrimary) els.loginPrimary.hidden = !showLogin;
    if (els.refreshBtn) els.refreshBtn.hidden = !showRefresh;
  }

  function applyChapterFilter(tabCode, rangeStart = 0, rangeEnd = 0) {
    state.activeTab = tabCode;
    if (els.tabs) {
      els.tabs.querySelectorAll('[data-kb-tab]').forEach((btn) => {
        const active = btn.getAttribute('data-kb-tab') === tabCode;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', String(active));
      });
    }
    if (els.chapters) {
      els.chapters.querySelectorAll('[data-kb-chapter]').forEach((item) => {
        if (tabCode === 'ALL') {
          item.hidden = false;
          return;
        }
        const num = Number(item.getAttribute('data-chapter-num') || 0);
        item.hidden = num < rangeStart || num > rangeEnd;
      });
    }
  }

  function renderManifest(manifest, sessionData) {
    if (!manifest || !Array.isArray(manifest.chapters)) {
      showState('unavailable', STATUS_LABELS.unavailable, { showRefresh: true });
      return;
    }
    state.manifest = manifest;
    const workspaceRole = sessionData?.workspaceRole || sessionData?.role || 'member';
    const isOwner = sessionData?.isOwner === true || workspaceRole === 'owner';

    if (els.version) els.version.textContent = String(manifest.version || manifest.updated_at || '');
    if (els.roleBadge) {
      els.roleBadge.textContent = formatKbRoleLabel(workspaceRole, isOwner);
      els.roleBadge.classList.toggle('is-owner', isOwner);
    }
    if (els.adminLink) {
      els.adminLink.href = ADMIN_CONSOLE_URL;
      els.adminLink.hidden = !(isOwner || sessionData?.scopes?.member_manage === true);
    }
    if (els.title) els.title.textContent = String(manifest.title_zh || '海洋工程勘察知识库');
    if (els.subtitle) els.subtitle.textContent = String(manifest.title_en || '');
    if (els.summary) els.summary.textContent = String(manifest.summary_zh || '');
    if (els.notice) els.notice.textContent = String(manifest.redaction_notice || '');

    const stats = manifest.stats || {};
    const kpiItems = [
      { value: stats.parts, label: '篇' },
      { value: stats.chapters, label: '章' },
      { value: stats.sections, label: '节' },
      { value: stats.tables, label: '表' },
      { value: stats.campaigns, label: '项目批次' },
      { value: stats.images, label: '工程图件' }
    ].filter((item) => Number.isFinite(Number(item.value)));

    if (els.kpis) {
      els.kpis.replaceChildren();
      kpiItems.forEach((item, idx) => {
        const span = el('span', 'kb-kpi');
        span.setAttribute('role', 'listitem');
        if (idx > 0) {
          const sep = el('span', 'kb-kpi-sep', '·');
          sep.setAttribute('aria-hidden', 'true');
          span.append(sep);
        }
        span.append(el('span', 'kb-kpi-val', String(item.value)));
        span.append(el('span', 'kb-kpi-lbl', item.label));
        els.kpis.append(span);
      });
    }

    if (els.routes) {
      els.routes.replaceChildren();
      (Array.isArray(manifest.quick_routes) ? manifest.quick_routes : []).forEach((route) => {
        const a = el('a', 'kb-route-pill');
        a.href = safeKbHref(route.href);
        a.setAttribute('data-astro-reload', '');
        a.append(el('span', '', String(route.label_zh || route.label_en || '')));
        const arrow = el('span', 'kb-route-arrow', '↗');
        arrow.setAttribute('aria-hidden', 'true');
        a.append(arrow);
        els.routes.append(a);
      });
    }

    if (els.tabs) {
      els.tabs.replaceChildren();
      const allBtn = el('button', 'kb-part-tab is-active', `全部 (${manifest.chapters.length})`);
      allBtn.type = 'button';
      allBtn.setAttribute('role', 'tab');
      allBtn.setAttribute('aria-selected', 'true');
      allBtn.setAttribute('data-kb-tab', 'ALL');
      allBtn.addEventListener('click', () => applyChapterFilter('ALL'));
      els.tabs.append(allBtn);

      (Array.isArray(manifest.parts) ? manifest.parts : []).forEach((part) => {
        const btn = el('button', 'kb-part-tab', String(part.name || part.code || ''));
        btn.type = 'button';
        btn.setAttribute('role', 'tab');
        btn.setAttribute('aria-selected', 'false');
        btn.setAttribute('data-kb-tab', String(part.code || ''));
        const start = Number(part.range?.[0] || 0);
        const end = Number(part.range?.[1] || 0);
        btn.addEventListener('click', () => applyChapterFilter(String(part.code || ''), start, end));
        els.tabs.append(btn);
      });
    }

    if (els.chapters) {
      els.chapters.replaceChildren();
      manifest.chapters.forEach((ch) => {
        const link = el('a', 'kb-chapter-item');
        link.href = safeKbHref(ch.deep_link);
        link.setAttribute('data-astro-reload', '');
        link.setAttribute('data-kb-chapter', '');
        link.setAttribute('data-chapter-num', String(ch.number));

        const meta = el('div', 'kb-chapter-meta');
        meta.append(el('span', 'kb-chapter-num', `CH ${pad2(ch.number)}`));
        meta.append(el('span', 'kb-chapter-sec', `${ch.section_count || 0} 节`));
        link.append(meta);
        link.append(el('div', 'kb-chapter-title', String(ch.title || '')));
        link.append(el('div', 'kb-chapter-q', String(ch.question || '')));
        els.chapters.append(link);
      });
    }

    if (els.openReaderBtn) {
      els.openReaderBtn.href = safeKbHref(manifest.entry_url || 'kb/reader/');
      els.openReaderBtn.hidden = false;
    }
    if (els.openSandboxBtn) {
      els.openSandboxBtn.href = safeKbHref(manifest.sandbox_url || 'kb/reader/sandbox-3d.html');
      els.openSandboxBtn.hidden = false;
    }
    if (els.stateWrap) els.stateWrap.hidden = true;
    if (els.loginPrimary) els.loginPrimary.hidden = true;
    if (els.refreshBtn) els.refreshBtn.hidden = false;
    if (els.cardWrap) els.cardWrap.hidden = false;
  }

  async function syncSessionAndLoad() {
    if (!onSupportedHost) {
      showWrongHost();
      return;
    }
    const generation = ++state.generation;
    state.controller?.abort();
    const controller = new AbortController();
    state.controller = controller;
    showState('checking', STATUS_LABELS.checking);

    try {
      const account = getOceanHubAccountState();
      const token = await getOceanHubAccessToken({ waitForShell: true });
      if (generation !== state.generation) return;
      if (!token) {
        await clearServerSession();
        showState('signed_out', STATUS_LABELS.signed_out, { showLogin: true });
        return;
      }

      const nextUserId = account?.user?.id ?? null;
      if (state.userId && nextUserId && state.userId !== nextUserId) {
        await clearServerSession();
      }
      state.userId = nextUserId;

      const sessionRes = await fetch('/kb/session', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json'
        },
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal
      });
      if (generation !== state.generation) return;

      if (sessionRes.status === 401) {
        showState('signed_out', STATUS_LABELS.signed_out, { showLogin: true });
        return;
      }
      if (sessionRes.status === 403) {
        showState('unauthorized', STATUS_LABELS.unauthorized, { showLogin: true, showRefresh: true });
        return;
      }
      if (!sessionRes.ok) {
        showState('unavailable', STATUS_LABELS.unavailable, { showRefresh: true });
        return;
      }
      const sessionData = await sessionRes.json();

      const manifestRes = await fetch('/kb/api/manifest', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal
      });
      if (generation !== state.generation) return;
      if (manifestRes.status === 401 || manifestRes.status === 403) {
        showState('unauthorized', STATUS_LABELS.unauthorized, { showLogin: true, showRefresh: true });
        return;
      }
      if (!manifestRes.ok) {
        showState('unavailable', STATUS_LABELS.unavailable, { showRefresh: true });
        return;
      }
      const manifest = await manifestRes.json();
      if (generation !== state.generation) return;
      renderManifest(manifest, sessionData);
    } catch (err) {
      if (err?.name === 'AbortError') return;
      if (generation !== state.generation) return;
      showState('unavailable', STATUS_LABELS.unavailable, { showRefresh: true });
    }
  }

  els.loginBtn?.addEventListener('click', () => openOceanHubAccount());
  els.loginPrimary?.addEventListener('click', () => openOceanHubAccount());
  els.refreshBtn?.addEventListener('click', () => void syncSessionAndLoad());
  els.drawerToggle?.addEventListener('click', () => {
    if (!els.drawer || !els.drawerToggle) return;
    const expanded = els.drawerToggle.getAttribute('aria-expanded') !== 'true';
    els.drawerToggle.setAttribute('aria-expanded', String(expanded));
    els.drawer.hidden = !expanded;
    els.drawerChevron?.classList.toggle('is-open', expanded);
  });

  if (onSupportedHost) {
    subscribeOceanHubAccount((account) => {
      const nextUserId = account?.user?.id ?? null;
      if (!nextUserId) {
        state.generation += 1;
        state.controller?.abort();
        state.userId = null;
        void clearServerSession();
        showState('signed_out', STATUS_LABELS.signed_out, { showLogin: true });
        return;
      }
      if (state.userId && state.userId !== nextUserId) {
        clearPrivateDom();
      }
      void syncSessionAndLoad();
    });
    void syncSessionAndLoad();
  } else {
    showWrongHost();
  }
}
