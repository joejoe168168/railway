// Long Train: the rules, with no DOM and no three.js (tests/arcade-snake.test.mjs plays whole games in node).
//
// The engine drives from cell to cell. cells[0] is the engine's cell, cells[i + 1] carries wagon i, and they all are
// `prog` (0 → 1) of the way through their own cell, so the view can put every car on the same smooth curve.
//   cell = { id, x, y, h, out }   h = heading on the way in, out = heading on the way out (h !== out: a curve)
// The rules run in fixed ticks, so the same seed and the same inputs at the same times give the same game,
// whatever the frame rate.
import { DX, DY, opp, turn as turned, mulberry32 } from '../level.js';

export const TICK = 1 / 120;
export const KINDS = 8;          // kinds of passenger and cargo, each with its own wagon (snake.js draws them)
export const COMMIT = 0.4;       // a turn pressed before this point of a cell still happens in that cell
export const CRASH_AT = 0.6;     // the nose touches what is in the next cell here
export const GRACE = 0.14;       // seconds pressed against it before it counts: a late turn still saves you
export const QUEUE = 2;          // turns remembered for the next cells
export const ROCK_WARN = 1.8;    // seconds between the warning on the ground and the rock
export const POWER_LIFE = 13;    // seconds a power-up waits to be picked up
export const TUNNEL_LIFE = 24;
export const POWER_TIME = { star: 9, clock: 7, magnet: 9 };
const COMBO_CELLS = 12;          // pick up the next one within this many cells to keep the combo going

export const MAX_COINS = 60;     // what one game can pay (MAX_ARCADE_COINS in arcade.js)
/** Cells per second: a gentle rise for the first 45 wagons, then slower but without end for the experts. */
export const speedAt = (score) => Math.min(7, score < 45 ? 2 + score * 0.05 : 4.25 + (score - 45) * 0.012);
/** Coins for dropping off n wagons at once: long trains are worth much more per wagon. */
export const dropBonus = (n) => Math.floor(n / 2 + (n * n) / 20);
export const starsFor = (score) => (score >= 25 ? 3 : score >= 12 ? 2 : score >= 5 ? 1 : 0);

export function createGame({ seed = 1, w = 13, h = 8 } = {}) {
  const heading = w >= h ? 1 : 0;
  const x = heading === 1 ? 2 : Math.floor(w / 2), y = heading === 1 ? Math.floor(h / 2) : h - 3;
  const g = {
    seed, w, h, rng: mulberry32(seed), time: 0, acc: 0, steps: 0, nextId: 2,
    cells: [{ id: 1, x, y, h: heading, out: heading }], prog: 0, gone: null, queue: [], grace: 0,
    wagons: [], pending: [], score: 0, longest: 0, coins: 0, delivered: 0, drops: 0, world: 0,
    combo: 0, bestCombo: 0, lastPick: -99, bumper: 1,
    pickups: [], powers: [], rocks: [], station: null, tunnel: null, active: { star: 0, clock: 0, magnet: 0 }, waited: 0,
    nextRock: 5, nextPower: 4, sinceDrop: 0,
    hold: 1.4, after: null, over: null, events: [],
  };
  // the first passenger waits straight ahead: the first thing a new player does is a success
  g.pickups.push({ id: g.nextId++, kind: 0, x: x + DX[heading] * 4, y: y + DY[heading] * 4 });
  fill(g);
  return g;
}

const pay = (g, n) => { g.coins = Math.min(MAX_COINS, g.coins + n); };
const emit = (g, t, data = {}) => { g.events.push({ t, ...data }); };
/** The events since the last call (the view turns them into sounds and sparkles). */
export function drain(g) { const e = g.events; g.events = []; return e; }

// ---------- the board ----------
const at = (list, x, y) => list.find((c) => c.x === x && c.y === y);
export const inGrid = (g, x, y) => x >= 0 && y >= 0 && x < g.w && y < g.h;
export const tunnelAt = (g, x, y) => (g.tunnel ? g.tunnel.ends.findIndex((e) => e.x === x && e.y === y) : -1);
const solidRock = (g, x, y) => g.rocks.some((r) => r.t <= 0 && r.x === x && r.y === y);
/**
 * What the engine would hit in this cell: 'edge' | 'rock' | 'tail' | null. The last wagon's cell is free: it
 * moves on at the same moment (a new wagon waits a cell when needed). Inside a tunnel the train may pass itself.
 */
