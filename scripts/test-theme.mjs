import { chromium } from 'playwright';

function normalizeBaseUrl(value) {
  const url = new URL(value);
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  url.search = '';
  url.hash = '';
  return url.href;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const origin = process.env.OCEANHUB_TEST_ORIGIN ?? 'http://127.0.0.1:4321';
const base = normalizeBaseUrl(process.env.OCEANHUB_TEST_BASE_URL ?? `${origin.replace(/\/+$/, '')}/OceanHub/`);
const scopeUrl = new URL('scope/', base).href;
const overviewUrl = new URL('overview/', base).href;

const browser = await chromium.launch();

try {
  const lightContext = await browser.newContext({ colorScheme: 'light', viewport: { width: 1280, height: 800 } });
  const page = await lightContext.newPage();
  await page.addInitScript(() => {
    window.__oceanhubThemeEvents = [];
    window.addEventListener('oceanhub:theme-change', (event) => window.__oceanhubThemeEvents.push(event.detail?.theme));
  });
  await page.goto(overviewUrl, { waitUntil: 'networkidle' });

  assert(await page.evaluate(() => document.documentElement.dataset.theme) === 'light', 'First visit did not default to Chart Shoal light theme.');
  assert(await page.evaluate(() => localStorage.getItem('oceanhub-theme')) === null, 'Default theme was incorrectly persisted as an explicit user choice.');
  assert(await page.locator('meta[name="theme-color"]').getAttribute('content') === '#F4F1EA', 'Light theme did not update the browser theme-color.');
  assert(await page.evaluate(() => document.documentElement.dataset.themeStorageKey === 'oceanhub-theme'), 'Anti-FOUC theme storage key is missing.');

  const lightBody = await page.evaluate(() => {
    const style = getComputedStyle(document.body);
    return { backgroundColor: style.backgroundColor, backgroundImage: style.backgroundImage };
  });
  const lightHeading = await page.locator('h1').first().evaluate((element) => getComputedStyle(element).color);
  assert(lightBody.backgroundColor === 'rgb(244, 241, 234)', `Light canvas color is incorrect: ${lightBody.backgroundColor}`);
  assert(lightBody.backgroundImage === 'none', `Light canvas must not rely on a background image: ${lightBody.backgroundImage}`);
  assert(lightHeading === 'rgb(27, 36, 48)', `Light heading contrast is incorrect: ${lightHeading}`);
  assert(await page.evaluate(() => getComputedStyle(document.body).fontVariantNumeric) === 'tabular-nums', 'Tabular numerals are not enabled.');

  const desktopToggle = page.locator('[data-theme-toggle][data-theme-variant="icon"]');
  assert(await desktopToggle.getAttribute('aria-label') === 'Switch to dark theme', 'Theme toggle did not expose the next dark-theme action.');
  await desktopToggle.click();

  assert(await page.evaluate(() => document.documentElement.dataset.theme) === 'dark', 'Desktop theme toggle did not switch to dark.');
  assert(await page.evaluate(() => localStorage.getItem('oceanhub-theme')) === 'dark', 'Dark preference was not persisted.');
  assert(await page.locator('meta[name="theme-color"]').getAttribute('content') === '#06101B', 'Dark theme did not restore the browser theme-color.');
  assert(await page.evaluate(() => window.__oceanhubThemeEvents.includes('dark')), 'Theme toggle did not dispatch oceanhub:theme-change.');
  const darkBody = await page.evaluate(() => {
    const style = getComputedStyle(document.body);
    return { backgroundColor: style.backgroundColor, backgroundImage: style.backgroundImage };
  });
  assert(darkBody.backgroundColor === 'rgb(6, 16, 27)', `Dark canvas color is incorrect: ${darkBody.backgroundColor}`);
  assert(darkBody.backgroundImage === 'none', `Dark canvas must not rely on a background image: ${darkBody.backgroundImage}`);

  await page.goto(scopeUrl, { waitUntil: 'networkidle' });
  assert(await page.evaluate(() => document.documentElement.dataset.theme) === 'dark', 'Theme preference did not persist across navigation.');
  assert(await page.locator('[data-theme-toggle][data-theme-variant="icon"]').getAttribute('aria-label') === 'Switch to light theme', 'Dark page toggle did not expose the next light-theme action.');

  await page.locator('[data-theme-toggle][data-theme-variant="icon"]').click();
  assert(await page.evaluate(() => localStorage.getItem('oceanhub-theme')) === 'light', 'Light preference was not persisted after explicit toggle.');
  await page.reload({ waitUntil: 'networkidle' });
  assert(await page.evaluate(() => document.documentElement.dataset.theme) === 'light', 'Explicit light preference did not survive reload.');

  const scoper = page.locator('#decision-scoper-root');
  await scoper.waitFor();
  const scoperSurface = await scoper.evaluate((element) => {
    const style = getComputedStyle(element);
    return { backgroundColor: style.backgroundColor, backgroundImage: style.backgroundImage };
  });
  const scoperSelectBackground = await page.locator('#scoper-stage').evaluate((element) => getComputedStyle(element).backgroundColor);
  assert(scoperSurface.backgroundColor === 'rgb(255, 255, 255)', `Decision Scoper did not translate to a light surface: ${scoperSurface.backgroundColor}`);
  assert(scoperSurface.backgroundImage === 'none', `Decision Scoper light surface must not be an inverted gradient: ${scoperSurface.backgroundImage}`);
  assert(scoperSelectBackground === 'rgb(255, 255, 255)', `Decision Scoper form control did not translate to a light surface: ${scoperSelectBackground}`);

  await lightContext.close();

  const mobileContext = await browser.newContext({ colorScheme: 'dark', viewport: { width: 390, height: 844 } });
  const mobilePage = await mobileContext.newPage();
  await mobilePage.goto(overviewUrl, { waitUntil: 'networkidle' });
  await mobilePage.locator('#mobile-menu-toggle').click();
  const mobileToggle = mobilePage.locator('[data-theme-toggle][data-theme-variant="row"]');
  await mobileToggle.waitFor({ state: 'visible' });
  // First visit defaults to light even under dark OS preference.
  assert(await mobileToggle.getAttribute('aria-label') === 'Switch to dark theme', 'Mobile theme control does not match default light theme semantics.');
  await mobileToggle.click();
  assert(await mobilePage.evaluate(() => document.documentElement.dataset.theme) === 'dark', 'Mobile theme control did not switch to dark.');
  const overflow = await mobilePage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert(overflow <= 1, `Theme controls introduced horizontal mobile overflow: ${overflow}px`);
  await mobileContext.close();

  console.log(`OceanHub light/dark design-token contract passed against ${base}`);
} finally {
  await browser.close();
}
