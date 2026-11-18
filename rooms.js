// Online room logic, shared by the Node server (server.js) and the Cloudflare Worker (worker.js).
// A "socket" is anything with send(string) (and optionally close(code, reason)); the host calls
// open/message/close. Nothing in here may throw out to the socket callbacks.
//
// Protocol (JSON text frames, every message has a string `t`):
//   client -> server
//     create   { name?, avatar? }                 make a room, you are host
//     join     { code, name?, avatar? }           join by 4-letter code
//     profile  { name?, avatar? }                 change your name / avatar while in a room
//     settings { difficulty?, rounds?, superSec?, pick? }   host only, not while playing
//              pick: { type: 'random' }           a fresh random puzzle of `difficulty` each round
//                    { type: 'level', level: n }  Adventure level n (1..TOTAL_LEVELS); round k plays
//                                                 level n+k-1 (wrapping), so rounds differ
//     start | next | lobby                        host only
//     progress { filled, total, status }          only while playing
//     run      { choices: ['S'|'L'|'R'|null...], round? }  train sent; checked against the level
//     arrived  { round }                          train reached the station (client `time` ignored)
//     ping     { c? }                             -> pong { now, c }
//     leave
//   server -> client
//     hello    { id, v, now }
//     room     { code, hostId, players, standings, difficulty, rounds, superSec, pick, round, state,
//                seed, level, startAt, now, last, maxPlayers }   full snapshot (also after host handoff)
//     round    { round, rounds, seed, level, difficulty, superSec, pick, startAt, now, players, standings }
//     progress { id, filled, total, status }
//     run      { id, choices, round }
//     standings{ round, standings, now }
//     roundOver{ winnerId, winnerName, winnerAvatar, time, round, rounds, final, players, standings }
//     rejected { what: 'run'|'arrived', reason }
//     left     { id, name }
//     error    { msg }
//     pong     { now, c }
//
// Win checks (server-authoritative): each round has a server `startAt` (epoch ms, after the shared
// countdown). A `run` is only accepted while playing, after startAt, for the current round; the server
// rebuilds the round's level and simulates the choices. `arrived` only counts if this player's latest
// run this round reaches the station and enough server time has passed for the train to drive the
// route. The first valid arrival (in server receive order) wins; its time is server time - startAt.
import { generateLevel, campaignParams, randomParams, simulate, TOTAL_LEVELS } from './public/js/level.js';

const COLORS = ['#e8453c', '#2f7fe0', '#2fb36b', '#f2a516'];
export const MAX_PLAYERS = 4;
export const PROTOCOL_VERSION = 2;
// The client counts 3-2-1-GO at 700 ms a step (main.js NET_STEP_MS) and unlocks on GO at `startAt`
// (server clock, net.serverNow()). Keep the two in step: 3 × 700 ms.
export const COUNTDOWN_MS = 2100;
export const MAX_MESSAGE_CHARS = 2048;
export const MAX_RELAYED_RUNS = 20; // per player per round
const RATE_PER_SEC = 15; // token bucket: sustained messages per second ...
const RATE_BURST = 40; // ... and burst size
const MAX_DROPS = 200; // a client that keeps flooding after this many dropped messages is disconnected
// Train speed in the client (world.js updateRun: VMAX 3.2 tiles/s at speed 1; online has no Turbo).
const TRAIN_VMAX = 3.2;
const TYPES = new Set(['create', 'join', 'profile', 'settings', 'start', 'next', 'lobby', 'progress', 'run', 'arrived', 'leave', 'ping']);
const STATUS = /^[a-z]{1,12}$/;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const int = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : null);

/** Player name: plain text, 1–16 chars, no markup or control characters. */
export function cleanName(v, fallback = 'Player') {
  if (typeof v !== 'string') return fallback;
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 16).trim();
  return s || fallback;
}

/** Avatar: an id like "fox" / "engine-3", or a short emoji. Anything else is dropped (null). */
export function cleanAvatar(v) {
  if (typeof v !== 'string') return null;
  if (/^[a-z0-9][a-z0-9_-]{0,23}$/i.test(v)) return v;
  if (v.length <= 16 && /^[\p{Extended_Pictographic}\p{Emoji_Component}‍️]+$/u.test(v)) return v;
  return null;
}

/** Host pick: { type: 'random' } or { type: 'level', level: 1..TOTAL_LEVELS }. null when invalid. */
export function cleanPick(v) {
  if (!isObj(v)) return null;
  if (v.type === 'random') return { type: 'random' };
  if (v.type === 'level') {
    const level = int(v.level, 1, TOTAL_LEVELS);
    return level ? { type: 'level', level } : null;
  }
  return null;
}

