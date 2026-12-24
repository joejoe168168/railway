// Harbour City and Spooky Hollow: their scenery (EXTRA_SCENERY3, used by makeScenery in models.js) and everything in
// them that moves (critters3, called by critters.js): the sea with its ferry and junk boats, the skyline, a double-deck
// tram; ghosts and bats.
//
// Still scenery uses few colours, because the board merges it into one mesh per material. Things that move are painted:
// one mesh with a colour per corner.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { fxTime, shared } from './fx.js';

const cache = new Map();
const mat = (color, o = {}) => {
  const k = color + JSON.stringify(o);
  if (!cache.has(k)) cache.set(k, shared(new THREE.MeshStandardMaterial({ color, roughness: 0.8, flatShading: true, ...o })));
  return cache.get(k);
};
/** Glows in its own colour by day and by night (at night the board turns dimmer glows into yellow windows). */
const neon = (color, dark = 0.45) => mat('#' + new THREE.Color(color).multiplyScalar(dark).getHexString(), { emissive: color, emissiveIntensity: 1.35 });
const glowing = (color, k = 0.3) => mat(color, { emissive: '#' + new THREE.Color(color).multiplyScalar(k).getHexString(), emissiveIntensity: 1.35, roughness: 0.5 });
function mesh(geo, m, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const o = new THREE.Mesh(geo, m);
  o.position.set(x, y, z);
  o.rotation.set(rx, ry, rz);
  o.castShadow = o.receiveShadow = true;
  return o;
}
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (r0, r1, h, n = 8) => new THREE.CylinderGeometry(r0, r1, h, n);
const ball = (r, a = 10, b = 7) => new THREE.SphereGeometry(r, a, b);
const cone = (r, h, n = 6) => new THREE.ConeGeometry(r, h, n);

/** One vertex-coloured geometry from parts: [geometry, colour, x, y, z, rx, ry, rz]. */
function paint(parts) {
  const eu = new THREE.Euler(), q = new THREE.Quaternion(), m = new THREE.Matrix4(), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), c = new THREE.Color();
  const geos = parts.map(([g, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0]) => {
    g = g.index ? g.toNonIndexed() : g.clone();
    g.applyMatrix4(m.compose(p.set(x, y, z), q.setFromEuler(eu.set(rx, ry, rz)), one));
    const n = g.attributes.position.count, col = new Float32Array(n * 3);
    c.set(color);
    for (let i = 0; i < n; i++) c.toArray(col, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.deleteAttribute('uv');
    return g;
  });
  const out = mergeGeometries(geos);
  for (const g of geos) g.dispose();
  return out;
}
/** For painted things that move: they also glow a little (k) in their own colours, so they can be seen at night. */
function paintMat(k, o = {}) {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, ...o });
  m.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `totalEmissiveRadiance += diffuseColor.rgb * ${k.toFixed(3)};`); };
  m.customProgramCacheKey = () => 'self-lit' + k.toFixed(3);
  return m;
}
/** Window glass on the boats and the tram: at night far brighter than white, so paintMat's glow lights it up. */
const glassOf = (night) => (night >= 0.5 ? new THREE.Color('#ffd98a').multiplyScalar(night === 1 ? 3 : 1.6) : null);
const pick = (list, r) => list[Math.floor(r * 0.9999 * list.length)];
const frac = (v) => v - Math.floor(v);

// ---------------------------------------------------------------- Harbour City
const WALL = ['#ff9b85', '#ffd166', '#7fd6c2', '#8ec5f0', '#f7a8c4', '#fff1d6'];
const NEON = ['#ff3d8b', '#2ee6d6', '#ffd23f', '#a76bff'];
const lit = () => mat('#fff0b8', { emissive: '#ffc65a', emissiveIntensity: 0.35 }); // windows: they light up at night
const pane = () => mat('#9fdcf5', { emissive: '#ffd27a', emissiveIntensity: 0.12 });
const slate = () => mat('#46516a');
const red = () => mat('#e4483f');
const white = () => mat('#fffaf0');
const wood = () => mat('#8a5a3a');

/** A tall, thin block of flats: two or three coloured boxes stacked a little out of line, like toy bricks. */
function hkTower(rnd) {
  const g = new THREE.Group();
  const n = 3 + (rnd > 0.55 ? 1 : 0), c0 = Math.floor(rnd * 97);
  g.add(mesh(box(1.06, 0.16, 1.06), slate(), 0, 0.08, 0));
  let y = 0.16;
  for (let i = 0; i < n; i++) {
    const w = 0.92 - i * 0.09, h = 0.78 - i * 0.05, x = (frac(rnd * 13 + i * 0.37) - 0.5) * 0.14, z = (frac(rnd * 29 + i * 0.61) - 0.5) * 0.14;
    g.add(mesh(box(w, h, w), mat(WALL[(c0 + i * 2) % WALL.length]), x, y + h / 2, z));
    g.add(mesh(box(w + 0.07, 0.05, w + 0.07), white(), x, y + h, z)); // a ledge between the blocks
    for (let f = 0; f < 2; f++) for (let s = 0; s < 4; s++) {
      // two windows a floor on every side, some with the light on
      const a = (s * Math.PI) / 2, on = frac(rnd * 41 + i * 0.7 + f * 0.31 + s * 0.23) > 0.45;
      for (const k of [-1, 1]) g.add(mesh(box(w * 0.3, h * 0.24, 0.03), on ? lit() : pane(), x + Math.sin(a) * w / 2 + Math.cos(a) * k * w * 0.22, y + h * (0.28 + f * 0.42), z + Math.cos(a) * w / 2 - Math.sin(a) * k * w * 0.22, 0, a, 0));
    }
    y += h;
  }
  // on the roof: a water tank, or a mast with a light
  if (rnd < 0.5) { g.add(mesh(cyl(0.15, 0.15, 0.24, 8), slate(), 0.05, y + 0.14, 0)); g.add(mesh(cone(0.18, 0.12, 8), red(), 0.05, y + 0.32, 0)); }
  else { g.add(mesh(cyl(0.02, 0.03, 0.5, 5), slate(), 0, y + 0.25, 0)); g.add(mesh(ball(0.05, 8, 6), neon('#ff3d3d'), 0, y + 0.52, 0)); }
  if (rnd > 0.35) bladeSign(g, 0.56, 1.1, 0.3, rnd);
  return g;
}

/** A neon blade sign: a tall dark board with a glowing frame and simple glowing pictures. */
function bladeSign(g, x, y, z, rnd, h = 0.95) {
  const c = pick(NEON, frac(rnd * 17)), c2 = pick(NEON, frac(rnd * 17 + 0.3));
  g.add(mesh(box(0.34, h, 0.07), slate(), x, y, z));
  for (const s of [-1, 1]) { g.add(mesh(box(0.035, h, 0.1), neon(c), x + s * 0.17, y, z)); g.add(mesh(box(0.37, 0.035, 0.1), neon(c), x, y + (s * h) / 2, z)); }
  const at = (k) => y + h * (0.5 - k);
  const kind = Math.floor(frac(rnd * 23) * 3);
  // a star, a bowl of noodles or a fish at the top, then writing-like strokes
  if (kind === 0) for (let i = 0; i < 3; i++) g.add(mesh(box(0.2, 0.04, 0.1), neon(c2), x, at(0.2), z, 0, 0, (i * Math.PI) / 3));
  else if (kind === 1) { g.add(mesh(cyl(0.11, 0.05, 0.1, 10), neon(c2), x, at(0.22), z)); g.add(mesh(box(0.02, 0.18, 0.02), neon('#ffffff'), x + 0.05, at(0.12), z + 0.03, 0, 0, -0.5)); }
  else { g.add(mesh(ball(0.09, 8, 6), neon(c2), x - 0.02, at(0.2), z)); g.add(mesh(cone(0.07, 0.1, 4), neon(c2), x + 0.1, at(0.2), z, 0, 0, Math.PI / 2)); }
  for (let i = 0; i < 3; i++) {
    const yy = at(0.48 + i * 0.17);
    g.add(mesh(box(0.19, 0.03, 0.1), neon(i % 2 ? c2 : '#ffffff'), x, yy, z));
    g.add(mesh(box(0.03, 0.11, 0.1), neon(i % 2 ? c2 : '#ffffff'), x + (i % 2 ? 0.05 : -0.04), yy, z));
  }
}

/** A low old shop house: a shop with an awning below, balconies with washing and plants above. */
function hkFlats(rnd) {
  const g = new THREE.Group();
  const c = pick(WALL, rnd), floors = 2 + (rnd > 0.5 ? 1 : 0), h = 0.5 + floors * 0.42;
  g.add(mesh(box(1.15, h, 0.85), mat(c), 0, h / 2, -0.05));
  g.add(mesh(box(1.22, 0.07, 0.92), white(), 0, h, -0.05));
  g.add(mesh(box(0.86, 0.32, 0.04), lit(), 0, 0.2, 0.385));
  for (let i = 0; i < 6; i++) g.add(mesh(box(0.2, 0.035, 0.34), i % 2 ? white() : red(), -0.5 + i * 0.2, 0.46, 0.52, 0.45, 0, 0));
  for (let f = 0; f < floors; f++) {
    const y = 0.72 + f * 0.42;
    g.add(mesh(box(1.0, 0.04, 0.24), white(), 0, y - 0.13, 0.46));
    g.add(mesh(box(1.0, 0.1, 0.03), mat('#3f9a78'), 0, y - 0.06, 0.57));
    for (const k of [-0.28, 0.28]) g.add(mesh(box(0.26, 0.24, 0.03), frac(rnd * 31 + f * 0.4 + k) > 0.5 ? lit() : pane(), k, y + 0.02, 0.385));
    if (f % 2 === Math.floor(rnd * 7) % 2) for (let i = 0; i < 4; i++) g.add(mesh(box(0.1, 0.13, 0.015), mat(WALL[(i + Math.floor(rnd * 50)) % 6]), -0.32 + i * 0.2, y - 0.02, 0.66)); // washing
    else for (const k of [-0.4, 0.42]) g.add(mesh(ball(0.07, 6, 5), mat('#58b05a'), k, y - 0.02, 0.5)); // plants
  }
  g.add(mesh(cyl(0.12, 0.12, 0.2, 8), slate(), 0.35, h + 0.13, -0.2));
  if (rnd > 0.3) bladeSign(g, -0.66, 0.95, 0.4, frac(rnd * 3.7), 0.8);
  return g;
}

