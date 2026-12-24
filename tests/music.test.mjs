// The music's pure parts: moods and compose() (no Web Audio needed).
import test from 'node:test';
import assert from 'node:assert/strict';
import { MOODS, moodOf, compose, readBar, noteOf, inChord, hz, Deck, music } from '../public/js/music.js';
import { WORLDS } from '../public/js/level.js';

const TODS = ['day', 'sunset', 'night'];
const everyMood = Object.keys(MOODS).flatMap((theme) => TODS.map((tod) => moodOf({ theme, tod })));

test('every world has its own mood, and an unknown one gets the title tune', () => {
  for (const w of WORLDS) assert.ok(MOODS[w.theme], w.theme);
  assert.equal(new Set(Object.values(MOODS).map((m) => JSON.stringify(m.tune))).size, Object.keys(MOODS).length, 'no two worlds share a tune');
  assert.equal(moodOf('constructor').id, 'title');
  assert.equal(moodOf(null).id, 'title');
  assert.ok(moodOf({ theme: 'snow', tod: 'night' }).bpm < moodOf({ theme: 'snow', tod: 'day' }).bpm, 'slower at night');
  assert.equal(moodOf('spooky').beats, 3, 'Spooky Hollow is a waltz');
});

test('tunes: eight full bars, singable range, chord notes on the first beat of a bar', () => {
  for (const [id, raw] of Object.entries(MOODS)) {
    const m = moodOf(id);
    assert.equal(raw.tune.length, 8, id);
    assert.equal(raw.chords.length, 8, id);
    assert.equal(raw.bridge.length, 8, id);
    raw.tune.forEach((bar, b) => {
      assert.equal(bar.length, m.beats * 2, `${id} bar ${b + 1}`);
      const notes = readBar(bar);
      assert.ok(inChord(notes[0].step, raw.chords[b]), `${id} bar ${b + 1}: ${notes[0].step} is not in chord ${raw.chords[b]}`);
      for (const n of notes) {
        assert.ok(n.step >= -2 && n.step <= 10, `${id} bar ${b + 1}: ${n.step}`);
        if (m.penta) assert.ok([0, 1, 2, 4, 5].includes(((n.step % 7) + 7) % 7), `${id} bar ${b + 1}: ${n.step} is not pentatonic`);
      }
    });
    assert.ok(inChord(readBar(raw.tune[7])[0].step, 0), `${id} comes home`);
  }
});

test('compose: sorted events inside the section, sane pitches and levels, the same every time', () => {
  for (const m of everyMood) for (let n = 0; n < 14; n++) {
    const s = compose(m, n), at = `${m.id}/${m.tod} section ${n}`;
    assert.deepEqual(compose(m, n), s, at);
    assert.equal(s.beats, s.bars * m.beats);
    let last = 0;
    for (const e of s.events) {
      assert.ok(e.at >= last && e.at < s.beats, `${at}: ${e.part} at ${e.at}`);
      last = e.at;
      assert.ok(e.dur > 0 && e.vel > 0 && e.vel <= 1.2, at);
      if (e.midi) assert.ok(e.midi >= 34 && e.midi <= 98, `${at}: ${e.part} plays ${e.midi}`);
    }
    // calm: never a wall of notes, on average fewer than nine a beat even counting drums and three-note chords
    assert.ok(s.events.length / s.beats < 9, `${at}: ${s.events.length / s.beats} notes a beat`);
    assert.equal(s.events.some((e) => e.part === 'lead'), s.name[0] === 'A' || s.name === 'B', at);
    // the tune is one voice: no two of its notes start together
    const lead = s.events.filter((e) => e.part === 'lead');
    assert.equal(new Set(lead.map((e) => e.at)).size, lead.length, at);
    if (m.tod === 'night') assert.ok(!s.events.some((e) => ['kick', 'shake', 'wood', 'tom'].includes(e.part)), 'no drums at night');
  }
});

test('the music does not simply repeat: the tune is the same, the rounds are not', () => {
  const m = moodOf('meadow'), lead = (n) => JSON.stringify(compose(m, n).events.filter((e) => e.part === 'lead').map((e) => [e.at, e.midi]));
  assert.equal(lead(1), lead(8), 'the first time through is the plain tune');
  const others = [2, 4, 5, 9, 11, 12, 16, 18, 19].map(lead);
  assert.equal(new Set(others).size, others.length);
});

