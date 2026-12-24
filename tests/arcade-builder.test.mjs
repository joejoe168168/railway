// Track Builder rules (js/arcade/builder-core.js): drawing, puzzles, share codes. No browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as B from '../public/js/arcade/builder-core.js';
import { WORLDS, generateLevel, randomParams, simulate, countSolutions, mulberry32, DIFFICULTY } from '../public/js/level.js';

const cell = (t, x, y) => y * t.w + x;
/** Drag a finger through points given as [x, y], in small moves like a real one. */
function drag(t, pts, stepLen = 0.3) {
  const pen = B.penDown(t, { x: pts[0][0], y: pts[0][1] });
  if (!pen) return null;
  let [px, py] = pts[0];
  for (const [x, y] of pts.slice(1)) {
    const n = Math.max(1, Math.ceil(Math.hypot(x - px, y - py) / stepLen));
    for (let i = 1; i <= n; i++) B.penMove(pen, { x: px + ((x - px) * i) / n, y: py + ((y - py) * i) / n });
    [px, py] = [x, y];
  }
  assert.ok(B.sound(pen.t), 'the drawing always fits together');
  return pen.t;
}
/** A random mess of a drawing: random strokes, rubbing out, hiding, stamps and sidings. */
function doodle(rng) {
  const r = (n) => Math.floor(rng() * n), theme = B.THEMES[r(B.THEMES.length)].theme;
  const w = 6 + r(5), h = 6 + r(5), side = r(4);
  let t = B.newTrack({ w, h, theme, tod: B.TODS[r(3)], seed: r(256), side, pos: r(side % 2 ? h : w), name: rng() < 0.5 ? 'My track ' + r(99) : '', by: rng() < 0.3 ? '小明 🚂' : '' });
  if (rng() < 0.35) t = B.surprise(t, r(1e9)) || t;
  for (let k = 0; k < 12; k++) {
    const p = () => [rng() * (w + 1) - 1, rng() * (h + 1) - 1], c = r(w * h), what = r(8);
    let u = null;
    if (what < 3) u = drag(t, [t.path.length && rng() < 0.7 ? [t.path.at(-1) % w, Math.floor(t.path.at(-1) / w)] : p(), p(), p()]);
    else if (what === 3) u = B.eraseCell(t, c);
    else if (what === 4) u = B.toggleGap(t, t.path[r(t.path.length || 1)] ?? c).t;
    else if (what === 5) u = B.stamp(t, c, r(6));
    else if (what === 6) { const s = B.trapAt(t, c); u = s && B.layTrap(t, s.at, s.dirs, rng() < 0.5).t; }
    else if (rng() < 0.3) u = B.resize(t, 6 + r(5), 6 + r(5));
    if (u) { assert.ok(B.sound(u), 'edit ' + what); t = u; if (t.w !== w || t.h !== h) break; }
  }
  if (t.path.length && t.exit < 0 && rng() < 0.6) { // off to an edge
    const [x, y] = [r(w), r(h)], e = t.path.at(-1);
    t = drag(t, [[e % t.w, Math.floor(e / t.w)], ...[[x, -1], [t.w, y], [x, t.h], [-1, y]].slice(r(4)).slice(0, 1)]) || t;
  }
  return t;
}

test('drawing: a drag from START lays track with curves, and leaving the board makes GOAL', () => {
  const t0 = B.newTrack({ w: 7, h: 7, side: 3, pos: 3 });
  const t = drag(t0, [[-1, 3], [3, 3], [3, 1], [7, 1]]);
  assert.deepEqual(t.path.map((c) => [c % 7, Math.floor(c / 7)]), [[0, 3], [1, 3], [2, 3], [3, 3], [3, 2], [3, 1], [4, 1], [5, 1], [6, 1]]);
  assert.equal(t.exit, 1);
  const tiles = B.tilesOf(t);
  assert.deepEqual(tiles[3][3], { type: 'track', a: 3, b: 0 }); // west to north
  assert.deepEqual(B.goalOf(t), { x: 6, y: 1, heading: 1, side: 1, ox: 7, oy: 1 });
  assert.equal(simulate(B.toLevel(t), []).result, 'win');
});

test('drawing: dragging back rubs out, a quick finger skips no cells, the pen never teleports', () => {
  const t0 = B.newTrack({ side: 3, pos: 3 });
  const t = drag(t0, [[-1, 3], [5, 3], [2, 3]]);
  assert.equal(t.path.length, 3);
  assert.equal(drag(t0, [[-1, 3], [4, 3]], 9).path.length, 5); // one big jump
  assert.equal(drag(t0, [[-1, 3], [0, 3], [-1, 3]]).exit, -1);
});

