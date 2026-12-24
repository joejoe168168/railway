// Signal Box rules: track layouts, trains, switches, the timetable and the score. No DOM, no three.js.
// Everything is deterministic: the same seed, taps and dt steps always give the same game.
import { DX, DY, opp, turn, mulberry32 } from '../level.js';

// Every colour also has its own shape, so nobody needs to tell red from green.
export const COLORS = [
  { id: 'red', shape: 'circle', icon: '🔴', hex: '#ef3b36' },
  { id: 'blue', shape: 'diamond', icon: '🔷', hex: '#2f7ff0' },
  { id: 'yellow', shape: 'star', icon: '⭐', hex: '#ffc61a' },
  { id: 'green', shape: 'heart', icon: '💚', hex: '#27ae60' },
  { id: 'purple', shape: 'square', icon: '🟪', hex: '#8e4be0' },
  { id: 'pink', shape: 'flower', icon: '🌸', hex: '#ff7dbb' },
];
export const LIVES = 3;
export const CURVE = Math.PI / 4; // length of a quarter turn, in cells (a straight tile is 1)
export const WAGON = 0.71; // the wagon follows this far behind the engine, in cells
export const NOSE = 0.34; // from the middle of the engine to its nose
const OUT = 0.35; // a new train stands this far into the depot tile, still inside the shed
const START_DELAY = 0.9, CLEAR_TIME = 3.4, READY_TIME = 2.4, BUMP_TIME = 1.15;
const COMBO_STEP = 5, MAX_MULT = 5;

/**
 * What a stage is like. The gap between two trains shrinks from gap0 to gap1 during the stage. All trains of a
 * stage run at one speed, so they never catch each other, and the gap is also the time a player has between
 * two trains at any switch. run: at least so many plain tiles before the first switch.
 */
export function stageRules(stage) {
  const n = Math.max(1, stage);
  const T = [
    { stations: 2, trains: 8, speed: 0.85, gap0: 6, gap1: 4.8, w: 7, h: 5, run: 3 },
    { stations: 3, trains: 10, speed: 0.95, gap0: 5.4, gap1: 4.4, w: 8, h: 6, run: 3 },
    { stations: 4, trains: 12, speed: 1.15, gap0: 4.2, gap1: 3.1, w: 8, h: 7, run: 3 },
    { stations: 5, trains: 14, speed: 1.4, gap0: 3, gap1: 2.2, w: 9, h: 7, run: 2 },
    { stations: 6, trains: 16, speed: 1.55, gap0: 2.5, gap1: 1.9, w: 10, h: 7, run: 2 },
  ];
  if (n <= T.length) return T[n - 1];
  // after stage 5 there are always six stations, on a new map, a little faster every time
  const k = n - T.length;
  return { ...T[4], trains: 18, speed: Math.min(2, 1.55 + k * 0.08), gap0: Math.max(1.6, 2.4 - k * 0.12), gap1: Math.max(1.35, 1.9 - k * 0.1) };
}

// ---------- layouts ----------
const key = (x, y) => x + ',' + y;

