import { getCountryDossier, getOpportunityDetail } from './aggregate';
import type { OpportunityMapRepository } from './repository';
import type {
  CountryProfile, MapDataset, MapIndexRecord, MarketIntelCard,
  OpportunityDetail, OpportunityOrganizationLink, Organization,
  OrganizationPresence, SourceRecord
} from './types';

export interface SupabaseRepositoryOptions {
  url: string;
  publishableKey: string;
  fetcher?: typeof fetch;
}

type RawRow = Record<string, unknown>;
type OpportunityRow = Omit<OpportunityDetail, 'displayStatus' | 'organizations' | 'clientName' | 'sourceName'>;
type LinkRow = Omit<OpportunityOrganizationLink, 'name'> & { opportunityId: string };
type IntelRow = MarketIntelCard & { sourceId?: string | null };

const PAGE_SIZE = 250;
// v0.1 still renders a coherent client-side snapshot. Do not silently truncate
// when a deployment grows beyond this MVP budget.
const MAX_ROWS_PER_TABLE = 10000;
const INDEX_COLUMNS = 'opportunity_id,public_ref,record_type,title,country_code,lat,lon,location_confidence,business_category,size_tier,lifecycle,display_status,deadline_at,value_usd_est,visibility,updated_at';
const DETAIL_COLUMNS = 'opportunity_id,public_ref,record_type,title,summary,country_code,offshore_area,lat,lon,location_confidence,location_note,business_category,service_types,size_tier,size_source,value_amount,value_currency,value_usd_est,lifecycle,deadline_at,deadline_timezone,client_org_id,source_id,source_ref,source_url,parse_confidence,review_status,visibility,is_sample,updated_at';

// Explicit selects below define the browser data surface. Convert only the
// top-level column names; user-supplied strings are not transformed.
function camelRow<T>(raw: RawRow): T {
  return Object.fromEntries(Object.entries(raw).map(([key, value]) =>
    [key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()), value]
  )) as T;
}

function validProfile(country: CountryProfile): CountryProfile {
  // SQL permits incomplete profiles, but the current map requires a real
  // centroid and ISO join key. Fail visibly instead of inventing coordinates.
  if (!country.isoNumeric || !Number.isFinite(country.centroidLat) ||
      !Number.isFinite(country.centroidLon)) {
    throw new Error('Opportunity Map country profile incomplete: ' + country.countryCode);
  }
  return {
    ...country,
    nameZh: country.nameZh || country.nameEn || country.countryCode,
    nameEn: country.nameEn || country.countryCode,
    region: country.region || '',
    marketStage: country.marketStage || 'none',
    summaryZh: country.summaryZh || '',
    isoNumeric: country.isoNumeric.trim().padStart(3, '0'),
    countryCode: country.countryCode.trim().toUpperCase()
  };
}

