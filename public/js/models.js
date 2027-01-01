// Low-poly mesh factories: track pieces, scenery, stations and trains.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { t } from './i18n.js';
import { bean, mergeParts, disposeTree, shared, shiny, pebbly } from './fx.js';
import { EXTRA_SCENERY as SCENERY2 } from './scenery2.js';
import { EXTRA_SCENERY3 } from './scenery3.js';
import { EXTRA_SCENERY4, bigTopHill } from './scenery4.js';
import { rocketEngine, rocketCar, dragonEngine, dragonCar } from './engines2.js';

const EXTRA_SCENERY = { ...SCENERY2, ...EXTRA_SCENERY3, ...EXTRA_SCENERY4 };

export const CELL = 2;
const HALF = CELL / 2;
const GAUGE = 0.34; // half distance between rails

// ---------- materials ----------
const matCache = new Map();
export function mat(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  if (!matCache.has(key)) {
    matCache.set(key, shared(new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, flatShading: true, ...opts })));
  }
  return matCache.get(key);
}
let ballastM = null, railM = null;
export const M = {
  ballast: () => ballastM || (ballastM = pebbly(shared(new THREE.MeshStandardMaterial({ color: '#b3a59a', roughness: 1, flatShading: true })))),
  sleeper: () => mat('#8a5a36'),
  rail: () => railM || (railM = shiny(shared(new THREE.MeshStandardMaterial({ color: '#c3ccd6', metalness: 0.5, roughness: 0.35 })), 0.9)),
  dark: () => mat('#2b2b33'),
  gold: () => mat('#f2c14e', { metalness: 0.6, roughness: 0.35 }),
  white: () => mat('#ffffff'),
};

// ---------- track geometry ----------
const MID = [[0, -1], [1, 0], [0, 1], [-1, 0]];

/** Path through a tile from entry side a to exit side b, in tile-local x/z. */
export function tileSampler(a, b) {
  const ax = MID[a][0] * HALF, az = MID[a][1] * HALF;
  const bx = MID[b][0] * HALF, bz = MID[b][1] * HALF;
  if ((a + 2) % 4 === b) {
    return { len: CELL, at: (t) => ({ x: ax + (bx - ax) * t, z: az + (bz - az) * t }) };
  }
  const cx = ax + bx, cz = az + bz;
  const t0 = Math.atan2(az - cz, ax - cx);
  let d = Math.atan2(bz - cz, bx - cx) - t0;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return { len: Math.abs(d) * HALF, at: (t) => ({ x: cx + Math.cos(t0 + d * t) * HALF, z: cz + Math.sin(t0 + d * t) * HALF }) };
}

function tangentAt(at, t) {
  const e = 0.001;
  const p0 = at(Math.max(0, t - e)), p1 = at(Math.min(1, t + e));
  const dx = p1.x - p0.x, dz = p1.z - p0.z;
  const l = Math.hypot(dx, dz) || 1;
  return { x: dx / l, z: dz / l };
}

/** A strip swept along `at`, offset sideways, from height y0 to y1. */
function ribbon(at, offset, width, y0, y1, segs, tEnd = 1) {
  const pos = [], nor = [], idx = [];
  const strips = [
    (p, n) => [[p.x + n.x * (offset - width / 2), y1, p.z + n.z * (offset - width / 2)], [p.x + n.x * (offset + width / 2), y1, p.z + n.z * (offset + width / 2)], [0, 1, 0]],
    (p, n) => [[p.x + n.x * (offset - width / 2), y0, p.z + n.z * (offset - width / 2)], [p.x + n.x * (offset - width / 2), y1, p.z + n.z * (offset - width / 2)], [-n.x, 0, -n.z]],
    (p, n) => [[p.x + n.x * (offset + width / 2), y0, p.z + n.z * (offset + width / 2)], [p.x + n.x * (offset + width / 2), y1, p.z + n.z * (offset + width / 2)], [n.x, 0, n.z]],
  ];
  for (const strip of strips) {
    const base = pos.length / 3;
    for (let i = 0; i <= segs; i++) {
      const t = (i / segs) * tEnd;
      const p = at(t), tg = tangentAt(at, t);
      const n = { x: -tg.z, z: tg.x };
      const [v0, v1, nn] = strip(p, n);
      pos.push(...v0, ...v1);
      nor.push(...nn, ...nn);
      if (i < segs) {
        const k = base + i * 2;
        idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

const trackCache = new Map();
/** Geometries {ballast, sleepers, rails} for a tile connecting sides a and b. */
export function trackGeoms(a, b, tEnd = 1) {
  const key = `${Math.min(a, b)}${Math.max(a, b)}:${tEnd}`;
  if (trackCache.has(key)) return trackCache.get(key);
  const s = tileSampler(a, b);
  const curved = (a + 2) % 4 !== b;
  const segs = curved ? 14 : 1;
  const ballast = ribbon(s.at, 0, 1.25, 0, 0.07, segs, tEnd);
  const ballastTop = ribbon(s.at, 0, 0.95, 0.07, 0.1, segs, tEnd);
  const rails = mergeGeometries([
    ribbon(s.at, -GAUGE, 0.07, 0.16, 0.24, segs * 2, tEnd),
    ribbon(s.at, GAUGE, 0.07, 0.16, 0.24, segs * 2, tEnd),
  ]);
  const sl = [];
  const count = Math.max(2, Math.round((s.len * tEnd) / 0.36));
  for (let i = 0; i < count; i++) {
    const t = ((i + 0.5) / count) * tEnd;
    const p = s.at(t), tg = tangentAt(s.at, t);
    const g = new THREE.BoxGeometry(1.0, 0.07, 0.17);
    g.rotateY(Math.atan2(tg.x, tg.z));
    g.translate(p.x, 0.135, p.z);
    sl.push(g);
  }
  const res = { ballast: mergeGeometries([ballast, ballastTop]), sleepers: mergeGeometries(sl), rails };
  trackCache.set(key, res);
  return res;
}

/** A complete track piece as a Group (used for player-placed pieces). */
export function trackPiece(a, b, sleeperColor) {
  const g = trackGeoms(a, b);
  const grp = new THREE.Group();
  const add = (geo, m) => { const mesh = new THREE.Mesh(geo, m); mesh.castShadow = true; mesh.receiveShadow = true; grp.add(mesh); };
  if (sleeperColor) {
    const c = new THREE.Color(sleeperColor);
    add(g.ballast, mat(c.clone().lerp(new THREE.Color('#ffffff'), 0.55).getStyle(), { emissive: sleeperColor, emissiveIntensity: 0.12 }));
    add(g.sleepers, mat(c.clone().multiplyScalar(0.8).getStyle()));
  } else {
    add(g.ballast, M.ballast());
    add(g.sleepers, M.sleeper());
  }
  add(g.rails, M.rail());
  return grp;
}

export function bufferStop() {
  const g = new THREE.Group();
  const red = mat('#d63c32'), white = M.white();
  const beam = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.2, 0.14), red);
  beam.position.set(0, 0.5, 0);
  g.add(beam);
  for (const s of [-1, 1]) {
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.21, 0.15), white);
    stripe.position.set(s * 0.22, 0.5, 0);
    g.add(stripe);
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.5, 0.1), M.dark());
    post.position.set(s * 0.38, 0.25, 0.12);
    post.rotation.x = -0.35;
    g.add(post);
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.12, 8), mat('#333'));
    pad.rotation.x = Math.PI / 2;
    pad.position.set(s * 0.3, 0.5, -0.12);
    g.add(pad);
  }
  g.traverse((o) => { o.castShadow = true; });
  return g;
}

// ---------- scenery ----------
const ico = (r, d = 0) => new THREE.IcosahedronGeometry(r, d);
function mesh(geo, m, x = 0, y = 0, z = 0) {
  const o = new THREE.Mesh(geo, m);
  o.position.set(x, y, z);
  o.castShadow = true;
  o.receiveShadow = true;
  return o;
}

function tree(colors, rnd) {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(0.08, 0.12, 0.6, 6), mat('#7b4a2a'), 0, 0.3, 0));
  const c = colors;
  g.add(mesh(ico(0.42, 1), mat(c[0]), 0, 0.85, 0));
  g.add(mesh(ico(0.3, 1), mat(c[1 % c.length]), 0.22, 1.05, 0.1));
  g.add(mesh(ico(0.28, 1), mat(c[2 % c.length]), -0.18, 1.12, -0.12));
  g.userData.sway = 0.5 + rnd;
  return g;
}

function pine(snowy, rnd) {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(0.07, 0.1, 0.4, 6), mat('#6b4226'), 0, 0.2, 0));
  const greens = ['#2f7a4b', '#378a55', '#2a6d44'];
  for (let i = 0; i < 3; i++) {
    const r = 0.55 - i * 0.13, y = 0.55 + i * 0.36;
    g.add(mesh(new THREE.ConeGeometry(r, 0.6, 7), mat(greens[i]), 0, y, 0));
    if (snowy) g.add(mesh(new THREE.ConeGeometry(r * 0.62, 0.26, 7), mat('#f4f8ff'), 0, y + 0.19, 0));
  }
  g.userData.sway = 0.4 + rnd;
  return g;
}

function bush(colors) {
  const g = new THREE.Group();
  g.add(mesh(ico(0.28, 1), mat(colors[0]), 0, 0.18, 0));
  g.add(mesh(ico(0.22, 1), mat(colors[1]), 0.25, 0.14, 0.08));
  g.add(mesh(ico(0.2, 1), mat(colors[0]), -0.22, 0.12, -0.05));
  return g;
}

function flowers(rnd) {
  const g = new THREE.Group();
  const cols = ['#ff6b9a', '#ffd23f', '#ffffff', '#b07cff', '#ff8c42'];
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4 + rnd * 6, r = 0.15 + (i % 3) * 0.2;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    g.add(mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.2, 4), mat('#3f8f3a'), x, 0.1, z));
    g.add(mesh(ico(0.07, 0), mat(cols[(i + Math.floor(rnd * 5)) % cols.length]), x, 0.22, z));
  }
  return g;
}

