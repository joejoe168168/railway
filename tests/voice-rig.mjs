// Node-level stand-ins for the browser pieces the voice code and main.js touch (no Chromium on the test
// host): a scripted SpeechRecognition, a Vosk / Web Audio / getUserMedia / Cache API / service worker
// rig for the offline engine, fake timers, and a loader that runs single functions from main.js (the page
// module itself needs a DOM and WebGL) against stubs, so the tests exercise the real page code.
import { readFileSync } from 'node:fs';
import { t, key as i18nKey } from '../public/js/i18n.js';

export const mainSrc = readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');

// ------------------------------------------------------------------ main.js function loader

/**
 * Source text of a top-level `function name(...) { ... }` (or `async function`) in `src`. Brace matching
 * skips strings, template literals (their ${} nest), regex-free code and comments: enough for main.js.
 */
export function extractFn(src, name) {
  const re = new RegExp(`(^|\\n)((?:async )?function ${name}\\()`);
  const m = re.exec(src);
  if (!m) throw new Error(`function ${name} not found`);
  const start = m.index + m[1].length;
  let i = start + m[2].length - 1; // at '('
  // the parameter list (may hold `{ a = 1 } = {}`)
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '(') depth++;
    else if (src[i] === ')' && --depth === 0) break;
  }
  i = src.indexOf('{', i);
  depth = 0;
  const stack = []; // template literal nesting
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); continue; }
    if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i) + 1; continue; }
    if (c === "'" || c === '"') {
      for (i++; src[i] !== c; i++) if (src[i] === '\\') i++;
      continue;
    }
    if (c === '`') { stack.push(depth); i = skipTemplate(src, i + 1); if (src[i] === '`') stack.pop(); else depth++; continue; }
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (stack.length && depth === stack[stack.length - 1]) { // end of a ${...}: back into the template
        i = skipTemplate(src, i + 1);
        if (src[i] === '`') stack.pop(); else depth++;
        continue;
      }
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`function ${name}: no closing brace`);
}
function skipTemplate(src, i) {
  for (; i < src.length; i++) {
    if (src[i] === '\\') { i++; continue; }
    if (src[i] === '`') return i;
    if (src[i] === '$' && src[i + 1] === '{') return i + 1; // at '{' of ${
  }
  return i;
}

/**
 * Run main.js functions `names` with the free names they use bound to `scope` (each a mutable local).
 * Returns { fn: { name: f }, get(name) } where get reads a local after the functions changed it.
 */
export function loadMain(names, scope) {
  scope = { ...PAGE_DEFAULTS, ...scope };
  const keys = Object.keys(scope);
  const body = `${names.map((n) => extractFn(mainSrc, n)).join('\n')}
return { fn: { ${names.join(', ')} }, get: (n) => eval(n) };`;
  return new Function(...keys, body)(...keys.map((k) => scope[k]));
}

/** main.js names every page has since the mini-games came: a test that isn't about them gets "no mini-game is running". */
export const PAGE_DEFAULTS = { arcade: null, endArcade() {}, t, sec: (n) => t('{n}s', { n }), key: i18nKey, contextLost: false, photoWanted: false, glowFor: () => null };

/** A forgiving DOM element: hidden / textContent / innerHTML / classList / dataset / style, queries return more of the same. */
export function fakeEl() {
  const classes = new Set();
  const el = {
    hidden: false, textContent: '', innerHTML: '', title: '', className: '', dataset: {}, style: {},
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)), remove: (...c) => c.forEach((x) => classes.delete(x)),
      toggle: (c, on = !classes.has(c)) => { if (on) classes.add(c); else classes.delete(c); return on; },
      contains: (c) => classes.has(c),
    },
    querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, appendChild() {}, remove() {},
    insertAdjacentHTML() {}, children: [],
  };
  return el;
}
/** $ / document stand-ins: one element per selector, kept so tests can look at them. */
export function fakeDom() {
  const els = new Map();
  const $ = (sel) => { if (!els.has(sel)) els.set(sel, fakeEl()); return els.get(sel); };
  const document = { body: fakeEl(), addEventListener() {}, head: { appendChild() {} } };
  return { $, els, document };
}

// ------------------------------------------------------------------ fake timers

export function fakeTimers() {
  let now = 1000, seq = 0; // not 0: a page clock reads well above zero
  const due = new Map();
  const setTimeout = (fn, ms = 0) => { const id = ++seq; due.set(id, { at: now + Math.max(0, ms), fn }); return id; };
  const clearTimeout = (id) => { due.delete(id); };
  const advance = (ms) => {
    const end = now + ms;
    for (;;) {
      let next = null;
      for (const [id, t] of due) if (t.at <= end && (!next || t.at < next[1].at || (t.at === next[1].at && id < next[0]))) next = [id, t];
      if (!next) break;
      due.delete(next[0]);
      now = next[1].at;
      next[1].fn();
    }
    now = end;
  };
  return { setTimeout, clearTimeout, advance, now: () => now, pending: () => due.size };
}

// ------------------------------------------------------------------ browser SpeechRecognition

/** A scripted SpeechRecognition. Every instance is kept in FakeSR.all; tests fire its events by hand. */
export class FakeSR {
  static all = [];
  constructor() { this.started = false; this.ended = false; this.aborted = false; this.stopped = false; FakeSR.all.push(this); }
  start() { this.started = true; }
  stop() { this.stopped = true; }
  abort() { this.aborted = true; }
  /** Deliver results: list of [transcript, isFinal] (or [[alt1, alt2], isFinal]); `from` = resultIndex. */
  result(list, from = 0) {
    const results = list.map(([t, isFinal]) => {
      const alts = (Array.isArray(t) ? t : [t]).map((transcript) => ({ transcript }));
      return Object.assign(alts, { isFinal });
    });
    this.onresult?.({ resultIndex: from, results });
  }
}

