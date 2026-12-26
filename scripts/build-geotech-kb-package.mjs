#!/usr/bin/env node
/**
 * Build a sanitized, zero-CDN, internal-member-only Geotech KB package from the
 * local Obsidian vault directory (`224_Geotech`) into `.private/geotech-kb-publish/`.
 *
 * Security invariants (fail-closed):
 *   1. Reads `224_Geotech` strictly read-only; never modifies vault files.
 *   2. Writes exclusively to `.private/` (gitignored). Nothing enters `src/`,
 *      `public/`, `dist/`, or GitHub.
 *   3. Drops CH13 (`内部资产与能力`), internal tables (`t23`, `t27`), `V3.0.xlsx`,
 *      internal audit (`cover.review`), private campaigns/sections matched by
 *      local gitignored `.private/geotech-kb-rules.json`, internal-asset
 *      original-cost rows in HTML & 3D sandbox, and `PUB_14_工作包单价对照.svg`.
 *   4. Rewrites all 13 `_资料/专业出版物/*.pdf` references to their public
 *      `https://` URLs from `书目.json` (no PDF redistribution).
 *   5. Vendors the 3 external CDN scripts for the 3D sandbox locally into
 *      `vendor/` and strips Google Fonts links.
 *   6. Fails with exit code 1 if ANY forbidden sensitive marker, local PDF/V3
 *      reference, external CDN URL, or dangling internal anchor remains.
 *
 * Usage:
 *   node scripts/build-geotech-kb-package.mjs [--source <dir>] [--out <dir>] [--vendor <dir>] [--rules <file>]
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_SOURCE = process.env.GEOTECH_KB_SOURCE || 'D:/Documents/zhihaol/200_Area/224_Geotech';
const DEFAULT_OUT = path.join(REPO_ROOT, '.private', 'geotech-kb-publish');
const DEFAULT_VENDOR = path.join(REPO_ROOT, '.private', 'geotech-kb-vendor');
const DEFAULT_RULES = path.join(REPO_ROOT, '.private', 'geotech-kb-rules.json');

const VENDOR_FILES = [
  { file: 'tailwind-3.4.17.js', cdn: 'https://cdn.tailwindcss.com/3.4.17' },
  { file: 'three.min.js', cdn: 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js' },
  { file: 'GLTFLoader.js', cdn: 'https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/loaders/GLTFLoader.js' }
];

const DROPPED_CHAPTER_INDEX = 12; // CH13_内部资产与能力
const DROPPED_TABLES = new Set([23, 27]);
const DROPPED_IMAGES = new Set([
  '_资料/插图/PUB_14_工作包单价对照.svg',
  '_资料/插图/PUB_13_资源缺口矩阵.svg'
]);

const BASE_FORBIDDEN_PATTERNS = [
  ['chatgpt.com', /chatgpt\.com/i],
  ['内部资产', /内部资产/],
  ['自有资产/自有船/自有设备', /自有资产|自有船|自有装备|自有母船|自有物探|自有设备|自有资源/],
  ['资产原值/内部原值', /资产原值|内部原值/],
  ['Windows盘符路径', /[A-Za-z]:[/\\]{1,2}(?:Users|Documents|2025)/],
  ['本地PDF引用', /_资料\/专业出版物\//],
  ['本地V3附录引用', /_资料\/V3\//],
  ['外部CDN-Tailwind', /cdn\.tailwindcss\.com/i],
  ['外部CDN-cdnjs', /cdnjs\.cloudflare\.com/i],
  ['外部CDN-jsdelivr', /cdn\.jsdelivr\.net/i],
  ['外部GoogleFonts', /fonts\.googleapis\.com/i]
];

let DROPPED_PAGES = new Set();
let DROPPED_CAMPAIGNS = new Set();
let FORBIDDEN_PATTERNS = [...BASE_FORBIDDEN_PATTERNS];
let SENSITIVE_ROW_RX = /chatgpt\.com|内部资产|自有资产|自有船|自有装备|自有母船|自有物探|自有设备|自有资源|资产原值|内部原值/i;
let PRIVATE_REPLACEMENTS = [];

function loadPrivateRules(rulesPath) {
  if (!fs.existsSync(rulesPath)) {
    throw new Error(`Missing private sanitization rules file: ${rulesPath}`);
  }
  const raw = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
  DROPPED_PAGES = new Set(Array.isArray(raw.dropped_pages) ? raw.dropped_pages : []);
  DROPPED_CAMPAIGNS = new Set(Array.isArray(raw.dropped_campaigns) ? raw.dropped_campaigns : []);
  const extraForbidden = (raw.forbidden_patterns || []).map((p) => [p.name, new RegExp(p.source, p.flags || '')]);
  FORBIDDEN_PATTERNS = [...extraForbidden, ...BASE_FORBIDDEN_PATTERNS];
  if (raw.sensitive_row_pattern?.source) {
    SENSITIVE_ROW_RX = new RegExp(raw.sensitive_row_pattern.source, raw.sensitive_row_pattern.flags || 'i');
  }
  PRIVATE_REPLACEMENTS = (raw.replacements || []).map((r) => [new RegExp(r.source, r.flags || 'g'), String(r.replacement ?? '')]);
}

function parseArgs(argv) {
  const args = { source: DEFAULT_SOURCE, out: DEFAULT_OUT, vendor: DEFAULT_VENDOR, rules: DEFAULT_RULES };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--source' && argv[i + 1]) args.source = path.resolve(argv[++i]);
    else if (argv[i] === '--out' && argv[i + 1]) args.out = path.resolve(argv[++i]);
    else if (argv[i] === '--vendor' && argv[i + 1]) args.vendor = path.resolve(argv[++i]);
    else if (argv[i] === '--rules' && argv[i + 1]) args.rules = path.resolve(argv[++i]);
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  return args;
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function extractBookPayload(html) {
  const marker = 'const {cover,ch,p,s,files,date}=';
  const start = html.indexOf(marker);
  if (start === -1) throw new Error('Could not find embedded book payload marker in HTML.');
  const jsonStart = start + marker.length;
  // Walk braces respecting JSON strings and escapes to find the exact JSON object end.
  let depth = 0;
  let inString = false;
  let escaped = false;
  let jsonEnd = -1;
  for (let i = jsonStart; i < html.length; i += 1) {
    const ch = html[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        jsonEnd = i + 1;
        break;
      }
    }
  }
  if (jsonEnd === -1) throw new Error('Could not locate end of embedded book JSON object.');
  const data = JSON.parse(html.slice(jsonStart, jsonEnd));
  const before = html.slice(0, jsonStart);
  const after = html.slice(jsonEnd);
  return { data, before, after };
}

function isSensitiveRow(row) {
  const joined = JSON.stringify(row);
  return SENSITIVE_ROW_RX.test(joined);
}

function scrubText(input) {
  if (typeof input !== 'string') return input;
  let out = input;
  const replacements = [
    ...PRIVATE_REPLACEMENTS,
    [/内部资产台账原值参照（表\d+\/\d+）/g, '公开市场参考口径'],
    [/内部资产台账原值/g, '公开参考口径'],
    [/内部资产实盘原值/g, '脱敏版未收录'],
    [/内部资产原值/g, '已脱敏'],
    [/内部资产表/g, '脱敏版已移除台账'],
    [/内部资产台账/g, '脱敏版已移除台账'],
    [/内部资产/g, '装备资源'],
    [/内部台账/g, '台账'],
    [/自有资产/g, '在册资源'],
    [/自有船/g, '现有船'],
    [/自有装备/g, '现有装备'],
    [/自有母船/g, '项目供船'],
    [/自有物探设备包/g, '常规物探设备包'],
    [/自有设备/g, '现有设备'],
    [/自有资源/g, '现有资源'],
    [/资产原值/g, '参考价口径（已脱敏）'],
    [/内部原值/g, '参考价口径（已脱敏）'],
    [/\b224_Geotech\b/gi, 'OceanHub 海洋勘察知识库'],
    [/https?:\/\/chatgpt\.com[^\s"'<>)]*/gi, '#']
  ];
  for (const [rx, rep] of replacements) out = out.replace(rx, rep);
  return out;
}

