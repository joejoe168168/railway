// Leaderboards, shared by server.js (Node) and worker.js (Cloudflare Durable Object).
// store: { get(key) -> Promise<value>, put(key, value) -> Promise }.
//
// Boards: "L<n>" = Adventure level n (more stars, then faster), "D<yyyy-mm-dd>" = daily challenge
// (fastest time, then more stars, then the earlier submission), "game" = whole Adventure
// (total stars, then total of best times), "rush" = most puzzles solved in a 2-minute Rush (then
// the clock time of the last one). Each board keeps its best 100 entries.
import { TOTAL_LEVELS } from './public/js/level.js';

const KEEP = 100;
// Mini-game boards (public/js/arcade.js, the ranked ones): most points, then the quicker game.
export const ARCADE_BOARDS = ['A-signal', 'A-snake', 'A-twist', 'A-endless'];
export const MAX_ARCADE_SCORE = 1_000_000;
const BOARD = /^(L[1-9]\d{0,2}|D\d{4}-\d\d-\d\d|rush|A-[a-z]{1,12})$/;
const isArcade = (board) => board.startsWith('A-');
export const PLAYER = /^[a-z0-9]{8,32}$/;

/** A board you can submit to: L1..L<TOTAL_LEVELS> (every Adventure level), a real daily date, or rush. */
export function validBoard(board) {
  if (typeof board !== 'string' || !BOARD.test(board)) return false;
  if (board[0] === 'L') return Number(board.slice(1)) <= TOTAL_LEVELS;
  if (board[0] === 'D') {
    const day = board.slice(1);
    const d = new Date(day + 'T00:00:00Z');
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day;
  }
  if (isArcade(board)) return ARCADE_BOARDS.includes(board);
  return true;
}
/** How many days either side of the server's UTC date a Daily board takes new scores. */
export const DAILY_WINDOW_DAYS = 1;
const DAY_MS = 86_400_000;
/**
 * Whether Daily board `board` ("D<yyyy-mm-dd>", already validBoard) takes submits at time `now` (ms): its
 * date is within DAILY_WINDOW_DAYS of the server's UTC date. The client names the Daily by its local date,
 * which is never more than one day from the UTC date (UTC-12..UTC+14), so every real player is inside;
 * an arbitrary date-shaped id cannot create a board. Reading any valid date stays allowed (reads store nothing).
 */
export function dailyOpen(board, now = Date.now()) {
  const day = Date.parse(board.slice(1) + 'T00:00:00Z');
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  return Math.abs(day - today) <= DAILY_WINDOW_DAYS * DAY_MS;
}
export const validPlayer = (player) => typeof player === 'string' && PLAYER.test(player);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
/**
 * Why a POST /api/score body is malformed (an error string), or null when its shape is right: a plain
 * object with a valid board and player, `time` a finite number, `name` a string (or absent / null),
 * `stars` / `solved` finite numbers (or absent / null). Ranges are checked later by submit().
 */
export function badFields(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return 'bad request';
  if (!validBoard(body.board) || !validPlayer(body.player)) return 'bad request';
  if (body.name !== undefined && body.name !== null && typeof body.name !== 'string') return 'bad field: name';
  if (!isNum(body.time)) return 'bad field: time';
  for (const k of ['stars', 'solved', 'score']) if (body[k] !== undefined && body[k] !== null && !isNum(body[k])) return `bad field: ${k}`;
  return null;
}
// Adventure levels, the whole-game board and Rush: more puzzles (Rush), more stars, then faster.
const better = (a, b) => (b.score || 0) - (a.score || 0) || (b.solved || 0) - (a.solved || 0) || (b.stars || 0) - (a.stars || 0) || a.time - b.time;
// Daily Challenge: fastest time, then more stars. Equal rows keep their stored order (Array#sort is
// stable and a new or improved entry is pushed last), so the earlier submission stays ahead.
const dailyBetter = (a, b) => a.time - b.time || (b.stars || 0) - (a.stars || 0);
const isDaily = (board) => board[0] === 'D';
/** The ranking order of a board. */
export const orderFor = (board) => (isDaily(board) ? dailyBetter : better);

