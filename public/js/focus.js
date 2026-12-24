// Moving the keyboard focus with arrow keys or a gamepad, and keeping Tab inside an open window.
// pickNext is pure geometry (tests/ux-save.test.mjs); the rest is a thin layer over the DOM.

/**
 * The best target from rect `from` towards `dir` ('up' | 'down' | 'left' | 'right'), as an index into
 * `rects` ({ x, y, w, h }), or -1. Candidates lie past the middle of `from` in that direction; the nearest wins, and
 * being off to the side counts more than being far, so rows and columns are followed.
 */
export function pickNext(rects, from, dir) {
  const flat = dir === 'left' || dir === 'right', sign = dir === 'right' || dir === 'down' ? 1 : -1;
  const mid = (r) => [r.x + r.w / 2, r.y + r.h / 2];
  const [fx, fy] = mid(from);
  let best = -1, cost = Infinity;
  rects.forEach((r, i) => {
    const [x, y] = mid(r);
    const ahead = (flat ? x - fx : y - fy) * sign;
    if (ahead < 4) return;
    // the gap between the two across the direction of travel: 0 when they overlap in it
    const side = flat ? Math.max(0, r.y - (from.y + from.h), from.y - (r.y + r.h)) : Math.max(0, r.x - (from.x + from.w), from.x - (r.x + r.w));
    if (flat && side > 0) return; // left / right stay in the row
    const off = flat ? Math.abs(y - fy) : Math.abs(x - fx);
    const c = ahead + side * 4 + off * 0.3;
    if (c < cost) { cost = c; best = i; }
  });
  return best;
}

const CAN = 'button, input, select, textarea, a[href]';
/** What can take the focus inside `root`, in page order. */
export const focusables = (root) => [...root.querySelectorAll(CAN)].filter((el) => !el.disabled && el.getClientRects().length > 0);

/** Move the focus one step inside `root`; from nowhere it starts at the main button. */
export function moveFocus(root, dir) {
  const list = focusables(root);
  if (!list.length) return;
  const cur = document.activeElement;
  let next;
  if (!list.includes(cur)) next = root.querySelector('.hero, .next-stop:not([hidden]), .modal-btns button') || list.find((el) => !el.classList.contains('back')) || list[0];
  else {
    const box = (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
    const i = pickNext(list.map(box), box(cur), dir);
    if (i < 0) return;
    next = list[i];
  }
  next.focus({ preventScroll: true });
  next.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

/** Gamepad left / right on a slider or a list changes its value (arrow keys do that by themselves). True if used. */
export function nudge(el, dir) {
  const by = dir === 'right' ? 1 : dir === 'left' ? -1 : 0;
  if (!by || !el) return false;
  if (el.type === 'range') { if (by > 0) el.stepUp(); else el.stepDown(); }
  else if (el.tagName === 'SELECT') el.selectedIndex = Math.max(0, Math.min(el.options.length - 1, el.selectedIndex + by));
  else return false;
  for (const ev of ['input', 'change']) el.dispatchEvent(new Event(ev, { bubbles: true }));
  return true;
}

/** Tab and Shift+Tab go round inside `root` instead of leaving it. */
export function trapTab(e, root) {
  const list = focusables(root);
  if (!list.length) { e.preventDefault(); return; }
  const cur = document.activeElement, first = list[0], last = list[list.length - 1];
  if (!root.contains(cur) || (e.shiftKey ? cur === first || !list.includes(cur) : cur === last)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
}