function neonSign(rnd) {
  const g = new THREE.Group();
  g.add(mesh(cyl(0.05, 0.07, 1.75, 6), slate(), 0, 0.87, 0));
  g.add(mesh(box(0.8, 0.05, 0.05), slate(), 0, 1.68, 0));
  bladeSign(g, -0.26, 1.15, 0.02, rnd, 0.92);
  bladeSign(g, 0.24, 1.3, 0.02, frac(rnd * 5.3 + 0.2), 0.62);
  return g;
}

/** A street stall under a striped awning: bamboo steamers, fruit, two little stools and a red lantern. */
function market(rnd) {
  const g = new THREE.Group();
  g.add(mesh(box(0.95, 0.34, 0.42), wood(), 0, 0.17, 0));
  g.add(mesh(box(1.0, 0.04, 0.46), white(), 0, 0.36, 0));
  for (const s of [-1, 1]) g.add(mesh(cyl(0.025, 0.025, 0.95, 5), slate(), s * 0.46, 0.47, -0.18));
  const c = rnd < 0.5 ? red() : mat('#2f9fb8');
  for (let i = 0; i < 7; i++) g.add(mesh(box(0.165, 0.035, 0.78), i % 2 ? white() : c, -0.495 + i * 0.165, 0.95, 0.04, 0.28, 0, 0));
  if (rnd < 0.6) for (let i = 0; i < 2; i++) for (let k = 0; k < 2 + i; k++) { g.add(mesh(cyl(0.12, 0.12, 0.07, 10), mat('#d9a85c'), -0.2 + i * 0.32, 0.42 + k * 0.08, 0.03)); g.add(mesh(cyl(0.1, 0.1, 0.02, 10), white(), -0.2 + i * 0.32, 0.46 + k * 0.08, 0.03)); }
  else for (let i = 0; i < 8; i++) g.add(mesh(ball(0.065, 7, 5), mat(i % 3 ? '#ff9a3c' : '#e4483f'), -0.33 + (i % 4) * 0.2, 0.42, i < 4 ? -0.05 : 0.1));
  for (const s of [-1, 1]) { g.add(mesh(cyl(0.09, 0.07, 0.16, 8), mat(s < 0 ? '#3f9a78' : '#e4483f'), s * 0.28, 0.08, 0.45)); }
  g.add(mesh(ball(0.1, 10, 7), neon('#ff4a2d', 0.7), 0.42, 0.72, 0.38));
  return g;
}

function containers(rnd) {
  const g = new THREE.Group();
  const cols = ['#e4483f', '#2f9fb8', '#ffb23e', '#3f9a78'];
  const one = (x, y, z, c, ry = 0) => {
    const o = new THREE.Group();
    o.add(mesh(box(1.05, 0.36, 0.42), mat(c), 0, 0.18, 0));
    for (let i = 0; i < 4; i++) o.add(mesh(box(0.05, 0.3, 0.45), mat(c), -0.36 + i * 0.24, 0.18, 0));
    o.add(mesh(box(0.02, 0.28, 0.3), white(), 0.53, 0.18, 0));
    o.position.set(x, y, z); o.rotation.y = ry;
    g.add(o);
  };
  const k = Math.floor(rnd * 97);
  one(0, 0, -0.23, cols[k % 4]);
  one(0.06, 0, 0.23, cols[(k + 1) % 4], 0.05);
  if (rnd > 0.3) one(-0.05, 0.37, 0, cols[(k + 2) % 4], (rnd - 0.5) * 0.3);
  return g;
}

/** A quayside crane with a container on its hook. */
function crane(rnd) {
  const g = new THREE.Group();
  const c = rnd < 0.5 ? red() : mat('#2f9fb8');
  for (const x of [-0.32, 0.32]) for (const z of [-0.3, 0.3]) g.add(mesh(box(0.08, 1.7, 0.08), c, x, 0.85, z));
  for (const y of [0.55, 1.65]) { for (const z of [-0.3, 0.3]) g.add(mesh(box(0.72, 0.07, 0.07), white(), 0, y, z)); for (const x of [-0.32, 0.32]) g.add(mesh(box(0.07, 0.07, 0.66), white(), x, y, 0)); }
  g.add(mesh(box(2.1, 0.1, 0.16), c, 0.35, 1.78, 0));
  g.add(mesh(box(0.07, 0.62, 0.07), c, -0.05, 2.1, 0));
  g.add(mesh(box(1.35, 0.03, 0.03), white(), 0.66, 2.08, 0, 0, 0, -0.42));
  g.add(mesh(box(0.7, 0.03, 0.03), white(), -0.38, 2.08, 0, 0, 0, 0.72));
  g.add(mesh(box(0.26, 0.2, 0.24), lit(), 0.1, 1.62, 0));
  g.add(mesh(box(0.02, 0.62, 0.02), slate(), 0.95, 1.45, 0));
  g.add(mesh(box(0.62, 0.24, 0.28), mat('#ffb23e'), 0.95, 1.04, 0));
  g.add(mesh(ball(0.05, 6, 5), neon('#ff3d3d'), 1.38, 1.86, 0));
  return g;
}

/** A banyan: many trunks, a wide crown and hanging roots, in a stone ring. */
function banyan(rnd) {
  const g = new THREE.Group();
  const bark = mat('#7a5a48'), a = mat('#4faa62'), b = mat('#79c97a');
  g.add(mesh(cyl(0.42, 0.46, 0.1, 10), white(), 0, 0.05, 0));
  for (let i = 0; i < 4; i++) { const t = (i / 4) * 6.28 + rnd * 6; g.add(mesh(cyl(0.05, 0.08, 0.6, 5), bark, Math.cos(t) * 0.12, 0.38, Math.sin(t) * 0.12, Math.sin(t) * 0.25, 0, -Math.cos(t) * 0.25)); }
  for (const [i, [x, y, z, r]] of [[0, 0.86, 0, 0.4], [0.38, 0.76, 0.1, 0.27], [-0.36, 0.78, 0.06, 0.28], [0.06, 0.76, 0.36, 0.25], [-0.04, 0.78, -0.34, 0.27]].entries()) {
    const m = mesh(new THREE.IcosahedronGeometry(r, 1), (i + Math.floor(rnd * 5)) % 2 ? a : b, x, y, z);
    m.scale.y = 0.75;
    g.add(m);
  }
  for (const [x, z] of [[0.34, 0.24], [-0.32, 0.22], [0.2, -0.3]]) g.add(mesh(cyl(0.012, 0.012, 0.42, 3), bark, x, 0.5, z));
  g.userData.sway = 0.4 + rnd * 0.5;
  return g;
}

/** Crates and a float on the quay, sometimes with a harbour cat asleep on top. */
function crates(rnd) {
  const g = new THREE.Group();
  const crate = (x, y, z, s, ry) => { g.add(mesh(box(s, s, s), mat('#c98f55'), x, y + s / 2, z, 0, ry, 0)); for (const k of [0.12, 0.88]) g.add(mesh(box(s + 0.03, s * 0.12, s + 0.03), wood(), x, y + s * k, z, 0, ry, 0)); };
  crate(-0.12, 0, 0, 0.42, rnd);
  crate(0.36, 0, 0.12, 0.3, rnd * 3);
  if (rnd < 0.62) {
    const fur = mat(rnd < 0.3 ? '#ff9a3c' : '#5a5f70');
    const body = mesh(ball(0.15), fur, -0.14, 0.5, 0); body.scale.set(1.25, 0.7, 0.95); g.add(body);
    g.add(mesh(ball(0.095, 9, 7), fur, 0.02, 0.53, 0.1));
    for (const s of [-1, 1]) g.add(mesh(cone(0.035, 0.07, 4), fur, 0.02 + s * 0.05, 0.62, 0.09));
    g.add(mesh(new THREE.TorusGeometry(0.13, 0.03, 5, 10, 4), fur, -0.14, 0.46, 0.03, Math.PI / 2, 0, 1));
    g.add(mesh(ball(0.02, 5, 4), mat('#ffb3c6'), 0.03, 0.53, 0.195));
  } else crate(0.02, 0.42, 0, 0.28, rnd * 5);
  g.add(mesh(new THREE.TorusGeometry(0.15, 0.055, 6, 12), red(), 0.12, 0.17, 0.36, -0.4, 0, 0));
  for (let i = 0; i < 4; i++) { const a = (i / 4) * 6.28 + 0.4; g.add(mesh(box(0.07, 0.07, 0.13), white(), 0.12 + Math.cos(a) * 0.15, 0.17 + Math.sin(a) * 0.14, 0.36 + Math.sin(a) * 0.05, -0.4, 0, a)); }
  return g;
}

