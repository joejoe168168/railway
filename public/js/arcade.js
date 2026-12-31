// Mini-games host: everything a game under js/arcade/ shares, so each game is only its own rules and board.
//
// ---- The contract ----
// A game module (js/arcade/<id>.js) exports:
//   export const how = ['short line', ...];        // "How to play", shown before the first game and from the pause menu
//   export const voice = true | false;             // does it take spoken left / right / straight / go?
//   export const padB = true;                      // optional: a gamepad's B arrives as the action 'B' (without it B is
//                                                  // 'UNDO', which is also what the stick or D-pad sends for "down")
//   export function create(ctx, opts) → game
// Pure rules live in js/arcade/<id>-core.js (no DOM, no three.js) so node --test can cover them.
//
// `game` (only `board` is required):
//   board            a world.js Board (usually new Board(bareLevel({...}))). Swap it later with ctx.setBoard(b).
//   frameOpts        extra options for Board.frame (elevation, zoom...)
//   orbit            true → drag turns the camera (OrbitControls) unless pointer('down') returns true
//   start()          the board is on screen (after the first-time how-to window was closed)
//   update(dt)       every frame while playing. dt in seconds, at most 0.05. Never called while a window is open.
//                    The host already calls board.update(dt). Tests may call update several times per frame.
//   action(a)        'L' 'R' 'S' 'UNDO' 'GO' 'HINT' 'CLEAR' (and 'B', see padB) from keys, gamepad, voice; and any id from ctx.controls()
//   key(e)           a raw keydown first; return true if used
//   pointer(type, p) type 'down' | 'move' | 'up' | 'cancel'; p = { id, x, y, cell: {x, y} | null, point: {x, y} | null (fractional
//                    cell), moved (px since down), ndc: [x, y] }. Return true from 'down' to keep the camera still.
//   dispose()        free timers and listeners of your own (the host disposes the board)
// `ctx`:
//   data             this game's saved object (save.arcade[id]); change it, then ctx.persist()
//   skin, color      the player's train look, for makeTrain(color, { skin, driver: true })
//   sfx, toast(title, sub, cls, { life }), buzz(pattern), modal(html, buttons), closeModal()
//   hud([{ id, text, title, cls }])   chips in the top bar (redrawn only when a text changes)
//   title(text)      the name in the top bar
//   controls([{ a, icon, label, cls, disabled }], headHtml)   the button panel under the board ([] removes it)
//   setBoard(board)  show another board (the old one is disposed)
//   over({ title, score, scoreLabel, time, stars, win, coins, lines, again, next, own })   the result window: pays coins,
//                    saves the best score, counts missions and stickers, sends the ranking (score > 0)
//   event(name, data)  count something for missions / stickers (progress.js)
//   exit()           back to the games screen
//   relayout()       after the panel changed size
import { esc } from './util.js';
import { t } from './i18n.js';

export const ARCADE = [
  { id: 'signal', name: 'Signal Box', icon: '🚦', color: '#e8453c', blurb: 'Flip the switches: send every train to its own colour', unit: 'trains home', ranked: true, load: () => import('./arcade/signal.js') },
  { id: 'snake', name: 'Long Train', icon: '🐍', color: '#2fb36b', blurb: 'Steer, pick up wagons, and never hit your own tail', unit: 'wagons', ranked: true, load: () => import('./arcade/snake.js') },
  { id: 'twist', name: 'Track Twist', icon: '🔄', color: '#8a5cf0', blurb: 'Turn the tiles until the line joins up', unit: 'points', ranked: true, load: () => import('./arcade/twist.js') },
  { id: 'endless', name: 'Endless Express', icon: '🛤️', color: '#2f9bff', blurb: 'The train never stops: lay the track in front of it', unit: 'points', ranked: true, load: () => import('./arcade/endless.js') },
  { id: 'builder', name: 'Track Builder', icon: '🛠️', color: '#ff8a2a', blurb: 'Build your own puzzle and send it to a friend', unit: '', ranked: false, load: () => import('./arcade/builder.js') },
];
export const arcadeInfo = (id) => ARCADE.find((g) => g.id === id) || null;
export const MAX_ARCADE_COINS = 60; // per game played

