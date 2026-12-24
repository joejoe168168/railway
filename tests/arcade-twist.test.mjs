// Track Twist rules (public/js/arcade/twist-core.js): tiles, the line, the generator, par, stars and points.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as T from '../public/js/arcade/twist-core.js';
import zh from '../public/js/i18n/zh-twist.js';

const SEEDS = 60;
const every = (fn) => { for (let n = 0; n < T.STAGES.length; n++) for (let s = 0; s < SEEDS; s++) fn(T.makePuzzle(T.STAGES[n], T.stageSeed(s, n)), n, s); };
/** Tap a solver's route tile by tile, as a player would. */
function playLine(p, line) {
  const s = T.newPlay(p);
  for (const { i, a, b } of line) {
    if (a < 0 || b < 0) continue;
    for (let n = T.turnsFor(p.cells[i].k, s.rot[i], a, b); n > 0; n--) assert.ok(T.turnTile(p, s, i), 'a tile on the best route can be turned');
  }
  return s;
}
/** A slow second opinion on par: walk every possible route, no estimates and no shortcuts. */
function bruteCost(p, rot) {
  const need = p.cells.filter((c) => c.star).length;
  let best = Infinity;
  const used = new Map(); // cell -> axes used
  const go = (i, a, cost, stars) => {
    if (i < 0 || cost >= best) return;
    const c = p.cells[i], was = used.get(i) || [];
    if (c.k === 'R' || (was.length && (c.k !== 'X' || was.includes(a % 2)))) return;
    used.set(i, [...was, a % 2]);
    const got = stars + (c.star && !was.length ? 1 : 0);
    const leave = (j, b, k) => { if (j === p.goal.i && b === p.goal.b) { if (got === need) best = Math.min(best, k); } else go(T.neighbour(p, j, b), (b + 2) % 4, k, got); };
    if (c.k === 'T') { if (c.r === a && !used.has(c.pair)) { used.set(c.pair, [0]); leave(c.pair, p.cells[c.pair].r, cost); used.delete(c.pair); } }
    else for (let b = 0; b < 4; b++) {
      if (b === a) continue;
      for (let n = 0; n < 4; n++) if (T.exitSide(c.k, (rot[i] + n) % 4, a) === b) { if (!n || T.canTurn(c)) leave(i, b, cost + n); break; }
    }
    if (was.length) used.set(i, was); else used.delete(i);
  };
  go(p.start.i, p.start.a, 0, 0);
  return best;
}

test('tiles: a straight has two states, a curve four, a crossing one', () => {
  assert.deepEqual([0, 1, 2, 3].map((r) => T.exitSide('S', r, 2)), [0, -1, 0, -1]);
  assert.deepEqual([0, 1, 2, 3].map((r) => T.exitSide('C', r, 0)), [1, -1, -1, 3]);
  assert.deepEqual([0, 1, 2, 3].map((r) => T.exitSide('X', r, 1)), [3, 3, 3, 3]);
  assert.equal(T.turnsFor('S', 1, 0, 2), 1);
  assert.equal(T.turnsFor('S', 1, 0, 1), -1, 'a straight never makes a corner');
  assert.equal(T.turnsFor('C', 1, 0, 1), 3, 'only clockwise: just missed means three more');
  assert.equal(T.turnsFor('X', 0, 0, 1), -1);
});

test('the same seed gives the same puzzle; the daily puzzle changes with the date', () => {
  for (let n = 0; n < 8; n++) assert.deepEqual(T.makePuzzle(T.STAGES[n], 77), T.makePuzzle(T.STAGES[n], 77));
  assert.equal(T.dailySeed('2026-05-01'), T.dailySeed('2026-05-01'));
  assert.notEqual(T.dailySeed('2026-05-01'), T.dailySeed('2026-05-02'));
  assert.notEqual(T.stageSeed(5, 0), T.stageSeed(5, 1));
});

