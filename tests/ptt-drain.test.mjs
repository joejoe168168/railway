// Push-to-talk drain (self-review P2, approved fix): releasing the held 🎤 stops capture at once, but the final
// result of the last words, which recognizers deliver 0.5–1.5 s after speech ends, still places its piece for
// DRAIN_MS (1.5 s). Hard stops (stop(), a new start(), endGame, a new press, a hidden page, an error) still deliver
// nothing, at once, also during a drain. Only final results place pieces (D5).
// Node-level: scripted SpeechRecognition / Vosk / Web Audio (voice-rig.mjs), node:test mock timers.
// Run: node --test --test-concurrency=1 tests/ptt-drain.test.mjs
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { Voice, DRAIN_MS } from '../public/js/voice.js';
import { OfflineVoice } from '../public/js/voice-offline.js';
import {
  loadMain, fakeTimers, FakeSR, installBrowserSR, flush, installOfflineStubs, FakeKaldi, FakeAudioContext,
} from './voice-rig.mjs';

function recorder(v) {
  const got = { dirs: [], controls: [], states: [], transcripts: [] };
  v.onDirection = (c) => got.dirs.push(c);
  v.onControl = (c) => got.controls.push(c);
  v.onState = (s, d) => got.states.push(d ? `${s}:${d}` : s);
  v.onTranscript = (t, f) => got.transcripts.push([t, f]);
  return got;
}
const tick = (ms) => mock.timers.tick(ms);

test('the drain window is 1.5 s', () => {
  assert.equal(DRAIN_MS, 1500);
});

// ------------------------------------------------------------------ browser engine

/** A started browser Voice; timers mocked from here on. */
async function browser() {
  const restore = installBrowserSR();
  const v = new Voice();
  const got = recorder(v);
  v.start('en-US');
  await flush();
  const rec = FakeSR.all[0];
  assert.ok(rec?.started);
  mock.timers.enable({ apis: ['setTimeout'] });
  return { v, got, rec, done: () => { mock.timers.reset(); restore(); } };
}

test('PTT drain, browser: a final result 1.0 s after release is applied, once; capture stops at once', async () => {
  const { v, got, rec, done } = await browser();
  try {
    rec.result([['left', true]]);
    v.drain();
    assert.equal(rec.stopped, true, 'rec.stop(): no new audio, pending finals still come');
    assert.equal(rec.aborted, false, 'not abort(): that would throw the last word away');
    assert.equal(v.active, false, 'the mic shows off at once');
    assert.equal(v.draining, true);
    assert.equal(got.states.at(-1), 'off');
    rec.result([['left', true], ['right', false]], 1); // interim: shown, not placed (D5)
    assert.deepEqual(got.dirs, ['L']);
    assert.deepEqual(got.transcripts.at(-1), ['right', false]);
    tick(1000);
    rec.result([['left', true], ['right', true]], 1);
    assert.deepEqual(got.dirs, ['L', 'R'], 'the last word lands');
    rec.result([['left', true], ['right', true]], 1); // the same final delivered again
    assert.deepEqual(got.dirs, ['L', 'R'], 'not applied twice');
    rec.onend(); // the recognizer has delivered everything: the drain ends early
    assert.equal(v.draining, false);
    rec.result([['left', true], ['right', true], ['go', true]], 2);
    tick(2000);
    assert.deepEqual(got.dirs, ['L', 'R']);
    assert.deepEqual(got.controls, []);
    assert.equal(FakeSR.all.length, 1, 'no respawn after the drain');
  } finally { done(); }
});

test('PTT drain, browser: a final result after the window (1.8 s) is not applied; the recognizer is released', async () => {
  const { v, got, rec, done } = await browser();
  try {
    v.drain();
    tick(1800);
    assert.equal(v.draining, false);
    assert.equal(rec.aborted, true, 'released by the end of the drain');
    rec.result([['right', true], ['go', true]]);
    rec.onerror?.({ error: 'network' });
    rec.onend?.();
    tick(1000);
    assert.deepEqual(got.dirs, []);
    assert.deepEqual(got.controls, []);
    assert.ok(!got.states.some((s) => s.startsWith('error')));
    assert.equal(FakeSR.all.length, 1);
  } finally { done(); }
});

test('PTT drain, browser: a hard stop during the drain delivers nothing, at once', async () => {
  const { v, got, rec, done } = await browser();
  try {
    v.drain();
    tick(500);
    v.stop();
    assert.equal(v.draining, false);
    assert.equal(rec.aborted, true);
    rec.result([['right', true]]);
    rec.onerror?.({ error: 'network' });
    rec.onend?.();
    tick(2000);
    assert.deepEqual(got.dirs, []);
    assert.ok(!got.states.some((s) => s.startsWith('error')), 'no error from the stopped drain');
    assert.equal(FakeSR.all.length, 1);
  } finally { done(); }
});

