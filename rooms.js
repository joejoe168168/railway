// Online room logic, shared by the Node server (server.js) and the Cloudflare Worker (worker.js).
// A "socket" is anything with send(string); the host calls open/message/close.
const COLORS = ['#e8453c', '#2f7fe0', '#2fb36b', '#f2a516'];
const MAX_PLAYERS = 4;

export function createRooms() {
  const rooms = new Map();
  let nextId = 1;

  function makeCode() {
    const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    let c;
    do { c = Array.from({ length: 4 }, () => A[Math.floor(Math.random() * A.length)]).join(''); } while (rooms.has(c));
    return c;
  }

  const send = (client, msg) => { try { client.socket.send(JSON.stringify(msg)); } catch { /* socket already closed */ } };
  const broadcast = (room, msg, except) => { for (const p of room.players) if (p !== except) send(p, msg); };
  const publicPlayers = (room) => room.players.map((p) => ({ id: p.id, name: p.name, color: p.color, score: p.score }));

  function roomState(room) {
    return { t: 'room', code: room.code, hostId: room.hostId, players: publicPlayers(room), difficulty: room.difficulty, rounds: room.rounds, superSec: room.superSec, round: room.round, state: room.state };
  }

  function newRound(room) {
    room.round += 1;
    room.state = 'playing';
    room.winner = null;
    room.seed = Math.floor(Math.random() * 2 ** 31);
    broadcast(room, { t: 'round', round: room.round, rounds: room.rounds, seed: room.seed, difficulty: room.difficulty, superSec: room.superSec, players: publicPlayers(room) });
  }

  function leave(client) {
    const room = client.room;
    if (!room) return;
    room.players = room.players.filter((p) => p !== client);
    client.room = null;
    if (!room.players.length) { rooms.delete(room.code); return; }
    if (room.hostId === client.id) room.hostId = room.players[0].id;
    broadcast(room, { t: 'left', id: client.id, name: client.name });
    broadcast(room, roomState(room));
  }

  function freeColor(room) {
    return COLORS.find((c) => !room.players.some((p) => p.color === c)) || COLORS[0];
  }

  function open(socket) {
    const client = { id: String(nextId++), socket, name: 'Player', room: null, score: 0, color: COLORS[0] };
    send(client, { t: 'hello', id: client.id });
    return client;
  }

  function message(client, raw) {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    const room = client.room;
    const isHost = room && room.hostId === client.id;
    switch (m.t) {
      case 'create': {
        leave(client);
        const r = { code: makeCode(), hostId: client.id, players: [], difficulty: 'easy', rounds: 5, superSec: 0, round: 0, state: 'lobby', winner: null, seed: 0 };
        rooms.set(r.code, r);
        client.name = String(m.name || 'Player').slice(0, 16);
        client.score = 0;
        client.color = COLORS[0];
        client.room = r;
        r.players.push(client);
        send(client, roomState(r));
        break;
      }
      case 'join': {
        const r = rooms.get(String(m.code || '').toUpperCase().trim());
        if (!r) { send(client, { t: 'error', msg: 'Room not found. Check the code.' }); break; }
        if (r.players.length >= MAX_PLAYERS) { send(client, { t: 'error', msg: 'Room is full (max 4 players).' }); break; }
        leave(client);
        client.name = String(m.name || 'Player').slice(0, 16);
        client.score = 0;
        client.color = freeColor(r);
        client.room = r;
        r.players.push(client);
        broadcast(r, roomState(r));
        if (r.state === 'playing') send(client, { t: 'round', round: r.round, rounds: r.rounds, seed: r.seed, difficulty: r.difficulty, superSec: r.superSec, players: publicPlayers(r) });
        break;
      }
      case 'settings':
        if (!isHost || room.state === 'playing') break;
        if (['easy', 'moderate', 'hard', 'expert', 'tricky', 'master', 'junction', 'tunnel', 'reef', 'space', 'garden', 'toy', 'dino', 'ultimate'].includes(m.difficulty)) room.difficulty = m.difficulty;
        if ([0, 3, 5].includes(m.superSec)) room.superSec = m.superSec;
        if ([3, 5, 7, 10].includes(m.rounds)) room.rounds = m.rounds;
        broadcast(room, roomState(room));
        break;
      case 'start':
        if (!isHost) break;
        room.round = 0;
        for (const p of room.players) p.score = 0;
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
        broadcast(room, roomState(room));
        break;
      case 'progress':
        if (!room) break;
        broadcast(room, { t: 'progress', id: client.id, filled: m.filled | 0, total: m.total | 0, status: String(m.status || '').slice(0, 12) }, client);
        break;
      case 'run':
        if (!room || !Array.isArray(m.choices)) break;
        broadcast(room, { t: 'run', id: client.id, choices: m.choices.filter((c) => ['S', 'L', 'R'].includes(c)).slice(0, 12), round: room.round }, client);
        break;
      case 'arrived':
        if (!room || room.state !== 'playing' || room.winner) break;
        if (m.round !== room.round) break;
        room.winner = client.id;
        client.score += 1;
        room.state = room.round >= room.rounds ? 'over' : 'roundOver';
        broadcast(room, { t: 'roundOver', winnerId: client.id, winnerName: client.name, time: Number(m.time) || 0, round: room.round, rounds: room.rounds, final: room.state === 'over', players: publicPlayers(room) });
        break;
      case 'leave':
        leave(client);
        break;
    }
  }

  return { open, message, close: leave };
}
