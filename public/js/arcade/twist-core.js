// Track Twist rules: tiles, turning, following the line, the puzzle generator and the solver that sets par.
// No DOM and no three.js, so tests/arcade-twist.test.mjs covers all of it.
//
// Sides and headings are level.js's: 0=N 1=E 2=S 3=W. Cells are numbered row by row: i = y * w + x.
// A cell is { k, r } plus lock / star / pair:
//   S straight   r 0,2 joins N-S, r 1,3 joins E-W (it looks the same after two turns)
//   C curve      joins sides r and r+1
//   X crossing   two straight lines, one over the other; turning it changes nothing
//   T tunnel     bolted down, one mouth on side r; a train that goes in comes out of cell `pair`
//   R rock       no track
// A turn is always a quarter clockwise: r+1. Puzzles are made "tall" (START below, GOAL above); rotatePuzzle
// makes the same puzzle lie down for wide screens. A rotation keeps every tap count, a mirror would not.
import { DX, DY, opp, mulberry32 } from '../level.js';

// ---- one run: eight stages, each adding something ----
// len: tiles on the made route. locks / stars / rocks: how many (rocks: share of the free cells). cross, tunnel: at most.
export const STAGES = [
  { w: 4, h: 4, len: 6, theme: 'meadow' },
  { w: 4, h: 5, len: 9, stars: 1, theme: 'candy' },
  { w: 5, h: 5, len: 11, stars: 1, locks: 2, theme: 'autumn' },
  { w: 5, h: 6, len: 13, stars: 1, locks: 2, rocks: 0.3, theme: 'garden' },
  { w: 6, h: 6, len: 15, stars: 2, locks: 2, rocks: 0.15, cross: 1, theme: 'snow' },
  { w: 6, h: 7, len: 22, stars: 2, locks: 2, rocks: 0.2, tunnel: 1, theme: 'mountain' },
  { w: 7, h: 7, len: 21, stars: 3, locks: 3, rocks: 0.15, cross: 2, theme: 'toy' },
  { w: 7, h: 8, len: 28, stars: 3, locks: 4, rocks: 0.2, cross: 1, tunnel: 1, theme: 'reef' },
];
export const DAILY_STAGES = [1, 4, 7]; // the daily puzzle is three stages: small, middle, big
const ENDLESS_THEMES = ['city', 'desert', 'space', 'dino', 'meadow', 'candy', 'autumn', 'garden', 'snow', 'mountain', 'toy', 'reef'];

