// Signal Box rules (public/js/arcade/signal-core.js): maps, trains, timetable, score, and simulated players.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SignalGame, makeLayout, stageRules, coinsFor, along, COLORS, LIVES, WAGON } from '../public/js/arcade/signal-core.js';
import { DX, DY, opp, mulberry32 } from '../public/js/level.js';
import zh from '../public/js/i18n/zh-signal.js';
import { readFileSync } from 'node:fs';

const DT = 1 / 30;
/**
 * Play a game. latency: seconds between seeing a wrong switch and tapping it, one tap at a time (0: every switch is put
 * right at once). wild: ignore the trains and tap any switch now and then.
 */
function play({ seed, latency = 0, wild = false, maxStage = 9, maxTime = 900, dt = DT, watch = null }) {
  const g = new SignalGame({ seed }), rng = mulberry32(seed + 99);
  let plan = null, tap = 1;
  while (g.phase !== 'over' && g.time < maxTime && g.stage < maxStage) {
    g.step(dt);
    if (g.phase === 'done') g.nextStage();
    watch?.(g, g.drain());
    if (wild) { if ((tap -= dt) <= 0) { tap = 1.5; g.flip(Math.floor(rng() * g.switches.length)); } continue; }
    if (!latency) { g.switches.forEach((b, j) => { const w = g.wanted(j); if (w && w.b !== b) g.flip(j); }); continue; }
    if (plan && (plan.t -= dt) <= 0) { const w = g.wanted(plan.j); if (!w || w.b !== g.switches[plan.j]) g.flip(plan.j); plan = null; }
    if (!plan) {
      g.switches.forEach((b, j) => { const w = g.wanted(j); if (w && w.b !== b && (!plan || w.eta < plan.eta)) plan = { j, eta: w.eta, t: latency }; });
    }
  }
  return g;
}

test('every map is a tree from one depot to one station per colour, with exactly two ways out of each switch', () => {
  for (let seed = 1; seed <= 60; seed++) for (let stage = 1; stage <= 6; stage++) for (const portrait of [false, true]) {
    const L = makeLayout(seed * 977, stage, portrait), n = stageRules(stage).stations, at = `seed ${seed * 977} stage ${stage} ${portrait}`;
    assert.equal(L.stations.length, n, at);
    assert.equal(L.junctions.length, n - 1, at);
    assert.deepEqual(L.stations.map((s) => s.color).sort(), COLORS.slice(0, n).map((_, i) => i), at);
    // follow the rails: every tile is reached exactly once, always through the side it expects
    const seen = new Set(), ends = [];
    const go = (x, y, dir, taken) => {
      const k = x + ',' + y, q = L.tiles.get(k);
      assert.ok(q && !seen.has(k) && x >= 0 && y >= 0 && x < L.w && y < L.h, at);
      seen.add(k);
      assert.equal(q.in, opp(dir), at);
      assert.equal(q.out.length, q.j >= 0 ? 2 : q.st >= 0 ? 0 : 1, at);
      if (q.st >= 0) { ends.push(q.st); assert.deepEqual(L.stations[q.st].route, taken, at); }
      q.out.forEach((d, b) => { assert.notEqual(d, q.in); go(x + DX[d], y + DY[d], d, q.j >= 0 ? [...taken, { j: q.j, b }] : taken); });
    };
    go(L.entry.x, L.entry.y, L.entry.dir, []);
    assert.equal(seen.size, L.tiles.size, at);
    assert.equal(new Set(ends).size, n, at);
    // room for a finger: switches at least two cells apart, numbered outwards from the depot
    L.junctions.forEach((a, i) => { for (const b of L.junctions.slice(i + 1)) { assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= 2, at); assert.ok(b.at >= a.at, at); } });
  }
});

test('the portrait map is the landscape map turned a quarter: same distances, same switches', () => {
  for (const stage of [2, 5]) {
    const a = makeLayout(42, stage), b = makeLayout(42, stage, true);
    assert.deepEqual([b.w, b.h, b.entry.dir], [a.h, a.w, 0]);
    assert.deepEqual(b.stations.map((s) => [s.color, s.at, s.route]), a.stations.map((s) => [s.color, s.at, s.route]));
    assert.deepEqual(b.first, a.first);
  }
});

