// Level generation and train simulation. Pure logic, no three.js.
//
// Grid: x = column (west -> east), y = row (north -> south).
// Directions / sides: 0 = North, 1 = East, 2 = South, 3 = West.
// A track tile connects two sides {a, b}. The train has a heading; it enters a
// tile through the side opposite its heading.
// Missing pieces ("gaps") are filled with a choice relative to the train:
// 'S' straight, 'L' turn left, 'R' turn right.
// Missing piece k always sits on gap k (in order along the real route), so a wrong
// piece sends the train off the route and it crashes instead of giving the answer away.
// Tricks: decoy sidings off the gaps, some long ones ending at a stone on the rails.

export const N = 0, E = 1, S = 2, W = 3;
export const DX = [0, 1, 0, -1];
export const DY = [-1, 0, 1, 0];
export const SIDE_NAMES = ['North', 'East', 'South', 'West'];
export const opp = (d) => (d + 2) % 4;
export const turn = (h, c) => (c === 'L' ? (h + 3) % 4 : c === 'R' ? (h + 1) % 4 : h);
export const relTurn = (hin, hout) => (hin === hout ? 'S' : (hin + 3) % 4 === hout ? 'L' : 'R');
export const CHOICE_NAMES = { S: 'Straight', L: 'Turn left', R: 'Turn right' };
export const CHOICE_ICONS = { S: '⬆', L: '↰', R: '↱' };

export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// rocks: chance a decoy siding is a long "lure" ending at a stone. lure: its longest length.
export const DIFFICULTY = {
  easy:     { label: 'Easy',     w: 6, h: 6, gaps: [1, 1], minLen: 7,  maxLen: 16, decoy: 0.0,  consec: 0.0, rocks: 0,    lure: 3, theme: 'meadow' },
  moderate: { label: 'Moderate', w: 7, h: 7, gaps: [2, 2], minLen: 10, maxLen: 22, decoy: 0.35, consec: 0.2, rocks: 0.15, lure: 3, theme: 'autumn' },
  hard:     { label: 'Hard',     w: 8, h: 8, gaps: [3, 3], minLen: 13, maxLen: 28, decoy: 0.6,  consec: 0.5, rocks: 0.3,  lure: 4, theme: 'snow' },
  expert:   { label: 'Expert',   w: 9, h: 9, gaps: [4, 5], minLen: 16, maxLen: 36, decoy: 0.85, consec: 0.8, rocks: 0.4,  lure: 4, theme: 'desert' },
  tricky:   { label: 'Tricky',   w: 8, h: 8, gaps: [3, 4], minLen: 14, maxLen: 30, decoy: 0.95, consec: 0.5, rocks: 0.75, lure: 5, theme: 'quarry' },
  master:   { label: 'Master',   w: 9, h: 9, gaps: [5, 6], minLen: 20, maxLen: 44, decoy: 1.0,  consec: 0.8, rocks: 0.6,  lure: 5, theme: 'volcano' },
};

export const WORLDS = [
  { theme: 'meadow', name: 'Green Valley', difficulty: 'easy', icon: '🌳', blurb: '1 missing piece' },
  { theme: 'autumn', name: 'Maple Hills', difficulty: 'moderate', icon: '🍁', blurb: '2 missing pieces' },
  { theme: 'snow', name: 'Snowy Peaks', difficulty: 'hard', icon: '❄️', blurb: '3 missing pieces' },
  { theme: 'desert', name: 'Sunny Canyon', difficulty: 'expert', icon: '🌵', blurb: '4–5 missing pieces' },
  { theme: 'quarry', name: 'Stone Quarry', difficulty: 'tricky', icon: '🪨', blurb: '3–4 pieces · stone traps' },
  { theme: 'volcano', name: 'Lava Ridge', difficulty: 'master', icon: '🌋', blurb: '5–6 pieces · long lures' },
];
export const LEVELS_PER_WORLD = 10;
export const TOTAL_LEVELS = WORLDS.length * LEVELS_PER_WORLD;

