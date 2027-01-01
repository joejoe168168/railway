// Visual effects shared by every board: shader sky, animated water, toon outlines,
// cute "bean" characters, sparkles and the floating scenery around the island.
// Everything is made in code (no image files).
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { quality } from './quality.js';

/** One clock for all shader animations (water, sky, lava). Updated by the board. */
export const fxTime = { value: 0 };
/** How bright shiny paint and unlit smoke look: 1 by day, lower at night. Updated by the board. */
export const fxLight = { value: 1 };
/** What the sky writes as alpha: 1, or 0 while post.js draws (it must know the sky, which is not tone mapped). */
export const skyAlpha = { value: 1 };

// ---------------------------------------------------------------- freeing GPU memory
/**
 * Materials and textures that live in a module-level cache and are used by every board. disposeTree() leaves
 * them alone. (A registry, not a userData flag: clones copy userData, and a clone belongs to its board.)
 * A cached thing that is missing here is still safe: three.js uploads it again when it is next drawn.
 */
const SHARED = new WeakSet();
export function shared(x) { SHARED.add(x); return x; }

// Materials wait here until the next board is thrown away. Freeing the last material that uses a shader
// deletes the compiled program, and the board that comes next would have to compile the same one again.
let oldMaterials = new Set();
/**
 * Free everything `root` owns on the graphics card: geometries, instance buffers, materials, textures and
 * shadow maps. Geometry from a cache may be freed too: it is uploaded again when next drawn.
 * `last`: a whole board is going (its materials are freed when the board after it goes).
 */
export function disposeTree(root, { last = false } = {}) {
  const mats = new Set();
  root.traverse((o) => {
    o.geometry?.dispose();
    if (o.isInstancedMesh || o.isLight) o.dispose();
    for (const m of [o.material, o.userData.solid].flat()) if (m?.isMaterial && !SHARED.has(m)) mats.add(m);
  });
  for (const m of mats) for (const k in m) if (m[k]?.isTexture && !SHARED.has(m[k])) m[k].dispose();
  if (last) { for (const m of oldMaterials) m.dispose(); oldMaterials = mats; }
  else for (const m of mats) m.dispose();
}

// ---------------------------------------------------------------- surfaces
// The materials every board shares outlive a change of quality: they are compiled again for the new tier.
const dressed = new Set();
quality.listeners.add(() => { for (const m of dressed) m.needsUpdate = true; });
const SHINE = /* glsl */`
  { // toy-shop shine: the sky mirrored at the edges and one soft window of light, without an environment map
    vec3 sN = normalize(normal), sV = normalize(vViewPosition);
    float edge = pow(1.0 - saturate(dot(sN, sV)), 3.0);
    vec3 sR = inverseTransformDirection(reflect(-sV, sN), viewMatrix);
    float lit = smoothstep(-0.15, 0.75, sR.y) * (0.10 + edge * 0.75) + smoothstep(0.86, 0.97, dot(sR, normalize(vec3(-0.45, 0.8, 0.45)))) * 0.6;
    outgoingLight += mix(vec3(0.93, 0.97, 1.0), diffuseColor.rgb * 1.6, metalnessFactor) * lit * uShine * uLight;
  }
  #include <opaque_fragment>`;