test('each stage adds a station until there are six, and the timetable only gets tighter', () => {
  for (let s = 1; s < 30; s++) {
    const a = stageRules(s), b = stageRules(s + 1);
    assert.equal(b.stations, Math.min(6, a.stations + 1));
    assert.ok(b.speed >= a.speed && b.gap0 <= a.gap0 && b.gap1 <= a.gap1 && a.gap1 <= a.gap0);
    assert.ok(a.gap1 * a.speed > WAGON + 1, 'trains never touch'); // both cars and some air
  }
  const g = new SignalGame({ seed: 3, stage: 5 });
  assert.equal(new Set(g.queue).size, 6);
  assert.ok(g.queue.every((c, i) => i < 2 || c !== g.queue[i - 1] || c !== g.queue[i - 2]), 'never three alike in a row');
});

test('same seed, same taps, same steps: the same game', () => {
  const run = () => { const log = []; const g = play({ seed: 11, latency: 1.2, watch: (q, ev) => ev.forEach((e) => log.push(`${e.type}@${q.time.toFixed(3)}`)) }); return [log.join(' '), g.delivered, g.points, g.time]; };
  assert.deepEqual(run(), run());
  assert.notDeepEqual(new SignalGame({ seed: 1 }).queue.concat(makeLayout(1, 3).stations.map((s) => s.x)), new SignalGame({ seed: 2 }).queue.concat(makeLayout(2, 3).stations.map((s) => s.x)));
});

test('the size of the frames does not matter', () => {
  const a = play({ seed: 5, maxStage: 4 }), b = play({ seed: 5, maxStage: 4, dt: 0.2 });
  assert.equal(a.delivered, b.delivered);
  assert.equal(b.wrong, 0);
});

test('a switch never blocks: flipped under a train, the wagon still follows its engine and the next train takes the new branch', () => {
  const g = new SignalGame({ seed: 8 });
  while (!g.trains.length) g.step(DT);
  const t = g.trains[0], j = g.layout.junctions[0];
  while (t.s <= j.at) g.step(DT);
  const took = t.segs.at(-1), branch = g.switches[0];
  assert.deepEqual([took.x, took.y, took.b], [j.x, j.y, j.outs[branch]]);
  assert.ok(g.flip(0)); // the engine is on the switch, the wagon is not there yet
  while (t.s - WAGON < took.s0 + took.len / 2) g.step(DT);
  assert.equal(along(t, WAGON).seg, took);
  assert.equal(took.b, j.outs[branch]);
  while (g.trains.every((q) => q.id !== 2 || q.s <= j.at)) g.step(DT);
  assert.equal(g.trains.find((q) => q.id === 2).segs.at(-1).b, j.outs[1 - branch]);
});

test('trains run smoothly and never into one another', () => {
  const last = new Map();
  play({ seed: 21, maxStage: 8, watch: (g) => {
    const rolling = g.trains.filter((t) => t.state === 'rolling');
    for (const t of rolling) { const s = last.get(t); if (s !== undefined) assert.ok(t.s > s && t.s - s < 0.1); last.set(t, t.s); }
    for (let i = 1; i < rolling.length; i++) assert.ok(rolling[i - 1].s - rolling[i].s > WAGON + 0.65);
  } });
});

