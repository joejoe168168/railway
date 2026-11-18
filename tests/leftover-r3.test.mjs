// Round 3 leftovers (Codex re-review of PR #10 at 16593b3):
//   P2  workerClock: a backward source step just before a launch, then recovery at a delayed beat, made a
//       finish eligible ~199 ms early (the beat paid out the recovery as if it were the beat's lateness).
//   P3  the Node 18 mock regression looked for `now` on the immediate prototype of `performance` only; on
//       Node 18 that is InternalPerformance.prototype and Performance.prototype one level up owns `now`.
// Run: node --test --test-concurrency=1 tests/leftover-r3.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { workerClock, HEARTBEAT_MS, MAX_BEAT_MS, COUNTDOWN_MS } from '../rooms.js';
import { workerRig, race, protoOwner, checkMockOverNonWritableNow, HOUR } from './worker-rig.mjs';

// ---------------------------------------------------------------- P2 workerClock: step back, then recover

test('P2 workerClock: a launch read right after a backward step gets no drive from the recovery at a delayed beat', () => {
  let src = 0, real = 0;
  const clock = workerClock({ source: () => src });
  const pass = (ms) => { src += ms; real += ms; };
  for (let i = 0; i < 10; i++) { pass(HEARTBEAT_MS); clock.beat(); }
  // the next beat runs a heartbeat late; 199 ms in, the source steps back 200 ms and the launch is read
  pass(MAX_BEAT_MS - 1);
  src -= MAX_BEAT_MS;
  const launch = clock(), launchReal = real;
  // the source recovers and the delayed beat runs 1 ms after the launch
  src += MAX_BEAT_MS;
  pass(1); clock.beat();
  assert.ok(clock() - launch <= real - launchReal, `the clock moved ${clock() - launch} ms in ${real - launchReal} ms`);
  // from then on real pace, so a drive read at the launch is never shorter than the real time
  for (let i = 0; i < 50; i++) { pass(HEARTBEAT_MS); clock.beat(); }
  assert.ok(clock() - launch <= real - launchReal);
  // a later coupled forward jump gains at most one heartbeat on top (the documented single-jump bound)
  pass(30); src += HOUR; clock();
  pass(HEARTBEAT_MS - 30); clock.beat();
  for (let i = 0; i < 20; i++) { pass(HEARTBEAT_MS); clock.beat(); }
  assert.ok(clock() - launch <= real - launchReal + HEARTBEAT_MS, `gain ${clock() - launch - (real - launchReal)} ms`);
});

test('P2 workerClock: a beat interval that saw the source step back credits nothing past its readings', () => {
  let src = 0;
  const clock = workerClock({ source: () => src });
  for (let i = 0; i < 5; i++) { src += HEARTBEAT_MS; clock.beat(); }
  src += 10;
  const a = clock();
  src -= 5000; // seen by the next reading
  assert.equal(clock(), a, 'holds');
  src += 30;
  assert.equal(clock(), a + 30, 'readings after the step keep real pace at once');
  src += 5000 + MAX_BEAT_MS; // a recovery (or real time: nothing tells them apart) before the beat
  clock.beat();
  assert.equal(clock(), a + 30, 'the beat adds nothing past the latest reading');
  src += HEARTBEAT_MS; clock.beat();
  assert.equal(clock(), a + 30 + HEARTBEAT_MS, 'the next interval is credited normally');
});

