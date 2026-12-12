import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { applyMove, getGameView, leaveGame, startGame } from './game.mjs';
import { chooseTrainingMove } from './training.mjs';

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const maxPlayers = 6;
const maxRooms = 1500;
const roomLifetime = 12 * 60 * 60 * 1000;
const rooms = new Map();
const sessions = new Map();
const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/piratsky-kapitan.jpg', ['piratsky-kapitan.jpg', 'image/jpeg']],
  ['/bludny-holandan.jpg', ['bludny-holandan.jpg', 'image/jpeg']],
]);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function publicRoom(room, player) {
  return {
    code: room.code,
    version: room.version,
    you: player.id,
    hostId: room.hostId,
    training: Boolean(room.botId),
    players: [...room.players.values()].map(({ id, nickname }) => ({ id, nickname })),
    game: room.game ? getGameView(room.game, player.id) : null,
  };
}

function createCode() {
  let code;
  do {
    code = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function addPlayer(room, nickname) {
  const token = randomBytes(32).toString('base64url');
  const player = { id: randomUUID(), nickname, token };
  room.players.set(player.id, player);
  room.hostId ??= player.id;
  room.lastSeen = Date.now();
  room.version += 1;
  sessions.set(token, { room, player });
  return player;
}

function isTrainingBotTurn(room) {
  return room.botId && room.game.phase === 'turn' && room.game.turnPlayerId === room.botId;
}

function scheduleTrainingTurn(room) {
  if (!isTrainingBotTurn(room)) return;

  setTimeout(() => {
    if (rooms.get(room.code) !== room || !isTrainingBotTurn(room)) return;

    const botView = getGameView(room.game, room.botId);
    applyMove(room.game, room.botId, chooseTrainingMove(botView));
    room.version += 1;
  }, 650).unref();
}

async function readJson(request) {
  let length = 0;
  const chunks = [];
  for await (const chunk of request) {
    length += chunk.length;
    if (length <= 4096) chunks.push(chunk);
  }
  if (length > 4096) throw new HttpError(413, 'Požadavek je příliš velký.');
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new HttpError(400, 'Neplatný požadavek.');
  }
}

function sendJson(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

async function route(request, path) {
  const { method } = request;
  const isTraining = path === '/api/training';
  const createsRoom = isTraining || path === '/api/rooms';
  if (method === 'POST' && (createsRoom || path === '/api/join')) {
    const body = await readJson(request);
    const nickname = typeof body.nickname === 'string' ? body.nickname.trim() : '';
    if (!nickname || nickname.length > 20 || /[\u0000-\u001f\u007f]/u.test(nickname)) {
      throw new HttpError(400, 'Zadej přezdívku o délce 1 až 20 znaků.');
    }

    if (createsRoom) {
      if (rooms.size >= maxRooms) throw new HttpError(503, 'Server je plný. Zkus to později.');
      const code = createCode();
      const room = { code, version: 0, players: new Map(), hostId: null, game: null };
      rooms.set(code, room);
      const player = addPlayer(room, nickname);
      if (isTraining) {
        const bot = { id: randomUUID(), nickname: 'Počítač' };
        room.botId = bot.id;
        room.players.set(bot.id, bot);
        room.game = startGame([player.id, bot.id]);
        scheduleTrainingTurn(room);
      }
      return { token: player.token, room: publicRoom(room, player) };
    }

    const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
    if (!code) throw new HttpError(400, 'Zadej kód místnosti.');
    const room = rooms.get(code);
    if (!room) throw new HttpError(404, 'Místnost s tímto kódem neexistuje.');
    if (room.game) throw new HttpError(409, 'Hra už začala.');
    if (room.players.size >= maxPlayers) throw new HttpError(409, 'Místnost je plná.');
    const player = addPlayer(room, nickname);
    return { token: player.token, room: publicRoom(room, player) };
  }

  const getState = method === 'GET' && path === '/api/state';
  const command = method === 'POST' && ['/api/start', '/api/move', '/api/leave'].includes(path);
  if (!getState && !command) throw new HttpError(404, 'Stránka neexistuje.');

  const body = command ? await readJson(request) : null;
  const token = request.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]+)$/)?.[1];
  const session = sessions.get(token);
  if (!session) throw new HttpError(401, 'Tvoje připojení k místnosti vypršelo.');
  const { room, player } = session;
  room.lastSeen = Date.now();
  if (getState) return publicRoom(room, player);

  if (path === '/api/leave') {
    sessions.delete(token);
    if (room.game) {
      leaveGame(room.game, player.id);
      room.version += 1;
      if (![...room.players.values()].some((member) => sessions.has(member.token))) rooms.delete(room.code);
      return {};
    }
    room.players.delete(player.id);
    if (!room.players.size) rooms.delete(room.code);
    else if (room.hostId === player.id) room.hostId = room.players.keys().next().value;
    room.version += 1;
    return {};
  }

  if (path === '/api/start') {
    if (room.hostId !== player.id) throw new HttpError(403, 'Hru spouští hostitel.');
    if (room.game) throw new HttpError(409, 'Hra už začala.');
    if (room.players.size < 2) throw new HttpError(409, 'Ke hře jsou potřeba alespoň dva hráči.');
    room.game = startGame([...room.players.keys()]);
  } else {
    if (!room.game) throw new HttpError(409, 'Hra ještě nezačala.');
    if (body.version !== room.version) throw new HttpError(409, 'Hra se mezitím změnila. Zkus to znovu.');
    try {
      applyMove(room.game, player.id, body);
    } catch (error) {
      throw new HttpError(409, error.message);
    }
  }

  room.version += 1;
  scheduleTrainingTurn(room);
  return publicRoom(room, player);
}

setInterval(() => {
  const cutoff = Date.now() - roomLifetime;
  for (const [code, room] of rooms) {
    if (room.lastSeen >= cutoff) continue;
    for (const { token } of room.players.values()) sessions.delete(token);
    rooms.delete(code);
  }
}, 60_000).unref();

const server = createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    const path = new URL(request.url, 'http://localhost').pathname;
    const file = (request.method === 'GET' || request.method === 'HEAD') && staticFiles.get(path);
    if (file) {
      const [filename, mimeType] = file;
      const data = await readFile(new URL(filename, import.meta.url));
      response.writeHead(200, { 'Content-Type': mimeType });
      response.end(request.method === 'HEAD' ? undefined : data);
      return;
    }
    sendJson(response, 200, await route(request, path));
  } catch (error) {
    if (error instanceof HttpError) {
      sendJson(response, error.status, { error: error.message });
      return;
    }
    console.error(error);
    sendJson(response, 500, { error: 'Server narazil na chybu.' });
  }
});

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '0.0.0.0';
server.listen(port, host, () => {
  console.log(`Lhářovy kostky běží na http://${host}:${server.address().port}`);
});
