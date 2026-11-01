// Offline voice commands: a small Vosk speech model (~27 MB, downloaded once and kept on the device)
// that only listens for the game's own words, so it reacts quickly and works without internet.
// Same callbacks as Voice in voice.js. English only (there is no small Cantonese model).
import { parsePhrase } from './voice.js';

const MODEL_URL = '/models/en-cmd.tar.gz'; // joined from .part files by server.js / worker.js
// Words outside this list are heard as [unk], which keeps recognition fast and stops false matches.
const WORDS = ['straight', 'forward', 'ahead', 'left', 'right', 'turn', 'then', 'and', 'go', 'start', 'run',
  'undo', 'back', 'oops', 'clear', 'reset', 'hint', 'help', 'next', 'again', 'retry', 'try', '[unk]'];

let modelPromise = null;

function loadEngine() {
  if (window.Vosk) return Promise.resolve(window.Vosk);
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = '/vendor/vosk/vosk.js';
    s.onload = () => resolve(window.Vosk);
    s.onerror = () => reject(new Error('Could not load the offline voice engine'));
    document.head.appendChild(s);
  });
}

/** Download (first time) or open (later) the model. Safe to call early to warm it up. */
export function prepareOfflineModel() {
  if (!modelPromise) {
    modelPromise = loadEngine()
      .then((Vosk) => Vosk.createModel(new URL(MODEL_URL, location.href).href))
      .catch((e) => { modelPromise = null; throw e; });
  }
  return modelPromise;
}

export class OfflineVoice {
  constructor() {
    const AC = window.AudioContext || window.webkitAudioContext;
    this.supported = !!(navigator.mediaDevices?.getUserMedia && AC && window.Worker && window.WebAssembly && window.indexedDB);
    this.AC = AC;
    this.active = false;
    this.onDirection = () => {};
    this.onControl = () => {};
    this.onTranscript = () => {};
    this.onState = () => {};
    this.applied = 0; // direction commands already applied from the current utterance
  }

  static handles(lang) { return lang.startsWith('en'); }

  async start() {
    if (!this.supported) { this.onState('unsupported'); return false; }
    this.active = true;
    // Create the audio context now, inside the tap, or iOS keeps it suspended.
    const ctx = new this.AC();
    this.ctx = ctx;
    this.onState('loading');
    try {
      const [model, stream] = await Promise.all([
        prepareOfflineModel(),
        navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } }),
      ]);
      this.stream = stream;
      if (!this.active || this.ctx !== ctx) { this._release(ctx, stream); return false; }
      await ctx.resume();
      const rec = new model.KaldiRecognizer(ctx.sampleRate, JSON.stringify(WORDS));
      rec.on('partialresult', (m) => this._heard(m.result.partial, false));
      rec.on('result', (m) => this._heard(m.result.text, true));
      const src = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      proc.onaudioprocess = (e) => { try { rec.acceptWaveform(e.inputBuffer); } catch { /* recognizer removed */ } };
      src.connect(proc);
      proc.connect(ctx.destination);
      this.rec = rec;
      this.applied = 0;
      this.onState('listening');
      return true;
    } catch (e) {
      const denied = e?.name === 'NotAllowedError' || e?.name === 'SecurityError';
      this.active = false;
      this._release(ctx, this.stream);
      this.onState(denied ? 'denied' : 'error', denied ? undefined : 'offline-model');
      return false;
    }
  }

  stop() {
    this.active = false;
    this._release(this.ctx, this.stream);
    this.onState('off');
  }

  setLang() { /* English only */ }

  _release(ctx, stream) {
    try { this.rec?.remove(); } catch { /* already gone */ }
    this.rec = null;
    stream?.getTracks().forEach((t) => t.stop());
    if (ctx && ctx.state !== 'closed') ctx.close().catch(() => {});
    if (this.ctx === ctx) { this.ctx = null; this.stream = null; }
  }

  _heard(raw, final) {
    const text = (raw || '').replace(/\[unk\]/g, ' ').replace(/\s+/g, ' ').trim();
    if (text) this.onTranscript(text, final);
    const { dirs, controls } = parsePhrase(text, { final });
    for (let k = this.applied; k < dirs.length; k++) this.onDirection(dirs[k]);
    this.applied = final ? 0 : Math.max(this.applied, dirs.length);
    if (final) for (const c of controls) this.onControl(c);
  }
}
