// Leftover round 2 (residual P2/P3 findings of the PR #9 review). One section per finding:
//   P2-1 the Worker authority clock under coupled Date.now / performance.now jumps
//   P2-2 the online finish fires on a per-attempt timer, without a render frame
//   P3-1 local settlement: every nonwinner is 'done' (a loser still driving or holding a crash pose)
//   P3-2 an oversized / binary frame at the drop threshold keeps its 1009 / 1003 close code
//   P3-3 the avatar filter's exact length limit (16 accepted, 17 refused)
// No browser (Chromium is not installed on this host): P2-2 and P3-1 drive the real world.js Board in Node
// with fake timers and simulated frames; P2-1 and P3-2 drive the real worker.js Lobby with fake sockets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import * as THREE from 'three';
import { createRooms, workerClock, HEARTBEAT_MS, MAX_BEAT_MS, MAX_DROPS, RATE, MAX_FRAME_BYTES, COUNTDOWN_MS, PROTOCOL_VERSION as V } from '../rooms.js';
import { generateLevel, campaignParams, randomParams, simulate } from '../public/js/level.js';
import { Board } from '../public/js/world.js';
import { whileLive, settleLocal } from '../public/js/standings.js';
import { isEmojiAvatar, cleanAvatar, MAX_EMOJI_UNITS } from '../public/js/avatar.js';
import { avatarIcon } from '../public/js/progress.js';
import { expectedTravelMs } from './expected-travel.mjs';

const main = readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
const levelFor = (round) => generateLevel(round.level ? campaignParams(round.level) : randomParams(round.difficulty, round.seed));
const legalFor = (lvl) => expectedTravelMs(simulate(lvl, lvl.solution).steps);
const HOUR = 3_600_000;

// ---------------------------------------------------------------- shared: worker.js under Node

/** worker.js under Node: `cloudflare:workers` is mapped to a one-line DurableObject stub. */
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

/**
 * Point Date.now and performance.now at one function (coupled, as on deployed Workers); returns restore().
 * Node 18's Performance.prototype.now is non-writable, so plain assignment from an ES module (strict mode)
 * throws there: the mock is an own, configurable `now` property shadowing the
 * prototype, and restore() puts back the original own descriptor or deletes the shadow. If installing fails
 * half-way, everything already replaced is restored before the error propagates.
 */
function stubClocks(fn) {
  const saved = { date: Date.now, perf: Object.getOwnPropertyDescriptor(performance, 'now') };
  const restore = () => {
    Date.now = saved.date;
    if (saved.perf) Object.defineProperty(performance, 'now', saved.perf);
    else delete performance.now;
  };
  try {
    Date.now = fn;
    Object.defineProperty(performance, 'now', { value: fn, configurable: true, writable: true, enumerable: true });
  } catch (e) {
    restore();
    throw e;
  }
  return restore;
}

/**
 * The Workers runtime as far as the Lobby can see it: Date.now() and performance.now() are ONE source (the
 * last-I/O timestamp), so a wall-clock jump moves both; setInterval is captured so the test fires the
 * heartbeat as real time passes. advance(ms) is real time (source + heartbeat); jump(ms) moves only the
 * source (a wall-clock adjustment, seen by both APIs at once); delayNextBeat(ms) makes the next heartbeat
 * callback run ms late (a busy isolate).
 */
async function workerRig() {
  const { Lobby } = await loadWorker();
  const saved = { si: globalThis.setInterval, ci: globalThis.clearInterval, Response: globalThis.Response, pair: globalThis.WebSocketPair };
  let restoreClocks = () => {};
  const restore = () => {
    restoreClocks();
    globalThis.setInterval = saved.si; globalThis.clearInterval = saved.ci;
    globalThis.Response = saved.Response; globalThis.WebSocketPair = saved.pair;
  };
  let src = 1_700_000_000_000, real = 0;
  const intervals = [];
  let server = null;
  let lobby;
  try {
    restoreClocks = stubClocks(() => src);
    globalThis.setInterval = (fn, ms) => { const h = { fn, ms, next: real + ms, cleared: false, unref() {} }; intervals.push(h); return h; };
    globalThis.clearInterval = (h) => { if (h) h.cleared = true; };
    globalThis.Response = class extends saved.Response {
      constructor(body, init) { if (init?.status === 101) return { status: 101, webSocket: init.webSocket }; super(body, init); }
    };
    globalThis.WebSocketPair = function WebSocketPair() { server = new FakeSocket(); return { 0: new FakeSocket(), 1: server }; };
    lobby = new Lobby({}, {});
  } catch (e) {
    restore();
    throw e;
  }
  const connect = () => {
    lobby.fetch();
    const s = server;
    const say = (m) => s.emit('message', { data: typeof m === 'string' ? m : JSON.stringify(m) });
    const last = (t) => [...s.sent].reverse().find((m) => m.t === t);
    return { s, say, last };
  };
  const live = () => intervals.filter((h) => !h.cleared);
  return {
    lobby, connect, intervals, live,
    advance(ms) {
      const end = real + ms;
      for (;;) {
        const due = live().filter((h) => h.next <= end).sort((a, b) => a.next - b.next)[0];
        if (!due) break;
        src += due.next - real;
        real = due.next;
        due.next += due.ms;
        due.fn();
      }
      src += end - real;
      real = end;
    },
    jump(ms) { src += ms; },
    delayNextBeat(ms) { for (const h of live()) h.next += ms; },
    get real() { return real; },
    restore,
  };
}

