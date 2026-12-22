/**
 * Lightweight BD panel: Pre-ITT timeline + Partner Capability Pack.
 * DOM-only, uses the existing map/list dataset without any backend changes.
 */
import {
  BD_DOMAIN_LABELS,
  BD_RECORD_TYPE_LABELS,
  buildPreIttTimeline,
  partnerPackRecords,
  toPartnerShareRecord,
  type BdRecord
} from './bdViews';
import { formatDeadline } from './derive';

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#039;'
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ESCAPES[character] ?? character);
}

function safeHttpUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

function optionHtml(value: string, label: string, selected: string): string {
  return `<option value="${escapeHtml(value)}"${value === selected ? ' selected' : ''}>${escapeHtml(label)}</option>`;
}

function stageBadge(record: BdRecord): string {
  return `<span class="om-bd-badge om-bd-badge-stage">${escapeHtml(record.stageLabel)}</span>`;
}

function typeBadge(record: BdRecord): string {
  return `<span class="om-bd-badge">${escapeHtml(BD_RECORD_TYPE_LABELS[record.recordTypeGroup])}</span>`;
}

function visibilityBadge(record: BdRecord): string {
  const label =
    record.visibility === 'public'
      ? '公开'
      : record.visibility === 'partner' || record.visibility === 'partner_shareable'
        ? '伙伴可见'
        : '内部';
  return `<span class="om-bd-badge">${escapeHtml(label)}</span>`;
}

function domainLabels(record: BdRecord): string {
  return record.domains.map((domain) => BD_DOMAIN_LABELS[domain] ?? domain).join(' · ') || '领域未标注';
}

function gapChips(record: BdRecord): string {
  if (!record.capabilityGaps.length) return '<span class="om-empty-inline">未标注能力缺口</span>';
  return record.capabilityGaps
    .map((gap) => `<span class="om-bd-gap">${escapeHtml(gap)}</span>`)
    .join(' ');
}

export interface BdPanelController {
  render(records: BdRecord[], now: Date): void;
  setOpen(open: boolean): void;
}

