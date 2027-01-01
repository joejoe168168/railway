// Rail Quest — app shell: menus, game modes, input (tap / keys / gamepad / voice), HUD and rendering.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { generateLevel, campaignParams, randomParams, WORLDS, LEVELS_PER_WORLD, TOTAL_LEVELS, DIFFICULTY, CHOICE_ICONS, CHOICE_NAMES, opp, relTurn, turn, DX, DY } from './level.js';
import { Board } from './world.js';
import { quality, detectTier, fpsWatch } from './quality.js';
import { horn, sfx, setSound, setSfxVolume, setMusicVolume, unlockAudio, rainSound } from './audio.js';
import { photoCrop, snapshot, deliver } from './photo.js';
import { music } from './music.js';
import { Voice, VOICE_LANGS } from './voice.js';
import { OfflineVoice, prepareOfflineModel, preloadOfflineModel, connectionIsCheap, onModelProgress, getModelProgress, modelSaved } from './voice-offline.js';
import { Net, CLIENT_PROTOCOL, runCountdown } from './net.js';
import { RaceLink } from './racelink.js';
import { roomUi } from './roomui.js';
import { rankRows, resultRows, champions, progressStatus, resultToApply, whileLive, resultsActions, failedAdvance, settleLocal } from './standings.js';
import { makeTrain, patternTexture, trackGeoms, M } from './models.js';
import { PAINTS, PATTERN_SHOP, ENGINES, hasEngine, ADDONS, CHECKIN_REWARDS, REPAIR_PRICE, readSave, exportSave, importSave, journeyStats, dailyWin, levelCoins, rankedTime, maxCondition, turboSpeed, skinOf, hasPattern, parTimes, starsFor, checkIn, checkInDue, dailyChallenge, totalStars, today,
  GADGETS, GADGET_PACK, todaysTrip, tripWin, skillUpdate, TRIP_BONUS, RESET_STARS_CONFIRM, RESET_STARS_DONE, resetAdventureStars, MISSION_COINS, MISSION_BONUS, todaysMissions, missionEvent, swapMission, STICKERS, STICKER_GROUPS, STICKER_COINS, stickerEvent,
  AVATARS, avatarIcon, avatarName, hasAvatar, avatarOf } from './progress.js';

import { ARCADE, ArcadeRun, arcadeInfo } from './arcade.js';
import { esc } from './util.js';
import { t, key, setUiLang, uiLang, browserLang, translatePage, UI_LANGS } from './i18n.js';
import { moveFocus, nudge, trapTab } from './focus.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const randSeed = () => Math.floor(Math.random() * 2 ** 31);

// ---------------- saved data ----------------
const STORE_KEY = 'railquest.v1';
let savedText = null; // what storage holds, as far as this tab knows
const save = (() => {
  try { savedText = localStorage.getItem(STORE_KEY); } catch { /* private mode */ }
  const s = readSave(savedText);
  if (savedText === null) { // the very first visit; after that the choice is the player's
    s.settings.uiLang = browserLang(navigator.language);
    if (s.settings.uiLang === 'zh') s.settings.lang = /tw$/i.test(navigator.language) ? 'zh-TW' : 'zh-HK'; // voice commands too
  }
  return s;
})();
let adopting = false, saveWarned = false;
function persist() {
  if (adopting) return;
  const text = JSON.stringify(save);
  if (text === savedText) return;
  try { localStorage.setItem(STORE_KEY, text); savedText = text; } catch {
    // storage is full or blocked: the game plays on, but say once that it will not remember
    if (!saveWarned) { saveWarned = true; setTimeout(() => toast(t('⚠️ Progress can’t be saved'), t('This browser is blocking storage, or it is full'), 'bad', { life: 5 }), 1500); }
  }
}
/**
 * Take over another version of the save: from another tab (which would otherwise be overwritten by this tab's
 * next save, losing what was won there) or from an import. Objects of running mini-games keep their identity.
 */
function adoptSave(next, text = null) {
  for (const [id, data] of Object.entries(next.arcade)) {
    const mine = save.arcade[id];
    if (!mine) continue;
    for (const k of Object.keys(mine)) delete mine[k];
    next.arcade[id] = Object.assign(mine, data);
  }
  for (const k of Object.keys(save)) delete save[k];
  Object.assign(save, next);
  if (text !== null) savedText = text;
  applySettings();
  const open = SCREENS.find((s) => !$('#scr-' + s).hidden);
  if (open && open !== 'lobby' && open !== 'online') renderScreen(open);
  game?.players.forEach(renderPanel);
}
window.addEventListener('storage', (e) => {
  if (e.key !== STORE_KEY || !e.newValue || e.newValue === savedText) return;
  try { JSON.parse(e.newValue); } catch { return; }
  adopting = true; // drawing it again must not write it back
  try { adoptSave(readSave(e.newValue), e.newValue); } finally { adopting = false; }
});
function setVolumes() { // the music player reads its slider by itself (music.js)
  setMusicVolume(save.settings.musicVol);
  setSfxVolume(save.settings.sfxVol);
}
/** Everything the settings switch on outside the game itself: sound, language, motion, text size. */
const lessMotion = matchMedia('(prefers-reduced-motion: reduce)');
function applySettings() {
  const s = save.settings;
  setSound(s.sound);
  setVolumes();
  if (uiLang() !== setUiLang(s.uiLang)) for (const id of ['#rank-level', '#rank-game']) $(id).innerHTML = ''; // lists that are filled only once
  document.documentElement.lang = s.uiLang === 'zh' ? 'zh-Hant-HK' : 'en';
  translatePage();
  quality.calm = s.motion || lessMotion.matches; // no camera swoops or shakes; style.css stops its loops
  document.body.classList.toggle('calm', quality.calm);
  document.body.classList.toggle('big-text', s.bigText);
  syncSoundBtn();
}
lessMotion.addEventListener?.('change', applySettings);
applySettings();
// Words made from the game's data, which itself stays in English (saves, ids, the server).
const sec = (n) => t('{n}s', { n });
const diffName = (d) => t(DIFFICULTY[d]?.label || '');
const puzzleName = (d) => t('{kind} puzzle', { kind: diffName(d) });
/** "Green Valley 3": campaignParams(n).name in the player's language ('' for a level this page does not know). */
const levelName = (n) => { const w = WORLDS[Math.floor((n - 1) / LEVELS_PER_WORLD)]; return w ? `${t(w.name)} ${((n - 1) % LEVELS_PER_WORLD) + 1}` : ''; };
const howTo = (k) => t(k.how, k.vars && { ...k.vars, world: t(k.vars.world || '') }); // a sticker's
const pieceCount = (n) => (n === 1 ? t('1 missing piece') : t('{n} missing pieces', { n }));
// a little buzz in the hand on phones (placing a piece, a crash, a win); Settings can turn it off
const touchPhone = matchMedia('(pointer: coarse)').matches;
const buzz = (pattern) => { if (save.settings.buzz && touchPhone) navigator.vibrate?.(pattern); };

// ---------------- renderer ----------------
const canvas = $('#scene');
let renderer;
quality.tier = detectTier(save.settings.gfx);
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: quality.t.antialias, powerPreference: 'high-performance' });
} catch (err) {
  $('#loading').innerHTML = `<div class="card" style="text-align:center"><h2>${t('😢 3D graphics are turned off')}</h2><p class="muted">${t('Rail Quest needs WebGL. Try Chrome, Edge, Firefox or Safari, and make sure hardware acceleration is on.')}</p></div>`;
  throw err;
}
// Pixel ratio: never above 2, lower on weaker tiers, and lowered further by the FPS watchdog.
let dprCap = quality.t.dpr;
const applyDpr = () => renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
applyDpr();
quality.listeners.add((t) => { dprCap = Math.min(dprCap, t.dpr); applyDpr(); layout(); });
const watchFps = fpsWatch({
  active: () => !!game || !!arcade,
  onSlow: () => {
    if (post && !askedPost) { dropPost(); postOff = true; return; } // the soft glow goes first, whatever tier was chosen
    if (save.settings.gfx !== 'auto') return;
    if (dprCap > 1) { dprCap = Math.max(1, dprCap - 0.5); applyDpr(); layout(); }
    else quality.lower();
  },
});
renderer.shadowMap.enabled = true;
// Soft shadows cost several texture reads per pixel; the low tier uses the plain filter.
renderer.shadowMap.type = quality.tier === 'low' ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
// Shadow maps are redrawn by hand (see frame()): every frame on high, every other frame on phones.
renderer.shadowMap.autoUpdate = false;
renderer.toneMapping = THREE.NeutralToneMapping; // keeps paint colours rich (ACES washed them out)
renderer.toneMappingExposure = 1.05;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.autoClear = false;

// The soft glow (post.js) of the high tier, for one full-screen board at night. Loaded on demand (phones never fetch
// it) and made only while such a board is up; where it cannot run, or is too slow (watchFps), the picture is drawn plainly.
const askedPost = new URLSearchParams(location.search).has('post'); // testing aid: ?q=high&post keeps it on however slow the machine
let post = null, postMod = null, postOff = navigator.webdriver && !askedPost;
function dropPost() { post?.dispose(); post = null; }
function loadPost() { if (!postMod && !postOff && quality.tier === 'high') postMod = import('./post.js').then((m) => { postMod = m; }, () => { postOff = true; }); }
/** What draws this view with the glow, or null. */
function glowFor(v) {
  if (postOff || quality.tier !== 'high' || views.length > 1 || !v.player || v.board.theme.tod !== 'night') { if (post) dropPost(); return null; }
  loadPost();
  if (!post && postMod?.createPost) try { post = postMod.createPost(renderer); } catch { postOff = true; }
  return post;
}
loadPost();

// The browser can take the graphics away (a phone short of memory, a driver that restarts). three.js builds everything
// again when they come back; until then nothing is drawn, the game is paused and a card says so.
let contextLost = false, lostTimer = null;
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault(); // without this they are never given back
  contextLost = true;
  if ((game && game.mode !== 'online' && !game.paused || arcade?.started) && !modalOpen()) pauseMenu();
  $('#gfx-lost').hidden = false;
  $('#gfx-reload').hidden = true;
  clearTimeout(lostTimer);
  lostTimer = setTimeout(() => { $('#gfx-reload').hidden = false; $('#gfx-reload').focus(); }, 5000); // it may never happen
});
canvas.addEventListener('webglcontextrestored', () => {
  contextLost = false;
  clearTimeout(lostTimer);
  $('#gfx-lost').hidden = true;
  dropPost();
  layout();
});
$('#gfx-reload').addEventListener('click', () => { persist(); location.reload(); });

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
KEYSETS.net = { ...KEYSETS.solo, label: '<kbd>↑</kbd><kbd>←</kbd><kbd>→</kbd> or <kbd>W</kbd><kbd>A</kbd><kbd>D</kbd> · <kbd>↓</kbd> undo · <kbd>Enter</kbd> go', HINT: [] };
const LOCAL_KEYS = { 2: ['wasd', 'arrows'], 3: ['wasd', 'ijkl', 'arrows'] };
const AUTO_MS = 1500;
const CRASH_TEXT = {
  derail: [key('Derailed! 💥'), key('That track doesn’t connect.')],
  buffer: [key('Bump! 🛑'), key('That siding is a dead end.')],
  offtrack: [key('Off the rails! 🌾'), key('There’s no track that way.')],
  gap: [key('Missing piece! ❓'), key('Fill every ? before you go.')],
  loop: [key('Going in circles! 🔄'), key('Try another way.')],
  rock: [key('Hit a stone! 🪨'), key('That siding was a trick: a stone blocks the rails.')],
};
// A crash out of sight inside a hill gets its own words.
const TUNNEL_TEXT = [key('Dead-end tunnel! ⛰️'), key('That hill had only one opening.')];
function crashText(p, reason) {
  const c = p.board.sim?.crash;
  if (c && p.board.level.tiles[c.y]?.[c.x]?.hidden) return TUNNEL_TEXT;
  return CRASH_TEXT[reason] || CRASH_TEXT.offtrack;
}

let views = [];   // [{ board, rect, player?, controls?, onFrame? }]
let game = null;  // current match
let arcade = null; // the running mini-game (ArcadeRun, arcade.js); never at the same time as `game`
let demoToken = 0;
// Two voice engines with the same callbacks: the browser's own (Google / Apple, or on-device in
// newer Chrome) and an offline model for English. `voice` is the one in use.
const engines = { browser: new Voice(), offline: new OfflineVoice() };
let voice = engines.browser;
const net = new Net();
// the latest room snapshot: { code, hostId, players, standings, difficulty, rounds, superSec, pick, state,
// round, roundId, level, startAt, last (the last roundOver, between rounds), opp: {id: progress}, resultsKey }
let online = null;
// launches and finishes of the online round in play: acked, retried, tied to roundId + attempt (racelink.js)
const race = new RaceLink({ send: (m) => net.send(m), serverNow: () => net.serverNow(), onFail: (what, reason) => raceFailed(what, reason) });
const roomUI = roomUi({ net, onReact: () => sfx.click() }); // emoji reactions and the "Reconnecting…" pill

// ---------------- screens ----------------
const SCREENS = ['title', 'levels', 'quick', 'local', 'online', 'lobby', 'settings', 'help', 'garage', 'ranks', 'stickers', 'arcade', 'journey'];
let cameFrom = null; // the title button that opened the current screen: back on the title, the focus returns to it
let titleDay = ''; // the day the title was drawn for (see dayWatch)
function show(name) {
  // leaving Create / Join before a room answered: cancel that attempt, so it can't pull this page into a room later
  if (name !== 'online' && name !== 'lobby') cancelOnlineAttempt();
  arcadeToken++; // a mini-game still loading does not open over the screen chosen since
  const same = !$('#scr-' + name).hidden;
  for (const s of SCREENS) $('#scr-' + s).hidden = s !== name;
  menuZoom(true);
  document.body.classList.add('menu-open');
  if (name === 'garage' && !same) garagePreview = null; // a try-on ends with the visit (the next tap would have bought it)
  if (name === 'levels' && !same) worldTab = worldOf(lastLevel || nextLevel());
  renderScreen(name);
  if (name === 'title' && checkInDue(save)) setTimeout(checkInModal, 600);
  if (!same) focusScreen(name);
}
function renderScreen(name) {
  if (name === 'title') { titleDay = today(); renderWallet(); renderPlay(); }
  if (name === 'garage') renderGarage();
  if (name === 'ranks') renderRanks();
  if (name === 'stickers') renderStickers();
  if (name === 'journey') renderJourney();
  if (name === 'quick') renderRushBest();
  if (name === 'arcade') renderArcade();
  if (name === 'levels' || name === 'quick' || name === 'local') renderSuper();
  if (name === 'levels') renderLevels();
  if (name === 'settings') renderSettings();
  if (name === 'local') renderLocalSetup();
  if (name === 'online') { $('#online-name').value = save.name; $('#online-status').textContent = ''; renderAvatarPicker($('#online-avatars')); renderAvatarNow(); }
  if (name === 'lobby') { $('#lobby-avatars').hidden = true; $('#lobby-avatar-btn').setAttribute('aria-expanded', 'false'); }
}
function hideScreens() { cancelOnlineAttempt(); for (const s of SCREENS) $('#scr-' + s).hidden = true; menuZoom(false); document.body.classList.remove('menu-open'); document.activeElement?.blur?.(); }
/** Keyboard and screen-reader users land at the top of the new screen, not on the hidden button they pressed. */
function focusScreen(name) {
  if (modalOpen() || $('#loading') && !$('#loading').classList.contains('gone')) return;
  const el = name === 'title' ? (cameFrom || $('#btn-play')) : $(`#scr-${name} h2`);
  if (name === 'title') cameFrom = null;
  if (el?.tagName === 'H2') el.tabIndex = -1;
  el?.focus({ preventScroll: true });
}
// Pinch-zoom is only in the way while playing (two thumbs on the board): menus can be zoomed like any page.
const viewportMeta = $('meta[name="viewport"]');
function menuZoom(on) {
  const want = 'width=device-width, initial-scale=1, ' + (on ? '' : 'maximum-scale=1, user-scalable=no, ') + 'viewport-fit=cover';
  if (viewportMeta.content !== want) viewportMeta.content = want;
}

$$('[data-go]').forEach((b) => b.addEventListener('click', () => { sfx.click(); if (b.closest('#scr-title')) cameFrom = b; show(b.dataset.go); }));

