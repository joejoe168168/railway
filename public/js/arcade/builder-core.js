// Track Builder: the drawing, its rules and its share code. Pure logic: no DOM, no three.js.
//
// A track is a plain object, never changed in place (every edit returns a new one, or null when it cannot be done):
//   { w, h, theme, tod, seed, side, pos, path, exit, loose, gaps, sidings, stamps, name, by }
//   cells are numbers: y * w + x. side / pos: where START stands (side of the board, place along it).
//   path     the cells of the line, from START on. exit: the way it leaves the board (GOAL is there), or -1: not finished.
//            A cell can be in it twice: the line crosses itself there (both ways straight).
//   loose    pieces of line that lost their connection (rubbed out in the middle): [{ cells, exit }]. Draw into one to join it.
//   gaps     cells of the line that are hidden from the player
//   sidings  false tracks: [{ at: a hidden cell, dirs: [headings...], stone: true | false (a bumper) }]
//   stamps   scenery: [[cell, index into STAMPS[theme]], ...]
import { DX, DY, N, E, S, W, WORLDS, opp, turn, relTurn, scatterScenery, generateLevel, mulberry32 } from '../level.js';

export const MIN_SIZE = 6, MAX_SIZE = 10, MAX_GAPS = 6, MAX_LOOSE = 3, MAX_SIDINGS = 12, MAX_SIDING_LEN = 5, MAX_STAMPS = 40, MIN_LINE = 4, NAME_LEN = 24;
export const TODS = ['day', 'sunset', 'night'];
// The share code stores a theme's place in this list: only ever add to the end.
const THEME_IDS = ['meadow', 'autumn', 'snow', 'desert', 'quarry', 'volcano', 'city', 'mountain', 'candy', 'reef', 'space', 'garden', 'toy', 'dino', 'harbour', 'spooky', 'fair'];
/** The worlds that can be picked: those this version of the game has, in the order of the adventure. */
export const THEMES = WORLDS.filter((w) => THEME_IDS.includes(w.theme));
// The code stores a stamp's place in its list: do not reorder these either (up to 8 per world).
export const STAMPS = {
  meadow: [['tree', '🌳'], ['flowers', '🌼'], ['house', '🏠'], ['sheep', '🐑'], ['pond', '💧'], ['windmill', '🌬️']],
  autumn: [['autumnTree', '🍁'], ['pumpkin', '🎃'], ['house', '🏠'], ['hay', '🌾'], ['pond', '💧'], ['windmill', '🌬️']],
  snow: [['pine', '🌲'], ['snowman', '⛄'], ['house', '🏠'], ['igloo', '🧊'], ['rock', '🪨'], ['pond', '💧']],
  desert: [['cactus', '🌵'], ['palm', '🌴'], ['tent', '⛺'], ['rock', '🪨'], ['house', '🏠'], ['pond', '💧']],
  quarry: [['rock', '🪨'], ['pine', '🌲'], ['tent', '⛺'], ['hay', '🌾'], ['house', '🏠'], ['pond', '💧']],
  volcano: [['rock', '🪨'], ['pine', '🌲'], ['tent', '⛺'], ['cactus', '🌵'], ['house', '🏠'], ['pond', '🔥']],
  city: [['house', '🏠'], ['tree', '🌳'], ['lamp', '💡'], ['flowers', '🌼'], ['bush', '🌿'], ['pond', '💧']],
  mountain: [['pine', '🌲'], ['sheep', '🐑'], ['house', '🏠'], ['rock', '🪨'], ['bush', '🌿'], ['pond', '💧']],
  candy: [['lollipop', '🍭'], ['candyCane', '🍬'], ['cupcake', '🧁'], ['gumdrop', '🟣'], ['house', '🏠'], ['pond', '💗']],
  reef: [['seaweed', '🌿'], ['coral', '🪸'], ['shell', '🐚'], ['starfish', '⭐'], ['fishy', '🐠'], ['chest', '💰']],
  space: [['crystal', '💎'], ['rocket', '🚀'], ['alien', '👽'], ['crater', '🌑'], ['moonRock', '🪨'], ['dish', '📡']],
  garden: [['blossomTree', '🌸'], ['bamboo', '🎋'], ['lantern', '🏮'], ['pavilion', '⛩️'], ['koiPond', '🐟'], ['flowers', '🌼']],
  toy: [['toyBlocks', '🧱'], ['teddy', '🧸'], ['spinTop', '🌀'], ['duckPond', '🦆'], ['tree', '🌳'], ['house', '🏠']],
  dino: [['fern', '🌿'], ['cycad', '🌴'], ['dinoEgg', '🥚'], ['rock', '🪨'], ['palm', '🥥'], ['pond', '💧']],
  harbour: [['market', '🏮'], ['banyan', '🌳'], ['containers', '📦'], ['crates', '🧺'], ['flowers', '🌼'], ['pond', '💧']],
  spooky: [['jackLantern', '🎃'], ['crookedTree', '🌳'], ['mushrooms', '🍄'], ['cauldron', '🫕'], ['candles', '🕯️'], ['candyCorn', '🍬']],
  fair: [['bigTop', '🎪'], ['popcorn', '🍿'], ['floss', '🍡'], ['drum', '🥁'], ['tree', '🌳'], ['flowers', '🌼']],
};

// ---------------- the drawing ----------------
export const newTrack = (o = {}) => ({ w: 7, h: 7, theme: 'meadow', tod: 'day', seed: 1, side: W, pos: 3, path: [], exit: -1, loose: [], gaps: [], sidings: [], stamps: [], name: '', by: '', ...o });
export const isBlank = (t) => !t.path.length && !t.loose.length && !t.stamps.length;