function house(theme, rnd) {
  const g = new THREE.Group();
  const wallCols = theme === 'desert' ? ['#e9c89b', '#dcb487'] : theme === 'candy' ? ['#ffd1e8', '#d6f5e8', '#fff1c9'] : ['#fff3d6', '#f6e1c3', '#ffe6e0', '#e3f0ff'];
  const roofCols = theme === 'snow' ? ['#f7fbff'] : theme === 'desert' ? ['#c97b4a'] : theme === 'candy' ? ['#7b4a35', '#ff5fa2', '#ffffff'] : ['#d9483b', '#3f6fd8', '#2d9a6b', '#8a4fc9'];
  const wall = mat(wallCols[Math.floor(rnd * wallCols.length)]);
  const roof = mat(roofCols[Math.floor(rnd * 7) % roofCols.length]);
  g.add(mesh(new THREE.BoxGeometry(0.9, 0.6, 0.7), wall, 0, 0.3, 0));
  if (theme === 'desert') {
    g.add(mesh(new THREE.BoxGeometry(0.96, 0.08, 0.76), roof, 0, 0.64, 0));
  } else {
    const rg = new THREE.CylinderGeometry(0.5, 0.5, 1.0, 3, 1).rotateX(-Math.PI / 2).rotateY(Math.PI / 2);
    rg.scale(1, 0.75, 1);
    g.add(mesh(rg, roof, 0, 0.78, 0));
    g.add(mesh(new THREE.BoxGeometry(0.12, 0.3, 0.12), mat('#8b5a3c'), 0.25, 1.0, -0.1));
  }
  const trim = mat(theme === 'candy' ? '#ff8fc8' : '#fffdf6'), glass = mat('#9fd8ff', { emissive: '#ffd27a', emissiveIntensity: 0.15 });
  // door with a frame, a brass knob and a stone step
  g.add(mesh(new THREE.BoxGeometry(0.24, 0.34, 0.015), trim, 0, 0.17, 0.352));
  g.add(mesh(new THREE.BoxGeometry(0.18, 0.3, 0.02), mat('#7a4a2b'), 0, 0.15, 0.36));
  g.add(mesh(new THREE.SphereGeometry(0.018, 6, 4), mat('#f2c14e', { metalness: 0.5, roughness: 0.35 }), 0.055, 0.15, 0.375));
  g.add(mesh(new THREE.BoxGeometry(0.3, 0.04, 0.1), mat('#b9b2a6'), 0, 0.02, 0.4));
  // framed windows with a cross, and a little flower box (not in snow or sand)
  const win = (x, y, z, ry) => {
    const w = new THREE.Group();
    w.position.set(x, y, z);
    w.rotation.y = ry;
    w.add(mesh(new THREE.BoxGeometry(0.2, 0.18, 0.012), trim, 0, 0, -0.004));
    w.add(mesh(new THREE.BoxGeometry(0.16, 0.14, 0.02), glass, 0, 0, 0));
    w.add(mesh(new THREE.BoxGeometry(0.018, 0.14, 0.03), trim, 0, 0, 0.002));
    w.add(mesh(new THREE.BoxGeometry(0.16, 0.018, 0.03), trim, 0, 0, 0.002));
    if (theme !== 'snow' && theme !== 'desert') {
      w.add(mesh(new THREE.BoxGeometry(0.2, 0.05, 0.06), mat('#8b5a3c'), 0, -0.11, 0.03));
      for (let i = 0; i < 3; i++) w.add(mesh(ico(0.028, 0), mat(['#ff6b9a', '#ffd23f', '#ff8c42'][(i + Math.floor(rnd * 3)) % 3]), (i - 1) * 0.06, -0.07, 0.035));
    }
    g.add(w);
  };
  for (const s of [-1, 1]) win(s * 0.27, 0.36, 0.36, 0);
  for (const s of [-1, 1]) win(s * 0.455, 0.34, 0, s * Math.PI / 2);
  if (theme !== 'desert') g.add(mesh(new THREE.BoxGeometry(1.04, 0.06, 0.07), mat(new THREE.Color(roof.color).multiplyScalar(0.7).getStyle()), 0, 1.14, 0)); // ridge along the roof
  return g;
}

function rock(theme, rnd) {
  const g = new THREE.Group();
  const col = { desert: '#c98a5a', snow: '#9aa6b2', quarry: '#a8a196', volcano: '#4a3f3c', mountain: '#8b9096', candy: '#7b4a35', reef: '#7d8e99', space: '#8f86ab', garden: '#9a9086', toy: '#b9a3e3', fair: '#8d86a8', harbour: '#aab4c0', spooky: '#8b83a8', dino: '#8a7a5e' }[theme] || '#9a9a9a';
  const a = mesh(new THREE.DodecahedronGeometry(0.32, 0), mat(col), 0, 0.2, 0);
  a.scale.set(1.2, 0.8, 1);
  a.rotation.set(rnd, rnd * 3, 0);
  g.add(a);
  g.add(mesh(new THREE.DodecahedronGeometry(0.18, 0), mat(col), 0.32, 0.1, 0.12));
  if (theme === 'snow') { const s = mesh(new THREE.DodecahedronGeometry(0.22, 0), mat('#f4f8ff'), 0, 0.38, 0); s.scale.set(1.3, 0.35, 1.1); g.add(s); }
  return g;
}

function pond(theme, rnd) {
  const g = new THREE.Group();
  const frozen = theme === 'snow';
  const lava = theme === 'volcano';
  const candy = theme === 'candy';
  const rim = mesh(new THREE.CylinderGeometry(0.82, 0.86, 0.04, 14), mat(theme === 'desert' ? '#e2c48a' : frozen ? '#e6eef7' : candy ? '#ffffff' : '#b5a27a'), 0, 0.02, 0);
  g.add(rim);
  const water = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 0.05, 20), lava
    ? new THREE.MeshStandardMaterial({ color: '#ff5a1f', emissive: '#ff3d00', emissiveIntensity: 0.9, roughness: 0.6 })
    : new THREE.MeshStandardMaterial({ color: frozen ? '#bfe3f5' : candy ? '#ff8cc6' : '#3fa9e0', roughness: frozen ? 0.2 : 0.05, metalness: 0.1, transparent: true, opacity: 0.9 }));
  water.position.y = 0.04;
  water.receiveShadow = true;
  g.add(water);
  g.userData.water = water;
  if (!frozen && !lava && !candy) {
    for (let i = 0; i < 3; i++) {
      const pad = mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.01, 8, 1, false, 0, Math.PI * 1.7), mat('#4caf50'), Math.cos(i * 2 + rnd) * 0.4, 0.075, Math.sin(i * 2 + rnd) * 0.4);
      g.add(pad);
    }
    if (theme === 'desert') g.add(palm(rnd).translateX(0.75).translateZ(-0.3));
  }
  return g;
}

function windmill() {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(0.22, 0.36, 1.3, 8), mat('#f2ebe0'), 0, 0.65, 0));
  g.add(mesh(new THREE.ConeGeometry(0.3, 0.35, 8), mat('#b5483a'), 0, 1.47, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.255, 0.255, 0.05, 8), mat('#8b5a3c'), 0, 1.3, 0)); // cap ring
  // a door and a little window on the tower
  g.add(mesh(new THREE.BoxGeometry(0.16, 0.26, 0.04), mat('#7a4a2b'), 0, 0.13, 0.335));
  g.add(mesh(new THREE.BoxGeometry(0.1, 0.1, 0.04), mat('#9fd8ff', { emissive: '#ffd27a', emissiveIntensity: 0.15 }), 0, 0.82, 0.27));
  const hub = new THREE.Group();
  hub.position.set(0, 1.2, 0.3);
  const spar = mat('#6b4226'), sail = mat('#fffaf0');
  for (let i = 0; i < 4; i++) {
    // a wooden spar with a lattice sail on one side of it
    const arm = new THREE.Group();
    arm.add(mesh(new THREE.BoxGeometry(0.035, 0.78, 0.035), spar, 0, 0.39, 0));
    arm.add(mesh(new THREE.BoxGeometry(0.13, 0.56, 0.015), sail, 0.08, 0.46, 0.01));
    for (let k = 0; k < 4; k++) arm.add(mesh(new THREE.BoxGeometry(0.15, 0.015, 0.025), spar, 0.08, 0.22 + k * 0.16, 0.015));
    arm.rotation.z = (i * Math.PI) / 2;
    hub.add(arm);
  }
  hub.add(mesh(new THREE.SphereGeometry(0.06, 8, 6), mat('#6b4226')));
  g.add(hub);
  g.userData.spin = hub;
  return g;
}

function sheep(rnd) {
  const g = new THREE.Group();
  const body = mesh(ico(0.24, 1), mat('#fbfbf7'), 0, 0.3, 0);
  body.scale.set(1.3, 1, 1);
  g.add(body);
  g.add(mesh(ico(0.12, 1), mat('#3b3b3b'), 0.32, 0.38, 0));
  for (const [x, z] of [[0.15, 0.1], [0.15, -0.1], [-0.15, 0.1], [-0.15, -0.1]]) g.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.16, 4), mat('#3b3b3b'), x, 0.08, z));
  g.userData.bob = 1 + rnd;
  return g;
}

function pumpkin(rnd) {
  const g = new THREE.Group();
  for (let i = 0; i < 2; i++) {
    const p = mesh(new THREE.SphereGeometry(0.2 - i * 0.05, 10, 6), mat('#f07f1f'), i * 0.35, 0.15 - i * 0.04, i * 0.15);
    p.scale.y = 0.75;
    g.add(p);
    g.add(mesh(new THREE.CylinderGeometry(0.025, 0.03, 0.1, 5), mat('#4d7a2a'), i * 0.35, 0.3 - i * 0.07, i * 0.15));
  }
  g.add(bush(['#c96d2c', '#a8552a']).translateX(-0.35).translateZ(-0.2));
  return g;
}

function hay() {
  const g = new THREE.Group();
  for (let i = 0; i < 2; i++) {
    const h = mesh(new THREE.CylinderGeometry(0.25, 0.25, 0.4, 12), mat('#e8c35a'), i * 0.45 - 0.2, 0.25, i * 0.2);
    h.rotation.x = Math.PI / 2;
    g.add(h);
  }
  return g;
}

function snowman() {
  const g = new THREE.Group();
  const w = mat('#ffffff');
  g.add(mesh(ico(0.28, 1), w, 0, 0.26, 0));
  g.add(mesh(ico(0.2, 1), w, 0, 0.62, 0));
  g.add(mesh(ico(0.14, 1), w, 0, 0.9, 0));
  const nose = mesh(new THREE.ConeGeometry(0.035, 0.18, 6), mat('#ff8a1f'), 0, 0.9, 0.18);
  nose.rotation.x = Math.PI / 2;
  g.add(nose);
  g.add(mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.16, 8), M.dark(), 0, 1.08, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.02, 10), M.dark(), 0, 1.0, 0));
  g.add(mesh(new THREE.TorusGeometry(0.15, 0.04, 5, 10), mat('#d63c32'), 0, 0.77, 0).rotateX(Math.PI / 2));
  return g;
}

function igloo() {
  const g = new THREE.Group();
  g.add(mesh(new THREE.SphereGeometry(0.5, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), mat('#eef6ff')));
  const door = mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.35, 10, 1, false, 0, Math.PI), mat('#dce9f7'), 0, 0, 0.42);
  door.rotation.x = Math.PI / 2;
  door.rotation.y = Math.PI / 2;
  g.add(door);
  return g;
}

