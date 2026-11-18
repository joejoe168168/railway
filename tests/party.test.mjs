// Party mode (live rooms) and score API: unit tests against rooms.js / scores.js with a fake clock.
// No browser, no network. The WebSocket-level smoke test against server.js is in party-smoke.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRooms, cleanPick, verifiedLevel, COUNTDOWN_MS, MAX_PLAYERS, MAX_MESSAGE_CHARS, MAX_FRAME_BYTES, MAX_RELAYED_RUNS, PROTOCOL_VERSION, MIN_CLIENT_VERSION, MAX_GEN_TRIES, RATE, PROGRESS_RESERVE } from '../rooms.js';
import { createScores, validBoard } from '../scores.js';
import { generateLevel, campaignParams, randomParams, simulate, TOTAL_LEVELS } from '../public/js/level.js';
import { winTravelMs, winRouteLength, stepTrain, TRAVEL_STEP, TILE_LEN } from '../public/js/travel.js';
import { CLIENT_PROTOCOL, protocolMismatch, ServerClock, Net, runCountdown, NET_STEP_MS, NET_STEPS } from '../public/js/net.js';
import { RaceLink, MAX_SENDS } from '../public/js/racelink.js';
import { resultRows, champions, progressStatus } from '../public/js/standings.js';
import { expectedTravelMs, expectedRouteLength, continuousTravelMs, oldLooseMs } from './expected-travel.mjs';

const V = PROTOCOL_VERSION; // what an up-to-date client sends on create/join

/** Small seeded PRNG so room codes and random seeds are repeatable. */
function lcg(seed = 42) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
}

function harness(opts = {}) {
  let t = 5_000_000;
  const rooms = createRooms({ now: () => t, random: lcg(opts.seed), ...opts });
  const mk = () => {
    const inbox = [];
    const closed = [];
    const c = rooms.open({ send: (s) => inbox.push(JSON.parse(s)), close: (code, reason) => closed.push({ code, reason }) });
    const say = (m) => rooms.message(c, typeof m === 'string' ? m : JSON.stringify(m));
    const last = (type) => [...inbox].reverse().find((m) => m.t === type);
    const all = (type) => inbox.filter((m) => m.t === type);
    // launches like the page sends them: attempt 1, 2, 3, ... per round (or an explicit attempt)
    let att = 0, attRound = null;
    const run = (r, choices, attempt) => {
      if (attRound !== r.roundId) { attRound = r.roundId; att = 0; }
      att = attempt ?? att + 1;
      say({ t: 'run', roundId: r.roundId, attempt: att, choices });
      return att;
    };
    const arrive = (r, attempt = att) => say({ t: 'arrived', roundId: r.roundId, attempt });
    return { c, inbox, closed, say, last, all, run, arrive };
  };
  return { rooms, mk, tick: (ms) => { t += ms; }, now: () => t };
}

/** The level the server builds for a `round` message. */
const levelFor = (round) => generateLevel(round.level ? campaignParams(round.level) : randomParams(round.difficulty, round.seed));

/** Room with a host and `n - 1` guests (names A, B, C, ...). */
function party(n = 2, opts = {}) {
  const h = harness(opts);
  const ps = Array.from({ length: n }, () => h.mk());
  ps[0].say({ t: 'create', v: V, name: 'A', avatar: 'fox' });
  const code = ps[0].last('room').code;
  ps.slice(1).forEach((p, i) => p.say({ t: 'join', v: V, code, name: String.fromCharCode(66 + i), avatar: 'owl' }));
  return { ...h, ps, code };
}

/** Independently expected drive time (ms) of the level's own solution. */
const travelFor = (lvl) => expectedTravelMs(simulate(lvl, lvl.solution).steps);

/** Send a winning run, wait exactly the (independently expected) drive time and arrive. Returns the roundOver the winner got. */
function win(h, p, round) {
  const lvl = levelFor(round);
  p.run(round, lvl.solution);
  h.tick(travelFor(lvl));
  p.arrive(round);
  return p.last('roundOver');
}

// ---------------------------------------------------------------- create / join

test('create gives a 4-letter code; join by code is case/space tolerant; bad or unknown codes get an error', () => {
  const { mk, rooms } = harness();
  const a = mk(), b = mk(), c = mk(), d = mk();
  assert.equal(a.last('hello').id, a.c.id);
  assert.ok(Number.isFinite(a.last('hello').now));
  a.say({ t: 'create', v: V, name: '  Ann  ', avatar: 'fox' });
  const room = a.last('room');
  assert.match(room.code, /^[A-HJ-NP-Z]{4}$/, 'no I or O in codes');
  assert.equal(room.hostId, a.c.id);
  assert.equal(room.state, 'lobby');
  assert.equal(room.maxPlayers, MAX_PLAYERS);
  assert.deepEqual(room.pick, { type: 'random' });
  assert.equal(room.players[0].name, 'Ann');
  assert.ok(rooms._rooms.has(room.code));

  b.say({ t: 'join', v: V, code: ` ${room.code.toLowerCase()} `, name: 'Bob' });
  const snap = a.last('room');
  assert.deepEqual(snap.players.map((p) => p.name), ['Ann', 'Bob']);
  assert.notEqual(snap.players[0].color, snap.players[1].color, 'each player gets their own colour');
  assert.deepEqual(b.last('room').players, snap.players, 'everyone gets the same snapshot');

  for (const code of ['ZZZZ', 'AB', 'ABCDE', '1234', 42, null]) {
    const before = c.all('error').length;
    c.say({ t: 'join', v: V, code, name: 'Cat' });
    assert.equal(c.all('error').length, before + 1, `code ${JSON.stringify(code)}`);
  }
  assert.equal(c.last('room'), undefined, 'never joined anything');

  // joining the room you are already in just re-sends the snapshot (no duplicate player)
  b.say({ t: 'join', v: V, code: room.code });
  assert.equal(b.last('room').players.length, 2);

  // creating a new room leaves the old one (and hands it over)
  d.say({ t: 'join', v: V, code: room.code, name: 'Dan' });
  a.say({ t: 'create', v: V, name: 'Ann' });
  assert.notEqual(a.last('room').code, room.code);
  assert.equal(b.last('room').hostId, b.c.id);
  assert.deepEqual(b.last('room').players.map((p) => p.name), ['Bob', 'Dan']);
});

test('a room holds at most MAX_PLAYERS; the extra player gets "Room is full"', () => {
  const { ps, mk, code } = party(MAX_PLAYERS);
  assert.equal(ps[0].last('room').players.length, MAX_PLAYERS);
  assert.equal(new Set(ps[0].last('room').players.map((p) => p.color)).size, MAX_PLAYERS);
  const e = mk();
  e.say({ t: 'join', v: V, code, name: 'Eve' });
  assert.match(e.last('error').msg, /full/i);
  assert.equal(ps[0].last('room').players.length, MAX_PLAYERS);
});

// ---------------------------------------------------------------- settings, pick, start, startAt

test('cleanPick: random, Adventure 1..TOTAL_LEVELS, everything else null', () => {
  assert.equal(TOTAL_LEVELS, 140);
  assert.deepEqual(cleanPick({ type: 'random', level: 9 }), { type: 'random' });
  assert.deepEqual(cleanPick({ type: 'level', level: 1 }), { type: 'level', level: 1 });
  assert.deepEqual(cleanPick({ type: 'level', level: 140 }), { type: 'level', level: 140 });
  for (const bad of [null, undefined, 'random', [], {}, { type: 'level' }, { type: 'level', level: 0 }, { type: 'level', level: 141 },
    { type: 'level', level: 2.5 }, { type: 'level', level: '5' }, { type: 'world', level: 3 }]) {
    assert.equal(cleanPick(bad), null, JSON.stringify(bad));
  }
});

test('settings: host only, not while playing; invalid values keep the old ones', () => {
  const { ps } = party(2);
  const [a, b] = ps;
  b.say({ t: 'settings', difficulty: 'hard', rounds: 3, pick: { type: 'level', level: 7 } });
  assert.equal(a.last('room').difficulty, 'easy', 'guest cannot change settings');
  a.say({ t: 'settings', difficulty: 'hard', rounds: 3, superSec: 5, pick: { type: 'level', level: 7 } });
  let r = b.last('room');
  assert.deepEqual([r.difficulty, r.rounds, r.superSec, r.pick], ['hard', 3, 5, { type: 'level', level: 7 }]);
  a.say({ t: 'settings', difficulty: 'impossible', rounds: 99, superSec: 4, pick: { type: 'level', level: 500 } });
  r = b.last('room');
  assert.deepEqual([r.difficulty, r.rounds, r.superSec, r.pick], ['hard', 3, 5, { type: 'level', level: 7 }]);
  a.say({ t: 'start' });
  a.say({ t: 'settings', rounds: 10, pick: { type: 'random' } });
  r = a.last('room');
  assert.deepEqual([r.rounds, r.pick], [3, { type: 'level', level: 7 }], 'no changes mid-round');
});

test('start: host only; round carries startAt = now + COUNTDOWN_MS and the shared seed/level; refused while playing', () => {
  const { ps, now, tick } = party(3);
  const [a, b, c] = ps;
  b.say({ t: 'start' });
  assert.equal(a.last('round'), undefined, 'guest cannot start');
  a.say({ t: 'start' });
  const rounds = ps.map((p) => p.last('round'));
  for (const r of rounds) assert.deepEqual(r, rounds[0], 'everyone gets the same round');
  const r = rounds[0];
  assert.equal(r.round, 1);
  assert.equal(r.rounds, 5);
  assert.equal(r.startAt, now() + COUNTDOWN_MS);
  assert.equal(r.now, now());
  assert.equal(r.players.length, 3);
  assert.deepEqual(r.standings.map((s) => s.status), ['build', 'build', 'build']);
  assert.ok(r.standings.every((s) => s.total === levelFor(r).gapCount && s.filled === 0 && s.score === 0));
  assert.equal(c.last('room').state, 'playing');
  assert.equal(c.last('room').startAt, r.startAt);

  tick(1000);
  a.say({ t: 'start' });
  assert.equal(a.all('round').length, 1, 'start is ignored mid-round');
});

