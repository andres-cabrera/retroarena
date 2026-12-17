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

**Controles:** flechas / WASD en la PC; en el celular, un joystick que aparece donde apoyás el dedo. Espacio o ⚡ lanza el ultimate (un giro con la espada) cuando se llena su barrita.
**Arenas (8: una neutra, una por elemento, la pradera del nivel 1 y la oscuridad grande de la demo):** la neutra es un coliseo de arena con pozos, donde arranca toda partida (por ahora es la única que se juega; las otras vuelven como progreso). Las otras cinco: fuego (lava y puentes), agua (lago, río con puentes y estanques), naturaleza (pasto con matorrales de espinas), rayo (placas de metal con grietas electrificadas) y sombra (piedra violeta con pozos de vacío). Lo que no se pisa en cada una (lava, agua, espinas, grietas, vacío) bloquea igual que la lava; todo lo pisable está conectado. Están dibujadas con código, en pixel art (`public/arena-art.js`), a partir de la misma grilla de `public/terrain.js` que decide dónde se puede pisar; no usan imágenes de terceros y se animan. La arena es más grande que la pantalla y la cámara funciona al estilo survivor: tu campeón queda siempre en el centro y el mundo se mueve alrededor, también cerca de los bordes, donde se ve el vacío de afuera con una línea del color del elemento que marca el límite. El mapa llena toda la pantalla libre, en vertical (celular) o en horizontal (compu), sin franjas.

**Pantalla de juego:** durante la partida la página no se mueve (sin scroll); arriba van el título, el estado y el botón para volver al menú, y los controles de dirección y el ⚡ van chiquitos sobre el mapa, abajo a la derecha.

**Selector de clase:** **Nueva partida** abre primero la elección de clase: por ahora solo se juega el **🛡️ Paladín**; la **🔮 Hechicero** y el **💀 Nigromante** aparecen bloqueados como 🔒 Próximamente, con siluetas dibujadas en el juego (sin assets nuevos). Después viene el selector de niveles, y ← Volver o Esc regresan paso a paso.

**Selector de niveles:** **Nueva partida** abre una pantalla para elegir el nivel (cabe en una pantalla, sin scroll, con ← Volver o Esc para regresar). Por ahora solo se juega el **Nivel 1: Pradera**. Los demás aparecen bloqueados como 🔒 Próximamente, de verde a rojo: **2 Bosque** (árboles que tapan la vista y arañas), **3 Ruinas del desierto** (escorpiones y trampas), **4 Volcán** (lava y enemigos de fuego) y el **Nivel final: Oscuridad**, donde juega la demo con todo al máximo. New Game+ y Demo arrancan directo.

**Tipos de rata:** en todos los mapas hay ratas normales, ratas grandes (más grandes, con el doble de vida y de daño) y ratas élite, con un aro rojo que late debajo y el triple de vida y de daño (una cada 25; en partida avisan con un siseo). Encima de eso, las ratas se ponen más duras con el tiempo.

**Anillo del caballero:** desde el nivel 20 (15 en la prueba), debajo de tu caballero brilla un anillo dorado que late despacio (al llegar al 20 aparece con un destello; en las demos, que arrancan en el 60, está desde el principio). Es solo visual y tenue, para no tapar a las ratas. 

**Fondo del menú:** se turnan los dos mapas que se juegan, la pradera de New Game y la oscuridad de la demo, con el mismo círculo del cambio de mapa (con reducir movimiento, un fundido lento). Durante la partida, lo que asoma alrededor del mapa es el mismo mapa que se está jugando.

**Veneno, fuego y hielo:** la mordida de una rata verde envenena (te saca un poco de vida cada 0,6 s durante 5 s, y el caballero se tiñe de un verde que late), la roja quema (más corto y más fuerte) y la de hielo te congela.

**Otros bichos (luizmelo, CC0):** además de las ratas, desde el minuto 1 llegan 🦇 murciélagos (rápidos, frágiles, vuelan por encima de árboles y rocas); desde el 2, slimes (avanzan a saltos y aguantan más); desde el 3, mímicos (cofres con dientes: lentos, muy duros y muerden fuerte). En la demo aparecen todos. Las hojas salen de `scripts/build-monsters.py` a partir del pack "Monsters Creatures Fantasy 2" (el pack original no se sube; solo las hojas procesadas en `public/assets/foes/`).

