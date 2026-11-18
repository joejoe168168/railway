// Round 4 leftovers (Codex review of PR #11 at 6050949):
//   P2  a valid online finish could exhaust all five sends during a Worker clock hold: every send got
//       `too-fast` with a small waitMs, the client retried 47 ms later each time and the fifth rejection
//       ended the attempt. Acknowledged `too-fast` replies now have their own retry schedule.
//   P3  the workerClock comment overstated what the recovery rule suppresses (an intervening reading).
//   (P3 the randomized property test itself lives in tests/leftover-r3.test.mjs.)
// Round 4, batch 2 (Codex review of PR #12 at a4519ea):
//   P2  the first too-fast retry waited a full heartbeat (100 ms + slack), so in a close race a later
//       finisher could take the round; the first retry is prompt again (waitMs + SLACK_MS), the backoff
//       applies from the second answer on.
//   P3  the too-fast window was debited per scheduled timer, so late or grouped answers shortened or
//       extended it, and one late answer reset the unanswered count; the window is now a fixed monotonic
//       deadline and unanswered finishes are counted per send (sends - answers <= MAX_SENDS).
// Run: node --test --test-concurrency=1 tests/leftover-r4.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { HEARTBEAT_MS, MAX_BEAT_MS, COUNTDOWN_MS } from '../rooms.js';
import { RaceLink, MAX_SENDS, ACK_MS, MAX_GAP_MS, SLACK_MS, TOO_FAST_MIN_MS, TOO_FAST_MAX_GAP_MS, TOO_FAST_EXPIRY_MS } from '../public/js/racelink.js';
import { workerRig, race, HOUR } from './worker-rig.mjs';

// ---------------------------------------------------------------- P2 RaceLink on the Worker Lobby

/**
 * The page's RaceLink for each player against worker.js's Lobby (tests/worker-rig.mjs), on one fake
 * timeline: link timers and the Lobby heartbeat fire in time order. `link` / `fails` / `sent` are player B's
 * (the guest); `host` holds player A's ({ link, fails, sent }). serverNow is the rig's coupled source and
 * now() the real (monotonic) time. dropOut(m) loses a message on the way to the server (a full token
 * bucket, a dead socket).
 */
