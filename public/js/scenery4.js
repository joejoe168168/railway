// The Funfair, world 17: its tents, carts and lamps (EXTRA_SCENERY4, used by makeScenery in models.js), the striped big
// top over its tunnels, and the rides that move: a big wheel, a merry-go-round, strings of fairy lights and popcorn
// that jumps out of its box (fairground, called by critters.js).
//
// Everything that stands still is painted: one mesh with a colour per corner and one material for the whole fair,
// so the board merges all of it into a single draw call. What moves is a handful of draw calls more.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { fxTime, shared } from './fx.js';
import { quality } from './quality.js';

const RED = '#ff4a5a', CREAM = '#fff5e2', GOLD = '#ffc53d', TEAL = '#1fc7b6', BLUE = '#3f7bff', PINK = '#ff7ac2', VIOLET = '#9a6bff';
const CARS = [RED, GOLD, TEAL, PINK, BLUE, '#ff9a3c', VIOLET, '#7ed957'];
const BULBS = ['#ffe08a', '#ff8fb8', '#8af0ff', '#ffe08a', '#b6ff9a', '#ffb36b'];

// Parts are built in plain colours (a colour name as material) and painted() turns them into one mesh.
let stillMat = null, globeMat = null;
const paintedMat = () => {
  if (!stillMat) { stillMat = shared(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65 })); stillMat.userData.still = true; } // still: world.js may merge it
  return stillMat;
};
// (glows only a little by day; at night the board turns it into a bright yellow lamp)
const globes = () => globeMat || (globeMat = shared(new THREE.MeshStandardMaterial({ color: '#fff3b0', emissive: '#ffd25a', emissiveIntensity: 0.6, roughness: 0.4 })));
function mesh(geo, m, x = 0, y = 0, z = 0) {
  const o = new THREE.Mesh(geo, typeof m === 'string' ? undefined : m);
  if (typeof m === 'string') o.userData.color = m;
  o.position.set(x, y, z);
  o.castShadow = o.receiveShadow = true;
  return o;
}
/** One painted mesh from a group of coloured parts (parts with a real material, like lamp globes, stay as they are). */
function painted(g, k = 1) {
  g.scale.setScalar(k);
  const parts = [], rest = [];
  g.updateMatrixWorld(true);
  g.traverse((o) => { if (o.isMesh) { if (o.userData.color) parts.push([o.geometry.applyMatrix4(o.matrixWorld), o.userData.color]); else { o.geometry.applyMatrix4(o.matrixWorld); o.position.set(0, 0, 0); rest.push(o); } } });
  const out = new THREE.Group();
  out.add(mesh(paint(parts, false), paintedMat()), ...rest);
  return out;
}

// ---------------------------------------------------------------- stripes
/**
 * A striped shell: `rings` ([radius, height, squareness]) joined up round `segs` wedges, odd and even wedges as two
 * geometries (one per colour). squareness 2 is a circle; the more, the closer to a square with rounded corners.
 */
function stripedShell(rings, segs, per = 1) {
  const out = [[], []];
  const at = ([r, y, p = 2], i) => {
    const a = (i / segs) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), k = r / (Math.abs(c) ** p + Math.abs(s) ** p) ** (1 / p);
    return [c * k, y, s * k];
  };
  for (let i = 0; i < segs; i++) {
    const to = out[Math.floor(i / per) % 2];
    for (let k = 0; k + 1 < rings.length; k++) {
      const a = at(rings[k], i), b = at(rings[k], i + 1), c = at(rings[k + 1], i), d = at(rings[k + 1], i + 1);
      to.push(...a, ...c, ...b);
      if (rings[k + 1][0] > 1e-4) to.push(...b, ...c, ...d);
    }
  }
  return out.map((pos) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    return g;
  });
}
/** The two halves of a striped shell as meshes in `g`. */
function addStripes(g, shell, colors, y = 0) { shell.forEach((geo, i) => g.add(mesh(geo, colors[i], 0, y, 0))); }

function pennant(g, x, y, z, color, k = 1) {
  g.add(mesh(new THREE.CylinderGeometry(0.022 * k, 0.022 * k, 0.5 * k, 5), CREAM, x, y + 0.22 * k, z));
  g.add(mesh(new THREE.SphereGeometry(0.05 * k, 8, 6), GOLD, x, y + 0.48 * k, z));
  g.add(mesh(new THREE.ConeGeometry(0.12 * k, 0.36 * k, 4).rotateZ(-Math.PI / 2).scale(1, 1, 0.3), color, x + 0.19 * k, y + 0.35 * k, z));
}

