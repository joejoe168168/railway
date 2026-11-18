// Rail Quest server: serves the game and runs online multiplayer rooms over WebSocket.
//   npm install && npm start   ->   http://localhost:3000
import http from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { createRooms, MAX_FRAME_BYTES } from './rooms.js';
import { createScores } from './scores.js';

const PORT = Number(process.env.PORT) || 3000;
const ROOT = dirname(fileURLToPath(import.meta.url));
const PUBLIC = join(ROOT, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm',
};

// ---------------- leaderboards (logic in scores.js), saved to data/scores.json ----------------
const SCORES_FILE = process.env.SCORES_FILE || join(ROOT, 'data', 'scores.json');
const scoreData = await readFile(SCORES_FILE, 'utf8').then(JSON.parse).catch(() => ({}));
let saveTimer = null;
const scores = createScores({
  get: async (k) => scoreData[k],
  put: async (k, v) => {
    scoreData[k] = v;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => mkdir(dirname(SCORES_FILE), { recursive: true }).then(() => writeFile(SCORES_FILE, JSON.stringify(scoreData))).catch(() => {}), 500);
  },
});
/** /api/*: always a JSON answer. Malformed bodies and fields are 400 (scores.js); anything unexpected is 500. */
async function api(req, res, url) {
  let status = 500, json = { error: 'server error' };
  try {
    let body = null;
    if (req.method === 'POST') {
      let raw = '';
      for await (const chunk of req) { raw += chunk; if (raw.length > 4000) break; }
      try { body = JSON.parse(raw); } catch { /* bad json → 400 below */ }
    }
    [status, json] = await scores.handle(req.method, url.pathname, url.searchParams, body);
  } catch { /* keep the JSON 500 */ }
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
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
// maxPayload: ws itself closes the socket with 1009 on frames over MAX_FRAME_BYTES (rooms.frame() does the
// same for the Worker). Every other frame goes to rooms.frame(), which charges it to the sender's budget,
// closes on binary (1003) and answers text over MAX_MESSAGE_CHARS with "Message too large.".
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