test('every puzzle: well formed, not joined at the start, and the made route really works', () => {
  every((p, n, s) => {
    const spec = T.STAGES[n], where = `stage ${n + 1} seed ${s}`;
    assert.equal(p.cells.length, spec.w * spec.h, where);
    assert.ok(p.cells.every((c) => 'SCXTR'.includes(c.k) && c.r >= 0 && c.r < 4), where);
    assert.equal(p.starCount, spec.stars || 0, where);
    assert.equal(T.trace(p, T.startRot(p)).joined, false, where);
    const done = T.trace(p, p.solvedR);
    assert.ok(done.joined, where);
    assert.equal(done.stars.length, p.starCount, where);
    // bolted tiles are always right as they lie, and they are all on the made route
    const made = new Set(p.made.map((v) => v.i));
    p.cells.forEach((c, i) => { if (c.lock) { assert.equal(c.r, p.solvedR[i], where); assert.ok(made.has(i), where); } });
    if (spec.tunnel) assert.equal(p.cells.filter((c) => c.k === 'T').length, 2, where);
  });
});

test('par is reachable: tapping the best route takes exactly par taps, catches every star and gives three stars', () => {
  every((p, n, s) => {
    const where = `stage ${n + 1} seed ${s}`;
    const sol = T.solve(p, T.startRot(p));
    assert.ok(sol?.exact, where);
    assert.equal(sol.cost, p.par, where);
    const play = playLine(p, sol.line), end = T.trace(p, play.rot);
    assert.ok(end.joined, where);
    assert.equal(play.taps, p.par, where);
    assert.ok(p.par > 0, where);
    assert.equal(T.stageStars({ par: p.par, taps: play.taps, got: end.stars.length, starCount: p.starCount }), 3, where);
  });
});

test('par is the true minimum (checked against walking every route on the smaller boards)', () => {
  for (let n = 0; n < 4; n++) for (let s = 0; s < 40; s++) {
    const p = T.makePuzzle(T.STAGES[n], T.stageSeed(s + 500, n));
    assert.equal(bruteCost(p, T.startRot(p)), p.par, `stage ${n + 1} seed ${s}`);
  }
  // the same with crossings and tunnels, squeezed onto small boards
  for (let s = 0; s < 40; s++) {
    for (const spec of [{ w: 4, h: 5, len: 10, stars: 2, cross: 2 }, { w: 5, h: 5, len: 17, stars: 1, tunnel: 1, rocks: 0.2 }]) {
      const p = T.makePuzzle(spec, s);
      assert.equal(bruteCost(p, T.startRot(p)), p.par, JSON.stringify(spec) + s);
    }
  }
});

test('turned on its side the puzzle is the same puzzle: same par, same taps, turned four times it is back', () => {
  for (let n = 0; n < 8; n++) for (let s = 0; s < 10; s++) {
    const p = T.makePuzzle(T.STAGES[n], T.stageSeed(s, n)), play = T.newPlay(p);
    p.cells.forEach((c, i) => { if (i % 3 === 0) T.turnTile(p, play, i); });
    const q = T.rotatePuzzle(p, play.rot);
    assert.equal(q.p.w, p.h);
    assert.equal(T.solve(q.p, T.startRot(q.p)).cost, p.par);
    assert.deepEqual(T.trace(q.p, q.rot).line, T.trace(p, play.rot).line.map((v) => ({ i: q.move(v.i), a: v.a < 0 ? -1 : (v.a + 1) % 4, b: v.b < 0 ? -1 : (v.b + 1) % 4 })));
    let back = q;
    for (let k = 0; k < 3; k++) back = T.rotatePuzzle(back.p, back.rot);
    assert.deepEqual(back.rot, play.rot);
    assert.deepEqual(back.p.cells, p.cells);
  }
});