export function hits(g, x, y) {
  if (!inGrid(g, x, y)) return 'edge';
  if (solidRock(g, x, y)) return 'rock';
  if (tunnelAt(g, x, y) >= 0) return null;
  for (let i = 1; i < g.cells.length - 1; i++) if (g.cells[i].x === x && g.cells[i].y === y) return 'tail';
  return null;
}
/** The cell after the engine's, leaving through `out`. */
export function nextCell(g, out = g.cells[0].out) {
  const c = g.cells[0];
  return c.to ? c.to : { x: c.x + DX[out], y: c.y + DY[out] };
}
const ahead = (g, out) => { const n = nextCell(g, out); return hits(g, n.x, n.y); };

/** How many cells can be reached from x, y without passing rocks (or, with `body`, the train itself). */
export function reach(g, x, y, body = false, extra = null) {
  const wall = (a, b) => !inGrid(g, a, b) || g.rocks.some((r) => r.x === a && r.y === b) || (extra && extra.x === a && extra.y === b) || (body && hits(g, a, b));
  if (wall(x, y)) return 0;
  const seen = new Set([y * g.w + x]), todo = [[x, y]];
  while (todo.length) {
    const [a, b] = todo.pop();
    for (let d = 0; d < 4; d++) {
      const nx = a + DX[d], ny = b + DY[d], k = ny * g.w + nx;
      if (!seen.has(k) && !wall(nx, ny)) { seen.add(k); todo.push([nx, ny]); }
    }
  }
  return seen.size;
}

const dist = (g, x, y) => Math.abs(g.cells[0].x - x) + Math.abs(g.cells[0].y - y);
const margin = (g, x, y) => Math.min(x, y, g.w - 1 - x, g.h - 1 - y);
const taken = (g, x, y) => !!(at(g.cells, x, y) || at(g.pickups, x, y) || at(g.powers, x, y) || at(g.rocks, x, y) || (g.station && g.station.x === x && g.station.y === y) || tunnelAt(g, x, y) >= 0);
/** Straight ahead of the engine, within n cells (also ahead of a turn already asked for). */
function inFront(g, x, y, n) {
  for (const d of new Set([g.cells[0].h, g.cells[0].out, ...g.queue])) for (let k = 1; k <= n; k++) if (g.cells[0].x + DX[d] * k === x && g.cells[0].y + DY[d] * k === y) return true;
  return false;
}
/** A random free cell for which ok(x, y) holds, or null. */
function place(g, ok) {
  const list = [];
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) if (!taken(g, x, y) && ok(x, y)) list.push({ x, y });
  return list.length ? list[Math.floor(g.rng() * list.length)] : null;
}
const rockNear = (g, x, y) => [0, 1, 2, 3].some((d) => at(g.rocks, x + DX[d], y + DY[d]));

/** Would a rock here still leave every free cell reachable, with two ways in and out (no dead ends)? */
function rockFits(g, x, y) {
  if (dist(g, x, y) < 4 || inFront(g, x, y, 6)) return false;
  const spots = [...(g.station ? [g.station] : []), ...(g.tunnel ? g.tunnel.ends : []), ...g.pickups, ...g.powers];
  if (spots.some((s) => Math.abs(s.x - x) + Math.abs(s.y - y) < 2)) return false;
  const wall = (a, b) => !inGrid(g, a, b) || (a === x && b === y) || !!at(g.rocks, a, b);
  for (let d = 0; d < 4; d++) {
    const a = x + DX[d], b = y + DY[d];
    if (!wall(a, b) && [0, 1, 2, 3].filter((k) => !wall(a + DX[k], b + DY[k])).length < 2) return false;
  }
  return reach(g, g.cells[0].x, g.cells[0].y, false, { x, y }) === g.w * g.h - g.rocks.length - 1;
}
function addRock(g, t) {
  const c = place(g, (x, y) => rockFits(g, x, y));
  if (!c) return false;
  g.rocks.push({ id: g.nextId++, ...c, t });
  if (t > 0) emit(g, 'warn', c);
  return true;
}

