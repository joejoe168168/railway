// Long Train: a railway take on snake. The rules live in snake-core.js; this draws them and takes the steering.
// Everything that comes in numbers is instanced (one draw call per kind of wagon, two for all the track), so a
// train of forty wagons costs a phone about as much as a train of ten.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Board, bareLevel } from '../world.js';
import { CELL, tileSampler, trackGeoms, makeTrain, makeScenery, textSprite } from '../models.js';
import { bean, addOutlines } from '../fx.js';
import { DX, DY, opp, turn as turned, WORLDS } from '../level.js';
import { horn } from '../audio.js';
import { quality } from '../quality.js';
import { t, addStrings } from '../i18n.js';
import zh from '../i18n/zh-snake.js';
import { createGame, step, steer, turn, straight, drain, nextCell, hits, tunnelAt, lastHeading, speed, dropBonus, starsFor, KINDS, GRACE, ROCK_WARN } from './snake-core.js';

addStrings(zh);
const HOW = [
  'The train never stops! Steer it to the waiting passengers and cargo: each one adds a wagon.',
  'Swipe or tap where you want to go. The blue and orange buttons turn left and right. Arrow keys, a gamepad and your voice work too.',
  'Don’t hit rocks, the edge or your own wagons. The bumper 🛟 saves you once.',
  'Drive through the station 🚉 to drop everyone off. A longer train earns many more coins!',
  '⭐ two wagons at once · 🧲 pulls things in · ⏰ slows time · 🌀 tunnels go to each other',
];
export const how = [...HOW];
export const voice = true;
export const padB = true;

const LEFT = '#2f7fe0', RIGHT = '#ff7a1a'; // the two buttons and the two arrows beside the engine
const SIZE = 1.32;                         // cars are a little bigger than on the puzzle boards: easy to see on a phone
const RAIL_Y = 0.12;
const THEME_TOUR = ['meadow', 'candy', 'snow', 'toy', 'desert', 'garden', 'dino', 'autumn', 'reef', 'space', 'city', 'mountain', 'volcano'];
const LOW = new Set(['flowers', 'bush', 'rock', 'pond', 'sheep', 'pumpkin', 'hay', 'gumdrop', 'starfish', 'shell', 'crater', 'moonRock', 'dinoEgg', 'koiPond', 'duckPond', 'teddy', 'spinTop', 'cupcake']);