/** The big top over one hidden tile (see models.js tunnelHill): red and cream stripes, a scalloped edge and a flag. */
export function bigTopHill([side, top], rnd) {
  const g = new THREE.Group();
  const wall = 1.2 + rnd() * 0.08, peak = 2.25 + rnd() * 0.25;
  // straight walls that almost fill the tile, an edge that juts out, then a roof that swoops up to the pole
  addStripes(g, stripedShell([[1.0, 0, 9], [1.0, wall, 9]], 24, 1), [side, top]);
  addStripes(g, stripedShell([[1.0, wall - 0.13, 9], [1.05, wall - 0.13, 9], [1.05, wall + 0.05, 9], [0.62, wall + (peak - wall) * 0.42, 4], [0.27, wall + (peak - wall) * 0.76, 2.4], [0.05, peak, 2]], 24, 1), [top, side]);
  pennant(g, 0, peak - 0.06, 0, rnd() < 0.5 ? TEAL : GOLD, 1.25);
  return painted(g);
}

function bigTop(rnd) {
  // a little round tent, each in its own two colours
  const g = new THREE.Group();
  const [a, b] = [[RED, CREAM], [BLUE, GOLD], [TEAL, CREAM], [VIOLET, '#ffd9ef']][Math.floor(rnd * 4)];
  addStripes(g, stripedShell([[0.52, 0], [0.55, 0.42]], 16), [a, b]);
  addStripes(g, stripedShell([[0.55, 0.36], [0.64, 0.36], [0.62, 0.46], [0.3, 0.74], [0.04, 1.08]], 16), [b, a]);
  g.add(mesh(new THREE.ConeGeometry(0.2, 0.42, 4).scale(1, 1, 0.25), '#5a3a6a', 0, 0.2, 0.52)); // the way in
  pennant(g, 0, 1.02, 0, b === CREAM ? GOLD : RED, 0.75);
  return g;
}

function popcorn() {
  // a giant striped box of popcorn on a little cart, heaped up so it reads from above
  const g = new THREE.Group();
  g.add(mesh(new THREE.BoxGeometry(0.72, 0.1, 0.56), '#8a5a3a', 0, 0.2, 0));
  for (const x of [-0.24, 0.24]) for (const z of [-0.3, 0.3]) {
    g.add(mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.06, 12).rotateX(Math.PI / 2), GOLD, x, 0.13, z));
    g.add(mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.08, 8).rotateX(Math.PI / 2), RED, x, 0.13, z));
  }
  addStripes(g, stripedShell([[0.24, 0, 7], [0.36, 0.52, 7]], 16), [RED, CREAM], 0.25);
  const corn = ['#fff3c9', '#ffe289', '#fffaf0'];
  for (let i = 0; i < 15; i++) {
    const a = i * 2.4, r = i < 9 ? 0.27 : i < 14 ? 0.14 : 0;
    g.add(mesh(new THREE.IcosahedronGeometry(0.105 + (i % 3) * 0.012, 0).rotateY(i), corn[i % 3], Math.cos(a) * r, 0.79 + (i < 9 ? 0 : i < 14 ? 0.1 : 0.19), Math.sin(a) * r));
  }
  return g;
}

function floss() {
  // candy floss: three big soft clouds on paper cones, on a pink cart
  const g = new THREE.Group();
  g.add(mesh(new THREE.BoxGeometry(0.8, 0.3, 0.48), '#ff9ed2', 0, 0.32, 0));
  g.add(mesh(new THREE.BoxGeometry(0.88, 0.05, 0.56), CREAM, 0, 0.49, 0));
  for (const x of [-0.24, 0, 0.24]) g.add(mesh(new THREE.BoxGeometry(0.1, 0.3, 0.5), CREAM, x, 0.32, 0));
  for (const x of [-0.28, 0.28]) for (const z of [-0.25, 0.25]) g.add(mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.06, 12).rotateX(Math.PI / 2), TEAL, x, 0.14, z));
  [['#ff9fd6', -0.27, 0.02], ['#9fe6ff', 0.02, -0.1], ['#ffd0ec', 0.28, 0.05]].forEach(([c, x, z], i) => {
    g.add(mesh(new THREE.ConeGeometry(0.07, 0.3, 8).rotateX(Math.PI), CREAM, x, 0.62, z));
    const y = 0.86 + (i % 2) * 0.08;
    for (const [dx, dy, dz, r] of [[0, 0, 0, 0.17], [0.07, 0.1, 0.02, 0.12], [-0.06, 0.09, 0.04, 0.12]]) g.add(mesh(new THREE.IcosahedronGeometry(r, 1), c, x + dx, y + dy, z + dz));
  });
  return g;
}

