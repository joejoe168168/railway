// server.js as a web server: compression, ETag / 304, HEAD, methods, headers, a clean stop; and the score limits.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import WebSocket from 'ws';
import { createScores, createLimiter } from '../scores.js';
import { cleanName } from '../rooms.js';

const ROOT = new URL('..', import.meta.url).pathname;
const freePort = () => new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
async function start(t, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'rq-http-')), pub = join(dir, 'public');
  mkdirSync(join(pub, 'js'), { recursive: true });
  const js = 'export const railway = "choo choo";\n'.repeat(400);
  writeFileSync(join(pub, 'index.html'), '<!doctype html><title>Rail Quest</title>' + ' '.repeat(2000));
  writeFileSync(join(pub, 'js', 'a.js'), js);
  writeFileSync(join(pub, 'js', 'tiny.js'), 'export {};');
  writeFileSync(join(pub, 'pic.png'), Buffer.alloc(3000, 7));
  const port = await freePort();
  const p = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port), PUBLIC_DIR: pub, SCORES_FILE: join(dir, 'scores.json'), ...env }, stdio: 'pipe' });
  const exit = new Promise((r) => p.on('exit', (code, signal) => r({ code, signal })));
  t.after(async () => { p.kill('SIGKILL'); await exit; rmSync(dir, { recursive: true, force: true }); });
  await new Promise((ok, bad) => { p.stdout.once('data', ok); p.once('exit', () => bad(new Error('server did not start'))); });
  const ask = (path, { method = 'GET', headers = {}, body } = {}) => new Promise((ok, bad) => {
    const r = http.request({ port, path, method, headers, agent: false }, (res) => {
      const got = [];
      res.on('data', (d) => got.push(d));
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(got) }));
    });
    r.on('error', bad);
    r.end(body);
  });
  return { ask, js, pub, port, p, exit, dir };
}

test('text files: brotli / gzip / plain by Accept-Encoding, the right length, always revalidated', { timeout: 30000 }, async (t) => {
  const { ask, js } = await start(t);
  const br = await ask('/js/a.js', { headers: { 'Accept-Encoding': 'gzip, deflate, br' } });
  assert.equal(br.headers['content-encoding'], 'br');
  assert.equal(zlib.brotliDecompressSync(br.body).toString(), js);
  assert.ok(br.body.length < js.length / 5);
  assert.equal(Number(br.headers['content-length']), br.body.length);
  const gz = await ask('/js/a.js', { headers: { 'Accept-Encoding': 'gzip, br;q=0' } });
  assert.equal(gz.headers['content-encoding'], 'gzip');
  assert.equal(zlib.gunzipSync(gz.body).toString(), js);
  for (const enc of [undefined, 'identity', 'gzip;q=0', 'zstd']) {
    const r = await ask('/js/a.js', { headers: enc === undefined ? {} : { 'Accept-Encoding': enc } });
    assert.equal(r.headers['content-encoding'], undefined, String(enc));
    assert.equal(r.body.toString(), js);
  }
  for (const r of [br, gz]) {
    assert.equal(r.headers['cache-control'], 'no-cache');
    assert.equal(r.headers.vary, 'Accept-Encoding');
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.match(r.headers['content-type'], /^text\/javascript/);
  }
  assert.notEqual(br.headers.etag, gz.headers.etag, 'different bytes, different tags');
  for (const path of ['/js/tiny.js', '/pic.png']) assert.equal((await ask(path, { headers: { 'Accept-Encoding': 'br' } })).headers['content-encoding'], undefined);
});

test('ETag: 304 without a body while unchanged, the new file at once after a change', { timeout: 30000 }, async (t) => {
  const { ask, pub } = await start(t);
  const enc = { 'Accept-Encoding': 'br' };
  for (const path of ['/', '/js/a.js', '/pic.png']) {
    const { headers: { etag } } = await ask(path, { headers: enc });
    for (const tag of [etag, `W/${etag}`, `"x", ${etag}`, '*']) {
      const r = await ask(path, { headers: { ...enc, 'If-None-Match': tag } });
      assert.deepEqual([r.status, r.body.length, r.headers.etag], [304, 0, etag], `${path} ${tag}`);
    }
    assert.equal((await ask(path, { headers: { ...enc, 'If-None-Match': '"other"' } })).status, 200);
  }
  const { headers: { etag } } = await ask('/js/a.js', { headers: enc });
  writeFileSync(join(pub, 'js', 'a.js'), 'export const railway = "NEW";\n'.repeat(400));
  const r = await ask('/js/a.js', { headers: { ...enc, 'If-None-Match': etag } });
  assert.equal(r.status, 200);
  assert.match(zlib.brotliDecompressSync(r.body).toString(), /NEW/);
});

test('HEAD answers like GET without a body; other methods on files are 405; missing files 404', { timeout: 30000 }, async (t) => {
  const { ask } = await start(t);
  for (const path of ['/', '/js/a.js', '/pic.png']) {
    const get = await ask(path), head = await ask(path, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.body.length, 0);
    for (const h of ['content-length', 'content-type', 'etag', 'cache-control']) assert.equal(head.headers[h], get.headers[h], `${path} ${h}`);
  }
  assert.equal((await ask('/api/top?board=L1', { method: 'HEAD' })).status, 200);
  for (const method of ['POST', 'PUT', 'DELETE']) {
    const r = await ask('/js/a.js', { method, body: 'x' });
    assert.deepEqual([r.status, r.headers.allow], [405, 'GET, HEAD']);
  }
  for (const path of ['/nope.js', '/js', '/js/a.js/x', '/%00', '/%zz', '/' + 'x'.repeat(5000)]) {
    const r = await ask(path);
    assert.deepEqual([r.status, r.headers['cache-control']], [404, 'no-store'], path.slice(0, 20));
  }
});

