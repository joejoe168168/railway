// Gentle background music, made up note by note (Web Audio, no files).
//
// The top half is pure (no audio, tested in tests/music.test.mjs): every world has a mood (tempo, scale, chords, an
// eight-bar tune and who plays it) and compose() turns a mood into sections of notes. The tune comes back often enough
// to be recognised, but every round through it is a little different, and there are quiet bars in between.
// The bottom half plays those notes a moment ahead of time on audio.js's music bus.
//
//   music.play({ theme, tod })   start or change the music (a no-op when it is already playing); music.play('title')
//   music.stop()                 fade out
//   music.setVolume(0..1)        music.duck()   turn it down for a moment (winning and crashing do this by themselves)
//   music.pause(bool)            hold it while the game is paused
//   music.lift(0 | 1 | 2)        a bit quicker: the train is running / the last seconds of a Rush
//   music.hush(bool)             very quiet: the microphone is listening
import { mulberry32 } from './level.js';
import { musicOut, noiseBuffer, setMusicVolume, duckMusic } from './audio.js';

const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  harmonic: [0, 2, 3, 5, 7, 8, 11], // minor with a mischievous raised seventh
  lydian: [0, 2, 4, 6, 7, 9, 11],   // major, but floating
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
};
// Pentatonic tunes leave out the fourth and the seventh.
const PENTA = new Set([0, 1, 2, 4, 5]);

