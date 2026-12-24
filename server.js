// Rail Quest server: serves the game and runs online multiplayer rooms over WebSocket.
//   npm install && npm start   ->   http://localhost:3000
import http from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { extname, join, dirname, resolve, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { createRooms, MAX_FRAME_BYTES } from './rooms.js';
import { createScores, bodyReader, createLimiter, TOO_LARGE, TOO_MANY } from './scores.js';
import { createFileStore, loadStore, serial } from './filestore.js';
import { MODEL_CACHE, modelParts } from './models.js';
import { serveModel } from './models-node.js';

const PORT = Number(process.env.PORT) || 3000;
const ROOT = dirname(fileURLToPath(import.meta.url));
// PUBLIC_DIR is only a test hook (tests/static-path.test.mjs serves a scratch folder); the game uses ./public.
const PUBLIC = resolve(process.env.PUBLIC_DIR || join(ROOT, 'public'));
const PUBLIC_REAL = await realpath(PUBLIC).catch(() => PUBLIC);
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm',
};

/** On every answer (public/_headers says the same for Cloudflare's static files). */
const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), geolocation=(), microphone=(self)',
};

// ---------------- leaderboards (logic in scores.js), saved to data/scores.json ----------------
// filestore.js: each submit's writes are saved atomically (temp file + fsync + rename) before it is answered;
// a corrupt file at startup is kept as scores.json.corrupt-<ms> and logged, never silently dropped.
const SCORES_FILE = process.env.SCORES_FILE || join(ROOT, 'data', 'scores.json');
const scores = createScores(createFileStore(SCORES_FILE, await loadStore(SCORES_FILE)));
const submits = createLimiter();
/**
 * Who is asking. Behind a tunnel or proxy on this machine (cloudflared, nginx) every visitor comes from loopback;
 * the proxy names the real one. Those headers are believed only from loopback: anybody else could make them up.
 */
function addressOf(req) {
  const at = req.socket.remoteAddress || '';
  if (!/^(::1|(::ffff:)?127\.)/.test(at)) return at;
  return String(req.headers['cf-connecting-ip'] || String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || at).slice(0, 64);
}
// One submit at a time: a submit reads boards, then saves; another submit's read in between would miss it.
const oneAtATime = serial();
/**
 * A POST body, read with the shared byte limit (scores.js bodyReader, the same rules as worker.js): raw
 * bytes are collected and decoded once, and reading stops as soon as the body is over MAX_BODY_BYTES.
 */