/** One random try: a tree growing eastwards from the west edge. Returns null when it gets stuck. */
function grow(rng, { w, h, run, stations: n }) {
  // `used` has a border all round, so no bounds checks: 0 free, 1 track, 2 outside, 3 station. tiles is a stack (see retry).
  const W = w + 2, used = new Uint8Array(W * (h + 2)), STEP = [-W, 1, W, -1];
  for (let y = 0; y < h + 2; y++) for (let x = 0; x < W; x++) if (!x || !y || x > w || y > h) used[y * W + x] = 2;
  const tiles = [], junctions = [], stations = [];
  // tracks keep a free cell between them, so it is always clear which rails belong together (a station may stand beside one)
  const free = (x, y, dir) => {
    const i = (y + 1) * W + x + 1;
    if (used[i]) return false;
    for (let d = 0; d < 4; d++) if (d !== opp(dir) && used[i + STEP[d]] === 1) return false;
    return true;
  };
  const put = (t) => { tiles.push(t); used[(t.y + 1) * W + t.x + 1] = t.st >= 0 ? 3 : 1; };
  const far = (list, x, y, r = 2) => { for (const o of list) if (Math.hypot(o.x - x, o.y - y) < r) return false; return true; }; // room for a finger, and for the signs
  // a branch that gets stuck is laid again a few times before the whole map is dropped
  const retry = (times, lay) => {
    const nt = tiles.length, nj = junctions.length, ns = stations.length;
    for (let i = 0; i < times; i++) {
      if (lay()) return true;
      while (tiles.length > nt) { const t = tiles.pop(); used[(t.y + 1) * W + t.x + 1] = 0; }
      junctions.length = nj;
      stations.length = ns;
    }
    return false;
  };
  const walk = (x, y, dir, leaves, first, taken) => {
    // plain tiles before the next switch or station
    for (let len = first ? run + Math.floor(rng() * 1.3) : 1 + Math.floor(rng() * (leaves === 1 ? 2.6 : 1.8)); len > 0; len--) {
      if (!free(x, y, dir)) return false;
      const r = rng();
      let out = first || r < 0.62 ? dir : turn(dir, r < 0.81 ? 'L' : 'R');
      if (out === 3) out = dir; // never back towards the depot
      put({ x, y, in: opp(dir), out: [out], j: -1, st: -1 });
      dir = out;
      x += DX[dir]; y += DY[dir];
    }
    if (leaves === 1) {
      if (used[(y + 1) * W + x + 1] || !far(stations, x, y) || !far(junctions, x, y, 1.4)) return false;
      put({ x, y, in: opp(dir), out: [], j: -1, st: stations.length });
      stations.push({ x, y, dir, color: -1, route: taken });
      return true;
    }
    if (!free(x, y, dir) || !far(junctions, x, y) || !far(stations, x, y, 1.4)) return false;
    const exits = [turn(dir, 'L'), dir, turn(dir, 'R')].filter((d) => d !== 3 && !used[(y + 1) * W + x + 1 + STEP[d]]);
    if (exits.length < 2) return false;
    if (exits.length === 3) exits.splice(Math.floor(rng() * 3), 1);
    const j = junctions.length;
    put({ x, y, in: opp(dir), out: exits, j, st: -1 });
    junctions.push({ x, y, in: opp(dir), outs: exits, free: [0, 1, 2, 3].find((d) => d !== opp(dir) && !exits.includes(d)), taken });
    // about half of the stations down each branch, so no route gets much longer than the others
    const a = Math.max(1, Math.min(leaves - 1, Math.round(leaves / 2 + (rng() - 0.5) * 1.4)));
    const split = rng() < 0.5 ? [a, leaves - a] : [leaves - a, a];
    const branch = (b) => () => walk(x + DX[exits[b]], y + DY[exits[b]], exits[b], split[b], false, [...taken, { j, b }]);
    return retry(2, branch(0)) && retry(3, branch(1));
  };
  const y0 = 1 + Math.floor(rng() * (h - 2));
  if (!walk(0, y0, 1, n, true, [])) return null;
  return { entry: { x: 0, y: y0, dir: 1 }, tiles: new Map(tiles.map((t) => [key(t.x, t.y), t])), junctions, stations };
}

/**
 * Nicer maps score higher: signs apart, the board well filled, and little hidden behind the tall stations. The camera looks
 * from the south; on a portrait screen (quarterTurn) that is from the west of this map, so both count.
 */
function niceness(L, w, h) {
  let near = 9, hidden = 0, x1 = 0, y0 = h, y1 = 0;
  L.stations.forEach((a, i) => {
    for (const b of L.stations.slice(i + 1)) near = Math.min(near, Math.hypot(a.x - b.x, a.y - b.y));
    for (const j of L.junctions) if ((j.x === a.x && a.y - j.y === 2) || (j.y === a.y && j.x - a.x === 2)) hidden++;
    for (const k of [key(a.x, a.y - 1), key(a.x + 1, a.y)]) if (L.tiles.has(k) && L.tiles.get(k).out[0] !== undefined) hidden += L.tiles.get(k).j >= 0 ? 1.5 : 0.7;
  });
  for (const t of L.tiles.values()) { x1 = Math.max(x1, t.x); y0 = Math.min(y0, t.y); y1 = Math.max(y1, t.y); }
  const deep = Math.max(...L.stations.map((s) => s.route.length));
  return Math.min(near, 3.5) * 2 - hidden * 2 - (w - 1 - x1) - (h - 1 - (y1 - y0)) * 0.5 - deep * 0.6;
}

