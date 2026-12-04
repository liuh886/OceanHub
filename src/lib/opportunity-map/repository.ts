import type {
  CountryDossier,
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
  listMapIndex(): Promise<MapIndexRecord[]>;
  getCountryDossier(countryCode: string): Promise<CountryDossier | null>;
  getOpportunity(publicRef: string): Promise<OpportunityDetail | null>;
  listMarketIntel(countryCode: string): Promise<MarketIntelCard[]>;
  listOrganizations(countryCode?: string): Promise<Organization[]>;
}

export interface RepositoryContext {
  /** Injectable clock so deadline-derived status is testable. */
  now?: () => Date;
}
