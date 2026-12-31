// Endless Express rules (public/js/arcade/endless-core.js): placing, undo, crash, crossing, combo, power-ups,
// the speed curve, and that the endless land always leaves a way out. A few bots play whole runs to check the
// balance: node tests/arcade-endless.test.mjs --balance prints the numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32, turn } from '../public/js/level.js';
import { MAX_ARCADE_COINS } from '../public/js/arcade.js';
import { EndlessRun, speedAt, densityAt, COLS, CHUNK, CHAIN, MAX_LEAD, TAIL, BACK, LOOK, BIOME_ROWS, POINTS, BOOST, starsFor, payFor } from '../public/js/arcade/endless-core.js';

const FULL = process.argv.includes('--balance'); // more seeds, and the table of numbers
const make = (seed = 1) => new EndlessRun({ rng: mulberry32(seed) });
/** A run on bare land, for exact set pieces. */
function bare(seed = 1) {
  const g = make(seed);
  for (const row of g.rows.values()) for (const c of row.cells) { c.block = null; c.coin = false; c.item = null; c.st = 0; }
  g.stations.clear();
  g.addChunk = function (c) { for (let i = 0; i < CHUNK; i++) this.addRow(c * CHUNK + i, c); this.top += CHUNK; };
  return g;
}
const put = (g, s) => { for (const c of s) assert.equal(g.place(c), 'ok', `${c} at ${JSON.stringify(g.cursor)}`); };
/** Drive until n more pieces are behind the train (or it crashed). */
function drive(g, n, dt = 1 / 60) { const to = g.distance + n; for (let i = 0; g.distance < to && g.phase === 'run'; i++) { assert.ok(i < 1e6); g.step(dt); } }
const types = (g) => g.events.map((e) => e.type);

test('starts with four pieces ahead of the train and time to look around', () => {
  const g = make();
  assert.equal(g.lead, 4);
  assert.deepEqual(g.cursor, { x: 3, r: 5, h: 0 });
  assert.equal(g.trapped, false);
  assert.ok(g.track / speedAt(0) > 7, 'at least seven seconds before anything must be done');
});

test('placing: turns are the driver\'s, the queue has an end, and closed ways are refused', () => {
  const g = bare();
  put(g, 'R');
  assert.deepEqual(g.cursor, { x: 4, r: 5, h: 1 });
  put(g, 'L');
  assert.deepEqual(g.cursor, { x: 4, r: 6, h: 0 });
  g.cell(5, 6).block = 'stone';
  assert.equal(g.place('R'), 'blocked');
  assert.deepEqual(g.cursor, { x: 4, r: 6, h: 0 });
  assert.equal(types(g).at(-1), 'blocked');
  put(g, 'SSS');
  assert.equal(g.lead, MAX_LEAD);
  assert.equal(g.place('S'), 'full');
  const e = bare();
  put(e, 'RSS');
  assert.deepEqual(e.cursor, { x: 6, r: 5, h: 1 });
  assert.equal(e.place('S'), 'blocked', 'the edge of the land');
  assert.equal(e.place('L'), 'ok');
});

test('undo takes back pieces up to the one the train is on, and gives their tiles back', () => {
  const g = bare();
  put(g, 'RL');
  assert.equal(g.undo(), true);
  assert.deepEqual(g.cursor, { x: 4, r: 5, h: 1 });
  assert.equal(g.cell(4, 5).track.length, 0);
  let n = 0;
  while (g.undo()) n++;
  assert.equal(n, 5);
  assert.equal(g.lead, 0);
  assert.deepEqual(g.cursor, { x: 3, r: 1, h: 0 });
  assert.equal(g.undo(), false);
});

test('no more track: the train crashes at the end of the line, once', () => {
  const g = bare();
  drive(g, 99);
  assert.equal(g.phase, 'crash');
  assert.equal(g.distance, 5);
  assert.equal(types(g).filter((t) => t === 'crash').length, 1);
  const t = g.time;
  g.step(1);
  assert.equal(g.time, t);
  assert.equal(g.place('S'), 'over');
  assert.equal(g.undo(), false);
  assert.equal(g.go(), false);
});

