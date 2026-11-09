// Visual effects shared by every board: shader sky, animated water, toon outlines,
// cute "bean" characters, sparkles and the floating scenery around the island.
// Everything is made in code (no image files).
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

/** One clock for all shader animations (water, sky, lava). Updated by the board. */
export const fxTime = { value: 0 };

// ---------------------------------------------------------------- sky
/**
 * A big sphere that follows the camera. The colour depends on the view direction, so it shifts
 * gently when the board is turned. The camera mostly looks down, so the lower half matters most:
 * light haze at the horizon fading to a deeper sky colour below, plus a warm glow towards the sun.
 */
export function skyDome({ top, horizon, bottom, sun, sunDir, stars = 0, wisps = true }) {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    toneMapped: false,
    uniforms: {
      cTop: { value: new THREE.Color(top) },
      cHorizon: { value: new THREE.Color(horizon) },
      cBottom: { value: new THREE.Color(bottom) },
      cSun: { value: new THREE.Color(sun) },
      sunDir: { value: sunDir.clone().normalize() },
      uStars: { value: stars },
      uTime: fxTime,
    },
    defines: wisps ? { WISPS: 1 } : {},
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww; // always at the far plane
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 cTop, cHorizon, cBottom, cSun, sunDir;
      uniform float uStars, uTime;
      varying vec3 vDir;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
      }
      void main() {
        vec3 d = normalize(vDir);
        float y = d.y;
        vec3 col = y > 0.0 ? mix(cHorizon, cTop, smoothstep(0.0, 0.55, y)) : mix(cHorizon, cBottom, smoothstep(0.0, 0.9, -y));
        float s = max(dot(d, sunDir), 0.0);
        col += cSun * (pow(s, 6.0) * 0.28 + pow(s, 60.0) * 0.5);
        #ifdef WISPS
          // soft drifting cloud wisps
          vec2 uv = d.xz / (abs(d.y) + 0.35) * 2.2 + vec2(uTime * 0.012, 0.0);
          float n = noise(uv) * 0.6 + noise(uv * 2.3 + 7.1) * 0.3 + noise(uv * 5.1) * 0.1;
          float w = smoothstep(0.55, 0.85, n) * (1.0 - smoothstep(0.75, 1.0, abs(y))) * 0.22;
          col = mix(col, vec3(1.0), w);
        #endif
        if (uStars > 0.0) {
          vec2 g = d.xz / (abs(d.y) + 0.6) * 90.0;
          vec2 id = floor(g);
          float h = hash(id);
          float tw = 0.6 + 0.4 * sin(uTime * 2.0 + h * 40.0);
          float st = step(0.985, h) * smoothstep(0.35, 0.0, length(fract(g) - 0.5)) * tw;
          col += vec3(st) * uStars;
        }
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(300, 32, 16), mat);
  m.frustumCulled = false;
  m.renderOrder = -10;
  return m;
}