const inGrid = (t, x, y) => x >= 0 && y >= 0 && x < t.w && y < t.h;
/** The cell next to c on side d, or -1 past the edge of the board. */
const next = (t, c, d) => { const x = c % t.w + DX[d], y = Math.floor(c / t.w) + DY[d]; return inGrid(t, x, y) ? y * t.w + x : -1; };
const headingTo = (t, c, n) => [N, E, S, W].find((d) => next(t, c, d) === n) ?? -1;
const reach = (t, side) => (side % 2 ? t.h : t.w); // how many places START has on that side
export const startCell = (t) => (t.side === N ? t.pos : t.side === S ? (t.h - 1) * t.w + t.pos : t.side === W ? t.pos * t.w : t.pos * t.w + t.w - 1);

/** The headings of a run of cells: { in, out } for each. A line that just stops carries straight on. */
export function headings(t, cells, exit, first = -1) {
  const out = [];
  for (let i = 0; i < cells.length; i++) {
    const to = i + 1 < cells.length ? headingTo(t, cells[i], cells[i + 1]) : exit;
    const from = i ? out[i - 1].out : first >= 0 ? first : to;
    out.push({ in: from, out: to >= 0 || i + 1 < cells.length ? to : from });
  }
  return out;
}
const pathHeadings = (t) => headings(t, t.path, t.exit, opp(t.side));

/** What lies on each cell: occ[cell] = [{ run: -1 for the line or the index in loose, i, a, b }] (a, b: the sides joined). */
export function passes(t) {
  const occ = Array(t.w * t.h).fill(null);
  const add = (cells, hs, run) => cells.forEach((c, i) => (occ[c] ||= []).push({ run, i, a: opp(hs[i].in), b: hs[i].out }));
  add(t.path, pathHeadings(t), -1);
  t.loose.forEach((f, k) => add(f.cells, headings(t, f.cells, f.exit), k));
  return occ;
}

/** The cells of a siding (in order), or null if it leaves the board, turns back or bites itself. */
export function sidingCells(t, s) {
  const cells = [];
  let c = s.at;
  for (let i = 0; i < s.dirs.length; i++) {
    if (i && s.dirs[i] === opp(s.dirs[i - 1])) return null;
    c = next(t, c, s.dirs[i]);
    if (c < 0 || c === s.at || cells.includes(c)) return null;
    cells.push(c);
  }
  return cells;
}

/** GOAL needs a little room: its platform must not stand on START's. */
function goalFits(t, cell, exit) {
  if (exit !== t.side) return true;
  const along = exit % 2 ? Math.floor(cell / t.w) : cell % t.w;
  return Math.abs(along - t.pos) >= 3;
}

const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
/** Does everything fit together? Every edit and every decoded code goes through here. */
export function sound(t) {
  if (!int(t.w, MIN_SIZE, MAX_SIZE) || !int(t.h, MIN_SIZE, MAX_SIZE) || !THEME_IDS.includes(t.theme) || !TODS.includes(t.tod) || !int(t.seed, 0, 255)) return false;
  if (!int(t.side, 0, 3) || !int(t.pos, 0, reach(t, t.side) - 1)) return false;
  const size = t.w * t.h;
  if (t.path.length > size * 2 || t.loose.length > MAX_LOOSE) return false;
  const okRun = (cells, exit, hs) => {
    for (let i = 0; i < cells.length; i++) {
      if (!int(cells[i], 0, size - 1) || !int(hs[i].in, 0, 3) || !int(hs[i].out, 0, 3) || hs[i].out === opp(hs[i].in)) return false;
    }
    return exit < 0 || next(t, cells.at(-1), exit) < 0;
  };
  if (t.path.length ? t.path[0] !== startCell(t) || !okRun(t.path, t.exit, pathHeadings(t)) : t.exit >= 0) return false;
  if (t.exit >= 0 && (t.path.length < MIN_LINE || t.loose.length || !goalFits(t, t.path.at(-1), t.exit))) return false;
  let exits = 0;
  for (const f of t.loose) {
    if (f.exit >= 0) exits++;
    if (!f.cells.length || (f.cells.length < 2 && f.exit < 0) || f.cells.length > size * 2 || !okRun(f.cells, f.exit, headings(t, f.cells, f.exit))) return false;
  }
  if (exits > 1) return false;
  // one line per cell, or two that cross straight over each other
  const occ = passes(t);
  for (const l of occ) {
    if (!l || l.length === 1) continue;
    if (l.length > 2 || l.some((p) => p.a !== opp(p.b)) || l[0].a % 2 === l[1].a % 2) return false;
  }
  if (t.gaps.length > MAX_GAPS || t.gaps.some((c, i) => !canHide(t, c, occ) || (i && t.gaps[i - 1] >= c))) return false;
  if (t.sidings.length > MAX_SIDINGS) return false;
  const taken = new Set();
  for (const s of t.sidings) {
    if (!t.gaps.includes(s.at) || !int(s.dirs.length, 1, MAX_SIDING_LEN) || s.dirs.some((d) => !int(d, 0, 3))) return false;
    const p = occ[s.at][0], cells = sidingCells(t, s);
    if (!cells || s.dirs[0] === p.a || s.dirs[0] === p.b) return false;
    for (const c of cells) { if (occ[c] || taken.has(c)) return false; taken.add(c); }
  }
  if (t.stamps.length > MAX_STAMPS) return false;
  for (let i = 0; i < t.stamps.length; i++) {
    const [c, k] = t.stamps[i];
    if (!int(c, 0, size - 1) || (i && t.stamps[i - 1][0] >= c) || occ[c] || taken.has(c) || !int(k, 0, STAMPS[t.theme].length - 1)) return false;
  }
  return true;
}
const canHide = (t, c, occ = passes(t)) => occ[c]?.length === 1 && c !== t.path[0];

