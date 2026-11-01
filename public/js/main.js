// Rail Quest — app shell: menus, game modes, input (tap / keys / gamepad / voice), HUD and rendering.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { generateLevel, campaignParams, randomParams, WORLDS, LEVELS_PER_WORLD, TOTAL_LEVELS, DIFFICULTY, CHOICE_ICONS, CHOICE_NAMES } from './level.js';
import { Board } from './world.js';
import { sfx, setSound, unlockAudio } from './audio.js';
import { Voice, VOICE_LANGS } from './voice.js';
import { OfflineVoice, prepareOfflineModel, preloadOfflineModel, connectionIsCheap, onModelProgress, getModelProgress } from './voice-offline.js';
import { Net } from './net.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const randSeed = () => Math.floor(Math.random() * 2 ** 31);

// ---------------- saved data ----------------
const STORE_KEY = 'railquest.v1';
const save = (() => {
  let d = {};
  try { d = JSON.parse(localStorage.getItem(STORE_KEY) || '{}'); } catch { /* private mode */ }
  return {
    stars: d.stars || {},
    name: d.name || '',
    settings: { lang: 'en-US', engine: 'auto', micOn: false, autoGo: true, cross: true, sound: true, unlock: false, ...(d.settings || {}) },
  };
})();
function persist() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(save)); } catch { /* ignore */ }
}
setSound(save.settings.sound);

