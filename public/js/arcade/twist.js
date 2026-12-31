// Track Twist: turn the tiles until the line joins START to GOAL, then watch the train drive it.
// The rules, the puzzles and the points are in twist-core.js; this file is the board, the feel and the flow.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Board, bareLevel } from '../world.js';
import { CELL, M, mat, tileSampler, trackGeoms } from '../models.js';
import { mergeParts } from '../fx.js';
import { horn } from '../audio.js';
import { DX, DY, opp } from '../level.js';
import { ROUTE_START, ROUTE_STOP_PAST, TRAVEL_STEP, TRAIN_VMAX, stepTrain } from '../travel.js';
import { t, addStrings } from '../i18n.js';
import zh from '../i18n/zh-twist.js';
import {
  STAGES, stageSpec, stageCount, stageSeed, dailySeed, makePuzzle, rotatePuzzle, canTurn, trace, newPlay, turnTile, undoTurn, useHint,
  tapsFor3, tapsFor2, stagePoints, stageStars, runStars, HINT_COST,
} from './twist-core.js';

addStrings(zh);
const HOW = [
  'Tap a tile to turn it. Join the track from START to GOAL!',
  'The line lights up as it grows. When it reaches the GOAL, the train sets off by itself.',
  'Catch every ⭐ on the way and use few taps to win ★★★.',
  'Stuck? 💡 turns one tile the right way. No rush: you cannot lose!',
];
export const how = [...HOW]; // put into the player's language by create(), before the host shows it
export const voice = false;
export const padB = true; // B takes a turn back; the stick moves the cursor down

const QUARTER = Math.PI / 2;
const LINE = '#ffb300'; // the lit line between the rails
const PLATE = { plain: ['#fffaf0', '#f3e8d6'], lit: ['#ffe27a', '#ffd95c'], lock: '#a9b9d2', lockLit: '#ffcf5c' };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const wide = () => window.innerWidth > window.innerHeight;
const tilt = () => (wide() ? 58 : 70); // a tall phone is short of width: look down more, so the rows get taller

// ---------------------------------------------------------------- shapes (made once, shared by every board)
const shapes = {};
const shape = (name, make) => (shapes[name] ||= make());
/** One plain geometry with a colour per part: [geometry, colour] pairs merged, so a whole track piece is one mesh. */
function painted(parts) {
  const col = new THREE.Color();
  return mergeGeometries(parts.map(([geo, color, topOnly]) => {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    const n = g.attributes.position.count, arr = new Float32Array(n * 3);
    col.set(color);
    for (let i = 0; i < n; i++) {
      const k = topOnly && g.attributes.normal.getY(i) < 0.6 ? 0.66 : 1; // a plate's sides are darker: every tile reads as its own block
      arr[i * 3] = col.r * k; arr[i * 3 + 1] = col.g * k; arr[i * 3 + 2] = col.b * k;
    }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return g;
  }));
}
const trackShape = (a, b) => { const g = trackGeoms(a, b); return [[g.ballast, '#a89a8d'], [g.sleepers, '#7a5232'], [g.rails, '#dfe6ee']]; };
/** A flat ribbon along the middle of a tile, between the rails. */
function ribbonShape(a, b, from = 0, to = 1, width = 0.34) {
  const at = tileSampler(a, b).at, n = (a + 2) % 4 === b ? 1 : 12, pos = [], idx = [];
  for (let i = 0; i <= n; i++) {
    const k = from + ((to - from) * i) / n, p = at(k), q0 = at(Math.max(0, k - 0.01)), q1 = at(Math.min(1, k + 0.01));
    const l = Math.hypot(q1.x - q0.x, q1.z - q0.z), nx = -(q1.z - q0.z) / l, nz = (q1.x - q0.x) / l;
    pos.push(p.x + nx * width / 2, 0, p.z + nz * width / 2, p.x - nx * width / 2, 0, p.z - nz * width / 2);
    if (i < n) { const k0 = i * 2; idx.push(k0, k0 + 1, k0 + 2, k0 + 1, k0 + 3, k0 + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}
const SHAPES = {
  plate: () => painted([[new RoundedBoxGeometry(CELL * 0.95, 0.2, CELL * 0.95, 2, 0.08), '#ffffff', true]]),
  S: () => painted(trackShape(0, 2)),
  C: () => painted(trackShape(0, 1)),
  X: () => painted([...trackShape(0, 2), ...trackShape(1, 3)]),
  glowS: () => ribbonShape(0, 2),
  glowC: () => ribbonShape(0, 1),
  bolts: () => mergeGeometries([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => new THREE.CylinderGeometry(0.12, 0.14, 0.12, 6).translate(x * CELL * 0.385, 0.04, z * CELL * 0.385))),
  // a gold star on a slightly bigger dark one: the rim keeps it readable over the lit yellow tiles
  star: () => {
    const star = (r1, r2, depth, z) => {
      const s = new THREE.Shape();
      for (let i = 0; i < 10; i++) { const r = i % 2 ? r2 : r1, a = (i / 10) * Math.PI * 2 + Math.PI / 2; s[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); }
      return new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 1 }).translate(0, 0, z);
    };
    return painted([[star(0.42, 0.2, 0.12, -0.06), '#ffffff'], [star(0.55, 0.28, 0.02, -0.01), '#7a3a00']]);
  },
  cursor: () => mergeGeometries([[0, -1], [0, 1], [-1, 0], [1, 0]].map(([x, z]) => new THREE.BoxGeometry(x ? 0.13 : CELL * 1.0, 0.1, z ? 0.13 : CELL * 1.0).translate(x * CELL * 0.47, 0, z * CELL * 0.47))),
};
const get = (name) => shape(name, SHAPES[name]);
const MATS = {
  tile: () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 }),
  glow: () => new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide, toneMapped: false }),
  star: () => new THREE.MeshStandardMaterial({ vertexColors: true, emissive: '#ff9d00', emissiveIntensity: 0.12, roughness: 0.4, flatShading: true }),
  cursor: () => new THREE.MeshBasicMaterial({ color: '#7a3cff', toneMapped: false }),
};
const material = (name) => shape('m-' + name, MATS[name]);

