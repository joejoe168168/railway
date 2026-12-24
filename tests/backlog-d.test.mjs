// Backlog batch D (Codex review of 6d82c3b, client voice / pause items). One section per item:
//   D1 P2.7  leaving a match stops voice capture; push-to-talk survives pointer loss; obsolete sessions are dropped
//   D2 P2.11 pause freezes Auto-Go, the boards (simulation) and the clocks of local games; online says it can't
//   D3 P2.10 "Saved on this device" needs archive + engine; the service-worker wait is bounded
//   D4 P2.9  multiword phrases are one command; directions and controls keep their spoken order
//   D5 P2.8  only final recognition results place pieces (interim / partial results are shown, not played)
// No browser: the voice engines run in Node against scripted SpeechRecognition / Vosk / getUserMedia / Cache
// stand-ins (voice-rig.mjs), and main.js functions are run from the page source against stubs.
// Run: node --test --test-concurrency=1 tests/backlog-d.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { Voice, parsePhrase } from '../public/js/voice.js';
import { OfflineVoice } from '../public/js/voice-offline.js';
import * as THREE from 'three';
import { Board } from '../public/js/world.js';
import { generateLevel, randomParams } from '../public/js/level.js';
import {
  mainSrc, extractFn, loadMain, fakeDom, fakeEl, fakeTimers, FakeSR, installBrowserSR, flush,
  installOfflineStubs, FakeKaldi,
} from './voice-rig.mjs';

/** A Voice wired to record what reaches the game. */
function recorder(v) {
  const got = { dirs: [], controls: [], states: [], transcripts: [], seq: [] };
  v.onDirection = (c) => { got.dirs.push(c); got.seq.push(c); };
  v.onControl = (c) => { got.controls.push(c); got.seq.push(c); };
  v.onState = (s) => got.states.push(s);
  v.onTranscript = (t, f) => got.transcripts.push([t, f]);
  return got;
}

// ================================================================== D1 P2.7

// Hard stop (stop(): leaving a match, mic off, a new start, a hidden page). The push-to-talk release is a drain
// instead, which may still apply final results for DRAIN_MS: tests/ptt-drain.test.mjs.
test('D1 browser voice: results, errors and the end of a hard-stopped recognizer never reach the game', async () => {
  const restore = installBrowserSR();
  try {
    const v = new Voice();
    const got = recorder(v);
    v.start('en-US');
    await flush();
    const rec = FakeSR.all[0];
    assert.ok(rec?.started, 'a recognizer started');
    rec.result([['left', true]]);
    assert.deepEqual(got.dirs, ['L']);
    v.stop();
    // the browser flushes what it heard after stop(): an obsolete session
    rec.result([['right', true], ['go', true]]);
    rec.onerror?.({ error: 'network' });
    rec.onend?.();
    await new Promise((r) => setTimeout(r, 200)); // past the 150 ms respawn delay
    assert.deepEqual(got.dirs, ['L'], 'no direction from the stopped session');
    assert.deepEqual(got.controls, [], 'no control from the stopped session');
    assert.ok(!got.states.includes('error'), 'no error from the stopped session');
    assert.equal(FakeSR.all.length, 1, 'the stopped recognizer does not respawn');
    assert.equal(v.active, false);
  } finally { restore(); }
});

test('D1 browser voice: a replaced recognizer (language change, restart) is an obsolete session', async () => {
  const restore = installBrowserSR();
  try {
    const v = new Voice();
    const got = recorder(v);
    v.start('en-US');
    await flush();
    const first = FakeSR.all[0];
    v.setLang('en-GB'); // aborts; onend respawns
    first.onend();
    await new Promise((r) => setTimeout(r, 200));
    const second = FakeSR.all[FakeSR.all.length - 1];
    assert.notEqual(second, first, 'a new recognizer');
    first.result([['left', true]]);
    assert.deepEqual(got.dirs, [], 'the replaced recognizer is ignored');
    second.result([['right', true]]);
    assert.deepEqual(got.dirs, ['R']);
    // stop then start again quickly: a late result of the old session never lands in the new one
    v.stop();
    v.start('en-GB');
    await flush();
    second.result([['straight', true]]);
    assert.deepEqual(got.dirs, ['R']);
    v.stop();
  } finally { restore(); }
});

