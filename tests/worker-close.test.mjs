// Worker Lobby: a peer's Close frame is answered once (review P2.18). The compatibility date predates the
// runtime's automatic close reply, so the close handler calls ws.close itself: echoing the peer's code when
// an endpoint may send it, else 1000. It still removes the player. Fake sockets via the shared worker rig.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PROTOCOL_VERSION as V } from '../rooms.js';
import { workerRig } from './worker-rig.mjs';

/** A host and a guest in one room. */
function pair(rig) {
  const a = rig.connect(), b = rig.connect();
  a.say({ t: 'create', v: V, name: 'A' });
  b.say({ t: 'join', v: V, code: a.last('room').code, name: 'B' });
  assert.equal(a.last('room').players.length, 2);
  return { a, b };
}

test('peer close: reciprocated once with the peer\'s code and reason, and the player is removed', async () => {
  const rig = await workerRig();
  try {
    const { a, b } = pair(rig);
    assert.equal(rig.live().length, 1, 'heartbeat running');
    b.s.emit('close', { code: 1000, reason: 'bye', wasClean: true });
    assert.deepEqual(b.s.closed, [{ code: 1000, reason: 'bye' }], 'the Close frame is answered');
    assert.deepEqual(a.last('room').players.map((p) => p.name), ['A'], 'the player left the room');
    b.s.emit('error', {});
    b.s.emit('close', { code: 1000, reason: 'bye' });
    assert.equal(b.s.closed.length, 1, 'answered once, even if close/error fire again');
    a.s.emit('close', { code: 1001, reason: '' });
    assert.deepEqual(a.s.closed, [{ code: 1001, reason: '' }], 'going away is echoed');
    // 1001 is a page that may come back (reconnect.test.mjs): its seat, and so the clock, stays for a while
    assert.equal(rig.live().length, 1, 'a room still waits for its player: the heartbeat goes on');
    const c = rig.connect();
    c.s.emit('close', { code: 1000, reason: '' });
    assert.equal(rig.live().length, 1);
    for (const r of [...rig.lobby.rooms._rooms.values()]) for (const p of [...r.players]) { p.closed = false; rig.lobby.rooms.message(p, '{"t":"leave"}'); }
    assert.equal(rig.live().length, 0, 'no socket and no room left: the heartbeat stops');
  } finally {
    rig.restore();
  }
});

test('peer close codes: sendable codes are echoed, reserved / missing / unassigned codes answer 1000', async () => {
  const rig = await workerRig();
  try {
    const cases = [
      [1000, 1000], [1001, 1001], [1002, 1002], [1003, 1003], [1007, 1007], [1008, 1008], [1011, 1011], [1014, 1014],
      [3000, 3000], [4999, 4999],
      [1004, 1000], [1005, 1000], [1006, 1000], [1015, 1000], [999, 1000], [1016, 1000], [2999, 1000], [5000, 1000],
      [undefined, 1000], [1000.5, 1000], ['1001', 1000],
    ];
    for (const [code, want] of cases) {
      const c = rig.connect();
      c.s.emit('close', { code, reason: 'r' });
      assert.deepEqual(c.s.closed, [{ code: want, reason: want === code ? 'r' : '' }], `peer ${code} → ${want}`);
    }
    const c = rig.connect();
    c.s.emit('close', undefined); // no event object at all
    assert.deepEqual(c.s.closed, [{ code: 1000, reason: '' }]);
  } finally {
    rig.restore();
  }
});

test('a close started by the room is not answered again when the peer\'s reply arrives', async () => {
  const rig = await workerRig();
  try {
    const { a, b } = pair(rig);
    b.s.emit('message', { data: new Uint8Array(3).buffer }); // binary: rooms.js closes with 1003
    assert.deepEqual(b.s.closed.map((c) => c.code), [1003]);
    b.s.emit('close', { code: 1003, reason: '' }); // the peer's reply to our Close
    assert.deepEqual(b.s.closed.map((c) => c.code), [1003], 'no second Close frame');
    assert.deepEqual(a.last('room').players.map((p) => p.name), ['A']);
  } finally {
    rig.restore();
  }
});

test('a throwing ws.close in the close handler is contained and the player is still removed', async () => {
  const rig = await workerRig();
  try {
    const { a, b } = pair(rig);
    b.s.close = () => { throw new Error('WebSocket already closed'); };
    assert.doesNotThrow(() => b.s.emit('close', { code: 1000, reason: '' }));
    assert.deepEqual(a.last('room').players.map((p) => p.name), ['A'], 'the player was removed anyway');
    a.s.emit('close', { code: 1000 });
    assert.equal(rig.live().length, 0);
  } finally {
    rig.restore();
  }
});
