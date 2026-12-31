// Little animals and things on the move around the board: butterflies fluttering about just above
// the grass (tap one and it flies off), a flock of birds circling high up, tumbleweeds in the desert,
// hot-air balloons drifting in the far sky, ducks paddling on the ponds and penguins waddling round
// Snowy Peaks (tap a duck or a penguin too). Each kind is one instanced mesh (a winged animal uses two
// instances, one per wing; a duck or a penguin is one merged, vertex-coloured shape), so a whole flock
// is a single draw call.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { critters3 } from './scenery3.js';
import { fairground } from './scenery4.js';
import { shared } from './fx.js';

const WINGS = ['#ff8a3d', '#ffd23f', '#5ec8f2', '#ff6fa8', '#b388ff', '#ffffff'];

function wingGeometry() {
  // a rounded two-lobed wing, its root along the body (x = 0), lying flat
  const s = new THREE.Shape();
  s.moveTo(0, 0.02);
  s.bezierCurveTo(0.05, 0.2, 0.3, 0.26, 0.3, 0.1);
  s.bezierCurveTo(0.31, 0.02, 0.22, 0, 0.16, -0.01);
  s.bezierCurveTo(0.24, -0.06, 0.22, -0.2, 0.1, -0.17);
  s.bezierCurveTo(0.04, -0.15, 0, -0.08, 0, -0.04);
  const g = new THREE.ShapeGeometry(s, 4);
  g.rotateX(-Math.PI / 2);
  return g;
}

function birdWingGeometry() {
  // a swept-back triangle with a bend
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -0.1, 0, 0, 0.12, 0.28, 0.03, -0.02, 0.28, 0.03, -0.02, 0, 0, 0.12, 0.62, -0.02, 0.16], 3));
  g.computeVertexNormals();
  return g;
}

// One vertex-coloured geometry from parts: [geometry, colour, x, y, z, sx, sy, sz].
function painted(parts) {
  const geos = parts.map(([g, color, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1]) => {
    g = g.index ? g.toNonIndexed() : g;
    g.scale(sx, sy, sz).translate(x, y, z);
    const c = new THREE.Color(color), n = g.attributes.position.count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.toArray(col, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.deleteAttribute('uv');
    return g;
  });
  const merged = mergeGeometries(geos);
  merged.computeVertexNormals();
  return merged;
}

function toyPlaneGeometries() {
  // a wind-up toy biplane facing -z: red body, yellow and blue wings, a pilot, a brass wind-up key
  const box = (x, y, z) => new THREE.BoxGeometry(x, y, z);
  const body = painted([
    [box(0.22, 0.22, 0.9), '#ff5a5f', 0, 0, 0],
    [new THREE.CylinderGeometry(0.14, 0.12, 0.14, 10).rotateX(Math.PI / 2), '#ffd23f', 0, 0, -0.5],
    [box(1.3, 0.04, 0.28), '#ffd23f', 0, -0.08, -0.12],
    [box(1.3, 0.04, 0.28), '#3a86ff', 0, 0.24, -0.12],
    ...[-0.45, 0.45].flatMap((x) => [[box(0.03, 0.32, 0.03), '#ffffff', x, 0.08, -0.04], [box(0.03, 0.32, 0.03), '#ffffff', x, 0.08, -0.2]]),
    [box(0.03, 0.22, 0.18), '#3a86ff', 0, 0.16, 0.38],
    [box(0.46, 0.03, 0.15), '#ffd23f', 0, 0.02, 0.4],
    [new THREE.SphereGeometry(0.08, 8, 6), '#ffcf9e', 0, 0.16, 0.08],
    [new THREE.SphereGeometry(0.085, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2), '#8d5a3b', 0, 0.17, 0.08], // leather cap
    ...[-0.12, 0.12].map((x) => [new THREE.CylinderGeometry(0.07, 0.07, 0.04, 10).rotateZ(Math.PI / 2), '#2a2a3a', x, -0.2, -0.22]),
    [box(0.03, 0.14, 0.03), '#c9a227', 0, 0.17, 0.26],          // wind-up key: stem
    [box(0.2, 0.1, 0.03), '#e8c547', 0, 0.27, 0.26],            // and its wings
  ]);
  const prop = painted([
    [box(0.05, 0.56, 0.03), '#6b4a2e', 0, 0, 0],
    [new THREE.SphereGeometry(0.05, 8, 6), '#ff5a5f', 0, 0, -0.02],
  ]);
  return [body, prop];
}

function helicopterGeometries() {
  // a little yellow helicopter facing -z: round cabin with a bubble window, tail boom, skids
  const box = (x, y, z) => new THREE.BoxGeometry(x, y, z);
  const body = painted([
    [new THREE.SphereGeometry(0.36, 14, 10), '#ffc93c', 0, 0, 0, 1, 0.9, 1.25],
    [new THREE.SphereGeometry(0.26, 12, 8), '#9fdcff', 0, 0.06, -0.24, 1.05, 0.85, 0.8],          // bubble window
    [box(0.1, 0.1, 0.8), '#ffc93c', 0, 0.06, 0.66],                                                 // tail boom
    [box(0.04, 0.26, 0.18), '#e8503a', 0, 0.16, 1.02],                                              // tail fin
    [box(0.03, 0.22, 0.04), '#3a3a46', 0.05, 0.12, 1.04],                                           // tail rotor
    [new THREE.CylinderGeometry(0.06, 0.06, 0.12, 8), '#3a3a46', 0, 0.38, 0],                      // rotor mast
    [box(0.72, 0.06, 0.08), '#e8503a', 0, -0.06, 0],                                                // a red band
    ...[-0.22, 0.22].flatMap((x) => [
      [box(0.04, 0.04, 0.9), '#3a3a46', x, -0.42, -0.02],                                           // skids
      [box(0.03, 0.16, 0.03), '#3a3a46', x * 0.8, -0.33, -0.2],
      [box(0.03, 0.16, 0.03), '#3a3a46', x * 0.8, -0.33, 0.16],
    ]),
  ]);
  const rotor = painted([
    [box(1.7, 0.02, 0.1), '#4a4a58', 0, 0, 0],
    [box(0.1, 0.02, 1.7), '#4a4a58', 0, 0, 0],
    [new THREE.CylinderGeometry(0.07, 0.07, 0.06, 8), '#e8503a', 0, 0.02, 0],
  ]);
  return [body, rotor];
}

function volcanoGeometry() {
  // a volcano on its own floating island: a dark cone with glowing lava streaks running down from
  // the crater (painted into the cone's own faces), and a rocky underside
  const R = 3.3, H = 6.4, seg = 24;
  const cone = new THREE.ConeGeometry(R, H, seg, 6, true, 0, Math.PI * 2).toNonIndexed();
  cone.translate(0, H / 2 - 3.2, 0);
  const pos = cone.attributes.position, col = new Float32Array(pos.count * 3);
  const rock = new THREE.Color('#4a3530'), rockHi = new THREE.Color('#6a4a3e'), hot = new THREE.Color('#ff7a1a'), warm = new THREE.Color('#ffb347');
  // lava streaks: [angle, how far down they run (0 top .. 1 bottom)]
  const streaks = [[0.1, 0.85], [0.75, 0.55], [-0.6, 0.7], [2.2, 0.6], [-2.4, 0.5], [3.1, 0.4]];
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i += 3) {
    let x = 0, y = 0, z = 0;
    for (let k = 0; k < 3; k++) { x += pos.getX(i + k) / 3; y += pos.getY(i + k) / 3; z += pos.getZ(i + k) / 3; }
    const ang = Math.atan2(x, z), down = (H / 2 - 3.2 + H / 2 - y) / H; // 0 at the crater, 1 at the foot
    const lava = streaks.some(([a, len]) => Math.abs(Math.atan2(Math.sin(ang - a), Math.cos(ang - a))) < 0.14 && down < len);
    if (lava) c.copy(down < 0.25 ? warm : hot);
    else c.copy(rock).lerp(rockHi, Math.max(0, 0.6 - down)); // a little lighter near the top
    for (let k = 0; k < 3; k++) c.toArray(col, (i + k) * 3);
  }
  cone.setAttribute('color', new THREE.BufferAttribute(col, 3));
  cone.deleteAttribute('uv');
  const rest = painted([
    [new THREE.CylinderGeometry(0.95, 1.15, 0.3, 14), '#5c3a2e', 0, 3.15, 0],               // crater rim
    [new THREE.CylinderGeometry(R + 0.3, R + 0.3, 0.35, 14), '#7f6a60', 0, -3.3, 0],         // island top
    [new THREE.ConeGeometry(R + 0.3, 3.2, 14).rotateX(Math.PI), '#6b4a3a', 0, -5.07, 0],     // rocky underside
  ]);
  const merged = mergeGeometries([cone, rest]);
  merged.computeVertexNormals();
  return merged;
}

function truckGeometries() {
  // a little yellow dump truck facing -z: chassis, cab with windows, six chunky wheels; the tipping
  // bed with its load of rocks is separate (it turns about its back edge, at the origin of its own shape)
  const box = (x, y, z) => new THREE.BoxGeometry(x, y, z);
  const wheel = () => new THREE.CylinderGeometry(0.16, 0.16, 0.12, 10).rotateZ(Math.PI / 2);
  const body = painted([
    [box(0.62, 0.12, 1.5), '#3a3a46', 0, 0.22, 0],
    [box(0.6, 0.42, 0.42), '#ffc21a', 0, 0.48, -0.5],
    [box(0.62, 0.18, 0.3), '#9fdcff', 0, 0.56, -0.52],     // windows all round the cab
    [box(0.3, 0.06, 0.06), '#ffe680', 0, 0.36, -0.72],     // headlights bar
    [box(0.64, 0.08, 0.12), '#2a2a33', 0, 0.2, -0.76],     // bumper
    ...[-0.5, 0.15, 0.5].flatMap((z) => [[wheel(), '#26262e', -0.33, 0.16, z], [wheel(), '#26262e', 0.33, 0.16, z]]),
  ]);
  // bed: built with its back-bottom edge at the origin, extending forwards (-z)
  const bed = painted([
    [box(0.64, 0.06, 0.95), '#ff9f1c', 0, 0.03, -0.475],
    [box(0.06, 0.32, 0.95), '#ff9f1c', -0.29, 0.19, -0.475],
    [box(0.06, 0.32, 0.95), '#ff9f1c', 0.29, 0.19, -0.475],
    [box(0.64, 0.4, 0.06), '#ff9f1c', 0, 0.2, -0.95],         // front wall, a little taller
    [box(0.64, 0.3, 0.05), '#e88a10', 0, 0.18, -0.02],        // tailgate
    [new THREE.IcosahedronGeometry(0.17, 0), '#8f8a86', -0.12, 0.3, -0.3],
    [new THREE.IcosahedronGeometry(0.15, 0), '#a39d98', 0.12, 0.32, -0.55],
    [new THREE.IcosahedronGeometry(0.16, 0), '#7f7a76', -0.06, 0.34, -0.75],
    [new THREE.IcosahedronGeometry(0.13, 0), '#9a948f', 0.14, 0.28, -0.2],
  ]);
  return [body, bed];
}