// Hard stop, as above (the push-to-talk drain is covered in tests/ptt-drain.test.mjs).
test('D1 offline voice: results a hard-stopped Vosk recognizer still posts are dropped', async () => {
  const rig = installOfflineStubs();
  try {
    // the archive is already saved (no download in this test)
    const cache = await rig.caches.open('railquest-voice-v1');
    await cache.put(new URL('/models/en-cmd.tar.gz?v=1', location.href).href, new Response('x'));
    await cache.put(new URL('/vendor/vosk/vosk.js', location.href).href, new Response('x'));
    const v = new OfflineVoice();
    const got = recorder(v);
    assert.equal(await v.start(), true);
    const rec = FakeKaldi.all[FakeKaldi.all.length - 1];
    rec.emit('result', 'left');
    assert.deepEqual(got.dirs, ['L']);
    v.stop();
    assert.ok(rig.streams.every((s) => s.stopped), 'the microphone track is stopped');
    rec.emit('result', 'right go');
    rec.emit('partialresult', 'straight');
    assert.deepEqual(got.dirs, ['L'], 'nothing from the stopped recognizer');
    assert.deepEqual(got.controls, []);
  } finally { rig.restore(); }
});

/** endGame / resumeMic from main.js against stubs. */
function pageMic({ micOn = true, active = true } = {}) {
  const dom = fakeDom();
  const calls = { stop: 0, start: 0 };
  const voice = { active, stop() { calls.stop++; this.active = false; } };
  const save = { settings: { micOn } };
  const scope = {
    $: dom.$, document: dom.document, race: { end() {} }, voice, save,
    game: { players: [{ autoTimer: 0, peekTimer: 0, board: { settleRuns() {} } }], countdownTimer: 0 },
    startMic: () => { calls.start++; voice.active = true; save.settings.micOn = true; },
    navigator: { permissions: { query: async () => ({ state: 'granted' }) } },
    clearTimeout() {}, clearInterval() {},
  };
  const page = loadMain(['endGame', 'resumeMic'], scope);
  return { page, voice, save, calls, dom };
}

test('D1 main.js endGame: leaving a match stops voice capture but keeps the mic preference', async () => {
  const { page, voice, save, calls, dom } = pageMic();
  page.fn.endGame();
  assert.equal(calls.stop, 1, 'capture stopped');
  assert.equal(voice.active, false);
  assert.equal(save.settings.micOn, true, 'the player still wants the mic on next game');
  assert.equal(dom.$('#voice-bubble').hidden, true);
  assert.equal(page.get('game'), null);
});

test('D1 main.js endGame: a new game or round straight after keeps the mic listening; the next game resumes it', async () => {
  const a = pageMic();
  a.page.fn.endGame({ keepMic: true });
  assert.equal(a.calls.stop, 0, 'beginMatch path: no stop / restart between rounds');
  assert.equal(a.voice.active, true);
  // beginMatch uses the keepMic path; every other exit (goMenu, lobby, leaving a room) the default
  assert.match(extractFn(mainSrc, 'beginMatch'), /endGame\(\{ keepMic: true \}\)/);
  assert.match(extractFn(mainSrc, 'goMenu'), /endGame\(\);/);
  // after leaving (mic stopped, preference kept), the next game turns it back on
  const b = pageMic();
  b.page.fn.endGame();
  assert.equal(b.voice.active, false);
  // a new game exists again: resumeMic reads `game` from its scope
  const again = loadMain(['resumeMic'], {
    save: b.save, voice: b.voice, game: {}, navigator: { permissions: { query: async () => ({ state: 'granted' }) } },
    startMic: () => { b.calls.start++; b.voice.active = true; },
  });
  await again.fn.resumeMic();
  assert.equal(b.calls.start, 1, 'the mic comes back for the next game');
});

/** bindMicButton from main.js on a fake button with fake time. */
function micButton({ capture = true } = {}) {
  const t = fakeTimers();
  const voice = { active: false };
  const calls = { start: 0, stop: 0, capture: [] };
  const btn = new EventTarget();
  if (capture) btn.setPointerCapture = (id) => calls.capture.push(id);
  btn.blur = () => {};
  const page = loadMain(['bindMicButton'], {
    voice, performance: { now: t.now }, setTimeout: t.setTimeout,
    startMic: () => { calls.start++; voice.active = true; },
    stopMic: () => { calls.stop++; voice.active = false; },
    toggleMic: () => { if (voice.active) { calls.stop++; voice.active = false; } else { calls.start++; voice.active = true; } },
  });
  page.fn.bindMicButton(btn);
  const fire = (type, pointerId = 1) => {
    const e = new Event(type, { cancelable: true });
    e.pointerId = pointerId;
    btn.dispatchEvent(e);
  };
  return { t, voice, calls, fire };
}