/** A tunnel mouth on side 0 (north) of its tile: a short loaf of a hill with a bright arch, so both ends read as a pair. */
const MOUTH = 0.3; // the arch stands this far from the middle of the tile, towards its open side
function tunnelMouth(theme) {
  const g = new THREE.Group(), [side, top] = theme.hill || [theme.rock, theme.ground[0]];
  const add = (geo, m, shadow = true) => { const o = new THREE.Mesh(geo, m); o.castShadow = o.receiveShadow = shadow; g.add(o); return o; };
  const half = trackGeoms(0, 2, 0.5);
  add(half.ballast.clone(), mat('#a89a8d')); add(half.sleepers.clone(), M.sleeper()); add(half.rails.clone(), mat('#dfe6ee'));
  add(new THREE.CylinderGeometry(0.86, 0.94, 0.85, 14, 1, false, -QUARTER, Math.PI).rotateX(-QUARTER).scale(1, 1.42, 1).translate(0, 0.02, -MOUTH + 0.43), mat(side));
  add(new THREE.SphereGeometry(0.86, 14, 8, 0, Math.PI * 2, 0, QUARTER).scale(1, 1.42, 0.5).translate(0, 0.02, 0.5), mat(top));
  add(new THREE.CircleGeometry(0.62, 18, 0, Math.PI).scale(1, 1.6, 1).rotateY(Math.PI).translate(0, 0.02, -MOUTH - 0.02), mat('#16141c', { roughness: 1 }), false);
  add(new THREE.TorusGeometry(0.68, 0.13, 6, 18, Math.PI).scale(1, 1.55, 1).translate(0, 0.02, -MOUTH - 0.02), mat('#9b5cff', { roughness: 0.5 }));
  mergeParts(g);
  return g;
}

// ---------------------------------------------------------------- the tiles of one board
const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpP = new THREE.Vector3(), tmpS = new THREE.Vector3(), tmpC = new THREE.Color(), tmpE = new THREE.Euler();
const UP = new THREE.Vector3(0, 1, 0), LINE_C = new THREE.Color(LINE), WHITE = new THREE.Color('#ffffff');
const TOP = 0.12; // top of a plate (it is 0.2 thick, sunk into the ground a little): the rails lie on it

/**
 * All tiles as a handful of instanced meshes (one per kind of piece, however big the board).
 * Every tile has a turning spring and a hop spring; only tiles that move are written again.
 */
class Tiles {
  constructor(board, p, rot) {
    this.board = board; this.p = p;
    const N = p.cells.length, root = this.root = new THREE.Group();
    board.root.add(root);
    this.pos = p.cells.map((c, i) => board.cellPos(i % p.w, Math.floor(i / p.w)));
    this.target = Float32Array.from(rot, (r) => -r * QUARTER); // clockwise from above
    this.ang = this.target.slice(); this.spin = new Float32Array(N);
    this.y = new Float32Array(N); this.vy = new Float32Array(N);
    this.wob = new Float32Array(N); // a bolted tile shakes its head
    this.awake = new Uint8Array(N).fill(1);
    this.born = 0; // seconds since the board came up: the tiles drop in one after another
    this.litK = new Int16Array(N).fill(-1);
    this.meshes = [];
    const inst = (geo, m, cells, { cast = true, colors = false } = {}) => {
      if (!cells.length) return null;
      const im = new THREE.InstancedMesh(geo, m, cells.length);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.castShadow = cast; im.receiveShadow = true; im.frustumCulled = false;
      if (colors) im.setColorAt(0, WHITE);
      im.userData.cells = cells;
      root.add(im); this.meshes.push(im);
      return im;
    };
    const all = p.cells.map((c, i) => i).filter((i) => p.cells[i].k !== 'R'), of = (k) => all.filter((i) => p.cells[i].k === k);
    this.plates = inst(get('plate'), material('tile'), all, { colors: true });
    this.tracks = ['S', 'C', 'X'].map((k) => inst(get(k), material('tile'), of(k))).filter(Boolean);
    this.bolts = inst(get('bolts'), M.gold(), all.filter((i) => p.cells[i].lock && p.cells[i].k !== 'T'));
    this.starCells = all.filter((i) => p.cells[i].star);
    this.stars = inst(get('star'), material('star'), this.starCells, { colors: true });
    this.starGone = new Set();
    this.hills = of('T').map((i) => {
      const g = tunnelMouth(board.theme);
      g.position.copy(this.pos[i]).setY(TOP);
      g.rotation.y = -p.cells[i].r * QUARTER;
      root.add(g);
      return { g, i };
    });
    // the lit line: straight and curved ribbons (a tunnel mouth uses a straight one, its far half is inside the hill)
    this.glow = ['glowS', 'glowC'].map((k) => { const im = inst(get(k), material('glow'), all.concat(all), { cast: false, colors: true }); im.count = 0; im.receiveShadow = false; return im; });
    this.meshes = this.meshes.filter((m) => !this.glow.includes(m) && m !== this.stars);
    this.cursor = new THREE.Mesh(get('cursor'), material('cursor'));
    this.cursor.visible = false;
    root.add(this.cursor);
    this.line = []; this.shown = 0;
    this.paint();
    this.write(true);
  }

  turn(i, quarters = 1) { this.target[i] -= quarters * QUARTER; this.awake[i] = 1; }
  hop(i, v = 3) { this.vy[i] = v; this.awake[i] = 1; }
  shakeHead(i) { this.wob[i] = 1; this.awake[i] = 1; }

