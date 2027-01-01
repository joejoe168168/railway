// Progression: par times and stars, coins, daily check-in, the garage (paints, patterns, add-ons),
// train repairs, gadgets, daily missions and the sticker book. Pure logic on the saved data object; the UI lives in main.js.
import { TOTAL_LEVELS, WORLDS, LEVELS_PER_WORLD, mulberry32 } from './level.js';
import { isEmojiAvatar } from './avatar.js';
import { travelSteps, STEPS_PER_SEC } from './travel.js';

export const PAINTS = [
  { id: 'red', color: '#e8453c', price: 0 },
  { id: 'blue', color: '#2f7fe0', price: 0 },
  { id: 'green', color: '#2fb36b', price: 0 },
  { id: 'yellow', color: '#f2a516', price: 0 },
  { id: 'orange', color: '#ff7a1a', price: 40 },
  { id: 'pink', color: '#ff6fa8', price: 40 },
  { id: 'purple', color: '#8e5ad8', price: 40 },
  { id: 'teal', color: '#19b3b1', price: 40 },
  { id: 'white', color: '#f2f2f2', price: 70 },
  { id: 'black', color: '#2d2d3a', price: 70 },
];

// Some patterns are bought with coins, others are earned.
export const PATTERN_SHOP = [
  { id: 'plain', name: 'Plain', price: 0 },
  { id: 'stripes', name: 'Stripes', price: 60 },
  { id: 'dots', name: 'Dots', price: 60 },
  { id: 'checker', name: 'Checks', price: 80 },
  { id: 'hearts', name: 'Hearts', price: 100 },
  { id: 'stars', name: 'Stars', price: 120 },
  { id: 'flames', name: 'Flames', price: 150 },
  { id: 'rainbow', name: 'Rainbow', earn: '7-day check-in streak', check: (s) => (s.daily.best || 0) >= 7 },
  { id: 'galaxy', name: 'Galaxy', earn: 'Collect 60 stars', check: (s) => totalStars(s) >= 60 },
  { id: 'candy', name: 'Candy', earn: 'Collect 150 stars', check: (s) => totalStars(s) >= 150 },
  // 90 = the first nine worlds, so adding worlds never takes Gold away from anyone
  { id: 'gold', name: 'Gold', earn: 'Finish 90 levels', check: (s) => Object.keys(s.stars).length >= 90 },
];

// Engine shapes: the steam engine everyone starts with, a tram bought with coins, a bullet train earned.
export const ENGINES = [
  { id: 'steam', icon: '🚂', name: 'Steam', price: 0 },
  { id: 'tram', icon: '🚋', name: 'Tram', price: 150 },
  { id: 'bullet', icon: '🚄', name: 'Bullet', earn: 'Collect 100 stars', check: (s) => totalStars(s) >= 100 },
  { id: 'toy', icon: '🧸', name: 'Toy Train', earn: 'Finish 5 Toy Town levels', check: (s) => toyTownDone(s) >= 5 },
  { id: 'dino', icon: '🦕', name: 'Dino Train', earn: 'Finish 5 Dino Valley levels', check: (s) => levelsDone(s, 131) >= 5 },
  { id: 'rocket', icon: '🚀', name: 'Rocket', earn: 'Finish 5 Star Station levels', check: (s) => levelsDone(s, 101) >= 5 },
  { id: 'dragon', icon: '🐉', name: 'Dragon', earn: 'Finish 5 Funfair levels', check: (s) => levelsDone(s, 161) >= 5 },
];
const levelsDone = (s, first) => { let n = 0; for (let l = first; l < first + 10; l++) if (s.stars[l]) n++; return n; }; // levels finished in the world starting at `first`
const toyTownDone = (s) => levelsDone(s, 121);
// Avatars for online rooms. The id goes over the wire (rooms.js accepts short ids, the same check as
// avatar.js); every client maps it back here. Animals are free; the engine avatars reuse the Garage engines
// and the picker offers them once unlocked on this device. They are cosmetic: the Garage is local, so the
// server shows whatever avatar a player picks and an engine badge is not proof of an unlock.
export const AVATARS = [
  { id: 'fox', icon: '🦊', name: 'Fox' },
  { id: 'panda', icon: '🐼', name: 'Panda' },
  { id: 'cat', icon: '🐱', name: 'Cat' },
  { id: 'dog', icon: '🐶', name: 'Puppy' },
  { id: 'bunny', icon: '🐰', name: 'Bunny' },
  { id: 'frog', icon: '🐸', name: 'Frog' },
  { id: 'owl', icon: '🦉', name: 'Owl' },
  { id: 'penguin', icon: '🐧', name: 'Penguin' },
  { id: 'tiger', icon: '🐯', name: 'Tiger' },
  { id: 'koala', icon: '🐨', name: 'Koala' },
  { id: 'unicorn', icon: '🦄', name: 'Unicorn' },
  { id: 'octopus', icon: '🐙', name: 'Octopus' },
];
// the Garage engines come first (the steam engine is everyone's default); the others unlock with the engine
AVATARS.unshift(...ENGINES.map((e) => ({ id: 'engine-' + e.id, icon: e.icon, name: e.name, engine: e.id, how: e.earn || 'Buy it in the Garage' })));
export const DEFAULT_AVATAR = 'engine-steam';
const avatarById = (id) => AVATARS.find((a) => a.id === id);
/**
 * The picture for an avatar value: a known id, or a short visible emoji from another client (avatar.js, the
 * server's own check); null → draw the colour dot (unknown ids from a newer client, invisible or junk values).
 */
export function avatarIcon(v) {
  if (typeof v !== 'string' || !v) return null;
  const a = avatarById(v);
  if (a) return a.icon;
  return isEmojiAvatar(v) ? v : null;
}
export const avatarName = (v) => avatarById(v)?.name || 'Avatar';
export const hasAvatar = (s, id) => { const a = avatarById(id); return !!a && (!a.engine || hasEngine(s, a.engine)); };
/** Your avatar id: the saved one if you still have it, else the default steam engine. */
export const avatarOf = (s) => (hasAvatar(s, s.avatar) ? s.avatar : DEFAULT_AVATAR);

export const hasEngine = (s, id) =>(s.owned.engines || []).includes(id) || !!ENGINES.find((e) => e.id === id)?.check?.(s) || id === 'steam';

// Add-ons only work in single-player games, so races stay fair.
export const ADDONS = [
  { id: 'turbo', icon: '⚡', name: 'Turbo engine', desc: 'The train runs faster, so you beat the clock more easily.', levels: [100, 200, 350], speeds: [1, 1.3, 1.6, 2.0] },
  { id: 'frame', icon: '🛡️', name: 'Strong frame', desc: 'Your train can take 8 crashes before it needs a repair (instead of 5).', levels: [150] },
  { id: 'shield', icon: '🧲', name: 'Bumper', desc: 'Your next crash costs no star and does no damage. Used up when you crash.', price: 40, consumable: true },
  { id: 'lamp', icon: '🔦', name: 'Hint lamp', desc: '3 hints that cost no star.', price: 30, consumable: true, amount: 3 },
];