/** Lower bound (ms) for the train to drive a winning route, from the simulated steps. */
export function minRunMs(steps, factor) {
  let dist = 1.1; // the station tile plus the stop point past it (world.js buildRoute)
  for (const s of steps) dist += s.a === (s.b + 2) % 4 ? 1 : Math.PI / 4; // straight 1, curve a quarter circle
  return Math.max(0, (dist / TRAIN_VMAX) * 1000 * factor);
}

/**
 * opts (all optional, mainly for tests):
 *   now()          clock in epoch ms (Date.now)
 *   random()       0..1 (Math.random)
 *   countdownMs    time from `round` to startAt (COUNTDOWN_MS)
 *   minRunFactor   share of the ideal drive time a run must take before `arrived` counts (0.6)
 */
export function createRooms(opts = {}) {
  const now = opts.now || Date.now;
  const random = opts.random || Math.random;
  const countdownMs = opts.countdownMs ?? COUNTDOWN_MS;
  const minRunFactor = opts.minRunFactor ?? 0.6;
  const rooms = new Map();
  let nextId = 1;

  function makeCode() {
    const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    let c;
    do { c = Array.from({ length: 4 }, () => A[Math.floor(random() * A.length)]).join(''); } while (rooms.has(c));
    return c;
  }

  const send = (client, msg) => { try { client.socket.send(JSON.stringify(msg)); } catch { /* socket already closed */ } };
  const broadcast = (room, msg, except) => { for (const p of room.players) if (p !== except) send(p, msg); };
  const publicPlayers = (room) => room.players.map((p) => ({ id: p.id, name: p.name, color: p.color, avatar: p.avatar, score: p.score }));

  /** This round's status for a player (fresh object when they have not touched this round yet). */
  function roundOf(room, p) {
    if (!p.rs || p.rs.round !== room.round) p.rs = { round: room.round, status: 'build', filled: 0, total: room.gapCount || 0, runs: 0, relayed: 0, run: null, finishMs: null };
    return p.rs;
  }

  /** Live leaderboard: score, then this round's finish, then pieces placed, then join order. */
  function standings(room) {
    const rows = room.players.map((p, i) => {
      const rs = p.rs && p.rs.round === room.round ? p.rs : null;
      return {
        id: p.id, name: p.name, color: p.color, avatar: p.avatar, score: p.score,
        status: rs ? rs.status : (room.state === 'lobby' ? 'lobby' : 'build'),
        filled: rs ? rs.filled : 0, total: rs ? rs.total : room.gapCount || 0,
        time: rs && rs.finishMs !== null ? Math.round(rs.finishMs / 100) / 10 : null,
        order: i,
      };
    });
    rows.sort((a, b) => b.score - a.score || (a.time ?? Infinity) - (b.time ?? Infinity) || b.filled - a.filled || a.order - b.order);
    let rank = 0, prev = null;
    return rows.map((r, i) => {
      if (!prev || r.score !== prev.score) rank = i + 1;
      prev = r;
      const { order, ...row } = r;
      return { ...row, rank };
    });
  }

  function roomState(room) {
    return {
      t: 'room', code: room.code, hostId: room.hostId, players: publicPlayers(room), standings: standings(room),
      difficulty: room.difficulty, rounds: room.rounds, superSec: room.superSec, pick: room.pick,
      round: room.round, state: room.state, seed: room.seed, level: room.levelNo, startAt: room.startAt,
      now: now(), last: room.state === 'roundOver' || room.state === 'over' ? room.last : null, maxPlayers: MAX_PLAYERS,
    };
  }

  function roundMsg(room) {
    return {
      t: 'round', round: room.round, rounds: room.rounds, seed: room.seed, level: room.levelNo, difficulty: room.roundDifficulty,
      superSec: room.superSec, pick: room.pick, startAt: room.startAt, now: now(), players: publicPlayers(room), standings: standings(room),
    };
  }

  const broadcastStandings = (room) => broadcast(room, { t: 'standings', round: room.round, standings: standings(room), now: now() });

  function newRound(room) {
    room.round += 1;
    room.state = 'playing';
    room.winner = null;
    room.last = null;
    room.seed = Math.floor(random() * 2 ** 31);
    let params;
    if (room.pick.type === 'level') {
      room.levelNo = ((room.pick.level - 1 + room.round - 1) % TOTAL_LEVELS) + 1;
      params = campaignParams(room.levelNo);
    } else {
      room.levelNo = null;
      params = randomParams(room.difficulty, room.seed);
    }
    room.roundDifficulty = params.difficulty;
    try { room.levelData = generateLevel(params) || null; } catch { room.levelData = null; }
    room.gapCount = room.levelData ? room.levelData.gapCount : 0;
    room.startAt = now() + countdownMs;
    for (const p of room.players) roundOf(room, p);
    broadcast(room, roundMsg(room));
  }

  function leave(client) {
    const room = client.room;
    if (!room) return;
    room.players = room.players.filter((p) => p !== client);
    client.room = null;
    client.rs = null;
    if (!room.players.length) { rooms.delete(room.code); return; }
    // Host handoff: the next player becomes host and everyone gets a full snapshot (incl. the last
    // round result when between rounds), so the new host's client can show Next / Play again.
    if (room.hostId === client.id) room.hostId = room.players[0].id;
    broadcast(room, { t: 'left', id: client.id, name: client.name });
    broadcast(room, roomState(room));
  }

  function freeColor(room) {
    return COLORS.find((c) => !room.players.some((p) => p.color === c)) || COLORS[0];
  }

  function open(socket) {
    const client = { id: String(nextId++), socket, name: 'Player', avatar: null, room: null, score: 0, color: COLORS[0], rs: null, tokens: RATE_BURST, refillAt: now(), drops: 0 };
    send(client, { t: 'hello', id: client.id, v: PROTOCOL_VERSION, now: now() });
    return client;
  }

  /** Token bucket; false = drop this message. */
  function allow(client) {
    const t = now();
    client.tokens = Math.min(RATE_BURST, client.tokens + ((t - client.refillAt) / 1000) * RATE_PER_SEC);
    client.refillAt = t;
    if (client.tokens >= RATE_BURST) client.drops = 0; // calmed down: forgive earlier bursts
    if (client.tokens >= 1) { client.tokens -= 1; return true; }
    client.drops += 1;
    if (client.drops > MAX_DROPS) {
      leave(client);
      try { client.socket.close?.(1008, 'too many messages'); } catch { /* already closed */ }
    }
    return false;
  }

  const reject = (client, what, reason) => send(client, { t: 'rejected', what, reason });

  function message(client, raw) {
    try {
      if (!client || typeof raw !== 'string') return;
      if (!allow(client)) return;
      if (raw.length > MAX_MESSAGE_CHARS) { send(client, { t: 'error', msg: 'Message too large.' }); return; }
      let m;
      try { m = JSON.parse(raw); } catch { return; }
      if (!isObj(m) || typeof m.t !== 'string' || !TYPES.has(m.t)) return;
      handle(client, m);
    } catch {
      // A bad message must never take the socket (or the Durable Object) down.
    }
  }

  function handle(client, m) {
    const room = client.room;
    const isHost = !!room && room.hostId === client.id;
    switch (m.t) {
      case 'create': {
        leave(client);
        const r = { code: makeCode(), hostId: client.id, players: [], difficulty: 'easy', rounds: 5, superSec: 0, pick: { type: 'random' }, round: 0, state: 'lobby', winner: null, seed: 0, levelNo: null, roundDifficulty: 'easy', levelData: null, gapCount: 0, startAt: null, last: null };
        rooms.set(r.code, r);
        client.name = cleanName(m.name);
        client.avatar = cleanAvatar(m.avatar);
        client.score = 0;
        client.color = COLORS[0];
        client.rs = null;
        client.room = r;
        r.players.push(client);
        send(client, roomState(r));
        break;
      }
      case 'join': {
        const code = typeof m.code === 'string' ? m.code.toUpperCase().trim() : '';
        const r = /^[A-Z]{4}$/.test(code) ? rooms.get(code) : null;
        if (!r) { send(client, { t: 'error', msg: 'Room not found. Check the code.' }); break; }
        if (r === room) { send(client, roomState(r)); break; }
        if (r.players.length >= MAX_PLAYERS) { send(client, { t: 'error', msg: 'Room is full (max 4 players).' }); break; }
        leave(client);
        client.name = cleanName(m.name);
        client.avatar = cleanAvatar(m.avatar);
        client.score = 0;
        client.color = freeColor(r);
        client.rs = null;
        client.room = r;
        r.players.push(client);
        if (r.state === 'playing') roundOf(r, client);
        broadcast(r, roomState(r));
        if (r.state === 'playing') send(client, roundMsg(r));
        break;
      }
      case 'profile':
        if (!room) break;
        if (m.name !== undefined) client.name = cleanName(m.name, client.name);
        if (m.avatar !== undefined) client.avatar = cleanAvatar(m.avatar);
        broadcast(room, roomState(room));
        break;
      case 'settings':
        if (!isHost || room.state === 'playing') break;
        if (['easy', 'moderate', 'hard', 'expert', 'tricky', 'master', 'junction', 'tunnel', 'reef', 'space', 'garden', 'toy', 'dino', 'ultimate'].includes(m.difficulty)) room.difficulty = m.difficulty;
        if ([0, 3, 5].includes(m.superSec)) room.superSec = m.superSec;
        if ([3, 5, 7, 10].includes(m.rounds)) room.rounds = m.rounds;
        if (m.pick !== undefined) { const pick = cleanPick(m.pick); if (pick) room.pick = pick; }
        broadcast(room, roomState(room));
        break;
      case 'start':
        if (!isHost || room.state === 'playing') break;
        room.round = 0;
        for (const p of room.players) { p.score = 0; p.rs = null; }
        newRound(room);
        broadcast(room, roomState(room));
        break;
      case 'next':
        if (!isHost || room.state !== 'roundOver') break;
        newRound(room);
        break;
      case 'lobby':
        if (!isHost) break;
        room.state = 'lobby';
        room.round = 0;
        room.last = null;
        room.startAt = null;
        for (const p of room.players) p.rs = null;
        broadcast(room, roomState(room));
        break;
      case 'progress': {
        if (!room || room.state !== 'playing') break;
        const rs = roundOf(room, client);
        rs.filled = int(m.filled, 0, 64) ?? 0;
        rs.total = int(m.total, 0, 64) ?? rs.total;
        const status = typeof m.status === 'string' && STATUS.test(m.status) ? m.status : '';
        if (status && rs.status !== 'won') rs.status = status;
        broadcast(room, { t: 'progress', id: client.id, filled: rs.filled, total: rs.total, status }, client);
        break;
      }
      case 'run': {
        if (!room || room.state !== 'playing') { reject(client, 'run', 'not-playing'); break; }
        if (!Array.isArray(m.choices) || m.choices.length > 64) { reject(client, 'run', 'bad-choices'); break; }
        if (m.round !== undefined && m.round !== room.round) { reject(client, 'run', 'wrong-round'); break; }
        const t = now();
        if (room.startAt && t < room.startAt) { reject(client, 'run', 'too-early'); break; }
        const choices = m.choices.slice(0, Math.max(room.gapCount, 1)).map((c) => (c === 'S' || c === 'L' || c === 'R' ? c : null));
        const rs = roundOf(room, client);
        rs.runs += 1;
        let result = 'unknown', min = 0;
        if (room.levelData) {
          const sim = simulate(room.levelData, choices);
          result = sim.result;
          if (result === 'win') min = minRunMs(sim.steps, minRunFactor);
        }
        rs.run = { at: t, result, min };
        rs.status = result === 'win' || result === 'unknown' ? 'running' : 'crashed';
        rs.filled = choices.filter(Boolean).length;
        if (rs.relayed < MAX_RELAYED_RUNS) {
          rs.relayed += 1;
          // old clients expect a dense list; trim trailing blanks, keep holes as null
          let n = choices.length;
          while (n && !choices[n - 1]) n--;
          broadcast(room, { t: 'run', id: client.id, choices: choices.slice(0, n), round: room.round }, client);
          broadcastStandings(room);
        }
        break;
      }
      case 'arrived': {
        if (!room || room.state !== 'playing' || room.winner) break;
        if (m.round !== room.round) { reject(client, 'arrived', 'wrong-round'); break; }
        const t = now();
        const rs = roundOf(room, client);
        const run = rs.run;
        if (!run) { reject(client, 'arrived', 'no-run'); break; }
        if (run.result !== 'win' && run.result !== 'unknown') { reject(client, 'arrived', 'run-does-not-reach'); break; }
        if (room.startAt && t < room.startAt) { reject(client, 'arrived', 'too-early'); break; }
        if (t - run.at < run.min) { reject(client, 'arrived', 'too-fast'); break; }
        room.winner = client.id;
        client.score += 1;
        rs.status = 'won';
        rs.finishMs = Math.max(0, t - (room.startAt || run.at));
        for (const p of room.players) if (p !== client && p.rs && p.rs.round === room.round && p.rs.status !== 'won') p.rs.status = 'done';
        room.state = room.round >= room.rounds ? 'over' : 'roundOver';
        const over = {
          t: 'roundOver', winnerId: client.id, winnerName: client.name, winnerAvatar: client.avatar,
          time: Math.round(rs.finishMs / 100) / 10, round: room.round, rounds: room.rounds, final: room.state === 'over',
          level: room.levelNo, difficulty: room.roundDifficulty, players: publicPlayers(room), standings: standings(room),
        };
        room.last = over;
        broadcast(room, over);
        break;
      }
      case 'ping':
        send(client, { t: 'pong', now: now(), c: Number.isFinite(m.c) ? m.c : null });
        break;
      case 'leave':
        leave(client);
        break;
    }
  }

  /** Safe close: never throws (Workers can fire both `close` and `error`). */
  function close(client) {
    try { leave(client); } catch { /* ignore */ }
  }

  return { open, message, close, _rooms: rooms };
}