/** Parameters for campaign level n (1-based). */
export function campaignParams(n) {
  const wi = Math.floor((n - 1) / LEVELS_PER_WORLD);
  const i = (n - 1) % LEVELS_PER_WORLD;
  const world = WORLDS[wi];
  const base = DIFFICULTY[world.difficulty];
  const p = {
    name: `${world.name} ${i + 1}`,
    level: n,
    seed: 7919 * n + 12345,
    w: base.w + (i >= 5 ? 1 : 0),
    h: base.h + (i >= 8 ? 1 : 0),
    gaps: base.gaps[0] === base.gaps[1] ? base.gaps[0] : (i < 5 ? base.gaps[0] : base.gaps[1]),
    minLen: base.minLen + Math.floor(i * 0.8),
    maxLen: base.maxLen + i,
    decoy: wi === 0 ? (i < 4 ? 0 : i < 8 ? 0.3 : 0.6) : Math.min(1, base.decoy + i * 0.03),
    consec: base.consec,
    // Stones appear at the end of Green Valley, then more and more often.
    rocks: wi === 0 ? (i < 8 ? 0 : 0.6) : wi === 1 ? (i < 5 ? 0 : 0.3) : Math.min(0.9, base.rocks + i * 0.02),
    lure: base.lure,
    needRock: (wi === 0 && i >= 8) || (wi === 1 && i === 5), // the levels that introduce stones
    theme: world.theme,
    difficulty: world.difficulty,
  };
  // Gentle start: train comes from the south, so "left" really is left.
  if (wi === 0 && i < 4) p.startSide = S;
  if (wi === 0 && i < 3) p.forceChoices = [['S'], ['L'], ['R']][i];
  return p;
}

/** Parameters for a random puzzle of a difficulty (quick play / multiplayer). */
export function randomParams(difficulty, seed) {
  const base = DIFFICULTY[difficulty] || DIFFICULTY.easy;
  const rng = mulberry32(seed ^ 0x9e3779b9);
  const g = base.gaps[0] + Math.floor(rng() * (base.gaps[1] - base.gaps[0] + 1));
  return {
    name: `${base.label} puzzle`,
    seed, difficulty,
    w: base.w + (rng() < 0.4 ? 1 : 0),
    h: base.h + (rng() < 0.3 ? 1 : 0),
    gaps: g,
    minLen: base.minLen,
    maxLen: base.maxLen,
    decoy: base.decoy,
    consec: base.consec,
    rocks: base.rocks,
    lure: base.lure,
    theme: base.theme,
  };
}

const SCENERY = {
  meadow: [['tree', 30], ['bush', 12], ['flowers', 14], ['house', 10], ['rock', 7], ['pond', 6], ['windmill', 4], ['sheep', 9]],
  autumn: [['autumnTree', 34], ['bush', 10], ['pumpkin', 11], ['house', 11], ['hay', 9], ['rock', 8], ['pond', 5], ['windmill', 4]],
  snow:   [['pine', 40], ['rock', 12], ['snowman', 9], ['house', 11], ['pond', 6], ['igloo', 5], ['bush', 6]],
  desert: [['cactus', 34], ['rock', 18], ['palm', 9], ['tent', 8], ['pond', 4], ['house', 8], ['bush', 8]],
  quarry: [['rock', 30], ['pine', 18], ['tree', 10], ['bush', 10], ['hay', 6], ['house', 8], ['tent', 5], ['pond', 4]],
  volcano: [['rock', 34], ['pine', 14], ['bush', 8], ['cactus', 6], ['pond', 6], ['tent', 6], ['house', 5]],
};

function pickWeighted(rng, list) {
  const total = list.reduce((s, [, w]) => s + w, 0);
  let r = rng() * total;
  for (const [k, w] of list) { if ((r -= w) <= 0) return k; }
  return list[0][0];
}

/** Build a level from parameters. Deterministic for a given seed. */
export function generateLevel(params) {
  for (let attempt = 0; attempt < 600; attempt++) {
    const relax = Math.floor(attempt / 150); // shrink requirements if we keep failing
    const rng = mulberry32(params.seed + attempt * 1013);
    const lvl = tryGenerate(rng, { ...params, minLen: Math.max(4, params.minLen - relax * 3) }, attempt > 300);
    if (lvl) return lvl;
  }
  throw new Error('Could not generate level ' + JSON.stringify(params));
}

