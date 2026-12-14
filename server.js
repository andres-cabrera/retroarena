const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const config = require('./config');

const { champions: CHAMPIONS, elements: ELEMENTS, attacksPerBattle: ATTACKS_PER_BATTLE } = config.game;

const app = express();
app.disable('x-powered-by');
app.use(cors({ origin: config.server.corsOrigin }));
app.use(express.json({ limit: '10kb' }));
// Solo se sirve la carpeta public/: nunca el código del servidor ni .env
app.use(express.static(path.join(__dirname, 'public'), { maxAge: config.server.env === 'production' ? '1h' : 0 }));

// ============ ESTADO EN MEMORIA ============
/** @type {Map<string, {id: string, champion: string|null, x: number, y: number, attacks: string[]|null, pairedWith: string|null, createdAt: number, lastSeen: number}>} */
const players = new Map();

const generateId = () => `player_${crypto.randomUUID()}`;

function touch(player) {
  player.lastSeen = Date.now();
}

function unpair(player) {
  const partner = player.pairedWith && players.get(player.pairedWith);
  if (partner && partner.pairedWith === player.id) {
    partner.pairedWith = null;
    partner.opponentLeft = true;
  }
  player.pairedWith = null;
}

function removePlayer(id) {
  const player = players.get(id);
  if (!player) return;
  unpair(player);
  players.delete(id);
}

// Elimina jugadores que cerraron la pestaña sin avisar
setInterval(() => {
  const now = Date.now();
  for (const player of players.values()) {
    if (now - player.lastSeen > config.players.timeout) {
      log(`Removing inactive player ${player.id}`);
      removePlayer(player.id);
    }
  }
}, config.players.cleanupInterval).unref();

function log(...args) {
  if (config.server.env !== 'test') console.log(...args);
}

// Middleware: carga el jugador de :playerId o responde 404
function loadPlayer(req, res, next) {
  const player = players.get(req.params.playerId);
  if (!player) return res.status(404).json({ error: 'Player not found' });
  touch(player);
  req.player = player;
  next();
}

const isFiniteNumber = (n) => typeof n === 'number' && Number.isFinite(n);

// ============ ENDPOINTS ============

app.get('/health', (req, res) => {
  res.json({ status: 'ok', players: players.size });
});

// Nuevo jugador
app.get('/join', (req, res) => {
  const now = Date.now();
  const id = generateId();
  players.set(id, {
    id,
    champion: null,
    x: 0,
    y: 0,
    attacks: null,
    pairedWith: null,
    opponentLeft: false,
    createdAt: now,
    lastSeen: now,
  });
  log(`Player joined: ${id}`);
  res.type('text').send(id);
});

// Selección de campeón
app.post('/champion/:playerId', loadPlayer, (req, res) => {
  const { champion } = req.body || {};
  if (!CHAMPIONS.includes(champion)) {
    return res.status(400).json({ error: `Invalid champion. Use one of: ${CHAMPIONS.join(', ')}` });
  }
  req.player.champion = champion;
  req.player.createdAt = Date.now(); // empieza a contar la espera desde aquí
  res.json({ success: true, playerId: req.player.id, champion });
});

// Matchmaking: devuelve el rival si ya hay pareja, o empareja con el primero libre
app.get('/opponents', (req, res) => {
  const player = players.get(req.query.playerId);
  if (!player) return res.status(404).json({ error: 'Player not found', opponents: [] });
  touch(player);

  if (!player.pairedWith) {
    const now = Date.now();
    const candidate = [...players.values()].find(
      (p) =>
        p.id !== player.id &&
        !p.pairedWith &&
        p.champion &&
        now - p.lastSeen < 5000 && // sigue buscando activamente
        now - p.createdAt > config.players.minWaitTime
    );
    if (candidate && player.champion) {
      player.pairedWith = candidate.id;
      candidate.pairedWith = player.id;
      player.attacks = candidate.attacks = null;
      player.opponentLeft = candidate.opponentLeft = false;
      player.inBattle = candidate.inBattle = false;
      log(`Players paired: ${player.id} vs ${candidate.id}`);
    }
  }

  const opponent = player.pairedWith && players.get(player.pairedWith);
  res.json({ opponents: opponent ? [{ id: opponent.id, champion: opponent.champion }] : [] });
});

// Posición propia -> posición del rival
app.post('/champion/:playerId/position', loadPlayer, (req, res) => {
  const { x, y, inBattle = false } = req.body || {};
  if (!isFiniteNumber(x) || !isFiniteNumber(y)) {
    return res.status(400).json({ error: 'x and y must be numbers' });
  }
  const player = req.player;
  player.x = x;
  player.y = y;
  player.inBattle = Boolean(inBattle);

  const opponent = player.pairedWith && players.get(player.pairedWith);
  const enemies = opponent
    ? [{ id: opponent.id, x: opponent.x, y: opponent.y, inBattle: Boolean(opponent.inBattle), champion: { name: opponent.champion } }]
    : [];
  res.json({ enemies, opponentLeft: player.opponentLeft });
});

// Enviar ataques
app.post('/champion/:playerId/attacks', loadPlayer, (req, res) => {
  const { attacks } = req.body || {};
  if (
    !Array.isArray(attacks) ||
    attacks.length !== ATTACKS_PER_BATTLE ||
    !attacks.every((a) => ELEMENTS.includes(a))
  ) {
    return res.status(400).json({ error: `attacks must be ${ATTACKS_PER_BATTLE} of ${ELEMENTS.join(', ')}` });
  }
  if (!req.player.pairedWith) return res.status(409).json({ error: 'Player not paired' });

  req.player.attacks = attacks;
  res.json({ success: true });
});

// Leer ataques del rival (solo si es tu pareja)
app.get('/champion/:playerId/attacks', (req, res) => {
  const opponent = players.get(req.params.playerId);
  const requester = players.get(req.query.playerId);
  if (!requester) return res.status(404).json({ error: 'Player not found', attacks: [] });
  touch(requester);

  if (!opponent || opponent.pairedWith !== requester.id) {
    return res.status(409).json({ error: 'Not paired', attacks: [], opponentLeft: requester.opponentLeft });
  }
  res.json({ attacks: opponent.attacks || [] });
});

// Salir (sendBeacon envía POST al cerrar la pestaña)
app.post('/leave/:playerId', (req, res) => {
  removePlayer(req.params.playerId);
  res.status(204).end();
});

app.use((req, res) => res.status(404).json({ error: 'Not found' }));

app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

// ============ INICIO ============
if (require.main === module) {
  app.listen(config.server.port, () => {
    console.log(`🎮 Retro Arena running at http://localhost:${config.server.port}`);
  });
}

module.exports = app;
