// A photo of the board: the part of the canvas that no control panel covers, with a small caption, shared
// (phones) or saved as a PNG.

/** What to cut out of a w × h view (CSS px) with a control panel docked at `panel` ({ left, top, width, height } or null). */
export function photoCrop(w, h, panel, side) {
  if (!panel) return { w, h };
  // never less than half the picture, whatever the panel does
  return side ? { w: Math.max(w / 2, panel.left - 4), h } : { w, h: Math.max(h / 2, panel.top - 4) };
}

/** Copy the canvas as it is now: call it right after drawing, in the same task. crop: { w, h } from the top left, CSS px. */
export function snapshot(canvas, { cssWidth, crop, title, sub }) {
  const k = canvas.width / cssWidth, c = document.createElement('canvas');
  c.width = Math.round(crop.w * k); c.height = Math.round(crop.h * k);
  const g = c.getContext('2d'), s = Math.min(c.width, c.height) / 390;
  g.drawImage(canvas, 0, 0, c.width, c.height, 0, 0, c.width, c.height);
  // the caption: a white label in the bottom left corner
  const f1 = `800 ${Math.round(17 * s)}px "Baloo 2", system-ui, sans-serif`, f2 = `700 ${Math.round(12.5 * s)}px "Baloo 2", system-ui, sans-serif`;
  g.font = f1; const w1 = g.measureText(title).width;
  g.font = f2; const w2 = g.measureText(sub).width;
  const pad = 11 * s, w = Math.min(c.width - 20 * s, Math.max(w1, w2) + pad * 2), h = 47 * s, x = 10 * s, y = c.height - h - 10 * s;
  g.fillStyle = 'rgba(255,255,255,0.9)';
  g.beginPath(); g.roundRect(x, y, w, h, 13 * s); g.fill();
  g.textBaseline = 'middle';
  g.fillStyle = '#23224a'; g.font = f1; g.fillText(title, x + pad, y + h * 0.33, w - pad * 2);
  g.fillStyle = '#6a6788'; g.font = f2; g.fillText(sub, x + pad, y + h * 0.72, w - pad * 2);
  return c;
}

/** Hand the picture over. Returns 'shared', 'saved' or null (nothing happened: the player closed the share sheet). */
export async function deliver(c, name, { share = false } = {}) {
  const blob = await new Promise((ok) => c.toBlob(ok, 'image/png'));
  if (!blob) throw new Error('no picture');
  const file = new File([blob], name, { type: 'image/png' });
  if (share && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return 'shared'; } catch (err) { if (err?.name === 'AbortError') return null; } // refused: save it instead
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  return 'saved';
}