/** Two players in a Lobby room on Adventure 2 (a drive of over 6 s); the round has just been announced. */
function race(rig) {
  const a = rig.connect(), b = rig.connect();
  a.say({ t: 'create', v: V, name: 'A' });
  b.say({ t: 'join', v: V, code: a.last('room').code, name: 'B' });
  a.say({ t: 'settings', pick: { type: 'level', level: 2 } });
  a.say({ t: 'start' });
  const r = a.last('round');
  const lvl = levelFor(r);
  return { a, b, r, lvl, legal: legalFor(lvl) };
}

// ---------------------------------------------------------------- P2-1 Worker authority clock

test('P2-1 workerClock: a coupled forward jump gains at most one heartbeat, then the clock keeps real pace', () => {
  let src = 50_000;
  const clock = workerClock({ source: () => src });
  const t0 = clock();
  const real = (ms) => { for (let i = 0; i < ms / HEARTBEAT_MS; i++) { src += HEARTBEAT_MS; clock.beat(); } };
  real(1000);
  assert.equal(clock() - t0, 1000, 'on time beats: the clock is real time');
  src += 30;
  assert.equal(clock() - t0, 1030, 'between beats the source gives the resolution');
  src += HOUR; // the wall clock (so both APIs) jumps an hour ahead
  assert.equal(clock() - t0, 1000 + HEARTBEAT_MS, 'one reading gains at most HEARTBEAT_MS past the last beat');
  assert.equal(clock() - t0, 1000 + HEARTBEAT_MS);
  src += HEARTBEAT_MS - 30; clock.beat(); // the next beat (real 1100)
  assert.ok(clock() - t0 <= 1100 + HEARTBEAT_MS, 'still at most one heartbeat ahead of real time');
  const ahead = clock() - t0 - 1100;
  real(5000);
  assert.equal(clock() - t0 - 6100, ahead, 'the jump is never paid out later: the clock runs at real pace');
  // a backward jump: the clock holds, then advances with real time at once (no hour of frozen clock)
  const before = clock();
  src -= HOUR;
  assert.equal(clock(), before, 'never backwards');
  src += 40;
  assert.equal(clock(), before + 40, 'keeps real pace right after the backward jump');
  real(1000);
  assert.equal(clock(), before + 1040, 'and stays on real time');
});

test('P2-1 workerClock: quiet rooms are not starved, late beats are credited up to MAX_BEAT_MS, the clock only ever lags', () => {
  let src = 0;
  const clock = workerClock({ source: () => src });
  // nobody reads for 20 s, but the heartbeat keeps running: the clock is exactly real time afterwards
  for (let i = 0; i < 200; i++) { src += HEARTBEAT_MS; clock.beat(); }
  assert.equal(clock(), 20_000);
  // a beat delayed by up to HEARTBEAT_MS (a busy isolate) is credited in full
  src += MAX_BEAT_MS; clock.beat();
  assert.equal(clock(), 20_000 + MAX_BEAT_MS);
  // a beat delayed far longer: the excess is not credited (indistinguishable from a jump); the clock lags
  src += 2000; clock.beat();
  const lag = src - clock();
  assert.equal(lag, 2000 - MAX_BEAT_MS);
  // ... and from then on it follows real time again (deadlines get later, never earlier)
  for (let i = 0; i < 50; i++) { src += HEARTBEAT_MS; clock.beat(); }
  assert.equal(src - clock(), lag);
  // resync (the Lobby calls it only when no socket is connected, so no deadline exists) takes everything
  clock.resync();
  assert.equal(clock(), src);
});

test('P2-1 workerClock: a late beat never credits time a reading withheld (one budget per beat and its readings)', () => {
  let src = 0, real = 0;
  const clock = workerClock({ source: () => src });
  const pass = (ms) => { src += ms; real += ms; };
  for (let i = 0; i < 10; i++) { pass(HEARTBEAT_MS); clock.beat(); }
  assert.equal(clock(), 1000);
  // the next beat runs a heartbeat late; a launch is read 199 ms after the last beat (capped at +100)
  pass(MAX_BEAT_MS - 1);
  const issued = clock(), issuedReal = real;
  assert.equal(issued, 1000 + HEARTBEAT_MS, 'a reading shows at most one heartbeat past the last beat');
  pass(1); clock.beat(); // the delayed beat, 1 ms after the launch
  assert.equal(clock() - issued, 1, 'the late beat adds the 1 ms after that reading, not the 99 ms the reading withheld');
  // So the clock never gains on real time since the launch: a deadline issued then is not shortened ...
  const behind = () => (real - issuedReal) - (clock() - issued); // > 0: the deadline comes later, never earlier
  assert.equal(behind(), 0);
  for (let i = 0; i < 30; i++) { pass(HEARTBEAT_MS); clock.beat(); }
  assert.equal(behind(), 0, 'and from then on the clock keeps real pace');
  // ... and a forward jump afterwards (both APIs together) still gains at most one heartbeat, in total
  pass(30); src += HOUR; // nobody reads until the (on-time) beat: the jump's largest possible gain
  pass(HEARTBEAT_MS - 30); clock.beat();
  for (let i = 0; i < 30; i++) {
    for (let j = 0; j < 4; j++) { pass(HEARTBEAT_MS / 4); assert.ok(behind() >= -HEARTBEAT_MS, `ahead ${-behind()} ms`); }
    clock.beat();
  }
  assert.equal(behind(), -HEARTBEAT_MS, 'exactly one heartbeat ahead, once');
  // a late beat with no reading in between still gets its full (up to MAX_BEAT_MS) credit, as before
  const t = clock();
  pass(MAX_BEAT_MS); clock.beat();
  assert.equal(clock() - t, MAX_BEAT_MS);
  // a reading under the cap withholds nothing: the late beat after it is credited in full too
  pass(HEARTBEAT_MS - 10);
  const u = clock();
  pass(MAX_BEAT_MS - HEARTBEAT_MS + 10); clock.beat();
  assert.equal(clock() - u, MAX_BEAT_MS - HEARTBEAT_MS + 10);
  // what the readings withheld is not lost for good: resync (no socket, so no deadline) takes it
  clock.resync();
  assert.equal(clock(), src);
});

