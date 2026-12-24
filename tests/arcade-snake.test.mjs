// Long Train (public/js/arcade/snake-core.js): steering, crashes and grace, the station, and whole games by a simple bot.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, step, steer, turn, straight, drain, hits, nextCell, reach, inGrid, tunnelAt, speedAt, dropBonus, starsFor, COMMIT, CRASH_AT, GRACE, KINDS } from '../public/js/arcade/snake-core.js';
import { DX, DY, opp } from '../public/js/level.js';

const DT = 1 / 60;
const run = (g, until, max = 60 * 120) => { for (let i = 0; i < max && !until(g); i++) step(g, DT); };
/** A game past its start, on an empty board, with the engine at x, y heading h. */
function bare({ w = 13, h = 8, x = 5, y = 4, heading = 1 } = {}) {
  const g = createGame({ seed: 5, w, h });
  Object.assign(g, { hold: 0, pickups: Array(3).fill(0).map((_, i) => ({ id: 900 + i, kind: 0, x: -9, y: -9 })), nextRock: 1e9, nextPower: 1e9, bumper: 0 });
  Object.assign(g.cells[0], { x, y, h: heading, out: heading });
  return g;
}
/** Give the train n wagons lying in a straight line behind the engine (which heads east). */
function wagons(g, n) {
  const c = g.cells[0];
  for (let i = 1; i <= n; i++) { g.cells.push({ id: -i, x: c.x - i, y: c.y, h: 1, out: 1 }); g.wagons.push(i % KINDS); }
}

// ---- the bot: shortest way to the nearest passenger (or the station), if there is still room to move after the step ----
function decide(g, stationAt) {
  const c = g.cells[0], n = g.wagons.length;
  const goals = g.station && n >= stationAt ? [g.station] : [...g.pickups, ...g.powers];
  const key = (x, y) => y * g.w + x, goal = new Set(goals.map((p) => key(p.x, p.y)));
  const first = new Map([[key(c.x, c.y), -1]]), todo = [[c.x, c.y]];
  let want = -1;
  while (todo.length && want < 0) {
    const [x, y] = todo.shift();
    for (let d = 0; d < 4; d++) {
      const nx = x + DX[d], ny = y + DY[d], k = key(nx, ny);
      if ((x === c.x && y === c.y && d === opp(c.h)) || first.has(k) || hits(g, nx, ny) || g.rocks.some((r) => r.x === nx && r.y === ny) || tunnelAt(g, nx, ny) >= 0) continue;
      first.set(k, first.get(key(x, y)) < 0 ? d : first.get(key(x, y)));
      if (goal.has(k)) { want = first.get(k); break; }
      todo.push([nx, ny]);
    }
  }
  const room = (d) => { const p = nextCell(g, d); return hits(g, p.x, p.y) ? 0 : reach(g, p.x, p.y, true); };
  const ways = [0, 1, 2, 3].filter((d) => d !== opp(c.h));
  if (want >= 0 && room(want) > n + 4) return want;
  return ways.reduce((a, b) => (room(b) > room(a) ? b : a));
}
function play(seed, { w = 13, h = 8, stationAt = 6, maxTime = 150, dt = DT, watch = null } = {}) {
  const g = createGame({ seed, w, h });
  let cell = 0;
  for (let i = 0; i < maxTime / dt && !g.over; i++) {
    if (g.cells[0].id !== cell && !g.hold && !g.cells[0].to) { cell = g.cells[0].id; steer(g, decide(g, stationAt)); }
    step(g, dt);
    watch?.(g);
  }
  return g;
}

test('the train starts with a passenger straight ahead and picks up a wagon', () => {
  for (const [w, h] of [[13, 8], [8, 13]]) {
    const g = createGame({ seed: 3, w, h });
    run(g, () => g.score > 0, 600);
    assert.equal(g.score, 1);
    run(g, () => g.wagons.length === 1, 120);
    assert.equal(g.cells.length, 2);
    assert.ok(drain(g).some((e) => e.t === 'pickup' && e.n === 1));
  }
});

test('a turn early in a cell happens at once, a later one in the next cell', () => {
  const g = bare();
  run(g, () => g.prog > 0.1);
  assert.ok(steer(g, 0));
  assert.equal(g.cells[0].out, 0);
  const f = bare();
  run(f, () => f.prog > COMMIT + 0.05);
  steer(f, 0);
  assert.equal(f.cells[0].out, 1);
  run(f, () => f.steps === 1);
  assert.deepEqual([f.cells[0].x, f.cells[0].out], [6, 0]);
});

test('two quick turns are both remembered (a U-turn into the next row), a third is not', () => {
  const g = bare();
  run(g, () => g.prog > COMMIT + 0.05);
  assert.ok(turn(g, 'L')); assert.ok(turn(g, 'L')); assert.equal(turn(g, 'L'), false);
  run(g, () => g.steps === 3);
  assert.deepEqual([g.cells[0].x, g.cells[0].y, g.cells[0].h], [5, 3, 3]);
  // the same with "point where to go" steering
  const f = bare();
  run(f, () => f.prog > COMMIT + 0.05);
  steer(f, 2); steer(f, 3);
  run(f, () => f.steps === 3);
  assert.deepEqual([f.cells[0].x, f.cells[0].y, f.cells[0].h], [5, 5, 3]);
});

