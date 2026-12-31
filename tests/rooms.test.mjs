// Focused unit tests for the online room protocol and the score API (no browser, no server).
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createRooms, cleanAvatar, COUNTDOWN_MS, MAX_FRAME_BYTES, MAX_MESSAGE_CHARS, MISS_COST, RATE, PROTOCOL_VERSION as V } from '../rooms.js';
import { createScores } from '../scores.js';
import { generateLevel, campaignParams, randomParams, simulate } from '../public/js/level.js';
import { expectedTravelMs } from './expected-travel.mjs';
import { AVATARS, DEFAULT_AVATAR, avatarIcon, avatarOf, hasAvatar, upgradeSave } from '../public/js/progress.js';
import { cleanAvatar as sharedCleanAvatar, isEmojiAvatar, AVATAR_ID } from '../public/js/avatar.js';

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
    '{"t":"settings","pick":null}', '{"t":"arrived"}', '{"t":"progress","filled":{}}', 'not json']) {
    assert.doesNotThrow(() => a.say(raw));
  }
  // too-big and non-text frames close that socket (1009 / 1003) instead of throwing
  const z = mk();
  assert.doesNotThrow(() => z.say('x'.repeat(5000)));
  assert.doesNotThrow(() => rooms.message(mk().c, undefined));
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

  a.say({ t: 'settings', pick: { type: 'level', level: 160 } });
  assert.deepEqual(a.last('room').pick, { type: 'level', level: 160 });
  a.say({ t: 'start' });
  const round = b.last('round');
  assert.equal(round.level, 160);
  assert.equal(round.startAt, now() + COUNTDOWN_MS);
  assert.ok(Array.isArray(round.standings));
  const level = generateLevel(campaignParams(160));

  // too early (with the server's eligible launch time), no run, wrong round, run that crashes
  const id = round.roundId;
  b.say({ t: 'run', roundId: id, attempt: 1, choices: level.solution });
  assert.deepEqual([b.last('rejected').reason, b.last('rejected').startAt, b.last('rejected').waitMs], ['too-early', round.startAt, COUNTDOWN_MS]);
  tick(COUNTDOWN_MS);
  b.say({ t: 'arrived', roundId: id, attempt: 1, time: 0.1 });
  assert.equal(b.last('rejected').reason, 'no-run');
  const wrong = level.solution.map((c) => (c === 'S' ? 'L' : 'S'));
  b.say({ t: 'run', roundId: id, attempt: 1, choices: wrong });
  b.say({ t: 'arrived', roundId: id, attempt: 1 });
  assert.equal(b.last('rejected').reason, 'run-does-not-reach');

  // a real run, but "arrived" straight away is impossible: the train must drive the whole route
  const travel = expectedTravelMs(simulate(level, level.solution).steps); // independent of the server's helper
  const at = now();
  b.say({ t: 'run', roundId: id, attempt: 2, choices: level.solution });
  assert.equal(a.last('run').id, b.c.id);
  assert.equal(b.last('runAck').eligibleAt, at + travel);
  b.say({ t: 'arrived', roundId: id, attempt: 2, time: 0.01 });
  assert.deepEqual(b.last('rejected'), { t: 'rejected', what: 'arrived', reason: 'too-fast', roundId: id, attempt: 2, eligibleAt: at + travel, waitMs: travel });
  assert.equal(a.last('roundOver'), undefined);

  tick(travel - 1);
  b.say({ t: 'arrived', roundId: id, attempt: 2 });
  assert.equal(b.last('rejected').waitMs, 1, 'one millisecond short of the drive time');
  tick(1);
  b.say({ t: 'arrived', roundId: 'zz-1', attempt: 2 });
  assert.equal(b.last('rejected').reason, 'wrong-round');
  b.say({ t: 'arrived', roundId: id, attempt: 1 });
  assert.equal(b.last('rejected').reason, 'stale-attempt', 'the crashed launch is not the accepted one');
  b.say({ t: 'arrived', roundId: id, attempt: 2, time: 0.01 });
  const over = a.last('roundOver');
  assert.equal(over.winnerId, b.c.id);
  assert.equal(over.winnerAvatar, '🦊');
  assert.equal(over.time, Math.round(travel / 100) / 10, 'server time since startAt, not the client time');
  assert.equal(over.standings[0].id, b.c.id);

  // nothing more counts once the round is over, and run/progress are refused outside play
  a.say({ t: 'arrived', roundId: id, attempt: 1 });
  assert.equal(a.last('roundOver').winnerId, b.c.id);
  a.say({ t: 'run', roundId: id, attempt: 1, choices: ['S'] });
  assert.equal(a.last('rejected').reason, 'not-playing');

  // next round plays level 1 (wraps after 160)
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
  a.say({ t: 'run', roundId: r.roundId, attempt: 1, choices: level.solution });
  tick(expectedTravelMs(simulate(level, level.solution).steps));
  a.say({ t: 'arrived', roundId: r.roundId, attempt: 1 });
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
  const roundId = a.last('round').roundId;
  tick(COUNTDOWN_MS + 10000); // refill the bucket
  const before = b.inbox.length;
  for (let i = 0; i < 200; i++) a.say({ t: 'run', roundId, attempt: i + 1, choices: ['S'] });
  const relayed = b.inbox.slice(before).filter((m) => m.t === 'run').length;
  assert.ok(relayed <= 20, `relayed ${relayed} runs`);
  const pongsBefore = a.inbox.filter((m) => m.t === 'pong').length;
  for (let i = 0; i < 100; i++) a.say({ t: 'ping' });
  assert.equal(a.inbox.filter((m) => m.t === 'pong').length, pongsBefore, 'bucket is empty after the flood');
});