// ---------------- modal & toast ----------------
let modalButtons = [];
let modalTimer = null;
let modalFrom = null, modalAt = 0; // where the focus was, and when the window opened
/** A window. Button labels are translated here; the html comes ready made. */
function showModal(html, buttons = [], { auto } = {}) {
  clearTimeout(modalTimer);
  // pop-ups already on screen would end up behind the window: show them again once it closes
  for (const box of [...$('#toast').children]) if (box.args) { if (heldToasts.length < 4) heldToasts.push(box.args); box.remove(); }
  if ($('#modal').hidden) { modalFrom = document.activeElement; modalAt = performance.now(); }
  $('#modal-body').innerHTML = html;
  const box = $('#modal-btns');
  box.innerHTML = '';
  modalButtons = buttons;
  buttons.forEach((b, i) => {
    const el = document.createElement('button');
    el.className = 'big-btn ' + (b.cls || (i === 0 ? 'c-green' : 'c-blue'));
    el.innerHTML = t(b.label);
    el.addEventListener('click', () => { sfx.click(); b.onClick(); });
    box.appendChild(el);
  });
  $('#modal').hidden = false;
  const h = $('#modal-body h2');
  if (h) h.id = 'modal-title';
  const card = $('#modal .modal-card');
  card.scrollTop = 0;
  (box.children[0] || card).focus({ preventScroll: true });
  if (auto) {
    let left = Math.ceil(auto.ms / 1000);
    const el = box.children[0];
    const base = t(buttons[0].label);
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
function hideModal() {
  clearTimeout(modalTimer);
  const was = !$('#modal').hidden;
  $('#modal').hidden = true; modalButtons = [];
  if (was && modalFrom?.isConnected && modalFrom !== document.body && !game && !arcade) modalFrom.focus({ preventScroll: true });
  modalFrom = null;
  heldToasts.splice(0).forEach((a, i) => setTimeout(() => toast(...a), 300 + i * 900));
}
const modalOpen = () => !$('#modal').hidden;
/** Escape or a gamepad's B on a window: Resume / Cancel, or its only button. A result with a choice stays. */
function modalBack() {
  const b = modalButtons.find((x) => x.resume) || (modalButtons.length === 1 ? modalButtons[0] : null);
  b?.onClick();
}

// While a window (modal) is open, pop-ups wait and show when it closes: behind the window they
// were half hidden (a crash sticker under the crash window on a landscape phone).
const heldToasts = [];
// Only rewards (stickers, missions) are held; passing hints are not worth showing late.
/** A pop-up. Plain words are translated here; a sentence with something filled in comes through t() already. */
function toast(title, sub = '', cls = '', { life = 1.8, x = null, hold = false } = {}) {
  title = t(title); sub = t(sub);
  if (hold && x === null && !$('#modal').hidden) { if (heldToasts.length < 4) heldToasts.push([title, sub, cls, { life, hold }]); return; }
  // the same message again (tapping a locked level over and over) replaces the one on screen, and never more than three
  const key = title + '\n' + sub;
  if (x === null) {
    const up = [...$('#toast').children].filter((b) => !b.args);
    for (const b of up) if (b.dataset.key === key) b.remove();
    for (const b of up.filter((k) => k.isConnected).slice(0, -2)) b.remove();
  }
  const box = document.createElement('div');
  box.dataset.key = key;
  box.className = 'toast ' + cls;
  box.style.setProperty('--life', life + 's');
  box.innerHTML = esc(title) + (sub ? `<small>${esc(sub)}</small>` : '');
  if (hold) box.args = [title, sub, cls, { life, hold }];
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
  drags.clear(); // a finger still down on the old board
}

// Testing aid: ?safe=top,right,bottom,left (px) pretends to be a phone with a notch and a home bar
// (desktop browsers always report 0). The CSS reads var(--sa-*) and falls back to env() on real phones.
{
  const fake = new URLSearchParams(location.search).get('safe');
  if (fake) fake.split(',').forEach((v, i) => document.documentElement.style.setProperty('--sa-' + 'trbl'[i], (Number(v) || 0) + 'px'));
}
// Safe-area insets (notch, rounded corners, home bar) as numbers, read from CSS env().
const safeProbe = document.createElement('div');
safeProbe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:var(--sa-t, env(safe-area-inset-top)) var(--sa-r, env(safe-area-inset-right)) var(--sa-b, env(safe-area-inset-bottom)) var(--sa-l, env(safe-area-inset-left))';
document.body.appendChild(safeProbe);
function safeArea() {
  const cs = getComputedStyle(safeProbe);
  return { top: parseFloat(cs.paddingTop) || 0, right: parseFloat(cs.paddingRight) || 0, bottom: parseFloat(cs.paddingBottom) || 0, left: parseFloat(cs.paddingLeft) || 0 };
}

/**
 * Screen shape: phones in landscape dock the control panel at the side so the board keeps the
 * full height; split screen stacks players in rows on a portrait screen and in columns otherwise.
 */
function screenShape(W, H) {
  const landscape = W > H;
  return { landscape, short: H < 560, narrow: W < 640, side: landscape && H < 560 };
}

function layout() {
  const W = window.innerWidth, H = window.innerHeight;
  renderer.setSize(W, H);
  const shape = screenShape(W, H);
  const safe = safeArea();
  document.body.classList.toggle('land-short', shape.side);
  document.body.classList.toggle('portrait', !shape.landscape);
  arcade?.fitTitle();
  if (!views.length) return;
  const n = views.length;
  const rows = n > 1 && !shape.landscape; // stacked split screen on portrait screens
  const topBarH = $('#topbar').hidden ? 0 : $('#topbar').offsetHeight + 10 + safe.top;
  views.forEach((v, i) => {
    if (rows) {
      // the first row also holds the top bar, so it is taller by that much: every board gets the same room
      const extra = Math.max(0, topBarH - 8), rowH = Math.floor((H - extra) / n);
      const y0 = i ? extra + i * rowH : 0, h0 = rowH + (i ? 0 : extra);
      v.rect = { x: 0, y: y0 + (i ? 2 : 0), w: W, h: h0 - (i ? 2 : 0) - (i < n - 1 ? 2 : 0) };
    } else {
      const colW = Math.floor(W / n);
      v.rect = { x: i * colW + (i ? 2 : 0), y: 0, w: colW - (i ? 2 : 0) - (i < n - 1 ? 2 : 0), h: H };
    }
    const dim = v.player?.dimEl;
    if (dim) Object.assign(dim.style, { left: v.rect.x + 'px', top: v.rect.y + 'px', width: v.rect.w + 'px', height: v.rect.h + 'px' });
    const panel = v.player?.panel;
    const m = { top: 0, bottom: 0, left: 0, right: 0 };
    if (!panel && v.player) Object.assign(m, { top: topBarH, bottom: 8 + safe.bottom, left: safe.left, right: safe.right }); // a mini-game without buttons
    if (panel) {
      const side = shape.side && n === 1;
      panel.classList.toggle('side', side);
      panel.classList.toggle('short', shape.short || (rows && n > 1));
      const st = panel.style;
      st.transform = 'none'; st.top = st.bottom = st.left = st.right = st.width = st.maxWidth = st.maxHeight = '';
      if (side) {
        // docked on the right edge of this view, under the top bar
        // very short screens put the six buttons in one row (style.css), so the panel takes a little more width
        const pw = Math.min(n === 1 ? 300 : 210, Math.floor(v.rect.w * (n === 1 ? (H < 361 ? 0.45 : 0.4) : 0.46)));
        const rightEdge = v.rect.x + v.rect.w - 8 - (i === n - 1 ? safe.right : 0);
        st.left = (rightEdge - pw) + 'px';
        st.width = pw + 'px';
        const top = (i === 0 || n === 1 ? topBarH : topBarH) + 4;
        st.top = top + 'px';
        st.maxHeight = (H - top - 8 - safe.bottom) + 'px';
        m.right = pw + 16 + (i === n - 1 ? safe.right : 0);
        m.left = i === 0 ? safe.left : 0;
        m.top = topBarH;
        m.bottom = safe.bottom;
      } else if (n === 1) {
        const avail = W - 20 - safe.left - safe.right;
        st.left = '50%';
        st.transform = 'translateX(-50%)';
        st.width = W < 640 ? avail + 'px' : 'auto';
        st.maxWidth = avail + 'px';
        st.bottom = (10 + safe.bottom) + 'px';
        m.bottom = panel.offsetHeight + 28 + safe.bottom; // a little gap so a station on the near edge clears the panel
        m.top = topBarH;
      } else {
        const edgeL = v.rect.x === 0 ? safe.left : 0, edgeR = v.rect.x + v.rect.w >= W - 1 ? safe.right : 0;
        st.left = (v.rect.x + 8 + edgeL) + 'px';
        st.width = (v.rect.w - 16 - edgeL - edgeR) + 'px';
        // a narrow column (3 players on a landscape phone, more so with a notch): arrows only, no labels to collide
        panel.classList.toggle('tight', v.rect.w - 16 - edgeL - edgeR < 280);
        const lastRow = !rows || i === n - 1;
        const bottomPx = H - (v.rect.y + v.rect.h) + 8 + (lastRow ? safe.bottom : 0);
        st.bottom = bottomPx + 'px';
        m.bottom = panel.offsetHeight + 14 + (lastRow ? safe.bottom : 0);
        m.top = !rows || i === 0 ? topBarH : 8;
      }
    }
    // Super mode: "Remember the track!" sits in the middle of what the panel leaves free
    if (dim) dim.style.padding = panel?.classList.contains('side') ? `${m.top}px ${m.right}px ${m.bottom}px ${m.left}px` : '';
    if (v.player) {
      // A tall free area (phone portrait) is limited by its width: look down more steeply so the
      // near edge widens less and the board can come closer, filling more of the screen.
      const freeW = v.rect.w - m.left - m.right, freeH = v.rect.h - m.top - m.bottom;
      const tall = n === 1 && freeH > freeW * 1.15;
      // a portrait tablet: not tall enough for the steep phone camera, but the board would float in the
      // middle with an empty band above the panel; sit it on the panel (sky above), a little steeper
      const upright = n === 1 && !tall && freeH > freeW * 0.9 && !panel?.classList.contains('side');
      // stacked rows on a portrait phone are wide and short: a lower camera fills the width better
      const wideRow = rows && freeW > freeH * 1.6;
      const elevation = n === 1 ? (tall ? 64 : upright ? 58 : 52) : rows ? (wideRow ? 34 : 42) : 58;
      v.board.frame(v.rect.w / v.rect.h, { ...m, height: v.rect.h, elevation, tight: freeW < 700, valign: tall || upright ? 'bottom' : 'middle', ...v.frameOpts });
      if (v.controls) {
        v.controls.target.copy(v.board.camTarget);
        v.controls.minDistance = v.board.camDist * 0.45;
        v.controls.maxDistance = v.board.camDist * 1.35;
        v.controls.update();
      }
    }
  });
}
// Phones fire resize (and orientationchange) when rotated; keep the game, only re-lay it out.
let relayoutTimer = null;
const relayout = () => { if ((window.visualViewport?.scale || 1) > 1.01) return; layout(); clearTimeout(relayoutTimer); relayoutTimer = setTimeout(layout, 250); };
window.addEventListener('orientationchange', relayout);
window.visualViewport?.addEventListener('resize', relayout);
window.addEventListener('resize', relayout);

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
      if (!quality.calm) az += dt * 3;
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
    if (token === demoToken && !game && !arcade) startDemo();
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
  const keys = t(KEYSETS[p.keyset]?.label || '');
  el.innerHTML = `
    <div class="panel-head">${avatarIcon(p.avatar) ? `<span class="av" style="--pc:${p.color}">${esc(avatarIcon(p.avatar))}</span>` : '<span class="dot"></span>'}<span class="nm">${esc(p.name)}</span><span class="status"></span><span class="score"></span>${solo && game.mode === 'single' ? '<span class="belt"></span>' : ''}</div>
    <div class="chips"></div>
    <div class="btns">
      ${solo ? '<button class="pbtn mic" data-a="MIC" title="' + t('Voice: tap to turn on/off, or hold while you talk (M)') + '">🎤<small>' + t('Talk') + '</small></button>' : ''}
      <button class="pbtn" data-a="L" title="${t('Turn left')}">↰<small>${t('Left')}</small></button>
      <button class="pbtn" data-a="S" title="${t('Straight')}">⬆<small>${t('Straight')}</small></button>
      <button class="pbtn" data-a="R" title="${t('Turn right')}">↱<small>${t('Right')}</small></button>
      <button class="pbtn sm" data-a="UNDO" title="${t('Undo')}">↶<small>${t('Undo')}</small></button>
      ${solo && game.mode === 'single' ? '<button class="pbtn sm" data-a="HINT" title="' + t('Hint (H)') + '">💡<small>' + t('Hint') + '</small></button>' : ''}
      <button class="pbtn go" data-a="GO" title="${t('Go!')}">🚂<small>${t('GO!')}</small></button>
    </div>
    <div class="keys">${keys}</div>`;
  const micBtn = el.querySelector('[data-a="MIC"]');
  if (micBtn) bindMicButton(micBtn);
  el.querySelectorAll('[data-a]:not([data-a="MIC"])').forEach((b) => b.addEventListener('click', (e) => {
    unlockAudio();
    action(p, b.dataset.a);
    if (e.detail) b.blur(); // tapped or clicked: Space and Enter stay GO. A keyboard user keeps their place
    e.preventDefault();
  }));
  $('#panels').appendChild(el);
  p.panel = el;
  renderPanel(p);
}

function renderPanel(p) {
  if (!p.panel || !game) return;
  const total = game.level.gapCount;
  const n = p.choices.length;
  const chips = [];
  for (let i = 0; i < total; i++) {
    if (i < n) chips.push(`<div class="chip filled" title="${t(CHOICE_NAMES[p.choices[i]])}">${CHOICE_ICONS[p.choices[i]]}<small>${i + 1}</small></div>`);
    else if (i === n) chips.push(`<div class="chip next">?<small>${i + 1}</small></div>`);
    else chips.push(`<div class="chip">?<small>${i + 1}</small></div>`);
  }
  p.panel.querySelector('.chips').innerHTML = chips.join('');
  // split screen, Super mode: the look-countdown sits in the panel, not over the middle of the board
  const peeking = p.state === 'build' && p.peekLeft > 0 && game.players.length > 1;
  // 'arriving' (online): the train is at the station, the server has not decided the round yet
  const status = peeking ? `👀 ${p.peekLeft}` : t({ build: '', running: '🚂 Choo choo!', crashed: '💥 Oops!', arriving: '⏳ Checking finish…', won: '🏁 Arrived!', done: '' }[p.state] || '');
  const st = p.panel.querySelector('.status');
  st.textContent = status;
  st.classList.toggle('peeking', peeking);
  p.panel.querySelector('.score').textContent = game.mode === 'single' ? '' : '★ ' + p.score;
  p.panel.classList.toggle('won', p.state === 'won');
  const locked = p.state !== 'build' || game.locked;
  p.panel.querySelectorAll('.pbtn:not(.mic)').forEach((b) => { b.disabled = locked; });
  const mic = p.panel.querySelector('.pbtn.mic');
  if (mic) mic.classList.toggle('on', voice.active);
  renderBelt(p, locked);
}

// ---------------- gadgets ----------------
// The belt shows the gadgets you own that help on this level. Rewind shows up after a crash instead.
function beltGadgets() {
  if (!game || game.mode !== 'single' || game.repair) return [];
  const t = game.traits;
  const fits = { super: game.superSec > 0, tunnels: t.tunnels, traps: t.traps, always: true, crash: false };
  return GADGETS.filter((g) => fits[g.when] && save.gadgets[g.id] > 0 && !(game.rush && g.id === 'freeze')); // (Rush is ranked by its clock)
}
function renderBelt(p, locked) {
  const el = p.panel?.querySelector('.belt');
  if (!el) return;
  const list = beltGadgets();
  const key = list.map((g) => g.id + save.gadgets[g.id]).join() + locked;
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.innerHTML = list.map((g, i) => `<button class="gbtn" data-g="${g.id}" title="${esc(t('{name}: {desc} (key {n})', { name: t(g.name), desc: t(g.desc), n: i + 1 }))}" ${locked ? 'disabled' : ''}>${g.icon}<b>${save.gadgets[g.id]}</b></button>`).join('');
  el.querySelectorAll('.gbtn').forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); if (e.detail) b.blur(); useGadget(p, b.dataset.g); }));
}
function levelTraits(level) {
  const onRoute = new Set(level.path.map((c) => c.x + ',' + c.y));
  const t = { tunnels: false, cross: false, traps: false, rocks: false };
  level.tiles.forEach((row, y) => row.forEach((tile, x) => {
    if (!tile) return;
    if (tile.hidden) t.tunnels = true;
    if (tile.type === 'cross') t.cross = true;
    if (tile.type === 'rock') t.rocks = true;
    if (!onRoute.has(x + ',' + y)) t.traps = true; // a siding off the real line
  }));
  return t;
}
function useGadget(p, id) {
  if (!game || game.mode !== 'single' || game.repair || p.state !== 'build' || game.locked) return;
  const g = GADGETS.find((x) => x.id === id);
  if (!g) return;
  if (!(save.gadgets[id] > 0)) { sfx.error(); toast(`${g.icon} ${t('No {name} left', { name: t(g.name) })}`, 'Buy more in the Garage, or win them in daily missions', 'bad', { life: 2.4 }); return; }
  const gm = game;
  if (gm.gadgetBusy?.[id] > performance.now()) return; // still working: a second tap would only waste one
  const dark = !!p.dimEl?.classList.contains('on');
  const back = (fn, ms) => setTimeout(() => { if (game === gm && p.state === 'build') fn(); }, ms);
  if (id === 'periscope') {
    if (!dark) { toast('🔭 The map is showing', 'Use the Periscope once the map has gone dark', '', { life: 2 }); return; }
    p.dimEl.classList.remove('on');
    back(() => p.dimEl.classList.add('on'), 2000);
  } else if (id === 'xray' || id === 'detector') {
    if (dark) { toast(`${g.icon} ${t('The map is dark')}`, 'Use it while you can see the map', '', { life: 2 }); return; }
    if (id === 'xray') { p.board.xray(); back(() => p.board.hideHills(), 3000); }
    else p.board.flashTraps(2);
    gm.gadgetBusy = { ...gm.gadgetBusy, [id]: performance.now() + (id === 'xray' ? 3000 : 2000) };
  } else if (id === 'freeze') {
    if (game.rush || game.freezeUntil > performance.now()) return;
    game.freezeFrom = performance.now();
    game.freezeUntil = game.freezeFrom + 10000;
  } else return;
  save.gadgets[id]--;
  persist();
  sfx.ding();
  toast(`${g.icon} ${t(g.name)}`, t('{n} left', { n: save.gadgets[id] }), 'good', { life: 1.3 });
  noteEvent('gadget', { id });
  renderPanel(p);
}

function flashButton(p, a) {
  const b = p.panel?.querySelector(`[data-a="${a}"]`);
  if (!b) return;
  b.classList.add('flash');
  setTimeout(() => b.classList.remove('flash'), 120);
}

// ---------------- game lifecycle ----------------
// keepMic: a new game or round follows at once (beginMatch), so the microphone keeps listening. Anything
// else (menu, lobby, leaving a room) turns capture off but keeps save.settings.micOn, so the next game
// turns it back on (resumeMic).
function endGame({ keepMic = false } = {}) {
  endArcade();
  race.end(); // no launch / finish retries outlive the board they belong to
  if (game) {
    for (const p of game.players) { clearTimeout(p.autoTimer); clearInterval(p.peekTimer); p.board?.settleRuns(); }
    clearTimeout(game.countdownTimer);
  }
  game = null;
  $('#panels').innerHTML = '';
  $('#dimmers').innerHTML = '';
  $('#tb-par').hidden = $('#tb-cond').hidden = true;
  $('#tb-timer').classList.remove('late', 'later', 'penalty');
  document.body.classList.remove('rushing', 'online-race');
  $('#topbar').hidden = true;
  $('#opponents').hidden = true;
  // a push-to-talk drain never outlives the match it was spoken in (also between rounds)
  if (voice.draining || (!keepMic && voice.active)) voice.stop();
  $('#voice-bubble').hidden = !voice.active;
}

