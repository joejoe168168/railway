// Minimal WebSocket client for online rooms (protocol: see the header of rooms.js).
const CONNECT_TIMEOUT_MS = 8000;
// Protocol this page speaks (rooms.js PROTOCOL_VERSION). Sent on create/join; a server that says hello
// with a lower `v` (or none) is too old to race with, and a server whose `minV` is higher wants a reload.
export const CLIENT_PROTOCOL = 6;

/** null when this page and the server can play together, else 'reload' (page too old) or 'server' (server too old). */
export function protocolMismatch(serverV, serverMinV) {
  if (!Number.isInteger(serverV) || serverV < CLIENT_PROTOCOL) return 'server';
  if (Number.isInteger(serverMinV) && serverMinV > CLIENT_PROTOCOL) return 'reload';
  return null;
}

const mono = () => (globalThis.performance?.now ? performance.now() : Date.now());
const monoNow = mono; // runCountdown's default (its own `mono` option shadows the name)

/**
 * Server clock estimate, anchored to a monotonic local clock (performance.now), so a device clock that
 * jumps (NTP, the user, sleep) does not move it. Each sample is { offset: server ms - local mono ms,
 * rtt, at }. The estimate uses the lowest-RTT sample among the fresh ones (younger than SAMPLE_TTL_MS),
 * so an old sample from before a network change cannot stick for the life of the socket; when every
 * sample is stale the newest one is used until a fresh ping lands.
 */
export class ServerClock {
  static SAMPLE_TTL_MS = 60_000;
  static MAX_SAMPLES = 8;
  constructor(now = mono) {
    this.mono = now;
    this.samples = [];
  }

  reset() { this.samples = []; }

  /** A sample from a message stamped `serverMs` that arrived now, sent at local mono `sentAt` (null: unknown). */
  add(serverMs, sentAt = null) {
    const t = this.mono();
    if (!Number.isFinite(serverMs)) return;
    let rtt = 2000, mid = t; // hello: no send time, so a poor (high-RTT) sample that only fills in until a pong
    if (Number.isFinite(sentAt)) {
      if (sentAt > t) return; // not from this clock
      rtt = t - sentAt;
      mid = sentAt + rtt / 2;
    }
    this.samples.push({ offset: serverMs - mid, rtt, at: t });
    if (this.samples.length > ServerClock.MAX_SAMPLES) this.samples.shift();
  }

  /** The sample in use (null before any). */
  best() {
    const t = this.mono();
    const fresh = this.samples.filter((s) => t - s.at <= ServerClock.SAMPLE_TTL_MS);
    if (!fresh.length) return this.samples[this.samples.length - 1] || null;
    return fresh.reduce((a, b) => (b.rtt < a.rtt || (b.rtt === a.rtt && b.at > a.at) ? b : a));
  }

  /** Age (ms) of the sample in use; Infinity before any. */
  age() { const b = this.best(); return b ? this.mono() - b.at : Infinity; }

  /** Server time now (epoch ms). Before any sample: the local wall clock. */
  now() {
    const b = this.best();
    return b ? this.mono() + b.offset : Date.now();
  }

  /** Local mono time (performance.now) at which the server clock reads `serverMs`. */
  toLocal(serverMs) { return this.mono() + (serverMs - this.now()); }
}

// Online 3-2-1-GO. The server sends startAt = now + COUNTDOWN_MS (rooms.js imports this value) and refuses
// launches before it; the page counts NET_STEPS steps of NET_STEP_MS that end on GO at startAt.
export const NET_STEP_MS = 700;
export const NET_STEPS = 3; // 3, 2, 1 (then GO)
export const COUNTDOWN_MS = NET_STEPS * NET_STEP_MS;
const GO_EARLY_MS = 15; // a timer this close to its step fires it (timers are never that exact)

