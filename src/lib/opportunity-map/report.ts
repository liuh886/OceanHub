import type { AtlasMapComponent } from './atlas-map-component.js';
import { CATEGORY_LABELS_ZH, LIFECYCLE_LABELS_ZH, LOCATION_CONFIDENCE_LABELS_ZH } from './constants';
import { PIPELINE_LABELS, RECORD_LABELS, UNKNOWN_REGION, WINDOW_LABELS, withinDeadline } from './filters';
import { countRecordTypeGroups, rankLabels, summarizeStages } from './report-metrics';
import type { CountryAggregate, CountryProfile, FilterState, MapIndexRecord, MapStats } from './types';

const node = (id: string) => document.getElementById('om-report-' + id)!;

function rank(target: string, rows: MapIndexRecord[], key: (row: MapIndexRecord) => string) {
  const ordered = rankLabels(rows.map(key));
  const max = Math.max(...ordered.map(([, count]) => count));
  node(target).replaceChildren(...ordered.map(([label, count]) => {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = label;
    const value = document.createElement('b');
    value.textContent = String(count);
    const bar = document.createElement('i');
    bar.style.setProperty('--share', count / max * 100 + '%');
    li.append(name, value, bar);
    return li;
  }));
}

interface ReportInput {
  map: AtlasMapComponent;
  records: MapIndexRecord[];
  stats: MapStats;
  countries: Map<string, CountryProfile>;
  aggregates: Map<string, CountryAggregate>;
  filters: FilterState;
  mode: string;
  now: Date;
}

