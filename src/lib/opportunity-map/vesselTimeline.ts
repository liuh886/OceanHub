/**
 * Pure helpers for the P3 vessel timeline (24h / 7d / 30d range slices,
 * observation age, >12h track-segment gaps, coordinate bounds and an
 * interactive cutoff model).
 *
 * Input is the existing internal intel bundle vessel record only. The bundle
 * does not carry per-point timestamps, so the timeline never invents point
 * times or positions: range membership is classified from the recorded window
 * endpoints/latest observation, and cutoff inside an observed window is
 * reported as exact-time-unknown rather than interpolated.
 */
import type { FleetTrackPosition, FleetTrackVessel } from './intelLayers';

export type VesselTimelineRange = '24h' | '7d' | '30d';
export type VesselTimelineStatus = 'in-window' | 'partial' | 'out-of-window' | 'no-signal';
export type VesselCutoffPhase =
  | 'before-observations'
  | 'within-observation-window'
  | 'at-or-after-latest'
  | 'no-signal';

export const VESSEL_TIMELINE_RANGES: readonly VesselTimelineRange[] = ['24h', '7d', '30d'];
export const VESSEL_RANGE_HOURS: Record<VesselTimelineRange, number> = {
  '24h': 24,
  '7d': 24 * 7,
  '30d': 24 * 30
};
export const VESSEL_GAP_HOURS = 12;
export const VESSEL_STALE_DAYS = 28;
export const VESSEL_NO_SIGNAL_NOTICE = '无 AIS 观测信号；不能据此判断闲置、停租或未来运力。';
export const VESSEL_NO_IDLE_INFERENCE_NOTE = '无 AIS 信号不等同于闲置、停租或未来运力；仅回放已收到的观测。';

export interface CoordinateBounds {
  minLon: number;
  maxLon: number;
  minLat: number;
  maxLat: number;
}

export interface VesselTrackSegment {
  /** Index in the original valid segment order. */
  index: number;
  coordinates: [number, number][];
  pointCount: number;
  bounds: CoordinateBounds;
}

export interface VesselTimelineGap {
  index: number;
  afterSegmentIndex: number;
  beforeSegmentIndex: number;
  thresholdHours: number;
  /** Always null today: the bundle has no per-point times to measure the gap. */
  durationHours: number | null;
  basis: 'segment-break';
}

export interface VesselTrackSummary {
  segments: VesselTrackSegment[];
  segmentCount: number;
  pointCount: number;
  gapCount: number;
  gaps: VesselTimelineGap[];
  bounds: CoordinateBounds | null;
}

export interface VesselLatestSnapshot {
  observedAt: string | null;
  lat: number;
  lon: number;
  sog: number | null;
  cog: number | null;
  withinWindow: boolean | null;
}

export interface VesselTimelineSlice {
  status: VesselTimelineStatus;
  segments: VesselTrackSegment[];
  segmentCount: number;
  pointCount: number;
  pointCountExact: boolean;
  gapCount: number;
  gaps: VesselTimelineGap[];
  bounds: CoordinateBounds | null;
  latest: VesselLatestSnapshot | null;
  note: string;
}

export interface VesselTimelineCutoff {
  /** Cutoff timestamp chosen by the slider (never an observation time). */
  at: string;
  ratio: number;
  phase: VesselCutoffPhase;
  /** Latest known observation guaranteed at or before the cutoff, if any. */
  nearestKnownObservationAt: string | null;
  message: string;
}

export interface VesselTimelineOptions {
  /** Reference "now" for range windows and ages. Defaults to Date.now(). */
  now?: number | string | Date;
  range?: VesselTimelineRange;
  /** Cutoff position 0..1 over the selected range; defaults to 1 (range end). */
  cutoffRatio?: number;
  /** Explicit cutoff timestamp (clamped to the selected range). */
  cutoff?: number | string | Date | null;
  staleThresholdDays?: number;
  gapHours?: number;
  windowDays?: number;
}