// ---------------- POST bodies (shared by server.js and worker.js) ----------------
/** Largest POST /api/score body, in bytes (a real score is ~100 bytes). Both adapters enforce it while reading. */
export const MAX_BODY_BYTES = 4096;
/** The answer to a body over MAX_BODY_BYTES, on both adapters. */
export const TOO_LARGE = [413, { error: 'body too large' }];

/** The answer to a player (address) that sends scores faster than anyone can play. */
export const TOO_MANY = [429, { error: 'too many scores, try again in a moment' }];
/**
 * Limits submits per address: `burst` at once, then `perSec` (a whole class behind one address fits in easily).
 * Every new player id stores a record for ever, so without a limit one script could grow the store without end.
 * Returns allow(address) → boolean. Addresses whose budget is full again are forgotten.
 */
export function createLimiter({ burst = 120, perSec = 2, now = () => Date.now(), maxKeys = 10_000 } = {}) {
  const seen = new Map(); // address -> { left, at }
  return (address) => {
    const key = String(address || ''), t = now();
    if (!seen.has(key) && seen.size >= maxKeys) {
      for (const [k, b] of seen) if (b.left + ((t - b.at) / 1000) * perSec >= burst) seen.delete(k);
      if (seen.size >= maxKeys) seen.delete(seen.keys().next().value);
    }
    const b = seen.get(key) || { left: burst, at: t };
    b.left = Math.min(burst, b.left + (Math.max(0, t - b.at) / 1000) * perSec);
    b.at = t;
    seen.set(key, b);
    if (b.left < 1) return false;
    b.left -= 1;
    return true;
  };
}

/**
 * Collects a request body's bytes, at most `limit` of them, and decodes UTF-8 once at the end (a character
 * split across chunks stays whole). add(chunk) → false once the body is over the limit (stop reading; the
 * answer is TOO_LARGE). json() → the parsed body, or null when it is not valid UTF-8 JSON (a 400 later).
 */
export function bodyReader(limit = MAX_BODY_BYTES) {
  let parts = [], size = 0, over = false;
  return {
    get over() { return over; },
    /** A declared Content-Length over the limit is refused before any byte is read. */
    declare(length) { if (Number(length) > limit) { over = true; parts = []; } return !over; },
    add(chunk) {
      if (over) return false;
      const bytes = typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
      size += bytes.byteLength;
      if (size > limit) { over = true; parts = []; return false; }
      parts.push(bytes);
      return true;
    },
    json() {
      if (over) return null;
      const all = new Uint8Array(size);
      let at = 0;
      for (const p of parts) { all.set(p, at); at += p.byteLength; }
      try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(all)); } catch { return null; }
    },
  };
}

/**
 * Batches a submit's writes. With store.putAll (the Durable Object: one atomic multi-key put) they land
 * together or not at all; otherwise they are written in order (level board, player record, game board).
 */
function batch(store) {
  const writes = new Map();
  return {
    put: (k, v) => { writes.set(k, v); },
    async commit() {
      if (!writes.size) return;
      if (store.putAll) { await store.putAll(Object.fromEntries(writes)); return; }
      for (const [k, v] of writes) await store.put(k, v);
    },
  };
}

