// Endless Express in a real browser: every way of laying track lays exactly the piece it should, a pause stops the
// train, and a crash ends in the result window. The rules themselves are tested in arcade-endless.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openRig } from './browser.mjs';

test('Endless Express: laying track, pausing and the end of a run', { timeout: 120000 }, async () => {
  const rig = await openRig();
  try {
    const { page, errors } = await rig.page({ width: 390, height: 700, mobile: true });
    await rig.arcade(page, 'endless', { seed: 4 });
    // bare land, and the train stands still; the camera is where it will stay (no fly-in)
    await page.evaluate(() => {
      const G = window.__rq.arcade.game, g = G.core;
      for (const row of g.rows.values()) for (const c of row.cells) Object.assign(c, { block: null, st: 0, coin: false, item: null });
      g.stations.clear();
      g.drive = g.step; g.step = () => {};
      G.board.time = 2;
    });
    const cursor = () => page.evaluate(() => { const { x, r, h } = window.__rq.arcade.game.core.cursor; return [x, r, h]; });
    const reset = () => page.evaluate(() => { const g = window.__rq.arcade.game.core; while (g.path.length > 8) g.undo(); g.events.length = 0; for (let i = 0; i < 40; i++) window.__rq.arcade.game.board.draw(0.05); });
    // where a tile near the cursor is on the screen
    const at = (dx, dr) => page.evaluate(([x, r]) => {
      const { board, core } = window.__rq.arcade.game, p = board.camTarget.clone().set((core.cursor.x + x - 3) * 2, 0, board.tileZ(core.cursor.r + r)).project(board.camera);
      return [(p.x + 1) / 2 * innerWidth, (1 - p.y) / 2 * innerHeight];
    }, [dx, dr]);
    const check = async (what, act, want) => { await reset(); assert.deepEqual(await cursor(), [3, 5, 0]); await act(); assert.deepEqual(await cursor(), want, what); };

    await check('arrow keys, as the driver sees it', async () => { await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowLeft'); }, [5, 6, 0]);
    await check('down takes the last piece back', async () => { await page.keyboard.press('KeyD'); await page.keyboard.press('KeyD'); await page.keyboard.press('ArrowDown'); }, [4, 5, 1]);
    await check('spoken left', () => page.evaluate(() => window.__rq.arcade.action('L')), [2, 5, 3]);
    await check('the right button lays one piece', () => page.tap('.ee-panel [data-a="R"]'), [4, 5, 1]);
    await check('a key straight after a press that never became a click', async () => {
      const b = await page.locator('.ee-panel [data-a="S"]').boundingBox();
      await page.mouse.move(b.x + 20, b.y + 20); await page.mouse.down(); await page.mouse.move(b.x + 20, b.y - 200); await page.mouse.up();
      await page.keyboard.press('ArrowUp');
    }, [3, 7, 0]);
    await check('a tap on the tile beside the cursor', async () => page.touchscreen.tap(...await at(-1, 0)), [2, 5, 3]);
    await check('a tap on the cursor goes straight on', async () => page.touchscreen.tap(...await at(0, 0)), [3, 6, 0]);
    await check('drawing with a finger: up, up, right', async () => {
      const way = [await at(0, 0), await at(0, 1), await at(0, 2), await at(1, 2)];
      await page.mouse.move(...way[0]); await page.mouse.down();
      for (const p of way.slice(1)) await page.mouse.move(...p, { steps: 4 });
      await page.mouse.up();
    }, [4, 7, 1]);
    await check('a swipe far from the cursor', async () => {
      const a = await at(0, 0), b = await at(1, 0), [x, y] = await at(0, -5), l = Math.hypot(b[0] - a[0], b[1] - a[1]) / 50;
      await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + (b[0] - a[0]) / l, y + (b[1] - a[1]) / l, { steps: 2 }); await page.mouse.up();
    }, [4, 5, 1]);
    for (const a of ['L', 'S', 'R', 'UNDO', 'GO']) {
      const b = await page.locator(`.ee-panel [data-a="${a}"]`).boundingBox();
      assert.ok(b.width >= 44 && b.height >= 44 && b.x >= 0 && b.x + b.width <= 390 && b.y + b.height <= 700, `${a} ${JSON.stringify(b)}`);
    }

    // a pause stops the train
    await reset();
    await page.evaluate(() => { const g = window.__rq.arcade.game.core; g.step = g.drive; });
    await page.waitForFunction(() => window.__rq.arcade.game.core.time > 0);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#modal:not([hidden])');
    const still = await page.evaluate(async () => {
      const g = window.__rq.arcade.game.core, t0 = g.time;
      for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
      return g.time === t0 && g.place('S') === 'ok' && g.undo(); // (the rules themselves are fine)
    });
    assert.equal(still, true);
    await page.evaluate(() => window.__rq.hideModal());

    // through 60 rows into the next world, then no more track: the crash and the result window
    const far = await page.evaluate(() => {
      const G = window.__rq.arcade.game, g = G.core;
      while (g.maxTrainRow < 40 && g.phase === 'run') { while (g.lead < 7 && g.place(g.hint()) === 'ok'); G.update(0.05); }
      return { phase: g.phase, theme: G.board.level.theme, want: g.biomes[1], mult: g.mult > 1 };
    });
    assert.deepEqual(far, { phase: 'run', theme: far.want, want: far.want, mult: true });
    await page.evaluate(() => { const a = window.__rq.arcade; a.game.core.power.shield = 0; for (let i = 0; i < 2000 && !a.finished; i++) { a.game.core.power.shield = 0; a.tick(0.05); } });
    await page.waitForSelector('#modal:not([hidden]) .rush-score');
    const { shown, best, score } = await page.evaluate(() => ({ shown: document.querySelector('#modal .rush-score').textContent, best: window.__rq.save.arcade.endless.best, score: window.__rq.arcade.game.core.score }));
    assert.equal(shown, String(best));
    assert.equal(best, score);
    await page.evaluate(() => window.__rq.goMenu('arcade'));
    assert.equal(await page.locator('.ee-hud, .ee-panel').count(), 0);
    assert.deepEqual(errors, []);
  } finally { await rig.close(); }
});
