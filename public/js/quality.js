// Graphics quality tiers. Picked from the device on start, can be forced in Settings or with
// ?q=high|medium|low, and stepped down automatically when the frame rate stays low.
//
//  high:   desktops and strong tablets — 2× pixels, 2048 shadows, outlines, full particles
//  medium: most phones — 1.5× pixels, 1024 shadows, outlines, fewer particles
//  low:    old or slow devices — 1× pixels, 512 shadows, no outlines, few particles

export const TIERS = {
  high:   { name: 'high',   dpr: 2,   shadow: 2048, outlines: true,  particles: 1,    water: true,  clouds: 9, antialias: true, sway: true },
  medium: { name: 'medium', dpr: 1.5, shadow: 1024, outlines: true,  particles: 0.7,  water: true,  clouds: 6, antialias: true, sway: false },
  low:    { name: 'low',    dpr: 1,   shadow: 512,  outlines: false, particles: 0.4,  water: false, clouds: 4, antialias: false, sway: false },
};
const ORDER = ['low', 'medium', 'high'];

export function detectTier(setting = 'auto') {
  const forced = new URLSearchParams(location.search).get('q');
  if (forced && TIERS[forced]) return forced;
  if (setting && TIERS[setting]) return setting;
  const coarse = matchMedia('(pointer: coarse)').matches;
  const cores = navigator.hardwareConcurrency || 4;
  const mem = navigator.deviceMemory || 4;
  const small = Math.min(screen.width, screen.height) < 500;
  if (navigator.webdriver) return 'low'; // automated tests: software rendering
  if (cores <= 2 || mem <= 2) return 'low';
  if (coarse || small) return cores >= 6 && mem >= 4 ? 'medium' : 'low';
  return cores >= 4 ? 'high' : 'medium';
}

/** The live quality. `q.tier` changes when the FPS watchdog steps down; listeners rebuild what they need. */
export const quality = {
  tier: 'high',
  get t() { return TIERS[this.tier]; },
  listeners: new Set(),
  set(name) {
    if (!TIERS[name] || name === this.tier) return;
    this.tier = name;
    for (const fn of this.listeners) fn(this.t);
  },
  lower() {
    const i = ORDER.indexOf(this.tier);
    if (i > 0) { this.set(ORDER[i - 1]); return true; }
    return false;
  },
};

/**
 * Frame-rate watchdog. Feed it frame times; it calls onSlow() when the average over a few seconds
 * stays under ~45 fps (only while `active()` is true, e.g. during a game, not behind a menu).
 */
export function fpsWatch({ onSlow, active = () => true, windowSec = 3, slowMs = 22 }) {
  let acc = 0, n = 0, strikes = 0, cool = 0, long = 0;
  return (ms) => {
    // one very long frame is a hiccup (a level being built, a tab coming back); several in a row are a device
    // that cannot keep up at all, and it needs the help most
    long = ms > 250 ? long + 1 : 0;
    if (document.hidden || !active()) { acc = n = long = 0; return; }
    if (long && long < 4) { acc = n = 0; return; }
    ms = Math.min(ms, 1000);
    if (cool > 0) { cool -= ms; return; }
    acc += ms; n++;
    if (acc < windowSec * 1000) return;
    const avg = acc / n;
    acc = n = 0;
    if (avg > slowMs) { if (++strikes >= 2) { strikes = 0; cool = 4000; onSlow(avg); } }
    else strikes = 0;
  };
}