test('Node server: junk, binary and oversized frames do not crash it; score API statuses over HTTP', { timeout: 30000 }, async (t) => {
  const { spawn } = await import('node:child_process');
  const { default: WebSocket } = await import('ws');
  const { tmpdir } = await import('node:os');
  const PORT = 4100 + Math.floor(Math.random() * 500);
  const server = spawn(process.execPath, ['server.js'], { cwd: new URL('..', import.meta.url), env: { ...process.env, PORT: String(PORT), SCORES_FILE: `${tmpdir()}/rq-rooms-test-scores.json` }, stdio: 'pipe' });
  // a test that times out never reaches its `finally`: kill the server from the test's after hook and on exit too
  const kill = () => { if (server.exitCode === null && !server.signalCode) server.kill(); };
  t.after(kill);
  process.once('exit', kill);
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
    const closeOf = (c) => new Promise((ok) => c.w.on('close', (code) => ok(code)));
    // binary frames are no longer silently dropped (outside the flood budget): the socket is closed with 1003
    const bin = await open();
    bin.w.send(JSON.stringify({ t: 'create', v: V, name: 'Bin' }));
    const binClosed = closeOf(bin);
    bin.w.send(Buffer.from([1, 2, 3]), { binary: true });
    assert.equal(await binClosed, 1003);
    // frames over MAX_FRAME_BYTES: 1009 (ws maxPayload), also when the characters are multi-byte
    for (const s of ['x'.repeat(MAX_FRAME_BYTES + 1), '€'.repeat(Math.ceil(MAX_FRAME_BYTES / 3) + 1)]) {
      const big = await open();
      const closed = closeOf(big);
      big.w.send(s);
      assert.equal(await closed, 1009);
    }
    a.w.send(JSON.stringify({ t: 'create', v: V, name: 'Ann', avatar: 'owl' }));
    await new Promise((r) => setTimeout(r, 300));
    const room = a.inbox.find((m) => m.t === 'room');
    assert.equal(room.players[0].avatar, 'owl');
    const status = async (q) => (await fetch(`http://localhost:${PORT}/api/top?${q}`)).status;
    assert.equal(await status('board=L160'), 200);
    assert.equal(await status('board=L161'), 400);
    assert.equal(await status('board=game&player=x'), 400);
    // absent board → the whole-game board; an explicit empty board → 400 (it used to fall back to the default)
    assert.equal(await status(''), 200);
    assert.equal(await status('player=abcdefgh12'), 200);
    assert.equal(await status('board='), 400);
    assert.equal(await status('board=&player=abcdefgh12'), 400);
    const emptyPost = await fetch(`http://localhost:${PORT}/api/score`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"board":"","player":"abcdefgh12","time":10,"stars":3}' });
    assert.equal(emptyPost.status, 400);
    // malformed score fields: a JSON 400 (they used to throw in String() and come back as a text 404)
    for (const body of [
      '{"board":"L5","player":"abcdefgh12","name":{"toString":1,"valueOf":1},"time":10,"stars":3}',
      '{"board":"L5","player":"abcdefgh12","time":{"valueOf":1,"toString":1},"stars":3}',
      '{"board":"L5","player":"abcdefgh12","time":"10","stars":3}', '[1]', '"x"', '{bad json',
    ]) {
      const res = await fetch(`http://localhost:${PORT}/api/score`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
      assert.equal(res.status, 400, body);
      assert.match(res.headers.get('content-type'), /application\/json/);
      assert.ok((await res.json()).error);
    }
    a.w.close();
    assert.equal(server.exitCode, null, 'server still running');
  } finally {
    server.kill();
  }
});