/**
 * The map of one stage: { w, h, entry, tiles, junctions, stations }. It is grown from west to east; `portrait` turns the
 * very same map a quarter, so on a tall screen the trains drive up from the bottom edge.
 *   tiles      Map 'x,y' → { x, y, in: side the train enters, out: [exit sides], j: junction or -1, st: station or -1 }
 *   junctions  { x, y, in, outs: [2 sides], free: the side without track, at: distance from the depot, taken }
 *   stations   { x, y, dir: heading of an arriving train, color, route: [{ j, b }] the switches on the way there, at }
 */
export function makeLayout(seed, stage, portrait = false) {
  const rules = stageRules(stage), { stations: n, w, h } = rules;
  const rng = mulberry32((seed >>> 0) + stage * 7919);
  let best = null, good = 0;
  for (let i = 0; i < 40000 && good < 12 && (!best || i < 1500); i++) {
    const L = grow(rng, rules);
    if (!L) continue;
    good++;
    L.score = niceness(L, w, h);
    if (!best || L.score > best.score) best = L;
  }
  if (!best) throw new Error(`Signal Box: no map for seed ${seed}, stage ${stage}`);
  // colours are handed out at random; each new stage brings one new colour
  const order = COLORS.slice(0, n).map((_, i) => i);
  for (let i = n - 1; i > 0; i--) { const k = Math.floor(rng() * (i + 1)); [order[i], order[k]] = [order[k], order[i]]; }
  best.stations.forEach((s, i) => { s.color = order[i]; });
  const L = portrait ? quarterTurn(best, w, h) : { ...best, w, h };
  measure(L);
  renumber(L);
  // the first switches stand at random
  L.first = L.junctions.map(() => (rng() < 0.5 ? 0 : 1));
  return L;
}

function quarterTurn(L, w, h) {
  const p = (o) => ({ ...o, x: o.y, y: w - 1 - o.x }), d = (k) => (k + 3) % 4;
  const tiles = new Map();
  for (const t of L.tiles.values()) { const q = { ...p(t), in: d(t.in), out: t.out.map(d) }; tiles.set(key(q.x, q.y), q); }
  return {
    w: h, h: w, entry: { ...p(L.entry), dir: d(L.entry.dir) }, tiles,
    junctions: L.junctions.map((j) => ({ ...p(j), in: d(j.in), outs: j.outs.map(d), free: d(j.free) })),
    stations: L.stations.map((s) => ({ ...p(s), dir: d(s.dir) })),
  };
}

const tileLen = (a, b) => ((a + 2) % 4 === b ? 1 : CURVE);

/** Distance from the depot to every switch and station door. The depot tile itself is the first cell. */
function measure(L) {
  const go = (x, y, s) => {
    const t = L.tiles.get(key(x, y));
    if (t.st >= 0) { L.stations[t.st].at = s; return; }
    if (t.j >= 0) L.junctions[t.j].at = s;
    for (const o of t.out) go(x + DX[o], y + DY[o], s + tileLen(t.in, o));
  };
  go(L.entry.x, L.entry.y, 1);
}

/** Switch numbers run from the depot outwards. */
function renumber(L) {
  const order = L.junctions.map((_, i) => i).sort((a, b) => L.junctions[a].at - L.junctions[b].at || a - b);
  const now = []; // old number → new number
  order.forEach((old, i) => { now[old] = i; });
  const route = (r) => r.map((q) => ({ j: now[q.j], b: q.b }));
  L.junctions = order.map((i) => ({ ...L.junctions[i], taken: route(L.junctions[i].taken) }));
  for (const s of L.stations) s.route = route(s.route);
  for (const t of L.tiles.values()) if (t.j >= 0) t.j = now[t.j];
}

// ---------- the game ----------
export class SignalGame {
  constructor({ seed = 1, portrait = false, stage = 1 } = {}) {
    this.seed = seed >>> 0;
    this.lives = LIVES;
    this.delivered = 0; // the score
    this.wrong = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.points = 0; // with the streak bonus; pays the coins
    this.time = 0;
    this.events = []; // { type, ... } since the last drain()
    this.nextId = 1;
    this.stage = stage - 1;
    this.trains = [];
    this.nextStage(portrait);
  }

  /** Streak bonus: ×1, then one more for every five trains in a row. */
  get mult() { return Math.min(MAX_MULT, 1 + Math.floor(this.streak / COMBO_STEP)); }

