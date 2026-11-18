// Fix batch 2 (leftover P3 findings of the PR #8 re-review). One section per finding:
//   P3-1 a late crash callback after the round settled     P3-2 a late launch acknowledgement after giving up
//   P3-3 WebSocket limits at the adapter boundary            P3-4 one emoji per avatar badge
//   P3-5 a failed Next does not repeat; the host gets Lobby
// No browser (Chromium is not installed on this host): P3-1 drives the real world.js Board.run / updateRun in
// Node with simulated frames; P3-4 checks the filter against Intl.Segmenter plus the badge CSS; P3-5 drives
// the real rooms.js with a page model built from the same standings.js helpers main.js uses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import * as THREE from 'three';
import { createRooms, binaryBytes, COUNTDOWN_MS, MAX_FRAME_BYTES, RATE, PROGRESS_RESERVE, PROTOCOL_VERSION as V } from '../rooms.js';
import { generateLevel as realGenerateLevel, campaignParams, randomParams, simulate } from '../public/js/level.js';
import { Board } from '../public/js/world.js';
import { RaceLink, MAX_SENDS, ACK_MS } from '../public/js/racelink.js';
import { whileLive, resultsActions, failedAdvance, resultToApply, NEXT_AUTO_MS } from '../public/js/standings.js';
import { isEmojiAvatar, cleanAvatar, MAX_EMOJI_UNITS } from '../public/js/avatar.js';
import { avatarIcon } from '../public/js/progress.js';
import { expectedTravelMs } from './expected-travel.mjs';

const main = readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');

function lcg(seed = 42) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
}
const levelFor = (round) => realGenerateLevel(round.level ? campaignParams(round.level) : randomParams(round.difficulty, round.seed));
const travelFor = (lvl) => expectedTravelMs(simulate(lvl, lvl.solution).steps);

/** rooms.js on a fake clock with fake sockets (same shape as party.test.mjs). */
function harness(opts = {}) {
  let t = 5_000_000;
  const rooms = createRooms({ now: () => t, random: lcg(opts.seed), ...opts });
  const mk = () => {
    const inbox = [];
    const closed = [];
    const c = rooms.open({ send: (s) => inbox.push(JSON.parse(s)), close: (code, reason) => closed.push({ code, reason }) });
    const say = (m) => rooms.message(c, typeof m === 'string' ? m : JSON.stringify(m));
    const last = (type) => [...inbox].reverse().find((m) => m.t === type);
    const all = (type) => inbox.filter((m) => m.t === type);
    return { c, inbox, closed, say, last, all };
  };
  return { rooms, mk, tick: (ms) => { t += ms; }, now: () => t };
}
function party(n = 2, opts = {}) {
  const h = harness(opts);
  const ps = Array.from({ length: n }, () => h.mk());
  ps[0].say({ t: 'create', v: V, name: 'A', avatar: 'fox' });
  const code = ps[0].last('room').code;
  ps.slice(1).forEach((p, i) => p.say({ t: 'join', v: V, code, name: String.fromCharCode(66 + i), avatar: 'owl' }));
  return { ...h, ps, code };
}

// ---------------------------------------------------------------- P3-1 late crash after the round settled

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

/** The solution with its last piece wrong: the train drives most of the route, then crashes. */
function lateCrash(lvl) {
  const sol = lvl.solution;
  for (const alt of ['S', 'L', 'R']) {
    if (alt === sol[sol.length - 1]) continue;
    const ch = [...sol.slice(0, -1), alt];
    if (simulate(lvl, ch).result === 'crash') return ch;
  }
  return null;
}

/**
 * The page's online launch as main.js builds it: a game, a player, the crash / end handlers (what they do
 * to the player's state and how much feedback they play) and the `live` guard. `guard: false` is the old
 * page (handlers checked only `game !== g`). The round is settled (another player won) while the losing
 * train is still driving towards its crash, exactly like applyResult does it.
 */