test('bolted tiles, crossings and rocks do not turn; undo gives the tap back', () => {
  const p = T.makePuzzle(T.STAGES[6], 3), s = T.newPlay(p);
  p.cells.forEach((c, i) => { if (c.lock || c.k === 'X' || c.k === 'R') assert.equal(T.turnTile(p, s, i), false); });
  assert.equal(s.taps, 0);
  const i = p.cells.findIndex((c) => T.canTurn(c)), was = [...s.rot];
  T.turnTile(p, s, i); T.turnTile(p, s, i);
  assert.equal(s.taps, 2);
  assert.equal(T.undoTurn(s), i); T.undoTurn(s);
  assert.deepEqual(s.rot, was);
  assert.equal(s.taps, 0);
  assert.equal(T.undoTurn(s), -1);
});

test('hints alone take the train home from any mess, and cost the third star', () => {
  for (let n = 0; n < 8; n++) {
    const p = T.makePuzzle(T.STAGES[n], T.stageSeed(9, n)), s = T.newPlay(p);
    p.cells.forEach((c, i) => { for (let k = 0; k < (i * 7) % 4; k++) T.turnTile(p, s, i); });
    for (let k = 0; k < 80 && !(T.trace(p, s.rot).joined && T.trace(p, s.rot).stars.length === p.starCount); k++) assert.ok(T.useHint(p, s), 'a hint is always there');
    assert.ok(T.trace(p, s.rot).joined);
    assert.equal(T.useHint(p, s), null, 'nothing left to turn');
  }
  assert.equal(T.stageStars({ par: 5, taps: 5, hints: 1 }), 2);
});

test('stars and points: few taps, all stars, no hints; slow or clumsy still scores', () => {
  const base = { par: 10, taps: 10, got: 2, starCount: 2, time: 5, stage: 3 };
  assert.equal(T.stagePoints(base).stars, 3);
  assert.equal(T.stageStars({ ...base, taps: T.tapsFor3(10) + 1 }), 2);
  assert.equal(T.stageStars({ ...base, got: 1 }), 2);
  assert.equal(T.stageStars({ ...base, got: 0 }), 1);
  assert.equal(T.stageStars({ ...base, taps: 500 }), 1);
  const pts = (o) => T.stagePoints({ ...base, ...o }).points;
  assert.ok(pts({}) > pts({ taps: 12 }) && pts({ taps: 12 }) > pts({ taps: 40 }));
  assert.ok(pts({}) > pts({ time: 60 }) && pts({ time: 60 }) > 0);
  assert.equal(pts({}) - pts({ hints: 1 }), T.HINT_COST + 100);
  assert.ok(pts({ taps: 9999, time: 1e6, hints: 99, got: 0 }) >= 10);
  assert.ok(Number.isInteger(pts({ time: 33.337, taps: 13 })), 'the rankings only take whole numbers');
  assert.equal(T.runStars([3, 3, 3, 3, 3, 3, 3, 3]), 3);
  assert.equal(T.runStars([1, 1, 1, 1, 1, 1, 1, 2]), 1);
});

test('endless goes on, and every kind of stage has a world', () => {
  for (let n = 0; n < 40; n++) assert.ok(T.stageSpec('endless', n).theme && T.makePuzzle(T.stageSpec('endless', n), n).par > 0);
  assert.equal(T.stageCount('run'), 8);
  assert.equal(new Set(T.STAGES.map((s) => s.theme)).size, 8);
  for (let n = 0; n < T.stageCount('daily'); n++) assert.ok(T.stageSpec('daily', n));
});

test('every text on screen has its Chinese, with the same placeholders', () => {
  const src = readFileSync(new URL('../public/js/arcade/twist.js', import.meta.url), 'utf8');
  const used = [...src.matchAll(/\bt\('((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]);
  const how = src.slice(src.indexOf('const HOW = ['), src.indexOf('];')).match(/'[^']+'/g).map((s) => s.slice(1, -1));
  assert.ok(used.length > 30 && how.length === 4);
  const holes = (s) => (s.match(/\{\w+\}/g) || []).sort().join();
  for (const s of [...used, ...how]) { assert.ok(zh[s], 'no Chinese for: ' + s); assert.equal(holes(zh[s]), holes(s), s); }
});
