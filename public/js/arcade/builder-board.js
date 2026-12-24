// Track Builder: the drawing table. A bare world.js Board with track that can change under a finger: the rails are six
// instanced meshes (one step of the pen only rewrites matrices), the scenery is a few merged ones.
import * as THREE from 'three';
import { Board, THEMES, bareLevel } from '../world.js';
import { CELL, M, bufferStop, makeScenery, makeTrain, station, textSprite, trackGeoms } from '../models.js';
import { addOutlines, mergeParts, waterMaterial } from '../fx.js';
import { DX, DY, opp } from '../level.js';
import { goalOf, passes, rimScenery, sidingCells, stampScenery, startOf, stationCells, tilesOf } from './builder-core.js';

const POP = 0.28; // seconds a new piece takes to pop up
const CAP = 230; // straight pieces: every cell crossed over, and the stations
const BIG = new Set(['pond', 'house', 'windmill', 'igloo', 'tower']); // these stand in the middle of their cell (as in world.js)
const POND = { snow: 'ice', volcano: 'lava', candy: 'candy' };
const TINT = { line: [1, 1, 1], gap: [1.9, 1.15, 0.3], loose: [1.35, 1.35, 1.5], trap: [1, 1, 1] };
const NOWHERE = { ox: 99, oy: 99, heading: 0 };

