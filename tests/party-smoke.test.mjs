// Headless two-client party smoke test at the WebSocket level (no browser needed).
// Starts server.js on a free port for the duration of the test and drives two `ws` clients through
// a whole party: create (with avatar) → join by code → host picks a level → shared startAt →
// live progress / runs / standings → server-verified win → host leaves mid-results → the new host
// starts the next round. Also hits the score API over HTTP. The server is killed at the end.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { generateLevel, campaignParams, simulate } from '../public/js/level.js';
import { PROTOCOL_VERSION as V } from '../rooms.js';
import { expectedTravelMs } from './expected-travel.mjs';
import { RaceLink } from '../public/js/racelink.js';

const freePort = () => new Promise((ok, bad) => {
  const s = createServer();
  s.unref();
  s.on('error', bad);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A WebSocket client that records every message and can wait for one matching a predicate. */
function client(url) {
  return new Promise((ok, bad) => {
    const w = new WebSocket(url);
    const inbox = [];
    const waiters = [];
    w.on('message', (d) => {
      const m = JSON.parse(String(d));
      inbox.push(m);
      for (const x of [...waiters]) if (x.pred(m)) { waiters.splice(waiters.indexOf(x), 1); clearTimeout(x.timer); x.ok(m); }
    });
    w.on('error', bad);
    const c = {
      w, inbox,
      send: (m) => w.send(JSON.stringify(m)),
      /** Next message (from now on, or already received if `seen` is true) with `t` that passes `pred`. */
      wait(t, pred = () => true, { ms = 8000, seen = false } = {}) {
        const types = [].concat(t);
        const match = (m) => types.includes(m.t) && pred(m);
        if (seen) { const hit = [...inbox].reverse().find(match); if (hit) return Promise.resolve(hit); }
        return new Promise((res, rej) => {
          const x = { pred: match, ok: res, timer: setTimeout(() => rej(new Error(`timed out waiting for "${t}"`)), ms) };
          waiters.push(x);
        });
      },
      close: () => new Promise((r) => { if (w.readyState === WebSocket.CLOSED) return r(); w.once('close', r); w.close(); }),
    };
    w.on('open', () => c.wait('hello', undefined, { seen: true }).then((h) => { c.id = h.id; c.offset = h.now - Date.now(); ok(c); }, bad));
  });
}

test('two WebSocket clients: create, join, pick, play live, leaderboard, host handoff, score API', { timeout: 60000 }, async (t) => {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ['server.js'], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, PORT: String(port), SCORES_FILE: join(tmpdir(), `rq-party-smoke-${process.pid}.json`) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  // a timed-out test never reaches its `finally`: the server is killed from the after hook (and on exit) too
  const kill = () => { if (server.exitCode === null && !server.signalCode) server.kill(); };
  t.after(kill);
  process.once('exit', kill);
  const clients = [];
  try {
    await new Promise((ok, bad) => {
      server.stdout.on('data', (d) => String(d).includes('running') && ok());
      server.on('exit', (code) => bad(new Error(`server exited ${code}`)));
    });
    // the game page and the score API are served
    assert.equal((await fetch(base + '/')).status, 200);

    const host = await client(`ws://127.0.0.1:${port}/ws`);
    const guest = await client(`ws://127.0.0.1:${port}/ws`);
    clients.push(host, guest);
    assert.notEqual(host.id, guest.id);

    // create + join by code (lower case, like a typed code), avatars shown to both
    host.send({ t: 'create', v: V, name: 'Hana', avatar: 'panda' });
    const created = await host.wait('room', undefined, { seen: true });
    assert.match(created.code, /^[A-Z]{4}$/);
    guest.send({ t: 'join', v: V, code: created.code.toLowerCase(), name: 'Gus', avatar: '🦊' });
    const joined = await host.wait('room', (m) => m.players.length === 2);
    assert.deepEqual(joined.players.map((p) => [p.name, p.avatar]), [['Hana', 'panda'], ['Gus', '🦊']]);
    assert.equal((await guest.wait('room', (m) => m.players.length === 2, { seen: true })).hostId, host.id);

    // host picks Adventure level 2, 2 rounds; a guest cannot change settings
    guest.send({ t: 'settings', rounds: 7 });
    host.send({ t: 'settings', rounds: 3, pick: { type: 'level', level: 2 } });
    const set = await guest.wait('room', (m) => m.pick.type === 'level');
    assert.deepEqual([set.rounds, set.pick], [3, { type: 'level', level: 2 }]);

    // a stale tab (no protocol version, like the pre-negotiation client) cannot join the Adventure-pick room
    const stale = await client(`ws://127.0.0.1:${port}/ws`);
    clients.push(stale);
    assert.equal((await stale.wait('hello', undefined, { seen: true })).v, V);
    stale.send({ t: 'join', code: created.code, name: 'Old' });
    const upd = await stale.wait('error');
    assert.equal(upd.code, 'update');
    assert.match(upd.msg, /reload the page/i);
    stale.send({ t: 'create', v: V - 1, name: 'Old' });
    assert.equal((await stale.wait('error')).code, 'update');
    assert.equal(stale.inbox.some((m) => m.t === 'room'), false);

    // start: both get the same round with a future server startAt
    host.send({ t: 'start' });
    const [rh, rg] = await Promise.all([host.wait('round'), guest.wait('round')]);
    assert.deepEqual({ ...rh, now: 0 }, { ...rg, now: 0 });
    assert.equal(rh.level, 2);
    assert.ok(rh.startAt > rh.now, 'startAt is in the future');
    assert.ok(rh.startAt - rh.now <= 2100);
    const level = generateLevel(campaignParams(rh.level));

    assert.match(rh.roundId, /^[a-z0-9-]+$/);
    const id = rh.roundId;

    // a run before GO is refused, with the server's eligible launch time
    guest.send({ t: 'run', roundId: id, attempt: 1, choices: level.solution });
    const tooEarly = await guest.wait('rejected');
    assert.deepEqual([tooEarly.reason, tooEarly.roundId, tooEarly.attempt, tooEarly.startAt], ['too-early', id, 1, rh.startAt]);
    assert.ok(tooEarly.waitMs > 0 && tooEarly.waitMs <= 2100);

    // wait for GO using the server's own wait (no clock estimate needed)
    await sleep(tooEarly.waitMs + 50);

    // live progress reaches the other player; a client's claim to have won is not relayed
    guest.send({ t: 'progress', filled: 1, status: 'build' });
    const prog = await host.wait('progress');
    assert.deepEqual([prog.id, prog.filled, prog.total], [guest.id, 1, level.gapCount]);
    guest.send({ t: 'progress', filled: level.gapCount, status: 'won' });
    assert.equal((await host.wait('progress')).status, '');

    // a correct run is acknowledged (with its eligible finish time), relayed, and updates the live leaderboard
    const runSentAt = Date.now();
    guest.send({ t: 'run', roundId: id, attempt: 1, choices: level.solution });
    const ack = await guest.wait('runAck');
    assert.deepEqual([ack.roundId, ack.attempt, ack.result], [id, 1, 'win']);
    // the relay goes to another socket than the ack, so it may already be in (seen: true); only this round's run matches
    const relayed = await host.wait('run', (m) => m.roundId === id, { seen: true });
    assert.deepEqual([relayed.id, relayed.roundId], [guest.id, id]);
    const live = await host.wait('standings', (m) => m.standings.some((s) => s.id === guest.id && s.status === 'running'), { seen: true });
    assert.equal(live.roundId, id);
    assert.equal(live.standings.length, 2);
    // the same launch again (a retry) gets the same acknowledgement
    guest.send({ t: 'run', roundId: id, attempt: 1, choices: level.solution });
    assert.deepEqual(await guest.wait('runAck'), ack);

    // arrive at once: refused, and the server says how long the train still has to drive
    const travel = expectedTravelMs(simulate(level, level.solution).steps); // independent expectation
    guest.send({ t: 'arrived', roundId: id, attempt: 1, time: 0.001 });
    const early = await guest.wait('rejected');
    assert.deepEqual([early.reason, early.attempt, early.eligibleAt], ['too-fast', 1, ack.eligibleAt]);
    assert.ok(early.waitMs >= travel - (Date.now() - runSentAt) && early.waitMs <= travel, `waitMs ${early.waitMs}, travel ${travel}`);
    // then retry after waitMs, like the client does, until the server accepts it
    let over = null;
    let wait = early.waitMs;
    for (let i = 0; i < 5 && !over; i++) {
      await sleep(wait + 20);
      guest.send({ t: 'arrived', roundId: id, attempt: 1, time: 0.001 });
      const reply = await guest.wait(['roundOver', 'rejected']);
      if (reply.t === 'roundOver') over = reply;
      else { assert.equal(reply.reason, 'too-fast'); wait = reply.waitMs; }
    }
    assert.ok(over, 'the win was accepted');
    assert.ok(Date.now() - runSentAt >= travel, 'not before the train could have driven the route');
    assert.equal(over.roundId, id);
    assert.equal(over.winnerId, guest.id);
    assert.equal(over.winnerAvatar, '🦊');
    assert.ok(over.time >= travel / 1000 - 0.05, `server time ${over.time}s ≥ the ${travel} ms drive, not the client's 0.001s`);
    assert.equal(over.final, false);
    assert.deepEqual(over.standings.map((s) => [s.name, s.score, s.rank, s.status]), [['Gus', 1, 1, 'won'], ['Hana', 0, 2, 'done']]);
    assert.deepEqual(await host.wait('roundOver', undefined, { seen: true }), over);
    // a retried finish (its answer was "lost") gets the same result back, and scores nothing twice
    guest.send({ t: 'arrived', roundId: id, attempt: 1 });
    assert.deepEqual(await guest.wait('roundOver'), over);

    // host leaves on the results screen → guest is the new host with the last result, and can go on
    host.send({ t: 'leave' });
    const handoff = await guest.wait('room', (m) => m.hostId === guest.id);
    assert.equal(handoff.state, 'roundOver');
    assert.deepEqual(handoff.last, over);
    assert.equal((await guest.wait('left', undefined, { seen: true })).id, host.id);
    guest.send({ t: 'next' });
    const r2 = await guest.wait('round');
    assert.deepEqual([r2.round, r2.level], [2, 3]);
    assert.notEqual(r2.roundId, id);
    assert.equal(r2.standings[0].score, 1, 'score carries into round 2');

    // round 2 is raced the way the page races it: racelink.js (the browser's launch / finish retries, real
    // timers) over this real socket. The local train "arrives" at once, so the link itself has to hold the
    // finish until the server's eligible time.
    const lvl2 = generateLevel(campaignParams(r2.level));
    const travel2 = expectedTravelMs(simulate(lvl2, lvl2.solution).steps);
    const fails = [];
    const link = new RaceLink({ send: (m) => guest.send(m), serverNow: () => Date.now() + guest.offset, onFail: (what, reason) => fails.push([what, reason]) });
    guest.w.on('message', (d) => {
      const m = JSON.parse(String(d));
      if (m.t === 'runAck') link.onAck(m);
      else if (m.t === 'rejected') link.onRejected(m);
      else if (m.t === 'roundOver') link.onRoundOver(m);
    });
    link.begin(r2.roundId);
    await sleep(r2.startAt - r2.now + 50); // the shared GO
    const launchedAt = Date.now();
    assert.equal(link.launch(lvl2.solution), 1);
    link.arrive();
    const over2 = await guest.wait('roundOver', (m) => m.roundId === r2.roundId, { ms: travel2 + 10000 });
    assert.deepEqual(fails, []);
    assert.equal(over2.winnerId, guest.id);
    assert.ok(Date.now() - launchedAt >= travel2, `held until the drive time (${travel2} ms) had passed`);
    assert.ok(over2.time >= travel2 / 1000 - 0.05);
    assert.equal(link.attempt, 0, 'the round is over: no timers or attempts left');
    assert.equal(guest.inbox.filter((m) => m.t === 'run' && m.roundId === r2.roundId).length, 0, 'own launches are not echoed');

    // ping/pong for the client clock
    guest.send({ t: 'ping', c: 7 });
    assert.equal((await guest.wait('pong')).c, 7);

    // the score API over HTTP: L120 accepted, L161 / bad player refused with 400
    const post = (body) => fetch(base + '/api/score', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const ok = await post({ board: 'L120', player: 'smoketest01', name: 'Gus', time: 42.5, stars: 3 });
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).me.rank, 1);
    assert.equal((await post({ board: 'L161', player: 'smoketest01', name: 'Gus', time: 42.5, stars: 3 })).status, 400);
    assert.equal((await post({ board: 'L120', player: 'NOPE', name: 'Gus', time: 42.5, stars: 3 })).status, 400);
    assert.equal((await fetch(base + '/api/top?board=L120')).status, 200);
    assert.equal((await fetch(base + '/api/top?board=L999')).status, 400);

    assert.equal(server.exitCode, null, 'server still running');
  } finally {
    await Promise.all(clients.map((c) => c.close().catch(() => {})));
    server.kill();
    await new Promise((r) => (server.exitCode !== null || server.signalCode ? r() : server.once('exit', r)));
  }
});