// Gadgets: used during a single-player level from the gadget belt. Bought 3 at a time,
// and daily missions give them away. `when` says on which levels the belt shows them.
export const GADGETS = [
  { id: 'periscope', icon: '🔭', name: 'Periscope', desc: 'Super mode: see the map again for 2 seconds.', price: 25, when: 'super' },
  { id: 'xray', icon: '🕶️', name: 'X-ray specs', desc: 'See inside every hill for 3 seconds.', price: 30, when: 'tunnels' },
  { id: 'detector', icon: '📡', name: 'Trap detector', desc: 'Every dead-end siding flashes red for 2 seconds.', price: 30, when: 'traps' },
  { id: 'freeze', icon: '🧊', name: 'Time freeze', desc: 'Stops the star clock for 10 seconds.', price: 40, when: 'always' },
  { id: 'rewind', icon: '⏪', name: 'Rewind', desc: 'After a crash, take out only the wrong piece and keep the right ones.', price: 35, when: 'crash' },
];
export const GADGET_PACK = 3;

// Daily missions: 3 a day from this list. `ev` is the event that counts, `test` filters it.
// A win event: { stars, hints, crashes, gaps, time, tunnels, cross, traps, superSec, daily, frozen, quick, night, trip }.
export const MISSIONS = [
  { id: 'win3', text: 'Finish 3 levels', goal: 3, ev: 'win' },
  { id: 'stars2', text: 'Get ★★★ on 2 levels', goal: 2, ev: 'win', test: (e) => e.stars === 3 },
  { id: 'clean3', text: 'Finish 3 levels without crashing', goal: 3, ev: 'win', test: (e) => e.crashes === 0 },
  { id: 'nohint', text: 'Finish a level with 4+ pieces and no hint', goal: 1, ev: 'win', test: (e) => e.gaps >= 4 && e.hints === 0 },
  { id: 'fast', text: 'Finish a level in under 25 seconds', goal: 1, ev: 'win', test: (e) => e.time < 25 },
  { id: 'tunnel2', text: 'Finish 2 levels with tunnels ⛰️', goal: 2, ev: 'win', test: (e) => e.tunnels },
  { id: 'cross2', text: 'Finish 2 levels with crossings 🚦', goal: 2, ev: 'win', test: (e) => e.cross },
  { id: 'stone2', text: 'Finish 2 levels with stone traps 🪨', goal: 2, ev: 'win', test: (e) => e.traps },
  { id: 'super1', text: 'Finish a level in Super mode 🌙', goal: 1, ev: 'win', test: (e) => e.superSec > 0 },
  { id: 'daily1', text: 'Play the Daily Challenge 📅', goal: 1, ev: 'win', test: (e) => e.daily },
  { id: 'gadget2', text: 'Use 2 gadgets', goal: 2, ev: 'gadget' },
  { id: 'voice10', text: 'Place 10 pieces by voice 🎤', goal: 10, ev: 'voice' },
  { id: 'rush5', text: 'Solve 5 puzzles in one Rush ⏱️', goal: 1, ev: 'rush', test: (e) => e.solved >= 5 },
  { id: 'toot3', text: "Toot your train's horn 3 times 📯", goal: 3, ev: 'toot' },
  { id: 'night1', text: 'Finish a puzzle under the stars ✨', goal: 1, ev: 'win', test: (e) => e.night },
  { id: 'trip1', text: "Finish a Today's Trip stop 🧭", goal: 1, ev: 'win', test: (e) => e.trip },
  { id: 'quick3', text: 'Finish 3 Quick Play puzzles 🎲', goal: 3, ev: 'win', test: (e) => !!e.quick },
  { id: 'big1', text: 'Finish a level with 5 or more pieces 🧩', goal: 1, ev: 'win', test: (e) => e.gaps >= 5 },
  { id: 'sunset1', text: 'Finish a puzzle at sunset 🌅', goal: 1, ev: 'win', test: (e) => e.sunset },
  { id: 'flutter', text: 'Tap a butterfly in Green Valley 🦋', goal: 1, ev: 'poke', test: (e) => e.kind === 'butterfly' },
  { id: 'win5', text: 'Finish 5 levels', goal: 5, ev: 'win' },
  { id: 'nohint2', text: 'Finish 2 levels without a hint 💡', goal: 2, ev: 'win', test: (e) => e.hints === 0 },
  { id: 'animals3', text: 'Tap 3 animals: butterflies, ducks, penguins, goats, turtles or dinosaurs 🐾', goal: 3, ev: 'poke', test: (e) => ['butterfly', 'duck', 'penguin', 'goat', 'turtle', 'dino'].includes(e.kind) },
  { id: 'toys3', text: 'Play with 3 toys in Toy Town 🧸', goal: 3, ev: 'poke', test: (e) => ['teddy', 'spinTop', 'balloon', 'toyBlocks', 'plane', 'jack', 'xylo'].includes(e.kind) },
  { id: 'sky1', text: 'Tap something flying: a toy plane, the helicopter, a flying saucer or the Moon 🚁', goal: 1, ev: 'poke', test: (e) => ['plane', 'heli', 'ufo', 'moon'].includes(e.kind) },
  { id: 'moon1', text: 'Wake up the Moon on a night puzzle 🌙', goal: 1, ev: 'poke', test: (e) => e.kind === 'moon' },
  { id: 'clean5', text: 'Finish 5 levels without crashing', goal: 5, ev: 'win', test: (e) => e.crashes === 0 },
  { id: 'rush8', text: 'Solve 8 puzzles in one Rush ⏱️', goal: 1, ev: 'rush', test: (e) => e.solved >= 8 },
  { id: 'mini1', text: 'Play a mini-game 🎮', goal: 1, ev: 'arcade' },
  { id: 'mini3', text: 'Play 3 mini-games 🎮', goal: 3, ev: 'arcade' },
  { id: 'endless300', text: 'Score 300 points in Endless Express 🛤️', goal: 1, ev: 'arcade', test: (e) => e.id === 'endless' && e.score >= 300 },
  { id: 'tap5', text: 'Tap 5 things that move on the boards 👆', goal: 5, ev: 'poke' },
];
export const MISSION_COINS = 20;
export const MISSION_BONUS = 50; // for finishing all three

export const CHECKIN_REWARDS = [10, 15, 20, 25, 30, 40, 80];
export const REPAIR_PRICE = 25;