/**
 * Run the online countdown lined up with the server's `startAt` (no DOM; main.js draws it). GO (the unlock)
 * is recomputed from the current clock estimate at every step and rechecked right before it fires, so a
 * fresher estimate that moves the start later keeps the board locked. Steps that are long gone (a slow
 * message, joining mid-round) are skipped; GO always fires. The local wait is capped in case the estimate
 * is badly off.
 *   startAt                 server epoch ms of GO
 *   serverNow()             server clock estimate (epoch ms)
 *   mono()                  local monotonic ms (performance.now)
 *   setTimer(fn, ms)        timers (injectable for tests)
 *   alive()                 false once the page moved on (no more callbacks)
 *   onStep(i, show, goMono) step i of 0..NET_STEPS (NET_STEPS = GO); show: draw it (false: skipped);
 *                           goMono: the local mono time of GO by the current estimate
 *   onGo(goMono)            the unlock, never before startAt - GO_EARLY_MS by the current estimate
 * Returns goMono() (the current local estimate of GO).
 */
export function runCountdown({ startAt, serverNow, mono = monoNow, setTimer = (fn, ms) => setTimeout(fn, ms), alive = () => true, onStep = () => {}, onGo = () => {} }) {
  const latest = mono() + (NET_STEPS + 1) * NET_STEP_MS + 1500;
  const goMono = () => Math.min(mono() + (startAt - serverNow()), latest);
  const tick = (i) => {
    if (!alive()) return;
    const last = i === NET_STEPS;
    const go = goMono();
    const wait = go - (NET_STEPS - i) * NET_STEP_MS - mono();
    if (wait > GO_EARLY_MS) { setTimer(() => tick(i), wait); return; }
    onStep(i, last || wait > -NET_STEP_MS / 2, go);
    if (!last) { tick(i + 1); return; }
    onGo(go);
  };
  tick(0);
  return goMono;
}

export const REQUEST_TIMEOUT_MS = 10000; // a create / join with no answer by then has an unknown outcome

// Getting back into the room after the connection dropped (rooms.js Seats). Tries follow each other after
// RESUME_WAITS (the last one repeats), for RESUME_FOR_MS; the server decides whether the seat is still there.
export const RESUME_WAITS = [200, 700, 1500, 3000, 4000];
export const RESUME_FOR_MS = 100_000; // a little longer than the longest time a seat is kept
export const WAKE_FOR_MS = 15_000; // a phone that wakes up later than that still gets this long to try
export const PROBE_MS = 5000; // a ping with no sign of life by then: the connection is dead, whatever the browser says
const KEEPALIVE_MS = 20_000;
const LOST_CODE = 4000; // closing a connection given up on: not a goodbye (no code would free the seat, see rooms.js close)

/**
 * Events besides the server's messages (net.on):
 *   reconnecting   the connection dropped while in a room; Net is getting the seat back by itself
 *   resumed        back in the room (after the `room` message, before a `round` this page has not seen)
 *   link           `reconnecting` changed (also when the page leaves the room meanwhile)
 *   close          disconnected for good (or while not in a room)
 *   requestLost    see request()
 */
export class Net {
  /** opts (tests): setTimer / clearTimer, requestTimeoutMs */
  constructor({ setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (t) => clearTimeout(t), requestTimeoutMs = REQUEST_TIMEOUT_MS, listen = true } = {}) {
    this.ws = null;
    this.handlers = new Map();
    this.id = null;
    this.pending = null;
    this.clock = new ServerClock();
    this.serverV = null; // hello.v / hello.minV of the current socket
    this.serverMinV = null;
    Object.assign(this, { setTimer, clearTimer, requestTimeoutMs });
    // Online attempts: every Create / Join gets an attempt id; leaving the Online screen cancels it.
    // The room request carries `req` = that id and the server echoes it, so only the answer to the
    // current attempt can put this page into a room (see claims()). One attempt at a time: a second
    // Create / Join is refused until the first one is answered (room or error), times out or is cancelled.
    this.attemptSeq = 0;
    this.attempt = 0; // the attempt in flight (0: none)
    this.req = 0; // the room request waiting for its answer (0: none)
    this.reqTimer = null;
    this.seat = null; // { token }: this page's seat in a room, from the answer to create / join
    this.roundId = null; // the last round the page was given
    this.back = null; // getting the seat back: { until, tries, timer, req }
    this.probeTimer = null;
    if (!listen) return;
    // A phone that wakes up, or finds a network again: check the connection now, not at the next keepalive.
    const wake = () => { if (globalThis.document?.visibilityState !== 'hidden') this.wake(); };
    globalThis.document?.addEventListener?.('visibilitychange', wake);
    globalThis.addEventListener?.('online', wake);
    // The page is closed or reloaded for good: free the seat (a page the browser keeps may come back).
    globalThis.addEventListener?.('pagehide', (e) => { if (!e.persisted && this.seat) this.send({ t: 'leave' }); });
  }