/** Keep enough passengers and cargo waiting. Beginners find them away from the edge. */
function fill(g) {
  const want = g.score < 10 ? 2 : 3;
  while (g.pickups.length < want) {
    const m = g.score < 8 ? 1 : 0;
    const c = place(g, (x, y) => dist(g, x, y) >= 3 && margin(g, x, y) >= m) || place(g, (x, y) => dist(g, x, y) >= 2);
    if (!c) return;
    const last = g.pickups.at(-1)?.kind;
    let kind = Math.floor(g.rng() * KINDS);
    if (kind === last) kind = (kind + 1) % KINDS; // no two the same next to each other: a varied train
    g.pickups.push({ id: g.nextId++, kind, ...c });
  }
}

export const stationAt = (g) => Math.min(16, 6 + g.drops * 2); // wagons needed before the next station opens
function openThings(g) {
  if (!g.station && g.wagons.length + g.pending.length >= stationAt(g)) {
    const c = place(g, (x, y) => dist(g, x, y) >= 4 && margin(g, x, y) >= 2 && !rockNear(g, x, y));
    if (c) { g.station = { id: g.nextId++, ...c }; emit(g, 'station', c); }
  }
  if (g.score >= g.nextRock) {
    g.nextRock = g.score + 3;
    if (g.rocks.length < Math.min(9, 3 + g.world * 2)) addRock(g, ROCK_WARN);
  }
  if (g.score >= g.nextPower && !g.powers.length) {
    g.nextPower = g.score + 4 + Math.floor(g.rng() * 3);
    const kinds = ['clock', 'star', 'magnet'];
    if (g.score >= 9 && !g.tunnel) kinds.push('tunnel', 'tunnel');
    const kind = g.score < 8 ? 'star' : kinds[Math.floor(g.rng() * kinds.length)];
    if (kind === 'tunnel') openTunnel(g);
    else {
      const c = place(g, (x, y) => dist(g, x, y) >= 3 && margin(g, x, y) >= 1);
      if (c) { const p = { id: g.nextId++, kind, ...c, life: POWER_LIFE }; g.powers.push(p); emit(g, 'power', { kind, ...c }); }
    }
  }
}
function openTunnel(g) {
  // room all round both ends: you always come out with a clear cell or two ahead
  const ok = (x, y) => dist(g, x, y) >= 3 && margin(g, x, y) >= 2 && !rockNear(g, x, y) && !inFront(g, x, y, 3) && !(g.station && Math.abs(g.station.x - x) + Math.abs(g.station.y - y) < 2);
  const a = place(g, ok);
  const b = a && place(g, (x, y) => ok(x, y) && Math.abs(a.x - x) + Math.abs(a.y - y) >= 4);
  if (!b) return;
  g.tunnel = { id: g.nextId++, ends: [a, b], life: TUNNEL_LIFE };
  emit(g, 'tunnel', { ends: [a, b] });
}

// ---------- steering ----------
/** The heading the train will have once every turn asked for so far is done. */
export const lastHeading = (g) => (g.queue.length ? g.queue[g.queue.length - 1] : g.cells[0].out);

/** Go towards d (0 = up, 1 = right, 2 = down, 3 = left on the screen). Asking for the way back is ignored. */
export function steer(g, d) {
  if (g.over) return false;
  const c = g.cells[0];
  if (!c.to && ahead(g, c.out)) {
    // about to crash: any way out of this cell will do, right up to the last moment
    if (d === c.out || d === opp(c.h)) return false;
    g.queue.length = 0;
    bend(g, d);
    return true;
  }
  // "no, the other way!": a turn that has not started yet can still be swapped
  if (g.queue.length === 1 && d === opp(g.queue[0]) && d !== opp(c.out)) { g.queue[0] = d; g.waited = 0; return true; }
  const from = lastHeading(g);
  if (d === from || d === opp(from) || g.queue.length >= QUEUE) return false;
  const locked = c.to || c.from; // inside a tunnel: the turn waits until the train is out
  if (!g.queue.length && !locked && c.out === c.h && g.prog < COMMIT && !ahead(g, d)) bend(g, d);
  else g.queue.push(d);
  return true;
}
/** Turn left or right as the driver sees it. */
export const turn = (g, a) => steer(g, turned(lastHeading(g), a));
/** Forget the turns that have not started yet. */
export function straight(g) { g.queue.length = 0; }

