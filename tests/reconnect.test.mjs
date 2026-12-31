// A phone that locks or a Wi-Fi blip mid-race: the seat waits (rooms.js Seats), the page gets it back by itself
// (net.js), the race goes on from the same launch (racelink.js), and nobody else has to wait. No browser: the real
// Net and RaceLink talk to the real rooms.js over fake sockets, on one fake clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createRooms, COUNTDOWN_MS, GRACE_MS, LOBBY_GRACE_MS, HOST_WAIT_MS, HOST_QUIET_MS, SILENT_MS, MAX_ROOMS, REACTIONS, RATE, PROTOCOL_VERSION as V,
} from '../rooms.js';
import { Net, CLIENT_PROTOCOL } from '../public/js/net.js';
import { RaceLink } from '../public/js/racelink.js';
import { REACTIONS as UI_REACTIONS } from '../public/js/roomui.js';
import { workerRig, race as workerRace } from './worker-rig.mjs';
import { generateLevel, campaignParams, simulate } from '../public/js/level.js';
import { expectedTravelMs } from './expected-travel.mjs';

/** One clock for the server and every page: tick(ms) runs the timers that fall due, in order. */
function fakeTime(start = 1_000_000) {
  let t = start, seq = 0;
  const timers = new Map();
  const setTimer = (fn, ms) => { timers.set(++seq, { at: t + Math.max(0, ms), fn }); return seq; };
  const clearTimer = (id) => timers.delete(id);
  function tick(ms) {
    const end = t + ms;
    for (;;) {
      const next = [...timers].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) break;
      timers.delete(next[0]);
      t = next[1].at;
      next[1].fn();
    }
    t = end;
  }
  return { now: () => t, setTimer, clearTimer, tick };
}

function room(n, opts = {}) {
  const time = fakeTime();
  const rooms = createRooms({ ...time, countdownMs: COUNTDOWN_MS, ...opts });
  const mk = () => {
    const inbox = [], closed = [];
    const c = rooms.open({ send: (s) => inbox.push(JSON.parse(s)), close: (code) => closed.push(code) });
    const last = (type) => inbox.findLast((m) => m.t === type);
    return { c, inbox, closed, last, say: (m) => rooms.message(c, JSON.stringify(m)), drop: (code = 1006) => rooms.close(c, code) };
  };
  const ps = Array.from({ length: n }, mk);
  ps.forEach((p, i) => p.say(i ? { t: 'join', v: V, code: ps[0].last('room').code, name: 'ABCD'[i] } : { t: 'create', v: V, name: 'A' }));
  ps[0].say({ t: 'settings', pick: { type: 'level', level: 2 }, rounds: 3 });
  const level = generateLevel(campaignParams(2));
  return { ...time, rooms, mk, ps, level, legal: expectedTravelMs(simulate(level, level.solution).steps), code: ps[0].last('room').code };
}
const token = (p) => p.inbox.findLast((m) => m.t === 'room' && m.seat).seat.token;
const back = (r, p, extra = {}) => { const q = r.mk(); q.say({ t: 'resume', v: V, req: 77, token: token(p), ...extra }); return q; };

test('a dropped player keeps seat, score, place and accepted launch; the finish still counts after coming back', () => {
  const r = room(3), [a, b, c] = r.ps;
  a.say({ t: 'start' });
  const roundId = a.last('round').roundId;
  r.tick(COUNTDOWN_MS);
  b.say({ t: 'run', roundId, attempt: 1, choices: r.level.solution });
  const { eligibleAt } = b.last('runAck');
  b.drop();
  assert.deepEqual(a.last('room').players.map((p) => [p.name, !!p.away]), [['A', false], ['B', true], ['C', false]], 'the others see it');
  assert.equal(a.last('room').standings.find((s) => s.name === 'B').away, true);
  assert.equal(a.last('left'), undefined);
  assert.ok(!('seat' in a.inbox.at(-1)) && !JSON.stringify(a.inbox).includes(token(b)), 'nobody else ever sees the secret');

  r.tick(r.legal + 2000);
  const b2 = back(r, b, { roundId });
  const snap = b2.last('room');
  assert.equal(snap.req, 77);
  assert.deepEqual(snap.seat, { id: b.c.id, token: token(b) }, 'the same seat');
  assert.deepEqual(snap.players.map((p) => p.name), ['A', 'B', 'C'], 'the same place');
  assert.ok(snap.players.every((p) => !p.away));
  assert.equal(b2.last('round'), undefined, 'the round it is already showing is not started again');
  b2.say({ t: 'arrived', roundId, attempt: 1 });
  const over = a.last('roundOver');
  assert.equal(over.winnerId, b.c.id);
  assert.ok(r.now() >= eligibleAt);
  assert.equal(over.players.find((p) => p.name === 'B').score, 1);
});

