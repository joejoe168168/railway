// A Board is one complete 3D diorama for a level: terrain, track, scenery,
// stations, missing-piece markers, the train and its effects.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DX, DY, opp, turn, simulate, scatterScenery } from './level.js';
import { ROUTE_START, TRAVEL_STEP, STEPS_PER_SEC, TRAIN_VMAX, stepTrain, travelSteps, winRouteLength } from './travel.js';
import { CELL, M, mat, tileSampler, trackGeoms, trackPiece, bufferStop, makeScenery, station, makeTrain, textSprite, tunnelHill, tunnelPortal } from './models.js';
import { fxTime, fxLight, skyDome, waterMaterial, addOutlines, bean, starTexture, miniIsland, puffyCloud, fadingSprites, mergeParts, disposeTree, shared, HIDDEN_LAYER } from './fx.js';
import { buildIsland, dustOf } from './ground.js';
import { quality } from './quality.js';
import { worldExtras, extraAnimator, drift } from './scenery2.js';
import { critters } from './critters.js';
import { nightSky } from './nightsky.js';
import { weather, weatherFor, weatherTheme } from './weather.js';

export const RIM = 2;
// Clock-driven (online) trains: how fast the picture may catch up with the logical train after a stall
export const VISUAL_CATCHUP = 2; // × top speed
export const MAX_CATCHUP_DT = 0.25; // s of real time counted per frame for the catch-up
/** Clear a run's pending finish timer (Board.armFinish), if any. */
function clearFinish(run) {
  if (run.finishTimer === null || run.finishTimer === undefined) return;
  (run.opts.clearTimer || ((t) => clearTimeout(t)))(run.finishTimer);
  run.finishTimer = null;
}
const MAX_PUFFS = 96;
const POND_STYLE = { snow: 'ice', volcano: 'lava', candy: 'candy' };

export const THEMES = {
  meadow: { critters: ['butterflies', 'birds', 'balloons', 'ducks'], sky: ['#6ec3f4', '#dff4ff'], ground: ['#a0d56c', '#91c95f'], rim: ['#82bf56', '#78b54e'], dirt: '#9a6a43', rock: '#7c6a5d', fog: '#d4efff', sun: '#fff1d6', sunI: 2.6, hemi: ['#d6f0ff', '#5d7d3c'], hemiI: 1.1, cloud: '#ffffff' },
  autumn: { critters: ['birds', 'balloons', 'ducks'], drift: 'leaves', sky: ['#f5a26f', '#ffe9cf'], ground: ['#e4e096', '#d9d488'], rim: ['#d2c878', '#c8bd6d'], dirt: '#8e5a3a', rock: '#6f5a4e', fog: '#ffe3c4', sun: '#ffd9a8', sunI: 2.5, hemi: ['#ffe0c2', '#7a5a2c'], hemiI: 1.05, cloud: '#fff5ea' },
  snow:   { drift: 'snow', critters: ['penguins'], sky: ['#8cb8e6', '#eef5ff'], ground: ['#f5f8fc', '#e9f0f8'], rim: ['#dce7f3', '#d3e0ee'], dirt: '#7d6e68', rock: '#5f6670', fog: '#e8f1fb', sun: '#f4f8ff', sunI: 2.2, hemi: ['#e6f0ff', '#8090a8'], hemiI: 1.15, cloud: '#ffffff' },
  desert: { drift: 'dust', critters: ['tumbleweeds', 'birds', 'balloons'], sky: ['#ff9f6b', '#ffe6b5'], ground: ['#f8e0aa', '#f1d59b'], rim: ['#ecca8d', '#e4c081'], dirt: '#b3703d', rock: '#93583a', fog: '#ffe0b5', sun: '#ffe2b0', sunI: 2.8, hemi: ['#ffe8c8', '#9a6a3a'], hemiI: 1.0, cloud: '#fff8ee' },
  quarry: { critters: ['birds', 'truck'], sky: ['#9fb7c9', '#eef1f2'], ground: ['#c9c2a8', '#bfb89d'], rim: ['#aaa38a', '#a19a82'], dirt: '#857565', rock: '#6f6a64', fog: '#e7eaea', sun: '#fff4e0', sunI: 2.5, hemi: ['#eef2f5', '#6f6a5a'], hemiI: 1.1, cloud: '#ffffff' },
  volcano: { drift: 'embers', critters: ['birds', 'volcano'], birdColor: '#3a2a2e', sky: ['#5a3a6e', '#ff9e6b'], ground: ['#bca898', '#b29d8d'], rim: ['#94807a', '#8b7670'], dirt: '#4a3530', rock: '#3d3230', fog: '#c98a7a', sun: '#ffc39a', sunI: 2.6, hemi: ['#ffd0b5', '#4a2a2a'], hemiI: 1.0, cloud: '#e8d6d6' },
  city:   { critters: ['birds', 'helicopter'], birdColor: '#6b6f7a', sky: ['#5fa8f0', '#e3f1ff'], ground: ['#bfe09a', '#b2d68c'], rim: ['#cdc6bd', '#c3bbb1'], dirt: '#7d7068', rock: '#6c6a70', fog: '#dcecfb', sun: '#fff3dc', sunI: 2.6, hemi: ['#e2f0ff', '#5f7050'], hemiI: 1.1, cloud: '#ffffff', hill: ['#6fae55', '#8a8378'] },
  mountain: { critters: ['birds', 'goat'], drift: 'mist', sky: ['#7aa9d8', '#eef5fb'], ground: ['#aed388', '#a2c97b'], rim: ['#94ba6e', '#8aaf65'], dirt: '#6e5b4c', rock: '#6a6f74', fog: '#e4edf5', sun: '#fff6e6', sunI: 2.4, hemi: ['#e6f0fb', '#56704a'], hemiI: 1.15, cloud: '#ffffff', hill: ['#7f8a78', '#6a9a50'], snowcap: true },
  reef:   { critters: ['turtle'], sky: ['#0f6fae', '#8ee6ee'], skyLow: '#0a3f73', ground: ['#ffe9bd', '#f9deac'], rim: ['#f6d79c', '#eecd90'], dirt: '#a8865a', rock: '#5d7380', fog: '#6cc8dc', sun: '#fff6e0', sunI: 2.2, hemi: ['#b8ecff', '#3a7a86'], hemiI: 1.2, wisp: '#8ee6ee', wispI: 0.22, back: '#6fe0ff', backI: 1.1, cloud: '#ffffff', hill: ['#6f8fa0', '#f0dca8'], water: 'goo', noClouds: true, noIslands: true, extras: 'reef' },
  space:  { critters: ['ufo'], sky: ['#2a1f66', '#5b4aa8'], skyLow: '#0d0b2e', ground: ['#d6d0e6', '#ccc5de'], rim: ['#ada3c8', '#a59bc0'], dirt: '#5b4f80', rock: '#4a4068', fog: '#2b2266', sun: '#fff4e8', sunI: 2.5, hemi: ['#d4ccff', '#3a2a5a'], hemiI: 1.05, cloud: '#ffffff', stars: 1, hill: ['#8a7fb0', '#dcd5ee'], water: 'goo', noClouds: true, noIslands: true, extras: 'space', wisp: '#c06ae0', wispI: 0.5, back: '#b58cff', backI: 1.1 },
  garden: { critters: ['butterflies', 'balloons', 'skyLanterns'], sky: ['#7cc4ee', '#fff0f4'], ground: ['#a6d97c', '#9bd172'], rim: ['#8cc466', '#84bb5f'], dirt: '#8a5a44', rock: '#7a7068', fog: '#ffe9f1', sun: '#fff0e6', sunI: 2.5, hemi: ['#fff0f6', '#5d7d3c'], hemiI: 1.12, cloud: '#ffffff', hill: ['#6aa84a', '#8fcf63'], islandTree: '#ffb7d5', extras: 'garden' },
  toy:    { drift: 'soap', critters: ['toyPlanes', 'jackBox', 'xylophone'], sky: ['#8fd3ff', '#fff4d6'], ground: ['#cdeccf', '#bfe5c2'], rim: ['#ffe7ad', '#ffe09a'], dirt: '#e58b6a', rock: '#9c89b8', fog: '#fff1e0', sun: '#fff6e8', sunI: 2.6, hemi: ['#fffaf0', '#7a9a8a'], hemiI: 1.15, cloud: '#ffffff', hill: ['#ff8fab', '#ffc2d1'], islandTree: '#5cd17a' },
  dino:   { critters: ['dino', 'birds', 'hatch'], birdColor: '#7a5a6a', birdScale: 1.8, sky: ['#86cfae', '#fbf3cf'], ground: ['#a2d26c', '#95c75f'], rim: ['#86b655', '#7cab4c'], dirt: '#7a5a3a', rock: '#8a7a5e', fog: '#e6f0c8', sun: '#fff1c8', sunI: 2.5, hemi: ['#f4ffe0', '#4a6a3a'], hemiI: 1.1, cloud: '#fffbea', hill: ['#5f8f3f', '#7aa84f'] },
  harbour: { critters: ['birds', 'harbour'], birdColor: '#ffffff', birdScale: 1.2, sky: ['#5fc0f0', '#e2f7ff'], skyLow: '#8fd8ec', ground: ['#c6e8bb', '#badfb0'], rim: ['#f3d0ad', '#eac49e'], dirt: '#b08a78', rock: '#7d7a86', fog: '#d8f1f8', sun: '#fff2d8', sunI: 2.6, hemi: ['#e6f6ff', '#8a7a68'], hemiI: 1.1, cloud: '#ffffff', hill: ['#5fae72', '#7cc988'], noClouds: true, noIslands: true, sea: true },
  spooky: { drift: 'mist', critters: ['spooky'], sky: ['#6a4aa8', '#f0a8c0'], skyLow: '#4a3488', ground: ['#b3a0d6', '#a894ce'], rim: ['#8a75b4', '#8069aa'], dirt: '#5a4470', rock: '#4d3d6a', fog: '#c49ad0', sun: '#ffd9c0', sunI: 2.2, hemi: ['#e4ccff', '#4a3868'], hemiI: 1.15, cloud: '#e0c4f0', hill: ['#6a5690', '#8a74b4'], islandTree: '#ff9a4a', water: 'goo' },
  fair:   { critters: ['fairground', 'birds', 'balloons'], birdColor: '#4a3a6a', sky: ['#6a62d6', '#ffcfb0'], skyLow: '#8a6fd0', ground: ['#8ad47e', '#7bc873'], rim: ['#f5dcb2', '#eecf9f'], dirt: '#a8552f', rock: '#6d5a86', fog: '#ffdcc8', sun: '#fff0d2', sunI: 2.5, hemi: ['#ece4ff', '#7a6a7a'], hemiI: 1.15, cloud: '#fff1ea', hill: ['#f0434f', '#fff3df'], islandTree: '#3fae86' },
  candy:  { drift: 'sprinkles', critters: ['butterflies', 'gingerbread'], sky: ['#ff9fd0', '#fff2fa'], ground: ['#ffe4f1', '#ffd9ec'], rim: ['#ffc2df', '#ffb9da'], dirt: '#8a4b33', rock: '#6b3a28', fog: '#ffe6f3', sun: '#fff0f6', sunI: 2.5, hemi: ['#fff0fa', '#b0688a'], hemiI: 1.15, cloud: '#ffffff', hill: ['#a8653f', '#fff7fb'] },
};

/** Sunset and night versions of any theme. */
export function timeOfDay(T, tod) {
  if (tod === 'sunset') return { ...T, tod, sky: ['#ff9566', '#ffd9a8'], skyLow: '#8a5a9a', fog: '#f7c0a0', sun: '#ffb27a', sunI: T.sunI * 0.85, hemi: ['#ffd2b8', '#5a3a50'], hemiI: T.hemiI * 0.9, cloud: '#ffd9cc', back: '#c48cff', backI: 1.0, wisp: '#ffe0b8' };
  if (tod === 'night') return { ...T, tod, sky: ['#26306a', '#4a5aa0'], skyLow: '#0b1030', fog: '#1d2550', sun: '#c3d0ff', sunI: T.sunI * 0.52, hemi: ['#93a6f0', '#2a2548'], hemiI: T.hemiI * 1.0, cloud: '#8d9cd6', stars: 1, wisp: T.wisp || '#6f7fe0', wispI: 0.3, back: '#7f9cff', backI: 1.3 };
  return { ...T, tod: 'day' };
}

const DONE = Symbol('done'); // an animator that returns this has finished and is taken off the list
const WHITE = new THREE.Color('#ffffff');
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const ease = (k) => k * k * (3 - 2 * k);
const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();

let gapTex = null, arrowTex = null;
function gapTexture() {
  if (gapTex) return gapTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  // a shaded bed with white dashes: stands out on grass, sand, snow and icing alike
  ctx.fillStyle = 'rgba(52,40,64,0.34)';
  ctx.beginPath(); ctx.roundRect(8, 8, 112, 112, 20); ctx.fill();
  ctx.setLineDash([15, 10]);
  ctx.lineWidth = 9;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  gapTex = shared(new THREE.CanvasTexture(c));
  gapTex.colorSpace = THREE.SRGBColorSpace;
  return gapTex;
}
function arrowTexture() {
  if (arrowTex) return arrowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(64, 14); ctx.lineTo(108, 64); ctx.lineTo(80, 64); ctx.lineTo(80, 112); ctx.lineTo(48, 112); ctx.lineTo(48, 64); ctx.lineTo(20, 64);
  ctx.closePath();
  ctx.fill();
  arrowTex = shared(new THREE.CanvasTexture(c));
  arrowTex.colorSpace = THREE.SRGBColorSpace;
  return arrowTex;
}

