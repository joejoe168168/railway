// Leaderboards, shared by server.js (Node) and worker.js (Cloudflare Durable Object).
// store: { get(key) -> Promise<value>, put(key, value) -> Promise }.
//
// Boards: "L<n>" = Adventure level n, "D<yyyy-mm-dd>" = daily challenge, "game" = whole Adventure
// (total stars, then total of best times), "rush" = most puzzles solved in a 2-minute Rush (then
// the clock time of the last one). Each board keeps its best 100 entries.
import { TOTAL_LEVELS } from './public/js/level.js';

const KEEP = 100;
const BOARD = /^(L[1-9]\d{0,2}|D\d{4}-\d\d-\d\d|rush)$/;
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
  return true;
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
  for (const k of ['stars', 'solved']) if (body[k] !== undefined && body[k] !== null && !isNum(body[k])) return `bad field: ${k}`;
  return null;
}
// sort: more puzzles (Rush), more stars, then faster
const better = (a, b) => (b.solved || 0) - (a.solved || 0) || (b.stars || 0) - (a.stars || 0) || a.time - b.time;

export function createScores(store) {
  const load = async (board) => (await store.get('b:' + board)) || [];

  async function top(board, player) {
    if (board !== 'game' && !validBoard(board)) return { error: 'bad board' };
    if (player !== null && player !== undefined && !validPlayer(player)) return { error: 'bad player' };
    const list = await load(board);
    const i = list.findIndex((e) => e.player === player);
    const strip = ({ name, time, stars, levels, solved }) => ({ name, time, stars, levels, solved });
    return { board, top: list.slice(0, 10).map(strip), me: i >= 0 ? { rank: i + 1, ...strip(list[i]) } : null, count: list.length };
  }

  async function submit(body) {
    // Shape and primitive types first: nothing below may coerce a client value that could throw
    // (e.g. {"name":{"toString":1}} makes String() throw) or turn into something else ("12" → 12).
    const bad = badFields(body);
    if (bad) return { error: bad };
    const { board, player } = body;
    const name = (body.name ?? '').replace(/[<>]/g, '').trim().slice(0, 16) || 'Engineer';
    const time = Math.round(body.time * 10) / 10;
    const { stars, solved } = body;
    const rush = board === 'rush';
    if (rush ? !(Number.isInteger(solved) && solved >= 1 && solved <= 200 && time > 0 && time <= 120)
      : !(time >= 1 && time <= 3600) || ![1, 2, 3].includes(stars)) return { error: 'bad score' };

    const list = await load(board);
    const old = list.find((e) => e.player === player);
    const entry = rush ? { player, name, time, solved } : { player, name, time, stars };
    if (!old || better(entry, old) < 0) {
      const next = list.filter((e) => e.player !== player);
      next.push(entry);
      next.sort(better);
      await store.put('b:' + board, next.slice(0, KEEP));
      if (board.startsWith('L')) await updateGame(player, name, Number(board.slice(1)), entry);
    } else if (old.name !== name) {
      old.name = name;
      await store.put('b:' + board, list);
    }
    return top(board, player);
  }

  // Whole-game board: each player's best stars and time on every level, added up.
  async function updateGame(player, name, level, entry) {
    const key = 'p:' + player;
    const mine = (await store.get(key)) || {};
    const prev = mine[level];
    if (!prev || better(entry, prev) < 0) mine[level] = { time: entry.time, stars: entry.stars };
    await store.put(key, mine);
    const vals = Object.values(mine);
    const sum = { player, name, stars: vals.reduce((a, v) => a + v.stars, 0), time: Math.round(vals.reduce((a, v) => a + v.time, 0) * 10) / 10, levels: vals.length };
    const list = (await load('game')).filter((e) => e.player !== player);
    list.push(sum);
    list.sort(better);
    await store.put('b:game', list.slice(0, KEEP));
  }

  /** Handle GET /api/top?board=..&player=.. and POST /api/score. Returns [status, json]; errors are 4xx. */
  async function handle(method, path, params, body) {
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