// A tune: one string a bar, one mark for every half beat. A number is a step of the scale (0 = the key note, 7 = an
// octave up), '.' holds the note, '_' is silence. chords: the scale step each bar's chord stands on.
// lead / comp: instruments (VOICES below). style: how the chords are played. perc: the drums.
const tune = (s) => s.split('|').map((b) => b.trim().split(/\s+/));
export const MOODS = {
  title: {
    bpm: 104, scale: 'major', root: 60, lead: 'pluck', comp: 'soft', style: 'oompah', perc: 'train',
    chords: [0, 3, 0, 4, 0, 3, 4, 0], bridge: [5, 3, 0, 4, 5, 3, 4, 0],
    tune: tune('4 2 4 . 7 . 4 . | 5 . 5 7 5 . . . | 4 2 4 . 2 . 0 . | 1 . 2 1 4 . _ . | 4 2 4 . 7 . 4 . | 5 . 7 8 7 . 5 . | 4 . 6 5 4 3 1 . | 0 . . . . . _ .'),
  },
  rush: {
    bpm: 122, scale: 'major', root: 62, lead: 'pluck', comp: 'soft', style: 'oompah', perc: 'train',
    chords: [0, 0, 3, 4, 0, 5, 4, 0], bridge: [3, 4, 0, 5, 3, 4, 4, 4],
    tune: tune('0 2 4 2 0 2 4 . | 7 . 4 . 2 . . . | 3 5 7 5 3 5 7 . | 6 . 4 . 1 . _ . | 0 2 4 2 0 2 4 . | 5 . 7 . 9 . . . | 8 6 4 6 8 . 6 . | 7 . . . _ . _ .'),
  },
  meadow: {
    bpm: 96, scale: 'major', root: 67, lead: 'pluck', comp: 'soft', style: 'arp', perc: 'soft',
    chords: [0, 3, 0, 4, 5, 3, 4, 0], bridge: [3, 0, 3, 0, 1, 5, 4, 4],
    tune: tune('4 . 2 4 5 . 4 . | 3 . 5 . 3 . . . | 2 . 4 2 0 . 2 . | 1 . . . 4 . _ . | 5 . 7 5 4 . 2 . | 3 . 5 3 2 . 0 . | 1 . 2 3 4 . 1 . | 0 . . . . . _ .'),
  },
  autumn: {
    bpm: 84, scale: 'major', root: 65, swing: 0.12, lead: 'flute', comp: 'soft', style: 'oompah', perc: 'soft',
    chords: [0, 5, 3, 4, 0, 5, 4, 0], bridge: [1, 4, 0, 5, 1, 4, 0, 0],
    tune: tune('2 . 4 . 2 . 0 . | 5 . 4 . 2 . . . | 3 . 5 . 4 . 3 . | 1 . 2 . 4 . . . | 2 . 4 . 7 . 4 . | 5 . 7 . 5 . 2 . | 4 . 3 . 1 . 2 . | 0 . . . . . _ .'),
  },
  snow: {
    bpm: 80, scale: 'major', root: 74, lead: 'bell', comp: 'glass', style: 'arp', perc: 'sleigh', bass: 0.6,
    chords: [0, 4, 5, 3, 0, 4, 3, 0], bridge: [5, 2, 3, 0, 5, 2, 3, 4],
    tune: tune('4 . . . 7 . . . | 6 . . . 4 . . . | 5 . 7 . 9 . 7 . | 5 . . . . . _ . | 4 . . . 7 . 9 . | 8 . . . 6 . . . | 5 . 7 . 5 . 3 . | 4 . . . 2 . _ .'),
  },
  desert: {
    bpm: 92, scale: 'mixolydian', root: 64, lead: 'twang', comp: 'pluck', style: 'strum', perc: 'wood',
    chords: [0, 6, 3, 0, 0, 6, 3, 0], bridge: [3, 3, 0, 0, 6, 6, 3, 0],
    tune: tune('0 . 2 4 . 4 2 . | 3 . 1 . -1 . . . | 3 . 5 3 . 3 1 . | 2 . 0 . . . _ . | 4 . 4 5 . 4 2 . | 3 . 3 4 . 3 1 . | 3 . 5 . 3 . 1 . | 0 . . . . . _ .'),
  },
  quarry: {
    bpm: 100, scale: 'major', root: 60, lead: 'pluck', comp: 'soft', style: 'oompah', perc: 'wood',
    chords: [0, 0, 3, 0, 4, 3, 0, 0], bridge: [3, 3, 0, 0, 4, 4, 0, 4],
    tune: tune('0 . 0 2 4 . 2 . | 0 . 0 2 4 . . . | 5 . 5 4 3 . 5 . | 4 . 2 . 0 . _ . | 4 . 4 6 8 . 6 . | 5 . 3 . 5 . . . | 4 . 2 4 2 . 1 . | 0 . . . _ . _ .'),
  },
  volcano: {
    bpm: 88, scale: 'minor', root: 57, lead: 'flute', comp: 'pluck', style: 'arp', perc: 'tom',
    chords: [0, 5, 6, 0, 3, 0, 6, 0], bridge: [5, 6, 0, 0, 5, 6, 3, 6],
    tune: tune('0 . 2 . 4 . 2 . | 5 . 4 . 2 . . . | 1 . 3 . 6 . 3 . | 2 . . . 0 . _ . | 3 . 5 . 7 . 5 . | 4 . 2 . 4 . . . | 3 . 1 . 3 . 1 . | 0 . . . . . _ .'),
  },
  city: {
    bpm: 108, scale: 'major', root: 65, swing: 0.14, lead: 'pluck', comp: 'soft', style: 'strum', perc: 'brush',
    chords: [0, 5, 1, 4, 0, 5, 4, 0], bridge: [2, 5, 1, 4, 2, 5, 4, 4],
    tune: tune('4 . 5 4 . 2 . . | 0 . 2 4 . 2 . . | 3 . 5 3 . 1 . . | 4 . . 3 1 . _ . | 4 . 5 7 . 4 . . | 5 . 7 5 . 4 . . | 4 . 3 1 . 6 . . | 7 . . . . . _ .'),
  },
  mountain: {
    bpm: 76, scale: 'major', root: 69, lead: 'flute', comp: 'soft', style: 'arp', perc: 'none', pad: 1.2,
    chords: [0, 3, 5, 4, 0, 3, 4, 0], bridge: [5, 3, 0, 4, 5, 3, 4, 4],
    tune: tune('0 . 1 . 2 . 4 . | 5 . . . 4 . . . | 7 . 5 . 4 . 2 . | 1 . . . . . _ . | 0 . 1 . 2 . 4 . | 5 . 7 . 8 . 7 . | 6 . 4 . 1 . 1 . | 0 . . . . . _ .'),
  },
  candy: {
    bpm: 116, scale: 'major', root: 72, lead: 'box', comp: 'pluck', style: 'oompah', perc: 'soft',
    chords: [0, 4, 5, 3, 0, 4, 3, 0], bridge: [3, 0, 3, 0, 1, 4, 5, 4],
    tune: tune('0 2 4 2 7 . 4 . | 6 4 1 4 6 . 4 . | 5 7 5 4 2 . 5 . | 3 5 3 5 7 . _ . | 0 2 4 2 7 . 9 . | 8 6 4 6 8 . 6 . | 5 3 5 7 5 . 3 . | 4 2 0 . . . _ .'),
  },
  reef: {
    bpm: 72, scale: 'lydian', root: 65, lead: 'bell', comp: 'glass', style: 'arp', perc: 'bubble', pad: 1.2,
    chords: [0, 1, 0, 1, 5, 1, 4, 0], bridge: [5, 1, 5, 1, 4, 4, 1, 1],
    tune: tune('4 . 2 . 4 . 7 . | 5 . 3 . 1 . . . | 4 . 2 . 0 . 2 . | 3 . . . 1 . _ . | 5 . 7 . 9 . 7 . | 8 . 5 . 3 . . . | 4 . 6 . 4 . 1 . | 0 . . . . . _ .'),
  },
  space: {
    bpm: 66, scale: 'lydian', root: 69, lead: 'glass', comp: 'glass', style: 'drift', perc: 'none', pad: 1.7,
    chords: [0, 1, 4, 1, 0, 1, 4, 0], bridge: [5, 5, 1, 1, 5, 5, 4, 4],
    tune: tune('4 . . . . . 7 . | 8 . . . . . . . | 6 . . . . . 4 . | 5 . . . . . _ . | 4 . . . . . 7 . | 8 . . . 5 . . . | 6 . . . 4 . . . | 4 . . . . . _ .'),
  },
  garden: {
    bpm: 78, scale: 'major', root: 62, penta: true, lead: 'flute', comp: 'zither', style: 'arp', perc: 'none',
    chords: [0, 5, 3, 4, 0, 5, 4, 0], bridge: [5, 5, 1, 4, 5, 3, 4, 4],
    tune: tune('4 . 5 4 2 . . . | 2 . 1 2 0 . . . | 5 . 7 5 4 . 5 . | 1 . 2 . 1 . _ . | 4 . 5 7 9 . 7 . | 5 . 7 5 2 . . . | 4 . 2 . 1 . 4 . | 0 . . . . . _ .'),
  },
  toy: {
    bpm: 106, scale: 'major', root: 72, lead: 'box', comp: 'box', style: 'oompah', perc: 'none', bass: 0.7,
    chords: [0, 3, 0, 4, 0, 3, 4, 0], bridge: [5, 2, 3, 0, 5, 2, 4, 4],
    tune: tune('7 . 4 . 5 4 2 . | 3 . 5 . 7 . . . | 4 . 2 . 3 2 0 . | 1 . 4 . 6 . _ . | 7 . 4 . 5 4 2 . | 3 . 5 . 8 . 7 . | 6 . 8 . 6 4 1 . | 0 . . . 7 . _ .'),
  },
  dino: {
    bpm: 84, scale: 'major', root: 60, lead: 'twang', comp: 'soft', style: 'oompah', perc: 'tom', bass: 1.3,
    chords: [0, 0, 3, 0, 5, 3, 4, 0], bridge: [3, 0, 3, 0, 5, 5, 4, 4],
    tune: tune('0 . _ 0 2 . 4 . | 2 . 0 . _ . _ . | 3 . _ 3 5 . 7 . | 4 . 2 . _ . _ . | 5 . _ 5 7 . 5 . | 3 . 5 . 3 . . . | 1 . 2 3 4 . 6 . | 7 . . . _ . _ .'),
  },
  harbour: {
    bpm: 98, scale: 'major', root: 67, penta: true, lead: 'zither', comp: 'pluck', style: 'strum', perc: 'wood',
    chords: [0, 5, 1, 4, 0, 3, 4, 0], bridge: [5, 5, 3, 0, 5, 1, 4, 4],
    tune: tune('2 . 4 5 4 . 2 . | 0 . 1 2 0 . . . | 1 . 2 4 5 . 4 . | 4 . 2 . 1 . _ . | 2 . 4 5 7 . 5 . | 5 . 7 5 4 . 5 . | 4 . 2 1 4 . 1 . | 0 . . . . . _ .'),
  },
  fair: {
    bpm: 168, beats: 3, scale: 'major', root: 60, lead: 'box', comp: 'pluck', style: 'oompah', perc: 'waltz',
    chords: [0, 0, 4, 4, 1, 4, 0, 0], bridge: [3, 3, 0, 0, 1, 1, 4, 4],
    tune: tune('4 . 5 4 2 4 | 7 . 7 . _ . | 6 . 7 6 4 6 | 8 . 8 . _ . | 5 6 5 3 1 3 | 4 . 6 . 8 . | 7 . 4 . 2 . | 0 . . . _ .'),
  },
  spooky: {
    bpm: 132, beats: 3, scale: 'harmonic', root: 64, lead: 'pluck', comp: 'box', style: 'oompah', perc: 'waltz',
    chords: [0, 0, 4, 0, 3, 0, 4, 0], bridge: [3, 3, 0, 0, 5, 3, 4, 4],
    tune: tune('4 . 2 . 0 . | 4 . 5 4 2 . | 6 . 8 . 6 . | 7 . 4 . _ . | 5 . 3 . 5 . | 4 . 2 . 4 . | 1 . 3 . -1 . | 0 . . . _ .'),
  },
};

