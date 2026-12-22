#!/usr/bin/env node
/**
 * OceanHub content contract checker (Atlas topics + capability topics).
 *
 * CLI usage:
 *   node scripts/check-content-contracts.mjs [--root <repo>] [--json] [--help]
 *
 * Add `node scripts/check-content-contracts.mjs` to CI after dependency
 * install and before/after `astro build`; it only reads repository files and
 * does not require a built `dist/` directory.
 */
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse as parseYaml } from 'yaml';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = resolve(SCRIPT_DIR, '..');
const USAGE = `Usage: node scripts/check-content-contracts.mjs [options]

Options:
  --root <dir>   Repository root to check (default: ${DEFAULT_ROOT})
  --json         Print a machine-readable JSON report
  --help, -h     Show this help text and exit

Checks src/content/atlas-topics/** and src/content/capability-topics/**:
  - unique slugs, IDs and legacy anchor aliases
  - required language, titles, owner/reviewer, reviewed/updated dates
  - sources with name, URL, licence and accessed date
  - related capability/topic/atlas/case IDs resolve to existing repository IDs
  - Atlas observations (2-3), boundaries and method limits; capability
    problem, inputs, methods, deliverables, acceptance and not-applicable
  - legacy anchors/routes and referenced images resolve
  - no private/internal metadata keys or confidential markers

Exit codes: 0 pass, 1 contract failure, 2 invalid CLI usage.`;

function parseArgs(argv) {
  const options = { root: DEFAULT_ROOT, json: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--root') {
      const value = argv[index + 1];
      if (!value) throw new Error('--root requires a directory path.');
      options.root = resolve(value);
      index += 1;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return options;
}

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const allowedKeys = {
  'atlas-topics': new Set([
    'slug', 'title', 'titleZh', 'description', 'lang', 'owner', 'reviewer',
    'reviewedOn', 'updatedOn', 'heroImage', 'heroAlt', 'mapSlug', 'oldAnchors',
    'question', 'observations', 'boundaries', 'methodLimits', 'sourceNote',
    'sources', 'relatedCapabilityIds', 'relatedTopicIds', 'relatedAtlasIds',
    'relatedCaseIds',
  ]),
  'capability-topics': new Set([
    'slug', 'title', 'titleZh', 'description', 'lang', 'owner', 'reviewer',
    'reviewedOn', 'updatedOn', 'heroImage', 'heroAlt', 'mapSlug', 'oldAnchors',
    'question', 'problem', 'inputs', 'methods', 'deliverables', 'acceptance',
    'notApplicable', 'sources', 'relatedCapabilityIds', 'relatedTopicIds',
    'relatedAtlasIds', 'relatedCaseIds',
  ]),
};
const forbiddenKeyPattern = /(internal|private|confidential|nda|secret|token|service_role|owner_id|company_id|email|phone|contact|visibility|audience|itt|tender)/i;
const forbiddenContentPatterns = [
  [/\boc-intel\b/i, 'internal intel marker (oc-intel)'],
  [/\bprivate[_-]?bundle\b/i, 'private bundle marker'],
  [/\bservice_role\b/i, 'service-role credential reference'],
  [/supabase/i, 'Supabase/internal backend reference'],
  [/\bconfidential\b/i, 'confidential marker'],
  [/\bNDA\b/, 'NDA marker'],
  [/\bowner_id\b/i, 'owner_id private field'],
  [/\bauth\.uid\b/i, 'auth.uid private field'],
  [/225_Strategy/i, 'internal strategy folder reference'],
  [/visibility\s*:\s*internal/i, 'internal visibility marker'],
  [/audience\s*:\s*internal/i, 'internal audience marker'],
  [/internal-only/i, 'internal-only marker'],
];

const errors = [];
const warnings = [];
const checked = { entries: 0, atlasTopics: 0, capabilityTopics: 0 };

function fail(scope, message) {
  errors.push(`${scope}: ${message}`);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function parseDate(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

async function walkMarkdown(dir) {
  if (!existsSync(dir)) return [];
  const results = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) results.push(...await walkMarkdown(fullPath));
    else if (entry.isFile() && extname(entry.name).toLowerCase() === '.md') results.push(fullPath);
  }
  return results.sort();
}

function splitFrontmatter(raw, scope) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    fail(scope, 'missing YAML frontmatter delimited by --- lines.');
    return { data: null, body: '' };
  }
  try {
    const data = parseYaml(match[1]);
    if (!isPlainObject(data)) {
      fail(scope, 'frontmatter must parse to a mapping/object.');
      return { data: null, body: match[2] };
    }
    return { data, body: match[2] };
  } catch (error) {
    fail(scope, `frontmatter YAML failed to parse: ${error instanceof Error ? error.message : String(error)}`);
    return { data: null, body: match[2] };
  }
}