  emit(type, m) { for (const fn of this.handlers.get(type) || []) { try { fn(m); } catch (e) { console.error(e); } } }

  /** Is the connection to this page's room lost, and being restored? */
  get reconnecting() { return this.back !== null; }

  /** See protocolMismatch(); only meaningful once connected. */
  get mismatch() { return protocolMismatch(this.serverV, this.serverMinV); }

  get connected() { return this.ws?.readyState === 1; }

  /** Is a Create / Join (connecting, or its room request) still waiting for its outcome? */
  get busy() { return this.attempt !== 0; }

  /**
   * Start a new online attempt (Create / Join click). Returns its id, or 0 while another attempt is in
   * flight: a second request could be acted on by the server too, and its answer would then not say
   * which room this socket is in.
   */
  startAttempt() {
    if (this.attempt) return 0;
    this.attempt = ++this.attemptSeq;
    this.req = 0;
    return this.attempt;
  }

  /** Is attempt `a` still the one in flight (not cancelled or replaced)? */
  isCurrent(a) { return a !== 0 && a === this.attempt; }

  /**
   * Leave the Online screen while connecting or waiting for a room: forget the attempt and close the socket,
   * so a late hello / room / round can't take over whatever the player does next. No-op without one.
   */
  cancelAttempt() {
    if (!this.attempt) return false;
    this.settle();
    this.close();
    return true;
  }

  /**
   * Send a create / join for attempt `a`, tagged with its request id. false when `a` is no longer current
   * or its request already went out. With no answer within requestTimeoutMs the outcome is unknown (the
   * server may have put this socket in a room): the socket is closed, which takes it out of any room, and
   * `requestLost` fires with { reason: 'timeout' }.
   */
  request(a, msg) {
    if (!this.isCurrent(a) || this.req !== 0 || !this.connected) return false;
    this.req = a;
    this.reqTimer = this.setTimer(() => { this.reqTimer = null; if (this.req === a) this.lose('timeout'); }, this.requestTimeoutMs);
    this.send({ ...msg, req: a });
    return true;
  }

  /** Is `m` (a room / error message) the answer to the request in flight? */
  claims(m) { return this.req !== 0 && m?.req === this.req; }

  /** The attempt is over: answered (room or error) or abandoned. Another Create / Join may start. */
  settle() {
    if (this.reqTimer !== null) this.clearTimer(this.reqTimer);
    this.reqTimer = null;
    this.attempt = 0;
    this.req = 0;
  }

  /** The room request's outcome is unknown (no answer, or the socket closed first): drop the socket and say so. */
  lose(reason) {
    this.settle();
    this.close();
    this.emit('requestLost', { reason });
  }

  // ---- getting the seat back ----
  /** The connection dropped while in a room: drop the socket and start trying (the page hears 'reconnecting'). */
  dropped() {
    const ws = this.ws;
    this.ws = null;
    this.stopProbe();
    try { ws?.close(LOST_CODE); } catch { /* already closed */ }
    if (this.back) return;
    this.back = { until: this.clock.mono() + RESUME_FOR_MS, tries: 0, timer: null, req: 0 };
    this.nextTry();
    this.emit('link');
    this.emit('reconnecting');
  }

  nextTry() {
    const b = this.back;
    if (!b) return;
    if (b.timer !== null) this.clearTimer(b.timer);
    if (this.clock.mono() >= b.until) { this.giveUp(); return; }
    const wait = RESUME_WAITS[Math.min(b.tries, RESUME_WAITS.length - 1)];
    b.timer = this.setTimer(() => { b.timer = null; if (this.back === b) this.tryResume(b); }, wait);
  }

