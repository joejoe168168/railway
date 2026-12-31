// Scenery for the Coral Reef and Star Station worlds, plus their background extras
// (fish, bubbles, sunbeams and caustics under the sea; planets, a moon and shooting stars in space).
import * as THREE from 'three';
import { bean, fxTime, shared } from './fx.js';

const cache = new Map();
const mat = (color, o = {}) => {
  const k = color + JSON.stringify(o);
  if (!cache.has(k)) cache.set(k, shared(new THREE.MeshStandardMaterial({ color, roughness: 0.8, flatShading: true, ...o })));
  return cache.get(k);
};
function mesh(geo, m, x = 0, y = 0, z = 0) {
  const o = new THREE.Mesh(geo, m);
  o.position.set(x, y, z);
  o.castShadow = true;
  o.receiveShadow = true;
  return o;
}
const CORAL = ['#ff6f91', '#ff9671', '#ffc75f', '#c780fa', '#f9f871', '#ff5e78', '#7ae7c7'];

// ---------------------------------------------------------------- reef
function seaweed(rnd) {
  const g = new THREE.Group();
  const n = 2 + Math.floor(rnd * 3);
  for (let i = 0; i < n; i++) {
    const h = 0.6 + ((rnd * 7 + i * 0.37) % 1) * 0.7;
    const blade = new THREE.Group();
    const segs = 5;
    let prev = blade;
    for (let k = 0; k < segs; k++) {
      const s = new THREE.Group();
      s.position.y = k ? h / segs : 0;
      s.add(mesh(new THREE.CapsuleGeometry(0.05 - k * 0.006, h / segs, 3, 6), mat(i % 2 ? '#3fae5a' : '#2f9a6a'), 0, h / segs / 2, 0));
      prev.add(s);
      prev = s;
    }
    blade.position.set((i - n / 2) * 0.12, 0, ((i * 0.53) % 1 - 0.5) * 0.2);
    g.add(blade);
  }
  g.userData.kelp = true;
  return g;
}

function coral(rnd) {
  const g = new THREE.Group();
  const c = mat(CORAL[Math.floor(rnd * CORAL.length)], { roughness: 0.6 });
  const kind = Math.floor(rnd * 3);
  if (kind === 0) {
    // branching
    const branch = (x, y, z, len, ang, depth) => {
      const b = mesh(new THREE.CylinderGeometry(0.035 * (depth + 1), 0.05 * (depth + 1), len, 6), c, 0, len / 2, 0);
      const pivot = new THREE.Group();
      pivot.position.set(x, y, z);
      pivot.rotation.set(ang[0], ang[1], ang[2]);
      pivot.add(b);
      b.add(mesh(new THREE.SphereGeometry(0.05 * (depth + 1), 6, 5), c, 0, len / 2, 0));
      if (depth > 0) for (const s of [-1, 1]) {
        const sub = branch(0, len * 0.75, 0, len * 0.7, [s * 0.5, s * 1.2, s * 0.4], depth - 1);
        pivot.add(sub);
      }
      return pivot;
    };
    g.add(branch(0, 0, 0, 0.4, [0, 0, 0], 2));
  } else if (kind === 1) {
    // brain coral
    const b = mesh(new THREE.IcosahedronGeometry(0.3, 2), c, 0, 0.18, 0);
    b.scale.y = 0.7;
    g.add(b);
  } else {
    // tube coral
    for (let i = 0; i < 5; i++) {
      const h = 0.25 + ((rnd * 13 + i * 0.3) % 1) * 0.35;
      const t = mesh(new THREE.CylinderGeometry(0.07, 0.06, h, 8, 1, true), c, Math.cos(i * 1.3) * 0.13, h / 2, Math.sin(i * 1.3) * 0.13);
      t.material = mat(CORAL[(Math.floor(rnd * 7) + i) % CORAL.length], { roughness: 0.6, side: THREE.DoubleSide });
      g.add(t);
    }
  }
  return g;
}

function shell(rnd) {
  const g = new THREE.Group();
  const s = mesh(new THREE.SphereGeometry(0.2, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), mat(['#ffd1dc', '#fff0d6', '#ffe0b3'][Math.floor(rnd * 3)], { roughness: 0.4 }), 0, 0, 0);
  s.scale.set(1, 0.5, 1.2);
  g.add(s);
  for (let i = -2; i <= 2; i++) g.add(mesh(new THREE.BoxGeometry(0.02, 0.1, 0.44), mat('#f2a7b8'), i * 0.07, 0.05, 0));
  const pearl = mesh(new THREE.SphereGeometry(0.05, 8, 6), mat('#ffffff', { roughness: 0.15, metalness: 0.2 }), 0.25, 0.05, 0);
  g.add(pearl);
  return g;
}

function starfish(rnd) {
  const g = new THREE.Group();
  const c = mat(['#ff7a59', '#ffb347', '#ff6fa1'][Math.floor(rnd * 3)]);
  for (let i = 0; i < 5; i++) {
    const arm = mesh(new THREE.ConeGeometry(0.07, 0.3, 5), c, 0, 0.04, 0);
    arm.rotation.z = Math.PI / 2;
    arm.position.set(Math.cos((i / 5) * Math.PI * 2) * 0.13, 0.04, Math.sin((i / 5) * Math.PI * 2) * 0.13);
    arm.rotation.y = -(i / 5) * Math.PI * 2 + Math.PI;
    g.add(arm);
  }
  g.add(mesh(new THREE.SphereGeometry(0.08, 8, 6), c, 0, 0.04, 0));
  return g;
}

function chest() {
  const g = new THREE.Group();
  const wood = mat('#8b5a2b'), gold = mat('#f2c14e', { metalness: 0.6, roughness: 0.3 });
  g.add(mesh(new THREE.BoxGeometry(0.6, 0.32, 0.4), wood, 0, 0.16, 0));
  const lid = mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.6, 10, 1, false, 0, Math.PI), wood, 0, 0.32, 0);
  lid.rotation.z = Math.PI / 2;
  lid.rotation.y = Math.PI / 2;
  g.add(lid);
  g.add(mesh(new THREE.BoxGeometry(0.62, 0.05, 0.42), gold, 0, 0.3, 0));
  g.add(mesh(new THREE.BoxGeometry(0.08, 0.1, 0.03), gold, 0, 0.24, 0.21));
  for (let i = 0; i < 4; i++) g.add(mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.015, 10), gold, -0.15 + i * 0.1, 0.02, 0.3 + (i % 2) * 0.06));
  return g;
}

