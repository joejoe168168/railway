// Service worker: lets Rail Quest open and play without internet once it has been visited.
// Game code is network-first (updates show straight away); libraries and icons are cache-first.
// The voice archive lives in its own cache (filled by voice-offline.js). Vosk also unpacks it into IndexedDB.
const CACHE = 'railquest-v38';
const VOICE = 'railquest-voice-v1';
const CORE = [
  './', 'index.html', 'css/style.css', 'manifest.webmanifest',
  'js/main.js', 'js/level.js', 'js/travel.js','js/models.js', 'js/world.js', 'js/audio.js', 'js/voice.js', 'js/voice-offline.js', 'js/net.js', 'js/racelink.js', 'js/standings.js','js/progress.js', 'js/avatar.js', 'js/fx.js', 'js/quality.js', 'js/scenery2.js', 'js/scenery3.js', 'js/music.js', 'js/critters.js', 'js/nightsky.js', 'js/util.js', 'js/i18n.js', 'js/i18n/zh-signal.js', 'js/i18n/zh-snake.js', 'js/i18n/zh-twist.js', 'js/i18n/zh-builder.js', 'js/arcade.js', 'js/arcade/signal.js', 'js/arcade/snake.js', 'js/arcade/twist.js', 'js/arcade/builder.js',
  'vendor/three/build/three.module.js', 'vendor/three/build/three.core.js',
  'vendor/three/addons/controls/OrbitControls.js', 'vendor/three/addons/geometries/RoundedBoxGeometry.js', 'vendor/three/addons/utils/BufferGeometryUtils.js',
  'icons/icon-192.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== VOICE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const fonts = /fonts\.(googleapis|gstatic)\.com$/.test(url.hostname);
  if (url.origin !== location.origin && !fonts) return;
  if (url.pathname.endsWith('/ws') || url.pathname.startsWith('/api/')) return;
  if (url.pathname.includes('/models/')) { e.respondWith(fromVoiceCache(req)); return; }
  const cacheFirst = fonts || url.pathname.includes('/vendor/') || url.pathname.includes('/icons/');
  e.respondWith(cacheFirst ? fromCache(req) : fromNetwork(req));
});

async function fromVoiceCache(req) {
  const cache = await caches.open(VOICE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  // Only the joined archive is stored. The two parts are fetched in parallel by the page and discarded after joining.
  if (res.ok && new URL(req.url).pathname.endsWith('.tar.gz')) cache.put(req, res.clone());
  return res;
}

async function fromCache(req) {
  const hit = await caches.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') (await caches.open(CACHE)).put(req, res.clone());
  return res;
}

async function fromNetwork(req) {
  try {
    const res = await fetch(req);
    if (res.ok) (await caches.open(CACHE)).put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await caches.match(req, { ignoreSearch: true });
    if (hit) return hit;
    throw err;
  }
}