/** The mood of a scene: its world's music, slower and softer in the evening and at night. */
export function moodOf(scene) {
  const { theme = 'title', tod = 'day' } = typeof scene === 'string' ? { theme: scene } : scene || {};
  const id = Object.hasOwn(MOODS, theme) ? theme : 'title';
  const m = { beats: 4, swing: 0, pad: 1, bass: 1, bright: 1, penta: false, ...MOODS[id], id, tod };
  if (tod === 'sunset') return { ...m, bpm: m.bpm * 0.94, pad: m.pad * 1.15, bright: 0.75 };
  // at night: a lullaby. No drums, and the tune on bells
  if (tod === 'night') return { ...m, bpm: m.bpm * 0.86, pad: m.pad * 1.3, bright: 0.55, perc: 'none', lead: { pluck: 'bell', twang: 'soft', box: 'box', flute: 'flute' }[m.lead] || m.lead };
  return m;
}

const mod = (a, n) => ((a % n) + n) % n;
/** Scale step → MIDI note (69 = A4). */
export const noteOf = (mood, step) => mood.root + SCALES[mood.scale][mod(step, 7)] + 12 * Math.floor(step / 7);
export const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
/** Is this scale step part of the chord standing on step `chord`? */
export const inChord = (step, chord) => [0, 2, 4].includes(mod(step - chord, 7));
const near = (step, ok) => { for (let k = 0; k < 7; k++) { if (ok(step - k)) return step - k; if (ok(step + k)) return step + k; } return step; };

