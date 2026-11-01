// Minimal WebSocket client for online rooms (see server.js for the protocol).
export class Net {
  constructor() {
    this.ws = null;
    this.handlers = new Map();
    this.id = null;
  }

  get connected() { return this.ws?.readyState === 1; }

  connect() {
    if (this.connected) return Promise.resolve();
    if (location.protocol === 'file:') return Promise.reject(new Error('Online play needs the game server (npm start).'));
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
      this.ws = ws;
      const fail = () => reject(new Error('Could not reach the game server.'));
      ws.onerror = fail;
      ws.onopen = () => {
        ws.onerror = null;
        // Keepalive so hosts with idle timeouts (Cloudflare, proxies) keep the socket open.
        ws.keepalive = setInterval(() => this.send({ t: 'ping' }), 25000);
      };
      ws.onmessage = (ev) => {
        let m;
        try { m = JSON.parse(ev.data); } catch { return; }
        if (m.t === 'hello') { this.id = m.id; resolve(); }
        for (const fn of this.handlers.get(m.t) || []) fn(m);
      };
      ws.onclose = () => {
        clearInterval(ws.keepalive);
        if (this.ws === ws) this.ws = null;
        for (const fn of this.handlers.get('close') || []) fn();
      };
    });
  }

  on(type, fn) {
    if (!this.handlers.has(type)) this.handlers.set(type, []);
    this.handlers.get(type).push(fn);
  }

  send(msg) { if (this.connected) this.ws.send(JSON.stringify(msg)); }

  close() {
    const ws = this.ws;
    this.ws = null;
    ws?.close();
  }
}
