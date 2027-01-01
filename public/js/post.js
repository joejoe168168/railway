// The finishing touches for a night board on the high tier: a soft glow round bright things (lamps, windows, lava,
// crystals, the headlight), a gentle vignette and a little colour grading. Used for one full-screen view in place of
// renderer.render. (By day hardly anything glows and the plain picture is as nice, so there it is not used.)
//
// The scene is drawn once into a multisampled half-float target (so edges stay smooth and bright things keep
// their real brightness), the bright parts are blurred down and up a chain of small targets, and one last pass
// puts it together with the renderer's own tone mapping and output colour space. The target holds sRGB-encoded
// (but not yet tone mapped) colours, so see-through and glowing things blend just as they do on the screen.
// The sky is designed in screen colours and must not be tone mapped: it writes alpha 0 (fx.js skyAlpha),
// everything else covers it with alpha 1.
import * as THREE from 'three';
import { skyAlpha } from './fx.js';

const LEVELS = 5;
const VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

/** renderer: a THREE.WebGLRenderer. Throws if the device has no float targets (the caller then renders plainly). */
export function createPost(renderer, { strength = 1.1, vignette = 0.2 } = {}) {
  const ext = renderer.extensions;
  if (!ext.has('EXT_color_buffer_float') && !ext.has('EXT_color_buffer_half_float')) throw new Error('no float render targets');
  const target = (o = {}) => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false, ...o });
  const main = target({ depthBuffer: true, samples: Math.min(4, renderer.capabilities.maxSamples || 0), colorSpace: THREE.SRGBColorSpace });
  main.isXRRenderTarget = true; // three.js: materials write this target in its own colour space, as they do for the screen
  const mips = Array.from({ length: LEVELS }, () => target());
  const pass = (fragmentShader, uniforms, o = {}) => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false, ...o });

  // 13 reads in a wide pattern: small bright dots stay steady instead of flickering as they move
  const down = pass(/* glsl */`
    uniform sampler2D tMap; uniform vec2 uTexel; uniform float uFirst; varying vec2 vUv;
    vec3 at(vec2 o) {
      vec4 s = texture2D(tMap, vUv + o * uTexel);
      if (uFirst < 0.5) return s.rgb;
      // only bright things glow, eased in over a soft knee
      vec3 c = min(sRGBTransferEOTF(s).rgb, vec3(12.0));
      float m = max(c.r, max(c.g, c.b)), k = max(m - 0.62, 0.0);
      k = k * k / (k + 0.35);
      return c * (k / max(m, 1e-3));
    }
    void main() {
      vec3 c = at(vec2(0.0)) * 0.125;
      c += (at(vec2(-1, -1)) + at(vec2(1, -1)) + at(vec2(-1, 1)) + at(vec2(1, 1))) * 0.125;
      c += (at(vec2(-2, 0)) + at(vec2(2, 0)) + at(vec2(0, -2)) + at(vec2(0, 2))) * 0.0625;
      c += (at(vec2(-2, -2)) + at(vec2(2, -2)) + at(vec2(-2, 2)) + at(vec2(2, 2))) * 0.03125;
      gl_FragColor = vec4(c, 1.0);
    }`, { tMap: { value: null }, uTexel: { value: new THREE.Vector2() }, uFirst: { value: 0 } });
  const up = pass(/* glsl */`
    uniform sampler2D tMap; uniform vec2 uTexel; uniform float uGain; varying vec2 vUv;
    void main() {
      vec4 d = vec4(uTexel, -uTexel.x, 0.0);
      vec3 c = texture2D(tMap, vUv).rgb * 4.0;
      c += (texture2D(tMap, vUv - d.xw).rgb + texture2D(tMap, vUv + d.xw).rgb + texture2D(tMap, vUv - d.wy).rgb + texture2D(tMap, vUv + d.wy).rgb) * 2.0;
      c += texture2D(tMap, vUv - d.xy).rgb + texture2D(tMap, vUv + d.xy).rgb + texture2D(tMap, vUv - d.zy).rgb + texture2D(tMap, vUv + d.zy).rgb;
      gl_FragColor = vec4(c * (uGain / 16.0), 1.0);
    }`, { tMap: { value: null }, uTexel: { value: new THREE.Vector2() }, uGain: { value: 0.85 } },
  { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor });
  const last = pass(/* glsl */`
    uniform sampler2D tScene, tBloom; uniform float uStrength, uVignette; varying vec2 vUv;
    float hash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
    void main() {
      vec4 s = texture2D(tScene, vUv);
      vec3 c = sRGBTransferEOTF(vec4(max(s.rgb, 0.0), 1.0)).rgb + texture2D(tBloom, vUv).rgb * uStrength;
      vec3 lit = c;
      #ifdef TONE_MAPPING
        lit = toneMapping(c);
      #endif
      c = mix(min(c, vec3(1.0)), lit, clamp(s.a, 0.0, 1.0));
      // grade: richer colour, cooler shadows and warmer lights, a soft S-curve
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = max(mix(vec3(l), c, 1.09), 0.0);
      c *= mix(vec3(0.95, 0.985, 1.07), vec3(1.03, 1.005, 0.965), smoothstep(0.02, 0.6, l));
      vec3 g = sqrt(clamp(c, 0.0, 1.0));
      c = mix(c, (g * g * (3.0 - 2.0 * g)) * (g * g * (3.0 - 2.0 * g)), 0.16);
      vec2 q = (vUv - 0.5) * 2.0;
      c *= 1.0 - uVignette * smoothstep(0.45, 1.9, dot(q, q));
      gl_FragColor = vec4(c, 1.0);
      #include <colorspace_fragment>
      gl_FragColor.rgb += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
    }`, { tScene: { value: main.texture }, tBloom: { value: mips[0].texture }, uStrength: { value: strength }, uVignette: { value: vignette } }, { toneMapped: true, blending: THREE.NoBlending });

  const geo = new THREE.BufferGeometry(); // one big triangle over the whole screen
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
  const screen = new THREE.Mesh(geo, down), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), rgb = {};
  screen.frustumCulled = false;
  const blit = (material, to) => { screen.material = material; renderer.setRenderTarget(to); renderer.render(screen, cam); };

  let W = 0, H = 0;
  const api = {
    /** w, h in CSS pixels, dpr = the renderer's pixel ratio. */
    setSize(w, h, dpr = 1) {
      const pw = Math.max(8, Math.floor(w * dpr)), ph = Math.max(8, Math.floor(h * dpr));
      if (pw === W && ph === H) return;
      W = pw; H = ph;
      main.setSize(W, H);
      mips.forEach((m, i) => m.setSize(Math.max(2, W >> (i + 1)), Math.max(2, H >> (i + 1))));
    },
    /** Draw the scene with the effects to the screen, filling w × h CSS pixels. */
    render(scene, camera, w, h) {
      api.setSize(w, h, renderer.getPixelRatio());
      const info = renderer.info, auto = info.autoReset, autoClear = renderer.autoClear, tone = renderer.toneMapping, back = scene.background;
      if (auto) { info.autoReset = false; info.reset(); } // renderer.info then counts the whole picture, not the last pass
      renderer.autoClear = false;
      skyAlpha.value = 0;
      try {
        renderer.setRenderTarget(main);
        // a plain background colour is a sky too: already in screen colours, so alpha 0
        const flat = back?.isColor;
        (flat ? back : black).getRGB(rgb, THREE.SRGBColorSpace);
        renderer.state.buffers.color.setClear(rgb.r, rgb.g, rgb.b, 0, false);
        renderer.clear(true, true, true);
        if (flat) scene.background = null;
        renderer.toneMapping = THREE.NoToneMapping; // done once, at the end
        renderer.render(scene, camera);
        renderer.toneMapping = tone;
        scene.background = back;
        for (let i = 0; i < LEVELS; i++) {
          const from = i ? mips[i - 1] : main;
          down.uniforms.tMap.value = from.texture;
          down.uniforms.uTexel.value.set(1 / from.width, 1 / from.height);
          down.uniforms.uFirst.value = i ? 0 : 1;
          blit(down, mips[i]);
        }
        for (let i = LEVELS - 1; i > 0; i--) {
          up.uniforms.tMap.value = mips[i].texture;
          up.uniforms.uTexel.value.set(1 / mips[i].width, 1 / mips[i].height);
          blit(up, mips[i - 1]);
        }
        renderer.setRenderTarget(null);
        renderer.setViewport(0, 0, w, h);
        blit(last, null);
      } finally {
        scene.background = back;
        renderer.toneMapping = tone;
        skyAlpha.value = 1;
        renderer.setRenderTarget(null);
        renderer.autoClear = autoClear;
        info.autoReset = auto;
      }
    },
    dispose() {
      main.dispose();
      for (const m of mips) m.dispose();
      for (const m of [down, up, last]) m.dispose();
      geo.dispose();
    },
  };
  return api;
}
const black = new THREE.Color(0, 0, 0);
