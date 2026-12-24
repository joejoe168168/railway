// Online room logic, shared by the Node server (server.js) and the Cloudflare Worker (worker.js).
// A "socket" is anything with send(string) (and optionally close(code, reason)); the host calls
// open/message/close. Nothing in here may throw out to the socket callbacks.
//
// Protocol (JSON text frames, every message has a string `t`):
//   client -> server
//     create   { v, req?, name?, avatar? }         make a room, you are host
//     join     { v, req?, code, name?, avatar? }   join by 4-letter code
//              v: the client's protocol version. Below MIN_CLIENT_VERSION (or missing: a client from
//              before version negotiation) the request is refused with error { code: 'update' } and a
//              reload prompt, so a stale tab can never race on a puzzle it builds differently.
//              req: the page's request id (integer), echoed on the reply to that request (the `room`
//              snapshot the requester gets, or the `error`), so a page can tell the answer to its current
//              Create/Join from a late answer to one it has cancelled.
//     profile  { name?, avatar? }                 change your name / avatar while in a room
//     settings { difficulty?, rounds?, superSec?, pick? }   host only, not while playing
//              pick: { type: 'random' }           a fresh random puzzle of `difficulty` each round
//                    { type: 'level', level: n }  Adventure level n (1..TOTAL_LEVELS); round k plays
//                                                 level n+k-1 (wrapping), so rounds differ
//     start | next | lobby                        host only
//     progress { filled, status }                 cosmetic, only while playing. status: one of
//                                                 PROGRESS_STATUS, never 'won'/'done' (only the server
//                                                 decides who finished). May be dropped under load.
//     run      { roundId, attempt, choices: ['S'|'L'|'R'|null...] }   train sent. One launch = one attempt
//              (a positive integer that grows with each launch this round). The same attempt again is a
//              retry: it is acknowledged again and changes nothing.
//     arrived  { roundId, attempt, n? }           that attempt's train reached the station (client time is
//                                                 ignored). Retries are safe: once the round is decided the
//                                                 server answers with that round's roundOver again. n
//                                                 (optional, 1..MAX_SEND_NO) numbers the client's sends of
//                                                 this finish; a rejection echoes it, so the client knows
//                                                 which send an answer is for.
//     ping     { c? }                             -> pong { now, c }
//     leave
//   server -> client
//     hello    { id, v, minV, now }                     v = PROTOCOL_VERSION, minV = MIN_CLIENT_VERSION
//     room     { code, hostId, players, standings, difficulty, rounds, superSec, pick, round, roundId, state,
//                seed, level, startAt, now, last, maxPlayers, req? }   full snapshot (also after host handoff)
//     round    { round, roundId, rounds, seed, level, difficulty, superSec, pick, startAt, now, players, standings }
//     progress { id, filled, total, status }
//     run      { id, choices, round, roundId }       another player's launch (ghost train)
//     runAck   { roundId, attempt, result, eligibleAt? }   your launch was accepted. result: the server
//              simulation ('win', 'crash', ...); eligibleAt (server epoch ms): earliest moment its arrival counts
//     standings{ round, roundId, standings, now }   after each launch that is relayed as a ghost, and after
//                                                 each later launch (past MAX_RELAYED_RUNS) that changes a row
//     roundOver{ roundId, winnerId, winnerName, winnerAvatar, time, round, rounds, final, players, standings }
//              `standings` is the frozen result of that round: clients draw results from it, never from the
//              live roster (a champion who leaves afterwards stays the champion of that game).
//     rejected { what: 'run'|'arrived', reason, roundId, attempt, n?, waitMs?, startAt?, eligibleAt? }
//              roundId / attempt (and n, when the request carried a valid one) echo the request.
//              reasons: not-playing, bad-choices, bad-attempt, wrong-round, stale-attempt (an older launch than the one accepted), too-early (+ startAt and
//              waitMs: the server's eligible launch time), no-level, no-run (no accepted run for that
//              attempt: send it again), run-does-not-reach, too-fast (+ eligibleAt and waitMs)
//     left     { id, name }
//     error    { msg, code?, req? }                 code 'update': reload the page; 'level': no round started
//     pong     { now, c }
//
// Traffic: every frame a host delivers is charged to the sender's token bucket first, binary and oversized
// ones too (see frame()): frames over MAX_FRAME_BYTES (text or binary) then close the socket with 1009,
// other binary frames with 1003 (size before type, the same on both hosts). A socket with no token left
// is dropped before its JSON is parsed. Cosmetic `progress` may not use the last PROGRESS_RESERVE tokens,
// so it can never starve the launches and finishes the race depends on.
//
// Rounds: the server builds and verifies the level (its own solution must reach the station) before it
// publishes a round. A random pick retries a few seeds; if no level can be built the room stays where it
// was and the host gets error { code: 'level' }. Nothing is ever played on an unverified level. Every
// round gets a roundId that is never reused (not even when the match restarts from round 1).
//
// Clock: every server time (startAt, eligibleAt, `now` stamps, finish times) is read from one authority
// clock that never runs backwards. On Node it is anchored to the wall clock once at startup and advanced by
// Node's monotonic clock (authorityClock), so a server clock step never moves a deadline. On Workers, where
// Date.now and performance.now are the same last-I/O time, the Lobby uses workerClock: a heartbeat bounds
// how far any reading may move it, so a wall-clock jump gains at most HEARTBEAT_MS. Clients only ever
// compare server times with server times (net.js ServerClock).
//
// Win checks (server-authoritative): each round has a server `startAt` (epoch ms, after the shared
// countdown). A `run` is only accepted while playing, after startAt, for the current roundId; the server
// simulates the choices on its level. `arrived` only counts for the attempt the server accepted last, if
// it reaches the station (simulated `win`) and at least the shared travel time (travel.js, the same model
// that drives the browser train) has passed since the server accepted it. The first valid arrival (in
// server receive order) wins; its time is server time - startAt. Standings statuses 'won' and 'done' are
// only ever set here, when the round is decided.
import { generateLevel as realGenerateLevel, campaignParams, randomParams, simulate, TOTAL_LEVELS } from './public/js/level.js';
import { winTravelMs } from './public/js/travel.js';
import { cleanAvatar } from './public/js/avatar.js';
import { COUNTDOWN_MS } from './public/js/net.js';

