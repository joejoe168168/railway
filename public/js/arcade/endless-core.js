// Endless Express: the rules, without any graphics. A run is a strip of land seven tiles wide that goes on for
// ever to the north. The train never stops; the player lays the next piece at the cursor.
//
//  - Everything random comes from the injected `rng`, and time only passes in step(dt), so a run can be replayed.
//  - x is the column (0 … COLS-1), r the row (north = +1). Headings and turns are the ones from level.js.
//  - The cursor always stands on a free tile: a piece that would lead straight into a stone, water or the edge
//    is refused (place() returns 'blocked'). Old track can be crossed at a right angle; those pieces lay themselves.
//  - There is always a way out. The world is made in chunks of CHUNK rows whose first row is clear and which have
//    one guaranteed lane to the next chunk, and the land only falls away behind the train where that leaves
//    the cursor a way out. escape() is the solver that says so (tests/arcade-endless.test.mjs checks it over many seeds).
import { mulberry32, turn, opp } from '../level.js';

export const COLS = 7;
export const CHUNK = 6;          // rows made at a time
export const LOOK = 18;          // rows that exist ahead of the train and the cursor
export const BACK = 8;           // rows kept behind the furthest point the train has reached
export const SINK = 3;           // rows below that which are closed already but still there to be seen sinking
export const TAIL = 26;          // pieces of old track kept behind the train; older ones sink into the ground
export const MAX_LEAD = 9;       // pieces that may lie ahead of the train
export const BIOME_ROWS = 36;    // rows before the land changes
export const CURVE = Math.PI / 4; // length of a curved piece, in tiles
export const CHAIN = [0, 5, 12, 22, 36]; // quick placements in a row needed for ×1 … ×5
export const EARLY = 3;          // placing with this many pieces ahead of the train counts as quick
export const POWERS = { magnet: 9, slow: 7, double: 10, shield: Infinity }; // seconds
export const BOOST = { time: 2.6, k: 1.8, cool: 5 };
export const POINTS = { tile: 1, coin: 2, cross: 5, station: 10, close: 3 };
export const BIOMES = ['meadow', 'autumn', 'snow', 'desert', 'candy', 'mountain', 'garden', 'toy', 'dino', 'volcano', 'reef', 'space', 'harbour', 'spooky', 'city'];
export const DX = [0, 1, 0, -1];
export const DR = [1, 0, -1, 0]; // north is up the strip

/** ★ for getting going, ★★ for a good run, ★★★ for a long one with a combo. */
export const starsFor = (score) => (score >= 2500 ? 3 : score >= 700 ? 2 : score >= 100 ? 1 : 0);
/** 🪙 for the purse (the host pays at most MAX_ARCADE_COINS): a quarter of the coins picked up, and 2 for every station. */
export const payFor = (run) => Math.round(run.coins / 4) + run.visited * 2;

/** Speed in tiles per second after t seconds: very gentle for the first half minute, then rising smoothly for ever. */
export function speedAt(t) {
  const e = Math.max(0, t - 12);
  return 0.5 + 1.15 * (1 - Math.exp(-e / 130)) + e * 0.002;
}
/** How crowded the land is, 0 … 1, by chunk. */
export const densityAt = (chunk) => Math.max(0, Math.min(1, (chunk - 2) / 16));
export const multOf = (chain) => { let m = 1; for (let i = 1; i < CHAIN.length; i++) if (chain >= CHAIN[i]) m = i + 1; return m; };

export class EndlessRun {
  constructor({ rng = mulberry32((Math.random() * 2 ** 31) | 0) } = {}) {
    this.rng = rng;
    this.rows = new Map(); // r -> { r, chunk, biome, cells: [{ block, coin, item, st, seed, track: [] }] }
    this.stations = new Map(); // id -> { id, x, r (lower of its two rows), side, done }
    this.events = [];      // what happened since the caller last emptied it: { type, … }
    this.minRow = -4;
    this.top = -5;
    this.nextId = 1;
    this.lane = 3;
    this.biomes = this.shuffledBiomes();
    this.sinceItem = 0; this.sinceStation = 0;
    this.time = 0;
    this.phase = 'run';    // 'run' | 'crash'
    this.score = 0;
    this.parts = { tiles: 0, coins: 0, stations: 0, crossings: 0, close: 0 }; // points by where they came from
    this.distance = 0; this.coins = 0; this.visited = 0; this.crossings = 0;
    this.chain = 0; this.bestMult = 1;
    this.power = { magnet: 0, slow: 0, double: 0, shield: 0 }; // seconds left (shield: 1 = in hand)
    this.boost = 0; this.boostCool = 0;
    this.maxTrainRow = 0;
    this.trapped = false;
    for (let r = -4; r < 0; r++) this.addRow(r, 0);
    this.top = -1;
    // the line out of the first station is already there: eight pieces, with the train on the fourth
    this.path = [];        // every piece on the ground, oldest first
    this.cur = 3;          // index in path of the piece the train is on
    this.u = 0.5;          // how far along it, 0 … 1
    this.cursor = { x: 3, r: -3, h: 0 };
    this.grow();
    for (let i = 0; i < 8; i++) this.lay(0, 'start');
    this.addStation(4, 0, 1).done = true;
  }