function drum(rnd) {
  // a circus podium with a star ball on top
  const g = new THREE.Group();
  const [a, b] = [[BLUE, GOLD], [RED, CREAM], [VIOLET, GOLD]][Math.floor(rnd * 3)];
  addStripes(g, stripedShell([[0.44, 0.03], [0.36, 0.34]], 12), [a, b]);
  for (const [r, y] of [[0.45, 0.03], [0.375, 0.35]]) g.add(mesh(new THREE.TorusGeometry(r, 0.035, 5, 20).rotateX(Math.PI / 2), GOLD, 0, y, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.03, 16), CREAM, 0, 0.35, 0));
  // the ball: gores of colour with a cap
  const R = 0.23, rings = Array.from({ length: 7 }, (_, i) => { const t = (i / 6) * Math.PI; return [Math.max(1e-5, Math.sin(t) * R), -Math.cos(t) * R]; });
  addStripes(g, stripedShell(rings, 12, 2), [rnd > 0.5 ? TEAL : RED, CREAM], 0.59);
  g.add(mesh(new THREE.SphereGeometry(0.06, 8, 5), GOLD, 0, 0.81, 0));
  return g;
}

/** A fairground lamp post: barber stripes and a cluster of three globes (they glow at night like every lamp). */
function fairLamp() {
  const g = new THREE.Group();
  for (let i = 0; i < 5; i++) g.add(mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.19, 7), i % 2 ? CREAM : RED, 0, 0.12 + i * 0.19, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.12, 0.15, 0.08, 10), GOLD, 0, 0.04, 0));
  g.add(mesh(new THREE.TorusGeometry(0.17, 0.025, 5, 14, Math.PI).rotateZ(Math.PI), GOLD, 0, 1.12, 0));
  for (const [x, y] of [[-0.17, 1.2], [0.17, 1.2], [0, 1.3]]) g.add(mesh(new THREE.SphereGeometry(0.1, 10, 8), globes(), x, y, 0));
  return g;
}

// ---------------------------------------------------------------- the rides
const HUB = 3.35, WHEEL_R = 2.3, SEATS = 8; // the big wheel
const ROOF_R = 1.42, HORSES = 6;            // the merry-go-round

/** What stands still of the big wheel: its two A-shaped legs, the platform and the steps. */
function bigWheel() {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(1.7, 1.78, 0.14, 24).scale(1.05, 1, 0.75), VIOLET, 0, 0.07, 0));
  g.add(mesh(new THREE.CylinderGeometry(1.5, 1.55, 0.1, 24).scale(1.05, 1, 0.72), CREAM, 0, 0.18, 0));
  g.add(mesh(new THREE.BoxGeometry(1.0, 0.12, 0.5), GOLD, 0, 0.08, 1.35));
  for (const z of [-0.62, 0.62]) for (const s of [-1, 1]) {
    const len = Math.hypot(1.15, HUB - 0.2), leg = mesh(new THREE.CylinderGeometry(0.075, 0.1, len, 8), s > 0 ? CREAM : RED, s * 0.575, (HUB + 0.2) / 2, z);
    leg.rotation.z = Math.atan2(1.15, HUB - 0.2) * s;
    g.add(leg);
  }
  g.add(mesh(new THREE.CylinderGeometry(0.1, 0.1, 1.4, 10).rotateX(Math.PI / 2), GOLD, 0, HUB, 0));
  return g;
}
/** What stands still of the merry-go-round: its round stage. */
function carousel() {
  const g = new THREE.Group();
  addStripes(g, stripedShell([[1.72, 0], [1.66, 0.2]], 28), [RED, CREAM]);
  g.add(mesh(new THREE.TorusGeometry(1.66, 0.045, 5, 32).rotateX(Math.PI / 2), GOLD, 0, 0.2, 0));
  return g;
}

const SIZE = { bigTop: 1.35, popcorn: 1.12, floss: 1.12, drum: 1.2, fairLamp: 1.25 };
export const EXTRA_SCENERY4 = Object.fromEntries(Object.entries({ bigTop, popcorn, floss, drum, fairLamp, bigWheel, carousel }).map(([k, make]) => [k, (rnd) => painted(make(rnd), SIZE[k])]));

