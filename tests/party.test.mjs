// Party mode (live rooms) and score API: unit tests against rooms.js / scores.js with a fake clock.
// No browser, no network. The WebSocket-level smoke test against server.js is in party-smoke.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRooms, cleanPick, minRunMs, COUNTDOWN_MS, MAX_PLAYERS, MAX_MESSAGE_CHARS, MAX_RELAYED_RUNS } from '../rooms.js';
import { createScores, validBoard } from '../scores.js';
import { generateLevel, campaignParams, randomParams, simulate, TOTAL_LEVELS } from '../public/js/level.js';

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
    return { c, inbox, closed, say, last, all };
  };
  return { rooms, mk, tick: (ms) => { t += ms; }, now: () => t };
}

/** The level the server builds for a `round` message. */
const levelFor = (round) => generateLevel(round.level ? campaignParams(round.level) : randomParams(round.difficulty, round.seed));

/** Room with a host and `n - 1` guests (names A, B, C, ...). */
function party(n = 2, opts = {}) {
  const h = harness(opts);
  const ps = Array.from({ length: n }, () => h.mk());
  ps[0].say({ t: 'create', name: 'A', avatar: 'fox' });
  const code = ps[0].last('room').code;
  ps.slice(1).forEach((p, i) => p.say({ t: 'join', code, name: String.fromCharCode(66 + i), avatar: 'owl' }));
  return { ...h, ps, code };
}

/** Send a winning run, wait the drive time and arrive. Returns the roundOver the winner got. */
function win(h, p, round) {
  const lvl = levelFor(round);
  p.say({ t: 'run', choices: lvl.solution, round: round.round });
  h.tick(10_000);
  p.say({ t: 'arrived', round: round.round });
  return p.last('roundOver');
}

// ---------------------------------------------------------------- create / join

test('create gives a 4-letter code; join by code is case/space tolerant; bad or unknown codes get an error', () => {
  const { mk, rooms } = harness();
  const a = mk(), b = mk(), c = mk(), d = mk();
  assert.equal(a.last('hello').id, a.c.id);
  assert.ok(Number.isFinite(a.last('hello').now));
  a.say({ t: 'create', name: '  Ann  ', avatar: 'fox' });
  const room = a.last('room');
  assert.match(room.code, /^[A-HJ-NP-Z]{4}$/, 'no I or O in codes');
  assert.equal(room.hostId, a.c.id);
  assert.equal(room.state, 'lobby');
  assert.equal(room.maxPlayers, MAX_PLAYERS);
  assert.deepEqual(room.pick, { type: 'random' });
  assert.equal(room.players[0].name, 'Ann');
  assert.ok(rooms._rooms.has(room.code));

  b.say({ t: 'join', code: ` ${room.code.toLowerCase()} `, name: 'Bob' });
  const snap = a.last('room');
  assert.deepEqual(snap.players.map((p) => p.name), ['Ann', 'Bob']);
  assert.notEqual(snap.players[0].color, snap.players[1].color, 'each player gets their own colour');
  assert.deepEqual(b.last('room').players, snap.players, 'everyone gets the same snapshot');

  for (const code of ['ZZZZ', 'AB', 'ABCDE', '1234', 42, null]) {
    const before = c.all('error').length;
    c.say({ t: 'join', code, name: 'Cat' });
    assert.equal(c.all('error').length, before + 1, `code ${JSON.stringify(code)}`);
  }
  assert.equal(c.last('room'), undefined, 'never joined anything');

  // joining the room you are already in just re-sends the snapshot (no duplicate player)
  b.say({ t: 'join', code: room.code });
  assert.equal(b.last('room').players.length, 2);

  // creating a new room leaves the old one (and hands it over)
  d.say({ t: 'join', code: room.code, name: 'Dan' });
  a.say({ t: 'create', name: 'Ann' });
  assert.notEqual(a.last('room').code, room.code);
  assert.equal(b.last('room').hostId, b.c.id);
  assert.deepEqual(b.last('room').players.map((p) => p.name), ['Bob', 'Dan']);
});

test('a room holds at most MAX_PLAYERS; the extra player gets "Room is full"', () => {
  const { ps, mk, code } = party(MAX_PLAYERS);
  assert.equal(ps[0].last('room').players.length, MAX_PLAYERS);
  assert.equal(new Set(ps[0].last('room').players.map((p) => p.color)).size, MAX_PLAYERS);
  const e = mk();
  e.say({ t: 'join', code, name: 'Eve' });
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
  // NET_STEP_MS × 3 in the client must equal the server countdown, or early runs get "too-early"
  const main = readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
  assert.equal(Number(main.match(/const NET_STEP_MS = (\d+);/)[1]) * 3, COUNTDOWN_MS);
});

