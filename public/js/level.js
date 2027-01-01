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
// Tricks: decoy sidings off the gaps, some long ones ending at a stone on the rails;
// crossings where the line goes over itself (the train always goes straight across);
// tunnels that hide a stretch of track (a hill with one opening is a dead end).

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
// cross: crossings on the route. tunnels: hidden stretches of the real line (dead-end sidings
// can end inside a hill too). They are at most; minCross / minTunnels (1 if left out) say how many there must be.
export const DIFFICULTY = {
  easy:     { label: 'Easy',     w: 6, h: 6, gaps: [1, 1], minLen: 7,  maxLen: 16, decoy: 0.0,  consec: 0.0, rocks: 0,    lure: 3, theme: 'meadow' },
  moderate: { label: 'Moderate', w: 7, h: 7, gaps: [2, 2], minLen: 10, maxLen: 22, decoy: 0.35, consec: 0.2, rocks: 0.15, lure: 3, theme: 'autumn' },
  hard:     { label: 'Hard',     w: 8, h: 8, gaps: [3, 3], minLen: 13, maxLen: 28, decoy: 0.6,  consec: 0.5, rocks: 0.3,  lure: 4, theme: 'snow' },
  expert:   { label: 'Expert',   w: 9, h: 9, gaps: [4, 5], minLen: 16, maxLen: 36, decoy: 0.85, consec: 0.8, rocks: 0.4,  lure: 4, theme: 'desert' },
  tricky:   { label: 'Tricky',   w: 8, h: 8, gaps: [3, 4], minLen: 14, maxLen: 30, decoy: 0.95, consec: 0.5, rocks: 0.75, lure: 5, theme: 'quarry' },
  master:   { label: 'Master',   w: 9, h: 9, gaps: [5, 6], minLen: 20, maxLen: 44, decoy: 1.0,  consec: 0.8, rocks: 0.6,  lure: 5, theme: 'volcano' },
  junction: { label: 'Junction', w: 8, h: 8, gaps: [3, 4], minLen: 16, maxLen: 36, decoy: 0.7,  consec: 0.3, rocks: 0.35, lure: 4, cross: 2, theme: 'city' },
  tunnel:   { label: 'Tunnels',  w: 9, h: 8, gaps: [4, 4], minLen: 16, maxLen: 36, decoy: 0.85, consec: 0.4, rocks: 0.6,  lure: 4, tunnels: 2, theme: 'mountain' },
  reef:     { label: 'Reef',     w: 8, h: 8, gaps: [3, 4], minLen: 14, maxLen: 32, decoy: 0.75, consec: 0.4, rocks: 0.45, lure: 4, tunnels: 1, theme: 'reef' },
  space:    { label: 'Space',    w: 9, h: 9, gaps: [4, 5], minLen: 18, maxLen: 40, decoy: 0.9,  consec: 0.5, rocks: 0.5,  lure: 5, cross: 1, tunnels: 1, theme: 'space' },
  garden:   { label: 'Garden',   w: 9, h: 9, gaps: [4, 5], minLen: 18, maxLen: 42, decoy: 0.95, consec: 0.6, rocks: 0.55, lure: 5, cross: 1, tunnels: 1, theme: 'garden' },
  toy:      { label: 'Toy Town', w: 9, h: 9, gaps: [5, 6], minLen: 20, maxLen: 46, decoy: 1.0,  consec: 0.6, rocks: 0.6,  lure: 5, cross: 1, tunnels: 1, theme: 'toy' },
  dino:     { label: 'Dino Valley', w: 9, h: 9, gaps: [5, 6], minLen: 20, maxLen: 46, decoy: 1.0,  consec: 0.6, rocks: 0.75, lure: 5, cross: 1, tunnels: 1, theme: 'dino' },
  harbour:  { label: 'Harbour City', w: 9, h: 9, gaps: [5, 6], minLen: 22, maxLen: 48, decoy: 1.0, consec: 0.6, rocks: 0.75, lure: 5, cross: 2, minCross: 2, tunnels: 1, theme: 'harbour' },
  spooky:   { label: 'Spooky Hollow', w: 9, h: 9, gaps: [6, 6], minLen: 22, maxLen: 48, decoy: 1.0, consec: 0.6, rocks: 0.8, lure: 5, cross: 1, tunnels: 2, minTunnels: 2, theme: 'spooky' },
  fair:     { label: 'Funfair',  w: 9, h: 9, gaps: [5, 6], minLen: 22, maxLen: 48, decoy: 1.0,  consec: 0.7, rocks: 0.75, lure: 5, cross: 2, tunnels: 1, theme: 'fair' },
  ultimate: { label: 'Ultimate', w: 9, h: 9, gaps: [5, 6], minLen: 20, maxLen: 46, decoy: 1.0,  consec: 0.6, rocks: 0.7,  lure: 5, cross: 2, tunnels: 2, theme: 'candy' },
};