function lateCrashRun({ guard }) {
  const lvl = realGenerateLevel(campaignParams(12));
  const choices = lateCrash(lvl);
  assert.ok(choices, 'a route that crashes late');
  const board = headlessBoard(lvl);
  let mono = 10_000;
  const g = { mode: 'online', roundOver: false };
  const game = () => g;
  const single = false;
  const p = { state: 'running', crashes: 0, choices };
  const feedback = [];
  const handlers = {
    onChuff: () => {},
    onCrash: (reason) => { if (game() !== g) return; feedback.push('crash-sound', 'buzz', `toast:${reason}`); p.state = 'crashed'; p.crashes++; },
    onArrive: () => { feedback.push('arrive'); },
    onDone: (outcome) => { if (game() !== g) return; if (outcome === 'crash') { feedback.push('retry'); p.choices = []; if (p.state === 'crashed') p.state = 'build'; } },
  };
  const live = () => game() === g && !(g.roundOver && !single);
  const run = board.run(choices, { speed: 1, clock: () => mono, ...(guard ? whileLive(live, handlers) : handlers) });
  let settledAt = null;
  for (let f = 0; f < 20_000 && !run.done; f++) {
    mono += 16;
    board.updateRun(run, 0.016);
    // the other player's win arrives while this train is still on its way (a third of the drive done)
    if (settledAt === null && run.d > run.route.dist / 3) {
      assert.equal(run.state, 'moving');
      g.roundOver = true; // applyResult: game.roundOver = true; everyone not 'won' is 'done'
      p.state = 'done';
      settledAt = f;
    }
  }
  assert.ok(settledAt !== null && run.done && run.state === 'crash', 'the losing train did reach its crash after the round settled');
  return { p, feedback };
}

test('P3-1 late crash: once the round is settled the losing train\'s crash changes nothing (real Board, node-level)', () => {
  const fixed = lateCrashRun({ guard: true });
  assert.equal(fixed.p.state, 'done', 'the settled state stays');
  assert.equal(fixed.p.crashes, 0);
  assert.deepEqual(fixed.feedback, [], 'no crash sound, buzz, toast or retry behind the results');
  // the old page: the late crash overwrote 'done' with 'crashed' (then 'build') and played its feedback
  const old = lateCrashRun({ guard: false });
  assert.notEqual(old.p.state, 'done');
  assert.ok(old.feedback.includes('crash-sound'));
});

test('P3-1 whileLive: every handler is dropped once live() is false; non-functions pass through', () => {
  let on = true;
  const calls = [];
  const h = whileLive(() => on, { onCrash: (r) => calls.push(['crash', r]), onDone: (o) => calls.push(['done', o]), speed: 2 });
  h.onCrash('gap');
  on = false;
  h.onCrash('wall');
  h.onDone('crash');
  assert.deepEqual(calls, [['crash', 'gap']]);
  assert.equal(h.speed, 2);
});

test('P3-1 main.js: every launch callback goes through the live guard (game changed, or a race round settled)', () => {
  const launch = main.slice(main.indexOf('function launch(p)'), main.indexOf('/** What a launch does on the way'));
  assert.match(launch, /const live = \(\) => game === g && !\(g\.roundOver && !single\);/);
  assert.match(launch, /\.\.\.whileLive\(live, launchHandlers\(p, g, single\)\)/);
  const handlers = main.slice(main.indexOf('function launchHandlers('), main.indexOf('// Single player: a crash costs a star'));
  for (const k of ['onChuff', 'onCrash', 'onArrive', 'onDone']) assert.match(handlers, new RegExp(`${k}:`), k);
  // no other callbacks are handed to the player's own run outside the guard
  assert.doesNotMatch(launch, /onCrash:|onDone:/);
});

// ---------------------------------------------------------------- P3-2 late launch acknowledgement

/**
 * RaceLink against the real room over a lossy channel, with fake timers on the room's clock. holdAck(m)
 * keeps a runAck from the page (returns true) so the test can deliver it late.
 */
