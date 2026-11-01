// Leaderboards, shared by server.js (Node) and worker.js (Cloudflare Durable Object).
// store: { get(key) -> Promise<value>, put(key, value) -> Promise }.
//
// Boards: "L<n>" = Adventure level n, "D<yyyy-mm-dd>" = daily challenge, "game" = whole Adventure
// (total stars, then total of best times). Each board keeps its best 100 entries.
const KEEP = 100;
const BOARD = /^(L([1-9]|[1-9]\d)|D\d{4}-\d\d-\d\d)$/;
const PLAYER = /^[a-z0-9]{8,32}$/;
const better = (a, b) => b.stars - a.stars || a.time - b.time; // sort: more stars, then faster

export function createScores(store) {
  const load = async (board) => (await store.get('b:' + board)) || [];

  async function top(board, player) {
    if (board !== 'game' && !BOARD.test(board)) return { error: 'bad board' };
    const list = await load(board);
    const i = list.findIndex((e) => e.player === player);
    const strip = ({ name, time, stars, levels }) => ({ name, time, stars, levels });
    return { board, top: list.slice(0, 10).map(strip), me: i >= 0 ? { rank: i + 1, ...strip(list[i]) } : null, count: list.length };
  }

  async function submit(body) {
    const { board, player } = body || {};
    const name = String(body?.name || 'Engineer').replace(/[<>]/g, '').trim().slice(0, 16) || 'Engineer';
    const time = Math.round(Number(body?.time) * 10) / 10;
    const stars = Number(body?.stars);
    if (!BOARD.test(board || '') || !PLAYER.test(player || '')) return { error: 'bad request' };
    if (!(time >= 1 && time <= 3600) || ![1, 2, 3].includes(stars)) return { error: 'bad score' };

    const list = await load(board);
    const old = list.find((e) => e.player === player);
    const entry = { player, name, time, stars };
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

  /** Handle GET /api/top?board=..&player=.. and POST /api/score. Returns [status, json]. */
  async function handle(method, path, params, body) {
    if (method === 'GET' && path === '/api/top') return [200, await top(params.get('board') || 'game', params.get('player'))];
    if (method === 'POST' && path === '/api/score') {
      const r = await submit(body);
      return [r.error ? 400 : 200, r];
    }
    return [404, { error: 'not found' }];
  }

  return { top, submit, handle };
}
