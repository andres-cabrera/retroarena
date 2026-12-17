# Retro Arena

Juego retro en el navegador, en camino a un roguelite estilo survivor: un solo caballero en la arena, con la cámara siempre centrada en él. Su armadura mejora de aspecto a medida que sube de nivel y en las etapas altas le salen alas. Los rivales de la CPU y el multijugador se quitaron; los enemigos, los mapas por elemento como progreso y las mejoras vienen en próximos cambios.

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

**Controles:** flechas / WASD o la cruceta en pantalla. Espacio o ⚡ lanza el ultimate (un giro con la espada) cuando se llena su barrita.
**Arenas (6: una neutra y una por elemento):** la neutra es un coliseo de arena con pozos, donde arranca toda partida (por ahora es la única que se juega; las otras vuelven como progreso). Las otras cinco: fuego (lava y puentes), agua (lago, río con puentes y estanques), naturaleza (pasto con matorrales de espinas), rayo (placas de metal con grietas electrificadas) y sombra (piedra violeta con pozos de vacío). Lo que no se pisa en cada una (lava, agua, espinas, grietas, vacío) bloquea igual que la lava; todo lo pisable está conectado. Están dibujadas con código, en pixel art (`public/arena-art.js`), a partir de la misma grilla de `public/terrain.js` que decide dónde se puede pisar; no usan imágenes de terceros y se animan. La arena es más grande que la pantalla y la cámara funciona al estilo survivor: tu campeón queda siempre en el centro y el mundo se mueve alrededor, también cerca de los bordes, donde se ve el vacío de afuera con una línea del color del elemento que marca el límite. El mapa llena toda la pantalla libre, en vertical (celular) o en horizontal (compu), sin franjas.

**Pantalla de juego:** durante la partida la página no se mueve (sin scroll); arriba van el título, el estado y el botón para volver al menú, y los controles de dirección y el ⚡ van chiquitos sobre el mapa, abajo a la derecha.

**Fondo del menú:** las 6 arenas pasan una tras otra con el mismo círculo del cambio de mapa (con reducir movimiento, un fundido lento).

**Demo:** el botón **Demo** del inicio (o `?demo=1` en la URL, que arranca solo) pone al caballero a jugar sin manos contra muñecos de práctica que aparecen cerca y no atacan. Una IA simple va al más cercano, pelea dando vueltas a su alrededor y tira el ultimate cuando tiene dos o más cerca. En la demo la progresión va comprimida hasta el nivel 10: sube un nivel cada 2 muñecos, armadura original en el 1, acero en el 3, blanca y oro en el 5 con alas chicas, dorada en el 8, y las alas crecen hasta su tamaño máximo en el 10. Se queda 20 s en el 10 y vuelve a empezar. La arena cambia sola cada 15 s (neutra, fuego, agua, naturaleza y rayo) para mostrar los escenarios que se juegan. Si el caballero choca contra un borde o un pozo, prueba otra dirección para rodearlo; si en 1,5 s casi no avanzó, cambia de muñeco, y si sigue trabado reaparece en otro lado. Los muñecos son de práctica, hasta que lleguen los enemigos.

**Play:** llegan oleadas de slimes (2/3 del elemento de la oleada, el resto al azar) que te persiguen y disparan bolas de su elemento; cada oleada trae uno más, hasta 8. Cada vez que subís de nivel la partida se pausa y elegís una de 3 piezas al azar (espada, escudo, casco, armadura, guantes, pantalones o botas), cada una de un elemento distinto (con el mouse, tocándola o con <kbd>1</kbd>-<kbd>3</kbd>); si ya tenías esa pieza, la reemplaza. Tu elemento es el que más se repite en tu equipo (si empatan, el de la pieza más nueva); sin equipo tirás bolas de luz, neutras. Arriba a la izquierda del mapa se ve tu equipo con el color de cada elemento y la leyenda del ciclo. Los orbes de color son un bufo: durante 12 s tus bolas son de ese elemento y pegan +50%, y el caballero se envuelve en un aura de ese color (en Play el aura sale solo con el bufo). Ya no se cambia de elemento a mano. La arena cambia de elemento al azar cada 15 s, y 3 s antes el marco titila con el color que viene (y aparece un orbe de ese color cerca). **Elementos (4):** fuego › naturaleza › rayo › agua › fuego: cada uno pega +50% al siguiente y −25% al anterior; con el de enfrente (fuego-rayo, agua-naturaleza) es neutro. Sombra quedó afuera por ahora, guardada para los jefes (su arena sigue en el código). Quien comparte el elemento de la arena, vos o un enemigo, pega +20% (para vos cuenta el elemento de tus bolas: el del bufo mientras dura, si no el de tu equipo); todo se multiplica (y carga el ultimate un 10% más rápido); esto reemplaza el +10% de antes. La experiencia sube hasta el nivel 10. Abajo del mapa, una barra de experiencia muestra cuánto falta para el próximo nivel. El título de arriba muestra solo el elemento de la arena y su efecto. Tu disparo principal sale hacia donde miraste por última vez. Con <kbd>Shift</kbd> (o el botón 🌀) el caballero rueda por el piso hacia donde mira, con la animación de rodada del pack, y es inmune al daño mientras dura (0,4 s); la recarga es de 10 s en el nivel 1 y baja parejo hasta 4 s en el nivel 10, con una barrita amarilla que se va llenando debajo de la vida. La demo sigue con muñecos de práctica.