function anchor() {
  const g = new THREE.Group();
  const iron = mat('#5f6b78', { metalness: 0.5, roughness: 0.5 });
  const shaft = mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.8, 6), iron, 0, 0.4, 0);
  g.add(shaft);
  g.add(mesh(new THREE.TorusGeometry(0.08, 0.025, 5, 10), iron, 0, 0.86, 0));
  g.add(mesh(new THREE.BoxGeometry(0.4, 0.05, 0.05), iron, 0, 0.66, 0));
  const hook = mesh(new THREE.TorusGeometry(0.25, 0.035, 5, 14, Math.PI), iron, 0, 0.22, 0);
  hook.rotation.z = Math.PI;
  g.add(hook);
  g.rotation.z = 0.5;
  g.position.y = 0.05;
  return g;
}

/** A small round fish. Faces +x. */
export function fish(rnd, scale = 1) {
  const g = new THREE.Group();
  const cols = ['#ffb020', '#ff6f91', '#4cc9f0', '#7bd389', '#c780fa', '#ffd23f'];
  const c = mat(cols[Math.floor(rnd * cols.length)], { roughness: 0.5, flatShading: false });
  const body = mesh(new THREE.SphereGeometry(0.22, 12, 8), c);
  body.scale.set(1.25, 0.95, 0.7);
  g.add(body);
  const tail = mesh(new THREE.ConeGeometry(0.15, 0.22, 4), c, -0.3, 0, 0);
  tail.rotation.z = Math.PI / 2;
  g.add(tail);
  const fin = mesh(new THREE.ConeGeometry(0.07, 0.16, 4), c, 0, 0.2, 0);
  g.add(fin);
  for (const s of [-1, 1]) {
    g.add(mesh(new THREE.SphereGeometry(0.06, 8, 6), mat('#ffffff', { roughness: 0.3, flatShading: false }), 0.16, 0.05, s * 0.12));
    g.add(mesh(new THREE.SphereGeometry(0.035, 8, 6), mat('#1d1b2a', { roughness: 0.2, flatShading: false }), 0.19, 0.05, s * 0.15));
  }
  g.userData.tail = tail;
  g.scale.setScalar(scale);
  return g;
}

// ---------------------------------------------------------------- space
function crater(rnd) {
  const g = new THREE.Group();
  const r = 0.35 + rnd * 0.25;
  g.add(mesh(new THREE.TorusGeometry(r, 0.09, 5, 14), mat('#b7aecf'), 0, 0.02, 0).rotateX(Math.PI / 2));
  const floor = mesh(new THREE.CircleGeometry(r, 14), mat('#9d93b8'), 0, 0.012, 0);
  floor.rotation.x = -Math.PI / 2;
  g.add(floor);
  return g;
}

function rocket(rnd) {
  const g = new THREE.Group();
  const body = mat('#f4f1fb', { roughness: 0.4 }), red = mat(['#e8453c', '#2f7fe0', '#ff8a2a'][Math.floor(rnd * 3)]);
  g.add(mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.8, 12), body, 0, 0.6, 0));
  g.add(mesh(new THREE.ConeGeometry(0.2, 0.4, 12), red, 0, 1.2, 0));
  for (let i = 0; i < 3; i++) {
    const fin = mesh(new THREE.BoxGeometry(0.04, 0.32, 0.24), red, Math.cos((i / 3) * Math.PI * 2) * 0.24, 0.3, Math.sin((i / 3) * Math.PI * 2) * 0.24);
    fin.rotation.y = -(i / 3) * Math.PI * 2;
    g.add(fin);
  }
  const win = mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.03, 12), mat('#7fe7ff', { emissive: '#3fc8ff', emissiveIntensity: 0.6 }), 0, 0.75, 0.22);
  win.rotation.x = Math.PI / 2;
  g.add(win);
  const flame = mesh(new THREE.ConeGeometry(0.12, 0.25, 8), new THREE.MeshBasicMaterial({ color: '#ffb020' }), 0, 0.12, 0);
  flame.rotation.x = Math.PI;
  flame.castShadow = false;
  g.add(flame);
  g.userData.flame = flame;
  return g;
}

function dish() {
  const g = new THREE.Group();
  const m = mat('#e6e2f2', { roughness: 0.5 });
  g.add(mesh(new THREE.CylinderGeometry(0.05, 0.08, 0.5, 6), mat('#8a84a3'), 0, 0.25, 0));
  const head = new THREE.Group();
  head.position.y = 0.55;
  const bowl = mesh(new THREE.SphereGeometry(0.35, 14, 6, 0, Math.PI * 2, 0, Math.PI / 3), m, 0, 0, 0);
  bowl.rotation.x = Math.PI;
  bowl.material = mat('#e6e2f2', { roughness: 0.5, side: THREE.DoubleSide });
  head.add(bowl);
  head.add(mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.3, 4), mat('#8a84a3'), 0, -0.12, 0));
  head.add(mesh(new THREE.SphereGeometry(0.04, 8, 6), mat('#ff5d5d', { emissive: '#ff2d2d', emissiveIntensity: 0.8 }), 0, -0.28, 0));
  head.rotation.x = -0.6;
  g.add(head);
  g.userData.dish = head;
  return g;
}

function crystal(rnd) {
  const g = new THREE.Group();
  const cols = ['#7fe7ff', '#c780fa', '#7bf2b0', '#ff9ad5'];
  const c = cols[Math.floor(rnd * cols.length)];
  const m = new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.45, roughness: 0.2, metalness: 0.1, flatShading: true }); // solid, so crystals can be merged
  for (let i = 0; i < 4; i++) {
    const h = 0.3 + ((rnd * 11 + i * 0.29) % 1) * 0.45;
    const cr = mesh(new THREE.OctahedronGeometry(0.12, 0), m, Math.cos(i * 1.7) * 0.12, h / 2, Math.sin(i * 1.7) * 0.12);
    cr.scale.set(0.8, h / 0.24, 0.8);
    cr.rotation.set(Math.cos(i) * 0.3, i, Math.sin(i) * 0.3);
    g.add(cr);
  }
  g.userData.glow = m;
  return g;
}