/** After the line changed: drop hidden pieces, sidings and scenery that no longer have a place. */
function tidy(t) {
  const occ = passes(t);
  const gaps = t.gaps.filter((c) => canHide(t, c, occ));
  const taken = new Set();
  const sidings = t.sidings.filter((s) => {
    if (!gaps.includes(s.at)) return false;
    const p = occ[s.at][0], cells = sidingCells(t, s);
    if (!cells || s.dirs[0] === p.a || s.dirs[0] === p.b || cells.some((c) => occ[c] || taken.has(c))) return false;
    cells.forEach((c) => taken.add(c));
    return true;
  });
  return { ...t, gaps, sidings, stamps: t.stamps.filter(([c]) => !occ[c] && !taken.has(c)) };
}
const settle = (t) => { const u = tidy(t); return sound(u) ? u : null; };

/** Keep the pieces worth keeping: the one with GOAL first, then the longest. */
function trimLoose(list) {
  const ok = list.filter((f) => f.cells.length > 1 || (f.cells.length && f.exit >= 0));
  return ok.length <= MAX_LOOSE ? ok : ok.sort((a, b) => (b.exit >= 0) - (a.exit >= 0) || b.cells.length - a.cells.length).slice(0, MAX_LOOSE);
}
/** Break the line after its cell i: the rest stays on the board as a loose piece. */
function cutAfter(t, i) {
  if (i >= t.path.length - 1) return t.exit < 0 ? t : { ...t, exit: -1 };
  return tidy({ ...t, path: t.path.slice(0, i + 1), exit: -1, loose: trimLoose([{ cells: t.path.slice(i + 1), exit: t.exit }, ...t.loose]) });
}

/**
 * One step of the pen from the end of the line in heading d: a new piece, a crossing, joining a loose piece,
 * GOAL (over the edge), or back over the last piece (which rubs it out). Null if the line cannot go there.
 */
export function step(t, d) {
  const n = t.path.length;
  if (!n) return d === opp(t.side) ? arrive(t, startCell(t), d) : null;
  const hs = pathHeadings(t);
  if (d === opp(hs[n - 1].in)) return settle({ ...t, path: t.path.slice(0, -1), exit: -1 });
  const to = next(t, t.path[n - 1], d);
  if (to < 0) return settle({ ...t, exit: d, loose: [] });
  return arrive(t.exit < 0 ? t : { ...t, exit: -1 }, to, d);
}
function arrive(t, to, d) {
  const hit = passes(t)[to]?.find((p) => p.run >= 0);
  if (!hit) return settle({ ...t, path: [...t.path, to] });
  // a loose piece: join it here and carry on along it, towards GOAL if it has it, else along its longer side
  const f = t.loose[hit.run], others = t.loose.filter((g) => g !== f), ways = [];
  f.cells.forEach((c, j) => {
    if (c !== to) return;
    ways.push({ cells: f.cells.slice(j), exit: f.exit });
    if (f.exit < 0) ways.push({ cells: f.cells.slice(0, j + 1).reverse(), exit: -1 });
  });
  ways.sort((a, b) => b.cells.length - a.cells.length);
  for (const way of ways) {
    const u = settle({ ...t, path: [...t.path, ...way.cells], exit: way.exit, loose: way.exit >= 0 ? [] : others });
    if (u) return u;
  }
  // it lies the wrong way round: the new line goes through and that cell of the old piece is gone
  return settle({ ...t, path: [...t.path, to], loose: trimLoose(t.loose.flatMap((g) => split(g.cells, g.exit, to))) });
}
/** A run of cells without cell c: the pieces that are left. */
function split(cells, exit, c) {
  const out = [];
  let from = 0;
  cells.forEach((v, i) => { if (v === c) { out.push({ cells: cells.slice(from, i), exit: -1 }); from = i + 1; } });
  out.push({ cells: cells.slice(from), exit });
  return out;
}

/**
 * Lay the line from its end to a cell the short way round. slack: how many cells longer than the straight way it may
 * get (small while a finger is dragging, or the line would wander off on its own).
 */
export function drawTo(t, to, slack = 2) {
  if (t.exit >= 0) return null;
  const occ = passes(t), mine = (c) => occ[c]?.some((p) => p.run < 0);
  if (mine(to)) return null;
  const size = t.w * t.h, best = new Map(), queue = [];
  const far = (c) => Math.abs(c % t.w - to % t.w) + Math.abs(Math.floor(c / t.w) - Math.floor(to / t.w));
  const push = (c, hd, cost, len, from, moves) => {
    const key = c * 4 + hd;
    if (best.has(key) && best.get(key).cost <= cost) return;
    const node = { c, hd, cost, len, from, moves, key };
    best.set(key, node);
    queue.push(node);
  };
  let max;
  if (t.path.length) {
    const c = t.path.at(-1), hd = pathHeadings(t).at(-1).in;
    max = far(c) + slack;
    push(c, hd, 0, 0, null, -1);
  } else {
    const c = startCell(t);
    max = far(c) + slack + 1;
    push(c, opp(t.side), 0, 1, null, opp(t.side));
  }
  while (queue.length) {
    let bi = 0;
    for (let i = 1; i < queue.length; i++) if (queue[i].cost < queue[bi].cost) bi = i;
    const q = queue.splice(bi, 1)[0];
    if (best.get(q.key) !== q) continue;
    if (q.c === to && (q.from || q.moves >= 0)) {
      const moves = [];
      for (let p = q; p; p = p.from) if (p.moves >= 0) moves.unshift(p.moves);
      let u = t;
      for (const d of moves) if (!(u = step(u, d))) return null;
      return u;
    }
    if (q.len >= max || best.size > size * 4) continue;
    if (q.c !== to && occ[q.c]?.some((p) => p.run >= 0)) continue; // loose pieces are only joined where the finger points
    const crossing = q.from ? mine(q.c) : (occ[q.c]?.length || 0) > 1;
    for (let d = 0; d < 4; d++) {
      if (d === opp(q.hd) || (crossing && d !== q.hd)) continue;
      const c = next(t, q.c, d);
      if (c < 0) continue;
      const over = mine(c);
      if (over && (occ[c].length > 1 || occ[c][0].a !== opp(occ[c][0].b) || occ[c][0].a % 2 === d % 2)) continue;
      push(c, d, q.cost + 10 + (d === q.hd ? 0 : 1) + (over ? 5 : 0), q.len + 1, q, d);
    }
  }
  return null;
}

