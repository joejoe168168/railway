// Backlog batch C: regression tests for the score API (both servers), Node score persistence, voice model
// assembly and malformed WebSocket envelopes. Each section names its backlog item (C1..C5).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync, statSync, readdirSync, mkdirSync } from 'node:fs';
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
    post: (body, init = {}) => scores.fetch(new Request('http://x/api/score', { method: 'POST', body: typeof body === 'string' || body instanceof ReadableStream ? body : JSON.stringify(body), ...init })),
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

// ---------------------------------------------------------------- C2 (review P2.15)

test('C2 filestore: atomic durable saves, in order; a failed save rejects and leaves memory unchanged', async (t) => {
  const { createFileStore, loadStore, writeAtomic } = await import('../filestore.js');
  const dir = mkdtempSync(join(tmpdir(), 'rq-batchc-fs-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'sub', 'scores.json');
  const data = await loadStore(file);
  assert.deepEqual(data, {}, 'no file yet → empty');
  // saves run one at a time, in call order, each one complete before the next starts
  const log = [];
  let failNext = false, active = 0;
  const store = createFileStore(file, data, async (f, text) => {
    assert.equal(active++, 0, 'saves never overlap');
    await new Promise((r) => setTimeout(r, 5));
    active--;
    if (failNext) { failNext = false; throw new Error('disk full'); }
    log.push(JSON.parse(text));
    await writeAtomic(f, text);
  });
  await Promise.all([store.put('a', [1]), store.putAll({ b: { x: 1 }, c: 2 }), store.put('a', [2])]);
  assert.deepEqual(log.map((o) => Object.keys(o).sort()), [['a'], ['a', 'b', 'c'], ['a', 'b', 'c']]);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { a: [2], b: { x: 1 }, c: 2 });
  assert.ok(!existsSync(file + '.tmp'), 'no temp file left behind');
  // get() hands out copies: editing a loaded value changes nothing until it is put
  const b = await store.get('b');
  b.x = 99;
  assert.deepEqual(await store.get('b'), { x: 1 });
  // a failed save rejects, and neither memory nor the file changes
  failNext = true;
  await assert.rejects(store.put('c', 3), /disk full/);
  assert.equal(await store.get('c'), 2);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).c, 2);
  // the queue keeps going after a failure
  await store.put('c', 4);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).c, 4);
  // writeAtomic replaces the file (new inode), it does not overwrite it in place
  const ino = statSync(file).ino;
  await writeAtomic(file, '{"z":1}');
  assert.notEqual(statSync(file).ino, ino);
  // a corrupt file is moved aside and logged, never silently treated as empty
  for (const bad of ['{"b:L1":[{"player":"x"', '', '[]', 'null', '12']) {
    writeFileSync(file, bad);
    const errors = [];
    assert.deepEqual(await loadStore(file, { error: (m) => errors.push(m) }), {});
    assert.equal(errors.length, 1, JSON.stringify(bad));
    assert.match(errors[0], /corrupt-\d+/);
    assert.ok(!existsSync(file), 'the corrupt file was moved aside');
    const backups = readdirSync(join(dir, 'sub')).filter((n) => n.startsWith('scores.json.corrupt-'));
    assert.ok(backups.some((n) => readFileSync(join(dir, 'sub', n), 'utf8') === bad), 'the backup holds the original bytes');
    for (const n of backups) rmSync(join(dir, 'sub', n));
  }
  // any other read error is thrown (starting empty would later overwrite a file we could not read)
  mkdirSync(join(dir, 'isdir.json'));
  await assert.rejects(loadStore(join(dir, 'isdir.json')), { code: 'EISDIR' });
});

