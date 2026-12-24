import { chromium } from 'playwright';
import { writeFile, mkdir } from 'node:fs/promises';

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

const PROFILES = [
  {
    name: 'desktop-10mbps-70ms',
    viewport: { width: 1440, height: 900 },
    network: { offline: false, downloadThroughput: (10 * 1024 * 1024) / 8, uploadThroughput: (5 * 1024 * 1024) / 8, latency: 70 }
  },
  {
    name: 'mobile-slow-4g-1.6mbps-150ms',
    viewport: { width: 390, height: 844 },
    network: { offline: false, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8, latency: 150 }
  }
];

const browser = await chromium.launch();
const results = [];

try {
  for (const profile of PROFILES) {
    const context = await browser.newContext({ viewport: profile.viewport, colorScheme: 'light' });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', profile.network);

    const record = {
      profile: profile.name,
      viewport: `${profile.viewport.width}x${profile.viewport.height}`,
      network: {
        downloadMbps: Number(((profile.network.downloadThroughput * 8) / (1024 * 1024)).toFixed(2)),
        uploadMbps: Number(((profile.network.uploadThroughput * 8) / (1024 * 1024)).toFixed(2)),
        latencyMs: profile.network.latency
      },
      routes: {}
    };

    for (const [name, path, readySelector] of [
      ['market', 'market/', '#public-market-list'],
      ['opportunityMap', '', '#opportunity-map[data-ready="true"]'],
      ['capabilities', 'capabilities/', '#capability-search']
    ]) {
      const started = Date.now();
      await page.goto(route(path), { waitUntil: 'domcontentloaded' });
      await page.locator(readySelector).first().waitFor({ state: 'attached', timeout: 20000 });
      const interactiveMs = Date.now() - started;
      const navigation = await page.evaluate(() => {
        const entry = performance.getEntriesByType('navigation')[0];
        return {
          domInteractiveMs: Math.round(entry.domInteractive),
          domContentLoadedMs: Math.round(entry.domContentLoadedEventEnd),
          transferSizeBytes: entry.transferSize || 0
        };
      });
      record.routes[name] = { firstInteractiveMs: interactiveMs, ...navigation };
    }

    // Filter latency: public market region filter and capability library search.
    await page.goto(`${route('market/')}?sample=1`, { waitUntil: 'domcontentloaded' });
    await page.locator('#public-market-list').waitFor({ state: 'attached' });
    const initialMarketCount = await page.locator('#public-market-list [data-event-id]').count();
    record.marketFilterDataMode = 'sample=1';
    const regionOptions = await page.locator('#market-filter-region option').evaluateAll((options) =>
      options.map((option) => option.value).filter(Boolean)
    );
    const targetRegion = regionOptions[0] ?? '';
    if (targetRegion) {
      const filterStarted = Date.now();
      await page.selectOption('#market-filter-region', targetRegion);
      await page.waitForFunction(
        (expected) => {
          const cards = document.querySelectorAll('#public-market-list [data-event-id]');
          return cards.length > 0 && [...cards].every((card) => card.getAttribute('data-region') === expected);
        },
        targetRegion,
        { timeout: 10000 }
      );
      record.marketFilterLatencyMs = Date.now() - filterStarted;
    } else {
      record.marketFilterLatencyMs = 0;
    }
    record.marketEventCount = initialMarketCount;

    await page.goto(route('capabilities/'), { waitUntil: 'domcontentloaded' });
    await page.locator('#capability-search').waitFor({ state: 'visible' });
    const totalCapabilities = await page.locator('[data-capability]').count();
    const searchStarted = Date.now();
    await page.fill('#capability-search', 'seismic');
    await page.waitForFunction(
      (total) => {
        const visible = [...document.querySelectorAll('[data-capability]')].filter((card) => !card.hasAttribute('hidden'));
        return visible.length > 0 && visible.length < total && visible.every((card) => (card.getAttribute('data-search') || '').includes('seismic'));
      },
      totalCapabilities,
      { timeout: 10000 }
    );
    record.capabilitySearchLatencyMs = Date.now() - searchStarted;

    results.push(record);
    await context.close();
  }
} finally {
  await browser.close();
}

if (process.env.OCEANHUB_PERF_REPORT) {
  await mkdir('.private/visual-audit', { recursive: true });
  await writeFile(process.env.OCEANHUB_PERF_REPORT, `${JSON.stringify(results, null, 2)}\n`);
}

for (const result of results) {
  console.log(
    `${result.profile} (${result.network.downloadMbps}/${result.network.uploadMbps} Mbps, ${result.network.latencyMs}ms): ` +
    `market=${result.routes.market.firstInteractiveMs}ms, map=${result.routes.opportunityMap.firstInteractiveMs}ms, ` +
    `capabilities=${result.routes.capabilities.firstInteractiveMs}ms, marketFilter=${result.marketFilterLatencyMs}ms, ` +
    `capabilitySearch=${result.capabilitySearchLatencyMs}ms`
  );
}
