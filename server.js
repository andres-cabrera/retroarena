const os = require('os');
const path = require('path');
const http = require('http');
const express = require('express');
const config = require('./config');

/** Direcciones IPv4 de la red local, para abrir el juego desde otro equipo. */
function lanUrls(port) {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => `http://${i.address}:${port}`);
}

// Servidor estático para jugar en local: el juego corre entero en el navegador
function createServer() {
  const app = express();
  app.disable('x-powered-by');
  // Solo se sirve public/: nunca el código del servidor ni .env
  app.use(express.static(path.join(__dirname, 'public'), { maxAge: config.server.env === 'production' ? '1h' : 0 }));
  app.get('/health', (req, res) => res.json({ status: 'ok' }));
  app.use((req, res) => res.status(404).json({ error: 'Not found' }));
  return { app, server: http.createServer(app) };
}

if (require.main === module) {
  const { server } = createServer();
  const { port, host } = config.server;
  server.listen(port, host, () => {
    console.log(`🎮 Titan Horde running`);
    console.log(`   Local:   http://localhost:${port}`);
    for (const url of lanUrls(port)) console.log(`   Network: ${url}`);
  });
}

module.exports = { createServer };