/**
 * worker.js under Node: `cloudflare:workers` is mapped to a one-line DurableObject stub, and the test
 * provides WebSocketPair (fake sockets) and a Response that allows the 101 upgrade answer.
 */
async function loadWorker() {
  const stub = 'export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }';
  const hooks = `export async function resolve(s, c, next) {
    if (s === 'cloudflare:workers') return { url: 'data:text/javascript,' + encodeURIComponent(${JSON.stringify(stub)}), shortCircuit: true };
    return next(s, c);
  }`;
  register('data:text/javascript,' + encodeURIComponent(hooks));
  return import('../worker.js');
}
class FakeSocket {
  constructor() { this.listeners = {}; this.sent = []; this.closed = []; }
  accept() {}
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  send(s) { this.sent.push(JSON.parse(s)); }
  close(code, reason) { this.closed.push({ code, reason }); }
  emit(t, ev) { for (const f of this.listeners[t] || []) f(ev); }
}

test('Worker adapter: binary, oversized and junk frames go through the same budget and close codes as Node', async () => {
  const { Lobby, Scores } = await loadWorker();
  const RealResponse = globalThis.Response;
  const realPair = globalThis.WebSocketPair;
  globalThis.Response = class extends RealResponse {
    constructor(body, init) { if (init?.status === 101) return { status: 101, webSocket: init.webSocket }; super(body, init); }
  };
  let server = null;
  globalThis.WebSocketPair = function WebSocketPair() { server = new FakeSocket(); return { 0: new FakeSocket(), 1: server }; };
  try {
    const lobby = new Lobby({}, {});
    const connect = () => { const res = lobby.fetch(); assert.equal(res.status, 101); const s = server; return { s, frame: (data) => s.emit('message', { data }) }; };
    // a normal text message works
    const a = connect();
    a.frame(JSON.stringify({ t: 'create', v: V, name: 'Ann' }));
    assert.equal(a.s.sent.find((m) => m.t === 'room').players[0].name, 'Ann');
    // binary (ArrayBuffer / Blob-like) → 1003; it used to be dropped before the budget
    for (const bin of [new ArrayBuffer(4), new Uint8Array([1])]) {
      const c = connect();
      c.frame(bin);
      assert.deepEqual(c.s.closed, [{ code: 1003, reason: 'text frames only' }]);
    }
    // over MAX_FRAME_BYTES (bytes, not characters) → 1009; it used to be dropped silently, uncharged
    for (const big of ['x'.repeat(MAX_FRAME_BYTES + 1), '€'.repeat(Math.ceil(MAX_FRAME_BYTES / 3) + 1)]) {
      const c = connect();
      c.frame(big);
      assert.deepEqual(c.s.closed, [{ code: 1009, reason: 'message too big' }]);
    }
    // a flood of over-MAX_MESSAGE_CHARS text is charged: 40 errors, then drops, then the flood close
    const f = connect();
    for (let i = 0; i < 400 && !f.s.closed.length; i++) f.frame('y'.repeat(MAX_MESSAGE_CHARS + 1));
    assert.equal(f.s.sent.filter((m) => m.t === 'error').length, 40);
    assert.deepEqual(f.s.closed, [{ code: 1008, reason: 'too many messages' }]);
    // close + error both firing is harmless
    assert.doesNotThrow(() => { f.s.emit('close', {}); f.s.emit('error', {}); });

    // Scores: malformed fields are a JSON 400 (they used to throw out of fetch)
    const store = new Map();
    // Durable Object storage: put(key, value) or put({ key: value, ... }) (one atomic multi-key write)
    const scores = new Scores({ storage: { get: async (k) => store.get(k), put: async (k, v) => { if (typeof k === 'object') for (const [kk, vv] of Object.entries(k)) store.set(kk, vv); else store.set(k, v); } } }, {});
    globalThis.Response = RealResponse;
    const post = (body) => scores.fetch(new Request('http://x/api/score', { method: 'POST', body }));
    for (const body of [
      '{"board":"L5","player":"abcdefgh12","name":{"toString":1,"valueOf":1},"time":10,"stars":3}',
      '{"board":"L5","player":"abcdefgh12","time":{"valueOf":1,"toString":1},"stars":3}',
      '{"board":"rush","player":"abcdefgh12","time":10,"solved":{"valueOf":1,"toString":1}}',
      '{"board":"L5","player":"abcdefgh12","time":10,"stars":"3"}', 'null', '[]', '{nope',
    ]) {
      const res = await post(body);
      assert.equal(res.status, 400, body);
      assert.ok((await res.json()).error);
    }
    const ok = await post('{"board":"L5","player":"abcdefgh12","name":"Jo","time":10,"stars":3}');
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).me.rank, 1);
    // GET on the Worker: absent board → the whole-game board, explicit empty board → 400, empty POST → 400
    const top = (q) => scores.fetch(new Request(`http://x/api/top${q}`));
    const absent = await top('?player=abcdefgh12');
    assert.equal(absent.status, 200);
    assert.equal((await absent.json()).board, 'game');
    assert.equal((await top('')).status, 200);
    for (const q of ['?board=', '?board=&player=abcdefgh12']) {
      const res = await top(q);
      assert.equal(res.status, 400, q);
      assert.equal((await res.json()).error, 'bad board');
    }
    assert.equal((await post('{"board":"","player":"abcdefgh12","time":10,"stars":3}')).status, 400);
  } finally {
    globalThis.Response = RealResponse;
    globalThis.WebSocketPair = realPair;
  }
});