  /** A new line: the part that stayed keeps its light, new tiles light up one after another (see update). */
  setLine(line) {
    let same = 0;
    while (same < this.shown && same < line.length && line[same].i === this.line[same].i && line[same].a === this.line[same].a && line[same].b === this.line[same].b) same++;
    this.line = line;
    this.shown = same;
    this.wait = 0.09; // the turned tile gets a moment to swing round first
    this.paint();
  }

  paint() {
    this.litK.fill(-1);
    for (let k = 0; k < this.shown; k++) this.litK[this.line[k].i] = k;
    const { cells, w } = this.p;
    this.plates.userData.cells.forEach((i, n) => {
      const lit = this.litK[i] >= 0, c = cells[i], odd = ((i % w) + Math.floor(i / w)) % 2;
      this.plates.setColorAt(n, tmpC.set(c.lock ? (lit ? PLATE.lockLit : PLATE.lock) : (lit ? PLATE.lit : PLATE.plain)[odd]));
    });
    this.plates.instanceColor.needsUpdate = true;
  }

  /** The place of tile i now, into tmpM: turned, hopping, or still dropping in. */
  matrix(i, lift = 0, own = null) {
    const p = this.pos[i], { w } = this.p;
    const k = Math.min(1, Math.max(0, (this.born - 0.05 - ((i % w) + Math.floor(i / w)) * 0.035) / 0.4));
    const drop = k < 1 ? 1 + 2.7 * (k - 1) ** 3 + 1.7 * (k - 1) ** 2 : 1; // ease out with a little overshoot
    const wob = this.wob[i] > 0 ? Math.sin(this.wob[i] * 22) * 0.12 * this.wob[i] : 0;
    tmpQ.setFromAxisAngle(UP, (own === null ? this.ang[i] : own) + wob);
    tmpP.set(p.x, lift + this.y[i] + (1 - k) * 3, p.z);
    const s = Math.max(0.001, drop);
    return tmpM.compose(tmpP, tmpQ, tmpS.set(s, s, s));
  }

  write(force = false) {
    for (const im of this.meshes) {
      const cells = im.userData.cells, flat = im === this.plates, lift = flat ? TOP - 0.1 : TOP;
      let any = false;
      for (let n = 0; n < cells.length; n++) {
        const i = cells[n];
        if (!force && !this.awake[i]) continue;
        im.setMatrixAt(n, this.matrix(i, lift, this.p.cells[i].k === 'T' ? 0 : null));
        any = true;
      }
      if (any) im.instanceMatrix.needsUpdate = true;
    }
    for (const { g, i } of this.hills) if (force || this.awake[i]) { this.matrix(i, TOP, 0).decompose(g.position, tmpQ, g.scale); }
  }

  /** onLight(k): the k-th tile of the line has just lit up. */
  update(dt, time, onLight) {
    const dropping = this.born < 1.6;
    this.born += dt;
    for (let i = 0; i < this.awake.length; i++) {
      if (!this.awake[i] && !dropping) continue;
      // two small steps: the spring stays calm at 20 frames a second
      const h = dt / 2;
      for (let s = 0; s < 2; s++) {
        this.spin[i] += ((this.target[i] - this.ang[i]) * 420 - this.spin[i] * 24) * h;
        this.ang[i] += this.spin[i] * h;
        this.vy[i] += (-this.y[i] * 260 - this.vy[i] * 15) * h;
        this.y[i] = Math.max(-0.05, this.y[i] + this.vy[i] * h);
      }
      this.wob[i] = Math.max(0, this.wob[i] - dt * 2.4);
      const still = Math.abs(this.target[i] - this.ang[i]) < 0.002 && Math.abs(this.spin[i]) < 0.02 && Math.abs(this.y[i]) < 0.002 && Math.abs(this.vy[i]) < 0.02 && !this.wob[i];
      if (still) { this.ang[i] = this.target[i]; this.spin[i] = this.y[i] = this.vy[i] = 0; }
      this.awake[i] = still && !dropping ? 2 : 1; // 2: written once more, then it sleeps
    }
    this.write(dropping);
    for (let i = 0; i < this.awake.length; i++) if (this.awake[i] === 2) this.awake[i] = 0;
    if (this.shown < this.line.length && !dropping) {
      this.wait -= dt;
      while (this.wait <= 0 && this.shown < this.line.length) {
        this.wait += 0.065;
        const { i } = this.line[this.shown++];
        this.hop(i, 1.6);
        this.paint();
        onLight(this.shown - 1);
      }
    }
    this.writeGlow(time);
    this.writeStars(time);
    if (this.cursor.visible) {
      const s = 1 + Math.sin(time * 6) * 0.025;
      this.cursor.scale.set(s, 1, s);
      this.cursor.position.lerp(tmpP.copy(this.pos[this.cursorAt]).setY(TOP + 0.12), Math.min(1, dt * 18));
    }
  }

  writeGlow(time) {
    let nS = 0, nC = 0;
    const [gS, gC] = this.glow;
    for (let k = 0; k < this.shown; k++) {
      const { i, a, b } = this.line[k], c = this.p.cells[i];
      const curve = c.k === 'C', im = curve ? gC : gS, n = curve ? nC++ : nS++;
      const own = c.k === 'X' ? (a % 2 ? QUARTER : 0) : c.k === 'T' ? -c.r * QUARTER : null;
      this.matrix(i, TOP + 0.185 + (c.k === 'X' && a % 2 ? 0.006 : 0), own); // (a crossing holds two ribbons: one lies on top)
      if (c.k === 'T') tmpM.multiply(HALF_IN); // only the piece in front of the arch
      im.setMatrixAt(n, tmpM);
      // light runs along the line towards its end
      const wave = Math.max(0, Math.sin(time * 7 - k * 0.75)) ** 3;
      im.setColorAt(n, tmpC.copy(LINE_C).lerp(WHITE, wave * 0.75));
    }
    gS.count = nS; gC.count = nC;
    if (nS) gS.instanceMatrix.needsUpdate = gS.instanceColor.needsUpdate = true;
    if (nC) gC.instanceMatrix.needsUpdate = gC.instanceColor.needsUpdate = true;
  }

