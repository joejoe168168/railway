// Offline voice commands. English only (there is no small Cantonese model).
// The archive is the stripped vosk-model-small-en-us-0.15: 28,305,988 bytes gzip
// (49 MB unpacked). Official zips are larger (0.4 is 37 MB, 0.15 is 41 MB), and
// gzip -9 saves only a few hundred bytes, so the bytes stay as they are.
// A recognizer grammar already limits decoding to the command words; it does not
// shrink the acoustic model (16 MB) or the lexicon graph (22 MB).
// Same callbacks as Voice in voice.js.
import { parsePhrase, applyIntents, DRAIN_MS } from './voice.js';

// Bump the query when the part files change. The server ignores it and sends
// Cache-Control: immutable, so a new name is the only way to refresh the file.
const MODEL_URL = '/models/en-cmd.tar.gz?v=1';
const PARTS = [
  { url: '/models/en-cmd.tar.gz.part0?v=1', bytes: 20000000 },
  { url: '/models/en-cmd.tar.gz.part1?v=1', bytes: 8305988 },
];
export const VOICE_CACHE = 'railquest-voice-v1';
// The offline engine (its worker and WebAssembly are inside this one file). It is saved in VOICE_CACHE next to
// the archive: the service worker's cache-first /vendor/ route finds it there (caches.match looks in every
// cache), and loadEngine can also start it from that copy without the service worker.
export const ENGINE_URL = '/vendor/vosk/vosk.js';
export const SW_READY_MS = 5000; // longest wait for the service worker before starting without it
// Words outside this list are heard as [unk], which keeps recognition fast and stops false matches.
const WORDS = [
  // Four cores + natural phrasing helpers
  'straight', 'forward', 'ahead', 'left', 'right', 'turn', 'then', 'and', 'go', 'start', 'run',
  // Near-misses for left (real lexicon words; mapped in parsePhrase / CORE_HOMOPHONES)
  'laugh', 'laughed', 'laughing', 'laughs', 'leaf', 'leave', 'leaves', 'lift', 'lifts', 'loft',
  'leapt', 'leap', 'lit', 'let', 'led', 'lead', 'life', 'live', 'lived', 'lives', 'lip', 'list',
  'least', 'last', 'lost', 'love', 'loved',
  // Near-misses for right
  'white', 'write', 'writes', 'wrote', 'written', 'rite', 'wright', 'bright', 'ride', 'rides',
  'wry', 'rye', 'light', 'lights', 'night', 'fight', 'quite', 'quiet', 'rice', 'rise', 'ripe',
  'wipe', 'bride', 'pride', 'tried', 'tide', 'tied', 'wide', 'side', 'sight', 'site', 'cite',
  'kite', 'bite', 'might', 'height',
  // Near-misses for go
  'goat', 'goats', 'gold', 'ghost', 'ghosts', 'goal', 'goals', 'goes', 'going', 'goo', 'gore',
  'grow', 'grows', 'glow', 'glows', 'god', 'got', 'gotta', 'gone', 'gum', 'gun', 'guy', 'guys',
  'goad',
  // Near-misses for straight (real lexicon words only)
  'street', 'streets', 'sweet', 'sweets', 'seat', 'seats', 'sheet', 'sheets', 'strait', 'state',
  'states', 'treat', 'treats', 'suite', 'suites', 'stray', 'strays', 'sweat', 'sleight', 'slight',
  'stride', 'stripe', 'strict', 'stress', 'stretch', 'streak', 'stream', 'steel', 'steal',
  // Secondary kids still need on voice (exact); gadgets / hint dropped so they do not compete
  'undo', 'back', 'oops', 'clear', 'reset', '[unk]'];

const progress = { loaded: 0, total: PARTS.reduce((n, p) => n + p.bytes, 0), done: false, active: false };
const listeners = new Set();
let cachePromise = null;
let modelPromise = null;

function emit() { for (const fn of listeners) fn(progress); }

export function getModelProgress() { return { ...progress }; }

