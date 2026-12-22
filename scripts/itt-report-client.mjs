/**
 * Protected personal ITT report client.
 *
 * Security rules:
 *   - Uses the unified Hao Apps account session (src/lib/account).
 *   - Calls only the caller-scoped Supabase RPCs om_my_itt_report /
 *     om_my_itt_detail with the user JWT and cache: 'no-store'.
 *   - Never writes private report data to localStorage, sessionStorage,
 *     IndexedDB, the URL, document.title or analytics.
 *   - Clears DOM and in-memory report state synchronously on sign-out or
 *     account switch; late responses are discarded by generation.
 *   - 16:9 presentation mode freezes the already-loaded response, hides
 *     navigation and sensitive fields, and restores on exit without refetching.
 */
import {
  getOceanHubAccountState,
  getOceanHubAccessToken,
  openOceanHubAccount,
  subscribeOceanHubAccount
} from '../src/lib/account.ts';
import { oceanhubBackend } from '../src/lib/oceanhubBackend.ts';

const STAGE_LABELS = {
  watch: '观察',
  identified: '已识别',
  tender: '招标',
  bidding: '投标中',
  submitted: '已提交',
  awarded: '已授标',
  closed: '已关闭',
  cancelled: '已取消'
};

const BUCKET_LABELS = {
  overdue: '已逾期未关闭',
  future_7d: '未来 7 天到期',
  later: '后续到期',
  missing_deadline: '缺截止日期',
  closed: '已关闭'
};

const STATUS_LABELS = {
  loading: '正在读取…',
  signed_out: '请使用统一账号登录查看个人 ITT 汇报。',
  unauthorized: '当前账号无权读取个人 ITT 汇报（仅限被指派的本人账号）。',
  error: '读取个人 ITT 汇报失败，请稍后重试。'
};

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== '') node.textContent = text;
  return node;
}

function byId(id) {
  return document.getElementById(id);
}

function parseTime(value) {
  if (!value) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp) : null;
}

function formatShanghai(value) {
  const date = parseTime(value);
  if (!date) return '—';
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
}

function formatNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  return new Intl.NumberFormat('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(number);
}

function formatDurationHours(hours) {
  const abs = Math.abs(hours);
  if (abs >= 48) {
    const days = Math.floor(abs / 24);
    const rest = Math.round(abs - days * 24);
    return `${days} 天 ${rest} 小时`;
  }
  if (abs >= 1) return `${+(abs.toFixed(1))} 小时`;
  return `${Math.max(1, Math.round(abs * 60))} 分钟`;
}

function formatTimeToDeadline(row, asOf) {
  if (!row?.deadline_at) return '缺截止日期';
  let hours = Number(row.time_to_deadline_hours);
  if (!Number.isFinite(hours)) {
    const deadline = parseTime(row.deadline_at);
    const base = parseTime(asOf);
    if (!deadline || !base) return '—';
    hours = (deadline.getTime() - base.getTime()) / 3600000;
  }
  if (hours < 0) return `已逾期 ${formatDurationHours(hours)}`;
  if (hours === 0) return '截止时刻已到';
  return `剩余 ${formatDurationHours(hours)}`;
}

function bucketClass(bucket) {
  if (bucket === 'overdue') return 'itt-badge itt-badge-overdue';
  if (bucket === 'future_7d') return 'itt-badge itt-badge-soon';
  if (bucket === 'missing_deadline') return 'itt-badge itt-badge-missing';
  if (bucket === 'closed') return 'itt-badge itt-badge-closed';
  return 'itt-badge itt-badge-later';
}

function isUnauthorizedStatus(status, payload) {
  if (status === 401 || status === 403) return true;
  if (payload?.code === '42501') return true;
  return typeof payload?.message === 'string' && /permission denied|not available|authentication required/i.test(payload.message);
}

function sortRows(rows) {
  return [...rows].sort((left, right) => {
    const a = parseTime(left?.deadline_at)?.getTime() ?? Number.POSITIVE_INFINITY;
    const b = parseTime(right?.deadline_at)?.getTime() ?? Number.POSITIVE_INFINITY;
    if (a !== b) return a - b;
    return String(left?.opportunity_id ?? '').localeCompare(String(right?.opportunity_id ?? ''));
  });
}