test('crossing old track at a right angle lays itself, scores, and is undone together with its piece', () => {
  const g = bare();
  put(g, 'RRR'); // round and back towards the first line: (3,5) (4,5) (4,4), then west into (3,4)
  assert.deepEqual(g.cursor, { x: 2, r: 4, h: 3 }, 'went straight over (3,4)');
  const over = g.path.at(-1);
  assert.ok(over.auto && over.cross && over.x === 3 && over.r === 4);
  assert.equal(g.cell(3, 4).track.length, 2);
  g.undo();
  assert.deepEqual(g.cursor, { x: 4, r: 4, h: 2 });
  assert.equal(g.cell(3, 4).track.length, 1);
  put(g, 'RS');
  g.events.length = 0;
  drive(g, 9);
  assert.equal(g.crossings, 1);
  assert.equal(g.events.find((e) => e.type === 'cross').points % POINTS.cross, 0);
});

test('track can not be crossed along itself, on a curve, a third time, or with something behind it', () => {
  const g = bare();
  put(g, 'RR'); // cursor (4,4) heading south, the line itself at x = 3
  g.cell(2, 4).block = 'pond';
  assert.equal(g.place('R'), 'blocked', 'water right behind the crossing');
  g.cell(2, 4).block = null;
  put(g, 'R');  // over (3,4), now at (2,4) heading west
  put(g, 'R');  // north to (2,5)
  drive(g, 1);
  assert.equal(g.place('R'), 'blocked', '(3,5) is a curve');
});

test('a shut-in cursor is noticed, and undo is the way out', () => {
  const g = bare();
  put(g, 'S');
  for (const [x, r] of [[2, 7], [4, 7], [3, 8]]) g.cell(x, r).block = 'stone';
  put(g, 'S');
  assert.equal(g.trapped, true);
  for (const c of 'SLR') assert.equal(g.place(c), 'blocked');
  g.undo();
  assert.equal(g.trapped, false);
});

test('combo: quick placing raises it to ×5, a short lead lowers it by one step', () => {
  const g = bare();
  let last = 1;
  while (g.mult < 5) {
    if (g.lead < MAX_LEAD - 1) { const h = g.hint(); g.place(h); } else g.step(1 / 30);
    assert.ok(g.mult === last || g.mult === last + 1);
    last = g.mult;
    assert.equal(g.phase, 'run');
  }
  assert.ok(g.chain >= CHAIN[4]);
  assert.equal(g.bestMult, 5);
  g.events.length = 0;
  while (g.lead > 0) g.step(1 / 30);
  assert.equal(g.mult, 4);
  assert.ok(types(g).includes('comboDown'));
});

test('coins, stations, x2, GO: what they are worth', () => {
  const g = bare();
  g.cell(3, 1).coin = true;
  g.addStation(4, 2, 1);
  drive(g, 1);
  assert.equal(g.score, POINTS.tile);
  drive(g, 1);
  assert.equal(g.score, 2 * POINTS.tile + POINTS.coin);
  drive(g, 1);
  assert.equal(g.visited, 1);
  assert.equal(g.score, 3 * POINTS.tile + POINTS.coin + POINTS.station);
  drive(g, 1);
  assert.equal(g.visited, 1, 'a station counts once');
  assert.equal(g.score, 4 * POINTS.tile + POINTS.coin + POINTS.station);
  put(g, 'SSS');
  const v = g.speed;
  assert.equal(g.go(), true);
  assert.ok(Math.abs(g.speed / v - BOOST.k) < 1e-9);
  assert.equal(g.go(), false, 'has to cool down');
  g.power.double = 9;
  g.gain('tile', 1, { x: 0, r: 0 });
  assert.equal(g.events.at(-1).points, 4);
  assert.equal(Object.values(g.parts).reduce((a, b) => a + b, 0), g.score);
});

test('GO needs track to use it on, and stops when the track runs short', () => {
  const g = bare();
  drive(g, 3);
  assert.equal(g.lead, 1);
  assert.equal(g.go(), false);
  g.place('S');
  assert.equal(g.go(), true);
  drive(g, 2);
  assert.equal(g.lead, 0);
  assert.equal(g.boost, 0);
});

test('power-ups: magnet reaches two tiles, slow slows, both run out', () => {
  const g = bare();
  g.cell(3, 1).item = 'magnet';
  for (const [x, r] of [[5, 1], [1, 2], [3, 3], [0, 1]]) g.cell(x, r).coin = true;
  g.step(0.01);
  drive(g, 2);
  g.cell(3, 2).item = 'slow';
  g.step(1);
  drive(g, 1);
  assert.ok(g.power.magnet > 0 && g.power.slow > 0);
  assert.equal(g.coins, 3);
  assert.equal(g.cell(0, 1).coin, true);
  assert.ok(Math.abs(g.speed - speedAt(g.time) * 0.55) < 1e-9);
  for (let i = 0; i < 40; i++) { if (g.lead < 4) g.place('S'); g.step(0.25); }
  assert.equal(g.power.magnet, 0);
  assert.equal(g.power.slow, 0);
  assert.deepEqual(g.events.filter((e) => e.type === 'powerEnd').map((e) => e.kind).sort(), ['magnet', 'slow']);
});

