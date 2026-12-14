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
    champions: ['Sorceress', 'Shaman', 'Behemoth', 'Knight', 'Reaper'],
    // Ciclo de 5 elementos: cada uno vence a 2 y pierde contra 2
    beats: {
      FIRE: ['NATURE', 'SHADOW'],
      WATER: ['FIRE', 'SHADOW'],
      NATURE: ['WATER', 'LIGHTNING'],
      LIGHTNING: ['WATER', 'FIRE'],
      SHADOW: ['NATURE', 'LIGHTNING'],
    },
    attacksPerBattle: 5,
    maxPlayers: toInt(process.env.MAX_PLAYERS, 16),
    tickMs: 50, // 20 actualizaciones por segundo
    championSize: 0.16, // tamaño relativo al mapa (coordenadas normalizadas 0..1)
    spawnGraceMs: 2000, // inmunidad a colisiones tras aparecer
    battleTimeoutMs: toInt(process.env.BATTLE_TIMEOUT, 30000),
  },
};
