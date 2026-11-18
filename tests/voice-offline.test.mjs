// Offline voice startup must never leave the microphone on (review P1.5).
// Node-level simulation: navigator.mediaDevices.getUserMedia, AudioContext and the
// model loader are stubbed, so no browser, mic or 28 MB model is needed.
import test from 'node:test';
import assert from 'node:assert/strict';

class FakeTrack {
  constructor() { this.readyState = 'live'; }
  stop() { this.readyState = 'ended'; }
}
class FakeStream {
  constructor() { this.tracks = [new FakeTrack()]; }
  getTracks() { return this.tracks; }
  get live() { return this.tracks.some((t) => t.readyState === 'live'); }
}
const contexts = [];
class FakeAudioContext {
  constructor() { this.state = 'suspended'; this.sampleRate = 16000; this.destination = {}; this.resumeGate = null; contexts.push(this); }
  async resume() { if (this.resumeGate) await this.resumeGate; if (this.state !== 'closed') this.state = 'running'; }
  async close() { this.state = 'closed'; }
  createMediaStreamSource(stream) { this.source = stream; return { connect() {} }; }
  createScriptProcessor() { return { connect() {} }; }
}

let gum = null; // per-test getUserMedia implementation
const nav = { userAgent: 'node', mediaDevices: { getUserMedia: (c) => gum(c) } };
Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true, writable: true });
globalThis.window = { AudioContext: FakeAudioContext, Worker: function Worker() {}, WebAssembly: globalThis.WebAssembly, indexedDB: {} };
globalThis.document = { addEventListener() {} };

const { OfflineVoice } = await import('../public/js/voice-offline.js');

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

let recognizers = 0;
function fakeModel() {
  return {
    KaldiRecognizer: class {
      constructor() { recognizers++; this.removed = false; this.handlers = {}; }
      on(ev, fn) { this.handlers[ev] = fn; }
      remove() { this.removed = true; }
      acceptWaveform() {}
    },
  };
}

function rig(loadModel) {
  const states = [];
  const v = new OfflineVoice({ loadModel });
  v.onState = (s, why) => states.push(why ? `${s}:${why}` : s);
  return { v, states };
}

test('OfflineVoice is supported with the stubs (sanity)', () => {
  const { v } = rig(() => Promise.resolve(fakeModel()));
  assert.equal(v.supported, true);
});

test('model fails after the mic was granted: tracks are stopped', async () => {
  const stream = new FakeStream();
  gum = () => Promise.resolve(stream);
  const model = deferred();
  const { v, states } = rig(() => model.promise);
  const started = v.start();
  await tick(); // mic granted first
  assert.equal(stream.live, true);
  model.reject(new Error('model download failed'));
  assert.equal(await started, false);
  assert.equal(stream.live, false, 'mic track must be stopped when the model fails');
  assert.deepEqual(states, ['loading', 'error:offline-model']);
  assert.equal(v.session, null);
  assert.equal(contexts.at(-1).state, 'closed');
});

test('mic granted after the model already failed: tracks are stopped on arrival', async () => {
  const stream = new FakeStream();
  const mic = deferred();
  gum = () => mic.promise;
  const { v, states } = rig(() => Promise.reject(new Error('model failed')));
  assert.equal(await v.start(), false);
  assert.deepEqual(states, ['loading', 'error:offline-model']);
  mic.resolve(stream); // the permission prompt is answered later
  await tick();
  assert.equal(stream.live, false, 'a late grant must be stopped at once');
  assert.equal(recognizers, 0);
});

test('mic denied: reports denied and nothing is left open', async () => {
  gum = () => Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' }));
  const { v, states } = rig(() => Promise.resolve(fakeModel()));
  assert.equal(await v.start(), false);
  assert.deepEqual(states, ['loading', 'denied']);
  assert.equal(v.session, null);
  assert.equal(contexts.at(-1).state, 'closed');
});

