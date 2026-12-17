import { toMapIndex } from './derive';
import type {
  BusinessCategory,
  CountryAggregate,
  CountryDossier,
  CountryStats,
  IntelType,
  MapDataset,
  MapIndexRecord,
  MapStats,
  OpportunityDetail,
  OrgType,
  OrganizationPresenceWithOrg,
  PresenceStrength
} from './types';

/** Display order for intel cards inside a country dossier. */
const INTEL_TYPE_ORDER: IntelType[] = [
  'market_stage',
  'regulation',
  'local_content',
  'entry_barrier',
  'pipeline',
  'competitor_presence',
  'key_client',
  'pricing',
  'demand_driver',
  'risk',
  'note'
];

const ORG_ROLE_ORDER: OrgType[] = [
  'client',
  'operator',
  'epc',
  'competitor',
  'partner',
  'regulator',
  'government',
  'other'
];

const STRENGTH_ORDER: PresenceStrength[] = ['dominant', 'active', 'emerging', 'watch'];

function sumKnownValueUsd(records: MapIndexRecord[]): number {
  let total = 0;
  for (const record of records) {
    if (record.valueUsdEst != null && Number.isFinite(record.valueUsdEst)) {
      total += record.valueUsdEst;
    }
  }
  return total;
}

function countClosingSoon(records: MapIndexRecord[]): number {
  // `displayStatus` is produced by deriveDisplayStatus when the index is built,
  // so aggregation follows the repository's injected clock.
  return records.reduce((count, record) => count + (record.displayStatus === 'closing_soon' ? 1 : 0), 0);
}

function deadlineTimestamp(deadlineAt: string | null): number {
  if (!deadlineAt) return Number.POSITIVE_INFINITY;
  const timestamp = Date.parse(deadlineAt);
  return Number.isFinite(timestamp) ? timestamp : Number.POSITIVE_INFINITY;
}

function compareValueDesc(a: number | null, b: number | null): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return b - a;
}

function compareOpportunities(a: MapIndexRecord, b: MapIndexRecord): number {
  const aDeadline = deadlineTimestamp(a.deadlineAt);
  const bDeadline = deadlineTimestamp(b.deadlineAt);
  if (aDeadline !== bDeadline) return aDeadline - bDeadline;
  return compareValueDesc(a.valueUsdEst, b.valueUsdEst);
}

function compareIntel(a: { intelType: IntelType; confidence?: number | null }, b: { intelType: IntelType; confidence?: number | null }): number {
  const aOrder = INTEL_TYPE_ORDER.indexOf(a.intelType);
  const bOrder = INTEL_TYPE_ORDER.indexOf(b.intelType);
  if (aOrder !== bOrder) return aOrder - bOrder;
  return (b.confidence ?? -1) - (a.confidence ?? -1);
}

function compareOrganizations(a: OrganizationPresenceWithOrg, b: OrganizationPresenceWithOrg): number {
  const roleDelta = ORG_ROLE_ORDER.indexOf(a.role) - ORG_ROLE_ORDER.indexOf(b.role);
  if (roleDelta !== 0) return roleDelta;
  const strengthDelta = STRENGTH_ORDER.indexOf(a.strength) - STRENGTH_ORDER.indexOf(b.strength);
  if (strengthDelta !== 0) return strengthDelta;
  return a.organization.name.localeCompare(b.organization.name);
}

function computeCountryStats(records: MapIndexRecord[]): CountryStats {
  const categories: Partial<Record<BusinessCategory, number>> = {};
  for (const record of records) {
    categories[record.businessCategory] = (categories[record.businessCategory] ?? 0) + 1;
  }
  return {
    opportunityCount: records.length,
    knownValueUsd: sumKnownValueUsd(records),
    closingSoonCount: countClosingSoon(records),
    categories
  };
}

/**
 * Aggregates map-index records per country for the country fill layer.
 * Every country profile is present in the result, including zero-count
 * countries, so the map can render the `none` stage.
 */
export function aggregateCountries(
  dataset: MapDataset,
  records: MapIndexRecord[]
): Map<string, CountryAggregate> {
  const aggregates = new Map<string, CountryAggregate>();

  for (const country of dataset.countries) {
    const code = country.countryCode.toUpperCase();
    aggregates.set(code, {
      countryCode: code,
      opportunityCount: 0,
      knownValueUsd: 0,
      closingSoonCount: 0,
      marketStage: country.marketStage
    });
  }

  for (const record of records) {
    const code = record.countryCode.toUpperCase();
    let aggregate = aggregates.get(code);
    if (!aggregate) {
      aggregate = {
        countryCode: code,
        opportunityCount: 0,
        knownValueUsd: 0,
        closingSoonCount: 0,
        marketStage: 'none'
      };
      aggregates.set(code, aggregate);
    }
    aggregate.opportunityCount += 1;
    if (record.valueUsdEst != null && Number.isFinite(record.valueUsdEst)) {
      aggregate.knownValueUsd += record.valueUsdEst;
    }
    if (record.displayStatus === 'closing_soon') {
      aggregate.closingSoonCount += 1;
    }
  }

  return aggregates;
}

/** Stats for the currently filtered records. */
export function computeStats(records: MapIndexRecord[]): MapStats {
  const countries = new Set<string>();
  for (const record of records) {
    countries.add(record.countryCode.toUpperCase());
  }
  return {
    opportunityCount: records.length,
    countryCount: countries.size,
    knownValueUsd: sumKnownValueUsd(records),
    closingSoonCount: countClosingSoon(records)
  };
}

/**
 * Builds a country dossier. `records` lets the caller aggregate the current
 * filter/visibility slice instead of the whole dataset.
 */
export function getCountryDossier(
  dataset: MapDataset,
  countryCode: string,
  records?: MapIndexRecord[]
): CountryDossier | null {
  const normalized = countryCode.trim().toUpperCase();
  const country = dataset.countries.find((item) => item.countryCode.toUpperCase() === normalized);
  if (!country) return null;

  const index = records ?? dataset.opportunities.map((opportunity) => toMapIndex(opportunity));
  const countryRecords = index
    .filter((record) => record.countryCode.toUpperCase() === normalized)
    .sort(compareOpportunities);

  const intel = dataset.intel
    .filter((card) => card.countryCode.toUpperCase() === normalized)
    .sort(compareIntel);

  const organizations: OrganizationPresenceWithOrg[] = [];
  for (const presence of dataset.presence) {
    if (presence.countryCode.toUpperCase() !== normalized) continue;
    const organization = dataset.organizations.find((item) => item.orgId === presence.orgId);
    if (organization) organizations.push({ ...presence, organization });
  }
  organizations.sort(compareOrganizations);

  return {
    country,
    stats: computeCountryStats(countryRecords),
    intel,
    organizations,
    opportunities: countryRecords
  };
}

export function getOpportunityDetail(
  dataset: MapDataset,
  publicRef: string
): OpportunityDetail | null {
  const normalized = publicRef.trim().toUpperCase();
  return (
    dataset.opportunities.find(
      (opportunity) => opportunity.publicRef.toUpperCase() === normalized
    ) ?? null
  );
}