for (const loss of ['lostpointercapture', 'pointerleave', 'pointercancel']) {
  test(`D1 push-to-talk: a hold that ends with ${loss} (no pointerup on the button) stops the mic`, () => {
    const m = micButton({ capture: loss !== 'pointerleave' });
    m.fire('pointerdown');
    assert.equal(m.voice.active, true, 'held: listening');
    m.t.advance(1500);
    m.fire(loss);
    m.t.advance(700); // the last word finishes
    assert.equal(m.voice.active, false, `${loss} ends the hold`);
    assert.equal(m.calls.stop, 1);
  });
}

test('D1 push-to-talk: the button captures the pointer, so a release outside it still arrives', () => {
  const m = micButton();
  m.fire('pointerdown', 7);
  assert.deepEqual(m.calls.capture, [7]);
  m.t.advance(1000);
  m.fire('pointerup', 9); // another finger: not this press
  m.t.advance(1000);
  assert.equal(m.voice.active, true, 'another pointer does not end the hold');
  m.fire('pointerup', 7);
  m.fire('lostpointercapture', 7); // follows pointerup: the press already ended, nothing twice
  m.t.advance(700);
  assert.equal(m.voice.active, false);
  assert.equal(m.calls.stop, 1, 'stopped once');
});

test('D1 push-to-talk: a short tap still toggles the mic on and off', () => {
  const m = micButton();
  m.fire('pointerdown'); m.t.advance(100); m.fire('pointerup'); m.fire('lostpointercapture');
  m.t.advance(2000);
  assert.equal(m.voice.active, true, 'tap: on');
  m.fire('pointerdown'); m.t.advance(100); m.fire('pointerup'); m.fire('pointerleave');
  assert.equal(m.voice.active, false, 'tap again: off');
  assert.deepEqual([m.calls.start, m.calls.stop], [1, 1]);
});

// ================================================================== D2 P2.11

/** Page functions that exist in this version of main.js (old code: no pauseGame / resumeGame). */
const present = (...names) => names.filter((n) => new RegExp(`\\nfunction ${n}\\(`).test(mainSrc));

/** A universal stub: any property, call or assignment works (the WebGL renderer in frame()). */
const anything = new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : anything), apply: () => anything, set: () => true });

/** A real world.js Board without WebGL whose update() steps its runs like Board.update (see leftover-p2). */
function headlessBoard(level) {
  const b = Object.create(Board.prototype);
  const part = () => ({ position: new THREE.Vector3(), rotation: new THREE.Euler(), userData: {} });
  Object.assign(b, {
    level, runs: [], mood: {}, folks: { goal: [] }, theme: { tod: 'day' }, animators: [], time: 0, shake: 0, camera: {},
    train: { parts: [part()], offsets: [0], roll() {}, group: { visible: true } },
    resetTrain() {}, burstConfetti() {}, burstStars() {}, rainbow() {}, fireworks() {}, puff() {}, impact() {}, revealHill() {}, poseCrash() {},
    update(dt) { this.time += dt; for (const run of this.runs) this.updateRun(run, dt); },
  });
  return b;
}

/**
 * A single-player (or online) game on the page: applyChoices, pauseMenu (+ pauseGame / resumeGame when
 * main.js has them), peek and frame(), run from the page source against stubs with fake time.
 */
