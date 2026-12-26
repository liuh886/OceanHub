import type {
  BusinessCategory,
  DisplayStatus,
  IntelType,
  LocationConfidence,
  MarketStage,
  OrgType,
  PresenceStrength,
  SizeTier,
  Visibility
} from './types';

export type CategoryFamily = 'acquisition' | 'survey' | 'energy' | 'service' | 'other';

export const CATEGORY_FAMILY: Record<BusinessCategory, CategoryFamily> = {
  seismic: 'acquisition',
  geotech_site: 'survey',
  pipeline_cable: 'survey',
  wind: 'survey',
  ccus: 'energy',
  positioning_rental: 'service',
  usv: 'service',
  offshore_eng: 'service',
  other: 'other'
};

export const CATEGORY_LABELS_ZH: Record<BusinessCategory, string> = {
  seismic: '地震采集',
  geotech_site: '地质与场地调查',
  pipeline_cable: '海管海缆路由',
  wind: '海上风电场址',
  ccus: 'CCUS 封存与监测',
  positioning_rental: '导航定位与设备租赁',
  usv: '无人平台服务',
  offshore_eng: '综合海工工程',
  other: '其他'
};

export const FAMILY_LABELS_ZH: Record<CategoryFamily, string> = {
  acquisition: '采集族',
  survey: '调查族',
  energy: '能源族',
  service: '服务族',
  other: '其他'
};

/** MapLibre SDF icon ids, one per visual family. */
export const FAMILY_ICON_IDS: Record<CategoryFamily, string> = {
  acquisition: 'om-family-acquisition',
  survey: 'om-family-survey',
  energy: 'om-family-energy',
  service: 'om-family-service',
  other: 'om-family-other'
};

export const LIFECYCLE_LABELS_ZH: Record<DisplayStatus, string> = {
  watch: '观察',
  identified: '已识别',
  tender: '招标中',
  bidding: '投标中',
  submitted: '已投标',
  awarded: '已授标',
  closed: '已关闭',
  cancelled: '已取消',
  closing_soon: '临近截止'
};

/**
 * 4-color semantic palette (Visual Grammar 2.0):
 *  - Teal/Blue: active bid / tender windows
 *  - Amber:     closing soon / urgent attention
 *  - Sea-green: awarded
 *  - Cool slate: watch, identified, closed, cancelled (recede into context)
 */
export const LIFECYCLE_COLORS: Record<DisplayStatus, string> = {
  closing_soon: '#F59E0B',
  tender: '#38BDF8',
  bidding: '#60C5F1',
  submitted: '#60C5F1',
  awarded: '#34D399',
  watch: '#98AAB9',
  identified: '#A6B6C4',
  closed: '#91A3B4',
  cancelled: '#9EB0C0'
};

export const MARKET_STAGE_LABELS_ZH: Record<MarketStage, string> = {
  core: '核心市场',
  active: '活跃市场',
  emerging: '新兴市场',
  watch: '观察市场',
  none: '无数据'
};

/** Monochromatic oceanic teal/slate ramp so country fills stay airy and badges pass >=4.5:1 on dark surfaces. */
export const MARKET_STAGE_COLORS: Record<MarketStage, string> = {
  core: '#4DB6C0',
  active: '#6AB5C4',
  emerging: '#82BFC9',
  watch: '#9DB0BF',
  none: '#8598A8'
};

export const MARKET_STAGE_FILL_OPACITY: Record<MarketStage, number> = {
  core: 0.20,
  active: 0.13,
  emerging: 0.08,
  watch: 0.04,
  none: 0
};

export const SIZE_TIER_LABELS: Record<SizeTier, string> = {
  S: 'S · < $1M',
  M: 'M · $1–5M',
  L: 'L · $5–20M',
  XL: 'XL · > $20M'
};

export const SIZE_TIER_RADIUS: Record<SizeTier, number> = {
  S: 5,
  M: 7,
  L: 9.5,
  XL: 12
};

export const LOCATION_CONFIDENCE_LABELS_ZH: Record<LocationConfidence, string> = {
  exact: '精确位置',
  approx: '近似位置',
  country: '仅国家级'
};

export const INTEL_TYPE_LABELS_ZH: Record<IntelType, string> = {
  market_stage: '市场阶段',
  regulation: '监管要求',
  local_content: '本地化要求',
  entry_barrier: '进入壁垒',
  pipeline: '项目管道',
  competitor_presence: '竞争格局',
  key_client: '关键客户',
  pricing: '价格与成本',
  demand_driver: '需求驱动',
  risk: '风险',
  note: '备注'
};

export const ORG_TYPE_LABELS_ZH: Record<OrgType, string> = {
  client: '甲方',
  competitor: '竞争对手',
  partner: '伙伴',
  regulator: '监管机构',
  operator: '作业者',
  epc: 'EPC',
  government: '政府',
  other: '其他'
};

export const PRESENCE_STRENGTH_LABELS_ZH: Record<PresenceStrength, string> = {
  dominant: '主导',
  active: '活跃',
  emerging: '新兴',
  watch: '观察'
};

export const VISIBILITY_LABELS_ZH: Record<Visibility, string> = {
  public: '公开',
  internal: '内部',
  partner: '伙伴可见'
};

export const CATEGORY_ORDER: BusinessCategory[] = [
  'seismic',
  'geotech_site',
  'pipeline_cable',
  'wind',
  'ccus',
  'positioning_rental',
  'usv',
  'offshore_eng',
  'other'
];

export const DISPLAY_STATUS_ORDER: DisplayStatus[] = [
  'closing_soon',
  'tender',
  'bidding',
  'submitted',
  'watch',
  'identified',
  'awarded',
  'closed',
  'cancelled'
];