function beginMatch({ mode, level, players, title, roundLabel, campaign = null, difficulty, superSec = 0 }) {
  demoToken++;
  endGame({ keepMic: true });
  hideScreens();
  hideModal();
  disposeViews();
  game = { mode, level, players, campaign, difficulty, superSec, locked: false, roundOver: false, startTime: performance.now(), round: 1, rounds: 1, traits: levelTraits(level) };
  const solo = players.length === 1;
  for (const p of players) {
    p.board = new Board(level, { color: p.color, skin: p.skin });
    p.board.onPop = sfx.firework; // a night win's fireworks
    p.board.showCross = save.settings.preview;
    p.board.setChoices([]);
    buildPanel(p, { solo, compact: !solo });
    if (superSec) {
      const el = document.createElement('div');
      el.className = 'dimmer';
      el.innerHTML = `<div class="dim-msg"><b>🌙</b>${t('Remember the track!')}</div><div class="peek"></div>`;
      $('#dimmers').appendChild(el);
      p.dimEl = el;
    }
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
  $('#btn-photo').hidden = mode !== 'single';
  // "Level 3 · Green Valley 3": the part after the dot hides on narrow screens
  const [head, ...rest] = String(title).split(' · ');
  $('#tb-level').innerHTML = `<b>${esc(head)}</b>${rest.length ? `<span class="tb-sub"> · ${esc(rest.join(' · '))}</span>` : ''}`;
  document.body.classList.toggle('solo', players.length === 1);
  // phones hide the clock (style.css ≤640 px) except in Rush and online races, where it is the shared race clock
  document.body.classList.toggle('online-race', mode === 'online');
  const badge = $('#tb-diff');
  badge.textContent = diffName(difficulty);
  badge.className = 'badge ' + difficulty;
  $('#tb-round').hidden = !roundLabel;
  $('#tb-round').textContent = roundLabel || '';
  $('#voice-bubble').hidden = !voice.active;
  resumeMic();
  layout();
  requestAnimationFrame(layout); // panels have their final size after the first paint
}

// opts: { campaign } Adventure level, { difficulty } Quick Play, { daily } Daily Challenge,
// { repair, after } the free repair job (an easy track), then `after` to carry on.
function startSingle(opts = {}) {
  const { campaign = null, difficulty = 'easy', daily = null, repair = false, trip = null } = opts;
  if (!repair && save.condition <= 0) { repairPrompt(() => startSingle(opts)); return; }
  const tripStart = trip !== null ? todaysTrip(save) : null; // a win credits this trip, even after midnight
  const stop = tripStart ? tripStart.stops[trip] : null;
  const seed = opts.seed ?? randSeed();
  if (campaign) lastLevel = campaign;
  const params = campaign ? campaignParams(campaign) : daily ? randomParams(daily.difficulty, daily.seed)
    : stop ? { ...randomParams(stop.difficulty, stop.seed), theme: stop.theme, tod: stop.tod }
    : randomParams(difficulty, seed);
  const level = generateLevel(params);
  const me = makePlayer(0, save.name || t('You'), PLAYER_COLORS[0], 'solo', { skin: skinOf(save) });
  const stopName = stop && t('Stop {n} of {of}', { n: trip + 1, of: 3 });
  const title = repair ? t('🔧 Repair job') : daily ? `${t('📅 Daily')} · ${daily.date}` : campaign ? `${t('Level {n}', { n: campaign })} · ${levelName(campaign)}` : stop ? `${t('🧭 Trip')} · ${stopName}` : puzzleName(params.difficulty);
  beginMatch({ mode: 'single', level, players: [me], campaign, difficulty: params.difficulty, title, superSec: repair ? 0 : save.settings.superSec });
  game.daily = daily;
  game.trip = trip;
  game.tripStart = tripStart;
  game.repair = repair;
  game.after = opts.after;
  game.restart = { campaign, difficulty: params.difficulty, daily, trip, seed }; // Restart is the same puzzle again
  game.par = parTimes(level);
  renderPanel(me);
  $('#tb-par').hidden = false;
  $('#tb-par').title = t('Finish within this time for 3 stars');
  renderCondition();
  if (repair) toast('🔧 Repair job', 'Finish this easy track to fix your train for free', 'good', { life: 2.6 });
  else toast(campaign ? t('Level {n}', { n: campaign }) : daily ? '📅 Daily Challenge' : stop ? `🧭 ${stopName}` : diffName(params.difficulty), `${pieceCount(level.gapCount)} · ${t('★★★ within {n}s', { n: game.par.par3 })}`, 'good', { life: 2.4 });
  // first level of a world with a new trick: explain it
  const world = campaign && WORLDS[Math.floor((campaign - 1) / LEVELS_PER_WORLD)];
  if (world?.intro && (campaign - 1) % LEVELS_PER_WORLD === 0) setTimeout(() => game?.level === level && toast(world.intro[0], world.intro[1], '', { life: 4 }), 2300);
  peekAll();
}

function renderCondition() {
  const el = $('#tb-cond');
  el.hidden = game?.mode !== 'single';
  el.textContent = `🔧 ${save.condition}/${maxCondition(save)}`;
  el.classList.toggle('bad', save.condition <= 1);
}

// ---- local multiplayer ----
let localCfg = { n: 2, names: [], difficulty: 'moderate', rounds: 5, voice: 0 };

const localName = (i) => localCfg.names[i] || t('Player {n}', { n: i + 1 });

function startLocalRound(prevPlayers) {
  const cfg = localCfg;
  const round = prevPlayers ? game.round + 1 : 1;
  const level = generateLevel(randomParams(cfg.difficulty, randSeed()));
  const keys = LOCAL_KEYS[cfg.n];
  const players = Array.from({ length: cfg.n }, (_, i) => makePlayer(i, localName(i), PLAYER_COLORS[i], keys[i], { score: prevPlayers ? prevPlayers[i].score : 0 }));
  beginMatch({ mode: 'local', level, players, title: t('Race'), roundLabel: t('Round {n}/{of}', { n: round, of: cfg.rounds }), difficulty: cfg.difficulty, superSec: save.settings.superSec });
  game.round = round;
  game.rounds = cfg.rounds;
  countdown(peekAll);
}

function countdown(after) {
  game.locked = true;
  game.players.forEach(renderPanel);
  const g = game;
  const steps = ['3', '2', '1', 'GO! 🚂'];
  let i = 0;
  const tick = () => {
    if (game !== g) return;
    // the pause menu holds a local countdown: no GO (and no super-mode peek) behind it
    if (g.paused) { g.countdownTimer = setTimeout(tick, 100); return; }
    if (i < steps.length) {
      toast(steps[i], i === 0 ? t('Round {n}', { n: g.round }) : '', i === 3 ? 'good' : '', { life: 0.55 });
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

// Online races: the same 3-2-1-GO, but lined up with the server's `startAt` (server clock via
// net.serverNow()), so every player starts at the same moment. The server sends startAt = now +
// COUNTDOWN_MS (net.js: NET_STEPS × NET_STEP_MS, imported by rooms.js) and refuses runs before it.
// net.serverNow() is anchored to performance.now() (a device clock change can't move it) and its samples
// expire, so GO is recomputed from the current estimate at every step and checked once more right
// before the board unlocks.
// The scheduling (steps of NET_STEP_MS, the GO recheck, skipped steps) is net.js runCountdown, tested
// against a fake clock; this draws it.
function countdownAt(startAt, after) {
  const g = game;
  g.locked = true;
  g.players.forEach(renderPanel);
  const steps = ['3', '2', '1', 'GO! 🚂'];
  let shown = false;
  const goMono = runCountdown({
    startAt,
    serverNow: () => net.serverNow(),
    mono: () => performance.now(),
    setTimer: (fn, ms) => { g.countdownTimer = setTimeout(fn, ms); },
    alive: () => game === g,
    onStep: (i, show, go) => {
      // the race clock counts from the shared start (also when joining mid-round), like the server's finish times
      g.startTime = go;
      if (!show) return;
      const last = i === steps.length - 1;
      toast(steps[i], shown ? '' : t('Round {n}', { n: g.round }), last ? 'good' : '', { life: 0.55 });
      if (last) sfx.whistle(); else sfx.tick();
      shown = true;
    },
    onGo: () => {
      g.locked = false;
      g.players.forEach(renderPanel);
      after?.();
    },
  });
  if (g.locked) g.startTime = goMono();
}

// ---------------- actions ----------------
function action(p, a) {
  if (!game || !p || game.locked || game.roundOver) return;
  if (a === 'GO') { flashButton(p, a); return launch(p); }
  if (p.state !== 'build') return;
  const total = game.level.gapCount;
  if (a === 'S' || a === 'L' || a === 'R') {
    if (p.choices.length >= total) { sfx.error(); toastFor(p, 'All pieces placed', 'Press GO — or undo to change', ''); return; }
    p.choices.push(a);
    sfx.place();
    buzz(12);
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
  p.board.setChoices(p.choices);
  renderPanel(p);
  sendProgress(p);
  clearTimeout(p.autoTimer);
  p.autoTimer = null;
  const go = p.panel?.querySelector('.pbtn.go');
  go?.classList.remove('counting');
  // Start only when every piece is placed, so a wrong piece shows up as a crash.
  if (save.settings.autoGo && p.choices.length === game.level.gapCount) {
    if (go) { void go.offsetWidth; go.classList.add('counting'); }
    p.autoDue = performance.now() + AUTO_MS; // pauseGame keeps the time left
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
  // Nothing to tell (every piece is right), or the same hint asked for again: it costs nothing.
  if (i === sol.length) { toast('Looks perfect!', 'Press GO 🚂', 'good'); sfx.ding(); return; }
  const again = p.hintedAt === i;
  p.hintedAt = i;
  // In Rush a hint costs time. The hint lamp add-on gives hints that cost no star.
  if (again || game.repair) { /* paid for already, or nothing at stake */ }
  else if (game.rush) rushPenalty(RUSH_HINT);
  else if (save.addons.lamp > 0) { save.addons.lamp--; persist(); toast('🔦 Free hint', t('{n} left', { n: save.addons.lamp }), '', { life: 1.2 }); }
  else p.hints++;
  const piece = `${CHOICE_ICONS[sol[i]]} ${t(CHOICE_NAMES[sol[i]])}`;
  if (i < p.choices.length) {
    p.choices = p.choices.slice(0, i);
    applyChoices(p);
    toast(t('Piece {n} was wrong', { n: i + 1 }), t('I removed it. Next: {piece}', { piece }), '', { life: 2.6 });
  } else {
    toast(`💡 ${piece}`, t('for missing piece {n}', { n: i + 1 }), 'good', { life: 2.4 });
  }
  sfx.ding();
}

function launch(p) {
  if (!game || game.locked || game.roundOver || p.state !== 'build') return;
  clearTimeout(p.autoTimer);
  p.autoTimer = null;
  p.panel?.querySelector('.pbtn.go')?.classList.remove('counting');
  p.state = 'running';
  sfx.whistle();
  reveal(p);
  renderPanel(p);
  if (game.mode === 'online') {
    race.launch(p.choices); // a new attempt: sent until the server acknowledges it
    sendProgress(p);
  }
  const g = game;
  const single = g.mode === 'single';
  // A race round that is settled (online: the server's roundOver; local: someone arrived) is final: a losing
  // train still driving on this board may reach its crash or the station afterwards, and then nothing may
  // happen (no 'crashed' over the settled 'done', no crash sound, buzz or toast behind the results).
  const live = () => game === g && !(g.roundOver && !single);
  p.board.run(p.choices, {
    speed: single ? turboSpeed(save) : 1, // add-ons only in single player
    // online: the drive (and so the finish sent to the server) follows real time since this launch, not
    // the frame rate; the server allows the same drive time whatever the device. The finish itself is on a
    // per-attempt timer (world.js armFinish), so a hidden or stalled tab still sends it on time; a new launch
    // or the settled round cancels it.
    clock: g.mode === 'online' ? () => performance.now() : undefined,
    ...whileLive(live, launchHandlers(p, g, single)),
  });
  // the ride-along camera: single player only, and not in a Rush (a new board every few seconds)
  if (single && !g.rush && save.settings.ride !== false && !save.settings.motion) p.board.chase?.();
}

/** What a launch does on the way: chuffs, the crash, the arrival and the end of the run (crash or win). */
function launchHandlers(p, g, single) {
  return {
    onChuff: () => sfx.chuff(),
    onCrash: (reason) => {
      if (game !== g) return;
      sfx.crash();
      buzz([45, 35, 70]);
      p.state = 'crashed';
      if (g.rush) p.crashes++; // Rush costs time instead of train damage
      else if (single) p.lastHit = damage(p);
      else {
        p.crashes++;
        toastFor(p, crashText(p, reason)[0], 'All pieces removed: try again!', 'bad', 2);
      }
      renderPanel(p);
      sendProgress(p);
      if (g.mode !== 'local') noteEvent('crash', { reason, tunnel: crashText(p, reason) === TUNNEL_TEXT, shield: p.lastHit === 'shield' && !g.rush });
    },
    onArrive: () => { if (game === g) arrived(p); },
    onDone: (outcome, reason) => {
      if (game !== g) return;
      if (outcome === 'crash') {
        if (g.rush) rushCrash(p, reason);
        else if (single) crashPrompt(p, reason);
        else retryRace(p);
      } else if (g.rush) {
        rushSolved(p);
      } else if (single) {
        singleResult(p);
      }
    },
  };
}

// Single player: a crash costs a star and damages the train, unless a bumper takes the hit.
function damage(p) {
  if (save.addons.shield > 0 && !game.repair) { save.addons.shield--; persist(); return 'shield'; } // a repair job risks nothing
  p.crashes++;
  if (!game.repair) save.condition = Math.max(0, save.condition - 1);
  persist();
  renderCondition();
  return 'hit';
}

function crashPrompt(p, reason) {
  const [title, why] = crashText(p, reason).map((x) => t(x));
  const g = game;
  const again = (keep) => {
    hideModal();
    if (game !== g) return;
    p.board.stopRuns();
    if (!keep) p.choices = [];
    p.state = 'build';
    p.board.setChoices(p.choices);
    renderPanel(p);
    peek(p);
  };
  if (save.condition <= 0 && !g.repair) {
    repairPrompt(() => startSingle(g.restart), `<h2>💥 ${esc(title)}</h2><p>${esc(why)}</p>`);
    return;
  }
  const max = maxCondition(save);
  const note = p.lastHit === 'shield' ? `<p>${t('🧲 Your bumper took the hit: no star lost, no damage.')}</p>`
    : g.repair ? '' : save.condition <= 1 ? `<p class="bad">${t('⚠️ Your train is badly damaged (🔧 {n}/{max}). One more crash and it needs a repair!', { n: save.condition, max })}</p>`
    : `<p class="muted">${t('🔧 Train condition {n}/{max}', { n: save.condition, max })}</p>`;
  const btns = [
    { label: '↺ Try again', onClick: () => again(false) },
    { label: '✏️ Keep my pieces', cls: 'c-blue', onClick: () => again(true) },
  ];
  // Rewind: take out only the first wrong piece (the level has exactly one answer, so it's the first that differs).
  const sol = g.level.solution;
  let ok = 0;
  while (ok < p.choices.length && p.choices[ok] === sol[ok]) ok++;
  if (!g.repair && save.gadgets.rewind > 0 && ok > 0) {
    btns.push({ label: t('⏪ Rewind ({n})', { n: save.gadgets.rewind }), cls: 'c-purple', gadget: 'rewind', onClick: () => {
      save.gadgets.rewind--;
      persist();
      p.choices = p.choices.slice(0, ok);
      again(true);
      toast('⏪ Rewind', ok === 1 ? t('Kept your first {n} right piece. Piece {next} was wrong.', { n: ok, next: ok + 1 }) : t('Kept your first {n} right pieces. Piece {next} was wrong.', { n: ok, next: ok + 1 }), 'good', { life: 2.6 });
      noteEvent('gadget', { id: 'rewind' });
    } });
  }
  showModal(`<h2>💥 ${esc(title)}</h2><p>${esc(why)}</p>${note}<p class="muted">${t('Try again: the pieces are cleared so you think the route through from the start.')}</p>`, btns);
}

// Races: a crash wipes that player's pieces and they start the puzzle again.
function retryRace(p) {
  p.board.stopPlayerRun();
  if (!game || game.roundOver) return;
  p.choices = [];
  if (p.state === 'crashed') p.state = 'build';
  applyChoices(p);
  peek(p);
}

function repairPrompt(resume, head = '') {
  const body = `${head}<h2>${t('🔧 Your train needs a repair')}</h2><p>${t('It has crashed too many times. Do a quick repair job (an easy track) for free, or pay 🪙 {n}.', { n: REPAIR_PRICE })}</p><p class="muted">${t('You have 🪙 {n}', { n: save.coins })}</p>`;
  showModal(body, [
    { label: '🔧 Repair job (free)', onClick: () => { hideModal(); startSingle({ difficulty: 'easy', repair: true, after: resume }); } },
    { label: t('🪙 Pay {n}', { n: REPAIR_PRICE }), cls: 'c-orange', onClick: () => {
      if (save.coins < REPAIR_PRICE) { sfx.error(); toast('Not enough coins 🪙', 'Do the free repair job instead', 'bad'); return; }
      save.coins -= REPAIR_PRICE;
      fullRepair();
      hideModal();
      resume();
    } },
    { label: '🏠 Menu', cls: 'c-blue', onClick: () => goMenu() },
  ]);
}
function fullRepair() {
  save.condition = maxCondition(save);
  persist();
  renderCondition();
}

// ---------------- super mode ----------------
// The map is shown for a few seconds, then covered. It comes back while the train runs.
// from: seconds left to look (a resumed pause carries on where it stopped)
function peek(p, from = game?.superSec) {
  if (!game?.superSec || !p.dimEl) return;
  const g = game;
  clearInterval(p.peekTimer);
  p.dimEl.classList.remove('on');
  const label = p.dimEl.querySelector('.peek');
  let left = from;
  const show = () => { p.peekLeft = left; label.textContent = left > 0 ? `👀 ${left}` : ''; if (g.players.length > 1) renderPanel(p); };
  show();
  p.peekTimer = setInterval(() => {
    if (game !== g) { clearInterval(p.peekTimer); return; }
    left--;
    show();
    if (left > 0) return;
    clearInterval(p.peekTimer);
    if (p.state === 'build') { p.dimEl.classList.add('on'); sfx.tick(); }
  }, 1000);
}
function reveal(p) {
  clearInterval(p.peekTimer);
  p.peekLeft = 0;
  if (!p.dimEl) return;
  p.dimEl.querySelector('.peek').textContent = '';
  p.dimEl.classList.remove('on');
}
const peekAll = () => game?.players.forEach((p) => peek(p)); // (not forEach(peek): its second argument, the index, would be taken for the seconds)

function arrived(p) {
  const time = (performance.now() - game.startTime) / 1000;
  if (game.mode === 'online') {
    // Online the server decides the round: a train at the station is a pending finish ('arriving', no
    // victory sound, never published as won) until roundOver says who got there first.
    if (game.roundOver || p.state !== 'running') return; // someone else already won: no local victory
    p.time = time;
    p.state = 'arriving';
    renderPanel(p);
    sendProgress(p);
    race.arrive();
    return;
  }
  p.frozenAtArrival = game.freezeUntil > performance.now();
  p.time = game.mode === 'single' ? Math.round(time * 10) / 10 : time; // the time on screen is the time that counts for stars
  // the shared rankings leave out what single-player add-ons saved (rankedTime)
  if (game.mode === 'single') p.rankTime = rankedTime(p.time, { dist: p.board.runs.find((r) => !r.ghost)?.route.dist, speed: turboSpeed(save), frozen: (game.frozenMs || 0) / 1000 });
  p.state = 'won';
  sfx.win();
  buzz([20, 40, 20, 40, 90]);
  renderPanel(p);
  if (game.mode === 'local') {
    if (game.roundOver) return;
    game.roundOver = true;
    p.score++;
    // every other player is 'done' now: building, still driving, or holding a crash pose (like online)
    settleLocal(game.players, p);
    for (const q of game.players) { clearTimeout(q.autoTimer); renderPanel(q); }
    sfx.roundWin();
    noteEvent('race');
    const g = game;
    setTimeout(() => { if (game === g) localRoundOver(p); }, 1600); // not over a race started since
  }
}

function singleResult(p) {
  const g = game;
  if (g.repair) {
    fullRepair();
    const btns = [];
    if (g.after) btns.push({ label: '▶ Carry on', onClick: g.after });
    btns.push({ label: '🏠 Menu', cls: 'c-blue', onClick: () => goMenu() });
    showModal(`<h2>${t('🔧 Train repaired!')}</h2><p>${t('Good as new: 🔧 {n}/{max}', { n: save.condition, max: maxCondition(save) })}</p>`, btns);
    return;
  }
  const { stars, byMistakes, byTime } = starsFor(p, g.par);
  const n = g.campaign;
  const time = Math.round(p.time * 10) / 10;
  let coins = 0, best = null;
  if (n) {
    const before = save.stars[n] || 0;
    coins = levelCoins(stars, before); // extra for each new star
    save.stars[n] = Math.max(before, stars);
    best = save.best[n];
    if (!best || time < best) save.best[n] = time;
  } else if (g.daily) {
    ({ best, coins } = dailyWin(save, g.daily.date, time));
  } else if (g.trip !== null && g.trip !== undefined) {
    const r = tripWin(save, g.tripStart, g.trip);
    coins = r.coins;
    g.tripFinished = r.finished;
    g.tripStart = r.trip;
  } else {
    coins = 3 + g.level.gapCount * 2;
  }
  skillUpdate(save, { won: true, crashes: p.crashes, hints: p.hints, stars });
  if (stars === 3 && save.condition < maxCondition(save)) save.condition++; // a perfect run fixes a little damage
  save.coins += coins;
  const tr = g.traits;
  const win = { stars, hints: p.hints, crashes: p.crashes, gaps: g.level.gapCount, time, tunnels: tr.tunnels, cross: tr.cross, traps: tr.rocks, superSec: g.superSec, daily: !!g.daily,
    frozen: p.frozenAtArrival, quick: !n && !g.daily && (g.trip ?? null) === null ? g.difficulty : null, night: g.level.params?.tod === 'night', sunset: g.level.params?.tod === 'sunset', theme: g.level.theme, trip: g.trip !== null && g.trip !== undefined };
  const done = missionEvent(save, 'win', win);
  const got = stickerEvent(save, 'win', win);
  persist();
  const missionHtml = missionLines(done) + stickerLines(got);
  const starHtml = `<div class="stars">${[0, 1, 2].map((i) => `<span class="${i < stars ? 'on' : ''}">★</span>`).join('')}</div>`;
  const msg = ['', t('You made it!'), t('Great driving!'), t('Perfect run!')][stars];
  // what one more star would take
  const faster = Math.ceil((time - (byTime === 2 ? g.par.par3 : g.par.par2)) * 10) / 10;
  const why = byTime < byMistakes ? `<p class="nudge">⏱ ${esc(t('{n} s faster gives you {stars}', { n: faster, stars: '★'.repeat(byTime + 1) }))}</p>`
    : stars < 3 ? `<p class="nudge">${esc(t(p.crashes ? 'No crash gives you more ★' : 'No hint gives you more ★'))}</p>` : '';
  const record = best && time < best ? ' · ' + t('🎯 new best!') : best ? ' · ' + t('best {n}', { n: sec(best) }) : '';
  const board = n ? 'L' + n : g.daily ? 'D' + g.daily.date : null;
  const body = `<h2>🎉 ${msg}</h2>${starHtml}<p>⏱ ${sec(time.toFixed(1))}${record} · 💥 ${p.crashes} · 💡 ${p.hints}</p>${why}`
    + `<p class="coins-won">+🪙 <span id="coin-count">${coins}</span></p>${missionHtml}${board ? `<p class="muted" id="rank-line">${t('Checking the rankings…')}</p>` : ''}`;
  if (board) {
    const fair = p.rankTime ?? time;
    const note = fair > time ? ' · ' + t('counted as {n}s, without ⚡ or 🧊', { n: fair.toFixed(1) }) : '';
    const line = () => (game === g ? $('#rank-line') : null); // a slow answer never lands on the next level's window
    submitScore(board, fair, stars).then((r) => {
      const el = line();
      if (el && r.me) el.textContent = (g.daily ? t("🏆 You're #{rank} of {count} today", { rank: r.me.rank, count: r.count }) : t("🏆 You're #{rank} of {count} on this level", { rank: r.me.rank, count: r.count })) + note;
    }).catch((e) => { const el = line(); if (el) el.textContent = rankFailText(e); });
  }
  setTimeout(() => celebrate(g, stars, coins), 0); // once the window below is up
  if (g.trip !== null && g.trip !== undefined) {
    const trip = g.tripStart; // the trip the run was credited to (tripWin), even if a new day has begun
    // "Next stop" plays today's trip, so it is only offered while the run's trip is still today's
    const next = trip.date === today() ? trip.done.findIndex((d) => !d) : -1;
    const dots =`<p class="trip-line">${trip.done.map((d) => (d ? '🟠' : '⚪')).join(' ')}</p>`;
    const extra = g.tripFinished ? `<p class="coins-won">${t('🧭 Trip complete! +🪙 {n} bonus', { n: TRIP_BONUS })}</p><p class="muted">${t('A new trip is ready tomorrow.')}</p>` : '';
    const btns = next >= 0 ? [{ label: t('Next stop {n} ▶', { n: next + 1 }), onClick: () => startSingle({ trip: next }) }] : [];
    btns.push({ label: '🏠 Menu', cls: 'c-blue', onClick: () => goMenu() });
    showModal(body + dots + extra, btns);
  } else if (g.daily) {
    showModal(body, [
      { label: '🏆 Rankings', onClick: () => { rankTab = 'daily'; goMenu('ranks'); } },
      { label: '🏠 Menu', cls: 'c-blue', onClick: () => goMenu() },
    ]);
  } else if (n) {
    const btns = [];
    if (n < TOTAL_LEVELS) btns.push({ label: 'Next level ▶', cls: 'c-green main', onClick: () => startSingle({ campaign: n + 1 }) });
    btns.push({ label: stars < 3 ? '↺ ' + t('Try for ★★★') : '↺ Replay', cls: 'c-orange', onClick: () => startSingle({ campaign: n }) });
    btns.push({ label: '🗺️ Levels', cls: 'c-blue', onClick: () => goMenu('levels') });
    showModal(body + (n === TOTAL_LEVELS ? `<p><b>${t('You finished every level! 🏆')}</b></p>` : ''), btns);
  } else {
    const d = game.difficulty;
    showModal(body, [
      { label: 'New puzzle ▶', onClick: () => startSingle({ difficulty: d }) },
      { label: '🏠 Menu', cls: 'c-blue', onClick: () => goMenu() },
    ]);
  }
}

/** The win window comes alive: the stars land one by one, each with its note, while the coins count up. */
function celebrate(g, stars, coins) {
  const el = $('#coin-count');
  if (game !== g || !el || !modalOpen()) return;
  for (let i = 0; i < stars; i++) setTimeout(() => { if (game === g && modalOpen()) { sfx.note(i * 2); buzz(15); } }, 200 + i * 330); // in step with .stars in style.css
  if (quality.calm || coins < 2) return;
  const from = performance.now(), ms = Math.min(1200, 200 + coins * 30);
  const step = () => {
    if (!el.isConnected) return;
    const k = Math.min(1, (performance.now() - from) / ms);
    el.textContent = String(Math.round(coins * k));
    if (k < 1) requestAnimationFrame(step);
  };
  step();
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
    showModal(`<h2>🏆 ${esc(t('{name} wins!', { name: winner.name }))}</h2><p>${t('Round {n} of {of}', { n: game.round, of: game.rounds })} · ${sec(winner.time.toFixed(1))}</p>${scoreTable(players)}`, [
      { label: 'Next round ▶', onClick: () => { hideModal(); startLocalRound(players); } },
      { label: '🏠 Menu', cls: 'c-blue', onClick: () => goMenu() },
    ], { auto: { ms: 6000 } });
  } else {
    const best = Math.max(...players.map((p) => p.score));
    const champs = players.filter((p) => p.score === best).map((p) => esc(p.name));
    showModal(`<h2>👑 ${champs.length > 1 ? t('{names} tie!', { names: champs.join(' & ') }) : t('{name} wins the race!', { name: champs[0] })}</h2>${scoreTable(players)}`, [
      { label: '↺ Play again', onClick: () => { hideModal(); startLocalRound(null); } },
      { label: '🏠 Menu', cls: 'c-blue', onClick: () => goMenu() },
    ]);
    sfx.win();
  }
}

// ---------------- online ----------------
/** Cosmetic progress for the others' live board. Never claims a finish (standings.js progressStatus). */
function sendProgress(p) {
  if (!game || game.mode !== 'online') return;
  const status = progressStatus(p.state);
  net.send({ t: 'progress', filled: p.choices.length, ...(status ? { status } : {}) });
  renderLiveBoard();
}

const STATUS_ICON = { build: '🛠️', running: '🚂', crashed: '💥', arriving: '⏳', won: '🏁', done: '⌛', lobby: '⌛' };
const MEDALS = ['🥇', '🥈', '🥉'];
// Avatars: a known id (AVATARS) or a short emoji is drawn in a ring of the room colour; no avatar (an older
// client) → the plain colour dot.
function whoHtml(p) {
  const av = avatarIcon(p.avatar);
  return av ? `<span class="av" style="--pc:${p.color}" title="${esc(t(avatarName(p.avatar)))}">${esc(av)}</span>` : `<span class="dot" style="--pc:${p.color}"></span>`;
}

/** The avatar picker (Online screen and lobby). Locked engine avatars say how to get them. */
function renderAvatarPicker(box) {
  const mine = avatarOf(save);
  box.innerHTML = AVATARS.map((a) => {
    const ok = hasAvatar(save, a.id);
    const tip = ok ? t(a.name) : `${t(a.name)}: ${t(a.how)}`;
    return `<button type="button" class="avp${a.id === mine ? ' on' : ''}${ok ? '' : ' locked'}" data-av="${a.id}" role="radio" aria-checked="${a.id === mine}" aria-label="${esc(tip)}" title="${esc(tip)}">${a.icon}</button>`;
  }).join('');
}
function renderAvatarNow() {
  $('#online-avatar-now').textContent = `${avatarIcon(avatarOf(save))} ${t(avatarName(avatarOf(save)))}`;
}
function pickAvatar(id) {
  const a = AVATARS.find((x) => x.id === id);
  if (!a) return;
  if (!hasAvatar(save, id)) { sfx.click(); toast(`🔒 ${t(a.name)}`, a.how, '', { life: 1.8 }); return; }
  sfx.click();
  save.avatar = id;
  persist();
  renderAvatarPicker($('#online-avatars'));
  renderAvatarPicker($('#lobby-avatars'));
  renderAvatarNow();
  if (online) net.send({ t: 'profile', avatar: id }); // the server re-sends the room with your new avatar
}
for (const id of ['#online-avatars', '#lobby-avatars']) {
  $(id).addEventListener('click', (e) => { const b = e.target.closest('[data-av]'); if (b) pickAvatar(b.dataset.av); });
}
$('#lobby-avatar-btn').addEventListener('click', () => {
  sfx.click();
  const box = $('#lobby-avatars');
  box.hidden = !box.hidden;
  $('#lobby-avatar-btn').setAttribute('aria-expanded', String(!box.hidden));
  if (!box.hidden) renderAvatarPicker(box);
});
/**
 * Live leaderboard rows: the server's standings, plus fresher progress messages and your own board.
 * 'won' / 'done' only ever come from the server; your own pending finish shows as 'arriving'.
 */
function liveRows() {
  if (!online) return [];
  const gaps = game?.level?.gapCount || 0;
  const base = online.standings?.length ? online.standings
    : online.players.map((p) => ({ ...p, status: 'build', filled: 0, total: gaps, time: null }));
  const me = game?.mode === 'online' ? game.players[0] : null;
  const settled = (s) => s === 'won' || s === 'done';
  return rankRows(base.map((r) => {
    const row = { ...r, total: r.total || gaps };
    const o = online.opp[r.id];
    if (me && r.id === net.id) {
      row.filled = me.choices.length;
      row.total = gaps;
      if (!settled(row.status) && !settled(me.state)) row.status = me.state;
    } else if (o) {
      row.filled = o.filled ?? row.filled;
      row.total = o.total || row.total;
      if (o.status && !settled(row.status) && !settled(o.status)) row.status = o.status;
    }
    return row;
  }));
}

/** The shared scoreboard beside the board: everyone's score and how far they are this round. */
function renderLiveBoard() {
  const box = $('#opponents');
  if (!online || !game || game.mode !== 'online') { box.hidden = true; return; }
  box.hidden = false;
  const rows = liveRows();
  const head = `<div class="lb-head">🏆 ${t('Round {n}/{of}', { n: game.round, of: game.rounds })}</div>`;
  box.innerHTML = head + rows.map((r) => {
    const total = r.total || 1;
    const won = r.status === 'won';
    const pct = won ? 100 : Math.round(Math.min(1, r.filled / total) * 100);
    const me = r.id === net.id;
    const pr = r.away && !me ? '📶 …' : won ? `🏁${Number.isFinite(r.time) ? ` ${sec(r.time.toFixed(1))}` : ''}` : `${STATUS_ICON[r.status] || '🛠️'} ${r.filled}/${total}`;
    return `<div class="opp${me ? ' me' : ''}${won ? ' won' : ''}${r.away && !me ? ' away' : ''}" style="--pc:${r.color}"><span class="rk">${r.rank}</span>${whoHtml(r)}<span class="nm">${esc(me ? t('{name} (you)', { name: r.name }) : r.name)}</span><span class="sc">★${r.score}</span><span class="bar"><i style="width:${pct}%"></i></span><span class="pr">${pr}</span></div>`;
  }).join('') + (rows.length < 2 ? `<div class="opp lb-wait" style="--pc:#aaa"><span class="nm">${t('Waiting for friends…')}</span></div>` : '');
}

/** Between-round / final standings: rank, this round's result, score (+1 for the round winner). */
function standingsTable(rows, m) {
  return `<table class="score-table stand-table">${rows.map((r) => {
    const won = r.id === m.winnerId;
    const res = won ? `🏁 ${Number.isFinite(r.time) ? sec(r.time.toFixed(1)) : ''}` : r.total ? `${STATUS_ICON[r.status] || '⌛'} ${r.filled || 0}/${r.total}` : '';
    const rank = m.final ? (MEDALS[r.rank - 1] || r.rank) : r.rank;
    const who = `${whoHtml(r)}${esc(r.name)}${r.id === net.id ? ` <small>${t('(you)')}</small>` : ''}${r.left ? ` <small>${t('(left)')}</small>` : ''}`;
    return `<tr class="${r.id === net.id ? 'me' : ''}${won ? ' won' : ''}"><td class="rk">${rank}</td><td class="who">${who}</td><td class="rt">${res}</td><td>★ ${r.score}${won ? ' <b class="plus">+1</b>' : ''}</td></tr>`;
  }).join('')}</table>`;
}

/**
 * The results window between rounds and at the end. The table and the champion come only from the
 * finished round's frozen standings (online.last, see standings.js resultRows): someone leaving or
 * joining afterwards changes neither. The live room (hostId, state) only decides the buttons, so when
 * the host leaves mid-results the new host gets Next / Play again.
 */
function renderResults() {
  if (!online?.last || (online.state !== 'roundOver' && online.state !== 'over')) return;
  const m = online.last;
  const host = online.hostId === net.id;
  // the host's Next / Play again for these results could not be built (error code 'level'): see failedAdvance
  const failed = online.advanceFailed?.roundId === m.roundId ? online.advanceFailed : null;
  const here = online.players.map((p) => p.id).join(',');
  const key = `${m.roundId}|${online.state}|${online.hostId}|${here}|${failed ? failed.n : 0}`;
  if (key === online.resultsKey && modalOpen()) return;
  const first = online.cheered !== m.roundId;
  online.cheered = m.roundId;
  online.resultsKey = key;
  const rows = resultRows(m, online.players);
  const where = m.level ? t('Level {n}', { n: m.level }) : diffName(m.difficulty);
  const table = standingsTable(rows, m);
  const note = host && failed ? `<p class="bad center">⚠️ ${esc(t(failed.msg || 'Could not build the next track.'))}<br>${t('🏠 Lobby takes you back to the track settings.')}</p>` : '';
  // the buttons (and whether Next starts by itself) come from standings.js resultsActions
  const act = resultsActions({ host, final: !!m.final, failed: !!failed });
  const BUTTONS = {
    next: { label: 'Next round ▶', onClick: () => hostSend('next') },
    again: { label: '↺ Play again', onClick: () => hostSend('start') },
    lobby: { label: '🏠 Lobby', cls: 'c-blue', onClick: () => hostSend('lobby') },
    leave: { label: 'Leave', cls: 'c-red', onClick: leaveOnline },
  };
  const buttons = act.buttons.map((b) => BUTTONS[b]);
  const opts = act.auto ? { auto: { ms: act.auto } } : {};
  if (!m.final) {
    const youWon = m.winnerId === net.id;
    const time = Number.isFinite(m.time) ? ` · ${sec(m.time.toFixed(1))}` : '';
    const body = `<h2>${youWon ? t('🏆 You win the round!') : `🏁 ${esc(t('{name} wins the round!', { name: (avatarIcon(m.winnerAvatar) ? avatarIcon(m.winnerAvatar) + ' ' : '') + m.winnerName }))}`}</h2><p class="muted">${t('Round {n} of {of}', { n: m.round, of: m.rounds })}${where ? ` · ${esc(where)}` : ''}${time}</p>${table}`;
    showModal(body + (host ? note : `<p class="muted center">${t('Waiting for the host to start the next round…')}</p>`), buttons, opts);
  } else {
    const champs = champions(rows);
    const names = champs.map((r) => esc((avatarIcon(r.avatar) ? avatarIcon(r.avatar) + ' ' : '') + r.name)).join(' & ');
    const body = `<h2>👑 ${champs.length > 1 ? t('{names} tie!', { names }) : t('{name} wins!', { name: names })}</h2><p class="muted">${t('Game over · {n} rounds', { n: m.rounds })}</p>${table}`;
    showModal(body + (host ? note : `<p class="muted center">${t('Waiting for the host: play again or back to the lobby…')}</p>`), buttons, opts);
    if (first) sfx.win();
  }
  roomUI.dock($('#modal-body table'));
}

/**
 * Host buttons on the results window. If the server ignores it (the host changed meanwhile), the results
 * come back after a moment; if it refuses (no level could be built: the `error` handler), at once.
 */
function hostSend(t) {
  hideModal();
  if (!online) return;
  net.send({ t });
  online.resultsKey = null;
  const roundId = online.last?.roundId;
  clearTimeout(online.backTimer);
  online.backTimer = setTimeout(() => { if (online?.last?.roundId === roundId && (online.state === 'roundOver' || online.state === 'over')) renderResults(); }, 2500);
}

const pickOf = (o) => (o?.pick?.type === 'level' && Number.isInteger(o.pick.level) ? o.pick : { type: 'random' });
function pickNote(pick, o) {
  if (pick.type === 'level') {
    const name = levelName(pick.level), level = `${pick.level}${name ? ` · ${name}` : ''}`;
    return o.rounds > 1 ? t('Everyone plays Adventure Level {level}, then the next level each round.', { level }) : t('Everyone plays Adventure Level {level}.', { level });
  }
  return t('Everyone gets the same new {kind} puzzle each round.', { kind: diffName(o.difficulty) });
}

function renderLobby() {
  if (!online) return;
  $('#lobby-code').textContent = $('#lobby-code2').textContent = online.code;
  $('#lobby-link').textContent = `${location.origin}${location.pathname}?room=${online.code}`;
  $('#lobby-share').hidden = !navigator.share;
  $('#lobby-count').textContent = t('Players {n}/{of}', { n: online.players.length, of: online.maxPlayers || 4 });
  $('#lobby-players').innerHTML = online.players.map((p) => `<li style="--pc:${p.color}">${whoHtml(p)}${esc(p.id === net.id ? t('{name} (you)', { name: p.name }) : p.name)}${p.away ? ' <small class="muted">📶 …</small>' : ''}${p.id === online.hostId ? `<span class="host">${t('👑 host')}</span>` : ''}</li>`).join('');
  roomUI.dock($('#lobby-players'));
  const host = online.hostId === net.id;
  const pick = pickOf(online);
  $('#lobby-pick').value = pick.type;
  $('#lobby-level-wrap').hidden = pick.type !== 'level';
  $('#lobby-diff-wrap').hidden = pick.type === 'level'; // a level brings its own difficulty
  if (pick.type === 'level' && document.activeElement !== $('#lobby-level')) $('#lobby-level').value = String(pick.level);
  $('#lobby-pick-note').textContent = pickNote(pick, online);
  $('#lobby-diff').value = online.difficulty;
  $('#lobby-rounds').value = String(online.rounds);
  $('#lobby-super').value = String(online.superSec || 0);
  for (const id of ['#lobby-pick', '#lobby-level', '#lobby-diff', '#lobby-rounds', '#lobby-super']) $(id).disabled = !host;
  $('#lobby-start').hidden = !host;
  $('#lobby-wait').hidden = host;
  $('#lobby-start').textContent = online.players.length < 2 ? t('🚂 Start (solo practice)') : t('🚂 Start game ({n} players)', { n: online.players.length });
}

/**
 * This page and the game server speak different protocol versions. 'reload': this page is older than
 * the server (an open tab from before an update), so offer a reload. 'server': the server is older
 * (mid-update), so ask to try again shortly. Either way, no room is created or joined.
 */
function versionPrompt(kind) {
  net.cancelAttempt();
  net.close();
  race.end();
  if (online) { online = null; goMenu('online'); } // back to Create / Join, where the message shows
  if (kind === 'server') {
    $('#online-status').textContent = t('⚠️ The game server is being updated. Try again in a minute.');
    return;
  }
  $('#online-status').textContent = t('⚠️ Rail Quest has been updated. Reload the page to play online.');
  showModal(`<h2>${t('🔄 New version ready')}</h2><p>${t('Rail Quest has been updated. Reload the page so everyone in the room plays the same puzzle.')}</p>`, [
    { label: '↻ Reload', onClick: () => location.reload() },
    { label: 'Not now', cls: 'c-blue', onClick: () => hideModal() },
  ]);
}

// Create / Join is one online attempt (net.startAttempt): connect, send the room request tagged with the
// attempt id, wait for the room that echoes it. Leaving the Online screen first cancels the attempt
// (cancelOnlineAttempt, called from show()): its socket closes and nothing late from it is accepted.
// Both buttons stay disabled for the whole attempt, until its own answer (room or error), its timeout
// (net.js `requestLost`: the socket is closed, so the server drops any room it joined) or a cancel.
let connecting = false;
function setConnecting(on) {
  connecting = on;
  $('#online-create').disabled = $('#online-join').disabled = on;
}
/** Leaving the Online screen with no room yet: drop a connect / create / join still in flight. */
function cancelOnlineAttempt() {
  if (online || !net.cancelAttempt()) return;
  setConnecting(false);
  $('#online-status').textContent = '';
}
async function onlineConnect() {
  if (connecting || net.busy) return null; // Create/Join already in progress: one room request at a time
  const name = ($('#online-name').value.trim() || 'Engineer').slice(0, 16);
  save.name = name;
  persist();
  const attempt = net.startAttempt();
  if (!attempt) return null;
  $('#online-status').textContent = t('Connecting…');
  setConnecting(true);
  try {
    await net.connect();
    if (!net.isCurrent(attempt)) return null; // left the Online screen meanwhile
    // both sides must speak the same protocol, or the players could race on different puzzles
    const mismatch = net.mismatch;
    if (mismatch) { versionPrompt(mismatch); return null; }
    $('#online-status').textContent = '';
    return { name, attempt };
  } catch (e) {
    if (!net.isCurrent(attempt)) return null; // cancelled: no error for an attempt the player abandoned
    $('#online-status').textContent = `⚠️ ${t(e.message)} ${t('Start it with “npm start”.')}`;
    net.settle();
    return null;
  } finally {
    // connected: the buttons stay locked while the room request is in flight (see roomRequest)
    if (!net.isCurrent(attempt)) setConnecting(net.busy);
  }
}
/** Send the Create / Join for a connected attempt. If it cannot go out, the attempt ends here. */
function roomRequest(r, msg) {
  if (!r) return;
  if (net.request(r.attempt, msg)) return; // locked until its answer, timeout or cancel
  if (!net.isCurrent(r.attempt)) return; // cancelled meanwhile
  net.settle();
  setConnecting(false);
  $('#online-status').textContent = t('⚠️ Could not reach the game server. Try again.');
}
net.on('requestLost', ({ reason }) => {
  if (online) return;
  setConnecting(false);
  $('#online-status').textContent = reason === 'timeout' ? t('⚠️ The game server did not answer. Try again.') : t('⚠️ Lost the connection to the game server. Try again.');
});

$('#online-create').addEventListener('click', async () => {
  sfx.click();
  const r = await onlineConnect();
  roomRequest(r, { t: 'create', v: CLIENT_PROTOCOL, name: r?.name, avatar: avatarOf(save) });
});
$('#online-join').addEventListener('click', async () => {
  sfx.click();
  if (connecting || net.busy) return;
  const code = $('#online-code').value.trim().toUpperCase();
  if (!/^[A-Z]{4}$/.test(code)) { $('#online-status').textContent = t('Type the 4-letter room code.'); return; }
  const r = await onlineConnect();
  roomRequest(r, { t: 'join', v: CLIENT_PROTOCOL, code, name: r?.name, avatar: avatarOf(save) });
});
$('#online-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#online-join').click(); });
$('#lobby-leave').addEventListener('click', () => leaveOnline());
$('#lobby-copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('#lobby-link').textContent); toast('Link copied! 📋', 'Send it to your friends', 'good'); }
  catch { toast('Copy failed', 'Select the link and copy it', 'bad'); }
});
$('#lobby-share').addEventListener('click', () => {
  if (!online || !navigator.share) return;
  navigator.share({ title: 'Rail Quest', text: t('Race me in Rail Quest! Room code {code}', { code: online.code }), url: $('#lobby-link').textContent }).catch(() => {});
});
// first Adventure level without stars: a sensible start when the host switches to "Adventure level"
function nextAdventureLevel() {
  let n = 1;
  while (n < TOTAL_LEVELS && save.stars[n]) n++;
  return n;
}
function sendRoomSettings() {
  if (!online || online.hostId !== net.id) return;
  let pick = { type: 'random' };
  if ($('#lobby-pick').value === 'level') {
    const n = Math.round(Number($('#lobby-level').value));
    const level = Number.isFinite(n) && n >= 1 ? Math.min(TOTAL_LEVELS, n) : 1;
    $('#lobby-level').value = String(level);
    pick = { type: 'level', level };
  }
  net.send({ t: 'settings', difficulty: $('#lobby-diff').value, rounds: Number($('#lobby-rounds').value), superSec: Number($('#lobby-super').value), pick });
}
$('#lobby-pick').addEventListener('change', () => {
  if ($('#lobby-pick').value === 'level' && pickOf(online).type !== 'level') $('#lobby-level').value = String(nextAdventureLevel());
  sendRoomSettings();
});
for (const id of ['#lobby-diff', '#lobby-rounds', '#lobby-super', '#lobby-level']) $(id).addEventListener('change', sendRoomSettings);
$('#lobby-level').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#lobby-level').blur(); });
$('#lobby-start').addEventListener('click', () => { sfx.click(); net.send({ t: 'start' }); });

function leaveOnline() {
  net.leave();
  race.end();
  online = null;
  goMenu();
}

net.on('room', (m) => {
  // Not in a room yet: only the answer to this page's current Create / Join (same request id) counts.
  // A late answer to a cancelled attempt never pulls the page into a room.
  if (!online) {
    if (!net.claims(m)) return;
    net.settle();
    setConnecting(false);
  }
  const prev = online;
  const results = m.state === 'roundOver' || m.state === 'over';
  online = {
    opp: {}, resultsKey: null, ...(prev || {}),
    code: m.code, hostId: m.hostId, players: m.players, standings: Array.isArray(m.standings) ? m.standings : null,
    difficulty: m.difficulty, rounds: m.rounds, superSec: m.superSec, pick: m.pick, state: m.state, round: m.round, roundId: m.roundId ?? null,
    level: m.level ?? null, startAt: m.startAt ?? null, maxPlayers: m.maxPlayers || 4,
    // the last round result rides along with the snapshot between rounds (and after a host handoff)
    last: results ? (m.last || prev?.last || null) : null,
  };
  if (prev && prev.hostId !== m.hostId && m.hostId === net.id) toast('👑 You are the host now', results ? 'You choose when to carry on' : '', 'good', { life: 2.4 });
  if (m.state === 'lobby') {
    online.resultsKey = null;
    if (game?.mode === 'online' || prev?.state !== 'lobby' || $('#scr-lobby').hidden) {
      if (game) { endGame(); hideModal(); startDemo(); }
      else if (prev && prev.state !== 'lobby') hideModal(); // results window from a finished game
      show('lobby');
    }
    renderLobby();
  } else if (results) {
    if (!game) hideScreens();
    // a result this page has not applied yet (its roundOver was missed): settle the board and show it, the
    // same path as roundOver; else, joined between rounds or results already up: redraw from this snapshot
    const fresh = resultToApply(online, m, 'room');
    if (fresh) applyResult(fresh, true);
    else if (!game || game.mode !== 'online' || online.resultsKey !== null) renderResults();
  }
  renderLiveBoard();
});
net.on('error', (m) => {
  // Not in a room: only errors answering the current Create / Join are shown (late ones are dropped).
  if (!online) {
    if (!net.claims(m)) return;
    net.settle();
    setConnecting(false);
  }
  if (m.code === 'update') { versionPrompt('reload'); return; } // the server needs a newer page than this one
  // Next / Play again could not be built and the room stayed on the results: show them again now, with
  // Next waiting for a click (no auto-advance, or a persistent failure would resend Next forever) and Lobby
  const failed = online && failedAdvance(online, m);
  if (failed) {
    clearTimeout(online.backTimer);
    online.advanceFailed = { roundId: failed, msg: typeof m.msg === 'string' ? m.msg : '', n: (online.advanceFailed?.n || 0) + 1 };
    online.resultsKey = null;
    renderResults();
    return;
  }
  $('#online-status').textContent = '⚠️ ' + t(m.msg); // the server speaks English
  toast('Oops', m.msg, 'bad');
});
net.on('left', (m) => { if (online) { delete online.opp[m.id]; toast(t('{name} left', { name: m.name }), '', '', { life: 1.4 }); } });
net.on('progress', (m) => { if (!online) return; online.opp[m.id] = m; renderLiveBoard(); });
net.on('standings', (m) => {
  if (!online || !Array.isArray(m.standings)) return;
  if (game?.mode === 'online' && m.roundId !== game.roundId) return;
  online.standings = m.standings;
  online.opp = {}; // the server's rows already include every progress message sent before them
  renderLiveBoard();
});
net.on('run', (m) => {
  if (!game || game.mode !== 'online' || m.roundId !== game.roundId) return;
  const who = online.players.find((p) => p.id === m.id);
  game.players[0].board.run(m.choices, { ghost: true, color: who?.color || '#888' });
});
net.on('round', (m) => {
  if (!online) return;
  // every server this page can join sends a shared start time and a round id; without them this is not a verified race
  if (!Number.isFinite(m.startAt) || typeof m.roundId !== 'string') { versionPrompt('server'); return; }
  net.ping(); // a fresh clock sample for this countdown
  Object.assign(online, {
    opp: {}, players: m.players, standings: Array.isArray(m.standings) ? m.standings : null, state: 'playing',
    round: m.round, roundId: m.roundId, rounds: m.rounds, level: m.level ?? null, startAt: m.startAt ?? null, last: null, resultsKey: null,
  });
  if (m.pick) online.pick = m.pick;
  // the server picks the round: an Adventure level (m.level) or a random puzzle (difficulty + seed)
  const params = m.level ? campaignParams(m.level) : randomParams(m.difficulty, m.seed);
  const level = generateLevel(params);
  const meInfo = m.players.find((p) => p.id === net.id) || { name: save.name, color: PLAYER_COLORS[0], score: 0 };
  // your pattern on your room colour (gold would hide the colour, so it shows as plain here)
  const skin = { color: meInfo.color, pattern: skinOf(save).pattern === 'gold' ? 'plain' : skinOf(save).pattern };
  const me = makePlayer(0, t('{name} (you)', { name: meInfo.name }), meInfo.color, 'net', { score: meInfo.score, id: net.id, skin, avatar: meInfo.avatar ?? avatarOf(save) });
  const title = m.level ? `🌐 ${t('Level {n}', { n: m.level })} · ${levelName(m.level)}` : `🌐 ${t('Race')}`;
  beginMatch({ mode: 'online', level, players: [me], title, roundLabel: t('Round {n}/{of}', { n: m.round, of: m.rounds }), difficulty: m.difficulty, superSec: m.superSec || 0 });
  game.round = m.round;
  game.roundId = m.roundId;
  game.rounds = m.rounds;
  // (after beginMatch, which ends the old board) anything pending from the last round is gone; launches
  // from now on belong to this roundId
  race.begin(m.roundId);
  renderLiveBoard();
  countdownAt(m.startAt, () => { sendProgress(me); peekAll(); });
});
net.on('roundOver', (m) => {
  if (!online) return;
  // the same result again (the answer to a retried finish, or one a snapshot already applied) changes nothing
  const fresh = resultToApply(online, m, 'roundOver');
  if (fresh) applyResult(fresh, false);
});
/**
 * Apply a round result, once per round (resultToApply decides): from the roundOver broadcast, or from a
 * room snapshot's `last` when the broadcast was missed (snapshot: true; the snapshot already set the live
 * roster, state and standings, which are newer than the result's).
 */
function applyResult(m, snapshot) {
  race.onRoundOver(m);
  if (!snapshot) {
    Object.assign(online, { players: m.players, state: m.final ? 'over' : 'roundOver' });
    if (Array.isArray(m.standings)) online.standings = m.standings;
  }
  Object.assign(online, { last: m, resultsKey: null, opp: {} });
  const youWon = m.winnerId === net.id;
  if (game?.mode === 'online' && game.roundId === m.roundId) {
    game.roundOver = true;
    const me = game.players[0];
    me.board.settleRuns(); // the round is decided: no pending finish timer of this board may still fire
    const mine = m.players.find((p) => p.id === net.id);
    if (mine) me.score = mine.score;
    // only now, with the server's decision, does a finish become a win (or not)
    if (youWon) {
      me.state = 'won';
      sfx.win();
      buzz([20, 40, 20, 40, 90]);
    }
    for (const p of game.players) { clearTimeout(p.autoTimer); if (p.state !== 'won') p.state = 'done'; renderPanel(p); }
    if (youWon) { sfx.roundWin(); noteEvent('race'); }
    else toast(`🏁 ${t('{name} got there first', { name: (avatarIcon(m.winnerAvatar) ? avatarIcon(m.winnerAvatar) + ' ' : '') + m.winnerName })}`, Number.isFinite(m.time) ? sec(m.time.toFixed(1)) : '', '', { life: 1.2 });
  }
  renderLiveBoard();
  // a short pause so the winning train is seen arriving, then the standings
  const roundId = m.roundId;
  if (game?.mode !== 'online') { renderResults(); return; }
  setTimeout(() => { if (online?.last?.roundId === roundId) renderResults(); }, youWon ? 1600 : 1100);
}
// The server did not accept a run or a finish (rooms.js `rejected`). RaceLink matches it to the attempt it
// belongs to, retries where waiting fixes it (too-early, too-fast, a dropped launch) and otherwise calls
// raceFailed() below.
const REJECT_TEXT = {
  'no-run': key('The server never got your train. Try again!'),
  'run-does-not-reach': key('That track does not reach the station. Try again!'),
  'bad-choices': key('Something went wrong sending your track. Try again!'),
  'bad-attempt': key('Something went wrong sending your track. Try again!'),
  'too-early': key('Your train left before GO. Try again!'),
  'too-fast': key('Your finish did not count. Try again!'),
  'no-level': key('The server has no puzzle for this round.'),
  'no-ack': key('The game server did not answer. Try again!'),
};
net.on('runAck', (m) => { if (game?.mode === 'online') race.onAck(m); });
net.on('rejected', (m) => { if (online && game?.mode === 'online' && !game.roundOver) race.onRejected(m); });
/** This attempt can never count (refused, or no answer after the bounded retries): back to building. */
function raceFailed(what, reason) {
  if (!online || !game || game.mode !== 'online' || game.roundOver) return;
  const me = game.players[0];
  if (me.state === 'build') return;
  toast(what === 'run' ? '⚠️ Run not counted' : '⚠️ Finish not counted', REJECT_TEXT[reason] || 'Try that track again!', 'bad', { life: 2.6 });
  me.board.stopPlayerRun();
  me.choices = [];
  me.state = 'build';
  applyChoices(me);
  peek(me);
  sendProgress(me);
}
// The connection dropped mid-room (a locked phone, a Wi-Fi blip): net.js gets the seat back by itself while the
// board stays as it is; launches and finishes wait. 'close' only comes when the seat is really gone.
net.on('reconnecting', () => race.hold());
net.on('resumed', () => {
  race.resume();
  if (online && game?.mode === 'online' && !game.roundOver && game.roundId === online.roundId) sendProgress(game.players[0]);
});
net.on('close', () => {
  race.end();
  if (online) {
    const { code } = online;
    online = null;
    toast('Disconnected', 'Lost connection to the game server', 'bad', { life: 2.5 });
    goMenu('online');
    $('#online-code').value = code; // one tap on Join gets back in, if the room is still there
  }
});

// ---------------- level select ----------------
let worldTab = 0;
let lastLevel = 0; // the Adventure level played last on this visit: the map opens at its world
const worldOf = (n) => Math.min(WORLDS.length - 1, Math.floor((n - 1) / LEVELS_PER_WORLD));
const WORLD_COLORS = ['#2fb36b', '#ff8a2a', '#2f7fe0', '#c2408a', '#6f7b88', '#c8361f', '#3a6fd8', '#4f8a5b', '#ff4f9a', '#0f8fb8', '#5b4aa8', '#e0567f', '#7b5cf0', '#4f9a2f', '#1f7fa8', '#6a45a8'];
const worldColor = (i) => WORLD_COLORS[i % WORLD_COLORS.length];
function unlocked(n) {
  if (save.settings.unlock || n === 1) return true;
  if ((n - 1) % LEVELS_PER_WORLD === 0) return true; // first level of every world
  return !!save.stars[n - 1];
}
/** The world map: a line of stations (worlds, each with a ring of progress), and the chosen world's ten stops. */
function renderLevels() {
  const J = journeyStats(save), next = nextLevel(), here = worldOf(next), allDone = !!save.stars[next];
  $('#total-stars').textContent = `★ ${J.stars} / ${TOTAL_LEVELS * 3}`;
  const go = $('#lvl-next');
  go.dataset.n = next;
  go.style.setProperty('--wc', worldColor(here));
  go.innerHTML = `<i>${WORLDS[here].icon}</i><span>${esc(allDone ? t('Every level finished! 🏆') : t('Next stop'))}<b>${esc(t('Level {n}', { n: next }))} · ${esc(t(WORLDS[here].name))}</b></span><em aria-hidden="true">▶</em>`;
  $('#worlds').innerHTML = J.perWorld.map((w, i) => `<button class="world ${i === worldTab ? 'on' : ''} ${w.done === LEVELS_PER_WORLD ? 'done' : ''}" data-w="${i}" aria-pressed="${i === worldTab}" style="--wc:${worldColor(i)};--p:${w.done / LEVELS_PER_WORLD}">`
    + `<i>${w.icon}</i>${i === here && !allDone ? '<u aria-hidden="true">🚂</u>' : ''}<b>${t(w.name)}</b><small>★${w.stars}<span class="wb"> / ${LEVELS_PER_WORLD * 3}</span></small></button>`).join('');
  $$('#worlds .world').forEach((b) => b.addEventListener('click', () => {
    sfx.click(); worldTab = Number(b.dataset.w); renderLevels();
    $(`#worlds [data-w="${worldTab}"]`).focus({ preventScroll: true });
  }));
  // on phones the worlds are a sideways strip: keep the chosen one in view
  const on = $('#worlds .world.on');
  if (on && $('#worlds').scrollWidth > $('#worlds').clientWidth) $('#worlds').scrollLeft = on.offsetLeft - ($('#worlds').clientWidth - on.offsetWidth) / 2;
  const w = J.perWorld[worldTab];
  $('#world-panel').style.setProperty('--wc', worldColor(worldTab));
  $('#world-head').innerHTML = `<i>${w.icon}</i><div><b>${t(w.name)}</b><small>${t(w.blurb)}</small></div><span class="wp-bar" aria-hidden="true"><i style="width:${(100 * w.done) / LEVELS_PER_WORLD}%"></i></span><span class="wp-n">${w.done}/${LEVELS_PER_WORLD}</span>`;
  let html = '';
  for (let k = 1; k <= LEVELS_PER_WORLD; k++) {
    const n = worldTab * LEVELS_PER_WORLD + k;
    const st = save.stars[n] || 0;
    const open = unlocked(n);
    const label = `${t('Level {n}', { n })}, ${open ? t('{n} of 3 stars', { n: st }) : t('locked')}`;
    html += `<button class="lvl ${open ? '' : 'locked'} ${n === next && !allDone ? 'next' : ''} ${st ? 'won' : ''}" data-n="${n}" data-k="${k}" aria-label="${esc(label)}">${open ? n : '🔒'}<span class="st">${open ? [0, 1, 2].map((i) => (i < st ? '<b>★</b>' : '★')).join('') : ''}</span></button>`;
  }
  $('#level-grid').innerHTML = html;
  $$('#level-grid .lvl').forEach((b) => b.addEventListener('click', () => playLevel(Number(b.dataset.n))));
}
function playLevel(n) {
  if (!unlocked(n)) { sfx.error(); toast('Locked 🔒', 'Finish the level before it first', 'bad'); return; }
  sfx.click();
  startSingle({ campaign: n });
}
$('#lvl-next').addEventListener('click', () => playLevel(Number($('#lvl-next').dataset.n)));

$$('#scr-quick [data-diff]').forEach((b) => b.addEventListener('click', () => { sfx.click(); startSingle({ difficulty: b.dataset.diff }); }));

// ---------------- local setup ----------------
function renderLocalSetup() {
  const keys = LOCAL_KEYS[localCfg.n];
  $$('#local-count button').forEach((b) => b.classList.toggle('on', Number(b.dataset.n) === localCfg.n));
  $('#local-players').innerHTML = keys.map((k, i) => `
    <div class="lp" style="--pc:${PLAYER_COLORS[i]}">
      <span class="tag">P${i + 1}</span>
      <input data-i="${i}" value="${esc(localCfg.names[i] ?? localName(i))}" maxlength="14">
      <div class="keys">${t(KEYSETS[k].label)}</div>
    </div>`).join('');
  $$('#local-players input').forEach((inp) => inp.addEventListener('input', () => { localCfg.names[Number(inp.dataset.i)] = inp.value; renderVoiceSelect(); }));
  $('#local-diff').value = localCfg.difficulty;
  $('#local-rounds').value = String(localCfg.rounds);
  renderVoiceSelect();
}
function renderVoiceSelect() {
  const sel = $('#local-voice');
  sel.innerHTML = `<option value="-1">${t('Nobody')}</option>` + Array.from({ length: localCfg.n }, (_, i) => `<option value="${i}">${esc(localName(i))}</option>`).join('');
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
  $('#set-cross').checked = s.preview;
  $('#set-sound').checked = s.sound;
  $('#set-buzz').checked = s.buzz !== false;
  $('#set-buzz-row').hidden = !(touchPhone && navigator.vibrate);
  $('#set-unlock').checked = s.unlock;
  $('#set-gfx').value = s.gfx || 'auto';
  $('#set-ride').checked = s.ride;
  $('#set-motion').checked = quality.calm;
  $('#set-motion').disabled = lessMotion.matches && !s.motion; // the device asks for it already
  $('#set-bigtext').checked = s.bigText;
  $('#set-uilang').innerHTML = UI_LANGS.map((l) => `<option value="${l.code}">${l.label}</option>`).join('');
  $('#set-uilang').value = s.uiLang;
  for (const [id, key] of [['#set-music', 'musicVol'], ['#set-sfx', 'sfxVol']]) { $(id).value = String(Math.round(s[key] * 100)); $(id).style.setProperty('--v', $(id).value + '%'); }
  $('#set-gfx-now').textContent = s.gfx === 'auto' ? t('(now: {tier})', { tier: t(quality.tier) }) : '';
}
$('#set-gfx').addEventListener('change', (e) => {
  save.settings.gfx = e.target.value;
  persist();
  quality.set(detectTier(save.settings.gfx));
  dprCap = quality.t.dpr; applyDpr(); layout();
  renderSettings();
});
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
  let note;
  if (engine === 'offline' && !en) note = t('Offline voice is English only, so this language uses the browser’s voice.');
  else if (engine === 'offline') {
    const p = getModelProgress();
    note = p.active && !p.done
      ? t('Downloading offline voice… {n}%', { n: Math.min(99, Math.round(100 * p.loaded / (p.total || 1))) })
      : t('Runs on this device: quick, private and works without internet. Downloads 28 MB once, then stays on the device.');
    if (!p.active) modelSaved().then((ok) => {
      if (ok && save.settings.engine === 'offline') $('#set-engine-note').textContent = t('✅ Saved on this device: no download needed. Quick, private and works without internet.');
    });
  }
  else if (engine === 'browser') note = engines.browser.onDevice ? t('Your browser recognises this language on the device.') : t('Uses Google (Chrome) or Apple (Safari) speech recognition. Needs internet.');
  else note = en ? t('Uses the browser’s voice, and switches to offline voice when there’s no internet.') : t('Uses the browser’s voice (Cantonese and Mandarin need internet).');
  $('#set-engine-note').textContent = note;
}
$('#set-autogo').addEventListener('change', (e) => { save.settings.autoGo = e.target.checked; persist(); });
$('#set-cross').addEventListener('change', (e) => { save.settings.preview = e.target.checked; persist(); });
$('#set-buzz').addEventListener('change', (e) => { save.settings.buzz = e.target.checked; persist(); buzz(30); });
$('#set-sound').addEventListener('change', (e) => { save.settings.sound = e.target.checked; setSound(e.target.checked); persist(); syncSoundBtn(); });
$('#set-unlock').addEventListener('change', (e) => { save.settings.unlock = e.target.checked; persist(); });
for (const [id, key] of [['#set-music', 'musicVol'], ['#set-sfx', 'sfxVol']]) {
  $(id).addEventListener('input', (e) => { save.settings[key] = Number(e.target.value) / 100; e.target.style.setProperty('--v', e.target.value + '%'); setVolumes(); });
  $(id).addEventListener('change', () => { persist(); unlockAudio(); if (key === 'sfxVol') sfx.ding(); });
}
for (const [id, key] of [['#set-ride', 'ride'], ['#set-motion', 'motion'], ['#set-bigtext', 'bigText']]) {
  $(id).addEventListener('change', (e) => { save.settings[key] = e.target.checked; persist(); applySettings(); });
}
$('#set-uilang').addEventListener('change', (e) => { save.settings.uiLang = e.target.value; persist(); applySettings(); renderSettings(); });
// ---- take the save to another device, or keep a copy ----
$('#set-export').addEventListener('click', () => {
  sfx.click();
  const code = exportSave(save);
  showModal(`<h2>${esc(t('📤 Your progress'))}</h2><p>${esc(t('Copy this code, or save it as a file. Load it on another phone or computer to carry on there.'))}</p><textarea id="save-code" readonly rows="4" aria-label="${esc(t('Your progress'))}">${esc(code)}</textarea>`, [
    { label: t('📋 Copy'), onClick: async () => {
      try { await navigator.clipboard.writeText(code); } catch { $('#save-code').select(); if (!document.execCommand?.('copy')) { toast('Copy failed', t('Press and hold the code to copy it'), 'bad'); return; } }
      hideModal();
      toast(t('Copied! 📋'), t('Paste it somewhere safe'), 'good');
    } },
    { label: t('💾 File'), cls: 'c-purple', onClick: () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([code], { type: 'text/plain' }));
      a.download = `rail-quest-${today()}.txt`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    } },
    { label: t('Close'), cls: 'c-blue', resume: true, onClick: () => hideModal() },
  ]);
});
const IMPORT_ERR = { empty: key('Paste a code or pick a file first.'), format: key('That is not a Rail Quest code.'), damaged: key('Part of the code is missing. Copy the whole code and try again.') };
$('#set-import').addEventListener('click', () => {
  sfx.click();
  showModal(`<h2>${esc(t('📥 Load progress'))}</h2><p>${esc(t('Paste the code from your other device, or pick the file.'))}</p><textarea id="load-code" rows="4" autocomplete="off" spellcheck="false" aria-label="${esc(t('Code'))}"></textarea><input type="file" id="load-file" accept=".txt,text/plain" aria-label="${esc(t('Pick the file'))}"><p class="bad" id="load-err" role="alert"></p>`, [
    { label: t('Load'), onClick: () => {
      const r = importSave($('#load-code').value);
      if (r.error) { sfx.error(); $('#load-err').textContent = t(IMPORT_ERR[r.error]); return; }
      const line = (s) => `⭐ ${totalStars(s)} · 🪙 ${s.coins} · 🏅 ${Object.keys(s.stickers).length}`;
      showModal(`<h2>${esc(t('Swap your progress?'))}</h2><p>${esc(t('Now on this device:'))}<br><b>${line(save)}</b></p><p>${esc(t('In the code:'))}<br><b>${line(r.save)}</b></p><p class="muted">${esc(t('The progress on this device is replaced.'))}</p>`, [
        { label: t('Yes, load it'), cls: 'c-orange', onClick: () => { hideModal(); adoptSave(r.save); persist(); quality.set(detectTier(save.settings.gfx)); toast(t('Progress loaded ✅'), save.name ? t('Welcome back, {name}!', { name: save.name }) : '', 'good'); } },
        { label: t('Cancel'), cls: 'c-blue', resume: true, onClick: () => hideModal() },
      ]);
    } },
    { label: t('Cancel'), cls: 'c-blue', resume: true, onClick: () => hideModal() },
  ]);
  $('#load-file').addEventListener('change', async (e) => { const f = e.target.files[0]; if (f && f.size < 3e6) $('#load-code').value = await f.text(); });
});
$('#set-reset').addEventListener('click', () => {
  if (!confirm(t(RESET_STARS_CONFIRM))) return;
  resetAdventureStars(save);
  persist();
  toast(RESET_STARS_DONE, '', '');
});

