// Backlog batch D (Codex review of 6d82c3b, client voice / pause items). One section per item:
//   D1 P2.7  leaving a match stops voice capture; push-to-talk survives pointer loss; obsolete sessions are dropped
// No browser: the voice engines run in Node against scripted SpeechRecognition / Vosk / getUserMedia / Cache
// stand-ins (voice-rig.mjs), and main.js functions are run from the page source against stubs.
// Run: node --test --test-concurrency=1 tests/backlog-d.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { Voice } from '../public/js/voice.js';
import { OfflineVoice } from '../public/js/voice-offline.js';
import {
  mainSrc, extractFn, loadMain, fakeDom, fakeTimers, FakeSR, installBrowserSR, flush,
  installOfflineStubs, FakeKaldi,
} from './voice-rig.mjs';

/** A Voice wired to record what reaches the game. */
function recorder(v) {
  const got = { dirs: [], controls: [], states: [], transcripts: [] };
  v.onDirection = (c) => got.dirs.push(c);
  v.onControl = (c) => got.controls.push(c);
  v.onState = (s) => got.states.push(s);
  v.onTranscript = (t, f) => got.transcripts.push([t, f]);
  return got;
}

// ================================================================== D1 P2.7

test('D1 browser voice: results, errors and the end of a stopped recognizer never reach the game', async () => {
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

test('D1 offline voice: results a stopped Vosk recognizer still posts are dropped', async () => {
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
