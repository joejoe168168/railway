// Interface language. The English text itself is the key: t('Next level') is 'Next level' in English and its
// translation in another language, or the English again when a translation is missing (never a blank).
//   t('Level {n}', { n: 3 })       placeholders; translations may put them in another order
//   addStrings({ 'Next level': '下一關' })   a module adds its own Traditional Chinese (Hong Kong) strings
let lang = 'en';
const zh = new Map();
export const UI_LANGS = [{ code: 'en', label: 'English' }, { code: 'zh', label: '繁體中文' }];
export const uiLang = () => lang;
export function setUiLang(code) { lang = UI_LANGS.some((l) => l.code === code) ? code : 'en'; return lang; }
export function addStrings(obj) { for (const [k, v] of Object.entries(obj)) zh.set(k, v); }
export const hasString = (s) => zh.has(s);
export function t(s, vars) {
  const out = lang === 'zh' && zh.has(s) ? zh.get(s) : s;
  return vars ? out.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : out;
}