**Animaciones del caballero:** el espadazo usa el tajo de espada del pack (`Melee2`) y el rayo de luz sigue con el movimiento del escudo (`CastSpell`). El minimapa (arriba a la derecha) mide 176 px de ancho, sin pasar del 30% de la pantalla en celulares.

**Demo jugable (apagada por ahora):** la misma demo automática, pero manejando vos al caballero. Está fuera del menú y nada llega a ella; el código queda, y se vuelve a mostrar con `ENABLE_DEMO_PLAY = true` en `public/retro-arena.js` (se abría con 10 toques seguidos sobre su tarjeta bloqueada).

**Cámara:** un solo valor, `CAMERA_ZOOM` (0,85), aleja la cámara en todos los modos (las dos demos, la prueba, el modo completo y New Game+), en los dos mapas que dan la vuelta y en el fondo de la pantalla: se ve un 18% más de mapa por lado. Las ratas aparecen más lejos en la misma proporción.

**Progresión:** la experiencia sigue una curva exponencial (`XP_CURVE`) y los enemigos escalan menos (`FOE_LEVEL_K`), para que una partida típica del mapa 1 termine cerca del nivel 15. Las metas por mapa están en `MAP_LEVELS` (15, 26, 37, 48 y 60, con el jefe final en el mapa 5). El Paladín Titán quedó en nivel 13 y 1500 de vida.

**Menú, prueba y Comprar juego:** el menú tiene **Nueva partida**, **Nueva partida+** (con candado), **Demo automática** y **Comprar juego**. Nueva partida es la prueba: no tiene tope de nivel, el anillo sale en el 15 y, al vencer al Paladín Titán del mapa 1, aparece "¡Muchas gracias por jugar!" con el aviso de que el juego completo está en desarrollo y todavía no está a la venta, y la partida termina (no desbloquea New Game+). **Comprar juego** por ahora solo muestra "El juego está en desarrollo y todavía no está a la venta.". **Nueva partida+** se ve en el menú con candado, para dar ganas, con el texto "Se desbloquea al terminar una Nueva partida" (por ahora la prueba no la abre). El modo completo (sin el final de la prueba) está apagado y fuera del menú: el código queda y se vuelve a mostrar con `ENABLE_FULL_MODE = true`, que también deja abrir Nueva partida+.

**Jefe del mapa 1, el Paladín Titán:** al minuto 15 llega un clon oscuro y gigante de tu caballero (4,6 veces más grande): la hoja de la armadura clásica original (`knight-1.png`, sin los cambios del paladín, uses la armadura que uses), pasada a acero negro azulado que sigue el brillo de cada píxel para que se vean las placas, el escudo y la espada, con ojos rojos y aura oscura con humo. Entra con temblor, destello y su nombre en grande, y tiene una barra de vida grande arriba con una marca en la mitad. Sus ataques se ven venir con una zona roja en el piso: un **tajo amplio** de espada (de cerca), una **embestida** en línea recta (de lejos) y una **onda oscura** que sale de su escudo como un aro violeta. Cada golpe saca una parte de tu vida máxima (el escudo la baja) y se esquiva alejándote o con la rodada. Con la mitad de la vida **se enfurece**: se mueve más rápido, ataca más seguido y pega un poco más. Suena "Epic Battle". Todo está en `BOSS`, en `public/retro-arena.js`. El recoloreo se hace al cargar, en el navegador, a partir de la hoja ya procesada del caballero (la licencia del pack permite modificarla y recolorearla).

**Demo:** el botón **Demo** del inicio (o `?demo=1` en la URL, que arranca solo) pone al caballero a jugar sin manos, para mirar. Arranca en el nivel 60, el máximo de la demo (10 piezas x 5 niveles = 50 mejoras, una por nivel subido, así que hace falta al menos el 51; las estadísticas de combate topean en el 40), con armadura dorada, alas grandes y aura, con todas las piezas de equipo al máximo (también los dos poderes de late game) y el set Excellent completo, en la oscuridad grande: un mapa del tamaño de la pradera, con pozos de vacío, que también da la vuelta por los bordes y tiene minimapa. Una horda enorme de ratas no para de llegar: hasta 110 a la vez, en manadas cada 0,35 s y un anillo entero alrededor cada 9 s, casi todas comunes y algunas de colores. Las ratas son de nivel bajo y caen de uno o dos golpes, así que hay tajos, rayos de luz, números excelentes en verde y el ultimate cada pocos segundos. En la demo el caballero no recibe daño y no cae comida ni piezas. Una IA simple va a la rata más cercana, pelea dando vueltas a su alrededor y tira el ultimate cuando tiene 4 o más cerca; si choca contra un borde prueba otra dirección, y si sigue trabado reaparece en otro lado. Arriba se ve el contador de ratas eliminadas.

