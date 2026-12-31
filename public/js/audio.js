// Tiny synthesised sound effects (Web Audio), no audio files needed, and the mixer that they share with
// the music (music.js):
//
//   sounds ─ sfxBus ─────────────┐
//   music ─ musicBus ─ duckBus ──┴─ master (the 🔊 switch) ─ limiter ─ speakers
//
// Nothing is created before the first tap or key: browsers keep a context made earlier suspended, and
// everything scheduled on a suspended context plays at once when it wakes up.
let ctx = null;
let master = null, sfxBus = null, musicBus = null, duckBus = null;
let enabled = true;
let sfxVol = 0.8, musicVol = 0.35;
let touched = false; // has there been a tap or a key yet?
let live = 0;        // sound sources playing or waiting
const MAX_LIVE = 48; // more than this is only noise: drop the newcomers

// 0.8 is as loud as the effects always were
const sfxGain = (v) => v * 0.625;
const musicGain = (v) => v ** 1.5;
const clamp01 = (v, or) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : or);
const gestured = () => touched || (touched = !!(typeof navigator !== 'undefined' && navigator.userActivation?.hasBeenActive));
const hidden = () => typeof document !== 'undefined' && document.hidden;

/** The shared AudioContext, awake, or null (no Web Audio, or no tap yet). */
function ac() {
  if (!ctx) {
    if (!gestured()) return null;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { ctx = new AC(); } catch { return null; } // some browsers allow only a few contexts
    const bus = (v, to) => { const g = ctx.createGain(); g.gain.value = v; g.connect(to); return g; };
    // several loud sounds at once (a crash, a firework, music) are held down here instead of crackling
    const limiter = ctx.createDynamicsCompressor();
    for (const [k, v] of [['threshold', -8], ['knee', 6], ['ratio', 16], ['attack', 0.003], ['release', 0.2]]) limiter[k].value = v;
    limiter.connect(ctx.destination);
    master = bus(enabled ? 1 : 0, limiter);
    sfxBus = bus(sfxGain(sfxVol), master);
    duckBus = bus(1, master);
    musicBus = bus(musicGain(musicVol), duckBus);
  }
  // 'suspended', or 'interrupted' on an iPhone after a call or Siri
  if (ctx.state !== 'running' && ctx.state !== 'closed' && !hidden()) ctx.resume()?.catch?.(() => {});
  return ctx;
}
/** The context for a new sound effect, or null when it should stay silent. */
function sfxReady() {
  if (!enabled || sfxVol <= 0 || live >= MAX_LIVE || hidden()) return null;
  return ac();
}
/** Move a volume without a click. */
function glide(param, v, sec = 0.05) {
  const t = ctx.currentTime;
  param.cancelScheduledValues(t);
  param.setTargetAtTime(v, t, sec);
}

export function setSound(on) {
  enabled = !!on;
  if (ctx) glide(master.gain, enabled ? 1 : 0, 0.02); // also cuts off sounds already playing
}
export function soundOn() { return enabled; }
export function unlockAudio() { gestured(); ac(); }
/** Volumes of the sound effects and the music, 0..1. */
export function setSfxVolume(v) { if (v === sfxVol) return; sfxVol = clamp01(v, sfxVol); if (ctx) glide(sfxBus.gain, sfxGain(sfxVol)); }
export function setMusicVolume(v) { if (v === musicVol) return; musicVol = clamp01(v, musicVol); if (ctx) glide(musicBus.gain, musicGain(musicVol)); }
export const musicVolume = () => musicVol;
/** For music.js: { ctx, out } once sound may play, else null. */
export function musicOut() { return enabled && musicVol > 0 && !hidden() && ac() ? { ctx, out: musicBus } : null; }
/** Turn the music down to `depth` for `sec` seconds, then bring it back slowly. */
export function duckMusic(sec = 1.2, depth = 0.25) {
  if (!ctx) return;
  const g = duckBus.gain, t = ctx.currentTime;
  g.cancelScheduledValues(t);
  g.setTargetAtTime(depth, t, 0.04);
  g.setTargetAtTime(1, t + sec, 0.5);
}

if (typeof window !== 'undefined' && window.addEventListener) {
  // the first tap anywhere wakes the sound up, and so does the next one after iOS has put it to sleep
  const wake = () => { touched = true; if (enabled && ctx?.state !== 'running') ac(); }; // Safari: only inside the tap itself
  for (const ev of ['pointerup', 'touchend', 'keydown', 'click']) window.addEventListener(ev, wake, { capture: true, passive: true });
  // no sound from a tab or an app you cannot see (and no battery used)
  document.addEventListener?.('visibilitychange', () => {
    if (!ctx || ctx.state === 'closed') return;
    if (document.hidden) ctx.suspend()?.catch?.(() => {}); else ac();
  });
}