function scrubDeep(value) {
  if (typeof value === 'string') return scrubText(value);
  if (Array.isArray(value)) return value.map(scrubDeep);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = scrubDeep(v);
    return out;
  }
  return value;
}

function rewritePdfLinks(htmlStr, libraryMap) {
  // Replace _资料/专业出版物/<file>.pdf (raw or URL-encoded) with its public URL.
  const byLocalPath = new Map();
  for (const [publicUrl, entry] of Object.entries(libraryMap)) {
    if (entry?.path) {
      byLocalPath.set(entry.path.replace(/\\/g, '/'), publicUrl);
    }
  }
  let count = 0;
  const out = htmlStr.replace(/(_资料\/专业出版物\/[^"'#\s<>)]+\.pdf|_(?:%E8%B5%84%E6%96%99|资料)\/(?:%E4%B8%93%E4%B8%9A%E5%87%BA%E7%89%88%E7%89%A9|专业出版物)\/[^"'#\s<>)]+\.pdf)/gi, (match) => {
    const decoded = decodeURIComponent(match).replace(/\\/g, '/');
    const url = byLocalPath.get(decoded);
    if (!url) throw new Error(`No public URL found in 书目.json for local PDF ref: ${decoded}`);
    count += 1;
    return url;
  });
  return { out, count };
}

function removeTableRowsMatching(htmlStr, pattern) {
  return htmlStr.replace(/<tr>[\s\S]*?<\/tr>/g, (row) => (pattern.test(row) ? '' : row));
}

function sanitizeImageTagsForDropped(htmlStr, droppedSet) {
  return htmlStr.replace(/<figure[\s\S]*?<\/figure>|<img\b[^>]*>/gi, (block) => {
    const match = block.match(/src="([^"]+)"/i);
    if (!match) return block;
    const decoded = decodeURIComponent(match[1]).replace(/\\/g, '/');
    if (droppedSet.has(decoded)) {
      return '<p class="redacted-note"><em>[此图涉及内部成本/供应商对比数据，脱敏授权版已省略。]</em></p>';
    }
    return block;
  });
}