/** A bar of marks → [{ at, dur, step }] in beats. */
export function readBar(marks) {
  const out = [];
  let cur = null;
  marks.forEach((m, i) => {
    if (m === '.') { if (cur) cur.dur += 0.5; return; }
    cur = m === '_' ? null : { at: i / 2, dur: 0.5, step: Number(m) };
    if (cur) out.push(cur);
  });
  return out;
}

// One round of the music. 'rest' and 'intro' have no tune: a breather for the ears.
const FORM = [['intro', 4], ['A', 8], ['A2', 8], ['rest', 4], ['B', 8], ['A3', 8], ['rest', 4]];

/**
 * Section n (0, 1, 2 ...) of a mood, always the same for the same n:
 * { name, bars, beats, events: [{ at, dur, midi, vel, part }] } sorted by time, in beats from the section's start.
 * part: lead, comp, bass, pad, or a drum (kick, tom, shake, wood, bell, drop).
 */
export function compose(mood, n) {
  const [name, bars] = FORM[n % FORM.length];
  const round = Math.floor(n / FORM.length);
  const rnd = mulberry32((n + 1) * 7919 + mood.root * 131 + mood.id.length * 17);
  const B = mood.beats, half = B * 2;
  const events = [];
  const add = (part, at, dur, midi, vel) => events.push({ part, at: at % 1 === 0.5 ? at + mood.swing : at, dur, midi, vel });
  const chords = (name === 'B' ? mood.bridge : mood.chords);
  const sung = name[0] === 'A' || name === 'B';

  // ---- the tune ----
  if (sung) {
    let last = 4;
    for (let b = 0; b < bars; b++) {
      const chord = chords[b], src = readBar(mood.tune[b]), end = b === bars - 1;
      src.forEach((q, i) => {
        let step = q.step;
        const strong = q.at % 2 === 0 && (B === 4 || q.at === 0);
        if (name === 'B') {
          // the bridge: the tune's own rhythm, wandering over other chords
          const want = last + Math.round((rnd() - 0.5) * 4) + (last > 7 ? -1 : last < 2 ? 1 : 0);
          step = strong || end ? near(want, (s) => inChord(s, chord) && (!mood.penta || PENTA.has(mod(s, 7)))) : near(want === last ? want + 1 : want, (s) => !mood.penta || PENTA.has(mod(s, 7)));
          step = step > 10 ? step - 7 : step < -2 ? step + 7 : step;
        } else if (name !== 'A' && !strong && !end && rnd() < 0.3) {
          // when the tune comes back, a few of its passing notes are left out or changed
          if (rnd() < 0.5) return;
          step = near(last + (rnd() < 0.5 ? -1 : 1), (s) => !mood.penta || PENTA.has(mod(s, 7)));
        }
        last = step;
        const up = name === 'A3' && round % 2 === 1 && mood.root < 67 ? 12 : 0; // every other round the last time is an octave up
        add('lead', b * B + q.at, q.dur, noteOf(mood, step) + up, (strong ? 0.9 : 0.72) + rnd() * 0.1 - (i ? 0 : 0.02));
      });
    }
  }

  // ---- chords and bass, an octave or so below ----
  const low = mood.root >= 69 ? 24 : 12;
  for (let b = 0; b < bars; b++) {
    const c = chords[b % chords.length], at = b * B;
    // fold the chord under the key note, so the bass never leaps far
    const base = c > 3 ? c - 7 : c;
    const tones = [0, 2, 4].map((k) => noteOf(mood, base + k + (base < -1 ? 7 : 0)) - low);
    for (const m of tones) add('pad', at, B, m, 0.5 * mood.pad);
    const deep = (step) => { const m = noteOf(mood, step) - low - 12; return m < 38 ? m + 12 : m > 52 ? m - 12 : m; }; // where a phone's speaker still has something to say
    const bass = deep(base);
    if (mood.style === 'drift') { add('bass', at, B, bass, 0.5 * mood.bass); }
    else if (mood.style === 'oompah') {
      add('bass', at, 0.9, bass, 0.8 * mood.bass);
      if (B === 4) add('bass', at + 2, 0.9, deep(base + 4), 0.62 * mood.bass);
      if (name !== 'intro' || b >= 2) for (const k of B === 4 ? [1, 3] : [1, 2]) for (const m of tones) add('comp', at + k, 0.45, m, 0.34);
    } else {
      add('bass', at, 1.8, bass, 0.75 * mood.bass);
      if (rnd() < 0.7) add('bass', at + 2.5, 1, bass, 0.5 * mood.bass);
    }
    if (mood.style === 'strum') {
      for (const k of [1, 2.5]) tones.forEach((m, i) => { if (k === 1 || i || sung) events.push({ part: 'comp', at: at + k + (k % 1 ? mood.swing : 0) + i * 0.03, dur: 0.6, midi: m, vel: 0.33 }); });
    }
    if (mood.style === 'arp' || (mood.style === 'drift' && !sung)) {
      const run = [tones[0], tones[1], tones[2], tones[1] + 12, tones[2], tones[1]];
      const every = mood.style === 'drift' ? 2 : 1; // half beats between the notes
      for (let k = name === 'intro' ? 2 : 0; k < half; k += every) if (k % 2 === 0 || rnd() < 0.75) add('comp', at + k / 2, 0.8, run[k % run.length], k % 4 === 0 ? 0.4 : 0.28);
    }
    if (mood.style === 'drift' && sung && b % 2) add('comp', at + B - 1, 1.5, tones[2] + 12, 0.3);
    drums(mood, name, b, at, add, rnd);
  }
  events.sort((a, b) => a.at - b.at);
  return { name, bars, beats: bars * B, events };
}