export interface VesselTimelineModel {
  vesselKey: string;
  name: string;
  range: VesselTimelineRange;
  rangeHours: number;
  referenceNow: string;
  rangeStart: string;
  rangeEnd: string;
  status: VesselTimelineStatus;
  inWindow: boolean;
  outOfWindow: boolean;
  noSignal: boolean;
  stale: boolean;
  staleThresholdDays: number;
  observedAt: string | null;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  observedAgeHours: number | null;
  observedAgeDays: number | null;
  lastSeenAgeHours: number | null;
  lastSeenAgeDays: number | null;
  /** Convenience mirrors of the selected range slice. */
  segments: VesselTrackSegment[];
  segmentCount: number;
  pointCount: number;
  pointCountExact: boolean;
  gapCount: number;
  gaps: VesselTimelineGap[];
  bounds: CoordinateBounds | null;
  latest: VesselLatestSnapshot | null;
  /** Full bundle track summary (independent of the selected range). */
  track: VesselTrackSummary;
  /** Last known record, listed even when the selected range has no data. */
  lastRecord: VesselLatestSnapshot | null;
  windowPointCount: number | null;
  slice: VesselTimelineSlice;
  cutoff: VesselTimelineCutoff;
  notices: string[];
}

export function isVesselTimelineRange(value: unknown): value is VesselTimelineRange {
  return value === '24h' || value === '7d' || value === '30d';
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function toMillis(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === 'string' && value.trim()) {
    const ms = Date.parse(value.trim());
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

function originalTimestamp(value: unknown): string | null {
  if (typeof value === 'string' && value.trim() && toMillis(value) !== null) return value.trim();
  return null;
}

function validPosition(lat: unknown, lon: unknown): { lat: number; lon: number } | null {
  if (!finiteNumber(lat) || !finiteNumber(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { lat, lon };
}

function validLngLat(value: unknown): [number, number] | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  const lon = value[0];
  const lat = value[1];
  if (!finiteNumber(lon) || !finiteNumber(lat)) return null;
  if (lon < -180 || lon > 180 || lat < -90 || lat > 90) return null;
  return [lon, lat];
}

export function computeCoordinateBounds(points: ReadonlyArray<[number, number]>): CoordinateBounds | null {
  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let count = 0;
  for (const point of points) {
    if (!Array.isArray(point) || point.length < 2) continue;
    const [lon, lat] = point;
    if (!finiteNumber(lon) || !finiteNumber(lat)) continue;
    if (lon < -180 || lon > 180 || lat < -90 || lat > 90) continue;
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    count += 1;
  }
  return count ? { minLon, maxLon, minLat, maxLat } : null;
}

function mergeBounds(a: CoordinateBounds | null, b: CoordinateBounds | null): CoordinateBounds | null {
  if (!a) return b;
  if (!b) return a;
  return {
    minLon: Math.min(a.minLon, b.minLon),
    maxLon: Math.max(a.maxLon, b.maxLon),
    minLat: Math.min(a.minLat, b.minLat),
    maxLat: Math.max(a.maxLat, b.maxLat)
  };
}

/**
 * Validate the bundle's MultiLineString track. Invalid coordinates are never
 * repaired, padded or used to invent new positions; degenerate segments with
 * fewer than two valid positions are skipped.
 */
export function extractVesselTrackSegments(vessel: FleetTrackVessel | null | undefined): VesselTrackSegment[] {
  const track = vessel?.track;
  if (!track || track.type !== 'MultiLineString' || !Array.isArray(track.coordinates)) return [];
  const segments: VesselTrackSegment[] = [];
  for (const rawSegment of track.coordinates) {
    if (!Array.isArray(rawSegment)) continue;
    const coordinates: [number, number][] = [];
    for (const rawPoint of rawSegment) {
      const point = validLngLat(rawPoint);
      if (point) coordinates.push(point);
    }
    if (coordinates.length < 2) continue;
    const bounds = computeCoordinateBounds(coordinates);
    if (!bounds) continue;
    segments.push({
      index: segments.length,
      coordinates,
      pointCount: coordinates.length,
      bounds
    });
  }
  return segments;
}

/**
 * Gaps are the exporter's >12h breaks between consecutive MultiLineString
 * segments. Durations are unknown because the bundle carries no point times.
 */
export function findVesselTrackGaps(
  segments: ReadonlyArray<VesselTrackSegment>,
  gapHours = VESSEL_GAP_HOURS
): VesselTimelineGap[] {
  const gaps: VesselTimelineGap[] = [];
  for (let i = 1; i < segments.length; i += 1) {
    gaps.push({
      index: gaps.length,
      afterSegmentIndex: segments[i - 1].index,
      beforeSegmentIndex: segments[i].index,
      thresholdHours: gapHours,
      durationHours: null,
      basis: 'segment-break'
    });
  }
  return gaps;
}

export function summarizeVesselTrack(
  vessel: FleetTrackVessel | null | undefined,
  gapHours = VESSEL_GAP_HOURS
): VesselTrackSummary {
  const segments = extractVesselTrackSegments(vessel);
  const gaps = findVesselTrackGaps(segments, gapHours);
  const coordinates = segments.flatMap((segment) => segment.coordinates);
  return {
    segments,
    segmentCount: segments.length,
    pointCount: coordinates.length,
    gapCount: gaps.length,
    gaps,
    bounds: computeCoordinateBounds(coordinates)
  };
}

export function latestPositionSnapshot(vessel: FleetTrackVessel | null | undefined): VesselLatestSnapshot | null {
  const latest = vessel?.latest_position as FleetTrackPosition | null | undefined;
  if (!latest || typeof latest !== 'object') return null;
  const coords = validPosition(latest.lat, latest.lon);
  if (!coords) return null;
  return {
    observedAt: originalTimestamp(latest.observed_at),
    lat: coords.lat,
    lon: coords.lon,
    sog: finiteNumber(latest.sog) ? latest.sog : null,
    cog: finiteNumber(latest.cog) ? latest.cog : null,
    withinWindow: typeof latest.within_window === 'boolean' ? latest.within_window : null
  };
}

export function vesselRangeWindow(
  range: VesselTimelineRange,
  now: number | string | Date = Date.now()
): { range: VesselTimelineRange; hours: number; startMs: number; endMs: number; start: string; end: string } {
  const endMs = toMillis(now) ?? Date.now();
  const hours = VESSEL_RANGE_HOURS[range] ?? VESSEL_RANGE_HOURS['30d'];
  const startMs = endMs - hours * 3600 * 1000;
  return {
    range,
    hours,
    startMs,
    endMs,
    start: new Date(startMs).toISOString(),
    end: new Date(endMs).toISOString()
  };
}

function roundDays(hours: number): number {
  return Math.round((hours / 24) * 100) / 100;
}

function formatAbsolute(ms: number): string {
  return new Date(ms).toISOString();
}

function formatBounds(bounds: CoordinateBounds | null): string {
  if (!bounds) return '无有效坐标';
  return `lon ${bounds.minLon.toFixed(4)}..${bounds.maxLon.toFixed(4)} · lat ${bounds.minLat.toFixed(4)}..${bounds.maxLat.toFixed(4)}`;
}

export function buildVesselTimeline(
  vessel: FleetTrackVessel | null | undefined,
  options: VesselTimelineOptions = {}
): VesselTimelineModel {
  const range: VesselTimelineRange = isVesselTimelineRange(options.range) ? options.range : '30d';
  const staleThresholdDays =
    finiteNumber(options.staleThresholdDays) && options.staleThresholdDays > 0
      ? options.staleThresholdDays
      : VESSEL_STALE_DAYS;
  const gapHours =
    finiteNumber(options.gapHours) && options.gapHours > 0 ? options.gapHours : VESSEL_GAP_HOURS;
  const nowMs = toMillis(options.now) ?? Date.now();
  const rangeWindow = vesselRangeWindow(range, nowMs);
  const { hours: rangeHours, startMs: rangeStartMs, endMs: rangeEndMs } = rangeWindow;

  const track = summarizeVesselTrack(vessel, gapHours);
  const lastRecord = latestPositionSnapshot(vessel);
  const latest = lastRecord;

  const observedAt = latest?.observedAt ?? originalTimestamp(vessel?.last_seen_in_window);
  const lastSeenAt = originalTimestamp(vessel?.last_seen_in_window) ?? observedAt;
  const firstSeenAt = originalTimestamp(vessel?.first_seen_in_window);
  const observedMs = toMillis(observedAt);
  const lastSeenMs = toMillis(lastSeenAt);
  const firstSeenMs = toMillis(firstSeenAt);

  const observedAgeMs = observedMs == null ? null : nowMs - observedMs;
  const lastSeenAgeMs = lastSeenMs == null ? null : nowMs - lastSeenMs;
  const observedAgeHours = observedAgeMs == null ? null : observedAgeMs / 3600000;
  const observedAgeDays = observedAgeHours == null ? null : roundDays(observedAgeHours);
  const lastSeenAgeHours = lastSeenAgeMs == null ? null : lastSeenAgeMs / 3600000;
  const lastSeenAgeDays = lastSeenAgeHours == null ? null : roundDays(lastSeenAgeHours);

  const hasAnyObservation =
    Boolean(latest) || track.segmentCount > 0 || observedMs != null || lastSeenMs != null || firstSeenMs != null;
  const noSignal = !hasAnyObservation;
  const stale =
    (observedAgeDays != null && observedAgeDays > staleThresholdDays) ||
    latest?.withinWindow === false;

  const dataStartMs = firstSeenMs ?? lastSeenMs ?? observedMs;
  const dataEndMs = lastSeenMs ?? observedMs ?? firstSeenMs;
  const hasTimes = dataStartMs != null && dataEndMs != null;

  let status: VesselTimelineStatus;
  let sliceSegments: VesselTrackSegment[];
  let sliceLatest: VesselLatestSnapshot | null;
  let sliceNote: string;
  let pointCountExact: boolean;

  if (noSignal) {
    status = 'no-signal';
    sliceSegments = [];
    sliceLatest = null;
    pointCountExact = false;
    sliceNote = '无 AIS 观测数据。';
  } else if (!hasTimes) {
    // Coordinates exist without observation timestamps: show the real
    // coordinates, but do not claim time-range membership.
    status = 'partial';
    sliceSegments = track.segments;
    sliceLatest = latest;
    pointCountExact = false;
    sliceNote = '未提供观测时刻，无法判断点位是否落在所选时间范围内；未补造时刻或位置。';
  } else if (dataEndMs! < rangeStartMs) {
    status = 'out-of-window';
    sliceSegments = [];
    sliceLatest = null;
    pointCountExact = false;
    sliceNote = `所选 ${range} 范围内无观测；最后观测 ${observedAt ?? lastSeenAt ?? '未标注'} 早于窗口起点 ${rangeWindow.start}。窗口外仅列最后记录。`;
  } else if (dataStartMs! >= rangeStartMs) {
    status = 'in-window';
    sliceSegments = track.segments;
    sliceLatest = latest;
    pointCountExact = true;
    sliceNote = `已知观测窗口完全落在所选 ${range} 范围内。`;
  } else {
    status = 'partial';
    sliceSegments = track.segments;
    sliceLatest = latest;
    pointCountExact = false;
    sliceNote = `已知观测窗口跨出所选 ${range} 范围起点；bundle 未提供逐点观测时刻，保留真实轨迹点但不按时间裁剪，也不补造点位。`;
  }

  const sliceCoordinates = sliceSegments.flatMap((segment) => segment.coordinates);
  const sliceGaps = findVesselTrackGaps(sliceSegments, gapHours);
  const slicePointCount = sliceCoordinates.length;
  const sliceBounds = mergeBounds(
    computeCoordinateBounds(sliceCoordinates),
    sliceLatest ? computeCoordinateBounds([[sliceLatest.lon, sliceLatest.lat]]) : null
  );
  const slice: VesselTimelineSlice = {
    status,
    segments: sliceSegments,
    segmentCount: sliceSegments.length,
    pointCount: slicePointCount,
    pointCountExact,
    gapCount: sliceGaps.length,
    gaps: sliceGaps,
    bounds: sliceBounds,
    latest: sliceLatest,
    note: sliceNote
  };

  // Interactive cutoff: a position inside the selected range, never a
  // fabricated observation time.
  let cutoffMs = rangeEndMs;
  if (options.cutoff != null) {
    const explicit = toMillis(options.cutoff);
    if (explicit != null) cutoffMs = Math.min(rangeEndMs, Math.max(rangeStartMs, explicit));
  } else if (finiteNumber(options.cutoffRatio)) {
    const ratio = Math.min(1, Math.max(0, options.cutoffRatio));
    cutoffMs = rangeStartMs + ratio * (rangeEndMs - rangeStartMs);
  }
  const cutoffRatio = Math.min(1, Math.max(0, (cutoffMs - rangeStartMs) / (rangeEndMs - rangeStartMs)));
  const cutoffPhase: VesselCutoffPhase = noSignal
    ? 'no-signal'
    : !hasTimes
      ? 'within-observation-window'
      : cutoffMs < dataStartMs!
        ? 'before-observations'
        : cutoffMs >= dataEndMs!
          ? 'at-or-after-latest'
          : 'within-observation-window';
  let nearestKnownObservationAt: string | null = null;
  let cutoffMessage: string;
  if (cutoffPhase === 'no-signal') {
    cutoffMessage = VESSEL_NO_SIGNAL_NOTICE;
  } else if (cutoffPhase === 'before-observations') {
    cutoffMessage = `截止 ${formatAbsolute(cutoffMs)} 早于已知首次观测 ${firstSeenAt ?? observedAt ?? lastSeenAt ?? '未标注'}，该时刻之前无过去观测。`;
  } else if (cutoffPhase === 'at-or-after-latest') {
    nearestKnownObservationAt = observedAt ?? lastSeenAt ?? firstSeenAt;
    cutoffMessage = `截止 ${formatAbsolute(cutoffMs)} 位于最近观测之后；最近过去观测：${nearestKnownObservationAt ?? '未标注'}。`;
  } else if (!hasTimes) {
    cutoffMessage = `截止 ${formatAbsolute(cutoffMs)}；未提供观测时刻，无法匹配该时刻的过去观测。`;
  } else {
    nearestKnownObservationAt = firstSeenAt;
    cutoffMessage = `截止 ${formatAbsolute(cutoffMs)} 位于观测窗口内；bundle 未提供逐点观测时刻，无法确定中间点时刻（最近已知不晚于截止的端点：${firstSeenAt ?? '未标注'}）。`;
  }
  const cutoff: VesselTimelineCutoff = {
    at: formatAbsolute(cutoffMs),
    ratio: Math.round(cutoffRatio * 1000) / 1000,
    phase: cutoffPhase,
    nearestKnownObservationAt,
    message: cutoffMessage
  };

  const notices: string[] = [];
  if (noSignal) notices.push(VESSEL_NO_SIGNAL_NOTICE);
  if (status === 'out-of-window') notices.push(sliceNote);
  if (status === 'partial' && !noSignal) notices.push(sliceNote);
  if (stale) {
    const ageText = observedAgeDays == null ? '观测时间未知' : `最后观测距今 ${observedAgeDays} 天`;
    notices.push(
      `${ageText}，超过 ${staleThresholdDays} 天阈值（过期/疑似非活动，仅基于已收到的 AIS 观测；无信号不等同于闲置、停租或退出市场）。`
    );
  }
  if (track.gapCount > 0 && status !== 'no-signal') {
    notices.push(
      `轨迹按 >${gapHours} 小时中断分成 ${track.segmentCount} 段，检测到 ${track.gapCount} 处缺口（bundle 未提供逐点时刻，缺口时长不可计算）。`
    );
  }

  const rawWindowPointCount = Number(vessel?.window_point_count);
  const windowPointCount =
    Number.isFinite(rawWindowPointCount) && rawWindowPointCount >= 0 ? rawWindowPointCount : null;

  return {
    vesselKey: String(vessel?.vessel_key ?? ''),
    name: String(vessel?.name ?? ''),
    range,
    rangeHours,
    referenceNow: formatAbsolute(nowMs),
    rangeStart: rangeWindow.start,
    rangeEnd: rangeWindow.end,
    status,
    inWindow: status === 'in-window' || status === 'partial',
    outOfWindow: status === 'out-of-window',
    noSignal,
    stale,
    staleThresholdDays,
    observedAt,
    firstSeenAt,
    lastSeenAt,
    observedAgeHours: observedAgeHours == null ? null : Math.round(observedAgeHours * 100) / 100,
    observedAgeDays,
    lastSeenAgeHours: lastSeenAgeHours == null ? null : Math.round(lastSeenAgeHours * 100) / 100,
    lastSeenAgeDays,
    segments: slice.segments,
    segmentCount: slice.segmentCount,
    pointCount: slice.pointCount,
    pointCountExact: slice.pointCountExact,
    gapCount: slice.gapCount,
    gaps: slice.gaps,
    bounds: slice.bounds,
    latest: slice.latest,
    track,
    lastRecord,
    windowPointCount,
    slice,
    cutoff,
    notices
  };
}

/** Human-readable bounds summary used by the detail panel. */
export function formatVesselBounds(bounds: CoordinateBounds | null): string {
  return formatBounds(bounds);
}

/** Human-readable gap summary used by the detail panel. */
export function formatVesselGapSummary(model: Pick<VesselTimelineModel, 'segmentCount' | 'gapCount' | 'track'>): string {
  if (model.segmentCount === 0) {
    return model.track.segmentCount > 0
      ? `所选范围无轨迹段（可用轨迹 ${model.track.segmentCount} 段 / ${model.track.gapCount} 处缺口）`
      : '无轨迹段 / 0 处缺口';
  }
  return `轨迹 ${model.segmentCount} 段 · 缺口 ${model.gapCount} 处（>${VESSEL_GAP_HOURS} 小时中断分段）`;
}