function readBody(req) {
  const body = bodyReader();
  if (!body.declare(req.headers['content-length'])) { req.resume(); return Promise.resolve(body); }
  return new Promise((resolve, reject) => {
    // past the limit the rest is drained unread (add() refuses it), and the answer goes out at once
    req.on('data', (chunk) => { if (!body.add(chunk)) resolve(body); });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

/** /api/*: always a JSON answer. Malformed bodies and fields are 400 (scores.js); oversized bodies 413; anything unexpected is 500. */
async function api(req, res, url) {
  let status = 500, json = { error: 'server error' }, close = false;
  try {
    let body = null, over = false;
    if (req.method === 'POST' && !submits(addressOf(req))) {
      req.resume();
      res.writeHead(TOO_MANY[0], { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Retry-After': '5', Connection: 'close', ...SECURITY }).end(JSON.stringify(TOO_MANY[1]));
      return;
    }
    if (req.method === 'POST') {
      const read = await readBody(req);
      over = read.over;
      body = read.json(); // null (not JSON, or not UTF-8) → 400 below
    }
    if (over) { [status, json] = TOO_LARGE; close = true; }
    else if (req.method === 'POST') [status, json] = await oneAtATime(() => scores.handle(req.method, url.pathname, url.searchParams, body));
    else [status, json] = await scores.handle(req.method, url.pathname, url.searchParams, body);
  } catch (e) {
    // keep the JSON 500; a failed save lands here (the score was not stored and is not acknowledged)
    console.error(`[api] ${req.method} ${url.pathname} failed:`, e?.message || e);
  }
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SECURITY, ...(close ? { Connection: 'close' } : {}) });
  res.end(JSON.stringify(json));
}

/**
 * True when `p` is `root` itself or below it. path.relative is separator-aware, so a sibling such as
 * "public-x" (which a plain startsWith(PUBLIC) let through) comes out as "../public-x" and is refused.
 */
function inside(root, p) {
  const rel = relative(root, p);
  return !isAbsolute(rel) && rel.split(sep)[0] !== '..';
}
const OUTSIDE = Object.assign(new Error('outside public'), { code: 'OUTSIDE' });
/**
 * Read a file under public, following a symlink only when its real target is still inside public.
 * Throws OUTSIDE (→ 403) for an escaping symlink; a missing file throws ENOENT as before (→ 404).
 */
async function readPublic(file) {
  const real = await realpath(file);
  if (!inside(PUBLIC_REAL, real)) throw OUTSIDE;
  return readFile(real);
}

// ---------------- text files: compressed once, kept in memory, revalidated by ETag ----------------
// The page still asks for every file each time (Cache-Control: no-cache, so an update shows at once), but an
// unchanged file is answered 304, and a changed one goes out compressed (three.js: 2 MB -> about 0.4 MB).
const TEXT = new Set(['.html', '.js', '.css', '.json', '.svg', '.webmanifest']);
const MAX_TEXT = 8 << 20; // larger files are streamed out as they are
const MAX_KEPT = 48 << 20; // all file bodies kept in memory together (public's text files need about 12 MB)
const MIN_PACK = 1024; // smaller bodies gain nothing
const kept = new Map(); // real path -> { stamp, body, tag, packed: { br?, gzip? } (promises), size }; oldest use first
let keptBytes = 0;
const PACKERS = {
  br: (body) => promisify(zlib.brotliCompress)(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 6, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: body.length } }),
  gzip: (body) => promisify(zlib.gzip)(body),
};
function forget(real) {
  const f = kept.get(real);
  if (f && kept.delete(real)) keptBytes -= f.size;
}
/** The file at `real` (inside public, checked by the caller) from memory, or read again when it changed on disk. */
async function textFile(real, info) {
  const stamp = `${info.mtimeMs}-${info.ctimeMs}-${info.size}`;
  const old = kept.get(real);
  if (old?.stamp === stamp) { kept.delete(real); kept.set(real, old); return old; }
  const body = await readFile(real);
  const f = { stamp, body, tag: createHash('sha1').update(body).digest('base64url'), packed: {}, size: body.length };
  forget(real);
  kept.set(real, f);
  keptBytes += f.size;
  for (const k of kept.keys()) { if (keptBytes <= MAX_KEPT || k === real) break; forget(k); }
  return f;
}
/** `f` compressed as `how` (once; requests that arrive meanwhile share the work). */
function packed(real, f, how) {
  return f.packed[how] ||= PACKERS[how](f.body).then((buf) => {
    if (kept.get(real) === f) { f.size += buf.length; keptBytes += buf.length; }
    return buf;
  });
}
/** The best encoding the client takes ('br', 'gzip' or null), by its Accept-Encoding (q=0 refuses one). */
function encodingFor(header) {
  const q = new Map();
  for (const part of String(header || '').toLowerCase().split(',')) {
    const [name, ...params] = part.split(';').map((s) => s.trim());
    const w = params.find((s) => s.startsWith('q='));
    if (name) q.set(name, w ? Number(w.slice(2)) || 0 : 1);
  }
  const ok = (name) => (q.get(name) ?? q.get('*') ?? 0) > 0;
  return ok('br') ? 'br' : ok('gzip') ? 'gzip' : null;
}
/** Does If-None-Match name this content? The tag differs by encoding; any of them means the page has these bytes. */
const sameTag = (header, tag) => String(header || '').split(',').some((s) => {
  const v = s.trim().replace(/^W\//, '');
  return v === '*' || v === `"${tag}"` || v === `"${tag}-br"` || v === `"${tag}-gzip"`;
});

/** A static file under public. Missing: throws ENOENT and friends (404). */
async function serveFile(req, res, file, cache) {
  const real = await realpath(file);
  if (!inside(PUBLIC_REAL, real)) throw OUTSIDE;
  const ext = extname(file);
  const head = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': cache, ...SECURITY };
  const info = await stat(real);
  if (!info.isFile()) throw Object.assign(new Error('not a file'), { code: 'EISDIR' });
  if (!TEXT.has(ext) || info.size > MAX_TEXT) {
    // pictures, wasm, model parts: compressed already. The tag comes from the file's date and size, not its bytes.
    const tag = `${info.size.toString(36)}-${Math.floor(info.mtimeMs).toString(36)}`;
    head.ETag = `"${tag}"`;
    if (sameTag(req.headers['if-none-match'], tag)) { res.writeHead(304, head).end(); return; }
    if (req.method === 'HEAD') { res.writeHead(200, { ...head, 'Content-Length': info.size }).end(); return; }
    const data = await readFile(real);
    res.writeHead(200, { ...head, 'Content-Length': data.length }).end(data);
    return;
  }
  const f = await textFile(real, info);
  const how = f.body.length >= MIN_PACK ? encodingFor(req.headers['accept-encoding']) : null;
  head.Vary = 'Accept-Encoding';
  head.ETag = `"${f.tag}${how ? '-' + how : ''}"`;
  if (sameTag(req.headers['if-none-match'], f.tag)) { res.writeHead(304, head).end(); return; }
  const data = how ? await packed(real, f, how) : f.body;
  res.writeHead(200, { ...head, 'Content-Length': data.length, ...(how ? { 'Content-Encoding': how } : {}) });
  res.end(req.method === 'HEAD' ? undefined : data);
}
const MISSING = new Set(['ENOENT', 'ENOTDIR', 'EISDIR', 'ENAMETOOLONG', 'ERR_INVALID_ARG_VALUE', 'ERR_INVALID_URL']);
/** Throws OUTSIDE when `file` exists and its real path is outside public; a missing file is left to the caller. */
async function checkPublic(file) {
  const real = await realpath(file).catch((e) => { if (e.code === 'ENOENT') return null; throw e; });
  if (real && !inside(PUBLIC_REAL, real)) throw OUTSIDE;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      req.resume();
      res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain', ...SECURITY }).end('Method not allowed');
      return;
    }
    let path = decodeURIComponent(url.pathname);
    if (path.endsWith('/')) path += 'index.html';
    const file = join(PUBLIC, path);
    if (!inside(PUBLIC, file)) { res.writeHead(403, SECURITY).end(); return; }
    // Voice models are stored as <25 MB parts (Cloudflare's file limit) and joined here, streamed, only when
    // every part in the models.js manifest is present at its exact size (else 503 no-store; models-node.js).
    // Long immutable cache matches worker.js. Clients put ?v= on the URL to bust it.
    const model = path.startsWith('/models/');
    const cache = model ? MODEL_CACHE : 'no-cache';
    const sizes = model ? modelParts(path.slice('/models/'.length)) : null;
    if (sizes) {
      // manifest archive: every part's real path must stay inside public (symlink containment) before streaming
      const name = path.slice('/models/'.length);
      await Promise.all(sizes.map((_, i) => checkPublic(join(PUBLIC, 'models', `${name}.part${i}`))));
      if (await serveModel(res, join(PUBLIC, 'models'), name, undefined, undefined, req.method === 'HEAD')) return;
    }
    if (file.endsWith('.tar.gz')) {
      // an archive outside the manifest: its parts (each contained in public) are joined as before
      const parts = [];
      for (let i = 0; ; i++) {
        try { parts.push(await readPublic(`${file}.part${i}`)); } catch (e) { if (e === OUTSIDE) throw e; break; }
      }
      if (parts.length) {
        const data = Buffer.concat(parts);
        res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Length': data.length, 'Cache-Control': cache });
        res.end(data);
        return;
      }
    }
    await serveFile(req, res, file, cache);
  } catch (e) {
    if (res.headersSent) { res.destroy(); return; }
    if (e === OUTSIDE) { res.writeHead(403, SECURITY).end(); return; }
    // only a file that is not there is a 404: a server in trouble (too many open files ...) must not say so,
    // or a page would take a missing module for the truth
    const missing = MISSING.has(e?.code) || e instanceof URIError;
    if (!missing) console.error(`[static] ${req.method} ${req.url} failed:`, e?.message || e);
    res.writeHead(missing ? 404 : 500, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store', ...SECURITY }).end(missing ? 'Not found' : 'Server error');
  }
});