  async tryResume(b) {
    b.tries += 1;
    try { await this.connect(); } catch { if (this.back === b) this.nextTry(); return; }
    if (this.back !== b || !this.connected) { if (this.back === b) this.nextTry(); return; }
    b.req = ++this.attemptSeq;
    b.timer = this.setTimer(() => { b.timer = null; if (this.back === b) this.failTry(); }, this.requestTimeoutMs);
    this.send({ t: 'resume', v: CLIENT_PROTOCOL, req: b.req, token: this.seat.token, ...(this.roundId ? { roundId: this.roundId } : {}) });
  }

  /** This try's connection is no good: drop it and try again. */
  failTry() {
    const ws = this.ws;
    this.ws = null;
    this.stopProbe();
    this.back.req = 0;
    try { ws?.close(LOST_CODE); } catch { /* already closed */ }
    this.nextTry();
  }

  /** The seat is gone, or the server cannot be reached: the page is told it is disconnected. */
  giveUp() {
    this.close();
    this.emit('close');
  }

  /** The page came to the front, or the network is back. */
  wake() {
    if (!this.seat) return;
    const b = this.back;
    if (!b) { this.probe(); return; }
    b.until = Math.max(b.until, this.clock.mono() + WAKE_FOR_MS);
    if (b.timer !== null && !b.req) { b.tries = 0; this.nextTry(); } // waiting between tries: start again quickly
  }

  /** Ping, and expect any message at all within PROBE_MS; else the connection is dead (a slept phone's often is). */
  probe() {
    if (!this.connected) return;
    if (this.probeTimer !== null) { this.ping(); return; }
    const ws = this.ws, due = this.clock.mono() + PROBE_MS;
    this.probeTimer = this.setTimer(() => {
      this.probeTimer = null;
      if (this.ws !== ws || !this.seat || this.back) return;
      // fired much too late: this page was asleep, and the answer may be waiting behind this timer. Ask again.
      if (this.clock.mono() > due + 1000) this.probe();
      else this.dropped();
    }, PROBE_MS);
    this.ping(); // (after the timer is set: any answer, however fast, stops it)
  }

  stopProbe() {
    if (this.probeTimer !== null) this.clearTimer(this.probeTimer);
    this.probeTimer = null;
  }

  /** What Net itself keeps from a message. Returns false when the page need not see it. */
  note(m) {
    const answer = this.back !== null && this.back.req !== 0 && m.req === this.back.req;
    if (m.t === 'room') {
      if (m.seat && (answer || this.claims(m)) && typeof m.seat.token === 'string') {
        this.seat = { token: m.seat.token };
        this.id = m.seat.id;
      }
      if (answer) {
        if (this.back.timer !== null) this.clearTimer(this.back.timer);
        this.back = null;
        this.emit('link');
      }
      if (m.state === 'lobby') this.roundId = null;
    } else if (m.t === 'round') {
      this.roundId = typeof m.roundId === 'string' ? m.roundId : null;
    } else if (m.t === 'error' && answer && m.code !== 'update') {
      this.giveUp();
      return false;
    }
    return true;
  }