/** opts.now: the clock for the Daily submit window (ms; tests inject one). */
export function createScores(store, { now = () => Date.now() } = {}) {
  // Daily boards stored before the fastest-first rule were sorted stars-first; re-sort them on every read
  // (at most KEEP rows) so old data ranks correctly, and the next write stores the corrected order.
  const load = async (board) => {
    const list = (await store.get('b:' + board)) || [];
    return isDaily(board) ? list.slice().sort(dailyBetter) : list;
  };

  async function top(board, player) {
    if (board !== 'game' && !validBoard(board)) return { error: 'bad board' };
    if (player !== null && player !== undefined && !validPlayer(player)) return { error: 'bad player' };
    const list = await load(board);
    const i = list.findIndex((e) => e.player === player);
    const strip = ({ name, time, stars, levels, solved, score }) => ({ name, time, stars, levels, solved, score });
    return { board, top: list.slice(0, 10).map(strip), me: i >= 0 ? { rank: i + 1, ...strip(list[i]) } : null, count: list.length };
  }

  async function submit(body) {
    // Shape and primitive types first: nothing below may coerce a client value that could throw
    // (e.g. {"name":{"toString":1}} makes String() throw) or turn into something else ("12" → 12).
    const bad = badFields(body);
    if (bad) return { error: bad };
    const { board, player } = body;
    if (board[0] === 'D' && !dailyOpen(board, now())) return { error: 'daily closed' };
    const name = (body.name ?? '').replace(/[<>]/g, '').trim().slice(0, 16).replace(/[\ud800-\udbff]$/, '') || 'Engineer'; // never half an emoji
    const time = Math.round(body.time * 10) / 10;
    const { stars, solved, score } = body;
    const rush = board === 'rush', arcade = isArcade(board);
    if (arcade ? !(Number.isInteger(score) && score >= 1 && score <= MAX_ARCADE_SCORE && time > 0 && time <= 86400)
      : rush ? !(Number.isInteger(solved) && solved >= 1 && solved <= 200 && time > 0 && time <= 120)
      : !(time >= 1 && time <= 3600) || ![1, 2, 3].includes(stars)) return { error: 'bad score' };

    const list = await load(board);
    const old = list.find((e) => e.player === player);
    const entry = arcade ? { player, name, time, score } : rush ? { player, name, time, solved } : { player, name, time, stars };
    const w = batch(store);
    const order = orderFor(board);
    let best = entry; // this player's best on the board once this submit is stored
    if (!old || order(entry, old) < 0) {
      const next = list.filter((e) => e.player !== player);
      next.push(entry);
      next.sort(order);
      w.put('b:' + board, next.slice(0, KEEP));
    } else {
      best = old;
      if (old.name !== name) {
        old.name = name;
        w.put('b:' + board, list);
      }
    }
    // Every Adventure submit reconciles the player's record and the whole-game board from the best level
    // score, not only an improving one: if an earlier submit stored its level entry and then failed before
    // the aggregates (a 500), resending the same score repairs them instead of finding "nothing new".
    if (board.startsWith('L')) await reconcileGame(w, player, name, Number(board.slice(1)), best);
    await w.commit();
    return top(board, player);
  }

  // Whole-game board: each player's best stars and time on every level, added up. Writes only what changed.
  async function reconcileGame(w, player, name, level, best) {
    const key = 'p:' + player;
    const mine = (await store.get(key)) || {};
    const prev = mine[level];
    if (!prev || better(best, prev) < 0) {
      mine[level] = { time: best.time, stars: best.stars };
      w.put(key, mine);
    }
    const vals = Object.values(mine);
    const sum = { player, name, stars: vals.reduce((a, v) => a + v.stars, 0), time: Math.round(vals.reduce((a, v) => a + v.time, 0) * 10) / 10, levels: vals.length };
    // Replace the player's row where it stands (a newcomer goes last), then stable-sort. A sum whose sort keys
    // are unchanged (an identical retry, a new name) therefore keeps its place among tied rows and cannot be
    // pushed behind them, or past the KEEP cutoff; an improved sum still moves up, behind rows it now ties
    // (they reached that score first).
    const list = await load('game');
    const next = list.slice();
    const at = next.findIndex((e) => e.player === player);
    if (at >= 0) next[at] = sum;
    else next.push(sum);
    next.sort(better);
    const kept = next.slice(0, KEEP);
    if (JSON.stringify(kept) !== JSON.stringify(list)) w.put('b:game', kept);
  }

  /** Handle GET /api/top?board=..&player=.. and POST /api/score. Returns [status, json]; errors are 4xx. */
  async function handle(method, path, params, body) {
    if (method === 'HEAD') method = 'GET'; // the same headers; the adapter leaves out the body
    if (path === '/api/top') {
      if (method !== 'GET') return [405, { error: 'method not allowed' }];
      // the whole-game board only when `board` is absent; an explicit empty (or any invalid) board is a 400
      const board = params.has('board') ? params.get('board') : 'game';
      const r = await top(board, params.get('player'));
      return [r.error ? 400 : 200, r];
    }
    if (path === '/api/score') {
      if (method !== 'POST') return [405, { error: 'method not allowed' }];
      const r = await submit(body);
      return [r.error ? 400 : 200, r];
    }
    return [404, { error: 'not found' }];
  }

  return { top, submit, handle };
}