export const totalStars = (s) => Object.values(s.stars).reduce((a, b) => a + b, 0);
export const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// ---- reading a saved game ----
// A save can be old, damaged, edited by hand or come from an import code, so every field is checked here:
// a value of the wrong type falls back to its default instead of crashing the page at boot (or later, in a
// screen that trusts it). Unknown levels, mini-games and settings are kept, so a save touched by a newer
// version survives.
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** A mini-game's own data may come from somebody else's progress code: no text in it may carry markup. */
const plainText = (v, deep = 0) => (typeof v === 'string' ? v.replace(/[<>"]/g, '') : !v || typeof v !== 'object' ? v : deep > 6 ? null
  : Array.isArray(v) ? v.map((x) => plainText(x, deep + 1)) : Object.fromEntries(Object.entries(v).map(([k, x]) => [plainText(k), plainText(x, deep + 1)])));
const obj = (v) => (isObj(v) ? v : {});
const num = (v, def = 0, min = 0, max = 1e9) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : def);
const int = (v, def = 0, min = 0, max = 1e9) => Math.floor(num(v, def, min, max));
const strs = (v, base = []) => [...new Set([...base, ...(Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [])])];
const oneOf = (v, list, def) => (list.includes(v) ? v : def);
/** The entries of `v` whose key matches `re`, with `fix(value)` applied; entries where that gives null are left out. */
function entries(v, re, fix) {
  const out = {};
  for (const [k, x] of Object.entries(obj(v))) { const y = re.test(k) ? fix(x) : null; if (y !== null) out[k] = y; }
  return out;
}
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const LEVEL_KEY = /^[1-9]\d{0,3}$/;
const seconds = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

export const DEFAULT_SETTINGS = {
  lang: 'en-US', engine: 'auto', gfx: 'auto', micOn: false, autoGo: true, preview: false, superSec: 0, sound: true, buzz: true, unlock: false,
  musicVol: 0.35, sfxVol: 0.8, // sliders, 0..1
  ride: true, // the camera rides along with the train
  motion: false, // "Less motion" (the device's own reduced-motion setting counts too, see main.js)
  bigText: false,
  uiLang: 'en',
};
const SETTING_CHOICES = { engine: ['auto', 'browser', 'offline'], gfx: ['auto', 'high', 'medium', 'low'], superSec: [0, 3, 5], uiLang: ['en', 'zh'] };
export function cleanSettings(raw) {
  // The old ✖ helper ("cross") was on by default; its replacement ("preview") starts off so wrong tracks crash.
  const { cross, ...given } = obj(raw);
  const out = { ...DEFAULT_SETTINGS };
  for (const [k, v] of Object.entries(given)) {
    if (!Object.hasOwn(DEFAULT_SETTINGS, k)) { if (['string', 'number', 'boolean'].includes(typeof v)) out[k] = v; continue; }
    const def = DEFAULT_SETTINGS[k];
    if (SETTING_CHOICES[k]) out[k] = oneOf(v, SETTING_CHOICES[k], def);
    else if (typeof def === 'number') out[k] = num(v, def, 0, 1);
    else if (typeof v === typeof def) out[k] = v;
  }
  return out;
}

/** The saved game in `text` (what localStorage or an import holds), checked and filled in. Never throws. */
export function readSave(text) {
  let d = {};
  try { d = obj(JSON.parse(text || '{}')); } catch { /* damaged: start afresh */ }
  return upgradeSave({ stars: d.stars, name: typeof d.name === 'string' ? d.name.slice(0, 16) : '', settings: cleanSettings(d.settings) }, d);
}

/** Fill in missing fields on an old save, and replace damaged ones. */
export function upgradeSave(s, d) {
  d = obj(d);
  s.stars = entries(s.stars, LEVEL_KEY, (v) => (num(v) >= 1 ? int(v, 0, 1, 3) : null));
  s.coins = int(d.coins);
  const owned = obj(d.owned);
  s.owned = { paints: strs(owned.paints, ['red', 'blue', 'green', 'yellow']), patterns: strs(owned.patterns, ['plain']), engines: strs(owned.engines, ['steam']) };
  const skin = obj(d.skin);
  s.skin = { paint: oneOf(skin.paint, PAINTS.map((p) => p.id), 'red'), pattern: oneOf(skin.pattern, PATTERN_SHOP.map((p) => p.id), 'plain'), engine: oneOf(skin.engine, ENGINES.map((e) => e.id), 'steam') };
  const addons = obj(d.addons);
  s.addons = Object.fromEntries(ADDONS.map((a) => [a.id, int(addons[a.id], 0, 0, a.levels ? a.levels.length : 9999)]));
  // one of each gadget to start with, so players find out what they do
  const gadgets = obj(d.gadgets);
  s.gadgets = Object.fromEntries(GADGETS.map((g) => [g.id, int(gadgets[g.id], 1, 0, 9999)]));
  s.missions = validMissions(d.missions) || { date: '', list: [], bonus: false };
  s.stickers = entries(d.stickers, /^[a-z0-9-]{1,24}$/, (v) => (typeof v === 'string' ? v.slice(0, 10) : null)); // sticker id -> date earned
  const tally = obj(d.tally); // running counts for stickers and the My journey page
  s.tally = { crash: int(tally.crash), voice: int(tally.voice), gadgets: strs(tally.gadgets), horns: strs(tally.horns), arcade: strs(tally.arcade), nights: int(tally.nights),
    wins: int(tally.wins, Object.keys(s.stars).length), worlds: entries(tally.worlds, /^[a-z]{1,16}$/, (v) => int(v)) };
  s.rushBest = int(d.rushBest);
  // mini-games: id -> { best, plays, ... } (arcade.js); the rest of each object belongs to its game
  s.arcade = entries(d.arcade, /^[a-z]{1,16}$/, (v) => (isObj(v) ? { ...plainText(v), best: int(v.best), plays: int(v.plays) } : null));
  s.condition = int(d.condition, maxCondition(s), 0, maxCondition(s));
  const daily = obj(d.daily);
  s.daily = { last: DATE.test(daily.last) ? daily.last : '', streak: int(daily.streak), best: int(daily.best), done: entries(daily.done, DATE, seconds) };
  s.daily.total = Math.max(int(daily.total), Object.keys(s.daily.done).length);
  pruneDailies(s);
  s.best = entries(d.best, LEVEL_KEY, seconds); // level number -> best time in seconds
  s.avatar = typeof d.avatar === 'string' && avatarById(d.avatar) ? d.avatar : DEFAULT_AVATAR; // online avatar id
  // Leaderboard id: the server only accepts /^[a-z0-9]{8,32}$/, so replace a missing or bad one.
  s.player = typeof d.player === 'string' && /^[a-z0-9]{8,32}$/.test(d.player) ? d.player : newPlayerId();
  // Adaptive skill and Today's Trip are saved too; malformed values are dropped (skillOf / todaysTrip
  // then start afresh). A trip from another day is kept here and replaced by todaysTrip when it is asked for.
  const skill = validSkill(d.skill);
  if (skill !== null) s.skill = skill;
  const trip = validTrip(d.trip);
  if (trip) s.trip = trip;
  return s;
}
/** A saved mission list in the shape todaysMissions makes, or null (then today's list starts afresh). */
function validMissions(m) {
  if (!isObj(m) || !DATE.test(m.date) || !Array.isArray(m.list) || m.list.length !== 3) return null;
  const list = [];
  for (const x of m.list) {
    const def = MISSIONS.find((k) => k.id === x?.id);
    if (!def) return null;
    list.push({ id: def.id, n: int(x.n, 0, 0, def.goal), done: x.done === true });
  }
  return { date: m.date, list, bonus: m.bonus === true, ...(m.swapped === true ? { swapped: true } : {}) };
}

// The Daily times are kept for the last DAILY_KEEP played days (they used to pile up for ever); `total` keeps the count.
export const DAILY_KEEP = 60;
function pruneDailies(s) {
  const days = Object.keys(s.daily.done).sort();
  for (const day of days.slice(0, Math.max(0, days.length - DAILY_KEEP))) delete s.daily.done[day];
}
/** A finished Daily: records the time if it is the best, returns the coins and the old best (undefined the first time). */
export function dailyWin(s, date, time) {
  const best = s.daily.done[date];
  if (!best) s.daily.total = (s.daily.total || 0) + 1;
  if (!best || time < best) s.daily.done[date] = time;
  pruneDailies(s);
  return { best, coins: best ? 5 : 30 };
}
/** Coins for an Adventure win: more for each new star. Playing it again without a new star pays a little, so repeating level 1 is not a coin mine. */
export const levelCoins = (stars, before) => (stars > before ? stars * 5 + (stars - before) * 10 : 5);

// ---- moving a save to another device: the whole save as one line of text ----
const CODE_HEAD = 'RAILQUEST1.';
const MAX_CODE = 2_000_000;
/** FNV-1a, enough to notice a code that was cut short or mistyped. */
function checksum(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(36);
}
export function exportSave(s) {
  const bytes = new TextEncoder().encode(JSON.stringify(s));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  const body = btoa(bin);
  return `${CODE_HEAD}${checksum(body)}.${body}`;
}
/** Read an exported code. Returns { save } or { error: 'empty' | 'format' | 'damaged' }. Never throws. */
export function importSave(text) {
  if (typeof text !== 'string' || !text.trim()) return { error: 'empty' };
  const code = text.length > MAX_CODE ? '' : text.replace(/\s+/g, ''); // mail programs like to break long lines
  if (!code.startsWith(CODE_HEAD)) return { error: 'format' };
  const dot = code.indexOf('.', CODE_HEAD.length);
  const body = code.slice(dot + 1);
  if (dot < 0 || checksum(body) !== code.slice(CODE_HEAD.length, dot)) return { error: 'damaged' };
  try {
    const json = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(body), (c) => c.charCodeAt(0)));
    if (!isObj(JSON.parse(json))) return { error: 'damaged' };
    return { save: readSave(json) };
  } catch { return { error: 'damaged' }; }
}

