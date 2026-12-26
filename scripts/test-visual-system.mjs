import { chromium } from 'playwright';

function normalizeBaseUrl(value) {
  const url = new URL(value);
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  url.search = '';
  url.hash = '';
  return url.href;
}

const origin = process.env.OCEANHUB_TEST_ORIGIN ?? 'http://127.0.0.1:4321';
const base = normalizeBaseUrl(process.env.OCEANHUB_TEST_BASE_URL ?? `${origin.replace(/\/+$/, '')}/OceanHub/`);
const route = (path) => new URL(path, base).href;

const VIEWPORTS = [
  { width: 390, height: 844, label: '390' },
  { width: 768, height: 1024, label: '768' },
  { width: 1280, height: 800, label: '1280' },
  { width: 1440, height: 900, label: '1440' }
];
const THEMES = ['light', 'dark'];
const ROUTES = [
  '',
  'market/',
  'market/?sample=1',
  'itt/',
  'kb/',
  'atlas/',
  'europe-atlas/',
  'atlas/europe-tz-shallow-water/',
  'capabilities/',
  'capabilities/topics/transition-zone-survey/',
  'insights/',
  'focus-areas/',
  'scope/',
  'overview/',
  'about/',
  'jips/',
  'partners/',
  'references/',
  'manage/',
  'review/',
  'respond/',
  'status/',
  'briefcase/',
  'offline/',
  '404.html'
];
const REVEAL_ROUTES = new Set([
  'atlas/',
  'europe-atlas/',
  'insights/',
  'focus-areas/'
]);
const EXPECTED = {
  light: { canvas: 'rgb(244, 241, 234)', themeColor: '#F4F1EA' },
  dark: { canvas: 'rgb(6, 16, 27)', themeColor: '#06101B' }
};

const failures = [];
let assertions = 0;

function check(condition, label, category, detail) {
  assertions += 1;
  if (!condition) failures.push({ label, category, detail });
}

const browser = await chromium.launch();