  writeStars(time) {
    if (!this.stars) return;
    this.starCells.forEach((i, n) => {
      const lit = this.litK[i] >= 0, gone = this.starGone.has(i);
      this.matrix(i, 0, 0);
      const s = gone ? 0.001 : (lit ? 1.25 + Math.sin(time * 8 + n) * 0.08 : 0.95) * tmpM.elements[5];
      tmpP.set(this.pos[i].x, this.y[i] + (lit ? 1.35 : 1.0) + Math.sin(time * 2.6 + n) * 0.07 + tmpM.elements[13], this.pos[i].z);
      tmpQ.setFromEuler(tmpE.set(-0.55, Math.sin(time * (lit ? 5 : 1.6) + n) * 0.55, 0));
      this.stars.setMatrixAt(n, tmpM.compose(tmpP, tmpQ, tmpS.set(s, s, s)));
      this.stars.setColorAt(n, tmpC.set(lit ? '#ffd83a' : '#ffc21a'));
    });
    this.stars.instanceMatrix.needsUpdate = this.stars.instanceColor.needsUpdate = true;
  }

  get settled() { return this.shown >= this.line.length && !this.awake.some((v) => v); }

  dispose() { for (const o of this.root.children) if (o.isInstancedMesh) o.dispose(); }
}
// a straight ribbon squeezed into the open end of a tunnel tile (from the edge to the arch, on the north side)
const HALF_IN = new THREE.Matrix4().makeTranslation(0, 0, -(1 + MOUTH) / 2).multiply(new THREE.Matrix4().makeScale(1, 1, (1 - MOUTH) / CELL));

// ---------------------------------------------------------------- board and camera
/** The world round a puzzle: stations outside START and GOAL, rocks on the rock cells, the player's train waiting. */
function puzzleBoard(p, ctx) {
  const xy = (i) => [i % p.w, Math.floor(i / p.w)];
  const [sx, sy] = xy(p.start.i), [gx, gy] = xy(p.goal.i), sh = opp(p.start.a), gh = p.goal.b;
  const start = { x: sx, y: sy, heading: sh, side: p.start.a, ox: sx - DX[sh], oy: sy - DY[sh] };
  const dest = { x: gx, y: gy, heading: gh, side: gh, ox: gx + DX[gh], oy: gy + DY[gh] };
  const keepClear = p.cells.map((c, i) => ({ x: i % p.w, y: Math.floor(i / p.w) }));
  for (const s of [start, dest]) for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) keepClear.push({ x: s.ox + dx, y: s.oy + dy });
  const L = { ...bareLevel({ w: p.w, h: p.h, theme: p.theme, seed: p.seed % 100000, keepClear, outside: 0.42 }), bare: false, start, dest };
  p.cells.forEach((c, i) => {
    if (c.k === 'R') L.scenery.push({ x: i % p.w, y: Math.floor(i / p.w), kind: 'rock', rot: i * 1.7, scale: 1.75, ox: 0, oz: 0, r: ((i * 37) % 100) / 100 });
  });
  const board = new Board(L, { color: ctx.color, skin: ctx.skin });
  // Frame the tiles and the two stations, not the scenery round them: bigger tiles are easier to tap.
  const pts = [];
  const pt = (x, y, h) => { const q = board.cellPos(x, y); pts.push(q.clone().setY(h)); };
  for (const x of [-0.6, p.w - 0.4]) for (const y of [-0.6, p.h - 0.4]) pt(x, y, 0);
  pt(start.ox - DX[sh] * 0.9, start.oy - DY[sh] * 0.9, 0); pt(start.ox - DX[sh] * 0.6, start.oy - DY[sh] * 0.6, 1.1);
  pt(dest.ox + DX[gh] * 0.7, dest.oy + DY[gh] * 0.7, 0); pt(dest.ox + DX[gh] * 0.3, dest.oy + DY[gh] * 0.3, 2.2);
  const frame = board.frame;
  board.frame = (aspect, o) => {
    const { top = 0, bottom = 0, left = 0, right = 0, height = 800 } = o, width = Math.round(aspect * height), cam = board.camera;
    const box = () => {
      let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
      for (const q of pts) { tmpP.copy(q).project(cam); x0 = Math.min(x0, tmpP.x); x1 = Math.max(x1, tmpP.x); y0 = Math.min(y0, tmpP.y); y1 = Math.max(y1, tmpP.y); }
      return { x0, x1, y0, y1 };
    };
    const fits = (b) => (b.x1 - b.x0) / 2 < (1 - (left + right + 12) / width) && (b.y1 - b.y0) / 2 < (1 - (top + bottom + 12) / height);
    let lo = 0.6, hi = 2.6, res = null;
    for (let i = 0; i < 9; i++) {
      const zoom = (lo + hi) / 2;
      frame.call(board, aspect, { ...o, tight: true, valign: 'middle', zoom });
      if (fits(box())) lo = zoom; else hi = zoom;
    }
    res = frame.call(board, aspect, { ...o, tight: true, valign: 'middle', zoom: lo });
    const b = box(), v = cam.view?.enabled ? cam.view : { offsetX: 0, offsetY: 0 };
    const mx = ((left + (width - left - right) / 2) / width) * 2 - 1, my = 1 - ((top + (height - top - bottom) / 2) / height) * 2;
    cam.setViewOffset(width, height, v.offsetX + (((b.x0 + b.x1) / 2 - mx) * width) / 2, v.offsetY + ((my - (b.y0 + b.y1) / 2) * height) / 2, width, height);
    return res;
  };
  return board;
}