function alien(rnd) {
  const b = bean(rnd, { color: ['#8ee36b', '#7fe7ff', '#c9a3ff'][Math.floor(rnd * 3)], hat: 'none', scale: 1.2 });
  const stalk = mat('#5fbf45');
  for (const s of [-1, 1]) {
    const a = mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.18, 4), stalk, s * 0.06, 0.58, 0);
    a.rotation.z = -s * 0.3;
    b.children[0].add(a);
    b.children[0].add(mesh(new THREE.SphereGeometry(0.035, 8, 6), mat('#ffe066', { emissive: '#ffd23f', emissiveIntensity: 0.6 }), s * 0.09, 0.67, 0));
  }
  b.userData.alien = true;
  return b;
}

function moonRock(rnd) {
  const g = new THREE.Group();
  const a = mesh(new THREE.DodecahedronGeometry(0.3, 0), mat('#8f86ab'), 0, 0.18, 0);
  a.scale.set(1.2, 0.75, 1);
  a.rotation.set(rnd, rnd * 3, 0);
  g.add(a);
  g.add(mesh(new THREE.DodecahedronGeometry(0.15, 0), mat('#a69dc2'), 0.3, 0.08, 0.1));
  return g;
}


// ---------------------------------------------------------------- blossom garden
const PETALS = ['#ffb7d5', '#ffc9df', '#ff9cc4', '#ffe1ec'];
function blossomTree(rnd) {
  const g = new THREE.Group();
  // a crooked trunk with two branches, crowned with clouds of pink blossom
  const bark = mat('#6b4436');
  const trunk = mesh(new THREE.CylinderGeometry(0.07, 0.12, 0.7, 6), bark, 0, 0.35, 0);
  trunk.rotation.z = (rnd - 0.5) * 0.3;
  g.add(trunk);
  for (const sd of [-1, 1]) {
    const b = mesh(new THREE.CylinderGeometry(0.035, 0.06, 0.45, 5), bark, sd * 0.14, 0.78, 0);
    b.rotation.z = -sd * 0.7;
    g.add(b);
  }
  const blobs = [[0, 1.0, 0, 0.36], [0.3, 0.92, 0.08, 0.28], [-0.3, 0.95, -0.06, 0.27], [0.05, 1.22, -0.1, 0.24], [-0.1, 0.9, 0.25, 0.22]];
  blobs.forEach(([x, y, z, r], i) => g.add(mesh(new THREE.IcosahedronGeometry(r, 1), mat(PETALS[(i + Math.floor(rnd * 4)) % 4], { roughness: 0.9 }), x, y, z)));
  // a few fallen petals on the grass
  for (let i = 0; i < 5; i++) {
    const a = i * 1.3 + rnd * 6, d = 0.25 + (i % 3) * 0.12;
    const pt = mesh(new THREE.CircleGeometry(0.05, 5), mat(PETALS[i % 4]), Math.cos(a) * d, 0.012, Math.sin(a) * d);
    pt.rotation.x = -Math.PI / 2;
    pt.castShadow = false;
    g.add(pt);
  }
  g.userData.sway = 0.5 + rnd;
  return g;
}

function bamboo(rnd) {
  const g = new THREE.Group();
  const greens = ['#6fbf4a', '#86cf5a', '#5aa83f'];
  const n = 3 + Math.floor(rnd * 3);
  for (let i = 0; i < n; i++) {
    const h = 1.0 + ((rnd * 9 + i * 0.41) % 1) * 0.9, x = Math.cos(i * 2.4 + rnd * 6) * 0.2, z = Math.sin(i * 2.4 + rnd * 6) * 0.2;
    const m = mat(greens[i % 3]);
    const segs = Math.round(h / 0.32);
    for (let k = 0; k < segs; k++) {
      g.add(mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.3, 6), m, x, 0.16 + k * 0.32, z));
      g.add(mesh(new THREE.CylinderGeometry(0.058, 0.058, 0.03, 6), mat('#4f8f35'), x, 0.31 + k * 0.32, z)); // joint
    }
    // a couple of leaves at the top
    for (const sd of [-1, 1]) {
      const leaf = mesh(new THREE.ConeGeometry(0.05, 0.32, 3), mat('#4fa83a'), x + sd * 0.1, segs * 0.32, z);
      leaf.rotation.z = sd * 1.1;
      leaf.scale.z = 0.3;
      g.add(leaf);
    }
  }
  g.userData.sway = 0.8 + rnd;
  return g;
}

function lantern(rnd) {
  const g = new THREE.Group();
  // its own glowing material, so each lantern pulses at its own pace
  const lanternGlow = new THREE.MeshStandardMaterial({ color: '#ff4a3d', emissive: '#ff5a2a', emissiveIntensity: 0.55, roughness: 0.5, flatShading: true });
  const wood = mat('#5a3826'), gold = mat('#f2c14e', { metalness: 0.5, roughness: 0.35 });
  // a wooden post with an arm; the round red lantern hangs from it
  g.add(mesh(new THREE.BoxGeometry(0.09, 1.25, 0.09), wood, 0, 0.62, 0));
  g.add(mesh(new THREE.BoxGeometry(0.42, 0.07, 0.07), wood, 0.17, 1.22, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.12, 3), wood, 0.32, 1.13, 0));
  const body = mesh(new THREE.SphereGeometry(0.17, 12, 8), lanternGlow, 0.32, 0.93, 0);
  body.scale.y = 0.85;
  g.add(body);
  g.add(mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.05, 10), gold, 0.32, 1.07, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.05, 10), gold, 0.32, 0.79, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.012, 0.03, 0.14, 5), gold, 0.32, 0.7, 0)); // tassel
  g.rotation.y = rnd * 6.3;
  g.userData.glow = lanternGlow;
  return g;
}

