// Cloudflare Worker: serves public/ as static assets and runs online rooms in one Durable Object.
//   npx wrangler dev      ->  http://localhost:8787
//   npx wrangler deploy
import { DurableObject } from 'cloudflare:workers';
import { createRooms, workerClock, HEARTBEAT_MS } from './rooms.js';
import { createScores, bodyReader, TOO_LARGE } from './scores.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected WebSocket', { status: 426 });
      // One lobby object holds every room, so room codes work exactly like the Node server.
      return env.LOBBY.get(env.LOBBY.idFromName('lobby')).fetch(request);
    }
    // Leaderboards live in their own Durable Object, stored in its built-in storage.
    if (url.pathname.startsWith('/api/')) return env.SCORES.get(env.SCORES.idFromName('scores')).fetch(request);
    if (url.pathname.startsWith('/models/')) return serveModel(env, url);
    return env.ASSETS.fetch(request);
  },
};

const MODEL_CACHE = 'public, max-age=31536000, immutable';

// /models/* is immutable. The client busts it with ?v= when the bytes change;
// the query is ignored here so the same part files are served.
async function serveModel(env, url) {
  if (/^\/models\/[\w-]+\.tar\.gz$/.test(url.pathname)) return joinParts(env, url);
  const assetUrl = new URL(url.pathname, url.origin);
  const res = await env.ASSETS.fetch(new Request(assetUrl, { method: 'GET' }));
  return withModelCache(res);
}

function withModelCache(res) {
  if (!res.ok) return res;
  const headers = new Headers(res.headers);
  headers.set('Cache-Control', MODEL_CACHE);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

// Voice models are stored as <25 MB parts (the static file limit) and streamed back as one file.
async function joinParts(env, url) {
  const parts = [];
  for (let i = 0; i < 10; i++) {
    const r = await env.ASSETS.fetch(new URL(`${url.pathname}.part${i}`, url));
    if (!r.ok) break;
    parts.push(r);
  }
  if (!parts.length) return new Response('Not found', { status: 404 });
  const total = parts.reduce((n, r) => n + Number(r.headers.get('Content-Length')), 0);
  const known = Number.isFinite(total) && total > 0;
  const { readable, writable } = known ? new FixedLengthStream(total) : new TransformStream();
  (async () => {
    for (const r of parts) await r.body.pipeTo(writable, { preventClose: true });
    await writable.close();
  })();
  const headers = { 'Content-Type': 'application/gzip', 'Cache-Control': MODEL_CACHE };
  if (known) headers['Content-Length'] = String(total);
  return new Response(readable, { headers });
}

export class Lobby extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // Room times come from workerClock, not the Node default: in deployed Workers Date.now() and
    // performance.now() are the same last-I/O timestamp, so performance.now() is no independent monotonic
    // source here. workerClock bounds every reading by a heartbeat (rooms.js), so a wall-clock jump can
    // neither open a countdown nor shorten a drive by more than HEARTBEAT_MS per beat interval with a forward
    // step (a source recovering from a backward step can count as one; backward steps alone never gain).
    this.clock = workerClock();
    this.rooms = createRooms({ now: this.clock });
    this.sockets = 0;
    this.heartbeat = null;
  }

  /** The clock's heartbeat runs while at least one socket is connected (the object is awake then anyway). */
  connected(n) {
    this.sockets = Math.max(0, this.sockets + n);
    if (this.sockets > 0 && this.heartbeat === null) {
      this.clock.resync(); // no socket until now, so no room and no deadline: take the full elapsed time
      this.heartbeat = setInterval(() => this.clock.beat(), HEARTBEAT_MS);
      this.heartbeat?.unref?.(); // (Node tests only: a Workers interval id is a number)
    } else if (this.sockets === 0 && this.heartbeat !== null) {
      clearInterval(this.heartbeat);
      this.heartbeat = null;
    }
  }

  fetch() {
    const [clientSide, serverSide] = Object.values(new WebSocketPair());
    // Plain accept() (not the hibernation API): rooms live in memory, and the object
    // stays awake only while someone is connected.
    serverSide.accept();
    this.connected(1); // before open(): the hello stamp already comes from a running clock
    let client = null, gone = false, closeSent = false;
    // The socket ends once: closed by the peer (close / error, which may both fire) or by rooms.js (1003 /
    // 1008 / 1009). Only then does it stop counting towards the heartbeat.
    const drop = () => {
      if (client) this.rooms.close(client);
      if (!gone) { gone = true; this.connected(-1); }
    };
    client = this.rooms.open({
      send: (s) => serverSide.send(s),
      close: (code, reason) => { closeSent = true; try { serverSide.close(code, reason); } finally { drop(); } },
    });
    // The compatibility date predates automatic close replies (web_socket_auto_reply_to_close), so a
    // peer's Close frame is answered here, once, or a normal disconnect looks abnormal (1006) to the client.
    // Its code is echoed when it is one an endpoint may send; otherwise (1005 "no code", reserved or
    // unassigned codes) the reply is a plain 1000.
    const reciprocate = (ev) => {
      if (closeSent) return; // we sent the first Close (rooms.js): this event is the peer's reply
      closeSent = true;
      const echo = sendableCloseCode(ev?.code);
      try { serverSide.close(echo ? ev.code : 1000, echo && typeof ev.reason === 'string' ? ev.reason : ''); } catch { /* already closed */ }
    };
    serverSide.addEventListener('message', (ev) => {
      // A bad frame must never throw out of the socket callback. Every frame (text or binary, any size)
      // goes to rooms.frame(): it is charged to the sender's budget, frames over MAX_FRAME_BYTES (text or
      // binary) close with 1009 and other binary frames with 1003: size before type, like Node's maxPayload.
      try { this.rooms.frame(client, ev.data); } catch { /* ignore */ }
    });
    serverSide.addEventListener('close', (ev) => { try { reciprocate(ev); } finally { drop(); } });
    serverSide.addEventListener('error', drop);
    return new Response(null, { status: 101, webSocket: clientSide });
  }
}