test('integrity: a resume does not speed up or forge anything', () => {
  const r = room(2), [a, b] = r.ps;
  a.say({ t: 'start' });
  const { roundId } = a.last('round');
  r.tick(COUNTDOWN_MS);
  b.say({ t: 'run', roundId, attempt: 3, choices: r.level.solution });
  b.drop();
  r.tick(500);
  const b2 = back(r, b, { roundId });
  b2.say({ t: 'arrived', roundId, attempt: 3 });
  assert.equal(b2.last('rejected').reason, 'too-fast', 'the drive time runs from the accepted launch');
  b2.say({ t: 'run', roundId, attempt: 2, choices: r.level.solution });
  assert.equal(b2.last('rejected').reason, 'stale-attempt');
  // wrong or malformed tokens, an old client: refused, nothing moves
  for (const t of ['', 'x', null, 5, {}, '__proto__', token(b).slice(0, -1)]) {
    const x = r.mk();
    x.say({ t: 'resume', v: V, req: 1, token: t });
    assert.deepEqual([x.last('error').code, x.last('error').req], ['gone', 1]);
  }
  const old = r.mk();
  old.say({ t: 'resume', v: V - 1, token: token(b) });
  assert.equal(old.last('error').code, 'update');
  assert.equal(a.last('room').players.length, 2);
  // the old socket is dead for good: what it still delivers does nothing
  b.say({ t: 'leave' });
  assert.equal(r.rooms._rooms.get(r.code).players.length, 2);
});

test('a seat can be taken back before the server noticed the loss; the old socket is closed', () => {
  const r = room(2), [a, b] = r.ps;
  const b2 = back(r, b);
  assert.deepEqual(b.closed, [4001]);
  assert.equal(b2.last('room').seat.id, b.c.id);
  b.drop(); // its close event arrives late
  assert.deepEqual(a.last('room').players.map((p) => !!p.away), [false, false]);
  assert.equal(a.last('left'), undefined);
  const b3 = back(r, b2); // the same token works again (the answer may have been lost)
  assert.equal(b3.last('room').seat.id, b.c.id);
});

test('the grace period ends: the player leaves; longer in the lobby; the last one gone deletes the room', () => {
  const r = room(3), [a, b, c] = r.ps;
  b.drop();
  r.tick(GRACE_MS + 1000);
  assert.equal(a.last('left'), undefined, 'in the lobby (sharing the code in another app) there is more time');
  a.say({ t: 'start' });
  assert.equal(a.last('left').id, b.c.id, 'the game starts without someone who has been gone that long');
  c.drop();
  r.tick(GRACE_MS - 1);
  assert.notEqual(a.last('left').id, c.c.id);
  r.tick(1);
  assert.equal(a.last('left').id, c.c.id);
  assert.equal(back(r, b).last('error').code, 'gone');
  a.say({ t: 'lobby' });
  a.drop(1001);
  r.tick(LOBBY_GRACE_MS - 1);
  assert.equal(r.rooms.size, 1);
  r.tick(1);
  assert.equal(r.rooms.size, 0);
});

test('leaving on purpose frees the seat at once: leave, or a normal close code', () => {
  for (const code of ['leave', 1000, 1005, undefined]) {
    const r = room(2), [a, b] = r.ps;
    if (code === 'leave') b.say({ t: 'leave' }); else r.rooms.close(b.c, code);
    assert.equal(a.last('left')?.id, b.c.id);
    assert.equal(a.last('room').players.length, 1);
  }
});

