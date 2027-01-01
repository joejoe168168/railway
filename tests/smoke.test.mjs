// Browser smoke test: the game loads without errors on a phone (portrait and landscape)
// and on desktop, a level starts, and solving it brings up the win screen.
// Uses the Chromium that Playwright has cached (npx playwright install chromium if missing).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const PORT = 20000 + (process.pid % 20000); // one server per test process, so shards never meet
const BASE = `http://localhost:${PORT}`;
let server, browser;

test.before(async () => {
  server = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: String(PORT), SCORES_FILE: `/tmp/rq-test-scores-${process.pid}.json` }, stdio: 'pipe' });
  await new Promise((ok, bad) => {
    server.stdout.on('data', (d) => String(d).includes('running') && ok());
    server.on('exit', bad);
  });
  browser = await chromium.launch();
});
test.after(async () => { await browser?.close(); server?.kill(); });

async function open(viewport, mobile) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.goto(BASE, { waitUntil: 'load', timeout: 90000 });
  await page.waitForFunction(() => !!window.__rq, null, { timeout: 90000 });
  return { ctx, page, errors };
}

async function playLevel1(page) {
  await page.evaluate(() => { window.__rq.timeScale = 4; window.__rq.save.settings.autoGo = false; window.__rq.startSingle({ campaign: 1 }); });
  await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board, null, { timeout: 90000 });
  const sol = await page.evaluate(() => window.__rq.game.level.solution);
  await page.evaluate((s) => { const g = window.__rq.game; for (const c of s) window.__rq.action(g.players[0], c); window.__rq.action(g.players[0], 'GO'); }, sol);
  await page.waitForFunction(() => window.__rq.game?.players?.[0]?.state === 'won', null, { timeout: 60000 });
}