/** The big wheel on the waterfront. It turns by itself; its lamps are brightest in the evening. */
function ferrisWheel() {
  const g = new THREE.Group();
  const R = 1.0, H = 1.28;
  const still = [
    [box(1.5, 0.12, 0.9), '#fffaf0', 0, 0.06, 0], [box(0.5, 0.34, 0.34), '#ff9b85', 0.42, 0.29, 0.3], [cone(0.36, 0.18, 4), '#e4483f', 0.42, 0.55, 0.3, 0, Math.PI / 4, 0],
    [cyl(0.07, 0.07, 0.62, 10), '#46516a', 0, H, 0, Math.PI / 2, 0, 0],
  ];
  for (const z of [-0.26, 0.26]) for (const s of [-1, 1]) still.push([box(0.07, H * 1.04, 0.07), '#ffffff', s * 0.27, H / 2 + 0.03, z, 0, 0, s * 0.4]);
  const turn = [], lamps = [];
  for (const z of [-0.13, 0.13]) turn.push([new THREE.TorusGeometry(R, 0.025, 5, 32), '#ffffff', 0, 0, z], [new THREE.TorusGeometry(R * 0.55, 0.015, 4, 24), '#ff9b85', 0, 0, z]);
  const N = 10;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    for (const z of [-0.13, 0.13]) turn.push([box(0.02, R, 0.02), '#dfe6f0', Math.sin(a) * R / 2, Math.cos(a) * R / 2, z, 0, 0, -a]);
    turn.push([ball(0.13, 9, 7), WALL[i % 5], Math.sin(a) * (R + 0.02), Math.cos(a) * (R + 0.02), 0]);
    lamps.push([ball(0.034, 6, 4), NEON[i % 4], Math.sin(a + 0.31) * R, Math.cos(a + 0.31) * R, 0.16], [ball(0.028, 6, 4), '#fff1b0', Math.sin(a) * R * 0.55, Math.cos(a) * R * 0.55, 0.15]);
  }
  const lambert = paintMat(0.15);
  g.add(mesh(paint(still), lambert));
  const wheel = new THREE.Group();
  wheel.position.y = H;
  wheel.add(mesh(paint(turn), lambert), new THREE.Mesh(paint(lamps), new THREE.MeshBasicMaterial({ vertexColors: true })));
  g.add(wheel);
  g.userData.animate = (t) => { wheel.rotation.z = -t * 0.16; };
  return g;
}

/** On top of the green hills over the tunnels: a small lookout with a red roof. */
function lookout() {
  const g = new THREE.Group();
  g.add(mesh(cyl(0.3, 0.34, 0.12, 8), white(), 0, 0.06, 0));
  for (let i = 0; i < 4; i++) { const a = (i / 4) * 6.28 + 0.78; g.add(mesh(cyl(0.025, 0.025, 0.4, 5), red(), Math.cos(a) * 0.22, 0.3, Math.sin(a) * 0.22)); }
  g.add(mesh(cone(0.44, 0.26, 4), mat('#3f9a78'), 0, 0.62, 0, 0, Math.PI / 4, 0));
  g.add(mesh(ball(0.05, 6, 5), mat('#ffd166'), 0, 0.78, 0));
  return g;
}

// ---------------------------------------------------------------- Spooky Hollow
const BARK = '#7d6190';
const eyeGlow = () => neon('#ffd84a', 0.8);

/** A crooked old tree: it leans, its branches curl, and some have an owl's eyes blinking in a hollow. */
function crookedTree(rnd) {
  const g = new THREE.Group();
  const bark = mat(BARK), dir = rnd < 0.5 ? 1 : -1;
  let x = 0, y = 0, a = 0;
  const tips = [];
  for (let i = 0; i < 4; i++) {
    const h = 0.42 - i * 0.03, r = 0.13 - i * 0.022;
    a = dir * [0.12, 0.42, -0.1, -0.5][i];
    const nx = x - Math.sin(a) * h, ny = y + Math.cos(a) * h;
    g.add(mesh(cyl(r * 0.8, r * 1.1, h * 1.12, 6), bark, (x + nx) / 2, (y + ny) / 2, 0, 0, 0, a));
    x = nx; y = ny;
    if (i > 0) for (const s of [-1, 1]) {
      const b = a + s * (0.95 - i * 0.12), l = 0.42 - i * 0.04;
      const z = (frac(rnd * 11 + i * 0.4 + s) - 0.5) * 0.5;
      const ex = x - Math.sin(b) * l, ey = y + Math.cos(b) * l;
      g.add(mesh(cyl(0.018, 0.045, l, 5), bark, (x + ex) / 2, (y + ey) / 2, z / 2, z * 0.8, 0, b));
      g.add(mesh(cyl(0.012, 0.022, 0.2, 4), bark, ex - Math.sin(b - s * 0.9) * 0.08, ey + 0.07, z * 0.9, 0, 0, b - s * 0.9)); // curled twig
      tips.push([ex, ey, z]);
    }
  }
  for (const s of [-1, 0, 1]) g.add(mesh(cone(0.07, 0.3, 4), bark, s * 0.13, 0.05, s ? 0.05 : 0.14, s ? 0 : 1.1, 0, -s * 1.1)); // roots
  const leaf = [mat('#ff8a3c'), mat('#c65bd0'), mat('#ffb347')];
  if (rnd > 0.25) tips.forEach(([tx, ty, tz], i) => { if ((i + Math.floor(rnd * 9)) % 3) { const p = mesh(new THREE.IcosahedronGeometry(0.17 + (i % 2) * 0.05, 1), leaf[(i + Math.floor(rnd * 7)) % 3], tx, ty + 0.05, tz); p.scale.y = 0.8; g.add(p); } });
  if (rnd > 0.6) for (const s of [-1, 1]) g.add(mesh(ball(0.04, 7, 5), eyeGlow(), dir * -0.05 + s * 0.05, 0.5, 0.12));
  g.userData.sway = 0.5 + rnd * 0.6;
  return g;
}

/** A pumpkin with a grin, leaning back so its face looks up at you. */
function jack(g, x, z, r, rnd) {
  const p = new THREE.Group();
  const skin = mat(rnd > 0.75 ? '#fff0d8' : rnd > 0.4 ? '#ff8a2a' : '#ff6f1f'), face = eyeGlow();
  for (let i = 0; i < 7; i++) { const a = (i / 7) * Math.PI * 2; const l = mesh(ball(r * 0.62, 9, 7), skin, Math.cos(a) * r * 0.42, 0, Math.sin(a) * r * 0.42); l.scale.y = 1.25; p.add(l); }
  p.add(mesh(cyl(0.03, 0.05, r * 0.55, 5), mat('#4f8a4a'), 0.02, r * 0.95, 0, 0, 0, -0.35));
  const F = r * 1.01;
  // two cheerful eyes and a wide smile with a tooth or two, following the curve of the front
  const at = (a, y, geo, rz = 0) => p.add(mesh(geo, face, Math.sin(a) * F, y, Math.cos(a) * F * 0.99, 0, a, rz));
  for (const s of [-1, 1]) at(s * 0.4, r * 0.22, cyl(r * 0.17, r * 0.17, r * 0.12, rnd > 0.5 ? 3 : 10).rotateX(Math.PI / 2).rotateZ(rnd > 0.5 ? Math.PI : 0));
  for (let i = -3; i <= 3; i++) at(i * 0.2, -r * 0.34 + Math.abs(i) ** 1.7 * r * 0.05, box(r * 0.23, r * (i === -1 || i === 2 ? 0.08 : 0.17), r * 0.1), i * 0.13);
  p.position.set(x, r * 0.78, z);
  p.rotation.x = -0.42;
  g.add(p);
}
function jackLantern(rnd) {
  const g = new THREE.Group();
  jack(g, rnd > 0.5 ? -0.16 : 0, 0, 0.34 + rnd * 0.06, rnd);
  if (rnd > 0.5) jack(g, 0.36, 0.2, 0.2, frac(rnd * 7));
  if (rnd < 0.35) { // a wizard's hat
    g.add(mesh(cyl(0.3, 0.3, 0.03, 12), mat('#6a45a8'), 0, 0.63, -0.14, -0.35, 0, 0.1));
    g.add(mesh(cone(0.19, 0.42, 9), mat('#6a45a8'), -0.02, 0.83, -0.2, -0.45, 0, 0.18));
    g.add(mesh(cyl(0.195, 0.2, 0.05, 12), mat('#ffb347'), 0, 0.67, -0.155, -0.35, 0, 0.1));
  }
  return g;
}

function mushrooms(rnd) {
  const g = new THREE.Group();
  const caps = ['#b678ff', '#4fdcc0', '#ff7ac6'], n = 3 + Math.floor(rnd * 3);
  for (let i = 0; i < n; i++) {
    const a = i * 2.3 + rnd * 6, d = i ? 0.3 : 0, h = i ? 0.2 + frac(rnd * 9 + i * 0.3) * 0.2 : 0.48, x = Math.cos(a) * d, z = Math.sin(a) * d;
    g.add(mesh(cyl(0.045, 0.065, h, 7), mat('#f3e6ff'), x, h / 2, z));
    const cap = mesh(new THREE.SphereGeometry(i ? 0.15 : 0.24, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), glowing(caps[(i + Math.floor(rnd * 5)) % 3]), x, h - 0.02, z);
    g.add(cap);
    const R = i ? 0.15 : 0.24;
    for (let k = 0; k < 4; k++) { const b = k * 1.7 + rnd * 3, t = 0.35 + (k % 2) * 0.5; g.add(mesh(ball(R * 0.17, 6, 4), mat('#ffffff'), x + Math.sin(t) * Math.cos(b) * R, h - 0.02 + Math.cos(t) * R, z + Math.sin(t) * Math.sin(b) * R)); }
  }
  return g;
}

