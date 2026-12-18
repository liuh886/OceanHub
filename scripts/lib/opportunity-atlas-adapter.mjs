/*
 * Opportunity Map → Map Atlas adapter.
 *
 * Converts OceanHub's public MapDataset (seed or an explicitly public bundle)
 * into the declarative Map Atlas contract: two local GeoJSON datasets, a
 * dataset registry and a map.spec.json. Rendering/export is delegated to the
 * Map Atlas engine; no OceanHub business logic or private fields are copied.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const OPEN_LIFECYCLES = new Set(['watch', 'identified', 'tender', 'bidding', 'submitted']);
export const STAGE_RANK = { none: 0, watch: 1, emerging: 2, active: 3, core: 4 };
const DAY_MS = 24 * 60 * 60 * 1000;

export function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

/** Keep only rows that are safe for a public static report. */
export function filterPublicDataset(dataset) {
  const allCountries = Array.isArray(dataset.countries) ? dataset.countries : [];
  const allOpportunities = Array.isArray(dataset.opportunities) ? dataset.opportunities : [];
  const countries = allCountries.filter((country) => country.visibility === 'public');
  const opportunities = allOpportunities.filter((opportunity) => {
    if (opportunity.visibility !== 'public') return false;
    if (opportunity.reviewStatus && !['auto', 'reviewed'].includes(opportunity.reviewStatus)) return false;
    if (opportunity.isSample === false && opportunity.reviewStatus === 'pending_review') return false;
    return true;
  });
  return {
    dataset: { ...dataset, countries, opportunities },
    stats: {
      countriesInBundle: allCountries.length,
      opportunitiesInBundle: allOpportunities.length,
      countries: countries.length,
      opportunities: opportunities.length,
      excludedCountries: allCountries.length - countries.length,
      excludedOpportunities: allOpportunities.length - opportunities.length,
    },
  };
}

function normalizeIso2(value) {
  return typeof value === 'string' && value.length === 2 && value !== '-99' ? value.toUpperCase() : null;
}

function normalizeIsoNumeric(value) {
  if (value === undefined || value === null || value === '' || String(value) === '-99') return null;
  const digits = String(value).replace(/\D/g, '');
  return digits ? digits.padStart(3, '0') : null;
}

function indexNaturalEarth(geo) {
  const byIso2 = new Map();
  const byIso3 = new Map();
  const byNumeric = new Map();
  const byName = new Map();
  for (const feature of geo.features || []) {
    const props = feature.properties || {};
    const iso2 = normalizeIso2(props.ISO_A2_EH) || normalizeIso2(props.ISO_A2);
    const iso3 = [props.ISO_A3_EH, props.ISO_A3, props.ADM0_A3].find(
      (value) => typeof value === 'string' && value && value !== '-99'
    );
    const numeric = normalizeIsoNumeric(props.ISO_N3_EH) || normalizeIsoNumeric(props.ISO_N3);
    if (iso2) byIso2.set(iso2, feature);
    if (iso3) byIso3.set(iso3.toUpperCase(), feature);
    if (numeric) byNumeric.set(numeric, feature);
    for (const name of [props.ADMIN, props.NAME, props.NAME_EN]) {
      if (typeof name === 'string' && name) byName.set(name.trim().toLowerCase(), feature);
    }
  }
  return { byIso2, byIso3, byNumeric, byName };
}

function matchFeature(country, indexes) {
  const code = typeof country.countryCode === 'string' ? country.countryCode.toUpperCase() : null;
  const numeric = normalizeIsoNumeric(country.isoNumeric);
  const name = typeof country.nameEn === 'string' ? country.nameEn.trim().toLowerCase() : null;
  return (
    (code && indexes.byIso2.get(code)) ||
    (numeric && indexes.byNumeric.get(numeric)) ||
    (code && indexes.byIso3.get(code)) ||
    (name && indexes.byName.get(name)) ||
    null
  );
}