/** Numbers for the My journey page, all from the save. */
export function journeyStats(s) {
  const levels = Object.keys(s.stars).length;
  const perWorld = WORLDS.map((w, i) => {
    let done = 0, stars = 0;
    for (let k = 1; k <= LEVELS_PER_WORLD; k++) { const st = s.stars[i * LEVELS_PER_WORLD + k] || 0; stars += st; if (st) done++; }
    return { ...w, i, done, stars, wins: s.tally.worlds?.[w.theme] || 0 };
  });
  // favourite: where the most trains were driven home; on an old save without that count, the most stars
  const fav = perWorld.reduce((a, b) => (b.wins > a.wins || (b.wins === a.wins && b.stars > a.stars) ? b : a));
  return {
    levels, stars: totalStars(s), perfect: Object.values(s.stars).filter((v) => v === 3).length,
    worlds: perWorld.filter((w) => w.done === LEVELS_PER_WORLD).length, perWorld, favourite: fav.wins || fav.stars ? fav : null,
    trains: s.tally.wins || 0, crashes: s.tally.crash || 0, streak: s.daily.streak || 0, bestStreak: s.daily.best || 0, dailies: s.daily.total || 0,
    fastest: Object.values(s.best).length ? Math.min(...Object.values(s.best)) : null, rush: s.rushBest || 0, stickers: STICKERS.filter((k) => s.stickers[k.id]).length,
  };
}

// Settings → "Reset Adventure stars". It clears the Adventure stars and nothing else, and the confirmation
// says exactly that (tests/reset-stars.test.mjs checks the words against what resetAdventureStars does).
export const RESET_STARS_LABEL = 'Reset Adventure stars';
export const RESET_STARS_CONFIRM = 'Reset Adventure stars?\n\n'
  + 'This clears the stars on every Adventure level, so each world starts again from its first level '
  + '(unless "Unlock all levels" is on). Engines and patterns you earned '
  + '(not bought) by finishing levels or collecting stars lock again until you earn them again.\n\n'
  + "Kept: coins, best times, Garage items you bought, stickers, missions, Daily Challenge results, Today's Trip and your settings.";
export const RESET_STARS_DONE = 'Adventure stars reset';
export function resetAdventureStars(s) {
  s.stars = {};
}

function newPlayerId() {
  let id = '';
  while (id.length < 16) id += Math.random().toString(36).slice(2);
  return id.slice(0, 16);
}

export const maxCondition = (s) => (s.addons?.frame ? 8 : 5);
export const turboSpeed = (s) => ADDONS[0].speeds[s.addons.turbo || 0];
export function skinOf(s) {
  const paint = PAINTS.find((p) => p.id === s.skin.paint) || PAINTS[0];
  return { color: paint.color, pattern: hasPattern(s, s.skin.pattern) ? s.skin.pattern : 'plain', engine: hasEngine(s, s.skin.engine) ? s.skin.engine : 'steam' };
}
export const hasPattern = (s, id) => s.owned.patterns.includes(id) || !!PATTERN_SHOP.find((p) => p.id === id)?.check?.(s);

/**
 * Par times for a level: finish within par3 for 3 stars, within par2 for 2 stars.
 * Thinking time per missing piece plus the time the train needs to drive the route.
 */
export function parTimes(level) {
  const drive = (level.path.length + 3) * 0.65 + 1.5;
  const par3 = Math.ceil(4 + level.gapCount * 4.5 + drive);
  return { par3, par2: Math.ceil(par3 * 1.6) };
}

/** Stars for a finished run: crashes and hints cost a star each, and the clock caps the result. */
export function starsFor({ crashes, hints, time }, par) {
  const byMistakes = Math.max(1, 3 - crashes - hints);
  const byTime = time <= par.par3 ? 3 : time <= par.par2 ? 2 : 1;
  return { stars: Math.min(byMistakes, byTime), byMistakes, byTime };
}