function cauldron(rnd) {
  const g = new THREE.Group();
  const iron = mat('#463f5c');
  const pot = mesh(ball(0.36, 14, 9), iron, 0, 0.36, 0); pot.scale.y = 0.85; g.add(pot);
  g.add(mesh(new THREE.TorusGeometry(0.29, 0.05, 6, 16), iron, 0, 0.58, 0, Math.PI / 2, 0, 0));
  g.add(mesh(cyl(0.27, 0.27, 0.04, 16), glowing('#7ef26a', 0.5), 0, 0.58, 0));
  for (let i = 0; i < 5; i++) { const a = i * 1.9 + rnd * 5; g.add(mesh(ball(0.045 + (i % 3) * 0.02, 8, 6), glowing('#b6ff8f', 0.4), Math.cos(a) * 0.15, 0.62 + (i % 3) * 0.05, Math.sin(a) * 0.15)); }
  for (let i = 0; i < 5; i++) { const a = (i / 5) * 6.28; g.add(mesh(cyl(0.04, 0.04, 0.34, 5), mat('#8a5a3a'), Math.cos(a) * 0.24, 0.05, Math.sin(a) * 0.24, Math.PI / 2, 0, a + 0.8)); }
  for (let i = 0; i < 3; i++) g.add(mesh(cone(0.07, 0.17, 5), neon('#ff9a2d', 0.8), Math.cos(i * 2.1 + 0.5) * 0.24, 0.13, Math.sin(i * 2.1 + 0.5) * 0.24));
  g.add(mesh(cyl(0.022, 0.022, 0.6, 5), mat('#c9955a'), 0.13, 0.8, 0.02, 0, 0, -0.45)); // the spoon
  return g;
}

function candles(rnd) {
  const g = new THREE.Group();
  const stone = mesh(new THREE.DodecahedronGeometry(0.34, 0), mat('#8b83a8'), 0, 0.06, 0); stone.scale.y = 0.45; g.add(stone);
  for (let i = 0; i < 3; i++) {
    const a = i * 2.1 + rnd * 6, h = [0.42, 0.28, 0.2][i], x = Math.cos(a) * 0.16, z = Math.sin(a) * 0.16;
    g.add(mesh(cyl(0.07, 0.08, h, 8), mat('#fff0d8'), x, 0.16 + h / 2, z));
    g.add(mesh(ball(0.03, 6, 4), mat('#fff0d8'), x + 0.07, 0.12 + h * 0.7, z)); // a drip
    const f = mesh(ball(0.05, 7, 6), neon('#ffb02e', 0.9), x, 0.24 + h, z); f.scale.y = 1.7; g.add(f);
  }
  return g;
}

function spookLamp(rnd) {
  const g = new THREE.Group();
  const iron = mat('#463f5c'), s = rnd < 0.5 ? 1 : -1;
  g.add(mesh(cyl(0.045, 0.07, 0.7, 6), iron, 0, 0.34, 0, 0, 0, s * 0.1));
  g.add(mesh(cyl(0.035, 0.045, 0.6, 6), iron, -s * 0.02, 0.95, 0, 0, 0, -s * 0.12));
  g.add(mesh(new THREE.TorusGeometry(0.17, 0.028, 5, 12, Math.PI), iron, s * 0.19, 1.22, 0));
  g.add(mesh(cone(0.15, 0.12, 6), iron, s * 0.36, 1.17, 0));
  g.add(mesh(cyl(0.1, 0.075, 0.22, 6), neon(rnd < 0.5 ? '#ffb02e' : '#8dff6a', 0.8), s * 0.36, 1.0, 0));
  g.add(mesh(cyl(0.09, 0.09, 0.03, 6), iron, s * 0.36, 0.88, 0));
  return g;
}

/** A wonky fence with a cobweb, and a small spider hanging from it with very big eyes. */
function webFence(rnd) {
  const g = new THREE.Group();
  const w = mat('#8f6fa8');
  for (let i = 0; i < 5; i++) { const h = 0.52 + frac(rnd * 7 + i * 0.4) * 0.2, a = (frac(rnd * 13 + i * 0.7) - 0.5) * 0.3; g.add(mesh(box(0.12, h, 0.05), w, -0.5 + i * 0.25, h / 2, 0, 0, 0, a)); g.add(mesh(cone(0.085, 0.1, 4), w, -0.5 + i * 0.25 - Math.sin(a) * h * 0.55, h + 0.04, 0, 0, Math.PI / 4, a)); }
  for (const y of [0.2, 0.44]) g.add(mesh(box(1.2, 0.06, 0.04), w, 0, y, -0.04, 0, 0, (rnd - 0.5) * 0.1));
  const silk = mat('#f4f0ff');
  for (let i = 0; i < 3; i++) { const a = -0.1 - i * 0.65; g.add(mesh(box(0.5, 0.012, 0.012), silk, 0.02 + Math.cos(a) * 0.25, 0.6 + Math.sin(a) * 0.25, 0.05, 0, 0, a)); }
  for (const r of [0.18, 0.32, 0.45]) g.add(mesh(new THREE.TorusGeometry(r, 0.008, 3, 8, 1.35), silk, 0.02, 0.6, 0.05, 0, 0, -1.4));
  g.add(mesh(box(0.01, 0.2, 0.01), silk, 0.38, 0.46, 0.12));
  g.add(mesh(ball(0.075, 9, 7), mat('#463f5c'), 0.38, 0.33, 0.12));
  for (const s of [-1, 1]) { g.add(mesh(ball(0.035, 7, 5), mat('#ffffff'), 0.38 + s * 0.032, 0.36, 0.18)); g.add(mesh(ball(0.016, 5, 4), mat('#1d1b2a'), 0.38 + s * 0.032, 0.365, 0.21)); for (let k = 0; k < 3; k++) g.add(mesh(box(0.1, 0.012, 0.012), mat('#463f5c'), 0.38 + s * 0.1, 0.34 - k * 0.03, 0.12, 0, 0, s * (0.5 - k * 0.5))); }
  return g;
}

function candyCorn(rnd) {
  const g = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const p = new THREE.Group(), k = i ? 0.75 : 1.1;
    p.add(mesh(cyl(0.13, 0.19, 0.15, 8), mat('#ffd23f'), 0, 0.075, 0));
    p.add(mesh(cyl(0.07, 0.13, 0.15, 8), mat('#ff8a2a'), 0, 0.225, 0));
    p.add(mesh(new THREE.SphereGeometry(0.07, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2), mat('#fffaf0'), 0, 0.3, 0));
    p.position.set(Math.cos(i * 2.2 + rnd * 6) * 0.22, i === 2 ? 0.12 : 0, Math.sin(i * 2.2 + rnd * 6) * 0.22);
    p.rotation.set(0, 0, i === 2 ? 1.4 : (rnd - 0.5) * 0.3);
    p.scale.setScalar(k);
    g.add(p);
  }
  return g;
}

/** The wobbly old house on its mound: nothing in it is straight, it breathes a little, and its windows wink. */
function hauntedHouse() {
  const g = new THREE.Group();
  const wall = '#8a6cb8', wall2 = '#a07fd0', roof = '#4b3a78', trim = '#e8d8ff';
  const body = [
    [box(1.05, 0.95, 0.8), wall, 0, 0.6, 0, 0, 0, 0.05],
    [cone(0.86, 0.6, 4), roof, -0.05, 1.36, 0, 0, Math.PI / 4, 0.07],
    [box(0.5, 1.5, 0.5), wall2, 0.58, 0.9, 0.1, 0, 0, -0.09],                 // the tower leans the other way
    [cone(0.47, 0.8, 6), roof, 0.68, 2.0, 0.1, 0, 0, -0.16],
    [box(0.16, 0.5, 0.16), '#6b5a8e', -0.36, 1.5, -0.1, 0, 0, 0.16],          // chimney
    [box(0.22, 0.06, 0.22), trim, -0.4, 1.76, -0.1, 0, 0, 0.16],
    [box(1.2, 0.08, 0.36), '#7a5a48', -0.04, 0.16, 0.52],                      // porch
    [box(0.5, 0.07, 0.2), '#7a5a48', -0.12, 0.07, 0.76],
    [box(0.66, 0.05, 0.36), roof, -0.12, 0.86, 0.54, 0.35, 0, 0.05],
    ...[-0.42, 0.18].map((x) => [box(0.05, 0.66, 0.05), trim, x, 0.5, 0.66, 0, 0, x * 0.15]),
    [cyl(0.02, 0.02, 0.4, 4), '#463f5c', 0.76, 2.5, 0.1, 0, 0, -0.16], [cone(0.07, 0.16, 4), '#ffb347', 0.86, 2.62, 0.1, 0, 0, -1.6], // weather vane
  ];
  for (let i = 0; i < 4; i++) body.push([box(1.1, 0.03, 0.02), roof, 0, 0.3 + i * 0.2, 0.405, 0, 0, 0.05]); // clapboards
  const glow = [
    ...[-0.34, 0.26].flatMap((x) => [[cyl(0.13, 0.13, 0.04, 14), '#ffd34d', x, 0.86, 0.41, Math.PI / 2, 0, 0], [box(0.26, 0.2, 0.04), '#ffd34d', x, 0.76, 0.41]]),
    [cyl(0.1, 0.1, 0.04, 14), '#8dff8a', 0.6, 1.34, 0.355, Math.PI / 2, 0, 0], [cyl(0.1, 0.1, 0.04, 14), '#ffb347', 0.56, 0.86, 0.36, Math.PI / 2, 0, 0],
    [cyl(0.09, 0.09, 0.05, 3), '#ffb347', -0.06, 1.3, 0.45, Math.PI / 2, 0, 0],
  ];
  const door = [[cyl(0.17, 0.17, 0.04, 14), '#3b2b55', -0.12, 0.52, 0.42, Math.PI / 2, 0, 0], [box(0.34, 0.34, 0.04), '#3b2b55', -0.12, 0.36, 0.42], [ball(0.025, 6, 4), '#ffd34d', -0.02, 0.38, 0.45]];
  for (const [x, y] of [[-0.34, 0.8], [0.26, 0.8]]) door.push([box(0.02, 0.32, 0.05), wall, x, y, 0.42], [box(0.26, 0.02, 0.05), wall, x, y, 0.42]);
  const house = new THREE.Group();
  house.position.y = 0.16;
  const lights = new THREE.MeshBasicMaterial({ vertexColors: true });
  house.add(mesh(paint([...body, ...door]), paintMat(0.25, { flatShading: true })), new THREE.Mesh(paint(glow), lights));
  g.add(house);
  const mound = mesh(ball(1.08, 16, 8), mat('#6d5a94'), 0.05, 0, 0.1); mound.scale.y = 0.2;
  g.add(mound);
  g.userData.animate = (t) => {
    // sways like a jelly, more now and then, as if it were giggling
    const giggle = Math.max(0, Math.sin(t * 0.45)) ** 6;
    house.rotation.z = Math.sin(t * 1.1) * 0.025 + Math.sin(t * 13) * 0.02 * giggle;
    house.scale.set(1 - Math.sin(t * 1.7) * 0.015, 1 + Math.sin(t * 1.7) * 0.025, 1);
    lights.color.setScalar(0.88 + Math.sin(t * 5.3) * Math.sin(t * 2.1) * 0.12);
  };
  return g;
}