function jackGeometries() {
  // a jack-in-the-box: a striped box with a crank, a lid hinged at the back, and a clown on a spring
  const box = (x, y, z) => new THREE.BoxGeometry(x, y, z);
  const body = painted([
    [box(0.62, 0.6, 0.62), '#ff5a5f', 0, 0.3, 0],
    [box(0.64, 0.1, 0.64), '#ffd23f', 0, 0.12, 0],
    [box(0.64, 0.1, 0.64), '#3a86ff', 0, 0.48, 0],
    [new THREE.CylinderGeometry(0.03, 0.03, 0.14, 6).rotateZ(Math.PI / 2), '#c9a227', 0.38, 0.32, 0],  // crank
    [box(0.04, 0.2, 0.04), '#c9a227', 0.45, 0.24, 0],
    [new THREE.SphereGeometry(0.05, 8, 6), '#ff5a5f', 0.45, 0.14, 0],
  ]);
  // the lid: hinged on its back edge (at the origin), reaching forwards; it opens up and away from the camera
  const lid = painted([[box(0.66, 0.06, 0.66), '#ffd23f', 0, 0.03, 0.33], [new THREE.SphereGeometry(0.05, 8, 6), '#ff5a5f', 0, 0.07, 0.6]]);
  // the clown, standing on the origin: a coiled spring, a frilly collar, a round face, red nose, a hat
  const coil = [];
  for (let i = 0; i < 4; i++) coil.push([new THREE.TorusGeometry(0.13, 0.025, 6, 14).rotateX(Math.PI / 2), '#b8bcc8', 0, 0.06 + i * 0.1, 0]);
  const clown = painted([
    ...coil,
    [new THREE.CylinderGeometry(0.22, 0.12, 0.08, 10), '#ffffff', 0, 0.46, 0],
    [new THREE.SphereGeometry(0.17, 12, 10), '#ffe0c2', 0, 0.62, 0],
    [new THREE.SphereGeometry(0.05, 8, 6), '#ff3b3b', 0, 0.61, 0.16],
    [new THREE.SphereGeometry(0.025, 6, 4), '#222222', -0.06, 0.67, 0.14],
    [new THREE.SphereGeometry(0.025, 6, 4), '#222222', 0.06, 0.67, 0.14],
    [new THREE.TorusGeometry(0.05, 0.012, 5, 10, Math.PI).rotateZ(Math.PI), '#c0306a', 0, 0.56, 0.155],
    [new THREE.ConeGeometry(0.12, 0.26, 10), '#3a86ff', 0, 0.86, 0],
    [new THREE.SphereGeometry(0.04, 8, 6), '#ffd23f', 0, 1.0, 0],
  ]);
  return [body, lid, clown];
}

function duckGeometry() {
  // facing -z: a plump body with a raised tail, a round head, an orange beak
  return painted([
    [new THREE.SphereGeometry(0.2, 10, 7), '#fff6dc', 0, 0.1, 0.02, 1, 0.75, 1.35],
    [new THREE.ConeGeometry(0.08, 0.16, 6), '#fff6dc', 0, 0.18, 0.26],
    [new THREE.SphereGeometry(0.12, 9, 7), '#ffe27a', 0, 0.31, -0.17],
    [new THREE.ConeGeometry(0.05, 0.12, 6).rotateX(-Math.PI / 2), '#ff9a2e', 0, 0.29, -0.32],
    [new THREE.SphereGeometry(0.025, 6, 4), '#222222', 0.075, 0.35, -0.24],
    [new THREE.SphereGeometry(0.025, 6, 4), '#222222', -0.075, 0.35, -0.24],
  ]);
}

function penguinGeometry() {
  // facing -z: a round black back, a white tummy, orange beak and feet
  return painted([
    [new THREE.SphereGeometry(0.22, 10, 8), '#2b2d3a', 0, 0.3, 0, 1, 1.3, 1],
    [new THREE.SphereGeometry(0.17, 10, 8), '#ffffff', 0, 0.27, -0.08, 1, 1.25, 0.9],
    [new THREE.SphereGeometry(0.16, 10, 8), '#2b2d3a', 0, 0.62, 0],
    [new THREE.SphereGeometry(0.1, 8, 6), '#ffffff', 0, 0.6, -0.08, 1.1, 0.9, 0.9],
    [new THREE.ConeGeometry(0.045, 0.12, 6).rotateX(-Math.PI / 2), '#ff9a2e', 0, 0.6, -0.2],
    [new THREE.SphereGeometry(0.03, 6, 4), '#222222', 0.06, 0.67, -0.15],
    [new THREE.SphereGeometry(0.03, 6, 4), '#222222', -0.06, 0.67, -0.15],
    [new THREE.BoxGeometry(0.09, 0.03, 0.12), '#ff9a2e', 0.08, 0.015, -0.06],
    [new THREE.BoxGeometry(0.09, 0.03, 0.12), '#ff9a2e', -0.08, 0.015, -0.06],
    [new THREE.BoxGeometry(0.04, 0.22, 0.12).rotateZ(0.35), '#2b2d3a', 0.21, 0.32, 0],
    [new THREE.BoxGeometry(0.04, 0.22, 0.12).rotateZ(-0.35), '#2b2d3a', -0.21, 0.32, 0],
  ]);
}

function balloonGeometries() {
  // the envelope has light and dark gores (the instance colour tints both); the basket hangs on four ropes
  const env = new THREE.SphereGeometry(1, 16, 12).toNonIndexed();
  env.scale(1, 1.15, 1);
  const p = env.attributes.position, col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i += 3) {
    const a = Math.atan2(p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2), p.getX(i) + p.getX(i + 1) + p.getX(i + 2));
    const k = Math.floor(((a + Math.PI) / (Math.PI * 2)) * 16) % 2 ? 1 : 0.62;
    for (let j = 0; j < 3; j++) col.set([k, k, k], (i + j) * 3);
  }
  env.setAttribute('color', new THREE.BufferAttribute(col, 3));
  env.deleteAttribute('uv');
  env.computeVertexNormals();
  const basket = painted([
    [new THREE.BoxGeometry(0.42, 0.3, 0.42), '#9a6a3a', 0, -1.75, 0],
    [new THREE.CylinderGeometry(0.33, 0.24, 0.12, 8, 1, true), '#5a4030', 0, -1.03, 0],
    ...[[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([x, z]) => [new THREE.CylinderGeometry(0.012, 0.012, 0.62, 3), '#4a3a2a', x * 0.19, -1.32, z * 0.19]),
  ]);
  return [env, basket];
}

// the toy xylophone: a wooden frame with two felt rails and a pair of mallets; the coloured bars are instanced on top
const XYLO_COLS = ['#ff5a5f', '#ff9f1c', '#ffd23f', '#2fb36b', '#3a86ff', '#9b5de5'];
function xyloFrameGeometry() {
  const wood = '#c98b4a', dark = '#8a5a2e';
  return painted([
    [new THREE.BoxGeometry(1.15, 0.08, 0.07), wood, 0, 0.13, -0.24],
    [new THREE.BoxGeometry(1.15, 0.08, 0.07), wood, 0, 0.13, 0.24],
    ...[[-0.52, -0.24], [0.52, -0.24], [-0.52, 0.24], [0.52, 0.24]].map(([x, z]) => [new THREE.CylinderGeometry(0.035, 0.04, 0.13, 6), dark, x, 0.065, z]),
    // mallets lying in front: a stick with a red ball
    [new THREE.CylinderGeometry(0.016, 0.016, 0.5, 5).rotateZ(Math.PI / 2).rotateY(0.3), dark, 0.05, 0.02, 0.48],
    [new THREE.SphereGeometry(0.05, 8, 6), '#e8453c', -0.19, 0.04, 0.55],
    [new THREE.CylinderGeometry(0.016, 0.016, 0.5, 5).rotateZ(Math.PI / 2).rotateY(-0.2), dark, 0.12, 0.02, 0.62],
    [new THREE.SphereGeometry(0.05, 8, 6), '#e8453c', 0.37, 0.04, 0.57],
  ]);
}

function gingerGeometry() {
  // a gingerbread man facing -z: a flat cookie with white icing (eyes, smile, buttons, cuffs) and a red bow tie
  const cookie = '#c27a3a', icing = '#ffffff', T = 0.12;
  const box = (x, y, z) => new THREE.BoxGeometry(x, y, z);
  const limb = (len) => new THREE.CapsuleGeometry(0.075, len, 3, 8);
  return painted([
    [new THREE.CylinderGeometry(0.2, 0.2, T, 14).rotateX(Math.PI / 2), cookie, 0, 0.82, 0],          // head
    [new THREE.CapsuleGeometry(0.17, 0.2, 3, 10), cookie, 0, 0.48, 0, 1, 1, 0.42],                   // body
    [limb(0.22).rotateZ(1.1), cookie, -0.24, 0.56, 0, 1, 1, 0.8],                                    // arms
    [limb(0.22).rotateZ(-1.1), cookie, 0.24, 0.56, 0, 1, 1, 0.8],
    [limb(0.22).rotateZ(0.3), cookie, -0.1, 0.18, 0, 1, 1, 0.8],                                     // legs
    [limb(0.22).rotateZ(-0.3), cookie, 0.1, 0.18, 0, 1, 1, 0.8],
    [new THREE.SphereGeometry(0.03, 6, 4), icing, -0.07, 0.86, -0.065],                              // eyes
    [new THREE.SphereGeometry(0.03, 6, 4), icing, 0.07, 0.86, -0.065],
    [new THREE.TorusGeometry(0.07, 0.014, 4, 10, Math.PI).rotateZ(Math.PI), icing, 0, 0.78, -0.065], // smile
    ...[0.52, 0.42].map((y) => [new THREE.SphereGeometry(0.032, 6, 4), icing, 0, y, -0.075]),         // buttons
    [box(0.16, 0.06, 0.04), '#e8453c', 0, 0.62, -0.07],                                               // bow tie
    ...[[-0.39, 0.68], [0.39, 0.68], [-0.17, 0.02], [0.17, 0.02]].map(([x, y]) => [box(0.12, 0.025, 0.11), icing, x, y, 0]), // icing cuffs
  ]);
}

