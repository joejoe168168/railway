// The island a board stands on: one painted picture for the whole top (tiles, meadow or sand, the bed
// under the track, soft shade under everything that stands on it), a rounded turf edge that hangs over
// the earth, and one mesh of grass tufts and pebbles. Four draw calls in all, whatever the size.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CELL, tileSampler } from './models.js';
import { shared } from './fx.js';

// How the ground of each world is painted. kind: the brushwork; blade: tuft colours (none: no tufts);
// pebble: stones lying about; bits: small flat confetti (petals, leaves, sprinkles); bed: under the track.
const LOOKS = {
  meadow: { kind: 'grass', blade: ['#4f9f3a', '#a6e070'], pebble: ['#b9b4a8', '#d8d2c2'], bits: ['#ffffff', '#ffe98a'], bed: '#c8a878' },
  autumn: { kind: 'grass', blade: ['#8b8a35', '#dcc766'], pebble: ['#a8937c', '#c9b496'], bits: ['#e8892c', '#d0532a', '#f2c14e'], bed: '#b98d5c' },
  snow: { kind: 'snow', blade: ['#8fa8b8', '#dbe8f2'], pebble: ['#a9b6c6', '#dfe8f3'], bed: '#b9b4b4' },
  desert: { kind: 'sand', blade: ['#a08a3c', '#d9c46a'], pebble: ['#c08a5c', '#e0b684'], bed: '#c79a62' },
  quarry: { kind: 'gravel', blade: ['#7d8a4a', '#b4bd74'], pebble: ['#8f8a80', '#b7b1a4', '#d0cabb'], bed: '#a2978a' },
  volcano: { kind: 'ash', pebble: ['#4a3d3b', '#6b5a55', '#84706a'], bed: '#6f5b53' },
  city: { kind: 'grass', paved: true, blade: ['#5a9c46', '#a4d67e'], pebble: ['#bdb8b0', '#d9d5cd'], bed: '#b5aa9c' },
  mountain: { kind: 'grass', blade: ['#5a9147', '#a9cf7c'], pebble: ['#8d9298', '#b8bcc0'], bits: ['#ffffff', '#cfa8ff'], bed: '#b09c84' },
  reef: { kind: 'sand', blade: ['#2f9a7a', '#7fdcae'], pebble: ['#ffb3a0', '#ffe3cf', '#c7e6ea'], bed: '#d8bd86' },
  space: { kind: 'moon', pebble: ['#9a8fbb', '#c6bfdc'], bed: '#a79dc0' },
  garden: { kind: 'grass', blade: ['#6cae52', '#c3eb94'], pebble: ['#c9c3b6', '#e6e1d4'], bits: ['#ffc4dc', '#ffe3ee', '#ff9cc4'], bed: '#d0b48e' },
  toy: { kind: 'felt', bits: ['#ff8fab', '#ffd166', '#7cc6ff', '#b99bff'], bed: '#e0b98a' },
  dino: { kind: 'grass', blade: ['#3f8a30', '#9ad45c'], pebble: ['#8d8064', '#b5a783'], bed: '#ad8a58' },
  harbour: { kind: 'grass', paved: true, blade: ['#5fa878', '#b4e0a8'], pebble: ['#cdb8a4', '#eadccb'], bed: '#c9ac90' },
  fair: { kind: 'grass', blade: ['#3f9d58', '#b8f0a0'], pebble: ['#d9a860', '#fff0c8'], bits: ['#ff7ac2', '#ffd23f'], bed: '#d9b27a' },
  spooky: { kind: 'grass', blade: ['#6a55a0', '#c9b4ec'], pebble: ['#7a6a98', '#a99ac6'], bits: ['#ff9f4a', '#8ff0d0'], bed: '#8d7396' },
  candy: { kind: 'icing', bits: ['#ff5a8a', '#ffd23f', '#5ec8f2', '#7ee081', '#b388ff'], bed: '#e9b98f' },
};
/** A world without its own entry (its theme may carry one as `look`): grass, coloured from its ground. */
const lookOf = (name, T) => {
  if (T.look || LOOKS[name]) return T.look || LOOKS[name];
  const g = new THREE.Color(T.ground[0]);
  return { kind: 'grass', blade: ['#' + g.clone().multiplyScalar(0.6).getHexString(), '#' + g.clone().lerp(new THREE.Color('#ffffff'), 0.3).getHexString()], pebble: ['#b9b4a8', '#d8d2c2'], bed: '#' + g.clone().lerp(new THREE.Color(T.dirt), 0.6).getHexString() };
};

