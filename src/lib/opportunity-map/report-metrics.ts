import type { BdRecordType, Lifecycle, MapIndexRecord, RecordType } from './types';

export function summarizeStages(rows: readonly { lifecycle: Lifecycle }[]) {
  const counts = { early: 0, bidding: 0, submitted: 0, awarded: 0, closed: 0, cancelled: 0 };
  for (const { lifecycle } of rows) {
    switch (lifecycle) {
      case 'watch':
      case 'identified': counts.early++; break;
      case 'tender':
      case 'bidding': counts.bidding++; break;
      default: counts[lifecycle]++;
    }
  }
  return counts;
}

export function countRecordTypeGroups(
  rows: readonly Pick<MapIndexRecord, 'recordType' | 'lifecycle' | 'record_type'>[]
): Record<BdRecordType, number> {
  const counts: Record<BdRecordType, number> = {
    early_signal: 0,
    opportunity: 0,
    framework: 0,
    award_record: 0
  };
  for (const row of rows) {
    const canonical = row.record_type;
    if (
      canonical === 'early_signal' ||
      canonical === 'opportunity' ||
      canonical === 'framework' ||
      canonical === 'award_record'
    ) {
      counts[canonical] += 1;
      continue;
    }
    const type = row.recordType as RecordType | string;
    if (type === 'lead' || type === 'pre_tender') counts.early_signal += 1;
    else if (type === 'framework') counts.framework += 1;
    else if (type === 'award') counts.award_record += 1;
    else counts.opportunity += 1;
  }
  return counts;
}

export function rankLabels(labels: readonly string[], limit = 6): [string, number][] {
  const counts = new Map<string, number>();
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  const sorted = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'));
  if (sorted.length <= limit) return sorted;
  const rest = sorted.splice(limit - 1);
  sorted.push(['其余 ' + rest.length + ' 项', rest.reduce((sum, [, n]) => sum + n, 0)]);
  return sorted;
}
