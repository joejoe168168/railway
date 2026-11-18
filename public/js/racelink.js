// Client side of a server-checked online race (rooms.js `run` / `runAck` / `arrived` / `rejected`).
// No DOM here, so tests can drive it against rooms.js with a lossy channel and fake timers.
//
// Every launch is a new attempt (1, 2, 3, ... per round) tagged with the round's roundId. A launch is
// sent until the server acknowledges it (runAck) and a finish until the server answers it (roundOver
// or a rejection), each with a bounded number of sends. Retries repeat the same attempt, which the
// server treats as the same launch (idempotent). Answers for another round or an older attempt are
// ignored, and every timer belongs to the current attempt: a new launch or the end of the round
// cancels it. When the server keeps quiet or refuses for good, onFail(what, reason) lets the page put
// the player back to building instead of leaving them on a finished-looking board.
//
// A finish answered `too-fast` is not an unanswered send: the server is alive and says "wait". Those
// answers have their own schedule (TOO_FAST_*): the retry waits at least the server's waitMs and at least
// TOO_FAST_MIN_MS, doubling up to TOO_FAST_MAX_GAP_MS, and the attempt is given up as too-fast only once
// the retries have waited TOO_FAST_EXPIRY_MS past the first answer's waitMs. The Worker room clock can hold
// for a beat or more (rooms.js workerClock) and keep answering a small waitMs; a valid winning run must
// outlast that. Each answer also restarts the MAX_SENDS budget for unanswered sends.

export const ACK_MS = 1200; // no answer within this (doubling, capped at MAX_GAP_MS) → send again
export const MAX_GAP_MS = 4000;
export const MAX_SENDS = 5; // per attempt, for the launch and for the finish (sends nobody answered)
export const SLACK_MS = 30; // added to the server's wait so the retry lands just after the boundary
export const TOO_FAST_MIN_MS = 100; // one Worker heartbeat (rooms.js HEARTBEAT_MS): a held clock moves at the next beat
export const TOO_FAST_MAX_GAP_MS = 1000;
export const TOO_FAST_EXPIRY_MS = 6000; // retrying too-fast answers this long past the first answer's waitMs

export class RaceLink {
  /**
   * send(msg)          sends a protocol message (may silently drop it, like a full token bucket)
   * serverNow()        server clock estimate (epoch ms)
   * onFail(what, reason, attempt)   this attempt can't count: 'run' | 'arrived', a rejected reason or 'no-ack'
   * setTimer / clearTimer           injectable for tests
   */
  constructor({ send, serverNow, onFail = () => {}, setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (t) => clearTimeout(t), ackMs = ACK_MS, maxSends = MAX_SENDS } = {}) {
    Object.assign(this, { send, serverNow, onFail, setTimer, clearTimer, ackMs, maxSends });
    this.roundId = null;
    this.seq = 0;
    this.cur = null;
    this.timer = null;
  }

  /** The attempt in flight (0: none). */
  get attempt() { return this.cur?.attempt ?? 0; }

  /** A new round: forget every earlier attempt and timer. */
  begin(roundId) {
    this.end();
    this.roundId = typeof roundId === 'string' ? roundId : null;
    this.seq = 0;
  }

  /** The round ended (roundOver, left, new round): stop all timers, ignore anything late. */
  end() {
    this.clear();
    this.cur = null;
    this.roundId = null;
  }

  clear() {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
  }

  after(ms, fn) {
    this.clear();
    const cur = this.cur;
    this.timer = this.setTimer(() => { this.timer = null; if (this.cur === cur) fn(); }, Math.max(0, ms));
  }

  gap(n) { return Math.min(this.ackMs * 2 ** Math.max(0, n - 1), MAX_GAP_MS); }

  /** The train left with `choices`. Returns the new attempt id (0 when no round is on). */
  launch(choices) {
    if (!this.roundId) return 0;
    this.clear();
    this.cur = { attempt: ++this.seq, choices: [...choices], acked: false, gaveUp: false, result: null, eligibleAt: null, arrived: false, runSends: 0, arriveSends: 0, failed: false, fastTries: 0, fastWaited: 0, fastBudget: null };
    this.sendRun();
    return this.cur.attempt;
  }

  sendRun() {
    const c = this.cur;
    if (!c || c.failed) return;
    if (c.runSends >= this.maxSends) {
      c.gaveUp = true; // the server never confirmed this launch
      if (c.arrived) this.fail('run', 'no-ack');
      return;
    }
    c.runSends += 1;
    // the resend timer goes first, so an answer (however fast) can cancel or replace it
    this.after(this.gap(c.runSends), () => { if (!c.acked) this.sendRun(); });
    this.send({ t: 'run', roundId: this.roundId, attempt: c.attempt, choices: c.choices });
  }

  /** The local train reached the station: a pending finish until the server decides. */
  arrive() {
    const c = this.cur;
    if (!c || c.failed || c.arrived) return;
    c.arrived = true;
    // gave up and never acknowledged: this launch can't count (a late ack before now cleared gaveUp)
    if (c.gaveUp && !c.acked) { this.fail('run', 'no-ack'); return; }
    if (c.acked) this.arriveWhenEligible(0);
    // not acknowledged yet: the launch is still being (re)sent; its runAck sends the finish
  }