function tryGenerate(rng, p, dropForced) {
  const { w, h } = p;
  const inGrid = (x, y) => x >= 0 && y >= 0 && x < w && y < h;
  const side = p.startSide ?? Math.floor(rng() * 4);
  const h0 = opp(side);
  let sx, sy;
  if (side === N) { sy = 0; sx = 1 + Math.floor(rng() * (w - 2)); }
  else if (side === S) { sy = h - 1; sx = 1 + Math.floor(rng() * (w - 2)); }
  else if (side === W) { sx = 0; sy = 1 + Math.floor(rng() * (h - 2)); }
  else { sx = w - 1; sy = 1 + Math.floor(rng() * (h - 2)); }

  // Self-avoiding random walk with backtracking. A path cell may only touch
  // its predecessor and successor, which keeps wrong turns off the real route.
  const visited = new Uint8Array(w * h);
  const path = [];
  let budget = 6000;
  let exitHeading = -1;
  const free = (x, y, fx, fy) => {
    if (!inGrid(x, y) || visited[y * w + x]) return false;
    for (let d = 0; d < 4; d++) {
      const nx = x + DX[d], ny = y + DY[d];
      if (nx === fx && ny === fy) continue;
      if (inGrid(nx, ny) && visited[ny * w + nx]) return false;
    }
    return true;
  };
  const dfs = (x, y, hin, len) => {
    if (--budget < 0) return false;
    visited[y * w + x] = 1;
    path.push({ x, y, hin });
    const order = ['S', 'L', 'R']
      .map((c) => [c, rng() * (c === 'S' ? 1.25 : 1)])
      .sort((a, b) => b[1] - a[1])
      .map((a) => a[0]);
    for (const c of order) {
      const ho = turn(hin, c);
      const nx = x + DX[ho], ny = y + DY[ho];
      if (!inGrid(nx, ny)) {
        if (len >= p.minLen && ho !== side) { exitHeading = ho; return true; }
        continue;
      }
      if (len + 1 > p.maxLen) continue;
      if (free(nx, ny, x, y) && dfs(nx, ny, ho, len + 1)) return true;
    }
    visited[y * w + x] = 0;
    path.pop();
    return false;
  };
  if (!dfs(sx, sy, h0, 1)) return null;
  for (let i = 0; i < path.length; i++) {
    const c = path[i], n = path[i + 1];
    c.hout = n ? DX.findIndex((dx, d) => c.x + dx === n.x && c.y + DY[d] === n.y) : exitHeading;
    c.rel = relTurn(c.hin, c.hout);
  }

  // Pick the missing pieces.
  const L = path.length;
  const cand = [];
  for (let i = 1; i < L; i++) cand.push(i);
  let gapIdx = [];
  const forced = dropForced ? null : p.forceChoices;
  if (forced) {
    for (const want of forced) {
      const opts = cand.filter((i) => path[i].rel === want && !gapIdx.includes(i) && i > 2 && i < L - 1);
      if (!opts.length) return null;
      gapIdx.push(opts[Math.floor(rng() * opts.length)]);
    }
  } else {
    const count = Math.min(p.gaps, L - 2);
    if (count >= 2 && rng() < p.consec) {
      const i = 1 + Math.floor(rng() * (L - 2));
      gapIdx.push(i, i + 1);
    }
    let guard = 0;
    while (gapIdx.length < count && guard++ < 500) {
      const i = cand[Math.floor(rng() * cand.length)];
      if (gapIdx.includes(i)) continue;
      // turns are more interesting than straights
      if (path[i].rel === 'S' && rng() < 0.45) continue;
      gapIdx.push(i);
    }
    if (gapIdx.length < count) return null;
    if (count >= 2 && gapIdx.every((i) => path[i].rel === 'S')) return null;
  }
  gapIdx.sort((a, b) => a - b);

  const tiles = Array.from({ length: h }, () => Array(w).fill(null));
  path.forEach((c, i) => {
    const g = gapIdx.indexOf(i);
    tiles[c.y][c.x] = g >= 0 ? { type: 'gap', idx: g } : { type: 'track', a: opp(c.hin), b: c.hout };
  });

  // Decoy spurs: a wrong turn at a gap leads onto a dead-end siding.
  if (p.decoy > 0) {
    for (const gi of gapIdx) {
      const c = path[gi];
      for (const wrong of ['S', 'L', 'R']) {
        if (wrong === c.rel || rng() >= p.decoy) continue;
        let hd = turn(c.hin, wrong);
        let x = c.x + DX[hd], y = c.y + DY[hd];
        if (!inGrid(x, y) || tiles[y][x]) continue;
        // A lure looks like the real line for a few tiles, then a stone blocks the rails.
        const rocky = rng() < (p.rocks || 0);
        const len = rocky ? 2 + Math.floor(rng() * Math.max(1, (p.lure || 3) - 1)) : 1 + Math.floor(rng() * 3);
        for (let k = 0; k < len; k++) {
          let nh = hd;
          if (k < len - 1 && rng() < 0.35) nh = turn(hd, rng() < 0.5 ? 'L' : 'R');
          const nx = x + DX[nh], ny = y + DY[nh];
          const last = k === len - 1 || !inGrid(nx, ny) || tiles[ny][nx];
          if (last) { tiles[y][x] = rocky ? { type: 'rock', a: opp(hd), b: hd } : { type: 'buffer', a: opp(hd) }; break; }
          tiles[y][x] = { type: 'track', a: opp(hd), b: nh };
          hd = nh; x = nx; y = ny;
        }
      }
    }
  }

  if (p.needRock && !tiles.some((row) => row.some((t) => t?.type === 'rock'))) return null;

  const first = path[0], last = path[L - 1];
  const level = {
    name: p.name || 'Puzzle',
    params: p,
    seed: p.seed,
    w, h,
    theme: p.theme || 'meadow',
    tiles,
    path: path.map(({ x, y }) => ({ x, y })),
    gapCount: gapIdx.length,
    gaps: gapIdx.map((i) => ({ x: path[i].x, y: path[i].y, heading: path[i].hin })),
    solution: gapIdx.map((i) => path[i].rel),
    start: { x: first.x, y: first.y, heading: h0, side, ox: first.x - DX[h0], oy: first.y - DY[h0] },
    dest: { x: last.x, y: last.y, heading: exitHeading, side: exitHeading, ox: last.x + DX[exitHeading], oy: last.y + DY[exitHeading] },
  };

  if (simulate(level, level.solution).result !== 'win') return null;

  // Scenery inside the grid.
  const kinds = SCENERY[level.theme] || SCENERY.meadow;
  const scenery = [];
  const reserved = new Set();
  const reserve = (x, y) => reserved.add(x + ',' + y);
  // keep the station approaches clear
  for (const st of [level.start, level.dest]) {
    const out = st === level.start ? opp(st.heading) : st.heading;
    for (let k = 1; k <= 2; k++) {
      const x = st.x + DX[out] * k, y = st.y + DY[out] * k;
      reserve(x, y);
      for (const d of [(out + 1) % 4, (out + 3) % 4]) reserve(x + DX[d], y + DY[d]);
    }
  }
  const R = 2;
  for (let y = -R; y < h + R; y++) {
    for (let x = -R; x < w + R; x++) {
      const inside = inGrid(x, y);
      if (inside && tiles[y][x]) continue;
      if (reserved.has(x + ',' + y)) continue;
      const density = inside ? 0.45 : 0.55;
      if (rng() > density) continue;
      let kind = pickWeighted(rng, kinds);
      if (!inside && (kind === 'pond' || kind === 'house') && rng() < 0.5) kind = kinds[0][0];
      scenery.push({ x, y, kind, rot: rng() * Math.PI * 2, scale: 0.8 + rng() * 0.4, ox: (rng() - 0.5) * 0.5, oz: (rng() - 0.5) * 0.5, r: rng() });
    }
  }
  level.scenery = scenery;
  return level;
}