/** Derive country aggregates from the filtered opportunity rows. */
export function deriveCountryMetrics(country, opportunities, asOfIso) {
  const asOfMs = Date.parse(`${asOfIso}T00:00:00Z`);
  const rows = opportunities.filter((row) => row.countryCode === country.countryCode);
  let openOpportunityCount = 0;
  let closingSoonCount = 0;
  let valueKnownCount = 0;
  let knownValueUsd = 0;
  for (const row of rows) {
    if (OPEN_LIFECYCLES.has(row.lifecycle)) openOpportunityCount += 1;
    if (typeof row.valueUsdEst === 'number' && Number.isFinite(row.valueUsdEst)) {
      valueKnownCount += 1;
      knownValueUsd += row.valueUsdEst;
    }
    if (row.lifecycle === 'tender' || row.lifecycle === 'bidding') {
      const deadline = row.deadlineAt ? Date.parse(row.deadlineAt) : Number.NaN;
      if (Number.isFinite(deadline) && deadline > asOfMs && deadline <= asOfMs + 14 * DAY_MS) {
        closingSoonCount += 1;
      }
    }
  }
  return {
    countryCode: country.countryCode,
    isoNumeric: country.isoNumeric || '',
    nameZh: country.nameZh || country.countryCode,
    nameEn: country.nameEn || country.countryCode,
    region: country.region || '',
    subregion: country.subregion || '',
    marketStage: country.marketStage || 'none',
    marketStageRank: STAGE_RANK[country.marketStage] ?? 0,
    opportunityCount: rows.length,
    openOpportunityCount,
    closingSoonCount,
    valueKnownCount,
    knownValueUsd,
    valueUsdEstMillions: Number((knownValueUsd / 1_000_000).toFixed(4)),
    statsAsOf: `${asOfIso}T00:00:00Z`,
  };
}

function displayStatus(row, asOfIso) {
  if (row.lifecycle === 'tender' || row.lifecycle === 'bidding') {
    const deadline = row.deadlineAt ? Date.parse(row.deadlineAt) : Number.NaN;
    const asOfMs = Date.parse(`${asOfIso}T00:00:00Z`);
    if (Number.isFinite(deadline) && deadline > asOfMs && deadline <= asOfMs + 14 * DAY_MS) {
      return 'closing_soon';
    }
  }
  return row.lifecycle || 'identified';
}

/**
 * Build Map Atlas artifacts in memory and on disk under `workRoot`.
 * Requires Natural Earth 110m GeoJSON from the Map Atlas cached data.
 */