// ---------------- renderer ----------------
const canvas = $('#scene');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
} catch (err) {
  $('#loading').innerHTML = '<div class="card" style="text-align:center"><h2>😢 3D graphics are turned off</h2><p class="muted">Rail Quest needs WebGL. Try Chrome, Edge, Firefox or Safari, and make sure hardware acceleration is on.</p></div>';
  throw err;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.autoClear = false;

const PLAYER_COLORS = ['#e8453c', '#2f7fe0', '#2fb36b', '#f2a516'];
const KEYSETS = {
  wasd: { label: '<kbd>W</kbd><kbd>A</kbd><kbd>D</kbd> · <kbd>S</kbd> undo · <kbd>Space</kbd> go', S: ['KeyW'], L: ['KeyA'], R: ['KeyD'], UNDO: ['KeyS'], GO: ['Space'] },
  arrows: { label: '<kbd>↑</kbd><kbd>←</kbd><kbd>→</kbd> · <kbd>↓</kbd> undo · <kbd>Enter</kbd> go', S: ['ArrowUp', 'Numpad8'], L: ['ArrowLeft', 'Numpad4'], R: ['ArrowRight', 'Numpad6'], UNDO: ['ArrowDown', 'Numpad5', 'Numpad2'], GO: ['Enter', 'NumpadEnter'] },
  ijkl: { label: '<kbd>I</kbd><kbd>J</kbd><kbd>L</kbd> · <kbd>K</kbd> undo · <kbd>O</kbd> go', S: ['KeyI'], L: ['KeyJ'], R: ['KeyL'], UNDO: ['KeyK'], GO: ['KeyO'] },
  solo: {
    label: '<kbd>↑</kbd><kbd>←</kbd><kbd>→</kbd> or <kbd>W</kbd><kbd>A</kbd><kbd>D</kbd> · <kbd>↓</kbd> undo · <kbd>Enter</kbd> go · <kbd>H</kbd> hint',
    S: ['ArrowUp', 'KeyW', 'Numpad8'], L: ['ArrowLeft', 'KeyA', 'Numpad4'], R: ['ArrowRight', 'KeyD', 'Numpad6'],
    UNDO: ['ArrowDown', 'KeyS', 'Backspace', 'Numpad5'], GO: ['Enter', 'Space', 'NumpadEnter'], HINT: ['KeyH'], CLEAR: ['KeyC'],
  },
};
KEYSETS.net = { ...KEYSETS.solo, label: KEYSETS.solo.label.replace(' · <kbd>H</kbd> hint', ''), HINT: [] };
const LOCAL_KEYS = { 2: ['wasd', 'arrows'], 3: ['wasd', 'ijkl', 'arrows'] };
const AUTO_MS = 1500;
const CRASH_TEXT = {
  derail: ['Derailed! 💥', 'That track doesn’t connect.'],
  buffer: ['Bump! 🛑', 'That siding is a dead end.'],
  offtrack: ['Off the rails! 🌾', 'There’s no track that way.'],
  gap: ['Missing piece! ❓', 'Fill every ? before you go.'],
  loop: ['Going in circles! 🔄', 'Try another way.'],
};

let views = [];   // [{ board, rect, player?, controls?, onFrame? }]
let game = null;  // current match
let demoToken = 0;
// Two voice engines with the same callbacks: the browser's own (Google / Apple, or on-device in
// newer Chrome) and an offline model for English. `voice` is the one in use.
const engines = { browser: new Voice(), offline: new OfflineVoice() };
let voice = engines.browser;
const net = new Net();
let online = null; // { code, hostId, players, difficulty, rounds, state, opp: {} }

// ---------------- screens ----------------
const SCREENS = ['title', 'levels', 'quick', 'local', 'online', 'lobby', 'settings', 'help'];
function show(name) {
  for (const s of SCREENS) $('#scr-' + s).hidden = s !== name;
  if (name === 'levels') renderLevels();
  if (name === 'settings') renderSettings();
  if (name === 'local') renderLocalSetup();
  if (name === 'online') { $('#online-name').value = save.name; $('#online-status').textContent = ''; }
}
function hideScreens() { for (const s of SCREENS) $('#scr-' + s).hidden = true; }

$$('[data-go]').forEach((b) => b.addEventListener('click', () => { sfx.click(); show(b.dataset.go); }));

// ---------------- modal & toast ----------------
let modalButtons = [];
let modalTimer = null;
function showModal(html, buttons = [], { auto } = {}) {
  clearTimeout(modalTimer);
  $('#modal-body').innerHTML = html;
  const box = $('#modal-btns');
  box.innerHTML = '';
  modalButtons = buttons;
  buttons.forEach((b, i) => {
    const el = document.createElement('button');
    el.className = 'big-btn ' + (b.cls || (i === 0 ? 'c-green' : 'c-blue'));
    el.innerHTML = b.label;
    el.addEventListener('click', () => { sfx.click(); b.onClick(); });
    box.appendChild(el);
  });
  $('#modal').hidden = false;
  if (auto) {
    let left = Math.ceil(auto.ms / 1000);
    const el = box.children[0];
    const base = buttons[0].label;
    const tick = () => {
      if ($('#modal').hidden || modalButtons !== buttons) return;
      if (left <= 0) { buttons[0].onClick(); return; }
      el.innerHTML = `${base} (${left})`;
      left -= 1;
      modalTimer = setTimeout(tick, 1000);
    };
    tick();
  }
}
function hideModal() { clearTimeout(modalTimer); $('#modal').hidden = true; modalButtons = []; }
const modalOpen = () => !$('#modal').hidden;

function toast(title, sub = '', cls = '', { life = 1.8, x = null } = {}) {
  const box = document.createElement('div');
  box.className = 'toast ' + cls;
  box.style.setProperty('--life', life + 's');
  box.innerHTML = esc(title) + (sub ? `<small>${esc(sub)}</small>` : '');
  let host = $('#toast');
  if (x !== null) {
    host = document.createElement('div');
    host.style.cssText = `position:fixed;left:${x}px;top:40%;transform:translate(-50%,-50%);z-index:30;pointer-events:none`;
    document.body.appendChild(host);
    setTimeout(() => host.remove(), (life + 0.5) * 1000);
  }
  host.appendChild(box);
  setTimeout(() => box.remove(), (life + 0.5) * 1000);
}

// ---------------- views & layout ----------------
function disposeViews() {
  for (const v of views) { v.controls?.dispose(); v.board.dispose(); }
  views = [];
}

function layout() {
  const W = window.innerWidth, H = window.innerHeight;
  renderer.setSize(W, H);
  if (!views.length) return;
  const n = views.length;
  const colW = Math.floor(W / n);
  views.forEach((v, i) => {
    v.rect = { x: i * colW + (i ? 2 : 0), y: 0, w: colW - (i ? 2 : 0) - (i < n - 1 ? 2 : 0), h: H };
    const panel = v.player?.panel;
    let bottom = 0, top = 0;
    if (panel) {
      if (n === 1) {
        panel.style.left = '50%';
        panel.style.transform = 'translateX(-50%)';
        panel.style.width = W < 640 ? (W - 20) + 'px' : 'auto';
        panel.style.maxWidth = (W - 20) + 'px';
      } else {
        panel.style.left = (v.rect.x + 8) + 'px';
        panel.style.transform = 'none';
        panel.style.width = (v.rect.w - 16) + 'px';
      }
      panel.style.bottom = '10px';
      bottom = panel.offsetHeight + 16;
      top = 64;
    }
    if (v.player) {
      v.board.frame(v.rect.w / v.rect.h, { top, bottom, height: v.rect.h, elevation: n === 1 ? 52 : 58 });
      if (v.controls) {
        v.controls.target.copy(v.board.camTarget);
        v.controls.minDistance = v.board.camDist * 0.45;
        v.controls.maxDistance = v.board.camDist * 1.35;
        v.controls.update();
      }
    }
  });
}
window.addEventListener('resize', layout);

// ---------------- menu background demo ----------------
function startDemo() {
  const token = ++demoToken;
  disposeViews();
  const diff = ['easy', 'moderate', 'hard', 'expert'][Math.floor(Math.random() * 4)];
  const level = generateLevel(randomParams(diff, randSeed()));
  const board = new Board(level, { color: PLAYER_COLORS[Math.floor(Math.random() * 4)] });
  let az = -20;
  const view = {
    board,
    rect: { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight },
    onFrame(dt) {
      az += dt * 3;
      board.frame(this.rect.w / this.rect.h, { height: this.rect.h, azimuth: az, elevation: 40 });
    },
  };
  views = [view];
  layout();
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  (async () => {
    for (let loop = 0; loop < 2; loop++) {
      await wait(1200);
      for (let i = 0; i < level.solution.length; i++) {
        if (token !== demoToken) return;
        board.setChoices(level.solution.slice(0, i + 1));
        await wait(700);
      }
      if (token !== demoToken) return;
      await new Promise((done) => board.run(level.solution, { onDone: done }));
      await wait(800);
      if (token !== demoToken) return;
      board.stopRuns();
      board.setChoices([]);
    }
    if (token === demoToken && !game) startDemo();
  })();
}

function goMenu(screen = 'title') {
  endGame();
  hideModal();
  startDemo();
  show(screen);
}

// ---------------- players & panels ----------------
function makePlayer(idx, name, color, keyset, extra = {}) {
  return { idx, name, color, keyset, choices: [], state: 'build', crashes: 0, hints: 0, score: 0, board: null, panel: null, autoTimer: null, ...extra };
}

function buildPanel(p, { solo, compact }) {
  const el = document.createElement('div');
  el.className = 'panel' + (compact ? ' compact' : '');
  el.style.setProperty('--pc', p.color);
  el.style.setProperty('--auto', AUTO_MS + 'ms');
  const keys = KEYSETS[p.keyset]?.label || '';
  el.innerHTML = `
    <div class="panel-head"><span class="dot"></span><span class="nm">${esc(p.name)}</span><span class="status"></span><span class="score"></span></div>
    <div class="chips"></div>
    <div class="btns">
      ${solo ? '<button class="pbtn mic" data-a="MIC" title="Voice: tap to turn on/off, or hold while you talk (M)">🎤<small>Talk</small></button>' : ''}
      <button class="pbtn" data-a="L" title="Turn left">↰<small>Left</small></button>
      <button class="pbtn" data-a="S" title="Straight">⬆<small>Straight</small></button>
      <button class="pbtn" data-a="R" title="Turn right">↱<small>Right</small></button>
      <button class="pbtn sm" data-a="UNDO" title="Undo">↶<small>Undo</small></button>
      ${solo && game.mode === 'single' ? '<button class="pbtn sm" data-a="HINT" title="Hint (H)">💡<small>Hint</small></button>' : ''}
      <button class="pbtn go" data-a="GO" title="Go!">🚂<small>GO!</small></button>
    </div>
    <button class="retry-banner" data-a="RETRY" hidden>↺ Retry</button>
    <div class="keys">${keys}</div>`;
  const micBtn = el.querySelector('[data-a="MIC"]');
  if (micBtn) bindMicButton(micBtn);
  el.querySelectorAll('[data-a]:not([data-a="MIC"])').forEach((b) => b.addEventListener('click', (e) => {
    unlockAudio();
    action(p, b.dataset.a);
    b.blur();
    e.preventDefault();
  }));
  $('#panels').appendChild(el);
  p.panel = el;
  renderPanel(p);
}

function renderPanel(p) {
  if (!p.panel || !game) return;
  const total = game.level.gapCount;
  const sim = p.board.sim;
  const used = sim.used ?? 0;
  const chips = [];
  for (let i = 0; i < total; i++) {
    if (i < used) chips.push(`<div class="chip filled" title="${CHOICE_NAMES[p.choices[i]]}">${CHOICE_ICONS[p.choices[i]]}<small>${i + 1}</small></div>`);
    else if (i === used && sim.result === 'incomplete') chips.push(`<div class="chip next">?<small>${i + 1}</small></div>`);
    else chips.push(`<div class="chip">?<small>${i + 1}</small></div>`);
  }
  for (let i = used; i < p.choices.length; i++) chips.push(`<div class="chip extra" title="Not used — the train never reaches another gap">${CHOICE_ICONS[p.choices[i]]}</div>`);
  p.panel.querySelector('.chips').innerHTML = chips.join('');
  const status = { build: '', running: '🚂 Choo choo!', crashed: '💥 Crash!', failed: '💥 Crashed', won: '🏁 Arrived!', done: '' }[p.state] || '';
  p.panel.querySelector('.status').textContent = status;
  p.panel.querySelector('.score').textContent = game.mode === 'single' ? '' : '★ ' + p.score;
  p.panel.classList.toggle('won', p.state === 'won');
  p.panel.classList.toggle('failed', p.state === 'failed' || p.state === 'crashed');
  const locked = p.state !== 'build' || game.locked;
  p.panel.querySelectorAll('.pbtn:not(.mic)').forEach((b) => { b.disabled = locked; });
  const retry = p.panel.querySelector('.retry-banner');
  if (retry) {
    retry.hidden = p.state !== 'failed';
    retry.disabled = p.state !== 'failed';
  }
  const mic = p.panel.querySelector('.pbtn.mic');
  if (mic) mic.classList.toggle('on', voice.active);
}

function flashButton(p, a) {
  const b = p.panel?.querySelector(`[data-a="${a}"]`);
  if (!b) return;
  b.classList.add('flash');
  setTimeout(() => b.classList.remove('flash'), 120);
}

// ---------------- game lifecycle ----------------
function endGame() {
  if (game) {
    for (const p of game.players) clearTimeout(p.autoTimer);
    clearTimeout(game.countdownTimer);
  }
  game = null;
  $('#panels').innerHTML = '';
  $('#topbar').hidden = true;
  $('#opponents').hidden = true;
  $('#voice-bubble').hidden = !voice.active;
}

function beginMatch({ mode, level, players, title, roundLabel, campaign = null, difficulty }) {
  demoToken++;
  endGame();
  hideScreens();
  hideModal();
  disposeViews();
  game = { mode, level, players, campaign, difficulty, locked: false, roundOver: false, startTime: performance.now(), round: 1, rounds: 1 };
  const solo = players.length === 1;
  for (const p of players) {
    p.board = new Board(level, { color: p.color });
    p.board.showCross = save.settings.cross;
    p.board.setChoices([]);
    buildPanel(p, { solo, compact: !solo });
    const view = { board: p.board, player: p, rect: null };
    if (solo) {
      view.controls = new OrbitControls(p.board.camera, canvas);
      view.controls.enableDamping = true;
      view.controls.enablePan = false;
      view.controls.minPolarAngle = 0.25;
      view.controls.maxPolarAngle = 1.2;
    }
    views.push(view);
  }
  $('#topbar').hidden = false;
  $('#tb-level').textContent = title;
  const badge = $('#tb-diff');
  badge.textContent = DIFFICULTY[difficulty]?.label || '';
  badge.className = 'badge ' + difficulty;
  $('#tb-round').hidden = !roundLabel;
  $('#tb-round').textContent = roundLabel || '';
  $('#voice-bubble').hidden = !voice.active;
  resumeMic();
  layout();
  requestAnimationFrame(layout); // panels have their final size after the first paint
}

function startSingle({ campaign = null, difficulty = 'easy', seed = randSeed() }) {
  const params = campaign ? campaignParams(campaign) : randomParams(difficulty, seed);
  const level = generateLevel(params);
  const me = makePlayer(0, save.name || 'You', PLAYER_COLORS[0], 'solo');
  beginMatch({
    mode: 'single', level, players: [me], campaign, difficulty: params.difficulty,
    title: campaign ? `Level ${campaign} · ${params.name}` : params.name,
  });
  toast(campaign ? `Level ${campaign}` : DIFFICULTY[params.difficulty].label, `${level.gapCount} missing piece${level.gapCount > 1 ? 's' : ''} — steer the train to 🏁`, 'good', { life: 2.2 });
}

// ---- local multiplayer ----
let localCfg = { n: 2, names: ['Player 1', 'Player 2', 'Player 3'], difficulty: 'moderate', rounds: 5, voice: 0 };

function startLocalRound(prevPlayers) {
  const cfg = localCfg;
  const round = prevPlayers ? game.round + 1 : 1;
  const level = generateLevel(randomParams(cfg.difficulty, randSeed()));
  const keys = LOCAL_KEYS[cfg.n];
  const players = Array.from({ length: cfg.n }, (_, i) => makePlayer(i, cfg.names[i] || `Player ${i + 1}`, PLAYER_COLORS[i], keys[i], { score: prevPlayers ? prevPlayers[i].score : 0 }));
  beginMatch({ mode: 'local', level, players, title: 'Race', roundLabel: `Round ${round}/${cfg.rounds}`, difficulty: cfg.difficulty });
  game.round = round;
  game.rounds = cfg.rounds;
  countdown();
}

function countdown(after) {
  game.locked = true;
  game.players.forEach(renderPanel);
  const g = game;
  const steps = ['3', '2', '1', 'GO! 🚂'];
  let i = 0;
  const tick = () => {
    if (game !== g) return;
    if (i < steps.length) {
      toast(steps[i], i === 0 ? `Round ${g.round}` : '', i === 3 ? 'good' : '', { life: 0.55 });
      if (i === 3) sfx.whistle(); else sfx.tick();
      i++;
      g.countdownTimer = setTimeout(tick, 700);
    }
    if (i === steps.length) {
      g.locked = false;
      g.startTime = performance.now();
      g.players.forEach(renderPanel);
      after?.();
    }
  };
  tick();
}

// ---------------- actions ----------------
function action(p, a) {
  if (!game || !p || game.locked || game.roundOver) return;
  if (p.state === 'failed' || p.state === 'crashed') {
    if (a === 'GO' || a === 'RETRY') retryPlayer(p);
    return;
  }
  if (a === 'GO') { flashButton(p, a); return launch(p); }
  if (p.state !== 'build') return;
  const total = game.level.gapCount;
  if (a === 'S' || a === 'L' || a === 'R') {
    if (p.choices.length >= total) { sfx.error(); toastFor(p, 'All pieces placed', 'Press GO — or undo to change', ''); return; }
    p.choices.push(a);
    sfx.place();
    flashButton(p, a);
    applyChoices(p);
  } else if (a === 'UNDO') {
    if (!p.choices.length) return;
    p.choices.pop();
    sfx.undo();
    flashButton(p, a);
    applyChoices(p);
  } else if (a === 'CLEAR') {
    if (!p.choices.length) return;
    p.choices = [];
    sfx.undo();
    applyChoices(p);
  } else if (a === 'HINT') {
    hint(p);
  }
}

function applyChoices(p) {
  const sim = p.board.setChoices(p.choices);
  renderPanel(p);
  sendProgress(p);
  clearTimeout(p.autoTimer);
  const go = p.panel?.querySelector('.pbtn.go');
  go?.classList.remove('counting');
  if (save.settings.autoGo && p.choices.length && sim.result !== 'incomplete') {
    if (go) { void go.offsetWidth; go.classList.add('counting'); }
    p.autoTimer = setTimeout(() => launch(p), AUTO_MS);
  }
}

function toastFor(p, title, sub, cls, life = 1.6) {
  if (game.players.length === 1) toast(title, sub, cls, { life });
  else {
    const v = views.find((vv) => vv.player === p);
    toast(title, sub, cls, { life, x: v.rect.x + v.rect.w / 2 });
  }
}

function hint(p) {
  if (game.mode !== 'single') return;
  const sol = game.level.solution;
  let i = 0;
  while (i < p.choices.length && p.choices[i] === sol[i]) i++;
  p.hints++;
  if (i < p.choices.length) {
    p.choices = p.choices.slice(0, i);
    applyChoices(p);
    toast(`Piece ${i + 1} was wrong`, `I removed it. Next: ${CHOICE_ICONS[sol[i]]} ${CHOICE_NAMES[sol[i]]}`, '', { life: 2.6 });
  } else if (i < sol.length) {
    toast(`💡 ${CHOICE_ICONS[sol[i]]} ${CHOICE_NAMES[sol[i]]}`, `for missing piece ${i + 1}`, 'good', { life: 2.4 });
  } else {
    toast('Looks perfect!', 'Press GO 🚂', 'good');
  }
  sfx.ding();
}

function launch(p) {
  if (!game || game.locked || game.roundOver || p.state !== 'build') return;
  clearTimeout(p.autoTimer);
  p.panel?.querySelector('.pbtn.go')?.classList.remove('counting');
  p.state = 'running';
  sfx.whistle();
  renderPanel(p);
  if (game.mode === 'online') { net.send({ t: 'run', choices: p.choices }); sendProgress(p); }
  const g = game;
  p.board.run(p.choices, {
    onChuff: () => sfx.chuff(),
    onCrash: (reason) => {
      if (game !== g) return;
      sfx.crash();
      p.crashes++;
      p.state = 'crashed';
      renderPanel(p);
      sendProgress(p);
      const [t, s] = CRASH_TEXT[reason] || CRASH_TEXT.offtrack;
      toastFor(p, t, s, 'bad', 2.4);
      if (reason !== 'gap') flashCrash();
    },
    onArrive: () => { if (game === g) arrived(p); },
    onDone: (outcome, reason) => {
      if (game !== g) return;
      if (outcome === 'crash') {
        if (reason === 'gap') {
          // Unfinished, not a wrong solution: back to the station with the pieces kept.
          p.board.stopPlayerRun();
          p.board.setChoices(p.choices);
          p.state = 'build';
          renderPanel(p);
          sendProgress(p);
          return;
        }
        // Leave the wreck where it failed, then ask to try the same puzzle again.
        if (!game.roundOver && p.state === 'crashed') offerRetry(p, reason);
      } else if (game.mode === 'single') {
        singleResult(p);
      }
    },
  });
}

let swallowVoice = false;

function flashCrash() {
  const el = $('#crash-flash');
  el.hidden = false;
  el.classList.remove('go');
  void el.offsetWidth;
  el.classList.add('go');
}

/** Clear this player's pieces and put the train back at START. Same puzzle. */
function retryPlayer(p) {
  if (!game || !p || game.roundOver) return;
  if (p.state !== 'failed' && p.state !== 'crashed') return;
  swallowVoice = true;
  queueMicrotask(() => { swallowVoice = false; });
  clearTimeout(p.autoTimer);
  if (modalButtons.some((b) => /retry/i.test(b.label))) hideModal();
  p.choices = [];
  p.state = 'build';
  p.board.stopPlayerRun();
  p.board.setChoices([]);
  renderPanel(p);
  sendProgress(p);
  sfx.undo();
}

function offerRetry(p, reason) {
  if (!game || game.roundOver || p.state === 'won') return;
  p.state = 'failed';
  renderPanel(p);
  sendProgress(p);
  // Split screen: a shared dialog would freeze the other players. Their banner is the prompt.
  if (game.players.length > 1) return;
  if (modalOpen() && modalButtons.some((b) => /Resume/.test(b.label))) return;
  const [title, sub] = CRASH_TEXT[reason] || CRASH_TEXT.offtrack;
  const quit = game.mode === 'online'
    ? { label: 'Leave', cls: 'c-red', onClick: leaveOnline }
    : { label: '🏠 Menu', cls: 'c-blue', onClick: () => goMenu(game.campaign ? 'levels' : 'title') };
  showModal(`<h2>${title}</h2><p>${esc(sub)}</p><p>Press <b>Retry</b>, or say “retry”, to try this puzzle again.</p>`, [
    { label: '↺ Retry', cls: 'c-orange', onClick: () => retryPlayer(p) },
    quit,
  ]);
}

function arrived(p) {
  const time = (performance.now() - game.startTime) / 1000;
  p.time = time;
  p.state = 'won';
  sfx.win();
  renderPanel(p);
  if (game.mode === 'local') {
    if (game.roundOver) return;
    game.roundOver = true;
    p.score++;
    for (const q of game.players) { clearTimeout(q.autoTimer); if (q !== p && q.state === 'build') q.state = 'done'; renderPanel(q); }
    sfx.roundWin();
    setTimeout(() => localRoundOver(p), 1600);
  } else if (game.mode === 'online') {
    sendProgress(p);
    net.send({ t: 'arrived', time, round: game.round });
  }
}

function singleResult(p) {
  const stars = Math.max(1, 3 - p.crashes - p.hints);
  const n = game.campaign;
  if (n) {
    save.stars[n] = Math.max(save.stars[n] || 0, stars);
    persist();
  }
  const starHtml = `<div class="stars">${[0, 1, 2].map((i) => `<span class="${i < stars ? 'on' : ''}">★</span>`).join('')}</div>`;
  const msg = ['', 'You made it!', 'Great driving!', 'Perfect run!'][stars];
  const body = `<h2>🎉 ${msg}</h2>${starHtml}<p>⏱ ${p.time.toFixed(1)}s · 💥 ${p.crashes} crash${p.crashes === 1 ? '' : 'es'} · 💡 ${p.hints} hint${p.hints === 1 ? '' : 's'}</p>`;
  if (n) {
    const btns = [];
    if (n < TOTAL_LEVELS) btns.push({ label: 'Next level ▶', onClick: () => startSingle({ campaign: n + 1 }) });
    btns.push({ label: '↺ Replay', cls: 'c-orange', onClick: () => startSingle({ campaign: n }) });
    btns.push({ label: '🗺️ Levels', cls: 'c-blue', onClick: () => goMenu('levels') });
    showModal(body + (n === TOTAL_LEVELS ? '<p><b>You finished every level! 🏆</b></p>' : ''), btns);
  } else {
    const d = game.difficulty;
    showModal(body, [
      { label: 'New puzzle ▶', onClick: () => startSingle({ difficulty: d }) },
      { label: '🏠 Menu', cls: 'c-blue', onClick: () => goMenu() },
    ]);
  }
}

function scoreTable(players, winnerId) {
  const rows = [...players].sort((a, b) => b.score - a.score)
    .map((p) => `<tr><td><span class="dot" style="--pc:${p.color}"></span>${esc(p.name)}${p.id !== undefined && p.id === winnerId ? ' 🏆' : ''}</td><td>★ ${p.score}</td></tr>`).join('');
  return `<table class="score-table">${rows}</table>`;
}

function localRoundOver(winner) {
  if (!game || game.mode !== 'local') return;
  const final = game.round >= game.rounds;
  const players = game.players;
  if (!final) {
    showModal(`<h2>🏆 ${esc(winner.name)} wins!</h2><p>Round ${game.round} of ${game.rounds} · ${winner.time.toFixed(1)}s</p>${scoreTable(players)}`, [
      { label: 'Next round ▶', onClick: () => { hideModal(); startLocalRound(players); } },
      { label: '🏠 Menu', cls: 'c-blue', onClick: () => goMenu() },
    ], { auto: { ms: 6000 } });
  } else {
    const best = Math.max(...players.map((p) => p.score));
    const champs = players.filter((p) => p.score === best).map((p) => esc(p.name));
    showModal(`<h2>👑 ${champs.join(' & ')} ${champs.length > 1 ? 'tie!' : 'wins the race!'}</h2>${scoreTable(players)}`, [
      { label: '↺ Play again', onClick: () => { hideModal(); startLocalRound(null); } },
      { label: '🏠 Menu', cls: 'c-blue', onClick: () => goMenu() },
    ]);
    sfx.win();
  }
}

// ---------------- online ----------------
function sendProgress(p) {
  if (!game || game.mode !== 'online') return;
  net.send({ t: 'progress', filled: p.board.sim.used || 0, total: game.level.gapCount, status: p.state });
}

function renderOpponents() {
  const box = $('#opponents');
  if (!online || !game || game.mode !== 'online') { box.hidden = true; return; }
  box.hidden = false;
  const icon = { build: '🛠️', running: '🚂', crashed: '💥', failed: '💥', won: '🏁', done: '⌛' };
  box.innerHTML = online.players.filter((p) => p.id !== net.id).map((p) => {
    const o = online.opp[p.id] || {};
    return `<div class="opp" style="--pc:${p.color}"><span class="nm">${esc(p.name)}</span><span class="pr">${icon[o.status] || '🛠️'} ${o.filled ?? 0}/${o.total ?? game.level.gapCount}</span><span class="sc">★${p.score}</span></div>`;
  }).join('') || '<div class="opp" style="--pc:#aaa"><span class="nm">Waiting for friends…</span></div>';
}

function renderLobby() {
  if (!online) return;
  $('#lobby-code').textContent = online.code;
  const link = `${location.origin}${location.pathname}?room=${online.code}`;
  $('#lobby-link').textContent = link;
  $('#lobby-players').innerHTML = online.players.map((p) => `<li style="--pc:${p.color}"><span class="dot"></span>${esc(p.name)}${p.id === net.id ? ' (you)' : ''}${p.id === online.hostId ? '<span class="host">👑 host</span>' : ''}</li>`).join('');
  const host = online.hostId === net.id;
  $('#lobby-diff').value = online.difficulty;
  $('#lobby-rounds').value = String(online.rounds);
  $('#lobby-diff').disabled = $('#lobby-rounds').disabled = !host;
  $('#lobby-start').hidden = !host;
  $('#lobby-wait').hidden = host;
  $('#lobby-start').textContent = online.players.length < 2 ? '🚂 Start (solo practice)' : `🚂 Start game (${online.players.length} players)`;
}

async function onlineConnect() {
  const name = ($('#online-name').value.trim() || 'Engineer').slice(0, 16);
  save.name = name;
  persist();
  $('#online-status').textContent = 'Connecting…';
  try {
    await net.connect();
    $('#online-status').textContent = '';
    return name;
  } catch (e) {
    $('#online-status').textContent = '⚠️ ' + e.message + ' Start it with “npm start”.';
    return null;
  }
}

$('#online-create').addEventListener('click', async () => {
  sfx.click();
  const name = await onlineConnect();
  if (name) net.send({ t: 'create', name });
});
$('#online-join').addEventListener('click', async () => {
  sfx.click();
  const code = $('#online-code').value.trim().toUpperCase();
  if (code.length !== 4) { $('#online-status').textContent = 'Type the 4-letter room code.'; return; }
  const name = await onlineConnect();
  if (name) net.send({ t: 'join', code, name });
});
$('#online-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#online-join').click(); });
$('#lobby-leave').addEventListener('click', () => leaveOnline());
$('#lobby-copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('#lobby-link').textContent); toast('Link copied! 📋', 'Send it to your friends', 'good'); }
  catch { toast('Copy failed', 'Select the link and copy it', 'bad'); }
});
$('#lobby-diff').addEventListener('change', () => net.send({ t: 'settings', difficulty: $('#lobby-diff').value, rounds: online.rounds }));
$('#lobby-rounds').addEventListener('change', () => net.send({ t: 'settings', difficulty: online.difficulty, rounds: Number($('#lobby-rounds').value) }));
$('#lobby-start').addEventListener('click', () => { sfx.click(); net.send({ t: 'start' }); });

