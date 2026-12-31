// Weather over a board: rain (streaks and splashes on the ground), snowfall and light fog, on some levels.
// Which level has which weather follows from its seed and world alone, so everyone who plays it sees the same;
// the puzzle itself never changes. Everything moves on the graphics chip from the shared clock (fx.js fxTime):
// one draw call, nothing worked out or uploaded per frame. Kept thin and pale so the track stays easy to read.
import * as THREE from 'three';
import { fxTime } from './fx.js';

export const WEATHERS = ['rain', 'snow', 'fog'];
// the chance of weather in each world. None under the sea, in space, in Toy Town and Candy Land, in the dry
// desert, at the smoking volcano, or in Spooky Hollow (which has its own mist).
const CHANCE = { meadow: ['rain', 0.25], autumn: ['rain', 0.3], snow: ['snow', 0.6], quarry: ['rain', 0.25], city: ['rain', 0.3], mountain: ['fog', 0.4], garden: ['rain', 0.2], dino: ['rain', 0.25], harbour: ['rain', 0.35] };

/** 'rain' | 'snow' | 'fog' | null for a level (level.js generateLevel). Mini-games and home-made tracks stay clear. */
export function weatherFor(level) {
  const p = level?.params, w = CHANCE[level?.theme];
  if (!w || level.bare || !Number.isFinite(p?.seed)) return null;
  if (p.level && p.level <= 20 && (p.level - 1) % 10 < 4) return null; // the first levels of the first two worlds: new players need a clear view
  let h = Math.imul(p.seed ^ 0x5bd1e995, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b); h ^= h >>> 13;
  return (h >>> 0) / 4294967296 < w[1] ? w[0] : null;
}

const mix = (a, b, k) => '#' + new THREE.Color(a).lerp(new THREE.Color(b), k).getHexString();
/** The theme of a board (world.js THEMES entry after timeOfDay) as it looks in this weather. */
export function weatherTheme(T, kind) {
  const night = T.tod === 'night', dusk = T.tod === 'sunset' ? 0.6 : 1; // a rainy sunset keeps some of its glow
  if (kind === 'rain') {
    const grey = night ? '#141b33' : '#6f8aa3';
    return { ...T, sky: [mix(T.sky[0], grey, 0.8 * dusk), mix(T.sky[1], night ? '#33405f' : '#b7c9d7', 0.8 * dusk)], skyLow: mix(T.skyLow || T.sky[0], grey, 0.8 * dusk), fog: mix(T.fog, grey, 0.45), sun: mix(T.sun, '#dbe8f5', 0.5), sunI: T.sunI * 0.74, hemi: [mix(T.hemi[0], '#bcd0e4', 0.5), T.hemi[1]], hemiI: T.hemiI * 1.1, cloud: mix(T.cloud, night ? '#4a5678' : '#a3b1bf', 0.6), wisp: night ? '#56648a' : '#c6d3de', wispI: 0.55, stars: 0 };
  }
  if (kind === 'snow') return { ...T, sky: [mix(T.sky[0], night ? '#39457a' : '#a9c3dd', 0.4), T.sky[1]], skyLow: mix(T.skyLow || T.sky[0], night ? '#1a2346' : '#8fb0d2', 0.45), sunI: T.sunI * 0.9, hemiI: T.hemiI * 1.06, wispI: 0.55, stars: 0 };
  if (kind === 'fog') return { ...T, sky: [mix(T.sky[0], night ? '#3c4870' : '#c3d2dd', 0.55 * dusk), mix(T.sky[1], night ? '#56648e' : '#e4ebf0', 0.5 * dusk)], skyLow: mix(T.skyLow || T.sky[0], night ? '#232c4e' : '#a4b9c9', 0.55 * dusk), sunI: T.sunI * 0.8, hemiI: T.hemiI * 1.12, wispI: 0.6 };
  return T;
}

const HEAD = /* glsl */`
  attribute vec4 seed; uniform float uTime; uniform vec3 uArea; varying vec2 vQ; varying float vA;
  float hash(float n) { return fract(sin(n * 91.345) * 4758.547); }`;