function pavilion(rnd) {
  const g = new THREE.Group();
  const red = mat('#c8372d'), roofM = mat(rnd < 0.5 ? '#2f7a5a' : '#3a5fa8'), stone = mat('#d9d2c3'), gold = mat('#f2c14e', { metalness: 0.5, roughness: 0.35 });
  g.add(mesh(new THREE.CylinderGeometry(0.62, 0.66, 0.12, 6), stone, 0, 0.06, 0));
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    g.add(mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.62, 6), red, Math.cos(a) * 0.48, 0.43, Math.sin(a) * 0.48));
  }
  // a wide hexagonal roof with up-turned tips and a golden finial
  const roof = mesh(new THREE.ConeGeometry(0.85, 0.42, 6), roofM, 0, 0.94, 0);
  g.add(roof);
  g.add(mesh(new THREE.CylinderGeometry(0.86, 0.86, 0.05, 6), roofM, 0, 0.74, 0));
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const tip = mesh(new THREE.ConeGeometry(0.035, 0.12, 4), roofM, Math.cos(a) * 0.87, 0.79, Math.sin(a) * 0.87);
    tip.rotation.set(Math.sin(a) * 0.45, 0, -Math.cos(a) * 0.45); // eaves curl up a little at the corners
    g.add(tip);
  }
  g.add(mesh(new THREE.SphereGeometry(0.07, 8, 6), gold, 0, 1.2, 0));
  g.add(mesh(new THREE.ConeGeometry(0.035, 0.14, 6), gold, 0, 1.3, 0));
  return g;
}

/** A small round koi pond with stepping stones; two koi circle slowly. */
function koiPond(rnd) {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(0.8, 0.84, 0.05, 16), mat('#a9a197'), 0, 0.025, 0));
  const water = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.68, 0.05, 20), new THREE.MeshStandardMaterial({ color: '#3d9fc4', roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.88 }));
  water.position.y = 0.045;
  water.receiveShadow = true;
  g.add(water);
  const fishes = new THREE.Group();
  fishes.position.y = 0.06;
  g.add(fishes);
  for (let i = 0; i < 2; i++) {
    const k = new THREE.Group();
    const col = i ? '#ffffff' : '#ff7a2f';
    const b = mesh(new THREE.SphereGeometry(0.07, 8, 6), mat(col), 0, 0, 0);
    b.scale.set(2, 0.6, 1);
    const spot = mesh(new THREE.SphereGeometry(0.04, 6, 5), mat(i ? '#ff5a2a' : '#ffffff'), 0.03, 0.025, 0);
    spot.scale.set(1.4, 0.4, 1);
    const tail = mesh(new THREE.ConeGeometry(0.05, 0.1, 4), mat(col), -0.17, 0, 0);
    tail.rotation.z = Math.PI / 2;
    tail.scale.z = 0.3;
    k.add(b, spot, tail);
    k.position.set(0.38, 0, 0);
    k.rotation.y = -Math.PI / 2;
    const arm = new THREE.Group();
    arm.rotation.y = i * Math.PI + rnd * 6;
    arm.add(k);
    fishes.add(arm);
  }
  for (let i = 0; i < 3; i++) {
    const pad = mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.01, 8, 1, false, 0, Math.PI * 1.7), mat('#4caf50'), Math.cos(i * 2.1 + rnd) * 0.48, 0.075, Math.sin(i * 2.1 + rnd) * 0.48);
    g.add(pad);
  }
  g.userData.koi = fishes;
  g.userData.water = water;
  return g;
}

// ---------------------------------------------------------------- toy town
const TOY = ['#ff5a5f', '#ffb400', '#2fb36b', '#3a86ff', '#9b5de5', '#ff7ac6'];
const toyMat = (c) => mat(c, { roughness: 0.45 }); // shiny painted wood and plastic
// The board scales scenery itself, so toys are made bigger inside a wrapper (keeping their userData).
const bigger = (k, make) => (rnd) => { const inner = make(rnd); inner.scale.setScalar(k); const o = new THREE.Group(); o.add(inner); o.userData = inner.userData; return o; };
function toyBlocks(rnd) {
  // a little tower of building blocks, each a different colour, a bit wonky
  const g = new THREE.Group();
  const n = 2 + Math.floor(rnd * 3);
  let y = 0;
  for (let i = 0; i < n; i++) {
    const s = 0.42 - i * 0.05;
    const b = mesh(new THREE.BoxGeometry(s, s, s), toyMat(TOY[(Math.floor(rnd * 97) + i) % TOY.length]), (i % 2 ? 0.04 : -0.03), y + s / 2, 0);
    b.rotation.y = (i * 0.6 + rnd) % 1.2 - 0.6;
    g.add(b);
    y += s;
  }
  if (rnd > 0.5) g.add(mesh(new THREE.ConeGeometry(0.2, 0.24, 4), toyMat(TOY[(Math.floor(rnd * 13) + 2) % TOY.length]), 0, y + 0.12, 0)); // a roof block on top
  return g;
}
function teddy(rnd) {
  const g = new THREE.Group();
  const fur = mat(['#b07a4f', '#c99a6b', '#8d5a3b'][Math.floor(rnd * 3)]), snout = mat('#f0d9b5'), dark = mat('#2a1d18');
  const body = mesh(new THREE.SphereGeometry(0.26, 12, 9), fur, 0, 0.3, 0); body.scale.set(1, 1.1, 0.9); g.add(body);
  g.add(mesh(new THREE.SphereGeometry(0.16, 10, 8), snout, 0, 0.3, 0.16)); // tummy
  g.add(mesh(new THREE.SphereGeometry(0.2, 12, 9), fur, 0, 0.7, 0)); // head
  for (const s of [-1, 1]) {
    g.add(mesh(new THREE.SphereGeometry(0.08, 8, 6), fur, s * 0.15, 0.86, 0));             // ears
    g.add(mesh(new THREE.SphereGeometry(0.035, 6, 5), dark, s * 0.07, 0.74, 0.17));         // eyes
    const arm = mesh(new THREE.SphereGeometry(0.09, 8, 6), fur, s * 0.27, 0.36, 0.05); arm.scale.set(0.8, 1.5, 0.8); arm.rotation.z = s * 0.5; g.add(arm);
    g.add(mesh(new THREE.SphereGeometry(0.1, 8, 6), fur, s * 0.14, 0.08, 0.1));             // feet
  }
  g.add(mesh(new THREE.SphereGeometry(0.08, 8, 6), snout, 0, 0.66, 0.17));
  g.add(mesh(new THREE.SphereGeometry(0.03, 6, 5), dark, 0, 0.69, 0.24)); // nose
  const bow = mesh(new THREE.TorusGeometry(0.06, 0.025, 5, 10), mat('#ff5a7a'), 0, 0.53, 0.15); g.add(bow);
  g.rotation.y = rnd * 6.3;
  return g;
}
function spinTop(rnd) {
  // a spinning top that twirls on its point
  const g = new THREE.Group();
  const top = new THREE.Group();
  const c1 = TOY[Math.floor(rnd * TOY.length)], c2 = TOY[(Math.floor(rnd * TOY.length) + 3) % TOY.length];
  top.add(mesh(new THREE.ConeGeometry(0.26, 0.32, 12), toyMat(c1), 0, 0.17, 0).rotateX(Math.PI));
  top.add(mesh(new THREE.CylinderGeometry(0.27, 0.27, 0.07, 14), toyMat(c2), 0, 0.35, 0));
  top.add(mesh(new THREE.ConeGeometry(0.22, 0.14, 12), toyMat(c1), 0, 0.45, 0));
  top.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.18, 6), mat('#6b4a2f'), 0, 0.58, 0));
  top.rotation.z = 0.08;
  g.add(top);
  g.userData.twirl = top;
  return g;
}
function balloon(rnd) {
  const g = new THREE.Group();
  const ball = new THREE.Group();
  const col = TOY[Math.floor(rnd * TOY.length)];
  const b = mesh(new THREE.SphereGeometry(0.22, 14, 10), mat(col, { roughness: 0.25 }), 0, 0, 0); b.scale.y = 1.2; ball.add(b);
  ball.add(mesh(new THREE.ConeGeometry(0.04, 0.07, 6), mat(col), 0, -0.28, 0).rotateX(Math.PI)); // knot
  ball.add(mesh(new THREE.CylinderGeometry(0.006, 0.006, 1.0, 3), mat('#ffffff'), 0, -0.8, 0));  // string
  ball.position.y = 1.35;
  g.add(ball);
  g.add(mesh(new THREE.BoxGeometry(0.12, 0.06, 0.12), mat('#7a6a5a'), 0, 0.03, 0)); // the little weight it's tied to
  g.userData.float = ball;
  return g;
}
function duckPond(rnd) {
  // a paddling pool with a rubber duck going round
  const g = new THREE.Group();
  g.add(mesh(new THREE.TorusGeometry(0.72, 0.12, 8, 20), mat('#ff7ac6', { roughness: 0.4 }), 0, 0.1, 0).rotateX(Math.PI / 2));
  const water = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 0.05, 20), new THREE.MeshStandardMaterial({ color: '#5ec8f2', roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.9 }));
  water.position.y = 0.08;
  water.receiveShadow = true;
  g.add(water);
  const ring = new THREE.Group();
  ring.position.y = 0.11;
  const duck = new THREE.Group();
  const yel = mat('#ffd23f', { roughness: 0.35 });
  const body = mesh(new THREE.SphereGeometry(0.11, 10, 8), yel, 0, 0.04, 0); body.scale.set(1.3, 0.8, 1); duck.add(body);
  duck.add(mesh(new THREE.SphereGeometry(0.07, 8, 6), yel, 0.09, 0.14, 0));
  duck.add(mesh(new THREE.ConeGeometry(0.03, 0.07, 5), mat('#ff8a2a'), 0.17, 0.13, 0).rotateZ(-Math.PI / 2));
  duck.add(mesh(new THREE.SphereGeometry(0.015, 5, 4), mat('#2a1d18'), 0.12, 0.17, 0.05));
  duck.position.set(0, 0, 0.4);
  ring.add(duck);
  ring.rotation.y = rnd * 6.3;
  g.add(ring);
  g.userData.koi = ring; // goes round like the koi
  g.userData.water = water;
  return g;
}