test('P2-1 Worker Lobby: coupled forward jumps neither open the countdown nor shorten the drive (more than one heartbeat)', async () => {
  const rig = await workerRig();
  try {
    assert.equal(rig.live().length, 0, 'no socket, no heartbeat');
    const { a, b, r, lvl, legal } = race(rig);
    assert.equal(rig.live().length, 1, 'one heartbeat for all sockets');
    assert.equal(rig.live()[0].ms, HEARTBEAT_MS);
    assert.ok(legal > 6000);
    // countdown: 200 ms before GO, Date.now and performance.now jump an hour ahead together
    rig.advance(COUNTDOWN_MS - 200);
    rig.jump(HOUR);
    b.say({ t: 'run', roundId: r.roundId, attempt: 1, choices: lvl.solution });
    const early = b.last('rejected');
    assert.equal(early?.reason, 'too-early', 'an hour of wall clock did not open the countdown');
    assert.equal(early.startAt, r.startAt);
    assert.ok(early.waitMs >= 200 - HEARTBEAT_MS, `waitMs ${early.waitMs}`);
    rig.advance(200 - HEARTBEAT_MS - 1);
    b.say({ t: 'run', roundId: r.roundId, attempt: 1, choices: lvl.solution });
    assert.equal(b.last('runAck'), undefined, `${HEARTBEAT_MS + 1} ms before GO: still too early`);
    rig.advance(HEARTBEAT_MS + 1); // real GO
    b.say({ t: 'run', roundId: r.roundId, attempt: 1, choices: lvl.solution });
    const ack = b.last('runAck');
    assert.equal(ack?.result, 'win', 'accepted at GO');
    // mid-drive, another hour: the finish is still too fast until (at most one heartbeat before) the real drive time
    rig.advance(legal - 2000);
    rig.jump(HOUR);
    rig.advance(1500);
    b.say({ t: 'arrived', roundId: r.roundId, attempt: 1 });
    const fast = b.last('rejected');
    assert.equal(fast?.reason, 'too-fast', 'two hours of wall clock are not a drive');
    assert.ok(fast.waitMs >= 500 - HEARTBEAT_MS, `waitMs ${fast.waitMs}`);
    assert.equal(a.last('roundOver'), undefined);
    rig.advance(500 - HEARTBEAT_MS - 1);
    b.say({ t: 'arrived', roundId: r.roundId, attempt: 1 });
    assert.equal(a.last('roundOver'), undefined, 'still too fast one heartbeat (+1 ms) before the real drive time');
    rig.advance(HEARTBEAT_MS + 1);
    b.say({ t: 'arrived', roundId: r.roundId, attempt: 1 });
    const over = a.last('roundOver');
    assert.equal(over?.winnerId, b.s.sent.find((m) => m.t === 'hello').id);
    // the reported time is the real drive (GO to finish), off by at most one heartbeat per jump
    assert.ok(Math.abs(over.time * 1000 - legal) <= 2 * HEARTBEAT_MS + 100, `time ${over.time} s vs ${legal} ms`);
    // pong stamps: a third jump moves `now` by at most one heartbeat
    b.say({ t: 'ping', c: 1 });
    const p1 = b.last('pong').now;
    rig.jump(24 * HOUR);
    rig.advance(250);
    b.say({ t: 'ping', c: 2 });
    const d = b.last('pong').now - p1;
    assert.ok(d >= 250 && d <= 250 + HEARTBEAT_MS, `pong moved ${d} ms in 250 ms`);
    // every socket gone (peer close, error, or a close by the room): the heartbeat stops
    a.s.emit('close', {});
    a.s.emit('error', {});
    assert.equal(rig.live().length, 1, 'b is still connected');
    b.s.emit('message', { data: new Uint8Array(3).buffer }); // binary: the room closes it with 1003
    assert.deepEqual(b.s.closed.map((c) => c.code), [1003]);
    assert.equal(rig.live().length, 0, 'no socket left: no heartbeat');
    rig.connect();
    assert.equal(rig.live().length, 1, 'a new socket starts it again');
  } finally {
    rig.restore();
  }
});