/** What stage n (from 0) of a mode looks like. */
export function stageSpec(mode, n) {
  if (mode === 'daily') return STAGES[DAILY_STAGES[n]];
  if (mode === 'endless') return { ...STAGES[2 + (n * 3 + (n >> 1)) % 6], theme: ENDLESS_THEMES[n % ENDLESS_THEMES.length] };
  return STAGES[n];
}
export const stageCount = (mode) => (mode === 'daily' ? DAILY_STAGES.length : mode === 'endless' ? Infinity : STAGES.length);
/** The seed of stage n in a run started from `seed`. */
export const stageSeed = (seed, n) => (Math.imul(seed ^ 0x5bd1e995, 0x9e3779b1) + Math.imul(n + 1, 0x85ebca6b)) >>> 0;
/** Everybody gets the same puzzles on the same date ('2026-01-31'). */
export function dailySeed(date) {
  let h = 2166136261;
  for (const c of 'twist' + date) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

// ---- tiles ----
/** Which side a train that enters tile k (turned r) from side `a` leaves by, or -1. Tunnels are followed by trace(). */
export function exitSide(k, r, a) {
  if (k === 'X') return opp(a);
  if (k === 'S') return a % 2 === r % 2 ? opp(a) : -1;
  if (k === 'C') return a === r % 4 ? (r + 1) % 4 : a === (r + 1) % 4 ? r % 4 : -1;
  return -1;
}
/** Quarter turns until tile k (turned r) joins sides a and b, or -1 if it never can. */
export function turnsFor(k, r, a, b) {
  const max = k === 'S' ? 2 : k === 'C' ? 4 : k === 'X' ? 1 : 0;
  for (let n = 0; n < max; n++) if (exitSide(k, (r + n) % 4, a) === b) return n;
  return -1;
}
export const canTurn = (c) => !c.lock && (c.k === 'S' || c.k === 'C');
/** The cell next to i on side d, or -1 off the board. */
export function neighbour(p, i, d) {
  const x = (i % p.w) + DX[d], y = Math.floor(i / p.w) + DY[d];
  return x < 0 || y < 0 || x >= p.w || y >= p.h ? -1 : y * p.w + x;
}

/**
 * Follow the line from START as the tiles lie now (rot: quarter turns per cell).
 * line: [{ i, a, b }] in travel order (a tunnel gives two entries, b = -1 going in and a = -1 coming out).
 * next: the cell where the line stops (a tile that needs turning), or -1. stars: collected cells.
 */
export function trace(p, rot) {
  const line = [], stars = [];
  let i = p.start.i, a = p.start.a;
  for (let guard = p.cells.length * 2 + 4; guard > 0; guard--) {
    const c = p.cells[i];
    let b = -1;
    if (c.k === 'T') {
      if (c.r !== a) return { line, joined: false, next: i, stars };
      line.push({ i, a, b: -1 });
      i = c.pair;
      b = p.cells[i].r;
      line.push({ i, a: -1, b });
    } else {
      b = exitSide(c.k, rot[i], a);
      if (b < 0) return { line, joined: false, next: i, stars };
      line.push({ i, a, b });
      if (c.star && !stars.includes(i)) stars.push(i);
    }
    if (i === p.goal.i && b === p.goal.b) return { line, joined: true, next: -1, stars };
    const n = neighbour(p, i, b);
    if (n < 0) return { line, joined: false, next: -1, stars };
    i = n;
    a = opp(b);
  }
  return { line, joined: false, next: -1, stars }; // cannot happen: a line that starts outside never bites its tail
}

/**
 * The fewest taps that join START to GOAL through every star, from the tiles as they lie (rot).
 * Best-first search over whole routes. The estimate is the exact cost when a tile might be used twice
 * (cheap to work out backwards from GOAL), which is never too high, so the first route found is the best.
 * Returns { cost, line, exact } or null when there is none. exact is false if the search gave up (cap).
 */
export function solve(p, rot, { cap = 60000 } = {}) {
  const N = p.cells.length, starCells = [];
  p.cells.forEach((c, i) => { if (c.star) starCells.push(i); });
  const M = 1 << starCells.length, full = M - 1;
  const bit = new Int32Array(N);
  starCells.forEach((i, k) => { bit[i] = 1 << k; });
  // state: about to enter cell i from side a, with the stars in `mask` collected so far
  const states = N * 4 * M, GOAL = states;
  const moves = new Array(states).fill(null); // flat [cost, state, ...]
  const into = Array.from({ length: states + 1 }, () => []); // the same moves, backwards
  for (let i = 0; i < N; i++) {
    const c = p.cells[i];
    if (c.k === 'R') continue;
    for (let a = 0; a < 4; a++) {
      const outs = []; // [cost, from cell, side]
      if (c.k === 'T') { if (c.r === a) outs.push([0, c.pair, p.cells[c.pair].r]); }
      else for (let b = 0; b < 4; b++) {
        const n = b === a ? -1 : turnsFor(c.k, rot[i], a, b);
        if (n === 0 || (n > 0 && !c.lock)) outs.push([n, i, b]);
      }
      for (let mask = 0; mask < M; mask++) {
        const s = (i * 4 + a) * M + mask, m2 = mask | bit[i], list = [];
        for (const [cost, j, b] of outs) {
          const n = neighbour(p, j, b);
          const to = j === p.goal.i && b === p.goal.b ? (m2 === full ? GOAL : -1) : n < 0 ? -1 : (n * 4 + opp(b)) * M + m2;
          if (to < 0) continue;
          list.push(cost, to);
          into[to].push(cost, s);
        }
        moves[s] = list;
      }
    }
  }
  // cheapest way on from every state (costs are 0-3: a list per cost is enough of a queue)
  const left = new Int32Array(states + 1).fill(-1), queue = [[GOAL]];
  for (let d = 0; d < queue.length; d++) {
    const q = queue[d] || [];
    for (let k = 0; k < q.length; k++) {
      const s = q[k];
      if (left[s] >= 0) continue;
      left[s] = d;
      for (let m = 0; m < into[s].length; m += 2) if (left[into[s][m + 1]] < 0) (queue[d + into[s][m]] ||= []).push(into[s][m + 1]);
    }
  }
  const s0 = (p.start.i * 4 + p.start.a) * M;
  if (left[s0] < 0) return null;
  const cellOf = (s) => Math.floor(s / M / 4), sideOf = (s) => Math.floor(s / M) % 4;
  // may the route `node` go into state s? A tile is one piece of track: only a crossing can be used twice, once each way
  const free = (node, s) => {
    const i = cellOf(s), a = sideOf(s), c = p.cells[i];
    for (let n = node; n; n = n.from) {
      const j = cellOf(n.s);
      if (j === i ? c.k !== 'X' || sideOf(n.s) % 2 === a % 2 : c.k === 'T' && c.pair === j) return false;
    }
    return true;
  };
  const open = [];
  (open[left[s0]] ||= []).push({ s: s0, g: 0, from: null });
  let seen = 0;
  for (let f = 0; f < open.length; f++) {
    const q = open[f];
    while (q?.length) {
      const node = q.pop(); // the newest first: with equal estimates it runs straight for the goal
      if (node.s === GOAL) return { cost: node.g, line: routeLine(p, node, cellOf, sideOf), exact: true };
      if (++seen > cap) return { cost: Infinity, line: null, exact: false };
      const list = moves[node.s];
      for (let m = 0; m < list.length; m += 2) {
        const to = list[m + 1], g = node.g + list[m];
        if (left[to] < 0 || (to !== GOAL && !free(node, to))) continue;
        (open[g + left[to]] ||= []).push({ s: to, g, from: node });
      }
    }
  }
  return null;
}
function routeLine(p, goal, cellOf, sideOf) {
  const steps = [], line = [];
  for (let n = goal.from; n; n = n.from) steps.unshift({ i: cellOf(n.s), a: sideOf(n.s) });
  steps.forEach(({ i, a }, k) => {
    const c = p.cells[i], b = k + 1 < steps.length ? opp(steps[k + 1].a) : p.goal.b;
    if (c.k === 'T') line.push({ i, a, b: -1 }, { i: c.pair, a: -1, b });
    else line.push({ i, a, b });
  });
  return line;
}

// ---- the generator ----
const shuffle = (rng, list) => { for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; } return list; };