**New Game (estilo Vampire Survivors):** la partida dura 15 minutos (`MATCH_MIN`); la curva de dificultad se estira en la misma proporción, pero murciélagos, slimes y mimics siguen apareciendo en los minutos 1, 2 y 3, y los poderes de late game desde el minuto 7 y medio. Llegan hordas de ratas que te persiguen y se te pegan: dañan por contacto, no disparan. Cada minuto salen más seguido, más rápidas y de más nivel; desde el minuto 4, cada tanto un anillo entero de ratas te encierra, y una de cada 9 es una rata grande (más vida, más experiencia). El caballero no tiene elemento: la espada ataca sola al enemigo más cercano y el Light bolt es una pieza de equipo que dispara al más cercano. El nivel 1 es una **pradera** tranquila con árboles (diseño propio), fija: no cambia de elemento. Es tres veces más ancha y más alta que las otras arenas, fija y sin bordes: da la vuelta como Pac-Man (si salís por la derecha aparecés por la izquierda, y lo mismo arriba y abajo), y las ratas te persiguen por el camino más corto aunque estén del otro lado del borde. Arriba a la derecha hay un **minimapa** con el mapa entero, lo que ves en pantalla, las ratas (rojo), la comida (amarillo), las piezas Excellent (celeste), el jefe (violeta) y vos (blanco). Desde el minuto 5 las ratas se ponen más duras cada minuto: más vida, mordida más fuerte y más a la vez. Casi todas las ratas son comunes (marrones, sin elemento). Cada tanto (la primera a los 20 s y después cada vez más seguido) aparece una **rata especial** del color de su elemento, sin ícono, con un poco más de vida y más experiencia; su mordida deja un efecto: el hielo te congela 1,4 s (después, 4 s sin volver a congelarte), el fuego te quema unos segundos, las espinas te frenan a la mitad, el rayo hace que la espada tarde el doble y la oscuridad te deja ver solo un círculo alrededor tuyo. El caballero toma el color del efecto mientras dura. La bonificación de arena (las ratas del elemento del escenario pegan el doble) queda en el código para los próximos niveles. Al subir de nivel elegís una de 3 piezas (cada una da sus estadísticas, hasta Lv 5). La vida no se recupera sola: solo se cura con **comida**: una pata de pollo 🍗 en pixel art propio (+30% de la vida máxima), que es rara: aparece en el campo al minuto y después cada tanto, o la suelta alguna rata al morir (las especiales y las grandes un poco más), con una chance extra chica cuando te queda menos del 30% de vida. **Daño excelente:** cada tajo de la espada tiene un 4% de chance de ser excelente (pega 1,8 veces y el número sale verde con la palabra EXCELLENT). Muy de vez en cuando una rata suelta una pieza del **set Excellent** (Helm, Armor, Gloves, Pants, Boots, en pixel art propio): queda en el piso con su nombre arriba y se junta sola al acercarte. Cada pieza suma +3% de chance; nunca caen dos seguidas (pasa al menos un minuto y medio) ni una que ya tenés, así que salen 1 a 3 por partida. La tira de equipo muestra cuántas tenés y la chance. La curación sale en celeste. Subir de nivel tampoco cura (la barra de vida queda en la misma proporción). Como no hay curación sola, después de cada mordida hay 0,5 s en que ninguna otra rata te muerde y cada mordida saca poco. El casco del equipo es un ícono propio en pixel art (yelmo cerrado de caballero). Se sube hasta el nivel 30. A los 15 minutos llega el mini jefe, el Paladín Titán: si lo vencés ganás la partida y las alas; si morís en la partida, se termina. Ganar desbloquea **New Game+**: empezás con alas y las hordas son más duras en cada vuelta (queda guardado en el navegador). Con ⏩ (prueba de niveles) se salta hasta 5 s antes del jefe.