test('P2-1 Worker Lobby: a coupled backward jump holds the clock, then GO and the finish come on time', async () => {
  const rig = await workerRig();
  try {
    const { a, b, r, lvl, legal } = race(rig);
    // The clock cannot know how much of the time between its last reading and a backward jump really
    // passed, so it holds for that (at most one heartbeat: someone reads it every beat), then keeps real pace.
    rig.advance(COUNTDOWN_MS - 1000 + 50); // mid-way between two beats
    rig.jump(-HOUR);
    rig.advance(949);
    b.say({ t: 'run', roundId: r.roundId, attempt: 1, choices: lvl.solution });
    const early = b.last('rejected');
    assert.equal(early?.reason, 'too-early', 'not early');
    assert.ok(early.waitMs >= 1 && early.waitMs <= 1 + HEARTBEAT_MS, `waitMs ${early.waitMs}: not an hour`);
    rig.advance(early.waitMs);
    b.say({ t: 'run', roundId: r.roundId, attempt: 1, choices: lvl.solution });
    assert.equal(b.last('runAck')?.attempt, 1, 'launch accepted at GO (+ at most one heartbeat of hold)');
    rig.advance(legal - 300);
    rig.jump(-HOUR);
    b.say({ t: 'arrived', roundId: r.roundId, attempt: 1 });
    const fast = b.last('rejected');
    assert.equal(fast.reason, 'too-fast');
    assert.ok(fast.waitMs >= 300 && fast.waitMs <= 300 + HEARTBEAT_MS, `waitMs ${fast.waitMs}: the real remaining drive, not an hour more`);
    rig.advance(fast.waitMs);
    b.say({ t: 'arrived', roundId: r.roundId, attempt: 1 });
    const over = a.last('roundOver');
    assert.ok(over, 'the valid finish counts');
    assert.ok(Math.abs(over.time * 1000 - legal) <= HEARTBEAT_MS + 100, `time ${over.time} s vs ${legal} ms`);
  } finally {
    rig.restore();
  }
});

// A launch read while the clock is capped (199 ms after the last beat, the next beat a heartbeat late), then
// the delayed beat 1 ms later. Before this fix the beat credited the full 200 ms, so the clock leapt 100 ms
// in that 1 ms and the drive came 99 ms short (199 ms with a later forward jump).
for (const withJump of [false, true]) {
  test(`P2-1 Worker Lobby: a launch just before a delayed beat keeps its drive (${withJump ? 'then a coupled forward jump: at most one heartbeat short' : 'no jump: never short'})`, async () => {
    const rig = await workerRig();
    try {
      const { a, b, r, lvl, legal } = race(rig);
      rig.advance(COUNTDOWN_MS); // real GO, on a beat
      rig.delayNextBeat(HEARTBEAT_MS); // the next heartbeat callback runs a full heartbeat late
      rig.advance(MAX_BEAT_MS - 1);
      b.say({ t: 'ping', c: 1 });
      const atLaunch = b.last('pong').now;
      b.say({ t: 'run', roundId: r.roundId, attempt: 1, choices: lvl.solution });
      const ack = b.last('runAck');
      assert.equal(ack?.result, 'win');
      assert.equal(ack.eligibleAt, atLaunch + legal, 'the deadline is issued at the capped reading');
      const launch = rig.real;
      const beats = rig.live()[0].next;
      rig.advance(1); // the delayed beat runs 1 ms after the launch
      assert.ok(rig.live()[0].next > beats, 'the delayed beat ran');
      b.say({ t: 'ping', c: 2 });
      assert.equal(b.last('pong').now - atLaunch, 1, 'the clock moved 1 ms in 1 ms, not a withheld heartbeat');
      // how much shorter than the real drive the finish may come: none, or one heartbeat for the jump
      const slack = withJump ? HEARTBEAT_MS : 0;
      if (withJump) {
        rig.advance(legal - 2000);
        rig.jump(HOUR); // Date.now and performance.now together
      }
      rig.advance(launch + legal - slack - 1 - rig.real);
      b.say({ t: 'arrived', roundId: r.roundId, attempt: 1 });
      const fast = b.last('rejected');
      assert.equal(fast?.reason, 'too-fast', `${slack + 1} ms before the real drive time: too fast`);
      assert.equal(fast.eligibleAt, ack.eligibleAt);
      assert.equal(a.last('roundOver'), undefined);
      rig.advance(slack + 1); // the real drive time
      b.say({ t: 'arrived', roundId: r.roundId, attempt: 1 });
      const over = a.last('roundOver');
      assert.ok(over, 'the valid finish counts at the real drive time');
      assert.equal(over.winnerId, b.s.sent.find((m) => m.t === 'hello').id);
    } finally {
      rig.restore();
    }
  });
}

test('P3 Node 18: the clock mocks install over a non-writable Performance.prototype.now and restore cleanly', () => {
  // Node 18's Performance.prototype.now is non-writable; simulate it here (Node 20+ has it writable).
  const proto = Object.getPrototypeOf(performance);
  const protoDesc = Object.getOwnPropertyDescriptor(proto, 'now');
  const ownBefore = Object.getOwnPropertyDescriptor(performance, 'now');
  const dateNow = Date.now;
  if (!protoDesc?.configurable) return; // cannot simulate on this runtime (nothing to restore either)
  Object.defineProperty(proto, 'now', { ...protoDesc, writable: false });
  try {
    assert.throws(() => { performance.now = () => 1; }, TypeError, 'plain assignment throws (strict ES module), as on Node 18');
    assert.equal(Date.now, dateNow);
    const restore = stubClocks(() => 42);
    try {
      assert.equal(performance.now(), 42);
      assert.equal(Date.now(), 42);
    } finally {
      restore();
    }
    assert.deepEqual(Object.getOwnPropertyDescriptor(performance, 'now'), ownBefore, 'the shadow is gone (or the own property is back)');
    assert.equal(Date.now, dateNow);
    assert.notEqual(performance.now(), 42);
  } finally {
    Object.defineProperty(proto, 'now', protoDesc);
    if (Date.now !== dateNow) Date.now = dateNow;
  }
});