const SHADERS = {
  // seed.w < 0: a splash on the ground; else a falling streak
  rain: [HEAD + /* glsl */`
    varying float vSplash;
    void main() {
      vQ = position.xy; vSplash = step(seed.w, 0.0);
      vec3 p;
      if (seed.w < 0.0) {
        float per = 0.45 + seed.x * 0.35, n = uTime / per + seed.y * 7.0, k = fract(n), i = floor(n);
        p = vec3((hash(i + seed.x * 53.0) - 0.5) * uArea.x, 0.05, (hash(i + seed.z * 71.0) - 0.5) * uArea.z);
        float s = 0.06 + k * 0.24;
        p.xz += position.xy * 2.0 * s;
        vA = (1.0 - k) * 0.7;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      } else {
        vec3 fall = normalize(vec3(-0.10, -1.0, 0.05));
        float y = mod(seed.y * uArea.y - uTime * (13.0 + seed.w * 5.0), uArea.y);
        p = vec3((seed.x - 0.5) * uArea.x * 1.25, y, (seed.z - 0.5) * uArea.z * 1.25);
        p.xz += fall.xz * (uArea.y - y);
        vec3 side = normalize(cross(fall, cameraPosition - p));
        p += fall * position.y * (0.55 + seed.w * 0.5) + side * position.x * max(0.03, 0.0019 * distance(cameraPosition, p)); // never thinner than a hair on screen
        vA = (0.34 + seed.w * 0.26) * smoothstep(0.0, 0.8, y);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    }`, /* glsl */`
    varying vec2 vQ; varying float vA, vSplash;
    void main() {
      float r = length(vQ) * 2.0;
      float a = vSplash > 0.5 ? smoothstep(0.55, 0.85, r) * smoothstep(1.0, 0.88, r) : (1.0 - abs(vQ.x) * 2.0) * smoothstep(-0.5, 0.35, vQ.y);
      gl_FragColor = vec4(0.86, 0.93, 1.0, a * vA);
      #include <colorspace_fragment>
    }`],
  snow: [HEAD + /* glsl */`
    void main() {
      vQ = position.xy;
      float sp = 0.55 + seed.w * 0.6, y = mod(seed.y * uArea.y - uTime * sp, uArea.y), a = seed.x * 40.0;
      vec3 p = vec3((seed.x - 0.5) * uArea.x * 1.2 + sin(uTime * 0.7 + a) * 0.5 + sin(uTime * 0.23 + a * 2.0) * 0.6, y, (seed.z - 0.5) * uArea.z * 1.2 + cos(uTime * 0.55 + a) * 0.45);
      vA = smoothstep(0.0, 0.5, y) * smoothstep(uArea.y, uArea.y - 1.5, y) * 0.9;
      vec4 m = modelViewMatrix * vec4(p, 1.0);
      m.xy += position.xy * (0.09 + seed.w * seed.w * 0.13);
      gl_Position = projectionMatrix * m;
    }`, /* glsl */`
    varying vec2 vQ; varying float vA;
    void main() {
      gl_FragColor = vec4(1.0, 1.0, 1.0, smoothstep(0.5, 0.18, length(vQ)) * vA);
      #include <colorspace_fragment>
    }`],
  // flat banks of fog, thicker round the edge of the board than over the track
  fog: [HEAD + /* glsl */`
    varying vec2 vW;
    void main() {
      vQ = position.xy;
      float span = uArea.x * 1.9, x = mod(seed.x * span + uTime * (0.22 + seed.w * 0.22), span) - span * 0.5;
      vec3 p = vec3(x, 0.9 + seed.y * 1.5, (seed.z - 0.5) * uArea.z * 1.15 + sin(uTime * 0.1 + seed.w * 6.0));
      p.xz += position.xy * vec2(7.0 + seed.w * 6.0, 4.5 + seed.y * 3.0);
      vA = smoothstep(span * 0.5, span * 0.36, abs(x)) * mix(0.34, 0.74, smoothstep(0.45, 1.0, max(abs(p.x) / uArea.x, abs(p.z) / uArea.z) * 2.0));
      vW = p.xz;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    }`, /* glsl */`
    uniform float uTime; uniform vec3 uTint; varying vec2 vQ, vW; varying float vA;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float noise(vec2 p) {
      vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
    }
    void main() {
      vec2 q = vW * 0.42 + vec2(uTime * 0.04, 0.0);
      float n = noise(q) * 0.65 + noise(q * 2.3 + 5.1) * 0.35;
      float a = smoothstep(0.5, 0.05, length(vQ)) * smoothstep(0.2, 0.85, n) * vA;
      gl_FragColor = vec4(uTint, a);
      #include <colorspace_fragment>
    }`],
};

/**
 * Add the weather to a board. kind: 'rain' | 'snow' | 'fog'; extent: half the board's size ({ x, z });
 * Q: the quality tier. Returns its one mesh (freed with the board, fx.js disposeTree), or null.
 */
export function weather(kind, root, extent, Q, { night = false } = {}) {
  const src = SHADERS[kind];
  if (!src) return null;
  const n = kind === 'fog' ? { high: 11, medium: 8 }[Q.name] || 5 : Math.round((kind === 'rain' ? 620 : 420) * Q.particles * (Q.name === 'low' ? 0.8 : 1));
  const seeds = new Float32Array(n * 4), drops = kind === 'rain' ? Math.round(n * 0.7) : n;
  for (let i = 0; i < n; i++) {
    // spread evenly (a low-discrepancy sequence), so a few drops cover the board without clumps
    seeds[i * 4] = kind === 'fog' ? (i + 0.5) / n : (i * 0.7548776662) % 1;
    seeds[i * 4 + 1] = Math.random();
    seeds[i * 4 + 2] = (i * 0.5698402910) % 1;
    seeds[i * 4 + 3] = i < drops ? 0.001 + Math.random() : -1;
  }
  const quad = new THREE.PlaneGeometry(1, 1), geo = new THREE.InstancedBufferGeometry();
  geo.setIndex(quad.index);
  geo.setAttribute('position', quad.attributes.position);
  geo.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4));
  geo.instanceCount = n;
  const mat = new THREE.ShaderMaterial({
    vertexShader: src[0], fragmentShader: src[1], transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
    uniforms: { uTime: fxTime, uArea: { value: new THREE.Vector3(extent.x * 2, kind === 'snow' ? 8 : 9, extent.z * 2) }, uTint: { value: new THREE.Color(night ? '#7f8fc4' : '#f1f6fb') } },
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'weather';
  mesh.frustumCulled = false;
  mesh.renderOrder = 4; // over the board and its scenery
  mesh.raycast = () => {};
  mesh.userData.noNight = mesh.userData.noOutline = true;
  root.add(mesh);
  return mesh;
}
