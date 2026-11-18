// server.js static files (review P2.6): containment is checked with a separator-aware relative path, and
// the real path (symlinks resolved) must still be inside public before anything is read.
// Starts server.js against a scratch public folder (PUBLIC_DIR test hook) that has a sibling "public-x",
// a file outside it, and symlinks that point in and out. Requests use raw http so the path is sent as-is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer, request } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const freePort = () => new Promise((ok, bad) => {
  const s = createServer();
  s.unref();
  s.on('error', bad);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});

/** GET with the path exactly as written (no client-side normalisation). */
const get = (port, path) => new Promise((ok, bad) => {
  const req = request({ host: '127.0.0.1', port, path, method: 'GET' }, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => ok({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
  });
  req.on('error', bad);
  req.end();
});

test('static files: siblings, encoded traversal and escaping symlinks are refused; normal files are served', { timeout: 30000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rq-static-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const pub = join(dir, 'public');
  mkdirSync(join(pub, 'js'), { recursive: true });
  mkdirSync(join(pub, 'models'), { recursive: true });
  mkdirSync(join(dir, 'public-x'));
  mkdirSync(join(dir, 'outside'));
  writeFileSync(join(pub, 'index.html'), '<p>home</p>');
  writeFileSync(join(pub, 'js', 'app.js'), 'export const ok = 1;');
  writeFileSync(join(pub, '..dots.txt'), 'a file whose name starts with two dots is still inside');
  writeFileSync(join(pub, 'models', 'm.tar.gz.part0'), 'AB');
  writeFileSync(join(pub, 'models', 'm.tar.gz.part1'), 'CD');
  writeFileSync(join(dir, 'public-x', 'secret.txt'), 'SIBLING-SECRET');
  writeFileSync(join(dir, 'outside', 'secret.txt'), 'OUTSIDE-SECRET');
  writeFileSync(join(dir, 'outside', 'evil.tar.gz.part0'), 'OUTSIDE-PART');
  symlinkSync(join(dir, 'outside', 'secret.txt'), join(pub, 'leak.txt'));        // file link out
  symlinkSync(join(dir, 'outside'), join(pub, 'outdir'));                         // directory link out
  symlinkSync(join(dir, 'public-x'), join(pub, 'sib'));                           // link to the sibling
  symlinkSync(join(pub, 'js', 'app.js'), join(pub, 'alias.js'));                 // link that stays inside
  symlinkSync(join(dir, 'outside', 'evil.tar.gz.part0'), join(pub, 'models', 'evil.tar.gz.part0')); // model part out

  const port = await freePort();
  const server = spawn(process.execPath, ['server.js'], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, PORT: String(port), PUBLIC_DIR: pub, SCORES_FILE: join(dir, 'scores.json') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const kill = () => { if (server.exitCode === null && !server.signalCode) server.kill(); };
  t.after(kill);
  process.once('exit', kill);
  await new Promise((ok, bad) => {
    server.stdout.on('data', (d) => String(d).includes('running') && ok());
    server.on('exit', (code) => bad(new Error(`server exited ${code}`)));
  });

  const refused = (r) => r.status === 403 || r.status === 404;
  const noSecret = (r) => !/SECRET|OUTSIDE-PART/.test(r.body);

  // normal files are still served
  assert.deepEqual(await get(port, '/'), { status: 200, body: '<p>home</p>' });
  assert.equal((await get(port, '/js/app.js')).body, 'export const ok = 1;');
  assert.equal((await get(port, '/%2e%2edots.txt')).status, 200, 'a "..name" file inside public is not mistaken for a parent');
  assert.equal((await get(port, '/alias.js')).body, 'export const ok = 1;', 'a symlink that stays inside public is fine');
  assert.equal((await get(port, '/models/m.tar.gz')).body, 'ABCD', 'model parts are still joined');
  assert.equal((await get(port, '/missing.js')).status, 404);

  // the sibling "public-x": the old startsWith(PUBLIC) check let the encoded form through
  for (const path of [
    '/../public-x/secret.txt',
    '/%2e%2e/public-x/secret.txt',
    '/%2e%2e%2fpublic-x%2fsecret.txt',
    '/..%2fpublic-x%2fsecret.txt',
    '/js/..%2f..%2fpublic-x%2fsecret.txt',
    '/%2E%2E%2Foutside%2Fsecret.txt',
    '/..%2f..%2f..%2f..%2f..%2fetc%2fpasswd',
  ]) {
    const r = await get(port, path);
    assert.ok(refused(r) && noSecret(r), `${path} → ${r.status} ${r.body.slice(0, 40)}`);
  }
  assert.equal((await get(port, '/%2e%2e%2fpublic-x%2fsecret.txt')).status, 403, 'lexical escape is a 403');

  // symlinks whose real target is outside public
  for (const path of ['/leak.txt', '/outdir/secret.txt', '/sib/secret.txt', '/models/evil.tar.gz']) {
    const r = await get(port, path);
    assert.equal(r.status, 403, `${path} → ${r.status}`);
    assert.ok(noSecret(r));
  }
  // the outside files really exist (so the 403s above are the containment check, not a missing file)
  assert.equal(readFileSync(join(dir, 'outside', 'secret.txt'), 'utf8'), 'OUTSIDE-SECRET');
});