test('every note belongs to the scale of its mood', () => {
  for (const id of Object.keys(MOODS)) {
    const m = moodOf(id), ok = new Set([0, 1, 2, 3, 4, 5, 6].map((d) => noteOf(m, d) % 12));
    for (let n = 0; n < 7; n++) for (const e of compose(m, n).events) if (e.midi) assert.ok(ok.has(e.midi % 12), `${id}: ${e.midi}`);
  }
  assert.equal(Math.round(hz(69)), 440);
});

// ---- a pretend AudioContext: does the player keep time, stay ahead and clean up? ----
class Param { constructor() { this.value = 0; } setValueAtTime() { return this; } linearRampToValueAtTime() { return this; } exponentialRampToValueAtTime(v) { assert.ok(v > 0); return this; } setTargetAtTime() { return this; } cancelScheduledValues() { return this; } }
class Ctx {
  constructor() { this.currentTime = 0; this.sampleRate = 8000; this.wires = 0; this.starts = []; this.sources = []; }
  node(x = {}) { const c = this; let n = 0; return Object.assign({ connect(to) { n++; c.wires++; return to; }, disconnect() { c.wires -= n; n = 0; } }, x); }
  source(x) { const c = this, s = this.node({ ...x, start(t) { assert.ok(t >= c.currentTime, 'never scheduled in the past'); c.starts.push(t); s.t0 = t; }, stop(t) { assert.ok(t > s.t0); s.end = t; } }); this.sources.push(s); return s; }
  createGain() { return this.node({ gain: new Param() }); }
  createBiquadFilter() { return this.node({ frequency: new Param(), Q: new Param() }); }
  createDelay() { return this.node({ delayTime: new Param() }); }
  createOscillator() { return this.source({ frequency: new Param(), detune: new Param() }); }
  createBufferSource() { return this.source({}); }
  createBuffer(ch, n, sampleRate) { return { sampleRate, getChannelData: () => new Float32Array(n) }; }
  /** Time passes: finished sources say so. */
  to(t) { this.currentTime = t; this.sources = this.sources.filter((s) => { if ((s.end ?? s.t0 + 0.2) > t) return true; s.onended?.(); return false; }); }
}

test('the player keeps time, catches its breath after a gap, and lets go of finished notes', () => {
  for (const id of ['title', 'space', 'garden', 'spooky', 'snow']) {
    const c = new Ctx(), out = c.node(), d = new Deck(c, out, { theme: id, tod: 'day' });
    const idle = c.wires;
    for (let t = 0; t < 90; t += 0.15) { c.to(t); d.schedule(t + 0.6); }
    const beats = c.starts.at(-1) * d.mood.bpm / 60;
    assert.ok(Math.abs(beats - 90.6 * d.mood.bpm / 60) < 12, `${id}: about ${Math.round(beats)} beats in 90 s`);
    // the page was away for a minute: no burst of late notes
    const before = c.starts.length;
    c.to(150); d.schedule(150.6);
    assert.ok(c.starts.length - before < 40, `${id}: ${c.starts.length - before} notes at once after a gap`);
    c.to(400);
    assert.equal(c.wires, idle, `${id}: every finished note is unplugged`);
    d.dispose();
    assert.equal(c.wires, 0, `${id}: nothing is left connected`);
  }
});

test('lifting the tempo is gradual', () => {
  const c = new Ctx(), d = new Deck(c, c.node(), 'title');
  for (let t = 0; t < 4; t += 0.15) { c.to(t); d.schedule(t + 0.6); }
  d.want = 1.2;
  c.to(4.2); d.schedule(4.8);
  assert.ok(d.speed > 1 && d.speed < 1.2);
  for (let t = 4.35; t < 20; t += 0.15) { c.to(t); d.schedule(t + 0.6); }
  assert.ok(Math.abs(d.speed - 1.2) < 0.01);
});

test('music.play without Web Audio (or before a tap) waits quietly', () => {
  music.play({ theme: 'harbour', tod: 'sunset' });
  assert.equal(music.state.scene, 'harbour/sunset');
  assert.equal(music.state.playing, false);
  music.stop();
  assert.equal(music.state.scene, null);
});
