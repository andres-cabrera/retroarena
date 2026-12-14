# Retro Arena

Juego retro de combate por elementos. Se puede jugar **online 1 vs 1** o **contra la CPU** si no se conecta otro jugador.

## Requisitos

- Node.js 18+

## Uso

```bash
npm install
npm start        # http://localhost:8080
npm run dev      # recarga automática con nodemon
npm test         # tests de la API (node:test)
```

## Cómo jugar

1. Elige un campeón: **Warrior**, **Mage** o **Rogue**. Cada uno tiene 5 ataques.
2. El juego busca un rival durante 10 segundos. Si no aparece nadie (o pulsas *Play vs CPU now*), juegas contra 3 enemigos de la CPU.
3. Muévete por el mapa con las **flechas / WASD** o con la cruceta en pantalla.
4. Al tocar a un enemigo empieza el combate. Elige tus 5 ataques en orden; gana quien se lleve más rondas.
   - 🔥 beats 🌱 · 🌱 beats 💧 · 💧 beats 🔥
5. En modo CPU, derrota a los 3 enemigos para limpiar la arena.

## Estructura

```
server.js          API Express + archivos estáticos de public/
config.js          Configuración (variables de entorno)
public/
  index.html       Pantallas: selección, búsqueda, mapa, combate
  styles.css       Estilos (variables CSS, responsive, reduced-motion)
  retro-arena.js   Lógica del juego (requestAnimationFrame, sincronización PvP, IA de la CPU)
  assets/          Sprites, mapa y vídeo de fondo
test/              Tests de la API
```

Al navegador solo se sirve `public/`. El código del servidor y el `.env` nunca quedan expuestos.

## API

| Método | Ruta | Descripción |
|--------|-------|-------------|
| GET  | `/join` | Crea un jugador y devuelve su id (texto) |
| POST | `/champion/:id` | `{ champion: "Warrior" \| "Mage" \| "Rogue" }` |
| GET  | `/opponents?playerId=` | Matchmaking: devuelve el rival emparejado, si lo hay |
| POST | `/champion/:id/position` | `{ x, y, inBattle }` (normalizadas 0–1) → `{ enemies, opponentLeft }` |
| POST | `/champion/:id/attacks` | `{ attacks: [5 × "FIRE" \| "WATER" \| "EARTH"] }` |
| GET  | `/champion/:opponentId/attacks?playerId=` | Ataques del rival (solo si estás emparejado con él) |
| POST | `/leave/:id` | Sale del juego (se envía con `sendBeacon` al cerrar la pestaña) |
| GET  | `/health` | Comprobación de estado |

## Variables de entorno

Ver `.env.example`: `PORT`, `NODE_ENV`, `CORS_ORIGIN`, `PLAYER_TIMEOUT`, `CLEANUP_INTERVAL`, `MIN_WAIT_TIME`.
