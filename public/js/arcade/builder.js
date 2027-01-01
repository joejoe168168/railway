// Track Builder: draw your own railway, hide some pieces, play it and send it to a friend as a link.
// The drawing and its share code are in builder-core.js, the drawing table (3D) in builder-board.js.
//
// opts: { code }        play this shared track (a ?track= link)
//       { code, own }   play one of your own; own: true, or the id of the saved track it came from
import { Board, THEMES as LOOKS } from '../world.js';
import { CHOICE_ICONS, CHOICE_NAMES, DX, DY, opp, relTurn, turn } from '../level.js';
import { esc } from '../util.js';
import { t, addStrings } from '../i18n.js';
import zh from '../i18n/zh-builder.js';
import { Table } from './builder-board.js';
import * as B from './builder-core.js';

addStrings(zh);

export const how = [
  '👆 Drag from START to lay track. Leave the board and GOAL appears!',
  '❓ Hide some pieces: they are the puzzle',
  '🧩 Play it, then 📤 send it to a friend',
];
export const voice = false;

const MAX_SAVED = 30, MAX_UNDO = 80, PAID_A_DAY = 6;
const TOOLS = [['draw', '✏️', 'Draw'], ['erase', '🧽', 'Rub out'], ['hide', '❓', 'Hide'], ['trap', '🪨', 'Trap'], ['stamp', '🌳', 'Scenery']];
const OOPS = {
  derail: ['Derailed! 💥', 'That track doesn’t connect.'], buffer: ['Bump! 🛑', 'That siding is a dead end.'], rock: ['Hit a stone! 🪨', 'That siding was a trick: a stone blocks the rails.'],
  offtrack: ['Off the rails! 🌾', 'There’s no track that way.'], loop: ['Going in circles! 🔄', 'Try another way.'],
};
const TODO = {
  empty: ['Draw a track first ✏️', 'Drag from START across the grass'], open: ['Not finished yet 🏁', 'Draw the line off the edge of the board: that makes GOAL'],
  broken: ['There is a hole in the line 🕳️', 'Draw over it to join the pieces'], gaps: ['Hide a piece first ❓', 'Tap ❓, then tap the track'],
};
const WHY = {
  cross: 'A crossing can’t be hidden', first: 'The first piece always stays', max: 'That is the most there can be', none: 'Tap a piece of track', room: 'No room there', beside: 'Tap right beside the track',
};
const BAD = {
  bad: 'Some letters are missing or mixed up. Ask your friend to send it again.', newer: 'It was made with a newer game. Reload the page and try again.', empty: 'Paste the link or the code from your friend.',
};
const today = () => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
const $ = (s) => document.querySelector(s);