/** Give a standard material a glossy, painted-toy look (0 = none, 1 = lacquer). Very cheap: no extra texture. */
export function shiny(m, k = 0.6) {
  m.userData.shine = k;
  m.onBeforeCompile = (sh) => {
    if (quality.tier === 'low') return; // weak phones draw the plain material
    sh.uniforms.uShine = { value: k };
    sh.uniforms.uLight = fxLight;
    sh.fragmentShader = 'uniform float uShine, uLight;\n' + sh.fragmentShader.replace('#include <opaque_fragment>', SHINE);
  };
  m.customProgramCacheKey = () => (quality.tier === 'low' ? 'plain' : 'shiny');
  if (SHARED.has(m)) dressed.add(m);
  return m;
}
/** Loose stones: every little patch of the surface a slightly different shade (track ballast). */
export function pebbly(m) {
  m.onBeforeCompile = (sh) => {
    if (quality.tier === 'low') return;
    sh.vertexShader = 'varying vec3 vPeb;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vPeb = position;');
    sh.fragmentShader = 'varying vec3 vPeb;\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      {
        vec2 pc = vPeb.xz * 9.0, pi = floor(pc);
        float near = 9.0, tone = 0.0;
        for (int a = -1; a <= 1; a++) for (int b = -1; b <= 1; b++) {
          vec2 q = pi + vec2(a, b);
          vec2 h = fract(sin(vec2(dot(q, vec2(127.1, 311.7)), dot(q, vec2(269.5, 183.3)))) * 43758.5453);
          float d = length(q + h * 0.8 + 0.1 - pc);
          if (d < near) { near = d; tone = h.x; }
        }
        diffuseColor.rgb *= (0.84 + tone * 0.34) * (1.06 - smoothstep(0.25, 0.75, near) * 0.34);
      }`);
  };
  m.customProgramCacheKey = () => (quality.tier === 'low' ? 'plain' : 'pebbly');
  if (SHARED.has(m)) dressed.add(m);
  return m;
}

// ---------------------------------------------------------------- sky
/**
 * A big sphere that follows the camera. The colour depends on the view direction, so it shifts
 * gently when the board is turned. The camera mostly looks down, so the lower half matters most:
 * light haze at the horizon fading to a deeper sky colour below, plus a warm glow towards the sun.
 */
export function skyDome({ top, horizon, bottom, sun, sunDir, stars = 0, wisps = true, wisp = '#ffffff', wispI = 0.3 }) {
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
      cWisp: { value: new THREE.Color(wisp) },
      uWisp: { value: wispI },
      uTime: fxTime,
      uAlpha: skyAlpha,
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
      uniform vec3 cTop, cHorizon, cBottom, cSun, cWisp, sunDir;
      uniform float uStars, uTime, uWisp, uAlpha;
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
          vec2 uv = d.xz / (abs(d.y) + 0.35) * vec2(1.7, 3.2) + vec2(uTime * 0.012, 0.0);
          float n = noise(uv) * 0.55 + noise(uv * 2.3 + 7.1) * 0.3 + noise(uv * 5.1) * 0.15;
          float w = smoothstep(0.46, 0.8, n) * (1.0 - smoothstep(0.8, 1.0, abs(y))) * uWisp;
          col = mix(col, cWisp, w);
        #endif
        if (uStars > 0.0) {
          vec2 g = d.xz / (abs(d.y) + 0.6) * 90.0;
          vec2 id = floor(g);
          float h = hash(id);
          float tw = 0.6 + 0.4 * sin(uTime * 2.0 + h * 40.0);
          float big = step(0.997, h);
          float st = step(0.985, h) * smoothstep(0.16 + big * 0.22, 0.0, length(fract(g) - 0.5)) * tw * (0.75 + big * 0.5);
          col += vec3(st) * uStars;
        }
        gl_FragColor = vec4(col, uAlpha);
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
  const mat = shared(new THREE.ShaderMaterial({
    uniforms: { cDeep: { value: new THREE.Color(P[0]) }, cLight: { value: new THREE.Color(P[1]) }, uWave: { value: P[2] }, uLava: { value: P[3] }, uTime: fxTime, uLight: fxLight },
    vertexShader: /* glsl */`
      varying vec2 vP;
      void main() { vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform vec3 cDeep, cLight; uniform float uWave, uLava, uTime, uLight;
      varying vec2 vP;
      vec2 hash2(vec2 p) { return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }
      // distance to the nearest edge between drifting cells: the net of light on the bottom of a pool
      float net(vec2 p, float t) {
        vec2 i = floor(p), f = fract(p);
        float a = 9.0, b = 9.0;
        for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
          vec2 o = hash2(i + vec2(x, y));
          float d = length(vec2(x, y) + 0.5 + 0.38 * sin(t + 6.283 * o) - f);
          if (d < a) { b = a; a = d; } else b = min(b, d);
        }
        return b - a;
      }
      void main() {
        float r = length(vP) / 0.7, ang = atan(vP.y, vP.x), t = uTime;
        // deep in the middle, pale over the shallows
        vec3 col = mix(cDeep, cLight, smoothstep(0.35, 1.0, r) * 0.75);
        float lines = 1.0 - smoothstep(0.02, 0.16, net(vP * 5.2 + vec2(t * 0.08, 0.0), t * 0.9));
        if (uLava > 0.5) {
          // glowing cracks between dark, cooling plates
          col = mix(mix(cDeep, vec3(0.32, 0.03, 0.0), 0.35), cLight, lines * (0.8 + 0.2 * sin(t * 2.0)));
        } else {
          col = mix(col, cLight * 1.08, lines * 0.55 * uWave);
          // sparkles
          vec2 g = vP * 11.0, id = floor(g), h = hash2(id);
          col += vec3(step(0.9, h.x) * smoothstep(0.3, 0.0, length(fract(g) - 0.5)) * max(0.0, sin(t * 2.6 + h.y * 30.0))) * uWave;
        }
        // foam lapping at the shore: a wobbly white edge and a thinner line that comes and goes
        float wob = sin(ang * 5.0 + t * 1.1) * 0.022 + sin(ang * 9.0 - t * 0.8) * 0.014;
        float lap = fract(t * 0.22);
        float foam = smoothstep(0.87, 0.91, r + wob) + (1.0 - smoothstep(0.0, 0.025, abs(r + wob - mix(0.6, 0.86, lap)))) * (1.0 - lap) * 0.5 * uWave;
        col = mix(col, uLava > 0.5 ? cLight : vec3(1.0), clamp(foam, 0.0, 1.0) * 0.82);
        gl_FragColor = vec4(col * mix(uLight, 1.0, uLava), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  waterCache.set(kind, mat);
  return mat;
}

// ---------------------------------------------------------------- outlines
const outlineCache = new Map();
function outlineMaterial(color) {
  const key = color.getHexString();
  if (outlineCache.has(key)) return outlineCache.get(key);
  const m = shared(new THREE.MeshBasicMaterial({ color, side: THREE.BackSide }));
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
  if (!beanMats.has(k)) beanMats.set(k, shared(new THREE.MeshStandardMaterial({ color: c, roughness: 0.6, ...o })));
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
    eyes.position.y = mood === 'sad' ? 0.34 : 0.38; // looking down when sad, and up again for any other mood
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
      body.rotation.y = 0;
    } else {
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
  starTex = shared(new THREE.CanvasTexture(c));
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

const cloudTex = [];
/** Three painted clouds: round puffs with sunlit tops, a cool flat belly and soft edges. Drawn once. */
function cloudTexture(k) {
  if (cloudTex[k]) return cloudTex[k];
  const c = document.createElement('canvas');
  c.width = 256; c.height = 144;
  const ctx = c.getContext('2d');
  const PUFFS = [
    [[58, 92, 30], [94, 70, 38], [140, 58, 44], [184, 78, 34], [212, 96, 22], [36, 104, 18], [120, 92, 34], [164, 96, 30]],
    [[48, 96, 24], [80, 78, 32], [118, 84, 30], [152, 62, 40], [194, 84, 32], [222, 102, 18], [28, 106, 14], [100, 98, 28], [172, 98, 28]],
    [[70, 88, 34], [112, 62, 42], [156, 82, 36], [190, 98, 24], [42, 102, 20], [132, 96, 30]],
  ][k];
  const disc = (x, y, r, inner, stops) => { const g = ctx.createRadialGradient(x, y, r * inner, x, y, r); for (const [at, col] of stops) g.addColorStop(at, col); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); };
  // the whole outline first in the belly colour, then each puff lit from above
  for (const [x, y, r] of PUFFS) disc(x, y + 2, r + 5, 0.8, [[0, 'rgba(196,217,244,1)'], [1, 'rgba(196,217,244,0)']]);
  for (const [x, y, r] of PUFFS) disc(x - r * 0.08, y - r * 0.16, r * 0.98, 0.35, [[0, 'rgba(255,255,255,1)'], [0.6, 'rgba(252,254,255,0.96)'], [1, 'rgba(236,245,255,0)']]);
  // a flat, softly fading underside
  ctx.globalCompositeOperation = 'source-atop';
  const belly = ctx.createLinearGradient(0, 78, 0, 120);
  belly.addColorStop(0, 'rgba(176,203,240,0)'); belly.addColorStop(1, 'rgba(168,196,236,0.85)');
  ctx.fillStyle = belly; ctx.fillRect(0, 0, 256, 144);
  ctx.globalCompositeOperation = 'destination-out';
  const cut = ctx.createLinearGradient(0, 106, 0, 122);
  cut.addColorStop(0, 'rgba(0,0,0,0)'); cut.addColorStop(1, 'rgba(0,0,0,1)');
  ctx.fillStyle = cut; ctx.fillRect(0, 100, 256, 44);
  const t = shared(new THREE.CanvasTexture(c));
  t.colorSpace = THREE.SRGBColorSpace;
  return (cloudTex[k] = t);
}
const cloudMats = new Map();
/** A soft, bright cloud that always faces the camera (two triangles; `color` tints it at sunset or night). */
export function puffyCloud(color, rnd) {
  const k = Math.floor(rnd() * 3), key = color + k;
  // not tone-mapped: white stays white. No fog either, which made far clouds grey.
  if (!cloudMats.has(key)) cloudMats.set(key, shared(new THREE.SpriteMaterial({ map: cloudTexture(k), color, transparent: true, opacity: 0.96, depthWrite: false, fog: false, toneMapped: false })));
  const m = new THREE.Sprite(cloudMats.get(key));
  const w = 6 + rnd() * 2.4;
  m.scale.set(w * (rnd() < 0.5 ? -1 : 1), w * 0.5625, 1);
  m.renderOrder = -2;
  return m;
}

// ---------------------------------------------------------------- smoke, dust and speed lines
let puffTex = null, dashTex = null;
/** One round ball of cartoon smoke, lit from the top left. */
function puffTexture() {
  if (puffTex) return puffTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const edge = ctx.createRadialGradient(32, 32, 0, 32, 32, 31);
  edge.addColorStop(0, 'rgba(206,214,230,1)'); edge.addColorStop(0.72, 'rgba(198,207,226,0.95)'); edge.addColorStop(1, 'rgba(198,207,226,0)');
  ctx.fillStyle = edge; ctx.fillRect(0, 0, 64, 64);
  ctx.globalCompositeOperation = 'source-atop';
  const lit = ctx.createRadialGradient(25, 23, 2, 27, 26, 27);
  lit.addColorStop(0, 'rgba(255,255,255,1)'); lit.addColorStop(0.6, 'rgba(255,255,255,0.92)'); lit.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = lit; ctx.fillRect(0, 0, 64, 64);
  puffTex = shared(new THREE.CanvasTexture(c));
  puffTex.colorSpace = THREE.SRGBColorSpace;
  return puffTex;
}
function dashTexture() {
  if (dashTex) return dashTex;
  const c = document.createElement('canvas');
  c.width = 64; c.height = 8;
  const ctx = c.getContext('2d'), g = ctx.createLinearGradient(0, 0, 64, 0);
  g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.75, 'rgba(255,255,255,0.9)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(32, 4, 32, 3, 0, 0, 7); ctx.fill();
  return (dashTex = shared(new THREE.CanvasTexture(c)));
}
/** `n` flat pictures in one draw call, each with its own colour and see-through-ness (attribute aFade). kind: puff | dash */
export function fadingSprites(kind, n) {
  const geo = new THREE.PlaneGeometry(1, 1);
  const fade = new THREE.InstancedBufferAttribute(new Float32Array(n), 1);
  fade.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aFade', fade);
  const m = new THREE.MeshBasicMaterial({ map: kind === 'dash' ? dashTexture() : puffTexture(), transparent: true, depthWrite: false, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uLight = fxLight;
    sh.vertexShader = 'attribute float aFade; varying float vFade;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vFade = aFade;');
    sh.fragmentShader = 'uniform float uLight; varying float vFade;\n' + sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n diffuseColor.a *= vFade; diffuseColor.rgb *= 0.35 + 0.65 * uLight;');
  };
  m.customProgramCacheKey = () => 'fading';
  const im = new THREE.InstancedMesh(geo, m, n);
  im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  im.setColorAt(0, new THREE.Color());
  im.count = 0;
  im.frustumCulled = false;
  im.renderOrder = 4;
  im.raycast = () => {};
  im.userData.fade = fade;
  return im;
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
        key = uniform ? `u|${o.castShadow}` : `${m.roughness}|${m.metalness}|${m.flatShading}|${m.userData.shine || 0}|${o.castShadow}|${o.receiveShadow}`;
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
    const shine = m.userData.shine || 0, mk = uniform ? `u|${m.flatShading}|${shine}` : key;
    if (!paintedMats.has(mk)) {
      const pm = shared(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: uniform ? 0.6 : m.roughness, metalness: uniform ? 0.1 : m.metalness, flatShading: m.flatShading }));
      paintedMats.set(mk, shine ? shiny(pm, shine) : pm);
    }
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