// A deterministic randomized check of the documented guarantee (rooms.js workerClock): beats at least
// HEARTBEAT_MS apart (on time or late, now and then far too late), readings at any moment, the source
// stepping back or forward by anything from a few ms to an hour. Between any two moments (readings or
// beats) the clock advances at most the real time between them plus HEARTBEAT_MS for each beat interval in
// which the source stepped forward strictly after the first moment and before the second (event order, not
// timestamps: two events can share a millisecond). A recovery from a backward step counts as stepping
// forward, except the case the clock suppresses: the step back was seen (a reading found the source below
// its previous sample) and the recovery is first sampled by the beat closing that interval (no reading
// between the recovery and that beat). Each trial mixes unlabeled random steps (every forward one counts)
// with labeled backward/recovery pairs, sampled by a reading or not, so the suppression is checked rather
// than covered by the allowance. With an honest source and on-time beats it is exactly real time.
// Removing the `back` guard in workerClock's beat makes this test fail (mutation-checked).
function clockProperty({ trials = 4000, seed = 20261118 } = {}) {
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  let checked = 0, suppressed = 0, labeled = 0;
  for (let trial = 0; trial < trials; trial++) {
    let real = 0, off = 0, seq = 0, lastSample = null;
    const src = () => 1_700_000_000_000 + real + off;
    const clock = workerClock({ source: src });
    lastSample = src();
    const moments = [], steps = [];
    const read = (kind) => { const value = kind === 'beat' ? clock.beat() : clock(); lastSample = src(); moments.push({ seq: ++seq, real, value, kind }); };
    const step = (d, k, pair = null) => { off += d; steps.push({ seq: ++seq, real, interval: k, forward: d > 0, pair }); };
    let lastBeat = 0;
    const honest = trial % 10 === 0; // no steps, on-time beats
    const beats = 3 + Math.floor(rnd() * 8);
    for (let k = 0; k < beats; k++) {
      const gap = honest || rnd() < 0.5 ? HEARTBEAT_MS : HEARTBEAT_MS + Math.floor(rnd() * (rnd() < 0.9 ? HEARTBEAT_MS + 1 : 5 * HEARTBEAT_MS));
      const at = () => Math.floor(rnd() * (gap + 1));
      // unlabeled events: readings and steps either way (ord breaks ties at one timestamp, at random)
      const events = Array.from({ length: Math.floor(rnd() * 5) }, () => ({ at: at(), ord: rnd(), kind: honest || rnd() < 0.5 ? 'read' : 'step' }));
      if (!honest && rnd() < 0.6) {
        // a labeled pair: a step back seen at once by a reading, then a recovery later in the same interval,
        // and (half the time) a reading that samples the recovery before the closing beat
        const tBack = at(), tRec = tBack + Math.floor(rnd() * (gap - tBack + 1));
        const pair = { extra: rnd() < 0.5 ? Math.floor(rnd() * 3 * HEARTBEAT_MS) : Math.floor(rnd() * HOUR), part: rnd() < 0.7 ? 1 : rnd() };
        events.push({ at: tBack, ord: -1, kind: 'backRead', pair }, { at: tRec, ord: 2, kind: 'recover', pair });
        if (rnd() < 0.5) events.push({ at: tRec + Math.floor(rnd() * (gap - tRec + 1)), ord: 3, kind: 'read' });
      }
      events.sort((x, y) => x.at - y.at || x.ord - y.ord);
      for (const e of events) {
        real = lastBeat + e.at;
        if (e.kind === 'read') read('read');
        else if (e.kind === 'step') {
          const d = Math.round((rnd() - 0.5) * 2 * (rnd() < 0.5 ? 3 * HEARTBEAT_MS : HOUR));
          if (d) step(d, k);
        } else if (e.kind === 'backRead') {
          // below the last sample, so the reading right after it sees the step back. The magnitude is at
          // least 1 relative to the current source: an earlier unsampled step back may already have taken
          // the source below lastSample, and then (src - lastSample) + 1 + extra can be zero or negative,
          // which would make this "backward" step a forward one.
          const before = src();
          e.pair.d = Math.max(1, (before - lastSample) + 1 + e.pair.extra);
          step(-e.pair.d, k, e.pair);
          assert.ok(src() < before && !steps.at(-1).forward, `trial ${trial}: the labeled step moves the source back`);
          assert.ok(src() < lastSample, `trial ${trial}: the reading after it observes a drop below the last sample`);
          read('read');
          labeled++;
        } else {
          step(Math.max(1, Math.round(e.pair.d * e.pair.part)), k, e.pair);
        }
      }
      real = lastBeat = lastBeat + gap;
      read('beat');
      if (honest) assert.equal(moments.at(-1).value - moments[0].value, real - moments[0].real, 'honest source, on-time beats: real time');
    }
    // which forward steps count: all but recoveries of a seen step back first sampled by the closing beat
    const beatsAt = moments.filter((m) => m.kind === 'beat');
    for (const s of steps) {
      s.counts = s.forward;
      if (s.forward && s.pair) {
        const close = beatsAt[s.interval];
        const sampled = moments.some((m) => m.kind === 'read' && m.seq > s.seq && m.seq < close.seq);
        if (!sampled) { s.counts = false; suppressed++; }
      }
    }
    for (let i = 0; i < moments.length; i++) {
      for (let j = i + 1; j < moments.length; j++) {
        const [m1, m2] = [moments[i], moments[j]];
        const forward = new Set(steps.filter((s) => s.counts && s.seq > m1.seq && s.seq < m2.seq).map((s) => s.interval)).size;
        const gain = (m2.value - m1.value) - (m2.real - m1.real);
        assert.ok(gain <= HEARTBEAT_MS * forward, `trial ${trial}: gain ${gain} ms with ${forward} counted forward-step interval(s) ${JSON.stringify({ m1, m2, steps })}`);
        assert.ok(m2.value >= m1.value, 'never backwards');
        checked++;
      }
    }
  }
  return { checked, suppressed, labeled };
}

