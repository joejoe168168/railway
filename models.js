// Voice model archives, served by worker.js (this file) and server.js (models-node.js).
//
// Cloudflare allows at most 25 MiB per static file, so each archive is stored as public/models/<name>.partN
// and joined on request. MODEL_PARTS is the explicit manifest: the exact part count and byte size of every
// part (taken from the files in public/models; tests/batch-c.test.mjs checks they still match). An archive is
// only served, with a long immutable cache, when every part is present at its exact size; otherwise the
// answer is a 503 with Cache-Control: no-store, so a partial archive is never cached. Update this manifest
// (and the client's ?v=) whenever a model file changes.
export const MODEL_PARTS = Object.freeze({
  'en-cmd.tar.gz': Object.freeze([20000000, 8305988]),
});

export const MODEL_CACHE = 'public, max-age=31536000, immutable';
export const NO_STORE = 'no-store';

/** The expected part sizes of archive `name` (e.g. "en-cmd.tar.gz"), or null when it is not in the manifest. */
export function modelParts(name, manifest = MODEL_PARTS) {
  return typeof name === 'string' && Object.hasOwn(manifest, name) ? manifest[name] : null;
}

const unavailable = () => new Response('Voice model unavailable', { status: 503, headers: { 'Content-Type': 'text/plain', 'Cache-Control': NO_STORE } });

/**
 * worker.js: /models/<name>.tar.gz joined from its parts (fetched with `assets.fetch`). Every part must answer
 * ok, and a part that declares a Content-Length must declare the manifest size, before anything is sent;
 * else 503 no-store. The joined body has the manifest total as its length (FixedLengthStream on Workers) and
 * each part's bytes are counted while streaming: a part that turns out short or long aborts the stream, so
 * the client sees a failed download (never a complete-looking short one) and nothing is cached.
 */
export async function joinParts(assets, url, manifest = MODEL_PARTS) {
  const sizes = modelParts(url.pathname.slice('/models/'.length), manifest);
  if (!sizes) return new Response('Not found', { status: 404, headers: { 'Cache-Control': NO_STORE } });
  const parts = await Promise.all(sizes.map((_, i) => assets.fetch(new URL(`${url.pathname}.part${i}`, url)).catch(() => null)));
  const fits = (r, i) => r && r.ok && r.body && (!r.headers.has('Content-Length') || Number(r.headers.get('Content-Length')) === sizes[i]);
  if (!parts.every(fits)) {
    for (const r of parts) r?.body?.cancel().catch(() => {});
    return unavailable();
  }
  const total = sizes.reduce((a, b) => a + b, 0);
  const { readable, writable } = typeof FixedLengthStream === 'function' ? new FixedLengthStream(total) : new TransformStream();
  (async () => {
    const out = writable.getWriter();
    let i = 0;
    try {
      for (; i < parts.length; i++) {
        const reader = parts[i].body.getReader();
        let n = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          n += value.byteLength;
          if (n > sizes[i]) { reader.cancel().catch(() => {}); break; }
          await out.write(value);
        }
        if (n !== sizes[i]) throw new Error(`voice model part ${i} is ${n} bytes, expected ${sizes[i]}`);
      }
      await out.close();
    } catch (e) {
      for (const r of parts.slice(i + 1)) r.body.cancel().catch(() => {});
      await out.abort(e).catch(() => {});
    }
  })();
  return new Response(readable, { headers: { 'Content-Type': 'application/gzip', 'Content-Length': String(total), 'Cache-Control': MODEL_CACHE } });
}