test('C2 Node: a score is on disk when it is acknowledged; failed saves are a logged 500; corrupt file kept', { timeout: 60000 }, async (t) => {
  const node = await startNode(t);
  const file = join(node.dir, 'scores.json');
  // concurrent submits: every acknowledged one is in the file, and the whole-game board has them all
  const players = Array.from({ length: 12 }, (_, i) => `batchcconc${String(i).padStart(4, '0')}`);
  const answers = await Promise.all(players.map((player, i) => node.post({ board: 'L7', player, name: 'P' + i, time: 10 + i, stars: 3 })));
  for (const r of answers) assert.equal(r.status, 200);
  const ino = statSync(file).ino;
  const ack = await node.post({ board: 'L8', player: P, name: 'Jo', time: 12.5, stars: 2 });
  assert.equal(ack.status, 200);
  assert.notEqual(statSync(file).ino, ino, 'saved by replacing the file, not writing into it');
  // kill -9 right after the acknowledgement: nothing acknowledged may be lost
  node.proc.kill('SIGKILL');
  await new Promise((r) => node.proc.once('exit', r));
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(saved['b:L7'].length, 12);
  assert.deepEqual(saved['b:L8'].map((e) => e.player), [P]);
  assert.deepEqual(saved['p:' + P], { 8: { time: 12.5, stars: 2 } });
  assert.equal(saved['b:game'].length, 13);
  assert.ok(!existsSync(file + '.tmp'));

  // restart on the same file: the boards are back
  const again = await startNode(t, { SCORES_FILE: file });
  assert.equal((await (await again.get({ board: 'L7' })).json()).count, 12);
  // a save that fails (a directory where the temp file goes) is a JSON 500, logged, and not stored
  mkdirSync(file + '.tmp');
  const failed = await again.post({ board: 'L9', player: P, name: 'Jo', time: 20, stars: 3 });
  assert.equal(failed.status, 500);
  assert.deepEqual(await failed.json(), { error: 'server error' });
  await new Promise((r) => setTimeout(r, 100));
  assert.match(again.stderr(), /\[api\] POST \/api\/score failed/);
  assert.equal((await (await again.get({ board: 'L9' })).json()).count, 0, 'the failed score is not served either');
  assert.equal(JSON.parse(readFileSync(file, 'utf8'))['b:L9'], undefined);
  // once the disk is writable again the same submit succeeds
  rmSync(file + '.tmp', { recursive: true });
  assert.equal((await again.post({ board: 'L9', player: P, name: 'Jo', time: 20, stars: 3 })).status, 200);
  assert.equal(JSON.parse(readFileSync(file, 'utf8'))['b:L9'].length, 1);
  again.proc.kill('SIGKILL');
  await new Promise((r) => again.proc.once('exit', r));

  // a corrupt file at startup is moved aside (with its bytes) and logged; the server still starts
  writeFileSync(file, '{"b:L7":[{"player"');
  const fresh = await startNode(t, { SCORES_FILE: file });
  await new Promise((r) => setTimeout(r, 100));
  assert.match(fresh.stderr(), /not a valid scores file/);
  const backups = readdirSync(node.dir).filter((n) => n.startsWith('scores.json.corrupt-'));
  assert.equal(backups.length, 1);
  assert.equal(readFileSync(join(node.dir, backups[0]), 'utf8'), '{"b:L7":[{"player"');
  assert.equal((await (await fresh.get({ board: 'L7' })).json()).count, 0);
  assert.equal((await fresh.post({ board: 'L7', player: P, name: 'Jo', time: 20, stars: 3 })).status, 200);
  assert.equal(JSON.parse(readFileSync(file, 'utf8'))['b:L7'].length, 1);
});

// ---------------------------------------------------------------- C3 (review P2.5)

const DAY = 86_400_000;
const dayId = (ms) => 'D' + new Date(ms).toISOString().slice(0, 10);

test('C3 dailyOpen: only the server\'s UTC date ±1 day takes submits, all day long', async () => {
  const { dailyOpen, createScores } = await import('../scores.js');
  for (const now of [Date.parse('2026-11-18T00:00:00Z'), Date.parse('2026-11-18T12:00:00Z'), Date.parse('2026-11-18T23:59:59.999Z')]) {
    for (const b of ['D2026-11-17', 'D2026-11-18', 'D2026-11-19']) assert.ok(dailyOpen(b, now), `${b} at ${new Date(now).toISOString()}`);
    for (const b of ['D2026-11-16', 'D2026-11-20', 'D2099-01-01', 'D1970-01-01', 'D2025-11-18']) assert.equal(dailyOpen(b, now), false, b);
  }
  // across a month / year boundary
  assert.ok(dailyOpen('D2026-12-31', Date.parse('2027-01-01T05:00:00Z')));
  assert.ok(dailyOpen('D2028-03-01', Date.parse('2028-02-29T23:00:00Z')));
  // submit() refuses a closed Daily with a 400 and writes nothing; reading any valid date is still allowed
  const data = {};
  let clock = Date.parse('2026-11-18T10:00:00Z');
  const s = createScores({ get: async (k) => data[k], put: async (k, v) => { data[k] = v; } }, { now: () => clock });
  const post = (board) => s.handle('POST', '/api/score', null, { board, player: P, name: 'Jo', time: 30, stars: 3 });
  assert.equal((await post('D2026-11-19'))[0], 200);
  assert.deepEqual(await post('D2026-11-20'), [400, { error: 'daily closed' }]);
  assert.deepEqual(Object.keys(data), ['b:D2026-11-19']);
  assert.equal((await s.handle('GET', '/api/top', new URLSearchParams({ board: 'D2026-11-20' }), null))[0], 200);
  assert.deepEqual(Object.keys(data), ['b:D2026-11-19'], 'a read stores nothing');
  clock += 2 * DAY; // on the 20th the 19th is still open; on the 21st it is closed
  assert.equal((await post('D2026-11-19'))[0], 200);
  clock += DAY;
  assert.deepEqual(await post('D2026-11-19'), [400, { error: 'daily closed' }]);
});