/** The drive along a joined line, as a route for Board.placeTrain. dark: [from, to] stretches inside a tunnel. */
function driveRoute(board, line) {
  const L = board.level, segs = [], dark = [], stars = [];
  let s = 0;
  const add = (x, y, a, b) => { const smp = tileSampler(a, b), c = board.cellPos(x, y); segs.push({ cx: c.x, cz: c.z, at: smp.at, len: smp.len, tEnd: 1, s0: s }); s += smp.len; };
  add(L.start.ox, L.start.oy, opp(L.start.heading), L.start.heading);
  const deep = 1 - MOUTH + 0.62; // from the tile edge: a whole wagon is behind the arch
  for (const { i, a, b } of line) {
    if (b < 0) dark.push([s + deep, 0]);
    if (a < 0) dark[dark.length - 1][1] = s + CELL - deep;
    stars.push([s + 0.9, i]);
    add(i % L.w, Math.floor(i / L.w), a < 0 ? opp(b) : a, b < 0 ? opp(a) : b);
  }
  const { ox, oy, heading: gh } = L.dest;
  add(ox, oy, opp(gh), gh);
  const end = s + ROUTE_STOP_PAST;
  add(ox + DX[gh], oy + DY[gh], opp(gh), gh);
  return { segs, dark, stars, startS: ROUTE_START, dist: end - ROUTE_START };
}

