import { getCountryDossier } from './aggregate';
import { deriveDisplayStatus } from './derive';
import type { OpportunityMapRepository } from './repository';
import type {
  CountryProfile, MapDataset, MapIndexRecord, MarketIntelCard,
  OpportunityDetail, OpportunityOrganizationLink, Organization,
  OrganizationPresence, SourceRecord
} from './types';

export interface SupabaseRepositoryOptions {
  url: string;
  publishableKey: string;
  /** Snapshot token; construct a new repository when the account changes. */
  accessToken?: string | null;
  fetcher?: typeof fetch;
}

type RawRow = Record<string, unknown>;
type OpportunityRow = Omit<OpportunityDetail, 'displayStatus' | 'organizations' | 'clientName' | 'sourceName'>;
type LinkRow = Omit<OpportunityOrganizationLink, 'name'> & { opportunityId: string };
type IntelRow = MarketIntelCard & { sourceId?: string | null };

const PAGE_SIZE = 1000;
// A full snapshot read is retained only for the legacy `loadDataset()` call.
// First paint never uses it: live boot reads `om_map_index` + `om_countries`.
const MAX_ROWS_PER_TABLE = 10000;
const COUNTRY_COLUMNS = 'country_code,iso_numeric,name_zh,name_en,region,subregion,market_stage,summary_zh,summary_en,centroid_lat,centroid_lon,map_enabled,visibility';
const INDEX_COLUMNS = 'opportunity_id,public_ref,record_type,title,country_code,lat,lon,location_confidence,business_category,size_tier,lifecycle,display_status,deadline_at,value_usd_est,visibility,updated_at,is_sample';
const DETAIL_COLUMNS = 'opportunity_id,public_ref,record_type,title,summary,country_code,offshore_area,lat,lon,location_confidence,location_note,business_category,service_types,size_tier,size_source,value_amount,value_currency,value_usd_est,lifecycle,deadline_at,deadline_timezone,client_org_id,source_id,source_ref,source_url,parse_confidence,review_status,visibility,is_sample,updated_at';
const LINK_COLUMNS = 'opportunity_id,org_id,role,note,confidence';
const ORG_COLUMNS = 'org_id,name,name_norm,org_type,hq_country_code,website,summary,visibility';
const PRESENCE_COLUMNS = 'presence_id,org_id,country_code,role,strength,note,source_id,confidence,valid_from,valid_to,visibility';
const INTEL_COLUMNS = 'intel_id,country_code,intel_type,title,body_md,org_id,opportunity_id,source_id,source_url,confidence,valid_from,valid_to,visibility';
const SOURCE_COLUMNS = 'source_id,source_type,name,url,publisher,license_note,reliability,visibility';

// Explicit selects below define the browser data surface. Convert only the
// top-level column names; user-supplied strings are not transformed.
function camelRow<T>(raw: RawRow): T {
  return Object.fromEntries(Object.entries(raw).map(([key, value]) =>
    [key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()), value]
  )) as T;
}

