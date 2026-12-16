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
    // Elementos, vida, daño y disparos: ver public/combat.js (compartido con el navegador)
    speed: 0.125, // fracción del mapa por segundo (igual que SPEED en el cliente)
    maxPlayers: toInt(process.env.MAX_PLAYERS, 16),
    tickMs: 50, // 20 actualizaciones por segundo
    championSize: 0.05, // tamaño relativo al mapa (arena grande: el campeón ocupa poco; coordenadas 0..1)
  },
};