/**
 * A close code an endpoint may put in a Close frame (RFC 6455 §7.4): 1000-1003, 1007-1014 and the
 * application range 3000-4999. 1004/1005/1006/1015 are reserved and never sent; others are unassigned.
 */
function sendableCloseCode(code) {
  return Number.isInteger(code) && ((code >= 1000 && code <= 1003) || (code >= 1007 && code <= 1014) || (code >= 3000 && code <= 4999));
}

export class Scores extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // putAll: one atomic multi-key put, so a submit's level, player and whole-game writes land together
    this.scores = createScores({ get: (k) => ctx.storage.get(k), put: (k, v) => ctx.storage.put(k, v), putAll: (entries) => ctx.storage.put(entries) });
  }

  /** Always a JSON answer: malformed bodies and fields are 400 (scores.js); oversized bodies 413; anything unexpected is 500. */
  async fetch(request) {
    let status = 500, json = { error: 'server error' };
    try {
      const url = new URL(request.url);
      let body = null, over = false;
      if (request.method === 'POST') {
        const read = await readBody(request);
        over = read.over;
        body = read.json(); // null (not JSON, or not UTF-8) → 400 below
      }
      if (over) [status, json] = TOO_LARGE;
      else [status, json] = await this.scores.handle(request.method, url.pathname, url.searchParams, body);
    } catch { /* keep the JSON 500 */ }
    return Response.json(json, { status, headers: { 'Cache-Control': 'no-store' } });
  }
}

/**
 * A POST body, read with the shared byte limit (scores.js bodyReader, the same rules as server.js): the
 * stream is read chunk by chunk and cancelled as soon as it is over MAX_BODY_BYTES; bytes are decoded once.
 */
async function readBody(request) {
  const body = bodyReader();
  if (!body.declare(request.headers.get('content-length')) || !request.body) {
    if (request.body) request.body.cancel().catch(() => {});
    return body;
  }
  const reader = request.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!body.add(value)) { reader.cancel().catch(() => {}); break; }
  }
  return body;
}