test('the shield lays track by itself instead of a crash, through stones if it must', () => {
  const g = bare();
  g.power.shield = 1;
  drive(g, 5);
  assert.equal(g.phase, 'run');
  assert.equal(g.power.shield, 0);
  assert.ok(g.lead >= 3);
  const s = bare();
  s.power.shield = 1;
  for (const [x, r] of [[2, 5], [4, 5], [3, 6]]) s.cell(x, r).block = 'stone';
  s.trapped = !s.escape();
  assert.equal(s.trapped, true);
  drive(s, 6);
  assert.equal(s.phase, 'run');
  assert.equal(s.trapped, false);
  assert.ok(s.events.find((e) => e.type === 'shield').smashed.length >= 1);
});

test('the speed rises smoothly from a gentle start, the land fills up', () => {
  assert.equal(speedAt(0), 0.5);
  for (let t = 0; t < 1800; t++) { const a = speedAt(t), b = speedAt(t + 1); assert.ok(b >= a && b - a < 0.02, `t=${t}`); }
  assert.ok(speedAt(30) < 0.75 && speedAt(300) > 1.7);
  for (let c = 1; c < 50; c++) assert.ok(densityAt(c + 1) >= densityAt(c));
  const count = (from, to) => { let n = 0; for (let s = 0; s < 20; s++) { const g = make(s); while (g.top < to * CHUNK) g.addChunk((g.top + 1) / CHUNK); for (const r of g.rows.values()) if (r.chunk >= from && r.chunk < to) n += r.cells.filter((c) => c.block).length; } return n / 20 / (to - from); };
  const early = count(1, 4), late = count(18, 24);
  assert.ok(early < 6 && late > early * 2 && late < COLS * CHUNK * 0.45, `${early} → ${late}`);
});

test('every chunk has a clear first row and a way through from any column, on many lands of 36 chunks', () => {
  for (let seed = 0; seed < (FULL ? 1000 : 120); seed++) {
    const g = make(seed);
    for (let c = Math.round((g.top + 1) / CHUNK); c < 36; c++) {
      g.addChunk(c);
      const r0 = c * CHUNK;
      const first = g.rows.get(r0).cells;
      assert.ok(first.every((q) => !q.block), `seed ${seed} chunk ${c}`);
      // from the clear row, looking only at this chunk
      const keep = g.minRow;
      g.minRow = r0;
      for (let x = 0; x < COLS; x++) assert.ok(g.escape({ x, r: r0, h: 0 }), `seed ${seed} chunk ${c} column ${x}`);
      g.minRow = keep;
    }
  }
});

test('time and new land never shut a player in: only their own pieces can, and one undo is enough', () => {
  for (let seed = 0; seed < (FULL ? 300 : 50); seed++) {
    const g = make(seed), rnd = mulberry32(seed + 9000);
    let was = g.trapped;
    for (let k = 0; k < 200; k++) {
      // any piece at all, however silly
      const c = 'SLR'[Math.floor(rnd() * 3)];
      if (g.lead < 6 && g.place(c) === 'ok') {
        if (g.trapped) { assert.equal(was, false); g.undo(); assert.equal(g.trapped, false, `seed ${seed} step ${k}`); assert.ok(g.escape()); }
        // the solver's own first step is always allowed
        const way = g.escape();
        assert.ok(way);
      }
      if (g.lead < 2) { const way = g.escape(); assert.equal(g.place(way[0]), 'ok'); }
      was = g.trapped;
      assert.equal(was, false);
      drive(g, 1, 0.05);
      assert.equal(g.phase, 'run');
      assert.equal(g.trapped, false, `seed ${seed} step ${k}: shut in by the passing of time`);
      assert.equal(!g.escape(), false);
    }
  }
});

test('following the solver to its end really leads there', () => {
  for (let seed = 0; seed < (FULL ? 100 : 25); seed++) {
    const g = make(seed);
    for (let round = 0; round < 12; round++) {
      const top = g.top, way = g.escape();
      for (const c of way) {
        while (g.lead >= MAX_LEAD) g.step(0.1);
        assert.equal(g.place(c), 'ok', `seed ${seed}`);
        g.events.length = 0;
      }
      assert.ok(g.cursor.r > top);
    }
  }
});