test('score API: Adventure levels up to 160, 4xx for bad boards and player ids', async () => {
  const data = {};
  const s = createScores({ get: async (k) => data[k], put: async (k, v) => { data[k] = v; } });
  const q = (o) => new URLSearchParams(o);
  for (const board of ['L100', 'L131', 'L160']) {
    const [st] = await s.handle('POST', '/api/score', null, { board, player: 'abcdefgh12', name: 'Jo', time: 12.3, stars: 3 });
    assert.equal(st, 200, board);
  }
  for (const board of ['L0', 'L161', 'L999', 'Lx', 'D2026-02-30', 'nope']) {
    const [st, body] = await s.handle('GET', '/api/top', q({ board }), null);
    assert.equal(st, 400, board);
    assert.ok(body.error);
  }
  assert.equal((await s.handle('GET', '/api/top', q({ board: 'L160', player: 'abcdefgh12' }), null))[1].me.rank, 1);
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

test('avatars: one shared check on server and browser; a raw emoji must be visible (no lone joiners or selectors)', () => {
  assert.equal(cleanAvatar, sharedCleanAvatar, 'rooms.js uses the shared avatar.js check');
  const family = '\u{1F468}‍\u{1F469}‍\u{1F467}‍\u{1F466}';
  const scotland = '\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}';
  const kiss = '\u{1F469}\u{1F3FB}‍❤️‍\u{1F48B}‍\u{1F468}\u{1F3FC}'; // 15 units: one glyph
  const visible = ['\u{1F98A}', '\u{1F44D}\u{1F3FD}', family, '\u{1F1ED}\u{1F1F0}', '1️⃣', '#️⃣', '❤️', '☺', scotland, kiss];
  const invisible = [
    // several emoji (each visible, within 16 units) would overflow the one-glyph badge: one emoji only
    '\u{1F98A}'.repeat(8), '\u{1F98A}\u{1F98A}', '\u{1F1ED}\u{1F1F0}\u{1F1ED}\u{1F1F0}', '1️⃣2️⃣', '\u{1F98A}\u{1F3FD}',
    '‍', '️', '‍️', '‍'.repeat(16), '️‍️', // joiners / selectors only
    '\u{1F3FB}', '\u{1F3FB}\u{1F3FF}', '\u{E0067}\u{E007F}', '⃣', '\u{1F1ED}', // lone modifiers, tags, keycap mark, half a flag
    '#', '*', '#*', '​', '⁠', '­', '　', ' ', '', // not emoji at all / invisible formatting
    '\u{1F98A} ', 'a\u{1F98A}', '\u{1F98A}​', '<\u{1F98A}>', '\u{1F98A}'.repeat(9), '\u{1FC00}', // mixed, too long, unassigned
  ];
  for (const v of visible) {
    assert.ok(isEmojiAvatar(v), `visible ${JSON.stringify(v)}`);
    assert.equal(cleanAvatar(v), v, `server keeps ${JSON.stringify(v)}`);
    assert.equal(avatarIcon(v), v, `browser draws ${JSON.stringify(v)}`);
  }
  for (const v of invisible) {
    assert.equal(cleanAvatar(v), null, `server drops ${JSON.stringify(v)}`);
    assert.equal(avatarIcon(v), null, `browser draws the dot for ${JSON.stringify(v)}`);
  }
  // the same verdict on both sides: a non-id value the server keeps is exactly one the browser draws
  for (const v of [...visible, ...invisible, 'fox', 'engine-tram', 'some-new-id', '42']) {
    const known = AVATARS.some((a) => a.id === v);
    const serverEmoji = cleanAvatar(v) !== null && !AVATAR_ID.test(v);
    assert.equal(serverEmoji, !known && avatarIcon(v) !== null, JSON.stringify(v));
  }

  // over the wire: invisible values are dropped on create, join and profile
  const { mk } = harness();
  const a = mk(), b = mk();
  a.say({ t: 'create', v: V, name: 'Ann', avatar: '‍' });
  b.say({ t: 'join', v: V, code: a.last('room').code, name: 'Bob', avatar: '\u{1F98A}' });
  assert.deepEqual(a.last('room').players.map((p) => p.avatar), [null, '\u{1F98A}']);
  b.say({ t: 'profile', avatar: '‍️' });
  assert.deepEqual(a.last('room').players.map((p) => p.avatar), [null, null]);
  b.say({ t: 'profile', avatar: '\u{1F44D}\u{1F3FD}' });
  assert.deepEqual(a.last('room').players.map((p) => p.avatar), [null, '\u{1F44D}\u{1F3FD}']);

  // avatars are cosmetic: an engine badge is the player's own claim (the Garage is local, there is no trusted
  // progression), so the room shows it as sent. Only this device's picker keeps a locked engine out of its own save.
  const fresh = upgradeSave({ stars: {} }, {});
  assert.equal(hasAvatar(fresh, 'engine-bullet'), false);
  a.say({ t: 'profile', avatar: 'engine-bullet' });
  assert.equal(b.last('room').players[0].avatar, 'engine-bullet');
  assert.equal(avatarIcon('engine-bullet'), '\u{1F684}');
});

test('room codes: a few wrong ones are fine, guessing many is slowed down', () => {
  const { mk, tick } = harness();
  const host = mk();
  host.say({ t: 'create', v: V, name: 'Ann' });
  const code = host.last('room').code, wrong = code === 'QQQQ' ? 'WWWW' : 'QQQQ';
  const kid = mk();
  for (let i = 0; i < 5; i++) kid.say({ t: 'join', v: V, code: wrong });
  kid.say({ t: 'join', v: V, code });
  assert.equal(kid.last('room').code, code);
  const guesser = mk();
  for (let i = 0; i < 60 * RATE.perSec; i++) { guesser.say({ t: 'join', v: V, code: wrong }); tick(1000 / RATE.perSec); }
  const answered = guesser.inbox.filter((m) => m.t === 'error').length, most = (RATE.burst + 60 * RATE.perSec) / (1 + MISS_COST);
  assert.ok(answered > 5 && answered <= most + 1, `${answered} guesses answered in a minute`);
});
