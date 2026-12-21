import type {
  DisplayStatus,
  Lifecycle,
  MapIndexRecord,
  OpportunityDetail
} from './types';

export const CLOSING_SOON_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Derives the user-facing status from the stored lifecycle and deadline.
 * `closing_soon` is intentionally never persisted.
 */
export function deriveDisplayStatus(
  lifecycle: Lifecycle,
  deadlineAt: string | null,
  now: Date = new Date()
): DisplayStatus {
  if ((lifecycle === 'tender' || lifecycle === 'bidding') && deadlineAt) {
    const deadline = new Date(deadlineAt).getTime();
    if (Number.isFinite(deadline)) {
      const diff = deadline - now.getTime();
      if (diff > 0 && diff <= CLOSING_SOON_DAYS * DAY_MS) return 'closing_soon';
    }
  }
  return lifecycle;
}

export function daysUntil(deadlineAt: string | null, now: Date = new Date()): number | null {
  if (!deadlineAt) return null;
  const deadline = new Date(deadlineAt).getTime();
  if (!Number.isFinite(deadline)) return null;
  return Math.ceil((deadline - now.getTime()) / DAY_MS);
}

export function toMapIndex(opportunity: OpportunityDetail, now: Date = new Date()): MapIndexRecord {
  return {
    opportunityId: opportunity.opportunityId,
    publicRef: opportunity.publicRef,
    recordType: opportunity.recordType,
    title: opportunity.title,
    countryCode: opportunity.countryCode,
    lat: opportunity.lat,
    lon: opportunity.lon,
    locationConfidence: opportunity.locationConfidence,
    businessCategory: opportunity.businessCategory,
    sizeTier: opportunity.sizeTier,
    lifecycle: opportunity.lifecycle,
    displayStatus: deriveDisplayStatus(opportunity.lifecycle, opportunity.deadlineAt, now),
    deadlineAt: opportunity.deadlineAt,
    valueUsdEst: opportunity.valueUsdEst,
    visibility: opportunity.visibility,
    updatedAt: opportunity.updatedAt,
    ...(opportunity.record_type &&
    ['early_signal', 'opportunity', 'framework', 'award_record'].includes(opportunity.record_type)
      ? { record_type: opportunity.record_type as MapIndexRecord['record_type'] }
      : {})
  };
}

export function isClosingSoon(record: MapIndexRecord, now: Date = new Date()): boolean {
  return deriveDisplayStatus(record.lifecycle, record.deadlineAt, now) === 'closing_soon';
}

export function formatUsd(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '未披露';
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`;
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `$${Math.round(value / 1_000)}K`;
  return `$${Math.round(value)}`;
}

export function formatDeadline(
  deadlineAt: string | null,
  now: Date = new Date(),
  timeZone?: string | null
): string {
  if (!deadlineAt) return '未披露';
  const deadline = new Date(deadlineAt);
  if (!Number.isFinite(deadline.getTime())) return '未披露';

  const options: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  };
  if (timeZone) {
    try {
      // Validate the zone before handing it to every formatter call.
      new Intl.DateTimeFormat('zh-CN', { timeZone }).format(deadline);
      options.timeZone = timeZone;
    } catch {
      // Fall back to the viewer's zone when the source zone is invalid.
    }
  }
  const date = new Intl.DateTimeFormat('zh-CN', options).format(deadline);

  const diff = deadline.getTime() - now.getTime();
  if (diff <= 0) return `${date}（已截止）`;
  const days = Math.ceil(diff / DAY_MS);
  if (days === 0) return `${date}（今天截止）`;
  return `${date}（${days} 天后）`;
}

export function formatUpdated(updatedAt: string): string {
  const date = new Date(updatedAt);
  if (!Number.isFinite(date.getTime())) return '未披露';
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  }).format(date);
}