// One vertex-coloured geometry from [geometry, colour] parts (their positions already baked in).
function paint(parts, normals = true) {
  const geos = parts.map(([src, color]) => {
    const g = src.index ? src.toNonIndexed() : src;
    const c = new THREE.Color(color), n = g.attributes.position.count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.toArray(col, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.deleteAttribute('uv');
    return g;
  });
  const merged = mergeGeometries(geos);
  for (const g of geos) g.dispose();
  if (normals) merged.computeVertexNormals(); // flat facets on the rides
  return merged;
}

function wheelGeometry() {
  const parts = [];
  for (const z of [-0.36, 0.36]) {
    parts.push([new THREE.TorusGeometry(WHEEL_R, 0.075, 6, 48).translate(0, 0, z), RED], [new THREE.TorusGeometry(WHEEL_R * 0.62, 0.045, 5, 36).translate(0, 0, z), GOLD]);
    for (let i = 0; i < SEATS; i++) parts.push([new THREE.BoxGeometry(0.07, WHEEL_R, 0.05).translate(0, WHEEL_R / 2, z).rotateZ((i / SEATS) * Math.PI * 2), i % 2 ? CREAM : TEAL]);
  }
  for (let i = 0; i < SEATS; i++) parts.push([new THREE.CylinderGeometry(0.04, 0.04, 0.78, 6).rotateX(Math.PI / 2).translate(0, WHEEL_R, 0).rotateZ((i / SEATS) * Math.PI * 2), GOLD]);
  // the hub, with a big gold star facing you
  parts.push([new THREE.CylinderGeometry(0.42, 0.42, 0.9, 16).rotateX(Math.PI / 2), VIOLET]);
  const star = new THREE.Shape();
  for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2 + Math.PI / 2, r = i % 2 ? 0.2 : 0.44; star[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); }
  parts.push([new THREE.ExtrudeGeometry(star, { depth: 0.1, bevelEnabled: false }).translate(0, 0, 0.45), GOLD]);
  return paint(parts);
}
function seatGeometry() {
  // hangs from its pivot (the origin): a tub with two passengers, two rods and a pointed canopy; white takes the car's colour
  const w = '#ffffff', skin = '#ffd9b0';
  return paint([
    [new THREE.CylinderGeometry(0.33, 0.24, 0.3, 12).translate(0, -0.56, 0), w],
    [new THREE.TorusGeometry(0.33, 0.035, 5, 14).rotateX(Math.PI / 2).translate(0, -0.41, 0), '#fff2c8'],
    [new THREE.ConeGeometry(0.4, 0.24, 12).translate(0, 0.08, 0), w],
    [new THREE.SphereGeometry(0.06, 8, 6).translate(0, 0.22, 0), '#fff2c8'],
    ...[-0.3, 0.3].map((x) => [new THREE.CylinderGeometry(0.02, 0.02, 0.45, 5).translate(x, -0.2, 0), '#fff2c8']),
    ...[-0.12, 0.12].flatMap((x) => [[new THREE.SphereGeometry(0.1, 8, 6).translate(x, -0.3, 0.04), skin], [new THREE.SphereGeometry(0.014, 5, 4).translate(x - 0.035, -0.29, 0.135), '#222222'], [new THREE.SphereGeometry(0.014, 5, 4).translate(x + 0.035, -0.29, 0.135), '#222222']]),
  ]);
}
function carouselGeometry() {
  const [a, b] = stripedShell([[ROOF_R, 1.72], [ROOF_R + 0.06, 1.74], [ROOF_R + 0.02, 1.9], [0.75, 2.2], [0.2, 2.62], [1e-5, 2.72]], 24);
  const [under] = stripedShell([[ROOF_R, 1.72], [1e-5, 1.72]], 24, 24); // (seen from the ride-along camera)
  const [d1, d2] = stripedShell([[0.42, 0.2], [0.42, 1.74]], 12);
  const parts = [[a, RED], [b, CREAM], [under, '#ffd9a0'], [d1, GOLD], [d2, TEAL], [new THREE.CylinderGeometry(1.58, 1.58, 0.08, 28).translate(0, 0.22, 0), '#e8b06a'], [new THREE.SphereGeometry(0.13, 10, 8).translate(0, 2.78, 0), GOLD]];
  for (let i = 0; i < HORSES; i++) { const t = (i / HORSES) * Math.PI * 2; parts.push([new THREE.CylinderGeometry(0.03, 0.03, 1.5, 6).translate(Math.cos(t) * 1.16, 0.98, Math.sin(t) * 1.16), GOLD]); }
  for (let i = 0; i < 24; i++) { const t = ((i + 0.5) / 24) * Math.PI * 2; parts.push([new THREE.SphereGeometry(0.075, 6, 4).scale(1, 1.3, 1).translate(Math.cos(t) * ROOF_R, 1.7, Math.sin(t) * ROOF_R), i % 2 ? GOLD : CREAM]); }
  return paint(parts);
}
function horseGeometry() {
  // facing +x; white parts take the horse's own colour
  const w = '#ffffff', hair = '#ffe3a0';
  const leg = (x, z, a) => [new THREE.CylinderGeometry(0.035, 0.03, 0.3, 5).translate(0, -0.15, 0).rotateZ(a).translate(x, -0.08, z), w];
  return paint([
    [new THREE.CapsuleGeometry(0.13, 0.26, 3, 8).rotateZ(Math.PI / 2), w],
    [new THREE.CapsuleGeometry(0.07, 0.2, 3, 7).rotateZ(-0.6).translate(0.25, 0.18, 0), w],
    [new THREE.CapsuleGeometry(0.06, 0.12, 3, 7).rotateZ(-1.95).translate(0.37, 0.28, 0), w],
    [new THREE.BoxGeometry(0.06, 0.26, 0.05).rotateZ(-0.6).translate(0.19, 0.25, 0), hair],
    [new THREE.CapsuleGeometry(0.035, 0.18, 2, 6).rotateZ(0.5).translate(-0.29, -0.02, 0), hair],
    [new THREE.BoxGeometry(0.2, 0.06, 0.25).translate(-0.02, 0.12, 0), '#8a4bd8'],
    leg(0.17, 0.07, 0.9), leg(0.17, -0.07, 0.5), leg(-0.17, 0.07, -0.7), leg(-0.17, -0.07, -0.35),
    ...[-1, 1].map((s) => [new THREE.SphereGeometry(0.02, 5, 4).translate(0.36, 0.32, s * 0.055), '#222222']),
  ]);
}

