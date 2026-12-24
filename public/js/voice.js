// Voice commands using the browser's Web Speech API (Chrome, Edge, Safari).
// Understands English, Cantonese and Mandarin, e.g.
//   "go straight, then turn left, then turn right"   "直行 左轉 右轉"
// Commands are acted on only from final results. Interim results are provisional (the recogniser may still
// change "left" to "right", or withdraw it), so they only update the transcript the player sees; a piece is
// placed once its words are final, and never has to be taken back.
//
// Primary UX: only four voice intents fire the game — left, right, go, straight.
// ASR often mishears them, so we aggressively normalise near-misses (white→right,
// laugh→left, goat→go, seeet/street/sweet→straight) before matching. Unrelated
// chatter is ignored. Undo / clear stay as exact secondary commands kids need.

// Every command, in one table. A phrase is read left to right in a single pass (parseIntents), so commands keep
// their spoken order ("clear, then left" is CLEAR then L) and each word is used once. Where two entries could
// start at the same place the earlier one wins, and each entry lists its multiword phrases first: "start over"
// is CLEAR (not GO), "go back" is UNDO (not GO + UNDO), 重新開始 is CLEAR (not CLEAR + GO).
// Secondary only: kids need undo; clear is rare but useful. Gadgets / hint / next are buttons — not voice —
// so they do not compete with the four cores.
const INTENT_TABLE = [
  { cmd: 'CLEAR', re: /\b(start (?:over|again)|clear|reset|restart)\b|重新開始|重新开始|清除|清空|重來|重来|重新|(?:從頭|从头|重頭|重头)(?:再?[來来嚟]過?过?)?|再[來来嚟](?:一次|過|过)/ },
  { cmd: 'UNDO', re: /\bgo back\b|\b(undo|back|oops|remove|delete|cancel)\b|返回|取消|撤銷|撤销|撤回|刪除|删除|刪掉|删掉|退後|退后|後退|后退|倒退|還原|还原|上一步/ },
  // Keep "go" out of "go straight/left/right" so queuing a turn does not also launch.
  { cmd: 'GO', re: /\b(start|run|launch|depart|choo|all aboard|full steam|let'?s go|go go|go train|go now|goat|gold|ghost|goal)\b|(?<![a-z])go(?!\s+(straight|straights|strait|forward|forwards|ahead|up|left|right|turn))(?![a-z])|開火?車|开火?车|開動|开动|啟動|启动|發車|发车|出發|出发|開始|开始|起行/ },
  { cmd: 'S', re: /\b(straight|straights|strait|straight's|forward|forwards|ahead|up)\b|直|前/ },
  { cmd: 'L', re: /\b(left|lefts|lift|laughed|laugh|leaf|lefty|leapt|loft)\b|左/ },
  { cmd: 'R', re: /\b(right|rights|write|rite|wright|white|bright|ride)\b|右/ },
];
const INTENT_RE = new RegExp(INTENT_TABLE.map((e, i) => `(?<c${i}>${e.re.source})`).join('|'), 'g');

/** Aggressive near-miss map: any similar-sounding ASR garble → one of the four cores. */
const CORE_HOMOPHONES = {
  // → right (r / wr / wh / br + vowel + t/d)
  white: 'right', write: 'right', writes: 'right', writing: 'right', written: 'right',
  wrote: 'right', wright: 'right', rite: 'right', rites: 'right', bright: 'right',
  rights: 'right', ride: 'right', rides: 'right', riding: 'right', wryte: 'right',
  wry: 'right', rye: 'right', light: 'right', lights: 'right', night: 'right',
  nights: 'right', fight: 'right', fights: 'right', quite: 'right', quiet: 'right',
  rice: 'right', rise: 'right', rises: 'right', rising: 'right', ripe: 'right',
  wipe: 'right', wight: 'right', whight: 'right', righto: 'right', righ: 'right',
  riht: 'right', rigt: 'right', bribe: 'right', bride: 'right', pride: 'right',
  tried: 'right', tryed: 'right', tide: 'right', tied: 'right', wide: 'right',
  side: 'right', sight: 'right', site: 'right', cite: 'right', kite: 'right',
  bite: 'right', might: 'right', height: 'right', wright: 'right',

  // → left (l + vowel + f/v/p/t)
  laugh: 'left', laughed: 'left', laughing: 'left', laughs: 'left',
  leaf: 'left', leaves: 'left', leave: 'left', lefty: 'left', lefts: 'left',
  lift: 'left', lifts: 'left', lifted: 'left', loft: 'left', leapt: 'left',
  leap: 'left', lept: 'left', lit: 'left', let: 'left',
  led: 'left', lead: 'left', life: 'left', live: 'left', lived: 'left',
  lives: 'left', lip: 'left', lips: 'left', list: 'left', least: 'left',
  last: 'left', lost: 'left', loved: 'left', love: 'left',
  lefted: 'left', lef: 'left', leff: 'left', lefft: 'left', leaft: 'left',
  lough: 'left', luff: 'left', luft: 'left', lyft: 'left',

  // → go (short g-word near-misses)
  goat: 'go', goats: 'go', gold: 'go', golden: 'go', ghost: 'go', ghosts: 'go',
  goo: 'go', goal: 'go', goals: 'go', goes: 'go', going: 'go', gow: 'go',
  goe: 'go', goh: 'go', gho: 'go', gould: 'go', gourd: 'go', gore: 'go',
  grow: 'go', grows: 'go', glow: 'go', glows: 'go', god: 'go', gods: 'go',
  got: 'go', gotta: 'go', gone: 'go', gum: 'go', gun: 'go', guys: 'go',
  guy: 'go', gowd: 'go', goad: 'go', gote: 'go', golt: 'go', gol: 'go',

  // → straight (s…t garbles the mic loves)
  seeet: 'straight', seet: 'straight', seeeet: 'straight', siit: 'straight',
  seat: 'straight', seats: 'straight', street: 'straight', streets: 'straight',
  strait: 'straight', straits: 'straight', strate: 'straight', streat: 'straight',
  sweet: 'straight', sweets: 'straight', sheet: 'straight', sheets: 'straight',
  treat: 'straight', treats: 'straight', sreet: 'straight', stright: 'straight',
  streight: 'straight', straigh: 'straight', strai: 'straight', strayed: 'straight',
  straighten: 'straight', straights: 'straight', state: 'straight', states: 'straight',
  stray: 'straight', strays: 'straight', suite: 'straight', suites: 'straight',
  straet: 'straight', strat: 'straight', stret: 'straight', strit: 'straight',
  streeet: 'straight', "straight's": 'straight', "street's": 'straight',
  sweat: 'straight', sweats: 'straight', sleight: 'straight', slight: 'straight',
  stride: 'straight', strides: 'straight', stripe: 'straight', stripes: 'straight',
  strict: 'straight', stress: 'straight', stretch: 'straight', streak: 'straight',
  stream: 'straight', steel: 'straight', steal: 'straight', steet: 'straight',
  steat: 'straight', srteet: 'straight', staight: 'straight', straigt: 'straight',
  straght: 'straight', stragth: 'straight', str8: 'straight',
};

// Fuzzy one-word shapes for each core (after filler strip / lowercasing).
// straight: s + optional t/h/w + optional r + vowels + optional gh + t (+e)
const STRAIGHT_FUZZY = /^s[thw]?r?[aeiouy]{1,4}(gh)?te?s?$/;
// left: l + vowels + f/ph/v/ft/pt (+ optional t/e/y/s)
const LEFT_FUZZY = /^l[aeiouy]{1,3}(ff?|ph|v|ft|pt)t?e?y?s?$/;
// right: optional b/w/wh/wr + optional r + i/y + ght/t/te/de
const RIGHT_FUZZY = /^(b|w|wh|wr)?r?[iy][aeiouy]{0,2}(ght|te?|de?|t)s?$/;
// go: short g-word, g + o-family + up to 2 trailing letters
const GO_FUZZY = /^g(o|oa|ou|ow|oh|ol|ot|od|oo|oe|oy)[a-z]{0,2}$/;
const GO_FUZZY_BLOCK = /^(good|give|get|gave|given|girl|game|games|great|green|grey|gray|golf|gone)$/;

const CORE_LITERAL = new Set(['left', 'right', 'go', 'straight', 'forward', 'forwards', 'ahead']);

function coreWord(w) {
  if (Object.prototype.hasOwnProperty.call(CORE_HOMOPHONES, w)) return CORE_HOMOPHONES[w];
  if (CORE_LITERAL.has(w)) {
    if (w === 'forwards' || w === 'ahead' || w === 'forward') return 'straight';
    return w;
  }
  if (STRAIGHT_FUZZY.test(w)) return 'straight';
  if (LEFT_FUZZY.test(w)) return 'left';
  if (RIGHT_FUZZY.test(w) && w.length >= 4) return 'right'; // avoid tiny false hits
  if (GO_FUZZY.test(w) && !GO_FUZZY_BLOCK.test(w)) return 'go';
  return w;
}

const FILLERS = /\b(um+|uh+|ah+|er+|erm+|hmm+|please|just|like|so|okay|ok|yeah|yes|hey|hi|the|a|an|to|for|me|my|then|and|turn|say|speak)\b/g;

// Multiword straights are one piece. English: "straight ahead / on / up / forward", "go ahead / forward" (and
// their near-misses, "street ahead") — coreWord alone would make "straight ahead" two. Chinese: 直行, 向前,
// 往前直走, 一直向前, 前進 … are one 直 (two 直行 in a row stay two).
const STRAIGHT_TAIL = new Set(['ahead', 'forward', 'forwards', 'on', 'up']);
const GO_TAIL = new Set(['ahead', 'forward', 'forwards']);
const ZH_STRAIGHT = /一?直[行走去]?(?:[向往]?前[進进行走去]?)?|[向往]?前[進进行走去]?(?:直[行走去]?)?/g;

// Characters that sound like 左 / 右 / 直 and that recognisers write instead, only where a turn or a drive follows
// (又轉 = 右轉, 执行 = 直行). Not before a 左 / 右 that is there: 又轉左 is "left again".
const ZH_SOUNDS = [
  [/[咗阻佐昨做作坐座](?=[轉转拐](?![左右]))/g, '左'],
  [/[又有佑幼柚](?=[轉转拐](?![左右]))/g, '右'],
  [/[執执值植姪侄](?=行)/g, '直'],
  [/直直(?=[行走去])/g, '直'], // 直直走 is one "straight on"
];

/** Strip fillers and rewrite left/right/go/straight near-misses before command matching. */
export function normalizeVoiceText(text) {
  let t = String(text || '').toLowerCase();
  t = t.replace(/[^\p{L}\p{N}\s'+-]/gu, ' ');
  t = t.replace(FILLERS, ' ');
  t = t.replace(/\b(ready|steady|get)\s+set\b/g, ' ').replace(/\blet (us|him|her|it)\b|\blet(?=\s+try\b)/g, ' '); // "ready, set, go": not "straight"; "let me try": not "left"
  for (const [re, c] of ZH_SOUNDS) t = t.replace(re, c);
  t = t.replace(ZH_STRAIGHT, ' 直 ');
  const out = [];
  for (const w of t.split(/\s+/)) {
    if (!w) continue;
    const prev = out[out.length - 1];
    if ((prev === 'straight' && STRAIGHT_TAIL.has(w)) || (prev === 'go' && GO_TAIL.has(w))) { out[out.length - 1] = 'straight'; continue; }
    out.push(w.replace(/\b([a-z']+)\b/g, (_, x) => coreWord(x)));
  }
  return out.join(' ');
}

export const isDirection = (c) => c === 'S' || c === 'L' || c === 'R';

/**
 * Push-to-talk release (drain): capture stops at once, but the recognizer may still hand over the final result of
 * the last words for this long (recognizers often finalise 0.5–1.5 s after speech ends). Then it is released.
 */
export const DRAIN_MS = 1500;

/** Every command in a phrase, directions and controls together, in spoken order. */
export function parseIntents(text) {
  const t = ' ' + normalizeVoiceText(text) + ' ';
  const out = [];
  INTENT_RE.lastIndex = 0;
  let m;
  while ((m = INTENT_RE.exec(t))) {
    for (let k = 0; k < INTENT_TABLE.length; k++) if (m.groups[`c${k}`] !== undefined) { out.push(INTENT_TABLE[k].cmd); break; }
    if (!m[0]) INTENT_RE.lastIndex++;
  }
  // a lone "go" (行啦 / 走吧 only on their own: 向左行啦 is just "left")
  if (!out.includes('GO') && /^\s*(go|goat|gold|ghost|goal|開|开|走|行|[走行][啦吧咯囉])\s*[.!]?\s*$/.test(t)) out.push('GO');
  // "go go go" / "choo choo" is one start
  return out.filter((c, i) => !((c === 'GO' || c === 'CLEAR') && out[i - 1] === c));
}

/**
 * Parse a phrase into commands. intents: everything in spoken order (what the engines apply). dirs / controls:
 * the same split by kind; controls only for a final result.
 */
export function parsePhrase(text, { final = true } = {}) {
  const intents = parseIntents(text);
  return { intents, dirs: intents.filter(isDirection), controls: final ? intents.filter((c) => !isDirection(c)) : [] };
}

/**
 * Apply `intents` from index `from` in spoken order. A direction is placed at once; a control only on a final
 * result, and on an interim result nothing after the first control is placed either (it must come after
 * that control). Returns the index reached. `alive()` false stops it (the session ended mid-phrase).
 */
export function applyIntents(intents, from, final, { onDirection, onControl, alive = () => true }) {
  let k = from;
  for (; k < intents.length && alive(); k++) {
    const c = intents[k];
    if (isDirection(c)) onDirection(c);
    else if (final) onControl(c);
    else break;
  }
  return k;
}

/** Prefer the SpeechRecognition alternative that yields the most left/right/straight/go hits. */
export function pickBestTranscript(alternatives) {
  const list = (alternatives || []).map((a) => (typeof a === 'string' ? a : a?.transcript || '')).filter(Boolean);
  if (!list.length) return '';
  let best = list[0];
  let bestScore = -Infinity;
  for (const text of list) {
    const { dirs, controls } = parsePhrase(text, { final: true });
    const core = dirs.length + (controls.includes('GO') ? 1 : 0);
    const norm = normalizeVoiceText(text);
    // A literal command word in the raw alt beats one we only got via a near-miss.
    const exact = (String(text).toLowerCase().match(/\b(straight|left|right|go|forward|ahead)\b/g) || []).length;
    const words = norm ? norm.split(' ').length : 99;
    // Heavy weight on the four cores only; undo/clear barely count so they do not win ties.
    const secondary = controls.filter((c) => c !== 'GO').length;
    const score = core * 100 + exact * 20 + secondary * 2 - words;
    if (score > bestScore) { bestScore = score; best = text; }
  }
  return best;
}

export const VOICE_LANGS = [
  { code: 'en-US', label: 'English (US)' },
  { code: 'en-GB', label: 'English (UK)' },
  { code: 'zh-HK', label: '廣東話 Cantonese' },
  { code: 'zh-TW', label: '國語 Mandarin (繁)' },
  { code: 'zh-CN', label: '普通话 Mandarin (简)' },
];

// Bias the recogniser toward the four cores (Chrome contextual phrases). Undo/clear kept light.
const PHRASES = {
  en: [
    'left', 'right', 'go', 'straight',
    'go straight', 'straight ahead', 'turn left', 'turn right',
    'forward', 'ahead',
    'undo', 'oops', 'clear',
  ],
  zh: ['直行', '左轉', '右轉', '開車', '左转', '右转', '开车', '取消'],
};

export class Voice {
  constructor() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    this.supported = !!SR;
    this.SR = SR;
    this.active = false;
    this.lang = 'en-US';
    this.onDirection = () => {};
    this.onControl = () => {};
    this.onTranscript = () => {};
    this.onState = () => {};
    this.growing = new Map(); // result index -> { text, count } of a "final" with confidence 0 (see onresult)
    this.applied = new Map(); // result index -> number of its intents (parsePhrase) already applied
    this.local = new Map();   // lang -> on-device recognition is installed (Chrome 139+)
    this.noPhrases = false;
    this.session = 0; // grows on every start / stop: work begun for an older session is dropped
    this.drainTimer = null; // set while a push-to-talk drain waits for the last final result
  }

  start(lang = this.lang) {
    if (!this.supported) { this.onState('unsupported'); return false; }
    if (this.draining) this._drop(); // a new press supersedes the drain: nothing more from the old recognizer
    this.lang = lang;
    this.active = true;
    const session = ++this.session;
    if (this.local.has(lang)) this._spawn();
    else this._checkLocal(lang).then(() => this.active && this.session === session && this._spawn());
    return true;
  }

  /** Use on-device recognition when the browser has it: faster, private, works offline. */
  async _checkLocal(lang) {
    const SR = this.SR;
    let ok = false;
    try {
      if (SR.available) {
        const opts = { langs: [lang], processLocally: true };
        const state = await SR.available(opts);
        ok = state === 'available';
        // Fetch the language pack in the background so the next session runs on-device.
        if (state === 'downloadable') SR.install(opts).catch(() => {});
      }
    } catch { /* not supported */ }
    this.local.set(lang, ok);
  }

  /**
   * Stop listening (hard stop). The recognizer is dropped at once: results, errors or an end it still delivers are
   * ignored. A drain in progress is cancelled.
   */
  stop() {
    this.active = false;
    this.session++;
    this._drop();
    this.onState('off');
  }

  /**
   * Push-to-talk release (soft stop): rec.stop() ends capture now and lets the recognizer deliver the final results
   * of what it already heard. They are applied for at most `ms`, or until the recognizer ends; then it is dropped
   * as in stop(). An error, stop() or a new start() during the drain drops it at once.
   */
  drain(ms = DRAIN_MS) {
    const rec = this.rec;
    if (!this.active || !rec || this.draining) { this.stop(); return; }
    this.active = false;
    this.session++; // no respawn, no late on-device check spawning a recognizer
    try { rec.stop(); } catch { /* already stopped */ }
    this.drainTimer = setTimeout(() => this._drop(), ms);
    this.onState('off');
  }

  /** True while a push-to-talk drain may still deliver final results. */
  get draining() { return this.drainTimer !== null; }

  /** Drop the current recognizer now (end of a drain, or a hard stop). */
  _drop() {
    clearTimeout(this.drainTimer);
    this.drainTimer = null;
    const rec = this.rec;
    this.rec = null;
    try { rec?.abort(); } catch { /* already stopped */ }
  }

  setLang(lang) {
    this.lang = lang;
    if (!this.local.has(lang)) this._checkLocal(lang);
    if (this.active) { try { this.rec?.abort(); } catch { /* ignore */ } }
  }

  /** True when the current language runs on the device rather than an online service. */
  get onDevice() { return !!this.local.get(this.lang); }

  _spawn() {
    try { this.rec?.abort(); } catch { /* not running */ }
    const rec = new this.SR();
    this.rec = rec;
    rec.lang = this.lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 5;
    if (this.onDevice && 'processLocally' in rec) rec.processLocally = true;
    if (!this.noPhrases && window.SpeechRecognitionPhrase && 'phrases' in rec) {
      try { rec.phrases = PHRASES[this.lang.startsWith('zh') ? 'zh' : 'en'].map((p) => new window.SpeechRecognitionPhrase(p, 5)); } catch { /* ignore */ }
    }
    this.applied = new Map();
    this.growing = new Map();
    // Only the current recognizer may reach the game: once it is replaced (_spawn, setLang) or stopped, its
    // late events (a final result that stop() flushes, an error, its end) belong to an obsolete session.
    const live = () => this.rec === rec;
    rec.onstart = () => { if (live()) this.onState('listening'); };
    rec.onerror = (e) => {
      if (!live()) return;
      if (this.draining) { this._drop(); return; } // an error ends a drain silently: nothing after it
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { this.active = false; this.onState('denied'); }
      else if (e.error === 'no-speech' || e.error === 'aborted') { /* restart in onend */ }
      else if (e.error === 'phrases-not-supported') this.noPhrases = true; // retry without hints in onend
      else if (e.error === 'language-not-supported' && this.onDevice) this.local.set(this.lang, false);
      else this.onState('error', e.error);
    };
    rec.onend = () => {
      if (!live()) return;
      if (this.draining) { this._drop(); return; } // the recognizer has delivered everything: the drain ends early
      if (this.active) setTimeout(() => this.active && live() && this._spawn(), 150);
      else this.onState('off');
    };
    rec.onresult = (ev) => {
      if (!live()) return;
      const android = /Android/i.test(globalThis.navigator?.userAgent || '');
      for (let i = ev.resultIndex; i < ev.results.length && live(); i++) {
        const r = ev.results[i];
        const alts = [];
        for (let a = 0; a < r.length; a++) alts.push(r[a].transcript);
        const text = pickBestTranscript(alts) || r[0].transcript;
        const final = r.isFinal;
        this.onTranscript(text, final);
        if (!final) continue; // provisional: shown, not played (see the top of this file)
        const { intents } = parsePhrase(text, { final });
        // Chrome on Android can call every step of one utterance final: "left", "left right", "left right go", all
        // but the last with confidence 0. Each is a new result that says the earlier words again: skip those.
        const before = android && this.growing.get(i - 1);
        const again = before && (text.trim() + ' ').toLowerCase().startsWith(before.text) ? before.count : 0;
        if (r[0].confidence === 0) this.growing.set(i, { text: (text.trim() + ' ').toLowerCase(), count: intents.length });
        const done = Math.max(this.applied.get(i) || 0, again); // a final result delivered again is not applied twice
        const k = applyIntents(intents, done, final, { onDirection: (c) => this.onDirection(c), onControl: (c) => this.onControl(c), alive: live });
        this.applied.set(i, Math.max(done, k));
      }
    };
    try { rec.start(); } catch { /* start() throws if already started */ }
  }
}