  shuffledBiomes() {
    const list = BIOMES.slice(1);
    for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(this.rng() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
    return [BIOMES[0], ...list];
  }
  biomeAt(r) { return this.biomes[Math.floor(Math.max(0, r) / BIOME_ROWS) % this.biomes.length]; }

  // ---------------------------------------------------------------- land
  addRow(r, chunk) {
    const cells = [];
    for (let x = 0; x < COLS; x++) cells.push({ block: null, coin: false, item: null, st: 0, seed: this.rng(), track: [] });
    const row = { r, chunk, biome: this.biomeAt(r), cells };
    this.rows.set(r, row);
    return row;
  }
  cell(x, r) { return x < 0 || x >= COLS ? null : this.rows.get(r)?.cells[x] || null; }

  /** Make land until LOOK rows lie ahead of the train and the cursor. */
  grow() {
    const need = Math.max(this.maxTrainRow, this.cursor.r) + LOOK;
    while (this.top < need) this.addChunk((this.top + 1) / CHUNK);
  }

  addChunk(c) {
    const rng = this.rng, r0 = c * CHUNK, d = densityAt(c);
    const int = (n) => Math.floor(rng() * n);
    for (let i = 0; i < CHUNK; i++) this.addRow(r0 + i, c);
    this.top = r0 + CHUNK - 1;
    // the guaranteed lane: north, with a sideways stretch in some rows
    const lane = [];
    let x = this.lane;
    for (let i = 0; i < CHUNK; i++) {
      const r = r0 + i;
      lane.push([x, r]);
      let to = x;
      if (c === 1) to = i === 2 ? x + (rng() < 0.5 ? -2 : 2) : x;         // the first bend, marked with coins
      else if (c === 2) to = i === 2 ? 3 : x;                             // and back again, round the first stone
      else if (c > 2 && i > 0 && rng() < 0.42 + d * 0.2) to = int(COLS);
      while (x !== to) { x += Math.sign(to - x); lane.push([x, r]); }
    }
    this.lane = x;
    const onLane = new Set(lane.map(([a, b]) => a + ',' + b));
    const free = (a, r) => { const q = this.cell(a, r); return q && !q.block && !q.item && !onLane.has(a + ',' + r); };
    const kind = () => { const k = rng(); return k < 0.42 ? 'tree' : k < 0.76 ? 'stone' : 'pond'; };
    const block = (a, r, k) => { if (free(a, r) && r > r0) this.cell(a, r).block = k; };

    // a station beside a straight stretch of the lane, now and then
    if (c > 2 && ++this.sinceStation >= 3) {
      for (let i = 1; i < lane.length - 1; i++) {
        const [a, r] = lane[i], [b, s] = lane[i + 1];
        const side = a > 3 ? -1 : 1;
        if (a !== b || s !== r + 1 || r <= r0 || !free(a + side, r) || !free(a + side, s)) continue;
        this.addStation(a + side, r, side);
        this.sinceStation = 0;
        break;
      }
    }
    // obstacles: a few on their own, then walls with gates in them
    if (c === 2) { block(lane[0][0], r0 + 3, 'stone'); for (const a of [0, 6]) block(a, r0 + 4, 'tree'); }
    else if (c > 0) {
      if (c > 3 && rng() < 0.25 + d * 0.5) {
        const r = r0 + 1 + int(CHUNK - 1), k = kind(), gap = int(COLS), wide = d < 0.6;
        for (let a = 0; a < COLS; a++) if (a !== gap && !(wide && a === gap + 1)) block(a, r, k);
      }
      const n = Math.round(1 + d * 9 + rng() * 2);
      for (let i = 0; i < n; i++) {
        const a = int(COLS), r = r0 + 1 + int(CHUNK - 1), k = kind();
        block(a, r, k);
        if (k === 'pond' && rng() < 0.4) block(a + 1, r, k); // sometimes a longer lake
      }
    }
    // coins show the lane at first; later only in parts, with a few beside it for the brave
    const from = c < 4 ? 0 : int(lane.length - 3), len = c < 4 ? 99 : 4 + int(5);
    lane.forEach(([a, r], i) => { if (i >= from && i < from + len && r > 1) this.cell(a, r).coin = true; });
    if (c > 2 && rng() < 0.45) { const a = int(COLS), r = r0 + 1 + int(3); for (let i = 0; i < 3; i++) if (free(a, r + i)) this.cell(a, r + i).coin = true; }
    // power-ups: the first is a shield, a second chance for a new driver
    if (c >= 2 && (c === 2 || ++this.sinceItem >= 3 || (this.sinceItem === 2 && rng() < 0.5))) {
      const spots = lane.filter(([, r]) => r > r0 + 1);
      let [a, r] = spots[int(spots.length)];
      for (const s of rng() < 0.5 ? [-1, 1] : [1, -1]) if (c > 4 && free(a + s, r)) { a += s; break; } // a step aside, later on
      const q = this.cell(a, r), k = rng();
      q.coin = false;
      q.item = c === 2 ? 'shield' : k < 0.3 ? 'magnet' : k < 0.55 ? 'double' : k < 0.78 ? 'slow' : 'shield';
      this.sinceItem = 0;
    }
  }

  addStation(x, r, side) {
    const st = { id: this.nextId++, x, r, side, done: false }; // side: which way it lies from the track (+1 = east)
    this.stations.set(st.id, st);
    for (const i of [0, 1]) { const q = this.cell(x, r + i); q.block = 'station'; q.st = st.id; q.coin = false; }
    return st;
  }

  // ---------------------------------------------------------------- where a piece may lead
  /**
   * Leaving tile (x, r) with heading h: where does the next piece go? Track already lying at a right angle is
   * crossed, so the answer may be further on. Returns { x, r, over } (over = tiles crossed), or null if the way is blocked.
   * With smash, stones, trees and water don't count (the shield clears them).
   */
  exit(x, r, h, smash = false) {
    let over = 0;
    for (;;) {
      x += DX[h]; r += DR[h];
      if (x < 0 || x >= COLS || r < this.minRow) return null;
      if (r > this.top) return { x, r, over };
      const q = this.cell(x, r);
      if (!q || (q.block && !(smash && q.block !== 'station'))) return null;
      if (!q.track.length) return { x, r, over };
      const p = q.track[0];
      if (q.track.length > 1 || p.hin !== p.hout || (p.hin + h) % 2 === 0) return null;
      over++;
    }
  }

  /**
   * The solver: the shortest list of choices from the cursor to land that is not made yet, or null when there is
   * none. (A shortest way never needs a tile twice except to cross itself, so a plain search over tile + heading is
   * exact.) Every new chunk starts with a clear row and has a lane through it, so reaching its edge means the
   * run can always go on.
   */
  escape(from = this.cursor, smash = false) {
    const key = (a) => ((a.r - this.minRow) * COLS + a.x) * 4 + a.h;
    const seen = new Uint8Array((this.top - this.minRow + 2) * COLS * 4);
    const q = [{ x: from.x, r: from.r, h: from.h, prev: null, c: null }];
    seen[key(from)] = 1;
    for (let i = 0; i < q.length; i++) {
      const s = q[i];
      for (const c of ['S', 'L', 'R']) {
        const h = turn(s.h, c), n = this.exit(s.x, s.r, h, smash);
        if (!n) continue;
        const e = { x: n.x, r: n.r, h, prev: s, c };
        if (n.r > this.top) { const out = []; for (let k = e; k.prev; k = k.prev) out.push(k.c); return out.reverse(); }
        const k = key(e);
        if (seen[k]) continue;
        seen[k] = 1;
        q.push(e);
      }
    }
    return null;
  }

  /** What a helpful friend would press: towards coins if that is safe, else the shortest way on. */
  hint() {
    const { x, r, h } = this.cursor, here = this.cell(x, r).track;
    for (const c of ['S', 'L', 'R']) {
      const to = turn(h, c), n = this.exit(x, r, to);
      const q = n && this.cell(n.x, n.r);
      if (!q || !(q.coin || q.item)) continue;
      here.push({ hin: h, hout: to }); // as if the piece were already there
      const way = this.escape({ x: n.x, r: n.r, h: to });
      here.pop();
      if (way) return c;
    }
    return this.escape()?.[0] || null;
  }

  // ---------------------------------------------------------------- the player
  get lead() { return this.path.length - 1 - this.cur; }
  get mult() { return multOf(this.chain); }
  get speed() { return speedAt(this.time) * (this.power.slow > 0 ? 0.55 : 1) * (this.boost > 0 ? BOOST.k : 1); }
  /** Tiles the train can still drive. */
  get track() {
    let s = (1 - this.u) * this.path[this.cur].len;
    for (let i = this.cur + 1; i < this.path.length; i++) s += this.path[i].len;
    return s;
  }

  /** Put a piece at the cursor, leading to heading h, plus the crossings after it. The way must be open. */
  lay(h, by = 'player') {
    const { cursor } = this;
    const add = (hin, hout, auto) => {
      const p = { id: this.nextId++, x: cursor.x, r: cursor.r, hin, hout, len: hin === hout ? 1 : CURVE, auto, by, at: this.time };
      this.path.push(p);
      const q = this.cell(p.x, p.r);
      q.track.push(p);
      p.cross = q.track.length > 1;
      cursor.x += DX[hout]; cursor.r += DR[hout]; cursor.h = hout;
      return p;
    };
    const first = add(cursor.h, h, false);
    while (this.cell(cursor.x, cursor.r)?.track.length) add(h, h, true);
    return first;
  }

  /** Lay 'S' | 'L' | 'R' at the cursor. Returns 'ok', 'blocked' (no way through there), 'full' (far enough ahead) or 'over'. */
  place(c) {
    if (this.phase !== 'run') return 'over';
    if (this.lead >= MAX_LEAD) return 'full';
    const h = turn(this.cursor.h, c);
    if (!this.exit(this.cursor.x, this.cursor.r, h)) { this.events.push({ type: 'blocked', c, h }); return 'blocked'; }
    const lead = this.lead, before = this.mult;
    // a piece laid under the train's nose
    if (lead === 0 && this.u > 0.45 && this.closeId !== this.path[this.cur].id) {
      this.closeId = this.path[this.cur].id;
      this.gain('close', POINTS.close, this.path[this.cur]);
    }
    if (lead >= EARLY) this.chain = Math.min(this.chain + 1, CHAIN[CHAIN.length - 1] + 6);
    const piece = this.lay(h);
    this.grow();
    this.trapped = !this.escape();
    this.events.push({ type: 'place', piece, c });
    if (this.mult > before) { this.bestMult = Math.max(this.bestMult, this.mult); this.events.push({ type: 'combo', mult: this.mult }); }
    return 'ok';
  }

  /** Take back the last piece (with the crossings it made), unless the train is on it. */
  undo() {
    if (this.phase !== 'run') return false;
    let i = this.path.length - 1;
    while (i > this.cur && this.path[i].auto) i--;
    if (i <= this.cur) return false;
    const gone = this.path.splice(i);
    for (const p of gone) this.lift(p);
    const p = gone[0];
    Object.assign(this.cursor, { x: p.x, r: p.r, h: p.hin });
    this.chain = Math.max(0, this.chain - 1);
    this.trapped = !this.escape();
    this.events.push({ type: 'undo', piece: p });
    return true;
  }
  lift(p) { const q = this.cell(p.x, p.r); if (q) q.track.splice(q.track.indexOf(p), 1); }

  /** GO: a short burst of speed for double points. Not without track to use it on. */
  go() {
    if (this.phase !== 'run' || this.boost > 0 || this.boostCool > 0 || this.lead < 2) return false;
    this.boost = BOOST.time;
    this.boostCool = BOOST.time + BOOST.cool;
    this.events.push({ type: 'boost' });
    return true;
  }

  // ---------------------------------------------------------------- time
  gain(type, points, at, extra) {
    const k = type === 'close' ? 1 : this.mult * (this.power.double > 0 ? 2 : 1) * (this.boost > 0 ? 2 : 1);
    const n = points * k;
    this.score += n;
    this.parts[{ tile: 'tiles', coin: 'coins', station: 'stations', cross: 'crossings', close: 'close' }[type]] += n;
    this.events.push({ type, x: at.x, r: at.r, points: n, ...extra });
  }

  step(dt) {
    if (this.phase !== 'run') return;
    this.time += dt;
    let ds = this.speed * dt;
    for (const k of ['magnet', 'slow', 'double']) if (this.power[k] > 0 && (this.power[k] -= dt) <= 0) { this.power[k] = 0; this.events.push({ type: 'powerEnd', kind: k }); }
    this.boost = Math.max(0, this.boost - dt);
    this.boostCool = Math.max(0, this.boostCool - dt);
    while (ds > 0 && this.phase === 'run') {
      const p = this.path[this.cur], left = (1 - this.u) * p.len;
      const u0 = this.u;
      if (ds < left) { this.u += ds / p.len; ds = 0; } else { this.u = 1; ds -= left; }
      if (u0 < 0.5 && this.u >= 0.5) this.reach(p);
      if (this.u >= 1) this.nextPiece(p);
    }
  }

  /** The train is in the middle of piece p: pick up what is there. */
  reach(p) {
    const q = this.cell(p.x, p.r);
    if (q.item) {
      const kind = q.item;
      q.item = null;
      this.power[kind] = kind === 'shield' ? 1 : POWERS[kind];
      this.events.push({ type: 'power', kind, x: p.x, r: p.r });
    }
    const R = this.power.magnet > 0 ? 2 : 0;
    for (let r = p.r - R; r <= p.r + R; r++) for (let x = p.x - R; x <= p.x + R; x++) {
      const c = this.cell(x, r);
      if (!c?.coin) continue;
      c.coin = false;
      this.coins++;
      this.gain('coin', POINTS.coin, { x, r }, { pulled: x !== p.x || r !== p.r });
    }
    if (p.cross) { this.crossings++; this.gain('cross', POINTS.cross, p); }
    for (let d = 0; d < 4; d++) {
      const s = this.stations.get(this.cell(p.x + DX[d], p.r + DR[d])?.st);
      if (!s || s.done) continue;
      s.done = true;
      this.visited++;
      this.gain('station', POINTS.station, p, { id: s.id });
    }
  }

  nextPiece(p) {
    this.distance++;
    this.gain('tile', POINTS.tile, p);
    if (this.cur === this.path.length - 1 && !this.rescue()) {
      this.phase = 'crash';
      this.boost = 0;
      this.events.push({ type: 'crash', x: this.cursor.x, r: this.cursor.r, h: this.cursor.h });
      return;
    }
    this.cur++;
    this.u = 0;
    this.maxTrainRow = Math.max(this.maxTrainRow, this.path[this.cur].r);
    if (this.lead === 0) {
      this.boost = 0; // no more burst once the track runs short
      if (this.mult > 1) { this.chain = CHAIN[this.mult - 2]; this.events.push({ type: 'comboDown', mult: this.mult }); } else this.chain = 0;
    }
    while (this.cur > TAIL) { this.lift(this.path.shift()); this.cur--; }
    this.trim();
    this.grow();
    if (this.trapped) this.trapped = !this.escape(); // old track may have opened up
  }

  /** The shield lays a few pieces by itself (through stones if it has to) instead of letting the train crash. */
  rescue() {
    if (!this.power.shield) return false;
    const way = this.escape() || this.escape(this.cursor, true);
    if (!way) return false;
    this.power.shield = 0;
    const laid = [], smashed = [];
    for (const [i, c] of way.entries()) {
      if (i >= 4 && this.escape()) break; // enough, and the player can take over from here
      const h = turn(this.cursor.h, c);
      const before = this.path.length;
      let { x, r } = this.cursor;
      for (;;) { // clear what stands in the way of the next tile
        x += DX[h]; r += DR[h];
        const q = this.cell(x, r);
        if (q?.block) { q.block = null; smashed.push({ x, r }); }
        if (!q?.track.length) break;
      }
      this.lay(h, 'shield');
      laid.push(...this.path.slice(before));
    }
    this.grow();
    this.trapped = !this.escape();
    this.events.push({ type: 'shield', laid, smashed });
    return true;
  }

  /** Let the land behind fall away, but never under track that is still to be driven, nor so that the cursor is shut in. */
  trim() {
    let low = this.maxTrainRow - BACK;
    for (let i = Math.max(0, this.cur - 3); i < this.path.length; i++) low = Math.min(low, this.path[i].r - 1);
    low = Math.min(low, this.cursor.r - 1);
    while (this.minRow < low) {
      this.minRow++;
      if (!this.trapped && !this.escape()) { this.minRow--; break; }
      const row = this.rows.get(this.minRow - 1 - SINK);
      this.rows.delete(this.minRow - 1 - SINK);
      if (row) for (const q of row.cells) if (q.st && this.stations.get(q.st)?.r === row.r - 1) this.stations.delete(q.st);
    }
  }
}
