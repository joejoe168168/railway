// Weather, the soft glow, the photo button and getting the graphics back after the browser took them away.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { campaignParams, randomParams, TOTAL_LEVELS } from '../public/js/level.js';
import { photoCrop } from '../public/js/photo.js';
import { openRig } from './browser.mjs';

// the page finds three.js through its import map; here it comes from node_modules
registerHooks({ resolve: (s, c, next) => (s === 'three' ? next('three', { ...c, parentURL: import.meta.url }) : next(s, c)) });
globalThis.document ??= { hidden: false };
const { weatherFor, weatherTheme, WEATHERS } = await import('../public/js/weather.js');
const { fpsWatch } = await import('../public/js/quality.js');
const of = (p) => weatherFor({ theme: p.theme, params: p });

test('weather: the same for everyone, on some levels, never where it makes no sense', () => {
  const kinds = { rain: 0, snow: 0, fog: 0 };
  for (let n = 1; n <= TOTAL_LEVELS; n++) {
    const p = campaignParams(n), w = of(p);
    assert.equal(w, of(campaignParams(n)));
    if (!w) continue;
    kinds[w]++;
    assert.ok(![1, 2, 3, 4, 11, 12, 13, 14].includes(n), `level ${n} stays clear`);
    assert.ok(!['reef', 'space', 'toy', 'candy', 'desert', 'volcano', 'spooky'].includes(p.theme), p.theme);
    assert.equal(w === 'snow', p.theme === 'snow');
  }
  assert.ok(kinds.rain > 8 && kinds.snow > 3 && kinds.fog > 1, JSON.stringify(kinds));
  const all = kinds.rain + kinds.snow + kinds.fog;
  assert.ok(all < TOTAL_LEVELS * 0.35, `${all} levels: most stay clear`);
  let wet = 0;
  for (let s = 0; s < 1000; s++) if (of(randomParams('moderate', s * 65537 + 11)) === 'rain') wet++;
  assert.ok(wet > 200 && wet < 400, `autumn rain in ${wet} of 1000`);
  // mini-games and home-made tracks have no puzzle seed of their own
  assert.equal(weatherFor({ theme: 'snow', bare: true, seed: 3, params: { tod: 'day', seed: 3 } }), null);
  assert.equal(weatherFor({ theme: 'snow', seed: 3, params: { tod: 'day' } }), null);
});