const COLORS = ['#e8453c', '#2f7fe0', '#2fb36b', '#f2a516'];
export const MAX_PLAYERS = 4;
// 3: version negotiation on create/join, verified levels only, shared travel model (travel.js).
// 4: roundId + per-launch attempt ids, runAck, server-only terminal statuses, request ids on create/join.
export const PROTOCOL_VERSION = 4;
export const MIN_CLIENT_VERSION = 4;
export const UPDATE_MSG = 'Rail Quest has been updated. Please reload the page to play online.';
export const MAX_GEN_TRIES = 5; // random picks: seeds tried before the round is refused
// The client counts 3-2-1-GO (net.js runCountdown: NET_STEPS × NET_STEP_MS) and unlocks on GO at `startAt`
// (server clock). Both sides use the one constant from net.js.
export { COUNTDOWN_MS };
export const MAX_MESSAGE_CHARS = 2048; // longer text frames are charged, then answered "Message too large."
// Frames over this many bytes close the socket (1009) on both hosts: Node's ws `maxPayload` and frame().
export const MAX_FRAME_BYTES = 2 * MAX_MESSAGE_CHARS;
export const MAX_RELAYED_RUNS = 20; // per player per round
export const MAX_ATTEMPT = 1_000_000; // launches per round per player (attempt ids are 1..MAX_ATTEMPT)
export const MAX_SEND_NO = 1_000_000; // an echoed send number `n` (arrived { n }) is 1..MAX_SEND_NO
export const RATE = { perSec: 15, burst: 40 }; // token bucket for every frame: sustained per second, burst
export const PROGRESS_RESERVE = 12; // tokens cosmetic progress may not use (kept for run / arrived / ...)
export const MAX_DROPS = 200; // a client that keeps flooding after this many dropped messages is disconnected
const TYPES = new Set(['create', 'join', 'profile', 'settings', 'start', 'next', 'lobby', 'progress', 'run', 'arrived', 'leave', 'ping']);
/** What a client may say about itself in `progress`. Terminal statuses (won/done) are the server's. */
export const PROGRESS_STATUS = new Set(['build', 'running', 'crashed']);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const int = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : null);
const ROUND_ID = /^[a-z0-9-]{1,40}$/;

/** UTF-8 byte length (stops counting once past `cap`). */
function utf8Bytes(s, cap) {
  let n = 0;
  for (let i = 0; i < s.length && n <= cap; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++; } // surrogate pair
    else n += 3;
  }
  return n;
}

