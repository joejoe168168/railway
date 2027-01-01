// Two more engines for the Garage: the Rocket (earned at Star Station) and the Dragon (earned at the Funfair), with
// their own wagons. makeTrain (models.js) calls these with its tool kit: materials in the player's paint, part(),
// wheels and the face; so patterns, ghosts, night glow and merging work as they do for every other engine.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/** A round body lying along x: points are [x, radius] from the back to the front. Patterns wrap round it. */
function turned(points, segs = 20) {
  const g = new THREE.LatheGeometry(points.map(([x, r]) => new THREE.Vector2(Math.max(r, 1e-4), x)), segs);
  return g.rotateZ(-Math.PI / 2); // y (the lathe's axis) → x
}
/** A flat shape with some thickness, standing in the x–y plane. */
function slab(points, depth) {
  const s = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
  return new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false }).translate(0, 0, -depth / 2);
}
const tube = (points, r, n = 10) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), n, r, 5);
/** A car: the group world.js moves along the track, and in it the body that tips over in a crash. */
function carriage() {
  const car = new THREE.Group(), cb = new THREE.Group();
  car.add(cb);
  car.userData.body = cb;
  return [car, cb];
}

// ---------------------------------------------------------------- the Rocket
/** A brass-framed round window on each side. */
function portholes(k, xs, r, parent, y = 0.7, z = 0.315) {
  for (const x of xs) for (const s of [-1, 1]) {
    k.part(new THREE.TorusGeometry(r, r * 0.26, 6, 16), k.gold, x, y, s * z, parent).rotation.x = -s * 0.12;
    k.part(new THREE.CylinderGeometry(r, r, 0.05, 14).rotateX(Math.PI / 2), k.glass, x, y, s * (z - 0.012), parent);
  }
}

export function rocketEngine(k, lb, loco) {
  const { part, m, body, dark, gold, cab } = k;
  const white = m('#fff6ea'), red = m('#ff5a4d');
  part(new THREE.BoxGeometry(1.3, 0.14, 0.56), dark, -0.04, 0.3, 0, lb);
  for (const x of [-0.36, 0.3]) part(new RoundedBoxGeometry(0.14, 0.2, 0.6, 1, 0.03), gold, x, 0.4, 0, lb); // the cradle it lies in
  // the fuselage, a white nose (the face looks out of it, a little upwards) and brass rings where they join
  part(turned([[-0.62, 0.23], [-0.5, 0.3], [-0.2, 0.345], [0.12, 0.35], [0.4, 0.33]]), body, 0, 0.68, 0, lb);
  part(turned([[0.4, 0.33], [0.56, 0.305], [0.7, 0.25], [0.8, 0.17], [0.86, 0.08], [0.875, 0]]), white, 0, 0.68, 0, lb);
  for (const [x, r] of [[0.4, 0.335], [-0.5, 0.305]]) part(new THREE.TorusGeometry(r, 0.028, 6, 24).rotateY(Math.PI / 2), gold, x, 0.68, 0, lb);
  portholes(k, [-0.27, 0.16], 0.1, lb, 0.72, 0.335);
  // three fins at the tail: one on top, one low on each side
  const fin = [[0.16, 0], [-0.34, 0], [-0.46, 0.34], [-0.3, 0.36]];
  for (const a of [0, 1.95, -1.95]) {
    const f = part(slab(fin, 0.055), red, -0.3, 0.68 + Math.cos(a) * 0.27, Math.sin(a) * 0.27, lb);
    f.rotation.x = a;
    if (a) f.scale.y = 0.68; // (the sides must clear the platforms)
  }
  // an open cockpit on top, with a little windscreen
  part(new THREE.TorusGeometry(0.17, 0.035, 6, 18).rotateX(Math.PI / 2).scale(1.15, 1, 1), gold, -0.02, 1.0, 0, lb);
  part(new THREE.CylinderGeometry(0.17, 0.17, 0.03, 16).scale(1.15, 1, 1), dark, -0.02, 0.995, 0, lb);
  part(new THREE.CylinderGeometry(0.19, 0.21, 0.15, 12, 1, true, Math.PI * 0.2, Math.PI * 0.6), m('#bfe6ff', { side: THREE.DoubleSide }), -0.01, 1.07, 0, lb);
  part(turned([[-0.72, 0.21], [-0.64, 0.15], [-0.58, 0.14]], 14), dark, 0, 0.68, 0, lb); // the engine bell
  // the flame flickers as it rolls
  const flame = new THREE.Group();
  flame.position.set(-0.68, 0.68, 0);
  for (const [r, len, c] of [[0.15, 0.27, '#ff8a2b'], [0.09, 0.31, '#ffe45c']]) part(turned([[-len, 0], [-len * 0.45, r * 0.72], [0, r]], 9), m(c, { emissive: c, emissiveIntensity: 1.35 }), 0, 0, 0, flame).castShadow = false;
  lb.add(flame);
  loco.userData.flame = flame;
  let far = 0;
  k.rollers.push((d = 0) => { far += d; flame.scale.set(1 + Math.sin(far * 9) * 0.18 + Math.sin(far * 23) * 0.08, 1 + Math.sin(far * 13) * 0.1, 1 + Math.cos(far * 11) * 0.1); });
  part(new THREE.SphereGeometry(0.055, 8, 6), m('#fff6c2', { emissive: '#ffe680', emissiveIntensity: 1.2 }), 0.68, 0.38, 0, lb).castShadow = false;
  part(new RoundedBoxGeometry(0.07, 0.1, 0.62, 1, 0.02), cab, 0.63, 0.31, 0, lb);
  k.addWheels(lb, [-0.42, 0.0, 0.42], 0.15);
  loco.userData.eyes = k.addFace(lb, 0.785, 0.835, 0.72, 1.1);
  loco.userData.chimney = new THREE.Vector3(-0.8, 0.98, 0); // white puffs behind it
}