test('a wrong station costs a heart and the streak, a stage without a mistake mends one, three wrong end the game', () => {
  const g = new SignalGame({ seed: 4 });
  const wrongWay = (n) => { for (const target = g.wrong + n; g.wrong < target && g.phase !== 'over';) { g.step(DT); if (g.phase === 'done') g.nextStage(); g.switches.forEach((b, j) => { const w = g.wanted(j); if (w && w.b === b) g.flip(j); }); } };
  const rightWay = (stop) => { while (!stop() && g.phase !== 'over') { g.step(DT); if (g.phase === 'done') g.nextStage(); g.switches.forEach((b, j) => { const w = g.wanted(j); if (w && w.b !== b) g.flip(j); }); } };
  rightWay(() => g.streak === 5);
  assert.deepEqual([g.points, g.mult, g.delivered], [60, 2, 5]);
  wrongWay(1);
  assert.deepEqual([g.lives, g.streak, g.mult, g.bestStreak], [LIVES - 1, 0, 1, 5]);
  rightWay(() => g.stage === 2);
  assert.equal(g.lives, LIVES - 1, 'stage 1 had a mistake');
  rightWay(() => g.stage === 3);
  assert.equal(g.lives, LIVES, 'stage 2 had none');
  wrongWay(3);
  assert.equal(g.phase, 'over');
  assert.equal(g.lives, 0);
  const n = g.delivered;
  g.step(5);
  assert.equal(g.delivered, n);
  assert.equal(g.flip(0), false);
  assert.ok(coinsFor(g) > 0);
});

test('calling the next train early works, but never so early that two trains touch', () => {
  const g = new SignalGame({ seed: 9 });
  assert.equal(g.hurry(), false, 'not before the stage has started');
  while (!g.trains.length) g.step(DT);
  assert.equal(g.hurry(), false, 'the first train is still at the depot');
  while (g.sinceLast < g.minGap) g.step(DT);
  assert.equal(g.hurry(), true);
  g.step(DT);
  assert.equal(g.trains.length, 2);
  assert.ok(g.trains[0].s - g.trains[1].s > WAGON + 0.65);
});

const SEEDS = Array.from({ length: 24 }, (_, i) => i * 131 + 7);
const median = (a) => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];

test('a perfect player never loses a heart, however long the game', () => {
  for (const seed of SEEDS) { const g = play({ seed, maxStage: 14, maxTime: 2000 }); assert.equal(g.wrong, 0, 'seed ' + seed); assert.equal(g.stage, 14); }
});
test('nobody needs superhuman hands: one tap every 0.45 s is enough for every train of the first eight stages', () => {
  for (const seed of SEEDS) { const g = play({ seed, latency: 0.45, maxStage: 9 }); assert.equal(g.wrong, 0, 'seed ' + seed); }
});
test('a player who taps at random soon loses', () => {
  for (const seed of SEEDS) { const g = play({ seed, wild: true }); assert.equal(g.phase, 'over'); assert.ok(g.stage <= 3 && g.delivered < 25, `seed ${seed}: ${g.delivered}`); }
});
test('a player who needs a second for every tap reaches stage 3 or more, and is beaten in the end', () => {
  const games = SEEDS.map((seed) => play({ seed, latency: 1, maxStage: 20 }));
  assert.ok(games.every((g) => g.stage >= 3));
  assert.ok(games.every((g) => g.phase === 'over'), 'the pressure keeps growing');
  assert.ok(median(games.map((g) => g.delivered)) >= 40);
});
test('a small child (2.5 s for every tap) plays for two minutes or so', () => {
  const games = SEEDS.map((seed) => play({ seed, latency: 2.5 }));
  assert.ok(median(games.map((g) => g.time)) >= 120);
  assert.ok(games.every((g) => g.time > 60 && g.stage >= 2));
});

test('every text of the game has a Traditional Chinese translation', () => {
  const src = readFileSync(new URL('../public/js/arcade/signal.js', import.meta.url), 'utf8');
  const how = [...src.slice(src.indexOf('const HOW'), src.indexOf('export let how')).matchAll(/'([^'\n]+)'/g)].map((m) => m[1]);
  const keys = [...src.matchAll(/\bt\('([^']+)'/g)].map((m) => m[1]);
  assert.ok(how.length >= 6 && keys.length >= 20);
  for (const k of [...how, ...keys]) assert.ok(zh[k], 'missing: ' + k);
  for (const [k, v] of Object.entries(zh)) assert.deepEqual((v.match(/\{\w+\}/g) || []).sort(), (k.match(/\{\w+\}/g) || []).sort(), k);
});
