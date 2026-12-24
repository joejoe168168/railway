// The saved game (progress.js), the shared-ranking time, moving a save, My journey, keyboard focus order (focus.js)
// and a mini-game's result (arcade.js).   node --test tests/ux-save.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  readSave, cleanSettings, DEFAULT_SETTINGS, DAILY_KEEP, dailyWin, levelCoins, exportSave, importSave, journeyStats, rankedTime,
  checkIn, checkInDue, todaysMissions, today, STICKERS, skinOf, stickerEvent,
} from '../public/js/progress.js';
import { pickNext } from '../public/js/focus.js';
import { ArcadeRun, arcadeInfo, MAX_ARCADE_COINS } from '../public/js/arcade.js';

const save = (o = {}) => readSave(JSON.stringify(o));

test('a damaged save never throws and never leaves a broken field', () => {
  const junk = [null, '', 'oops', '{', '[]', '7', '"x"', 'null'];
  for (const text of junk) assert.equal(readSave(text).coins, 0);
  const bad = [null, 5, 'x', [], [1], { a: 1 }, true, NaN, -3, { date: 5, list: {} }];
  const fields = ['stars', 'coins', 'owned', 'skin', 'addons', 'gadgets', 'missions', 'stickers', 'tally', 'arcade', 'daily', 'best', 'condition', 'settings', 'skill', 'trip', 'name', 'avatar', 'rushBest', 'player'];
  for (const f of fields) for (const v of bad) {
    const s = save({ [f]: v });
    // what the title screen and the first win ask of a save
    assert.ok(Number.isFinite(s.coins) && Number.isFinite(s.condition) && Number.isFinite(s.daily.streak), `${f}=${JSON.stringify(v)}`);
    skinOf(s); todaysMissions(s); checkIn(s); journeyStats(s); stickerEvent(s, 'win', { theme: 'meadow' });
    assert.match(s.player, /^[a-z0-9]{8,32}$/);
  }
});

test('a good save comes through unchanged, twice', () => {
  const once = save({ stars: { 1: 3, 2: 1 }, coins: 77, best: { 1: 9.5 }, daily: { last: '2026-12-20', streak: 3, best: 5, done: { '2026-12-20': 31 } }, arcade: { signal: { best: 9, plays: 2, seen: true } }, settings: { sound: false } });
  assert.deepEqual(readSave(JSON.stringify(once)), once);
  assert.equal(once.stars[1], 3); assert.equal(once.settings.sound, false); assert.equal(once.arcade.signal.seen, true);
});

test('settings: wrong types and unknown choices fall back, sliders stay between 0 and 1', () => {
  const s = cleanSettings({ sound: 'yes', musicVol: 7, sfxVol: '1', uiLang: 'xx', gfx: 'ultra', motion: true, superSec: 4 });
  assert.equal(s.sound, true); assert.equal(s.musicVol, 1); assert.equal(s.sfxVol, DEFAULT_SETTINGS.sfxVol);
  assert.equal(s.uiLang, 'en'); assert.equal(s.gfx, 'auto'); assert.equal(s.superSec, 0); assert.equal(s.motion, true);
});

test('Daily times: only the last days are kept, the count goes on, a replay pays less', () => {
  const s = save();
  for (let i = 0; i < DAILY_KEEP + 25; i++) dailyWin(s, today(new Date(2026, 0, 1 + i)), 30);
  assert.equal(Object.keys(s.daily.done).length, DAILY_KEEP);
  assert.equal(s.daily.total, DAILY_KEEP + 25);
  const d = Object.keys(s.daily.done).sort().at(-1);
  assert.deepEqual(dailyWin(s, d, 40), { best: 30, coins: 5 });
  assert.equal(s.daily.done[d], 30);
  assert.equal(s.daily.total, DAILY_KEEP + 25);
});

test('check-in: the clock one day back (a flight west) is no new day and keeps the streak', () => {
  const s = save();
  const day = (n) => new Date(2026, 5, n, 12);
  checkIn(s, day(10)); checkIn(s, day(11));
  assert.equal(s.daily.streak, 2);
  assert.equal(checkInDue(s, day(10)), false);
  assert.equal(checkIn(s, day(10)), null);
  checkIn(s, day(12));
  assert.equal(s.daily.streak, 3);
  s.daily.last = '2030-01-01'; // a wrong clock long ago must not block check-ins for years
  assert.equal(checkInDue(s, day(13)), true);
});

