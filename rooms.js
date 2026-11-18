// Online room logic, shared by the Node server (server.js) and the Cloudflare Worker (worker.js).
// A "socket" is anything with send(string) (and optionally close(code, reason)); the host calls
// open/message/close. Nothing in here may throw out to the socket callbacks.
//
// Protocol (JSON text frames, every message has a string `t`):
//   client -> server
//     create   { v, name?, avatar? }              make a room, you are host
//     join     { v, code, name?, avatar? }        join by 4-letter code
//              v: the client's protocol version. Below MIN_CLIENT_VERSION (or missing: a client from
//              before version negotiation) the request is refused with error { code: 'update' } and a
//              reload prompt, so a stale tab can never race on a puzzle it builds differently.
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
//     hello    { id, v, minV, now }                     v = PROTOCOL_VERSION, minV = MIN_CLIENT_VERSION
//     room     { code, hostId, players, standings, difficulty, rounds, superSec, pick, round, state,
//                seed, level, startAt, now, last, maxPlayers }   full snapshot (also after host handoff)
//     round    { round, rounds, seed, level, difficulty, superSec, pick, startAt, now, players, standings }
//     progress { id, filled, total, status }
//     run      { id, choices, round }
//     standings{ round, standings, now }
//     roundOver{ winnerId, winnerName, winnerAvatar, time, round, rounds, final, players, standings }
//     rejected { what: 'run'|'arrived', reason, waitMs? }   reasons: not-playing, bad-choices, wrong-round,
//              too-early, no-level, no-run, run-does-not-reach, too-fast (+ waitMs: ms until it can count)
//     left     { id, name }
//     error    { msg, code? }                       code 'update': reload the page; 'level': no round started
//     pong     { now, c }
//
// Rounds: the server builds and verifies the level (its own solution must reach the station) before it
// publishes a round. A random pick retries a few seeds; if no level can be built the room stays where it
// was and the host gets error { code: 'level' }. Nothing is ever played on an unverified level.
//
// Win checks (server-authoritative): each round has a server `startAt` (epoch ms, after the shared
// countdown). A `run` is only accepted while playing, after startAt, for the current round; the server
// simulates the choices on its level. `arrived` only counts if this player's latest run this round
// reaches the station (simulated `win`) and at least the shared travel time (travel.js, the same model
// that drives the browser train) has passed since the server accepted that run. The first valid
// arrival (in server receive order) wins; its time is server time - startAt.
import { generateLevel as realGenerateLevel, campaignParams, randomParams, simulate, TOTAL_LEVELS } from './public/js/level.js';
import { winTravelMs } from './public/js/travel.js';

const COLORS = ['#e8453c', '#2f7fe0', '#2fb36b', '#f2a516'];
export const MAX_PLAYERS = 4;
// 3: version negotiation on create/join, verified levels only, shared travel model (travel.js).
export const PROTOCOL_VERSION = 3;
export const MIN_CLIENT_VERSION = 3;
export const UPDATE_MSG = 'Rail Quest has been updated. Please reload the page to play online.';
export const MAX_GEN_TRIES = 5; // random picks: seeds tried before the round is refused
// The client counts 3-2-1-GO at 700 ms a step (main.js NET_STEP_MS) and unlocks on GO at `startAt`
// (server clock, net.serverNow()). Keep the two in step: 3 × 700 ms.
export const COUNTDOWN_MS = 2100;
export const MAX_MESSAGE_CHARS = 2048;
export const MAX_RELAYED_RUNS = 20; // per player per round
const RATE_PER_SEC = 15; // token bucket: sustained messages per second ...
const RATE_BURST = 40; // ... and burst size
const MAX_DROPS = 200; // a client that keeps flooding after this many dropped messages is disconnected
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

/** A level the room can race on: it has gaps and its own solution reaches the station. */
export function verifiedLevel(level) {
  if (!isObj(level) || !Number.isInteger(level.gapCount) || level.gapCount < 1 || !Array.isArray(level.solution)) return false;
  try { return simulate(level, level.solution).result === 'win'; } catch { return false; }
}

/**
 * opts (all optional, mainly for tests):
 *   now()            clock in epoch ms (Date.now)
 *   random()         0..1 (Math.random)
 *   countdownMs      time from `round` to startAt (COUNTDOWN_MS)
 *   generateLevel()  level builder (level.js generateLevel); tests inject failures
 */