test('weather only changes a copy of the theme', () => {
  const T = Object.freeze({ tod: 'day', sky: ['#6ec3f4', '#dff4ff'], fog: '#d4efff', sun: '#fff1d6', sunI: 2.6, hemi: ['#d6f0ff', '#5d7d3c'], hemiI: 1.1, cloud: '#ffffff', ground: ['#a0d56c', '#91c95f'] });
  assert.equal(weatherTheme(T, null), T);
  for (const k of WEATHERS) { const W = weatherTheme(T, k); assert.notEqual(W, T); assert.equal(W.ground, T.ground); assert.ok(W.sunI < T.sunI); assert.match(W.sky[0], /^#[0-9a-f]{6}$/); }
});

test('the frame-rate watchdog helps a device under 4 fps too, but not after one hiccup', () => {
  let slow = 0;
  const w = fpsWatch({ onSlow: () => slow++ });
  for (let i = 0; i < 400; i++) w(i % 40 ? 16 : 900);
  assert.equal(slow, 0, 'a long frame now and then is not a slow device');
  for (let i = 0; i < 14; i++) w(600);
  assert.equal(slow, 1);
});

test('a photo leaves the control panel out', () => {
  assert.deepEqual(photoCrop(390, 844, { left: 10, top: 616 }, false), { w: 390, h: 612 });
  assert.deepEqual(photoCrop(844, 390, { left: 536, top: 62 }, true), { w: 532, h: 390 });
  assert.deepEqual(photoCrop(844, 390, null, false), { w: 844, h: 390 });
  assert.equal(photoCrop(800, 400, { left: 0, top: 10 }, false).h, 200);
});

const level = async (page, n, extra = {}) => {
  await page.evaluate(([k, o]) => { const R = window.__rq; Object.assign(R.save.settings, { autoGo: false, ...o }); R.timeScale = 6; R.startSingle({ campaign: k }); }, [n, extra]);
  await page.waitForFunction(() => window.__rq.game?.players[0].board.time > 1.6);
};
const lose = (page, on) => page.evaluate((x) => {
  const gl = document.querySelector('#scene').getContext('webgl2');
  window.__lose ||= gl.getExtension('WEBGL_lose_context');
  if (x) window.__lose.loseContext(); else window.__lose.restoreContext();
}, on);

test('photo: the button and P save a picture of the board; not in the dark of Super mode, a race or a mini-game', { timeout: 120000 }, async () => {
  const rig = await openRig();
  try {
    const { page, errors } = await rig.page({ width: 390, height: 844 });
    await level(page, 7);
    assert.equal(await page.evaluate(() => window.__rq.game.players[0].board.weather), 'rain');
    const box = await page.locator('#btn-photo').boundingBox();
    assert.ok(box.width >= 44 && box.height >= 44 && box.x + box.width <= 390, JSON.stringify(box));
    const [file] = await Promise.all([page.waitForEvent('download'), page.click('#btn-photo')]);
    assert.match(file.suggestedFilename(), /^rail-quest-\d{4}-\d\d-\d\d\.png$/);
    // a real picture: not one flat colour
    const png = await (await import('node:fs/promises')).readFile(await file.path());
    const seen = await page.evaluate(async (b64) => {
      const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
      const c = document.createElement('canvas'); c.width = 40; c.height = 40; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, 40, 40);
      const d = g.getImageData(0, 0, 40, 40).data, s = new Set(); for (let i = 0; i < d.length; i += 4) s.add((d[i] >> 4) + ',' + (d[i + 1] >> 4) + ',' + (d[i + 2] >> 4));
      return { w: img.width, h: img.height, colours: s.size };
    }, png.toString('base64'));
    assert.equal(seen.w, 390); assert.ok(seen.h < 700 && seen.colours > 25, JSON.stringify(seen));
    await page.waitForFunction(() => /Photo saved/.test(document.querySelector('#toast').textContent));
    await Promise.all([page.waitForEvent('download'), page.keyboard.press('p')]);
    // Super mode: the dark board is not photographed
    await page.evaluate(() => { const p = window.__rq.game.players[0]; p.dimEl = document.createElement('div'); p.dimEl.className = 'on'; });
    let more = 0; page.on('download', () => more++);
    await page.keyboard.press('p');
    await page.waitForFunction(() => /Not now/.test(document.querySelector('#toast').textContent));
    assert.equal(more, 0);
    await page.evaluate(() => window.__rq.startLocal(2));
    assert.equal(await page.locator('#btn-photo').isVisible(), false);
    // Less motion: a rainy level stays dry
    await page.evaluate(() => { window.__rq.quality.calm = true; window.__rq.startSingle({ campaign: 7 }); });
    assert.deepEqual(await page.evaluate(() => { const b = window.__rq.game.players[0].board; return [b.weather, b.weatherMesh]; }), [null, null]);
    assert.deepEqual(errors, []);
  } finally { await rig.close(); }
});

test('graphics lost and given back: a card, a paused game, then the same board again (level and mini-game)', { timeout: 120000 }, async () => {
  const rig = await openRig();
  try {
    const { page, errors } = await rig.page({ width: 420, height: 320 });
    for (const open of [() => level(page, 7), () => rig.arcade(page, 'snake')]) {
      await open();
      await page.waitForFunction(() => window.__rq.renderInfo.calls > 20);
      await lose(page, true);
      await page.waitForFunction(() => window.__rq.contextLost);
      assert.equal(await page.locator('#gfx-lost').isVisible(), true);
      assert.equal(await page.locator('#modal').isVisible(), true, 'paused');
      await page.keyboard.press('Enter'); // must not resume behind the card
      assert.equal(await page.evaluate(() => document.querySelector('#modal').hidden), false);
      await lose(page, false);
      await page.waitForFunction(() => !window.__rq.contextLost && window.__rq.renderInfo.calls > 20);
      assert.equal(await page.locator('#gfx-lost').isVisible(), false);
      await page.locator('#modal button').first().click(); // Resume
      await page.waitForFunction(() => document.querySelector('#modal').hidden);
      const t = await page.evaluate(() => window.__rq.views[0].board.time);
      await page.waitForFunction((x) => window.__rq.views[0].board.time > x, t);
      // and something is really drawn again
      const colours = await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => {
        const c = document.createElement('canvas'); c.width = c.height = 30; const g = c.getContext('2d'); g.drawImage(document.querySelector('#scene'), 0, 0, 30, 30);
        const d = g.getImageData(0, 0, 30, 30).data, s = new Set(); for (let i = 0; i < d.length; i += 4) s.add((d[i] >> 4) + ',' + (d[i + 1] >> 4)); ok(s.size);
      })));
      assert.ok(colours > 10, `${colours} colours`);
    }
    assert.deepEqual(errors, []);
  } finally { await rig.close(); }
});

test('the soft glow draws a level and is freed again', { timeout: 170000 }, async () => {
  const rig = await openRig();
  try {
    const { page, errors } = await rig.page({ width: 320, height: 240, query: '?q=high&post' });
    page.setDefaultTimeout(60000); // the high tier without a graphics card
    await level(page, 10, { gfx: 'high' });
    await page.waitForFunction(() => window.__rq.post);
    await page.waitForFunction(() => window.__rq.renderInfo.calls > 100);
    await page.evaluate(() => window.__rq.quality.set('medium'));
    await page.waitForFunction(() => window.__rq.post === null);
    await page.evaluate(() => { window.__rq.quality.set('high'); window.__rq.startSingle({ campaign: 8 }); });
    await page.waitForFunction(() => window.__rq.game.players[0].board.time > 0.5);
    assert.equal(await page.evaluate(() => window.__rq.post), null, 'not by day');
    assert.deepEqual(errors, []);
  } finally { await rig.close(); }
});
