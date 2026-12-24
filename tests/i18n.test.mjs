// Every string a player can see has a Traditional Chinese (Hong Kong) translation, with the same {holes} and tags.
//   node --test tests/i18n.test.mjs
// When this fails: add the string to public/js/i18n/zh-ui.js (interface), zh-data.js (names) or the game's zh-<id>.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { read, pageKeys, codeKeys, dataKeys, serverKeys } from './i18n-keys.mjs';
import ui from '../public/js/i18n/zh-ui.js';
import data from '../public/js/i18n/zh-data.js';
import { t, key, setUiLang, uiLang, addStrings, browserLang, hasString } from '../public/js/i18n.js';
import { parsePhrase } from '../public/js/voice.js';

const base = { ...data, ...ui };
const GAMES = readdirSync(new URL('../public/js/i18n/', import.meta.url)).map((f) => /^zh-(\w+)\.js$/.exec(f)?.[1]).filter((id) => id && !['ui', 'data'].includes(id));
const game = Object.fromEntries(await Promise.all(GAMES.map(async (id) => [id, (await import(`../public/js/i18n/zh-${id}.js`)).default])));
const NAMES = new Set(['Rail', 'Quest']); // the game's own name stays
const missing = (keys, dict) => [...keys].filter((k) => !NAMES.has(k) && !Object.hasOwn(dict, k));

test('the words in index.html are translated', () => {
  const keys = pageKeys(read('public/index.html'));
  assert.ok(keys.size > 200, `found ${keys.size} strings`);
  assert.deepEqual(missing(keys, base), []);
});

test('the words in the page scripts are translated', () => {
  let n = 0;
  for (const f of ['main', 'arcade', 'roomui', 'standings', 'progress', 'voice-offline', 'net']) { // (voice.js: its language names are in both languages already)
    const keys = codeKeys(read(`public/js/${f}.js`));
    n += keys.size;
    assert.deepEqual(missing(keys, base), [], f + '.js');
  }
  assert.ok(n > 300, `found ${n} strings`);
});

test('worlds, shop, missions, stickers, mini-games and server messages are translated', () => {
  assert.deepEqual(missing(dataKeys(), base), []);
  const server = serverKeys();
  assert.ok(server.size >= 10);
  assert.deepEqual(missing(server, base), []);
});

test('the words of every mini-game are translated', () => {
  for (const id of GAMES) for (const f of readdirSync(new URL('../public/js/arcade/', import.meta.url)).filter((x) => x.startsWith(id))) {
    assert.deepEqual(missing(codeKeys(read(`public/js/arcade/${f}`)), { ...base, ...game[id] }), [], f);
  }
});