// ---------------------------------------------------------------- water
const waterCache = new Map();
/** Animated water for ponds: ripples, a light rim and twinkles. kind: water | ice | lava | candy | goo */
export function waterMaterial(kind = 'water') {
  if (waterCache.has(kind)) return waterCache.get(kind);
  const P = {
    water: ['#2a8fd6', '#7fd4ff', 1, 0.0],
    ice: ['#a9d8f0', '#ecf8ff', 0.25, 0.0],
    lava: ['#ff3d00', '#ffd23f', 0.6, 1.0],
    candy: ['#ff6fb5', '#ffd1ea', 0.8, 0.0],
    goo: ['#59d98e', '#c8ffd9', 0.8, 0.0],
  }[kind] || ['#2a8fd6', '#7fd4ff', 1, 0];
  const mat = new THREE.ShaderMaterial({
    uniforms: { cDeep: { value: new THREE.Color(P[0]) }, cLight: { value: new THREE.Color(P[1]) }, uWave: { value: P[2] }, uLava: { value: P[3] }, uTime: fxTime },
    vertexShader: /* glsl */`
      varying vec2 vP;
      void main() { vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform vec3 cDeep, cLight; uniform float uWave, uLava, uTime;
      varying vec2 vP;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      void main() {
        float r = length(vP) / 0.7;
        vec3 col = mix(cDeep, cLight, smoothstep(0.55, 1.0, r) * 0.7);
        float t = uTime;
        // ripples: two sets of soft rings drifting outwards
        float rip = sin(r * 22.0 - t * 2.4) * 0.5 + 0.5;
        float rip2 = sin((vP.x * 0.8 + vP.y) * 18.0 + t * 1.7) * 0.5 + 0.5;
        col += cLight * (pow(rip, 8.0) * 0.25 + pow(rip2, 10.0) * 0.18) * uWave;
        // flowing lava: bright cracks that move
        if (uLava > 0.5) {
          float f = sin(vP.x * 9.0 + t * 1.3) * sin(vP.y * 8.0 - t * 1.1);
          col = mix(col, cLight, smoothstep(0.6, 0.95, f) * 0.8);
        }
        // twinkles
        vec2 g = vP * 14.0; vec2 id = floor(g);
        float h = hash(id);
        float tw = step(0.93, h) * smoothstep(0.3, 0.0, length(fract(g) - 0.5)) * max(0.0, sin(t * 3.0 + h * 30.0));
        col += vec3(tw) * 0.8 * uWave;
        // bright rim
        col = mix(col, vec3(1.0), smoothstep(0.88, 1.0, r) * 0.45);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  waterCache.set(kind, mat);
  return mat;
}

// ---------------------------------------------------------------- outlines
const outlineCache = new Map();
function outlineMaterial(color) {
  const key = color.getHexString();
  if (outlineCache.has(key)) return outlineCache.get(key);
  const m = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', 'vec3 transformed = position + normalize(normal) * 0.022;');
  };
  m.customProgramCacheKey = () => 'toon-outline';
  outlineCache.set(key, m);
  return m;
}

/**
 * Cartoon outline (inverted hull) around every mesh in `root`: a slightly fattened back-face copy
 * in a dark shade of the mesh's own colour. Skips tiny, transparent and sprite meshes.
 */
// Hull geometry with smooth (averaged) normals, so corners of flat-shaded boxes stay closed.
const hullCache = new WeakMap();
function hullGeometry(g) {
  let h = hullCache.get(g);
  if (!h) {
    h = new THREE.BufferGeometry();
    h.setAttribute('position', g.attributes.position);
    if (g.index) h.setIndex(g.index);
    h = mergeVertices(h, 1e-3);
    h.computeVertexNormals();
    hullCache.set(g, h);
  }
  return h;
}

export function addOutlines(root, { minSize = 0.12 } = {}) {
  const meshes = [];
  // (parts hidden by a merge are skipped: their merged mesh gets the outline)
  root.traverse((o) => { if (o.isMesh && !o.userData.noOutline && !o.userData.isOutline && o.layers.isEnabled(0)) meshes.push(o); });
  const box = new THREE.Box3(), size = new THREE.Vector3();
  for (const o of meshes) {
    const mt = o.material;
    if (!mt || Array.isArray(mt) || mt.transparent || !mt.color || mt.isShaderMaterial) continue;
    if (!o.geometry.attributes.normal) continue;
    o.geometry.computeBoundingBox();
    box.copy(o.geometry.boundingBox).getSize(size);
    if (Math.max(size.x, size.y, size.z) < minSize) continue;
    // textured or merged (vertex-coloured, many colours in one mesh): one dark ink colour
    const c = mt.map || mt.vertexColors ? new THREE.Color('#3a2f45') : mt.color.clone().multiplyScalar(0.32);
    c.lerp(new THREE.Color('#2a2040'), 0.35);
    const hull = new THREE.Mesh(hullGeometry(o.geometry), outlineMaterial(c));
    hull.userData.isOutline = true;
    hull.castShadow = false;
    hull.receiveShadow = false;
    hull.raycast = () => {};
    o.add(hull);
  }
  return root;
}
export function setOutlinesVisible(root, on) {
  root.traverse((o) => { if (o.userData.isOutline) o.visible = on; });
}

// ---------------------------------------------------------------- characters
const BEAN_COLS = ['#ff8a80', '#ffd166', '#80deea', '#a5d6a7', '#ce93d8', '#ffab91', '#90caf9', '#f48fb1'];
const HATS = ['none', 'cap', 'bow', 'bun', 'none', 'cap'];
const sharedGeo = {};
const geo = (k, make) => sharedGeo[k] || (sharedGeo[k] = make());
const beanMats = new Map();
const bm = (c, o = {}) => {
  const k = c + JSON.stringify(o);
  if (!beanMats.has(k)) beanMats.set(k, new THREE.MeshStandardMaterial({ color: c, roughness: 0.6, ...o }));
  return beanMats.get(k);
};

/**
 * A little round passenger: bean body, big shiny eyes, rosy cheeks, stubby arms and a hat.
 * Faces +z. userData.anim(t, mood) makes it idle (breathe, blink, look around), wave or jump.
 */
export function bean(rnd, { color, hat, scale = 1, merge = false } = {}) {
  const g = new THREE.Group();
  const body = new THREE.Group();
  g.add(body);
  const col = color || BEAN_COLS[Math.floor(rnd * BEAN_COLS.length)];
  const skin = bm(col);
  const torso = new THREE.Mesh(geo('torso', () => new THREE.CapsuleGeometry(0.16, 0.14, 6, 12)), skin);
  torso.position.y = 0.3;
  torso.castShadow = true;
  body.add(torso);
  const eyeW = bm('#ffffff', { roughness: 0.3 }), eyeB = bm('#1d1b2a', { roughness: 0.2 }), cheekM = bm('#ff7fa3', { roughness: 0.8 });
  const eyes = new THREE.Group();
  eyes.position.set(0, 0.38, 0.13);
  body.add(eyes);
  for (const s of [-1, 1]) {
    const e = new THREE.Mesh(geo('eye', () => new THREE.SphereGeometry(0.045, 10, 8)), eyeB);
    e.position.set(s * 0.06, 0, 0.02);
    e.scale.set(0.9, 1.15, 0.6);
    e.userData.noOutline = true;
    eyes.add(e);
    const hl = new THREE.Mesh(geo('hl', () => new THREE.SphereGeometry(0.014, 6, 4)), eyeW);
    hl.position.set(s * 0.06 + 0.012, 0.018, 0.05);
    hl.userData.noOutline = true;
    eyes.add(hl);
    const ch = new THREE.Mesh(geo('cheek', () => new THREE.SphereGeometry(0.03, 8, 6)), cheekM);
    ch.position.set(s * 0.11, -0.05, 0.0);
    ch.scale.set(1, 0.6, 0.4);
    ch.userData.noOutline = true;
    eyes.add(ch);
  }
  const arms = [];
  for (const s of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(s * 0.16, 0.32, 0);
    const arm = new THREE.Mesh(geo('arm', () => new THREE.CapsuleGeometry(0.035, 0.1, 4, 8)), skin);
    arm.position.y = -0.07;
    arm.castShadow = true;
    pivot.add(arm);
    pivot.rotation.z = s * 0.35;
    body.add(pivot);
    arms.push(pivot);
  }
  const h = hat || HATS[Math.floor(rnd * 97) % HATS.length];
  if (h === 'cap') {
    const c = bm(['#e8453c', '#2f7fe0', '#2fb36b', '#8a5cf0'][Math.floor(rnd * 4)]);
    const crown = new THREE.Mesh(geo('capc', () => new THREE.SphereGeometry(0.15, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2)), c);
    crown.position.y = 0.5;
    const brim = new THREE.Mesh(geo('capb', () => new THREE.CylinderGeometry(0.09, 0.09, 0.02, 10)), c);
    brim.position.set(0, 0.5, 0.13);
    brim.scale.set(1, 1, 0.7);
    body.add(crown, brim);
  } else if (h === 'bow') {
    const c = bm('#ff4f9a');
    for (const s of [-1, 1]) { const b = new THREE.Mesh(geo('bow', () => new THREE.ConeGeometry(0.05, 0.09, 6)), c); b.position.set(s * 0.05, 0.5, 0.02); b.rotation.z = s * Math.PI / 2; body.add(b); }
  } else if (h === 'bun') {
    const b = new THREE.Mesh(geo('bun', () => new THREE.SphereGeometry(0.06, 8, 6)), bm('#6b4226'));
    b.position.set(0, 0.5, -0.04);
    body.add(b);
  } else if (h === 'driver') {
    const c = bm('#24408e');
    const crown = new THREE.Mesh(geo('drv', () => new THREE.CylinderGeometry(0.15, 0.14, 0.09, 12)), c);
    crown.position.y = 0.5;
    const brim = new THREE.Mesh(geo('capb', () => new THREE.CylinderGeometry(0.09, 0.09, 0.02, 10)), bm('#1d1b2a'));
    brim.position.set(0, 0.47, 0.13);
    brim.scale.set(1, 1, 0.7);
    body.add(crown, brim);
  }
  g.scale.setScalar(scale);
  // body, hat and face in one mesh, the eyes in another (they blink); the arms wave on their own
  if (merge) { mergeParts(body, { skip: (o) => o === eyes || arms.includes(o), uniform: true }); mergeParts(eyes, { uniform: true }); }
  const phase = rnd * 10;
  let blinkAt = 1 + rnd * 3, jumpT = -1;
  g.userData.jump = () => { jumpT = 0; };
  g.userData.anim = (t, dt, mood = 'idle') => {
    // breathe
    body.scale.set(1 + Math.sin(t * 3 + phase) * 0.03, 1 - Math.sin(t * 3 + phase) * 0.03, 1);
    // blink every few seconds
    blinkAt -= dt;
    eyes.scale.y = blinkAt < 0 ? 0.15 : 1;
    if (blinkAt < -0.12) blinkAt = 2 + Math.random() * 3;
    // look around
    eyes.position.x = Math.sin(t * 0.7 + phase) * 0.02;
    body.rotation.y = Math.sin(t * 0.5 + phase) * 0.25;
    if (mood === 'cheer') {
      body.position.y = Math.abs(Math.sin(t * 7 + phase)) * 0.18;
      arms[0].rotation.z = -2.4 + Math.sin(t * 14 + phase) * 0.4;
      arms[1].rotation.z = 2.4 - Math.sin(t * 14 + phase) * 0.4;
    } else if (mood === 'wave') {
      body.position.y = 0;
      arms[0].rotation.z = -0.35;
      arms[1].rotation.z = 2.3 + Math.sin(t * 9 + phase) * 0.45;
    } else if (mood === 'sad') {
      body.position.y = 0;
      arms[0].rotation.z = -0.15; arms[1].rotation.z = 0.15;
      eyes.position.y = 0.34;
      body.rotation.y = 0;
    } else {
      eyes.position.y = 0.38;
      arms[0].rotation.z = -0.35 - Math.sin(t * 3 + phase) * 0.05;
      arms[1].rotation.z = 0.35 + Math.sin(t * 3 + phase) * 0.05;
      body.position.y = 0;
    }
    if (jumpT >= 0) {
      jumpT += dt;
      body.position.y += Math.max(0, Math.sin(Math.min(1, jumpT / 0.45) * Math.PI)) * 0.35;
      if (jumpT > 0.45) jumpT = -1;
    }
  };
  return g;
}

// ---------------------------------------------------------------- sparkles
let starTex = null;
export function starTexture() {
  if (starTex) return starTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const grd = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.25, 'rgba(255,255,255,0.8)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, 64, 64);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4, r = i % 2 ? 6 : 30; ctx.lineTo(32 + Math.cos(a) * r, 32 + Math.sin(a) * r); }
  ctx.fill();
  starTex = new THREE.CanvasTexture(c);
  starTex.colorSpace = THREE.SRGBColorSpace;
  return starTex;
}

// ---------------------------------------------------------------- floating scenery
/** A small floating island with a few trees, for the distance. */
export function miniIsland(rnd, grass, dirt, foliage) {
  const g = new THREE.Group();
  const r = 2 + rnd() * 2.5;
  const top = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.92, 0.6, 9), new THREE.MeshStandardMaterial({ color: grass, flatShading: true, roughness: 1 }));
  const under = new THREE.Mesh(new THREE.ConeGeometry(r * 0.92, r * 1.6, 9), new THREE.MeshStandardMaterial({ color: dirt, flatShading: true, roughness: 1 }));
  under.rotation.x = Math.PI;
  under.position.y = -0.3 - r * 0.8;
  g.add(top, under);
  const n = 1 + Math.floor(rnd() * 3);
  const trunks = [], crowns = [];
  for (let i = 0; i < n; i++) {
    const a = rnd() * 6.3, d = rnd() * r * 0.6;
    const x = Math.cos(a) * d, z = Math.sin(a) * d, s = 0.8 + rnd() * 0.8;
    trunks.push(new THREE.CylinderGeometry(0.12 * s, 0.18 * s, 1 * s, 6).translate(x, 0.3 + 0.5 * s, z));
    crowns.push(new THREE.IcosahedronGeometry(0.7 * s, 0).translate(x, 0.3 + 1.3 * s, z));
  }
  g.add(new THREE.Mesh(mergeGeometries(trunks), new THREE.MeshStandardMaterial({ color: '#7b4a2a', flatShading: true })));
  g.add(new THREE.Mesh(mergeGeometries(crowns), new THREE.MeshStandardMaterial({ color: foliage, flatShading: true })));
  return g;
}

/** A soft rounded cloud made of a few merged spheres. */
export function puffyCloud(color, rnd, detail = 2) {
  const geos = [];
  const n = 4 + Math.floor(rnd() * 4);
  for (let i = 0; i < n; i++) {
    const r = 0.9 + rnd() * 0.9 - Math.abs(i - n / 2) * 0.12;
    const g = new THREE.IcosahedronGeometry(r, detail);
    g.translate((i - n / 2) * 0.95, rnd() * 0.35 + (r - 0.9) * 0.4, (rnd() - 0.5) * 0.9);
    geos.push(g);
  }
  // two small puffs on top for a cumulus outline
  for (let i = 0; i < 2; i++) {
    const g = new THREE.IcosahedronGeometry(0.7 + rnd() * 0.3, detail);
    g.translate((i - 0.5) * 1.2 + (rnd() - 0.5) * 0.6, 1.0 + rnd() * 0.2, (rnd() - 0.5) * 0.5);
    geos.push(g);
  }
  const geo = mergeGeometries(geos);
  // a flat underside, and shading from a bright top to a cooler, darker belly
  const pos = geo.attributes.position, cols = new Float32Array(pos.count * 3);
  const top = new THREE.Color(color), belly = top.clone().multiply(new THREE.Color(0.84, 0.88, 0.97)), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    let y = pos.getY(i);
    if (y < -0.3) { y = -0.3 + (y + 0.3) * 0.12; pos.setY(i, y); }
    c.copy(belly).lerp(top, THREE.MathUtils.smoothstep(y, -0.35, 1.1));
    cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3)); // (keeps the round sphere normals: soft, not faceted)
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness: 1, emissive: color, emissiveIntensity: 0.24 }));
  m.scale.y = 0.62;
  return m;
}

/** Layer for meshes replaced by a merged copy: never drawn, never hit by taps. */
export const HIDDEN_LAYER = 31;
const paintedMats = new Map();
/**
 * Merge the still parts of a model into a few meshes, so it costs a few draw calls instead of one per part.
 * Plain painted parts become one vertex-coloured mesh per kind of surface (with `uniform`, just one);
 * glowing parts (windows, lamps) are merged by colour and glow, keeping their material so night mode
 * still lights them. Textured and see-through parts are left alone, and so is any subtree for which
 * skip(object) is true (wheels, blinking eyes and other moving parts). Merged copies go into `parent`.
 */
export function mergeParts(parent, { skip = null, uniform = false } = {}) {
  parent.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(parent.matrixWorld).invert(), local = new THREE.Matrix4();
  const painted = new Map(), glowing = new Map();
  const visit = (o) => {
    if (o !== parent && skip && skip(o)) return;
    const m = o.material;
    if (o.isMesh && !o.isInstancedMesh && o.visible && o.layers.isEnabled(0) && !Array.isArray(m) && m?.isMeshStandardMaterial && !m.map && !m.transparent && !m.vertexColors && m.side === THREE.FrontSide && !o.userData.isOutline) {
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
      if (!g.attributes.normal) g.computeVertexNormals();
      g.applyMatrix4(local.multiplyMatrices(inv, o.matrixWorld));
      const lit = m.emissive.getHex() !== 0 && m.emissiveIntensity > 0;
      let key;
      if (lit) key = `${m.color.getHex()}|${m.emissive.getHex()}|${m.emissiveIntensity}|${m.roughness}|${o.castShadow}`;
      else {
        const n = g.attributes.position.count, col = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) { col[i * 3] = m.color.r; col[i * 3 + 1] = m.color.g; col[i * 3 + 2] = m.color.b; }
        g.setAttribute('color', new THREE.BufferAttribute(col, 3));
        key = uniform ? `u|${o.castShadow}` : `${m.roughness}|${m.metalness}|${m.flatShading}|${o.castShadow}|${o.receiveShadow}`;
      }
      const groups = lit ? glowing : painted;
      if (!groups.has(key)) groups.set(key, { m, cast: o.castShadow, receive: o.receiveShadow, list: [] });
      groups.get(key).list.push(g);
      o.layers.set(HIDDEN_LAYER);
      o.userData.painted = true;
    }
    for (const c of o.children) visit(c);
  };
  visit(parent);
  for (const [key, { m, cast, receive, list }] of painted) {
    const mk = uniform ? `u|${m.flatShading}` : key;
    if (!paintedMats.has(mk)) paintedMats.set(mk, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: uniform ? 0.6 : m.roughness, metalness: uniform ? 0.1 : m.metalness, flatShading: m.flatShading }));
    const merged = new THREE.Mesh(mergeGeometries(list), paintedMats.get(mk));
    merged.castShadow = cast; merged.receiveShadow = receive;
    parent.add(merged);
    for (const g of list) g.dispose();
  }
  for (const { m, cast, receive, list } of glowing.values()) {
    const merged = new THREE.Mesh(mergeGeometries(list), m);
    merged.castShadow = cast; merged.receiveShadow = receive;
    parent.add(merged);
    for (const g of list) g.dispose();
  }
}
