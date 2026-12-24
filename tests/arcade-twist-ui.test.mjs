// Track Twist in the browser: tap and key turns, undo, the drive, saving, the last stage and the result window.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openRig } from './browser.mjs';

let rig;
before(async () => { rig = await openRig(); });
after(async () => { await rig?.close(); });

const state = (page) => page.evaluate(() => { const s = window.__rq.arcade.game.state; return { phase: s.phase, stage: s.run.stage, taps: s.play.taps, lit: s.shown, line: s.line.line.length, joined: s.line.joined, w: s.puzzle.w, h: s.puzzle.h, cursor: s.cursor, rot: s.play.rot.join('') }; });
const until = (page, phase) => page.waitForFunction((f) => window.__rq.arcade.game.state.phase === f, phase);
/** The taps of the best route, as cell numbers. */
const bestTaps = (page) => page.evaluate(async () => {
  const T = await import('/js/arcade/twist-core.js'), { puzzle: p, play } = window.__rq.arcade.game.state, out = [];
  for (const { i, a, b } of T.solve(p, play.rot).line) if (a >= 0 && b >= 0) for (let n = T.turnsFor(p.cells[i].k, play.rot[i], a, b); n > 0; n--) out.push(i);
  return out;
});
const seen = { tap: 1, star: 1, lock: 1, rock: 1, cross: 1, tunnel: 1 };

test('a stage by touch and keys: turns, undo, turning the phone, the drive, the next stage', async () => {
  const { page, errors } = await rig.page({ width: 390, height: 640, mobile: true, save: { arcade: { twist: { best: 0, plays: 0 } } } });
  await rig.arcade(page, 'twist', { seed: 5 });
  await page.evaluate(() => { window.__rq.timeScale = 4; });
  await until(page, 'play');
  await page.waitForFunction(() => window.__rq.arcade.game.board.time > 1.7); // the camera has landed
  const s0 = await state(page);
  assert.deepEqual([s0.w, s0.h, s0.taps, s0.joined], [4, 4, 0, false], 'stage 1 stands upright on a phone');
  const taps = await bestTaps(page);
  const [x, y] = await page.evaluate((i) => window.__rq.cellScreen(i % 4, Math.floor(i / 4)), taps[0]);
  await page.touchscreen.tap(x, y);
  assert.equal((await state(page)).taps, 1, 'a tap on the tile turns it');
  await page.click('.arcade-panel [data-a="BACK"]');
  const s1 = await state(page);
  assert.deepEqual([s1.taps, s1.rot], [0, s0.rot], 'undo');
  // a long label (as in another language) keeps both buttons side by side, big enough for a finger
  const [b1, b2] = await page.$$eval('.arcade-panel .pbtn', (l) => { l[1].querySelector('small').textContent = '一個很長的提示 −50'; return l.map((b) => { const r = b.getBoundingClientRect(); return [r.top, r.width, r.height]; }); });
  assert.ok(b1[0] === b2[0] && Math.min(b1[1], b1[2], b2[1], b2[2]) >= 44, JSON.stringify([b1, b2]));
  // the phone is turned: the same puzzle, lying down
  await page.setViewportSize({ width: 640, height: 390 });
  await page.waitForFunction(() => window.__rq.arcade.game.state.puzzle.flipped);
  // the rest with the keyboard: walk the cursor to each tile and press Space
  const list = await bestTaps(page);
  assert.equal(list.length, taps.length);
  await page.keyboard.press('ArrowUp'); // shows the cursor
  let { cursor } = await state(page);
  const walk = async (to) => {
    const dx = (to % 4) - (cursor % 4), dy = Math.floor(to / 4) - Math.floor(cursor / 4);
    for (let k = Math.abs(dx); k > 0; k--) await page.keyboard.press(dx > 0 ? 'ArrowRight' : 'ArrowLeft');
    for (let k = Math.abs(dy); k > 0; k--) await page.keyboard.press(dy > 0 ? 'ArrowDown' : 'ArrowUp');
    cursor = to;
  };
  for (const i of list) { await walk(i); await page.keyboard.press('Space'); }
  assert.equal((await state(page)).joined, true);
  await page.waitForFunction(() => window.__rq.arcade.game.state.phase === 'drive'); // by itself
  assert.equal((await state(page)).lit, (await state(page)).line, 'the whole line is lit');
  await page.waitForFunction(() => window.__rq.arcade.game.state.phase === 'play' && window.__rq.arcade.game.state.run.stage === 1);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('railquest.v1')).arcade.twist.run);
  assert.deepEqual([saved.stage, saved.stars], [1, [3]]);
  assert.ok(saved.score > 300);
  assert.deepEqual(errors, []);
  await page.close();
});

test('coming back: the saved journey goes on, the last stage ends in a result with Endless', async () => {
  const run = { seed: 5, stage: 7, score: 4000, stars: [3, 3, 3, 3, 3, 3, 3], time: 300 };
  const { page, errors } = await rig.page({ width: 640, height: 400, save: { arcade: { twist: { best: 0, plays: 0, seen: true, tips: seen, run } } } });
  await rig.arcade(page, 'twist');
  await page.evaluate(() => { window.__rq.timeScale = 4; });
  await page.click('#modal-btns button:has-text("Continue: stage 8")');
  await until(page, 'play');
  const calls = await page.evaluate(() => window.__rq.renderInfo.calls);
  assert.ok(calls < 260, `the biggest board stays cheap to draw (${calls} calls)`);
  // all taps in one go: turns made while tiles still spin all count
  await page.evaluate((list) => { const g = window.__rq.arcade.game, { w } = g.state.puzzle; for (const i of list) g.pointer('down', { cell: { x: i % w, y: Math.floor(i / w) }, ndc: [0, 0] }); }, await bestTaps(page));
  await until(page, 'drive');
  await page.waitForSelector('#modal:not([hidden]) .rush-score');
  const text = await page.textContent('#modal');
  assert.match(text, /All tracks joined/);
  assert.match(text, /24 of 24 stars/);
  const twist = await page.evaluate(() => window.__rq.save.arcade.twist);
  assert.equal(twist.run, null);
  assert.ok(twist.best > 4500);
  await page.click('#modal-btns button:has-text("Endless")');
  await page.waitForFunction(() => window.__rq.arcade.started && window.__rq.arcade.game.state.mode === 'endless' && window.__rq.arcade.game.state.phase === 'play');
  assert.deepEqual(errors, []);
  await page.close();
});
