// Rail Quest server: serves the game and runs online multiplayer rooms over WebSocket.
//   npm install && npm start   ->   http://localhost:3000
import http from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import { extname, join, dirname, resolve, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { createRooms, MAX_FRAME_BYTES } from './rooms.js';
import { createScores, bodyReader, TOO_LARGE } from './scores.js';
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

// ---------------- leaderboards (logic in scores.js), saved to data/scores.json ----------------
// filestore.js: each submit's writes are saved atomically (temp file + fsync + rename) before it is answered;
// a corrupt file at startup is kept as scores.json.corrupt-<ms> and logged, never silently dropped.
const SCORES_FILE = process.env.SCORES_FILE || join(ROOT, 'data', 'scores.json');
const scores = createScores(createFileStore(SCORES_FILE, await loadStore(SCORES_FILE)));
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
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(close ? { Connection: 'close' } : {}) });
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
/** Throws OUTSIDE when `file` exists and its real path is outside public; a missing file is left to the caller. */
async function checkPublic(file) {
  const real = await realpath(file).catch((e) => { if (e.code === 'ENOENT') return null; throw e; });
  if (real && !inside(PUBLIC_REAL, real)) throw OUTSIDE;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    let path = decodeURIComponent(url.pathname);
    if (path.endsWith('/')) path += 'index.html';
    const file = join(PUBLIC, path);
    if (!inside(PUBLIC, file)) { res.writeHead(403).end(); return; }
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
      if (await serveModel(res, join(PUBLIC, 'models'), name)) return;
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
    const data = await readPublic(file);
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': cache });
    res.end(data);
  } catch (e) {
    if (e === OUTSIDE) { res.writeHead(403).end(); return; }
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
  }
});

// ---------------- rooms (logic in rooms.js) ----------------
const rooms = createRooms();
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
  ws.on('error', () => rooms.close(client));
  ws.on('close', () => rooms.close(client));
});

// drop dead connections
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);

server.listen(PORT, () => {
  console.log(`🚂 Rail Quest running at http://localhost:${PORT}`);
  console.log('   Friends on the same network can join at http://<this-computer-ip>:' + PORT);
});