test('host: keeps the role during a round, passes it on when the room waits, and rounds never block', () => {
  const r = room(3), [a, b, c] = r.ps;
  a.say({ t: 'start' });
  const { roundId } = a.last('round');
  r.tick(COUNTDOWN_MS);
  a.drop();
  r.tick(5000);
  assert.equal(b.last('room').hostId, a.c.id, 'mid-round nobody waits for the host');
  b.say({ t: 'run', roundId, attempt: 1, choices: r.level.solution });
  r.tick(r.legal);
  b.say({ t: 'arrived', roundId, attempt: 1 });
  assert.equal(b.last('roundOver').winnerId, b.c.id, 'the round is won without the host');
  r.tick(HOST_WAIT_MS - 1);
  assert.equal(b.last('room').hostId, a.c.id);
  r.tick(1);
  assert.equal(b.last('room').hostId, b.c.id, 'someone who is here can press Next');
  assert.equal(b.last('room').players.length, 3, 'the old host still has a seat');
  b.say({ t: 'next' });
  assert.equal(c.last('round').round, 2);
  const a2 = back(r, a, { roundId });
  assert.equal(a2.last('round').round, 2, 'a round the page has not seen is sent');
  assert.equal(a2.last('room').hostId, b.c.id);
});

test('host asleep with its socket still open: the results do not wait for ever; a working host is left alone', () => {
  const r = room(2), [a, b] = r.ps;
  a.say({ t: 'start' });
  const { roundId } = a.last('round');
  r.tick(COUNTDOWN_MS);
  b.say({ t: 'run', roundId, attempt: 1, choices: r.level.solution });
  r.tick(r.legal);
  b.say({ t: 'arrived', roundId, attempt: 1 });
  r.tick(SILENT_MS); // (not a frame from the host)
  assert.equal(b.last('room').hostId, b.c.id);

  const q = room(2), [x, y] = q.ps;
  x.say({ t: 'start' });
  q.tick(COUNTDOWN_MS);
  y.say({ t: 'run', roundId: x.last('round').roundId, attempt: 1, choices: q.level.solution });
  q.tick(q.legal);
  y.say({ t: 'arrived', roundId: x.last('round').roundId, attempt: 1 });
  q.tick(HOST_QUIET_MS - 1);
  x.say({ t: 'ping' });
  q.tick(20_000);
  assert.equal(y.last('room').hostId, x.c.id);
});

test('a silent, half-open connection is treated as dropped; a page that was only slow gets its seat back', () => {
  const r = room(2), [a, b] = r.ps;
  for (let i = 0; i < 5; i++) { r.tick(SILENT_MS / 5); a.say({ t: 'ping' }); }
  r.tick(100);
  assert.deepEqual(b.closed, [4002]);
  assert.deepEqual(a.closed, []);
  assert.equal(a.last('room').players[1].away, true);
  assert.equal(back(r, b).last('room').players[1].away, undefined);
});

test('rooms are bounded; rooms where nobody is left make place first', () => {
  const r = room(1);
  let q = null;
  for (let i = r.rooms.size; i < MAX_ROOMS; i++) { q = r.mk(); q.say({ t: 'create', v: V }); }
  const p = r.mk();
  p.say({ t: 'create', v: V, req: 3 });
  assert.match(p.last('error').msg, /full/);
  q.drop();
  p.say({ t: 'create', v: V, req: 4 });
  assert.equal(p.last('room').req, 4, 'the room of a player who is gone was given up');
  assert.equal(r.rooms.size, MAX_ROOMS);
});

test('a page that died: the player joins again under the same name and gets the old place back, never a double', () => {
  const r = room(4), [a, b] = r.ps, join = (name, extra = {}) => { const p = r.mk(); p.say({ t: 'join', v: V, code: r.code, name, ...extra }); return p; };
  a.say({ t: 'start' });
  r.tick(COUNTDOWN_MS);
  a.drop(); // the host's page is killed: its seat token is lost
  assert.match(join('Zoe').last('error').msg, /full/, 'in a race a seat waits for its player');
  const a2 = join('A');
  assert.deepEqual(a2.last('room').players.map((p) => p.name), ['A', 'B', 'C', 'D']);
  assert.equal(a2.last('room').hostId, a2.c.id, 'still the host');
  assert.ok(a2.last('round'), 'and in the round');
  a2.say({ t: 'run', roundId: a2.last('round').roundId, attempt: 1, choices: r.level.solution });
  assert.equal(a2.last('runAck').result, 'win');
  assert.equal(back(r, a).last('error').code, 'gone', 'the old secret is dead');
  assert.match(join('B').last('error').msg, /full/, 'somebody who is here keeps the seat, whatever name is sent');
  assert.equal(b.last('room').players.length, 4);
});