test('main.js puts no English straight into the page', () => {
  // what is left between tags, once ${...} is out: words here would never be translated
  const js = read('public/js/main.js').replace(/^\s*\/\/.*$/gm, '');
  const left = [];
  for (const line of js.split('\n')) {
    if (!/innerHTML|showModal|<\/(p|h2|b|small|button|span|option)>/.test(line)) continue;
    let s = line;
    for (let old = ''; old !== s;) { old = s; s = s.replace(/\$\{[^{}]*\}/g, '').replace(/\{[^{}<>]*\}/g, ''); }
    for (const [, w] of s.matchAll(/>([^<>`']*[A-Za-z]{3,}[^<>`']*)</g)) if (!/^\s*(=|\?|:|&&|\|\|)/.test(w)) left.push(w.trim());
  }
  assert.deepEqual(left.filter((w) => !/kbd|=>|\bconst\b/.test(w)), []);
});

test('translations keep the {holes} and the tags of the English', () => {
  const holes = (s) => (s.match(/\{\w+\}/g) || []).sort().join();
  const tags = (s) => (s.match(/<[^/][^>]*>/g) || []).filter((x) => x !== '<i>').sort().join(''); // (the voice help quotes other phrases)
  for (const dict of [ui, data, ...Object.values(game)]) for (const [en, zh] of Object.entries(dict)) {
    assert.equal(holes(zh), holes(en), en);
    if (!en.includes('Press 🎤 and say')) assert.equal(tags(zh), tags(en), en);
    assert.ok(zh.trim(), 'empty: ' + en);
  }
});

test('Traditional characters only', () => {
  const SIMPLIFIED = /[们这个为时会来对开关车轨铁转东两发动过还进问题没说话语请选择设声乐画质图标网络连线贴纸红绿蓝颜钟迟岁览错误试验难简单级项户订阅区导击输赢组织队员奖励务录类处备复杂实现结构总论断头买卖马鸟鱼龙龟鸭鹅鸡饼厂场园圆满热爱亲样须顺应听见觉谢谁谜么吗]/u;
  for (const dict of [ui, data, ...Object.values(game)]) for (const zh of Object.values(dict)) {
    assert.doesNotMatch(zh, SIMPLIFIED);
    assert.doesNotMatch(zh, /[裡著麽衆爲]/, 'Hong Kong writes 裏 着 麼 眾 為');
  }
});

test('two mini-games never disagree about the same words, and the interface keeps its own', () => {
  const seen = new Map();
  for (const [id, dict] of Object.entries(game)) for (const [en, zh] of Object.entries(dict)) {
    if (Object.hasOwn(base, en)) continue; // the interface's translation is shown (addStrings)
    assert.ok(!seen.has(en) || seen.get(en)[1] === zh, `${en}: ${id} says ${zh}, ${seen.get(en)}`);
    seen.set(en, [id, zh]);
  }
  addStrings({ Settings: 'x', 'Only here': '只在這裏' });
  setUiLang('zh');
  assert.equal(t('Settings'), ui.Settings);
  assert.equal(t('Only here'), '只在這裏');
  setUiLang('en');
});

test('t(): English by default, holes filled in both languages, unknown text unchanged', () => {
  assert.equal(uiLang(), 'en');
  assert.equal(t('Level {n}', { n: 3 }), 'Level 3');
  assert.equal(t(key('Settings')), 'Settings');
  setUiLang('zh');
  assert.equal(t('Level {n}', { n: 3 }), '第 3 關');
  assert.equal(t('{name} wins!', { name: '{n} Jo $&' }), '{n} Jo $& 贏了！', 'a name is never read as a pattern');
  assert.equal(t('no such words'), 'no such words');
  assert.ok(!hasString('no such words'));
  assert.equal(setUiLang('fr'), 'en');
});

test('a brand-new player starts in Chinese only on a Traditional Chinese browser', () => {
  for (const c of ['zh-HK', 'zh-TW', 'zh-Hant', 'zh-Hant-HK', 'zh-Hant-TW', 'zh-MO', 'zh-hk', 'yue-Hant-HK']) assert.equal(browserLang(c), 'zh', c);
  for (const c of ['en-US', 'en-HK', 'zh-CN', 'zh-SG', 'zh', 'zh-Hans', 'zh-Hans-HK', 'ja', '', undefined]) assert.equal(browserLang(c), 'en', String(c));
});

test('the Chinese voice help only quotes phrases the parser knows', () => {
  const help = Object.entries(ui).find(([k]) => k.startsWith('Press 🎤 and say'))[1];
  const phrases = [...help.matchAll(/<i>[「“]([^」”]+)[」”]<\/i>/g)].map((m) => m[1]);
  phrases.push(...Object.entries(ui).filter(([k]) => k.startsWith('Say: ')).map(([, v]) => /[「“]([^」”]+)[」”]/.exec(v)[1]));
  assert.ok(phrases.length >= 6);
  const all = new Set();
  for (const p of phrases) for (const part of p.split(/[,、…\s]+/).filter(Boolean)) {
    const { dirs, controls } = parsePhrase(part, { final: true });
    assert.ok(dirs.length + controls.length === 1, `${part} → ${[...dirs, ...controls]}`);
    [...dirs, ...controls].forEach((c) => all.add(c));
  }
  assert.deepEqual([...all].sort(), ['CLEAR', 'GO', 'L', 'R', 'S', 'UNDO']);
});