/** Its wagons: a space capsule with a small alien at the window, and a flat wagon that brings home a planet and a star. */
export function rocketCar(k, planet) {
  const { part, m, body, dark, gold } = k, [car, cb] = carriage();
  part(new THREE.BoxGeometry(1.06, 0.12, 0.56), dark, 0, 0.28, 0, cb);
  if (planet) {
    part(new RoundedBoxGeometry(1.08, 0.24, 0.66, 2, 0.08), body, 0, 0.46, 0, cb);
    part(new RoundedBoxGeometry(1.1, 0.05, 0.68, 1, 0.02), gold, 0, 0.57, 0, cb);
    part(new THREE.SphereGeometry(0.24, 16, 12), m('#ffb347', { roughness: 0.7, metalness: 0 }), -0.2, 0.84, 0, cb);
    part(new THREE.TorusGeometry(0.245, 0.03, 5, 20).rotateX(Math.PI / 2), m('#ff7f50', { roughness: 0.7, metalness: 0 }), -0.2, 0.86, 0, cb);
    const ring = part(new THREE.TorusGeometry(0.35, 0.035, 5, 28).scale(1, 1, 0.4).rotateX(Math.PI / 2), m('#c9a7ff', { roughness: 0.6, metalness: 0 }), -0.2, 0.86, 0, cb);
    ring.rotation.set(0.28, 0, 0.2);
    const star = Array.from({ length: 10 }, (_, i) => { const a = (i / 10) * Math.PI * 2 + Math.PI / 2, r = i % 2 ? 0.09 : 0.2; return [Math.cos(a) * r, Math.sin(a) * r]; });
    const st = part(slab(star, 0.09), m('#ffe45c', { emissive: '#ffcf3a', emissiveIntensity: 0.3 }), 0.32, 0.82, 0, cb);
    st.rotation.set(0, 0.5, 0.15);
  } else {
    const white = m('#fff6ea');
    part(turned([[-0.4, 0.33], [0.4, 0.33]]), body, 0, 0.66, 0, cb);
    for (const s of [-1, 1]) {
      const cap = part(turned([[0, 0.33], [0.1, 0.28], [0.16, 0.18], [0.18, 0]]), white, s * 0.4, 0.66, 0, cb);
      cap.rotation.y = s > 0 ? 0 : Math.PI;
      part(new THREE.TorusGeometry(0.335, 0.026, 6, 24).rotateY(Math.PI / 2), gold, s * 0.4, 0.66, 0, cb);
    }
    portholes(k, [-0.22, 0.22], 0.115, cb, 0.7, 0.32);
    // the alien looks out of a hatch in the roof
    const green = m('#8fe36b', { roughness: 0.6, metalness: 0 });
    part(new THREE.TorusGeometry(0.16, 0.035, 6, 18).rotateX(Math.PI / 2), gold, 0, 0.98, 0, cb);
    part(new THREE.SphereGeometry(0.15, 12, 10), green, 0, 1.05, 0, cb).scale.set(1, 1.05, 1.1);
    for (const s of [-1, 1]) {
      part(new THREE.CylinderGeometry(0.012, 0.012, 0.14, 5), green, 0, 1.24, s * 0.06, cb).rotation.x = s * 0.3;
      part(new THREE.SphereGeometry(0.03, 8, 6), gold, 0, 1.31, s * 0.082, cb);
      part(new THREE.SphereGeometry(0.045, 8, 6), white, 0.125, 1.08, s * 0.062, cb);
      part(new THREE.SphereGeometry(0.024, 6, 5), dark, 0.16, 1.085, s * 0.062, cb);
    }
  }
  k.addWheels(cb, [-0.32, 0.32], 0.13);
  return car;
}

