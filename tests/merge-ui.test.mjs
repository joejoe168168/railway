// Browser tests of places where two parts of the game meet: a shared link left while it loads, the steering
// buttons of Long Train held down, a daily puzzle that runs past midnight.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { openRig } from './browser.mjs';

let rig;
before(async () => { rig = await openRig(); });
after(() => rig?.close());
const until = (page, phase, stage) => page.waitForFunction(([f, n]) => { const s = window.__rq.arcade.game.state; return s.phase === f && s.run.stage === n; }, [phase, stage], { timeout: 60000 });
/** The taps of the best route, as cell numbers. */
const bestTaps = (page) => page.evaluate(async () => {
  const T = await import('/js/arcade/twist-core.js'), { puzzle: p, play } = window.__rq.arcade.game.state, out = [];
  for (const { i, a, b } of T.solve(p, play.rot).line) if (a >= 0 && b >= 0) for (let n = T.turnsFor(p.cells[i].k, play.rot[i], a, b); n > 0; n--) out.push(i);
  return out;
});

test('a shared link that is left while it loads does not throw away the level that was started meanwhile', { timeout: 120000 }, async () => {
  const { page, errors, ctx } = await rig.page({ width: 480, height: 360, query: '?q=low' });
  let open;
  const held = new Promise((r) => { open = r; });
  await ctx.route('**/js/arcade/builder.js', async (r) => { await held; await r.continue(); });
  await page.goto(rig.base + '/?q=low&track=AAAA', { waitUntil: 'commit' });
  await page.waitForFunction(() => !!window.__rq, null, { timeout: 60000 });
  await page.evaluate(() => { window.__rq.goMenu(); window.__rq.startSingle({ campaign: 1 }); });
  await page.waitForFunction(() => window.__rq.game?.players[0].board.time > 0.2, null, { timeout: 60000 });
  open();
  await page.waitForTimeout(2500);
  const s = await page.evaluate(() => ({ arcade: !!window.__rq.arcade, on: window.__rq.game.players[0].board.root.parent !== null, t: window.__rq.game.players[0].board.time }));
  assert.equal(s.arcade, false);
  await page.waitForFunction((t) => window.__rq.game.players[0].board.time > t, s.t, { timeout: 30000 }); // still alive and drawn
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Long Train: a steering button held down turns once', { timeout: 120000 }, async () => {
  const { page, errors, ctx } = await rig.page({ width: 390, height: 640, mobile: true, query: '?q=low' }); // (the buttons are for touch screens)
  await rig.arcade(page, 'snake');
  await page.evaluate(() => { window.__rq.timeScale = 0.02; }); // the train hardly moves: it cannot reach a wall meanwhile
  const steer = page.locator('.arcade-panel [data-a="LEFT"]'), box = await steer.boundingBox();
  const heading = () => page.evaluate(() => { const g = window.__rq.arcade.game.core; return g.queue.at(-1) ?? g.cells[0].out; }), h0 = await heading();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(1100);
  const held = await heading();
  await page.mouse.up();
  await page.waitForTimeout(200);
  assert.equal(held, (h0 + 3) % 4, 'left, as soon as the finger is down');
  assert.equal(await heading(), held, 'and not again when it is lifted');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Track Twist: a daily puzzle finished after midnight counts for the day it was started', { timeout: 120000 }, async () => {
  const { page, errors, ctx } = await rig.page({ width: 480, height: 640, query: '?q=low' });
  const day = await page.evaluate(() => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); });
  await rig.arcade(page, 'twist', { mode: 'daily' });
  await page.evaluate(() => {
    window.__rq.timeScale = 8;
    const D = Date, later = 86400000; // midnight passes
    window.Date = class extends D { constructor(...a) { if (a.length) super(...a); else super(D.now() + later); } static now() { return D.now() + later; } };
  });
  for (let stage = 0; stage < 3; stage++) {
    await until(page, 'play', stage);
    const list = await bestTaps(page);
    await page.evaluate((taps) => { const g = window.__rq.arcade.game, { w } = g.state.puzzle; for (const i of taps) g.pointer('down', { cell: { x: i % w, y: Math.floor(i / w) }, ndc: [0, 0] }); }, list);
  }
  await page.waitForSelector('#modal:not([hidden]) .rush-score', { timeout: 60000 });
  const got = await page.evaluate(() => window.__rq.save.arcade.twist.daily);
  assert.equal(got?.date, day);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Super mode: every player gets the whole look at the map that Settings promises', { timeout: 120000 }, async () => {
  const { page, errors, ctx } = await rig.page({ width: 480, height: 360, query: '?q=low' });
  for (const [sec, n] of [[5, 1], [3, 2]]) {
    const look = await page.evaluate(([s, players]) => new Promise((ok) => {
      const rq = window.__rq;
      rq.save.settings.superSec = s; rq.save.settings.coach = false;
      if (players === 1) rq.startSingle({ campaign: 12 }); else rq.startLocal(players);
      const id = setInterval(() => { const l = rq.game.players.map((p) => p.peekLeft); if (l.every((v) => v !== undefined)) { clearInterval(id); ok(l); } }, 1);
    }), [sec, n]);
    assert.equal(look.length, n);
    assert.ok(look.every((v) => v === look[0] && v >= sec - 1), `${sec} s for ${n}: ${look}`);
    await page.evaluate(() => window.__rq.goMenu());
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});
