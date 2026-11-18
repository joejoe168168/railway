// Online standings helpers shared by the page (main.js) and tests. No DOM.

/** Score, then this round's finish time, then pieces placed, then the server's order. */
export const sortStandings = (a, b) => b.score - a.score || (a.time ?? Infinity) - (b.time ?? Infinity) || b.filled - a.filled || a.order - b.order;

/** Sort rows (keeping the given order as the last tie-break) and give equal scores the same rank. */
export function rankRows(list) {
  const rows = list.map((r, order) => ({ ...r, order, filled: r.filled || 0, time: r.time ?? null })).sort(sortStandings);
  let rank = 0, prev = null;
  rows.forEach((r, i) => { if (!prev || r.score !== prev.score) rank = i + 1; r.rank = rank; prev = r; });
  return rows;
}

/**
 * The rows of a finished round / game: always the standings frozen in that roundOver (`last`), never the
 * live roster, so a champion who leaves afterwards is still the champion and a late joiner is not in a
 * game they did not play. `players` (the current roster) only marks who has left since.
 */
export function resultRows(last, players = null) {
  const src = Array.isArray(last?.standings) ? last.standings : (last?.players || []).map((p) => ({ ...p, time: null }));
  const here = Array.isArray(players) ? new Set(players.map((p) => p.id)) : null;
  return rankRows(src).map((r) => ({ ...r, left: here ? !here.has(r.id) : false }));
}

/**
 * The one gate for a round result on the page, whichever message brings it: the `roundOver` broadcast
 * (from: 'roundOver', also its replay answering a retried finish) or a `room` snapshot taken between
 * rounds (from: 'room': its `last`, e.g. after a host handoff when the broadcast was missed). Returns the
 * result the page must apply now (settle that round's board, show the results) exactly once per roundId,
 * else null. It is keyed to the result this page has applied (`state.applied`, set only here), never to
 * the result it has merely stored (`state.last`, which a snapshot also fills in).
 */
export function resultToApply(state, msg, from) {
  if (!state || !msg) return null;
  const m = from === 'room' ? (msg.state === 'roundOver' || msg.state === 'over' ? msg.last : null) : msg;
  if (!m || typeof m !== 'object' || typeof m.roundId !== 'string' || state.applied === m.roundId) return null;
  state.applied = m.roundId;
  return m;
}

/** Everyone sharing the top score of `rows`. */
export function champions(rows) {
  const best = rows[0]?.score ?? 0;
  return rows.filter((r) => r.score === best);
}

/**
 * What the page may tell the server about its own board (rooms.js PROGRESS_STATUS). Finishing is never
 * claimed: a train at the station ('arriving') still reports 'running' until the server's roundOver.
 */
export function progressStatus(state) {
  if (state === 'arriving') return 'running';
  return state === 'build' || state === 'running' || state === 'crashed' ? state : null;
}
