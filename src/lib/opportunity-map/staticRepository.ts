import { seedDataset } from '../../data/opportunity-map/seed';
import { getCountryDossier, getOpportunityDetail } from './aggregate';
import { toMapIndex } from './derive';
import type {
  CountryDossier,
  CountryProfile,
  MapDataset,
  MapIndexRecord,
  MarketIntelCard,
  OpportunityDetail,
  Organization
} from './types';
import type { OpportunityMapRepository, RepositoryContext } from './repository';

/**
 * v0.1 repository backed by the bundled seed dataset. The optional context
 * clock keeps deadline-derived status deterministic in tests.
 */
export function createStaticRepository(
  dataset: MapDataset = seedDataset,
  context: RepositoryContext = {}
): OpportunityMapRepository {
  const clock = (): Date => context.now?.() ?? new Date();
  // Mirror `om_map_index`: unreviewed or rejected rows never reach the map.
  const visibleOpportunities = (): OpportunityDetail[] =>
    dataset.opportunities.filter(
      (opportunity) =>
        context.includePending === true ||
        opportunity.reviewStatus === 'auto' ||
        opportunity.reviewStatus === 'reviewed'
    );

  return {
    async loadDataset(): Promise<MapDataset> {
      return dataset;
    },

    async listCountries(): Promise<CountryProfile[]> {
      return [...dataset.countries];
    },

    async listMapIndex(): Promise<MapIndexRecord[]> {
      const now = clock();
      return visibleOpportunities().map((opportunity) => toMapIndex(opportunity, now));
    },

    async getCountryDossier(
      countryCode: string,
      records?: MapIndexRecord[]
    ): Promise<CountryDossier | null> {
      const now = clock();
      const index =
        records ?? visibleOpportunities().map((opportunity) => toMapIndex(opportunity, now));
      return getCountryDossier(dataset, countryCode, index);
    },

    async getOpportunity(publicRef: string): Promise<OpportunityDetail | null> {
      const opportunity = getOpportunityDetail(dataset, publicRef);
      if (!opportunity) return null;
      return opportunity.reviewStatus === 'auto' || opportunity.reviewStatus === 'reviewed'
        ? opportunity
        : null;
    },

    async listMarketIntel(countryCode: string): Promise<MarketIntelCard[]> {
      const normalized = countryCode.trim().toUpperCase();
      return dataset.intel.filter(
        (card) => card.countryCode.toUpperCase() === normalized
      );
    },

    async listOrganizations(countryCode?: string): Promise<Organization[]> {
      if (!countryCode) {
        return [...dataset.organizations];
      }
      const normalized = countryCode.trim().toUpperCase();
      const presentOrgIds = new Set(
        dataset.presence
          .filter((presence) => presence.countryCode.toUpperCase() === normalized)
          .map((presence) => presence.orgId)
      );
      return dataset.organizations.filter((organization) => presentOrgIds.has(organization.orgId));
    }
  };
}