function drums(mood, name, b, at, add, rnd) {
  const quiet = name === 'rest' || name === 'intro' ? 0.6 : 1;
  const hit = (part, k, v) => add(part, at + k, 0.1, 0, v * quiet);
  switch (mood.perc) {
    case 'train': // chuffa-chuffa
      for (let k = 0; k < 8; k++) hit('shake', k / 2, k % 4 === 0 ? 0.55 : k % 2 ? 0.2 : 0.34);
      if (quiet === 1) { hit('kick', 0, 0.55); hit('kick', 2, 0.4); }
      break;
    case 'soft':
      hit('kick', 0, 0.5);
      for (const k of [0.5, 1.5, 2.5, 3.5]) hit('shake', k, 0.22);
      break;
    case 'brush':
      hit('kick', 0, 0.45);
      for (const [k, v] of [[1, 0.42], [1.5, 0.18], [3, 0.42], [3.5, 0.18]]) hit('shake', k, v);
      break;
    case 'wood':
      hit('kick', 0, 0.45);
      hit('wood', 1.5, 0.3); hit('wood', 3, 0.4);
      if (rnd() < 0.4) hit('wood', 3.5, 0.24);
      break;
    case 'tom':
      hit('tom', 0, 0.7); hit('tom', 1.5, 0.35); hit('tom', 2, 0.5);
      if (b % 4 === 3) hit('tom', 3.5, 0.4);
      break;
    case 'sleigh':
      for (let k = 0; k < 4; k++) hit('bell', k, k % 2 ? 0.16 : 0.26);
      break;
    case 'bubble':
      if (rnd() < 0.6) hit('drop', Math.floor(rnd() * 6) / 2 + 0.5, 0.3);
      break;
    case 'waltz':
      hit('kick', 0, 0.45); hit('wood', 1, 0.2); hit('wood', 2, 0.24);
      if (b % 4 === 3) hit('wood', 2.5, 0.2);
      break;
    default:
  }
}