/**
 * Size in bytes of a binary frame as the hosts deliver it: Buffer / ArrayBuffer / typed array / DataView
 * (byteLength), Blob (size), or ws's fragment list (Buffer[]). Unknown shapes count as 0 (then 1003).
 */
export function binaryBytes(data) {
  if (data === null || data === undefined) return 0;
  if (Array.isArray(data)) return data.reduce((n, d) => n + binaryBytes(d), 0);
  if (Number.isFinite(data.byteLength)) return data.byteLength;
  if (Number.isFinite(data.size)) return data.size;
  return 0;
}

/** Player name: plain text, 1–16 chars, no markup or control characters. */
export function cleanName(v, fallback = 'Player') {
  if (typeof v !== 'string') return fallback;
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 16).trim();
  return s || fallback;
}

// Avatar: an id like "fox" / "engine-tram", or a short visible emoji; anything else is dropped (null).
// The same check the browser draws with (public/js/avatar.js). Avatars are cosmetic: an engine id is the
// player's own claim about their local Garage and is not checked here (there is no trusted progression).
export { cleanAvatar };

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
 * The room authority clock on Node (server.js): epoch ms read once from the wall clock (`wall`, Date.now)
 * and from then on advanced only by Node's monotonic clock (`mono`, performance.now, which on Node does not
 * follow wall-clock steps), so an NTP step or a manual clock change on the server can neither shorten nor
 * stretch a countdown, a drive or a finish time. It never runs backwards, even if the monotonic source
 * misbehaves. Every timestamp sent to clients (hello / pong / room / round `now`, startAt, eligibleAt) comes
 * from this one clock.
 *
 * Not for Cloudflare Workers: there performance.now() is not an independent monotonic source. Cloudflare
 * documents that Date.now() and performance.now() both expose the time of the last I/O, so a wall-clock
 * jump would move both together. worker.js uses workerClock() below instead.
 */
export function authorityClock({ wall = Date.now, mono = () => performance.now() } = {}) {
  const wall0 = wall();
  const mono0 = mono();
  let last = mono0;
  return () => {
    const m = mono();
    if (m > last) last = m;
    return wall0 + (last - mono0);
  };
}

// workerClock heartbeat: the Lobby calls beat() every HEARTBEAT_MS while any socket is connected.
export const HEARTBEAT_MS = 100;
// Most a heartbeat may credit (a beat that fires late, by up to HEARTBEAT_MS, is still counted in full
// unless a reading before it was capped or came less than the lateness after the previous beat, or the
// source stepped back in that interval: see workerClock).
export const MAX_BEAT_MS = 2 * HEARTBEAT_MS;

