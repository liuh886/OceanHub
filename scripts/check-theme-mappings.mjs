import { readdir, readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootPath = fileURLToPath(new URL('../', import.meta.url));
const sourceRootPath = fileURLToPath(new URL('../src/', import.meta.url));
const theme = await readFile(fileURLToPath(new URL('../src/styles/theme.css', import.meta.url)), 'utf8');

if (theme.includes("[class*='")) {
  throw new Error('Light-theme utility mapping must use exact class-token selectors, not substring selectors.');
}

const OH_TOKENS = {
  '--oh-bg-canvas': ['#0B141E', '#F6F9FB'],
  '--oh-bg-surface': ['#111D2B', '#FFFFFF'],
  '--oh-bg-elevated': ['#172638', '#EDF3F7'],
  '--oh-map-water': ['#0E1C2A', '#EAF2F6'],
  '--oh-border-subtle': ['#223447', '#D7E2EA'],
  '--oh-border-strong': ['#354E68', '#B5C7D4'],
  '--oh-ink-primary': ['#E6EEF5', '#142C40'],
  '--oh-ink-secondary': ['#96ACBF', '#4A6275'],
  '--oh-ink-muted': ['#8299AE', '#566D80'],
  '--oh-accent-market': ['#5B9BFF', '#1559B7'],
  '--oh-accent-vessel': ['#2EC4B6', '#00766E'],
  '--oh-accent-risk': ['#F0715A', '#A33921'],
  '--oh-accent-warn': ['#F59E0B', '#B45309']
};

const darkBlock = theme.match(/:root,\s*html\[data-theme='dark'\]\s*\{([\s\S]*?)\n\}/)?.[1];
const lightBlock = theme.match(/html\[data-theme='light'\]\s*\{([\s\S]*?)\n\}/)?.[1];
if (!darkBlock || !lightBlock) throw new Error('Design system requires explicit dark and light --oh-* token blocks.');
if (/--oh-bg-canvas:\s*#000\b/i.test(darkBlock)) throw new Error('Dark canvas must not be pure black.');

for (const [token, [darkValue, lightValue]] of Object.entries(OH_TOKENS)) {
  if (!new RegExp(`${token}:\\s*${darkValue}\\s*;`).test(darkBlock)) {
    throw new Error(`Dark token ${token} must equal ${darkValue}.`);
  }
  if (!new RegExp(`${token}:\\s*${lightValue}\\s*;`).test(lightBlock)) {
    throw new Error(`Light token ${token} must equal ${lightValue}.`);
  }
}

const surfacePatterns = [
  /^bg-slate-(?:900|950)\//,
  /^bg-(?:cyan|emerald|blue|amber)-950\//,
  /^bg-\[#0/i,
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