// ---------------------------------------------------------------- the Dragon
/** Flame-shaped tufts along its back: [x, y, height, lean]. */
function mane(k, list, parent, mt) {
  for (const [x, y, h, lean] of list) k.part(new THREE.ConeGeometry(0.1, h, 5).scale(1, 1, 0.5).translate(0, h / 2, 0), mt, x, y, 0, parent).rotation.z = lean;
}
/** The long round body with cream plates under it and a band of gold cloud-curls along each side. */
function dragonBody(k, parent, x0, x1, r = 0.29, y = 0.62) {
  const { part, m, body, gold } = k, n = Math.round((x1 - x0) / 0.2), cream = m('#ffeec2', { roughness: 0.7, metalness: 0 });
  part(turned([[x0, 0], [x0 + 0.03, r * 0.8], [x0 + 0.1, r], [x1 - 0.1, r], [x1 - 0.03, r * 0.8], [x1, 0]]), body, 0, y, 0, parent);
  for (let i = 0; i < n; i++) {
    const x = x0 + ((i + 0.5) / n) * (x1 - x0);
    part(new THREE.TorusGeometry(r * 0.96, 0.045, 5, 14, Math.PI * 0.8).rotateZ(Math.PI * 1.1).rotateY(Math.PI / 2), cream, x, y, 0, parent);
  }
  for (const s of [-1, 1]) for (let i = 0; i + 1 < n; i++) part(new THREE.TorusGeometry(0.055, 0.016, 5, 10, Math.PI * 1.5), gold, x0 + ((i + 1) / n) * (x1 - x0), y + 0.1, s * (r - 0.005), parent).rotation.x = -s * 0.35;
  return cream;
}

