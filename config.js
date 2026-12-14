// config.js - Configuración centralizada (sobrescribible por variables de entorno)

const toInt = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

module.exports = {
  server: {
    port: toInt(process.env.PORT, 8080),
    // 0.0.0.0 = accesible desde otros equipos de la red local
    host: process.env.HOST || '0.0.0.0',
    env: process.env.NODE_ENV || 'development',
  },

  game: {
    champions: ['Warrior', 'Mage', 'Rogue'],
    elements: ['FIRE', 'WATER', 'EARTH'],
    attacksPerBattle: 5,
    maxPlayers: toInt(process.env.MAX_PLAYERS, 16),
    tickMs: 50, // 20 actualizaciones por segundo
    championSize: 0.16, // tamaño relativo al mapa (coordenadas normalizadas 0..1)
    spawnGraceMs: 2000, // inmunidad a colisiones tras aparecer
    battleTimeoutMs: toInt(process.env.BATTLE_TIMEOUT, 30000),
  },
};