/** A random route from the bottom edge to the top edge, as cells in order. A cell in it twice is a crossing. */
function makeRoute(rng, { w, h, len, cross = 0 }) {
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : y * w + x);
  const sx = Math.floor(rng() * w), gx = Math.floor(rng() * w), turnY = 1 + Math.floor(rng() * (h - 2));
  const route = [];
  for (let y = h - 1; y > turnY; y--) route.push(at(sx, y));
  for (let x = sx; x !== gx; x += Math.sign(gx - sx)) route.push(at(x, turnY));
  for (let y = turnY; y >= 0; y--) route.push(at(gx, y));
  const used = new Set(route);
  const step = (i, d) => at((i % w) + DX[d], Math.floor(i / w) + DY[d]);
  const heading = (i, j) => [0, 1, 2, 3].find((d) => step(i, d) === j);
  // push one step of the route out sideways (two more tiles) until it is long enough: never crosses itself
  for (let miss = 0; route.length < len && miss < 60;) {
    const k = Math.floor(rng() * (route.length - 1)), d = (heading(route[k], route[k + 1]) + (rng() < 0.5 ? 1 : 3)) % 4;
    const a = step(route[k], d), b = step(route[k + 1], d);
    if (a < 0 || b < 0 || used.has(a) || used.has(b)) { miss++; continue; }
    route.splice(k + 1, 0, a, b);
    used.add(a).add(b);
    miss = 0;
  }
  // a crossing: instead of turning at a tile, run straight over it and loop round the other way
  for (let miss = 0; cross > 0 && miss < 40; miss++) {
    const k = Math.floor(rng() * route.length), c = route[k];
    if (route.indexOf(c) !== route.lastIndexOf(c)) continue;
    const h1 = k ? heading(route[k - 1], c) : 0, h2 = k < route.length - 1 ? heading(c, route[k + 1]) : 0;
    if (h1 % 2 === h2 % 2) continue;
    const loop = [step(c, h1), 0, step(c, opp(h2))];
    if (loop[0] < 0 || loop[2] < 0) continue;
    loop[1] = step(loop[0], opp(h2));
    if (loop.some((i) => i < 0 || used.has(i))) continue;
    route.splice(k + 1, 0, ...loop, c);
    for (const i of loop) used.add(i);
    cross--;
  }
  return { route, heading };
}