/**
 * The time sent to the shared rankings. Add-ons are for single player only: the Turbo engine and Time freeze help
 * with your own stars and best times, but the Daily and level boards compare players, so there the drive counts at
 * the normal engine's speed and the frozen seconds count too. (Without add-ons this is simply the time.)
 * dist: length of the drive (world units), speed: turboSpeed, frozen: seconds the clock stood still.
 */
export function rankedTime(time, { dist = 0, speed = 1, frozen = 0 } = {}) {
  const saved = speed > 1 ? (travelSteps(dist, 1) - travelSteps(dist, speed)) / STEPS_PER_SEC : 0;
  return Math.round((time + saved + Math.max(0, frozen)) * 10) / 10;
}

/** Daily check-in: returns null if already claimed today, else { day, reward } and updates the save. */
export function checkIn(s, now = new Date()) {
  const t = today(now);
  if (!checkInDue(s, now)) return null;
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  const streak = s.daily.last === today(y) ? s.daily.streak + 1 : 1;
  const reward = CHECKIN_REWARDS[Math.min(streak, 7) - 1];
  s.daily.last = t;
  s.daily.streak = streak;
  s.daily.best = Math.max(s.daily.best || 0, streak);
  s.coins += reward;
  return { day: streak, reward };
}
/**
 * Not due today, nor when the last one was "tomorrow": after a flight west (or a small clock change) the date steps
 * back a day, and claiming again then broke the streak. Further ahead it was a wrong clock, so today counts.
 */
export function checkInDue(s, now = new Date()) {
  const next = new Date(now);
  next.setDate(next.getDate() + 1);
  return s.daily.last !== today(now) && s.daily.last !== today(next);
}

/** The daily challenge: the same puzzle for everyone on a given day, harder towards the weekend. */
export function dailyChallenge(now = new Date()) {
  const t = today(now);
  const seed = Number(t.replace(/-/g, '')) * 7 + 3;
  const difficulty = ['master', 'easy', 'moderate', 'junction', 'hard', 'tunnel', 'tricky'][now.getDay()];
  return { date: t, seed, difficulty };
}

/** Today's three missions: the same for everyone on a day. Starts a fresh list on a new day. */
export function todaysMissions(s, now = new Date()) {
  const t = today(now);
  if (s.missions.date !== t) {
    const rnd = mulberry32(Number(t.replace(/-/g, '')) * 13 + 5);
    const pool = MISSIONS.map((m) => m.id);
    const pick = [];
    while (pick.length < 3) pick.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0]);
    s.missions = { date: t, list: pick.map((id) => ({ id, n: 0, done: false })), bonus: false };
  }
  return s.missions.list.map((m) => ({ ...MISSIONS.find((x) => x.id === m.id), ...m }));
}

/** Swap one unfinished mission for another, once a day (say, the voice mission on a computer without a mic). */
export function swapMission(s, i) {
  todaysMissions(s);
  const m = s.missions.list[i];
  if (!m || m.done || s.missions.swapped) return false;
  const used = s.missions.list.map((x) => x.id);
  const pool = MISSIONS.filter((x) => !used.includes(x.id));
  s.missions.list[i] = { id: pool[Math.floor(Math.random() * pool.length)].id, n: 0, done: false };
  s.missions.swapped = true;
  return true;
}

/**
 * Count an event towards today's missions. Rewards are paid straight away.
 * Returns what was finished: [{ text, coins, gadget }] plus { bonus } when all three are done.
 */
export function missionEvent(s, ev, data = {}, rnd = Math.random) {
  todaysMissions(s);
  const out = [];
  for (const m of s.missions.list) {
    const def = MISSIONS.find((x) => x.id === m.id);
    if (!def || m.done || def.ev !== ev || (def.test && !def.test(data))) continue;
    m.n = Math.min(def.goal, m.n + (data.count || 1));
    if (m.n >= def.goal) {
      m.done = true;
      const gadget = GADGETS[Math.floor(rnd() * GADGETS.length)];
      s.coins += MISSION_COINS;
      s.gadgets[gadget.id] = (s.gadgets[gadget.id] || 0) + 1;
      out.push({ text: def.text, coins: MISSION_COINS, gadget });
    }
  }
  if (!s.missions.bonus && s.missions.list.every((m) => m.done)) {
    s.missions.bonus = true;
    s.coins += MISSION_BONUS;
    out.bonus = MISSION_BONUS;
  }
  return out;
}