function linkRig({ holdAck = () => false } = {}) {
  const p = party(2);
  const [a, b] = p.ps;
  const timers = [];
  const fails = [];
  const sent = [];
  const held = [];
  let seen = 0;
  const link = new RaceLink({
    send: (m) => { sent.push(m); b.say(m); pump(); },
    serverNow: p.now,
    onFail: (what, reason) => fails.push([what, reason]),
    setTimer: (fn, ms) => { const t = { at: p.now() + ms, fn }; timers.push(t); return t; },
    clearTimer: (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
  });
  function pump() {
    while (seen < b.inbox.length) {
      const m = b.inbox[seen++];
      if (m.t === 'runAck') { if (holdAck(m)) held.push(m); else link.onAck(m); }
      else if (m.t === 'rejected') link.onRejected(m);
      else if (m.t === 'roundOver') link.onRoundOver(m);
    }
  }
  function advance(ms) {
    const end = p.now() + ms;
    for (;;) {
      timers.sort((x, y) => x.at - y.at);
      const t = timers[0];
      if (!t || t.at > end) break;
      timers.shift();
      p.tick(Math.max(0, t.at - p.now()));
      t.fn();
      pump();
    }
    p.tick(end - p.now());
  }
  a.say({ t: 'settings', pick: { type: 'level', level: 40 } }); // a long drive: the retry budget runs out first
  a.say({ t: 'start' });
  const r = a.last('round');
  pump();
  link.begin(r.roundId);
  const lvl = levelFor(r);
  p.tick(COUNTDOWN_MS);
  return { ...p, a, b, link, timers, fails, sent, held, advance, r, lvl, travel: travelFor(lvl) };
}
/** Total resend time of a launch nobody acknowledges: the gaps after each of the MAX_SENDS sends. */
const budgetMs = () => { let n = 0; for (let i = 1; i <= MAX_SENDS; i++) n += Math.min(ACK_MS * 2 ** (i - 1), 4000); return n; };

test('P3-2 late ack: the retry budget runs out, then the acknowledgement arrives before the train: the finish counts', () => {
  const g = linkRig({ holdAck: () => true }); // every acknowledgement is late (the way back is slow)
  assert.ok(g.travel > budgetMs() + 1000, `the drive (${g.travel} ms) outlasts the retry budget (${budgetMs()} ms)`);
  g.link.launch(g.lvl.solution);
  g.advance(budgetMs() + 10); // MAX_SENDS sends, no answer: the link gives up on the acknowledgement
  assert.equal(g.sent.filter((m) => m.t === 'run').length, MAX_SENDS);
  assert.equal(g.link.cur.gaveUp, true);
  assert.deepEqual(g.fails, [], 'no failure yet: the train is still on its way');
  // the (retried, idempotent) acknowledgement finally gets through, before the local train arrives
  assert.equal(g.link.onAck(g.held.at(-1)), true, 'accepted for the current attempt');
  assert.equal(g.link.cur.acked, true);
  assert.equal(g.link.cur.gaveUp, false, 'an accepted acknowledgement settles the launch');
  g.advance(g.travel - budgetMs());
  g.link.arrive();
  g.advance(10_000);
  assert.deepEqual(g.fails, [], 'the arrival is not thrown away as no-ack');
  assert.ok(g.sent.some((m) => m.t === 'arrived' && m.attempt === 1), 'the finish was sent');
  assert.equal(g.a.last('roundOver')?.winnerId, g.b.c.id, 'and it won the round');
  assert.equal(g.timers.length, 0);
});

test('P3-2 late ack: other orders stay consistent (arrive before any ack fails once; an ack after that is ignored)', () => {
  // gave up, then the train arrives with no acknowledgement: this attempt fails ('run', 'no-ack'), once
  const g = linkRig({ holdAck: () => true });
  g.link.launch(g.lvl.solution);
  g.advance(budgetMs() + 10);
  g.advance(g.travel);
  g.link.arrive();
  assert.deepEqual(g.fails, [['run', 'no-ack']]);
  // the late acknowledgement now belongs to a failed attempt: it neither sends a finish nor fails again
  g.link.onAck(g.held.at(-1));
  g.advance(10_000);
  assert.deepEqual(g.fails, [['run', 'no-ack']]);
  assert.equal(g.sent.filter((m) => m.t === 'arrived').length, 0);
  assert.equal(g.a.last('roundOver'), undefined);
  // an acknowledgement within the budget: the normal path, unchanged
  const n = linkRig();
  n.link.launch(n.lvl.solution);
  assert.equal(n.link.cur.acked, true);
  n.advance(n.travel);
  n.link.arrive();
  n.advance(10_000);
  assert.deepEqual(n.fails, []);
  assert.equal(n.a.last('roundOver').winnerId, n.b.c.id);
  assert.equal(n.sent.filter((m) => m.t === 'run').length, 1);
});

// ---------------------------------------------------------------- P3-3 WebSocket limits at the adapter boundary

test('P3-3 a socket with no token left is dropped before its JSON is parsed; the progress reserve applies after classification', () => {
  const { ps, rooms, tick } = party(2);
  const [a, b] = ps;
  a.say({ t: 'start' });
  tick(COUNTDOWN_MS + 60_000); // full buckets
  for (let i = 0; i < RATE.burst; i++) b.say({ t: 'ping' });
  const pongs = b.all('pong').length;
  const realParse = JSON.parse;
  let parsed = 0;
  JSON.parse = (...args) => { parsed++; return realParse(...args); };
  try {
    for (let i = 0; i < 25; i++) rooms.frame(b.c, '{"t":"ping"}');
  } finally { JSON.parse = realParse; }
  assert.equal(parsed, 0, 'depleted: no JSON parsing at all');
  assert.equal(b.all('pong').length, pongs, 'and nothing answered');
  // refill a few tokens: at least one, but fewer than the progress reserve + 1
  tick(1000 * (PROGRESS_RESERVE - 1) / RATE.perSec);
  const relayed = a.all('progress').length;
  JSON.parse = (...args) => { parsed++; return realParse(...args); };
  try {
    b.say({ t: 'progress', filled: 1, status: 'build' }); // classified as progress: kept out of the reserve
  } finally { JSON.parse = realParse; }
  assert.equal(parsed, 1, 'with a token available the frame is parsed and classified');
  assert.equal(a.all('progress').length, relayed, 'progress may not use the reserve');
  b.say({ t: 'ping', c: 9 });
  assert.equal(b.last('pong').c, 9, 'a ping may (the reserve is only kept from progress)');
  // a depleted flooder still ends in the 1008 close: unparsed drops are counted drops
  for (let i = 0; i < 400 && !b.closed.length; i++) rooms.frame(b.c, '{"t":"ping"}');
  assert.deepEqual(b.closed, [{ code: 1008, reason: 'too many messages' }]);
});

test('P3-3 close-code precedence (rooms.frame): over MAX_FRAME_BYTES → 1009 for text and binary; binary within it → 1003', () => {
  const { mk, rooms } = harness();
  const over = MAX_FRAME_BYTES + 1;
  const big = [Buffer.alloc(over), new ArrayBuffer(over), new Uint8Array(over), new DataView(new ArrayBuffer(over)), new Blob([new Uint8Array(over)]),
    [Buffer.alloc(MAX_FRAME_BYTES), Buffer.alloc(1)], 'x'.repeat(over)];
  for (const data of big) {
    const x = mk();
    rooms.frame(x.c, data);
    assert.deepEqual(x.closed, [{ code: 1009, reason: 'message too big' }], Object.prototype.toString.call(data));
  }
  for (const data of [Buffer.alloc(MAX_FRAME_BYTES), new ArrayBuffer(MAX_FRAME_BYTES), new Uint8Array(1), new Blob(['x']), [Buffer.alloc(3)], {}]) {
    const x = mk();
    rooms.frame(x.c, data);
    assert.deepEqual(x.closed, [{ code: 1003, reason: 'text frames only' }], Object.prototype.toString.call(data));
  }
  assert.equal(binaryBytes([Buffer.alloc(2), new ArrayBuffer(3)]), 5);
  assert.equal(binaryBytes(null), 0);
});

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
/** The table both adapters must agree on: [what is sent, close code]. */
const PRECEDENCE = [
  ['binary MAX+1', () => new Uint8Array(MAX_FRAME_BYTES + 1), 1009],
  ['binary MAX', () => new Uint8Array(MAX_FRAME_BYTES), 1003],
  ['binary 3', () => new Uint8Array(3), 1003],
  ['text MAX+1', () => 'x'.repeat(MAX_FRAME_BYTES + 1), 1009],
];

test('P3-3 Worker adapter: the same close codes as Node for oversized and in-limit binary frames', async () => {
  const { Lobby } = await loadWorker();
  const RealResponse = globalThis.Response;
  const realPair = globalThis.WebSocketPair;
  globalThis.Response = class extends RealResponse {
    constructor(body, init) { if (init?.status === 101) return { status: 101, webSocket: init.webSocket }; super(body, init); }
  };
  let server = null;
  globalThis.WebSocketPair = function WebSocketPair() { server = new FakeSocket(); return { 0: new FakeSocket(), 1: server }; };
  try {
    const lobby = new Lobby({}, {});
    for (const [name, make, code] of PRECEDENCE) {
      lobby.fetch();
      const s = server;
      // the Workers runtime delivers binary frames as an ArrayBuffer
      const data = typeof make() === 'string' ? make() : make().buffer;
      s.emit('message', { data });
      assert.deepEqual(s.closed.map((c) => c.code), [code], name);
    }
  } finally {
    globalThis.Response = RealResponse;
    globalThis.WebSocketPair = realPair;
  }
});

test('P3-3 Node adapter: the same close codes over a real WebSocket (ws maxPayload and rooms.frame agree)', { timeout: 30000 }, async (t) => {
  const { spawn } = await import('node:child_process');
  const { default: WebSocket } = await import('ws');
  const { tmpdir } = await import('node:os');
  const PORT = 4700 + Math.floor(Math.random() * 500);
  const server = spawn(process.execPath, ['server.js'], { cwd: new URL('..', import.meta.url), env: { ...process.env, PORT: String(PORT), SCORES_FILE: `${tmpdir()}/rq-p3-test-scores.json` }, stdio: 'pipe' });
  const kill = () => { if (server.exitCode === null && !server.signalCode) server.kill(); };
  t.after(kill);
  process.once('exit', kill);
  await new Promise((ok, bad) => { server.stdout.on('data', (d) => String(d).includes('running') && ok()); server.on('exit', bad); });
  for (const [name, make, code] of PRECEDENCE) {
    const w = new WebSocket(`ws://localhost:${PORT}/ws`);
    await new Promise((ok) => w.on('open', ok));
    const closed = new Promise((ok) => w.on('close', (c) => ok(c)));
    const data = make();
    w.send(typeof data === 'string' ? data : Buffer.from(data), { binary: typeof data !== 'string' });
    assert.equal(await closed, code, name);
  }
  assert.equal(server.exitCode, null, 'server still running');
});

// ---------------------------------------------------------------- P3-4 one emoji per avatar badge

test('P3-4 avatar filter: exactly one visible emoji (one grapheme), the longest accepted value included', () => {
  const seg = new Intl.Segmenter('en', { granularity: 'grapheme' });
  const graphemes = (s) => [...seg.segment(s)].length;
  const kiss = '\u{1F469}\u{1F3FB}‍❤️‍\u{1F48B}‍\u{1F468}\u{1F3FC}';
  const longest = [kiss, '\u{1F9D1}\u{1F3FD}‍\u{1F91D}‍\u{1F9D1}\u{1F3FB}', '\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}', '\u{1F468}‍\u{1F469}‍\u{1F467}‍\u{1F466}'];
  assert.equal(kiss.length, 15);
  for (const v of longest) {
    assert.ok(v.length <= MAX_EMOJI_UNITS);
    assert.ok(isEmojiAvatar(v), JSON.stringify(v));
    assert.equal(graphemes(v), 1, `${JSON.stringify(v)} is one glyph`);
    assert.equal(cleanAvatar(v), v);
    assert.equal(avatarIcon(v), v);
  }
  // several visible emoji within 16 units: each was accepted before, now refused on server and browser
  // (the last three: a ZWJ only joins pictographs, so a keycap or a flag beside it is a second glyph; found by the fuzz below)
  for (const v of ['\u{1F98A}'.repeat(8), '\u{1F98A}\u{1F98A}', '\u{1F1ED}\u{1F1F0}'.repeat(4), '1️⃣2️⃣3️⃣', '❤️❤️❤️', '\u{1F98A}\u{1F3FD}', '\u{1F98A}‍', '‍\u{1F98A}', '\u{1F98A}‍‍\u{1F98A}', '\u{1F44D}\u{1F3FD}\u{1F44D}',
    '\u{1F44D}‍1⃣', '\u{1F1ED}\u{1F1F0}‍\u{1F98A}', '1️⃣‍\u{1F98A}']) {
    assert.equal(isEmojiAvatar(v), false, JSON.stringify(v));
    assert.equal(cleanAvatar(v), null, JSON.stringify(v));
    assert.equal(avatarIcon(v), null, JSON.stringify(v));
  }
  // fuzz: random strings of emoji pieces; whatever the filter accepts is a single grapheme within the limit
  const pieces = ['\u{1F98A}', '\u{1F468}', '\u{1F469}', '\u{1F44D}', '\u{1F3FD}', '\u{1F3FB}', '‍', '️', '❤', '\u{1F1ED}', '\u{1F1F0}', '1', '#', '⃣', '\u{1F3F4}', '\u{E0067}', '\u{E007F}', '\u{1F308}', '\u{1F3F3}', '☺', '\u{1F9B0}'];
  const rnd = lcg(7);
  let accepted = 0;
  for (let i = 0; i < 150_000; i++) {
    let s = '';
    const n = 1 + Math.floor(rnd() * 8);
    for (let k = 0; k < n; k++) s += pieces[Math.floor(rnd() * pieces.length)];
    if (!isEmojiAvatar(s)) continue;
    accepted++;
    assert.ok(s.length <= MAX_EMOJI_UNITS);
    assert.equal(graphemes(s), 1, `accepted ${JSON.stringify(s)} is ${graphemes(s)} graphemes`);
  }
  assert.ok(accepted > 500, `the fuzz exercised the accepting path (${accepted})`);
});

test('P3-4 avatar badge CSS: a fixed square that clips and never wraps (no browser here: rule check)', () => {
  const rule = (sel) => {
    const m = css.match(new RegExp(`(^|\\n)${sel.replace(/[.#]/g, (c) => '\\' + c)} \\{([^}]*)\\}`));
    assert.ok(m, `rule ${sel}`);
    return Object.fromEntries(m[2].split(';').map((d) => d.trim()).filter(Boolean).map((d) => d.split(/:(.*)/s).slice(0, 2).map((x) => x.trim())));
  };
  const av = rule('.av');
  assert.equal(av.overflow, 'hidden');
  assert.equal(av['white-space'], 'nowrap');
  assert.equal(av.flex, 'none');
  assert.equal(av['box-sizing'], 'border-box');
  assert.equal(av.width, av.height);
  // every size override keeps it a square
  for (const sel of ['#opponents .opp .av', '.lobby-players .av', '.panel-head .av', '.rank-av']) {
    const r = rule(sel);
    assert.equal(r.width, r.height, sel);
  }
});

// ---------------------------------------------------------------- P3-5 a failed Next does not repeat

test('P3-5 results buttons: host gets Next + Lobby; after a failed Next, no auto-advance', () => {
  assert.deepEqual(resultsActions({ host: true, final: false }), { buttons: ['next', 'lobby', 'leave'], auto: NEXT_AUTO_MS });
  assert.deepEqual(resultsActions({ host: true, final: false, failed: true }), { buttons: ['next', 'lobby', 'leave'], auto: null });
  assert.deepEqual(resultsActions({ host: true, final: true }), { buttons: ['again', 'lobby', 'leave'], auto: null });
  assert.deepEqual(resultsActions({ host: false, final: false }), { buttons: ['leave'], auto: null });
  assert.deepEqual(resultsActions({ host: false, final: true, failed: true }), { buttons: ['leave'], auto: null });
  // failedAdvance: only a 'level' error while results are up
  const st = { state: 'roundOver', last: { roundId: 'r-1' } };
  assert.equal(failedAdvance(st, { t: 'error', code: 'level' }), 'r-1');
  assert.equal(failedAdvance({ ...st, state: 'over' }, { code: 'level' }), 'r-1');
  assert.equal(failedAdvance(st, { code: 'update' }), null);
  assert.equal(failedAdvance(st, { msg: 'Room is full' }), null);
  assert.equal(failedAdvance({ state: 'lobby', last: null }, { code: 'level' }), null);
  assert.equal(failedAdvance({ state: 'playing', last: null }, { code: 'level' }), null);
});

/**
 * The host page's results flow against the real room, with fake timers. `fixed`: main.js now (resultsActions
 * + failedAdvance: the results come back at once with no auto-advance). Not fixed: the old page (Next always
 * auto after 7 s; on a refusal the results came back 2.5 s after the click, with a fresh 7 s timer).
 */
function hostFlow({ fixed }) {
  let broken = false;
  const p = party(2, { generateLevel: (params) => { if (broken) throw new Error('generator down'); return realGenerateLevel(params); } });
  const [a, b] = p.ps;
  const timers = [];
  const at = (ms, fn) => { const t = { at: p.now() + ms, fn }; timers.push(t); return t; };
  const cancel = (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); };
  const page = { online: { state: 'lobby', last: null }, modal: null, nexts: 0, shown: 0 };
  let seen = 0;
  const hostSend = (t) => {
    page.modal = null;
    a.say({ t });
    if (t === 'next') page.nexts++;
    const roundId = page.online.last?.roundId;
    cancel(page.online.backTimer);
    page.online.backTimer = at(2500, () => { if (page.online.last?.roundId === roundId && page.online.state === 'roundOver') render(); });
    pump();
  };
  function render() {
    const m = page.online.last;
    const failed = fixed && page.online.advanceFailed?.roundId === m.roundId;
    const act = fixed ? resultsActions({ host: true, final: !!m.final, failed }) : { buttons: m.final ? ['again', 'lobby', 'leave'] : ['next', 'leave'], auto: m.final ? null : 7000 };
    if (page.modal?.timer) cancel(page.modal.timer);
    page.modal = { buttons: act.buttons, failed };
    page.shown++;
    if (act.auto) page.modal.timer = at(act.auto, () => hostSend(act.buttons[0]));
  }
  function pump() {
    while (seen < a.inbox.length) {
      const m = a.inbox[seen++];
      if (m.t === 'round') Object.assign(page.online, { state: 'playing', last: null, roundId: m.roundId });
      else if (m.t === 'room') Object.assign(page.online, { state: m.state, ...(m.state === 'lobby' ? { last: null } : {}) });
      else if (m.t === 'roundOver') {
        const fresh = resultToApply(page.online, m, 'roundOver');
        if (fresh) { Object.assign(page.online, { last: fresh, state: fresh.final ? 'over' : 'roundOver' }); render(); }
      } else if (m.t === 'error') {
        const failed = fixed ? failedAdvance(page.online, m) : null;
        if (failed) { cancel(page.online.backTimer); page.online.advanceFailed = { roundId: failed }; render(); }
        // the old page only showed a toast here
      }
    }
  }
  function advance(ms) {
    const end = p.now() + ms;
    for (;;) {
      timers.sort((x, y) => x.at - y.at);
      const t = timers[0];
      if (!t || t.at > end) break;
      timers.shift();
      p.tick(Math.max(0, t.at - p.now()));
      t.fn();
      pump();
    }
    p.tick(end - p.now());
  }
  a.say({ t: 'settings', pick: { type: 'level', level: 3 }, rounds: 5 });
  a.say({ t: 'start' });
  pump();
  const r = a.last('round');
  p.tick(COUNTDOWN_MS);
  const lvl = levelFor(r);
  b.say({ t: 'run', roundId: r.roundId, attempt: 1, choices: lvl.solution });
  p.tick(travelFor(lvl));
  b.say({ t: 'arrived', roundId: r.roundId, attempt: 1 });
  pump();
  assert.equal(page.online.state, 'roundOver');
  broken = true; // from now on no level can be built
  return { ...p, a, b, page, advance, hostSend, pump, repair: () => { broken = false; } };
}

