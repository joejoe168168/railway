# 🚂 Rail Quest

A 3D railway puzzle game for the browser (three.js). The train leaves the **START** station from the north, south, east or west side of the map. Some track pieces are missing. Choose **straight**, **turn left** or **turn right** for each one so the train reaches the **🏁 GOAL**.

You can play by tapping the board or buttons, with the keyboard or a gamepad, or **by voice**: say “go straight, then turn left, then turn right… start!”

## Run it

```bash
npm install
npm start
```

Then open **http://localhost:3000** in Chrome or Edge.

Requires Node 18 or newer. `npm install` also copies three.js into `public/vendor/`, so the game works without internet. The only exceptions are the Google font and voice recognition, which uses the browser's online speech service.

## Game modes

| Mode | What it is |
|---|---|
| **Adventure** | 40 levels in 4 worlds: 🌳 Green Valley (1 missing piece), 🍁 Maple Hills (2), ❄️ Snowy Peaks (3), 🌵 Sunny Canyon (4–5). You earn up to 3 stars per level. |
| **Quick Play** | A random puzzle at Easy, Moderate, Hard or Expert. |
| **Same Computer** | 2–3 players race on split screen. Everyone gets the same puzzle, and the first train home wins the round. |
| **Online** | Create a room, share the 4-letter code or link, and race with up to 4 players. Other players' trains appear as see-through “ghost trains” on your board. |

Harder levels add bigger maps, missing pieces next to each other, and dead-end sidings that catch wrong turns.

## Controls

| Action | Solo / online | P1 (local) | P2 (local) | P3 (local) | Gamepad |
|---|---|---|---|---|---|
| Straight | ↑ or W | W | ↑ | I | D-pad up |
| Turn left | ← or A | A | ← | J | D-pad left |
| Turn right | → or D | D | → | L | D-pad right |
| Undo | ↓, S or Backspace | S | ↓ | K | D-pad down / B |
| Go! | Enter or Space | Space | Enter | O | A / Start |

Extra keys: `H` hint (solo), `C` clear, `M` microphone, `Esc` pause.

**Left and right are from the train driver's point of view.** When the train is coming towards you, its left is your right. The yellow arrow on the next missing piece shows which way the train is heading.

### Voice commands

Press 🎤, then speak the turns in order.

- English: *straight / forward*, *left*, *right*, *start / let's go*, *undo*, *clear*, *hint*, *next*
- 廣東話 / 普通话: *直行*, *左轉*, *右轉*, *開車 / 出發*, *取消*, *清除*, *提示*, *下一關*

Pick the voice language in **Settings**. By default the train leaves on its own about 1.5 s after the last piece is placed. You can turn this off in Settings.

Voice needs Chrome, Edge or Safari, and the page must be on `localhost` or `https://`. Browsers block the microphone on plain `http://192.168…` addresses.

## Playing online with friends

- **Same Wi-Fi:** run `npm start` on one computer. Friends open `http://<that-computer's-IP>:3000`. Voice only works for the person on `localhost`, unless you use HTTPS.
- **Over the internet:** deploy to Cloudflare (below), or use a quick tunnel such as `cloudflared tunnel --url http://localhost:3000`. Both give you HTTPS, so voice works for everyone.

## Deploy to Cloudflare (free)

Full step-by-step guide and troubleshooting: **[CLOUDFLARE.md](CLOUDFLARE.md)**.

The game is static files plus one WebSocket endpoint for online rooms. On Cloudflare, `worker.js` serves `public/`, and a Durable Object (`Lobby`) runs the rooms using the same `rooms.js` as the Node server. Everything fits in the Workers free plan.

**From GitHub (recommended):** Cloudflare dashboard → Workers & Pages → Create → *Import a repository* → pick this repo. Set:

- Build command: `npm run build`
- Deploy command: `npx wrangler deploy`

Every push to `main` then redeploys to `https://railway.<your-subdomain>.workers.dev`.

**From your computer:**

```bash
npx wrangler login
npm run deploy
```

To test the Cloudflare version locally, run `npm run dev:cf`.

> Why not Vercel? Vercel hosts static files well, but its serverless functions can't keep WebSocket connections open, so online rooms would need an extra paid realtime service (Ably, Pusher…). Single-player and same-computer modes would still work there.

## Project layout

```
server.js            Node: static file server + WebSocket rooms (/ws)
worker.js            Cloudflare: static assets + Lobby Durable Object (/ws)
rooms.js             room logic shared by server.js and worker.js
wrangler.jsonc       Cloudflare config
public/index.html    menus and HUD
public/css/style.css
public/js/level.js   level generator (seeded, 1 solution guaranteed) + train simulation
public/js/models.js  low-poly 3D models: track, trains, stations, trees, houses…
public/js/world.js   Board: one 3D diorama, train animation, particles, camera framing
public/js/voice.js   speech recognition + phrase parser
public/js/audio.js   synthesised sound effects (no audio files)
public/js/net.js     WebSocket client
public/js/main.js    game modes, input, UI
```