test('pointing backwards or straight on does nothing, "straight" forgets a waiting turn, "the other way" swaps it', () => {
  const g = bare();
  assert.equal(steer(g, 3), false); assert.equal(steer(g, 1), false);
  run(g, () => g.prog > 0.5);
  steer(g, 0); straight(g);
  run(g, () => g.steps === 1);
  assert.equal(g.cells[0].out, 1);
  run(g, () => g.prog > 0.5);
  steer(g, 0); steer(g, 2);
  run(g, () => g.steps === 2);
  assert.equal(g.cells[0].out, 2);
});

test('a turn into the train itself waits for room while the way ahead is free', () => {
  const g = bare({ x: 6, y: 4 });
  // a long train going back along the row above
  g.cells.push({ id: -1, x: 5, y: 4, h: 1, out: 1 }, { id: -2, x: 4, y: 4, h: 2, out: 1 }, { id: -3, x: 4, y: 3, h: 3, out: 2 });
  for (let x = 5; x <= 8; x++) g.cells.push({ id: -x, x, y: 3, h: 3, out: 3 });
  g.wagons = Array(g.cells.length - 1).fill(0);
  steer(g, 0);
  assert.equal(g.cells[0].out, 1, 'the wagons are right beside the engine');
  run(g, () => g.cells[0].out === 0 || g.over, 300);
  assert.equal(g.over, null);
  assert.equal(g.cells[0].out, 0);
});

test('driving into the edge crashes only after a grace moment, and a turn in it still saves the train', () => {
  const g = bare({ x: 12 });
  run(g, () => g.prog >= CRASH_AT);
  assert.equal(g.over, null);
  let t = 0;
  while (!g.over) { step(g, DT); t += DT; }
  assert.ok(t >= GRACE - DT * 1.5 && t < GRACE + 0.05, String(t));
  assert.equal(g.over, 'edge');
  const f = bare({ x: 12 });
  run(f, () => f.grace > 0.1);
  assert.ok(turn(f, 'R'));
  assert.ok(drain(f).some((e) => e.t === 'turn' && e.saved));
  run(f, () => f.steps === 2);
  assert.equal(f.over, null);
  assert.deepEqual([f.cells[0].x, f.cells[0].y], [12, 6]);
});

test('hitting the train and rocks; the last wagon moves out of the way in time', () => {
  // a 2×2 loop with 3 wagons: the engine follows its own tail for ever
  const f = bare({ x: 8 });
  wagons(f, 3);
  for (let i = 0; i < 12; i++) { const k = f.steps; turn(f, 'L'); run(f, () => f.steps > k || f.over, 200); }
  assert.equal(f.over, null);
  assert.ok(f.cells[0].x >= 7 && f.cells[0].x <= 9);
  // the train's own middle lies across the way
  const t = bare({ x: 5, y: 4 });
  for (const [x, y, h, out] of [[4, 4, 1, 1], [3, 4, 2, 1], [3, 3, 2, 2], [3, 2, 3, 2], [4, 2, 3, 3], [5, 2, 3, 3], [6, 2, 3, 3], [7, 2, 0, 3], [7, 3, 0, 0], [7, 4, 0, 0], [7, 5, 0, 0], [7, 6, 0, 0], [7, 7, 0, 0]]) t.cells.push({ id: -x * 10 - y, x, y, h, out });
  t.wagons = Array(t.cells.length - 1).fill(0);
  run(t, () => t.over);
  assert.equal(t.over, 'tail');
  const g = bare();
  g.rocks.push({ id: 1, x: 8, y: 4, t: 0 });
  run(g, () => g.over);
  assert.equal(g.over, 'rock');
  assert.equal(g.cells[0].x, 7);
});

test('the bumper saves the first crash of a game, also when boxed in', () => {
  const g = bare({ x: 12 });
  g.bumper = 1;
  run(g, () => drainHas(g, 'bump'));
  assert.equal(g.over, null);
  run(g, () => g.steps >= 2);
  assert.equal(g.over, null);
  // curled up in the corner: wagons are let go
  const f = bare({ x: 0, y: 0, heading: 0 });
  f.bumper = 1;
  f.cells.push(...[[0, 1, 0, 0], [1, 1, 3, 0], [1, 0, 2, 3], [2, 0, 3, 3], [3, 0, 3, 3]].map(([x, y, h, out], i) => ({ id: -1 - i, x, y, h, out })));
  f.wagons = [0, 1, 2, 3, 4];
  let cut = null;
  run(f, () => (cut = drain(f).find((e) => e.t === 'bump')));
  assert.equal(cut.kinds.length, 3);
  assert.equal(f.wagons.length, f.cells.length - 1);
  run(f, () => f.steps >= 1);
  assert.equal(f.over, null);
});
const drainHas = (g, t) => drain(g).some((e) => e.t === t);