function cactus(rnd) {
  const g = new THREE.Group();
  const green = mat('#4f9a4a');
  const h = 0.8 + rnd * 0.5;
  g.add(mesh(new THREE.CylinderGeometry(0.13, 0.15, h, 8), green, 0, h / 2, 0));
  g.add(mesh(new THREE.SphereGeometry(0.13, 8, 6), green, 0, h, 0));
  for (const s of [-1, 1]) {
    const y = h * (0.4 + rnd * 0.2 * s + 0.1);
    g.add(mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.22, 6), green, s * 0.2, y, 0).rotateZ(Math.PI / 2));
    g.add(mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.3, 6), green, s * 0.3, y + 0.15, 0));
    g.add(mesh(new THREE.SphereGeometry(0.07, 6, 4), green, s * 0.3, y + 0.3, 0));
  }
  if (rnd > 0.5) g.add(mesh(ico(0.06, 0), mat('#ff5d8f'), 0, h + 0.12, 0));
  return g;
}

function palm(rnd) {
  const g = new THREE.Group();
  let x = 0, y = 0;
  for (let i = 0; i < 5; i++) {
    const seg = mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.3, 6), mat(i % 2 ? '#8a6038' : '#9c6e42'), x, y + 0.15, 0);
    seg.rotation.z = -0.12 * i;
    g.add(seg);
    x += 0.04 * i; y += 0.28;
  }
  for (let i = 0; i < 6; i++) {
    const leaf = mesh(new THREE.ConeGeometry(0.12, 0.8, 4), mat(i % 2 ? '#3f9a3a' : '#4cb04a'), x, y, 0);
    leaf.rotation.set(0, (i / 6) * Math.PI * 2 + rnd, 0);
    leaf.rotateZ(Math.PI / 2 - 0.4);
    leaf.translateY(0.35);
    g.add(leaf);
  }
  g.userData.sway = 0.6 + rnd;
  return g;
}

function tent(rnd) {
  const g = new THREE.Group();
  const cols = ['#e2574c', '#f2b134', '#4b9be0', '#9b6fe0'];
  g.add(mesh(new THREE.ConeGeometry(0.5, 0.75, 4), mat(cols[Math.floor(rnd * 4)]), 0, 0.37, 0).rotateY(Math.PI / 4));
  g.add(mesh(new THREE.BoxGeometry(0.2, 0.3, 0.02), M.dark(), 0, 0.15, 0.36));
  return g;
}

function tower(rnd) {
  const g = new THREE.Group();
  const cols = ['#e9edf2', '#ffd9a8', '#cfe3ff', '#f5c6c0', '#d7e8c9'];
  const wall = mat(cols[Math.floor(rnd * cols.length)]);
  const floors = 3 + Math.floor(rnd * 4);
  const hgt = floors * 0.36;
  g.add(mesh(new THREE.BoxGeometry(0.85, hgt, 0.85), wall, 0, hgt / 2, 0));
  g.add(mesh(new THREE.BoxGeometry(0.92, 0.08, 0.92), mat('#7d8590'), 0, hgt + 0.04, 0));
  // all windows in one mesh: towers are common in the city
  const wins = [];
  for (let f = 0; f < floors; f++) {
    for (const [x, z, ry] of [[0, 0.43, 0], [0, -0.43, 0], [0.43, 0, Math.PI / 2], [-0.43, 0, Math.PI / 2]]) {
      wins.push(new THREE.BoxGeometry(0.6, 0.16, 0.02).rotateY(ry).translate(x, 0.22 + f * 0.36, z));
    }
  }
  g.add(mesh(mergeGeometries(wins), mat('#9fd8ff', { emissive: '#ffd27a', emissiveIntensity: 0.2 })));
  if (rnd > 0.5) g.add(mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.5, 4), M.dark(), 0.25, hgt + 0.3, 0.2));
  return g;
}

function lamp() {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(0.035, 0.05, 1.0, 6), M.dark(), 0, 0.5, 0));
  g.add(mesh(new THREE.SphereGeometry(0.1, 8, 6), mat('#fff3b0', { emissive: '#ffd25a', emissiveIntensity: 0.8 }), 0, 1.05, 0));
  return g;
}

function peak(rnd) {
  const g = new THREE.Group();
  const h = 1.2 + rnd * 0.8;
  g.add(mesh(new THREE.ConeGeometry(0.75, h, 6), mat('#8b9096'), 0, h / 2, 0));
  g.add(mesh(new THREE.ConeGeometry(0.33, h * 0.42, 6), mat('#f6f9ff'), 0, h * 0.79, 0));
  return g;
}

const CANDY = ['#ff5fa2', '#ffb627', '#4cc9f0', '#7bd389', '#b388ff', '#ff6b6b'];
function lollipop(rnd) {
  const g = new THREE.Group();
  const h = 0.8 + rnd * 0.4;
  g.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, h, 6), M.white(), 0, h / 2, 0));
  const c = CANDY[Math.floor(rnd * CANDY.length)];
  const disc = mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.1, 18), mat(c), 0, h + 0.25, 0);
  disc.rotation.x = Math.PI / 2;
  g.add(disc);
  for (const r of [0.22, 0.12]) {
    const ring = mesh(new THREE.TorusGeometry(r, 0.03, 5, 18), M.white(), 0, h + 0.25, 0.05);
    g.add(ring);
  }
  g.userData.sway = 0.5 + rnd;
  return g;
}

function candyCane(rnd) {
  const g = new THREE.Group();
  const red = mat('#e63946'), white = M.white();
  const n = 7;
  for (let i = 0; i < n; i++) g.add(mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.14, 8), i % 2 ? white : red, 0, 0.07 + i * 0.14, 0));
  const hook = mesh(new THREE.TorusGeometry(0.16, 0.06, 6, 12, Math.PI), red, 0.16, n * 0.14, 0);
  g.add(hook);
  g.rotation.y = rnd * 6;
  return g;
}

function cupcake(rnd) {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(0.3, 0.22, 0.3, 10), mat('#ffb3c7'), 0, 0.15, 0));
  const ice = mesh(ico(0.32, 1), mat(['#fff7fb', '#ffd1e8', '#d6f5e8'][Math.floor(rnd * 3)]), 0, 0.38, 0);
  ice.scale.y = 0.7;
  g.add(ice);
  g.add(mesh(new THREE.SphereGeometry(0.08, 8, 6), mat('#e63946'), 0, 0.62, 0));
  return g;
}

function gumdrop(rnd) {
  const g = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const c = CANDY[(Math.floor(rnd * 6) + i) % CANDY.length];
    const d = mesh(new THREE.SphereGeometry(0.17 - i * 0.02, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), mat(c, { roughness: 0.4 }), Math.cos(i * 2.1 + rnd) * 0.22, 0, Math.sin(i * 2.1 + rnd) * 0.22);
    d.scale.y = 1.3;
    g.add(d);
  }
  return g;
}

/** A hill over one hidden tile. Neighbouring hills touch, so a tunnel looks like one ridge. */
export function tunnelHill(theme, [side, top], snowcap, rnd) {
  if (theme === 'fair') return bigTopHill([side, top], rnd);
  const g = new THREE.Group();
  // hills are a low base with a round dome on top (city hills stay square, like blocks of houses)
  const round = theme !== 'city';
  const hgt = round ? 1.15 + rnd() * 0.15 : 1.45 + rnd() * 0.35;
  const W = CELL * 1.02;
  g.add(mesh(new RoundedBoxGeometry(W, hgt, W, 3, round ? 0.42 : 0.3), mat(side, round ? { flatShading: false } : {}), 0, hgt / 2 - 0.02, 0));
  if (!round) g.add(mesh(new RoundedBoxGeometry(W * 0.94, 0.2, W * 0.94, 2, 0.09), mat(top), 0, hgt, 0));
  const r = rnd();
  let deco = null;
  if (round) {
    const R = W * 0.5, squash = 0.62 + rnd() * 0.12;
    const dome = mesh(new THREE.SphereGeometry(R, 20, 9, 0, Math.PI * 2, 0, Math.PI / 2), mat(top, { flatShading: false }), 0, hgt - 0.12, 0);
    dome.scale.y = squash;
    g.add(dome);
    // a point on the dome and the way it faces, for things stuck onto it
    const onDome = (th, ph) => {
      const n = new THREE.Vector3(Math.sin(th) * Math.cos(ph), Math.cos(th) / squash, Math.sin(th) * Math.sin(ph)).normalize();
      return [new THREE.Vector3(R * Math.sin(th) * Math.cos(ph), hgt - 0.12 + R * squash * Math.cos(th), R * Math.sin(th) * Math.sin(ph)), n];
    };
    if (theme === 'reef') {
      // lumps of coral and little polyps
      const CORAL = ['#ff7f6e', '#ff9f7a', '#f46a8c', '#ffc36b'];
      for (let i = 0; i < 4; i++) {
        const [p] = onDome(0.5 + rnd() * 0.6, rnd() * Math.PI * 2);
        g.add(mesh(ico(0.16 + rnd() * 0.14, 1), mat(CORAL[i % CORAL.length]), p.x, p.y, p.z));
      }
      if (r < 0.6) deco = EXTRA_SCENERY[rnd() < 0.5 ? 'coral' : 'seaweed'](rnd());
    } else if (snowcap) {
      // a rocky peak with snow on top
      const ph = 0.8 + rnd() * 0.6, px = (rnd() - 0.5) * 0.3, pz = (rnd() - 0.5) * 0.3, base = hgt - 0.12 + R * squash * 0.8;
      g.add(mesh(new THREE.ConeGeometry(0.62, ph, 6), mat(side), px, base + ph / 2, pz));
      g.add(mesh(new THREE.ConeGeometry(0.3, ph * 0.45, 6), mat('#f6f9ff'), px, base + ph * 0.78, pz));
    } else if (theme === 'candy') {
      // sprinkles all over a scoop of ice cream
      for (let i = 0; i < 10; i++) {
        const [p, n] = onDome(0.2 + rnd() * 1.0, rnd() * Math.PI * 2);
        const sp = mesh(new THREE.CapsuleGeometry(0.025, 0.1, 2, 4), mat(CANDY[i % CANDY.length]), p.x, p.y, p.z);
        sp.lookAt(p.clone().add(n));
        sp.rotateX(Math.PI / 2);
        sp.rotateY(rnd() * 3);
        g.add(sp);
      }
      if (r < 0.5) deco = lollipop(rnd());
    } else if (theme === 'garden') {
      if (r < 0.8) deco = EXTRA_SCENERY.bamboo(rnd()); // bamboo hills
    } else if (theme === 'toy') {
      if (r < 0.85) deco = EXTRA_SCENERY.toyBlocks(rnd()); // a block tower on a play-dough hill
    } else if (theme === 'dino') {
      if (r < 0.8) deco = EXTRA_SCENERY[rnd() < 0.6 ? 'cycad' : 'fern'](rnd()); // a mossy jungle hill
    } else if (theme === 'harbour') {
      if (r < 0.85) deco = EXTRA_SCENERY[rnd() < 0.5 ? 'lookout' : 'banyan'](rnd());
    } else if (theme === 'spooky') {
      if (r < 0.85) deco = EXTRA_SCENERY[rnd() < 0.5 ? 'jackLantern' : 'crookedTree'](rnd());
    } else if (theme !== 'space') {
      if (r < 0.7) deco = pine(false, rnd());
    } else {
      // moon rock: a few craters
      const rim = mat(new THREE.Color(top).multiplyScalar(0.82).getStyle());
      for (let i = 0; i < 3; i++) {
        const [p, n] = onDome(0.35 + rnd() * 0.75, rnd() * Math.PI * 2);
        const c = mesh(new THREE.TorusGeometry(0.11 + rnd() * 0.08, 0.035, 5, 12), rim, p.x, p.y, p.z);
        c.lookAt(p.clone().add(n));
        g.add(c);
      }
      if (r < 0.5) deco = EXTRA_SCENERY[rnd() < 0.6 ? 'crystal' : 'dish'](rnd());
    }
    if (deco) { deco.position.set((rnd() - 0.5) * 0.4, hgt - 0.12 + R * squash - 0.06, (rnd() - 0.5) * 0.4); deco.scale.setScalar(0.75); g.add(deco); }
    return g;
  }
  if (snowcap) {
    // a rocky peak with snow on top
    const ph = 0.9 + rnd() * 0.7;
    g.add(mesh(new THREE.ConeGeometry(0.72, ph, 6), mat(side), (rnd() - 0.5) * 0.4, hgt + ph / 2, (rnd() - 0.5) * 0.4));
    const top2 = g.children[g.children.length - 1];
    g.add(mesh(new THREE.ConeGeometry(0.34, ph * 0.45, 6), mat('#f6f9ff'), top2.position.x, hgt + ph * 0.78, top2.position.z));
  } else if (theme === 'candy') {
    for (let i = 0; i < 9; i++) {
      const sp = mesh(new THREE.BoxGeometry(0.16, 0.05, 0.05), mat(CANDY[i % CANDY.length]), (rnd() - 0.5) * 1.4, hgt + 0.12, (rnd() - 0.5) * 1.4);
      sp.rotation.y = rnd() * 3;
      g.add(sp);
    }
    if (r < 0.5) deco = lollipop(rnd());
  } else if (r < 0.7) {
    deco = theme === 'city' ? tree(FOLIAGE.meadow[0], rnd())
      : theme === 'reef' ? EXTRA_SCENERY[rnd() < 0.5 ? 'coral' : 'seaweed'](rnd())
      : theme === 'space' ? EXTRA_SCENERY[rnd() < 0.6 ? 'crystal' : 'dish'](rnd())
      : pine(!!snowcap, rnd());
  }
  if (deco) { deco.position.set((rnd() - 0.5) * 0.8, hgt + 0.08, (rnd() - 0.5) * 0.8); deco.scale.setScalar(0.9); g.add(deco); }
  return g;
}