function leaveOnline() {
  net.send({ t: 'leave' });
  net.close();
  online = null;
  goMenu();
}

net.on('room', (m) => {
  const prevState = online?.state;
  online = { ...(online || { opp: {} }), code: m.code, hostId: m.hostId, players: m.players, difficulty: m.difficulty, rounds: m.rounds, state: m.state, round: m.round };
  if (m.state === 'lobby') {
    if (game?.mode === 'online' || prevState !== 'lobby' || $('#scr-lobby').hidden) {
      if (game) { endGame(); hideModal(); startDemo(); }
      show('lobby');
    }
    renderLobby();
  }
  renderOpponents();
});
net.on('error', (m) => { $('#online-status').textContent = '⚠️ ' + m.msg; toast('Oops', m.msg, 'bad'); });
net.on('left', (m) => { if (online) { delete online.opp[m.id]; toast(`${m.name} left`, '', '', { life: 1.4 }); } });
net.on('progress', (m) => { if (!online) return; online.opp[m.id] = m; renderOpponents(); });
net.on('run', (m) => {
  if (!game || game.mode !== 'online' || m.round !== game.round) return;
  const who = online.players.find((p) => p.id === m.id);
  game.players[0].board.run(m.choices, { ghost: true, color: who?.color || '#888' });
});
net.on('round', (m) => {
  if (!online) return;
  online.opp = {};
  online.players = m.players;
  const level = generateLevel(randomParams(m.difficulty, m.seed));
  const meInfo = m.players.find((p) => p.id === net.id) || { name: save.name, color: PLAYER_COLORS[0], score: 0 };
  const me = makePlayer(0, meInfo.name + ' (you)', meInfo.color, 'net', { score: meInfo.score, id: net.id });
  beginMatch({ mode: 'online', level, players: [me], title: 'Online race', roundLabel: `Round ${m.round}/${m.rounds}`, difficulty: m.difficulty });
  game.round = m.round;
  game.rounds = m.rounds;
  renderOpponents();
  countdown(() => sendProgress(me));
});
net.on('roundOver', (m) => {
  if (!online) return;
  online.players = m.players;
  if (!game || game.mode !== 'online') return;
  game.roundOver = true;
  const me = game.players[0];
  const mine = m.players.find((p) => p.id === net.id);
  if (mine) me.score = mine.score;
  for (const p of game.players) { clearTimeout(p.autoTimer); if (p.state === 'build') p.state = 'done'; renderPanel(p); }
  renderOpponents();
  const youWon = m.winnerId === net.id;
  if (youWon) sfx.roundWin();
  const host = online.hostId === net.id;
  setTimeout(() => {
    if (!game || game.mode !== 'online') return;
    const title = youWon ? '🏆 You win the round!' : `🏁 ${esc(m.winnerName)} wins!`;
    const table = scoreTable(m.players, m.winnerId);
    if (!m.final) {
      const body = `<h2>${title}</h2><p>Round ${m.round} of ${m.rounds} · ${m.time.toFixed(1)}s</p>${table}`;
      if (host) showModal(body, [{ label: 'Next round ▶', onClick: () => { hideModal(); net.send({ t: 'next' }); } }, { label: 'Leave', cls: 'c-red', onClick: leaveOnline }], { auto: { ms: 7000 } });
      else showModal(body + '<p>Next round starting soon…</p>', [{ label: 'Leave', cls: 'c-red', onClick: leaveOnline }]);
    } else {
      const best = Math.max(...m.players.map((p) => p.score));
      const champs = m.players.filter((p) => p.score === best);
      const body = `<h2>👑 ${champs.map((p) => esc(p.name)).join(' & ')} ${champs.length > 1 ? 'tie!' : 'wins!'}</h2><p>Game over</p>${table}`;
      if (host) showModal(body, [{ label: '↺ Play again', onClick: () => { hideModal(); net.send({ t: 'start' }); } }, { label: '🏠 Lobby', cls: 'c-blue', onClick: () => net.send({ t: 'lobby' }) }, { label: 'Leave', cls: 'c-red', onClick: leaveOnline }]);
      else showModal(body + '<p>Waiting for the host…</p>', [{ label: 'Leave', cls: 'c-red', onClick: leaveOnline }]);
      sfx.win();
    }
  }, youWon ? 1600 : 900);
});
net.on('close', () => {
  if (online) {
    online = null;
    toast('Disconnected', 'Lost connection to the game server', 'bad', { life: 2.5 });
    goMenu();
  }
});