/**
 * Run the train through the level with the given choices (choices[k] fills gap k).
 * Returns { steps, result: 'win' | 'crash' | 'incomplete', reason, crash, next, used }.
 * steps: [{x, y, a, b, gap?, choice?}] in travel order (a = entry side, b = exit side).
 */
export function simulate(level, choices) {
  const { w, h, tiles, start, dest } = level;
  let x = start.x, y = start.y, hd = start.heading;
  let ci = 0;
  const steps = [];
  for (let guard = 0; guard < w * h * 4; guard++) {
    if (x < 0 || y < 0 || x >= w || y >= h) {
      if (x === dest.ox && y === dest.oy) return { steps, result: 'win', used: ci };
      return { steps, result: 'crash', reason: 'offtrack', crash: { x, y, heading: hd }, used: ci };
    }
    const t = tiles[y][x];
    const entry = opp(hd);
    if (t && t.type === 'track') {
      if (t.a !== entry && t.b !== entry) return { steps, result: 'crash', reason: 'derail', crash: { x, y, heading: hd }, used: ci };
      const out = t.a === entry ? t.b : t.a;
      steps.push({ x, y, a: entry, b: out });
      hd = out;
    } else if (t && t.type === 'buffer') {
      return { steps, result: 'crash', reason: 'buffer', crash: { x, y, heading: hd }, used: ci };
    } else if (t && t.type === 'rock') {
      return { steps, result: 'crash', reason: 'rock', crash: { x, y, heading: hd }, used: ci };
    } else if (t && t.type === 'gap') {
      const choice = choices[t.idx];
      if (!choice) return { steps, result: 'incomplete', reason: 'gap', next: { x, y, heading: hd, gap: t.idx }, crash: { x, y, heading: hd }, used: ci };
      const out = turn(hd, choice);
      steps.push({ x, y, a: entry, b: out, gap: t.idx, choice: t.idx });
      ci++;
      hd = out;
    } else {
      return { steps, result: 'crash', reason: 'offtrack', crash: { x, y, heading: hd }, used: ci };
    }
    x += DX[hd]; y += DY[hd];
  }
  return { steps, result: 'crash', reason: 'loop', crash: { x, y, heading: hd }, used: ci };
}
