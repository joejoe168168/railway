// Round 4 leftovers (Codex review of PR #11 at 6050949):
//   P2  a valid online finish could exhaust all five sends during a Worker clock hold: every send got
//       `too-fast` with a small waitMs, the client retried 47 ms later each time and the fifth rejection
//       ended the attempt. Acknowledged `too-fast` replies now have their own retry schedule.
//   P3  the workerClock comment overstated what the recovery rule suppresses (an intervening reading).
//   (P3 the randomized property test itself lives in tests/leftover-r3.test.mjs.)
// Run: node --test --test-concurrency=1 tests/leftover-r4.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { HEARTBEAT_MS, MAX_BEAT_MS, COUNTDOWN_MS } from '../rooms.js';
import { RaceLink, MAX_SENDS, ACK_MS, MAX_GAP_MS, SLACK_MS, TOO_FAST_MIN_MS, TOO_FAST_MAX_GAP_MS, TOO_FAST_EXPIRY_MS } from '../public/js/racelink.js';
import { workerRig, race, HOUR } from './worker-rig.mjs';

// ---------------------------------------------------------------- P2 RaceLink on the Worker Lobby

/**
 * The page's RaceLink for player B against worker.js's Lobby (tests/worker-rig.mjs), on one fake timeline:
 * link timers and the Lobby heartbeat fire in time order. serverNow is the honest source (Date.now is the
 * rig's coupled source), so the client sends its finish at the real drive time. dropOut(m) loses a message
 * on the way to the server (a full token bucket, a dead socket).
 */