/** How much faster the music goes: 1 while the train runs, 2 in the last seconds of a Rush. */
export const LIFT = [1, 1.07, 1.2];

// ---------------------------------------------------------------- playing it
// Instruments: partials [wave, × frequency, level], attack and how long a note rings on after its time (seconds).
const VOICES = {
  pluck: { parts: [['triangle', 1, 0.9], ['sine', 2, 0.22]], attack: 0.004, ring: 0.55, level: 0.34 },
  soft: { parts: [['sine', 1, 1], ['triangle', 1, 0.25]], attack: 0.015, ring: 0.4, level: 0.34 },
  twang: { parts: [['triangle', 1, 0.8], ['sawtooth', 1, 0.13], ['sine', 3, 0.1]], attack: 0.004, ring: 0.5, level: 0.32 },
  zither: { parts: [['triangle', 1, 0.75], ['sawtooth', 1, 0.09], ['sine', 2, 0.3], ['sine', 4, 0.06]], attack: 0.003, ring: 0.9, level: 0.32, bend: 1.012 },
  bell: { parts: [['sine', 1, 0.85], ['sine', 2.76, 0.16], ['sine', 5.4, 0.05]], attack: 0.004, ring: 1.4, level: 0.24 },
  box: { parts: [['sine', 1, 0.8], ['sine', 3, 0.16], ['triangle', 2, 0.1]], attack: 0.003, ring: 0.8, level: 0.25 },
  glass: { parts: [['sine', 1, 0.8], ['sine', 2, 0.2]], attack: 0.12, ring: 1.8, level: 0.24 },
  flute: { parts: [['sine', 1, 0.9], ['triangle', 2, 0.1]], attack: 0.06, ring: 0.18, level: 0.26, hold: true, vibrato: true },
};
const BASS = { parts: [['triangle', 1, 0.9], ['sine', 1, 0.4]], attack: 0.012, ring: 0.25, level: 0.34 };

/** One piece of music playing (two for a moment while one fades into the next). Works on any BaseAudioContext. */
export class Deck {
  constructor(ctx, out, scene) {
    this.ctx = ctx;
    this.mood = moodOf(scene);
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.gain.connect(out);
    // everything through one gentle filter, duller in the evening
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.frequency.value = 900 + 5200 * this.mood.bright;
    this.tone.Q.value = 0.3;
    this.tone.connect(this.gain);
    this.drum = ctx.createGain();
    this.drum.connect(this.gain);
    // a soft echo gives the tune some room
    this.send = ctx.createGain();
    this.send.gain.value = 0.22;
    this.echo = ctx.createDelay(1);
    this.echo.delayTime.value = Math.min(0.95, (60 / this.mood.bpm) * 0.75);
    this.back = ctx.createGain();
    this.back.gain.value = 0.3;
    this.send.connect(this.echo);
    this.echo.connect(this.back).connect(this.echo);
    this.echo.connect(this.tone);
    this.n = 0;                  // section being played
    this.sec = compose(this.mood, 0);
    this.i = 0;                  // next event in it
    this.beat = 0;               // where in the section `time` is
    this.time = ctx.currentTime + 0.1;
    this.speed = 1;              // tempo now ...
    this.want = 1;               // ... and where it is going
  }

