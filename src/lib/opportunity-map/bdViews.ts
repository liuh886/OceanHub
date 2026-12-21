/**
 * Lightweight BD views over the existing opportunity map/list data.
 * Pure, framework-free helpers (no CRM, no backend changes).
 */
import type {
  AwardInfo,
  BdDomain,
  BdRecordType,
  BusinessCategory,
  EcosystemInfo,
  MapIndexRecord,
  OpportunityDetail,
  RecordType,
  Visibility
} from './types';

export const BD_STAGES = [
  'PIN',
  'RFI',
  'EOI',
  'ITT_Open',
  'Clarification',
  'Submitted',
  'Awarded',
  'Lost',
  'No_Bid',
  'Cancelled',
  'Expired'
] as const;

export const BD_STAGE_LABELS: Record<string, string> = {
  PIN: 'PIN 项目意向',
  RFI: 'RFI 信息征询',
  EOI: 'EOI 意向表达',
  ITT_Open: 'ITT 招标开放',
  Clarification: '澄清 / 答疑',
  Submitted: '已提交',
  Awarded: '已授标',
  Lost: '未中标',
  No_Bid: '未投标',
  Cancelled: '已取消',
  Expired: '已过期'
};

export const BD_DOMAIN_LABELS: Record<string, string> = {
  geophysical: '地球物理',
  geotechnical: '岩土工程',
  uxo: 'UXO / 未爆物',
  cable_pipeline_route: '海缆 / 管道路由',
  offshore_wind: '海上风电',
  ccus_monitoring: 'CCUS 监测',
  metocean_env: '海洋气象 / 环境',
  usv_rov_inspection: 'USV / ROV 巡检'
};

export const BD_RECORD_TYPE_LABELS: Record<BdRecordType, string> = {
  early_signal: '早期信号',
  opportunity: '机会',
  framework: '框架',
  award_record: '授标记录'
};

export const BD_RECORD_TYPE_ORDER: BdRecordType[] = [
  'early_signal',
  'opportunity',
  'framework',
  'award_record'
];

const CATEGORY_TO_DOMAINS: Record<BusinessCategory, BdDomain[]> = {
  seismic: ['geophysical'],
  geotech_site: ['geotechnical'],
  pipeline_cable: ['cable_pipeline_route'],
  wind: ['offshore_wind'],
  ccus: ['ccus_monitoring'],
  positioning_rental: ['metocean_env'],
  usv: ['usv_rov_inspection'],
  offshore_eng: ['geotechnical'],
  other: ['metocean_env']
};

/** Deterministic sample capability gaps used only to enrich bundled seed data. */
export const SEED_GAPS_BY_CATEGORY: Record<BusinessCategory, string[]> = {
  seismic: ['深水 OBN 采集'],
  geotech_site: ['深水 CPT / 取样', '本地岩土实验室'],
  pipeline_cable: ['海缆路由 ROV 检测'],
  wind: ['风机基础岩土勘察'],
  ccus: ['海底 CO2 监测'],
  positioning_rental: ['USBL 定位校准'],
  usv: ['USV 搭载多波束'],
  offshore_eng: ['水下结构检测'],
  other: ['本地化船舶资源']
};

export interface BdAwardProfile {
  winner: string | null;
  valueAmount: number | null;
  valueCurrency: string | null;
  valueUsdEst: number | null;
  spread: string | null;
  awardedOn: string | null;
  sourceUrl: string | null;
  sourceName: string | null;
}

export interface BdRecord {
  opportunityId: string;
  publicRef: string;
  title: string;
  summary: string;
  countryCode: string;
  area: string;
  owner: string;
  stage: string;
  stageLabel: string;
  recordTypeGroup: BdRecordType;
  recordType: RecordType;
  domains: string[];
  visibility: Visibility | 'partner_shareable' | string;
  lifecycle: OpportunityDetail['lifecycle'];
  businessCategory: BusinessCategory;
  deadlineAt: string | null;
  updatedAt: string;
  valueUsdEst: number | null;
  capabilityGaps: string[];
  ecosystemNotes: string | null;
  geotechCmpId: string | null;
  sourceName: string | null;
  sourceUrl: string | null;
  sourceRef: string | null;
  serviceTypes: string[];
  award: BdAwardProfile;
}

