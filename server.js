// Rail Quest server: serves the game and runs online multiplayer rooms over WebSocket.
//   npm install && npm start   ->   http://localhost:3000
import http from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { createRooms, MAX_MESSAGE_CHARS } from './rooms.js';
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
async function api(req, res, url) {
  let body = null;
  if (req.method === 'POST') {
    let raw = '';
    for await (const chunk of req) { raw += chunk; if (raw.length > 4000) break; }
    try { body = JSON.parse(raw); } catch { /* bad json */ }
  }
  const [status, json] = await scores.handle(req.method, url.pathname, url.searchParams, body);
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
// maxPayload: frames bigger than this close the socket before rooms.js ever sees them.
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 2 * MAX_MESSAGE_CHARS });
wss.on('connection', (ws) => {
  const client = rooms.open(ws);
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (raw, isBinary) => {
    // A bad frame must never throw out of the socket callback (that would crash the server).
    try {
      if (isBinary || raw.length > 2 * MAX_MESSAGE_CHARS) return;
      rooms.message(client, String(raw));
    } catch { /* ignore */ }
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
