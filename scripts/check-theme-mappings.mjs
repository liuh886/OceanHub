import { readdir, readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const sourceRootPath = fileURLToPath(new URL('../src/', import.meta.url));
const theme = await readFile(fileURLToPath(new URL('../src/styles/theme.css', import.meta.url)), 'utf8');

if (theme.includes("[class*='")) {
  throw new Error('Light-theme utility mapping must use exact class-token selectors, not substring selectors.');
}

// 「墨海 × 图志·浅滩」 (Ink Sea × Chart Shoal) single source of truth.
const OH_TOKENS = {
  '--oh-bg-canvas': ['#06101B', '#F4F1EA'],
  '--oh-bg-surface': ['#0D1B2A', '#FFFFFF'],
  '--oh-bg-elevated': ['#13263B', '#EFEBE1'],
  '--oh-map-water': ['#0A1726', '#DCE8EF'],
  '--oh-border-subtle': ['rgba(186, 224, 255, 0.14)', '#D5D0C3'],
  '--oh-border-strong': ['rgba(186, 224, 255, 0.28)', '#B6AFA0'],
  '--oh-ink-primary': ['#E8F1F8', '#1B2430'],
  '--oh-ink-secondary': ['#A1B7CA', '#485866'],
  '--oh-ink-muted': ['#8199AE', '#4E5F6B'],
  '--oh-accent-market': ['#4DA3FF', '#0B5E68'],
  '--oh-accent-vessel': ['#38D2C6', '#0F6A5B'],
  '--oh-accent-risk': ['#F4897B', '#A33327'],
  '--oh-accent-warn': ['#ECC45E', '#8A5D0A']
};

const escRx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const lightBlock = theme.match(/:root,\s*html\[data-theme='light'\]\s*\{([\s\S]*?)\n\}/)?.[1];
const darkBlock = theme.match(/html\[data-theme='dark'\]\s*\{([\s\S]*?)\n\}/)?.[1];
if (!darkBlock || !lightBlock) throw new Error('Design system requires explicit light (:root default) and dark --oh-* token blocks.');
if (/--oh-bg-canvas:\s*#000\b/i.test(darkBlock)) throw new Error('Dark canvas must not be pure black.');

for (const [token, [darkValue, lightValue]] of Object.entries(OH_TOKENS)) {
  if (!new RegExp(`${escRx(token)}:\\s*${escRx(darkValue)}\\s*;`).test(darkBlock)) {
    throw new Error(`Dark token ${token} must equal ${darkValue}.`);
  }
  if (!new RegExp(`${escRx(token)}:\\s*${escRx(lightValue)}\\s*;`).test(lightBlock)) {
    throw new Error(`Light token ${token} must equal ${lightValue}.`);
  }
}

const surfacePatterns = [
  /^bg-slate-(?:900|950)\//,
  /^bg-(?:cyan|emerald|blue|amber)-950\//,
  /^bg-\[#0/i
];
const tokens = new Set();

async function walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await walk(path);
    else if (['.astro', '.ts', '.tsx'].includes(extname(entry.name))) {
      const text = await readFile(path, 'utf8');
      for (const match of text.matchAll(/(?:class|className)\s*=\s*["'`]([^"'`]+)["'`]/g)) {
        for (const token of match[1].split(/\s+/).filter(Boolean)) {
          if (surfacePatterns.some((pattern) => pattern.test(token))) tokens.add(token);
        }
      }
    }
  }
}

await walk(sourceRootPath);
const missing = [...tokens].filter((token) => !theme.includes(`[class~='${token}']`)).sort();
if (missing.length) {
  throw new Error(`Dark surface utilities missing exact light-theme mappings:\n${missing.join('\n')}`);
}

console.log(`Design token + light-theme mapping contract passed (${Object.keys(OH_TOKENS).length} --oh-* tokens, ${tokens.size} utility mappings).`);
