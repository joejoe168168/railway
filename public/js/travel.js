// Train travel model, shared by the browser (world.js drives every train with it) and the room server
// (rooms.js uses it to decide the earliest moment a winning run can reach the station).
//
// The train moves in fixed steps of TRAVEL_STEP seconds. Each step it speeds up by ACC (capped at VMAX)
// and, when it must stop at a known point, brakes so it can stop there at DEC (plus a small creep so it
// always gets there). Distances are in world units: a tile is TILE_LEN long (models.js CELL), a curve is
// a quarter circle through the tile (radius TILE_LEN / 2). The same arithmetic in the same order runs in
// the browser and on the server, so both count the same number of steps for a route.

export const TILE_LEN = 2; // = models.js CELL
export const TRAIN_VMAX = 3.2; // world units / s at speed 1 (online play is always speed 1)
export const TRAIN_ACC = 2.6;
export const TRAIN_DEC = 3.0;
export const TRAIN_CREEP = 0.05; // braking never quite stops the train before the stop point
export const STEPS_PER_SEC = 120;
export const TRAVEL_STEP = 1 / STEPS_PER_SEC; // seconds per simulation step
export const ROUTE_START = TILE_LEN / 2; // the train waits in the middle of the start tile
export const ROUTE_STOP_PAST = 0.1; // ... and stops just past the end of the station tile
const MAX_STEPS = 600000; // 5000 s: far beyond any route; a guard, never reached

/** Length of one tile of track entered on side a, left on side b (straight or quarter circle). */
export function tileLength(a, b) {
  return (a + 2) % 4 === b ? TILE_LEN : (Math.PI / 2) * (TILE_LEN / 2);
}

/**
 * Distance a winning train drives: from the middle of the start tile, through every simulated step
 * (level.js simulate().steps), through the station tile, to the stop point just past it.
 */
export function winRouteLength(steps) {
  let d = TILE_LEN - ROUTE_START; // rest of the start tile
  for (const s of steps) d += tileLength(s.a, s.b);
  return d + TILE_LEN + ROUTE_STOP_PAST; // the station tile and the stop point
}

/**
 * One fixed step for a train `t` ({ d, v }: distance driven, speed) heading for `dist`.
 * brake: slow down to stop at `dist` (station, buffer, rock, gap). k: speed multiplier (Turbo add-on).
 * Returns true once the train has reached `dist` (t.d is then exactly `dist`).
 */
export function stepTrain(t, dist, brake, k = 1) {
  let v = Math.min(TRAIN_VMAX * k, t.v + TRAIN_ACC * k * TRAVEL_STEP);
  if (brake) v = Math.min(v, Math.sqrt(2 * TRAIN_DEC * k * Math.max(0, dist - t.d)) + TRAIN_CREEP);
  t.v = v;
  t.d += v * TRAVEL_STEP;
  if (t.d >= dist) { t.d = dist; return true; }
  return false;
}

/** Number of steps a train starting at rest needs to drive `dist` and stop there. */
export function travelSteps(dist, k = 1) {
  if (!(dist > 0)) return 0;
  const t = { d: 0, v: 0 };
  let n = 0;
  while (n < MAX_STEPS) {
    n++;
    if (stepTrain(t, dist, true, k)) break;
  }
  return n;
}

/** Earliest time (whole ms, rounded up) after launch at which a train can complete `dist` at speed 1. */
export function travelMs(dist) {
  return Math.ceil((travelSteps(dist) * 1000) / STEPS_PER_SEC);
}

/** Earliest finish (ms after launch) for a winning run with these simulated steps. */
export const winTravelMs = (steps) => travelMs(winRouteLength(steps));
