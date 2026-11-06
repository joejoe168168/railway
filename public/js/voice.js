// Voice commands using the browser's Web Speech API (Chrome, Edge, Safari).
// Understands English, Cantonese and Mandarin, e.g.
//   "go straight, then turn left, then turn right"   "直行 左轉 右轉"
// Direction words are acted on as soon as they are heard (interim results);
// control words (start, undo, clear...) wait for the final result.
//
// ASR often mishears the three core commands, so we normalise common near-misses
// for left / right / go / straight (e.g. white→right, laugh→left, goat→go,
// seeet/street/sweet→straight) before matching.

const DIRECTION = [
  { cmd: 'S', re: /\b(straight|straights|strait|straight's|forward|forwards|ahead|up)\b|直|前/g },
  { cmd: 'L', re: /\b(left|lefts|lift|laughed|laugh|leaf|lefty|leapt|loft)\b|左/g },
  { cmd: 'R', re: /\b(right|rights|write|rite|wright|white|bright|ride)\b|右/g },
];
const CONTROL = [
  { cmd: 'CLEAR', re: /\b(clear|reset|start over|restart)\b|清除|重來|重来|重新/g },
  // Keep "go" out of "go straight/left/right" so queuing a turn does not also launch.
  { cmd: 'GO', re: /\b(start|run|launch|depart|choo|all aboard|full steam|let'?s go|go go|go train|go now|goat|gold|ghost|goal)\b|(?<![a-z])go(?!\s+(straight|straights|strait|forward|forwards|ahead|up|left|right|turn))(?![a-z])|開車|开车|出發|出发|開始|开始|起行/g },
  { cmd: 'UNDO', re: /\b(undo|back|oops|remove|delete|cancel)\b|返回|取消|撤銷|撤销|刪除|删除|退後|退后/g },
  { cmd: 'HINT', re: /\b(hint|help)\b|提示|幫手|帮助/g },
  { cmd: 'NEXT', re: /\b(next|continue)\b|下一|下個|下个/g },
  { cmd: 'RETRY', re: /\b(retry|again|try again)\b|再嚟|再来|再試|再试/g },
  // gadgets
  { cmd: 'G_periscope', re: /\b(periscope|peek)\b|潛望鏡|潜望镜|偷睇/g },
  { cmd: 'G_xray', re: /\b(x-? ?ray|xray|ex ray)\b|透視|透视|X光/gi },
  { cmd: 'G_detector', re: /\b(detector|detect)\b|探測|探测/g },
  { cmd: 'G_freeze', re: /\b(freeze|frozen)\b|凍結|冻结|停錶|停表/g },
  { cmd: 'G_rewind', re: /\b(rewind)\b|倒帶|倒带/g },
];

/** Near-misses the mic often returns instead of left / right / go / straight. */
const CORE_HOMOPHONES = {
  // → right
  white: 'right', write: 'right', wright: 'right', rite: 'right', bright: 'right',
  rights: 'right', ride: 'right', wryte: 'right',
  // → left
  laugh: 'left', laughed: 'left', laughing: 'left', leaf: 'left', lefty: 'left',
  lift: 'left', leapt: 'left', loft: 'left', lefts: 'left', lit: 'left',
  // → go
  goat: 'go', gold: 'go', ghost: 'go', goo: 'go', goal: 'go', goes: 'go',
  gow: 'go', goe: 'go',
  // → straight (the mic often returns a garbled "s...t" word for it)
  seeet: 'straight', seet: 'straight', seeeet: 'straight', siit: 'straight',
  seat: 'straight', street: 'straight', streets: 'straight', strait: 'straight',
  straits: 'straight', strate: 'straight', streat: 'straight', sweet: 'straight',
  sheet: 'straight', treat: 'straight', sreet: 'straight', stright: 'straight',
  streight: 'straight', straigh: 'straight', strai: 'straight', strayed: 'straight',
  straighten: 'straight', straights: 'straight', state: 'straight', stray: 'straight',
  suite: 'straight', straet: 'straight', strat: 'straight', stret: 'straight',
  strit: 'straight', streeet: 'straight', "straight's": 'straight', "street's": 'straight',
};

// Garbled one-word "straight": s + optional t/h/w + optional r + vowels + optional gh + t (+e).
// Catches seeet, sweeet, streeeet, shiit... but not "start" (r after the vowel) or other commands.
const STRAIGHT_FUZZY = /^s[thw]?r?[aeiy]+(gh)?te?$/;
function coreWord(w) {
  if (Object.prototype.hasOwnProperty.call(CORE_HOMOPHONES, w)) return CORE_HOMOPHONES[w];
  if (STRAIGHT_FUZZY.test(w)) return 'straight';
  return w;
}

const FILLERS = /\b(um+|uh+|ah+|er+|erm+|hmm+|please|just|like|so|okay|ok|yeah|yes|hey|hi|the|a|an|to|for|me|my|then|and|turn|say|speak)\b/g;

/** Strip fillers and rewrite left/right/go/straight near-misses before command matching. */
export function normalizeVoiceText(text) {
  let t = String(text || '').toLowerCase();
  t = t.replace(/[^\p{L}\p{N}\s'+-]/gu, ' ');
  t = t.replace(FILLERS, ' ');
  t = t.replace(/\b([a-z']+)\b/g, coreWord);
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

/** Parse a phrase into commands, in spoken order. */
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

/** Prefer the SpeechRecognition alternative that yields the most left/right/straight/go commands. */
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
    // Prefer core left/right/straight/go hits, then literal words; on a tie, the shortest cleaned phrase.
    const score = core * 100 + exact * 20 + controls.length * 10 - words;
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

// Words to bias the recogniser towards, where the browser supports it (Chrome's contextual biasing).
const PHRASES = {
  en: ['straight', 'go straight', 'straight ahead', 'turn left', 'turn right', 'left', 'right', 'go', 'start', 'undo', 'clear', 'retry', 'try again', 'periscope', 'x-ray', 'detector', 'freeze', 'rewind'],
  zh: ['直行', '左轉', '右轉', '開車', '左转', '右转', '开车', '取消', '再試', '再嚟'],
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
  }

  start(lang = this.lang) {
    if (!this.supported) { this.onState('unsupported'); return false; }
    this.lang = lang;
    this.active = true;
    if (this.local.has(lang)) this._spawn();
    else this._checkLocal(lang).then(() => this.active && this._spawn());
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

  stop() {
    this.active = false;
    try { this.rec?.stop(); } catch { /* already stopped */ }
    this.rec = null;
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
      try { rec.phrases = PHRASES[this.lang.startsWith('zh') ? 'zh' : 'en'].map((p) => new window.SpeechRecognitionPhrase(p, 3)); } catch { /* ignore */ }
    }
    this.applied = new Map();
    rec.onstart = () => this.onState('listening');
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { this.active = false; this.onState('denied'); }
      else if (e.error === 'no-speech' || e.error === 'aborted') { /* restart in onend */ }
      else if (e.error === 'phrases-not-supported') this.noPhrases = true; // retry without hints in onend
      else if (e.error === 'language-not-supported' && this.onDevice) this.local.set(this.lang, false);
      else this.onState('error', e.error);
    };
    rec.onend = () => {
      if (this.active && this.rec === rec) setTimeout(() => this.active && this._spawn(), 150);
      else if (!this.active) this.onState('off');
    };
    rec.onresult = (ev) => {
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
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
