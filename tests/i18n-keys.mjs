// Every English string a player can see, collected from the sources, for tests/i18n.test.mjs.
//   pageKeys(html)   the static words of index.html, cut up the way translatePage (i18n.js) does it
//   codeKeys(js)     t('...'), key('...'), and what showModal / toast translate by themselves: label: '...', toast('...')
//   dataKeys()       names and descriptions in the data modules (worlds, shop, missions, stickers, games)
//   serverKeys()     what the room server and the connection may say to a player
import { readFileSync } from 'node:fs';
import { WORLDS, DIFFICULTY, CHOICE_NAMES } from '../public/js/level.js';
import { PATTERN_SHOP, ENGINES, AVATARS, ADDONS, GADGETS, MISSIONS, STICKER_GROUPS, STICKERS } from '../public/js/progress.js';
import { ARCADE } from '../public/js/arcade.js';

export const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: '\u00a0' };
const plain = (s) => s.replace(/&(\w+);/g, (m, n) => ENTITY[n] ?? m);
const tidy = (s) => s.replace(/\s+/g, ' ').trim();
const wordy = (s) => /[A-Za-z]/.test(s.replace(/\{\w+\}/g, ''));

export function pageKeys(html) {
  const out = new Set();
  const add = (s) => { const k = tidy(s); if (wordy(k)) out.add(k); };
  let body = html.slice(html.indexOf('<body>') + 6).replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|svg)\b[\s\S]*?<\/\1>/g, '');
  body = body.slice(0, body.indexOf('<div id="loading"')); // the loading screen speaks before any module does (its own script)
  for (const [, v] of body.matchAll(/\s(?:title|aria-label|placeholder)="([^"]*)"/g)) add(plain(v));
  // a paragraph with only bold, italic, keys and line breaks in it is one sentence
  body = body.replace(/<p\b[^>]*>([\s\S]*?)<\/p>/g, (m, inner) => {
    const tags = [...inner.matchAll(/<(\w+)([^>]*)>/g)];
    if (!tags.length || tags.some(([, tag, attrs]) => !/^(b|i|kbd|br|small)$/.test(tag) || /\bid=/.test(attrs))) return m;
    add(inner);
    return '';
  });
  for (const part of body.split(/<[^>]*>/)) add(plain(part));
  return out;
}

const STR = String.raw`(?:'((?:\\.|[^'\\\n])*)'|"((?:\\.|[^"\\\n])*)")`;
const unquote = (a, b) => (a ?? b).replace(/\\n/g, '\n').replace(/\\(.)/g, '$1');
export function codeKeys(js) {
  const out = new Set();
  for (const m of js.matchAll(new RegExp(String.raw`(?<![\w.$])(?:t|key)\(${STR}`, 'g'))) out.add(unquote(m[1], m[2]));
  for (const m of js.matchAll(new RegExp(String.raw`(?<![\w.$])t\([^()'"]*(?:\([^()]*\))?[^()'"]*\? ${STR} : ${STR}`, 'g'))) { out.add(unquote(m[1], m[2])); out.add(unquote(m[3], m[4])); }
  for (const m of js.matchAll(new RegExp(String.raw`\blabel: ${STR}`, 'g'))) out.add(unquote(m[1], m[2]));
  // toast('Title', 'line') and toastFor(p, 'Title', 'line'): every string in the call that is not a class name
  for (const m of js.matchAll(/(?<![\w$])toast(?:For)?\(/g)) {
    let depth = 1, i = m.index + m[0].length;
    const from = i;
    for (; depth && i < js.length; i++) {
      const c = js[i];
      if (c === "'" || c === '"' || c === '`') { for (i++; js[i] !== c; i++) if (js[i] === '\\') i++; } else if (c === '(') depth++; else if (c === ')') depth--;
    }
    const args = js.slice(from, i - 1).replace(/`(?:\\.|[^`\\])*`|===? '\w+'/g, '');
    for (const s of args.matchAll(new RegExp(STR, 'g'))) { const k = unquote(s[1], s[2]); if (/[A-Za-z]{2}/.test(k) && !/^(good|bad|good main)$/.test(k)) out.add(k); }
  }
  out.delete('');
  return new Set([...out].filter(wordy));
}

export function dataKeys() {
  const out = new Set();
  const add = (...list) => { for (const s of list) if (s && wordy(s)) out.add(s); };
  for (const w of WORLDS) add(w.name, w.blurb, ...(w.intro || []));
  for (const d of Object.values(DIFFICULTY)) add(d.label);
  add(...Object.values(CHOICE_NAMES));
  for (const x of [...PATTERN_SHOP, ...ENGINES]) add(x.name, x.earn);
  for (const a of AVATARS) add(a.name, a.how);
  for (const x of [...ADDONS, ...GADGETS]) add(x.name, x.desc);
  for (const m of MISSIONS) add(m.text);
  for (const [title] of STICKER_GROUPS) add(title);
  for (const k of STICKERS) add(k.name, k.how);
  for (const g of ARCADE) add(g.name, g.blurb, g.unit);
  return out;
}

export function serverKeys() {
  const out = new Set();
  const rooms = read('rooms.js'), net = read('public/js/net.js');
  for (const m of rooms.matchAll(new RegExp(String.raw`(?:fail\(client, m, |\bmsg: |UPDATE_MSG = )${STR}`, 'g'))) out.add(unquote(m[1], m[2]));
  for (const what of ['that Adventure level', 'a puzzle']) out.add(`Could not build ${what}. Try again or pick another.`); // rooms.js newRound
  for (const m of net.matchAll(new RegExp(String.raw`(?:fail\(|msg = |new Error\()${STR}`, 'g'))) out.add(unquote(m[1], m[2]));
  out.delete('Cancelled.'); // an attempt the player left: never shown
  return out;
}