export function create(ctx, opts = {}) {
  style();
  const { sfx, data } = ctx, look = { color: ctx.color, skin: ctx.skin };
  if (!Array.isArray(data.tracks)) data.tracks = [];
  data.tracks = data.tracks.filter((s) => s && typeof s === 'object' && /^\w{1,24}$/.test(s.id) && B.decode(s.code).t).slice(0, MAX_SAVED);

  let mode = 'edit'; // 'edit' | 'drive' (a test run on the drawing table) | 'play' (the real puzzle)
  let track = null, tool = 'draw', brush = 0, hist = [], at = 0, fromId = null; // fromId: the saved track being changed
  let hand = null; // the finger at work: { id, ... }
  let idle = false; // a press on the grass with nothing to draw: a hint if it was a tap
  let aim = -1; // the keyboard's cell
  let play = null; // { track, own, level, choices, tries, hints, time, running }
  let sorry = null; // why a shared code could not be opened
  const timers = new Set();
  const later = (ms, fn) => { const id = setTimeout(() => { timers.delete(id); fn(); }, ms); timers.add(id); };

  const game = {
    orbit: true,
    board: null,
    start() {
      if (sorry) ctx.modal(`<h2>😕 ${esc(t('This track can’t be opened'))}</h2><p>${esc(t(BAD[sorry]))}</p>`, [
        { label: `🛠️ ${esc(t('Build my own'))}`, onClick: ctx.closeModal },
        { label: `📥 ${esc(t('Paste a code'))}`, cls: 'c-blue', onClick: () => shelf() },
      ]);
      else if (play && !play.own) ctx.toast(play.track.by ? t('Made by {name}', { name: play.track.by }) : t('A friend’s track!'), t('Fill in the missing pieces'), 'good', { life: 2.4 });
    },
    update(dt) { if (play && !play.running) play.time += dt; },
    action(a) { if (mode === 'play') playAction(a); else editAction(a); },
    key(e) { return mode === 'play' ? false : editKey(e); },
    pointer(type, p) { return mode === 'play' ? playPointer(type, p) : editPointer(type, p); },
    dispose() { for (const id of timers) clearTimeout(id); hand = null; },
  };

  // ---------------- the drawing ----------------
  const now = () => hist[at];
  function load(tr, id = null) {
    track = tr; fromId = id; hist = [B.encode(tr)]; at = 0; aim = -1;
    keep();
  }
  function keep() { data.draft = { code: now(), id: fromId }; ctx.persist(); }
  /** The drawing changed for good (finger up): remember it for undo, and save it. */
  function commit(tr = track) {
    track = tr;
    const code = B.encode(tr);
    if (code !== now()) {
      hist.splice(at + 1);
      hist.push(code);
      if (hist.length > MAX_UNDO) hist.shift();
      at = hist.length - 1;
      keep();
    }
    show();
  }
  function travel(step) {
    if (!hist[at + step]) return;
    at += step;
    const was = track;
    track = B.decode(now()).t;
    sfx.undo();
    keep();
    if (['w', 'h', 'theme', 'tod', 'seed'].some((k) => was[k] !== track[k])) table(); else show();
  }
  /** A new drawing table (another world, size or time of day). */
  function table() {
    ctx.setBoard(new Table(track, look));
    show();
  }
  function show(rest = true) {
    game.board.show(track, { rest });
    marks();
    panel();
  }
  function marks() {
    const b = game.board, end = track.path.at(-1), drawing = mode === 'edit' && tool === 'draw' && track.exit < 0;
    if (!drawing) b.point(null);
    else if (end === undefined) { const s = B.startOf(track); b.point({ x: s.x - DX[s.heading] * 0.6, y: s.y - DY[s.heading] * 0.6, heading: s.heading }); }
    else b.point({ x: end % track.w, y: Math.floor(end / track.w), heading: B.headings(track, track.path, -1, opp(track.side)).at(-1).out });
    b.aim(mode === 'edit' ? aim : -1);
  }

  // ---------------- the editor's buttons ----------------
  function tip() {
    const todo = B.check(track);
    if (mode === 'drive') return t('🚂 Choo choo!');
    if (tool === 'erase') return t('🧽 Rub out track, stones and trees');
    if (tool === 'hide') return track.path.length ? t('❓ Tap the track to hide it · {n} of {max}', { n: track.gaps.length, max: B.MAX_GAPS }) : t('✏️ First draw a track');
    if (tool === 'trap') return track.path.length ? t('🪨 Drag away from the track to lay a false one') : t('✏️ First draw a track');
    return { empty: t('👆 Drag from START across the grass'), open: t('🏁 Go on, right off the edge!'), broken: t('🕳️ Draw over the hole to join the line'), gaps: t('❓ Now hide some pieces'), null: t('🎉 Ready! Play it or send it') }[todo];
  }
  function panel() {
    if (mode === 'play') return;
    ctx.title(track.name || t('Track Builder'));
    ctx.hud([]);
    const b = (a, icon, label, cls = '', off = false) => `<button class="${cls}" data-a="${a}" title="${esc(t(label))}" aria-label="${esc(t(label))}" ${off ? 'disabled' : ''}>${icon}</button>`;
    const tools = TOOLS.map(([id, icon, label]) => `<button class="${tool === id ? 'on' : ''}" data-a="tool-${id}" aria-pressed="${tool === id}"><i>${icon}</i><small>${esc(t(label))}</small></button>`).join('');
    const row = tool === 'stamp'
      ? `<div class="bld-stamps">${B.STAMPS[track.theme].map(([, icon], i) => b('stamp-' + i, icon, 'Scenery', i === brush ? 'on' : '')).join('')}</div>`
      : `<div class="bld-tip" role="status">${esc(tip())}</div>`;
    const ready = !B.check(track);
    ctx.controls([
      { a: 'WORLD', icon: '🌍', label: t('World') }, { a: 'SHELF', icon: '📚', label: t('Shelf'), title: t('My tracks') }, { a: 'SHARE', icon: '📤', label: t('Send') },
      mode === 'drive' ? { a: 'STOP', icon: '⏹️', label: t('Stop'), cls: 'bld-drive' } : { a: 'GO', icon: '🚂', label: t('Test'), cls: 'bld-drive' },
      { a: 'PLAY', icon: '🧩', label: t('Play'), cls: 'bld-play' + (ready ? ' ready' : '') },
    ], `<div class="bld"><div class="bld-tools">${tools}</div>${row}<div class="bld-edit">${b('UNDO', '↶', 'Undo', '', !at)}${b('REDO', '↷', 'Redo', '', at >= hist.length - 1)}${b('SURPRISE', '🎲', 'Surprise me')}${b('CLEAR', '🧹', 'Clear all', '', B.isBlank(track))}</div></div>`);
  }
  function editAction(a) {
    if (mode === 'drive') { stopDrive(); if (a === 'STOP' || a === 'GO') return; }
    if (a.startsWith('tool-')) { tool = a.slice(5); aim = -1; sfx.click(); marks(); panel(); return; }
    if (a.startsWith('stamp-')) { brush = Number(a.slice(6)); sfx.click(); panel(); return; }
    if (a === 'UNDO') { if (at) travel(-1); }
    else if (a === 'REDO') travel(1);
    else if (a === 'GO') drive();
    else if (a === 'PLAY') { if (ready()) startPlay(track, true); }
    else if (a === 'SURPRISE') surprise();
    else if (a === 'CLEAR') clear();
    else if (a === 'WORLD') world();
    else if (a === 'SHELF') shelf();
    else if (a === 'SHARE') { if (ready()) share(); }
    else if (a === 'L' || a === 'R' || a === 'S') { // a gamepad lays track the way the train would go
      const h = track.path.length ? B.headings(track, track.path, -1, opp(track.side)).at(-1).in : opp(track.side);
      walk(track.path.length ? turn(h, a) : h);
    }
  }
  /** Ready to be played? If not, say what is missing. */
  function ready() {
    const todo = B.check(track);
    if (!todo) return true;
    say(...TODO[todo]);
    if (todo === 'gaps') { tool = 'hide'; marks(); panel(); } else if (tool !== 'draw') { tool = 'draw'; marks(); panel(); }
    return false;
  }
  const say = (title, sub = '', cls = '') => ctx.toast(t(title), sub && t(sub), cls, { life: 2.2 });
  function no(why) { sfx.error(); say(WHY[why] || WHY.none); }

  function surprise() {
    const tr = B.surprise(track, Math.floor(Math.random() * 2 ** 31));
    if (!tr) { no('room'); return; }
    sfx.twinkle();
    commit(tr);
    for (let i = 0; i < 3; i++) spark(tr.path[Math.floor((tr.path.length * (i + 0.5)) / 3)], 8);
  }
  function clear() {
    if (B.isBlank(track)) return;
    sfx.clatter();
    tool = 'draw';
    commit(B.newTrack({ ...track, path: [], exit: -1, loose: [], gaps: [], sidings: [], stamps: [] }));
    say('All clear 🧹', '↶ brings it back');
  }
  function spark(c, n = 10) {
    if (c === undefined) return;
    const p = game.board.cellPos(c % track.w, Math.floor(c / track.w));
    game.board.burstStars(p.x, 0.5, p.z, n, 0.45);
  }

  // ---------------- drawing with a finger ----------------
  function editPointer(type, p) {
    if (type === 'down') {
      if (hand) return true; // a second finger while drawing
      if (mode === 'drive') { stopDrive(); return true; }
      if (aim >= 0) { aim = -1; marks(); }
      hand = grab(p);
      if (hand) hand.id = p.id;
      else idle = !!p.cell && tool === 'draw';
      return !!hand || !!p.cell; // the board holds still under a drawing finger: drag the sky to turn it
    }
    if (type === 'up' && idle) { idle = false; if (p.moved < 10) say('Pull the track to bend it', '🧽 rubs it out'); }
    if (!hand || hand.id !== p.id) return false;
    if (type === 'move') { if (p.point) drag(p); return true; }
    const h = hand;
    hand = null;
    if (h.pen) finishPen(h.pen); else if (h.done) h.done();
    if (track) commit();
    return true;
  }
  const cellOf = (p) => (p.cell ? p.cell.y * track.w + p.cell.x : -1);

  function grab(p) {
    const c = cellOf(p);
    if (tool === 'draw') {
      const pen = p.point && B.penDown(track, p.point);
      if (!pen) return null;
      if (pen.changed) laid(track, pen.t);
      return { pen };
    }
    if (c < 0) return null;
    if (tool === 'erase') { rub(c); return { last: c }; }
    if (tool === 'hide') {
      const on = !track.gaps.includes(c), r = B.toggleGap(track, c);
      if (!r.t) { no(r.why); return { last: c, off: true }; }
      hideIt(c, r.t);
      return { last: c, on };
    }
    if (tool === 'stamp') {
      const was = track.stamps.length, tr = B.stamp(track, c, brush);
      if (!tr) { no(track.stamps.length >= B.MAX_STAMPS ? 'max' : 'room'); return { last: c, off: true }; }
      set(tr);
      sfx.place();
      spark(c, 6);
      return { last: c, on: tr.stamps.length >= was };
    }
    // trap: from a piece of the line, or from an empty cell beside it; a tap on a siding swaps its stone for a bumper
    const s = track.sidings.find((q) => B.sidingCells(track, q).includes(c));
    if (s) return { last: c, off: true, done: () => { sfx.place(); set({ ...track, sidings: track.sidings.map((q) => (q === s ? { ...q, stone: !q.stone } : q)) }); } };
    if (track.path.includes(c)) return { last: c, trap: { base: track, at: c, cells: [] }, done: () => say('Now drag away from the track', '🪨 The stone goes where you stop') };
    const one = B.trapAt(track, c);
    if (one) { const h = { last: one.at, trap: { base: track, at: one.at, cells: [] } }; trapTo(h, c); return h; }
    no('beside');
    return { last: c, off: true };
  }
  const set = (tr) => { track = tr; show(false); };
  function rub(c) {
    const tr = B.eraseCell(track, c);
    if (!tr) return;
    set(tr);
    sfx.undo();
    ctx.buzz(8);
  }
  function hideIt(c, tr) { set(tr); sfx.place(); ctx.buzz(8); spark(c, 6); }

  function drag(p) {
    const h = hand;
    if (h.pen) {
      const was = h.pen.t;
      if (B.penMove(h.pen, p.point)) laid(was, h.pen.t);
      return;
    }
    const c = cellOf(p);
    if (c < 0 || c === h.last || h.off) return;
    if (h.trap) { trapTo(h, c); return; }
    h.last = c;
    if (tool === 'erase') rub(c);
    else if (tool === 'hide') { if (track.gaps.includes(c) !== h.on) { const r = B.toggleGap(track, c); if (r.t) hideIt(c, r.t); } }
    else if (tool === 'stamp' && track.stamps.some(([k]) => k === c) !== h.on) {
      const tr = h.on ? B.stamp(track, c, brush) : B.eraseCell(track, c);
      if (tr) { set(tr); sfx.tick(); }
    }
  }
  /** The pen changed the line: show it, with a click for each new piece and a bang when GOAL appears. */
  function laid(was, tr) {
    set(tr);
    if (tr.exit >= 0 && was.exit < 0) {
      const g = B.goalOf(tr), p = game.board.cellPos(g.ox, g.oy);
      sfx.ding();
      ctx.buzz([20, 30, 20]);
      game.board.burstStars(p.x, 1, p.z, 26, 0.8);
    } else if (tr.path.length > was.path.length) { sfx.tick(); ctx.buzz(6); }
    else if (tr.path.length < was.path.length) sfx.undo();
  }
  function finishPen(pen) {
    if (pen.near && track.exit < 0) say('Too close to START', 'Take GOAL a little further away');
    else if (pen.changed) sfx.place();
  }
  /** Lay the false track so that it reaches cell c (or shorten it, when the finger comes back). */
  function trapTo(h, c) {
    const tr = h.trap, w = track.w, k = tr.cells.indexOf(c);
    let cells = c === tr.at ? [] : k >= 0 ? tr.cells.slice(0, k + 1) : null;
    if (!cells) {
      // step cell by cell towards the finger (along the longer way first)
      cells = tr.cells.slice();
      let q = cells.at(-1) ?? tr.at;
      for (let i = 0; i < 6 && q !== c && cells.length < B.MAX_SIDING_LEN; i++) {
        const dx = (c % w) - (q % w), dy = Math.floor(c / w) - Math.floor(q / w);
        q += Math.abs(dx) >= Math.abs(dy) ? Math.sign(dx) : Math.sign(dy) * w;
        cells.push(q);
      }
    }
    if (!cells.length) { tr.cells = cells; h.done = null; set(tr.base); return; }
    const dirs = cells.map((q, i) => { const o = i ? cells[i - 1] : tr.at; return q === o + 1 ? 1 : q === o - 1 ? 3 : q > o ? 2 : 0; });
    const r = B.layTrap(tr.base, tr.at, dirs);
    h.last = c;
    if (!r.t) {
      if (!tr.cells.length) { tr.why = r.why; h.done = () => no(tr.why); }
      return;
    }
    tr.cells = cells;
    h.done = () => { sfx.place(); spark(cells.at(-1), 8); };
    set(r.t);
    sfx.tick();
    ctx.buzz(6);
  }

  // ---------------- keyboard ----------------
  const KEYS = { ArrowUp: 0, KeyW: 0, ArrowRight: 1, KeyD: 1, ArrowDown: 2, KeyS: 2, ArrowLeft: 3, KeyA: 3 };
  function editKey(e) {
    if (e.ctrlKey || e.metaKey) {
      if (e.code === 'KeyZ') { editAction(e.shiftKey ? 'REDO' : 'UNDO'); return true; }
      if (e.code === 'KeyY') { editAction('REDO'); return true; }
      return false;
    }
    const slot = /^Digit([1-5])$/.exec(e.code);
    if (slot) { editAction('tool-' + TOOLS[slot[1] - 1][0]); return true; }
    if (e.code in KEYS) {
      if (mode === 'drive') stopDrive();
      walk(KEYS[e.code]);
      return true;
    }
    if ((e.code === 'Space' || e.code === 'Enter') && tool !== 'draw' && aim >= 0 && !e.repeat) {
      const cell = { x: aim % track.w, y: Math.floor(aim / track.w) };
      hand = grab({ cell, point: cell });
      if (hand) { const h = hand; hand = null; h.done?.(); commit(); }
      return true;
    }
    return false;
  }
  /** An arrow key: lays track with the pencil, moves the ring with any other tool. */
  function walk(d) {
    if (tool !== 'draw') {
      const from = aim >= 0 ? aim : track.path.at(-1) ?? B.startCell(track), x = (from % track.w) + (aim < 0 ? 0 : DX[d]), y = Math.floor(from / track.w) + (aim < 0 ? 0 : DY[d]);
      if (x >= 0 && y >= 0 && x < track.w && y < track.h) aim = y * track.w + x;
      marks();
      return;
    }
    const tr = track.exit >= 0 && d === opp(track.exit) ? { ...track, exit: -1 } : B.step(track, d);
    if (!tr) { sfx.error(); return; }
    laid(track, tr);
    commit();
  }

  // ---------------- a test run on the drawing table ----------------
  function drive() {
    if (!track.path.length) { say(...TODO.empty); return; }
    mode = 'drive';
    marks();
    panel();
    sfx.whistle();
    const board = game.board;
    board.run([], {
      onChuff: sfx.chuff,
      onCrash: () => { sfx.crash(); ctx.buzz([45, 35, 70]); say(...(track.loose.length ? TODO.broken : ['The track stops here! 🌾', 'Draw it on, right off the edge']), 'bad'); },
      onArrive: () => { sfx.roundWin(); ctx.buzz([20, 40, 60]); say('It works! 🎉', track.gaps.length ? 'Now play it 🧩 or send it 📤' : 'Now hide some pieces ❓', 'good'); },
      onDone: () => { if (mode === 'drive' && game.board === board) later(500, () => { if (mode === 'drive' && game.board === board) stopDrive(); }); },
    });
  }
  function stopDrive() {
    mode = 'edit';
    game.board.stopRuns();
    marks();
    panel();
  }

  // ---------------- the real puzzle ----------------
  /** own: a track of your own (true, or its id on the shelf). A friend's shows who made it and can be kept. */
  function startPlay(tr, own) {
    mode = 'play';
    hand = null;
    const level = B.toLevel(tr), board = new Board(level, look);
    play = { track: tr, own, level, choices: [], tries: 0, hints: 0, time: 0, running: false, kept: !!opts.kept && opts.kept === B.encode(tr) };
    // "Play again" and Restart play this track again
    Object.assign(opts, { code: B.encode(tr), own, skipHow: true });
    board.onPop = sfx.firework;
    if (game.board) ctx.setBoard(board); else game.board = board;
    playPanel();
    ctx.relayout();
  }
  function playPanel() {
    const { track: tr, own, level, choices, running } = play;
    ctx.title(tr.name || (own ? t('My track') : t('A friend’s track!')));
    ctx.hud([]);
    const chips = level.gaps.map((_, i) => (i < choices.length ? `<div class="chip filled" title="${esc(t(CHOICE_NAMES[choices[i]]))}">${CHOICE_ICONS[choices[i]]}<small>${i + 1}</small></div>` : `<div class="chip ${i === choices.length ? 'next' : ''}">?<small>${i + 1}</small></div>`)).join('');
    const full = choices.length >= level.gapCount;
    ctx.controls([
      { a: 'L', icon: '↰', label: t('Left'), disabled: running || full }, { a: 'S', icon: '⬆', label: t('Straight'), disabled: running || full }, { a: 'R', icon: '↱', label: t('Right'), disabled: running || full },
      { a: 'UNDO', icon: '↶', label: t('Undo'), cls: 'sm', disabled: running || !choices.length }, { a: 'HINT', icon: '💡', label: t('Hint'), cls: 'sm', disabled: running || full },
      own ? { a: 'EDIT', icon: '✏️', label: t('Change'), cls: 'sm' } : { a: 'KEEP', icon: '💾', label: t('Keep it'), cls: 'sm', disabled: !!play.kept },
      { a: 'GO', icon: '🚂', label: t('GO!'), cls: 'go' + (full && !running ? ' bld-ready' : ''), disabled: running },
    ], `<div class="bld-by">${tr.by && !own ? `<span class="nm">✍️ ${esc(t('Made by {name}', { name: tr.by }))}</span>` : ''}<div class="chips">${chips}</div></div>`);
  }
  function setChoices(list) {
    play.choices = list;
    game.board.setChoices(list);
    playPanel();
  }
  function playAction(a) {
    if (a === 'EDIT' && play.own) {
      const { own, track: tr } = play;
      toEditor();
      if (own !== true && own !== fromId) openTrack(tr, own); // from the shelf: the drawing on the table goes first
      return;
    }
    if (a === 'KEEP' && !play.own) { keepFriends(); return; }
    if (play.running) return;
    const { choices, level } = play;
    if (a === 'L' || a === 'S' || a === 'R') {
      if (choices.length >= level.gapCount) { say('All in place!', 'Press 🚂 GO!'); return; }
      sfx.place();
      ctx.buzz(12);
      setChoices([...choices, a]);
    } else if (a === 'UNDO') { if (choices.length) { sfx.undo(); setChoices(choices.slice(0, -1)); } }
    else if (a === 'CLEAR') setChoices([]);
    else if (a === 'HINT') {
      // the next piece that is right; a wrong one before it is taken out first
      const ok = choices.findIndex((c, i) => c !== level.solution[i]), n = ok < 0 ? choices.length : ok;
      if (n >= level.gapCount) return;
      play.hints++;
      sfx.twinkle();
      setChoices(level.solution.slice(0, n + 1));
    } else if (a === 'GO') go();
  }
  function go() {
    const { level, choices } = play, board = game.board;
    if (choices.length < level.gapCount) { sfx.error(); say('Missing piece! ❓', 'Fill every ? before you go.'); return; }
    play.running = true;
    playPanel();
    sfx.whistle();
    // the train follows the rails as they lie now (see fillIn)
    board.level = B.fillIn(level, choices);
    board.run(choices, {
      onChuff: sfx.chuff,
      onCrash: (reason) => { sfx.crash(); ctx.buzz([45, 35, 70]); play.tries++; say(...(OOPS[reason] || OOPS.derail), 'bad'); },
      onDone: (outcome) => {
        if (game.board !== board) return;
        if (outcome === 'win') { won(); return; }
        board.level = level;
        board.stopRuns();
        play.running = false;
        setChoices([]);
      },
    });
  }
  function won() {
    const { track: tr, own, level, tries, hints, time } = play;
    const lines = [];
    if (!own && tr.by) lines.push(t('Made by {name}', { name: tr.by }));
    if (own) lines.push(t('Send it to a friend with 📤'));
    ctx.over({
      title: own ? t('🎉 Your track works!') : t('🎉 You solved it!'), win: true, own, time, stars: Math.max(1, 3 - tries - hints), coins: pay(tr, (own ? 2 : 4) + level.gapCount), lines,
      again: '↺ ' + esc(t('Play again')), next: own ? { label: '✏️ ' + esc(t('Keep building')), opts: { skipHow: true, open: own } } : { label: '🛠️ ' + esc(t('Build my own')), opts: {} },
    });
  }
  /** Coins once a day for each puzzle, and only for a few of them: building tiny tracks is no gold mine. */
  function pay(tr, coins) {
    if (data.paid?.day !== today() || !Array.isArray(data.paid.keys)) data.paid = { day: today(), keys: [] };
    const key = B.puzzleKey(tr), { keys } = data.paid;
    if (keys.includes(key) || keys.length >= PAID_A_DAY) return 0;
    keys.push(key);
    return Math.min(10, coins);
  }
  function toEditor() {
    for (const k of ['code', 'own']) delete opts[k];
    play = null;
    mode = 'edit';
    ctx.setBoard(new Table(track, look));
    show();
    ctx.relayout();
  }
  // the same gestures as the main game: tap the glowing piece, tap a laid piece to turn it, or draw through the gaps
  function playPointer(type, p) {
    const board = game.board, { level, choices } = play, gapAt = (c) => (c ? level.gaps.findIndex((g) => g.x === c.x && g.y === c.y) : -1);
    if (type === 'down') {
      if (hand || play.running) return !!hand;
      const gi = gapAt(p.cell);
      if (gi < 0 || gi > choices.length) return false;
      hand = { id: p.id, gi, placed: false };
      board.dragHint(gi);
      return true;
    }
    if (!hand || hand.id !== p.id) return false;
    if (type === 'move') {
      if (!p.point || play.running) return true;
      if (hand.gi < 0) { const gi = gapAt(p.cell); if (gi >= 0 && gi <= choices.length) { hand.gi = gi; board.dragHint(gi); } return true; }
      const g = level.gaps[hand.gi], dx = p.point.x - g.x, dy = p.point.y - g.y;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 0.62) return true;
      const d = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : dy > 0 ? 2 : 0;
      if (d !== opp(g.heading)) { putPiece(hand.gi, relTurn(g.heading, d)); hand.placed = true; }
      hand.gi = -1;
      board.dragHint(-1);
      return true;
    }
    const h = hand;
    hand = null;
    board.dragHint(-1);
    if (type === 'up' && !h.placed && h.gi >= 0 && p.moved < 14 && !play.running) putPiece(h.gi, h.gi < choices.length ? { S: 'L', L: 'R', R: 'S' }[choices[h.gi]] : 'S');
    return true;
  }
  function putPiece(gi, c) {
    if (play.choices[gi] === c) return;
    const list = play.choices.slice();
    list[gi] = c;
    sfx.place();
    ctx.buzz(12);
    setChoices(list);
  }

  // ---------------- windows ----------------
  /** Open a window and listen to the buttons in it: on(action, element, event). */
  function open(html, buttons, on = null) {
    ctx.modal(`<div class="bld-m">${html}</div>`, buttons);
    const box = $('#modal-body .bld-m');
    if (!box) return null;
    if (on) box.addEventListener('click', (e) => { const b = e.target.closest('[data-m]'); if (b) { sfx.click(); on(b.dataset.m, b, e); } });
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); e.target.blur(); if (!e.target.dataset.go) buttons[0]?.onClick(); else on?.(e.target.dataset.go, e.target, e); } });
    return box;
  }
  const field = (id, label, value, ph, go = '') => `<label class="bld-field"><span>${esc(t(label))}</span><input type="text" id="${id}" maxlength="40" value="${esc(value)}" placeholder="${esc(t(ph))}" autocomplete="off" autocapitalize="sentences" spellcheck="false" ${go ? `data-go="${go}"` : ''}></label>`;

  function world() {
    const pick = { w: track.w, h: track.h, theme: track.theme, tod: track.tod };
    const seg = (key, icon, list) => `<div class="bld-seg" data-key="${key}"><i>${icon}</i>${list.map(([v, l, name]) => `<button data-m="${key}:${v}" title="${esc(name || l)}" aria-label="${esc(name || l)}">${l}</button>`).join('')}</div>`;
    const sizes = [6, 7, 8, 9, 10].map((n) => [n, String(n)]);
    const close = () => { ctx.closeModal(); apply(pick); };
    const box = open(`<h2>🌍 ${esc(t('World'))}</h2><div class="bld-worlds">${B.THEMES.map((w) => `<button data-m="theme:${w.theme}" title="${esc(t(w.name))}"><i>${w.icon}</i><small>${esc(t(w.name))}</small></button>`).join('')}</div>`
      + seg('tod', '🕐', [['day', '☀️', t('Day')], ['sunset', '🌇', t('Sunset')], ['night', '🌙', t('Night')]]) + seg('w', '↔️', sizes) + seg('h', '↕️', sizes),
    [{ label: `✔ ${esc(t('Done'))}`, resume: true, onClick: close }], (m) => { const [k, v] = m.split(':'); pick[k] = k === 'w' || k === 'h' ? Number(v) : v; mark(); });
    const mark = () => box?.querySelectorAll('[data-m]').forEach((b) => { const [k, v] = b.dataset.m.split(':'), on = String(pick[k]) === v; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    mark();
  }
  function apply(pick) {
    let tr = B.resize(track, pick.w, pick.h);
    if (tr.theme !== pick.theme) tr = B.withTheme(tr, pick.theme);
    tr = { ...tr, tod: pick.tod };
    if (B.encode(tr) === B.encode(track)) return;
    track = tr;
    brush = 0;
    table();
    commit();
  }

  function share() {
    const box = open(`<h2>📤 ${esc(t('Send to a friend'))}</h2>${field('bld-name', 'Name of the track', track.name, 'My track')}${field('bld-by', 'Made by', track.by || data.by || '', 'A nickname is fine')}
      <p class="bld-link"><code id="bld-code"></code></p><div class="bld-row"><button data-m="link">🔗 ${esc(t('Copy link'))}</button><button data-m="code">📋 ${esc(t('Copy code'))}</button></div>`,
    [...(navigator.share ? [{ label: `📤 ${esc(t('Send'))}`, onClick: () => send() }] : []), { label: esc(t('Done')), cls: navigator.share ? 'c-blue' : 'c-green', resume: true, onClick: () => { names(); ctx.closeModal(); } }],
    (m) => copy(m === 'link' ? link() : B.encode(names())));
    const named = () => ({ ...track, name: B.cleanName(box.querySelector('#bld-name').value), by: B.cleanName(box.querySelector('#bld-by').value) });
    const names = () => { // what is typed becomes the track's
      const tr = named();
      data.by = tr.by;
      if (tr.name !== track.name || tr.by !== track.by) commit(tr);
      return track;
    };
    const link = () => `${location.origin}${location.pathname}?track=${B.encode(names())}`;
    const paint = () => { box.querySelector('#bld-code').textContent = B.encode(named()); };
    const send = () => { const url = link(); navigator.share({ title: 'Rail Quest', text: t('Can you solve my railway puzzle? 🚂'), url }).catch(() => {}); };
    box?.addEventListener('input', paint);
    if (box) paint();
  }
  async function copy(text) {
    let ok = true;
    try { await navigator.clipboard.writeText(text); } catch {
      // no clipboard access (an old browser, or not https): the old way, with a hidden text field
      const el = document.createElement('textarea');
      el.value = text;
      el.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(el);
      el.select();
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      el.remove();
    }
    const note = $('#modal-body .bld-link');
    if (ok) { sfx.ding(); note?.setAttribute('data-ok', t('Copied! Now paste it to your friend')); } else note?.setAttribute('data-ok', t('Press the code for a moment to copy it'));
  }

  // ---------------- my tracks ----------------
  const unsaved = () => !B.isBlank(track) && data.tracks.find((s) => s.id === fromId)?.code !== now();
  function newId() { let n = 1; while (data.tracks.some((s) => s.id === 't' + n)) n++; return 't' + n; }
  function freeName() { let n = data.tracks.length + 1; const f = (k) => t('Track {n}', { n: k }); while (data.tracks.some((s) => B.decode(s.code).t.name === f(n))) n++; return f(n); }
  function room() {
    if (data.tracks.length < MAX_SAVED) return true;
    open(`<h2>📚 ${esc(t('The shelf is full'))}</h2><p>${esc(t('Delete a track to make room for a new one.'))}</p>`, [{ label: esc(t('OK')), onClick: () => shelf() }]);
    return false;
  }
  /** Put the drawing on the shelf: over its old version, or as a new one. Returns false if there is no room. */
  function save() {
    const old = data.tracks.find((s) => s.id === fromId);
    if (!old && !room()) return false;
    if (!track.name) track = { ...track, name: freeName() };
    commit();
    if (old) old.code = now(); else { fromId = newId(); data.tracks.unshift({ id: fromId, code: now() }); }
    keep();
    sfx.ding();
    return true;
  }
  /** Before the drawing is replaced: keep it? */
  function leave(then) {
    if (!unsaved()) { then(); return; }
    open(`<h2>💾 ${esc(t('Keep your drawing?'))}</h2>${thumb(track)}<p>${esc(t('It is not on your shelf yet.'))}</p>`, [
      { label: `💾 ${esc(t('Keep it'))}`, onClick: () => { if (save()) then(); } },
      { label: esc(t('No, thanks')), cls: 'c-orange', onClick: then },
      { label: esc(t('Back')), cls: 'c-blue', onClick: () => shelf() },
    ]);
  }
  function openTrack(tr, id) { leave(() => { ctx.closeModal(); load(tr, id); tool = 'draw'; brush = 0; table(); ctx.relayout(); }); }

  function shelf() {
    if (mode === 'play') toEditor();
    const list = data.tracks.map((s) => ({ id: s.id, t: B.decode(s.code).t })).filter((s) => s.t);
    const b = (m, icon, label) => `<button data-m="${m}" title="${esc(t(label))}" aria-label="${esc(t(label))}">${icon}</button>`;
    const rows = list.map(({ id, t: tr }) => `<div class="bld-card ${id === fromId ? 'on' : ''}"><button class="bld-open" data-m="open:${id}" title="${esc(t('Open'))}">${thumb(tr)}<b>${esc(tr.name || t('Track'))}</b></button>
      <span>${B.check(tr) ? '' : b('play:' + id, '▶️', 'Play')}${b('name:' + id, '🏷️', 'Rename')}${b('copy:' + id, '📑', 'Copy')}${b('del:' + id, '🗑️', 'Delete')}</span></div>`).join('');
    const box = open(`<h2>📚 ${esc(t('My tracks'))}</h2><div class="bld-row"><button data-m="save" ${unsaved() ? '' : 'disabled'}>💾 ${esc(t('Save'))}</button><button data-m="new">➕ ${esc(t('New'))}</button></div>
      <div class="bld-list">${rows || `<p>${esc(t('Your shelf is empty. Save a track and it waits here.'))}</p>`}</div>
      <div class="bld-paste"><input type="text" id="bld-paste" data-go="paste" placeholder="${esc(t('A friend’s code'))}" aria-label="${esc(t('A friend’s code'))}" autocomplete="off" autocapitalize="off" spellcheck="false"><button data-m="paste">📥 ${esc(t('Open'))}</button></div><p class="bad" id="bld-bad" hidden></p>`,
    [{ label: `✔ ${esc(t('Done'))}`, resume: true, onClick: ctx.closeModal }], (m) => {
      const [what, id] = m.split(':'), one = data.tracks.find((s) => s.id === id), tr = one && B.decode(one.code).t;
      if (what === 'save') { if (save()) shelf(); }
      else if (what === 'new') openTrack(B.newTrack({ w: track.w, h: track.h, theme: track.theme, tod: track.tod, seed: Math.floor(Math.random() * 256), pos: Math.floor(track.h / 2) }), null);
      else if (what === 'paste') {
        const r = B.decode(B.codeFrom(box.querySelector('#bld-paste').value)), bad = box.querySelector('#bld-bad');
        if (!r.t || B.check(r.t)) { sfx.error(); bad.hidden = false; bad.textContent = t(BAD[r.error || 'bad']); return; }
        ctx.closeModal();
        startPlay(r.t, false);
        game.start();
      } else if (!tr) shelf();
      else if (what === 'open') { if (id === fromId && !unsaved()) ctx.closeModal(); else openTrack(tr, id); }
      else if (what === 'play') { ctx.closeModal(); startPlay(tr, id); }
      else if (what === 'copy') { if (room()) { const name = B.cleanName(`${[...tr.name].slice(0, B.NAME_LEN - 2).join('')} 2`); data.tracks.splice(data.tracks.indexOf(one) + 1, 0, { id: newId(), code: B.encode({ ...tr, name }) }); ctx.persist(); shelf(); } }
      else if (what === 'name') rename(one, tr);
      else if (what === 'del') open(`<h2>🗑️ ${esc(t('Delete this track?'))}</h2>${thumb(tr)}<p><b>${esc(tr.name)}</b></p>`, [
        { label: esc(t('No, keep it')), onClick: () => shelf() },
        { label: esc(t('Delete')), cls: 'c-orange', onClick: () => { data.tracks = data.tracks.filter((s) => s !== one); if (fromId === id) { fromId = null; keep(); } ctx.persist(); sfx.clatter(); shelf(); } },
      ]);
    });
  }
  function rename(one, tr) {
    const box = open(`<h2>🏷️ ${esc(t('A new name'))}</h2>${thumb(tr)}${field('bld-new', 'Name of the track', tr.name, 'My track')}`, [
      { label: `✔ ${esc(t('Done'))}`, onClick: () => {
        const name = B.cleanName(box.querySelector('#bld-new').value) || tr.name;
        one.code = B.encode({ ...tr, name });
        if (fromId === one.id) commit({ ...track, name });
        ctx.persist();
        shelf();
      } },
      { label: esc(t('Back')), cls: 'c-blue', resume: true, onClick: () => shelf() },
    ]);
    box?.querySelector('input').select();
  }
  /** Put a friend's track on your own shelf. */
  function keepFriends() {
    if (play.kept) return;
    if (data.tracks.length >= MAX_SAVED) { say('The shelf is full', 'Delete a track to make room for a new one.'); return; }
    data.tracks.unshift({ id: newId(), code: B.encode({ ...play.track, name: play.track.name || (play.track.by ? B.cleanName(play.track.by + ' 🚂') : freeName()) }) });
    play.kept = true;
    opts.kept = B.encode(play.track); // (Play again must not put a second copy on the shelf)
    ctx.persist();
    sfx.ding();
    say('It’s on your shelf 📚', '', 'good');
    playPanel();
  }

  // ---------------- open the door ----------------
  const draft = data.draft && B.decode(data.draft.code).t;
  load(draft || B.newTrack({ seed: Math.floor(Math.random() * 256) }), draft && data.tracks.some((s) => s.id === data.draft.id) ? data.draft.id : null);
  const wanted = typeof opts.open === 'string' && data.tracks.find((s) => s.id === opts.open);
  if (wanted && wanted.id !== fromId && !unsaved()) load(B.decode(wanted.code).t, wanted.id);
  delete opts.open;
  if (opts.code !== undefined) {
    const r = B.decode(B.codeFrom(opts.code));
    if (r.t && !B.check(r.t)) startPlay(r.t, opts.own || false);
    else { sorry = r.error || 'bad'; delete opts.code; }
  }
  if (!play) {
    game.board = new Table(track, look);
    marks();
    panel();
  }
  return game;
}

/** A little map of a track (for the shelf). */
function thumb(tr) {
  const [g0, g1] = LOOKS[tr.theme]?.ground || ['#86d462', '#78c856'], P = (c) => [c % tr.w + 0.5, Math.floor(c / tr.w) + 0.5];
  const run = (cells, exit, side = -1) => {
    const pts = cells.map(P);
    if (!pts.length) return '';
    if (side >= 0) pts.unshift([pts[0][0] + DX[side] * 0.5, pts[0][1] + DY[side] * 0.5]);
    if (exit >= 0) pts.push([pts.at(-1)[0] + DX[exit] * 0.5, pts.at(-1)[1] + DY[exit] * 0.5]);
    return pts.map((p) => p.join(',')).join(' ');
  };
  const lines = [run(tr.path, tr.exit, tr.side), ...tr.loose.map((f) => run(f.cells, f.exit)), ...tr.sidings.map((s) => run([s.at, ...B.sidingCells(tr, s)], -1))].filter(Boolean);
  const dot = ([x, y], fill, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="#fff" stroke-width=".14"/>`;
  const s = B.startOf(tr), g = B.goalOf(tr);
  return `<svg class="bld-thumb" viewBox="-.3 -.3 ${tr.w + 0.6} ${tr.h + 0.6}" aria-hidden="true"><rect x="-.3" y="-.3" width="${tr.w + 0.6}" height="${tr.h + 0.6}" rx="1" fill="${g1}"/><rect width="${tr.w}" height="${tr.h}" rx=".6" fill="${g0}"/>`
    + lines.map((p) => `<polyline points="${p}" fill="none" stroke="#6b4a33" stroke-width=".5" stroke-linejoin="round" stroke-linecap="round"/>`).join('')
    + tr.gaps.map((c) => dot(P(c), '#ff8a2a', 0.34)).join('') + dot([s.x + 0.5 + DX[tr.side] * 0.5, s.y + 0.5 + DY[tr.side] * 0.5], '#2f9e5b', 0.42) + (g ? dot([g.x + 0.5 + DX[g.side] * 0.5, g.y + 0.5 + DY[g.side] * 0.5], '#d9483b', 0.42) : '') + '</svg>';
}

/** This game's own bits of style, added once. */
function style() {
  if ($('#builder-css')) return;
  const el = document.createElement('style');
  el.id = 'builder-css';
  el.textContent = `
.bld { display: flex; flex-direction: column; gap: 8px; width: 100%; min-width: min(430px, 100%); }
.bld button, .bld-m button { font-family: inherit; color: var(--ink); touch-action: manipulation; }
.bld-tools, .bld-edit, .bld-stamps { display: flex; gap: 6px; }
.bld-tools button, .bld-edit button, .bld-stamps button { flex: 1 1 0; min-width: 0; min-height: 44px; border-radius: 14px; background: #f1edfb; display: flex; flex-direction: column; align-items: center; justify-content: center; font-size: 22px; font-weight: 800; line-height: 1; padding: 3px 1px; }
.bld-tools button { min-height: 54px; }
.bld-tools i { font-style: normal; font-size: 25px; }
.bld-tools small { font-size: 12px; font-weight: 700; color: var(--muted); margin-top: 3px; white-space: nowrap; }
.bld-tools .on { background: var(--pc); box-shadow: 0 3px 0 #c9631a; }
.bld-tools .on small { color: #fff; }
.bld-stamps button { background: #e9f7e4; font-size: 25px; }
.bld-stamps .on { background: #fff; box-shadow: inset 0 0 0 3px var(--green); }
.panel .bld-edit button { order: 0; } /* not the side panel's order for Undo */
.bld-edit button { background: #fff; box-shadow: 0 3px 0 #d8d2ea; }
.bld button:active { transform: translateY(2px); }
.bld button:disabled { opacity: .35; }
.bld-tip { min-height: 44px; display: grid; place-items: center; text-align: center; font-size: 16px; font-weight: 700; line-height: 1.15; background: #fff4df; border-radius: 14px; padding: 2px 10px; }
.arcade-panel:has(.bld) .btns { flex-wrap: nowrap; width: 100%; gap: 6px; }
.arcade-panel:has(.bld) .pbtn { flex: 1 1 0; min-width: 0; min-height: 50px; padding: 5px 1px 3px; font-size: 23px; justify-content: center; white-space: nowrap; }
.arcade-panel:has(.bld) .pbtn small { font-size: 12px; }
.arcade-panel .pbtn.bld-drive { background: var(--blue); box-shadow: 0 5px 0 #1d58a3; }
.arcade-panel .pbtn.bld-play { background: #a9d9bd; box-shadow: 0 5px 0 #86b99b; }
.arcade-panel .pbtn.bld-play.ready { background: var(--green); box-shadow: 0 5px 0 #1f8a50; }
.arcade-panel .pbtn.bld-drive small, .arcade-panel .pbtn.bld-play small { color: #fff; }
.arcade-panel .pbtn.bld-ready, .arcade-panel .pbtn.bld-play.ready { animation: bld-glow 1.1s ease-in-out infinite; }
@keyframes bld-glow { 50% { box-shadow: 0 5px 0 #1f8a50, 0 0 0 5px rgba(255, 201, 60, .85); } }
.bld-by { width: 100%; display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: center; justify-content: center; }
.bld-by .nm { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
.panel.side .bld, .panel.side .bld-tools { gap: 5px; min-width: 0; }
.panel.side:has(.bld) .btns { grid-template-columns: repeat(5, 1fr); gap: 5px; }
.panel.side:has(.bld) .pbtn { min-height: 46px; font-size: 20px; }
.panel.side:has(.bld) .pbtn small { font-size: 10px; }
.panel.side .bld-tools button { min-height: 48px; }
.panel.side .bld-tools i { font-size: 21px; }
.panel.side .bld-tools small { font-size: 10px; }
.panel.side .bld-tip { font-size: 14px; }
.panel.side:has(.bld-by) .btns [data-a="EDIT"], .panel.side .btns [data-a="KEEP"] { order: 6; }
.bld-m h2 { margin-bottom: 8px; }
.bld-worlds { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; max-height: 38vh; overflow-y: auto; padding: 3px; }
.bld-worlds button { border-radius: 14px; background: #f4f1fb; min-height: 60px; padding: 5px 1px; display: flex; flex-direction: column; align-items: center; justify-content: center; }
.bld-worlds i { font-style: normal; font-size: 26px; line-height: 1.1; }
.bld-worlds small { font-size: 11px; font-weight: 700; line-height: 1.05; color: var(--muted); }
.bld-worlds .on, .bld-seg .on { background: #fff; box-shadow: inset 0 0 0 3px var(--green); }
.bld-seg { display: flex; gap: 6px; align-items: center; margin-top: 8px; }
.bld-seg i { font-style: normal; font-size: 22px; width: 30px; }
.bld-seg button { flex: 1; min-height: 44px; border-radius: 12px; background: #f4f1fb; font-size: 19px; font-weight: 800; }
.bld-row { display: flex; gap: 8px; margin: 8px 0; }
.bld-row button, .bld-paste button { flex: 1; min-height: 46px; border-radius: 14px; background: #ece8f7; font-size: 16px; font-weight: 800; padding: 4px 10px; }
.bld-row button:disabled { opacity: .4; }
.bld-field { display: flex; align-items: center; gap: 10px; margin: 8px 0; text-align: left; font-weight: 700; }
.bld-field span { flex: 0 0 34%; font-size: 15px; line-height: 1.1; }
.bld-field input, .bld-paste input { flex: 1; min-width: 0; }
.bld-link { background: #f4f1fb; border-radius: 14px; padding: 8px 12px; }
.bld-link code { font-size: 14px; overflow-wrap: anywhere; color: var(--ink); -webkit-user-select: all; user-select: all; }
.bld-link[data-ok]::after { content: '✔ ' attr(data-ok); display: block; color: #1f8a50; font-weight: 800; font-size: 15px; margin-top: 4px; }
.bld-list { max-height: 40vh; overflow-y: auto; display: grid; gap: 8px; padding: 2px; }
.bld-card { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; background: #f4f1fb; border-radius: 16px; padding: 6px; }
.bld-card.on { box-shadow: inset 0 0 0 3px var(--orange); }
.bld-open { flex: 1 1 130px; min-width: 0; min-height: 52px; background: none; display: flex; align-items: center; gap: 10px; text-align: left; font-size: 16px; }
.bld-open b { overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow-wrap: anywhere; line-height: 1.1; }
.bld-card span { display: flex; gap: 3px; margin-left: auto; }
.bld-card span button { width: 44px; height: 44px; border-radius: 12px; background: #fff; font-size: 19px; }
.bld-thumb { width: 52px; height: 52px; flex: none; }
.bld-m > .bld-thumb { width: 110px; height: 110px; }
.bld-paste { display: flex; gap: 8px; margin-top: 10px; }
.bld-paste button { flex: 0 0 auto; }
@media (max-height: 480px) { .bld-worlds { grid-template-columns: repeat(8, 1fr); max-height: none; } .bld-worlds small { display: none; } .bld-worlds button { min-height: 44px; } .bld-seg { margin-top: 5px; } .bld-list { max-height: none; } }
@media (max-width: 640px) { .panel:not(.side):has(.bld) { gap: 7px; } }
@media (prefers-reduced-motion: reduce) { .arcade-panel .pbtn.bld-ready, .arcade-panel .pbtn.bld-play.ready { animation: none; } }
`;
  document.head.appendChild(el);
}