  fade(to, sec) {
    const g = this.gain.gain, t = this.ctx.currentTime;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(to, t, sec / 3);
  }

  /** Put every note that starts before `until` (seconds, the context's clock) on the schedule. */
  schedule(until) {
    const now = this.ctx.currentTime;
    for (let guard = 0; guard < 400; guard++) {
      const e = this.sec.events[this.i];
      const at = e ? e.at : this.sec.beats;
      const spb = 60 / (this.mood.bpm * this.speed);
      let t = this.time + (at - this.beat) * spb;
      if (t < now) t = now + 0.05; // the page was hidden, paused or very busy: carry on from here, do not catch up
      if (t > until) return;
      if (at > this.beat) this.speed += (this.want - this.speed) * Math.min(1, (at - this.beat) * 0.35); // tempo changes over a few beats
      this.time = t;
      this.beat = at;
      if (e) { this.play(e, t, spb); this.i++; } else { this.sec = compose(this.mood, ++this.n); this.i = 0; this.beat = 0; }
    }
  }

  play(e, t, spb) {
    const { mood } = this;
    if (e.part === 'lead') this.voice(VOICES[mood.lead], e, t, spb, 1);
    else if (e.part === 'comp') this.voice(VOICES[mood.comp], e, t, spb, 0.8);
    else if (e.part === 'bass') this.voice(BASS, e, t, spb, 0);
    else if (e.part === 'pad') this.pad(e, t, spb);
    else this.hit(e.part, e.vel, t);
  }

  voice(v, e, t, spb, wet) {
    const c = this.ctx, f = hz(e.midi), len = e.dur * spb;
    const peak = v.level * e.vel * Math.min(1, (520 / f) ** 0.35); // high notes sound louder: even them out
    const g = c.createGain(), end = t + (v.hold ? len : Math.min(len, 0.25)) + v.ring;
    g.gain.value = 0;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + v.attack);
    if (v.hold) g.gain.setTargetAtTime(0, Math.max(t + v.attack, t + len - 0.05), v.ring / 3);
    else g.gain.setTargetAtTime(0, t + v.attack, (end - t) / 4.5);
    g.connect(this.tone);
    if (wet) g.connect(this.send);
    const nodes = [g];
    let lfo = null;
    if (v.vibrato && len > 0.5) {
      lfo = c.createOscillator();
      const d = c.createGain();
      lfo.frequency.value = 5;
      d.gain.setValueAtTime(0, t);
      d.gain.linearRampToValueAtTime(f * 0.006, t + 0.5);
      lfo.connect(d);
      nodes.push(lfo, d);
      lfo.start(t); lfo.stop(end);
    }
    v.parts.forEach(([type, mult, level], i) => {
      const o = c.createOscillator();
      o.type = type;
      o.frequency.setValueAtTime(f * mult * (v.bend || 1), t);
      if (v.bend) o.frequency.exponentialRampToValueAtTime(f * mult, t + 0.05); // a plucked string settles down to its note
      if (lfo) nodes[2].connect(o.frequency);
      const pg = c.createGain();
      pg.gain.value = level;
      o.connect(pg).connect(g);
      nodes.push(o, pg);
      o.start(t); o.stop(end);
      if (!i) o.onended = () => { for (const n of nodes) n.disconnect(); };
    });
  }

  pad(e, t, spb) {
    const c = this.ctx, len = e.dur * spb, f = hz(e.midi), end = t + len + 0.9;
    const g = c.createGain();
    g.gain.value = 0;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.075 * e.vel, t + Math.min(0.7, len * 0.4));
    g.gain.setTargetAtTime(0, t + len, 0.25);
    g.connect(this.tone);
    const os = [-4, 4].map((cents) => {
      const o = c.createOscillator();
      o.type = 'triangle';
      o.frequency.value = f;
      o.detune.value = cents;
      o.connect(g);
      o.start(t); o.stop(end);
      return o;
    });
    os[0].onended = () => { for (const n of [...os, g]) n.disconnect(); };
  }

  hit(part, vel, t) {
    const c = this.ctx, g = c.createGain();
    g.gain.value = 0; // a gain starts at 1: rounding could let the first sample of noise through at full level, a click
    g.connect(this.drum);
    const down = (peak, sec) => { g.gain.setValueAtTime(peak * vel, t); g.gain.exponentialRampToValueAtTime(0.0001, t + sec); };
    let src;
    const nodes = [g];
    if (part === 'shake' || part === 'bell') {
      src = c.createBufferSource();
      src.buffer = noiseBuffer(c);
      const f = c.createBiquadFilter();
      f.type = part === 'bell' ? 'bandpass' : 'highpass';
      f.frequency.value = part === 'bell' ? 7800 : 5200;
      f.Q.value = part === 'bell' ? 6 : 0.5;
      src.connect(f).connect(g);
      nodes.push(f);
      down(part === 'bell' ? 0.3 : 0.1, part === 'bell' ? 0.12 : 0.06);
      src.start(t, (t * 7.3) % 1.2, 0.2);
    } else {
      const [f0, f1, sec, level, type] = { kick: [120, 48, 0.16, 0.4, 'sine'], tom: [150, 78, 0.26, 0.34, 'sine'], wood: [980, 820, 0.07, 0.16, 'triangle'], drop: [420, 1250, 0.12, 0.12, 'sine'] }[part];
      src = c.createOscillator();
      src.type = type;
      src.frequency.setValueAtTime(f0, t);
      src.frequency.exponentialRampToValueAtTime(f1, t + sec);
      src.connect(g);
      down(level, sec);
      src.start(t); src.stop(t + sec + 0.03);
    }
    nodes.push(src);
    src.onended = () => { for (const n of nodes) n.disconnect(); };
  }

  /** Cut every wire (the echo's loop would otherwise keep itself alive). */
  dispose() { for (const n of [this.echo, this.back, this.send, this.tone, this.drum, this.gain]) n.disconnect(); }
}