export function buildAtlasArtifacts(dataset, options) {
  const { asOf, naturalEarthPath, workRoot } = options;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new Error(`invalid as-of date: ${asOf}`);
  const publicData = filterPublicDataset(dataset);
  const { countries, opportunities } = publicData.dataset;
  if (!countries.length) throw new Error('no public countries in dataset');
  if (!opportunities.length) throw new Error('no public opportunities in dataset');

  const naturalEarth = JSON.parse(fs.readFileSync(naturalEarthPath, 'utf8'));
  const indexes = indexNaturalEarth(naturalEarth);
  const unmatchedCountries = [];
  const countryFeatures = [];
  for (const country of countries) {
    const geometry = matchFeature(country, indexes);
    if (!geometry) {
      unmatchedCountries.push(country.countryCode || country.nameEn || 'unknown');
      continue;
    }
    const metrics = deriveCountryMetrics(country, opportunities, asOf);
    countryFeatures.push({
      type: 'Feature',
      id: country.countryCode,
      geometry: geometry.geometry,
      properties: {
        ...metrics,
        summaryZh: country.summaryZh || '',
        isSample: opportunities.every((row) => row.isSample === true),
        visibility: 'public',
      },
    });
  }
  if (!countryFeatures.length) throw new Error('no OceanHub countries matched Natural Earth geometry');

  const rowsWithCoords = opportunities.filter(
    (row) =>
      typeof row.lat === 'number' &&
      typeof row.lon === 'number' &&
      Number.isFinite(row.lat) &&
      Number.isFinite(row.lon) &&
      Math.abs(row.lat) <= 90 &&
      Math.abs(row.lon) <= 180
  );
  const opportunityFeatures = rowsWithCoords.map((row, index) => ({
    type: 'Feature',
    id: row.publicRef || `opportunity-${index}`,
    geometry: { type: 'Point', coordinates: [row.lon, row.lat] },
    properties: {
      publicRef: row.publicRef,
      title: row.title || '',
      countryCode: row.countryCode,
      businessCategory: row.businessCategory || '',
      lifecycle: row.lifecycle || '',
      displayStatus: displayStatus(row, asOf),
      valueUsdEst: typeof row.valueUsdEst === 'number' ? row.valueUsdEst : null,
      locationConfidence: row.locationConfidence || '',
      isSample: row.isSample === true,
      visibility: 'public',
    },
  }));
  const numericValuePoints = opportunityFeatures.filter((feature) => typeof feature.properties.valueUsdEst === 'number').length;
  const allSample = opportunities.every((row) => row.isSample === true);
  const countryDataRelative = 'atlas-data/datasets/oceanhub-report/oceanhub-report-countries.geojson';
  const pointsDataRelative = 'atlas-data/datasets/oceanhub-report/oceanhub-report-opportunities.geojson';
  const countriesPath = path.join(workRoot, countryDataRelative);
  const pointsPath = path.join(workRoot, pointsDataRelative);
  writeJson(countriesPath, { type: 'FeatureCollection', features: countryFeatures });
  writeJson(pointsPath, { type: 'FeatureCollection', features: opportunityFeatures });

  const dataNature = allSample
    ? 'OceanHub public sample seed (isSample=true, visibility=public; non-real tenders)'
    : 'OceanHub public dataset export (visibility=public; auto/reviewed rows only)';
  const licenseName = allSample
    ? 'OceanHub project sample data (public seed, isSample=true) + Natural Earth Public Domain'
    : 'OceanHub reviewed public export + Natural Earth Public Domain';
  const attribution = allSample
    ? 'OceanHub public sample seed (isSample=true); Made with Natural Earth.'
    : 'OceanHub public export (visibility=public); Made with Natural Earth.';

  const registry = {
    registryVersion: '0.1',
    datasets: [
      {
        id: 'oceanhub-report-countries',
        title: 'OceanHub report — country opportunity metrics (generated)',
        description:
          'Generated at report time from the filtered public OceanHub dataset; joined to Natural Earth 1:110m country polygons. Regenerate via scripts/opportunity-atlas-report.mjs; do not treat as a canonical dataset.',
        format: 'geojson',
        path: countryDataRelative,
        crs: 'EPSG:4326',
        geometryTypes: ['Polygon', 'MultiPolygon'],
        featureIdField: 'countryCode',
        fields: {
          countryCode: { type: 'string' },
          nameZh: { type: 'string' },
          marketStage: { type: 'string' },
          marketStageRank: { type: 'number' },
          opportunityCount: { type: 'integer' },
          openOpportunityCount: { type: 'integer' },
          closingSoonCount: { type: 'integer' },
          valueUsdEstMillions: { type: 'number' },
        },
        source: {
          title: `${dataNature} + Natural Earth 1:110m Admin 0 Countries`,
          publisher: 'OceanHub project / Natural Earth',
          url: 'https://github.com/liuh886/OceanHub/blob/main/src/data/opportunity-map/seed.ts',
          accessedAt: asOf,
        },
        license: {
          name: licenseName,
          url: 'https://www.naturalearthdata.com/about/terms-of-use/',
          attribution,
          redistributable: allSample,
          notes: 'Generated report artifact; confirm OceanHub data license/visibility before external redistribution.',
        },
        version: `report-${asOf}`,
        checksum: { algorithm: 'sha256', value: sha256File(countriesPath) },
        sizeBytes: fs.statSync(countriesPath).size,
        caveats: [
          'Generated from filtered public OceanHub rows; counts are snapshot-derived and not live.',
          'Natural Earth 1:110m geometry is generalized and not an authoritative boundary.',
        ],
        tags: ['oceanhub', 'generated', 'report', 'countries'],
      },
      {
        id: 'oceanhub-report-opportunities',
        title: 'OceanHub report — opportunity points (generated)',
        description: 'Generated at report time from public OceanHub opportunities with valid coordinates; no coordinates are fabricated for country-confidence rows.',
        format: 'geojson',
        path: pointsDataRelative,
        crs: 'EPSG:4326',
        geometryTypes: ['Point'],
        featureIdField: 'publicRef',
        fields: {
          publicRef: { type: 'string' },
          title: { type: 'string' },
          countryCode: { type: 'string' },
          businessCategory: { type: 'string' },
          lifecycle: { type: 'string' },
          displayStatus: { type: 'string' },
          valueUsdEst: { type: 'number' },
          locationConfidence: { type: 'string' },
        },
        source: {
          title: dataNature,
          publisher: 'OceanHub project',
          url: 'https://github.com/liuh886/OceanHub/blob/main/src/data/opportunity-map/seed.ts',
          accessedAt: asOf,
        },
        license: {
          name: licenseName,
          url: 'https://www.naturalearthdata.com/about/terms-of-use/',
          attribution,
          redistributable: allSample,
          notes: 'Generated report artifact; no invented coordinates.',
        },
        version: `report-${asOf}`,
        checksum: { algorithm: 'sha256', value: sha256File(pointsPath) },
        sizeBytes: fs.statSync(pointsPath).size,
        caveats: ['Only records with finite lat/lon are included; country-confidence records stay in country aggregates.'],
        tags: ['oceanhub', 'generated', 'report', 'points'],
      },
    ],
  };
  const registryPath = path.join(workRoot, 'atlas-data/registry.json');
  writeJson(registryPath, registry);

  const spec = {
    specVersion: '0.1',
    id: 'oceanhub-atlas-report',
    title: '全球海洋业务机会分布',
    subtitle: `OceanHub ${allSample ? '公开样例数据' : '公开数据'} · ${countryFeatures.length} 国 · ${opportunityFeatures.length}/${opportunities.length} 个坐标点${allSample ? '（非真实招标）' : ''}`,
    description:
      'Generated from OceanHub current filtered public data by scripts/opportunity-atlas-report.mjs and rendered by Map Atlas. Countries are filled by open opportunities; bubbles are sized by estimated valueUsdEst.',
    tags: ['oceanhub', 'weekly-report', allSample ? 'sample' : 'public'],
    theme: 'ocean-dark',
    view: { center: [15, 18], zoom: 1.35, minZoom: 1, maxZoom: 7, projection: 'mercator' },
    basemap: { mode: 'none', showAttribution: true },
    layers: [
      {
        id: 'country-open-opportunities',
        recipe: 'choropleth',
        title: '国家在跟机会数',
        data: { dataset: 'oceanhub-report-countries' },
        params: {
          valueField: 'openOpportunityCount',
          labelField: 'nameZh',
          scale: {
            type: 'threshold',
            thresholds: [0, 1],
            colors: ['#1d3348', '#1f6f92', '#38bdf8'],
            noDataColor: '#26384a',
            opacity: 0.88,
          },
          strokeColor: '#0b1a2a',
          strokeWidth: 0.6,
        },
        tooltip: ['nameZh', 'marketStage', 'opportunityCount', 'openOpportunityCount', 'closingSoonCount', 'valueUsdEstMillions'],
        visible: true,
        legend: { title: '在跟机会数（国家）' },
      },
      {
        id: 'opportunity-points',
        recipe: 'bubble-cluster',
        title: '机会点气泡',
        data: { dataset: 'oceanhub-report-opportunities' },
        params: {
          valueField: 'valueUsdEst',
          labelField: 'title',
          color: '#f59e0b',
          opacity: 0.86,
          radiusScale: { min: 5, max: 24, mode: 'sqrt' },
          cluster: { enabled: true, radius: 48, maxZoom: 4 },
        },
        tooltip: ['title', 'countryCode', 'businessCategory', 'lifecycle', 'valueUsdEst'],
        visible: true,
        legend: { title: '机会点气泡（估算金额 USD）' },
      },
    ],
    legend: { position: 'bottom-left', title: '图例', showNoData: true },
    annotations: {
      source: `OceanHub ${allSample ? '公开样例数据（isSample=true，非真实招标）' : '公开数据（visibility=public）'} — 由 scripts/opportunity-atlas-report.mjs 生成；国家边界：Natural Earth 1:110m Admin 0 Countries（Public Domain）。`,
      asOf: `${asOf}（报告基准日；closingSoon 按该日零点 UTC 前 14 天窗口计算）`,
      notes: [
        `源数据：${publicData.stats.countriesInBundle} 国 / ${publicData.stats.opportunitiesInBundle} 条机会；公开过滤后保留 ${countries.length} 国 / ${opportunities.length} 条（排除非公开或未审核 ${publicData.stats.excludedCountries + publicData.stats.excludedOpportunities} 条）。`,
        `坐标点 ${opportunityFeatures.length}/${opportunities.length} 条；其中 ${numericValuePoints} 条含估算金额并用于气泡大小；未编造任何坐标。`,
        unmatchedCountries.length
          ? `未匹配 Natural Earth 几何的国家：${unmatchedCountries.join('、')}（未绘制）。`
          : '所有公开国家均匹配到 Natural Earth 几何。',
        '本图由 OceanHub 现有报表数据摘要生成，仅供汇报使用；不是实时数据库视图，也不构成投标或市场判断。',
      ],
      disclaimer: allSample ? '公开样例数据 · 非真实招标' : '公开数据 · 仅公开已审核记录',
    },
    outputs: {
      web: { enabled: true, title: 'OceanHub 全球机会周报图（Map Atlas）' },
      png: { enabled: true, width: 1920, height: 1080, filename: 'opportunity-atlas-report.png' },
    },
    qa: {
      screenshotViewports: [
        { width: 1440, height: 900 },
        { width: 390, height: 844 },
      ],
      requireNoExternalRequests: true,
      requireDataFields: true,
    },
  };
  const specPath = path.join(workRoot, 'map.spec.json');
  writeJson(specPath, spec);

  return {
    spec,
    specPath,
    registryPath,
    registry,
    stats: {
      ...publicData.stats,
      matchedCountries: countryFeatures.length,
      unmatchedCountries,
      coordinatePoints: opportunityFeatures.length,
      numericValuePoints,
      allSample,
      asOf,
    },
  };
}
