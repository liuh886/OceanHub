import { CATEGORY_LABELS_ZH } from './constants';
import { deriveDisplayStatus } from './derive';
import type { FilterState, MapIndexRecord, RecordType, DeadlineWindow, Pipeline } from './types';

export const RECORD_LABELS: Record<RecordType, string> = {
  lead: '线索', pre_tender: '预招标', tender: '正式招标', framework: '框架', award: '授标'
};
export const WINDOW_LABELS: Record<DeadlineWindow, string> = {
  '14': '未来 14 天', '30': '未来 30 天', '90': '未来 90 天', unknown: '截止未知', overdue: '已到期 · 待核实'
};
export const PIPELINE_LABELS: Record<Pipeline, string> = {
  all: '全部阶段', active: '在跟进', history: '历史项目'
};
export const UNKNOWN_REGION = '区域待确认';

export function withinDeadline(record: MapIndexRecord, window: DeadlineWindow, now: Date): boolean {
  const end = Date.parse(record.deadlineAt ?? '');
  if (window === 'unknown') return !Number.isFinite(end);
  if (record.lifecycle !== 'tender' && record.lifecycle !== 'bidding') return false;
  const left = end - now.getTime();
  return window === 'overdue' ? left <= 0 : left > 0 && left <= Number(window) * 86400000;
}

export const defaultFilters: FilterState = {
  categories: [],
  lifecycles: [],
  sizes: [],
  confidence: [],
  countries: [],
  query: ''
};

/**
 * Optional display names for search. The map index is deliberately light, so
 * the client supplies client/country names from the detail dataset instead of
 * widening every map record.
 */
export interface FilterLookup {
  regionByCode?: ReadonlyMap<string, string>;
  clientNameByRef?: ReadonlyMap<string, string>;
  countryNameByCode?: ReadonlyMap<string, string>;
}

/**
 * Case-insensitive match over the lightweight index fields, plus optional
 * client/country display names supplied by the caller.
 */
export function matchesQuery(
  record: MapIndexRecord,
  query: string,
  extras?: { clientName?: string; countryName?: string }
): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;

  const fields = [
    record.title,
    record.publicRef,
    record.countryCode,
    record.businessCategory,
    CATEGORY_LABELS_ZH[record.businessCategory],
    extras?.clientName,
    extras?.countryName
  ];
  return fields.some((field) => field != null && field.toLowerCase().includes(needle));
}

/**
 * Empty arrays mean "no restriction". Values inside one group are OR-ed;
 * groups are AND-ed. Lifecycle filtering uses the derived display status so
 * `closing_soon` can be selected directly.
 */
export function filterRecords(
  records: MapIndexRecord[],
  filters: FilterState,
  now: Date = new Date(),
  lookup?: FilterLookup
): MapIndexRecord[] {
  const categories = new Set(filters.categories);
  const lifecycles = new Set(filters.lifecycles);
  const sizes = new Set(filters.sizes);
  const confidence = new Set(filters.confidence);
  const countries = new Set(
    filters.countries
      .map((code) => code.trim().toUpperCase())
      .filter((code) => code.length > 0)
  );
  const query = filters.query.trim();

  const seen = new Set<string>();
  const result: MapIndexRecord[] = [];
  for (const record of records) {
    if (seen.has(record.opportunityId)) continue;
    seen.add(record.opportunityId);
    if (filters.region && (lookup?.regionByCode?.get(record.countryCode)?.trim() || UNKNOWN_REGION) !== filters.region) continue;
    if (filters.recordType && record.recordType !== filters.recordType) continue;
    if (filters.deadline && !withinDeadline(record, filters.deadline, now)) continue;
    const historical = ['awarded', 'cancelled', 'closed'].includes(record.lifecycle);
    if (filters.pipeline === 'active' && historical || filters.pipeline === 'history' && !historical) continue;
    const status = deriveDisplayStatus(record.lifecycle, record.deadlineAt, now);
    if (filters.lifecycles.length && !lifecycles.has(status) && !lifecycles.has(record.lifecycle)) continue;
    if (categories.size > 0 && !categories.has(record.businessCategory)) continue;
    if (sizes.size > 0 && (record.sizeTier == null || !sizes.has(record.sizeTier))) continue;
    if (confidence.size > 0 && !confidence.has(record.locationConfidence)) continue;
    if (countries.size > 0 && !countries.has(record.countryCode.toUpperCase())) continue;
    if (query && !matchesQuery(record, query, {
      clientName: lookup?.clientNameByRef?.get(record.publicRef),
      countryName: lookup?.countryNameByCode?.get(record.countryCode)
    })) continue;
    result.push(status === record.displayStatus ? record : { ...record, displayStatus: status });
  }
  return result;
}

/** Number of selected filter values (the query counts as one). */
export function countActiveFilters(filters: FilterState): number {
  let count =
    filters.categories.length +
    filters.lifecycles.length +
    filters.sizes.length +
    filters.confidence.length +
    filters.countries.length;
  if (filters.region) count++;
  if (filters.recordType) count++;
  if (filters.deadline) count++;
  if (filters.pipeline && filters.pipeline !== 'all') count++;
  if (filters.query.trim()) count += 1;
  return count;
}