test('PTT drain, browser: an error during the drain ends it silently', async () => {
  const { v, got, rec, done } = await browser();
  try {
    v.drain();
    rec.onerror({ error: 'network' }); // would switch engines / toast if it reached the page
    assert.equal(v.draining, false);
    assert.ok(!got.states.some((s) => s.startsWith('error')));
    rec.result([['left', true]]);
    assert.deepEqual(got.dirs, []);
  } finally { done(); }
});

test('PTT drain, browser: pressing again during the drain supersedes it: no old result twice or after', async () => {
  const { v, got, rec, done } = await browser();
  try {
    v.drain();
    tick(300);
    rec.result([['right', true]], 0); // the last word of the first press, inside the window
    assert.deepEqual(got.dirs, ['R']);
    v.start('en-US'); // the new press
    assert.equal(v.draining, false);
    assert.equal(rec.aborted, true, 'the old recognizer is dropped');
    await flush();
    const next = FakeSR.all.at(-1);
    assert.notEqual(next, rec);
    rec.result([['right', true]], 0); // delivered again by the old recognizer
    rec.result([['right', true], ['straight', true]], 1); // and a late final of the old session
    rec.onend();
    assert.deepEqual(got.dirs, ['R'], 'nothing more from the superseded session');
    next.result([['left', true]]);
    assert.deepEqual(got.dirs, ['R', 'L'], 'the new press is heard');
    tick(2000);
    assert.equal(v.active, true, 'the old drain timer does not stop the new press');
    next.result([['left', true], ['straight', true]], 1);
    assert.deepEqual(got.dirs, ['R', 'L', 'S']);
    v.stop();
  } finally { done(); }
});

// ------------------------------------------------------------------ offline engine (Vosk)

async function offline() {
  const rig = installOfflineStubs();
  const v = new OfflineVoice({ loadModel: async () => ({ KaldiRecognizer: FakeKaldi }) });
  const got = recorder(v);
  assert.equal(await v.start(), true);
  const rec = FakeKaldi.all.at(-1);
  const ctx = FakeAudioContext.all.at(-1);
  mock.timers.enable({ apis: ['setTimeout'] });
  return { v, got, rec, ctx, rig, done: () => { mock.timers.reset(); rig.restore(); } };
}

test('PTT drain, offline: no new audio after release; a final result 1.0 s later is applied once; then released', async () => {
  const { v, got, rec, ctx, rig, done } = await offline();
  try {
    ctx.audio();
    assert.equal(rec.fed, 1);
    rec.emit('result', 'left');
    v.drain();
    assert.equal(v.active, false);
    assert.equal(v.draining, true);
    assert.equal(got.states.at(-1), 'off');
    ctx.audio();
    assert.equal(rec.fed, 1, 'the microphone no longer reaches the recognizer');
    assert.equal(rec.finals, 1, 'the recognizer is asked for its final result');
    rec.emit('partialresult', 'right'); // shown, not placed
    assert.deepEqual(got.dirs, ['L']);
    tick(1000);
    rec.emit('result', 'right');
    assert.deepEqual(got.dirs, ['L', 'R'], 'the last word lands');
    tick(DRAIN_MS - 1000);
    assert.equal(v.draining, false);
    assert.ok(rig.streams.length && rig.streams.every((s) => s.stopped), 'mic tracks released by the end of the drain');
    assert.equal(ctx.state, 'closed');
    assert.equal(rec.removed, true);
    rec.emit('result', 'go right');
    assert.deepEqual(got.dirs, ['L', 'R'], 'applied once, nothing after');
    assert.deepEqual(got.controls, []);
  } finally { done(); }
});

test('PTT drain, offline: a final result after the window (1.8 s) is not applied', async () => {
  const { v, got, rec, ctx, rig, done } = await offline();
  try {
    v.drain();
    tick(1800);
    assert.ok(rig.streams.every((s) => s.stopped));
    assert.equal(ctx.state, 'closed');
    rec.emit('result', 'right');
    assert.deepEqual(got.dirs, []);
  } finally { done(); }
});

test('PTT drain, offline: a hard stop during the drain delivers nothing and releases at once', async () => {
  const { v, got, rec, ctx, rig, done } = await offline();
  try {
    v.drain();
    tick(500);
    v.stop();
    assert.equal(v.draining, false);
    assert.ok(rig.streams.every((s) => s.stopped), 'tracks stopped now, not at the end of the window');
    assert.equal(ctx.state, 'closed');
    rec.emit('result', 'right go');
    tick(2000);
    assert.deepEqual(got.dirs, []);
    assert.deepEqual(got.controls, []);
  } finally { done(); }
});

test('PTT drain, offline: pressing again during the drain supersedes it: no old result twice or after', async () => {
  const { v, got, rec, rig, done } = await offline();
  try {
    v.drain();
    tick(300);
    rec.emit('result', 'right');
    assert.deepEqual(got.dirs, ['R']);
    assert.equal(await v.start(), true); // the new press
    const next = FakeKaldi.all.at(-1);
    assert.notEqual(next, rec);
    assert.equal(rig.streams[0].stopped, 1, 'the old session is released');
    rec.emit('result', 'right');
    rec.emit('result', 'straight');
    assert.deepEqual(got.dirs, ['R'], 'nothing more from the superseded session');
    next.emit('result', 'left');
    tick(2000);
    assert.equal(v.active, true, 'the old drain timer does not release the new press');
    assert.equal(rig.streams[1].stopped, 0);
    next.emit('result', 'straight');
    assert.deepEqual(got.dirs, ['R', 'L', 'S']);
    v.stop();
  } finally { done(); }
});