test('two friends who typed no name: the second never gets the seat of the host whose connection dropped', () => {
  for (const name of ['Engineer', '', 'Player']) {
    const r = room(1), host = r.mk();
    host.say({ t: 'create', v: V, name, avatar: 'engine-steam' });
    const { code } = host.last('room');
    host.drop();
    const friend = r.mk();
    friend.say({ t: 'join', v: V, code, name, avatar: 'engine-steam' });
    assert.equal(friend.last('room').players.length, 2, name);
    assert.equal(friend.last('room').hostId, host.last('room').seat.id, `${name}: still the host's room`);
    assert.equal(back(r, host).last('room').players.length, 2, `${name}: the host comes back`);
  }
});

test('a full lobby lets a new player in for the one who has been gone the longest', () => {
  const r = room(4), [a, b, c] = r.ps;
  c.drop(); r.tick(1000); b.drop();
  const z = r.mk();
  z.say({ t: 'join', v: V, code: r.code, name: 'Zoe' });
  assert.deepEqual(z.last('room').players.map((p) => p.name), ['A', 'B', 'D', 'Zoe']);
  assert.equal(a.last('left').name, 'C');
});

test('reactions: only the six emoji, only to the others, and a flood never costs a launch or a finish', () => {
  const r = room(3), [a, b, c] = r.ps;
  assert.deepEqual(UI_REACTIONS, REACTIONS);
  for (const e of REACTIONS) a.say({ t: 'react', e });
  assert.deepEqual(b.inbox.filter((m) => m.t === 'react').map((m) => [m.id, m.e]), REACTIONS.map((e) => [a.c.id, e]));
  assert.equal(c.inbox.filter((m) => m.t === 'react').length, 6);
  assert.equal(a.last('react'), undefined);
  for (const e of ['💩', '👍👍', '<b>', '', null, 5, ['👍'], {}]) a.say({ t: 'react', e });
  assert.equal(b.inbox.filter((m) => m.t === 'react').length, 6);
  r.mk().say({ t: 'react', e: '👍' }); // not in a room: nothing
  a.say({ t: 'start' });
  r.tick(COUNTDOWN_MS + 5000);
  for (let i = 0; i < RATE.burst + 20; i++) a.say({ t: 'react', e: '🚂' });
  a.say({ t: 'run', roundId: a.last('round').roundId, attempt: 1, choices: r.level.solution });
  assert.equal(a.last('runAck')?.result, 'win', 'the launch still gets through');
});

test('Worker lobby: the clock keeps beating for a room whose players all dropped, so their deadlines stay honest', async () => {
  const rig = await workerRig();
  try {
    const { a, b, r, lvl, legal } = workerRace(rig);
    rig.advance(COUNTDOWN_MS + 200);
    b.say({ t: 'run', roundId: r.roundId, attempt: 1, choices: lvl.solution });
    const seat = b.s.sent.findLast((m) => m.seat).seat.token;
    a.s.emit('error', {});
    b.s.emit('close', { code: 1006 });
    assert.equal(rig.live().length, 1, 'no socket, but a room');
    rig.jump(3_600_000); // a wall-clock jump while nobody is connected must not finish the drive
    rig.advance(300);
    const b2 = rig.connect();
    b2.say({ t: 'resume', v: V, req: 1, token: seat, roundId: r.roundId });
    b2.say({ t: 'arrived', roundId: r.roundId, attempt: 1 });
    assert.equal(b2.last('rejected').reason, 'too-fast');
    rig.advance(legal);
    b2.say({ t: 'arrived', roundId: r.roundId, attempt: 1 });
    assert.equal(b2.last('roundOver').winnerName, 'B');
  } finally { rig.restore(); }
});

// ---------------------------------------------------------------- the page's side

