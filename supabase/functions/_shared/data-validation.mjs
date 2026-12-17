import { stableUuid, computeDedupeKey, computeTitleNorm } from './opportunity-validator.mjs';

const SNAKE = key => key.replace(/[A-Z]/g, c => '_' + c.toLowerCase());
const pick = (value, keys) => Object.fromEntries(keys.map(key => [SNAKE(key), value[key] ?? null]));
export function toImportRows(bundle) {
  const countries = (bundle.countries || []).map(x => ({...pick(x, ['countryCode','isoNumeric','nameZh','nameEn','region','subregion','marketStage','summaryZh','summaryEn','centroidLat','centroidLon']),map_enabled:x.mapEnabled !== false}));
  const sources = (bundle.sources || []).map(x => ({...pick(x,['sourceType','name','url','publisher','licenseNote','reliability','lastSuccessAt']),source_id:stableUuid('source',x.sourceId)}));
  const organizations = (bundle.organizations || []).map(x => ({...pick(x,['name','orgType','hqCountryCode','website','summary']),name_norm:computeTitleNorm(x.name),org_id:stableUuid('organization',x.orgId)}));
  const resolvedSource = x => x.sourceId ? stableUuid('source',x.sourceId) : (() => {
    const found=(bundle.sources || []).find(s => s.name === x.sourceName);
    return found ? stableUuid('source',found.sourceId) : null;
  })();
  const opportunities = (bundle.opportunities || []).map(x => {
    const source_id=resolvedSource(x);
    const client_org_id=x.clientOrgId ? stableUuid('organization',x.clientOrgId) : null;
    return {...pick(x,['publicRef','recordType','title','summary','countryCode','offshoreArea','lat','lon','locationConfidence','locationNote','businessCategory','serviceTypes','sizeTier','sizeSource','valueAmount','valueCurrency','valueUsdEst','fxRateDate','lifecycle','publishedAt','deadlineAt','deadlineTimezone','sourceRef','sourceUrl','parseConfidence','fieldConfidence','ownerTeam']),
      opportunity_id:stableUuid('opportunity',x.opportunityId),source_id,client_org_id,
      clear_fields:(x.clearFields || []).map(SNAKE),
      service_types:x.serviceTypes || [],size_source:x.sizeSource || 'unknown',
      title_norm:computeTitleNorm(x.title),
      dedupe_key:computeDedupeKey({...x,sourceId:source_id,clientOrgId:client_org_id},computeTitleNorm(x.title))};
  });
  const links=(bundle.opportunities || []).flatMap(x => (x.organizations || []).map(l => ({...pick(l,['role','note','confidence']),public_ref:x.publicRef,org_id:stableUuid('organization',l.orgId)})));
  const presence=(bundle.presence || []).map(x => ({...pick(x,['countryCode','role','strength','note','confidence','validFrom','validTo']),presence_id:stableUuid('presence',x.presenceId),org_id:stableUuid('organization',x.orgId),source_id:x.sourceId?stableUuid('source',x.sourceId):null}));
  const opportunityIdByLogical = new Map((bundle.opportunities || []).map(x=>[x.opportunityId,stableUuid('opportunity',x.opportunityId)]));
  const intel=(bundle.intel || []).map(x => ({...pick(x,['countryCode','intelType','title','bodyMd','sourceUrl','confidence','validFrom','validTo']),intel_id:stableUuid('intel',x.intelId),org_id:x.orgId?stableUuid('organization',x.orgId):null,opportunity_id:x.opportunityId?opportunityIdByLogical.get(x.opportunityId):null,source_id:x.sourceId?stableUuid('source',x.sourceId):null}));
  return {countries,sources,organizations,opportunities,links,presence,intel};
}

