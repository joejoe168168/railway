// The voice help must only advertise commands the parser accepts (review P3.5).
// The parser (public/js/voice.js) emits directions (S/L/R), GO, UNDO and CLEAR only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parsePhrase } from '../public/js/voice.js';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const main = readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');

const SUPPORTED = new Set(['S', 'L', 'R', 'GO', 'UNDO', 'CLEAR']);
const parse = (phrase) => {
  const { dirs, controls } = parsePhrase(phrase, { final: true });
  return [...dirs, ...controls];
};

/** The help card whose heading starts with the given text. */
function helpCard(title) {
  const m = html.match(new RegExp(`<h3>${title}</h3><p>([\\s\\S]*?)</p>`));
  assert.ok(m, `help card ${title} exists`);
  return m[1];
}
/** Every “quoted” phrase inside <i>…</i> (the help's voice-command markup). */
function quotedPhrases(fragment) {
  const out = [];
  for (const [, inner] of fragment.matchAll(/<i>([\s\S]*?)<\/i>/g)) {
    for (const [, q] of inner.matchAll(/“([^”]+)”/g)) out.push(q);
  }
  return out;
}

test('the parser rejects hint, next and gadget names (so they must not be advertised)', () => {
  for (const word of ['hint', 'next', 'next level', 'periscope', 'x-ray', 'detector', 'freeze', 'rewind', '提示', '下一關']) {
    assert.deepEqual(parse(word), [], `${word} is not a voice command`);
  }
});

test('every voice command listed in the in-game help is accepted by the parser', () => {
  const card = helpCard('🎤 Voice');
  const phrases = quotedPhrases(card);
  assert.ok(phrases.length >= 4, `found voice phrases: ${phrases.join(' | ')}`);
  for (const phrase of phrases) {
    const cmds = parse(phrase);
    assert.ok(cmds.length > 0, `help advertises “${phrase}” but the parser ignores it`);
    for (const c of cmds) assert.ok(SUPPORTED.has(c), `“${phrase}” -> ${c}`);
  }
  // Each kind of supported command is actually documented.
  const all = new Set(phrases.flatMap(parse));
  for (const c of SUPPORTED) assert.ok(all.has(c), `help documents ${c}`);
});

test('the in-game help does not advertise hint, next or gadget names by voice', () => {
  const card = helpCard('🎤 Voice');
  for (const phrase of quotedPhrases(card)) assert.doesNotMatch(phrase, /\b(hint|next)\b/i);
  const gadgets = helpCard('🧰 Gadgets');
  assert.deepEqual(quotedPhrases(gadgets), [], 'gadget card has no spoken phrases');
  assert.doesNotMatch(gadgets, /\bsay\b/i, 'gadgets are not voice commands');
  for (const phrase of quotedPhrases(html)) assert.doesNotMatch(phrase, /\b(hint|next)\b/i, `index.html quotes “${phrase}”`);
});

test('“Say: …” prompts in the page and the voice bubble only use parser words', () => {
  const prompts = [...html.matchAll(/Say: “([^”]+)”/g), ...main.matchAll(/Say: “([^”]+)”/g)].map((m) => m[1]);
  assert.ok(prompts.length >= 2);
  for (const p of prompts) {
    for (const part of p.split(/[,…、\s]+/).filter(Boolean)) {
      const cmds = parse(part);
      assert.ok(cmds.length > 0 && cmds.every((c) => SUPPORTED.has(c)), `prompt word “${part}” is accepted`);
    }
  }
});

test('README voice command list matches the parser', () => {
  const section = readme.slice(readme.indexOf('### Voice commands'));
  const lines = section.split('\n').filter((l) => /^- (English|廣東話)/.test(l));
  assert.equal(lines.length, 2);
  for (const line of lines) {
    const words = [...line.matchAll(/\*([^*]+)\*/g)].flatMap((m) => m[1].split('/')).map((w) => w.trim()).filter(Boolean);
    assert.ok(words.length >= 6, line);
    for (const w of words) {
      const cmds = parse(w);
      assert.ok(cmds.length === 1 && SUPPORTED.has(cmds[0]), `README lists “${w}” -> ${cmds.join(',') || 'nothing'}`);
    }
    assert.doesNotMatch(line, /\bhint\b|\bnext\b|提示|下一關/);
  }
  assert.doesNotMatch(readme, /by saying the name/);
});
