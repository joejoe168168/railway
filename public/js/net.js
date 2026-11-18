// Minimal WebSocket client for online rooms (protocol: see the header of rooms.js).
const CONNECT_TIMEOUT_MS = 8000;
// Protocol this page speaks (rooms.js PROTOCOL_VERSION). Sent on create/join; a server that says hello
// with a lower `v` (or none) is too old to race with, and a server whose `minV` is higher wants a reload.
export const CLIENT_PROTOCOL = 3;

/** null when this page and the server can play together, else 'reload' (page too old) or 'server' (server too old). */
export function protocolMismatch(serverV, serverMinV) {
  if (!Number.isInteger(serverV) || serverV < CLIENT_PROTOCOL) return 'server';
  if (Number.isInteger(serverMinV) && serverMinV > CLIENT_PROTOCOL) return 'reload';
  return null;
}

export class Net {
  constructor() {
    this.ws = null;
    this.handlers = new Map();
    this.id = null;
    this.pending = null;
    this.clockOffset = 0; // ms to add to Date.now() for server time
    this.bestRtt = Infinity; // round trip of the ping that set clockOffset
    this.serverV = null; // hello.v / hello.minV of the current socket
    this.serverMinV = null;
  }

  /** See protocolMismatch(); only meaningful once connected. */
  get mismatch() { return protocolMismatch(this.serverV, this.serverMinV); }

  get connected() { return this.ws?.readyState === 1; }

  connect() {
    if (this.connected && this.id) return Promise.resolve();
    // A second Create/Join click while still connecting shares the same attempt (no crossed sockets).
    if (this.pending) return this.pending;
    if (location.protocol === 'file:') return Promise.reject(new Error('Online play needs the game server (npm start).'));
    // a socket from an earlier attempt that never said hello: drop it so it can't fire into this one
    if (this.ws) { const old = this.ws; this.ws = null; try { old.close(); } catch { /* already closed */ } }
    const p = new Promise((resolve, reject) => {
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
      this.ws = ws;
      this.id = null;
      this.serverV = this.serverMinV = null;
      this.clockOffset = 0;
      this.bestRtt = Infinity;
      let settled = false;
      const live = () => this.ws === ws; // messages from a replaced socket are ignored
      const fail = (msg = 'Could not reach the game server.') => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(msg));
      };
      // a server that accepts the socket but never says hello must not leave the button hanging
      const timer = setTimeout(() => {
        if (settled) return;
        fail('The game server did not answer.');
        if (live()) this.ws = null;
        try { ws.close(); } catch { /* ignore */ }
      }, CONNECT_TIMEOUT_MS);
      ws.onerror = () => fail();
      ws.onopen = () => {
        // Keepalive so hosts with idle timeouts (Cloudflare, proxies) keep the socket open; each pong
        // also refines the clock offset.
        ws.keepalive = setInterval(() => { if (live()) this.ping(); }, 25000);
      };
      ws.onmessage = (ev) => {
        if (!live()) return;
        let m;
        try { m = JSON.parse(ev.data); } catch { return; }
        if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;
        if (m.t === 'hello') {
          this.id = m.id;
          this.serverV = Number.isInteger(m.v) ? m.v : null;
          this.serverMinV = Number.isInteger(m.minV) ? m.minV : null;
          // first guess from hello (late by the one-way delay); a few pings below tighten it
          if (Number.isFinite(m.now)) this.clockOffset = m.now - Date.now();
          for (const ms of [0, 300, 900]) setTimeout(() => { if (live()) this.ping(); }, ms);
          if (!settled) { settled = true; clearTimeout(timer); resolve(); }
        } else if (m.t === 'pong') {
          this.onPong(m);
        }
        for (const fn of this.handlers.get(m.t) || []) { try { fn(m); } catch (e) { console.error(e); } }
      };
      ws.onclose = () => {
        clearInterval(ws.keepalive);
        fail(); // close before hello: reject (no-op once resolved)
        if (!live()) return;
        this.ws = null;
        this.id = null;
        for (const fn of this.handlers.get('close') || []) { try { fn(); } catch (e) { console.error(e); } }
      };
    });
    this.pending = p;
    const done = () => { if (this.pending === p) this.pending = null; };
    p.then(done, done);
    return p;
  }

  ping() { this.send({ t: 'ping', c: Date.now() }); }

  /** NTP-style offset: keep the sample with the shortest round trip (least network noise). */
  onPong(m) {
    const t = Date.now();
    if (!Number.isFinite(m.c) || !Number.isFinite(m.now) || m.c > t) return;
    const rtt = t - m.c;
    if (rtt > this.bestRtt) return;
    this.bestRtt = rtt;
    this.clockOffset = m.now - (m.c + rtt / 2);
  }

  /** Server time in epoch ms. */
  serverNow() { return Date.now() + (this.clockOffset || 0); }

  on(type, fn) {
    if (!this.handlers.has(type)) this.handlers.set(type, []);
    this.handlers.get(type).push(fn);
  }

  send(msg) { if (this.connected) this.ws.send(JSON.stringify(msg)); }

  close() {
    const ws = this.ws;
    this.ws = null;
    this.id = null;
    this.pending = null;
    try { ws?.close(); } catch { /* ignore */ }
  }
}