// ------------------------------------------------------------------ main.js wiring

/** bindMicButton + startMic / stopMic / toggleMic from main.js around a real browser Voice. */
async function page() {
  const restore = installBrowserSR();
  const v = new Voice();
  const got = recorder(v);
  const t = fakeTimers(); // performance.now for the hold length
  const btn = new EventTarget();
  btn.setPointerCapture = () => {};
  btn.blur = () => {};
  const save = { settings: { lang: 'en-US', micOn: false } };
  const p = loadMain(['bindMicButton', 'startMic', 'stopMic', 'toggleMic'], {
    voice: v, save, performance: { now: t.now }, setTimeout: t.setTimeout,
    unlockAudio() {}, pickEngine: () => v, toast() {}, persist() {}, syncMic() {},
  });
  p.fn.bindMicButton(btn);
  const fire = (type) => { const e = new Event(type, { cancelable: true }); e.pointerId = 1; btn.dispatchEvent(e); };
  return { v, got, t, fire, save, done: () => { mock.timers.reset(); restore(); } };
}

test('PTT drain, page: releasing a hold stops capture at once and the last word still lands; a new press supersedes', async () => {
  const { v, got, t, fire, save, done } = await page();
  try {
    fire('pointerdown');
    await flush();
    const rec = FakeSR.all[0];
    mock.timers.enable({ apis: ['setTimeout'] });
    t.advance(1200); // held
    rec.result([['left', true]]);
    fire('pointerup');
    assert.equal(rec.stopped, true, 'capture stops on release, not 700 ms later');
    assert.equal(v.active, false);
    assert.equal(save.settings.micOn, false);
    tick(1000);
    rec.result([['left', true], ['right', true]], 1);
    assert.deepEqual(got.dirs, ['L', 'R'], 'the final result 1 s after release is applied');
    // press again while the first press is still draining
    fire('pointerdown');
    assert.equal(rec.aborted, true, 'the draining recognizer is dropped');
    await flush();
    rec.result([['left', true], ['right', true]], 1);
    rec.result([['left', true], ['right', true], ['straight', true]], 2);
    assert.deepEqual(got.dirs, ['L', 'R'], 'nothing twice, nothing after the new press');
    const next = FakeSR.all.at(-1);
    next.result([['go', true]]);
    assert.deepEqual(got.controls, ['GO']);
    t.advance(1200);
    fire('pointerup');
    tick(2000);
    assert.equal(v.active, false);
    assert.equal(v.draining, false);
  } finally { done(); }
});

test('PTT drain, page: tap-to-stop is still a hard stop', async () => {
  const { v, fire, t, done } = await page();
  try {
    fire('pointerdown'); t.advance(100); fire('pointerup'); // tap: on
    await flush();
    const rec = FakeSR.all[0];
    fire('pointerdown'); t.advance(100); fire('pointerup'); // tap: off
    assert.equal(v.active, false);
    assert.equal(v.draining, false, 'no drain for a tap');
    assert.equal(rec.aborted, true);
  } finally { done(); }
});

/** A voice engine stub that is draining. */
const drainingVoice = () => ({ active: false, draining: true, stops: 0, stop() { this.stops++; this.draining = false; } });

test('PTT drain, page: endGame (also between rounds), a hidden page and startMic hard-stop a drain', () => {
  for (const keepMic of [false, true]) {
    const voice = drainingVoice();
    const el = { hidden: false, innerHTML: '', classList: { remove() {} } };
    const p = loadMain(['endGame'], {
      race: { end() {} }, game: null, voice, $: () => el, document: { body: { classList: { remove() {} } } },
    });
    p.fn.endGame({ keepMic });
    assert.equal(voice.stops, 1, `endGame({ keepMic: ${keepMic} }) stops the drain`);
  }
  for (const hidden of [true, false]) {
    const voice = drainingVoice();
    const p = loadMain(['dropHiddenDrain'], { voice, document: { hidden } });
    p.fn.dropHiddenDrain();
    assert.equal(voice.stops, hidden ? 1 : 0, hidden ? 'hidden page: drain dropped' : 'visible: drain kept');
  }
  // a new press on the other engine: the draining one is stopped first
  const old = drainingVoice();
  const other = { supported: true, active: false, start() { this.active = true; } };
  const p = loadMain(['startMic'], {
    voice: old, unlockAudio() {}, pickEngine: () => other, toast() {}, persist() {}, syncMic() {},
    save: { settings: { lang: 'en-US' } },
  });
  p.fn.startMic();
  assert.equal(old.stops, 1);
  assert.equal(p.get('voice'), other);
  assert.equal(other.active, true);
});
