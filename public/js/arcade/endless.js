// Endless Express: the picture, the buttons and the sounds. The rules are in endless-core.js.
//
// The strip of land is drawn "immediate mode": every frame, each visible row, tree, coin and piece of track writes
// its place into a handful of instanced meshes (Layer). So there is nothing to create or free while the train
// drives, the number of draw calls stays the same after twenty minutes, and rows can rise and sink freely.
// Rows are drawn relative to `base`, which hops along with the train, so coordinates stay small.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32, opp, turn, WORLDS } from '../level.js';
import { Board, THEMES } from '../world.js';
import { CELL, M, tileSampler, trackGeoms, makeScenery, station, makeTrain, textSprite } from '../models.js';
import { fxTime, fxLight, skyDome, pebbly, addOutlines, bean, mergeParts, puffyCloud, waterMaterial } from '../fx.js';
import { dustOf } from '../ground.js';
import { TRAIN_VMAX } from '../travel.js';
import { horn } from '../audio.js';
import { quality } from '../quality.js';
import { t, key, addStrings } from '../i18n.js';
import zh from '../i18n/zh-endless.js';
import { EndlessRun, COLS, MAX_LEAD, TAIL, SINK, CHAIN, POWERS, BOOST, DX, DR, starsFor, payFor } from './endless-core.js';

addStrings(zh);
const HOW = [
  'The train never stops! Lay track in front of it: left, straight or right, as the driver sees it.',
  'Use the buttons, the arrow keys, a gamepad or your voice. Or draw the track with your finger, starting at the yellow tile.',
  'Stones, trees, water and your own track are in the way. Follow the coins 🪙: they show a safe path.',
  'Stay far ahead of the train and your points count ×2, ×3, up to ×5!',
  '🚀 a burst of speed for double points · ↶ takes back the last piece · 🛡️ saves you once',
];
export const how = [...HOW];
export const voice = true;

const RIM = 2;            // columns of scenery on each side, outside the fence
const AHEAD = 15;         // rows drawn ahead of the camera's middle
const MID = (COLS - 1) / 2;
const COLOR = { L: '#ff8a2a', S: '#2f9bff', R: '#a45cf0' }; // one colour per direction: the button, and its arrow on the ground
const ICON = { magnet: '🧲', slow: '🐢', double: '×2', shield: '🛡️' };
const POWER_COL = { magnet: '#ff5a5f', slow: '#2fb36b', double: '#ffb020', shield: '#3a86ff' };
const POWER_TXT = { magnet: [key('🧲 Magnet!'), key('Coins fly to you')], slow: [key('🐢 Slow time!'), key('A little rest')], double: [key('✨ Double points!'), key('Everything counts twice')], shield: [key('🛡️ Shield!'), key('It saves you once')] };
// what stands on the tiles of each world: a tall thing, a hard thing, and what is outside the fence
const KINDS = {
  meadow:   { tree: ['tree', 1.55], stone: ['rock', 2.1], rim: [['tree', 1.5], ['house', 1.5], ['flowers', 1.4], ['sheep', 1.5]] },
  autumn:   { tree: ['autumnTree', 1.55], stone: ['rock', 2.1], rim: [['autumnTree', 1.5], ['house', 1.5], ['pumpkin', 1.5], ['hay', 1.4]] },
  snow:     { tree: ['pine', 1.4], stone: ['rock', 2.1], rim: [['pine', 1.5], ['house', 1.5], ['snowman', 1.4], ['igloo', 1.3]] },
  desert:   { tree: ['cactus', 1.5], stone: ['rock', 2.1], rim: [['cactus', 1.4], ['palm', 1.4], ['tent', 1.4], ['rock', 1.6]] },
  candy:    { tree: ['cupcake', 1.9], stone: ['gumdrop', 2.6], rim: [['candyCane', 1.6], ['cupcake', 1.5], ['candyCane', 1.3], ['house', 1.5]] },
  mountain: { tree: ['pine', 1.4], stone: ['rock', 2.1], rim: [['pine', 1.5], ['peak', 1.3], ['house', 1.5], ['sheep', 1.5]] },
  garden:   { tree: ['blossomTree', 1.4], stone: ['rock', 2.1], rim: [['blossomTree', 1.4], ['bamboo', 1.4], ['lantern', 1.4], ['flowers', 1.4]] },
  toy:      { tree: ['toyBlocks', 1.35], stone: ['rock', 2.1], rim: [['teddy', 1.3], ['spinTop', 1.3], ['tree', 1.5], ['house', 1.5]] },
  dino:     { tree: ['cycad', 1.5], stone: ['rock', 2.1], rim: [['fern', 1.5], ['palm', 1.4], ['dinoEgg', 1.4], ['cycad', 1.4]] },
  volcano:  { tree: ['pine', 1.4], stone: ['rock', 2.1], rim: [['rock', 1.8], ['pine', 1.4], ['tent', 1.4], ['cactus', 1.4]] },
  reef:     { tree: ['coral', 2.2], stone: ['rock', 2.1], rim: [['seaweed', 1.5], ['coral', 1.4], ['chest', 1.4], ['shell', 1.5]] },
  harbour:  { tree: ['banyan', 1.5], stone: ['crates', 1.7], rim: [['hkTower', 1.3], ['market', 1.4], ['hkFlats', 1.3], ['containers', 1.3], ['banyan', 1.4]] },
  spooky:   { tree: ['crookedTree', 1.5], stone: ['jackLantern', 1.9], rim: [['crookedTree', 1.5], ['mushrooms', 1.5], ['spookLamp', 1.4], ['jackLantern', 1.5], ['cauldron', 1.4]] },
  city:     { tree: ['tree', 1.55], stone: ['rock', 2.1], rim: [['tower', 1.3], ['house', 1.5], ['lamp', 1.4], ['tree', 1.4]] },
  space:    { tree: ['crystal', 2.1], stone: ['moonRock', 1.9], rim: [['crater', 1.4], ['rocket', 1.4], ['dish', 1.4], ['crystal', 1.4]] },
};
const WATER = { snow: 'ice', volcano: 'lava', candy: 'candy', reef: 'goo', space: 'goo', spooky: 'goo' };
const WATER_COL = { water: '#38a8ea', ice: '#bfe3f5', lava: '#ff5a1f', candy: '#ff7fbf', goo: '#59d98e' }; // (the low tier's still water)

const FACING = new Set(['market', 'crates', 'jackLantern', 'hkFlats']); // they have a front: turned to the camera

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = (t) => 1 - (1 - t) ** 3;
const hash = (a, b, c = 0) => { const s = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453; return s - Math.floor(s); };
const mod = (a, n) => ((a % n) + n) % n;
const WHITE = new THREE.Color('#ffffff');

/** One instanced mesh that is filled again every frame: begin(), add() …, end(). */
class Layer {
  constructor(parent, geo, mat, cap, { cast = false, receive = false, tint = false, order = 0, ink = false } = {}) {
    const m = this.mesh = new THREE.InstancedMesh(geo, mat, cap);
    m.frustumCulled = false;
    m.castShadow = cast;
    m.receiveShadow = receive;
    m.renderOrder = order;
    m.raycast = () => {};
    this.ink = ink;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (tint) { m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3); m.instanceColor.setUsage(THREE.DynamicDrawUsage); }
    this.a = m.instanceMatrix.array;
    this.c = tint ? m.instanceColor.array : null;
    this.cap = cap;
    this.n = 0;
    parent.add(m);
  }
  begin() { this.n = 0; }
  /** At x, y, z, turned by `ry`, scaled. */
  add(x, y, z, ry = 0, s = 1, sy = s, color = null) {
    if (this.n >= this.cap) return;
    const a = this.a, o = this.n * 16, c = Math.cos(ry) * s, d = Math.sin(ry) * s;
    a[o] = c; a[o + 1] = 0; a[o + 2] = -d; a[o + 3] = 0;
    a[o + 4] = 0; a[o + 5] = sy; a[o + 6] = 0; a[o + 7] = 0;
    a[o + 8] = d; a[o + 9] = 0; a[o + 10] = c; a[o + 11] = 0;
    a[o + 12] = x; a[o + 13] = y; a[o + 14] = z; a[o + 15] = 1;
    if (color) { const k = this.n * 3; this.c[k] = color.r; this.c[k + 1] = color.g; this.c[k + 2] = color.b; }
    this.n++;
  }
  end() {
    const { mesh, n } = this;
    mesh.count = n;
    mesh.visible = n > 0 && !(this.ink && !quality.t.outlines); // (the frame-rate watchdog may switch outlines off)
    if (!mesh.visible) return;
    mesh.instanceMatrix.clearUpdateRanges();
    mesh.instanceMatrix.addUpdateRange(0, n * 16);
    mesh.instanceMatrix.needsUpdate = true;
    if (this.c) { mesh.instanceColor.clearUpdateRanges(); mesh.instanceColor.addUpdateRange(0, n * 3); mesh.instanceColor.needsUpdate = true; }
  }
}