test('P3-5 a failed Next: the results come back at once, Next waits for a click, Lobby goes back to the track settings', () => {
  const h = hostFlow({ fixed: true });
  h.advance(NEXT_AUTO_MS + 1); // the normal auto-advance sends Next once
  assert.equal(h.page.nexts, 1);
  assert.equal(h.a.last('error').code, 'level');
  assert.ok(h.page.modal, 'the results are back immediately (not 2.5 s later)');
  assert.equal(h.page.modal.failed, true);
  assert.deepEqual(h.page.modal.buttons, ['next', 'lobby', 'leave']);
  assert.equal(h.page.modal.timer, undefined, 'no auto-advance on these results');
  h.advance(120_000);
  assert.equal(h.page.nexts, 1, 'a persistent failure does not resend Next');
  assert.equal(h.a.all('error').length, 1);
  // a manual Next that fails again: back at once, still no auto-advance
  h.hostSend('next');
  assert.equal(h.page.modal?.timer, undefined);
  h.advance(60_000);
  assert.equal(h.page.nexts, 2);
  // Lobby: the room goes back to the track settings, scores and results cleared
  h.hostSend('lobby');
  assert.equal(h.a.last('room').state, 'lobby');
  assert.equal(h.page.online.state, 'lobby');
  // once levels build again, the host can start from the lobby
  h.repair();
  h.a.say({ t: 'start' });
  assert.equal(h.a.last('round').round, 1);
});

