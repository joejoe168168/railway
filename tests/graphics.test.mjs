// Every new level throws the old Board away. In one browser session that must give its graphics memory back:
// geometries, textures (sun shadow maps, painted ground, labels) and compiled programs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openRig } from './browser.mjs';

const PAGE = '<!doctype html><script type="importmap">{ "imports": { "three": "/vendor/three/build/three.module.js", "three/addons/": "/vendor/three/addons/" } }</script><canvas id="c"></canvas>';

test('boards, ghosts and trains give their graphics memory back', { timeout: 150000 }, async () => {
  const rig = await openRig();
  try {
    const page = await (await rig.browser.newContext({ viewport: { width: 200, height: 160 }, serviceWorkers: 'block' })).newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/blank.html', (r) => r.fulfill({ contentType: 'text/html', body: PAGE }));
    await page.goto(rig.base + '/blank.html');
    const mem = await page.evaluate(async () => {
      const THREE = await import('three');
      const { Board } = await import('/js/world.js');
      const { generateLevel, campaignParams } = await import('/js/level.js');
      const { makeTrain } = await import('/js/models.js');
      const { quality } = await import('/js/quality.js');
      quality.tier = 'low';
      const r = new THREE.WebGLRenderer({ canvas: document.getElementById('c') });
      r.setSize(160, 120);
      r.shadowMap.enabled = true;
      const now = () => [r.info.memory.geometries, r.info.memory.textures, r.info.programs.length];
      const play = (n) => {
        const b = new Board(generateLevel(campaignParams(n)), { skin: { color: '#3a86ff', pattern: 'stars', engine: 'steam' } });
        b.frame(4 / 3, { height: 120 });
        b.update(0.05);
        b.setChoices(b.level.solution);
        b.run(b.level.solution, {});
        b.run(b.level.solution, { ghost: true, color: '#2f7fe0' });
        b.flashTraps(0.1); b.xray();
        for (let i = 0; i < 40; i++) b.update(0.05);
        b.burstConfetti(0, 0); b.impact(0, 0, 'rock');
        b.update(0.05);
        r.render(b.scene, b.viewCamera(0.05));
        b.dispose();
        return now();
      };
      // (20 is a rainy night)
      const first = [20, 104, 66].map(play), then = [20, 104, 66, 20, 104, 66].map(play);
      // the Garage makes a new train for every paint you try on
      const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(40, 1, 0.1, 50);
      cam.position.set(4, 4, 4); cam.lookAt(0, 0, 0);
      const garage = [];
      for (let i = 0; i < 4; i++) { const t = makeTrain('#ff0000', { driver: true }); scene.add(t.group); r.render(scene, cam); scene.remove(t.group); t.dispose(); garage.push(now()); }
      return { first, then, garage };
    });
    assert.deepEqual(errors, []);
    for (const [g] of [...mem.first, ...mem.then]) assert.equal(g, 0, `geometries left behind: ${JSON.stringify(mem)}`);
    // the same three levels again (twice): not one texture more than the shared ones, and no more programs
    const t0 = Math.max(...mem.first.map((m) => m[1])), p0 = Math.max(...mem.first.map((m) => m[2]));
    for (const [, t, p] of mem.then) { assert.ok(t <= t0, `textures grow: ${JSON.stringify(mem)}`); assert.ok(p <= p0 + 2, `programs grow: ${JSON.stringify(mem)}`); }
    assert.deepEqual(mem.garage.map((m) => m[0]), [0, 0, 0, 0], 'a train taken off the Garage turntable is freed');
  } finally { await rig.close(); }
});