test('drawing: over an earlier straight piece is a crossing, over a curve is not', () => {
  const t0 = B.newTrack({ side: 3, pos: 3 });
  const t = drag(t0, [[-1, 3], [4, 3], [4, 5], [2, 5], [2, -1]]);
  assert.equal(B.tilesOf(t)[3][2].type, 'cross');
  assert.equal(t.exit, 0);
  assert.equal(B.check(t), 'gaps');
  assert.equal(B.toggleGap(t, cell(t, 2, 3)).why, 'cross');
  // straight up over the curve at 4,3: the pen stays below it
  const c = drag(t0, [[-1, 3], [4, 3], [4, 5], [3, 5], [3, 6]]);
  assert.ok(B.sound(c));
});

test('drawing: pulling at the middle bends the line and it joins up again', () => {
  const t0 = drag(B.newTrack({ side: 3, pos: 3 }), [[-1, 3], [7, 3]]);
  assert.equal(t0.path.length, 7);
  const t = drag(t0, [[2, 3], [2, 1], [4, 1], [4, 3]]);
  assert.equal(t.exit, 1, 'GOAL is still there');
  assert.equal(t.loose.length, 0);
  assert.equal(t.path.length, 11);
  // let go half way: the old end waits as a loose piece
  const half = drag(t0, [[2, 3], [2, 1]]);
  assert.equal(half.loose.length, 1);
  assert.equal(half.loose[0].exit, 1);
  assert.equal(B.check(half), 'broken');
  assert.equal(drag(half, [[2, 1], [5, 1], [5, 3]]).exit, 1);
});

test('drawing: START can be moved, and an empty board starts where it is pressed', () => {
  const t = drag(B.newTrack({ side: 3, pos: 3 }), [[2, 6], [2, 2]]);
  assert.deepEqual([t.side, t.pos], [2, 2]);
  assert.equal(t.path.length, 5);
  const l = drag(B.newTrack({ side: 3, pos: 3 }), [[-1, 3], [7, 3]]);
  const m = drag(l, [[-1, 3], [-1, 5]]);
  assert.deepEqual([m.side, m.pos, m.exit], [3, 5, 1]);
  assert.equal(B.check(m), 'gaps'); // joined up by itself
  assert.deepEqual(drag(l, [[-1, 3], [-1, 5], [-1, 3]]), l); // and back again: nothing changed
});

test('drawing: GOAL keeps away from START', () => {
  const t0 = B.newTrack({ side: 3, pos: 3 });
  assert.equal(drag(t0, [[-1, 3], [2, 3], [2, 4], [-1, 4]]).exit, -1);
  assert.equal(drag(t0, [[-1, 3], [2, 3], [2, 6], [-1, 6]]).exit, 3);
});

test('rubber: a hole in the middle leaves both ends, and drawing over it repairs the line', () => {
  const l = drag(B.newTrack({ side: 3, pos: 3 }), [[-1, 3], [7, 3]]);
  const t = B.eraseCell(l, cell(l, 3, 3));
  assert.equal(t.path.length, 3);
  assert.deepEqual(t.loose, [{ cells: [24 + 1, 24 + 2, 24 + 3], exit: 1 }]);
  assert.deepEqual(drag(t, [[2, 3], [4, 3]]), l);
  assert.equal(B.eraseCell(l, 0), null);
});

test('hiding: six at most, never the first piece; sidings come with a hidden piece', () => {
  let t = drag(B.newTrack({ w: 10, h: 10, side: 3, pos: 3 }), [[-1, 3], [10, 3]]);
  assert.equal(B.toggleGap(t, t.path[0]).why, 'first');
  assert.equal(B.toggleGap(t, 0).why, 'none');
  for (let i = 1; i <= 6; i++) t = B.toggleGap(t, t.path[i]).t;
  assert.equal(B.toggleGap(t, t.path[7]).why, 'max');
  t = B.toggleGap(t, t.path[6]).t;
  const s = B.layTrap(t, t.path[7], [0, 0, 1]).t;
  assert.equal(s.gaps.length, 6);
  const level = B.toLevel(s), i = level.gaps.findIndex((g) => g.x === 7);
  const ch = level.solution.slice(); ch[i] = 'L';
  assert.equal(simulate(level, ch).reason, 'rock');
  assert.equal(simulate(B.toLevel({ ...s, sidings: [{ ...s.sidings[0], stone: false }] }), ch).reason, 'buffer');
  assert.equal(B.toggleGap(s, t.path[7]).t.sidings.length, 0, 'no hidden piece, no siding');
  assert.equal(B.layTrap(t, t.path[7], [1]).why, 'room', 'not along the line itself');
});