test('coins: playing a finished level again without a new star pays little', () => {
  assert.equal(levelCoins(3, 0), 45); assert.equal(levelCoins(3, 2), 25);
  assert.equal(levelCoins(3, 3), 5); assert.equal(levelCoins(1, 3), 5);
});

test('shared rankings: Turbo and Time freeze give no advantage', () => {
  assert.equal(rankedTime(20.04), 20);
  assert.ok(rankedTime(20, { dist: 30, speed: 1.6 }) > 20);
  assert.equal(rankedTime(20, { dist: 30, speed: 1 }), 20);
  assert.equal(rankedTime(20, { frozen: 10 }), 30);
});

test('export and import: the whole save comes back; a cut or foreign text is refused', () => {
  const s = save({ stars: { 1: 3 }, coins: 5, name: '小明 🚂', arcade: { builder: { made: ['x'], best: 0, plays: 1 } } });
  const code = exportSave(s);
  assert.deepEqual(importSave(code).save, s);
  assert.deepEqual(importSave(code.replace(/(.{40})/g, '$1\n  ')).save, s); // a mail program broke the line
  assert.equal(importSave(code.slice(0, -5)).error, 'damaged');
  assert.equal(importSave('hello').error, 'format');
  assert.equal(importSave('  ').error, 'empty');
  assert.equal(importSave(null).error, 'empty');
});

test('My journey: counts and the favourite world', () => {
  const s = save({ stars: Object.fromEntries([...Array(10)].map((_, i) => [i + 1, 3])), tally: { wins: 14, worlds: { autumn: 9, meadow: 5 } }, daily: { best: 6 }, best: { 1: 12, 2: 8 } });
  const j = journeyStats(s);
  assert.equal(j.levels, 10); assert.equal(j.perfect, 10); assert.equal(j.worlds, 1); assert.equal(j.trains, 14); assert.equal(j.fastest, 8); assert.equal(j.bestStreak, 6);
  assert.equal(j.favourite.theme, 'autumn');
  assert.equal(journeyStats(save()).favourite, null);
  assert.ok(STICKERS.length > 0);
});

test('focus: the arrow keys go to the nearest button that way', () => {
  const r = (x, y) => ({ x, y, w: 80, h: 40 });
  const grid = [r(0, 0), r(100, 0), r(0, 60), r(100, 60)];
  assert.equal(pickNext(grid, grid[0], 'right'), 1); assert.equal(pickNext(grid, grid[0], 'down'), 2);
  assert.equal(pickNext(grid, grid[3], 'up'), 1); assert.equal(pickNext(grid, grid[3], 'left'), 2);
  assert.equal(pickNext(grid, grid[1], 'right'), -1); // nothing there: the focus stays
});

test('mini-game result: a NaN score, coins or time never reaches the save', () => {
  const s = save({ coins: 50 });
  const run = Object.assign(Object.create(ArcadeRun.prototype), {
    info: arcadeInfo('snake'), data: { best: 4, plays: 1 }, opts: {}, finished: false,
    env: { save: s, persist() {}, noteEvent() {}, rewardLines: () => '', showModal() {}, hideModal() {}, submit() {}, sfx: { win() {}, crash() {}, coin() {} }, buzz() {}, openScreen() {}, restart() {}, celebrate() {} },
  });
  run.over({ title: 'x', score: NaN, coins: undefined, time: NaN, stars: NaN });
  assert.equal(s.coins, 50); assert.equal(run.data.best, 4);
  run.finished = false;
  run.over({ title: 'x', score: 9, coins: 1e6 });
  assert.equal(s.coins, 50 + MAX_ARCADE_COINS); assert.equal(run.data.best, 9);
});

test('mini-game data in somebody else\'s progress code carries no markup', () => {
  const s = readSave(null), evil = '"><img src=x onerror=alert(1)>';
  s.arcade = { builder: { best: 0, plays: 1, tracks: [{ id: evil, code: 'abc' }] }, twist: { best: evil, plays: 2, daily: { date: '2026-12-24', best: evil }, [evil]: [evil, 5] } };
  const got = importSave(exportSave(s)).save.arcade;
  assert.doesNotMatch(JSON.stringify(got).replace(/\\?"/g, ''), /[<>]/);
  for (const v of [got.builder.tracks[0].id, got.twist.daily.best]) assert.doesNotMatch(v, /["<>]/);
  assert.equal(got.twist.best, 0);
  assert.equal(got.twist.plays, 2);
});