function ufoGeometries() {
  // a flying saucer: silver disc, a glass dome with a little green pilot, a ring of lights; and its beam
  const saucer = painted([
    [new THREE.SphereGeometry(0.9, 18, 8), '#c9d1e6', 0, 0, 0, 1, 0.22, 1],
    [new THREE.CylinderGeometry(0.42, 0.62, 0.14, 16), '#8f98b8', 0, -0.17, 0],
    [new THREE.SphereGeometry(0.42, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), '#a7f0ff', 0, 0.12, 0],
    [new THREE.SphereGeometry(0.15, 10, 8), '#7ee081', 0, 0.26, 0],                                   // the pilot
    [new THREE.SphereGeometry(0.045, 6, 4), '#222222', -0.06, 0.3, -0.12],
    [new THREE.SphereGeometry(0.045, 6, 4), '#222222', 0.06, 0.3, -0.12],
    ...Array.from({ length: 8 }, (_, i) => [new THREE.SphereGeometry(0.07, 6, 4), ['#ffd23f', '#ff5a8a', '#5ec8f2', '#7ee081'][i % 4], Math.cos((i / 8) * Math.PI * 2) * 0.8, 0, Math.sin((i / 8) * Math.PI * 2) * 0.8]),
  ]);
  const beam = new THREE.CylinderGeometry(0.35, 1.2, 3.2, 20, 1, true);
  beam.translate(0, -1.75, 0);
  return [saucer, beam];
}

// The outer ring of the island (one cell in from the edge), walked by penguins and the gingerbread man:
// along(u) -> [x, z, side]; free(u) is false within reach of anything in `blocked` (track, stations).
function edgeRing(extent, blocked) {
  const ex = extent.x - 1, ez = extent.z - 1, per = 4 * (ex + ez);
  const along = (u) => {
    u = ((u % per) + per) % per;
    if (u < 2 * ex) return [-ex + u, ez, 0];
    u -= 2 * ex; if (u < 2 * ez) return [ex, ez - u, 1];
    u -= 2 * ez; if (u < 2 * ex) return [ex - u, -ez, 2];
    u -= 2 * ex; return [-ex, -ez + u, 3];
  };
  const free = (u) => { const [x, z] = along(u); return !blocked.some((b) => Math.hypot(b.x - x, b.z - z) < b.r); };
  const starts = [];
  for (let u = 0; u < per; u += 0.5) if (free(u)) starts.push(u);
  // facing (-z) along each side: +x, -z, -x, +z
  return { along, free, starts, YAW: [-Math.PI / 2, 0, Math.PI / 2, Math.PI] };
}

function turtleGeometry() {
  // a sea turtle facing -z: a domed shell with darker plates, a pale belly, head and four flippers
  const shell = '#3f8f5a', plate = '#2e6e45', skin = '#9ccf7a';
  const fl = (x, z, ang) => [new THREE.SphereGeometry(0.2, 8, 6).rotateY(ang), skin, x, -0.04, z, 1.5, 0.22, 0.55];
  return painted([
    [new THREE.SphereGeometry(0.5, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), shell, 0, 0, 0, 1, 0.55, 1.2],
    ...[[0, 0.28, -0.12], [0, 0.28, 0.2], [-0.24, 0.2, 0.04], [0.24, 0.2, 0.04]].map(([x, y, z]) => [new THREE.SphereGeometry(0.13, 8, 5), plate, x, y, z, 1, 0.35, 1.1]),
    [new THREE.CylinderGeometry(0.5, 0.5, 0.06, 14), '#f2e6b8', 0, -0.02, 0, 1, 1, 1.2],                 // belly
    [new THREE.SphereGeometry(0.16, 10, 8), skin, 0, 0.04, -0.68, 1, 0.9, 1.2],                         // head
    [new THREE.SphereGeometry(0.03, 6, 4), '#1d1d1d', 0.08, 0.1, -0.78],
    [new THREE.SphereGeometry(0.03, 6, 4), '#1d1d1d', -0.08, 0.1, -0.78],
    fl(-0.55, -0.3, 0.5), fl(0.55, -0.3, -0.5),                                                       // front flippers
    fl(-0.38, 0.45, -0.4), fl(0.38, 0.45, 0.4),                                                       // back flippers
  ]);
}

function goatGeometry() {
  // a little white mountain goat facing -z: woolly body, dark legs and hooves, curled horns, a beard
  const wool = '#f4f1ea', dark = '#4a4040', horn = '#b8a88a';
  const leg = (x, z) => [new THREE.CylinderGeometry(0.05, 0.045, 0.34, 6), dark, x, 0.17, z];
  return painted([
    [new THREE.SphereGeometry(0.3, 12, 8), wool, 0, 0.5, 0.02, 0.85, 0.8, 1.35],                       // body
    [new THREE.SphereGeometry(0.16, 10, 8), wool, 0, 0.74, -0.42, 0.9, 1, 1.15],                       // head
    [new THREE.SphereGeometry(0.07, 8, 6), '#ddd6c8', 0, 0.68, -0.56],                                  // muzzle
    [new THREE.ConeGeometry(0.05, 0.14, 6).rotateX(Math.PI), wool, 0, 0.55, -0.5],                      // beard
    [new THREE.TorusGeometry(0.07, 0.025, 4, 8, Math.PI * 1.3).rotateY(Math.PI / 2), horn, -0.07, 0.9, -0.38],
    [new THREE.TorusGeometry(0.07, 0.025, 4, 8, Math.PI * 1.3).rotateY(Math.PI / 2), horn, 0.07, 0.9, -0.38],
    [new THREE.SphereGeometry(0.03, 6, 4), '#1d1d1d', -0.08, 0.79, -0.53],
    [new THREE.SphereGeometry(0.03, 6, 4), '#1d1d1d', 0.08, 0.79, -0.53],
    [new THREE.SphereGeometry(0.06, 6, 4), wool, 0, 0.6, 0.42],                                         // tail
    leg(-0.13, -0.24), leg(0.13, -0.24), leg(-0.13, 0.26), leg(0.13, 0.26),
  ]);
}

function dinoGeometry() {
  // a friendly long-neck dinosaur facing -z: round body, four stumpy legs, a long neck curving up to a small
  // smiling head, a tapering tail, and darker spots along its back
  const skin = '#6aa6e0', spot = '#4a7fc0', belly = '#dcecfa';
  const leg = (x, z) => [new THREE.CylinderGeometry(0.13, 0.15, 0.55, 8), skin, x, 0.27, z];
  return painted([
    [new THREE.SphereGeometry(0.5, 14, 10), skin, 0, 0.78, 0.1, 0.9, 0.75, 1.3],                       // body
    [new THREE.SphereGeometry(0.42, 12, 8), belly, 0, 0.66, 0.05, 0.8, 0.5, 1.1],                       // tummy
    [new THREE.CylinderGeometry(0.11, 0.17, 1.0, 10).rotateX(0.55), skin, 0, 1.25, -0.6],               // neck
    [new THREE.SphereGeometry(0.17, 10, 8), skin, 0, 1.72, -0.86, 0.9, 0.85, 1.25],                     // head
    [new THREE.SphereGeometry(0.035, 6, 4), '#1d1d1d', -0.08, 1.78, -0.94],
    [new THREE.SphereGeometry(0.035, 6, 4), '#1d1d1d', 0.08, 1.78, -0.94],
    [new THREE.TorusGeometry(0.05, 0.012, 4, 8, Math.PI).rotateX(Math.PI / 2 - 0.4).rotateZ(Math.PI), '#2a4a3a', 0, 1.67, -1.01], // smile
    [new THREE.ConeGeometry(0.2, 1.1, 8).rotateX(-Math.PI / 2 - 0.25), skin, 0, 0.72, 0.98],           // tail
    ...[[0, 1.08, 0.05], [0, 1.02, 0.42], [0, 1.0, -0.3], [0.22, 0.92, 0.2], [-0.22, 0.92, -0.05]].map(([x, y, z]) => [new THREE.SphereGeometry(0.09, 6, 4), spot, x, y, z, 1, 0.4, 1]),
    leg(-0.24, -0.32), leg(0.24, -0.32), leg(-0.24, 0.48), leg(0.24, 0.48),
  ]);
}

function babyDinoGeometry() {
  // a baby long-neck peeking out of its egg: a round head on a short neck, big eyes, a smile, and a piece
  // of eggshell still on its head like a hat (facing -z)
  const skin = '#8ccf6a';
  return painted([
    [new THREE.CylinderGeometry(0.07, 0.09, 0.3, 8), skin, 0, 0.15, 0],
    [new THREE.SphereGeometry(0.13, 10, 8), skin, 0, 0.36, -0.03, 1, 0.92, 1.1],
    [new THREE.SphereGeometry(0.04, 6, 4), '#ffffff', -0.06, 0.4, -0.12],
    [new THREE.SphereGeometry(0.04, 6, 4), '#ffffff', 0.06, 0.4, -0.12],
    [new THREE.SphereGeometry(0.022, 6, 4), '#1d1d1d', -0.06, 0.4, -0.15],
    [new THREE.SphereGeometry(0.022, 6, 4), '#1d1d1d', 0.06, 0.4, -0.15],
    [new THREE.TorusGeometry(0.04, 0.01, 4, 8, Math.PI).rotateZ(Math.PI), '#2a4a2a', 0, 0.33, -0.14],
    [new THREE.SphereGeometry(0.09, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2.2).rotateX(0.5), '#f4ecd6', 0, 0.45, 0.05, 1, 0.7, 1], // a scrap of eggshell, pushed back on its head
  ]);
}

// floating "Z"s over something asleep: three sprites rising, drifting and fading in turn
let zTex = null;
function zzzSprites(root) {
  if (!zTex) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    g.font = 'bold 52px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineWidth = 8;
    g.strokeStyle = '#3a3a6a';
    g.strokeText('Z', 32, 34);
    g.fillStyle = '#ffffff';
    g.fillText('Z', 32, 34);
    zTex = shared(new THREE.CanvasTexture(c));
  }
  const zs = [0, 1, 2].map(() => { const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: zTex, transparent: true, depthWrite: false })); root.add(sp); return sp; });
  return (t, at) => zs.forEach((sp, i) => {
    const k = ((t * 0.45 + i / 3) % 1);
    sp.position.set(at.x + k * 0.6 + Math.sin(k * 6 + i) * 0.12, at.y + k * 1.3, at.z);
    sp.scale.setScalar(0.55 + k * 0.6);
    sp.material.opacity = Math.sin(k * Math.PI);
  });
}

const dummy = new THREE.Object3D();
const euler = new THREE.Euler(0, 0, 0, 'YXZ');

function setWing(im, i, pos, yaw, flap, side, scale, pitch = 0) {
  euler.set(pitch, yaw, side * flap);
  dummy.position.copy(pos);
  dummy.quaternion.setFromEuler(euler);
  dummy.scale.set(side * scale, scale, scale);
  dummy.updateMatrix();
  im.setMatrixAt(i, dummy.matrix);
}

/**
 * Animals for a world. kinds: any of 'butterflies', 'birds', 'tumbleweeds', 'balloons', 'ducks',
 * 'penguins' (birds not on the low tier); extent: half the board size; ponds: [{ x, z, r }] in board space;
 * blocked: [{ x, z, r }] places walkers keep clear of (track, stations).
 * Returns { anims, hit(raycaster) } — hit() makes a tapped butterfly, duck or penguin react and returns its kind.
 */
