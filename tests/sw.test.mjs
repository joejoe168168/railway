// The service worker (public/sw.js) in a small stand-in for the browser: what is saved, and what a page gets
// offline, after an update, and when files or the network are missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const PUBLIC = new URL('../public/', import.meta.url);
const SRC = readFileSync(new URL('sw.js', PUBLIC), 'utf8');
const ORIGIN = 'https://rail.test';
const CORE = [...vm.runInNewContext(SRC.match(/const CORE = (\[[\s\S]*?\]);/)[1])]; // (a plain array of this realm)
const CACHE = SRC.match(/const CACHE = '([^']+)'/)[1];

test('CORE lists every module on disk, and nothing that is not there', () => {
  const walk = (dir) => readdirSync(new URL(dir, PUBLIC), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}${e.name}/`) : e.name.endsWith('.js') ? [dir + e.name] : []));
  const missing = [...walk('js/'), ...walk('vendor/three/')].filter((f) => !CORE.includes(f));
  assert.deepEqual(missing, [], 'add these to CORE in public/sw.js (and raise the number in CACHE)');
  assert.deepEqual(CORE.filter((f) => f !== './' && !existsSync(new URL(f, PUBLIC))), [], 'in CORE but not on disk');
  assert.equal(new Set(CORE).size, CORE.length, 'listed twice');
  const html = readFileSync(new URL('index.html', PUBLIC), 'utf8');
  for (const [, f] of html.matchAll(/(?:href|src)="((?:js|css)\/[^"]+|manifest[^"]+)"/g)) assert.ok(CORE.includes(f), f);
});

/** site: path -> body, or a status number, or 'down'. */
function browser(site) {
  const stores = new Map(), listeners = {}, fetched = [];
  const key = (r) => new URL(typeof r === 'string' ? r : r.url, ORIGIN).href;
  const bare = (u) => u.split('?')[0];
  const cacheOf = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name);
    return {
      put: async (r, res) => { if (net.full) throw new Error('QuotaExceededError'); m.set(key(r), { body: await res.text(), status: res.status }); },
      match: async (r, { ignoreSearch } = {}) => { const k = [...m.keys()].find((x) => (ignoreSearch ? bare(x) === bare(key(r)) : x === key(r))); return k === undefined ? undefined : new Response(m.get(k).body, { status: m.get(k).status }); },
    };
  };
  const net = { site, down: false, full: false, hang: false };
  const scope = {
    URL, Response, Set, Map, Date: { now: () => clock.now }, setTimeout: (fn, ms, ...a) => setTimeout(fn, ms > 1000 ? 5 : ms, ...a), clearTimeout, location: { origin: ORIGIN }, Promise,
    Request: class { constructor(url, init = {}) { Object.assign(this, { url, method: 'GET', ...init }); } },
    caches: {
      open: async (n) => cacheOf(n), keys: async () => [...stores.keys()], delete: async (n) => stores.delete(n),
      match: async (r, o) => { for (const n of stores.keys()) { const hit = await cacheOf(n).match(r, o); if (hit) return hit; } return undefined; },
    },
    fetch: async (r) => {
      const url = key(r), path = new URL(url).pathname;
      fetched.push(path);
      if (net.hang) return new Promise(() => {});
      const v = net.site[path === '/index.html' ? '/' : path];
      if (net.down || v === 'down') throw new TypeError('Failed to fetch');
      if (typeof v === 'number') return new Response('', { status: v });
      if (v === undefined) return new Response('Not found', { status: 404 });
      const res = new Response(v, { status: 200 });
      if (path === '/index.html') Object.defineProperty(res, 'redirected', { value: true });
      return res;
    },
  };
  const clock = { now: 0 };
  scope.self = { registration: { scope: ORIGIN + '/' }, addEventListener: (t, f) => { listeners[t] = f; }, skipWaiting: async () => {}, clients: { claim: async () => {} } };
  vm.runInNewContext(SRC, scope);
  const life = async (type) => { let p; listeners[type]({ waitUntil: (x) => { p = x; } }); await p; };
  let pageNo = 0;
  /** A request as the page makes it: resolves { status, body } after the background work; undefined: not handled. */
  async function get(path, { client = 'c0', navigate = false } = {}) {
    const waits = [];
    let answer;
    const id = navigate ? `c${++pageNo}` : client;
    listeners.fetch({
      request: { url: new URL(path, ORIGIN).href, method: 'GET', mode: navigate ? 'navigate' : 'cors' }, clientId: navigate ? '' : id, resultingClientId: navigate ? id : '',
      respondWith: (p) => { answer = Promise.resolve(p); }, waitUntil: (p) => waits.push(p),
    });
    if (!answer) return undefined;
    const res = await answer;
    const out = { status: res.status, body: await res.clone().text(), client: id, redirected: res.redirected };
    await Promise.all(waits);
    return out;
  }
  return { net, stores, life, get, clock, fetched, keys: () => [...(stores.get(CACHE)?.keys() || [])] };
}
const version = (v) => Object.fromEntries(CORE.map((f) => [f === './' ? '/' : '/' + f, `${f}@${v}`]));
const installed = async (v = 1) => { const b = browser(version(v)); await b.life('install'); await b.life('activate'); return b; };

test('installs and works offline, also for shared links (?track=, ?room=) and /index.html', async () => {
  const b = await installed();
  assert.equal(b.keys().length, CORE.length);
  b.net.down = true;
  for (const path of ['/', '/index.html', '/?track=abc123', '/?room=ABCD', '/index.html?track=x']) {
    const r = await b.get(path, { navigate: true });
    assert.deepEqual([r.status, r.body, r.redirected], [200, './@1', false], path);
  }
  assert.equal((await b.get('/js/main.js')).body, 'js/main.js@1');
  await assert.rejects(b.get('/js/unknown.js'), /Failed to fetch/);
  assert.equal(await b.get('/api/top'), undefined, 'scores are never answered from a cache');
});

test('one missing file does not stop the install', async () => {
  const b = browser({ ...version(1), '/js/critters.js': 404 });
  await b.life('install');
  assert.equal(b.keys().length, CORE.length - 1);
});

test('an update whose download breaks off keeps the old version whole', async () => {
  for (const broken of ['down', 503]) {
    const b = browser({ ...version(2), '/js/world.js': broken });
    b.stores.set('railquest-v1', new Map([[ORIGIN + '/', { body: 'old', status: 200 }]]));
    await assert.rejects(b.life('install'), /keeping the old version/);
    assert.ok(b.stores.has('railquest-v1'));
  }
});

test('old and new modules are never mixed offline: the saved copy changes all at once or not at all', async () => {
  const b = await installed();
  b.clock.now = 1e6;
  b.net.site = { ...version(2), '/js/world.js': 'down' }; // the connection is bad while the new version loads
  assert.equal((await b.get('/', { navigate: true })).body, './@2');
  assert.equal((await b.get('/js/main.js')).body, 'js/main.js@2');
  b.net.down = true;
  const p = await b.get('/', { navigate: true });
  const bodies = [p.body];
  for (const f of CORE.filter((x) => x !== './')) bodies.push((await b.get('/' + f, { client: p.client })).body);
  assert.deepEqual(new Set(bodies.map((x) => x.split('@')[1])), new Set(['1']), 'all of the old version');
  // the next good visit brings the whole new version
  Object.assign(b.net, { down: false, site: version(2) });
  b.clock.now = 2e6;
  await b.get('/', { navigate: true });
  assert.deepEqual(new Set([...b.stores.get(CACHE).values()].map((x) => x.body.split('@')[1])), new Set(['2']));
});

test('a page opened from the saved copy gets its modules from it, even when the network is back half-way', async () => {
  const b = await installed();
  b.net.down = true;
  const p = await b.get('/', { navigate: true });
  Object.assign(b.net, { down: false, site: version(2) });
  assert.equal((await b.get('/js/main.js', { client: p.client })).body, 'js/main.js@1');
});

test('a network that never answers: the saved page opens after a moment', async () => {
  const b = await installed();
  b.net.hang = true;
  const p = await b.get('/?room=ABCD', { navigate: true });
  assert.equal(p.body, './@1');
  assert.equal((await b.get('/js/main.js', { client: p.client })).body, 'js/main.js@1');
});

test('the cache does not grow with every link, and a full disk does not break the page', async () => {
  const b = await installed();
  const n = b.keys().length;
  for (let i = 0; i < 30; i++) {
    b.clock.now += 1e6;
    assert.equal((await b.get(`/?track=${i}`, { navigate: true })).status, 200);
    await b.get(`/js/main.js?x=${i}`);
    await b.get(`/icons/icon-192.png?x=${i}`);
  }
  assert.equal(b.keys().length, n);
  b.net.full = true;
  b.net.site['/icons/new.png'] = 'new';
  b.clock.now += 1e6;
  assert.equal((await b.get('/', { navigate: true })).status, 200);
  assert.equal((await b.get('/icons/new.png')).body, 'new');
});

test('only old game caches go on activation; the 28 MB voice model stays', async () => {
  const b = browser(version(2));
  b.stores.set('railquest-v1', new Map());
  b.stores.set('railquest-voice-v1', new Map([[ORIGIN + '/models/en-cmd.tar.gz?v=1', { body: 'model', status: 200 }]]));
  await b.life('install');
  await b.life('activate');
  assert.deepEqual([...b.stores.keys()].sort(), [CACHE, 'railquest-voice-v1'].sort());
  b.net.down = true;
  assert.equal((await b.get('/models/en-cmd.tar.gz?v=1')).body, 'model');
});
