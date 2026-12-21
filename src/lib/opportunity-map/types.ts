/**
 * Opportunity Map — shared domain types.
 *
 * These types are the contract between the frontend, the seed/static
 * repository and the future Supabase repository. Do not add rendering or
 * Supabase-specific fields here; keep this module framework-free.
 */

export type Visibility = 'public' | 'internal' | 'partner';

export type MarketStage = 'core' | 'active' | 'emerging' | 'watch' | 'none';

export type BusinessCategory =
  | 'seismic'
  | 'geotech_site'
  | 'pipeline_cable'
  | 'wind'
  | 'ccus'
  | 'positioning_rental'
  | 'usv'
  | 'offshore_eng'
  | 'other';

export type Lifecycle =
  | 'watch'
  | 'identified'
  | 'tender'
  | 'bidding'
  | 'submitted'
  | 'awarded'
  | 'closed'
  | 'cancelled';

/** `closing_soon` is derived from `deadlineAt`; it is never stored as a lifecycle. */
export type DisplayStatus = Lifecycle | 'closing_soon';

export type SizeTier = 'S' | 'M' | 'L' | 'XL';
export type SizeSource = 'published' | 'estimated' | 'unknown';
export type LocationConfidence = 'exact' | 'approx' | 'country';
export type RecordType = 'tender' | 'pre_tender' | 'lead' | 'framework' | 'award';

/** Lightweight BD view taxonomy layered on top of the existing map/list records. */
export type BdRecordType = 'early_signal' | 'opportunity' | 'framework' | 'award_record';

export type BdStage =
  | 'PIN'
  | 'RFI'
  | 'EOI'
  | 'ITT_Open'
  | 'Clarification'
  | 'Submitted'
  | 'Awarded'
  | 'Lost'
  | 'No_Bid'
  | 'Cancelled'
  | 'Expired';

export type BdDomain =
  | 'geophysical'
  | 'geotechnical'
  | 'uxo'
  | 'cable_pipeline_route'
  | 'offshore_wind'
  | 'ccus_monitoring'
  | 'metocean_env'
  | 'usv_rov_inspection';

export interface EcosystemInfo {
  capability_gaps?: string[];
  /** Internal-only note; stripped by the partner share view/exports. */
  notes?: string | null;
}

export interface OpportunityLinks {
  geotech_cmp_id?: string | null;
  related_pub_id?: string | null;
  [key: string]: unknown;
}

export interface AwardInfo {
  winner?: string | null;
  awarded_on?: string | null;
  spread?: string | null;
  valueAmount?: number | null;
  valueCurrency?: string | null;
  sourceUrl?: string | null;
  sourceName?: string | null;
  [key: string]: unknown;
}

export type OrgType =
  | 'client'
  | 'competitor'
  | 'partner'
  | 'regulator'
  | 'operator'
  | 'epc'
  | 'government'
  | 'other';

export type PresenceStrength = 'dominant' | 'active' | 'emerging' | 'watch';

export type IntelType =
  | 'market_stage'
  | 'regulation'
  | 'local_content'
  | 'entry_barrier'
  | 'pipeline'
  | 'competitor_presence'
  | 'key_client'
  | 'pricing'
  | 'demand_driver'
  | 'risk'
  | 'note';

export type ReviewStatus = 'auto' | 'pending_review' | 'reviewed' | 'rejected';

export type SourceType =
  | 'internal'
  | 'portal'
  | 'email'
  | 'partner'
  | 'public_report'
  | 'news'
  | 'database';

export type Reliability = 'high' | 'medium' | 'low';

export interface CountryProfile {
  /** ISO 3166-1 alpha-2, e.g. `CN`. */
  countryCode: string;
  /** Natural Earth numeric id as a zero-padded string, e.g. `156`. */
  isoNumeric: string;
  nameZh: string;
  nameEn: string;
  region: string;
  subregion?: string;
  marketStage: MarketStage;
  summaryZh: string;
  summaryEn?: string;
  centroidLat: number;
  centroidLon: number;
  mapEnabled?: boolean;
  visibility: Visibility;
}

export interface Organization {
  orgId: string;
  name: string;
  nameNorm?: string;
  orgType: OrgType;
  hqCountryCode?: string | null;
  website?: string | null;
  summary?: string;
  visibility: Visibility;
}

export interface OrganizationPresence {
  presenceId: string;
  orgId: string;
  countryCode: string;
  role: OrgType;
  strength: PresenceStrength;
  note?: string;
  sourceId?: string | null;
  confidence?: number | null;
  validFrom?: string | null;
  validTo?: string | null;
  visibility: Visibility;
}