test('a twenty-minute run stays the same size', () => {
  const g = make(5);
  while (g.time < 1200) {
    while (g.lead < 8 && g.place(g.hint()) === 'ok');
    g.step(0.05);
    g.events.length = 0;
    assert.equal(g.phase, 'run');
    assert.ok(g.path.length <= TAIL + MAX_LEAD + 8);
    assert.ok(g.rows.size <= BACK + LOOK + MAX_LEAD + CHUNK * 2 + 8, String(g.rows.size));
    assert.ok(g.stations.size <= 8);
  }
  assert.ok(g.maxTrainRow > BIOME_ROWS * 12);
  let onRows = 0;
  for (const r of g.rows.values()) for (const c of r.cells) onRows += c.track.length;
  assert.ok(onRows <= g.path.length);
});

test('the same seed and the same moves give the same run', () => {
  const play = () => { const g = make(77); for (let i = 0; i < 4000; i++) { if (g.lead < 5) g.place(g.hint()); g.step(0.03); } return [g.score, g.distance, g.coins, g.visited, g.cursor]; };
  assert.deepEqual(play(), play());
});

// ---------------------------------------------------------------- bots
const PLAYERS = {
  //               seconds per piece, share of thoughtless pieces, seconds to notice a mistake, pieces ahead it aims for
  'new child':     { pace: 1.35, slip: 0.14, notice: 2.2, aim: 5 },
  'some practice': { pace: 0.9, slip: 0.08, notice: 1.2, aim: 7 },
  'good player':   { pace: 0.52, slip: 0.04, notice: 0.7, aim: 9 },
  'expert':        { pace: 0.36, slip: 0.02, notice: 0.45, aim: 9 },
};
/** Play a whole run like a person: one press at a time, some of them wrong, and a pause to notice a dead end. */
export function bot(seed, p, max = 1800) {
  const g = make(seed), rnd = mulberry32(seed * 7 + 3), dt = 1 / 30;
  const wait = (m) => m * (0.55 + 0.9 * rnd() + (rnd() < 0.06 ? 1.6 : 0)); // people are uneven, and look away at times
  let next = 2.5 * p.pace, lastGo = 0;
  while (g.phase === 'run' && g.time < max) {
    g.step(dt);
    g.events.length = 0;
    if (g.time < next) continue;
    if (g.trapped) { g.undo(); next = g.time + wait(p.notice) * 0.6; continue; }
    if (g.lead >= p.aim) continue;
    const c = rnd() < p.slip ? 'SLR'[Math.floor(rnd() * 3)] : g.hint();
    const r = g.place(c);
    next = g.time + wait(g.trapped ? p.notice : r === 'blocked' ? p.pace * 0.7 : p.pace);
    if (p.pace < 0.7 && g.lead > 7 && g.time > lastGo + 15) { g.go(); lastGo = g.time; }
  }
  return g;
}
const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const quant = (a, q) => [...a].sort((x, y) => x - y)[Math.floor(a.length * q)];

test('balance: a new child lasts about a minute, a good player three to six', () => {
  const N = FULL ? 200 : 21, out = {};
  for (const [name, p] of Object.entries(PLAYERS)) {
    const runs = Array.from({ length: N }, (_, i) => bot(i + 1, p));
    const t = runs.map((g) => g.time);
    out[name] = { time: median(t), low: quant(t, 0.1), high: quant(t, 0.9), tiles: median(runs.map((g) => g.distance)), coins: median(runs.map((g) => g.coins)), stations: median(runs.map((g) => g.visited)), score: median(runs.map((g) => g.score)), max: Math.max(...runs.map((g) => g.score)), mult: median(runs.map((g) => g.bestMult)) };
  }
  if (FULL) console.table(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).map(([a, b]) => [a, Math.round(b)]))])));
  const child = out['new child'], good = out['good player'];
  assert.ok(child.time > 45 && child.time < 100, `child ${child.time}`);
  assert.ok(good.time > 180 && good.time < 360, `good ${good.time}`);
  assert.ok(out.expert.time > good.time);
  assert.ok(good.score > child.score * 5);
  // the first ★ is for everybody, the third is not
  assert.deepEqual([child.score, out['some practice'].score, good.score].map(starsFor), [1, 2, 3]);
  const pay = Object.keys(PLAYERS).map((k) => payFor({ coins: out[k].coins, visited: out[k].stations }));
  assert.ok(pay[0] >= 4 && pay[0] < 15 && pay[1] > pay[0] && pay[2] > pay[1] && pay[2] <= MAX_ARCADE_COINS, String(pay));
});