test('pick random: a fresh seed at the room difficulty each round; the server level is what clients build', () => {
  const { ps, tick } = party(2, { minRunFactor: 0 });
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
  const { ps, tick } = party(2, { minRunFactor: 0 });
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

  // before startAt: runs are refused, so an arrival has no run behind it
  b.say({ t: 'run', choices: lvl.solution, round: 1 });
  assert.deepEqual(b.last('rejected'), { t: 'rejected', what: 'run', reason: 'too-early' });
  b.say({ t: 'arrived', round: 1 });
  assert.equal(b.last('rejected').reason, 'no-run');
  tick(COUNTDOWN_MS);

  // no run this round
  c.say({ t: 'arrived', round: 1, time: 0.5 });
  assert.equal(c.last('rejected').reason, 'no-run');
  // wrong / missing round
  c.say({ t: 'arrived', round: 2 });
  assert.equal(c.last('rejected').reason, 'wrong-round');
  c.say({ t: 'arrived' });
  assert.equal(c.last('rejected').reason, 'wrong-round');
  c.say({ t: 'run', choices: lvl.solution, round: 7 });
  assert.equal(c.last('rejected').reason, 'wrong-round');
  // bad choices
  c.say({ t: 'run', choices: 'SLR', round: 1 });
  assert.equal(c.last('rejected').reason, 'bad-choices');
  c.say({ t: 'run', choices: Array(65).fill('S'), round: 1 });
  assert.equal(c.last('rejected').reason, 'bad-choices');

  // a run that does not reach the station
  const wrong = lvl.solution.map((x) => (x === 'S' ? 'L' : 'S'));
  assert.notEqual(simulate(lvl, wrong).result, 'win');
  c.say({ t: 'run', choices: wrong, round: 1 });
  c.say({ t: 'arrived', round: 1 });
  assert.equal(c.last('rejected').reason, 'run-does-not-reach');

  // a real run: arrival is checked against the ideal drive time (× 0.6), to the millisecond
  const sim = simulate(lvl, lvl.solution);
  assert.equal(sim.result, 'win');
  const min = minRunMs(sim.steps, 0.6);
  assert.ok(min > 500, `drive time ${min} ms`);
  b.say({ t: 'run', choices: lvl.solution, round: 1 });
  tick(Math.floor(min) - 1);
  b.say({ t: 'arrived', round: 1, time: 0.01 });
  assert.equal(b.last('rejected').reason, 'too-fast');
  assert.equal(a.last('roundOver'), undefined);

  // the server clock going backwards (or a run stamped in the future) can never give an arrival before startAt
  c.say({ t: 'run', choices: lvl.solution, round: 1 });
  tick(-(now() - r.startAt) - 1);
  c.say({ t: 'arrived', round: 1 });
  assert.equal(c.last('rejected').reason, 'too-early');

  tick(Math.ceil(min) + 50);
  const t0 = now();
  b.say({ t: 'arrived', round: 1, time: 0.01 });
  const over = a.last('roundOver');
  assert.equal(over.winnerId, b.c.id);
  assert.equal(over.winnerName, 'B');
  assert.equal(over.time, Math.round((t0 - r.startAt) / 100) / 10, 'server time since startAt');
  assert.equal(over.level, 10);
  assert.equal(over.final, false);
  for (const p of ps) assert.deepEqual(p.last('roundOver'), over);

  // a later (also valid) arrival does not win or score
  tick(5000);
  c.say({ t: 'run', choices: lvl.solution, round: 1 });
  assert.equal(c.last('rejected').reason, 'not-playing');
  c.say({ t: 'arrived', round: 1 });
  assert.equal(a.all('roundOver').length, 1);
  assert.equal(a.last('room').state, 'playing', 'room snapshot was not re-sent');
});

test('runs after the relay cap are still checked, so a late correct run can win', () => {
  const { ps, tick } = party(2);
  const [a, b] = ps;
  a.say({ t: 'start' });
  const r = a.last('round');
  const lvl = levelFor(r);
  tick(COUNTDOWN_MS + 60_000); // full token bucket
  const before = a.all('run').length;
  for (let i = 0; i < MAX_RELAYED_RUNS + 5; i++) { b.say({ t: 'run', choices: ['S'], round: 1 }); tick(100); }
  assert.equal(a.all('run').length - before, MAX_RELAYED_RUNS, 'relay stops at the cap');
  b.say({ t: 'run', choices: lvl.solution, round: 1 });
  assert.equal(a.all('run').length - before, MAX_RELAYED_RUNS, 'still not relayed');
  tick(10_000);
  b.say({ t: 'arrived', round: 1 });
  assert.equal(a.last('roundOver').winnerId, b.c.id);
});

// ---------------------------------------------------------------- standings