// The board scales scenery itself, so what should be bigger is made bigger inside a wrapper (which keeps its userData).
const bigger = (k, make) => (rnd) => { const inner = make(rnd), o = new THREE.Group(); inner.scale.setScalar(k); o.add(inner); o.userData = inner.userData; return o; };
export const EXTRA_SCENERY3 = {
  hkTower: bigger(1.3, hkTower), hkFlats: bigger(1.25, hkFlats), neonSign: bigger(1.15, neonSign), market, containers: bigger(1.15, containers), crane: bigger(1.1, crane), banyan: bigger(1.15, banyan), crates: bigger(1.2, crates), ferrisWheel, lookout,
  crookedTree: bigger(1.25, crookedTree), jackLantern: bigger(1.35, jackLantern), mushrooms: bigger(1.45, mushrooms), cauldron: bigger(1.3, cauldron), candles: bigger(1.4, candles), spookLamp: bigger(1.25, spookLamp), webFence: bigger(1.2, webFence), candyCorn: bigger(1.5, candyCorn), hauntedHouse,
};

// ---------------------------------------------------------------- things that move
const dummy = new THREE.Object3D();
const euler = new THREE.Euler(0, 0, 0, 'YXZ');
function put(im, i, x, y, z, yaw = 0, pitch = 0, roll = 0, s = 1) {
  dummy.position.set(x, y, z);
  dummy.quaternion.setFromEuler(euler.set(pitch, yaw, roll));
  if (typeof s === 'number') dummy.scale.setScalar(s); else dummy.scale.set(...s);
  dummy.updateMatrix();
  im.setMatrixAt(i, dummy.matrix);
}
function flock(geo, material, n, shadow = false) {
  const im = new THREE.InstancedMesh(geo, material, n);
  im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  im.frustumCulled = false;
  im.castShadow = shadow;
  im.userData.noNight = true;
  return im;
}
/** Position and heading on a rounded rectangle (half sizes a × b), u = distance along it. Writes [x, z, yaw of a model facing -z]. */
function lapOf(a, b, r) {
  const sx = 2 * (a - r), sz = 2 * (b - r), q = (Math.PI / 2) * r, per = 2 * (sx + sz) + 4 * q, out = [0, 0, 0];
  const at = (u) => {
    u = ((u % per) + per) % per;
    // clockwise seen from above, from the middle of the left end of the far side
    for (let k = 0; k < 4; k++) {
      const len = k % 2 ? sz : sx, c = Math.cos((k * Math.PI) / 2), s = Math.sin((k * Math.PI) / 2), h = k % 2 ? b : a, w = k % 2 ? a : b;
      // side k runs along direction (c, s) at distance w to its left
      if (u < len) { const v = u - len / 2; out[0] = c * v + s * w; out[1] = s * v - c * w; out[2] = Math.atan2(-c, -s); return out; }
      u -= len;
      if (u < q) { const t = u / r, v = h - r + Math.sin(t) * r, d = w - r + Math.cos(t) * r; out[0] = c * v + s * d; out[1] = s * v - c * d; const th = (k * Math.PI) / 2 + t; out[2] = Math.atan2(-Math.cos(th), -Math.sin(th)); return out; }
      u -= q;
    }
    return out;
  };
  return { at, per };
}

const SEA = {
  day: { deep: '#1b8fb5', light: '#6fdcdc', far: '#bfeaf2', glint: '#ffffff', win: ['#bfe9ff', '#eafaff', '#ffe9b0'] },
  sunset: { deep: '#4a5f9c', light: '#ff9f7a', far: '#ffc99a', glint: '#ffe08a', win: ['#ffd27a', '#ff9f6b', '#fff1c0'] },
  night: { deep: '#14255c', light: '#3a5aa8', far: '#27356f', glint: '#ffd98a', win: ['#ffd27a', '#ff7ab8', '#6fe8ff'] },
};
export const SEA_Y = -1.3;

