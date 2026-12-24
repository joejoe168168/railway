// The real page in an online room: a dropped connection keeps the board and the seat, emoji reactions work, and
// the buttons fit a phone. The second player is a plain WebSocket (one browser page is enough work).
//   SHOTS=dir   also save screenshots there
import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { openRig } from './browser.mjs';
import { PROTOCOL_VERSION as V, REACTIONS } from '../rooms.js';
import { generateLevel, randomParams } from '../public/js/level.js';

const shot = (page, name) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : null);

test('online on a phone: lobby, reactions, a lost connection mid-race and back in the same round', { timeout: 150000 }, async (t) => {
  const rig = await openRig();
  t.after(() => rig.close());
  const { page, errors } = await rig.page({ width: 390, height: 844, mobile: true });
  const ws = new WebSocket(rig.base.replace('http', 'ws') + '/ws'), inbox = [];
  ws.on('message', (d) => inbox.push(JSON.parse(d)));
  const until = async (find) => { for (let i = 0; i < 300; i++) { const m = inbox.find(find); if (m) return m; await new Promise((r) => setTimeout(r, 50)); } throw new Error('the other player never got that'); };
  await until((m) => m.t === 'hello');
  const say = (m) => ws.send(JSON.stringify(m));

  await page.evaluate(() => { window.__rq.show('online'); document.querySelector('#online-name').value = 'Mia'; document.querySelector('#online-create').click(); });
  await page.waitForFunction(() => window.__rq.online?.code);
  const code = await page.evaluate(() => window.__rq.online.code);
  say({ t: 'join', v: V, code, name: 'Leo', avatar: 'fox' });
  await page.waitForFunction(() => window.__rq.online.players.length === 2);
  assert.equal(await page.locator('#scr-lobby .react-btn').count(), 6);
  await page.locator('#scr-lobby .react-btn').nth(4).click();
  await until((m) => m.t === 'react' && m.e === '🚂');
  await shot(page, 'lobby');

  await page.evaluate(() => document.querySelector('#lobby-start').click());
  await page.waitForFunction(() => window.__rq.game?.mode === 'online' && !window.__rq.game.locked);
  const { roundId, difficulty, seed } = await until((m) => m.t === 'round');
  await page.evaluate(() => { const g = window.__rq.game; window.__rq.action?.(g.players[0], 'S'); window.__mark = g; });
  // (in one step: the open row closes by itself after 5 s, and this machine may be slow)
  const boxes = await page.evaluate(() => {
    document.querySelector('.react-toggle').click();
    for (const an of document.querySelector('.react-bar').getAnimations({ subtree: true })) an.finish(); // the size after the pop-in
    return [...document.querySelectorAll('.react-bar button')].map((b) => { const r = b.getBoundingClientRect(); return [r.width, r.height, r.left, r.right]; });
  });
  assert.equal(boxes.length, 7);
  for (const [w, h, left, right] of boxes) assert.ok(w >= 44 && h >= 44 && left >= 0 && right <= 390, `fits: ${[w, h, left, right]}`);
  for (const e of REACTIONS.slice(0, 2)) say({ t: 'react', e });
  await page.waitForFunction(() => document.querySelectorAll('.react-float').length > 0);
  await shot(page, 'race');

  // the connection breaks; the server is told nothing it could mistake for a goodbye
  await page.evaluate(() => { const { net } = window.__rq; window.__real = WebSocket; window.WebSocket = class { constructor() { setTimeout(() => { this.onerror?.(); this.onclose?.(); }, 10); } close() {} }; net.ws.close(4000); });
  await page.waitForFunction(() => !document.querySelector('.net-lost').hidden);
  await until((m) => m.t === 'room' && m.players.some((p) => p.away));
  await shot(page, 'lost');
  await page.evaluate(() => { window.WebSocket = window.__real; });
  await page.waitForFunction(() => !window.__rq.net.reconnecting && document.querySelector('.net-lost').hidden);
  const now = await page.evaluate(() => ({ same: window.__rq.game === window.__mark, round: window.__rq.game.roundId, players: window.__rq.online.players.map((p) => [p.name, !!p.away]), me: window.__rq.online.players[0].id === window.__rq.net.id }));
  assert.deepEqual(now, { same: true, round: roundId, players: [['Mia', false], ['Leo', false]], me: true }, 'the same board, nothing restarted');

  // Leo wins; the results window has the emoji too, also on a phone held sideways
  say({ t: 'run', roundId, attempt: 1, choices: generateLevel(randomParams(difficulty, seed)).solution });
  const { eligibleAt } = await until((m) => m.t === 'runAck');
  await shot(page, 'back');
  await new Promise((r) => setTimeout(r, Math.max(0, eligibleAt - Date.now()) + 200));
  say({ t: 'arrived', roundId, attempt: 1 });
  await until((m) => m.t === 'roundOver');
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForFunction(() => !document.querySelector('#modal').hidden && document.querySelectorAll('#modal-body .react-btn').length === 6);
  await shot(page, 'results-landscape');
  assert.ok(await page.evaluate(() => document.querySelector('#modal .modal-card').scrollWidth <= document.querySelector('#modal .modal-card').clientWidth));
  await page.evaluate(() => [...document.querySelectorAll('#modal-btns button')][0].click());
  await page.waitForFunction((id) => window.__rq.game?.roundId !== id && !window.__rq.game.locked, roundId);
  await page.evaluate(() => { document.querySelector('.react-toggle').click(); window.__rq.net.emit('react', { e: '👏', id: '' }); });
  await shot(page, 'race-landscape');

  say({ t: 'leave' });
  await page.waitForFunction(() => window.__rq.online.players.length === 1);
  await page.evaluate(() => { window.__rq.net.close(); });
  assert.deepEqual(errors, []);
});