/** The colour of dust kicked up by the wheels. */
export const dustOf = (name, T) => '#' + new THREE.Color(lookOf(name, T).bed || T.dirt).lerp(new THREE.Color('#ffffff'), 0.35).getHexString();

const css = (c, a = 1) => `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${a})`;
const TAU = Math.PI * 2;
export const CORNER = 1.15; // how round the island's corners are

/**
 * Paint the top of the island. L: level; T: theme; tint: one random number per tile (row by row);
 * props: [{ x, z, r, h }] things standing on it; ponds: [{ x, z, r }]. Returns a canvas.
 */
function paint(L, T, look, { hx, hz, rim, tint, props, ponds, rnd, size }) {
  const c = document.createElement('canvas');
  const s = Math.min(size / (hx * 2), size / (hz * 2), 72); // pixels per world unit
  c.width = Math.round(hx * 2 * s); c.height = Math.round(hz * 2 * s);
  const g = c.getContext('2d');
  // colours are mixed as they are written (sRGB), like any painting
  const col = (hex) => { const k = new THREE.Color(); k.setStyle(hex, THREE.LinearSRGBColorSpace); return k; };
  const white = col('#ffffff'), tmp = new THREE.Color();
  const X = (x) => (x + hx) * s, Z = (z) => (z + hz) * s, U = CELL * s;
  const inX = L.w * CELL / 2, inZ = L.h * CELL / 2;
  g.lineCap = 'round'; g.lineJoin = 'round';

  // ---- tiles: a soft checkerboard of rounded squares, so the grid can still be counted
  const groundC = T.ground.map(col), rimC = T.rim.map(col);
  g.fillStyle = css(tmp.copy(rimC[1]).multiplyScalar(0.93)); g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = css(tmp.copy(groundC[1]).multiplyScalar(0.92)); g.fillRect(X(-inX), Z(-inZ), inX * 2 * s, inZ * 2 * s);
  let k = 0;
  for (let y = -rim; y < L.h + rim; y++) for (let x = -rim; x < L.w + rim; x++) {
    const inside = x >= 0 && y >= 0 && x < L.w && y < L.h;
    tmp.copy((inside ? groundC : rimC)[(x + y + 400) % 2]).offsetHSL((tint[k] - 0.5) * 0.012, 0, (tint[k++] - 0.5) * 0.03);
    const px = X((x - L.w / 2) * CELL), pz = Z((y - L.h / 2) * CELL), m = U * (look.paved && !inside ? 0.03 : 0.012);
    g.fillStyle = css(tmp);
    g.beginPath(); g.roundRect(px + m, pz + m, U - m * 2, U - m * 2, U * (look.paved && !inside ? 0.06 : 0.12)); g.fill();
    if (look.paved && !inside) { // a pavement of four slabs
      g.strokeStyle = 'rgba(90,86,96,0.16)'; g.lineWidth = Math.max(1, s * 0.03);
      g.beginPath(); g.moveTo(px + U / 2, pz + m); g.lineTo(px + U / 2, pz + U - m); g.moveTo(px + m, pz + U / 2); g.lineTo(px + U - m, pz + U / 2); g.stroke();
    }
  }
  // ---- big soft patches of light and shade across the tiles
  const blob = (x, z, r, colour, a) => {
    const gr = g.createRadialGradient(X(x), Z(z), 0, X(x), Z(z), r * s);
    gr.addColorStop(0, css(colour, a)); gr.addColorStop(0.5, css(colour, a * 0.55)); gr.addColorStop(1, css(colour, 0));
    g.fillStyle = gr; g.fillRect(X(x - r), Z(z - r), r * 2 * s, r * 2 * s);
  };
  const dark = groundC[0].clone().multiplyScalar(0.62), light = groundC[0].clone().lerp(white, 0.55);
  const area = hx * hz * 4, any = () => [(rnd() * 2 - 1) * hx, (rnd() * 2 - 1) * hz];
  const onPaving = (x, z) => look.paved && (Math.abs(x) > inX || Math.abs(z) > inZ);
  for (let i = 0; i < area / 9; i++) blob(...any(), 1.2 + rnd() * 2.2, i % 2 ? dark : light, look.kind === 'snow' || look.kind === 'icing' ? 0.1 : 0.15);

  // ---- brushwork, batched by colour: one path each
  const strokes = (n, colour, a, width, draw) => {
    g.strokeStyle = css(colour, a); g.lineWidth = Math.max(0.8, width * s);
    g.beginPath();
    for (let i = 0; i < n; i++) { const [x, z] = any(); if (!onPaving(x, z)) draw(X(x), Z(z)); }
    g.stroke();
  };
  const dots = (n, colour, a, r0, r1) => {
    g.fillStyle = css(colour, a);
    g.beginPath();
    for (let i = 0; i < n; i++) { const [x, z] = any(), r = (r0 + rnd() * (r1 - r0)) * s; if (onPaving(x, z)) continue; g.moveTo(X(x) + r, Z(z)); g.ellipse(X(x), Z(z), r, r * 0.8, 0, 0, TAU); }
    g.fill();
  };
  const kind = look.kind;
  if (kind === 'grass') {
    const tuft = (x, z) => { const h = (0.07 + rnd() * 0.08) * s, w = h * 0.45; g.moveTo(x - w, z - h * 0.75); g.lineTo(x, z); g.lineTo(x + w * 0.2, z - h); g.moveTo(x, z); g.lineTo(x + w * 1.2, z - h * 0.7); };
    strokes(area * 2.2, dark, 0.3, 0.026, tuft);
    strokes(area * 2.2, light, 0.42, 0.026, tuft);
  } else if (kind === 'sand' || kind === 'snow') {
    // wind ripples (sand) or drifts (snow), and grains that catch the light
    const wave = (x, z) => { const l = (0.35 + rnd() * 0.6) * s, h = l * 0.14; g.moveTo(x - l, z); g.quadraticCurveTo(x - l / 2, z - h, x, z); g.quadraticCurveTo(x + l / 2, z + h, x + l, z); };
    strokes(area * 0.45, dark, kind === 'sand' ? 0.17 : 0.1, 0.045, wave);
    strokes(area * 0.45, white, kind === 'sand' ? 0.3 : 0.7, 0.045, wave);
    dots(area * 2, kind === 'sand' ? dark : col('#a9c6ea'), kind === 'sand' ? 0.22 : 0.3, 0.012, 0.03);
    dots(area * 1.4, white, 0.7, 0.012, 0.028);
  } else if (kind === 'gravel' || kind === 'ash' || kind === 'moon') {
    dots(area * 4, dark, kind === 'moon' ? 0.16 : 0.24, 0.02, 0.06);
    dots(area * 3, light, 0.32, 0.02, 0.055);
    if (kind === 'moon') for (let i = 0; i < area / 14; i++) { // shallow craters: a shaded bowl with a lit lip
      const [x, z] = any(), r = 0.18 + rnd() * 0.4;
      g.fillStyle = css(dark, 0.16); g.beginPath(); g.ellipse(X(x), Z(z), r * s, r * 0.86 * s, 0, 0, TAU); g.fill();
      g.strokeStyle = css(white, 0.4); g.lineWidth = 0.05 * s; g.beginPath(); g.ellipse(X(x), Z(z), r * s, r * 0.86 * s, 0, 0.3, 2.9); g.stroke();
    }
    if (kind === 'ash') for (let i = 0; i < area / 16; i++) { // glowing cracks
      let [x, z] = any(), a = rnd() * TAU;
      const pts = [[x, z]];
      for (let j = 0; j < 4; j++) { a += (rnd() - 0.5) * 1.6; x += Math.cos(a) * 0.32; z += Math.sin(a) * 0.32; pts.push([x, z]); }
      for (const [w, cc, al] of [[0.16, col('#5a2a20'), 0.3], [0.05, col('#ff7a2e'), 0.75]]) { g.strokeStyle = css(cc, al); g.lineWidth = w * s; g.beginPath(); pts.forEach(([u, v], j) => (j ? g.lineTo(X(u), Z(v)) : g.moveTo(X(u), Z(v)))); g.stroke(); }
    }
  } else if (kind === 'felt') {
    strokes(area * 5, white, 0.28, 0.018, (x, z) => { const a = rnd() * TAU, l = 0.05 * s; g.moveTo(x, z); g.lineTo(x + Math.cos(a) * l, z + Math.sin(a) * l); });
    strokes(area * 4, dark, 0.12, 0.018, (x, z) => { const a = rnd() * TAU, l = 0.05 * s; g.moveTo(x, z); g.lineTo(x + Math.cos(a) * l, z + Math.sin(a) * l); });
  } else if (kind === 'icing') {
    strokes(area * 0.35, white, 0.75, 0.09, (x, z) => { const r = (0.12 + rnd() * 0.2) * s, a = rnd() * TAU; g.moveTo(x + Math.cos(a) * r, z + Math.sin(a) * r); g.arc(x, z, r, a, a + 2 + rnd() * 2); });
  }
  // petals, leaves, daisies or sprinkles lying about
  if (look.bits) for (const b of look.bits) {
    g.fillStyle = css(col(b), 0.95);
    g.beginPath();
    for (let i = 0; i < area * (kind === 'icing' ? 0.45 : 0.22); i++) {
      const [x, z] = any(), a = rnd() * TAU;
      if (onPaving(x, z)) continue;
      const l = (kind === 'icing' ? 0.075 : 0.045) * s, w = (kind === 'icing' ? 0.025 : 0.03) * s;
      g.moveTo(X(x) + Math.cos(a) * l, Z(z) + Math.sin(a) * l);
      g.ellipse(X(x), Z(z), l, w, a, 0, TAU);
    }
    g.fill();
  }

  // ---- the playable area: a soft light line around it
  g.strokeStyle = css(white, 0.62); g.lineWidth = 0.09 * s;
  g.beginPath(); g.roundRect(X(-inX), Z(-inZ), inX * 2 * s, inZ * 2 * s, 0.22 * s); g.stroke();

  // ---- the bed under the track (only under rails that are there from the start: never a clue)
  const bed = col(look.bed || T.dirt), runs = [];
  const at = (x, y) => [(x - (L.w - 1) / 2) * CELL, (y - (L.h - 1) / 2) * CELL];
  const run = (x, y, a, b, t1 = 1) => { const [cx, cz] = at(x, y), p = tileSampler(a, b).at, pts = []; for (let i = 0; i <= 8; i++) { const q = p((i / 8) * t1); pts.push([cx + q.x, cz + q.z]); } runs.push(pts); };
  for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) {
    const t = L.tiles[y][x];
    if (t?.type === 'cross') { run(x, y, 0, 2); run(x, y, 1, 3); }
    else if (t?.type === 'buffer') run(x, y, t.a, (t.a + 2) % 4, 0.62);
    else if (t && t.a !== undefined && t.b !== undefined) run(x, y, t.a, t.b);
  }
  if (!L.bare) for (const e of [L.start, L.dest]) for (const d of e === L.start ? [-1, 0] : [0, 0.6]) {
    const DXY = [[0, -1], [1, 0], [0, 1], [-1, 0]][e.heading];
    run(e.ox + DXY[0] * d, e.oy + DXY[1] * d, (e.heading + 2) % 4, e.heading);
  }
  g.lineCap = 'butt';
  for (const [w, colour, a] of [[1.86, dark, 0.14], [1.7, bed, 0.55], [1.5, bed, 0.9], [1.3, bed.clone().multiplyScalar(0.72), 0.5]]) {
    g.strokeStyle = css(colour, a); g.lineWidth = w * s;
    g.beginPath();
    for (const pts of runs) pts.forEach(([x, z], i) => (i ? g.lineTo(X(x), Z(z)) : g.moveTo(X(x), Z(z))));
    g.stroke();
  }
  // crumbs along the edges of the bed, so it has no ruler-straight line
  for (const [colour, a] of [[bed, 0.95], [bed.clone().lerp(white, 0.35), 0.9], [groundC[0], 0.9]]) {
    g.fillStyle = css(colour, a);
    g.beginPath();
    for (const pts of runs) for (let i = 0; i < 14; i++) {
      const q = rnd() * 7.999, j = Math.floor(q), f = q - j, [x0, z0] = pts[j], [x1, z1] = pts[j + 1];
      const l = Math.hypot(x1 - x0, z1 - z0) || 1, o = (rnd() < 0.5 ? -1 : 1) * (0.74 + rnd() * 0.18), r = (0.03 + rnd() * 0.05) * s;
      const x = X(x0 + (x1 - x0) * f - ((z1 - z0) / l) * o), z = Z(z0 + (z1 - z0) * f + ((x1 - x0) / l) * o);
      g.moveTo(x + r, z); g.arc(x, z, r, 0, TAU);
    }
    g.fill();
  }
  // a missing piece: a worn, dug-over patch waiting for its track
  for (const gap of L.gaps || []) { const [x, z] = at(gap.x, gap.y); blob(x, z, 1.05, bed, 0.75); }

  // ---- shores: wet ground round each pond, with a wobbly edge
  for (const p of ponds) {
    for (const [r, colour, a] of [[1.62, dark, 0.16], [1.46, bed.clone().lerp(white, 0.2), 0.75], [1.3, bed.clone().multiplyScalar(0.75), 0.6]]) {
      g.fillStyle = css(colour, a);
      g.beginPath();
      for (let i = 0; i <= 40; i++) { const an = (i / 40) * TAU, q = p.r * r * (1 + Math.sin(an * 3 + p.x) * 0.05 + Math.sin(an * 5 + p.z) * 0.03); g.lineTo(X(p.x + Math.cos(an) * q), Z(p.z + Math.sin(an) * q)); }
      g.fill();
    }
  }
  // ---- soft shade where things touch the ground (a little away from the sun)
  const shade = groundC[0].clone().multiplyScalar(0.3).lerp(col('#1d2350'), 0.35);
  for (const p of props) blob(p.x + 0.08, p.z - 0.06, p.r, shade, p.a ?? 0.5);
  // the edge of the island is a little darker, which rounds it off
  g.strokeStyle = css(rimC[1].clone().multiplyScalar(0.7), 0.1);
  for (const w of [0.3, 0.7, 1.2]) { g.lineWidth = w * 2 * s; g.beginPath(); g.roundRect(0, 0, c.width, c.height, CORNER * s); g.stroke(); }
  return c;
}