function validProfile(country: CountryProfile): CountryProfile | null {
  // SQL permits incomplete profiles. Skip them with a warning rather than
  // failing the whole live map; index rows for missing countries are dropped
  // by the client's country-code intersection.
  if (!country.isoNumeric || !Number.isFinite(country.centroidLat) ||
      !Number.isFinite(country.centroidLon)) {
    console.warn('[opportunity-map] skipping incomplete country profile', country.countryCode);
    return null;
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

function uniqueValues<T>(values: T[]): T[] {
  return [...new Set(values)];
}

function inFilter(column: string, values: string[]): Record<string, string> {
  return { [column]: 'in.(' + values.join(',') + ')' };
}

/** RLS-scoped, read-only PostgREST adapter. No secret/service-role credentials. */
export function createSupabaseRepository(options: SupabaseRepositoryOptions): OpportunityMapRepository {
  const base = new URL(options.url);
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) {
    throw new Error('Opportunity Map requires an HTTPS Supabase project URL');
  }
  if (!options.publishableKey.startsWith('sb_publishable_')) {
    throw new Error('Opportunity Map requires a browser-safe Supabase publishable key');
  }
  const request = options.fetcher ?? fetch;
  // Anonymous reads are constrained explicitly; signed-in reads rely on RLS
  // to include only the caller's authorized public/internal records.
  const visible: Record<string, string> = options.accessToken ? {} : { visibility: 'eq.public' };
  async function list<T>(table: string, select: string, order: string, filters: Record<string, string> = {}): Promise<T[]> {
    const rows: T[] = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const url = new URL('/rest/v1/' + table, base);
      url.search = new URLSearchParams({ select, order, limit: String(PAGE_SIZE),
        offset: String(offset), ...filters }).toString();
      const response = await request(url.toString(), {
        headers: { apikey: options.publishableKey, Accept: 'application/json',
          ...(options.accessToken ? { Authorization: `Bearer ${options.accessToken}` } : {}) },
        credentials: 'omit',
        cache: 'no-store',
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

  // First-paint reads are cached per page lifetime. A failed request stays a
  // failure; the client never substitutes the bundled seed dataset.
  let countriesPromise: Promise<CountryProfile[]> | undefined;
  let indexPromise: Promise<MapIndexRecord[]> | undefined;
  const readCountries = (): Promise<CountryProfile[]> =>
    countriesPromise ??= list<CountryProfile>('om_countries', COUNTRY_COLUMNS, 'country_code.asc',
      { ...visible, map_enabled: 'eq.true' })
      .then(rows => rows.map(validProfile).filter((country): country is CountryProfile => country !== null))
      .catch((error) => {
        countriesPromise = undefined;
        throw error;
      });
  const readIndex = (): Promise<MapIndexRecord[]> =>
    indexPromise ??= list<MapIndexRecord>('om_map_index', INDEX_COLUMNS, 'opportunity_id.asc',
      { ...visible, is_sample: 'eq.false' })
      .catch((error) => {
        indexPromise = undefined;
        throw error;
      });

  async function readOrganizations(orgIds: string[]): Promise<Organization[]> {
    if (!orgIds.length) return [];
    return list<Organization>('om_organizations', ORG_COLUMNS, 'org_id.asc',
      { ...visible, ...inFilter('org_id', orgIds) });
  }

  async function readSources(sourceIds: string[]): Promise<SourceRecord[]> {
    if (!sourceIds.length) return [];
    return list<SourceRecord>('om_sources', SOURCE_COLUMNS, 'source_id.asc',
      { ...visible, ...inFilter('source_id', sourceIds) });
  }

  async function readIntel(countryCode: string): Promise<MarketIntelCard[]> {
    const rows = await list<IntelRow>('om_market_intel', INTEL_COLUMNS, 'intel_id.asc', {
      ...visible,
      country_code: 'eq.' + countryCode,
      review_status: 'in.(auto,reviewed)'
    });
    const sourceIds = uniqueValues(
      rows.map(row => row.sourceId).filter((id): id is string => typeof id === 'string' && id.length > 0)
    );
    const sourceById = new Map((await readSources(sourceIds)).map(source => [source.sourceId, source] as const));
    return rows.map(card => {
      const source = card.sourceId ? sourceById.get(card.sourceId) : undefined;
      return {
        ...card,
        bodyMd: card.bodyMd ?? '',
        sourceName: source?.name ?? card.sourceName ?? null,
        sourceUrl: card.sourceUrl ?? source?.url ?? null
      };
    });
  }

  // Dossier context (intel, presence, organizations) does not depend on the
  // active filter. Cache it per country for the page lifetime so rapid filter
  // changes only recompute stats/opportunities from the caller's index slice.
  type DossierBase = {
    intel: MarketIntelCard[];
    presence: OrganizationPresence[];
    organizations: Organization[];
  };
  const dossierBaseCache = new Map<string, Promise<DossierBase>>();
  function readDossierBase(countryCode: string): Promise<DossierBase> {
    const cached = dossierBaseCache.get(countryCode);
    if (cached) return cached;
    const promise = (async (): Promise<DossierBase> => {
      const [intel, rawPresence] = await Promise.all([
        readIntel(countryCode),
        list<OrganizationPresence>('om_organization_presence', PRESENCE_COLUMNS, 'presence_id.asc', {
          ...visible,
          country_code: 'eq.' + countryCode
        })
      ]);
      const organizations = await readOrganizations(uniqueValues(rawPresence.map(row => row.orgId)));
      return {
        intel,
        organizations,
        presence: rawPresence.map(row => ({ ...row, strength: row.strength ?? 'watch' }))
      };
    })().catch((error) => {
      dossierBaseCache.delete(countryCode);
      throw error;
    });
    dossierBaseCache.set(countryCode, promise);
    return promise;
  }

  // Legacy full snapshot. Retained for `loadDataset()` compatibility only; the
  // live client boot path deliberately does not call it.
  async function readSnapshot(): Promise<{ dataset: MapDataset; index: MapIndexRecord[] }> {
    const pub = visible;
    const [index, rawCountries, organizations, presence, sources, details, links, rawIntel] = await Promise.all([
      list<MapIndexRecord>('om_map_index', INDEX_COLUMNS, 'opportunity_id.asc', { ...pub, is_sample: 'eq.false' }),
      list<CountryProfile>('om_countries', COUNTRY_COLUMNS, 'country_code.asc', { ...pub, map_enabled: 'eq.true' }),
      list<Organization>('om_organizations', ORG_COLUMNS, 'org_id.asc', pub),
      list<OrganizationPresence>('om_organization_presence', PRESENCE_COLUMNS, 'presence_id.asc', pub),
      list<SourceRecord>('om_sources', SOURCE_COLUMNS, 'source_id.asc', pub),
      list<OpportunityRow>('om_opportunities', DETAIL_COLUMNS, 'opportunity_id.asc', { ...pub, is_sample: 'eq.false', review_status: 'in.(auto,reviewed)' }),
      list<LinkRow>('om_opportunity_organizations', LINK_COLUMNS, 'opportunity_id.asc,org_id.asc,role.asc'),
      list<IntelRow>('om_market_intel', INTEL_COLUMNS, 'intel_id.asc', { ...pub, review_status: 'in.(auto,reviewed)' })
    ]);
    const countries = rawCountries
      .map(validProfile)
      .filter((country): country is CountryProfile => country !== null);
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

  let snapshot: Promise<{ dataset: MapDataset; index: MapIndexRecord[] }> | undefined;

  return {
    async loadDataset() { return (await (snapshot ??= readSnapshot())).dataset; },
    async listCountries() { return readCountries(); },
    async listMapIndex() { return readIndex(); },

    async getCountryDossier(countryCode, records) {
      const normalized = countryCode.trim().toUpperCase();
      const country = (await readCountries()).find(item => item.countryCode === normalized);
      if (!country) return null;

      const recordSlice = records
        ?? (await readIndex()).filter(record => record.countryCode.toUpperCase() === normalized);
      const base = await readDossierBase(normalized);

      // Reuse the shared aggregation so dossier stats and ordering never drift
      // between static and live mode.
      return getCountryDossier(
        {
          countries: [country],
          opportunities: [],
          organizations: base.organizations,
          presence: base.presence,
          intel: base.intel,
          sources: []
        },
        normalized,
        recordSlice
      );
    },

    async getOpportunity(publicRef) {
      const normalized = publicRef.trim();
      const rows = await list<OpportunityRow>('om_opportunities', DETAIL_COLUMNS, 'opportunity_id.asc', {
        public_ref: 'eq.' + normalized,
        ...visible,
        is_sample: 'eq.false',
        review_status: 'in.(auto,reviewed)'
      });
      const row = rows[0];
      // Defence in depth: the query already excludes these rows, but never
      // render a sample or unreviewed detail even if a filter regresses.
      if (!row || row.isSample || (!options.accessToken && row.visibility !== 'public')) return null;
      if (row.reviewStatus !== 'auto' && row.reviewStatus !== 'reviewed') return null;

      const linkRows = await list<LinkRow>('om_opportunity_organizations', LINK_COLUMNS,
        'org_id.asc', { opportunity_id: 'eq.' + row.opportunityId });
      const orgIds = uniqueValues([
        ...linkRows.map(link => link.orgId),
        ...(row.clientOrgId ? [row.clientOrgId] : [])
      ]);
      const [organizations, sources] = await Promise.all([
        readOrganizations(orgIds),
        row.sourceId ? list<SourceRecord>('om_sources', SOURCE_COLUMNS, 'source_id.asc', {
          ...visible,
          source_id: 'eq.' + row.sourceId
        }) : Promise.resolve<SourceRecord[]>([])
      ]);
      const orgById = new Map(organizations.map(org => [org.orgId, org] as const));
      const links: OpportunityOrganizationLink[] = [];
      for (const link of linkRows) {
        const org = orgById.get(link.orgId);
        if (!org) continue;
        links.push({ orgId: link.orgId, name: org.name, role: link.role, note: link.note, confidence: link.confidence });
      }
      const client = row.clientOrgId ? orgById.get(row.clientOrgId) : undefined;
      const source = sources[0];
      return {
        ...row,
        displayStatus: deriveDisplayStatus(row.lifecycle, row.deadlineAt),
        summary: row.summary ?? '',
        serviceTypes: row.serviceTypes ?? [],
        clientName: client?.name ?? null,
        sourceName: source?.name ?? null,
        sourceUrl: row.sourceUrl ?? source?.url ?? null,
        organizations: links
      };
    },

    async listMarketIntel(countryCode) {
      return readIntel(countryCode.trim().toUpperCase());
    },

    async listOrganizations(countryCode) {
      if (!countryCode) {
        return list<Organization>('om_organizations', ORG_COLUMNS, 'org_id.asc', visible);
      }
      const normalized = countryCode.trim().toUpperCase();
      const presence = await list<OrganizationPresence>('om_organization_presence', PRESENCE_COLUMNS,
        'presence_id.asc', { ...visible, country_code: 'eq.' + normalized });
      return readOrganizations(uniqueValues(presence.map(row => row.orgId)));
    }
  };
}