async function loadRepositoryIds(root) {
  const capabilitiesUrl = pathToFileURL(join(root, 'src/data/capabilities.ts')).href;
  const capabilitiesModule = await import(capabilitiesUrl);
  const capabilities = capabilitiesModule.capabilities ?? [];
  const capabilityIds = new Set();
  for (const capability of capabilities) {
    if (!isNonEmptyString(capability?.id)) continue;
    if (capabilityIds.has(capability.id)) fail('capabilities.ts', `duplicate capability ID ${capability.id}`);
    capabilityIds.add(capability.id);
  }

  const convergenceUrl = pathToFileURL(join(root, 'src/data/convergenceTopics.ts')).href;
  const convergenceModule = await import(convergenceUrl);
  const convergenceTopics = convergenceModule.convergenceCapabilityTopics ?? [];
  const legacyTopicAnchors = new Set(convergenceTopics.map((topic) => `topic-${topic.id}`));
  for (const topic of convergenceTopics) {
    for (const capabilityId of topic.capabilityIds ?? []) {
      if (!capabilityIds.has(capabilityId)) {
        fail('convergenceTopics.ts', `topic ${topic.id} references unknown capability ${capabilityId}`);
      }
    }
  }

  const caseIds = new Set();
  const caseDir = join(root, 'src/data/referenceCases');
  if (existsSync(caseDir)) {
    const registerCase = (item) => {
      if (!isPlainObject(item) || !isNonEmptyString(item.id) || !Array.isArray(item.evidence)) return;
      if (caseIds.has(item.id)) fail('referenceCases', `duplicate reference case ID ${item.id}`);
      caseIds.add(item.id);
    };
    for (const entry of await readdir(caseDir, { withFileTypes: true })) {
      if (!entry.isFile() || extname(entry.name) !== '.ts' || entry.name === 'index.ts') continue;
      const module = await import(pathToFileURL(join(caseDir, entry.name)).href);
      for (const value of Object.values(module)) {
        if (Array.isArray(value)) value.forEach(registerCase);
        else registerCase(value);
      }
    }
  }

  let capabilitiesIndexSource = '';
  try {
    capabilitiesIndexSource = await readFile(join(root, 'src/pages/capabilities/index.astro'), 'utf8');
  } catch {
    warnings.push('capabilities index page not found; static hub anchors cannot be verified.');
  }
  let atlasIndexSource = '';
  try {
    atlasIndexSource = await readFile(join(root, 'src/pages/atlas/index.astro'), 'utf8');
  } catch {
    warnings.push('atlas index page not found; static hub anchors cannot be verified.');
  }
  const staticAnchors = new Set();
  for (const source of [capabilitiesIndexSource, atlasIndexSource]) {
    for (const match of source.matchAll(/\bid="([^"]+)"/g)) staticAnchors.add(match[1]);
  }

  return { capabilityIds, legacyTopicAnchors, caseIds, staticAnchors };
}

