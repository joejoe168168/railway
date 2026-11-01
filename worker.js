// Cloudflare Worker: serves public/ as static assets and runs online rooms in one Durable Object.
//   npx wrangler dev      ->  http://localhost:8787
//   npx wrangler deploy
import { DurableObject } from 'cloudflare:workers';
import { createRooms } from './rooms.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected WebSocket', { status: 426 });
      // One lobby object holds every room, so room codes work exactly like the Node server.
      return env.LOBBY.get(env.LOBBY.idFromName('lobby')).fetch(request);
    }
    return env.ASSETS.fetch(request);
  },
};

export class Lobby extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.rooms = createRooms();
  }

  fetch() {
    const [clientSide, serverSide] = Object.values(new WebSocketPair());
    // Plain accept() (not the hibernation API): rooms live in memory, and the object
    // stays awake only while someone is connected.
    serverSide.accept();
    const client = this.rooms.open(serverSide);
    serverSide.addEventListener('message', (ev) => this.rooms.message(client, String(ev.data)));
    const drop = () => this.rooms.close(client);
    serverSide.addEventListener('close', drop);
    serverSide.addEventListener('error', drop);
    return new Response(null, { status: 101, webSocket: clientSide });
  }
}
