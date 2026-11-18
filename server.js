// Rail Quest server: serves the game and runs online multiplayer rooms over WebSocket.
//   npm install && npm start   ->   http://localhost:3000
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { createRooms, MAX_FRAME_BYTES } from './rooms.js';
import { createScores, bodyReader, TOO_LARGE } from './scores.js';
import { createFileStore, loadStore, serial } from './filestore.js';

const PORT = Number(process.env.PORT) || 3000;
const ROOT = dirname(fileURLToPath(import.meta.url));
const PUBLIC = join(ROOT, 'public');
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

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    let path = decodeURIComponent(url.pathname);
    if (path.endsWith('/')) path += 'index.html';
    const file = normalize(join(PUBLIC, path));
    if (!file.startsWith(PUBLIC)) { res.writeHead(403).end(); return; }
    // Voice models are stored as <25 MB parts (Cloudflare's file limit) and joined here.
    // Long immutable cache matches worker.js. Clients put ?v= on the URL to bust it.
    const model = path.startsWith('/models/');
    const cache = model ? 'public, max-age=31536000, immutable' : 'no-cache';
    if (file.endsWith('.tar.gz')) {
      const parts = [];
      for (let i = 0; ; i++) { try { parts.push(await readFile(`${file}.part${i}`)); } catch { break; } }
      if (parts.length) {
        const data = Buffer.concat(parts);
        res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Length': data.length, 'Cache-Control': cache });
        res.end(data);
        return;
      }
    }
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': cache });
    res.end(data);
  } catch {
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