test('standings: progress and runs update the live board; a valid win scores and ranks first; ties share a rank', () => {
  const { ps, tick } = party(3, { minRunFactor: 0 });
  const [a, b, c] = ps;
  a.say({ t: 'settings', rounds: 3, pick: { type: 'level', level: 20 } });
  a.say({ t: 'start' });
  let r = a.last('round');
  tick(COUNTDOWN_MS);

  // progress is relayed to the others (not back to the sender), clamped and filtered
  c.say({ t: 'progress', filled: 2, total: 5, status: 'build' });
  assert.deepEqual(a.last('progress'), { t: 'progress', id: c.c.id, filled: 2, total: 5, status: 'build' });
  assert.equal(c.last('progress'), undefined);
  c.say({ t: 'progress', filled: 999, total: -1, status: '<script>' });
  assert.deepEqual(b.last('progress'), { t: 'progress', id: c.c.id, filled: 0, total: 5, status: '' });
  c.say({ t: 'progress', filled: 1, total: 5, status: 'build' });

  // a run broadcasts standings to everyone (including the runner)
  const lvl = levelFor(r);
  const wrong = lvl.solution.map((x) => (x === 'S' ? 'L' : 'S'));
  assert.ok(wrong.length >= 2, 'level 20 has at least 2 gaps');
  a.say({ t: 'run', choices: wrong, round: 1 });
  const st = a.last('standings');
  assert.equal(st.round, 1);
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
  const { ps, tick, rooms, code } = party(3, { minRunFactor: 0 });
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
  const { ps, tick } = party(2, { minRunFactor: 0 });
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
  const { ps, rooms } = party(2);
  const [a] = ps;
  const before = JSON.stringify(a.last('room'));
  const junk = ['', ' ', 'null', 'true', '0', '"create"', '[]', '[{"t":"create"}]', '{', '{"t":null}', '{"t":["start"]}', '{"t":"__proto__"}',
    '{"t":"constructor"}', '{"t":"toString"}', '{"__proto__":{"t":"start"}}', '{"t":"settings","rounds":"5","difficulty":["hard"],"pick":{"type":"level","level":{"valueOf":3}}}',
    '{"t":"profile","name":12,"avatar":{"x":1}}', '{"t":"progress","filled":"3","status":5}', '{"t":"ping","c":"x"}', '{"t":"run","choices":[{},[],null,7]}',
    '{"t":"join","code":"' + 'A'.repeat(100) + '"}', '\u0000\u0001', '{"t":"start"}\n{"t":"start"}'];
  for (const raw of junk) assert.doesNotThrow(() => a.say(raw), raw);
  for (const v of [undefined, null, 42, {}, Buffer.from('{"t":"start"}'), ['{"t":"start"}']]) assert.doesNotThrow(() => rooms.message(a.c, v));
  for (const c of [undefined, null, {}, { id: 'x' }]) assert.doesNotThrow(() => rooms.message(c, '{"t":"start"}'));
  assert.doesNotThrow(() => rooms.close(undefined));
  assert.doesNotThrow(() => rooms.close({}));
  // the profile with junk name/avatar keeps the old name, drops the avatar; nothing else moved
  const after = a.last('room');
  assert.equal(after.state, 'lobby');
  assert.equal(after.players[0].name, 'A');
  assert.deepEqual(JSON.parse(before).players.map((p) => p.id), after.players.map((p) => p.id));
  assert.equal(a.last('pong').c, null);

  // a socket that throws on send does not break the others
  const { mk } = harness();
  const h = mk();
  h.say({ t: 'create' });
  const bad = rooms.open({ send: () => { throw new Error('closed'); } });
  assert.doesNotThrow(() => rooms.message(bad, JSON.stringify({ t: 'join', code: ps[0].last('room').code })));
  assert.doesNotThrow(() => a.say({ t: 'settings', rounds: 3 }));
  assert.equal(a.last('room').rounds, 3);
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
  assert.deepEqual(a.last('rejected'), { t: 'rejected', what: 'run', reason: 'not-playing' });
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
  for (const board of ['L0', 'L141', 'X1', 'D2026-02-30', '../etc', 'b:game', '']) {
    const [st, body] = await get({ board, player: P1 });
    if (board === '') { assert.equal(st, 200, 'missing board → whole-game board'); continue; }
    assert.ok(st >= 400 && st < 500, `${board} → ${st}`);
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
  // methods and paths
  assert.equal((await s.handle('POST', '/api/top', new URLSearchParams(), {}))[0], 405);
  assert.equal((await s.handle('GET', '/api/score', new URLSearchParams(), null))[0], 405);
  assert.equal((await s.handle('GET', '/api/nope', new URLSearchParams(), null))[0], 404);
  // a GET without a player is fine
  assert.equal((await get({ board: 'L5' }))[0], 200);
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
  assert.equal((await post({ board: 'D2026-11-18', player: P1, name: 'Ann', time: 33, stars: 3 }))[0], 200);
});