/** The saved object of one mini-game. */
export function arcadeData(save, id) {
  save.arcade ||= {};
  if (!save.arcade[id] || typeof save.arcade[id] !== 'object') save.arcade[id] = { best: 0, plays: 0 };
  return save.arcade[id];
}

/**
 * One running mini-game. `env` is main.js's toolbox: { $, save, persist, toast, showModal, hideModal, sfx, buzz,
 * layout, noteEvent, rewardLines, submit, openScreen, restart, skin, color, setView }.
 */
export class ArcadeRun {
  constructor(env, info, mod, opts = {}) {
    this.env = env;
    this.info = info;
    this.mod = mod;
    this.opts = opts;
    this.data = arcadeData(env.save, info.id);
    this.panel = null;
    this.started = false;
    this.finished = false;
    this.dead = false;
    this.hudKey = '';
    this.view = { board: null, rect: null, player: { panel: null, arcade: true }, frameOpts: null };
    const { $ } = env;
    this.title(t(info.name));
    $('#tb-arcade').innerHTML = '';
    this.game = mod.create(this.context(), opts);
    this.view.board = this.game.board;
    this.view.frameOpts = this.game.frameOpts || null;
  }

  context() {
    const run = this, { env, info } = this;
    const live = (fn) => (...a) => (run.dead ? undefined : fn(...a));
    return {
      data: this.data, skin: env.skin, color: env.skin.color, sfx: env.sfx, buzz: env.buzz,
      persist: env.persist,
      toast: live((title, sub, cls, opts) => env.toast(title, sub, cls, opts)),
      modal: live((html, buttons) => env.showModal(html, buttons)),
      closeModal: live(() => env.hideModal()),
      hud: live((chips) => run.hud(chips)),
      title: live((text) => run.title(text)),
      controls: live((list, head) => run.controls(list, head)),
      setBoard: live((b) => run.setBoard(b)),
      over: live((r) => run.over(r)),
      event: live((name, data) => env.noteEvent(name, data)),
      exit: live(() => env.openScreen('arcade')),
      relayout: live(() => env.layout()),
    };
  }

  title(text) {
    this.env.$('#tb-level').innerHTML = `<b>${this.info.icon}<span class="tb-name"> ${esc(text)}</span></b>`;
    this.fitTitle();
  }
  /** A narrow phone: when the chips leave no room for the whole name, its picture says enough ("Lon…" does not). */
  fitTitle() {
    const el = this.env.$('#tb-level');
    el.classList.remove('icon-only');
    el.classList.toggle('icon-only', el.scrollWidth > el.clientWidth + 1);
  }

  /** The board is on screen: explain the game the first time, then start it. */
  begin() {
    const go = () => { if (this.dead || this.started) return; this.started = true; this.game.start?.(); };
    if (this.data.seen || this.opts.skipHow) { go(); return; }
    this.data.seen = true;
    this.env.persist();
    this.env.showModal(this.howHtml(), [{ label: '▶ Play', onClick: () => { this.env.hideModal(); go(); } }]);
  }
  howHtml() {
    return `<h2>${this.info.icon} ${esc(t(this.info.name))}</h2><ul class="how-list">${(this.mod.how || []).map((l) => `<li>${esc(t(l))}</li>`).join('')}</ul>`;
  }

  tick(dt) { if (this.started && !this.finished && !this.dead) this.game.update?.(dt); }
  action(a) { if (this.started && !this.finished && !this.dead) this.game.action?.(a); }
  key(e) { return this.started && !this.finished && !this.dead ? !!this.game.key?.(e) : false; }
  pointer(type, p) { return this.started && !this.finished && !this.dead ? !!this.game.pointer?.(type, p) : false; }

  setBoard(b) {
    if (b === this.view.board) return;
    const old = this.view.board;
    this.view.board = this.game ? (this.game.board = b) : b;
    old?.dispose();
    this.env.boardChanged(this.view);
    this.env.layout();
  }

  hud(chips) {
    const key = JSON.stringify(chips);
    if (key === this.hudKey) return;
    this.hudKey = key;
    this.env.$('#tb-arcade').innerHTML = chips.map((c) => `<span class="tb-chip ${esc(c.cls || '')}" title="${esc(c.title || '')}">${esc(c.text)}</span>`).join('');
    this.fitTitle();
  }