// ---------------- level select ----------------
let worldTab = 0;
function unlocked(n) {
  if (save.settings.unlock || n === 1) return true;
  if ((n - 1) % LEVELS_PER_WORLD === 0) return true; // first level of every world
  return !!save.stars[n - 1];
}
function renderLevels() {
  const total = Object.values(save.stars).reduce((a, b) => a + b, 0);
  $('#total-stars').textContent = `★ ${total} / ${TOTAL_LEVELS * 3}`;
  const wc = ['#2fb36b', '#ff8a2a', '#2f7fe0', '#c2408a'];
  $('#worlds').innerHTML = WORLDS.map((w, i) => {
    const got = Array.from({ length: LEVELS_PER_WORLD }, (_, k) => save.stars[i * LEVELS_PER_WORLD + k + 1] || 0).reduce((a, b) => a + b, 0);
    return `<button class="world ${i === worldTab ? 'on' : ''}" data-w="${i}" style="--wc:${wc[i]}"><i>${w.icon}</i><b>${w.name}</b><small>${w.blurb} · ★${got}</small></button>`;
  }).join('');
  $$('#worlds .world').forEach((b) => b.addEventListener('click', () => { sfx.click(); worldTab = Number(b.dataset.w); renderLevels(); }));
  let html = '';
  for (let k = 1; k <= LEVELS_PER_WORLD; k++) {
    const n = worldTab * LEVELS_PER_WORLD + k;
    const st = save.stars[n] || 0;
    const open = unlocked(n);
    html += `<button class="lvl ${open ? '' : 'locked'}" data-n="${n}" style="--wc:${wc[worldTab]}">${open ? n : '🔒'}<span class="st">${open ? [0, 1, 2].map((i) => (i < st ? '<b>★</b>' : '★')).join('') : ''}</span></button>`;
  }
  $('#level-grid').innerHTML = html;
  $$('#level-grid .lvl').forEach((b) => b.addEventListener('click', () => {
    const n = Number(b.dataset.n);
    if (!unlocked(n)) { sfx.error(); toast('Locked 🔒', 'Finish the level before it first', 'bad'); return; }
    sfx.click();
    startSingle({ campaign: n });
  }));
}

