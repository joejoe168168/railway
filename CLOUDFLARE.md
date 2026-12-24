# Putting Rail Quest on Cloudflare

This guide takes you from this GitHub repo to a live game at `https://railway.<your-name>.workers.dev`. It works on the **free plan**, and once it is set up, every push to `main` redeploys the game automatically.

## What gets deployed

```
Browser ──https──▶ Cloudflare Worker "railway" (worker.js)
                     ├─ every normal page / file ──▶ static files from public/
                     ├─ /ws (online rooms) ────────▶ Durable Object "Lobby"
                     │                                └─ rooms.js (same code as the Node server)
                     └─ /api (rankings) ───────────▶ Durable Object "Scores"
                                                      └─ scores.js (same code as the Node server)
```

- **Static files** (`public/`): the game itself. Single-player and same-computer modes only need these.
- **Durable Object `Lobby`**: one small always-consistent server that holds all online rooms and their WebSocket connections. It only runs while someone is connected (and up to 90 seconds longer: a player whose phone locks or loses Wi-Fi keeps the seat for 30 seconds in a game, 90 in the lobby, and gets back in by itself).
- **Durable Object `Scores`**: keeps the rankings (best times per level, per daily challenge, and the whole-game table) in its built-in storage. Added in migration `v2`; Cloudflare creates it automatically on the next deploy.
- **Offline voice model** (`public/models/en-cmd.tar.gz.part0`, `.part1`): Cloudflare allows at most 25 MiB per static file, so the 28 MB model is stored in two parts. `worker.js` joins them when a phone asks for `/models/en-cmd.tar.gz`. `/models/*` is sent with `Cache-Control: public, max-age=31536000, immutable`. The game also keeps a copy in the Cache API, and Vosk keeps the unpacked model in IndexedDB.
- **`wrangler.jsonc`**: the Cloudflare settings. `workers_dev` and `preview_urls` stay on, and `railway.tszwing.net` is attached as a custom domain, so that domain does not turn off the workers.dev URL. You normally don't need to change it. (Preview URLs are not created for Workers with Durable Objects, so they cannot test online rooms or rankings: see [Branch previews and a staging Worker](#branch-previews-and-a-staging-worker).)

## Before you start

You need:

1. A **Cloudflare account** (free): https://dash.cloudflare.com/sign-up
2. A **GitHub account that can see this repo**. The repo `joejoe168168/railway` is private, so either log in to GitHub as that account when Cloudflare asks, or ask the owner to add you as a collaborator (repo → Settings → Collaborators).

## Option A: deploy from GitHub in the dashboard (recommended)

1. Go to https://dash.cloudflare.com and log in.
2. In the left menu open **Compute (Workers) → Workers & Pages**.
3. Click **Create application**.
4. Choose **Import a repository** (on the *Workers* tab).
   ⚠️ Do **not** choose *Pages*: Pages can't host the Durable Object that runs online rooms.
5. Click **Connect GitHub** (first time only). In the GitHub window, install the *Cloudflare Workers and Pages* app and give it access to the **railway** repo.
6. Select the **railway** repo and fill in:

   | Setting | Value |
   |---|---|
   | Project name | `railway` (must match `"name"` in `wrangler.jsonc`) |
   | Production branch | `main` |
   | Build command | `npm run build` |
   | Deploy command | `npx wrangler deploy` |
   | Root directory | `/` (leave empty) |

7. Click **Create and deploy**. The first build takes 1–2 minutes. You can watch the log.
8. When it says *Success*, open the URL it shows, e.g. `https://railway.<your-name>.workers.dev`.

That's it. From now on, every push to `main` builds and deploys automatically. Pushes to other branches can build preview versions (Settings → Build → *Branch control*), but those previews do **not** test online rooms or rankings. See [Branch previews and a staging Worker](#branch-previews-and-a-staging-worker).

## Check that it works

1. Open the URL on a computer: the title screen with the 3D train should appear.
2. Play one Adventure level.
3. **Online rooms:** on the computer choose **Online → Create room**. On a phone, open the same URL, choose **Online**, and type the 4-letter code. Start a round. Both screens should show the race.
4. **Voice:** press 🎤 on the phone. The browser should ask for the microphone (this only works because workers.dev is `https`).
5. **Rankings:** finish a level, then open 🏆 Rankings on the title screen: your name and time should be listed. (Or open `https://<your-url>/api/top?board=game`: it should show JSON.)
6. **Offline voice:** Settings → Voice engine → *Offline on this device*. You should see *Offline voice ready ✅* after the 28 MB download. Then turn on airplane mode and play a level by voice.
7. **Add to Home Screen:** the 📲 button on the title screen (Android Chrome), or Share → *Add to Home Screen* (iPhone).

## Option B: deploy from your own computer

Wrangler needs **Node 22 or newer** (check with `node --version`). The plain Node server (`npm start`) still runs on Node 18+.

```bash
npm install
npx wrangler login      # opens the browser to log in to Cloudflare
npm run deploy          # = npx wrangler deploy
```

To test the Cloudflare version locally before deploying:

```bash
npm run dev:cf          # http://localhost:8787
```

## Branch previews and a staging Worker

`"preview_urls": true` in `wrangler.jsonc` turns on Cloudflare **Version / Preview URLs**. Cloudflare does **not** generate these URLs for a Worker that implements Durable Objects, and Rail Quest's Worker implements two (`Lobby` and `Scores`). So:

- A branch build (*Branch control*) checks that the code builds and uploads. It does **not** give you a separate URL where online rooms (`/ws`) or rankings (`/api`) can be tried.
- There are no separate preview bindings. Anything that does reach the Durable Objects of the `railway` Worker uses the **production** rooms and the **production** rankings.