  nextStage(portrait = false) {
    this.stage++;
    this.rules = stageRules(this.stage);
    this.layout = makeLayout(this.seed, this.stage, portrait);
    this.switches = this.layout.first.slice();
    this.trains = [];
    this.sent = 0;
    this.slips = 0; // wrong deliveries in this stage
    this.queue = this.timetable();
    this.phase = 'ready';
    this.wait = READY_TIME;
    this.sinceLast = 99;
    this.emit('stage', { stage: this.stage });
  }

  /** The colours of this stage's trains: every colour comes up equally often and at most twice in a row. */
  timetable() {
    const rng = mulberry32(this.seed * 3 + this.stage * 104729 + 5);
    const { stations: n, trains } = this.rules, out = [];
    let bag = [];
    while (out.length < trains) {
      if (!bag.length) for (let i = 0; i < n * 2; i++) bag.push(i % n);
      const [a, b] = out.slice(-2);
      let ok = bag.filter((c) => out.length < 2 || a !== b || c !== a);
      if (!ok.length) { bag = bag.concat(COLORS.slice(0, n).map((_, i) => i)); ok = bag.filter((c) => c !== a); }
      const c = ok[Math.floor(rng() * ok.length)];
      bag.splice(bag.indexOf(c), 1);
      out.push(c);
    }
    return out;
  }

  /** Seconds between train k and train k + 1 of this stage. */
  gap(k) {
    const { gap0, gap1, trains } = this.rules;
    return gap0 + (gap1 - gap0) * Math.min(1, k / Math.max(1, trains - 1));
  }
  /** The shortest gap a player can ask for by calling the next train early. */
  get minGap() { return Math.max(1.3, 2.1 / this.rules.speed); }

  emit(type, data) { this.events.push({ type, ...data }); }
  drain() { const e = this.events; this.events = []; return e; }

  /**
   * Tap a switch. It always moves: a train that has already reached it keeps to its branch, wagon and all
   * (see advance), so no switch is ever blocked and no train is lost because of the one before it.
   */
  flip(j) {
    if (this.phase === 'over' || this.phase === 'clear' || !(j in this.switches)) return false;
    this.switches[j] ^= 1;
    this.emit('flip', { j });
    return true;
  }

  /** Call the next train out early (for players who are ahead of the timetable). */
  hurry() {
    if (this.phase !== 'play' || !this.queue.length || this.sinceLast < this.minGap) return false;
    this.wait = 0;
    return true;
  }

  spawn() {
    const { x, y, dir } = this.layout.entry;
    const color = this.queue.shift();
    const t = {
      id: this.nextId++, color, s: OUT, state: 'rolling', wait: 0, k: 0, lost: false,
      segs: [{ x: x - DX[dir], y: y - DY[dir], a: opp(dir), b: dir, len: 1, s0: 0 }], end: 1, at: { x, y },
    };
    this.trains.push(t);
    this.sent++;
    this.wait = this.gap(this.sent - 1);
    this.sinceLast = 0;
    this.emit('spawn', { train: t });
  }

  /** The engine reaches the end of its known track: look at the tile ahead. */
  advance(t) {
    const tile = this.layout.tiles.get(key(t.at.x, t.at.y));
    let out = tile.out[0];
    if (tile.st >= 0) out = opp(tile.in); // straight on into the shed
    if (tile.j >= 0) {
      const b = this.switches[tile.j];
      out = tile.out[b];
      const need = this.layout.stations.find((s) => s.color === t.color).route[t.k];
      if (!t.lost && need && need.j === tile.j && need.b === b) t.k++;
      else if (!t.lost) { t.lost = true; this.emit('astray', { train: t, j: tile.j }); }
      this.emit('pass', { train: t, j: tile.j, b });
    }
    const len = tileLen(tile.in, out);
    t.segs.push({ x: tile.x, y: tile.y, a: tile.in, b: out, len, s0: t.end });
    t.end += len;
    if (tile.st >= 0) { t.station = tile.st; t.door = t.end - len; } else t.at = { x: tile.x + DX[out], y: tile.y + DY[out] };
  }