function pausePage({ mode = 'single', autoGo = true, gapCount = 3, superSec = 0 } = {}) {
  const t = fakeTimers();
  const dom = fakeDom();
  const modal = { open: false, html: '', buttons: [] };
  const go = fakeEl();
  const launches = [];
  const p = {
    idx: 0, choices: [], state: 'build', autoTimer: null, peekTimer: null, peekLeft: 0,
    panel: { querySelector: (s) => (s === '.pbtn.go' ? go : null) },
    board: { setChoices() {} },
    dimEl: superSec ? { classList: fakeEl().classList, querySelector: () => fakeEl() } : null,
  };
  const game = { mode, players: [p], startTime: t.now(), locked: false, roundOver: false, level: { gapCount }, superSec, par: { par3: 30, par2: 60 } };
  const intervals = new Map();
  let iseq = 0;
  const scope = {
    game, save: { settings: { autoGo } }, AUTO_MS: 1500, $: dom.$, document: dom.document, esc: (s) => s,
    performance: { now: t.now }, setTimeout: t.setTimeout, clearTimeout: t.clearTimeout,
    setInterval: (fn, ms) => { const id = ++iseq; const tick = () => { if (!intervals.has(id)) return; intervals.set(id, t.setTimeout(tick, ms)); fn(); }; intervals.set(id, t.setTimeout(tick, ms)); return id; },
    clearInterval: (id) => { t.clearTimeout(intervals.get(id)); intervals.delete(id); },
    renderPanel() {}, sendProgress() {}, sfx: { tick() {} },
    launch: (pl) => { if (pl.state !== 'build') return; launches.push(t.now()); pl.state = 'running'; },
    showModal: (html, buttons) => { modal.open = true; modal.html = html; modal.buttons = buttons; },
    hideModal: () => { modal.open = false; modal.buttons = []; },
    modalOpen: () => modal.open,
    startRush() {}, startSingle() {}, leaveOnline() {}, goMenu() {},
    // frame()
    requestAnimationFrame() {}, last: t.now(), watchFps() {}, frameNo: 0, quality: { tier: 'high' }, prevFrozen: null,
    syncMusic: () => {}, pollGamepads() {}, coachTick() {}, window: { innerHeight: 800 }, renderer: anything, views: [], timeScale: 1,
    camSaved: anything, camSph: anything, tmpCam: anything, rushTick() {},
  };
  const names = ['applyChoices', 'pauseMenu', 'peek', 'frame', ...present('pauseGame', 'resumeGame')];
  const page = loadMain(names, scope);
  const clickResume = () => modal.buttons[0].onClick();
  /** Frames of 16 ms for `ms` of fake time (timers run between them). */
  const play = (ms) => { const end = t.now() + ms; while (t.now() < end) { t.advance(Math.min(16, end - t.now())); page.fn.frame(t.now()); } };
  return { t, dom, modal, go, p, game, page, launches, scope, clickResume, play };
}

test('D2 pause: the Auto-Go countdown waits behind the pause menu and resumes with the time it had left', () => {
  const s = pausePage();
  s.p.choices = ['S', 'L', 'R'];
  s.page.fn.applyChoices(s.p); // all pieces placed: Auto-Go in 1500 ms
  s.t.advance(1000);
  s.page.fn.pauseMenu();
  assert.ok(s.modal.open);
  s.t.advance(60_000);
  assert.deepEqual(s.launches, [], 'no train leaves behind the pause menu');
  assert.ok(s.go.classList.contains('held'), 'the GO countdown bar holds');
  const resumedAt = s.t.now();
  s.clickResume();
  assert.ok(!s.go.classList.contains('held'));
  s.t.advance(499);
  assert.deepEqual(s.launches, [], 'not before the 500 ms it had left');
  s.t.advance(1);
  assert.deepEqual(s.launches, [resumedAt + 500], 'launched with the time left');
});

test('D2 pause: an Auto-Go that was called off before the pause (undo) does not come back on resume', () => {
  const s = pausePage();
  s.p.choices = ['S', 'L', 'R'];
  s.page.fn.applyChoices(s.p);
  s.t.advance(300);
  s.p.choices = ['S', 'L'];
  s.page.fn.applyChoices(s.p); // undo: the countdown is off
  s.page.fn.pauseMenu();
  s.t.advance(5000);
  s.clickResume();
  s.t.advance(10_000);
  assert.deepEqual(s.launches, []);
});