test('stop() during startup: late mic and model are released, no later activation', async () => {
  const stream = new FakeStream();
  const mic = deferred();
  const model = deferred();
  gum = () => mic.promise;
  const before = recognizers;
  const { v, states } = rig(() => model.promise);
  const started = v.start();
  await tick();
  v.stop();
  mic.resolve(stream);
  await tick();
  assert.equal(stream.live, false, 'mic granted after stop() must be stopped');
  model.resolve(fakeModel());
  assert.equal(await started, false);
  await tick();
  assert.equal(recognizers, before, 'no recognizer after stop()');
  assert.equal(v.active, false);
  assert.equal(v.session, null);
  assert.ok(!states.includes('listening'));
  assert.deepEqual(states, ['loading', 'off']);
});

test('stop() after the mic is granted but before the model loads: tracks stopped', async () => {
  const stream = new FakeStream();
  gum = () => Promise.resolve(stream);
  const model = deferred();
  const before = recognizers;
  const { v, states } = rig(() => model.promise);
  const started = v.start();
  await tick();
  v.stop();
  assert.equal(stream.live, false);
  model.resolve(fakeModel());
  assert.equal(await started, false);
  assert.equal(recognizers, before);
  assert.deepEqual(states, ['loading', 'off']);
});

test('stop() while the audio context is resuming: no later activation', async () => {
  const stream = new FakeStream();
  gum = () => Promise.resolve(stream);
  const gate = deferred();
  const before = recognizers;
  const { v, states } = rig(async () => {
    contexts.at(-1).resumeGate = gate.promise; // hold ctx.resume() open
    return fakeModel();
  });
  const started = v.start();
  await tick();
  v.stop();
  gate.resolve();
  assert.equal(await started, false);
  assert.equal(stream.live, false);
  assert.equal(recognizers, before);
  assert.deepEqual(states, ['loading', 'off']);
});

test('a newer start() supersedes a pending one: the old late stream is stopped', async () => {
  const first = new FakeStream();
  const second = new FakeStream();
  const mic1 = deferred();
  const streams = [mic1.promise, Promise.resolve(second)];
  gum = () => streams.shift();
  const { v, states } = rig(() => Promise.resolve(fakeModel()));
  const a = v.start();
  const b = v.start();
  assert.equal(await b, true);
  mic1.resolve(first);
  assert.equal(await a, false);
  await tick();
  assert.equal(first.live, false, 'the superseded attempt must not keep its mic');
  assert.equal(second.live, true);
  assert.equal(v.stream, second);
  assert.equal(states.filter((s) => s === 'listening').length, 1);
  v.stop();
  assert.equal(second.live, false);
});

test('successful start listens, routes speech, and stop() releases everything', async () => {
  const stream = new FakeStream();
  gum = (c) => { assert.ok(c.audio); return Promise.resolve(stream); };
  const { v, states } = rig(() => Promise.resolve(fakeModel()));
  const dirs = [];
  const controls = [];
  v.onDirection = (d) => dirs.push(d);
  v.onControl = (c) => controls.push(c);
  assert.equal(await v.start(), true);
  assert.deepEqual(states, ['loading', 'listening']);
  assert.equal(v.active, true);
  assert.equal(stream.live, true);
  const ctx = v.ctx;
  assert.equal(ctx.source, stream);
  assert.equal(ctx.state, 'running');
  const rec = v.rec;
  rec.handlers.result({ result: { text: 'left then go' } });
  assert.deepEqual(dirs, ['L']);
  assert.deepEqual(controls, ['GO']);
  v.stop();
  assert.equal(stream.live, false);
  assert.equal(rec.removed, true);
  assert.equal(ctx.state, 'closed');
  assert.deepEqual(states, ['loading', 'listening', 'off']);
  rec.handlers.result({ result: { text: 'right' } }); // a stray late result is ignored
  assert.deepEqual(dirs, ['L']);
});
