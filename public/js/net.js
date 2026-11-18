// Minimal WebSocket client for online rooms (see server.js for the protocol).
export class Net {
  constructor() {
    this.ws = null;
    this.handlers = new Map();
    this.id = null;
    this.pending = null;
    this.clockOffset = 0;
  }

  get connected() { return this.ws?.readyState === 1; }

  connect() {
    if (this.connected && this.id) return Promise.resolve();
    // A second Create/Join click while still connecting shares the same attempt (no crossed sockets).
    if (this.pending) return this.pending;
    if (location.protocol === 'file:') return Promise.reject(new Error('Online play needs the game server (npm start).'));
    const p = new Promise((resolve, reject) => {
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
      this.ws = ws;
      this.id = null;
      const live = () => this.ws === ws; // messages from a replaced socket are ignored
      const fail = () => reject(new Error('Could not reach the game server.'));
      ws.onerror = fail;
      ws.onopen = () => {
        ws.onerror = null;
        // Keepalive so hosts with idle timeouts (Cloudflare, proxies) keep the socket open.
        ws.keepalive = setInterval(() => { if (live()) this.send({ t: 'ping', c: Date.now() }); }, 25000);
      };
      ws.onmessage = (ev) => {
        if (!live()) return;
        let m;
        try { m = JSON.parse(ev.data); } catch { return; }
        if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;
        if (m.t === 'hello') {
          this.id = m.id;
          // server clock offset (ms to add to Date.now() for server time), for the shared startAt
          if (Number.isFinite(m.now)) this.clockOffset = m.now - Date.now();
          resolve();
        }
        for (const fn of this.handlers.get(m.t) || []) { try { fn(m); } catch (e) { console.error(e); } }
      };
      ws.onclose = () => {
        clearInterval(ws.keepalive);
        fail(); // no-op once resolved
        if (!live()) return;
        this.ws = null;
        this.id = null;
        for (const fn of this.handlers.get('close') || []) fn();
      };
    });
    this.pending = p;
    const done = () => { if (this.pending === p) this.pending = null; };
    p.then(done, done);
    return p;
  }

  /** Server time in epoch ms (uses the offset measured at hello). */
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
    ws?.close();
  }
}
