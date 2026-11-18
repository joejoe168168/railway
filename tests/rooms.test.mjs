// Focused unit tests for the online room protocol and the score API (no browser, no server).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRooms, cleanAvatar, COUNTDOWN_MS, PROTOCOL_VERSION as V } from '../rooms.js';
import { createScores } from '../scores.js';
import { generateLevel, campaignParams, randomParams, simulate } from '../public/js/level.js';
import { expectedTravelMs } from './expected-travel.mjs';
import { AVATARS, DEFAULT_AVATAR, avatarIcon, avatarOf, hasAvatar, upgradeSave } from '../public/js/progress.js';

function harness(opts = {}) {
  let t = 1_000_000;
  const rooms = createRooms({ now: () => t, ...opts });
  const mk = () => {
    const inbox = [];
    const c = rooms.open({ send: (s) => inbox.push(JSON.parse(s)) });
    const say = (m) => rooms.message(c, typeof m === 'string' ? m : JSON.stringify(m));
    const last = (type) => [...inbox].reverse().find((m) => m.t === type);
    return { c, inbox, say, last };
  };
  return { rooms, mk, tick: (ms) => { t += ms; }, now: () => t };
}

test('malformed or wrong-shape messages never throw', () => {
  const { rooms, mk } = harness();
  const a = mk();
  for (const raw of ['null', '1', '"x"', '[]', '{}', '{"t":5}', '{"t":"nope"}', '{"t":"join","code":{}}', '{"t":"run","choices":"SSS"}',
    '{"t":"settings","pick":null}', '{"t":"arrived"}', '{"t":"progress","filled":{}}', 'not json', 'x'.repeat(5000)]) {
    assert.doesNotThrow(() => a.say(raw));
  }
  assert.doesNotThrow(() => rooms.message(a.c, undefined));
  assert.doesNotThrow(() => rooms.message(null, '{"t":"create"}'));
  a.say({ t: 'create', v: V, name: { evil: 1 }, avatar: '<img>' });
  const room = a.last('room');
  assert.equal(room.players[0].name, 'Player');
  assert.equal(room.players[0].avatar, null);
});

test('rounds carry a server startAt; wins need a real run, server time and the right round', () => {
  const { mk, tick, now } = harness();
  const a = mk(), b = mk();
  a.say({ t: 'create', v: V, name: 'Ann', avatar: 'fox' });
  const code = a.last('room').code;
  b.say({ t: 'join', v: V, code, name: 'Bob', avatar: '🦊' });
  assert.deepEqual(a.last('room').players.map((p) => p.avatar), ['fox', '🦊']);

  a.say({ t: 'settings', pick: { type: 'level', level: 140 } });
  assert.deepEqual(a.last('room').pick, { type: 'level', level: 140 });
  a.say({ t: 'start' });
  const round = b.last('round');
  assert.equal(round.level, 140);
  assert.equal(round.startAt, now() + COUNTDOWN_MS);
  assert.ok(Array.isArray(round.standings));
  const level = generateLevel(campaignParams(140));

  // too early, no run, wrong round, run that crashes
  b.say({ t: 'run', choices: level.solution, round: 1 });
  assert.equal(b.last('rejected').reason, 'too-early');
  tick(COUNTDOWN_MS);
  b.say({ t: 'arrived', round: 1, time: 0.1 });
  assert.equal(b.last('rejected').reason, 'no-run');
  const wrong = level.solution.map((c) => (c === 'S' ? 'L' : 'S'));
  b.say({ t: 'run', choices: wrong, round: 1 });
  b.say({ t: 'arrived', round: 1 });
  assert.equal(b.last('rejected').reason, 'run-does-not-reach');

  // a real run, but "arrived" straight away is impossible: the train must drive the whole route
  const travel = expectedTravelMs(simulate(level, level.solution).steps); // independent of the server's helper
  b.say({ t: 'run', choices: level.solution, round: 1 });
  assert.equal(a.last('run').id, b.c.id);
  b.say({ t: 'arrived', round: 1, time: 0.01 });
  assert.deepEqual(b.last('rejected'), { t: 'rejected', what: 'arrived', reason: 'too-fast', waitMs: travel });
  assert.equal(a.last('roundOver'), undefined);

  tick(travel - 1);
  b.say({ t: 'arrived', round: 1 });
  assert.equal(b.last('rejected').waitMs, 1, 'one millisecond short of the drive time');
  tick(1);
  b.say({ t: 'arrived', round: 2 });
  assert.equal(b.last('rejected').reason, 'wrong-round');
  b.say({ t: 'arrived', round: 1, time: 0.01 });
  const over = a.last('roundOver');
  assert.equal(over.winnerId, b.c.id);
  assert.equal(over.winnerAvatar, '🦊');
  assert.equal(over.time, Math.round(travel / 100) / 10, 'server time since startAt, not the client time');
  assert.equal(over.standings[0].id, b.c.id);

  // nothing more counts once the round is over, and run/progress are refused outside play
  a.say({ t: 'arrived', round: 1 });
  assert.equal(a.last('roundOver').winnerId, b.c.id);
  a.say({ t: 'run', choices: ['S'] });
  assert.equal(a.last('rejected').reason, 'not-playing');

  // next round plays level 1 (wraps after 140)
  a.say({ t: 'next' });
  assert.equal(b.last('round').level, 1);
});