export function showReport({ map, records, stats, countries, aggregates, filters, mode, now }: ReportInput) {
  const country = (code: string) => countries.get(code)?.nameZh || code;
  const region = (row: MapIndexRecord) => countries.get(row.countryCode)?.region?.trim() || UNKNOWN_REGION;
  const scope = [
    filters.countries.length ? filters.countries.map(country).join('、') : '',
    PIPELINE_LABELS[filters.pipeline ?? 'all'],
    filters.recordType && RECORD_LABELS[filters.recordType],
    filters.deadline && WINDOW_LABELS[filters.deadline],
    ...filters.categories.map(key => CATEGORY_LABELS_ZH[key]),
    ...filters.lifecycles.map(key => LIFECYCLE_LABELS_ZH[key]),
    ...filters.sizes, ...filters.confidence.map(key => LOCATION_CONFIDENCE_LABELS_ZH[key]),
    filters.query && '已应用关键词筛选'
  ];
  const stages = summarizeStages(records);
  const historical = stages.awarded + stages.closed + stages.cancelled;
  const historyOnly = filters.pipeline === 'history' || (historical > 0 && historical === records.length);
  const notes: string[] = [];
  if (records.length === 0) notes.push('当前筛选暂无机会');
  if (historical && !historyOnly) notes.push('总数含历史项目 ' + historical + ' 项');
  if (stages.bidding) {
    const open = records.filter(row => row.lifecycle === 'tender' || row.lifecycle === 'bidding');
    if (open.every(row => withinDeadline(row, 'unknown', now))) notes.push('招投标截止日期待确认');
    else {
      notes.push('14 天内截止 ' + stats.closingSoonCount,
        '30 天内截止 ' + open.filter(row => withinDeadline(row, '30', now)).length,
        '已到期待核实 ' + open.filter(row => withinDeadline(row, 'overdue', now)).length);
      const unknown = open.filter(row => withinDeadline(row, 'unknown', now)).length;
      if (unknown) notes.push('截止待确认 ' + unknown);
    }
  }
  const info = {
    title: (filters.region || '全球') + '海洋业务机会',
    scope: scope.filter(Boolean).join('  ·  '),
    mode,
    time: new Intl.DateTimeFormat('zh-CN', {
      year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', timeZoneName:'short'
    }).format(now),
    count: stats.opportunityCount, countries: stats.countryCount,
    'fields-count': new Set(records.map(row => row.businessCategory)).size,
    'early-label': historyOnly ? '已授标' : '前期接洽',
    'bidding-label': historyOnly ? '已关闭' : '招投标中',
    'submitted-label': historyOnly ? '已取消' : '已提交',
    early: historyOnly ? stages.awarded : stages.early,
    bidding: historyOnly ? stages.closed : stages.bidding,
    submitted: historyOnly ? stages.cancelled : stages.submitted,
    deadlines: notes.join(' · '),
    geography: filters.region ? '国家 / 地区' : '区域分布'
  };
  for (const [key, value] of Object.entries(info)) node(key).textContent = String(value);
  const recordTypeCounts = countRecordTypeGroups(records);
  for (const [key, count] of Object.entries(recordTypeCounts)) {
    node('rt-' + key).textContent = String(count);
  }
  rank('regions', records, filters.region ? row => country(row.countryCode) : region);
  rank('fields', records, row => CATEGORY_LABELS_ZH[row.businessCategory]);

  const report = document.getElementById('om-report')!;
  const shell = document.getElementById('opportunity-map')!;
  const container = map.getContainer();
  const center = map.getCenter();
  const zoom = map.getZoom();
  const copies = map.getRenderWorldCopies();
  const pins = document.createElement('div');
  pins.id = 'om-report-pins';
  const markers = [...aggregates.values()].filter(a => a.opportunityCount && countries.has(a.countryCode))
    .sort((a, b) => b.closingSoonCount - a.closingSoonCount || b.opportunityCount - a.opportunityCount);
  const positions = markers.map(({countryCode}) => {
    const c = countries.get(countryCode)!;
    return [c.centroidLon, c.centroidLat] as [number, number];
  });

  function layout() {
    const rank = node('rank');
    const top = report.querySelector('dl')!.getBoundingClientRect().bottom;
    const width = rank.offsetLeft || shell.clientWidth;
    const bottom = rank.offsetTop > top + 1 ? rank.offsetTop : report.querySelector('footer')!.offsetTop;
    const height = Math.max(1, bottom - top);
    Object.assign(container.style, { top: top + 'px', left: '0', width: width + 'px', height: height + 'px' });
    map.resize();
    if (positions.length) {
      const xs = positions.map(p => p[0]), ys = positions.map(p => p[1]);
      const bounds: [number, number, number, number] = [Math.min(...xs) - 2, Math.min(...ys) - 2, Math.max(...xs) + 2, Math.max(...ys) + 2];
      map.fitBounds(bounds, { animate: false, maxZoom: 4, padding: Math.min(55, height / 6, width / 8) });
    }
    pins.replaceChildren();
    const occupied: DOMRect[] = [];
    const labels = markers.map(marker => {
      const pin = document.createElement('span');
      pin.className = 'om-pin';
      if (marker.closingSoonCount) pin.dataset.soon = '';
      if (marker.opportunityCount >= 2) pin.dataset.multiple = '';
      const name = document.createElement('span');
      name.textContent = country(marker.countryCode);
      const count = document.createElement('b');
      count.textContent = String(marker.opportunityCount);
      pin.append(name, count);
      pins.appendChild(pin);
      return pin;
    });
    // Measure in a single layout pass. Prefer the country centre, then
    // short callouts, leaving dots only where a label would obscure another.
    const boxes = labels.map(pin => pin.getBoundingClientRect());
    const points = positions.map(position => map.project(position));
    labels.forEach((pin, i) => {
      const point = points[i];
      const {width: w, height: h} = boxes[i];
      const x = w / 2 + 10, y = h + 5;
      const offsets = [[0,0],[0,-y],[0,y],[x,0],[-x,0],[x,-y],[-x,-y],[x,y],[-x,y],[0,-2*y],[0,2*y]];
      for (const [dx, dy] of offsets) {
        const box = new DOMRect(point.x + dx - w/2, point.y + dy - h/2, w, h);
        if (box.left < 3 || box.right > width - 3 || box.top < 3 || box.bottom > height - 3) continue;
        if (box.right > width - 252 && box.bottom > height - 35) continue;
        if (occupied.some(p => p.left < box.right + 4 && p.right + 4 > box.left && p.top < box.bottom + 3 && p.bottom + 3 > box.top)) continue;
        if (points.some((p, j) => j !== i && Math.abs(p.x - point.x - dx) < w/2 + 2 && Math.abs(p.y - point.y - dy) < h/2 + 2)) continue;
        occupied.push(box);
        pin.style.left = point.x + dx + 'px';
        pin.style.top = point.y + dy + 'px';
        if (dx || dy) {
          const leader = document.createElement('i');
          leader.className = 'om-pin-line';
          Object.assign(leader.style, {
            left:point.x+'px', top:point.y+'px', width: Math.hypot(dx,dy)+'px',
            transform: 'rotate('+Math.atan2(dy,dx)+'rad)'
          });
          pins.prepend(leader);
          const dot = pin.cloneNode(false) as HTMLElement;
          dot.dataset.dot = '';
          dot.style.left = point.x+'px';
          dot.style.top = point.y+'px';
          pins.appendChild(dot);
        }
        return;
      }
      pin.dataset.dot = '';
      pin.textContent = '';
      pin.style.left = point.x+'px';
      pin.style.top = point.y+'px';
    });
  }

  shell.dataset.report = 'true';
  report.hidden = false;
  map.stop();
  map.keyboard.disable();
  map.setRenderWorldCopies(false);
  container.appendChild(pins);
  layout();
  const observer = new ResizeObserver(layout);
  observer.observe(report);
  node('close').focus({preventScroll:true});

  return () => {
    observer.disconnect();
    report.hidden = true;
    delete shell.dataset.report;
    pins.remove();
    for (const key of Object.keys(info)) node(key).textContent = '';
    for (const key of Object.keys(recordTypeCounts)) node('rt-' + key).textContent = '0';
    node('regions').replaceChildren();
    node('fields').replaceChildren();
    for (const key of ['top','left','width','height']) container.style.removeProperty(key);
    map.setRenderWorldCopies(copies);
    map.keyboard.enable();
    map.resize().jumpTo({center, zoom});
    node('open').focus({preventScroll:true});
  };
}