/** One try at a puzzle: route, fillers, scramble. solvedR holds the turns that join the made route. */
function attempt(rng, spec) {
  const { w, h, locks = 0, stars = 0, rocks = 0, tunnel = 0, cross = 0 } = spec;
  const { route, heading } = makeRoute(rng, spec);
  const last = route.length - 1;
  let line = route.map((i, k) => ({ i, a: k ? opp(heading(route[k - 1], i)) : 2, b: k < last ? heading(i, route[k + 1]) : 0 }));
  const count = (i) => line.reduce((n, v) => n + (v.i === i), 0);
  const cells = Array.from({ length: w * h }, () => null);
  if (tunnel) {
    // cut a stretch out of the route: in at one hill, out at another far enough away
    const cuts = [];
    for (let m = 1; m < last - 4; m++) for (let n = m + 4; n < last; n++) {
      const a = route[m], b = route[n], far = Math.abs((a % w) - (b % w)) + Math.abs(Math.floor(a / w) - Math.floor(b / w));
      if (far >= 3 && last - (n - m) >= 9 && count(a) === 1 && count(b) === 1) cuts.push([m, n]);
    }
    if (cuts.length) {
      const [m, n] = cuts[Math.floor(rng() * cuts.length)], A = line[m], B = line[n];
      cells[A.i] = { k: 'T', r: A.a, lock: true, pair: B.i };
      cells[B.i] = { k: 'T', r: B.b, lock: true, pair: A.i };
      line = [...line.slice(0, m), { ...A, b: -1 }, { ...B, a: -1 }, ...line.slice(n + 1)];
    }
  }
  for (const { i, a, b } of line) {
    if (cells[i]?.k === 'T') continue;
    if (cells[i]) cells[i] = { k: 'X', r: 0 };
    else if (opp(a) === b) cells[i] = { k: 'S', r: a % 2 };
    else cells[i] = { k: 'C', r: (a + 1) % 4 === b ? a : b };
  }
  const solvedR = cells.map((c) => (c ? c.r : -1));
  const turners = shuffle(rng, [...new Set(line.map((v) => v.i))].filter((i) => canTurn(cells[i])));
  for (const i of turners.slice(0, Math.min(locks, turners.length - 4))) cells[i].lock = true;
  // stars: spread along the line, never on the first or last tile
  const spots = [...new Set(line.slice(1, -1).map((v) => v.i))].filter((i) => cells[i].k !== 'T');
  for (let k = 0; k < stars; k++) {
    const from = Math.floor((k * spots.length) / stars), to = Math.floor(((k + 1) * spots.length) / stars);
    if (to > from) cells[spots[from + Math.floor(rng() * (to - from))]].star = true;
  }
  for (let i = 0; i < cells.length; i++) {
    if (cells[i]) continue;
    const v = rng();
    cells[i] = rng() < rocks ? { k: 'R', r: 0 } : { k: cross && v < 0.08 ? 'X' : v < 0.5 ? 'S' : 'C', r: Math.floor(rng() * 4) };
  }
  // scramble the route: most tiles end up wrong, a few stay right as a friendly start
  for (const i of turners) if (!cells[i].lock) cells[i].r = (cells[i].r + (rng() < 0.12 ? 0 : 1 + Math.floor(rng() * 3))) % 4;
  return { w, h, cells, start: { i: line[0].i, a: 2 }, goal: { i: line[line.length - 1].i, b: 0 }, made: line, solvedR };
}

export const startRot = (p) => p.cells.map((c) => c.r);

/**
 * A puzzle for a spec, the same for the same seed. par: the fewest taps that take the train home past every
 * star, whichever way it goes (the made route is one way, there are often shorter ones). Never joined at the start.
 */
export function makePuzzle(spec, seed) {
  const rng = mulberry32(seed >>> 0);
  let best = null, bestScore = -1;
  for (let n = 0; n < 24; n++) {
    const p = attempt(rng, spec);
    const rot = startRot(p), at = trace(p, rot);
    if (at.joined) continue;
    const sol = solve(p, rot);
    // the made route always works, so it is a safe (reachable) par should the search ever give up
    const madeCost = p.made.reduce((s, { i, a, b }) => s + (a < 0 || b < 0 ? 0 : turnsFor(p.cells[i].k, rot[i], a, b)), 0);
    p.par = sol.exact ? sol.cost : madeCost;
    p.exact = sol.exact;
    // a good puzzle takes some turning and does not hand over half of the line for free
    const want = Math.round(spec.len * (spec.tunnel ? 0.55 : 0.8));
    const quality = Math.min(1, p.par / want) - Math.max(0, p.par / want - 2) + (at.line.length <= 2 ? 0.4 : 0) + (!spec.tunnel || p.cells.some((c) => c.k === 'T') ? 1 : 0) + (!spec.cross || p.cells.some((c) => c.k === 'X') ? 0.3 : 0);
    if (quality > bestScore) { bestScore = quality; best = p; }
    if (quality >= 2.7) break;
  }
  if (!best) return makePuzzle(spec, (seed + 1) >>> 0);
  best.starCount = best.cells.reduce((s, c) => s + (c.star ? 1 : 0), 0);
  best.theme = spec.theme;
  best.seed = seed >>> 0;
  return best;
}