export function onModelProgress(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * True on a fast link: not save-data, not cellular, and effectiveType is 4g when the
 * browser reports one. With no Network Information API, desktop is treated as fast
 * and phones wait until voice is actually turned on.
 */
export function connectionIsCheap(nav = globalThis.navigator) {
  if (!nav) return true;
  const c = nav.connection || nav.mozConnection || nav.webkitConnection;
  if (c?.saveData) return false;
  if (c?.type === 'cellular') return false;
  if (c?.effectiveType && c.effectiveType !== '4g') return false;
  if (c) return true;
  return !/Android|iPhone|iPad|iPod|Mobile/i.test(nav.userAgent || '');
}

const absolute = (url) => new URL(url, location.href).href;

function addScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => (window.Vosk ? resolve(window.Vosk) : reject(new Error('The offline voice engine did not start')));
    s.onerror = () => reject(new Error('Could not load the offline voice engine'));
    document.head.appendChild(s);
  });
}

/** The engine from the network (or the service worker), else from the copy saved in VOICE_CACHE. */
async function loadEngine() {
  if (window.Vosk) return window.Vosk;
  try { return await addScript(ENGINE_URL); } catch (e) {
    const hit = typeof caches !== 'undefined' && await (await caches.open(VOICE_CACHE)).match(absolute(ENGINE_URL)).catch(() => null);
    if (!hit) throw e;
    const url = URL.createObjectURL(await hit.blob());
    try { return await addScript(url); } finally { URL.revokeObjectURL(url); }
  }
}

/** Save the engine script in VOICE_CACHE (once). Throws if it cannot be fetched. */
async function cacheEngine(cache, priority) {
  const url = absolute(ENGINE_URL);
  if (await cache.match(url)) return;
  const res = await fetchPart(url, priority);
  if (!res.ok) throw new Error('Could not download the offline voice engine');
  await cache.put(url, res);
}

async function fetchPart(url, priority) {
  const init = { cache: 'default' };
  if (priority) init.priority = priority;
  try { return await fetch(url, init); }
  catch { return await fetch(url); }
}

/**
 * Download both parts at once and keep the joined gzip in the Cache API, with the engine script next to it.
 * `done` only once both are saved: offline voice needs the two together.
 */
async function fillCache(priority) {
  if (typeof caches === 'undefined') { progress.done = true; emit(); return; }
  const cache = await caches.open(VOICE_CACHE);
  const archiveUrl = absolute(MODEL_URL);
  const hit = await cache.match(archiveUrl);
  if (hit) {
    const len = Number(hit.headers.get('Content-Length')) || progress.total;
    progress.loaded = len;
    progress.total = len;
    await cacheEngine(cache, priority);
    progress.done = true;
    progress.active = false;
    emit();
    return;
  }
  progress.active = true;
  progress.done = false;
  progress.loaded = 0;
  emit();
  const loaded = PARTS.map(() => 0);
  const engine = cacheEngine(cache, priority);
  engine.catch(() => {}); // awaited below (no unhandled rejection while the parts download)
  const blobs = await Promise.all(PARTS.map(async (part, i) => {
    const res = await fetchPart(part.url, priority);
    if (!res.ok) throw new Error('Could not download the voice model');
    const reader = res.body?.getReader();
    if (!reader) {
      const buf = await res.arrayBuffer();
      loaded[i] = buf.byteLength;
      progress.loaded = loaded.reduce((n, v) => n + v, 0);
      emit();
      return new Blob([buf]);
    }
    const chunks = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded[i] += value.byteLength;
      progress.loaded = loaded.reduce((n, v) => n + v, 0);
      emit();
    }
    return new Blob(chunks);
  }));
  const body = new Blob(blobs, { type: 'application/gzip' });
  progress.total = body.size || progress.loaded;
  progress.loaded = progress.total;
  await cache.put(archiveUrl, new Response(body, {
    headers: {
      'Content-Type': 'application/gzip',
      'Content-Length': String(body.size),
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  }));
  await engine;
  progress.done = true;
  progress.active = false;
  emit();
}

function ensureCached(priority) {
  if (!cachePromise) cachePromise = fillCache(priority).catch((e) => { cachePromise = null; throw e; });
  return cachePromise;
}

/** Background download. Does not start the recognizer, and skips slow or metered links. */
export function preloadOfflineModel() {
  if (!connectionIsCheap()) return Promise.resolve(false);
  return ensureCached('low').then(() => true);
}

/**
 * Wait (at most `ms`) for the service worker that serves the saved archive. Resolves 'controlled', 'none' (no
 * service worker: private mode, http, register failed) or 'timeout' (it never got ready: a failed install
 * leaves `ready` pending for ever). Never rejects and never hangs.
 */
