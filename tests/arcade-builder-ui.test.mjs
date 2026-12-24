// Track Builder in a real browser: draw with the mouse, hide a piece, play and win; open a shared link, a good and a bad one.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openRig } from './browser.mjs';
import { decode, encode, newTrack, surprise, toLevel } from '../public/js/arcade/builder-core.js';

let rig;
before(async () => { rig = await openRig(); });
after(() => rig?.close());
const SIZE = { width: 640, height: 400 };
const act = (page, a) => page.evaluate((x) => window.__rq.arcade.action(x), a);
const draft = async (page) => decode(await page.evaluate(() => window.__rq.save.arcade.builder.draft.code)).t;
/** Wait for an element without waiting for a drawn frame: the first one of a new board takes ~10 s without a graphics card. */
const seen = (page, sel) => page.waitForFunction((q) => !!document.querySelector(q), sel, { polling: 100, timeout: 40000 });
async function drag(page, cells) {
  const pts = await page.evaluate((list) => list.map(([x, y]) => window.__rq.cellScreen(x, y)), cells);
  await page.mouse.move(...pts[0]);
  await page.mouse.down();
  for (const p of pts.slice(1)) await page.mouse.move(...p, { steps: 5 });
  await page.mouse.up();
}

test('draw a track by dragging, hide a piece, play it and win', { timeout: 120000 }, async () => {
  const { page, errors, ctx } = await rig.page({ ...SIZE, query: '?q=low' });
  await rig.arcade(page, 'builder');
  await drag(page, [[-1, 3], [3, 3], [3, 1], [7, 1]]);
  let t = await draft(page);
  assert.equal(t.path.length, 9);
  assert.equal(t.exit, 1, 'off the right edge: GOAL');
  await page.click('[data-a="tool-hide"]');
  await drag(page, [[3, 3], [3, 3]]);
  t = await draft(page);
  assert.deepEqual(t.gaps, [24]);
  await page.click('[data-a="UNDO"]');
  assert.equal((await draft(page)).gaps.length, 0);
  await page.click('[data-a="REDO"]');
  await page.click('[data-a="PLAY"]');
  await page.evaluate(() => { window.__rq.timeScale = 12; });
  const coins = await page.evaluate(() => window.__rq.save.coins);
  // the wrong piece crashes and the board is cleared; the right one wins
  await page.click('[data-a="R"]');
  await page.click('[data-a="GO"]');
  await seen(page, '[data-a="L"]:not([disabled])');
  await page.click('[data-a="L"]');
  await page.click('[data-a="GO"]');
  await seen(page, '#modal:not([hidden]) .stars');
  const s = await page.evaluate(() => ({ coins: window.__rq.save.coins, tally: window.__rq.save.tally.arcade, plays: window.__rq.save.arcade.builder.plays, on: document.querySelectorAll('.stars .on').length }));
  assert.ok(s.coins >= coins + 3);
  assert.ok(s.tally.includes('builder'));
  assert.equal(s.plays, 1);
  assert.equal(s.on, 2, 'one crash: two stars');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('a shared link opens the puzzle; a broken one says so and lets you build', { timeout: 120000 }, async () => {
  const t = { ...surprise(newTrack({ w: 6, h: 6 }), 5), name: 'Loop & co', by: 'Mia' }, code = encode(t);
  const { page, errors, ctx } = await rig.page({ ...SIZE, query: `?q=low&track=${code}` });
  await page.waitForFunction(() => window.__rq.arcade?.started, null, { polling: 100, timeout: 40000 });
  assert.equal(await page.evaluate(() => location.search), '?q=low');
  assert.match(await page.textContent('.bld-by'), /Made by Mia/);
  assert.match(await page.textContent('#tb-level'), /Loop & co/);
  await page.evaluate(() => { window.__rq.timeScale = 12; });
  for (const c of toLevel(t).solution) await act(page, c);
  await act(page, 'GO');
  await seen(page, '#modal:not([hidden]) .stars');
  assert.match(await page.textContent('#modal-body'), /Made by Mia/);
  await page.goto(`${rig.base}/?q=low&track=${code.slice(0, 20)}`, { waitUntil: 'load' });
  await seen(page, '#modal:not([hidden])');
  assert.match(await page.textContent('#modal-body'), /can’t be opened/);
  await page.evaluate(() => document.querySelector('#modal-btns button').click());
  assert.ok(await page.evaluate(() => document.querySelector('#modal').hidden && !!document.querySelector('[data-a="tool-draw"]')), 'the drawing table is ready behind it');
  assert.deepEqual(errors, []);
  await ctx.close();
});