let bulbTex = null;
function bulbTexture() {
  if (bulbTex) return bulbTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d'), g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  // a hard bright bulb in the middle, a soft halo round it (the halo only shows once the lights are on)
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.3, 'rgba(255,255,255,1)'); g.addColorStop(0.36, 'rgba(255,255,255,0.42)'); g.addColorStop(0.6, 'rgba(255,255,255,0.14)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  bulbTex = new THREE.CanvasTexture(c);
  return shared(bulbTex);
}
/**
 * Bulbs as points, one draw call per call: list of [x, y, z]. `on` (0 day … 1 night) is how strongly they shine; they
 * twinkle one after the other round the ride. material.userData.boost (a uniform) flashes them faster and brighter.
 */
function bulbs(list, on, size) {
  const n = list.length, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), ph = new Float32Array(n), c = new THREE.Color();
  list.forEach((p, i) => { pos.set(p, i * 3); c.set(BULBS[i % BULBS.length]).toArray(col, i * 3); ph[i] = i; });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('ph', new THREE.BufferAttribute(ph, 1));
  const boost = { value: 0 }, still = { value: 0 };
  const m = new THREE.PointsMaterial({ size: size * (1 + on * 2.4), map: bulbTexture(), vertexColors: true, transparent: true, depthWrite: false, alphaTest: on ? 0 : 0.6, blending: on ? THREE.AdditiveBlending : THREE.NormalBlending, toneMapped: false });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uTime: fxTime, uBoost: boost, uStill: still });
    sh.vertexShader = 'attribute float ph; uniform float uTime, uBoost, uStill;\n' + sh.vertexShader
      .replace('#include <color_vertex>', /* glsl */`#include <color_vertex>
        float blink = 0.5 + 0.5 * sin(ph * 2.1 - uTime * (2.0 + 9.0 * uBoost));
        blink = mix(blink, 0.7, uStill);
        vColor.rgb *= ${(0.95 - on * 0.35).toFixed(2)} + blink * ${(0.1 + on * 0.55).toFixed(2)} + uBoost * 0.5;`)
      .replace('gl_PointSize = size;', 'gl_PointSize = size * (0.9 + 0.2 * blink + 0.5 * uBoost);');
  };
  m.customProgramCacheKey = () => 'bulbs' + on;
  const p = new THREE.Points(geo, m);
  p.frustumCulled = false;
  p.renderOrder = 2;
  p.raycast = () => {};
  p.userData = { boost, still };
  return p;
}