function bend(g, d) {
  const c = g.cells[0];
  c.out = d;
  emit(g, 'turn', { late: g.prog, saved: g.grace > 0 });
  g.grace = 0;
}

// ---------- time ----------
export function step(g, dt) {
  g.acc += dt;
  while (g.acc >= TICK - 1e-9) { g.acc -= TICK; if (!g.over) tick(g); }
}
export const speed = (g) => speedAt(g.score) * (g.active.clock > 0 ? 0.6 : 1);

function tick(g) {
  if (g.hold > 0) {
    g.hold -= TICK;
    if (g.hold <= 0) { g.hold = 0; const f = g.after; g.after = null; if (f === 'world') newWorld(g); else emit(g, 'go'); }
    return;
  }
  g.time += TICK;
  timers(g);
  const c = g.cells[0], move = speed(g) * TICK;
  if (g.prog < CRASH_AT + move && !c.to) {
    const what = ahead(g, c.out);
    if (what) {
      g.prog = Math.min(CRASH_AT, g.prog + move);
      if (g.prog >= CRASH_AT && (g.grace += TICK) >= GRACE) crash(g, what);
      return;
    }
  }
  g.grace = 0;
  g.prog += move;
  if (g.station && g.prog >= 0.3 && c.x === g.station.x && c.y === g.station.y && g.wagons.length + g.pending.length) { g.prog = 0.3; deliver(g); return; }
  if (g.prog >= 1) enter(g);
}

function timers(g) {
  for (const k of Object.keys(g.active)) if (g.active[k] > 0 && (g.active[k] -= TICK) <= 0) { g.active[k] = 0; emit(g, 'powerEnd', { kind: k }); }
  for (let i = g.powers.length - 1; i >= 0; i--) if ((g.powers[i].life -= TICK) <= 0) g.powers.splice(i, 1);
  for (const r of g.rocks) {
    if (r.t <= 0) continue;
    r.t -= TICK;
    if (r.t > 0) continue;
    // never on top of the train or just in front of it: the rock waits until there is room
    if (at(g.cells, r.x, r.y) || dist(g, r.x, r.y) < 4 || inFront(g, r.x, r.y, 4)) r.t = 0.25;
    else { r.t = 0; emit(g, 'rock', { x: r.x, y: r.y }); }
  }
  if (g.tunnel && (g.tunnel.life -= TICK) <= 0 && !g.cells.some((c) => tunnelAt(g, c.x, c.y) >= 0) && !g.tunnel.ends.some((e) => inFront(g, e.x, e.y, 2))) { g.tunnel = null; emit(g, 'tunnelEnd'); }
}

function enter(g) {
  const from = g.cells[0], n = nextCell(g), h = from.out;
  const cell = { id: g.nextId++, x: n.x, y: n.y, h, out: h };
  if (from.to) cell.from = true; // just came through a tunnel
  else {
    const end = tunnelAt(g, n.x, n.y);
    if (end >= 0) { cell.to = { ...g.tunnel.ends[1 - end] }; emit(g, 'dive', { x: n.x, y: n.y }); }
  }
  const tail = g.cells[g.cells.length - 1];
  g.cells.unshift(cell);
  // a new wagon joins at the back, unless the engine is driving into that very cell: then it waits one step
  if (g.pending.length && !(tail.x === n.x && tail.y === n.y)) { g.wagons.push(g.pending.shift()); g.longest = Math.max(g.longest, g.wagons.length); emit(g, 'wagon'); }
  else g.gone = g.cells.pop(); // (the cell just behind the last wagon: its back wheels may still be there)
  g.prog -= 1;
  g.steps++;
  collect(g);
  if (g.queue.length && !cell.to && !cell.from) {
    // a turn asked for a little early (something solid is still beside the train, the way ahead is free)
    // waits up to two cells for room, then it is forgotten
    if (ahead(g, g.queue[0]) && !ahead(g, h)) { if (++g.waited > 2) { g.queue.length = 0; g.waited = 0; } }
    else { g.waited = 0; bend(g, g.queue.shift()); }
  }
  openThings(g);
}