// Sticker book. A sticker either waits for an event (`ev`, default 'win', with an optional `test`
// on the event data) or is a `check` on the save that is looked at after every event.
// Events: 'win' { stars, hints, crashes, gaps, time, tunnels, cross, traps, superSec, daily, frozen, quick },
// 'crash' { reason, tunnel, shield }, 'gadget' { id }, 'voice', 'race', 'rush' { solved }, 'check'.
// Secret stickers show as ❓ until you find them. `vars` fill the {holes} of `how` when it is shown (main.js howTo).
export const STICKER_COINS = 10;
const worldDone = (s, w) => Array.from({ length: LEVELS_PER_WORLD }, (_, i) => w * LEVELS_PER_WORLD + i + 1).every((n) => s.stars[n]);
export const STICKER_GROUPS = [
  ['🚂 Driving', [
    { id: 'first', icon: '🚂', name: 'First trip', how: 'Finish any level' },
    { id: 'perfect', icon: '⭐', name: 'Perfect run', how: 'Get ★★★ on a level', test: (e) => e.stars === 3 },
    { id: 'speedy', icon: '⚡', name: 'Speedy', how: 'Finish a level in under 15 seconds', test: (e) => e.time < 15 },
    { id: 'brain', icon: '🧠', name: 'Brain power', how: 'Finish a level with 5+ pieces, no crash and no hint', test: (e) => e.gaps >= 5 && !e.crashes && !e.hints },
    { id: 'six', icon: '🧩', name: 'Big puzzle', how: 'Finish a level with 6 missing pieces', test: (e) => e.gaps >= 6 },
    { id: 'night', icon: '🌙', name: 'Night driver', how: 'Finish a level in Super mode', test: (e) => e.superSec > 0 },
    { id: 'stargazer', icon: '✨', name: 'Stargazer', how: 'Finish a puzzle at night', test: (e) => e.night },
    { id: 'tripper', icon: '🧭', name: 'Day tripper', how: "Finish all three stops of a Today's Trip", check: (s) => !!s.trip?.bonus },
    { id: 'owl', icon: '🦉', name: 'Owl eyes', how: 'Finish a level with 4+ pieces in 3-second Super mode', test: (e) => e.superSec === 3 && e.gaps >= 4 },
    { id: 'tunnel', icon: '⛰️', name: 'Through the hill', how: 'Finish a level with tunnels', test: (e) => e.tunnels },
    { id: 'cross', icon: '🚦', name: 'Crossing guard', how: 'Finish a level with crossings', test: (e) => e.cross },
    { id: 'stones', icon: '🪨', name: 'Stone dodger', how: 'Finish a level with stone traps without crashing', test: (e) => e.traps && !e.crashes },
    { id: 'daily', icon: '📅', name: 'Daily driver', how: 'Finish a Daily Challenge', test: (e) => e.daily },
    { id: 'daily7', icon: '🗓️', name: 'Week of dailies', how: 'Finish 7 Daily Challenges', check: (s) => Object.keys(s.daily.done).length >= 7 },
    { id: 'sweet', icon: '🍬', name: 'Sweet tooth', how: 'Finish an Ultimate puzzle in Quick Play', test: (e) => e.quick === 'ultimate' },
    { id: 'comeback', icon: '💪', name: 'Never give up', how: 'Finish a level after crashing 3 times', test: (e) => e.crashes >= 3, secret: true },
    { id: 'cool', icon: '🧊', name: 'Cool as ice', how: 'Arrive while the Time freeze is on', test: (e) => e.frozen, secret: true },
    { id: 'toot', icon: '📯', name: 'Toot toot!', how: 'Tap your train to sound its horn', ev: 'toot', secret: true },
    { id: 'flutter', icon: '🦋', name: 'Butterfly friend', how: 'Tap a butterfly and watch it fly off', ev: 'poke', test: (e) => e.kind === 'butterfly' },
    { id: 'penguin', icon: '🐧', name: 'Penguin pal', how: 'Tap a penguin in Snowy Peaks', ev: 'poke', test: (e) => e.kind === 'penguin' },
    { id: 'quack', icon: '🦆', name: 'Quack!', how: 'Tap a duck on a pond', ev: 'poke', test: (e) => e.kind === 'duck' },
    { id: 'golden', icon: '🌅', name: 'Golden hour', how: 'Finish a puzzle at sunset', test: (e) => e.sunset },
    { id: 'hug', icon: '🧸', name: 'Big hug', how: 'Tap a teddy bear in Toy Town', ev: 'poke', test: (e) => e.kind === 'teddy', secret: true },
    { id: 'timber', icon: '🧱', name: 'Timber!', how: 'Knock over a block tower in Toy Town', ev: 'poke', test: (e) => e.kind === 'toyBlocks' },
    { id: 'xylo', icon: '🎶', name: 'Ding dong!', how: 'Tap the xylophone in Toy Town', ev: 'poke', test: (e) => e.kind === 'xylo' },
    { id: 'twinkle', icon: '🎼', name: 'Twinkle, twinkle', how: 'Keep tapping the xylophone until the whole tune has played', ev: 'poke', test: (e) => e.kind === 'twinkle', secret: true },
    { id: 'jack', icon: '🎁', name: 'Surprise!', how: 'Tap a jack-in-the-box in Toy Town', ev: 'poke', test: (e) => e.kind === 'jack' },
    { id: 'dump', icon: '🚚', name: 'Dump truck', how: 'Tap the dump truck in Stone Quarry and it tips its rocks', ev: 'poke', test: (e) => e.kind === 'truck' },
    { id: 'erupt', icon: '🔥', name: 'Lava show', how: 'Tap the volcano at Lava Ridge and watch it erupt', ev: 'poke', test: (e) => e.kind === 'volcano' },
    { id: 'nightowl', icon: '🌙', name: 'Night owl', how: 'Finish 5 puzzles at night', check: (s) => (s.tally.nights || 0) >= 5 },
    { id: 'sleepy', icon: '😴', name: 'Sleepyhead', how: 'Tap an animal asleep on a night puzzle (shh!)', ev: 'poke', test: (e) => e.kind === 'sleeper' },
    { id: 'hatch', icon: '🐣', name: 'Hatchling', how: 'Tap a nest of eggs in Dino Valley', ev: 'poke', test: (e) => e.kind === 'hatch' },
    { id: 'roar', icon: '🦖', name: 'Roar!', how: 'Tap the long-neck dinosaur in Dino Valley', ev: 'poke', test: (e) => e.kind === 'dino' },
    { id: 'ferry', icon: '⛴️', name: 'All aboard!', how: 'Tap the star ferry in Harbour City to hear it toot', ev: 'poke', test: (e) => e.kind === 'ferry' },
    { id: 'boo', icon: '👻', name: 'Boo!', how: 'Tap a friendly ghost in Spooky Hollow', ev: 'poke', test: (e) => e.kind === 'ghost' },
    { id: 'popcorn', icon: '🍿', name: 'Pop pop pop!', how: 'Tap a box of popcorn at the Funfair', ev: 'poke', test: (e) => e.kind === 'popcorn' },
    { id: 'bigwheel', icon: '🎡', name: 'Round we go!', how: 'Tap the big wheel at the Funfair and watch it whirl', ev: 'poke', test: (e) => e.kind === 'wheel' },
    { id: 'horses', icon: '🎠', name: 'Giddy up!', how: 'Tap the merry-go-round at the Funfair', ev: 'poke', test: (e) => e.kind === 'carousel' },
    { id: 'skylantern', icon: '🏮', name: 'Sky lantern', how: 'Tap a red lantern in Blossom Garden and watch a lantern float away', ev: 'poke', test: (e) => e.kind === 'lantern' },
    { id: 'tumble', icon: '🌵', name: 'Tumble!', how: 'Tap a tumbleweed in Sunny Canyon', ev: 'poke', test: (e) => e.kind === 'tumbleweed' },
    { id: 'turtle', icon: '🐢', name: 'Turtle twirl', how: 'Tap the sea turtle in Coral Reef', ev: 'poke', test: (e) => e.kind === 'turtle' },
    { id: 'goat', icon: '🐐', name: 'Mountain goat', how: 'Tap the goat in Misty Mountains and watch it leap', ev: 'poke', test: (e) => e.kind === 'goat' },
    { id: 'ufo', icon: '🛸', name: 'Beam me up!', how: 'Tap the flying saucer over Star Station', ev: 'poke', test: (e) => e.kind === 'ufo' },
    { id: 'ginger', icon: '🍪', name: "Can't catch me!", how: 'Tap the gingerbread man in Candy Land', ev: 'poke', test: (e) => e.kind === 'gingerbread' },
    { id: 'heli', icon: '🚁', name: 'Whirlybird', how: 'Tap the helicopter over Junction City', ev: 'poke', test: (e) => e.kind === 'heli' },
    { id: 'band', icon: '🎺', name: 'Band practice', how: 'Toot the horn of all four engines', check: (s) => ['steam', 'tram', 'bullet', 'toy'].every((id) => s.tally.horns.includes(id)) },
    { id: 'loop', icon: '✈️', name: 'Loop the loop', how: 'Tap a toy plane in the Toy Town sky', ev: 'poke', test: (e) => e.kind === 'plane' },
    { id: 'moon', icon: '🌝', name: 'Hello, Moon', how: 'Tap the sleepy Moon on a night puzzle', ev: 'poke', test: (e) => e.kind === 'moon' },
  ]],
  ['💥 Oops', [
    { id: 'oops', icon: '💥', name: 'Oops!', how: 'Crash for the first time', ev: 'crash' },
    { id: 'bonk', icon: '🤕', name: 'Bonk!', how: 'Hit a stone on the rails', ev: 'crash', test: (e) => e.reason === 'rock' },
    { id: 'bumper', icon: '🧲', name: 'Saved by the bumper', how: 'Let a Bumper take a crash for you', ev: 'crash', test: (e) => e.shield },
    { id: 'bumpy', icon: '🩹', name: 'Bumpy ride', how: 'Crash 25 times in all', check: (s) => s.tally.crash >= 25 },
    { id: 'dark', icon: '🙈', name: 'Dead-end tunnel', how: 'Crash inside a hill', ev: 'crash', test: (e) => e.tunnel, secret: true },
    { id: 'circles', icon: '🔄', name: 'Round and round', how: 'Drive the train in a circle', ev: 'crash', test: (e) => e.reason === 'loop', secret: true },
  ]],
  ['🗺️ Worlds', WORLDS.map((w, i) => ({ id: 'w' + (i + 1), icon: w.icon, name: w.name, how: 'Finish all {n} levels of {world}', vars: { n: LEVELS_PER_WORLD, world: w.name }, check: (s) => worldDone(s, i) }))],
  ['🌟 Collecting', [
    { id: 'stars100', icon: '🌟', name: 'Star collector', how: 'Collect 100 stars', check: (s) => totalStars(s) >= 100 },
    { id: 'stars-all', icon: '👑', name: 'All the stars', how: 'Collect all {n} stars', vars: { n: TOTAL_LEVELS * 3 }, check: (s) => totalStars(s) >= TOTAL_LEVELS * 3 },
    { id: 'streak3', icon: '🔥', name: 'On fire', how: 'Check in 3 days in a row', check: (s) => (s.daily.best || 0) >= 3 },
    { id: 'streak7', icon: '🌈', name: 'Super streak', how: 'Check in 7 days in a row', check: (s) => (s.daily.best || 0) >= 7 },
    { id: 'piggy', icon: '🐷', name: 'Piggy bank', how: 'Have 500 coins at once', check: (s) => s.coins >= 500 },
    { id: 'painter', icon: '🎨', name: 'Painter', how: 'Buy a new paint or pattern', check: (s) => s.owned.paints.length > 4 || s.owned.patterns.length > 1 },
    { id: 'turbo', icon: '🏎️', name: 'Top speed', how: 'Fit the Turbo engine at full power', check: (s) => (s.addons.turbo || 0) >= 3 },
    { id: 'tram', icon: '🚋', name: 'Ding ding!', how: 'Buy the Tram in the Garage', check: (s) => (s.owned.engines || []).includes('tram') },
    // the first three engines (it meant these before the Toy Train came, and still does)
    { id: 'engines', icon: '🚉', name: 'Engine shed', how: 'Have the Steam, Tram and Bullet engines', check: (s) => ['steam', 'tram', 'bullet'].every((id) => hasEngine(s, id)) },
    { id: 'dinotrain', icon: '🦕', name: 'Dino express', how: 'Earn the Dino Train (finish 5 Dino Valley levels)', check: (s) => hasEngine(s, 'dino') },
    { id: 'toytrain', icon: '🪀', name: 'Wind it up!', how: 'Earn the wooden Toy Train (finish 5 Toy Town levels)', check: (s) => hasEngine(s, 'toy') },
    { id: 'rockettrain', icon: '🚀', name: 'Lift off!', how: 'Earn the Rocket (finish 5 Star Station levels)', check: (s) => hasEngine(s, 'rocket') },
    { id: 'dragontrain', icon: '🐲', name: 'Dragon driver', how: 'Earn the Dragon (finish 5 Funfair levels)', check: (s) => hasEngine(s, 'dragon') },
  ]],
  ['🧰 Gadgets & voice', [
    { id: 'gadget', icon: '🧰', name: 'Gadgeteer', how: 'Use a gadget', ev: 'gadget' },
    { id: 'toolbox', icon: '🛠️', name: 'Full toolbox', how: 'Use every kind of gadget', check: (s) => GADGETS.every((g) => s.tally.gadgets.includes(g.id)) },
    { id: 'voice', icon: '🎤', name: 'Talking train', how: 'Place 50 pieces by voice', check: (s) => s.tally.voice >= 50 },
    { id: 'missions', icon: '🎯', name: 'Mission complete', how: 'Finish all 3 daily missions in one day', check: (s) => s.missions.bonus },
  ]],
  ['🏁 Races & Rush', [
    { id: 'race', icon: '🏆', name: 'Race winner', how: 'Win a round in a race with friends', ev: 'race' },
    { id: 'rush5', icon: '⏱️', name: 'Rush hour', how: 'Solve 5 puzzles in one Rush', ev: 'rush', test: (e) => e.solved >= 5 },
    { id: 'rush10', icon: '🚄', name: 'Express', how: 'Solve 10 puzzles in one Rush', ev: 'rush', test: (e) => e.solved >= 10 },
    { id: 'rush15', icon: '🚀', name: 'Rocket train', how: 'Solve 15 puzzles in one Rush', ev: 'rush', test: (e) => e.solved >= 15 },
  ]],
  // mini-games: the 'arcade' event is { id, score, win, stars, time }
  ['🎮 Mini-games', [
    { id: 'mini', icon: '🎮', name: 'Game on!', how: 'Play any mini-game', ev: 'arcade' },
    { id: 'miniall', icon: '🕹️', name: 'All-rounder', how: 'Play all five mini-games', check: (s) => ['signal', 'snake', 'twist', 'endless', 'builder'].every((g) => (s.tally.arcade || []).includes(g)) },
    { id: 'signal15', icon: '🚥', name: 'Signal master', how: 'Send 15 trains home in one Signal Box game', ev: 'arcade', test: (e) => e.id === 'signal' && e.score >= 15 },
    { id: 'signal40', icon: '🎛️', name: 'Station controller', how: 'Send 40 trains home in one Signal Box game', ev: 'arcade', test: (e) => e.id === 'signal' && e.score >= 40 },
    { id: 'snake10', icon: '🐍', name: 'Longer and longer', how: 'Pull 10 wagons in Long Train', ev: 'arcade', test: (e) => e.id === 'snake' && e.score >= 10 },
    { id: 'snake25', icon: '🐉', name: 'Dragon train', how: 'Pull 25 wagons in Long Train', ev: 'arcade', test: (e) => e.id === 'snake' && e.score >= 25 },
    { id: 'twist3', icon: '🔄', name: 'Twist and shout', how: 'Solve a Track Twist puzzle with ★★★', ev: 'arcade', test: (e) => e.id === 'twist' && e.stars === 3 },
    { id: 'endless1000', icon: '🛤️', name: 'Rolling along', how: 'Score 1000 points in Endless Express', ev: 'arcade', test: (e) => e.id === 'endless' && e.score >= 1000 },
    { id: 'endless4000', icon: '♾️', name: 'Never-ending journey', how: 'Score 4000 points in Endless Express', ev: 'arcade', test: (e) => e.id === 'endless' && e.score >= 4000 },
    { id: 'built', icon: '🛠️', name: 'Track architect', how: 'Build your own track and drive it to the goal', ev: 'arcade', test: (e) => e.id === 'builder' && e.win && !!e.own },
  ]],
];
export const STICKERS = STICKER_GROUPS.flatMap(([, list]) => list);

