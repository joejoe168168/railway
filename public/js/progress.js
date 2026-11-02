// Progression: par times and stars, coins, daily check-in, the garage (paints, patterns, add-ons)
// and train repairs. Pure logic on the saved data object; the UI lives in main.js.
import { TOTAL_LEVELS, mulberry32 } from './level.js';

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
  { id: 'gold', name: 'Gold', earn: `Finish all ${TOTAL_LEVELS} levels`, check: (s) => Object.keys(s.stars).length >= TOTAL_LEVELS },
];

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
  { id: 'freeze', icon: '⏸️', name: 'Time freeze', desc: 'Stops the star clock for 10 seconds.', price: 40, when: 'always' },
  { id: 'rewind', icon: '⏪', name: 'Rewind', desc: 'After a crash, take out only the wrong piece and keep the right ones.', price: 35, when: 'crash' },
];
export const GADGET_PACK = 3;

// Daily missions: 3 a day from this list. `ev` is the event that counts, `test` filters it.
// A win event: { stars, hints, crashes, gaps, time, tunnels, cross, traps, superSec, daily }.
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
];
export const MISSION_COINS = 20;
export const MISSION_BONUS = 50; // for finishing all three

export const CHECKIN_REWARDS = [10, 15, 20, 25, 30, 40, 80];
export const REPAIR_PRICE = 25;

export const totalStars = (s) => Object.values(s.stars).reduce((a, b) => a + b, 0);
export const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Fill in missing fields on an old save. */
export function upgradeSave(s, d) {
  s.coins = d.coins ?? 0;
  s.owned = { paints: ['red', 'blue', 'green', 'yellow'], patterns: ['plain'], ...(d.owned || {}) };
  s.skin = { paint: 'red', pattern: 'plain', ...(d.skin || {}) };
  s.addons = { turbo: 0, frame: 0, shield: 0, lamp: 0, ...(d.addons || {}) };
  // one of each gadget to start with, so players find out what they do
  s.gadgets = d.gadgets || Object.fromEntries(GADGETS.map((g) => [g.id, 1]));
  s.missions = d.missions || { date: '', list: [], bonus: false };
  s.condition = d.condition ?? maxCondition(s);
  s.daily = { last: '', streak: 0, best: 0, done: {}, ...(d.daily || {}) };
  s.best = d.best || {}; // level number -> best time in seconds
  s.player = d.player || Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 8);
  return s;
}

export const maxCondition = (s) => (s.addons?.frame ? 8 : 5);
export const turboSpeed = (s) => ADDONS[0].speeds[s.addons.turbo || 0];
export function skinOf(s) {
  const paint = PAINTS.find((p) => p.id === s.skin.paint) || PAINTS[0];
  return { color: paint.color, pattern: s.skin.pattern };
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

/** Daily check-in: returns null if already claimed today, else { day, reward } and updates the save. */
export function checkIn(s, now = new Date()) {
  const t = today(now);
  if (s.daily.last === t) return null;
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
export const checkInDue = (s, now = new Date()) => s.daily.last !== today(now);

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