for (const [name, viewport, mobile] of [['portrait phone', { width: 390, height: 844 }, true], ['landscape phone', { width: 844, height: 390 }, true], ['desktop', { width: 1280, height: 800 }, false]]) {
  test(`${name}: loads, plays level 1 to a win, no errors`, { timeout: 360000 }, async () => {
    const { ctx, page, errors } = await open(viewport, mobile);
    // the board view and the panel both fit on screen
    await playLevel1(page);
    const fits = await page.evaluate(() => {
      const r = document.querySelector('.panel')?.getBoundingClientRect();
      return r && r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1;
    });
    assert.ok(fits, 'control panel inside the screen');
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}

test('online race on phones: the shared race clock shows in the compact HUD beside a four-player leaderboard', { timeout: 480000 }, async () => {
  for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
    const tabs = [];
    try {
      for (let i = 0; i < 4; i++) tabs.push(await open(viewport, true));
      const [host, ...guests] = tabs;
      // the daily check-in may already be open on a slow machine: close it like a player would (off the title it never opens)
      const online = () => { window.__rq.hideModal(); window.__rq.show('online'); };
      await host.page.evaluate(online);
      await host.page.fill('#online-name', 'Hana');
      await host.page.click('#online-create');
      await host.page.waitForFunction(() => /^[A-Z]{4}$/.test(document.querySelector('#lobby-code').textContent), null, { timeout: 20000 });
      const code = await host.page.textContent('#lobby-code');
      for (const [i, g] of guests.entries()) {
        await g.page.evaluate(online);
        await g.page.fill('#online-name', `Guest ${i + 1}`);
        await g.page.fill('#online-code', code);
        await g.page.click('#online-join');
      }
      await host.page.waitForFunction(() => document.querySelectorAll('#lobby-players li').length === 4, null, { timeout: 20000 });
      await host.page.click('#lobby-start');
      for (const { page } of tabs) {
        // after the shared GO the clock counts up, on a phone too (it used to be hidden there except in Rush)
        await page.waitForFunction(() => window.__rq.game?.mode === 'online' && !window.__rq.game.locked, null, { timeout: 20000 });
        await page.waitForFunction(() => parseFloat(document.querySelector('#tb-timer').textContent.replace(/[^\d.]/g, '')) >= 0.5, null, { timeout: 10000 });
        const hud = await page.evaluate(() => {
          const t = document.querySelector('#tb-timer'), o = document.querySelector('#opponents');
          const r = t.getBoundingClientRect(), q = o.getBoundingClientRect();
          return {
            shown: getComputedStyle(t).display !== 'none' && r.width > 0 && r.height > 0,
            inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1,
            rows: o.hidden ? 0 : o.querySelectorAll('.opp').length,
            apart: r.bottom <= q.top || r.top >= q.bottom || r.right <= q.left || r.left >= q.right,
          };
        });
        assert.deepEqual(hud, { shown: true, inside: true, rows: 4, apart: true }, `${viewport.width}×${viewport.height}`);
      }
      for (const t of tabs) assert.deepEqual(t.errors, []);
    } finally {
      for (const t of tabs) await t.ctx.close();
    }
  }
});

test('swipe-to-draw: dragging from a gap towards the next tile lays the right pieces', { timeout: 360000 }, async () => {
  const { ctx, page, errors } = await open({ width: 900, height: 700 }, false);
  await page.evaluate(() => { window.__rq.timeScale = 4; window.__rq.save.settings.autoGo = false; window.__rq.startSingle({ campaign: 12 }); });
  await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 1.6, null, { timeout: 120000 });
  const { gaps, solution } = await page.evaluate(() => ({ gaps: window.__rq.game.level.gaps, solution: window.__rq.game.level.solution }));
  const DX = [0, 1, 0, -1], DY = [-1, 0, 1, 0];
  const turn = (h, c) => (c === 'L' ? (h + 3) % 4 : c === 'R' ? (h + 1) % 4 : h);
  for (let i = 0; i < gaps.length; i++) {
    const g = gaps[i], d = turn(g.heading, solution[i]);
    const [x0, y0] = await page.evaluate(([x, y]) => window.__rq.cellScreen(x, y), [g.x, g.y]);
    const [x1, y1] = await page.evaluate(([x, y]) => window.__rq.cellScreen(x, y), [g.x + DX[d], g.y + DY[d]]);
    await page.mouse.move(x0, y0);
    await page.mouse.down();
    await page.mouse.move(x1, y1, { steps: 6 });
    await page.mouse.up();
  }
  const choices = await page.evaluate(() => window.__rq.game.players[0].choices);
  assert.deepEqual(choices, solution);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('turning the phone mid-level keeps the game and re-lays it out', { timeout: 360000 }, async () => {
  const { ctx, page, errors } = await open({ width: 390, height: 844 }, true);
  await page.evaluate(() => { window.__rq.timeScale = 4; window.__rq.save.settings.autoGo = false; window.__rq.startSingle({ campaign: 12 }); });
  await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 1.6, null, { timeout: 120000 });
  await page.evaluate(() => { const g = window.__rq.game; window.__rq.action(g.players[0], g.level.solution[0]); });
  const camera = () => page.evaluate(() => { const v = window.__rq.views[0]; return { w: v.rect.w, h: v.rect.h, aspect: v.board.camera.aspect, dist: v.board.camDist }; });
  for (const [w, h] of [[844, 390], [390, 844]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(600);
    const c = await camera();
    assert.equal(c.w, w);
    assert.equal(c.h, h);
    assert.ok(Math.abs(c.aspect - w / h) < 0.01, 'camera follows the new shape');
    const fits = await page.evaluate(() => { const r = document.querySelector('.panel').getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1; });
    assert.ok(fits, `control panel inside the screen at ${w}x${h}`);
  }
  const state = await page.evaluate(() => ({ n: window.__rq.game.campaign, placed: window.__rq.game.players[0].choices.length }));
  assert.deepEqual(state, { n: 12, placed: 1 });
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('portrait phone: every menu card fits the screen width', { timeout: 240000 }, async () => {
  const { ctx, page, errors } = await open({ width: 390, height: 844 }, true);
  const wide = [];
  for (const s of ['title', 'levels', 'quick', 'local', 'online', 'settings', 'garage', 'ranks', 'stickers', 'help']) {
    await page.evaluate((s) => window.__rq.show(s), s);
    await page.waitForTimeout(150);
    const r = await page.evaluate(() => { const c = document.querySelector('.screen:not([hidden]) .card'); const b = c.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.right), innerWidth]; });
    if (r[0] < 0 || r[1] > r[2]) wide.push(`${s}: ${r}`);
  }
  assert.deepEqual(wide, []);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('daily check-in pops up on the title screen, but never over a level started quickly', { timeout: 240000 }, async () => {
  // on the title: the check-in appears by itself
  let { ctx, page, errors } = await open({ width: 390, height: 844 }, true);
  await page.waitForFunction(() => /Daily check-in/.test(document.querySelector('#modal:not([hidden])')?.innerText || ''), null, { timeout: 15000 });
  await ctx.close();
  // Play pressed straight away: no pop-up during the level; it waits for the title
  ({ ctx, page, errors } = await open({ width: 390, height: 844 }, true));
  await page.evaluate(() => window.__rq.startSingle({ campaign: 1 }));
  await page.waitForTimeout(2500);
  assert.equal(await page.evaluate(() => !!document.querySelector('#modal:not([hidden])') && /Daily check-in/.test(document.querySelector('#modal').innerText)), false);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("Today's Trip button: title and dots never overlap (portrait and landscape phones)", { timeout: 240000 }, async () => {
  for (const vp of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 667, height: 375 }]) {
    const { ctx, page, errors } = await open(vp, true);
    const r = await page.evaluate(() => {
      const t = document.querySelector('#btn-trip .hero-txt').getBoundingClientRect(), d = document.querySelector('#trip-dots').getBoundingClientRect(), b = document.querySelector('#btn-trip').getBoundingClientRect();
      return { txt: t.right, dotsL: d.left, dotsR: d.right, btn: b.right };
    });
    assert.ok(r.txt <= r.dotsL + 0.5 && r.dotsR <= r.btn + 0.5, `${vp.width}x${vp.height}: ${JSON.stringify(r)}`);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test('ponds match their world: ice in the snow, lava at the volcano (they were all blue water)', { timeout: 240000 }, async () => {
  const { ctx, page, errors } = await open({ width: 390, height: 844 }, true);
  const styles = {};
  for (const n of [22, 52]) {
    await page.goto(BASE + '/?q=medium', { waitUntil: 'load' });
    await page.waitForFunction(() => !!window.__rq, null, { timeout: 90000 });
    await page.evaluate((n) => { window.__rq.timeScale = 4; window.__rq.startSingle({ campaign: n }); }, n);
    await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 0.3, null, { timeout: 60000 });
    styles[n] = await page.evaluate(() => {
      const B = window.__rq.views.find((v) => v.player).board, found = new Set();
      B.root.traverse((o) => { const u = o.material?.uniforms; if (u?.uLava) found.add(u.uLava.value === 1 ? 'lava' : u.uWave.value < 0.5 ? 'ice' : 'water'); });
      return [...found];
    });
  }
  assert.deepEqual(styles[22], ['ice']);
  assert.deepEqual(styles[52], ['lava']);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('tapping your train toots its horn (and earns the secret sticker), tapping a gap still places a piece', { timeout: 240000 }, async () => {
  const { ctx, page, errors } = await open({ width: 390, height: 844 }, true);
  await page.evaluate(() => { window.__rq.timeScale = 4; window.__rq.save.settings.autoGo = false; window.__rq.save.settings.coach = false; window.__rq.startSingle({ campaign: 1 }); });
  await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 1.6, null, { timeout: 120000 });
  await page.evaluate(() => { window.__rq.timeScale = 1; });
  const [x, y] = await page.evaluate(() => {
    const v = window.__rq.views.find((w) => w.player), B = v.board, p = B.train.parts[0].getWorldPosition(B.camera.position.clone()).setY(0.6).project(B.camera);
    return [v.rect.x + ((p.x + 1) / 2) * v.rect.w, v.rect.y + ((1 - p.y) / 2) * v.rect.h];
  });
  await page.touchscreen.tap(x, y);
  await page.waitForTimeout(300);
  const r = await page.evaluate(() => ({ tooted: window.__rq.game.players[0].board.tootAt !== undefined, sticker: !!window.__rq.save.stickers.toot, choices: window.__rq.game.players[0].choices.length }));
  assert.deepEqual(r, { tooted: true, sticker: true, choices: 0 });
  const g = await page.evaluate(() => window.__rq.game.level.gaps[0]);
  const [gx, gy] = await page.evaluate(([a, b]) => window.__rq.cellScreen(a, b), [g.x, g.y]);
  await page.touchscreen.tap(gx, gy);
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => window.__rq.game.players[0].choices.length), 1);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('butterflies and birds over the meadow, tumbleweeds in the desert, none at night; tap a butterfly and it flies off', { timeout: 360000 }, async () => {
  const { ctx, page, errors } = await open({ width: 390, height: 844 }, true);
  const kinds = {};
  for (const n of [1, 10, 31]) { // Green Valley, Green Valley at night, Sunny Canyon
    await page.goto(BASE + '/?q=medium', { waitUntil: 'load' });
    await page.waitForFunction(() => !!window.__rq, null, { timeout: 90000 });
    await page.evaluate((n) => { window.__rq.timeScale = 4; window.__rq.save.settings.autoGo = false; window.__rq.save.settings.coach = false; window.__rq.save.settings.unlock = true; window.__rq.startSingle({ campaign: n }); }, n);
    await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 1.6, null, { timeout: 120000 });
    kinds[n] = await page.evaluate(() => { const B = window.__rq.views.find((v) => v.player).board; return { critters: !!B.critters, kinds: B.theme.critters || [] }; });
  }
  assert.deepEqual(kinds[1], { critters: true, kinds: ['butterflies', 'birds', 'balloons', 'ducks'] });
  assert.equal(kinds[10].critters, false, 'no butterflies at night');
  assert.deepEqual(kinds[31], { critters: true, kinds: ['tumbleweeds', 'birds', 'balloons'] });
  // back to the meadow, freeze the world and tap the middle of a butterfly's wing
  await page.goto(BASE + '/?q=medium', { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__rq, null, { timeout: 90000 });
  await page.evaluate(() => { window.__rq.timeScale = 4; window.__rq.save.settings.autoGo = false; window.__rq.save.settings.coach = false; window.__rq.startSingle({ campaign: 1 }); });
  await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 1.6, null, { timeout: 120000 });
  await page.evaluate(() => { window.__rq.timeScale = 0; });
  await page.waitForTimeout(300);
  const spots = await page.evaluate(() => {
    const v = window.__rq.views.find((w) => w.player), B = v.board, im = B.critters.butterflies, out = [];
    const M = im.matrix.clone().identity(), p = B.camera.position.clone();
    im.updateMatrixWorld(true);
    for (let i = 0; i < im.count; i += 2) {
      im.getMatrixAt(i, M);
      p.set(0.15, 0, -0.12).applyMatrix4(M).applyMatrix4(im.matrixWorld).project(B.camera);
      const x = v.rect.x + ((p.x + 1) / 2) * v.rect.w, y = v.rect.y + ((1 - p.y) / 2) * v.rect.h;
      if (x > 20 && x < innerWidth - 20 && y > 140 && y < document.querySelector('.panel').getBoundingClientRect().top - 20) out.push([x, y]);
    }
    return out;
  });
  assert.ok(spots.length > 0, 'a butterfly is on screen');
  let flew = false;
  for (const [x, y] of spots.slice(0, 4)) {
    await page.touchscreen.tap(x, y);
    await page.waitForTimeout(250);
    if (await page.evaluate(() => !!window.__rq.save.stickers.flutter)) { flew = true; break; }
  }
  assert.ok(flew, 'tapping a butterfly earns the Butterfly friend sticker');
  assert.equal(await page.evaluate(() => window.__rq.game.players[0].choices.length), 0, 'no piece was placed');
  assert.deepEqual(errors, []);
  await ctx.close();
});

// screen points of an instanced animal's body (local point lp), on the board and above the panel
async function animalSpots(page, which, lp) {
  return page.evaluate(([which, lp]) => {
    const v = window.__rq.views.find((w) => w.player), B = v.board, im = B.critters[which], out = [];
    const M = im.matrix.clone().identity(), p = B.camera.position.clone();
    im.updateMatrixWorld(true);
    for (let i = 0; i < im.count; i++) {
      im.getMatrixAt(i, M);
      p.set(...lp).applyMatrix4(M).applyMatrix4(im.matrixWorld).project(B.camera);
      const x = v.rect.x + ((p.x + 1) / 2) * v.rect.w, y = v.rect.y + ((1 - p.y) / 2) * v.rect.h;
      if (x > 20 && x < innerWidth - 20 && y > 140 && y < document.querySelector('.panel').getBoundingClientRect().top - 20) out.push([x, y]);
    }
    return out;
  }, [which, lp]);
}

test('penguins in Snowy Peaks keep off the track and hop when tapped; ducks on the meadow ponds quack', { timeout: 480000 }, async () => {
  const { ctx, page, errors } = await open({ width: 390, height: 844 }, true);
  for (const [n, which, lp, sticker] of [[21, 'penguins', [0, 0.35, 0], 'penguin'], [1, 'ducks', [0, 0.15, 0], 'quack']]) {
    await page.goto(BASE + '/?q=medium', { waitUntil: 'load' });
    await page.waitForFunction(() => !!window.__rq, null, { timeout: 90000 });
    await page.evaluate((n) => { window.__rq.timeScale = 4; window.__rq.save.settings.autoGo = false; window.__rq.save.settings.coach = false; window.__rq.save.settings.unlock = true; window.__rq.startSingle({ campaign: n }); }, n);
    await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 1.6, null, { timeout: 120000 });
    if (which === 'penguins') {
      // watch them walk for a while: never within a cell of a track or gap
      const near = await page.evaluate(async () => {
        const B = window.__rq.views.find((v) => v.player).board, L = B.level, im = B.critters.penguins, M = im.matrix.clone(), P = B.camera.position.clone(), c = B.camera.position.clone();
        let worst = 99;
        for (let k = 0; k < 12; k++) {
          await new Promise((r) => setTimeout(r, 250));
          for (let i = 0; i < im.count; i++) {
            im.getMatrixAt(i, M); P.setFromMatrixPosition(M);
            for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) if (L.tiles[y][x]) { B.cellPos(x, y, c); worst = Math.min(worst, Math.hypot(c.x - P.x, c.z - P.z)); }
          }
        }
        return { worst, count: im.count };
      });
      assert.ok(near.count > 0, 'there are penguins');
      assert.ok(near.worst > 1.2, `penguins keep off the track (closest ${near.worst.toFixed(2)})`);
    }
    await page.evaluate(() => { window.__rq.timeScale = 0; });
    await page.waitForTimeout(300);
    const spots = await animalSpots(page, which, lp);
    assert.ok(spots.length > 0, `a ${which.slice(0, -1)} is on screen`);
    let got = false;
    for (const [x, y] of spots.slice(0, 4)) {
      await page.touchscreen.tap(x, y);
      await page.waitForTimeout(250);
      if (await page.evaluate((k) => !!window.__rq.save.stickers[k], sticker)) { got = true; break; }
    }
    assert.ok(got, `tapping earns the ${sticker} sticker`);
    assert.equal(await page.evaluate(() => window.__rq.game.players[0].choices.length), 0, 'no piece was placed');
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('night: a sleepy moon sits in open sky (portrait and landscape) and wakes up when tapped; Toy Town block towers topple', { timeout: 480000 }, async () => {
  for (const vp of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
    const { ctx, page, errors } = await open(vp, true);
    await page.goto(BASE + '/?q=medium', { waitUntil: 'load' });
    await page.waitForFunction(() => !!window.__rq, null, { timeout: 90000 });
    await page.evaluate(() => { window.__rq.timeScale = 4; window.__rq.save.settings.autoGo = false; window.__rq.save.settings.coach = false; window.__rq.save.settings.unlock = true; window.__rq.startSingle({ campaign: 10 }); });
    await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 1.6, null, { timeout: 120000 });
    const m = await page.evaluate(() => {
      const v = window.__rq.views.find((w) => w.player), B = v.board, s = B.moonSpot;
      const bar = Math.max(...[...document.querySelectorAll('#topbar > *, .topbar > *')].map((e) => e.getBoundingClientRect()).filter((r) => r.width && r.left < v.rect.x + s.x + s.d / 2 && r.right > v.rect.x + s.x - s.d / 2).map((r) => r.bottom), 0);
      const panel = document.querySelector('.panel').getBoundingClientRect();
      const x = v.rect.x + s.x, y = v.rect.y + s.y, r = s.d / 2;
      const overPanel = x + r > panel.left && x - r < panel.right && y + r > panel.top && y - r < panel.bottom;
      return { visible: B.sky2.moon.visible, x, y, r, clearOfBar: y - r >= bar, overPanel, onScreen: x - r >= 0 && x + r <= innerWidth && y + r <= innerHeight };
    });
    assert.ok(m.visible, `the moon is up (${vp.width}x${vp.height})`);
    assert.ok(m.clearOfBar && !m.overPanel && m.onScreen, `the moon is in open sky: ${JSON.stringify(m)}`);
    await page.evaluate(() => { window.__rq.timeScale = 1; });
    await page.touchscreen.tap(m.x, m.y);
    // the sticker waits until the moon has woken up (the pop-up would cover it)
    await page.waitForFunction(() => !!window.__rq.save.stickers.moon, null, { timeout: 8000 });
    assert.equal(await page.evaluate(() => window.__rq.game.players[0].choices.length), 0, 'no piece was placed');
    assert.deepEqual(errors, []);
    await ctx.close();
  }
  // Toy Town: tap a block tower and it falls over (then springs back up)
  const { ctx, page, errors } = await open({ width: 390, height: 844 }, true);
  await page.goto(BASE + '/?q=medium', { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__rq, null, { timeout: 90000 });
  await page.evaluate(() => { window.__rq.timeScale = 4; window.__rq.save.settings.autoGo = false; window.__rq.save.settings.coach = false; window.__rq.save.settings.unlock = true; window.__rq.startSingle({ campaign: 122 }); });
  await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 1.6, null, { timeout: 120000 });
  await page.evaluate(() => { window.__rq.timeScale = 1; });
  const towers = await page.evaluate(() => {
    const v = window.__rq.views.find((w) => w.player), B = v.board, top = document.querySelector('.panel').getBoundingClientRect().top - 20;
    return B.pokeables.filter((o) => o.name === 'toyBlocks').map((o) => {
      const p = o.getWorldPosition(B.camera.position.clone()); p.y += 0.6; p.project(B.camera);
      return [v.rect.x + ((p.x + 1) / 2) * v.rect.w, v.rect.y + ((1 - p.y) / 2) * v.rect.h];
    }).filter(([x, y]) => x > 20 && x < innerWidth - 20 && y > 140 && y < top);
  });
  assert.ok(towers.length > 0, 'a block tower is on screen');
  let fell = false;
  for (const [x, y] of towers.slice(0, 5)) {
    await page.touchscreen.tap(x, y);
    await page.waitForTimeout(150);
    if (await page.evaluate(() => !!window.__rq.save.stickers.timber)) { fell = true; break; }
    await page.waitForFunction(() => !window.__rq.game.players[0].board.poked, null, { timeout: 60000 });
  }
  assert.ok(fell, 'tapping a block tower earns the Timber! sticker');
  // it tips right over, then stands back up (about 35 frames: in slow motion where frames are slow, so a long wait)
  await page.waitForFunction(() => { const p = window.__rq.game.players[0].board.poked; return p && p.obj.children[0].quaternion.w < 0.8; }, null, { timeout: 60000 });
  await page.waitForFunction(() => !window.__rq.game.players[0].board.poked, null, { timeout: 60000 });
  assert.equal(await page.evaluate(() => window.__rq.game.players[0].choices.length), 0, 'no piece was placed');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Toy Town: wind-up planes fly in the open sky of a portrait phone and loop the loop when tapped', { timeout: 240000 }, async () => {
  const { ctx, page, errors } = await open({ width: 390, height: 844 }, true);
  await page.goto(BASE + '/?q=medium', { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__rq, null, { timeout: 90000 });
  await page.evaluate(() => { window.__rq.timeScale = 4; window.__rq.save.settings.autoGo = false; window.__rq.save.settings.coach = false; window.__rq.save.settings.unlock = true; window.__rq.startSingle({ campaign: 121 }); });
  await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 1.6, null, { timeout: 120000 });
  await page.evaluate(() => { window.__rq.timeScale = 0; });
  await page.waitForTimeout(300);
  const spots = await page.evaluate(() => {
    const v = window.__rq.views.find((w) => w.player), B = v.board, bar = document.querySelector('#topbar').getBoundingClientRect().bottom;
    return B.critters.planes.map((p) => { const q = B.root.localToWorld(p.pos.clone()).project(B.camera); return [v.rect.x + ((q.x + 1) / 2) * v.rect.w, v.rect.y + ((1 - q.y) / 2) * v.rect.h]; })
      .filter(([x, y]) => x > 10 && x < innerWidth - 10 && y > bar + 10 && y < innerHeight / 2);
  });
  assert.ok(spots.length > 0, 'a plane is in the sky below the top bar');
  await page.evaluate(() => { window.__rq.timeScale = 1; });
  await page.touchscreen.tap(spots[0][0], spots[0][1]);
  assert.ok(await page.evaluate(() => window.__rq.views.find((v) => v.player).board.critters.planes.some((p) => p.loop > 0)), 'the plane loops');
  await page.waitForFunction(() => !!window.__rq.save.stickers.loop, null, { timeout: 8000 });
  assert.equal(await page.evaluate(() => window.__rq.game.players[0].choices.length), 0, 'no piece was placed');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('portrait tablet: the board sits on the control panel (no empty band) and touch hides the keyboard row', { timeout: 240000 }, async () => {
  const { ctx, page, errors } = await open({ width: 820, height: 1180 }, true);
  await page.evaluate(() => { window.__rq.timeScale = 4; window.__rq.save.settings.autoGo = false; window.__rq.save.settings.coach = false; window.__rq.save.settings.unlock = true; window.__rq.startSingle({ campaign: 47 }); });
  await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 1.6, null, { timeout: 120000 });
  const r = await page.evaluate(() => {
    const v = window.__rq.views.find((w) => w.player), B = v.board, e = B.trackExtent;
    let bottom = 0;
    for (const x of [-e.x, e.x]) { const q = B.camera.position.clone().set(x, 0, e.z).project(B.camera); bottom = Math.max(bottom, v.rect.y + ((1 - q.y) / 2) * v.rect.h); }
    const keys = document.querySelector('.panel .keys');
    return { gap: document.querySelector('.panel').getBoundingClientRect().top - bottom, keys: !!keys && getComputedStyle(keys).display !== 'none' };
  });
  assert.ok(r.gap >= 0 && r.gap < 70, `board just above the panel (gap ${Math.round(r.gap)} px)`);
  assert.equal(r.keys, false, 'no keyboard shortcuts row on a touch tablet');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('the wooden Toy Train drives a level to a win, its wind-up key turning; the steam engine has coupling rods', { timeout: 240000 }, async () => {
  const { ctx, page, errors } = await open({ width: 390, height: 844 }, true);
  await page.evaluate(() => { const s = window.__rq.save; s.owned.engines = ['steam', 'toy']; s.skin.engine = 'toy'; s.settings.coach = false; });
  await playLevel1(page);
  const r = await page.evaluate(() => { const B = window.__rq.game.players[0].board; return { key: B.train.parts[0].userData.key?.rotation.x, wheels: B.train.wheels.length }; });
  assert.ok(Math.abs(r.key) > 0.5, `the key turned (${r.key})`);
  assert.equal(r.wheels, 4 + 4 + 4, 'two wheels a side on the engine and each wagon');
  await page.evaluate(() => { window.__rq.save.skin.engine = 'steam'; });
  await playLevel1(page);
  const rods = await page.evaluate(() => { const lb = window.__rq.game.players[0].board.train.parts[0].userData.body; return lb.children.filter((o) => o.geometry?.parameters?.width === 1.0 && o.geometry.parameters.depth === 0.03).map((o) => o.position.y); });
  assert.equal(rods.length, 2, 'a rod on each side');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Junction City: the helicopter spins round when tapped; Misty Mountains has mist; ?safe= keeps the bars out of a notch', { timeout: 360000 }, async () => {
  const { ctx, page, errors } = await open({ width: 390, height: 844 }, true);
  for (const n of [63, 74]) { // (73 has fog instead)
    await page.goto(BASE + '/?q=medium', { waitUntil: 'load' });
    await page.waitForFunction(() => !!window.__rq, null, { timeout: 90000 });
    await page.evaluate((n) => { window.__rq.timeScale = 4; window.__rq.save.settings.autoGo = false; window.__rq.save.settings.coach = false; window.__rq.save.settings.unlock = true; window.__rq.startSingle({ campaign: n }); }, n);
    await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 1.6, null, { timeout: 120000 });
    if (n === 74) {
      const mist = await page.evaluate(() => { let k = 0; window.__rq.game.players[0].board.root.traverse((o) => { if (o.isInstancedMesh && o.material.map && o.renderOrder === 3) k++; }); return k; });
      assert.equal(mist, 1, 'one mist mesh over the mountains');
      continue;
    }
    await page.evaluate(() => { window.__rq.timeScale = 1; });
    const [x, y] = await page.evaluate(() => { const v = window.__rq.views.find((w) => w.player), B = v.board, q = B.root.localToWorld(B.critters.heli.pos.clone()).project(B.camera); return [v.rect.x + ((q.x + 1) / 2) * v.rect.w, v.rect.y + ((1 - q.y) / 2) * v.rect.h]; });
    assert.ok(y > 90 && y < 500, `the helicopter is in the sky (y ${Math.round(y)})`);
    await page.touchscreen.tap(x, y);
    assert.ok(await page.evaluate(() => window.__rq.game.players[0].board.critters.heli.spin > 0), 'it spins');
    await page.waitForFunction(() => !!window.__rq.save.stickers.heli, null, { timeout: 8000 });
    assert.equal(await page.evaluate(() => window.__rq.game.players[0].choices.length), 0, 'no piece was placed');
  }
  await ctx.close();
  // a landscape phone with a notch on the left and a home bar: top bar and panel stay clear of them
  const L = await open({ width: 844, height: 390 }, true);
  await L.page.goto(BASE + '/?q=low&safe=0,47,21,47', { waitUntil: 'load' });
  await L.page.waitForFunction(() => !!window.__rq, null, { timeout: 90000 });
  await L.page.evaluate(() => { window.__rq.timeScale = 4; window.__rq.save.settings.autoGo = false; window.__rq.save.settings.coach = false; window.__rq.startSingle({ campaign: 47 }); });
  await L.page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 1.6, null, { timeout: 120000 });
  const r = await L.page.evaluate(() => {
    const bar = [...document.querySelectorAll('#topbar > *')].map((e) => e.getBoundingClientRect()).filter((q) => q.width);
    const p = document.querySelector('.panel').getBoundingClientRect();
    return { barLeft: Math.min(...bar.map((q) => q.left)), barRight: Math.max(...bar.map((q) => q.right)), panelRight: p.right, panelBottom: p.bottom };
  });
  assert.ok(r.barLeft >= 47 && r.barRight <= 844 - 47 && r.panelRight <= 844 - 47 && r.panelBottom <= 390 - 21, JSON.stringify(r));
  assert.deepEqual([...errors, ...L.errors], []);
  await L.ctx.close();
});

test('Lava Ridge: the volcano in the sky erupts when tapped; a 3-player landscape race with a notch shows arrow-only buttons', { timeout: 360000 }, async () => {
  const { ctx, page, errors } = await open({ width: 390, height: 844 }, true);
  await page.goto(BASE + '/?q=medium', { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__rq, null, { timeout: 90000 });
  await page.evaluate(() => { window.__rq.timeScale = 4; window.__rq.save.settings.autoGo = false; window.__rq.save.settings.coach = false; window.__rq.save.settings.unlock = true; window.__rq.startSingle({ campaign: 53 }); });
  await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 1.6, null, { timeout: 120000 });
  await page.evaluate(() => { window.__rq.timeScale = 1; });
  const [x, y] = await page.evaluate(() => { const v = window.__rq.views.find((w) => w.player), B = v.board, g = B.critters.volcano.grp, q = g.localToWorld(g.position.clone().set(0, 1, 0)).project(B.camera); return [v.rect.x + ((q.x + 1) / 2) * v.rect.w, v.rect.y + ((1 - q.y) / 2) * v.rect.h]; });
  const bar = await page.evaluate(() => document.querySelector('#topbar').getBoundingClientRect().bottom);
  assert.ok(y > bar && y < 500, `the volcano is in the open sky (y ${Math.round(y)})`);
  await page.touchscreen.tap(x, y);
  assert.ok(await page.evaluate(() => window.__rq.game.players[0].board.critters.volcano.erupt > 0), 'it erupts');
  await page.waitForFunction(() => !!window.__rq.save.stickers.erupt, null, { timeout: 8000 });
  assert.equal(await page.evaluate(() => window.__rq.game.players[0].choices.length), 0, 'no piece was placed');
  await ctx.close();
  // three players on a landscape phone with a notch: the columns are narrow, so the buttons are arrows only
  const L = await open({ width: 844, height: 390 }, true);
  await L.page.goto(BASE + '/?q=low&safe=0,47,21,47', { waitUntil: 'load' });
  await L.page.waitForFunction(() => !!window.__rq, null, { timeout: 90000 });
  await L.page.evaluate(() => { window.__rq.timeScale = 6; window.__rq.startLocal(3); });
  await L.page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 2 && !window.__rq.game.locked, null, { timeout: 90000 });
  const r = await L.page.evaluate(() => [...document.querySelectorAll('.panel')].map((p) => {
    const btns = [...p.querySelectorAll('.pbtn:not(.go)')].map((b) => b.getBoundingClientRect());
    const overlap = btns.some((a, i) => btns.some((b, j) => i < j && a.right > b.left + 1 && b.right > a.left + 1 && a.bottom > b.top && b.bottom > a.top));
    const labels = [...p.querySelectorAll('.pbtn:not(.go) small')].some((s) => getComputedStyle(s).display !== 'none' && s.scrollWidth > s.parentElement.clientWidth + 1);
    return { tight: p.classList.contains('tight'), overlap, clipped: labels };
  }));
  assert.deepEqual(r.map((p) => p.tight), [true, true, true], 'three columns on a phone are all arrow-only');
  assert.ok(r.every((p) => !p.overlap && !p.clipped), JSON.stringify(r));
  assert.deepEqual([...errors, ...L.errors], []);
  await L.ctx.close();
});

test('Stone Quarry: the dump truck keeps off the track and scenery, and tips its load when tapped', { timeout: 300000 }, async () => {
  const { ctx, page, errors } = await open({ width: 390, height: 844 }, true);
  await page.goto(BASE + '/?q=medium', { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__rq, null, { timeout: 90000 });
  await page.evaluate(() => { window.__rq.timeScale = 4; window.__rq.save.settings.autoGo = false; window.__rq.save.settings.coach = false; window.__rq.save.settings.unlock = true; window.__rq.startSingle({ campaign: 46 }); });
  await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 1.6, null, { timeout: 120000 });
  const near = await page.evaluate(async () => {
    const B = window.__rq.game.players[0].board, L = B.level, tr = B.critters.truck, c = B.camera.position.clone();
    let worst = 99;
    for (let k = 0; k < 16; k++) {
      await new Promise((r) => setTimeout(r, 200));
      for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) if (L.tiles[y][x]) { B.cellPos(x, y, c); worst = Math.min(worst, Math.hypot(c.x - tr.pos.x, c.z - tr.pos.z)); }
    }
    return worst;
  });
  assert.ok(near > 1.5, `the truck keeps off the track (closest ${near.toFixed(2)})`);
  await page.evaluate(() => { window.__rq.timeScale = 1; });
  const [x, y] = await page.evaluate(() => { const v = window.__rq.views.find((w) => w.player), B = v.board, q = B.root.localToWorld(B.critters.truck.pos.clone().setY(0.5)).project(B.camera); return [v.rect.x + ((q.x + 1) / 2) * v.rect.w, v.rect.y + ((1 - q.y) / 2) * v.rect.h]; });
  await page.touchscreen.tap(x, y);
  assert.ok(await page.evaluate(() => window.__rq.game.players[0].board.critters.truck.dump > 0), 'it tips');
  await page.waitForFunction(() => !!window.__rq.save.stickers.dump, null, { timeout: 5000 });
  assert.equal(await page.evaluate(() => window.__rq.game.players[0].choices.length), 0, 'no piece was placed');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Toy Town: a jack-in-the-box pops open when tapped (also at night); How to play counts every sticker', { timeout: 300000 }, async () => {
  const { ctx, page, errors } = await open({ width: 390, height: 844 }, true);
  for (const n of [121, 130]) {
    await page.goto(BASE + '/?q=medium', { waitUntil: 'load' });
    await page.waitForFunction(() => !!window.__rq, null, { timeout: 90000 });
    await page.evaluate((n) => { window.__rq.timeScale = 4; window.__rq.save.settings.autoGo = false; window.__rq.save.settings.coach = false; window.__rq.save.settings.unlock = true; window.__rq.startSingle({ campaign: n }); }, n);
    await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 1.6, null, { timeout: 120000 });
    const spots = await page.evaluate(() => { const v = window.__rq.views.find((w) => w.player), B = v.board, top = document.querySelector('.panel').getBoundingClientRect().top; return (B.critters?.jacks || []).map((j) => { const q = B.root.localToWorld(j.pos.clone().setY(0.9)).project(B.camera); return [v.rect.x + ((q.x + 1) / 2) * v.rect.w, v.rect.y + ((1 - q.y) / 2) * v.rect.h]; }).filter(([x, y]) => x > 10 && x < innerWidth - 10 && y < top - 10); });
    assert.ok(spots.length > 0, `a jack-in-the-box on screen (level ${n})`);
    if (n === 130) continue; // night: they are there too
    await page.evaluate(() => { window.__rq.timeScale = 1; });
    await page.touchscreen.tap(spots[0][0], spots[0][1]);
    assert.ok(await page.evaluate(() => window.__rq.game.players[0].board.critters.jacks.some((j) => j.pop > 0)), 'it pops');
    await page.waitForFunction(() => !!window.__rq.save.stickers.jack, null, { timeout: 5000 });
    assert.equal(await page.evaluate(() => window.__rq.game.players[0].choices.length), 0, 'no piece was placed');
  }
  await page.goto(BASE + '/', { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__rq, null, { timeout: 90000 });
  await page.evaluate(() => window.__rq.show('help'));
  const [shown, total] = await page.evaluate(() => [document.querySelector('#help-sticker-n').textContent, document.querySelector('#sticker-count').textContent.split('/')[1]]);
  assert.equal(shown, total);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('phone performance: draw calls on Medium stay well inside the budget (the train and passengers are merged)', { timeout: 300000 }, async () => {
  const { ctx, page, errors } = await open({ width: 390, height: 844 }, true);
  const calls = {};
  for (const [n, limit] of [[1, 300], [126, 440]]) {
    await page.goto(BASE + '/?q=medium', { waitUntil: 'load' });
    await page.waitForFunction(() => !!window.__rq, null, { timeout: 90000 });
    await page.evaluate((n) => { window.__rq.save.settings.autoGo = false; window.__rq.save.settings.coach = false; window.__rq.save.settings.unlock = true; window.__rq.startSingle({ campaign: n }); }, n);
    await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 2, null, { timeout: 60000 });
    calls[n] = await page.evaluate(() => window.__rq.renderInfo.calls);
    assert.ok(calls[n] <= limit, `level ${n}: ${calls[n]} draw calls (limit ${limit})`);
    const train = await page.evaluate(() => { let k = 0; window.__rq.game.players[0].board.train.group.traverseVisible((o) => { if (o.isMesh && o.layers.isEnabled(0) && !o.userData.isOutline) k++; }); return k; });
    assert.ok(train <= 40, `the train is ${train} meshes`);
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('split screen, Super mode: the look-countdown is in each panel, not over the boards', { timeout: 360000 }, async () => {
  const { ctx, page, errors } = await open({ width: 320, height: 568 }, true);
  // looked at the moment both panels count (a mutation observer): a frame can take seconds here, longer than the count
  const r = await page.evaluate(() => new Promise((ok, bad) => {
    const rq = window.__rq;
    rq.timeScale = 4; rq.save.settings.superSec = 5; rq.save.settings.coach = false;
    const look = () => {
      const on = [...document.querySelectorAll('.panel-head .status.peeking')];
      if (on.length !== 2) return;
      eye.disconnect();
      ok({
        status: on.map((e) => /👀 \d/.test(e.textContent)),
        pills: [...document.querySelectorAll('.dimmer .peek')].map((e) => getComputedStyle(e).display),
        title: getComputedStyle(document.querySelector('.tb-title')).display,
      });
    };
    const eye = new MutationObserver(look);
    eye.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    setTimeout(() => bad(new Error('the panels never counted together')), 90000);
    rq.startLocal(2);
  }));
  assert.deepEqual(r, { status: [true, true], pills: ['none', 'none'], title: 'none' });
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Toy Town xylophone plays Twinkle, Twinkle; a day win brings a rainbow, a night win fireworks', { timeout: 600000 }, async () => {
  const { ctx, page, errors } = await open({ width: 390, height: 844 }, true);
  const start = async (n) => {
    await page.goto(BASE + '/?q=medium', { waitUntil: 'load' });
    await page.waitForFunction(() => !!window.__rq, null, { timeout: 90000 });
    await page.evaluate((n) => { const s = window.__rq.save; s.settings.autoGo = false; s.settings.coach = false; s.settings.unlock = true; window.__rq.timeScale = 3; window.__rq.startSingle({ campaign: n }); }, n);
    await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 1.6, null, { timeout: 120000 });
  };
  // level 121 has a xylophone on screen; 14 taps on it play the whole tune
  await start(121);
  const at = await page.evaluate(() => {
    const B = window.__rq.game.players[0].board, v = window.__rq.views.find((w) => w.player), X = B.critters.xylophone;
    const p = X.grp.localToWorld(X.grp.position.clone().set(0, 0.2, 0)).project(B.camera);
    return [v.rect.x + ((p.x + 1) / 2) * v.rect.w, v.rect.y + ((1 - p.y) / 2) * v.rect.h, document.querySelector('.panel').getBoundingClientRect().top];
  });
  assert.ok(at[1] > 140 && at[1] < at[2] - 20, 'the xylophone is on screen above the panel');
  await page.evaluate(() => { window.__rq.timeScale = 1; });
  for (let k = 0; k < 14; k++) {
    const t = await page.evaluate(() => window.__rq.game.players[0].board.time);
    await page.touchscreen.tap(at[0], at[1]);
    await page.waitForFunction((t) => window.__rq.game.players[0].board.time > t + 0.2, t);
  }
  assert.deepEqual(await page.evaluate(() => [!!window.__rq.save.stickers.xylo, !!window.__rq.save.stickers.twinkle, window.__rq.game.players[0].choices.length]), [true, true, 0]);
  // a day win (level 1): a rainbow; a night win (level 10): fireworks fill the star pool
  for (const [n, want] of [[1, 'rainbow'], [10, 'fireworks']]) {
    await start(n);
    await page.evaluate(() => { const g = window.__rq.game; for (const c of g.level.solution) window.__rq.action(g.players[0], c); window.__rq.action(g.players[0], 'GO'); });
    await page.waitForFunction(() => window.__rq.game.players[0].state === 'won', null, { timeout: 120000 });
    const t0 = await page.evaluate(() => window.__rq.game.players[0].board.time);
    const seen = await page.waitForFunction(([t0, want]) => {
      const b = window.__rq.game.players[0].board;
      if (want === 'rainbow' ? b.rainbowMesh && b.rainbowMesh.material.opacity > 0.3 : (b.pools?.stars.length || 0) > 60) return true;
      return b.time > t0 + 4 ? 'timeout' : false;
    }, [t0, want], { timeout: 90000 }).then((h) => h.jsonValue());
    assert.equal(seen, true, `${want} after a win on level ${n}`);
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Candy Land gingerbread man keeps off the track and jumps when tapped; the Star Station flying saucer beams', { timeout: 480000 }, async () => {
  const { ctx, page, errors } = await open({ width: 390, height: 844 }, true);
  for (const [n, kind, sticker] of [[81, 'gingerbread', 'ginger'], [101, 'ufo', 'ufo']]) {
    await page.goto(BASE + '/?q=medium', { waitUntil: 'load' });
    await page.waitForFunction(() => !!window.__rq, null, { timeout: 90000 });
    await page.evaluate((n) => { const s = window.__rq.save; s.settings.autoGo = false; s.settings.coach = false; s.settings.unlock = true; window.__rq.timeScale = 3; window.__rq.startSingle({ campaign: n }); }, n);
    await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 2, null, { timeout: 60000 });
    if (kind === 'gingerbread') {
      const worst = await page.evaluate(async () => {
        const B = window.__rq.views.find((v) => v.player).board, L = B.level, im = B.critters.gingerbread, M = im.matrix.clone(), P = B.camera.position.clone(), c = P.clone();
        let w = 99;
        for (let k = 0; k < 10; k++) {
          await new Promise((r) => setTimeout(r, 250));
          for (let i = 0; i < im.count; i++) { im.getMatrixAt(i, M); P.setFromMatrixPosition(M); for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) if (L.tiles[y][x]) { B.cellPos(x, y, c); w = Math.min(w, Math.hypot(c.x - P.x, c.z - P.z)); } }
        }
        return im.count ? w : -1;
      });
      assert.ok(worst > 1.2, `the gingerbread man keeps off the track (closest ${worst.toFixed(2)})`);
    }
    await page.evaluate(() => { window.__rq.timeScale = 0; });
    const spot = await page.evaluate((kind) => {
      const B = window.__rq.views.find((v) => v.player).board, v = window.__rq.views.find((w) => w.player), C = B.critters, panel = document.querySelector('.panel').getBoundingClientRect().top;
      const pts = [];
      if (kind === 'ufo') pts.push(C.ufo.pos.clone());
      else { const M = C.gingerbread.matrix.clone(); for (let i = 0; i < C.gingerbread.count; i++) { C.gingerbread.getMatrixAt(i, M); pts.push(B.camera.position.clone().setFromMatrixPosition(M).setY(1.2)); } }
      for (const p of pts) {
        const q = B.root.localToWorld(p).project(B.camera), x = v.rect.x + ((q.x + 1) / 2) * v.rect.w, y = v.rect.y + ((1 - q.y) / 2) * v.rect.h;
        if (x > 15 && x < innerWidth - 15 && y > 90 && y < panel - 15) return [x, y];
      }
      return null;
    }, kind);
    assert.ok(spot, `the ${kind} is on screen`);
    await page.evaluate(() => { window.__rq.timeScale = 1; });
    await page.touchscreen.tap(...spot);
    await page.waitForFunction((k) => !!window.__rq.save.stickers[k], sticker, { timeout: 30000 });
    if (kind === 'ufo') assert.ok(await page.evaluate(() => window.__rq.views.find((v) => v.player).board.critters.ufo.zap > 0), 'the saucer was zapped');
    assert.equal(await page.evaluate(() => window.__rq.game.players[0].choices.length), 0, 'no piece was placed');
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Misty Mountains goat keeps off the track and leaps when tapped; the Coral Reef turtle somersaults', { timeout: 480000 }, async () => {
  const { ctx, page, errors } = await open({ width: 390, height: 844 }, true);
  for (const [n, kind] of [[71, 'goat'], [91, 'turtle']]) {
    await page.goto(BASE + '/?q=medium', { waitUntil: 'load' });
    await page.waitForFunction(() => !!window.__rq, null, { timeout: 90000 });
    await page.evaluate((n) => { const s = window.__rq.save; s.settings.autoGo = false; s.settings.coach = false; s.settings.unlock = true; window.__rq.timeScale = 3; window.__rq.startSingle({ campaign: n }); }, n);
    await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 2, null, { timeout: 60000 });
    if (kind === 'goat') {
      const worst = await page.evaluate(async () => {
        const B = window.__rq.views.find((v) => v.player).board, L = B.level, im = B.critters.goat, M = im.matrix.clone(), P = B.camera.position.clone(), c = P.clone();
        let w = 99;
        for (let k = 0; k < 10; k++) {
          await new Promise((r) => setTimeout(r, 250));
          if (!im.count) return -1;
          im.getMatrixAt(0, M); P.setFromMatrixPosition(M);
          for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) if (L.tiles[y][x]) { B.cellPos(x, y, c); w = Math.min(w, Math.hypot(c.x - P.x, c.z - P.z)); }
        }
        return w;
      });
      assert.ok(worst > 1.2, `the goat keeps off the track (closest ${worst.toFixed(2)})`);
    }
    await page.evaluate(() => { window.__rq.timeScale = 0; });
    const spot = await page.evaluate((kind) => {
      const B = window.__rq.views.find((v) => v.player).board, v = window.__rq.views.find((w) => w.player), C = B.critters;
      let p;
      if (kind === 'turtle') p = C.turtle.pos.clone();
      else { const M = C.goat.matrix.clone(); C.goat.getMatrixAt(0, M); p = B.camera.position.clone().setFromMatrixPosition(M).setY(1); }
      const q = B.root.localToWorld(p).project(B.camera);
      return [v.rect.x + ((q.x + 1) / 2) * v.rect.w, v.rect.y + ((1 - q.y) / 2) * v.rect.h, document.querySelector('.panel').getBoundingClientRect().top];
    }, kind);
    assert.ok(spot[0] > 10 && spot[0] < 380 && spot[1] > 90 && spot[1] < spot[2] - 15, `the ${kind} is on screen`);
    await page.evaluate(() => { window.__rq.timeScale = 1; });
    await page.touchscreen.tap(spot[0], spot[1]);
    await page.waitForFunction((k) => !!window.__rq.save.stickers[k], kind, { timeout: 30000 });
    assert.equal(await page.evaluate(() => window.__rq.game.players[0].choices.length), 0, 'no piece was placed');
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('night: the engine shines a headlight beam; phones buzz on a placed piece unless Buzz is off', { timeout: 360000 }, async () => {
  const { ctx, page, errors } = await open({ width: 390, height: 844 }, true);
  await page.evaluate(() => { window.__buzzes = []; navigator.vibrate = (p) => { window.__buzzes.push(p); return true; }; });
  await page.evaluate(() => { const s = window.__rq.save; s.settings.autoGo = false; s.settings.coach = false; s.settings.unlock = true; window.__rq.timeScale = 3; window.__rq.startSingle({ campaign: 10 }); });
  await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 1, null, { timeout: 60000 });
  const beam = await page.evaluate(() => { let n = 0; window.__rq.game.players[0].board.train.parts[0].traverse((o) => { if (o.isMesh && o.material?.blending === 2 && o.geometry?.type === 'CylinderGeometry') n++; }); return n; });
  assert.equal(beam, 1, 'one headlight beam on the engine');
  await page.evaluate(() => { const g = window.__rq.game; window.__rq.action(g.players[0], g.level.solution[0]); });
  const on = await page.evaluate(() => window.__buzzes.length);
  await page.evaluate(() => { const g = window.__rq.game; window.__rq.save.settings.buzz = false; window.__rq.action(g.players[0], 'UNDO'); window.__rq.action(g.players[0], g.level.solution[0]); });
  const off = await page.evaluate(() => window.__buzzes.length);
  assert.ok(on >= 1, 'a placed piece buzzes');
  assert.equal(off, on, 'no buzz with Buzz turned off');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('smallest notched landscape phone: six pieces and a full gadget belt still leave GO in the panel', { timeout: 240000 }, async () => {
  const { ctx, page, errors } = await open({ width: 568, height: 320 }, true);
  await page.goto(BASE + '/?q=low&safe=0,34,21,34', { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__rq, null, { timeout: 90000 });
  await page.evaluate(() => { const s = window.__rq.save; s.settings.autoGo = false; s.settings.coach = false; s.settings.unlock = true; s.settings.superSec = 3; for (const k of Object.keys(s.gadgets || {})) s.gadgets[k] = 3; window.__rq.timeScale = 3; window.__rq.startSingle({ campaign: 86 }); });
  await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 1, null, { timeout: 60000 });
  await page.waitForTimeout(400);
  const r = await page.evaluate(() => {
    const el = document.querySelector('#panels .panel'), p = el.getBoundingClientRect(), go = document.querySelector('#panels .pbtn.go').getBoundingClientRect();
    const btns = [...document.querySelectorAll('#panels .pbtn, #panels .gbtn')].map((e) => e.getBoundingClientRect()).filter((q) => q.width > 0);
    return { pieces: window.__rq.game.level.gapCount, gadgets: document.querySelectorAll('#panels .gbtn').length, goInside: go.top >= p.top && go.bottom <= p.bottom + 1 && go.bottom <= innerHeight - 21, scrolls: el.scrollHeight > el.clientHeight + 1, smallest: Math.round(Math.min(...btns.map((q) => Math.min(q.width, q.height)))) };
  });
  assert.ok(r.pieces >= 5 && r.gadgets >= 3, JSON.stringify(r));
  assert.ok(r.goInside && !r.scrolls, `GO fits: ${JSON.stringify(r)}`);
  assert.ok(r.smallest >= 34, `buttons stay tappable: ${JSON.stringify(r)}`);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Blossom Garden lanterns send up a sky lantern when tapped; Sunny Canyon tumbleweeds bounce', { timeout: 480000 }, async () => {
  const { ctx, page, errors } = await open({ width: 390, height: 844 }, true);
  for (const [n, list, sticker] of [[111, 'skyLanterns', 'skylantern'], [31, 'tumbleweeds', 'tumble']]) {
    await page.goto(BASE + '/?q=medium', { waitUntil: 'load' });
    await page.waitForFunction(() => !!window.__rq, null, { timeout: 90000 });
    await page.evaluate((n) => { const s = window.__rq.save; s.settings.autoGo = false; s.settings.coach = false; s.settings.unlock = true; window.__rq.timeScale = 3; window.__rq.startSingle({ campaign: n }); }, n);
    await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 2, null, { timeout: 60000 });
    await page.evaluate(() => { window.__rq.timeScale = 0; });
    const pts = await page.evaluate((list) => {
      const B = window.__rq.views.find((v) => v.player).board, v = window.__rq.views.find((w) => w.player), C = B.critters, top = document.querySelector('.panel').getBoundingClientRect().top;
      const src = list === 'skyLanterns' ? C.skyLanterns.spots.map((s) => s.pos) : C.tumbleweeds.map((w) => w.pos);
      return src.map((p) => { const q = B.root.localToWorld(p.clone()).project(B.camera); return [v.rect.x + ((q.x + 1) / 2) * v.rect.w, v.rect.y + ((1 - q.y) / 2) * v.rect.h]; }).filter(([x, y]) => x > 15 && x < innerWidth - 15 && y > 100 && y < top - 15);
    }, list);
    assert.ok(pts.length > 0, `a ${list} target is on screen`);
    await page.evaluate(() => { window.__rq.timeScale = 1; });
    await page.touchscreen.tap(...pts[0]);
    await page.waitForFunction((k) => !!window.__rq.save.stickers[k], sticker, { timeout: 30000 });
    if (list === 'skyLanterns') assert.equal(await page.evaluate(() => window.__rq.views.find((v) => v.player).board.critters.skyLanterns.flying.length), 1, 'a sky lantern is flying');
    assert.equal(await page.evaluate(() => window.__rq.game.players[0].choices.length), 0, 'no piece was placed');
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Dino Valley: the long-neck dinosaur keeps off the track and roars when tapped', { timeout: 360000 }, async () => {
  const { ctx, page, errors } = await open({ width: 390, height: 844 }, true);
  await page.goto(BASE + '/?q=medium', { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__rq, null, { timeout: 90000 });
  await page.evaluate(() => { const s = window.__rq.save; s.settings.autoGo = false; s.settings.coach = false; s.settings.unlock = true; window.__rq.timeScale = 3; window.__rq.startSingle({ campaign: 131 }); });
  await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 2, null, { timeout: 60000 });
  const worst = await page.evaluate(async () => {
    const B = window.__rq.views.find((v) => v.player).board, L = B.level, im = B.critters.dino, M = im.matrix.clone(), P = B.camera.position.clone(), c = P.clone();
    let w = 99;
    for (let k = 0; k < 10; k++) {
      await new Promise((r) => setTimeout(r, 250));
      if (!im.count) return -1;
      im.getMatrixAt(0, M); P.setFromMatrixPosition(M);
      for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) if (L.tiles[y][x]) { B.cellPos(x, y, c); w = Math.min(w, Math.hypot(c.x - P.x, c.z - P.z)); }
    }
    return w;
  });
  assert.ok(worst > 1.2, `the dinosaur keeps off the track (closest ${worst.toFixed(2)})`);
  await page.evaluate(() => { window.__rq.timeScale = 0; });
  const spot = await page.evaluate(() => {
    const B = window.__rq.views.find((v) => v.player).board, v = window.__rq.views.find((w) => w.player), M = B.critters.dino.matrix.clone();
    B.critters.dino.getMatrixAt(0, M);
    const q = B.root.localToWorld(B.camera.position.clone().setFromMatrixPosition(M).setY(1.8)).project(B.camera);
    return [v.rect.x + ((q.x + 1) / 2) * v.rect.w, v.rect.y + ((1 - q.y) / 2) * v.rect.h, document.querySelector('.panel').getBoundingClientRect().top];
  });
  assert.ok(spot[0] > 5 && spot[0] < 385 && spot[1] > 90 && spot[1] < spot[2] - 10, 'the dinosaur is on screen');
  await page.evaluate(() => { window.__rq.timeScale = 1; });
  await page.touchscreen.tap(Math.min(380, Math.max(10, spot[0])), spot[1]);
  await page.waitForFunction(() => !!window.__rq.save.stickers.roar, null, { timeout: 30000 });
  assert.equal(await page.evaluate(() => window.__rq.game.players[0].choices.length), 0, 'no piece was placed');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Dino Valley: tapping a nest hatches a baby dinosaur that pops up and ducks back', { timeout: 360000 }, async () => {
  const { ctx, page, errors } = await open({ width: 390, height: 844 }, true);
  await page.goto(BASE + '/?q=medium', { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__rq, null, { timeout: 90000 });
  await page.evaluate(() => { const s = window.__rq.save; s.settings.autoGo = false; s.settings.coach = false; s.settings.unlock = true; window.__rq.timeScale = 3; window.__rq.startSingle({ campaign: 131 }); });
  await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 2, null, { timeout: 60000 });
  await page.evaluate(() => { window.__rq.timeScale = 0; });
  const spot = await page.evaluate(() => {
    const B = window.__rq.views.find((v) => v.player).board, v = window.__rq.views.find((w) => w.player), top = document.querySelector('.panel').getBoundingClientRect().top;
    for (const s of [...B.critters.hatch].sort((a, b) => b.pos.z - a.pos.z)) {
      const q = B.root.localToWorld(s.pos.clone()).project(B.camera), x = v.rect.x + ((q.x + 1) / 2) * v.rect.w, y = v.rect.y + ((1 - q.y) / 2) * v.rect.h;
      if (x > 15 && x < innerWidth - 15 && y > 100 && y < top - 15) return [x, y];
    }
    return null;
  });
  assert.ok(spot, 'a nest is on screen');
  await page.evaluate(() => { window.__rq.timeScale = 1; });
  await page.touchscreen.tap(...spot);
  await page.waitForFunction(() => !!window.__rq.save.stickers.hatch, null, { timeout: 30000 });
  const out = await page.evaluate(() => window.__rq.views.find((v) => v.player).board.critters.hatch.filter((s) => s.at > 0).length);
  assert.equal(out, 1, 'one baby hatched');
  assert.equal(await page.evaluate(() => window.__rq.game.players[0].choices.length), 0, 'no piece was placed');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('night: the Dino Valley dinosaur and the Misty Mountains goat sleep in view, and wake for a yawn when tapped', { timeout: 360000 }, async () => {
  const { ctx, page, errors } = await open({ width: 390, height: 844 }, true);
  for (const [n, kind] of [[140, 'dino'], [80, 'goat']]) {
    await page.goto(BASE + '/?q=medium', { waitUntil: 'load' });
    await page.waitForFunction(() => !!window.__rq, null, { timeout: 90000 });
    await page.evaluate((n) => { const s = window.__rq.save; s.settings.autoGo = false; s.settings.coach = false; s.settings.unlock = true; window.__rq.timeScale = 3; window.__rq.startSingle({ campaign: n }); }, n);
    await page.waitForFunction(() => window.__rq.game?.players?.[0]?.board?.time > 2, null, { timeout: 60000 });
    await page.evaluate(() => { window.__rq.timeScale = 0; });
    const r = await page.evaluate(() => {
      const B = window.__rq.views.find((v) => v.player).board, v = window.__rq.views.find((w) => w.player), S = B.critters?.sleeper;
      if (!S) return null;
      const q = B.root.localToWorld(S.pos.clone().setY(1.2)).project(B.camera);
      return { kind: S.kind, night: B.theme.tod, x: v.rect.x + ((q.x + 1) / 2) * v.rect.w, y: v.rect.y + ((1 - q.y) / 2) * v.rect.h, top: document.querySelector('.panel').getBoundingClientRect().top };
    });
    assert.ok(r, `a sleeper on level ${n}`);
    assert.equal(r.kind, kind);
    assert.equal(r.night, 'night');
    assert.ok(r.x > 20 && r.x < 370 && r.y > 100 && r.y < r.top - 10, `the sleeping ${kind} is on screen: ${JSON.stringify(r)}`);
    await page.evaluate(() => { window.__rq.timeScale = 1; delete window.__rq.save.stickers.sleepy; });
    await page.touchscreen.tap(r.x, r.y);
    await page.waitForFunction(() => !!window.__rq.save.stickers.sleepy, null, { timeout: 30000 });
    assert.equal(await page.evaluate(() => window.__rq.game.players[0].choices.length), 0, 'no piece was placed');
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});
