/**
 * Clearly-labelled synthetic rows for the public market preview route.
 * These are NOT real market events and must never be mixed into live results.
 */
export const publicMarketSampleRows = [
  {
    event_id: 'sample-north-sea-tz-001',
    occurred_on: '2026-12-18',
    occurred_date_precision: 'day',
    published_on: '2026-12-19',
    verified_on: '2026-12-22',
    region: 'North Sea',
    country_code: 'GB',
    lat: 56.1,
    lon: 3.4,
    geometry: { type: 'Point', coordinates: [3.4, 56.1] },
    geometry_precision: 'approx',
    source_name: 'Synthetic preview notice (not real)',
    source_url: 'https://example.invalid/synthetic/north-sea-tz',
    source_license_status: 'approved',
    public_summary:
      '合成样例：北海某海域拟开展 0–5 m 过渡带水深与浅层地质调查；此条用于界面与跨产品路径验收，不代表真实公告或招标。',
    related_topic_ids: ['transition-zone-survey', 'europe-tz-shallow-water'],
    published_at: '2026-12-19T08:00:00+00:00',
    updated_at: '2026-12-22T08:00:00+00:00'
  },
  {
    event_id: 'sample-baltic-site-002',
    occurred_on: '2026-12-12',
    occurred_date_precision: 'day',
    published_on: '2026-12-13',
    verified_on: '2026-12-21',
    region: 'Baltic Sea',
    country_code: 'SE',
    lat: null,
    lon: null,
    geometry: null,
    geometry_precision: 'region',
    source_name: 'Synthetic preview notice (not real)',
    source_url: 'https://example.invalid/synthetic/baltic-site',
    source_license_status: 'approved',
    public_summary:
      '合成样例：波罗的海区域级海上场址调查信息，仅提供区域范围，无精确坐标；不得用国家中心代替项目位置。',
    related_topic_ids: ['offshore-site-investigation'],
    published_at: '2026-12-13T08:00:00+00:00',
    updated_at: '2026-12-21T08:00:00+00:00'
  },
  {
    event_id: 'sample-ccs-undated-003',
    occurred_on: null,
    occurred_date_precision: 'unknown',
    published_on: '2026-12-10',
    verified_on: '2026-12-20',
    region: 'North Sea',
    country_code: 'NO',
    lat: null,
    lon: null,
    geometry: null,
    geometry_precision: 'unknown',
    source_name: 'Synthetic preview notice (not real)',
    source_url: 'https://example.invalid/synthetic/ccs-undated',
    source_license_status: 'approved',
    public_summary:
      '合成样例：北海地下储层与封存评价相关线索，发生日期未知，单列展示，不补造日期与点位。',
    related_topic_ids: ['subsurface-reservoir-evaluation'],
    published_at: '2026-12-10T08:00:00+00:00',
    updated_at: '2026-12-20T08:00:00+00:00'
  }
];

export const publicTopicLinks: Record<string, { label: string; href: string }> = {
  'transition-zone-survey': { label: '过渡带调查能力专题', href: 'capabilities/topics/transition-zone-survey/' },
  'offshore-site-investigation': { label: '海上场址调查能力专题', href: 'capabilities/topics/offshore-site-investigation/' },
  'subsurface-reservoir-evaluation': { label: '地下储层与封存评价能力专题', href: 'capabilities/topics/subsurface-reservoir-evaluation/' },
  'europe-tz-shallow-water': { label: '欧洲 TZ 浅水带 Atlas 专题', href: 'atlas/europe-tz-shallow-water/' }
};
