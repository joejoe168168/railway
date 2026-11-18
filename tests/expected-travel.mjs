// Independent expectation for how long the browser train needs to drive a winning route.
// Written from the game's geometry and motion rules with literal numbers. It deliberately does NOT
// import public/js/travel.js (the production helper) or rooms.js, so a loosened production model
// (like the old 0.6 × max-speed bound) cannot make its own tests pass.
//
//   geometry (models.js CELL = 2, tileSampler; world.js buildRoute):
//     straight tile = 2 world units, curve = quarter circle of radius 1 = π/2.
//     The train waits in the middle of the start tile (1 unit of it left), drives every simulated step,
//     the whole station tile (2) and stops 0.1 past it.
//   motion (world.js updateRun, speed 1, online has no Turbo), fixed steps of 1/120 s:
//     v = min(3.2, v + 2.6 · step); braking for the stop: v = min(v, √(2 · 3 · remaining) + 0.05);
//     d += v · step. The finish is the first step that reaches the stop point.

const STEP = 1 / 120;

/** Route length (world units) of a winning run from level.js simulate().steps. */
export function expectedRouteLength(steps) {
  let d = 1; // rest of the start tile
  for (const s of steps) d += (s.a + 2) % 4 === s.b ? 2 : Math.PI / 2;
  return d + 2 + 0.1;
}

/** Steps of 1/120 s until the train reaches `dist` from rest. */
export function expectedSteps(dist) {
  let d = 0, v = 0, n = 0;
  for (;;) {
    n++;
    v = Math.min(3.2, v + 2.6 * STEP);
    v = Math.min(v, Math.sqrt(6 * Math.max(0, dist - d)) + 0.05);
    d += v * STEP;
    if (d >= dist) return n;
  }
}

/** Earliest legal finish in whole ms after the accepted launch (rounded up). */
export function expectedTravelMs(steps) {
  return Math.ceil((expectedSteps(expectedRouteLength(steps)) * 1000) / 120);
}

/**
 * The same motion in continuous time, integrated numerically (∫ dx / v(x)). Used as a sanity check that
 * the fixed-step model is a faithful drive and not a shortcut: the two agree to a couple of steps.
 */
export function continuousTravelMs(dist, n = 200000) {
  const dx = dist / n;
  let t = 0;
  for (let i = 0; i < n; i++) {
    const x = (i + 0.5) * dx;
    const v = Math.min(3.2, Math.sqrt(2 * 2.6 * x), Math.sqrt(6 * (dist - x)) + 0.05);
    t += dx / v;
  }
  return t * 1000;
}

/** The old, too-loose server bound (rooms.js before the fix): 0.6 × (1.1 + straight 1 / curve π/4) / 3.2. */
export function oldLooseMs(steps) {
  let dist = 1.1;
  for (const s of steps) dist += s.a === (s.b + 2) % 4 ? 1 : Math.PI / 4;
  return (dist / 3.2) * 1000 * 0.6;
}
