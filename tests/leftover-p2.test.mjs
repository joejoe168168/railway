// Fix batch 1 (leftover P2 findings of the PR #8 re-review). One section per finding:
//   P2-1 monotonic room clock         P2-2 render-independent online finish
//   P2-3 one Create/Join in flight     P2-4 one idempotent results path
//   P2-5 score body limits (Node + Worker adapters)   P2-6 score retries repair the whole-game board
// No browser: P2-2 drives the real world.js Board.run / updateRun in Node with simulated frames and fake
// timers (the finish timer, world.js armFinish; see also leftover-r2.test.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import * as THREE from 'three';
import { createRooms, authorityClock, COUNTDOWN_MS, PROTOCOL_VERSION as V } from '../rooms.js';
import { createScores, bodyReader, MAX_BODY_BYTES, TOO_LARGE } from '../scores.js';
import { generateLevel, campaignParams, randomParams, simulate } from '../public/js/level.js';
import { TRAIN_VMAX } from '../public/js/travel.js';
import { Board, VISUAL_CATCHUP, MAX_CATCHUP_DT } from '../public/js/world.js';
import { Net, CLIENT_PROTOCOL } from '../public/js/net.js';
import { resultToApply } from '../public/js/standings.js';
import { expectedTravelMs } from './expected-travel.mjs';

const main = readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');

function lcg(seed = 42) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
}
const levelFor = (round) => generateLevel(round.level ? campaignParams(round.level) : randomParams(round.difficulty, round.seed));
const legalFor = (lvl) => expectedTravelMs(simulate(lvl, lvl.solution).steps);

/** Fake sockets on a rooms instance (same shape as party.test.mjs). */
function client(rooms) {
  const inbox = [];
  const closed = [];
  const c = rooms.open({ send: (s) => inbox.push(JSON.parse(s)), close: (code, reason) => closed.push({ code, reason }) });
  const say = (m) => rooms.message(c, JSON.stringify(m));
  const last = (type) => [...inbox].reverse().find((m) => m.t === type);
  return { c, inbox, closed, say, last };
}

// ---------------------------------------------------------------- P2-1 monotonic room clock

/**
 * Rooms on the production clock path: the wall clock is Date.now (stubbed here so it can be stepped) and
 * the monotonic source is injected. advance() moves real time (both clocks); stepWall() is an NTP / manual
 * adjustment that moves only the wall clock.
 */
function steppedRig() {
  const realNow = Date.now;
  let wall = 1_700_000_000_000, mono = 40_000;
  Date.now = () => wall;
  const rooms = createRooms({ mono: () => mono, random: lcg(3) });
  return {
    rooms,
    advance(ms) { wall += ms; mono += ms; },
    stepWall(ms) { wall += ms; },
    restore() { Date.now = realNow; },
  };
}

test('P2-1 room clock: a forward wall-clock step can neither open the countdown nor shorten the drive', () => {
  const rig = steppedRig();
  try {
    const a = client(rig.rooms), b = client(rig.rooms);
    a.say({ t: 'create', v: V, name: 'A' });
    b.say({ t: 'join', v: V, code: a.last('room').code, name: 'B' });
    a.say({ t: 'settings', pick: { type: 'level', level: 2 } });
    a.say({ t: 'start' });
    const r = a.last('round');
    const lvl = levelFor(r);
    const legal = legalFor(lvl);
    assert.ok(legal > 6000, `Adventure 2 drives ${legal} ms`);
    // countdown: 200 ms before GO the server clock jumps an hour ahead; GO has not come
    rig.advance(COUNTDOWN_MS - 200);
    rig.stepWall(3_600_000);
    b.say({ t: 'run', roundId: r.roundId, attempt: 1, choices: lvl.solution });
    const early = b.last('rejected');
    assert.equal(early?.reason, 'too-early', 'the jump did not open the countdown');
    assert.equal(early.waitMs, 200);
    assert.equal(early.startAt, r.startAt, 'the same startAt the round announced');
    // the real countdown ends: the launch counts
    rig.advance(200);
    b.say({ t: 'run', roundId: r.roundId, attempt: 1, choices: lvl.solution });
    const ack = b.last('runAck');
    assert.equal(ack.result, 'win');
    const launchAt = r.startAt; // server time of the accepted launch (GO, exactly)
    assert.equal(ack.eligibleAt, launchAt + legal);
    // mid-drive the clock jumps another hour ahead: the finish is still 500 ms too fast
    rig.advance(legal - 2000);
    rig.stepWall(3_600_000);
    rig.advance(1500);
    b.say({ t: 'arrived', roundId: r.roundId, attempt: 1 });
    const fast = b.last('rejected');
    assert.equal(fast?.reason, 'too-fast', 'two hours of wall clock are not a drive');
    assert.deepEqual([fast.eligibleAt, fast.waitMs], [launchAt + legal, 500]);
    assert.equal(a.last('roundOver'), undefined);
    rig.advance(500);
    b.say({ t: 'arrived', roundId: r.roundId, attempt: 1 });
    const over = a.last('roundOver');
    assert.equal(over.winnerId, b.c.id);
    assert.equal(over.time, Math.round(legal / 100) / 10, 'finish time = real drive time, not the jumps');
    // timestamps sent to clients come from the same clock: pong.now moves with real time only
    b.say({ t: 'ping', c: 1 });
    const p1 = b.last('pong').now;
    rig.stepWall(86_400_000);
    rig.advance(250);
    b.say({ t: 'ping', c: 2 });
    assert.equal(b.last('pong').now - p1, 250);
  } finally {
    rig.restore();
  }
});

