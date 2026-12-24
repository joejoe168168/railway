// The night sky over a night puzzle: a big, sleepy moon with a face in the far sky (tap it and it
// wakes up, smiles and sends a few shooting stars across the sky) and the odd shooting star on its own.
// The moon is two sprites (its glow and its face) and the shooting stars are one instanced mesh.
import * as THREE from 'three';
import { shared } from './fx.js';

const cache = {}; // the two faces and the glow, drawn once
function moonTexture(awake) {
  if (cache[awake]) return cache[awake];
  const S = 256, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d'), r = S * 0.46, cx = S / 2, cy = S / 2;
  const disk = g.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r);
  disk.addColorStop(0, '#fffbe6');
  disk.addColorStop(1, '#f3df9a');
  g.fillStyle = disk;
  g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
  // soft craters
  g.fillStyle = 'rgba(214, 186, 110, 0.35)';
  for (const [x, y, k] of [[-0.48, -0.42, 0.13], [0.5, -0.35, 0.09], [0.42, 0.5, 0.12], [-0.55, 0.38, 0.08], [0.05, -0.62, 0.07]]) {
    g.beginPath(); g.arc(cx + x * r, cy + y * r, k * r, 0, Math.PI * 2); g.fill();
  }
  // rosy cheeks
  g.fillStyle = 'rgba(255, 140, 150, 0.45)';
  for (const s of [-1, 1]) { g.beginPath(); g.ellipse(cx + s * r * 0.45, cy + r * 0.2, r * 0.14, r * 0.09, 0, 0, Math.PI * 2); g.fill(); }
  g.strokeStyle = g.fillStyle = '#5a4630';
  g.lineCap = 'round';
  g.lineWidth = S * 0.022;
  for (const s of [-1, 1]) {
    const ex = cx + s * r * 0.3, ey = cy - r * 0.08;
    if (awake) {
      // big shiny eyes
      g.fillStyle = '#3b2c1c';
      g.beginPath(); g.ellipse(ex, ey, r * 0.085, r * 0.12, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#ffffff';
      g.beginPath(); g.arc(ex - r * 0.025, ey - r * 0.045, r * 0.035, 0, Math.PI * 2); g.fill();
    } else {
      // sleepy closed eyes: little downward arcs
      g.beginPath(); g.arc(ex, ey - r * 0.04, r * 0.1, Math.PI * 0.15, Math.PI * 0.85); g.stroke();
    }
  }
  g.strokeStyle = '#5a4630';
  if (awake) {
    // a big open smile
    g.fillStyle = '#c0506a';
    g.beginPath(); g.arc(cx, cy + r * 0.2, r * 0.2, 0.1, Math.PI - 0.1); g.closePath(); g.fill(); g.stroke();
  } else {
    g.beginPath(); g.arc(cx, cy + r * 0.16, r * 0.14, Math.PI * 0.2, Math.PI * 0.8); g.stroke();
  }
  const tex = shared(new THREE.CanvasTexture(c));
  tex.colorSpace = THREE.SRGBColorSpace;
  return (cache[awake] = tex);
}