export function dragonEngine(k, lb, loco) {
  const { part, m, body, dark, gold } = k;
  const fire = m('#ff7a2f', { roughness: 0.6, metalness: 0 }), white = m('#ffffff', { roughness: 0.4, metalness: 0 }), pink = m('#ff7fa3', { roughness: 0.8, metalness: 0 });
  part(new THREE.BoxGeometry(1.44, 0.14, 0.6), dark, -0.02, 0.28, 0, lb);
  const cream = dragonBody(k, lb, -0.74, 0.42);
  mane(k, [[-0.6, 0.88, 0.2, 0.5], [-0.4, 0.89, 0.24, 0.45], [-0.18, 0.9, 0.27, 0.4]], lb, fire);
  part(new THREE.CylinderGeometry(0.2, 0.27, 0.5, 14), body, 0.34, 0.86, 0, lb).rotation.z = -0.5; // the neck
  // a big head: a round skull, a broad muzzle with a smile, gold nostrils
  const head = new THREE.Group();
  head.position.set(0.5, 1.08, 0);
  lb.add(head);
  part(new THREE.SphereGeometry(0.28, 18, 14).scale(1.02, 0.92, 1.1), body, 0, 0.04, 0, head);
  part(new RoundedBoxGeometry(0.34, 0.2, 0.42, 3, 0.09), body, 0.24, -0.05, 0, head);
  part(new RoundedBoxGeometry(0.31, 0.1, 0.36, 2, 0.045), cream, 0.22, -0.16, 0, head); // the lower jaw
  part(new THREE.TorusGeometry(0.17, 0.018, 5, 16, Math.PI), gold, 0.25, -0.105, 0, head).rotation.set(Math.PI / 2, 0, -Math.PI / 2); // a gold lip round the muzzle
  for (const s of [-1, 1]) {
    part(new THREE.SphereGeometry(0.055, 10, 8), gold, 0.37, 0.035, s * 0.1, head);
    part(new THREE.SphereGeometry(0.018, 6, 5), dark, 0.415, 0.045, s * 0.1, head);
    part(new THREE.SphereGeometry(0.045, 8, 6).scale(0.5, 0.7, 1), pink, 0.31, -0.045, s * 0.2, head);
    part(new THREE.ConeGeometry(0.03, 0.07, 6), white, 0.36, -0.14, s * 0.11, head).rotation.z = Math.PI; // two small teeth
    // antlers with one branch, a leaf-shaped ear, a bushy eyebrow and a long curly whisker
    part(tube([[-0.05, 0.24, s * 0.12], [-0.14, 0.36, s * 0.17], [-0.24, 0.42, s * 0.19], [-0.33, 0.53, s * 0.2]], 0.03), gold, 0, 0, 0, head);
    part(tube([[-0.17, 0.38, s * 0.175], [-0.16, 0.46, s * 0.21], [-0.18, 0.54, s * 0.23]], 0.024, 6), gold, 0, 0, 0, head);
    part(new THREE.ConeGeometry(0.07, 0.22, 6).scale(1, 1, 0.5), body, -0.12, 0.17, s * 0.32, head).rotation.set(s * 1.05, 0, 0.5);
    part(new THREE.CapsuleGeometry(0.032, 0.1, 3, 8).rotateX(Math.PI / 2), fire, 0.17, 0.3, s * 0.12, head).rotation.x = s * 0.08; // (raised: a kind face)
    part(tube([[0.33, -0.02, s * 0.19], [0.42, 0.03, s * 0.3], [0.32, 0.12, s * 0.4], [0.1, 0.06, s * 0.45], [-0.06, 0.13, s * 0.47]], 0.016, 14), gold, 0, 0, 0, head);
  }
  part(new THREE.TorusGeometry(0.085, 0.015, 6, 14, Math.PI).rotateZ(Math.PI).rotateY(Math.PI / 2), m('#3a1f2a', { roughness: 0.6, metalness: 0 }), 0.408, -0.035, 0, head); // its smile
  // a mane of flames round the back of its head, and a beard
  for (let i = 0; i < 7; i++) {
    const a = ((i - 3) / 3) * 1.9;
    const f = part(new THREE.ConeGeometry(0.085, 0.27, 5).scale(1, 1, 0.55).translate(0, 0.13, 0), fire, -0.12, 0.04 + Math.cos(a) * 0.19, Math.sin(a) * 0.22, head);
    f.rotation.set(a, 0, 0.95, 'XYZ');
  }
  part(new THREE.ConeGeometry(0.07, 0.2, 6), fire, 0.24, -0.28, 0, head).rotation.z = Math.PI + 0.2;
  // the pearl every dragon chases is its headlamp
  part(new THREE.SphereGeometry(0.09, 12, 10), m('#fff6c2', { emissive: '#ffe680', emissiveIntensity: 1.2 }), 0.68, 0.5, 0, lb).castShadow = false;
  part(new THREE.TorusGeometry(0.1, 0.022, 6, 16).rotateY(Math.PI / 2), gold, 0.67, 0.5, 0, lb);
  part(new THREE.CylinderGeometry(0.035, 0.07, 0.09, 8), gold, 0.67, 0.38, 0, lb);
  k.addWheels(lb, [-0.48, 0.0, 0.46], 0.15);
  // the usual face, but its mouth and cheeks are the ones on the muzzle
  const eyes = k.addFace(head, 0.225, 0.115, 0.3, 1.2);
  eyes.parent.children.filter((o) => o !== eyes).forEach((o) => o.removeFromParent());
  loco.userData.eyes = eyes;
  loco.userData.chimney = new THREE.Vector3(0.96, 1.14, 0); // it puffs from its nose
}