// ---------- models: painted into one mesh each ----------
const PAINT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.05 });
const col = new THREE.Color();
function painted(geo, color) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  const n = g.attributes.position.count, a = new Float32Array(n * 3);
  col.set(color);
  for (let i = 0; i < n; i++) col.toArray(a, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
const box = (c, w, h, d, x = 0, y = 0, z = 0) => painted(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c);
const rbox = (c, w, h, d, r, x = 0, y = 0, z = 0) => painted(new RoundedBoxGeometry(w, h, d, 2, r).translate(x, y, z), c);
const ball = (c, r, x, y, z, sx = 1, sy = 1, sz = 1) => painted(new THREE.SphereGeometry(r, 12, 9).scale(sx, sy, sz).translate(x, y, z), c);
const cyl = (c, r0, r1, h, x, y, z, n = 14) => painted(new THREE.CylinderGeometry(r0, r1, h, n).translate(x, y, z), c);

/** What waits at the trackside and then rides on its wagon. Bottom at y = 0, about 0.9 long, facing +x. */
const CARGO = [
  // passengers: two happy heads (waiting, they are real little bean people, see newPickup)
  () => [[-0.24, '#ffd166', '#e8453c'], [0.24, '#80deea', '#ff4f9a']].flatMap(([x, skin, hat]) => [
    painted(new THREE.CapsuleGeometry(0.17, 0.16, 5, 12).translate(x, 0.22, 0), skin),
    painted(new THREE.SphereGeometry(0.165, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(x, 0.36, 0), hat), cyl(hat, 0.1, 0.1, 0.025, x + 0.13, 0.37, 0, 10),
    ...[-0.07, 0.07].map((z) => ball('#1d1b2a', 0.034, x + 0.155, 0.28, z))]),
  // a sheep
  () => [ball('#ffffff', 0.27, 0, 0.26, 0, 1.35, 1, 1), ball('#ffffff', 0.15, -0.16, 0.42, 0), ball('#ffffff', 0.16, 0.08, 0.44, 0), ball('#3b3547', 0.15, 0.36, 0.38, 0, 1, 1.1, 0.9), ball('#ffffff', 0.09, 0.33, 0.52, 0),
    ...[-1, 1].flatMap((s) => [ball('#3b3547', 0.06, 0.32, 0.42, s * 0.16, 0.7, 0.6, 1.3), ball('#ffffff', 0.038, 0.47, 0.42, s * 0.06), ball('#1d1b2a', 0.02, 0.503, 0.42, s * 0.06)])],
  // a present
  () => [rbox('#ff5fa2', 0.62, 0.44, 0.52, 0.04, 0, 0.22, 0), rbox('#ff8cc0', 0.68, 0.12, 0.58, 0.03, 0, 0.44, 0), box('#fff2a8', 0.13, 0.51, 0.59, 0, 0.26, 0), box('#fff2a8', 0.69, 0.51, 0.13, 0, 0.26, 0),
    ...[-1, 1].map((s) => painted(new THREE.TorusGeometry(0.1, 0.04, 6, 12).scale(1.2, 1, 1).rotateZ(s * 0.5).translate(s * 0.12, 0.58, 0), '#ffd23f')), ball('#ffd23f', 0.06, 0, 0.53, 0)],
  // oranges
  () => [...[[-0.28, 0.14, -0.13], [0, 0.14, -0.13], [0.28, 0.14, -0.13], [-0.28, 0.14, 0.13], [0, 0.14, 0.13], [0.28, 0.14, 0.13], [-0.14, 0.34, 0], [0.14, 0.34, 0]].map(([x, y, z]) => ball('#ff9524', 0.155, x, y, z)),
    ...[[-0.14, 0.5, 0], [0.14, 0.5, 0], [-0.28, 0.3, 0.16], [0.28, 0.3, -0.14]].map(([x, y, z]) => ball('#3fae4a', 0.06, x, y, z, 1.4, 0.4, 0.8))],
  // logs
  () => [[-0.17, 0.15], [0.17, 0.15], [0, 0.42]].flatMap(([z, y]) => [
    painted(new THREE.CylinderGeometry(0.16, 0.16, 0.94, 10).rotateZ(Math.PI / 2).translate(0, y, z), '#8a5a34'),
    painted(new THREE.CylinderGeometry(0.13, 0.13, 0.97, 10).rotateZ(Math.PI / 2).translate(0, y, z), '#f1cf9a')]),
  // a honey pot
  () => [ball('#ffb01f', 0.3, 0, 0.26, 0, 1.08, 0.9, 1), cyl('#fff2cf', 0.2, 0.23, 0.12, 0, 0.5, 0), cyl('#e8453c', 0.25, 0.25, 0.09, 0, 0.6, 0), ball('#ffffff', 0.12, 0.27, 0.28, 0, 0.5, 0.9, 1.2), ball('#ffb01f', 0.05, 0.335, 0.28, 0)],
  // a cupcake
  () => [cyl('#55b7f5', 0.3, 0.21, 0.28, 0, 0.14, 0), ball('#ffd9ec', 0.33, 0, 0.32, 0, 1, 0.55, 1), ball('#ffc2df', 0.24, 0, 0.46, 0, 1, 0.6, 1), ball('#ffd9ec', 0.14, 0, 0.58, 0, 1, 0.7, 1), ball('#e63946', 0.085, 0, 0.7, 0),
    ...['#ffd23f', '#6bd36b', '#8a5cf0', '#3fa9e0', '#ff7a1a'].map((c, i) => ball(c, 0.035, Math.cos(i * 1.26) * 0.28, 0.41, Math.sin(i * 1.26) * 0.28))],
  // a rubber duck
  () => [ball('#ffd93b', 0.28, -0.04, 0.24, 0, 1.3, 0.85, 1), painted(new THREE.ConeGeometry(0.13, 0.26, 8).rotateZ(1.0).translate(-0.4, 0.36, 0), '#ffd93b'), ball('#ffd93b', 0.2, 0.2, 0.52, 0), ball('#ff8a1f', 0.09, 0.4, 0.49, 0, 1.2, 0.5, 1),
    ...[-1, 1].flatMap((s) => [ball('#1d1b2a', 0.036, 0.345, 0.58, s * 0.09), ball('#f5c21f', 0.15, -0.08, 0.28, s * 0.24, 1.3, 0.7, 0.4)])],
];
const TUB = ['#e8453c', '#4cc265', '#8a5cf0', '#ffc93a', '#3fa9e0', '#ff8a2a', '#21b8a6', '#f0559a'];
function wagonGeo(kind) {
  const dark = '#3a3446', tub = TUB[kind], rim = '#' + new THREE.Color(tub).lerp(new THREE.Color('#ffffff'), 0.22).getHexString();
  return mergeGeometries([
    box(dark, 1.12, 0.1, 0.56, 0, 0.24, 0), box(dark, 0.5, 0.07, 0.09, 0.76, 0.24, 0), // chassis and coupling
    ...[-0.34, 0.34].flatMap((x) => [-0.33, 0.33].flatMap((z) => [
      painted(new THREE.CylinderGeometry(0.15, 0.15, 0.08, 14).rotateX(Math.PI / 2).translate(x, 0.16, z), '#4a4358'),
      painted(new THREE.CylinderGeometry(0.06, 0.06, 0.1, 8).rotateX(Math.PI / 2).translate(x, 0.16, z), '#f2c14e')])),
    rbox(tub, 1.14, 0.3, 0.72, 0.06, 0, 0.43, 0), rbox(rim, 1.2, 0.08, 0.78, 0.035, 0, 0.58, 0), box('#5b4a3a', 1.04, 0.03, 0.62, 0, 0.62, 0),
    ...CARGO[kind]().map((g) => g.translate(0, 0.56, 0)),
  ]);
}
const POWER = {
  star: () => {
    const s = new THREE.Shape();
    for (let i = 0; i < 10; i++) { const a = Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 0.25 : 0.52; s[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); }
    return [painted(new THREE.ExtrudeGeometry(s, { depth: 0.12, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 2 }).translate(0, 0, -0.06), '#ffcf2e'),
      ...[-1, 1].map((k) => ball('#5a3a10', 0.045, k * 0.1, 0.05, 0.13, 1, 1.4, 0.5))];
  },
  clock: () => [painted(new THREE.CylinderGeometry(0.46, 0.46, 0.16, 24).rotateX(Math.PI / 2), '#3f8cf0'), painted(new THREE.CylinderGeometry(0.37, 0.37, 0.18, 24).rotateX(Math.PI / 2), '#ffffff'),
    box('#2a2540', 0.05, 0.26, 0.05, 0, 0.12, 0.1), box('#e8453c', 0.2, 0.05, 0.05, 0.09, 0, 0.1), ...[-1, 1].map((k) => ball('#ffcf2e', 0.13, k * 0.3, 0.45, 0))],
  magnet: () => [painted(new THREE.TorusGeometry(0.3, 0.12, 8, 16, Math.PI).rotateZ(Math.PI).translate(0, -0.02, 0), '#e8453c'),
    ...[-1, 1].flatMap((k) => [cyl('#e8453c', 0.12, 0.12, 0.2, k * 0.3, 0.08, 0, 12), cyl('#ffffff', 0.12, 0.12, 0.18, k * 0.3, 0.27, 0, 12)])],
};
const stationGeo = () => {
  const cols = ['#ff5d5d', '#ffd23f', '#3fa9e0', '#6bd36b'], parts = [box('#fff6e0', 1.96, 0.05, 1.96, 0, 0.03, 0)];
  for (let i = 0; i < 4; i++) parts.push(box(i % 2 ? '#e8453c' : '#ffffff', 1.96 - (i >> 1) * 0.16, 0.012, 1.96 - (i >> 1) * 0.16, 0, 0.06 + i * 0.006, 0)); // striped border
  parts.push(box('#fff6e0', 1.5, 0.012, 1.5, 0, 0.09, 0));
  for (const x of [-0.94, 0.94]) for (const z of [-0.94, 0.94]) parts.push(cyl('#7a4bd0', 0.07, 0.09, 2.1, x, 1.05, z, 10), ball('#ffd23f', 0.15, x, 2.16, z));
  // strings of little flags between the poles: open to the sky, so you see the train arrive
  for (let k = 0; k < 4; k++) for (let i = 0; i < 5; i++) {
    const u = -0.72 + i * 0.36, y = 1.93 - 0.18 * (1 - (u / 0.94) ** 2);
    parts.push(painted(new THREE.ConeGeometry(0.15, 0.3, 3).scale(1, 1, 0.25).rotateX(Math.PI).translate(u, y, 0.94).rotateY((k * Math.PI) / 2), cols[(i + k) % 4]));
  }
  return mergeGeometries(parts);
};
const tunnelGeo = () => {
  const parts = [painted(new THREE.SphereGeometry(1.0, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 1.5, 1), '#7d58d6'), ball('#ffd23f', 0.14, 0, 1.55, 0)];
  for (let k = 0; k < 4; k++) {
    parts.push(painted(new THREE.CylinderGeometry(0.56, 0.56, 0.1, 18, 1, false, Math.PI / 2, Math.PI).rotateX(Math.PI / 2).scale(1, 1.7, 1).translate(0, 0, 0.97).rotateY((k * Math.PI) / 2), '#1c1436'),
      painted(new THREE.TorusGeometry(0.6, 0.11, 6, 16, Math.PI).scale(1, 1.6, 1).translate(0, 0, 0.98).rotateY((k * Math.PI) / 2), k % 2 ? '#ffd23f' : '#ff8cc6'));
  }
  return mergeGeometries(parts);
};
const pairGeo = (a, b) => { const k = trackGeoms(a, b); return mergeGeometries([painted(k.ballast.clone(), '#a89c92'), painted(k.sleepers.clone(), '#7a5232'), painted(k.rails.clone(), '#dfe6ec')]); };
/** A whole model as one painted geometry. */
function bake(root) {
  const list = [];
  root.updateMatrixWorld(true);
  root.traverse((o) => { if (o.isMesh) { const g = painted(o.geometry.clone(), o.material.color); g.applyMatrix4(o.matrixWorld); list.push(g); } });
  return mergeGeometries(list);
}
const geos = {};
const geo = (name, make) => geos[name] || (geos[name] = make());

/** A red and white kerb round the field: the edge has to be plain to see in every world. */
function kerbGeo(w, h) {
  const parts = [], W = w * CELL, H = h * CELL, n = w * 2, m = h * 2;
  for (const s of [-1, 1]) {
    for (let i = 0; i < n; i++) parts.push(box(i % 2 ? '#ffffff' : '#e8453c', W / n, 0.2, 0.2, -W / 2 + (i + 0.5) * (W / n), 0.1, s * (H / 2 + 0.1)));
    for (let i = 0; i < m; i++) parts.push(box(i % 2 ? '#ffffff' : '#e8453c', 0.2, 0.2, H / m, s * (W / 2 + 0.1), 0.1, -H / 2 + (i + 0.5) * (H / m)));
    for (const k of [-1, 1]) parts.push(cyl('#ffd23f', 0.17, 0.17, 0.34, s * (W / 2 + 0.1), 0.17, k * (H / 2 + 0.1)));
  }
  return mergeGeometries(parts);
}

// ---------- textures ----------
const tex = {};
function drawn(name, draw) {
  if (tex[name]) return tex[name];
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  draw(c.getContext('2d'));
  tex[name] = new THREE.CanvasTexture(c);
  tex[name].colorSpace = THREE.SRGBColorSpace;
  return tex[name];
}
const ringTex = () => drawn('ring', (x) => { x.beginPath(); x.arc(64, 64, 52, 0, 7); x.fillStyle = 'rgba(255,255,255,0.42)'; x.fill(); x.strokeStyle = 'rgba(48,32,80,0.75)'; x.lineWidth = 20; x.stroke(); x.strokeStyle = '#fff'; x.lineWidth = 11; x.stroke(); });
const arrowTex = () => drawn('arrow', (x) => { x.lineJoin = 'round'; x.lineWidth = 12; x.strokeStyle = x.fillStyle = '#fff'; x.beginPath(); x.moveTo(108, 64); x.lineTo(62, 22); x.lineTo(62, 46); x.lineTo(20, 46); x.lineTo(20, 82); x.lineTo(62, 82); x.lineTo(62, 106); x.closePath(); x.stroke(); x.fill(); });

// ---------- where a car is ----------
// samples of every way through a cell (heading in, heading out), from the same curves the track pieces are made of
const SEG = 24;
const PATHS = [];
for (let h = 0; h < 4; h++) for (let out = 0; out < 4; out++) {
  if (out === opp(h)) { PATHS.push(null); continue; }
  const s = tileSampler(opp(h), out), a = new Float32Array((SEG + 1) * 2);
  for (let i = 0; i <= SEG; i++) { const p = s.at(i / SEG); a[i * 2] = p.x; a[i * 2 + 1] = p.z; }
  PATHS.push(a);
}
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const ease = (k) => 1 - (1 - k) ** 3;
const clamp01 = (k) => Math.max(0, Math.min(1, k));
const noise = (i, k = 0) => { const x = Math.sin(i * 12.9898 + k * 78.233 + 1) * 43758.5453; return x - Math.floor(x); };

export function create(ctx, opts = {}) {
  how.splice(0, how.length, ...HOW.map((l) => t(l))); // in today's language
  const wide = innerWidth >= innerHeight;
  const seed = opts.seed ?? Math.floor(Math.random() * 1e9);
  const g = createGame({ seed, w: wide ? 13 : 8, h: wide ? 8 : 13 });
  const L = { w: g.w, h: g.h };
  const px = (x) => (x - (L.w - 1) / 2) * CELL, pz = (y) => (y - (L.h - 1) / 2) * CELL;

  // ---------- the board of one world ----------
  const themeOf = (n) => THEME_TOUR[(seed + n) % THEME_TOUR.length];
  function newBoard(n) {
    const theme = themeOf(n), all = [];
    for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) all.push({ x, y });
    const level = bareLevel({ ...L, theme, tod: n % 4 === 2 ? 'sunset' : 'day', seed: (seed % 9973) + n * 17, keepClear: all, outside: 0.6 });
    level.scenery = level.scenery.filter((s) => s.y !== L.h || LOW.has(s.kind)); // nothing tall right in front of the near row
    const b = new Board(level, { color: ctx.color });
    const src = bake(makeScenery('rock', theme, 0.4));
    src.computeBoundingBox();
    const size = src.boundingBox.getSize(new THREE.Vector3()), k = 1.55 / Math.max(size.x, size.z);
    src.translate(-(src.boundingBox.min.x + size.x / 2), 0, -(src.boundingBox.min.z + size.z / 2)).scale(k, k * 1.25, k);
    b.rocks = pool(src, 12, b.root);
    const kerb = new THREE.Mesh(kerbGeo(L.w, L.h), PAINT);
    kerb.castShadow = kerb.receiveShadow = true;
    b.root.add(kerb, stage);
    b.train = train; // the board makes the driver move, and toots
    b.mood.driver = 'idle';
    return b;
  }

  // ---------- pooled meshes ----------
  const stage = new THREE.Group(); // everything of ours: it moves from board to board
  const outlined = quality.t.outlines;
  const hullMat = outlined ? new THREE.MeshBasicMaterial({ color: '#33283f', side: THREE.BackSide }) : null;
  if (hullMat) hullMat.onBeforeCompile = (sh) => { sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', 'vec3 transformed = position + normalize(normal) * 0.02;'); };
  function pool(geometry, n, parent, { shadow = true, hull = outlined } = {}) {
    const im = new THREE.InstancedMesh(geometry, PAINT, n);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.count = 0;
    im.castShadow = shadow;
    im.receiveShadow = true;
    im.frustumCulled = false;
    parent.add(im);
    if (hull) {
      // the same cartoon outline the other models have, following the same instances
      const hg = new THREE.BufferGeometry();
      hg.setAttribute('position', geometry.attributes.position);
      const smooth = mergeVertices(hg, 1e-3);
      smooth.computeVertexNormals();
      const h = new THREE.InstancedMesh(smooth, hullMat, n);
      h.instanceMatrix = im.instanceMatrix;
      h.frustumCulled = false;
      h.count = 0;
      h.userData.isOutline = true;
      parent.add(h);
      im.userData.hull = h;
    }
    return im;
  }
  const flush = (im, n) => {
    im.count = n;
    im.visible = n > 0;
    const h = im.userData.hull;
    if (h) { h.count = n; h.visible = n > 0 && quality.t.outlines; }
    if (n) im.instanceMatrix.needsUpdate = true;
  };
  const cells = L.w * L.h;
  const wagonsOf = Array.from({ length: KINDS }, (_, k) => pool(geo('wagon' + k, () => wagonGeo(k)), cells, stage));
  const trackS = pool(geo('trackS', () => pairGeo(0, 2)), cells + 20, stage, { shadow: false, hull: false });
  const trackC = pool(geo('trackC', () => pairGeo(0, 1)), cells + 20, stage, { shadow: false, hull: false });
  const solo = (geometry) => { const m = new THREE.Mesh(geometry, PAINT); m.castShadow = true; m.receiveShadow = true; const grp = new THREE.Group(); grp.add(m); if (outlined) addOutlines(grp); return grp; };
  const flat = (map, color, size) => { const m = new THREE.Mesh(geo('flat', () => new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)), new THREE.MeshBasicMaterial({ map, color, transparent: true, depthWrite: false })); m.scale.setScalar(size); return m; };

  // the player's own engine
  const train = makeTrain(ctx.color, { skin: ctx.skin, driver: true });
  const loco = train.parts[0], body = loco.userData.body, eyes = loco.userData.eyes;
  train.group.remove(train.parts[1], train.parts[2]); // the wagons are ours
  if (outlined) addOutlines(loco);
  const holder = new THREE.Group();
  holder.add(train.group);
  train.group.scale.setScalar(SIZE);
  stage.add(holder);
  const arrows = [flat(arrowTex(), LEFT, 1.0), flat(arrowTex(), RIGHT, 1.0)];
  arrows.forEach((m, i) => { m.renderOrder = 5; m.rotation.y = i ? -Math.PI / 2 : Math.PI / 2; holder.add(m); m.visible = false; });
  const aura = flat(ringTex(), '#ffffff', 1);
  aura.visible = false;
  aura.renderOrder = 3;
  stage.add(aura);

  // ---------- things on the board ----------
  const things = new Map(); // id → { grp, ring, item, kind, x, z, born, gone }
  const spare = new Map();  // name → groups used before
  function newThing(id, name, color, make, x, y) {
    let th = spare.get(name)?.pop();
    if (!th) {
      th = { name, grp: new THREE.Group(), ring: flat(ringTex(), color, 1.75), item: make(), anim: null };
      th.ring.renderOrder = 2;
      th.anim = th.item.userData.anim || null;
    }
    Object.assign(th, { id, x: px(x), z: pz(y), born: now, gone: 0, seed: noise(id) * 6 });
    th.grp.add(th.ring, th.item);
    th.item.position.set(0, 0, 0);
    th.item.rotation.set(0, 0, 0);
    stage.add(th.grp);
    things.set(id, th);
    return th;
  }
  function dropThing(th) {
    stage.remove(th.grp);
    things.delete(th.id);
    if (!spare.has(th.name)) spare.set(th.name, []);
    spare.get(th.name).push(th);
  }
  const cargoItem = (kind) => {
    if (kind === 0) { const b = bean(noise(things.size + now, 3), { scale: 2.1, merge: true }); if (outlined) addOutlines(b, { minSize: 0.2 }); return b; }
    const m = solo(geo('cargo' + kind, () => mergeGeometries(CARGO[kind]())));
    m.children[0].scale.setScalar(1.65);
    m.children[0].rotation.y = -0.9; // turned a little to the camera
    return m;
  };
  let sign = null, signText = '', signThing = null;
  function setSign(text) {
    if (sign) { sign.parent?.remove(sign); sign.material.map.dispose(); sign.material.dispose(); sign = null; }
    signText = text;
    if (!text) return;
    sign = textSprite(text, { bg: '#ffffff', fg: '#7a3bd0', size: 1.9, radius: 50, border: '#ffd23f' });
    sign.position.y = 3;
    sign.renderOrder = 8;
    sign.material.depthTest = false;
    signThing.grp.add(sign);
  }

  // short words that fly up: "+9 🪙", "×3"
  const words = [];
  const wordCache = new Map();
  function say(text, x, z, color = '#ff5fa2') {
    let sp = wordCache.get(text);
    if (!sp) { sp = textSprite(text, { bg: color, fg: '#fff', size: 1.5, radius: 50 }); sp.material.depthTest = false; sp.renderOrder = 9; sp.userData.w = sp.scale.x; sp.userData.h = sp.scale.y; wordCache.set(text, sp); }
    if (!sp.parent) { stage.add(sp); words.push(sp); }
    sp.userData.at = now;
    sp.position.set(x, 1.8, z);
  }

  // ---------- state of the picture ----------
  let now = 0, started = false, lastReal = 0, avgGap = 16;
  let yaw = 0, slipX = 0, slipZ = 0, shownX = 0, shownZ = 0, lastSteps = 0, snap = true;
  let crashAt = -1, crashDone = false, puffAt = 0, blinkAt = 2, jumpAt = -9, showArrows = false, tootAt = -9, arrowsK = 0;
  const waves = [];      // times of recent pick-ups: a happy hop runs down the train
  const loose = [];      // wagons off the train: { kind, x, z, yaw, at, tx, tz, mode }
  const tracks = new Map(); // cell id → { x, y, h, out, born, gone }
  let look = null;       // the piece laid just ahead of the engine
  const pose = { x: 0, z: 0, yaw: 0, size: 1 }, A = { x: 0, z: 0, c: null, t: 0 }, B = { x: 0, z: 0, c: null, t: 0 };
  const dummy = new THREE.Object3D();
  const lookCell = { x: 0, y: 0, h: 0, out: 0, id: 0 };

  /** The point `behind` cells behind the middle of the engine, on the curves the train drives along. */
  function along(behind, o) {
    const v = g.prog - behind;
    let i = v > 1 ? -1 : v >= 0 ? 0 : Math.ceil(-v), c;
    if (i < 0) c = lookCell;
    else if (i < g.cells.length) c = g.cells[i];
    else if (i === g.cells.length && g.gone) c = g.gone;
    else { i = g.cells.length - 1; c = g.cells[i]; }
    const k = v + i, a = PATHS[c.h * 4 + c.out], u = clamp01(k) * SEG, j = Math.min(SEG - 1, Math.floor(u)), f = u - j;
    o.x = px(c.x) + a[j * 2] + (a[j * 2 + 2] - a[j * 2]) * f;
    o.z = pz(c.y) + a[j * 2 + 1] + (a[j * 2 + 3] - a[j * 2 + 1]) * f;
    if (k < 0) { o.x += DX[c.h] * k * CELL; o.z += DY[c.h] * k * CELL; }
    o.c = c; o.t = k;
    return o;
  }
  /** Position, direction and size of a car (it shrinks out of sight inside a tunnel). */
  function carPose(behind) {
    along(behind, A);
    const { x, z, c, t: k } = A;
    pose.size = c.to ? 1 - 0.75 * clamp01((k - 0.15) / 0.4) : c.from ? 1 - 0.75 * clamp01((0.85 - k) / 0.4) : 1;
    if ((c.to && k > 0.55) || (c.from && k < 0.45)) pose.size = 0;
    pose.x = x; pose.z = z;
    if (c.to || c.from) { pose.yaw = Math.atan2(-DY[c.h], DX[c.h]); return pose; }
    along(behind - 0.2, A); along(behind + 0.2, B);
    // (one end of the car on the other side of a tunnel: go by the cell's own direction)
    if (Math.abs(A.x - B.x) + Math.abs(A.z - B.z) > CELL) pose.yaw = Math.atan2(-DY[c.h], DX[c.h]);
    else { pose.yaw = Math.atan2(-(A.z - B.z), A.x - B.x); pose.x = (A.x + B.x + 2 * x) / 4; pose.z = (A.z + B.z + 2 * z) / 4; }
    return pose;
  }

  // ---------- drawing ----------
  function drawTracks() {
    // the cell ahead: which way will the engine go on from there?
    const c = g.cells[0], n = nextCell(g);
    lookCell.x = n.x; lookCell.y = n.y; lookCell.h = c.out;
    const q = g.queue[0];
    lookCell.out = !c.to && q !== undefined && q !== opp(c.out) && tunnelAt(g, n.x, n.y) < 0 && !hits(g, n.x + DX[q], n.y + DY[q]) ? q : c.out;
    for (const [id, k] of tracks) if (!k.gone) k.seen = false;
    const free = !hits(g, n.x, n.y) && !g.over && !g.cells.some((k) => k.x === n.x && k.y === n.y);
    if (look && (!free || look.x !== n.x || look.y !== n.y)) {
      if (!g.cells.some((k) => k.x === look.x && k.y === look.y)) { look.gone = now; tracks.set(-now - Math.random(), look); }
      else for (const k of g.cells) if (k.x === look.x && k.y === look.y && !tracks.has(k.id)) { tracks.set(k.id, look); break; }
      look = null;
    }
    if (free && !look) look = { x: n.x, y: n.y, h: 0, out: 0, born: now, gone: 0, seen: true };
    if (look) { look.h = lookCell.h; look.out = lookCell.out; }
    for (const k of g.cells) {
      let tr = tracks.get(k.id);
      if (!tr) { tr = { x: k.x, y: k.y, h: 0, out: 0, born: now, gone: 0, seen: true }; tracks.set(k.id, tr); }
      tr.h = k.h; tr.out = k.out; tr.seen = true;
    }
    let ns = 0, nc = 0;
    const put = (tr) => {
      let s = Math.min(1, (now - tr.born) / 0.2);
      s = s < 1 ? s * (1.7 - 0.7 * s) : 1; // pops in with a little overshoot
      if (tr.gone) s = 1 - (now - tr.gone) / 0.28;
      if (s <= 0.02) return false;
      const d = (tr.out - tr.h + 4) % 4, side = opp(tr.h);
      dummy.position.set(px(tr.x), 0.012 + (tr.gone ? (s - 1) * 0.15 : 0), pz(tr.y));
      // the curve piece joins sides 0 and 1; turn it until it joins the sides used here
      dummy.rotation.set(0, d === 0 ? -(tr.h % 2) * Math.PI / 2 : -((side + 1) % 4 === tr.out ? side : tr.out) * Math.PI / 2, 0);
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      if (d === 0) { if (ns < trackS.instanceMatrix.count) trackS.setMatrixAt(ns++, dummy.matrix); } else if (nc < trackC.instanceMatrix.count) trackC.setMatrixAt(nc++, dummy.matrix);
      return true;
    };
    for (const [id, tr] of tracks) {
      if (!tr.seen && !tr.gone) tr.gone = now;
      if (!put(tr)) if (tr.gone) tracks.delete(id);
    }
    if (look) put(look);
    flush(trackS, ns); flush(trackC, nc);
  }

  const counts = new Int32Array(KINDS);
  function putWagon(kind) {
    const im = wagonsOf[kind];
    if (counts[kind] >= im.instanceMatrix.count) return;
    dummy.updateMatrix();
    im.setMatrixAt(counts[kind]++, dummy.matrix);
  }
  function drawTrain(dt) {
    counts.fill(0);
    const ck = crashAt >= 0 ? now - crashAt : -1;
    dummy.rotation.order = 'YXZ';
    for (let i = 0; i < g.wagons.length; i++) {
      let behind = i + 1;
      // a crash: the wagons run into each other from the front, hop and tip over
      const d = ck - i * 0.045, e = ck >= 0 && d > 0 ? ease(Math.min(1, d / 0.45)) : 0;
      if (e) behind = Math.max(0.55, behind - e * (0.25 + 0.3 * Math.min(i, 6)));
      const p = carPose(behind);
      if (!p.size) continue;
      let hop = 0;
      for (const w of waves) { const k = (now - w) * 11 - i; if (k > 0 && k < 2) hop = Math.max(hop, Math.sin((k * Math.PI) / 2)); }
      const isNew = i === g.wagons.length - 1 ? clamp01((now - joined) / 0.25) : 1;
      const s = SIZE * p.size * (isNew < 1 ? 0.2 + 0.8 * isNew * (1.6 - 0.6 * isNew) : 1);
      dummy.position.set(p.x, RAIL_Y * p.size + hop * 0.28, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      if (e) {
        const r = noise(i, 1) - 0.5, side = i % 2 ? 1 : -1;
        dummy.position.y += Math.sin(Math.min(1, d / 0.5) * Math.PI) * (0.5 + noise(i, 2) * 0.9) + e * 0.12;
        dummy.position.x += Math.cos(p.yaw + 1.57) * side * e * 0.35; dummy.position.z -= Math.sin(p.yaw + 1.57) * side * e * 0.35;
        dummy.rotation.set(side * e * (0.35 + noise(i, 3) * 0.5), p.yaw + e * r * 2.2, e * r * 0.7);
      }
      dummy.scale.set(s * (1 - hop * 0.08), s * (1 + hop * 0.14), s * (1 - hop * 0.08));
      putWagon(g.wagons[i]);
    }
    for (let i = loose.length - 1; i >= 0; i--) {
      const w = loose[i], k = (now - w.at) / (w.mode === 'drop' ? 0.45 : 0.9);
      if (k >= 1) {
        loose.splice(i, 1);
        if (w.mode === 'drop') { ctx.sfx.ding(); board().burstStars(w.tx, 1.2, w.tz, 5, 0.5); }
        else board().puff(w.x, 0.4, w.z, 0.7, '#ffffff', true);
        continue;
      }
      const u = clamp01(k), up = Math.sin(u * Math.PI);
      dummy.rotation.set(0, w.yaw + u * 4, w.mode === 'drop' ? 0 : u * 5 * w.spin);
      dummy.position.set(w.x + (w.tx - w.x) * u, RAIL_Y + up * (w.mode === 'drop' ? 2.6 : 1.8), w.z + (w.tz - w.z) * u);
      dummy.scale.setScalar(SIZE * (w.mode === 'drop' ? 1 - 0.75 * u * u : 1 - 0.6 * u * u));
      putWagon(w.kind);
    }
    wagonsOf.forEach((im, k) => flush(im, counts[k]));

    // the engine: a late turn slides it over onto the curve instead of jumping there
    const p = carPose(0), k = Math.exp(-dt * 15);
    slipX *= k; slipZ *= k;
    if (snap) { slipX = slipZ = 0; yaw = p.yaw; }
    snap = p.size === 0;
    yaw += wrap(p.yaw - yaw) * (1 - Math.exp(-dt * 24));
    shownX = p.x + slipX; shownZ = p.z + slipZ;
    holder.visible = p.size > 0;
    holder.position.set(shownX, RAIL_Y * p.size, shownZ);
    holder.rotation.y = yaw;
    train.group.scale.setScalar(SIZE * (p.size || 1));
    body.rotation.set(0, 0, 0);
    body.position.set(0, 0, 0);
    if (g.hold > 0 && !g.after && started) body.position.y = Math.abs(Math.sin(now * 9)) * 0.05; // steam up, ready to go
    const j = (now - jumpAt) / 0.45;
    if (j < 1) { body.position.y = Math.sin(j * Math.PI) * 0.35; body.rotation.z = Math.sin(j * Math.PI) * 0.22; }
    if (g.grace > 0 && !g.over) { const f = Math.min(1, g.grace / GRACE); body.rotation.z = -0.16 * f; body.position.x = 0.1 * f; } // brakes!
    if (ck >= 0) {
      const b = Math.sin(Math.min(1, ck / 0.3) * Math.PI), e = ease(Math.min(1, ck / 0.7));
      body.position.set(-0.35 * e - b * 0.3, b * 0.7, 0);
      body.rotation.set(e * 0.28, e * 0.35, e * 0.3 + b * 0.5);
    }
    blinkAt -= dt;
    if (eyes) eyes.scale.y = ck >= 0 ? 0.25 : blinkAt < 0 ? 0.12 : 1;
    if (blinkAt < -0.12) blinkAt = 2 + Math.random() * 3;

    // left and right as the driver sees them, in the colours of the two buttons
    const on = showArrows && !g.over && holder.visible && (!g.hold || started);
    arrowsK += ((on ? 1 : 0) - arrowsK) * Math.min(1, dt * 10);
    arrows.forEach((m, i) => {
      m.visible = arrowsK > 0.05;
      m.material.opacity = 0.85 * arrowsK;
      m.position.set(0.15, 0.28, (i ? 1 : -1) * (1.32 + Math.sin(now * 6) * 0.07));
    });
    const mag = g.active.magnet > 0, star = g.active.star > 0, slow = g.active.clock > 0;
    aura.visible = (mag || star || slow) && holder.visible;
    if (aura.visible) {
      aura.material.color.set(mag ? '#ff5d5d' : star ? '#ffd23f' : '#5fb8ff');
      const left = mag ? g.active.magnet : star ? g.active.star : g.active.clock;
      aura.material.opacity = left < 2 ? 0.35 + 0.35 * Math.sin(now * 16) : 0.75;
      aura.scale.setScalar(mag ? CELL * 4.6 * (0.9 + 0.1 * Math.sin(now * 7)) : 3 + Math.sin(now * 7) * 0.2);
      aura.position.set(shownX, 0.3, shownZ);
    }
  }

  function drawThings(dt) {
    for (const p of g.pickups) if (!things.has(p.id)) newThing(p.id, 'cargo' + p.kind, '#ffffff', () => cargoItem(p.kind), p.x, p.y);
    for (const p of g.powers) if (!things.has(p.id)) newThing(p.id, p.kind, '#ffd23f', () => { const m = solo(geo(p.kind, () => mergeGeometries(POWER[p.kind]()))); m.children[0].scale.setScalar(1.35); return m; }, p.x, p.y).power = p;
    if (g.station && !things.has(g.station.id)) {
      signThing = newThing(g.station.id, 'station', '#ffd23f', () => solo(geo('station', stationGeo)), g.station.x, g.station.y);
      signThing.station = true;
      signThing.ring.visible = false;
    }
    if (g.station) { const n = g.wagons.length + g.pending.length, s = n ? `🚉 +${dropBonus(n)} 🪙` : ''; if (s !== signText) setSign(s); }
    if (g.tunnel) g.tunnel.ends.forEach((e, i) => { const id = g.tunnel.id + (i ? 0.5 : 0); if (!things.has(id)) { const th = newThing(id, 'tunnel', '#c9a2ff', () => solo(geo('tunnel', tunnelGeo)), e.x, e.y); th.tunnel = true; th.ring.visible = false; } });
    let warn = 0;
    for (const th of [...things.values()]) {
      const k = clamp01((now - th.born) / 0.4), pop = k < 1 ? k * (2.1 - 1.1 * k) * (1 + 0.15 * Math.sin(k * Math.PI)) : 1;
      if (th.gone) {
        // picked up: it jumps onto the train (or, out of time, just shrinks away)
        const u = (now - th.gone) / 0.24;
        if (u >= 1) { if (th.station) setSign(''); dropThing(th); continue; }
        th.ring.visible = false;
        const s = 1 - u * 0.8;
        th.item.scale.setScalar(s * (th.base || 1));
        if (th.fly) { th.grp.position.x = th.x + (shownX - th.x) * u; th.grp.position.z = th.z + (shownZ - th.z) * u; th.item.position.y = Math.sin(u * Math.PI) * 1.6; }
        continue;
      }
      const alive = th.station ? g.station?.id === th.id : th.tunnel ? g.tunnel && Math.floor(th.id) === g.tunnel.id : th.power ? g.powers.includes(th.power) : g.pickups.some((p) => p.id === th.id);
      if (!alive) { th.gone = now; continue; }
      th.base ??= th.item.scale.x;
      th.grp.position.set(th.x, 0, th.z);
      th.item.scale.setScalar(Math.max(0.01, pop * th.base));
      if (th.station || th.tunnel) {
        if (th.tunnel && g.tunnel.life < 4) th.item.scale.setScalar(th.base * (1 + 0.06 * Math.sin(now * 14)));
        if (sign && th.station) sign.position.y = 3 + Math.sin(now * 3) * 0.12;
        continue;
      }
      const beat = Math.sin(now * 3.4 + th.seed);
      th.ring.visible = true;
      th.ring.position.y = 0.05;
      th.ring.scale.setScalar(pop * (1.7 + beat * 0.12));
      if (th.power) {
        th.item.position.y = 1.0 + beat * 0.14;
        th.item.rotation.set(-0.55, Math.sin(now * 2.2 + th.seed) * 0.7, 0);
        if (th.power.life < 3) th.item.visible = Math.sin(now * 18) > -0.3; else th.item.visible = true;
      } else if (th.anim) th.anim(now + th.seed, dt, 'wave');
      else { th.item.position.y = Math.max(0, beat) * 0.35; th.item.rotation.y = Math.sin(now * 1.3 + th.seed) * 0.35; }
    }
    // rocks: a red warning on the ground first, then it drops in
    const rk = board().rocks;
    let n = 0;
    for (const r of g.rocks) {
      if (r.t > 0) {
        const m = warns[warn] || (warns[warn] = stage.add(flat(ringTex(), '#ff3b30', 1)).children.at(-1));
        warn++;
        m.visible = true;
        m.renderOrder = 2;
        m.position.set(px(r.x), 0.05, pz(r.y));
        m.scale.setScalar(1.2 + 0.7 * Math.abs(Math.sin((ROCK_WARN - r.t) * 6)));
        if (r.t > 0.35) continue;
      }
      const land = (now - (landed.get(r.id) ?? -9)) / 0.3, sq = land < 1 ? Math.sin(land * Math.PI) * 0.25 : 0;
      dummy.position.set(px(r.x), r.t > 0 ? (r.t / 0.35) ** 2 * 7 : 0, pz(r.y));
      dummy.rotation.set(0, noise(r.id) * 6.3, 0);
      dummy.scale.set(1 + sq, 1 - sq, 1 + sq);
      dummy.updateMatrix();
      rk.setMatrixAt(n++, dummy.matrix);
    }
    flush(rk, n);
    for (let i = warn; i < warns.length; i++) warns[i].visible = false;
    for (let i = words.length - 1; i >= 0; i--) {
      const sp = words[i], u = (now - sp.userData.at) / 1.1;
      if (u >= 1) { stage.remove(sp); words.splice(i, 1); continue; }
      const s = Math.min(1, u * 7) * (1 + Math.max(0, 0.25 - u) * 0.8);
      sp.scale.set(sp.userData.w * s, sp.userData.h * s, 1);
      sp.position.y = 2.6 + ease(u) * 1.7;
      sp.material.opacity = u > 0.7 ? (1 - u) / 0.3 : 1;
    }
  }
  const warns = [], landed = new Map();
  let joined = -9;

  // ---------- what happens ----------
  const POWER_TEXT = { star: ['⭐ Golden star!', 'Two wagons at a time'], clock: ['⏰ Slow motion!', 'Take your time'], magnet: ['🧲 Magnet!', 'It pulls everything in'] };
  const said = new Set();
  function happen(e) {
    const b = board(), sfx = ctx.sfx;
    switch (e.t) {
      case 'go': if (!g.steps && !g.world) horn(ctx.skin?.engine); break;
      case 'turn':
        if (e.late > 0.02) {
          const p = carPose(0);
          slipX = shownX - p.x; slipZ = shownZ - p.z;
          const l = Math.hypot(slipX, slipZ);
          if (l > 1.3) { slipX *= 1.3 / l; slipZ *= 1.3 / l; }
        }
        if (e.saved) { say(t('Phew!'), shownX, shownZ, '#2fb36b'); sfx.boing(); b.puff(shownX, 0.3, shownZ, 0.5, '#ffffff', true); ctx.buzz(20); }
        break;
      case 'pickup': {
        const th = things.get(e.id);
        if (th) { th.gone = now; th.fly = true; }
        sfx.tootUp ? sfx.tootUp(e.combo - 1) : sfx.note(Math.min(5, e.combo - 1));
        ctx.buzz(15);
        waves.push(now);
        if (waves.length > 4) waves.shift();
        jumpAt = now;
        b.burstStars(px(e.x), 1, pz(e.y), 8 + Math.min(10, e.combo * 2), 0.55);
        if (e.n > 1) say('+' + e.n, px(e.x), pz(e.y), '#f2a516');
        else if (e.combo === 3 || (e.combo > 3 && e.combo % 5 === 0)) say(t('{n} in a row!', { n: e.combo }), px(e.x), pz(e.y));
        cheer(1.2);
        break;
      }
      case 'wagon': joined = now; break;
      case 'power': sfx.twinkle(); break;
      case 'tunnel': sfx.twinkle(); if (!said.has('tunnel')) { said.add('tunnel'); tell(t('🌀 Magic tunnels!'), t('In one side, out of the other'), '', 2); } break;
      case 'powerUp': {
        const th = things.get(e.id);
        if (th) { th.gone = now; th.fly = true; th.item.visible = true; }
        sfx.chime();
        b.burstStars(px(e.x), 1, pz(e.y), 20, 0.8);
        tell(...POWER_TEXT[e.kind].map((k) => t(k)), 'good', 1.6);
        break;
      }
      case 'powerEnd': sfx.undo(); break;
      case 'dive': sfx.zoom(); b.burstStars(px(e.x), 1.4, pz(e.y), 8, 0.5); break;
      case 'warn': sfx.tick(); break;
      case 'rock': landed.set(g.rocks.find((r) => r.x === e.x && r.y === e.y)?.id, now); sfx.clatter(); b.shake = Math.max(b.shake, 0.12); for (let i = 0; i < 5; i++) b.puff(px(e.x), 0.2, pz(e.y), 0.4, '#d8cfc4', true); break;
      case 'station':
        horn(ctx.skin?.engine);
        tell(t('🚉 The station is open!'), t('Drive through it, or grow first for more coins'), '', 2.4);
        break;
      case 'deliver': {
        const n = e.kinds.length, gap = Math.min(0.08, 0.95 / Math.max(1, n));
        e.kinds.forEach((kind, i) => {
          const c = e.cells[i], a = PATHS[c.h * 4 + c.out], j = Math.round(0.3 * SEG) * 2;
          loose.push({ kind, x: px(c.x) + a[j], z: pz(c.y) + a[j + 1], yaw: Math.atan2(-DY[c.h], DX[c.h]), at: now + i * gap, tx: px(e.x), tz: pz(e.y), mode: 'drop', spin: 1 });
        });
        b.burstConfetti(px(e.x), pz(e.y), 1.5, 90);
        b.burstStars(px(e.x), 1.5, pz(e.y), 24, 1);
        sfx.roundWin();
        ctx.buzz([30, 40, 30]);
        cheer(3);
        say(`+${e.coins} 🪙`, px(e.x), pz(e.y), '#f2a516');
        tell(t('🎉 {n} wagons delivered!', { n: e.n }), t('+{n} coins', { n: e.coins }), 'good', 1.5);
        break;
      }
      case 'world': {
        // the next stop: everything of ours moves over to a fresh board
        b.root.remove(stage);
        for (const th of [...things.values()]) { if (th.station) setSign(''); dropThing(th); }
        tracks.clear(); look = null; loose.length = 0; landed.clear();
        const nb = newBoard(e.world);
        nb.time = 3; // (no fly-in: the train is on its way)
        nb.animators.forEach((f) => f(nb.time, 0));
        ctx.setBoard(nb); // (disposes the old board)
        b.rocks.dispose();
        nb.burstConfetti(shownX, shownZ, 1.2, 50);
        const w = WORLDS.find((k) => k.theme === themeOf(e.world));
        tell(`${w.icon} ${t('Next stop: {place}', { place: t(w.name) })}`, '', '', 1.6);
        horn(ctx.skin?.engine);
        break;
      }
      case 'bump': {
        jumpAt = now;
        slipX = shownX - carPose(0).x; slipZ = shownZ - pose.z;
        sfx.boing(); sfx.quack();
        ctx.buzz([40, 30, 40]);
        b.shake = 0.2;
        for (let i = 0; i < 10; i++) b.puff(shownX, 0.5, shownZ, 0.5, i % 2 ? '#ffffff' : '#ffd23f', true);
        e.kinds.forEach((kind, i) => { const c = e.cells[i]; loose.push({ kind, x: px(c.x), z: pz(c.y), yaw: Math.atan2(-DY[c.h], DX[c.h]), at: now + i * 0.04, tx: px(c.x) + (noise(i, 5) - 0.5) * 5, tz: pz(c.y) + (noise(i, 6) - 0.5) * 5, mode: 'cut', spin: i % 2 ? 1 : -1 }); });
        tell(t('🛟 Boing! Saved by the bumper'), t('Careful now: it works only once'), '', 2);
        break;
      }
      case 'crash':
        crashAt = now;
        sfx.crash(); sfx.clatter();
        ctx.buzz([80, 40, 80]);
        b.shake = 0.4;
        b.impact(shownX + DX[g.cells[0].out] * 0.9, shownZ + DY[g.cells[0].out] * 0.9, e.what === 'rock' ? 'rock' : 'derail');
        b.burstStars(shownX, 1.6, shownZ, 16, 0.8);
        b.mood.driver = 'sad';
        break;
    }
  }
  /** A pop-up. On a landscape phone only the headline: a second line would cover the far rows of the board. */
  const tell = (title, sub, cls, life) => ctx.toast(title, innerHeight < 480 ? '' : sub, cls, { life });
  let cheerTill = 0;
  const cheer = (sec) => { cheerTill = Math.max(cheerTill, now + sec); };

  function hud() {
    // a narrow phone has room for two chips only (the ring round the engine shows how long a power lasts)
    const chips = [{ id: 'n', text: `🚃 ${g.score}${g.bumper ? ' 🛟' : ''}`, title: t('Wagons picked up') + (g.bumper ? ' · ' + t('Bumper: saves you once') : '') }, { id: 'c', text: `🪙 ${g.coins}`, title: t('Coins') }];
    if (innerWidth > 560) for (const [k, icon] of [['star', '⭐'], ['magnet', '🧲'], ['clock', '⏰']]) if (g.active[k] > 0) chips.push({ id: k, text: `${icon} ${Math.ceil(g.active[k])}`, title: t(POWER_TEXT[k][0]) });
    ctx.hud(chips);
  }
  function finish() {
    crashDone = true;
    const stars = starsFor(g.score), lines = [];
    if (g.longest) lines.push(t('🚂 Longest train: {n} wagons', { n: g.longest }));
    if (g.delivered) lines.push(t('🚉 Delivered: {n} wagons', { n: g.delivered }));
    if (g.world) lines.push(t('🗺️ Worlds visited: {n}', { n: g.world + 1 }));
    ctx.over({
      title: { edge: t('🌾 Off the edge!'), rock: t('🪨 Bonk! A rock'), tail: t('🐍 You caught your own tail!') }[g.over],
      score: g.score, scoreLabel: t('wagons'), time: Math.round(g.time * 10) / 10, stars, win: stars > 0, coins: g.coins, lines,
    });
  }

  // ---------- steering ----------
  const go = (d) => { if (steer(g, d)) { ctx.sfx.click(); ctx.buzz(8); } };
  const side = (a) => { if (turn(g, a)) { ctx.sfx.click(); ctx.buzz(8); } };
  const KEYS = { ArrowUp: 0, KeyW: 0, Numpad8: 0, ArrowRight: 1, KeyD: 1, Numpad6: 1, ArrowDown: 2, KeyS: 2, Numpad5: 2, Numpad2: 2, ArrowLeft: 3, KeyA: 3, Numpad4: 3 };
  /** Was this L / R / S / UNDO sent by a gamepad? Its stick points where to go, like the arrow keys. */
  function padHeading(a) {
    const d = { S: 0, R: 1, UNDO: 2, L: 3 }[a];
    if (d === undefined || !navigator.getGamepads) return -1;
    for (const p of navigator.getGamepads()) {
      if (p && (p.buttons[[12, 15, 13, 14][d]]?.pressed || (d % 2 ? p.axes[0] * (d === 1 ? 1 : -1) : p.axes[1] * (d === 2 ? 1 : -1)) > 0.6)) return d;
    }
    return -1;
  }
  function toot() {
    if (now - tootAt < 0.7) return;
    tootAt = jumpAt = now;
    horn(ctx.skin?.engine);
    for (let i = 0; i < 4; i++) board().puff(shownX, 1.7 + i * 0.15, shownZ, 0.6 + i * 0.1, '#ffffff');
    waves.push(now);
    if (waves.length > 4) waves.shift();
    cheer(1.2);
  }
  // The steering buttons act on touch-down: a click only comes when the finger is lifted, too late for a train.
  let handled = false; // this press has steered already: its click, however late it comes, must not steer again
  const press = (e) => {
    handled = false;
    const b = e.target.closest?.('.arcade-panel [data-a]');
    if (!b || b.disabled || !started || g.over || !document.querySelector('#modal')?.hidden) return;
    handled = true;
    act(b.dataset.a);
  };
  function act(a) { if (a === 'LEFT') side('L'); else if (a === 'RIGHT') side('R'); else if (a === 'TOOT') toot(); }
  document.addEventListener('pointerdown', press, true);
  const touch = opts.buttons ?? (matchMedia('(any-pointer: coarse)').matches || 'ontouchstart' in window);

  const drags = new Map(); // finger → where its last turn was
  function tapped(p) {
    if (!p.point) return;
    const h = lastHeading(g), dx = p.point.x - (shownX / CELL + (L.w - 1) / 2), dy = p.point.y - (shownZ / CELL + (L.h - 1) / 2);
    if (Math.hypot(dx, dy) < 0.9) { toot(); return; }
    // go towards the tapped place: sideways if it lies beside the train
    const aside = h % 2 ? dy : dx, on = h % 2 ? dx * DX[h] : dy * DY[h];
    if (Math.abs(aside) > 0.6 || on < 0) go(h % 2 ? (aside < 0 ? 0 : 2) : (aside < 0 ? 3 : 1));
    else straight(g);
  }

  // ---------- the game object ----------
  let current = null;
  const board = () => game.board || current;
  const game = {
    board: null,
    // closer than usual: the rim is only decoration, and it may be cut off a little at the sides
    frameOpts: { tight: true, elevation: wide ? 58 : 66, get zoom() { const r = innerHeight / innerWidth; return wide ? 1.1 : r > 1.95 ? 1.22 : r > 1.7 ? 1.12 : 1; } },
    core: g, // (for tests)
    start() {
      started = true;
      hud();
      if (touch) {
        const icon = (c, s) => `<span style="color:${c}">${s}</span>`;
        ctx.controls([
          { a: 'LEFT', icon: icon(LEFT, '↰'), label: t('Left') },
          { a: 'TOOT', icon: '📯', label: t('Toot!') },
          { a: 'RIGHT', icon: icon(RIGHT, '↱'), label: t('Right') },
        ]);
        // three across, big: the same in the bar under the board and in the side panel of a landscape phone
        const row = document.querySelector('.arcade-panel .btns');
        if (row) {
          row.style.cssText = 'display:grid;grid-template-columns:1fr 0.62fr 1fr;width:100%;gap:8px';
          for (const b of row.children) b.style.cssText = 'min-height:66px;min-width:0;justify-content:center;touch-action:manipulation';
          ctx.relayout();
        }
        showArrows = true;
      }
      tell(t('All aboard!'), t('Steer to the waiting passengers'), '', 1.6);
    },
    update(dt) {
      // back from a pause window (or another tab): a moment to look before the train moves on
      const real = performance.now(), wait = real - lastReal;
      if (lastReal && wait > Math.max(600, avgGap * 6) && !g.over) g.hold = Math.max(g.hold, 0.9);
      if (lastReal) avgGap += (Math.min(wait, 400) - avgGap) * 0.1;
      lastReal = real;
      now += dt;
      step(g, dt);
      for (const e of drain(g)) happen(e);
      draw(dt);
      board().mood.driver = g.over ? 'sad' : now < cheerTill ? 'cheer' : 'idle';
      const v = g.hold || g.over ? 0 : speed(g) * CELL * dt;
      if (v) {
        train.roll(v / SIZE);
        if (now > puffAt && loco.userData.chimney && holder.visible) {
          puffAt = now + 0.42;
          const c = loco.userData.chimney;
          board().puff(shownX + Math.cos(yaw) * c.x * SIZE, c.y * SIZE + 0.15, shownZ - Math.sin(yaw) * c.x * SIZE, 0.4, '#ffffff');
        }
        if (g.steps !== lastSteps) { lastSteps = g.steps; if (g.steps % 2) ctx.sfx.chuff(); }
      }
      hud();
      if (crashAt >= 0 && !crashDone && now - crashAt > 1.9) finish();
    },
    key(e) {
      const d = KEYS[e.code];
      if (d === undefined || e.ctrlKey || e.metaKey || e.altKey) return false;
      if (!e.repeat) go(d);
      return true; // used: the host must not send it again as left / right
    },
    action(a) {
      if (a === 'LEFT' || a === 'RIGHT' || a === 'TOOT') { if (!handled) act(a); handled = false; return; }
      const d = padHeading(a);
      if (d >= 0) { go(d); return; }
      if (a === 'L' || a === 'R') { if (!touch) showArrows = true; side(a); } // by voice
      else if (a === 'S') straight(g);
      else if (a === 'GO' || a === 'B') toot();
    },
    pointer(type, p) {
      if (type === 'down') { drags.set(p.id, { x: p.x, y: p.y, used: false }); return true; }
      const d = drags.get(p.id);
      if (!d) return false;
      if (type === 'move') {
        // one long wiggle can hold many turns: each is measured from where the last one was
        const dx = p.x - d.x, dy = p.y - d.y, ax = Math.abs(dx), ay = Math.abs(dy);
        if (Math.max(ax, ay) < (d.used ? 30 : 20) || Math.max(ax, ay) < Math.min(ax, ay) * 1.25) return true;
        go(ax > ay ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0));
        Object.assign(d, { x: p.x, y: p.y, used: true });
        return true;
      }
      drags.delete(p.id);
      if (type === 'up' && !d.used && p.moved < 14) tapped(p);
      return true;
    },
    dispose() {
      document.removeEventListener('pointerdown', press, true);
      setSign('');
      for (const sp of wordCache.values()) { sp.material.map.dispose(); sp.material.dispose(); }
      for (const im of [...wagonsOf, trackS, trackC]) { im.userData.hull?.geometry.dispose(); im.dispose(); }
      board().rocks.dispose();
      for (const list of spare.values()) for (const th of list) stage.add(th.grp); // back on the board, so the host frees them with it
      hullMat?.dispose();
    },
  };
  function draw(dt) { drawTracks(); drawTrain(dt); drawThings(dt); }
  current = game.board = newBoard(0);
  yaw = carPose(0).yaw;
  draw(0); // the board is on screen before the first game window closes
  return game;
}