// ---------------- top bar ----------------
function syncSoundBtn() { const b = $('#btn-sound'); b.textContent = save.settings.sound ? '🔊' : '🔇'; b.setAttribute('aria-pressed', String(save.settings.sound)); }
$('#btn-sound').addEventListener('click', () => { save.settings.sound = !save.settings.sound; setSound(save.settings.sound); persist(); syncSoundBtn(); });
$('#btn-menu').addEventListener('click', () => pauseMenu());
// Photo (📸 or P) of a single-player board: taken by frame() right after drawing, while the canvas still holds the picture.
let photoWanted = false, photoBusy = false;
function askPhoto() {
  if (game?.mode !== 'single' || photoBusy || modalOpen()) return;
  if (game.players[0].dimEl?.classList.contains('on')) { toast('📸 Not now!', 'The track is hidden: remember it!', '', { life: 1.8 }); return; } // Super mode: no peeking
  photoWanted = true;
}
async function takePhoto() {
  photoWanted = false;
  if (game?.mode !== 'single') return;
  const panel = game.players[0].panel, side = !!panel?.classList.contains('side');
  photoBusy = true;
  try {
    const c = snapshot(canvas, { cssWidth: window.innerWidth, crop: photoCrop(window.innerWidth, window.innerHeight, panel?.getBoundingClientRect(), side), title: '🚂 Rail Quest', sub: $('#tb-level').textContent });
    sfx.ding();
    const how = await deliver(c, `rail-quest-${today()}.png`, { share: touchPhone });
    if (how) toast(how === 'saved' ? '📸 Photo saved' : '📸 Photo shared', '', 'good', { life: 1.8 });
  } catch (err) { console.warn('photo', err); toast('The photo did not work', 'Try again', 'bad'); }
  photoBusy = false;
}
$('#btn-photo').addEventListener('click', () => { $('#btn-photo').blur(); askPhoto(); });
bindMicButton($('#btn-mic'));

