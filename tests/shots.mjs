// Visual check: headless Chromium screenshots of the main screens at phone portrait,
// phone landscape and desktop sizes. Usage: node tests/shots.mjs [baseUrl] [outDir]
import { chromium } from 'playwright-core';
const base = process.argv[2] || 'http://localhost:3100';
const out = process.argv[3] || '/tmp/rq-shots';
const SIZES = { portrait: [390, 844, true], landscape: [844, 390, true], desktop: [1440, 900, false] };
const only = process.env.SIZES ? process.env.SIZES.split(',') : Object.keys(SIZES);
const browser = await chromium.launch();
const errors = [];
for (const name of only) {
  const [w, h, mobile] = SIZES[name];
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${name} console: ${m.text()}`); });
  await page.goto(base + '/?nosw=1', { waitUntil: 'load' });
  await page.waitForTimeout(2500);
  // dismiss any check-in modal
  for (let i = 0; i < 3; i++) { const b = page.locator('#modal:not([hidden]) button').first(); if (await b.count()) await b.click().catch(() => {}); await page.waitForTimeout(300); }
  await page.screenshot({ path: `${out}/${name}-title.png` });
  const steps = (process.env.STEPS || 'play').split(',');
  if (steps.includes('play')) {
    await page.evaluate(() => window.__rq.startSingle({ campaign: 1 }));
    await page.waitForTimeout(2500);
    for (let i = 0; i < 3; i++) { const b = page.locator('#modal:not([hidden]) button').first(); if (await b.count()) await b.click().catch(() => {}); await page.waitForTimeout(300); }
    await page.screenshot({ path: `${out}/${name}-level.png` });
  }
  await ctx.close();
}
await browser.close();
console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'no page errors');