// Dino Valley: ferns, little cycad palms and nests of spotted dinosaur eggs.
function fern(rnd) {
  // fronds arching out from the middle
  const g = new THREE.Group();
  const greens = ['#3f9a3a', '#4fb046', '#5fc050'];
  const n = 6 + Math.floor(rnd * 3);
  for (let i = 0; i < n; i++) {
    const f = mesh(new THREE.ConeGeometry(0.07, 0.62, 4), mat(greens[i % 3]), 0, 0, 0);
    f.geometry = f.geometry.clone().translate(0, 0.31, 0);
    f.rotation.set(0.95 + (i % 2) * 0.2, (i / n) * Math.PI * 2 + rnd, 0, 'YXZ');
    f.position.y = 0.04;
    g.add(f);
  }
  return g;
}
function cycad(rnd) {
  // a short, fat scaly trunk with a crown of stiff feathery leaves
  const g = new THREE.Group();
  const h = 0.45 + rnd * 0.3;
  g.add(mesh(new THREE.CylinderGeometry(0.14, 0.2, h, 7), mat('#8a6a42'), 0, h / 2, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.06, 7), mat('#6f5434'), 0, h * 0.5, 0));
  for (let i = 0; i < 7; i++) {
    const leaf = mesh(new THREE.BoxGeometry(0.06, 0.02, 0.62), mat(i % 2 ? '#2f8a3a' : '#3fa048'), 0, 0, 0);
    leaf.geometry = leaf.geometry.clone().translate(0, 0, 0.31);
    leaf.position.y = h;
    leaf.rotation.set(-0.55, (i / 7) * Math.PI * 2 + rnd, 0, 'YXZ');
    g.add(leaf);
  }
  return g;
}
function dinoEgg(rnd) {
  // a nest of straw with two or three big spotted eggs
  const g = new THREE.Group();
  g.add(mesh(new THREE.TorusGeometry(0.26, 0.09, 6, 12).rotateX(Math.PI / 2), mat('#c9a35a'), 0, 0.08, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.24, 0.2, 0.06, 12), mat('#a8823f'), 0, 0.03, 0));
  const shells = ['#f4ecd6', '#dff0d0', '#e8e0f4'], spots = ['#8fbf6a', '#c08a5a', '#8a7ac0'];
  const n = 2 + (rnd > 0.5 ? 1 : 0);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rnd * 3, c = Math.floor(rnd * 3 + i) % 3;
    const egg = mesh(new THREE.SphereGeometry(0.13, 10, 8), mat(shells[c]), Math.cos(a) * 0.1, 0.17, Math.sin(a) * 0.1);
    egg.scale.set(1, 1.35, 1);
    g.add(egg);
    for (let k = 0; k < 3; k++) {
      const b = (k / 3) * Math.PI * 2 + i;
      g.add(mesh(new THREE.SphereGeometry(0.03, 6, 4), mat(spots[c]), Math.cos(a) * 0.1 + Math.cos(b) * 0.12, 0.2 + (k - 1) * 0.04, Math.sin(a) * 0.1 + Math.sin(b) * 0.12));
    }
  }
  return g;
}

