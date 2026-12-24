// server.js: voice model archives joined from their parts (manifest and rules in models.js), streamed part by
// part (never buffered whole), only when every part is present at its exact manifest size.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { modelParts, MODEL_PARTS, MODEL_CACHE, NO_STORE } from './models.js';

/** Resolves when `res` can take more data, or has closed (a client that went away). */
const writable = (res) => new Promise((resolve) => {
  const done = () => { res.off('drain', done); res.off('close', done); resolve(); };
  res.on('drain', done);
  res.on('close', done);
});

/**
 * Serve archive `name` from directory `dir` on `res`. Returns false when `name` is not in the manifest (the
 * caller serves it as a normal file). A missing part or a part of the wrong size is a logged 503 no-store;
 * otherwise 200 with the manifest total as Content-Length and the immutable cache. A part that changes size
 * while streaming destroys the response, so the client never gets a short body that looks complete.
 * headOnly: a HEAD request, answered without reading the 28 MB.
 */
export async function serveModel(res, dir, name, manifest = MODEL_PARTS, log = console, headOnly = false) {
  const sizes = modelParts(name, manifest);
  if (!sizes) return false;
  const files = sizes.map((_, i) => join(dir, `${name}.part${i}`));
  const found = await Promise.all(files.map((f) => stat(f).then((s) => (s.isFile() ? s.size : -1), () => -1)));
  const wrong = found.findIndex((size, i) => size !== sizes[i]);
  if (wrong >= 0) {
    log.error(`[models] ${name}: part ${wrong} is ${found[wrong] < 0 ? 'missing' : `${found[wrong]} bytes, expected ${sizes[wrong]}`}`);
    res.writeHead(503, { 'Content-Type': 'text/plain', 'Cache-Control': NO_STORE }).end('Voice model unavailable');
    return true;
  }
  res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Length': sizes.reduce((a, b) => a + b, 0), 'Cache-Control': MODEL_CACHE });
  if (headOnly) { res.end(); return true; }
  try {
    for (let i = 0; i < files.length; i++) {
      let n = 0;
      for await (const chunk of createReadStream(files[i])) {
        if (res.destroyed) return true;
        n += chunk.length;
        if (n > sizes[i]) break;
        if (!res.write(chunk)) await writable(res);
      }
      if (n !== sizes[i]) throw new Error(`part ${i} changed size while streaming`);
    }
    res.end();
  } catch (e) {
    log.error(`[models] ${name}: ${e.message}`);
    res.destroy();
  }
  return true;
}