function collect(g) {
  const c = g.cells[0], far = g.active.magnet > 0 ? 2 : 0;
  for (let i = g.pickups.length - 1; i >= 0; i--) {
    const p = g.pickups[i], d = dist(g, p.x, p.y);
    if (d > far) continue;
    g.pickups.splice(i, 1);
    const n = g.active.star > 0 ? 2 : 1;
    for (let k = 0; k < n; k++) g.pending.push(p.kind);
    g.score += n;
    g.combo = g.steps - g.lastPick <= COMBO_CELLS ? g.combo + 1 : 1;
    g.bestCombo = Math.max(g.bestCombo, g.combo);
    g.lastPick = g.steps;
    pay(g, Math.floor(g.score / 2) - Math.floor((g.score - n) / 2) + (g.combo >= 3 ? 1 : 0)); // a coin for every second wagon, and for a combo
    emit(g, 'pickup', { id: p.id, kind: p.kind, x: p.x, y: p.y, n, combo: g.combo });
  }
  const k = g.powers.findIndex((p) => p.x === c.x && p.y === c.y);
  if (k >= 0) {
    const [p] = g.powers.splice(k, 1);
    g.active[p.kind] = POWER_TIME[p.kind];
    if (p.kind === 'star') pay(g, 3);
    emit(g, 'powerUp', { id: p.id, kind: p.kind, x: p.x, y: p.y });
  }
  fill(g);
}

/** Drive-through station: every wagon is dropped off, and the next stop is in another world. */
function deliver(g) {
  const kinds = [...g.wagons], n = kinds.length + g.pending.length, coins = dropBonus(n), { x, y } = g.station;
  pay(g, coins);
  g.delivered += n;
  g.drops++;
  g.longest = Math.max(g.longest, n);
  const cells = g.cells.splice(1);
  g.gone = null;
  g.wagons = []; g.pending = []; g.queue = [];
  g.hold = 1.5;
  g.after = 'world';
  emit(g, 'deliver', { n, coins, kinds, cells, x, y });
}
function newWorld(g) {
  g.world++;
  g.station = g.tunnel = null;
  g.pickups = []; g.powers = []; g.rocks = [];
  g.nextRock = g.score + 3;
  for (let i = 0; i < Math.min(6, g.world + 1); i++) addRock(g, 0);
  fill(g);
  g.hold = 1.1;
  emit(g, 'world', { world: g.world });
}

function crash(g, what) {
  if (!g.bumper) { g.over = what; emit(g, 'crash', { what }); return; }
  // the bumper: bounce off and carry on, once per game
  g.bumper = 0;
  g.grace = 0;
  g.queue = [];
  g.hold = 0.8;
  const c = g.cells[0], ways = [c.h, turned(c.h, 'L'), turned(c.h, 'R')];
  const room = (d) => { const n = nextCell(g, d); return ahead(g, d) ? 0 : reach(g, n.x, n.y, true); };
  let best = ways.reduce((a, b) => (room(b) > room(a) ? b : a));
  const cut = { cells: [], kinds: [] };
  if (room(best) < 6) {
    // boxed in: knock a way out (a rock breaks, or the wagons in the way are let go)
    const open = ways.map((d) => ({ d, ...nextCell(g, d) })).filter((n) => inGrid(g, n.x, n.y));
    const n = open.find((o) => solidRock(g, o.x, o.y)) || open.find((o) => hits(g, o.x, o.y) === 'tail') || open[0];
    best = n.d;
    g.rocks = g.rocks.filter((r) => r.x !== n.x || r.y !== n.y);
    const i = g.cells.findIndex((q, k) => k > 0 && q.x === n.x && q.y === n.y);
    if (i > 0) { cut.cells = g.cells.splice(i); g.gone = null; cut.kinds = g.wagons.splice(i - 1); }
  }
  c.out = best;
  emit(g, 'bump', { what, ...cut });
}