test('check: what is still missing', () => {
  const t0 = B.newTrack({ side: 3, pos: 3 });
  assert.equal(B.check(t0), 'empty');
  assert.equal(B.check(drag(t0, [[-1, 3], [4, 3]])), 'open');
  const l = drag(t0, [[-1, 3], [7, 3]]);
  assert.equal(B.check(l), 'gaps');
  assert.equal(B.check(B.toggleGap(l, l.path[2]).t), null);
});

/** How many sets of pieces bring the train home, on real rails. */
function answers(level) {
  let wins = 0;
  for (let k = 0; k < 3 ** level.gapCount; k++) {
    const ch = level.gaps.map((_, i) => 'SLR'[Math.floor(k / 3 ** i) % 3]);
    if (simulate(B.fillIn(level, ch), ch).result === 'win') wins++;
  }
  return wins;
}

test('a drawing has exactly one answer, even with lines side by side', () => {
  // up and back down right beside it: simulate() alone would let the train cut across from one hidden piece to the other,
  // over rails that are not there
  let t = drag(B.newTrack({ side: 3, pos: 3 }), [[-1, 3], [2, 3], [2, 1], [3, 1], [3, 3], [7, 3]]);
  for (const [x, y] of [[2, 3], [3, 3]]) t = B.toggleGap(t, cell(t, x, y)).t;
  assert.equal(countSolutions(B.toLevel(t)), 2);
  assert.equal(answers(B.toLevel(t)), 1);
  const rng = mulberry32(17);
  let n = 0;
  for (let i = 0; i < 900 && n < 120; i++) {
    let d = doodle(rng);
    if (d.exit < 0) continue;
    for (let k = 0; k < 5; k++) d = B.toggleGap(d, d.path[Math.floor(rng() * d.path.length)]).t || d;
    if (!d.gaps.length) continue;
    n++;
    assert.equal(answers(B.toLevel(d)), 1, B.encode(d));
  }
  assert.equal(n, 120);
});

test('the levels of the adventure play the same on real rails', () => {
  for (let s = 0; s < 40; s++) {
    const d = Object.keys(DIFFICULTY)[s % Object.keys(DIFFICULTY).length], level = generateLevel(randomParams(d, 1000 + s));
    assert.equal(answers(level), 1, d);
  }
});

test('surprise me: a sound puzzle at every size and world, with its sidings', () => {
  let traps = 0, crosses = 0;
  for (const w of B.THEMES) for (const size of [6, 8, 10]) {
    const t = B.surprise(B.newTrack({ w: size, h: size, theme: w.theme, name: 'Mine' }), size * 77 + w.theme.length);
    assert.ok(t, w.theme + size);
    assert.ok(B.sound(t));
    assert.equal(B.check(t), null);
    assert.equal(t.name, 'Mine');
    const level = B.toLevel(t);
    assert.equal(simulate(level, level.solution).result, 'win');
    traps += t.sidings.length;
    crosses += level.tiles.flat().filter((q) => q?.type === 'cross').length;
  }
  assert.ok(traps > 20 && crosses > 3, `${traps} sidings, ${crosses} crossings`);
  assert.ok(WORLDS.every((w) => B.THEMES.includes(w)), 'a new world needs a line in THEME_IDS and STAMPS');
});

test('sizes: a bigger board stretches the line to the new edges, a smaller one still fits together', () => {
  const l = drag(B.newTrack({ side: 1, pos: 3 }), [[7, 3], [3, 3], [3, 7]]);
  assert.equal(l.exit, 2);
  const big = B.resize(l, 10, 9);
  assert.equal(big.exit, 2);
  assert.equal(big.path.length, l.path.length + 3 + 2);
  assert.ok(B.sound(big));
  const rng = mulberry32(5);
  for (let i = 0; i < 300; i++) { const t = doodle(rng); assert.ok(B.sound(B.resize(t, 6 + Math.floor(rng() * 5), 6 + Math.floor(rng() * 5)))); }
});

test('share code: 600 random drawings come back exactly the same', () => {
  const rng = mulberry32(42);
  let done = 0, loose = 0;
  for (let i = 0; i < 600; i++) {
    const t = doodle(rng), code = B.encode(t), back = B.decode(code);
    assert.match(code, /^[A-Za-z0-9_-]+$/);
    assert.ok(code.length < B.MAX_CODE);
    assert.deepEqual(back.t, t, code);
    if (t.exit >= 0) done++;
    if (t.loose.length) loose++;
  }
  assert.ok(done > 40 && loose > 30, `${done} finished, ${loose} with loose pieces`);
});