function glowTexture() {
  if (cache.glow) return cache.glow;
  const S = 128, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grd.addColorStop(0, 'rgba(255, 240, 190, 0.9)');
  grd.addColorStop(0.35, 'rgba(255, 230, 160, 0.35)');
  grd.addColorStop(1, 'rgba(255, 230, 160, 0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, S, S);
  return (cache.glow = shared(new THREE.CanvasTexture(c)));
}

/** A streak that is bright at its head (+y) and fades to nothing at its tail. */
function streakGeometry() {
  const geo = new THREE.CylinderGeometry(0.06, 0.0, 5, 6, 4, true);
  geo.translate(0, -2.5, 0); // head at the origin, tail trailing behind
  // bright at the head, fading to nothing (black, with additive blending) at the tail
  const p = geo.attributes.position, col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { const k = (1 + p.getY(i) / 5) ** 2; col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = k; }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

/**
 * A moon and shooting stars for a night puzzle. extent: half the board's size. Returns
 * { anims, hit(raycaster) } — hit() wakes the moon and returns 'moon' (once every few seconds).
 */
export function nightSky(root, rnd, extent, Q) {
  const anims = [];
  const asleep = moonTexture(false), awake = moonTexture(true);
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  const moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: asleep, transparent: true, depthWrite: false, fog: false }));
  // placed by place() for each camera framing, in the free sky beside or above the board
  const side = rnd() < 0.5 ? -1 : 1;
  const home = new THREE.Vector3(side * extent.x * 0.55, 8.5, -extent.z - 16);
  let size = 4.2;
  moon.renderOrder = glow.renderOrder = -1; // behind the board's see-through bits
  root.add(glow, moon);
  // shooting stars: a few streaks in the far sky, one instanced mesh
  const n = Q.name === 'low' ? 0 : 4;
  const im = n ? new THREE.InstancedMesh(streakGeometry(), new THREE.MeshBasicMaterial({ color: '#fff6c8', vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }), n) : null;
  const shots = [];
  const dummy = new THREE.Object3D(), up = new THREE.Vector3(0, 1, 0);
  if (im) {
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.frustumCulled = false;
    for (let i = 0; i < n; i++) { shots.push({ t: -1, from: new THREE.Vector3(), dir: new THREE.Vector3() }); dummy.scale.setScalar(0); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); }
    root.add(im);
  }
  // in the moon's part of the sky (shooting stars are measured in moon sizes, so they look the same on any screen)
  const launch = (s, near) => {
    const dx = (near ? (rnd() - 0.5) * 3 : (rnd() - 0.5) * 7) * size;
    s.from.set(home.x + dx, home.y + (0.4 + rnd() * 0.8) * size, home.z - size);
    s.dir.set(dx > 0 ? -1 : 1, -0.2 - rnd() * 0.15, 0).normalize(); // across the sky, towards the moon
    s.t = 0;
  };
  let next = 3 + rnd() * 4, now = 0, wokeAt = -99;
  anims.push((t, dt) => {
    now = t;
    // the moon bobs a little; awake, it bounces and grows for a moment, then nods off again
    const k = t - wokeAt;
    const wake = k < 2.6;
    moon.material.map = wake ? awake : asleep;
    const bounce = wake ? Math.sin(Math.min(1, k / 0.5) * Math.PI) * 0.18 : 0;
    moon.position.copy(home); glow.position.copy(home);
    moon.position.y = glow.position.y = home.y + (Math.sin(t * 0.35) * 0.06 + bounce * 0.5) * size;
    moon.scale.setScalar(size * (1 + bounce));
    glow.scale.setScalar(size * 2.6);
    moon.material.rotation = Math.sin(t * 0.5) * 0.06;
    glow.material.opacity = 0.75 + Math.sin(t * 1.3) * 0.12 + (wake ? 0.25 : 0);
    if (!im) return;
    if (t > next) { const s = shots.find((q) => q.t < 0); if (s) launch(s, false); next = t + 5 + rnd() * 7; }
    for (let i = 0; i < n; i++) {
      const s = shots[i];
      if (s.t < 0) continue;
      s.t += dt;
      const life = 1.1;
      if (s.t > life) { s.t = -1; dummy.scale.setScalar(0); }
      else {
        dummy.position.copy(s.from).addScaledVector(s.dir, s.t * 4 * size);
        dummy.quaternion.setFromUnitVectors(up, s.dir);
        dummy.scale.setScalar(Math.sin((s.t / life) * Math.PI) * size / 4.2);
      }
      dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
    }
    im.instanceMatrix.needsUpdate = true;
  });
  const tmp = new THREE.Vector3();
  return {
    anims,
    moon,
    side,
    /** Put the moon at screen point (ndcX, ndcY), diam (in NDC height units) across; null hides it. */
    place(cam, spot, dist) {
      moon.visible = glow.visible = !!spot;
      if (im) im.visible = !!spot;
      if (!spot) return;
      tmp.set(spot.x, spot.y, 0.5).unproject(cam).sub(cam.position).normalize();
      home.copy(cam.position).addScaledVector(tmp, dist);
      root.worldToLocal(home);
      size = spot.d * dist * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    },
    hit: (ray) => {
      if (!moon.visible || !ray.intersectObject(moon, false).length) return null;
      if (now - wokeAt < 2.6) return null;
      wokeAt = now;
      // a little shower of shooting stars from near the moon
      for (const s of shots) launch(s, true);
      return 'moon';
    },
  };
}
