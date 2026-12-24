// Settings reset button (review P3.4): it only ever cleared the Adventure stars while its label and
// confirmation promised "all stars and progress". The label and confirmation now say what it does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  upgradeSave, todaysTrip, tripWin, skillUpdate, hasEngine, hasPattern, checkIn,
  RESET_STARS_LABEL, RESET_STARS_CONFIRM, RESET_STARS_DONE, resetAdventureStars,
} from '../public/js/progress.js';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const main = readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');

test('the button, confirmation and toast name the Adventure stars, and do not promise a full reset', () => {
  const btn = html.match(/<button[^>]*id="set-reset"[^>]*>([^<]*)<\/button>/);
  assert.ok(btn, 'the reset button is in index.html');
  assert.equal(btn[1], RESET_STARS_LABEL);
  assert.equal(RESET_STARS_LABEL, 'Reset Adventure stars');
  assert.ok(RESET_STARS_CONFIRM.startsWith(RESET_STARS_LABEL + '?'));
  assert.match(RESET_STARS_DONE, /Adventure stars/);
  for (const text of [html, main, RESET_STARS_CONFIRM, RESET_STARS_DONE]) {
    assert.doesNotMatch(text, /Reset progress|Progress reset|all stars and progress/i);
  }
  // what is kept is spelled out
  for (const kept of ['coins', 'best times', 'Garage items you bought', 'stickers', 'missions', 'Daily Challenge results', "Today's Trip", 'settings']) {
    assert.ok(RESET_STARS_CONFIRM.includes(kept), `confirmation says ${kept} is kept`);
  }
});

test('main.js asks with that confirmation and runs resetAdventureStars, nothing else', () => {
  const at = main.indexOf("$('#set-reset').addEventListener('click'");
  assert.ok(at > 0);
  const handler = main.slice(at, main.indexOf('\n});', at) + 4);
  assert.match(handler, /if \(!confirm\(t\(RESET_STARS_CONFIRM\)\)\) return;/);
  assert.match(handler, /resetAdventureStars\(save\);/);
  assert.match(handler, /toast\(RESET_STARS_DONE/);
  assert.doesNotMatch(handler, /save\.\w+\s*=/, 'no other save field is touched in the handler');
});

test('resetAdventureStars clears the stars and keeps exactly what the confirmation says it keeps', () => {
  const s = upgradeSave({ stars: {}, name: 'Jo', settings: { sound: false, unlock: false } }, {
    coins: 321,
    owned: { paints: ['red', 'blue', 'green', 'yellow', 'pink'], patterns: ['plain', 'dots'], engines: ['steam', 'tram'] },
    skin: { paint: 'pink', pattern: 'dots', engine: 'bullet' },
    stickers: { first: '2026-11-01', perfect: '2026-11-02' },
    best: { 1: 9.5, 2: 12 },
    daily: { last: '', streak: 0, best: 4, done: { '2026-11-17': 33.2 } },
    rushBest: 7,
    avatar: 'owl',
  });
  for (let n = 1; n <= 40; n++) s.stars[n] = 3; // 120 stars: the Bullet train and the Galaxy pattern are earned
  checkIn(s, new Date(2026, 10, 18));
  skillUpdate(s, { won: true, stars: 3 });
  const trip = todaysTrip(s, new Date(2026, 10, 18, 10));
  tripWin(s, trip, 0);
  assert.ok(hasEngine(s, 'bullet') && hasPattern(s, 'galaxy'), 'earned with stars before the reset');

  const before = JSON.parse(JSON.stringify(s));
  resetAdventureStars(s);
  const after = JSON.parse(JSON.stringify(s));
  assert.deepEqual(after.stars, {}, 'Adventure stars cleared');
  delete before.stars; delete after.stars;
  assert.deepEqual(after, before, 'every other part of the save is unchanged');

  // as the confirmation warns: rewards earned by stars lock again; bought ones stay
  assert.equal(hasEngine(s, 'bullet'), false);
  assert.equal(hasPattern(s, 'galaxy'), false);
  assert.equal(hasEngine(s, 'tram'), true);
  assert.equal(hasPattern(s, 'dots'), true);
});