/** Install window.SpeechRecognition (and nothing else) and return a reset function. */
export function installBrowserSR() {
  FakeSR.all = [];
  const had = 'window' in globalThis;
  const prev = globalThis.window;
  globalThis.window = { ...(prev || {}), SpeechRecognition: FakeSR };
  return () => { if (had) globalThis.window = prev; else delete globalThis.window; };
}

/** Let promise callbacks run. */
export const flush = async (n = 5) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

// ------------------------------------------------------------------ offline engine (Vosk) rig

/** Cache API stand-in: caches.open(name) → { match, put, keys }, all in memory. */
export function fakeCaches() {
  const store = new Map();
  const open = async (name) => {
    if (!store.has(name)) store.set(name, new Map());
    const m = store.get(name);
    return {
      match: async (url) => m.get(String(url)) || undefined,
      put: async (url, res) => { m.set(String(url), res); },
      delete: async (url) => m.delete(String(url)),
      keys: async () => [...m.keys()],
    };
  };
  return { open, store, has: async (name) => store.has(name), match: async (url) => { for (const m of store.values()) if (m.has(String(url))) return m.get(String(url)); return undefined; } };
}

/** A Vosk recognizer that tests drive: emit('result', text) / emit('partialresult', text). */
export class FakeKaldi {
  static all = [];
  constructor(rate, grammar) { this.rate = rate; this.grammar = grammar; this.handlers = {}; this.removed = false; this.fed = 0; this.finals = 0; FakeKaldi.all.push(this); }
  on(ev, fn) { this.handlers[ev] = fn; }
  remove() { this.removed = true; }
  acceptWaveform() { this.fed++; }
  retrieveFinalResult() { this.finals++; } // Vosk then posts a 'result' (tests emit it by hand)
  emit(ev, text) {
    const m = ev === 'partialresult' ? { result: { partial: text } } : { result: { text } };
    this.handlers[ev]?.(m);
  }
}

/** Every context is kept in FakeAudioContext.all; its source node records connect / disconnect. */
export class FakeAudioContext {
  static all = [];
  constructor() { this.state = 'suspended'; this.sampleRate = 16000; this.destination = {}; FakeAudioContext.all.push(this); }
  resume() { this.state = 'running'; return Promise.resolve(); }
  close() { this.state = 'closed'; return Promise.resolve(); }
  createMediaStreamSource() { this.src = { connected: false, connect() { this.connected = true; }, disconnect() { this.connected = false; } }; return this.src; }
  createScriptProcessor() { this.proc = { connect() {}, disconnect() {} }; return this.proc; }
  /** One buffer of microphone audio, as the processor node gets it while the source is connected. */
  audio() { if (this.src?.connected) this.proc?.onaudioprocess?.({ inputBuffer: {} }); }
}

/**
 * Globals for voice-offline.js: window (= globalThis), location, navigator (mediaDevices, serviceWorker as
 * given), caches, AudioContext, Worker, WebAssembly, indexedDB, Vosk (unless vosk: false), document.
 * Returns { caches, restore, streams }.
 */
export function installOfflineStubs({ serviceWorker, vosk = true, scriptLoads = true, files = null, onLine = true } = {}) {
  const saved = {};
  const keep = (k) => { saved[k] = Object.getOwnPropertyDescriptor(globalThis, k); };
  const def = (k, value) => { keep(k); Object.defineProperty(globalThis, k, { value, configurable: true, writable: true }); };
  const caches = fakeCaches();
  const streams = [];
  FakeKaldi.all = [];
  FakeAudioContext.all = [];
  def('window', globalThis);
  def('location', { href: 'https://rail.test/', protocol: 'https:', host: 'rail.test' });
  def('navigator', {
    userAgent: 'node-test', onLine,
    mediaDevices: { getUserMedia: async () => { const s = { stopped: 0, getTracks: () => [{ stop: () => { s.stopped++; } }] }; streams.push(s); return s; } },
    ...(serviceWorker ? { serviceWorker } : {}),
  });
  def('caches', caches);
  def('AudioContext', FakeAudioContext);
  def('Worker', function Worker() {});
  def('indexedDB', {});
  // <script> tags: scriptLoads (true / false, or a function of the src) decides whether one runs the engine
  const scripts = [];
  def('document', {
    addEventListener() {},
    createElement: () => ({}),
    head: { appendChild: (s) => { scripts.push(s.src); setImmediate(() => { if (typeof scriptLoads === 'function' ? scriptLoads(s.src) : scriptLoads) { globalThis.Vosk = voskImpl; s.onload?.(); } else s.onerror?.(); }); } },
  });
  // fetch: files maps a path (no query) to a body, or to a number (an HTTP error status); anything else rejects
  const fetched = [];
  if (files) {
    def('fetch', async (url) => {
      const u = new URL(String(url), 'https://rail.test/');
      fetched.push(u.pathname);
      const f = files[u.pathname];
      if (f === undefined) throw new TypeError('Failed to fetch');
      if (typeof f === 'number') return new Response('', { status: f });
      return new Response(f, { status: 200 });
    });
  }
  const voskImpl = { createModel: async () => ({ KaldiRecognizer: FakeKaldi }) };
  def('Vosk', vosk ? voskImpl : undefined);
  const restore = () => {
    for (const [k, d] of Object.entries(saved)) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
  };
  return { caches, restore, streams, scripts, voskImpl, fetched };
}