/** Move START. The line it had stays (loose) and is joined up again when that is easy. */
export function moveStart(t, side, pos) {
  if (side === t.side && pos === t.pos) return t;
  if (!int(side, 0, 3) || !int(pos, 0, reach(t, side) - 1)) return null;
  const old = { cells: t.path, exit: t.exit };
  const u = settle({ ...t, side, pos, path: [], exit: -1, loose: trimLoose([old, ...t.loose]) });
  if (!u || t.path.length < 2) return u;
  for (const c of old.cells.slice(0, 6)) { const j = drawTo(u, c, 2); if (j && j.exit === t.exit && j.path.length >= Math.min(old.cells.length - 5, 3)) return j; }
  return u;
}

/** Rub out whatever is on a cell: scenery, a whole siding, or the piece of line there. Null if it is empty. */
export function eraseCell(t, c) {
  if (t.stamps.some(([k]) => k === c)) return { ...t, stamps: t.stamps.filter(([k]) => k !== c) };
  const s = t.sidings.find((q) => sidingCells(t, q).includes(c));
  if (s) return { ...t, sidings: t.sidings.filter((q) => q !== s) };
  if (!passes(t)[c]) return null;
  const parts = t.path.length ? split(t.path, t.exit, c) : [{ cells: [], exit: -1 }];
  const loose = [...parts.slice(1), ...t.loose.flatMap((f) => (f.cells.includes(c) ? split(f.cells, f.exit, c) : [f]))];
  return settle({ ...t, path: parts[0].cells, exit: parts.length > 1 ? -1 : parts[0].exit, loose: trimLoose(loose) });
}

/** Hide a piece of the line, or show it again. Returns { t } or { why: 'none' | 'cross' | 'first' | 'max' }. */
export function toggleGap(t, c) {
  if (t.gaps.includes(c)) return { t: tidy({ ...t, gaps: t.gaps.filter((g) => g !== c) }) };
  const l = passes(t)[c];
  if (!l) return { why: 'none' };
  if (l.length > 1) return { why: 'cross' };
  if (c === t.path[0]) return { why: 'first' };
  if (t.gaps.length >= MAX_GAPS) return { why: 'max' };
  return { t: { ...t, gaps: [...t.gaps, c].sort((a, b) => a - b) } };
}

/** Put scenery on a free cell; the same one again takes it away. */
export function stamp(t, c, k) {
  const was = t.stamps.find(([q]) => q === c), rest = t.stamps.filter(([q]) => q !== c);
  if (was && was[1] === k) return { ...t, stamps: rest };
  const u = { ...t, stamps: [...rest, [c, k]].sort((a, b) => a[0] - b[0]) };
  return sound(u) ? u : null;
}

/** Lay a siding from a cell of the line (which becomes a hidden piece). Returns { t } or { why }. */
export function layTrap(t, at, dirs, stone = true) {
  let u = t;
  if (!t.gaps.includes(at)) { const g = toggleGap(t, at); if (!g.t) return g; u = g.t; }
  const others = u.sidings.filter((s) => s.at !== at || s.dirs[0] !== dirs[0]);
  if (others.length >= MAX_SIDINGS) return { why: 'max' };
  const s = { at, dirs, stone }, cells = sidingCells(u, s) || [];
  u = { ...u, sidings: [...others, s], stamps: u.stamps.filter(([c]) => !cells.includes(c)) };
  return sound(u) ? { t: u } : { why: 'room' };
}
/** Tap an empty cell beside the line: which way could a one-piece siding reach it? { at, dirs } or null. */
export function trapAt(t, c) {
  const occ = passes(t);
  if (occ[c]) return null;
  const tries = [N, E, S, W].map((d) => ({ at: next(t, c, opp(d)), dirs: [d] })).filter((s) => s.at >= 0 && occ[s.at]);
  tries.sort((a, b) => t.gaps.includes(b.at) - t.gaps.includes(a.at));
  return tries.find((s) => layTrap(t, s.at, s.dirs).t) || null;
}

// ---------------- the pen: a finger drawing track ----------------
/** Where a point (fractional cell) is: { c } on the board, { side, pos } just outside an edge, or {} off a corner. */
export function where(t, p, margin = 0.5) {
  const x = Math.round(p.x), y = Math.round(p.y), lo = -margin, hx = t.w - 1 + margin, hy = t.h - 1 + margin;
  const cx = Math.max(0, Math.min(t.w - 1, x)), cy = Math.max(0, Math.min(t.h - 1, y));
  const ox = p.x < lo ? W : p.x > hx ? E : -1, oy = p.y < lo ? N : p.y > hy ? S : -1;
  if (ox < 0 && oy < 0) return { c: cy * t.w + cx };
  if (ox >= 0 && oy >= 0) return {};
  return { side: ox >= 0 ? ox : oy, pos: ox >= 0 ? cy : cx, c: cy * t.w + cx, out: true, far: Math.max(-p.x, -p.y, p.x - t.w + 1, p.y - t.h + 1) };
}