$$('#scr-quick [data-diff]').forEach((b) => b.addEventListener('click', () => { sfx.click(); startSingle({ difficulty: b.dataset.diff }); }));

// ---------------- local setup ----------------
function renderLocalSetup() {
  const keys = LOCAL_KEYS[localCfg.n];
  $$('#local-count button').forEach((b) => b.classList.toggle('on', Number(b.dataset.n) === localCfg.n));
  $('#local-players').innerHTML = keys.map((k, i) => `
    <div class="lp" style="--pc:${PLAYER_COLORS[i]}">
      <span class="tag">P${i + 1}</span>
      <input data-i="${i}" value="${esc(localCfg.names[i])}" maxlength="14">
      <div class="keys">${KEYSETS[k].label}${i === 0 ? '' : ''}</div>
    </div>`).join('');
  $$('#local-players input').forEach((inp) => inp.addEventListener('input', () => { localCfg.names[Number(inp.dataset.i)] = inp.value; renderVoiceSelect(); }));
  $('#local-diff').value = localCfg.difficulty;
  $('#local-rounds').value = String(localCfg.rounds);
  renderVoiceSelect();
}
function renderVoiceSelect() {
  const sel = $('#local-voice');
  sel.innerHTML = '<option value="-1">Nobody</option>' + Array.from({ length: localCfg.n }, (_, i) => `<option value="${i}">${esc(localCfg.names[i] || 'P' + (i + 1))}</option>`).join('');
  if (localCfg.voice >= localCfg.n) localCfg.voice = 0;
  sel.value = String(localCfg.voice);
}
$$('#local-count button').forEach((b) => b.addEventListener('click', () => { sfx.click(); localCfg.n = Number(b.dataset.n); renderLocalSetup(); }));
$('#local-diff').addEventListener('change', (e) => { localCfg.difficulty = e.target.value; });
$('#local-rounds').addEventListener('change', (e) => { localCfg.rounds = Number(e.target.value); });
$('#local-voice').addEventListener('change', (e) => { localCfg.voice = Number(e.target.value); });
$('#local-start').addEventListener('click', () => { sfx.click(); unlockAudio(); startLocalRound(null); });

