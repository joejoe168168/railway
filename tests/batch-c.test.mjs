// Backlog batch C: regression tests for the score API (both servers), Node score persistence, voice model
// assembly and malformed WebSocket envelopes. Each section names its backlog item (C1..C5).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadWorker } from './worker-rig.mjs';

const ROOT = new URL('..', import.meta.url);
const P = 'batchcplayer01';

/** server.js on a random port with its own temp data dir; resolves once it is listening. */
async function startNode(t, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'rq-batchc-'));
  const port = 5100 + Math.floor(Math.random() * 800);
  const proc = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, env: { ...process.env, PORT: String(port), SCORES_FILE: join(dir, 'scores.json'), ...env }, stdio: 'pipe',
  });
  let stderr = '';
  proc.stderr.on('data', (d) => { stderr += d; });
  const kill = () => { if (proc.exitCode === null && !proc.signalCode) proc.kill('SIGKILL'); };
  t.after(() => { kill(); rmSync(dir, { recursive: true, force: true }); });
  process.once('exit', kill);
  await new Promise((ok, bad) => {
    proc.stdout.on('data', (d) => String(d).includes('running') && ok());
    proc.on('exit', (code) => bad(new Error(`server exited ${code}: ${stderr}`)));
  });
  const base = `http://localhost:${port}`;
  return {
    proc, dir, port, base, stderr: () => stderr,
    post: (body, headers = {}) => fetch(base + '/api/score', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) }),
    get: (q) => fetch(`${base}/api/top?${new URLSearchParams(q)}`),
  };
}

/** worker.js's Scores Durable Object over an in-memory storage map. */
async function workerScores() {
  const { Scores } = await loadWorker();
  const store = new Map();
  const storage = {
    get: async (k) => structuredClone(store.get(k)),
    put: async (k, v) => { if (typeof k === 'object') for (const [kk, vv] of Object.entries(k)) store.set(kk, structuredClone(vv)); else store.set(k, structuredClone(v)); },
  };
  const scores = new Scores({ storage }, {});
  return {
    store,
    post: (body, init = {}) => scores.fetch(new Request('http://x/api/score', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), ...init })),
    get: (q) => scores.fetch(new Request(`http://x/api/top?${new URLSearchParams(q)}`)),
  };
}

// ---------------------------------------------------------------- C1 (review P1.4)

async function checkLevelBoards(api) {
  for (const n of [100, 120, 140]) {
    const res = await api.post({ board: 'L' + n, player: P, name: 'Jo', time: 30 + n / 10, stars: 3 });
    assert.equal(res.status, 200, 'POST L' + n);
    assert.equal((await res.json()).me.rank, 1);
    const top = await api.get({ board: 'L' + n, player: P });
    assert.equal(top.status, 200, 'GET L' + n);
    assert.equal((await top.json()).top[0].name, 'Jo');
  }
  // the whole-game aggregate includes levels 100..140
  const game = await api.get({ player: P });
  assert.equal(game.status, 200);
  const me = (await game.json()).me;
  assert.equal(me.levels, 3);
  assert.equal(me.stars, 9);
  for (const board of ['L141', 'L0', 'L999', 'L1000', 'L01']) {
    const res = await api.post({ board, player: P, name: 'Jo', time: 20, stars: 3 });
    assert.equal(res.status, 400, 'POST ' + board);
    assert.ok((await res.json()).error);
    const top = await api.get({ board });
    assert.equal(top.status, 400, 'GET ' + board);
    assert.equal((await top.json()).error, 'bad board');
  }
  // rejected submits never reached the aggregate
  assert.equal((await (await api.get({ player: P })).json()).me.levels, 3);
}

test('C1 Worker: L100–L140 accepted and reach the whole-game board; L0/L141 rejected; bad board GET is 400', async () => {
  await checkLevelBoards(await workerScores());
});

test('C1 Node: L100–L140 accepted and reach the whole-game board; L0/L141 rejected; bad board GET is 400', { timeout: 30000 }, async (t) => {
  await checkLevelBoards(await startNode(t));
});