/** Press: { t, cur, ... } (cur: the piece of the line under the finger, -1 at START) or null when there is nothing to draw there. */
export function penDown(t, p) {
  const at = where(t, p), end = t.path.length - 1;
  const pen = { t, base: t, cur: end, start: false, goal: false, out: false, changed: false };
  if (at.out) {
    if (at.far > 2.6) return null;
    if (t.exit >= 0 && at.side === t.exit && at.c === t.path[end]) return { ...pen, goal: true, out: true };
    if (at.side === t.side && at.pos === t.pos) return { ...pen, cur: -1, start: true };
    return null;
  }
  if (at.c === undefined) return null;
  const k = t.path.lastIndexOf(at.c);
  if (k >= 0) return { ...pen, cur: k };
  if (t.exit >= 0) return null; // the line is finished: bend it by pulling at it, not by tapping the grass
  if (!t.path.length && at.c !== startCell(t)) {
    // the first press on the edge of an empty board brings START there
    const x = at.c % t.w, y = Math.floor(at.c / t.w);
    const edge = [[N, y, p.y], [W, x, p.x], [S, t.h - 1 - y, t.h - 1 - p.y], [E, t.w - 1 - x, t.w - 1 - p.x]].filter((q) => q[1] === 0).sort((a, b) => a[2] - b[2])[0];
    if (edge && !t.loose.length) {
      const u = moveStart(t, edge[0], edge[0] % 2 ? y : x), v = u && step(u, opp(edge[0]));
      return v && { ...pen, t: v, base: v, cur: 0, changed: true };
    }
  }
  const u = drawTo(t, at.c, 30);
  return u && { ...pen, t: u, cur: u.path.lastIndexOf(at.c), changed: true };
}

/** Move the finger. Changes the pen; true if the drawing changed. */
export function penMove(pen, p) {
  const before = pen.t, at = where(pen.t, p, 0.7);
  if (at.c === undefined) return false;
  if (pen.start && pen.cur < 0) {
    if (at.out) { const u = moveStart(pen.base, at.side, at.pos); if (u) pen.t = u; }
    else if (!pen.t.path.length) { const u = drawTo(pen.t, at.c, 6); if (u) { pen.t = u; pen.cur = u.path.lastIndexOf(at.c); } }
    else if (at.c === pen.t.path[0]) pen.cur = 0;
  } else {
    if (at.c !== pen.t.path[pen.cur]) glide(pen, at.c);
    const { t, cur } = pen, end = t.path.length - 1;
    if (at.c === t.path[cur] && cur === end) {
      if (at.out && t.exit !== at.side) { const u = step(t, at.side); if (u?.exit === at.side) pen.t = u; else pen.near = !goalFits(t, at.c, at.side); }
      else if (!at.out && pen.out && t.exit >= 0) pen.t = { ...t, exit: -1 };
    }
    if (at.out) pen.out = true;
  }
  if (pen.t !== before) { pen.changed = true; return true; }
  return false;
}
/** The finger went from the piece under it to cell c. */
function glide(pen, c) {
  const { t, cur } = pen, path = t.path, end = path.length - 1;
  const rub = cur === end && (t.exit < 0 || pen.goal || pen.out); // pulling the end back rubs it out
  // along the line that is there already (a quick finger skips a few cells)
  let k = -1;
  path.forEach((v, i) => { if (v === c && (k < 0 || Math.abs(i - cur) < Math.abs(k - cur))) k = i; });
  if (k >= 0) {
    if (cur === end && k < cur - 1) {
      // over an earlier straight piece, if there is room on the other side
      const d = headingTo(t, path[cur], c), u = d >= 0 ? step(t, d) : null;
      if (u && u.path.length > path.length) {
        const beyond = next(t, c, d);
        if (beyond < 0 || !passes(t)[beyond]) { pen.t = u; pen.cur = u.path.length - 1; return; }
      }
    }
    if (Math.abs(k - cur) > 4) return;
    if (k < cur && rub) { pen.t = tidy({ ...t, path: path.slice(0, k + 1), exit: -1 }); pen.cur = k; return; }
    pen.cur = k;
    return;
  }
  // a new way: whatever came after this piece comes loose, and can be joined again further on
  const u = drawTo(cutAfter(t, cur), c, 2);
  if (u) { pen.t = u; pen.cur = u.path.lastIndexOf(c); }
}

// ---------------- from drawing to puzzle ----------------
/** The board's tiles (level.js format). gaps false: hidden pieces are drawn as track. */
export function tilesOf(t, gaps = true) {
  const tiles = Array.from({ length: t.h }, () => Array(t.w).fill(null)), occ = passes(t);
  const order = t.path.filter((c) => t.gaps.includes(c));
  occ.forEach((l, c) => {
    if (!l) return;
    const g = gaps ? order.indexOf(c) : -1;
    tiles[Math.floor(c / t.w)][c % t.w] = l.length > 1 ? { type: 'cross' } : g >= 0 ? { type: 'gap', idx: g } : { type: 'track', a: l[0].a, b: l[0].b };
  });
  for (const s of t.sidings) sidingCells(t, s).forEach((c, i, all) => {
    const a = opp(s.dirs[i]);
    tiles[Math.floor(c / t.w)][c % t.w] = i < all.length - 1 ? { type: 'track', a, b: s.dirs[i + 1] } : s.stone ? { type: 'rock', a, b: s.dirs[i] } : { type: 'buffer', a };
  });
  return tiles;
}
const place = (t, c, d) => { const x = c % t.w, y = Math.floor(c / t.w); return { x, y, heading: d }; };
export const startOf = (t) => { const s = place(t, startCell(t), opp(t.side)); return { ...s, side: t.side, ox: s.x + DX[t.side], oy: s.y + DY[t.side] }; };
export const goalOf = (t) => { if (t.exit < 0) return null; const s = place(t, t.path.at(-1), t.exit); return { ...s, side: t.exit, ox: s.x + DX[t.exit], oy: s.y + DY[t.exit] }; };