test('C3 per-player aggregate: at most one entry per real Adventure level', async () => {
  const { createScores } = await import('../scores.js');
  const data = {};
  const s = createScores({ get: async (k) => structuredClone(data[k]), put: async (k, v) => { data[k] = structuredClone(v); } });
  for (let n = 0; n <= 150; n++) await s.submit({ board: 'L' + n, player: P, name: 'Jo', time: 20, stars: 2 });
  for (let n = 1; n <= 140; n++) await s.submit({ board: 'L' + n, player: P, name: 'Jo', time: 19, stars: 3 });
  const keys = Object.keys(data['p:' + P]);
  assert.equal(keys.length, 140);
  assert.ok(keys.every((k) => Number(k) >= 1 && Number(k) <= 140));
  assert.equal(data['b:game'][0].levels, 140);
  assert.equal(data['b:game'][0].stars, 420);
});

async function checkInputLimits(api, storedKeys) {
  const today = Date.now();
  // Daily: today ±1 is accepted; further out is a 400 that creates no board, on either adapter
  for (const d of [-1, 0, 1]) assert.equal((await api.post({ board: dayId(today + d * DAY), player: P, name: 'Jo', time: 30, stars: 3 })).status, 200, `day ${d}`);
  for (const id of [dayId(today + 3 * DAY), dayId(today - 3 * DAY), 'D2099-12-31', 'D2000-01-01']) {
    const res = await api.post({ board: id, player: P, name: 'Jo', time: 30, stars: 3 });
    assert.equal(res.status, 400, id);
    assert.deepEqual(await res.json(), { error: 'daily closed' });
    assert.ok(!(await storedKeys()).includes('b:' + id), `${id} created no board`);
    assert.equal((await api.get({ board: id })).status, 200, `reading ${id} is still allowed`);
  }
  // exact field types: no coercion, no throwing, nothing stored
  for (const body of [
    { board: 'L3', player: P, time: '30', stars: 3 }, { board: 'L3', player: P, time: 30, stars: '3' },
    { board: 'L3', player: P, time: 30, stars: 3, name: 5 }, { board: 'L3', player: P, time: 30, stars: 3, name: ['Jo'] },
    { board: 'L3', player: P, time: null, stars: 3 }, { board: 'L3', player: P, time: true, stars: 3 },
    { board: 'rush', player: P, time: 30, solved: '4' }, { board: 'rush', player: P, time: 30, solved: true },
    { board: 3, player: P, time: 30, stars: 3 }, { board: 'L3', player: [P], time: 30, stars: 3 },
    { board: 'L3', player: P, time: 30, stars: 2.5 }, { board: 'rush', player: P, time: 30, solved: 1.5 },
    [], null, 'L3', 7,
  ]) {
    const res = await api.post(JSON.stringify(body));
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.ok((await res.json()).error);
  }
  assert.ok(!(await storedKeys()).includes('b:L3'), 'no malformed score was stored');
  // body size: a declared Content-Length over the limit and an undeclared oversized body are both 413
  const { MAX_BODY_BYTES } = await import('../scores.js');
  const big = JSON.stringify({ board: 'L4', player: P, name: 'x'.repeat(MAX_BODY_BYTES), time: 30, stars: 3 });
  const declared = await api.postDeclared(big);
  assert.equal(declared.status, 413);
  assert.deepEqual(await declared.json(), { error: 'body too large' });
  // no Content-Length (chunked / a stream): the limit applies while reading
  const streamed = await api.postStream([...Array(8)].map((_, i) => big.slice(i * 1000, (i + 1) * 1000)));
  assert.equal(streamed.status, 413);
  assert.deepEqual(await streamed.json(), { error: 'body too large' });
  assert.ok(!(await storedKeys()).includes('b:L4'));
}

const streamOf = (chunks) => new ReadableStream({
  start(c) { for (const s of chunks) c.enqueue(new TextEncoder().encode(s)); c.close(); },
});

test('C3 Worker: Daily window, exact field types and body size limit', async () => {
  const api = await workerScores();
  api.postDeclared = (s) => api.post(s, { headers: { 'content-length': String(Buffer.byteLength(s)) } });
  api.postStream = (chunks) => api.post(streamOf(chunks), { duplex: 'half' });
  await checkInputLimits(api, async () => [...api.store.keys()]);
});

test('C3 Node: Daily window, exact field types and body size limit', { timeout: 30000 }, async (t) => {
  const node = await startNode(t);
  const file = join(node.dir, 'scores.json');
  node.postDeclared = (s) => node.post(s); // fetch sends Content-Length for a string body
  node.postStream = (chunks) => fetch(node.base + '/api/score', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: streamOf(chunks), duplex: 'half' });
  await checkInputLimits(node, async () => (existsSync(file) ? Object.keys(JSON.parse(readFileSync(file, 'utf8'))) : []));
});