/** A tunnel mouth facing +z, standing on the edge of a tile. */
export function tunnelPortal(stone) {
  const g = new THREE.Group();
  const hole = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.08, 18, 1, false, Math.PI / 2, Math.PI).rotateX(Math.PI / 2), mat('#16141c', { roughness: 1 }));
  hole.position.z = 0.05;
  const arch = mesh(new THREE.TorusGeometry(0.66, 0.12, 6, 18, Math.PI), mat(new THREE.Color(stone).multiplyScalar(0.75).getStyle()), 0, 0, 0.07);
  g.add(hole, arch);
  g.scale.set(1, 1.4, 1);
  return g;
}

const FOLIAGE = {
  meadow: [['#5fb34a', '#79c95b', '#4c9f3d'], ['#6abf4b', '#86d36a', '#56a840']],
  autumn: [['#e8892c', '#f2b236', '#d0532a'], ['#d9442e', '#ef7c35', '#f2c14e'], ['#f2b236', '#e8892c', '#c9a227']],
  snow: [['#cfe3d0', '#ffffff', '#b7d3bd']],
  desert: [['#8fb046', '#a8c45a', '#7b9a3a']],
  quarry: [['#6f9a4a', '#87ad5c', '#5d8a3e']],
  volcano: [['#7a6a3a', '#8c7a45', '#5e5230']],
  city: [['#5fb34a', '#79c95b', '#4c9f3d'], ['#3f9a5a', '#5cbf6e', '#2f8a4d']],
  mountain: [['#4f9a4a', '#68b25a', '#3f8a3e']],
  candy: [['#ff8fc8', '#ffc2e2', '#ff5fa2'], ['#9be7c4', '#c8f5df', '#6fd3a7']],
  reef: [['#3fae5a', '#5fc47a', '#2f9a6a']],
  space: [['#8a7fb0', '#a99fc4', '#6f6496']],
  garden: [['#ffb7d5', '#ffc9df', '#ff9cc4']],
  toy: [['#5cd17a', '#86e39a', '#3fbf63'], ['#ff8fab', '#ffb3c6', '#ff6f91'], ['#7cc6ff', '#a6dbff', '#56b4f5']],
  harbour: [['#4faa62', '#79c97a', '#3f9a58']],
  fair: [['#2f9d6c', '#4cbb84', '#23805a'], ['#3a9a58', '#5cb974', '#2b7d48']],
  spooky: [['#ff8a3c', '#ffb347', '#e0662a'], ['#c65bd0', '#dd84e4', '#a043b0']],
  dino: [['#3f9a3a', '#5fb84a', '#2f7f30'], ['#5a9a2a', '#78b83a', '#467f22']],
};

export function makeScenery(kind, theme, rnd) {
  const fol = FOLIAGE[theme] || FOLIAGE.meadow;
  switch (kind) {
    case 'tree': return tree(fol[Math.floor(rnd * fol.length)], rnd);
    case 'autumnTree': return tree(FOLIAGE.autumn[Math.floor(rnd * 3)], rnd);
    case 'pine': return pine(theme === 'snow', rnd);
    case 'bush': return bush(theme === 'snow' ? ['#e9f2fb', '#ffffff'] : theme === 'autumn' ? ['#c9742c', '#9c4d27'] : theme === 'desert' ? ['#9aa84a', '#7f8c3c'] : theme === 'candy' ? ['#ff8fc8', '#ffc2e2'] : ['#4c9f3d', '#5fb34a']);
    case 'flowers': return flowers(rnd);
    case 'house': return house(theme, rnd);
    case 'rock': return rock(theme, rnd);
    case 'pond': return pond(theme, rnd);
    case 'windmill': return windmill();
    case 'sheep': return sheep(rnd);
    case 'pumpkin': return pumpkin(rnd);
    case 'hay': return hay();
    case 'snowman': return snowman();
    case 'igloo': return igloo();
    case 'cactus': return cactus(rnd);
    case 'palm': return palm(rnd);
    case 'tent': return tent(rnd);
    case 'tower': return tower(rnd);
    case 'lamp': return theme === 'fair' ? EXTRA_SCENERY.fairLamp() : lamp();
    case 'peak': return peak(rnd);
    case 'lollipop': return lollipop(rnd);
    case 'candyCane': return candyCane(rnd);
    case 'cupcake': return cupcake(rnd);
    case 'gumdrop': return gumdrop(rnd);
    default: return EXTRA_SCENERY[kind] ? EXTRA_SCENERY[kind](rnd) : tree(fol[0], rnd);
  }
}

// ---------- labels ----------
const labelCache = new Map(); // textures of the labels every board shows (START, GOAL, ?, ✖, ⛔)
function labelSprite(tex, size) {
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false }));
  sp.scale.set((tex.image.width / tex.image.height) * 0.5 * size, 0.5 * size, 1);
  return sp;
}
/** A label that faces the camera. keep: its texture is shared by all boards (only for a few fixed texts). */
export function textSprite(text, { bg = '#ffffff', fg = '#222', size = 1, font = 'bold 72px "Baloo 2", system-ui, sans-serif', pad = 26, radius = 30, border = null, keep = false } = {}) {
  const key = keep && [text, bg, fg, font, pad, radius, border].join('|');
  if (key && labelCache.has(key)) return labelSprite(labelCache.get(key), size);
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(text).width) + pad * 2;
  const h = 110;
  c.width = w; c.height = h;
  ctx.font = font;
  if (bg) {
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.roundRect(4, 4, w - 8, h - 8, radius);
    ctx.fill();
    if (border) { ctx.lineWidth = 8; ctx.strokeStyle = border; ctx.stroke(); }
  }
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2 + 4);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  // (until the web font has arrived every board draws its own, or the first board's fallback font would stay)
  if (key && document.fonts?.check(font)) labelCache.set(key, shared(tex));
  return labelSprite(tex, size);
}