/** Cells round the stations that stay free of scenery (the same rule as generateLevel). */
export function stationCells(t) {
  const out = [];
  for (const st of [startOf(t), goalOf(t)]) {
    if (!st) continue;
    for (let k = 1; k <= 2; k++) {
      const x = st.x + DX[st.side] * k, y = st.y + DY[st.side] * k;
      for (const d of [-1, (st.side + 1) % 4, (st.side + 3) % 4]) out.push(d < 0 ? { x, y } : { x: x + DX[d], y: y + DY[d] });
    }
  }
  return out;
}
/** Each stamp as a piece of scenery; its turn and size come from its place, so they never change. */
export function stampScenery(t) {
  return t.stamps.map(([c, k]) => {
    const rng = mulberry32(c * 977 + k * 31 + t.seed);
    return { x: c % t.w, y: Math.floor(c / t.w), kind: STAMPS[t.theme][k][0], rot: rng() * Math.PI * 2, scale: 0.85 + rng() * 0.3, ox: (rng() - 0.5) * 0.25, oz: (rng() - 0.5) * 0.25, r: rng() };
  });
}

/** The trees and houses round the board. Moving a station only clears its own spot: the rest stays where it was. */
export function rimScenery(t) {
  const keep = stationCells(t), empty = Array.from({ length: t.h }, () => Array(t.w).fill(null));
  return scatterScenery({ rng: mulberry32(t.seed * 7919 + 5), w: t.w, h: t.h, theme: t.theme, tiles: empty, inside: 0, outside: 0.5 })
    .filter((s) => !keep.some((c) => Math.abs(c.x - s.x) < 0.6 && Math.abs(c.y - s.y) < 0.6));
}

/** The puzzle as a level.js level, or null while the line does not reach GOAL. */
export function toLevel(t) {
  if (t.exit < 0) return null;
  const hs = pathHeadings(t), order = [];
  t.path.forEach((c, i) => { if (t.gaps.includes(c)) order.push(i); });
  const tiles = tilesOf(t), xy = (c) => ({ x: c % t.w, y: Math.floor(c / t.w) });
  return {
    name: t.name, params: { tod: t.tod }, seed: t.seed, w: t.w, h: t.h, theme: t.theme, tiles,
    path: t.path.map(xy), gapCount: order.length,
    gaps: order.map((i) => ({ ...xy(t.path[i]), heading: hs[i].in })),
    solution: order.map((i) => relTurn(hs[i].in, hs[i].out)),
    start: startOf(t), dest: goalOf(t), scenery: [...rimScenery(t), ...stampScenery(t)],
  };
}

/**
 * The level with the player's pieces laid as real track. Lines here may run side by side (level.js's never touch), so a
 * train on the wrong way can meet a piece from its far side: it must follow the rails that are there, not turn again.
 */
export function fillIn(level, choices) {
  const tiles = level.tiles.map((r) => r.slice());
  level.gaps.forEach((g, i) => { if (choices[i]) tiles[g.y][g.x] = { type: 'track', a: opp(g.heading), b: turn(g.heading, choices[i]) }; });
  return { ...level, tiles };
}
/**
 * What still stands between this drawing and a puzzle: 'empty' | 'open' (no GOAL yet) | 'broken' (a hole in it) | 'gaps'
 * (nothing hidden) | null: ready. There is never a second answer to warn about: on real rails a piece always joins the
 * side the line comes from, so only the right piece in every gap leads on (tests/arcade-builder.test.mjs proves it).
 */
export function check(t) {
  if (t.exit < 0) return t.loose.length ? 'broken' : t.path.length ? 'open' : 'empty';
  return t.gaps.length ? null : 'gaps';
}

// ---------------- surprise me, sizes, worlds ----------------
/** A level.js level as a drawing (its hills are left out). */
export function fromLevel(level, keep = {}) {
  const { w, h, theme } = level, cell = (p) => p.y * w + p.x;
  const t = newTrack({
    w, h, theme, tod: level.params?.tod || 'day', seed: level.seed & 255, side: level.start.side, pos: level.start.side % 2 ? level.start.y : level.start.x,
    path: level.path.map(cell), exit: level.dest.heading, gaps: level.gaps.map(cell).sort((a, b) => a - b), ...keep,
  });
  // follow each wrong way out of a gap along its siding to the stone or the bumper
  for (const g of level.gaps) for (const d of [g.heading, turn(g.heading, 'L'), turn(g.heading, 'R')]) {
    const dirs = [];
    let x = g.x, y = g.y, hd = d;
    for (let k = 0; k < MAX_SIDING_LEN; k++) {
      x += DX[hd]; y += DY[hd];
      const q = level.tiles[y]?.[x];
      if (!q || q.a !== opp(hd) || level.path.some((p) => p.x === x && p.y === y)) break;
      dirs.push(hd);
      if (q.type === 'track') { hd = q.b; continue; }
      t.sidings.push({ at: cell(g), dirs, stone: q.type === 'rock' });
      break;
    }
  }
  const kinds = STAMPS[theme];
  t.stamps = (level.scenery || []).filter((s) => s.x >= 0 && s.y >= 0 && s.x < w && s.y < h).slice(0, 14).map((s) => {
    const k = kinds.findIndex(([kind]) => kind === s.kind);
    return [cell(s), k >= 0 ? k : Math.floor(s.r * kinds.length) % kinds.length];
  }).sort((a, b) => a[0] - b[0]);
  return settle(t);
}

/** A random track in the same world and size, ready to be changed. */
export function surprise(t, seed) {
  const rng = mulberry32(seed), size = Math.min(t.w, t.h), big = size - MIN_SIZE;
  for (let k = 0; k < 12; k++) {
    try {
      const level = generateLevel({
        seed: Math.floor(rng() * 2 ** 31), w: t.w, h: t.h, theme: t.theme, tod: t.tod, gaps: 1 + Math.min(4, Math.floor(rng() * 2 + 1 + big * 0.6)),
        minLen: 8 + big * 3, maxLen: 18 + big * 7, decoy: 0.7, consec: 0.4, rocks: 0.5, lure: 4, cross: big && rng() < 0.45 ? 1 : 0,
      });
      const u = fromLevel(level, { name: t.name, by: t.by });
      if (u && !check(u)) return u;
    } catch { /* that shape found no track: try another */ }
  }
  return null;
}

