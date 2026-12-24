// Regressions found in the overnight-integration self-review (PR #17). Each test failed before its fix.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateLevel, randomParams, opp, relTurn, DX, DY } from '../public/js/level.js';
import { mainSrc, extractFn, fakeDom, fakeEl, fakeTimers, PAGE_DEFAULTS } from './voice-rig.mjs';

/** The arrow-function listener main.js registers with canvas.addEventListener(`type`, ...). */
function canvasListener(type) {
  const head = `canvas.addEventListener('${type}', `;
  const at = mainSrc.indexOf(head);
  assert.ok(at >= 0, `canvas ${type} listener`);
  const end = mainSrc.indexOf('\n});\n', at);
  return mainSrc.slice(at + head.length, end + 2); // "(e) => { ... }"
}
/** A top-level `const name = ...;` one-liner from main.js. */
function constLine(name) {
  const m = new RegExp(`\\nconst ${name} = [^\\n]+\\n`).exec(mainSrc);
  assert.ok(m, `const ${name}`);
  return m[0];
}

/**
 * A single-player game with the page's real pause (pauseMenu / pauseGame / resumeGame), Auto-Go (applyChoices),
 * input path (action, drawPiece, canBuild) and the canvas pointermove listener, against stubs and fake time.
 */
function dragPage() {
  const t = fakeTimers();
  const dom = fakeDom();
  const level = generateLevel(randomParams('easy', 21));
  const modal = { open: false, buttons: [] };
  const launches = [];
  const p = {
    idx: 0, choices: level.solution.slice(0, -1), state: 'build', autoTimer: null, peekTimer: null, peekLeft: 0, hints: 0,
    panel: { querySelector: () => fakeEl() }, board: { setChoices() {} }, dimEl: null,
  };
  const game = { mode: 'single', players: [p], startTime: t.now(), locked: false, roundOver: false, level, superSec: 0 };
  // the last gap, and a point one tile along the side its solution piece leaves through
  const gi = level.gapCount - 1;
  const gap = level.gaps[gi];
  const side = [0, 1, 2, 3].find((d) => d !== opp(gap.heading) && relTurn(gap.heading, d) === level.solution[gi]);
  const target = { x: gap.x + DX[side], y: gap.y + DY[side] };
  const view = { player: p, rect: { x: 0, y: 0, w: 100, h: 100 }, board: { pickPoint: () => target, dragHint() {} } };
  const drags = new Map();
  const scope = {
    ...PAGE_DEFAULTS, game, save: { settings: { autoGo: true }, addons: {} }, AUTO_MS: 1500, $: dom.$, document: dom.document, esc: (s) => s,
    performance: { now: t.now }, setTimeout: t.setTimeout, clearTimeout: t.clearTimeout, clearInterval() {}, setInterval() {},
    renderPanel() {}, sendProgress() {}, flashButton() {}, buzz() {}, toastFor() {}, hint() {},
    sfx: { place() {}, error() {}, undo() {}, tick() {} },
    opp, relTurn, drags, canvas: { style: {} }, ndcIn: () => [0, 0], viewAt: () => view, cellAt: () => null,
    gapAt: (c) => (c ? level.gaps.findIndex((g) => g.x === c.x && g.y === c.y) : -1),
    launch: (pl) => { if (pl.state !== 'build') return; launches.push(t.now()); pl.state = 'running'; },
    showModal: (html, buttons) => { modal.open = true; modal.buttons = buttons; },
    hideModal: () => { modal.open = false; modal.buttons = []; },
    modalOpen: () => modal.open,
    startRush() {}, startSingle() {}, leaveOnline() {}, goMenu() {}, peek() {},
  };
  const names = ['applyChoices', 'action', 'drawPiece', 'pauseMenu', 'pauseGame', 'resumeGame'];
  const body = `${names.map((n) => extractFn(mainSrc, n)).join('\n')}
${constLine('canBuild')}
return { move: ${canvasListener('pointermove')}, ${names.join(', ')} };`;
  const keys = Object.keys(scope);
  const page = new Function(...keys, body)(...keys.map((k) => scope[k]));
  // a press on the last gap that the canvas captured (pointerdown: drag.gi = gap, setPointerCapture)
  drags.set(7, { x: 0, y: 0, gi, placed: false, moved: 0, v: view });
  return { t, p, game, page, modal, launches, level };
}

test('self-review: a captured drag that moves behind the pause menu places nothing and cannot start Auto-Go', () => {
  const s = dragPage();
  const before = s.p.choices.slice();
  s.page.pauseMenu(); // Escape (or a second finger on ☰) while the first finger is still drawing
  assert.ok(s.modal.open && s.game.paused);
  s.page.move({ pointerId: 7, clientX: 50, clientY: 50, buttons: 1 }); // the captured pointer still reaches the canvas
  assert.deepEqual(s.p.choices, before, 'no piece is laid behind the pause menu');
  s.t.advance(60_000);
  assert.deepEqual(s.launches, [], 'no Auto-Go launch behind the pause menu');
  s.modal.buttons[0].onClick(); // Resume
  assert.ok(!s.game.paused);
  // after the resume the same finger draws again, and Auto-Go runs as usual
  s.page.move({ pointerId: 7, clientX: 50, clientY: 50, buttons: 1 });
  assert.deepEqual(s.p.choices, s.level.solution, 'drawing works again after the resume');
  s.t.advance(1500);
  assert.equal(s.launches.length, 1);
});

/**
 * A local race on the page: the real countdown, peek (super mode), pauseMenu / pauseGame / resumeGame, against
 * stubs and fake time (setInterval on the fake timers).
 */