function validateStringList(scope, field, value, { min = 0, unique = true } = {}) {
  if (!Array.isArray(value)) {
    fail(scope, `${field} must be an array.`);
    return [];
  }
  if (value.length < min) fail(scope, `${field} must contain at least ${min} item(s).`);
  const seen = new Set();
  const output = [];
  value.forEach((item, index) => {
    if (!isNonEmptyString(item)) {
      fail(scope, `${field}[${index}] must be a non-empty string.`);
      return;
    }
    if (unique && seen.has(item)) fail(scope, `${field} contains duplicate value "${item}".`);
    seen.add(item);
    output.push(item);
  });
  return output;
}

function validateCommon(scope, collection, data) {
  const allowed = allowedKeys[collection];
  for (const key of Object.keys(data)) {
    if (!allowed.has(key)) {
      fail(scope, `unexpected frontmatter field "${key}" (not in content contract).`);
    }
    if (forbiddenKeyPattern.test(key) && !allowed.has(key)) {
      fail(scope, `forbidden/private field name "${key}".`);
    }
  }
  for (const key of ['slug', 'title', 'titleZh', 'description', 'owner', 'reviewer']) {
    if (!isNonEmptyString(data[key])) fail(scope, `${key} is required and must be a non-empty string.`);
  }
  if (isNonEmptyString(data.slug) && !slugPattern.test(data.slug)) {
    fail(scope, `slug "${data.slug}" must use lowercase kebab-case.`);
  }
  if (!['zh-CN', 'en'].includes(data.lang)) {
    fail(scope, `lang must be "zh-CN" or "en" (found ${JSON.stringify(data.lang)}).`);
  }
  const reviewedOn = parseDate(data.reviewedOn);
  const updatedOn = parseDate(data.updatedOn);
  if (!reviewedOn) fail(scope, 'reviewedOn must be a valid date.');
  if (!updatedOn) fail(scope, 'updatedOn must be a valid date.');
  if (reviewedOn && updatedOn && updatedOn < reviewedOn) {
    fail(scope, 'updatedOn must not be earlier than reviewedOn.');
  }

  if (!Array.isArray(data.sources) || data.sources.length === 0) {
    fail(scope, 'sources must be a non-empty array.');
  } else {
    data.sources.forEach((source, index) => {
      const sourceScope = `${scope} sources[${index}]`;
      if (!isPlainObject(source)) {
        fail(sourceScope, 'source must be an object.');
        return;
      }
      const keys = Object.keys(source);
      for (const key of keys) {
        if (!['name', 'url', 'license', 'accessed'].includes(key)) {
          fail(sourceScope, `unexpected source field "${key}".`);
        }
      }
      if (!isNonEmptyString(source.name)) fail(sourceScope, 'name is required.');
      if (!isNonEmptyString(source.license)) fail(sourceScope, 'license is required.');
      if (!parseDate(source.accessed)) fail(sourceScope, 'accessed must be a valid date.');
      if (!isNonEmptyString(source.url)) {
        fail(sourceScope, 'url is required.');
      } else {
        try {
          const url = new URL(source.url);
          if (!['http:', 'https:'].includes(url.protocol)) fail(sourceScope, 'url must use http(s).');
        } catch {
          fail(sourceScope, `url "${source.url}" is not a valid URL.`);
        }
      }
    });
  }

  if (data.heroImage !== undefined) {
    if (!isNonEmptyString(data.heroImage)) fail(scope, 'heroImage must be a non-empty path when provided.');
    if (data.heroAlt !== undefined && !isNonEmptyString(data.heroAlt)) {
      fail(scope, 'heroAlt must be non-empty when provided.');
    }
  }
  if (data.mapSlug !== undefined && (!isNonEmptyString(data.mapSlug) || !slugPattern.test(data.mapSlug))) {
    fail(scope, 'mapSlug must be a non-empty kebab-case slug when provided.');
  }
  const oldAnchors = validateStringList(scope, 'oldAnchors', data.oldAnchors ?? []);
  for (const anchor of oldAnchors) {
    if (/[\s"'<>]/.test(anchor)) fail(scope, `oldAnchors value "${anchor}" contains invalid characters.`);
  }
  return { reviewedOn, updatedOn, oldAnchors };
}

function validateRelated(scope, data, repo, allSlugs) {
  const capabilityIds = validateStringList(scope, 'relatedCapabilityIds', data.relatedCapabilityIds, { min: 1 });
  for (const id of capabilityIds) {
    if (!repo.capabilityIds.has(id)) fail(scope, `relatedCapabilityIds references unknown capability "${id}".`);
  }
  const topicIds = validateStringList(scope, 'relatedTopicIds', data.relatedTopicIds ?? []);
  for (const id of topicIds) {
    if (!allSlugs.capabilityTopics.has(id)) fail(scope, `relatedTopicIds references unknown capability topic "${id}".`);
  }
  const atlasIds = validateStringList(scope, 'relatedAtlasIds', data.relatedAtlasIds ?? []);
  for (const id of atlasIds) {
    if (!allSlugs.atlasTopics.has(id)) fail(scope, `relatedAtlasIds references unknown atlas topic "${id}".`);
  }
  const caseIds = validateStringList(scope, 'relatedCaseIds', data.relatedCaseIds ?? []);
  for (const id of caseIds) {
    if (!repo.caseIds.has(id)) fail(scope, `relatedCaseIds references unknown reference case "${id}".`);
  }
}

function checkBody(scope, body) {
  const trimmed = body.trim();
  if (trimmed.length < 120) fail(scope, 'markdown body is missing or too short to be a reviewable article.');
  if (!/(^|\n)##\s+/.test(trimmed)) fail(scope, 'markdown body must contain at least one ## section heading.');
}

function checkRawContent(scope, raw) {
  for (const [pattern, label] of forbiddenContentPatterns) {
    if (pattern.test(raw)) fail(scope, `contains forbidden private/internal marker: ${label}.`);
  }
}

function checkImagesAndLinks(scope, root, body, data) {
  if (data.heroImage !== undefined && isNonEmptyString(data.heroImage)) {
    const imagePath = data.heroImage.replace(/^\/+/, '');
    if (imagePath.includes('..')) fail(scope, `heroImage path "${data.heroImage}" must not traverse directories.`);
    else if (!existsSync(join(root, 'public', imagePath))) {
      fail(scope, `heroImage "${data.heroImage}" does not exist under public/.`);
    }
  }
  if (data.mapSlug !== undefined && isNonEmptyString(data.mapSlug)) {
    const mapPage = join(root, 'public/europe-atlas', data.mapSlug, 'index.html');
    const mapSpec = join(root, 'public/europe-atlas', data.mapSlug, 'data/map.json');
    if (!existsSync(mapPage)) fail(scope, `mapSlug "${data.mapSlug}" has no public/europe-atlas/${data.mapSlug}/index.html.`);
    if (!existsSync(mapSpec)) fail(scope, `mapSlug "${data.mapSlug}" has no public/europe-atlas/${data.mapSlug}/data/map.json.`);
  }

  for (const match of body.matchAll(/!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const src = match[1];
    if (/^(https?:|data:)/i.test(src)) continue;
    const clean = src.replace(/^\/+/, '').split('#')[0].split('?')[0];
    if (clean.includes('..') || !existsSync(join(root, 'public', clean))) {
      fail(scope, `markdown image "${src}" does not exist under public/.`);
    }
  }

  for (const match of body.matchAll(/(?<!!)\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const target = match[1];
    if (/^(https?:|mailto:|#)/i.test(target)) {
      if (/^https?:/i.test(target)) {
        try { new URL(target); } catch { fail(scope, `markdown link "${target}" is not a valid URL.`); }
      }
      continue;
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
    fail(scope, `markdown link "${target}" is not whitelisted; use validated frontmatter relations for internal cross-links.`);
  }
}

function checkAtlasFields(scope, data) {
  if (!isNonEmptyString(data.question)) fail(scope, 'question is required for atlas topics.');
  if (!isNonEmptyString(data.sourceNote)) fail(scope, 'sourceNote is required for atlas topics.');
  if (!Array.isArray(data.observations) || data.observations.length < 2 || data.observations.length > 3) {
    fail(scope, 'observations must contain 2-3 located observations.');
  } else {
    data.observations.forEach((observation, index) => {
      const itemScope = `${scope} observations[${index}]`;
      if (!isPlainObject(observation)) {
        fail(itemScope, 'observation must be an object.');
        return;
      }
      for (const key of Object.keys(observation)) {
        if (!['heading', 'location', 'conclusion'].includes(key)) {
          fail(itemScope, `unexpected observation field "${key}".`);
        }
      }
      for (const key of ['heading', 'location', 'conclusion']) {
        if (!isNonEmptyString(observation[key])) fail(itemScope, `${key} is required.`);
      }
    });
  }
  validateStringList(scope, 'boundaries', data.boundaries, { min: 1 });
  validateStringList(scope, 'methodLimits', data.methodLimits, { min: 1 });
}

function checkCapabilityFields(scope, data) {
  if (!isNonEmptyString(data.question)) fail(scope, 'question is required for capability topics.');
  if (!isNonEmptyString(data.problem)) fail(scope, 'problem is required for capability topics.');
  validateStringList(scope, 'inputs', data.inputs, { min: 1 });
  validateStringList(scope, 'methods', data.methods, { min: 1 });
  validateStringList(scope, 'deliverables', data.deliverables, { min: 1 });
  validateStringList(scope, 'acceptance', data.acceptance, { min: 1 });
  validateStringList(scope, 'notApplicable', data.notApplicable, { min: 1 });
}

function validateOldAnchors(scope, entry, repo, allSlugs, root) {
  for (const anchor of entry.oldAnchors) {
    if (anchor.includes('/')) {
      const path = anchor.replace(/^\/+/, '').replace(/\/+$/, '');
      if (path.startsWith('europe-atlas/')) {
        const slug = path.split('/')[1];
        if (!slug || !existsSync(join(root, 'public/europe-atlas', slug, 'index.html'))) {
          fail(scope, `oldAnchor route "/${anchor}" does not exist (public/europe-atlas/<slug>/index.html missing).`);
        }
      } else if (path.startsWith('atlas/')) {
        const slug = path.split('/')[1];
        if (!slug || !allSlugs.atlasTopics.has(slug)) {
          fail(scope, `oldAnchor route "/${anchor}" does not map to a known atlas topic.`);
        }
      } else if (path.startsWith('capabilities/topics/')) {
        const slug = path.split('/')[2];
        if (!slug || !allSlugs.capabilityTopics.has(slug)) {
          fail(scope, `oldAnchor route "/${anchor}" does not map to a known capability topic.`);
        }
      } else if (path === 'atlas' || path === 'capabilities') {
        // Known hub routes.
      } else if (!existsSync(join(root, 'public', path))) {
        fail(scope, `oldAnchor route "/${anchor}" does not resolve to a known route or public asset.`);
      }
    } else {
      const knownHashAnchors = new Set([
        ...repo.capabilityIds,
        ...repo.legacyTopicAnchors,
        ...repo.staticAnchors,
      ]);
      if (!knownHashAnchors.has(anchor)) {
        fail(scope, `oldAnchor "#${anchor}" does not resolve to a known capability/atlas anchor.`);
      }
    }
  }
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
    console.error(USAGE);
    process.exit(2);
  }
  if (options.help) {
    console.log(USAGE);
    return;
  }

  const root = options.root;
  if (!existsSync(join(root, 'src/content.config.ts'))) {
    console.error(`Error: ${root} does not look like the OceanHub repository root (src/content.config.ts missing).`);
    process.exit(2);
  }

  const repo = await loadRepositoryIds(root);
  const collections = ['atlas-topics', 'capability-topics'];
  const parsedByCollection = {};
  const allSlugs = {
    atlasTopics: new Set(),
    capabilityTopics: new Set(),
  };

  for (const collection of collections) {
    const baseDir = join(root, 'src/content', collection);
    const files = await walkMarkdown(baseDir);
    if (files.length === 0) fail(collection, 'no markdown entries found.');
    const entries = [];
    for (const file of files) {
      const relativePath = relative(baseDir, file).split(sep).join('/');
      const entryId = relativePath.replace(/\.md$/i, '');
      const scope = `src/content/${collection}/${relativePath}`;
      const raw = await readFile(file, 'utf8');
      const { data, body } = splitFrontmatter(raw, scope);
      const entry = { file, relativePath, entryId, scope, data, body };
      entries.push(entry);
      checked.entries += 1;
      if (collection === 'atlas-topics') checked.atlasTopics += 1;
      else checked.capabilityTopics += 1;
      checkRawContent(scope, raw);
      if (!data) continue;

      const common = validateCommon(scope, collection, data);
      entry.oldAnchors = common.oldAnchors;
      if (isNonEmptyString(data.slug) && data.slug !== entryId) {
        fail(scope, `frontmatter slug "${data.slug}" must match file-based entry ID "${entryId}".`);
      }
      if (isNonEmptyString(data.slug)) {
        const slugSet = collection === 'atlas-topics' ? allSlugs.atlasTopics : allSlugs.capabilityTopics;
        if (slugSet.has(data.slug)) fail(scope, `duplicate slug "${data.slug}" in ${collection}.`);
        slugSet.add(data.slug);
      }
      checkBody(scope, body);
      checkImagesAndLinks(scope, root, body, data);
      if (collection === 'atlas-topics') checkAtlasFields(scope, data);
      else checkCapabilityFields(scope, data);
    }
    parsedByCollection[collection] = entries;
  }

  // Detect cross-collection slug collisions and duplicate old anchors.
  const seenOldAnchors = new Map();
  for (const collection of collections) {
    const entries = parsedByCollection[collection] ?? [];
    for (const entry of entries) {
      if (!entry.data) continue;
      if (collection === 'capability-topics' && allSlugs.atlasTopics.has(entry.data.slug)) {
        fail(entry.scope, `slug "${entry.data.slug}" collides with an atlas topic slug.`);
      }
      if (collection === 'atlas-topics' && allSlugs.capabilityTopics.has(entry.data.slug)) {
        fail(entry.scope, `slug "${entry.data.slug}" collides with a capability topic slug.`);
      }
      for (const anchor of entry.oldAnchors ?? []) {
        if (seenOldAnchors.has(anchor)) {
          fail(entry.scope, `oldAnchor "${anchor}" is also mapped by ${seenOldAnchors.get(anchor)}.`);
        } else {
          seenOldAnchors.set(anchor, entry.scope);
        }
      }
      validateRelated(entry.scope, entry.data, repo, allSlugs);
      validateOldAnchors(entry.scope, entry, repo, allSlugs, root);
    }
  }

  // Ensure required content exists (P5 first batch: 3 + 3).
  if (allSlugs.atlasTopics.size < 3) fail('atlas-topics', `expected at least 3 atlas topics, found ${allSlugs.atlasTopics.size}.`);
  if (allSlugs.capabilityTopics.size < 3) fail('capability-topics', `expected at least 3 capability topics, found ${allSlugs.capabilityTopics.size}.`);

  // Ensure every entry's related IDs are internally consistent with cross-links.
  // (Existence and collection membership are validated in validateRelated above.)

  const report = {
    ok: errors.length === 0,
    checked,
    errorCount: errors.length,
    warningCount: warnings.length,
    errors,
    warnings,
  };

  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else if (errors.length === 0) {
    console.log(
      `Content contracts passed: ${checked.atlasTopics} atlas topics, ${checked.capabilityTopics} capability topics, ${checked.entries} entries checked.`
    );
    for (const warning of warnings) console.log(`WARN: ${warning}`);
  } else {
    console.error(`Content contracts failed with ${errors.length} error(s):`);
    for (const error of errors) console.error(` - ${error}`);
    for (const warning of warnings) console.error(`WARN: ${warning}`);
  }
  if (errors.length > 0) process.exit(1);
}

await main();