test('P2 workerClock property: clock advance <= real elapsed + HEARTBEAT_MS per interval with a counted forward step', () => {
  const { checked, suppressed, labeled } = clockProperty();
  assert.ok(checked > 50_000, `${checked} pairs checked`);
  assert.ok(labeled > 5000, `${labeled} labeled backward steps, each checked to move the source back below the last sample`);
  assert.ok(suppressed > 500, `${suppressed} suppressed recoveries exercised`);
});

// The exact Lobby sequence from the re-review: GO on a beat, the next heartbeat delayed a full heartbeat,
// the source steps back 200 ms just before a launch 199 ms after GO, and it is back to real time when the
// delayed beat runs 1 ms after the launch. Before this fix the beat credited 200 ms, so the Lobby accepted
// the finish 199 ms early (99 ms early with the interim first-reading cap, and one heartbeat more with a
// later forward jump). Now: never early, or at most one heartbeat early with a later coupled forward jump.
for (const withJump of [false, true]) {
  test(`P2 Worker Lobby: a backward step just before a launch, recovered at a delayed beat, gives no drive (${withJump ? 'then a coupled forward jump: at most one heartbeat short' : 'no jump: never short'})`, async () => {
    const rig = await workerRig();
    try {
      const { a, b, r, lvl, legal } = race(rig);
      rig.advance(COUNTDOWN_MS); // real GO, on a beat
      rig.delayNextBeat(HEARTBEAT_MS); // the next heartbeat callback runs a full heartbeat late
      rig.advance(MAX_BEAT_MS - 1);
      rig.jump(-MAX_BEAT_MS); // Date.now and performance.now step back together, just before the launch
      b.say({ t: 'run', roundId: r.roundId, attempt: 1, choices: lvl.solution });
      const ack = b.last('runAck');
      assert.equal(ack?.result, 'win', 'launch accepted (the clock held at GO, it did not run backwards)');
      const launch = rig.real;
      rig.jump(MAX_BEAT_MS); // the source is back on real time before the delayed beat
      const beats = rig.live()[0].next;
      rig.advance(1); // the delayed beat runs 1 ms after the launch
      assert.ok(rig.live()[0].next > beats, 'the delayed beat ran');
      b.say({ t: 'ping', c: 1 });
      assert.ok(b.last('pong').now - (ack.eligibleAt - legal) <= 1, 'the clock moved at most 1 ms in 1 ms');
      const slack = withJump ? HEARTBEAT_MS : 0;
      if (withJump) {
        rig.advance(legal - 2000);
        rig.jump(HOUR); // both APIs together
      }
      rig.advance(launch + legal - slack - 1 - rig.real);
      b.say({ t: 'arrived', roundId: r.roundId, attempt: 1 });
      const fast = b.last('rejected');
      assert.equal(fast?.reason, 'too-fast', `${slack + 1} ms before the real drive time: too fast`);
      assert.equal(a.last('roundOver'), undefined, 'no winner yet');
      // the finish counts no later than one heartbeat after the real drive time (the clock only ever lags)
      const due = launch + legal;
      rig.advance(due - rig.real);
      for (let tries = 0; tries < 3 && !a.last('roundOver'); tries++) {
        b.say({ t: 'arrived', roundId: r.roundId, attempt: 1 });
        const wait = a.last('roundOver') ? 0 : b.last('rejected').waitMs;
        if (wait) rig.advance(wait);
      }
      const over = a.last('roundOver');
      assert.ok(over, 'the valid finish counts');
      assert.equal(over.winnerId, b.s.sent.find((m) => m.t === 'hello').id);
      assert.ok(rig.real - due <= HEARTBEAT_MS, `accepted ${rig.real - due} ms after the real drive time`);
    } finally {
      rig.restore();
    }
  });
}

