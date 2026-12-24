// Signal Box: coloured trains roll out of a depot by themselves; tap the switches to send each one to its own station.
// The rules (maps, trains, timetable, score) are in signal-core.js; this file draws them and takes the taps.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Board, bareLevel } from '../world.js';
import { CELL, M, mat, trackGeoms, makeTrain, textSprite } from '../models.js';
import { addOutlines, bean, mergeParts } from '../fx.js';
import { quality } from '../quality.js';
import { DX, DY, opp, mulberry32 } from '../level.js';
import { t, addStrings } from '../i18n.js';
import zh from '../i18n/zh-signal.js';
import { SignalGame, COLORS, LIVES, WAGON, along, coinsFor } from './signal-core.js';

addStrings(zh);

const HOW = [
  '🚦 Tap a signal to switch the track. Trains follow the yellow arrow.',
  '🎨 Send every train to the station with its own colour and shape.',
  '❤️ A train at the wrong station costs a heart. A perfect stage mends one.',
  '🔥 Five trains home in a row start a streak: more coins!',
  '💨 Too easy? Tap the depot to call the next train early.',
];
const HOW_KEYS = '⌨️ Keys 1–9 flip the signals. Or choose one with ← → and press Enter.';
export let how = HOW; // in the player's language once a game is made (see create)
export const voice = false; // far too quick for spoken commands
export const padB = true;

// a new world every stage; after the last one they come round again at night
const WORLDS = ['meadow', 'autumn', 'snow', 'toy', 'candy', 'garden', 'desert', 'city', 'dino', 'reef', 'mountain', 'space'];
const LIVE = '#ffd21f', DARK = '#2c2a45';
// A signal in front of its track (free side south) is short and stands a little apart, or its arrow would hide the train.
const POST_TOP = (j) => (j.free === 2 ? 0.75 : 1.5), POST_AT = (j) => (j.free === 2 ? 1.12 : 0.86);
const HOME_DEPTH = 0.62; // cells behind a station's door where a car is out of sight

// ---------- shared pictures (made once, kept between games) ----------
const cache = new Map();
const once = (key, make) => { if (!cache.has(key)) cache.set(key, make()); return cache.get(key); };