function pauseMenu() {
  if (arcade) { arcadePause(); return; }
  if (!game) return;
  const g = game;
  const online = g.mode === 'online';
  pauseGame(g);
  const btns = [{ label: online ? t('▶ Back to the race') : t('▶ Resume'), resume: true, onClick: () => { hideModal(); resumeGame(g); } }];
  if (g.rush) btns.push({ label: '↺ Restart', cls: 'c-orange', onClick: startRush });
  else if (g.mode === 'single' && !g.repair) btns.push({ label: '↺ Restart', cls: 'c-orange', onClick: () => startSingle(g.restart) });
  if (online) btns.push({ label: 'Leave room', cls: 'c-red', onClick: leaveOnline });
  else btns.push({ label: '🏠 Menu', cls: 'c-blue', onClick: () => goMenu(g.campaign ? 'levels' : g.rush ? 'quick' : 'title') });
  // an online race runs on the shared server clock: this menu cannot stop it, so it does not say "Paused"
  const head = `<h2>${online ? t('☰ Menu') : t('⏸ Paused')}</h2>`;
  const note = online ? `<p class="muted">${t('Online races can’t be paused: the race keeps going while this is open.')}</p>`
    : g.rush ? `<p class="muted">${t('The Rush clock waits while you are paused.')}</p>` : '';
  showModal(`${head}<p>${esc($('#tb-level').textContent)}</p>${note}`, btns);
}