test('the station takes every wagon, pays more for long trains and leads to a new world', () => {
  assert.ok(dropBonus(20) > dropBonus(10) * 2);
  const g = bare({ x: 7 });
  wagons(g, 6);
  g.pending.push(1);
  g.station = { id: 77, x: 9, y: 4 };
  run(g, () => g.delivered);
  assert.equal(g.delivered, 7);
  assert.deepEqual([g.wagons.length, g.cells.length, g.coins, g.over], [0, 1, dropBonus(7), null]);
  run(g, () => g.world === 1);
  assert.equal(g.station, null);
  assert.ok(g.rocks.length >= 2);
  const k = g.steps;
  run(g, () => g.steps > k);
  assert.ok(g.steps > k, 'the train goes on');
});

test('power-ups: the magnet reaches further, the star doubles, the clock slows down', () => {
  const g = bare();
  g.pickups = [{ id: 1, kind: 2, x: 7, y: 5 }, { id: 2, kind: 3, x: 11, y: 4 }, { id: 3, kind: 1, x: 0, y: 0 }];
  g.active.magnet = 5; g.active.star = 5;
  run(g, () => g.steps === 1);
  assert.equal(g.score, 2);
  run(g, () => g.steps === 4);
  assert.equal(g.wagons.length, 2);
  const at = (clock) => { const f = bare(); f.active.clock = clock; run(f, () => f.steps === 3); return f.time; };
  assert.ok(at(9) > at(0) * 1.5);
});

test('a tunnel leads straight to its other end, and the train fits through', () => {
  const g = bare({ x: 5, y: 4 });
  wagons(g, 4);
  g.tunnel = { id: 50, ends: [{ x: 7, y: 4 }, { x: 4, y: 2 }], life: 1 };
  run(g, () => g.steps === 4);
  assert.deepEqual([g.cells[0].x, g.cells[0].y, g.cells[0].h], [5, 2, 1]);
  assert.ok(g.tunnel, 'it stays while the train is inside, even after its time');
  run(g, () => !g.tunnel || g.over, 600);
  assert.equal(g.tunnel, null);
});

test('fair boards: nothing is ever placed on the train, rocks never land close ahead, everything stays reachable', () => {
  let rocks = 0;
  for (let seed = 1; seed <= 12; seed++) {
    let seen = new Set();
    play(seed, {
      maxTime: 150,
      watch: (g) => {
        for (const e of drain(g)) {
          if (e.t !== 'rock') continue;
          rocks++;
          assert.ok(Math.abs(e.x - g.cells[0].x) + Math.abs(e.y - g.cells[0].y) >= 3);
        }
        const now = new Set();
        for (const p of [...g.pickups, ...g.powers]) {
          now.add(p.id);
          if (seen.has(p.id)) continue;
          assert.ok(inGrid(g, p.x, p.y));
          assert.ok(!g.cells.some((c) => c.x === p.x && c.y === p.y));
          assert.ok(reach(g, p.x, p.y) === g.w * g.h - g.rocks.length, 'reachable');
        }
        seen = now;
        assert.equal(g.cells.length, g.wagons.length + 1);
      },
    });
  }
  assert.ok(rocks > 10, 'rocks did land: ' + rocks);
});

test('a simple bot pulls 25 wagons in most games, with and without the station', () => {
  for (const o of [{}, { w: 8, h: 13 }, { stationAt: 30 }]) {
    const scores = Array.from({ length: 12 }, (_, i) => play(i + 1, o).score).sort((a, b) => a - b);
    assert.ok(scores[4] >= 25, JSON.stringify(o) + ' ' + scores.join(' '));
  }
});

test('the same seed and inputs give the same game, whatever the frame rate', () => {
  const inputs = [[1.9, 'L'], [2.6, 'R'], [3.4, 'R'], [3.5, 'R'], [5.1, 'L'], [6.3, 'L'], [7.7, 'R'], [9, 'R'], [9.1, 'R'], [11, 'L']];
  const game = (dt) => {
    const g = createGame({ seed: 42 });
    let t = 0, i = 0;
    while (t < 14 - 1e-9) { while (i < inputs.length && inputs[i][0] <= t + 1e-9) turn(g, inputs[i++][1]); step(g, dt); t += dt; }
    return JSON.stringify({ ...g, rng: 0, acc: 0, grace: 0 }, (k, v) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v));
  };
  assert.equal(game(0.05), game(0.05));
  assert.equal(game(0.05), game(0.1));
  assert.equal(game(0.05), game(0.025));
  assert.notDeepEqual(createGame({ seed: 1 }).pickups, createGame({ seed: 2 }).pickups);
});

test('speed and stars rise gently', () => {
  assert.equal(speedAt(0), 2);
  assert.ok(speedAt(25) < 3.5 && speedAt(500) <= 7);
  assert.deepEqual([0, 5, 12, 25].map(starsFor), [0, 1, 2, 3]);
});