/** Another world: the scenery changes with it (each stamp to the one in the same place of the new list). */
export const withTheme = (t, theme) => ({ ...t, theme, stamps: t.stamps.map(([c, k]) => [c, Math.min(k, STAMPS[theme].length - 1)]) });

/** Another board size. Bigger: the line grows to the new edges. Smaller: what falls off the board is gone. */
export function resize(t, w, h) {
  if (w === t.w && h === t.h) return t;
  const move = (c) => { const x = c % t.w, y = Math.floor(c / t.w); return x < w && y < h ? y * w + x : -1; };
  const base = { ...t, w, h, pos: Math.min(t.pos, (t.side % 2 ? h : w) - 1) };
  const cut = (cells, exit) => {
    const out = [];
    let run = [];
    for (const c of cells.map(move)) { if (c >= 0) run.push(c); else { if (run.length) out.push({ cells: run, exit: -1 }); run = []; } }
    if (run.length) out.push({ cells: run, exit });
    return out;
  };
  const u = {
    ...base, path: [], exit: -1, gaps: t.gaps.map(move).filter((c) => c >= 0).sort((a, b) => a - b),
    sidings: t.sidings.filter((s) => move(s.at) >= 0 && sidingCells(t, s).every((c) => move(c) >= 0)).map((s) => ({ ...s, at: move(s.at) })),
    stamps: t.stamps.map(([c, k]) => [move(c), k]).filter(([c]) => c >= 0).sort((a, b) => a[0] - b[0]),
  };
  const runs = cut(t.path, t.exit), main = runs[0];
  const extra = [...runs.slice(1), ...t.loose.flatMap((f) => cut(f.cells, f.exit))].map((f) => (f.exit >= 0 && next(u, f.cells.at(-1), f.exit) >= 0 ? { ...f, exit: -1 } : f));
  let v = { ...u, loose: trimLoose(extra) };
  if (main && main.cells[0] === move(t.path[0])) {
    // START stands on the new edge; a straight piece leads from there to the old first cell
    const lead = [];
    for (let c = startCell(u); c >= 0 && c !== main.cells[0]; c = next(u, c, opp(t.side))) lead.push(c);
    v = { ...v, path: [...lead, ...main.cells] };
    if (main.exit >= 0) {
      for (let c = next(u, v.path.at(-1), main.exit); c >= 0; c = next(u, c, main.exit)) v.path.push(c);
      v = { ...v, exit: main.exit, loose: [] };
    }
  } else if (main) v.loose = trimLoose([{ ...main, exit: main.exit >= 0 && next(u, main.cells.at(-1), main.exit) < 0 ? main.exit : -1 }, ...v.loose]);
  // whatever still does not fit (GOAL too near START on a small board, say) is let go, bit by bit
  return settle(v) || settle({ ...v, exit: -1 }) || settle({ ...v, exit: -1, loose: [] }) || { ...base, path: [], exit: -1, loose: [], gaps: [], sidings: [], stamps: [] };
}

// ---------------- names and the share code ----------------
/** A name as plain text: at most 24 letters, no control or direction characters, no < or >. (Still escape it when shown.) */
export function cleanName(s) {
  const text = String(s ?? '').slice(0, 400).normalize('NFC').replace(/[\s\p{Zl}\p{Zp}]+/gu, ' ').replace(/[<>\p{Cc}\p{Cs}\p{Co}\p{Cn}]|(?!\u200d)\p{Cf}/gu, '').trim();
  return [...text].slice(0, NAME_LEN).join('').trim();
}

const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
export const CODE_VERSION = 1, MAX_CODE = 700;
const crc = (chars) => { let c = 0xfff; for (const v of chars) { c ^= v << 6; for (let i = 0; i < 6; i++) c = c & 0x800 ? ((c << 1) ^ 0x80f) & 0xfff : (c << 1) & 0xfff; } return c; };

/**
 * The track as a short text for a link (letters, digits, - and _): a version, then bits, then a 12 bit check sum.
 * Unfinished drawings fit too, so the same code is used for saving. A normal track takes 30 to 80 letters.
 */