**Controles:** flechas o WASD para moverse (en el celular, un joystick flotante: apoyás el dedo en cualquier parte del mapa, aparece la base ahí y arrastrando te movés en cualquier dirección, más rápido cuanto más lejos del centro; al soltar desaparece. Las flechas en pantalla se esconden y quedan dos botones redondos grandes abajo a la derecha, ⚡ ultimate y 🌀 rodada, que muestran su recarga. Con el mouse y el teclado todo sigue igual. Ajustes en `STICK`), <kbd>Espacio</kbd> (o ⚡) para el ultimate, <kbd>Shift</kbd> (o 🌀) para rodar y <kbd>M</kbd> (o 🔊) para el sonido. La espada ataca sola. Ya no hay parry. Con el pantalón al máximo (Lv 5) la rodada pasa a ser un **salto de rayo**: el caballero sale disparado hacia donde mira convertido en rayo: en 0,28 s se lo ve recorrer el camino, electrizado, dejando imágenes fantasma y una estela eléctrica que crece detrás suyo, con su sonido, y lastima a cada rata por la que pasa. En la demo lo usa cada pocos segundos cuando tiene varias ratas cerca, y la barrita amarilla de la rodada se ve también ahí. <kbd>Esc</kbd> (o ⚙️ Options) pausa y abre el volumen.

**Poderes de late game:** desde el minuto 5 de la partida aparecen dos poderes nuevos entre las piezas para elegir (la primera vez, uno de los dos sale seguro). **Heaven's Lightning** 🌩️: cada tanto caen rayos del cielo sobre los grupos de ratas más apretados que tengas cerca, con un aviso dorado en el piso, destello, temblor de pantalla y trueno (2 rayos cada 6 s en el nivel 1, 6 rayos cada 3,6 s en el 5). **Radiant Blades** 🗡️: espadas de luz que giran alrededor del paladín y cortan a las ratas que tocan (2 espadas en el nivel 1, 6 en el 5, y el círculo crece). Los dos pueden dar daño excelente. Los dibujos son propios.

**Sonido:** en el menú suena "Epic", en el nivel 1 "Prairie3", cuando llega el Paladín Titán "Epic Battle" y en el mapa de la oscuridad (la demo) "Crisis", todos de PeriTune y en loop (ver Música, abajo). Arranca con la primera tecla o toque, y al empezar la partida el tema del menú baja con un fundido mientras entra el del nivel. Cuando llega el jefe suena un tema épico de marcha propio (Re menor a 132: percusión de marcha con redoble de timbales, bajo de metales, colchón de metales, melodía heroica, guitarras apagadas en semicorcheas y doble bombo). Si un archivo no carga, suena en su lugar un tema propio hecho con Web Audio (un rock épico en Mi menor para el menú y otro en La menor para el nivel). Los efectos también son propios, generados con Web Audio en `public/audio.js`: el espadazo (el "fuuush" del filo con el "shiing" del acero) y su golpe al pegar, las espadas de luz, el rayo del cielo (chasquido y trueno), el salto de rayo (chasquidos eléctricos y un golpe grave), las ratas (chillan al recibir un golpe, muerden con un crujido, la horda chilla y corretea cuando hay muchas cerca, y la rata especial avisa con un siseo al aparecer), pasos, disparo, ultimate, rodada, golpe recibido, rata eliminada, comida, pieza y la fanfarria (alas, fin de la prueba, partida ganada). Al subir de nivel suena "Level Up 08" de Universfield (ver Sonidos, abajo); si el archivo no carga, suena la fanfarria. Los navegadores no dejan sonar nada antes de la primera interacción, y con la pestaña oculta se pausa. El botón 🔊 de arriba a la derecha, o la tecla <kbd>M</kbd>, lo silencia, y se recuerda entre visitas. La música y los efectos tienen volumen por separado: dos niveladores en el menú principal y en **⚙️ Options** durante la partida (o <kbd>Esc</kbd>, que pausa). Se recuerdan entre visitas. De entrada la música va al 70% y los efectos al 100%, con los efectos más fuertes que antes para que se oigan encima de la música, y un compresor al final para que no saturen.

**Idiomas:** el juego está en español por defecto y se puede pasar entero a inglés con el selector **🌐 Idioma ES / EN**, que está en el menú principal (debajo del volumen) y en **⚙️ Opciones** durante la partida. Cambia al instante (menús, cartel de estado, equipo, mensajes, fin de partida, Cómo jugar y la ayuda de abajo) y queda guardado entre visitas. Los textos del HTML están en `public/i18n.js`; los que arma el juego usan `L('English', 'Español')` en `public/retro-arena.js`.

**Marco del mapa:** el borde, el contorno y el brillo toman los colores del elemento de la arena actual (neutra, fuego, agua, naturaleza, rayo, sombra), en estilo pixel art (escalones duros, bisel y remaches en las esquinas), y cambian con una transición y un destello corto cuando cambia la arena.