/** Pages (Net + RaceLink) connected to rooms.js. cut(): sockets die (closed or silently) and new ones fail. */
async function pages(t, n) {
  const time = fakeTime();
  const rooms = createRooms({ ...time, countdownMs: COUNTDOWN_MS });
  const saved = { WebSocket: globalThis.WebSocket, location: globalThis.location };
  t.after(() => Object.assign(globalThis, saved));
  const link = { up: true };
  let sockets = [];
  globalThis.location = { protocol: 'http:', host: 'test' };
  globalThis.WebSocket = class {
    constructor() {
      this.readyState = 0;
      sockets.push(this);
      queueMicrotask(() => {
        if (!link.up) { this.readyState = 3; this.onerror?.(); this.onclose?.(); return; }
        this.readyState = 1;
        this.onopen?.();
        this.peer = rooms.open({ send: (s) => { if (!this.dead) this.onmessage?.({ data: s }); }, close: (code) => this.end(code) });
      });
    }
    send(s) { if (!this.dead) rooms.message(this.peer, s); }
    close(code = 1005) { if (this.readyState === 3) return; if (!this.dead && this.peer) rooms.close(this.peer, code); this.end(code); }
    end() { if (this.readyState === 3) return; this.readyState = 3; clearInterval(this.keepalive); this.onclose?.(); }
    /** The network goes away: with a close event on both sides, or without anybody noticing. */
    cut(quietly) { this.dead = true; if (!quietly) { rooms.close(this.peer, 1006); this.end(1006); } }
  };
  const settle = async () => { for (let i = 0; i < 12; i++) await null; };
  const run = async (ms) => { for (let left = ms; left > 0; left -= 50) { time.tick(Math.min(50, left)); await settle(); } };
  const make = async (msg) => {
    const net = new Net(time);
    net.clock.mono = time.now;
    const log = [], failed = [];
    const race = new RaceLink({ send: (m) => net.send(m), serverNow: () => net.serverNow(), onFail: (...x) => failed.push(x), ...time });
    for (const type of ['room', 'round', 'roundOver', 'reconnecting', 'resumed', 'close', 'error', 'requestLost']) net.on(type, (m) => log.push([type, m]));
    net.on('room', (m) => { if (net.claims(m)) net.settle(); });
    net.on('round', (m) => race.begin(m.roundId));
    net.on('roundOver', (m) => race.onRoundOver(m));
    net.on('runAck', (m) => race.onAck(m));
    net.on('rejected', (m) => race.onRejected(m));
    net.on('reconnecting', () => race.hold());
    net.on('resumed', () => race.resume());
    const a = net.startAttempt();
    await net.connect();
    net.request(a, { v: CLIENT_PROTOCOL, ...msg });
    const last = (type) => log.findLast(([k]) => k === type)?.[1];
    return { net, race, log, last, failed, count: (type) => log.filter(([k]) => k === type).length, socket: () => sockets.findLast((s) => net.ws === s) };
  };
  const list = [await make({ t: 'create', name: 'A' })];
  const { code } = list[0].last('room');
  while (list.length < n) list.push(await make({ t: 'join', code, name: 'ABCD'[list.length] }));
  list[0].net.send({ t: 'settings', pick: { type: 'level', level: 2 }, rounds: 3 });
  const level = generateLevel(campaignParams(2));
  return { ...time, rooms, link, run, settle, code, level, legal: expectedTravelMs(simulate(level, level.solution).steps), list };
}

test('page: the connection drops during the drive; the train arrives meanwhile; the win counts after the reconnect', async (t) => {
  const p = await pages(t, 2), [a, b] = p.list;
  a.net.send({ t: 'start' });
  const id = b.net.id;
  await p.run(COUNTDOWN_MS + 100);
  b.race.launch(p.level.solution);
  await p.run(500);
  p.link.up = false;
  b.socket().cut();
  assert.equal(b.count('reconnecting'), 1);
  assert.equal(b.net.reconnecting, true);
  await p.run(p.legal);
  b.race.arrive(); // offline
  await p.run(12_000); // longer than all unanswered retries together
  assert.deepEqual(b.failed, [], 'no "the server did not answer" while the connection is known to be down');
  assert.equal(b.net.id, id, 'the page still knows who it is');
  p.link.up = true;
  await p.run(5000);
  assert.equal(b.count('resumed'), 1);
  assert.equal(b.count('close'), 0);
  assert.equal(b.net.id, id);
  assert.equal(a.last('roundOver')?.winnerId, id);
  assert.equal(b.last('roundOver')?.winnerId, id);
  assert.equal(b.count('round'), 1, 'the board on screen was never restarted');
});