export const WORLDS = [
  { theme: 'meadow', name: 'Green Valley', difficulty: 'easy', icon: '🌳', blurb: '1 missing piece' },
  { theme: 'autumn', name: 'Maple Hills', difficulty: 'moderate', icon: '🍁', blurb: '2 missing pieces' },
  { theme: 'snow', name: 'Snowy Peaks', difficulty: 'hard', icon: '❄️', blurb: '3 missing pieces' },
  { theme: 'desert', name: 'Sunny Canyon', difficulty: 'expert', icon: '🌵', blurb: '4–5 missing pieces' },
  { theme: 'quarry', name: 'Stone Quarry', difficulty: 'tricky', icon: '🪨', blurb: '3–4 pieces · stone traps' },
  { theme: 'volcano', name: 'Lava Ridge', difficulty: 'master', icon: '🌋', blurb: '5–6 pieces · long lures' },
  { theme: 'city', name: 'Junction City', difficulty: 'junction', icon: '🏙️', blurb: '3–4 pieces · crossings',
    intro: ['🚦 Crossings!', 'Where two tracks cross, the train always goes straight across.'] },
  { theme: 'mountain', name: 'Misty Mountains', difficulty: 'tunnel', icon: '⛰️', blurb: '4 pieces · tunnels',
    intro: ['⛰️ Tunnels!', 'Track hides inside the hills. A hill with only one opening is a dead end.'] },
  { theme: 'candy', name: 'Candy Land', difficulty: 'ultimate', icon: '🍭', blurb: '5–6 pieces · everything',
    intro: ['🍭 Candy Land', 'Crossings, tunnels and stones all together. Good luck!'] },
  { theme: 'reef', name: 'Coral Reef', difficulty: 'reef', icon: '🐠', blurb: '3–4 pieces · sea caves',
    intro: ['🐠 Coral Reef', 'A train under the sea! Rock caves hide some of the track.'] },
  { theme: 'space', name: 'Star Station', difficulty: 'space', icon: '🚀', blurb: '4–5 pieces · crossings · craters',
    intro: ['🚀 Star Station', 'Rails on the moon! Watch for crossings and crater caves.'] },
  { theme: 'garden', name: 'Blossom Garden', difficulty: 'garden', icon: '🌸', blurb: '4–5 pieces · crossings · bamboo hills',
    intro: ['🌸 Blossom Garden', 'Peach blossoms and red lanterns. Look for the crossing and the bamboo hill tunnel!'] },
  { theme: 'toy', name: 'Toy Town', difficulty: 'toy', icon: '🧸', blurb: '5–6 pieces · crossings · toy-block hills',
    intro: ['🧸 Toy Town', 'A train set in the playroom! Teddies, building blocks and balloons. Up to six pieces to find!'] },
  { theme: 'dino', name: 'Dino Valley', difficulty: 'dino', icon: '🦕', blurb: '5–6 pieces · crossings · jungle hills',
    intro: ['🦕 Dino Valley', 'Long, long ago! Ferns, giant eggs and a friendly long-neck dinosaur. Watch out for boulders on the rails.'] },
  // tods: the time of day of each level (d day, s sunset, n night); these are at their best in the evening
  { theme: 'harbour', name: 'Harbour City', difficulty: 'harbour', icon: '🌉', blurb: '5–6 pieces · busy crossings', tods: 'ddsdsnsdsn',
    intro: ['🌉 Harbour City', 'Ding ding! Trams, neon lights and boats with red sails. Watch the crossings, and tap the ferry to hear it toot!'] },
  { theme: 'spooky', name: 'Spooky Hollow', difficulty: 'spooky', icon: '👻', blurb: '6 pieces · two tunnels', tods: 'dsdnsdsnsn',
    intro: ['👻 Spooky Hollow', 'Grinning pumpkins, a wobbly old house and very friendly ghosts. Tap a ghost to hear it say boo!'] },
  { theme: 'fair', name: 'Funfair', difficulty: 'fair', icon: '🎡', blurb: '5–6 pieces · crossings · big-top tents', tods: 'dsddsnsdsn',
    intro: ['🎡 Funfair', 'Roll up, roll up! A big wheel, a merry-go-round and popcorn. The line goes through the striped circus tents!'] },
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
    // Crossings and tunnels start with one, then build up.
    cross: base.cross ? (i < 4 ? 1 : base.cross) : 0,
    tunnels: base.tunnels ? (i < 4 ? 1 : base.tunnels) : 0,
    tunnelLures: base.tunnels ? (i < 3 ? 0 : 0.7) : 0,
    minCross: base.minCross,
    minTunnels: base.minTunnels,
    theme: world.theme,
    difficulty: world.difficulty,
  };
  // the middle of every world is at sunset and its last level at night
  if (i === 4) p.tod = 'sunset';
  if (i === 9) p.tod = 'night';
  if (world.tods) p.tod = { d: 'day', s: 'sunset', n: 'night' }[world.tods[i]];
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
    cross: base.cross || 0,
    tunnels: base.tunnels || 0,
    tunnelLures: base.tunnels ? 0.7 : 0,
    minCross: base.minCross,
    minTunnels: base.minTunnels,
    theme: base.theme,
    // most puzzles are in daylight, some at sunset or at night
    tod: ((r) => (r < 0.15 ? 'night' : r < 0.4 ? 'sunset' : 'day'))(rng()),
  };
}

