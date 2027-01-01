// The game in Traditional Chinese, in a real browser: no English left over, nothing cut off, and back to English again.
//   node --test tests/zh-ui.test.mjs
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openRig } from './browser.mjs';

let rig;
before(async () => { rig = await openRig(); });
after(async () => { await rig?.close(); });

const ZH = { name: 'Jo', coins: 1234, stars: { 1: 3, 2: 2 }, settings: { uiLang: 'zh' } };
/** Words in Latin letters that can be seen (or are read out), and boxes whose text is cut or outside the screen. */
const look = (page) => page.evaluate(() => {
  const FINE = /^(Rail|Quest|Jo|START|GOAL|Enter|Space|Esc|Select|iPhone|Google|Apple|Chrome|Safari|Edge|Language|English|US|UK|Cantonese|Mandarin|GO)$/;
  const seen = (e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  const words = (s) => (s.match(/[A-Za-z]{2,}/g) || []).filter((w) => !FINE.test(w));
  const latin = [], cut = [];
  const all = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (all.nextNode()) {
    const n = all.currentNode, e = n.parentElement;
    if (/^(SCRIPT|STYLE)$/.test(e.tagName) || !(e.tagName === 'OPTION' ? seen(e.parentElement) : seen(e)) || /“straight/.test(n.data)) continue; // (the help also says the English commands)
    if (words(n.data).length) latin.push(n.data.trim());
  }
  for (const e of document.querySelectorAll('[title], [aria-label], [placeholder]')) for (const a of ['title', 'aria-label', 'placeholder']) if (words(e.getAttribute(a) || '').length) latin.push(`${a}: ${e.getAttribute(a)}`);
  for (const e of document.querySelectorAll('.screen:not([hidden]) :is(button, h2, h3, b, small, p, span, label), #topbar *, #modal :is(h2, p, button)')) {
    if (!seen(e) || e.closest('svg') || getComputedStyle(e).display === 'inline') continue;
    if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === 'hidden') cut.push(e.textContent.trim().slice(0, 40));
  }
  return { latin: [...new Set(latin)], cut };
});
const CLEAN = { latin: [], cut: [] };