export function cleanLayer(input) {
  if (!input || typeof input !== 'object') throw new Error('Layer is required.');
  const id=String(input.layerId || '');
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(id)) throw new Error('Layer ID must use lowercase letters, numbers, underscore or hyphen.');
  const titleZh=String(input.titleZh || '').trim();
  if (!titleZh || titleZh.length>200) throw new Error('Layer title is required (maximum 200 characters).');
  const geometryType=input.geometryType || 'mixed';
  if (!['point','line','polygon','mixed'].includes(geometryType)) throw new Error('Unsupported geometry type.');
  const style={};
  if (input.style?.color !== undefined) {
    if (!/^#[0-9a-f]{6}$/i.test(input.style.color)) throw new Error('Layer color must be a six-digit hex color.');
    style.color=input.style.color;
  }
  for (const [key,min,max] of [['opacity',0,1],['width',0.5,20],['radius',1,30]]) {
    if(input.style?.[key] !== undefined){
      if(!Number.isFinite(input.style[key]) || input.style[key]<min || input.style[key]>max) throw new Error(`Invalid layer ${key}.`);
      style[key]=input.style[key];
    }
  }
  const minZoom=input.minZoom ?? 0,maxZoom=input.maxZoom ?? 22;
  if(!Number.isFinite(minZoom)||!Number.isFinite(maxZoom)||minZoom<0||maxZoom>22||minZoom>maxZoom) throw new Error('Invalid layer zoom range.');
  return {layer_id:id,title_zh:titleZh,title_en:String(input.titleEn || '').trim().slice(0,200),geometry_type:geometryType,style,default_visible:input.defaultVisible === true,min_zoom:minZoom,max_zoom:maxZoom,visibility:'internal',review_status:'pending_review',updated_at:new Date().toISOString()};
}

const types={Point:'point',MultiPoint:'point',LineString:'line',MultiLineString:'line',Polygon:'polygon',MultiPolygon:'polygon'};
export function cleanFeatures(layerId,features,geometryType='mixed') {
  if(!Array.isArray(features)||!features.length||features.length>1000) throw new Error('Supply 1 to 1000 GeoJSON features.');
  let positions=0;
  function position(p){
    if(!Array.isArray(p)||p.length<2||p.length>3||!p.every(Number.isFinite)||Math.abs(p[0])>180||Math.abs(p[1])>90) throw new Error('Invalid WGS84 coordinate.');
    if(++positions>50000) throw new Error('Feature coordinate budget exceeded.');
  }
  function line(l,min){if(!Array.isArray(l)||l.length<min) throw new Error('Invalid GeoJSON line or ring.');l.forEach(position);}
  function ring(r){line(r,4);if(r[0][0]!==r.at(-1)[0]||r[0][1]!==r.at(-1)[1]) throw new Error('Polygon rings must be closed.');}
  function polygon(p){if(!Array.isArray(p)||!p.length)throw new Error('Invalid polygon.');p.forEach(ring);}
  const ids=new Set();
  return features.map(f=>{
    const g=f?.geometry;
    if(f?.type!=='Feature'||!g||!types[g.type]||(geometryType!=='mixed'&&types[g.type]!==geometryType)) throw new Error('Feature geometry does not match layer type.');
    const c=g.coordinates;
    if(g.type==='Point')position(c);
    else if(g.type==='MultiPoint')line(c,1);
    else if(g.type==='LineString')line(c,2);
    else if(g.type==='MultiLineString'){if(!Array.isArray(c)||!c.length)throw new Error('Invalid multiline.');c.forEach(x=>line(x,2));}
    else if(g.type==='Polygon')polygon(c);
    else {if(!Array.isArray(c)||!c.length)throw new Error('Invalid multipolygon.');c.forEach(polygon);}
    const properties=f.properties ?? {};
    if(typeof properties!=='object'||Array.isArray(properties)||JSON.stringify(properties).length>10000) throw new Error('Invalid feature properties.');
    const feature_id=stableUuid('feature',`${layerId}:${f.id ?? JSON.stringify(g)}`);
    if(ids.has(feature_id))throw new Error('Duplicate feature ID.');ids.add(feature_id);
    return {feature_id,layer_id:layerId,geometry:g,properties,visibility:'internal',review_status:'pending_review',is_sample:false,source_id:null,updated_at:new Date().toISOString()};
  });
}