export class Board {
  constructor(level, { color = '#e8453c', pieceColor, skin = null } = {}) {
    this.level = level;
    this.color = color;
    this.skin = skin;
    this.pieceColor = pieceColor || color;
    this.weather = quality.calm ? null : weatherFor(level); // 'rain' | 'snow' | 'fog' | null: never with Less motion
    this.theme = weatherTheme(timeOfDay(THEMES[level.theme] || THEMES.meadow, level.params?.tod), this.weather);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 500);
    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.animators = [];
    this.dustColor = dustOf(level.theme, this.theme);
    this.time = 0;
    this.shake = 0;
    this.runs = [];
    this.puffs = [];
    this.pieces = new Map();
    this._m4 = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._sc = new THREE.Vector3(); this._e = new THREE.Euler();
    this.choices = [];
    this.build();
    this.setChoices([]);
  }

  /** The camera the picture was last drawn with: the ride-along camera while it is on, else this.camera. */
  get cam() { return this.rideCam && this.ride ? this.rideCam : this.camera; }

  cellPos(x, y, out = new THREE.Vector3()) {
    return out.set((x - (this.level.w - 1) / 2) * CELL, 0, (y - (this.level.h - 1) / 2) * CELL);
  }

  build() {
    const L = this.level, T = this.theme;
    const rnd = mulberry(L.seed * 31 + 7);
    const Q = quality.t;
    this.q = Q;
    this.scene.background = new THREE.Color(T.sky[1]);
    this.scene.fog = new THREE.Fog(T.fog, 70, 190);

    const hemi = new THREE.HemisphereLight(T.hemi[0], T.hemi[1], T.hemiI);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(T.sun, T.sunI);
    const ext = Math.max(L.w, L.h) / 2 + RIM + 1;
    sun.position.set(-ext * CELL * 0.6, ext * CELL * 1.4, ext * CELL * 0.8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(Q.shadow, Q.shadow);
    const sc = sun.shadow.camera;
    sc.left = sc.bottom = -ext * CELL * 1.2;
    sc.right = sc.top = ext * CELL * 1.2;
    sc.near = 1; sc.far = ext * CELL * 5;
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.02;
    sun.shadow.intensity = T.tod === 'night' ? 0.75 : 0.88; // shade keeps a little colour instead of going black
    this.scene.add(sun, sun.target);
    this.sun = sun;
    // a cool light from behind picks out the far edges of roofs, trees and the train (warm sun, cool rim)
    if (Q.name !== 'low') {
      const back = new THREE.DirectionalLight(T.back || '#a9c8ff', (T.backI ?? 0.75));
      back.position.set(ext, ext * 0.8, -ext * 1.3);
      this.scene.add(back);
    }
    const glowDir = new THREE.Vector3(sun.position.x, 0, sun.position.z).normalize();
    glowDir.y = -0.18;
    this.sky = skyDome({ top: T.sky[0], horizon: T.sky[1], bottom: T.skyLow || T.sky[0], sun: T.sun, sunDir: glowDir, stars: T.stars || 0, wisps: Q.name !== 'low', wisp: T.wisp || T.cloud, wispI: T.wispI ?? 0.4 });
    this.scene.add(this.sky);

    // ---- terrain ----
    const W = L.w + RIM * 2, H = L.h + RIM * 2;
    const sx = W * CELL, sz = H * CELL;
    // the island itself is made last (buildIsland, below), when everything that stands on it is known
    const tint = Array.from({ length: W * H }, () => rnd());
    for (let i = 0; i < 70; i++) rnd(); // (the boulders under the island used these: every level's hills and animals stay as they were)
    const glows = []; // night only: pools of lamplight painted on it
    const night = T.tod === 'night';
    const shade = []; // soft contact shade painted on the ground: { x, z, r, a }

    // ---- static track ----
    const bal = [], sle = [], rai = [];
    const addTrack = (x, y, a, b) => {
      const g = trackGeoms(a, b);
      const p = this.cellPos(x, y, tmpV);
      bal.push(g.ballast.clone().translate(p.x, 0, p.z));
      sle.push(g.sleepers.clone().translate(p.x, 0, p.z));
      rai.push(g.rails.clone().translate(p.x, 0, p.z));
    };
    const fixed = []; // buffer stops, stones and tunnel mouths: merged together
    const addBuffer = (x, y, a) => {
      // half track from side a towards the middle, then a buffer stop facing a
      const geo = halfTrack(a);
      const p = this.cellPos(x, y, tmpV);
      bal.push(geo.ballast.clone().translate(p.x, 0, p.z));
      sle.push(geo.sleepers.clone().translate(p.x, 0, p.z));
      rai.push(geo.rails.clone().translate(p.x, 0, p.z));
      const bs = bufferStop();
      const d = opp(a);
      bs.position.set(p.x + DX[d] * 0.15, 0.05, p.z + DY[d] * 0.15);
      bs.rotation.y = -a * Math.PI / 2;
      this.root.add(bs);
      fixed.push(bs);
      shade.push({ x: bs.position.x, z: bs.position.z, r: 0.75, a: 0.4 });
    };
    for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) {
      const t = L.tiles[y][x];
      if (t?.type === 'track') addTrack(x, y, t.a, t.b);
      else if (t?.type === 'cross') { addTrack(x, y, 0, 2); addTrack(x, y, 1, 3); }
      else if (t?.type === 'buffer') addBuffer(x, y, t.a);
      else if (t?.type === 'rock' && t.hidden) addTrack(x, y, t.a, t.b);
      else if (t?.type === 'rock') {
        // a lure: the rails carry on, but a stone sits on them
        addTrack(x, y, t.a, t.b);
        const stone = makeScenery('rock', L.theme, rnd());
        const p = this.cellPos(x, y, tmpV);
        stone.position.set(p.x, 0.05, p.z);
        stone.scale.setScalar(2.3);
        stone.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
        this.root.add(stone);
        fixed.push(stone);
        shade.push({ x: p.x, z: p.z, r: 1.15, a: 0.6 });
      }
    }
    fixed.push(...this.buildTunnels(rnd));
    for (const hill of this.hills.values()) shade.push({ x: hill.position.x, z: hill.position.z, r: 1.75, a: 0.6 });
    // `bare` boards (arcade games, bareLevel below) have terrain, sky and scenery but no stations and no train
    const bare = !!L.bare;
    const sh = L.start?.heading, dh = L.dest?.heading;
    if (!bare) {
      addTrack(L.start.ox, L.start.oy, opp(sh), sh);
      addTrack(L.start.ox - DX[sh], L.start.oy - DY[sh], opp(sh), sh);
      addTrack(L.dest.ox, L.dest.oy, opp(dh), dh);
      addBuffer(L.dest.ox + DX[dh], L.dest.oy + DY[dh], opp(dh));
    }
    if (bal.length) for (const [list, m] of [[bal, M.ballast()], [sle, M.sleeper()], [rai, M.rail()]]) {
      const mesh = new THREE.Mesh(mergeGeometries(list), m);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.root.add(mesh);
    }
    mergeStill(fixed, this.root);

    // ---- stations ----
    const placeStation = (kind, x, y, heading) => {
      const st = station(kind, this.color);
      const p = this.cellPos(x, y, tmpV);
      st.position.copy(p);
      st.rotation.y = heading % 2 === 0 ? 0 : Math.PI / 2;
      // put the platform on the side with more room (towards the board centre)
      const toCentre = heading % 2 === 0 ? -Math.sign(p.x || 1) : Math.sign(p.z || 1);
      if (toCentre < 0) st.rotation.y += Math.PI;
      const c = Math.cos(st.rotation.y), sn = Math.sin(st.rotation.y);
      for (const [lx, lz, r] of [[1.3, 0, 1.35], [1.05, -1.4, 0.95], [1.05, 1.4, 0.95], [1.75, 0.5, 1.0], [1.75, -0.6, 1.0]]) shade.push({ x: p.x + lx * c + lz * sn, z: p.z - lx * sn + lz * c, r, a: 0.42 });
      if (night) for (const lz of [-1.82, 1.82]) glows.push({ x: p.x + 0.9 * c + lz * sn, z: p.z - 0.9 * sn + lz * c, r: 2.6 });
      st.traverse((o) => { if (o.isSprite) (this.signs || (this.signs = [])).push({ o, w: o.scale.x, h: o.scale.y }); });
      let flagObj = null;
      st.traverse((o) => { if (o.userData.flag) { flagObj = o; this.animators.push((t) => { o.rotation.y = Math.sin(t * 3 + o.id) * 0.25; }); } });
      if (Q.outlines) addOutlines(st);
      this.root.add(st);
      mergeStill([st], st, flagObj); // one mesh per material; only the flag waves (passengers are added below)
      // passengers on the platform, facing the track
      const n = kind === 'goal' ? 4 : 3;
      const folks = [];
      // the canopy covers the middle of the platform, so people stand at the open ends
      const spots = [-1.62, 1.62, -1.08, 1.08];
      for (let k = 0; k < n; k++) {
        const b = bean(rnd(), { scale: 1.35, merge: true });
        b.position.set(0.95 + (rnd() - 0.5) * 0.12, 0.28, spots[k] + (rnd() - 0.5) * 0.1);
        b.rotation.y = -Math.PI / 2 + (rnd() - 0.5) * 0.5;
        if (Q.outlines) addOutlines(b, { minSize: 0.2 });
        st.add(b);
        folks.push(b);
      }
      this.folks = this.folks || {};
      this.folks[kind] = folks;
      this.animators.push((t, dt) => { const mood = t < (this.waveUntil || 0) && this.mood[kind] !== 'sad' ? 'wave' : this.mood[kind]; for (const b of folks) b.userData.anim(t, dt, mood); });
      this.root.add(st);
    };
    if (!bare) {
      placeStation('start', L.start.ox, L.start.oy, sh);
      placeStation('goal', L.dest.ox, L.dest.oy, dh);
    }

    // ---- scenery ----
    const still = []; // scenery with nothing animated, merged below
    const ponds = []; // where ducks can paddle
    const lanterns = []; // Blossom Garden lanterns: tap one to send up a sky lantern
    const nests = []; // Dino Valley egg nests: tap one and a baby dinosaur hatches
    const props = []; // where scenery stands (the quarry truck drives round it)
    for (const s of L.scenery) {
      const obj = makeScenery(s.kind, L.theme, s.r);
      obj.name = s.kind;
      const p = this.cellPos(s.x, s.y, tmpV);
      const big = s.kind === 'pond' || s.kind === 'house' || s.kind === 'windmill' || s.kind === 'igloo' || s.kind === 'tower';
      obj.position.set(p.x + (big ? 0 : s.ox * CELL * 0.5), 0, p.z + (big ? 0 : s.oz * CELL * 0.5));
      obj.rotation.y = s.kind === 'house' || s.kind === 'windmill' ? Math.round(s.rot / (Math.PI / 2)) * (Math.PI / 2) * 0.25 : s.rot;
      obj.scale.setScalar((big ? 1.05 : s.scale) * 1.15);
      if (s.kind === 'pond') ponds.push({ x: obj.position.x, z: obj.position.z, r: 0.7 * obj.scale.x });
      if (s.kind === 'lantern') { obj.updateMatrix(); lanterns.push(new THREE.Vector3(0.32, 0.93, 0).applyMatrix4(obj.matrix)); }
      if (s.kind === 'dinoEgg') { obj.updateMatrix(); nests.push(new THREE.Vector3(0, 0.25, 0).applyMatrix4(obj.matrix)); }
      props.push({ x: obj.position.x, z: obj.position.z, r: big ? 1.7 : 0.75 * obj.scale.x + 0.3 });
      if (night && GLOWS[s.kind]) glows.push({ x: obj.position.x, z: obj.position.z, r: GLOWS[s.kind] });
      if (s.kind !== 'flowers' && s.kind !== 'crater') shade.push({ x: obj.position.x, z: obj.position.z, r: big ? 1.15 : 0.62 * obj.scale.x, a: 0.5 });
      if (POKEABLE.has(s.kind)) (this.pokeables || (this.pokeables = [])).push(obj); // tap a toy and it reacts
      // frozen ponds in the snow, lava pools at the volcano, pink syrup in Candy Land (they were all blue water)
      if (obj.userData.water && Q.water) obj.userData.water.material = waterMaterial(T.water || POND_STYLE[L.theme] || 'water');
      if (Q.outlines && Q.name === 'high' && s.kind !== 'flowers') addOutlines(obj);
      this.root.add(obj);
      // trees sway on the high tier only; on phones they are merged as still scenery (fewer draw calls)
      if (obj.userData.sway && !Q.sway) obj.userData.sway = 0;
      if (obj.userData.sway) { const k = obj.userData.sway; this.animators.push((t) => { obj.rotation.z = Math.sin(t * 1.3 * k + s.x) * 0.03; }); }
      if (obj.userData.spin) { const hub = obj.userData.spin; this.animators.push((t, dt) => { hub.rotation.z -= dt * 1.4; }); }
      // kelp and aliens wave on the high tier only, like tree sway
      const extra = (obj.userData.kelp || obj.userData.alien || obj.userData.koi) && !Q.sway ? null : extraAnimator(obj, s.x * 3.1 + s.y);
      if (extra) this.animators.push(extra);
      if (obj.userData.bob) { const k = obj.userData.bob; this.animators.push((t) => { obj.position.y = Math.abs(Math.sin(t * 2.2 * k + s.y)) * 0.05; obj.rotation.y = s.rot + Math.sin(t * 0.4 * k) * 0.6; }); }
      // a glow only changes its (shared) material, so a glowing crystal can still be merged
      const moves = obj.userData.sway || obj.userData.spin || obj.userData.bob || (extra && !obj.userData.glow);
      if (POKEABLE.has(s.kind) && !moves) { mergeParts(obj.children[0]); mergeStill([obj.children[0]], obj.children[0]); } // a tappable toy hops as one piece
      else if (!moves) still.push(obj); // a pond's water is skipped by the merge and stays its own mesh
      // sways or bobs as one piece, or a pond (its water stays its own mesh): merge inside it
      else if (!obj.userData.spin && !extra) mergeStill([obj], obj);
      // a windmill: the tower is merged, and the turning sails are merged inside their hub
      else if (obj.userData.spin && !extra && !obj.userData.sway && !obj.userData.bob) { mergeStill([obj], obj, obj.userData.spin); mergeStill([obj.userData.spin], obj.userData.spin); }
      // only one part moves (a rocket's flame, a dish's head, the koi): merge everything else
      else if (extra && !obj.userData.sway && !obj.userData.bob && (obj.userData.flame || obj.userData.dish || obj.userData.koi)) mergeStill([obj], obj, obj.userData.flame || obj.userData.dish || obj.userData.koi);
    }
    mergeStill(still, this.root);

    // ---- the island ----
    for (const m of buildIsland(L, T, { rim: RIM, tint, props: shade, ponds, glows, rnd: mulberry(L.seed * 17 + 3), Q, wet: this.weather === 'rain' })) this.root.add(m);

    // ---- sky scenery: clouds and little islands, kept off the board ----
    // High clouds only on the far side, low ones well below the island, so none ever covers the track.
    const R0 = Math.max(sx, sz) * 0.5;
    const nClouds = T.noClouds ? 0 : Q.clouds;
    if (T.extras) this.animators.push(...worldExtras(T.extras, this.scene, this.root, rnd, R0, Q));
    // falling leaves, snow or rising embers in some worlds (not on the low tier)
    if (T.drift && Q.name !== 'low' && !(this.weather && (T.drift === 'snow' || T.drift === 'mist'))) this.animators.push(...drift(T.drift, this.root, rnd, R0, Q));
    // butterflies, ducks, penguins, birds and balloons (daytime; no birds on the low tier)
    // at night the animals are asleep, but the volcano still smokes and the quarry truck still works
    // at night most animals are gone, but the dinosaur and the goat sleep where you can see them
    const sleeper = T.tod === 'night' ? (T.critters || []).find((k) => SLEEPERS.has(k)) : null;
    const kinds = T.tod === 'night' ? [...(T.critters || []).filter((k) => NIGHT_CRITTERS.has(k)), ...(sleeper ? ['sleeper'] : [])] : T.critters || [];
    if (kinds.length) {
      // walkers (penguins) turn round before any track, gap or station (the waiting train sits by the start)
      const blocked = [];
      const block = (x, y, r) => { const p = this.cellPos(x, y, tmpV); blocked.push({ x: p.x, z: p.z, r }); };
      for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) if (L.tiles[y][x]) block(x, y, 1.6);
      for (const g of L.gaps || []) block(g.x, g.y, 1.6);
      if (!bare) { block(L.start.ox, L.start.oy, 3.6); block(L.dest.ox, L.dest.oy, 3); }
      for (const c of L.keepClear || []) block(c.x, c.y, 1.6);
      this.critters = critters(kinds, this.root, rnd, { x: sx / 2, z: sz / 2 }, Q, { birdColor: T.birdColor, ponds, blocked, props, lanterns, nests, birdScale: T.birdScale, sleeper, tod: T.tod });
      this.animators.push(...this.critters.anims);
    }
    for (let i = 0; i < nClouds; i++) {
      const c = puffyCloud(T.cloud, rnd);
      const low = i % 2 === 0;
      const r = R0 + (low ? 6 : 8) + rnd() * 14;
      const a0 = low ? rnd() * Math.PI * 2 : Math.PI + (rnd() - 0.5) * 2.2; // far side = -z
      const y = low ? -9 - rnd() * 7 : 4 + rnd() * 6, sp = (0.01 + rnd() * 0.012) * (rnd() < 0.5 ? 1 : -1);
      c.scale.multiplyScalar(low ? 1.6 + rnd() : 1 + rnd() * 0.6);
      this.scene.add(c);
      const swing = low ? Math.PI * 2 : 0.5;
      this.animators.push((t) => {
        const a = low ? a0 + t * sp : a0 + Math.sin(t * Math.abs(sp) * 3 + i) * swing;
        c.position.set(Math.sin(a) * r, y + Math.sin(t * 0.3 + i) * 0.3, Math.cos(a) * r);
      });
    }
    this.islands = [];
    if (!T.noIslands) {
      const fol = T.islandTree || '#5fb34a';
      for (let i = 0; i < (Q.name === 'low' ? 2 : 4); i++) {
        const isl = miniIsland(rnd, T.rim[0], T.dirt, fol);
        const a = Math.PI + (i - 1.5) * 0.75 + (rnd() - 0.5) * 0.3;
        const r = R0 + 30 + rnd() * 16, y = -14 - rnd() * 10;
        isl.position.set(Math.sin(a) * r, y, Math.cos(a) * r);
        isl.scale.setScalar(0.7 + rnd() * 0.5);
        this.scene.add(isl);
        this.islands.push(isl);
        const ph = rnd() * 6;
        this.animators.push((t) => { isl.position.y = y + Math.sin(t * 0.5 + ph) * 0.4; });
      }
    }

    // ---- missing-piece markers ----
    this.gapMarkers = L.gaps.map((g, i) => {
      const grp = new THREE.Group();
      this.cellPos(g.x, g.y, grp.position);
      const m = new THREE.MeshBasicMaterial({ map: gapTexture(), transparent: true, depthWrite: false, color: '#ffffff' });
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(CELL * 0.94, CELL * 0.94), m);
      plane.rotation.x = -Math.PI / 2;
      plane.position.y = 0.02;
      grp.add(plane);
      const q = textSprite('?', { bg: '#ffffff', fg: '#ff7a1a', size: 2.0, radius: 50, border: '#ff7a1a', keep: true });
      q.position.y = 1.2;
      grp.add(q);
      this.root.add(grp);
      return { grp, plane, mat: m, q, i };
    });
    const arrowM = new THREE.MeshBasicMaterial({ map: arrowTexture(), transparent: true, depthWrite: false, color: '#ffd23f' });
    this.headingArrow = new THREE.Mesh(new THREE.PlaneGeometry(CELL * 0.55, CELL * 0.55), arrowM);
    this.headingArrow.rotation.x = -Math.PI / 2;
    this.root.add(this.headingArrow);
    this.pointer = new THREE.Mesh(new THREE.ConeGeometry(0.4, 0.8, 12), mat('#ffd23f', { emissive: '#ff9d00', emissiveIntensity: 0.5 }));
    this.pointer.rotation.x = Math.PI;
    this.root.add(this.pointer);
    this.crossMark = textSprite('✖', { bg: '#ffffff', fg: '#e23b3b', size: 1.8, radius: 50, border: '#e23b3b', keep: true });
    this.crossMark.visible = false;
    this.root.add(this.crossMark);
    this.piecesGroup = new THREE.Group();
    this.root.add(this.piecesGroup);

    // ---- train ----
    this.mood = { start: 'wave', goal: 'idle', driver: 'idle' };
    this.train = null; // bare boards bring their own trains
    if (!bare) {
      this.train = makeTrain(this.color, { skin: this.skin, driver: true });
      if (Q.outlines) addOutlines(this.train.group);
      this.root.add(this.train.group);
      this.resetTrain();
      // the engine blinks every few seconds (sometimes twice)
      const eyes = this.train.parts[0].userData.eyes;
      if (eyes) {
        let next = 1.5;
        this.animators.push((t) => {
          const k = t - next;
          eyes.scale.y = (k > 0 && k < 0.12) || (k > 0.24 && k < 0.34 && Math.floor(next) % 3 === 0) ? 0.12 : 1;
          if (k > 0.4) next = t + 2.2 + ((next * 7.3) % 1) * 2.5;
        });
      }
    }

    this.trackExtent = { x: sx / 2, z: sz / 2 };
    this.weatherMesh = weather(this.weather, this.root, this.trackExtent, Q, { night });
    if (T.tod === 'night') this.nightLights(rnd, R0);
  }

  /** Night: windows and lamps glow, fireflies drift about, the train turns its headlight on. */
  nightLights(rnd, R0) {
    const lit = new Map();
    this.root.traverse((o) => {
      const m = o.material;
      if (!o.isMesh || !m || Array.isArray(m) || !m.emissive || o.userData.isOutline || o.userData.noNight) return;
      if (!(m.emissiveIntensity > 0 && m.emissiveIntensity < 1.3) || m.emissive.getHex() === 0) return;
      if (!lit.has(m)) { const c = m.clone(); c.emissiveIntensity = 1.7; c.emissive.set('#ffd27a'); lit.set(m, c); }
      o.material = lit.get(m);
    });
    if (this.theme.extras !== 'space' && this.theme.extras !== 'reef' && !this.theme.sea) {
      // a sleepy moon in the far sky (tap it and it wakes up) and the odd shooting star
      this.sky2 = nightSky(this.root, rnd, this.trackExtent, this.q);
      if (this.critters?.volcano) this.sky2.side = -this.critters.volcano.side; // the moon on the other side of the sky
      this.animators.push(...this.sky2.anims);
      const n = Math.round(40 * this.q.particles);
      const pos = new Float32Array(n * 3), ph = [];
      for (let i = 0; i < n; i++) { pos[i * 3] = (rnd() - 0.5) * R0 * 2; pos[i * 3 + 1] = 0.4 + rnd() * 1.6; pos[i * 3 + 2] = (rnd() - 0.5) * R0 * 2; ph.push(rnd() * 6.3); }
      const base = pos.slice();
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const pm = new THREE.PointsMaterial({ color: '#fff27a', size: 0.32, map: starTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
      this.root.add(new THREE.Points(geo, pm));
      this.animators.push((t) => {
        for (let i = 0; i < n; i++) {
          pos[i * 3] = base[i * 3] + Math.sin(t * 0.6 + ph[i]) * 0.6;
          pos[i * 3 + 1] = base[i * 3 + 1] + Math.sin(t * 1.3 + ph[i] * 2) * 0.25;
          pos[i * 3 + 2] = base[i * 3 + 2] + Math.cos(t * 0.5 + ph[i]) * 0.6;
        }
        geo.attributes.position.needsUpdate = true;
        pm.opacity = 0.7 + Math.sin(t * 3) * 0.3;
      });
    }
    if (!this.train) return;
    const loco = this.train.parts[0];
    if (this.q?.name !== 'low') {
      const head = new THREE.SpotLight('#fff1c4', 30, 10, 0.55, 0.7, 1.6);
      head.position.set(0.8, 0.9, 0);
      head.target.position.set(4, 0, 0);
      loco.userData.body.add(head, head.target);
    }
    // a soft beam you can see in the dark, from the lamp forward and down onto the track (one mesh, every tier)
    const beamGeo = new THREE.CylinderGeometry(0.12, 0.95, 3.2, 18, 1, true);
    beamGeo.translate(0, -1.6, 0);
    beamGeo.rotateZ(Math.PI / 2 - 0.22); // its narrow end at the lamp, pointing forwards (+x) and a little down
    const beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: '#ffe9a8', transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    beam.position.set(0.8, 0.9, 0);
    beam.userData.noNight = true;
    loco.userData.body.add(beam);
    this.animators.push((t) => { beam.material.opacity = 0.14 + Math.sin(t * 7) * 0.015; });
  }

  /**
   * Hills over hidden tiles. A portal is drawn wherever a track leads into a hill, so a hill
   * the line runs through has two openings and a dead end inside a hill has only one. Returns the portals.
   */
  buildTunnels(rnd) {
    const L = this.level, T = this.theme;
    const hidden = (x, y) => x >= 0 && y >= 0 && x < L.w && y < L.h && !!L.tiles[y][x]?.hidden;
    const sides = (t) => (t.type === 'cross' ? [0, 1, 2, 3] : t.type === 'buffer' ? [t.a] : [t.a, t.b]);
    const colors = T.hill || [T.rock, T.ground[0]];
    this.hills = new Map();
    const portals = [];
    for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) {
      const t = L.tiles[y][x];
      if (!t?.hidden) continue;
      const p = this.cellPos(x, y, tmpV);
      const hill = tunnelHill(L.theme, colors, !!T.snowcap, rnd);
      hill.position.set(p.x, 0, p.z);
      this.root.add(hill);
      // one mesh per material inside the hill (a bamboo hill was ~40 little meshes); see-through
      // reveal still works, since it walks the hill and finds the merged meshes too
      mergeStill([hill], hill);
      this.hills.set(x + ',' + y, hill);
      for (const d of sides(t)) {
        const nx = x + DX[d], ny = y + DY[d];
        if (hidden(nx, ny)) continue;
        const n = nx >= 0 && ny >= 0 && nx < L.w && ny < L.h ? L.tiles[ny][nx] : null;
        // no opening where the rails stop inside the hill (behind a stone)
        if (!n || (n.type !== 'gap' && !sides(n).includes(opp(d)))) continue;
        const portal = tunnelPortal(colors[0]);
        portal.position.set(p.x + DX[d] * CELL * 0.5, 0, p.z + DY[d] * CELL * 0.5);
        portal.rotation.y = Math.atan2(DX[d], DY[d]);
        this.root.add(portal);
        portals.push(portal);
      }
    }
    return portals;
  }

  /** See through the hill around a crash inside a tunnel, so the wreck can be seen (and remembered). */
  revealHill(x, y) {
    const L = this.level;
    const todo = [[x, y]], seen = new Set();
    while (todo.length) {
      const [cx, cy] = todo.pop();
      const k = cx + ',' + cy;
      if (seen.has(k) || !this.hills.has(k)) continue;
      seen.add(k);
      this.hills.get(k).traverse((o) => {
        if (!o.isMesh || o.userData.solid) return;
        o.userData.solid = o.material;
        o.material = o.material.clone();
        o.material.transparent = true;
        o.material.opacity = 0.28;
        o.material.depthWrite = false;
      });
      for (let d = 0; d < 4; d++) if (L.tiles[cy + DY[d]]?.[cx + DX[d]]?.hidden) todo.push([cx + DX[d], cy + DY[d]]);
    }
  }

  /** X-ray specs: every hill see-through. */
  xray() { for (const k of this.hills.keys()) { const [x, y] = k.split(',').map(Number); this.revealHill(x, y); } }

  /** Trap detector: every siding off the real line (dead ends and stone lures) glows red for `sec` seconds. */
  flashTraps(sec) {
    const L = this.level;
    if (this.traps) this.dropTraps();
    const onRoute = new Set(L.path.map((c) => c.x + ',' + c.y));
    const group = new THREE.Group();
    const m = new THREE.MeshBasicMaterial({ color: '#ff3b30', transparent: true, opacity: 0.55, depthWrite: false, depthTest: false });
    const plane = new THREE.PlaneGeometry(CELL * 0.9, CELL * 0.9).rotateX(-Math.PI / 2);
    for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) {
      const t = L.tiles[y][x];
      if (!t || onRoute.has(x + ',' + y) || !['track', 'rock', 'buffer'].includes(t.type)) continue;
      const mesh = new THREE.Mesh(plane, m);
      this.cellPos(x, y, mesh.position);
      mesh.position.y = t.hidden ? 1.9 : 0.3; // on top of a hill when the siding is inside one
      mesh.renderOrder = 5;
      group.add(mesh);
      if (t.type !== 'track') {
        const s = textSprite('⛔', { bg: '#ffffff', fg: '#e23b3b', size: 1.4, radius: 50, border: '#e23b3b', keep: true });
        s.position.set(mesh.position.x, mesh.position.y + 1.1, mesh.position.z);
        group.add(s);
      }
    }
    this.root.add(group);
    this.traps = { group, mat: m, until: this.time + sec };
    return group.children.length;
  }

  dropTraps() { this.root.remove(this.traps.group); disposeTree(this.traps.group); this.traps = null; }

  hideHills() {
    for (const hill of this.hills.values()) hill.traverse((o) => {
      if (o.isMesh && o.userData.solid) { o.material.dispose(); o.material = o.userData.solid; delete o.userData.solid; }
    });
  }

  /** Apply the player's choices: piece k goes on gap k. Rebuilds pieces and markers. Returns the simulation. */
  setChoices(choices) {
    const L = this.level;
    if (L.bare) { this.pointer.visible = this.headingArrow.visible = false; return null; }
    this.choices = choices.slice(0, L.gapCount);
    const sim = simulate(L, this.choices);
    this.sim = sim;
    const seen = new Set();
    this.choices.forEach((c, i) => {
      const g = L.gaps[i];
      const a = opp(g.heading), b = turn(g.heading, c);
      const key = `${i}:${a}${b}`;
      seen.add(key);
      if (!this.pieces.has(key)) {
        const piece = trackPiece(a, b, this.pieceColor);
        this.cellPos(g.x, g.y, piece.position);
        piece.userData.born = this.time;
        piece.scale.setScalar(0.01);
        if (this.time > 0.1) this.burstStars(piece.position.x, 0.4, piece.position.z, 10, 0.45);
        this.piecesGroup.add(piece);
        this.pieces.set(key, piece);
      }
    });
    for (const [key, piece] of this.pieces) {
      if (!seen.has(key)) { this.piecesGroup.remove(piece); this.pieces.delete(key); }
    }
    const n = this.choices.length;
    for (const gm of this.gapMarkers) {
      gm.filled = gm.i < n;
      gm.q.visible = !gm.filled;
      gm.plane.visible = !gm.filled;
      gm.next = gm.i === n;
    }
    const nx = n < L.gapCount ? L.gaps[n] : null;
    this.pointer.visible = this.headingArrow.visible = !!nx;
    if (nx) {
      const p = this.cellPos(nx.x, nx.y, tmpV);
      this.pointer.position.set(p.x, 2.2, p.z);
      this.pointerBase = p.clone();
      this.headingArrow.position.set(p.x - DX[nx.heading] * 0.45, 0.04, p.z - DY[nx.heading] * 0.45);
      this.headingArrow.rotation.z = -nx.heading * Math.PI / 2;
    }
    // Optional helper: show where a wrong track would crash before the train runs.
    this.crossMark.visible = sim.result === 'crash' && this.showCross === true;
    if (this.crossMark.visible) {
      const c = sim.crash;
      const p = this.cellPos(c.x, c.y, tmpV);
      this.crossMark.position.set(p.x, 1.3, p.z);
    }
    return sim;
  }

  get filledCount() { return this.sim.steps.filter((s) => s.gap !== undefined).length; }

  // ---------- running the train ----------
  buildRoute(sim) {
    const L = this.level;
    const segs = [];
    let s = 0;
    const addTile = (x, y, a, b, tEnd = 1) => {
      const smp = tileSampler(a, b);
      const c = this.cellPos(x, y);
      segs.push({ cx: c.x, cz: c.z, at: smp.at, len: smp.len * tEnd, tEnd, s0: s });
      s += smp.len * tEnd;
    };
    const sh = L.start.heading;
    addTile(L.start.ox, L.start.oy, opp(sh), sh);
    for (const st of sim.steps) addTile(st.x, st.y, st.a, st.b);
    let endS, outcome;
    if (sim.result === 'win') {
      const dh = L.dest.heading;
      addTile(L.dest.ox, L.dest.oy, opp(dh), dh);
      const s1 = s;
      addTile(L.dest.ox + DX[dh], L.dest.oy + DY[dh], opp(dh), dh, 0.5);
      endS = s1 + 0.1;
      outcome = 'win';
    } else {
      const c = sim.crash;
      const s1 = s;
      const reason = sim.reason;
      // A stone or buffer is a hard stop. A wrong piece runs off the rails so the miss is obvious.
      const reach = { buffer: 0.92, gap: 0.42, rock: 0.28, offtrack: 2.35, derail: 1.9, loop: 1.55 };
      const hard = reason === 'buffer' || reason === 'gap' || reason === 'rock';
      addTile(c.x, c.y, opp(c.heading), c.heading, hard ? 0.55 : 1);
      endS = s1 + (reach[reason] ?? 1.8);
      outcome = 'crash';
    }
    // Distance to drive. A win uses the shared model (travel.js), so the browser train takes exactly as
    // many steps as the room server allows for (rooms.js too-fast check); endS above agrees to float noise.
    const startS = ROUTE_START;
    const dist = outcome === 'win' ? winRouteLength(sim.steps) : endS - startS;
    const brake = outcome === 'win' || sim.reason === 'buffer' || sim.reason === 'gap' || sim.reason === 'rock';
    return { segs, startS, endS: startS + dist, dist, brake, outcome, reason: sim.reason, crash: sim.crash };
  }

  routePos(route, s) {
    const segs = route.segs;
    let seg = segs[0];
    if (s > 0) for (const sg of segs) { if (s >= sg.s0) seg = sg; else break; }
    const local = Math.max(0, Math.min(seg.len, s - seg.s0));
    const t = (local / seg.len) * seg.tEnd;
    const p = seg.at(t);
    const e = 0.002;
    const p0 = seg.at(Math.max(0, t - e)), p1 = seg.at(Math.min(1, t + e));
    let tx = p1.x - p0.x, tz = p1.z - p0.z;
    const l = Math.hypot(tx, tz) || 1;
    tx /= l; tz /= l;
    const extra = s - seg.s0 - local; // extrapolate beyond the ends
    return { x: seg.cx + p.x + tx * extra, z: seg.cz + p.z + tz * extra, tx, tz };
  }

  placeTrain(train, route, s) {
    train.parts.forEach((part, i) => {
      const p = this.routePos(route, s - train.offsets[i]);
      part.position.set(p.x, 0.12, p.z);
      part.rotation.y = Math.atan2(-p.tz, p.tx);
    });
  }

  /** Riding along: the wagons nod over the rail joints and lean outwards a little in the curves. */
  sway(run, moved) {
    if (moved <= 0) return;
    const s = run.route.startS + run.d, soft = 1 - Math.exp(-moved * 2.6), speed = Math.min(1.4, run.v / TRAIN_VMAX);
    run.train.parts.forEach((part, i) => {
      const u = part.userData, b = u.body;
      if (!b) return;
      const bend = wrapAngle(part.rotation.y - (u.yaw ?? part.rotation.y)) / moved; // 1 / radius, + to the left
      u.yaw = part.rotation.y;
      b.rotation.x += (THREE.MathUtils.clamp(bend, -1, 1) * 0.085 * speed - b.rotation.x) * soft;
      b.rotation.z = Math.sin(s * 3.1 - i * 1.9) * 0.008 * speed;
      b.position.y = Math.abs(Math.sin(s * 4.4 - i * 1.3)) * 0.016 * speed + (i ? 0 : this.hop || 0);
    });
  }

  resetTrain() {
    this.hideHills();
    if (this.mood) Object.assign(this.mood, { start: 'wave', goal: 'idle', driver: 'idle' });
    if (!this.train) return; // a bare board
    const route = this.buildRoute({ steps: [], result: 'crash', reason: 'none', crash: { x: this.level.start.x, y: this.level.start.y, heading: this.level.start.heading } });
    for (const part of this.train.parts) {
      part.userData.yaw = undefined;
      part.userData.body.rotation.set(0, 0, 0);
      part.userData.body.position.set(0, 0, 0);
    }
    this.placeTrain(this.train, route, route.startS);
    this.train.group.visible = true;
  }

  /**
   * Send the train with the given choices. opts: { ghost, color, speed, clock, onArrive, onCrash, onDone(outcome, reason), onChuff,
   * setTimer, clearTimer }.
   * clock(): monotonic ms (performance.now). With it (online races) the drive follows real time since this
   * launch instead of summed frame times, so a slow or uneven frame rate cannot delay the finish the server
   * checks; the picture follows that drive with a bounded catch-up (see updateRun). A winning clock-driven
   * run of this board's own train also gets a finish timer (armFinish): its onArrive fires when the shared
   * travel time is up even if no frame is drawn (hidden tab, stalled rendering). setTimer / clearTimer
   * (default setTimeout / clearTimeout) are for tests. Returns the run object.
   */
  run(choices, opts = {}) {
    const sim = simulate(this.level, choices);
    const route = this.buildRoute(sim);
    let train = this.train;
    if (opts.ghost) {
      train = makeTrain(opts.color || '#888', { ghost: true });
      this.root.add(train.group);
    } else {
      // A new departure replaces this board's train (and cancels the old attempt's finish). Ghosts stay.
      this.dropRuns((r) => !r.ghost);
      this.resetTrain();
    }
    // d/v: distance driven and speed, advanced in fixed steps (travel.js); acc: frame time not yet stepped
    const run = { train, route, d: 0, v: 0, acc: 0, state: 'moving', t: 0, ghost: !!opts.ghost, opts, sim, chuff: 0, cancelled: false, arrived: false, finishTimer: null };
    // clock-driven: lg is the logical drive ({ d, v, n: steps taken }), timed from the launch; d is the picture
    if (opts.clock) {
      Object.assign(run, { lg: { d: 0, v: 0, n: 0, stopped: false }, startedAt: opts.clock(), seenAt: opts.clock() });
      if (!run.ghost && route.outcome === 'win' && opts.onArrive) this.armFinish(run);
    }
    if (!opts.ghost) Object.assign(this.mood, { start: 'wave', goal: 'wave', driver: 'wave' });
    this.runs.push(run);
    return run;
  }

  /**
   * The logical finish of a clock-driven winning run, on a timer: due once the shared travel model's step
   * count for this route (travel.js travelSteps, the same steps rooms.js allows for) has passed on the
   * run's clock since launch. No frame is needed: the timer advances the logical drive itself, and re-arms
   * if it fires a little early by that clock. Crash routes and ghosts never get one.
   */
  armFinish(run) {
    const set = run.opts.setTimer || ((fn, ms) => setTimeout(fn, ms));
    const dueMs = (travelSteps(run.route.dist, run.opts.speed || 1) * 1000) / STEPS_PER_SEC;
    const arm = () => {
      const wait = Math.max(1, Math.ceil(dueMs - (run.opts.clock() - run.startedAt)));
      run.finishTimer = set(() => {
        run.finishTimer = null;
        if (run.cancelled || run.lg.stopped) return;
        this.advanceLogical(run, run.opts.clock());
        if (!run.lg.stopped) arm();
      }, wait);
    };
    arm();
  }

  /** A run's finish is off: its timer is cleared and its onArrive never fires (replaced or settled attempt). */
  cancelRun(run) {
    run.cancelled = true;
    clearFinish(run);
  }

  /** Remove (and cancel) the runs matching `which`. */
  dropRuns(which) {
    for (const r of this.runs) if (which(r)) this.cancelRun(r);
    this.runs = this.runs.filter((r) => !which(r));
  }

  /**
   * The round is settled (or the game ended): no run on this board may report a finish any more. The
   * trains keep driving on screen; only their pending finish timers and arrivals are cancelled.
   */
  settleRuns() {
    for (const r of this.runs) this.cancelRun(r);
  }

  dropGhost(run) { this.root.remove(run.train.group); disposeTree(run.train.group); }

  stopRuns() {
    for (const r of this.runs) { this.cancelRun(r); if (r.ghost) this.dropGhost(r); }
    this.runs = [];
    this.resetTrain();
  }

  /** Put this board's train back at the station without removing other players' ghosts. */
  stopPlayerRun() {
    this.dropRuns((r) => !r.ghost);
    this.resetTrain();
  }

  /**
   * Online (clock-driven) runs: take every logical step due by `now` (ms on the run's clock), however few
   * frames there were. Its arrival is the finish sent to the server (onArrive: once, never for a cancelled
   * run, never for a crash route), on the same step count the server uses. Called by the render loop
   * (updateRun) and by the finish timer (armFinish), whichever comes first.
   */
  advanceLogical(run, now) {
    const lg = run.lg;
    if (lg.stopped) return;
    const due = Math.floor(((now - run.startedAt) * STEPS_PER_SEC) / 1000);
    while (lg.n < due) {
      lg.n++;
      if (stepTrain(lg, run.route.dist, run.route.brake, run.opts.speed || 1)) { lg.stopped = true; break; }
    }
    if (!lg.stopped) return;
    clearFinish(run);
    if (run.route.outcome === 'win' && !run.cancelled && !run.arrived) {
      run.arrived = true;
      run.opts.onArrive?.();
    }
  }

  updateRun(run, dt) {
    const k0 = run.opts.speed || 1; // Turbo engine add-on (single player only)
    run.t += dt;
    if (run.state === 'moving') {
      // Fixed steps of the shared travel model: the arrival lands on the same step count the server
      // uses, whatever the frame rate (slow frames only make the train later, never earlier).
      const d0 = run.d;
      let justStopped = null;
      if (run.lg) {
        // Online: the logical drive takes every step due by the monotonic time since launch, however few
        // frames there were (the frame dt is capped at 50 ms, so summing frames runs slow below 20 fps).
        // The finish timer (armFinish) gets there without frames; whichever comes first reports it, once.
        const now = run.opts.clock();
        const lg = run.lg;
        this.advanceLogical(run, now);
        // The picture follows the logical train, at most VISUAL_CATCHUP × top speed (over at most
        // MAX_CATCHUP_DT of real time per frame): normally the same spot; after a stall it glides, not jumps.
        const real = Math.min(MAX_CATCHUP_DT, Math.max(0, (now - run.seenAt) / 1000));
        run.seenAt = now;
        run.d = Math.min(lg.d, run.d + TRAIN_VMAX * k0 * VISUAL_CATCHUP * real);
        run.v = lg.v;
        if (lg.stopped && run.d >= lg.d) {
          run.state = run.route.outcome;
          run.t = 0;
          justStopped = run.state;
        }
      } else {
        run.acc += dt;
        while (run.acc >= TRAVEL_STEP) {
          run.acc -= TRAVEL_STEP;
          if (stepTrain(run, run.route.dist, run.route.brake, k0)) {
            run.state = run.route.outcome;
            run.t = 0;
            justStopped = run.state;
            break;
          }
        }
      }
      const moved = run.d - d0;
      this.placeTrain(run.train, run.route, run.route.startS + run.d);
      this.sway(run, moved);
      if (justStopped === 'crash') {
        if (!run.ghost) this.shake = run.route.reason === 'gap' ? 0.15 : 0.85;
        const c = run.route.crash;
        if (!run.ghost && this.level.tiles[c.y]?.[c.x]?.hidden) this.revealHill(c.x, c.y);
        const p = run.train.parts[0].position;
        this.impact(p.x, p.z, run.route.reason);
        if (!run.ghost) Object.assign(this.mood, { start: 'sad', goal: 'sad', driver: 'sad' });
        run.opts.onCrash?.(run.route.reason);
      } else if (justStopped === 'win') {
        const p = run.train.parts[0].position;
        if (!run.ghost) {
          this.burstConfetti(p.x, p.z);
          this.burstStars(p.x, 1.2, p.z, 40);
          // a moment later, a second shower falls from high above the goal (reads on a small phone)
          const later = this.time + 0.35;
          const gx = p.x, gz = p.z;
          this.animators.push((t) => { if (t > later) { this.burstConfetti(gx, gz, 4.5, 70); this.burstStars(gx, 3.5, gz, 24, 1.3); return DONE; } });
          Object.assign(this.mood, { start: 'cheer', goal: 'cheer', driver: 'cheer' });
          for (const b of this.folks.goal) b.userData.jump();
          if (this.theme.tod === 'night') this.fireworks(); else this.rainbow();
        }
        if (!run.lg) run.opts.onArrive?.(); // clock-driven runs already reported the logical arrival
      }
      // wheels and smoke
      run.train.roll(moved);
      run.chuff += moved;
      if (!run.ghost && this.q && this.q.name !== 'low' && run.v > TRAIN_VMAX * 0.92) this.speedLines(run, moved);
      if (run.chuff > 0.55) {
        run.chuff = 0;
        const loco = run.train.parts[0];
        if (loco.userData.chimney) { // electric engines make no steam
          const c = loco.localToWorld(loco.userData.chimney.clone());
          this.puff(c.x, c.y, c.z, 0.62, run.ghost ? '#dddddd' : '#ffffff');
        }
        // a little dust from the last wagon's wheels
        if (!run.ghost && this.q && this.q.name !== 'low' && run.v > 1.5 && this.theme.extras !== 'reef') {
          const p = run.train.parts.at(-1).position;
          this.puff(p.x + (Math.random() - 0.5) * 0.5, 0.14, p.z + (Math.random() - 0.5) * 0.5, 0.42, this.dustColor, false, 0.25);
        }
        run.opts.onChuff?.();
      }
    } else if (run.state === 'crash') {
      this.poseCrash(run);
      const hold = run.route.reason === 'gap' ? 0.65 : 1.15;
      if (run.t > hold && !run.done) { run.done = true; run.opts.onDone?.('crash', run.route.reason); }
    } else if (run.state === 'win') {
      if (run.t > 1.4 && !run.done) { run.done = true; run.opts.onDone?.('win'); }
    }
    if (run.ghost && run.done) {
      run.fade = (run.fade || 1) - dt;
      run.train.group.traverse((o) => { if (o.material) o.material.opacity = Math.max(0, 0.4 * run.fade); });
      if (run.fade <= 0) { this.dropGhost(run); run.dead = true; }
    }
  }

  /** Hold a wreck pose until the run is cleared. Local +x is the train's forward. */
  poseCrash(run) {
    const reason = run.route.reason;
    const k = Math.min(1, run.t / 0.62);
    const e = 1 - (1 - k) ** 3;
    const [loco, c1, c2] = run.train.parts;
    const lb = loco.userData.body, b1 = c1.userData.body, b2 = c2.userData.body;
    if (reason === 'gap') {
      lb.rotation.x = e * 0.22;
      return;
    }
    if (reason === 'buffer' || reason === 'rock') {
      const bounce = Math.sin(Math.min(1, run.t / 0.28) * Math.PI);
      const back = -bounce * (reason === 'rock' ? 0.62 : 0.48);
      lb.position.x = back;
      b1.position.x = back * 0.7;
      b2.position.x = back * 0.4;
      lb.rotation.x = bounce * (reason === 'rock' ? 0.85 : 0.5);
      b1.rotation.x = bounce * 0.25;
      return;
    }
    const side = reason === 'loop' ? Math.sin(Math.min(run.t, 0.62) * 7) : 1;
    lb.rotation.z = e * 1.6 * side;
    lb.rotation.x = e * (reason === 'offtrack' ? 1.05 : 0.5);
    lb.position.y = Math.sin(Math.min(1, k) * Math.PI) * 0.7;
    lb.position.x = e * 0.62;
    lb.position.z = e * 0.42 * side;
    b1.rotation.y = e * 1.15 * side;
    b1.rotation.z = e * 0.95 * side;
    b1.position.y = Math.sin(k * Math.PI) * 0.32;
    b1.position.z = e * 0.28 * side;
    b2.rotation.y = -e * 1.3 * side;
    b2.rotation.z = -e * 0.75 * side;
    b2.position.y = Math.sin(Math.max(0, k - 0.12) * Math.PI) * 0.22;
  }

  impact(x, z, reason) {
    const palette = {
      buffer: ['#ffffff', '#ffd0d0', '#e8453c', '#ffd23f'],
      rock: ['#8d8a86', '#5c5854', '#ffb020', '#ffffff'],
      offtrack: ['#c4a574', '#8d6b4a', '#efe6d6', '#9ccc6a'],
      derail: ['#ffb020', '#ff5a1f', '#ffe08a', '#ffffff'],
      loop: ['#d0d0d0', '#ffd23f', '#ffffff'],
      gap: ['#ffffff', '#d9d4ea'],
    }[reason] || ['#ffb020', '#ffffff'];
    const n = Math.round((reason === 'gap' ? 8 : 26) * (this.q.particles * 0.5 + 0.5));
    for (let i = 0; i < n; i++) this.puff(x, 0.4 + Math.random() * 0.5, z, 0.5 + Math.random() * 0.8, palette[i % palette.length], true);
    if (reason === 'gap') return;
    // a ring of dust along the ground, bits flying off, and sparks where metal hits something hard
    for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2; this.puff(x + Math.cos(a) * 0.4, 0.15, z + Math.sin(a) * 0.4, 0.8, this.dustColor, false, 0.12, Math.cos(a) * 2.6, Math.sin(a) * 2.6); }
    this.chunks(x, z, reason === 'rock' ? ['#8d8a86', '#b5b0a8', '#6b6762'] : ['#8a5a36', '#6b4226', this.theme.ground[0], this.theme.dirt], 16);
    if (reason !== 'offtrack') this.sparks(x, 0.45, z, 26);
  }

  // ---------- particles ----------
  /** A ball of smoke that swells and fades. burst: thrown out in all directions; else it rises at `rise` (and drifts by vx, vz). */
  puff(x, y, z, size, color, burst = false, rise = 1.1, vx = 0, vz = 0) {
    let p = this.puffs.find((q) => !q.alive);
    if (!p) {
      if (this.puffs.length >= MAX_PUFFS) return;
      p = { alive: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(), color: new THREE.Color() };
      this.puffs.push(p);
    }
    p.alive = true;
    p.life = 0;
    p.max = burst ? 1.2 : 1.6;
    p.size = size;
    p.spin = Math.random() * 6.3;
    p.color.set(color);
    p.pos.set(x, y, z);
    if (burst) p.vel.set((Math.random() - 0.5) * 3, 1 + Math.random() * 2, (Math.random() - 0.5) * 3);
    else p.vel.set((Math.random() - 0.5) * 0.25 + vx, rise, (Math.random() - 0.5) * 0.25 + vz);
  }

  /** All smoke is one instanced mesh of soft round pictures (it was a mesh and a draw call per puff). */
  updatePuffs(dt) {
    if (!this.puffs.length) return;
    const im = this.smoke || (this.smoke = fadingSprites('puff', MAX_PUFFS));
    if (!im.parent) this.root.add(im);
    const m4 = this._m4, q = this._q, sc = this._sc, fade = im.userData.fade;
    let n = 0;
    for (const p of this.puffs) {
      if (!p.alive) continue;
      p.life += dt;
      const k = p.life / p.max;
      if (k >= 1) { p.alive = false; continue; }
      p.pos.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(Math.max(0, 1 - dt * 1.5));
      const s = p.size * (0.32 + Math.sqrt(k) * 1.0);
      q.copy(this.cam.quaternion);
      im.setMatrixAt(n, m4.compose(p.pos, q, sc.set(s, s, s)));
      im.setColorAt(n, p.color);
      fade.array[n++] = 0.9 * Math.min(1, (1 - k) * 1.5) * Math.min(1, k * 12);
    }
    im.count = n;
    if (!n) return;
    im.instanceMatrix.needsUpdate = im.instanceColor.needsUpdate = fade.needsUpdate = true;
  }

  /** At top speed, thin streaks of wind stay behind beside the train (more of them with a Turbo engine). */
  speedLines(run, moved) {
    run.wind = (run.wind || 0) + moved * Math.min(3, (run.v / TRAIN_VMAX) ** 2);
    if (run.wind < 0.42) return;
    run.wind = 0;
    const L = this.lines || (this.lines = { im: null, list: Array.from({ length: 24 }, () => ({ life: 1, max: 1, pos: new THREE.Vector3(), yaw: 0, len: 1 })) });
    const l = L.list.find((o) => o.life >= o.max);
    if (!l) return;
    const part = run.train.parts[Math.floor(Math.random() * run.train.parts.length)], yaw = part.rotation.y, side = (Math.random() < 0.5 ? -1 : 1) * (0.55 + Math.random() * 0.5);
    l.pos.set(part.position.x + Math.sin(yaw) * side, 0.35 + Math.random() * 0.9, part.position.z + Math.cos(yaw) * side);
    l.yaw = yaw; l.life = 0; l.max = 0.38; l.len = 0.7 + Math.random() * 0.9;
  }

  updateLines(dt) {
    const L = this.lines;
    if (!L) return;
    if (!L.im) this.root.add(L.im = fadingSprites('dash', L.list.length));
    const m4 = this._m4, q = this._q, sc = this._sc, fade = L.im.userData.fade;
    let n = 0;
    for (const l of L.list) {
      if (l.life >= l.max) continue;
      l.life += dt;
      const k = Math.min(1, l.life / l.max);
      L.im.setMatrixAt(n, m4.compose(l.pos, q.setFromEuler(this._e.set(-Math.PI / 2, 0, l.yaw)), sc.set(l.len, 0.05, 1)));
      L.im.setColorAt(n, WHITE);
      fade.array[n++] = Math.sin(k * Math.PI) * 0.6;
    }
    L.im.count = n;
    if (n) L.im.instanceMatrix.needsUpdate = L.im.instanceColor.needsUpdate = fade.needsUpdate = true;
  }

  /** Bright sparks (a hard crash). */
  sparks(x, y, z, count) {
    const P = this.fxPools();
    for (let i = 0; i < Math.round(count * this.q.particles) && P.stars.length < P.star.instanceMatrix.count; i++) {
      const a = Math.random() * Math.PI * 2, v = 2.5 + Math.random() * 4;
      P.stars.push({ life: 0, max: 0.35 + Math.random() * 0.35, size: 0.18 + Math.random() * 0.16, color: new THREE.Color(i % 3 ? '#ffd04a' : '#ff8a2a'), pos: new THREE.Vector3(x, y, z), vel: new THREE.Vector3(Math.cos(a) * v, 1.5 + Math.random() * 3.5, Math.sin(a) * v) });
    }
  }

  /** Splinters, pebbles and clods thrown up by a crash (from the confetti pool). */
  chunks(x, z, colors, n) {
    const P = this.fxPools();
    for (let i = 0; i < Math.round(n * this.q.particles) && P.confs.length < P.conf.instanceMatrix.count; i++) {
      const a = Math.random() * Math.PI * 2, sp = 1 + Math.random() * 2.4;
      P.confs.push({ life: 1.6, s: 0.5 + Math.random() * 0.6, color: new THREE.Color(colors[i % colors.length]), pos: new THREE.Vector3(x, 0.3, z), vel: new THREE.Vector3(Math.cos(a) * sp, 2.4 + Math.random() * 2.6, Math.sin(a) * sp), rot: new THREE.Euler(Math.random() * 6, Math.random() * 6, 0), spin: new THREE.Vector3(Math.random() * 14, Math.random() * 14, 0) });
    }
  }

  /** Is the player's train under this normalised device coordinate? (tap the train to toot) */
  hitTrain(ndcX, ndcY) {
    if (!this.train?.group.visible) return false;
    const ray = this._ray || (this._ray = new THREE.Raycaster());
    ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.cam);
    return ray.intersectObject(this.train.group, true).length > 0;
  }

  /** Tap on a toy (Toy Town): it hops and spins. Returns the toy's kind, or null. */
  poke(ndcX, ndcY) {
    if (!this.pokeables?.length && !this.critters && !this.sky2) return null;
    const ray = this._ray || (this._ray = new THREE.Raycaster());
    ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.cam);
    const critter = this.critters?.hit(ray); // a tapped butterfly flies off, a duck or a penguin hops
    if (critter) return critter;
    const moon = this.sky2?.hit(ray); // the night moon wakes up
    if (moon) return moon;
    if (!this.pokeables?.length) return null;
    const hit = ray.intersectObjects(this.pokeables, true)[0];
    if (!hit) return null;
    let obj = hit.object;
    while (obj && !this.pokeables.includes(obj)) obj = obj.parent;
    if (!obj || this.poked) return null; // one toy at a time
    this.poked = { obj, at: this.time };
    return obj.name;
  }

  /** Toot! The engine hops, puffs a big cloud of steam (or sparkles, if electric) and the passengers wave. */
  toot() {
    if (!this.train || this.time - (this.tootAt ?? -9) < 0.7) return false;
    this.tootAt = this.time;
    const loco = this.train.parts[0];
    loco.updateMatrixWorld(true);
    if (loco.userData.chimney) {
      const c = loco.localToWorld(loco.userData.chimney.clone());
      for (let i = 0; i < 5; i++) this.puff(c.x, c.y + i * 0.12, c.z, 0.7 + i * 0.12, '#ffffff');
    } else {
      const p = loco.getWorldPosition(new THREE.Vector3());
      this.burstStars(p.x, 1.5, p.z, 12, 0.55);
    }
    this.waveUntil = this.time + 1.8;
    return true;
  }

  /** Lazily made instanced meshes: all confetti in one draw call, all sparkle stars in another. */
  fxPools() {
    if (this.pools) return this.pools;
    const mk = (geo, mat, n) => {
      const im = new THREE.InstancedMesh(geo, mat, n);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.count = 0;
      im.frustumCulled = false;
      im.setColorAt(0, new THREE.Color());
      this.root.add(im);
      return im;
    };
    const conf = mk(new THREE.PlaneGeometry(0.24, 0.15), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), 220);
    const star = mk(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: starTexture(), transparent: true, depthWrite: false }), 320); // room for a night win's fireworks
    this.pools = { conf, star, confs: [], stars: [] };
    return this.pools;
  }

  burstConfetti(x, z, y = 1, n = 90) {
    const P = this.fxPools();
    const colors = ['#ff5d5d', '#ffd23f', '#3fa9e0', '#6bd36b', '#c57bff', '#ff8c42'];
    for (let i = 0; i < Math.round(n * this.q.particles); i++) {
      if (P.confs.length >= P.conf.instanceMatrix.count) break;
      const a = Math.random() * Math.PI * 2, sp = 1.5 + Math.random() * 3;
      P.confs.push({
        life: 0, color: new THREE.Color(colors[i % colors.length]),
        pos: new THREE.Vector3(x, y, z), vel: new THREE.Vector3(Math.cos(a) * sp, 5 + Math.random() * 4, Math.sin(a) * sp),
        rot: new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6), spin: new THREE.Vector3(Math.random() * 10, Math.random() * 10, Math.random() * 10),
      });
    }
  }

  /** Night wins: rockets whoosh up behind the board, leaving sparks, and burst into stars of one colour. */
  fireworks(n = 5) {
    const P = this.fxPools();
    const ext = this.trackExtent, cols = ['#ff5d5d', '#ffd23f', '#5fd3ff', '#6bd36b', '#c57bff', '#ff8cc6'];
    const per = Math.max(16, Math.round(50 * this.q.particles));
    for (let i = 0; i < n; i++) {
      const at = this.time + 0.25 + i * 0.5 + Math.random() * 0.2, x = (Math.random() - 0.5) * ext.x * 1.5, z = -ext.z * (0.1 + Math.random() * 0.7);
      const top = 7.5 + Math.random() * 3, color = new THREE.Color(cols[(i + Math.floor(Math.random() * 6)) % cols.length]);
      this.animators.push((t) => {
        if (t < at) return;
        const k = (t - at) / 0.75;
        if (k < 1) { // rising: a little trail of golden sparks
          if (P.stars.length < P.star.instanceMatrix.count) P.stars.push({ life: 0, max: 0.3, size: 0.16, color: new THREE.Color('#ffe2a0'), pos: new THREE.Vector3(x, 0.4 + Math.sin(k * Math.PI / 2) * top, z), vel: new THREE.Vector3((Math.random() - 0.5) * 0.3, -0.6, (Math.random() - 0.5) * 0.3) });
          return;
        }
        this.onPop?.(); // main.js plays the bang
        for (let j = 0; j < per && P.stars.length < P.star.instanceMatrix.count; j++) {
          const u = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, s = Math.sqrt(1 - u * u), v = 3.6 + Math.random() * 0.9;
          P.stars.push({ life: 0, max: 1.2 + Math.random() * 0.6, size: 0.6 + Math.random() * 0.3, color, pos: new THREE.Vector3(x, 0.4 + top, z), vel: new THREE.Vector3(Math.cos(a) * s * v, u * v + 0.8, Math.sin(a) * s * v) });
        }
        return DONE;
      });
    }
  }

  /** Day wins: a rainbow arches up beyond the far edge of the board, stays a few seconds and fades. */
  rainbow() {
    if (this.rainbowMesh) return;
    const ext = this.trackExtent, R = Math.max(ext.x, 5) * 1.0, bands = ['#ff4b4b', '#ff9a2e', '#ffe14a', '#5fd36b', '#4aa8ff', '#6a5cff', '#b06cff'];
    const g = new THREE.RingGeometry(R * 0.78, R, 48, bands.length, 0, Math.PI).toNonIndexed();
    const p = g.attributes.position, col = new Float32Array(p.count * 3), c = new THREE.Color();
    for (let i = 0; i < p.count; i += 3) {
      const r = (Math.hypot(p.getX(i), p.getY(i)) + Math.hypot(p.getX(i + 1), p.getY(i + 1)) + Math.hypot(p.getX(i + 2), p.getY(i + 2))) / 3;
      c.set(bands[Math.min(bands.length - 1, Math.floor(((R - r) / (R * 0.22)) * bands.length))]); // red on the outside
      for (let j = 0; j < 3; j++) c.toArray(col, (i + j) * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const m = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, fog: false });
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(0, -5.5, -ext.z - 3); // its feet go down behind the island, which hides them
    mesh.rotation.x = -0.35; // leaning back a little towards the steep camera
    this.root.add(mesh);
    // shrink it until its top is clear of the top of the view (the top bar); no room at all (a landscape phone): no rainbow
    // (the top bar is a smaller share of a tall portrait view than of a short landscape one)
    const top = new THREE.Vector3(), clear = this.camera.aspect < 1 ? 0.8 : 0.55;
    for (let i = 0; ; i++) {
      mesh.updateMatrixWorld(true);
      if (mesh.localToWorld(top.set(0, R, 0)).project(this.camera).y < clear) break;
      if (i === 6) { this.root.remove(mesh); g.dispose(); m.dispose(); return; }
      mesh.scale.multiplyScalar(0.85);
    }
    this.rainbowMesh = mesh;
    const t0 = this.time;
    this.animators.push((t) => {
      const k = t - t0;
      m.opacity = 0.7 * Math.min(1, k / 0.9) * (k > 6 ? Math.max(0, 1 - (k - 6) / 1.5) : 1);
      if (k > 7.5) { this.root.remove(mesh); g.dispose(); m.dispose(); this.rainbowMesh = null; return DONE; }
    });
  }

  /** Golden twinkling stars that fly up and out (a win, a placed piece). */
  burstStars(x, y, z, count = 12, spread = 1) {
    const P = this.fxPools();
    count = Math.max(4, Math.round(count * this.q.particles));
    const cols = ['#ffd23f', '#ffb020', '#ff7eb6', '#5fd3ff', '#ffe98a', '#b98bff'];
    for (let i = 0; i < count; i++) {
      if (P.stars.length >= P.star.instanceMatrix.count) break;
      const a = Math.random() * Math.PI * 2, v = (1 + Math.random() * 3) * spread;
      P.stars.push({
        life: 0, max: 0.9 + Math.random() * 0.8, size: (0.35 + Math.random() * 0.4) * (spread > 0.5 ? 1.5 : 1),
        color: new THREE.Color(cols[i % cols.length]), pos: new THREE.Vector3(x, y, z),
        vel: new THREE.Vector3(Math.cos(a) * v, (2 + Math.random() * 4) * spread, Math.sin(a) * v),
      });
    }
  }

  /** Move the confetti and stars and write them into their instanced meshes. */
  updateFxPools(dt) {
    const P = this.pools;
    if (!P || (!P.confs.length && !P.stars.length && !P.conf.count && !P.star.count)) return;
    const m4 = this._m4, q = this._q, sc = this._sc;
    P.confs = P.confs.filter((c) => (c.life += dt) < 3.5 && c.pos.y > 0);
    P.confs.forEach((c, i) => {
      c.vel.y -= 9 * dt;
      c.vel.multiplyScalar(1 - dt * 1.2);
      c.pos.addScaledVector(c.vel, dt);
      c.rot.x += c.spin.x * dt; c.rot.y += c.spin.y * dt; c.rot.z += c.spin.z * dt;
      P.conf.setMatrixAt(i, m4.compose(c.pos, q.setFromEuler(c.rot), sc.setScalar(c.s || 1)));
      P.conf.setColorAt(i, c.color);
    });
    P.conf.count = P.confs.length;
    P.conf.instanceMatrix.needsUpdate = true;
    if (P.conf.instanceColor) P.conf.instanceColor.needsUpdate = true;
    // stars face the camera, twinkle, and fade out by shrinking and darkening
    const camQ = this.cam.quaternion, roll = this._roll || (this._roll = new THREE.Quaternion()), fwd = this._fwd || (this._fwd = new THREE.Vector3(0, 0, 1));
    P.stars = P.stars.filter((p) => (p.life += dt) < p.max);
    const col = this._col || (this._col = new THREE.Color());
    P.stars.forEach((p, i) => {
      const k = p.life / p.max;
      p.vel.y -= 4 * dt;
      p.vel.multiplyScalar(1 - dt * 1.4);
      p.pos.addScaledVector(p.vel, dt);
      const tw = 0.75 + 0.25 * Math.sin(p.life * 30 + p.max * 10);
      const size = Math.max(0.001, p.size * Math.sin(Math.min(1, k * 4) * Math.PI / 2) * tw * (1 - k * 0.5) * (1 - k * k * 0.6));
      q.copy(camQ).multiply(roll.setFromAxisAngle(fwd, p.life * 2));
      P.star.setMatrixAt(i, m4.compose(p.pos, q, sc.set(size, size, size)));
      P.star.setColorAt(i, col.copy(p.color).lerp(WHITE, 0.15));
    });
    P.star.count = P.stars.length;
    P.star.instanceMatrix.needsUpdate = true;
    if (P.star.instanceColor) P.star.instanceColor.needsUpdate = true;
  }

  // ---------- frame ----------
  update(dt) {
    this.time += dt;
    const t = this.time;
    fxTime.value = t;
    if (this.weatherMesh) this.weatherMesh.visible = !quality.calm; // Less motion can be switched on in the middle of a level
    fxLight.value = this.theme.tod === 'night' ? 0.45 : 1; // (each split-screen board updates just before it is drawn)
    this.updateFxPools(dt);
    // the little hop after a toot (not while the train lies crashed)
    if (this.tootAt !== undefined && !this.runs.some((r) => r.state === 'crash' && !r.ghost)) {
      const k = (t - this.tootAt) / 0.45, lb = this.train.parts[0].userData.body;
      this.hop = k < 1 ? Math.sin(k * Math.PI) * 0.22 : 0;
      if (k < 1) lb.position.y = this.hop;
      else if (lb.position.y !== 0) lb.position.y = 0; // always land back on the rails, even after a slow frame
    }
    if (this.train?.driver) this.train.driver.userData.anim(t, dt, this.mood.driver);
    if (this.traps) {
      this.traps.mat.opacity = 0.35 + 0.3 * Math.abs(Math.sin(t * 6));
      if (t > this.traps.until) this.dropTraps();
    }
    for (let i = 0; i < this.animators.length; i++) if (this.animators[i](t, dt) === DONE) this.animators.splice(i--, 1);
    if (this.poked) {
      // a poked toy hops and does a little spin (on its inner part, which no animator touches)
      const { obj, at } = this.poked, inner = obj.children[0];
      if (obj.name === 'toyBlocks') {
        // a block tower topples over, lies there a moment, then springs back up with a wobble
        const k = t - at, e = 0.28, dir = obj.userData.tip || 1;
        const a = k < 0.35 ? (k / 0.35) ** 2 * 1.5 : k < 0.5 ? 1.5 - Math.sin(((k - 0.35) / 0.15) * Math.PI) * 0.12 : k < 0.9 ? 1.5 : k < 1.25 ? 1.5 * (1 - (k - 0.9) / 0.35) : -Math.sin((k - 1.25) * 14) * 0.2 * Math.max(0, 1 - (k - 1.25) / 0.5);
        // it falls sideways on screen (along the board's x), whichever way the tower is turned:
        // seen from above, a tower falling away from the camera looks just like one standing up
        const r = obj.rotation.y, u = tmpV.set(Math.cos(r) * dir, 0, Math.sin(r) * dir);
        const axis = tmpV2.set(0, 1, 0).cross(u).normalize();
        inner.quaternion.setFromAxisAngle(axis, a);
        // tip about the bottom edge of the base block, not its middle: that edge stays on the ground
        const pivot = u.multiplyScalar(e * Math.sign(a || 1));
        inner.position.copy(pivot).sub(tmpV2.copy(pivot).applyQuaternion(inner.quaternion));
        if (k > 1.75) { inner.quaternion.identity(); inner.position.set(0, 0, 0); obj.userData.tip = -dir; this.poked = null; }
      } else {
        const k = (t - at) / 0.6;
        if (k < 1) { inner.position.y = Math.sin(k * Math.PI) * 0.45; inner.rotation.y = k * Math.PI * 2; }
        else { inner.position.y = 0; inner.rotation.y = 0; this.poked = null; }
      }
    }
    for (const run of this.runs) this.updateRun(run, dt);
    this.runs = this.runs.filter((r) => !r.dead);

    // waiting at the station with steam up
    if (!this.runs.length && this.train?.parts[0].userData.chimney && t > (this.nextSigh || 0.8) && this.q?.name !== 'low') {
      this.nextSigh = t + 1.1 + Math.random() * 0.7;
      const loco = this.train.parts[0], c = loco.localToWorld(tmpV.copy(loco.userData.chimney));
      this.puff(c.x, c.y, c.z, 0.42, '#ffffff', false, 0.7);
    }
    this.updatePuffs(dt);
    this.updateLines(dt);
    for (const piece of this.piecesGroup.children) {
      const k = Math.min(1, (t - piece.userData.born) / 0.35);
      const s = k < 1 ? 1 + Math.sin(k * Math.PI) * 0.25 - (1 - k) * 0.9 : 1;
      piece.scale.setScalar(Math.max(0.01, s));
    }
    for (const gm of this.gapMarkers) {
      const pulse = 0.5 + Math.sin(t * 4 + gm.i) * 0.5;
      gm.mat.color.set(gm.next ? '#ffd23f' : '#ffffff');
      gm.mat.opacity = gm.next ? 0.7 + pulse * 0.3 : 0.55;
      gm.q.position.y = 1.2 + Math.sin(t * 2.5 + gm.i) * 0.15;
    }
    if (this.dragArrows) for (const m of this.dragArrows) {
      if (!m.visible) continue;
      const k = (Math.sin(t * 8) + 1) * 0.08 * CELL;
      m.position.set(m.userData.base.x + DX[m.userData.d] * k, 0.06, m.userData.base.z + DY[m.userData.d] * k);
    }
    if (this.pointer.visible && this.pointerBase) {
      this.pointer.position.y = 2.6 + Math.abs(Math.sin(t * 3.5)) * 0.5;
      this.pointer.rotation.y = t * 2;
      this.headingArrow.material.opacity = 0.55 + Math.sin(t * 5) * 0.35;
    }
    this.shake = Math.max(0, this.shake - dt);
  }

  /**
   * Position the camera so the whole board fits the free part of the viewport.
   * Margins (top/bottom/left/right) are in pixels of a viewport `width` × `height`; the board is
   * lens-shifted into the middle of what is left. Returns the camera target and distance.
   */
  frame(aspect, { top = 0, bottom = 0, left = 0, right = 0, height = 800, elevation = 54, azimuth = 0, zoom = 1, tight = false, valign = 'middle' } = {}) {
    const cam = this.camera;
    cam.aspect = aspect;
    cam.clearViewOffset();
    cam.updateProjectionMatrix();
    const width = Math.round(aspect * height);
    // tight: frame the playable grid plus the stations (cropping some of the decorative rim)
    const ex = tight ? (this.level.w / 2 + 1.35) * CELL : this.trackExtent.x + 0.3;
    const ez = tight ? (this.level.h / 2 + 1.35) * CELL : this.trackExtent.z + 0.3;
    const corners = this._corners || (this._corners = []);
    corners.length = 0;
    for (const x of [-ex, ex]) for (const z of [-ez, ez]) for (const y of [0, 1.2]) corners.push(new THREE.Vector3(x, y, z));
    if (tight && !this.level.bare) {
      // the waiting train sits two tiles outside the grid: keep all of it (and the goal) on screen
      const L = this.level, sh = L.start.heading, dh = L.dest.heading;
      for (const [cx, cy] of [[L.start.ox - DX[sh] * 1.4, L.start.oy - DY[sh] * 1.4], [L.dest.ox + DX[dh], L.dest.oy + DY[dh]]]) {
        const p = this.cellPos(cx, cy, new THREE.Vector3());
        corners.push(p.clone().setY(0), p.clone().setY(1.2));
      }
    }
    const el = THREE.MathUtils.degToRad(elevation), az = THREE.MathUtils.degToRad(azimuth);
    const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
    const freeY = Math.max(0.2, 1 - (top + bottom) / height);
    const freeX = Math.max(0.2, 1 - (left + right) / width);
    const target = new THREE.Vector3(0, 0, 0);
    const bounds = (d) => {
      cam.position.copy(target).addScaledVector(dir, d);
      cam.lookAt(target);
      cam.updateMatrixWorld();
      let minY = 9, maxY = -9, minX = 9, maxX = -9;
      for (const c of corners) {
        tmpV.copy(c).project(cam);
        minY = Math.min(minY, tmpV.y); maxY = Math.max(maxY, tmpV.y);
        minX = Math.min(minX, tmpV.x); maxX = Math.max(maxX, tmpV.x);
      }
      return { minY, maxY, minX, maxX };
    };
    let lo = 5, hi = 250;
    for (let i = 0; i < 30; i++) {
      const d = (lo + hi) / 2;
      const b = bounds(d);
      if (b.maxX - b.minX < 2 * freeX * 0.95 && b.maxY - b.minY < 2 * freeY * 0.95) hi = d; else lo = d;
    }
    hi /= zoom;
    const b = bounds(hi);
    // lens-shift so the board sits in the middle of the free area
    const midY = 1 - ((top + (height - top - bottom) / 2) / height) * 2;
    const midX = ((left + (width - left - right) / 2) / width) * 2 - 1;
    // valign bottom: the board sits just above the bottom margin (the control panel), sky above it
    const botY = 1 - ((height - bottom - 6) / height) * 2;
    const oy = valign === 'bottom' ? ((botY - b.minY) * height) / 2 : ((midY - (b.minY + b.maxY) / 2) * height) / 2;
    const ox = (((b.minX + b.maxX) / 2 - midX) * width) / 2;
    if (Math.abs(oy) > 0.5 || Math.abs(ox) > 0.5) cam.setViewOffset(width, height, ox, oy, width, height);
    // for the ride-along camera: this lens shift, the one that puts a point in the middle of the free area, and that area's size
    this.lens = { width, height, ox, oy, cx: (-midX * width) / 2, cy: (midY * height) / 2, freeX, freeY };
    if (this.ride) this.ride.base = null; // the framing itself changed (a turned phone): not the player's hand
    this.hideBlockedIslands({ top, bottom, left, right }, height, b, oy, ox, width);
    if (this.critters?.volcano) {
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld();
      const g = this.critters.volcano.grp;
      g.updateMatrixWorld(true);
      const crater = g.localToWorld(tmpV.set(0, 3.3, 0)).project(cam);
      this.critters.volcano.show(top <= 0 || (1 - crater.y) / 2 * height > top + 24);
    }
    if (this.sky2) this.placeMoon({ top, bottom, left, right }, width, height, hi);
    this.camTarget = target;
    this.camDist = hi;
    this.camDir = dir;
    return { target, distance: hi };
  }

  // ---------- ride-along camera ----------
  /**
   * chase(true) right after run(): the camera glides down behind the player's train, follows it, and glides
   * back when it stops (or when the player turns the board by hand). chase(false) sends it back early.
   * Does nothing for people who asked for less motion (their device's setting, or quality.calm from Settings). The frame loop draws with viewCamera(dt).
   */
  chase(on = true) {
    if (!on) { if (this.ride) this.ride.on = false; return; }
    if (!this.camTarget || quality.calm || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
    if (this.ride) Object.assign(this.ride, { on: true, hold: 0 });
    else this.ride = { on: true, hold: 0, k: 0, off: 0, el: null, at: null, base: null };
    if (!this.rideCam) this.rideCam = new THREE.PerspectiveCamera(this.camera.fov, 1, this.camera.near, this.camera.far);
  }

  /** The camera to draw this frame with: this.camera, or the ride-along camera while it is out. */
  viewCamera(dt) {
    const R = this.ride, base = this.camera, lens = this.lens;
    if (!R || !lens) return base;
    const run = this.runs.find((r) => !r.ghost);
    // stay with the train for a moment after it stops (the bump, the first confetti), then go home
    if (!run || (run.state !== 'moving' && (R.hold += dt) > 0.45)) R.on = false;
    // turning or zooming the board by hand takes over from the ride
    const dist0 = tmpV.copy(base.position).sub(this.camTarget).length();
    if (R.base && R.base.distanceTo(base.position) > dist0 * 0.012) R.on = false;
    R.base = (R.base || new THREE.Vector3()).copy(base.position);
    R.k = THREE.MathUtils.clamp(R.k + (R.on ? dt / 1.3 : -dt / 0.95), 0, 1);
    for (const g of this.signs || []) { const z = 1 - 0.45 * ease(R.k); g.o.scale.set(g.w * z, g.h * z, 1); } // the station signs would fill a close view
    if (R.k <= 0 && !R.on) { this.ride = null; return base; }

    // where the player's own camera is, seen from the middle of the board
    const el0 = Math.asin(THREE.MathUtils.clamp(tmpV.y / dist0, -1, 1)), az0 = Math.atan2(tmpV.x, tmpV.z);
    if (run) {
      const s = run.route.startS + run.d, now = this.routePos(run.route, s), end = run.route.endS;
      const back = this.routePos(run.route, s - 2.6), ahead = this.routePos(run.route, Math.min(end, s + 3.4)), look = this.routePos(run.route, Math.min(end, s + 1.3));
      // behind the train, going by its general direction (not every wiggle), and never swinging all the way
      // round: a train that comes towards the player is watched from the front
      const swing = wrapAngle(Math.atan2(back.x - ahead.x, back.z - ahead.z) - az0);
      R.off += (Math.sin(swing) * 1.1 - R.off) * (1 - Math.exp(-dt * 1.7));
      if (!R.at) R.at = new THREE.Vector3(look.x, 0.5, look.z);
      R.at.lerp(tmpV2.set((now.x + look.x) / 2, 0.5, (now.z + look.z) / 2), 1 - Math.exp(-dt * 6));
      // higher up near a hill, so it is never between the camera and the train
      let near = 9;
      for (const h of this.hills.values()) near = Math.min(near, Math.hypot(h.position.x - now.x, h.position.z - now.z));
      const el = THREE.MathUtils.degToRad(near < 4 ? 60 : 42);
      R.el = R.el === null ? el : R.el + (el - R.el) * (1 - Math.exp(-dt * 2));
    }
    if (!R.at) { this.ride = null; return base; }
    // near enough to see five or six tiles, but at least 10 away: above every roof, tower and hill
    const tan = Math.tan(THREE.MathUtils.degToRad(base.fov / 2));
    const near = Math.max(11 / (2 * tan * base.aspect * lens.freeX), 8.5 / (2 * tan * lens.freeY), 10), dist1 = Math.min(near, dist0 * 0.85);
    const e = ease(R.k), az = az0 + R.off * e, el = el0 + (Math.min(R.el, 1.2) - el0) * e, d = dist0 * (dist1 / dist0) ** e;
    const cam = this.rideCam, tgt = tmpV2.copy(this.camTarget).lerp(R.at, e);
    cam.position.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(d).add(tgt);
    cam.lookAt(tgt);
    cam.aspect = base.aspect;
    cam.setViewOffset(lens.width, lens.height, lens.ox + (lens.cx - lens.ox) * e, lens.oy + (lens.cy - lens.oy) * e, lens.width, lens.height);
    cam.updateMatrixWorld();
    return cam;
  }

  /**
   * Distant islands are pretty in open sky, but on a phone some land behind the top bar (cut off)
   * or a control panel (a blurred smudge), or right next to the board. Hide those for this framing.
   */
  hideBlockedIslands({ top, bottom, left, right }, height, b, oy, ox, width) {
    if (!this.islands?.length) return;
    if (top <= 0) { for (const isl of this.islands) isl.visible = true; return; } // menu background: free sky
    const cam = this.camera;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    // board rectangle in NDC after the lens shift, with some breathing room
    const sy = (oy * 2) / height, sx = (ox * 2) / width;
    const bx0 = b.minX - sx - 0.12, bx1 = b.maxX - sx + 0.12, by0 = b.minY + sy - 0.12, by1 = b.maxY + sy + 0.12;
    const barY = 1 - ((top + 12) / height) * 2;
    for (const isl of this.islands) {
      let lo = 9, hi = -9, l = 9, r = -9;
      for (const dy of [-7, 2.5]) for (const dx of [-4.5, 4.5]) {
        tmpV.set(isl.position.x + dx * isl.scale.x, isl.position.y + dy * isl.scale.y, isl.position.z).project(cam);
        lo = Math.min(lo, tmpV.y); hi = Math.max(hi, tmpV.y); l = Math.min(l, tmpV.x); r = Math.max(r, tmpV.x);
      }
      // behind the top bar or a control panel: a blurred dark smudge, not an island
      const underBar = hi > barY || lo < -1 + (bottom / height) * 2 || r > 1 - (right / width) * 2 || l < -1 + (left / width) * 2;
      const byBoard = r > bx0 && l < bx1 && hi > by0 && lo < by1;
      isl.visible = !(underBar || byBoard);
    }
  }

  /**
   * The night moon goes in open sky: clear of the board (its outline on screen), the top bar and the
   * control panel, as near the top as it can, on its side. If there is no room (a short landscape
   * phone, a split screen) it is hidden.
   */
  placeMoon({ top, bottom, left, right }, width, height, dist) {
    // the turning menu backdrop (no margins) is reframed every frame and covered by the menu cards:
    // no moon there, and no search for a spot every frame
    if (top <= 0 && bottom <= 0 && left <= 0 && right <= 0) { this.sky2.place(null, null, 0); this.moonSpot = null; return; }
    const cam = this.camera;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    // the board's outline in screen pixels: a convex hull of its corners, ground and treetops
    const ex = this.trackExtent.x + 0.4, ez = this.trackExtent.z + 0.4, pts = [];
    for (const x of [-ex, ex]) for (const z of [-ez, ez]) for (const y of [0, 1.2]) {
      tmpV.set(x, y, z).project(cam);
      pts.push([(tmpV.x + 1) / 2 * width, (1 - tmpV.y) / 2 * height]);
    }
    pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower = [], upper = [];
    for (const p of pts) { while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), p) <= 0) lower.pop(); lower.push(p); }
    for (const p of pts.slice().reverse()) { while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), p) <= 0) upper.pop(); upper.push(p); }
    const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
    const clear = (cx, cy, r) => {
      let pos = 0, neg = 0;
      for (let i = 0; i < hull.length; i++) {
        const a = hull[i], b = hull[(i + 1) % hull.length];
        const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
        if (dx * (cy - a[1]) - dy * (cx - a[0]) < 0) neg++; else pos++; // which side of the edge
        const k = Math.max(0, Math.min(1, ((cx - a[0]) * dx + (cy - a[1]) * dy) / (len * len)));
        if (Math.hypot(a[0] + dx * k - cx, a[1] + dy * k - cy) < r) return false;
      }
      return pos && neg; // inside the hull = on the same side of every edge
    };
    const prefX = this.sky2.side > 0 ? width - right - (width - left - right) * 0.28 : left + (width - left - right) * 0.28;
    let best = null, D = 0;
    // a big moon if there is room, else a smaller one tucked into a corner of the sky
    for (const d of [Math.max(54, Math.min(120, Math.min(width, height) * 0.19)), 42]) {
      const r = d / 2 + (d > 42 ? 10 : 4);
      const x0 = left + r, x1 = width - right - r, y0 = top + 4 + r, y1 = height - bottom - r;
      let bestScore = -Infinity;
      for (let cy = y0; cy <= y1; cy += 6) for (let cx = x0; cx <= x1; cx += 6) {
        if (!clear(cx, cy, r)) continue;
        const score = -Math.abs(cx - prefX) * 0.4 - (cy - y0);
        if (score > bestScore) { bestScore = score; best = { x: cx, y: cy }; D = d; }
      }
      if (best) break;
    }
    this.sky2.place(cam, best && { x: (best.x / width) * 2 - 1, y: 1 - (best.y / height) * 2, d: (D / height) * 2 }, Math.min(400, dist * 1.6));
    this.moonSpot = best && { x: best.x, y: best.y, d: D };
  }

  /** While a finger is on gap gi: arrows on the three tiles the track can go to. gi < 0 hides them. */
  dragHint(gi) {
    if (!this.dragArrows) {
      this.dragArrows = [0, 1, 2].map(() => {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(CELL * 0.6, CELL * 0.6), new THREE.MeshBasicMaterial({ map: arrowTexture(), transparent: true, depthWrite: false, color: '#ffffff', opacity: 0.85 }));
        m.rotation.x = -Math.PI / 2;
        m.renderOrder = 4;
        this.root.add(m);
        return m;
      });
    }
    const g = gi >= 0 ? this.level.gaps[gi] : null;
    this.dragArrows.forEach((m, k) => {
      m.visible = !!g;
      if (!g) return;
      const d = turn(g.heading, ['L', 'S', 'R'][k]);
      const p = this.cellPos(g.x, g.y, tmpV);
      m.position.set(p.x + DX[d] * CELL * 0.62, 0.06, p.z + DY[d] * CELL * 0.62);
      m.rotation.z = -d * Math.PI / 2;
      m.userData.base = m.position.clone();
      m.userData.d = d;
    });
  }

  /** Grid position (fractional: cell centres are whole numbers) under a normalised device coordinate. */
  pickPoint(ndcX, ndcY) {
    const ray = this._ray || (this._ray = new THREE.Raycaster());
    ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.cam);
    const hit = new THREE.Vector3();
    if (!ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit)) return null;
    return { x: hit.x / CELL + (this.level.w - 1) / 2, y: hit.z / CELL + (this.level.h - 1) / 2 };
  }

  /** Grid cell under a normalised device coordinate, or null. */
  pick(ndcX, ndcY) {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.cam);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hit = new THREE.Vector3();
    if (!ray.ray.intersectPlane(plane, hit)) return null;
    const x = Math.round(hit.x / CELL + (this.level.w - 1) / 2);
    const y = Math.round(hit.z / CELL + (this.level.h - 1) / 2);
    return { x, y };
  }

  dispose() {
    for (const r of this.runs) this.cancelRun(r);
    this.runs = [];
    this.animators.length = 0;
    // everything this board put on the graphics card: geometries, instance buffers, materials, textures of
    // its own and (the big one) the shadow map of its sun. Cached things every board shares stay.
    disposeTree(this.scene, { last: true });
  }
}