test('D2 pause: the boards stop (a train cannot finish or crash behind the menu) and the clock stops', () => {
  const s = pausePage();
  const level = generateLevel(randomParams('easy', 11));
  const board = headlessBoard(level);
  s.scope.views.push({ board, player: s.p, rect: { x: 0, y: 0, w: 100, h: 100 } });
  let done = null;
  board.run(level.solution, { speed: 1, onDone: (o) => { done = o; } });
  s.play(500);
  const d0 = board.runs[0].d;
  assert.ok(d0 > 0, 'the train moves before the pause');
  const timer = s.dom.$('#tb-timer');
  s.page.fn.pauseMenu();
  const shown = timer.textContent;
  s.play(120_000); // two minutes behind the menu
  assert.equal(done, null, 'the run did not end behind the pause menu');
  assert.equal(board.runs[0].d, d0, 'the train did not move');
  assert.equal(timer.textContent, shown, 'the Adventure / Quick Play clock stood still');
  s.clickResume();
  s.play(1000);
  const secs = Number(timer.textContent.replace(/[^\d.]/g, ''));
  assert.ok(Math.abs(secs - 1.5) < 0.05, `the clock counts only the time played (${timer.textContent})`);
  s.play(120_000);
  assert.equal(done, 'win', 'after the resume the train arrives');
});

test('D2 pause: a time freeze and the super-mode peek keep their time left', () => {
  const s = pausePage({ superSec: 5 });
  s.page.fn.peek(s.p);
  s.t.advance(2000);
  assert.equal(s.p.peekLeft, 3);
  s.game.freezeUntil = s.t.now() + 4000;
  const freezeEnd = s.game.freezeUntil;
  s.page.fn.pauseMenu();
  s.t.advance(30_000);
  assert.equal(s.p.peekLeft, 3, 'the peek waits');
  s.clickResume();
  assert.equal(s.game.freezeUntil, freezeEnd + 30_000, 'the freeze is moved by the pause');
  s.t.advance(3000);
  assert.equal(s.p.peekLeft, 0, 'the peek ends 3 s after the resume');
});

test('D2 pause: closing the pause window any other way does not leave the game frozen', () => {
  const s = pausePage();
  const level = generateLevel(randomParams('easy', 12));
  const board = headlessBoard(level);
  s.scope.views.push({ board, player: s.p, rect: { x: 0, y: 0, w: 100, h: 100 } });
  board.run(level.solution, { speed: 1 });
  s.page.fn.pauseMenu();
  s.play(1000);
  const d0 = board.runs[0].d;
  s.modal.open = false; // e.g. another window replaced it and closed
  s.play(1000);
  assert.ok(board.runs[0].d > d0, 'frames step the board again');
  assert.ok(!s.game.paused);
});

test('D2 pause: an online race is not paused, and its menu says so (no "Paused")', () => {
  const s = pausePage({ mode: 'online' });
  s.p.choices = ['S', 'L', 'R'];
  s.page.fn.applyChoices(s.p);
  s.page.fn.pauseMenu();
  assert.doesNotMatch(s.modal.html, /Paused/, 'the online menu does not claim a pause');
  assert.match(s.modal.html, /can’t be paused/);
  assert.ok(!s.game.paused);
  s.t.advance(1500);
  assert.equal(s.launches.length, 1, 'the shared race is unchanged: Auto-Go still fires');
  // Escape / gamepad / voice resume through the first button's handler, not a bare hideModal
  assert.match(mainSrc, /e\.code === 'Escape'\) \{ if \(!e\.repeat\) modalBack\(\); \}/);
  assert.match(extractFn(mainSrc, 'modalBack'), /modalButtons\.find\(\(x\) => x\.resume\)[^]*b\?\.onClick\(\)/);
});

// ================================================================== D3 P2.10

// voice-offline.js keeps its download / model state per module instance: each test loads a fresh one.
let freshN = 0;
const freshOffline = () => import(`../public/js/voice-offline.js?d3=${++freshN}`);
const ARCHIVE = 'https://rail.test/models/en-cmd.tar.gz?v=1';
const ENGINE = 'https://rail.test/vendor/vosk/vosk.js';
const PART_FILES = { '/models/en-cmd.tar.gz.part0': new Uint8Array(20), '/models/en-cmd.tar.gz.part1': new Uint8Array(8) };
const ENGINE_FILE = { '/vendor/vosk/vosk.js': 'window.Vosk = {}' };
const keysOf = async (rig) => (await (await rig.caches.open('railquest-voice-v1')).keys()).sort();

test('D3 "Saved on this device" needs the engine script as well as the archive', async () => {
  const rig = installOfflineStubs();
  try {
    const mod = await freshOffline();
    const cache = await rig.caches.open('railquest-voice-v1');
    await cache.put(ARCHIVE, new Response('model'));
    assert.equal(await mod.modelSaved(), false, 'archive alone: offline voice could not start without the engine');
    await cache.put(ENGINE, new Response('engine'));
    assert.equal(await mod.modelSaved(), true, 'archive + engine: saved');
  } finally { rig.restore(); }
});

