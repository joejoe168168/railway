// Tiny synthesised sound effects (Web Audio), no audio files needed.
let ctx = null;
let master = null;
let enabled = true;

function ac() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.5;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

export function setSound(on) { enabled = on; }
export function soundOn() { return enabled; }
export function unlockAudio() { ac(); }

function tone(freq, dur, { type = 'sine', vol = 0.3, at = 0, slide = 0, attack = 0.005 } = {}) {
  const c = ac();
  if (!c || !enabled) return;
  const t = c.currentTime + at;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.05);
}

let noiseBuf = null;
function noise(dur, { vol = 0.3, at = 0, freq = 1200, q = 0.8, type = 'bandpass' } = {}) {
  const c = ac();
  if (!c || !enabled) return;
  if (!noiseBuf) {
    noiseBuf = c.createBuffer(1, c.sampleRate * 1.5, c.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const t = c.currentTime + at;
  const src = c.createBufferSource();
  src.buffer = noiseBuf;
  const f = c.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  const g = c.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(master);
  src.start(t);
  src.stop(t + dur + 0.05);
}

export const sfx = {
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
  // a jack-in-the-box: a few music-box notes, then POP! and a boing
  // the Toy Town xylophone: C D E F G A, a bright wooden plink with a little overtone
  note: (i) => { const f = [523.25, 587.33, 659.25, 698.46, 783.99, 880][i] || 523.25; tone(f, 0.5, { type: 'sine', vol: 0.2, attack: 0.002 }); tone(f * 4, 0.12, { type: 'sine', vol: 0.05, attack: 0.002 }); tone(f * 2, 0.25, { type: 'triangle', vol: 0.04, attack: 0.002 }); },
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
  jack: () => { [784, 880, 988].forEach((f, i) => tone(f, 0.1, { type: 'triangle', vol: 0.1, at: i * 0.07 })); noise(0.08, { vol: 0.3, freq: 2200, at: 0.22 }); tone(240, 0.35, { type: 'sine', vol: 0.22, slide: 600, at: 0.24 }); },
  error: () => { tone(180, 0.2, { type: 'square', vol: 0.12 }); tone(140, 0.25, { type: 'square', vol: 0.1, at: 0.12 }); },
  chuff: () => noise(0.12, { vol: 0.14, freq: 700, q: 0.6 }),
  whistle: () => {
    for (const [f, a] of [[587, 0], [740, 0]]) {
      const c = ac();
      if (!c || !enabled) return;
      const t = c.currentTime + a;
      const o = c.createOscillator(), g = c.createGain(), lfo = c.createOscillator(), lg = c.createGain();
      o.type = 'sine'; o.frequency.value = f;
      lfo.frequency.value = 6; lg.gain.value = 6;
      lfo.connect(lg).connect(o.frequency);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.12, t + 0.06);
      g.gain.setValueAtTime(0.12, t + 0.5);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.8);
      o.connect(g).connect(master);
      o.start(t); lfo.start(t); o.stop(t + 0.85); lfo.stop(t + 0.85);
    }
  },
  win: () => [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, i === 5 ? 0.5 : 0.16, { type: 'triangle', vol: 0.22, at: i * 0.11 })),
  crash: () => { noise(0.7, { vol: 0.5, freq: 400, q: 0.4, type: 'lowpass' }); tone(90, 0.4, { type: 'sawtooth', vol: 0.2, slide: -50 }); tone(1200, 0.08, { type: 'square', vol: 0.06, at: 0.05 }); },
  ding: () => { tone(1320, 0.15, { type: 'sine', vol: 0.12 }); tone(1760, 0.2, { type: 'sine', vol: 0.08, at: 0.06 }); },
  roundWin: () => [392, 523, 659, 784].forEach((f, i) => tone(f, 0.2, { type: 'square', vol: 0.08, at: i * 0.09 })),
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
/** Toot the horn of an engine shape (steam whistle, tram bell, bullet-train chime, toy squeeze horn). */
export const horn = (engine) => (engine === 'tram' ? sfx.bell() : engine === 'bullet' ? sfx.chime() : engine === 'toy' ? sfx.squeak() : engine === 'dino' ? sfx.roar() : sfx.whistle());
