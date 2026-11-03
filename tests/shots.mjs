// Visual check: headless Chromium screenshots at phone portrait, phone landscape and desktop.
// Usage: node tests/shots.mjs [baseUrl] [outDir]   env: SIZES=portrait,landscape  Q=high|medium|low
//        LEVEL=n (Adventure level, default 1)  SPLIT=2|3 (also shoot a split-screen race)
import { chromium } from 'playwright-core';
const base = process.argv[2] || 'http://localhost:3100';
const out = process.argv[3] || '/tmp/rq-shots';
const SIZES = { portrait: [390, 844, true], landscape: [844, 390, true], desktop: [1440, 900, false] };
const only = process.env.SIZES ? process.env.SIZES.split(',') : Object.keys(SIZES);
const level = Number(process.env.LEVEL || 1);
const browser = await chromium.launch();
const errors = [];
const dismiss = async (page) => { for (let i = 0; i < 3; i++) { const b = page.locator('#modal:not([hidden]) button').first(); if (await b.count()) await b.click().catch(() => {}); await page.waitForTimeout(200); } };
for (const name of only) {
  const [w, h, mobile] = SIZES[name];
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`${name} console: ${m.text()}`); });
  await page.goto(base + '/?q=' + (process.env.Q || 'high'), { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__rq, null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  await dismiss(page);
  await page.screenshot({ path: `${out}/${name}-title.png` });
  if (process.env.ONLY_SPLIT) { await page.evaluate((n) => { window.__rq.timeScale = 6; window.__rq.startLocal(n); }, Number(process.env.SPLIT || 2)); await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 2 && !window.__rq.game.locked, null, { timeout: 90000 }); await page.evaluate(() => { window.__rq.timeScale = 1; }); await page.screenshot({ path: `${out}/${name}-split.png` }); await ctx.close(); continue; }
  await page.evaluate((n) => { window.__rq.timeScale = 6; window.__rq.save.settings.autoGo = false; window.__rq.startSingle({ campaign: n }); }, level);
  await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 1.6, null, { timeout: 60000 });
  await dismiss(page);
  await page.evaluate(() => { window.__rq.timeScale = 1; });
  await page.screenshot({ path: `${out}/${name}-level.png` });
  await page.evaluate(() => { window.__rq.timeScale = 6; const g = window.__rq.game; for (const c of g.level.solution) window.__rq.action(g.players[0], c); window.__rq.action(g.players[0], 'GO'); });
  await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.runs?.[0]?.state === 'win', null, { timeout: 90000 });
  await page.evaluate(() => { window.__rq.timeScale = 1; });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/${name}-win.png` });
  if (process.env.SPLIT) {
    await page.evaluate((n) => { window.__rq.timeScale = 6; window.__rq.startLocal(n); }, Number(process.env.SPLIT));
    await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 2 && !window.__rq.game.locked, null, { timeout: 90000 });
    await page.evaluate(() => { window.__rq.timeScale = 1; });
    await dismiss(page);
    await page.screenshot({ path: `${out}/${name}-split.png` });
  }
  await ctx.close();
}
await browser.close();
console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'no page errors');