test('P2-1 room clock: a backward wall-clock step neither delays a valid finish nor inflates the wait', () => {
  const rig = steppedRig();
  try {
    const a = client(rig.rooms), b = client(rig.rooms);
    a.say({ t: 'create', v: V, name: 'A' });
    b.say({ t: 'join', v: V, code: a.last('room').code, name: 'B' });
    a.say({ t: 'settings', pick: { type: 'level', level: 2 } });
    a.say({ t: 'start' });
    const r = a.last('round');
    const lvl = levelFor(r);
    const legal = legalFor(lvl);
    // the clock jumps back an hour during the countdown: GO still comes on time
    rig.advance(COUNTDOWN_MS - 1000);
    rig.stepWall(-3_600_000);
    rig.advance(1000);
    b.say({ t: 'run', roundId: r.roundId, attempt: 1, choices: lvl.solution });
    assert.equal(b.last('runAck')?.attempt, 1, 'launch accepted at GO');
    // and back again mid-drive: the wait the server quotes is the real remaining drive, not an hour more
    rig.advance(legal - 300);
    rig.stepWall(-3_600_000);
    b.say({ t: 'arrived', roundId: r.roundId, attempt: 1 });
    assert.deepEqual([b.last('rejected').reason, b.last('rejected').waitMs], ['too-fast', 300]);
    rig.advance(300);
    b.say({ t: 'arrived', roundId: r.roundId, attempt: 1 });
    const over = a.last('roundOver');
    assert.equal(over?.winnerId, b.c.id, 'the valid finish counts on time');
    assert.equal(over.time, Math.round(legal / 100) / 10);
  } finally {
    rig.restore();
  }
});

