// Voice commands using the browser's Web Speech API (Chrome, Edge, Safari).
// Understands English, Cantonese and Mandarin, e.g.
//   "go straight, then turn left, then turn right"   "直行 左轉 右轉"
// Direction words are acted on as soon as they are heard (interim results);
// control words (go / start, undo, clear) wait for the final result.
//
// Primary UX: only four voice intents fire the game — left, right, go, straight.
// ASR often mishears them, so we aggressively normalise near-misses (white→right,
// laugh→left, goat→go, seeet/street/sweet→straight) before matching. Unrelated
// chatter is ignored. Undo / clear stay as exact secondary commands kids need.

const DIRECTION = [
  { cmd: 'S', re: /\b(straight|straights|strait|straight's|forward|forwards|ahead|up)\b|直|前/g },
  { cmd: 'L', re: /\b(left|lefts|lift|laughed|laugh|leaf|lefty|leapt|loft)\b|左/g },
  { cmd: 'R', re: /\b(right|rights|write|rite|wright|white|bright|ride)\b|右/g },
];
/** Secondary only: kids need undo; clear is rare but useful. Gadgets / hint / next
 *  are buttons — not voice — so they do not compete with the four cores. */
const CONTROL = [
  { cmd: 'CLEAR', re: /\b(clear|reset|start over|restart)\b|清除|重來|重来|重新/g },
  // Keep "go" out of "go straight/left/right" so queuing a turn does not also launch.
  { cmd: 'GO', re: /\b(start|run|launch|depart|choo|all aboard|full steam|let'?s go|go go|go train|go now|goat|gold|ghost|goal)\b|(?<![a-z])go(?!\s+(straight|straights|strait|forward|forwards|ahead|up|left|right|turn))(?![a-z])|開車|开车|出發|出发|開始|开始|起行/g },
  { cmd: 'UNDO', re: /\b(undo|back|oops|remove|delete|cancel)\b|返回|取消|撤銷|撤销|刪除|删除|退後|退后/g },
];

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

/** Strip fillers and rewrite left/right/go/straight near-misses before command matching. */
export function normalizeVoiceText(text) {
  let t = String(text || '').toLowerCase();
  t = t.replace(/[^\p{L}\p{N}\s'+-]/gu, ' ');
  t = t.replace(FILLERS, ' ');
  t = t.replace(/\b([a-z']+)\b/g, (_, w) => coreWord(w));
  return t.replace(/\s+/g, ' ').trim();
}

function matches(text, table) {
  const out = [];
  for (const { cmd, re } of table) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) out.push({ cmd, at: m.index });
  }
  return out.sort((a, b) => a.at - b.at).map((m) => m.cmd);
}

/** Parse a phrase into commands, in spoken order. Only the four cores (+ undo/clear). */
export function parsePhrase(text, { final = true } = {}) {
  const norm = normalizeVoiceText(text);
  const t = ' ' + norm + ' ';
  const dirs = matches(t, DIRECTION);
  let controls = [];
  if (final) {
    // "start over" is CLEAR, not GO
    const stripped = t.replace(/start over/g, ' clear ');
    controls = matches(stripped, CONTROL);
    const bareGo = /^\s*(go|goat|gold|ghost|goal|開|走)\s*[.!]?\s*$/.test(t);
    if (bareGo && !controls.includes('GO')) controls.push('GO');
  }
  return { dirs, controls };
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
    this.applied = new Map(); // result index -> number of direction commands already applied
    this.local = new Map();   // lang -> on-device recognition is installed (Chrome 139+)
    this.noPhrases = false;
    this.session = 0; // grows on every start / stop: work begun for an older session is dropped
  }

  start(lang = this.lang) {
    if (!this.supported) { this.onState('unsupported'); return false; }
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

  /** Stop listening. The recognizer is dropped at once: results, errors or an end it still delivers are ignored. */
  stop() {
    this.active = false;
    this.session++;
    const rec = this.rec;
    this.rec = null;
    try { rec?.abort(); } catch { /* already stopped */ }
    this.onState('off');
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
    // Only the current recognizer may reach the game: once it is replaced (_spawn, setLang) or stopped, its
    // late events (a final result that stop() flushes, an error, its end) belong to an obsolete session.
    const live = () => this.rec === rec;
    rec.onstart = () => { if (live()) this.onState('listening'); };
    rec.onerror = (e) => {
      if (!live()) return;
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { this.active = false; this.onState('denied'); }
      else if (e.error === 'no-speech' || e.error === 'aborted') { /* restart in onend */ }
      else if (e.error === 'phrases-not-supported') this.noPhrases = true; // retry without hints in onend
      else if (e.error === 'language-not-supported' && this.onDevice) this.local.set(this.lang, false);
      else this.onState('error', e.error);
    };
    rec.onend = () => {
      if (!live()) return;
      if (this.active) setTimeout(() => this.active && live() && this._spawn(), 150);
      else this.onState('off');
    };
    rec.onresult = (ev) => {
      if (!live()) return;
      for (let i = ev.resultIndex; i < ev.results.length && live(); i++) {
        const r = ev.results[i];
        const alts = [];
        for (let a = 0; a < r.length; a++) alts.push(r[a].transcript);
        const text = pickBestTranscript(alts) || r[0].transcript;
        const final = r.isFinal;
        this.onTranscript(text, final);
        const { dirs, controls } = parsePhrase(text, { final });
        const done = this.applied.get(i) || 0;
        for (let k = done; k < dirs.length; k++) this.onDirection(dirs[k]);
        this.applied.set(i, Math.max(done, dirs.length));
        if (final) for (const c of controls) this.onControl(c);
      }
    };
    try { rec.start(); } catch { /* start() throws if already started */ }
  }
}