export class Table extends Board {
  constructor(t, { color, skin }) {
    // walkers (penguins) keep off the line as it is now
    const keepClear = [...t.path.map((c) => ({ x: c % t.w, y: Math.floor(c / t.w) })), ...stationCells(t)];
    super(bareLevel({ w: t.w, h: t.h, theme: t.theme, tod: t.tod, seed: t.seed, outside: 0, keepClear }), { color, skin });
    this.time = 2; // no fly-in: this is a work table
    this.t = t;
    this.folks = { start: [], goal: [] };
    this.born = new Map(); // piece -> when it was laid
    this.popping = false;
    this.count = [0, 0];
    this.parts = [[0, 2], [0, 1]].map(([a, b], k) => {
      const g = trackGeoms(a, b);
      return [[g.ballast, M.ballast()], [g.sleepers, M.sleeper()], [g.rails, M.rail()]].map(([geo, m]) => {
        const im = new THREE.InstancedMesh(geo, m, k ? 110 : CAP);
        im.castShadow = im.receiveShadow = true;
        im.frustumCulled = false;
        im.count = 0;
        this.root.add(im);
        return im;
      });
    });
    this.pieces2 = []; // what the instances show: { kind, x, z, turn, tint, born }
    this.stop = { start: this.makeStation('start'), goal: this.makeStation('goal') };
    this.bumper = this.outlined(bufferStop());
    this.root.add(this.bumper);
    this.marks = []; // the "?" over hidden pieces
    this.layers = { rim: null, stamps: null, traps: null };
    this.keys = { rim: '', stamps: '', traps: '' };
    this.ring = new THREE.Mesh(new THREE.RingGeometry(CELL * 0.36, CELL * 0.47, 28).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffd23f', transparent: true, opacity: 0.9, depthWrite: false }));
    this.ring.visible = false;
    this.root.add(this.ring);
    this.train = makeTrain(color, { skin, driver: true });
    if (this.q.outlines) addOutlines(this.train.group);
    this.root.add(this.train.group);
    this.show(t, { quiet: true });
  }

  outlined(o) { mergeParts(o, { skip: (q) => q.userData.flag }); if (this.q.outlines) addOutlines(o); return o; }

  makeStation(kind) {
    const st = this.outlined(station(kind, this.color));
    let flag = null;
    st.traverse((o) => { if (o.userData.flag) flag = o; });
    if (flag) this.animators.push((t) => { flag.rotation.y = Math.sin(t * 3) * 0.25; });
    this.root.add(st);
    return st;
  }
  seat(st, at) { // the platform on the side with more room, like world.js
    st.visible = !!at;
    if (!at) return;
    const p = this.cellPos(at.ox, at.oy, st.position), upDown = at.heading % 2 === 0;
    st.rotation.y = (upDown ? 0 : Math.PI / 2) + ((upDown ? -Math.sign(p.x || 1) : Math.sign(p.z || 1)) < 0 ? Math.PI : 0);
  }

  /** Show a drawing. rest: the finger is up, so the slower things (trees round the stations) may follow too. */
  show(t, { quiet = false, rest = true } = {}) {
    this.t = t;
    const start = startOf(t), goal = goalOf(t), list = [], L = this.level;
    const old = this.born;
    this.born = new Map();
    const add = (x, y, a, b, tint) => {
      const k = `${x},${y},${Math.min(a, b)}${Math.max(a, b)}`, born = old.get(k) ?? (quiet ? -9 : this.time), p = this.cellPos(x, y), straight = a === opp(b);
      this.born.set(k, born);
      list.push({ kind: straight ? 0 : 1, x: p.x, z: p.z, turn: -(straight ? a % 2 : (a + 1) % 4 === b ? a : b) * Math.PI / 2, tint, born });
    };
    passes(t).forEach((l, c) => l?.forEach((q) => add(c % t.w, Math.floor(c / t.w), q.a, q.b, q.run >= 0 ? TINT.loose : t.gaps.includes(c) ? TINT.gap : TINT.line)));
    for (const s of t.sidings) sidingCells(t, s).forEach((c, i) => add(c % t.w, Math.floor(c / t.w), opp(s.dirs[i]), s.dirs[i + 1] ?? s.dirs[i], TINT.trap));
    for (const k of [0, 1]) add(start.ox + DX[start.side] * k, start.oy + DY[start.side] * k, start.side, start.heading, TINT.line);
    if (goal) for (const k of [0, 1]) add(goal.ox + DX[goal.side] * k, goal.oy + DY[goal.side] * k, goal.side, opp(goal.side), TINT.line);
    this.pieces2 = list;
    this.popping = true;
    this.place();

    // the train drives over these (world.js run)
    L.tiles = tilesOf(t, false);
    L.start = start;
    L.dest = goal || NOWHERE;
    this.seat(this.stop.start, start);
    this.seat(this.stop.goal, goal);
    this.bumper.visible = !!goal;
    if (goal) {
      this.cellPos(goal.ox + DX[goal.side] * 1.15, goal.oy + DY[goal.side] * 1.15, this.bumper.position).y = 0.05;
      this.bumper.rotation.y = -opp(goal.side) * Math.PI / 2;
    }
    if (this.train) this.resetTrain();

    t.gaps.forEach((c, i) => {
      const m = this.marks[i] ||= this.root.add(textSprite('?', { bg: '#ffffff', fg: '#ff7a1a', size: 1.7, radius: 50, border: '#ff7a1a' })).children.at(-1);
      this.cellPos(c % t.w, Math.floor(c / t.w), m.position);
      m.visible = true;
    });
    for (let i = t.gaps.length; i < this.marks.length; i++) this.marks[i].visible = false;

    this.layer('traps', JSON.stringify(t.sidings), () => t.sidings.map((s) => {
      const c = sidingCells(t, s).at(-1), d = s.dirs.at(-1), o = s.stone ? makeScenery('rock', t.theme, (c * 0.37) % 1) : bufferStop();
      this.cellPos(c % t.w, Math.floor(c / t.w), o.position).y = 0.05;
      if (s.stone) o.scale.setScalar(2.3); else { o.position.x += DX[d] * 0.15; o.position.z += DY[d] * 0.15; o.rotation.y = -opp(d) * Math.PI / 2; }
      return o;
    }));
    this.layer('stamps', JSON.stringify(t.stamps), () => stampScenery(t).map((s) => this.prop(s)));
    if (rest) this.layer('rim', `${t.side},${t.pos},${t.exit},${goal ? t.path.at(-1) : ''}`, () => rimScenery(t).map((s) => this.prop(s)));
  }

  /** One merged group of still things, made again only when its key changes. */
  layer(name, key, make) {
    if (this.keys[name] === key && this.layers[name]) return;
    this.keys[name] = key;
    const old = this.layers[name];
    if (old) { this.root.remove(old); old.traverse((o) => o.geometry?.dispose()); }
    const g = this.layers[name] = new THREE.Group();
    const list = make();
    if (!list.length) return;
    g.add(...list);
    mergeParts(g);
    if (this.q.outlines && name !== 'rim') addOutlines(g);
    this.root.add(g);
  }
  prop(s) {
    const o = makeScenery(s.kind, this.level.theme, s.r), big = BIG.has(s.kind);
    this.cellPos(s.x, s.y, o.position);
    if (!big) { o.position.x += s.ox * CELL * 0.5; o.position.z += s.oz * CELL * 0.5; }
    o.rotation.y = s.kind === 'house' || s.kind === 'windmill' ? Math.round(s.rot / (Math.PI / 2)) * (Math.PI / 8) : s.rot;
    o.scale.setScalar((big ? 1.05 : s.scale) * 1.15);
    if (o.userData.water && this.q.water) o.userData.water.material = waterMaterial(THEMES[this.level.theme]?.water || POND[this.level.theme] || 'water');
    return o;
  }

  /** Write the pieces into the instanced meshes; new ones pop up. */
  place() {
    const m4 = this.m4 ||= new THREE.Matrix4(), q = this.quat ||= new THREE.Quaternion(), up = this.up ||= new THREE.Vector3(0, 1, 0);
    const pos = this.pos ||= new THREE.Vector3(), sc = this.sc3 ||= new THREE.Vector3(), col = this.col3 ||= new THREE.Color();
    const n = this.count;
    n[0] = n[1] = 0;
    let busy = false;
    for (const p of this.pieces2) {
      const im = this.parts[p.kind], i = n[p.kind];
      if (i >= im[0].instanceMatrix.count) continue;
      n[p.kind]++;
      const k = Math.min(1, (this.time - p.born) / POP);
      if (k < 1) busy = true;
      const s = k < 1 ? Math.max(0.05, 1 + Math.sin(k * Math.PI) * 0.2 - (1 - k) * 0.8) : 1;
      m4.compose(pos.set(p.x, 0, p.z), q.setFromAxisAngle(up, p.turn), sc.set(s, s, s));
      for (const mesh of im) mesh.setMatrixAt(i, m4);
      im[0].setColorAt(i, col.setRGB(p.tint[0], p.tint[1], p.tint[2]));
    }
    this.parts.forEach((im, kind) => im.forEach((mesh) => { mesh.count = n[kind]; mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true; }));
    this.popping = busy;
  }

  /** The bouncing arrow at the end of the line: "carry on here". Null hides it. */
  point(at) {
    this.pointer.visible = this.headingArrow.visible = !!at;
    if (!at) return;
    const p = this.cellPos(at.x, at.y);
    this.pointerBase = p;
    this.pointer.position.set(p.x, 2.2, p.z);
    this.headingArrow.position.set(p.x + DX[at.heading] * CELL * 0.8, 0.05, p.z + DY[at.heading] * CELL * 0.8);
    this.headingArrow.rotation.z = -at.heading * Math.PI / 2;
  }
  /** The keyboard's place on the board. */
  aim(c) {
    this.ring.visible = c >= 0;
    if (c >= 0) { this.cellPos(c % this.t.w, Math.floor(c / this.t.w), this.ring.position).y = 0.3; }
  }

  /** A little further back than other bare boards: the waiting train stands outside the grid. */
  frame(aspect, o = {}) { return super.frame(aspect, { ...o, zoom: (o.zoom || 1) * 0.93 }); }

  update(dt) {
    super.update(dt);
    if (this.popping) this.place();
    for (let i = 0; i < this.t?.gaps.length; i++) this.marks[i].position.y = 1.15 + Math.sin(this.time * 2.5 + i) * 0.12;
  }
}