function sanitizeSandboxHtml(sourceHtml, vendorDir, report) {
  let html = sourceHtml;

  // 1. Replace external CDN scripts with local vendored files and remove Google Fonts.
  for (const item of VENDOR_FILES) {
    const vendorPath = path.join(vendorDir, item.file);
    if (!fs.existsSync(vendorPath) || fs.statSync(vendorPath).size < 1024) {
      throw new Error(`Missing or truncated vendor file: ${vendorPath}`);
    }
    const rx = new RegExp(item.cdn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
    const hits = html.match(rx)?.length || 0;
    if (hits === 0) throw new Error(`Expected CDN URL not found in 3D sandbox: ${item.cdn}`);
    html = html.replace(rx, `./vendor/${item.file}`);
    report.sandbox.vendoredScripts.push({ file: `vendor/${item.file}`, replaces: item.cdn, bytes: fs.statSync(vendorPath).size });
  }
  html = html.replace(/<link[^>]+fonts\.googleapis\.com[^>]*>\s*/gi, '');
  html = html.replace(/<link[^>]+fonts\.gstatic\.com[^>]*>\s*/gi, '');
  html = html.replace(/@import\s+url\(['"]?https:\/\/fonts\.googleapis\.com[^)]+\)\s*;?/gi, '');

  // 2. Replace specific internal-asset original-cost entries cleanly (zero JS breakage).
  const priceScrubs = [
    {
      label: 'em2040-internal-cost',
      rx: /(id:\s*"em2040"[\s\S]*?origPrice:\s*)"[^"]*"([\s\S]*?usdMin:\s*)[\d.]+([\s\S]*?usdMax:\s*)[\d.]+([\s\S]*?evidence:\s*)"[^"]*"([\s\S]*?source:\s*)"[^"]*"([\s\S]*?boundary:\s*)"[^"]*"([\s\S]*?"证据级别":\s*)"[^"]*"/,
      rep: '$1"待询（脱敏版已移除内部原值）"$20$30$4"D"$5"公开技术规格（脱敏版已移除内部原值）"$6"不含高精度 INS 惯导与船底导流罩船厂施工费；价格按当期公开询价核定。"$7"公开参数参考（不含内部原值）"'
    },
    {
      label: 'geoswath4-internal-cost',
      rx: /(id:\s*"geoswath4"[\s\S]*?origPrice:\s*)"[^"]*"([\s\S]*?usdMin:\s*)[\d.]+([\s\S]*?usdMax:\s*)[\d.]+([\s\S]*?evidence:\s*)"[^"]*"([\s\S]*?source:\s*)"[^"]*"([\s\S]*?boundary:\s*)"[^"]*"([\s\S]*?"证据级别":\s*)"[^"]*"/,
      rep: '$1"待询（脱敏版已移除内部原值）"$20$30$4"D"$5"公开技术规格（脱敏版已移除内部原值）"$6"极浅水区（<10m）超宽幅扫测效率显著高于传统波束形成多波束；价格按当期公开询价核定。"$7"公开参数参考（不含内部原值）"'
    },
    {
      label: 'geo_em2040c-internal-cost',
      rx: /(id:\s*"geo_em2040c"[\s\S]*?origPrice:\s*)"[^"]*"([\s\S]*?usdMin:\s*)[\d.]+(\s*,\s*usdMax:\s*)[\d.]+([\s\S]*?evidence:\s*)"[^"]*"([\s\S]*?specs:\s*\[[^\]]*?)"内部资产台账原值参照（[^"]*）"([\s\S]*?scopeNote:\s*)"[^"]*"/,
      rep: '$1"待询（脱敏版已移除内部原值）"$20$30$4"D"$5"公开技术规格参考（价格待询）"$6"脱敏版已移除内部原值；正式预算请以当期厂家书面报价为准。"'
    },
    {
      label: 'geo_geoswath4-internal-cost',
      rx: /(id:\s*"geo_geoswath4"[\s\S]*?origPrice:\s*)"[^"]*"([\s\S]*?usdMin:\s*)[\d.]+(\s*,\s*usdMax:\s*)[\d.]+([\s\S]*?evidence:\s*)"[^"]*"([\s\S]*?)"源自知识库表\s*[\d.]+\s*内部资产原值"([\s\S]*?scopeNote:\s*)"[^"]*"/,
      rep: '$1"待询（脱敏版已移除内部原值）"$20$30$4"D"$5"公开技术规格参考（价格待询）"$6"极浅水测深与侧扫一体；脱敏版已移除内部原值。"'
    }
  ];
  for (const rule of priceScrubs) {
    if (!rule.rx.test(html)) throw new Error(`3D sandbox scrub rule did not match: ${rule.label}`);
    html = html.replace(rule.rx, rule.rep);
    report.sandbox.scrubbedEntries.push(rule.label);
  }

  // 3. Apply text scrub across the sandbox.
  html = scrubText(html);
  // Replace remaining subtle references in the sandbox JS/HTML.
  html = html.replace(/含自有母船/g, '含项目供船');
  html = html.replace(/商业报价三轴八边界声明（\s*OceanHub 海洋勘察知识库\s*第\d+章门禁）/g, '商业报价三轴八边界声明（OceanHub 海洋勘察知识库）');
  return html;
}

function scanForbidden(label, text) {
  const findings = [];
  for (const [name, rx] of FORBIDDEN_PATTERNS) {
    const matches = text.match(new RegExp(rx.source, rx.flags.includes('g') ? rx.flags : `${rx.flags}g`));
    if (matches && matches.length > 0) {
      findings.push({ rule: name, count: matches.length });
    }
  }
  return findings.length ? { target: label, findings } : null;
}

function collectReferencedImages(data) {
  const refs = new Set();
  const scan = (str) => {
    if (typeof str !== 'string') return;
    for (const match of str.matchAll(/src="([^"]+)"/gi)) {
      const decoded = decodeURIComponent(match[1]).replace(/\\/g, '/');
      if (decoded.startsWith('_资料/插图/')) refs.add(decoded);
    }
  };
  for (const page of Object.values(data.p)) scan(page.body);
  for (const ch of data.ch) scan(ch.intro);
  for (const key of ['routes', 'entities', 'review']) scan(data.cover[key]);
  return [...refs].sort();
}

