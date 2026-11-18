// Shared test rig: worker.js's Lobby under Node with fake sockets, a coupled Date.now / performance.now
// source and a captured heartbeat (moved here from leftover-r2.test.mjs so later rounds use the same rig).
import { register } from 'node:module';
import assert from 'node:assert/strict';
import { generateLevel, campaignParams, randomParams, simulate } from '../public/js/level.js';
import { PROTOCOL_VERSION as V } from '../rooms.js';
import { expectedTravelMs } from './expected-travel.mjs';

export const levelFor = (round) => generateLevel(round.level ? campaignParams(round.level) : randomParams(round.difficulty, round.seed));
export const legalFor = (lvl) => expectedTravelMs(simulate(lvl, lvl.solution).steps);
export const HOUR = 3_600_000;

/** worker.js under Node: `cloudflare:workers` is mapped to a one-line DurableObject stub. */
export async function loadWorker() {
  const stub = 'export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }';
  const hooks = `export async function resolve(s, c, next) {
    if (s === 'cloudflare:workers') return { url: 'data:text/javascript,' + encodeURIComponent(${JSON.stringify(stub)}), shortCircuit: true };
    return next(s, c);
  }`;
  register('data:text/javascript,' + encodeURIComponent(hooks));
  return import('../worker.js');
}

export class FakeSocket {
  constructor() { this.listeners = {}; this.sent = []; this.closed = []; }
  accept() {}
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  send(s) { this.sent.push(JSON.parse(s)); }
  close(code, reason) { this.closed.push({ code, reason }); }
  emit(t, ev) { for (const f of this.listeners[t] || []) f(ev); }
}

/**
 * The object on `obj`'s prototype chain that owns `key` (null: none). On Node 20+ `performance.now` lives
 * on the immediate prototype (Performance.prototype); on Node 18 the immediate prototype is
 * InternalPerformance.prototype, which has no `now`, and Performance.prototype one level higher owns it.
 */
export function protoOwner(obj, key) {
  for (let p = Object.getPrototypeOf(obj); p; p = Object.getPrototypeOf(p)) if (Object.hasOwn(p, key)) return p;
  return null;
}

/**
 * Point Date.now and performance.now at one function (coupled, as on deployed Workers); returns restore().
 * Node 18's Performance.prototype.now is non-writable, so plain assignment from an ES module (strict mode)
 * throws there: the mock is an own, configurable `now` property on the `performance` instance itself,
 * shadowing whichever prototype owns `now` (however far up the chain), and restore() puts back the
 * original own descriptor or deletes the shadow. defineProperty on the instance never consults the
 * prototype's writability, so the depth of the chain does not matter. If installing fails half-way,
 * everything already replaced is restored before the error propagates.
 */
export function stubClocks(fn) {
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
 * Node 18 in miniature: make `owner.now` (the prototype that owns performance.now, found by protoOwner)
 * non-writable, then check that plain assignment throws, that stubClocks installs over it anyway and that
 * restore() leaves performance exactly as it was. The owner's descriptor is always put back.
 */
export function checkMockOverNonWritableNow(owner) {
  const ownerDesc = Object.getOwnPropertyDescriptor(owner, 'now');
  assert.ok(ownerDesc?.configurable, 'the owner of performance.now can be reconfigured');
  const ownBefore = Object.getOwnPropertyDescriptor(performance, 'now');
  const dateNow = Date.now;
  Object.defineProperty(owner, 'now', { ...ownerDesc, writable: false });
  try {
    assert.equal(Object.getOwnPropertyDescriptor(owner, 'now').writable, false, 'the simulation took effect');
    assert.throws(() => { performance.now = () => 1; }, TypeError, 'plain assignment throws (strict ES module), as on Node 18');
    assert.deepEqual(Object.getOwnPropertyDescriptor(performance, 'now'), ownBefore, 'the failed assignment changed nothing');
    const restore = stubClocks(() => 42);
    try {
      assert.ok(Object.hasOwn(performance, 'now'), 'the mock is an own property of the instance');
      assert.equal(performance.now(), 42);
      assert.equal(Date.now(), 42);
    } finally {
      restore();
    }
    assert.deepEqual(Object.getOwnPropertyDescriptor(performance, 'now'), ownBefore, 'the shadow is gone (or the own property is back)');
    if (!ownBefore) assert.equal(performance.now, ownerDesc.value, 'performance.now resolves to the owner\'s function again');
    assert.equal(Date.now, dateNow);
    assert.notEqual(performance.now(), 42);
    assert.notEqual(Date.now(), 42);
  } finally {
    Object.defineProperty(owner, 'now', ownerDesc);
    if (Date.now !== dateNow) Date.now = dateNow;
  }
}

/**
 * The Workers runtime as far as the Lobby can see it: Date.now() and performance.now() are ONE source (the
 * last-I/O timestamp), so a wall-clock jump moves both; setInterval is captured so the test fires the
 * heartbeat as real time passes. advance(ms) is real time (source + heartbeat); jump(ms) moves only the
 * source (a wall-clock adjustment, seen by both APIs at once); delayNextBeat(ms) makes the next heartbeat
 * callback run ms late (a busy isolate).
 */
export async function workerRig() {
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
export function race(rig) {
  const a = rig.connect(), b = rig.connect();
  a.say({ t: 'create', v: V, name: 'A' });
  b.say({ t: 'join', v: V, code: a.last('room').code, name: 'B' });
  a.say({ t: 'settings', pick: { type: 'level', level: 2 } });
  a.say({ t: 'start' });
  const r = a.last('round');
  const lvl = levelFor(r);
  return { a, b, r, lvl, legal: legalFor(lvl) };
}