export function encode(t) {
  const bits = [];
  const put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >> i) & 1); };
  const move = (c) => (c === 'S' ? put(0, 1) : put(c === 'L' ? 2 : 3, 2));
  const run = (cells, exit, hs) => { // the first cell and heading are known to the reader
    put(exit >= 0 ? 1 : 0, 1);
    for (let i = 0; i < cells.length; i++) if (i < cells.length - 1 || exit >= 0) move(relTurn(hs[i].in, hs[i].out));
  };
  const text = (s) => { const b = new TextEncoder().encode(s); put(b.length, 7); for (const v of b) put(v, 8); };
  put(CODE_VERSION, 6);
  put(t.w - MIN_SIZE, 3); put(t.h - MIN_SIZE, 3);
  put(THEME_IDS.indexOf(t.theme), 5); put(TODS.indexOf(t.tod), 2); put(t.seed, 8);
  put(t.side, 2); put(t.pos, 4);
  put(t.path.length, 8);
  if (t.path.length) run(t.path, t.exit, pathHeadings(t));
  put(t.loose.length, 2);
  for (const f of t.loose) {
    const hs = headings(t, f.cells, f.exit);
    put(f.cells.length, 8); put(f.cells[0], 7); put(hs[0].in, 2);
    run(f.cells, f.exit, hs);
  }
  put(t.gaps.length, 3);
  for (const c of t.gaps) put(c, 7);
  if (t.gaps.length) {
    put(t.sidings.length, 4);
    for (const s of t.sidings) {
      put(t.gaps.indexOf(s.at), 3); put(s.stone ? 1 : 0, 1); put(s.dirs.length, 3); put(s.dirs[0], 2);
      for (let i = 1; i < s.dirs.length; i++) move(relTurn(s.dirs[i - 1], s.dirs[i]));
    }
  }
  put(t.stamps.length ? 1 : 0, 1);
  if (t.stamps.length) {
    // one bit per free cell, then the kinds
    const free = freeCells(t), at = new Map(t.stamps);
    for (const c of free) put(at.has(c) ? 1 : 0, 1);
    for (const [, k] of t.stamps) put(k, 3);
  }
  text(t.name); text(t.by);
  while (bits.length % 6) bits.push(0);
  const chars = [];
  for (let i = 0; i < bits.length; i += 6) chars.push(parseInt(bits.slice(i, i + 6).join(''), 2));
  const sum = crc(chars);
  return [...chars, sum >> 6, sum & 63].map((v) => ABC[v]).join('');
}
function freeCells(t) {
  const occ = passes(t), used = new Set(t.sidings.flatMap((s) => sidingCells(t, s) || []));
  return occ.map((l, c) => (l || used.has(c) ? -1 : c)).filter((c) => c >= 0);
}

/**
 * Read a share code. It may come from anyone, so nothing in it is trusted: every number is checked, sizes are capped
 * and it never throws. Returns { t } or { error: 'empty' | 'newer' | 'bad' }.
 */
export function decode(code) {
  try {
    if (typeof code !== 'string' || !code) return { error: 'empty' };
    if (code.length > MAX_CODE || code.length < 8) return { error: 'bad' };
    const chars = [...code].map((c) => ABC.indexOf(c));
    if (chars.includes(-1)) return { error: 'bad' };
    const lo = chars.pop(), hi = chars.pop();
    if (crc(chars) !== hi * 64 + lo) return { error: 'bad' };
    if (chars[0] !== CODE_VERSION) return { error: chars[0] > CODE_VERSION ? 'newer' : 'bad' };
    const t = read(chars);
    return t && sound(t) ? { t } : { error: 'bad' };
  } catch { return { error: 'bad' }; }
}
function read(chars) {
  let at = 6; // the version is checked already
  const total = chars.length * 6;
  const get = (n) => { let v = 0; for (let i = 0; i < n; i++, at++) { if (at >= total) throw new Error('short'); v = v * 2 + ((chars[Math.floor(at / 6)] >> (5 - at % 6)) & 1); } return v; };
  const move = () => (get(1) ? (get(1) ? 'R' : 'L') : 'S');
  const text = () => { const b = new Uint8Array(get(7)); for (let i = 0; i < b.length; i++) b[i] = get(8); return cleanName(new TextDecoder().decode(b)); };
  const t = newTrack({ w: get(3) + MIN_SIZE, h: get(3) + MIN_SIZE });
  if (t.w > MAX_SIZE || t.h > MAX_SIZE) return null;
  const size = t.w * t.h;
  t.theme = THEME_IDS[get(5)]; t.tod = TODS[get(2)]; t.seed = get(8);
  t.side = get(2); t.pos = get(4);
  if (!THEMES.some((w) => w.theme === t.theme) || !t.tod || t.pos >= reach(t, t.side)) return null;
  const run = (n, c, hd) => {
    if (n > size * 2) throw new Error('long');
    const cells = [], ends = get(1);
    let exit = -1;
    for (let i = 0; i < n; i++) {
      if (c < 0 || c >= size) throw new Error('off the board');
      cells.push(c);
      if (i === n - 1 && !ends) break;
      hd = turn(hd, move());
      if (i === n - 1) exit = hd; else c = next(t, c, hd);
    }
    return { cells, exit };
  };
  const len = get(8);
  if (len) { const r = run(len, startCell(t), opp(t.side)); t.path = r.cells; t.exit = r.exit; }
  for (let k = get(2); k > 0; k--) { const n = get(8), c = get(7), hd = get(2); if (!n) return null; t.loose.push(run(n, c, hd)); }
  for (let k = get(3); k > 0; k--) t.gaps.push(get(7));
  if (t.gaps.length) {
    for (let k = get(4); k > 0; k--) {
      const s = { at: t.gaps[get(3)], stone: get(1) === 1, dirs: [] }, n = get(3);
      if (s.at === undefined || n < 1 || n > MAX_SIDING_LEN) return null;
      s.dirs.push(get(2));
      while (s.dirs.length < n) s.dirs.push(turn(s.dirs.at(-1), move()));
      t.sidings.push({ at: s.at, dirs: s.dirs, stone: s.stone });
    }
  }
  if (!sound(t)) return null; // before its free cells are worked out
  if (get(1)) {
    const cells = freeCells(t).filter(() => get(1));
    if (!cells.length || cells.length > MAX_STAMPS) return null;
    t.stamps = cells.map((c) => [c, get(3)]);
  }
  t.name = text(); t.by = text();
  if (total - at > 5) return null; // something else is hanging on
  while (at < total) if (get(1)) return null;
  return t;
}

/** The code in whatever was pasted: the code itself, or a whole link with ?track=... (perhaps with words round it). */
export function codeFrom(text) {
  const s = String(text ?? '').slice(0, 4000).trim();
  const m = /[?&]track=([A-Za-z0-9_-]+)/.exec(s);
  if (m) return m[1];
  return s.replace(/\s+/g, '');
}
/** The same puzzle has the same key, whatever its name or scenery (for the once-a-day coins). */
export const puzzleKey = (t) => encode({ ...t, theme: 'meadow', tod: 'day', seed: 0, stamps: [], name: '', by: '' });