const AHEAD = 0.6;   // seconds of music scheduled in advance: a slow frame must not make a hole in it
const TICK = 150;    // ms between looks at the clock
let want = null;     // the scene that should be playing
let deck = null, timer = 0;
let paused = false, hushed = false;
let speed = 1;

const keyOf = (s) => (s ? moodOf(s).id + '/' + (moodOf(s).tod) : '');
const level = () => (paused ? 0 : hushed ? 0.22 : 1);

function retire(d, sec) {
  d.fade(0, sec);
  setTimeout(() => d.dispose(), sec * 1000 + 1500);
}
function pump() {
  const o = musicOut();
  if (!o) return; // sound is off, no tap yet, or the page is hidden: try again on the next tick
  if (deck && (deck.key !== keyOf(want) || deck.ctx !== o.ctx)) { retire(deck, 1.2); deck = null; }
  if (paused) return;
  if (!deck) {
    deck = new Deck(o.ctx, o.out, want);
    deck.key = keyOf(want);
    deck.want = deck.speed = speed;
    deck.time += 0.35;   // let the old music go first
    deck.fade(level(), 2);
  }
  deck.schedule(o.ctx.currentTime + AHEAD);
}

export const music = {
  /** scene: { theme, tod } (a world and a time of day) or 'title' / 'rush'. */
  play(scene) {
    if (want && keyOf(scene) === keyOf(want)) return;
    want = scene;
    if (!timer) timer = setInterval(pump, TICK);
    pump();
  },
  stop() {
    want = null;
    clearInterval(timer);
    timer = 0;
    if (deck) { retire(deck, 0.8); deck = null; }
  },
  setVolume: setMusicVolume,
  duck: duckMusic,
  pause(on) {
    if (on === paused) return;
    paused = !!on;
    deck?.fade(level(), paused ? 0.3 : 1);
  },
  lift(k = 0) {
    speed = LIFT[k] || 1;
    if (deck) deck.want = speed;
  },
  hush(on) {
    if (on === hushed) return;
    hushed = !!on;
    deck?.fade(level(), 0.4);
  },
  /** For tests: what is playing now. */
  get state() { return { scene: want && keyOf(want), playing: !!deck && !paused, section: deck?.sec.name || '', paused, speed }; },
};
