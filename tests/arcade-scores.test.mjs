// Mini-game rankings (boards A-signal, A-snake, A-twist, A-endless): most points first, then the quicker game.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createScores, validBoard, ARCADE_BOARDS } from '../scores.js';
import { ARCADE } from '../public/js/arcade.js';

const api = () => { const d = {}; return createScores({ get: async (k) => structuredClone(d[k]), put: async (k, v) => { d[k] = structuredClone(v); } }); };
const P = (n) => 'player' + String(n).padStart(4, '0');

test('every ranked mini-game has a board on the server, and nothing else does', () => {
  assert.deepEqual(ARCADE.filter((g) => g.ranked).map((g) => 'A-' + g.id).sort(), [...ARCADE_BOARDS].sort());
  for (const b of ['A-builder', 'A-', 'A-nope', 'A-SIGNAL', 'A-signal ']) assert.equal(validBoard(b), false, b);
});
test('higher scores first, ties to the quicker game, best per player kept', async () => {
  const s = api();
  await s.submit({ board: 'A-snake', player: P(1), name: 'A', score: 12, time: 80 });
  await s.submit({ board: 'A-snake', player: P(2), name: 'B', score: 12, time: 60 });
  await s.submit({ board: 'A-snake', player: P(3), name: 'C', score: 30, time: 200 });
  const r = await s.submit({ board: 'A-snake', player: P(3), name: 'C', score: 5, time: 10 });
  assert.deepEqual(r.top.map((e) => [e.name, e.score]), [['C', 30], ['B', 12], ['A', 12]]);
  assert.equal(r.me.rank, 1);
});
test('bad scores are refused', async () => {
  const s = api();
  for (const x of [{ score: 0 }, { score: 1.5 }, { score: 1e9 }, { score: '5' }, {}, { score: 5, time: 0 }, { score: 5, time: -1 }]) {
    const r = await s.submit({ board: 'A-twist', player: P(1), name: 'x', time: 10, ...x });
    assert.ok(r.error, JSON.stringify(x));
  }
});