function seaMesh(extent, S, Q, night) {
  const m = new THREE.ShaderMaterial({
    fog: false,
    defines: Q.name === 'low' ? {} : { WAVES: 1 },
    uniforms: {
      cDeep: { value: new THREE.Color(S.deep) }, cLight: { value: new THREE.Color(S.light) }, cFar: { value: new THREE.Color(S.far) }, cGlint: { value: new THREE.Color(S.glint) },
      uHalf: { value: new THREE.Vector2(extent.x + 0.15, extent.z + 0.15) }, uLamps: { value: night }, uTime: fxTime,
    },
    vertexShader: 'varying vec2 vP; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: /* glsl */`
      uniform vec3 cDeep, cLight, cFar, cGlint; uniform vec2 uHalf; uniform float uLamps, uTime;
      varying vec2 vP;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float quay(vec2 p, vec2 b) { vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
      void main() {
        float t = uTime, d = quay(vP, uHalf);
        // paler where it is shallow by the quay and far away in the haze
        vec3 col = mix(mix(cDeep, cLight, 0.7), cDeep, smoothstep(0.0, 4.5, d));
        #ifdef WAVES
          // long thin ripples
          float w = sin(vP.y * 3.1 + sin(vP.x * 0.55 + t * 0.35) * 1.9 - t * 0.7) * sin(vP.x * 0.8 + sin(vP.y * 0.7 - t * 0.2) * 2.2 + t * 0.3);
          col += cLight * smoothstep(0.3, 1.0, w) * 0.13;
          // sparkles, brightest on the far water where the light comes from
          vec2 g = vec2(vP.x * 0.8, vP.y * 2.2), id = floor(g);
          float h = hash(id), tw = max(0.0, sin(t * 1.7 + h * 50.0));
          float spark = step(0.9 - uLamps * 0.06, h) * smoothstep(0.45, 0.0, length(fract(g) - 0.5)) * tw;
          col += cGlint * spark * (0.35 + 0.65 * smoothstep(6.0, -30.0, vP.y));
        #endif
        // a shadow under the island's front and right, and rings of foam lapping at the quay
        col *= 1.0 - 0.3 * smoothstep(2.4, 0.0, quay(vP - vec2(1.0, -0.6), uHalf));
        float wob = sin(vP.x * 1.7 + t) * 0.09 + sin(vP.y * 1.9 - t * 0.8) * 0.09;
        float ring = smoothstep(0.16, 0.05, abs(d - 0.22 - wob)) * 0.8 + smoothstep(0.1, 0.02, abs(d - 0.95 - wob * 1.6 - sin(t * 0.7) * 0.15)) * 0.35;
        col = mix(col, mix(vec3(1.0), cLight, 0.25), clamp(ring, 0.0, 1.0) * (1.0 - uLamps * 0.45));
        col = mix(col, cFar, smoothstep(30.0, 115.0, length(vP)));
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const sea = new THREE.Mesh(new THREE.CircleGeometry(170, 40).rotateX(-Math.PI / 2), m);
  sea.position.y = SEA_Y;
  sea.raycast = () => {};
  return sea;
}

function junkGeometry(lamp = '#ff7a3c') {
  // a wooden junk facing -z: a curved hull with a high stern, three ribbed red sails, a lantern
  const hull = '#8a5230', deck = '#c98f55', sail = '#e4483f', rib = '#a82f2c';
  const parts = [
    [box(0.62, 0.3, 1.5), hull, 0, 0.12, 0], [box(0.5, 0.26, 0.4), hull, 0, 0.26, -0.86, 0.45, 0, 0], [box(0.66, 0.52, 0.5), hull, 0, 0.34, 0.72, -0.15, 0, 0],
    [box(0.52, 0.04, 1.3), deck, 0, 0.29, -0.05], [box(0.7, 0.06, 0.56), '#ffb23e', 0, 0.62, 0.74, -0.15, 0, 0], [box(0.42, 0.24, 0.3), deck, 0, 0.42, 0.34], [box(0.5, 0.05, 0.38), '#3f9a78', 0, 0.56, 0.34],
    [ball(0.09, 8, 6), lamp, 0, 0.86, 0.95], [cyl(0.015, 0.015, 0.3, 4), deck, 0, 0.75, 0.95],
    [ball(0.05, 6, 5), '#ffffff', 0.24, 0.36, -0.88], [ball(0.05, 6, 5), '#ffffff', -0.24, 0.36, -0.88], // painted eyes on the bow
    [ball(0.028, 6, 4), '#1d1b2a', 0.265, 0.37, -0.91], [ball(0.028, 6, 4), '#1d1b2a', -0.265, 0.37, -0.91],
  ];
  for (const [z, h, w] of [[-0.62, 0.95, 0.62], [0.02, 1.5, 0.95], [0.66, 0.85, 0.5]]) {
    const y0 = z > 0.5 ? 0.62 : 0.3;
    parts.push([cyl(0.025, 0.035, h + 0.25, 5), '#5a3826', 0, y0 + (h + 0.2) / 2, z]);
    // each sail is a fan of slats, wider towards the top, set across the boat so you see its red face
    for (let i = 0; i < 5; i++) {
      const k = i / 4, ww = w * (0.72 + Math.sin(k * 2.6) * 0.36), y = y0 + 0.16 + k * (h - 0.16);
      parts.push([box(ww, h / 5.2, 0.03), sail, ww * 0.12, y, z - 0.05, 0.1, 0, -0.07 * i], [box(ww * 1.04, 0.022, 0.05), rib, ww * 0.12, y - h / 10, z - 0.05, 0.1, 0, -0.07 * i]);
    }
  }
  return paint(parts);
}

function ferryGeometry(glass = '#4a86b8') {
  // the star ferry facing -z: green below, white above, the same at both ends, with a star on its funnel
  const green = '#1f8a5c', cream = '#fff6e0';
  const parts = [
    [box(0.95, 0.4, 2.0), green, 0, 0.16, 0], [cyl(0.475, 0.475, 0.4, 14), green, 0, 0.16, -1.0], [cyl(0.475, 0.475, 0.4, 14), green, 0, 0.16, 1.0],
    [box(1.0, 0.06, 2.1), '#ffd166', 0, 0.38, 0], [box(0.82, 0.36, 2.1), cream, 0, 0.58, 0], [box(0.98, 0.06, 2.5), '#ffffff', 0, 0.78, 0],
    [box(0.74, 0.34, 1.6), cream, 0, 0.98, 0], [box(0.9, 0.06, 1.9), green, 0, 1.17, 0],
    [box(0.42, 0.26, 0.3), cream, 0, 1.32, -0.62], [box(0.42, 0.26, 0.3), cream, 0, 1.32, 0.62],
    [cyl(0.15, 0.17, 0.5, 10), '#2b3044', 0, 1.42, 0], [cyl(0.155, 0.16, 0.14, 10), '#ffffff', 0, 1.46, 0], [cyl(0.17, 0.17, 0.05, 10), '#e4483f', 0, 1.68, 0],
  ];
  for (let i = 0; i < 7; i++) for (const s of [-1, 1]) { parts.push([box(0.02, 0.19, 0.2), glass, s * 0.42, 0.6, -0.84 + i * 0.28]); if (i > 0 && i < 6) parts.push([box(0.02, 0.17, 0.19), glass, s * 0.38, 1.0, -0.84 + i * 0.28]); }
  for (const s of [-1, 1]) {
    parts.push([box(0.3, 0.13, 0.02), glass, 0, 1.35, s * 0.78], [new THREE.TorusGeometry(0.09, 0.03, 5, 10), '#ff7a3c', s * 0.49, 0.5, 0.45, 0, Math.PI / 2, 0]);
    for (let i = 0; i < 3; i++) parts.push([box(0.02, 0.035, 0.13), '#ffd23f', s * 0.165, 1.46, 0, (i * Math.PI) / 3, 0, 0]); // the star
    for (let i = 0; i < 4; i++) parts.push([ball(0.055, 7, 5), ['#ff9b85', '#ffd166', '#8ec5f0', '#f7a8c4'][i], s * 0.43, 0.86, -0.72 + i * 0.48]); // passengers at the rail
  }
  return paint(parts);
}

function tramGeometry(c, glass = '#bfe9ff') {
  // a double-deck tram facing -z, tall and narrow
  const cream = '#fff6e0';
  const parts = [
    [box(0.62, 0.62, 1.62), c, 0, 0.47, 0], [box(0.6, 0.56, 1.56), c, 0, 1.12, 0], [box(0.66, 0.06, 1.68), cream, 0, 0.8, 0], [box(0.64, 0.08, 1.62), cream, 0, 1.43, 0],
    [box(0.5, 0.14, 1.3), '#2b3044', 0, 0.12, 0], [box(0.04, 0.3, 0.04), '#2b3044', 0, 1.6, 0.1, -0.5, 0, 0],
  ];
  for (const s of [-1, 1]) {
    for (let i = 0; i < 4; i++) { parts.push([box(0.02, 0.24, 0.27), glass, s * 0.315, 0.58, -0.56 + i * 0.37]); parts.push([box(0.02, 0.26, 0.3), glass, s * 0.305, 1.16, -0.56 + i * 0.37]); }
    parts.push([box(0.44, 0.28, 0.02), glass, 0, 0.6, s * 0.815], [box(0.46, 0.26, 0.02), glass, 0, 1.17, s * 0.785], [box(0.3, 0.09, 0.02), '#ffd23f', 0, 0.95, s * 0.79]);
    parts.push([ball(0.05, 7, 5), '#fff3b0', -0.2, 0.32, s * 0.82], [ball(0.05, 7, 5), '#fff3b0', 0.2, 0.32, s * 0.82], [box(0.36, 0.03, 0.03), '#2b3044', 0, 0.32, s * 0.83]);
  }
  return paint(parts);
}

/** Beyond the water: a green peak and a crowd of towers, with a second mesh for their lights. */
function skyline(extent, rnd, S, tod) {
  const z0 = -extent.z - 12.5, solid = [], lights = [], tops = [];
  const cols = tod === 'night' ? ['#2c3a78', '#35468c', '#3f3a80', '#28507e'] : tod === 'sunset' ? ['#c98aa8', '#e8a48c', '#a890c8', '#d8b0a0'] : ['#9cc8e0', '#f0d8c0', '#b8dccc', '#e8c0cc'];
  const hill = tod === 'night' ? '#1c3050' : tod === 'sunset' ? '#7a6a90' : '#6fb58a';
  for (const [x, r, h] of [[-15, 11, 8], [0, 14, 12], [15, 12, 8.5], [28, 9, 6], [-28, 9, 6]]) solid.push([cone(r, h, 14).scale(1, 1, 0.55), hill, x, SEA_Y + h / 2 - 0.3, z0 - 11]);
  solid.push([box(74, 0.9, 4), cols[1], 0, SEA_Y + 0.2, z0 - 0.4]);
  const n = 22;
  for (let i = 0; i < n; i++) {
    const x = -32 + (i / (n - 1)) * 64 + (rnd() - 0.5) * 1.2, w = 1.5 + rnd() * 1.1, h = 2.4 + rnd() * 3.4 + 3.2 * Math.exp(-((x / 15) ** 2)), z = z0 + (i % 2) * -2 + rnd() * 0.6;
    solid.push([box(w, h, w), cols[i % 4], x, SEA_Y + h / 2, z]);
    if (rnd() < 0.4) solid.push([cone(w * 0.5, 1.1, 4), cols[(i + 1) % 4], x, SEA_Y + h + 0.5, z, 0, Math.PI / 4, 0]);
    else solid.push([box(w * 0.55, 0.7, w * 0.55), cols[(i + 2) % 4], x, SEA_Y + h + 0.3, z]);
    if (h > 5) tops.push([x, SEA_Y + h + 0.6, z]);
    const c = S.win[i % 3], rows = Math.floor(h / 0.72);
    for (let k = 0; k < rows; k++) if (rnd() < 0.72) lights.push([box(w * (0.35 + rnd() * 0.45), 0.24, 0.05), c, x + (rnd() - 0.5) * w * 0.2, SEA_Y + 0.7 + k * 0.72, z + w / 2]);
    if (tod !== 'day' && rnd() < 0.5) lights.push([box(0.16, h * 0.7, 0.06), NEON[i % 4], x + w * 0.38, SEA_Y + h * 0.55, z + w / 2 + 0.03]);
  }
  return { solid: paint(solid), lights: paint(lights), tops };
}

function ghostGeometry() {
  // a little ghost facing +z: a round head flowing into a wavy hem, stubby arms, big eyes, rosy cheeks, a smile
  const body = new THREE.LatheGeometry([[0, 0.46], [0.12, 0.44], [0.22, 0.37], [0.28, 0.24], [0.29, 0.05], [0.31, -0.15], [0.36, -0.34]].map(([x, y]) => new THREE.Vector2(x, y)).reverse(), 20);
  const p = body.attributes.position;
  for (let i = 0; i < p.count; i++) if (p.getY(i) < -0.1) { const a = Math.atan2(p.getZ(i), p.getX(i)); p.setY(i, p.getY(i) + Math.sin(a * 6) * 0.06); }
  body.computeVertexNormals();
  const w = '#ffffff', ink = '#2a2140';
  const parts = [[body, w]];
  for (const s of [-1, 1]) {
    const arm = new THREE.CapsuleGeometry(0.065, 0.12, 3, 8);
    parts.push([arm, w, s * 0.31, 0.02, 0.08, 0.3, 0, s * 1.0]);
    const eye = ball(0.055, 9, 7).scale(0.85, 1.35, 0.6);
    parts.push([eye, ink, s * 0.095, 0.2, 0.245], [ball(0.018, 6, 4), w, s * 0.095 + 0.015, 0.235, 0.285], [ball(0.045, 7, 5).scale(1, 0.6, 0.4), '#ff9ec4', s * 0.17, 0.1, 0.235]);
  }
  parts.push([ball(0.042, 8, 6).scale(1.1, 1.0, 0.5), ink, 0, 0.09, 0.282], [ball(0.022, 6, 4).scale(1.2, 0.7, 0.5), '#ff7a9c', 0, 0.075, 0.298]);
  return paint(parts);
}

function batGeometries() {
  // a round fluffy bat facing -z and one of its scalloped wings (rooted at x = 0)
  const fur = '#5a4488';
  const body = paint([
    [ball(0.15, 10, 8), fur], ...[-1, 1].flatMap((s) => [[cone(0.055, 0.15, 5), fur, s * 0.08, 0.16, 0, 0, 0, -s * 0.25], [ball(0.042, 7, 5), '#ffffff', s * 0.06, 0.06, -0.12], [ball(0.02, 5, 4), '#1d1b2a', s * 0.055, 0.065, -0.157], [cone(0.014, 0.04, 4), '#ffffff', s * 0.025, -0.05, -0.14, Math.PI, 0, 0]]),
  ]);
  const s = new THREE.Shape();
  s.moveTo(0, -0.08); s.quadraticCurveTo(0.2, -0.24, 0.55, -0.16); s.lineTo(0.62, 0.02);
  s.quadraticCurveTo(0.5, 0.0, 0.43, 0.13); s.quadraticCurveTo(0.33, 0.04, 0.24, 0.16); s.quadraticCurveTo(0.13, 0.06, 0, 0.12);
  return [body, new THREE.ShapeGeometry(s, 4).rotateX(Math.PI / 2)];
}

function booSprite(text) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#6a45a8'; ctx.lineWidth = 8;
  ctx.beginPath(); ctx.ellipse(128, 54, 116, 46, 0, 0, 7); ctx.stroke(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(98, 92); ctx.lineTo(116, 122); ctx.lineTo(136, 94); ctx.fill(); // the bubble's tail
  ctx.fillStyle = '#6a45a8'; ctx.font = 'bold 62px "Baloo 2", system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, 128, 58);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, depthWrite: false, transparent: true, fog: false }));
  sp.renderOrder = 6;
  sp.visible = false;
  return sp;
}

/** Small flat things lying about on free ground, all in one mesh. */
function groundBits(root, rnd, extent, free, n, make) {
  const parts = [];
  for (let i = 0, tries = 0; i < n && tries < 200; tries++) {
    const x = (rnd() - 0.5) * (extent.x * 2 - 1.6), z = (rnd() - 0.5) * (extent.z * 2 - 1.6);
    if (!free(x, z, 0.1)) continue;
    make(parts, x, z, rnd, i++);
  }
  if (!parts.length) return;
  const m = new THREE.Mesh(paint(parts), new THREE.MeshLambertMaterial({ vertexColors: true }));
  m.receiveShadow = true;
  root.add(m);
}
const flat = (geo) => geo.rotateX(-Math.PI / 2);

/**
 * The living half of the two worlds. ctx is critters.js's own state: { root, rnd, extent, Q, blocked, props, tod,
 * anims, hitters, out, edgeRing }. Taps return 'ferry', 'dingding' (the tram) or 'ghost'.
 */
export function critters3(kinds, ctx) {
  if (kinds.includes('harbour')) harbourLife(ctx);
  if (kinds.includes('spooky')) spookyLife(ctx);
}
const freeGround = ({ blocked, props }) => (x, z, pad = 0) => ![...blocked, ...props].some((b) => Math.hypot(b.x - x, b.z - z) < b.r + pad);

function harbourLife(ctx) {
  const { root, rnd, extent, Q, tod = 'day', anims, hitters, out } = ctx;
  const S = SEA[tod] || SEA.day, night = tod === 'night' ? 1 : tod === 'sunset' ? 0.5 : 0;
  root.add(seaMesh(extent, S, Q, night));
  const paintM = paintMat(night === 1 ? 0.5 : night ? 0.18 : 0.06), glass = glassOf(night) || undefined;

  // ---- the far shore ----
  const shore = skyline(extent, rnd, S, tod);
  const towers = new THREE.Mesh(shore.solid, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, emissive: night === 1 ? '#1a2048' : '#000000' }));
  const lights = new THREE.Mesh(shore.lights, new THREE.MeshBasicMaterial({ vertexColors: true }));
  for (const m of [towers, lights]) { m.userData.noNight = true; m.raycast = () => {}; root.add(m); }
  if (tod === 'night' && Q.name !== 'low') {
    // searchlights sweep over the harbour from the tallest roofs
    const n = Math.min(5, shore.tops.length);
    const beam = new THREE.CylinderGeometry(1.1, 0.06, 18, 8, 1, true).translate(0, 9, 0);
    const fade = new Float32Array(beam.attributes.position.count * 3);
    for (let i = 0; i < fade.length / 3; i++) fade.fill((1 - beam.attributes.position.getY(i) / 18) ** 1.6, i * 3, i * 3 + 3);
    beam.setAttribute('color', new THREE.BufferAttribute(fade, 3));
    const im = flock(beam, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.42, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false }), n);
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) im.setColorAt(i, c.set(['#5ff0ff', '#ff8ad0', '#9dff8a', '#ffd66b', '#b79bff'][i]));
    root.add(im);
    anims.push((t) => {
      for (let i = 0; i < n; i++) { const p = shore.tops[Math.floor((i * shore.tops.length) / n)]; put(im, i, p[0], p[1], p[2], 0, -0.25 + Math.sin(t * 0.31 + i * 1.3) * 0.25, Math.sin(t * 0.4 + i * 2.1) * 0.75); }
      im.instanceMatrix.needsUpdate = true;
    });
  }

  // ---- boats ----
  const nJunk = Q.name === 'low' ? 2 : 3;
  const junks = flock(junkGeometry(glass), paintM, nJunk);
  root.add(junks);
  const near = lapOf(extent.x + 3.6, extent.z + 3.8, 3), wide = lapOf(extent.x + 7.4, extent.z + 7.2, 5);
  const boats = Array.from({ length: nJunk }, (_, i) => ({ lap: i % 2 ? near : wide, u: (i / nJunk + rnd() * 0.15) * (i % 2 ? near : wide).per, sp: (0.42 + rnd() * 0.2) * (i % 2 ? 1 : -1), ph: rnd() * 6 }));
  // the ferry starts on the near lap, where it is easy to see and to tap
  const ferry = flock(ferryGeometry(glass), paintM, 1);
  root.add(ferry);
  const boat = { pos: new THREE.Vector3(), u: near.per * (0.02 + rnd() * 0.2), toot: -99 };
  out.ferry = boat;
  const smoke = flock(new THREE.IcosahedronGeometry(0.24, 1), new THREE.MeshLambertMaterial({ color: '#ffffff', emissive: '#777788' }), 4);
  smoke.count = 0;
  root.add(smoke);
  let now = 0, last = 0;
  anims.push((t) => {
    const dt = Math.min(0.1, Math.max(0, t - last));
    last = now = t;
    boats.forEach((b, i) => {
      b.u += b.sp * dt;
      const [x, z, yaw] = b.lap.at(b.u);
      put(junks, i, x, SEA_Y + Math.sin(t * 1.1 + b.ph) * 0.07, z, yaw + (b.sp < 0 ? Math.PI : 0), Math.sin(t * 0.9 + b.ph) * 0.04, Math.sin(t * 1.3 + b.ph) * 0.06, 1.7);
    });
    junks.instanceMatrix.needsUpdate = true;
    const k = t - boat.toot, tooting = k >= 0 && k < 1.6;
    boat.u += dt * (tooting ? 1.5 : 0.75);
    const [x, z, yaw] = near.at(boat.u);
    boat.pos.set(x, SEA_Y + 0.9, z);
    put(ferry, 0, x, SEA_Y + 0.05 + Math.sin(t * 1.2) * 0.05 + (tooting ? Math.abs(Math.sin(k * 6)) * 0.22 * (1 - k / 1.6) : 0), z, yaw, Math.sin(t) * 0.025, Math.sin(t * 1.4) * 0.03 + (tooting ? Math.sin(k * 12) * 0.05 : 0), 1.6);
    ferry.instanceMatrix.needsUpdate = true;
    // three round puffs from the funnel when it toots
    smoke.count = k >= 0 && k < 2.4 ? 4 : 0;
    for (let i = 0; i < smoke.count; i++) { const q = k - i * 0.22; put(smoke, i, x + q * 0.35, SEA_Y + 2.9 + Math.max(0, q) * 1.5, z, i, 0, 0, q < 0 || q > 1.6 ? 0.0001 : Math.sin((q / 1.6) * Math.PI) * (1 + q)); }
    smoke.instanceMatrix.needsUpdate = true;
  });
  hitters.push((ray) => {
    if (ray.ray.distanceSqToPoint(boat.pos) > 1.8 * 1.8 || now - boat.toot < 1.7) return null;
    boat.toot = now;
    return 'ferry';
  });

  // ---- the ding-ding tram, up and down the longest free side of the quay ----
  const free = freeGround(ctx), W = extent.x - 1, D = extent.z - 1;
  let run = null;
  for (const [x0, z0, dx, dz, len] of [[-W, D, 1, 0, W * 2], [W, -D, 0, 1, D * 2], [-W, -D, 0, 1, D * 2]]) {
    for (let a = 0, start = null; a <= len + 0.01; a += 0.25) {
      const ok = a <= len - 0.2 && free(x0 + dx * a, z0 + dz * a, -0.35);
      if (ok && start === null) start = a;
      if (!ok && start !== null) { if (a - start > (run?.len || 5.5)) run = { x: x0 + dx * start, z: z0 + dz * start, dx, dz, len: a - start - 0.25 }; start = null; }
    }
  }
  if (run) {
    const { len, dx, dz } = run, road = [];
    const cx = run.x + dx * len / 2, cz = run.z + dz * len / 2, along = (w, l) => (dx ? box(l, 0.012, w) : box(w, 0.012, l));
    road.push([along(1.15, len + 1.2), '#8d8798', cx, 0.008, cz]);
    for (const s of [-1, 1]) road.push([along(0.05, len + 1.1), '#e8edf5', cx + dz * s * 0.23, 0.02, cz + dx * s * 0.23], [along(0.04, len + 1.2), '#ffd166', cx + dz * s * 0.55, 0.018, cz + dx * s * 0.55]);
    const street = new THREE.Mesh(paint(road), new THREE.MeshLambertMaterial({ vertexColors: true }));
    street.receiveShadow = true;
    root.add(street);
    const im = flock(tramGeometry('#2c9a6c', glass), paintM, 1, true);
    root.add(im);
    const tram = { pos: new THREE.Vector3(), ding: -99 }, half = 0.95, travel = Math.max(0.1, len - half * 2), T = travel / 1.1 + 2.2;
    out.tram = tram;
    anims.push((t) => {
      // glide to one end, wait for passengers, glide back
      const leg = (t / T) % 2, back = leg >= 1, k = Math.min(1, ((leg % 1) * T) / (T - 2.2)), e = k * k * (3 - 2 * k), a = half + (back ? 1 - e : e) * travel;
      const d = t - tram.ding, hop = d >= 0 && d < 0.8 ? Math.abs(Math.sin((d / 0.8) * Math.PI * 2)) * 0.18 : 0;
      tram.pos.set(run.x + dx * a, 0.9, run.z + dz * a);
      put(im, 0, tram.pos.x, 0.02 + hop, tram.pos.z, dx ? -Math.PI / 2 : Math.PI, 0, k < 1 ? Math.sin(t * 9) * 0.012 : 0, 1.05);
      im.instanceMatrix.needsUpdate = true;
    });
    hitters.push((ray) => {
      if (ray.ray.distanceSqToPoint(tram.pos) > 1.2 * 1.2 || now - tram.ding < 0.9) return null;
      tram.ding = now;
      return 'dingding';
    });
  }

  // odd things on the ground: round manhole covers, puddles, chalk hopscotch
  groundBits(root, rnd, extent, free, 12, (parts, x, z, r, i) => {
    if (i % 4 === 0) for (let k = 0; k < 5; k++) parts.push([box(0.26, 0.006, 0.26), WALL[(k + i) % 6], x + (k === 2 ? -0.15 : k === 3 ? 0.15 : 0), 0.008, z + [0.6, 0.3, 0, 0, -0.3][k]]);
    else if (i % 4 === 2) parts.push([flat(new THREE.CircleGeometry(0.32, 12)).scale(1.4, 1, 0.8), S.light, x, 0.008, z], [flat(new THREE.CircleGeometry(0.1, 8)), '#ffffff', x - 0.12, 0.011, z - 0.07]);
    else { parts.push([flat(new THREE.CircleGeometry(0.24, 14)), '#8a93a5', x, 0.008, z], [flat(new THREE.RingGeometry(0.15, 0.18, 14)), '#c5ccd8', x, 0.011, z]); for (let k = 0; k < 3; k++) parts.push([box(0.22, 0.004, 0.025), '#c5ccd8', x, 0.011, z + (k - 1) * 0.07]); }
  });
}