// ---------------- rooms (logic in rooms.js) ----------------
const rooms = createRooms({ token: () => randomBytes(16).toString('hex') });
// maxPayload: ws itself closes the socket with 1009 on frames over MAX_FRAME_BYTES, text or binary, before
// it looks at the opcode. rooms.frame() applies the same precedence for the Worker (size → 1009, then
// binary → 1003). Every other frame goes to rooms.frame(), which charges it to the sender's budget, closes
// on binary (1003) and answers text over MAX_MESSAGE_CHARS with "Message too large.".
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_FRAME_BYTES });
wss.on('connection', (ws) => {
  const client = rooms.open(ws);
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (raw, isBinary) => {
    // A bad frame must never throw out of the socket callback (that would crash the server).
    try { rooms.frame(client, isBinary ? raw : String(raw)); } catch { /* ignore */ }
  });
  // a broken connection keeps the player's seat for a while (1006); one that ws closed for breaking the protocol
  // (WS_ERR_*: a frame too big, bad UTF-8 ...) does not
  ws.on('error', (e) => rooms.close(client, String(e?.code).startsWith('WS_ERR') ? undefined : 1006));
  ws.on('close', (code) => rooms.close(client, code));
});

// Drop dead connections (a phone that went to sleep or lost its network without a word) after 15 to 30 s; the
// player's seat then waits for them (rooms.js).
const beat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 15000);

// ---------------- start and stop ----------------
wss.on('error', () => {}); // ws passes the HTTP server's errors on; they are handled here:
server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Stop the other program, or pick another port: PORT=3001 npm start` : e);
  process.exit(1);
});
/** Ctrl+C or a hosting restart: finish the scores being saved, tell the players, then go. */
let stopping = false;
function stop() {
  if (stopping) process.exit(0); // asked twice: now
  stopping = true;
  clearInterval(beat);
  setTimeout(() => process.exit(0), 5000).unref();
  server.close(() => process.exit(0));
  for (const ws of wss.clients) ws.close(1012, 'server restarting');
  oneAtATime(() => {}).then(() => setTimeout(() => { for (const ws of wss.clients) ws.terminate(); server.closeAllConnections?.(); }, 300));
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);

server.listen(PORT, () => {
  console.log(`🚂 Rail Quest running at http://localhost:${PORT}`);
  console.log('   Friends on the same network can join at http://<this-computer-ip>:' + PORT);
});
