// Service worker: lets Rail Quest open and play without internet once it has been visited.
//
// Online, game code always comes from the network (updates show straight away); libraries and icons come from the
// cache. Offline, everything comes from the cache, and that copy must be ONE version of the game: modules of two
// versions do not fit together (a missing export is a blank page). So the pages' own requests never write game
// code into the cache. After a page was opened from the network, the whole CORE list is fetched again in the
// background and stored only when every file arrived (refresh). Files that did not change cost a 304 each.
// The voice archive lives in its own cache (filled by voice-offline.js). Vosk also unpacks it into IndexedDB.
//
// Adding a module: add it to CORE and raise CACHE's number (tests/sw.test.mjs compares CORE with the files).
const CACHE = 'railquest-v41';
const VOICE = 'railquest-voice-v1';
const CORE = [
  './', 'css/style.css', 'manifest.webmanifest',
  'js/main.js', 'js/level.js', 'js/travel.js','js/models.js', 'js/world.js', 'js/audio.js', 'js/voice.js', 'js/voice-offline.js', 'js/net.js', 'js/racelink.js', 'js/roomui.js', 'js/standings.js','js/progress.js', 'js/avatar.js', 'js/fx.js', 'js/quality.js', 'js/scenery2.js', 'js/critters.js', 'js/nightsky.js', 'js/util.js', 'js/focus.js', 'js/i18n.js', 'js/i18n/zh-signal.js', 'js/i18n/zh-snake.js', 'js/i18n/zh-twist.js', 'js/i18n/zh-builder.js', 'js/arcade.js', 'js/arcade/signal.js', 'js/arcade/snake.js', 'js/arcade/twist.js', 'js/arcade/builder.js',
  'js/music.js', 'js/scenery3.js', 'js/scenery4.js', 'js/engines2.js', 'js/arcade/snake-core.js', 'js/arcade/signal-core.js', 'js/arcade/builder-board.js', 'js/arcade/builder-core.js',
  'vendor/three/build/three.module.js', 'vendor/three/build/three.core.js',
  'vendor/three/addons/controls/OrbitControls.js', 'vendor/three/addons/geometries/RoundedBoxGeometry.js', 'vendor/three/addons/utils/BufferGeometryUtils.js',
  'js/ground.js', 'js/weather.js', 'js/post.js', 'js/photo.js',
  'icons/icon-192.png',
  'js/arcade/twist-core.js', 'js/arcade/endless.js', 'js/arcade/endless-core.js', 'js/i18n/zh-endless.js',
  'js/i18n/zh-ui.js', 'js/i18n/zh-data.js',
];
const PAGE = './'; // every page address (/, /index.html, /?room=ABCD, /?track=...) is this one document
const SLOW_PAGE_MS = 5000; // no answer to a page load by then, and a saved copy: open that
const REFRESH_EVERY_MS = 60_000;

const abs = (path) => new URL(path, self.registration.scope).href;

/** Fetch every CORE file (revalidated, never a stale HTTP-cache copy). Returns [url, response | null, status]. */
const fetchCore = () => Promise.all(CORE.map(async (path) => {
  try {
    const res = await fetch(new Request(abs(path), { cache: 'no-cache' }));
    return [abs(path), res.ok ? await plain(res) : null, res.status];
  } catch { return [abs(path), null, 0]; }
}));

/** A response a page load may use: browsers refuse a redirected one there (Cloudflare redirects /index.html to /). */
async function plain(res) {
  return res.redirected ? new Response(await res.blob(), { status: res.status, headers: res.headers }) : res;
}

/** Store a copy; a full disk or a private window must never break the page that asked for the file. */
async function store(name, key, res) {
  try { await (await caches.open(name)).put(key, res); } catch { /* not cached this time */ }
}

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const files = await fetchCore();
    // One missing file (404) must not stop the rest from working offline. But when the network failed half-way and
    // an older version is saved, keep that one (whole) instead: the browser tries this install again later.
    const older = (await caches.keys()).some((k) => k.startsWith('railquest-v') && k !== CACHE && k !== VOICE);
    if (older && files.some(([, res, status]) => !res && (status === 0 || status >= 500))) throw new Error('update incomplete, keeping the old version');
    for (const [url, res] of files) if (res) await store(CACHE, url, res);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== VOICE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Pages that were opened from the saved copy: their modules must come from it too, even if the network returns
