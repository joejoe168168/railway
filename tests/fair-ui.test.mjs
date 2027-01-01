// The Funfair in a real browser: on a phone the big wheel, the merry-go-round and a popcorn box are on screen, answer
// a tap and give their stickers; the Rocket and the Dragon can be picked in the Garage once earned.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openRig } from './browser.mjs';

let rig;
before(async () => { rig = await openRig(); });
after(async () => { await rig?.close(); });
const stars = (first, n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [first + i, 3]));

test('tapping the rides and the popcorn', { timeout: 110000 }, async () => {
  const { page, errors, ctx } = await rig.page({ width: 390, height: 844, mobile: true });
  const start = async () => {
    await page.evaluate(() => { const s = window.__rq.save; Object.assign(s.settings, { autoGo: false, coach: false, unlock: true }); window.__rq.timeScale = 3; window.__rq.startSingle({ campaign: 161 }); });
    await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 1.8, null, { timeout: 40000 });
    await page.evaluate(() => { window.__rq.timeScale = 1; });
  };
  await start();
  // where a ride is on screen, or null when it is under the top bar or the panel
  const spots = (what) => page.evaluate((w) => {
    const v = window.__rq.views.find((x) => x.player), B = v.board, F = B.critters.fair, list = w === 'popcorn' ? F.popcorn.boxes.map((b) => b.pos) : [F[w].pos];
    const bottom = document.querySelector('.panel').getBoundingClientRect().top - 10;
    return list.map((q) => { const p = B.root.localToWorld(q.clone()).project(B.camera); return [v.rect.x + ((p.x + 1) / 2) * v.rect.w, v.rect.y + ((1 - p.y) / 2) * v.rect.h]; })
      .filter(([x, y]) => x > 8 && x < innerWidth - 8 && y > 70 && y < bottom);
  }, what);
  for (const [what, id] of [['wheel', 'bigwheel'], ['carousel', 'horses'], ['popcorn', 'popcorn']]) {
    const [at] = await spots(what);
    assert.ok(at, `the ${what} is on screen`);
    await page.touchscreen.tap(...at);
    await page.waitForFunction((k) => !!window.__rq.save.stickers[k], id, { timeout: 15000 });
  }
  assert.equal(await page.evaluate(() => window.__rq.game.players[0].choices.length), 0, 'no piece was placed');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('the Garage offers the Rocket and the Dragon once their worlds are half done', { timeout: 60000 }, async () => {
  const { page, errors, ctx } = await rig.page({ width: 390, height: 844, mobile: true, save: { stars: { ...stars(101, 5), ...stars(161, 4) } } });
  await page.evaluate(() => window.__rq.show('garage'));
  await page.waitForSelector('[data-engine="rocket"]');
  assert.equal(await page.locator('[data-engine="rocket"]').getAttribute('class').then((c) => c.includes('locked')), false);
  assert.equal(await page.locator('[data-engine="dragon"]').getAttribute('class').then((c) => c.includes('locked')), true);
  await page.locator('[data-engine="rocket"]').click();
  await page.waitForFunction(() => window.__rq.save.skin.engine === 'rocket');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('the Rocket and the Dragon drive through the big top to a win; Less motion keeps the rides slow', { timeout: 110000 }, async () => {
  const { page, errors, ctx } = await rig.page({ width: 390, height: 844, mobile: true, save: { stars: { ...stars(101, 5), ...stars(161, 5) }, settings: { motion: true, autoGo: false, coach: false } } });
  for (const engine of ['rocket', 'dragon']) {
    await page.evaluate((e) => { window.__rq.save.skin.engine = e; window.__rq.timeScale = 5; window.__rq.startSingle({ campaign: 163 }); }, engine);
    await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 0.5, null, { timeout: 30000 });
    if (engine === 'rocket') {
      // a tapped wheel turns a little faster, but never whirls
      const turned = await page.evaluate(() => { const w = window.__rq.game.players[0].board.critters.fair.wheel, B = window.__rq.game.players[0].board, a = w.angle, t = B.time; w.at = t; for (let i = 0; i < 60; i++) for (const f of B.critters.anims) f(t + i / 30); return Math.abs(w.angle - a); });
      assert.ok(turned > 0.1 && turned < 1.2, `the wheel turned ${turned.toFixed(2)} rad in 2 s`);
    }
    await page.evaluate(() => { const g = window.__rq.game; for (const c of g.level.solution) window.__rq.action(g.players[0], c); window.__rq.action(g.players[0], 'GO'); });
    await page.waitForFunction(() => window.__rq.game?.players?.[0]?.state === 'won', null, { timeout: 40000 });
    const r = await page.evaluate(() => { const T = window.__rq.game.players[0].board.train, d = T.parts[0].userData; return { wheels: T.wheels.length, eyes: !!d.eyes, smoke: !!d.chimney, flame: d.flame ? d.flame.scale.x !== 1 : null }; });
    assert.deepEqual(r, { wheels: 6 + 4 + 4, eyes: true, smoke: true, flame: engine === 'rocket' ? true : null });
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});