// Single player (Adventure, Quick Play, Daily, Trip, Rush) and local races run on this device, so the pause
// menu freezes them: the boards stop stepping (frame(): no train finishes or crashes behind the menu), the
// clock stops, and the Auto-Go countdown, the super-mode peek and a time freeze wait with their time left.
// Online races share the server's clock and are never paused.
function pauseGame(g = game, now = performance.now()) {
  if (!g || g.paused || g.mode === 'online') return false;
  g.paused = true;
  g.pausedAt = now;
  for (const p of g.players) {
    if (p.autoTimer) {
      clearTimeout(p.autoTimer);
      p.autoTimer = null;
      p.autoLeft = Math.max(0, (p.autoDue ?? now) - now);
      p.panel?.querySelector('.pbtn.go')?.classList.add('held'); // the GO countdown bar stops too
    }
    if (p.peekLeft > 0) { clearInterval(p.peekTimer); p.peekHeld = p.peekLeft; }
  }
  return true;
}
function resumeGame(g = game, now = performance.now()) {
  if (!g?.paused) return false;
  g.paused = false;
  const away = Math.max(0, now - g.pausedAt);
  // the clock leaves out the pause (a local countdown that ended during it counts from the resume)
  g.startTime += Math.max(0, now - Math.max(g.pausedAt, g.startTime));
  if (g.freezeUntil > g.pausedAt) g.freezeUntil += away;
  for (const p of g.players) {
    if (p.autoLeft != null) {
      const left = p.autoLeft;
      p.autoLeft = null;
      p.panel?.querySelector('.pbtn.go')?.classList.remove('held');
      if (p.state === 'build' && game === g) {
        p.autoDue = now + left;
        p.autoTimer = setTimeout(() => launch(p), left);
      }
    }
    if (p.peekHeld) { const left = p.peekHeld; p.peekHeld = 0; if (game === g && p.state === 'build') peek(p, left); }
  }
  return true;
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
  if (voice.draining) voice.stop(); // a new press supersedes a push-to-talk drain (whichever engine it is on)
  voice = pickEngine();
  if (!voice.supported) { toast('Voice not available', 'Try Chrome, Edge or Safari for voice control', 'bad', { life: 2.6 }); return; }
  voice.start(save.settings.lang);
  save.settings.micOn = true;
  persist();
  syncMic();
}
// drain: push-to-talk release (capture stops now; the last word's final result still lands, see voice.js DRAIN_MS)
function stopMic({ drain = false } = {}) {
  if (drain) voice.drain();
  else voice.stop();
  save.settings.micOn = false;
  persist();
  syncMic();
}
function toggleMic() {
  if (voice.active) stopMic();
  else startMic();
}
// Turn the mic back on for a new game if it was on last time, so players never have to tap 🎤 again.
// If the browser forgets the permission (Safari often does), it simply asks again. Blocked = wait for a tap.
async function resumeMic() {
  if (!save.settings.micOn || voice.active) return;
  let state = 'prompt';
  try { state = (await navigator.permissions?.query({ name: 'microphone' }))?.state || 'prompt'; } catch { /* not supported */ }
  if (state !== 'denied' && !voice.active && (game || arcade?.mod.voice)) startMic();
}
// Tap = mic on/off. Press and hold = talk while held (push-to-talk), mic goes off when released.
// The press ends however the pointer goes: lifted (on or off the button: the button captures the pointer),
// cancelled by the browser, capture lost, or (where capture is not available) dragged off the button.
function bindMicButton(btn) {
  let downAt = 0;
  let pointer = null;
  let pressStarted = false;
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (pointer !== null) return; // a second finger while held
    downAt = performance.now();
    pointer = e.pointerId;
    try { btn.setPointerCapture?.(e.pointerId); } catch { /* the pointer is already gone */ }
    pressStarted = !voice.active;
    if (pressStarted) startMic();
  });
  const release = (e) => {
    if (pointer === null || e.pointerId !== pointer) return;
    const held = performance.now() - downAt;
    pointer = null;
    if (!pressStarted) stopMic();
    // Stop capturing now; the recognizer still hands over the final result of the last word (drain).
    else if (held > 600) { if (voice.active) stopMic({ drain: true }); }
  };
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture', 'pointerleave']) btn.addEventListener(ev, release);
  btn.addEventListener('contextmenu', (e) => e.preventDefault()); // long-press menu on phones
  btn.addEventListener('click', (e) => { e.preventDefault(); if (e.detail === 0) toggleMic(); btn.blur(); }); // keyboard Enter
}
// A page sent to the background drops a push-to-talk drain at once: nothing lands while it is hidden.
function dropHiddenDrain() {
  if (document.hidden && voice.draining) voice.stop();
}
document.addEventListener('visibilitychange', dropHiddenDrain);
// Switching to another app or tab pauses the game (its star clock used to run on). Online races share the server's clock.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if ((game && game.mode !== 'online' && !game.paused || arcade?.started) && !modalOpen()) pauseMenu(); } else dayWatch();
});
/** The title left open past midnight (an installed app stays open for days): fresh missions, and the check-in. */
function dayWatch() {
  if (document.hidden || game || arcade || $('#scr-title').hidden || modalOpen()) return;
  if (titleDay !== today()) renderScreen('title');
  if (checkInDue(save)) checkInModal();
}
setInterval(dayWatch, 20000);
function syncMic() {
  $('#btn-mic').classList.toggle('on', voice.active);
  $('#voice-bubble').hidden = !voice.active || !(game || arcade);
  game?.players.forEach(renderPanel);
}
let bubbleTimer = null;
function bubble(html) {
  $('#vb-text').innerHTML = html;
  clearTimeout(bubbleTimer);
  bubbleTimer = setTimeout(() => { $('#vb-text').innerHTML = hintText(); }, 3500);
}
function hintText() {
  return save.settings.lang.startsWith('zh') ? t('Say: “直行… 左轉… 右轉… 開車”') : t('Say: “straight… left… right… start”');
}
let voiceWaiting = false;
onModelProgress((p) => {
  if (!$('#scr-settings').hidden) renderEngineNote();
  if (!voiceWaiting) return;
  $('#vb-text').textContent = p.done ? t('Preparing offline voice…') : t('Downloading voice… {n}%', { n: Math.min(99, Math.round(100 * p.loaded / (p.total || 1))) });
});
function onVoiceState(s, detail) {
  voiceWaiting = s === 'loading';
  if (s === 'loading') {
    const p = getModelProgress();
    $('#vb-text').textContent = !p.done && p.total ? t('Downloading voice… {n}%', { n: Math.min(99, Math.round(100 * p.loaded / p.total)) }) : t('Preparing offline voice…');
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
  if (arcade) { if (!modalOpen()) arcade.action(c); return; } // (steering places no pieces: not for the voice mission)
  const p = voicePlayer();
  if (!p || p.state !== 'build' || modalOpen()) return;
  const had = p.choices.length;
  action(p, c);
  if (p.choices.length === had) return; // every piece is in place already: nothing was laid
  noteEvent('voice');
  navigator.vibrate?.(30);
  const span = `<span class="cmd">${CHOICE_ICONS[c]} ${t(CHOICE_NAMES[c])}</span>`;
  $('#vb-text').insertAdjacentHTML('beforeend', span);
}
function onVoiceControl(c) {
  navigator.vibrate?.([20, 40, 20]);
  if (modalOpen()) {
    if (c === 'G_rewind') modalButtons.find((b) => b.gadget === 'rewind')?.onClick();
    else if (['NEXT', 'GO', 'RETRY'].includes(c) && modalButtons[0]) modalButtons[0].onClick();
    return;
  }
  if (arcade) { if (['GO', 'UNDO', 'CLEAR', 'HINT'].includes(c)) arcade.action(c); return; } // the words the contract knows
  const p = voicePlayer();
  if (!p) return;
  if (c.startsWith('G_')) { useGadget(p, c.slice(2)); return; }
  if (c === 'NEXT' || c === 'RETRY') return;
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
// Enter / Space belong to the button that has the focus when the player got there by keyboard; in a game reached
// by mouse or touch they mean GO (a click on 🔊 leaves the focus there, and Space must not press it again).
let tabbed = false;
window.addEventListener('pointerdown', () => { tabbed = false; document.body.classList.remove('nav-keys'); }, true);
const PRESS = ['Enter', 'Space', 'NumpadEnter'];
const ARROWS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
/** What arrows, Tab and a gamepad move through: the open window, else the open screen (null during a game). */
function navRoot() {
  if (modalOpen()) return $('#modal');
  const s = SCREENS.find((n) => !$('#scr-' + n).hidden);
  return s ? $('#scr-' + s) : null;
}
function navTo(dir) {
  const root = navRoot();
  if (!root) return;
  tabbed = true;
  document.body.classList.add('nav-keys');
  moveFocus(root, dir);
}
/** Escape or a gamepad's B: close the window, or go back one screen. */
function goBack() {
  if (modalOpen()) { modalBack(); return; }
  if (game || arcade) return;
  const back = navRoot()?.querySelector('.back');
  if (back) back.click();
}
window.addEventListener('keydown', (e) => {
  const at = document.activeElement, tag = at?.tagName;
  if (contextLost) { if (PRESS.includes(e.code) && at?.id !== 'gfx-reload') e.preventDefault(); return; } // nothing behind the "One moment…" card is pressed
  if (e.code === 'Tab') { tabbed = true; document.body.classList.add('nav-keys'); if (modalOpen()) trapTab(e, $('#modal')); return; }
  if ((tag === 'INPUT' && at.type !== 'checkbox') || tag === 'SELECT' || tag === 'TEXTAREA') return;
  unlockAudio();
  const press = PRESS.includes(e.code);
  if (modalOpen()) {
    const dir = ARROWS[e.code];
    if (dir) { e.preventDefault(); navTo(dir); }
    else if (e.code === 'Escape') { if (!e.repeat) modalBack(); }
    else if (press) {
      // a key held down, or pressed for the game just as the window came up, must not answer it
      if (e.repeat || performance.now() - modalAt < 350) e.preventDefault();
      else if (!$('#modal').contains(at) || tag !== 'BUTTON' && tag !== 'INPUT') { e.preventDefault(); modalButtons[0]?.onClick(); }
      else if (e.code === 'NumpadEnter') { e.preventDefault(); at.click(); }
    }
    return;
  }
  if (!game && !arcade) {
    const dir = ARROWS[e.code];
    if (dir) { e.preventDefault(); navTo(dir); }
    else if (e.code === 'Escape' && !e.repeat) goBack();
    else if (e.code === 'Enter' && at?.type === 'checkbox') at.click();
    return;
  }
  if (press && tabbed && tag === 'BUTTON' && at.isConnected) return; // the browser presses it
  if (arcade) {
    if (e.code === 'Escape') { pauseMenu(); return; }
    if (arcade.key(e)) { e.preventDefault(); return; }
    if (e.code === 'KeyM' && arcade.mod.voice) { toggleMic(); return; }
    const a = keyAction(e.code, 'solo');
    if (a) { e.preventDefault(); if (!e.repeat) arcade.action(a); }
    return;
  }
  if (!game) return;
  if (e.code === 'Escape') { pauseMenu(); return; }
  if (e.code === 'KeyM') { toggleMic(); return; }
  if (e.code === 'KeyP' && game.mode === 'single') { if (!e.repeat) askPhoto(); return; }
  const slot = /^Digit([1-4])$/.exec(e.code);
  if (slot && game.mode === 'single') { const g = beltGadgets()[slot[1] - 1]; if (g) useGadget(game.players[0], g.id); return; }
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
// In a game: D-pad or stick to build, A / Start = GO, B = undo, Select (Back) = pause menu. A mini-game that says
// padB (arcade.js) gets B as an action of its own, so its stick can mean "down".
// In menus and windows: D-pad or stick moves the focus, A presses, B goes back.
const padPrev = {};
function pollGamepads() {
  if (!navigator.getGamepads) return;
  let seat = 0; // players sit in the order of the connected pads (a pad's own index can start at 1, or have holes)
  for (const pad of navigator.getGamepads()) {
    if (!pad || pad.connected === false) continue;
    const prev = padPrev[pad.index] || {};
    const b = (i) => !!pad.buttons[i]?.pressed;
    const down = b(13) || pad.axes[1] > 0.6;
    const now = {
      S: b(12) || pad.axes[1] < -0.6,
      UNDO: down || (b(1) && !arcade?.mod.padB),
      L: b(14) || pad.axes[0] < -0.6,
      R: b(15) || pad.axes[0] > 0.6,
      GO: b(0) || b(9),
      DOWN: down, B: b(1), MENU: b(8),
    };
    padPrev[pad.index] = now;
    const p = !game ? null : game.mode === 'local' ? game.players[seat] : game.players[0];
    seat++;
    for (const a of Object.keys(now)) if (now[a] && !prev[a]) padPress(a, p);
  }
}
function padPress(a, p) {
  const nav = { S: 'up', DOWN: 'down', L: 'left', R: 'right' }[a];
  if (modalOpen() || (!game && !arcade)) {
    if (nav) { if (!nudge(document.activeElement, nav)) navTo(nav); } // a slider or a list changes with left / right
    else if (a === 'B') goBack();
    else if (a === 'GO') {
      const el = document.activeElement;
      if (modalOpen() && performance.now() - modalAt < 350) return;
      if (navRoot()?.contains(el) && el.matches('button, input')) el.click(); else if (modalOpen()) modalButtons[0]?.onClick(); else navTo('down');
    }
    return;
  }
  if (a === 'MENU') pauseMenu();
  else if (a === 'DOWN' || (a === 'B' && !arcade?.mod.padB)) return; // UNDO above
  else if (arcade) arcade.action(a);
  else if (p) action(p, a);
}

// ---------------- pointer: tap and swipe-to-draw ----------------
// Tap the glowing gap to put a straight piece there (tap a placed piece to turn it).
// Or draw: press on a gap and drag towards the tile the track should go to. The piece is laid as
// soon as the finger leaves the tile, so one long swipe along the route can fill several gaps.
// Each finger is tracked on its own, so two players can draw at once on a shared tablet.
const drags = new Map(); // pointerId -> { v, x, y, gi, placed, moved }
function viewAt(x, y) { return views.find((v) => v.player && x >= v.rect.x && x < v.rect.x + v.rect.w && y >= v.rect.y && y < v.rect.y + v.rect.h); }
function ndcIn(v, x, y) { return [((x - v.rect.x) / v.rect.w) * 2 - 1, -((y - v.rect.y) / v.rect.h) * 2 + 1]; }
function cellAt(v, x, y) { return v.board.pick(...ndcIn(v, x, y)); }
const gapAt = (c) => (c ? game.level.gaps.findIndex((g) => g.x === c.x && g.y === c.y) : -1);
// not while paused: a drag the canvas captured before the pause still sends its moves and lift behind the menu
const canBuild = (p) => p && p.state === 'build' && !game.locked && !game.roundOver && !game.paused;

/** Lay a piece on gap gi so the track leaves through side d. Returns true if something was placed. */
function drawPiece(p, gi, d) {
  const gap = game.level.gaps[gi];
  if (d === opp(gap.heading)) return false; // that is where the train comes from
  const c = relTurn(gap.heading, d);
  if (gi === p.choices.length) { action(p, c); return true; }
  if (gi < p.choices.length) {
    if (p.choices[gi] === c) return true;
    p.choices[gi] = c;
    sfx.place();
    buzz(12);
    flashButton(p, c);
    applyChoices(p);
    return true;
  }
  toastFor(p, 'Not yet!', 'Fill the glowing piece first', '', 1.2);
  return false;
}

canvas.addEventListener('pointerdown', (e) => {
  unlockAudio();
  if (arcade) { arcadePointer('down', e); return; }
  const drag = { x: e.clientX, y: e.clientY, gi: -1, placed: false, moved: 0, v: null };
  drags.set(e.pointerId, drag);
  if (!game) return;
  const v = viewAt(e.clientX, e.clientY);
  if (!v || !canBuild(v.player)) return;
  drag.v = v;
  const gi = gapAt(cellAt(v, e.clientX, e.clientY));
  if (gi >= 0 && gi <= v.player.choices.length) {
    // pressing on a gap draws track instead of turning the camera
    drag.gi = gi;
    if (v.controls) v.controls.enabled = false;
    canvas.setPointerCapture?.(e.pointerId);
    v.board.dragHint?.(gi);
  }
});
canvas.addEventListener('pointermove', (e) => {
  if (arcade) { arcadePointer('move', e); return; }
  const drag = drags.get(e.pointerId);
  if (drag && game && drag.v) {
    drag.moved = Math.max(drag.moved, Math.hypot(e.clientX - drag.x, e.clientY - drag.y));
    const v = drag.v, p = v.player;
    const f = v.board.pickPoint(...ndcIn(v, e.clientX, e.clientY));
    if (!f || !canBuild(p)) return;
    if (drag.gi < 0) {
      // sliding onto the next gap (or a placed one) picks it up
      const gi = gapAt({ x: Math.round(f.x), y: Math.round(f.y) });
      if (gi >= 0 && gi <= p.choices.length) { drag.gi = gi; v.board.dragHint(gi); }
      return;
    }
    const g = game.level.gaps[drag.gi];
    const dx = f.x - g.x, dy = f.y - g.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 0.62) return;
    const d = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0);
    if (drawPiece(p, drag.gi, d)) drag.placed = true;
    drag.gi = -1;
    v.board.dragHint(-1);
    return;
  }
  if (!game || e.buttons) return;
  const v = viewAt(e.clientX, e.clientY);
  canvas.style.cursor = v && gapAt(cellAt(v, e.clientX, e.clientY)) >= 0 ? 'pointer' : '';
});
function endDrag(e) {
  const drag = drags.get(e.pointerId);
  drags.delete(e.pointerId);
  if (drag?.v?.controls) drag.v.controls.enabled = true;
  drag?.v?.board.dragHint?.(-1);
  return drag;
}
canvas.addEventListener('pointercancel', (e) => { if (arcade) arcadePointer('cancel', e); else endDrag(e); });
const POKE_WAIT = { moon: 2400, plane: 1600, heli: 1400, volcano: 2200, ufo: 3300, turtle: 1500, lantern: 1800, wheel: 2400, carousel: 1800, popcorn: 1500 };
const POKE_SFX = { duck: sfx.quack, toyBlocks: sfx.clatter, moon: sfx.twinkle, plane: sfx.zoom, heli: sfx.wokka, volcano: sfx.rumble, truck: sfx.dump, jack: sfx.jack, gingerbread: sfx.giggle, ufo: sfx.beam, goat: sfx.bleat, turtle: sfx.blub, lantern: sfx.float, dino: sfx.roar, hatch: sfx.hatch, sleeper: sfx.yawn, ferry: sfx.foghorn, dingding: sfx.bell, ghost: sfx.boo, wheel: sfx.bigWheel, carousel: sfx.fairground, popcorn: sfx.popcorn };
// the Toy Town xylophone: each tap plays the next note of a tune ("xylo4", "xylo0!" after its last note)
function xylophone(hit) {
  sfx.note(parseInt(hit.slice(4), 10));
  noteEvent('poke', { kind: 'xylo' });
  if (hit.endsWith('!')) noteEvent('poke', { kind: 'twinkle' });
}
canvas.addEventListener('pointerup', (e) => {
  if (arcade) { arcadePointer('up', e); return; }
  const drag = endDrag(e);
  if (!drag || !game || drag.placed) return;
  if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 10 || drag.moved > 14) return;
  const v = viewAt(e.clientX, e.clientY);
  if (!v) return;
  // tap a toy in Toy Town (it hops and squeaks), a butterfly, a duck or a penguin
  if (gapAt(cellAt(v, e.clientX, e.clientY)) < 0) {
    const toy = v.board.poke(...ndcIn(v, e.clientX, e.clientY));
    if (toy?.startsWith('xylo')) { xylophone(toy); return; }
    if (toy) {
      (POKE_SFX[toy] || sfx.boing)();
      // the moon and the toy planes are up where pop-ups go: let them finish before a sticker pop-up covers them
      if (POKE_WAIT[toy]) setTimeout(() => noteEvent('poke', { kind: toy }), POKE_WAIT[toy]); else noteEvent('poke', { kind: toy });
      return;
    }
  }
  // tap your train (not a gap) to toot its horn
  if (gapAt(cellAt(v, e.clientX, e.clientY)) < 0 && v.board.hitTrain(...ndcIn(v, e.clientX, e.clientY))) {
    if (v.board.toot()) { const engine = v.player?.skin?.engine || 'steam'; horn(engine); noteEvent('toot', { engine }); }
    return;
  }
  const p = v.player;
  if (!canBuild(p)) return;
  const gi = gapAt(cellAt(v, e.clientX, e.clientY));
  if (gi < 0) return;
  if (gi < p.choices.length) {
    const order = ['S', 'L', 'R'];
    p.choices[gi] = order[(order.indexOf(p.choices[gi]) + 1) % 3];
    sfx.place();
    buzz(12);
    applyChoices(p);
  } else if (gi === p.choices.length) {
    action(p, 'S');
  } else {
    toastFor(p, 'Not yet!', 'Fill the glowing piece first', '', 1.2);
  }
});

// ---------------- picture coach ----------------
// For children who can't read yet: on the first Adventure levels (until each is won) a cartoon hand
// shows the swipe on the glowing gap, then taps GO. It follows the board if it is turned.
let coachNext = 0;
function coachTick(now) {
  if (now < coachNext) return;
  coachNext = now + 200;
  const el = $('#coach');
  const p = game?.players?.[0];
  const on = game && game.mode === 'single' && game.campaign && game.campaign <= 3 && !save.stars[game.campaign]
    && p.state === 'build' && !game.locked && !modalOpen() && p.board.time > 1.6 && !drags.size;
  if (!on) { if (!el.hidden) { el.hidden = true; el.className = ''; } return; }
  const L = game.level, i = p.choices.length;
  if (i < L.gapCount) {
    const g = L.gaps[i], d = turn(g.heading, L.solution[i]);
    const [x, y] = window.__rq.cellScreen(g.x, g.y);
    const [x1, y1] = window.__rq.cellScreen(g.x + DX[d], g.y + DY[d]);
    el.style.cssText = `--x:${x}px;--y:${y}px;--x1:${x1}px;--y1:${y1}px`;
    if (el.className !== 'swipe') el.className = 'swipe';
  } else {
    const r = p.panel.querySelector('.pbtn.go').getBoundingClientRect();
    el.style.cssText = `--x:${r.left + r.width / 2}px;--y:${r.top + r.height / 2}px`;
    if (el.className !== 'tap') el.className = 'tap';
  }
  el.hidden = false;
}

// ---------------- render loop ----------------
let last = performance.now();
const camSaved = { p: new THREE.Vector3(), q: new THREE.Quaternion() }, camSph = new THREE.Spherical(), tmpCam = new THREE.Vector3();
// The music follows whatever is on screen (a few looks a second): the world and time of day of the board being
// played, one tune for a whole Rush, the title tune behind the menus.
let musicLook = 0;
function syncMusic(now, paused) {
  if (now - musicLook < 200) return;
  musicLook = now;
  const s = save.settings;
  music.setVolume(s.musicVol ?? 0.35); // settings sliders, 0..1
  setSfxVolume(s.sfxVol ?? 0.8);
  const level = game?.level || arcade?.view.board?.level;
  music.play(game?.rush ? 'rush' : level ? { theme: level.theme, tod: level.params?.tod } : 'title');
  music.pause(paused);
  rainSound(!!level && !paused && !voice.active && views[0]?.board?.weatherMesh?.visible && views[0].board.weather === 'rain'); // (the microphone should not hear it either)
  music.hush(voice.active); // the microphone should hear the player, not the band
  music.lift(game?.rush && !game.locked && game.rush.left <= 10 ? 2 : game?.players.some((p) => p.state === 'running') ? 1 : 0);
}

let timeScale = 1; // tests run the world faster (software rendering is slow)
let frameNo = 0, prevFrozen = null;
function frame(now) {
  requestAnimationFrame(frame);
  const raw = now - last;
  const dt = Math.min(0.05, raw / 1000);
  last = now;
  watchFps(raw);
  frameNo++;
  // Behind the menus the background diorama runs at 30 fps: it is mostly covered, and phones
  // stay cooler. Skipping every GL call keeps the last picture on the canvas.
  const menuSkip = contextLost || !game && !arcade && frameNo % 2 === 1 && quality.tier !== 'high';
  const shadowNow = quality.tier === 'high' || frameNo % 2 === 0;
  // Paused (pauseGame): the boards do not step and the clock reads the moment of the pause. A pause lasts
  // only while its window is open: closed any other way, the game carries on.
  if (game?.paused && !modalOpen()) resumeGame(game, now);
  // a mini-game waits behind any window (the first how-to window lets the board come alive, the result window lets the confetti fall)
  const paused = !!game?.paused || (!!arcade?.started && !arcade.finished && modalOpen());
  // Time freeze gadget: the clock stands still (a pause is taken out on resume instead)
  const frozen = game?.freezeUntil > now;
  if (!paused && game?.freezeUntil > now - raw) {
    // only the part of this frame inside the freeze (a hidden tab makes one very long frame)
    const cold = Math.max(0, Math.min(now, game.freezeUntil) - Math.max(now - raw, game.freezeFrom || 0));
    game.startTime += cold;
    game.frozenMs = (game.frozenMs || 0) + cold; // the shared rankings count it (rankedTime)
  }
  if (frozen !== prevFrozen) { prevFrozen = frozen; $('#tb-timer').classList.toggle('frozen', !!frozen); }
  syncMusic(now, paused);
  if (!contextLost) pollGamepads();
  coachTick(now);
  const H = window.innerHeight;
  if (!menuSkip) {
    renderer.setScissorTest(false);
    renderer.setClearColor('#ffffff', 1);
    renderer.clear();
    renderer.setScissorTest(true);
  }
  if (arcade && !paused) for (let k = 0; k < timeScale; k++) arcade.tick(dt);
  for (const v of views) {
    if (!v.rect) continue;
    if (!paused) for (let k = 0; k < timeScale; k++) v.board.update(dt);
    v.onFrame?.(dt);
    v.controls?.update();
    if (menuSkip) continue;
    const { x, y, w, h } = v.rect;
    renderer.setViewport(x, H - y - h, w, h);
    renderer.setScissor(x, H - y - h, w, h);
    const cam = v.board.viewCamera?.(paused ? 0 : dt * timeScale) || v.board.camera; // the ride-along camera, while it is out
    const sh = quality.calm ? 0 : v.board.shake;
    // fly-in when a level starts: swoop down from high up and round to the side
    const intro = v.player && v.board.camTarget && !quality.calm ? Math.min(1, v.board.time / 1.5) : 1;
    const moved = sh > 0 || intro < 1;
    if (moved) { camSaved.p.copy(cam.position); camSaved.q.copy(cam.quaternion); }
    if (intro < 1) {
      const k = 1 - (1 - intro) ** 3, u = 1 - k;
      const tgt = v.board.camTarget;
      camSph.setFromVector3(tmpCam.copy(cam.position).sub(tgt));
      camSph.theta += u * 1.2;
      camSph.phi *= 1 - u * 0.6;
      camSph.radius *= 1 + u * 1.1;
      cam.position.setFromSpherical(camSph).add(tgt);
      cam.lookAt(tgt);
    }
    if (sh > 0) cam.position.add(tmpCam.set((Math.random() - 0.5) * sh, (Math.random() - 0.5) * sh, 0));
    renderer.shadowMap.needsUpdate = shadowNow || v.board.time < 0.1; // each board has its own sun
    const glow = glowFor(v);
    if (glow) glow.render(v.board.scene, cam, w, h);
    else renderer.render(v.board.scene, cam);
    if (moved) { cam.position.copy(camSaved.p); cam.quaternion.copy(camSaved.q); }
  }
  if (photoWanted && !contextLost) takePhoto();
  if (game?.rush && !game.locked) rushTick(game, game.players[0], frozen || paused ? 0 : Math.min(raw, 250) / 1000);
  else if (game && !game.locked && !game.roundOver && game.mode !== 'menu') {
    const p = game.players[0];
    if (p.state !== 'won' && p.state !== 'arriving') {
      const t = ((paused ? game.pausedAt : now) - game.startTime) / 1000;
      const el = $('#tb-timer');
      const txt = (frozen ? '🧊 ' : '⏱ ') + t.toFixed(1);
      if (el.textContent !== txt) el.textContent = txt; // a DOM write only when the tenth changes
      if (game.par) {
        const { par3, par2 } = game.par;
        el.classList.toggle('late', t > par3 && t <= par2);
        el.classList.toggle('later', t > par2);
        const par = t <= par3 ? `★★★ ≤ ${sec(par3)}` : t <= par2 ? `★★ ≤ ${sec(par2)}` : '★';
        if ($('#tb-par').textContent !== par) $('#tb-par').textContent = par;
      }
    }
  }
}

// ---------------- wallet, super mode, daily ----------------
function renderWallet() {
  const max = maxCondition(save);
  $('#wallet').innerHTML = `<span>🪙 ${save.coins}</span><span>⭐ ${totalStars(save)}</span>`
    + (save.daily.streak ? `<span>🔥 ${save.daily.streak}<em>${t('-day streak')}</em></span>` : '')
    + `<span class="${save.condition <= 0 ? 'broken' : ''}">🔧 ${save.condition <= 0 ? t('Needs repair') : `${save.condition}/${max}`}</span>`;
  renderMissions();
  $('#sticker-count').textContent = `${Object.keys(save.stickers).length}/${STICKERS.length}`;
  const helpN = $('#help-sticker-n'); if (helpN) helpN.textContent = String(STICKERS.length);
  const dc = dailyChallenge();
  const done = save.daily.done[dc.date];
  $('#daily-sub').textContent = done ? t('✅ Done · best {n}', { n: sec(done) }) : t('Today: {kind}', { kind: diffName(dc.difficulty) });
}
// ---------------- daily missions ----------------
// Count an event for missions and stickers, and pop up anything it finished.
function noteEvent(ev, data) {
  const done = missionEvent(save, ev, data);
  const got = stickerEvent(save, ev, data);
  persist();
  const pops = done.map((m) => [key('🎯 Mission done!'), `${t(m.text)} · +🪙${m.coins} +1 ${m.gadget.icon}`]);
  if (done.bonus) pops.push([key('🏆 All missions done!'), `+🪙 ${done.bonus}`]);
  if (got.length > 2) pops.push([`${t('🏅 {n} new stickers!', { n: got.length })} ${got.map((k) => k.icon).join('')}`, `+🪙${got.length * STICKER_COINS} · ${t('see them in the Sticker book')}`]);
  else for (const k of got) pops.push([`🏅 ${t('New sticker: {name}', { name: `${k.icon} ${t(k.name)}` })}`, `${howTo(k)} · +🪙${STICKER_COINS}`]);
  pops.forEach(([title, sub], i) => setTimeout(() => toast(title, sub, 'good', { life: 3, hold: true }), i * 900));
}
const missionLines = (done) => done.map((m) => `<p class="mission-done">🎯 ${esc(t('Mission done: {what}', { what: t(m.text) }))} <b>+🪙${m.coins} +1 ${m.gadget.icon}</b></p>`).join('')
  + (done.bonus ? `<p class="mission-done">${t('🏆 All 3 missions done!')} <b>+🪙${done.bonus}</b></p>` : '');
const stickerLines = (got) => got.map((k) => `<p class="mission-done sticker-got"><span class="stk mini">${k.icon}</span> ${esc(t('New sticker: {name}', { name: t(k.name) }))} <b>+🪙${STICKER_COINS}</b></p>`).join('');
function renderMissions() {
  const list = todaysMissions(save);
  persist();
  const all = list.every((m) => m.done);
  $('#missions').innerHTML = `<div class="mh"><b>${t("🎯 Today's missions")}</b><small>${all ? t('✅ All done! Back tomorrow for new ones') : t('each +🪙{n} and a gadget · all 3: +🪙{all}', { n: MISSION_COINS, all: MISSION_BONUS })}</small></div>`
    + list.map((m, i) => `<div class="mission ${m.done ? 'done' : ''}"><span class="mt">${m.done ? '✅' : '⬜'} ${esc(t(m.text))}</span>`
      + `<span class="mbar"><i style="width:${Math.round((100 * m.n) / m.goal)}%"></i></span><span class="mn">${m.n}/${m.goal}</span>`
      + (!m.done && !save.missions.swapped ? `<button class="mswap" data-i="${i}" title="${esc(t('Swap this mission (once a day)'))}" aria-label="${esc(t('Swap this mission'))}: ${esc(t(m.text))}">↻</button>` : '') + '</div>').join('');
}
$('#missions').addEventListener('click', (e) => {
  const b = e.target.closest('.mswap');
  if (!b) return;
  if (save.missions.date !== today()) { renderMissions(); return; } // midnight has passed: these are not today's any more
  if (swapMission(save, Number(b.dataset.i))) { persist(); sfx.click(); renderMissions(); toast('↻ New mission', 'You can swap one mission a day', '', { life: 1.8 }); }
});

function renderSuper() {
  $$('.super-seg button').forEach((b) => b.classList.toggle('on', Number(b.dataset.sec) === save.settings.superSec));
}
$$('.super-seg button').forEach((b) => b.addEventListener('click', () => { sfx.click(); save.settings.superSec = Number(b.dataset.sec); persist(); renderSuper(); }));
// The big Play button: carry on with the first Adventure level that has no stars yet.
function nextLevel() {
  for (let n = 1; n <= TOTAL_LEVELS; n++) if (!save.stars[n] && unlocked(n)) return n;
  return TOTAL_LEVELS;
}
function renderPlay() {
  const n = nextLevel();
  const w = WORLDS[Math.floor((n - 1) / LEVELS_PER_WORLD)];
  $('#play-sub').textContent = `${w.icon} ${t('Level {n}', { n })} · ${t(w.name)}`;
  $('#adv-sub').textContent = `★ ${totalStars(save)} / ${TOTAL_LEVELS * 3}`;
  const trip = todaysTrip(save);
  persist();
  const next = trip.done.findIndex((d) => !d);
  $('#trip-dots').innerHTML = trip.done.map((d, i) => `<i class="${d ? 'on' : i === next ? 'next' : ''}"></i>`).join('');
  $('#trip-sub').textContent = next < 0 ? t('All done! New trip tomorrow') : next === 0 ? t('3 new puzzles') : t('Stop {n} of {of}', { n: next + 1, of: 3 });
  $('#btn-trip').classList.toggle('done', next < 0);
}
$('#btn-trip').addEventListener('click', () => {
  sfx.click(); unlockAudio();
  const trip = todaysTrip(save);
  const next = trip.done.findIndex((d) => !d);
  startSingle({ trip: next < 0 ? 2 : next });
});
$('#btn-play').addEventListener('click', () => { sfx.click(); unlockAudio(); startSingle({ campaign: nextLevel() }); });
$('#btn-daily').addEventListener('click', () => { sfx.click(); unlockAudio(); startSingle({ daily: dailyChallenge() }); });

function checkInModal() {
  // Never over a level or another pop-up (a quick tap on Play beat the timer): it waits for the title.
  if (game || modalOpen() || $('#scr-title').hidden) return;
  const r = checkIn(save);
  if (!r) return;
  persist();
  const day = Math.min(r.day, 7);
  const boxes = CHECKIN_REWARDS.map((c, i) => `<div class="${i + 1 < day ? 'got' : i + 1 === day ? 'today' : ''}">${t('Day {n}', { n: i + 1 })}<b>🪙${c}</b></div>`).join('');
  const extra = r.day === 7 ? `<p><b>${t('🌈 Rainbow pattern unlocked in the Garage!')}</b></p>` : `<p class="muted">${t('Come back tomorrow for more. 7 days in a row unlocks the 🌈 Rainbow pattern.')}</p>`;
  showModal(`<h2>${t('📅 Daily check-in')}</h2><p>${t('Day {n} in a row!', { n: r.day })} <span class="coins-won">+🪙 ${r.reward}</span></p><div class="checkin">${boxes}</div>${extra}`,
    [{ label: 'Collect ▶', onClick: () => { hideModal(); noteEvent('check'); renderWallet(); } }]);
  sfx.ding();
}

// ---------------- garage ----------------
let garage = null;
let garagePreview = null; // an item being tried on before buying: { kind, id }
function garageScene() {
  if (garage) return garage;
  const cv = $('#garage-canvas');
  const r = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true });
  r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  r.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight('#ffffff', '#7a9a6a', 1.5));
  const sun = new THREE.DirectionalLight('#fff4e0', 2.4);
  sun.position.set(3, 6, 4);
  scene.add(sun);
  const turntable = new THREE.Group();
  scene.add(turntable);
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(3.3, 3.5, 0.3, 40), new THREE.MeshStandardMaterial({ color: '#86d462', flatShading: true }));
  disc.position.y = -0.15;
  turntable.add(disc);
  for (const x of [-2, 0, 2]) {
    const g = trackGeoms(1, 3);
    for (const [geo, m] of [[g.ballast, M.ballast()], [g.sleepers, M.sleeper()], [g.rails, M.rail()]]) {
      const mesh = new THREE.Mesh(geo, m);
      mesh.position.x = x;
      turntable.add(mesh);
    }
  }
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
  camera.position.set(5.5, 4.2, 6.5);
  camera.lookAt(0, 0.3, 0);
  garage = { r, scene, camera, turntable, train: null, raf: 0 };
  const loop = () => {
    if ($('#scr-garage').hidden) { garage.raf = 0; return; }
    garage.raf = requestAnimationFrame(loop);
    const w = cv.clientWidth, h = cv.clientHeight;
    if (w && cv.width !== Math.floor(w * r.getPixelRatio())) { r.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
    turntable.rotation.y += 0.008;
    r.render(scene, camera);
  };
  garage.start = () => { if (!garage.raf) loop(); };
  return garage;
}
function garageTrain(skin) {
  const g = garageScene();
  if (g.train) { g.turntable.remove(g.train.group); g.train.dispose(); } // each tap in the shop makes a new train
  g.train = makeTrain(skin.color, { skin });
  g.train.parts.forEach((part, i) => part.position.set(1.3 - g.train.offsets[i], 0.12, 0));
  g.turntable.add(g.train.group);
}
function previewSkin() {
  const skin = skinOf(save);
  if (garagePreview?.kind === 'paint') skin.color = PAINTS.find((p) => p.id === garagePreview.id).color;
  if (garagePreview?.kind === 'pattern') skin.pattern = garagePreview.id;
  if (garagePreview?.kind === 'engine') skin.engine = garagePreview.id;
  return skin;
}
function renderGarage() {
  const coins = save.coins;
  $('#garage-coins').textContent = `🪙 ${coins}`;
  const skin = previewSkin();
  $('#g-paints').innerHTML = PAINTS.map((p) => {
    const owned = save.owned.paints.includes(p.id);
    const on = skin.color === p.color && (garagePreview?.kind === 'paint' ? garagePreview.id === p.id : save.skin.paint === p.id);
    return `<button class="swatch ${on ? 'on' : ''} ${owned ? '' : 'locked'}" style="--sw:${p.color}" data-paint="${p.id}" title="${owned ? t('Use') : '🪙 ' + p.price}">${owned ? '' : p.price}</button>`;
  }).join('');
  $('#g-engines').innerHTML = ENGINES.map((e) => {
    const owned = hasEngine(save, e.id);
    const sub = owned ? (skinOf(save).engine === e.id ? t('In use') : t('Owned')) : e.earn ? `🏅 ${t(e.earn)}` : `🪙 ${e.price}`;
    return `<button class="pat eng ${skin.engine === e.id ? 'on' : ''} ${owned ? '' : 'locked'}" data-engine="${e.id}"><i>${e.icon}</i>${t(e.name)}<small>${sub}</small></button>`;
  }).join('');
  const base = skinOf(save).color;
  $('#g-patterns').innerHTML = PATTERN_SHOP.map((p) => {
    const owned = hasPattern(save, p.id);
    const on = skin.pattern === p.id;
    const img = p.id === 'plain' ? '' : p.id === 'gold' ? 'background:linear-gradient(135deg,#f7d774,#c9962c)' : `background-image:url(${patternTexture(p.id, base).image.toDataURL()})`;
    const sub = owned ? (save.skin.pattern === p.id ? t('In use') : t('Owned')) : p.earn ? `🏅 ${t(p.earn)}` : `🪙 ${p.price}`;
    return `<button class="pat ${on ? 'on' : ''} ${owned ? '' : 'locked'}" data-pattern="${p.id}"><i style="${img || 'background:' + base}"></i>${t(p.name)}<small>${sub}</small></button>`;
  }).join('');
  $('#g-addons').innerHTML = ADDONS.map((a) => {
    const have = save.addons[a.id] || 0;
    const step = () => t('Level {n}/{of}', { n: have, of: a.levels.length });
    let price, label, status;
    if (a.consumable) { price = a.price; label = `${t('Buy')} 🪙${price}`; status = t('You have {n}', { n: have }); }
    else if (have >= a.levels.length) { price = null; label = t('Max'); status = a.levels.length > 1 ? step() : t('Owned'); }
    else { price = a.levels[have]; label = `${have ? t('Upgrade') : t('Buy')} 🪙${price}`; status = a.levels.length > 1 ? step() : ''; }
    return `<div class="addon"><i>${a.icon}</i><div><b>${t(a.name)}</b><small>${t(a.desc)}${status ? ` · <b>${status}</b>` : ''}</small></div><button data-addon="${a.id}" ${price === null || coins < price ? 'disabled' : ''}>${label}</button></div>`;
  }).join('');
  $('#g-gadgets').innerHTML = GADGETS.map((g) => `<div class="addon"><i>${g.icon}</i><div><b>${t(g.name)}</b><small>${t(g.desc)} · <b>${t('You have {n}', { n: save.gadgets[g.id] || 0 })}</b></small></div>`
    + `<button data-gadget="${g.id}" ${coins < g.price ? 'disabled' : ''}>${t('Buy {n}', { n: GADGET_PACK })} 🪙${g.price}</button></div>`).join('');
  const max = maxCondition(save);
  $('#garage-cond').innerHTML = `<span>${t('🔧 Condition')} ${'■'.repeat(save.condition)}${'□'.repeat(max - save.condition)} ${save.condition}/${max}</span><button id="g-repair" ${save.condition >= max || coins < REPAIR_PRICE ? 'disabled' : ''}>${t('Repair')} 🪙${REPAIR_PRICE}</button>`;
  garageTrain(skin);
  garageScene().start();
}
function buy(price) {
  if (save.coins < price) { sfx.error(); toast('Not enough coins 🪙', 'Win levels and check in daily to earn more', 'bad'); return false; }
  save.coins -= price;
  sfx.ding();
  return true;
}
$('#scr-garage').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.paint) {
    const p = PAINTS.find((x) => x.id === b.dataset.paint);
    if (save.owned.paints.includes(p.id)) { save.skin.paint = p.id; garagePreview = null; sfx.click(); }
    else if (garagePreview?.kind === 'paint' && garagePreview.id === p.id) {
      if (buy(p.price)) { save.owned.paints.push(p.id); save.skin.paint = p.id; garagePreview = null; toast('New paint! 🎨', '', 'good'); }
    } else { garagePreview = { kind: 'paint', id: p.id }; sfx.click(); toast('Trying it on 👀', t('Tap again to buy for 🪙 {n}', { n: p.price }), '', { life: 1.6 }); }
  } else if (b.dataset.engine) {
    const e = ENGINES.find((x) => x.id === b.dataset.engine);
    if (hasEngine(save, e.id)) { save.skin.engine = e.id; garagePreview = null; sfx.click(); }
    else if (e.earn) { garagePreview = { kind: 'engine', id: e.id }; sfx.click(); toast(`🏅 ${e.icon} ${t(e.name)}`, t('Earn it: {how}', { how: t(e.earn) }), '', { life: 2.2 }); }
    else if (garagePreview?.kind === 'engine' && garagePreview.id === e.id) {
      if (buy(e.price)) { save.owned.engines = [...(save.owned.engines || ['steam']), e.id]; save.skin.engine = e.id; garagePreview = null; toast(`${t('New engine!')} ${e.icon}`, '', 'good'); }
    } else { garagePreview = { kind: 'engine', id: e.id }; sfx.click(); toast('Trying it on 👀', t('Tap again to buy for 🪙 {n}', { n: e.price }), '', { life: 1.6 }); }
  } else if (b.dataset.pattern) {
    const p = PATTERN_SHOP.find((x) => x.id === b.dataset.pattern);
    if (hasPattern(save, p.id)) { save.skin.pattern = p.id; garagePreview = null; sfx.click(); }
    else if (p.earn) { garagePreview = { kind: 'pattern', id: p.id }; sfx.click(); toast(`🏅 ${t(p.name)}`, t('Earn it: {how}', { how: t(p.earn) }), '', { life: 2.2 }); }
    else if (garagePreview?.kind === 'pattern' && garagePreview.id === p.id) {
      if (buy(p.price)) { save.owned.patterns.push(p.id); save.skin.pattern = p.id; garagePreview = null; toast('New pattern! ✨', '', 'good'); }
    } else { garagePreview = { kind: 'pattern', id: p.id }; sfx.click(); toast('Trying it on 👀', t('Tap again to buy for 🪙 {n}', { n: p.price }), '', { life: 1.6 }); }
  } else if (b.dataset.addon) {
    const a = ADDONS.find((x) => x.id === b.dataset.addon);
    const have = save.addons[a.id] || 0;
    const price = a.consumable ? a.price : a.levels[have];
    if (price !== undefined && buy(price)) {
      save.addons[a.id] = have + (a.amount || 1);
      if (a.id === 'frame') save.condition += maxCondition(save) - 5;
      toast(`${a.icon} ${t(a.name)}`, a.consumable ? t('You have {n}', { n: save.addons[a.id] }) : 'Installed!', 'good');
    }
  } else if (b.dataset.gadget) {
    const g = GADGETS.find((x) => x.id === b.dataset.gadget);
    if (buy(g.price)) { save.gadgets[g.id] = (save.gadgets[g.id] || 0) + GADGET_PACK; toast(`${g.icon} ${t(g.name)}`, t('You have {n}', { n: save.gadgets[g.id] }), 'good'); }
  } else if (b.id === 'g-repair') {
    if (buy(REPAIR_PRICE)) { fullRepair(); toast('Repaired! 🔧', '', 'good'); }
  } else return;
  persist();
  noteEvent('check');
  renderGarage();
});
// ---------------- rush ----------------
// Two minutes to solve as many puzzles as you can; they get harder as you go. The clock only runs
// while you are building (not while the train drives or the game is paused). A crash or a hint
// costs time instead of stars, and the train takes no damage.
const RUSH_SECONDS = 120;
const RUSH_CRASH = 5;
const RUSH_HINT = 10;
const RUSH_STEPS = ['easy', 'easy', 'moderate', 'moderate', 'hard', 'junction', 'hard', 'tricky', 'tunnel', 'expert', 'junction', 'master', 'tunnel', 'ultimate'];
function startRush() {
  unlockAudio();
  rushPuzzle({ left: RUSH_SECONDS, solved: 0, lastSolve: 0 });
}
function rushPuzzle(rush) {
  const difficulty = RUSH_STEPS[Math.min(rush.solved, RUSH_STEPS.length - 1)];
  const level = generateLevel(randomParams(difficulty, randSeed()));
  const me = makePlayer(0, save.name || t('You'), PLAYER_COLORS[0], 'solo', { skin: skinOf(save) });
  beginMatch({ mode: 'single', level, players: [me], difficulty, title: `${t('⏱️ Rush')} · ${t('puzzle {n}', { n: rush.solved + 1 })}` });
  game.rush = rush;
  document.body.classList.add('rushing'); // phones show the countdown even where the clock is normally hidden
  renderPanel(me);
  const tag = $('#tb-par');
  tag.hidden = false;
  tag.title = t('Puzzles solved in this Rush');
  tag.textContent = `✅ ${rush.solved}`;
  rushTick(game, me, 0);
  if (!rush.solved) toast('⏱️ Rush!', t('Solve as many as you can in {n} minutes', { n: RUSH_SECONDS / 60 }), 'good', { life: 2.6 });
}
function rushTick(g, p, dt) {
  const rush = g.rush;
  if (p.state === 'build' && !modalOpen()) rush.left -= dt;
  const el = $('#tb-timer');
  const left = Math.max(0, rush.left);
  const text = `⏱ ${Math.floor(Math.ceil(left) / 60)}:${String(Math.ceil(left) % 60).padStart(2, '0')}`;
  if (el.textContent !== text) el.textContent = text;
  el.classList.toggle('late', left <= 30 && left > 10);
  el.classList.toggle('later', left <= 10);
  if (rush.left <= 0 && p.state === 'build') rushOver(g);
}
function rushPenalty(cost) {
  game.rush.left -= cost;
  const el = $('#tb-timer');
  el.classList.remove('penalty');
  void el.offsetWidth;
  el.classList.add('penalty');
  el.dataset.pen = `−${sec(cost)}`;
}
function rushCrash(p, reason) {
  const g = game;
  p.board.stopRuns();
  p.choices = [];
  p.state = 'build';
  p.board.setChoices([]);
  renderPanel(p);
  rushPenalty(RUSH_CRASH);
  toast(crashText(p, reason)[0], t('−{n} seconds · pieces cleared', { n: RUSH_CRASH }), 'bad', { life: 1.6 });
  if (g.rush.left <= 0) rushOver(g);
}
function rushSolved(p) {
  const g = game;
  const rush = g.rush;
  rush.solved++;
  rush.lastSolve = Math.round((RUSH_SECONDS - rush.left) * 10) / 10;
  $('#tb-par').textContent = `✅ ${rush.solved}`;
  const next = RUSH_STEPS[Math.min(rush.solved, RUSH_STEPS.length - 1)];
  const harder = next !== g.difficulty ? t('Next: {kind}', { kind: diffName(next) }) : '';
  toast(t('✅ {n} solved!', { n: rush.solved }), harder, 'good', { life: 1.2 });
  // a pause in the meantime holds the next puzzle (its beginMatch would close the pause menu and run the clock)
  const nextPuzzle = () => { if (game !== g) return; if (g.paused) setTimeout(nextPuzzle, 100); else rushPuzzle(rush); };
  setTimeout(nextPuzzle, 700);
}
function rushOver(g) {
  const rush = g.rush;
  g.locked = true;
  const p = g.players[0];
  clearTimeout(p.autoTimer);
  renderPanel(p);
  const n = rush.solved;
  const coins = n * 4;
  const best = save.rushBest;
  save.coins += coins;
  if (n > best) save.rushBest = n;
  const done = missionEvent(save, 'rush', { solved: n });
  const got = stickerEvent(save, 'rush', { solved: n });
  persist();
  n ? sfx.win() : sfx.error();
  const record = n > best && best ? ' · ' + t('🎯 new best!') : best ? ' · ' + t('best {n}', { n: best }) : '';
  const body = `<h2>${t("⏱️ Time's up!")}</h2><div class="rush-score">${n}</div><p>${n === 1 ? t('puzzle solved') : t('puzzles solved')}${record}</p>`
    + `<p class="coins-won">+🪙 ${coins}</p>${missionLines(done)}${stickerLines(got)}${n ? `<p class="muted" id="rank-line">${t('Checking the rankings…')}</p>` : ''}`;
  if (n) {
    const line = () => (game === g ? $('#rank-line') : null);
    api('/api/score', { board: 'rush', player: save.player, name: save.name || 'Engineer', solved: n, time: Math.max(0.1, rush.lastSolve) }).then((r) => {
      const el = line();
      if (el && r.me) el.textContent = t("🏆 You're #{rank} of {count} in {game}", { rank: r.me.rank, count: r.count, game: t('Rush') });
    }).catch(() => { const el = line(); if (el) el.textContent = t('Rankings need the internet'); });
  }
  showModal(body, [
    { label: '↺ Rush again', onClick: startRush },
    { label: '🏆 Rankings', cls: 'c-orange', onClick: () => { rankTab = 'rush'; goMenu('ranks'); } },
    { label: '🏠 Menu', cls: 'c-blue', onClick: () => goMenu('quick') },
  ]);
}
$('#btn-rush').addEventListener('click', () => { sfx.click(); startRush(); });
function renderRushBest() {
  $('#rush-sub').textContent = save.rushBest ? t('2 minutes · your best: {n}', { n: save.rushBest }) : t('2 minutes · how many can you solve?');
}

