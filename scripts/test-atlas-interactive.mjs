import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const origin = process.env.OCEANHUB_TEST_ORIGIN ?? 'http://127.0.0.1:4321';
const configured = process.env.OCEANHUB_TEST_BASE_URL ?? `${origin.replace(/\/+$/, '')}/OceanHub/`;
const base = new URL(configured.endsWith('/') ? configured : `${configured}/`);
base.search = '';
base.hash = '';

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  for (const slug of ['tz', 'geothermal', 'cee-ukraine']) {
    const route = new URL(`europe-atlas/${slug}/`, base).href;
    await page.goto(route, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__atlas?.ready === true, null, { timeout: 30000 });
    const state = await page.evaluate(() => {
      const atlas = window.__atlas;
      const layerVisibility = atlas.getLayerVisibility();
      const toggleable = (atlas.doc.layers ?? []).filter((layer) => layer.toggleable);
      const loading = document.getElementById('atlas-loading');
      const loadingStyle = loading ? getComputedStyle(loading) : null;
      return {
        projections: atlas.getProjections(),
        styles: atlas.getStyles(),
        settings: atlas.getSettings(),
        visibleCount: Object.values(layerVisibility).filter(Boolean).length,
        toggleableIds: toggleable.map((layer) => layer.id),
        backLink: document.querySelector('.atlas-back-link')?.getAttribute('href') ?? '',
        loadingHidden: !loading || loading.hidden || loadingStyle?.display === 'none' ||
          loadingStyle?.visibility === 'hidden' || Boolean(loadingStyle && Number(loadingStyle.opacity) === 0) ||
          !loading.textContent?.trim()
      };
    });
    assert.ok(state.projections.length >= 4, `${slug}: expected >=4 projections`);
    assert.ok(state.styles.length >= 9, `${slug}: expected >=9 styles`);
    assert.ok(state.toggleableIds.length >= 2, `${slug}: expected toggleable layers`);
    assert.equal(state.backLink, '../', `${slug}: collection back link changed`);
    assert.equal(state.loadingHidden, true, `${slug}: loading overlay still visible`);

    // Toggling a layer through the legend checkbox must change runtime visibility.
    const firstId = state.toggleableIds[0];
    const before = await page.evaluate((id) => window.__atlas.getLayerVisibility()[id], firstId);
    const checkbox = page.locator(`input[data-layer-toggle="${firstId}"]`).first();
    assert.equal(await checkbox.count(), 1, `${slug}: missing legend checkbox for ${firstId}`);
    await page.locator(`input[data-layer-toggle="${firstId}"]`).first().evaluate((element) => element.click());
    const after = await page.evaluate((id) => window.__atlas.getLayerVisibility()[id], firstId);
    assert.notEqual(after, before, `${slug}: layer toggle did not change visibility for ${firstId}`);
    await page.locator(`input[data-layer-toggle="${firstId}"]`).first().evaluate((element) => element.click());
    assert.deepEqual(errors, [], `${slug}: page errors: ${errors.join(' | ')}`);
    console.log(`PASS ${slug} interactive Atlas: ready, ${state.projections.length} projections, ${state.styles.length} styles, layer toggles`);
  }
  console.log('PASS OceanHub staged Atlas interactive regression');
} finally {
  await browser.close();
}
