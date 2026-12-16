const os = require('os');
const path = require('path');
const http = require('http');
const express = require('express');
const { WebSocketServer } = require('ws');
const config = require('./config');
const { Game } = require('./lib/game');

const log = (...args) => config.server.env !== 'test' && console.log(...args);

/** Direcciones IPv4 de la red local, para compartir el link. */
function lanUrls(port) {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => `http://${i.address}:${port}`);
}

function createServer() {
  const app = express();
  app.disable('x-powered-by');
  // Solo se sirve public/: nunca el código del servidor ni .env
  app.use(express.static(path.join(__dirname, 'public'), { maxAge: config.server.env === 'production' ? '1h' : 0 }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4 * 1024 });
  const sockets = new Map(); // playerId -> ws

  const send = (playerId, msg) => {
    const ws = sockets.get(playerId);
    if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  };
  const game = new Game(send);

  app.get('/health', (req, res) => res.json({ status: 'ok', players: game.players.size }));
  app.get('/info', (req, res) => res.json({ lanUrls: lanUrls(server.address()?.port ?? config.server.port) }));
  app.use((req, res) => res.status(404).json({ error: 'Not found' }));

  wss.on('connection', (ws) => {
    let playerId = null;
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return ws.send(JSON.stringify({ type: 'error', error: 'Invalid JSON' }));
      }
      if (!msg || typeof msg.type !== 'string') return;

      if (msg.type === 'join') {
        if (playerId) return;
        const { player, error } = game.join(msg);
        if (error) return ws.send(JSON.stringify({ type: 'error', error }));
        playerId = player.id;
        sockets.set(playerId, ws);
        log(`+ ${player.name} (${player.champion}) joined · ${game.players.size} online`);
        return send(playerId, { type: 'welcome', id: playerId, x: player.x, y: player.y, map: game.mapId, players: game.snapshot() });
      }
      if (!playerId) return;

      if (msg.type === 'move') return game.move(playerId, msg);
      if (msg.type === 'ultimate') return game.ultimate(playerId);
    });

    ws.on('close', () => {
      if (!playerId) return;
      const name = game.players.get(playerId)?.name;
      game.leave(playerId);
      sockets.delete(playerId);
      log(`- ${name} left · ${game.players.size} online`);
    });
  });

  // Bucle del juego: disparos, daño y difusión del estado
  const tick = setInterval(() => {
    if (!game.players.size) return;
    const hits = game.update();
    const payload = JSON.stringify({
      type: 'state',
      players: game.snapshot(),
      projectiles: game.projectilesSnapshot(),
      hits: game.hitsSnapshot(hits),
      map: game.mapId,
    });
    for (const ws of sockets.values()) if (ws.readyState === ws.OPEN) ws.send(payload);
  }, config.game.tickMs);

  // Detecta conexiones muertas (wifi caído, portátil suspendido…)
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      ws.isAlive = false;
      ws.ping();
    }
  }, 10000);

  server.on('close', () => {
    clearInterval(tick);
    clearInterval(heartbeat);
    for (const ws of wss.clients) ws.terminate();
  });

  return { app, server, game };
}

if (require.main === module) {
  const { server } = createServer();
  const { port, host } = config.server;
  server.listen(port, host, () => {
    console.log(`🎮 Retro Arena running`);
    console.log(`   Local:   http://localhost:${port}`);
    for (const url of lanUrls(port)) console.log(`   Network: ${url}   <- share this link on your LAN`);
  });
}

module.exports = { createServer };