test('online countdown: the page unlocks on GO at the server startAt (behaviour, fake clocks), not before', () => {
  // the server's countdown is the client's (one constant, imported by rooms.js)
  assert.equal(COUNTDOWN_MS, NET_STEPS * NET_STEP_MS);
  // a fake device: monotonic clock + timer queue; the server clock runs `skew` ms ahead of it
  function device({ skew = 0, rtt = 40 } = {}) {
    let mono = 1000;
    const timers = [];
    const clock = new ServerClock(() => mono);
    const serverAt = (m) => m + 9_000_000 + skew;
    const sample = (err = 0) => { const sent = mono; mono += rtt; clock.add(serverAt(sent + rtt / 2) + err, sent); };
    const run = (startAt, opts = {}) => {
      const seen = [];
      let goAt = null;
      runCountdown({
        startAt, serverNow: () => clock.now(), mono: () => mono,
        setTimer: (fn, ms) => timers.push({ at: mono + ms, fn }),
        alive: opts.alive, onStep: (i, show) => seen.push([i, show, serverAt(mono)]), onGo: () => { goAt = serverAt(mono); },
      });
      // play the timers in time order; `during(mono)` may change the estimate mid-countdown
      for (let k = 0; k < 100 && timers.length; k++) {
        timers.sort((x, y) => x.at - y.at);
        const t = timers.shift();
        mono = Math.max(mono, t.at);
        opts.during?.(mono);
        t.fn();
      }
      return { seen, goAt };
    };
    return { sample, run, serverNow: () => serverAt(mono), get mono() { return mono; } };
  }
  // an accurate estimate: 3, 2, 1 a step apart, GO right at startAt (a timer may fire up to 15 ms early)
  for (const skew of [0, -123456, 98765]) {
    const d = device({ skew });
    d.sample();
    const startAt = d.serverNow() + COUNTDOWN_MS;
    const { seen, goAt } = d.run(startAt);
    assert.deepEqual(seen.map(([i, show]) => [i, show]), [[0, true], [1, true], [2, true], [3, true]]);
    assert.ok(goAt >= startAt - 15 && goAt <= startAt + 1, `GO at ${goAt - startAt} ms from startAt (skew ${skew})`);
    for (let i = 1; i < 4; i++) assert.ok(Math.abs(seen[i][2] - seen[i - 1][2] - NET_STEP_MS) <= 16, `step ${i} spacing`);
  }
  // the estimate moves the start later mid-countdown (a fresher, better sample): GO is rechecked and waits
  {
    const d = device({ rtt: 400 });
    d.sample(-300); // a poor first sample: the estimate reads 300 ms behind the server clock...
    const startAt = d.serverNow() + COUNTDOWN_MS;
    let fixed = false;
    const { goAt } = d.run(startAt, { during: () => { if (!fixed) { fixed = true; d.sample(); } } });
    assert.ok(goAt >= startAt - 15, `GO ${goAt - startAt} ms from startAt`);
  }
  {
    const d = device({ rtt: 400 });
    d.sample(+300); // ...or 300 ms ahead of it: the better sample keeps the board locked until startAt
    const startAt = d.serverNow() + COUNTDOWN_MS;
    let fixed = false;
    const { goAt } = d.run(startAt, { during: () => { if (!fixed) { fixed = true; d.sample(); } } });
    assert.ok(goAt >= startAt - 15, `GO ${goAt - startAt} ms from startAt, not 300 ms early`);
  }
  // joining mid-round (startAt already passed): the old steps are skipped, GO fires at once
  {
    const d = device();
    d.sample();
    const { seen, goAt } = d.run(d.serverNow() - 5000);
    assert.deepEqual(seen.map(([i, show]) => [i, show]), [[0, false], [1, false], [2, false], [3, true]]);
    assert.ok(goAt !== null);
  }
  // the page moved on: nothing more fires
  {
    const d = device();
    d.sample();
    let on = true;
    const { goAt, seen } = d.run(d.serverNow() + COUNTDOWN_MS, { alive: () => on, during: () => { on = false; } });
    assert.equal(goAt, null);
    assert.equal(seen.length, 1);
  }
  // main.js draws this countdown (the scheduling is not duplicated there)
  const main = readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
  assert.match(main, /runCountdown\(\{/);
  assert.doesNotMatch(main, /const NET_STEP_MS/);
});

test('pick random: a fresh seed at the room difficulty each round; the server level is what clients build', () => {
  const { ps, tick } = party(2);
  const [a, b] = ps;
  a.say({ t: 'settings', difficulty: 'moderate', rounds: 3 });
  a.say({ t: 'start' });
  const r1 = b.last('round');
  assert.equal(r1.level, null);
  assert.equal(r1.difficulty, 'moderate');
  tick(COUNTDOWN_MS);
  assert.equal(win({ tick }, b, r1).winnerId, b.c.id, 'the client-built random level wins on the server');
  a.say({ t: 'next' });
  const r2 = b.last('round');
  assert.equal(r2.round, 2);
  assert.equal(r2.level, null);
  assert.notEqual(r2.seed, r1.seed);
});

test('pick level: round k plays level n+k-1, difficulty comes from the level, and 140 wraps to 1', () => {
  const { ps, tick } = party(2);
  const [a, b] = ps;
  a.say({ t: 'settings', pick: { type: 'level', level: 42 }, rounds: 3, difficulty: 'easy' });
  a.say({ t: 'start' });
  let r = b.last('round');
  assert.equal(r.level, 42);
  assert.equal(r.difficulty, campaignParams(42).difficulty);
  tick(COUNTDOWN_MS);
  win({ tick }, a, r);
  a.say({ t: 'next' });
  r = b.last('round');
  assert.equal(r.level, 43);
  assert.equal(b.last('room').level, 42, 'the room snapshot is only refreshed on start/handoff');

  // wrap: 139 → 140 → 1
  a.say({ t: 'lobby' });
  a.say({ t: 'settings', pick: { type: 'level', level: 139 } });
  a.say({ t: 'start' });
  const seen = [];
  for (let k = 0; k < 3; k++) {
    r = a.last('round');
    seen.push(r.level);
    tick(COUNTDOWN_MS);
    win({ tick }, a, r);
    if (k < 2) a.say({ t: 'next' });
  }
  assert.deepEqual(seen, [139, 140, 1]);
  assert.equal(a.last('roundOver').final, true);
});

// ---------------------------------------------------------------- arrived verification

test('arrived: rejects no run, wrong round, too early, too fast, crashing runs; first valid arrival wins', () => {
  const { ps, tick, now } = party(3);
  const [a, b, c] = ps;
  a.say({ t: 'settings', pick: { type: 'level', level: 10 } });
  a.say({ t: 'start' });
  const r = a.last('round');
  const lvl = levelFor(r);

  const id = r.roundId;
  assert.match(id, /^[a-z0-9-]+$/);

  // before startAt: runs are refused with the server's eligible launch time, so an arrival has no run behind it
  b.say({ t: 'run', roundId: id, attempt: 1, choices: lvl.solution });
  assert.deepEqual(b.last('rejected'), { t: 'rejected', what: 'run', reason: 'too-early', roundId: id, attempt: 1, startAt: r.startAt, waitMs: COUNTDOWN_MS });
  b.say({ t: 'arrived', roundId: id, attempt: 1 });
  assert.deepEqual(b.last('rejected'), { t: 'rejected', what: 'arrived', reason: 'no-run', roundId: id, attempt: 1 });
  tick(COUNTDOWN_MS);

  // no run this round
  c.say({ t: 'arrived', roundId: id, attempt: 1, time: 0.5 });
  assert.equal(c.last('rejected').reason, 'no-run');
  // wrong / missing round id (round numbers alone no longer identify a round)
  for (const bad of [{ roundId: 'nope-1' }, {}, { round: 1 }, { roundId: 7 }]) {
    c.say({ t: 'arrived', attempt: 1, ...bad });
    assert.equal(c.last('rejected').reason, 'wrong-round', JSON.stringify(bad));
    c.say({ t: 'run', attempt: 1, choices: lvl.solution, ...bad });
    assert.equal(c.last('rejected').reason, 'wrong-round', JSON.stringify(bad));
  }
  // bad attempt ids and bad choices
  for (const attempt of [undefined, 0, -1, 1.5, '1', 1e9]) {
    c.say({ t: 'run', roundId: id, attempt, choices: lvl.solution });
    assert.equal(c.last('rejected').reason, 'bad-attempt', `attempt ${attempt}`);
  }
  c.say({ t: 'run', roundId: id, attempt: 1, choices: 'SLR' });
  assert.equal(c.last('rejected').reason, 'bad-choices');
  c.say({ t: 'run', roundId: id, attempt: 1, choices: Array(65).fill('S') });
  assert.equal(c.last('rejected').reason, 'bad-choices');

  // a run that does not reach the station: acknowledged as a crash, its arrival refused
  const wrong = lvl.solution.map((x) => (x === 'S' ? 'L' : 'S'));
  assert.notEqual(simulate(lvl, wrong).result, 'win');
  c.run(r, wrong);
  assert.deepEqual([c.last('runAck').attempt, c.last('runAck').eligibleAt], [1, undefined]);
  assert.notEqual(c.last('runAck').result, 'win');
  c.arrive(r);
  assert.equal(c.last('rejected').reason, 'run-does-not-reach');

  // a real run: arrival is checked against the full drive time (independently expected), to the millisecond
  const sim = simulate(lvl, lvl.solution);
  assert.equal(sim.result, 'win');
  const min = expectedTravelMs(sim.steps);
  assert.ok(min > 5000, `drive time ${min} ms`);
  const launchedAt = now();
  b.run(r, lvl.solution);
  assert.deepEqual(b.last('runAck'), { t: 'runAck', roundId: id, attempt: 1, result: 'win', eligibleAt: launchedAt + min });
  tick(min - 1);
  b.say({ t: 'arrived', roundId: id, attempt: 1, time: 0.01 });
  assert.deepEqual(b.last('rejected'), { t: 'rejected', what: 'arrived', reason: 'too-fast', roundId: id, attempt: 1, eligibleAt: launchedAt + min, waitMs: 1 });
  assert.equal(a.last('roundOver'), undefined);

  // the server clock going backwards (or a run stamped in the future) can never give an arrival before startAt
  c.run(r, lvl.solution);
  tick(-(now() - r.startAt) - 1);
  c.arrive(r);
  assert.deepEqual([c.last('rejected').reason, c.last('rejected').startAt, c.last('rejected').waitMs], ['too-early', r.startAt, 1]);

  tick(Math.ceil(min) + 50);
  const t0 = now();
  b.say({ t: 'arrived', roundId: id, attempt: 1, time: 0.01 });
  const over = a.last('roundOver');
  assert.equal(over.roundId, id);
  assert.equal(over.winnerId, b.c.id);
  assert.equal(over.winnerName, 'B');
  assert.equal(over.time, Math.round((t0 - r.startAt) / 100) / 10, 'server time since startAt');
  assert.equal(over.level, 10);
  assert.equal(over.final, false);
  for (const p of ps) assert.deepEqual(p.last('roundOver'), over);

  // a later (also valid) arrival does not win or score; the round's result is repeated to that player only
  tick(5000);
  c.run(r, lvl.solution);
  assert.equal(c.last('rejected').reason, 'not-playing');
  assert.equal(c.last('rejected').roundId, id, 'rejections echo the round id');
  const before = a.all('roundOver').length;
  c.arrive(r);
  assert.equal(a.all('roundOver').length, before, 'no new result for the others');
  assert.deepEqual(c.last('roundOver'), over, 'the same result, unchanged');
  assert.equal(over.standings.find((s) => s.id === c.c.id).score, 0);
  assert.equal(a.last('room').state, 'playing', 'room snapshot was not re-sent');
});

test('relay cap: ghost trains stop at the cap, standings keep coming after it (only on a change), a late correct run wins', () => {
  const { ps, tick } = party(3);
  const [a, b, c] = ps;
  a.say({ t: 'settings', pick: { type: 'level', level: 30 } });
  a.say({ t: 'start' });
  const r = a.last('round');
  const lvl = levelFor(r);
  const wrong = lvl.solution.map((x) => (x === 'S' ? 'L' : 'S'));
  assert.ok(lvl.gapCount >= 2, 'a one-piece crash and a full-board crash show different rows');
  assert.notEqual(simulate(lvl, ['S']).result, 'win');
  assert.notEqual(simulate(lvl, wrong).result, 'win');
  const rowOf = (m) => { const s = m.standings.find((x) => x.id === b.c.id); return [s.status, s.filled]; };
  tick(COUNTDOWN_MS + 60_000); // full token bucket
  const runs0 = a.all('run').length, st0 = a.all('standings').length;
  for (let i = 0; i < MAX_RELAYED_RUNS + 5; i++) { b.run(r, ['S']); tick(100); }
  assert.equal(a.all('run').length - runs0, MAX_RELAYED_RUNS, 'the ghost relay stops at the cap');
  assert.equal(b.all('runAck').length, MAX_RELAYED_RUNS + 5, 'every launch is still acknowledged');
  // bounded: past the cap, a launch that leaves B's row as it was publishes nothing
  assert.equal(a.all('standings').length - st0, MAX_RELAYED_RUNS, 'no standings for the same row again');

  // past the cap, a launch that changes B's row is published to everyone (no ghost)
  b.run(r, wrong);
  for (const p of [a, c]) assert.deepEqual(rowOf(p.last('standings')), ['crashed', lvl.gapCount], 'the new row reaches everyone');
  assert.equal(a.last('standings').roundId, r.roundId);
  // B goes back to building (cosmetic progress), then crashes the same way: the row changed back, so it is sent again
  b.say({ t: 'progress', filled: 0, status: 'build' });
  const st1 = a.all('standings').length;
  b.run(r, wrong);
  assert.equal(a.all('standings').length, st1 + 1);
  assert.deepEqual(rowOf(a.last('standings')), ['crashed', lvl.gapCount]);
  // the correct run: everyone sees B's server-checked "running" status, though no ghost is drawn
  b.run(r, lvl.solution);
  for (const p of [a, c]) assert.deepEqual(rowOf(p.last('standings')), ['running', lvl.gapCount]);
  assert.equal(a.all('run').length - runs0, MAX_RELAYED_RUNS, 'still no ghost after the cap');
  tick(travelFor(lvl));
  b.arrive(r);
  assert.equal(a.last('roundOver').winnerId, b.c.id);
});

// ---------------------------------------------------------------- travel time (shared model)

test('travel model: production helper equals the independent expectation on every Adventure level and random samples', () => {
  // the shared model's tile length is the board's (models.js CELL); a mismatch would halve or double every route
  const models = readFileSync(new URL('../public/js/models.js', import.meta.url), 'utf8');
  assert.equal(Number(models.match(/export const CELL = (\d+(?:\.\d+)?);/)[1]), TILE_LEN);
  const levels = [];
  for (let n = 1; n <= TOTAL_LEVELS; n++) levels.push([`L${n}`, generateLevel(campaignParams(n))]);
  for (const d of ['easy', 'hard', 'junction', 'ultimate']) for (const seed of [1, 77, 4242]) levels.push([`${d}/${seed}`, generateLevel(randomParams(d, seed))]);
  for (const [name, lvl] of levels) {
    const { steps, result } = simulate(lvl, lvl.solution);
    assert.equal(result, 'win', name);
    const dist = expectedRouteLength(steps);
    assert.equal(winRouteLength(steps), dist, `${name} route length`);
    const expected = expectedTravelMs(steps);
    assert.equal(winTravelMs(steps), expected, `${name} travel ms`);
    // a real drive: never faster than the whole route at top speed, and the fixed steps track the
    // continuous-time motion to within a few steps
    assert.ok(expected > (dist / 3.2) * 1000, `${name}: ${expected} ms beats top speed`);
    assert.ok(Math.abs(expected - continuousTravelMs(dist)) < 30, `${name}: ${expected} vs continuous ${continuousTravelMs(dist)}`);
    assert.ok(expected > oldLooseMs(steps) * 2, `${name}: far stricter than the old 0.6 bound`);
  }
});

test('travel model: the browser stepping (any frame rate) arrives no earlier than the server allows', () => {
  const lvl = generateLevel(campaignParams(2));
  const steps = simulate(lvl, lvl.solution).steps;
  const dist = winRouteLength(steps);
  const legal = expectedTravelMs(steps);
  // world.js updateRun: accumulate frame time and advance in TRAVEL_STEP steps (the frame dt is capped at 50 ms)
  for (const frames of [[1 / 60], [1 / 144], [0.05], [0.004, 0.031, 0.016, 0.05, 0.009]]) {
    const run = { d: 0, v: 0, acc: 0 };
    let t = 0, arrivedAt = null;
    for (let f = 0; arrivedAt === null && f < 100000; f++) {
      const dt = frames[f % frames.length];
      t += dt;
      run.acc += dt;
      while (run.acc >= TRAVEL_STEP) {
        run.acc -= TRAVEL_STEP;
        if (stepTrain(run, dist, true)) { arrivedAt = t; break; }
      }
    }
    assert.ok(arrivedAt * 1000 >= legal - 1, `frames ${frames}: arrived ${arrivedAt * 1000} ms, legal ${legal} ms`);
    assert.ok(arrivedAt * 1000 < legal + 60, `frames ${frames}: no more than a frame late`);
  }
  // world.js really drives trains with the shared stepper and the shared winning distance
  const world = readFileSync(new URL('../public/js/world.js', import.meta.url), 'utf8');
  assert.match(world, /stepTrain\(run, run\.route\.dist, run\.route\.brake, k0\)/);
  assert.match(world, /outcome === 'win' \? winRouteLength\(sim\.steps\)/);
});

test('arrived: the exact legal boundary is launch + the independent travel time (Adventure 2 regression)', () => {
  const { ps, tick, now } = party(2);
  const [a, b] = ps;
  a.say({ t: 'settings', pick: { type: 'level', level: 2 } });
  a.say({ t: 'start' });
  const r = a.last('round');
  const lvl = levelFor(r);
  const steps = simulate(lvl, lvl.solution).steps;
  const legal = expectedTravelMs(steps);
  // Adventure 2: even at top speed the whole way the route takes > 6 s; the old server took 1.73 s
  assert.ok(legal > 6000, `legal ${legal}`);
  assert.ok(oldLooseMs(steps) < 1800);
  tick(COUNTDOWN_MS + 500);

  b.run(r, lvl.solution);
  const launch = now();
  tick(Math.ceil(oldLooseMs(steps)));
  b.arrive(r);
  assert.equal(b.last('rejected').reason, 'too-fast', 'the old 0.6 × top-speed bound is no longer enough');
  assert.equal(b.last('rejected').waitMs, launch + legal - now());
  tick(launch + legal - 1 - now());
  b.arrive(r);
  assert.deepEqual(b.last('rejected'), { t: 'rejected', what: 'arrived', reason: 'too-fast', roundId: r.roundId, attempt: 1, eligibleAt: launch + legal, waitMs: 1 }, '1 ms before the boundary');

  // a new launch (attempt 2) restarts the clock: the eligible finish follows that accepted run
  b.run(r, lvl.solution);
  const relaunch = now();
  tick(legal - 1);
  b.arrive(r);
  assert.equal(b.last('rejected').waitMs, 1, 'timed from the relaunch, not the first launch');
  // ... and attempt 1's finish (whose eligible time has long passed) is not that attempt
  b.arrive(r, 1);
  assert.equal(b.last('rejected').reason, 'stale-attempt');
  assert.equal(a.last('roundOver'), undefined);

  tick(1); // exactly on the boundary
  assert.equal(now(), relaunch + legal);
  b.arrive(r);
  const over = a.last('roundOver');
  assert.equal(over.winnerId, b.c.id);
  assert.equal(over.time, Math.round((now() - r.startAt) / 100) / 10);
});

test('arrived: on short, long and random levels the first legal millisecond is launch + the independent travel time', () => {
  for (const [pick, difficulty] of [[{ type: 'level', level: 1 }], [{ type: 'level', level: 77 }], [{ type: 'level', level: 140 }], [{ type: 'random' }, 'easy'], [{ type: 'random' }, 'ultimate']]) {
    const name = pick.level ? `L${pick.level}` : `random ${difficulty}`;
    const { ps, tick, now } = party(2);
    const [a, b] = ps;
    a.say({ t: 'settings', pick, ...(difficulty ? { difficulty } : {}) });
    a.say({ t: 'start' });
    const r = a.last('round');
    const lvl = levelFor(r);
    const steps = simulate(lvl, lvl.solution).steps;
    // the oracle: literal geometry and motion (expected-travel.mjs), not the production helper
    const legal = expectedTravelMs(steps);
    assert.ok(Number.isInteger(legal) && legal > oldLooseMs(steps) * 2, `${name}: ${legal} ms`);
    tick(COUNTDOWN_MS + 250);
    b.run(r, lvl.solution);
    const launch = now();
    assert.equal(b.last('runAck').eligibleAt, launch + legal, name);
    tick(legal - 1);
    b.arrive(r);
    assert.deepEqual(b.last('rejected'), { t: 'rejected', what: 'arrived', reason: 'too-fast', roundId: r.roundId, attempt: 1, eligibleAt: launch + legal, waitMs: 1 }, `${name}: the last illegal millisecond`);
    tick(1);
    b.arrive(r);
    assert.equal(a.last('roundOver')?.winnerId, b.c.id, `${name}: the first legal millisecond wins`);
    assert.equal(a.last('roundOver').time, Math.round((250 + legal) / 100) / 10);
  }
});

test('compact online HUD: phones (≤640 px) hide the clock except in Rush and online races (static check)', () => {
  // The browser check (tests/smoke.test.mjs, needs Chromium) looks at the rendered HUD with four players;
  // this one reads the rules, so it also runs where no browser is installed.
  const css = readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const blocks = [];
  for (let i = css.indexOf('@media'); i >= 0; i = css.indexOf('@media', i + 1)) {
    const open = css.indexOf('{', i);
    let depth = 1, j = open + 1;
    for (; depth && j < css.length; j++) depth += css[j] === '{' ? 1 : css[j] === '}' ? -1 : 0;
    blocks.push({ cond: css.slice(i + 6, open).trim(), body: css.slice(open + 1, j - 1) });
  }
  const phone = blocks.filter((b) => /\(max-width:\s*640px\)/.test(b.cond));
  const rule = (sel) => phone.flatMap((b) => [...b.body.matchAll(/([^{}]+)\{([^{}]*)\}/g)]).filter(([, s]) => s.split(',').map((x) => x.trim()).includes(sel)).map(([, , d]) => d);
  assert.ok(rule('.tb-timer').some((d) => /display:\s*none/.test(d)), 'phones hide the solo clock (unchanged)');
  assert.ok(rule('body.rushing .tb-timer').some((d) => /display:\s*inline-block/.test(d)), 'Rush keeps its countdown');
  assert.ok(rule('body.online-race .tb-timer').some((d) => /display:\s*inline-block/.test(d)), 'online races keep the shared race clock');
  // the page marks online races (and only them) for these rules
  const main = readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
  assert.match(main, /document\.body\.classList\.toggle\('online-race', mode === 'online'\)/);
  assert.match(main, /document\.body\.classList\.remove\('rushing', 'online-race'\)/);
});

// ---------------------------------------------------------------- level generation must be verified first

test('verifiedLevel: only a level with gaps whose solution reaches the station', () => {
  const good = generateLevel(campaignParams(3));
  assert.equal(verifiedLevel(good), true);
  assert.equal(verifiedLevel(null), false);
  assert.equal(verifiedLevel({ ...good, gapCount: 0 }), false);
  assert.equal(verifiedLevel({ ...good, solution: undefined }), false);
  assert.equal(verifiedLevel({ ...good, solution: good.solution.map((c) => (c === 'S' ? 'L' : 'S')) }), false);
  assert.equal(verifiedLevel({ ...good, tiles: null }), false, 'a broken level that throws in simulate');
});

test('generation failure (Adventure pick): no round starts, nothing can be won, the room recovers', () => {
  let broken = true;
  const generate = (params) => { if (broken) throw new Error('boom'); return generateLevel(params); };
  const { ps, tick, rooms, code } = party(2, { generateLevel: generate });
  const [a, b] = ps;
  a.say({ t: 'settings', pick: { type: 'level', level: 12 } });
  a.say({ t: 'start' });
  assert.equal(a.last('round'), undefined, 'no round published');
  assert.equal(b.last('round'), undefined);
  assert.deepEqual([a.last('error').code, a.last('error').msg], ['level', 'Could not build that Adventure level. Try again or pick another.']);
  assert.equal(b.last('error'), undefined, 'only the host is told');
  assert.equal(rooms._rooms.get(code).state, 'lobby');
  tick(COUNTDOWN_MS + 60_000);
  const lvl = generateLevel(campaignParams(12));
  b.say({ t: 'run', roundId: null, attempt: 1, choices: lvl.solution });
  assert.equal(b.last('rejected').reason, 'not-playing');
  b.say({ t: 'arrived', roundId: null, attempt: 1 });
  assert.equal(b.last('rejected').reason, 'not-playing');
  assert.equal(a.last('roundOver'), undefined, 'no unverified win');

  // a broken generator that returns an unsolvable level is refused the same way
  const bad = generateLevel(campaignParams(12));
  const unsolvable = party(2, { generateLevel: () => ({ ...bad, solution: bad.solution.map((c) => (c === 'S' ? 'L' : 'S')) }) });
  unsolvable.ps[0].say({ t: 'start' });
  assert.equal(unsolvable.ps[0].last('round'), undefined);
  assert.equal(unsolvable.ps[0].last('error').code, 'level');

  // recoverable: once generation works the host simply starts again
  broken = false;
  a.say({ t: 'start' });
  const r = b.last('round');
  assert.deepEqual([r.round, r.level], [1, 12]);
  tick(COUNTDOWN_MS);
  assert.equal(win({ tick }, b, r).winnerId, b.c.id);

  // a failure on "next" leaves the results up (no half-started round) and scores intact
  broken = true;
  a.say({ t: 'next' });
  assert.equal(a.all('round').length, 1);
  assert.equal(rooms._rooms.get(code).state, 'roundOver');
  broken = false;
  a.say({ t: 'next' });
  assert.deepEqual([a.last('round').round, a.last('round').level], [2, 13]);
  assert.equal(a.last('round').standings.find((s) => s.id === b.c.id).score, 1);

  // a failed "start" (play again) keeps the old scores instead of zeroing them for nothing
  a.say({ t: 'lobby' });
  broken = true;
  a.say({ t: 'start' });
  assert.equal(rooms._rooms.get(code).players.find((p) => p.id === b.c.id).score, 1);
});

test('generation failure (random pick): bounded retry with fresh seeds; the published seed is the one that built', () => {
  const seen = [];
  let failFirst = 2;
  const generate = (params) => {
    seen.push(params.seed);
    if (seen.length <= failFirst) throw new Error('unlucky seed');
    return generateLevel(params);
  };
  const { ps, tick } = party(2, { generateLevel: generate });
  const [a, b] = ps;
  a.say({ t: 'settings', difficulty: 'hard' });
  a.say({ t: 'start' });
  const r = b.last('round');
  assert.equal(seen.length, 3, 'two failures, then a level');
  assert.equal(r.difficulty, 'hard');
  assert.equal(r.seed, seen[2], 'clients build from the seed that worked');
  tick(COUNTDOWN_MS);
  assert.equal(win({ tick }, b, r).winnerId, b.c.id, 'the client-built level is the server level');

  // every try fails → error after exactly MAX_GEN_TRIES, the room stays on the results
  seen.length = 0;
  failFirst = Infinity;
  a.say({ t: 'next' });
  assert.equal(seen.length, MAX_GEN_TRIES);
  assert.equal(a.last('error').code, 'level');
  assert.equal(a.all('round').length, 1);
  assert.equal(a.last('roundOver').round, 1);
});

test('runs never count without a verified level (no "unknown" wins)', () => {
  const { ps, tick, rooms, code } = party(2);
  const [a, b] = ps;
  a.say({ t: 'start' });
  const r = a.last('round');
  const lvl = levelFor(r);
  tick(COUNTDOWN_MS);
  rooms._rooms.get(code).levelData = null; // simulate a lost level mid-round
  b.run(r, lvl.solution);
  assert.equal(b.last('rejected').reason, 'no-level');
  tick(60_000);
  b.arrive(r);
  assert.equal(b.last('rejected').reason, 'no-run');
  assert.equal(a.last('roundOver'), undefined);
});

// ---------------------------------------------------------------- protocol negotiation

test('protocol: hello advertises the version; create/join from an older or unversioned client get a reload prompt', () => {
  const { mk, rooms, ps, code } = party(2);
  const [a] = ps;
  const hello = a.last('hello');
  assert.deepEqual([hello.v, hello.minV], [PROTOCOL_VERSION, MIN_CLIENT_VERSION]);
  a.say({ t: 'settings', pick: { type: 'level', level: 5 } });

  const before = rooms._rooms.size;
  for (const v of [undefined, null, 1, 2, '3', 2.5, MIN_CLIENT_VERSION - 1]) {
    const old = mk();
    old.say({ t: 'create', v, name: 'Old' });
    old.say({ t: 'join', v, code, name: 'Old' });
    const errs = old.all('error');
    assert.equal(errs.length, 2, `v=${JSON.stringify(v)}`);
    for (const e of errs) {
      assert.equal(e.code, 'update');
      assert.equal(e.need, MIN_CLIENT_VERSION);
      assert.match(e.msg, /reload the page/i);
    }
    assert.equal(old.last('room'), undefined, 'never in a room');
  }
  assert.equal(rooms._rooms.size, before, 'no room was created');
  assert.equal(a.last('room').players.length, 2, 'the Adventure-pick room never took a legacy player');

  // a legacy client can't sneak in mid-round either (it would build a random puzzle from the seed)
  a.say({ t: 'start' });
  const late = mk();
  late.say({ t: 'join', code, name: 'Legacy' });
  assert.equal(late.last('round'), undefined);
  assert.equal(late.last('error').code, 'update');
  const ok = mk();
  ok.say({ t: 'join', v: V, code, name: 'New' });
  assert.equal(ok.last('round').level, 5);
});

test('protocol: the browser speaks the server version, sends it, and refuses a mismatched server', () => {
  assert.equal(CLIENT_PROTOCOL, PROTOCOL_VERSION);
  assert.equal(protocolMismatch(PROTOCOL_VERSION, MIN_CLIENT_VERSION), null);
  assert.equal(protocolMismatch(undefined, undefined), 'server', 'a server from before negotiation');
  assert.equal(protocolMismatch(2, undefined), 'server');
  assert.equal(protocolMismatch(CLIENT_PROTOCOL + 1, CLIENT_PROTOCOL + 1), 'reload');
  assert.equal(protocolMismatch(CLIENT_PROTOCOL + 1, CLIENT_PROTOCOL), null, 'a newer server that still accepts this page');
  const main = readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
  assert.match(main, /t: 'create', v: CLIENT_PROTOCOL/);
  assert.match(main, /t: 'join', v: CLIENT_PROTOCOL/);
  assert.match(main, /if \(m\.code === 'update'\) \{ versionPrompt\('reload'\)/);
  assert.doesNotMatch(main, /countdown\(go\)/, 'no fallback race without a server start time');
});

// ---------------------------------------------------------------- standings

test('standings: progress and runs update the live board; a valid win scores and ranks first; ties share a rank', () => {
  const { ps, tick } = party(3);
  const [a, b, c] = ps;
  a.say({ t: 'settings', rounds: 3, pick: { type: 'level', level: 20 } });
  a.say({ t: 'start' });
  let r = a.last('round');
  tick(COUNTDOWN_MS);

  // progress is relayed to the others (not back to the sender), clamped and filtered; the total is the board's
  const lvl = levelFor(r);
  const gaps = lvl.gapCount;
  assert.ok(gaps >= 2, 'level 20 has at least 2 gaps');
  c.say({ t: 'progress', filled: 2, total: 5, status: 'build' });
  assert.deepEqual(a.last('progress'), { t: 'progress', id: c.c.id, filled: 2, total: gaps, status: 'build' });
  assert.equal(c.last('progress'), undefined);
  c.say({ t: 'progress', filled: 999, total: -1, status: '<script>' });
  assert.deepEqual(b.last('progress'), { t: 'progress', id: c.c.id, filled: 2, total: gaps, status: '' }, 'out-of-range filled keeps the last value');
  c.say({ t: 'progress', filled: 1, total: 5, status: 'build' });

  // a run broadcasts standings to everyone (including the runner)
  const wrong = lvl.solution.map((x) => (x === 'S' ? 'L' : 'S'));
  a.run(r, wrong);
  const st = a.last('standings');
  assert.equal(st.round, 1);
  assert.equal(st.roundId, r.roundId);
  const rowA = st.standings.find((s) => s.id === a.c.id);
  assert.equal(rowA.status, 'crashed');
  assert.equal(rowA.filled, wrong.length);
  assert.deepEqual(b.last('standings'), st);
  // nobody has a point yet, so everybody is rank 1; more pieces placed sorts first
  assert.deepEqual(st.standings.map((s) => s.rank), [1, 1, 1]);
  assert.equal(st.standings[0].id, a.c.id);
  assert.equal(st.standings[1].id, c.c.id);

  // b wins round 1
  tick(3000);
  const over = win({ tick }, b, r);
  assert.equal(over.winnerId, b.c.id);
  const [first, ...rest] = over.standings;
  assert.deepEqual([first.id, first.rank, first.score, first.status], [b.c.id, 1, 1, 'won']);
  assert.ok(first.time > 0);
  assert.deepEqual(rest.map((s) => [s.rank, s.score, s.status, s.time]), [[2, 0, 'done', null], [2, 0, 'done', null]]);
  assert.deepEqual(over.players.find((p) => p.id === b.c.id).score, 1);

  // round 2: c wins → b and c tie on 1 point and share rank 1, a is rank 3
  a.say({ t: 'next' });
  r = a.last('round');
  assert.deepEqual(r.standings.map((s) => s.status), ['build', 'build', 'build'], 'fresh round status');
  assert.equal(r.standings[0].id, b.c.id, 'scores carry over');
  tick(COUNTDOWN_MS);
  const over2 = win({ tick }, c, r);
  assert.deepEqual(over2.standings.map((s) => [s.id, s.score, s.rank]), [[c.c.id, 1, 1], [b.c.id, 1, 1], [a.c.id, 0, 3]],
    'equal score: this round\'s finisher first, same rank');

  // round 3 (final): c again → final standings, then "start" (play again) resets scores
  a.say({ t: 'next' });
  r = a.last('round');
  tick(COUNTDOWN_MS);
  const fin = win({ tick }, c, r);
  assert.equal(fin.final, true);
  assert.deepEqual(fin.standings.map((s) => [s.name, s.score, s.rank]), [['C', 2, 1], ['B', 1, 2], ['A', 0, 3]]);
  a.say({ t: 'next' });
  assert.equal(a.last('round').round, 3, '"next" after the final round does nothing');
  a.say({ t: 'start' });
  assert.equal(a.last('round').round, 1);
  assert.ok(a.last('round').standings.every((s) => s.score === 0));
});

// ---------------------------------------------------------------- host handoff

test('host handoff: mid-round, after the final round, and on socket close; the new host can drive the room', () => {
  const { ps, tick, rooms, code } = party(3);
  const [a, b, c] = ps;
  a.say({ t: 'settings', rounds: 3 });
  a.say({ t: 'start' });
  const r = b.last('round');
  tick(COUNTDOWN_MS);

  // host leaves mid-round → b is host, the round keeps going, the snapshot carries startAt and no result
  a.say({ t: 'leave' });
  assert.deepEqual(b.last('left'), { t: 'left', id: a.c.id, name: 'A' });
  let snap = b.last('room');
  assert.equal(snap.hostId, b.c.id);
  assert.equal(snap.state, 'playing');
  assert.equal(snap.startAt, r.startAt);
  assert.equal(snap.seed, r.seed);
  assert.equal(snap.last, null);
  assert.deepEqual(c.last('room'), snap);
  assert.equal(snap.players.length, 2);

  win({ tick }, c, r);
  snap = c.last('roundOver');
  b.say({ t: 'next' });
  let r2 = c.last('round');
  assert.equal(r2.round, 2, 'new host can advance');
  tick(COUNTDOWN_MS);
  win({ tick }, b, r2);
  b.say({ t: 'next' });
  const r3 = c.last('round');
  tick(COUNTDOWN_MS);
  const fin = win({ tick }, c, r3);
  assert.equal(fin.final, true);

  // host leaves on the final results via a dropped socket → c gets the snapshot with the final result
  rooms.close(b.c);
  snap = c.last('room');
  assert.equal(snap.hostId, c.c.id);
  assert.equal(snap.state, 'over');
  assert.deepEqual(snap.last, fin, 'last = the final roundOver payload');
  assert.deepEqual(snap.standings.map((s) => s.name), ['C']);
  // close() twice (Workers can fire both close and error) is harmless
  assert.doesNotThrow(() => rooms.close(b.c));

  // the new host can play again or go back to the lobby
  c.say({ t: 'lobby' });
  snap = c.last('room');
  assert.equal(snap.state, 'lobby');
  assert.equal(snap.last, null);
  assert.equal(snap.startAt, null);
  c.say({ t: 'start' });
  r2 = c.last('round');
  assert.equal(r2.round, 1);

  // last one out deletes the room
  c.say({ t: 'leave' });
  assert.equal(rooms._rooms.has(code), false);
});

test('host handoff between rounds: the snapshot includes the last result and the new host can press Next', () => {
  const { ps, tick } = party(2);
  const [a, b] = ps;
  a.say({ t: 'start' });
  const r = a.last('round');
  tick(COUNTDOWN_MS);
  const over = win({ tick }, b, r);
  a.say({ t: 'leave' });
  const snap = b.last('room');
  assert.equal(snap.hostId, b.c.id);
  assert.equal(snap.state, 'roundOver');
  assert.deepEqual(snap.last, over);
  assert.equal(snap.last.winnerId, b.c.id);
  b.say({ t: 'next' });
  assert.equal(b.last('round').round, 2);
});

// ---------------------------------------------------------------- traffic limits, bad payloads

test('bad WS payloads never throw and never change the room', () => {
  const { ps, rooms, mk } = party(2);
  const [a] = ps;
  const before = JSON.stringify(a.last('room'));
  const junk = ['', ' ', 'null', 'true', '0', '"create"', '[]', '[{"t":"create"}]', '{', '{"t":null}', '{"t":["start"]}', '{"t":"__proto__"}',
    '{"t":"constructor"}', '{"t":"toString"}', '{"__proto__":{"t":"start"}}', '{"t":"settings","rounds":"5","difficulty":["hard"],"pick":{"type":"level","level":{"valueOf":3}}}',
    '{"t":"profile","name":12,"avatar":{"x":1}}', '{"t":"progress","filled":"3","status":5}', '{"t":"ping","c":"x"}', '{"t":"run","choices":[{},[],null,7]}',
    '{"t":"join","code":"' + 'A'.repeat(100) + '"}', '\u0000\u0001', '{"t":"start"}\n{"t":"start"}'];
  for (const raw of junk) assert.doesNotThrow(() => a.say(raw), raw);
  // non-text frames close that socket (see the flood test below); here: they never throw
  for (const v of [undefined, null, 42, {}, Buffer.from('{"t":"start"}'), ['{"t":"start"}']]) {
    const x = mk();
    assert.doesNotThrow(() => rooms.message(x.c, v));
    assert.doesNotThrow(() => rooms.frame(x.c, v));
  }
  for (const c of [undefined, null, {}, { id: 'x' }]) assert.doesNotThrow(() => rooms.message(c, '{"t":"start"}'));
  assert.doesNotThrow(() => rooms.close(undefined));
  assert.doesNotThrow(() => rooms.close({}));
  // the profile with junk name/avatar keeps the old name, drops the avatar; nothing else moved
  const after = a.last('room');
  assert.equal(after.state, 'lobby');
  assert.equal(after.players[0].name, 'A');
  assert.deepEqual(JSON.parse(before).players.map((p) => p.id), after.players.map((p) => p.id));
  assert.equal(a.last('pong').c, null);

});

test('a socket that throws on send does not break delivery to the healthy players in the same room', () => {
  // one harness (one rooms instance): host, a socket that throws on every send, and a healthy guest after it
  const h = harness();
  const host = h.mk();
  host.say({ t: 'create', v: V, name: 'Host' });
  const code = host.last('room').code;
  let throws = 0;
  const bad = h.rooms.open({ send: () => { throws++; throw new Error('closed'); } });
  assert.doesNotThrow(() => h.rooms.message(bad, JSON.stringify({ t: 'join', v: V, code, name: 'Bad' })));
  const peer = h.mk();
  peer.say({ t: 'join', v: V, code, name: 'Peer' });
  // the broken socket really is in the room, after the host and before the healthy peer in send order
  assert.deepEqual(peer.last('room').players.map((p) => p.name), ['Host', 'Bad', 'Peer']);
  assert.ok(throws > 0, 'its sends really threw');

  // a room broadcast from the host reaches the healthy peer after the throw
  const t0 = throws;
  assert.doesNotThrow(() => host.say({ t: 'settings', rounds: 3 }));
  assert.ok(throws > t0, 'the broadcast tried the broken socket');
  for (const p of [host, peer]) assert.equal(p.last('room').rounds, 3);
  // so does a round: start, the ghost relay and standings of a run, and the result
  host.say({ t: 'start' });
  const r = peer.last('round');
  assert.ok(r, 'the healthy peer got the round');
  assert.deepEqual(host.last('round'), r);
  h.tick(COUNTDOWN_MS);
  const lvl = levelFor(r);
  host.run(r, lvl.solution);
  assert.equal(peer.last('run').id, host.c.id);
  assert.equal(peer.last('standings').roundId, r.roundId);
  h.tick(travelFor(lvl));
  host.arrive(r);
  assert.equal(peer.last('roundOver').winnerId, host.c.id);
  // the broken socket's own messages still work for everyone else (its progress is relayed)
  host.say({ t: 'next' });
  const r2 = peer.last('round');
  h.tick(COUNTDOWN_MS);
  assert.doesNotThrow(() => h.rooms.message(bad, JSON.stringify({ t: 'progress', filled: 1, status: 'build' })));
  assert.equal(peer.last('progress').id, bad.id);
  assert.equal(r2.round, 2);
});

test('traffic limits: oversized messages, run/progress outside play, flood → drop → disconnect, and recovery', () => {
  const { ps, mk, tick } = party(2);
  const [a, b] = ps;

  // oversized: error, not handled
  a.say(JSON.stringify({ t: 'settings', rounds: 3, pad: 'x'.repeat(MAX_MESSAGE_CHARS) }));
  assert.equal(a.last('error').msg, 'Message too large.');
  assert.equal(b.last('room').rounds, 5);

  // run/progress outside play
  const progressBefore = b.all('progress').length;
  a.say({ t: 'progress', filled: 1, total: 3, status: 'build' });
  assert.equal(b.all('progress').length, progressBefore, 'progress in the lobby is not relayed');
  a.say({ t: 'run', choices: ['S'] });
  assert.deepEqual(a.last('rejected'), { t: 'rejected', what: 'run', reason: 'not-playing', roundId: null, attempt: null });
  const lone = mk();
  lone.say({ t: 'run', choices: ['S'] });
  assert.equal(lone.last('rejected').reason, 'not-playing', 'not in a room');

  // rate limit: the burst passes, then messages are dropped until the bucket refills
  tick(60_000);
  const pongs = () => b.all('pong').length;
  for (let i = 0; i < 100; i++) b.say({ t: 'ping', c: i });
  assert.equal(pongs(), 40, 'burst of 40');
  tick(1000);
  b.say({ t: 'ping' });
  assert.equal(pongs(), 41, '15 tokens per second refill');

  // keep flooding past MAX_DROPS → leave the room and close with 1008; a's room survives
  for (let i = 0; i < 300 && !b.closed.length; i++) b.say({ t: 'ping' });
  assert.deepEqual(b.closed[0], { code: 1008, reason: 'too many messages' });
  assert.equal(a.last('left').id, b.c.id);
  assert.deepEqual(a.last('room').players.map((p) => p.name), ['A']);

  // a calm client is forgiven: drops reset once the bucket is full again
  const { mk: mk2, tick: tick2 } = harness();
  const q = mk2();
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < 150; i++) q.say({ t: 'ping' }); // 40 pass, 110 dropped each time
    tick2(5000);
  }
  assert.equal(q.closed.length, 0, '330 drops spread over calm periods do not disconnect');
  assert.equal(q.all('pong').length, 120);
});

test('flood accounting: binary and oversized frames are charged and close the socket; nothing bypasses the budget', () => {
  const { ps, mk, rooms, tick } = party(2);
  const [a, b] = ps;
  // binary (anything that is not a text frame) → 1003, out of the room, later frames ignored
  for (const bin of [Buffer.from('{"t":"ping"}'), new ArrayBuffer(8), new Uint8Array([1, 2])]) {
    const x = mk();
    x.say({ t: 'join', v: V, code: a.last('room').code, name: 'X' });
    assert.equal(a.last('room').players.length, 3);
    rooms.frame(x.c, bin);
    assert.deepEqual(x.closed, [{ code: 1003, reason: 'text frames only' }]);
    assert.equal(a.last('room').players.length, 2, 'left the room');
    rooms.frame(x.c, JSON.stringify({ t: 'ping' }));
    assert.equal(x.last('pong'), undefined, 'a closed client is not served');
    rooms.frame(x.c, bin);
    assert.equal(x.closed.length, 1, 'closed once');
  }
  // frames over MAX_FRAME_BYTES (UTF-8 bytes, like Node's ws maxPayload) → 1009; under it but over MAX_MESSAGE_CHARS → charged error
  const big = ['x'.repeat(MAX_FRAME_BYTES + 1), '€'.repeat(Math.ceil(MAX_FRAME_BYTES / 3) + 1), '😀'.repeat(MAX_FRAME_BYTES / 4 + 1)];
  for (const s of big) {
    assert.ok(Buffer.byteLength(s) > MAX_FRAME_BYTES);
    const x = mk();
    rooms.frame(x.c, s);
    assert.deepEqual(x.closed, [{ code: 1009, reason: 'message too big' }], `${s.length} chars, ${Buffer.byteLength(s)} bytes`);
  }
  const fits = '€'.repeat(Math.floor(MAX_FRAME_BYTES / 3)); // 4095 bytes: just within the limit
  const y = mk();
  rooms.frame(y.c, fits);
  assert.equal(y.closed.length, 0, 'a frame within the byte limit is not closed');
  // a flood of oversized-but-allowed text: charged like everything else → errors stop at the burst, then 1008
  const z = mk();
  const large = 'y'.repeat(MAX_MESSAGE_CHARS + 100);
  for (let i = 0; i < 400 && !z.closed.length; i++) rooms.frame(z.c, large);
  assert.equal(z.all('error').length, RATE.burst, 'one "Message too large." per token');
  assert.deepEqual(z.closed, [{ code: 1008, reason: 'too many messages' }]);
  // invalid JSON and unknown types are charged too
  const j = mk();
  for (let i = 0; i < 400 && !j.closed.length; i++) rooms.frame(j.c, i % 2 ? 'nope' : '{"t":"what"}');
  assert.deepEqual(j.closed, [{ code: 1008, reason: 'too many messages' }]);
  // b is untouched by all of this
  tick(1000);
  b.say({ t: 'ping', c: 1 });
  assert.equal(b.last('pong').c, 1);
});

test('flood accounting: the Node adapter hands every frame (text or binary) to rooms.frame', () => {
  const server = readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(server, /maxPayload: MAX_FRAME_BYTES/);
  assert.match(server, /rooms\.frame\(client, isBinary \? raw : String\(raw\)\)/);
  assert.doesNotMatch(server, /if \(isBinary[^)]*\) return/, 'no silent discard before the budget');
  const worker = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
  assert.match(worker, /this\.rooms\.frame\(client, ev\.data\)/);
  assert.doesNotMatch(worker, /typeof ev\.data !== 'string'/, 'no silent discard before the budget');
});