export function initIttReport() {
  const root = byId('itt-report');
  if (!root) return;
  const els = {
    state: byId('itt-state'),
    stateWrap: byId('itt-state-wrap'),
    loginPrimary: byId('itt-login-primary'),
    login: byId('itt-login'),
    refresh: byId('itt-refresh'),
    present: byId('itt-present'),
    exitPresent: byId('itt-exit-present'),
    meta: byId('itt-meta'),
    content: byId('itt-content'),
    detail: byId('itt-detail'),
    detailBody: byId('itt-detail-body'),
    detailClose: byId('itt-detail-close'),
    rows: byId('itt-rows'),
    rowsSection: byId('itt-rows-section'),
    empty: byId('itt-empty'),
    amounts: byId('itt-amounts'),
    amountsNote: byId('itt-amounts-note'),
    summaryNote: byId('itt-summary-note'),
    asOf: byId('itt-as-of'),
    asOfOriginal: byId('itt-asof-original'),
    version: byId('itt-version'),
    cards: {
      future_7d: byId('itt-card-future7d'),
      overdue_open: byId('itt-card-overdue'),
      needs_decision: byId('itt-card-decision'),
      missing_deadline: byId('itt-card-missing')
    }
  };

  const state = {
    generation: 0,
    detailGeneration: 0,
    controller: null,
    report: null,
    rows: [],
    userId: null,
    accessToken: null,
    presenting: false,
    frozenReport: null,
    loaded: false
  };

  function setStatus(kind, message) {
    if (!els.state) return;
    els.state.dataset.kind = kind;
    els.state.textContent = message;
  }

  function clearSummary() {
    for (const node of Object.values(els.cards)) if (node) node.textContent = '—';
    if (els.summaryNote) els.summaryNote.textContent = '';
    if (els.amounts) els.amounts.replaceChildren();
    if (els.amountsNote) els.amountsNote.textContent = '';
  }

  function clearPrivateState() {
    state.generation += 1;
    state.detailGeneration += 1;
    state.controller?.abort();
    state.controller = null;
    state.report = null;
    state.rows = [];
    state.frozenReport = null;
    state.presenting = false;
    state.loaded = false;
    state.accessToken = null;
    state.userId = null;
    document.body.classList.remove('itt-presenting');
    if (els.content) els.content.hidden = true;
    if (els.meta) els.meta.hidden = true;
    if (els.detail) els.detail.hidden = true;
    if (els.detailBody) els.detailBody.replaceChildren();
    if (els.rows) els.rows.replaceChildren();
    if (els.empty) els.empty.hidden = true;
    clearSummary();
    if (els.present) els.present.hidden = true;
    if (els.exitPresent) els.exitPresent.hidden = true;
    if (els.refresh) els.refresh.hidden = true;
  }

  function showSignedOut() {
    clearPrivateState();
    setStatus('signed_out', STATUS_LABELS.signed_out);
    if (els.stateWrap) els.stateWrap.hidden = false;
    if (els.state) els.state.hidden = false;
    if (els.loginPrimary) els.loginPrimary.hidden = false;
    if (els.login) els.login.hidden = false;
  }

  function showLoading() {
    setStatus('loading', '正在读取个人 ITT 汇报…');
    if (els.stateWrap) els.stateWrap.hidden = false;
    if (els.state) els.state.hidden = false;
    if (els.loginPrimary) els.loginPrimary.hidden = true;
    if (els.login) els.login.hidden = false;
    if (els.refresh) els.refresh.hidden = true;
    if (els.present) els.present.hidden = true;
  }

  function showUnauthorized() {
    clearPrivateState();
    setStatus('unauthorized', STATUS_LABELS.unauthorized);
    if (els.stateWrap) els.stateWrap.hidden = false;
    if (els.state) els.state.hidden = false;
    if (els.loginPrimary) els.loginPrimary.hidden = false;
    if (els.login) els.login.hidden = false;
    if (els.refresh) els.refresh.hidden = false;
  }

  function showError(message) {
    clearPrivateState();
    setStatus('error', message || STATUS_LABELS.error);
    if (els.stateWrap) els.stateWrap.hidden = false;
    if (els.state) els.state.hidden = false;
    if (els.loginPrimary) els.loginPrimary.hidden = true;
    if (els.login) els.login.hidden = false;
    if (els.refresh) els.refresh.hidden = false;
  }

  function renderAmounts(summary) {
    if (!els.amounts) return;
    els.amounts.replaceChildren();
    const groups = Array.isArray(summary?.amounts_by_currency) ? summary.amounts_by_currency : [];
    if (els.amountsNote) {
      els.amountsNote.textContent = groups.length
        ? '金额按原始币种汇总；未披露金额不计为 0。'
        : '未披露金额不计为 0。';
    }
    for (const group of groups) {
      const chip = el('span', 'itt-amount-chip');
      const currency = group?.currency || 'UNSPECIFIED';
      const count = Number(group?.count) || 0;
      chip.textContent = `${currency} ${formatNumber(group?.total)} · ${count} 项`;
      els.amounts.append(chip);
    }
    els.amounts.hidden = groups.length === 0;
  }

  function renderRow(row, index, report) {
    const button = el('button', 'itt-row');
    button.type = 'button';
    button.dataset.rowIndex = String(index);
    button.setAttribute('aria-label', `${row.title || 'ITT'}，查看里程碑与变更依据`);

    const top = el('div', 'itt-row-top');
    const titleWrap = el('div', 'itt-row-title-wrap');
    const title = el('span', 'itt-row-title', row.title || '未命名 ITT');
    titleWrap.append(title);
    if (row.public_ref) {
      const ref = el('span', 'itt-row-ref', row.public_ref);
      ref.dataset.sensitive = 'true';
      titleWrap.append(ref);
    }
    top.append(titleWrap);

    const badge = el('span', bucketClass(row.bucket), BUCKET_LABELS[row.bucket] || row.bucket || '');
    top.append(badge);
    button.append(top);

    const meta = el('div', 'itt-row-meta');
    const stage = el('span', 'itt-stage', `阶段：${STAGE_LABELS[row.stage] || row.stage || '—'}`);
    const timeTo = el('span', 'itt-time', formatTimeToDeadline(row, report.as_of));
    meta.append(stage, timeTo);
    if (row.needs_decision) meta.append(el('span', 'itt-badge itt-badge-decision', '需要决策'));
    button.append(meta);

    if (row.deadline_at) {
      const deadline = el('div', 'itt-row-deadline');
      deadline.append(el('span', '', `截止（Asia/Shanghai）：${formatShanghai(row.deadline_at)}`));
      const originalTz = row.deadline_timezone || '未提供';
      const original = el('span', 'itt-original-tz', `原始时区：${originalTz} · ${row.deadline_at}`);
      original.dataset.sensitive = 'true';
      deadline.append(original);
      button.append(deadline);
    } else {
      button.append(el('div', 'itt-row-deadline', '截止日期缺失，未计入 7 天窗口或逾期统计。'));
    }

    if (row.next_step) {
      const line = el('p', 'itt-row-line', `下一步：${row.next_step}`);
      line.dataset.sensitive = 'true';
      button.append(line);
    }
    if (row.blocker) {
      const line = el('p', 'itt-row-line itt-blocker', `阻塞项：${row.blocker}`);
      line.dataset.sensitive = 'true';
      button.append(line);
    }
    if (row.value_amount != null) {
      const line = el('p', 'itt-row-line itt-row-amount',
        `金额：${row.value_currency || 'UNSPECIFIED'} ${formatNumber(row.value_amount)}`);
      line.dataset.sensitive = 'true';
      button.append(line);
    }
    return button;
  }

  function renderReport(report) {
    if (!report || !report.summary) return;
    const summary = report.summary;
    if (els.meta) els.meta.hidden = false;
    if (els.asOf) els.asOf.textContent = formatShanghai(report.as_of);
    if (els.asOfOriginal) els.asOfOriginal.textContent = `原始截至时间：${report.as_of}`;
    if (els.version) {
      const updated = report.updated_at ? formatShanghai(report.updated_at) : '—';
      els.version.textContent = `版本：${String(report.version || '—').slice(0, 12)} · 数据更新：${updated}`;
    }

    if (els.cards.future_7d) els.cards.future_7d.textContent = String(summary.future_7d ?? 0);
    if (els.cards.overdue_open) els.cards.overdue_open.textContent = String(summary.overdue_open ?? 0);
    if (els.cards.needs_decision) els.cards.needs_decision.textContent = String(summary.needs_decision ?? 0);
    if (els.cards.missing_deadline) els.cards.missing_deadline.textContent = String(summary.missing_deadline ?? 0);
    if (els.summaryNote) {
      els.summaryNote.textContent = `唯一 ITT ${summary.unique_itt ?? 0} 项 · 进行中 ${summary.active_open ?? 0} 项 · 已关闭 ${summary.closed ?? 0} 项（不计入清单）`;
    }
    renderAmounts(summary);

    const rows = sortRows(Array.isArray(report.rows) ? report.rows : []);
    state.rows = rows;
    if (els.rows) {
      els.rows.replaceChildren();
      rows.forEach((row, index) => els.rows.append(renderRow(row, index, report)));
    }
    if (els.empty) {
      els.empty.hidden = rows.length > 0;
      if (rows.length === 0) {
        els.empty.textContent = Number(summary.closed) > 0
          ? `当前没有进行中的归属 ITT；已关闭 ${summary.closed} 项不计入清单。`
          : '当前没有归属到你的 ITT。';
      }
    }
    if (els.content) els.content.hidden = false;
    if (els.meta) els.meta.hidden = false;
    if (els.state) els.state.hidden = true;
    if (els.loginPrimary) els.loginPrimary.hidden = true;
    if (els.refresh) els.refresh.hidden = false;
    if (els.present) els.present.hidden = false;
    state.loaded = true;
  }

  function closeDetail() {
    state.detailGeneration += 1;
    if (els.detail) els.detail.hidden = true;
    if (els.detailBody) els.detailBody.replaceChildren();
  }

  function buildDetail(detail) {
    const fragment = document.createDocumentFragment();
    const row = detail?.row;
    if (!row) {
      fragment.append(el('p', 'text-sm text-slate-400', '未找到明细。'));
      return fragment;
    }
    const header = el('div', 'itt-detail-header');
    header.append(el('p', 'itt-detail-kicker', '里程碑与变更依据'));
    header.append(el('h2', 'itt-detail-title', row.title || '未命名 ITT'));
    fragment.append(header);

    const facts = el('dl', 'itt-detail-facts');
    const addFact = (label, value, sensitive = false) => {
      if (value == null || value === '') return;
      const dt = el('dt', '', label);
      const dd = el('dd', '', String(value));
      if (sensitive) dd.dataset.sensitive = 'true';
      facts.append(dt, dd);
    };
    addFact('阶段', STAGE_LABELS[row.stage] || row.stage || '—');
    addFact('编号', row.public_ref, true);
    addFact('截止（Asia/Shanghai）', row.deadline_at ? formatShanghai(row.deadline_at) : '缺截止日期');
    addFact('原始时区', row.deadline_at ? `${row.deadline_timezone || '未提供'} · ${row.deadline_at}` : null);
    addFact('距截止', formatTimeToDeadline(row, detail.as_of));
    if (row.needs_decision) addFact('需要决策', '是');
    addFact('下一步', row.next_step, true);
    addFact('阻塞项', row.blocker, true);
    addFact('金额', row.value_amount != null
      ? `${row.value_currency || 'UNSPECIFIED'} ${formatNumber(row.value_amount)}`
      : null, true);
    fragment.append(facts);

    const events = Array.isArray(detail.events) ? detail.events : [];
    const eventsTitle = el('h3', 'itt-detail-subtitle', '里程碑与变更记录');
    fragment.append(eventsTitle);
    if (events.length === 0) {
      fragment.append(el('p', 'text-sm text-slate-400', '暂无里程碑或变更记录。'));
    } else {
      const list = el('ol', 'itt-event-list');
      for (const event of events) {
        const item = el('li', 'itt-event');
        const head = el('div', 'itt-event-head');
        head.append(el('strong', '', event.event_type || 'event'));
        if (event.is_milestone) head.append(el('span', 'itt-badge itt-badge-soon', '里程碑'));
        head.append(el('time', 'itt-event-time', formatShanghai(event.created_at)));
        item.append(head);
        if (event.payload && Object.keys(event.payload).length > 0) {
          const payload = el('pre', 'itt-event-payload', JSON.stringify(event.payload, null, 2));
          payload.dataset.sensitive = 'true';
          item.append(payload);
        }
        list.append(item);
      }
      fragment.append(list);
    }
    return fragment;
  }

  async function openDetail(index) {
    const row = state.rows[index];
    if (!row?.opportunity_id) return;
    const generation = state.generation;
    const detailGeneration = ++state.detailGeneration;
    if (els.detail) els.detail.hidden = false;
    if (els.detailBody) {
      els.detailBody.replaceChildren(el('p', 'text-sm text-slate-400', '正在读取里程碑与变更依据…'));
    }
    try {
      const token = await getOceanHubAccessToken({ waitForShell: false });
      if (generation !== state.generation || detailGeneration !== state.detailGeneration) return;
      if (!token) {
        if (els.detailBody) els.detailBody.replaceChildren(el('p', 'text-sm text-amber-200', '登录状态已失效。'));
        return;
      }
      const response = await fetch(`${oceanhubBackend.supabaseUrl}/rest/v1/rpc/om_my_itt_detail`, {
        method: 'POST',
        headers: {
          apikey: oceanhubBackend.publishableKey,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify({ p_opportunity_id: row.opportunity_id }),
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        signal: state.controller?.signal
      });
      const text = await response.text();
      let payload = null;
      try { payload = text ? JSON.parse(text) : null; } catch { /* non-JSON error */ }
      if (generation !== state.generation || detailGeneration !== state.detailGeneration) return;
      if (!response.ok) {
        const message = isUnauthorizedStatus(response.status, payload)
          ? '无权查看该 ITT 明细。'
          : (payload?.message || `读取明细失败 (${response.status})`);
        if (els.detailBody) els.detailBody.replaceChildren(el('p', 'text-sm text-amber-200', message));
        return;
      }
      if (els.detailBody) els.detailBody.replaceChildren(buildDetail(payload));
    } catch (error) {
      if (error?.name === 'AbortError') return;
      if (generation !== state.generation || detailGeneration !== state.detailGeneration) return;
      if (els.detailBody) {
        els.detailBody.replaceChildren(el('p', 'text-sm text-amber-200', '读取明细失败，请稍后重试。'));
      }
    }
  }

  async function fetchReport(token, generation, controller) {
    showLoading();
    const response = await fetch(`${oceanhubBackend.supabaseUrl}/rest/v1/rpc/om_my_itt_report`, {
      method: 'POST',
      headers: {
        apikey: oceanhubBackend.publishableKey,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({}),
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal
    });
    const text = await response.text();
    let payload = null;
    try { payload = text ? JSON.parse(text) : null; } catch { /* non-JSON error */ }
    if (generation !== state.generation) return;
    if (!response.ok) {
      if (isUnauthorizedStatus(response.status, payload)) {
        showUnauthorized();
        return;
      }
      throw new Error(payload?.message || `读取失败 (${response.status})`);
    }
    if (!payload || typeof payload !== 'object' || !payload.summary || !Array.isArray(payload.rows)) {
      throw new Error('响应格式无效。');
    }
    state.report = payload;
    state.frozenReport = null;
    renderReport(payload);
  }

  async function loadReport() {
    const generation = ++state.generation;
    state.controller?.abort();
    const controller = new AbortController();
    state.controller = controller;
    closeDetail();
    try {
      const account = getOceanHubAccountState();
      const token = await getOceanHubAccessToken({ waitForShell: true });
      if (generation !== state.generation) return;
      if (!token) {
        showSignedOut();
        return;
      }
      state.userId = account?.user?.id ?? state.userId;
      state.accessToken = token;
      await fetchReport(token, generation, controller);
    } catch (error) {
      if (error?.name === 'AbortError') return;
      if (generation !== state.generation) return;
      showError(error instanceof Error && error.message ? `读取个人 ITT 汇报失败：${error.message}` : STATUS_LABELS.error);
    }
  }

  function enterPresentation() {
    if (!state.report || state.presenting) return;
    state.frozenReport = state.report;
    state.presenting = true;
    closeDetail();
    // Abort any in-flight refresh and block late responses while frozen.
    state.generation += 1;
    state.controller?.abort();
    state.controller = null;
    document.body.classList.add('itt-presenting');
    if (els.exitPresent) els.exitPresent.hidden = false;
    renderReport(state.frozenReport);
  }

  function exitPresentation() {
    if (!state.presenting) return;
    state.presenting = false;
    state.frozenReport = null;
    document.body.classList.remove('itt-presenting');
    if (els.exitPresent) els.exitPresent.hidden = true;
    if (state.report) renderReport(state.report);
    else if (els.content) els.content.hidden = true;
  }

  // Event wiring.
  els.login?.addEventListener('click', () => openOceanHubAccount());
  els.loginPrimary?.addEventListener('click', () => openOceanHubAccount());
  els.refresh?.addEventListener('click', () => { if (!state.presenting) void loadReport(); });
  els.present?.addEventListener('click', () => enterPresentation());
  els.exitPresent?.addEventListener('click', () => exitPresentation());
  els.detailClose?.addEventListener('click', () => closeDetail());
  els.rows?.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target.closest('[data-row-index]') : null;
    if (!target) return;
    const index = Number(target.getAttribute('data-row-index'));
    if (Number.isInteger(index)) void openDetail(index);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (state.presenting) exitPresentation();
    else if (els.detail && !els.detail.hidden) closeDetail();
  });

  subscribeOceanHubAccount((account) => {
    const nextUserId = account?.user?.id ?? null;
    if (!nextUserId) {
      showSignedOut();
      return;
    }
    if (state.userId && state.userId !== nextUserId) clearPrivateState();
    if (state.presenting) exitPresentation();
    void loadReport();
  });

  // Initial boot waits for the unified account shell before deciding auth state.
  setStatus('loading', '正在检查统一账号…');
  void loadReport();
}