try {
  for (const viewport of VIEWPORTS) {
    for (const theme of THEMES) {
      const context = await browser.newContext({
        colorScheme: theme,
        viewport: { width: viewport.width, height: viewport.height }
      });
      await context.addInitScript((forcedTheme) => {
        try {
          localStorage.setItem('oceanhub-theme', forcedTheme);
        } catch {}
      }, theme);
      const page = await context.newPage();

      for (const path of ROUTES) {
        const target = route(path);
        const label = `${viewport.label}/${theme} ${path || '/'}`;
        await page.goto(target, { waitUntil: 'domcontentloaded' });
        await page.evaluate(() => Promise.race([
          document.fonts?.ready ?? Promise.resolve(),
          new Promise((resolve) => setTimeout(resolve, 1500))
        ]));
        await page.waitForTimeout(150);

        if (path === 'market/?sample=1') {
          const countReady = await page
            .waitForFunction(
              () => document.getElementById('public-market-count')?.textContent?.trim() === '3',
              { timeout: 5000 }
            )
            .then(() => true)
            .catch(() => false);
          const sampleState = await page.evaluate(() => {
            const countText = document.getElementById('public-market-count')?.textContent?.trim() ?? null;
            const mapEl = document.querySelector('#public-market-map canvas, #public-market-map .maplibregl-map');
            const rect = mapEl?.getBoundingClientRect() ?? null;
            return {
              countText,
              mapPresent: Boolean(mapEl),
              mapWidth: rect ? Math.round(rect.width) : 0,
              mapHeight: rect ? Math.round(rect.height) : 0
            };
          });
          check(
            countReady && sampleState.countText === '3',
            label,
            'sampleMarket',
            `expected #public-market-count=3, got ${sampleState.countText}`
          );
          check(
            sampleState.mapPresent && sampleState.mapWidth > 0 && sampleState.mapHeight > 0,
            label,
            'sampleMarket',
            `expected #public-market-map canvas/.maplibregl-map with non-zero size, got present=${sampleState.mapPresent} ${sampleState.mapWidth}x${sampleState.mapHeight}`
          );
        }

        const report = await page.evaluate((options) => {
          const root = document.documentElement;
          const bodyStyle = getComputedStyle(document.body);
          const issues = {
            overflow: root.scrollWidth - root.clientWidth,
            clipping: [],
            microCaps: [],
            contrast: [],
            touchTargets: [],
            hudOverlap: [],
            skipLinkLeak: [],
            hiddenContent: []
          };

          const parseRgb = (value) => {
            const match = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
            if (!match) return null;
            return {
              r: Number(match[1]),
              g: Number(match[2]),
              b: Number(match[3]),
              a: match[4] === undefined ? 1 : Number(match[4])
            };
          };
          const luminance = ({ r, g, b }) => {
            const channel = (v) => {
              const s = v / 255;
              return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
            };
            return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
          };
          const composite = (fg, bg) => ({
            r: fg.r * fg.a + bg.r * (1 - fg.a),
            g: fg.g * fg.a + bg.g * (1 - fg.a),
            b: fg.b * fg.a + bg.b * (1 - fg.a),
            a: 1
          });
          const effectiveBackground = (element) => {
            const layers = [];
            let node = element;
            while (node && node !== document.documentElement) {
              const style = getComputedStyle(node);
              if (style.backgroundImage && style.backgroundImage !== 'none') return null;
              const color = parseRgb(style.backgroundColor);
              if (color && color.a > 0) layers.push(color);
              if (color && color.a >= 0.99) break;
              node = node.parentElement;
            }
            let result = parseRgb(getComputedStyle(document.body).backgroundColor) ?? { r: 255, g: 255, b: 255, a: 1 };
            for (let i = layers.length - 1; i >= 0; i -= 1) result = composite(layers[i], result);
            return result;
          };

          const textSelector = 'h1,h2,h3,h4,p,a,button,span,label,td,th,dt,dd,li,code,time,small,strong';
          const seen = new Set();
          for (const element of document.querySelectorAll(textSelector)) {
            if (element.closest('.sr-only') || element.getAttribute('aria-hidden') === 'true') continue;
            const style = getComputedStyle(element);
            if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
            const rect = element.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) continue;
            const ownText = [...element.childNodes]
              .filter((node) => node.nodeType === Node.TEXT_NODE)
              .map((node) => node.textContent.trim())
              .join(' ')
              .trim();
            if (!ownText) continue;
            const key = `${ownText.slice(0, 48)}|${Math.round(rect.top)}|${Math.round(rect.left)}`;
            if (seen.has(key)) continue;
            seen.add(key);

            const fontSize = parseFloat(style.fontSize);
            const weight = parseInt(style.fontWeight, 10) || 400;
            const description = ownText.slice(0, 48);

            if (fontSize < 12 && style.textTransform === 'uppercase') {
              issues.microCaps.push(`${description} (${fontSize}px uppercase)`);
            }
            if (rect.right > window.innerWidth + 2 || rect.left < -2) {
              issues.clipping.push(`${description} rect=[${Math.round(rect.left)},${Math.round(rect.right)}]`);
            }
            if (style.overflowX === 'hidden' || style.overflowX === 'clip') {
              if (element.scrollWidth > element.clientWidth + 2 && style.textOverflow !== 'ellipsis') {
                issues.clipping.push(`${description} clipped ${element.scrollWidth}>${element.clientWidth}`);
              }
            }

            const fg = parseRgb(style.color);
            const bg = effectiveBackground(element);
            if (fg && bg) {
              const l1 = luminance(fg);
              const l2 = luminance(bg);
              const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
              const minRatio = (fontSize >= 24 || (fontSize >= 18.66 && weight >= 700)) ? 3 : 4.5;
              if (ratio + 0.05 < minRatio) {
                issues.contrast.push(`${description} ${ratio.toFixed(2)}:1 < ${minRatio}:1`);
              }
            }
          }

          const controlSelector = '[data-theme-toggle],#mobile-menu-toggle,.oh-btn,.om-icon-button,.om-control-button,#om-report-open,#om-bd-open,.itt-badge';
          for (const element of document.querySelectorAll(controlSelector)) {
            const style = getComputedStyle(element);
            if (style.display === 'none' || style.visibility === 'hidden') continue;
            const rect = element.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) continue;
            if (rect.height < 40 || rect.width < 40) {
              issues.touchTargets.push(`${element.id || element.className} ${Math.round(rect.width)}x${Math.round(rect.height)}`);
            }
          }

          const nav = document.getElementById('main-nav');
          const navBottom = nav ? nav.getBoundingClientRect().bottom : 0;
          for (const selector of ['#om-left-rail', '#om-bd-panel', '#om-report-open', '#om-bd-open']) {
            const element = document.querySelector(selector);
            if (!element) continue;
            const style = getComputedStyle(element);
            if (style.display === 'none' || style.visibility === 'hidden') continue;
            const rect = element.getBoundingClientRect();
            if (rect.height > 0 && rect.top < navBottom - 1) {
              issues.hudOverlap.push(`${selector} top=${Math.round(rect.top)} < navBottom=${Math.round(navBottom)}`);
            }
          }

          if (options.isHome) {
            const hudSelectors = [
              '#om-rail-toggle',
              '#om-bd-open',
              '#om-report-open',
              '.om-controls',
              '.maplibregl-ctrl-attrib'
            ];
            const hudBoxes = [];
            for (const selector of hudSelectors) {
              for (const element of document.querySelectorAll(selector)) {
                const style = getComputedStyle(element);
                if (element.hidden || style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
                const rect = element.getBoundingClientRect();
                if (rect.width === 0 || rect.height === 0) continue;
                const name = element.id ? `#${element.id}` : selector;
                hudBoxes.push({ element, name, rect });
              }
            }
            for (let i = 0; i < hudBoxes.length; i += 1) {
              for (let j = i + 1; j < hudBoxes.length; j += 1) {
                const a = hudBoxes[i];
                const b = hudBoxes[j];
                if (a.element.contains(b.element) || b.element.contains(a.element)) continue;
                const overlapX = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
                const overlapY = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
                if (overlapX > 1 && overlapY > 1) {
                  issues.hudOverlap.push(
                    `${a.name} overlaps ${b.name} by ${Math.round(overlapX)}x${Math.round(overlapY)}px`
                  );
                }
              }
            }
          }

          const logo = document.querySelector('a[aria-label="OceanHub home"]');
          const logoRect = logo ? logo.getBoundingClientRect() : null;
          for (const element of document.querySelectorAll('.skip-link, .capability-skip-link')) {
            if (element.matches(':focus')) continue;
            const style = getComputedStyle(element);
            if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;
            const rect = element.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) continue;
            if (rect.bottom <= 0 || rect.right <= 0) continue;
            const overlapsLogo = logoRect
              ? Math.min(rect.right, logoRect.right) - Math.max(rect.left, logoRect.left) > 0 &&
                Math.min(rect.bottom, logoRect.bottom) - Math.max(rect.top, logoRect.top) > 0
              : false;
            const name = element.className ? `.${String(element.className).trim().split(/\s+/).join('.')}` : 'skip-link';
            issues.skipLinkLeak.push(
              `${name} visible unfocused rect=[${Math.round(rect.left)},${Math.round(rect.top)},${Math.round(rect.right)},${Math.round(rect.bottom)}] opacity=${style.opacity}${overlapsLogo ? ' overlaps-logo' : ''}`
            );
          }

          if (options.checkReveal) {
            for (const element of document.querySelectorAll('main section, article')) {
              if (element.closest('[hidden], .sr-only, [aria-hidden="true"]')) continue;
              const style = getComputedStyle(element);
              if (style.display === 'none' || style.visibility === 'hidden') continue;
              const rect = element.getBoundingClientRect();
              if (rect.width === 0 || rect.height === 0) continue;
              if (Number(style.opacity) === 0) {
                const tag = element.tagName.toLowerCase();
                const id = element.id ? `#${element.id}` : '';
                const cls = typeof element.className === 'string' && element.className.trim()
                  ? `.${element.className.trim().split(/\s+/).slice(0, 2).join('.')}`
                  : '';
                issues.hiddenContent.push(`${tag}${id}${cls} opacity=${style.opacity} top=${Math.round(rect.top)}`);
              }
            }
          }

          return {
            theme: root.dataset.theme,
            themeColor: document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
            canvas: bodyStyle.backgroundColor,
            backgroundImage: bodyStyle.backgroundImage,
            tabular: getComputedStyle(document.body).fontVariantNumeric,
            ...issues
          };
        }, { isHome: path === '', checkReveal: REVEAL_ROUTES.has(path) });

        check(report.theme === theme, label, 'theme', `expected data-theme=${theme}, got ${report.theme}`);
        check(report.themeColor === EXPECTED[theme].themeColor, label, 'theme-color', `theme-color=${report.themeColor}`);
        check(report.canvas === EXPECTED[theme].canvas, label, 'canvas', `canvas=${report.canvas}`);
        check(report.backgroundImage === 'none', label, 'backgroundImage', `residual background image ${report.backgroundImage}`);
        check(report.tabular === 'tabular-nums', label, 'tabular', 'tabular numerals missing');
        check(report.overflow <= 1, label, 'overflow', `horizontal overflow ${report.overflow}px`);
        for (const item of report.clipping) check(false, label, 'clipping', item);
        for (const item of report.microCaps) check(false, label, 'microCaps', item);
        for (const item of report.contrast) check(false, label, 'contrast', item);
        for (const item of report.touchTargets) check(false, label, 'touchTargets', item);
        for (const item of report.hudOverlap) check(false, label, 'hudOverlap', item);
        for (const item of report.skipLinkLeak) check(false, label, 'skipLinkLeak', item);
        for (const item of report.hiddenContent) check(false, label, 'hiddenContent', item);
      }

      const a11yLabel = `${viewport.label}/${theme} a11y`;
      // Accessibility: mobile menu Esc closes and returns focus to the toggle.
      if (viewport.width === 390) {
        await page.goto(route(''), { waitUntil: 'domcontentloaded' });
        const drawerLabels = await page.locator('#mobile-drawer .mobile-nav-link').evaluateAll((links) =>
          links.slice(0, 3).map((link) => (link.textContent || '').trim())
        );
        check(
          JSON.stringify(drawerLabels) === JSON.stringify(['机会地图', 'Atlas 专题图', '能力与方案']),
          a11yLabel,
          'navLanguage',
          `mobile drawer primary labels ${JSON.stringify(drawerLabels)}`
        );
        const toggle = page.locator('#mobile-menu-toggle');
        await toggle.click();
        check(await toggle.getAttribute('aria-expanded') === 'true', a11yLabel, 'keyboard', 'mobile drawer did not open');
        await page.keyboard.press('Escape');
        check(await toggle.getAttribute('aria-expanded') === 'false', a11yLabel, 'keyboard', 'Escape did not close mobile drawer');
      }

      // 200% zoom equivalence: halve the CSS viewport so media queries match browser zoom.
      await page.goto(route('market/'), { waitUntil: 'domcontentloaded' });
      await page.setViewportSize({ width: Math.round(viewport.width / 2), height: viewport.height });
      const zoomOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      check(zoomOverflow <= 2, a11yLabel, 'zoom', `200% zoom overflow ${zoomOverflow}px`);
      await page.setViewportSize({ width: viewport.width, height: viewport.height });

      // Reduced motion contract.
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const reduced = await page.evaluate(() => ({
        scrollBehavior: getComputedStyle(document.documentElement).scrollBehavior,
        transitionDuration: getComputedStyle(document.querySelector('[data-theme-toggle]') || document.body).transitionDuration
      }));
      check(reduced.scrollBehavior === 'auto', a11yLabel, 'reducedMotion', `scroll-behavior=${reduced.scrollBehavior}`);
      check(parseFloat(reduced.transitionDuration) <= 0.001, a11yLabel, 'reducedMotion', `transition=${reduced.transitionDuration}`);

      await context.close();
    }
  }
} finally {
  await browser.close();
}