**Controles:** flechas o WASD para moverse, <kbd>F</kbd> (o ⚡) para el ultimate, <kbd>Shift</kbd> (o 🌀) para rodar y <kbd>Espacio</kbd> (o 🛡️) para el parry. El parry abre una ventana de 0,25 s: si una bola enemiga te llega en ese momento, se devuelve hacia el enemigo más cercano con +50% de daño, con un destello, el texto PARRY!, un sonido y una pausa mínima (70 ms). Su recarga es igual que la de la rodada (10 s en el nivel 1, baja hasta 4 s en el 10), con una barrita celeste debajo de la amarilla.

**Sonido:** música de fondo tranquila (un loop chiptune de 8 compases a 76 pulsos por minuto) y efectos de pasos, disparo, ultimate, rodada, parry, golpe recibido, enemigo eliminado, orbe, pieza y subida de nivel. Todo se genera con Web Audio en `public/audio.js`, sin archivos de audio de terceros. Arranca con la primera tecla o toque (los navegadores no dejan sonar nada antes) y se pausa con la pestaña oculta. El botón 🔊 de arriba a la derecha, o la tecla <kbd>M</kbd>, lo silencia, y se recuerda entre visitas.

**Marco del mapa:** el borde, el contorno y el brillo toman los colores del elemento de la arena actual (neutra, fuego, agua, naturaleza, rayo, sombra), en estilo pixel art (escalones duros, bisel y remaches en las esquinas), y cambian con una transición y un destello corto cuando cambia la arena.

**Pantalla de inicio:** muestra al caballero en su evolución completa (armadura dorada y alas) sobre el fondo de las arenas, y un solo botón, **Play**.

### El caballero y su evolución

Arranca con el sprite original del pack y mejora la armadura por etapas de nivel, con una paleta de paladín propia (plata, blanco y oro):

| Nivel | Armadura | Alas |
|-------|----------|------|
| 1–4 | Original | — |
| 5–14 | Acero pulido | — |
| 15–29 | Blanca con detalles dorados | Aparecen |
| 30–40 | Dorada | Crecen hasta el nivel 40 |

Las alas son de diseño propio, en pixel art del mismo tamaño de píxel que el caballero: plumas largas en punta, oscuras, con el borde de arriba en rojo que late suave, y aletean suave (24 cuadros por aleteo, a 12 por segundo). Se arman con código (`wingSprite` en `public/retro-arena.js`) y cada cuadro del aleteo queda guardado. Todavía no hay forma de subir de nivel jugando (vuelve con los enemigos). Para probar las etapas: los botones **− Armor +** debajo del mapa saltan entre los niveles 1, 5, 15, 30 y 40, o se puede entrar directo con `?level=30` en la URL.

**Sprites:** salen del pack "2D HD Character Knight" de Small Scale Interactive (licencia Standard Commercial: se puede modificar, recolorear y reexportar para el propio proyecto, sin atribución obligatoria, pero no redistribuir los archivos originales). Por eso el repo guarda solo las hojas ya procesadas (`public/assets/champions/knight-1.png` a `knight-4.png`, una por etapa), nunca el pack original. Para regenerarlas hace falta el pack y Python con Pillow y numpy: `python3 scripts/build-champions.py "<pack>/Spritesheets/With shadows"`.

Las reglas de combate (vida, daño, niveles y elementos) siguen en `public/combat.js` para usarlas con los enemigos que vienen.

## Estructura

```
server.js          Servidor HTTP: archivos estáticos de public/ y /health
config.js          Configuración (variables de entorno)
public/
  index.html       Pantallas: inicio y arena
  styles.css       Estilos (variables CSS, responsive, reduced-motion)
  arena-art.js     Dibujo de la arena en pixel art (navegador y Node)
  retro-arena.js   Cliente: mapa, cámara, caballero, armadura y alas
  combat.js        Reglas del combate: vida, daño, niveles y elementos
  terrain.js       Las 6 arenas: dónde se pisa y dónde no
  assets/          Sprites (assets/champions/: una hoja por etapa de armadura) y portada
scripts/
  build-arena-art.js  Genera assets/arena-fire.png (npm run build:art)
  build-champions.py  Genera las 4 etapas del caballero a partir del pack
test/              Tests (servidor, terreno, combate y caballero)
```

El juego se publica en GitHub Pages (andres-cabrera.com/retroarena/) con el workflow `.github/workflows/pages.yml`, que sube solo la carpeta `public/`. El servidor de Node sirve lo mismo para jugar en local.

Al navegador solo se sirve `public/`. El código del servidor y el `.env` nunca quedan expuestos.

HTTP: `GET /health` (estado).

## Variables de entorno

Ver `.env.example`: `PORT`, `HOST`, `NODE_ENV`.