export interface OrganizationPresenceWithOrg extends OrganizationPresence {
  organization: Organization;
}

export interface SourceRecord {
  sourceId: string;
  sourceType: SourceType;
  name: string;
  url?: string | null;
  publisher?: string | null;
  licenseNote?: string | null;
  reliability?: Reliability;
  visibility: Visibility;
}

/** One row of the lightweight map index. Keep this under ~15 fields. */
export interface MapIndexRecord {
  opportunityId: string;
  publicRef: string;
  recordType: RecordType;
  title: string;
  countryCode: string;
  lat: number | null;
  lon: number | null;
  locationConfidence: LocationConfidence;
  businessCategory: BusinessCategory;
  sizeTier: SizeTier | null;
  lifecycle: Lifecycle;
  displayStatus: DisplayStatus;
  deadlineAt: string | null;
  valueUsdEst: number | null;
  visibility: Visibility;
  updatedAt: string;
  /** Optional canonical BD taxonomy for report buckets (falls back to recordType). */
  record_type?: BdRecordType;
}

export interface OpportunityOrganizationLink {
  orgId: string;
  name: string;
  role: OrgType;
  note?: string;
  confidence?: number | null;
}

/** Full opportunity record used by the detail panel and the future detail API. */
export interface OpportunityDetail extends MapIndexRecord {
  summary: string;
  clientName: string | null;
  clientOrgId?: string | null;
  offshoreArea?: string | null;
  locationNote?: string | null;
  serviceTypes: string[];
  sizeSource: SizeSource;
  valueAmount: number | null;
  valueCurrency: string | null;
  deadlineTimezone?: string | null;
  sourceId?: string | null;
  sourceName: string | null;
  sourceUrl: string | null;
  sourceRef?: string | null;
  parseConfidence?: number | null;
  reviewStatus: ReviewStatus;
  isSample: boolean;
  organizations: OpportunityOrganizationLink[];
  /** Optional BD metadata; existing rows fall back to recordType/lifecycle/category. */
  record_type?: BdRecordType;
  stage?: BdStage | string;
  domains?: string[];
  area?: string | null;
  owner?: string | null;
  ecosystem?: EcosystemInfo | null;
  links?: OpportunityLinks | null;
  award?: AwardInfo | null;
}

export interface MarketIntelCard {
  intelId: string;
  countryCode: string;
  intelType: IntelType;
  title: string;
  bodyMd: string;
  orgId?: string | null;
  opportunityId?: string | null;
  sourceName?: string | null;
  sourceUrl?: string | null;
  confidence?: number | null;
  validFrom?: string | null;
  validTo?: string | null;
  visibility: Visibility;
}

export interface CountryStats {
  opportunityCount: number;
  knownValueUsd: number;
  closingSoonCount: number;
  categories: Partial<Record<BusinessCategory, number>>;
}

export interface CountryDossier {
  country: CountryProfile;
  stats: CountryStats;
  intel: MarketIntelCard[];
  organizations: OrganizationPresenceWithOrg[];
  opportunities: MapIndexRecord[];
}

/** The full in-memory dataset used by the static repository (v0.1). */
export interface MapDataset {
  countries: CountryProfile[];
  opportunities: OpportunityDetail[];
  organizations: Organization[];
  presence: OrganizationPresence[];
  intel: MarketIntelCard[];
  sources: SourceRecord[];
}

export interface CountryAggregate {
  countryCode: string;
  opportunityCount: number;
  knownValueUsd: number;
  closingSoonCount: number;
  marketStage: MarketStage;
}

export interface MapStats {
  opportunityCount: number;
  countryCount: number;
  knownValueUsd: number;
  closingSoonCount: number;
}

export type CountryFillMode = 'stage' | 'density' | 'off';

export type DeadlineWindow = '14' | '30' | '90' | 'unknown' | 'overdue';
export type Pipeline = 'active' | 'history' | 'all';

export interface FilterState {
  region?: string;
  recordType?: RecordType;
  deadline?: DeadlineWindow;
  pipeline?: Pipeline;
  categories: BusinessCategory[];
  lifecycles: DisplayStatus[];
  sizes: SizeTier[];
  confidence: LocationConfidence[];
  countries: string[];
  query: string;
}

export interface LayerState {
  countryFill: CountryFillMode;
  opportunities: boolean;
  countryBubbles: boolean;
}

export interface MapViewState {
  center: [number, number];
  zoom: number;
  selectedCountry: string | null;
  selectedOpportunity: string | null;
  filters: FilterState;
  layers: LayerState;
}