test('host leaving between rounds hands over a full snapshot with the last result', () => {
  const { mk, tick } = harness();
  const a = mk(), b = mk();
  a.say({ t: 'create', v: V, name: 'Ann' });
  b.say({ t: 'join', v: V, code: a.last('room').code, name: 'Bob' });
  a.say({ t: 'start' });
  const r = a.last('round');
  const level = generateLevel(randomParams(r.difficulty, r.seed));
  tick(COUNTDOWN_MS + 5000);
  a.say({ t: 'run', choices: level.solution, round: 1 });
  tick(expectedTravelMs(simulate(level, level.solution).steps));
  a.say({ t: 'arrived', round: 1 });
  a.say({ t: 'leave' });
  const snap = b.last('room');
  assert.equal(snap.hostId, b.c.id);
  assert.equal(snap.state, 'roundOver');
  assert.equal(snap.last.winnerName, 'Ann');
  b.say({ t: 'next' });
  assert.equal(b.last('round').round, 2);
});

test('traffic limits: flooding is dropped, relayed runs are capped per round', () => {
  const { mk, tick } = harness();
  const a = mk(), b = mk();
  a.say({ t: 'create', v: V });
  b.say({ t: 'join', v: V, code: a.last('room').code });
  a.say({ t: 'start' });
  tick(COUNTDOWN_MS + 10000); // refill the bucket
  const before = b.inbox.length;
  for (let i = 0; i < 200; i++) a.say({ t: 'run', choices: ['S'], round: 1 });
  const relayed = b.inbox.slice(before).filter((m) => m.t === 'run').length;
  assert.ok(relayed <= 20, `relayed ${relayed} runs`);
  const pongsBefore = a.inbox.filter((m) => m.t === 'pong').length;
  for (let i = 0; i < 100; i++) a.say({ t: 'ping' });
  assert.equal(a.inbox.filter((m) => m.t === 'pong').length, pongsBefore, 'bucket is empty after the flood');
});

test('Node server: junk, binary and oversized frames do not crash it; score API statuses over HTTP', { timeout: 30000 }, async () => {
  const { spawn } = await import('node:child_process');
  const { default: WebSocket } = await import('ws');
  const { tmpdir } = await import('node:os');
  const PORT = 4100 + Math.floor(Math.random() * 500);
  const server = spawn(process.execPath, ['server.js'], { cwd: new URL('..', import.meta.url), env: { ...process.env, PORT: String(PORT), SCORES_FILE: `${tmpdir()}/rq-rooms-test-scores.json` }, stdio: 'pipe' });
  try {
    await new Promise((ok, bad) => { server.stdout.on('data', (d) => String(d).includes('running') && ok()); server.on('exit', bad); });
    const open = () => new Promise((ok) => {
      const w = new WebSocket(`ws://localhost:${PORT}/ws`);
      const inbox = [];
      w.on('message', (d) => inbox.push(JSON.parse(d)));
      w.on('open', () => ok({ w, inbox }));
    });
    const a = await open();
    for (const s of ['null', '[]', '{"t":7}', '{"t":"join","code":[1]}', 'nope']) a.w.send(s);
    a.w.send(Buffer.from([1, 2, 3]), { binary: true });
    const big = await open();
    const closed = new Promise((ok) => big.w.on('close', ok));
    big.w.send('x'.repeat(9000));
    await closed;
    a.w.send(JSON.stringify({ t: 'create', v: V, name: 'Ann', avatar: 'owl' }));
    await new Promise((r) => setTimeout(r, 300));
    const room = a.inbox.find((m) => m.t === 'room');
    assert.equal(room.players[0].avatar, 'owl');
    const status = async (q) => (await fetch(`http://localhost:${PORT}/api/top?${q}`)).status;
    assert.equal(await status('board=L140'), 200);
    assert.equal(await status('board=L141'), 400);
    assert.equal(await status('board=game&player=x'), 400);
    a.w.close();
    assert.equal(server.exitCode, null, 'server still running');
  } finally {
    server.kill();
  }
});