/** Posts, sagging strings, little flags and bulbs along the back and the two sides of the island. */
function lightStrings(extent, stations) {
  const X = extent.x - 0.22, Z = extent.z - 0.22, TOP = 2.05, parts = [], lamps = [];
  const segs = 8, at = new THREE.Vector3(), prev = new THREE.Vector3();
  for (const [ax, az, bx, bz, tilt] of [[-X, Z - 1.5, -X, -Z, 1], [-X, -Z, X, -Z, 0], [X, -Z, X, Z - 1.5, -1]]) {
    const len = Math.hypot(bx - ax, bz - az), n = Math.max(2, Math.round(len / 4.4)), dx = (bx - ax) / len, dz = (bz - az) / len;
    // where the posts go: evenly, but never on a line that runs off the island here
    const us = Array.from({ length: n + 1 }, (_, i) => {
      let u = (i / n) * len;
      if (i && i < n) for (const s of stations) {
        const along = (s.x - ax) * dx + (s.z - az) * dz, off = Math.abs((s.x - ax) * dz - (s.z - az) * dx);
        if (off < 4.5 && Math.abs(along - u) < 1.5) u = along + (u < along ? -1.5 : 1.5);
      }
      return u;
    });
    us.forEach((u, i) => {
      const x = ax + dx * u, z = az + dz * u;
      if (i < n || tilt === -1) {
        for (let k = 0; k < 4; k++) parts.push([new THREE.CylinderGeometry(0.05, 0.055, TOP / 4, 6).translate(x, TOP / 8 + (k * TOP) / 4, z), k % 2 ? CREAM : RED]);
        parts.push([new THREE.SphereGeometry(0.11, 8, 6).translate(x, TOP + 0.05, z), GOLD]);
      }
      if (i === n) return;
      const span = us[i + 1] - u, sag = 0.16 * span ** 0.75;
      for (let k = 0; k <= segs; k++) {
        const t = k / segs;
        at.set(x + dx * span * t, TOP - sag * 4 * t * (1 - t), z + dz * span * t);
        if (k) {
          const mx = (at.x + prev.x) / 2, my = (at.y + prev.y) / 2, mz = (at.z + prev.z) / 2, l = at.distanceTo(prev);
          parts.push([new THREE.BoxGeometry(l, 0.03, 0.03).rotateZ(Math.atan2(at.y - prev.y, l)).rotateY(-Math.atan2(dz, dx)).translate(mx, my, mz), '#5a4a6a']);
          // a pennant under each piece of string; along the sides they blow outwards, so you see them from above
          const flag = new THREE.BufferGeometry(), w = 0.19;
          flag.setAttribute('position', new THREE.Float32BufferAttribute([-w, 0, 0, w, 0, 0, 0, -0.44, 0], 3));
          flag.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
          parts.push([flag.rotateX(tilt ? tilt * -0.95 : 0.35).rotateY(-Math.atan2(dz, dx)).translate(mx, my - 0.02, mz), [RED, GOLD, TEAL, PINK, BLUE][(k + i * 2) % 5]]);
        }
        if (k < segs) lamps.push([at.x, at.y + 0.02, at.z]);
        prev.copy(at);
      }
    });
  }
  return { geo: paint(parts), lamps };
}

const DIM = { day: 0, sunset: 0.6, night: 1 };
const calmNow = () => !!quality.calm; // Settings: Less motion

/**
 * Everything at the funfair that moves. The still halves of the rides (and the carts) are already in `root` as
 * scenery, by name. Tap the big wheel: it lights up and whirls; the merry-go-round: it gallops; a popcorn box: it
 * erupts. Adds to `anims` and `hitters` ('wheel' | 'carousel' | 'popcorn'); returns { wheel, carousel, popcorn, hit }.
 */