export function critters(kinds, root, rnd, extent, Q, { birdColor = '#3d3a4a', ponds = [], blocked = [], props = [], lanterns = [], nests = [], birdScale = 1, sleeper = null, tod = 'day' } = {}) {
  const anims = [];
  const hitters = [];
  const out = { anims, hit: (ray) => { for (const h of hitters) { const k = h(ray); if (k) return k; } return null; } };
  const many = Q.name === 'high' ? 1 : Q.name === 'medium' ? 0.65 : 0.4;

  if (kinds.includes('butterflies')) {
    const n = Math.max(3, Math.round(8 * many));
    const im = new THREE.InstancedMesh(wingGeometry(), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), n * 2); // unlit: bright from every side
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.frustumCulled = false;
    const col = new THREE.Color();
    const bf = [];
    for (let i = 0; i < n; i++) {
      col.set(WINGS[Math.floor(rnd() * WINGS.length)]);
      im.setColorAt(i * 2, col);
      im.setColorAt(i * 2 + 1, col);
      bf.push({
        cx: (rnd() - 0.5) * extent.x * 1.6, cz: (rnd() - 0.5) * extent.z * 1.6,
        rx: 0.8 + rnd() * 1.6, rz: 0.8 + rnd() * 1.6, a: 0.35 + rnd() * 0.35, b: 0.3 + rnd() * 0.3,
        ph: rnd() * 6.3, flap: 11 + rnd() * 5, size: 1.35 + rnd() * 0.45, away: -99, pos: new THREE.Vector3(), prev: new THREE.Vector3(),
      });
    }
    root.add(im);
    out.butterflies = im;
    let now = 0;
    const tmp = new THREE.Vector3();
    anims.push((t) => {
      now = t;
      for (let i = 0; i < n; i++) {
        const b = bf[i];
        b.prev.copy(b.pos);
        // a lazy loop over the grass, dipping up and down
        tmp.set(b.cx + Math.sin(t * b.a + b.ph) * b.rx, 0.95 + Math.abs(Math.sin(t * 1.7 + b.ph)) * 0.45 + Math.sin(t * b.b) * 0.25, b.cz + Math.cos(t * b.b * 1.3 + b.ph) * b.rz);
        // tapped: zoom up and away, then drift back in after a while
        const k = t - b.away;
        if (k >= 0 && k < 7) {
          const up = k < 3.5 ? k : 7 - k;
          tmp.y += up * up * 0.9;
          tmp.x += Math.sin(b.ph) * up * 2.2;
          tmp.z += Math.cos(b.ph) * up * 2.2;
        }
        b.pos.copy(tmp);
        const yaw = Math.atan2(b.prev.x - b.pos.x, b.prev.z - b.pos.z); // the wings' front lobes (-z) lead
        const flap = 0.25 + Math.sin(t * (k >= 0 && k < 3.5 ? b.flap * 1.6 : b.flap)) * 0.95;
        setWing(im, i * 2, b.pos, yaw, flap, 1, b.size);
        setWing(im, i * 2 + 1, b.pos, yaw, flap, -1, b.size);
      }
      im.instanceMatrix.needsUpdate = true;
    });
    hitters.push((ray) => {
      const h = ray.intersectObject(im, false)[0];
      if (!h || h.instanceId === undefined) return null;
      const b = bf[Math.floor(h.instanceId / 2)];
      if (now - b.away < 7) return null;
      b.away = now;
      return 'butterfly';
    });
  }

  if (kinds.includes('birds') && Q.name !== 'low') {
    const n = Math.max(3, Math.round(7 * many));
    const im = new THREE.InstancedMesh(birdWingGeometry(), new THREE.MeshLambertMaterial({ color: birdColor, side: THREE.DoubleSide }), n * 2);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.frustumCulled = false;
    root.add(im);
    // a long, flat loop in the sky beyond the far edge of the board, so they never fly in front of the camera
    const Rx = extent.x + 3, Rz = 2.2, z0 = -extent.z - 3.5, y0 = 3.8 + rnd() * 0.8, dir = rnd() < 0.5 ? 1 : -1, a0 = rnd() * 6.3;
    // a loose V: each bird trails a little behind and to the side of the one in front
    const flock = Array.from({ length: n }, (_, i) => ({ lag: Math.ceil(i / 2) * 0.09, side: (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.55, dy: rnd() * 0.4, ph: rnd() * 6.3 }));
    const pos = new THREE.Vector3();
    anims.push((t) => {
      for (let i = 0; i < n; i++) {
        const f = flock[i];
        const a = a0 + dir * (t * 0.16 - f.lag);
        pos.set(Math.sin(a) * Rx, y0 + f.dy + Math.sin(t * 0.5 + f.ph) * 0.3, z0 + Math.cos(a) * (Rz + f.side * 0.4) - Math.abs(f.side) * 0.3);
        const yaw = Math.atan2(-dir * Math.cos(a) * Rx, dir * Math.sin(a) * Rz); // beak (-z) along the loop
        // flap for a bit, then glide
        const glide = Math.sin(t * 0.7 + f.ph) > 0.4;
        const flap = glide ? 0.12 : 0.1 + Math.sin(t * 7 + f.ph) * 0.55;
        setWing(im, i * 2, pos, yaw, flap, 1, 0.85 * birdScale);
        setWing(im, i * 2 + 1, pos, yaw, flap, -1, 0.85 * birdScale);
      }
      im.instanceMatrix.needsUpdate = true;
    });
  }
  if (kinds.includes('tumbleweeds')) {
    // rolling along the outer ring of the island (off the tracks), bouncing, then round again
    const n = Q.name === 'low' ? 2 : 3;
    const im = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.42, 1), new THREE.MeshStandardMaterial({ color: '#b98a4e', roughness: 1, flatShading: true, }), n);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.frustumCulled = false;
    im.castShadow = true;
    root.add(im);
    const span = extent.x * 2 + 6;
    const weeds = Array.from({ length: n }, (_, i) => ({ z: (i % 2 ? -1 : 1) * (extent.z - 1), off: rnd() * span, sp: 1.1 + rnd() * 0.8, ph: rnd() * 6.3, k: 0.8 + rnd() * 0.4, hop: -99, pos: new THREE.Vector3() }));
    let now = 0;
    anims.push((t) => {
      now = t;
      for (let i = 0; i < n; i++) {
        const w = weeds[i];
        const x = ((t * w.sp + w.off) % span) - span / 2;
        const k = (t - w.hop) / 1.1, big = k >= 0 && k < 1 ? Math.sin(k * Math.PI) * 2.2 : 0; // tapped: one great bounce
        dummy.position.set(x, 0.4 * w.k + Math.abs(Math.sin(t * 3.2 * w.sp + w.ph)) * 0.35 + big, w.z + Math.sin(t * 0.7 + w.ph) * 0.4);
        w.pos.copy(dummy.position);
        dummy.rotation.set(w.ph, 0, -(x + span / 2) / (0.42 * w.k));
        dummy.scale.setScalar(w.k);
        dummy.updateMatrix();
        im.setMatrixAt(i, dummy.matrix);
      }
      im.instanceMatrix.needsUpdate = true;
    });
    hitters.push((ray) => {
      for (const w of weeds) {
        if (ray.ray.distanceSqToPoint(w.pos) > 1.1 * 1.1 || now - w.hop < 1.2) continue;
        w.hop = now;
        return 'tumbleweed';
      }
      return null;
    });
    out.tumbleweeds = weeds;
  }
  if (kinds.includes('skyLanterns') && lanterns.length) {
    // Blossom Garden: tap a red lantern and a glowing paper sky lantern floats up from it, sways and fades away
    const SKY = 4;
    const lampGeo = painted([
      [new THREE.CylinderGeometry(0.22, 0.16, 0.42, 10, 1, true), '#ffb35a', 0, 0, 0],
      [new THREE.CylinderGeometry(0.16, 0.16, 0.03, 10), '#7a4a2a', 0, -0.21, 0],
      [new THREE.SphereGeometry(0.07, 6, 4), '#fff1a0', 0, -0.17, 0],
    ]);
    const im = new THREE.InstancedMesh(lampGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: true }), SKY);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.frustumCulled = false;
    im.count = 0;
    root.add(im);
    const flying = [], spots = lanterns.map((p) => ({ pos: new THREE.Vector3(p.x, p.y, p.z), last: -99 }));
    let now = 0;
    anims.push((t) => {
      now = t;
      for (let i = flying.length - 1; i >= 0; i--) if (t - flying[i].t0 > 7) flying.splice(i, 1);
      flying.forEach((f, i) => {
        const k = t - f.t0;
        dummy.position.set(f.x + Math.sin(k * 1.3 + f.ph) * 0.35 * k * 0.4 + k * 0.25, f.y + k * 0.9, f.z - k * 0.35);
        dummy.rotation.set(0, k * 0.6, Math.sin(k * 2 + f.ph) * 0.12);
        dummy.scale.setScalar(2.5 * Math.min(1, k * 3) * (k > 6 ? Math.max(0.01, 1 - (k - 6)) : 1)); // grows out of the lantern, shrinks away at the end
        dummy.updateMatrix();
        im.setMatrixAt(i, dummy.matrix);
      });
      im.count = flying.length;
      im.instanceMatrix.needsUpdate = true;
    });
    hitters.push((ray) => {
      for (const s of spots) {
        if (ray.ray.distanceSqToPoint(s.pos) > 0.9 * 0.9 || now - s.last < 1.5 || flying.length >= SKY) continue;
        s.last = now;
        flying.push({ x: s.pos.x, y: s.pos.y + 0.2, z: s.pos.z, t0: now, ph: rnd() * 6.3 });
        return 'lantern';
      }
      return null;
    });
    out.skyLanterns = { spots, flying };
  }
  if (kinds.includes('balloons')) {
    // far beyond the board and high up, drifting slowly sideways and bobbing: they fill the empty sky on a portrait phone
    const n = Q.name === 'high' ? 3 : Q.name === 'medium' ? 2 : 1;
    const [envGeo, basketGeo] = balloonGeometries();
    const env = new THREE.InstancedMesh(envGeo, new THREE.MeshLambertMaterial({ vertexColors: true }), n);
    const basket = new THREE.InstancedMesh(basketGeo, new THREE.MeshLambertMaterial({ vertexColors: true }), n);
    for (const im of [env, basket]) { im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.frustumCulled = false; root.add(im); }
    const cols = ['#ff5a5f', '#ffb400', '#3a86ff', '#2fb36b', '#9b5de5', '#ff7ac6'];
    const span = extent.x * 2 + 16, col = new THREE.Color();
    const bs = Array.from({ length: n }, (_, i) => {
      env.setColorAt(i, col.set(cols[Math.floor(rnd() * cols.length)]));
      return { off: (i / n) * span + rnd() * 4, z: -extent.z - 6 - rnd() * 4, y: 4.6 + rnd() * 2, sp: 0.18 + rnd() * 0.12, ph: rnd() * 6.3, k: 1.1 + rnd() * 0.5 };
    });
    anims.push((t) => {
      for (let i = 0; i < n; i++) {
        const b = bs[i];
        dummy.position.set(((t * b.sp + b.off) % span) - span / 2, b.y + Math.sin(t * 0.4 + b.ph) * 0.5, b.z);
        dummy.rotation.set(0, t * 0.05 + b.ph, Math.sin(t * 0.5 + b.ph) * 0.04);
        dummy.scale.setScalar(b.k);
        dummy.updateMatrix();
        env.setMatrixAt(i, dummy.matrix);
        basket.setMatrixAt(i, dummy.matrix);
      }
      env.instanceMatrix.needsUpdate = basket.instanceMatrix.needsUpdate = true;
    });
  }

  if (kinds.includes('ducks') && ponds.length) {
    // one or two ducks paddling round each pond; tap one and it flaps up out of the water
    const list = [];
    for (const p of ponds) for (let k = 0; k < (Q.name === 'low' ? 1 : 2) && list.length < 6; k++) list.push({ p, a0: rnd() * 6.3 + k * Math.PI, sp: (0.25 + rnd() * 0.2) * (rnd() < 0.5 ? 1 : -1), r: p.r * (0.42 + rnd() * 0.15), hop: -99 });
    const im = new THREE.InstancedMesh(duckGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true }), list.length);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.frustumCulled = false;
    root.add(im);
    out.ducks = im;
    let now = 0;
    anims.push((t) => {
      now = t;
      list.forEach((d, i) => {
        const a = d.a0 + t * d.sp, k = t - d.hop;
        const jump = k >= 0 && k < 0.8 ? Math.sin((k / 0.8) * Math.PI) * 0.45 : 0;
        dummy.position.set(d.p.x + Math.sin(a) * d.r, 0.07 + jump + Math.sin(t * 2.5 + i) * 0.012, d.p.z + Math.cos(a) * d.r);
        // beak (-z) along the circle
        dummy.rotation.set(jump * 0.6, Math.atan2(-Math.cos(a) * d.sp, Math.sin(a) * d.sp), Math.sin(t * 3 + i) * 0.06);
        dummy.scale.setScalar(1.05);
        dummy.updateMatrix();
        im.setMatrixAt(i, dummy.matrix);
      });
      im.instanceMatrix.needsUpdate = true;
    });
    hitters.push((ray) => {
      const h = ray.intersectObject(im, false)[0];
      if (!h || h.instanceId === undefined || now - list[h.instanceId].hop < 0.8) return null;
      list[h.instanceId].hop = now;
      return 'duck';
    });
  }

  if (kinds.includes('penguins')) {
    // waddling round the outer ring of the island, now and then a belly slide; tap one and it hops and spins
    const n = Q.name === 'low' ? 2 : 4;
    const im = new THREE.InstancedMesh(penguinGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true }), n);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.frustumCulled = false;
    im.castShadow = true;
    root.add(im);
    out.penguins = im;
    const { along, free, starts, YAW } = edgeRing(extent, blocked);
    const pens = starts.length ? Array.from({ length: n }, (_, i) => ({ u: starts[Math.floor(((i + rnd()) / n) * starts.length)], dir: rnd() < 0.5 ? 1 : -1, sp: 0.35 + rnd() * 0.2, ph: rnd() * 6.3, hop: -99 })) : [];
    im.count = pens.length; // no free stretch of ring: no penguins
    let now = 0, last = 0;
    const eu = new THREE.Euler(0, 0, 0, 'YXZ');
    anims.push((t) => {
      const dt = Math.min(0.1, Math.max(0, t - last));
      last = now = t;
      pens.forEach((q, i) => {
        const slide = Math.sin(t * 0.35 + q.ph) > 0.75; // every so often a quick belly slide
        const next = q.u + q.dir * dt * q.sp * (slide ? 3.2 : 1);
        if (free(next)) q.u = next; else q.dir = -q.dir; // track ahead: turn round
        const [x, z, side] = along(q.u);
        const k = t - q.hop, hopping = k >= 0 && k < 0.9, hop = hopping ? Math.sin((k / 0.9) * Math.PI) * 0.6 : 0;
        const step = Math.sin(t * 7 + q.ph);
        dummy.position.set(x, 0.02 + hop + (slide ? 0 : Math.abs(step) * 0.04), z);
        eu.set(slide ? -1.3 : 0, YAW[side] + (q.dir < 0 ? Math.PI : 0) + (hopping ? (k / 0.9) * Math.PI * 2 : 0), slide ? 0 : step * 0.14);
        dummy.quaternion.setFromEuler(eu);
        dummy.scale.setScalar(1.7);
        dummy.updateMatrix();
        im.setMatrixAt(i, dummy.matrix);
      });
      im.instanceMatrix.needsUpdate = true;
    });
    hitters.push((ray) => {
      const h = ray.intersectObject(im, false)[0];
      if (!h || h.instanceId === undefined || now - pens[h.instanceId].hop < 0.9) return null;
      pens[h.instanceId].hop = now;
      return 'penguin';
    });
  }
  if (kinds.includes('toyPlanes')) {
    // wind-up biplanes looping round the far sky (like the balloons, they fill the empty sky on a
    // portrait phone); tap one and it does a loop-the-loop
    const n = Q.name === 'low' ? 1 : 2;
    const [bodyGeo, propGeo] = toyPlaneGeometries();
    const body = new THREE.InstancedMesh(bodyGeo, new THREE.MeshLambertMaterial({ vertexColors: true }), n);
    const prop = new THREE.InstancedMesh(propGeo, new THREE.MeshLambertMaterial({ vertexColors: true }), n);
    for (const im of [body, prop]) { im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.frustumCulled = false; root.add(im); }
    const planes = Array.from({ length: n }, (_, i) => ({ a0: rnd() * 6.3 + i * Math.PI, dir: i % 2 ? -1 : 1, y: 2 + i * 1.4 + rnd() * 0.4, sp: 0.22 + rnd() * 0.06, loop: -99, pos: new THREE.Vector3() }));
    const cz = -extent.z - 5.5, Rx = extent.x * 0.85 + 2, Rz = 2.6, K = 2.1;
    const eu = new THREE.Euler(0, 0, 0, 'YXZ'), fwd = new THREE.Vector3(), up = new THREE.Vector3(), spin = new THREE.Matrix4(), M = new THREE.Matrix4();
    let now = 0;
    anims.push((t) => {
      now = t;
      planes.forEach((p, i) => {
        const a = p.a0 + p.dir * t * p.sp;
        const vx = Math.cos(a) * Rx * p.dir, vz = -Math.sin(a) * Rz * p.dir;
        const yaw = Math.atan2(-vx, -vz);
        fwd.set(-Math.sin(yaw), 0, -Math.cos(yaw));
        p.pos.set(Math.sin(a) * Rx, p.y + Math.sin(t * 0.9 + i) * 0.3, cz + Math.cos(a) * Rz);
        // a loop-the-loop: up and over in a vertical circle, nose following it round
        const k = (t - p.loop) / 1.5, looping = k >= 0 && k < 1, L = looping ? k * Math.PI * 2 : 0;
        if (looping) p.pos.addScaledVector(fwd, Math.sin(L) * 1.4).add(up.set(0, (1 - Math.cos(L)) * 1.4, 0));
        eu.set(L + Math.sin(t * 1.1 + i) * 0.06, yaw, (looping ? 0 : -0.32 * p.dir) + Math.sin(t * 1.7 + i) * 0.05);
        dummy.position.copy(p.pos);
        dummy.quaternion.setFromEuler(eu);
        dummy.scale.setScalar(K);
        dummy.updateMatrix();
        body.setMatrixAt(i, dummy.matrix);
        // the propeller whirrs at the nose
        spin.makeRotationZ(t * 25 + i).setPosition(0, 0, -0.6);
        prop.setMatrixAt(i, M.multiplyMatrices(dummy.matrix, spin));
      });
      body.instanceMatrix.needsUpdate = prop.instanceMatrix.needsUpdate = true;
    });
    // a little plane far away is hard to hit: anything near it counts
    hitters.push((ray) => {
      for (const p of planes) {
        if (ray.ray.distanceSqToPoint(p.pos) > 2.2 * 2.2 || now - p.loop < 1.6) continue;
        p.loop = now;
        return 'plane';
      }
      return null;
    });
    out.planes = planes;
  }
  if (kinds.includes('helicopter')) {
    // a helicopter hovering about in the far sky in a lazy figure of eight; tap it and it spins round
    const [bodyGeo, rotorGeo] = helicopterGeometries();
    const body = new THREE.InstancedMesh(bodyGeo, new THREE.MeshLambertMaterial({ vertexColors: true }), 1);
    const rotor = new THREE.InstancedMesh(rotorGeo, new THREE.MeshLambertMaterial({ vertexColors: true }), 1);
    for (const im of [body, rotor]) { im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.frustumCulled = false; root.add(im); }
    const heli = { pos: new THREE.Vector3(), spin: -99, ph: rnd() * 6.3 };
    const Rx = extent.x * 0.7, cz = -extent.z - 5, K = 1.9;
    const eu = new THREE.Euler(0, 0, 0, 'YXZ'), blades = new THREE.Matrix4(), M = new THREE.Matrix4();
    let now = 0;
    anims.push((t) => {
      now = t;
      const a = t * 0.13 + heli.ph;
      const vx = Math.cos(a) * Rx, vz = Math.cos(2 * a) * 2 * 1.6;
      heli.pos.set(Math.sin(a) * Rx, 2.6 + Math.sin(t * 0.7) * 0.25, cz + Math.sin(2 * a) * 1.6);
      const k = (t - heli.spin) / 1.3, spinning = k >= 0 && k < 1;
      if (spinning) heli.pos.y += Math.sin(k * Math.PI) * 0.9;
      // nose into the direction of travel, dipped a little; a full turn when tapped
      eu.set(-0.12, Math.atan2(-vx, -vz) + (spinning ? k * Math.PI * 2 : 0), Math.sin(t * 0.9) * 0.06);
      dummy.position.copy(heli.pos);
      dummy.quaternion.setFromEuler(eu);
      dummy.scale.setScalar(K);
      dummy.updateMatrix();
      body.setMatrixAt(0, dummy.matrix);
      blades.makeRotationY(t * 18).setPosition(0, 0.46, 0);
      rotor.setMatrixAt(0, M.multiplyMatrices(dummy.matrix, blades));
      body.instanceMatrix.needsUpdate = rotor.instanceMatrix.needsUpdate = true;
    });
    hitters.push((ray) => {
      if (ray.ray.distanceSqToPoint(heli.pos) > 2.2 * 2.2 || now - heli.spin < 1.4) return null;
      heli.spin = now;
      return 'heli';
    });
    out.heli = heli;
  }
  if (kinds.includes('truck')) {
    // a dump truck on the very edge of the island, outside the scenery; it drives along a free stretch
    // and backs up (amber light flashing) when track, a station or scenery is ahead. Tap it: it tips its load
    const [bodyGeo, bedGeo] = truckGeometries();
    const body = new THREE.InstancedMesh(bodyGeo, new THREE.MeshLambertMaterial({ vertexColors: true }), 1);
    const bed = new THREE.InstancedMesh(bedGeo, new THREE.MeshLambertMaterial({ vertexColors: true }), 1);
    const beacon = new THREE.InstancedMesh(new THREE.SphereGeometry(0.07, 8, 6), new THREE.MeshBasicMaterial({ color: '#ffffff' }), 1);
    for (const im of [body, bed, beacon]) { im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.frustumCulled = false; im.castShadow = im !== beacon; root.add(im); }
    const ex = extent.x - 0.45, ez = extent.z - 0.45, per = 4 * (ex + ez), K = 1.35, half = 0.95 * K;
    const along = (u) => {
      u = ((u % per) + per) % per;
      if (u < 2 * ex) return [-ex + u, ez, 0];
      u -= 2 * ex; if (u < 2 * ez) return [ex, ez - u, 1];
      u -= 2 * ez; if (u < 2 * ex) return [ex - u, -ez, 2];
      u -= 2 * ex; return [-ex, -ez + u, 3];
    };
    const YAW = [-Math.PI / 2, 0, Math.PI / 2, Math.PI];
    const obstacles = [...blocked, ...props];
    const clear = (u) => { const [x, z] = along(u); return !obstacles.some((b) => Math.hypot(b.x - x, b.z - z) < b.r + 0.45); };
    const free = (u) => clear(u) && clear(u - half) && clear(u + half);
    // the longest free stretch of the edge: the truck lives there
    let best = null, run = null;
    for (let u = 0; u < per * 2; u += 0.25) {
      if (free(u)) { if (!run) run = { a: u, b: u }; run.b = u; if (!best || run.b - run.a > best.b - best.a) best = { ...run }; }
      else run = null;
      if (u >= per && !run) break;
    }
    if (!best || best.b - best.a < 3) { body.count = bed.count = beacon.count = 0; } // nowhere to drive: no truck
    else {
      const tr = { u: (best.a + best.b) / 2, dir: 1, yaw: null, dump: -99, pos: new THREE.Vector3(), lo: best.a, hi: Math.min(best.b, best.a + per - 1) };
      out.truck = tr;
      const eu = new THREE.Euler(0, 0, 0, 'YXZ'), M = new THREE.Matrix4(), tip = new THREE.Matrix4(), v = new THREE.Vector3(), amber = new THREE.Color();
      let last = 0, now = 0;
      anims.push((t) => {
        const dt = Math.min(0.1, Math.max(0, t - last));
        last = now = t;
        const k = t - tr.dump, dumping = k >= 0 && k < 2.8;
        if (!dumping) {
          tr.u += tr.dir * dt * (tr.dir > 0 ? 0.9 : 0.6); // backs up slower
          if (tr.u > tr.hi) { tr.u = tr.hi; tr.dir = -1; }
          if (tr.u < tr.lo) { tr.u = tr.lo; tr.dir = 1; }
        }
        const [x, z, side] = along(tr.u);
        const [x2, z2] = along(tr.u + 0.6); // look ahead: turn smoothly round a corner
        const target = Math.atan2(-(x2 - x), -(z2 - z)) || YAW[side];
        if (tr.yaw === null) tr.yaw = target;
        tr.yaw += Math.atan2(Math.sin(target - tr.yaw), Math.cos(target - tr.yaw)) * Math.min(1, dt * 6);
        tr.pos.set(x, Math.abs(Math.sin(t * 9)) * 0.015, z);
        eu.set(0, tr.yaw, 0);
        dummy.position.copy(tr.pos);
        dummy.quaternion.setFromEuler(eu);
        dummy.scale.setScalar(K);
        dummy.updateMatrix();
        body.setMatrixAt(0, dummy.matrix);
        // the bed tips back about its back edge, holds, then comes down again
        const ang = dumping ? (k < 0.6 ? k / 0.6 : k < 2 ? 1 : 1 - (k - 2) / 0.8) * 0.9 : 0;
        tip.makeRotationX(ang).setPosition(0, 0.3, 0.72);
        bed.setMatrixAt(0, M.multiplyMatrices(dummy.matrix, tip));
        // a beacon on the cab roof, flashing amber while backing up or tipping
        tip.makeTranslation(0, 0.74, -0.5);
        beacon.setMatrixAt(0, M.multiplyMatrices(dummy.matrix, tip));
        const flash = (tr.dir < 0 || dumping) && Math.sin(t * 14) > 0;
        beacon.setColorAt(0, amber.setRGB(1, flash ? 0.62 : 0.85, flash ? 0.1 : 0.55));
        beacon.instanceColor.needsUpdate = true;
        body.instanceMatrix.needsUpdate = bed.instanceMatrix.needsUpdate = beacon.instanceMatrix.needsUpdate = true;
      });
      hitters.push((ray) => {
        if (ray.ray.distanceSqToPoint(v.copy(tr.pos).setY(0.5)) > 1.6 * 1.6 || now - tr.dump < 3) return null;
        tr.dump = now;
        return 'truck';
      });
    }
  }
  if (kinds.includes('jackBox')) {
    // jack-in-the-boxes on empty bits of the floor (off the track and the scenery, near enough the middle
    // to be on screen); now and then one gives a little shake; tap it and the clown pops out
    const spots = [];
    for (let z = extent.z - 2.2; z > -extent.z + 2 && spots.length < 2; z -= 0.5) for (let x = -extent.x + 3; x < extent.x - 3; x += 0.5) {
      if (spots.length >= 2) break;
      const ok = [...blocked, ...props].every((b) => Math.hypot(b.x - x, b.z - z) > b.r * 0.75 + 0.95) && spots.every((p) => Math.hypot(p.x - x, p.z - z) > 6);
      if (ok && rnd() < 0.08) spots.push({ x, z });
    }
    out.jackSpots = spots;
    if (spots.length) {
      const [bodyGeo, lidGeo, clownGeo] = jackGeometries();
      const n = spots.length;
      const mk = (g) => { const im = new THREE.InstancedMesh(g, new THREE.MeshLambertMaterial({ vertexColors: true }), n); im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.frustumCulled = false; im.castShadow = true; root.add(im); return im; };
      const body = mk(bodyGeo), lid = mk(lidGeo), clown = mk(clownGeo);
      // facing the camera (+z), turned only a little, so the clown's face can be seen
      const jacks = spots.map((p) => ({ pos: new THREE.Vector3(p.x, 0, p.z), rot: (rnd() - 0.5) * 0.6, pop: -99, ph: rnd() * 10 }));
      const K = 2.1, lean = new THREE.Euler(), M = new THREE.Matrix4(), L = new THREE.Matrix4(), rise = new THREE.Matrix4(), base = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(K, K, K);
      let now = 0;
      anims.push((t) => {
        now = t;
        jacks.forEach((j, i) => {
          const k = t - j.pop, popping = k >= 0 && k < 3;
          // a tease every few seconds: the box wobbles as if the clown wants out
          const tease = !popping && ((t + j.ph) % 6) < 0.4 ? Math.sin(((t + j.ph) % 6) * 40) * 0.05 : 0;
          q.setFromAxisAngle(up, j.rot);
          base.compose(j.pos, q, one).multiply(L.makeRotationZ(tease));
          body.setMatrixAt(i, base);
          // lid flies open, the clown springs up and bobs, then ducks back in and the lid shuts
          const open = popping ? (k < 0.12 ? k / 0.12 : k < 2.5 ? 1 : Math.max(0, 1 - (k - 2.5) / 0.3)) : 0;
          lid.setMatrixAt(i, M.multiplyMatrices(base, L.makeRotationX(-open * 1.9).setPosition(0, 0.6, -0.33)));
          let h = 0;
          if (popping) h = k < 0.12 ? k / 0.12 : k < 2.3 ? 1 + Math.sin((k - 0.12) * 14) * 0.25 * Math.exp(-(k - 0.12) * 2.2) : Math.max(0, 1 - (k - 2.3) / 0.25);
          // it rises out of the box (inside the solid box it can't be seen); shut, it isn't drawn at all
          // leaning out towards the camera (which looks down steeply), wobbling on its spring
          if (popping && h > 0) rise.makeRotationFromEuler(lean.set(0.45 * h, 0, Math.sin(k * 9) * 0.15 * Math.exp(-k))).setPosition(0, 0.6 - (1 - h) * 1.0, 0);
          else rise.makeScale(0, 0, 0);
          clown.setMatrixAt(i, M.multiplyMatrices(base, rise));
        });
        body.instanceMatrix.needsUpdate = lid.instanceMatrix.needsUpdate = clown.instanceMatrix.needsUpdate = true;
      });
      const at = new THREE.Vector3();
      hitters.push((ray) => {
        for (const j of jacks) {
          if (ray.ray.distanceSqToPoint(at.copy(j.pos).setY(0.45 * K)) > 1.2 * 1.2 || now - j.pop < 3.1) continue;
          j.pop = now;
          return 'jack';
        }
        return null;
      });
      out.jacks = jacks;
    }
  }

  if (kinds.includes('xylophone')) {
    // a toy xylophone on the floor (off the track, the scenery and the jack-in-the-boxes). The bars are too
    // small to aim at on a phone, so each tap anywhere on it plays the next note of Twinkle, Twinkle, Little Star
    let spot = null;
    for (let z = extent.z - 2.2; z > -extent.z + 2 && !spot; z -= 0.5) for (let x = -extent.x + 3; x < extent.x - 3 && !spot; x += 0.5) {
      const ok = [...blocked, ...props].every((b) => Math.hypot(b.x - x, b.z - z) > b.r * 0.75 + 1.3) && (out.jackSpots || []).every((p) => Math.hypot(p.x - x, p.z - z) > 3.5);
      if (ok && rnd() < 0.1) spot = { x, z };
    }
    if (spot) {
      const K = 3, NOTES = XYLO_COLS.length;
      const TUNE = [0, 0, 4, 4, 5, 5, 4, 3, 3, 2, 2, 1, 1, 0]; // C C G G A A G, F F E E D D C
      let step = 0, lastTap = -99;
      const frame = new THREE.Mesh(xyloFrameGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true }));
      const bars = new THREE.InstancedMesh(new THREE.BoxGeometry(0.14, 0.045, 1), new THREE.MeshLambertMaterial(), NOTES);
      bars.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      bars.castShadow = frame.castShadow = true;
      const grp = new THREE.Group();
      grp.position.set(spot.x, 0, spot.z);
      grp.rotation.y = (rnd() - 0.5) * 0.4; // bars side by side across the screen, low notes on the left
      grp.scale.setScalar(K);
      grp.add(frame, bars);
      root.add(grp);
      const hit = new Array(NOTES).fill(-99), col = new THREE.Color(), white = new THREE.Color('#ffffff');
      grp.updateMatrixWorld(true);
      const centre = grp.localToWorld(new THREE.Vector3(0, 0.2, 0.1));
      let now = 0;
      anims.push((t) => {
        now = t;
        for (let i = 0; i < NOTES; i++) {
          const k = t - hit[i], ring = k >= 0 && k < 0.35 ? 1 - k / 0.35 : 0;
          const len = 0.62 - i * 0.045;
          dummy.position.set(-0.45 + i * 0.18, 0.2 - ring * 0.03, 0);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 1, len);
          dummy.updateMatrix();
          bars.setMatrixAt(i, dummy.matrix);
          bars.setColorAt(i, col.set(XYLO_COLS[i]).lerp(white, ring * 0.6)); // it lights up as it rings
        }
        bars.instanceMatrix.needsUpdate = true;
        bars.instanceColor.needsUpdate = true;
      });
      hitters.push((ray) => {
        // anywhere near it counts (aiming between two bars must still play)
        if (ray.ray.distanceSqToPoint(centre) > (0.62 * K) ** 2 || now - lastTap < 0.12) return null;
        if (now - lastTap > 4) step = 0; // a long pause starts the tune again
        lastTap = now;
        const i = TUNE[step];
        hit[i] = now;
        step = (step + 1) % TUNE.length;
        return 'xylo' + i + (step === 0 ? '!' : ''); // '!' after the tune's last note
      });
      out.xylophone = { grp, bars };
    }
  }
  if (kinds.includes('gingerbread')) {
    // a gingerbread man running round the edge of Candy Land, turning back before any track; tap him and he jumps
    const ring = edgeRing(extent, blocked);
    const n = ring.starts.length ? (Q.name === 'low' ? 1 : 2) : 0;
    const im = new THREE.InstancedMesh(gingerGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true }), Math.max(1, n));
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.frustumCulled = false;
    im.castShadow = true;
    im.count = n;
    root.add(im);
    out.gingerbread = im;
    const men = Array.from({ length: n }, (_, i) => ({ u: ring.starts[Math.floor(((i + rnd()) / n) * ring.starts.length)], dir: rnd() < 0.5 ? 1 : -1, ph: rnd() * 6.3, jump: -99 }));
    const eu = new THREE.Euler(0, 0, 0, 'YXZ');
    let now = 0, last = 0;
    anims.push((t) => {
      const dt = Math.min(0.1, Math.max(0, t - last));
      last = now = t;
      men.forEach((m, i) => {
        const k = t - m.jump, jumping = k >= 0 && k < 1.1;
        const next = m.u + m.dir * dt * (jumping ? 2.6 : 1.1); // runs off fast after a tap
        if (ring.free(next)) m.u = next; else m.dir = -m.dir;
        const [x, z] = ring.along(m.u);
        const stride = Math.sin(t * 12 + m.ph);
        dummy.position.set(x, Math.abs(stride) * 0.08 + (jumping ? Math.sin((k / 1.1) * Math.PI) * 1.1 : 0), z);
        // a flat cookie side-on is just a brown stick, so he always faces the camera (+z) and rocks from foot to foot
        eu.set(0, Math.PI + (jumping ? (k / 1.1) * Math.PI * 2 : 0), stride * 0.22);
        dummy.quaternion.setFromEuler(eu);
        dummy.scale.setScalar(2.4);
        dummy.updateMatrix();
        im.setMatrixAt(i, dummy.matrix);
      });
      im.instanceMatrix.needsUpdate = true;
    });
    const at = new THREE.Vector3();
    hitters.push((ray) => {
      for (let i = 0; i < men.length; i++) {
        im.getMatrixAt(i, dummy.matrix);
        at.setFromMatrixPosition(dummy.matrix).y += 1.2;
        if (ray.ray.distanceSqToPoint(at) > 1.5 * 1.5 || now - men[i].jump < 1.2) continue;
        men[i].jump = now;
        return 'gingerbread';
      }
      return null;
    });
  }

  if (kinds.includes('ufo')) {
    // a flying saucer drifting about the far sky; tap it and it shines its tractor beam, wobbles and zips off and back
    const [saucerGeo, beamGeo] = ufoGeometries();
    const saucer = new THREE.Mesh(saucerGeo, new THREE.MeshLambertMaterial({ vertexColors: true, emissive: '#262a40' }));
    saucer.userData.noNight = true; // its glow is its own: night mode must not turn it into a lit window
    const beamMat = new THREE.MeshBasicMaterial({ color: '#5dff9a', transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.visible = false;
    const grp = new THREE.Group();
    grp.add(saucer, beam);
    root.add(grp);
    const ufo = { pos: grp.position, zap: -99, ph: rnd() * 6.3 }, K = 1.5, Rx = extent.x * 0.75, cz = -extent.z - 5.5;
    grp.scale.setScalar(K);
    let now = 0;
    anims.push((t) => {
      now = t;
      const k = t - ufo.zap, zapping = k >= 0 && k < 3.2;
      const a = t * 0.11 + ufo.ph;
      let x = Math.sin(a) * Rx, y = 3.4 + Math.sin(t * 0.9) * 0.3;
      if (zapping && k > 1.6) { const u = (k - 1.6) / 1.6; x += Math.sin(u * Math.PI) * extent.x * 1.4 * Math.sign(Math.sin(ufo.ph) || 1); y += Math.sin(u * Math.PI) * 0.6; } // zip off and back
      grp.position.set(x, y, cz + Math.cos(a * 1.7) * 1.2);
      grp.rotation.set(Math.sin(t * 1.3) * 0.05 + (zapping && k < 1.6 ? Math.sin(k * 18) * 0.12 : 0), t * 0.8, Math.cos(t * 1.1) * 0.05);
      beam.visible = zapping && k < 1.6;
      beamMat.opacity = beam.visible ? 0.55 * Math.sin((k / 1.6) * Math.PI) : 0;
    });
    hitters.push((ray) => {
      if (ray.ray.distanceSqToPoint(ufo.pos) > 2 * 2 || now - ufo.zap < 3.3) return null;
      ufo.zap = now;
      return 'ufo';
    });
    out.ufo = ufo;
  }

  if (kinds.includes('turtle')) {
    // a sea turtle swimming slow loops in the far water beyond the reef; tap it and it does a somersault
    const im = new THREE.InstancedMesh(turtleGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true }), 1);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.frustumCulled = false;
    root.add(im);
    const tu = { pos: new THREE.Vector3(), flip: -99, ph: rnd() * 6.3 }, Rx = extent.x * 0.8, cz = -extent.z - 5, K = 2;
    const eu = new THREE.Euler(0, 0, 0, 'YXZ');
    let now = 0;
    anims.push((t) => {
      now = t;
      const a = t * 0.09 + tu.ph, k = (t - tu.flip) / 1.4, flipping = k >= 0 && k < 1;
      tu.pos.set(Math.sin(a) * Rx, 3.2 + Math.sin(t * 0.6) * 0.35 + (flipping ? Math.sin(k * Math.PI) * 0.8 : 0), cz + Math.cos(a) * 1.8);
      const vx = Math.cos(a) * Rx, vz = -Math.sin(a) * 1.8;
      // nose along its path, rolling gently as it paddles; a full head-over-heels turn when tapped
      eu.set((flipping ? -k * Math.PI * 2 : 0) + 0.15, Math.atan2(-vx, -vz), Math.sin(t * 1.6) * 0.12);
      dummy.position.copy(tu.pos);
      dummy.quaternion.setFromEuler(eu);
      dummy.scale.set(K, K * (1 + Math.sin(t * 3.2) * 0.04), K);
      dummy.updateMatrix();
      im.setMatrixAt(0, dummy.matrix);
      im.instanceMatrix.needsUpdate = true;
    });
    hitters.push((ray) => {
      if (ray.ray.distanceSqToPoint(tu.pos) > 1.9 * 1.9 || now - tu.flip < 1.5) return null;
      tu.flip = now;
      return 'turtle';
    });
    out.turtle = tu;
  }

  if (kinds.includes('goat')) {
    // a mountain goat bounding round the edge of the island, turning back before any track; tap it and it leaps
    const ring = edgeRing(extent, blocked);
    const im = new THREE.InstancedMesh(goatGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true }), 1);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.frustumCulled = false;
    im.castShadow = true;
    im.count = ring.starts.length ? 1 : 0;
    root.add(im);
    out.goat = im;
    const g = { u: ring.starts[Math.floor(rnd() * ring.starts.length)] ?? 0, dir: rnd() < 0.5 ? 1 : -1, leap: -99, ph: rnd() * 6.3 };
    const eu = new THREE.Euler(0, 0, 0, 'YXZ');
    let now = 0, last = 0;
    anims.push((t) => {
      if (!im.count) return;
      const dt = Math.min(0.1, Math.max(0, t - last));
      last = now = t;
      const k = t - g.leap, leaping = k >= 0 && k < 1.2;
      // bounds along for a while, then stops to look about
      const resting = !leaping && Math.sin(t * 0.3 + g.ph) > 0.6;
      const next = g.u + g.dir * dt * (resting ? 0 : leaping ? 1.8 : 0.8);
      if (ring.free(next)) g.u = next; else g.dir = -g.dir;
      const [x, z, side] = ring.along(g.u);
      const bound = resting ? 0 : Math.abs(Math.sin(t * 6 + g.ph)) * 0.18;
      dummy.position.set(x, bound + (leaping ? Math.sin((k / 1.2) * Math.PI) * 1.3 : 0), z);
      eu.set(leaping ? -Math.sin((k / 1.2) * Math.PI * 2) * 0.4 : resting ? 0 : -bound * 0.8, ring.YAW[side] + (g.dir < 0 ? Math.PI : 0) + (resting ? Math.sin(t * 1.5) * 0.6 : 0), 0);
      dummy.quaternion.setFromEuler(eu);
      dummy.scale.setScalar(2);
      dummy.updateMatrix();
      im.setMatrixAt(0, dummy.matrix);
      im.instanceMatrix.needsUpdate = true;
    });
    const at = new THREE.Vector3();
    hitters.push((ray) => {
      if (!im.count) return null;
      im.getMatrixAt(0, dummy.matrix);
      at.setFromMatrixPosition(dummy.matrix).y += 1;
      if (ray.ray.distanceSqToPoint(at) > 1.4 * 1.4 || now - g.leap < 1.3) return null;
      g.leap = now;
      return 'goat';
    });
  }

  if (kinds.includes('dino')) {
    // Dino Valley: a long-neck dinosaur plodding round the edge of the island, turning back before any track;
    // it stops now and then to look about; tap it and it rears up and roars
    const ring = edgeRing(extent, blocked);
    const im = new THREE.InstancedMesh(dinoGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true }), 1);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.frustumCulled = false;
    im.castShadow = true;
    im.count = ring.starts.length ? 1 : 0;
    root.add(im);
    out.dino = im;
    const d = { u: ring.starts[Math.floor(rnd() * ring.starts.length)] ?? 0, dir: rnd() < 0.5 ? 1 : -1, roar: -99, ph: rnd() * 6.3 };
    const eu = new THREE.Euler(0, 0, 0, 'YXZ');
    let now = 0, last = 0;
    anims.push((t) => {
      if (!im.count) return;
      const dt = Math.min(0.1, Math.max(0, t - last));
      last = now = t;
      const k = (t - d.roar) / 1.8, roaring = k >= 0 && k < 1;
      const resting = roaring || Math.sin(t * 0.25 + d.ph) > 0.55;
      const next = d.u + d.dir * dt * (resting ? 0 : 0.45);
      if (ring.free(next)) d.u = next; else d.dir = -d.dir;
      const [x, z, side] = ring.along(d.u);
      const plod = resting ? 0 : Math.sin(t * 4 + d.ph);
      // rearing: tips back on its hind legs, then thumps down
      const rear = roaring ? Math.sin(Math.min(1, k * 1.6) * Math.PI) * 0.45 : 0;
      dummy.position.set(x, Math.abs(plod) * 0.05 + rear * 0.5, z);
      eu.set(rear, ring.YAW[side] + (d.dir < 0 ? Math.PI : 0) + (resting && !roaring ? Math.sin(t * 0.8) * 0.5 : 0), plod * 0.04);
      dummy.quaternion.setFromEuler(eu);
      dummy.scale.setScalar(2.2);
      dummy.updateMatrix();
      im.setMatrixAt(0, dummy.matrix);
      im.instanceMatrix.needsUpdate = true;
    });
    const at = new THREE.Vector3();
    hitters.push((ray) => {
      if (!im.count) return null;
      im.getMatrixAt(0, dummy.matrix);
      at.setFromMatrixPosition(dummy.matrix).y += 1.8;
      if (ray.ray.distanceSqToPoint(at) > 2 * 2 || now - d.roar < 1.9) return null;
      d.roar = now;
      return 'dino';
    });
  }

  if (kinds.includes('hatch') && nests.length) {
    // Dino Valley: tap a nest and a baby dinosaur pops up out of an egg, looks about, squeaks and ducks back
    const spots = nests.slice(0, 8).map((p) => ({ pos: new THREE.Vector3(p.x, p.y, p.z), at: -99 }));
    const im = new THREE.InstancedMesh(babyDinoGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true }), spots.length);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.frustumCulled = false;
    root.add(im);
    const eu = new THREE.Euler(0, 0, 0, 'YXZ');
    let now = 0;
    anims.push((t) => {
      now = t;
      spots.forEach((s, i) => {
        const k = t - s.at;
        // out of sight (scaled to nothing) until tapped; up, a look round, then back down
        const h = k < 0 || k > 2.8 ? 0 : k < 0.25 ? k / 0.25 : k < 2.5 ? 1 : 1 - (k - 2.5) / 0.3;
        dummy.position.set(s.pos.x, s.pos.y - 0.6 * (1 - h) + 0.25 * h + (h === 1 ? Math.abs(Math.sin(k * 6)) * 0.06 : 0), s.pos.z);
        // the camera looks down steeply: lean back so its face (not the top of its head) looks up at you, turning to look about
        eu.set(-0.95, Math.PI + Math.sin(k * 2.2) * 0.6, 0);
        dummy.quaternion.setFromEuler(eu);
        dummy.scale.setScalar(h > 0 ? 3.6 : 0.0001);
        dummy.updateMatrix();
        im.setMatrixAt(i, dummy.matrix);
      });
      im.instanceMatrix.needsUpdate = true;
    });
    hitters.push((ray) => {
      for (const s of spots) {
        if (ray.ray.distanceSqToPoint(s.pos) > 0.85 * 0.85 || now - s.at < 2.9) continue;
        s.at = now;
        return 'hatch';
      }
      return null;
    });
    out.hatch = spots;
  }

  if (kinds.includes('sleeper')) {
    // night: the dinosaur (or the goat) lies asleep near the front edge of the island, breathing slowly, with
    // "Z"s floating up; tap it and it half wakes with a sleepy yawn, then settles down again
    const which = sleeper === 'goat' ? 'goat' : 'dino';
    const ring = edgeRing(extent, blocked);
    // on the front edge and as near the middle as it can be, so it is on screen (a corner can be cut off on a phone)
    const score = (v) => { const [px, pz] = ring.along(v); return pz * 3 - Math.abs(px); };
    const u = ring.starts.reduce((best, v) => (score(v) > score(best) ? v : best), ring.starts[0] ?? 0);
    const im = new THREE.InstancedMesh(which === 'goat' ? goatGeometry() : dinoGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true }), 1);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.frustumCulled = false;
    im.count = ring.starts.length ? 1 : 0;
    root.add(im);
    const K = which === 'goat' ? 2 : 2.2, sink = (which === 'goat' ? 0.25 : 0.38) * K; // how far the legs tuck under
    const [x, z, side] = ring.along(u);
    const zzz = zzzSprites(root);
    const nap = { pos: new THREE.Vector3(x, 0, z), wake: -99, kind: which };
    const head = new THREE.Vector3(), eu = new THREE.Euler(0, 0, 0, 'YXZ');
    let now = 0;
    anims.push((t) => {
      if (!im.count) return;
      now = t;
      const k = (t - nap.wake) / 1.8, waking = k >= 0 && k < 1;
      const up = waking ? Math.sin(Math.min(1, k * 1.5) * Math.PI) : 0;
      // lying down: legs tucked under (sunk into the grass), head turned towards you, breathing
      const breath = Math.sin(t * 1.6);
      dummy.position.set(x, -sink * (1 - up), z);
      eu.set(0, ring.YAW[side] + 0.9 - up * 0.5, 0);
      dummy.quaternion.setFromEuler(eu);
      dummy.scale.set(K * (1 + breath * 0.025), K * (0.9 + up * 0.1), K * (1 + breath * 0.025));
      dummy.updateMatrix();
      im.setMatrixAt(0, dummy.matrix);
      im.instanceMatrix.needsUpdate = true;
      head.set(x, (which === 'goat' ? 1.0 : 1.8) * K * 0.55, z);
      if (!waking) zzz(t, head); else zzz(t, head.set(0, -50, 0)); // no snoring while it is awake
    });
    const at = new THREE.Vector3();
    hitters.push((ray) => {
      if (!im.count || ray.ray.distanceSqToPoint(at.set(x, K * 0.6, z)) > 1.8 * 1.8 || now - nap.wake < 1.9) return null;
      nap.wake = now;
      return 'sleeper';
    });
    out.sleeper = nap;
  }

  if (kinds.includes('volcano')) {
    // a smoking volcano on a floating island in the far sky; tap it and it erupts
    const grp = new THREE.Group();
    const side = rnd() < 0.5 ? -1 : 1;
    grp.position.set(side * extent.x * 0.45, -2, -extent.z - 13);
    grp.scale.setScalar(1.15);
    grp.rotation.x = -0.7; // the camera looks down steeply: lean it back so it shows its side (and its lava), not just its top
    root.add(grp);
    grp.add(new THREE.Mesh(volcanoGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true })));
    const glow = new THREE.Mesh(new THREE.CircleGeometry(0.85, 14).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ff8a2a' }));
    glow.position.y = 3.31;
    grp.add(glow);
    const nSmoke = Q.name === 'low' ? 4 : 7, nLava = 12;
    const smoke = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.6, 1), new THREE.MeshLambertMaterial({ color: '#9a8c92', flatShading: true }), nSmoke);
    const lava = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.34, 0), new THREE.MeshBasicMaterial({ color: "#ff7a1a" }), nLava);
    // smoke and lava go straight up from the crater, not along the leaning mountain
    const fx = new THREE.Group();
    root.add(fx);
    grp.updateMatrixWorld(true);
    fx.position.copy(grp.localToWorld(new THREE.Vector3(0, 3.3, 0)));
    root.worldToLocal(fx.position);
    for (const im of [smoke, lava]) { im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.frustumCulled = false; fx.add(im); }
    const puffs = Array.from({ length: nSmoke }, (_, i) => ({ ph: i / nSmoke, dx: rnd() - 0.5 }));
    const blobs = Array.from({ length: nLava }, () => ({ v: new THREE.Vector3(), delay: 0 }));
    const crater = new THREE.Vector3(0, 0, 0), world = new THREE.Vector3();
    let now = 0, erupt = -99;
    anims.push((t) => {
      now = t;
      const k = t - erupt, erupting = k >= 0 && k < 2.6;
      glow.material.color.setRGB(1, 0.45 + (erupting ? 0.35 : Math.sin(t * 2) * 0.08), 0.12);
      // smoke puffs rise, drift with the wind and swell, then start again (a big dark plume when it erupts)
      const speed = erupting ? 0.45 : 0.14;
      puffs.forEach((p, i) => {
        const u = (t * speed + p.ph) % 1;
        dummy.position.set(p.dx * 0.8 + u * 2.2, u * (erupting ? 6 : 3.8), p.dx * 0.5);
        dummy.rotation.set(u * 2, i, 0);
        dummy.scale.setScalar((0.5 + u * (erupting ? 2.6 : 1.6)) * Math.sin(Math.min(1, u * 1.2) * Math.PI) + 0.01);
        dummy.updateMatrix();
        smoke.setMatrixAt(i, dummy.matrix);
      });
      smoke.instanceMatrix.needsUpdate = true;
      // lava blobs fly up out of the crater and fall back down the sides
      blobs.forEach((b, i) => {
        const q = k - b.delay;
        if (!erupting || q < 0 || q > 1.8) dummy.scale.setScalar(0);
        else { dummy.position.copy(crater).addScaledVector(b.v, q); dummy.position.y -= 4.5 * q * q; dummy.scale.setScalar(1); }
        dummy.rotation.set(q * 5, i, 0);
        dummy.updateMatrix();
        lava.setMatrixAt(i, dummy.matrix);
      });
      lava.instanceMatrix.needsUpdate = true;
      grp.position.x = side * extent.x * 0.45 + (erupting && k < 0.8 ? Math.sin(k * 60) * 0.08 : 0); // a little rumble
    });
    hitters.push((ray) => {
      grp.updateMatrixWorld();
      if (!grp.visible || now - erupt < 2.8) return null;
      // anywhere on the mountain counts: near the crater, or on the cone below it
      for (const y of [3, 1, -1]) { world.set(0, y, 0); grp.localToWorld(world); if (ray.ray.distanceSqToPoint(world) < (y === 3 ? 2.6 : 3.4) ** 2) {
        erupt = now;
        blobs.forEach((b, i) => { const a = (i / nLava) * Math.PI * 2 + rnd(); b.v.set(Math.cos(a) * (0.8 + rnd() * 1.4), 4.5 + rnd() * 2.5, Math.sin(a) * (0.6 + rnd()) ); b.delay = rnd() * 0.5; });
        return 'volcano';
      } }
      return null;
    });
    out.volcano = {
      grp, side, get erupt() { return erupt; },
      /** Hidden (with its smoke) when this framing puts its crater behind the top bar: only its underside would peek out. */
      show(on) { grp.visible = fx.visible = on; },
    };
  }
  critters3(kinds, { root, rnd, extent, Q, blocked, props, tod, anims, hitters, out, edgeRing }); // Harbour City, Spooky Hollow
  if (kinds.includes('fairground')) out.fair = fairground({ root, rnd, extent, Q, blocked, tod, anims, hitters });
  return out;
}