// ---------------------------------------------------------------- the game
// The panel's buttons share one row over its whole width: a longer label (another language) must not stack them.
const CSS = `
.arcade-panel:has(.twist-taps) .btns { width: 100%; }
.arcade-panel:not(.side):has(.twist-taps) .pbtn:not(.go) { flex: 1 1 0; min-width: 0; min-height: 48px; white-space: nowrap; }
.arcade-panel:not(.side):has(.twist-taps) { min-width: min(300px, 100%); }`;
export function create(ctx, opts = {}) {
  const { data, sfx } = ctx;
  how.splice(0, how.length, ...HOW.map((s) => t(s)));
  const game = { board: null, frameOpts: { elevation: tilt() } };
  const css = document.head.appendChild(Object.assign(document.createElement('style'), { textContent: CSS }));
  let mode = opts.mode || 'run';
  let run = null; // { seed, stage, score, stars: [], time }: what is saved after every stage
  let p, play, tiles, at; // this stage: puzzle, turns, meshes, the line as it lies now
  let phase = 'wait', clock = 0, stageTime = 0, idle = 0, turnedFor = 0;
  let drive = null, result = null, disposed = false;
  let cursor = -1, stageNo = 0, saidAt = -9;

  const validRun = (r) => r && Number.isInteger(r.stage) && r.stage > 0 && r.stage < STAGES.length && Array.isArray(r.stars) && r.stars.length === r.stage && Number.isFinite(r.score) && Number.isFinite(r.seed);
  const newSeed = () => (Number.isFinite(opts.seed) ? opts.seed >>> 0 : Math.floor(Math.random() * 0xffffffff));
  function freshRun(m) {
    if (m === 'run' && validRun(data.run)) return { ...data.run, stars: [...data.run.stars], time: data.run.time || 0 };
    const day = today(); // a daily belongs to the day it was started, also when it is finished after midnight
    return { seed: m === 'daily' ? dailySeed(day) : newSeed(), stage: 0, score: 0, stars: [], time: 0, ...(m === 'daily' ? { day } : {}) };
  }
  // (leaving during the very last drive: the last stage is played again)
  const save = () => { if (mode === 'run' && run.stage < STAGES.length) { data.run = { ...run, stars: [...run.stars] }; ctx.persist(); } };

  // ---- stages ----
  function makeBoard(fresh) {
    if (fresh) {
      stageNo = run.stage;
      p = makePuzzle(stageSpec(mode, run.stage), stageSeed(run.seed, run.stage));
      if (wide()) p = rotatePuzzle(p);
      play = newPlay(p);
      play.hints = run.hinted?.stage === run.stage ? run.hinted.n : 0; // Restart gives the tiles back, not the hints: they showed the answer
      stageTime = 0;
    }
    const board = puzzleBoard(p, ctx);
    tiles = new Tiles(board, p, play.rot);
    cursor = p.start.i;
    at = trace(p, play.rot);
    tiles.setLine(at.line);
    return board;
  }
  function showStage() {
    drive = result = null;
    idle = 0;
    tiles?.dispose();
    const board = makeBoard(true);
    board.time = 1.6; board.root.position.x = slideBy(); // (past 1.5 s: no fly-in from above, it slides in)
    ctx.setBoard(board);
    phase = 'slidein';
    clock = 0;
    refresh();
  }
  const slideBy = () => p.w * CELL + 26;
  /** The phone was turned: the same puzzle, turned with it. */
  function reorient() {
    for (let k = p.flipped ? 3 : 1; k > 0; k--) {
      const r = rotatePuzzle(p, play.rot);
      p = r.p;
      play.rot = r.rot;
      play.undo = play.undo.map(r.move);
    }
    game.frameOpts.elevation = tilt();
    const shown = tiles.shown;
    tiles.dispose();
    const board = makeBoard(false);
    board.time = 1.6;
    tiles.born = 9;
    tiles.shown = Math.min(shown, tiles.line.length);
    tiles.paint();
    ctx.setBoard(board);
  }

  /** The first time something new turns up, say what it is. */
  function stageHello() {
    const tips = (data.tips ||= {});
    const has = (f) => p.cells.some(f);
    const news = [
      ['tap', () => true, t('👆 Tap a tile to turn it'), t('Join START to GOAL')],
      ['star', () => p.starCount > 0, t('⭐ Catch the star!'), t('Make the line go through it')],
      ['lock', () => has((c) => c.lock && c.k !== 'T'), t('🔩 Bolted tiles'), t('They do not turn: they are already right')],
      ['rock', () => has((c) => c.k === 'R'), t('🪨 Rocks in the way'), t('Go round them')],
      ['cross', () => has((c) => c.k === 'X'), t('✚ A crossing'), t('The train goes straight over it')],
      ['tunnel', () => has((c) => c.k === 'T'), t('🚇 Tunnels!'), t('In at one end, out at the other')],
    ].find(([id, f]) => !tips[id] && f());
    if (!news) return;
    tips[news[0]] = 1;
    ctx.persist();
    ctx.toast(news[2], news[3], '', { life: 3 });
  }

  // ---- what the player sees round the board ----
  const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  let second = -1;
  function hud() {
    second = Math.floor(stageTime);
    const n = stageCount(mode);
    ctx.title(mode === 'daily' ? t('Daily {n}/{of}', { n: stageNo + 1, of: n }) : mode === 'endless' ? t('Endless {n}', { n: stageNo + 1 }) : t('Stage {n}/{of}', { n: stageNo + 1, of: n }));
    const chips = [{ id: 'score', text: `🏆 ${run.score}`, title: t('Points') }];
    // no room for the clock on a narrow phone (and it is only for a small bonus)
    if (window.innerWidth >= 560) chips.push({ id: 'time', text: `⏱ ${mmss(stageTime)}`, title: t('No rush: quick is only a small bonus') });
    ctx.hud(chips);
  }
  let hadGo = false;
  function refresh() {
    hud();
    const playing = phase === 'play', ready = playing && at.joined; // joined, but a star is still waiting
    const par = p.par, left = play.hints ? 2 : stageStars({ par, taps: play.taps, got: p.starCount, starCount: p.starCount });
    const goal = left === 3 ? `★★★ ≤ ${tapsFor3(par)}` : left === 2 ? `★★ ≤ ${tapsFor2(par)}` : '★';
    const head = `<span class="twist-taps">🔄 ${play.taps}</span><span class="status">${goal}</span>`
      + (p.starCount ? `<span class="score">⭐ ${at.stars.length}/${p.starCount}</span>` : '');
    const list = [
      { a: 'BACK', icon: '↩️', label: t('Undo'), disabled: !playing || !play.undo.length },
      { a: 'BULB', icon: '💡', label: t('Hint −{n}', { n: HINT_COST }), title: t('Turn one tile the right way (costs {n} points)', { n: HINT_COST }), disabled: !playing || at.joined },
    ];
    if (mode === 'endless') list.push({ a: 'FINISH', icon: '🏁', label: t('Finish'), disabled: phase !== 'play' });
    if (ready) list.push({ a: 'DEPART', icon: '🚂', label: t('Go!'), cls: 'go' });
    ctx.controls(list, head);
    if (hadGo !== ready) { hadGo = ready; ctx.relayout(); } // the panel grew or shrank
  }

  // ---- turning ----
  function changed() {
    idle = 0;
    at = trace(p, play.rot);
    tiles.setLine(at.line);
    if (at.joined && at.stars.length >= p.starCount) { phase = 'joined'; clock = 0; }
    else if (at.joined) {
      const n = p.starCount - at.stars.length;
      ctx.toast(n === 1 ? t('⭐ One star left!') : t('⭐ {n} stars left!', { n }), t('Turn more tiles to catch it, or press Go'), '', { life: 2.6 });
      for (const i of tiles.starCells) if (!at.stars.includes(i)) tiles.hop(i, 5);
    }
    refresh();
  }
  function tap(i) {
    if (phase !== 'play') return;
    idle = 0;
    const c = p.cells[i];
    if (c.k === 'R') { sfx.tick(); return; }
    if (!canTurn(c)) {
      tiles.shakeHead(i);
      sfx.tick();
      ctx.buzz(8);
      if (c.k === 'T' || clock - saidAt < 3) return; // said once, not on every tap
      saidAt = clock;
      if (c.k === 'X') ctx.toast(t('✚ A crossing'), t('It works both ways: no need to turn it'), '', { life: 1.4 });
      else ctx.toast(t('🔩 Bolted down'), t('This one is already right'), '', { life: 1.4 });
      return;
    }
    turnTile(p, play, i);
    tiles.turn(i);
    tiles.hop(i, 4.2);
    sfx.click();
    ctx.buzz(10);
    changed();
  }
  function undo() {
    if (phase !== 'play') return;
    const i = undoTurn(play);
    if (i < 0) return;
    tiles.turn(i, -1);
    tiles.hop(i, 2.5);
    sfx.undo();
    changed();
  }
  function hint() {
    if (phase !== 'play' || at.joined) return;
    const h = useHint(p, play);
    if (!h) return;
    run.hinted = { stage: run.stage, n: play.hints };
    save();
    tiles.turn(h.i, h.n);
    tiles.hop(h.i, 6);
    const q = tiles.pos[h.i];
    game.board.burstStars(q.x, 0.8, q.z, 14, 0.6);
    sfx.twinkle();
    changed();
  }

  // ---- the drive ----
  function depart() {
    if (phase !== 'joined' && !(phase === 'play' && at.joined)) return;
    const info = { par: p.par, taps: play.taps, hints: play.hints, got: at.stars.length, starCount: p.starCount, time: stageTime, stage: run.stage };
    result = stagePoints(info);
    // counted (and saved) now, so leaving during the drive loses nothing
    run.score += result.points;
    run.stars.push(result.stars);
    run.time += stageTime;
    run.stage++;
    save();
    const route = driveRoute(game.board, at.line);
    drive = { route, d: 0, v: 0, acc: 0, chuff: 0, k: Math.max(1.5, Math.min(4.2, route.dist / (TRAIN_VMAX * 3.4))), done: false };
    phase = 'drive';
    tiles.cursor.visible = false;
    game.board.mood.driver = 'wave';
    horn(ctx.skin?.engine);
    ctx.buzz([20, 40, 20]);
    refresh();
  }
  function stepDrive(dt) {
    const b = game.board, r = drive.route, train = b.train, before = drive.d;
    drive.acc += dt;
    while (drive.acc >= TRAVEL_STEP && !drive.done) { drive.acc -= TRAVEL_STEP; drive.done = stepTrain(drive, r.dist, true, drive.k); }
    const s = r.startS + drive.d;
    b.placeTrain(train, r, s);
    train.parts.forEach((part, n) => {
      const q = s - train.offsets[n];
      part.visible = !r.dark.some(([from, to]) => q > from && q < to);
      part.position.y += trackLift(b, q, r);
    });
    train.roll(drive.d - before);
    while (r.stars.length && s >= r.stars[0][0]) {
      const [, i] = r.stars.shift();
      tiles.hop(i, 1.2);
      if (!p.cells[i].star || tiles.starGone.has(i)) continue;
      tiles.starGone.add(i);
      b.burstStars(tiles.pos[i].x, 1.3, tiles.pos[i].z, 16, 0.7);
      sfx.ding();
    }
    drive.chuff += drive.d - before;
    if (drive.chuff > 0.9) {
      drive.chuff = 0;
      const loco = train.parts[0];
      if (loco.visible && loco.userData.chimney) { const c = loco.localToWorld(tmpP.copy(loco.userData.chimney)); b.puff(c.x, c.y, c.z, 0.5, '#f4f4f4'); }
      sfx.chuff();
    }
    if (drive.done) arrive();
  }
  // the tiles stand a little higher than the ground the stations are on: a short ramp at both ends
  function trackLift(b, q, r) {
    const on = q - CELL, off = r.startS + r.dist - ROUTE_STOP_PAST - CELL - q;
    return TOP * Math.max(0, Math.min(1, (Math.min(on, off) + 0.35) / 0.7));
  }
  function arrive() {
    const b = game.board, q = b.train.parts[0].position;
    phase = 'done';
    clock = 0;
    b.burstConfetti(q.x, q.z);
    b.burstStars(q.x, 1.4, q.z, 20 + result.stars * 8);
    Object.assign(b.mood, { start: 'cheer', goal: 'cheer', driver: 'cheer' });
    for (const f of b.folks.goal) f.userData.jump();
    sfx.roundWin();
    ctx.buzz([30, 40, 60]);
    hud();
    const extra = result.parts.hints ? t('hint {n}', { n: result.parts.hints }) : result.parts.quick >= 60 ? t('Quick!') : p.starCount && at.stars.length < p.starCount ? t('a star got away') : play.taps <= p.par ? t('Perfect: not one tap too many!') : t('{n} taps', { n: play.taps });
    ctx.toast('★'.repeat(result.stars) + '☆'.repeat(3 - result.stars), `+${result.points} · ${extra}`, 'good', { life: 1.8 });
  }
  const finished = () => run.stage >= stageCount(mode);

  function finish() {
    phase = 'over';
    const total = run.stars.reduce((a, b) => a + b, 0), n = run.stars.length, stars = runStars(run.stars);
    const lines = [run.stars.map((s) => '★'.repeat(s)).join(' · ')];
    if (mode === 'run') {
      data.run = null;
      data.done = (data.done || 0) + 1;
      ctx.over({ title: t('🎉 All tracks joined!'), score: run.score, scoreLabel: t('points'), time: run.time, stars, coins: 10 + total * 2, lines: n > 6 ? [t('{n} of {of} stars', { n: total, of: n * 3 })] : lines, next: { label: t('♾️ Endless'), opts: { mode: 'endless' } } });
    } else if (mode === 'daily') {
      const first = data.daily?.date !== run.day;
      data.daily = { date: run.day, best: Math.max(run.score, first ? 0 : data.daily.best || 0) };
      ctx.over({ title: t('📅 Daily puzzle done!'), score: run.score, scoreLabel: t('points'), time: run.time, stars, coins: first ? 10 + total * 3 : 3, lines: [...lines, t('Come back tomorrow for a new one')] });
    } else {
      // not sent to the rankings: there the full run counts, not who can stay up longest
      const best = data.endless || 0;
      data.endless = Math.max(best, n);
      if (!n) { ctx.exit(); return; }
      ctx.over({ title: t('♾️ What a journey!'), score: 0, scoreLabel: '', time: run.time, stars, coins: n * 3, lines: [t('{n} stages · {score} points', { n, score: run.score }), n > best && best ? t('🎯 Your longest journey yet!') : t('Longest journey: {n} stages', { n: Math.max(best, n) })] });
    }
  }

  // ---- choosing what to play ----
  function pickMode(m, { anew = false } = {}) {
    ctx.closeModal();
    if (anew) { data.run = null; ctx.persist(); }
    const same = m === mode && !anew;
    mode = opts.mode = m; // Play again and Restart stay with it
    if (same) { begin(); return; }
    run = freshRun(m);
    showStage();
  }
  function menu() {
    // nothing moves behind a window: show the finished board there, not one still being laid
    game.board.time = 1.6;
    tiles.born = 9;
    tiles.write(true);
    const saved = validRun(data.run) ? data.run : null, did = data.daily?.date === today();
    const btns = [];
    if (saved) btns.push({ label: t('▶ Continue: stage {n}', { n: saved.stage + 1 }), onClick: () => pickMode('run') });
    btns.push({ label: saved ? t('↺ Start again') : t('▶ Play: 8 stages'), cls: saved ? 'c-orange' : 'c-green', onClick: () => pickMode('run', { anew: !!saved }) });
    btns.push({ label: (did ? '✅ ' : '📅 ') + t('Daily puzzle'), cls: 'c-purple', onClick: () => pickMode('daily') });
    if (data.done) btns.push({ label: t('♾️ Endless'), cls: 'c-blue', onClick: () => pickMode('endless') });
    ctx.modal(`<h2>🔄 ${t('Track Twist')}</h2><p>${saved ? t('Your journey is saved: {score} points so far', { score: saved.score }) : did ? t('Daily best: {score} points', { score: Number(data.daily.best) || 0 }) : t('Turn the tiles until the line joins up')}</p>`, btns);
  }
  function begin() { phase = 'play'; idle = clock = 0; saidAt = -9; refresh(); stageHello(); }

  // ---- the host's calls ----
  const pad = (n) => { for (const g of navigator.getGamepads?.() || []) if (g?.buttons[n]?.pressed) return true; return false; };
  function move(d) {
    if (phase !== 'play') return;
    const x = (cursor % p.w) + DX[d], y = Math.floor(cursor / p.w) + DY[d];
    if (!tiles.cursor.visible) { tiles.cursor.visible = true; tiles.cursorAt = cursor; tiles.cursor.position.copy(tiles.pos[cursor]).setY(TOP + 0.12); return; } // the first press only shows it
    if (x < 0 || y < 0 || x >= p.w || y >= p.h) return;
    tiles.cursorAt = cursor = y * p.w + x;
    sfx.tick();
  }
  const KEYS = { ArrowUp: 0, KeyW: 0, Numpad8: 0, ArrowRight: 1, KeyD: 1, Numpad6: 1, ArrowDown: 2, KeyS: 2, Numpad2: 2, ArrowLeft: 3, KeyA: 3, Numpad4: 3 };
  const press = () => { if (phase === 'drive') drive.k = 6; else if (!tiles.cursor.visible) move(0); else tap(cursor); };

  Object.assign(game, {
    start() {
      phase = 'hello'; // the tiles drop in behind the menu
      if (!opts.mode && (data.plays || data.done || validRun(data.run) || data.daily)) menu();
      else begin();
    },
    update(dt) {
      clock += dt;
      const b = game.board;
      tiles.update(dt, b.time, (k) => sfx.rise(Math.round(k * Math.min(1, 16 / Math.max(6, p.made.length)))));
      if (phase === 'hello') begin(); // the menu was closed without choosing
      else if (phase === 'play') {
        stageTime += dt;
        idle += dt;
        if (Math.floor(stageTime) !== second) hud();
        if (at.joined && idle > 1.5) { // joined, but a star was missed: it keeps waving until it is caught or the train goes
          idle = 0;
          for (const i of tiles.starCells) if (!at.stars.includes(i)) tiles.hop(i, 5);
        } else if (idle > 7) { // nothing happened for a while: the tile where the line stops gives a little hop
          idle = 4;
          let i = at.next;
          if (i < 0 || !canTurn(p.cells[i])) i = [...at.line].reverse().find((v) => canTurn(p.cells[v.i]))?.i ?? -1;
          if (i >= 0) tiles.hop(i, 4);
        }
        if (wide() !== !!p.flipped) { if ((turnedFor += dt) > 0.3) { turnedFor = 0; reorient(); refresh(); } } else turnedFor = 0;
      } else if (phase === 'joined') {
        if (tiles.shown >= tiles.line.length && clock > 0.55) depart();
      } else if (phase === 'drive') stepDrive(dt);
      else if (phase === 'done') {
        if (clock > 1.9) { if (finished()) finish(); else { phase = 'slideout'; clock = 0; } }
      } else if (phase === 'slideout') {
        const k = Math.min(1, clock / 0.45);
        b.root.position.x = -slideBy() * k * k;
        if (k >= 1) showStage();
      } else if (phase === 'slidein') {
        const k = Math.min(1, clock / 0.55);
        b.root.position.x = slideBy() * (1 - k) ** 3;
        if (k >= 1) begin();
      }
    },
    action(a) {
      if (a === 'BACK') undo();
      else if (a === 'BULB' || a === 'HINT') hint();
      else if (a === 'DEPART') depart();
      else if (a === 'FINISH') { if (phase === 'play') finish(); }
      // from a gamepad (keys are taken by key() below): the stick moves the cursor, A turns, B takes back, Start departs
      else if (a === 'S') move(0);
      else if (a === 'R') move(1);
      else if (a === 'B') undo();
      else if (a === 'UNDO') move(2);
      else if (a === 'L') move(3);
      else if (a === 'GO') { if (pad(9) && phase === 'play' && at.joined) depart(); else press(); }
    },
    key(e) {
      if (e.ctrlKey || e.metaKey) { if (e.code === 'KeyZ') { undo(); return true; } return false; }
      if (e.code in KEYS) { move(KEYS[e.code]); return true; }
      if (e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter') { if (!e.repeat) press(); return true; }
      if (e.code === 'Backspace' || e.code === 'KeyZ' || e.code === 'KeyU') { undo(); return true; }
      if (e.code === 'KeyH') { if (!e.repeat) hint(); return true; }
      if (e.code === 'KeyG') { depart(); return true; }
      return false;
    },
    pointer(type, q) {
      if (type !== 'down') return false;
      if (phase === 'drive') { drive.k = 6; return true; } // seen it: hurry the train along
      if (phase !== 'play') return true;
      tiles.cursor.visible = false;
      if (q.cell) { cursor = q.cell.y * p.w + q.cell.x; tap(cursor); return true; }
      const b = game.board;
      if (b.hitTrain(...q.ndc)) { if (b.toot()) horn(ctx.skin?.engine); }
      else if (b.poke(...q.ndc)) sfx.boing();
      return true;
    },
    dispose() { if (!disposed) { disposed = true; css.remove(); tiles.dispose(); } },
  });
  // for tests: the running stage
  Object.defineProperty(game, 'state', { get: () => ({ mode, phase, run, puzzle: p, play, line: at, shown: tiles.shown, settled: tiles.settled, cursor, result }) });
  run = freshRun(mode);
  game.board = makeBoard(true);
  return game;
}