export function initBdPanel(onOpen: (publicRef: string) => void): BdPanelController | null {
  const panel = document.getElementById('om-bd-panel') as HTMLElement | null;
  const openButton = document.getElementById('om-bd-open') as HTMLButtonElement | null;
  const closeButton = document.getElementById('om-bd-close') as HTMLButtonElement | null;
  if (!panel || !openButton || !closeButton) return null;

  const timelineArea = document.getElementById('om-bd-tl-area') as HTMLSelectElement | null;
  const timelineDomain = document.getElementById('om-bd-tl-domain') as HTMLSelectElement | null;
  const timelineBody = document.getElementById('om-bd-timeline') as HTMLElement | null;
  const partnerDomain = document.getElementById('om-bd-pp-domain') as HTMLSelectElement | null;
  const partnerGap = document.getElementById('om-bd-pp-gap') as HTMLSelectElement | null;
  const partnerArea = document.getElementById('om-bd-pp-area') as HTMLSelectElement | null;
  const partnerShare = document.getElementById('om-bd-pp-share') as HTMLInputElement | null;
  const partnerBody = document.getElementById('om-bd-partner') as HTMLElement | null;
  const shareHint = document.getElementById('om-bd-pp-share-hint') as HTMLElement | null;
  const tabs = [...panel.querySelectorAll<HTMLButtonElement>('[data-bd-tab]')];
  const views = [...panel.querySelectorAll<HTMLElement>('[data-bd-view]')];

  let records: BdRecord[] = [];
  let now = new Date();
  let activeTab = 'timeline';

  function setOpen(open: boolean): void {
    panel!.dataset.open = String(open);
    panel!.setAttribute('aria-hidden', String(!open));
    panel!.inert = !open;
    openButton!.setAttribute('aria-expanded', String(open));
    if (open) closeButton!.focus({ preventScroll: true });
  }

  function setTab(tab: string): void {
    activeTab = tab;
    for (const button of tabs) {
      const active = button.dataset.bdTab === tab;
      button.dataset.active = String(active);
      button.setAttribute('aria-selected', String(active));
    }
    for (const view of views) {
      view.hidden = view.dataset.bdView !== tab;
    }
    renderContent();
  }

  function unique(values: Array<string | null | undefined>): string[] {
    return [...new Set(values.filter((value): value is string => Boolean(value && value.trim())))].sort(
      (a, b) => a.localeCompare(b, 'zh-CN')
    );
  }

  function populateFilters(): void {
    const allAreas = unique(records.map((record) => record.area));
    const allDomains = unique(records.flatMap((record) => record.domains));
    const allGaps = unique(records.flatMap((record) => record.capabilityGaps));
    if (timelineArea) {
      timelineArea.innerHTML = [
        '<option value="">全部海域</option>',
        ...allAreas.map((area) => optionHtml(area, area, timelineArea.value))
      ].join('');
    }
    if (timelineDomain) {
      timelineDomain.innerHTML = [
        '<option value="">全部业务域</option>',
        ...allDomains.map((domain) =>
          optionHtml(domain, BD_DOMAIN_LABELS[domain] ?? domain, timelineDomain.value)
        )
      ].join('');
    }
    if (partnerDomain) {
      partnerDomain.innerHTML = [
        '<option value="">全部领域</option>',
        ...allDomains.map((domain) =>
          optionHtml(domain, BD_DOMAIN_LABELS[domain] ?? domain, partnerDomain.value)
        )
      ].join('');
    }
    if (partnerGap) {
      partnerGap.innerHTML = [
        '<option value="">全部能力缺口</option>',
        ...allGaps.map((gap) => optionHtml(gap, gap, partnerGap.value))
      ].join('');
    }
    if (partnerArea) {
      partnerArea.innerHTML = [
        '<option value="">全部海域</option>',
        ...allAreas.map((area) => optionHtml(area, area, partnerArea.value))
      ].join('');
    }
  }

  function renderTimeline(): void {
    if (!timelineBody) return;
    const buckets = buildPreIttTimeline(records, now, {
      area: timelineArea?.value ?? '',
      domain: timelineDomain?.value ?? ''
    });
    const total = buckets.reduce((sum, bucket) => sum + bucket.items.length, 0);
    if (!total) {
      timelineBody.innerHTML =
        '<p class="om-empty">当前海域/业务域筛选下暂无 PIN / RFI / EOI 或 365 天内到期的 framework 记录。</p>';
      return;
    }
    timelineBody.innerHTML = `
      <p class="om-bd-summary-line">共 ${total} 条早期窗口 · ${buckets.length} 个时间档（含 365 天内到期框架）</p>
      ${buckets
        .map(
          (bucket) => `<section class="om-bd-bucket">
            <h3 class="om-bd-bucket-title">${escapeHtml(bucket.label)} <span>${bucket.items.length}</span></h3>
            <div class="space-y-2">
              ${bucket.items
                .map(
                  ({ record }) => `<button type="button" class="om-bd-card" data-bd-open-ref="${escapeHtml(record.publicRef)}">
                    <span class="om-bd-card-top">
                      <span class="om-bd-card-title">${escapeHtml(record.title)}</span>
                      ${stageBadge(record)}
                    </span>
                    <span class="om-bd-card-meta">${escapeHtml(record.area)} · ${escapeHtml(domainLabels(record))} · ${typeBadge(record)}</span>
                    <span class="om-bd-card-meta">业主：${escapeHtml(record.owner)} · 截止：${escapeHtml(formatDeadline(record.deadlineAt, now))}</span>
                  </button>`
                )
                .join('')}
            </div>
          </section>`
        )
        .join('')}`;
  }

  function renderPartner(): void {
    if (!partnerBody) return;
    const shareMode = Boolean(partnerShare?.checked);
    if (shareHint) {
      shareHint.textContent = shareMode
        ? '只读分享视图：仅展示 public / partner 可见字段，已隐藏内部备注、摘要与本地链路。'
        : '伙伴定向清单仅纳入 visibility 为 public 或 partner 的记录。';
    }
    const filtered = partnerPackRecords(records, {
      domain: partnerDomain?.value ?? '',
      gap: partnerGap?.value ?? '',
      area: partnerArea?.value ?? ''
    });
    if (!filtered.length) {
      partnerBody.innerHTML = '<p class="om-empty">当前筛选下暂无 public / partner 可见的伙伴定向记录。</p>';
      return;
    }
    if (shareMode) {
      const cards = filtered
        .map((record) => {
          const safe = toPartnerShareRecord(record);
          const url = safeHttpUrl(safe.sourceUrl);
          const source = url
            ? `<a class="om-link" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(safe.sourceName ?? '来源')} ↗</a>`
            : escapeHtml(safe.sourceName ?? '');
          return `<article class="om-bd-share-card" data-public-ref="${escapeHtml(safe.publicRef)}">
            <h4>${escapeHtml(safe.title)}</h4>
            <p class="om-bd-card-meta">${escapeHtml(safe.stageLabel)} · ${escapeHtml(BD_RECORD_TYPE_LABELS[safe.recordTypeGroup])} · ${escapeHtml(safe.area)}</p>
            <p class="om-bd-card-meta">领域：${escapeHtml(safe.domains.map((d) => BD_DOMAIN_LABELS[d] ?? d).join(' · ') || '未标注')}</p>
            <p class="om-bd-card-meta">能力缺口：${safe.capabilityGaps.length ? escapeHtml(safe.capabilityGaps.join(' / ')) : '未标注'}</p>
            <p class="om-bd-card-meta">业主：${escapeHtml(safe.owner)} · 截止：${escapeHtml(formatDeadline(safe.deadlineAt, now))}</p>
            <p class="om-bd-card-provenance">只读分享 · ${escapeHtml(safe.publicRef)}${source ? ` · 来源：${source}` : ''}</p>
          </article>`;
        })
        .join('');
      partnerBody.innerHTML = `
        <p class="om-bd-summary-line">只读分享清单 · ${filtered.length} 条 · 已隐藏内部备注</p>
        <div class="space-y-2">${cards}</div>`;
      return;
    }
    partnerBody.innerHTML = `
      <p class="om-bd-summary-line">伙伴定向清单 · ${filtered.length} 条（public / partner）</p>
      <div class="space-y-2">
        ${filtered
          .map(
            (record) => `<button type="button" class="om-bd-card" data-bd-open-ref="${escapeHtml(record.publicRef)}">
              <span class="om-bd-card-top">
                <span class="om-bd-card-title">${escapeHtml(record.title)}</span>
                ${stageBadge(record)}
              </span>
              <span class="om-bd-card-meta">${escapeHtml(record.area)} · ${escapeHtml(domainLabels(record))} · ${typeBadge(record)} ${visibilityBadge(record)}</span>
              <span class="om-bd-card-meta">业主：${escapeHtml(record.owner)} · 能力缺口：${gapChips(record)}</span>
              <span class="om-bd-card-meta">截止：${escapeHtml(formatDeadline(record.deadlineAt, now))}</span>
              ${record.ecosystemNotes ? `<span class="om-bd-internal">内部备注：${escapeHtml(record.ecosystemNotes)}</span>` : ''}
            </button>`
          )
          .join('')}
      </div>`;
  }

  function renderContent(): void {
    if (activeTab === 'timeline') renderTimeline();
    else renderPartner();
  }

  openButton.addEventListener('click', () => {
    renderContent();
    setOpen(panel.dataset.open !== 'true');
  });
  closeButton.addEventListener('click', () => setOpen(false));
  for (const button of tabs) {
    button.addEventListener('click', () => setTab(button.dataset.bdTab ?? 'timeline'));
  }
  for (const element of [timelineArea, timelineDomain, partnerDomain, partnerGap, partnerArea]) {
    element?.addEventListener('change', () => renderContent());
  }
  partnerShare?.addEventListener('change', () => renderPartner());
  panel.addEventListener('click', (event) => {
    const target = event.target as HTMLElement | null;
    const button = target?.closest<HTMLElement>('[data-bd-open-ref]');
    const publicRef = button?.dataset.bdOpenRef;
    if (publicRef) onOpen(publicRef);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && panel.dataset.open === 'true') setOpen(false);
  });

  setTab('timeline');
  setOpen(false);
  return {
    render(nextRecords: BdRecord[], nextNow: Date): void {
      records = nextRecords;
      now = nextNow;
      populateFilters();
      renderContent();
    },
    setOpen
  };
}