  arrive(t) {
    const st = this.layout.stations[t.station];
    if (st.color === t.color) {
      t.state = 'home';
      this.delivered++;
      this.streak++;
      this.bestStreak = Math.max(this.bestStreak, this.streak);
      const pts = 10 * this.mult;
      this.points += pts;
      this.emit('home', { train: t, station: t.station, streak: this.streak, mult: this.mult, points: pts });
      return;
    }
    t.state = 'bump';
    t.wait = BUMP_TIME;
    t.s = t.door - NOSE;
    const had = this.streak;
    this.streak = 0;
    this.wrong++;
    this.slips++;
    this.lives--;
    this.emit('wrong', { train: t, station: t.station, streak: had, lives: this.lives });
    if (this.lives <= 0) { this.phase = 'over'; this.emit('over', {}); }
  }

  move(t, dt) {
    if (t.state === 'bump') { t.wait -= dt; if (t.wait <= 0) t.state = 'gone'; return; }
    t.s += this.rules.speed * dt;
    if (t.state === 'rolling') {
      // look one nose ahead, so the train stops with its nose at a wrong door; switches count from the engine's middle
      while (t.station === undefined && t.s >= t.end) this.advance(t);
      const next = t.station === undefined ? this.layout.tiles.get(key(t.at.x, t.at.y)) : null;
      if (next?.st >= 0 && t.s + NOSE >= t.end) this.advance(t);
      if (t.station !== undefined && t.s + NOSE >= t.door) this.arrive(t);
    } else if (t.s > t.door + 0.7 + WAGON) t.state = 'gone';
  }

  /** Advance the whole game. Call it with the frame time; long frames are cut into small steps. */
  step(dt) {
    while (dt > 1e-9) { const d = Math.min(dt, 0.05); this.tick(d); dt -= d; }
  }
  tick(dt) {
    if (this.phase === 'over') { for (const t of this.trains) if (t.state !== 'rolling') this.move(t, dt); this.sweep(); return; }
    if (this.phase === 'ready') {
      this.wait -= dt;
      if (this.wait > 0) return;
      this.phase = 'play';
      this.wait = START_DELAY;
      this.emit('go', {});
      return;
    }
    if (this.phase === 'play') {
      this.time += dt;
      this.sinceLast += dt;
      if (this.queue.length) { this.wait -= dt; if (this.wait <= 0) this.spawn(); }
    }
    for (const t of this.trains) if (this.phase !== 'over' || t.state !== 'rolling') this.move(t, dt);
    this.sweep();
    if (this.phase === 'play' && !this.queue.length && this.trains.every((t) => t.state === 'home')) {
      this.phase = 'clear';
      this.wait = CLEAR_TIME;
      const heart = !this.slips && this.lives < LIVES;
      if (heart) this.lives++; // a stage without a mistake mends a heart
      this.emit('clear', { stage: this.stage, perfect: !this.slips, heart });
    } else if (this.phase === 'clear') {
      this.wait -= dt;
      if (this.wait <= 0) { this.phase = 'done'; this.emit('done', {}); } // the caller starts the next stage: it knows the screen's shape
    }
  }
  sweep() { if (this.trains.some((t) => t.state === 'gone')) this.trains = this.trains.filter((t) => t.state !== 'gone'); }

  /**
   * The next train that still can and must go through switch j: { train, b: the branch it needs, eta: seconds } or null.
   * Used for the beginner's helping hand and by the test players.
   */
  wanted(j) {
    let best = null;
    for (const t of this.trains) {
      if (t.lost || t.state !== 'rolling') continue;
      const step = this.layout.stations.find((s) => s.color === t.color).route.slice(t.k).find((r) => r.j === j);
      if (step && (!best || t.s > best.train.s)) best = { train: t, b: step.b };
    }
    if (best) best.eta = (this.layout.junctions[j].at - best.train.s) / this.rules.speed;
    return best;
  }
}

/** Where a point `back` cells behind the engine is: { seg, t } with t from 0 to 1 along that tile (it may lie before 0). */
export function along(train, back, out = { seg: null, t: 0 }) {
  const s = train.s - back, segs = train.segs;
  let i = segs.length - 1;
  while (i > 0 && s < segs[i].s0) i--;
  out.seg = segs[i];
  out.t = (s - segs[i].s0) / segs[i].len;
  return out;
}

/** Coins for a game: a little for every train, more for long streaks. The host caps it. */
export const coinsFor = (g) => Math.round(g.points / 40) + (g.stage - 1) * 2;