/** A geometry with one flat colour per vertex, ready to be merged with others. */
function painted(geo, color) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(a, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
function mergePainted(list) {
  const g = mergeGeometries(list);
  for (const o of list) o.dispose();
  return g;
}

/**
 * A Board (world.js) with a strip that never ends in place of an island: the same light, sky, smoke and stars, so it
 * looks like every other board. create() below fills in fit (the camera), draw (one frame) and what is on the land.
 */
class Strip extends Board {
  build() {
    const T = this.theme, Q = this.q = quality.t, { scene } = this;
    scene.background = new THREE.Color(T.sky[1]);
    scene.fog = new THREE.Fog(T.fog, 60, 170);
    this.hemi = new THREE.HemisphereLight(T.hemi[0], T.hemi[1], T.hemiI);
    const sun = this.sun = new THREE.DirectionalLight(T.sun, T.sunI);
    sun.castShadow = true;
    sun.shadow.mapSize.set(Q.shadow, Q.shadow);
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.02;
    sun.shadow.intensity = 0.88;
    scene.add(this.hemi, sun, sun.target);
    if (Q.name !== 'low') { // the cool light from behind
      this.back = new THREE.DirectionalLight(T.back || BACK, T.backI ?? 0.75);
      this.back.position.set(8, 6.4, -10.4);
      scene.add(this.back);
    }
    this.sky = skyOf(T);
    scene.add(this.sky);
  }
  setChoices() {} // no gaps to fill
  update(dt) {
    this.time += dt;
    fxTime.value = this.time;
    fxLight.value = 1;
    this.draw(dt);
    this.updateFxPools(dt);
    this.updatePuffs(dt);
    this.updateLines(dt);
    this.shake = Math.max(0, this.shake - dt);
  }
  frame(aspect, margins) { return this.fit(aspect, margins); }
  /** Everything loose in the air moves along when the land is counted from another row. */
  shift(dz) {
    for (const p of this.puffs) p.pos.z += dz;
    for (const p of [...(this.pools?.confs || []), ...(this.pools?.stars || []), ...(this.lines?.list || [])]) p.pos.z += dz;
  }
}
const BACK = '#a9c8ff';
const SUN = new THREE.Vector3(-9, 21, 12); // the direction every board has its sun in
function skyOf(T) {
  const dir = new THREE.Vector3(SUN.x, 0, SUN.z).normalize();
  dir.y = -0.18;
  return skyDome({ top: T.sky[0], horizon: T.sky[1], bottom: T.skyLow || T.sky[0], sun: T.sun, sunDir: dir, stars: T.stars || 0, wisps: quality.tier !== 'low', wisp: T.wisp || T.cloud, wispI: T.wispI ?? 0.4 });
}

export function create(ctx, opts = {}) {
  how.splice(0, how.length, ...HOW.map((l) => t(l))); // in today's language
  const Q = quality.t, low = Q.name === 'low';
  const run = new EndlessRun({ rng: mulberry32(opts.seed ?? Math.floor(Math.random() * 2 ** 31)) });
  // the host asks a board for its level: the music follows the theme, which changes with the land
  const board = new Strip({ w: COLS, h: 13, theme: run.biomes[0], seed: 1, bare: true, tiles: [], gaps: [], params: { tod: 'day' } }, { color: ctx.color, skin: ctx.skin });
  const { scene, camera, root: world, sun, hemi, back, sky } = board;
  const FOV = camera.fov;
  camera.near = 1;
  const spare = []; // what is not on the board when it is thrown away
  const layers = [];
  const layer = (geo, mat, cap, o) => { const l = new Layer(world, geo, mat, cap, o); layers.push(l); return l; };

  let base = 0;                     // row drawn at z = 0
  let time = 0, playing = false, hold = 0;
  let focus = 0, focusX = 0, minRow = run.minRow; // smoothed, in rows / columns
  const X = (x) => (x - MID) * CELL, Z = (r) => (base - r) * CELL;

  // ---------------------------------------------------------------- light and sky: they drift from world to world
  const moods = new Map(); // biome -> the colours to drift to
  function moodOf(b) {
    if (!moods.has(b)) {
      const T = THEMES[b], s = skyOf(T); // (only its colours: never drawn)
      moods.set(b, {
        fog: new THREE.Color(T.fog), bg: new THREE.Color(T.sky[1]), sun: new THREE.Color(T.sun), sunI: T.sunI,
        up: new THREE.Color(T.hemi[0]), down: new THREE.Color(T.hemi[1]), hemiI: T.hemiI, back: new THREE.Color(T.back || BACK), backI: T.backI ?? 0.75, cloud: new THREE.Color(T.cloud), sky: s.material.uniforms,
      });
    }
    return moods.get(b);
  }
  function drift(b, k) {
    const m = moodOf(b), u = sky.material.uniforms;
    scene.fog.color.lerp(m.fog, k); scene.background.lerp(m.bg, k);
    sun.color.lerp(m.sun, k); sun.intensity += (m.sunI - sun.intensity) * k;
    hemi.color.lerp(m.up, k); hemi.groundColor.lerp(m.down, k); hemi.intensity += (m.hemiI - hemi.intensity) * k;
    if (back) { back.color.lerp(m.back, k); back.intensity += (m.backI - back.intensity) * k; }
    for (const c of cloudMats.values()) c.color.lerp(m.cloud, k);
    for (const n of Object.keys(u)) if (u[n].value?.isColor && m.sky[n]) u[n].value.lerp(m.sky[n].value, k);
    for (const n of ['uStars', 'uWisp']) u[n].value += (m.sky[n].value - u[n].value) * k;
  }

  // ---------------------------------------------------------------- shared shapes
  const paint = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, flatShading: true });
  const box = (w, h, d, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  const ROWS = AHEAD + 24, W = COLS + RIM * 2;
  const tex = (w, h, draw) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    draw(c.getContext('2d'));
    const m = new THREE.CanvasTexture(c);
    m.colorSpace = THREE.SRGBColorSpace;
    m.anisotropy = low ? 1 : 4;
    return m;
  };
  // one tile of ground: a rounded square with a little brushwork, coloured per tile and turned four ways, so no two neighbours match
  const tileMap = tex(256, 256, (g) => {
    const rnd = mulberry32(5);
    g.fillStyle = '#e6e6e6'; g.fillRect(0, 0, 256, 256);
    g.fillStyle = '#fafafa'; g.beginPath(); g.roundRect(3, 3, 250, 250, 30); g.fill(); g.clip();
    for (let i = 0; i < 7; i++) {
      const x = rnd() * 256, y = rnd() * 256, r = 40 + rnd() * 60, f = g.createRadialGradient(x, y, 0, x, y, r), c = i % 2 ? '255,255,255' : '120,120,130';
      f.addColorStop(0, `rgba(${c},0.12)`); f.addColorStop(1, `rgba(${c},0)`);
      g.fillStyle = f; g.fillRect(0, 0, 256, 256);
    }
    g.lineCap = 'round'; g.lineWidth = 3;
    for (const c of ['rgba(110,110,120,0.22)', 'rgba(255,255,255,0.75)']) {
      g.strokeStyle = c; g.beginPath();
      for (let i = 0; i < 26; i++) { const x = rnd() * 256, y = rnd() * 256, a = rnd() * 7, l = 5 + rnd() * 7; g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); }
      g.stroke();
    }
  });
  const tiles = layer(box(CELL, 0.3, CELL, 0, -0.15, 0), new THREE.MeshStandardMaterial({ roughness: 0.95, map: tileMap }), ROWS * W, { receive: true, tint: true });
  // soft shade under everything that stands on it, and the worn bed under the track, like on the painted islands
  const flatQuad = (size) => new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2);
  const paintOn = (map, opacity) => new THREE.MeshBasicMaterial({ map, transparent: true, opacity, depthWrite: false });
  const shade = layer(flatQuad(1), paintOn(tex(64, 64, (g) => {
    const f = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    f.addColorStop(0, 'rgba(255,255,255,1)'); f.addColorStop(0.5, 'rgba(255,255,255,0.55)'); f.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = f; g.fillRect(0, 0, 64, 64);
  }), 0.42), ROWS * 9, { tint: true, order: 1 });
  const soilM = new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true, emissive: '#ffffff', emissiveIntensity: 0.03 });
  const soil = layer(mergePainted([painted(box(W * CELL + 0.3, 1.3, CELL + 0.02, 0, -0.95, 0), '#ffffff'), painted(box(W * CELL + 0.5, 0.3, CELL + 0.02, 0, -0.42, 0), '#e9f3d8')]), new THREE.MeshStandardMaterial({ roughness: 1, vertexColors: true, emissive: '#ffffff', emissiveIntensity: 0.03 }), ROWS, { tint: true });
  const rocks = layer(new THREE.DodecahedronGeometry(1.5, 0), soilM, ROWS * 5, { tint: true });
  // a white fence on both sides: "this is the edge"
  const fence = layer(mergePainted([
    painted(box(0.05, 0.07, CELL, 0, 0.3, 0), '#ffffff'), painted(box(0.05, 0.07, CELL, 0, 0.5, 0), '#ffffff'),
    ...[-0.75, -0.25, 0.25, 0.75].map((z) => painted(box(0.09, 0.62, 0.13, 0, 0.31, z), '#fdfaf2')),
  ]), paint, ROWS * 2, { cast: !low, receive: true });

  // ---------------------------------------------------------------- scenery, made the first time a world comes up
  const protos = new Map();
  /** Turn a model into instanced layers (usually one) with everything painted into its vertices. */
  function proto(key, make, cap, { ink = false, tint = false } = {}) {
    if (protos.has(key)) return protos.get(key);
    const root = make(), lit = new Map();
    root.traverse((o) => {
      if (o.isSprite) o.visible = false;
      const m = o.material;
      if (!o.isMesh || !m?.isMeshStandardMaterial || m.map || m.transparent || m.vertexColors) return;
      if (m.side === THREE.DoubleSide || (m.emissive.getHex() && m.emissiveIntensity > 0)) { // glowing windows and thin sheets become plain paint too
        if (!lit.has(m)) { const c = m.clone(); c.color.lerp(m.emissive, Math.min(0.4, m.emissiveIntensity * 0.4)); c.emissive.set(0); c.side = THREE.FrontSide; lit.set(m, c); }
        o.material = lit.get(m);
      }
    });
    const olds = [];
    root.traverse((o) => { if (o.isMesh) olds.push(o.geometry); });
    root.position.set(0, 0, 0);
    mergeParts(root, { uniform: true });
    root.updateMatrixWorld(true);
    const list = [];
    const solid = [];
    root.traverse((o) => {
      if (!o.isMesh || !o.visible || !o.layers.isEnabled(0) || o.userData.isOutline) return;
      const g = o.geometry.clone().applyMatrix4(o.matrixWorld);
      if (o.material.vertexColors) { solid.push(g.index ? g.toNonIndexed() : g); if (!olds.includes(o.geometry)) olds.push(o.geometry); }
      else list.push(layer(g, o.material.clone(), cap, { receive: true, order: 1 }));
    });
    if (solid.length) {
      const g = mergePainted(solid);
      list.push(layer(g, paint, cap, { cast: true, receive: !low, tint }));
      if (ink && Q.outlines) {
        const holder = new THREE.Mesh(g, paint);
        addOutlines(holder);
        const hull = holder.children[0];
        if (hull) list.push(layer(hull.geometry, hull.material, cap, { ink: true }));
      }
    }
    for (const g of olds) g.dispose();
    for (const m of lit.values()) m.dispose();
    const p = { add(...a) { for (const l of list) l.add(...a); } };
    protos.set(key, p);
    return p;
  }
  const scenery = (b, kind, v = 0) => proto(`${b}:${kind}:${v}`, () => makeScenery(kind, b, [0.21, 0.63][v]), 48, { ink: true });
  const TWO = new Set(['tree', 'autumnTree', 'coral', 'house', 'toyBlocks']); // kinds that come in two colours
  const look = (b, kind, seed) => scenery(b, kind, TWO.has(kind) && seed > 0.5 ? 1 : 0);

  // grass, flowers or pebbles lying flat on the free tiles, so the land isn't bare (nothing to bump into)
  const tuftGeo = mergePainted([
    ...[0, 1, 2, 3].map((i) => painted(new THREE.ConeGeometry(0.05, 0.26, 4).translate(0, 0.12, 0).rotateZ((i - 1.5) * 0.3).rotateY(i * 1.7).translate(i * 0.07 - 0.1, 0, (i % 2) * 0.09), '#ffffff')),
  ]);
  const tufts = layer(tuftGeo, paint, 220, { receive: !low, tint: true });
  const buds = layer(painted(new THREE.IcosahedronGeometry(0.085, 0).scale(1, 0.75, 1).translate(0, 0.09, 0), '#ffffff'), paint, 220, { tint: true });
  const BUDS = ['#ffffff', '#ffd23f', '#ff8fb3', '#c9a2ff'].map((c) => new THREE.Color(c));

  // ponds: a stone rim, and water that moves on the better tiers
  const ponds = layer(painted(new THREE.CylinderGeometry(0.93, 0.98, 0.09, 18).translate(0, 0.045, 0), '#ffffff'), paint, 60, { receive: true, tint: true });
  const pondTop = new THREE.CylinderGeometry(0.7, 0.7, 0.05, 24);
  const flat = low || !Q.water;
  const still = flat ? layer(pondTop, new THREE.MeshStandardMaterial({ roughness: 0.12, metalness: 0.1 }), 60, { receive: true, tint: true }) : null;
  const pool = flat ? [] : Array.from({ length: 34 }, () => { const m = new THREE.Mesh(pondTop, waterMaterial('water')); m.visible = false; m.scale.set(1.2, 1, 1.2); world.add(m); return m; });
  let pooled = 0;
  const waterCols = new Map(Object.entries(WATER_COL).map(([k, c]) => [k, new THREE.Color(c)]));
  const rimCol = { snow: new THREE.Color('#e6eef7'), candy: new THREE.Color('#fff4fa'), volcano: new THREE.Color('#5a4a45') }, rimAny = new THREE.Color('#d2c4a0');

  // ---------------------------------------------------------------- track
  const G = [trackGeoms(0, 2), trackGeoms(0, 1)];
  const beds = [[0, 2], [0, 1]].map(([a, b]) => layer(flatQuad(CELL), new THREE.MeshLambertMaterial({ transparent: true, depthWrite: false, map: tex(128, 128, (g) => {
    const rnd = mulberry32(9), at = tileSampler(a, b).at, P = (q) => [64 + q.x * 64, 64 + q.z * 64];
    for (const [w, c] of [[0.84, 'rgba(255,255,255,0.45)'], [0.74, 'rgba(255,255,255,0.9)'], [0.62, 'rgba(190,190,190,0.8)']]) {
      g.strokeStyle = c; g.lineWidth = w * 128; g.beginPath();
      for (let i = 0; i <= 12; i++) g.lineTo(...P(at(i / 12)));
      g.stroke();
    }
    g.fillStyle = 'rgba(255,255,255,0.9)';
    for (let i = 0; i < 26; i++) { const q = P(at(rnd())), z = rnd() * 7; g.beginPath(); g.arc(q[0] + Math.cos(z) * 52, q[1] + Math.sin(z) * 52, 1.5 + rnd() * 2.5, 0, 7); g.fill(); }
  }) }), 64, { receive: !low, tint: true, order: 2 }));
  const stones = G.map((g) => layer(g.ballast.clone(), pebbly(new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true })), 64, { receive: true, tint: true }));
  const sleepers = G.map((g) => layer(g.sleepers.clone(), new THREE.MeshStandardMaterial({ roughness: 0.85, flatShading: true }), 64, { receive: true, tint: true }));
  const rails = G.map((g) => layer(g.rails.clone(), M.rail(), 64, { cast: !low, receive: true }));
  // the same colours as on every board: grey stones and brown sleepers, and new pieces in the colour of the train
  const oldCol = [new THREE.Color('#b3a59a'), new THREE.Color('#8a5a36')];
  const freshCol = [new THREE.Color(ctx.color).lerp(WHITE, 0.55), new THREE.Color(ctx.color).multiplyScalar(0.8)];
  const samplers = Array.from({ length: 16 }, (_, i) => { const a = i >> 2, b = i & 3; return a === b ? null : tileSampler(a, b); });

  // ---------------------------------------------------------------- coins, power-ups, stations
  const coinGeo = mergePainted([
    painted(new THREE.CylinderGeometry(0.36, 0.36, 0.09, low ? 14 : 22).rotateX(Math.PI / 2), '#ffc531'),
    painted(new THREE.CylinderGeometry(0.27, 0.27, 0.12, low ? 14 : 22).rotateX(Math.PI / 2), '#ffe27a'),
    painted(box(0.09, 0.3, 0.15), '#e79a10'),
  ]);
  const coinM = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.2, emissive: '#c77a00', emissiveIntensity: 0.35 });
  const coins = layer(coinGeo, coinM, 160, { cast: !low });
  if (Q.outlines) { const h = new THREE.Mesh(coinGeo, coinM); addOutlines(h); if (h.children[0]) coins.hull = layer(h.children[0].geometry, h.children[0].material, 160, { ink: true }); }
  // coins swing to and fro instead of spinning, so they never turn into a thin line
  const coinTurn = (k) => view.az + Math.sin(time * 2.2 + k * 0.5) * 0.85;
  const addCoin = (x, y, z, ry, s) => { coins.add(x, y, z, ry, s); coins.hull?.add(x, y, z, ry, s); };

  // a power-up is a round badge that always faces the camera, over a glowing ring on the ground
  const items = Object.keys(ICON).map((kind) => {
    const face = tex(128, 128, (g) => {
      g.fillStyle = '#ffffff'; g.beginPath(); g.arc(64, 64, 62, 0, 7); g.fill();
      g.fillStyle = POWER_COL[kind]; g.beginPath(); g.arc(64, 64, 53, 0, 7); g.fill();
      g.fillStyle = 'rgba(255,255,255,0.28)'; g.beginPath(); g.ellipse(64, 38, 38, 20, 0, 0, 7); g.fill();
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff';
      g.font = kind === 'double' ? '800 60px "Baloo 2", system-ui, sans-serif' : '62px system-ui, sans-serif';
      g.fillText(ICON[kind], 64, 69);
    });
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: face, fog: false, toneMapped: false }));
    s.visible = false;
    world.add(s);
    return { kind, s };
  });
  const glow = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false, map: tex(128, 128, (g) => {
    const f = g.createRadialGradient(64, 64, 20, 64, 64, 62);
    f.addColorStop(0, 'rgba(255,255,255,0.1)'); f.addColorStop(0.72, 'rgba(255,255,255,0.75)'); f.addColorStop(0.8, 'rgba(255,240,150,0.9)'); f.addColorStop(1, 'rgba(255,240,150,0)');
    g.fillStyle = f; g.fillRect(0, 0, 128, 128);
  }) });
  const halos = layer(new THREE.PlaneGeometry(2.1, 2.1).rotateX(-Math.PI / 2), glow, 12, { order: 2 });

  const stationP = () => proto('station', () => {
    const s = station('start', '#2fb36b');
    s.traverse((o) => { if (o.userData.flag) o.visible = false; });
    // the model stands next to a track through x = 0: move it so its platform starts where the station's own tile starts
    for (const c of s.children) c.position.x += 0.38 - 1.98;
    return s;
  }, 6, { ink: true });
  const folkP = (v) => proto('folk' + v, () => bean([0.12, 0.55, 0.83][v], { merge: false }), 14, { ink: false });
  const signs = Array.from({ length: 4 }, () => { const s = textSprite('⭐ +10', { bg: '#2f9e5b', fg: '#ffffff', size: 1.7, border: '#ffffff' }); s.visible = false; world.add(s); return s; });

  // ---------------------------------------------------------------- the cursor: a glowing tile, and an arrow on every tile it may lead to
  const round = (g, x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); };
  const arrow = (g, s, c) => { // points up
    g.beginPath(); g.moveTo(c, c - s); g.lineTo(c + s * 0.95, c + s * 0.05); g.lineTo(c + s * 0.38, c + s * 0.05); g.lineTo(c + s * 0.38, c + s * 0.85); g.lineTo(c - s * 0.38, c + s * 0.85); g.lineTo(c - s * 0.38, c + s * 0.05); g.lineTo(c - s * 0.95, c + s * 0.05); g.closePath();
  };
  const quad = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const decal = (map, order) => { const m = new THREE.Mesh(quad, new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, fog: false, toneMapped: false })); m.renderOrder = order; m.visible = false; world.add(m); return m; };
  const cursorTex = (rim, fill) => tex(256, 256, (g) => {
    g.shadowColor = rim; g.shadowBlur = 22;
    g.lineWidth = 20; g.strokeStyle = rim; round(g, 28, 28, 200, 200, 42); g.stroke();
    g.shadowBlur = 0;
    g.fillStyle = fill; g.fill();
    g.lineWidth = 7; g.strokeStyle = '#ffffff'; round(g, 28, 28, 200, 200, 42); g.stroke();
    g.fillStyle = '#ffffff'; g.strokeStyle = rim; g.lineWidth = 9; g.lineJoin = 'round'; arrow(g, 58, 128); g.stroke(); g.fill();
  });
  const cursorMaps = { ok: cursorTex('#ffb300', 'rgba(255,214,64,0.62)'), bad: cursorTex('#e8332a', 'rgba(255,90,80,0.62)') };
  spare.push(cursorMaps.ok, cursorMaps.bad); // (only one of them is on the board)
  const cursor = decal(cursorMaps.ok, 4);
  const chips = Object.fromEntries(Object.entries(COLOR).map(([c, col]) => [c, decal(tex(128, 128, (g) => {
    g.fillStyle = '#ffffff'; g.beginPath(); g.arc(64, 64, 52, 0, 7); g.fill();
    g.fillStyle = col; g.beginPath(); g.arc(64, 64, 45, 0, 7); g.fill();
    g.fillStyle = '#ffffff'; arrow(g, 28, 64); g.fill();
  }), 3)]));

  // ---------------------------------------------------------------- clouds, smoke, stars
  const cloudMats = new Map(); // the shared cloud paint -> our own copy, which changes colour with the land
  const clouds = Array.from({ length: Math.min(8, Q.clouds + 1) }, (_, i) => {
    let n = 0;
    const c = puffyCloud('#ffffff', () => hash(i, 3, ++n));
    if (!cloudMats.has(c.material)) cloudMats.set(c.material, c.material.clone());
    c.material = cloudMats.get(c.material);
    c.scale.multiplyScalar(1.2 + hash(i, 5) * 0.8);
    world.add(c);
    return { m: c, side: i % 2 ? 1 : -1, x: 15 + hash(i, 1) * 9, y: -7 - hash(i, 2) * 6, z: i * 17 };
  });
  const burst = (x, y, z, n, spread = 0.7) => board.burstStars(x, y, z, n, spread);
  const GOLD = new THREE.Color('#ffd23f');
  // dizzy stars round a crashed engine
  const starShape = new THREE.Shape(Array.from({ length: 10 }, (_, i) => new THREE.Vector2(Math.sin(i * Math.PI / 5) * (i % 2 ? 0.45 : 1), Math.cos(i * Math.PI / 5) * (i % 2 ? 0.45 : 1))));
  const dizzy = layer(new THREE.ShapeGeometry(starShape), new THREE.MeshBasicMaterial({ color: '#ffd23f', side: THREE.DoubleSide, fog: false, toneMapped: false }), 6, { order: 5 });
  // coins on their way to the train (or popping up under it)
  const flying = Array.from({ length: 24 }, () => ({ t: 1, x: 0, z: 0, pull: false }));
  let flyI = 0;

  // ---------------------------------------------------------------- train
  const train = board.train = makeTrain(ctx.color, { skin: ctx.skin, driver: true });
  if (Q.outlines) addOutlines(train.group);
  world.add(train.group);
  const shieldM = new THREE.MeshBasicMaterial({ color: '#7cc4ff', transparent: true, opacity: 0.22, depthWrite: false });
  const bubble = new THREE.Mesh(new THREE.SphereGeometry(1.25, 20, 14), shieldM);
  bubble.renderOrder = 6;
  world.add(bubble);
  const at = { x: 0, z: 0, tx: 0, tz: -1 };
  /** Where the point `back` units behind the front of the train is; before the first piece the line runs on straight. */
  function along(back) {
    let i = run.cur, d = run.u * run.path[i].len * CELL - back;
    while (d < 0 && i > 0) { i--; d += run.path[i].len * CELL; }
    const p = run.path[i], L = p.len * CELL, s = samplers[opp(p.hin) * 4 + p.hout], t = clamp(d / L, 0, 1);
    const q = s.at(t), a = s.at(Math.max(0, t - 0.02)), b = s.at(Math.min(1, t + 0.02)), l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    at.tx = (b.x - a.x) / l; at.tz = (b.z - a.z) / l;
    at.x = X(p.x) + q.x + at.tx * (d - t * L); at.z = Z(p.r) + q.z + at.tz * (d - t * L);
    return at;
  }

  let rolled = 0, chuffed = 0;
  const wind = { train, v: 0 }; // for the board's speed lines
  const wreck = { t: -1, hit: false };
  function placeTrain(dt) {
    const v = run.phase === 'run' && playing && hold <= 0 ? run.speed * CELL : 0;
    const loco = train.parts[0];
    if (wreck.t < 0) {
      train.parts.forEach((part, i) => {
        const p = along(train.offsets[i]);
        part.position.set(p.x, 0.12 + (v ? Math.abs(Math.sin(rolled * 3.1 + i)) * 0.018 : 0), p.z);
        part.rotation.y = Math.atan2(-p.tz, p.tx);
        part.userData.body.rotation.x = Math.sin(rolled * 1.7 + i * 1.3) * 0.012;
        part.userData.body.rotation.z = run.boost > 0 ? 0.04 * (i ? 0.5 : 1) : 0;
      });
      train.roll(v * dt);
      wind.v = v;
      if (run.boost > 0 && !low) { wind.v = Math.max(v, TRAIN_VMAX); board.speedLines(wind, v * dt * 2); }
      rolled += v * dt; chuffed += v * dt;
      if (chuffed > 1.15) {
        chuffed = 0;
        ctx.sfx.chuff();
        const c = loco.userData.chimney;
        if (c) { loco.updateMatrixWorld(); loco.localToWorld(tmpV.copy(c)); board.puff(tmpV.x, tmpV.y, tmpV.z, run.boost > 0 ? 0.75 : 0.5, '#ffffff'); }
      }
    } else crashPose(dt);
    const eyes = loco.userData.eyes, blink = mod(time, 3.4);
    if (eyes && wreck.t < 0) eyes.scale.y = blink < 0.12 ? 0.15 : 1;
    train.driver?.userData.anim(time, dt, wreck.t >= 0 ? 'sad' : run.boost > 0 ? 'cheer' : 'wave');
    bubble.visible = run.power.shield > 0 && wreck.t < 0;
    if (bubble.visible) { bubble.position.set(loco.position.x, 0.75, loco.position.z); bubble.scale.setScalar(1 + Math.sin(time * 4) * 0.03); }
  }
  const tmpV = new THREE.Vector3();

  // ---------------------------------------------------------------- the crash: a hop off the end of the rails, a somersault, a bump, dizzy stars
  function startWreck(e) {
    wreck.t = 0; wreck.hit = false;
    const p = along(0);
    Object.assign(wreck, { x: p.x, z: p.z, dx: DX[e.h], dz: -DR[e.h], ry: Math.atan2(DR[e.h], DX[e.h]) });
    wreck.cars = train.parts.map((c) => ({ x: c.position.x, z: c.position.z, ry: c.rotation.y }));
  }
  function crashPose(dt) {
    const w = wreck;
    w.t += dt;
    const [loco, ...cars] = train.parts, up = 0.62, t = clamp(w.t / up, 0, 1);
    const far = 1.55 * t, y = Math.sin(t * Math.PI) * 1.5, wob = w.t > up ? Math.exp(-(w.t - up) * 4) * Math.sin((w.t - up) * 22) : 0;
    loco.position.set(w.x + w.dx * far, 0.02 + y + Math.abs(wob) * 0.14, w.z + w.dz * far);
    loco.rotation.y = w.ry + ease(t) * (quality.calm ? 0.5 : Math.PI * 2 + 0.55);
    const body = loco.userData.body;
    body.rotation.x = ease(t) * 0.32 + wob * 0.16;
    body.rotation.z = Math.sin(t * Math.PI) * 0.5 - t * 0.06;
    const sq = 1 - Math.max(0, wob) * 0.22;
    body.scale.set(2 - sq, sq, 2 - sq);
    if (loco.userData.eyes) loco.userData.eyes.scale.set(1.25, 1.35, 1.25); // big surprised eyes
    cars.forEach((c, i) => { // the cars bump up behind, one after the other
      const k = ease(clamp((w.t - 0.12 - i * 0.1) / 0.3, 0, 1)), q = w.cars[i + 1], s = i % 2 ? -1 : 1;
      c.position.set(q.x + Math.cos(q.ry) * 0.42 * k, 0.12 + Math.sin(k * Math.PI) * 0.35, q.z - Math.sin(q.ry) * 0.42 * k);
      c.rotation.y = q.ry + s * 0.38 * k;
      c.userData.body.rotation.x = s * 0.2 * k;
    });
    if (w.t > up && !w.hit) {
      w.hit = true;
      ctx.sfx.crash(); ctx.sfx.clatter(); ctx.buzz([80, 40, 80]);
      board.shake = 0.45;
      board.impact(loco.position.x, loco.position.z, 'offtrack');
      burst(loco.position.x, 0.8, loco.position.z, 14);
    }
    if (w.hit) for (let i = 0; i < 4; i++) { const a = w.t * 4 + i * 1.57; dizzy.add(loco.position.x + Math.cos(a) * 0.75, 1.75 + Math.sin(a * 2) * 0.08, loco.position.z + Math.sin(a) * 0.75, a * 1.5, 0.19 * clamp((w.t - up) * 4, 0, 1)); }
  }

  // ---------------------------------------------------------------- one picture of the land
  const colA = new THREE.Color(), NAVY = new THREE.Color('#1d2350'), pal = new Map();
  const palette = (b) => {
    if (!pal.has(b)) { const T = THEMES[b], c = (s) => new THREE.Color(s); pal.set(b, { ground: T.ground.map(c), rim: T.rim.map(c), dirt: c(T.dirt), rock: c(T.rock).lerp(WHITE, 0.12), tuft: c(T.rim[1]).multiplyScalar(0.8), bed: c(dustOf(b, T)).multiplyScalar(0.85), shade: c(T.ground[0]).multiplyScalar(0.3).lerp(NAVY, 0.35) }); }
    return pal.get(b);
  };
  /** Two palettes blended over the last rows before a border. */
  const mix = (out, a, b, k) => (k > 0 ? out.copy(a).lerp(b, k) : out.copy(a));

  function drawLand() {
    pooled = 0;
    for (const it of items) it.s.visible = false;
    const front = focus + AHEAD, from = Math.ceil(minRow - SINK), to = Math.floor(front);
    for (let r = from; r <= to; r++) {
      const row = run.rows.get(r);
      if (!row) continue;
      // rows rise out of the haze far ahead, and sink behind
      const a = clamp((front - r) / 3.2, 0, 1), b = clamp((r - minRow + 1.2) / 1.6, 0, 1);
      const y = -(1 - ease(a)) * 5 - (1 - b) * (1 - b) * 6;
      if (b <= 0) continue;
      const z = Z(r), A = palette(row.biome);
      let k = 0, B = A;
      for (const d of [1, 2, 3]) { const n = run.biomeAt(r + d); if (n !== row.biome && r + d >= 0) { B = palette(n); k = (4 - d) / 4; break; } }
      for (let i = 0; i < W; i++) {
        const x = i - RIM, inside = x >= 0 && x < COLS, j = mod(x + r, 2);
        mix(colA, (inside ? A.ground : A.rim)[j], (inside ? B.ground : B.rim)[j], k);
        colA.multiplyScalar(0.985 + hash(x, r) * 0.05);
        tiles.add(X(x), y, z, Math.floor(hash(r, x, 3) * 4) * Math.PI / 2, 1, 1, colA);
      }
      soil.add(0, y, z, 0, 1, 1, mix(colA, A.dirt, B.dirt, k));
      mix(colA, A.rock, B.rock, k);
      for (let i = 0; i < 4; i++) { const h = hash(r, i, 7), big = 0.9 + hash(r, i, 9) * 0.75; rocks.add((i - 1.5) * 5.4 + h * 2, y - 0.9 - big * 1.5 - h * 1.2, z + (hash(r, i, 8) - 0.5) * 1.6, h * 6, big, undefined, colA); }
      for (const s of [-1, 1]) fence.add(s * (COLS / 2 + 0.06) * CELL, y, z);
      // outside the fence
      const K = KINDS[row.biome];
      for (const s of [-1, 1]) for (let i = 0; i < RIM; i++) {
        const h = hash(r, s * (i + 1), 1);
        if (h > (i ? 0.62 : 0.4)) continue;
        const [kind, sc] = K.rim[Math.floor(hash(r, s, i + 2) * K.rim.length)];
        const rx = X(s < 0 ? -1 - i : COLS + i) + (hash(r, s, 5) - 0.5) * 0.5, rz = z + (hash(r, s, 6) - 0.5) * 0.5;
        look(row.biome, kind, hash(r, i, s)).add(rx, y, rz, kind === 'house' ? s * -Math.PI / 2 : FACING.has(kind) ? view.az + hash(r, i, 4) - 0.5 : hash(r, i, 4) * 6.28, sc * (0.85 + hash(r, s, 9) * 0.25));
        if (kind !== 'flowers' && kind !== 'crater') shade.add(rx, y + 0.012, rz, 0, 2.1, 1, A.shade);
      }
      for (let x = 0; x < COLS; x++) {
        const q = row.cells[x], px = X(x);
        if (q.block === 'tree' || q.block === 'stone') {
          const [kind, sc] = K[q.block];
          look(row.biome, kind, q.seed).add(px, y, z, FACING.has(kind) ? view.az + q.seed - 0.5 : q.seed * 40, sc * (0.92 + mod(q.seed * 7, 1) * 0.16));
          shade.add(px, y + 0.012, z, 0, 2.3, 1, A.shade);
        } else if (q.block === 'pond') {
          const w = WATER[row.biome] || 'water';
          ponds.add(px, y, z, 0, 1, 1, rimCol[row.biome] || rimAny);
          if (still) still.add(px, y + 0.08, z, 0, 1.2, 1, waterCols.get(w));
          else if (pooled < pool.length) { const m = pool[pooled++]; m.visible = true; m.material = waterMaterial(w); m.position.set(px, y + 0.08, z); }
        }
        if (!q.block && !q.track.length && q.seed < 0.42) {
          const ox = (mod(q.seed * 31, 1) - 0.5) * 1.3, oz = (mod(q.seed * 57, 1) - 0.5) * 1.3;
          tufts.add(px + ox, y, z + oz, q.seed * 90, 1.15, undefined, mix(colA, A.tuft, B.tuft, k));
          if (q.seed < 0.2) for (let i = 0; i < 3; i++) buds.add(px + ox + Math.cos(i * 2.1 + q.seed * 60) * 0.3, y, z + oz + Math.sin(i * 2.1 + q.seed * 60) * 0.3, 0, 1, undefined, BUDS[Math.floor(q.seed * 5 * BUDS.length) % BUDS.length]);
        }
        if (q.coin) addCoin(px, y + 0.72 + Math.sin(time * 2.6 + x + r * 0.7) * 0.07, z, coinTurn(x + r), 1.25);
        if (q.item) {
          const it = items.find((o) => o.kind === q.item && !o.s.visible);
          halos.add(px, y + 0.06, z, time, 0.9 + Math.sin(time * 4) * 0.1);
          if (it) { it.s.visible = true; it.s.position.set(px, y + 1.0 + Math.sin(time * 2.4) * 0.12, z); it.s.scale.setScalar(1.35); }
        }
      }
    }
    for (let i = pooled; i < pool.length; i++) pool[i].visible = false;
    drawStations();
    drawTrack();
    for (const f of flying) {
      if (f.t >= 1) continue;
      const L = train.parts[0].position, e = f.t * f.t;
      if (f.pull) addCoin(f.x + (L.x - f.x) * e, 0.72 + Math.sin(f.t * Math.PI) * 1.1, f.z + (L.z - f.z) * e, time * 14, 1.05 - e * 0.5);
      else addCoin(f.x, 0.9 + ease(f.t) * 1.5, f.z, time * 14, 1.1 * (1 - e));
    }
  }

  function drawStations() {
    let n = 0;
    for (const s of signs) s.visible = false;
    for (const s of run.stations.values()) {
      const front = focus + AHEAD, a = clamp((front - s.r - 1) / 3.2, 0, 1), y = -(1 - ease(a)) * 5;
      if (s.r < minRow - 1 || a <= 0) continue;
      const x = X(s.x), z = Z(s.r + 0.5), ry = s.side > 0 ? 0 : Math.PI;
      stationP().add(x, y, z, ry, 1);
      shade.add(x, y + 0.012, z + 0.9, 0, 2.8, 1, palette(run.biomeAt(s.r)).shade); shade.add(x, y + 0.012, z - 0.9, 0, 2.8, 1, palette(run.biomeAt(s.r)).shade);
      const cheer = s.at !== undefined ? Math.max(0, 1 - (time - s.at) / 2.2) : 0;
      for (let i = 0; i < 4; i++) {
        const dz = [-1.6, 1.6, -1.05, 1.05][i], hop = s.id * 1.7 + i * 1.9;
        const up = cheer > 0 ? Math.abs(Math.sin(time * 9 + hop)) * 0.45 : Math.max(0, Math.sin(time * 2 + hop) - 0.8) * 0.4;
        folkP((s.id + i) % 3).add(x - s.side * 0.68, y + 0.28 + up, z + dz, ry - Math.PI / 2 + Math.sin(time + hop) * 0.25, 1.35, 1.35 * (1 + Math.sin(time * 3 + hop) * 0.03));
      }
      if (!s.done && n < signs.length) { const g = signs[n++]; g.visible = true; g.position.set(x, y + 2.6 + Math.sin(time * 2.2) * 0.1, z); }
    }
  }

  function drawTrack() {
    const t = run.time;
    for (let i = 0; i < run.path.length; i++) {
      const p = run.path[i], bend = p.hin === p.hout ? 0 : 1;
      // the shape is drawn for north-south, or north-east: turn it
      const a = opp(p.hin), b = p.hout, side = bend ? ((a + 1) % 4 === b ? a : b) : a % 2;
      const x = X(p.x), z = Z(p.r), ahead = i > run.cur;
      const age = p.by === 'start' ? 9 : t - p.at, drop = age < 0.26 ? (1 - age / 0.26) ** 2 * 0.9 : 0, sq = age < 0.4 ? 1 + Math.sin(clamp((age - 0.2) / 0.2, 0, 1) * Math.PI) * 0.5 : 1;
      const past = clamp((run.cur + run.u - i - (TAIL - 3)) / 3, 0, 1);
      const y = drop - past * 0.3 + (p.cross ? 0.004 : 0);
      if (p.r < minRow - 0.5) continue;
      const turned = -side * Math.PI / 2, col = ahead && p.by !== 'start' ? freshCol : oldCol;
      beds[bend].add(x, 0.018 - past * 0.3, z, turned, 1, 1, palette(run.biomeAt(p.r)).bed);
      stones[bend].add(x, y, z, turned, 1, sq, col[0]);
      sleepers[bend].add(x, y, z, turned, 1, sq, col[1]);
      rails[bend].add(x, y, z, turned, 1, sq);
    }
  }

  let hinted = null, danger = 0, beat = 0;
  function drawCursor(dt) {
    const c = run.cursor, on = run.phase === 'run', x = X(c.x), z = Z(c.r), bad = run.trapped;
    const rush = danger > 0 ? 1 + danger : 1, pulse = 1 + Math.sin(time * 5 * rush) * 0.045 * rush;
    cursor.visible = on;
    cursor.material.map = bad ? cursorMaps.bad : cursorMaps.ok;
    // it glides to the next tile
    cur.x += (x - cur.x) * (1 - Math.exp(-dt * 22)); cur.z += (z - cur.z) * (1 - Math.exp(-dt * 22));
    cursor.position.set(cur.x, 0.05, cur.z);
    cursor.rotation.y = -c.h * Math.PI / 2;
    cursor.scale.setScalar(2.45 * pulse);
    for (const k of ['L', 'S', 'R']) {
      const h = turn(c.h, k), n = on && run.lead < MAX_LEAD && run.exit(c.x, c.r, h), m = chips[k];
      m.visible = !!n;
      if (!n) continue;
      m.position.set(X(n.x), 0.045, Z(n.r));
      m.rotation.y = -h * Math.PI / 2;
      m.scale.setScalar(1.62 * (k === hinted ? 1.12 + Math.sin(time * 8) * 0.12 : 1));
      m.material.opacity = hinted && k !== hinted ? 0.55 : 0.95;
    }
  }
  const cur = { x: X(run.cursor.x), z: Z(run.cursor.r) };

  // ---------------------------------------------------------------- camera
  const view = { w: 1, h: 1, az: 0.2, el: 0.95, dist: 40, ox: 0, oy: 0, back: 3, ahead: 9, tall: true };
  /** Stand where the whole width of the strip and enough track ahead fit into what the bar and the buttons leave free. */
  function fit(aspect, { top = 0, bottom = 0, left = 0, right = 0, height: h = 800 }) {
    const w = Math.round(aspect * h), tall = h - top - bottom > (w - left - right) * 0.95, side = right > 100;
    const box = { l: left + (tall ? 2 : 12), r: w - right - (tall ? 2 : 12), t: top + (tall ? 44 : 6), b: h - bottom - (tall ? 0 : 4) };
    Object.assign(view, { w, h, tall, az: tall ? 0.16 : 1.17, el: tall ? 0.93 : 0.9, back: tall ? 2.9 : 3.1, ahead: tall ? 8.6 : 8.4 });
    hud.style.cssText = `--t:${top + (side ? 0 : 4)}px;--l:${left}px;--r:${right}px`;
    camera.aspect = w / h;
    camera.fov = FOV;
    camera.clearViewOffset();
    const lim = { x0: 0, x1: 0, y0: 0, y1: 0 };
    const measure = (dist) => {
      stand(0, 0, dist);
      Object.assign(lim, { x0: 1e9, x1: -1e9, y0: 1e9, y1: -1e9 });
      for (const x of [-1, 1]) for (const [r, y] of [[-view.back, 0], [view.ahead, 0], [0, 0.6]]) {
        tmpV.set(x * (COLS / 2 + 0.1) * CELL, y, -r * CELL).project(camera);
        const px = (tmpV.x + 1) / 2 * w, py = (1 - tmpV.y) / 2 * h;
        lim.x0 = Math.min(lim.x0, px); lim.x1 = Math.max(lim.x1, px); lim.y0 = Math.min(lim.y0, py); lim.y1 = Math.max(lim.y1, py);
      }
      return lim.x1 - lim.x0 <= box.r - box.l && lim.y1 - lim.y0 <= box.b - box.t;
    };
    let a = 12, b = 110;
    for (let i = 0; i < 18; i++) { const m = (a + b) / 2; if (measure(m)) b = m; else a = m; }
    measure(b);
    view.dist = b;
    view.ox = (lim.x0 + lim.x1) / 2 - (box.l + box.r) / 2;
    view.oy = (lim.y0 + lim.y1) / 2 - (box.t + box.b) / 2;
    camera.setViewOffset(w, h, view.ox, view.oy, w, h);
    camera.updateProjectionMatrix();
    scene.fog.near = b + 26; scene.fog.far = b + 120;
    follow(0, true);
    return { target: board.camTarget, distance: b };
  }
  /** Look at (tx, tz) on the ground from this far away. */
  function stand(tx, tz, dist) {
    const { az, el } = view;
    camera.position.set(tx + Math.sin(az) * Math.cos(el) * dist, Math.sin(el) * dist, tz + Math.cos(az) * Math.cos(el) * dist);
    camera.lookAt(board.camTarget.set(tx, 0, tz));
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
  }
  board.camTarget = new THREE.Vector3();
  let kick = 0, close = 0;
  function follow(dt, snap = false) {
    const p = run.path[run.cur], at = p.r + DR[p.hout] * (run.u - 0.5), c = run.cursor.r;
    // the train low in the picture; look further ahead when the cursor is far off, and back when the track turns round
    let want = Math.max(at, Math.min(c - view.ahead + 2.2, at + view.back - 1.2));
    if (c < want - view.back + 1.6) want = Math.max(c + view.back - 1.6, at - view.ahead + 3);
    const k = snap ? 1 : 1 - Math.exp(-dt * 2.6);
    focus += (want - focus) * k;
    focusX += (clamp((p.x - MID) * 0.12, -0.4, 0.4) - focusX) * k;
    minRow += (run.minRow - minRow) * (snap ? 1 : 1 - Math.exp(-dt * 3));
    // stay near the origin: hop along, and take what is measured in world units with us
    if (focus - base > 40) {
      const d = 32 * CELL;
      base += 32;
      cur.z += d;
      if (wreck.t >= 0) { wreck.z += d; for (const q of wreck.cars) q.z += d; }
      board.shift(d);
      for (const f of flying) f.z += d;
    }
    kick += ((run.boost > 0 && !quality.calm ? 1 : 0) - kick) * (1 - Math.exp(-dt * 5));
    camera.fov = FOV + kick * 2.5;
    // a crash is worth a closer look
    close += ((wreck.t >= 0 && !quality.calm ? 1 : 0) - close) * (1 - Math.exp(-dt * 4));
    const L = train.parts[0].position, near = close > 0.001 ? close : 0;
    stand((focusX * CELL) * (1 - near) + L.x * near, Z(focus) * (1 - near) + L.z * near, view.dist * (1 - near * 0.45));
    sky.position.copy(camera.position);
    // the shadow box moves in whole texels, so shadow edges don't crawl
    const S = view.tall ? 19 : 21, texel = (S * 2) / Q.shadow, mz = Math.round(Z(focus + 2.6) / texel) * texel;
    if (sun.shadow.camera.right !== S) { Object.assign(sun.shadow.camera, { left: -S, right: S, top: S, bottom: -S, near: 1, far: 90 }); sun.shadow.camera.updateProjectionMatrix(); }
    sun.target.position.set(0, 0, mz);
    sun.position.copy(SUN).add(sun.target.position);
    for (const c of clouds) { const span = 130; c.m.position.set(c.side * c.x, c.y, Z(focus) - 45 + mod(c.z + focus * CELL * 0.75 + time * 0.5 + 40, span) - 40); }
  }

  // ---------------------------------------------------------------- buttons and gauges
  const hud = document.createElement('div'); // points floating up, power-ups, and the red edge when the track runs out
  hud.className = 'ee-hud';
  hud.innerHTML = '<div class="ee-danger"></div><div class="ee-powers"></div><div class="ee-floats"></div>';
  document.querySelector('#panels').append(hud);
  const el = { danger: hud.children[0], powers: hud.children[1], floats: hud.children[2] };
  const big = (c, s) => `<span style="color:${c}">${s}</span>`;
  ctx.controls([
    { a: 'UNDO', icon: '↶', title: t('Undo') },
    { a: 'GO', icon: '🚀', title: t('Go faster'), cls: 'go' },
    { a: 'L', icon: big(COLOR.L, '↰'), label: t('Left') },
    { a: 'S', icon: big(COLOR.S, '⬆'), label: t('Straight') },
    { a: 'R', icon: big(COLOR.R, '↱'), label: t('Right') },
  ]);
  const panel = document.querySelector('.arcade-panel'), pads = Object.fromEntries([...panel.querySelectorAll('[data-a]')].map((b) => [b.dataset.a, b]));
  panel.classList.add('ee-panel');
  pads.UNDO.insertAdjacentHTML('afterend', `<div class="ee-mult" title="${t('Lay track far ahead and your points multiply')}"><b>×1</b><i></i></div>`);
  el.mult = panel.querySelector('.ee-mult'); el.multN = el.mult.children[0]; el.multI = el.mult.children[1];
  const chipsOn = {}; // power-up gauges by kind
  for (const kind of Object.keys(ICON)) {
    const d = document.createElement('div');
    d.className = 'ee-power';
    d.style.setProperty('--c', POWER_COL[kind]);
    d.innerHTML = `<span>${ICON[kind]}</span>`;
    d.hidden = true;
    el.powers.append(d);
    chipsOn[kind] = d;
  }
  /** Play a one-shot CSS animation on an element, from the start. */
  const again = (e, cls) => { e.classList.remove(cls); void e.offsetWidth; e.classList.add(cls); };
  // The buttons act on touch-down: a click only comes when the finger is lifted, too late for a train.
  let handled = false; // this press has been acted on already: its click must not count again
  const press = (e) => {
    handled = false;
    const b = e.target.closest?.('.ee-panel [data-a]');
    if (!b || !playing || !document.querySelector('#modal')?.hidden) return;
    handled = true;
    act(b.dataset.a);
  };
  const click = (e) => { if (handled && e.target.closest?.('.ee-panel [data-a]')) { handled = false; e.stopPropagation(); } };
  document.addEventListener('pointerdown', press, true);
  document.addEventListener('click', click, true);

  // points floating up from where they were won: a few elements used in turn
  const floats = Array.from({ length: 6 }, () => { const s = document.createElement('span'); el.floats.append(s); return s; });
  let floatI = 0;
  function float(text, x, y, z, cls = '') {
    tmpV.set(x, y, z).project(camera);
    const s = floats[floatI = (floatI + 1) % floats.length];
    s.className = '';
    s.textContent = text;
    s.style.left = clamp((tmpV.x + 1) / 2 * view.w, 40, view.w - 40) + 'px';
    s.style.top = (1 - tmpV.y) / 2 * view.h + 'px';
    void s.offsetWidth;
    s.className = 'on ' + cls;
  }

  const shown = {}; // what the gauges show now: the page is only touched when something changes
  const set = (k, v, fn) => { if (shown[k] !== v) { shown[k] = v; fn(v); } };
  function gauges() {
    ctx.hud([{ id: 's', text: `⭐ ${run.score}`, title: t('points') }, { id: 'c', text: `🪙 ${run.coins}`, title: t('Coins') }]);
    const m = run.mult, lo = CHAIN[m - 1], hi = CHAIN[m] ?? lo;
    set('mult', m, (v) => { el.multN.textContent = '×' + v; el.mult.dataset.m = v; });
    set('chain', hi > lo ? Math.round((run.chain - lo) / (hi - lo) * 20) : 20, (v) => { el.multI.style.transform = `scaleX(${v / 20})`; });
    for (const kind of Object.keys(ICON)) {
      const v = run.power[kind];
      set('p' + kind, v > 0 ? (kind === 'shield' ? 1 : Math.ceil(v / POWERS[kind] * 24) / 24) : 0, (n) => { chipsOn[kind].hidden = !n; chipsOn[kind].style.setProperty('--p', n); chipsOn[kind].classList.toggle('ending', kind !== 'shield' && n < 0.25); });
    }
    set('go', run.boost > 0 ? 'on' : run.boostCool > 0 ? 'cool' : run.lead < 2 ? 'low' : 'ready', (v) => { pads.GO.dataset.state = v; });
    set('undo', run.trapped ? 'help' : run.lead > 0 ? 'ready' : 'none', (v) => { pads.UNDO.dataset.state = v; });
    set('hint', hinted, (v) => { for (const a of ['L', 'S', 'R']) pads[a].classList.toggle('hint', a === v); });
    if (run.boostCool > 0) pads.GO.style.setProperty('--p', (1 - run.boostCool / (BOOST.time + BOOST.cool)).toFixed(2));
    set('danger', Math.round(danger * 20) / 20, (v) => { el.danger.style.opacity = v; });
  }

  // ---------------------------------------------------------------- playing
  const told = new Set();
  const teach = (ctx.data.plays || 0) < 3, best = ctx.data.best || 0; // the first runs show which button to press
  let idleFor = 0, coinRow = 0, coinAt = -9, bestSaid = !best, lastBiome = run.biomes[0], waitTold = 0, stopped = 0, lastReal = 0, gap = 16, askedAt = -9;
  function act(a) {
    if (run.phase !== 'run' || !playing) return;
    if (pads[a]) again(pads[a], 'hit');
    if (a === 'UNDO') { if (run.undo()) { ctx.sfx.undo(); idleFor = 0; } return; }
    if (a === 'GO') { if (!run.go()) ctx.sfx.tick(); return; }
    if (a === 'HINT') { askedAt = time; return; }
    if (a !== 'S' && a !== 'L' && a !== 'R') return;
    const r = run.place(a);
    if (r === 'ok') { ctx.sfx.place(); ctx.buzz(8); idleFor = 0; askedAt = -9; }
    else if (r === 'full') { ctx.sfx.tick(); if (time - waitTold > 6) { waitTold = time; const c = run.cursor; float(t('Wait for the train!'), X(c.x), 0.8, Z(c.r), 'note'); } }
  }
  /** A pop-up. On a landscape phone only the headline: a second line would cover the track. */
  const tell = (title, sub, cls, life) => ctx.toast(title, innerHeight < 480 ? '' : sub, cls, { life });

  function events() {
    for (const e of run.events) {
      const x = X(e.x ?? 0), z = Z(e.r ?? 0);
      switch (e.type) {
        case 'coin': {
          const f = flying[flyI = (flyI + 1) % flying.length];
          Object.assign(f, { t: 0, x, z, pull: !!e.pulled });
          coinRow = time - coinAt < 1.6 ? coinRow + 1 : 0;
          coinAt = time;
          ctx.sfx.note(Math.min(5, coinRow));
          if (!e.pulled) burst(x, 0.8, z, 4, 0.4);
          if (e.points > 2) float('+' + e.points, x, 1.2, z, 'coin');
          break;
        }
        case 'cross': float(t('Crossing! +{n}', { n: e.points }), x, 1.4, z, 'good'); burst(x, 0.6, z, 8); ctx.sfx.bell(); break;
        case 'close': float(t('Phew! +{n}', { n: e.points }), x, 1.4, z, 'good'); break;
        case 'station': { const s = run.stations.get(e.id); if (s) s.at = time; float(t('Station! +{n}', { n: e.points }), x, 1.8, z, 'good'); burst(X(s ? s.x : 3), 1.6, z, 18); horn(ctx.skin?.engine); break; }
        case 'power': ctx.sfx.twinkle(); burst(x, 1, z, 14);
          // explained the first time, then only its name: pop-ups hide the track ahead
          if (told.has(e.kind)) float(t(POWER_TXT[e.kind][0]), x, 1.6, z, 'good'); else { told.add(e.kind); tell(t(POWER_TXT[e.kind][0]), t(POWER_TXT[e.kind][1]), 'good', 1.3); }
          break;
        case 'powerEnd': ctx.sfx.undo(); break;
        case 'combo': ctx.sfx.roundWin(); again(el.mult, 'up'); break;
        case 'blocked': {
          ctx.sfx.error(); ctx.buzz(30);
          const c = run.cursor;
          board.puff(X(c.x) + DX[e.h] * 0.9, 0.3, Z(c.r) - DR[e.h] * 0.9, 0.5, '#ffffff');
          pads[e.c].classList.remove('hit');
          again(pads[e.c], 'no');
          if (run.trapped) again(pads.UNDO, 'hit');
          break;
        }
        case 'boost': ctx.sfx.zoom(); horn(ctx.skin?.engine); break;
        case 'shield': {
          ctx.sfx.win(); tell(t('🛡️ Saved!'), t('The shield laid some track'), 'good', 1.6);
          const p = train.parts[0].position;
          burst(p.x, 1, p.z, 24);
          for (const s of e.smashed) for (let i = 0; i < 6; i++) board.puff(X(s.x), 0.5, Z(s.r), 0.6, '#ffffff', true);
          break;
        }
        case 'crash': startWreck(e); horn(ctx.skin?.engine); tell(t('💥 Oh no! The track ran out'), '', 'bad', 1.7); break;
        default:
      }
    }
    run.events.length = 0;
  }

  function finish() {
    playing = false;
    const lines = [`🛤️ ${run.distance} · 🪙 ${run.coins} · 🚉 ${run.visited} · 🔥 ×${run.bestMult}`], stars = starsFor(run.score);
    if (run.bestMult < 2) lines.push(t('💡 Lay track far ahead of the train: that makes your points grow.'));
    else if (run.distance < 40) lines.push(t('💡 Follow the coins: they show a safe path.'));
    else if (!run.visited) lines.push(t('💡 Drive past a station for +10 points.'));
    ctx.over({
      title: run.distance >= 100 ? t('🚂 What a ride!') : t('💥 The track ran out!'), score: run.score, scoreLabel: t('points'),
      time: Math.round(run.time * 10) / 10, stars, win: stars > 0, coins: payFor(run), lines,
    });
  }

  /** One frame, whether or not the train is moving. */
  function draw(dt) {
    time += dt;
    for (const f of flying) if (f.t < 1) f.t += dt / (f.pull ? 0.32 : 0.45);
    follow(dt);
    for (const l of layers) l.begin();
    placeTrain(dt);
    drawLand();
    drawCursor(dt);
    for (const l of layers) l.end();
    drift(run.biomeAt(Math.max(0, focus + 3)), 1 - Math.exp(-dt * 0.9));
    warm();
  }
  /** Get the models of the next world ready while it is still out of sight, one a frame, so nothing stutters at the border. */
  function warm() {
    const b = run.biomeAt(Math.max(0, focus + AHEAD + 12));
    if (warmed.has(b)) return;
    const K = KINDS[b];
    for (const [kind] of [K.tree, K.stone, ...K.rim]) for (const seed of TWO.has(kind) ? [0, 1] : [0]) if (!protos.has(`${b}:${kind}:${seed}`)) { look(b, kind, seed); return; }
    warmed.add(b);
  }
  const warmed = new Set();

  function update(dt) {
    // back from a pause window (or another tab): a moment to look before the train moves on
    const real = performance.now(), wait = real - lastReal;
    if (lastReal && wait > Math.max(600, gap * 6)) hold = 0.9;
    if (lastReal) gap += (Math.min(wait, 400) - gap) * 0.1;
    lastReal = real;
    if ((hold -= dt) > 0) { events(); gauges(); return; }
    if (run.phase === 'run') {
      run.step(dt);
      idleFor += dt;
      const left = run.track / run.speed; // seconds of track in front of the train
      const to = clamp((3 - left) / 2.4, 0, 1);
      danger += (to - danger) * (1 - Math.exp(-dt * 7));
      if (to > 0.05) { // a heartbeat, faster as the end of the track comes near
        beat -= dt;
        if (beat <= 0) {
          beat = 0.95 - to * 0.6;
          ctx.sfx.tick();
          if (!quality.calm) again(el.danger, 'beat');
        }
      } else beat = 0;
      const early = teach && run.time < 40, stuck = time - askedAt < 4 || (idleFor > (early ? 0.7 : 2.6) && run.lead < (early ? MAX_LEAD - 2 : 3));
      hinted = stuck ? (run.trapped ? null : hinted && idleKey === run.path.length + run.nextId ? hinted : run.hint()) : null;
      idleKey = run.path.length + run.nextId;
      const b = run.biomeAt(Math.max(0, run.path[run.cur].r));
      if (b !== lastBiome) {
        lastBiome = b;
        board.level.theme = b; board.theme = { ...THEMES[b], tod: 'day' }; board.dustColor = dustOf(b, THEMES[b]); // the music and the dust change too
        const w = WORLDS.find((o) => o.theme === b);
        tell(`${w.icon} ${t(w.name)}`, '', '', 1.4);
        ctx.sfx.chime();
      }
      if (!bestSaid && run.score > best) { bestSaid = true; tell(t('🎯 New best!'), t('Keep going!'), 'good', 1.3); ctx.sfx.win(); burst(train.parts[0].position.x, 1.4, train.parts[0].position.z, 26); }
    } else { danger = Math.max(0, danger - dt * 2); hinted = null; if ((stopped += dt) > 2.4) { gauges(); finish(); return; } }
    events();
    gauges();
  }
  let idleKey = 0;

  // ---------------------------------------------------------------- fingers and mice
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit = new THREE.Vector3();
  /** The column and row (with fractions) under a point of the screen. */
  function tileAt(p) {
    ndc.set(...p.ndc);
    ray.setFromCamera(ndc, camera);
    return ray.ray.intersectPlane(ground, hit) ? { x: hit.x / CELL + MID, r: base - hit.z / CELL } : null;
  }
  /** The choice whose heading points most along (dx, dr) on the ground, or null if that is backwards. */
  function choiceFor(dx, dr) {
    const l = Math.hypot(dx, dr) || 1;
    let best = null, most = 0.5;
    for (const c of ['S', 'L', 'R']) { const h = turn(run.cursor.h, c), d = (dx * DX[h] + dr * DR[h]) / l; if (d > most) { most = d; best = c; } }
    return best;
  }
  /** A swipe on the glass, as a direction on the ground next to the cursor. */
  function swipeChoice(dx, dy) {
    let best = null, most = 0.6;
    const c = run.cursor, l = Math.hypot(dx, dy);
    const px = (x, r) => { tmpV.set(X(x), 0, Z(r)).project(camera); return [(tmpV.x + 1) / 2 * view.w, (1 - tmpV.y) / 2 * view.h]; };
    const o = px(c.x, c.r);
    for (const k of ['S', 'L', 'R']) { const h = turn(c.h, k), q = px(c.x + DX[h], c.r + DR[h]), vx = q[0] - o[0], vy = q[1] - o[1], d = (vx * dx + vy * dy) / (Math.hypot(vx, vy) * l); if (d > most) { most = d; best = k; } }
    return best;
  }
  const drag = { id: null, x: 0, y: 0, moved: false, draws: false };
  function pointer(type, p) {
    if (!playing || run.phase !== 'run') return;
    if (type === 'down') {
      if (drag.id !== null) return;
      const t = tileAt(p), c = run.cursor;
      // starting next to the cursor draws the track along with the finger; anywhere else is a swipe
      Object.assign(drag, { id: p.id, x: p.x, y: p.y, moved: false, draws: !!t && Math.hypot(t.x - c.x, t.r - c.r) < 1.6 });
      return;
    }
    if (p.id !== drag.id) return;
    if (type === 'cancel') { drag.id = null; return; }
    const dx = p.x - drag.x, dy = p.y - drag.y;
    if (type === 'move') {
      if (drag.draws) {
        if (Math.hypot(dx, dy) < 14 && !drag.moved) return;
        drag.moved = true;
        const t = tileAt(p);
        for (let i = 0; t && i < 3; i++) { // follow the finger, tile by tile
          const c = run.cursor, ex = t.x - c.x, er = t.r - c.r;
          if (Math.max(Math.abs(ex), Math.abs(er)) < 0.62) break;
          const k = choiceFor(ex, er);
          if (!k || !run.exit(c.x, c.r, turn(c.h, k)) || run.lead >= MAX_LEAD) break;
          act(k);
        }
      } else if (Math.hypot(dx, dy) > 34) {
        const k = swipeChoice(dx, dy);
        if (k) act(k);
        Object.assign(drag, { x: p.x, y: p.y, moved: true });
      }
      return;
    }
    drag.id = null;
    if (drag.moved) return;
    const t = tileAt(p), c = run.cursor;
    if (!t) return;
    const ex = t.x - c.x, er = t.r - c.r, far = Math.hypot(ex, er);
    if (far < 0.5) act('S'); // on the cursor itself: go on
    else if (far < 3.4) { const k = choiceFor(ex, er); if (k) act(k); }
  }

  board.fit = fit;
  board.tileZ = Z; // (for tests: where a row is just now)
  board.draw = draw;
  view.w = innerWidth; view.h = innerHeight;
  drift(run.biomes[0], 1);

  return {
    board, core: run, // (core: for tests)
    start() {
      playing = true;
      horn(ctx.skin?.engine);
      gauges();
    },
    update,
    action: act,
    pointer(type, p) { pointer(type, p); return type === 'down'; },
    dispose() {
      document.removeEventListener('pointerdown', press, true);
      document.removeEventListener('click', click, true);
      hud.remove();
      for (const x of spare) x.dispose();
    },
  };
}