function shapePath(c, shape, x, y, r) {
  c.beginPath();
  if (shape === 'circle') c.arc(x, y, r, 0, 7);
  else if (shape === 'square') c.roundRect(x - r * 0.86, y - r * 0.86, r * 1.72, r * 1.72, r * 0.22);
  else if (shape === 'diamond') { c.moveTo(x, y - r * 1.12); c.lineTo(x + r * 0.95, y); c.lineTo(x, y + r * 1.12); c.lineTo(x - r * 0.95, y); c.closePath(); }
  else if (shape === 'star') { for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, q = i % 2 ? r * 0.52 : r * 1.14; c.lineTo(x + Math.cos(a) * q, y + r * 0.06 + Math.sin(a) * q); } c.closePath(); }
  else if (shape === 'heart') { c.moveTo(x, y + r); c.bezierCurveTo(x - r * 1.75, y - r * 0.2, x - r * 0.75, y - r * 1.45, x, y - r * 0.42); c.bezierCurveTo(x + r * 0.75, y - r * 1.45, x + r * 1.75, y - r * 0.2, x, y + r); }
  else for (let i = 0; i < 5; i++) { const a = -Math.PI / 2 + (i * Math.PI * 2) / 5, px = x + Math.cos(a) * r * 0.6, py = y + Math.sin(a) * r * 0.6; c.moveTo(px + r * 0.47, py); c.arc(px, py, r * 0.47, 0, 7); }
}
function picture(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
/** The round sign of a colour: its shape, big, on white. Stations, trains and the depot all wear the same one. */
const badgeMat = (color) => once('badge' + color, () => new THREE.SpriteMaterial({ depthWrite: false, map: picture(160, (c, s) => {
  const { hex, shape } = COLORS[color];
  c.fillStyle = hex; c.beginPath(); c.arc(s / 2, s / 2, s * 0.49, 0, 7); c.fill();
  c.fillStyle = '#ffffff'; c.beginPath(); c.arc(s / 2, s / 2, s * 0.405, 0, 7); c.fill();
  c.fillStyle = hex; shapePath(c, shape, s / 2, s / 2, s * 0.27); c.fill();
  if (shape === 'flower') { c.fillStyle = '#ffd23f'; c.beginPath(); c.arc(s / 2, s / 2, s * 0.085, 0, 7); c.fill(); }
}) }));
const numberMat = (n) => once('no' + n, () => new THREE.SpriteMaterial({ depthWrite: false, map: picture(128, (c, s) => {
  c.fillStyle = DARK; c.beginPath(); c.arc(s / 2, s / 2, s * 0.48, 0, 7); c.fill();
  c.fillStyle = '#ffffff'; c.beginPath(); c.arc(s / 2, s / 2, s * 0.4, 0, 7); c.fill();
  c.fillStyle = DARK; c.font = `800 ${s * 0.6}px "Baloo 2", system-ui, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText(String(n), s / 2, s * 0.55);
}) }));
/** A label that floats up and fades: its texture is kept, the sprites are pooled (see floater). */
const label = (text, opts) => once('label' + text, () => { const s = textSprite(text, opts); return { map: s.material.map, w: s.scale.x, h: s.scale.y }; });

/** Every colour's train, built once: each car is a few merged meshes (a train is ~5 draw calls), copied for each new train. */
function trainModel(color, outlines) {
  return once(`train${color}${outlines}`, () => {
    const built = makeTrain(COLORS[color].hex, { merge: false });
    const cars = built.parts.slice(0, 2).map((car) => {
      const chimney = car.userData.chimney?.clone() || null;
      car.position.set(0, 0, 0); car.rotation.set(0, 0, 0);
      car.updateMatrixWorld(true);
      mergeParts(car, { uniform: true });
      if (outlines) addOutlines(car);
      const list = [];
      car.updateMatrixWorld(true);
      car.traverse((o) => { if (o.isMesh && o.layers.isEnabled(0)) list.push({ geo: o.geometry, mat: o.material, m: o.matrixWorld.clone(), cast: o.castShadow }); });
      return { list, chimney };
    });
    built.group.removeFromParent();
    return cars;
  });
}
function makeTrainCopy(color, outlines) {
  const model = trainModel(color, outlines);
  const group = new THREE.Group();
  const cars = model.map(({ list }) => {
    const car = new THREE.Group();
    for (const p of list) { const o = new THREE.Mesh(p.geo, p.mat); o.matrixAutoUpdate = false; o.matrix.copy(p.m); o.castShadow = p.cast; car.add(o); }
    group.add(car);
    return car;
  });
  const badge = new THREE.Sprite(badgeMat(color));
  badge.scale.setScalar(1.15);
  group.add(badge);
  return { group, cars, badge, color, chimney: model[0].chimney };
}

// ---------- buildings ----------
/** A round-roofed engine shed, its open door facing -x (the track comes in along x). */
function shed(hex, { wall = '#fff3da' } = {}) {
  const g = new THREE.Group(), R = 0.88, D = 1.66, H = 0.82;
  const add = (geo, m, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; g.add(o); return o; };
  const arch = (r, h) => { const s = new THREE.Shape(); s.moveTo(-r, 0); s.lineTo(-r, h); s.absarc(0, h, r, Math.PI, 0, true); s.lineTo(r, 0); s.closePath(); return s; };
  const slab = (r, h, d) => new THREE.ExtrudeGeometry(arch(r, h), { depth: d, bevelEnabled: false, curveSegments: 10 }).rotateY(Math.PI / 2);
  const roof = mat(hex), dark = mat(new THREE.Color(hex).multiplyScalar(0.72).getStyle()), white = mat(wall);
  add(slab(R, H, D), roof, -D / 2);
  for (const x of [-0.42, 0.12, 0.62]) add(slab(R + 0.05, H, 0.1), dark, x); // ribs over the roof
  add(slab(R + 0.07, H, 0.14), white, -D / 2 - 0.04); // the front wall
  add(slab(0.6, 0.86, 0.05), mat('#1d1a26', { roughness: 1 }), -D / 2 - 0.075); // the open door
  add(new THREE.BoxGeometry(1.9, 0.1, 2.0), mat('#cfc7b8'), 0.02, 0.05, 0); // floor
  for (const z of [-0.74, 0.74]) add(new THREE.SphereGeometry(0.1, 10, 8), mat('#fff3b0', { emissive: '#ffd25a', emissiveIntensity: 0.6 }), -D / 2 - 0.12, 1.02, z); // lamps
  for (const z of [-1, 1]) for (const x of [-0.15, 0.37]) add(new THREE.BoxGeometry(0.26, 0.3, 0.05), mat('#9fd8ff', { emissive: '#ffd27a', emissiveIntensity: 0.25 }), x, 0.55, z * (R + 0.01));
  mergeParts(g, { uniform: true });
  return g;
}

const arrowGeo = () => {
  const s = new THREE.Shape();
  s.moveTo(0.78, 0); s.lineTo(0.12, 0.56); s.lineTo(0.12, 0.23); s.lineTo(-0.66, 0.23); s.lineTo(-0.66, -0.23); s.lineTo(0.12, -0.23); s.lineTo(0.12, -0.56); s.closePath();
  return new THREE.ExtrudeGeometry(s, { depth: 0.14, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.05, bevelSegments: 1 }).rotateX(-Math.PI / 2);
};
const chevronGeo = () => {
  const s = new THREE.Shape();
  s.moveTo(0.2, 0); s.lineTo(-0.02, 0.3); s.lineTo(-0.2, 0.3); s.lineTo(0.02, 0); s.lineTo(-0.2, -0.3); s.lineTo(-0.02, -0.3); s.closePath();
  return new THREE.ShapeGeometry(s).rotateX(-Math.PI / 2);
};

/** World position and heading of a point on a tile (t from 0 to 1, may run over the ends of a straight one). */
function onTile(board, seg, t, out) {
  const half = CELL / 2, { a, b } = seg;
  const ox = (seg.x - (board.level.w - 1) / 2) * CELL, oz = (seg.y - (board.level.h - 1) / 2) * CELL;
  if ((a + 2) % 4 === b) {
    out.x = ox + DX[b] * half * (2 * t - 1);
    out.z = oz + DY[b] * half * (2 * t - 1);
    out.yaw = -b * Math.PI / 2 + Math.PI / 2;
    return out;
  }
  // a quarter circle round the corner between sides a and b
  const cx = (DX[a] + DX[b]) * half, cz = (DY[a] + DY[b]) * half;
  const from = Math.atan2(-DY[b], -DX[b]), left = (a + 1) % 4 === b; // the circle's middle lies on side b's end
  const ang = from + (left ? -1 : 1) * t * Math.PI / 2;
  out.x = ox + cx + Math.cos(ang) * half;
  out.z = oz + cz + Math.sin(ang) * half;
  out.yaw = -(ang + (left ? -1 : 1) * Math.PI / 2);
  return out;
}

export function create(ctx, opts = {}) {
  how = [...HOW, ...(matchMedia('(hover: hover)').matches ? [HOW_KEYS] : [])].map((l) => t(l));
  const upright = () => window.innerHeight > window.innerWidth * 1.05;
  const core = new SignalGame({ seed: opts.seed ?? Math.floor(Math.random() * 2 ** 31), portrait: upright(), stage: opts.stage || 1 });
  const beginner = (ctx.data.plays || 0) < 3;
  const shown = new Map(); // core train → its model
  const spare = COLORS.map(() => []); // parked models by colour
  const spot = { x: 0, z: 0, yaw: 0 }, at = { seg: null, t: 0 }, m4 = new THREE.Matrix4(), v3 = new THREE.Vector3();
  let W = null; // everything drawn for this stage: the board, switches, stations, depot
  let chosen = -1; // the switch picked with the keyboard or gamepad
  let overIn = -1, chuff = 0;

  /**
   * Fill the screen with the part that matters: the grid and the depot, without most of the decorative rim (the host's own
   * framing keeps room for stations outside the grid, which this game does not have). Bigger switches for small fingers.
   */
  function frameClose(board, L) {
    const up = L.entry.dir === 0, all = board.trackExtent, near = { x: (L.w / 2 + (up ? 0.25 : 1)) * CELL, z: (L.h / 2 + (up ? 1 : 0.45)) * CELL }, frame = board.frame;
    board.frame = (aspect, o) => {
      board.trackExtent = near;
      const r = frame.call(board, aspect, { ...o, tight: false });
      board.trackExtent = all;
      if (board.sky2) board.placeMoon({ top: 0, bottom: 0, left: 0, right: 0, ...o }, Math.round(aspect * o.height), o.height, r.distance);
      return r;
    };
  }

  // ---------- building a stage ----------
  function buildStage() {
    const L = core.layout, stage = core.stage;
    const theme = WORLDS[(stage - 1) % WORLDS.length], tod = stage > WORLDS.length ? 'night' : 'day';
    const tiles = Array.from({ length: L.h }, () => Array(L.w).fill(null));
    const keep = [];
    for (const q of L.tiles.values()) {
      if (q.j < 0 && q.st < 0) tiles[q.y][q.x] = { type: 'track', a: q.in, b: q.out[0] };
      else keep.push({ x: q.x, y: q.y });
    }
    const e = L.entry, back = opp(e.dir), dx = e.x + DX[back], dy = e.y + DY[back];
    for (const k of [-1, 0, 1]) keep.push({ x: dx + DY[back] * k, y: dy + DX[back] * k });
    // nothing tall in front of a switch or a station (the camera looks from the south)
    for (const o of [...L.junctions, ...L.stations]) keep.push({ x: o.x, y: o.y + 1 });
    const board = new Board(bareLevel({ w: L.w, h: L.h, theme, tod, seed: core.seed % 100000 + stage, tiles, keepClear: keep, inside: 0.22, outside: 0.5 }));
    frameClose(board, L);
    const root = board.root, Q = quality.t, group = new THREE.Group();
    root.add(group);
    const pos = (x, y) => board.cellPos(x, y, new THREE.Vector3());

    // --- fixed parts: both branches of every switch, the depot's rails, a big round plate under each switch
    const bal = [], sle = [], rai = [], still = new THREE.Group();
    const lay = (x, y, a, b) => { const g = trackGeoms(a, b), p = pos(x, y); bal.push(g.ballast.clone().translate(p.x, 0, p.z)); sle.push(g.sleepers.clone().translate(p.x, 0, p.z)); rai.push(g.rails.clone().translate(p.x, 0, p.z)); };
    lay(dx, dy, back, e.dir);
    for (const s of L.stations) lay(s.x, s.y, opp(s.dir), s.dir);
    for (const j of L.junctions) {
      for (const o of j.outs) lay(j.x, j.y, j.in, o);
      const p = pos(j.x, j.y);
      const plate = (r, h, c) => { const o = new THREE.Mesh(new THREE.CylinderGeometry(r, r + 0.04, h, 32), mat(c)); o.position.set(p.x, h / 2, p.z); o.receiveShadow = true; still.add(o); };
      plate(1.13, 0.05, DARK); plate(1.04, 0.075, '#ffffff');
      // the post of the signal stands on the side without rails
      const px = p.x + DX[j.free] * 0.86, pz = p.z + DY[j.free] * POST_AT(j), top = POST_TOP(j);
      const part = (geo, c, y) => { const o = new THREE.Mesh(geo, mat(c)); o.position.set(px, y, pz); o.castShadow = true; still.add(o); };
      part(new THREE.CylinderGeometry(0.24, 0.3, 0.2, 12), DARK, 0.1);
      part(new THREE.CylinderGeometry(0.08, 0.1, top - 0.2, 8), '#ffffff', top / 2);
      part(new THREE.CylinderGeometry(0.105, 0.105, 0.22, 8), '#ef3b36', top * 0.45);
      part(new THREE.CylinderGeometry(0.2, 0.2, 0.1, 12), DARK, top - 0.1);
    }
    for (const [list, m] of [[bal, M.ballast()], [sle, M.sleeper()], [rai, M.rail()]]) { const o = new THREE.Mesh(mergeGeometries(list), m); o.receiveShadow = true; group.add(o); }
    mergeParts(still, { uniform: true });
    if (Q.outlines) addOutlines(still);
    group.add(still);

    // --- switches: the chosen branch lies on a bright yellow bed and the big arrow points along it
    const bed = mat(LIVE, { emissive: LIVE, emissiveIntensity: 0.55, roughness: 0.6 });
    const tie = mat('#fff7d6', { emissive: '#fff7d6', emissiveIntensity: 0.25 });
    const arrowM = mat(LIVE, { emissive: '#ff9d00', emissiveIntensity: 0.35, roughness: 0.5 });
    const arrow = arrowGeo();
    const switches = L.junctions.map((j, i) => {
      const p = pos(j.x, j.y);
      const beds = j.outs.map((o) => {
        const parts = [trackGeoms(j.in, o).ballast.clone().translate(p.x, 0, p.z)], ties = [trackGeoms(j.in, o).sleepers.clone().translate(p.x, 0, p.z)];
        const n = L.tiles.get((j.x + DX[o]) + ',' + (j.y + DY[o])); // and one tile further, to show where it leads
        if (n?.st < 0 && n.j < 0) { const q = pos(n.x, n.y); parts.push(trackGeoms(n.in, n.out[0]).ballast.clone().translate(q.x, 0, q.z)); ties.push(trackGeoms(n.in, n.out[0]).sleepers.clone().translate(q.x, 0, q.z)); }
        const mesh = new THREE.Mesh(mergeGeometries(parts), bed);
        mesh.add(new THREE.Mesh(mergeGeometries(ties), tie));
        mesh.position.y = 0.012;
        mesh.receiveShadow = true;
        group.add(mesh);
        return mesh;
      });
      const head = new THREE.Mesh(arrow, arrowM);
      head.position.set(p.x + DX[j.free] * 0.86, POST_TOP(j), p.z + DY[j.free] * POST_AT(j));
      head.castShadow = true;
      if (Q.outlines) addOutlines(head);
      const no = new THREE.Sprite(numberMat(i + 1));
      no.scale.setScalar(0.72);
      no.position.set(head.position.x, head.position.y + (j.free === 2 ? 0.45 : 0.8), head.position.z);
      group.add(head, no);
      const yaw = (b) => Math.PI / 2 - j.outs[b] * Math.PI / 2;
      return { j, p, beds, head, no, yaw, turn: yaw(core.switches[i]), pop: 0 };
    });
    // little chevrons run along every live branch: one instanced mesh
    const chev = new THREE.InstancedMesh(once('chev', chevronGeo), once('chevM', () => new THREE.MeshBasicMaterial({ color: '#ff7a00', side: THREE.DoubleSide })), switches.length * 3);
    chev.frustumCulled = false;
    group.add(chev);

    // --- stations
    const rnd = mulberry32(core.seed + stage);
    const stations = L.stations.map((s) => {
      const { hex } = COLORS[s.color], p = pos(s.x, s.y);
      const house = new THREE.Group();
      house.add(shed(hex));
      if (Q.outlines) addOutlines(house);
      house.position.copy(p);
      house.rotation.y = Math.PI / 2 - s.dir * Math.PI / 2;
      group.add(house);
      const sign = new THREE.Sprite(badgeMat(s.color));
      sign.position.set(p.x, 2.7, p.z);
      group.add(sign);
      // passengers wait in front of the door, on the sides the track does not come from (no caps: seen from above
      // a cap hides the station's colour)
      const from = L.tiles.get((s.x - DX[s.dir]) + ',' + (s.y - DY[s.dir])), folk = [];
      for (const side of [(s.dir + 1) % 4, (s.dir + 3) % 4]) {
        if (from.in === side || from.out.includes(side) || (Q.name === 'low' && folk.length)) continue;
        const b = bean(rnd(), { color: hex, hat: folk.length ? 'bow' : 'none', scale: 1.5, merge: true });
        b.position.set(p.x - DX[s.dir] * 1.2 + DX[side] * 0.84, 0, p.z - DY[s.dir] * 1.2 + DY[side] * 0.84);
        b.rotation.y = (rnd() - 0.5) * 0.7; // facing the camera
        if (Q.outlines) addOutlines(b, { minSize: 0.2 });
        group.add(b);
        folk.push(b);
      }
      return { p, house, sign, folk, mood: 'idle', moodFor: 0, pop: 0, flop: 0 };
    });
    board.animators.push((time, dt) => { for (const s of stations) for (const b of s.folk) b.userData.anim(time, dt, s.mood); });

    // --- the depot, with the next trains in a bubble over its roof
    const dp = pos(dx, dy), depot = new THREE.Group();
    depot.add(shed('#5b6b8c', { wall: '#e9edf5' }));
    if (Q.outlines) addOutlines(depot);
    depot.position.copy(dp);
    depot.rotation.y = Math.PI / 2 - e.dir * Math.PI / 2 + Math.PI;
    group.add(depot);
    const bubble = new THREE.Sprite(once('bubble', () => new THREE.SpriteMaterial({ depthWrite: false, map: picture(256, (c) => {
      c.fillStyle = DARK; c.beginPath(); c.roundRect(4, 72, 248, 112, 56); c.fill();
      c.fillStyle = '#ffffff'; c.beginPath(); c.roundRect(13, 81, 230, 94, 47); c.fill();
    }) })));
    bubble.scale.setScalar(3.1);
    // over the roof, or beside the shed when the trains leave up the screen and would hide behind it
    const bp = e.dir === 0 ? { x: dp.x + (e.x < L.w / 2 ? 2.7 : -2.7), y: 0.9 } : { x: dp.x, y: 2.75 };
    bubble.position.set(bp.x, bp.y, dp.z);
    bubble.renderOrder = 2;
    const next = [0, 1, 2].map((i) => { const s = new THREE.Sprite(badgeMat(0)); s.renderOrder = 3; s.position.set(bp.x + [-0.88, 0.16, 0.92][i], bp.y, dp.z); s.userData.size = [1.0, 0.76, 0.6][i]; group.add(s); return s; });
    group.add(bubble);

    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.24, 0.09, 8, 40).rotateX(Math.PI / 2), once('ringM', () => new THREE.MeshBasicMaterial({ color: '#19c2ff' })));
    ring.visible = false;
    const hand = once('hand', () => textSprite('👆', { bg: '#ffffff', border: '#19c2ff', radius: 50, pad: 14, size: 2.6 }));
    hand.material.depthTest = false; // never lost behind the arrow it points at
    hand.renderOrder = 4;
    hand.visible = false;
    const floats = Array.from({ length: 6 }, () => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ depthWrite: false, depthTest: false, transparent: true })); s.visible = false; s.renderOrder = 5; group.add(s); return { s, k: 1 }; });
    group.add(ring, hand);
    return { board, group, switches, chev, stations, depot, dp, bp, next, bubble, ring, hand, floats, depotPop: 0 };
  }

  /** A word or sign that pops up over the board and floats away. */
  function float(text, x, y, z, o = {}) {
    const f = W.floats.find((q) => q.k >= 1);
    if (!f) return;
    const l = label(text, { bg: null, ...o });
    f.s.material.map = l.map;
    f.s.material.needsUpdate = true;
    Object.assign(f, { k: 0, x, y, z, w: l.w, h: l.h });
  }

  function park(train) {
    const m = shown.get(train);
    if (!m) return;
    shown.delete(train);
    m.group.removeFromParent();
    spare[m.color].push(m);
  }
  /** Free what this stage made for itself (the host disposes the board and its geometry). */
  function clear() {
    if (!W) return;
    W.chev.dispose();
    for (const f of W.floats) f.s.material.dispose();
  }
  function showStage(first) {
    for (const tr of [...shown.keys()]) park(tr); // off the old board first, so its dispose() leaves them alone
    clear();
    W = buildStage();
    if (chosen >= core.switches.length) chosen = 0;
    if (!first) ctx.setBoard(W.board);
    draw(0);
  }

  // ---------- drawing a frame ----------
  function drawTrain(tr, dt) {
    let m = shown.get(tr);
    if (!m) {
      m = spare[tr.color].pop() || makeTrainCopy(tr.color, quality.t.outlines);
      m.smoked = false;
      shown.set(tr, m);
      W.group.add(m.group);
    }
    let back = 0, size = 1, lift = 0;
    if (tr.state === 'bump') {
      // bounce off the wrong door, look sorry for a moment, then vanish in a puff
      const k = 1 - Math.max(0, tr.wait) / 1.15;
      back = Math.sin(Math.min(1, k * 2.6) * Math.PI) * 0.22;
      lift = Math.sin(Math.min(1, k * 2.6) * Math.PI) * 0.2;
      size = k < 0.55 ? 1 : Math.max(0.01, 1 - (k - 0.55) / 0.2);
      if (k > 0.55 && !m.smoked) { m.smoked = true; for (const c of m.cars) for (let i = 0; i < 4; i++) W.board.puff(c.position.x, 0.4 + i * 0.15, c.position.z, 0.7, '#e8e6ee', true); }
    }
    const inside = tr.door !== undefined && tr.state === 'home' ? tr.door + HOME_DEPTH : Infinity;
    for (let i = 0; i < 2; i++) {
      const c = m.cars[i], s = tr.s - i * WAGON;
      c.visible = s > 0.3 && s < inside && size > 0.02;
      if (!c.visible) continue;
      along(tr, i * WAGON + back, at);
      onTile(W.board, at.seg, at.t, spot);
      c.position.set(spot.x, 0.12 + (i ? 0 : lift), spot.z);
      c.rotation.y = spot.yaw;
      c.scale.setScalar(size);
      if (!i) { c.rotation.z = lift * 1.2; m.badge.position.set(spot.x, 2.02 + lift, spot.z); }
      else if (!m.cars[0].visible) m.badge.position.set(spot.x, 2.02, spot.z);
    }
    m.badge.visible = (m.cars[0].visible && tr.s > 0.75) || m.cars[1].visible;
    // a train that took a wrong turn hangs its head: its sign wobbles
    m.badge.material.rotation = 0;
    m.badge.scale.setScalar(1.15 * size * (tr.lost ? 0.86 + Math.sin(W.board.time * 14) * 0.08 : 1));
    if (dt && tr.state === 'rolling' && m.chimney && m.cars[0].visible) {
      m.puff = (m.puff || 0) + dt * core.rules.speed;
      if (m.puff > (quality.tier === 'low' ? 1.1 : 0.6)) { m.puff = 0; v3.copy(m.chimney).applyMatrix4(m.cars[0].matrixWorld); W.board.puff(v3.x, v3.y, v3.z, 0.42, tr.lost ? '#8d8a99' : '#ffffff'); }
    }
  }

  function draw(dt) {
    const time = W.board.time;
    for (const tr of core.trains) drawTrain(tr, dt);
    for (const tr of shown.keys()) if (tr.state === 'gone' || !core.trains.includes(tr)) park(tr);

    let k = 0;
    W.switches.forEach((s, i) => {
      const b = core.switches[i], goal = s.yaw(b);
      let d = goal - s.turn;
      d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2;
      s.turn += d * Math.min(1, dt * 16 || 1);
      s.pop = Math.max(0, s.pop - dt * 3.2);
      s.head.rotation.y = s.turn;
      s.head.scale.setScalar(1.3 + Math.sin(s.pop * Math.PI) * 0.5);
      s.no.scale.setScalar(0.72 * (1 + Math.sin(s.pop * Math.PI) * 0.3));
      s.beds[0].visible = b === 0;
      s.beds[1].visible = b === 1;
      const seg = { x: s.j.x, y: s.j.y, a: s.j.in, b: s.j.outs[b] };
      for (let c = 0; c < 3; c++) {
        onTile(W.board, seg, (time * 0.9 + c / 3) % 1, spot);
        W.chev.setMatrixAt(k++, m4.makeRotationY(spot.yaw).setPosition(spot.x, 0.29, spot.z));
      }
    });
    W.chev.instanceMatrix.needsUpdate = true;

    for (const s of W.stations) {
      s.pop = Math.max(0, s.pop - dt * 1.9);
      s.flop = Math.max(0, s.flop - dt * 1.6);
      if (s.moodFor > 0 && (s.moodFor -= dt) <= 0) s.mood = 'idle';
      const b = Math.sin(s.pop * Math.PI * 3) * s.pop * 0.16;
      s.house.scale.set(1 - b, 1 + b * 1.4, 1 - b);
      s.sign.scale.setScalar(1.75 * (1 + b * 2));
      s.sign.position.y = 2.7 + Math.sin(time * 2 + s.p.x) * 0.06 + b;
      s.sign.position.x = s.p.x + Math.sin(s.flop * Math.PI * 6) * s.flop * 0.3; // shakes its head at a wrong train
    }
    // the depot's bubble: the next train swells just before it leaves
    W.depotPop = Math.max(0, W.depotPop - dt * 2.5);
    const soon = core.phase === 'play' && core.queue.length ? Math.max(0, 1 - core.wait / 0.7) : 0;
    W.next.forEach((s, i) => {
      s.visible = i < core.queue.length;
      if (!s.visible) return;
      s.material = badgeMat(core.queue[i]);
      s.scale.setScalar(s.userData.size * (i ? 1 : 1 + soon * 0.28 + Math.sin(W.depotPop * Math.PI) * 0.3));
    });
    W.bubble.visible = core.queue.length > 0;
    const sq = Math.sin(W.depotPop * Math.PI) * 0.1;
    W.depot.scale.set(1 + sq, 1 - sq, 1 + sq);

    W.ring.visible = chosen >= 0;
    if (chosen >= 0) { const p = W.switches[chosen].p; W.ring.position.set(p.x, 0.12, p.z); W.ring.scale.setScalar(1 + Math.sin(time * 6) * 0.04); }
    drawHand(time);
    for (const f of W.floats) {
      if (f.k >= 1) continue;
      f.k += dt / 1.1;
      f.s.visible = f.k < 1;
      const pop = Math.min(1, f.k * 6);
      f.s.position.set(f.x, f.y + f.k * 1.5, f.z);
      f.s.scale.set(f.w * pop, f.h * pop, 1);
      f.s.material.opacity = Math.min(1, (1 - f.k) * 2.5);
    }
  }

  /** The first games start with a helping hand over a switch that is still wrong for the next train. */
  function drawHand(time) {
    let help = null;
    if (beginner && core.stage === 1 && core.phase === 'play' && core.delivered < 6) {
      core.switches.forEach((b, i) => { const w = core.wanted(i); if (w && w.b !== b) help = W.switches[i]; });
    }
    W.hand.visible = !!help;
    if (help) W.hand.position.set(help.head.position.x, 0.5 - Math.abs(Math.sin(time * 5)) * 0.35, help.head.position.z + 1.2);
  }

  function hud() {
    // a phone's top bar has room for about ten characters: short chips there, and the streak bonus joins the score
    const w = window.innerWidth, small = w < 620, bonus = core.mult > 1;
    const icons = core.queue.slice(0, small ? (w < 350 ? 0 : bonus || w < 380 ? 1 : 2) : 4).map((c) => COLORS[c].icon).join('');
    ctx.title(small ? String(core.stage) : t('Stage {n}', { n: core.stage }));
    const chips = [];
    if (icons) chips.push({ id: 'next', text: (small ? '▸' : t('Next') + ' ') + icons, title: t('Next trains') });
    if (bonus && !small) chips.push({ id: 'mult', text: `🔥×${core.mult}`, title: t('Streak bonus') });
    chips.push({ id: 'score', text: small ? `${bonus ? '🔥' : '🚂'}${core.delivered}${bonus ? ` ×${core.mult}` : ''}` : `🚂 ${core.delivered}`, title: t('Trains home') });
    chips.push({ id: 'lives', text: small ? `❤️${core.lives}` : '❤️'.repeat(core.lives) + '🤍'.repeat(LIVES - core.lives), title: t('Hearts'), cls: core.lives === 1 ? 'bad' : '' });
    ctx.hud(chips);
  }

  // ---------- what the rules tell us ----------
  const on = {
    stage() {
      const c = COLORS[core.rules.stations - 1], fresh = core.stage > 1 && core.stage <= 5;
      ctx.toast(t('Stage {n}', { n: core.stage }), core.stage === 1 ? t('Send each train to its own colour!') : fresh ? t('A new station: {icon}', { icon: c.icon }) : t('All stations, faster trains!'), '', { life: 1.7 });
    },
    go() { ctx.sfx.whistle(); },
    spawn({ train }) {
      W.depotPop = 1;
      if (core.stage < 3 || train.id % 4 === 1) ctx.sfx.whistle(); else ctx.sfx.chuff();
    },
    flip({ j }) {
      const s = W.switches[j];
      s.pop = 1;
      ctx.sfx.place();
      ctx.buzz(12);
      W.board.burstStars(s.head.position.x, s.head.position.y, s.head.position.z, 5, 0.4);
    },
    astray({ train }) {
      const m = shown.get(train);
      if (m) float('❗', m.cars[0].position.x, 2.6, m.cars[0].position.z, { size: 1.6 });
      ctx.sfx.undo();
    },
    home({ station, streak, mult }) {
      const s = W.stations[station];
      s.pop = 1; s.mood = 'cheer'; s.moodFor = 2.2;
      for (const b of s.folk) b.userData.jump();
      W.board.burstConfetti(s.p.x, s.p.z, 1.6, 34 + Math.min(30, streak * 2));
      ctx.sfx.ding();
      ctx.sfx.note(Math.min(5, (streak - 1) % 6)); // the streak climbs a little scale
      ctx.buzz(18);
      if (streak % 5 === 0) {
        W.board.burstStars(s.p.x, 2, s.p.z, 26, 1);
        ctx.sfx.roundWin();
        ctx.toast(t('{n} in a row!', { n: streak }) + ' 🔥', t('Streak bonus') + ` ×${mult}`, 'good', { life: 1.2 });
      } else float(mult > 1 ? `+1 ×${mult}` : '+1', s.p.x, 3.3, s.p.z, { fg: '#ffffff', bg: mult > 1 ? '#ff7a1a' : '#2fb36b', size: 1.7 });
    },
    wrong({ station, lives }) {
      const s = W.stations[station];
      s.flop = 1; s.mood = 'sad'; s.moodFor = 2.4;
      W.board.shake = 0.4;
      const p = W.stations[station].p;
      W.board.impact(p.x - DX[core.layout.stations[station].dir] * 1.1, p.z - DY[core.layout.stations[station].dir] * 1.1, 'gap');
      float('💔', p.x, 3.3, p.z, { size: 2.6 });
      ctx.sfx.error();
      ctx.buzz([60, 40, 60]);
      if (lives > 0) ctx.toast(t('Oops, wrong station!'), t('Match the colour and the shape'), 'bad', { life: 1.4 });
    },
    clear({ stage, perfect, heart }) {
      ctx.sfx.win();
      for (const s of W.stations) { s.mood = 'cheer'; s.moodFor = 9; s.pop = 1; W.board.burstConfetti(s.p.x, s.p.z, 1.6, 26); }
      if (W.board.theme.tod === 'night') W.board.fireworks(4); else W.board.rainbow();
      ctx.toast(t('Stage {n} clear!', { n: stage }) + ' 🎉', heart ? t('Perfect! A heart is mended') + ' ❤️' : perfect ? t('Perfect! Not one mistake') : t('Off to the next world…'), 'good', { life: 2.4 });
    },
    done() { core.nextStage(upright()); showStage(); },
    over() { for (const s of W.stations) { s.mood = 'sad'; s.moodFor = 99; } W.board.shake = 0.7; ctx.sfx.crash(); overIn = 1.6; },
  };
  function react() {
    let changed = false;
    // nextStage() (on.done) adds events of its own, so go on until there are none
    for (let list = core.drain(); list.length; list = core.drain()) for (const e of list) { on[e.type]?.(e); changed = true; }
    if (changed) hud();
  }

  function finish() {
    const good = core.delivered >= 8; // about the whole first stage
    ctx.over({
      title: good ? '🎉 ' + t('Great signalling!') : '🚦 ' + t('Good try!'), win: good, score: core.delivered, scoreLabel: t('trains home'), time: core.time, coins: coinsFor(core),
      lines: ['🚦 ' + t('Reached stage {n}', { n: core.stage }), '🔥 ' + t('Best streak: {n} in a row', { n: core.bestStreak })], again: '↺ ' + t('Play again'),
    });
  }

  // ---------- controls ----------
  const flip = (j) => { if (!core.flip(j)) return; react(); };
  const hurry = () => { if (core.hurry()) W.depotPop = 1; else { W.depotPop = Math.max(W.depotPop, 0.5); ctx.sfx.click(); } };
  /**
   * What a finger at ndc means: the nearest switch (its plate or its raised arrow) or the depot. Measured on screen, so tall
   * signs count where they are seen; everything within about a cell and at least a thumb's width is a hit.
   */
  function hit([nx, ny], rect) {
    const cam = W.board.camera, w = rect.w / 2, h = rect.h / 2;
    const dist = (x, y, z) => { v3.set(x, y, z).project(cam); return Math.hypot((v3.x - nx) * w, (v3.y - ny) * h); };
    v3.set(0, 0, 0).project(cam);
    const mx = v3.x, my = v3.y;
    v3.set(CELL, 0, 0).project(cam);
    const reach = Math.max(40, Math.hypot((v3.x - mx) * w, (v3.y - my) * h) * 1.1);
    let best = null, d = reach;
    W.switches.forEach((s, i) => { const q = Math.min(dist(s.p.x, 0.2, s.p.z), dist(s.head.position.x, s.head.position.y, s.head.position.z)); if (q < d) { d = q; best = i; } });
    const q = Math.min(dist(W.dp.x, 0.8, W.dp.z), dist(W.bp.x, W.bp.y, W.dp.z));
    return q < d ? 'depot' : best;
  }

  showStage(true);
  hud();
  const game = {
    board: W.board, core,
    get world() { return W; },
    frameOpts: { valign: 'middle' },
    start() { react(); hud(); },
    update(dt) {
      core.step(dt);
      react();
      draw(dt);
      if (overIn > 0 && (overIn -= dt) <= 0) finish();
    },
    pointer(type, p) {
      if (type !== 'down') return false;
      const c = hit(p.ndc, { w: window.innerWidth, h: window.innerHeight });
      chosen = -1; // fingers need no highlight
      if (c === 'depot') hurry(); else if (c !== null) flip(c);
      return true;
    },
    key(e) {
      const m = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
      if (!m || m[1] > core.switches.length) return false;
      if (!e.repeat) { chosen = m[1] - 1; flip(chosen); }
      return true;
    },
    action(a) {
      const n = core.switches.length;
      if (a === 'L' || a === 'R') { chosen = chosen < 0 ? (a === 'R' ? 0 : n - 1) : (chosen + (a === 'R' ? 1 : n - 1)) % n; ctx.sfx.tick(); }
      else if (a === 'GO' || a === 'S') { if (chosen < 0) chosen = 0; flip(chosen); }
      else if (a === 'UNDO' || a === 'B') hurry();
    },
    dispose() { for (const tr of [...shown.keys()]) park(tr); clear(); },
  };
  return game;
}