function remapChapterLinks(htmlStr) {
  // CH13 (index 12) is removed, so #c13..#c17 shift to #c12..#c16.
  return htmlStr.replace(/href="#c(\d+)"/g, (whole, numStr) => {
    const num = Number(numStr);
    if (num === DROPPED_CHAPTER_INDEX) return 'href="#home"';
    if (num > DROPPED_CHAPTER_INDEX) return `href="#c${num - 1}"`;
    return whole;
  });
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  loadPrivateRules(args.rules);
  const srcHtmlPath = path.join(args.source, '海洋勘察知识库.html');
  const srcSandboxPath = path.join(args.source, '海洋勘察3D船型与装备配置沙盘.html');
  const srcBibPath = path.join(args.source, '_资料', '专业出版物', '书目.json');

  for (const required of [srcHtmlPath, srcSandboxPath, srcBibPath]) {
    if (!fs.existsSync(required)) throw new Error(`Missing required source file: ${required}`);
  }

  const rawHtml = fs.readFileSync(srcHtmlPath, 'utf8');
  const rawSandbox = fs.readFileSync(srcSandboxPath, 'utf8');
  const libraryMap = JSON.parse(fs.readFileSync(srcBibPath, 'utf8'));

  const report = {
    schema_version: '1.0',
    built_at: new Date().toISOString(),
    source_html_sha256: sha256(Buffer.from(rawHtml, 'utf8')),
    source_sandbox_sha256: sha256(Buffer.from(rawSandbox, 'utf8')),
    dropped_chapters: [DROPPED_CHAPTER_INDEX + 1],
    dropped_tables: [...DROPPED_TABLES],
    dropped_pages: [...DROPPED_PAGES],
    dropped_images: [...DROPPED_IMAGES],
    dropped_campaigns: [...DROPPED_CAMPAIGNS],
    removed_table_rows: {},
    pdf_links_rewritten: 0,
    sandbox: { vendoredScripts: [], scrubbedEntries: [] },
    images_copied: 0,
    audit_failures: []
  };

  const { data, before, after } = extractBookPayload(rawHtml);

  // 1. Collect and delete CH13 + explicit dropped pages.
  const ch13 = data.ch[DROPPED_CHAPTER_INDEX];
  if (!ch13 || !String(ch13.name).includes('内部资产')) {
    throw new Error(`Unexpected chapter at index ${DROPPED_CHAPTER_INDEX}: ${ch13?.name}`);
  }
  const ch13Keys = new Set([...(ch13.list || []), ...(ch13.refs || [])]);
  for (const key of ch13Keys) delete data.p[key];
  for (const key of DROPPED_PAGES) {
    if (key in data.p) delete data.p[key];
  }

  // Remove CH13 from chapter array and filter chapter lists/refs/tables.
  data.ch.splice(DROPPED_CHAPTER_INDEX, 1);
  for (const ch of data.ch) {
    ch.list = (ch.list || []).filter((k) => k in data.p);
    ch.refs = (ch.refs || []).filter((k) => k in data.p);
    ch.tables = (ch.tables || []).filter((tid) => !DROPPED_TABLES.has(tid));
    ch.name = scrubText(ch.name);
    ch.question = scrubText(ch.question);
    ch.summary = scrubText(ch.summary);
    if (ch.intro) {
      ch.intro = sanitizeImageTagsForDropped(scrubText(remapChapterLinks(ch.intro)), DROPPED_IMAGES);
    }
  }

  // 2. Remap page chapter indices, strip internal-cost rows, drop banned images, rewrite PDFs, scrub.
  let pdfRewriteCount = 0;
  for (const [key, page] of Object.entries(data.p)) {
    if (page.ch === DROPPED_CHAPTER_INDEX) {
      delete data.p[key];
      continue;
    }
    if (page.ch > DROPPED_CHAPTER_INDEX) page.ch -= 1;
    let body = String(page.body || '');
    if (key === 'n14.2.3') {
      body = removeTableRowsMatching(body, /内部资产|原值/);
      report.removed_table_rows.n14_2_3 = true;
    }
    body = sanitizeImageTagsForDropped(body, DROPPED_IMAGES);
    body = body.replace(/<a\b[^>]*href="#t(?:23|27)(?:-\d+)?"[^>]*>([\s\S]*?)<\/a>/gi, '$1（脱敏版已移除）');
    body = body.replace(/<a\b[^>]*href="#(n15\.4\.9|n17\.3\.1|p237|p84|p91)"[^>]*>([\s\S]*?)<\/a>/gi, '$2（脱敏版已省略）');
    const pdfResult = rewritePdfLinks(body, libraryMap);
    body = pdfResult.out;
    pdfRewriteCount += pdfResult.count;
    body = remapChapterLinks(body);
    page.body = scrubText(body);
    page.title = scrubText(page.title);
    page.id = scrubText(page.id);
  }
  report.pdf_links_rewritten = pdfRewriteCount;

  // 3. Sanitize tables while preserving indices so #t24..#t43 remain valid.
  data.s = data.s.map((tbl, idx) => {
    if (DROPPED_TABLES.has(idx)) {
      return {
        name: `${String(idx).padStart(2, '0')}_已脱敏移除`,
        rows: [['说明'], ['本表涉及非公开台账或配置快照，脱敏授权版未收录。']],
        formulas: {}
      };
    }
    const header = tbl.rows[0];
    const keptRows = [];
    let removed = 0;
    for (let r = 1; r < tbl.rows.length; r += 1) {
      const row = tbl.rows[r];
      if (idx === 16 || idx === 1 || idx === 5 || idx === 8 || idx === 12 || idx === 34) {
        if (isSensitiveRow(row)) {
          removed += 1;
          continue;
        }
      }
      keptRows.push(row.map((cell) => (typeof cell === 'string' ? scrubText(cell) : cell)));
    }
    if (removed > 0) report.removed_table_rows[`t${idx}`] = removed;
    return {
      ...tbl,
      name: scrubText(tbl.name),
      rows: [header, ...keptRows]
    };
  });

  // 4. Sanitize cover, drop V3.0.xlsx files, drop internal review, filter campaigns.
  data.files = [];
  data.cover.library = {};
  data.cover.review = '<h1>审校与脱敏说明</h1><p>本版本为面向 OceanHub 内部授权成员的脱敏授权版：已移除非公开专用章节（原第 13 章）、非公开台账/配置底表（原表 23 / 表 27）、历史购置账面值条目、非公开归档引用及原始附录工作簿；第三方规范 PDF 均改为公开官网外链。正式项目报价仍须以目标窗口与具名设备的书面回价为准。</p>';
  data.cover.routes = remapChapterLinks(scrubText(data.cover.routes || ''));
  data.cover.entities = remapChapterLinks(scrubText(data.cover.entities || ''));
  if (data.cover.cases && Array.isArray(data.cover.cases.campaigns)) {
    const beforeCount = data.cover.cases.campaigns.length;
    data.cover.cases.campaigns = data.cover.cases.campaigns
      .filter((c) => {
        if (DROPPED_CAMPAIGNS.has(c.campaign_id)) return false;
        const urls = (c.sources || []).map((s) => String(s?.url || ''));
        if (urls.some((u) => /chatgpt\.com/i.test(u))) return false;
        return true;
      })
      .map(scrubDeep);
    data.cover.cases.projects = (data.cover.cases.projects || []).map(scrubDeep);
    data.cover.cases.archive = (data.cover.cases.archive || []).map(scrubDeep);
    data.cover.cases.uba = (data.cover.cases.uba || []).map(scrubDeep);
    report.campaigns_kept = data.cover.cases.campaigns.length;
    report.campaigns_removed = beforeCount - data.cover.cases.campaigns.length;
  }
  if (data.cover.legacy && typeof data.cover.legacy === 'object') {
    const cleanLegacy = {};
    for (const [k, target] of Object.entries(data.cover.legacy)) {
      if (target in data.p) cleanLegacy[k] = target;
    }
    data.cover.legacy = cleanLegacy;
  }
  data.cover.title = scrubText(data.cover.title);
  data.cover.question = scrubText(data.cover.question);
  data.cover.summary = scrubText(data.cover.summary);

  // 5. Patch template HTML (remove hardcoded i===12/ch===12, update sandbox URL & branding).
  let tplBefore = before;
  let tplAfter = after;
  tplBefore = tplBefore.replace(/<title>[\s\S]*?<\/title>/i, '<title>海洋工程勘察知识库（脱敏授权版） · OceanHub</title>');
  tplAfter = tplAfter.replaceAll('海洋勘察3D船型与装备配置沙盘.html', 'sandbox-3d.html');
  tplAfter = tplAfter.replaceAll("+(p[k].ch===12?' · 内部能力评估':'')", '');
  tplAfter = tplAfter.replaceAll("+(i===12?' · 内部能力评估':'')", '');
  tplAfter = tplAfter.replaceAll("+(i===12?' · 内部能力评估':'')", '');
  tplAfter = tplAfter.replaceAll('ch[17].list.find(', '(ch[ch.length-1]?.list||[]).find(');
  tplAfter = tplAfter.replaceAll('专业出版物馆藏', '规范与参考链接');
  tplAfter = tplAfter.replaceAll('224_GEOTECH ·', 'OCEANHUB KB ·');
  tplAfter = tplAfter.replaceAll("本地版\u3000·\u3000'+date+'\u3000·\u3000内部使用", "脱敏授权版\u3000·\u3000'+date+'\u3000·\u3000仅限 OceanHub 内部成员访问");
  // Drop archive download block cleanly if files is empty.
  tplAfter = tplAfter.replace(/archives=files\.map\([^)]+\)\.join\([^)]+\)/, "archives='<span>第三方规范 PDF 已改为公开官网外链；原始内部附录未收录。</span>'");
  tplAfter = scrubText(tplAfter);
  // Make sure `cover.library` lookup doesn't fail on empty object.
  tplAfter = tplAfter.replace(
    /if\(local&&k=='review'\)\{[\s\S]*?\}/,
    "if(local&&k=='review'){e.href=u;}"
  );

  // Ensure no dangling #n* or #p* links inside data.p (replace dead links with plain label).
  const validPageKeys = new Set(Object.keys(data.p));
  const validHomeKeys = new Set(data.cover.homekeys || []);
  let deadLinksFixed = 0;
  for (const page of Object.values(data.p)) {
    page.body = page.body.replace(/<a\b[^>]*href="#((?:n|p)[^"#]+)"[^>]*>([\s\S]*?)<\/a>/gi, (whole, target, inner) => {
      if (validPageKeys.has(target) || validHomeKeys.has(target) || (data.cover.legacy && target in data.cover.legacy)) {
        return whole;
      }
      deadLinksFixed += 1;
      return `${inner}（脱敏版已移除）`;
    });
  }
  report.dead_links_fixed = deadLinksFixed;

  // 6. Rewrite template's sandbox iframe references and sanitize 3D sandbox HTML.
  const finalJson = JSON.stringify(data).replace(/</g, '\\u003c');
  const finalHtml = `${tplBefore}${finalJson}${tplAfter}`;
  const finalSandbox = sanitizeSandboxHtml(rawSandbox, args.vendor, report);

  // 7. Copy only referenced images and verify SVGs are clean.
  const referencedImages = collectReferencedImages(data);
  if (referencedImages.length === 0) throw new Error('Expected referenced images to be non-empty.');

  // Prepare output dir cleanly.
  fs.rmSync(args.out, { recursive: true, force: true });
  fs.mkdirSync(args.out, { recursive: true });
  fs.mkdirSync(path.join(args.out, 'vendor'), { recursive: true });

  const fileEntries = [];
  const writeOutput = (relPath, content, contentType) => {
    const dest = path.join(args.out, relPath);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    fs.writeFileSync(dest, buf);
    fileEntries.push({ path: relPath.replace(/\\/g, '/'), bytes: buf.length, sha256: sha256(buf), contentType });
  };

  writeOutput('index.html', finalHtml, 'text/html; charset=utf-8');
  writeOutput('sandbox-3d.html', finalSandbox, 'text/html; charset=utf-8');

  for (const item of VENDOR_FILES) {
    const buf = fs.readFileSync(path.join(args.vendor, item.file));
    writeOutput(`vendor/${item.file}`, buf, 'application/javascript; charset=utf-8');
  }

  const MIME = {
    '.svg': 'image/svg+xml; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp'
  };

  for (const rel of referencedImages) {
    const srcFile = path.join(args.source, rel);
    if (!fs.existsSync(srcFile)) throw new Error(`Missing referenced image: ${srcFile}`);
    const ext = path.extname(rel).toLowerCase();
    let buf = fs.readFileSync(srcFile);
    if (ext === '.svg') {
      const svgText = scrubText(buf.toString('utf8'));
      const svgAudit = scanForbidden(rel, svgText);
      if (svgAudit) report.audit_failures.push(svgAudit);
      buf = Buffer.from(svgText, 'utf8');
    }
    writeOutput(rel, buf, MIME[ext] || 'application/octet-stream');
  }
  report.images_copied = referencedImages.length;

  // 8. Fail-closed sensitivity & external-link audit on final HTML & 3D sandbox.
  for (const [label, content] of [['index.html', finalHtml], ['sandbox-3d.html', finalSandbox]]) {
    const failure = scanForbidden(label, content);
    if (failure) report.audit_failures.push(failure);
  }

  if (report.audit_failures.length > 0) {
    const auditPath = path.join(args.out, 'sanitization-report.json');
    fs.writeFileSync(auditPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
    console.error('[geotech-kb] SENSITIVITY AUDIT FAILED:');
    for (const f of report.audit_failures) {
      console.error(`  ${f.target}: ${f.findings.map((x) => `${x.rule}(${x.count})`).join(', ')}`);
    }
    process.exit(1);
  }

  // 9. Build manifest compatible with ccus-policy-hub FeaturedMonographCard pattern.
  const parts = [];
  const partMap = new Map();
  data.ch.forEach((ch, idx) => {
    const partName = String(ch.part || '专题').trim();
    if (!partMap.has(partName)) {
      const code = `PART ${['I', 'II', 'III', 'IV', 'V', 'VI'][parts.length] || parts.length + 1}`;
      const entry = { code, name: partName, range: [idx + 1, idx + 1] };
      partMap.set(partName, entry);
      parts.push(entry);
    } else {
      partMap.get(partName).range[1] = idx + 1;
    }
  });

  const manifest = {
    schema_version: '1.0',
    id: 'oceanhub-geotech-kb',
    edition: 'sanitized-internal',
    title_zh: '海洋工程勘察知识库',
    title_en: 'Offshore Site Investigation Handbook (Sanitized)',
    summary_zh: '从工程要求出发，打通技术选型、装备配置、工效与公开市场对标的知识底座。本版本已完成脱敏并移除内部资产与非公开记录，第三方规范 PDF 均外链至原始公开网址，内含本地化 3D 船型与装备配置沙盘。',
    version: data.date || new Date().toISOString().slice(0, 10).replace(/-/g, '.'),
    updated_at: String(data.date || '').replace(/\./g, '-'),
    entry_url: 'kb/reader/',
    sandbox_url: 'kb/reader/sandbox-3d.html',
    source_html_sha256: report.source_html_sha256,
    built_html_sha256: sha256(Buffer.from(finalHtml, 'utf8')),
    built_sandbox_sha256: sha256(Buffer.from(finalSandbox, 'utf8')),
    stats: {
      chapters: data.ch.length,
      sections: Object.keys(data.p).length,
      parts: parts.length,
      tables: data.s.length - DROPPED_TABLES.size,
      campaigns: report.campaigns_kept ?? 0,
      images: referencedImages.length,
      external_pdf_links: report.pdf_links_rewritten
    },
    quick_routes: [
      { label_zh: '技术选型与作业配置', label_en: 'System Integration', href: 'kb/reader/#c9' },
      { label_zh: '生产效率与施工组织', label_en: 'Productivity & Ops', href: 'kb/reader/#c10' },
      { label_zh: '市场价格与公开基准', label_en: 'Public Cost Benchmarks', href: 'kb/reader/#c12' },
      { label_zh: '行业规范与技术标准', label_en: 'Standards & Compliance', href: 'kb/reader/#c14' },
      { label_zh: '3D 船型与装备沙盘', label_en: '3D Vessel Sandbox', href: 'kb/reader/sandbox-3d.html' }
    ],
    parts,
    chapters: data.ch.map((ch, idx) => ({
      number: idx + 1,
      id: `ch${String(idx + 1).padStart(2, '0')}`,
      deep_link: `kb/reader/#c${idx}`,
      title: String(ch.name || ''),
      question: String(ch.question || ''),
      summary: String(ch.summary || ''),
      section_count: Array.isArray(ch.list) ? ch.list.length : 0,
      tables: Array.isArray(ch.tables) ? ch.tables.map(Number) : []
    })),
    redaction_notice: '已移除原第 13 章（非公开专用章节）、表 23/27、历史账面值、特定客户/供应商/机构标识及原始附录工作簿；13 份第三方规范 PDF 改为公开官网外链。'
  };

  writeOutput('manifest.json', JSON.stringify(manifest, null, 2) + '\n', 'application/json; charset=utf-8');
  fs.writeFileSync(path.join(args.out, 'sanitization-report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  fs.writeFileSync(path.join(args.out, 'upload-index.json'), JSON.stringify({ files: fileEntries }, null, 2) + '\n', 'utf8');

  const totalBytes = fileEntries.reduce((sum, f) => sum + f.bytes, 0);
  console.log(JSON.stringify({
    status: 'ok',
    out: args.out,
    files: fileEntries.length,
    total_mb: Number((totalBytes / 1024 / 1024).toFixed(2)),
    stats: manifest.stats,
    campaigns_removed: report.campaigns_removed,
    dead_links_fixed: report.dead_links_fixed,
    removed_table_rows: report.removed_table_rows,
    sandbox_scrubbed: report.sandbox.scrubbedEntries.length
  }, null, 2));
}

main();