type BdInput = OpportunityDetail | MapIndexRecord;

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function normalized(value: string | null | undefined): string {
  return (value ?? '').normalize('NFKC').trim().toLowerCase();
}

export function bdRecordTypeFor(record: Partial<OpportunityDetail>): BdRecordType {
  const raw = record.record_type;
  if (
    raw === 'early_signal' ||
    raw === 'opportunity' ||
    raw === 'framework' ||
    raw === 'award_record'
  ) {
    return raw;
  }
  switch (record.recordType) {
    case 'lead':
    case 'pre_tender':
      return 'early_signal';
    case 'framework':
      return 'framework';
    case 'award':
      return 'award_record';
    default:
      return 'opportunity';
  }
}

export function bdStageFor(record: Partial<OpportunityDetail>): string {
  const explicit = text(record.stage);
  if (explicit) return explicit;
  const recordType = record.recordType ?? 'tender';
  switch (record.lifecycle) {
    case 'watch':
      return 'PIN';
    case 'identified':
      return recordType === 'pre_tender' ? 'EOI' : 'RFI';
    case 'tender':
      return 'ITT_Open';
    case 'bidding':
      return 'Clarification';
    case 'submitted':
      return 'Submitted';
    case 'awarded':
      return 'Awarded';
    case 'cancelled':
      return 'Cancelled';
    case 'closed':
      return recordType === 'award' ? 'Awarded' : 'Expired';
    default:
      return 'PIN';
  }
}

export function domainsForCategory(category: BusinessCategory | undefined): string[] {
  if (!category) return [];
  return [...(CATEGORY_TO_DOMAINS[category] ?? ['metocean_env'])];
}

export function bdDomainsFor(record: Partial<OpportunityDetail>): string[] {
  const explicit = Array.isArray(record.domains)
    ? record.domains.map((value) => text(value)).filter((value): value is string => Boolean(value))
    : [];
  return explicit.length ? [...new Set(explicit)] : domainsForCategory(record.businessCategory);
}

