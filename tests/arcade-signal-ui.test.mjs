// Signal Box in a real browser: taps and keys flip switches, trains are drawn, a stage change swaps the board, a lost game pays out.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openRig } from './browser.mjs';

let rig;
after(() => rig?.close());

test('Signal Box: tap a signal, use the keys, finish a stage, lose the game', { timeout: 90000 }, async () => {
  rig = await openRig();
  const { page, errors } = await rig.page({ width: 390, height: 640, mobile: true });
  await rig.arcade(page, 'signal', { seed: 5, stage: 2 });
  // play faster than drawing: step the rules and the board by hand
  await page.evaluate(() => {
    const g = window.__rq.arcade.game, c = g.core;
    window.sb = { g, c, run(stop, right) {
      for (let k = 0; k < 6000 && !stop(); k++) {
        g.update(1 / 30); g.board.update(1 / 30);
        c.switches.forEach((b, i) => { const w = c.wanted(i); if (w && (w.b === b) !== right) c.flip(i); });
      }
      return stop();
    } };
  });
  // every switch answers a tap on its own plate, and every plate is a big target
  await page.evaluate(() => { window.sb.run(() => window.sb.c.phase === 'play', true); return new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(ok)))); }); // the fly-in is over
  const taps = await page.evaluate(() => {
    const { c, g } = window.sb, one = window.__rq.cellScreen(0, 0), two = window.__rq.cellScreen(1, 0);
    return { cell: two[0] - one[0], left: g.world.stations.length, spots: c.layout.junctions.map((j) => window.__rq.cellScreen(j.x, j.y)) };
  });
  assert.ok(taps.cell * 2 >= 44, 'a switch answers one cell to every side of its middle');
  for (const [i, [x, y]] of taps.spots.entries()) {
    const before = await page.evaluate((j) => window.sb.c.switches[j], i);
    await page.touchscreen.tap(x + taps.cell * 0.6, y);
    await page.waitForFunction(([j, b]) => window.sb.c.switches[j] !== b, [i, before]);
  }
  const b1 = await page.evaluate(() => window.sb.c.switches[1]);
  await page.keyboard.press('Digit2');
  await page.keyboard.press('ArrowRight'); // from 2 round to 1
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => window.sb.c.switches[1]), 1 - b1);
  await page.waitForFunction(() => window.sb.g.world.ring.visible); // (drawn with the next frame)
  // the whole stage, then the next world with one more station
  assert.ok(await page.evaluate(() => window.sb.run(() => window.sb.c.trains.length >= 2, true)));
  assert.ok(await page.evaluate(() => { let n = 0; window.sb.g.world.group.traverse((o) => { if (o.isSprite && o.visible) n++; }); return n > 6; }));
  const old = await page.evaluate(() => { window.sb.was = window.sb.g.board; return window.sb.run(() => window.sb.c.stage === 3 && window.sb.c.trains.length === 1, true); });
  assert.ok(old);
  assert.deepEqual(await page.evaluate(() => [window.sb.g.board !== window.sb.was, window.__rq.arcade.view.board === window.sb.g.board, window.sb.g.world.stations.length, window.sb.c.wrong]), [true, true, 4, 0]);
  // the top bar holds every chip on a phone, also with a long streak and a three-figure score
  for (const width of [390, 360, 320]) {
    await page.setViewportSize({ width, height: 640 });
    const right = await page.evaluate(() => {
      const { c, g } = window.sb, was = [c.streak, c.delivered];
      Object.assign(c, { streak: 24, delivered: 128 });
      g.start(); // redraws the chips
      const r = Math.max(...[...document.querySelectorAll('#topbar *')].map((e) => e.getBoundingClientRect().right));
      [c.streak, c.delivered] = was;
      g.start();
      return Math.round(r);
    });
    assert.ok(right <= width, `the top bar fits ${width} px: ${right}`);
  }
  // now send everything the wrong way
  assert.ok(await page.evaluate(() => window.sb.run(() => window.__rq.arcade.finished, false)));
  await page.waitForSelector('#modal:not([hidden]) .rush-score');
  const end = await page.evaluate(() => ({ score: Number(document.querySelector('.rush-score').textContent), delivered: window.sb.c.delivered, best: window.__rq.save.arcade.signal.best, coins: document.querySelector('.coins-won')?.textContent }));
  assert.equal(end.score, end.delivered);
  assert.equal(end.best, end.delivered);
  assert.match(end.coins, /\d/);
  assert.deepEqual(errors, []);
});