export async function waitForController(ms = SW_READY_MS) {
  const sw = navigator.serviceWorker;
  if (!sw) return 'none';
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve('timeout'), ms); });
  const ready = (async () => {
    await sw.register('sw.js');
    await sw.ready;
    if (sw.controller) return 'controlled';
    await new Promise((resolve) => {
      const t = setTimeout(resolve, 2000);
      sw.addEventListener('controllerchange', () => { clearTimeout(t); resolve(); }, { once: true });
    });
    return sw.controller ? 'controlled' : 'none';
  })().catch(() => 'none');
  try { return await Promise.race([ready, late]); } finally { clearTimeout(timer); }
}

/**
 * Ask the browser to keep the voice model when the phone runs low on space. Without this,
 * Chrome and Safari may quietly delete it and the next game downloads 28 MB again.
 * Home-screen apps usually get it at once; Firefox asks the player.
 */
let persistAsked = false;
export async function keepModel() {
  if (persistAsked || !navigator.storage?.persist) return false;
  persistAsked = true;
  try { return (await navigator.storage.persisted()) || (await navigator.storage.persist()); } catch { return false; }
}

/**
 * True when everything offline voice needs to start is saved on this device: the model archive and the
 * engine script (no download needed). The settings note shows "Saved on this device" only then.
 */
export async function modelSaved() {
  if (typeof caches === 'undefined') return false;
  try {
    const cache = await caches.open(VOICE_CACHE);
    const [archive, engine] = await Promise.all([cache.match(absolute(MODEL_URL)), cache.match(absolute(ENGINE_URL))]);
    return !!(archive && engine);
  } catch { return false; }
}

/** Download (first time) or open the cached archive, then hand it to Vosk. Vosk keeps the unpacked model in IndexedDB. */
export function prepareOfflineModel() {
  if (!modelPromise) {
    modelPromise = (async () => {
      await ensureCached('high');
      keepModel();
      // No service worker in time and no network: the saved archive cannot be reached, so fail now (the
      // player sees "Offline voice failed" and can tap the mic again) instead of waiting for ever.
      const sw = await waitForController();
      if (sw === 'timeout' && navigator.onLine === false) throw new Error('The app is not ready to work offline yet');
      const Vosk = await loadEngine();
      return Vosk.createModel(new URL(MODEL_URL, location.href).href);
    })().catch((e) => { modelPromise = null; throw e; });
  }
  return modelPromise;
}

function stopTracks(stream) {
  try { stream?.getTracks().forEach((t) => t.stop()); } catch { /* already stopped */ }
}

export class OfflineVoice {
  /** opts.loadModel replaces prepareOfflineModel (tests stub the 28 MB model with it). */
  constructor(opts = {}) {
    const AC = window.AudioContext || window.webkitAudioContext;
    this.supported = !!(navigator.mediaDevices?.getUserMedia && AC && window.Worker && window.WebAssembly && window.indexedDB);
    this.AC = AC;
    this.loadModel = opts.loadModel || prepareOfflineModel;
    this.active = false;
    this.session = null; // the start attempt that owns the audio context, mic stream and recognizer
    this.onDirection = () => {};
    this.onControl = () => {};
    this.onTranscript = () => {};
    this.onState = () => {};
  }

  static handles(lang) { return lang.startsWith('en'); }