test('D3 the background preload saves the engine next to the archive', async () => {
  const rig = installOfflineStubs({ files: { ...PART_FILES, ...ENGINE_FILE } });
  try {
    const mod = await freshOffline();
    assert.equal(await mod.modelSaved(), false);
    assert.equal(await mod.preloadOfflineModel(), true);
    assert.deepEqual(await keysOf(rig), [ARCHIVE, ENGINE].sort());
    assert.equal(await mod.modelSaved(), true);
    assert.equal(mod.getModelProgress().done, true);
  } finally { rig.restore(); }
});

test('D3 an archive saved before the engine was cached gets its engine on the next preload', async () => {
  const rig = installOfflineStubs({ files: { ...ENGINE_FILE } });
  try {
    const mod = await freshOffline();
    await (await rig.caches.open('railquest-voice-v1')).put(ARCHIVE, new Response('model', { headers: { 'Content-Length': '5' } }));
    assert.equal(await mod.preloadOfflineModel(), true);
    assert.deepEqual(await keysOf(rig), [ARCHIVE, ENGINE].sort());
    assert.ok(!rig.fetched.some((p) => p.includes('.part')), 'the archive is not downloaded again');
  } finally { rig.restore(); }
});

test('D3 an engine that cannot be fetched: the download is not done and nothing claims to be saved', async () => {
  const rig = installOfflineStubs({ files: { ...PART_FILES, '/vendor/vosk/vosk.js': 404 } });
  try {
    const mod = await freshOffline();
    await assert.rejects(mod.preloadOfflineModel());
    assert.equal(mod.getModelProgress().done, false);
    assert.equal(await mod.modelSaved(), false);
  } finally { rig.restore(); }
});

test('D3 waitForController is bounded: a service worker that never gets ready cannot hang voice start', async () => {
  const rig = installOfflineStubs();
  try {
    const mod = await freshOffline();
    assert.equal(typeof mod.waitForController, 'function');
    const never = new Promise(() => {});
    const base = { addEventListener() {}, controller: null };
    navigator.serviceWorker = { ...base, register: async () => ({}), ready: never };
    assert.equal(await mod.waitForController(30), 'timeout');
    navigator.serviceWorker = { ...base, register: () => never, ready: never };
    assert.equal(await mod.waitForController(30), 'timeout', 'a register() that never settles too');
    navigator.serviceWorker = { ...base, register: async () => { throw new Error('denied'); }, ready: never };
    assert.equal(await mod.waitForController(30), 'none');
    navigator.serviceWorker = { ...base, controller: {}, register: async () => ({}), ready: Promise.resolve({}) };
    assert.equal(await mod.waitForController(30), 'controlled');
    delete navigator.serviceWorker;
    assert.equal(await mod.waitForController(30), 'none');
  } finally { rig.restore(); }
});

test('D3 offline, with a service worker that never gets ready: start fails with a clear error instead of hanging', async () => {
  const never = new Promise(() => {});
  const rig = installOfflineStubs({ onLine: false, serviceWorker: { addEventListener() {}, controller: null, register: async () => ({}), ready: never } });
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...a) => realSetTimeout(fn, Math.min(ms ?? 0, 50), ...a); // the 5 s bound, fast
  try {
    const cache = await rig.caches.open('railquest-voice-v1');
    await cache.put(ARCHIVE, new Response('model'));
    await cache.put(ENGINE, new Response('engine'));
    const { OfflineVoice: Fresh } = await freshOffline();
    const v = new Fresh();
    const states = [];
    v.onState = (s, d) => states.push([s, d]);
    const out = await Promise.race([v.start(), new Promise((r) => realSetTimeout(() => r('hung'), 3000))]);
    assert.equal(out, false, 'start() settles (false), it does not hang');
    assert.deepEqual(states[states.length - 1], ['error', 'offline-model'], 'the player is told offline voice failed');
    assert.equal(v.active, false);
    await flush();
    assert.ok(rig.streams.length && rig.streams.every((s) => s.stopped), 'the microphone is released');
  } finally { globalThis.setTimeout = realSetTimeout; rig.restore(); }
});