test('P2-1 what this catches: the Node default clock on coupled Worker sources follows the jumps', () => {
  let src = 1_700_000_000_000;
  const restoreClocks = stubClocks(() => src); // restores itself if installing fails
  try {
    const rooms = createRooms(); // the default authorityClock, as the Lobby used it
    const mk = () => {
      const inbox = [];
      const c = rooms.open({ send: (s) => inbox.push(JSON.parse(s)), close() {} });
      return { c, say: (m) => rooms.message(c, JSON.stringify(m)), last: (t) => [...inbox].reverse().find((m) => m.t === t) };
    };
    const a = mk(), b = mk();
    a.say({ t: 'create', v: V, name: 'A' });
    b.say({ t: 'join', v: V, code: a.last('room').code, name: 'B' });
    a.say({ t: 'settings', pick: { type: 'level', level: 2 } });
    a.say({ t: 'start' });
    const r = a.last('round');
    const lvl = levelFor(r);
    src += COUNTDOWN_MS - 200;
    src += HOUR;
    b.say({ t: 'run', roundId: r.roundId, attempt: 1, choices: lvl.solution });
    assert.equal(b.last('runAck')?.result, 'win', 'the old Worker clock let the jump open the countdown');
    b.say({ t: 'arrived', roundId: r.roundId, attempt: 1 });
    assert.equal(b.last('rejected')?.reason, 'too-fast');
    src += HOUR;
    b.say({ t: 'arrived', roundId: r.roundId, attempt: 1 });
    assert.ok(a.last('roundOver'), '... and finish a 6 s drive at once');
    // and a backward jump froze it until the source caught up: an hour-long countdown
    a.say({ t: 'next' });
    const r2 = a.last('round');
    src -= HOUR;
    src += COUNTDOWN_MS + 600_000; // the countdown and ten more minutes really pass
    b.say({ t: 'run', roundId: r2.roundId, attempt: 1, choices: levelFor(r2).solution });
    assert.deepEqual([b.last('rejected').reason, b.last('rejected').waitMs], ['too-early', COUNTDOWN_MS], 'the countdown has not moved at all');
  } finally {
    restoreClocks();
  }
  // worker.js wires the heartbeat clock, not the default
  const worker = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
  assert.match(worker, /this\.clock = workerClock\(\);/);
  assert.match(worker, /createRooms\(\{ now: this\.clock \}\)/);
  assert.match(worker, /setInterval\(\(\) => this\.clock\.beat\(\), HEARTBEAT_MS\)/);
  const rooms = readFileSync(new URL('../rooms.js', import.meta.url), 'utf8');
  assert.doesNotMatch(rooms, /Cloudflare (documents|guarantees) (that )?performance\.now\(\) is monotonic/i);
});

// ---------------------------------------------------------------- P2-2 timer-based online finish

/** A real world.js Board without WebGL: real run() / buildRoute() / updateRun(), effects stubbed out. */
function headlessBoard(level) {
  const b = Object.create(Board.prototype);
  const part = () => ({ position: new THREE.Vector3(), rotation: new THREE.Euler(), userData: {} });
  Object.assign(b, {
    level, runs: [], mood: {}, folks: { goal: [] }, theme: { tod: 'day' }, animators: [], time: 0, shake: 0,
    root: { add() {}, remove() {} },
    train: { parts: [part()], offsets: [0], roll() {}, group: { visible: true } },
    resetTrain() {}, burstConfetti() {}, burstStars() {}, rainbow() {}, fireworks() {}, puff() {}, impact() {}, revealHill() {}, poseCrash() {},
  });
  return b;
}