test('many first requests at once share one compression and all get whole files', { timeout: 30000 }, async (t) => {
  const { ask, js } = await start(t);
  const all = await Promise.all(Array.from({ length: 40 }, (_, i) => ask('/js/a.js', { headers: { 'Accept-Encoding': i % 2 ? 'br' : 'gzip' } })));
  all.forEach((r, i) => assert.equal((i % 2 ? zlib.brotliDecompressSync : zlib.gunzipSync)(r.body).toString(), js));
});

test('SIGTERM: the scores being sent are saved, players get a close frame (1012), the process ends by itself', { timeout: 30000 }, async (t) => {
  const { ask, port, p, exit, dir } = await start(t);
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  await new Promise((ok) => ws.once('message', ok));
  const closed = new Promise((ok) => ws.once('close', ok));
  const body = JSON.stringify({ board: 'L1', player: 'player01', name: 'Ann', time: 12, stars: 3 });
  const post = ask('/api/score', { method: 'POST', body });
  await new Promise((r) => setTimeout(r, 30));
  p.kill('SIGTERM');
  assert.equal(await closed, 1012);
  assert.deepEqual(await exit, { code: 0, signal: null });
  assert.equal((await post).status, 200);
  assert.ok(JSON.parse(readFileSync(join(dir, 'scores.json'), 'utf8'))['b:L1']);
});

test('a port that is taken is said in plain words', { timeout: 30000 }, async (t) => {
  const { port } = await start(t);
  const p = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port), SCORES_FILE: join(tmpdir(), 'rq-none.json') }, stdio: 'pipe' });
  let err = '';
  p.stderr.on('data', (d) => { err += d; });
  assert.equal(await new Promise((r) => p.on('close', r)), 1);
  assert.match(err, /already in use/);
  assert.doesNotMatch(err, /at .*\.js:\d+/, 'no stack trace');
});

test('one address cannot grow the score store without end; ordinary players never notice', { timeout: 30000 }, async (t) => {
  const { ask, dir } = await start(t);
  const statuses = [];
  for (let i = 0; i < 160; i++) statuses.push((await ask('/api/score', { method: 'POST', body: JSON.stringify({ board: 'L1', player: `spammer${String(i).padStart(4, '0')}`, time: 5, stars: 3 }) })).status);
  assert.ok(statuses.slice(0, 120).every((s) => s === 200));
  assert.ok(statuses.includes(429));
  assert.ok(Object.keys(JSON.parse(readFileSync(join(dir, 'scores.json'), 'utf8'))).length < 162);
  let now = 0;
  const allow = createLimiter({ burst: 2, perSec: 1, now: () => now, maxKeys: 3 });
  assert.deepEqual([allow('a'), allow('a'), allow('a'), allow('b')], [true, true, false, true]);
  now = 1000;
  assert.deepEqual([allow('a'), allow('a')], [true, false]);
  for (let i = 0; i < 50; i++) allow('x' + i); // memory stays bounded; a flood of addresses does not lock anyone out
  assert.equal(allow('c'), true);
});

test('names cut at 16 characters never end in half an emoji', async () => {
  const name = 'a'.repeat(15) + '🦊';
  assert.equal(cleanName(name), 'a'.repeat(15));
  assert.equal(cleanName('a'.repeat(14) + '🦊'), 'a'.repeat(14) + '🦊');
  const data = {};
  const s = createScores({ get: async (k) => data[k], put: async (k, v) => { data[k] = v; } });
  const r = await s.submit({ board: 'A-snake', player: 'player01', name, time: 30, score: 12 });
  assert.equal(r.me.name, 'a'.repeat(15));
});

test('mini-game boards: more points first, then the quicker game, then who was first; no stars or other boards', async () => {
  const data = {};
  const s = createScores({ get: async (k) => structuredClone(data[k]), put: async (k, v) => { data[k] = v; } });
  const put = (player, score, time, more = {}) => s.submit({ board: 'A-twist', player, name: player, score, time, ...more });
  await put('player01', 10, 50);
  await put('player02', 10, 40);
  await put('player03', 11, 90, { stars: 3, solved: 200 });
  await put('player04', 10, 50);
  await put('player02', 9, 1); // worse: kept out
  assert.deepEqual((await s.top('A-twist')).top.map((e) => [e.name, e.score, e.stars, e.solved]), [['player03', 11, undefined, undefined], ['player02', 10, undefined, undefined], ['player01', 10, undefined, undefined], ['player04', 10, undefined, undefined]]);
  assert.equal((await s.top('game')).count, 0, 'not part of the Adventure ranking');
  for (const bad of [{ score: 0 }, { score: 1.5 }, { score: 1e9 }, { score: '5' }, { score: undefined }, { time: 0 }, { time: -1 }, { time: 1e6 }]) assert.ok((await put('player05', 5, 5, bad)).error, JSON.stringify(bad));
  assert.equal((await s.submit({ board: 'A-builder', player: 'player05', score: 5, time: 5 })).error, 'bad request');
});

test('behind a tunnel on this machine every visitor has their own score limit', { timeout: 30000 }, async (t) => {
  const { ask } = await start(t);
  const post = (ip) => ask('/api/score', { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip }, body: '{}' });
  const flood = await Promise.all(Array.from({ length: 200 }, () => post('203.0.113.7')));
  assert.ok(flood.some((r) => r.status === 429), 'the flooder is stopped');
  assert.equal((await post('203.0.113.8')).status, 400, 'somebody else is not (400: an empty score)');
});
