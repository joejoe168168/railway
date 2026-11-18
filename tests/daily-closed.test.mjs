// A Daily replayed more than a day after its date (self-review P3, approved fix): the server refuses the score with
// 400 { error: 'daily closed' } (scores.js dailyOpen). The result card says so instead of "Rankings need the
// internet"; every other failure keeps that message. main.js api() / rankFailText run against a stubbed fetch.
// Run: node --test --test-concurrency=1 tests/daily-closed.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { mainSrc, extractFn, loadMain } from './voice-rig.mjs';

const CLOSED = 'This Daily’s ranking has closed — scores count only on its day';
const OFFLINE = 'Rankings need the internet';

/** api() + rankFailText() from main.js with `fetch` answering `reply` (a Response, or an Error to reject with). */
function page(reply) {
  const calls = [];
  const fetch = async (path, init) => { calls.push([path, init]); if (reply instanceof Error) throw reply; return reply; };
  const p = loadMain(['api', 'rankFailText'], { fetch });
  /** The text the rank line gets for a score submission, as singleResult's then / catch set it. */
  const rankLine = () => p.fn.api('/api/score', { board: 'D2026-11-01', time: 9.5, stars: 3 })
    .then((r) => `#${r.me.rank} of ${r.count}`, (e) => p.fn.rankFailText(e));
  return { p, calls, rankLine };
}
const json = (body, status) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

test('daily closed: the server\'s 400 "daily closed" shows that the Daily\'s ranking has closed', async () => {
  const { calls, rankLine } = page(json({ error: 'daily closed' }, 400));
  assert.equal(await rankLine(), CLOSED);
  assert.equal(calls[0][0], '/api/score');
  assert.equal(calls[0][1].method, 'POST');
});

test('daily closed: other failures still say "Rankings need the internet"; success is unchanged', async () => {
  assert.equal(await page(new TypeError('Failed to fetch')).rankLine(), OFFLINE, 'no connection');
  assert.equal(await page(json({ error: 'bad board' }, 400)).rankLine(), OFFLINE, 'another 400');
  assert.equal(await page(new Response('Bad gateway', { status: 502 })).rankLine(), OFFLINE, 'not JSON');
  assert.equal(await page(json({ me: { rank: 2 }, count: 5 }, 200)).rankLine(), '#2 of 5');
  // api() still throws "HTTP <status>" for a refused request
  const { p } = page(json({ error: 'daily closed' }, 400));
  await assert.rejects(p.fn.api('/api/score', {}), (e) => e.message === 'HTTP 400' && e.reason === 'daily closed');
});

test('daily closed: the Daily / Level result card uses it; Rush keeps its own message', () => {
  assert.match(extractFn(mainSrc, 'singleResult'), /submitScore\([^)]*\)\.then\([\s\S]*?\.catch\(\(e\) => \{[^}]*rankFailText\(e\)/);
  assert.match(extractFn(mainSrc, 'rushOver'), /\.catch\(\(\) => \{[^}]*'Rankings need the internet'/);
});