/** Fake timers on a fake monotonic clock (the page's performance.now). */
function fakeTime(start = 500_000) {
  let mono = start;
  const timers = [];
  return {
    timers,
    now: () => mono,
    setTimer: (fn, ms) => { const t = { at: mono + ms, fn }; timers.push(t); return t; },
    clearTimer: (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
    /** Real time passes; timers run at their due time. No frame is drawn. */
    advance(ms) {
      const end = mono + ms;
      for (;;) {
        timers.sort((x, y) => x.at - y.at);
        const t = timers[0];
        if (!t || t.at > end) break;
        timers.shift();
        mono = Math.max(mono, t.at);
        t.fn();
      }
      mono = end;
    },
    /** Real time passes inside one task (a frame callback that runs before the due timer gets its turn). */
    skip(ms) { mono += ms; },
  };
}

/** The solution with one piece changed so the route crashes (the last piece if possible). */
function crashing(lvl, at = lvl.solution.length - 1) {
  for (const alt of ['S', 'L', 'R']) {
    if (alt === lvl.solution[at]) continue;
    const ch = [...lvl.solution];
    ch[at] = alt;
    if (simulate(lvl, ch).result === 'crash') return ch;
  }
  return null;
}

test('P2-2 online finish: the deadline passes with no frame at all (hidden tab) and the finish is still reported on time', () => {
  for (const n of [2, 77, 140]) {
    const lvl = generateLevel(campaignParams(n));
    const legal = legalFor(lvl);
    const ft = fakeTime();
    const board = headlessBoard(lvl);
    const arrivals = [];
    const t0 = ft.now();
    const run = board.run(lvl.solution, { speed: 1, clock: ft.now, setTimer: ft.setTimer, clearTimer: ft.clearTimer, onArrive: () => arrivals.push(ft.now() - t0) });
    assert.equal(ft.timers.length, 1, 'one finish timer for this attempt');
    ft.advance(legal - 1);
    assert.deepEqual(arrivals, [], `L${n}: not before the drive time`);
    ft.advance(1);
    assert.deepEqual(arrivals, [legal], `L${n}: reported exactly at the shared travel time, Board.updateRun never called`);
    assert.equal(run.lg.stopped, true, 'the logical train is at the station');
    assert.equal(run.state, 'moving', 'the picture has not moved: no frame was drawn');
    assert.equal(ft.timers.length, 0);
    // frames resume (the tab is shown again): the picture glides in; the finish is not reported twice
    for (let f = 0; f < 5000 && !run.done; f++) { ft.advance(16); board.updateRun(run, 0.016); }
    assert.equal(run.state, 'win');
    assert.deepEqual(arrivals, [legal]);
  }
});

test('P2-2 online finish: what this catches: without the timer a hidden tab sends no finish at all', () => {
  const lvl = generateLevel(campaignParams(2));
  const ft = fakeTime();
  const board = headlessBoard(lvl);
  let arrived = 0;
  // the old page: nothing but the render loop reported the arrival (a timer that never runs = no timer)
  board.run(lvl.solution, { speed: 1, clock: ft.now, setTimer: () => ({}), clearTimer: () => {}, onArrive: () => arrived++ });
  ft.advance(legalFor(lvl) + 60_000);
  assert.equal(arrived, 0);
});

test('P2-2 online finish: replacement, settlement and stop cancel the attempt\'s timer; crash routes and ghosts get none', () => {
  const lvl = generateLevel(campaignParams(40));
  const legal = legalFor(lvl);
  const ft = fakeTime();
  const board = headlessBoard(lvl);
  const got = [];
  const launch = (choices, tag, extra = {}) => board.run(choices, { speed: 1, clock: ft.now, setTimer: ft.setTimer, clearTimer: ft.clearTimer, onArrive: () => got.push([tag, ft.now()]), ...extra });
  // replacement: a new launch of this board's train cancels the old attempt's finish
  const t1 = ft.now();
  const first = launch(lvl.solution, 'first');
  ft.advance(1000);
  const t2 = ft.now();
  launch(lvl.solution, 'second');
  assert.equal(first.cancelled, true);
  assert.equal(ft.timers.length, 1, 'only the new attempt has a timer');
  ft.advance(legal);
  assert.deepEqual(got, [['second', t2 + legal]], `the first attempt (due at ${t1 + legal}) never reported`);
  // settlement: the round is decided while the train drives; neither the timer nor a later frame reports it
  got.length = 0;
  const settled = launch(lvl.solution, 'settled');
  ft.advance(legal / 2);
  board.settleRuns();
  assert.equal(ft.timers.length, 0);
  ft.advance(legal);
  for (let f = 0; f < 5000 && !settled.done; f++) { ft.advance(16); board.updateRun(settled, 0.016); }
  assert.equal(settled.state, 'win', 'the picture still finishes its drive');
  assert.deepEqual(got, [], 'but no finish is reported after settlement');
  // stopPlayerRun (a refused attempt) and stopRuns cancel too
  for (const stop of ['stopPlayerRun', 'stopRuns']) {
    launch(lvl.solution, stop);
    board[stop]();
    assert.equal(ft.timers.length, 0, stop);
    ft.advance(legal + 10);
  }
  assert.deepEqual(got, []);
  // a crash route never gets a finish timer (and never reports an arrival)
  const crash = crashing(lvl);
  assert.ok(crash);
  const c = launch(crash, 'crash');
  assert.equal(ft.timers.length, 0, 'no timer for a crash route');
  for (let f = 0; f < 5000 && !c.done; f++) { ft.advance(16); board.updateRun(c, 0.016); }
  assert.equal(c.state, 'crash');
  // ghosts (other players' trains) never report
  board.run(lvl.solution, { ghost: true, clock: ft.now, setTimer: ft.setTimer, clearTimer: ft.clearTimer, onArrive: () => got.push(['ghost']) });
  assert.equal(ft.timers.length, 0, 'no timer for a ghost');
  ft.advance(legal + 10);
  assert.deepEqual(got, []);
  // the render loop reaching the station first (a visible tab) reports once and clears the timer
  const t3 = ft.now();
  const vis = launch(lvl.solution, 'visible');
  ft.skip(legal); // the frame at the deadline runs before the timer
  board.updateRun(vis, 0.016);
  assert.deepEqual(got, [['visible', t3 + legal]]);
  assert.equal(ft.timers.length, 0, 'the frame path cleared the timer');
  ft.advance(10_000);
  assert.equal(got.length, 1, 'reported once');
});

test('P2-2 main.js: the finish is settled with the round and the game; the page keeps the clock-driven launch', () => {
  const apply = main.slice(main.indexOf('function applyResult('), main.indexOf('// The server did not accept a run'));
  assert.match(apply, /game\.roundOver = true;[\s\S]*me\.board\.settleRuns\(\);/);
  const end = main.slice(main.indexOf('function endGame()'), main.indexOf('function beginMatch('));
  assert.match(end, /p\.board\?\.settleRuns\(\)/);
  const launch = main.slice(main.indexOf('function launch(p)'), main.indexOf('/** What a launch does on the way'));
  assert.match(launch, /clock: g\.mode === 'online' \? \(\) => performance\.now\(\) : undefined/);
  assert.match(launch, /\.\.\.whileLive\(live, launchHandlers\(p, g, single\)\)/);
});

// ---------------------------------------------------------------- P3-1 local settlement

/** The status line renderPanel draws for a state (main.js), read from the page source. */
const PANEL_TEXT = (() => {
  const m = main.match(/\{ build: '', running: '([^']*)', crashed: '([^']*)', arriving: '[^']*', won: '([^']*)', done: '([^']*)' \}\[p\.state\]/);
  assert.ok(m, 'renderPanel status map');
  return { build: '', running: m[1], crashed: m[2], won: m[3], done: m[4] };
})();

/**
 * A local race of four on real (headless) boards, frame-driven like main.js local mode: the winner drives
 * the solution; `driver` drives a route that crashes late, so it is still on its way when the winner
 * arrives; `crasher` crashes just before the winner arrives, so it is holding its crash pose; `builder`
 * never launches. The handlers are main.js launchHandlers reduced to the state they set, behind the same
 * live guard. settle: the settlement main.js arrived() applies ('new': settleLocal; 'old': build → done).
 */
function localRace(settle) {
  const lvl = generateLevel(campaignParams(12));
  const g = { mode: 'local', roundOver: false };
  const mk = (name) => ({ name, state: 'build', board: headlessBoard(lvl), run: null });
  const [winner, driver, crasher, builder] = ['W', 'D', 'C', 'B'].map(mk);
  const players = [winner, driver, crasher, builder];
  const at = {};
  function arrived(p) {
    p.state = 'won';
    if (g.roundOver) return;
    g.roundOver = true;
    at.settled = { driver: [driver.state, driver.run.state], crasher: [crasher.state, crasher.run.state, crasher.run.done] };
    if (settle === 'new') settleLocal(players, p);
    else for (const q of players) if (q !== p && q.state === 'build') q.state = 'done';
  }
  const live = () => !g.roundOver;
  const launch = (p, choices) => {
    p.state = 'running';
    p.run = p.board.run(choices, whileLive(live, {
      onCrash: () => { p.state = 'crashed'; },
      onArrive: () => arrived(p),
      onDone: (outcome) => { if (outcome === 'crash' && !g.roundOver && p.state === 'crashed') p.state = 'build'; },
    }));
  };
  // how many frames the winner needs, and how many the early crash takes: launch the crasher so it crashes
  // 10 frames before the winner arrives (its crash pose lasts longer than that)
  const frames = (choices) => { const b = headlessBoard(lvl); const r = b.run(choices, {}); let f = 0; while (r.state === 'moving') { b.updateRun(r, 1 / 60); f++; } return f; };
  const early = crashing(lvl, 0);
  const late = crashing(lvl);
  assert.ok(early && late);
  const winF = frames(lvl.solution), crashF = frames(early), lateF = frames(late);
  assert.ok(winF > crashF + 20 && lateF > 60);
  const driverAt = Math.max(1, winF - lateF + 30); // still on its way 30 frames after the winner arrives
  launch(winner, lvl.solution);
  for (let f = 1; f < 20_000; f++) {
    if (f === driverAt) launch(driver, late);
    if (f === winF - crashF - 10) launch(crasher, early);
    for (const p of players) if (p.run && !p.run.done) p.board.updateRun(p.run, 1 / 60);
    if (players.every((p) => !p.run || p.run.done)) break;
  }
  return { players: { winner, driver, crasher, builder }, at };
}

test('P3-1 local settlement: a loser still driving or holding a crash pose ends "done", not "Choo choo!" / "Oops!"', () => {
  const fixed = localRace('new');
  // at the winning moment: one loser was driving, one was in its crash pose
  assert.deepEqual(fixed.at.settled.driver, ['running', 'moving']);
  assert.deepEqual(fixed.at.settled.crasher, ['crashed', 'crash', undefined]);
  const s = Object.fromEntries(Object.entries(fixed.players).map(([k, p]) => [k, p.state]));
  assert.deepEqual(s, { winner: 'won', driver: 'done', crasher: 'done', builder: 'done' });
  assert.equal(fixed.players.driver.run.state, 'crash', 'the driving loser did reach its crash after the settlement');
  for (const k of ['driver', 'crasher', 'builder']) assert.equal(PANEL_TEXT[fixed.players[k].state], PANEL_TEXT.done);
  // what this catches: the old loop only settled players who were still building
  const old = localRace('old');
  assert.equal(old.players.driver.state, 'running');
  assert.equal(PANEL_TEXT[old.players.driver.state], '🚂 Choo choo!');
  assert.equal(old.players.crasher.state, 'crashed');
  assert.equal(PANEL_TEXT[old.players.crasher.state], '💥 Oops!');
});

test('P3-1 settleLocal: every nonwinner is done whatever its state; main.js arrived() uses it', () => {
  const ps = ['build', 'running', 'crashed', 'arriving', 'won'].map((state) => ({ state }));
  settleLocal(ps, ps[1]);
  assert.deepEqual(ps.map((p) => p.state), ['done', 'running', 'done', 'done', 'done']);
  const arrived = main.slice(main.indexOf('function arrived(p)'), main.indexOf('function singleResult('));
  const local = arrived.slice(arrived.indexOf("if (game.mode === 'local')"));
  assert.match(local, /settleLocal\(game\.players, p\);/);
  assert.doesNotMatch(local, /q\.state === 'build'\) q\.state = 'done'/, 'the build-only settlement is gone');
});

// ---------------------------------------------------------------- P3-2 close codes at the drop threshold

/** A client on rooms.js (fixed clock: no refill) flooded to exactly MAX_DROPS drops: one more drop closes it. */
function atThreshold(rooms) {
  const closed = [];
  const c = rooms.open({ send() {}, close: (code, reason) => closed.push({ code, reason }) });
  for (let i = 0; i < RATE.burst + MAX_DROPS; i++) rooms.frame(c, '{"t":"ping"}');
  assert.equal(c.drops, MAX_DROPS);
  assert.equal(c.tokens < 1, true);
  assert.deepEqual(closed, [], 'not closed yet: the next drop would be the 1008');
  return { c, closed };
}

test('P3-2 rooms.frame: at the drop threshold an oversized frame still closes 1009 and in-limit binary 1003 (not 1008)', () => {
  const rooms = createRooms({ now: () => 1000 });
  for (const [data, code] of [
    [new Uint8Array(MAX_FRAME_BYTES + 1), 1009], [new ArrayBuffer(MAX_FRAME_BYTES + 1), 1009], ['x'.repeat(MAX_FRAME_BYTES + 1), 1009],
    [new Uint8Array(3), 1003], [new ArrayBuffer(MAX_FRAME_BYTES), 1003],
  ]) {
    const { c, closed } = atThreshold(rooms);
    rooms.frame(c, data);
    assert.deepEqual(closed.map((x) => x.code), [code], `${Object.prototype.toString.call(data)} → ${code}`);
    assert.equal(c.drops, MAX_DROPS + 1, 'the frame was still charged (counted as a drop)');
  }
  // the depleted text flood still ends in 1008
  const { c, closed } = atThreshold(rooms);
  rooms.frame(c, '{"t":"ping"}');
  assert.deepEqual(closed, [{ code: 1008, reason: 'too many messages' }]);
  // a fresh socket: the frame is charged a token, same codes as before
  const fresh = [];
  const f = rooms.open({ send() {}, close: (code) => fresh.push(code) });
  rooms.frame(f, new Uint8Array(MAX_FRAME_BYTES + 1));
  assert.deepEqual(fresh, [1009]);
  assert.equal(f.tokens, RATE.burst - 1);
});

test('P3-2 Worker adapter: an oversized binary at the drop threshold closes 1009, like Node\'s ws maxPayload', async () => {
  const rig = await workerRig(); // the clock source stands still: no refill while flooding
  try {
    for (const [make, code] of [[() => new Uint8Array(MAX_FRAME_BYTES + 1).buffer, 1009], [() => 'x'.repeat(MAX_FRAME_BYTES + 1), 1009], [() => new Uint8Array(3).buffer, 1003], [() => '{"t":"ping"}', 1008]]) {
      const x = rig.connect();
      for (let i = 0; i < RATE.burst + MAX_DROPS; i++) x.say('{"t":"ping"}');
      assert.deepEqual(x.s.closed, [], 'at the threshold, still open');
      x.s.emit('message', { data: make() });
      assert.deepEqual(x.s.closed.map((c) => c.code), [code]);
    }
  } finally {
    rig.restore();
  }
});

// ---------------------------------------------------------------- P3-3 avatar length boundary

test('P3-3 avatar filter: a 16-unit sequence is accepted, the same kind of sequence one unit longer is refused', () => {
  const seg = new Intl.Segmenter('en', { granularity: 'grapheme' });
  const graphemes = (s) => [...seg.segment(s)].length;
  const Z = '‍', VS = '️';
  const [man, woman, girl, boy, baby] = ['\u{1F468}', '\u{1F469}', '\u{1F467}', '\u{1F466}', '\u{1F476}'];
  const light = '\u{1F3FB}', medium = '\u{1F3FD}', dark = '\u{1F3FE}';
  const tags = (s) => [...s].map((ch) => String.fromCodePoint(0xE0000 + ch.charCodeAt(0))).join('') + '\u{E007F}';
  assert.equal(MAX_EMOJI_UNITS, 16);
  // exactly 16 UTF-16 units, one grapheme: accepted on server and browser
  const accepted = [
    man + light + Z + [woman, girl, boy, baby].join(Z), // a family of five, one skin tone
    '\u{1F3F4}' + tags('gbengl'), // a black flag with a six-letter tag sequence
  ];
  // the same kinds of sequence, 17 units, still one grapheme: refused only for the length
  const refused = [
    man + light + Z + [woman, girl, boy, baby].join(Z) + VS, // the family above + VS16 on the baby
    [man + light, woman + medium, girl + dark, boy].join(Z), // a family of four, three skin tones
    [man, woman, girl, boy, baby, baby].join(Z), // a family of six
    '\u{1F3F4}' + VS + tags('gbengl'), // the flag above + VS16
  ];
  // and their shorter siblings (same shape, within the limit) are accepted: the length is the only reason
  const siblings = [
    [man, woman, girl, boy, baby].join(Z) + VS, // VS16 on the baby is fine (15)
    [man + light, woman + medium, girl + dark].join(Z), // three skin tones are fine (14)
    '\u{1F3F4}' + VS + tags('gbsct'), // VS16 + tags is fine (15)
  ];
  for (const v of accepted) {
    assert.equal(v.length, 16, JSON.stringify(v));
    assert.equal(graphemes(v), 1);
    assert.equal(isEmojiAvatar(v), true, JSON.stringify(v));
    assert.equal(cleanAvatar(v), v);
    assert.equal(avatarIcon(v), v);
  }
  for (const v of refused) {
    assert.equal(v.length, 17, JSON.stringify(v));
    assert.equal(graphemes(v), 1, 'one glyph, so only the length can refuse it');
    assert.equal(isEmojiAvatar(v), false, JSON.stringify(v));
    assert.equal(cleanAvatar(v), null);
    assert.equal(avatarIcon(v), null);
  }
  for (const v of siblings) {
    assert.ok(v.length < 16);
    assert.equal(isEmojiAvatar(v), true, JSON.stringify(v));
  }
});