export const EXTRA_SCENERY = { fern, cycad, dinoEgg: bigger(1.3, dinoEgg), toyBlocks: bigger(1.35, toyBlocks), teddy: bigger(1.45, teddy), spinTop: bigger(1.4, spinTop), balloon: bigger(1.2, balloon), duckPond, blossomTree, bamboo, lantern, pavilion, koiPond, seaweed, coral, shell, starfish, chest, anchor, crater, rocket, dish, crystal, alien, moonRock, fishy: (r) => { const g = new THREE.Group(); const f = fish(r, 0.9); f.position.y = 0.5; g.add(f); g.userData.hover = f; return g; } };

/** Per-object animation for the new scenery, or null. */
export function extraAnimator(obj, seed) {
  if (obj.userData.animate) return obj.userData.animate; // the newer kinds bring their own (scenery3.js)
  if (obj.userData.kelp) {
    const blades = obj.children;
    return (t) => {
      blades.forEach((bl, i) => {
        let s = bl, k = 0;
        while (s) { s.rotation.z = Math.sin(t * 1.4 + seed + i + k * 0.6) * 0.18; s.rotation.x = Math.cos(t * 1.1 + seed + i) * 0.08; s = s.children.find((c) => c.isGroup); k++; }
      });
    };
  }
  if (obj.userData.hover) {
    const f = obj.userData.hover;
    return (t) => { f.position.y = 0.5 + Math.sin(t * 1.6 + seed) * 0.12; f.rotation.y = Math.sin(t * 0.4 + seed) * 1.2; f.userData.tail.rotation.y = Math.sin(t * 10 + seed) * 0.5; };
  }
  if (obj.userData.flame) {
    const fl = obj.userData.flame;
    return (t) => { fl.scale.set(1, 0.8 + Math.sin(t * 25 + seed) * 0.25, 1); };
  }
  if (obj.userData.dish) {
    const d = obj.userData.dish;
    return (t) => { d.rotation.y = Math.sin(t * 0.5 + seed) * 1.2; };
  }
  if (obj.userData.koi) {
    const k = obj.userData.koi;
    return (t) => { k.rotation.y = t * 0.7 + seed; };
  }
  if (obj.userData.twirl) {
    const tp = obj.userData.twirl;
    return (t) => { tp.rotation.y = t * 5 + seed; tp.rotation.z = 0.06 + Math.sin(t * 1.3 + seed) * 0.04; };
  }
  if (obj.userData.float) {
    const b = obj.userData.float;
    return (t) => { b.position.y = 1.35 + Math.sin(t * 1.2 + seed) * 0.08; b.rotation.z = Math.sin(t * 0.8 + seed) * 0.1; };
  }
  if (obj.userData.glow) {
    const m = obj.userData.glow;
    return (t) => { m.emissiveIntensity = 0.35 + Math.sin(t * 2 + seed) * 0.2; };
  }
  if (obj.userData.alien) return (t, dt) => obj.userData.anim(t, dt, 'wave');
  return null;
}

