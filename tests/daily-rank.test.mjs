// Daily Challenge boards rank by the fastest time (review P3.6): ties go to more stars, then the
// earlier submission. Adventure level, whole-game and Rush boards keep their order.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createScores, orderFor } from '../scores.js';

// today (UTC): a Daily board only takes scores within a day of the server's date, so a fixed date here would expire
const DAY = 'D' + new Date().toISOString().slice(0, 10);
const P = (n) => 'player' + String(n).padStart(4, '0');

function scoreApi(seed = {}) {
  const data = structuredClone(seed);
  const s = createScores({ get: async (k) => structuredClone(data[k]), put: async (k, v) => { data[k] = structuredClone(v); } });
  const get = async (o) => (await s.handle('GET', '/api/top', new URLSearchParams(o), null))[1];
  const post = async (body) => {
    const [status, json] = await s.handle('POST', '/api/score', null, body);
    assert.equal(status, 200, JSON.stringify(json));
    return json;
  };
  return { data, get, post };
}
const rows = (r) => r.top.map((e) => [e.name, e.time, e.stars]);

test('Daily: a faster 2-star run outranks a slower 3-star run', async () => {
  const { get, post } = scoreApi();
  await post({ board: DAY, player: P(1), name: 'Slow3', time: 40, stars: 3 });
  const r = await post({ board: DAY, player: P(2), name: 'Fast2', time: 25, stars: 2 });
  assert.deepEqual(rows(r), [['Fast2', 25, 2], ['Slow3', 40, 3]]);
  assert.equal(r.me.rank, 1);
  const mine = await get({ board: DAY, player: P(1) });
  assert.equal(mine.me.rank, 2);
});

test('Daily ties: equal time -> more stars; equal time and stars -> earlier submission', async () => {
  const { post } = scoreApi();
  await post({ board: DAY, player: P(1), name: 'First', time: 30, stars: 2 });
  await post({ board: DAY, player: P(2), name: 'Second', time: 30, stars: 2 });
  await post({ board: DAY, player: P(3), name: 'MoreStars', time: 30, stars: 3 });
  let r = await post({ board: DAY, player: P(4), name: 'Faster1', time: 29.9, stars: 1 });
  assert.deepEqual(rows(r), [['Faster1', 29.9, 1], ['MoreStars', 30, 3], ['First', 30, 2], ['Second', 30, 2]]);
  // an identical resubmit does not move the earlier row
  r = await post({ board: DAY, player: P(1), name: 'First', time: 30, stars: 2 });
  assert.equal(r.me.rank, 3);
  // a player who improves into a tie arrives later, so goes behind the row already there
  await post({ board: DAY, player: P(5), name: 'Late', time: 50, stars: 3 });
  r = await post({ board: DAY, player: P(5), name: 'Late', time: 30, stars: 3 });
  assert.deepEqual(rows(r).slice(1, 3), [['MoreStars', 30, 3], ['Late', 30, 3]]);
});

test('Daily best-per-player: a faster run replaces a slower one with more stars, not the reverse', async () => {
  const { data, post } = scoreApi();
  await post({ board: DAY, player: P(1), name: 'Ann', time: 40, stars: 3 });
  let r = await post({ board: DAY, player: P(1), name: 'Ann', time: 25, stars: 2 });
  assert.deepEqual([r.me.time, r.me.stars, r.count], [25, 2, 1], 'faster 2-star replaces slower 3-star');
  r = await post({ board: DAY, player: P(1), name: 'Annie', time: 35, stars: 3 });
  assert.deepEqual([r.me.name, r.me.time, r.me.stars], ['Annie', 25, 2], 'slower 3-star keeps the faster best; the new name sticks');
  assert.deepEqual(data['b:' + DAY].map((e) => [e.name, e.time, e.stars]), [['Annie', 25, 2]]);
});