/**
 * The room authority clock for the Cloudflare Worker (worker.js Lobby). On Workers the only time source is
 * the last-I/O timestamp that Date.now() and performance.now() share (`source`), and nothing documents it as
 * monotonic or independent of wall-clock adjustments. So this clock does not trust a single reading of it
 * for more time than could really have passed. Evidence of elapsed time is the heartbeat: the Lobby calls
 * beat() from a timer every HEARTBEAT_MS while someone is connected, and a timer fires no earlier than its
 * delay. Rules, for each beat interval (a beat and the readings before it share one budget):
 *   - between beats a reading may advance the clock by at most HEARTBEAT_MS past its value at the last beat
 *     (the source supplies the sub-beat resolution);
 *   - a beat keeps what the readings since the previous beat already showed and adds only the source time
 *     after the latest of them, at most MAX_BEAT_MS in all. So time a capped reading withheld is never
 *     paid out by the beat: a deadline issued at a capped reading (the clock already behind real time) is
 *     not shortened when the late beat arrives;
 *   - a beat moves the clock at most HEARTBEAT_MS past the first reading since the previous beat. Nothing
 *     proves how long before the beat a reading was taken: a source that stepped back (by any amount, seen
 *     or not) makes a reading show less time than really passed, and a source recovering before the beat
 *     looks exactly like the rest of a late beat;
 *   - a backward jump re-anchors the source: the clock holds (never runs backwards), and readings after it
 *     keep advancing with real time at once (it does not wait an hour for the source to catch up). But the
 *     beat ending an interval in which the source was seen to step back adds nothing past the latest
 *     reading: the source time after it may be the step being undone. This suppression applies only when
 *     the recovery is first sampled by the beat closing the same interval as the observed backward step. A
 *     reading that samples the recovery first (a ping or any message after the source recovers and before
 *     that beat) cannot tell it from real time and can credit up to one heartbeat (HEARTBEAT_MS past the
 *     clock at the last beat): the documented per-interval bound below, not more. So a launch read right
 *     after a step back gets no drive from a recovery first seen by the next beat (before this rule a launch
 *     read 1 ms before a delayed beat on such a source got up to MAX_BEAT_MS of drive in that 1 ms), and at
 *     most HEARTBEAT_MS of drive if a reading in between saw the recovery. The cost is a hold: on time
 *     beats, at most one heartbeat per backward step, then real pace again.
 * Guarantee (beats at least HEARTBEAT_MS apart, the source keeping real pace apart from steps): between any
 * two moments (readings or beats) the clock advances by at most the real time between them plus
 * HEARTBEAT_MS for each beat interval in which the source stepped forward after the first moment. A
 * source recovering from a backward step counts as stepping forward (nothing tells the two apart) unless
 * the step back was seen (a reading in that interval found the source below its previous sample) and the
 * recovery is first sampled by the beat closing that interval (no reading between the recovery and that
 * beat; tests/leftover-r4.test.mjs pins the intervening-ping case); backward steps on their own never gain.
 * So a deadline issued at any reading comes no earlier than its real duration, or at most HEARTBEAT_MS
 * early per interval with a forward step during it; with no forward step the clock never gains on real
 * time, and a late beat cannot add to a jump's gain. (tests/leftover-r3.test.mjs checks this over random
 * sequences of readings, on-time and late beats, steps either way and labeled backward/recovery pairs, in
 * event order.) A quiet room (no
 * messages) is not starved: the heartbeat keeps crediting real time, HEARTBEAT_MS per on-time beat, and
 * with an honest source and on-time beats every reading pattern keeps the clock on real time. Time that is
 * not credited (a beat more than HEARTBEAT_MS late; on a late beat, the lateness not covered after the
 * interval's first reading or withheld by a capped one; after a step back, the rest of that interval)
 * leaves the clock behind the source: that only makes later deadlines later. It does not move a deadline
 * already issued earlier, and clients always map server times through fresh ping samples (net.js
 * ServerClock); a finish refused as too fast is retried at the eligibleAt it is given, and while the clock
 * holds (a capped reading before an overdue beat keeps answering the same small waitMs) the client keeps
 * retrying on its own too-fast schedule, at least a heartbeat apart (public/js/racelink.js).
 * These bounds rest on heartbeat timers not firing early and on the source being honest apart from jumps;
 * Cloudflare documents no monotonic clock for Workers, and this does not assume one. resync() takes
 * everything the source says passed that beats did not credit (the idle time without a heartbeat, late
 * beats, withheld readings, jumps); the Lobby calls it only while no socket (so no room, no deadline)
 * exists, when the first one connects.
 */
export function workerClock({ source = () => Date.now() } = {}) {
  let srcLast = source();
  let srcAtBeat = srcLast; // source reading at the last beat (moved with srcLast on a backward jump)
  let base = srcLast; // clock value at the last beat
  let value = srcLast; // last value returned (the clock never runs backwards)
  let read = 0; // source time since the last beat at the latest reading (0: none since the beat)
  let first = null; // clock shown at the first reading since the last beat, past base (null: none yet)
  let back = false; // the source was seen to step back since the last beat (the next beat credits nothing more)
  let uncredited = 0; // source time beats did not credit (late beats, withheld readings, jumps): only resync() takes it
  /** Read the source; a backward jump re-anchors it. Returns the source time elapsed since the last beat. */
  const since = () => {
    const s = source();
    if (Number.isFinite(s)) {
      if (s < srcLast) { srcAtBeat -= srcLast - s; back = true; }
      srcLast = s;
    }
    return Math.max(0, srcLast - srcAtBeat);
  };
  const now = () => {
    const s = since();
    read = Math.max(read, s);
    value = Math.max(value, base + Math.min(s, HEARTBEAT_MS));
    if (first === null) first = value - base;
    return value;
  };
  const rebase = (credit) => {
    base = value = Math.max(value, base + credit);
    srcAtBeat = srcLast;
    read = 0;
    first = null;
    back = false;
    return value;
  };
  now.beat = () => {
    const s = since();
    // What the readings since the last beat showed (value - base, at most HEARTBEAT_MS) plus only the source
    // time after the latest reading: a reading's withheld time (read - shown) is not paid out late. And at
    // most HEARTBEAT_MS past the first reading: that one may have been taken just before this beat. And
    // nothing past the readings at all if the source stepped back in this interval: what it shows after the
    // latest reading may be the step being undone, not time passing.
    const shown = value - base;
    const credit = back ? shown
      : Math.min(MAX_BEAT_MS, shown + Math.max(0, s - read), first === null ? MAX_BEAT_MS : first + HEARTBEAT_MS);
    uncredited += Math.max(0, s - credit);
    return rebase(credit);
  };
  now.resync = () => {
    const s = since() + uncredited;
    uncredited = 0;
    return rebase(s);
  };
  return now;
}