// ---------- stations ----------
export function station(kind, color) {
  const g = new THREE.Group();
  // platform along the track (track runs along local z), on the +x side
  const plat = mesh(new THREE.BoxGeometry(0.7, 0.28, CELL * 1.9), mat('#d8d2c4'), 0.95, 0.14, 0);
  g.add(plat);
  g.add(mesh(new THREE.BoxGeometry(0.08, 0.02, CELL * 1.9), mat('#ffd23f'), 0.64, 0.29, 0));
  // building
  const bx = 1.55;
  const wall = mat(kind === 'start' ? '#fff1d0' : '#ffe3e0');
  const roof = mat(kind === 'start' ? '#2f9e5b' : '#d9483b');
  g.add(mesh(new THREE.BoxGeometry(0.75, 0.7, 1.3), wall, bx, 0.35, 0));
  const rg = new THREE.CylinderGeometry(0.55, 0.55, 1.45, 3).rotateX(-Math.PI / 2);
  rg.scale(1, 0.7, 1);
  g.add(mesh(rg, roof, bx, 0.88, 0));
  for (const z of [-0.35, 0.35]) g.add(mesh(new THREE.BoxGeometry(0.02, 0.2, 0.22), mat('#9fd8ff', { emissive: '#ffd27a', emissiveIntensity: 0.25 }), bx - 0.38, 0.42, z));
  g.add(mesh(new THREE.BoxGeometry(0.02, 0.36, 0.22), mat('#7a4a2b'), bx - 0.38, 0.18, 0));
  // canopy over platform
  for (const z of [-0.6, 0.6]) g.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.75, 6), M.dark(), 0.75, 0.62, z));
  g.add(mesh(new THREE.BoxGeometry(0.75, 0.05, 1.6), roof, 0.95, 1.0, 0));
  if (kind === 'goal') {
    // clock tower
    g.add(mesh(new THREE.BoxGeometry(0.4, 1.1, 0.4), wall, bx, 1.2, -0.75));
    g.add(mesh(new THREE.ConeGeometry(0.34, 0.45, 4), roof, bx, 1.98, -0.75).rotateY(Math.PI / 4));
    const clock = mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.03, 16), M.white(), bx - 0.21, 1.45, -0.75);
    clock.rotation.z = Math.PI / 2;
    g.add(clock);
    // checkered flag
    g.add(mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.5, 6), M.dark(), 0.7, 0.75, 0.95));
    g.add(flag('checker').translateX(0.7).translateY(1.3).translateZ(0.95));
  } else {
    g.add(mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.5, 6), M.dark(), 0.7, 0.75, 0.95));
    g.add(flag(color || '#2fb36b').translateX(0.7).translateY(1.3).translateZ(0.95));
  }
  // --- details: window frames, a bench under the canopy, lamps at the platform ends, a scalloped
  // trim on the canopy and flower planters by the door
  const trim = M.white(), wood = mat('#8b5a3c'), dark = M.dark();
  for (const z of [-0.35, 0.35]) g.add(mesh(new THREE.BoxGeometry(0.015, 0.26, 0.28), trim, bx - 0.377, 0.42, z));
  g.add(mesh(new THREE.BoxGeometry(0.2, 0.025, 0.46), wood, 1.0, 0.45, -0.58)); // bench seat
  g.add(mesh(new THREE.BoxGeometry(0.03, 0.14, 0.46), wood, 1.09, 0.55, -0.58)); // bench back
  for (const z of [-0.77, -0.39]) g.add(mesh(new THREE.BoxGeometry(0.16, 0.16, 0.03), dark, 1.0, 0.36, z)); // legs
  const lampGlass = mat('#fff3b0', { emissive: '#ffd25a', emissiveIntensity: 0.5 });
  for (const z of [-1.82, 1.82]) {
    g.add(mesh(new THREE.CylinderGeometry(0.02, 0.03, 0.75, 6), dark, 1.2, 0.65, z));
    g.add(mesh(new THREE.SphereGeometry(0.07, 10, 8), lampGlass, 1.2, 1.06, z));
    g.add(mesh(new THREE.ConeGeometry(0.08, 0.06, 8), dark, 1.2, 1.14, z));
  }
  const scallops = [];
  // rounded scallops (half discs hanging down) along the front edge of the canopy
  for (let i = 0; i < 8; i++) scallops.push(new THREE.CylinderGeometry(0.07, 0.07, 0.025, 10, 1, false, 0, Math.PI).rotateZ(-Math.PI / 2).translate(0.58, 0.975, -0.7 + i * 0.2));
  g.add(mesh(mergeGeometries(scallops), roof));
  for (const z of [-0.22, 0.22]) { // planters on the platform, either side of the door
    g.add(mesh(new THREE.BoxGeometry(0.12, 0.1, 0.12), wood, bx - 0.45, 0.33, z));
    for (let i = 0; i < 3; i++) g.add(mesh(new THREE.IcosahedronGeometry(0.035, 0), mat(['#ff6b9a', '#ffd23f', '#ff8c42'][i]), bx - 0.45 + (i - 1) * 0.03, 0.41, z + (i % 2 ? 0.03 : -0.03)));
  }
  if (kind === 'goal') {
    // clock hands at ten past ten
    for (const [len, ang] of [[0.07, 0.95], [0.1, -0.95]]) {
      const hand = mesh(new THREE.BoxGeometry(0.012, len, 0.014).translate(0, len / 2, 0), dark, bx - 0.232, 1.45, -0.75);
      hand.rotation.x = ang;
      g.add(hand);
    }
  }
  const sign = textSprite(kind === 'start' ? `🚉 ${t('START')}` : `🏁 ${t('GOAL')}`, { bg: kind === 'start' ? '#2f9e5b' : '#d9483b', fg: '#fff', size: 1.15, keep: true });
  sign.position.set(bx, 2.35, 0);
  g.add(sign);
  return g;
}

const flagCache = new Map();
function flagTexture(style) {
  if (flagCache.has(style)) return flagCache.get(style);
  const c = document.createElement('canvas');
  c.width = 64; c.height = 40;
  const ctx = c.getContext('2d');
  if (style === 'checker') {
    for (let y = 0; y < 4; y++) for (let x = 0; x < 6; x++) { ctx.fillStyle = (x + y) % 2 ? '#111' : '#fff'; ctx.fillRect(x * 11, y * 10, 11, 10); }
  } else { ctx.fillStyle = style; ctx.fillRect(0, 0, 64, 40); ctx.fillStyle = '#fff'; ctx.font = 'bold 28px sans-serif'; ctx.fillText('★', 20, 30); }
  const tex = shared(new THREE.CanvasTexture(c));
  tex.colorSpace = THREE.SRGBColorSpace;
  flagCache.set(style, tex);
  return tex;
}
function flag(style) {
  const tex = flagTexture(style);
  const geo = new THREE.PlaneGeometry(0.55, 0.34, 6, 1);
  geo.translate(0.275, 0, 0);
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.9 }));
  m.userData.flag = true;
  m.castShadow = true;
  return m;
}

// ---------- train ----------
// ---------- train skins ----------
// A skin is { color, pattern }. Patterns are painted onto a small canvas used as the paint texture.
export const PATTERNS = ['plain', 'stripes', 'dots', 'checker', 'stars', 'hearts', 'flames', 'rainbow', 'galaxy', 'candy', 'gold'];
const patternCache = new Map();
export function patternTexture(pattern, color) {
  const key = pattern + color;
  if (patternCache.has(key)) return patternCache.get(key);
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const base = new THREE.Color(color);
  const light = '#' + base.clone().lerp(new THREE.Color('#ffffff'), 0.6).getHexString();
  const dark = '#' + base.clone().multiplyScalar(0.55).getHexString();
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 128, 128);
  const star = (x, y, r, fill) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.45 : r; ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
    ctx.fill();
  };
  if (pattern === 'stripes') { ctx.fillStyle = light; for (let x = 0; x < 128; x += 32) ctx.fillRect(x, 0, 14, 128); }
  else if (pattern === 'dots') { ctx.fillStyle = light; for (let y = 16; y < 128; y += 32) for (let x = (y / 32) % 2 ? 32 : 16; x < 128; x += 32) { ctx.beginPath(); ctx.arc(x, y, 7, 0, 7); ctx.fill(); } }
  else if (pattern === 'checker') { ctx.fillStyle = light; for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) if ((x + y) % 2) ctx.fillRect(x * 32, y * 32, 32, 32); }
  else if (pattern === 'stars') { for (let y = 20; y < 128; y += 44) for (let x = 20; x < 128; x += 44) star(x + (y % 88 ? 0 : 20), y, 12, '#ffe066'); }
  else if (pattern === 'hearts') {
    ctx.fillStyle = '#ff7eb6';
    for (let y = 24; y < 128; y += 42) for (let x = 22; x < 128; x += 42) { ctx.beginPath(); ctx.moveTo(x, y + 10); ctx.bezierCurveTo(x - 16, y - 4, x - 6, y - 14, x, y - 4); ctx.bezierCurveTo(x + 6, y - 14, x + 16, y - 4, x, y + 10); ctx.fill(); }
  } else if (pattern === 'flames') {
    ctx.fillStyle = dark; ctx.fillRect(0, 0, 128, 128);
    for (const [col, h] of [['#ff3d00', 90], ['#ff9100', 64], ['#ffd600', 38]]) {
      ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(0, 128);
      for (let x = 0; x <= 128; x += 16) ctx.lineTo(x + 8, 128 - h - ((x / 16) % 2 ? 18 : 0)), ctx.lineTo(x + 16, 128 - h * 0.6);
      ctx.lineTo(128, 128); ctx.fill();
    }
  } else if (pattern === 'candy') {
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = '#ff4f9a';
    for (let k = -128; k < 256; k += 32) { ctx.beginPath(); ctx.moveTo(k, 0); ctx.lineTo(k + 16, 0); ctx.lineTo(k + 144, 128); ctx.lineTo(k + 128, 128); ctx.fill(); }
  } else if (pattern === 'rainbow') { ['#ff4d4d', '#ff9f1a', '#ffe14d', '#4cd964', '#3fa9f5', '#9b59ff'].forEach((col, i) => { ctx.fillStyle = col; ctx.fillRect(0, (i * 128) / 6, 128, 128 / 6 + 1); }); }
  else if (pattern === 'galaxy') {
    const g = ctx.createLinearGradient(0, 0, 128, 128); g.addColorStop(0, '#1b1446'); g.addColorStop(0.5, '#4b2a8a'); g.addColorStop(1, '#13204d');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 40; i++) { ctx.fillStyle = i % 5 ? '#ffffff' : '#ffe066'; ctx.fillRect((i * 53) % 128, (i * 37) % 128, i % 7 ? 2 : 4, i % 7 ? 2 : 4); }
  }
  const t = shared(new THREE.CanvasTexture(c));
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  patternCache.set(key, t);
  return t;
}