  controls(list, head = '') {
    const { env } = this;
    if (!list?.length) {
      this.panel?.remove();
      this.panel = this.view.player.panel = null;
      env.layout();
      return;
    }
    const fresh = !this.panel;
    const el = this.panel || document.createElement('div');
    if (fresh) {
      el.className = 'panel arcade-panel';
      el.style.setProperty('--pc', this.info.color);
      el.addEventListener('click', (e) => {
        const b = e.target.closest('[data-a]');
        if (!b || b.disabled) return;
        if (e.detail) b.blur(); // tapped: the keys stay the game's. A keyboard user keeps their place
        this.action(b.dataset.a);
      });
      env.$('#panels').appendChild(el);
    }
    const html = (head ? `<div class="panel-head">${head}</div>` : '')
      + `<div class="btns">${list.map((b) => `<button class="pbtn ${esc(b.cls || '')}" data-a="${esc(b.a)}" title="${esc(b.title || b.label || '')}" aria-label="${esc(b.title || b.label || b.a)}" ${b.disabled ? 'disabled' : ''}>${b.icon}${b.label ? `<small>${esc(b.label)}</small>` : ''}</button>`).join('')}</div>`;
    if (this.panelHtml !== html || fresh) {
      const had = el.contains(document.activeElement) ? document.activeElement.dataset.a : null;
      el.innerHTML = html;
      this.panelHtml = html;
      if (had) [...el.querySelectorAll('[data-a]')].find((b) => b.dataset.a === had)?.focus();
    }
    this.panel = this.view.player.panel = el;
    if (fresh) env.layout();
  }

  /** The result window. Safe to call once per game. */
  over({ title, score = 0, scoreLabel = t(this.info.unit), time = 0, stars = null, win = true, coins = 0, lines = [], again = t('↺ Play again'), next = null, own = false } = {}) {
    if (this.finished) return;
    this.finished = true;
    const { env, info, data } = this;
    // a game's slip (NaN, undefined) must never reach the save: NaN coins would wipe the player's purse
    const safe = (v) => (Number.isFinite(v) ? Math.max(0, v) : 0);
    score = Math.floor(safe(score));
    coins = Math.min(MAX_ARCADE_COINS, Math.round(safe(coins)));
    time = safe(time);
    if (stars !== null) stars = Math.min(3, Math.floor(safe(stars)));
    const best = data.best || 0;
    data.plays = (data.plays || 0) + 1;
    if (score > best) data.best = score;
    env.save.coins += coins;
    const rewards = env.rewardLines('arcade', { id: info.id, score, win, stars, time, own });
    env.persist();
    const starHtml = stars === null ? '' : `<div class="stars">${[0, 1, 2].map((i) => `<span class="${i < stars ? 'on' : ''}">★</span>`).join('')}</div>`;
    const record = score > best && best ? ' · ' + t('🎯 new best!') : best ? ' · ' + t('best {n}', { n: best }) : '';
    const ranked = info.ranked && score > 0;
    const body = `<h2>${esc(title || (win ? t('🎉 Well done!') : t('💥 Game over')))}</h2>${starHtml}`
      + (scoreLabel ? `<div class="rush-score">${score}</div><p>${esc(scoreLabel)}${record}</p>` : '')
      + lines.map((l) => `<p>${esc(l)}</p>`).join('')
      + (coins ? `<p class="coins-won">+🪙 ${coins}</p>` : '') + rewards
      + (ranked ? `<p class="muted" id="rank-line">${t('Checking the rankings…')}</p>` : '');
    const btns = [];
    if (next) btns.push({ label: next.label || t('Next ▶'), onClick: () => env.restart(info.id, next.opts || {}) });
    btns.push({ label: again, cls: next ? 'c-orange' : 'c-green', onClick: () => env.restart(info.id, this.opts) });
    btns.push({ label: '🎮 Games', cls: 'c-blue', onClick: () => env.openScreen('arcade') });
    env.showModal(body, btns);
    if (win) env.sfx.win(); else env.sfx.error();
    if (ranked) env.submit(info.id, score, Math.max(0.1, time));
  }

  dispose() {
    if (this.dead) return;
    try { this.game?.dispose?.(); } finally {
      this.dead = true;
      this.panel?.remove();
      this.env.$('#tb-arcade').innerHTML = '';
    }
  }
}