**Pantalla de inicio:** muestra al caballero en su evolución completa sobre el fondo de la pradera y la oscuridad, con **New Game**, **New Game+** (bloqueado con 🔒 hasta ganar una partida en normal) y **Demo**. Abajo, **Armor** cambia entre el paladín iluminado (por defecto) y la armadura clásica; queda guardado (o `?knight=paladin` / `?knight=classic` en la URL). El menú entra entero en una pantalla, sin scroll: el título, el caballero (que se achica en pantallas bajas), los tres modos uno al lado del otro (en el celular, en filas) y un bloque de ajustes con el volumen, el idioma, la armadura y **Cómo jugar**, que se abre en una ventana encima del menú (se cierra con Cerrar, Esc o tocando afuera).

### El caballero y su evolución

Arranca con el sprite original del pack y mejora la armadura por etapas de nivel, con una paleta de paladín propia (plata, blanco y oro):

| Nivel | Armadura | Alas |
|-------|----------|------|
| 1–4 | Original | — |
| 5–14 | Acero pulido | — |
| 15–29 | Blanca con detalles dorados | Aparecen |
| 30–40 | Dorada | Crecen hasta el nivel 40 |

Las alas son de diseño propio, en pixel art del mismo tamaño de píxel que el caballero: plumas largas en punta, oscuras, con el borde de arriba que late suave. Con la armadura de paladín son azul noche con borde de bronce; con la armadura clásica, carmesí oscuro con borde y hueso de acero plateado (`WING_PALETTES`). Las alas y aletean suave (24 cuadros por aleteo, a 12 por segundo). Se arman con código (`wingSprite` en `public/retro-arena.js`) y cada cuadro del aleteo queda guardado. Todavía no hay forma de subir de nivel jugando (vuelve con los enemigos). Para probar las etapas: los botones **− Armor +** debajo del mapa saltan entre los niveles 1, 5, 15, 30 y 40, o se puede entrar directo con `?level=30` en la URL.

**Sprites:** salen del pack "2D HD Character Knight" de Small Scale Interactive (licencia Standard Commercial: se puede modificar, recolorear y reexportar para el propio proyecto, sin atribución obligatoria, pero no redistribuir los archivos originales). Por eso el repo guarda solo las hojas ya procesadas (`public/assets/champions/knight-1.png` a `knight-4.png`, una por etapa), nunca el pack original. Para regenerarlas hace falta el pack y Python con Pillow y numpy: `python3 scripts/build-champions.py "<pack>/Spritesheets/With shadows"`.

**Paladín iluminado:** el look por defecto es un diseño propio sobre las mismas hojas del pack, recoloreadas con `scripts/build-paladin.py`: placas que van del acero bruñido al blanco y oro, ribetes dorados y un escudo azul con una cruz dorada que brilla más en cada etapa, con un resplandor dorado alrededor del caballero.