export function fairground({ root, rnd, extent, Q, blocked = [], tod = 'day', anims = [], hitters = [] }) {
  const low = Q.name === 'low', on = DIM[tod] ?? 0, out = {};
  const find = (name) => root.children.filter((o) => o.name === name);
  // painted things that keep a little light of their own when it is dark
  const paintM = (o = {}) => new THREE.MeshLambertMaterial({ vertexColors: true, emissive: '#ffffff', emissiveIntensity: 0, ...o });
  const glowing = (m) => { // the glow has to take each part's own paint, or it would just look foggy
    if (on) m.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `totalEmissiveRadiance += diffuseColor.rgb * ${(on * 0.3).toFixed(2)};`); };
    m.customProgramCacheKey = () => 'fair' + on;
    m.emissive.set('#000000');
    return m;
  };
  const add = (o, parent = root, cast = !low) => { o.castShadow = cast; o.userData.noNight = true; parent.add(o); return o; };
  const instanced = (geo, m, n, parent, cast) => { const im = add(new THREE.InstancedMesh(geo, m, n), parent, cast); im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.frustumCulled = false; return im; };
  const dummy = new THREE.Object3D(), col = new THREE.Color(), solid = glowing(paintM());
  let now = 0, last = 0;
  const step = (t) => { const dt = Math.min(0.1, Math.max(0, t - last)); last = now = t; return dt; };
  // a tapped ride speeds up, keeps going a while and slows down again; 0..1
  const rush = (at, len) => { const k = now - at; return k < 0 || k > len ? 0 : Math.min(1, k / 0.5, (len - k) / 1.2); };

  const stations = blocked.filter((b) => b.r >= 3);
  const line = lightStrings(extent, stations);
  add(new THREE.Mesh(line.geo, glowing(paintM({ side: THREE.DoubleSide }))));
  const lights = [bulbs(line.lamps, on, 0.26)];
  root.add(lights[0]);

  const [wheelBase] = find('bigWheel');
  if (wheelBase) {
    const w = out.wheel = { at: -99, angle: rnd() * 6.3, k: wheelBase.scale.x, pos: wheelBase.position.clone().setY(HUB * wheelBase.scale.x) };
    const grp = new THREE.Group();
    grp.position.copy(w.pos);
    grp.scale.setScalar(w.k);
    root.add(grp);
    add(new THREE.Mesh(wheelGeometry(), solid), grp);
    const rim = [];
    for (const [r, n] of [[WHEEL_R, 32], [WHEEL_R * 0.62, 16]]) for (let i = 0; i < n; i++) rim.push([Math.cos((i / n) * Math.PI * 2) * r, Math.sin((i / n) * Math.PI * 2) * r, 0.47]);
    const l = bulbs(rim, on, 0.27);
    lights.push(l);
    grp.add(l);
    const cars = instanced(seatGeometry(), solid, SEATS, root);
    for (let i = 0; i < SEATS; i++) cars.setColorAt(i, col.set(CARS[i % CARS.length]));
    anims.push((t) => {
      const dt = step(t), calm = calmNow(), k = rush(w.at, 4);
      w.angle -= dt * (calm ? 0.1 + k * 0.4 : 0.22 + k * 2.6);
      grp.rotation.z = w.angle;
      l.userData.boost.value = calm ? 0 : k;
      for (let i = 0; i < SEATS; i++) {
        const a = w.angle + (i / SEATS) * Math.PI * 2 + Math.PI / 2;
        dummy.position.set(w.pos.x + Math.cos(a) * WHEEL_R * w.k, w.pos.y + Math.sin(a) * WHEEL_R * w.k, w.pos.z);
        dummy.rotation.set(0, 0, calm ? 0 : Math.sin(t * 1.6 + i) * 0.05 + k * Math.sin(t * 5 + i) * 0.28); // they swing when it whirls
        dummy.scale.setScalar(w.k);
        dummy.updateMatrix();
        cars.setMatrixAt(i, dummy.matrix);
      }
      cars.instanceMatrix.needsUpdate = true;
      for (const b of lights) b.userData.still.value = calm ? 1 : 0;
      lights[0].userData.boost.value = calm ? 0 : k * 0.5;
    });
  }

  const [stage] = find('carousel');
  if (stage) {
    const c = out.carousel = { at: -99, angle: rnd() * 6.3, pos: stage.position.clone().setY(1.2) };
    const grp = new THREE.Group();
    grp.position.copy(stage.position);
    root.add(grp);
    add(new THREE.Mesh(carouselGeometry(), solid), grp);
    const l = bulbs(Array.from({ length: 24 }, (_, i) => [Math.cos((i / 24) * Math.PI * 2) * (ROOF_R + 0.1), 1.84, Math.sin((i / 24) * Math.PI * 2) * (ROOF_R + 0.1)]), on, 0.22);
    lights.push(l);
    grp.add(l);
    const herd = instanced(horseGeometry(), solid, HORSES, grp);
    for (let i = 0; i < HORSES; i++) herd.setColorAt(i, col.set(['#ffffff', '#ffb3d6', '#a8ecff', '#ffe08a', '#d9c2ff', '#b9f2c4'][i]));
    let gallop = 0, before = 0;
    anims.push((t) => {
      const dt = Math.min(0.1, Math.max(0, t - before)), calm = calmNow();
      before = now = t;
      const k = rush(c.at, 3.6), sp = calm ? 0.12 + k * 0.4 : 0.4 + k * 2.4;
      c.angle += dt * sp;
      gallop += dt * (calm ? 0.6 : 2.2 + k * 7);
      grp.rotation.y = c.angle;
      l.userData.boost.value = calm ? 0 : k;
      for (let i = 0; i < HORSES; i++) {
        const a = (i / HORSES) * Math.PI * 2, up = Math.sin(gallop + i * 2.1);
        dummy.position.set(Math.cos(a) * 1.16, 0.82 + up * 0.16, Math.sin(a) * 1.16);
        dummy.rotation.set(0, Math.PI / 2 - a, Math.cos(gallop + i * 2.1) * 0.12); // nose first, the way the ring turns
        dummy.scale.setScalar(1.25);
        dummy.updateMatrix();
        herd.setMatrixAt(i, dummy.matrix);
      }
      herd.instanceMatrix.needsUpdate = true;
    });
  }

  const boxes = find('popcorn').map((o) => ({ pos: o.position.clone().setY(0.85 * SIZE.popcorn * o.scale.y), k: SIZE.popcorn * o.scale.x, at: -99, hop: rnd() * 6 }));
  if (boxes.length) {
    // one pool of popcorn: a tapped box throws up all of it; now and then a box lets one or two jump by themselves
    const N = low ? 26 : 44, corn = instanced(new THREE.IcosahedronGeometry(0.12, 0), new THREE.MeshLambertMaterial({ color: '#fff0b8', emissive: '#ffe9a0', emissiveIntensity: 0.25, flatShading: true }), N, root, false);
    const bits = Array.from({ length: N }, () => ({ v: new THREE.Vector3(), from: new THREE.Vector3(), at: -99, life: 1 }));
    const toss = (b, i, power, delay) => {
      const a = rnd() * Math.PI * 2, q = bits[i], r = (0.3 + rnd() * 1.1) * power;
      q.from.copy(b.pos); q.at = now + delay; q.life = 0.9 + power * 0.7;
      q.v.set(Math.cos(a) * r, (2.6 + rnd() * 2.6) * (0.55 + power * 0.45), Math.sin(a) * r);
    };
    corn.count = 0;
    let next = 2, turn = 0;
    anims.push((t) => {
      now = t;
      if (t > next && !calmNow()) { // a tease
        next = t + 1.6 + rnd() * 2.4;
        const b = boxes[Math.floor(rnd() * boxes.length)];
        if (t - b.at > 3) for (let i = 0; i < 2; i++) { turn = (turn + 1) % N; if (t - bits[turn].at > bits[turn].life) toss(b, turn, 0.15, i * 0.15); }
      }
      let n = 0;
      for (const q of bits) {
        const k = t - q.at;
        if (k < 0 || k > q.life) continue;
        dummy.position.copy(q.from).addScaledVector(q.v, k);
        dummy.position.y -= 4.6 * k * k;
        if (dummy.position.y < 0.08) dummy.position.y = 0.08; // it lies on the grass for a moment
        dummy.rotation.set(k * 7, k * 5, 0);
        dummy.scale.setScalar(Math.min(1, k * 12, (q.life - k) * 5) * 1.25);
        dummy.updateMatrix();
        corn.setMatrixAt(n++, dummy.matrix);
      }
      if (n || corn.count) { corn.count = n; corn.instanceMatrix.needsUpdate = true; }
    });
    out.popcorn = { boxes, corn, burst(b) { b.at = now; const calm = calmNow(); bits.forEach((_, i) => toss(b, i, calm ? 0.35 : 1, (i / N) * 0.9)); } };
  }

  const p = new THREE.Vector3();
  /** Where the ray crosses the upright plane through `at`, or null. */
  const onPlane = (ray, at) => { const { origin: o, direction: d } = ray.ray, k = (at.z - o.z) / (d.z || 1e-6); return k > 0 ? p.copy(o).addScaledVector(d, k) : null; };
  out.hit = (ray) => {
    for (const b of boxes) if (ray.ray.distanceSqToPoint(p.copy(b.pos).setY(b.pos.y * 0.8)) < (0.62 * b.k) ** 2 && now - b.at > 2.2) { out.popcorn.burst(b); return 'popcorn'; }
    const w = out.wheel, c = out.carousel;
    if (w && now - w.at > 3.4) { const q = onPlane(ray, w.pos); if (q && q.y > -0.2 && Math.hypot(q.x - w.pos.x, q.y - w.pos.y) < WHEEL_R * w.k + 0.5) { w.at = now; return 'wheel'; } }
    if (c && now - c.at > 3 && ray.ray.distanceSqToPoint(c.pos) < 1.75 ** 2) { c.at = now; return 'carousel'; }
    return null;
  };
  hitters.push(out.hit);
  return out;
}