// ---------------- settings ----------------
function renderSettings() {
  const s = save.settings;
  $('#set-lang').innerHTML = VOICE_LANGS.map((l) => `<option value="${l.code}">${l.label}</option>`).join('');
  $('#set-lang').value = s.lang;
  $('#set-engine').value = s.engine;
  renderEngineNote();
  $('#set-autogo').checked = s.autoGo;
  $('#set-cross').checked = s.cross;
  $('#set-sound').checked = s.sound;
  $('#set-unlock').checked = s.unlock;
}
$('#set-lang').addEventListener('change', (e) => { save.settings.lang = e.target.value; persist(); restartMic(); renderEngineNote(); });
$('#set-engine').addEventListener('change', (e) => {
  save.settings.engine = e.target.value;
  persist();
  renderEngineNote();
  // Start the one-time download now so the first game doesn't wait for it.
  if (e.target.value === 'offline' && OfflineVoice.handles(save.settings.lang)) {
    prepareOfflineModel().then(() => { toast('Offline voice ready ✅', 'Works without internet from now on', 'good'); renderEngineNote(); })
      .catch(() => toast('Download failed', 'Check the connection and try again', 'bad'));
  }
  restartMic();
});
// Apply a language or engine change straight away if the mic is on.
function restartMic() {
  if (!voice.active) { engines.browser.setLang(save.settings.lang); return; }
  voice.stop();
  startMic();
}
function renderEngineNote() {
  const { engine, lang } = save.settings;
  const en = OfflineVoice.handles(lang);
  let t;
  if (engine === 'offline' && !en) t = 'Offline voice is English only, so this language uses the browser’s voice.';
  else if (engine === 'offline') {
    const p = getModelProgress();
    t = p.active && !p.done
      ? `Downloading offline voice… ${Math.min(99, Math.round(100 * p.loaded / (p.total || 1)))}%`
      : 'Runs on this device: quick, private and works without internet. Downloads 28 MB once, then stays on the device.';
  }
  else if (engine === 'browser') t = engines.browser.onDevice ? 'Your browser recognises this language on the device.' : 'Uses Google (Chrome) or Apple (Safari) speech recognition. Needs internet.';
  else t = en ? 'Uses the browser’s voice, and switches to offline voice when there’s no internet.' : 'Uses the browser’s voice (Cantonese and Mandarin need internet).';
  $('#set-engine-note').textContent = t;
}
$('#set-autogo').addEventListener('change', (e) => { save.settings.autoGo = e.target.checked; persist(); });
$('#set-cross').addEventListener('change', (e) => { save.settings.cross = e.target.checked; persist(); });
$('#set-sound').addEventListener('change', (e) => { save.settings.sound = e.target.checked; setSound(e.target.checked); persist(); syncSoundBtn(); });
$('#set-unlock').addEventListener('change', (e) => { save.settings.unlock = e.target.checked; persist(); });
$('#set-reset').addEventListener('click', () => {
  if (!confirm('Reset all stars and progress?')) return;
  save.stars = {};
  persist();
  toast('Progress reset', '', '');
});

