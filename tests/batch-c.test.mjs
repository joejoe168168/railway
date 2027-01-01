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
  for (const n of [100, 120, 170]) {
    const res = await api.post({ board: 'L' + n, player: P, name: 'Jo', time: 30 + n / 10, stars: 3 });
    assert.equal(res.status, 200, 'POST L' + n);
    assert.equal((await res.json()).me.rank, 1);
    const top = await api.get({ board: 'L' + n, player: P });
    assert.equal(top.status, 200, 'GET L' + n);
    assert.equal((await top.json()).top[0].name, 'Jo');
  }
  // the whole-game aggregate includes levels 100..170
  const game = await api.get({ player: P });
  assert.equal(game.status, 200);
  const me = (await game.json()).me;
  assert.equal(me.levels, 3);
  assert.equal(me.stars, 9);
  for (const board of ['L171', 'L0', 'L999', 'L1000', 'L01']) {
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

test('C1 Worker: L100–L170 accepted and reach the whole-game board; L0/L171 rejected; bad board GET is 400', async () => {
  await checkLevelBoards(await workerScores());
});

test('C1 Node: L100–L170 accepted and reach the whole-game board; L0/L171 rejected; bad board GET is 400', { timeout: 30000 }, async (t) => {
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
  for (let n = 1; n <= 170; n++) await s.submit({ board: 'L' + n, player: P, name: 'Jo', time: 19, stars: 3 });
  const keys = Object.keys(data['p:' + P]);
  assert.equal(keys.length, 170);
  assert.ok(keys.every((k) => Number(k) >= 1 && Number(k) <= 170));
  assert.equal(data['b:game'][0].levels, 170);
  assert.equal(data['b:game'][0].stars, 510);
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

// ---------------------------------------------------------------- C4 (review P2.16)

const IMMUTABLE = 'public, max-age=31536000, immutable';
const partBytes = (i, n) => Buffer.alloc(n, 65 + i); // part i is n bytes of 'A' + i
const FAKE = { 'fake.tar.gz': [5, 7, 3] };

test('C4 manifest: matches the part files in public/models exactly', async () => {
  const { MODEL_PARTS } = await import('../models.js');
  const dir = new URL('../public/models/', import.meta.url);
  const files = readdirSync(dir).filter((n) => /\.part\d+$/.test(n));
  const listed = [];
  for (const [name, sizes] of Object.entries(MODEL_PARTS)) {
    assert.ok(sizes.length >= 1, name);
    sizes.forEach((size, i) => {
      listed.push(`${name}.part${i}`);
      assert.equal(statSync(new URL(`${name}.part${i}`, dir)).size, size, `${name}.part${i}`);
    });
  }
  assert.deepEqual(files.sort(), listed.sort(), 'every part file is in the manifest and vice versa');
});

/** A fake env.ASSETS: parts[i] is a Buffer (served), null (404); `noLength` drops Content-Length. */
function fakeAssets(parts, { noLength = false } = {}) {
  return {
    fetched: [],
    async fetch(u) {
      const url = new URL(u);
      this.fetched.push(url.pathname + url.search);
      const m = /\.part(\d+)$/.exec(url.pathname);
      const body = m ? parts[Number(m[1])] : null;
      if (!body) return new Response('Not found', { status: 404 });
      const headers = noLength ? {} : { 'Content-Length': String(body.length) };
      return new Response(new Blob([body]).stream(), { headers });
    },
  };
}

test('C4 Worker joinParts: complete archive with the manifest length; missing / wrong-size part → 503 no-store', async () => {
  const { joinParts } = await import('../models.js');
  const url = new URL('http://x/models/fake.tar.gz?v=3');
  const good = FAKE['fake.tar.gz'].map((n, i) => partBytes(i, n));
  // complete
  const ok = await joinParts(fakeAssets(good), url, FAKE);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('Content-Length'), '15');
  assert.equal(ok.headers.get('Cache-Control'), IMMUTABLE);
  assert.deepEqual(Buffer.from(await ok.arrayBuffer()), Buffer.concat(good));
  // complete, parts without Content-Length: bytes are counted while streaming
  const counted = await joinParts(fakeAssets(good, { noLength: true }), url, FAKE);
  assert.deepEqual(Buffer.from(await counted.arrayBuffer()), Buffer.concat(good));
  // a missing middle or last part (the old code stopped there and served the rest as the whole archive)
  for (const missing of [1, 2]) {
    const parts = good.slice();
    parts[missing] = null;
    const res = await joinParts(fakeAssets(parts), url, FAKE);
    assert.equal(res.status, 503, `part ${missing} missing`);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
  }
  // a part whose declared length is wrong
  const short = good.slice();
  short[1] = partBytes(1, 6);
  const wrong = await joinParts(fakeAssets(short), url, FAKE);
  assert.equal(wrong.status, 503);
  assert.equal(wrong.headers.get('Cache-Control'), 'no-store');
  // a short / long part with no declared length: the download fails instead of ending short or long
  for (const n of [6, 8]) {
    const parts = good.slice();
    parts[1] = partBytes(1, n);
    const res = await joinParts(fakeAssets(parts, { noLength: true }), url, FAKE);
    await assert.rejects(res.arrayBuffer(), `part 1 of ${n} bytes`);
  }
  // not in the manifest
  const unknown = await joinParts(fakeAssets(good), new URL('http://x/models/other.tar.gz'), FAKE);
  assert.equal(unknown.status, 404);
  assert.notEqual(unknown.headers.get('Cache-Control'), IMMUTABLE);
});

test('C4 Worker fetch: /models/en-cmd.tar.gz with a missing part is a 503 that is not cached', async () => {
  const { default: worker } = await loadWorker();
  const { MODEL_PARTS } = await import('../models.js');
  const sizes = MODEL_PARTS['en-cmd.tar.gz'];
  const ASSETS = fakeAssets([partBytes(0, sizes[0]), null]);
  const res = await worker.fetch(new Request('http://x/models/en-cmd.tar.gz?v=1'), { ASSETS });
  assert.equal(res.status, 503);
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(ASSETS.fetched, ['/models/en-cmd.tar.gz.part0', '/models/en-cmd.tar.gz.part1'], 'parts are fetched without the ?v= query');
});

test('C4 Node serveModel: streams the complete archive; missing / short / long part → logged 503 no-store', async (t) => {
  const http = await import('node:http');
  const { serveModel } = await import('../models-node.js');
  const dir = mkdtempSync(join(tmpdir(), 'rq-batchc-models-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const errors = [];
  const server = http.createServer(async (req, res) => {
    if (!(await serveModel(res, dir, req.url.slice(1), FAKE, { error: (m) => errors.push(m) }))) res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(0, r));
  t.after(() => server.close());
  const get = (name) => fetch(`http://localhost:${server.address().port}/${name}`);
  const good = FAKE['fake.tar.gz'].map((n, i) => partBytes(i, n));
  const write = (parts) => {
    for (let i = 0; i < 4; i++) rmSync(join(dir, `fake.tar.gz.part${i}`), { force: true });
    parts.forEach((b, i) => b && writeFileSync(join(dir, `fake.tar.gz.part${i}`), b));
  };
  write(good);
  const ok = await get('fake.tar.gz');
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('content-length'), '15');
  assert.equal(ok.headers.get('cache-control'), IMMUTABLE);
  assert.deepEqual(Buffer.from(await ok.arrayBuffer()), Buffer.concat(good));
  const cases = [
    [[good[0], null, good[2]], /part 1 is missing/],
    [[good[0], good[1], null], /part 2 is missing/],
    [[good[0], partBytes(1, 6), good[2]], /part 1 is 6 bytes, expected 7/],
    [[good[0], partBytes(1, 8), good[2]], /part 1 is 8 bytes, expected 7/],
  ];
  for (const [parts, why] of cases) {
    write(parts);
    errors.length = 0;
    const res = await get('fake.tar.gz');
    assert.equal(res.status, 503, String(why));
    assert.equal(res.headers.get('cache-control'), 'no-store');
    await res.arrayBuffer();
    assert.match(errors.join('\n'), why);
  }
  assert.equal((await get('other.tar.gz')).status, 404, 'not in the manifest: left to the caller');
});

test('C4 Node server: the real en-cmd archive is served whole with the manifest length', { timeout: 60000 }, async (t) => {
  const { MODEL_PARTS } = await import('../models.js');
  const sizes = MODEL_PARTS['en-cmd.tar.gz'];
  const node = await startNode(t);
  const res = await fetch(node.base + '/models/en-cmd.tar.gz?v=1');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), IMMUTABLE);
  const total = sizes.reduce((a, b) => a + b, 0);
  assert.equal(res.headers.get('content-length'), String(total));
  const body = Buffer.from(await res.arrayBuffer());
  assert.equal(body.length, total);
  const part1 = readFileSync(new URL('../public/models/en-cmd.tar.gz.part1', import.meta.url));
  assert.ok(body.subarray(sizes[0]).equals(part1), 'the parts are joined in order');
  assert.equal(body[0], 0x1f, 'gzip magic');
  assert.equal(body[1], 0x8b);
});

// ---------------------------------------------------------------- C5 (review P1.1)

// Wrong-shape envelopes (valid JSON): dropped before handle(), no answer, no state change.
const BAD_ENVELOPES = ['null', '5', '-1e999', 'true', '"join"', '[]', '[{"t":"create"}]', '{}', '{"t":5}', '{"t":null}', '{"t":{}}', '{"t":["join"]}',
  '{"t":"nope"}', '{"t":"__proto__"}', '{"t":"toString"}', '{"t":"constructor"}', '{"__proto__":{"t":"create","v":99}}'];

/**
 * Wrong-typed fields inside known commands, each with the answer the handler must give: a throw inside
 * handle() (swallowed by frame()) would leave no answer, so each of these proves the command ran through.
 */
function badFieldCases(V, code) {
  return [
    // join: code of the wrong type → "Room not found" carrying the request id; never joins `code`
    [`{"t":"join","v":${V},"req":3,"code":{}}`, (m) => m.t === 'error' && m.req === 3 && /Room not found/.test(m.msg)],
    [`{"t":"join","v":${V},"req":4,"code":["${code}"]}`, (m) => m.t === 'error' && m.req === 4],
    [`{"t":"join","v":${V},"req":5,"code":{"toUpperCase":1}}`, (m) => m.t === 'error' && m.req === 5],
    [`{"t":"join","v":${V},"req":6,"code":5}`, (m) => m.t === 'error' && m.req === 6],
    // join / create with a version of the wrong type → the update prompt
    [`{"t":"join","v":"${V}","req":7,"code":"${code}"}`, (m) => m.t === 'error' && m.code === 'update' && m.req === 7],
    [`{"t":"create","v":{},"req":8}`, (m) => m.t === 'error' && m.code === 'update' && m.req === 8],
    // ping with a non-number stamp → pong with c: null
    ['{"t":"ping","c":{}}', (m) => m.t === 'pong' && m.c === null],
    ['{"t":"ping","c":"12"}', (m) => m.t === 'pong' && m.c === null],
    // run / arrived outside a room → rejected, with junk ids normalised to null
    ['{"t":"run","roundId":{},"attempt":"1","choices":{"length":1}}', (m) => m.t === 'rejected' && m.what === 'run' && m.roundId === null && m.attempt === null],
    ['{"t":"arrived","roundId":[],"attempt":{}}', (m) => m.t === 'rejected' && m.what === 'arrived' && m.roundId === null && m.attempt === null],
  ];
}
// Commands that need a room the sender is not in: ignored, no answer.
const ROOMLESS = ['{"t":"settings","pick":5,"rounds":"5","difficulty":{}}', '{"t":"start"}', '{"t":"next"}', '{"t":"lobby"}',
  '{"t":"progress","filled":{},"status":[]}', '{"t":"profile","name":5,"avatar":{}}', '{"t":"leave","code":{}}'];

test('C5 shared handler: wrong-shape and wrong-typed messages are answered or ignored, other rooms untouched', async () => {
  const { createRooms, PROTOCOL_VERSION: V } = await import('../rooms.js');
  let t = 1_000_000;
  const rooms = createRooms({ now: () => t });
  const mk = () => {
    const inbox = [], closed = [];
    const c = rooms.open({ send: (s) => inbox.push(JSON.parse(s)), close: (code) => closed.push(code) });
    return { c, inbox, closed, say: (raw) => rooms.frame(c, typeof raw === 'string' ? raw : JSON.stringify(raw)) };
  };
  const host = mk(), guest = mk();
  host.say({ t: 'create', v: V, name: 'Ann', avatar: 'owl' });
  const code = host.inbox.at(-1).code;
  guest.say({ t: 'join', v: V, code, name: 'Bob' });
  host.say({ t: 'settings', rounds: 3, pick: { type: 'level', level: 120 } });
  const snapshot = () => JSON.stringify([...rooms._rooms.values()].map((r) => ({ code: r.code, state: r.state, rounds: r.rounds, pick: r.pick, players: r.players.map((p) => [p.id, p.name, p.avatar, p.score]) })));
  const before = snapshot();
  const hostSeen = host.inbox.length;

  const send = (raw) => { t += 1000; const x = mk(); x.say(raw); return x; }; // a fresh socket (and full bucket) per message
  for (const raw of [...BAD_ENVELOPES, ...ROOMLESS]) {
    const x = send(raw);
    assert.deepEqual(x.inbox.filter((m) => m.t !== 'hello'), [], raw);
    assert.deepEqual(x.closed, [], raw);
  }
  for (const [raw, expected] of badFieldCases(V, code)) {
    const x = send(raw);
    const got = x.inbox.filter((m) => m.t !== 'hello');
    assert.equal(got.length, 1, raw);
    assert.ok(expected(got[0]), `${raw} → ${JSON.stringify(got[0])}`);
  }
  // junk fields on a valid create are cleaned, not thrown on: a new room with defaults
  const junk = send(`{"t":"create","v":${V},"req":9,"name":{"toString":1},"avatar":[1],"code":{}}`);
  const made = junk.inbox.find((m) => m.t === 'room');
  assert.equal(made.req, 9);
  assert.deepEqual([made.players[0].name, made.players[0].avatar], ['Player', null]);
  // inside the room, wrong-typed settings / progress / profile change nothing
  junk.say('{"t":"settings","rounds":"5","superSec":"3","difficulty":["hard"],"pick":{"type":"level","level":"7"}}');
  assert.deepEqual([junk.inbox.at(-1).rounds, junk.inbox.at(-1).pick], [5, { type: 'random' }]);
  junk.say('{"t":"profile","name":{},"avatar":5}');
  assert.deepEqual([junk.inbox.at(-1).players[0].name, junk.inbox.at(-1).players[0].avatar], ['Player', null]);
  junk.say('{"t":"leave"}');
  // the other room never heard a thing and is exactly as it was
  assert.equal(snapshot(), before);
  assert.equal(host.inbox.length, hostSeen);
  host.say({ t: 'ping', c: 1 });
  assert.deepEqual([host.inbox.at(-1).t, host.inbox.at(-1).c], ['pong', 1]);
});

test('C5 Node server: wrong-shape messages from one socket; the server keeps serving other rooms', { timeout: 30000 }, async (t) => {
  const { default: WebSocket } = await import('ws');
  const { PROTOCOL_VERSION: V } = await import('../rooms.js');
  const node = await startNode(t);
  const open = () => new Promise((ok, bad) => {
    const w = new WebSocket(`ws://localhost:${node.port}/ws`);
    const inbox = [];
    let wake = () => {};
    w.on('message', (d) => { inbox.push(JSON.parse(d)); wake(); });
    w.on('error', bad);
    const next = (pred, ms = 2000) => new Promise((done, fail) => {
      const timer = setTimeout(() => fail(new Error('no matching message')), ms);
      const check = () => { const m = inbox.find(pred); if (m) { clearTimeout(timer); wake = () => {}; inbox.splice(inbox.indexOf(m), 1); done(m); } };
      wake = check;
      check();
    });
    w.on('open', () => ok({ w, inbox, next, send: (m) => w.send(typeof m === 'string' ? m : JSON.stringify(m)) }));
  });
  const host = await open();
  host.send({ t: 'create', v: V, name: 'Ann' });
  const code = (await host.next((m) => m.t === 'room')).code;
  // one socket per few messages keeps each inside the flood budget
  const all = [...BAD_ENVELOPES, ...ROOMLESS, ...badFieldCases(V, code).map(([raw]) => raw)];
  for (let i = 0; i < all.length; i += 8) {
    const x = await open();
    for (const raw of all.slice(i, i + 8)) x.send(raw);
    x.send({ t: 'ping', c: i });
    assert.equal((await x.next((m) => m.t === 'pong' && m.c === i)).c, i, 'the sender itself is still served');
    x.w.close();
  }
  // the junk join answers arrived in order with their request ids
  const answers = await open();
  for (const [raw, expected] of badFieldCases(V, code)) {
    answers.send(raw);
    const m = await answers.next((x) => x.t !== 'hello');
    assert.ok(expected(m), `${raw} → ${JSON.stringify(m)}`);
  }
  // the process is alive and the other room still works
  assert.equal(node.proc.exitCode, null);
  const guest = await open();
  guest.send({ t: 'join', v: V, code, name: 'Bob' });
  assert.deepEqual((await guest.next((m) => m.t === 'room')).players.map((p) => p.name), ['Ann', 'Bob']);
  host.send({ t: 'settings', rounds: 3 });
  assert.equal((await guest.next((m) => m.t === 'room' && m.rounds === 3)).rounds, 3);
  assert.equal((await fetch(node.base + '/api/top')).status, 200, 'HTTP is still served too');
  for (const s of [host, guest, answers]) s.w.close();
});