// ---------------------------------------------------------------- P3 Node 18 prototype layout

test('P3 Node 18 layout: protoOwner walks past a now-less intermediate prototype, and the mocks install and restore', (t) => {
  const proto = Object.getPrototypeOf(performance);
  const owner = protoOwner(performance, 'now');
  if (!owner || !Object.getOwnPropertyDescriptor(owner, 'now')?.configurable) {
    t.skip(`cannot simulate the Node 18 layout here: ${owner ? 'the owner of performance.now is not configurable' : 'no prototype of performance owns now'} (node ${process.version})`);
    return;
  }
  // Node 18: performance -> InternalPerformance.prototype (no `now`) -> Performance.prototype (owns `now`).
  // Simulate it by putting a `now`-less prototype between the instance and the prototype it had.
  const ownerDesc = Object.getOwnPropertyDescriptor(owner, 'now');
  const ownBefore = Object.getOwnPropertyDescriptor(performance, 'now');
  const internal = Object.create(proto);
  assert.ok(Object.setPrototypeOf(performance, internal) === performance && Object.getPrototypeOf(performance) === internal, 'layout simulated');
  try {
    assert.equal(Object.getOwnPropertyDescriptor(Object.getPrototypeOf(performance), 'now'), undefined,
      'the immediate prototype has no own `now` (the old lookup found nothing and returned early)');
    assert.equal(protoOwner(performance, 'now'), owner, 'the chain walk finds the owner one level up');
    checkMockOverNonWritableNow(protoOwner(performance, 'now'));
    assert.equal(Object.getPrototypeOf(performance), internal, 'the mock left the chain alone');
  } finally {
    Object.setPrototypeOf(performance, proto);
  }
  assert.equal(Object.getPrototypeOf(performance), proto);
  assert.deepEqual(Object.getOwnPropertyDescriptor(owner, 'now'), ownerDesc, 'the owner\'s descriptor is back (writable as before)');
  assert.deepEqual(Object.getOwnPropertyDescriptor(performance, 'now'), ownBefore, 'no shadow left on the instance');
  assert.ok(Number.isFinite(performance.now()) && performance.now() !== 42, 'performance.now works again');
});

test('P3 protoOwner: finds the owner at any depth, or null', () => {
  const top = { now() { return 1; } };
  const mid = Object.create(top), low = Object.create(mid), inst = Object.create(low);
  assert.equal(protoOwner(inst, 'now'), top);
  assert.equal(protoOwner(Object.create(null), 'now'), null);
  assert.equal(protoOwner({}, 'nope'), null);
});