test('score API: Adventure levels up to 140, 4xx for bad boards and player ids', async () => {
  const data = {};
  const s = createScores({ get: async (k) => data[k], put: async (k, v) => { data[k] = v; } });
  const q = (o) => new URLSearchParams(o);
  for (const board of ['L100', 'L131', 'L140']) {
    const [st] = await s.handle('POST', '/api/score', null, { board, player: 'abcdefgh12', name: 'Jo', time: 12.3, stars: 3 });
    assert.equal(st, 200, board);
  }
  for (const board of ['L0', 'L141', 'L999', 'Lx', 'D2026-02-30', 'nope']) {
    const [st, body] = await s.handle('GET', '/api/top', q({ board }), null);
    assert.equal(st, 400, board);
    assert.ok(body.error);
  }
  assert.equal((await s.handle('GET', '/api/top', q({ board: 'L140', player: 'abcdefgh12' }), null))[1].me.rank, 1);
  assert.equal((await s.handle('GET', '/api/top', q({ board: 'game', player: 'BAD!' }), null))[0], 400);
  assert.equal((await s.handle('POST', '/api/score', null, { board: 'L5', player: 'short', time: 5, stars: 1 }))[0], 400);
  assert.equal((await s.handle('POST', '/api/top', null, {}))[0], 405);
});

test('avatars: presets pass the server filter, persist in the save, and update mid-lobby via profile', () => {
  // every preset id survives rooms.js cleanAvatar, ids are unique, and each maps back to its picture
  assert.equal(new Set(AVATARS.map((a) => a.id)).size, AVATARS.length);
  for (const a of AVATARS) { assert.equal(cleanAvatar(a.id), a.id); assert.equal(avatarIcon(a.id), a.icon); }
  assert.equal(avatarIcon(null), null);
  assert.equal(avatarIcon('some-new-id'), null); // unknown id from a newer client → colour dot
  assert.equal(avatarIcon('🦊'), '🦊'); // emoji from another client is drawn as-is

  // save: default, kept when valid, replaced when junk; locked engine avatars fall back to the default
  const fresh = upgradeSave({ stars: {} }, {});
  assert.equal(fresh.avatar, DEFAULT_AVATAR);
  assert.ok(hasAvatar(fresh, DEFAULT_AVATAR));
  assert.equal(upgradeSave({ stars: {} }, { avatar: 'owl' }).avatar, 'owl');
  assert.equal(upgradeSave({ stars: {} }, { avatar: '<b>' }).avatar, DEFAULT_AVATAR);
  const locked = upgradeSave({ stars: {} }, { avatar: 'engine-bullet' });
  assert.equal(hasAvatar(locked, 'engine-bullet'), false);
  assert.equal(avatarOf(locked), DEFAULT_AVATAR);

  // protocol: avatar on create/join, profile changes broadcast, a client without avatar stays null
  const { mk } = harness();
  const a = mk(), b = mk(), c = mk();
  a.say({ t: 'create', v: V, name: 'Ann', avatar: 'engine-steam' });
  const code = a.last('room').code;
  b.say({ t: 'join', v: V, code, name: 'Bob', avatar: 'panda' });
  c.say({ t: 'join', v: V, code, name: 'Old' }); // a client may send no avatar
  assert.deepEqual(a.last('room').players.map((p) => p.avatar), ['engine-steam', 'panda', null]);
  b.say({ t: 'profile', avatar: 'unicorn' });
  for (const x of [a, b, c]) assert.deepEqual(x.last('room').players.map((p) => p.avatar), ['engine-steam', 'unicorn', null]);
  assert.equal(a.last('room').players[1].name, 'Bob'); // profile without a name keeps the name
  a.say({ t: 'start' });
  assert.deepEqual(c.last('round').standings.map((r) => r.avatar).sort(), ['engine-steam', 'unicorn', null].sort());
});