  /**
   * Each call is one attempt that owns its own context and stream. The stream is attached
   * to the attempt the moment the browser grants it, so a failed model, stop(), or a newer
   * start() can always turn the microphone off, even when the grant arrives later.
   */
  async start() {
    if (!this.supported) { this.onState('unsupported'); return false; }
    this._release(this.session); // a newer start supersedes any earlier attempt
    // Create the audio context now, inside the tap, or iOS keeps it suspended.
    const ctx = new this.AC();
    const s = { ctx, stream: null, rec: null, src: null, live: true, draining: false, drainTimer: null };
    this.session = s;
    this.active = true;
    const current = () => s.live && this.session === s && this.active;
    this.onState('loading');
    const mic = navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } })
      .then((stream) => {
        s.stream = stream;
        // Granted after this attempt failed, was stopped or was replaced: nobody will use it.
        if (!current()) stopTracks(stream);
        return stream;
      });
    try {
      const [model, stream] = await Promise.all([this.loadModel(), mic]);
      if (!current()) { this._release(s); return false; }
      // Started without a tap (the mic coming back on for a new game): Safari keeps the audio
      // paused until the next touch, so don't wait for it here.
      await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 400))]);
      if (!current()) { this._release(s); return false; }
      if (ctx.state !== 'running') {
        const wake = () => { if (ctx.state !== 'closed') ctx.resume().catch(() => {}); };
        for (const ev of ['pointerdown', 'keydown']) document.addEventListener(ev, wake, { once: true, capture: true });
      }
      const rec = new model.KaldiRecognizer(ctx.sampleRate, JSON.stringify(WORDS));
      s.rec = rec;
      // A recognizer that was stopped or replaced can still post results from its worker: drop them. A push-to-talk
      // drain (drain()) keeps them for its window only.
      const ours = () => (current() || (s.draining && s.live && this.session === s)) && this.rec === rec;
      rec.on('partialresult', (m) => { if (ours()) this._heard(m.result.partial, false); });
      rec.on('result', (m) => { if (ours()) this._heard(m.result.text, true); });
      const src = ctx.createMediaStreamSource(stream);
      s.src = src;
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      proc.onaudioprocess = (e) => {
        if (s.draining) return; // released: no new audio reaches the recognizer
        try { rec.acceptWaveform(e.inputBuffer); } catch { /* recognizer removed */ }
      };
      src.connect(proc);
      proc.connect(ctx.destination);
      this.onState('listening');
      return true;
    } catch (e) {
      const mine = current();
      this._release(s); // stops the stream now, or the moment a late grant arrives
      if (!mine) return false; // stopped or replaced: stop() / the newer attempt reports state
      const denied = e?.name === 'NotAllowedError' || e?.name === 'SecurityError';
      this.active = false;
      this.onState(denied ? 'denied' : 'error', denied ? undefined : 'offline-model');
      return false;
    }
  }

  /** Hard stop: everything is released now and nothing more is heard (a drain in progress is cancelled). */
  stop() {
    this.active = false;
    this._release(this.session);
    this.onState('off');
  }

  /**
   * Push-to-talk release (soft stop): no new microphone audio reaches the recognizer, which is asked for the final
   * result of what it already has (retrieveFinalResult). Final results are applied for at most `ms`; then the
   * session is released as in stop() (tracks stopped, context closed). stop() or a new start() during the drain
   * releases it at once. Vosk has no end event, so the drain always runs its window.
   */
  drain(ms = DRAIN_MS) {
    const s = this.session;
    if (!this.active || !s?.rec || s.draining) { this.stop(); return; }
    this.active = false;
    s.draining = true;
    try { s.src?.disconnect(); } catch { /* not connected */ }
    try { s.rec.retrieveFinalResult?.(); } catch { /* recognizer gone */ }
    s.drainTimer = setTimeout(() => this._release(s), ms);
    this.onState('off');
  }

  /** True while a push-to-talk drain may still deliver final results. */
  get draining() { return !!(this.session?.draining && this.session.live); }

  setLang() { /* English only */ }

  // Read-only views of the live attempt (null while idle).
  get ctx() { return this.session?.ctx ?? null; }
  get stream() { return this.session?.stream ?? null; }
  get rec() { return this.session?.rec ?? null; }

  _release(s) {
    if (!s) return;
    s.live = false;
    s.draining = false;
    clearTimeout(s.drainTimer);
    try { s.rec?.remove(); } catch { /* already gone */ }
    s.rec = null;
    stopTracks(s.stream);
    if (s.ctx && s.ctx.state !== 'closed') s.ctx.close().catch(() => {});
    if (this.session === s) this.session = null;
  }

  _heard(raw, final) {
    const text = (raw || '').replace(/\[unk\]/g, ' ').replace(/\s+/g, ' ').trim();
    if (text) this.onTranscript(text, final);
    // A partial result is provisional (the next one may change or drop its words): it is shown, not played.
    // Each final result is one utterance, applied once, in order (voice.js applyIntents).
    if (!final) return;
    const { intents } = parsePhrase(text, { final });
    const rec = this.rec;
    applyIntents(intents, 0, final, { onDirection: (c) => this.onDirection(c), onControl: (c) => this.onControl(c), alive: () => this.rec === rec });
  }
}