test('Daily trimming keeps the 100 fastest, whatever their stars', async () => {
  const { data, get, post } = scoreApi();
  for (let i = 0; i < 100; i++) await post({ board: DAY, player: P(100 + i), name: 'S' + i, time: 100 + i, stars: 3 });
  // a fast 1-star run gets in at the top and pushes out the slowest 3-star run
  let r = await post({ board: DAY, player: P(1), name: 'Quick1', time: 20, stars: 1 });
  assert.equal(r.me.rank, 1);
  assert.equal(r.count, 100);
  const kept = data['b:' + DAY];
  assert.equal(kept.length, 100);
  assert.ok(!kept.some((e) => e.name === 'S99'), 'slowest row trimmed');
  assert.deepEqual(kept.map((e) => e.time), kept.map((e) => e.time).slice().sort((a, b) => a - b));
  // a slow 3-star run behind all 100 is not kept
  r = await post({ board: DAY, player: P(2), name: 'Late3', time: 500, stars: 3 });
  assert.equal(r.me, null);
  assert.equal((await get({ board: DAY })).count, 100);
});

test('Daily boards stored in the old stars-first order are re-sorted on read, and saved corrected', async () => {
  const old = [
    { player: P(1), name: 'Slow3', time: 40, stars: 3 },
    { player: P(2), name: 'Mid3', time: 35, stars: 3 },
    { player: P(3), name: 'Fast2', time: 20, stars: 2 },
    { player: P(4), name: 'Fast1', time: 20, stars: 1 },
    { player: P(5), name: 'Faster1', time: 10, stars: 1 },
  ];
  const { data, get, post } = scoreApi({ ['b:' + DAY]: old });
  const r = await get({ board: DAY, player: P(1) });
  assert.deepEqual(r.top.map((e) => e.name), ['Faster1', 'Fast2', 'Fast1', 'Mid3', 'Slow3']);
  assert.equal(r.me.rank, 5);
  assert.equal(r.count, 5);
  // a read does not write
  assert.deepEqual(data['b:' + DAY], old);
  // the next write stores the corrected order (a rename only)
  await post({ board: DAY, player: P(1), name: 'Slowpoke', time: 60, stars: 3 });
  assert.deepEqual(data['b:' + DAY].map((e) => e.name), ['Faster1', 'Fast2', 'Fast1', 'Mid3', 'Slowpoke']);
});

test('Adventure level ordering is unchanged: more stars first, then faster', async () => {
  const { data, get, post } = scoreApi();
  await post({ board: 'L5', player: P(1), name: 'Slow3', time: 40, stars: 3 });
  let r = await post({ board: 'L5', player: P(2), name: 'Fast2', time: 25, stars: 2 });
  assert.deepEqual(rows(r), [['Slow3', 40, 3], ['Fast2', 25, 2]]);
  // best-per-player on a level still prefers stars: a faster 2-star does not replace a 3-star
  r = await post({ board: 'L5', player: P(1), name: 'Slow3', time: 20, stars: 2 });
  assert.deepEqual([r.me.time, r.me.stars, r.me.rank], [40, 3, 1]);
  // level boards are not re-sorted on read
  const stored = [{ player: P(3), name: 'A', time: 50, stars: 2 }, { player: P(4), name: 'B', time: 10, stars: 3 }];
  data['b:L9'] = stored;
  assert.deepEqual((await get({ board: 'L9' })).top.map((e) => e.name), ['A', 'B']);
  // whole-game board: total stars first
  const game = await get({ board: 'game', player: P(1) });
  assert.deepEqual(game.top.map((e) => e.stars), [3, 2]);
  assert.equal(orderFor('L5'), orderFor('game'));
  assert.equal(orderFor('L5'), orderFor('rush'));
  assert.notEqual(orderFor(DAY), orderFor('L5'));
});

test('Rush ordering is unchanged: most solved first, then the quicker time', async () => {
  const { post } = scoreApi();
  await post({ board: 'rush', player: P(1), name: 'Many', solved: 9, time: 118 });
  await post({ board: 'rush', player: P(2), name: 'Quick', solved: 5, time: 40 });
  const r = await post({ board: 'rush', player: P(3), name: 'ManyQuick', solved: 9, time: 90 });
  assert.deepEqual(r.top.map((e) => [e.name, e.solved, e.time]), [['ManyQuick', 9, 90], ['Many', 9, 118], ['Quick', 5, 40]]);
});