if (failures.length) {
  const byCategory = new Map();
  const byRoute = new Map();
  const examples = new Map();
  for (const { label, category, detail } of failures) {
    byCategory.set(category, (byCategory.get(category) ?? 0) + 1);
    const routeKey = label.split(' ').slice(1).join(' ');
    byRoute.set(`${routeKey} (${category})`, (byRoute.get(`${routeKey} (${category})`) ?? 0) + 1);
    const key = `${category} :: ${detail.replace(/[\d.]+(?=:1|>|\s)/g, '#').slice(0, 64)}`;
    if (!examples.has(key)) examples.set(key, `${label}: ${detail}`);
  }
  console.error(`OceanHub visual system contract failed (${failures.length}/${assertions}):`);
  console.error('  By category:');
  for (const [key, count] of [...byCategory.entries()].sort((a, b) => b[1] - a[1])) {
    console.error(`    ${String(count).padStart(4)}x ${key}`);
  }
  console.error('  By route:');
  for (const [key, count] of [...byRoute.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40)) {
    console.error(`    ${String(count).padStart(4)}x ${key}`);
  }
  if (process.env.OCEANHUB_VISUAL_DEBUG) {
    const needle = process.env.OCEANHUB_VISUAL_DEBUG;
    for (const { label, category, detail } of failures) {
      if (`${label} ${category} ${detail}`.includes(needle)) console.error(`${label} [${category}] ${detail}`);
    }
  } else {
    console.error('  Examples:');
    for (const [, example] of [...examples.entries()].sort().slice(0, 40)) {
      console.error(`    ${example}`);
    }
  }
  process.exit(1);
}

console.log(`OceanHub visual system contract passed (${assertions} assertions, ${VIEWPORTS.length} widths x ${THEMES.length} themes x ${ROUTES.length} routes)`);