test('share code: a normal track is short', () => {
  for (let s = 0; s < 60; s++) {
    const t = B.surprise(B.newTrack({ w: 6 + (s % 5), h: 6 + (s % 5), name: 'My super railway', by: 'Charlotte' }), s);
    assert.ok(B.encode(t).length < 120, String(B.encode(t).length));
  }
});

test('share code: junk, cut-off and changed codes are refused without an error', () => {
  const rng = mulberry32(7), abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_', any = abc + ' <>"\'%&=\u0000\u202e🚂é';
  const pick = (s, n) => Array.from({ length: n }, () => s[Math.floor(rng() * s.length)]).join('');
  for (const v of [undefined, null, 5, {}, [], '', ' ', '%', '__proto__', 'x'.repeat(1e6)]) assert.ok(B.decode(v).error);
  for (let i = 0; i < 4000; i++) { const r = B.decode(pick(i % 2 ? abc : any, Math.floor(rng() * 150))); assert.ok(r.error || B.sound(r.t)); }
  const code = B.encode(B.surprise(B.newTrack({ by: 'Mia' }), 3));
  for (let i = 0; i < code.length; i++) {
    assert.ok(B.decode(code.slice(0, i)).error, 'cut at ' + i);
    assert.ok(B.decode(code.slice(0, i) + (code[i] === 'A' ? 'B' : 'A') + code.slice(i + 1)).error, 'changed at ' + i);
  }
  assert.ok(B.decode(code + 'A').error);
});

test('share code: a hostile code with a correct check sum is still checked piece by piece', () => {
  // the reader's own arithmetic, so that the check sum always passes
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const seal = (v) => { let c = 0xfff; for (const x of v) { c ^= x << 6; for (let i = 0; i < 6; i++) c = c & 0x800 ? ((c << 1) ^ 0x80f) & 0xfff : (c << 1) & 0xfff; } return [...v, c >> 6, c & 63].map((x) => abc[x]).join(''); };
  const rng = mulberry32(99);
  let good = 0;
  const good0 = [...B.encode(B.surprise(B.newTrack(), 8))].slice(0, -2).map((c) => abc.indexOf(c));
  assert.ok(B.decode(seal(good0)).t);
  for (let i = 0; i < 20000; i++) {
    const v = i % 2 ? good0.slice() : Array.from({ length: 8 + Math.floor(rng() * 60) }, () => Math.floor(rng() * 64));
    v[0] = 1;
    if (i % 2) for (let k = 0; k < 1 + (i % 3); k++) v[1 + Math.floor(rng() * (v.length - 1))] = Math.floor(rng() * 64);
    const r = B.decode(seal(v));
    if (!r.t) { assert.equal(r.error, 'bad'); continue; }
    good++;
    assert.ok(B.sound(r.t));
    assert.equal(B.cleanName(r.t.name), r.t.name);
    const level = B.toLevel(r.t);
    if (level) { assert.equal(simulate(level, level.solution).result, 'win'); }
    assert.deepEqual(B.decode(B.encode(r.t)).t, r.t);
  }
  assert.ok(good > 50, `${good} of them were real tracks`);
  assert.equal(B.decode(seal([2, 0, 0, 0, 0, 0, 0, 0])).error, 'newer');
});

test('names are plain text of at most 24 letters', () => {
  assert.equal(B.cleanName('<b>Tom</b>\u0000\u202e\n x'), 'bTom/b x');
  assert.equal([...B.cleanName('🚂'.repeat(40))].length, 24);
  assert.equal(B.cleanName('  \u200b '), '');
  assert.equal(B.cleanName(null), '');
  assert.equal(B.cleanName('\ud83d'), '');
  const t = B.newTrack({ name: B.cleanName('🚂'.repeat(40)), by: B.cleanName('火'.repeat(40)) });
  assert.deepEqual(B.decode(B.encode(t)).t, t);
});

test('a pasted link, message or code is understood', () => {
  assert.equal(B.codeFrom('Try this! https://x.y/?q=low&track=AB_-9#top bye'), 'AB_-9');
  assert.equal(B.codeFrom('  AB_-9\n'), 'AB_-9');
  assert.equal(B.codeFrom(null), '');
});

test('the once-a-day key is the same for the same puzzle, whatever its name and scenery', () => {
  const t = B.surprise(B.newTrack({ name: 'A' }), 4);
  assert.equal(B.puzzleKey(t), B.puzzleKey({ ...t, name: 'B', by: 'C', theme: 'snow', tod: 'night', seed: 9, stamps: [] }));
  assert.notEqual(B.puzzleKey(t), B.puzzleKey({ ...t, gaps: t.gaps.slice(1), sidings: [] }));
});
