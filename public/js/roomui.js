// Online room extras: quick emoji reactions and the "Reconnecting…" pill. Self-contained: it listens to Net and
// builds its own elements, so main.js only creates it and calls dock() where a row of emoji should stand.
//
// During a race one round 😊 button hangs under the live leaderboard (#opponents) and opens the six emoji, so the
// board stays free. In the lobby and on the results window the six stand in a row (dock).
import { t, addStrings } from './i18n.js';
import { esc } from './util.js';

/** What the room server relays (rooms.js REACTIONS). */
export const REACTIONS = ['👍', '😂', '😮', '👏', '🚂', '❤️'];
const GAP_MS = 350; // between two of your own (the server's limit is not reached by tapping)
const OPEN_MS = 5000; // the open row in a race closes by itself
const MAX_FLOATS = 10; // on screen at once: a room of eager tappers must not slow a phone down

addStrings({ 'Reconnecting…': '重新連線中…', 'Send an emoji': '傳送表情', 'Send {e}': '傳送 {e}', 'You': '你' });

export function roomUi({ net, onReact = () => {} }) {
  const make = (cls, tag = 'div') => { const el = document.createElement(tag); el.className = cls; return el; };
  const pill = make('net-lost'), floats = make('react-floats'), bar = make('react-bar'), toggle = make('react-toggle', 'button');
  pill.hidden = bar.hidden = true;
  pill.setAttribute('role', 'status');
  floats.setAttribute('aria-hidden', 'true');
  toggle.type = 'button';
  toggle.textContent = '😊';
  let names = new Map(), lastSent = -Infinity, closeTimer = null, shown = 0;

  function show(e, name) {
    if (floats.childElementCount >= MAX_FLOATS) floats.firstElementChild.remove();
    const el = make('react-float');
    el.style.left = `${18 + ((shown++ * 27) % 65)}%`; // side by side, never on top of the one before
    el.innerHTML = `<i>${e}</i><b>${esc(name)}</b>`;
    el.addEventListener('animationend', () => el.remove());
    floats.append(el);
  }
  function send(e) {
    const now = performance.now();
    if (!net.connected || now - lastSent < GAP_MS) return;
    lastSent = now;
    net.send({ t: 'react', e });
    show(e, t('You'));
    onReact();
  }
  function row() {
    const el = make('react-row');
    for (const e of REACTIONS) {
      const b = make('react-btn', 'button');
      b.type = 'button';
      b.textContent = e;
      b.setAttribute('aria-label', t('Send {e}', { e }));
      b.addEventListener('click', () => send(e));
      el.append(b);
    }
    return el;
  }

  // ---- in a race: the button under the leaderboard
  function open(on) {
    clearTimeout(closeTimer);
    bar.querySelector('.react-row')?.remove();
    toggle.setAttribute('aria-expanded', String(on));
    if (!on) return;
    const r = row();
    r.addEventListener('click', () => open(false));
    bar.append(r);
    closeTimer = setTimeout(() => open(false), OPEN_MS);
  }
  toggle.addEventListener('click', () => open(!bar.querySelector('.react-row')));
  bar.append(toggle);
  document.body.append(pill, floats, bar);
  const list = document.querySelector('#opponents');
  /** Under the leaderboard, on its side of the screen; gone with it. */
  function place() {
    const r = list.getBoundingClientRect();
    const off = list.hidden || !r.width;
    if (off && !bar.hidden) open(false);
    bar.hidden = off;
    if (off) return;
    toggle.setAttribute('aria-label', t('Send an emoji'));
    const left = r.left + r.width / 2 < innerWidth / 2;
    bar.classList.toggle('left', left);
    bar.style.top = `${Math.round(r.bottom + 8)}px`;
    bar.style.left = left ? `${Math.round(r.left)}px` : 'auto';
    bar.style.right = left ? 'auto' : `${Math.round(innerWidth - r.right)}px`;
  }
  new ResizeObserver(place).observe(list);
  addEventListener('resize', place);

  // ---- the room
  const roster = (m) => { if (Array.isArray(m.players)) names = new Map(m.players.map((p) => [p.id, p.name])); };
  net.on('room', roster);
  net.on('round', roster);
  net.on('react', (m) => { if (REACTIONS.includes(m.e)) show(m.e, names.get(m.id) || ''); });
  net.on('link', () => {
    pill.textContent = `📶 ${t('Reconnecting…')}`;
    pill.hidden = !net.reconnecting;
  });

  return {
    /** A row of emoji after `el` (once: the row already there is kept). */
    dock(el) { if (!el.nextElementSibling?.classList.contains('react-row')) el.after(row()); },
  };
}