test('P3-5 the old flow (what this test would have caught): a failed Next repeated every ~9.5 s with no way back', () => {
  const h = hostFlow({ fixed: false });
  h.advance(120_000);
  assert.ok(h.page.nexts >= 10, `Next sent ${h.page.nexts} times in two minutes`);
  assert.ok(!h.page.modal.buttons.includes('lobby'), 'no Lobby on the intermediate results');
});

test('P3-5 main.js: the level error restores the results at once through resultsActions; Lobby on the host results', () => {
  const err = main.slice(main.indexOf("net.on('error'"), main.indexOf("net.on('left'"));
  assert.match(err, /const failed = online && failedAdvance\(online, m\);/);
  assert.match(err, /online\.advanceFailed = \{ roundId: failed/);
  assert.match(err, /clearTimeout\(online\.backTimer\)/);
  assert.match(err, /renderResults\(\);\s*return;/);
  const render = main.slice(main.indexOf('function renderResults()'), main.indexOf('function hostSend'));
  assert.match(render, /resultsActions\(\{ host, final: !!m\.final, failed: !!failed \}\)/);
  assert.match(render, /const opts = act\.auto \? \{ auto: \{ ms: act\.auto \} \} : \{\};/);
  assert.match(render, /lobby: \{ label: '🏠 Lobby'/);
  assert.doesNotMatch(render, /auto: \{ ms: 7000 \}/, 'no unconditional auto-advance');
});