/**
 * A level for a bare Board: terrain, sky, critters and scenery of a world, no stations, gaps or train.
 * tiles: optional [h][w] of level.js tiles ({type:'track',a,b} / 'cross' / 'buffer' / 'rock') drawn as fixed track.
 * keepClear: cells ({x, y}, may lie outside the grid) that get no scenery. inside: scenery density in the grid.
 */
export function bareLevel({ w, h, theme = 'meadow', tod = 'day', seed = 1, tiles = null, keepClear = [], inside = 0, outside = 0.5 }) {
  const grid = tiles || Array.from({ length: h }, () => Array(w).fill(null));
  return {
    bare: true, name: '', params: { tod }, seed, w, h, theme, tiles: grid, path: [], gapCount: 0, gaps: [], solution: [], start: null, dest: null, keepClear,
    scenery: scatterScenery({ rng: mulberry(seed * 13 + 1), w, h, theme, tiles: grid, reserved: new Set(keepClear.map((c) => c.x + ',' + c.y)), inside, outside }),
  };
}

const halfCache = new Map();
function halfTrack(a) {
  if (halfCache.has(a)) return halfCache.get(a);
  // trackGeoms(a, opp(a), t) sweeps from side min(a, opp(a)); rotate a full-cell sweep instead.
  const base = trackGeoms(0, 2, 0.55); // from north side towards south, 55% of the cell
  const rot = -a * Math.PI / 2;
  const res = {
    ballast: base.ballast.clone().rotateY(rot),
    sleepers: base.sleepers.clone().rotateY(rot),
    rails: base.rails.clone().rotateY(rot),
  };
  halfCache.set(a, res);
  return res;
}