export function makeTrain(color, { ghost = false, skin = null, driver = false, merge = true } = {}) {
  const pattern = skin?.pattern || 'plain';
  if (skin?.color) color = skin.color;
  if (pattern === 'gold') color = '#f2c14e';
  const base = new THREE.Color(color);
  const darker = base.clone().multiplyScalar(0.62);
  const light = base.clone().lerp(new THREE.Color('#ffffff'), 0.45);
  const m = (c, o = {}) => {
    const mm = new THREE.MeshStandardMaterial({ color: c, roughness: 0.55, metalness: 0.1, ...o });
    if (!ghost && mm.roughness < 0.7) shiny(mm, mm.metalness > 0.3 ? 1 : 0.6); // lacquered toy paint and polished brass
    if (ghost) { mm.transparent = true; mm.opacity = 0.4; mm.depthWrite = false; }
    return mm;
  };
  const paint = pattern === 'plain' || ghost ? {} : pattern === 'gold' ? { metalness: 0.85, roughness: 0.25 } : { map: patternTexture(pattern, color) };
  // with a texture, the colour comes from the texture itself
  const body = m(paint.map ? '#ffffff' : base, paint), dark = m('#2b2b33'), gold = m('#f2c14e', { metalness: 0.6, roughness: 0.3 }), wheelM = m(pattern === 'gold' ? '#2b2b33' : '#c0392b'), cab = m(darker);
  const wheels = [];
  const part = (geo, mt, x, y, z, parent) => { const o = new THREE.Mesh(geo, mt); o.position.set(x, y, z); o.castShadow = !ghost; parent.add(o); return o; };
  const tyre = m('#454b58', { metalness: 0.4, roughness: 0.35 }), spokeM = m('#ffd9a0', { roughness: 0.6 });
  const addWheels = (parent, xs, r, { wheelMat = wheelM, hubMat = gold, spokes = true } = {}) => {
    for (const x of xs) for (const z of [-0.33, 0.33]) {
      const wgt = part(new THREE.CylinderGeometry(r, r, 0.08, 18), spokes ? tyre : wheelMat, x, r + 0.12, z, parent);
      wgt.rotation.x = Math.PI / 2;
      if (spokes && !ghost) { // a painted disc inside a steel tyre, with spokes so you can see it turn
        part(new THREE.CylinderGeometry(r * 0.8, r * 0.8, 0.09, 16), wheelMat, 0, 0, 0, wgt);
        for (const a of [0, Math.PI / 2]) part(new THREE.BoxGeometry(r * 1.5, 0.1, r * 0.17).rotateY(a), spokeM, 0, 0, 0, wgt);
      }
      part(new THREE.CylinderGeometry(r * 0.32, r * 0.32, 0.115, 10), hubMat, 0, 0, 0, wgt);
      wheels.push({ mesh: wgt, r });
    }
  };
  const rollers = []; // things that move with the wheels: (distance rolled) => void

  // the face every engine wears: big shiny eyes (they blink), rosy cheeks and a smile, facing +x
  const addFace = (parent, x, y, tilt, size = 1) => {
    const face = new THREE.Group();
    face.position.set(x, y, 0);
    face.rotation.z = tilt;
    face.scale.setScalar(size);
    parent.add(face);
    const eyes = new THREE.Group();
    face.add(eyes);
    const white = m('#ffffff', { roughness: 0.3, metalness: 0 }), pupilM = m('#1d1b2a', { roughness: 0.2, metalness: 0 });
    const cheekM = m('#ff7fa3', { roughness: 0.8, metalness: 0 }), mouthM = m('#3a1f2a', { roughness: 0.6, metalness: 0 });
    for (const z of [-0.105, 0.105]) {
      const e = part(new THREE.SphereGeometry(0.085, 12, 10), white, 0, 0.05, z, eyes);
      e.scale.set(0.35, 1.15, 1);
      const pu = part(new THREE.SphereGeometry(0.05, 10, 8), pupilM, 0.026, 0.035, z * 0.92, eyes);
      pu.scale.set(0.4, 1.1, 1);
      part(new THREE.SphereGeometry(0.016, 6, 5), white, 0.045, 0.065, z * 0.92 - 0.015, eyes);
      const ch = part(new THREE.SphereGeometry(0.042, 8, 6), cheekM, -0.005, -0.075, z * 1.75, face);
      ch.scale.set(0.3, 0.7, 1);
    }
    const smile = part(new THREE.TorusGeometry(0.06, 0.013, 6, 12, Math.PI), mouthM, 0.008, -0.07, 0, face);
    smile.rotation.set(0, Math.PI / 2, Math.PI);
    face.traverse((o) => { o.castShadow = false; o.userData.noOutline = true; });
    return eyes;
  };
  const glass = m('#bfe6ff', { emissive: '#ffe9a8', emissiveIntensity: 0.3 });
  const engine = ghost ? 'steam' : skin?.engine || 'steam';

  // locomotive: faces +x
  const loco = new THREE.Group();
  const lb = new THREE.Group(); // body that can tilt on crash
  loco.add(lb);
  const kit = { part, m, addWheels, addFace, body, dark, gold, cab, glass, rollers }; // for the engines in engines2.js
  if (engine === 'rocket') rocketEngine(kit, lb, loco);
  else if (engine === 'dragon') dragonEngine(kit, lb, loco);
  else if (engine === 'tram') {
    // a city tram: a tall box with a window band, a pantograph on the roof and a cosy face
    part(new THREE.BoxGeometry(1.5, 0.14, 0.62), dark, 0, 0.3, 0, lb);
    part(new RoundedBoxGeometry(1.5, 0.66, 0.7, 2, 0.1), body, 0, 0.7, 0, lb);
    part(new THREE.BoxGeometry(1.52, 0.08, 0.72), m(light), 0, 0.5, 0, lb); // stripe
    for (const x of [-0.5, -0.2, 0.1, 0.4]) for (const z of [-0.352, 0.352]) part(new THREE.BoxGeometry(0.22, 0.2, 0.02), glass, x, 0.83, z, lb);
    part(new THREE.BoxGeometry(0.02, 0.16, 0.5), glass, 0.752, 0.9, 0, lb); // windscreen above the face
    part(new RoundedBoxGeometry(1.36, 0.08, 0.62, 2, 0.03), m('#e9e6f2'), 0, 1.06, 0, lb);
    // pantograph: two arms meeting in a diamond, with a bar on top
    const pm = m('#3a3a46');
    for (const sd of [-1, 1]) { const arm = part(new THREE.BoxGeometry(0.03, 0.36, 0.03), pm, sd * 0.1, 1.24, 0, lb); arm.rotation.z = sd * 0.55; }
    part(new THREE.BoxGeometry(0.06, 0.03, 0.5), pm, 0, 1.4, 0, lb);
    const lamp = part(new THREE.SphereGeometry(0.06, 8, 6), m('#fff6c2', { emissive: '#ffe680', emissiveIntensity: 1.2 }), 0.76, 0.4, 0, lb);
    lamp.castShadow = false;
    part(new THREE.BoxGeometry(0.06, 0.08, 0.6), dark, 0.77, 0.3, 0, lb); // bumper
    addWheels(lb, [-0.45, 0.45], 0.14);
    loco.userData.eyes = addFace(lb, 0.762, 0.66, 0);
  } else if (engine === 'bullet') {
    // a bullet train: long smooth body, white stripe, and a nose that slopes down to the rails
    part(new THREE.BoxGeometry(1.3, 0.14, 0.6), dark, -0.1, 0.28, 0, lb);
    part(new RoundedBoxGeometry(1.2, 0.6, 0.68, 3, 0.16), body, -0.15, 0.64, 0, lb);
    // the nose: half of a long ellipsoid with the same cross-section as the body, sloping to a point
    const nose = part(new THREE.SphereGeometry(0.34, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), body, 0.44, 0.64, 0, lb);
    nose.rotation.z = -Math.PI / 2;
    nose.scale.set(0.88, 1.65, 1);
    part(new THREE.BoxGeometry(1.22, 0.07, 0.7), m(light), -0.15, 0.5, 0, lb); // stripe
    for (const x of [-0.55, -0.3, -0.05, 0.2]) for (const z of [-0.342, 0.342]) part(new THREE.BoxGeometry(0.17, 0.14, 0.02), glass, x, 0.76, z, lb);
    // a dark windscreen lying along the top of the nose
    const screen = part(new THREE.SphereGeometry(0.2, 14, 8), m('#2b3550', { roughness: 0.2, metalness: 0.3 }), 0.5, 0.925, 0, lb);
    screen.scale.set(0.85, 0.22, 1.25);
    screen.rotation.z = -0.22;
    const lamp = part(new THREE.SphereGeometry(0.045, 8, 6), m('#fff6c2', { emissive: '#ffe680', emissiveIntensity: 1.2 }), 0.99, 0.5, 0, lb);
    lamp.castShadow = false;
    part(new THREE.BoxGeometry(1.4, 0.12, 0.64), m('#3a3a46'), -0.05, 0.34, 0, lb); // skirt over the wheels
    addWheels(lb, [-0.5, 0.0, 0.45], 0.12);
    // the face sits on the slope of the nose, looking forwards and a little up
    loco.userData.eyes = addFace(lb, 0.85, 0.83, 1.0, 0.8);
  } else if (engine === 'toy') {
    // a wooden wind-up toy engine: a plank base, a painted boiler with a peg chimney, a block cab,
    // big round wooden wheels and a brass key on the back that turns as it goes
    const wood = m('#d9a86c', { roughness: 0.8, metalness: 0 }), woodDark = m('#b07a45', { roughness: 0.8, metalness: 0 });
    part(new RoundedBoxGeometry(1.5, 0.16, 0.6, 2, 0.05), wood, 0, 0.32, 0, lb);
    const boiler = part(new THREE.CylinderGeometry(0.27, 0.27, 0.86, 16), body, 0.22, 0.64, 0, lb);
    boiler.rotation.z = Math.PI / 2;
    const front = part(new THREE.CylinderGeometry(0.29, 0.29, 0.08, 16), wood, 0.66, 0.64, 0, lb);
    front.rotation.z = Math.PI / 2;
    part(new THREE.CylinderGeometry(0.1, 0.1, 0.3, 12), m('#ffd23f', { roughness: 0.6, metalness: 0 }), 0.48, 1.02, 0, lb); // peg chimney
    part(new THREE.SphereGeometry(0.13, 12, 10), m('#ff5a5f', { roughness: 0.5, metalness: 0 }), 0.48, 1.2, 0, lb);       // with a ball on top
    part(new THREE.SphereGeometry(0.1, 12, 10), m('#3a86ff', { roughness: 0.5, metalness: 0 }), 0.1, 0.94, 0, lb);        // and a dome
    part(new RoundedBoxGeometry(0.56, 0.6, 0.64, 2, 0.06), wood, -0.46, 0.72, 0, lb);                                       // block cab
    part(new RoundedBoxGeometry(0.66, 0.08, 0.74, 2, 0.03), body, -0.46, 1.06, 0, lb);                                      // roof
    for (const z of [-0.322, 0.322]) part(new THREE.BoxGeometry(0.26, 0.22, 0.02), woodDark, -0.46, 0.8, z, lb);           // window holes
    const lamp = part(new THREE.SphereGeometry(0.07, 8, 6), m('#fff6c2', { emissive: '#ffe680', emissiveIntensity: 1.2 }), 0.7, 0.92, 0, lb);
    lamp.castShadow = false;
    part(new THREE.CylinderGeometry(0.07, 0.07, 0.62, 10).rotateX(Math.PI / 2), m('#ff5a5f', { roughness: 0.5, metalness: 0 }), 0.78, 0.3, 0, lb); // round bumper
    // the wind-up key at the back: a stem and two round wings, turning about the train's length
    const key = new THREE.Group();
    key.position.set(-0.8, 0.72, 0);
    const brass = m('#e8c547', { metalness: 0.6, roughness: 0.3 });
    part(new THREE.CylinderGeometry(0.03, 0.03, 0.16, 8).rotateZ(Math.PI / 2), brass, -0.08, 0, 0, key);
    for (const sd of [-1, 1]) { const w = part(new THREE.CylinderGeometry(0.1, 0.1, 0.03, 14).rotateZ(Math.PI / 2), brass, -0.17, 0, sd * 0.1, key); w.scale.set(1, 1, 1); }
    lb.add(key);
    loco.userData.key = key;
    addWheels(lb, [-0.42, 0.42], 0.2, { wheelMat: wood, hubMat: body, spokes: false });
    loco.userData.eyes = addFace(lb, 0.705, 0.64, 0);
  } else if (engine === 'dino') {
    // a dinosaur engine: a painted boiler body with orange plates along its back, a long neck curving up
    // from the front to a smiling head (that puffs the steam from its nose), and a tail behind the cab
    const plate = m('#ff9a3c', { roughness: 0.6, metalness: 0 }), belly = m('#f4e6c0', { roughness: 0.7, metalness: 0 });
    part(new THREE.BoxGeometry(1.5, 0.14, 0.62), dark, 0, 0.3, 0, lb);
    const boiler = part(new THREE.CylinderGeometry(0.29, 0.29, 0.92, 14), body, 0.14, 0.64, 0, lb);
    boiler.rotation.z = Math.PI / 2;
    part(new THREE.BoxGeometry(0.86, 0.1, 0.42), belly, 0.14, 0.4, 0, lb);
    for (const [x, h] of [[0.42, 0.22], [0.18, 0.28], [-0.06, 0.24]]) part(new THREE.ConeGeometry(0.11, h, 4).rotateY(Math.PI / 4).scale(1, 1, 0.35), plate, x, 0.93 + h / 2 - 0.04, 0, lb);
    const neck = part(new THREE.CylinderGeometry(0.11, 0.16, 0.62, 10), body, 0.66, 0.92, 0, lb);
    neck.rotation.z = -0.55;
    const head = part(new THREE.SphereGeometry(0.2, 12, 10), body, 0.86, 1.22, 0, lb);
    head.scale.set(1.35, 0.85, 0.95);
    part(new THREE.SphereGeometry(0.03, 6, 4), dark, 1.1, 1.2, 0.07, lb); // nostrils
    part(new THREE.SphereGeometry(0.03, 6, 4), dark, 1.1, 1.2, -0.07, lb);
    part(new THREE.BoxGeometry(0.52, 0.62, 0.66), cab, -0.5, 0.72, 0, lb);
    part(new THREE.BoxGeometry(0.66, 0.06, 0.78), dark, -0.5, 1.06, 0, lb);
    for (const z of [-0.335, 0.335]) part(new THREE.BoxGeometry(0.24, 0.2, 0.02), m('#bfe6ff', { emissive: '#ffe9a8', emissiveIntensity: 0.3 }), -0.47, 0.85, z, lb);
    const tail = part(new THREE.ConeGeometry(0.13, 0.5, 8), body, -0.98, 0.62, 0, lb);
    tail.rotation.z = Math.PI / 2 + 0.35;
    const lamp = part(new THREE.SphereGeometry(0.06, 8, 6), m('#fff6c2', { emissive: '#ffe680', emissiveIntensity: 1.2 }), 0.62, 0.52, 0, lb);
    lamp.castShadow = false;
    addWheels(lb, [-0.45, 0.0, 0.45], 0.16);
    loco.userData.eyes = addFace(lb, 1.13, 1.27, 0.25, 0.55); // on the front of its head
  } else {
    const cream = m('#fff1cf');
    part(new THREE.BoxGeometry(1.5, 0.14, 0.62), dark, 0, 0.3, 0, lb);
    part(new RoundedBoxGeometry(1.46, 0.05, 0.76, 1, 0.02), cream, 0.02, 0.4, 0, lb); // running board
    const boiler = part(new THREE.CylinderGeometry(0.28, 0.28, 0.95, 24), body, 0.18, 0.62, 0, lb);
    boiler.rotation.z = Math.PI / 2;
    for (const x of [-0.1, 0.17, 0.44]) { const band = part(new THREE.CylinderGeometry(0.288, 0.288, 0.035, 24), gold, x, 0.62, 0, lb); band.rotation.z = Math.PI / 2; }
    const front = part(new THREE.CylinderGeometry(0.29, 0.3, 0.1, 24), dark, 0.68, 0.62, 0, lb);
    front.rotation.z = Math.PI / 2;
    // chimney with a brass lip, a sand dome, a steam dome and the whistle
    part(new THREE.CylinderGeometry(0.11, 0.09, 0.3, 16), dark, 0.52, 0.99, 0, lb);
    part(new THREE.CylinderGeometry(0.16, 0.11, 0.1, 16), dark, 0.52, 1.14, 0, lb);
    part(new THREE.CylinderGeometry(0.165, 0.165, 0.035, 16), gold, 0.52, 1.2, 0, lb);
    part(new THREE.SphereGeometry(0.12, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), gold, 0.2, 0.87, 0, lb);
    part(new THREE.CylinderGeometry(0.075, 0.09, 0.07, 14), cab, -0.06, 0.92, 0, lb);
    part(new THREE.SphereGeometry(0.075, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), cab, -0.06, 0.955, 0, lb);
    part(new THREE.CylinderGeometry(0.018, 0.018, 0.13, 6), gold, -0.17, 0.98, 0.1, lb);
    part(new THREE.SphereGeometry(0.028, 8, 6), gold, -0.17, 1.05, 0.1, lb);
    for (const z of [-0.27, 0.27]) part(new THREE.CylinderGeometry(0.012, 0.012, 0.86, 6).rotateZ(Math.PI / 2), gold, 0.2, 0.75, z, lb); // handrails
    // cab: rounded corners, a cream stripe, framed windows and an arched roof
    part(new RoundedBoxGeometry(0.52, 0.64, 0.68, 2, 0.05), cab, -0.48, 0.72, 0, lb);
    part(new RoundedBoxGeometry(0.535, 0.05, 0.695, 1, 0.02), cream, -0.48, 0.62, 0, lb);
    const top = part(new THREE.CylinderGeometry(0.42, 0.42, 0.68, 18, 1, false, 0, Math.PI).rotateZ(Math.PI / 2), dark, -0.48, 1.0, 0, lb);
    top.scale.set(1, 0.42, 1);
    part(new RoundedBoxGeometry(0.7, 0.04, 0.86, 1, 0.02), gold, -0.48, 1.0, 0, lb);
    for (const z of [-0.342, 0.342]) {
      part(new RoundedBoxGeometry(0.3, 0.26, 0.02, 1, 0.01), cream, -0.46, 0.82, z, lb);
      part(new THREE.BoxGeometry(0.24, 0.2, 0.035), glass, -0.46, 0.82, z, lb);
    }
    // headlamp in a brass housing
    part(new THREE.CylinderGeometry(0.1, 0.085, 0.12, 14).rotateZ(-Math.PI / 2), gold, 0.68, 0.96, 0, lb);
    const lamp = part(new THREE.SphereGeometry(0.08, 12, 8), m('#fff6c2', { emissive: '#ffe680', emissiveIntensity: 1.2 }), 0.73, 0.96, 0, lb);
    lamp.scale.x = 0.5;
    lamp.castShadow = false;
    // buffer beam with two round buffers, and a low cow-catcher that doesn't cover the smile
    part(new RoundedBoxGeometry(0.07, 0.13, 0.7, 1, 0.02), m('#d63c32'), 0.77, 0.33, 0, lb);
    for (const z of [-0.24, 0.24]) {
      part(new THREE.CylinderGeometry(0.035, 0.035, 0.1, 8).rotateZ(Math.PI / 2), dark, 0.84, 0.34, z, lb);
      part(new THREE.CylinderGeometry(0.07, 0.07, 0.025, 12).rotateZ(Math.PI / 2), dark, 0.9, 0.34, z, lb);
    }
    const catcher = part(new THREE.ConeGeometry(0.33, 0.3, 4), m('#d63c32'), 0.82, 0.2, 0, lb);
    catcher.rotation.set(0, 0, -Math.PI / 2);
    catcher.scale.set(0.4, 1, 0.75);
    addWheels(lb, [-0.45, 0.0, 0.45], 0.16);
    if (!ghost) {
      // coupling rods: a bar along each side joining a crank pin on every wheel, going round with them
      const c = 0.09, wy = 0.16 + 0.12, rodM = m('#9aa3b5', { metalness: 0.7, roughness: 0.3 });
      const rods = [-1, 1].map((sd) => {
        const rod = part(new THREE.BoxGeometry(1.0, 0.045, 0.03), rodM, 0, wy, sd * 0.395, lb);
        for (const x of [-0.45, 0, 0.45]) part(new THREE.CylinderGeometry(0.03, 0.03, 0.05, 8).rotateX(Math.PI / 2), gold, x, 0, 0, rod);
        return rod;
      });
      loco.userData.rods = rods;
      const spin = wheels[0].mesh, r = wheels[0].r;
      const place = () => { const th = spin.rotation.y; for (const rod of rods) rod.position.set(c * Math.cos(th), wy + c * Math.sin(th), rod.position.z); };
      rollers.push(place);
      place();
    }
    // a friendly face on the smokebox: big shiny eyes (they blink), rosy cheeks and a smile
    loco.userData.eyes = addFace(lb, 0.735, 0.64, 0);
  }
  loco.userData.chimney = engine === 'steam' ? new THREE.Vector3(0.52, 1.25, 0) : engine === 'dino' ? new THREE.Vector3(1.12, 1.24, 0) : loco.userData.chimney || null; // electric engines make no steam; the dinosaur puffs it from its nose
  loco.userData.body = lb;
  // the driver leans out of the cab window
  let drv = null;
  if (driver && !ghost && (engine === 'steam' || engine === 'rocket')) {
    drv = bean(0.37, { color: '#ffd8b0', hat: 'driver', scale: 0.78, merge });
    drv.position.set(-0.42, 0.5, 0.27);
    drv.rotation.y = 0.55;
    if (engine === 'rocket') { drv.scale.setScalar(0.66); drv.position.set(-0.03, 0.96, 0); drv.rotation.y = 1.2; } // in the open cockpit
    lb.add(drv);
  }

  // a sleek coach for the bullet train (both cars), the same smooth body and stripe as its engine
  const sleekCar = () => {
    const car = new THREE.Group(), cb = new THREE.Group();
    car.add(cb);
    part(new THREE.BoxGeometry(1.1, 0.12, 0.58), dark, 0, 0.28, 0, cb);
    part(new RoundedBoxGeometry(1.14, 0.6, 0.68, 3, 0.16), body, 0, 0.64, 0, cb);
    part(new THREE.BoxGeometry(1.16, 0.07, 0.7), m(light), 0, 0.5, 0, cb);
    for (const x of [-0.36, -0.12, 0.12, 0.36]) for (const z of [-0.342, 0.342]) part(new THREE.BoxGeometry(0.17, 0.14, 0.02), glass, x, 0.76, z, cb);
    part(new THREE.BoxGeometry(1.1, 0.12, 0.64), m('#3a3a46'), 0, 0.34, 0, cb);
    addWheels(cb, [-0.32, 0.32], 0.12);
    car.userData.body = cb;
    return car;
  };

  // the tram's other sections, matching its engine (instead of the steam train's coach and cargo wagon)
  const tramCar = () => {
    const car = new THREE.Group(), cb = new THREE.Group();
    car.add(cb);
    part(new THREE.BoxGeometry(1.1, 0.14, 0.6), dark, 0, 0.3, 0, cb);
    part(new RoundedBoxGeometry(1.14, 0.62, 0.7, 2, 0.1), body, 0, 0.68, 0, cb);
    part(new THREE.BoxGeometry(1.16, 0.08, 0.72), m(light), 0, 0.5, 0, cb);
    for (const x of [-0.33, 0, 0.33]) for (const z of [-0.352, 0.352]) part(new THREE.BoxGeometry(0.22, 0.2, 0.02), glass, x, 0.81, z, cb);
    part(new RoundedBoxGeometry(1.0, 0.08, 0.62, 2, 0.03), m('#e9e6f2'), 0, 1.02, 0, cb);
    addWheels(cb, [-0.32, 0.32], 0.13);
    car.userData.body = cb;
    return car;
  };

  // the toy engine's wooden wagons: one with a stack of building blocks, one with peg people riding
  const toyCar = (people) => {
    const car = new THREE.Group(), cb = new THREE.Group();
    car.add(cb);
    const wood = m('#d9a86c', { roughness: 0.8, metalness: 0 });
    part(new RoundedBoxGeometry(1.1, 0.14, 0.6, 2, 0.05), wood, 0, 0.32, 0, cb);
    part(new RoundedBoxGeometry(1.04, 0.22, 0.62, 2, 0.05), body, 0, 0.5, 0, cb);
    const toyM = (c) => m(c, { roughness: 0.5, metalness: 0 });
    if (people) {
      ['#ff5a5f', '#3a86ff', '#2fb36b'].forEach((c, i) => {
        const x = -0.32 + i * 0.32;
        part(new THREE.CylinderGeometry(0.1, 0.12, 0.26, 12), toyM(c), x, 0.72, 0, cb);
        part(new THREE.SphereGeometry(0.1, 12, 10), toyM('#ffd9b0'), x, 0.93, 0, cb);
      });
    } else {
      ['#ffd23f', '#3a86ff', '#ff5a5f', '#2fb36b', '#b388ff'].forEach((c, i) => {
        const b = part(new THREE.BoxGeometry(0.24, 0.24, 0.24), toyM(c), -0.28 + (i % 3) * 0.28, 0.73 + (i > 2 ? 0.24 : 0), (i > 2 ? 0 : (i % 2 ? 0.08 : -0.08)), cb);
        b.rotation.y = i * 0.35;
      });
    }
    addWheels(cb, [-0.32, 0.32], 0.17, { wheelMat: wood, hubMat: body, spokes: false });
    car.userData.body = cb;
    return car;
  };


  // the dinosaur engine's wagons: one carries a nest of big spotted eggs, the other a baby dinosaur having a ride
  const dinoCar = (baby) => {
    const car = new THREE.Group(), cb = new THREE.Group();
    car.add(cb);
    part(new THREE.BoxGeometry(1.1, 0.12, 0.6), dark, 0, 0.28, 0, cb);
    part(new RoundedBoxGeometry(1.04, 0.26, 0.64, 2, 0.06), body, 0, 0.47, 0, cb);
    part(new THREE.BoxGeometry(0.96, 0.06, 0.56), m('#c9a35a', { roughness: 1, metalness: 0 }), 0, 0.62, 0, cb); // straw
    if (baby) {
      const skin = m('#8ccf6a', { roughness: 0.6, metalness: 0 });
      part(new THREE.SphereGeometry(0.2, 10, 8), skin, -0.05, 0.74, 0, cb).scale.set(1.3, 0.8, 0.9);
      const neck = part(new THREE.CylinderGeometry(0.06, 0.08, 0.32, 8), skin, 0.2, 0.92, 0, cb);
      neck.rotation.z = -0.5;
      part(new THREE.SphereGeometry(0.1, 10, 8), skin, 0.32, 1.06, 0, cb);
      for (const z of [-0.05, 0.05]) part(new THREE.SphereGeometry(0.018, 6, 4), dark, 0.41, 1.09, z, cb);
    } else {
      const shell = m('#f4ecd6', { roughness: 0.6, metalness: 0 }), spot = m('#8fbf6a', { roughness: 0.6, metalness: 0 });
      for (const x of [-0.24, 0.12]) {
        part(new THREE.SphereGeometry(0.16, 10, 8), shell, x, 0.82, 0, cb).scale.set(1, 1.3, 1);
        for (let k = 0; k < 3; k++) part(new THREE.SphereGeometry(0.035, 6, 4), spot, x + Math.cos(k * 2.1) * 0.14, 0.82 + (k - 1) * 0.07, Math.sin(k * 2.1) * 0.14, cb);
      }
    }
    addWheels(cb, [-0.32, 0.32], 0.13);
    car.userData.body = cb;
    return car;
  };

  // passenger coach
  const ownCars = ['bullet', 'tram', 'toy', 'dino', 'rocket', 'dragon'].includes(engine); // these engines bring their own matching cars
  const car1 = engine === 'bullet' ? sleekCar() : engine === 'tram' ? tramCar() : engine === 'toy' ? toyCar(true) : engine === 'dino' ? dinoCar(true) : engine === 'rocket' ? rocketCar(kit, false) : engine === 'dragon' ? dragonCar(kit, false) : new THREE.Group();
  const c1b = new THREE.Group();
  if (!ownCars) car1.add(c1b);
  const creamM = m('#fff1cf');
  if (!ownCars) {
    part(new THREE.BoxGeometry(1.1, 0.12, 0.6), dark, 0, 0.28, 0, c1b);
    part(new RoundedBoxGeometry(1.06, 0.54, 0.68, 2, 0.05), paint.map ? body : m(light), 0, 0.6, 0, c1b);
    part(new RoundedBoxGeometry(1.08, 0.18, 0.7, 2, 0.04), body, 0, 0.44, 0, c1b);
    part(new RoundedBoxGeometry(1.085, 0.03, 0.705, 1, 0.01), gold, 0, 0.55, 0, c1b); // a brass line
    // arched roof along the length of the coach (a half cylinder lying on its side, flattened), with two vents
    const roof = part(new THREE.CylinderGeometry(0.4, 0.4, 1.14, 20, 1, false, 0, Math.PI), body, 0, 0.86, 0, c1b);
    roof.rotation.z = Math.PI / 2;
    roof.scale.set(0.42, 1, 1);
    for (const x of [-0.28, 0.28]) part(new THREE.CylinderGeometry(0.05, 0.06, 0.06, 10), gold, x, 1.04, 0, c1b);
    part(new RoundedBoxGeometry(1.16, 0.045, 0.82, 1, 0.02), dark, 0, 0.86, 0, c1b); // eaves
    for (const x of [-0.33, 0, 0.33]) for (const z of [-0.34, 0.34]) {
      part(new RoundedBoxGeometry(0.24, 0.22, 0.02, 1, 0.01), creamM, x, 0.7, z, c1b);
      part(new THREE.BoxGeometry(0.18, 0.16, 0.035), glass, x, 0.7, z, c1b);
    }
  }
  if (!ownCars) { addWheels(c1b, [-0.32, 0.32], 0.13); car1.userData.body = c1b; }

  // cargo wagon with colourful boxes (steam only)
  const car2 = engine === 'bullet' ? sleekCar() : engine === 'tram' ? tramCar() : engine === 'toy' ? toyCar(false) : engine === 'dino' ? dinoCar(false) : engine === 'rocket' ? rocketCar(kit, true) : engine === 'dragon' ? dragonCar(kit, true) : new THREE.Group();
  const c2b = new THREE.Group();
  if (!ownCars) car2.add(c2b);
  if (!ownCars) {
    part(new THREE.BoxGeometry(1.1, 0.12, 0.6), dark, 0, 0.28, 0, c2b);
    // an open wooden wagon: plank sides with a gap between the boards and brass corner straps
    const plank = m('#a56a3c', { roughness: 0.8, metalness: 0 });
    part(new THREE.BoxGeometry(1.0, 0.24, 0.6), m('#6b4226', { roughness: 0.8, metalness: 0 }), 0, 0.46, 0, c2b);
    for (const y of [0.41, 0.54]) part(new RoundedBoxGeometry(1.06, 0.105, 0.68, 1, 0.02), plank, 0, y, 0, c2b);
    for (const x of [-0.42, 0.42]) part(new THREE.BoxGeometry(0.07, 0.26, 0.695), gold, x, 0.48, 0, c2b);
    // presents, each with a ribbon
    ['#ffd23f', '#3fa9e0', '#ff6b9a', '#6bd36b'].forEach((c, i) => {
      const box = new THREE.Group();
      box.position.set(-0.3 + (i % 2) * 0.32 + (i > 1 ? 0.28 : 0), 0.71, i % 2 ? 0.12 : -0.12);
      box.rotation.y = i * 0.4;
      c2b.add(box);
      part(new RoundedBoxGeometry(0.26, 0.24, 0.26, 2, 0.025), m(c), 0, 0, 0, box);
      const ribbon = i % 2 ? creamM : m('#e8453c');
      part(new THREE.BoxGeometry(0.05, 0.25, 0.27), ribbon, 0, 0, 0, box);
      part(new THREE.BoxGeometry(0.27, 0.25, 0.05), ribbon, 0, 0, 0, box);
      for (const sd of [-1, 1]) part(new THREE.SphereGeometry(0.035, 8, 6).scale(1.3, 0.8, 0.8), ribbon, sd * 0.04, 0.14, 0, box);
    });
  }
  if (!ownCars) { addWheels(c2b, [-0.32, 0.32], 0.13); car2.userData.body = c2b; }

  const group = new THREE.Group();
  group.add(loco, car1, car2);
  if (loco.userData.key) { const key = loco.userData.key; rollers.push(() => { key.rotation.x = wheels[0].mesh.rotation.y * 0.5; }); }
  // a train was ~140 draw calls, one per little part: merge each car's still parts into a few meshes.
  // Wheels, coupling rods, the blinking eyes, the wind-up key and the driver move, so they stay apart
  // (each merged within itself).
  if (merge && !ghost) {
    const moving = [...wheels.map((w) => w.mesh), loco.userData.eyes, loco.userData.key, loco.userData.flame, drv, ...(loco.userData.rods || [])].filter(Boolean);
    for (const o of moving) o.userData.moving = true;
    for (const part of [loco, car1, car2]) if (part.userData.body) mergeParts(part.userData.body, { skip: (o) => o.userData.moving });
    for (const o of moving) if (o !== drv) mergeParts(o, { uniform: true });
  }
  // turn the wheels by a distance rolled (and the rods and wind-up key with them)
  const roll = (d) => { for (const w of wheels) w.mesh.rotation.y -= d / w.r; for (const f of rollers) f(d); };
  return { group, parts: [loco, car1, car2], offsets: [0, 1.42, 2.72], wheels, roll, color, driver: drv, dispose: () => disposeTree(group) };
}