/** Its wagons are more dragon: a stretch of back with two children riding, and the end with its curled tail. */
export function dragonCar(k, tail) {
  const { part, m, body, dark, gold } = k, [car, cb] = carriage();
  const fire = m('#ff7a2f', { roughness: 0.6, metalness: 0 });
  part(new THREE.BoxGeometry(1.08, 0.12, 0.58), dark, 0, 0.28, 0, cb);
  if (tail) {
    dragonBody(k, cb, -0.36, 0.55, 0.28);
    mane(k, [[0.38, 0.87, 0.23, 0.4], [0.17, 0.87, 0.22, 0.45], [-0.04, 0.87, 0.2, 0.5]], cb, fire);
    // the tail curls up behind it, thinner and thinner, with a tuft of flames
    const pts = [[-0.22, 0.66], [-0.42, 0.74], [-0.54, 0.94], [-0.46, 1.14], [-0.28, 1.17]];
    const curve = new THREE.CatmullRomCurve3(pts.map(([x, y]) => new THREE.Vector3(x, y, 0))), N = 9;
    for (let i = 0; i < N; i++) {
      const a = curve.getPoint(i / N), b = curve.getPoint((i + 1) / N), r = 0.22 - i * 0.017;
      const o = part(new THREE.CylinderGeometry(r - 0.017, r, a.distanceTo(b) * 1.25, 12), body, (a.x + b.x) / 2, (a.y + b.y) / 2, 0, cb);
      o.rotation.z = Math.atan2(b.y - a.y, b.x - a.x) - Math.PI / 2;
    }
    for (const [a, h] of [[-1.5, 0.3], [-0.95, 0.26], [-2.05, 0.26]]) part(new THREE.ConeGeometry(0.08, h, 5).scale(1, 1, 0.6).translate(0, h / 2, 0), fire, -0.28, 1.17, 0, cb).rotation.z = a;
  } else {
    dragonBody(k, cb, -0.56, 0.56, 0.28);
    mane(k, [[0.44, 0.87, 0.22, 0.4], [-0.02, 0.87, 0.2, 0.45], [-0.46, 0.87, 0.22, 0.5]], cb, fire);
    [['#3a86ff', 0.21], ['#2fb36b', -0.25]].forEach(([c, x]) => {
      part(new RoundedBoxGeometry(0.24, 0.06, 0.4, 1, 0.025), gold, x, 0.9, 0, cb); // a saddle each
      part(new THREE.CylinderGeometry(0.09, 0.115, 0.22, 12), m(c, { roughness: 0.6, metalness: 0 }), x, 1.03, 0, cb);
      part(new THREE.SphereGeometry(0.1, 12, 10), m('#ffd9b0', { roughness: 0.7, metalness: 0 }), x, 1.22, 0, cb);
      for (const s of [-1, 1]) part(new THREE.SphereGeometry(0.018, 6, 4), dark, x + 0.09, 1.235, s * 0.04, cb);
      part(new THREE.ConeGeometry(0.1, 0.12, 10), m('#ffd23f', { roughness: 0.6, metalness: 0 }), x - 0.01, 1.35, 0, cb); // party hats
    });
  }
  k.addWheels(cb, [-0.32, 0.32], 0.13);
  return car;
}