test('D3 the engine starts from the saved copy when its script cannot be fetched (no service worker)', async () => {
  const rig = installOfflineStubs({ vosk: false, scriptLoads: (src) => String(src).startsWith('blob:') });
  try {
    const cache = await rig.caches.open('railquest-voice-v1');
    await cache.put(ARCHIVE, new Response('model'));
    await cache.put(ENGINE, new Response('engine'));
    const mod = await freshOffline();
    const model = await mod.prepareOfflineModel();
    assert.ok(model?.KaldiRecognizer, 'the model was created');
    assert.equal(rig.scripts[0], '/vendor/vosk/vosk.js');
    assert.match(String(rig.scripts[1]), /^blob:/, 'then the saved copy');
  } finally { rig.restore(); }
});

// ================================================================== D4 P2.9

/** Commands a final phrase gives, in the order the game receives them (directions and controls together). */
const spoken = (text) => { const { dirs, controls, intents } = parsePhrase(text, { final: true }); return intents ?? [...dirs, ...controls]; };

// Per supported language (VOICE_LANGS): en-US / en-GB share the English words; zh-HK (Cantonese), zh-TW
// (Mandarin, traditional) and zh-CN (Mandarin, simplified) share the Chinese ones in both scripts.
const PHRASES = {
  'en-US / en-GB': [
    ['straight ahead', ['S']],
    ['go straight ahead, then turn left', ['S', 'L']],
    ['straight on, then right', ['S', 'R']],
    ['go forward', ['S']],
    ['street ahead', ['S']], // a near-miss of straight, then ahead: still one piece
    ['straight, straight', ['S', 'S']], // two straights said on purpose stay two
    ['clear, then left', ['CLEAR', 'L']],
    ['left, then undo', ['L', 'UNDO']],
    ['undo, left', ['UNDO', 'L']],
    ['start over and go straight', ['CLEAR', 'S']],
    ['go back', ['UNDO']],
    ['left right go', ['L', 'R', 'GO']],
    ['go', ['GO']],
  ],
  'zh-HK Cantonese': [
    ['直行 左轉 右轉', ['S', 'L', 'R']],
    ['向前直行', ['S']],
    ['直行直行', ['S', 'S']],
    ['清除 然後 左轉', ['CLEAR', 'L']],
    ['取消 右轉', ['UNDO', 'R']],
    ['重新開始', ['CLEAR']],
    ['左轉 開車', ['L', 'GO']],
  ],
  'zh-TW Mandarin (traditional)': [
    ['一直向前 然後 右轉', ['S', 'R']],
    ['往前直走', ['S']],
    ['前進 左轉 出發', ['S', 'L', 'GO']],
    ['重新開始 再 左轉', ['CLEAR', 'L']],
  ],
  'zh-CN Mandarin (simplified)': [
    ['往前直走 然后 左转', ['S', 'L']],
    ['前进 右转 开车', ['S', 'R', 'GO']],
    ['重新开始 左转', ['CLEAR', 'L']],
    ['撤销 然后 直行', ['UNDO', 'S']],
  ],
};
for (const [lang, cases] of Object.entries(PHRASES)) {
  test(`D4 parser ${lang}: multiword phrases are one command, and commands keep their spoken order`, () => {
    for (const [text, want] of cases) assert.deepEqual(spoken(text), want, JSON.stringify(text));
  });
}

test('D4 browser voice: "clear, then left" clears first and then places left; "straight ahead" is one piece', async () => {
  const restore = installBrowserSR();
  try {
    const v = new Voice();
    const got = recorder(v);
    v.start('en-US');
    await flush();
    const rec = FakeSR.all[0];
    rec.result([['clear', false]]);
    rec.result([['clear then left', false]]); // the left after a control waits for the final result
    rec.result([['clear, then left', true]]);
    assert.deepEqual(got.seq, ['CLEAR', 'L']);
    rec.result([['clear, then left', true], ['straight ahead', true]], 1);
    assert.deepEqual(got.seq, ['CLEAR', 'L', 'S'], 'straight ahead: one straight');
    rec.result([['clear, then left', true], ['straight ahead', true], ['left, then undo', false]], 2);
    rec.result([['clear, then left', true], ['straight ahead', true], ['left, then undo', true]], 2);
    assert.deepEqual(got.seq, ['CLEAR', 'L', 'S', 'L', 'UNDO'], 'a direction before a control is placed once, then the control');
    v.stop();
  } finally { restore(); }
});