// ---------------- sticker book ----------------
function renderStickers() {
  const have = Object.keys(save.stickers).length;
  $('#sticker-total').textContent = `🏅 ${have}/${STICKERS.length}`;
  let i = 0;
  $('#sticker-book').innerHTML = STICKER_GROUPS.map(([title, list]) => `<h3>${esc(t(title))}</h3><div class="sticker-grid">` + list.map((k) => {
    const when = save.stickers[k.id];
    const hidden = !when && k.secret;
    const tilt = ((i++ * 37) % 11) - 5; // a little wonky, like real stickers
    return `<div class="sticker ${when ? 'got' : 'locked'}" title="${esc(hidden ? t('Secret sticker') : howTo(k))}">`
      + `<span class="stk" style="--tilt:${tilt}deg">${hidden ? '❓' : k.icon}</span>${when === today() ? `<i class="new">${t('NEW')}</i>` : ''}`
      + `<b>${esc(hidden ? t('Secret sticker') : t(k.name))}</b><small>${esc(hidden ? t('Keep playing to find it!') : howTo(k))}</small></div>`;
  }).join('') + '</div>').join('');
}

// ---------------- my journey ----------------
function renderJourney() {
  const J = journeyStats(save);
  const tile = (icon, n, label) => `<div class="jt"><i>${icon}</i><b>${n}</b><small>${esc(label)}</small></div>`;
  $('#journey-tiles').innerHTML = [
    ['🗺️', `${J.levels}<em>/${TOTAL_LEVELS}</em>`, t('levels finished')], ['⭐', J.stars, t('stars')], ['💯', J.perfect, t('perfect ★★★ levels')],
    ['🚂', J.trains, t('trains driven home')], ['🔥', J.bestStreak, t('days in a row, best')], ['📅', J.dailies, t('Daily Challenges')],
    ['⏱️', J.rush || '–', t('best Rush')], ['⚡', J.fastest ? t('{n}<em>s</em>', { n: J.fastest }) : '–', t('fastest level')], ['🏅', `${J.stickers}<em>/${STICKERS.length}</em>`, t('stickers')],
  ].map((x) => tile(...x)).join('');
  const f = J.favourite;
  $('#journey-fav').innerHTML = f ? `<i>${f.icon}</i><div><small>${esc(t('Favourite world'))}</small><b>${t(f.name)}</b><small>${f.wins ? esc(t('{n} trains driven home there', { n: f.wins })) : `★ ${f.stars}`}</small></div>` : `<i>🧭</i><div><small>${esc(t('Favourite world'))}</small><b>${esc(t('Play a level to find out!'))}</b></div>`;
  if (f) $('#journey-fav').style.setProperty('--wc', worldColor(f.i));
  $('#journey-games').innerHTML = ARCADE.filter((g) => g.unit).map((g) => { const d = save.arcade[g.id]; return `<li style="--gc:${g.color}"><i>${g.icon}</i><b>${esc(t(g.name))}</b><span>${d?.best ? `🏆 ${d.best} ${esc(t(g.unit))}` : esc(t('not played yet'))}</span></li>`; }).join('');
  $('#journey-worlds').innerHTML = J.perWorld.map((w, i) => `<li style="--wc:${worldColor(i)}"><i>${w.icon}</i><b>${t(w.name)}</b><span class="wp-bar"><i style="width:${(100 * w.done) / LEVELS_PER_WORLD}%"></i></span><span>★ ${w.stars}</span></li>`).join('');
}