const SCENERY = {
  meadow: [['tree', 30], ['bush', 12], ['flowers', 14], ['house', 10], ['rock', 7], ['pond', 6], ['windmill', 4], ['sheep', 9]],
  autumn: [['autumnTree', 34], ['bush', 10], ['pumpkin', 11], ['house', 11], ['hay', 9], ['rock', 8], ['pond', 5], ['windmill', 4]],
  snow:   [['pine', 40], ['rock', 12], ['snowman', 9], ['house', 11], ['pond', 6], ['igloo', 5], ['bush', 6]],
  desert: [['cactus', 34], ['rock', 18], ['palm', 9], ['tent', 8], ['pond', 4], ['house', 8], ['bush', 8]],
  quarry: [['rock', 30], ['pine', 18], ['tree', 10], ['bush', 10], ['hay', 6], ['house', 8], ['tent', 5], ['pond', 4]],
  volcano: [['rock', 34], ['pine', 14], ['bush', 8], ['cactus', 6], ['pond', 6], ['tent', 6], ['house', 5]],
  city:   [['tower', 22], ['house', 18], ['tree', 20], ['bush', 10], ['flowers', 10], ['pond', 4], ['lamp', 10]],
  mountain: [['pine', 34], ['rock', 16], ['peak', 10], ['sheep', 8], ['house', 7], ['bush', 8], ['pond', 4]],
  reef:   [['seaweed', 26], ['coral', 30], ['shell', 10], ['starfish', 10], ['rock', 8], ['chest', 3], ['anchor', 3], ['fishy', 8]],
  space:  [['crater', 22], ['moonRock', 18], ['crystal', 16], ['rocket', 7], ['dish', 7], ['alien', 8]],
  garden: [['blossomTree', 30], ['bamboo', 16], ['lantern', 12], ['pavilion', 5], ['koiPond', 6], ['flowers', 10], ['rock', 6], ['house', 5]],
  toy:    [['toyBlocks', 18], ['teddy', 9], ['spinTop', 8], ['balloon', 10], ['duckPond', 5], ['tree', 18], ['house', 8], ['flowers', 8]],
  dino:   [['fern', 26], ['cycad', 16], ['palm', 10], ['dinoEgg', 8], ['rock', 14], ['pond', 5], ['bush', 8]],
  harbour: [['hkTower', 24], ['hkFlats', 16], ['neonSign', 13], ['market', 13], ['containers', 9], ['crane', 7], ['banyan', 14], ['crates', 9]],
  spooky: [['crookedTree', 28], ['jackLantern', 20], ['mushrooms', 13], ['cauldron', 6], ['candles', 9], ['spookLamp', 9], ['webFence', 8], ['candyCorn', 7]],
  fair:   [['tree', 18], ['bigTop', 12], ['popcorn', 8], ['floss', 8], ['balloon', 12], ['flowers', 14], ['lamp', 12], ['drum', 9], ['bush', 9]],
  candy:  [['lollipop', 22], ['candyCane', 16], ['cupcake', 12], ['gumdrop', 22], ['pond', 5], ['house', 6]],
};