test('D4 offline voice: the same order and one piece per phrase', async () => {
  const rig = installOfflineStubs();
  try {
    const cache = await rig.caches.open('railquest-voice-v1');
    await cache.put(ARCHIVE, new Response('model'));
    await cache.put(ENGINE, new Response('engine'));
    const { OfflineVoice: Fresh } = await freshOffline();
    const v = new Fresh();
    const got = recorder(v);
    assert.equal(await v.start(), true);
    const rec = FakeKaldi.all[FakeKaldi.all.length - 1];
    rec.emit('partialresult', 'clear');
    rec.emit('partialresult', 'clear left');
    rec.emit('result', 'clear left');
    rec.emit('result', 'straight ahead');
    rec.emit('partialresult', 'left');
    rec.emit('result', 'left undo');
    assert.deepEqual(got.seq, ['CLEAR', 'L', 'S', 'L', 'UNDO']);
    v.stop();
  } finally { rig.restore(); }
});

// ================================================================== D5 P2.8

test('D5 browser voice: an interim direction the recognizer revises is never placed; only the final one is', async () => {
  const restore = installBrowserSR();
  try {
    const v = new Voice();
    const got = recorder(v);
    v.start('en-US');
    await flush();
    const rec = FakeSR.all[0];
    rec.result([['left', false]]);
    rec.result([['right', false]]); // same count, different direction
    assert.deepEqual(got.seq, [], 'nothing placed from provisional words');
    assert.deepEqual(got.transcripts.map(([t]) => t), ['left', 'right'], 'but the player sees them at once');
    rec.result([['right', true]]);
    assert.deepEqual(got.seq, ['R'], 'the final direction, once');
    rec.result([['right', true]]); // the same final delivered again
    assert.deepEqual(got.seq, ['R']);
    // a longer interim that the final shortens: only what is final counts
    rec.result([['right', true], ['straight left', false]], 1);
    rec.result([['right', true], ['straight', true]], 1);
    assert.deepEqual(got.seq, ['R', 'S']);
    v.stop();
  } finally { restore(); }
});

test('D5 browser voice: an interim result that is withdrawn places nothing', async () => {
  const restore = installBrowserSR();
  try {
    const v = new Voice();
    const got = recorder(v);
    v.start('en-US');
    await flush();
    const rec = FakeSR.all[0];
    rec.result([['left', false]]);
    rec.result([]); // the recognizer dropped it (noise)
    rec.result([['', true]], 0); // or finalised it as nothing
    rec.onend(); // the session ends and restarts
    await new Promise((r) => setTimeout(r, 200));
    FakeSR.all[FakeSR.all.length - 1].result([['go', true]]);
    assert.deepEqual(got.seq, ['GO'], 'no piece from the withdrawn "left"');
    v.stop();
  } finally { restore(); }
});

test('D5 offline voice: partial results are provisional; revised or dropped words place nothing', async () => {
  const rig = installOfflineStubs();
  try {
    const cache = await rig.caches.open('railquest-voice-v1');
    await cache.put(ARCHIVE, new Response('model'));
    await cache.put(ENGINE, new Response('engine'));
    const { OfflineVoice: Fresh } = await freshOffline();
    const v = new Fresh();
    const got = recorder(v);
    assert.equal(await v.start(), true);
    const rec = FakeKaldi.all[FakeKaldi.all.length - 1];
    rec.emit('partialresult', 'left');
    rec.emit('partialresult', 'right'); // revised, same count
    assert.deepEqual(got.seq, []);
    rec.emit('result', 'right');
    assert.deepEqual(got.seq, ['R']);
    rec.emit('partialresult', 'straight');
    rec.emit('result', '[unk]'); // the utterance turned out to be noise
    assert.deepEqual(got.seq, ['R'], 'no straight from the dropped partial');
    rec.emit('partialresult', 'left right');
    rec.emit('result', 'left right');
    assert.deepEqual(got.seq, ['R', 'L', 'R'], 'a final utterance is applied whole, once');
    assert.ok(got.transcripts.some(([t, f]) => t === 'straight' && f === false), 'partials still show as you speak');
    v.stop();
  } finally { rig.restore(); }
});
