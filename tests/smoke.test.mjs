// Browser smoke test: the game loads without errors on a phone (portrait and landscape)
// and on desktop, a level starts, and solving it brings up the win screen.
// Uses the Chromium that Playwright has cached (npx playwright install chromium if missing).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const PORT = 3200 + Math.floor(Math.random() * 500);
const BASE = `http://localhost:${PORT}`;
let server, browser;

test.before(async () => {
  server = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: String(PORT), SCORES_FILE: '/tmp/rq-test-scores.json' }, stdio: 'pipe' });
  await new Promise((ok, bad) => {
    server.stdout.on('data', (d) => String(d).includes('running') && ok());
    server.on('exit', bad);
  });
  browser = await chromium.launch();
});
test.after(async () => { await browser?.close(); server?.kill(); });

async function open(viewport, mobile) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.goto(BASE, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__rq, null, { timeout: 30000 });
  return { ctx, page, errors };
}

async function playLevel1(page) {
  await page.evaluate(() => { window.__rq.timeScale = 4; window.__rq.save.settings.autoGo = false; window.__rq.startSingle({ campaign: 1 }); });
  await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board, null, { timeout: 30000 });
  const sol = await page.evaluate(() => window.__rq.game.level.solution);
  await page.evaluate((s) => { const g = window.__rq.game; for (const c of s) window.__rq.action(g.players[0], c); window.__rq.action(g.players[0], 'GO'); }, sol);
  await page.waitForFunction(() => window.__rq.game?.players?.[0]?.state === 'won', null, { timeout: 60000 });
}

for (const [name, viewport, mobile] of [['portrait phone', { width: 390, height: 844 }, true], ['landscape phone', { width: 844, height: 390 }, true], ['desktop', { width: 1280, height: 800 }, false]]) {
  test(`${name}: loads, plays level 1 to a win, no errors`, { timeout: 180000 }, async () => {
    const { ctx, page, errors } = await open(viewport, mobile);
    // the board view and the panel both fit on screen
    await playLevel1(page);
    const fits = await page.evaluate(() => {
      const r = document.querySelector('.panel')?.getBoundingClientRect();
      return r && r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1;
    });
    assert.ok(fits, 'control panel inside the screen');
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}

test('swipe-to-draw: dragging from a gap towards the next tile lays the right pieces', { timeout: 180000 }, async () => {
  const { ctx, page, errors } = await open({ width: 900, height: 700 }, false);
  await page.evaluate(() => { window.__rq.timeScale = 4; window.__rq.save.settings.autoGo = false; window.__rq.startSingle({ campaign: 12 }); });
  await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 1.6, null, { timeout: 60000 });
  const { gaps, solution } = await page.evaluate(() => ({ gaps: window.__rq.game.level.gaps, solution: window.__rq.game.level.solution }));
  const DX = [0, 1, 0, -1], DY = [-1, 0, 1, 0];
  const turn = (h, c) => (c === 'L' ? (h + 3) % 4 : c === 'R' ? (h + 1) % 4 : h);
  for (let i = 0; i < gaps.length; i++) {
    const g = gaps[i], d = turn(g.heading, solution[i]);
    const [x0, y0] = await page.evaluate(([x, y]) => window.__rq.cellScreen(x, y), [g.x, g.y]);
    const [x1, y1] = await page.evaluate(([x, y]) => window.__rq.cellScreen(x, y), [g.x + DX[d], g.y + DY[d]]);
    await page.mouse.move(x0, y0);
    await page.mouse.down();
    await page.mouse.move(x1, y1, { steps: 6 });
    await page.mouse.up();
  }
  const choices = await page.evaluate(() => window.__rq.game.players[0].choices);
  assert.deepEqual(choices, solution);
  assert.deepEqual(errors, []);
  await ctx.close();
});
