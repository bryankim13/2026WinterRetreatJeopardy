import { finalView, runFinal, submitFinal } from './final-round.js';
import qrcode from 'qrcode-generator';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { readFile } from 'node:fs/promises';
import { deck } from './public/deck.js';

const rooms = new Map();
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const port = Number(process.env.PORT || 3000);
const localAddress = Object.values(networkInterfaces()).flat()
  .filter(entry => entry.family === 'IPv4' && !entry.internal)
  .find(entry => !entry.address.startsWith('169.254.'))?.address;

function send(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(payload));
}

function view(room, privateHost = false, teamId) {
  const { active, used, code, teams } = room;
  return {
    final: finalView(room.final, privateHost, teamId),
    code, used, joinURL: room.joinURL, total: deck.reduce((sum, category) => sum + category.clues.length, 0),
    teams: teams.map(({ id, name, score, connections }) => ({ id, name, score, online: connections > 0 })),
    categories: deck.map(({ name, icon }) => ({ name, icon })),
    active: active && {
      id: active.id, round: active.round, value: active.value, winner: active.winner, open: active.open,
      unlocked: active.unlocked, solved: active.solved, revealed: active.revealed,
      finishOrder: active.finishOrder, skipped: active.skipped,
      tried: active.tried, question: active.question, challenge: active.challenge,
      answer: privateHost || active.revealed ? active.answer : undefined,
    },
  };
}

function broadcast(room) {
  for (const client of room.clients) {
    const data = view(room, client.privateHost, client.teamId);
    client.res.write(`data: ${JSON.stringify(data)}\n\n`);
  }
}

function createRoom() {
  let code;
  do {
    code = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('');
  } while (rooms.has(code));
  const room = { code, hostToken: randomUUID(), teams: [], clients: new Set(), used: [], active: null };
  rooms.set(code, room);
  return room;
}

async function body(req) {
  let data = '';
  for await (const chunk of req) {
    data += chunk;
    if (data.length > 8192) throw new Error('Request is too large.');
  }
  return JSON.parse(data || '{}');
}

function updateGame(room, data) {
  if (room.final || data.action === 'start-final') return runFinal(room, data, broadcast);
  const active = room.active;
  if (active && data.clueId !== active.id) return false;
  switch (data.action) {
    case 'select': {
      const { category, row } = data;
      if (active || !Number.isInteger(category) || !Number.isInteger(row)) break;
      const clue = deck[category]?.clues[row];
      const id = `${category}-${row}`;
      if (!clue || room.used.includes(id)) break;
      room.active = {
        id, value: (row + 1) * 100,
        question: clue.rules ?? clue[0], answer: clue[1],
        challenge: deck[category].challenge ? clue.title : undefined,
        finishOrder: [], skipped: 0,
        open: false, unlocked: false, solved: false, winner: null,
        revealed: false, tried: [], round: null,
      };
      return true;
    }
    case 'skip':
    case 'award': {
      if (!active?.challenge || !active.open || active.round !== data.round) break;
      if (active.finishOrder[active.skipped] !== data.teamId) break;
      if (data.action === 'skip') {
        if (!data.teamId) break;
        active.skipped++;
        return true;
      }
      const team = room.teams.find(team => team.id === data.teamId);
      if (!team) break;
      team.score += active.value;
      active.winner = team.id;
      active.open = false;
      return true;
    }
    case 'open':
      if (!active || active.unlocked) break;
      active.round = randomBytes(12).toString('hex');
      active.unlocked = true;
      active.open = true;
      return true;
    case 'correct':
    case 'incorrect': {
      const team = room.teams.find(team => team.id === active?.winner);
      if (!team || active.challenge || data.teamId !== team.id || data.round !== active.round) break;
      active.tried.push(team.id);
      active.winner = null;
      if (data.action === 'correct') {
        team.score += active.value;
        active.solved = true;
        active.open = false;
      } else {
        team.score -= active.value;
        if (!active.revealed) active.winner = active.finishOrder[active.tried.length] ?? null;
      }
      return true;
    }
    case 'reveal':
      if (!active?.unlocked || active.challenge || active.revealed) break;
      active.open = false;
      active.revealed = true;
      return true;
    case 'finish':
      if (!active) break;
      room.used.push(active.id);
      room.active = null;
      return true;
    case 'cancel':
      if (!active || active.revealed || active.tried.length || (active.challenge && active.winner)) break;
      room.active = null;
      return true;
  }
  return false;
}

