// Leaderboard storage for server.js (Node only; worker.js uses Durable Object storage): one JSON file.
//
// Every save is durable before it resolves: the whole object is written to <file>.tmp, fsynced, then renamed
// over <file> (an atomic replacement: a crash leaves either the old or the new file, never half of one), and
// the directory is fsynced so the rename itself survives a power cut. Saves run one at a time, in order.
// The in-memory copy only changes once its save has succeeded, so a failed save changes nothing (the caller
// sees the error and answers 5xx) and reads never show a score that is not on disk.
import { open, readFile, rename, mkdir, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * The saved object, or {} when there is no file yet. A file that is not a JSON object (truncated, garbage,
 * empty) is never silently dropped: it is renamed to <file>.corrupt-<ms> and logged, then the server starts
 * with empty leaderboards. Any other read error (permissions, a directory in the way) is thrown: starting
 * empty and then overwriting a file we could not read would lose it.
 */
export async function loadStore(file, log = console) {
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return {};
    throw e;
  }
  try {
    const data = JSON.parse(text);
    if (isObject(data)) return data;
  } catch { /* corrupt: kept below */ }
  const backup = `${file}.corrupt-${Date.now()}`;
  await rename(file, backup);
  log.error(`[scores] ${file} is not a valid scores file; moved it to ${backup} and started with empty leaderboards`);
  return {};
}

/** Write `text` to `file` atomically and durably (temp file + fsync + rename + directory fsync). */
export async function writeAtomic(file, text) {
  const dir = dirname(file);
  await mkdir(dir, { recursive: true });
  const tmp = `${file}.tmp`;
  let fh;
  try {
    fh = await open(tmp, 'w');
    await fh.writeFile(text);
    await fh.sync();
    await fh.close();
    fh = null;
    await rename(tmp, file);
  } catch (e) {
    if (fh) await fh.close().catch(() => {});
    await unlink(tmp).catch(() => {});
    throw e;
  }
  // the rename is only durable once the directory entry is (best effort: not every platform can fsync a dir)
  try {
    const d = await open(dir, 'r');
    try { await d.sync(); } finally { await d.close(); }
  } catch { /* ignore */ }
}

/**
 * The store scores.js expects ({ get, put, putAll }) over `data`, saved to `file`. get() returns a copy
 * (scores.js edits what it loads before deciding to write it); putAll() resolves once the save is on disk
 * and rejects, leaving memory unchanged, when it fails.
 */
export function createFileStore(file, data = {}, write = writeAtomic) {
  let queue = Promise.resolve();
  function putAll(entries) {
    const copy = structuredClone(entries);
    const run = queue.then(async () => {
      await write(file, JSON.stringify({ ...data, ...copy }));
      Object.assign(data, copy);
    });
    queue = run.catch(() => {});
    return run;
  }
  return {
    get: async (k) => (Object.hasOwn(data, k) ? structuredClone(data[k]) : undefined),
    put: (k, v) => putAll({ [k]: v }),
    putAll,
  };
}

/** Runs async jobs one at a time, in call order (a failed job does not stop the next). */
export function serial() {
  let queue = Promise.resolve();
  return (fn) => {
    const run = queue.then(fn);
    queue = run.catch(() => {});
    return run;
  };
}
