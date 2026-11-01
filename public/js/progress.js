// Progression: par times and stars, coins, daily check-in, the garage (paints, patterns, add-ons)
// and train repairs. Pure logic on the saved data object; the UI lives in main.js.
import { TOTAL_LEVELS } from './level.js';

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
