// Regressions found in the overnight-integration self-review (PR #17). Each test failed before its fix.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateLevel, randomParams, opp, relTurn, DX, DY } from '../public/js/level.js';
import { mainSrc, extractFn, fakeDom, fakeEl, fakeTimers } from './voice-rig.mjs';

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
    game, save: { settings: { autoGo: true }, addons: {} }, AUTO_MS: 1500, $: dom.$, document: dom.document, esc: (s) => s,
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
