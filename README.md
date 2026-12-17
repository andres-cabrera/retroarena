# Retro Arena

Juego retro de combate por elementos en tiempo real. Tiene dos modos: **1 Player** contra la CPU y **Multiplayer** en tiempo real para quienes estén en la misma red local.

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
**Combate en tiempo real:** cada campeón dispara solo una bola de su elemento al rival más cercano, siempre que haya uno a tiro. En nivel 1 dispara cada 2 s y se acelera parejo con cada nivel hasta 0,8 s en el nivel 40 (nivel 10 ≈ 1,7 s, nivel 20 ≈ 1,4 s). Tiene que haber un rival a 0,3 del ancho del mapa, más o menos media pantalla). Si no hay nadie cerca, no dispara. La bola apunta adonde estaba el rival al disparar y sigue recta, así que moverse la esquiva. Las bolas vuelan sobre la lava y dañan a cualquier otro campeón que toquen. Hay que moverse para esquivarlas.
**Vida:** 100 en nivel 1 y +7 por nivel (nivel 10 = 163, nivel 20 = 233, nivel 40 = 373). Una barra bajo el nombre muestra la vida. Quien llega a 0 queda eliminado y reaparece a los 3 s con la vida llena y 1,5 s de escudo.
**Regeneración:** tras 3,5 s sin recibir daño, la vida se recupera lento: un 3% de la vida máxima por segundo (unos 33 s de 0 a lleno).
**Números de daño:** cada golpe muestra el daño justo arriba de la cabeza de quien lo recibe y sube derecho mientras se apaga: dorado y apenas más grande si hubo ventaja de elemento, gris y más chico si hubo desventaja, blanco si es neutro. Al elegir campeón, cada tarjeta muestra contra qué elementos es fuerte y contra cuáles es débil.
**Daño:** 12 por bola; ×1,5 si tu elemento vence al del rival, ×0,5 si el suyo vence al tuyo, y +5% por cada nivel por encima del 1 (nivel 40 = ×2,95, unos 35 de daño neutro).
**Ultimate (Espacio o botón ⚡):** una barrita debajo de la vida arranca en cero cada vez que el campeón aparece o reaparece y se carga en 15 s. Cuando está llena, Espacio lanza 12 bolas grandes en todas direcciones, cada una con 1,5 veces el daño normal y algo más de alcance. La CPU lo usa cuando tiene a alguien cerca. En la arena, Espacio no mueve la página.
**Arenas (6: una neutra y una por elemento):** la neutra es un coliseo de arena con pozos, donde arranca toda partida y que no le da bonificación a nadie. Las otras cinco: fuego (lava y puentes), agua (lago, río con puentes y estanques), naturaleza (pasto con matorrales de espinas), rayo (placas de metal con grietas electrificadas) y sombra (piedra violeta con pozos de vacío). Lo que no se pisa en cada una (lava, agua, espinas, grietas, vacío) bloquea igual que la lava; todo lo pisable está conectado. Están dibujadas con código, en pixel art (`public/arena-art.js`), a partir de la misma grilla de `public/terrain.js` que decide dónde se puede pisar; no usan imágenes de terceros y se animan. La arena es más grande que la pantalla y la cámara funciona al estilo survivor: tu campeón queda siempre en el centro y el mundo se mueve alrededor, también cerca de los bordes, donde se ve el vacío de afuera con una línea del color del elemento que marca el límite. El mapa llena toda la pantalla libre, en vertical (celular) o en horizontal (compu), sin franjas.

**Cambio de arena:** cuando un campeón queda solo arriba en nivel (nivel 2 o más), la arena pasa a la de su elemento. Si en el nivel más alto hay campeones de elementos distintos (empate), se queda la arena actual. En multijugador, cuando la arena queda vacía vuelve a la neutra. Al cambiar, la nueva arena se abre en un círculo desde el centro con un destello del color del elemento, y quien quede parado sobre algo que no se pisa se corre al lugar pisable más cercano. En multijugador lo decide el servidor.

**Pantalla de juego:** durante la partida la página no se mueve (sin scroll); arriba van el título, el estado y el botón para volver al menú, y los controles de dirección y el ⚡ van chiquitos sobre el mapa, abajo a la derecha. En multijugador, el marcador va arriba a la izquierda del mapa.

**Fondo del menú:** las 6 arenas pasan una tras otra con el mismo círculo del cambio de mapa (con reducir movimiento, un fundido lento).

**Bonificación de arena:** los campeones del mismo elemento que la arena activa hacen +10% de daño (bolas normales y ultimate) y cargan el ultimate un 10% más rápido (unos 13,6 s en vez de 15 s). Se ve en la etiqueta del campeón (`· +10%`) y en la línea de estado debajo del mapa.
**Niveles:** todos empiezan en nivel 1 y suben uno por cada rival que eliminan, hasta el nivel 40. Desde el nivel 2 el campeón tiene un aura de energía de su elemento (llamas que suben y titilan alrededor del cuerpo) que crece de a poco hasta el nivel 40.

### Campeones y elementos

| Campeón | Elemento |
|---------|----------|
| Sorceress | 🔥 Fire |
| Shaman | 💧 Water |
| Behemoth | 🌿 Nature |
| Knight | ⚡ Lightning |
| Reaper | 🌑 Shadow |