/** worker.js under Node: `cloudflare:workers` is mapped to a DurableObject stub. */
async function loadWorker() {
  const stub = 'export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }';
  const hooks = `export async function resolve(s, c, next) {
    if (s === 'cloudflare:workers') return { url: 'data:text/javascript,' + encodeURIComponent(${JSON.stringify(stub)}), shortCircuit: true };
    return next(s, c);
  }`;
  register('data:text/javascript,' + encodeURIComponent(hooks));
  return import('../worker.js');
}

test('Worker Scores Durable Object ranks the Daily board fastest-first (and re-sorts old data)', async () => {
  const { Scores } = await loadWorker();
  const map = new Map([['b:' + DAY, [
    { player: P(1), name: 'Slow3', time: 40, stars: 3 },
    { player: P(2), name: 'Fast2', time: 25, stars: 2 },
  ]]]);
  const storage = {
    get: async (k) => structuredClone(map.get(k)),
    put: async (k, v) => { if (typeof k === 'object') for (const [kk, vv] of Object.entries(k)) map.set(kk, structuredClone(vv)); else map.set(k, structuredClone(v)); },
  };
  const scores = new Scores({ storage }, {});
  const top = await (await scores.fetch(new Request(`http://x/api/top?board=${DAY}&player=${P(1)}`))).json();
  assert.deepEqual(top.top.map((e) => e.name), ['Fast2', 'Slow3']);
  assert.equal(top.me.rank, 2);
  const res = await scores.fetch(new Request('http://x/api/score', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ board: DAY, player: P(3), name: 'Mid1', time: 30, stars: 1 }) }));
  assert.equal(res.status, 200);
  const r = await res.json();
  assert.deepEqual(r.top.map((e) => e.name), ['Fast2', 'Mid1', 'Slow3']);
  assert.deepEqual(map.get('b:' + DAY).map((e) => e.name), ['Fast2', 'Mid1', 'Slow3']);
});

test('Node server ranks the Daily board fastest-first and levels stars-first', { timeout: 30000 }, async (t) => {
  const { spawn } = await import('node:child_process');
  const { tmpdir } = await import('node:os');
  const { rm } = await import('node:fs/promises');
  const PORT = 5000 + Math.floor(Math.random() * 300);
  const file = `${tmpdir()}/rq-daily-rank-${PORT}.json`;
  const server = spawn(process.execPath, ['server.js'], { cwd: new URL('..', import.meta.url), env: { ...process.env, PORT: String(PORT), SCORES_FILE: file }, stdio: 'pipe' });
  const kill = () => { if (server.exitCode === null && !server.signalCode) server.kill(); };
  t.after(async () => { kill(); await rm(file, { force: true }); });
  process.once('exit', kill);
  await new Promise((ok, bad) => { server.stdout.on('data', (d) => String(d).includes('running') && ok()); server.on('exit', bad); });
  const post = async (body) => (await fetch(`http://localhost:${PORT}/api/score`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  for (const board of [DAY, 'L4']) {
    await post({ board, player: P(1), name: 'Slow3', time: 40, stars: 3 });
    await post({ board, player: P(2), name: 'Fast2', time: 25, stars: 2 });
  }
  const daily = await (await fetch(`http://localhost:${PORT}/api/top?board=${DAY}`)).json();
  assert.deepEqual(daily.top.map((e) => e.name), ['Fast2', 'Slow3']);
  const level = await (await fetch(`http://localhost:${PORT}/api/top?board=L4`)).json();
  assert.deepEqual(level.top.map((e) => e.name), ['Slow3', 'Fast2']);
});

test('the Daily ranking text says fastest time first', async () => {
  const { readFileSync } = await import('node:fs');
  const main = readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
  assert.match(main, /Fastest time on today’s Daily Challenge \(then more stars\)\./);
  assert.match(main, /Fastest on this level \(more stars first\)\./);
});
