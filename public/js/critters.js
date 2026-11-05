// Little animals in the air over the board: butterflies fluttering about just above the grass
// (tap one and it flies off), a flock of birds circling high up, and tumbleweeds in the desert. Each kind is one instanced
// mesh (two instances per animal, one for each wing), so a whole flock is a single draw call.
import * as THREE from 'three';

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
 * Butterflies and/or birds for a world (birds not on the low tier). kinds: ['butterflies', 'birds']; extent: half the board size.
 * Returns { anims, hit(raycaster) } — hit() sends a tapped butterfly flying off and returns true.
 */
export function critters(kinds, root, rnd, extent, Q, { birdColor = '#3d3a4a' } = {}) {
  const anims = [];
  const out = { anims, hit: () => false };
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
    out.hit = (ray) => {
      const h = ray.intersectObject(im, false)[0];
      if (!h || h.instanceId === undefined) return false;
      const b = bf[Math.floor(h.instanceId / 2)];
      if (now - b.away < 7) return false;
      b.away = now;
      return true;
    };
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
        setWing(im, i * 2, pos, yaw, flap, 1, 0.85);
        setWing(im, i * 2 + 1, pos, yaw, flap, -1, 0.85);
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
    const weeds = Array.from({ length: n }, (_, i) => ({ z: (i % 2 ? -1 : 1) * (extent.z - 1), off: rnd() * span, sp: 1.1 + rnd() * 0.8, ph: rnd() * 6.3, k: 0.8 + rnd() * 0.4 }));
    anims.push((t) => {
      for (let i = 0; i < n; i++) {
        const w = weeds[i];
        const x = ((t * w.sp + w.off) % span) - span / 2;
        dummy.position.set(x, 0.4 * w.k + Math.abs(Math.sin(t * 3.2 * w.sp + w.ph)) * 0.35, w.z + Math.sin(t * 0.7 + w.ph) * 0.4);
        dummy.rotation.set(w.ph, 0, -(x + span / 2) / (0.42 * w.k));
        dummy.scale.setScalar(w.k);
        dummy.updateMatrix();
        im.setMatrixAt(i, dummy.matrix);
      }
      im.instanceMatrix.needsUpdate = true;
    });
  }
  return out;
}
