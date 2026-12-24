// The title screen in three sizes, windows with the keyboard, a damaged save and two tabs, in a real browser.
//   node --test tests/ux-title.test.mjs
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openRig } from './browser.mjs';

let rig;
before(async () => { rig = await openRig(); });
after(async () => { await rig?.close(); });

test('title: Play, today and all ways to play fit one screen on a phone, sideways and on a computer', { timeout: 90000 }, async () => {
  const { ctx, page, errors } = await rig.page({ width: 390, height: 844, mobile: true, query: '?q=low', save: { coins: 1234, stars: { 1: 3, 2: 2 } } });
  for (const [width, height] of [[390, 844], [844, 390], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    const r = await page.evaluate(() => {
      const box = (el) => { const b = el.getBoundingClientRect(); return { id: el.id || el.dataset.go || el.className, l: b.left, t: b.top, r: b.right, b: b.bottom, h: b.height, w: b.width, cut: el.scrollWidth > el.clientWidth + 1 }; };
      return { all: [...document.querySelectorAll('#scr-title .big-btn, #scr-title .tile, #scr-title .tool')].map(box), w: innerWidth, h: innerHeight };
    });
    assert.equal(r.all.length, 15);
    const at = `${width}x${height}`;
    for (const b of r.all) {
      assert.ok(b.l >= 0 && b.r <= r.w && b.t >= 0 && b.b <= r.h, `${at}: ${b.id} is on the screen ${JSON.stringify(b)}`);
      assert.ok(b.h >= 44 && b.w >= 44, `${at}: ${b.id} is big enough to tap (${b.w}x${b.h})`);
      assert.ok(!b.cut, `${at}: the words of ${b.id} fit`);
    }
    const play = r.all.find((b) => b.id === 'btn-play');
    assert.ok(r.all.every((b) => b === play || b.w * b.h <= play.w * play.h), `${at}: Play is the biggest`);
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('keyboard: a window keeps the focus, Enter presses the button in focus once, Escape cancels and the focus goes back', { timeout: 60000 }, async () => {
  const { ctx, page, errors } = await rig.page({ width: 700, height: 500, query: '?q=low' });
  await page.locator('#btn-play').focus();
  await page.evaluate(() => {
    window.hits = [];
    window.__rq.showModal('<h2>Pick</h2>', [{ label: 'A', onClick: () => window.hits.push('A') }, { label: 'B', onClick: () => window.hits.push('B') }, { label: 'Stop', resume: true, onClick: () => { window.hits.push('Stop'); window.__rq.hideModal(); } }]);
  });
  const now = () => page.evaluate(() => document.activeElement.textContent);
  await page.waitForFunction(() => !!document.activeElement.closest('#modal'));
  assert.equal(await page.getAttribute('.modal-card', 'aria-modal'), 'true');
  assert.equal(await page.textContent('#modal-title'), 'Pick');
  const seen = new Set();
  for (let i = 0; i < 5; i++) { await page.keyboard.press('Tab'); seen.add(await now()); assert.ok(await page.evaluate(() => !!document.activeElement.closest('#modal'))); }
  assert.deepEqual([...seen].sort(), ['A', 'B', 'Stop']);
  await page.locator('#modal-btns button', { hasText: 'B' }).focus();
  await page.waitForTimeout(400); // the first moments of a window ignore keys, so a held Enter does not press it
  await page.keyboard.press('Enter');
  assert.deepEqual(await page.evaluate(() => window.hits), ['B']);
  await page.keyboard.press('Escape');
  assert.deepEqual(await page.evaluate(() => window.hits), ['B', 'Stop']);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'btn-play');
  // screens: the focus goes in, Escape goes back
  await page.locator('[data-go="settings"]').focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !document.querySelector('#scr-settings').hidden && !!document.activeElement.closest('#scr-settings'));
  // bigger text stays inside the screen
  await page.setViewportSize({ width: 390, height: 700 });
  await page.evaluate(() => document.querySelector('#set-bigtext').click());
  assert.ok(await page.evaluate(() => { const c = document.querySelector('#scr-settings'); return document.body.classList.contains('big-text') && c.scrollWidth <= c.clientWidth; }));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#scr-title').hidden);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('a damaged save still opens the game, and a second tab does not undo the first', { timeout: 60000 }, async () => {
  const { ctx, page, errors } = await rig.page({ width: 600, height: 420, query: '?q=low', save: { coins: 'lots', stars: [3], stickers: 5, missions: { date: 'x', list: {} }, skin: null, tally: 'no', settings: 7 } });
  assert.equal(await page.isVisible('#btn-play'), true);
  const two = await ctx.newPage();
  await two.goto(rig.base + '/?q=low');
  await two.waitForFunction(() => !!window.__rq);
  await page.evaluate(() => { window.__rq.save.coins = 500; window.__rq.persist(); });
  await two.waitForFunction(() => window.__rq.save.coins === 500);
  await two.evaluate(() => { window.__rq.save.settings.buzz = false; window.__rq.persist(); });
  assert.equal(await two.evaluate(() => JSON.parse(localStorage.getItem('railquest.v1')).coins), 500);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('leaving while a mini-game is still loading: it does not open over the menu afterwards', { timeout: 60000 }, async () => {
  const { ctx, page, errors } = await rig.page({ width: 600, height: 420, query: '?q=low' });
  let open; const gate = new Promise((ok) => { open = ok; });
  await ctx.route(/arcade\/snake\.js/, async (r) => { await gate; await r.continue(); });
  const started = page.evaluate(() => { const p = window.__rq.startArcade('snake'); window.__rq.show('settings'); return Promise.resolve(p).then(() => 1); });
  open();
  await started;
  assert.equal(await page.evaluate(() => !window.__rq.arcade && !document.querySelector('#scr-settings').hidden), true);
  assert.deepEqual(errors, []);
  await ctx.close();
});