function awardValue(source: Partial<OpportunityDetail>, key: keyof AwardInfo): unknown {
  const award = source.award;
  return award && typeof award === 'object' ? award[key] : undefined;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function toBdRecord(input: BdInput, detail?: OpportunityDetail | null): BdRecord {
  const index = input as MapIndexRecord;
  const full = detail ?? (input as Partial<OpportunityDetail>);
  const recordType = (full.recordType ?? index.recordType ?? 'tender') as RecordType;
  const businessCategory = (full.businessCategory ??
    index.businessCategory ??
    'other') as BusinessCategory;
  const lifecycle = (full.lifecycle ?? index.lifecycle ?? 'watch') as OpportunityDetail['lifecycle'];
  const recordTypeGroup = bdRecordTypeFor({
    record_type: full.record_type,
    recordType
  });
  const stage = bdStageFor({
    stage: full.stage,
    recordType,
    lifecycle
  });
  const ecosystem: EcosystemInfo =
    full.ecosystem && typeof full.ecosystem === 'object' ? full.ecosystem : {};
  const capabilityGaps = Array.isArray(ecosystem.capability_gaps)
    ? [...new Set(ecosystem.capability_gaps.map((gap) => text(gap)).filter((gap): gap is string => Boolean(gap)))]
    : [];
  const links = full.links && typeof full.links === 'object' ? full.links : {};
  const valueAmount =
    numberOrNull(awardValue(full, 'valueAmount')) ?? numberOrNull(full.valueAmount);
  const valueCurrency =
    text(awardValue(full, 'valueCurrency')) ?? text(full.valueCurrency);
  const valueUsdEst =
    numberOrNull(full.award?.valueUsdEst) ?? numberOrNull(full.valueUsdEst);
  const spread =
    text(awardValue(full, 'spread')) ??
    (Array.isArray(full.serviceTypes) && full.serviceTypes.length
      ? full.serviceTypes.filter((item) => text(item)).join(' / ')
      : null);
  const sourceUrl = text(awardValue(full, 'sourceUrl')) ?? text(full.sourceUrl);
  const sourceName = text(awardValue(full, 'sourceName')) ?? text(full.sourceName);
  const awardWinner = text(awardValue(full, 'winner')) ?? text((full as Record<string, unknown>).contractor);
  const awardedOn = text(awardValue(full, 'awarded_on')) ?? text((full as Record<string, unknown>).awarded_on);
  const area =
    text(full.area) ??
    text(full.offshoreArea) ??
    text(full.countryCode) ??
    '未标注海域';
  const owner = text(full.owner) ?? text(full.clientName) ?? '未披露';

  return {
    opportunityId: full.opportunityId ?? index.opportunityId,
    publicRef: full.publicRef ?? index.publicRef,
    title: full.title ?? index.title,
    summary: text(full.summary) ?? '',
    countryCode: full.countryCode ?? index.countryCode,
    area,
    owner,
    stage,
    stageLabel: BD_STAGE_LABELS[stage] ?? stage,
    recordTypeGroup,
    recordType,
    domains: bdDomainsFor(full),
    visibility: (full.visibility ?? index.visibility) as BdRecord['visibility'],
    lifecycle,
    businessCategory,
    deadlineAt: full.deadlineAt ?? index.deadlineAt ?? null,
    updatedAt: full.updatedAt ?? index.updatedAt ?? '',
    valueUsdEst: numberOrNull(full.valueUsdEst ?? index.valueUsdEst),
    capabilityGaps,
    ecosystemNotes: text(ecosystem.notes),
    geotechCmpId: text(links.geotech_cmp_id),
    sourceName,
    sourceUrl,
    sourceRef: text(full.sourceRef),
    serviceTypes: Array.isArray(full.serviceTypes)
      ? full.serviceTypes.filter((item): item is string => Boolean(text(item)))
      : [],
    award: {
      winner: awardWinner,
      valueAmount,
      valueCurrency,
      valueUsdEst,
      spread,
      awardedOn,
      sourceUrl,
      sourceName
    }
  };
}

export function isPartnerVisible(record: Pick<BdRecord, 'visibility'>): boolean {
  return (
    record.visibility === 'public' ||
    record.visibility === 'partner' ||
    record.visibility === 'partner_shareable'
  );
}

export interface TimelineItem {
  record: BdRecord;
  deadlineAt: string | null;
  bucketKey: string;
  bucketLabel: string;
}

export interface TimelineBucket {
  key: string;
  label: string;
  items: TimelineItem[];
}

function monthKey(value: string | null): { key: string; label: string } {
  if (!value) return { key: 'tbd', label: '待定档' };
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return { key: 'tbd', label: '待定档' };
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return { key: `${year}-${month}`, label: `${year}-${month}` };
}

export const FRAMEWORK_UPCOMING_DAYS = 365;

/** Upcoming framework (MSA) renewals need 6–12 months of lead time, so use a 365-day window. */
export function isTimelineCandidate(record: BdRecord, now: Date): boolean {
  if (record.stage === 'PIN' || record.stage === 'RFI' || record.stage === 'EOI') return true;
  if (record.recordTypeGroup !== 'framework' && record.recordType !== 'framework') return false;
  if (!record.deadlineAt) return false;
  const deadline = Date.parse(record.deadlineAt);
  if (!Number.isFinite(deadline)) return false;
  const diff = deadline - now.getTime();
  return diff > 0 && diff <= FRAMEWORK_UPCOMING_DAYS * 24 * 60 * 60 * 1000;
}

export function buildPreIttTimeline(
  records: BdRecord[],
  now: Date,
  filters: { area?: string; domain?: string } = {}
): TimelineBucket[] {
  const area = text(filters.area);
  const domain = text(filters.domain);
  const buckets = new Map<string, TimelineBucket>();
  for (const record of records) {
    if (!isTimelineCandidate(record, now)) continue;
    if (area && record.area !== area) continue;
    if (domain && !record.domains.includes(domain)) continue;
    const bucket = monthKey(record.deadlineAt);
    let entry = buckets.get(bucket.key);
    if (!entry) {
      entry = { key: bucket.key, label: bucket.label, items: [] };
      buckets.set(bucket.key, entry);
    }
    entry.items.push({
      record,
      deadlineAt: record.deadlineAt,
      bucketKey: bucket.key,
      bucketLabel: bucket.label
    });
  }
  const list = [...buckets.values()];
  for (const bucket of list) {
    bucket.items.sort((a, b) => {
      const aTime = a.deadlineAt ? Date.parse(a.deadlineAt) : Number.POSITIVE_INFINITY;
      const bTime = b.deadlineAt ? Date.parse(b.deadlineAt) : Number.POSITIVE_INFINITY;
      if (aTime !== bTime) return aTime - bTime;
      return a.record.publicRef.localeCompare(b.record.publicRef);
    });
  }
  list.sort((a, b) => {
    if (a.key === 'tbd') return 1;
    if (b.key === 'tbd') return -1;
    return a.key.localeCompare(b.key);
  });
  return list;
}

export interface PartnerFilters {
  domain?: string;
  gap?: string;
  area?: string;
}

export function partnerPackRecords(records: BdRecord[], filters: PartnerFilters = {}): BdRecord[] {
  const domain = text(filters.domain);
  const gap = text(filters.gap);
  const area = text(filters.area);
  return records
    .filter(isPartnerVisible)
    .filter((record) => !domain || record.domains.includes(domain))
    .filter((record) => !gap || record.capabilityGaps.includes(gap))
    .filter((record) => !area || record.area === area)
    .sort((a, b) => a.publicRef.localeCompare(b.publicRef));
}

export interface PartnerShareRecord {
  publicRef: string;
  title: string;
  countryCode: string;
  area: string;
  stage: string;
  stageLabel: string;
  recordTypeGroup: BdRecordType;
  domains: string[];
  capabilityGaps: string[];
  deadlineAt: string | null;
  owner: string;
  sourceUrl: string | null;
  sourceName: string | null;
}

/** Whitelist-only read-only share projection: hides summaries, internal notes and local links. */
export function toPartnerShareRecord(record: BdRecord): PartnerShareRecord {
  return {
    publicRef: record.publicRef,
    title: record.title,
    countryCode: record.countryCode,
    area: record.area,
    stage: record.stage,
    stageLabel: record.stageLabel,
    recordTypeGroup: record.recordTypeGroup,
    domains: record.domains,
    capabilityGaps: record.capabilityGaps,
    deadlineAt: record.deadlineAt,
    owner: record.owner,
    sourceUrl: isHttpUrl(record.sourceUrl) ? record.sourceUrl : null,
    sourceName: record.sourceName
  };
}

function isHttpUrl(value: string | null): value is string {
  if (!value) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export interface HistoricalAwardMatch {
  record: BdRecord;
  matchedBy: 'area' | 'owner';
}

export function findHistoricalAwards(records: BdRecord[], target: BdRecord): HistoricalAwardMatch[] {
  const targetArea = normalized(target.area);
  const targetOwner = normalized(target.owner);
  const matches: HistoricalAwardMatch[] = [];
  const seen = new Set<string>();
  for (const record of records) {
    if (record.publicRef === target.publicRef) continue;
    if (record.stage !== 'Awarded') continue;
    const byArea =
      Boolean(targetArea) &&
      targetArea !== '未标注海域' &&
      normalized(record.area) === targetArea;
    const byOwner =
      Boolean(targetOwner) &&
      targetOwner !== '未披露' &&
      normalized(record.owner) === targetOwner;
    if (!byArea && !byOwner) continue;
    if (seen.has(record.publicRef)) continue;
    seen.add(record.publicRef);
    matches.push({ record, matchedBy: byArea ? 'area' : 'owner' });
  }
  matches.sort((a, b) => {
    const valueDelta = (b.record.valueUsdEst ?? -1) - (a.record.valueUsdEst ?? -1);
    if (valueDelta !== 0) return valueDelta;
    return a.record.publicRef.localeCompare(b.record.publicRef);
  });
  return matches;
}

export function bdRecordTypeCounts(records: BdRecord[]): Record<BdRecordType, number> {
  const result: Record<BdRecordType, number> = {
    early_signal: 0,
    opportunity: 0,
    framework: 0,
    award_record: 0
  };
  for (const record of records) result[record.recordTypeGroup] += 1;
  return result;
}

export function emptyBdRecordTypeCounts(): Record<BdRecordType, number> {
  return bdRecordTypeCounts([]);
}
