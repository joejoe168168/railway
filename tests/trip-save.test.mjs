// Adaptive skill and Today's Trip survive a reload; a run that crosses midnight credits the trip it
// started on (review P2.12). Pure progress.js logic plus a source check of the main.js wiring.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { upgradeSave, todaysTrip, tripWin, skillUpdate, skillOf, SKILL_LADDER, TRIP_BONUS } from '../public/js/progress.js';

const base = () => ({ stars: {}, name: '', settings: {} });
/** What main.js does on load: JSON from localStorage → upgradeSave on a fresh object. */
const reload = (s) => upgradeSave(base(), JSON.parse(JSON.stringify(s)));
const DAY = new Date(2026, 10, 18, 10);
const LATE = new Date(2026, 10, 18, 23, 59);
const NEXT = new Date(2026, 10, 19, 0, 1);

test('serialize → reload keeps the adaptive skill and today\'s trip (done stops and bonus)', () => {
  const s = upgradeSave(base(), {});
  for (let i = 0; i < 6; i++) skillUpdate(s, { won: true, stars: 3 });
  const skill = s.skill;
  assert.ok(skill > 2, 'skill moved up');
  const trip = todaysTrip(s, DAY);
  const stops = JSON.parse(JSON.stringify(trip.stops));
  assert.equal(tripWin(s, trip, 0).coins, 15);

  // reload after one stop: same stops (not regenerated from the new skill), stop 1 still done
  let r = reload(s);
  assert.equal(r.skill, skill);
  assert.equal(skillOf(r), skill);
  let t = todaysTrip(r, DAY);
  assert.deepEqual(t.stops, stops, 'the trip is not regenerated on reload');
  assert.deepEqual(t.done, [true, false, false]);
  assert.equal(t.bonus, false);

  // finish it, reload: the bonus is spent and is not paid again
  assert.equal(tripWin(r, t, 1).coins, 15);
  const fin = tripWin(r, t, 2);
  assert.deepEqual([fin.coins, fin.finished], [15 + TRIP_BONUS, true]);
  r = reload(r);
  t = todaysTrip(r, DAY);
  assert.deepEqual([t.done, t.bonus], [[true, true, true], true]);
  const again = tripWin(r, t, 2);
  assert.deepEqual([again.coins, again.finished], [3, false], 'a replay after reload does not re-enable the bonus');
});

test('a saved trip from an earlier day is replaced by a fresh one', () => {
  const s = upgradeSave(base(), {});
  const old = todaysTrip(s, new Date(2026, 10, 17, 9));
  tripWin(s, old, 0); tripWin(s, old, 1); tripWin(s, old, 2);
  const r = reload(s);
  const t = todaysTrip(r, DAY);
  assert.equal(t.date, '2026-11-18');
  assert.deepEqual([t.done, t.bonus], [[false, false, false], false]);
});

test('malformed saved skill and trip are ignored', () => {
  for (const skill of ['3', NaN, null, Infinity, {}, [2]]) {
    const r = upgradeSave(base(), { skill });
    assert.equal(r.skill, undefined, `skill ${String(skill)} dropped`);
    assert.equal(typeof skillOf(r), 'number');
  }
  assert.equal(upgradeSave(base(), { skill: 99 }).skill, SKILL_LADDER.length - 1, 'out of range is clamped');
  assert.equal(upgradeSave(base(), { skill: -4 }).skill, 0);

  const good = todaysTrip(upgradeSave(base(), {}), DAY);
  const bad = [
    null, 'trip', 42, [],
    { ...good, date: 'today' },
    { ...good, date: 20261118 },
    { ...good, stops: good.stops.slice(0, 2) },
    { ...good, stops: [...good.stops.slice(0, 2), { ...good.stops[2], difficulty: 'impossible' }] },
    { ...good, stops: [...good.stops.slice(0, 2), { ...good.stops[2], seed: 1.5 }] },
    { ...good, stops: [...good.stops.slice(0, 2), { ...good.stops[2], theme: '<img>' }] },
    { ...good, stops: [...good.stops.slice(0, 2), { ...good.stops[2], tod: 'noon' }] },
    { ...good, stops: [...good.stops.slice(0, 2), null] },
    { ...good, done: [true, true] },
    { ...good, done: [1, 0, 0] },
    { ...good, bonus: 'yes' },
  ];
  for (const trip of bad) {
    const r = upgradeSave(base(), { trip });
    assert.equal(r.trip, undefined, `dropped: ${JSON.stringify(trip)?.slice(0, 80)}`);
    const t = todaysTrip(r, DAY);
    assert.deepEqual([t.done, t.bonus], [[false, false, false], false], 'a fresh trip instead');
  }
  // extra junk fields on a good trip are not carried over
  const kept = upgradeSave(base(), { trip: { ...good, extra: 'x', stops: good.stops.map((p) => ({ ...p, junk: 1 })) } }).trip;
  assert.deepEqual(kept, JSON.parse(JSON.stringify(good)));
});

test('a run that crosses midnight credits the trip it started on, not the new day\'s trip', () => {
  // the new day's trip was generated while the run was going (the save moved on)
  const s = upgradeSave(base(), {});
  const started = todaysTrip(s, LATE);
  const fresh = todaysTrip(s, NEXT);
  assert.notEqual(fresh, started);
  const r = tripWin(s, started, 0);
  assert.equal(r.trip, started);
  assert.equal(r.coins, 15);
  assert.deepEqual(started.done, [true, false, false]);
  assert.deepEqual([s.trip.date, s.trip.done], ['2026-11-19', [false, false, false]], 'the new trip is untouched');

  // the save still holds the started trip (nothing asked for today's trip yet): credited there and saved,
  // and the next day's trip still starts empty
  const s2 = upgradeSave(base(), {});
  const st2 = todaysTrip(s2, LATE);
  tripWin(s2, st2, 0); tripWin(s2, st2, 1);
  const fin = tripWin(s2, st2, 2);
  assert.equal(fin.finished, true);
  const after = reload(s2);
  assert.deepEqual([after.trip.date, after.trip.done, after.trip.bonus], ['2026-11-18', [true, true, true], true]);
  const t = todaysTrip(after, NEXT);
  assert.deepEqual([t.date, t.done, t.bonus], ['2026-11-19', [false, false, false], false]);
});

test('main.js credits a Trip win to the trip captured when the stop started', () => {
  const main = readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
  assert.match(main, /const tripStart = trip !== null \? todaysTrip\(save\) : null;/);
  assert.match(main, /game\.tripStart = tripStart;/);
  assert.match(main, /tripWin\(save, g\.tripStart, g\.trip\)/);
  // the win screen must not look the trip up again (that would be the new day's trip after midnight)
  const from = main.indexOf('const { stars, byMistakes, byTime } = starsFor(p, g.par);');
  const to = main.indexOf('} else if (g.daily) {\n    showModal');
  assert.ok(from > 0 && to > from, 'win handler found');
  const win = main.slice(from, to);
  assert.doesNotMatch(win, /todaysTrip\(/);
});