// ---------------- rankings ----------------
async function api(path, body) {
  const r = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  if (!r.ok) {
    const e = new Error('HTTP ' + r.status);
    try { e.reason = (await r.json())?.error; } catch { /* no JSON body */ } // the server's reason, e.g. 'daily closed'
    throw e;
  }
  return r.json();
}
// The rank line after a refused score: a Daily replayed after its day is closed (scores.js dailyOpen), anything else
// is treated as no connection.
function rankFailText(e) {
  return e?.reason === 'daily closed' ? t('This Daily’s ranking has closed — scores count only on its day') : t('Rankings need the internet');
}
const submitScore = (board, time, stars) => api('/api/score', { board, player: save.player, name: save.name || 'Engineer', time, stars });
let rankTab = 'game';
let rankLevel = 1;
let rankGame = 'signal';
async function renderRanks() {
  $('#rank-name').value = save.name;
  $$('#rank-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.b === rankTab));
  $('#rank-level-row').hidden = rankTab !== 'level';
  const sel = $('#rank-level');
  if (!sel.options.length) sel.innerHTML = Array.from({ length: TOTAL_LEVELS }, (_, i) => `<option value="${i + 1}">${i + 1} · ${levelName(i + 1)}</option>`).join('');
  sel.value = String(rankLevel);
  const gsel = $('#rank-game');
  $('#rank-game-row').hidden = rankTab !== 'arcade';
  if (!gsel.options.length) gsel.innerHTML = ARCADE.filter((g) => g.ranked).map((g) => `<option value="${g.id}">${g.icon} ${t(g.name)}</option>`).join('');
  gsel.value = rankGame;
  const boardNow = () => ({ arcade: 'A-' + rankGame, game: 'game', daily: 'D' + today(), rush: 'rush' }[rankTab] || 'L' + rankLevel);
  const board = boardNow();
  const list = $('#rank-list');
  const no = t('not played yet'), bestOf = (n) => t('best {n}', { n });
  const mine = rankTab === 'game' ? t('⭐ {n} stars', { n: totalStars(save) }) : rankTab === 'daily' ? (save.daily.done[today()] ? sec(save.daily.done[today()]) : no)
    : rankTab === 'arcade' ? (save.arcade[rankGame]?.best ? bestOf(save.arcade[rankGame].best) : no)
    : rankTab === 'rush' ? (save.rushBest ? t('best {n} solved', { n: save.rushBest }) : no) : (save.best[rankLevel] ? sec(save.best[rankLevel]) : t('not finished yet'));
  list.innerHTML = `<p class="muted">${t('Loading…')}</p>`;
  try {
    const r = await api(`/api/top?board=${board}&player=${save.player}`);
    if (board !== boardNow()) return; // tab changed meanwhile
    const val = (e) => (board === 'game' ? `★${e.stars} · ${t('{n} lv', { n: e.levels })} · ${sec(e.time)}` : board === 'rush' ? `✅ ${e.solved} · ${sec(e.time)}` : board.startsWith('A-') ? `🎮 ${e.score}` : `${'★'.repeat(e.stars)} ${sec(e.time)}`);
    // the server keeps no avatars, so only your own row shows yours (from this device)
    const youAv = `<span class="av rank-av" style="--pc:#8a5cf0" title="${esc(t(avatarName(avatarOf(save))))}">${avatarIcon(avatarOf(save))}</span>`;
    const rows = r.top.map((e, i) => {
      const me = r.me && r.me.rank === i + 1;
      return `<tr class="${me ? 'me' : ''}"><td>${['🥇', '🥈', '🥉'][i] || i + 1}</td><td>${me ? youAv : ''}${esc(e.name)}</td><td>${val(e)}</td></tr>`;
    });
    if (r.me && r.me.rank > 10) rows.push(`<tr class="me"><td>${r.me.rank}</td><td>${youAv}${esc(t('{name} (you)', { name: r.me.name }))}</td><td>${val(r.me)}</td></tr>`);
    const intro = board === 'game' ? t('Total stars across Adventure, then total time.') : board === 'rush' ? t('Most puzzles solved in a 2-minute Rush, then the quickest.')
      : board.startsWith('A-') ? t('Highest score in {game}.', { game: t(arcadeInfo(rankGame).name) })
      : board.startsWith('D') ? t('Fastest time on today’s Daily Challenge (then more stars).') : t('Fastest on this level (more stars first).');
    list.innerHTML = `<p class="muted">${intro} ${t('You: {mine}', { mine })}</p>` + (rows.length ? `<table class="rank-table">${rows.join('')}</table>` : `<p>${t('No one yet. Be the first! 🚂')}</p>`);
  } catch {
    if (board !== boardNow()) return;
    list.innerHTML = `<p class="muted">${t('Rankings need the internet. Your record: {mine}', { mine })}</p>`;
  }
}
$$('#rank-tabs button').forEach((b) => b.addEventListener('click', () => { sfx.click(); rankTab = b.dataset.b; renderRanks(); }));
$('#rank-level').addEventListener('change', (e) => { rankLevel = Number(e.target.value); renderRanks(); });
$('#rank-game').addEventListener('change', (e) => { rankGame = e.target.value; renderRanks(); });
$('#rank-name').addEventListener('change', (e) => { save.name = e.target.value.trim().slice(0, 16); persist(); });

// ---------------- mini-games (arcade.js, js/arcade/*) ----------------
let arcadeToken = 0;
function renderArcade() {
  $('#arcade-list').innerHTML = ARCADE.map((g) => {
    const best = save.arcade[g.id]?.best;
    return `<button class="game-card" data-game="${g.id}" style="--gc:${g.color}"><i>${g.icon}</i><b>${esc(t(g.name))}</b><span>${esc(t(g.blurb))}</span>${best && g.unit ? `<small>🏆 ${best} ${esc(t(g.unit))}</small>` : ''}</button>`;
  }).join('');
}
$('#btn-builder').addEventListener('click', () => { sfx.click(); startArcade('builder'); });
$('#arcade-list').addEventListener('click', (e) => { const b = e.target.closest('[data-game]'); if (b) { sfx.click(); startArcade(b.dataset.game); } });

const arcadeEnv = () => ({
  $, save, persist, toast, showModal, hideModal, sfx, buzz, layout, noteEvent, skin: skinOf(save),
  rewardLines: (ev, data) => missionLines(missionEvent(save, ev, data)) + stickerLines(stickerEvent(save, ev, data)),
  submit: submitArcade, restart: startArcade, openScreen: (name) => goMenu(name),
  boardChanged: (view) => { if (view.controls) { view.controls.dispose(); view.controls = null; } arcadeOrbit(view); },
});
function submitArcade(id, score, time) {
  const run = arcade, line = () => (arcade === run ? $('#rank-line') : null); // not on the next game's window
  api('/api/score', { board: 'A-' + id, player: save.player, name: save.name || 'Engineer', score, time }).then((r) => {
    const el = line();
    if (el && r.me) el.textContent = t("🏆 You're #{rank} of {count} in {game}", { rank: r.me.rank, count: r.count, game: t(arcadeInfo(id).name) });
  }).catch((e) => { const el = line(); if (el) el.textContent = rankFailText(e); });
}
function arcadeOrbit(view) {
  if (!arcade?.game.orbit) return;
  view.controls = new OrbitControls(view.board.camera, canvas);
  Object.assign(view.controls, { enableDamping: true, enablePan: false, minPolarAngle: 0.25, maxPolarAngle: 1.2 });
}
async function startArcade(id, opts = {}) {
  const info = arcadeInfo(id);
  if (!info) return;
  unlockAudio();
  const token = ++arcadeToken;
  let mod;
  try { mod = await info.load(); } catch { if (token === arcadeToken) toast('Could not open the game', 'Check the connection and try again', 'bad'); return; }
  if (token !== arcadeToken) return; // another game (or the menu) was opened meanwhile
  demoToken++;
  endGame({ keepMic: !!mod.voice });
  hideScreens();
  hideModal();
  disposeViews();
  document.body.classList.add('arcade', 'solo');
  $('#topbar').hidden = false;
  $('#btn-mic').hidden = !mod.voice;
  $('#btn-photo').hidden = true;
  try { arcade = new ArcadeRun(arcadeEnv(), info, mod, opts); } catch (err) {
    // a broken game (or a broken shared track) must not leave an empty page with no way out
    console.warn('mini-game', id, err);
    document.body.classList.remove('arcade');
    $('#btn-mic').hidden = false;
    goMenu('arcade');
    toast('Could not open the game', '', 'bad');
    return;
  }
  views.push(arcade.view);
  arcadeOrbit(arcade.view);
  $('#voice-bubble').hidden = !voice.active;
  if (mod.voice) resumeMic();
  layout();
  requestAnimationFrame(layout);
  arcade.begin();
}
function endArcade() {
  arcadeToken++;
  if (!arcade) return;
  const run = arcade;
  arcade = null;
  run.dispose();
  arcadeDowns.clear();
  document.body.classList.remove('arcade');
  $('#btn-mic').hidden = false;
}
function arcadePause() {
  const run = arcade;
  if (modalOpen() || run.finished) return;
  showModal(`<h2>${t('⏸ Paused')}</h2><p>${run.info.icon} ${esc(t(run.info.name))}</p>`, [
    { label: '▶ Resume', resume: true, onClick: () => hideModal() },
    { label: '❓ How to play', cls: 'c-purple', onClick: () => showModal(run.howHtml(), [{ label: '▶ Resume', resume: true, onClick: () => hideModal() }]) },
    { label: '↺ Restart', cls: 'c-orange', onClick: () => startArcade(run.info.id, run.opts) },
    { label: '🎮 Games', cls: 'c-blue', onClick: () => goMenu('arcade') },
  ]);
}
const arcadeDowns = new Map(); // pointerId -> { x, y, moved }
function arcadePointer(type, e) {
  const v = arcade.view;
  if (!v.rect || modalOpen()) {
    // a finger still down when a window opened: the game hears 'cancel', or it would wait for that finger for ever
    if (type !== 'down' && arcadeDowns.delete(e.pointerId)) arcade.pointer('cancel', { id: e.pointerId, x: e.clientX, y: e.clientY, ndc: [0, 0], moved: 0, cell: null, point: null });
    if (type !== 'down' && v.controls) v.controls.enabled = true;
    return;
  }
  let d = arcadeDowns.get(e.pointerId);
  if (type === 'down') { d = { x: e.clientX, y: e.clientY, moved: 0 }; arcadeDowns.set(e.pointerId, d); }
  if (d) d.moved = Math.max(d.moved, Math.hypot(e.clientX - d.x, e.clientY - d.y));
  const ndc = ndcIn(v, e.clientX, e.clientY);
  const L = v.board.level, cell = v.board.pick(...ndc);
  const used = arcade.pointer(type, {
    id: e.pointerId, x: e.clientX, y: e.clientY, ndc, moved: d ? d.moved : 0,
    cell: cell && cell.x >= 0 && cell.y >= 0 && cell.x < L.w && cell.y < L.h ? cell : null, point: v.board.pickPoint(...ndc),
  });
  if (type === 'down' && used) {
    if (v.controls) v.controls.enabled = false;
    try { canvas.setPointerCapture?.(e.pointerId); } catch { /* the pointer is already gone */ }
  }
  if (type === 'up' || type === 'cancel') { arcadeDowns.delete(e.pointerId); if (v.controls) v.controls.enabled = true; }
}

// ---------------- boot ----------------
startDemo();
show('title');
const roomParam = new URLSearchParams(location.search).get('room');
if (roomParam) { show('online'); $('#online-code').value = roomParam.toUpperCase().slice(0, 4); }
// a friend's Track Builder link (?track=code): straight into the puzzle, and the address bar is tidied (so a reload is a normal start)
const bootQuery = new URLSearchParams(location.search), trackCode = bootQuery.get('track');
if (trackCode !== null) {
  bootQuery.delete('track');
  history.replaceState(null, '', location.pathname + (String(bootQuery) && '?' + bootQuery) + location.hash);
  show('arcade'); // what is there should the game not load
  demoToken++; disposeViews(); // no menu backdrop to draw first: on a slow phone that alone takes seconds
  startArcade('builder', { code: trackCode, skipHow: true }).then(() => { if (!arcade && !game) startDemo(); }); // (left while it loaded, and playing something else: keep that)
}
// (the daily check-in is scheduled by show('title') above)
// Stickers for things done before the sticker book existed (stars, worlds, streaks, coins…)
setTimeout(() => { noteEvent('check'); renderWallet(); }, 1200);
requestAnimationFrame(frame);
setTimeout(() => { $('#loading').classList.add('gone'); window.__loaded?.(); }, 300);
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

window.__rq = {
  startArcade, get arcade() { return arcade; }, music, get post() { return post; }, get contextLost() { return contextLost; }, goMenu, toast, showModal, hideModal, adoptSave, pollGamepads,
  // test helper: screen position (CSS px) of the centre of grid cell x, y on player i's board
  cellScreen(x, y, i = 0) {
    const v = views.filter((w) => w.player)[i];
    const p = v.board.cellPos(x, y).project(v.board.camera);
    return [v.rect.x + ((p.x + 1) / 2) * v.rect.w, v.rect.y + ((1 - p.y) / 2) * v.rect.h];
  },
  startLocal(n = 2) { localCfg.n = n; startLocalRound(); },
  set timeScale(k) { timeScale = k; }, quality, get renderInfo() { return { ...renderer.info.render, dpr: renderer.getPixelRatio() }; }, get game() { return game; }, get views() { return views; }, action, startSingle, startRush, get voice() { return voice; }, engines, save, persist, show, net, get online() { return online; } };

// No pinch-zoom or double-tap zoom on phones (iOS ignores user-scalable=no).
// While playing only: the menus stay zoomable for people who need them bigger (menuZoom does the same for Android).
const playing = () => !!(game || arcade);
for (const ev of ['gesturestart', 'gesturechange']) document.addEventListener(ev, (e) => { if (playing()) e.preventDefault(); }, { passive: false });
document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });
document.addEventListener('touchmove', (e) => { if (playing() && e.touches.length > 1 && !e.target.closest?.('#scene')) e.preventDefault(); }, { passive: false });