Los cinco son el mismo caballero en el color de su elemento (armadura y escudo teñidos), con animaciones en 8 direcciones: quieto, corriendo, lanzando un hechizo en cada disparo, un giro con la espada en el ultimate, recibiendo un golpe y cayendo al morir.

**Sprites:** salen del pack "2D HD Character Knight" de Small Scale Interactive (licencia Standard Commercial: se puede modificar, recolorear y reexportar para el propio proyecto, sin atribución obligatoria, pero no redistribuir los archivos originales). Por eso el repo guarda solo las hojas ya procesadas (`public/assets/champions/<elemento>.png` y `<elemento>-card.png`), nunca el pack original. Para regenerarlas hace falta el pack y Python con Pillow y numpy: `python3 scripts/build-champions.py "<pack>/Spritesheets/With shadows"`.

Cada elemento vence a 2 y pierde contra 2, así que ninguno domina:

| Elemento | Vence a | Pierde contra |
|----------|---------|---------------|
| 🔥 Fire | 🌿 Nature, 🌑 Shadow | 💧 ⚡ |
| 💧 Water | 🔥 Fire, 🌑 Shadow | 🌿 ⚡ |
| 🌿 Nature | 💧 Water, ⚡ Lightning | 🔥 🌑 |
| ⚡ Lightning | 💧 Water, 🔥 Fire | 🌿 🌑 |
| 🌑 Shadow | 🌿 Nature, ⚡ Lightning | 🔥 💧 |

Las reglas del combate (elementos, vida, daño y disparos) están en `public/combat.js`, que usan igual el servidor y el navegador.

### 1 Player
Te enfrentas a los otros 4 campeones, controlados por la CPU, que se mueven y disparan por el mapa. Los eliminados reaparecen, así que la arena nunca se vacía: suma eliminaciones y niveles.

### Multiplayer (red local)
1. En un equipo, ejecuta `npm start`. La consola muestra el link de red, por ejemplo `Network: http://192.168.1.20:8080`.
2. El resto de jugadores de la misma red (wifi o cable) abre ese link en su navegador, también desde el móvil.
3. Cada uno elige **Multiplayer**, escribe su nombre y elige campeón.
4. Todos comparten el mismo mapa en tiempo real y todos disparan solos. El servidor decide los disparos, el daño y las eliminaciones.
5. El marcador muestra las eliminaciones de cada jugador. El link para invitar aparece debajo del mapa.

> Si los demás no logran conectarse, revisa que el firewall del equipo que hace de servidor permita conexiones entrantes de Node.js en ese puerto. En Windows aparece un aviso la primera vez: marca "Private networks".

## Estructura

```
server.js          Servidor HTTP + WebSocket (/ws) y archivos estáticos de public/
lib/game.js        Lógica del multijugador: jugadores, movimiento, disparos y daño
config.js          Configuración (variables de entorno)
public/
  index.html       Pantallas: modo, selección de campeón y arena
  styles.css       Estilos (variables CSS, responsive, reduced-motion)
  arena-art.js     Dibujo de la arena en pixel art (navegador y Node)
  retro-arena.js   Cliente: modos, mapa, cámara, dibujo e IA de la CPU
  combat.js        Reglas del combate en tiempo real (compartidas con el servidor)
  terrain.js       Las 6 arenas: dónde se pisa y dónde no (compartido con el servidor)
  assets/          Sprites (assets/champions/: una hoja y una tarjeta por elemento) y portada
scripts/
  build-arena-art.js  Genera assets/arena-fire.png (npm run build:art)
  build-champions.py  Genera las hojas de los campeones a partir del pack del caballero
test/              Tests (lógica + WebSocket)
```

El modo 1 Player también se publica en GitHub Pages (andres-cabrera.com/retroarena/) con el workflow `.github/workflows/pages.yml`, que sube solo la carpeta `public/`. El multijugador necesita el servidor de Node.

Al navegador solo se sirve `public/`. El código del servidor y el `.env` nunca quedan expuestos.

## Protocolo multijugador (WebSocket `/ws`)

| Dirección | Mensaje | Descripción |
|-----------|---------|-------------|
| cliente → servidor | `{type:"join", name, champion}` | Entrar a la arena |
| cliente → servidor | `{type:"move", x, y}` | Posición propia (normalizada 0–1) |
| cliente → servidor | `{type:"ultimate"}` | Pide el ultimate; el servidor lo lanza solo si está cargado |
| servidor → cliente | `welcome` | Tu id, posición inicial, arena activa (`map`) y jugadores |
| servidor → cliente | `state` | Jugadores (con vida), bolas en vuelo y golpes del tick (`hits`: dónde, daño y multiplicador por elemento) y arena activa (`map`), 20 veces por segundo |
| servidor → cliente | `kill`, `eliminated`, `respawn` | Eliminaste a alguien, te eliminaron, reapareciste |
| servidor → cliente | `relocate` | Cambió la arena y estabas sobre algo que no se pisa: tu nueva posición |

El servidor dispara por todos y calcula el daño, así que nadie puede hacer trampa con la vida ni con los disparos.

HTTP: `GET /health` (estado) y `GET /info` (links de la red local).

## Variables de entorno

Ver `.env.example`: `PORT`, `HOST`, `NODE_ENV`, `MAX_PLAYERS`.