**Números de daño:** usan la fuente [Oswald](https://fonts.google.com/specimen/Oswald) Bold (The Oswald Project Authors), con licencia SIL Open Font License 1.1. Va servida desde el repo (`public/assets/fonts/oswald-700.woff2`, con su licencia en `public/assets/fonts/OFL.txt`), sin pedir nada a los servidores de Google. El daño que hacés sale naranja dorado con borde negro fino, el excelente en verde, el que recibís en rojo y la comida en celeste.

**Música:** "Prairie3" (nivel 1, la pradera) es de [PeriTune](https://peritune.com/blog/2018/01/26/prairie3/), con licencia [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) (hay que dar crédito; se puede redistribuir y vender). Suena su versión loop oficial (`prairie3-loop.ogg`), que se repite sin cortes; el mp3 (pasado a 128 kbps) queda para los navegadores que no abren .ogg. "Epic" (menú), "Epic Battle" (el Paladín Titán del mapa 1: su versión loop oficial en .ogg, que se repite sin cortes, con un mp3 de respaldo), "Gothic Dark" (guardada para el mapa 2: su intro y su loop en .ogg y el mp3 están en el repo, pero todavía no suena) y "Crisis" (mapa de la oscuridad y demo) son de [PeriTune](https://peritune.com/), del pack ["Battle Tracks - JRPG Battle Music Collection"](https://peritune.itch.io/battle-tracks-jrpg-battle-music-collection). Su licencia permite uso comercial y modificarlas, y redistribuirlas solo en proyectos no comerciales: van en `public/assets/music/`, pasadas a 128 kbps. Si algún día el juego se vende, hay que revisar estas pistas.

**Sonidos:** el sonido de subir de nivel es "Level Up 08" de Universfield, bajado de [Pixabay](https://pixabay.com/) con la [licencia de contenido de Pixabay](https://pixabay.com/en/service/license/): se puede usar gratis, también en proyectos comerciales, y modificarlo; no pide crédito (igual se lo damos) y no deja venderlo ni distribuirlo suelto, sin trabajo creativo encima. Va en `public/assets/sfx/level-up.mp3`, recortado (sin el silencio del principio ni la cola), nivelado y pasado a 128 kbps, y suena por el bus de efectos, así que respeta su volumen. Si se suben varios niveles de golpe suena una sola vez.

**FPS:** para medir si el juego anda fluido (por ejemplo en el celular), **📈 Mostrar FPS** en el menú principal o en **⚙️ Opciones** prende un contador chico abajo a la izquierda del mapa. Muestra los cuadros por segundo y el cuadro más lento del último medio segundo, en ms: verde desde 50 FPS, amarillo de 30 a 49 y rojo debajo de 30. Se recuerda entre visitas, y `?fps=1` en la dirección también lo prende. Apagado no corre nada.

**Como app (PWA):** el juego se puede instalar. En Chrome de Android, en andres-cabrera.com/retroarena/, menú ⋮ > **Agregar a pantalla principal** (o **Instalar app**): queda un ícono con el yelmo y abre en pantalla completa, sin la barra del navegador (`public/manifest.webmanifest`, con `display: fullscreen`). El service worker (`public/sw.js`) solo atiende la carpeta /retroarena/, no el sitio principal, y siempre va primero a la red: cada deploy se ve enseguida y la copia guardada solo se usa sin conexión. Los íconos salen del yelmo propio (`assets/icons/helmet.svg`). Para el que juega en el navegador, **⛶ Pantalla completa** en el menú principal y en ⚙️ Opciones usa la Fullscreen API; en iPhone, que no la tiene, el botón no aparece (ahí se instala con Compartir > Agregar a inicio).

**Enemigos:** las ratas salen del pack ["Monsters Creatures Fantasy 2" de luizmelo](https://luizmelo.itch.io/), licencia CC0 1.0 (dominio público, uso comercial permitido, sin atribución obligatoria; igual le damos el crédito). `scripts/build-rats.py` arma la rata común (marrón) y una hoja por elemento con el pelaje, la franja del lomo y los ojos del color del elemento. En el repo solo van las hojas procesadas (`public/assets/foes/`). El Paladín Titán está dibujado en código.

Las reglas de combate (vida, daño, niveles y elementos) siguen en `public/combat.js` para usarlas con los enemigos que vienen.

## Estructura

```
server.js          Servidor HTTP: archivos estáticos de public/ y /health
config.js          Configuración (variables de entorno)
public/
  index.html       Pantallas: inicio y arena
  i18n.js          Idiomas: español por defecto e inglés (selector ES / EN, guardado entre visitas)
  styles.css       Estilos (variables CSS, responsive, reduced-motion)
  arena-art.js     Dibujo de la arena en pixel art (navegador y Node)
  retro-arena.js   Cliente: mapa, cámara, caballero, armadura y alas
  combat.js        Reglas del combate: vida, daño, niveles y elementos
  terrain.js       Las 8 arenas: dónde se pisa y dónde no (la pradera y la oscuridad grande, sin bordes: dan la vuelta)
  assets/          Sprites (champions/: una hoja por etapa de armadura; foes/: rata común y ratas por elemento)
  audio.js         Sonido: música y efectos con Web Audio
scripts/
  build-champions.py  Genera las 4 etapas del caballero a partir del pack
  build-paladin.py    Arma el paladín iluminado a partir de las hojas del caballero
  build-rats.py       Arma las ratas de cada elemento a partir del pack de luizmelo
test/              Tests (servidor, terreno, combate y caballero)
```

El juego se publica en GitHub Pages (andres-cabrera.com/retroarena/) con el workflow `.github/workflows/pages.yml`, que sube solo la carpeta `public/`. El servidor de Node sirve lo mismo para jugar en local.

Al navegador solo se sirve `public/`. El código del servidor y el `.env` nunca quedan expuestos.

HTTP: `GET /health` (estado).

## Variables de entorno

Ver `.env.example`: `PORT`, `HOST`, `NODE_ENV`.