  /** Send the finish once the server says it can count (eligibleAt), or after `minWait`. */
  arriveWhenEligible(minWait) {
    const c = this.cur;
    const left = Number.isFinite(c.eligibleAt) ? c.eligibleAt - this.serverNow() : 0;
    const wait = Math.max(left, minWait);
    if (wait <= 0) this.sendArrived();
    else this.after(wait + SLACK_MS, () => this.sendArrived());
  }

  sendArrived() {
    const c = this.cur;
    if (!c || c.failed) return;
    if (c.arriveSends >= this.maxSends) { this.fail('arrived', 'no-ack'); return; }
    c.arriveSends += 1;
    // no answer (dropped, or lost on the way back): ask again; the server answers a decided round with its roundOver
    this.after(this.gap(c.arriveSends), () => this.sendArrived());
    this.send({ t: 'arrived', roundId: this.roundId, attempt: c.attempt });
  }

  matches(m) { return !!this.cur && !!this.roundId && m?.roundId === this.roundId && m?.attempt === this.cur.attempt; }

  /** runAck from the server. true when it was for the current attempt. */
  onAck(m) {
    if (!this.matches(m)) return false;
    const c = this.cur;
    if (c.failed) return true;
    const first = !c.acked;
    c.acked = true;
    // An acknowledgement that beats the local arrival settles the launch, even after the resend budget ran
    // out (gaveUp): the server has the run, so the finish must be sent, not dropped as 'no-ack'. (Once the
    // train has arrived without an ack the attempt has already failed and returned above.)
    c.gaveUp = false;
    c.result = m.result ?? null;
    c.eligibleAt = Number.isFinite(m.eligibleAt) ? m.eligibleAt : null;
    if (first) this.clear(); // stop resending the launch
    if (c.arrived && first) this.arriveWhenEligible(0);
    return true;
  }

  /**
   * A rejection. Returns 'stale' (another round / attempt: ignored), 'ended' (the round is over or moved on),
   * 'retry' (waiting fixes it: sent again after the server's wait) or 'fail' (onFail was called).
   */
  onRejected(m) {
    if (!this.matches(m)) return 'stale';
    const c = this.cur;
    if (c.failed) return 'stale';
    const wait = Number.isFinite(m.waitMs) ? Math.max(0, m.waitMs) : this.ackMs;
    switch (m.reason) {
      case 'not-playing':
      case 'wrong-round':
        this.end();
        return 'ended';
      case 'stale-attempt':
        return 'stale';
      case 'too-early':
        if (m.what === 'run') {
          // the server's eligible launch time: send the same launch again just after it
          if (c.runSends >= this.maxSends) { this.fail('run', m.reason); return 'fail'; }
          this.after(wait + SLACK_MS, () => this.sendRun());
          return 'retry';
        }
        if (c.arriveSends >= this.maxSends) { this.fail('arrived', m.reason); return 'fail'; }
        this.after(wait + SLACK_MS, () => this.sendArrived());
        return 'retry';
      case 'too-fast': {
        if (Number.isFinite(m.eligibleAt)) c.eligibleAt = m.eligibleAt;
        // Answered: the send got through, so it does not count against the unanswered budget. Wait at least
        // the server's waitMs and a backed-off minimum (a held Worker clock answers a small waitMs until its
        // next beat), and give up only after TOO_FAST_EXPIRY_MS of retries past the first answer's wait.
        c.arriveSends = 0;
        if (c.fastBudget === null) c.fastBudget = wait + TOO_FAST_EXPIRY_MS;
        const left = c.fastBudget - c.fastWaited;
        if (left <= 0) { this.fail('arrived', m.reason); return 'fail'; }
        const backoff = Math.min(TOO_FAST_MIN_MS * 2 ** c.fastTries, TOO_FAST_MAX_GAP_MS);
        const delay = Math.min(Math.max(wait, backoff) + SLACK_MS, left);
        c.fastTries += 1;
        c.fastWaited += delay;
        this.after(delay, () => this.sendArrived());
        return 'retry';
      }
      case 'no-run':
        // the server never got this launch (dropped): send it again; its runAck sends the finish
        if (c.runSends >= this.maxSends) { this.fail('arrived', m.reason); return 'fail'; }
        c.acked = false;
        this.sendRun();
        return 'retry';
      default:
        this.fail(m.what === 'run' ? 'run' : 'arrived', String(m.reason || 'rejected'));
        return 'fail';
    }
  }

  /** The round's result arrived: nothing more to send. */
  onRoundOver(m) {
    if (this.roundId && m?.roundId === this.roundId) this.end();
  }

  fail(what, reason) {
    const c = this.cur;
    this.clear();
    if (!c || c.failed) return;
    c.failed = true;
    this.onFail(what, reason, c.attempt);
  }
}