function countdownPage({ superSec = 5 } = {}) {
  const t = fakeTimers();
  const dom = fakeDom();
  const modal = { open: false, buttons: [] };
  const toasts = [];
  const mk = (idx) => ({
    idx, choices: [], state: 'build', autoTimer: null, peekTimer: null, peekLeft: 0,
    panel: { querySelector: () => fakeEl() }, board: { setChoices() {} },
    dimEl: { classList: fakeEl().classList, querySelector: () => fakeEl() },
  });
  const players = [mk(0), mk(1)];
  const game = { mode: 'local', players, startTime: t.now(), locked: false, roundOver: false, level: { gapCount: 3 }, superSec, round: 1 };
  const intervals = new Map();
  let iseq = 0;
  const scope = {
    ...PAGE_DEFAULTS, game, save: { settings: { autoGo: true } }, AUTO_MS: 1500, $: dom.$, document: dom.document, esc: (s) => s,
    performance: { now: t.now }, setTimeout: t.setTimeout, clearTimeout: t.clearTimeout,
    setInterval: (fn, ms) => { const id = ++iseq; const tick = () => { if (!intervals.has(id)) return; intervals.set(id, t.setTimeout(tick, ms)); fn(); }; intervals.set(id, t.setTimeout(tick, ms)); return id; },
    clearInterval: (id) => { t.clearTimeout(intervals.get(id)); intervals.delete(id); },
    renderPanel() {}, sendProgress() {}, launch() {}, sfx: { tick() {}, whistle() {} },
    toast: (title) => { toasts.push([t.now(), title]); },
    showModal: (html, buttons) => { modal.open = true; modal.buttons = buttons; },
    hideModal: () => { modal.open = false; modal.buttons = []; },
    modalOpen: () => modal.open,
    startRush() {}, startSingle() {}, leaveOnline() {}, goMenu() {},
  };
  const names = ['countdown', 'peek', 'pauseMenu', 'pauseGame', 'resumeGame'];
  const body = `${names.map((n) => extractFn(mainSrc, n)).join('\n')}
return { ${names.join(', ')} };`;
  const keys = Object.keys(scope);
  const page = new Function(...keys, body)(...keys.map((k) => scope[k]));
  return { t, game, players, page, modal, toasts };
}

test('self-review: a local race paused during its 3-2-1 countdown waits; GO and the super-mode peek come after the resume', () => {
  const s = countdownPage({ superSec: 5 });
  const peekAll = () => s.players.forEach((p) => s.page.peek(p));
  s.page.countdown(peekAll); // "3" now, "2" at 700 ms, "1" at 1400 ms, GO at 2100 ms
  s.t.advance(800); // "2" is showing
  s.page.pauseMenu();
  assert.ok(s.game.paused && s.modal.open);
  const shown = s.toasts.length;
  s.t.advance(30_000); // half a minute behind the pause menu
  assert.equal(s.toasts.length, shown, 'no "1" or "GO!" behind the pause menu');
  assert.ok(s.game.locked, 'the boards stay locked while paused');
  assert.ok(s.players.every((p) => p.peekLeft === 0), 'the super-mode look at the map has not started');
  s.modal.buttons[0].onClick(); // Resume
  s.t.advance(2000); // the rest of the countdown ("1", GO)
  assert.equal(s.toasts.at(-1)[1], 'GO! 🚂');
  assert.ok(!s.game.locked);
  assert.ok(s.players.every((p) => p.peekLeft === 5), 'every player gets the whole look at the map after GO');
});

test('self-review: a Rush paused just after a solve stays paused; the next puzzle comes after the resume', () => {
  const t = fakeTimers();
  const dom = fakeDom();
  const modal = { open: false, buttons: [] };
  const p = { idx: 0, choices: [], state: 'won', autoTimer: null, peekLeft: 0, panel: { querySelector: () => fakeEl() } };
  const rush = { left: 100, solved: 0, lastSolve: 0 };
  const game = { mode: 'single', rush, players: [p], startTime: t.now(), locked: false, roundOver: false, difficulty: 'easy' };
  const next = [];
  const scope = {
    ...PAGE_DEFAULTS, game, $: dom.$, document: dom.document, esc: (s) => s, performance: { now: t.now }, setTimeout: t.setTimeout, clearTimeout: t.clearTimeout,
    clearInterval() {}, RUSH_SECONDS: 120, RUSH_STEPS: ['easy', 'easy', 'moderate'], DIFFICULTY: { easy: { label: 'Easy' }, moderate: { label: 'Moderate' } },
    toast() {}, peek() {}, launch() {},
    rushPuzzle: (r) => { next.push(t.now()); scope.hideModal(); }, // beginMatch closes any window
    showModal: (html, buttons) => { modal.open = true; modal.buttons = buttons; },
    hideModal: () => { modal.open = false; modal.buttons = []; },
    modalOpen: () => modal.open,
    startRush() {}, startSingle() {}, leaveOnline() {}, goMenu() {},
  };
  const names = ['rushSolved', 'pauseMenu', 'pauseGame', 'resumeGame'];
  const body = `${names.map((n) => extractFn(mainSrc, n)).join('\n')}
return { ${names.join(', ')} };`;
  const keys = Object.keys(scope);
  const page = new Function(...keys, body)(...keys.map((k) => scope[k]));
  page.rushSolved(p); // the next puzzle is due in 700 ms
  t.advance(300);
  page.pauseMenu();
  t.advance(20_000);
  assert.deepEqual(next, [], 'no new puzzle behind the pause menu');
  assert.ok(modal.open && game.paused, 'the pause menu is still open');
  const resumedAt = t.now();
  modal.buttons[0].onClick();
  t.advance(1000);
  assert.equal(next.length, 1, 'the next puzzle comes after the resume');
  assert.ok(next[0] - resumedAt <= 400, 'with no more than the wait it had left');
});