/** Count a source while it plays and let go of its nodes afterwards (Safari keeps connected ones alive). */
function track(src, ...nodes) {
  live++;
  src.onended = () => { live--; for (const n of [src, ...nodes]) n.disconnect(); };
}

function tone(freq, dur, { type = 'sine', vol = 0.3, at = 0, slide = 0, attack = 0.005 } = {}) {
  const c = sfxReady();
  if (!c) return;
  const t = c.currentTime + at;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(sfxBus);
  track(o, g);
  o.start(t);
  o.stop(t + dur + 0.05);
}

let noiseBuf = null;
/** 1.5 s of white noise, shared by the effects and the music's drums. */
export function noiseBuffer(c) {
  if (!noiseBuf || noiseBuf.sampleRate !== c.sampleRate) {
    noiseBuf = c.createBuffer(1, Math.ceil(c.sampleRate * 1.5), c.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return noiseBuf;
}
function noise(dur, { vol = 0.3, at = 0, freq = 1200, q = 0.8, type = 'bandpass' } = {}) {
  const c = sfxReady();
  if (!c) return;
  const t = c.currentTime + at;
  const src = c.createBufferSource();
  src.buffer = noiseBuffer(c);
  const f = c.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  const g = c.createGain();
  g.gain.value = 0; // it starts at 1: rounding could let the first sample through at full level, a click
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(sfxBus);
  track(src, f, g);
  src.start(t);
  src.stop(t + dur + 0.05);
}

// Soft rain for as long as a rainy board is on screen: rainSound(true / false), called a few times a second.
let rainNodes = null;
export function rainSound(on) {
  if (!on || !enabled || sfxVol <= 0 || hidden()) {
    if (!rainNodes) return;
    const { out, srcs, lfo } = rainNodes;
    rainNodes = null;
    glide(out.gain, 0, 0.25);
    for (const s of [...srcs, lfo]) s.stop(ctx.currentTime + 1.2);
    srcs[0].onended = () => out.disconnect();
    return;
  }
  if (rainNodes || !ac() || ctx.state !== 'running') return;
  const out = ctx.createGain(), t = ctx.currentTime;
  out.gain.value = 0;
  out.gain.setTargetAtTime(1, t, 0.9);
  out.connect(sfxBus);
  // a low patter and a high hiss, at speeds that never line up, so the short noise is not heard repeating
  const srcs = [[0.83, 'lowpass', 900, 0.05], [1.07, 'bandpass', 3400, 0.022]].map(([rate, type, freq, vol]) => {
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noiseBuffer(ctx); s.loop = true; s.playbackRate.value = rate;
    f.type = type; f.frequency.value = freq; f.Q.value = 0.4;
    g.gain.value = vol;
    s.connect(f).connect(g).connect(out);
    s.start(t);
    return Object.assign(s, { vol: g.gain });
  });
  // it comes and goes a little
  const lfo = ctx.createOscillator(), depth = ctx.createGain();
  lfo.frequency.value = 0.13; depth.gain.value = 0.008;
  lfo.connect(depth).connect(srcs[1].vol);
  lfo.start(t);
  rainNodes = { out, srcs, lfo };
}

const SFX = {
  click: () => tone(880, 0.06, { type: 'triangle', vol: 0.15 }),
  place: () => { tone(220, 0.12, { type: 'triangle', vol: 0.3, slide: -80 }); noise(0.08, { vol: 0.2, freq: 2500 }); tone(660, 0.1, { type: 'sine', vol: 0.12, at: 0.05 }); },
  undo: () => tone(500, 0.12, { type: 'triangle', vol: 0.18, slide: -250 }),
  // a poked toy: a squeaky boing
  quack: () => { for (const at of [0, 0.17]) { tone(520, 0.11, { type: 'sawtooth', vol: 0.09, slide: -180, at }); tone(780, 0.08, { type: 'square', vol: 0.03, slide: -260, at }); } },
  boing: () => { tone(260, 0.18, { type: 'sine', vol: 0.22, slide: 520 }); tone(520, 0.14, { type: 'triangle', vol: 0.08, slide: -200, at: 0.12 }); },
  // a block tower toppling: a few wooden clacks, then a pop as it springs back up
  clatter: () => { [0, 0.07, 0.13, 0.22].forEach((at, i) => { noise(0.06, { vol: 0.22, freq: 1800 - i * 250, q: 3, at }); tone(420 - i * 40, 0.05, { type: 'square', vol: 0.05, at }); }); tone(330, 0.16, { type: 'sine', vol: 0.18, slide: 400, at: 0.95 }); },
  // the moon waking up: a sparkly rising twinkle
  twinkle: () => [784, 988, 1175, 1568, 1976].forEach((f, i) => tone(f, 0.28, { type: 'sine', vol: 0.1, at: i * 0.08 })),
  // a toy plane looping the loop: a wind-up whirr that swoops up and back down
  zoom: () => { tone(300, 0.7, { type: 'sawtooth', vol: 0.05, slide: 500 }); tone(800, 0.7, { type: 'triangle', vol: 0.08, slide: -450, at: 0.65 }); noise(0.5, { vol: 0.08, freq: 3000, q: 2 }); },
  // a helicopter spinning round: a quick wokka-wokka of the blades
  wokka: () => { for (let i = 0; i < 8; i++) noise(0.05, { vol: 0.16, freq: 260 + i * 25, q: 1.2, at: i * 0.09, type: 'lowpass' }); tone(180, 0.8, { type: 'triangle', vol: 0.06, slide: 120 }); },
  // a volcano erupting: a deep rumble and a boom
  rumble: () => { noise(1.4, { vol: 0.45, freq: 160, q: 0.5, type: 'lowpass' }); tone(70, 1.2, { type: 'sawtooth', vol: 0.12, slide: -30 }); noise(0.5, { vol: 0.3, freq: 600, q: 0.6, at: 0.15 }); },
  // a dump truck tipping its load: beep beep, then a rattle of rocks
  dump: () => { for (const at of [0, 0.3]) tone(1050, 0.16, { type: 'square', vol: 0.06, at }); for (let i = 0; i < 6; i++) noise(0.09, { vol: 0.2, freq: 900 - i * 90, q: 2, at: 0.7 + i * 0.06 }); },
  // the Toy Town xylophone: C D E F G A, a bright wooden plink with a little overtone
  note: (i) => { const f = [523.25, 587.33, 659.25, 698.46, 783.99, 880][i] || 523.25; tone(f, 0.5, { type: 'sine', vol: 0.2, attack: 0.002 }); tone(f * 4, 0.12, { type: 'sine', vol: 0.05, attack: 0.002 }); tone(f * 2, 0.25, { type: 'triangle', vol: 0.04, attack: 0.002 }); },
  // Track Twist: one step of a rising pentatonic run per tile that joins the line (0 = C4)
  rise: (i) => { const f = 261.63 * 2 ** (([0, 2, 4, 7, 9][i % 5] + 12 * Math.floor(i / 5)) / 12); tone(f, 0.32, { type: 'triangle', vol: 0.17, attack: 0.004 }); tone(f * 2, 0.2, { type: 'sine', vol: 0.06 }); },
  // a firework: a soft thump, then a crackle
  firework: () => { noise(0.35, { vol: 0.35, freq: 220, q: 0.6, type: 'lowpass' }); for (let i = 0; i < 6; i++) noise(0.05, { vol: 0.12, freq: 4000, q: 1, at: 0.15 + i * 0.07 + Math.random() * 0.04 }); },
  // the gingerbread man: a quick giggly run up the scale ("can't catch me!")
  giggle: () => [880, 988, 1175, 988, 1319].forEach((f, i) => tone(f, 0.08, { type: 'square', vol: 0.05, at: i * 0.07, slide: 60 })),
  // the flying saucer's tractor beam: a wobbly rising hum, then a whoosh as it zips off
  beam: () => { tone(220, 1.5, { type: 'sine', vol: 0.12, slide: 660 }); tone(330, 1.5, { type: 'triangle', vol: 0.05, slide: 990 }); noise(0.6, { vol: 0.1, freq: 2500, q: 1.5, at: 1.6 }); },
  // the mountain goat: a wobbly "meh-eh-eh"
  bleat: () => { for (let i = 0; i < 4; i++) tone(420 - i * 12, 0.09, { type: 'sawtooth', vol: 0.06, at: i * 0.085, slide: i % 2 ? 40 : -40 }); },
  // the sea turtle's somersault: a string of bubbly blubs
  blub: () => { for (let i = 0; i < 5; i++) tone(300 + i * 90, 0.07, { type: 'sine', vol: 0.12, at: i * 0.09, slide: 260 }); },
  // a sky lantern floating up: soft rising bell notes
  float: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.6, { type: 'sine', vol: 0.08, at: i * 0.18, attack: 0.04 })),
  // the long-neck dinosaur: a deep, friendly rumbling roar
  roar: () => { tone(110, 1.1, { type: 'sawtooth', vol: 0.12, slide: -40, attack: 0.08 }); tone(165, 1.0, { type: 'triangle', vol: 0.1, slide: -60, attack: 0.08 }); noise(0.9, { vol: 0.15, freq: 300, q: 0.7, type: 'lowpass' }); },
  // a baby dinosaur hatching: a crack, then a little squeak
  hatch: () => { noise(0.06, { vol: 0.25, freq: 3500, q: 2 }); tone(900, 0.12, { type: 'square', vol: 0.06, at: 0.12, slide: 500 }); tone(1300, 0.1, { type: 'square', vol: 0.05, at: 0.26, slide: -300 }); },
  // a sleepy animal half waking: a long, wobbly yawn
  yawn: () => { tone(330, 0.9, { type: 'triangle', vol: 0.1, slide: -170, attack: 0.15 }); tone(495, 0.7, { type: 'sine', vol: 0.05, slide: -250, attack: 0.15 }); },
  // a jack-in-the-box: a few music-box notes, then POP! and a boing
  jack: () => { [784, 880, 988].forEach((f, i) => tone(f, 0.1, { type: 'triangle', vol: 0.1, at: i * 0.07 })); noise(0.08, { vol: 0.3, freq: 2200, at: 0.22 }); tone(240, 0.35, { type: 'sine', vol: 0.22, slide: 600, at: 0.24 }); },
  // the star ferry: two deep, friendly toots across the harbour
  foghorn: () => { for (const [at, d] of [[0, 0.35], [0.5, 0.9]]) { tone(147, d, { type: 'sawtooth', vol: 0.1, at, attack: 0.06 }); tone(196, d, { type: 'triangle', vol: 0.16, at, attack: 0.06 }); tone(98, d, { type: 'sine', vol: 0.18, at, attack: 0.06 }); } },
  // a little ghost: "boo-OO-oo!", more giggle than fright
  boo: () => { tone(392, 0.28, { type: 'sine', vol: 0.16, slide: 260, attack: 0.03 }); tone(650, 0.6, { type: 'sine', vol: 0.18, slide: -330, at: 0.24, attack: 0.04 }); tone(655, 0.6, { type: 'triangle', vol: 0.05, slide: -320, at: 0.24, attack: 0.04 }); [988, 1175, 1319].forEach((f, i) => tone(f, 0.07, { type: 'sine', vol: 0.06, at: 0.85 + i * 0.07, slide: 80 })); },
  // the Rocket's horn: a rising roar of the engines
  launchRocket: () => { noise(1.1, { vol: 0.3, freq: 500, q: 0.5, type: 'lowpass' }); tone(110, 1.0, { type: 'sawtooth', vol: 0.08, slide: 420, attack: 0.1 }); tone(660, 0.5, { type: 'sine', vol: 0.06, slide: 900, at: 0.45, attack: 0.05 }); },
  // the Dragon's horn: a friendly growl and a puff of flame
  dragonRoar: () => { tone(150, 0.7, { type: 'sawtooth', vol: 0.12, slide: -60, attack: 0.06 }); tone(226, 0.65, { type: 'sawtooth', vol: 0.06, slide: -90, attack: 0.06 }); noise(0.5, { vol: 0.2, freq: 900, q: 0.5, at: 0.5 }); },
  // the Funfair: a box of popcorn popping over
  popcorn: () => { for (let i = 0; i < 9; i++) { const at = i * 0.06 + Math.random() * 0.05; tone(500 + Math.random() * 700, 0.04, { type: 'triangle', vol: 0.14, slide: 300, at }); noise(0.03, { vol: 0.1, freq: 2600, at }); } },
  // a turn on the merry-go-round organ
  fairground: () => [523, 659, 784, 659, 1047, 784, 988, 1047].forEach((f, i) => { tone(f, 0.17, { type: 'square', vol: 0.045, at: i * 0.13 }); if (i % 3 === 0) tone(f / 2, 0.2, { type: 'triangle', vol: 0.1, at: i * 0.13 }); }),
  // the big wheel off for a whirl: a rising whoosh and a run of bells
  bigWheel: () => { noise(1.2, { vol: 0.12, freq: 700, q: 0.7 }); [392, 494, 587, 784, 988, 1175].forEach((f, i) => tone(f, 0.24, { type: 'triangle', vol: 0.11, at: i * 0.11, slide: 40 })); },
  error: () => { tone(180, 0.2, { type: 'square', vol: 0.12 }); tone(140, 0.25, { type: 'square', vol: 0.1, at: 0.12 }); },
  chuff: () => noise(0.12, { vol: 0.14, freq: 700, q: 0.6 }),
  whistle: () => {
    for (const f of [587, 740]) {
      const c = sfxReady();
      if (!c) return;
      const t = c.currentTime;
      const o = c.createOscillator(), g = c.createGain(), lfo = c.createOscillator(), lg = c.createGain();
      o.type = 'sine'; o.frequency.value = f;
      lfo.frequency.value = 6; lg.gain.value = 6;
      lfo.connect(lg).connect(o.frequency);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.12, t + 0.06);
      g.gain.setValueAtTime(0.12, t + 0.5);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.8);
      o.connect(g).connect(sfxBus);
      track(o, g, lfo, lg);
      o.start(t); lfo.start(t); o.stop(t + 0.85); lfo.stop(t + 0.85);
    }
  },
  win: () => { duckMusic(1.3); [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, i === 5 ? 0.5 : 0.16, { type: 'triangle', vol: 0.22, at: i * 0.11 })); },
  crash: () => { duckMusic(1); noise(0.7, { vol: 0.5, freq: 400, q: 0.4, type: 'lowpass' }); tone(90, 0.4, { type: 'sawtooth', vol: 0.2, slide: -50 }); tone(1200, 0.08, { type: 'square', vol: 0.06, at: 0.05 }); },
  ding: () => { tone(1320, 0.15, { type: 'sine', vol: 0.12 }); tone(1760, 0.2, { type: 'sine', vol: 0.08, at: 0.06 }); },
  roundWin: () => { duckMusic(0.9); [392, 523, 659, 784].forEach((f, i) => tone(f, 0.2, { type: 'square', vol: 0.08, at: i * 0.09 })); },
  // Long Train: a little two-note toot, a step higher for every pick-up in a row
  tootUp: (i) => { const f = 392 * 2 ** ([0, 2, 4, 5, 7, 9, 11, 12, 14, 16][Math.min(9, i)] / 12); for (const at of [0, 0.09]) { tone(f, at ? 0.16 : 0.07, { type: 'square', vol: 0.06, at }); tone(f * 1.5, at ? 0.16 : 0.07, { type: 'triangle', vol: 0.1, at }); } },
  tick: () => tone(1000, 0.04, { type: 'square', vol: 0.06 }),
  // a tram's bell: ding ding!
  bell: () => { for (const at of [0, 0.22]) { tone(1568, 0.35, { type: 'triangle', vol: 0.2, at }); tone(2350, 0.25, { type: 'sine', vol: 0.06, at }); } },
  // a toy train's squeeze horn: toot-toot!
  squeak: () => { for (const at of [0, 0.2]) { tone(880, 0.13, { type: 'square', vol: 0.07, slide: 160, at }); tone(1320, 0.1, { type: 'triangle', vol: 0.06, slide: 200, at }); } },
  // a bullet train's station chime
  chime: () => [659, 523, 392, 523].forEach((f, i) => tone(f, 0.3, { type: 'sine', vol: 0.16, at: i * 0.17 })),
};
// The same effect twice in one moment (two trains crash together, three players' wheels chuff) is only
// louder, not better: play it once.
const GAP = { chuff: 0.045, note: 0, tick: 0 };
const lastAt = {};
export const sfx = Object.fromEntries(Object.entries(SFX).map(([name, play]) => [name, (...a) => {
  const now = performance.now() / 1000, gap = GAP[name] ?? 0.03;
  if (gap && now - (lastAt[name] ?? -9) < gap) return;
  lastAt[name] = now;
  play(...a);
}]));

/** Toot the horn of an engine shape (steam whistle, tram bell, bullet-train chime, toy squeeze horn). */
export const horn = (engine) => (engine === 'tram' ? sfx.bell() : engine === 'bullet' ? sfx.chime() : engine === 'toy' ? sfx.squeak() : engine === 'dino' ? sfx.roar() : engine === 'rocket' ? sfx.launchRocket() : engine === 'dragon' ? sfx.dragonRoar() : sfx.whistle());