// ---------------------------------------------------------------- background extras
function planetTexture(cols) {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 128;
  const ctx = c.getContext('2d');
  for (let y = 0; y < 128; y += 8) { ctx.fillStyle = cols[(y / 8 + (y % 24 ? 0 : 1)) % cols.length]; ctx.fillRect(0, y, 64, 8 + (y % 16)); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Things that float around the board in the special worlds. Returns animators. */
export function worldExtras(kind, scene, root, rnd, R0, Q) {
  const anims = [];
  if (kind === 'reef') {
    // a few fish swimming in loops around the island
    for (let i = 0; i < (Q.name === 'low' ? 3 : 6); i++) {
      const f = fish(rnd(), 1.4 + rnd());
      scene.add(f);
      const r = R0 + 1.5 + rnd() * 5, y = 2.5 + rnd() * 4, sp = (0.12 + rnd() * 0.12) * (i % 2 ? 1 : -1), a0 = rnd() * 6.3;
      anims.push((t) => {
        const a = a0 + t * sp;
        f.position.set(Math.sin(a) * r, y + Math.sin(t * 1.3 + i) * 0.4, Math.cos(a) * r);
        f.rotation.y = a + (sp > 0 ? 0 : Math.PI);
        f.userData.tail.rotation.y = Math.sin(t * 12 + i) * 0.5;
      });
    }
    // rising bubbles
    const n = Math.round(60 * Q.particles);
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(n * 3), spd = new Float32Array(n);
    for (let i = 0; i < n; i++) { pos[i * 3] = (rnd() - 0.5) * R0 * 2.4; pos[i * 3 + 1] = rnd() * 14 - 3; pos[i * 3 + 2] = (rnd() - 0.5) * R0 * 2.4; spd[i] = 0.6 + rnd() * 1.2; }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color: '#e8fdff', size: 0.28, transparent: true, opacity: 0.7, depthWrite: false, map: bubbleTexture() }));
    scene.add(pts);
    anims.push((t, dt) => {
      for (let i = 0; i < n; i++) {
        pos[i * 3 + 1] += spd[i] * dt;
        pos[i * 3] += Math.sin(t * 2 + i) * dt * 0.1;
        if (pos[i * 3 + 1] > 12) pos[i * 3 + 1] = -3;
      }
      geo.attributes.position.needsUpdate = true;
    });
    // light from above: sunbeams and caustics on the sand
    if (Q.name !== 'low') {
      const beams = new THREE.Group();
      const bm = new THREE.MeshBasicMaterial({ color: '#e8fdff', transparent: true, opacity: 0.08, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false, vertexColors: true });
      for (let i = 0; i < 5; i++) {
        // bright along the middle and fading out to every edge (they were hard-edged stripes)
        const g = new THREE.PlaneGeometry(2.4 + rnd() * 3, 40, 4, 4), uv = g.attributes.uv, col = [];
        for (let k = 0; k < uv.count; k++) { const c = 1.5 * Math.sin(uv.getX(k) * Math.PI) ** 2 * Math.sin(uv.getY(k) * Math.PI); col.push(c, c, c); }
        g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
        const b = new THREE.Mesh(g, bm);
        b.position.set((rnd() - 0.5) * R0 * 2.5, 10, (rnd() - 0.6) * R0 * 2.5);
        b.rotation.set(0.25, rnd() * 3, 0.2);
        beams.add(b);
      }
      scene.add(beams);
      anims.push((t) => { bm.opacity = 0.06 + Math.sin(t * 0.7) * 0.025; });
      root.add(caustics(R0));
    }
  } else if (kind === 'space') {
    // a ringed planet and a moon in the distance
    const planet = new THREE.Mesh(new THREE.SphereGeometry(9, 32, 16), new THREE.MeshStandardMaterial({ map: planetTexture(['#ff9f6b', '#ffd27a', '#f0a868', '#ffe0b0']), roughness: 0.9 }));
    planet.position.set(-R0 - 30, -18, -R0 - 40);
    const ring = new THREE.Mesh(new THREE.RingGeometry(12, 17, 48), new THREE.MeshBasicMaterial({ color: '#ffe7c4', transparent: true, opacity: 0.55, side: THREE.DoubleSide, fog: false }));
    ring.rotation.x = 1.2;
    planet.add(ring);
    planet.material.fog = false;
    scene.add(planet);
    const moon = new THREE.Mesh(new THREE.IcosahedronGeometry(3.5, 2), new THREE.MeshStandardMaterial({ color: '#d9d4ea', flatShading: true, roughness: 1, fog: false }));
    moon.position.set(R0 + 26, -8, -R0 - 22);
    scene.add(moon);
    anims.push((t) => { planet.rotation.y = t * 0.03; moon.rotation.y = t * 0.08; moon.position.y = -8 + Math.sin(t * 0.3) * 0.8; });
    // a little UFO wobbling around
    const ufo = new THREE.Group();
    ufo.add(mesh(new THREE.SphereGeometry(0.9, 16, 8), mat('#c9d1e6', { metalness: 0.6, roughness: 0.3, flatShading: false })).translateY(0));
    ufo.children[0].scale.set(1.6, 0.35, 1.6);
    const dome = mesh(new THREE.SphereGeometry(0.55, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#7fe7ff', transparent: true, opacity: 0.6, roughness: 0.1 }), 0, 0.15, 0);
    ufo.add(dome);
    const pilot = bean(0.6, { color: '#8ee36b', hat: 'none', scale: 1.1 });
    pilot.position.y = -0.05;
    ufo.add(pilot);
    const lights = [];
    for (let i = 0; i < 6; i++) { const l = mesh(new THREE.SphereGeometry(0.1, 6, 4), new THREE.MeshBasicMaterial({ color: '#ffe066' }), Math.cos(i) * 1.25, -0.12, Math.sin(i) * 1.25); ufo.add(l); lights.push(l); }
    ufo.scale.setScalar(0.7);
    scene.add(ufo);
    anims.push((t, dt) => {
      const a = t * 0.18;
      ufo.position.set(Math.sin(a) * (R0 + 12), 9 + Math.sin(t * 1.2) * 0.6, Math.cos(a) * (R0 + 12) - 6);
      ufo.rotation.z = Math.sin(t * 1.7) * 0.12;
      lights.forEach((l, i) => l.material.color.set((Math.floor(t * 4) + i) % 2 ? '#ffe066' : '#ff6fb5'));
      pilot.userData.anim(t, dt, 'wave');
    });
    // a shooting star every few seconds
    const trail = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.15, 6, 6), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, fog: false }));
    scene.add(trail);
    let next = 2, tt = -1, from = new THREE.Vector3(), dir = new THREE.Vector3();
    anims.push((t, dt) => {
      if (tt < 0 && t > next) { tt = 0; from.set((rnd() - 0.5) * 80, 10 + rnd() * 10, -R0 - 30 - rnd() * 20); dir.set(rnd() < 0.5 ? 1 : -1, -0.35, 0.2).normalize(); trail.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir); }
      if (tt >= 0) {
        tt += dt;
        trail.position.copy(from).addScaledVector(dir, tt * 40);
        trail.material.opacity = Math.sin(Math.min(1, tt / 0.9) * Math.PI) * 0.9;
        if (tt > 0.9) { tt = -1; next = t + 3 + rnd() * 5; trail.material.opacity = 0; }
      }
    });
  }
  if (kind === 'garden') anims.push(...drift('petals', root, rnd, R0, Q));
  return anims;
}