/** Anonymous, read-only PostgREST adapter. No secret/service-role credentials. */
export function createSupabaseRepository(options: SupabaseRepositoryOptions): OpportunityMapRepository {
  const base = new URL(options.url);
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) {
    throw new Error('Opportunity Map requires an HTTPS Supabase project URL');
  }
  if (!options.publishableKey.startsWith('sb_publishable_')) {
    throw new Error('Opportunity Map requires a browser-safe Supabase publishable key');
  }
  const request = options.fetcher ?? fetch;
  async function list<T>(table: string, select: string, order: string, filters: Record<string, string> = {}): Promise<T[]> {
    const rows: T[] = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const url = new URL('/rest/v1/' + table, base);
      url.search = new URLSearchParams({ select, order, limit: String(PAGE_SIZE),
        offset: String(offset), ...filters }).toString();
      const response = await request(url.toString(), {
        headers: { apikey: options.publishableKey, Accept: 'application/json' },
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(12000)
      });
      if (!response.ok) throw new Error('Opportunity Map data unavailable: ' + table + ' (' + response.status + ')');
      const page: unknown = await response.json();
      if (!Array.isArray(page)) throw new Error('Unexpected Opportunity Map response: ' + table);
      rows.push(...page.map(row => camelRow<T>(row as RawRow)));
      if (rows.length > MAX_ROWS_PER_TABLE) throw new Error('Opportunity Map snapshot budget exceeded: ' + table);
      if (page.length < PAGE_SIZE) return rows;
    }
  }

  async function readSnapshot(): Promise<{ dataset: MapDataset; index: MapIndexRecord[] }> {
    const pub = { visibility: 'eq.public' };
    const [index, rawCountries, organizations, presence, sources, details, links, rawIntel] = await Promise.all([
      list<MapIndexRecord>('om_map_index', INDEX_COLUMNS, 'opportunity_id.asc', pub),
      list<CountryProfile>('om_countries', 'country_code,iso_numeric,name_zh,name_en,region,subregion,market_stage,summary_zh,summary_en,centroid_lat,centroid_lon,map_enabled,visibility', 'country_code.asc', { ...pub, map_enabled: 'eq.true' }),
      list<Organization>('om_organizations', 'org_id,name,name_norm,org_type,hq_country_code,website,summary,visibility', 'org_id.asc', pub),
      list<OrganizationPresence>('om_organization_presence', 'presence_id,org_id,country_code,role,strength,note,source_id,confidence,valid_from,valid_to,visibility', 'presence_id.asc', pub),
      list<SourceRecord>('om_sources', 'source_id,source_type,name,url,publisher,license_note,reliability,visibility', 'source_id.asc', pub),
      list<OpportunityRow>('om_opportunities', DETAIL_COLUMNS, 'opportunity_id.asc', { ...pub, is_sample: 'eq.false', review_status: 'in.(auto,reviewed)' }),
      list<LinkRow>('om_opportunity_organizations', 'opportunity_id,org_id,role,note,confidence', 'opportunity_id.asc,org_id.asc,role.asc'),
      list<IntelRow>('om_market_intel', 'intel_id,country_code,intel_type,title,body_md,org_id,opportunity_id,source_id,source_url,confidence,valid_from,valid_to,visibility', 'intel_id.asc', { ...pub, review_status: 'in.(auto,reviewed)' })
    ]);
    const countries = rawCountries.map(validProfile);
    const countryCodes = new Set(countries.map(country => country.countryCode));
    const orgById = new Map(organizations.map(org => [org.orgId, org]));
    const sourceById = new Map(sources.map(source => [source.sourceId, source]));
    const indexById = new Map(index.map(row => [row.opportunityId, row]));
    const linksById = new Map<string, OpportunityOrganizationLink[]>();
    for (const link of links) {
      const org = orgById.get(link.orgId);
      if (!org) continue;
      const existing = linksById.get(link.opportunityId) ?? [];
      existing.push({ orgId: link.orgId, name: org.name, role: link.role, note: link.note, confidence: link.confidence });
      linksById.set(link.opportunityId, existing);
    }
    const opportunities: OpportunityDetail[] = [];
    const liveIndex: MapIndexRecord[] = [];
    for (const row of details) {
      const mapRow = indexById.get(row.opportunityId);
      // Intersect the two reads so concurrent visibility changes never widen
      // the public slice. No sample rows are included in live mode.
      if (!mapRow || row.isSample || !countryCodes.has(row.countryCode)) continue;
      const source = row.sourceId ? sourceById.get(row.sourceId) : undefined;
      const client = row.clientOrgId ? orgById.get(row.clientOrgId) : undefined;
      liveIndex.push(mapRow);
      opportunities.push({
        ...row, ...mapRow,
        summary: row.summary ?? '',
        serviceTypes: row.serviceTypes ?? [],
        clientName: client?.name ?? null,
        sourceName: source?.name ?? null,
        sourceUrl: row.sourceUrl ?? source?.url ?? null,
        organizations: linksById.get(row.opportunityId) ?? []
      });
    }
    const intel = rawIntel.filter(card => countryCodes.has(card.countryCode)).map(card => {
      const source = card.sourceId ? sourceById.get(card.sourceId) : undefined;
      return { ...card, bodyMd: card.bodyMd ?? '', sourceName: source?.name ?? null,
        sourceUrl: card.sourceUrl ?? source?.url ?? null };
    });
    return {
      index: liveIndex,
      dataset: { countries, opportunities, organizations, sources, intel,
        presence: presence.filter(row => countryCodes.has(row.countryCode) && orgById.has(row.orgId))
          .map(row => ({ ...row, strength: row.strength ?? 'watch' })) }
    };
  }

  // Keep all selectors on the same snapshot for a page lifetime. A failed
  // request remains a failure, never a silent substitution of prototype data.
  let snapshot: Promise<{ dataset: MapDataset; index: MapIndexRecord[] }> | undefined;
  const read = () => snapshot ??= readSnapshot();
  return {
    async loadDataset() { return (await read()).dataset; },
    async listMapIndex() { return (await read()).index; },
    async getCountryDossier(countryCode) {
      const { dataset, index } = await read();
      return getCountryDossier(dataset, countryCode, index);
    },
    async getOpportunity(publicRef) { return getOpportunityDetail((await read()).dataset, publicRef); },
    async listMarketIntel(countryCode) {
      return (await read()).dataset.intel.filter(card => card.countryCode === countryCode.trim().toUpperCase());
    },
    async listOrganizations(countryCode) {
      const { dataset } = await read();
      if (!countryCode) return dataset.organizations;
      const ids = new Set(dataset.presence.filter(row => row.countryCode === countryCode.trim().toUpperCase()).map(row => row.orgId));
      return dataset.organizations.filter(org => ids.has(org.orgId));
    }
  };
}