/** The same puzzle turned a quarter clockwise: START on the left, GOAL on the right. `rot` turns with it. */
export function rotatePuzzle(p, rot = null) {
  const { w, h } = p, move = (i) => (i % w) * h + (h - 1 - Math.floor(i / w));
  const side = (d) => (d < 0 ? d : (d + 1) % 4);
  const cells = [], r2 = rot ? [] : null;
  p.cells.forEach((c, i) => {
    cells[move(i)] = { ...c, r: (c.r + 1) % 4, ...(c.k === 'T' ? { pair: move(c.pair) } : {}) };
    if (rot) r2[move(i)] = (rot[i] + 1) % 4;
  });
  const q = { ...p, w: h, h: w, cells, start: { i: move(p.start.i), a: side(p.start.a) }, goal: { i: move(p.goal.i), b: side(p.goal.b) }, made: p.made.map((v) => ({ i: move(v.i), a: side(v.a), b: side(v.b) })), flipped: !p.flipped };
  delete q.solvedR;
  return rot ? { p: q, rot: r2, move } : q;
}

// ---- playing ----
/** The state of one stage: turns per cell, taps made, tiles to undo, hints used. */
export const newPlay = (p) => ({ rot: startRot(p), taps: 0, undo: [], hints: 0 });
/** Turn tile i a quarter. False when it is bolted down (or has no track to turn). */
export function turnTile(p, s, i) {
  if (!canTurn(p.cells[i])) return false;
  s.rot[i] = (s.rot[i] + 1) % 4;
  s.taps++;
  s.undo.push(i);
  return true;
}
/** Take the last tap back (it is not counted). Returns the cell, or -1. */
export function undoTurn(s) {
  if (!s.undo.length) return -1;
  const i = s.undo.pop();
  s.rot[i] = (s.rot[i] + 3) % 4;
  s.taps--;
  return i;
}
/** Turn the first wrong tile of the shortest way home. Returns { i, n: quarter turns } or null. */
export function useHint(p, s) {
  const sol = solve(p, s.rot);
  const line = sol?.line || p.made;
  for (const { i, a, b } of line) {
    if (a < 0 || b < 0 || !canTurn(p.cells[i])) continue;
    const n = turnsFor(p.cells[i].k, s.rot[i], a, b);
    if (n <= 0) continue;
    s.rot[i] = (s.rot[i] + n) % 4;
    s.hints++;
    s.undo = s.undo.filter((j) => j !== i); // taking back an older tap on this tile would undo the hint itself
    return { i, n };
  }
  return null;
}

// ---- stars and points ----
/** Taps allowed for three stars: par with some room for looking around. */
export const tapsFor3 = (par) => par + Math.max(2, Math.ceil(par * 0.4));
export const tapsFor2 = (par) => par * 2 + 4;
/** Stars for a stage: 3 needs every star on the track, few taps and no hint. The slowest player still gets 1. */
export function stageStars({ par, taps, hints = 0, got = 0, starCount = 0 }) {
  if (got >= starCount && taps <= tapsFor3(par) && !hints) return 3;
  return taps <= tapsFor2(par) && got >= starCount - 1 ? 2 : 1;
}
export const HINT_COST = 50;
/** Points for a stage: stars, few taps, a little for being quick (never below zero, never a time limit). */
export function stagePoints({ par, taps, hints = 0, got = 0, starCount = 0, time = 0, stage = 0 }) {
  const stars = stageStars({ par, taps, hints, got, starCount });
  const calm = 6 + par * 1.5; // seconds for the whole speed bonus; it melts away over five times as long
  const tap = Math.round(100 * Math.max(0, 1 - Math.max(0, taps - par) / (par + 4)));
  const quick = Math.round(100 * Math.max(0, Math.min(1, 1 - (time - calm) / (calm * 5))));
  const parts = { stars: stars * 100, tap, quick, got: got * 50, size: stage * 20, hints: -hints * HINT_COST };
  return { stars, parts, points: Math.max(10, Object.values(parts).reduce((a, b) => a + b, 0)) };
}
/** Stars for a whole run from the stars of its stages. */
export function runStars(list) {
  if (!list.length) return 0;
  const avg = list.reduce((a, b) => a + b, 0) / list.length;
  return avg >= 2.6 ? 3 : avg >= 1.7 ? 2 : 1;
}