test('every screen reads in Chinese and fits: phone, sideways, computer', { timeout: 120000 }, async () => {
  const { ctx, page, errors } = await rig.page({ width: 390, height: 844, mobile: true, query: '?q=low', save: ZH });
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'zh-Hant-HK');
  assert.equal(await page.textContent('#scr-title .tools [data-go="settings"], #scr-title [data-go="settings"]').then((s) => /設定/.test(s)), true);
  for (const [width, height] of [[390, 844], [844, 390], [1280, 800]]) {
    await page.setViewportSize({ width, height });
    const title = await page.evaluate(() => [...document.querySelectorAll('#scr-title .big-btn, #scr-title .tile, #scr-title .tool')].map((e) => { const b = e.getBoundingClientRect(); return { s: e.textContent.trim(), ok: b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight && e.scrollWidth <= e.clientWidth + 1 }; }).filter((x) => !x.ok));
    assert.deepEqual(title, [], `${width}x${height}: the title fits`);
    for (const s of ['title', 'levels', 'quick', 'arcade', 'local', 'online', 'garage', 'stickers', 'journey', 'ranks', 'help', 'settings']) {
      await page.evaluate((id) => window.__rq.show(id), s);
      if (s === 'ranks') await page.waitForFunction(() => !/載入中/.test(document.querySelector('#rank-list').textContent));
      assert.deepEqual(await look(page), CLEAN, `${s} at ${width}x${height}`);
    }
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('a level and its windows, then English again without a reload', { timeout: 90000 }, async () => {
  const { ctx, page, errors } = await rig.page({ width: 390, height: 700, mobile: true, query: '?q=low', save: ZH });
  await page.evaluate(() => { window.__rq.save.settings.autoGo = false; window.__rq.startSingle({ campaign: 3 }); });
  await page.waitForFunction(() => window.__rq.game?.players[0].state === 'build');
  assert.deepEqual(await look(page), CLEAN, 'level');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#modal').hidden);
  assert.deepEqual(await look(page), CLEAN, 'pause');
  await page.evaluate(() => {
    const q = window.__rq, g = q.game;
    q.hideModal();
    q.timeScale = 8;
    for (const c of g.level.solution) q.action(g.players[0], c);
    q.action(g.players[0], 'GO');
  });
  await page.waitForFunction(() => !document.querySelector('#modal').hidden && document.querySelector('#modal .stars'));
  assert.match(await page.textContent('#modal'), /下一關/);
  assert.deepEqual(await look(page), CLEAN, 'win');
  // the player's name and the data that is saved stay as they were
  assert.equal(await page.evaluate(() => window.__rq.save.name), 'Jo');
  await page.evaluate(() => { window.__rq.hideModal(); window.__rq.goMenu(); window.__rq.show('ranks'); });
  await page.evaluate(() => window.__rq.show('settings'));
  await page.selectOption('#set-uilang', 'en');
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'en');
  for (const s of ['title', 'levels', 'quick', 'arcade', 'local', 'online', 'garage', 'stickers', 'journey', 'ranks']) { // (the help quotes the Chinese voice commands in English too)
    await page.evaluate((id) => window.__rq.show(id), s);
    const zh = await page.evaluate(() => [document.querySelector('.screen:not([hidden])').innerText, ...[...document.querySelectorAll('.screen:not([hidden]) option')].map((o) => o.textContent)].join(' ').match(/[\u4e00-\u9fff]+/g));
    assert.equal(zh, null, `${s}: English again`);
  }
  await page.evaluate(() => window.__rq.show('help'));
  assert.match(await page.textContent('#scr-help'), /How to play.*Goal.*The train leaves the START station/s);
  assert.equal(await page.getAttribute('#btn-menu', 'title'), 'Menu (Esc)');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('first visit: Chinese on a Hong Kong browser, English elsewhere; a saved game keeps its language', { timeout: 60000 }, async () => {
  const open = async (locale, saved) => {
    const ctx = await rig.browser.newContext({ viewport: { width: 390, height: 640 }, locale, serviceWorkers: 'block' });
    await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    if (saved) await ctx.addInitScript((s) => localStorage.setItem('railquest.v1', JSON.stringify(s)), saved);
    const page = await ctx.newPage();
    await page.goto(rig.base + '/?q=low', { waitUntil: 'load' });
    await page.waitForFunction(() => !!window.__rq);
    const r = await page.evaluate(() => [window.__rq.save.settings.uiLang, document.documentElement.lang, document.querySelector('#scr-title [data-go="settings"]').textContent.trim().replace(/[^\p{L}]/gu, '')]);
    await ctx.close();
    return r;
  };
  assert.deepEqual(await open('zh-HK'), ['zh', 'zh-Hant-HK', '設定']);
  assert.deepEqual(await open('en-US'), ['en', 'en', 'Settings']);
  assert.deepEqual(await open('zh-HK', { coins: 50, stars: { 1: 3 } }), ['en', 'en', 'Settings'], 'an old save from before there was a choice');
});

test('mini-games on a phone: how to play and the board in Chinese, the title fits, the microphone where voice works, B on a gamepad', { timeout: 120000 }, async () => {
  const { ctx, page, errors } = await rig.page({ width: 390, height: 700, mobile: true, query: '?q=low', save: ZH });
  await page.evaluate(() => { // one gamepad with buttons this test can press
    window.pad = { index: 0, connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false })) };
    navigator.getGamepads = () => [window.pad];
  });
  for (const id of ['signal', 'snake', 'twist', 'endless']) {
    await page.evaluate((g) => window.__rq.startArcade(g), id);
    await page.waitForFunction(() => !document.querySelector('#modal').hidden);
    assert.deepEqual(await look(page), CLEAN, `${id}: how to play`);
    await page.evaluate(() => window.__rq.hideModal());
    await rig.arcade(page, id);
    assert.deepEqual(await look(page), CLEAN, `${id}: playing`);
    const bar = await page.evaluate(() => ({
      mic: document.querySelector('#btn-mic').getBoundingClientRect().width,
      title: (({ scrollWidth, clientWidth }) => scrollWidth <= clientWidth + 1)(document.querySelector('#tb-level')),
      right: Math.max(...[...document.querySelectorAll('#topbar *')].map((e) => e.getBoundingClientRect().right)),
    }));
    assert.equal(bar.mic >= 44, id === 'snake' || id === 'endless', `${id}: microphone ${bar.mic}`);
    assert.ok(bar.title && bar.right <= 390, `${id}: the top bar fits ${JSON.stringify(bar)}`);
    // B and "down" are two different actions for a game that says so (padB)
    const acts = await page.evaluate(() => {
      const game = window.__rq.arcade.game, was = game.action, got = [];
      game.action = (a) => got.push(a);
      const poll = () => window.__rq.pollGamepads();
      poll();
      window.pad.buttons[1].pressed = true; poll(); window.pad.buttons[1].pressed = false; poll();
      window.pad.axes[1] = 1; poll(); window.pad.axes[1] = 0; poll();
      game.action = was;
      return got;
    });
    assert.deepEqual(acts, id === 'endless' ? ['UNDO', 'UNDO'] : ['B', 'UNDO'], id); // (Endless Express lays track like the puzzles do: both take a piece back)
    await page.evaluate(() => window.__rq.goMenu());
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});