test('page: a launch made while offline is sent after the reconnect', async (t) => {
  const p = await pages(t, 2), [a, b] = p.list;
  a.net.send({ t: 'start' });
  await p.run(COUNTDOWN_MS + 100);
  p.link.up = false;
  b.socket().cut();
  b.race.launch(p.level.solution);
  await p.run(p.legal);
  b.race.arrive();
  await p.run(10_000);
  p.link.up = true;
  await p.run(5000 + p.legal);
  assert.deepEqual(b.failed, []);
  assert.equal(a.last('roundOver')?.winnerId, b.net.id);
});

test('page: a dead connection nobody closed (a phone that slept) is found by the wake-up check', async (t) => {
  const p = await pages(t, 2), [, b] = p.list;
  b.socket().cut(true);
  await p.run(1000);
  assert.equal(b.net.reconnecting, false, 'nothing noticed yet');
  b.net.wake();
  await p.run(6000);
  assert.equal(b.count('resumed'), 1);
  b.net.wake(); // a healthy one passes the check
  await p.run(10_000);
  assert.equal(b.count('reconnecting'), 1);
});

test('page: giving up on a connection that was only slow does not give up the seat', async (t) => {
  const p = await pages(t, 2), [a, b] = p.list;
  b.net.dropped(); // (what the wake-up check does after 5 s without an answer)
  await p.run(1000);
  assert.deepEqual([b.count('resumed'), b.count('close')], [1, 0]);
  assert.equal(a.last('room').players.length, 2);
});

test('page: away too long, or a server that stays away: told once, and no more tries', async (t) => {
  const p = await pages(t, 2), [a, b] = p.list;
  a.net.send({ t: 'start' });
  p.link.up = false;
  b.socket().cut();
  await p.run(GRACE_MS + 1000);
  assert.equal(a.last('room').players.length, 1);
  p.link.up = true;
  await p.run(6000);
  assert.deepEqual([b.count('close'), b.count('resumed'), b.count('error')], [1, 0, 0]);
  assert.equal(b.net.reconnecting, false);
  p.link.up = false;
  a.socket().cut();
  await p.run(130_000);
  assert.equal(a.count('close'), 1);
});

test('page: the round changed while away: the new one starts there', async (t) => {
  const p = await pages(t, 3), [a, b, c] = p.list;
  a.net.send({ t: 'start' });
  await p.run(COUNTDOWN_MS + 100);
  p.link.up = false;
  b.socket().cut();
  c.race.launch(p.level.solution);
  await p.run(p.legal + 200);
  c.race.arrive();
  await p.run(500);
  a.net.send({ t: 'next' });
  p.link.up = true;
  await p.run(5000);
  assert.equal(b.last('round').round, 2);
  assert.equal(b.race.roundId, a.last('round').roundId);
});

test('page: leaving while reconnecting stops the tries', async (t) => {
  const p = await pages(t, 2), [, b] = p.list;
  p.link.up = false;
  b.socket().cut();
  await p.run(1000);
  b.net.close();
  p.link.up = true;
  await p.run(10_000);
  assert.deepEqual([b.count('resumed'), b.count('close'), b.net.reconnecting], [0, 0, false]);
});

test('page: leaving while the connection is down still gives the seat back, as soon as there is a network', async (t) => {
  const p = await pages(t, 2), [a, b] = p.list;
  p.link.up = false;
  a.socket().cut();
  await p.run(500);
  a.net.leave();
  assert.equal(a.net.reconnecting, false);
  await p.run(1000);
  assert.equal(p.rooms._rooms.get(p.code).players.length, 2);
  p.link.up = true;
  await p.run(6000); // well before the lobby's 30 s for an absent host
  assert.deepEqual(b.last('room').players.map((x) => x.name), ['B']);
  assert.equal(b.last('room').hostId, b.net.id, 'the others can go on');
  assert.equal(a.net.connected, false, 'and the page that left stays out');
});