// Worlds with one big landmark in a back corner of the rim (2 x 2 cells, where no station can stand).
const LANDMARK = { harbour: 'ferrisWheel', spooky: 'hauntedHouse' };
// Things with a face look towards the camera (+z), give or take.
const FACING = new Set(['hkFlats', 'neonSign', 'market', 'jackLantern', 'webFence', 'crates', 'crane']);
// Too tall to stand among the tracks: inside the grid something low takes their place.
const LOW_INSTEAD = { hkTower: 'banyan', hkFlats: 'market', crane: 'containers', neonSign: 'crates' };

function pickWeighted(rng, list) {
  const total = list.reduce((s, [, w]) => s + w, 0);
  let r = rng() * total;
  for (const [k, w] of list) { if ((r -= w) <= 0) return k; }
  return list[0][0];
}

/**
 * Scenery for the empty cells of a board and its rim. `reserved` ("x,y") cells stay clear.
 * The order of rng() calls is part of every level's look (and of saved seeds): do not change it.
 */
export function scatterScenery({ rng, w, h, theme, tiles, reserved = new Set(), inside: dIn = 0.45, outside: dOut = 0.55 }) {
  const kinds = SCENERY[theme] || SCENERY.meadow;
  const scenery = [];
  const R = 2;
  const landmark = LANDMARK[theme];
  const corner = landmark ? (rng() < 0.5 ? -2 : w) : null; // its left column
  // Harbour City keeps one edge of the rim empty for the tram: the front, or a side when a station stands there
  const taken = (test) => [...reserved].some((k) => { const [x, y] = k.split(',').map(Number); return test(x, y); });
  const street = theme !== 'harbour' ? () => false : [(x, y) => y === h + 1, (x) => x === w + 1, (x) => x === -2].find((side) => !taken(side)) || (() => false);
  for (let y = -R; y < h + R; y++) {
    for (let x = -R; x < w + R; x++) {
      const inside = x >= 0 && y >= 0 && x < w && y < h;
      if (inside && tiles[y][x]) continue;
      if (reserved.has(x + ',' + y)) continue;
      if (street(x, y)) continue;
      if (landmark && y < 0 && (x === corner || x === corner + 1)) continue;
      if (rng() > (inside ? dIn : dOut)) continue;
      let kind = pickWeighted(rng, kinds);
      if (!inside && (kind === 'pond' || kind === 'house') && rng() < 0.5) kind = kinds[0][0];
      if (inside && (kind === 'tower' || kind === 'peak')) kind = kind === 'tower' ? 'house' : 'rock'; // tall things would hide the track
      if (inside && kind === 'balloon') kind = 'toyBlocks'; // a balloon on its string would hang over the rails
      if (inside && theme === 'fair' && kind === 'toyBlocks') kind = 'drum';
      if (inside && LOW_INSTEAD[kind]) kind = LOW_INSTEAD[kind];
      const rot = rng() * (FACING.has(kind) ? 1 : Math.PI * 2);
      scenery.push({ x, y, kind, rot: FACING.has(kind) ? rot - 0.5 : rot, scale: 0.8 + rng() * 0.4, ox: (rng() - 0.5) * 0.5, oz: (rng() - 0.5) * 0.5, r: rng() });
    }
  }
  if (landmark) scenery.push({ x: corner + 0.5, y: -1.5, kind: landmark, rot: corner < 0 ? 0.3 : -0.3, scale: 1.6, ox: 0, oz: 0, r: rng() });
  return theme === 'fair' ? fairRides(scenery, w, h, reserved) : scenery;
}