  connect() {
    if (this.connected && this.id) return Promise.resolve();
    // A second Create/Join click while still connecting shares the same attempt (no crossed sockets).
    if (this.pending) return this.pending;
    if (location.protocol === 'file:') return Promise.reject(new Error('Online play needs the game server (npm start).'));
    // a socket from an earlier attempt that never said hello: drop it so it can't fire into this one
    if (this.ws) { const old = this.ws; this.ws = null; try { old.close(); } catch { /* already closed */ } }
    const p = new Promise((resolve, reject) => {
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
      this.ws = ws;
      // (while getting a seat back the page keeps its id and its clock: the board is still on screen)
      if (!this.back) { this.id = null; this.clock.reset(); }
      this.serverV = this.serverMinV = null;
      let settled = false;
      const live = () => this.ws === ws; // messages from a replaced or closed socket are ignored
      const fail = (msg = 'Could not reach the game server.') => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(msg));
      };
      this.failPending = () => fail('Cancelled.');
      // a server that accepts the socket but never says hello must not leave the button hanging
      const timer = setTimeout(() => {
        if (settled) return;
        fail('The game server did not answer.');
        if (live()) this.ws = null;
        try { ws.close(); } catch { /* ignore */ }
      }, CONNECT_TIMEOUT_MS);
      ws.onerror = () => fail();
      ws.onopen = () => {
        // Keepalive so hosts with idle timeouts (Cloudflare, proxies) keep the socket open; each pong
        // is also a fresh clock sample (older ones expire, see ServerClock), and none means a dead connection.
        ws.keepalive = setInterval(() => { if (live()) this.probe(); }, KEEPALIVE_MS);
        ws.keepalive?.unref?.(); // (Node tests only)
      };
      ws.onmessage = (ev) => {
        if (!live()) return;
        let m;
        try { m = JSON.parse(ev.data); } catch { return; }
        if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;
        this.stopProbe();
        if (m.t === 'hello') {
          if (this.back) this.clock.reset();
          else this.id = m.id;
          this.serverV = Number.isInteger(m.v) ? m.v : null;
          this.serverMinV = Number.isInteger(m.minV) ? m.minV : null;
          // first guess from hello (late by the one-way delay); a few pings below tighten it
          this.clock.add(m.now);
          for (const ms of [0, 300, 900]) setTimeout(() => { if (live()) this.ping(); }, ms);
          if (!settled) { settled = true; clearTimeout(timer); resolve(); }
        } else if (m.t === 'pong') {
          this.onPong(m);
        }
        const wasBack = this.back !== null;
        if (!this.note(m)) return;
        this.emit(m.t, m);
        if (wasBack && this.back === null && live()) this.emit('resumed');
      };
      ws.onclose = () => {
        clearInterval(ws.keepalive);
        fail(); // close before hello: reject (no-op once resolved)
        if (!live()) return;
        if (this.back) { if (this.back.req) this.failTry(); else this.ws = null; return; } // (before hello: connect() rejects)
        if (this.seat) { this.dropped(); return; }
        // closed while a room request was waiting: no answer will come (the server dropped any membership)
        if (this.req) { this.lose('closed'); return; }
        this.ws = null;
        this.id = null;
        this.emit('close');
      };
    });
    this.pending = p;
    const done = () => { if (this.pending === p) this.pending = null; };
    p.then(done, done);
    return p;
  }

  /** Ping with the local monotonic send time; the pong is a clock sample. */
  ping() { this.send({ t: 'ping', c: this.clock.mono() }); }

  onPong(m) { if (Number.isFinite(m.c)) this.clock.add(m.now, m.c); }

  /** Server time in epoch ms (monotonic-anchored estimate). */
  serverNow() { return this.clock.now(); }

  on(type, fn) {
    if (!this.handlers.has(type)) this.handlers.set(type, []);
    this.handlers.get(type).push(fn);
  }

  send(msg) { if (this.connected) this.ws.send(JSON.stringify(msg)); }

  /**
   * The player leaves the room. While the connection is down there is nobody to tell yet, and the seat would wait for
   * them (the others could not even start without their host): a second connection gives it back in the background.
   */
  leave() {
    const token = this.back ? this.seat?.token : null;
    this.send({ t: 'leave' });
    this.close();
    if (token) this.returnSeat(token);
  }

  async returnSeat(token, tries = 4) {
    const n = new Net({ setTimer: this.setTimer, clearTimer: this.clearTimer, requestTimeoutMs: this.requestTimeoutMs, listen: false });
    try {
      await n.connect();
      n.send({ t: 'resume', v: CLIENT_PROTOCOL, req: 1, token });
      n.send({ t: 'leave' });
      this.setTimer(() => n.close(), 1500);
    } catch {
      n.close();
      if (tries > 1) this.setTimer(() => this.returnSeat(token, tries - 1), 4000);
    }
  }

  /** Disconnect on purpose: out of any room (say `leave` first), and no trying to get back. */
  close() {
    const ws = this.ws;
    const back = this.back;
    if (back && back.timer !== null) this.clearTimer(back.timer);
    this.back = this.seat = this.roundId = null;
    if (back) this.emit('link');
    this.stopProbe();
    this.ws = null;
    this.id = null;
    this.pending = null;
    this.failPending?.(); // a connect() still waiting for hello rejects now, not when the socket gets round to closing
    this.failPending = null;
    try { ws?.close(); } catch { /* ignore */ }
  }
}