// Things that drift through the air over the board, one draw call each (THREE.Points).
const DRIFT = {
  petals: { n: 60, color: '#ffd0e2', size: 1.0, fall: [0.35, 0.75], sway: 0.35, wind: 0.12, tex: () => petalTexture() },
  leaves: { n: 36, color: '#ff9a3c', size: 1.25, fall: [0.45, 0.9], sway: 0.6, wind: 0.2, tex: () => leafTexture() },
  snow:   { n: 90, color: '#ffffff', size: 0.75, fall: [0.5, 0.9], sway: 0.2, wind: 0.05, tex: () => dotTexture() },
  embers: { n: 45, color: '#ff5a14', size: 0.6, fall: [-0.9, -0.5], sway: 0.3, wind: 0, tex: () => dotTexture(), glow: true },
  soap:   { n: 28, color: '#f4fbff', size: 1.25, fall: [-0.45, -0.25], sway: 0.45, wind: 0.04, tex: () => bubbleTexture() }, // Toy Town: soap bubbles floating up
  sprinkles: { n: 60, colors: ['#ff5a8a', '#ffd23f', '#5ec8f2', '#7ee081', '#b388ff', '#ffffff'], size: 0.8, fall: [0.4, 0.75], sway: 0.25, wind: 0.04, tex: () => dotTexture() }, // Candy Land
  dust:   { n: 50, color: '#e8c48c', size: 0.8, fall: [0.03, 0.1], sway: 0.12, wind: 0.85, top: 2.6, tex: () => dotTexture() }, // Sunny Canyon: sand blowing across
};
/** Petals, leaves, snowflakes (falling) or embers and soap bubbles (rising) drifting about over the board. Returns animators. */
export function drift(kind, root, rnd, R0, Q) {
  if (kind === 'mist') return mist(root, rnd, R0, Q);
  const D = DRIFT[kind];
  if (!D) return [];
  const n = Math.round(D.n * Q.particles);
  const pos = new Float32Array(n * 3), seed = [];
  const span = R0 * 2.2, top = D.top || 8;
  for (let i = 0; i < n; i++) {
    pos[i * 3] = (rnd() - 0.5) * span; pos[i * 3 + 1] = rnd() * top; pos[i * 3 + 2] = (rnd() - 0.5) * span;
    seed.push(rnd() * 6.3, D.fall[0] + rnd() * (D.fall[1] - D.fall[0]));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  if (D.colors) { // one colour per flake (sprinkles)
    const c = new THREE.Color(), col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.set(D.colors[i % D.colors.length]).toArray(col, i * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  const pm = new THREE.PointsMaterial({ color: D.colors ? '#ffffff' : D.color, vertexColors: !!D.colors, size: D.size, map: D.tex(), transparent: true, depthWrite: false, alphaTest: 0.05, ...(D.glow ? { alphaTest: 0 } : {}) });
  const pts = new THREE.Points(geo, pm);
  pts.frustumCulled = false;
  root.add(pts);
  return [(t, dt) => {
    for (let i = 0; i < n; i++) {
      let y = pos[i * 3 + 1] - dt * seed[i * 2 + 1];
      if (y < 0.05) y = top + rnd(); // fell to the ground: start again at the top
      if (y > top + 1) y = 0.1 + rnd() * 0.3; // an ember rose out of sight: start again low down
      pos[i * 3 + 1] = y;
      pos[i * 3] += Math.sin(t * 0.9 + seed[i * 2]) * dt * D.sway + dt * D.wind;
      pos[i * 3 + 2] += Math.cos(t * 0.7 + seed[i * 2]) * dt * D.sway * 0.7;
      if (pos[i * 3] > span / 2) pos[i * 3] -= span;
    }
    geo.attributes.position.needsUpdate = true;
    if (D.glow) pm.opacity = 0.75 + Math.sin(t * 5) * 0.2;
  }];
}

/**
 * Misty Mountains: soft sheets of mist drifting slowly across, low over the board. Flat planes
 * (seen from the steep camera they read as banks of fog), all in one instanced mesh; faint enough
 * that the track stays easy to read.
 */
function mist(root, rnd, R0, Q) {
  const n = Q.name === 'high' ? 9 : 6;
  const span = R0 * 2.6;
  const im = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: mistTexture(), color: '#f4f7ff', transparent: true, opacity: 0.6, depthWrite: false, fog: false }), n);
  im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  im.frustumCulled = false;
  im.renderOrder = 3; // over the board and its scenery
  root.add(im);
  const puffs = Array.from({ length: n }, (_, i) => ({ x: (i / n - 0.5) * span + rnd() * 2, z: (rnd() - 0.5) * span * 0.8, y: 1.3 + rnd() * 0.9, w: 6 + rnd() * 5, d: 3 + rnd() * 2.5, sp: 0.25 + rnd() * 0.2, rot: rnd() * 0.6 - 0.3, ph: rnd() * 6.3 }));
  const dummy = new THREE.Object3D();
  return [(t, dt) => {
    puffs.forEach((p, i) => {
      p.x += dt * p.sp;
      if (p.x > span / 2 + p.w / 2) p.x -= span + p.w;
      dummy.position.set(p.x, p.y + Math.sin(t * 0.3 + p.ph) * 0.15, p.z + Math.sin(t * 0.12 + p.ph) * 0.6);
      dummy.rotation.set(0, p.rot, 0);
      dummy.scale.set(p.w * (1 + Math.sin(t * 0.2 + p.ph) * 0.08), 1, p.d);
      dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
    });
    im.instanceMatrix.needsUpdate = true;
  }];
}
let mistTex = null;
function mistTexture() {
  if (mistTex) return mistTex;
  const c = document.createElement('canvas');
  c.width = 128; c.height = 64;
  const ctx = c.getContext('2d');
  // a few overlapping soft blobs, so a sheet of mist is lumpy rather than a plain oval
  for (const [x, y, r] of [[40, 34, 26], [64, 28, 30], [90, 36, 24], [58, 40, 22]]) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(255,255,255,0.75)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 64);
  }
  mistTex = shared(new THREE.CanvasTexture(c));
  return mistTex;
}

let leafTex = null;
function leafTexture() {
  if (leafTex) return leafTex;
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.ellipse(16, 16, 12, 7, -0.7, 0, 7); ctx.fill();
  ctx.strokeStyle = 'rgba(150,60,20,0.6)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(8, 24); ctx.lineTo(24, 8); ctx.stroke();
  leafTex = shared(new THREE.CanvasTexture(c));
  leafTex.colorSpace = THREE.SRGBColorSpace;
  return leafTex;
}
let dotTex = null;
function dotTexture() {
  if (dotTex) return dotTex;
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 15);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.55, 'rgba(255,255,255,0.9)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 32, 32);
  dotTex = shared(new THREE.CanvasTexture(c));
  return dotTex;
}

let petalTex = null;
function petalTexture() {
  if (petalTex) return petalTex;
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.ellipse(16, 16, 13, 8, 0.6, 0, 7); ctx.fill();
  ctx.fillStyle = 'rgba(255,120,170,0.55)';
  ctx.beginPath(); ctx.ellipse(13, 18, 5, 3, 0.6, 0, 7); ctx.fill();
  petalTex = shared(new THREE.CanvasTexture(c));
  petalTex.colorSpace = THREE.SRGBColorSpace;
  return petalTex;
}

let bubbleTex = null;
function bubbleTexture() {
  if (bubbleTex) return bubbleTex;
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const ctx = c.getContext('2d');
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(16, 16, 12, 0, 7); ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.fill();
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(11, 11, 3, 0, 7); ctx.fill();
  bubbleTex = shared(new THREE.CanvasTexture(c));
  return bubbleTex;
}

/** Wobbly bright light patterns on the sea floor. */
function caustics(R0) {
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: fxTime },
    vertexShader: 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */`
      uniform float uTime; varying vec2 vP;
      void main() {
        vec2 p = vP * 0.9;
        float t = uTime * 0.6;
        float c = 0.0;
        for (int i = 0; i < 3; i++) {
          float fi = float(i);
          p += vec2(sin(p.y * 1.3 + t + fi), cos(p.x * 1.1 - t * 0.8 + fi * 1.7)) * 0.45;
          c += abs(sin(p.x + p.y * 0.7 + t));
        }
        c = pow(1.0 - c / 3.0, 7.0) * 1.6;
        gl_FragColor = vec4(vec3(0.75, 0.97, 1.0) * c * 0.16, 1.0);
      }`,
  });
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(R0 * 2, R0 * 2), m);
  plane.rotation.x = -Math.PI / 2;
  plane.position.y = 0.012;
  plane.renderOrder = 2;
  plane.raycast = () => {};
  return plane;
}