/** Count an event and hand out any stickers it earns (+coins each). Returns the new stickers. */
export function stickerEvent(s, ev, d = {}) {
  if (ev === 'crash') s.tally.crash++;
  if (ev === 'voice') s.tally.voice++;
  if (ev === 'gadget' && d.id && !s.tally.gadgets.includes(d.id)) s.tally.gadgets.push(d.id);
  if (ev === 'toot' && d.engine && !s.tally.horns.includes(d.engine)) s.tally.horns.push(d.engine);
  if (ev === 'arcade' && d.id && !(s.tally.arcade ||= []).includes(d.id)) s.tally.arcade.push(d.id);
  if (ev === 'win' && d.night) s.tally.nights = (s.tally.nights || 0) + 1;
  if (ev === 'win') {
    s.tally.wins = (s.tally.wins || 0) + 1;
    if (d.theme) { s.tally.worlds ||= {}; s.tally.worlds[d.theme] = (s.tally.worlds[d.theme] || 0) + 1; }
  }
  const out = [];
  for (const k of STICKERS) {
    if (s.stickers[k.id]) continue;
    const ok = k.check ? k.check(s) : (k.ev || 'win') === ev && (!k.test || k.test(d));
    if (!ok) continue;
    s.stickers[k.id] = today();
    s.coins += STICKER_COINS;
    out.push(k);
  }
  return out;
}

