import type {
  CountryDossier,
  CountryProfile,
  MapDataset,
  MapIndexRecord,
  MarketIntelCard,
  OpportunityDetail,
  Organization
} from './types';

/**
 * Data access boundary for the Opportunity Map.
 *
 * v0.1: `StaticRepository` reads the bundled seed dataset.
 * v0.2: `SupabaseRepository` reads `om_map_index` and detail tables; RLS
 *       enforces visibility. Components must not depend on either concrete
 *       implementation.
 */
export interface OpportunityMapRepository {
  /** Full dataset is only exposed by the static implementation; Supabase mode
   *  should compose the smaller methods instead. */
  loadDataset(): Promise<MapDataset>;
  /** Public, map-enabled country profiles. First-paint read in live mode. */
  listCountries(): Promise<CountryProfile[]>;
  /** Lightweight first-paint index. Never carries client names or detail. */
  listMapIndex(): Promise<MapIndexRecord[]>;
  /** On-demand dossier. `records` lets the caller reuse the active filter
   *  slice and `null` means the country has no visible profile. */
  getCountryDossier(countryCode: string, records?: MapIndexRecord[]): Promise<CountryDossier | null>;
  /** On-demand detail. Public, non-sample and reviewed rows only. */
  getOpportunity(publicRef: string): Promise<OpportunityDetail | null>;
  listMarketIntel(countryCode: string): Promise<MarketIntelCard[]>;
  listOrganizations(countryCode?: string): Promise<Organization[]>;
}

export interface RepositoryContext {
  /** Injectable clock so deadline-derived status is testable. */
  now?: () => Date;
  /** Local preview only: include pending_review rows before human approval. */
  includePending?: boolean;
}