// ---------------- top bar ----------------
function syncSoundBtn() { $('#btn-sound').textContent = save.settings.sound ? '🔊' : '🔇'; }
syncSoundBtn();
$('#btn-sound').addEventListener('click', () => { save.settings.sound = !save.settings.sound; setSound(save.settings.sound); persist(); syncSoundBtn(); });
$('#btn-menu').addEventListener('click', () => pauseMenu());
bindMicButton($('#btn-mic'));

function pauseMenu() {
  if (!game) return;
  const g = game;
  const btns = [{ label: '▶ Resume', onClick: hideModal }];
  if (g.mode === 'single') btns.push({ label: '↺ Restart', cls: 'c-orange', onClick: () => (g.campaign ? startSingle({ campaign: g.campaign }) : startSingle({ difficulty: g.difficulty })) });
  if (g.mode === 'online') btns.push({ label: 'Leave room', cls: 'c-red', onClick: leaveOnline });
  else btns.push({ label: '🏠 Menu', cls: 'c-blue', onClick: () => goMenu(g.campaign ? 'levels' : 'title') });
  showModal(`<h2>⏸ Paused</h2><p>${esc($('#tb-level').textContent)}</p>`, btns);
}

// ---------------- voice ----------------
function voicePlayer() {
  if (!game) return null;
  if (game.mode === 'local') return game.players[localCfg.voice] || null;
  return game.players[0];
}
function pickEngine() {
  const { engine, lang } = save.settings;
  const offlineOk = engines.offline.supported && OfflineVoice.handles(lang);
  if (engine === 'offline' && offlineOk) return engines.offline;
  if (engine === 'browser' || !offlineOk) return engines.browser;
  // auto: the browser's voice when it can work right now, otherwise the offline model
  const b = engines.browser;
  return b.supported && (navigator.onLine !== false || b.onDevice) ? b : engines.offline;
}
function startMic() {
  unlockAudio();
  voice = pickEngine();
  if (!voice.supported) { toast('Voice not available', 'Try Chrome, Edge or Safari for voice control', 'bad', { life: 2.6 }); return; }
  voice.start(save.settings.lang);
  save.settings.micOn = true;
  persist();
  syncMic();
}
function stopMic() {
  voice.stop();
  save.settings.micOn = false;
  persist();
  syncMic();
}
function toggleMic() {
  if (voice.active) stopMic();
  else startMic();
}
// Turn the mic back on for a new game if it was on last time and the page already has permission.
async function resumeMic() {
  if (!save.settings.micOn || voice.active) return;
  try {
    const perm = await navigator.permissions?.query({ name: 'microphone' });
    if (perm?.state === 'granted' && !voice.active && game) startMic();
  } catch { /* permissions API not available: wait for a tap */ }
}
// Tap = mic on/off. Press and hold = talk while held (push-to-talk), mic goes off when released.
function bindMicButton(btn) {
  let downAt = 0;
  let pressStarted = false;
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    downAt = performance.now();
    pressStarted = !voice.active;
    if (pressStarted) startMic();
  });
  const release = () => {
    if (!downAt) return;
    const held = performance.now() - downAt;
    downAt = 0;
    if (!pressStarted) stopMic();
    // Let the last word finish before stopping.
    else if (held > 600) setTimeout(() => { if (voice.active) stopMic(); }, 700);
  };
  btn.addEventListener('pointerup', release);
  btn.addEventListener('pointercancel', release);
  btn.addEventListener('contextmenu', (e) => e.preventDefault()); // long-press menu on phones
  btn.addEventListener('click', (e) => { e.preventDefault(); if (e.detail === 0) toggleMic(); btn.blur(); }); // keyboard Enter
}
function syncMic() {
  $('#btn-mic').classList.toggle('on', voice.active);
  $('#voice-bubble').hidden = !voice.active || !game;
  game?.players.forEach(renderPanel);
}
let bubbleTimer = null;
function bubble(html) {
  $('#vb-text').innerHTML = html;
  clearTimeout(bubbleTimer);
  bubbleTimer = setTimeout(() => { $('#vb-text').innerHTML = hintText(); }, 3500);
}
function hintText() {
  return save.settings.lang.startsWith('zh') ? 'Say: “直行… 左轉… 右轉… 開車”' : 'Say: “straight… left… right… start”';
}
let voiceWaiting = false;
onModelProgress((p) => {
  if (!$('#scr-settings').hidden) renderEngineNote();
  if (!voiceWaiting) return;
  $('#vb-text').textContent = p.done ? 'Preparing offline voice…' : `Downloading voice… ${Math.min(99, Math.round(100 * p.loaded / (p.total || 1)))}%`;
});
function onVoiceState(s, detail) {
  voiceWaiting = s === 'loading';
  if (s === 'loading') {
    const p = getModelProgress();
    $('#vb-text').textContent = !p.done && p.total ? `Downloading voice… ${Math.min(99, Math.round(100 * p.loaded / p.total))}%` : 'Preparing offline voice…';
    if (!p.done) toast('Offline voice 🎤', 'Downloading the voice model. It stays on this device after that.', '', { life: 3.5 });
  }
  if (s === 'listening') { $('#vb-text').innerHTML = hintText(); }
  if (s === 'denied') toast('Microphone blocked 🎤', 'Allow the microphone for this page (needs localhost or https)', 'bad', { life: 3.5 });
  if (s === 'unsupported') toast('Voice not available', 'Try Chrome, Edge or Safari for voice control', 'bad');
  if (s === 'error' && detail === 'offline-model') toast('Offline voice failed', 'Could not load the voice model. Check the connection and try again.', 'bad', { life: 3.5 });
  if (s === 'error' && detail === 'network') {
    // The browser's voice needs its online service. In auto mode, switch to the offline model.
    if (save.settings.engine === 'auto' && voice === engines.browser && engines.offline.supported && OfflineVoice.handles(save.settings.lang)) {
      engines.browser.stop();
      voice = engines.offline;
      voice.start(save.settings.lang);
      toast('Switched to offline voice', 'No internet for the browser’s voice', '', { life: 3 });
    } else toast('Voice needs internet', 'Or choose “Offline” voice in Settings (English)', 'bad', { life: 3 });
  }
  syncMic();
}
function onVoiceTranscript(text) {
  bubble(`“${esc(text)}”`);
}
function onVoiceDirection(c) {
  const p = voicePlayer();
  if (!p || p.state !== 'build' || modalOpen()) return;
  action(p, c);
  navigator.vibrate?.(30);
  const span = `<span class="cmd">${CHOICE_ICONS[c]} ${CHOICE_NAMES[c]}</span>`;
  $('#vb-text').insertAdjacentHTML('beforeend', span);
}
function onVoiceControl(c) {
  if (swallowVoice) return;
  navigator.vibrate?.([20, 40, 20]);
  if (modalOpen()) {
    if (c === 'RETRY') {
      const retryBtn = modalButtons.find((b) => /retry/i.test(b.label));
      (retryBtn || modalButtons[0])?.onClick();
      return;
    }
    if (['NEXT', 'GO'].includes(c) && modalButtons[0]) modalButtons[0].onClick();
    return;
  }
  const p = voicePlayer();
  if (!p) return;
  if (c === 'RETRY') {
    if (p.state === 'failed' || p.state === 'crashed') retryPlayer(p);
    return;
  }
  if (c === 'NEXT') return;
  action(p, c);
}
for (const e of Object.values(engines)) {
  e.onState = (s, detail) => { if (e === voice) onVoiceState(s, detail); };
  e.onTranscript = (t) => e === voice && onVoiceTranscript(t);
  e.onDirection = (c) => e === voice && onVoiceDirection(c);
  e.onControl = (c) => e === voice && onVoiceControl(c);
}

