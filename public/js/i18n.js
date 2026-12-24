// Interface language. The English text itself is the key: t('Next level') is 'Next level' in English and its
// translation in another language, or the English again when a translation is missing (never a blank).
//   t('Level {n}', { n: 3 })       placeholders; translations may put them in another order
//   key('Next level')              the same text where it is only stored (a table, a constant): it goes through t() when shown
//   addStrings({ 'Next level': '下一關' })   a module adds its own Traditional Chinese (Hong Kong) strings; words the
//                                  interface already has (i18n/zh-ui.js, zh-data.js) keep the interface's translation
// Only words on the screen are translated: saved data, ids, player names and everything sent to the server stay as
// they are, so players with different languages share rooms and rankings.
import zhUi from './i18n/zh-ui.js';
import zhData from './i18n/zh-data.js';

let lang = 'en';
const zh = new Map(Object.entries({ ...zhData, ...zhUi }));
export const UI_LANGS = [{ code: 'en', label: 'English' }, { code: 'zh', label: '繁體中文' }];
export const uiLang = () => lang;
export function setUiLang(code) { lang = UI_LANGS.some((l) => l.code === code) ? code : 'en'; return lang; }
export function addStrings(obj) { for (const [k, v] of Object.entries(obj)) if (!zh.has(k)) zh.set(k, v); }
export const hasString = (s) => zh.has(s);
export const key = (s) => s;
/** The language for a brand-new player: Chinese when the browser itself is in Traditional Chinese, else English. */
export const browserLang = (code) => (/^(zh|yue)(-hant)?(-(hk|tw|mo))?$/i.test(code || '') && !/^zh$/i.test(code) ? 'zh' : 'en');
export function t(s, vars) {
  const out = lang === 'zh' && zh.has(s) ? zh.get(s) : s;
  return vars ? out.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : out;
}

// ---- the words written in index.html ----
// The first call notes every piece of text (and title / aria-label / placeholder) before any script has changed it.
// Later calls only touch a piece that still says what this pass wrote last, so what main.js, the server or a player
// put there since is left alone.
const ATTRS = ['title', 'aria-label', 'placeholder'];
const INLINE = 'b,i,kbd,br,small';
let page = null; // [{ en, was, get(), set(v) }]
function notePage(root) {
  const list = [];
  const note = (get, set) => { const was = get(), en = was.replace(/\s+/g, ' ').trim(); if (/[a-z]/i.test(en)) list.push({ en, was, get, set }); };
  for (const el of root.querySelectorAll('*')) for (const a of ATTRS) if (el.hasAttribute(a)) note(() => el.getAttribute(a), (v) => el.setAttribute(a, v));
  // a paragraph with only bold, italic, keys and line breaks in it is one sentence: its words change places
  const whole = new Set();
  for (const p of root.querySelectorAll('p')) {
    const inside = [...p.querySelectorAll('*')];
    if (!inside.length || inside.some((e) => e.id || !e.matches(INLINE))) continue;
    whole.add(p);
    note(() => p.innerHTML, (v) => { p.innerHTML = v; });
  }
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const node = n;
    if (!node.parentElement.closest('script, style, #loading') && !whole.has(node.parentElement.closest('p'))) note(() => node.data, (v) => { node.data = v; });
  }
  return list;
}
/** Show the page's own words in the language of setUiLang(). It can be called again at any time, both ways. */
export function translatePage(root = document.body) {
  page ||= notePage(root);
  for (const x of page) {
    if (x.get() !== x.was) continue; // changed by a script since
    const [, before, after] = /^(\s*)[\s\S]*?(\s*)$/.exec(x.was);
    x.set(before + t(x.en) + after);
    x.was = x.get(); // (the browser may write HTML back a little differently)
  }
}