async function linkOnWorker({ dropOut = () => false } = {}) {
  const rig = await workerRig();
  const { a, b, r, lvl, legal } = race(rig);
  const timers = [], players = [];
  const player = (sock) => {
    const p = { sock, fails: [], sent: [], seen: 0 };
    p.link = new RaceLink({
      send: (m) => { p.sent.push({ ...m, at: rig.real }); if (!dropOut(m)) sock.say(m); pump(); },
      serverNow: () => Date.now(),
      now: () => rig.real,
      onFail: (what, reason) => p.fails.push([what, reason]),
      setTimer: (fn, ms) => { const t = { at: rig.real + ms, fn }; timers.push(t); return t; },
      clearTimer: (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
    });
    players.push(p);
    return p;
  };
  const host = player(a), guest = player(b);
  const { link, fails, sent } = guest;
  function pump() {
    for (const p of players) {
      while (p.seen < p.sock.s.sent.length) {
        const m = p.sock.s.sent[p.seen++];
        if (m.t === 'runAck') p.link.onAck(m);
        else if (m.t === 'rejected') p.link.onRejected(m);
        else if (m.t === 'roundOver') p.link.onRoundOver(m);
      }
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
  host.link.begin(r.roundId);
  link.begin(r.roundId);
  const guestId = b.s.sent.find((m) => m.t === 'hello').id;
  return { rig, a, b, r, lvl, legal, link, timers, fails, sent, host, advance, pump, guestId };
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
    assert.ok(arrived.length < MAX_SENDS, `${arrived.length} sends: retries after the first are spaced at least a heartbeat apart`);
    assert.equal(arrived[1].at - arrived[0].at, 17 + SLACK_MS, 'the first retry is prompt: the server\'s waitMs + SLACK_MS');
    for (let i = 2; i < arrived.length; i++) assert.ok(arrived[i].at - arrived[i - 1].at >= TOO_FAST_MIN_MS, 'no 47 ms retry burst after the first');
    // 7,117 too-fast (17); 7,164 prompt retry, still held: too-fast (17); 7,294 (17 < 100: a heartbeat +
    // slack) still held: too-fast (17); the held beat at 7,317 catches the clock up; 7,524 (200 + slack)
    // accepted. The old 47 ms retries (7,117 / 7,164 / 7,211 / 7,258 / 7,305) all fell in the hold.
    const r1 = g.legal + 17 + SLACK_MS, r2 = r1 + TOO_FAST_MIN_MS + SLACK_MS;
    assert.deepEqual(arrived.map((m) => m.at - launch), [g.legal, r1, r2, r2 + 2 * TOO_FAST_MIN_MS + SLACK_MS]);
    const acceptedAt = arrived.at(-1).at - launch;
    assert.ok(acceptedAt >= g.legal, 'never before the real drive time');
    assert.ok(acceptedAt - g.legal <= 1000, `accepted ${acceptedAt - g.legal} ms after the real drive time`);
    assert.equal(g.timers.length, 0, 'nothing left scheduled');
  } finally {
    g.rig.restore();
  }
});

// Codex's two-player replay of a4519ea: B (the guest) launches at GO, A (the host) 120 ms later, the same
// valid route on Adventure 2. The first beat after B's launch runs 17 ms late, beats on time through
// 7,017 ms, and the beat due at 7,117 ms runs 20 ms late (7,137 ms). B's finish at 7,117 ms is answered
// too-fast with waitMs 17; B's prompt retry at 7,164 ms is accepted, before A's finish at 7,237 ms. With
// a4519ea's 100 ms minimum B retried at 7,247 ms, A's finish at 7,237 ms won and cancelled B's retry.
test('P2 Worker Lobby + two RaceLinks: the first too-fast retry is prompt, so the earlier finisher keeps the round', async () => {
  const g = await linkOnWorker();
  try {
    assert.equal(g.legal, 7117);
    g.rig.advance(COUNTDOWN_MS); // real GO, on a beat
    const launchB = g.rig.real;
    g.link.launch(g.lvl.solution);
    assert.equal(g.b.last('runAck')?.result, 'win');
    g.rig.delayNextBeat(17);
    g.advance(120);
    const launchA = g.rig.real;
    g.host.link.launch(g.lvl.solution);
    assert.ok(g.a.last('runAck'), 'A\'s launch is acknowledged');
    g.advance(launchB + 7017 - g.rig.real);
    g.rig.delayNextBeat(20); // the beat due at 7,117 runs at 7,137
    g.advance(launchB + g.legal - g.rig.real);
    g.link.arrive();
    const fast = g.b.last('rejected');
    assert.deepEqual([fast?.reason, fast?.waitMs], ['too-fast', 17], 'B\'s first finish meets the held clock');
    g.advance(launchA + g.legal - g.rig.real);
    g.host.link.arrive(); // A's train reaches the station at its real drive time
    g.advance(10_000);
    const over = g.a.last('roundOver');
    assert.ok(over, 'the round was decided');
    assert.equal(over.winnerId, g.guestId, 'B, who finished first, wins');
    assert.deepEqual(g.sent.filter((m) => m.t === 'arrived').map((m) => m.at - launchB), [g.legal, g.legal + 17 + SLACK_MS],
      'B: the finish at 7,117 ms and one prompt retry at 7,164 ms');
    assert.ok(launchB + g.legal + 17 + SLACK_MS < launchA + g.legal, 'B\'s retry lands before A\'s finish');
    assert.deepEqual([g.fails, g.host.fails], [[], []]);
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

/**
 * RaceLink against a scripted server: reply(m, n, t) answers the n-th message (or returns null: no answer).
 * latency(m, n, t), when given, returns how long that answer takes to come back (null: at once); answers
 * due at the same moment are delivered together, before any client timer due then. `answers` logs every
 * delivered answer with its time; `maxUnanswered` is the most finishes ever sent and not (yet) answered.
 */
function scripted(reply, { latency = null } = {}) {
  let t = 0, n = 0, maxUnanswered = 0, finishes = 0, finishAnswers = 0;
  const timers = [], fails = [], sent = [], answers = [], inbox = [];
  const link = new RaceLink({
    send: (m) => {
      sent.push({ ...m, at: t });
      if (m.t === 'arrived') maxUnanswered = Math.max(maxUnanswered, ++finishes - finishAnswers);
      const k = ++n, r = reply(m, k, t);
      if (!r) return;
      const d = latency ? latency(m, k, t) : null;
      inbox.push({ at: d === null ? t : t + d, k, m: { ...r, re: m.t } });
    },
    serverNow: () => 1_700_000_000_000 + t,
    now: () => t,
    onFail: (what, reason) => fails.push([what, reason, t]),
    setTimer: (fn, ms) => { const x = { at: t + ms, fn }; timers.push(x); return x; },
    clearTimer: (x) => { const i = timers.indexOf(x); if (i >= 0) timers.splice(i, 1); },
  });
  const handle = ({ re, ...m }) => {
    answers.push({ ...m, at: t });
    if (re === 'arrived') finishAnswers += 1;
    if (m.t === 'runAck') link.onAck(m); else if (m.t === 'rejected') link.onRejected(m); else if (m.t === 'roundOver') link.onRoundOver(m);
  };
  /** Deliver every answer due by now (in due order, then send order). */
  const deliver = () => {
    for (;;) {
      inbox.sort((x, y) => x.at - y.at || x.k - y.k);
      if (!inbox.length || inbox[0].at > t) break;
      handle(inbox.shift().m);
    }
  };
  const advance = (ms) => {
    const end = t + ms;
    for (;;) {
      deliver();
      timers.sort((x, y) => x.at - y.at);
      const x = timers[0], next = Math.min(x ? x.at : Infinity, inbox.length ? Math.min(...inbox.map((i) => i.at)) : Infinity);
      if (next > end) break;
      t = next;
      deliver();
      if (x && x.at === t && timers.includes(x)) { timers.splice(timers.indexOf(x), 1); x.fn(); }
    }
    t = end;
  };
  link.begin('r-1');
  const go = () => { link.launch(['S']); deliver(); link.arrive(); deliver(); };
  return { link, timers, fails, sent, answers, advance, deliver, go, get t() { return t; }, get maxUnanswered() { return maxUnanswered; } };
}
const ackFor = (m) => ({ t: 'runAck', roundId: m.roundId, attempt: m.attempt, result: 'win' });
// echoes the send number n, as rooms.js does
const tooFast = (m, waitMs) => ({ t: 'rejected', what: 'arrived', reason: 'too-fast', roundId: m.roundId, attempt: m.attempt, n: m.n, waitMs });

test('P2 RaceLink: the first too-fast answer is retried promptly, later ones back off from TOO_FAST_MIN_MS; expiry TOO_FAST_EXPIRY_MS past the first wait', () => {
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
  assert.equal(gaps[0], 17 + SLACK_MS, 'the first retry: the server\'s waitMs + SLACK_MS, as before the hold schedule');
  assert.equal(gaps[1], TOO_FAST_MIN_MS + SLACK_MS, 'the second: a heartbeat + slack');
  // backoff never shrinks, except the last retry, which is clipped so it lands at the expiry
  for (let i = 2; i < gaps.length - 1; i++) assert.ok(gaps[i] >= gaps[i - 1], 'backoff never shrinks');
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

// ---------------------------------------------------------------- P3 too-fast deadline and late answers

/** A held server: finishes received before `eligible` are answered too-fast with waitMs 17, later ones win. */
const heldServer = (eligible = Infinity) => (m, n, t) => (m.t === 'run' ? ackFor(m)
  : t >= eligible ? { t: 'roundOver', roundId: m.roundId } : tooFast(m, 17));
const finishes = (s) => s.sent.filter((m) => m.t === 'arrived');

test('P3 RaceLink: two answers delivered together late do not shorten the window: a finish eligible before the deadline counts', () => {
  // Codex's replay: the first two answers come back together at 1,250 ms (the first finish at 0 ms and its
  // resend at 1,200 ms), later ones at once; the server accepts from 7,200 ms. The deadline is fixed by the
  // first answer: 1,250 + 17 + TOO_FAST_EXPIRY_MS = 7,267 ms. a4519ea debited the replaced timers and gave
  // up at 7,137 ms.
  let k = 0;
  const s = scripted(heldServer(7200), { latency: (m, n, t) => (m.t === 'arrived' && ++k <= 2 ? 1250 - t : null) });
  s.go();
  s.advance(1249);
  assert.equal(finishes(s).length, 2, 'the finish and its unanswered resend');
  s.advance(60_000);
  assert.deepEqual(s.fails, [], 'not given up before the deadline');
  const last = finishes(s).at(-1).at;
  assert.ok(last >= 7200 && last <= 1250 + 17 + TOO_FAST_EXPIRY_MS, `accepted at ${last} ms, inside the window`);
  assert.equal(s.answers.at(-1).t, 'roundOver');
  assert.ok(finishes(s).every((m) => m.at <= 1250 + 17 + TOO_FAST_EXPIRY_MS), 'no retry past the deadline');
  assert.equal(s.timers.length, 0);
});

test('P3 RaceLink: answers that each take 1,100 ms do not extend the window: given up by the first answer at or after the deadline', () => {
  const LAT = 1100;
  const s = scripted(heldServer(), { latency: (m) => (m.t === 'arrived' ? LAT : null) });
  s.go();
  s.advance(120_000);
  const deadline = LAT + 17 + TOO_FAST_EXPIRY_MS; // the first answer arrives at 1,100 ms
  assert.equal(s.fails.length, 1);
  assert.deepEqual(s.fails[0].slice(0, 2), ['arrived', 'too-fast']);
  assert.ok(s.fails[0][2] >= deadline, `given up at ${s.fails[0][2]} ms, deadline ${deadline}`);
  assert.ok(s.fails[0][2] <= deadline + LAT, `given up at ${s.fails[0][2]} ms: within one answer delay of the deadline (a4519ea: 17,017 ms)`);
  assert.ok(finishes(s).every((m) => m.at <= deadline), 'no retry past the deadline');
  assert.ok(s.maxUnanswered <= 1, `${s.maxUnanswered} finishes in flight at once`);
  assert.equal(s.timers.length, 0);
});

test('P3 RaceLink: a lone late answer after MAX_SENDS unanswered finishes frees one send only (never more than MAX_SENDS unanswered)', () => {
  // the server answers only the first finish, and that answer arrives at 12,000 ms: after the fifth send
  // (11,600 ms), before the no-ack timer (15,600 ms). a4519ea reset the count: nine unanswered sends.
  const s = scripted((m, n, t) => (m.t === 'run' ? ackFor(m) : t === 0 ? tooFast(m, 17) : null),
    { latency: (m, n, t) => (m.t === 'arrived' ? 12_000 - t : null) });
  s.go();
  s.advance(11_999);
  assert.equal(finishes(s).length, MAX_SENDS);
  s.advance(120_000);
  assert.equal(s.answers.filter((m) => m.t === 'rejected').length, 1, 'one answer in all');
  assert.equal(finishes(s).length, MAX_SENDS + 1, 'the answer frees one send (its prompt retry), no more');
  assert.equal(s.maxUnanswered, MAX_SENDS);
  assert.deepEqual(s.fails.map((f) => f.slice(0, 2)), [['arrived', 'no-ack']]);
  assert.equal(s.timers.length, 0);
});

test('P3 RaceLink: past the deadline, a late too-fast answer to an older finish does not give up while the latest finish is out', () => {
  // first answer at 0 ms: deadline 17 + TOO_FAST_EXPIRY_MS = 6,017 ms. The answer to send 2 (47 ms) is
  // delayed to 6,100 ms; the server accepts from 6,000 ms, and the clipped last retry (6,017 ms) is
  // answered with the roundOver 200 ms later. The stale answer at 6,100 ms names send 2, not the latest.
  const deadline = 17 + TOO_FAST_EXPIRY_MS;
  const s = scripted(heldServer(6000), { latency: (m, n, t) => (m.t !== 'arrived' ? null : m.n === 2 ? 6100 - t : t >= 6000 ? 200 : null) });
  s.go();
  s.advance(60_000);
  assert.deepEqual(s.fails, [], 'the stale answer is ignored');
  const stale = s.answers.find((m) => m.n === 2);
  assert.ok(stale?.reason === 'too-fast' && stale.at > deadline, 'the old finish\'s answer arrived after the deadline');
  assert.equal(s.answers.at(-1).t, 'roundOver');
  assert.equal(finishes(s).at(-1).at, deadline, 'the latest finish is the clipped last retry');
  assert.equal(s.timers.length, 0);
});

test('P3 Worker Lobby: a rejection echoes the finish\'s send number n (only a valid one)', async () => {
  const rig = await workerRig();
  try {
    const { b, r, lvl } = race(rig);
    rig.advance(COUNTDOWN_MS);
    b.say({ t: 'run', roundId: r.roundId, attempt: 1, choices: lvl.solution });
    for (const [n, echo] of [[3, 3], [1, 1], [0, undefined], [1.5, undefined], ['2', undefined], [2e6, undefined], [undefined, undefined]]) {
      b.say({ t: 'arrived', roundId: r.roundId, attempt: 1, ...(n === undefined ? {} : { n }) });
      const rej = b.last('rejected');
      assert.equal(rej?.reason, 'too-fast');
      assert.equal(rej.n, echo, `n ${n}`);
      assert.equal(Object.hasOwn(rej, 'n'), echo !== undefined);
    }
  } finally {
    rig.restore();
  }
});

// Seeded random delays, drops, groupings and server holds. Invariants: never more than MAX_SENDS finishes
// unanswered; a too-fast give-up never comes before the deadline fixed by the first answer (and, with no
// drops, within the longest answer delay after it); with no drops, a server that accepts by
// deadline - (longest answer delay) always gets the finish; every run ends with nothing scheduled.
test('P3 RaceLink property: random answer delays, groupings and drops keep the deadline monotonic and unanswered finishes bounded', () => {
  let seed = 4242;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  let won = 0, gaveUp = 0, noAck = 0;
  for (let trial = 0; trial < 1500; trial++) {
    const maxLat = Math.floor(rnd() * 2500);
    const drops = rnd() < 0.3 ? rnd() * 0.5 : 0;
    const group = rnd() < 0.4 ? 250 + Math.floor(rnd() * 1000) : 0; // answers held to the next multiple
    const eligible = rnd() < 0.2 ? Infinity : Math.floor(rnd() * 12_000);
    const honest = rnd() < 0.3 && eligible < Infinity; // waitMs = the real remaining time, or a held clock's 17
    let dropped = 0;
    const s = scripted((m, n, t) => {
      if (m.t === 'run') return ackFor(m);
      if (rnd() < drops) { dropped++; return null; }
      return t >= eligible ? { t: 'roundOver', roundId: m.roundId } : tooFast(m, honest ? Math.max(1, eligible - t) : 17);
    }, { latency: (m, n, t) => {
      if (m.t !== 'arrived') return null;
      const at = t + Math.floor(rnd() * (maxLat + 1));
      return (group ? Math.min(Math.ceil(at / group) * group, t + maxLat) : at) - t;
    } });
    s.go();
    s.advance(300_000);
    const ctx = JSON.stringify({ trial, maxLat, drops, group, eligible, honest, fails: s.fails, sent: finishes(s).map((m) => m.at) });
    assert.ok(s.maxUnanswered <= MAX_SENDS, `${s.maxUnanswered} unanswered ${ctx}`);
    assert.equal(s.timers.length, 0, `ended ${ctx}`);
    assert.ok(finishes(s).length < 60, `bounded sends ${ctx}`);
    const first = s.answers.find((m) => m.reason === 'too-fast');
    const deadline = first ? first.at + first.waitMs + TOO_FAST_EXPIRY_MS : Infinity;
    const over = s.answers.some((m) => m.t === 'roundOver');
    assert.ok(over !== (s.fails.length === 1), `either won or failed once ${ctx}`);
    if (over) won++;
    for (const [, reason, at] of s.fails) {
      if (reason === 'too-fast') {
        gaveUp++;
        assert.ok(at >= deadline, `too-fast give-up at ${at} before the deadline ${deadline} ${ctx}`);
        // with no drops: within one answer delay of the deadline, unless answers are slower than ACK_MS (then
        // the latest finish may be resent on the unanswered schedule before its answer comes back)
        if (!dropped) assert.ok(at <= deadline + maxLat + (maxLat >= ACK_MS ? MAX_SENDS * MAX_GAP_MS : 0), `too-fast give-up at ${at}, deadline ${deadline} ${ctx}`);
      } else noAck++;
    }
    if (!dropped && eligible <= deadline - maxLat) assert.ok(over, `a finish eligible inside the window was lost ${ctx}`);
  }
  assert.ok(won > 300 && gaveUp > 100 && noAck > 10, `exercised: ${won} won, ${gaveUp} too-fast give-ups, ${noAck} no-ack`);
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