// half-way through the load. (Kept in memory: a restarted worker falls back to network first.)
const offlinePages = new Set();

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const fonts = /^fonts\.(googleapis|gstatic)\.com$/.test(url.hostname);
  if (url.origin !== location.origin && !fonts) return;
  if (url.pathname.endsWith('/ws') || url.pathname.startsWith('/api/')) return;
  if (url.pathname.includes('/models/')) { e.respondWith(fromVoiceCache(e)); return; }
  if (req.mode === 'navigate') { e.respondWith(openPage(e)); return; }
  if (fonts || url.pathname.includes('/vendor/') || url.pathname.includes('/icons/')) e.respondWith(fromCache(e, fonts));
  else e.respondWith(gameFile(e));
});

async function fromVoiceCache(e) {
  const hit = await caches.open(VOICE).then((c) => c.match(e.request)).catch(() => null);
  if (hit) return hit;
  const res = await fetch(e.request);
  // Only the joined archive is stored. The two parts are fetched in parallel by the page and discarded after joining.
  if (res.status === 200 && new URL(e.request.url).pathname.endsWith('.tar.gz')) e.waitUntil(store(VOICE, e.request, res.clone()));
  return res;
}

/** Libraries, icons and fonts. (caches.match: the voice engine is a library saved in the voice cache.) */
async function fromCache(e, fonts) {
  const hit = await caches.match(e.request, { ignoreSearch: !fonts }).catch(() => null);
  if (hit) return hit;
  const res = await fetch(e.request);
  // the engine file is 6 MB and voice-offline.js keeps its own copy: not a second one here
  const keep = fonts ? res.ok || res.type === 'opaque' : res.status === 200 && !e.request.url.includes('/vendor/vosk/');
  if (keep) e.waitUntil(store(CACHE, fonts ? e.request : e.request.url.split('?')[0], res.clone()));
  return res;
}

const saved = (path) => caches.open(CACHE).then((c) => c.match(path, { ignoreSearch: true })).catch(() => null);

/** The page itself: from the network, else (offline, or no answer for SLOW_PAGE_MS) the saved copy. */
async function openPage(e) {
  const path = new URL(e.request.url).pathname, home = new URL(self.registration.scope).pathname;
  const isPage = path === home || path === home + 'index.html';
  const net = fetch(e.request);
  net.catch(() => {}); // may lose the race below
  const hit = isPage ? await saved(abs(PAGE)) : null;
  let timer;
  const slow = new Promise((resolve) => { if (hit) timer = setTimeout(resolve, SLOW_PAGE_MS, null); });
  try {
    const res = await Promise.race([net, slow]);
    if (res && (res.status < 500 || !hit)) {
      if (isPage && res.ok) e.waitUntil(refresh());
      return res;
    }
  } catch (err) { if (!hit) throw err; } finally { clearTimeout(timer); }
  offlinePages.add(e.resultingClientId);
  if (offlinePages.size > 50) offlinePages.delete(offlinePages.values().next().value);
  return hit;
}

/** Game code: from the network for a page that came from there, else from the saved copy. */
async function gameFile(e) {
  if (offlinePages.has(e.clientId)) {
    const hit = await saved(e.request.url);
    if (hit) return hit;
  }
  try { return await fetch(e.request); } catch (err) {
    const hit = await saved(e.request.url);
    if (hit) return hit;
    throw err;
  }
}

/** Bring the saved copy up to date, all files or none. */
let refreshed = -Infinity, refreshing = null;
function refresh() {
  if (refreshing || Date.now() - refreshed < REFRESH_EVERY_MS) return refreshing || Promise.resolve();
  refreshing = (async () => {
    const files = await fetchCore();
    if (files.some(([, res, status]) => !res && status !== 404)) return; // the old copy stays, whole
    for (const [url, res] of files) if (res) await store(CACHE, url, res);
    refreshed = Date.now();
  })().catch(() => {}).finally(() => { refreshing = null; });
  return refreshing;
}