/** Pools of warm light on the ground at night: round street lamps, windows and the stations. */
function paintGlow(hx, hz, glows) {
  const c = document.createElement('canvas'), s = 10;
  c.width = Math.round(hx * 2 * s); c.height = Math.round(hz * 2 * s);
  const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
  g.globalCompositeOperation = 'lighter';
  for (const p of glows) {
    const x = (p.x + hx) * s, z = (p.z + hz) * s, r = p.r * s, gr = g.createRadialGradient(x, z, 0, x, z, r);
    gr.addColorStop(0, 'rgba(255,184,92,0.62)'); gr.addColorStop(0.45, 'rgba(255,160,70,0.24)'); gr.addColorStop(1, 'rgba(255,150,60,0)');
    g.fillStyle = gr; g.fillRect(x - r, z - r, r * 2, r * 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Points round the island's rounded outline: [x, z, normal x, normal z], clockwise seen from above. */
function outline(hx, hz, r, step) {
  const out = [], n = Math.max(4, Math.round((Math.PI / 2) * r / step));
  for (const [sx, sz, a0] of [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]]) {
    for (let i = 0; i <= n; i++) { const a = (a0 + i / n) * (Math.PI / 2); out.push([sx * (hx - r) + Math.cos(a) * r, sz * (hz - r) + Math.sin(a) * r, Math.cos(a), Math.sin(a)]); }
    // the straight side to the next corner
    const len = 2 * ((a0 % 2 ? hz : hx) - r), m = Math.max(1, Math.round(len / step)), last = out[out.length - 1];
    const dx = -Math.sin((a0 + 1) * Math.PI / 2), dz = Math.cos((a0 + 1) * Math.PI / 2);
    for (let i = 1; i < m; i++) out.push([last[0] + dx * (len * i) / m, last[1] + dz * (len * i) / m, last[2], last[3]]);
  }
  return out;
}

/** A skin over rings of points: rings[k][i] = [x, y, z, colour]. */
function loft(rings, flat) {
  const pos = [], col = [], idx = [], n = rings[0].length;
  for (const ring of rings) for (const [x, y, z, c] of ring) { pos.push(x, y, z); col.push(c.r, c.g, c.b); }
  for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < n; i++) {
    const a = k * n + i, b = k * n + ((i + 1) % n);
    idx.push(a, b, a + n, b, b + n, a + n);
  }
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  if (flat) g = g.toNonIndexed();
  g.computeVertexNormals();
  return g;
}

/** The grass tufts and pebbles, in one still mesh. free(x, z): may something small stand here? */
function sprinkle(look, hx, hz, free, rnd, density) {
  const pos = [], nor = [], col = [], c = new THREE.Color(), a0 = new THREE.Color(), a1 = new THREE.Color();
  const tri = (p, n, cols) => { for (let i = 0; i < 3; i++) { pos.push(...p[i]); nor.push(...(n || [0, 1, 0])); col.push(cols[i].r, cols[i].g, cols[i].b); } };
  const area = hx * hz * 4;
  const spots = (n, fn) => { for (let i = 0; i < n; i++) { const x = (rnd() * 2 - 1) * (hx - 0.25), z = (rnd() * 2 - 1) * (hz - 0.25), f = free(x, z); if (f > rnd()) fn(x, z); } };
  if (look.blade) spots(area * 0.85 * density, (x, z) => {
    a0.set(look.blade[0]); a1.set(look.blade[1]);
    const n = 4 + Math.floor(rnd() * 3), sc = 0.75 + rnd() * 0.65;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + rnd(), r = 0.035 * sc, lean = (0.05 + rnd() * 0.07) * sc, h = (0.13 + rnd() * 0.12) * sc, w = 0.022 * sc;
      const bx = x + Math.cos(a) * r, bz = z + Math.sin(a) * r;
      // both sides are drawn as front faces: lit from above like the ground, whichever way a blade leans
      const l = [bx - Math.sin(a) * w, 0, bz + Math.cos(a) * w], q = [bx + Math.sin(a) * w, 0, bz - Math.cos(a) * w], tip = [bx + Math.cos(a) * lean, h, bz + Math.sin(a) * lean];
      tri([l, q, tip], null, [a0, a0, a1]);
      tri([q, l, tip], null, [a0, a0, a1]);
    }
  });
  if (look.pebble) spots(area * 0.22 * density, (x, z) => {
    const g = new THREE.IcosahedronGeometry(0.05 + rnd() * 0.07, 0).rotateY(rnd() * 6).scale(1.2, 0.6, 1).translate(x, 0.02, z), p = g.attributes.position;
    g.computeVertexNormals();
    c.set(look.pebble[Math.floor(rnd() * look.pebble.length)]);
    for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); nor.push(g.attributes.normal.getX(i), g.attributes.normal.getY(i), g.attributes.normal.getZ(i)); col.push(c.r, c.g, c.b); }
  });
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

