// Long Train in a real browser: every way of steering turns the train exactly once, the station leads to a new
// world, and a crash ends in the result window. The rules themselves are tested in arcade-snake.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openRig } from './browser.mjs';

test('Long Train: steering, the station and the end of a game', { timeout: 120000 }, async () => {
  const rig = await openRig();
  try {
    const { page, errors } = await rig.page({ width: 390, height: 700, mobile: true });
    await rig.arcade(page, 'snake', { seed: 4 });
    // hold the train still in the middle of the board, heading up; turns are still taken
    const reset = () => page.evaluate(() => {
      const g = window.__rq.arcade.game.core;
      Object.assign(g, { hold: 1e9, queue: [], prog: 0.1, station: null, tunnel: null, rocks: [] });
      Object.assign(g.cells[0], { x: 4, y: 6, h: 0, out: 0 });
    });
    const plan = () => page.evaluate(() => { const g = window.__rq.arcade.game.core; return [g.cells[0].out, ...g.queue]; });
    const check = async (what, act, want) => { await reset(); await act(); assert.deepEqual(await plan(), want, what); };
    await check('arrow key points where to go', () => page.keyboard.press('ArrowRight'), [1]);
    await check('pointing back does nothing', () => page.keyboard.press('ArrowDown'), [0]);
    await check('two quick keys', async () => { await page.keyboard.press('KeyA'); await page.keyboard.press('KeyS'); }, [3, 2]);
    await check('spoken left, twice', () => page.evaluate(() => { window.__rq.arcade.action('L'); window.__rq.arcade.action('L'); }), [3, 2]);
    await check('the right button turns once', () => page.tap('.arcade-panel [data-a="RIGHT"]'), [1]);
    const [x, y] = await page.evaluate(() => window.__rq.cellScreen(4, 6));
    await check('one swipe with two turns', async () => {
      await page.mouse.move(x, y); await page.mouse.down();
      await page.mouse.move(x - 45, y - 3, { steps: 3 }); await page.mouse.move(x - 48, y + 50, { steps: 3 });
      await page.mouse.up();
    }, [3, 2]);
    await check('a tap beside the train', () => page.touchscreen.tap(x + 70, y), [1]);
    const box = await page.locator('.arcade-panel [data-a="LEFT"]').boundingBox();
    assert.ok(box.width >= 44 && box.height >= 44 && box.x >= 0);

    // through the station with three wagons: a new board, and the game goes on
    const after = await page.evaluate(() => {
      const G = window.__rq.arcade.game, g = G.core, before = G.board;
      Object.assign(g, { hold: 0, queue: [], prog: 0.1, wagons: [1, 2, 3], pending: [], station: { id: 5000, x: 4, y: 4 } });
      g.cells = [6, 7, 8, 9].map((yy, i) => ({ id: 6000 - i, x: 4, y: yy, h: 0, out: 0 }));
      for (let i = 0; i < 200 && !g.world; i++) G.update(1 / 30);
      return { world: g.world, wagons: g.wagons.length, delivered: g.delivered, swapped: G.board !== before && window.__rq.arcade.view.board === G.board };
    });
    assert.deepEqual(after, { world: 1, wagons: 0, delivered: 3, swapped: true });

    // no bumper left, straight into the edge: the pile-up, then the result window
    await page.evaluate(() => {
      const a = window.__rq.arcade, g = a.game.core;
      Object.assign(g, { bumper: 0, score: 7, hold: 0, queue: [], rocks: [] });
      for (let i = 0; i < 400 && !a.finished; i++) a.tick(1 / 30);
    });
    await page.waitForSelector('#modal:not([hidden]) .rush-score');
    assert.match(await page.textContent('#modal'), /Off the edge/);
    assert.equal(await page.textContent('#modal .rush-score'), await page.evaluate(() => String(window.__rq.save.arcade.snake.best)));
    assert.deepEqual(errors, []);
  } finally { await rig.close(); }
});
