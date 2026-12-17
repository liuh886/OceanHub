import type { Lifecycle } from './types';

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

export function rankLabels(labels: readonly string[], limit = 6): [string, number][] {
  const counts = new Map<string, number>();
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  const sorted = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'));
  if (sorted.length <= limit) return sorted;
  const rest = sorted.splice(limit - 1);
  sorted.push(['其余 ' + rest.length + ' 项', rest.reduce((sum, [, n]) => sum + n, 0)]);
  return sorted;
}