test('P2-1 room clock: the production default is monotonic, anchored once to the wall clock', () => {
  const realNow = Date.now;
  try {
    const rooms = createRooms();
    const before = realNow();
    Date.now = () => realNow() + 3_600_000; // the server clock steps an hour after start-up
    const a = client(rooms);
    const hello = a.last('hello');
    assert.ok(Math.abs(hello.now - before) < 5000, `hello.now ignores the step (${hello.now - before} ms)`);
    a.say({ t: 'create', v: V, name: 'A' });
    a.say({ t: 'start' });
    const r = a.last('round');
    assert.ok(Math.abs(r.startAt - (before + COUNTDOWN_MS)) < 5000, 'startAt from the monotonic clock');
    // no monotonic source may make it run backwards
    let m = 100;
    const clock = authorityClock({ wall: () => 5000, mono: () => m });
    m = 150;
    assert.equal(clock(), 5050);
    m = 120;
    assert.equal(clock(), 5050, 'never backwards');
    m = 200;
    assert.equal(clock(), 5100);
  } finally {
    Date.now = realNow;
  }
  const src = readFileSync(new URL('../rooms.js', import.meta.url), 'utf8');
  assert.match(src, /const now = opts\.now \|\| authorityClock\(/);
  assert.doesNotMatch(src, /opts\.now \|\| Date\.now/);
});

// ---------------------------------------------------------------- P2-2 render-independent finish

/** A real world.js Board without WebGL: real run() / buildRoute() / updateRun(), effects stubbed out. */
function headlessBoard(level) {
  const b = Object.create(Board.prototype);
  const part = () => ({ position: new THREE.Vector3(), rotation: new THREE.Euler(), userData: {} });
  Object.assign(b, {
    level, runs: [], mood: {}, folks: { goal: [] }, theme: { tod: 'day' }, animators: [], time: 0, shake: 0,
    train: { parts: [part()], offsets: [0], roll() {}, group: { visible: true } },
    resetTrain() {}, burstConfetti() {}, burstStars() {}, rainbow() {}, fireworks() {}, puff() {}, impact() {}, revealHill() {}, poseCrash() {},
  });
  return b;
}

/**
 * Launch the solution on a board and play frames of `frames` ms (cycled) like main.js frame(): each frame
 * updates the run with dt = min(0.05, raw / 1000). clock: online (performance.now-driven) or not.
 * timers: the page's event loop runs the run's finish timer (world.js armFinish) at its due time, between
 * frames; false = frames only (the old arrival path, kept to show what the timer fixes).
 * Returns the time from launch to onArrive (the finish the page sends) and the largest frame used.
 */
function driveFrames(level, frames, { clock = true, timers = true } = {}) {
  const b = headlessBoard(level);
  let mono = 123_456;
  let arrivedAt = null, done = false;
  const pending = [];
  const setTimer = (fn, ms) => { const t = { at: mono + ms, fn }; if (timers) pending.push(t); return t; };
  const clearTimer = (t) => { const i = pending.indexOf(t); if (i >= 0) pending.splice(i, 1); };
  const run = b.run(level.solution, { speed: 1, clock: clock ? () => mono : undefined, setTimer, clearTimer, onArrive: () => { arrivedAt ??= mono; }, onDone: () => { done = true; } });
  const launch = mono;
  let maxFrame = 0;
  for (let f = 0; f < 500_000 && !done; f++) {
    const raw = frames[f % frames.length];
    const end = mono + raw;
    for (;;) { // timers due before this frame run first, at their own time
      pending.sort((x, y) => x.at - y.at);
      if (!pending.length || pending[0].at > end) break;
      const t = pending.shift();
      mono = Math.max(mono, t.at);
      t.fn();
    }
    mono = end;
    if (arrivedAt === null) maxFrame = Math.max(maxFrame, raw);
    const d0 = run.d;
    b.updateRun(run, Math.min(0.05, raw / 1000));
    if (clock) {
      // the picture never jumps: at most VISUAL_CATCHUP × top speed over (capped) real time
      const bound = TRAIN_VMAX * VISUAL_CATCHUP * Math.min(MAX_CATCHUP_DT, raw / 1000);
      assert.ok(run.d - d0 <= bound + 1e-9, `frame ${f}: moved ${run.d - d0} > ${bound}`);
    }
  }
  assert.ok(done, 'the run finished (the picture reached the station)');
  assert.equal(run.state, 'win');
  return { elapsed: arrivedAt - launch, maxFrame };
}

test('P2-2 online finish: the same launch finishes at the drive time on any frame rate (slow, irregular, stalled)', () => {
  const FRAMES = [
    ['60 fps', [1000 / 60]], ['15 fps', [1000 / 15]], ['7 fps', [143]],
    ['irregular', [16, 120, 33, 250, 16, 70, 9, 180]], ['stall', [16, 16, 16, 2500, 16, 33]],
  ];
  for (const n of [2, 77, 140]) {
    const lvl = generateLevel(campaignParams(n));
    const legal = legalFor(lvl);
    const results = [];
    for (const [name, frames] of FRAMES) {
      const { elapsed } = driveFrames(lvl, frames);
      // the finish timer reports it at the shared travel time: never earlier, and no frame of lateness
      assert.ok(elapsed >= legal - 1 && elapsed <= legal, `L${n} ${name}: arrived after ${elapsed} ms, legal ${legal} ms`);
      results.push(elapsed);
    }
    // identical launches on very different devices finish at the same moment
    assert.ok(Math.max(...results) - Math.min(...results) <= 1, `L${n}: ${results}`);
    // what the timer fixes: with frames alone the finish waited for the next frame (here the 2.5 s stall)
    const { elapsed: framesOnly, maxFrame } = driveFrames(lvl, FRAMES[4][1], { timers: false });
    assert.ok(framesOnly >= legal - 1 && framesOnly <= legal + maxFrame);
  }
  {
    // a stall across the deadline: frames alone were late by most of the stall, the timer is not
    const lvl = generateLevel(campaignParams(2));
    const legal = legalFor(lvl);
    const lead = Math.floor(legal / 16) - 2; // 16 ms frames up to just before the deadline, then a 2.5 s stall
    const frames = [...Array(lead).fill(16), 2500, ...Array(200).fill(16)];
    assert.ok(driveFrames(lvl, frames, { timers: false }).elapsed > legal + 2000, 'frames only: the finish waited for the stall to end');
    assert.equal(driveFrames(lvl, frames).elapsed, legal, 'finish timer: on time through the stall');
  }
  // the old frame-summed drive (dt capped at 50 ms) lags at 15 fps: what this test would have caught
  const lvl = generateLevel(campaignParams(2));
  const legal = legalFor(lvl);
  const old = driveFrames(lvl, [1000 / 15], { clock: false, timers: false }).elapsed;
  assert.ok(old > legal * 1.25, `frame-summed: ${old} ms vs ${legal} ms`);
  // single player keeps the frame-driven train (pauses, the Turbo add-on and timeScale still apply)
  assert.ok(Math.abs(driveFrames(lvl, [1000 / 60], { clock: false }).elapsed - legal) < 40);
});

test('P2-2 online finish: the page drives online trains from performance.now, single player from frames', () => {
  const launch = main.slice(main.indexOf('function launch(p)'), main.indexOf('// Single player: a crash costs a star'));
  assert.match(launch, /clock: g\.mode === 'online' \? \(\) => performance\.now\(\) : undefined/);
  assert.match(launch, /onArrive: \(\) => \{ if \(game === g\) arrived\(p\); \}/);
  const world = readFileSync(new URL('../public/js/world.js', import.meta.url), 'utf8');
  assert.match(world, /for \(const run of this\.runs\) this\.updateRun\(run, dt\);/, 'Board.update drives every run through updateRun');
});

// ---------------------------------------------------------------- P2-3 one Create / Join in flight

class FakeWS {
  static all = [];
  constructor(url) { this.url = url; this.readyState = 0; this.sent = []; FakeWS.all.push(this); }
  send(s) { this.sent.push(JSON.parse(s)); }
  close() { if (this.readyState === 3) return; this.readyState = 3; setTimeout(() => this.onclose?.(), 0); }
  open() { this.readyState = 1; this.onopen?.(); }
  msg(m) { this.onmessage?.({ data: JSON.stringify(m) }); }
  drop() { this.readyState = 3; this.onclose?.(); } // the server or the network closed it
}

async function withFakeSocket(fn) {
  const realWS = globalThis.WebSocket, realLoc = globalThis.location;
  globalThis.WebSocket = FakeWS;
  globalThis.location = { protocol: 'http:', host: 'test' };
  try { await fn(); } finally {
    globalThis.WebSocket = realWS;
    globalThis.location = realLoc;
    await new Promise((r) => setTimeout(r, 1000)); // let the fake sockets' close / ping timers run out
  }
}

/** Net with manual request timers; connected() opens a socket that has said hello. */
function rigNet() {
  const timers = [];
  const net = new Net({ setTimer: (fn, ms) => { const t = { fn, ms, on: true }; timers.push(t); return t; }, clearTimer: (t) => { t.on = false; } });
  const lost = [], answers = [];
  net.on('requestLost', (e) => lost.push(e.reason));
  // what main.js does with a claimed answer: settle the attempt
  for (const t of ['room', 'error']) net.on(t, (m) => { if (net.claims(m)) { net.settle(); answers.push(m); } });
  const fire = () => { for (const t of timers.splice(0)) if (t.on) t.fn(); };
  const connected = async () => {
    const p = net.connect();
    const s = FakeWS.all.at(-1);
    s.open();
    s.msg({ t: 'hello', id: '1', v: CLIENT_PROTOCOL, minV: CLIENT_PROTOCOL, now: 1 });
    await p;
    return s;
  };
  return { net, timers, lost, answers, fire, connected };
}

test('P2-3 Create/Join: one request in flight; an overlapping click is refused until the answer', async () => {
  await withFakeSocket(async () => {
    const { net, answers, connected, timers } = rigNet();
    // Create clicked: the request goes out and waits
    const create = net.startAttempt();
    const s = await connected();
    assert.equal(net.request(create, { t: 'create', v: CLIENT_PROTOCOL }), true);
    assert.equal(timers.length, 1, 'the request has a deadline');
    // Join clicked meanwhile (the old page re-enabled the buttons after the handshake): refused
    assert.equal(net.busy, true);
    assert.equal(net.startAttempt(), 0);
    assert.equal(net.request(create, { t: 'join', v: CLIENT_PROTOCOL, code: 'ABCD' }), false);
    assert.deepEqual(s.sent.filter((m) => m.t === 'create' || m.t === 'join').map((m) => m.t), ['create']);
    // the answer to Create settles it; the deadline is cancelled; a new attempt may start
    s.msg({ t: 'room', code: 'WXYZ', req: create });
    assert.deepEqual(answers.map((m) => m.code), ['WXYZ']);
    assert.equal(timers[0].on, false);
    assert.equal(net.busy, false);
    // an error answer ends an attempt too (the socket stays: the server did nothing)
    const join = net.startAttempt();
    assert.ok(join > create);
    assert.equal(net.request(join, { t: 'join', v: CLIENT_PROTOCOL, code: 'NOPE' }), true);
    s.msg({ t: 'error', msg: 'Room not found. Check the code.', req: join });
    assert.equal(net.busy, false);
    assert.equal(net.connected, true);
    net.close();
  });
  // the page keeps both buttons disabled for the whole attempt
  const connect = main.slice(main.indexOf('async function onlineConnect()'), main.indexOf("$('#online-create').addEventListener"));
  assert.match(connect, /if \(connecting \|\| net\.busy\) return null;/);
  assert.match(connect, /if \(!net\.isCurrent\(attempt\)\) setConnecting\(net\.busy\);/, 'only an ended attempt unlocks the buttons');
  assert.doesNotMatch(connect, /if \(net\.isCurrent\(attempt\) \|\| !net\.attempt\) setConnecting\(false\)/, 'the old unlock after the handshake is gone');
  assert.match(main, /net\.on\('requestLost', /);
});

test('P2-3 Create/Join: no answer → timeout, socket closed (the server drops the membership), late answer ignored', async () => {
  // server side: the join was acted on, but its answer never reached the page
  const rooms = createRooms({ now: () => 1000, random: lcg(9) });
  const host = client(rooms);
  host.say({ t: 'create', v: V, name: 'Host' });
  const guest = client(rooms);
  guest.say({ t: 'join', v: V, req: 1, code: host.last('room').code, name: 'Guest' });
  assert.equal(host.last('room').players.length, 2, 'the server put the guest in the room');
  await withFakeSocket(async () => {
    const { net, lost, answers, fire, connected } = rigNet();
    const att = net.startAttempt();
    const s = await connected();
    net.request(att, { t: 'join', v: CLIENT_PROTOCOL, code: 'ABCD' });
    fire(); // the deadline passes with no answer: the outcome is unknown
    assert.deepEqual(lost, ['timeout']);
    assert.equal(s.readyState, 3, 'the socket is closed');
    assert.equal(net.busy, false, 'Create / Join can be used again');
    s.msg({ t: 'room', code: 'ABCD', req: att });
    assert.equal(answers.length, 0, 'a late answer on the closed socket is ignored');
    // the socket closing under a pending request: same outcome, no wait for the deadline
    const att2 = net.startAttempt();
    const s2 = await connected();
    net.request(att2, { t: 'create', v: CLIENT_PROTOCOL });
    s2.drop();
    assert.deepEqual(lost, ['timeout', 'closed']);
    assert.equal(net.busy, false);
  });
  // the page's close is what clears the membership on the server
  rooms.close(guest.c);
  assert.equal(host.last('room').players.length, 1, 'closing the socket took the guest out of the room');
});

// ---------------------------------------------------------------- P2-4 one idempotent results path

/**
 * The page's result handling (main.js room / roundOver handlers) reduced to what decides it: the store
 * of `last`, the shared gate resultToApply, and what applying does (settle the board, show the results).
 * gate: the real resultToApply, or the old check (`online.last.roundId === m.roundId`).
 */
function page(myId, gate = 'new') {
  const p = { online: null, game: null, applied: [] };
  const apply = (m) => {
    p.applied.push(m.roundId);
    p.online.last = m;
    if (p.game?.roundId === m.roundId) p.game.roundOver = true;
  };
  p.onRound = (m) => { p.online = { ...p.online, state: 'playing', roundId: m.roundId, last: null }; p.game = { roundId: m.roundId, roundOver: false }; };
  p.onRoom = (m) => {
    const prev = p.online;
    const results = m.state === 'roundOver' || m.state === 'over';
    p.online = { ...(prev || {}), hostId: m.hostId, state: m.state, last: results ? (m.last || prev?.last || null) : null };
    if (results && gate === 'new') { const fresh = resultToApply(p.online, m, 'room'); if (fresh) apply(fresh); }
  };
  p.onRoundOver = (m) => {
    if (gate === 'new') { const fresh = resultToApply(p.online, m, 'roundOver'); if (fresh) apply(fresh); return; }
    if (p.online.last && p.online.last.roundId === m.roundId) return; // the old check
    p.online.state = m.final ? 'over' : 'roundOver';
    apply(m);
  };
  // the host's Next button is on the results of a settled round
  p.hostCanNext = () => !!p.game?.roundOver && p.online.hostId === myId && p.online.state === 'roundOver' && p.online.last?.roundId === p.game.roundId;
  return p;
}

test('P2-4 results: missed roundOver → host-handoff snapshot → replayed roundOver: applied once, the new host gets Next', () => {
  let t = 9_000_000;
  const rooms = createRooms({ now: () => t, random: lcg(5) });
  const [a, b, c] = [client(rooms), client(rooms), client(rooms)];
  a.say({ t: 'create', v: V, name: 'A' });
  const code = a.last('room').code;
  b.say({ t: 'join', v: V, code, name: 'B' });
  c.say({ t: 'join', v: V, code, name: 'C' });
  a.say({ t: 'settings', rounds: 3 });
  a.say({ t: 'start' });
  const r = b.last('round');
  const lvl = levelFor(r);
  const pages = { new: page(b.c.id), old: page(b.c.id, 'old') };
  for (const p of Object.values(pages)) { p.onRoom(b.last('room')); p.onRound(r); }
  t += COUNTDOWN_MS;
  // B and C both drive the solution; C launches first and gets there first
  c.say({ t: 'run', roundId: r.roundId, attempt: 1, choices: lvl.solution });
  t += 50;
  b.say({ t: 'run', roundId: r.roundId, attempt: 1, choices: lvl.solution });
  t += legalFor(lvl) - 50;
  c.say({ t: 'arrived', roundId: r.roundId, attempt: 1 });
  const over = b.last('roundOver');
  assert.equal(over.winnerId, c.c.id);
  // ... B's page misses that broadcast. The host leaves: B is the new host and gets a snapshot with the result
  a.say({ t: 'leave' });
  const snap = b.last('room');
  assert.equal(snap.hostId, b.c.id);
  assert.deepEqual(snap.last, over);
  // B's finish (sent when its own train arrived) is answered with the round's result again: the replay
  t += 50;
  b.say({ t: 'arrived', roundId: r.roundId, attempt: 1 });
  const replay = b.inbox.filter((m) => m.t === 'roundOver').at(-1);
  assert.equal(b.inbox.filter((m) => m.t === 'roundOver').length, 2);
  assert.deepEqual(replay, over);
  for (const p of Object.values(pages)) { p.onRoom(snap); p.onRoundOver(replay); p.onRoundOver(replay); }
  // the fix: the snapshot applied the result (board settled, results shown with Next), the replays changed nothing
  assert.deepEqual(pages.new.applied, [r.roundId]);
  assert.equal(pages.new.game.roundOver, true);
  assert.equal(pages.new.hostCanNext(), true);
  // the old gate: the snapshot stored `last`, so the replay looked applied and the host was stuck
  assert.deepEqual(pages.old.applied, []);
  assert.equal(pages.old.hostCanNext(), false, 'the bug this test catches');
  // the normal order (broadcast, then a snapshot carrying the same result) also applies once
  const q = page(b.c.id);
  q.onRoom(snap); // (state: a fresh page joining between rounds applies the snapshot's result)
  q.onRoundOver(over);
  assert.deepEqual(q.applied, [r.roundId]);
  const q2 = page(b.c.id);
  q2.onRound(r);
  q2.onRoundOver(over);
  q2.onRoom(snap);
  assert.deepEqual(q2.applied, [r.roundId]);
  // the next round's result is new again
  b.say({ t: 'next' });
  const r2 = b.last('round');
  pages.new.onRound(r2);
  assert.equal(resultToApply(pages.new.online, { roundId: r2.roundId }, 'roundOver')?.roundId, r2.roundId);
});

test('P2-4 results: main.js routes the snapshot and roundOver through the one gate and one apply path', () => {
  const room = main.slice(main.indexOf("net.on('room', (m) => {"), main.indexOf("net.on('error', (m) => {"));
  assert.match(room, /const fresh = resultToApply\(online, m, 'room'\);\n\s+if \(fresh\) applyResult\(fresh, true\);/);
  const over = main.slice(main.indexOf("net.on('roundOver', (m) => {"), main.indexOf('// The server did not accept a run'));
  assert.match(over, /const fresh = resultToApply\(online, m, 'roundOver'\);\n\s+if \(fresh\) applyResult\(fresh, false\);/);
  assert.doesNotMatch(over, /online\.last && online\.last\.roundId === m\.roundId/, 'the old check keyed to the stored result is gone');
  const apply = over.slice(over.indexOf('function applyResult('));
  assert.match(apply, /race\.onRoundOver\(m\);/);
  assert.match(apply, /game\.roundOver = true;/, 'applying settles the board');
  assert.match(apply, /renderResults\(\)/);
  assert.doesNotMatch(main, /\.applied\s*=/, 'only resultToApply marks a result applied');
});

// ---------------------------------------------------------------- P2-5 score body limits

/** A valid score body padded to exactly `bytes` UTF-8 bytes; the name has multi-byte characters. */
const NAME = 'Zoë €😀';
function bodyOf(bytes, extra = {}) {
  const base = { board: 'L5', player: 'abcdefgh12', name: NAME, time: 12.5, stars: 3, ...extra };
  const empty = Buffer.byteLength(JSON.stringify({ ...base, pad: '' }));
  const s = JSON.stringify({ ...base, pad: 'x'.repeat(bytes - empty) });
  assert.equal(Buffer.byteLength(s), bytes);
  return s;
}
/** Split a UTF-8 string inside its multi-byte characters: ['…Zo\xC3', '\xAB €…', ...]. */
function splitInsideChars(s) {
  const buf = Buffer.from(s);
  const cuts = [buf.indexOf(Buffer.from('ë')) + 1, buf.indexOf(Buffer.from('€')) + 2, buf.indexOf(Buffer.from('😀')) + 3];
  const parts = [];
  let at = 0;
  for (const c of cuts) { parts.push(buf.subarray(at, c)); at = c; }
  parts.push(buf.subarray(at));
  for (const p of parts.slice(0, -1)) assert.throws(() => new TextDecoder('utf-8', { fatal: true }).decode(p), 'each cut is inside a character');
  return parts;
}

test('P2-5 bodyReader: the byte limit is exact, chunks are decoded once, bad UTF-8 is not JSON', () => {
  const at = bodyReader();
  for (const p of splitInsideChars(bodyOf(MAX_BODY_BYTES))) assert.equal(at.add(p), true);
  assert.equal(at.over, false);
  assert.equal(at.json().name, NAME, 'a character split across chunks stays whole');
  const over = bodyReader();
  const s = bodyOf(MAX_BODY_BYTES + 1);
  assert.equal(over.add(Buffer.from(s).subarray(0, 10)), true);
  assert.equal(over.add(Buffer.from(s).subarray(10)), false, 'refused at the first byte past the limit');
  assert.equal(over.over, true);
  assert.equal(over.json(), null, 'nothing collected before the limit is ever parsed');
  assert.equal(bodyReader().declare(String(MAX_BODY_BYTES + 1)), false, 'a declared length over the limit is refused unread');
  assert.equal(bodyReader().declare(String(MAX_BODY_BYTES)), true);
  assert.equal(bodyReader().declare(null), true);
  const bad = bodyReader();
  bad.add(new Uint8Array([0x7b, 0x22, 0xff, 0x22, 0x7d])); // {"\xff"}
  assert.equal(bad.json(), null);
  assert.deepEqual(TOO_LARGE, [413, { error: 'body too large' }]);
});

test('P2-5 Node adapter: exact limit, oversized complete JSON refused (413 JSON), split multi-byte names intact', { timeout: 30000 }, async (t) => {
  const { spawn } = await import('node:child_process');
  const http = await import('node:http');
  const { tmpdir } = await import('node:os');
  const PORT = 4700 + Math.floor(Math.random() * 300);
  const server = spawn(process.execPath, ['server.js'], { cwd: new URL('..', import.meta.url), env: { ...process.env, PORT: String(PORT), SCORES_FILE: `${tmpdir()}/rq-p2-body-scores-${PORT}.json` }, stdio: 'pipe' });
  const kill = () => { if (server.exitCode === null && !server.signalCode) server.kill(); };
  t.after(kill);
  process.once('exit', kill);
  await new Promise((ok, bad) => { server.stdout.on('data', (d) => String(d).includes('running') && ok()); server.on('exit', bad); });
  /** POST the chunks one by one (30 ms apart, chunked encoding unless headers say otherwise). */
  const post = (chunks, headers = {}) => new Promise((ok, bad) => {
    const req = http.request({ port: PORT, path: '/api/score', method: 'POST', headers: { 'Content-Type': 'application/json', ...headers } }, (res) => {
      const got = [];
      res.on('data', (d) => got.push(d));
      res.on('end', () => ok({ status: res.statusCode, type: res.headers['content-type'], json: JSON.parse(Buffer.concat(got).toString('utf8')) }));
    });
    req.on('error', bad);
    (async () => { for (const c of chunks) { req.write(c); await new Promise((r) => setTimeout(r, 30)); } req.end(); })();
  });
  // exactly MAX_BODY_BYTES, sent split inside the multi-byte characters: accepted, the name is intact
  const exact = await post(splitInsideChars(bodyOf(MAX_BODY_BYTES)));
  assert.equal(exact.status, 200);
  assert.equal(exact.json.me.name, NAME);
  // one byte over, complete valid JSON in one chunk: refused (it used to be parsed and stored)
  const over = await post([bodyOf(MAX_BODY_BYTES + 1, { player: 'overflow01' })]);
  assert.deepEqual([over.status, over.json], [413, { error: 'body too large' }]);
  assert.match(over.type, /application\/json/);
  // a declared Content-Length over the limit: refused before reading
  const declared = bodyOf(MAX_BODY_BYTES + 200, { player: 'overflow02' });
  const big = await post([declared], { 'Content-Length': String(Buffer.byteLength(declared)) });
  assert.deepEqual([big.status, big.json], [413, { error: 'body too large' }]);
  // nothing from the oversized posts was stored
  const top = await (await fetch(`http://localhost:${PORT}/api/top?board=L5`)).json();
  assert.equal(top.count, 1);
  // bad UTF-8: a JSON 400, as malformed JSON always was
  const bad = await post([Buffer.from([0x7b, 0x22, 0xff, 0x22, 0x3a, 0x31, 0x7d])]);
  assert.equal(bad.status, 400);
  assert.ok(bad.json.error);
  assert.equal(server.exitCode, null, 'server still running');
});

/** worker.js under Node (as in rooms.test.mjs): `cloudflare:workers` is mapped to a DurableObject stub. */
async function loadWorker() {
  const stub = 'export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }';
  const hooks = `export async function resolve(s, c, next) {
    if (s === 'cloudflare:workers') return { url: 'data:text/javascript,' + encodeURIComponent(${JSON.stringify(stub)}), shortCircuit: true };
    return next(s, c);
  }`;
  register('data:text/javascript,' + encodeURIComponent(hooks));
  return import('../worker.js');
}
/** Durable Object storage in memory: put(key, value) and the atomic put({ key: value, ... }). */
function doStorage(map = new Map()) {
  return { map, get: async (k) => structuredClone(map.get(k)), put: async (k, v) => { if (typeof k === 'object') for (const [kk, vv] of Object.entries(k)) map.set(kk, structuredClone(vv)); else map.set(k, structuredClone(v)); } };
}

test('P2-5 Worker adapter: the same byte limit and 413 while streaming, split multi-byte names intact', async () => {
  const { Scores } = await loadWorker();
  const storage = doStorage();
  const scores = new Scores({ storage }, {});
  const stream = (chunks) => new ReadableStream({ start(c) { for (const x of chunks) c.enqueue(new Uint8Array(x)); c.close(); } });
  const post = async (body, headers) => {
    const res = await scores.fetch(new Request('http://x/api/score', { method: 'POST', body, headers, duplex: 'half' }));
    return { status: res.status, json: await res.json() };
  };
  const exact = await post(stream(splitInsideChars(bodyOf(MAX_BODY_BYTES))));
  assert.equal(exact.status, 200);
  assert.equal(exact.json.me.name, NAME, 'decoded once, after the last chunk');
  assert.deepEqual(await post(bodyOf(MAX_BODY_BYTES + 1, { player: 'overflow01' })), { status: 413, json: { error: 'body too large' } });
  assert.deepEqual(await post(stream([bodyOf(MAX_BODY_BYTES + 1, { player: 'overflow02' })].map((s) => Buffer.from(s)))), { status: 413, json: { error: 'body too large' } });
  // an endless body: reading stops (the stream is cancelled) soon after the limit
  let pulled = 0, cancelled = false;
  const endless = new ReadableStream({ pull(c) { pulled += 1; c.enqueue(new Uint8Array(1000).fill(0x20)); }, cancel() { cancelled = true; } });
  assert.deepEqual(await post(endless), { status: 413, json: { error: 'body too large' } });
  assert.ok(cancelled, 'the stream was cancelled');
  assert.ok(pulled <= 8, `read ${pulled} chunks`);
  assert.equal((await post(new Uint8Array([0x7b, 0x22, 0xff, 0x22, 0x3a, 0x31, 0x7d]))).status, 400, 'bad UTF-8 → 400');
  assert.equal(storage.map.get('b:L5').length, 1, 'nothing from the oversized posts was stored');
});

// ---------------------------------------------------------------- P2-6 score retries repair aggregates

/** A store whose put fails once, on the `failAt`-th write (1-based) after arm(). */
function flakyStore(failAt) {
  const data = {};
  let writes = 0, armed = false;
  return {
    data,
    arm() { armed = true; writes = 0; },
    get: async (k) => structuredClone(data[k]),
    put: async (k, v) => {
      writes += 1;
      if (armed && writes === failAt) { armed = false; throw new Error('storage write failed'); }
      data[k] = structuredClone(v);
    },
  };
}

test('P2-6 scores: a write failing after the level entry is stored; the same score again repairs the whole-game board', async () => {
  for (const failAt of [2, 3]) { // 2: the player record fails; 3: the whole-game board fails
    const store = flakyStore(failAt);
    const s = createScores(store);
    await s.submit({ board: 'L1', player: 'player0001', name: 'Ann', time: 20, stars: 3 });
    store.arm();
    const score = { board: 'L2', player: 'player0001', name: 'Ann', time: 30, stars: 2 };
    await assert.rejects(s.submit(score), /storage write failed/);
    assert.equal(store.data['b:L2'].length, 1, 'the level entry was stored before the failure');
    assert.equal(store.data['b:game'][0].levels, 1, 'the whole-game board missed it');
    // the client resends the identical score (the API answered 500)
    const [st, body] = await s.handle('POST', '/api/score', null, score);
    assert.equal(st, 200);
    assert.equal(body.me.rank, 1);
    assert.deepEqual(store.data['p:player0001'], { 1: { time: 20, stars: 3 }, 2: { time: 30, stars: 2 } });
    const [, game] = await s.handle('GET', '/api/top', new URLSearchParams({ board: 'game', player: 'player0001' }), null);
    assert.deepEqual([game.me.levels, game.me.stars, game.me.time], [2, 5, 50], `failAt ${failAt}: repaired`);
  }
  // nothing to repair: an identical resend writes nothing at all
  const store = flakyStore(0);
  const s = createScores(store);
  const score = { board: 'L4', player: 'player0002', name: 'Bob', time: 15, stars: 3 };
  await s.submit(score);
  let writes = 0;
  const put = store.put;
  store.put = async (k, v) => { writes += 1; return put(k, v); };
  await s.submit(score);
  await s.submit({ ...score, time: 99, stars: 1 }); // worse: kept out
  assert.equal(writes, 0);
  // a new name on a resend reaches the whole-game board too
  await s.submit({ ...score, name: 'Bobby' });
  assert.equal(store.data['b:game'][0].name, 'Bobby');
});

/** A whole-game row as scores.js stores it. */
const gameRow = (player, stars, time, levels, name = player.slice(0, 4)) => ({ player, name, stars, time, levels });
const gameOrder = (store) => store.data['b:game'].map((e) => e.player);
/** Submits the same score twice (a client retry after a lost answer). */
async function submitTwice(s, score) { await s.submit(score); await s.submit(score); }

test('P2-6 scores: an identical retry keeps its place in a mid-board tie (and writes nothing)', async () => {
  const store = flakyStore(0); // never fails
  const B = 'playerbbbb';
  // B's stored record and level entry: 3★ + 2★, 20 s + 30 s → 5★, 50 s over 2 levels
  store.data['p:' + B] = { 1: { time: 20, stars: 3 }, 2: { time: 30, stars: 2 } };
  store.data['b:L2'] = [{ player: B, name: 'Bea', time: 30, stars: 2 }];
  store.data['b:game'] = [
    gameRow('playeraaaa', 9, 90, 3),
    gameRow('playert001', 5, 50, 2), // three rows tied on 5★ / 50 s, B in the middle
    gameRow(B, 5, 50, 2, 'Bea'),
    gameRow('playert002', 5, 50, 2),
    gameRow('playerzzzz', 1, 10, 1),
  ];
  const before = gameOrder(store);
  let writes = 0;
  const put = store.put;
  store.put = async (k, v) => { writes += 1; return put(k, v); };
  const score = { board: 'L2', player: B, name: 'Bea', time: 30, stars: 2 };
  await submitTwice(createScores(store), score);
  assert.deepEqual(gameOrder(store), before, 'the tie order is unchanged');
  assert.equal(writes, 0, 'an identical retry writes nothing');
  const [, game] = await createScores(store).handle('GET', '/api/top', new URLSearchParams({ board: 'game', player: B }), null);
  assert.equal(game.me.rank, 3, 'B keeps rank 3');
  // a new name on an otherwise identical resend renames the row in place
  await createScores(store).submit({ ...score, name: 'Beatrice' });
  assert.deepEqual(gameOrder(store), before, 'a rename does not reorder the tie');
  assert.equal(store.data['b:game'][2].name, 'Beatrice');
});

test('P2-6 scores: an identical retry at the 100-row cutoff neither demotes nor (later) evicts the retrying player', async () => {
  const store = flakyStore(0);
  const B = 'playerbbbb', Y = 'playeryyyy';
  store.data['p:' + B] = { 1: { time: 20, stars: 3 }, 2: { time: 30, stars: 2 } }; // 5★ / 50 s
  store.data['b:L2'] = [{ player: B, name: 'Bea', time: 30, stars: 2 }];
  const rows = [];
  for (let i = 0; i < 97; i++) rows.push(gameRow(`playerr${String(i).padStart(3, '0')}`, 400 - i, 100, 9));
  // ranks 98..100 tie on 5★ / 50 s; B holds rank 98, playert099 sits exactly at the cutoff (rank 100)
  rows.push(gameRow(B, 5, 50, 2, 'Bea'), gameRow('playert098', 5, 50, 2), gameRow('playert099', 5, 50, 2));
  store.data['b:game'] = rows;
  const s = createScores(store);
  await submitTwice(s, { board: 'L2', player: B, name: 'Bea', time: 30, stars: 2 });
  assert.equal(store.data['b:game'].length, 100);
  assert.equal(gameOrder(store).indexOf(B), 97, 'B is still rank 98, ahead of the rows it tied');
  // a newcomer with a better sum now enters the full board: the row at the cutoff goes, not B
  store.data['p:' + Y] = { 1: { time: 30, stars: 3 } };
  await s.submit({ board: 'L2', player: Y, name: 'Yan', time: 10, stars: 3 }); // 6★ / 40 s
  const order = gameOrder(store);
  assert.equal(order.length, 100);
  assert.equal(order.indexOf(Y), 97, 'the newcomer ranks above the 5★ tie');
  assert.equal(order.indexOf(B), 98, 'B was not evicted');
  assert.ok(order.includes('playert098'));
  assert.ok(!order.includes('playert099'), 'the tied row at the cutoff was evicted');
  // an improved sum still moves up past worse rows, but behind a row it now ties (that row got there first)
  await s.submit({ board: 'L2', player: B, name: 'Bea', time: 20, stars: 3 }); // 6★ / 40 s, ties Y
  assert.deepEqual(gameOrder(store).slice(97, 99), [Y, B], 'B ties Y and sits behind Y');
  await submitTwice(s, { board: 'L2', player: B, name: 'Bea', time: 20, stars: 3 }); // identical retries of that
  assert.deepEqual(gameOrder(store).slice(97, 99), [Y, B], 'the retry keeps the tie order');
  await s.submit({ board: 'L2', player: B, name: 'Bea', time: 19.9, stars: 3 }); // 6★ / 39.9 s
  assert.deepEqual(gameOrder(store).slice(97, 99), [B, Y], 'faster now: B passes Y');
});

test('P2-6 scores: with an atomic multi-key put (Durable Object) a submit is one write: all or nothing', async () => {
  const storage = doStorage();
  const calls = [];
  let fail = false;
  const s = createScores({
    get: storage.get,
    put: async () => { throw new Error('single puts are not used when putAll exists'); },
    putAll: async (entries) => { calls.push(Object.keys(entries)); if (fail) throw new Error('storage write failed'); await storage.put(entries); },
  });
  await s.submit({ board: 'L3', player: 'player0003', name: 'Cat', time: 40, stars: 2 });
  assert.deepEqual(calls, [['b:L3', 'p:player0003', 'b:game']]);
  fail = true;
  await assert.rejects(s.submit({ board: 'L3', player: 'player0003', name: 'Cat', time: 20, stars: 3 }));
  assert.equal(storage.map.get('b:L3')[0].time, 40, 'the failed submit stored nothing');
  assert.equal(storage.map.get('b:game')[0].stars, 2);
  fail = false;
  await s.submit({ board: 'L3', player: 'player0003', name: 'Cat', time: 20, stars: 3 });
  assert.deepEqual([storage.map.get('b:L3')[0].time, storage.map.get('b:game')[0].stars], [20, 3]);
  // worker.js gives the Scores object the atomic put
  const worker = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
  assert.match(worker, /putAll: \(entries\) => ctx\.storage\.put\(entries\)/);
});