function mulberry(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Toy Town toys you can tap (their model is a wrapper with one inner part, see scenery2.js `bigger`)
const SLEEPERS = new Set(['dino', 'goat']); // at night they lie asleep instead of walking about
const NIGHT_CRITTERS = new Set(['volcano', 'truck', 'jackBox', 'xylophone', 'ufo', 'skyLanterns', 'harbour', 'spooky', 'fairground']); // toys don't sleep, nor do flying saucers
const GLOWS = { house: 2.3, tower: 2.6, lamp: 3, lantern: 2.8, igloo: 2, pavilion: 2.6, rocket: 1.8, crystal: 1.6, bigWheel: 5.5, carousel: 5, popcorn: 1.7 }; // reach of the light round things that shine at night
const POKEABLE = new Set(['teddy', 'spinTop', 'balloon', 'toyBlocks']);

/**
 * Draw calls are what slow phones down: merge the meshes of scenery that never moves into one
 * mesh per material (or, with parent = the object itself, the parts of something that moves as one). The originals stay in place but on a layer no camera renders, so any
 * non-mesh children (sprites) keep working. Textured, transparent and shader materials are kept.
 */
function mergeStill(objects, parent, skip = null) {
  if (!objects.length) return;
  const skipped = (o) => { for (let q = o; q; q = q.parent) if (q === skip) return true; return false; };
  parent.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(parent.matrixWorld).invert();
  const local = new THREE.Matrix4();
  const groups = new Map();
  for (const obj of objects) {
    obj.traverse((o) => {
      const m = o.material;
      if (!o.isMesh || o.isInstancedMesh || !o.visible || Array.isArray(m) || m.map || m.transparent || m.isShaderMaterial || (m.vertexColors && !m.userData.still)) return; // (the Funfair's scenery is painted)
      if ((skip && skipped(o)) || o.userData.painted || !o.layers.isEnabled(0)) return;
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && !(k === 'color' && m.vertexColors)) g.deleteAttribute(k);
      if (!g.attributes.normal) g.computeVertexNormals();
      g.applyMatrix4(local.multiplyMatrices(inv, o.matrixWorld));
      const key = m.uuid + (o.castShadow ? 'c' : '') + (o.receiveShadow ? 'r' : '');
      if (!groups.has(key)) groups.set(key, { m, cast: o.castShadow, receive: o.receiveShadow, list: [] });
      groups.get(key).list.push(g);
      o.layers.set(HIDDEN_LAYER);
    });
  }
  for (const { m, cast, receive, list } of groups.values()) {
    const merged = new THREE.Mesh(mergeGeometries(list), m);
    merged.castShadow = cast;
    merged.receiveShadow = receive;
    if (m.side === THREE.BackSide) merged.userData.isOutline = true;
    parent.add(merged);
    for (const g of list) g.dispose();
  }
}