/** The Funfair's rides: the big wheel and the merry-go-round in the back corners, a cart on each front corner. */
function fairRides(scenery, w, h, reserved) {
  // the wheel wants the back corner that is further from a station (at three quarters of full size, or its top would be behind the top bar)
  const room = (x) => Math.min(99, ...[...reserved].map((k) => { const [a, b] = k.split(',').map(Number); return Math.hypot(a - x, b + 1.5); }));
  const left = room(-1.5) >= room(w + 0.5);
  const FULL = 1 / 1.15; // the board draws scenery at 1.15 times its scale; the rides are modelled at full size
  const ride = (kind, x, y, scale) => ({ x, y, kind, rot: 0, scale, ox: 0, oz: 0, r: 0.5 });
  const corner = (s) => (s.x < 0 || s.x >= w) && (s.y < 0 || s.y >= h);
  return [
    ...scenery.filter((s) => !corner(s)),
    ride('bigWheel', left ? -1.5 : w + 0.5, -1.5, FULL * 0.76), ride('carousel', left ? w + 0.5 : -1.5, -1.5, FULL),
    ride('popcorn', left ? -1.2 : w + 0.2, h + 0.1, 1.35), ride('floss', left ? w + 0.2 : -1.2, h + 0.1, 1.25),
  ];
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
  // With crossings, the walk may also go straight over an earlier straight piece.
  const visited = new Uint8Array(w * h);
  const firstVisit = new Int32Array(w * h).fill(-1); // path index of each cell's first visit
  const crossed = new Set();                        // path indices of pieces that were crossed
  const wantCross = p.cross || 0;
  const path = [];
  let budget = 6000;
  let exitHeading = -1;
  // Can the walk, heading `d`, cross the cell (x, y)? Only straight pieces at right angles, once.
  const crossable = (x, y, d) => {
    if (!wantCross || crossed.size >= wantCross) return false;
    const j = firstVisit[y * w + x];
    if (j < 2 || crossed.has(j) || j + 1 >= path.length) return false;
    const c = path[j], n = path[j + 1];
    return n.hin === c.hin && c.hin % 2 !== d % 2;
  };
  const free = (x, y, fx, fy) => {
    if (!inGrid(x, y) || visited[y * w + x]) return false;
    for (let d = 0; d < 4; d++) {
      const nx = x + DX[d], ny = y + DY[d];
      if (nx === fx && ny === fy) continue;
      if (inGrid(nx, ny) && visited[ny * w + nx] && !crossable(nx, ny, d)) return false;
    }
    return true;
  };
  const dfs = (x, y, hin, len) => {
    if (--budget < 0) return false;
    visited[y * w + x] = 1;
    firstVisit[y * w + x] = path.length;
    path.push({ x, y, hin });
    const order = ['S', 'L', 'R']
      .map((c) => [c, rng() * (c === 'S' ? 1.25 : 1)])
      .sort((a, b) => b[1] - a[1])
      .map((a) => a[0]);
    for (const c of order) {
      const ho = turn(hin, c);
      const nx = x + DX[ho], ny = y + DY[ho];
      if (!inGrid(nx, ny)) {
        if (len >= p.minLen && ho !== side && crossed.size >= Math.min(p.minCross || 1, wantCross)) { exitHeading = ho; return true; }
        continue;
      }
      if (len + 1 > p.maxLen) continue;
      if (visited[ny * w + nx]) {
        // go straight over an earlier piece and carry on on the far side
        if (!crossable(nx, ny, ho)) continue;
        const bx = nx + DX[ho], by = ny + DY[ho];
        if (len + 2 > p.maxLen || !free(bx, by, nx, ny)) continue;
        const j = firstVisit[ny * w + nx];
        crossed.add(j);
        path.push({ x: nx, y: ny, hin: ho, cross: true });
        if (dfs(bx, by, ho, len + 2)) return true;
        path.pop();
        crossed.delete(j);
        continue;
      }
      if (free(nx, ny, x, y) && dfs(nx, ny, ho, len + 1)) return true;
    }
    visited[y * w + x] = 0;
    firstVisit[y * w + x] = -1;
    path.pop();
    return false;
  };
  if (!dfs(sx, sy, h0, 1)) return null;
  for (const j of crossed) path[j].cross = true;
  for (let i = 0; i < path.length; i++) {
    const c = path[i], n = path[i + 1];
    c.hout = n ? DX.findIndex((dx, d) => c.x + dx === n.x && c.y + DY[d] === n.y) : exitHeading;
    c.rel = relTurn(c.hin, c.hout);
  }

  // Pick the missing pieces.
  const L = path.length;
  const cand = [];
  for (let i = 1; i < L; i++) if (!path[i].cross) cand.push(i);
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
      if (!path[i].cross && !path[i + 1].cross) gapIdx.push(i, i + 1);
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
    tiles[c.y][c.x] = c.cross ? { type: 'cross' } : g >= 0 ? { type: 'gap', idx: g } : { type: 'track', a: opp(c.hin), b: c.hout };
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

  // Tunnels: hide stretches of the real line inside hills, and some dead-end sidings too.
  // Each hill is kept apart from the others and from the missing pieces, so its openings
  // tell the story: two openings = the line goes through, one opening = dead end.
  if (p.tunnels) {
    const hid = new Set();
    const near = (x, y, cells) => cells.some(([cx, cy]) => Math.abs(cx - x) + Math.abs(cy - y) <= 1);
    const gapCells = gapIdx.map((i) => [path[i].x, path[i].y]);
    const ok = (cells) => cells.every(([x, y]) => !hid.has(x + ',' + y)
      && !near(x, y, gapCells)
      && ![...hid].some((k) => { const [hx, hy] = k.split(',').map(Number); return Math.abs(hx - x) + Math.abs(hy - y) <= 1; }));
    let made = 0;
    for (let tries = 0; tries < 40 && made < p.tunnels; tries++) {
      const k = 2 + Math.floor(rng() * 2);
      const i = 2 + Math.floor(rng() * Math.max(1, L - 3 - k));
      const run = path.slice(i, i + k);
      if (run.length < k || i + k > L - 2) continue;
      if (run.some((c) => tiles[c.y][c.x].type !== 'track')) continue;
      const cells = run.map((c) => [c.x, c.y]);
      if (!ok(cells)) continue;
      for (const [x, y] of cells) hid.add(x + ',' + y);
      made++;
    }
    if (made < Math.min(p.minTunnels || 1, p.tunnels)) return null;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const t = tiles[y][x];
      if ((t?.type === 'rock' || t?.type === 'buffer') && rng() < (p.tunnelLures || 0) && ok([[x, y]])) hid.add(x + ',' + y);
    }
    for (const key of hid) { const [x, y] = key.split(',').map(Number); tiles[y][x].hidden = true; }
  }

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
  if ((p.cross || p.tunnels) && countSolutions(level) !== 1) return null;

  // Scenery inside the grid.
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
  const scenery = scatterScenery({ rng, w, h, theme: level.theme, tiles, reserved });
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
    } else if (t && t.type === 'cross') {
      steps.push({ x, y, a: entry, b: hd });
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

/** How many sets of pieces get the train home (stops counting at 2). */
export function countSolutions(level) {
  const n = level.gapCount, opts = ['S', 'L', 'R'];
  let wins = 0;
  for (let k = 0; k < 3 ** n && wins < 2; k++) {
    const ch = [];
    for (let i = 0, v = k; i < n; i++, v = Math.floor(v / 3)) ch.push(opts[v % 3]);
    if (simulate(level, ch).result === 'win') wins++;
  }
  return wins;
}