// ---------------------------------------------------------------- adaptive difficulty & Today's Trip
/** Puzzle kinds from gentle to hard. A player's skill (0-10) is a position on this ladder. */
export const SKILL_LADDER = ['easy', 'moderate', 'hard', 'reef', 'junction', 'expert', 'tricky', 'tunnel', 'space', 'garden', 'master', 'toy', 'dino', 'harbour', 'spooky', 'fair', 'ultimate'];
export const TRIP_THEMES = ['meadow', 'autumn', 'snow', 'desert', 'quarry', 'volcano', 'city', 'mountain', 'candy', 'reef', 'space', 'garden', 'toy', 'dino', 'harbour', 'spooky', 'fair'];
export const TRIP_BONUS = 40;

/** Starting skill for a save that has none yet: from how far they got in Adventure. */
export function skillOf(s) {
  if (typeof s.skill === 'number') return s.skill;
  const done = Object.keys(s.stars || {}).length;
  return Math.min(6, done / 12);
}

/**
 * Move the skill after a single-player puzzle. A clean, quick win moves it up; crashes and hints
 * move it down a little, so the Trip settles where the child wins most of the time.
 */
export function skillUpdate(s, { won = true, crashes = 0, hints = 0, stars = 0 } = {}) {
  let k = skillOf(s);
  if (won) k += stars === 3 ? 0.45 : stars === 2 ? 0.2 : 0.05;
  k -= crashes * 0.2 + hints * 0.1;
  s.skill = Math.round(Math.max(0, Math.min(SKILL_LADDER.length - 1, k)) * 100) / 100;
  return s.skill;
}

const ladder = (k) => SKILL_LADDER[Math.max(0, Math.min(SKILL_LADDER.length - 1, Math.floor(k)))];

/**
 * Today's Trip: three fresh puzzles a day, picked for this player's skill: a warm-up, one at their
 * level and a slightly harder one. Each stop is in a different world and time of day. The trip is
 * fixed when first opened that day, so it does not shift while playing.
 */
export function todaysTrip(s, now = new Date()) {
  const t = today(now);
  if (s.trip?.date === t) return s.trip;
  const day = Number(t.replace(/-/g, ''));
  const rnd = mulberry32(day * 31 + 11);
  const k = skillOf(s);
  const themes = TRIP_THEMES.slice();
  for (let i = themes.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [themes[i], themes[j]] = [themes[j], themes[i]]; }
  const tods = ['day', 'sunset', 'night'];
  const stops = [k - 1, k, k + 0.7].map((x, i) => ({ difficulty: ladder(x), seed: day * 10 + i + 1 + Math.floor(rnd() * 1e6) * 100, theme: themes[i], tod: tods[i] }));
  s.trip = { date: t, stops, done: [false, false, false], bonus: false };
  return s.trip;
}

const TRIP_TODS = ['day', 'sunset', 'night'];
/** A saved skill: a finite number, kept on the ladder; anything else → null. */
function validSkill(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  return Math.max(0, Math.min(SKILL_LADDER.length - 1, v));
}
/** A saved trip in the shape todaysTrip makes (a copy), or null when any part of it is malformed. */
function validTrip(t) {
  if (!t || typeof t !== 'object' || typeof t.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(t.date)) return null;
  const { stops, done, bonus } = t;
  if (!Array.isArray(stops) || stops.length !== 3 || !Array.isArray(done) || done.length !== 3) return null;
  if (!done.every((x) => typeof x === 'boolean') || typeof bonus !== 'boolean') return null;
  const okStop = (p) => p && typeof p === 'object' && SKILL_LADDER.includes(p.difficulty) && Number.isSafeInteger(p.seed)
    && TRIP_THEMES.includes(p.theme) && TRIP_TODS.includes(p.tod);
  if (!stops.every(okStop)) return null;
  return {
    date: t.date,
    stops: stops.map(({ difficulty, seed, theme, tod }) => ({ difficulty, seed, theme, tod })),
    done: done.slice(),
    bonus,
  };
}

/**
 * A won Trip stop. `started` is the trip the run began on (todaysTrip when the stop was started), so a
 * run that crosses midnight credits that trip, never the new day's one. While it is still the saved trip
 * the credit is saved; if the save has already moved on to a newer trip, that newer trip is left alone.
 * Returns { trip, coins, finished }: 15 coins for a new stop (3 for a replay), plus TRIP_BONUS once.
 */
export function tripWin(s, started, i) {
  const trip = s.trip && s.trip.date === started.date ? s.trip : started;
  let coins = trip.done[i] ? 3 : 15, finished = false;
  trip.done[i] = true;
  if (!trip.bonus && trip.done.every(Boolean)) { trip.bonus = true; coins += TRIP_BONUS; finished = true; }
  return { trip, coins, finished };
}