const assets = {
  '/': ['index.html', 'text/html'],
  '/host': ['index.html', 'text/html'],
  '/display': ['index.html', 'text/html'],
  '/join': ['index.html', 'text/html'],
  '/qrcode.js': ['../node_modules/qrcode-generator/qrcode.js', 'text/javascript'],
  '/app.js': ['app.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
};

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    if (req.method === 'GET' && Object.hasOwn(assets, path)) {
      const [file, type] = assets[path];
      const contents = await readFile(new URL(`./public/${file}`, import.meta.url));
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-cache' });
      return res.end(contents);
    }
    if (req.method === 'POST' && path === '/api/rooms') {
      const room = createRoom();
      room.joinURL = localAddress ? `http://${localAddress}:${server.address().port}/join` : null;
      return send(res, 201, { code: room.code, token: room.hostToken, joinURL: room.joinURL });
    }
    const match = path.match(/^\/api\/rooms\/([A-Z2-9]{6})\/(join|events|action|buzz|pair|claim|display|final)$/);
    const room = match && rooms.get(match[1]);
    if (!room) return send(res, 404, { error: 'Room not found. Check the room code and try again.' });
    const route = match[2];
    if (['events', 'display'].includes(route) && req.method === 'GET') {
      const token = route === 'events' ? url.searchParams.get('token') : null;
      const host = token === room.hostToken;
      const team = room.teams.find(team => team.token === token);
      const privateHost = Boolean(token && room.controller === token);
      if (route !== 'display' && !host && !privateHost && !team) return send(res, 401, { error: 'This room session has expired.' });
      res.writeHead(200, {
        'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
      });
      const client = { res, privateHost, teamId: team?.id };
      room.clients.add(client);
      if (team) team.connections++;
      broadcast(room);
      const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 15000);
      res.on('close', () => {
        clearInterval(heartbeat);
        room.clients.delete(client);
        if (team) {
          team.connections--;
          broadcast(room);
        }
      });
      return;
    }
    if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed.' });
    let data;
    try {
      data = await body(req);
      if (!data || typeof data !== 'object') throw new Error();
    } catch {
      return send(res, 400, { error: 'Invalid request.' });
    }
    if (route === 'join') {
      if (room.final) return send(res, 409, { error: 'The final round has started. Joining is closed.' });
      const name = typeof data.name === 'string' ? data.name.trim().replace(/\s+/g, ' ') : '';
      if (!name || name.length > 24) return send(res, 400, { error: 'Enter a team name up to 24 characters.' });
      if (room.teams.length >= 32) return send(res, 409, { error: 'This room is full.' });
      if (room.teams.some(team => team.name.toLowerCase() === name.toLowerCase())) {
        return send(res, 409, { error: 'That team name is already taken.' });
      }
      const team = { id: randomUUID(), token: randomUUID(), name, score: 0, connections: 0 };
      room.teams.push(team);
      broadcast(room);
      return send(res, 201, { code: room.code, token: team.token, id: team.id });
    }
    const token = req.headers.authorization?.slice(7);
    if (route === 'pair' && token === room.hostToken) {
      const target = new URL(data.origin);
      if (!['http:', 'https:'].includes(target.protocol)) return send(res, 400, { error: 'Invalid address.' });
      const key = randomUUID();
      const link = new URL('/host?code=' + room.code, target.origin);
      link.hash = key;
      const qr = qrcode(0, 'M');
      qr.addData(link.href);
      qr.make();
      room.pairing = { key, expires: Date.now() + 120000 };
      return send(res, 201, { link: link.href, image: qr.createDataURL(6, 24) });
    }
    if (route === 'claim') {
      if (!room.pairing || room.pairing.key !== data.key || Date.now() >= room.pairing.expires) {
        return send(res, 403, { error: 'Pairing link expired or already used. Open Host setup for a new code.' });
      }
      delete room.pairing;
      room.controller = randomUUID();
      for (const client of room.clients) {
        if (client.privateHost) {
          room.clients.delete(client);
          client.res.end();
        }
      }
      return send(res, 200, { code: room.code, token: room.controller });
    }
    if (route === 'action' && token && (token === room.hostToken || token === room.controller)) {
      if (!updateGame(room, data)) return send(res, 409, { error: 'That action is unavailable right now.' });
      broadcast(room);
      return send(res, 200, { ok: true });
    }
    if (route === 'final') {
      const team = room.teams.find(team => team.token === token);
      if (!team || !submitFinal(room.final, team, data)) {
        return send(res, 409, { error: 'Submission closed, invalid or already received.' });
      }
      broadcast(room);
      return send(res, 200, { ok: true });
    }
    if (route === 'buzz') {
      const team = room.teams.find(team => team.token === token);
      if (!team) return send(res, 401, { error: 'Join the room before buzzing.' });
      const active = room.active;
      if (!active?.open || active.round !== data.round || active.finishOrder.includes(team.id)) {
        return send(res, 409, { error: 'The buzzer is locked.' });
      }
      active.finishOrder.push(team.id);
      if (!active.challenge && !active.winner) active.winner = team.id;
      broadcast(room);
      return send(res, 200, { ok: true });
    }
    return send(res, 401, { error: 'You do not have access to this action.' });
  } catch (error) {
    console.error(error);
    if (!res.headersSent) send(res, 500, { error: 'Something went wrong on the server.' });
    else res.end();
  }
});

server.listen(port, '0.0.0.0', () => {
  const actualPort = server.address().port;
  console.log(`Buzzroom host: http://localhost:${actualPort}`);
  if (localAddress) console.log(`Team join:    http://${localAddress}:${actualPort}/join`);
});