Use a separate **staging Worker** to try multiplayer and rankings before merging to `main`. It has its own name, its own URL and its own Durable Objects, so test scores never reach the real rankings. One way to set it up is a Wrangler environment. It is **not** in `wrangler.jsonc` yet, and the production settings stay as they are. Add a block like this inside the top-level object (next to `"migrations"`):

```jsonc
  "env": {
    "staging": {
      "name": "railway-staging",       // a different Worker, so different Durable Objects and storage
      "workers_dev": true,             // https://railway-staging.<your-name>.workers.dev
      "routes": [],                    // routes are inherited: without this, staging would claim the production domain
      "durable_objects": { "bindings": [{ "name": "LOBBY", "class_name": "Lobby" }, { "name": "SCORES", "class_name": "Scores" }] },
      "migrations": [{ "tag": "v1", "new_sqlite_classes": ["Lobby"] }, { "tag": "v2", "new_sqlite_classes": ["Scores"] }]
    }
  }
```

Notes:

- `durable_objects` bindings are not inherited by an environment, so they are repeated. Keep the class names, binding names and migration tags the same as the top level, and add each new migration to both lists. `assets` and `compatibility_date` are inherited from the top level.
- If the project later adds KV, D1 or R2 bindings, give staging its **own** namespace or bucket IDs in this block. Never point staging at the production ones.
- Deploy it from your computer with `npx wrangler deploy --env staging`, after you have built with `npm run build`.
- Or let Cloudflare build it: create a second Workers project from the same repo (Option A), named `railway-staging`, with production branch `staging` and deploy command `npx wrangler deploy --env staging`. Then push the branch you want to test to `staging`.
- Check Cloudflare's current docs before relying on this: *Version URLs → Limitations* and *Previews → Configuration* (developers.cloudflare.com/workers).

## Use your own domain (optional)

If your domain's DNS is on Cloudflare (e.g. `example.org.hk`):

Workers & Pages → **railway** → **Settings → Domains & Routes → Add → Custom domain** → type e.g. `rail.example.org.hk` → Add. Cloudflare creates the DNS record and HTTPS certificate for you, usually in a few minutes.

## Logs and debugging

- Dashboard: Workers & Pages → **railway** → **Logs** (or *Observability*) shows requests and errors.
- Live from your computer: `npx wrangler tail`
- Build problems: Workers & Pages → **railway** → **Deployments** → open the failed build log.

## Troubleshooting

| What you see | Why | Fix |
|---|---|---|
| Build fails: Worker name doesn't match | The project name in the dashboard is not `railway` | Rename the project to `railway`, or change `"name"` in `wrangler.jsonc` to match |
| Page loads but stays on the loading screen / no 3D | `public/vendor/` (three.js) wasn't built | Make sure the build command is `npm run build` |
| "3D graphics are turned off" card | The browser has WebGL disabled | Try another browser, or turn on hardware acceleration |
| Online: "Could not reach the game server" | `/ws` isn't reaching the Durable Object | Check that it was deployed as a **Worker** (not Pages), and look at Logs |
| Deploy error mentioning Durable Objects / free plan | Old-style Durable Objects need a paid plan | Keep `"new_sqlite_classes"` in `wrangler.jsonc` (already set) |
| Offline voice: "Could not load the voice model" | `/models/en-cmd.tar.gz` isn't being joined | Open `https://<your-url>/models/en-cmd.tar.gz` in a browser: it should download a 28 MB file. If not, check that `wrangler.jsonc` has `"/models/*"` in `run_worker_first` |
| Changes don't show on a phone that added the game to its Home Screen | The app's offline copy | Close and reopen the app (game code always checks for updates first; libraries are cached) |
| Rankings say "need the internet" | `/api` isn't reaching the Scores Durable Object | Check `wrangler.jsonc` has `"/api/*"` in `run_worker_first` and the `SCORES` binding, then look at Logs |
| Microphone blocked | Page isn't on `https` or permission was denied | Use the workers.dev or custom-domain URL; allow the mic in the browser's site settings |

## Free plan limits (roughly)

- Static files (the game itself): free and unlimited.
- The offline voice model goes through the Worker (2 requests per phone, once).
- Worker requests: 100,000 per day (only `/ws` connections and rankings `/api` calls use these).
- Durable Objects: a daily free allowance of requests and running time; the lobby only runs while players are connected (or may still come back), which is plenty for classes, families and events.

Current numbers: https://developers.cloudflare.com/workers/platform/pricing/

## Where things are in the code

| File | What it does |
|---|---|
| `wrangler.jsonc` | Cloudflare settings |
| `worker.js` | Sends `/ws` to the Lobby Durable Object, `/api` to the Scores Durable Object, everything else to static files |
| `rooms.js` | Room logic (create / join / rounds / winner), shared with `server.js` |
| `scores.js` | Leaderboard logic, shared with `server.js` |
| `server.js` | The same game for `npm start` on your own computer (Node.js) |
| `scripts/vendor.js` | Build step: copies three.js and the offline voice engine into `public/vendor/` |
| `public/models/` | Offline English voice model in two parts |
| `public/sw.js`, `public/manifest.webmanifest` | Offline play and Add to Home Screen |
| `public/_headers` | Security headers for the static files on Cloudflare (`server.js` sends the same ones itself) |
| `public/` | The game: HTML, CSS and JavaScript |

## Making changes

1. Edit files and test locally with `npm start` (http://localhost:3000) or `npm run dev:cf`.
2. Commit and push to `main`.
3. Cloudflare redeploys within a couple of minutes. Check **Deployments** in the dashboard.

If a deploy breaks something, go to **Deployments**, pick the previous good version and choose **Rollback**.