// one material each for the turf edge, the earth and the tufts: every board uses them, whatever its colours
const mats = {};
/** The meshes of the island: painted top, turf edge, earth, tufts. Options as for paint(), plus Q (the quality tier) and wet (rain: darker). */
export function buildIsland(L, T, { rim, tint, props, ponds, glows = [], rnd, Q, wet = false }) {
  const hx = (L.w / 2 + rim) * CELL, hz = (L.h / 2 + rim) * CELL, look = lookOf(L.theme, T);
  const out = [];
  // ---- the painted top
  const tex = new THREE.CanvasTexture(paint(L, T, look, { hx, hz, rim, tint, props, ponds, rnd, size: { high: 2048, medium: 1280 }[Q.name] || 768 }));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Q.name === 'low' ? 1 : 4;
  const edge = outline(hx, hz, CORNER, Q.name === 'low' ? 0.5 : 0.25), pos = [0, 0, 0], uv = [0.5, 0.5], nor = [0, 1, 0], idx = [];
  edge.forEach(([x, z], i) => { pos.push(x, 0, z); nor.push(0, 1, 0); uv.push((x + hx) / (hx * 2), 1 - (z + hz) / (hz * 2)); idx.push(0, 1 + ((i + 1) % edge.length), 1 + i); });
  const topG = new THREE.BufferGeometry();
  topG.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  topG.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  topG.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  topG.setIndex(idx);
  const top = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95 });
  if (wet) top.color.set('#dfe5ec');
  if (glows.length) Object.assign(top, { emissive: new THREE.Color('#ffffff'), emissiveMap: paintGlow(hx, hz, glows), emissiveIntensity: 0.55 });
  const ground = new THREE.Mesh(topG, top);
  ground.userData.noNight = true;
  ground.receiveShadow = true;
  out.push(ground);

  // ---- the turf: a soft shoulder that hangs over the earth in uneven scallops
  const rimC = new THREE.Color(T.rim[0]).lerp(new THREE.Color(T.rim[1]), 0.5), lit = rimC.clone().lerp(new THREE.Color('#ffffff'), 0.12), low = rimC.clone().multiplyScalar(0.62);
  const drip = edge.map((_, i) => 0.05 + 0.3 * Math.abs(Math.sin(i * 0.42 + Math.sin(i * 0.13) * 1.6)) * (0.55 + 0.45 * Math.sin(i * 0.077 + 1)));
  const ring = (o, y, c, d = 0) => edge.map(([x, z, nx, nz], i) => [x + nx * o, y - drip[i] * d, z + nz * o, c]);
  const turf = loft([ring(0, 0, rimC), ring(0.1, -0.025, lit), ring(0.19, -0.1, lit), ring(0.23, -0.22, rimC), ring(0.21, -0.32, rimC, 1), ring(0.12, -0.36, low, 1), ring(-0.05, -0.3, low)]);
  mats.turf ||= shared(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }));
  const turfM = new THREE.Mesh(turf, mats.turf);
  turfM.receiveShadow = true;
  out.push(turfM);

  // ---- the earth below: layers of soil, then rock tapering to a point, with boulders
  const soil = new THREE.Color(T.dirt), rock = new THREE.Color(T.rock), c1 = soil.clone().lerp(new THREE.Color('#ffffff'), 0.14), c2 = soil.clone().multiplyScalar(0.8);
  const base = outline(hx, hz, CORNER, 1.1);
  const jag = base.map((_, i) => Math.sin(i * 2.7) * 0.5 + Math.sin(i * 1.3 + 2) * 0.5);
  const layer = (o, y, c, j = 0, inset = 0) => base.map(([x, z, nx, nz], i) => [(x + nx * (o + jag[i] * j)) * (1 - inset), y + jag[(i * 3) % jag.length] * j * 0.6, (z + nz * (o + jag[i] * j)) * (1 - inset), c]);
  const cliff = loft([layer(0, -0.25, c2), layer(0.03, -0.62, soil, 0.03), layer(0.02, -0.64, c1, 0.03), layer(0, -0.92, c1, 0.05), layer(-0.06, -0.95, soil, 0.05), layer(-0.12, -1.4, c2, 0.12),
    layer(-0.4, -1.75, rock, 0.3, 0.04), layer(-0.6, -2.7, rock, 0.5, 0.2), layer(-0.4, -3.9, rock, 0.5, 0.45), layer(-0.2, -5.2, c2.clone().lerp(rock, 0.6), 0.4, 0.72), layer(0, -6.4, rock, 0.1, 0.96)], true);
  const under = [cliff];
  for (let i = 0; i < 12; i++) {
    const a = rnd() * TAU, r = 0.7 + rnd() * 1.2, g = new THREE.DodecahedronGeometry(r, 0).rotateX(rnd() * 3).rotateY(rnd() * 3).translate(Math.cos(a) * hx * 0.66, -2.1 - rnd() * 2.2, Math.sin(a) * hz * 0.66);
    g.deleteAttribute('uv');
    const shadeC = rock.clone().multiplyScalar(0.85 + rnd() * 0.35), n = g.attributes.position.count, cc = new Float32Array(n * 3);
    for (let j = 0; j < n; j++) shadeC.toArray(cc, j * 3);
    g.setAttribute('color', new THREE.BufferAttribute(cc, 3));
    under.push(g);
  }
  // it faces away from the sun: a little light of its own keeps it from going black
  mats.earth ||= shared(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true, emissive: '#8a6a5a', emissiveIntensity: 0.16 }));
  const earth = new THREE.Mesh(mergeGeometries(under), mats.earth);
  for (const g of under) g.dispose();
  earth.userData.noNight = true; // not a window: night mode must not light it up
  out.push(earth);

  // ---- tufts and pebbles, off the track, the gaps and whatever stands there
  const taken = new Set();
  for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) if (L.tiles[y][x]) taken.add(x + ',' + y);
  for (const q of [...(L.gaps || []), ...(L.keepClear || [])]) taken.add(q.x + ',' + q.y);
  if (!L.bare) for (const e of [L.start, L.dest]) for (const d of [-2, -1, 0, 1, 2]) { const D = [[0, -1], [1, 0], [0, 1], [-1, 0]][e.heading]; taken.add((e.ox + D[0] * d) + ',' + (e.oy + D[1] * d)); }
  const free = (x, z) => {
    const cx = Math.round(x / CELL + (L.w - 1) / 2), cy = Math.round(z / CELL + (L.h - 1) / 2);
    const inside = cx >= 0 && cy >= 0 && cx < L.w && cy < L.h;
    // a mini-game's grid is its playing field: nothing sticks out of it
    if (taken.has(cx + ',' + cy) || (inside && L.bare) || (!inside && look.paved)) return 0;
    if (Math.abs(x) > hx - CORNER && Math.abs(z) > hz - CORNER) return 0; // the rounded corners
    for (const p of [...ponds, ...props]) if (Math.hypot(p.x - x, p.z - z) < p.r * 0.8) return 0;
    return inside ? 0.45 : 1;
  };
  const bits = sprinkle(look, hx, hz, free, rnd, { high: 1, medium: 0.6 }[Q.name] || 0.25);
  if (bits) {
    mats.bits ||= shared(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
    const m = new THREE.Mesh(bits, mats.bits);
    m.receiveShadow = true;
    m.userData.noOutline = true;
    out.push(m);
  }
  return out;
}
