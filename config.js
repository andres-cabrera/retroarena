// config.js - Configuración centralizada (sobrescribible por variables de entorno)

const toInt = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

module.exports = {
  server: {
    port: toInt(process.env.PORT, 8080),
    env: process.env.NODE_ENV || 'development',
    corsOrigin: process.env.CORS_ORIGIN || '*',
  },

  players: {
    // Un jugador que no da señales de vida en este tiempo se elimina
    timeout: toInt(process.env.PLAYER_TIMEOUT, 60 * 1000),
    cleanupInterval: toInt(process.env.CLEANUP_INTERVAL, 15 * 1000),
    // Tiempo mínimo esperando antes de poder ser emparejado
    minWaitTime: toInt(process.env.MIN_WAIT_TIME, 500),
  },

  game: {
    champions: ['Warrior', 'Mage', 'Rogue'],
    elements: ['FIRE', 'WATER', 'EARTH'],
    attacksPerBattle: 5,
  },
};