test('progress cannot starve launches and finishes: it may not use the reserve kept for run / arrived', () => {
  const { ps, tick } = party(2);
  const [a, b] = ps;
  a.say({ t: 'start' });
  const r = a.last('round');
  const lvl = levelFor(r);
  tick(COUNTDOWN_MS + 60_000); // full bucket
  const relayedBefore = a.all('progress').length;
  for (let i = 0; i < 100; i++) b.say({ t: 'progress', filled: 1, status: 'build' });
  assert.equal(a.all('progress').length - relayedBefore, RATE.burst - PROGRESS_RESERVE, 'progress stops at the reserve');
  b.run(r, lvl.solution);
  assert.equal(b.last('runAck').attempt, 1, 'the launch still gets through');
  tick(travelFor(lvl));
  b.arrive(r);
  assert.equal(a.last('roundOver').winnerId, b.c.id, 'and so does the finish');
});

test('pending wins: clients can never publish won/done; only the server decides, with the board total', () => {
  const { ps, tick, rooms, code } = party(3);
  const [a, b, c] = ps;
  a.say({ t: 'start' });
  const r = a.last('round');
  const lvl = levelFor(r);
  tick(COUNTDOWN_MS);
  // c claims a win through progress (like the old page did right before `arrived`), with a fake total
  for (const status of ['won', 'done', 'lobby', 'arriving', 'WON']) {
    c.say({ t: 'progress', filled: lvl.gapCount, total: 1, status });
    assert.equal(a.last('progress').status, '', `"${status}" is not relayed`);
  }
  b.run(r, lvl.solution); // b's standings broadcast carries everyone's stored status
  const row = (st, p) => st.standings.find((s) => s.id === p.c.id);
  assert.equal(row(a.last('standings'), c).status, 'build', 'no terminal status from a client');
  assert.equal(row(a.last('standings'), c).total, lvl.gapCount);
  assert.equal(row(a.last('standings'), c).filled, lvl.gapCount);
  // a crashed claimant who later reports progress stays non-terminal; then b wins → c is 'done' with no time
  c.say({ t: 'progress', filled: 1, status: 'running' });
  tick(travelFor(lvl));
  b.arrive(r);
  const over = a.last('roundOver');
  assert.deepEqual([row(over, b).status, row(over, c).status, row(over, c).time], ['won', 'done', null]);
  // progress after the round is decided changes nothing
  c.say({ t: 'progress', filled: 0, status: 'build' });
  assert.equal(rooms._rooms.get(code).players.find((p) => p.id === c.c.id).rs.status, 'done');
  // the page never sends a terminal status (standings.js): an arriving train still reports 'running'
  assert.equal(progressStatus('arriving'), 'running');
  for (const s of ['won', 'done', 'lobby', undefined]) assert.equal(progressStatus(s), null, String(s));
  for (const s of ['build', 'running', 'crashed']) assert.equal(progressStatus(s), s);
  const main = readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
  const arrivedFn = main.slice(main.indexOf('function arrived(p)'), main.indexOf('function singleResult'));
  const onlinePart = arrivedFn.slice(arrivedFn.indexOf("if (game.mode === 'online')"), arrivedFn.indexOf('return;\n  }') + 8);
  assert.match(onlinePart, /p\.state = 'arriving'/, 'online: a pending finish');
  assert.doesNotMatch(onlinePart, /'won'|sfx\.win/, 'online: no local victory before roundOver');
  assert.match(main, /status = progressStatus\(p\.state\)/);
  assert.match(main, /if \(youWon\) \{\n\s+me\.state = 'won';/, 'won only from the server\'s roundOver');
});

test('round ids: unique per round, never reused when the match restarts; stale ids and attempts never count', () => {
  const { ps, tick } = party(2);
  const [a, b] = ps;
  a.say({ t: 'settings', rounds: 3, pick: { type: 'level', level: 4 } });
  a.say({ t: 'start' });
  const r1 = a.last('round');
  const lvl = levelFor(r1);
  tick(COUNTDOWN_MS);
  b.run(r1, lvl.solution); // b's launch in match 1, round 1
  a.say({ t: 'start' }); // ignored mid-round
  a.say({ t: 'lobby' });
  a.say({ t: 'start' }); // match 2, round 1: same round number, same level
  const r1b = a.last('round');
  assert.deepEqual([r1b.round, r1b.level], [1, 4]);
  assert.notEqual(r1b.roundId, r1.roundId, 'a restarted match gets a new round id');
  assert.equal(a.last('room').roundId, r1b.roundId);
  tick(COUNTDOWN_MS + travelFor(lvl));
  // the old launch and its finish belong to the old round: refused, not counted in the new one
  b.say({ t: 'arrived', roundId: r1.roundId, attempt: 1 });
  assert.deepEqual([b.last('rejected').reason, b.last('rejected').roundId], ['wrong-round', r1.roundId]);
  b.say({ t: 'arrived', roundId: r1b.roundId, attempt: 1 });
  assert.equal(b.last('rejected').reason, 'no-run', 'match 1\'s run is not this round\'s run');
  assert.equal(a.last('roundOver'), undefined);
  // ids keep growing across rounds and rooms
  const ids = new Set([r1.roundId, r1b.roundId]);
  win({ tick }, b, r1b);
  for (let k = 0; k < 2; k++) {
    a.say({ t: 'next' });
    const r = a.last('round');
    ids.add(r.roundId);
    tick(COUNTDOWN_MS);
    win({ tick }, a, r);
  }
  assert.equal(ids.size, 4);
  // retrying the same attempt is idempotent: same ack, same eligible time, no second relay
  a.say({ t: 'start' });
  const r = a.last('round');
  tick(COUNTDOWN_MS);
  const l = levelFor(r);
  const relays = a.all('run').length;
  b.run(r, l.solution, 1);
  const ack = b.last('runAck');
  tick(500);
  b.run(r, l.solution, 1);
  assert.deepEqual(b.last('runAck'), ack, 'the retry gets the same acknowledgement');
  assert.equal(a.all('run').length, relays + 1, 'relayed once');
  b.run(r, ['S'], 1); // even with other choices: the accepted launch stands
  assert.deepEqual(b.last('runAck'), ack);
});

test('dropped launches and finishes: RaceLink acks, bounded retries and idempotent resends always settle the round', () => {
  // the page's race link driving the real room over a lossy channel, on the room's clock
  function rig({ dropOut = () => false } = {}) {
    const p = party(2);
    const [a, b] = p.ps;
    const timers = [];
    const fails = [];
    const sent = [];
    let seen = 0;
    const link = new RaceLink({
      send: (m) => { sent.push(m); if (!dropOut(m, sent)) b.say(m); pump(); },
      serverNow: p.now,
      onFail: (what, reason) => fails.push([what, reason]),
      setTimer: (fn, ms) => { const t = { at: p.now() + ms, fn }; timers.push(t); return t; },
      clearTimer: (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
    });
    function pump() {
      while (seen < b.inbox.length) {
        const m = b.inbox[seen++];
        if (m.t === 'runAck') link.onAck(m);
        else if (m.t === 'rejected') link.onRejected(m);
        else if (m.t === 'roundOver') link.onRoundOver(m);
      }
    }
    /** Advance the clock by `ms`, firing due timers in order. */
    function advance(ms) {
      const end = p.now() + ms;
      for (;;) {
        timers.sort((x, y) => x.at - y.at);
        const t = timers[0];
        if (!t || t.at > end) break;
        timers.shift();
        p.tick(Math.max(0, t.at - p.now()));
        t.fn();
        pump();
      }
      p.tick(end - p.now());
    }
    a.say({ t: 'settings', pick: { type: 'level', level: 6 } });
    a.say({ t: 'start' });
    const r = a.last('round');
    pump();
    link.begin(r.roundId);
    const lvl = levelFor(r);
    p.tick(COUNTDOWN_MS);
    return { ...p, a, b, link, timers, fails, sent, advance, r, lvl, travel: travelFor(lvl) };
  }

  // 1) the first launch and the first finish are dropped (token bucket): both are resent, the win counts
  {
    const drops = { run: 1, arrived: 1 };
    const g = rig({ dropOut: (m) => drops[m.t]-- > 0 });
    const launchAt = g.now();
    g.link.launch(g.lvl.solution);
    g.advance(g.travel); // the local train drives the route
    g.link.arrive();
    g.advance(30_000);
    const over = g.a.last('roundOver');
    assert.ok(over, 'the round was decided');
    assert.equal(over.winnerId, g.b.c.id);
    assert.ok(g.now() >= launchAt + g.travel);
    assert.deepEqual(g.fails, []);
    const runs = g.sent.filter((m) => m.t === 'run');
    assert.ok(runs.length === 2 && runs.every((m) => m.attempt === 1 && m.roundId === g.r.roundId), 'the same attempt, resent');
    assert.ok(g.sent.filter((m) => m.t === 'arrived').every((m) => m.attempt === 1));
    assert.equal(g.timers.length, 0, 'nothing left scheduled');
  }
  // 2) the finish waits for the acknowledged eligible time: no too-fast round trip on a slow launch
  {
    const g = rig();
    g.link.launch(g.lvl.solution);
    g.link.arrive(); // the local train "arrives" at once (e.g. a fast frame clock): the finish is held back
    g.advance(g.travel - 1);
    assert.equal(g.sent.filter((m) => m.t === 'arrived').length, 0, 'held until the server can count it');
    g.advance(5000);
    assert.equal(g.a.last('roundOver').winnerId, g.b.c.id);
    assert.equal(g.b.all('rejected').length, 0, 'no rejection needed');
  }
  // 3) every finish is dropped: bounded sends, then onFail (the page goes back to building, not stuck)
  {
    const g = rig({ dropOut: (m) => m.t === 'arrived' });
    g.link.launch(g.lvl.solution);
    g.advance(g.travel);
    g.link.arrive();
    g.advance(60_000);
    assert.equal(g.sent.filter((m) => m.t === 'arrived').length, MAX_SENDS);
    assert.deepEqual(g.fails, [['arrived', 'no-ack']]);
    assert.equal(g.timers.length, 0);
    assert.equal(g.a.last('roundOver'), undefined);
  }
  // 4) defensive path: the server answers a finish with no-run (it has no accepted run for that attempt):
  //    the same launch is resent and the finish follows its ack
  {
    let lost = true;
    const g = rig({ dropOut: (m) => m.t === 'run' && lost });
    g.link.launch(g.lvl.solution);
    g.link.cur.acked = true; // the page believes the launch was accepted, but the server never got it
    g.link.arrive();
    lost = false;
    g.advance(60_000);
    assert.ok(g.b.all('rejected').some((m) => m.reason === 'no-run' && m.attempt === 1));
    assert.equal(g.a.last('roundOver').winnerId, g.b.c.id);
  }
  // 5) answers for another attempt or round are ignored; a new launch cancels the old attempt's timers
  {
    const g = rig({ dropOut: (m) => m.t === 'run' && m.attempt === 1 });
    g.link.launch(['S']);
    assert.equal(g.timers.length, 1);
    const second = g.link.launch(g.lvl.solution);
    assert.equal(second, 2);
    assert.equal(g.timers.length, 0, 'attempt 1 retry cancelled, attempt 2 acked');
    assert.equal(g.link.onRejected({ t: 'rejected', what: 'arrived', reason: 'run-does-not-reach', roundId: g.r.roundId, attempt: 1 }), 'stale');
    assert.equal(g.link.onRejected({ t: 'rejected', what: 'arrived', reason: 'run-does-not-reach', roundId: 'other-1', attempt: 2 }), 'stale');
    assert.equal(g.link.onAck({ t: 'runAck', roundId: g.r.roundId, attempt: 1, result: 'win', eligibleAt: 0 }), false);
    assert.deepEqual(g.fails, []);
    g.advance(g.travel);
    g.link.arrive();
    g.advance(5000);
    assert.equal(g.a.last('roundOver').winnerId, g.b.c.id);
    // after the round: everything late is ignored and nothing is sent
    const n = g.sent.length;
    g.link.arrive();
    g.link.launch(['S']);
    assert.equal(g.sent.length, n);
  }
  // 6) a launch before the server's start: too-early carries startAt/waitMs; the same attempt is resent after it
  {
    const g = rig();
    g.tick(-200); // the page's clock estimate was 200 ms ahead of the server: it launched 200 ms before startAt
    g.link.launch(g.lvl.solution);
    const early = g.b.last('rejected');
    assert.deepEqual([early.reason, early.startAt, early.waitMs], ['too-early', g.r.startAt, 200]);
    g.advance(250);
    assert.equal(g.b.last('runAck').attempt, 1, 'accepted on the retry, before the 3-retry budget of old');
    g.advance(g.travel);
    g.link.arrive();
    g.advance(5000);
    assert.equal(g.a.last('roundOver').winnerId, g.b.c.id);
  }
});

test('results: rendered from the finished round\'s frozen standings, not the live roster', () => {
  const { ps, tick, mk, code } = party(3);
  const [a, b, c] = ps;
  a.say({ t: 'settings', rounds: 3 });
  a.say({ t: 'start' });
  for (let k = 0; k < 3; k++) {
    const r = a.last('round');
    tick(COUNTDOWN_MS);
    win({ tick }, k < 2 ? c : b, r); // c wins twice: champion
    if (k < 2) a.say({ t: 'next' });
  }
  const fin = a.last('roundOver');
  assert.equal(fin.final, true);
  // the champion leaves on the final results, and someone new joins
  c.say({ t: 'leave' });
  const late = mk();
  late.say({ t: 'join', v: V, code, name: 'Late' });
  const snap = a.last('room');
  assert.deepEqual(snap.standings.map((s) => s.name).sort(), ['A', 'B', 'Late'], 'the live roster changed');
  assert.deepEqual(snap.last, fin, 'the frozen result did not');
  // what the page draws (standings.js resultRows): champion C first, marked as left; no late joiner
  const rows = resultRows(snap.last, snap.players);
  assert.deepEqual(rows.map((r) => [r.name, r.score, r.rank, r.left]), [['C', 2, 1, true], ['B', 1, 2, false], ['A', 0, 3, false]]);
  assert.deepEqual(champions(rows).map((r) => r.name), ['C']);
  // the old page ranked the live standings instead and crowned B
  assert.equal(champions(resultRows({ standings: snap.standings })).map((r) => r.name)[0], 'B');
  const main = readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
  const render = main.slice(main.indexOf('function renderResults()'), main.indexOf('function hostSend'));
  assert.match(render, /const rows = resultRows\(m, online\.players\)/);
  assert.doesNotMatch(render, /online\.standings/, 'results never read the live standings');
  assert.match(render, /champions\(rows\)/);
});

test('server clock: anchored to a monotonic clock, old samples expire, best fresh RTT wins', () => {
  let mono = 1000;
  const realNow = Date.now;
  const clock = new ServerClock(() => mono);
  try {
    assert.equal(clock.age(), Infinity);
    clock.add(50_000); // hello: no send time → a poor sample
    assert.equal(clock.now(), 50_000);
    // a ping sent at mono 1000, answered at server 50_100, received at mono 1040 (RTT 40)
    mono = 1040;
    clock.add(50_100, 1000);
    assert.equal(clock.best().rtt, 40);
    assert.equal(clock.now(), 50_100 + 20);
    // the device wall clock jumps an hour: the estimate does not move
    Date.now = () => realNow() + 3_600_000;
    assert.equal(clock.now(), 50_120);
    mono += 500;
    assert.equal(clock.now(), 50_620, 'advances with the monotonic clock only');
    // a later, noisier sample does not replace the better fresh one ...
    clock.add(50_700, mono - 300);
    assert.equal(clock.best().rtt, 40);
    // ... until the good one is older than SAMPLE_TTL_MS: then the fresh one is used
    mono += ServerClock.SAMPLE_TTL_MS;
    assert.equal(clock.best().rtt, 300);
    mono += ServerClock.SAMPLE_TTL_MS + 1;
    assert.equal(clock.best().rtt, 300, 'all stale: the newest one until a ping lands');
    clock.add(clock.now() + 250, mono - 10); // the server is 250 ms ahead of what the stale sample said
    assert.equal(clock.best().rtt, 10);
    assert.equal(Math.round(clock.toLocal(clock.now() + 700) - mono), 700);
    // a pong whose send time is in the future is not from this clock
    const before = clock.samples.length;
    clock.add(1, mono + 5);
    assert.equal(clock.samples.length, before);
  } finally {
    Date.now = realNow;
  }
  // the page pings with the monotonic time and rechecks GO against a fresh estimate before unlocking
  const net = readFileSync(new URL('../public/js/net.js', import.meta.url), 'utf8');
  assert.match(net, /ping\(\) \{ this\.send\(\{ t: 'ping', c: this\.clock\.mono\(\) \}\); \}/);
  const main = readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
  const cd = main.slice(main.indexOf('function countdownAt('), main.indexOf('// ---------------- actions'));
  // the recheck itself is tested as behaviour ('online countdown: ...'); here: the page uses it with this clock
  assert.match(cd, /runCountdown\(\{/);
  assert.match(cd, /serverNow: \(\) => net\.serverNow\(\)/);
  assert.match(cd, /mono: \(\) => performance\.now\(\)/);
});

test('online attempts: request ids are echoed; cancelling Create/Join drops late answers and the socket', async () => {
  // server: create / join echo the request id to the requester only; errors for that request too
  const { ps, mk } = party(2);
  const [a, b] = ps;
  const x = mk();
  x.say({ t: 'create', v: V, req: 7, name: 'X' });
  assert.equal(x.last('room').req, 7);
  const y = mk();
  y.say({ t: 'join', v: V, req: 3, code: 'ZZZZ' });
  assert.deepEqual([y.last('error').req, y.last('error').msg], [3, 'Room not found. Check the code.']);
  y.say({ t: 'join', v: 2, req: 4, code: x.last('room').code });
  assert.deepEqual([y.last('error').code, y.last('error').req], ['update', 4]);
  y.say({ t: 'join', v: V, req: 5, code: x.last('room').code });
  assert.equal(y.last('room').req, 5);
  assert.equal(x.last('room').req, undefined, 'the others get the plain roster update');
  assert.equal('req' in a.last('room'), false, 'no request id → none echoed');
  void b;

  // page: a fake WebSocket under the real Net
  const realWS = globalThis.WebSocket, realLoc = globalThis.location;
  const sockets = [];
  class FakeWS {
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); }
    send(s) { this.sent.push(JSON.parse(s)); }
    close() { if (this.readyState === 3) return; this.readyState = 3; setTimeout(() => this.onclose?.(), 0); }
    open() { this.readyState = 1; this.onopen?.(); }
    msg(m) { this.onmessage?.({ data: JSON.stringify(m) }); }
  }
  globalThis.WebSocket = FakeWS;
  globalThis.location = { protocol: 'http:', host: 'test' };
  try {
    const net = new Net();
    const rooms = [];
    net.on('room', (m) => { if (net.claims(m)) { net.settle(); rooms.push(m); } });
    // 1) cancelled while connecting: the connect rejects, a late hello is ignored, the socket is closed
    let att = net.startAttempt();
    const p1 = net.connect();
    const s1 = sockets.at(-1);
    assert.equal(net.cancelAttempt(), true);
    await assert.rejects(p1, /Cancelled/);
    assert.equal(net.isCurrent(att), false);
    s1.msg({ t: 'hello', id: '9', v: CLIENT_PROTOCOL, minV: CLIENT_PROTOCOL, now: 1 });
    assert.equal(net.id, null, 'late hello ignored');
    assert.equal(s1.readyState, 3);
    // 2) cancelled after the request went out: the late room never lands
    att = net.startAttempt();
    const p2 = net.connect();
    const s2 = sockets.at(-1);
    s2.open();
    s2.msg({ t: 'hello', id: '10', v: CLIENT_PROTOCOL, minV: CLIENT_PROTOCOL, now: 1 });
    await p2;
    assert.equal(net.request(att, { t: 'create', v: CLIENT_PROTOCOL }), true);
    assert.deepEqual(s2.sent.find((m) => m.t === 'create'), { t: 'create', v: CLIENT_PROTOCOL, req: att });
    net.cancelAttempt();
    s2.msg({ t: 'room', code: 'ABCD', req: att });
    assert.equal(rooms.length, 0, 'the answer to a cancelled attempt is dropped');
    assert.equal(net.request(att, { t: 'join' }), false, 'a cancelled attempt cannot send');
    // 3) one room request at a time: while the first is in flight a second Create / Join is refused (the
    // server could act on both, and the page would no longer know which room its socket is in)
    const a1 = net.startAttempt();
    const p3 = net.connect();
    const s3 = sockets.at(-1);
    s3.open();
    s3.msg({ t: 'hello', id: '11', v: CLIENT_PROTOCOL, minV: CLIENT_PROTOCOL, now: 1 });
    await p3;
    assert.equal(net.request(a1, { t: 'join', code: 'AAAA' }), true);
    assert.equal(net.busy, true);
    assert.equal(net.startAttempt(), 0, 'no second attempt while the first is in flight');
    assert.equal(net.request(a1, { t: 'join', code: 'BBBB' }), false, 'no second request for the same attempt');
    assert.deepEqual(s3.sent.filter((m) => m.t === 'join').map((m) => m.code), ['AAAA']);
    s3.msg({ t: 'room', code: 'XXXX' });
    assert.equal(rooms.length, 0, 'an unrelated snapshot is not the answer');
    s3.msg({ t: 'room', code: 'AAAA', req: a1 });
    assert.deepEqual(rooms.map((m) => m.code), ['AAAA']);
    assert.equal(net.busy, false);
    assert.equal(net.cancelAttempt(), false, 'nothing in flight once in a room');
    net.close();
    await new Promise((r) => setTimeout(r, 5));
  } finally {
    globalThis.WebSocket = realWS;
    globalThis.location = realLoc;
  }
  // the page cancels on leaving the Online screen and only accepts answers it claims
  const main = readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
  assert.match(main, /if \(name !== 'online' && name !== 'lobby'\) cancelOnlineAttempt\(\);/);
  assert.match(main, /net\.on\('room', \(m\) => \{\n(.*\n){2}\s+if \(!online\) \{\n\s+if \(!net\.claims\(m\)\) return;/);
  assert.match(main, /roomRequest\(r, \{ t: 'create', v: CLIENT_PROTOCOL/);
  assert.match(main, /roomRequest\(r, \{ t: 'join', v: CLIENT_PROTOCOL/);
  assert.match(main, /if \(net\.request\(r\.attempt, msg\)\) return;/);
});

// ---------------------------------------------------------------- scores

function scoreApi() {
  const data = {};
  const s = createScores({ get: async (k) => structuredClone(data[k]), put: async (k, v) => { data[k] = structuredClone(v); } });
  const get = (o) => s.handle('GET', '/api/top', new URLSearchParams(o), null);
  const post = (body) => s.handle('POST', '/api/score', null, body);
  return { s, data, get, post };
}
const P1 = 'player0001', P2 = 'player0002', P3 = 'player0003';

test('validBoard: every Adventure level 1..140, real daily dates and rush; nothing else', () => {
  for (let n = 1; n <= TOTAL_LEVELS; n++) assert.ok(validBoard('L' + n), 'L' + n);
  for (const b of ['L0', 'L01', 'L141', 'L200', 'L1000', 'L-1', 'L1.5', 'l5', 'L 5', 'D2026-13-01', 'D2026-02-29', 'D26-01-01', 'rushh', 'game', '', null, 5, {}]) {
    assert.equal(validBoard(b), false, String(b));
  }
  for (const b of ['D2026-11-18', 'D2028-02-29', 'rush']) assert.ok(validBoard(b), b);
});

test('score API: L100–L140 accepted on POST and GET; L141 rejected with 400 on both', async () => {
  const { get, post } = scoreApi();
  for (let n = 100; n <= 140; n++) {
    const [st, body] = await post({ board: 'L' + n, player: P1, name: 'Jo', time: 20 + n / 10, stars: 3 });
    assert.equal(st, 200, 'L' + n);
    assert.equal(body.me.rank, 1);
    const [gst, top] = await get({ board: 'L' + n });
    assert.equal(gst, 200);
    assert.equal(top.top[0].name, 'Jo');
  }
  const [pst, pbody] = await post({ board: 'L141', player: P1, name: 'Jo', time: 20, stars: 3 });
  assert.equal(pst, 400);
  assert.ok(pbody.error);
  const [gst, gbody] = await get({ board: 'L141' });
  assert.equal(gst, 400);
  assert.ok(gbody.error);
  // the whole-game board adds up all 41 levels
  const [, game] = await get({ board: 'game', player: P1 });
  assert.equal(game.me.levels, 41);
  assert.equal(game.me.stars, 123);
});

test('score API: bad board and bad player id → 4xx (never 200 with an error body)', async () => {
  const { get, post, s } = scoreApi();
  for (const board of ['L0', 'L141', 'X1', 'D2026-02-30', '../etc', 'b:game', '', ' ', 'game ']) {
    const [st, body] = await get({ board, player: P1 });
    assert.ok(st >= 400 && st < 500, `${JSON.stringify(board)} → ${st}`);
    assert.ok(body.error);
    const [pst] = await post({ board, player: P1, time: 10, stars: 1 });
    assert.ok(pst >= 400 && pst < 500, `POST ${board} → ${pst}`);
  }
  for (const player of ['short', 'UPPERCASE1', 'has space1', 'a'.repeat(33), 'émile0001', '<script>1']) {
    const [st, body] = await get({ board: 'L5', player });
    assert.equal(st, 400, `GET player ${player}`);
    assert.ok(body.error);
    const [pst] = await post({ board: 'L5', player, time: 10, stars: 1 });
    assert.equal(pst, 400, `POST player ${player}`);
  }
  for (const body of [null, undefined, {}, { board: 'L5' }, { player: P1 }, { board: 'L5', player: 12345678 }]) {
    assert.equal((await post(body))[0], 400, JSON.stringify(body));
  }
  // bad scores
  for (const bad of [{ time: 0.5, stars: 3 }, { time: 4000, stars: 3 }, { time: 10, stars: 0 }, { time: 10, stars: 4 }, { time: 'x', stars: 3 }]) {
    assert.equal((await post({ board: 'L5', player: P1, ...bad }))[0], 400, JSON.stringify(bad));
  }
  assert.equal((await post({ board: 'rush', player: P1, solved: 0, time: 30 }))[0], 400);
  assert.equal((await post({ board: 'rush', player: P1, solved: 3, time: 500 }))[0], 400);
  // malformed field types: 400 before anything is coerced. {"toString":1,"valueOf":1} makes String() /
  // Number() throw, which used to escape as an exception (Worker) or a non-JSON 404 (Node).
  const evil = JSON.parse('{"toString":1,"valueOf":1}');
  assert.throws(() => String(evil), TypeError, 'the payload really does throw when coerced');
  const ok = { board: 'L5', player: P1, name: 'Jo', time: 10, stars: 3 };
  const okRush = { board: 'rush', player: P1, name: 'Jo', time: 10, solved: 3 };
  for (const [base, field, v] of [
    [ok, 'name', evil], [ok, 'name', 12], [ok, 'name', ['Jo']], [ok, 'name', true],
    [ok, 'time', evil], [ok, 'time', '10'], [ok, 'time', null], [ok, 'time', [10]], [ok, 'time', undefined], [ok, 'time', true],
    [ok, 'stars', evil], [ok, 'stars', '3'], [ok, 'stars', [3]],
    [okRush, 'solved', evil], [okRush, 'solved', '3'], [okRush, 'time', evil],
    [ok, 'board', evil], [ok, 'player', evil],
  ]) {
    const body = { ...base, [field]: v };
    let res;
    await assert.doesNotReject(async () => { res = await post(body); }, `${field}=${JSON.stringify(v)}`);
    assert.equal(res[0], 400, `${field}=${JSON.stringify(v)}`);
    assert.match(res[1].error, /^bad (request|field)/);
  }
  for (const body of [[], [ok], 'L5', 42, true, evil]) assert.equal((await post(body))[0], 400, JSON.stringify(body));
  // well-formed bodies are still accepted (null name → Engineer)
  assert.equal((await post(ok))[0], 200);
  assert.equal((await post(okRush))[0], 200);
  assert.equal((await post({ ...ok, player: P2, name: null }))[1].me.name, 'Engineer');
  // methods and paths
  assert.equal((await s.handle('POST', '/api/top', new URLSearchParams(), {}))[0], 405);
  assert.equal((await s.handle('GET', '/api/score', new URLSearchParams(), null))[0], 405);
  assert.equal((await s.handle('GET', '/api/nope', new URLSearchParams(), null))[0], 404);
  // a GET without a player is fine
  assert.equal((await get({ board: 'L5' }))[0], 200);
});

test('score API: an absent board means the whole-game board; an explicit empty board is a 400 (GET and POST apart)', async () => {
  const { s, get, post } = scoreApi();
  assert.equal((await post({ board: 'L3', player: P1, name: 'Ann', time: 30, stars: 2 }))[0], 200);
  const top = (q) => s.handle('GET', '/api/top', new URLSearchParams(q), null);
  // absent GET: the default board, with and without a player
  for (const q of ['', `player=${P1}`]) {
    const [st, body] = await top(q);
    assert.equal(st, 200, `GET ?${q}`);
    assert.equal(body.board, 'game');
    assert.equal(body.top[0].name, 'Ann');
  }
  assert.equal((await top(`player=${P1}`))[1].me.levels, 1);
  // empty GET: `board=` (also `board` with no "=", and after a player) is a bad request, not the default
  for (const q of ['board=', 'board', `player=${P1}&board=`, `board=&player=${P1}`]) {
    const [st, body] = await top(q);
    assert.equal(st, 400, `GET ?${q}`);
    assert.equal(body.error, 'bad board');
  }
  assert.equal((await get({ board: '' }))[0], 400);
  // empty POST: board "" (or missing) is a 400 too, never a write to some default board
  for (const body of [{ board: '', player: P1, name: 'Ann', time: 10, stars: 3 }, { player: P1, name: 'Ann', time: 10, stars: 3 }]) {
    const [st, res] = await post(body);
    assert.equal(st, 400, JSON.stringify(body));
    assert.equal(res.error, 'bad request');
  }
  assert.equal((await top(`player=${P1}`))[1].me.levels, 1, 'nothing was written by the bad posts');
});

test('score API: valid submit and top still rank, keep best, rename, and fill the game and rush boards', async () => {
  const { get, post, data } = scoreApi();
  assert.deepEqual((await get({ board: 'L3' }))[1], { board: 'L3', top: [], me: null, count: 0 });
  await post({ board: 'L3', player: P1, name: 'Ann', time: 30, stars: 2 });
  await post({ board: 'L3', player: P2, name: 'Bob', time: 50, stars: 3 });
  const [st, r3] = await post({ board: 'L3', player: P3, name: '<b>Cat</b>', time: 20.04, stars: 2 });
  assert.equal(st, 200);
  // more stars first, then faster
  assert.deepEqual(r3.top.map((e) => [e.name, e.stars, e.time]), [['Bob', 3, 50], ['bCat/b', 2, 20], ['Ann', 2, 30]]);
  assert.equal(r3.me.rank, 2);
  assert.equal(r3.count, 3);
  assert.equal(r3.top[0].player, undefined, 'player ids are never published');

  // a worse score keeps the best, but a new name sticks; a better score replaces it
  let [, r] = await post({ board: 'L3', player: P1, name: 'Annie', time: 90, stars: 1 });
  assert.deepEqual([r.me.name, r.me.time, r.me.stars, r.me.rank], ['Annie', 30, 2, 3]);
  [, r] = await post({ board: 'L3', player: P1, name: 'Annie', time: 10, stars: 3 });
  assert.deepEqual([r.me.rank, r.me.time], [1, 10]);
  assert.equal(r.count, 3);

  // top shows at most 10, keeps 100
  for (let i = 0; i < 120; i++) await post({ board: 'L7', player: 'bulk' + String(i).padStart(6, '0'), name: 'P' + i, time: 10 + i, stars: 3 });
  const [, l7] = await get({ board: 'L7', player: 'bulk000005' });
  assert.equal(l7.top.length, 10);
  assert.equal(l7.count, 100);
  assert.equal(l7.me.rank, 6);
  assert.equal(data['b:L7'].length, 100);

  // whole game: stars then total time
  const [, game] = await get({ board: 'game', player: P1 });
  assert.equal(game.me.levels, 1);
  assert.equal(game.me.stars, 3);
  // rush: most solved first
  await post({ board: 'rush', player: P1, name: 'Ann', solved: 5, time: 100 });
  const [, rush] = await post({ board: 'rush', player: P2, name: 'Bob', solved: 7, time: 119 });
  assert.deepEqual(rush.top.map((e) => [e.name, e.solved]), [['Bob', 7], ['Ann', 5]]);
  // daily
  // (today's UTC date: Daily boards only take submits within a day of the server's date, see batch-c C3)
  assert.equal((await post({ board: 'D' + new Date().toISOString().slice(0, 10), player: P1, name: 'Ann', time: 33, stars: 3 }))[0], 200);
});