/**
 * opts (all optional, mainly for tests):
 *   now()            authority clock in epoch ms; default authorityClock({ wall, mono }) (Node). worker.js
 *                    passes workerClock(). A test that passes `now` owns the clock outright.
 *   wall(), mono()   the default clock's sources (Date.now, performance.now): tests step the wall clock
 *   random()         0..1 (Math.random)
 *   countdownMs      time from `round` to startAt (COUNTDOWN_MS)
 *   generateLevel()  level builder (level.js generateLevel); tests inject failures
 *   instance         prefix of every roundId (default: random per process, so ids differ across restarts)
 */
export function createRooms(opts = {}) {
  const now = opts.now || authorityClock({ wall: opts.wall, mono: opts.mono });
  const random = opts.random || Math.random;
  const countdownMs = opts.countdownMs ?? COUNTDOWN_MS;
  const generateLevel = opts.generateLevel || realGenerateLevel;
  const instance = typeof opts.instance === 'string' && /^[a-z0-9]{1,16}$/.test(opts.instance) ? opts.instance
    : Date.now().toString(36) + Math.floor(Math.random() * 36 ** 4).toString(36);
  const rooms = new Map();
  let nextId = 1;
  let roundSeq = 0; // roundIds: `${instance}-${seq}`, never reused by this process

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
    if (!p.rs || p.rs.roundId !== room.roundId) p.rs = { roundId: room.roundId, status: 'build', filled: 0, runs: 0, relayed: 0, run: null, finishMs: null };
    return p.rs;
  }

  /** Live leaderboard: score, then this round's finish, then pieces placed, then join order. */
  function standings(room) {
    const rows = room.players.map((p, i) => {
      const rs = p.rs && room.roundId && p.rs.roundId === room.roundId ? p.rs : null;
      return {
        id: p.id, name: p.name, color: p.color, avatar: p.avatar, score: p.score,
        status: rs ? rs.status : (room.state === 'lobby' ? 'lobby' : 'build'),
        filled: rs ? rs.filled : 0, total: room.gapCount || 0,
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
      round: room.round, roundId: room.roundId, state: room.state, seed: room.seed, level: room.levelNo, startAt: room.startAt,
      now: now(), last: room.state === 'roundOver' || room.state === 'over' ? room.last : null, maxPlayers: MAX_PLAYERS,
    };
  }

  function roundMsg(room) {
    return {
      t: 'round', round: room.round, roundId: room.roundId, rounds: room.rounds, seed: room.seed, level: room.levelNo, difficulty: room.roundDifficulty,
      superSec: room.superSec, pick: room.pick, startAt: room.startAt, now: now(), players: publicPlayers(room), standings: standings(room),
    };
  }

  /** What the live board shows of a player's round (standings rows: status and pieces placed). */
  const rowKey = (rs) => `${rs.status}|${rs.filled}`;
  const broadcastStandings = (room) => broadcast(room, { t: 'standings', round: room.round, roundId: room.roundId, standings: standings(room), now: now() });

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
    room.roundId = `${instance}-${(++roundSeq).toString(36)}`;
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
    const client = { id: String(nextId++), socket, name: 'Player', avatar: null, room: null, score: 0, color: COLORS[0], rs: null, tokens: RATE.burst, refillAt: now(), drops: 0, closed: false };
    send(client, { t: 'hello', id: client.id, v: PROTOCOL_VERSION, minV: MIN_CLIENT_VERSION, now: now() });
    return client;
  }

  /** Leave the room and close the socket (once). */
  function shut(client, code, reason) {
    if (client.closed) return;
    client.closed = true;
    leave(client);
    try { client.socket.close?.(code, reason); } catch { /* already closed */ }
  }

  /**
   * Token bucket; false = drop this message (and count the drop). `reserve` tokens stay out of reach:
   * cosmetic progress passes PROGRESS_RESERVE, so it can drain the bucket only down to the share kept
   * for launches and finishes (run / arrived), which therefore always get through an honest burst.
   */
  function allow(client, reserve = 0) {
    refill(client);
    return take(client, reserve);
  }
  function refill(client) {
    const t = now();
    // a server clock stepping backwards must not drain the bucket (negative refill)
    client.tokens = Math.min(RATE.burst, client.tokens + (Math.max(0, t - client.refillAt) / 1000) * RATE.perSec);
    client.refillAt = t;
    if (client.tokens >= RATE.burst) client.drops = 0; // calmed down: forgive earlier bursts
  }
  /** Spend one token if more than `reserve` are left; else count the drop (and close a flooder). */
  function take(client, reserve = 0) {
    if (client.tokens >= 1 + reserve) { client.tokens -= 1; return true; }
    client.drops += 1;
    if (client.drops > MAX_DROPS) shut(client, 1008, 'too many messages');
    return false;
  }
  /**
   * Charge a frame whose close code is already decided (1009 too big, 1003 binary): a token is spent or a
   * drop counted, like any frame, but the bucket never closes the socket itself here, so its 1008 cannot
   * replace the protocol close that follows (Node's ws closes those with 1009 before any bucket).
   */
  function charge(client) {
    refill(client);
    if (client.tokens >= 1) client.tokens -= 1;
    else client.drops += 1;
  }

  const reject = (client, what, reason, m, extra) => send(client, {
    t: 'rejected', what, reason,
    roundId: typeof m?.roundId === 'string' && ROUND_ID.test(m.roundId) ? m.roundId : null,
    attempt: int(m?.attempt, 1, MAX_ATTEMPT),
    ...(int(m?.n, 1, MAX_SEND_NO) ? { n: m.n } : {}), // which send of the request this answers (racelink.js)
    ...extra,
  });
  /** The acknowledgement of an accepted launch (also re-sent, unchanged, for a retry of the same attempt). */
  const runAck = (room, run) => ({
    t: 'runAck', roundId: room.roundId, attempt: run.attempt, result: run.result,
    ...(run.result === 'win' ? { eligibleAt: run.at + run.travelMs } : {}),
  });
  /** create/join need a client that speaks this protocol; older tabs get a reload prompt instead. */
  const upToDate = (m) => Number.isInteger(m.v) && m.v >= MIN_CLIENT_VERSION;
  const reqOf = (m) => int(m.req, 1, 2 ** 31);
  /** `msg` as the answer to request `m`: carries its request id when it had one. */
  const withReq = (msg, m) => { const req = reqOf(m); return req ? { ...msg, req } : msg; };
  /** An `error` answering create/join. */
  const fail = (client, m, msg, extra) => send(client, withReq({ t: 'error', msg, ...extra }, m));
  const needUpdate = (client, m) => fail(client, m, UPDATE_MSG, { code: 'update', need: MIN_CLIENT_VERSION });

  /**
   * Any frame the host delivered: a text frame is a string; anything else (Buffer, ArrayBuffer, Blob,
   * typed array, ws's Buffer[] fragments) is a binary frame. Every frame is charged to the sender's budget
   * first, so junk floods end in the same 1008 disconnect as message floods. Close-code precedence, the
   * same on both hosts: size first, then type. Over MAX_FRAME_BYTES → 1009 whether text or binary (Node's
   * ws closes at maxPayload with 1009 before it looks at the opcode, so the Worker must check size first
   * too); a binary frame within the limit → 1003. Those two are charged with charge(), which never closes,
   * so even a sender at the drop threshold gets 1009 / 1003, not the bucket's 1008 (on Node ws never hands
   * an oversized frame to the bucket at all). Then text over MAX_MESSAGE_CHARS → "Message too large.".
   * A socket with no token left is dropped before its JSON is parsed (a depleted flooder costs no parse);
   * the PROGRESS_RESERVE is applied only once the message is classified.
   */
  function frame(client, data) {
    try {
      if (!client || !Number.isFinite(client.tokens) || client.closed) return;
      const text = typeof data === 'string';
      if (text ? data.length > MAX_FRAME_BYTES || utf8Bytes(data, MAX_FRAME_BYTES) > MAX_FRAME_BYTES : binaryBytes(data) > MAX_FRAME_BYTES) {
        charge(client); shut(client, 1009, 'message too big'); return;
      }
      if (!text) { charge(client); shut(client, 1003, 'text frames only'); return; }
      if (data.length > MAX_MESSAGE_CHARS) { if (allow(client)) send(client, { t: 'error', msg: 'Message too large.' }); return; }
      refill(client);
      if (client.tokens < 1) { take(client); return; } // no token at all: dropped (and counted) unparsed
      let m = null;
      try { m = JSON.parse(data); } catch { /* charged below like any frame */ }
      const ok = isObj(m) && typeof m.t === 'string' && TYPES.has(m.t);
      if (!take(client, ok && m.t === 'progress' ? PROGRESS_RESERVE : 0) || !ok) return;
      handle(client, m);
    } catch {
      // A bad message must never take the socket (or the Durable Object) down.
    }
  }

  /** A text message (kept for callers that only have strings). Non-strings are frames like any other. */
  const message = (client, raw) => frame(client, raw);

  function handle(client, m) {
    const room = client.room;
    const isHost = !!room && room.hostId === client.id;
    switch (m.t) {
      case 'create': {
        if (!upToDate(m)) { needUpdate(client, m); break; }
        leave(client);
        const r = { code: makeCode(), hostId: client.id, players: [], difficulty: 'easy', rounds: 5, superSec: 0, pick: { type: 'random' }, round: 0, roundId: null, state: 'lobby', winner: null, seed: 0, levelNo: null, roundDifficulty: 'easy', levelData: null, gapCount: 0, startAt: null, last: null };
        rooms.set(r.code, r);
        client.name = cleanName(m.name);
        client.avatar = cleanAvatar(m.avatar);
        client.score = 0;
        client.color = COLORS[0];
        client.rs = null;
        client.room = r;
        r.players.push(client);
        send(client, withReq(roomState(r), m));
        break;
      }
      case 'join': {
        if (!upToDate(m)) { needUpdate(client, m); break; }
        const code = typeof m.code === 'string' ? m.code.toUpperCase().trim() : '';
        const r = /^[A-Z]{4}$/.test(code) ? rooms.get(code) : null;
        if (!r) { fail(client, m, 'Room not found. Check the code.'); break; }
        if (r === room) { send(client, withReq(roomState(r), m)); break; }
        if (r.players.length >= MAX_PLAYERS) { fail(client, m, 'Room is full (max 4 players).'); break; }
        leave(client);
        client.name = cleanName(m.name);
        client.avatar = cleanAvatar(m.avatar);
        client.score = 0;
        client.color = freeColor(r);
        client.rs = null;
        client.room = r;
        r.players.push(client);
        if (r.state === 'playing') roundOf(r, client);
        const snap = roomState(r);
        // the joiner's copy answers its request; everyone else just gets the new roster
        for (const p of r.players) send(p, p === client ? withReq(snap, m) : snap);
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
        if (['easy', 'moderate', 'hard', 'expert', 'tricky', 'master', 'junction', 'tunnel', 'reef', 'space', 'garden', 'toy', 'dino', 'harbour', 'spooky', 'ultimate'].includes(m.difficulty)) room.difficulty = m.difficulty;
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
        room.roundId = null;
        room.levelData = null;
        room.last = null;
        room.startAt = null;
        for (const p of room.players) p.rs = null;
        broadcast(room, roomState(room));
        break;
      case 'progress': {
        if (!room || room.state !== 'playing') break;
        const rs = roundOf(room, client);
        // cosmetic: pieces placed (bounded by the board) and a non-terminal status. The total is the board's.
        rs.filled = int(m.filled, 0, room.gapCount) ?? rs.filled;
        const status = typeof m.status === 'string' && PROGRESS_STATUS.has(m.status) ? m.status : '';
        if (status) rs.status = status;
        broadcast(room, { t: 'progress', id: client.id, filled: rs.filled, total: room.gapCount, status }, client);
        break;
      }
      case 'run': {
        if (!room || room.state !== 'playing') { reject(client, 'run', 'not-playing', m); break; }
        if (m.roundId !== room.roundId) { reject(client, 'run', 'wrong-round', m); break; }
        const attempt = int(m.attempt, 1, MAX_ATTEMPT);
        if (!attempt) { reject(client, 'run', 'bad-attempt', m); break; }
        if (!Array.isArray(m.choices) || m.choices.length > 64) { reject(client, 'run', 'bad-choices', m); break; }
        const t = now();
        if (room.startAt && t < room.startAt) { reject(client, 'run', 'too-early', m, { startAt: room.startAt, waitMs: room.startAt - t }); break; }
        if (!room.levelData) { reject(client, 'run', 'no-level', m); break; } // never: rounds start on verified levels
        const rs = roundOf(room, client);
        const prev = rs.run;
        // a retry of the launch the server already has: acknowledge it again, change nothing
        if (prev && attempt === prev.attempt) { send(client, runAck(room, prev)); break; }
        if (prev && attempt < prev.attempt) { reject(client, 'run', 'stale-attempt', m); break; }
        const choices = m.choices.slice(0, Math.max(room.gapCount, 1)).map((c) => (c === 'S' || c === 'L' || c === 'R' ? c : null));
        rs.runs += 1;
        const sim = simulate(room.levelData, choices);
        const result = sim.result;
        const shown = rowKey(rs);
        // a winning run can count from at + travelMs: the shared model's drive time from this launch
        rs.run = { attempt, at: t, result, travelMs: result === 'win' ? winTravelMs(sim.steps) : null };
        rs.status = result === 'win' ? 'running' : 'crashed';
        rs.filled = choices.filter(Boolean).length;
        send(client, runAck(room, rs.run));
        // Ghost trains (an animation on every other screen) are capped per player per round. The standings
        // are not: they are the authoritative run-derived status, so they go out after the cap too, bounded
        // to launches that change what the board shows for this player (and by the sender's token bucket).
        if (rs.relayed < MAX_RELAYED_RUNS) {
          rs.relayed += 1;
          // old clients expect a dense list; trim trailing blanks, keep holes as null
          let n = choices.length;
          while (n && !choices[n - 1]) n--;
          broadcast(room, { t: 'run', id: client.id, choices: choices.slice(0, n), round: room.round, roundId: room.roundId }, client);
          broadcastStandings(room);
        } else if (rowKey(rs) !== shown) {
          broadcastStandings(room);
        }
        break;
      }
      case 'arrived': {
        if (!room) { reject(client, 'arrived', 'not-playing', m); break; }
        // a retry after the round was decided: answer with that round's result again (idempotent)
        if (room.last && room.last.roundId === m.roundId && room.state !== 'playing') { send(client, room.last); break; }
        if (room.state !== 'playing' || room.winner) { reject(client, 'arrived', 'not-playing', m); break; }
        if (m.roundId !== room.roundId) { reject(client, 'arrived', 'wrong-round', m); break; }
        const attempt = int(m.attempt, 1, MAX_ATTEMPT);
        if (!attempt) { reject(client, 'arrived', 'bad-attempt', m); break; }
        const t = now();
        const rs = roundOf(room, client);
        const run = rs.run;
        if (run && attempt < run.attempt) { reject(client, 'arrived', 'stale-attempt', m); break; }
        // no run, or not this one (its launch never reached the server): the client sends that run again
        if (!run || run.attempt !== attempt) { reject(client, 'arrived', 'no-run', m); break; }
        if (run.result !== 'win' || !Number.isFinite(run.travelMs)) { reject(client, 'arrived', 'run-does-not-reach', m); break; }
        if (room.startAt && t < room.startAt) { reject(client, 'arrived', 'too-early', m, { startAt: room.startAt, waitMs: room.startAt - t }); break; }
        const eligibleAt = run.at + run.travelMs;
        if (t < eligibleAt) { reject(client, 'arrived', 'too-fast', m, { eligibleAt, waitMs: eligibleAt - t }); break; }
        room.winner = client.id;
        client.score += 1;
        rs.status = 'won';
        rs.finishMs = Math.max(0, t - (room.startAt || run.at));
        // the round is decided: everyone else is 'done' (only the server ever sets won / done)
        for (const p of room.players) if (p !== client) roundOf(room, p).status = 'done';
        room.state = room.round >= room.rounds ? 'over' : 'roundOver';
        const over = {
          t: 'roundOver', roundId: room.roundId, winnerId: client.id, winnerName: client.name, winnerAvatar: client.avatar,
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
    try { client.closed = true; leave(client); } catch { /* ignore */ }
  }

  return { open, frame, message, close, _rooms: rooms };
}
