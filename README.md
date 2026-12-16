# Retro Arena

Juego retro de combate por elementos. Tiene dos modos: **1 Player** contra la CPU y **Multiplayer** en tiempo real para quienes estén en la misma red local.

## Requisitos

- Node.js 18+

## Uso

```bash
npm install
npm start        # http://localhost:8080
npm run dev      # recarga automática con nodemon
npm test         # tests
```

## Cómo jugar

**Controles:** flechas / WASD o la cruceta en pantalla.
**Combate:** eliges 5 ataques en orden y gana quien se lleve más rondas.
**Arena:** la lava no se puede cruzar; se camina por la piedra, las rocas y los puentes. La arena de fuego está dibujada con código, en pixel art (`public/arena-art.js`), a partir de la misma grilla que decide dónde se puede pisar; no usa imágenes de terceros y la lava se mueve. La arena es mucho más grande que la pantalla: la vista usa todo el ancho de la ventana y la cámara sigue a tu campeón.
**Niveles:** todos empiezan en nivel 1 y suben uno por cada rival que vencen; un empate vale medio nivel (dos empates suben uno). Desde el nivel 2 el campeón tiene un aura de su elemento, más grande con cada nivel.

### Campeones y elementos

| Campeón | Elemento | Ataques |
|---------|----------|---------|
| Sorceress | 🔥 Fire | 🔥🔥🔥 🌿🌑 |
| Shaman | 💧 Water | 💧💧💧 🌑🔥 |
| Behemoth | 🌿 Nature | 🌿🌿🌿 💧⚡ |
| Knight | ⚡ Lightning | ⚡⚡⚡ 🔥💧 |
| Reaper | 🌑 Shadow | 🌑🌑🌑 ⚡🌿 |

Cada elemento vence a 2 y pierde contra 2, así que ninguno domina:

| Elemento | Vence a | Pierde contra |
|----------|---------|---------------|
| 🔥 Fire | 🌿 Nature, 🌑 Shadow | 💧 ⚡ |
| 💧 Water | 🔥 Fire, 🌑 Shadow | 🌿 ⚡ |
| 🌿 Nature | 💧 Water, ⚡ Lightning | 🔥 🌑 |
| ⚡ Lightning | 💧 Water, 🔥 Fire | 🌿 🌑 |
| 🌑 Shadow | 🌿 Nature, ⚡ Lightning | 🔥 💧 |

Cada campeón tiene 3 ataques de su elemento y 2 que contrarrestan sus debilidades. Las reglas están definidas en `config.js` (servidor) y en `public/retro-arena.js` (cliente).

### 1 Player
Te enfrentas a los otros 4 campeones, controlados por la CPU, que se mueven por el mapa. Para ganar hay que derrotarlos a todos.

### Multiplayer (red local)
1. En un equipo, ejecuta `npm start`. La consola muestra el link de red, por ejemplo `Network: http://192.168.1.20:8080`.
2. El resto de jugadores de la misma red (wifi o cable) abre ese link en su navegador, también desde el móvil.
3. Cada uno elige **Multiplayer**, escribe su nombre y elige campeón.
4. Todos comparten el mismo mapa en tiempo real. Cuando dos jugadores se tocan empieza un combate entre ellos; al terminar, los dos reaparecen en otro punto del mapa.
5. El marcador muestra las victorias de cada jugador. El link para invitar aparece debajo del mapa.

> Si los demás no logran conectarse, revisa que el firewall del equipo que hace de servidor permita conexiones entrantes de Node.js en ese puerto. En Windows aparece un aviso la primera vez: marca "Private networks".

## Estructura

```
server.js          Servidor HTTP + WebSocket (/ws) y archivos estáticos de public/
lib/game.js        Lógica del multijugador: jugadores, colisiones y combates
config.js          Configuración (variables de entorno)
public/
  index.html       Pantallas: selección, búsqueda, mapa, combate
  styles.css       Estilos (variables CSS, responsive, reduced-motion)
  arena-art.js     Dibujo de la arena en pixel art (navegador y Node)
  retro-arena.js   Cliente: modos, mapa, combate e IA de la CPU
  assets/          Sprites (assets/champions/), portada y vídeo de fondo
scripts/
  build-arena-art.js  Genera assets/arena-fire.png (npm run build:art)
test/              Tests (lógica + WebSocket)
```

El modo 1 Player también se publica en GitHub Pages (andres-cabrera.com/retroarena/) con el workflow `.github/workflows/pages.yml`, que sube solo la carpeta `public/`. El multijugador necesita el servidor de Node.

Al navegador solo se sirve `public/`. El código del servidor y el `.env` nunca quedan expuestos.

## Protocolo multijugador (WebSocket `/ws`)

| Dirección | Mensaje | Descripción |
|-----------|---------|-------------|
| cliente → servidor | `{type:"join", name, champion}` | Entrar a la arena |
| cliente → servidor | `{type:"move", x, y}` | Posición propia (normalizada 0–1) |
| cliente → servidor | `{type:"attacks", attacks:[5]}` | Ataques del combate |
| servidor → cliente | `welcome` | Tu id, posición inicial y jugadores |
| servidor → cliente | `state` | Todos los jugadores (20 veces por segundo) |
| servidor → cliente | `battle-start`, `opponent-ready`, `battle-result`, `battle-cancel`, `respawn` | Ciclo del combate |

El servidor es quien detecta los choques, así que dos jugadores nunca ven resultados distintos. Si un rival no responde en 30 s o se desconecta, el combate se cancela.

HTTP: `GET /health` (estado) y `GET /info` (links de la red local).

## Variables de entorno

Ver `.env.example`: `PORT`, `HOST`, `NODE_ENV`, `MAX_PLAYERS`, `BATTLE_TIMEOUT`.
