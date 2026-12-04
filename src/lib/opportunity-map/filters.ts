import { CATEGORY_LABELS_ZH } from './constants';
import { deriveDisplayStatus } from './derive';
import type { FilterState, MapIndexRecord } from './types';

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

  return records.filter((record) => {
    if (categories.size > 0 && !categories.has(record.businessCategory)) return false;
    if (sizes.size > 0 && (record.sizeTier == null || !sizes.has(record.sizeTier))) return false;
    if (confidence.size > 0 && !confidence.has(record.locationConfidence)) return false;
    if (countries.size > 0 && !countries.has(record.countryCode.toUpperCase())) return false;

    if (lifecycles.size > 0) {
      const status = deriveDisplayStatus(record.lifecycle, record.deadlineAt, now);
      if (!lifecycles.has(status)) return false;
    }

    if (query && !matchesQuery(record, query, {
      clientName: lookup?.clientNameByRef?.get(record.publicRef),
      countryName: lookup?.countryNameByCode?.get(record.countryCode)
    })) return false;
    return true;
  });
}

/** Number of selected filter values (the query counts as one). */
export function countActiveFilters(filters: FilterState): number {
  let count =
    filters.categories.length +
    filters.lifecycles.length +
    filters.sizes.length +
    filters.confidence.length +
    filters.countries.length;
  if (filters.query.trim()) count += 1;
  return count;
}