function spookyLife(ctx) {
  const { root, rnd, extent, Q, tod = 'day', anims, hitters, out, edgeRing } = ctx;
  const night = tod === 'night';

  // ---- ghosts drifting round the edge of the hollow, straight through anything in their way ----
  const n = Q.name === 'low' ? 2 : 3;
  const ring = edgeRing(extent, []), per = 4 * (extent.x + extent.z - 2);
  const im = flock(ghostGeometry(), paintMat(night ? 0.55 : 0.3), n, true);
  root.add(im);
  const boo = booSprite('Boo!');
  root.add(boo);
  const ghosts = Array.from({ length: n }, (_, i) => ({ u: (i / n + 0.08 + rnd() * 0.12) * per, dir: rnd() < 0.5 ? 1 : -1, sp: 0.38 + rnd() * 0.2, ph: rnd() * 6.3, boo: -99, pos: new THREE.Vector3() }));
  out.ghosts = ghosts;
  let now = 0, last = 0;
  anims.push((t) => {
    const dt = Math.min(0.1, Math.max(0, t - last));
    last = now = t;
    boo.visible = false;
    ghosts.forEach((g, i) => {
      const k = t - g.boo, up = k >= 0 && k < 1.7 ? Math.sin(Math.min(1, k / 0.35) * Math.PI * 0.5) * (k > 1.3 ? (1.7 - k) / 0.4 : 1) : 0;
      g.u += g.dir * g.sp * dt * (1 - up) * (0.6 + 0.4 * Math.sin(t * 0.5 + g.ph));
      const [x, z] = ring.along(g.u);
      g.pos.set(x + Math.sin(t * 0.7 + g.ph) * 0.25, 1.25 + Math.sin(t * 1.5 + g.ph) * 0.18 + up * 0.5, z);
      // always more or less facing you, leaning the way it floats; tapped, it pops up big and twirls
      put(im, i, g.pos.x, g.pos.y, g.pos.z, Math.sin(t * 0.8 + g.ph) * 0.4 + (k >= 0 && k < 0.6 ? (k / 0.6) * Math.PI * 2 : 0), -0.45, Math.sin(t * 1.5 + g.ph) * 0.1 - g.dir * 0.08, (1.55 + up * 0.65) * (1 + Math.sin(t * 3 + g.ph) * 0.02));
      if (up > 0) {
        boo.visible = true;
        boo.position.set(g.pos.x, g.pos.y + 1.25, g.pos.z);
        boo.scale.set(2.3 * up, 1.15 * up, 1);
      }
    });
    im.instanceMatrix.needsUpdate = true;
  });
  hitters.push((ray) => {
    for (const g of ghosts) {
      if (ray.ray.distanceSqToPoint(g.pos) > 0.95 * 0.95 || ghosts.some((o) => now - o.boo < 1.75)) continue;
      g.boo = now;
      return 'ghost';
    }
    return null;
  });

  // ---- a flutter of small round bats over the far side ----
  const m = Q.name === 'low' ? 4 : 7;
  const [bodyG, wingG] = batGeometries();
  const bodies = flock(bodyG, paintMat(0.35), m);
  const wings = flock(wingG, new THREE.MeshLambertMaterial({ color: '#7a5fb0', emissive: '#2a2048', side: THREE.DoubleSide }), m * 2);
  root.add(bodies, wings);
  const bats = Array.from({ length: m }, (_, i) => ({ ph: rnd() * 6.3, sp: 0.22 + rnd() * 0.12, rx: extent.x * (0.45 + rnd() * 0.55), rz: 2 + rnd() * 2.5, y: 3 + rnd() * 1.6, z: -extent.z - 0.5 - rnd() * 3, fl: 11 + rnd() * 4, k: 1.15 + (i % 3) * 0.2 }));
  anims.push((t) => {
    bats.forEach((b, i) => {
      const a = t * b.sp + b.ph, x = Math.sin(a) * b.rx, z = b.z + Math.sin(a * 2) * b.rz, y = b.y + Math.sin(t * 2.1 + b.ph) * 0.35;
      const yaw = Math.atan2(-Math.cos(a) * b.rx, -2 * Math.cos(a * 2) * b.rz), flap = Math.sin(t * b.fl + b.ph) * 0.75;
      put(bodies, i, x, y, z, yaw, 0, 0, b.k);
      for (const s of [1, -1]) put(wings, i * 2 + (s > 0 ? 0 : 1), x, y + 0.02, z, yaw, 0, s * flap, [s * b.k, b.k, b.k]);
    });
    bodies.instanceMatrix.needsUpdate = wings.instanceMatrix.needsUpdate = true;
  });

  // odd things on the ground: fallen leaves, stepping stones, small paw prints going nowhere
  groundBits(root, rnd, extent, freeGround(ctx), 16, (parts, x, z, r, i) => {
    if (i % 4 === 0) for (let k = 0; k < 5; k++) parts.push([flat(new THREE.CircleGeometry(0.05, 7)), '#4b3a78', x + k * 0.26 - 0.5, 0.008, z + (k % 2) * 0.16], ...[-1, 0, 1].map((q) => [flat(new THREE.CircleGeometry(0.02, 5)), '#4b3a78', x + k * 0.26 - 0.42, 0.008, z + (k % 2) * 0.16 + q * 0.045]));
    else if (i % 4 === 2) for (let k = 0; k < 3; k++) parts.push([cyl(0.13 + (k % 2) * 0.05, 0.16 + (k % 2) * 0.05, 0.03, 7), '#a79fc4', x + k * 0.34 - 0.34, 0.015, z + Math.sin(k * 2 + i) * 0.14]);
    else for (let k = 0; k < 6; k++) parts.push([flat(new THREE.CircleGeometry(0.075, 5)).scale(1.4, 1, 0.8), ['#ff8a3c', '#ffb347', '#c65bd0'][k % 3], x + (r() - 0.5) * 0.9, 0.01 + k * 0.001, z + (r() - 0.5) * 0.9, 0, r() * 6, 0]);
  });
}