// ---------------- keyboard ----------------
function keyAction(code, keyset) {
  const ks = KEYSETS[keyset];
  for (const a of ['S', 'L', 'R', 'UNDO', 'GO', 'HINT', 'CLEAR']) if (ks[a]?.includes(code)) return a;
  return null;
}
window.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
  unlockAudio();
  if (modalOpen()) {
    if (e.code === 'Enter' || e.code === 'Space' || e.code === 'NumpadEnter') { e.preventDefault(); modalButtons[0]?.onClick(); }
    else if (e.code === 'Escape' && game && modalButtons[0]?.label.includes('Resume')) hideModal();
    return;
  }
  if (!game) return;
  if (e.code === 'Escape') { pauseMenu(); return; }
  if (e.code === 'KeyM') { toggleMic(); return; }
  for (const p of game.players) {
    const a = keyAction(e.code, p.keyset);
    if (a) {
      e.preventDefault();
      if (e.repeat) return;
      action(p, a);
      return;
    }
  }
});

// ---------------- gamepads ----------------
const padPrev = {};
function pollGamepads() {
  if (!game || !navigator.getGamepads) return;
  for (const pad of navigator.getGamepads()) {
    if (!pad) continue;
    const prev = padPrev[pad.index] || {};
    const now = {
      S: pad.buttons[12]?.pressed || pad.axes[1] < -0.6,
      UNDO: pad.buttons[13]?.pressed || pad.buttons[1]?.pressed || pad.axes[1] > 0.6,
      L: pad.buttons[14]?.pressed || pad.axes[0] < -0.6,
      R: pad.buttons[15]?.pressed || pad.axes[0] > 0.6,
      GO: pad.buttons[0]?.pressed || pad.buttons[9]?.pressed,
    };
    padPrev[pad.index] = now;
    const p = game.mode === 'local' ? game.players[pad.index] : game.players[0];
    for (const a of Object.keys(now)) {
      if (now[a] && !prev[a]) {
        if (modalOpen()) { if (a === 'GO') modalButtons[0]?.onClick(); }
        else if (p) action(p, a);
      }
    }
  }
}

// ---------------- pointer picking ----------------
let downAt = null;
function viewAt(x, y) { return views.find((v) => v.player && x >= v.rect.x && x < v.rect.x + v.rect.w && y >= v.rect.y && y < v.rect.y + v.rect.h); }
function cellAt(v, x, y) {
  const nx = ((x - v.rect.x) / v.rect.w) * 2 - 1;
  const ny = -((y - v.rect.y) / v.rect.h) * 2 + 1;
  return v.board.pick(nx, ny);
}
canvas.addEventListener('pointerdown', (e) => { downAt = { x: e.clientX, y: e.clientY }; unlockAudio(); });
canvas.addEventListener('pointerup', (e) => {
  if (!downAt || !game) return;
  const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
  downAt = null;
  if (moved > 6) return;
  const v = viewAt(e.clientX, e.clientY);
  if (!v) return;
  const c = cellAt(v, e.clientX, e.clientY);
  if (!c) return;
  const p = v.player;
  if (p.state !== 'build' || game.locked || game.roundOver) return;
  const sim = p.board.sim;
  const step = sim.steps.find((s) => s.gap !== undefined && s.x === c.x && s.y === c.y);
  if (step) {
    const order = ['S', 'L', 'R'];
    p.choices[step.choice] = order[(order.indexOf(p.choices[step.choice]) + 1) % 3];
    sfx.place();
    applyChoices(p);
  } else if (sim.next && sim.next.x === c.x && sim.next.y === c.y) {
    action(p, 'S');
  } else if (game.level.gaps.some((g) => g.x === c.x && g.y === c.y)) {
    toastFor(p, 'Not yet!', 'Fill the glowing piece first', '', 1.2);
  }
});
canvas.addEventListener('pointermove', (e) => {
  if (!game || e.buttons) return;
  const v = viewAt(e.clientX, e.clientY);
  const c = v && cellAt(v, e.clientX, e.clientY);
  const hot = c && game.level.gaps.some((g) => g.x === c.x && g.y === c.y);
  canvas.style.cursor = hot ? 'pointer' : '';
});

// ---------------- render loop ----------------
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  pollGamepads();
  const H = window.innerHeight;
  renderer.setScissorTest(false);
  renderer.setClearColor('#ffffff', 1);
  renderer.clear();
  renderer.setScissorTest(true);
  for (const v of views) {
    if (!v.rect) continue;
    v.board.update(dt);
    v.onFrame?.(dt);
    v.controls?.update();
    const { x, y, w, h } = v.rect;
    renderer.setViewport(x, H - y - h, w, h);
    renderer.setScissor(x, H - y - h, w, h);
    const cam = v.board.camera;
    const sh = v.board.shake;
    const saved = sh > 0 ? cam.position.clone() : null;
    if (sh > 0) cam.position.add(new THREE.Vector3((Math.random() - 0.5) * sh, (Math.random() - 0.5) * sh, 0));
    renderer.render(v.board.scene, cam);
    if (saved) cam.position.copy(saved);
  }
  if (game && !game.locked && !game.roundOver && game.mode !== 'menu') {
    const p = game.players[0];
    if (p.state !== 'won') $('#tb-timer').textContent = '⏱ ' + ((now - game.startTime) / 1000).toFixed(1);
  }
}

// ---------------- boot ----------------
startDemo();
show('title');
const roomParam = new URLSearchParams(location.search).get('room');
if (roomParam) { show('online'); $('#online-code').value = roomParam.toUpperCase().slice(0, 4); }
requestAnimationFrame(frame);
setTimeout(() => $('#loading').classList.add('gone'), 300);
// On a fast link, fetch the voice archive in the background as soon as the title screen is up.
// Metered and slow connections wait until someone actually turns offline voice on.
function maybePreloadVoice() {
  const { engine, lang } = save.settings;
  const useful = (engine === 'offline' || engine === 'auto') && lang.startsWith('en');
  if (!useful || !connectionIsCheap()) return;
  preloadOfflineModel().catch(() => {});
}
if (typeof requestIdleCallback === 'function') requestIdleCallback(() => maybePreloadVoice(), { timeout: 2500 });
else setTimeout(maybePreloadVoice, 300);

// ---------------- install as an app ----------------
if ('serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname))) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
let installPrompt = null;
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const iOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  $('#btn-install').hidden = false;
});
if (iOS && !standalone) $('#btn-install').hidden = false; // Safari has no install prompt; show how instead
$('#btn-install').addEventListener('click', async () => {
  if (installPrompt) {
    installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    if (outcome === 'accepted') $('#btn-install').hidden = true;
    installPrompt = null;
  } else {
    toast('Add to Home Screen 📲', 'In Safari tap the Share button ⬆️, then “Add to Home Screen”', '', { life: 5 });
  }
});
window.addEventListener('appinstalled', () => { $('#btn-install').hidden = true; });

window.__rq = { get game() { return game; }, get views() { return views; }, action, startSingle, get voice() { return voice; }, engines };