export function createRooms(opts = {}) {
  const now = opts.now || Date.now;
  const random = opts.random || Math.random;
  const countdownMs = opts.countdownMs ?? COUNTDOWN_MS;
  const generateLevel = opts.generateLevel || realGenerateLevel;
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

  /**
   * Build and verify the level for round `roundNo` without touching the room. An Adventure pick is
   * deterministic, so it gets one try; a random pick tries up to MAX_GEN_TRIES fresh seeds (the winning
   * seed is the one published, so clients build the same level). null when nothing verifiable came out.
   */
  function buildRound(room, roundNo) {
    const tries = room.pick.type === 'level' ? 1 : MAX_GEN_TRIES;
    for (let i = 0; i < tries; i++) {
      const seed = Math.floor(random() * 2 ** 31);
      try {
        let levelNo = null, params;
        if (room.pick.type === 'level') {
          levelNo = ((room.pick.level - 1 + roundNo - 1) % TOTAL_LEVELS) + 1;
          params = campaignParams(levelNo);
        } else {
          params = randomParams(room.difficulty, seed);
        }
        const level = generateLevel(params);
        if (verifiedLevel(level)) return { seed, levelNo, difficulty: params.difficulty, level };
      } catch { /* try the next seed */ }
    }
    return null;
  }

  /** Start round `roundNo` (only once its level is built and verified). false: nothing changed. */
  function newRound(room, roundNo) {
    const built = buildRound(room, roundNo);
    if (!built) {
      const host = room.players.find((p) => p.id === room.hostId);
      const what = room.pick.type === 'level' ? 'that Adventure level' : 'a puzzle';
      if (host) send(host, { t: 'error', code: 'level', msg: `Could not build ${what}. Try again or pick another.` });
      return false;
    }
    room.round = roundNo;
    room.state = 'playing';
    room.winner = null;
    room.last = null;
    room.seed = built.seed;
    room.levelNo = built.levelNo;
    room.roundDifficulty = built.difficulty;
    room.levelData = built.level;
    room.gapCount = built.level.gapCount;
    room.startAt = now() + countdownMs;
    for (const p of room.players) roundOf(room, p);
    broadcast(room, roundMsg(room));
    return true;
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
    send(client, { t: 'hello', id: client.id, v: PROTOCOL_VERSION, minV: MIN_CLIENT_VERSION, now: now() });
    return client;
  }

  /** Token bucket; false = drop this message. */
  function allow(client) {
    const t = now();
    // a server clock stepping backwards must not drain the bucket (negative refill)
    client.tokens = Math.min(RATE_BURST, client.tokens + (Math.max(0, t - client.refillAt) / 1000) * RATE_PER_SEC);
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

  const reject = (client, what, reason, extra) => send(client, { t: 'rejected', what, reason, ...extra });
  /** create/join need a client that speaks this protocol; older tabs get a reload prompt instead. */
  const upToDate = (m) => Number.isInteger(m.v) && m.v >= MIN_CLIENT_VERSION;
  const needUpdate = (client) => send(client, { t: 'error', code: 'update', need: MIN_CLIENT_VERSION, msg: UPDATE_MSG });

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
        if (!upToDate(m)) { needUpdate(client); break; }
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
        if (!upToDate(m)) { needUpdate(client); break; }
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
        {
          // scores and round state are only reset once round 1 is built (a failed build leaves the room as it was)
          const prev = room.players.map((p) => [p, p.score, p.rs]);
          for (const p of room.players) { p.score = 0; p.rs = null; }
          if (!newRound(room, 1)) { for (const [p, score, rs] of prev) { p.score = score; p.rs = rs; } break; }
        }
        broadcast(room, roomState(room));
        break;
      case 'next':
        if (!isHost || room.state !== 'roundOver') break;
        newRound(room, room.round + 1); // on failure the room stays on the results: the host can try again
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
        if (!room.levelData) { reject(client, 'run', 'no-level'); break; } // never: rounds start on verified levels
        const choices = m.choices.slice(0, Math.max(room.gapCount, 1)).map((c) => (c === 'S' || c === 'L' || c === 'R' ? c : null));
        const rs = roundOf(room, client);
        rs.runs += 1;
        const sim = simulate(room.levelData, choices);
        const result = sim.result;
        // a winning run can count from at + travelMs: the shared model's drive time from this launch
        rs.run = { at: t, result, travelMs: result === 'win' ? winTravelMs(sim.steps) : null };
        rs.status = result === 'win' ? 'running' : 'crashed';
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
        if (run.result !== 'win' || !Number.isFinite(run.travelMs)) { reject(client, 'arrived', 'run-does-not-reach'); break; }
        if (room.startAt && t < room.startAt) { reject(client, 'arrived', 'too-early'); break; }
        const eligibleAt = run.at + run.travelMs;
        if (t < eligibleAt) { reject(client, 'arrived', 'too-fast', { waitMs: eligibleAt - t }); break; }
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