async function linkOnWorker({ dropOut = () => false } = {}) {
  const rig = await workerRig();
  const { a, b, r, lvl, legal } = race(rig);
  const timers = [], fails = [], sent = [];
  let seen = 0;
  const link = new RaceLink({
    send: (m) => { sent.push({ ...m, at: rig.real }); if (!dropOut(m)) b.say(m); pump(); },
    serverNow: () => Date.now(),
    onFail: (what, reason) => fails.push([what, reason]),
    setTimer: (fn, ms) => { const t = { at: rig.real + ms, fn }; timers.push(t); return t; },
    clearTimer: (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
  });
  function pump() {
    while (seen < b.s.sent.length) {
      const m = b.s.sent[seen++];
      if (m.t === 'runAck') link.onAck(m);
      else if (m.t === 'rejected') link.onRejected(m);
      else if (m.t === 'roundOver') link.onRoundOver(m);
    }
  }
  function advance(ms) {
    const end = rig.real + ms;
    for (;;) {
      timers.sort((x, y) => x.at - y.at);
      const t = timers[0];
      if (!t || t.at > end) break;
      timers.shift();
      rig.advance(Math.max(0, t.at - rig.real));
      t.fn();
      pump();
    }
    rig.advance(end - rig.real);
    pump();
  }
  pump();
  link.begin(r.roundId);
  const guestId = b.s.sent.find((m) => m.t === 'hello').id;
  return { rig, a, b, r, lvl, legal, link, timers, fails, sent, advance, pump, guestId };
}

/**
 * Codex's sequence: GO on a beat, launch at GO; the first beat after the launch runs 17 ms late (the
 * first-reading cap keeps those 17 ms from the clock); beats on time through 7,017 ms after the launch;
 * the next beat is held until 7,317 ms. The local train reaches the station at the real drive time.
 */
function codexHold(g) {
  g.rig.advance(COUNTDOWN_MS); // real GO, on a beat
  const launch = g.rig.real;
  g.link.launch(g.lvl.solution);
  assert.equal(g.b.last('runAck')?.result, 'win');
  g.rig.delayNextBeat(17);
  g.advance(7017);
  g.rig.delayNextBeat(MAX_BEAT_MS); // the beat due at 7,117 runs at 7,317
  g.advance(launch + g.legal - g.rig.real);
  g.link.arrive();
  return launch;
}

test('P2 Worker Lobby + RaceLink: a clock hold answering too-fast (waitMs 17) does not exhaust the finish; the guest wins', async () => {
  const g = await linkOnWorker();
  try {
    assert.equal(g.legal, 7117, 'Adventure 2 drives 7,117 ms (the reproduced case)');
    const launch = codexHold(g);
    const first = g.sent.filter((m) => m.t === 'arrived');
    assert.equal(first.length, 1, 'the finish goes out at the real drive time');
    assert.equal(first[0].at - launch, g.legal);
    const fast = g.b.last('rejected');
    assert.deepEqual([fast?.reason, fast?.waitMs], ['too-fast', 17], 'the held clock answers too-fast with waitMs 17');
    g.advance(10_000);
    assert.deepEqual(g.fails, [], 'the attempt is not abandoned');
    const over = g.a.last('roundOver');
    assert.ok(over, 'the round was decided');
    assert.equal(over.winnerId, g.guestId, 'the guest wins');
    const arrived = g.sent.filter((m) => m.t === 'arrived');
    assert.ok(arrived.every((m) => m.attempt === 1 && m.roundId === g.r.roundId), 'the same attempt, resent');
    assert.ok(arrived.length < MAX_SENDS, `${arrived.length} sends: retries during the hold are spaced at least a heartbeat apart`);
    for (let i = 1; i < arrived.length; i++) assert.ok(arrived[i].at - arrived[i - 1].at >= TOO_FAST_MIN_MS, 'no 47 ms retry burst');
    // 7,117 too-fast (17), 7,247 still held: too-fast (17), the held beat at 7,317 catches the clock up,
    // 7,477 accepted (before #11's cap the base accepted at 7,117; the old 47 ms retries all fell in the hold)
    const r1 = g.legal + TOO_FAST_MIN_MS + SLACK_MS;
    assert.deepEqual(arrived.map((m) => m.at - launch), [g.legal, r1, r1 + 2 * TOO_FAST_MIN_MS + SLACK_MS]);
    const acceptedAt = arrived.at(-1).at - launch;
    assert.ok(acceptedAt >= g.legal, 'never before the real drive time');
    assert.ok(acceptedAt - g.legal <= 1000, `accepted ${acceptedAt - g.legal} ms after the real drive time`);
    assert.equal(g.timers.length, 0, 'nothing left scheduled');
  } finally {
    g.rig.restore();
  }
});

test('P2 Worker Lobby + RaceLink: a finish nobody answers still gives up after MAX_SENDS sends (no-ack)', async () => {
  const g = await linkOnWorker({ dropOut: (m) => m.t === 'arrived' });
  try {
    g.rig.advance(COUNTDOWN_MS);
    g.link.launch(g.lvl.solution);
    g.advance(g.legal);
    g.link.arrive();
    g.advance(60_000);
    assert.equal(g.sent.filter((m) => m.t === 'arrived').length, MAX_SENDS);
    assert.deepEqual(g.fails, [['arrived', 'no-ack']]);
    assert.equal(g.timers.length, 0);
  } finally {
    g.rig.restore();
  }
});

test('P2 Worker Lobby + RaceLink: after too-fast answers, a server that goes quiet still costs at most MAX_SENDS unanswered sends', async () => {
  let quiet = false;
  const g = await linkOnWorker({ dropOut: (m) => quiet && m.t === 'arrived' });
  try {
    codexHold(g);
    assert.equal(g.b.last('rejected')?.reason, 'too-fast');
    quiet = true; // from now on every finish is lost on the way
    g.advance(60_000);
    const arrived = g.sent.filter((m) => m.t === 'arrived');
    assert.equal(arrived.length, 1 + MAX_SENDS, 'one answered send, then the unanswered budget');
    assert.deepEqual(g.fails, [['arrived', 'no-ack']]);
    assert.equal(g.timers.length, 0);
  } finally {
    g.rig.restore();
  }
});

test('P2 Worker Lobby + RaceLink: settlement and a replacement launch cancel too-fast retries', async () => {
  // settlement: the round's result arrives while the finish waits out the hold
  {
    const g = await linkOnWorker();
    try {
      codexHold(g);
      assert.equal(g.b.last('rejected')?.reason, 'too-fast');
      assert.equal(g.timers.length, 1, 'a too-fast retry is scheduled');
      g.link.onRoundOver({ t: 'roundOver', roundId: g.r.roundId });
      assert.equal(g.timers.length, 0, 'roundOver cancels it');
      const n = g.sent.length;
      g.advance(10_000);
      assert.equal(g.sent.length, n, 'nothing more is sent');
      assert.deepEqual(g.fails, []);
    } finally {
      g.rig.restore();
    }
  }
  // replacement: a new launch while attempt 1 waits out the hold
  {
    const g = await linkOnWorker();
    try {
      codexHold(g);
      assert.equal(g.b.last('rejected')?.reason, 'too-fast');
      assert.equal(g.link.launch(g.lvl.solution), 2);
      g.advance(10_000);
      assert.equal(g.sent.filter((m) => m.t === 'arrived' && m.attempt === 1).length, 1, 'attempt 1 is never resent');
      assert.deepEqual(g.fails, []);
      assert.equal(g.a.last('roundOver'), undefined, 'attempt 2 has not arrived yet: no winner');
    } finally {
      g.rig.restore();
    }
  }
  // game end / leaving: end() stops everything
  {
    const g = await linkOnWorker();
    try {
      codexHold(g);
      g.link.end();
      const n = g.sent.length;
      g.advance(10_000);
      assert.equal(g.sent.length, n);
      assert.equal(g.timers.length, 0);
    } finally {
      g.rig.restore();
    }
  }
});

// ---------------------------------------------------------------- P2 RaceLink too-fast policy (unit)

/** RaceLink against a scripted server: reply(m, n) answers the n-th message (or returns null: no answer). */
function scripted(reply) {
  let t = 0, n = 0;
  const timers = [], fails = [], sent = [];
  const link = new RaceLink({
    send: (m) => { sent.push({ ...m, at: t }); const r = reply(m, ++n, t); if (r) queue.push(r); },
    serverNow: () => 1_700_000_000_000 + t,
    onFail: (what, reason) => fails.push([what, reason, t]),
    setTimer: (fn, ms) => { const x = { at: t + ms, fn }; timers.push(x); return x; },
    clearTimer: (x) => { const i = timers.indexOf(x); if (i >= 0) timers.splice(i, 1); },
  });
  const queue = [];
  const deliver = () => {
    while (queue.length) {
      const m = queue.shift();
      if (m.t === 'runAck') link.onAck(m); else if (m.t === 'rejected') link.onRejected(m); else if (m.t === 'roundOver') link.onRoundOver(m);
    }
  };
  const advance = (ms) => {
    const end = t + ms;
    for (;;) {
      timers.sort((x, y) => x.at - y.at);
      const x = timers[0];
      if (!x || x.at > end) break;
      timers.shift();
      t = x.at;
      x.fn();
      deliver();
    }
    t = end;
  };
  link.begin('r-1');
  const go = () => { link.launch(['S']); deliver(); link.arrive(); deliver(); };
  return { link, timers, fails, sent, advance, deliver, go, get t() { return t; } };
}
const ackFor = (m) => ({ t: 'runAck', roundId: m.roundId, attempt: m.attempt, result: 'win' });
const tooFast = (m, waitMs) => ({ t: 'rejected', what: 'arrived', reason: 'too-fast', roundId: m.roundId, attempt: m.attempt, waitMs });

test('P2 RaceLink: acknowledged too-fast replies back off from TOO_FAST_MIN_MS and expire only after TOO_FAST_EXPIRY_MS past the wait', () => {
  // a server stuck answering too-fast (waitMs 17) for ever: retried with backoff, then given up as too-fast
  const s = scripted((m) => (m.t === 'run' ? ackFor(m) : tooFast(m, 17)));
  s.go();
  s.advance(TOO_FAST_EXPIRY_MS - 1);
  assert.deepEqual(s.fails, [], 'not given up within the expiry');
  s.advance(60_000);
  assert.equal(s.fails.length, 1);
  assert.deepEqual(s.fails[0].slice(0, 2), ['arrived', 'too-fast']);
  assert.ok(s.fails[0][2] >= TOO_FAST_EXPIRY_MS, `given up at ${s.fails[0][2]} ms`);
  assert.ok(s.fails[0][2] <= 17 + TOO_FAST_EXPIRY_MS + SLACK_MS, `given up at ${s.fails[0][2]} ms: bounded`);
  const arrived = s.sent.filter((m) => m.t === 'arrived');
  const gaps = arrived.slice(1).map((m, i) => m.at - arrived[i].at);
  assert.ok(gaps[0] >= TOO_FAST_MIN_MS + SLACK_MS, `first retry after ${gaps[0]} ms`);
  // backoff never shrinks, except the last retry, which is clipped so it lands at the expiry
  for (let i = 1; i < gaps.length - 1; i++) assert.ok(gaps[i] >= gaps[i - 1], 'backoff never shrinks');
  assert.ok(gaps.every((d) => d <= TOO_FAST_MAX_GAP_MS + SLACK_MS), 'capped');
  assert.equal(arrived.at(-1).at, 17 + TOO_FAST_EXPIRY_MS, 'the last retry lands at the expiry');
  assert.ok(arrived.length > MAX_SENDS, `${arrived.length} answered sends: the unanswered limit does not apply to answers`);
  assert.ok(arrived.length < 20, 'but bounded');
  assert.equal(s.timers.length, 0);
});

test('P2 RaceLink: a long honest waitMs is waited out in one retry (no early resend), the expiry counts past it', () => {
  // the client's estimate was 3 s off: the first answer says wait 3,000 ms, the retry lands just after
  let fastLeft = 1;
  const s = scripted((m) => (m.t === 'run' ? ackFor(m) : fastLeft-- > 0 ? tooFast(m, 3000) : { t: 'roundOver', roundId: m.roundId }));
  s.go();
  s.advance(3000 + SLACK_MS - 1);
  assert.equal(s.sent.filter((m) => m.t === 'arrived').length, 1, 'no resend before the server\'s wait');
  s.advance(1);
  assert.equal(s.sent.filter((m) => m.t === 'arrived').length, 2);
  assert.deepEqual(s.fails, []);
  assert.equal(s.timers.length, 0, 'settled');
});

test('P2 RaceLink: a different terminal rejection during too-fast retries fails at once; too-early keeps its bounded path', () => {
  let n = 0;
  const s = scripted((m) => (m.t === 'run' ? ackFor(m) : ++n < 3 ? tooFast(m, 17)
    : { t: 'rejected', what: 'arrived', reason: 'run-does-not-reach', roundId: m.roundId, attempt: m.attempt }));
  s.go();
  s.advance(60_000);
  assert.deepEqual(s.fails.map((f) => f.slice(0, 2)), [['arrived', 'run-does-not-reach']]);
  assert.equal(s.sent.filter((m) => m.t === 'arrived').length, 3);
  assert.equal(s.timers.length, 0);
  // unanswered sends (no reply at all): the existing MAX_SENDS limit and gaps, unchanged
  const q = scripted((m) => (m.t === 'run' ? ackFor(m) : null));
  q.go();
  q.advance(60_000);
  const arrived = q.sent.filter((m) => m.t === 'arrived');
  assert.equal(arrived.length, MAX_SENDS);
  assert.equal(arrived[1].at - arrived[0].at, ACK_MS);
  assert.ok(arrived.slice(1).every((m, i) => m.at - arrived[i].at <= MAX_GAP_MS));
  assert.deepEqual(q.fails.map((f) => f.slice(0, 2)), [['arrived', 'no-ack']]);
});

// ---------------------------------------------------------------- P3 workerClock: an intervening reading

// The original Lobby sequence of round 3 with one change: a ping read after the source recovers and before
// the delayed beat. That reading samples the recovery first (not the beat closing the interval), so it may
// credit up to one heartbeat: the finish is eligible 99 ms early, and with a later coupled forward jump in a
// second interval 199 ms early. Both are inside the documented bound (HEARTBEAT_MS per interval with a
// forward step, a recovery counting as one when a reading samples it first).
for (const withJump of [false, true]) {
  test(`P3 Worker Lobby: a ping that samples the recovery before the delayed beat credits at most one heartbeat (${withJump ? 'plus a later jump: 199 ms early' : '99 ms early'})`, async () => {
    const rig = await workerRig();
    try {
      const { a, b, r, lvl, legal } = race(rig);
      rig.advance(COUNTDOWN_MS);
      rig.delayNextBeat(HEARTBEAT_MS);
      rig.advance(MAX_BEAT_MS - 1);
      rig.jump(-MAX_BEAT_MS);
      b.say({ t: 'run', roundId: r.roundId, attempt: 1, choices: lvl.solution });
      const ack = b.last('runAck');
      assert.equal(ack?.result, 'win');
      const launch = rig.real;
      rig.jump(MAX_BEAT_MS); // the source recovers
      b.say({ t: 'ping', c: 1 }); // ... and this reading samples the recovery first
      assert.equal(b.last('pong').now - (ack.eligibleAt - legal), HEARTBEAT_MS, 'the intervening reading credits one heartbeat in 0 ms');
      const beats = rig.live()[0].next;
      rig.advance(1);
      assert.ok(rig.live()[0].next > beats, 'the delayed beat ran');
      let early = HEARTBEAT_MS - 1;
      if (withJump) {
        rig.advance(legal - 2000);
        rig.jump(HOUR);
        early += HEARTBEAT_MS;
      }
      // eligible exactly `early` ms before the real drive time, not one millisecond more
      rig.advance(launch + legal - early - 1 - rig.real);
      b.say({ t: 'arrived', roundId: r.roundId, attempt: 1 });
      assert.deepEqual([b.last('rejected')?.reason, b.last('rejected')?.waitMs], ['too-fast', 1], `${early + 1} ms early: too fast`);
      rig.advance(1);
      b.say({ t: 'arrived', roundId: r.roundId, attempt: 1 });
      const over = a.last('roundOver');
      assert.ok(over, `${early} ms early: counted (the per-interval bound, not more)`);
      assert.equal(over.winnerId, b.s.sent.find((m) => m.t === 'hello').id);
      const bound = HEARTBEAT_MS * (withJump ? 2 : 1);
      assert.ok(launch + legal - rig.real <= bound, `${launch + legal - rig.real} ms early, bound ${bound}`);
    } finally {
      rig.restore();
    }
  });
}
