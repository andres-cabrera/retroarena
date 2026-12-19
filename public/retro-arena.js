'use strict'

// ================= CONFIG =================
const SPEED = 0.125 // fracción del mapa por segundo
const SIZE = 0.05 // tamaño del campeón relativo al mapa (igual que en el servidor)
// Cámara al estilo survivor: tu campeón siempre en el centro de la pantalla y el mundo se mueve alrededor.
// El canvas ocupa todo el espacio libre (vertical u horizontal) y el mundo siempre es más grande que la vista.
const WORLD_MIN = 1000 // px: en un celular la arena mide unas 2,5 pantallas de ancho
const WORLD_MAX = 2600
/** Tamaño en px del ancho del mundo para una vista de w × h. */
// Cámara: 1 es el zoom de antes; menos de 1 la aleja (se ve más mapa y todo un poco más chico). Se ajusta solo acá.
const CAMERA_ZOOM = 0.85
// Menú: por ahora solo Nueva partida (la prueba), Demo automática y Comprar juego. Estos modos quedan en el código,
// apagados y fuera del menú; nada llega a ellos. Para volver a mostrarlos, true.
const ENABLE_FULL_MODE = false // modo completo (sin el final de la prueba) y New Game+, que es parte del juego completo
const ENABLE_DEMO_PLAY = false // demo jugable (se abría con 10 toques)
// el mapa sigue siendo apenas más grande que la pantalla aunque la cámara se aleje
// El piso (1,02 pantallas) es solo para las arenas con bordes, así el mapa llena la pantalla. Los mapas que dan
// la vuelta (pradera y oscuridad, que usan todos los modos) no tienen bordes: ahí el zoom se aplica entero.
// En los mapas que dan la vuelta el zoom sale del alto de la vista (VIEW.byH), no del ancho: antes, en una ventana
// ancha y baja (1920 con las pestañas del navegador) mandaba el ancho y se acercaba. Andres: que se vea como en
// pantalla completa a 1920 × 1080, que queda igual que antes. Con la vista más ancha se ve más mapa a los costados,
// y las ratas nacen más lejos en la misma proporción (spawnK), así siguen saliendo fuera de la pantalla.
const VIEW = { byH: 2.23, refHalfW: 0.52, maxAspect: 1.86, windowK: 0.87 } // en ventana: hasta las líneas amarillas de Andres (1453x780, 1,86)
// free (la compu): sin WORLD_MIN/WORLD_MAX, el mundo es siempre proporcional a la vista. Andres: con el zoom de Chrome
// al 25% la vista crecía en px pero el mundo se frenaba en WORLD_MAX y se veía media arena: eso era ventaja.
const worldScale = (w, h, wrap = Terrain.wraps(), camK = 1, free = false) => {
    if (wrap) {
        const z = Math.max(Math.min(w, h) * VIEW.byH * camK, (h / Terrain.MAP_H) * 1.15)
        return Math.round((free ? z : Math.min(WORLD_MAX, Math.max(WORLD_MIN, z))) * CAMERA_ZOOM)
    }
    const base = Math.min(WORLD_MAX, Math.max(WORLD_MIN, Math.min(w, h) * 2.2, w * 1.15, (h / Terrain.MAP_H) * 1.15)) * CAMERA_ZOOM
    return Math.round(Math.max(base, w * 1.02, (h / Terrain.MAP_H) * 1.02))
}
/** Cuánto más ancha que la de pantalla completa es la vista (1 o más): las ratas nacen y vuelven a salir más lejos. */
const spawnK = () => (dom.canvas?.width && state.world ? clamp(dom.canvas.width / 2 / state.world / VIEW.refHalfW, 1, 2) : 1)
const spawnRange = () => FOE.spawn.map((r) => r * spawnK())
// Idioma: español, inglés o japonés con el desplegable 🌐 (public/i18n.js). L(inglés, español[, japonés]) elige la frase
const L = (en, es, ja) => (globalThis.I18n ? globalThis.I18n.L(en, es, ja) : es) // ja: solo en frases con números o nombres; el resto sale de i18n-ja.js
const SPRITE_ZOOM = 1.84 // los campeones se dibujan más grandes que su caja de colisión; los pies quedan en el mismo lugar

// Ciclo de 4 elementos (en public/combat.js): fuego > naturaleza > rayo > agua > fuego (+50% contra el débil)
// Sombra queda afuera por ahora: se guarda para los jefes.
const ELEMENTS = {
    FIRE: { icon: '🔥', get label() { return L('Fire', 'Fuego') }, beats: Combat.BEATS.FIRE },
    WATER: { icon: '💧', get label() { return L('Water', 'Agua') }, beats: Combat.BEATS.WATER },
    NATURE: { icon: '🌿', get label() { return L('Nature', 'Naturaleza') }, beats: Combat.BEATS.NATURE },
    LIGHTNING: { icon: '⚡', get label() { return L('Lightning', 'Rayo') }, beats: Combat.BEATS.LIGHTNING },
    SHADOW: { icon: '🌑', get label() { return L('Dark', 'Oscuridad') }, beats: [] },
}
// Nombres de las arenas: una por elemento y la neutra, donde arranca toda partida (sin bonificación)
const ARENAS = {
    NEUTRAL: { icon: '🏛️', get label() { return L('Neutral', 'Neutral') } },
    ...Object.fromEntries(Object.entries(ELEMENTS).map(([k, { icon }]) => [k, { icon, get label() { return ELEMENTS[k].label } }])),
    MEADOW: { icon: '🌳', get label() { return L('Meadows', 'Praderas') } }, // nivel 1 de New Game: pradera grande con árboles que da la vuelta
    DARK: { icon: '🌑', get label() { return L('Abyss', 'Abismo') } }, // el Abismo (antes Oscuridad; Andres): el mapa grande de pozos que da la vuelta (la demo)
}
/** Tema de dibujo de una arena (cada mapa puede tener el suyo; si no, el de su nombre). */
const themeOf = (mapId) => Terrain.MAPS[mapId]?.theme || mapId
/** Elemento de la arena actual (la oscuridad grande cuenta como la de oscuridad). */
const arenaElement = () => themeOf(state.mapId)

// Un solo personaje: el caballero. No tiene elemento (sus bolas son de luz) y no recibe bonificación de arena.
const KNIGHT = { name: 'Knight', element: 'HOLY' }

// Modo Play (estilo Vampire Survivors): el caballero no tiene elemento. Las ratas sí, y se les nota en el color.
// El nivel 1 (LEVEL_1) es una pradera tranquila con árboles, fija (no rota). Casi todas las ratas son comunes
// (sin elemento); cada tanto aparece una rata especial (SPECIAL), que se reconoce por el color, y su mordida deja
// un efecto (HEX): el hielo congela, el fuego quema un rato, etc.
// El mapa es grande y fijo, y da la vuelta por los bordes como Pac-Man (wrapWorld), con un minimapa en una esquina.
// Tipos de rata (RAT_TIER): normal, grande (x2 vida y daño) y élite con aro rojo (x3), en todos los mapas.
// La vieja bonificación del escenario (ARENA_FOE) ya no se usa en el daño: el aro rojo ahora marca a la élite.
// Los enemigos no disparan: te persiguen y te sacan vida mientras te tocan.
// Vos atacás solo con la espada al más cercano; el rayo de luz se desbloquea como pieza al subir de nivel.
// La vida no se recupera sola en Play: solo comiendo la comida (FOOD) que aparece muy de vez en cuando.
const ELEMENT_IDS = Object.keys(ELEMENTS)
const ARENA_FOE = { power: 2 } // solo para el cartel del cambio de arena (las arenas por elemento ya no se juegan)
const BONUS_PCT = Math.round((ARENA_FOE.power - 1) * 100)
// Versión del juego que se ve en el menú y, muy tenue, en la partida. Sube el número de después del punto con cada
// PR que se publica (PR 17 = 0.17, PR 18 = 0.18…).
const GAME_VERSION = '0.33'
// Navidad (Andres): cartel "¡Feliz Navidad!" bajo el título del menú y nieve suave detrás. Sale solo del 1 de
// diciembre al 6 de enero (Reyes); para apagarlo antes, enabled: false.
// lights: luces de colores en los arbustos de Praderas, solo en esas fechas (Andres: más adelante las va a querer sacar;
// con lights: false se ocultan y el código queda)
const XMAS = { enabled: true, lights: true, from: [12, 1], to: [1, 6] }
const xmasOn = (d = new Date()) => {
    if (!XMAS.enabled) return false
    const md = (d.getMonth() + 1) * 100 + d.getDate()
    return md >= XMAS.from[0] * 100 + XMAS.from[1] || md <= XMAS.to[0] * 100 + XMAS.to[1]
}
// Modo admin oculto (Andres): los trucos de prueba (armadura −/+, saltar al jefe ⏩, ?level=N en la dirección) no
// los tiene el jugador. Se prenden y se apagan tocando 15 veces seguidas la versión del juego en el menú, y quedan
// guardados en este navegador. Es un truco para probar, no seguridad: todo corre en el navegador.
const ADMIN = { taps: 15, gapMs: 1500, key: 'titanhorde.admin' }
let adminMem = false // por si el navegador no deja guardar
const adminOn = () => {
    try { return localStorage.getItem(ADMIN.key) === '1' } catch (e) { return adminMem }
}
const LEVEL_1 = { map: 'MEADOW' } // mapa fijo del nivel 1
// Cartel al entrar a un mapa: el nombre en grande y, abajo, qué mapa es. Aparece, queda unos segundos y se va.
// Para un mapa nuevo alcanza con sumarlo acá (el nombre sale de ARENAS).
// Andres: el nombre va con los colores de su mapa (hojas para Praderas, violeta para la oscuridad): letras con
// degradé en franjas (pixel art), borde oscuro del mismo tono, sombra dura, un brillo que las cruza una vez y una
// banda de fondo teñida. top/mid/low: franjas de la letra de arriba abajo; edge: borde; glow: tono de la banda y del
// brillo (r, g, b); sub: color del texto chico.
const MAP_INTRO = {
    MEADOW: { get sub() { return L('Map 1', 'Mapa 1') }, top: '#e9ffb0', mid: '#a6e05a', low: '#4f9a2c', edge: '#0d2610', glow: '64, 150, 52', subColor: '#e4f6cc' },
    // Andres v0.27: al iniciar la Demo solo el nombre del mapa, sin la línea "Demo" abajo (el cartel DEMO ya lo dice)
    DARK: { sub: '', top: '#f1dcff', mid: '#b67cf2', low: '#6a35b8', edge: '#14081f', glow: '120, 64, 200', subColor: '#e6d6fa' },
    // Nivel Dios (Demo automática): dorado
    GOD: { get sub() { return L('Beyond level 60', 'Más allá del nivel 60') }, top: '#fff7cf', mid: '#ffd23f', low: '#d8861a', edge: '#2a1400', glow: '255, 190, 70', subColor: '#fff0c4' },
    inMs: 600,
    holdMs: 2400,
    outMs: 900,
    delayMs: 300,
}
// Andres: la partida arranca cuando termina el cartel del mapa. Mientras se ve, todo queda quieto (el reloj del juego no
// avanza: ni el tiempo de la partida, ni las ratas, ni la demo o el AFK) y las teclas no hacen nada. El cartel se mide
// con el reloj real, porque el del juego está parado.
const introHold = () => Boolean(state.mapIntro) && performance.now() < state.mapIntro.at + MAP_INTRO.inMs + MAP_INTRO.holdMs + MAP_INTRO.outMs
const PLAIN = 'PLAIN' // la rata común no tiene elemento
// Ratas especiales: la primera a los firstMs y después una cada every(m) ms (m: minuto), cada vez más seguido.
// Tienen un poco más de vida y dan más experiencia.
const SPECIAL = { firstMs: 20000, every: (m) => Math.max(6000, 18000 - 1300 * m), hp: 1.6, xp: 3 }
// Lo que deja la mordida de una rata especial (dura ms; volver a morder lo renueva):
const HEX = {
    WATER: { icon: '❄️', get label() { return L('Frozen', 'Congelado') }, ms: 1400, immuneMs: 4000 }, // hielo: te congela (no te movés ni atacás); después, 4 s sin volver a congelarte
    FIRE: { icon: '🔥', get label() { return L('Burning', 'En llamas') }, ms: 3000, tickMs: 500, pct: 0.015 }, // fuego: te quema 1,5% de tu vida máxima cada medio segundo
    NATURE: { icon: '☠️', get label() { return L('Poisoned', 'Envenenado') }, ms: 5000, tickMs: 600, pct: 0.008 }, // veneno: 0,8% de tu vida máxima cada 0,6 s (más largo y más suave que el fuego)
    LIGHTNING: { icon: '⚡', get label() { return L('Shocked', 'Electrocutado') }, ms: 2500, swing: 2 }, // rayo: la espada tarda el doble entre golpes
    SHADOW: { icon: '🌑', get label() { return L('Blinded', 'Cegado') }, ms: 3000, sight: 0.2 }, // oscuridad: ves solo un círculo alrededor tuyo
}
// La pradera mide Terrain.WIDE_K veces el mapa de siempre por lado; se arranca en el medio.
// (Ya no se agranda: ahora es un mapa grande fijo que da la vuelta por los bordes, como Pac-Man; ver wrapWorld.)
/** En un mapa que da la vuelta no hay bordes: las posiciones no se limitan. */
const clampX = (x, size) => (Terrain.wraps() ? x : clamp(x, 0, Terrain.width() - size))
const clampY = (y, size) => (Terrain.wraps() ? y : clamp(y, 0, Terrain.height() - size))
// Equipo: cada subida de nivel ofrece 3 piezas; cada una da una mejora y se puede subir hasta GEAR_MAX.
const pctOf = (v) => Math.round(v * 100)
// Ícono del casco en pixel art (diseño propio): yelmo cerrado de caballero, con visera en cruz y penacho rojo.
const HELM_ICON = '<img class="pix-icon" alt="" src="./assets/icons/helmet.svg">'
const GEAR_SLOTS = {
    weapon: { icon: '⚔️', get label() { return L('Sword', 'Espada') }, per: 0.075, text: (v) => L(`+${pctOf(v)}% sword damage, bigger slash`, `+${pctOf(v)}% de daño de la espada y tajo más grande`, `剣のダメージ+${pctOf(v)}%、斬撃が大きくなる`) },
    bolt: { icon: '✨', get label() { return L('Light bolt', 'Rayo de luz') }, per: 0.8 / 9, // v0.31: el nivel 1 lo desbloquea; del 2 al 10 suma hasta +80%, como antes en el 5
        text: (v, lv) => (lv <= 1 ? L('shoots light at the nearest enemy', 'dispara luz a la rata más cercana') : L(`light bolt +${pctOf(v - GEAR_SLOTS.bolt.per)}% damage`, `rayo de luz +${pctOf(v - GEAR_SLOTS.bolt.per)}% de daño`, `光の矢のダメージ+${pctOf(v - GEAR_SLOTS.bolt.per)}%`)) },
    shield: { icon: '🛡️', get label() { return L('Shield', 'Escudo') }, per: 0.04, text: (v) => L(`-${pctOf(v)}% damage taken`, `-${pctOf(v)}% de daño recibido`, `受けるダメージ-${pctOf(v)}%`) },
    helmet: { icon: HELM_ICON, text_icon: '', get label() { return L('Helmet', 'Casco') }, per: 0.05, text: (v) => L(`class skill recharges ${pctOf(v)}% faster and the divine guardian gets stronger`, `la habilidad de clase se recarga ${pctOf(v)}% más rápido y el guardián divino se vuelve más fuerte`, `クラススキルのチャージが${pctOf(v)}%速くなり、聖なる守護者が強くなる`) },
    armor: { icon: '🧥', get label() { return L('Armor', 'Armadura') }, per: 0.075, text: (v) => L(`+${pctOf(v)}% max life`, `+${pctOf(v)}% de vida máxima`, `最大HP+${pctOf(v)}%`) },
    gloves: { icon: '🧤', get label() { return L('Gloves', 'Guantes') }, per: 0.06, text: (v) => L(`+${pctOf(v)}% attack speed`, `+${pctOf(v)}% de velocidad de ataque`, `攻撃速度+${pctOf(v)}%`) },
    pants: { icon: '👖', get label() { return L('Pants', 'Pantalón') }, per: 0.05, text: (v, lv) => (lv >= FX_FROM
        ? L(`roll recharges ${pctOf(v)}% faster and becomes a ⚡ lightning dash`, `la rodada se recarga ${pctOf(v)}% más rápido y se vuelve un ⚡ salto de rayo`, `ローリングのチャージが${pctOf(v)}%速くなり、⚡稲妻ダッシュになる`)
        : L(`roll recharges ${pctOf(v)}% faster`, `la rodada se recarga ${pctOf(v)}% más rápido`, `ローリングのチャージが${pctOf(v)}%速くなる`) + (lv === FX_FROM - 1 ? L(' (Lv 5: ⚡ lightning dash)', ' (Lv 5: ⚡ salto de rayo)') : ''))  },
    // v0.29 (Andres: "botas a 125% mejor"): +125% al máximo. v0.30 (Andres: "exagerado" ganar tanto con las
    // primeras botas): ese máximo se alcanza recién en el nivel 60 del personaje, como la Demo; ver BOOTS
    boots: { icon: '🥾', get label() { return L('Boots', 'Botas') }, per: 0.125, text: (v) => L(`+${pctOf(v)}% move speed`, `+${pctOf(v)}% de velocidad al caminar`, `移動速度+${pctOf(v)}%`) },
    // poderes de late game: recién aparecen en la elección desde el minuto LATE.fromMs de la partida
    sky: { icon: '🌩️', get label() { return L("Heaven's Lightning", 'Rayo celestial') }, per: 0, late: true, text: (v, lv) => L(`${SKY.bolts(lv)} bolts strike from the sky every ${(SKY.everyMs(lv) / 1000).toFixed(1)} s`, `${SKY.bolts(lv)} rayos caen del cielo cada ${(SKY.everyMs(lv) / 1000).toFixed(1)} s`, `${(SKY.everyMs(lv) / 1000).toFixed(1)}秒ごとに空から雷が${SKY.bolts(lv)}本落ちる`) },
    blades: { icon: '🗡️', get label() { return L('Radiant Blades', 'Espadas radiantes') }, per: 0, late: true, text: (v, lv) => L(`${BLADES.count(lv)} swords of light circle you`, `${BLADES.count(lv)} espadas de luz giran a tu alrededor`, `光の剣${BLADES.count(lv)}本があなたの周りを回る`) },
}
// Poderes de late game (diseño propio): rayos que caen del cielo sobre los grupos de ratas y espadas de luz
// que giran alrededor del paladín. Cada nivel suma rayos (y recarga más rápido) o espadas (y más radio).
// Largo de la partida en minutos (al final llega el Paladín Titán). La curva de las hordas se diseñó para 10 minutos:
// curveMin() estira el tiempo real a esa escala, así la dificultad sube parejo en toda la partida.
const MATCH_MIN = 15
const curveMin = (ms) => (ms / 60000) * (10 / MATCH_MIN)
// los poderes del final salen a la mitad de la partida (minuto 7,5 con 15 minutos)
const LATE = { fromMs: (MATCH_MIN / 2) * 60 * 1000, sayMs: 6000 }
const SKY = {
    // v0.31: con 10 niveles por pieza, el nivel 10 es el 5 de antes
    bolts: (lv) => 1 + Math.ceil(lv / 2), // 2 rayos en el nivel 1, 6 en el 10
    everyMs: (lv) => Math.round(6000 - (2400 / 9) * (lv - 1)), // 6 s en el nivel 1, 3,6 s en el 10
    power: (lv) => 1 + 0.1 * lv,
    radius: 0.075, // lo que alcanza cada rayo al caer
    range: 0.42, // solo cae sobre ratas cerca tuyo (lo que se ve en pantalla)
    delayMs: 160, // el círculo dorado avisa antes de que caiga
    staggerMs: 90, // un rayo detrás del otro
    fxMs: 520,
}
const BLADES = {
    count: () => 3, // Andres: 3 espadas en triángulo (una arriba y una a cada lado), en todos los niveles
    radius: (lv) => 0.08 + 0.0035 * lv, // v0.31: 10 niveles, mismo tamaño al máximo
    spin: 3.4, // vueltas por segundo, en radianes
    power: (lv) => 0.2 + 0.025 * lv, // Andres: daño por espada a la mitad (antes 0.4 + 0.1·lv); v0.31: 10 niveles
    hitMs: 400, // cada rata recibe un corte de las espadas cada 0,4 s como mucho
    touch: 0.028,
}
/**
 * v0.31 (Andres eligió: "piezas de 10 niveles"): cada pieza sube hasta el nivel 10 y cada mejora da la mitad que
 * antes, así la pieza 10 queda igual que el máximo de antes (y que la Demo). Con unas 80 mejoras para tener todo,
 * el esplendor completo llega cerca del nivel 60 del personaje. Los efectos de pieza al máximo (las ráfagas de la
 * espalda de la estocada, las puntas del tajo, las bolas de luz con puntas, la espiral y la maldición, el salto de
 * rayo) aparecen en el nivel FX_FROM de la pieza con pocos elementos y chicos (Andres: "menos pelos de rayo") y se
 * completan en el 10, sin saltos.
 */
const GEAR_MAX = 10
const FX_FROM = 5
const gearLv = (c, slot) => (c && c.gear && c.gear[slot]) || 0
/** De 0 (pieza en FX_FROM) a 1 (pieza en el 10, y siempre en la Demo): cuánto se ve el efecto de pieza al máximo. */
const fxK = (c, slot) => (state.demo ? 1 : clamp((gearLv(c, slot) - FX_FROM) / (GEAR_MAX - FX_FROM), 0, 1))
const hasFx = (c, slot) => Boolean(state.demo || gearLv(c, slot) >= FX_FROM)
/** Cuántos elementos de un efecto se dibujan (ráfagas, puntas, chispas): pocos al aparecer, todos en la pieza 10. */
const fxCount = (full, k, min = 2, from = 0.15) => Math.max(min, Math.round(full * (from + (1 - from) * k)))
// Botas: +12,5% por nivel de la bota, +125% con la bota 10. v0.31 (Andres eligió piezas de 10 niveles): ya no
// dependen del nivel del personaje (v0.30), solo de su propio nivel, como el resto de las piezas.
const BOOTS = { max: 1.25 }
const bootsBonus = (c, lv = gearLv(c, 'boots')) => (lv / GEAR_MAX) * BOOTS.max
// lo que da una pieza en el nivel lv (para los textos); las botas además según el nivel del personaje
const gearValue = (c, slot, lv) => (slot === 'boots' ? bootsBonus(c, lv) : lv * GEAR_SLOTS[slot].per)
const gearBonus = (c, slot) => (slot === 'boots' ? bootsBonus(c) : gearLv(c, slot) * GEAR_SLOTS[slot].per)
const swordK = (c) => 1 + gearLv(c, 'weapon') * MELEE.perLv // escala de la estocada de luz con la espada del equipo
// tajo en arco: más chico sin espada (un cuarto menos que antes; a la mitad, Nueva partida se volvía el doble de difícil) y crece en cada nivel de la espada hasta el tamaño del máximo,
// que queda igual (Andres). El alcance del daño es el mismo que se ve.
// espadazo más lento sin espada (Andres: en los niveles bajos iba muy rápido) y cada nivel de la espada lo acelera
// hasta la velocidad de siempre en el máximo (y en la demo); cada golpe pega en proporción, así el daño por segundo
// no cambia
const swingSlow = (c) => 1 + MELEE.slow * (1 - (state.demo ? GEAR_MAX : gearLv(c, 'weapon')) / GEAR_MAX)
const slashK = (c) => MELEE.minK + (1 + GEAR_MAX * MELEE.perLv - MELEE.minK) * Math.pow((state.demo ? GEAR_MAX : gearLv(c, 'weapon')) / GEAR_MAX, MELEE.curve)
// Espada (ataque principal en Play): tajo automático al enemigo más cercano que esté a su alcance
const MELEE = { reach: 0.095, arc: 2.1, everyMs: 950, power: 1.3, fxMs: 260, fxR: 1.25, perLv: 0.05, minK: 0.75, curve: 1.3, slow: 0.4 } // fxR: tajo dibujado respecto al alcance (llega al cuerpo del enemigo); perLv: +10% de alcance y tamaño por nivel de la espada del equipo
// Escala de poder (Andres: que al máximo se note, con daños de miles): encima de lo de siempre, todo tu daño y tu
// vida crecen un 10% por nivel, hasta el 40 (donde topean las estadísticas). Las ratas, los titanes y la copia oscura
// nacen con la escala de tu nivel en ese momento (vida y mordida), así la dificultad queda igual que antes en
// cualquier nivel y lo que cambia es el tamaño de los números: decenas en el nivel 1, unos cien en el 15 y miles en
// el máximo (la Demo automática).
const POWER = { grow: 1.1, maxLevel: 40 }
const powerScale = (level) => POWER.grow ** (clamp(Math.floor(level || 1), 1, POWER.maxLevel) - 1)
/** Vida en la barra: tal cual hasta 9999; desde ahí en miles (12.3k), para que entre en la barra. */
// cuánto sube el cartel (nombre y barras) sobre los pies, en altos del sprite: un poco menos que el alto entero, más cerca de la cabeza (Andres)
const TAG_RISE = 0.88
// vida actual entera con punto de miles (26.814, Andres); solo pasado 999.999 se acorta (1,2M)
const hpNum = (n) => { const v = Math.max(0, Math.round(n)); return v < 1e6 ? String(v).replace(/\B(?=(\d{3})+(?!\d))/g, '.') : `${(v / 1e6).toFixed(1).replace('.', ',')}M` }
const GEAR_CHOICES = 3
// Rodada (Shift o el botón 🌀): se tira por el piso hacia donde mira y es inmune al daño mientras rueda
// La recarga baja con el nivel: 10 s en el nivel 1 y 4 s en el máximo (nivel 10)
const ROLL = { ms: 400, cooldownMs: [10000, 4000], speed: SPEED * 2.6 }
// Con el pantalón al máximo (Lv 5) la rodada pasa a ser un salto de rayo: el caballero se teletransporta hacia
// donde mira, deja una estela eléctrica y lastima a todas las ratas que estaban en el camino.
// salto de rayo: recorre dist en travelMs (se ve el viaje, no es instantáneo) y lastima a las ratas por las que pasa
// Andres (v0.25): más largo (0,26 → 0,38 del mapa) y que deje más rastro de electricidad: la estela dura más (fxMs) y
// en el camino quedan arcos chicos y chispas que siguen chisporroteando un rato (trailMs).
const DASH = { dist: 0.38, travelMs: 340, width: 0.045, power: 2.4, fxMs: 900, trailMs: 1600, shieldMs: 400, ghostEveryMs: 24, stepLen: 0.01,
    // Andres (v0.25): una explosión divina al llegar, grande. Pega el 40% del rayo a lo que está en el círculo (el mismo que se ve).
    blastR: 0.14, blastPower: 1, blastMs: 1100 }
const hasDash = (p) => hasFx(p, 'pants') // pantalón en el 5; la explosión crece hasta el 10 (fxK)
const rollCooldown = (level) => {
    const t = clamp(((level || 1) - 1) / (maxLevelNow() - 1), 0, 1)
    return Math.round(ROLL.cooldownMs[0] - (ROLL.cooldownMs[0] - ROLL.cooldownMs[1]) * t)
}
// Sonido (public/audio.js): música tranquila y efectos generados con Web Audio. Si no está, todo sigue sin sonido.
const sound = typeof Sound !== 'undefined' ? Sound : null
const STEP_MS = 300 // un paso cada 0,3 s mientras camina (dos por vuelta de la animación de correr)
// Partida de Play: MATCH_MIN minutos de hordas (las pausas para elegir pieza no cuentan). Al final llega el mini jefe,
// el Paladín Titán; al derrotarlo ganás la partida y las alas, y se desbloquea New Game+ (empezás con alas, más difícil).
// Si te matan, perdés la partida.
const MATCH = { bossAt: MATCH_MIN * 60 * 1000, warnMs: 5000, skipTo: 5000, winHoldMs: 2500 }
const NG_KEY = 'titanhorde.ngplus' // vuelta más alta desbloqueada (0: ninguna)
/** New Game+ (vuelta n): ratas con más vida, más daño, más rápidos y más seguidos; el jefe, más vida. */
const ngMods = (n) => ({ hp: 1 + 0.6 * n, dmg: 1 + 0.3 * n, speed: 1 + 0.1 * n, rate: 1 + 0.25 * n })
let ngWon = 0 // por si el navegador no deja guardar (vista previa): vale hasta recargar
const ngUnlocked = () => {
    let saved = 0
    try { saved = Number(localStorage.getItem(NG_KEY)) || 0 } catch (e) { /* sin localStorage */ }
    return Math.max(0, saved, ngWon)
}
const BOSS = {
    get name() { return L('Titan Paladin', 'Paladín Titán') },
    get title() { return L('Boss of map 1', 'Jefe del mapa 1') },
    icon: '⚔️',
    element: 'SHADOW', // oscuridad: en el escenario oscuro pega el doble
    sizeK: 2.6, // caja de golpe respecto a tu caballero (justa: se le pega desde afuera de su alcance de contacto)
    drawK: 4.6, // tamaño dibujado: un titán, 4,6 veces tu caballero
    hp: 1500,
    level: 13, // un poco abajo de MAP_LEVELS[0], el nivel con el que llegás al final del mapa 1
    power: 1.8, // su contacto pega 1,8 veces lo que una rata de su nivel
    speedK: 0.42, // respecto a la velocidad del caballero
    lungeForMs: 450, // embestida: dura esto
    lungeSpeedK: 2.6,
    // ataques avisados: se ven venir (zona roja en el piso) y se esquivan alejándote o con la rodada.
    // hit: parte de tu vida máxima que saca cada golpe (la armadura del escudo la baja)
    slash: { reach: 0.17, r: 0.21, arc: 2.4, windMs: 700, hit: 0.2, cdMs: 2400 }, // tajo amplio de espada
    charge: { reach: 0.5, windMs: 850, hit: 0.18, cdMs: 3000 }, // embestida en línea recta
    wave: { reach: 0.4, r: 0.42, band: 0.04, windMs: 750, growMs: 900, hit: 0.14, cdMs: 7000 }, // onda oscura del escudo
    rageAt: 0.5, // con la mitad de la vida se enfurece: más rápido y ataca más seguido
    rage: { speed: 1.35, pace: 0.7, hit: 1.15 },
    introMs: 3200, // entrada: temblor, destello y su nombre en grande
    dieMs: 1800, // tarda en caer
    killXp: 0,
}
// Copia oscura: a mitad de la partida (Play) te invade una copia de tu caballero, con tu armadura y tu etapa, en
// versión enemiga: morado oscuro con ojos rojos. Pega como el Titán pero con el alcance de un caballero.
const DARK = {
    atMs: MATCH.bossAt / 2, // a mitad del mapa (7:30 de 15)
    warnMs: 5000, // aviso antes de que aparezca
    scale: 0.26, // respecto del Titán: un poco más grande que tu caballero
    reachK: 0.45, // alcance de sus ataques respecto del Titán
    speedK: 0.7, // respecto a tu velocidad (el Titán va a 0,42)
    hpK: 0.45, // vida respecto del Titán
    dmgK: 0.6, // daño de sus golpes respecto del Titán
    xpK: 1.5, // deja la experiencia de un nivel y medio
}
// Modo AFK: tu caballero juega solo una Nueva partida normal, pero torpe para no ser mejor que vos: piensa cada
// medio segundo, a veces va para cualquier lado, mide mal el peligro, tira el ultimate tarde y rueda poco.
// La XP de la partida sube igual que jugando vos; el master level, al 33%. Si muere, termina como cualquier partida.
// No se puede tomar el control (Andres): teclas, clics, toques, joystick y botones no hacen nada; se sale con Esc → menú.
const AFK = {
    thinkMs: [220, 450], // cada cuánto decide (un jugador real reacciona más rápido)
    wrong: 0.1, // a veces elige una dirección al azar
    danger: 1, // cuánto le importa la horda (el bot bueno de las pruebas: 1)
    look: 0.22, // hasta dónde mira bichos y gemas
    ultNear: 5, // tira el ultimate recién con 5 bichos encima…
    ultLateMs: 900, // …y un rato después de darse cuenta
    roll: 0.3, // esquiva un ataque avisado del jefe solo a veces
    pickMs: [1200, 2600], // tarda en elegir pieza; la mitad de las veces elige al azar
    picks: ['weapon', 'gloves', 'armor', 'shield', 'boots', 'sky', 'blades', 'bolt', 'helmet', 'pants'], // si no, la primera de esta lista
}
// Pericia del AFK (Andres): al elegir el modo AFK elegís qué tan bien juega tu caballero, de más torpe a más experto.
// Novato es el AFK de siempre; los otros se desbloquean con el master level. El Experto juega casi como una persona
// que sabe (rueda cuando lo rodean, esquiva los golpes del titán, usa la habilidad de clase a tiempo, junta gemas e imanes),
// pero no perfecto. En todos, el master level sube al 33%: jugar vos siempre rinde más.
// tapMs (v0.30, Andres): cada cuánto toca el cofre al caer (10 toques). El Experto, como antes (220 ms, ~2 s en
// total); Veterano 400 (~4 s), Aprendiz 650 (~6,5 s), Novato 950 (~9,5 s). El cofre no se cierra solo: todos llegan.
const AFK_RANKS = [
    { id: 'novice', ml: 1, icon: '🌱', get name() { return L('Novice', 'Novato') }, get desc() { return L('Clumsy: gets distracted, reacts late and rarely rolls.', 'Torpe: se distrae, reacciona tarde y casi no rueda.') }, tapMs: 950,
        // v0.30 (Andres: "no ataca", "mejorá un poco la inteligencia de novato"): antes huía de toda rata a menos de
        // 0,3 del mapa y la espada nunca llegaba; ahora se arrima a pelear como los demás, pero peor: se deja morder más
        // (dangerR bajo), pelea poco (hunt 3) y no se aparta de los montones
        ai: { hunt: 3, dangerR: 0.8, crowd: 1 } },
    { id: 'apprentice', ml: 100, icon: '📘', get name() { return L('Apprentice', 'Aprendiz') }, get desc() { return L('Keeps away from the horde better and rolls when cornered.', 'Se aleja mejor de la horda y rueda cuando lo rodean.') }, tapMs: 650,
        ai: { thinkMs: [150, 300], wrong: 0.04, danger: 1.4, look: 0.26, ultNear: 4, ultLateMs: 500, roll: 0.55, panic: 0.35, panicHp: 0.45, pickRandom: 0.3, crowd: 4, wander: 0.8, heal: 2, hunt: 5, dangerR: 1, gemK: 1.2 } }, // hunt (v0.30): también se arrima a pelear
    { id: 'veteran', ml: 200, icon: '⚔️', get name() { return L('Veteran', 'Veterano') }, get desc() { return L('Reacts fast, goes for loose rats, uses the class skill on time and picks up gems and magnets.', 'Reacciona rápido, va por las ratas sueltas, usa la habilidad de clase a tiempo y junta gemas e imanes.') }, tapMs: 400,
        ai: { thinkMs: [100, 200], wrong: 0.015, danger: 2.2, look: 0.3, ultNear: 3, ultLateMs: 250, roll: 0.8, panic: 0.6, panicHp: 0.55, pickRandom: 0.12, gemK: 1.5, hunt: 8, crowd: 8, dangerR: 1.2, brave: 0.7, wander: 0.6, heal: 3 } },
    { id: 'expert', ml: 400, icon: '👑', get name() { return L('Expert', 'Experto') }, get desc() { return L('Plays almost like a person: fights at the edge of the sword, avoids crowds, eats when hurt and dodges the Titan.', 'Juega casi como una persona: pelea al borde de la espada, esquiva los montones, come cuando está herido y le esquiva al titán.') }, tapMs: 220,
        ai: { thinkMs: [70, 140], wrong: 0, danger: 3, look: 0.34, ultNear: 3, ultLateMs: 120, roll: 0.9, panic: 0.85, panicHp: 0.7, pickRandom: 0, gemK: 2, hunt: 12, crowd: 12, dangerR: 1.35, brave: 0.8, wander: 0.4, heal: 5 } },
]
const AFK_RANK_KEY = 'titanhorde.afkRank'
const afkRankOf = (id) => AFK_RANKS.find((r) => r.id === id) || AFK_RANKS[0]
let afkRankChoice = (() => { try { return afkRankOf(localStorage.getItem(AFK_RANK_KEY)).id } catch (e) { return 'novice' } })()
/** Los números del AFK con la pericia de esta partida encima. */
const afkCfg = (rank = state.afk?.rank) => ({ ...AFK, panic: 0, panicHp: 0.4, pickRandom: 0.5, gemK: 1, hunt: 0, brave: 0.45, dangerR: 0.75, crowd: 0, wander: 1, heal: 0, ...afkRankOf(rank).ai })
const afkOn = () => Boolean(state.afk)
const randomOf = (list) => list[Math.floor(Math.random() * list.length)]
const shuffled = (list) => {
    const a = [...list]
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[a[i], a[j]] = [a[j], a[i]]
    }
    return a
}
/** Reloj del juego: no avanza mientras elegís una pieza (la partida queda en pausa). */
const clock = () => performance.now() - (state.pausedMs || 0)

// Sprites: el caballero del pack "2D HD Character Knight" (Small Scale Interactive, licencia comercial),
// procesado con scripts/build-champions.py. Una hoja por etapa de armadura: una fila por animación
// y dirección, 8 cuadros por fila. Direcciones del pack: E, SE, S, SW, W, NW, N, NE.
// El caballero del jugador es siempre el paladín iluminado (las hojas del pack recoloreadas con
// scripts/build-paladin.py): placas claras y doradas, escudo azul con una cruz dorada que brilla más en cada etapa.
// Para el Inventario hay dos hojas más (scripts/build-paladin-extra.py): la 0, la 1ª apagada (acero gris, bronce
// gastado, escudo de madera), y la 5, la 4ª encendida (oro más cálido, escudo carmesí). Andres sacó la
// armadura clásica como opción del jugador; sus hojas (knight-*.png) quedan solo para el Titán.
// glow: el resplandor dorado alrededor del paladín en cada etapa de armadura (radio en px, opacidad).
const KNIGHT_SKINS = {
    paladin: { file: 'paladin', get label() { return L('Paladin', 'Paladín') }, glow: [null, [3, 0.25], [5, 0.4], [7, 0.55], [10, 0.75], [13, 0.9]] },
}
/** Resplandor sagrado del paladín según su etapa de armadura. */
const knightGlow = (stage) => {
    const g = SHEET.glow?.[stage]
    return g ? `drop-shadow(0 0 ${g[0]}px rgba(255, 214, 120, ${g[1]}))` : ''
}
// nickname: se pide al abrir el juego la primera vez y se guarda solo en este navegador (no va a ningún servidor)
const NICK_KEY = 'titanhorde.nick'
const NICK_RE = /^[\p{L}\p{N} _.\-]{3,16}$/u // de 3 a 16 letras o números (con tildes), espacio, _, - y punto
const cleanNick = (v) => String(v ?? '').replace(/\s+/g, ' ').trim()
const validNick = (v) => NICK_RE.test(v)
let NICK = (() => {
    try { const v = cleanNick(localStorage.getItem(NICK_KEY)); return validNick(v) ? v : '' } catch (e) { return '' }
})()
// Master level: nivel de cuenta que no se pierde (sobrevive a morir y a volver al menú), del 1 al 1000. Sube en
// paralelo con la experiencia de la partida (cada gema suma lo mismo a los dos) en Nueva partida, no en la demo.
// Cada nivel pide 200 + 4 × nivel^0,75 de XP (redondeado a 10): 200 el primero, unos 330 en el 100, 560 en el 400 y
// 910 cerca del 1000 (Andres: que cueste menos llegar al 1000). Una partida completa de 15 minutos da unos 4.000 de XP:
// el 50 llega en unas 3 partidas, el 100 en unas 7, el 400 en unas 40 y el 1000 en unas 150.
// Desbloquea lo del Inventario (ver INV). En el modo AFK suma un 33%.
// Andres: el progreso (master level, su XP y lo equipado en el Inventario) se guarda en este navegador, para que no se
// pierda al recargar. Más adelante él lo va a guardar en una base de datos: alcanza con cambiar progressStore.load / save,
// todo el juego lee y escribe por acá.
const MASTER_KEY = 'titanhorde.master'
const progressStore = (() => {
    const mem = new Map() // respaldo si el navegador no deja usar localStorage (modo privado, bloqueado)
    return {
        load: (key) => {
            try {
                const raw = localStorage.getItem(key)
                if (raw !== null) return JSON.parse(raw)
            } catch (e) { /* sigue con el respaldo */ }
            return mem.has(key) ? JSON.parse(mem.get(key)) : null
        },
        save: (key, value) => {
            const raw = JSON.stringify(value)
            mem.set(key, raw)
            try { localStorage.setItem(key, raw) } catch (e) { /* queda en memoria */ }
        },
    }
})()
const MASTER = { max: 1000, base: 200, k: 4, pow: 0.75, afk: 0.33 }
const masterNeed = (lv) => Math.round((MASTER.base + MASTER.k * lv ** MASTER.pow) / 10) * 10
const master = (() => {
    try {
        const o = progressStore.load(MASTER_KEY) || {}
        const lv = Math.min(MASTER.max, Math.max(1, Math.floor(Number(o.lv) || 1)))
        const xp = lv >= MASTER.max ? 0 : Math.min(masterNeed(lv) - 1, Math.max(0, Number(o.xp) || 0))
        return { lv, xp }
    } catch (e) { return { lv: 1, xp: 0 } }
})()
const saveMaster = () => progressStore.save(MASTER_KEY, { lv: master.lv, xp: Math.round(master.xp) })

// ================= INVENTARIO =================
// Cosas que se desbloquean con el master level y se equipan en el Inventario del menú (en progressStore).
// Son sobre todo estéticas: el bono es chico a propósito (Andres), así lo que más pesa sigue siendo lo que mejorás
// al subir de nivel dentro del mapa. Los bonos se suman y tienen un tope (INV.cap). Solo valen en Nueva partida y
// en el modo AFK, no en la demo.
// Armaduras: solo la línea del paladín (Andres: 4 o 5 sets, sin la clásica), de la más ordinaria a la mejor: la hoja
// 0 (la básica), la 2, la 3, la 4 y la 5 (encendida). La 1 casi no se distingue de la 2, así que queda solo para la demo. Lo guardado con una armadura que ya no existe (las clásicas) vuelve a la primera. La armadura que tenés puesta es el look del caballero toda la partida (ya no cambia con el nivel
// del mapa); reemplaza al botón Paladín / Clásica. Espada y escudo dan solo el bono (el dibujo ya lleva los suyos).
// Wings of Paladin: las alas del paladín (diseño propio), en el master level 400.
// dmg: daño que hacés de más; red: daño que recibís de menos (fracciones).
const INV_KEY = 'titanhorde.inventory'
const INV = {
    cap: { dmg: 0.15, red: 0.15 },
    armor: [
        { id: 'dawn', skin: 'paladin', stage: 0, ml: 1, dmg: 0, red: 0.01, get name() { return L('Dawn Vestment', 'Vestidura del Alba') } },
        { id: 'aurora', skin: 'paladin', stage: 2, ml: 50, dmg: 0.01, red: 0.02, get name() { return L('Aurora Plate', 'Placas de la Aurora') } },
        { id: 'oath', skin: 'paladin', stage: 3, ml: 150, dmg: 0.02, red: 0.03, get name() { return L('Oathbound Armor', 'Armadura del Juramento') } },
        { id: 'sun', skin: 'paladin', stage: 4, ml: 350, dmg: 0.03, red: 0.04, get name() { return L('Eternal Sun Glory', 'Gloria del Sol Eterno') } },
        { id: 'crimson', skin: 'paladin', stage: 5, ml: 800, dmg: 0.05, red: 0.06, get name() { return L('Crimson Sun Armor', 'Armadura del Sol Carmesí') } },
    ],
    sword: [
        { id: 'squire', ml: 10, dmg: 0.01, red: 0, get name() { return L("Squire's Edge", 'Filo del Escudero') } },
        { id: 'dawnblade', ml: 120, dmg: 0.02, red: 0, get name() { return L('Dawn Blade', 'Hoja del Alba') } },
        { id: 'sunfang', ml: 600, dmg: 0.03, red: 0, get name() { return L('Sunfang', 'Colmillo Solar') } },
    ],
    shield: [
        { id: 'oak', ml: 5, dmg: 0, red: 0.01, get name() { return L('Oak Buckler', 'Broquel de Roble') } },
        { id: 'aegis', ml: 150, dmg: 0, red: 0.02, get name() { return L('Aurora Aegis', 'Égida de la Aurora') } },
        { id: 'bastion', ml: 650, dmg: 0, red: 0.03, get name() { return L('Sacred Bastion', 'Bastión Sagrado') } },
    ],
    wings: [
        { id: 'paladin-wings', ml: 400, dmg: 0.05, red: 0.05, name: 'Wings of Paladin' },
    ],
}
// Andres: por ahora el Inventario es solo armaduras y alas. Espadas y escudos siguen definidos en INV pero no se
// muestran, no se cargan de lo guardado y no dan bono; para volver a ponerlos: INV_GEAR = true.
const INV_GEAR = false
const INV_SLOTS = INV_GEAR ? ['armor', 'sword', 'shield', 'wings'] : ['armor', 'wings']
const invItem = (slot, id) => INV[slot].find((it) => it.id === id) || null
const invOpen = (it) => master.lv >= it.ml
/** Lo equipado: una armadura siempre (la primera es gratis); espada, escudo y alas pueden ir vacíos. */
const inventory = (() => {
    let o = {}
    o = progressStore.load(INV_KEY) || {}
    const eq = {}
    for (const slot of INV_SLOTS) {
        const it = invItem(slot, o[slot])
        eq[slot] = it && invOpen(it) ? it.id : null
    }
    if (!eq.armor) eq.armor = INV.armor[0].id
    return eq
})()
// guarda encima de lo que ya había, así una espada o un escudo guardados quedan para cuando vuelvan (INV_GEAR)
const saveInventory = () => {
    try {
        let old = {}
        old = progressStore.load(INV_KEY) || {}
        progressStore.save(INV_KEY, { ...old, ...inventory })
    } catch (e) { /* nada */ }
}
const equippedArmor = () => invItem('armor', inventory.armor) || INV.armor[0]
const wingsOn = () => Boolean(inventory.wings)
/** Bonos del inventario sumados, con tope. */
function invBonus(inv = inventory) {
    let dmg = 0
    let red = 0
    for (const slot of INV_SLOTS) {
        const it = invItem(slot, inv[slot])
        if (it) { dmg += it.dmg; red += it.red }
    }
    return { dmg: Math.min(INV.cap.dmg, dmg), red: Math.min(INV.cap.red, red) }
}
/** Texto del bono de un ítem: "+2% daño · -3% daño recibido". */
const invBonusText = (b) => [b.dmg ? L(`+${pctOf(b.dmg)}% damage`, `+${pctOf(b.dmg)}% de daño`, `ダメージ+${pctOf(b.dmg)}%`) : '', b.red ? L(`-${pctOf(b.red)}% damage taken`, `-${pctOf(b.red)}% de daño recibido`, `受けるダメージ-${pctOf(b.red)}%`) : ''].filter(Boolean).join(' · ')
// v0.29 (Andres): la Demo usa de verdad lo máximo del Inventario, no el tuyo: Armadura del Sol Carmesí y Wings of
// Paladin, con sus bonos reales (+10% de daño, -11% de daño recibido, dentro del tope) y el +8% de velocidad de las alas
const DEMO_INV = { armor: INV.armor[INV.armor.length - 1].id, wings: INV.wings[INV.wings.length - 1].id }
/** Los bonos cuentan en Nueva partida y AFK (tu Inventario) y en la Demo (DEMO_INV), para el caballero del jugador. */
const invActive = (c) => Boolean(c && c === state.player && state.waves)
const runInv = () => (state.demo ? DEMO_INV : inventory)
const invDmgK = (c) => (invActive(c) ? 1 + invBonus(runInv()).dmg : 1)
const invRed = (c) => (invActive(c) ? invBonus(runInv()).red : 0)
// Vuelo de las Wings of Paladin (sin sprites nuevos): el caballero flota a 0,12 de su tamaño sobre su sombra y
// sube y baja despacio; rodando o al morir baja al piso. También caminás un 8% más rápido.
const FLIGHT = { lift: 0.09, bob: 0.03, hz: 0.5, speed: 0.08 } // Andres: con 0,12 no se notaba, con 0,3 subía demasiado y con 0,18 seguía alto
// vuela siempre que tu caballero tenga alas: en Nueva partida y AFK con las Wings of Paladin, y en la demo desde que
// le salen. El +8% de velocidad es solo de las Wings of Paladin.
const flying = (c) => Boolean(c && c === state.player && !c.dead && lookWings(c.level) > 0)
function flightLift(c, d, now) {
    if (!flying(c) || now < (c.rollUntil || 0)) return 0
    return d * (FLIGHT.lift + FLIGHT.bob * Math.sin((now / 1000) * Math.PI * 2 * FLIGHT.hz))
}
const flightSpeedK = (c) => (invActive(c) && Boolean(runInv().wings) && !c.dead ? 1 + FLIGHT.speed : 1)
// Andres v0.27: la clase por defecto del jugador queda guardada con el progreso (por ahora solo hay Paladín).
// Cuando haya más clases, el lobby y la partida la leen de acá.
const CLASS_KEY = 'titanhorde.class'
const CLASS_IDS = ['paladin']
const playerClass = (() => {
    const saved = progressStore.load(CLASS_KEY)
    let chosen = Boolean(saved && CLASS_IDS.includes(saved.id))
    let id = chosen ? saved.id : CLASS_IDS[0]
    return {
        get id() { return id },
        /** false la primera vez (nunca eligió clase): ahí se abre sola la pantalla de clases. */
        get chosen() { return chosen },
        set(next) {
            if (!CLASS_IDS.includes(next)) return
            id = next
            chosen = true
            progressStore.save(CLASS_KEY, { id })
        },
    }
})()
const knightSkin = () => playerClass.id // un solo look por clase; la etapa sale de la armadura del Inventario
const SHEET = {
    frameW: 84,
    frameH: 78,
    frames: 8,
    feet: 0.81, // dónde quedan los pies dentro del cuadro (de arriba hacia abajo)
    hK: 1.35, // alto del cuadro respecto al tamaño del personaje
    anims: {
        idle: { row: 0, ms: 110, loop: true },
        run: { row: 1, ms: 75, loop: true },
        attack: { row: 2, ms: 50 }, // al disparar una bola (lanza un hechizo)
        ultimate: { row: 3, ms: 70 }, // al lanzar el ultimate (giro)
        hit: { row: 4, ms: 45 },
        die: { row: 5, ms: 110 },
        roll: { row: 6, ms: 50 }, // rodada del pack (8 cuadros en 0,4 s)
        melee: { row: 7, ms: 40 }, // espadazo: tajo de espada de arriba abajo (el rayo de luz sigue con el escudo)
    },
}
Object.assign(SHEET, KNIGHT_SKINS[knightSkin()])
// La armadura mejora con el nivel: 1 la original, 2 acero pulido, 3 blanca y dorada (con alas), 4 dorada (alas grandes)
const ARMOR_STAGES = [1, 5, 15, 30] // nivel desde el que se ve cada etapa
const WINGS_FROM = 15
const stageFor = (level) => ARMOR_STAGES.filter((from) => level >= from).length
const sheetOf = (stage) => `./assets/champions/${SHEET.file}-${stage}.png?v=fk2` // ?v: que el navegador baje la hoja nueva
/** Tamaño de las alas: 0 sin alas, 1 al salir (nivel 15), 1,6 con la armadura dorada y un poco más hasta el 40. */
const wingSize = (level) => (level < WINGS_FROM ? 0 : level < ARMOR_STAGES[3] ? 1 + (level - WINGS_FROM) * 0.02 : 1.4 + (Math.min(level, Combat.MAX_LEVEL) - ARMOR_STAGES[3]) * 0.03)
// En la demo la progresión va comprimida hasta el nivel 10 (ver DEMO); en el juego normal, la de arriba
// Andres: la Demo automática usa siempre la mejor armadura (Armadura del Sol Carmesí), sin importar el nivel ni tu Inventario (y desde v0.29 con su bono, ver DEMO_INV)
const lookStage = (level) => (state.demo ? INV.armor[INV.armor.length - 1].stage : state.practice ? (state.waves ? equippedArmor().stage : DEMO.armor.filter((from) => level >= from).length) : stageFor(level))
const lookWings = (level) => {
    if (!state.practice) return wingSize(level)
    if (!state.demo) return wingsOn() ? lookWingsMax() : 0 // Play: solo con las Wings of Paladin del Inventario
    if (level < DEMO.wingsFrom) return 0
    const k = Math.min(1, (level - DEMO.wingsFrom) / (DEMO.maxLevel - DEMO.wingsFrom))
    return 1 + k * (wingSize(Combat.MAX_LEVEL) - 1) // de alas chicas en el 5 a las del nivel 40 en el máximo
}
const lookWingsMax = () => wingSize(Combat.MAX_LEVEL) // las del nivel máximo (las mismas que en el 10 de la práctica)
const animMs = (name) => SHEET.anims[name].ms * SHEET.frames
/** Ángulo de pantalla (radianes, y hacia abajo) → fila de dirección del pack. */
const dirRow = (angle) => (((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8)

// ================= DOM =================
const $ = (id) => document.getElementById(id)
const screens = {
    mode: $('select-mode'),
    run: $('select-run'), // después de Nueva partida: partida nueva o Nueva partida+
    cls: $('select-class'), // la clase: la primera vez y desde el botón debajo de tu personaje
    level: $('select-level'), // el nivel, después de elegir partida nueva
    afk: $('select-afk'), // después del modo AFK: la pericia del caballero
    map: $('see-map'),
}
const dom = {
    modeButtons: document.querySelectorAll('[data-mode]'),
    cards: $('cards-container'),
    levelDown: $('level-down'),
    levelUp: $('level-up'),
    hero: $('hero-knight'),
    mapTitle: $('title-map'),
    mapStatus: $('map-status'),
    ultimateButton: $('ultimate-button'),
    gearPick: $('gear-pick'),
    gearCards: $('gear-pick-cards'),
    gearBar: $('gear-bar'),
    rollButton: $('roll-button'),
    leaveButton: $('leave-button'),
    options: $('options'),
    optionsButton: $('options-button'),
    skipButton: $('skip-button'),
    matchTimer: $('match-timer'),
    matchHud: $('match-hud'),
    killCount: $('kill-count'),
    runStats: $('run-stats'),
    matchEnd: $('match-end'),
    endTitle: $('match-end-title'),
    endText: $('match-end-text'),
    revive: $('revive'),
    reviveChest: $('revive-chest'),
    reviveHint: $('revive-hint'),
    againButton: $('again-button'),
    menuButton: $('menu-button'),
    canvas: $('map'),
    sprites: $('map-sprites'),
    intro: $('map-intro'), // lienzo del cartel de entrada del mapa, encima de todo
    xpBar: $('xp-bar'),
    xpFill: $('xp-fill'),
    xpText: $('xp-text'),
}
const ctx = dom.canvas.getContext('2d')

// ================= ESTADO =================
const state = {
    player: null,
    enemies: [], // por ahora la arena es solo tuya; acá van a ir los enemigos del modo roguelite
    pressed: new Set(),
    stick: null, // joystick táctil: { x, y, push } mientras apoyás el dedo en el mapa
    rafId: null,
    lastFrame: 0,
    projectiles: [], // bolas en vuelo
    nextProjectileId: 1,
    bursts: [], // ondas del ultimate
    floaters: [], // números de daño que saltan al pegar
    kills: 0,
    xp: 0, // experiencia hacia el próximo nivel (práctica)
    camera: { x: 0, y: 0 },
    frame: 0,
    mapId: 'NEUTRAL', // arena activa: arranca neutra; después, la del campeón que quedó solo arriba en nivel
    mapTransition: null, // { from, to, at } mientras se dibuja el cambio de arena
    demo: null, // modo demo: el caballero juega solo (ver DEMO)
    waves: null, // modo Play: oleadas de enemigos (ver FOE)
    food: [], // comida para juntar y curarse (modo Play)
    loot: [], // piezas del set Excellent tiradas en el piso (modo Play)
    picks: 0, // subidas de nivel con pieza por elegir
    choice: null, // piezas que se ofrecen ahora (la partida queda en pausa)
    pausedMs: 0, // tiempo total en pausa (ver clock)
    match: null, // modo Play: reloj de 20 minutos y mini jefe (ver MATCH)
    over: false, // la partida terminó: se muestra el resultado
}

// ================= UTILIDADES =================
const clamp = (v, min, max) => Math.min(Math.max(v, min), max)

// Las 5 arenas (una por elemento) se dibujan con código (public/arena-art.js), en pixel art, a partir de
// la grilla de cada mapa en terrain.js. Se arman unos cuadros con la lava/agua/etc. en distintas posiciones.
const ARENA_FRAMES = 4
const ARENA_FRAME_MS = 220
const VILLAGE_CROP = 1.6 // el pueblito (520 px de ancho) se ve de a ~325 px, como la pradera, y deja margen para el paseo de la cámara
const MAP_TRANSITION_MS = 900
const arenaFramesCache = {}
const xmasLights = () => XMAS.lights && xmasOn()
function getArenaFrames(mapId = state.mapId) {
    const lights = xmasLights()
    const key = lights ? `${mapId}+xmas` : mapId
    let arenaFrames = arenaFramesCache[key]
    if (!arenaFrames && mapId === 'VILLAGE') {
        // el pueblito del fondo del menú (adelanto de los Pueblos): se dibuja con VillageArt, no sale de una grilla
        arenaFrames = arenaFramesCache[key] = []
        for (let phase = 0; phase < ARENA_FRAMES; phase++) {
            const canvas = document.createElement('canvas')
            canvas.width = VillageArt.W
            canvas.height = VillageArt.H
            VillageArt.draw(canvas.getContext('2d'), phase, { lights })
            arenaFrames.push(canvas)
        }
    }
    if (!arenaFrames) {
        arenaFrames = arenaFramesCache[key] = []
        for (let phase = 0; phase < ARENA_FRAMES; phase++) {
            const art = ArenaArt.render(Terrain.MAPS[mapId].grid, phase, themeOf(mapId), { lights, wrap: Terrain.wraps(mapId) })
            const canvas = document.createElement('canvas')
            canvas.width = art.width
            canvas.height = art.height
            canvas.getContext('2d').putImageData(new ImageData(art.data, art.width, art.height), 0, 0)
            arenaFrames.push(canvas)
        }
    }
    return arenaFrames
}

/**
 * v0.31 (rendimiento): arma los cuadros de una arena en segundo plano (arena-worker.js) y los deja en el mismo
 * arenaFramesCache que usa getArenaFrames. Mientras carga la pantalla de "Conectando al servidor" se preparan
 * Praderas y Abismo; si algo falla (o el navegador no tiene workers), getArenaFrames los arma como siempre.
 */
const arenaPrep = (() => {
    const pending = {}
    return (mapId) => {
        const lights = Boolean(xmasLights())
        const key = lights ? `${mapId}+xmas` : mapId
        if (arenaFramesCache[key]) return Promise.resolve()
        if (pending[key]) return pending[key]
        if (!Terrain.MAPS[mapId] || typeof Worker !== 'function' || typeof ImageData !== 'function') return Promise.resolve()
        pending[key] = new Promise((done) => {
            let w = null
            try { w = new Worker('./arena-worker.js?v=032') } catch (e) { done(); return }
            const frames = []
            let got = 0
            const finish = () => { try { w.terminate() } catch (e) { /* nada */ } delete pending[key]; done() }
            w.onmessage = (e) => {
                const { phase, width, height, data } = e.data
                const canvas = document.createElement('canvas')
                canvas.width = width
                canvas.height = height
                canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0)
                frames[phase] = canvas
                if (++got === ARENA_FRAMES) {
                    if (!arenaFramesCache[key]) arenaFramesCache[key] = frames
                    finish()
                }
            }
            w.onerror = finish
            w.postMessage({ grid: Terrain.MAPS[mapId].grid, theme: themeOf(mapId), lights, wrap: Terrain.wraps(mapId), frames: ARENA_FRAMES })
        })
        return pending[key]
    }
})()

/**
 * v0.31 (rendimiento, Andres: caídas a 20 FPS en el celular): lo que antes se cargaba en medio de la partida (las
 * hojas de las ratas de cada elemento, el murciélago, el slime y el mímico, las de cada etapa de tu armadura, la del
 * Titán y su versión en acero negro) se baja y se decodifica antes, mientras corre la barra de carga. Devuelve una
 * promesa: la barra espera a que termine (con el tope de siempre).
 */
function warmUp() {
    const wait = (img) => !img ? Promise.resolve() : (img.decode ? img.decode().catch(() => {}) : new Promise((ok) => {
        if (img.complete) ok()
        else { img.onload = ok; img.onerror = ok }
    }))
    const imgs = []
    for (const el of Object.keys(AURA_COLORS)) if (el !== 'HOLY') imgs.push(ratSheet(el))
    for (const kind of Object.keys(MONSTER)) imgs.push(monsterSheet(kind))
    const sheets = new Set([TITAN_SHEET])
    for (let st = 0; st <= 5; st++) sheets.add(sheetOf(st))
    if (typeof Image === 'function') for (const src of sheets) {
        const img = new Image()
        img.src = src
        imgs.push(img)
        warmUp.keep.push(img) // que el navegador no la suelte
    }
    const art = Promise.all([arenaPrep('MEADOW'), arenaPrep('DARK')])
    const pics = Promise.all(imgs.map(wait)).then(() => {
        // la copia oscura del Titán y la tuya (con la armadura que tenés puesta y la de la Demo): se arman una vez
        try { titanSheet(); darkSheet(sheetOf(equippedArmor().stage)); darkSheet(sheetOf(INV.armor[INV.armor.length - 1].stage)) } catch (e) { /* se arman al aparecer, como antes */ }
    })
    return Promise.all([art, pics]).catch(() => {})
}
warmUp.keep = []

// Volver al menú (v0.28, Andres): antes de recargar deja una marca de un solo uso para que la pantalla de entrada
// (index.html) vaya directo al lobby, sin el botón "Conectar al servidor" ni la barra
function markToLobby() {
    try { sessionStorage.setItem('titanhorde.toLobby', '1') } catch (_) { /* sin sessionStorage: sale el botón */ }
}
// la página se abrió con ?demo=1 (el link de la Demo)
const demoLink = () => new URLSearchParams(location.search).has('demo')
// volver al menú principal: sin el ?demo=1, si no la Demo arrancaba de nuevo (v0.31: también desde Opciones)
function goToMenu() {
    markToLobby()
    if (demoLink()) location.search = ''
    else location.reload()
}

function showScreen(name) {
    Object.entries(screens).forEach(([key, el]) => el.classList.toggle('is-active', key === name))
    window.scrollTo({ top: 0 })
    // en la partida la pantalla queda fija (sin scroll); en los menús vuelve el scroll
    document.documentElement.classList.toggle('in-game', name === 'map')
    document.body.classList.toggle('in-game', name === 'map')
    menuBackground.refresh() // durante la partida el fondo se queda quieto
    if (name === 'mode') try { menuSizes.lock() } catch (_) { /* todavía no existe al arrancar */ } // medidas fijas en los dos idiomas
}

// ================= ENTIDADES =================
// Posiciones normalizadas (0..1): se ven igual en cualquier tamaño de pantalla
const AURA_COLORS = {
    FIRE: '255, 106, 43',
    WATER: '58, 180, 255',
    NATURE: '95, 224, 107',
    LIGHTNING: '255, 225, 74',
    SHADOW: '178, 107, 255',
    HOLY: '255, 214, 120',
    PLAIN: '150, 120, 96', // rata común
}

/** El anillo dorado del piso aparece recién en el nivel 20, con un destello que se cierra en appearMs. */
const HERO_RING = { fromLevel: 20, appearMs: 900 }

/**
 * Anillo de tu caballero en el piso (diseño propio): brillo dorado que late, un aro principal, un aro de trazos que gira
 * despacio al revés, dos ondas que se abren hacia afuera y una corona de puntas (conos) alrededor del borde que giran
 * y se estiran en ola (Andres: mejor animación y puntas en los bordes). Todo se dibuja aplastado contra el piso. Solo
 * se ve (no hace nada); es tenue para no tapar a las ratas que pasan por encima. s: tamaño en pantalla.
 * t: cuánto apareció (0 recién en el nivel 20, 1 ya completo): crece desde más grande y se aclara.
 * Con "reducir movimiento" queda quieto (sin giro, ondas ni pulso).
 */
const RING = { spikes: 14, turnS: 14, rippleS: 1.8, flat: 0.3, tilt: 0.6 }
const ringStill = (() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    return () => Boolean(mq && mq.matches)
})()
function drawHeroRing(cx, feet, s, time, t = 1, boost = 0) {
    const rgb = AURA_COLORS.HOLY
    const still = ringStill()
    const sec = still ? 0 : time / 1000
    const pulse = still ? 0.6 : 0.5 + 0.5 * Math.sin(time / 380)
    if (t < 1) {
        // destello al aparecer: un óvalo que se abre y se apaga
        ctx.save()
        ctx.strokeStyle = `rgba(${rgb}, ${0.9 * (1 - t)})`
        ctx.lineWidth = Math.max(2, s * 0.05)
        ctx.shadowColor = `rgba(${rgb}, 1)`
        ctx.shadowBlur = s * 0.3
        ctx.beginPath()
        ctx.ellipse(cx, feet, s * (0.6 + 1.2 * t), s * (0.18 + 0.36 * t), 0, 0, Math.PI * 2)
        ctx.stroke()
        ctx.restore()
        s *= 1 + 0.5 * (1 - t)
    }
    s *= 1 + (CURSE.grow - 1) * boost // maldición de la ultimate al máximo: el anillo se agranda y brilla más
    const spin = (sec / RING.turnS) * Math.PI * 2 // giro lento de las puntas (el aro de trazos va al revés)
    const R = s * 0.58 // radio del aro principal (en el piso se ve como un óvalo)
    const lw = Math.max(1.5, s * 0.035)
    ctx.save()
    ctx.globalAlpha = t
    ctx.translate(cx, feet)
    ctx.scale(1, RING.flat)
    ctx.globalCompositeOperation = 'lighter'
    // brillo de fondo que late
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, R * 1.45)
    glow.addColorStop(0, `rgba(${rgb}, ${(0.2 + 0.08 * pulse) * (1 + 1.6 * boost)})`)
    glow.addColorStop(0.7, `rgba(${rgb}, ${(0.08 + 0.04 * pulse) * (1 + 1.6 * boost)})`)
    glow.addColorStop(1, `rgba(${rgb}, 0)`)
    ctx.fillStyle = glow
    ctx.beginPath()
    ctx.arc(0, 0, R * 1.45, 0, Math.PI * 2)
    ctx.fill()
    // ondas que nacen en el aro y se abren apagándose
    if (!still) {
        for (let i = 0; i < 2; i++) {
            const p = (sec / RING.rippleS + i / 2) % 1
            ctx.strokeStyle = `rgba(${rgb}, ${0.4 * (1 - p) ** 2})`
            ctx.lineWidth = lw * (1.4 - p) / RING.flat * 0.5
            ctx.beginPath()
            ctx.arc(0, 0, R * (0.75 + 0.6 * p), 0, Math.PI * 2)
            ctx.stroke()
        }
    }
    // aro de trazos por dentro, girando al revés
    ctx.save()
    ctx.rotate(-spin * 1.6)
    ctx.setLineDash([R * 0.16, R * 0.1])
    ctx.strokeStyle = `rgba(${rgb}, ${0.35 + 0.2 * pulse})`
    ctx.lineWidth = lw * 0.9 / RING.flat * 0.5
    ctx.beginPath()
    ctx.arc(0, 0, R * 0.8, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()
    ctx.restore()
    // aro principal (sin aplastar el trazo, así el grosor queda parejo), con brillo
    ctx.save()
    ctx.globalAlpha = t
    ctx.strokeStyle = `rgba(${rgb}, ${Math.min(1, 0.5 + 0.3 * pulse + 0.4 * boost)})`
    ctx.lineWidth = lw * 0.8 * (1 + 0.6 * boost)
    ctx.shadowColor = `rgba(${rgb}, 0.9)`
    ctx.shadowBlur = s * (0.12 + 0.08 * pulse) * (1 + boost)
    ctx.beginPath()
    ctx.ellipse(cx, feet, R * (1 + 0.04 * pulse), R * RING.flat * (1 + 0.04 * pulse), 0, 0, Math.PI * 2)
    ctx.stroke()
    // corona de puntas: conos que salen del borde hacia afuera, giran despacio y se estiran en ola (largos y cortos
    // alternados). Se apoyan en el óvalo pero apuntan menos aplastados (tilt), así se ven también adelante y atrás.
    ctx.shadowBlur = 0
    ctx.globalCompositeOperation = 'lighter'
    const n = RING.spikes
    for (let i = 0; i < n; i++) {
        const a = spin + (i / n) * Math.PI * 2
        const wave = still ? 0.5 : 0.5 + 0.5 * Math.sin(sec * 3 - i * 0.9)
        const len = R * (i % 2 ? 0.2 : 0.34) * (0.7 + 0.6 * wave)
        const half = (Math.PI / n) * (i % 2 ? 0.38 : 0.5)
        const at = (ang, r) => [cx + Math.cos(ang) * r, feet + Math.sin(ang) * r * RING.flat]
        const [x0, y0] = at(a - half, R * 0.97)
        const [x1, y1] = at(a + half, R * 0.97)
        const [bx, by] = at(a, R * 0.97)
        const tx = bx + Math.cos(a) * len
        const ty = by + Math.sin(a) * len * RING.tilt
        if (quality.low) ctx.fillStyle = `rgba(${rgb}, ${0.3 + 0.15 * wave})` // v0.33: calidad baja, color parejo
        else {
            const g = ctx.createLinearGradient(bx, by, tx, ty)
            g.addColorStop(0, `rgba(255, 240, 200, ${0.45 + 0.25 * wave})`)
            g.addColorStop(0.5, `rgba(${rgb}, ${0.4 + 0.2 * wave})`)
            g.addColorStop(1, `rgba(${rgb}, 0.05)`)
            ctx.fillStyle = g
        }
        ctx.beginPath()
        ctx.moveTo(x0, y0)
        ctx.lineTo(tx, ty)
        ctx.lineTo(x1, y1)
        ctx.closePath()
        ctx.fill()
    }
    ctx.restore()
}

/** Fuerza del aura: 0 en nivel 1, 1 en nivel 2 y crece parejo hasta 2,9 en el nivel 40 (el máximo). */
const auraScale = (level) => (level < 2 ? 0 : 1 + (Math.min(level, Combat.MAX_LEVEL) - 2) * 0.05)

/**
 * Aura de energía que envuelve al campeón: llamas que suben desde los pies y titilan.
 * Se dibuja con formas al vuelo (no usa imágenes). k = auraScale(nivel). g2: en qué canvas (por defecto, el mapa).
 */
function drawEnergyAura(cx, feet, d, k, rgb, t, seed, g2 = ctx) {
    const w = d * (0.24 + 0.05 * (k - 1)) // medio ancho: apenas más que el cuerpo en nivel 2
    const h = d * (0.8 + 0.14 * (k - 1)) // alto desde los pies
    const cy = feet - h * 0.42
    const ry = h * 0.5
    const shape = (scale, phase) => {
        g2.beginPath()
        const n = quality.low ? 24 : 48 // v0.33: con la calidad baja, la mitad de puntos (se ve casi igual)
        for (let i = 0; i <= n; i++) {
            const a = (i / n) * Math.PI * 2
            const up = Math.max(0, -Math.sin(a)) // 1 arriba, 0 en los costados y abajo
            // borde que titila + lenguas de fuego que suben por arriba
            const flicker = 1 + 0.07 * Math.sin(a * 6 + t * 9 + seed + phase) + 0.05 * Math.sin(a * 11 - t * 14 + seed)
            const tongues = up ** 2 * (0.32 + 0.22 * Math.sin(a * 8 + t * 11 + seed * 2 + phase))
            const x = cx + Math.cos(a) * w * scale * flicker * (1 - 0.25 * up)
            const y = cy + Math.sin(a) * ry * scale * (Math.sin(a) > 0 ? 0.85 : flicker + tongues)
            if (i) g2.lineTo(x, y)
            else g2.moveTo(x, y)
        }
        g2.closePath()
    }
    const top = cy - ry * 1.6
    g2.save()
    g2.globalCompositeOperation = 'lighter'
    // capa exterior del color del elemento
    let g = g2.createLinearGradient(0, feet, 0, top)
    g.addColorStop(0, `rgba(${rgb}, 0.55)`)
    g.addColorStop(0.6, `rgba(${rgb}, 0.3)`)
    g.addColorStop(1, `rgba(${rgb}, 0)`)
    g2.fillStyle = g
    shape(1, 0)
    g2.fill()
    // núcleo más claro
    g = g2.createLinearGradient(0, feet, 0, top)
    g.addColorStop(0, 'rgba(255, 255, 255, 0.35)')
    g.addColorStop(0.5, `rgba(${rgb}, 0.25)`)
    g.addColorStop(1, `rgba(${rgb}, 0)`)
    g2.fillStyle = g
    shape(0.68, 2)
    g2.fill()
    // chispas que suben
    const sparks = 2 + Math.round(k)
    for (let i = 0; i < sparks; i++) {
        const life = (t * 0.9 + i / sparks + seed) % 1
        const sx = cx + Math.sin(i * 2.4 + seed + t * 3) * w * 0.8
        const sy = feet - life * h * 1.15
        g2.fillStyle = `rgba(${rgb}, ${0.8 * (1 - life)})`
        g2.beginPath()
        g2.arc(sx, sy, Math.max(1.2, d * 0.018), 0, Math.PI * 2)
        g2.fill()
    }
    g2.restore()
}

// Las alas se dibujan en pixel art, con el mismo tamaño de píxel que la hoja del caballero
// (un cuadro de 78 px de alto mide 1,35 d): se arman en una grilla chica y se agrandan sin suavizar.
// Cada cuadro del aleteo (24 pasos, uno cada 1/12 s) queda guardado, así no se recalcula en cada frame;
// se arma como mucho uno nuevo por frame, y mientras tanto se usa el más cercano que ya esté listo.
const WING_UNIT = 78 / 1.35 // d medido en píxeles del sprite
const WING_STEPS = 24
const WING_FPS = 12
let wingBuiltAt = -1
// Colores de las alas según la armadura (se elige en el menú):
// paladín: plumas azul noche que van hacia violeta, borde de bronce (las de siempre);
// clásica: plumas carmesí oscuro que van hacia rojo vino, borde y hueso de acero plateado, para combinar con el acero.
const WING_PALETTES = {
    paladin: { fill: [[12, 12, 28], [20, 20, 46], [30, 28, 66], [42, 38, 90], [56, 48, 112]], edge: [[226, 150, 72], [176, 104, 46]], outline: [8, 6, 16], gap: [10, 8, 22], boneDark: [14, 10, 22], bone: [[170, 102, 46], [132, 76, 34]] },
    classic: { fill: [[28, 6, 10], [46, 10, 16], [68, 14, 22], [92, 20, 30], [118, 28, 38]], edge: [[214, 220, 230], [150, 158, 172]], outline: [12, 5, 7], gap: [20, 6, 10], boneDark: [18, 10, 12], bone: [[186, 192, 204], [128, 134, 148]] },
}
let WING_COLORS = WING_PALETTES.paladin // las alas son las del paladín (Wings of Paladin), con cualquier armadura
let WING_FILL = WING_COLORS.fill
const wingCache = new Map()

function wingSprite(size, step) {
    const key = `${size.toFixed(2)}|${step}`
    if (wingCache.has(key)) return wingCache.get(key)
    if (wingCache.size > 160) wingCache.clear()
    const d = WING_UNIT
    const L = d * 0.62 * size
    const phase = (step / WING_STEPS) * Math.PI * 2
    const flap = Math.sin(phase) * 0.09
    const bright = Math.sin(phase * 2) > 0 // el borde late suave entre dos rojos
    const curve = (p0, p1, p2, out) => {
        for (let i = 0; i <= 10; i++) {
            const t = i / 10
            const u = 1 - t
            out.push([u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]])
        }
    }
    const feathers = [] // { pts, root, tip }, de arriba (cerca del hombro) hacia abajo
    const bones = []
    for (const side of [-1, 1]) {
        const cos = Math.cos(-flap)
        const sin = Math.sin(-flap)
        const T = ([x, y]) => [side * (d * 0.06 + x * cos - y * sin), x * sin + y * cos]
        const wx = Math.cos(-0.72) * L * 0.48
        const wy = Math.sin(-0.72) * L * 0.48
        for (let i = 0; i < 7; i++) {
            const k = i / 6 // 0 cerca del hombro, 1 en la muñeca
            const rx = wx * (0.15 + 0.85 * k)
            const ry = wy * (0.15 + 0.85 * k)
            const ang = 0.55 - k * 1.55 + flap * (1 - k)
            const len = L * (0.42 + 0.58 * k) * (i % 2 ? 0.9 : 1)
            const half = Math.max(len * 0.11, 1.6)
            const ca = Math.cos(ang)
            const sa = Math.sin(ang)
            const pts = []
            curve([rx - sa * half, ry + ca * half], [rx + ca * len * 0.55 - sa * half * 1.4, ry + sa * len * 0.55 + ca * half * 1.4], [rx + ca * len, ry + sa * len], pts)
            curve([rx + ca * len, ry + sa * len], [rx + ca * len * 0.5 + sa * half * 0.6, ry + sa * len * 0.5 - ca * half * 0.6], [rx + sa * half, ry - ca * half], pts)
            feathers.push({ pts: pts.map(T), root: T([rx, ry]), tip: T([rx + ca * len, ry + sa * len]), order: i })
        }
        bones.push([T([0, 0]), T([wx, wy]), T([wx + Math.cos(-1.25) * L * 0.34, wy + Math.sin(-1.25) * L * 0.34])])
    }
    feathers.sort((a, b) => b.order - a.order) // las del hombro quedan arriba
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const pt of [...feathers.flatMap((f) => f.pts), ...bones.flat()]) {
        minX = Math.min(minX, pt[0]); minY = Math.min(minY, pt[1])
        maxX = Math.max(maxX, pt[0]); maxY = Math.max(maxY, pt[1])
    }
    const ox = Math.floor(minX) - 2
    const oy = Math.floor(minY) - 2
    const w = Math.ceil(maxX) - ox + 3
    const h = Math.ceil(maxY) - oy + 3
    const inside = (pts, x, y) => {
        let hit = false
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
            const [xi, yi] = pts[i]
            const [xj, yj] = pts[j]
            if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit
        }
        return hit
    }
    // qué pluma (la de más arriba) cubre cada píxel. v0.33: por filas (los cruces de cada fila con el borde de la pluma)
    // y no píxel por píxel contra cada pluma: el mismo resultado, unas 10 veces más rápido (al empezar una partida se
    // armaban las 24 poses del aleteo y el celular se trababa un par de segundos)
    const label = new Int16Array(w * h).fill(-1)
    const xs = []
    for (let f = 0; f < feathers.length; f++) { // en orden: la de más arriba (la última) pisa a las de abajo
        const pts = feathers[f].pts
        let y0 = Infinity, y1 = -Infinity
        for (const pt of pts) { y0 = Math.min(y0, pt[1]); y1 = Math.max(y1, pt[1]) }
        const r0 = Math.max(0, Math.floor(y0 - oy - 0.5))
        const r1 = Math.min(h - 1, Math.ceil(y1 - oy - 0.5))
        for (let py = r0; py <= r1; py++) {
            const y = py + oy + 0.5
            xs.length = 0
            for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
                const [xi, yi] = pts[i]
                const [xj, yj] = pts[j]
                if (yi > y !== yj > y) xs.push(((xj - xi) * (y - yi)) / (yj - yi) + xi)
            }
            if (!xs.length) continue
            xs.sort((a, b) => a - b)
            // adentro si la cantidad de cruces a la derecha del centro del píxel (x < cruce) es impar
            let k = 0 // cruces <= x
            const p0 = Math.max(0, Math.floor(xs[0] - ox - 0.5))
            const p1 = Math.min(w - 1, Math.ceil(xs[xs.length - 1] - ox - 0.5))
            for (let px = p0; px <= p1; px++) {
                const x = px + ox + 0.5
                while (k < xs.length && xs[k] <= x) k++
                if ((xs.length - k) & 1) label[py * w + px] = f
            }
        }
    }
    const data = new Uint8ClampedArray(w * h * 4)
    const put = (px, py, [r, g, b], a = 255) => {
        if (px < 0 || py < 0 || px >= w || py >= h) return
        const o = (py * w + px) * 4
        data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = a
    }
    const edge = WING_COLORS.edge[bright ? 0 : 1]
    for (let py = 0; py < h; py++) {
        for (let px = 0; px < w; px++) {
            const f = label[py * w + px]
            if (f < 0) continue
            const nr = px + 1 < w ? label[py * w + px + 1] : -1
            const nl = px > 0 ? label[py * w + px - 1] : -1
            const nd = py + 1 < h ? label[(py + 1) * w + px] : -1
            const nu = py > 0 ? label[(py - 1) * w + px] : -1
            // contorno de afuera: rojo donde le da la luz (arriba), casi negro en el resto, como el sprite
            if (nu === -1) { put(px, py, edge); continue }
            if (nr === -1 || nl === -1 || nd === -1) { put(px, py, WING_COLORS.outline); continue }
            if (nr !== f || nl !== f || nd !== f || nu !== f) { put(px, py, WING_COLORS.gap); continue } // separación entre plumas
            const { root, tip } = feathers[f]
            const vx = tip[0] - root[0]
            const vy = tip[1] - root[1]
            const along = ((px + ox + 0.5 - root[0]) * vx + (py + oy + 0.5 - root[1]) * vy) / (vx * vx + vy * vy)
            put(px, py, WING_FILL[Math.max(0, Math.min(WING_FILL.length - 1, Math.floor(along * WING_FILL.length)))])
        }
    }
    // hueso del ala y púa de la muñeca: 2 píxeles oscuros con una línea roja encima
    const line = ([x0, y0], [x1, y1], fn) => {
        const steps = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)))
        for (let i = 0; i <= steps; i++) fn(Math.floor(x0 + ((x1 - x0) * i) / steps) - ox, Math.floor(y0 + ((y1 - y0) * i) / steps) - oy)
    }
    for (const [a, b, c] of bones) {
        for (const [p, q] of [[a, b], [b, c]]) line(p, q, (x, y) => { put(x, y, WING_COLORS.boneDark); put(x + 1, y, WING_COLORS.boneDark); put(x, y + 1, WING_COLORS.boneDark) })
        for (const [p, q] of [[a, b], [b, c]]) line(p, q, (x, y) => put(x, y, WING_COLORS.bone[bright ? 0 : 1]))
    }
    let canvas = null
    if (typeof document !== 'undefined' && typeof ImageData !== 'undefined') {
        canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        canvas.getContext('2d')?.putImageData?.(new ImageData(data, w, h), 0, 0)
    }
    const sprite = { canvas, ox, oy, w, h, data }
    wingCache.set(key, sprite)
    return sprite
}

/** Alas propias, oscuras y en punta, que salen por detrás de los hombros. sy: altura de los hombros. */
// Prueba: las alas giran con el caballero. De frente o de espaldas se ven abiertas; de perfil se angostan
// (la del otro lado queda escondida) y se corren hacia la espalda. Para volver a como estaba: WING_TURN = false.
const WING_TURN = true
const WING_SIDE_NARROW = 0.2 // de perfil quedan al 80% del ancho (al 50% se veían demasiado finas)
// v0.24 (Andres: "que se muevan y estén en la espalda del personaje"): de espaldas a la cámara (mirando hacia arriba)
// las alas se dibujan delante del cuerpo, pegadas a la espalda; y el aleteo va con el vuelo: bajan cuando el caballero sube.
// Para volver a como estaba en la v0.23 (siempre detrás, sin sincronizar): WING_BACK = false.
const WING_BACK = true
const wingsInFront = (dir) => WING_BACK && Math.sin((dir * Math.PI) / 4) < -0.3 // filas NO, N y NE: se le ve la espalda
function drawWings(c, cx, sy, d, size, t, dir = 2) {
    if (!size) return
    const step = (Math.floor(t * WING_FPS) + (WING_BACK ? WING_STEPS / 2 : 0)) % WING_STEPS // medio aleteo corrido: abajo cuando el cuerpo está arriba
    const key = (n) => `${size.toFixed(2)}|${n}`
    let sprite = wingCache.get(key(step))
    if (!sprite) {
        const now = performance.now()
        if (now - wingBuiltAt > 12) { // uno nuevo por frame
            wingBuiltAt = now
            sprite = wingSprite(size, step)
        } else {
            for (let k = 1; k < WING_STEPS && !sprite; k++) sprite = wingCache.get(key((step - k + WING_STEPS) % WING_STEPS))
            if (!sprite) return
        }
    }
    if (!sprite.canvas) return
    const px = d / WING_UNIT // tamaño en pantalla de un píxel del sprite
    const smooth = c.imageSmoothingEnabled
    c.imageSmoothingEnabled = false
    const hx = WING_TURN ? Math.cos((dir * Math.PI) / 4) : 0 // 1 mirando a la derecha, -1 a la izquierda, 0 de frente
    if (Math.abs(hx) > 0.01) {
        c.save()
        c.translate(cx - hx * d * 0.07, sy) // hacia la espalda
        c.scale(1 - WING_SIDE_NARROW * Math.abs(hx), 1) // de perfil, un poco más angostas
        c.drawImage(sprite.canvas, Math.round(sprite.ox * px), Math.round(sprite.oy * px), Math.round(sprite.w * px), Math.round(sprite.h * px))
        c.restore()
    } else {
        c.drawImage(sprite.canvas, Math.round(cx + sprite.ox * px), Math.round(sy + sprite.oy * px), Math.round(sprite.w * px), Math.round(sprite.h * px))
    }
    c.imageSmoothingEnabled = smooth
}

/** Alas delante del cuerpo (de espaldas): van en un canvas chico dentro del sprite del DOM, entre el caballero y su cartel. */
function drawWingsFront(owner, before, k, cx, sy, d, size, t, dir, { alpha = 1, blend = '' } = {}) {
    let el = owner.wingEl
    if (!el) {
        el = owner.wingEl = document.createElement('canvas')
        el.className = 'map-wings'
    }
    const parent = before ? before.parentNode : owner.el
    if (el.parentNode !== parent || el.nextSibling !== before) parent.insertBefore(el, before || null)
    if (!size || !wingsInFront(dir)) {
        if (!el.hidden) el.hidden = true
        return false
    }
    const span = Math.max(1, size)
    const W = Math.ceil(d * 3 * span)
    const H = Math.ceil(d * 2 * span)
    const left = Math.round(cx - W / 2)
    const top = Math.round(sy - H * 0.6)
    // v0.33: el dibujo queda fijo dentro de su lienzo (corrido a píxeles enteros) y solo se rehace cuando cambia el
    // aleteo, el tamaño o la dirección: el resto de los cuadros solo se mueve el lienzo (antes, se redibujaba siempre)
    const rx = Math.round(cx - left)
    const ry = Math.round(sy - top)
    const step = (Math.floor(t * WING_FPS) + (WING_BACK ? WING_STEPS / 2 : 0)) % WING_STEPS
    const key = `${W}|${H}|${rx}|${ry}|${step}|${size}|${dir}|${Math.round(d * 10)}|${alpha}`
    if (el._key !== key || el.width !== W || el.height !== H) {
        if (el.width !== W) el.width = W
        if (el.height !== H) el.height = H
        const g = el.getContext('2d')
        if (!g) return false
        g.setTransform(1, 0, 0, 1, 0, 0)
        g.clearRect(0, 0, W, H)
        g.globalAlpha = alpha
        drawWings(g, rx, ry, d, size, t, dir)
        el._key = key
    }
    if (el.hidden) el.hidden = false
    setCss(el, 'width', `${W * k}px`)
    setCss(el, 'height', `${H * k}px`)
    setCss(el, 'transform', `translate(${left * k}px, ${top * k}px)`)
    setCss(el, 'mixBlendMode', blend)
    return true
}

// Experiencia: eliminar a un rival da 2 puntos; un nivel cada 2 puntos (igual que el servidor)
const XP = { kill: 2 }
const levelFromXp = (xp) => Combat.clampLevel(1 + Math.floor(xp / XP.kill))

class Champion {
    constructor(name, { id = null, label = name, x, y, level = 1 } = {}) {
        if (x === undefined || y === undefined) ({ x, y } = Terrain.randomSpot(SIZE))
        this.id = id
        this.name = name
        this.label = label
        this.level = level
        this.element = KNIGHT.element
        this.stage = lookStage(level)
        this.sheet = sheetOf(this.stage)
        this.scale = 1 // solo afecta al dibujo, no a la colisión
        this.dir = 2 // mirando hacia abajo (fila S)
        this.face = Math.PI / 2 // ángulo hacia donde miró por última vez (para el disparo en Play)
        this.movingUntil = 0
        this.attackAt = -1e9 // cuándo disparó, lanzó el ultimate o recibió un golpe (para animar)
        this.castAt = -1e9
        this.swingAt = -1e9 // último espadazo
        this.hitAt = -1e9
        this.deadSince = null
        this.lastX = null
        this.lastY = null
        this.size = SIZE
        this.x = x
        this.y = y
        this.vx = 0
        this.vy = 0
        this.xp = 0
        this.maxHp = Combat.maxHp(level)
        this.hp = this.maxHp
        this.dead = false
        this.respawnAt = 0
        this.shieldUntil = 0
        this.nextShotAt = 0
        this.nextUltimateAt = 0
        this.seed = Math.random() * 10 // para que las auras no titilen todas iguales
        this.el = null
    }

    /** Avanza sin pisar la lava; devuelve false si quedó trabado. */
    move(dt) {
        const nx = clampX(this.x + this.vx * dt, this.size)
        const ny = clampY(this.y + this.vy * dt, this.size)
        const next = Terrain.slide(this.x, this.y, nx, ny, this.size)
        const moved = next.x !== this.x || next.y !== this.y
        this.x = next.x
        this.y = next.y
        return moved || (this.vx === 0 && this.vy === 0)
    }

    // Sombra y aura van en el canvas (debajo); el caballero (hoja de sprites) va en el DOM, encima
    /** Qué animación toca ahora y en qué cuadro va. */
    pose(now) {
        // hacia dónde mira: hacia donde se mueve
        if (this.lastX !== null) {
            const dx = this.x - this.lastX
            const dy = this.y - this.lastY
            if (Math.hypot(dx, dy) > 0.0004) {
                this.dir = dirRow(Math.atan2(dy, dx))
                this.movingUntil = now + 120
            }
        }
        this.lastX = this.x
        this.lastY = this.y
        const since = (t) => now - t
        let name
        let t0 = 0
        if (this.dead) {
            if (this.deadSince === null) this.deadSince = now
            if (since(this.deadSince) > animMs('die') + 400) return null // ya cayó: no se dibuja más
            name = 'die'
            t0 = this.deadSince
        } else if (now < (this.rollUntil || 0)) {
            // rodando: la animación de rodada del pack, hacia donde se tira
            this.dir = dirRow(this.rollAngle || 0)
            const n = Math.floor((now - (this.rollUntil - ROLL.ms)) / (ROLL.ms / SHEET.frames))
            return { row: SHEET.anims.roll.row * 8 + this.dir, frame: clamp(n, 0, SHEET.frames - 1) }
        } else if (since(this.castAt) < animMs('ultimate')) {
            name = 'ultimate'
            t0 = this.castAt
        } else if (since(this.hitAt) < animMs('hit')) {
            name = 'hit'
            t0 = this.hitAt
        } else if (since(this.swingAt) < animMs('melee') && !(this.attackAt > this.swingAt && since(this.attackAt) < animMs('attack'))) {
            name = 'melee' // espadazo (si justo después tiró el rayo de luz, se ve el rayo)
            t0 = this.swingAt
        } else if (since(this.attackAt) < animMs('attack')) {
            name = 'attack'
            t0 = this.attackAt
        } else {
            name = now < this.movingUntil ? 'run' : 'idle'
        }
        if (!this.dead) this.deadSince = null
        const anim = SHEET.anims[name]
        const n = Math.floor(since(t0) / anim.ms)
        const frame = anim.loop ? (n + Math.floor(this.seed * 3)) % SHEET.frames : Math.min(n, SHEET.frames - 1)
        return { row: anim.row * 8 + this.dir, frame }
    }

    /** Dispara o tira el ultimate mirando hacia el ángulo dado. */
    act(kind, now, angle) {
        if (angle !== undefined && angle !== null) this.dir = dirRow(angle)
        if (kind === 'ultimate') this.castAt = now
        else if (kind === 'melee') this.swingAt = now
        else this.attackAt = now
    }

    draw(color, view) {
        if (this.dead && this.deadSince === null && !this.el?.isConnected) return // ya no estaba en pantalla
        const pose = this.pose(view.time)
        if (!pose) return // eliminado: no se dibuja hasta reaparecer (su sprite se quita solo)
        const s = this.size * view.world
        const vs = this.scale * SPRITE_ZOOM // tamaño dibujado, relativo a la caja de colisión
        const px = this.x * view.world - view.camX
        const py = this.y * view.world - view.camY
        const cx = px + s / 2
        const feet = py + s * 0.95
        // con las Wings of Paladin vuela: flota un poco sobre su sombra, subiendo y bajando despacio
        const lift = this === state.player ? flightLift(this, s * vs, view.time) : 0

        // alas detrás del caballero (los hombros quedan a media altura del cuadro de la hoja)
        // (de espaldas van delante del cuerpo: las dibuja drawWingsFront más abajo, dentro del sprite)
        const wingY = feet - lift - s * vs * 1.35 * 0.43
        if (!this.dead && !wingsInFront(this.dir)) drawWings(ctx, cx, wingY, s * vs, lookWings(this.level), view.time / 1000, this.dir)

        // tu caballero: un anillo de luz dorada en el piso, como el de las ratas pero sin el rojo de peligro
        // (Andres: cuando vuela, el anillo y el aura suben con él, a la altura de sus pies; en el piso queda la sombra)
        // aparece en el nivel 20 (15 en la prueba) con su destello; si la partida ya empieza arriba del 20 (las demos), está desde el principio
        if (this === state.player) {
            const from = state.trial ? TRIAL.ringLevel : HERO_RING.fromLevel // en la prueba sale en el 15, de regalo
            if (this.level < from) this.ringAt = null
            else if (this.ringAt == null) this.ringAt = this.ringSeenLow ? view.time : -Infinity
            if (this.level < from) this.ringSeenLow = true
            const boost = Math.max(curseGlow(this, view.time), godGlow()) // con la maldición activa el anillo está aunque todavía no sea nivel 20; Nivel Dios: brilla más
            if (!this.dead && (this.ringAt != null || boost > 0)) drawHeroRing(cx, feet - lift, s, view.time, this.ringAt != null ? clamp((view.time - this.ringAt) / HERO_RING.appearMs, 0, 1) : 1, boost)
        }

        // en Play el caballero no tiene aura de llamas; en la demo, según el nivel
        const aura = this.dead || (state.waves && !state.demo && this === state.player) ? 0 : auraScale(state.demo ? Math.min(this.level, DEMO.lookLevel) : this.level) * (this === state.player ? 1 + godGlow() : 1) // Nivel Dios: más grande
        if (aura) drawEnergyAura(cx, feet - lift, s * vs, aura, AURA_COLORS[this.element], view.time / 1000, this.seed)

        // rodando: estela de polvo en cuadraditos detrás de los pies
        if (!this.dead && view.time < (this.rollUntil || 0)) {
            const t = clamp(1 - (this.rollUntil - view.time) / ROLL.ms, 0, 1)
            const ax = Math.cos(this.rollAngle || 0)
            const ay = Math.sin(this.rollAngle || 0)
            for (let i = 1; i <= 6; i++) {
                const back = i * s * 0.3 * (0.4 + t)
                const r = Math.round(s * (0.05 + 0.025 * i) * (0.7 + t * 0.6))
                const wob = Math.sin(i * 2.1 + this.seed) * s * 0.12
                ctx.fillStyle = `rgba(214, 196, 164, ${(1 - i / 7) * (1 - t * 0.7) * 0.55})`
                ctx.fillRect(Math.round(cx - ax * back - ay * wob - r / 2), Math.round(feet - ay * back + ax * wob - r / 2 - i * s * 0.02), r, r)
            }
        }

        // Andres: la sombra redonda solo cuando vuela (queda en el piso, un poco más chica y clara)
        if (lift > 0) {
            ctx.fillStyle = 'rgba(0,0,0,0.25)'
            ctx.beginPath()
            ctx.ellipse(cx, feet, s * 0.3, s * 0.07, 0, 0, Math.PI * 2)
            ctx.fill()
        }

        // caballero animado (hoja de sprites) y nombre, en el DOM encima del canvas
        if (!this.el) {
            this.el = document.createElement('div')
            this.el.className = 'map-sprite'
            const img = document.createElement('div')
            img.className = 'map-knight'
            img.style.backgroundImage = `url(${this.sheet})`
            const tag = document.createElement('div')
            tag.className = 'map-tag'
            const label = document.createElement('span')
            label.className = 'tag-label'
            // Andres: que se distingan las tres barras y que la vida se lea en números.
            // Vida: la más alta, verde, con "actual/máxima" encima. Debajo, en una fila y más finitas,
            // 🌀 rodada (dorada, a la izquierda) y ⚡ ultimate (violeta, celeste brillante cuando está lista, a la derecha).
            const bar = document.createElement('div')
            bar.className = 'hp-bar'
            const hpText = document.createElement('span')
            hpText.className = 'hp-text'
            bar.append(document.createElement('div'), hpText)
            const skills = document.createElement('div')
            skills.className = 'skill-bars'
            const skill = (cls, icon) => {
                const el = document.createElement('div')
                el.className = `skill-bar ${cls}`
                const ic = document.createElement('span')
                ic.className = 'skill-icon'
                ic.textContent = icon
                const track = document.createElement('div')
                track.className = 'skill-track'
                track.appendChild(document.createElement('div'))
                el.append(ic, track)
                return el
            }
            skills.append(skill('roll-bar', '🌀'), skill('ult-bar', '⚡')) // Andres: rodada a la izquierda, ultimate a la derecha
            tag.append(label, bar, skills)
            this.el.append(img, tag)
        }
        if (!this.el.isConnected) dom.sprites.appendChild(this.el)
        this.el._frame = view.frame // v0.33: propiedad de JS (un atributo obligaba a recalcular estilos en cada cuadro)
        const d = s * vs // tamaño de referencia del personaje
        const k = view.cssScale
        const img = this.el.firstChild
        // la armadura cambia de etapa al subir de nivel
        const stage = lookStage(this.level)
        if (stage !== this.stage) {
            this.stage = stage
            this.sheet = sheetOf(stage)
            img.style.backgroundImage = `url(${this.sheet})`
        }
        // brillo de la armadura y, si una rata especial te mordió, el color de su efecto (hielo, fuego…)
        let glow = [knightGlow(stage), this === state.player ? hexFilter(this, view.time) : ''].filter(Boolean).join(' ')
        // v0.33: con la calidad baja (celular que no da) sin el brillo difuminado alrededor, como en el lienzo
        if (quality.low) glow = glow.replace(/drop-shadow\([^()]*(\([^()]*\)[^()]*)*\)/g, '').trim()
        setCss(img, 'filter', glow)
        // el cuadro de la hoja se escala para que el caballero mida lo mismo que los campeones de antes,
        // con los pies apoyados en el suelo y centrado
        const h = d * SHEET.hK
        const w = h * (SHEET.frameW / SHEET.frameH)
        const z = h / SHEET.frameH // escala de la hoja
        setCss(img, 'width', `${w * k}px`)
        setCss(img, 'height', `${h * k}px`)
        setCss(img, 'backgroundSize', `${SHEET.frameW * SHEET.frames * z * k}px auto`)
        setCss(img, 'backgroundPosition', `${-pose.frame * SHEET.frameW * z * k}px ${-pose.row * SHEET.frameH * z * k}px`)
        setCss(img, 'transform', `translate(${(cx - w / 2) * k}px, ${(py + s * 0.95 - lift - h * SHEET.feet) * k}px)`)
        // parpadea mientras tiene el escudo de reaparición
        const rolling = view.time < (this.rollUntil || 0)
        const shielded = !rolling && (this.shielded ?? view.time < this.shieldUntil) && Math.floor(view.time / 120) % 2 === 0
        setCss(img, 'opacity', shielded ? '0.4' : '1')
        const tag = this.el.lastChild
        drawWingsFront(this, tag, k, cx, wingY + d * 0.04, d, this.dead ? 0 : lookWings(this.level), view.time / 1000, this.dir, { alpha: shielded ? 0.4 : 1 })
        if (tag.hidden !== this.dead) tag.hidden = this.dead
        const [label, bar, skills] = tag.children
        const [rollBar, ult] = skills.children
        // arriba el nombre (tu nickname) y abajo, más chico, la clase y el nivel
        const name = this === state.player ? NICK || this.label : this.label
        const sub = this === state.player ? `${L('Paladin', 'Paladín')} Lv. ${this.level}` : `Lv. ${this.level}`
        if (label.dataset.text !== `${name}|${sub}`) {
            label.dataset.text = `${name}|${sub}`
            label.replaceChildren(
                Object.assign(document.createElement('span'), { className: 'tag-name', textContent: name }),
                Object.assign(document.createElement('span'), { className: 'tag-sub', textContent: sub }),
            )
        }
        setCss(label, 'color', color)
        setCss(tag, 'fontSize', `${Math.max(8, s * SPRITE_ZOOM * 0.11) * k}px`)
        // barra de vida debajo del nombre: verde, amarilla bajo la mitad, roja bajo un cuarto
        const ratio = clamp(this.hp / this.maxHp, 0, 1)
        setFill(bar.firstChild, ratio)
        // la del caballero se queda roja mientras dura la zona de poca vida (los 4 s mínimos de LOW_HP), así la barra,
        // la música de Crisis y el borde rojo cambian siempre juntos
        const low = this === state.player && state.lowHp ? state.lowHp.on : ratio <= 0.25
        setData(bar, 'level', low ? 'low' : ratio > 0.5 ? 'high' : 'mid')
        const hpNow = hpNum(this.dead ? 0 : Math.ceil(this.hp))
        if (bar.lastChild.textContent !== hpNow) bar.lastChild.textContent = hpNow
        // barrita del ultimate: se carga con el tiempo y brilla cuando está lista (F)
        const charge = clamp(1 - ((this.nextUltimateAt || 0) - view.time) / (this.ultCd || Combat.ULTIMATE_COOLDOWN_MS), 0, 1)
        setFill(ult.lastChild.firstChild, charge)
        setClass(ult, 'is-ready', charge >= 1)
        // barrita amarilla de la rodada: se va llenando mientras se recarga (también en la demo)
        const rollCd = this.rollCd || rollCooldown(this.level)
        const rollCharge = clamp(1 - ((this.nextRollAt || 0) - view.time) / rollCd, 0, 1)
        setFill(rollBar.lastChild.firstChild, rollCharge)
        setClass(rollBar, 'is-ready', rollCharge >= 1)
        setCss(tag, 'transform', `translate(calc(${cx * k}px - 50%), calc(${(py + s - lift - s * SPRITE_ZOOM * Math.min(this.scale, 1.2) * TAG_RISE - 4) * k}px - 100%))`)
    }

    overlaps(other) {
        const pad = this.size * 0.2 // hitbox algo menor que el sprite
        return !(
            this.x + this.size - pad < other.x + pad ||
            this.x + pad > other.x + other.size - pad ||
            this.y + this.size - pad < other.y + pad ||
            this.y + pad > other.y + other.size - pad
        )
    }
}

/** v0.33: escribe un estilo del DOM solo si cambió. El navegador reescribe el texto (filtros, colores), así que
 *  comparar con el.style no sirve: se guarda lo último escrito. Cada escritura le cuesta al celular repintar. */
function setCss(el, prop, v) {
    const c = el._css || (el._css = {})
    if (c[prop] === v) return
    c[prop] = v
    el.style[prop] = v
}
function setData(el, key, v) { if (el.dataset[key] !== v) el.dataset[key] = v }
function setClass(el, name, on) { if (el.classList.contains(name) !== on) el.classList.toggle(name, on) }

/** v0.33: llena una barrita (vida, rodada, ultimate) con transform, en pasos de 1% (sin escribir si no cambió). */
function setFill(el, ratio) {
    if (!el) return
    const v = (Math.round(clamp(ratio, 0, 1) * 100) / 100).toString()
    if (el.style.getPropertyValue('--fill') !== v) el.style.setProperty('--fill', v)
}

/** v0.33: sombra de las ratas (el mismo óvalo negro al 35%), una imagen por tamaño en px. */
const footShadows = new Map()
function footShadow(s) {
    const key = Math.round(s)
    let c = footShadows.get(key)
    if (c !== undefined) return c
    c = null
    try {
        const rx = key * 0.42, ry = key * 0.09
        c = document.createElement('canvas')
        c.width = Math.ceil(rx * 2) + 2
        c.height = Math.ceil(ry * 2) + 2
        const g = c.getContext('2d')
        g.fillStyle = 'rgba(0,0,0,.35)'
        g.beginPath()
        g.ellipse(c.width / 2, c.height / 2, rx, ry, 0, 0, Math.PI * 2)
        g.fill()
    } catch (e) { c = null }
    footShadows.set(key, c)
    return c
}

// ================= 2. PARTIDA =================
// Por ahora tu caballero está solo en la arena: el juego va a pasar a estilo roguelite (enemigos, mapas y mejoras)
function startGame(mode = 'single', ng = null) {
    // Demo jugable: la misma demo (nivel 60, todo al máximo, alas, la oscuridad y su horda), pero la manejás vos
    const demo = mode === 'demo' || mode === 'demoplay'
    const afk = mode === 'afk' // una Nueva partida normal que juega tu caballero solo (ver AFK)
    // New Game+: la vuelta que diga el botón; desde el menú, la más alta desbloqueada (bloqueada: no arranca)
    if (mode === 'ngplus' && (!ngUnlocked() || !ENABLE_FULL_MODE) && !ng) return
    if ((mode === 'full' && !ENABLE_FULL_MODE) || (mode === 'demoplay' && !ENABLE_DEMO_PLAY)) return // apagados por ahora
    // música: el tema del mapa (pradera: Prairie3; oscuridad, o sea la demo: Crisis), en la demo a toda intensidad
    sound?.music?.play?.(themeOf(demo ? DEMO.map : LEVEL_1.map) === 'SHADOW' ? 'dark' : 'level1')
    sound?.music?.intensity?.(demo ? 1 : 0)
    quality.grace() // v0.33: los primeros segundos de la partida no cuentan para la calidad
    sound?.unsheath?.() // arranca la partida: desenvainás la espada
    // Demo: la oscuridad grande (luce más para mostrar). New Game: la pradera grande. Las dos dan la vuelta.
    setArena(demo ? DEMO.map : LEVEL_1.map)
    state.ng = demo ? 0 : Math.max(0, ng ?? (mode === 'ngplus' ? ngUnlocked() : 0))
    // Demo: el caballero al máximo contra una horda enorme (ver DEMO). Play: hordas de ratas en la pradera.
    state.practice = {}
    state.player = new Champion(KNIGHT.name, { id: 'you', label: demo ? L('Paladin', 'Paladín') : NICK || L('You', 'Vos'), level: demo ? DEMO.maxLevel : Math.min(testLevel(), PLAY.maxLevel) })
    Object.assign(state.player, Terrain.nearestSpot(Terrain.width() / 2 - SIZE / 2, Terrain.height() / 2 - SIZE / 2, SIZE)) // en el medio del mapa
    state.enemies = []
    state.demo = demo ? { manual: mode === 'demoplay', startAt: clock(), bot: { nextAt: 0, pickAt: 0, ultAt: 0, clumsyAt: clock() + DEMO.bot.clumsyAt[0] + Math.random() * (DEMO.bot.clumsyAt[1] - DEMO.bot.clumsyAt[0]), clumsy: 0 }, god: { lv: 0, nextAt: 0, at: -Infinity } } : null
    state.godIntro = null
    state.player.team = 'hero'
    state.afk = afk ? { nextAt: 0, pickAt: 0, ultAt: 0, rank: afkRankOf(afkRankChoice).id } : null
    clearInput()
    state.projectiles = []
    state.kills = 0
    state.run = { dmg: 0, xp: 0 } // Andres v0.27: daño y experiencia de esta partida (contador de DPS del reloj)
    state.xp = 0
    state.food = []
    state.gems = [] // experiencia en el piso (ver gemRules)
    state.magnets = []
    state.magnetAt = clock() + MAGNET.firstMs // el primer imán (igual en todos los modos)
    state.gemChain = { n: 0, at: -1e9 }
    state.strikes = [] // rayos del cielo que están cayendo
    state.dashes = [] // estelas del salto de rayo
    state.shakeAt = -1e9
    state.quake = null
    state.flash = null
    state.lowHp = null
    state.redFoodAt = 0
    state.angel?.el?.remove()
    state.angel = null
    state.angelCall = false
    state.angelUntil = 0
    state.angelBlasts = []
    state.angelShown = false
    state.hurtFlashAt = null
    state.bossIntroAt = null
    state.bossIntro = null // nombre y título de la entrada en grande (si no, los del Titán del mapa 1)
    state.invasion = demo && mode !== 'demoplay' ? { nextAt: clock() + DEMO.invasion.firstMs, warnAt: null, active: false, spawned: 0, titans: [], n: 0 } : null
    state.loot = []
    state.excAt = 0 // cuándo cayó la última pieza Excellent
    state.player.exc = {}
    state.picks = 0
    closeGearPick()
    state.player.gear = {}
    const now = clock()
    if (demo) { // todo desbloqueado: cada pieza al máximo, el set Excellent completo y las alas
        for (const slot of Object.keys(GEAR_SLOTS)) state.player.gear[slot] = GEAR_MAX
        for (const piece of Object.keys(EXC_SET)) state.player.exc[piece] = true
        fitGearHp(state.player)
        state.player.hp = state.player.maxHp
    }
    state.waves = { n: 0, spawned: 0, nextAt: now + (demo ? 300 : 800), foodAt: demo ? Infinity : now + FOOD.firstMs }
    state.match = demo ? null : { at: now, boss: false, warned: false }
    fitGearHp(state.player) // vida con la escala de poder de su nivel
    state.player.hp = state.player.maxHp
    // la partida normal es la prueba; el modo completo (apagado por ahora, ENABLE_FULL_MODE) no termina en el jefe
    state.full = ENABLE_FULL_MODE && mode === 'full'
    state.trial = demo || state.full ? null : {}
    state.wingFx = 0
    hideMatchEnd()
    state.hudAt = null // el reloj y los números de arriba se escriben ya, sin esperar los 200 ms
    updateMatchTimer(now)
    updateGearBar()
    for (const c of [state.player, ...state.enemies]) {
        c.shieldUntil = now + Combat.SHIELD_MS
        c.nextShotAt = now + Math.random() * Combat.SHOT_EVERY_MS // no disparan todos a la vez
        c.nextUltimateAt = now + Combat.ULTIMATE_COOLDOWN_MS // la barrita arranca en cero
    }
    dom.mapTitle.textContent = demo ? 'Demo' : 'Arena'
    document.body.classList.toggle('is-demo', demo)
    document.body.classList.toggle('is-demo-play', mode === 'demoplay')
    updateMapStatus()
    enterMap()
    updateAfkBadge()
    state.mapIntro = { at: performance.now() + MAP_INTRO.delayMs, map: state.mapId } // reloj real (ver introHold)
    if (demo) showMapMessage(L('Demo: max level knight vs. the whole horde', 'Demo: el caballero al máximo contra toda la horda'), 3500)
    else if (afk) showMapMessage(L('AFK mode: your knight plays alone the whole match (33% of Master Lv. XP). Esc for the menu', 'Modo AFK: tu caballero juega solo toda la partida (33% de la XP de Master Lv.). Esc para el menú'), 5000)
    else {
        const at = `${MATCH.bossAt / 60000}:00`
        showMapMessage(state.ng
            ? L(`New Game+${state.ng > 1 ? state.ng : ''}: tougher hordes · the ${BOSS.name} comes at ${at}`, `Nueva partida+${state.ng > 1 ? state.ng : ''}: hordas más duras · el ${BOSS.name} llega a los ${at}`, `ニューゲーム+${state.ng > 1 ? state.ng : ''}：手ごわい群れ · ${at}に${BOSS.name}が来る`)
            : L(`Survive the horde · the ${BOSS.name} comes at ${at}`, `Sobreviví a la horda · el ${BOSS.name} llega a los ${at}`, `群れを生き延びろ · ${at}に${BOSS.name}が来る`), 4500)
    }
}

/** Punto para reaparecer: pisable y lejos de los demás campeones vivos. */
function respawnSpot(champ) {
    const others = [state.player, ...state.enemies].filter((c) => c !== champ && !c.dead)
    let spot
    let tries = 0
    do spot = Terrain.randomSpot(champ.size)
    while (++tries < 50 && others.some((c) => Math.hypot(c.x - spot.x, c.y - spot.y) < 0.16))
    return spot
}

// Combate en tiempo real (reglas en public/combat.js)
function updateCombat(now, dt) {
    const all = [state.player, ...state.enemies]
    for (const c of all) {
        if (c.dead) {
            if (c.foe) continue // los enemigos no reaparecen
            if (c === state.player && state.match) continue // en Play, si te matan termina la partida
            if (now >= c.respawnAt) {
                Object.assign(c, respawnSpot(c))
                c.dead = false
                c.maxHp = Combat.maxHp(c.level)
                fitGearHp(c)
                c.hp = c.maxHp
                c.shieldUntil = now + Combat.SHIELD_MS
                c.nextShotAt = now + Combat.shotEveryMs(c.level)
                c.nextUltimateAt = now + Combat.ULTIMATE_COOLDOWN_MS // al reaparecer, la barrita vuelve a cero
                if (c === state.player) updateMapStatus()
            }
            continue
        }
        if (c.foe) continue // los enemigos no disparan
        if (!state.waves) Combat.regen(c, dt, now) // en Play la vida solo se recupera comiendo
        // v0.29 (Andres: "que no exista"): la Demo tampoco se cura sola, solo comiendo el pollo de rescate
        Combat.chargeUltimate(c, dt, now, arenaElement()) // en la arena de su elemento carga más rápido
        // apunta adonde está el rival más cercano a tiro y la bola sigue recta (no persigue: se puede esquivar)
        const play = c === state.player
        if (play) {
            swordRules(c, now)
            skyRules(c, now)
            bladeRules(c, now)
        }
        // rayo de luz: solo con la pieza "Light bolt" (en la demo, siempre al máximo). Va al más cercano;
        // si no hay nadie a tiro, hacia donde mirás.
        if (play && !gearLv(c, 'bolt')) continue
        if (now >= c.nextShotAt) {
            const aimed = Combat.aim(c, all, now)
            const angle = aimed ?? (play && state.enemies.some((e) => !e.dead) ? c.face : null)
            if (angle !== null) {
                state.projectiles.push(...boosted(c, now, [Combat.fire(armed(c, now), angle, state.nextProjectileId++, false, arenaElement())]))
                if (c === state.player) sound?.shot(shotElementOf(c, now))
                c.act('attack', now, angle)
                c.nextShotAt = now + Combat.shotEveryMs(c.level) / (1 + gearBonus(c, 'gloves'))
            }
        }
    }

    contactRules(now)
    hexRules(now)
    const res = Combat.step(state.projectiles, all, dt, now, Terrain.wraps() ? Infinity : Terrain.height(), Terrain.wraps() ? Infinity : Terrain.width())
    state.projectiles = res.projectiles
    for (const hit of res.hits) landHit(hit.target, hit.damage, hit.killed, hit.projectile.owner, 1, now)
    // los enemigos eliminados se van después de su animación
    if (state.waves) state.enemies = state.enemies.filter((e) => !e.foe || !e.dead || now - e.diedAt < (e.boss ? BOSS.dieMs : FOE.puffMs))
    // la arena sigue al campeón de nivel más alto (si hay empate en el nivel más alto, queda la actual)
    if (state.practice) return // la arena va rotando sola (ver practiceRules)
    const next = Combat.pickMap(all, state.mapId)
    if (next !== state.mapId) changeMap(next, now, all)
}

/** Qué sonido hace un enemigo al morir (ver death en audio.js): el jefe, su tipo de bicho o la rata (grande o élite más grave, la de color con su elemento). */
const deathSound = (e) => (e.boss ? ['boss'] : e.kind && e.kind !== 'rat' ? [e.kind] : ['rat', { big: Boolean(e.big || e.elite), element: e.special ? e.element : null }])

/** Un golpe (bola, espada o contacto) que ya descontó vida: número, sonido y, si mató, experiencia y reaparición. */
function landHit(target, damage, killed, ownerId, mult, now, excellent = false) {
    const all = [state.player, ...state.enemies]
    addDamageNumber(target, damage, mult, excellent)
    // contador de DPS: todo el daño del caballero (bolas, espada, poderes, explosión del rodar y guardián divino)
    if (state.run && target !== state.player && ownerId === state.player?.id && damage > 0) state.run.dmg += damage
    if (target === state.player) sound?.hurt()
    else if (killed && target.foe) sound?.death?.(...deathSound(target)) // cada bicho con su sonido al morir
    else if (killed && ownerId === state.player?.id) sound?.pop()
    else if (target.foe && !target.boss) sound?.squeak?.() // la rata golpeada chilla
    if (!killed) return
    {
        const victim = target
        const killer = all.find((c) => c.id === ownerId)
        victim.respawnAt = now + Combat.RESPAWN_MS
        victim.diedAt = now
        state.projectiles = state.projectiles.filter((pr) => pr.owner !== victim.id)
        // en Play, una rata que mataste puede soltar comida y, muy rara vez, una pieza Excellent
        if (killer && killer === state.player && victim.foe && state.waves && !state.demo) { maybeDropFood(victim, now); maybeDropExcellent(victim, now) }
        if (killer) {
            killer.xp += XP.kill
            const level = levelFromXp(killer.xp)
            if (killer === state.player && state.practice) {
                state.kills++
                // la experiencia queda en el piso como gema: se junta pasando cerca (ver gemRules)
                dropGems(victim, state.demo ? DEMO.killXp(killer.level) : (victim.xp ?? 1) * (victim.boss ? 1 : FOE.xpK), now)
            } else if (killer === state.player) {
                state.kills++
                setPlayerLevel(level, L(`You defeated ${victim.label}!`, `¡Venciste a ${victim.label}!`, `${victim.label}を倒した！`))
            } else if (!killer.foe && level !== killer.level) {
                Combat.levelUp(killer, level)
            }
        }
        if (victim.boss) (victim.copy ? copyDefeated(now) : victim.invader ? invaderDefeated(now) : bossDefeated(now))
        if (victim === state.player) {
            showMapMessage(L(`${killer ? killer.label : 'Someone'} defeated you 💀 Back in ${Combat.RESPAWN_MS / 1000} s…`, `${killer ? killer.label : 'Alguien'} te venció 💀 Volvés en ${Combat.RESPAWN_MS / 1000} s…`, `${killer ? killer.label : '誰か'}に倒された 💀 ${Combat.RESPAWN_MS / 1000}秒後に復活…`))
        }
    }
}

/** Espada: cada tanto, un tajo en arco hacia el enemigo más cercano a su alcance; le pega a todos los del arco. */
function swordRules(p, now) {
    if (p.dead || now < (p.nextSwingAt || 0) || hexed(p, 'WATER', now)) return // congelado: no ataca
    const pc = { x: p.x + p.size / 2, y: p.y + p.size / 2 }
    const reach = (e) => MELEE.reach * slashK(p) + e.size * 0.35
    let best = null
    let bestD = Infinity
    for (const e of state.enemies) {
        if (e.dead || !Combat.canBeHit(e, now)) continue
        const d = Math.hypot(e.x + e.size / 2 - pc.x, e.y + e.size / 2 - pc.y)
        if (d <= reach(e) && d < bestD) {
            best = e
            bestD = d
        }
    }
    if (!best) return
    const angle = Math.atan2(best.y + best.size / 2 - pc.y, best.x + best.size / 2 - pc.x)
    p.face = angle
    const slow = swingSlow(p)
    p.nextSwingAt = now + (MELEE.everyMs * slow * (Combat.shotEveryMs(p.level) / Combat.SHOT_EVERY_MS)) / (1 + gearBonus(p, 'gloves')) * (hexed(p, 'LIGHTNING', now) ? HEX.LIGHTNING.swing : 1)
    state.slash = { at: now, angle, x: pc.x, y: pc.y, k: slashK(p), max: hasFx(p, 'weapon'), fx: fxK(p, 'weapon') }
    p.act('melee', now, angle) // tajo de espada; el rayo de luz usa 'attack' (el movimiento del escudo)
    sound?.swing()
    const power = MELEE.power * slow * powerOf(p, now, 'sword') // más lento, pero cada golpe pega más: mismo daño por segundo
    const cut = new Set()
    for (const e of [...state.enemies]) {
        if (e.dead || !Combat.canBeHit(e, now)) continue
        const dx = e.x + e.size / 2 - pc.x
        const dy = e.y + e.size / 2 - pc.y
        const d = Math.hypot(dx, dy)
        let da = Math.abs(Math.atan2(dy, dx) - angle)
        if (da > Math.PI) da = Math.PI * 2 - da
        if (d > reach(e) || (da > MELEE.arc / 2 && d > e.size * 0.5)) continue
        const excellent = Math.random() < excChance(p)
        const dmg = Combat.damage(p.element, e.element, p.level, power * powerScale(p.level) * (excellent ? EXC.power : 1))
        e.hp = Math.max(0, e.hp - dmg)
        e.lastHitAt = now
        const killed = e.hp === 0
        if (killed) e.dead = true
        // empujoncito para atrás
        if (!killed && !e.boss && d > 0) {
            const nx = clampX(e.x + (dx / d) * 0.012, e.size)
            const ny = clampY(e.y + (dy / d) * 0.012, e.size)
            Object.assign(e, Terrain.slide(e.x, e.y, nx, ny, e.size))
        }
        sound?.slash?.(Boolean(e.boss)) // el filo pega: golpe carnoso, o choque de acero contra el Titán (uno solo aunque corte a varias)
        landHit(e, dmg, killed, p.id, 1, now, excellent)
        cut.add(e)
    }
    // Andres: cada estocada termina su animación aunque salga la siguiente; la nueva arranca encima, sin esperar
    if (stabMax(p)) {
        const st = { at: now, x: pc.x, y: pc.y, angle, k: swordK(p), rays: stabRays(p, angle) }
        state.stabs = (state.stabs || []).filter((s) => now - s.at < STAB.ms).concat(st)
        stabRaysHit(p, pc, st.rays, power, now, cut)
    }
}

/**
 * Estocada de luz (Andres, con su dibujo; diseño propio): con la espada al máximo (nivel 5, y siempre en la Demo
 * automática) sale una corriente de viento eléctrico: muchas ráfagas largas en zigzag nacen detrás del caballero,
 * abiertas en abanico, y viajan hacia él hasta cerrarse en su espalda. Cortan una vez a cada enemigo por donde pasan,
 * con STAB.power del daño del tajo. Andres sacó el trazo recto hacia adelante (no aportaba) y después pidió que, al
 * cerrarse en la espalda, unas ráfagas sigan hacia adelante juntas, en punta (no otro abanico): STAB.fwd rayos que se
 * juntan en una sola punta a STAB.fwdLen del alcance y también cortan una vez a cada enemigo en esa línea.
 */
const STAB = { ms: 460, meet: 0.55, spread: 0.8, len: 4.2, width: 0.007, power: 0.4, rays: 12, tail: 0.62, fwd: 3, fwdLen: 3.2, fwdSide: 2.5 }
const ZAP = { segs: 10, jag: 2.2, sparks: 2 } // zigzag de cada ráfaga, cuánto se quiebra (en anchos de trazo) y chispas por ráfaga
const stabMax = (p) => hasFx(p, 'weapon')
function stabRays(p, angle) {
    const reach = MELEE.reach * swordK(p)
    const rays = []
    if (stabMax(p)) {
        // v0.31 (Andres: "menos pelos de rayo" al principio): 2 ráfagas cortas con la espada 5, y 2 más por nivel (4, 6, 8, 10)
        // y las 12 largas de la Demo en la 10
        const sp = fxK(p, 'weapon')
        const n = fxCount(STAB.rays, sp, 2)
        const len = reach * STAB.len * (0.55 + 0.45 * sp)
        const back = angle + Math.PI
        for (let i = 0; i < n; i++) {
            const k = i / (n - 1)
            const mid = 1 - Math.abs(k - 0.5) * 2 // 1 en el centro, 0 en los bordes
            rays.push({ a: back - STAB.spread / 2 + STAB.spread * k + (Math.random() - 0.5) * 0.08, len: len * (0.7 + 0.3 * mid) * (0.9 + Math.random() * 0.2), lag: Math.random() * 0.14 })
        }
        // Andres: después de cerrarse en la espalda, unas siguen hacia adelante, juntas en punta
        const fwd = 1 + Math.round((STAB.fwd - 1) * sp)
        for (let i = 0; i < fwd; i++) rays.push({ a: angle, len: reach * STAB.fwdLen * (0.55 + 0.45 * sp), fwd: true, side: fwd > 1 ? (i / (fwd - 1)) * 2 - 1 : 0 })
    }
    return rays
}

function stabRaysHit(p, pc, rays, power, now, cut) {
    const start = MELEE.reach * swordK(p) * 0.25 // del cuerpo del caballero hacia afuera
    for (const e of [...state.enemies]) {
        if (e.dead || cut.has(e) || !Combat.canBeHit(e, now)) continue
        const ex = e.x + e.size / 2 - pc.x
        const ey = e.y + e.size / 2 - pc.y
        const hit = rays.some((r) => {
            const along = ex * Math.cos(r.a) + ey * Math.sin(r.a)
            if (along < start - e.size * 0.5 || along > r.len + e.size * 0.35) return false
            return Math.abs(-ex * Math.sin(r.a) + ey * Math.cos(r.a)) < e.size * 0.45 + STAB.width
        })
        if (!hit) continue
        const excellent = Math.random() < excChance(p)
        const dmg = Combat.damage(p.element, e.element, p.level, power * STAB.power * powerScale(p.level) * (excellent ? EXC.power : 1))
        e.hp = Math.max(0, e.hp - dmg)
        e.lastHitAt = now
        const killed = e.hp === 0
        if (killed) e.dead = true
        landHit(e, dmg, killed, p.id, 1, now, excellent)
    }
}

// ================= PODERES DE LATE GAME =================
const centerOf = (c) => ({ x: c.x + c.size / 2, y: c.y + c.size / 2 })

/** Un golpe de un poder (rayo del cielo o espada de luz): puede ser excelente, como la espada. */
function powerHit(p, e, power, now) {
    const excellent = Math.random() < excChance(p)
    const dmg = Combat.damage(p.element, e.element, p.level, power * powerScale(p.level) * invDmgK(p) * curseK(p) * (excellent ? EXC.power : 1))
    e.hp = Math.max(0, e.hp - dmg)
    e.lastHitAt = now
    const killed = e.hp === 0
    if (killed) e.dead = true
    landHit(e, dmg, killed, p.id, 1, now, excellent)
}

/** Rayos del cielo: cada tanto caen varios rayos, cada uno sobre el grupo de ratas más apretado que haya cerca. */
function skyRules(p, now) {
    const lv = gearLv(p, 'sky')
    for (const s of state.strikes || []) { // los rayos que ya cayeron pegan a todo lo que esté en su círculo
        if (s.hit || now < s.at) continue
        s.hit = true
        state.shakeAt = now
        for (const e of [...state.enemies]) {
            if (e.dead || !Combat.canBeHit(e, now)) continue
            const c = centerOf(e)
            if (Math.hypot(c.x - s.x, c.y - s.y) <= SKY.radius + e.size * 0.3) powerHit(p, e, s.power, now)
        }
    }
    if (state.strikes?.length) state.strikes = state.strikes.filter((s) => !s.hit || now - s.at < SKY.fxMs)
    if (!lv || p.dead) return
    if (!p.skyAt || p.skyAt > now + SKY.everyMs(1)) p.skyAt = now + 1500 // al conseguirlo, el primero cae enseguida
    if (now < p.skyAt) return
    const pc = centerOf(p)
    const foes = state.enemies.filter((e) => !e.dead && Combat.canBeHit(e, now)).map((e) => ({ e, c: centerOf(e) }))
        .filter((f) => Math.hypot(f.c.x - pc.x, f.c.y - pc.y) < SKY.range)
    if (!foes.length) { p.skyAt = now + 400; return }
    p.skyAt = now + SKY.everyMs(lv)
    const spots = []
    for (let i = 0; i < SKY.bolts(lv); i++) {
        let best = null
        let bestN = -1
        for (const f of foes) {
            if (spots.some((s) => Math.hypot(s.x - f.c.x, s.y - f.c.y) < SKY.radius * 1.3)) continue // no cae dos veces en el mismo lugar
            let n = f.e.boss ? 8 : 0
            for (const o of foes) if (Math.hypot(o.c.x - f.c.x, o.c.y - f.c.y) < SKY.radius) n++
            if (n > bestN) { bestN = n; best = f.c }
        }
        if (!best) break
        spots.push(best)
    }
    spots.forEach((s, i) => state.strikes.push({ x: s.x, y: s.y, at: now + SKY.delayMs + i * SKY.staggerMs, power: SKY.power(lv), seed: Math.random() * 1000, hit: false }))
    sound?.thunder?.()
}

/** Espadas de luz: giran alrededor del paladín y cortan a las ratas que tocan. */
function bladeRules(p, now) {
    const lv = gearLv(p, 'blades')
    if (!lv || p.dead) return
    const n = BLADES.count(lv)
    const r = BLADES.radius(lv)
    const pc = centerOf(p)
    const base = (now / 1000) * BLADES.spin
    for (let i = 0; i < n; i++) {
        const a = base + (i * Math.PI * 2) / n
        const bx = pc.x + Math.cos(a) * r
        const by = pc.y + Math.sin(a) * r
        for (const e of state.enemies) {
            if (e.dead || !Combat.canBeHit(e, now) || now - (e.bladeAt ?? -1e9) < BLADES.hitMs) continue
            const c = centerOf(e)
            if (Math.hypot(c.x - bx, c.y - by) > e.size * 0.5 + BLADES.touch) continue
            e.bladeAt = now
            powerHit(p, e, BLADES.power(lv), now)
            sound?.blade?.()
        }
    }
}

/** Salto de rayo: teletransporte hacia angle (frena antes de lo que no se pisa) que lastima a las ratas del camino. */
function lightningDash(p, angle, now) {
    const steps = Math.ceil(DASH.dist / DASH.stepLen) // pasos cortos: no salta por encima de un arbusto o un pozo angosto
    const ux = Math.cos(angle)
    const uy = Math.sin(angle)
    const x0 = p.x
    const y0 = p.y
    let x1 = x0
    let y1 = y0
    for (let i = 1; i <= steps; i++) {
        const d = (DASH.dist * i) / steps
        const nx = clampX(x0 + ux * d, p.size)
        const ny = clampY(y0 + uy * d, p.size)
        if (!Terrain.canStand(nx, ny, p.size)) break
        x1 = nx
        y1 = ny
    }
    const len = Math.hypot(x1 - x0, y1 - y0)
    const a = { x: x0 + p.size / 2, y: y0 + p.size / 2 }
    // la estela crece detrás del caballero mientras viaja (ver dashStep) y se apaga cuando llega
    const fx = { x0: a.x, y0: a.y, x1: a.x, y1: a.y, at: now, live: true, seed: Math.random() * 1000, ghosts: [] }
    p.dash = { ux, uy, speed: len / (DASH.travelMs / 1000), until: now + DASH.travelMs, hit: new Set(), fx, ghostAt: 0 }
    p.face = angle
    p.shieldUntil = Math.max(p.shieldUntil || 0, now + DASH.shieldMs)
    state.dashes ??= []
    state.dashes.push(fx)
    state.shakeAt = now
    sound?.zap?.()
}

/** Mientras dura el salto de rayo: el caballero sale disparado en línea recta (no lo controlás). */
function dashSteer(p, now) {
    const d = p.dash
    if (!d) return false
    if (now >= d.until || p.dead) {
        d.fx.live = false
        d.fx.at = now // la estela empieza a apagarse al llegar
        p.dash = null
        if (!p.dead) dashBlast(p, d, now)
        return false
    }
    p.vx = d.ux * d.speed
    p.vy = d.uy * d.speed
    return true
}

/** Explosión divina al llegar del salto de rayo (diseño propio): lastima a las ratas y titanes cerca de donde cae. */
function dashBlast(p, d, now) {
    const c = centerOf(p)
    d.fx.x1 = c.x
    d.fx.y1 = c.y
    d.fx.blastAt = now
    // v0.31: con el pantalón 5 la explosión sale más chica y floja; en el 10, la de la Demo (se dibuja con este radio)
    const k = 0.5 + 0.5 * fxK(p, 'pants')
    const r = DASH.blastR * (0.6 + 0.4 * k)
    d.blastR = r
    for (const e of [...state.enemies]) {
        if (e.dead || !Combat.canBeHit(e, now)) continue
        const ec = centerOf(e)
        if (Math.hypot(ec.x - c.x, ec.y - c.y) <= r + e.size * 0.4) powerHit(p, e, DASH.blastPower * k, now)
    }
    state.shakeAt = now
    sound?.holyBlast?.()
}

/** Después de moverse en el salto: lastima a las ratas del tramo recorrido, alarga la estela y deja imágenes fantasma. */
function dashStep(p, now, x0, y0) {
    const d = p.dash
    if (!d) return
    const a = { x: x0 + p.size / 2, y: y0 + p.size / 2 }
    const b = centerOf(p)
    const len2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1e-9
    for (const e of [...state.enemies]) {
        if (e.dead || d.hit.has(e) || !Combat.canBeHit(e, now)) continue
        const c = centerOf(e)
        const t = clamp(((c.x - a.x) * (b.x - a.x) + (c.y - a.y) * (b.y - a.y)) / len2, 0, 1)
        const dist = Math.hypot(c.x - (a.x + (b.x - a.x) * t), c.y - (a.y + (b.y - a.y) * t))
        if (dist <= DASH.width + e.size * 0.4) {
            d.hit.add(e)
            powerHit(p, e, DASH.power * (0.5 + 0.5 * fxK(p, 'pants')), now)
        }
    }
    d.fx.x1 = b.x
    d.fx.y1 = b.y
    if (now >= d.ghostAt) {
        d.ghostAt = now + DASH.ghostEveryMs
        d.fx.ghosts.push({ x: b.x, y: b.y, at: now })
    }
}

/** Imágenes fantasma del caballero a lo largo del salto: siluetas de luz azul que se apagan enseguida. */
function drawDashGhosts(d, view) {
    const { world, camX, camY, time } = view
    const R = SIZE * world
    for (const g of d.ghosts) {
        const k = 1 - clamp((time - g.at) / 260, 0, 1)
        if (k <= 0) continue
        const x = g.x * world - camX
        const y = g.y * world - camY
        const glow = ctx.createRadialGradient(x, y - R * 0.2, 0, x, y - R * 0.2, R * 0.95)
        glow.addColorStop?.(0, `rgba(230, 245, 255, ${0.55 * k})`)
        glow.addColorStop?.(0.5, `rgba(110, 180, 255, ${0.35 * k})`)
        glow.addColorStop?.(1, 'rgba(70, 130, 255, 0)')
        ctx.fillStyle = glow
        ctx.beginPath()
        ctx.ellipse?.(x, y - R * 0.2, R * 0.5, R * 0.85, 0, 0, Math.PI * 2)
        ctx.fill()
    }
    d.ghosts = d.ghosts.filter((g) => time - g.at < 260)
}

/** Estela del salto de rayo: un rayo en zigzag entre el punto de salida y el de llegada, con destellos en las puntas. */
function drawDashes(view) {
    if (!state.dashes?.length) return
    const { world, camX, camY, time } = view
    state.dashes = state.dashes.filter((d) => d.live || time - d.at < DASH.trailMs)
    for (const d of state.dashes) {
        const t = d.live ? 0 : clamp((time - d.at) / DASH.fxMs, 0, 1)
        const a = 1 - t
        drawDashGhosts(d, view)
        const x0 = d.x0 * world - camX
        const y0 = d.y0 * world - camY
        const x1 = d.x1 * world - camX
        const y1 = d.y1 * world - camY
        const len = Math.hypot(x1 - x0, y1 - y0) || 1
        const nx = -(y1 - y0) / len
        const ny = (x1 - x0) / len
        const R = SIZE * world
        drawDashResidue(d, view, { x0, y0, x1, y1, len, nx, ny, R })
        if (d.blastAt) drawDashBlast(d, view, x1, y1)
        if (a <= 0) continue
        // destellos en la salida y en la llegada
        for (const [x, y, k] of [[x0, y0, 0.7], [x1, y1, 1]]) {
            const glow = ctx.createRadialGradient(x, y, 0, x, y, R * 1.4)
            glow.addColorStop?.(0, `rgba(235, 248, 255, ${0.8 * a * k})`)
            glow.addColorStop?.(0.45, `rgba(120, 190, 255, ${0.45 * a * k})`)
            glow.addColorStop?.(1, 'rgba(80, 140, 255, 0)')
            ctx.fillStyle = glow
            ctx.fillRect(x - R * 1.4, y - R * 1.4, R * 2.8, R * 2.8)
        }
        // el rayo: dos trazos en zigzag (un halo azul y el centro casi blanco) que tiemblan mientras se apaga
        const segs = Math.max(6, Math.round(len / (R * 0.35)))
        const jitter = Math.floor(time / 45)
        const pts = []
        for (let k = 0; k <= segs; k++) {
            const f = k / segs
            const jag = k === 0 || k === segs ? 0 : (seeded(d.seed + jitter, k) - 0.5) * R * 0.9
            pts.push([x0 + (x1 - x0) * f + nx * jag, y0 + (y1 - y0) * f + ny * jag])
        }
        for (const [w, col] of [[R * 0.28 * a + 2, `rgba(90, 160, 255, ${0.55 * a})`], [R * 0.09 * a + 1, `rgba(240, 250, 255, ${0.95 * a})`]]) {
            ctx.strokeStyle = col
            ctx.lineWidth = w
            ctx.lineJoin = 'round'
            ctx.beginPath()
            pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
            ctx.stroke()
        }
        // chispas sueltas a los costados del camino (más cuanto más largo es el salto)
        ctx.fillStyle = `rgba(200, 230, 255, ${a})`
        const sparks = Math.max(8, Math.round(len / (R * 0.25)))
        for (let k = 0; k < sparks; k++) {
            const f = seeded(d.seed, 40 + k)
            const off = (seeded(d.seed + jitter, 60 + k) - 0.5) * R * 1.6
            ctx.fillRect(Math.round(x0 + (x1 - x0) * f + nx * off), Math.round(y0 + (y1 - y0) * f + ny * off), 2, 2)
        }
    }
}

/**
 * Explosión divina (diseño propio, Andres v0.25: más grande y más trabajada). Capas, de abajo hacia arriba:
 * un sello sagrado dorado en el piso que gira (dos círculos, marcas, runas en rombo y una estrella de seis puntas),
 * dos ondas de choque, una columna de luz que baja del cielo con rayos verticales, una corona de rayos que gira,
 * un destello en cruz en el centro, plumas de luz que suben y chispas doradas.
 */
function drawDashBlast(d, view, x, y) {
    const { world, time } = view
    const t = clamp((time - d.blastAt) / (d.blastMs ?? DASH.blastMs), 0, 1)
    if (t >= 1) return
    const a = 1 - t
    const Rb = (d.blastR ?? DASH.blastR) * world // el guardián divino usa su propio radio (ANGEL.blastR)
    const SQ = 0.6 // el piso visto en perspectiva
    const ease = 1 - (1 - t) ** 3
    const fadeIn = clamp(t / 0.08, 0, 1)
    const gold = (al) => `rgba(255, 206, 92, ${al})`
    const pale = (al) => `rgba(255, 250, 228, ${al})`
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    // brillo del piso
    const floor = ctx.createRadialGradient(x, y, 0, x, y, Rb * 1.3)
    floor.addColorStop?.(0, gold(0.45 * a * fadeIn))
    floor.addColorStop?.(0.6, gold(0.18 * a * fadeIn))
    floor.addColorStop?.(1, gold(0))
    ctx.fillStyle = floor
    ctx.beginPath()
    ctx.ellipse?.(x, y, Rb * 1.3, Rb * 1.3 * SQ, 0, 0, Math.PI * 2)
    ctx.fill()
    // sello sagrado: aparece de golpe, gira despacio y se apaga al final
    const sa = fadeIn * clamp((1 - t) / 0.45, 0, 1)
    const rot = d.seed + t * 1.4
    const rs = Rb * (0.75 + 0.15 * ease)
    const P = (ang, r) => [x + Math.cos(ang) * r, y + Math.sin(ang) * r * SQ]
    ctx.strokeStyle = gold(0.9 * sa)
    for (const [r, w] of [[rs, 2.5], [rs * 0.88, 1.5], [rs * 0.52, 1.5]]) {
        ctx.lineWidth = w
        ctx.beginPath()
        ctx.ellipse?.(x, y, r, r * SQ, 0, 0, Math.PI * 2)
        ctx.stroke()
    }
    ctx.lineWidth = 1.5
    ctx.beginPath()
    for (let k = 0; k < 24; k++) { // marcas entre los dos círculos de afuera
        const ang = rot + (k * Math.PI) / 12
        const [p0x, p0y] = P(ang, rs * 0.88)
        const [p1x, p1y] = P(ang, rs * (k % 2 ? 0.95 : 1))
        ctx.moveTo(p0x, p0y)
        ctx.lineTo(p1x, p1y)
    }
    ctx.stroke()
    ctx.fillStyle = pale(0.85 * sa)
    for (let k = 0; k < 6; k++) { // runas en rombo en el anillo del medio
        const ang = -rot * 1.3 + (k * Math.PI) / 3
        const [cx, cy] = P(ang, rs * 0.7)
        const q = Rb * 0.07
        ctx.beginPath()
        ctx.moveTo(cx, cy - q)
        ctx.lineTo(cx + q * 0.6, cy)
        ctx.lineTo(cx, cy + q)
        ctx.lineTo(cx - q * 0.6, cy)
        ctx.closePath()
        ctx.fill()
    }
    ctx.strokeStyle = gold(0.8 * sa) // estrella de seis puntas: dos triángulos
    ctx.lineWidth = 2
    for (const off of [0, Math.PI / 3]) {
        ctx.beginPath()
        for (let k = 0; k <= 3; k++) {
            const [px, py] = P(rot + off + (k * Math.PI * 2) / 3, rs * 0.52)
            if (k) ctx.lineTo(px, py)
            else ctx.moveTo(px, py)
        }
        ctx.stroke()
    }
    // ondas de choque
    for (const [delay, k, col] of [[0, 1.5, pale], [0.12, 1.25, gold]]) {
        const tt = clamp((t - delay) / (1 - delay), 0, 1)
        if (tt <= 0 || tt >= 1) continue
        const r = Rb * k * (1 - (1 - tt) ** 2.5)
        ctx.strokeStyle = col(0.8 * (1 - tt))
        ctx.lineWidth = Rb * 0.09 * (1 - tt) + 1.5
        ctx.beginPath()
        ctx.ellipse?.(x, y, r, r * SQ, 0, 0, Math.PI * 2)
        ctx.stroke()
    }
    // columna de luz del cielo (ancha al principio, se afina), con rayos verticales que tiemblan
    const colA = clamp((0.75 - t) / 0.75, 0, 1)
    if (colA > 0) {
        const H = Rb * 5
        for (const [wk, col] of [[0.9, gold(0.35 * colA)], [0.45, pale(0.75 * colA)]]) {
            const w = Rb * wk * (0.4 + 0.6 * colA)
            const g = ctx.createLinearGradient(x, y - H, x, y)
            g.addColorStop?.(0, 'rgba(255, 240, 200, 0)')
            g.addColorStop?.(0.6, col)
            g.addColorStop?.(1, col)
            ctx.fillStyle = g
            ctx.beginPath()
            ctx.moveTo(x - w * 0.25, y - H)
            ctx.lineTo(x + w * 0.25, y - H)
            ctx.lineTo(x + w / 2, y)
            ctx.lineTo(x - w / 2, y)
            ctx.closePath()
            ctx.fill()
        }
        ctx.strokeStyle = pale(0.6 * colA)
        ctx.lineWidth = 1.5
        ctx.beginPath()
        const jit = Math.floor(time / 50)
        for (let k = 0; k < 5; k++) {
            const ox = (seeded(d.seed + jit, 300 + k) - 0.5) * Rb * 0.8 * colA
            ctx.moveTo(x + ox, y - H * (0.5 + 0.5 * seeded(d.seed, 320 + k)))
            ctx.lineTo(x + ox * 0.6, y)
        }
        ctx.stroke()
    }
    // corona de rayos que gira (largos y cortos alternados)
    const rayA = clamp((0.7 - t) / 0.7, 0, 1)
    if (rayA > 0) {
        const r0 = Rb * 0.15
        for (let k = 0; k < 16; k++) {
            const ang = d.seed * 2 - t * 0.9 + (k * Math.PI) / 8
            const r1 = Rb * (k % 2 ? 0.9 : 1.5) * (0.5 + 0.5 * ease)
            const sp = 0.06
            const [ax, ay] = P(ang - sp, r0)
            const [bx, by] = P(ang + sp, r0)
            const [tx, ty] = P(ang, r1)
            const g = ctx.createLinearGradient(x, y, tx, ty)
            g.addColorStop?.(0, pale(0.8 * rayA))
            g.addColorStop?.(1, gold(0))
            ctx.fillStyle = g
            ctx.beginPath()
            ctx.moveTo(ax, ay)
            ctx.lineTo(tx, ty)
            ctx.lineTo(bx, by)
            ctx.closePath()
            ctx.fill()
        }
    }
    // destello en cruz en el centro
    const fl = (1 - clamp(t / 0.45, 0, 1)) ** 1.5
    if (fl > 0) {
        const core = ctx.createRadialGradient(x, y - Rb * 0.15, 0, x, y - Rb * 0.15, Rb * 0.7)
        core.addColorStop?.(0, pale(fl))
        core.addColorStop?.(0.4, gold(0.6 * fl))
        core.addColorStop?.(1, gold(0))
        ctx.fillStyle = core
        ctx.fillRect(x - Rb * 0.7, y - Rb * 0.85, Rb * 1.4, Rb * 1.4)
        ctx.fillStyle = pale(0.95 * fl)
        const L = Rb * 1.1 * (0.6 + 0.4 * fl)
        const w = Rb * 0.06
        const cy = y - Rb * 0.15
        ctx.beginPath()
        ctx.moveTo(x - L, cy); ctx.lineTo(x, cy - w); ctx.lineTo(x + L, cy); ctx.lineTo(x, cy + w); ctx.closePath()
        ctx.moveTo(x, cy - L * 0.8); ctx.lineTo(x + w, cy); ctx.lineTo(x, cy + L * 0.5); ctx.lineTo(x - w, cy); ctx.closePath()
        ctx.fill()
    }
    // plumas de luz que suben y se abren
    for (let k = 0; k < 12; k++) {
        const f0 = seeded(d.seed, 400 + k)
        const ang = f0 * Math.PI * 2
        const dist = Rb * (0.3 + 0.9 * ease * seeded(d.seed, 420 + k))
        const fx = x + Math.cos(ang) * dist
        const fy = y + Math.sin(ang) * dist * SQ - Rb * 1.4 * t * (0.5 + seeded(d.seed, 440 + k))
        const fa = a * clamp(t / 0.1, 0, 1)
        ctx.fillStyle = pale(0.85 * fa)
        ctx.beginPath()
        ctx.ellipse?.(fx, fy, Rb * 0.05, Rb * 0.13, ang + t * 3, 0, Math.PI * 2)
        ctx.fill()
        ctx.strokeStyle = gold(0.9 * fa)
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(fx - Math.sin(ang + t * 3) * -Rb * 0.13, fy + Math.cos(ang + t * 3) * -Rb * 0.13)
        ctx.lineTo(fx + Math.sin(ang + t * 3) * -Rb * 0.13, fy - Math.cos(ang + t * 3) * -Rb * 0.13)
        ctx.stroke()
    }
    // chispas doradas
    ctx.fillStyle = gold(a)
    for (let k = 0; k < 28; k++) {
        const ang = seeded(d.seed, 200 + k) * Math.PI * 2
        const r = Rb * (0.2 + 1.3 * ease * seeded(d.seed, 220 + k))
        ctx.fillRect(Math.round(x + Math.cos(ang) * r), Math.round(y + Math.sin(ang) * r * SQ - Rb * 1.1 * t * seeded(d.seed, 240 + k)), 3, 3)
    }
    ctx.restore()
}

/**
 * Rastro del salto de rayo (diseño propio): a lo largo de todo el camino queda un brillo celeste en el piso y arcos
 * chiquitos en zigzag que chisporrotean (se prenden y apagan) y sueltan chispas que suben, hasta trailMs.
 */
function drawDashResidue(d, view, g) {
    const { time } = view
    const { x0, y0, x1, y1, len, nx, ny, R } = g
    const life = d.live ? 0 : clamp((time - d.at) / DASH.trailMs, 0, 1)
    const a = (1 - life) ** 1.3
    if (a <= 0.01) return
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    ctx.lineCap = 'round'
    // brillo en el piso a lo largo del camino
    ctx.strokeStyle = `rgba(80, 150, 255, ${0.22 * a})`
    ctx.lineWidth = R * 0.55
    ctx.beginPath()
    ctx.moveTo(x0, y0)
    ctx.lineTo(x1, y1)
    ctx.stroke()
    // arcos que chisporrotean
    const n = Math.max(4, Math.round(len / (R * 0.55)))
    const tick = Math.floor(time / 70)
    ctx.lineJoin = 'round'
    for (let k = 0; k < n; k++) {
        if (seeded(d.seed + tick, 200 + k) > 0.55 + 0.35 * life) continue // cada vez menos prendidos
        const f = (k + seeded(d.seed, 300 + k)) / n
        const cx = x0 + (x1 - x0) * f + nx * (seeded(d.seed, 400 + k) - 0.5) * R * 0.5
        const cy = y0 + (y1 - y0) * f + ny * (seeded(d.seed, 400 + k) - 0.5) * R * 0.5
        const ang = seeded(d.seed + tick, 500 + k) * Math.PI * 2
        const arc = R * (0.25 + 0.25 * seeded(d.seed + tick, 600 + k))
        const pts = [[cx - Math.cos(ang) * arc, cy - Math.sin(ang) * arc]]
        for (let j = 1; j < 4; j++) {
            const q = j / 4
            const off = (seeded(d.seed + tick, 700 + k * 5 + j) - 0.5) * arc * 0.9
            pts.push([cx + Math.cos(ang) * arc * (2 * q - 1) - Math.sin(ang) * off, cy + Math.sin(ang) * arc * (2 * q - 1) + Math.cos(ang) * off])
        }
        pts.push([cx + Math.cos(ang) * arc, cy + Math.sin(ang) * arc])
        for (const [w, col] of [[R * 0.12 + 1.5, `rgba(90, 160, 255, ${0.55 * a})`], [Math.max(1, R * 0.04), `rgba(235, 248, 255, ${0.9 * a})`]]) {
            ctx.strokeStyle = col
            ctx.lineWidth = w
            ctx.beginPath()
            pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
            ctx.stroke()
        }
    }
    // chispas que suben del camino y se apagan
    ctx.fillStyle = `rgba(210, 235, 255, ${a})`
    const sparks = Math.round(len / (R * 0.3))
    for (let k = 0; k < sparks; k++) {
        const born = seeded(d.seed, 800 + k) * 0.8
        const u = (life - born) / 0.25
        if (u < 0 || u > 1) continue
        const f = seeded(d.seed, 900 + k)
        const sz = Math.max(2, Math.round(R * 0.06))
        ctx.fillRect(Math.round(x0 + (x1 - x0) * f + nx * (seeded(d.seed, 1000 + k) - 0.5) * R), Math.round(y0 + (y1 - y0) * f - u * R * 0.8), sz, sz)
    }
    ctx.restore()
}

/** Número pseudoaleatorio fijo para cada rayo (así el zigzag no tiembla entre cuadros). */
const seeded = (seed, k) => { const v = Math.sin(seed * 12.9898 + k * 78.233) * 43758.5453; return v - Math.floor(v) }

/** Rayos del cielo: aviso dorado en el piso, el rayo en zigzag blanco con brillo dorado, destello y marca quemada. */
function drawStrikes(view) {
    if (!state.strikes?.length) return
    const { world, camX, camY, time } = view
    let flash = 0
    for (const s of state.strikes) {
        const x = s.x * world - camX
        const y = s.y * world - camY
        const R = SKY.radius * world
        const t = (time - s.at) / SKY.fxMs
        if (t < 0) { // aviso: un círculo dorado que se achica
            const k = clamp(1 + (time - s.at) / SKY.delayMs, 0, 1)
            ctx.strokeStyle = `rgba(255, 214, 110, ${0.35 + 0.45 * k})`
            ctx.lineWidth = 2
            ctx.beginPath()
            ctx.arc(x, y, R * (1.6 - 0.6 * k), 0, Math.PI * 2)
            ctx.stroke()
            continue
        }
        if (t >= 1) continue
        // marca quemada en el piso
        ctx.fillStyle = `rgba(40, 26, 10, ${0.35 * (1 - t)})`
        ctx.beginPath()
        ctx.ellipse(x, y, R * 0.7, R * 0.35, 0, 0, Math.PI * 2)
        ctx.fill()
        // destello en el lugar del impacto
        const glow = ctx.createRadialGradient(x, y, 0, x, y, R * 1.5)
        glow.addColorStop(0, `rgba(255, 255, 240, ${0.85 * (1 - t)})`)
        glow.addColorStop(0.4, `rgba(255, 210, 100, ${0.5 * (1 - t)})`)
        glow.addColorStop(1, 'rgba(255, 190, 60, 0)')
        ctx.fillStyle = glow
        ctx.fillRect(x - R * 1.5, y - R * 1.5, R * 3, R * 3)
        // onda que se abre
        ctx.strokeStyle = `rgba(255, 236, 170, ${0.7 * (1 - t)})`
        ctx.lineWidth = 3 * (1 - t) + 1
        ctx.beginPath()
        ctx.arc(x, y, R * (0.4 + 1.1 * t), 0, Math.PI * 2)
        ctx.stroke()
        // el rayo: baja desde arriba de la pantalla en zigzag, con dos ramitas
        if (t < 0.4) {
            const a = 1 - t / 0.4
            const top = -20
            const segs = 9
            const pts = []
            for (let k = 0; k <= segs; k++) {
                const f = k / segs
                const jag = k === 0 || k === segs ? 0 : (seeded(s.seed, k) - 0.5) * R * 1.1
                pts.push([x + jag + (seeded(s.seed, 50) - 0.5) * R * 2 * (1 - f), top + (y - top) * f])
            }
            const path = (list) => { ctx.beginPath(); ctx.moveTo(list[0][0], list[0][1]); for (let i = 1; i < list.length; i++) ctx.lineTo(list[i][0], list[i][1]); ctx.stroke() }
            ctx.lineCap = 'round'
            ctx.lineJoin = 'round'
            ctx.strokeStyle = `rgba(255, 200, 80, ${0.35 * a})`
            ctx.lineWidth = 12
            path(pts)
            if (!quality.low) { // v0.33: con la calidad baja, el brillo ancho y el centro blanco alcanzan
                ctx.strokeStyle = `rgba(255, 236, 160, ${0.8 * a})`
                ctx.lineWidth = 5
                path(pts)
            }
            ctx.strokeStyle = `rgba(255, 255, 255, ${a})`
            ctx.lineWidth = 2
            path(pts)
            for (const from of [3, 6]) { // ramitas
                const [fx, fy] = pts[from]
                const dir = seeded(s.seed, from + 20) > 0.5 ? 1 : -1
                const br = [[fx, fy], [fx + dir * R * 0.5, fy + R * 0.5], [fx + dir * R * 0.7, fy + R * 1.1]]
                ctx.strokeStyle = `rgba(255, 240, 190, ${0.7 * a})`
                ctx.lineWidth = 1.5
                path(br)
            }
            ctx.lineCap = 'butt'
            flash = Math.max(flash, a)
        }
    }
    if (flash > 0) { // la pantalla se aclara un instante
        ctx.fillStyle = `rgba(255, 248, 220, ${0.1 * flash})`
        ctx.fillRect(0, 0, dom.canvas.width, dom.canvas.height)
    }
}

/** Espadas de luz: espadas blancas con guarda dorada, apuntando hacia afuera, con brillo y un anillo tenue. */
function drawBlades(view) {
    const p = state.player
    const lv = gearLv(p, 'blades')
    if (!lv || p.dead) return
    const { world, camX, camY, time } = view
    const u = Math.max(2, Math.round((SIZE * world) / 16))
    const pc = centerOf(p)
    const cx = pc.x * world - camX
    const cy = pc.y * world - camY
    const r = BLADES.radius(lv) * world
    const n = BLADES.count(lv)
    const base = (time / 1000) * BLADES.spin
    // aro propio (Andres: que vuelva, pero que no sea un círculo simple): anillo de segmentos dorados que gira al revés
    // que las espadas, un hilo fino por dentro, un destello blanco que lo recorre y una runa en rombo entre cada espada
    ctx.save()
    const seg = (Math.PI * 2 * r) / (n * 6)
    ctx.lineWidth = u
    ctx.strokeStyle = 'rgba(255, 214, 120, 0.32)'
    ctx.setLineDash([seg * 0.7, seg * 0.3])
    ctx.lineDashOffset = base * r * 0.6
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.lineWidth = Math.max(1, u / 2)
    ctx.strokeStyle = 'rgba(255, 228, 160, 0.14)'
    ctx.beginPath()
    ctx.arc(cx, cy, r - 3 * u, 0, Math.PI * 2)
    ctx.stroke()
    const sh = -base * 0.6
    ctx.lineWidth = u
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)'
    ctx.beginPath()
    ctx.arc(cx, cy, r, sh, sh + 0.45)
    ctx.stroke()
    const pulse = 0.55 + 0.35 * Math.sin(time / 260)
    for (let i = 0; i < n; i++) {
        const a = base + ((i + 0.5) * Math.PI * 2) / n
        const x = Math.round(cx + Math.cos(a) * r)
        const y = Math.round(cy + Math.sin(a) * r)
        ctx.globalAlpha = pulse
        ctx.fillStyle = '#f0b43c'
        ctx.fillRect(x - u, y - 2 * u, 2 * u, 4 * u) // runa en rombo: borde dorado
        ctx.fillRect(x - 2 * u, y - u, 4 * u, 2 * u)
        ctx.fillStyle = '#fff4cf'
        ctx.fillRect(x - u / 2, y - u, u, 2 * u) // centro claro
        ctx.fillRect(x - u, y - u / 2, 2 * u, u)
    }
    ctx.restore()
    for (let i = 0; i < n; i++) {
        const a = base + (i * Math.PI * 2) / n
        const x = cx + Math.cos(a) * r
        const y = cy + Math.sin(a) * r
        const glow = ctx.createRadialGradient(x, y, 0, x, y, u * 7)
        glow.addColorStop(0, 'rgba(255, 236, 170, 0.45)')
        glow.addColorStop(1, 'rgba(255, 210, 110, 0)')
        ctx.fillStyle = glow
        ctx.fillRect(x - u * 7, y - u * 7, u * 14, u * 14)
        ctx.save()
        ctx.translate(x, y)
        ctx.rotate(a) // dibujada a lo largo de +x, con la punta hacia afuera del círculo
        ctx.fillStyle = '#6a4416'
        ctx.fillRect(-5 * u, -0.5 * u, 2 * u, u) // empuñadura
        ctx.fillStyle = '#f0b43c'
        ctx.fillRect(-6 * u, -0.5 * u, u, u) // pomo
        ctx.fillRect(-3 * u, -2 * u, u, 4 * u) // guarda
        ctx.fillStyle = '#ffe9a8'
        ctx.fillRect(-2 * u, -u, 7 * u, 2 * u) // hoja (borde dorado claro)
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(-2 * u, -0.5 * u, 7 * u, u) // centro blanco
        ctx.fillStyle = '#ffe9a8'
        ctx.fillRect(5 * u, -0.5 * u, u, u) // punta
        ctx.restore()
    }
}

// ================= MINIMAPA =================
// Arriba a la derecha, solo en la pradera que da la vuelta: el mapa entero chiquito (pasto y árboles), un recuadro
// con lo que se ve en pantalla, las ratas en rojo, el jefe en violeta, la comida en amarillo, las piezas Excellent
// en celeste y vos en blanco.
const MINIMAP = { css: 240, maxFrac: 0.34, maxH: 0.4, margin: 8, bigFrac: 0.72, bigAlpha: 0.72 } // 240 px de ancho (Andres: más grande), sin pasar del 34% de la pantalla (celulares)
let minimapArt = null // { mapId, canvas }
function minimapBase(mapId) {
    if (minimapArt && minimapArt.mapId === mapId) return minimapArt.canvas
    const grid = Terrain.MAPS[mapId].grid
    const c = document.createElement('canvas')
    c.width = grid[0].length
    c.height = grid.length
    const g = c.getContext('2d')
    if (!g || !g.createImageData) return null
    const img = g.createImageData(c.width, c.height)
    if (!img || !img.data) return null
    // colores del mapa: pasto y árboles en la pradera, piso violeta y vacío en la oscuridad
    const [floor, block] = themeOf(mapId) === 'SHADOW' ? [[60, 48, 78], [10, 5, 20]] : [[64, 118, 52], [22, 58, 26]]
    for (let r = 0; r < c.height; r++)
        for (let k = 0; k < c.width; k++) {
            const col = grid[r][k] === '.' ? block : floor
            const i = (r * c.width + k) * 4
            img.data[i] = col[0]
            img.data[i + 1] = col[1]
            img.data[i + 2] = col[2]
            img.data[i + 3] = 255
        }
    g.putImageData(img, 0, 0)
    minimapArt = { mapId, canvas: c }
    return c
}

function drawMinimap(view) {
    state.minimapBox = null
    if (!Terrain.wraps() || (!state.match && !state.demo)) return setMinimapVar(0)
    const base = minimapBase(state.mapId)
    if (!base) return setMinimapVar(0)
    const k = 1 / (view.cssScale || 1) // px del canvas por px de pantalla
    const W = Terrain.width()
    const H = Terrain.height()
    // tampoco más alto que el 40% de la pantalla, así no llega a los botones táctiles (celular acostado)
    const mw = Math.round(Math.min(MINIMAP.css * k, dom.canvas.width * MINIMAP.maxFrac, dom.canvas.height * MINIMAP.maxH * (W / H)))
    const mh = Math.round(mw * (H / W))
    const x0 = dom.canvas.width - mw - Math.round(MINIMAP.margin * k)
    const y0 = Math.round(MINIMAP.margin * k)
    state.minimapBox = { x: x0, y: y0, w: mw, h: mh } // para que los avisos y la vida de los titanes no lo pisen
    setMinimapVar(Math.round(mw / k + MINIMAP.margin))
    // Andres: manteniendo Tab (o tocando el minimapa en el celular) se agranda en el centro, semitransparente; el juego sigue
    if (state.bigMap) {
        const bw = Math.round(Math.min(dom.canvas.width * MINIMAP.bigFrac, dom.canvas.height * MINIMAP.bigFrac * (W / H)))
        const bh = Math.round(bw * (H / W))
        return paintMinimap(view, base, (dom.canvas.width - bw) / 2, (dom.canvas.height - bh) / 2, bw, bh, k, Math.max(2, Math.round((bw / mw) * 0.6)), MINIMAP.bigAlpha)
    }
    paintMinimap(view, base, x0, y0, mw, mh, k, 1, 0.85)
}

/** Dibuja el minimapa en el recuadro (x0, y0, mw, mh): el terreno, lo que se ve, los bichos y el caballero. */
function paintMinimap(view, base, x0, y0, mw, mh, k, dotK, alpha) {
    const W = Terrain.width()
    const H = Terrain.height()
    const mx = (x) => x0 + ((((x % W) + W) % W) / W) * mw
    const my = (y) => y0 + ((((y % H) + H) % H) / H) * mh
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(base, x0, y0, mw, mh)
    ctx.imageSmoothingEnabled = true
    ctx.globalAlpha = 1
    ctx.strokeStyle = 'rgba(255, 228, 160, 0.8)'
    ctx.lineWidth = Math.max(1, Math.round(k))
    ctx.strokeRect(x0 - 0.5, y0 - 0.5, mw + 1, mh + 1)
    ctx.beginPath()
    ctx.rect(x0, y0, mw, mh)
    ctx.clip()
    // lo que se ve en pantalla (si cruza un borde, el recuadro sigue del otro lado)
    const vw = (dom.canvas.width / view.world / W) * mw
    const vh = (dom.canvas.height / view.world / H) * mh
    const p = state.player
    const pcx = mx(p.x + p.size / 2)
    const pcy = my(p.y + p.size / 2)
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)'
    for (const dx of [-mw, 0, mw]) for (const dy of [-mh, 0, mh]) ctx.strokeRect(pcx - vw / 2 + dx, pcy - vh / 2 + dy, vw, vh)
    const dot = (x, y, r, color) => { ctx.fillStyle = color; ctx.fillRect(Math.round(mx(x) - r), Math.round(my(y) - r), r * 2, r * 2) }
    const r1 = Math.max(1, Math.round(k * dotK))
    if (alpha < 0.85) ctx.globalAlpha = 0.9 // agrandado: los puntos un poco transparentes también
    for (const e of state.enemies) if (e.foe && !e.dead && !e.boss) dot(e.x + e.size / 2, e.y + e.size / 2, r1, 'rgba(255, 80, 70, 0.9)')
    for (const f of state.food) dot(f.x, f.y, r1 + 1, '#ffd34d')
    for (const l of state.loot) dot(l.x, l.y, r1 + 1, '#46e0e6')
    for (const m of state.magnets || []) dot(m.x, m.y, r1 + 1, '#ffffff') // imán: blanco, distinto de gemas y ratas
    for (const boss of state.enemies) if (boss.boss && !boss.dead) dot(boss.x + boss.size / 2, boss.y + boss.size / 2, r1 + 2, '#c27bff')
    ctx.fillStyle = '#10141c'
    ctx.fillRect(Math.round(pcx - r1 - 2), Math.round(pcy - r1 - 2), (r1 + 2) * 2, (r1 + 2) * 2)
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(Math.round(pcx - r1 - 1), Math.round(pcy - r1 - 1), (r1 + 1) * 2, (r1 + 1) * 2)
    ctx.restore()
}

// --mm en el mapa: cuánto ocupa el minimapa a la derecha, así la tira de equipo no se mete debajo
let minimapVar = -1
function setMinimapVar(px) {
    if (px === minimapVar) return
    minimapVar = px
    dom.canvas.parentElement?.style.setProperty('--mm', `${px}px`)
}

/** Tajo de la espada: una media luna blanca y dorada que barre el arco, del tamaño de lo que alcanza el golpe
 * (antes quedaba escondida detrás del caballero). Crece con la espada del equipo, igual que el alcance. */
function drawMelee(view) {
    if (state.slash && drawSlashArc(view, state.slash)) state.slash = null
}

/** Un tajo en media luna; devuelve true cuando ya terminó. pale: el tajo de luz blanca del alma gemela. */
function drawSlashArc(view, sl, pale = false) {
    const t = (view.time - sl.at) / MELEE.fxMs
    if (t < 0 || t >= 1) return t >= 1
    const x = sl.x * view.world - view.camX
    const y = sl.y * view.world - view.camY
    const r = MELEE.reach * (sl.k || 1) * MELEE.fxR * view.world
    const a0 = sl.angle - MELEE.arc / 2
    const sweep = MELEE.arc * Math.min(1, t * 1.8)
    const fade = 1 - t
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    const god = pale ? 0 : godGlow() // Nivel Dios: la espada brilla más (resplandor dorado alrededor del tajo)
    if (god) { ctx.shadowColor = `rgba(255, 210, 90, ${Math.min(1, 0.5 + god) * fade})`; ctx.shadowBlur = Math.min(40, r * 0.4 * god) }
    // media luna rellena: más ancha en el medio, afinada en las puntas
    const inner = r * 0.5
    const steps = 18
    ctx.fillStyle = pale ? `rgba(255, 245, 215, ${0.3 * fade})` : `rgba(255, 214, 120, ${0.32 * fade})`
    ctx.beginPath()
    for (let i = 0; i <= steps; i++) {
        const a = a0 + (sweep * i) / steps
        ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r)
    }
    for (let i = steps; i >= 0; i--) {
        const k = i / steps
        const a = a0 + sweep * k
        const rr = r - (r - inner) * Math.sin(Math.PI * k)
        ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr)
    }
    ctx.closePath()
    ctx.fill()
    ctx.lineCap = 'round'
    ctx.strokeStyle = `rgba(255, 248, 225, ${0.95 * fade})`
    ctx.lineWidth = Math.max(4, r * 0.16)
    ctx.beginPath()
    ctx.arc(x, y, r * 0.92, a0, a0 + sweep)
    ctx.stroke()
    ctx.strokeStyle = pale ? `rgba(255, 225, 150, ${0.7 * fade})` : `rgba(255, 190, 80, ${0.7 * fade})`
    ctx.lineWidth = Math.max(2, r * 0.07)
    ctx.beginPath()
    ctx.arc(x, y, r * 1.06, a0, a0 + sweep)
    ctx.stroke()
    if (sl.max) drawSlashSpikes(x, y, r, a0, sweep, t, sl.fx ?? 1)
    ctx.restore()
    return false
}

/**
 * Dibujo de la estocada de luz: la estocada es una estela blanca con brillo celeste que sale rápida hacia adelante y se
 * apaga. Las ráfagas (solo al máximo) son una corriente eléctrica: cada una es un rayo en zigzag que se redibuja en cada
 * cuadro (por eso tiembla y parpadea), con halo celeste, núcleo blanco y chispitas, que viaja desde lejos, detrás del
 * caballero, hasta su espalda; ahí hay un destello cuando se cierran.
 */
function drawStab(view) {
    if (!state.stabs?.length) return
    state.stabs = state.stabs.filter((st) => (view.time - st.at) / STAB.ms < 1)
    for (const st of state.stabs) drawOneStab(view, st)
}

/** Una estocada; varias pueden estar en pantalla a la vez (cada una termina la suya). */
function drawOneStab(view, st) {
    const t = (view.time - st.at) / STAB.ms
    if (t < 0) return
    const world = view.world
    const x = st.x * world - view.camX
    const y = st.y * world - view.camY
    const start = MELEE.reach * st.k * 0.25 * world
    const w = Math.max(2, STAB.width * world)
    let gusts = false
    const lite = quality.level >= 2 // v0.33: celular que no da: sin el halo ancho y con menos chispas (ver QUALITY)
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    for (const r of st.rays) {
        const c = Math.cos(r.a)
        const s = Math.sin(r.a)
        const far = start + r.len * world
        const flick = 0.75 + Math.random() * 0.25 // parpadeo
        let head, tail, fade, side = 0
        if (r.fwd) {
            // sigue hacia adelante desde la espalda cuando se cierran las de atrás, y las de los costados se juntan en la punta
            const u = (t - STAB.meet) / (1 - STAB.meet)
            if (u <= 0) continue
            const back = -start
            head = back + (far - back) * Math.min(1, u * 1.4)
            tail = Math.max(back, head - (far - back) * 0.6)
            fade = (u < 0.7 ? 1 : 1 - (u - 0.7) / 0.3) * flick
            side = r.side * w * STAB.fwdSide
            if (head - tail < 2) continue
        } else {
            // la ráfaga eléctrica: viaja de lejos hacia la espalda
            gusts = true
            const u = clamp((t - r.lag) / (STAB.meet - r.lag), 0, 1.25)
            if (u <= 0) continue
            head = far - (far - start) * Math.min(1, u)
            tail = Math.min(far, head + (far - start) * STAB.tail)
            if (tail - head < 2) continue
            fade = (u <= 1 ? Math.min(1, u * 3) : 1 - (u - 1) / 0.25) * flick
        }
        // puntos del zigzag: rectos en la punta, más quebrados hacia la cola
        const pts = []
        for (let i = 0; i <= ZAP.segs; i++) {
            const f = i / ZAP.segs
            const along = head + (tail - head) * f
            const lat = r.fwd ? side * (1 - clamp((along + start) / (far + start), 0, 1)) : 0 // en punta: se juntan adelante
            const off = lat + (i === 0 ? 0 : (Math.random() - 0.5) * 2 * w * (0.5 + ZAP.jag * f))
            pts.push([x + c * along - s * off, y + s * along + c * off])
        }
        const path = () => {
            ctx.beginPath()
            ctx.moveTo(pts[0][0], pts[0][1])
            for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1])
        }
        path()
        if (!lite) {
            ctx.strokeStyle = `rgba(90, 170, 255, ${0.35 * fade})` // halo
            ctx.lineWidth = w * 2.6
            ctx.stroke()
        }
        ctx.strokeStyle = `rgba(170, 225, 255, ${0.7 * fade})`
        ctx.lineWidth = w * 1.2
        ctx.stroke()
        ctx.strokeStyle = `rgba(250, 253, 255, ${0.95 * fade})` // núcleo
        ctx.lineWidth = Math.max(1, w * 0.45)
        ctx.stroke()
        // chispitas que saltan de la corriente
        ctx.fillStyle = `rgba(225, 245, 255, ${0.9 * fade})`
        for (let k = 0; k < (lite ? Math.ceil(ZAP.sparks / 2) : ZAP.sparks); k++) {
            const q = pts[1 + Math.floor(Math.random() * (pts.length - 1))]
            const sz = w * (0.5 + Math.random() * 0.6)
            ctx.fillRect(q[0] + (Math.random() - 0.5) * w * 4 - sz / 2, q[1] + (Math.random() - 0.5) * w * 4 - sz / 2, sz, sz)
        }
        // punta brillante
        const pw = w * 0.9
        ctx.fillRect(pts[0][0] - pw, pts[0][1] - pw, pw * 2, pw * 2)
    }
    // destello en la espalda cuando se cierran las ráfagas
    const m = gusts ? 1 - Math.abs(t - STAB.meet) / 0.12 : 0
    if (m > 0) {
        const bx = x - Math.cos(st.angle) * start
        const by = y - Math.sin(st.angle) * start
        const g = ctx.createRadialGradient(bx, by, 0, bx, by, w * 6)
        g.addColorStop(0, `rgba(255, 255, 255, ${0.9 * m})`)
        g.addColorStop(1, 'rgba(120, 190, 255, 0)')
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.arc(bx, by, w * 6, 0, Math.PI * 2)
        ctx.fill()
    }
    ctx.restore()
}

/**
 * Remate del espadazo al máximo (espada en nivel 5, y siempre en la Demo automática; diseño propio, en la línea del
 * aura con puntas): puntas doradas que salen del borde del arco y se estiran mientras se apagan, y chispas en la punta.
 */
const SLASH_MAX = { spikes: 9, len: 0.42, sparks: 5 }
function drawSlashSpikes(x, y, r, a0, sweep, t, fx = 1) {
    const grow = Math.min(1, t * 2.2) * (0.5 + 0.5 * fx) // v0.31: menos puntas y más cortas con la espada 5; todas en la 10
    const fade = 1 - t
    const spikes = fxCount(SLASH_MAX.spikes, fx, 3)
    for (let i = 0; i < spikes; i++) {
        const k = (i + 0.5) / spikes
        if (k * MELEE.arc > sweep) break
        const a = a0 + k * MELEE.arc
        const long = i % 2 ? 0.6 : 1
        const r0 = r * 1.08
        const r1 = r0 + r * SLASH_MAX.len * long * grow * Math.sin(Math.PI * k) ** 0.5
        const w = 0.05 * (i % 2 ? 0.7 : 1)
        ctx.fillStyle = `rgba(255, ${i % 2 ? 236 : 205}, ${i % 2 ? 170 : 95}, ${0.85 * fade})`
        ctx.beginPath()
        ctx.moveTo(x + Math.cos(a - w) * r0, y + Math.sin(a - w) * r0)
        ctx.lineTo(x + Math.cos(a) * r1, y + Math.sin(a) * r1)
        ctx.lineTo(x + Math.cos(a + w) * r0, y + Math.sin(a + w) * r0)
        ctx.closePath()
        ctx.fill()
    }
    // chispas en la punta del arco
    const tip = a0 + sweep
    const sparks = fxCount(SLASH_MAX.sparks, fx, 1)
    for (let i = 0; i < sparks; i++) {
        const d = r * (1 + 0.25 * grow * (i / sparks + 0.3))
        const a = tip + (i - sparks / 2) * 0.07
        ctx.fillStyle = `rgba(255, 250, 220, ${fade})`
        ctx.fillRect(x + Math.cos(a) * d - 1.5, y + Math.sin(a) * d - 1.5, 3, 3)
    }
}

// ================= GEMAS DE EXPERIENCIA =================
// Cada bicho que matás deja su experiencia en el piso como una gema. Al pasar cerca, las gemas saltan un poquito
// hacia atrás y salen volando hacia el caballero, como un imán; cada una suena con un tono un poco más agudo que la
// anterior si las juntás seguidas. De vez en cuando aparece un imán 🧲: al tocarlo, todas las gemas del mapa vienen.
const GEM = {
    magnet: 0.05, // radio en el que empiezan a volar hacia vos: hay que pasar cerca (antes 0,11 y lo que matabas con la espada se juntaba solo, sin verse en el piso)
    restMs: 600, // recién caída, la gema queda en el piso al menos esto antes de volar (salvo con el imán o el jefe)
    pick: 0.022, // se juntan al llegar acá
    hop: 0.18, // salto hacia atrás al empezar a volar
    accel: 3.2, // aceleración hacia vos
    maxSpeed: 1.7, // fracción del mapa por segundo
    max: 360, // como mucho estas en el piso: las que sobran se suman a la más cercana
    chainMs: 450, // si juntás otra antes de esto, la cadena de tonos sigue subiendo
    tiers: { small: '#5fd8ff', mid: '#6dff8a', big: '#ff5d8f' }, // celeste, verde y rosa: según el bicho
}
const MAGNET = {
    // igual en todos los modos (Andres: las gemas y el imán son mecánica básica del juego)
    firstMs: 30000, // el primero aparece a los 30 s
    everyMs: 45000, // y después uno cerca del caballero cada 45 s (si no hay otro en el piso)
    lifeMs: 40000, // si no lo agarrás, desaparece
    pick: 0.05,
}
const gemTier = (v) => (v.boss || v.elite ? 'big' : v.big || v.special || (v.kind && v.kind !== 'rat') ? 'mid' : 'small')

/** Deja la experiencia del bicho en el piso: una gema (los titanes dejan un puñado, desparramadas). */
function dropGems(victim, value, now) {
    const n = victim.boss ? 10 : 1
    const tier = gemTier(victim)
    const cx = victim.x + victim.size / 2
    const cy = victim.y + victim.size / 2
    for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2
        const r = n > 1 ? victim.size * (0.2 + Math.random() * 0.5) : 0
        addGem(cx + Math.cos(a) * r, cy + Math.sin(a) * r, value / n, tier, now)
    }
}

function addGem(x, y, v, tier, now) {
    const gems = state.gems
    if (gems.length >= GEM.max) { // muchas en el piso: se suma a la más cercana (no se pierde nada)
        let best = gems[0]
        let bd = Infinity
        for (const g of gems) {
            const d = Math.abs(g.x - x) + Math.abs(g.y - y)
            if (d < bd) { bd = d; best = g }
        }
        best.v += v
        if (tier === 'big' || (tier === 'mid' && best.tier === 'small')) best.tier = tier
        return
    }
    gems.push({ x, y, v, tier, at: now, seed: Math.random() * 10, fly: false, speed: 0 })
}

/** Suma experiencia y sube de nivel si corresponde (lo mismo que antes pasaba al matar). */
function gainXp(amount) {
    const p = state.player
    if (!p || !state.practice) return
    gainMaster(amount) // el master level suma en paralelo, con la gema entera
    if (state.run && amount > 0) state.run.xp += amount // contador de la partida
    let xp = (state.xp || 0) + amount
    let lv = p.level
    const max = maxLevelNow()
    while (lv < max && xp >= xpToNextNow(lv)) { xp -= xpToNextNow(lv); lv++ }
    if (lv !== p.level) setPlayerLevel(lv, demoStageText(lv))
    state.xp = lv >= max ? 0 : xp
}

/** Suma al master level (solo en Nueva partida; en AFK, el 33%). Se guarda enseguida para no perderlo. */
function gainMaster(amount) {
    if (state.demo || !state.waves || master.lv >= MASTER.max || !(amount > 0)) return
    master.xp += amount * (afkOn() ? MASTER.afk : 1)
    let up = 0
    while (master.lv < MASTER.max && master.xp >= masterNeed(master.lv)) {
        master.xp -= masterNeed(master.lv)
        master.lv++
        up++
    }
    if (master.lv >= MASTER.max) master.xp = 0
    saveMaster()
    if (!up) return
    if (state.match) state.match.masterUp = (state.match.masterUp || 0) + up
    // ¿desbloqueaste algo del Inventario con esta subida?
    const fresh = INV_SLOTS.flatMap((slot) => INV[slot]).filter((it) => it.ml > master.lv - up && it.ml <= master.lv)
    if (fresh.length) {
        const names = fresh.map((it) => it.name).join(', ')
        showMapMessage(L(`⭐ Master level ${master.lv}! 🔓 New in the Inventory: ${names}`, `⭐ ¡Master level ${master.lv}! 🔓 Nuevo en el Inventario: ${names}`, `⭐ Master Lv.${master.lv}！ 🔓 インベントリに新しいアイテム：${names}`), 5000)
        sound?.pickup?.()
    } else showMapMessage(L(`⭐ Master level ${master.lv}!`, `⭐ ¡Master level ${master.lv}!`, `⭐ Master Lv.${master.lv}！`), 2500)
    nickDialog.refresh()
}

/** Línea del master level para el fin de la partida: nivel, cuánto subió y cuánto falta. */
function masterLine() {
    const up = state.match?.masterUp || 0
    const gained = up ? ` (+${up})` : ''
    if (master.lv >= MASTER.max) return L(`⭐ Master level ${master.lv}${gained} · max`, `⭐ Master level ${master.lv}${gained} · máximo`, `⭐ Master Lv.${master.lv}${gained} · 最大`)
    return L(`⭐ Master level ${master.lv}${gained} · ${Math.floor(master.xp)}/${masterNeed(master.lv)} XP to the next`, `⭐ Master level ${master.lv}${gained} · ${Math.floor(master.xp)}/${masterNeed(master.lv)} XP para el siguiente`, `⭐ Master Lv.${master.lv}${gained} · 次まで ${Math.floor(master.xp)}/${masterNeed(master.lv)} XP`)
}

/** Gemas que vuelan hacia el caballero, imanes que aparecen y se juntan. */
function gemRules(now, dt) {
    const p = state.player
    if (!p || !state.gems) return
    // imanes: aparecen cada tanto cerca del caballero, en todos los modos, y se van si no los agarrás
    state.magnets = state.magnets.filter((m) => now - m.at < MAGNET.lifeMs)
    if (!p.dead && !state.over && !state.magnets.length && now >= (state.magnetAt || 0)) {
        state.magnetAt = now + MAGNET.everyMs
        const a = Math.random() * Math.PI * 2
        const spot = Terrain.nearestSpot(p.x + Math.cos(a) * 0.14, p.y + Math.sin(a) * 0.14, SIZE)
        state.magnets.push({ x: spot.x + SIZE / 2, y: spot.y + SIZE / 2, at: now, seed: Math.random() * 10, magnet: true })
    }
    if (p.dead) return
    const cx = p.x + p.size / 2
    const cy = p.y + p.size / 2
    const mag = state.magnets.find((m) => Math.hypot(m.x - cx, m.y - cy) < MAGNET.pick)
    if (mag) {
        state.magnets = state.magnets.filter((m) => m !== mag)
        for (const g of state.gems) if (!g.fly) { g.fly = true; g.speed = 0; g.mag = true } // todas, desde cualquier lado del mapa
        sound?.magnet?.()
        showMapMessage(L('🧲 Magnet! Every gem is coming to you', '🧲 ¡Imán! Todas las gemas vienen a vos'), 2200)
    }
    let got = 0
    let gotXp = 0
    let gotMag = 0
    const keep = []
    for (const g of state.gems) {
        const dx = cx - g.x
        const dy = cy - g.y
        const d = Math.hypot(dx, dy) || 1e-6
        if (!g.fly && d < GEM.magnet && now - g.at >= GEM.restMs) { g.fly = true; g.speed = -GEM.hop } // saltito hacia atrás y sale volando
        if (g.fly) {
            g.speed = Math.min(GEM.maxSpeed, g.speed + GEM.accel * dt)
            const step = Math.min(d, g.speed * dt)
            g.x += (dx / d) * step
            g.y += (dy / d) * step
            if (d - step < GEM.pick) { got++; gotXp += g.v; if (g.mag) gotMag++; continue }
        }
        keep.push(g)
    }
    state.gems = keep
    if (!got) return
    const c = state.gemChain
    c.n = now - c.at < GEM.chainMs ? c.n + got : 0
    c.at = now
    // Andres: la gema normal suena fija y bajita (no molesta jugando); las que trae el imán, en cadena que sube de tono
    if (gotMag) sound?.gemMagnet?.(c.n)
    else sound?.gem?.()
    gainXp(gotXp)
}

const GEM_ART = ['..1..', '.122.', '12223', '.233.', '..3..'] // un rombo de 5x5: 1 brillo, 2 color, 3 sombra
const shade = (hex, k) => {
    const n = parseInt(hex.slice(1), 16)
    const f = (c) => Math.max(0, Math.min(255, Math.round(c * k)))
    return `rgb(${f(n >> 16)}, ${f((n >> 8) & 255)}, ${f(n & 255)})`
}
const GEM_COLORS = Object.fromEntries(Object.entries(GEM.tiers).map(([t, hex]) => [t, { 1: '#ffffff', 2: hex, 3: shade(hex, 0.55) }]))
/** v0.31: un dibujo de píxeles (filas de letras, '.' vacío) en un lienzo chico, guardado por nombre y tamaño. */
const PIXEL_SPRITES = new Map()
function pixelSprite(art, colors, u, name) {
    const key = `${name}@${u}`
    let cv = PIXEL_SPRITES.get(key)
    if (cv) return cv
    cv = document.createElement('canvas')
    cv.width = Math.max(...art.map((row) => row.length)) * u
    cv.height = art.length * u
    const g = cv.getContext('2d')
    for (let r = 0; r < art.length; r++)
        for (let c = 0; c < art[r].length; c++) {
            const ch = art[r][c]
            if (ch === '.') continue
            g.fillStyle = colors[ch]
            g.fillRect(c * u, r * u, u, u)
        }
    PIXEL_SPRITES.set(key, cv)
    return cv
}
function drawGems(view) {
    if (!state.gems?.length && !state.magnets?.length) return
    const u = Math.max(1, Math.round((SIZE * view.world) / 22))
    const W = dom.canvas.width
    const H = dom.canvas.height
    for (const g of state.gems) {
        const x = Math.round(g.x * view.world - view.camX)
        const y = Math.round(g.y * view.world - view.camY)
        if (x < -20 || y < -20 || x > W + 20 || y > H + 20) continue
        const big = g.tier === 'big' ? 2 : 1
        const bob = g.fly ? 0 : Math.round(Math.sin(view.time / 260 + g.seed) * 1.2) * u
        const uu = u * big
        // v0.31: la gema se dibuja una vez por color y tamaño y después se pega (antes, hasta 13 cuadraditos cada una)
        ctx.drawImage(pixelSprite(GEM_ART, GEM_COLORS[g.tier], uu, `gem:${g.tier}`), x - 2 * uu, y + bob - 2 * uu)
    }
    // imán: herradura azul y roja con las puntas grises, que late y brilla blanco
    const mu = Math.max(2, Math.round((SIZE * view.world) / 14))
    for (const m of state.magnets) {
        const x = Math.round(m.x * view.world - view.camX)
        const y = Math.round(m.y * view.world - view.camY)
        if (x < -40 || y < -40 || x > W + 40 || y > H + 40) continue
        const left = MAGNET.lifeMs - (view.time - m.at)
        if (left < 4000 && Math.floor(view.time / 150) % 2) continue
        const bob = Math.round(Math.sin(view.time / 280 + m.seed) * 1.5) * mu
        const pulse = 0.35 + 0.2 * Math.sin(view.time / 160)
        const glow = ctx.createRadialGradient(x, y + bob, 0, x, y + bob, mu * 9)
        glow.addColorStop(0, `rgba(255, 255, 255, ${pulse})`)
        glow.addColorStop(1, 'rgba(255, 255, 255, 0)')
        ctx.fillStyle = glow
        ctx.fillRect(x - mu * 9, y + bob - mu * 9, mu * 18, mu * 18)
        ctx.fillStyle = 'rgba(0,0,0,.35)'
        ctx.fillRect(x - mu * 5, y + mu * 6, mu * 10, mu)
        ctx.drawImage(pixelSprite(MAGNET_ART, MAGNET_COLORS, mu, 'magnet'), x - 6 * mu, y + bob - 5 * mu)
    }
}
// v0.29 (Andres): imán propio en pixel art, herradura con un brazo azul y el otro rojo, puntas grises y borde
// oscuro, así no se confunde con las gemas ni con la comida
const MAGNET_ART = [
    '..oooooooo..',
    '.ohhBBkRRro.',
    'ohBBBBRRRRro',
    'ohBbooooRRro',
    'ohBbo..oRRro',
    'ohBbo..oRRro',
    'ohBbo..oRRro',
    'ooooo..ooooo',
    'owGgo..owGgo',
    'oGGgo..oGGgo',
    'ooooo..ooooo',
]
const MAGNET_COLORS = {
    o: '#24161c', // borde
    B: '#2f7fd6', b: '#1d4f9a', h: '#8fd0ff', // brazo azul
    R: '#e2343a', r: '#9c1d24', k: '#ff9a9a', // brazo rojo
    G: '#b4bcc6', g: '#7c8591', w: '#eef2f6', // puntas grises
}

/** Enemigos pegados a vos: te sacan vida cada FOE.tickMs mientras te tocan (el doble los del elemento del escenario). */
function contactRules(now) {
    const p = state.player
    if (!state.waves || !p || p.dead) return
    const pc = { x: p.x + p.size / 2, y: p.y + p.size / 2 }
    for (const e of state.enemies) {
        if (!e.foe || e.dead) continue
        const d = Math.hypot(e.x + e.size / 2 - pc.x, e.y + e.size / 2 - pc.y)
        if (d > touchDist(e, p) * 1.15 || now < (e.biteAt || 0)) continue
        if (now < (p.mercyUntil || 0)) continue // recién mordido: un instante en que no te vuelven a morder
        e.biteAt = now + FOE.tickMs
        if (!Combat.canBeHit(p, now)) continue // rodando o recién reaparecido: no te toca
        p.mercyUntil = now + (state.demo ? FOE.demoMercyMs : FOE.mercyMs * earlyK(now, EARLY.mercy))
        // el daño extra de las grandes y las élites ya viene en e.dmg (RAT_TIER)
        const power = (e.boss ? BOSS.power : 1) * (e.dmg || 1) * (1 - gearBonus(p, 'shield')) * (1 - invRed(p))
        // en la demo el caballero está al máximo y las ratas son de nivel bajo: cada mordida saca una parte fija
        // de su vida, así la barra baja de verdad cuando lo rodean
        const dmg = state.demo
            ? Math.max(1, Math.round(p.maxHp * DEMO.hurt.bite * (1 + (DEMO.pressure.bite - 1) * demoPressure(now)) * (e.dmg || 1) * (1 - gearBonus(p, 'shield'))))
            : Math.max(1, Math.round(Combat.damage(e.element, p.element, e.level, power * (e.pw || 1)) * (e.boss ? FOE.bossTouch : FOE.touch * earlyK(now, EARLY.bite))))
        p.hp = Math.max(0, p.hp - dmg)
        p.lastHitAt = now
        const killed = p.hp === 0
        if (killed) p.dead = true
        if (!e.boss) sound?.bite?.() // crujido de dientes
        landHit(p, dmg, killed, e.id, e.elite ? Combat.ADVANTAGE : 1, now) // la mordida de una élite se marca como golpe fuerte
        if (p.dead) return
        if (e.special && !state.demo) applyHex(p, e.element, now) // en la demo las de colores no dejan efectos
    }
}

/** Demo automática: los números del AFK Experto, cada vez más torpes desde bot.clumsyAt (0 = Experto, 1 = muy torpe). */
function demoBotCfg(now) {
    const b = state.demo.bot
    const cfg = afkCfg(DEMO.bot.rank)
    const c = clamp((now - b.clumsyAt) / DEMO.bot.rampMs, 0, 1)
    b.clumsy = c
    cfg.bossFood = 0.5 * (1 - c) // con los titanes encima también va a comer (el AFK no; se olvida cuando se pone torpe)
    cfg.rollOften = DEMO.bot.rollOften * (1 - 0.5 * c) // rueda seguido desde el arranque (torpe, un poco menos)
    if (c <= 0) return cfg
    const less = 1 - c
    return {
        ...cfg,
        thinkMs: [cfg.thinkMs[0] + 330 * c, cfg.thinkMs[1] + 660 * c], // reacciona cada vez más tarde
        wrong: 0.45 * c, // se distrae y va para cualquier lado
        danger: cfg.danger * less, // deja de esquivar los mordiscos…
        crowd: cfg.crowd * less - 8 * c, // …y se mete en los montones
        heal: cfg.heal * less, // se olvida de comer
        roll: cfg.roll * less,
        panic: cfg.panic * less,
        ultNear: cfg.ultNear + 30 * c, // tira el ultimate muy tarde
        ultLateMs: cfg.ultLateMs + 2500 * c,
        idle: 0.18 * c, // se queda quieto, tildado, en medio de la horda
        idleMs: 900 + 900 * c,
    }
}

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X']
const roman = (n) => (n > 10 ? 'X'.repeat(Math.floor(n / 10)) : '') + (ROMAN[(n % 10) - 1] || (n >= 10 && n % 10 === 0 ? '' : String(n)))
/** Nivel Dios: cuánto más brilla el caballero de la Demo automática (0 sin Nivel Dios). Solo visual. */
const godGlow = () => (state.demo?.god ? DEMO.god.glow * Math.min(state.demo.god.lv, DEMO.god.maxGlow) : 0)

/** Demo automática: cada 60 a 90 s, un level up de mentira al Nivel Dios siguiente (cartel y sonido; no cambia stats). */
function demoGodRules(now) {
    const g = state.demo?.god
    const p = state.player
    if (!g || !p || p.dead || state.over) return
    const gap = () => DEMO.god.everyMs[0] + Math.random() * (DEMO.god.everyMs[1] - DEMO.god.everyMs[0])
    if (!g.nextAt) g.nextAt = now + gap()
    if (g.pickAt && now >= g.pickAt && !state.choice) { g.pickAt = 0; openGodPick() }
    if (now < g.nextAt) return
    g.lv++
    g.at = now
    g.nextAt = now + gap()
    sound?.levelUp?.()
    p.ringAt = now // el anillo de luz vuelve a abrirse con su destello, como al subir de nivel
    state.godIntro = { at: performance.now(), name: `${L('GOD LEVEL', 'NIVEL DIOS')} ${roman(g.lv)}`, cfg: MAP_INTRO.GOD }
    g.pickAt = now + MAP_INTRO.inMs + MAP_INTRO.holdMs + MAP_INTRO.outMs // v0.29: al terminar el cartel, la elección
}

// v0.29 (Andres): al subir de Nivel Dios la partida se pausa y hay que elegir una de 3 mejoras. Por ahora es solo
// visual: cada una lleva su propio Nivel Dios y se anuncia, pero no cambia nada del juego. En la Demo el bot espera
// unos segundos (DEMO.god.pickMs) y elige una al azar.
const GOD_UPS = [
    { id: 'guardian', icon: '✨', name: () => L(`Divine guardian`, `Guardián divino`, `聖なる守護者`) },
    { id: 'thrust', icon: '⚔️', name: () => L(`Light thrust`, `Estocada`, `光の突き`) },
    { id: 'roll', icon: '🌀', name: () => L(`Roll`, `Rodada`, `ローリング`) },
]
const demoAuto = () => Boolean(state.demo && !state.demo.manual)

/** Abre la elección de Nivel Dios (usa la misma ventana que la elección de equipo, que pausa la partida). */
function openGodPick() {
    const g = state.demo?.god
    if (!g || !dom.gearPick) return
    clearInput()
    g.ups ??= {}
    state.choice = GOD_UPS.map((u) => ({ god: u.id }))
    state.choice.god = true
    dom.gearCards.textContent = ''
    GOD_UPS.forEach((u, i) => {
        const now = g.ups[u.id] || 0
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'gear-card gear-card--god'
        btn.style.setProperty('--el-rgb', '255, 190, 70')
        btn.innerHTML = `<span class="gear-key">${i + 1}</span>`
            + `<span class="gear-icon">${u.icon}</span>`
            + `<span class="gear-name">${u.name()}</span>`
            + `<span class="gear-note">${L(`Up to god level ${now + 1}`, `Sube a Nivel Dios ${now + 1}`, `神レベル${now + 1}へ`)}</span>`
        btn.addEventListener('click', () => { if (!demoAuto()) pickGod(i) }) // en la Demo elige el bot
        dom.gearCards.appendChild(btn)
    })
    const title = dom.gearPick.querySelector('.gear-pick-title')
    if (title) title.textContent = L(`God level ${roman(g.lv)}! Pick an upgrade`, `¡Nivel Dios ${roman(g.lv)}! Elegí una mejora`, `神レベル${roman(g.lv)}！強化を1つ選んでください`)
    dom.gearPick.classList.add('is-god')
    dom.gearPick.hidden = false
    unrollPick()
    if (!demoAuto()) dom.gearCards.firstChild?.focus?.()
}

/** Elige una mejora de Nivel Dios (solo visual por ahora) y sigue la partida. */
function pickGod(i) {
    const g = state.demo?.god
    const opt = state.choice?.[i]
    if (!g || !opt?.god) return
    const u = GOD_UPS.find((x) => x.id === opt.god)
    g.ups[u.id] = (g.ups[u.id] || 0) + 1
    const card = dom.gearCards.children[i]
    card?.classList.add('is-picked')
    sound?.upgrade?.()
    closeGearPick()
    showMapMessage(L(`${u.icon} ${u.name()}: god level ${g.ups[u.id]}`, `${u.icon} ${u.name()}: Nivel Dios ${g.ups[u.id]}`, `${u.icon} ${u.name()}：神レベル${g.ups[u.id]}`), 3000)
}

/** Demo: con la elección de Nivel Dios abierta, el bot tarda unos segundos y elige una al azar (ts: hora real). */
function demoGodPick(ts) {
    const g = state.demo?.god
    if (!g) return
    if (!g.choiceAt) g.choiceAt = ts + DEMO.god.pickMs[0] + Math.random() * (DEMO.god.pickMs[1] - DEMO.god.pickMs[0])
    if (ts < g.choiceAt) return
    g.choiceAt = 0
    pickGod(Math.floor(Math.random() * GOD_UPS.length))
}

/**
 * Alma gemela iluminada, el "soldado ángel" (idea de Andres; diseño propio): cada vez que la vida del paladín baja a
 * rojo (la misma zona de LOW_HP que la música Crisis y el borde rojo), el caballero se divide y una copia suya hecha de
 * luz sale de él y lo ayuda contra lo más cercano (ratas o titanes). Pega flojo a propósito (Andres: "que no sea super
 * fuerte para que no sea injusto"). Se va con un destello cuando la vida sale del rojo, al morir o al terminar.
 */
function angelRules(now) {
    const p = state.player
    const cfg = ANGEL
    if (!p) return
    const pc = { x: p.x + p.size / 2, y: p.y + p.size / 2 }
    let sh = state.angel
    if (!sh) {
        // Andres (v0.25): sale al usar el Ultimate (ver castUltimate), ya no con poca vida
        if (!state.angelCall || p.dead || state.over) return
        state.angelCall = false
        // la división: destello de luz, el anillo que se abre y el sonido de desenvainar
        const side = Math.random() < 0.5 ? -1 : 1
        sh = state.angel = { at: now, x: pc.x, y: pc.y, fromX: pc.x, fromY: pc.y, side, dir: p.dir, face: p.face || 0, nextAt: now + cfg.splitMs, swingAt: -Infinity, movingUntil: 0, endAt: null, slash: null }
        state.flash = { at: now, ms: 600, rgb: '255, 246, 220' }
        p.ringAt = now
        sound?.unsheath?.()
        if (!state.angelShown) showMapMessage(L('✨ Divine guardian!', '✨ ¡Guardián divino!'), 2200) // el cartel, solo la primera vez
        state.angelShown = true
        return
    }
    if (sh.endAt != null) {
        if (now - sh.endAt > cfg.fadeMs) { sh.el?.remove(); state.angel = null }
        return
    }
    if (sh.dying) { // Andres v0.27: se eleva temblando y lleno de luz, y explota
        if (now - sh.dying.at >= cfg.dieMs) angelBlast(p, sh, now)
        return
    }
    if (p.dead || state.over) {
        sh.endAt = now // se va con un destello (ver drawShadowKnight)
        sound?.pickup?.()
        return
    }
    if (now >= (state.angelUntil || 0)) { // se le acabó el tiempo: muere (Andres v0.27)
        sh.dying = { at: now }
        sh.slash = null
        sound?.cloneDeath?.()
        return
    }
    if (now - sh.at < cfg.splitMs) {
        // sale del caballero hacia su costado
        const k = (now - sh.at) / cfg.splitMs
        const ease = 1 - (1 - k) ** 3
        const sideA = (p.face || 0) + sh.side * Math.PI / 2
        sh.x = sh.fromX + Math.cos(sideA) * cfg.side * ease
        sh.y = sh.fromY + Math.sin(sideA) * cfg.side * ease
        return
    }
    // va hacia el enemigo vivo más cercano al caballero (lo cuida), por el costado contrario
    let t = null
    let best = cfg.guard
    for (const e of state.enemies) {
        if (e.dead) continue
        const d = Math.hypot(e.x + e.size / 2 - pc.x, e.y + e.size / 2 - pc.y)
        if (d < best) { best = d; t = e }
    }
    let goal
    let tc = null
    let reach = 0
    if (t) {
        tc = { x: t.x + t.size / 2, y: t.y + t.size / 2 }
        const toT = Math.atan2(tc.y - pc.y, tc.x - pc.x)
        reach = MELEE.reach * slashK(p) + t.size * 0.35
        goal = { x: tc.x - Math.cos(toT + sh.side * 1.1) * reach * 0.7, y: tc.y - Math.sin(toT + sh.side * 1.1) * reach * 0.7 }
    } else {
        const sideA = (p.face || 0) + sh.side * Math.PI / 2 // sin nadie cerca, se queda al lado del caballero
        goal = { x: pc.x + Math.cos(sideA) * cfg.side, y: pc.y + Math.sin(sideA) * cfg.side }
    }
    const dx = goal.x - sh.x
    const dy = goal.y - sh.y
    const dist = Math.hypot(dx, dy)
    const step = cfg.speed * (1000 / 60) / 1000
    if (dist > 0.004) {
        const m = Math.min(dist, step)
        sh.x += (dx / dist) * m
        sh.y += (dy / dist) * m
        sh.movingUntil = now + 120
        sh.dir = dirRow(Math.atan2(dy, dx))
    }
    if (!t) return
    const dT = Math.hypot(tc.x - sh.x, tc.y - sh.y)
    if (dT > reach || now < sh.nextAt || !Combat.canBeHit(t, now)) return
    // tajo de luz: una parte chica del daño del espadazo del caballero
    const angle = Math.atan2(tc.y - sh.y, tc.x - sh.x)
    sh.nextAt = now + cfg.everyMs
    sh.swingAt = now
    sh.dir = dirRow(angle)
    sh.slash = { at: now, angle, x: sh.x, y: sh.y, k: slashK(p), max: false }
    const power = MELEE.power * swingSlow(p) * powerOf(p, now, 'sword') * cfg.power * angelK(p)
    const dmg = Combat.damage(p.element, t.element, p.level, power * powerScale(p.level))
    t.hp = Math.max(0, t.hp - dmg)
    t.lastHitAt = now
    const killed = t.hp === 0
    if (killed) t.dead = true
    sound?.slash?.(true)
    landHit(t, dmg, killed, p.id, 1, now)
}

/** El guardián divino explota al morir: pega a las ratas y titanes del círculo (cuenta en el DPS) y deja el sello de luz. */
function angelBlast(p, sh, now) {
    const cfg = ANGEL
    sh.dying = null
    sh.endAt = now
    sh.died = true
    const c = { x: sh.x, y: sh.y }
    const k = angelK(p) // v0.31: más chica y floja con el casco bajo; la de la Demo con el casco 10
    const r = cfg.blastR * (0.6 + 0.4 * k)
    for (const e of [...state.enemies]) {
        if (e.dead || !Combat.canBeHit(e, now)) continue
        const ec = centerOf(e)
        if (Math.hypot(ec.x - c.x, ec.y - c.y) <= r + e.size * 0.4) powerHit(p, e, cfg.blastPower * k, now)
    }
    ;(state.angelBlasts ||= []).push({ x: c.x, y: c.y, blastAt: now, blastR: r, blastMs: cfg.blastMs, seed: Math.random() * 1000 })
    state.flash = { at: now, ms: 450, rgb: '255, 244, 210' }
    state.shakeAt = now
    sound?.holyBlast?.()
}

/** El alma gemela: la misma figura del caballero (alas, armadura y espada) hecha de luz blanca y dorada, translúcida. */
function drawShadowKnight(view) {
    if (state.angelBlasts?.length) { // las explosiones del guardián al morir (siguen aunque él ya se fue)
        state.angelBlasts = state.angelBlasts.filter((b) => view.time - b.blastAt < b.blastMs)
        for (const b of state.angelBlasts) drawDashBlast(b, view, b.x * view.world - view.camX, b.y * view.world - view.camY)
    }
    const sh = state.angel
    const p = state.player
    if (!sh || !p) return
    const cfg = ANGEL
    const t = view.time
    const s = p.size * view.world
    const vs = p.scale * SPRITE_ZOOM
    const shake = sh.dying ? Math.sin(view.time * 0.09) * s * 0.05 * clamp((view.time - sh.dying.at) / ANGEL.dieMs, 0, 1) : 0
    const cx = sh.x * view.world - view.camX + shake
    const feet = (sh.y - p.size / 2) * view.world - view.camY + s * 0.95
    const born = clamp((t - sh.at) / cfg.splitMs, 0, 1)
    const gone = sh.endAt != null ? clamp((t - sh.endAt) / cfg.fadeMs, 0, 1) : 0
    // muriendo (Andres v0.27): sube, tiembla y se llena de luz; al explotar se apaga más rápido
    const dk = sh.dying ? clamp((t - sh.dying.at) / cfg.dieMs, 0, 1) : sh.died ? 1 : 0
    const alpha = born * (1 - (sh.died ? Math.min(1, gone * 2.2) : gone))
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    // luz en el piso
    const g = ctx.createRadialGradient(cx, feet, 0, cx, feet, s * 0.7)
    g.addColorStop(0, `rgba(255, 236, 180, ${0.4 * alpha})`)
    g.addColorStop(1, 'rgba(255, 236, 180, 0)')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.ellipse(cx, feet, s * 0.7, s * 0.2, 0, 0, Math.PI * 2)
    ctx.fill()
    // división: un anillo de luz que se abre desde el caballero; al irse, otro anillo y chispas que suben
    const ring = (x, y, k, a) => {
        ctx.strokeStyle = `rgba(255, 250, 235, ${a})`
        ctx.lineWidth = Math.max(2, s * 0.06 * (1 - k))
        ctx.beginPath()
        ctx.ellipse(x, y, s * (0.2 + 1.1 * k), s * (0.07 + 0.38 * k), 0, 0, Math.PI * 2)
        ctx.stroke()
    }
    if (t - sh.at < cfg.splitMs) {
        const k = (t - sh.at) / cfg.splitMs
        const px = (p.x + p.size / 2) * view.world - view.camX
        const pf = p.y * view.world - view.camY + s * 0.95
        ring(px, pf, k, 0.9 * (1 - k))
    }
    if (gone > 0) {
        ring(cx, feet, gone, 0.9 * (1 - gone))
        for (let i = 0; i < 14; i++) {
            const a = i * 2.4 + sh.at
            const r = s * (0.15 + 0.5 * gone) * (0.6 + 0.4 * Math.sin(i * 1.7))
            const up = s * vs * 1.2 * gone * (0.5 + (i % 4) / 6)
            const sz = Math.max(2, s * 0.05 * (1 - gone))
            ctx.fillStyle = `rgba(255, ${235 + (i % 3) * 8}, 210, ${1 - gone})`
            ctx.fillRect(Math.round(cx + Math.cos(a) * r - sz / 2), Math.round(feet - s * 0.4 + Math.sin(a) * r * 0.4 - up), sz, sz)
        }
    }
    ctx.restore()
    if (sh.slash) {
        if (drawSlashArc(view, sh.slash, true)) sh.slash = null
    }
    if (alpha <= 0.01) return
    // flota como el caballero y lleva sus mismas alas, de luz; muriendo, se eleva (Andres v0.27)
    const lift = flightLift(p, s * vs, t) + s * vs * 0.28 * dk ** 1.5
    if (dk > 0 && !sh.died) { // rayos de luz que le salen del cuerpo, cada vez más largos, y el centro que se enciende
        const by = feet - lift - s * vs * 0.55
        ctx.save()
        ctx.globalCompositeOperation = 'lighter'
        for (let i = 0; i < 12; i++) {
            const a = i * (Math.PI / 6) + sh.at * 0.001 + t * 0.0012
            const len = s * vs * (0.25 + 1.1 * dk) * (0.55 + 0.45 * Math.abs(Math.sin(i * 1.9 + t * 0.02)))
            const g = ctx.createLinearGradient(cx, by, cx + Math.cos(a) * len, by + Math.sin(a) * len)
            g.addColorStop?.(0, `rgba(255, 250, 230, ${0.75 * dk})`)
            g.addColorStop?.(1, 'rgba(255, 214, 120, 0)')
            ctx.strokeStyle = g
            ctx.lineWidth = Math.max(2, s * 0.05 * (0.5 + dk))
            ctx.beginPath()
            ctx.moveTo(cx, by)
            ctx.lineTo(cx + Math.cos(a) * len, by + Math.sin(a) * len)
            ctx.stroke()
        }
        const core = ctx.createRadialGradient(cx, by, 0, cx, by, s * vs * (0.4 + 0.6 * dk))
        core.addColorStop?.(0, `rgba(255, 255, 245, ${0.85 * dk})`)
        core.addColorStop?.(1, 'rgba(255, 225, 150, 0)')
        ctx.fillStyle = core
        ctx.beginPath()
        ctx.arc(cx, by, s * vs * (0.4 + 0.6 * dk), 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
    }
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    ctx.globalAlpha = 0.6 * alpha
    if (!wingsInFront(sh.dir)) drawWings(ctx, cx, feet - lift - s * vs * 1.35 * 0.43, s * vs, lookWings(p.level), t / 1000, sh.dir)
    // un halo suave detrás del cuerpo
    const halo = ctx.createRadialGradient(cx, feet - lift - s * vs * 0.5, 0, cx, feet - lift - s * vs * 0.5, s * vs * 0.9)
    halo.addColorStop(0, 'rgba(255, 245, 215, 0.45)')
    halo.addColorStop(1, 'rgba(255, 220, 140, 0)')
    ctx.fillStyle = halo
    ctx.fillRect(cx - s * vs, feet - lift - s * vs * 1.5, s * vs * 2, s * vs * 2)
    ctx.restore()
    // el cuerpo: la misma hoja del caballero en el DOM, aclarada, dorada y translúcida, con un resplandor alrededor
    if (!sh.el) {
        sh.el = document.createElement('div')
        sh.el.className = 'map-sprite twin-knight'
        sh.el.appendChild(document.createElement('div')).className = 'map-knight'
    }
    if (!sh.el.isConnected) dom.sprites.appendChild(sh.el)
    sh.el._frame = view.frame
    const img = sh.el.firstChild
    const sheet = sheetOf(lookStage(p.level))
    if (img.dataset.sheet !== sheet) { img.dataset.sheet = sheet; img.style.backgroundImage = `url(${sheet})` }
    const name = t - sh.swingAt < animMs('melee') ? 'melee' : t < sh.movingUntil ? 'run' : 'idle'
    const anim = SHEET.anims[name]
    const n = Math.floor((t - (name === 'melee' ? sh.swingAt : 0)) / anim.ms)
    const frame = anim.loop ? n % SHEET.frames : Math.min(n, SHEET.frames - 1)
    const row = anim.row * 8 + sh.dir
    const k = view.cssScale
    const d = s * vs
    const h = d * SHEET.hK
    const w = h * (SHEET.frameW / SHEET.frameH)
    const z = h / SHEET.frameH
    const grow = 1 + 0.14 * dk + 0.25 * gone // al irse (o al morir) se agranda un poco mientras se apaga
    setCss(img, 'width', `${w * k}px`)
    setCss(img, 'height', `${h * k}px`)
    setCss(img, 'backgroundSize', `${SHEET.frameW * SHEET.frames * z * k}px auto`)
    setCss(img, 'backgroundPosition', `${-frame * SHEET.frameW * z * k}px ${-row * SHEET.frameH * z * k}px`)
    setCss(img, 'transform', `translate(${(cx - w / 2) * k}px, ${(feet - lift - h * SHEET.feet) * k}px) scale(${grow})`)
    setCss(img, 'transformOrigin', '50% 81%')
    const glow = `sepia(0.55) saturate(1.6) brightness(${(1.75 + 1.8 * dk).toFixed(2)}) drop-shadow(0 0 2px rgba(255, 250, 230, 0.95)) drop-shadow(0 0 ${Math.round(8 + 14 * dk)}px rgba(255, 210, 110, 0.85))`
        .replace(quality.low ? / drop-shadow.*$/ : /$^/, '') // v0.33: calidad baja, sin los brillos difuminados
    setCss(img, 'filter', glow)
    setCss(img, 'opacity', ((0.62 + 0.3 * dk + 0.08 * Math.sin(t / 180)) * alpha).toFixed(2)) // translúcida, late despacio como un espíritu
    // de espaldas, sus alas de luz van delante del cuerpo, como las del caballero
    drawWingsFront(sh, null, k, cx, feet - lift - s * vs * 1.35 * 0.43 + d * 0.04, d, lookWings(p.level), t / 1000, sh.dir, { alpha: 0.6 * alpha, blend: 'screen' })
}

/** Demo automática: cuando el caballero cae, un momento después la derrota (sin cofre) y luego vuelve a empezar sola. */
function demoDeathRules(now) {
    const d = state.demo
    const p = state.player
    if (!d || state.over) return
    if (!d.manual && !p?.dead && now - d.startAt >= DEMO.matchMs) return demoDefeat(true) // llegó vivo a 15:00
    if (!p?.dead) return
    if (!d.lostAt) { d.lostAt = now + DEMO.death.showAfterMs; d.diedAt = now; return }
    if (now >= d.lostAt) demoDefeat()
}

function demoDefeat(survived = false) {
    const d = state.demo
    state.bigMap = false
    state.over = true
    d.restartAt = performance.now() + DEMO.death.restartMs // reloj real: la partida queda quieta
    dom.endTitle.textContent = survived ? L('The paladin held out!', '¡El paladín aguantó!', '聖騎士は最後まで耐えた！') : L('The paladin fell', 'El paladín cayó')
    const t = fmtTime(survived ? DEMO.matchMs : d.diedAt - d.startAt)
    const lasted = Object.assign(document.createElement('p'), { textContent: survived ? L(`He survived the full ${t} against the horde`, `Aguantó los ${t} enteros contra la horda`, `群れを相手に${t}すべて耐えた`) : L(`He held out ${t} against the horde`, `Aguantó ${t} contra la horda`, `群れを相手に${t}耐えた`) })
    d.countEl = document.createElement('p')
    dom.endText.replaceChildren(lasted, d.countEl)
    demoCountdown(performance.now())
    if (dom.revive) dom.revive.hidden = true // en la demo no hay cofre
    dom.againButton.disabled = false
    dom.againButton.dataset.revive = ''
    dom.againButton.textContent = L('Watch again', 'Ver de nuevo')
    dom.matchEnd.hidden = false
}

/** Demo: la cuenta regresiva del cartel de derrota y, al llegar a cero, la demo de nuevo (ts: reloj real). */
function demoCountdown(ts) {
    const d = state.demo
    if (!d?.restartAt) return
    const left = Math.max(0, Math.ceil((d.restartAt - ts) / 1000))
    const txt = L(`The demo starts again in ${left} s`, `La demo vuelve a empezar en ${left} s`, `${left}秒後にデモが再開します`)
    if (d.countEl && d.countEl.textContent !== txt) d.countEl.textContent = txt
    if (ts >= d.restartAt) startGame(d.manual ? 'demoplay' : 'demo')
}

// v0.29 (Andres): con la vida en rojo hay una chance chica de que aparezca un pollo cerca del caballero.
// La misma regla en la partida normal y en la Demo (reemplaza al pollo seguro de la Demo cada 15 s).
const RED_FOOD = {
    rollMs: 2000, // mientras la vida esté en rojo, una tirada cada 2 s...
    chance: 0.12, // ...con 12% de que aparezca el pollo
    cooldownMs: 20000, // después de que aparece uno, 20 s sin tiradas
    near: [0.1, 0.16], // a unos pasos del caballero, no encima
}

/** Vida en rojo: cada RED_FOOD.rollMs, una chance chica de dejar un pollo a unos pasos del caballero (uno a la vez). */
function redFoodRules(now) {
    const p = state.player
    if (!p || p.dead || state.over || !state.lowHp?.on) return
    if (state.food.some((f) => f.rescue)) return
    if (now < (state.redFoodAt || 0)) return
    state.redFoodAt = now + RED_FOOD.rollMs
    if (Math.random() >= RED_FOOD.chance) return
    const cx = p.x + p.size / 2
    const cy = p.y + p.size / 2
    const a0 = Math.random() * Math.PI * 2
    for (let i = 0; i < 16; i++) {
        const a = a0 + i * 2.4
        const r = RED_FOOD.near[0] + Math.random() * (RED_FOOD.near[1] - RED_FOOD.near[0])
        const x = cx + Math.cos(a) * r
        const y = cy + Math.sin(a) * r
        if (!Terrain.canStand(x - SIZE / 2, y - SIZE / 2, SIZE) && i < 15) continue
        state.food.push({ x, y, at: now, seed: Math.random() * 10, rescue: true })
        state.redFoodAt = now + RED_FOOD.cooldownMs
        return
    }
}

/** Demo: el caballero va a buscar el pollo y se cura al comerlo, igual que en la partida normal. */
function demoFoodRules(now) {
    const p = state.player
    if (!p || p.dead) return
    const cx = p.x + p.size / 2
    const cy = p.y + p.size / 2
    const got = state.food.find((f) => Math.hypot(f.x - cx, f.y - cy) < FOOD.pick)
    if (!got) return
    state.food = state.food.filter((f) => f !== got)
    eatFood(now)
}

/** Demo: cuánto aprieta la horda después de una invasión, de 0 (nada) a 1 (DEMO.pressure al máximo). */
function demoPressure(now) {
    const inv = state.invasion
    if (!state.demo || !inv || inv.active || !(now < (inv.pressureUntil || 0))) return 0
    return clamp((now - inv.pressureAt) / DEMO.pressure.rampMs, 0, 1)
}

// ================= EFECTOS DE LAS RATAS ESPECIALES =================
/** La mordida de una rata especial deja el efecto de su elemento (volver a morder lo renueva). */
function applyHex(p, element, now) {
    const h = HEX[element]
    if (!h) return
    p.hex ??= {}
    if (element === 'WATER' && now < (p.hex.iceImmuneUntil || 0)) return // recién descongelado: un rato sin volver a congelarse
    const fresh = !(now < (p.hex[element] || 0))
    p.hex[element] = now + h.ms
    if (element === 'WATER') p.hex.iceImmuneUntil = now + h.ms + h.immuneMs
    if (element === 'FIRE' && fresh) p.hex.burnAt = now + h.tickMs
    if (element === 'NATURE' && fresh) p.hex.poisonAt = now + h.tickMs
    if (fresh) showMapMessage(`${h.icon} ${h.label}!`, 1200)
}

/** ¿Tiene encima el efecto de ese elemento? */
const hexed = (p, element, now) => Boolean(p && p.hex && now < (p.hex[element] || 0))

/** Fuego y veneno: sacan un poco de vida cada tanto mientras duran (el fuego pega más y dura menos). */
function hexRules(now) {
    const p = state.player
    if (!p || p.dead || !p.hex) return
    for (const [element, key, source] of [['FIRE', 'burnAt', 'burn'], ['NATURE', 'poisonAt', 'poison']]) {
        const h = HEX[element]
        if (!hexed(p, element, now) || now < (p.hex[key] || 0)) continue
        p.hex[key] = now + h.tickMs
        const dmg = Math.max(1, Math.round(p.maxHp * h.pct * earlyK(now, EARLY.bite))) // el arranque de Praderas también quema y envenena menos
        p.hp = Math.max(0, p.hp - dmg)
        const killed = p.hp === 0
        if (killed) p.dead = true
        landHit(p, dmg, killed, source, 1, now)
        if (killed) return
    }
}

/** Velocidad al caminar con los efectos encima (congelado: 0). */
const hexSpeed = (p, now) => (hexed(p, 'WATER', now) ? 0 : 1)

/** Efectos que se ven en el caballero (filtro CSS de su sprite) y en la pantalla. */
function hexFilter(p, now) {
    if (p.dash && now < p.dash.until) return 'brightness(1.8) saturate(0.4) drop-shadow(0 0 6px rgba(140, 200, 255, 0.95))' // electrizado en el salto
    if (hexed(p, 'WATER', now)) return 'sepia(1) hue-rotate(160deg) saturate(2.5) brightness(1.25)'
    if (hexed(p, 'FIRE', now)) return `sepia(1) hue-rotate(-20deg) saturate(${3 + Math.sin(now / 60)}) brightness(1.1)`
    if (hexed(p, 'LIGHTNING', now)) return Math.floor(now / 90) % 2 ? 'sepia(1) hue-rotate(10deg) saturate(4) brightness(1.4)' : ''
    if (hexed(p, 'NATURE', now)) return `sepia(1) hue-rotate(60deg) saturate(${2.2 + 0.6 * Math.sin(now / 140)})` // veneno: verde que late
    return ''
}

/** Oscuridad: todo se apaga menos un círculo alrededor del caballero. */
function drawBlind(view) {
    const p = state.player
    if (!p || p.dead || !hexed(p, 'SHADOW', view.time)) return
    const left = (p.hex.SHADOW - view.time) / HEX.SHADOW.ms
    const fade = Math.min(1, left * 4, (1 - left) * 6) // entra y sale suave
    const { width, height } = dom.canvas
    const cx = (p.x + p.size / 2) * view.world - view.camX
    const cy = (p.y + p.size / 2) * view.world - view.camY
    const r = HEX.SHADOW.sight * view.world
    const g = ctx.createRadialGradient(cx, cy, r * 0.55, cx, cy, r)
    g.addColorStop(0, 'rgba(10, 4, 20, 0)')
    g.addColorStop(1, `rgba(10, 4, 20, ${0.94 * fade})`)
    ctx.save()
    ctx.fillStyle = g
    ctx.fillRect(0, 0, width, height)
    ctx.restore()
}

/** Distancia entre centros a la que un enemigo ya te está tocando. */
const touchDist = (e, p) => (e.size + p.size) / 2 * 0.62

// ================= DEMO =================
// El caballero juega solo, para mirar: arranca en el nivel máximo, con todo el equipo al máximo, el set Excellent
// completo y las alas, contra una horda enorme de ratas que no para. No recibe daño.
// Play: hasta el nivel 30 en la partida. Cada rata da 1 de experiencia (las grandes, más) y cada nivel pide un poco más.
// Niveles a los que se llega al terminar cada mapa (unos 15 minutos cada uno). Solo el mapa 1 se juega hoy;
// los próximos se ajustan a esta tabla. El jefe final está al terminar el mapa 5.
const MAP_LEVELS = [15, 26, 37, 48, 60]
// Experiencia: cada nivel pide XP_CURVE.grow veces más que el anterior (las hordas crecen mucho al final), así el
// mapa 1 termina cerca de MAP_LEVELS[0]. Las ratas suben de nivel a FOE_LEVEL_K de la curva de antes (1 a 27).
// v0.31 (Andres: el AFK Novato llegaba al nivel 10 en el minuto 3, "sube muy rápido"): first 30 → 60 y grow
// 1,23 → 1,36. Los primeros niveles siguen llegando pronto (con 210 fijo el Novato moría en el nivel 1 antes del
// minuto 1, sin ninguna pieza) y después se sube cerca de un nivel por minuto: 3 al minuto 1, 5 al 2, 10 al 7 y
// 15 cerca del minuto 14, al terminar Praderas.
const XP_CURVE = { first: 60, grow: 1.36 }
const FOE_LEVEL_K = 0.35
const PLAY = {
    maxLevel: 30,
    xpToNext: (level) => Math.round(XP_CURVE.first * XP_CURVE.grow ** (level - 1)),
    armor: [1, 6, 14, 22], // armaduras: original, acero, blanca y oro, dorada
}
const maxLevelNow = () => (state.demo || !state.waves ? DEMO.maxLevel : PLAY.maxLevel)
const xpToNextNow = (level) => (state.demo || !state.waves ? DEMO.xpToNext(level) : PLAY.xpToNext(level))
const DEMO = {
    orbit: 0.05, // distancia a la que pelea, dando vueltas alrededor de la rata que eligió (la espada llega a 0,095)
    map: 'DARK', // la demo se juega en la oscuridad grande, que da la vuelta como la pradera
    // la demo arranca acá, con todo al máximo: 10 piezas x 5 niveles = 50 mejoras, una por nivel subido, o sea
    // nivel 51 como mínimo; redondeado a 60. Las estadísticas de combate topean en el nivel 40 (Combat.MAX_LEVEL).
    maxLevel: 60,
    lookLevel: 10, // el tamaño del aura de luz se queda como estaba (en el 60 taparía la pantalla)
    // experiencia (no se usa, porque ya arranca en el máximo; queda para las barras)
    xpToNext: (level) => 100 + 20 * (level - 1),
    killXp: (level) => Math.max(5, Math.round(50 * Math.pow(0.9, level - 1))),
    armor: [1, 3, 5, 8], // nivel en que empieza cada armadura: original, acero, blanca y oro, dorada
    wingsFrom: 5, // las alas salen chicas en el 5 y llegan a su tamaño máximo en el 10
    // la horda de la demo: muchas ratas a la vez, que caen de uno o dos golpes, para que sea un espectáculo
    horde: 110, // ratas vivas a la vez como mucho
    packEveryMs: 350, // una manada cada 0,35 s
    pack: 9, // de 9 ratas
    ringEveryMs: 9000, // cada 9 s, un anillo entero alrededor del caballero
    ring: 28,
    foeLevel: 20, // nivel de las ratas: caen en pocos golpes, pero aguantan lo justo para que algunas lleguen a morder
    foeMinute: 8, // corren como en el minuto 8 de una partida
    // Andres: que también le cuesten los bichos comunes. Con la vida de antes caían antes de llegar a morderlo y la
    // barra solo se movía con los titanes; con más vida algunas llegan y la barra baja también fuera de las invasiones
    foeHp: 2,
    colored: 0.3, // 30% de ratas de colores (sin efectos: en la demo sus mordidas no congelan ni queman)
    // aunque esté al máximo, el caballero recibe daño de verdad: la barra baja cuando lo rodean y mucho con los
    // titanes. Solo se cura comiendo la comida que aparece cerca con la barra en rojo.
    // Andres: ahora puede morir (ver DEMO.bot), sin segundo aire ni vida mínima
    hurt: {
        bite: 0.03, // cada mordida saca 3% de su vida máxima (1,8% con el escudo al máximo)
        titan: 1.6, // los golpes de los titanes pegan 1,6 veces los del mapa 1 (con el escudo al máximo: tajo 19%, embestida 17%, onda 13%)
        // v0.29 (Andres: "que no exista"): sacada la curación sola de 2,5% por segundo tras 2,5 s sin golpes
        // Andres: que la demo tenga momentos tensos. Durante la invasión los titanes le pegan más fuerte, así en la mayoría de las invasiones pasa unos segundos con poca vida (suena Crisis y se ven los bordes
        // rojos) hasta que come la comida que puede aparecer cerca (RED_FOOD).
        // v0.29 (Andres: "no salves al personaje"): ya no hay vida mínima. Antes un golpe de titán lo dejaba en 6%
        // como mucho (1611 de 26.857) y antes de ponerse torpe no bajaba de 1; ahora el daño entra entero y si llega a 0 muere
        tense: { titan: 2.7 },
    },
    // Andres: que después de cada guerra de titanes se complique. Durante un rato las manadas salen más seguido,
    // las mordidas pegan más, así la barra baja a amarilla y a veces a roja; después afloja y se
    // recupera. La presión sube de a poco (rampMs) y termina de golpe al cumplirse ms.
    // comida con la barra en rojo: ahora es la misma regla de la partida normal, con chance (RED_FOOD)
    pressure: { ms: 45000, rampMs: 15000, bite: 1.8, hp: 1.3, packEveryMs: 200 },
    // Andres: que la Demo automática pueda morir. Juega con la IA del AFK Experto, pero a partir de un momento
    // distinto en cada demo (clumsyAt, desde que arranca) se va poniendo torpe durante rampMs: se distrae, va para
    // cualquier lado, se mete en los montones, deja de comer, de rodar y tira el ultimate tarde. Así cae a los pocos
    // minutos (unos 3 a 6) y se nota que es un bot. Al caer: la derrota un momento, sin cofre, y la demo vuelve a empezar sola.
    bot: { rank: 'expert', clumsyAt: [110000, 200000], rampMs: 60000, rollOften: 0.45 }, // rollOften: chance de rodar en cada decisión con la rodada lista
    death: { showAfterMs: 1200, restartMs: 6000 },
    // Andres v0.27: la Demo también tiene el reloj de 15:00 de una partida. Si el paladín llega vivo, aguantó la
    // Demo entera: cartel de "aguantó los 15:00" y la demo vuelve a empezar sola, igual que cuando cae
    matchMs: 15 * 60 * 1000, // cartel de derrota 1,2 s después de caer; reinicio 6 s después
    // Andres: "Nivel Dios" (alusión a niveles después del 60). Cada 60 a 90 s un level up de mentira con su sonido y el
    // cartel "Nivel Dios I", "II", "III"… Solo se ve: el aura, el anillo y la espada brillan más con cada uno, pero no
    // sube el daño ni la vida (así la demo sigue cayendo a los pocos minutos). Vuelve a cero cuando la demo empieza de nuevo.
    god: { everyMs: [60000, 90000], glow: 0.15, maxGlow: 6, pickMs: [1800, 3200] }, // pickMs (v0.29): lo que tarda el bot en elegir la mejora
    // invasión de titanes: cada tanto se avisa (cuerno, tambores, pantalla roja que late, la tierra tiembla) y van
    // llegando varios titanes como el del mapa 1, un poco más chicos y con menos vida, de a uno. El caballero al
    // máximo los enfrenta; cuando cae el último, se vuelve a la horda y a la música de siempre.
    invasion: {
        firstMs: 30000, // la primera llega a los 0:30 del reloj (Andres v0.27; el aviso del cuerno empieza 5,5 s antes)
        everyMs: 90000, // después, una cada 90 s (contando desde que termina la anterior; Andres: más seguido)
        warnMs: 5500, // el aviso dura lo que el sonido del cuerno y los tambores
        voiceMs: 1300, // la voz del Titán entra 1,3 s después del cuerno (termina antes de que lleguen)
        count: 5, // titanes por invasión
        gapMs: 1600, // llegan de a uno
        scale: 0.72, // tamaño respecto del Titán del mapa 1
        hpK: 1, // la misma vida que el Titán del mapa 1: la invasión dura y la vida del caballero baja de verdad
    },
}

const demoStageText = (level) => {
    const msg = state.demo
        ? { 3: L('Polished steel armor!', '¡Armadura de acero pulido!'), 5: L('White and gold armor, wings!', '¡Armadura blanca y dorada, alas!'), 8: L('Golden armor!', '¡Armadura dorada!'), [DEMO.maxLevel]: L('Max level, everything maxed!', '¡Nivel máximo, todo al máximo!') }
        : { 30: L('Max level!', '¡Nivel máximo!') }
    return msg[level] || L('Level up!', '¡Subiste de nivel!')
}

/** AFK: el caballero torpe. Decide cada tanto apretando las mismas teclas que vos, así valen todas las reglas. */
function afkThink(now, a = state.afk, cfg = afkCfg()) {
    const p = state.player
    if (!p || p.dead || state.over || state.options) return
    if (state.choice) return
    const cx = p.x + p.size / 2
    const cy = p.y + p.size / 2
    const foes = state.enemies.filter((e) => !e.dead)
    const near = foes.filter((e) => Math.hypot(e.x + e.size / 2 - cx, e.y + e.size / 2 - cy) < 0.18).length
    // el jefe más cercano (con varios titanes, va por el que tiene más a mano)
    const boss = foes.filter((e) => e.boss).reduce((a, e) => (!a || Math.hypot(e.x - p.x, e.y - p.y) < Math.hypot(a.x - p.x, a.y - p.y) ? e : a), null)
    // el ultimate: se da cuenta tarde de que lo rodean
    if (near >= cfg.ultNear || (boss && near >= 1)) {
        if (!a.ultAt) a.ultAt = now + cfg.ultLateMs
        else if (now >= a.ultAt) { useUltimate(); a.ultAt = 0 }
    } else a.ultAt = 0
    // a veces esquiva el ataque avisado del jefe (si justo estaba mirando)
    if (boss?.attack && boss.attack.at - now < 300 && !boss.attack.afkSeen) {
        boss.attack.afkSeen = true
        if (Math.random() < cfg.roll) roll()
    }
    if (now < a.nextAt) return
    a.nextAt = now + cfg.thinkMs[0] + Math.random() * (cfg.thinkMs[1] - cfg.thinkMs[0])
    // Demo automática torpe: a veces se queda quieto un rato, como un bot que se tildó
    if (cfg.idle && Math.random() < cfg.idle) {
        for (const k of ['left', 'right', 'up', 'down']) state.pressed.delete(k)
        a.nextAt += cfg.idleMs
        return
    }
    let go = null
    if (Math.random() < cfg.wrong) go = Math.random() * Math.PI * 2 // se distrae
    else if (boss) { // con el jefe: se acerca a pegarle y se aleja cuando le queda poca vida, sin mirar mucho los avisos
        const bx = boss.x + boss.size / 2
        const by = boss.y + boss.size / 2
        const away = Math.atan2(cy - by, cx - bx)
        const d = Math.hypot(bx - cx, by - cy)
        go = p.hp < p.maxHp * 0.25 ? away : d > 0.12 ? away + Math.PI : away + Math.PI / 2
        // si un pozo o un arbusto lo tapa, lo va a buscar rodeándolo (Andres: el titán quedaba trabado y el caballero no iba)
        if (p.hp >= p.maxHp * 0.25 && d > 0.12) {
            const nav = navSteer(a, 'bot', p.size, cx, p.y + p.size * 0.92, bx, boss.y + boss.size * 0.92, now)
            if (nav !== null) go = nav
        }
        // Demo automática: con poca vida, aunque estén los titanes, va a buscar la comida que apareció cerca
        const meal = cfg.bossFood && p.hp < p.maxHp * cfg.bossFood ? (state.food || []).find((o) => Math.hypot(o.x - cx, o.y - cy) < 0.4) : null
        if (meal) go = Math.atan2(meal.y - cy, meal.x - cx)
    } else {
        const B = Terrain.bounds()
        const W = Math.min(0.28, (B.x1 - B.x0) * 0.3, (B.y1 - B.y0) * 0.3)
        const wa = now / 2600
        const reachK = MELEE.reach * slashK(p) * 0.9 // donde la espada llega y la rata todavía no muerde
        const brave = p.hp > p.maxHp * cfg.brave
        const hungry = 1 + cfg.heal * (1 - p.hp / p.maxHp) * 3 // con poca vida va a buscar comida
        const ox = (B.x0 + B.x1) / 2 + Math.cos(wa) * W
        const oy = (B.y0 + B.y1) / 2 + Math.sin(wa) * W
        let best = -Infinity
        for (let k = 0; k < 12; k++) {
            const ang = (k / 12) * Math.PI * 2
            const nx = p.x + Math.cos(ang) * 0.06
            const ny = p.y + Math.sin(ang) * 0.06
            if (!Terrain.canStand(nx, ny, p.size) || !Terrain.canStand(p.x + Math.cos(ang) * 0.025, p.y + Math.sin(ang) * 0.025, p.size)) continue
            const qx = nx + p.size / 2
            const qy = ny + p.size / 2
            let sc = -Math.hypot(qx - ox, qy - oy) * 30 * cfg.wander
            let dn = Infinity
            let crowd = 0
            for (const e of foes) {
                const d = Math.hypot(e.x + e.size / 2 - qx, e.y + e.size / 2 - qy)
                if (d < dn) dn = d
                if (d < 0.15) crowd++
                if (!cfg.hunt) { if (d < cfg.look + 0.08) sc -= cfg.danger / Math.max(d, 0.02) }
                else if (d < reachK * cfg.dangerR) sc -= cfg.danger / Math.max(d, 0.02) // pericia: solo le esquiva al mordisco
            }
            // pericia: pelea en el borde de la espada (las ratas le llegan de a una) y se aleja de los montones
            sc -= Math.max(0, crowd - 2) * cfg.crowd
            if (cfg.hunt) {
                if (dn < cfg.look && brave) sc += cfg.hunt * Math.max(0, 1 - Math.abs(dn - reachK) / reachK)
            }
            for (const o of state.food || []) {
                const d = Math.hypot(o.x - qx, o.y - qy)
                if (d < cfg.look) sc += (30 * hungry) / Math.max(d, 0.03)
            }
            for (const g of state.gems || []) {
                const d = Math.hypot(g.x - qx, g.y - qy)
                if (d < cfg.look) sc += ((g.v || 1) * cfg.gemK) / Math.max(d, 0.04)
            }
            for (const m of state.magnets || []) {
                const d = Math.hypot(m.x - qx, m.y - qy)
                if (d < cfg.look) sc += (60 * cfg.gemK) / Math.max(d, 0.03)
            }
            if (sc > best) { best = sc; go = ang }
        }
    }
    for (const k of ['left', 'right', 'up', 'down']) state.pressed.delete(k)
    if (go === null) return
    const dx = Math.round(Math.cos(go) * 1.4)
    const dy = Math.round(Math.sin(go) * 1.4)
    if (dx > 0) state.pressed.add('right')
    if (dx < 0) state.pressed.add('left')
    if (dy > 0) state.pressed.add('down')
    if (dy < 0) state.pressed.add('up')
    // Demo automática (Andres v0.25): usa la rodada seguido desde el arranque, no solo con los titanes. Con el salto
    // de rayo apunta a la fila de ratas más larga; con la rodada común rueda hacia donde decidió ir.
    if (cfg.rollOften && now >= (p.nextRollAt || 0) && Math.random() < cfg.rollOften) {
        const aim = hasDash(p) ? dashAim(p, foes) : null
        p.face = aim ?? go
        roll()
        return
    }
    // pericia: con poca vida y rodeado, rueda para salir hacia donde decidió ir (el Novato no lo hace)
    if (cfg.panic && p.hp < p.maxHp * cfg.panicHp && near >= 3 && now >= (p.nextRollAt || 0) && Math.random() < cfg.panic) {
        p.face = go
        roll()
    }
}

/** Demo automática: hacia dónde tirar el salto de rayo para cruzar más ratas (null si no hay ninguna en el camino). */
function dashAim(p, foes) {
    const cx = p.x + p.size / 2
    const cy = p.y + p.size / 2
    let best = null
    let most = 0
    for (let k = 0; k < 16; k++) {
        const ang = (k / 16) * Math.PI * 2
        const ux = Math.cos(ang)
        const uy = Math.sin(ang)
        if (!Terrain.canStand(p.x + ux * 0.03, p.y + uy * 0.03, p.size)) continue // pegado a un arbusto o un pozo
        let n = 0
        for (const e of foes) {
            const dx = e.x + e.size / 2 - cx
            const dy = e.y + e.size / 2 - cy
            const along = dx * ux + dy * uy
            if (along > 0 && along < DASH.dist * 0.85 && Math.abs(dx * uy - dy * ux) < DASH.width + e.size * 0.4) n++
        }
        if (n > most) { most = n; best = ang }
    }
    return best
}

/** AFK: con la partida quieta eligiendo pieza, tarda un poco y elige cualquiera (ts: hora real, no la del juego). */
function afkPick(ts) {
    const a = state.afk
    const cfg = afkCfg()
    if (!a.pickAt) a.pickAt = ts + cfg.pickMs[0] + Math.random() * (cfg.pickMs[1] - cfg.pickMs[0])
    if (ts < a.pickAt) return
    a.pickAt = 0
    const rank = state.choice.map((o) => (cfg.picks.indexOf(o.slot) + 1) || 99)
    pickGear(Math.random() < cfg.pickRandom ? Math.floor(Math.random() * state.choice.length) : rank.indexOf(Math.min(...rank)))
}


/**
 * Cartel arriba del mapa mientras el caballero juega solo: en el modo AFK, y en la Demo automática un cartel fijo
 * "DEMO" (Andres: que la gente sepa que es una demo). No tapa el juego ni el aviso de invasión (que va más abajo).
 */
function updateAfkBadge() {
    const el = typeof document !== 'undefined' ? document.getElementById('afk-badge') : null
    if (!el) return
    const demo = Boolean(state.demo)
    el.hidden = !(afkOn() || demo)
    el.classList.toggle('afk-badge--demo', demo)
    if (demo) {
        const big = document.createElement('strong')
        big.className = 'demo-badge-title'
        big.textContent = 'DEMO'
        const small = document.createElement('span')
        small.className = 'demo-badge-sub'
        // Andres: que diga que es una prueba de personaje con todo al máximo; en una sola línea, también en el celular
        small.textContent = L('Full-build character test with maxed stats', 'Prueba de personaje con build completa y stats al máximo')
        small.style.setProperty('--chars', String(small.textContent.length))
        el.replaceChildren(big, small)
    } else el.textContent = L(`AFK · ${afkRankOf(state.afk?.rank).name} · 33% Master Lv. XP · Esc for the menu`, `AFK · ${afkRankOf(state.afk?.rank).name} · 33% XP de Master Lv. · Esc para el menú`, `AFK · ${afkRankOf(state.afk?.rank).name} · Master Lv.経験値33% · Escでメニュー`)
}


// ================= OLEADAS (modo Play) =================
// Llegan oleadas de enemigos con elemento (2/3 del elemento de la oleada, el resto al azar). Te persiguen,
// se quedan a distancia de tiro y disparan bolas de su elemento. Los del elemento de la arena pegan +20%, igual que vos.
// Hordas (Play): las ratas salen en manadas fuera de la pantalla, te persiguen y se te pegan alrededor.
// La presión sube por minuto: más seguido, manadas más grandes, más vivos a la vez, más nivel (vida y daño).
const FOE = {
    speed: SPEED * 0.6,
    spawn: [0.34 / CAMERA_ZOOM, 0.46 / CAMERA_ZOOM], // aparecen lejos, fuera de la pantalla (más lejos si la cámara se aleja)
    hpFactor: 0.42, // vida relativa a un campeón de su nivel: las primeras ratas (42) caen de dos espadazos de 22, no de uno
    demoHpFactor: 0.22, // en la demo, como antes (el caballero al máximo las barre de un golpe)
    touch: 0.35, // cada toque de una rata saca esta fracción de un golpe normal de su nivel: 4 en nivel 1 (v0.23: Andres la bajó de 6 a 3 para que se pueda terminar Praderas y después eligió 4; la vida no se cura sola)...
    bossTouch: 0.13, // ...el contacto con el titán y la copia oscura, como antes
    xpK: 2, // cada bicho da el doble de experiencia: caen la mitad de rápido (dos golpes), así subís de nivel al mismo ritmo
    tickMs: 500, // ...cada medio segundo mientras te toca
    mercyMs: 900, // y después de una mordida hay 0,9 s en que ninguna otra rata te muerde (era 0,5 s; v0.23, Andres)
    demoMercyMs: 500, // en la Demo automática queda como antes, así su muerte no cambia de minuto
    puffMs: 700, // animación al morir
    far: 0.75, // si quedan más lejos que esto, reaparecen del otro lado (para que no se pierdan)
}
// Desde el minuto 5 las ratas se ponen más duras: cada minuto suman vida y mordida (y hay más a la vez, ver HORDE)
const TOUGH = { from: 5, hp: 0.1, dmg: 0.05 } // la mitad de antes: el caballero llega al final con menos niveles
// v0.31: el caballero crece más lento (curva nueva y piezas de 10 niveles), así que el arranque de Praderas se
// ablanda: al empezar, después de una mordida pasan 4 veces más tiempo hasta la siguiente (lo que más pesa: el
// Novato se queda en el montón y cada mordida ya es de 1 o 2), muerden la mitad (y el fuego y el veneno de las
// especiales queman la mitad) y hay 60% de las ratas que habría a la vez. Todo vuelve parejo a lo normal al
// minuto 6 (real). Abismo, la Demo y Nueva partida+ quedan igual.
const EARLY = { untilMin: 6, bite: 0.5, mercy: 4, alive: 0.6 }
const earlyK = (now, start) => {
    if (!state.match || state.demo || state.ng || state.mapId !== LEVEL_1.map) return 1
    const t = clamp((now - state.match.at) / 60000 / EARLY.untilMin, 0, 1)
    return start + (1 - start) * t
}
const toughness = () => (state.match ? clamp(curveMin(clock() - state.match.at) - TOUGH.from, 0, 10 - TOUGH.from) : 0)
/** Curva de las hordas por minuto de partida (m de 0 a 10, con decimales). */
const HORDE = {
    everyMs: (m) => Math.round(1500 - 110 * m), // una manada cada 1,5 s al principio, cada 0,4 s al final
    pack: (m) => 2 + Math.floor(m * 0.6), // 2 por manada al principio, 8 al final
    maxAlive: (m) => Math.round(12 + 5.5 * m + 4 * Math.max(0, m - 5)), // 12 a la vez al principio, 87 al final
    level: (m) => 1 + Math.floor((m * 1.6 + m * m * 0.1) * FOE_LEVEL_K), // la curva de antes (1 a 27) achicada a lo que sube el caballero en el mapa 1
    speedK: (m) => 0.58 + 0.038 * m, // van más rápido con el tiempo: 58% de tu velocidad al principio, 96% al final
    ringFrom: 4, // desde el minuto 4, cada tanto te rodea un anillo entero de ratas
    ringEveryMs: 45000,
    ring: (m) => Math.round(2 + 2.6 * m),
    bigEvery: 9, // uno de cada tantos es una rata grande (RAT_TIER.big)
    eliteEvery: 25, // y uno de cada tantos, una rata élite con el aro rojo (RAT_TIER.elite), en todos los mapas
    duringBoss: 0.5, // con el jefe en el mapa, la mitad de manadas
}
// Tres tipos de rata en todos los mapas: la normal; la grande, con el doble de vida y de daño; y la élite,
// con un aro rojo debajo que late y el triple de vida y de daño. Encima de esto va la dificultad que sube con el tiempo.
const RAT_TIER = {
    big: { hp: 2, dmg: 2, size: 1.35, xp: 4, speed: 0.85 },
    elite: { hp: 3, dmg: 3, size: 1.2, xp: 8, speed: 0.95 },
}
/** Qué tipo de rata sale en el lugar n de la horda: 'elite', 'big' o null (normal). */
// Los otros tres bichos del mismo pack que la rata (luizmelo, CC0), sin elemento y sin tipos, que van
// apareciendo con el tiempo: desde el minuto 1 el murciélago (vuela por encima de árboles y rocas, rápido y
// frágil); desde el 2 el slime (avanza a saltos, aguanta y pega un poco más que una rata); y desde el 3 el
// mímico, un cofre con dientes: lento, muy duro y muerde fuerte.
const FOE_KINDS = {
    bat: { hp: 0.5, dmg: 0.6, size: 0.9, xp: 2, speed: 1.55, flies: true, every: 6, from: 1, get label() { return L('Bat', 'un murciélago') } },
    slime: { hp: 1.6, dmg: 1.2, size: 1.1, xp: 3, speed: 1.05, hops: true, every: 11, from: 2, get label() { return L('Slime', 'un slime') } },
    mimic: { hp: 4, dmg: 2, size: 1.3, xp: 6, speed: 0.55, every: 47, from: 3, get label() { return L('Mimic', 'un mímico') } },
}
/** Qué sale en el lugar n de la horda al minuto m: 'elite', 'mimic', 'big', 'slime', 'bat' o null (rata normal). */
const ratTier = (n, m = 10) => (n % HORDE.eliteEvery === 0 ? 'elite'
    : n % FOE_KINDS.mimic.every === 0 && m >= FOE_KINDS.mimic.from ? 'mimic'
    : n % HORDE.bigEvery === 0 ? 'big'
    : n % FOE_KINDS.slime.every === 0 && m >= FOE_KINDS.slime.from ? 'slime'
    : n % FOE_KINDS.bat.every === 0 && m >= FOE_KINDS.bat.from ? 'bat'
    : null)
// Comida: la única forma de curarse en Play. Muy rara: aparece sola en el campo cada tanto y alguna rata la suelta
// al morir (las especiales y las grandes un poco más). Con poca vida (bajo lowHp) hay una chance extra, chica.
const FOOD = {
    firstMs: 60000, // la primera en el campo, al minuto
    everyMs: 90000, // después, una cada minuto y medio en el campo
    max: 2, // como mucho 2 en el mapa a la vez
    lifeMs: 25000, // si no la juntás, desaparece
    near: [0.16, 0.34],
    pick: 0.045,
    heal: 0.25, // cura el 25% de la vida máxima al instante...
    tail: 0.05, // ...y otro 5% de a poco (v0.29, Andres: "para dar impresión"), en total 30% como antes
    tailMs: 2000, // el 5% entra parejo en 2 s
    drop: 0.0015, // chance de que una rata común la suelte
    dropSpecial: 0.03,
    dropBig: 0.008,
    lowHp: 0.3, // con menos del 30% de vida…
    lowBonus: 0.006, // …cada rata tiene un poquito más de chance de soltarla
}
// Daño excelente: cada golpe de espada tiene una chance chica de pegar mucho más (número verde).
// El set Excellent (5 piezas) sube esa chance; cada pieza cae muy rara vez de una rata muerta, nunca seguida
// (pasa al menos cooldownMs entre una y otra) y nunca una que ya tenés en la partida. Se junta sola al acercarte.
const EXC = {
    chance: 0.04, // 4% de base
    power: 1.8, // el golpe excelente pega 1,8 veces
    per: 0.03, // +3% de chance por cada pieza del set
    drop: 0.0012, // chance de que una rata muerta suelte una pieza (más o menos 1 a 3 por partida)
    firstMs: 60000, // ninguna antes del minuto
    cooldownMs: 90000, // y entre una y otra, al menos un minuto y medio
    pick: 0.06,
}
const EXC_SET = {
    get helm() { return L('Excellent Helm', 'Casco Excelente') },
    get armor() { return L('Excellent Armor', 'Armadura Excelente') },
    get gloves() { return L('Excellent Gloves', 'Guantes Excelentes') },
    get pants() { return L('Excellent Pants', 'Pantalón Excelente') },
    get boots() { return L('Excellent Boots', 'Botas Excelentes') },
}
const excChance = (p) => EXC.chance + EXC.per * Object.keys((p && p.exc) || {}).length

const rgbShade = (rgb, k) => `rgb(${rgb.split(',').map((v) => Math.round(Math.min(255, Number(v) * k))).join(', ')})`

// Ratas de la horda: hojas del pack "Monsters Creatures Fantasy 2" de luizmelo (CC0), teñidas con el color de cada
// elemento (pelaje, franja del lomo y ojos). Cuadros de 70x24 mirando a la derecha; filas: correr, morder, golpe, muerte.
const RAT = {
    fw: 70, fh: 24, footX: 36, footY: 23, // dónde están las patas dentro del cuadro
    drawK: 2.3, // ancho del cuadro respecto al tamaño del enemigo
    rows: { run: [0, 8, 80], bite: [1, 12, 60], hurt: [2, 3, 60], die: [3, 6, 100] }, // fila, cuadros, ms por cuadro
}
// Murciélago y mímico: hojas armadas con scripts/build-monsters.py (mismo tamaño de píxel que la rata)
const MONSTER = {
    bat: { fw: 87, fh: 62, footX: 48, footY: 56, drawK: 2.86, hover: 0.45, rows: { run: [0, 11, 55], bite: [1, 11, 50], hurt: [2, 3, 60], die: [3, 4, 110] } },
    slime: { fw: 80, fh: 42, footX: 37, footY: 39, drawK: 2.95, rows: { run: [0, 6, 100], bite: [1, 9, 60], hurt: [2, 3, 70], die: [3, 11, 70] } },
    mimic: { fw: 75, fh: 50, footX: 38, footY: 47, drawK: 3.1, rows: { run: [0, 6, 120], bite: [1, 12, 55], hurt: [2, 3, 70], die: [3, 6, 110] } },
}
const monsterSheets = {}
function monsterSheet(kind) {
    if (!monsterSheets[kind] && typeof Image === 'function') {
        monsterSheets[kind] = new Image()
        monsterSheets[kind].src = `./assets/foes/${kind}.png?v=mon1`
    }
    return monsterSheets[kind]
}
const ratSheets = {}
function ratSheet(element) {
    if (!ratSheets[element] && typeof Image === 'function') {
        ratSheets[element] = new Image()
        ratSheets[element].src = `./assets/foes/rat-${element.toLowerCase()}.png?v=rat1`
    }
    return ratSheets[element]
}

/** Enemigo de las oleadas: una rata común o, si es especial, del color de su elemento (el jefe es el Paladín Titán, con su propio dibujo). */
class Foe {
    constructor(id, level, element, spot, tier = null, special = false) {
        const ng = ngMods(state.ng || 0)
        this.id = `foe-${id}`
        this.foe = true
        this.team = 'foes'
        this.element = element
        this.special = special // rata especial: su mordida deja el efecto de su elemento (HEX)
        this.label = ELEMENTS[element] ? L(`${ELEMENTS[element].label} rat`, `rata de ${ELEMENTS[element].label.toLowerCase()}`, `${ELEMENTS[element].label}のネズミ`) : L('Rat', 'una rata')
        this.level = level
        const t = RAT_TIER[tier] || FOE_KINDS[tier] || null
        this.kind = FOE_KINDS[tier] ? tier : 'rat' // rata, murciélago o mímico
        if (this.kind !== 'rat') {
            this.element = PLAIN // sin elemento
            this.label = FOE_KINDS[tier].label
        }
        this.flies = Boolean(t && t.flies)
        this.hops = Boolean(t && t.hops)
        this.big = tier === 'big'
        this.elite = tier === 'elite' // aro rojo debajo: el triple de vida y de daño
        this.size = SIZE * (t ? t.size : 1)
        const tough = toughness()
        this.pw = powerScale(state.player?.level) // nace con la escala de tu nivel (vida y mordida)
        this.maxHp = Math.round(this.pw * Combat.maxHp(level) * (state.demo ? FOE.demoHpFactor : FOE.hpFactor) * (t ? t.hp : special ? SPECIAL.hp : 1) * ng.hp * (1 + TOUGH.hp * tough))
        if (state.demo) this.maxHp = Math.round(this.maxHp * DEMO.foeHp * (1 + (DEMO.pressure.hp - 1) * demoPressure(clock())))
        this.hp = this.maxHp
        this.xp = t ? t.xp : special ? SPECIAL.xp : 1
        this.speed = SPEED * HORDE.speedK(state.match ? Math.min(10, curveMin(clock() - state.match.at)) : state.demo ? DEMO.foeMinute : 0) * ng.speed * (t ? t.speed : 1) * (0.92 + Math.random() * 0.16)
        this.dmg = ng.dmg * (t ? t.dmg : 1) * (1 + TOUGH.dmg * tough)
        this.dead = false
        this.diedAt = 0
        this.respawnAt = Infinity
        this.shieldUntil = 0
        this.hitAt = -1e9
        this.nextShotAt = Infinity // no disparan
        this.nextUltimateAt = Infinity // no tienen ultimate
        this.x = spot.x
        this.y = spot.y
        this.dodge = 0
        this.dodgeUntil = 0
        this.seed = Math.random() * 10
    }

    act() {}

    /** Va derecho hacia el caballero y se le pega; se separa un poco de los otros para rodearlo en vez de apilarse. */
    think(now, dt, crowd) {
        const p = state.player
        if (this.dead || !p) return
        const cx = this.x + this.size / 2
        const cy = this.y + this.size / 2
        let vx = 0
        let vy = 0
        if (now < (this.lungeUntil || 0)) {
            vx = Math.cos(this.lungeAngle) * BOSS.lungeSpeedK
            vy = Math.sin(this.lungeAngle) * BOSS.lungeSpeedK
        } else if (now < (this.chargeAt ?? -1) || now < (this.busyUntil || 0)) {
            return // está avisando un ataque: se queda quieto
        } else if (now < this.dodgeUntil) {
            vx = Math.cos(this.dodge)
            vy = Math.sin(this.dodge)
        } else if (!p.dead) {
            const dx = p.x + p.size / 2 - cx
            const dy = p.y + p.size / 2 - cy
            const dist = Math.hypot(dx, dy) || 1
            if (dist > touchDist(this, p) * 0.85) {
                vx = dx / dist
                vy = dy / dist
                // un pozo o un arbusto en el medio: lo rodea siguiendo el mapa de distancias (antes se quedaba en el borde)
                const nav = this.flies ? null : navSteer(this, 'foe', this.size, cx, this.y + this.size * 0.92, p.x + p.size / 2, p.y + p.size * 0.92, now)
                if (nav !== null) {
                    vx = Math.cos(nav)
                    vy = Math.sin(nav)
                    this.navAt = now
                }
            }
        }
        // separación: cada vecino muy pegado lo empuja un poco para afuera
        for (const o of crowdNear(crowd, cx, cy, this.size)) {
            if (o === this || o.dead) continue
            const ox = cx - (o.x + o.size / 2)
            const oy = cy - (o.y + o.size / 2)
            const min = (this.size + o.size) / 2 * 0.8
            if (Math.abs(ox) > min || Math.abs(oy) > min) continue
            const d = Math.hypot(ox, oy)
            if (d >= min) continue
            const push = (1 - d / min) * 1.6
            if (d < 1e-6) { vx += Math.cos(this.seed) * push; vy += Math.sin(this.seed) * push; continue }
            vx += (ox / d) * push
            vy += (oy / d) * push
        }
        const len = Math.hypot(vx, vy)
        if (len < 0.05) return
        const k = Math.min(1, len) // si solo lo empujan un poco, se mueve poco
        // el slime avanza a saltos: rápido en el salto y casi quieto al caer
        const hop = this.hops ? Math.max(0.15, Math.sin(now / 170 + this.seed) * 1.6) : 1
        const speed = (this.speed || FOE.speed) * hop
        const sx = (vx / len) * k * speed * dt
        const sy = (vy / len) * k * speed * dt
        const nx = clampX(this.x + sx, this.size)
        const ny = clampY(this.y + sy, this.size)
        const next = this.flies ? { x: nx, y: ny } : Terrain.slide(this.x, this.y, nx, ny, this.size) // el murciélago vuela por encima de todo
        const moved = Math.hypot(next.x - this.x, next.y - this.y)
        this.x = next.x
        this.y = next.y
        if (this.navAt === now && moved < Math.hypot(sx, sy) * 0.3) {
            // rodeando un pozo pero trabado contra una esquina: se acomoda al centro de su celda del mapa de caminos
            this.navStuck = (this.navStuck || 0) + 1
            if (this.navStuck > 6) { this.navCheckAt = 0; this.navStuck = 0; navCenter(this) }
        } else if (moved < Math.hypot(sx, sy) * 0.3 && k > 0.6 && now >= this.dodgeUntil && now >= (this.lungeUntil || 0)) {
            // trabado contra lava o roca: da un rodeo
            const side = Math.random() < 0.5 ? 1 : -1
            this.dodge = Math.atan2(vy, vx) + side * (Math.PI / 2 + Math.random() * 0.6)
            this.dodgeUntil = now + 400 + Math.random() * 400
        }
    }

    draw(_color, view) {
        const s = this.size * view.world
        const px = Math.round(this.x * view.world - view.camX)
        const py = Math.round(this.y * view.world - view.camY)
        if (px < -s * 2 || py < -s * 2 || px > dom.canvas.width + s * 2 || py > dom.canvas.height + s * 2) return
        const u = Math.max(2, Math.round(s / 12)) // tamaño de un "píxel"
        const cx = px + Math.round(s / 2)
        const feet = py + Math.round(s * 0.95)
        const rgb = AURA_COLORS[this.element]
        return this.drawRat(view, s, px, py, cx, feet, u, rgb) // el jefe tiene su propio dibujo (Boss.draw)
    }

    /** Rata: corre hacia vos, muerde cuando está pegada, se sacude al recibir un golpe y cae al morir. */
    drawRat(view, s, px, py, cx, feet, u, rgb) {
        const pass = foePass
        // v0.33: lo que se calcula de cada rata (cuadro de la animación, tamaño…) se hace una vez por cuadro, en la
        // pasada de las sombras, y las otras dos pasadas lo reusan
        let r = this.rd
        if (pass === 'shadow' || pass === 'all' || !r || r.f !== view.frame) {
            const cfg = MONSTER[this.kind] || RAT
            const img = this.kind === 'rat' ? ratSheet(this.element) : monsterSheet(this.kind)
            const p = state.player
            if (p && !this.dead) this.faceLeft = p.x + p.size / 2 < this.x + this.size / 2
            const angry = hasArenaBonus(this)
            let anim = 'run'
            let t = view.time + this.seed * 1000
            if (this.dead) { anim = 'die'; t = view.time - this.diedAt }
            else if (view.time - this.hitAt < 180) { anim = 'hurt'; t = view.time - this.hitAt }
            else if (p && !p.dead && Math.hypot(p.x - this.x, p.y - this.y) < touchDist(this, p) * 1.15) anim = 'bite'
            const [row, count, ms] = cfg.rows[anim]
            const frame = anim === 'run' || anim === 'bite' ? Math.floor(t / ms) % count : Math.min(count - 1, Math.floor(t / ms))
            const fade = this.dead ? clamp(1 - (view.time - this.diedAt - 450) / (FOE.puffMs - 450), 0, 1) : 1
            const w = Math.round(s * cfg.drawK * (this.kind === 'rat' ? 1 : this.size / SIZE))
            const h = Math.round(w * cfg.fh / cfg.fw)
            const k = w / cfg.fw
            // el murciélago va en el aire: su sombra queda en el piso y él flota arriba, subiendo y bajando
            const lift = cfg.hover && !this.dead ? Math.round(s * cfg.hover * (1 + 0.15 * Math.sin(view.time / 160 + this.seed))) : 0
            r = this.rd = { f: view.frame, cfg, img, angry, row, frame, fade, w, h, k, lift }
        }
        const { cfg, img, angry, row, frame, fade, w, h, k, lift } = r
        if (fade <= 0) return
        // v0.33: las ratas se dibujan en tres pasadas (ver drawFoes): primero todas las sombras y los brillos de las
        // élite, después todos los cuerpos y al final todas las barritas de vida. El celular junta en un solo dibujo
        // las que usan la misma imagen; antes, sombra-cuerpo-barra rata por rata, no podía juntar nada.
        if (pass === 'shadow' || pass === 'all') {
            if (angry && !this.dead) {
                // rata élite (el triple de vida y de daño): brillo rojo detrás y aro que late
                const glow = ctx.createRadialGradient(cx, feet - h * 0.4, 0, cx, feet - h * 0.4, s * 0.85)
                glow.addColorStop(0, 'rgba(255, 60, 40, 0.55)')
                glow.addColorStop(1, 'rgba(255, 60, 40, 0)')
                ctx.fillStyle = glow
                ctx.fillRect(cx - s, feet - s * 1.2, s * 2, s * 1.6)
                ctx.strokeStyle = `rgba(255, 90, 60, ${0.6 + 0.4 * Math.sin(view.time / 100)})`
                ctx.lineWidth = u * 1.5
                ctx.beginPath()
                ctx.ellipse(cx, feet, s * 0.6, s * 0.16, 0, 0, Math.PI * 2)
                ctx.stroke()
            }
            const shade = footShadow(s) // v0.33: la sombra es una imagen guardada (antes, un óvalo nuevo por rata y cuadro)
            ctx.globalAlpha = fade
            if (shade) ctx.drawImage(shade, cx - shade.width / 2, feet - shade.height / 2)
            else {
                ctx.fillStyle = 'rgba(0,0,0,.35)'
                ctx.beginPath()
                ctx.ellipse(cx, feet, s * 0.42, s * 0.09, 0, 0, Math.PI * 2)
                ctx.fill()
            }
            ctx.globalAlpha = 1
            if (pass === 'shadow') return
        }
        if (pass === 'bar') return this.drawRatBar(view, s, cx, feet, u, h, angry)
        if (pass === 'body' && foeBase && img && img.complete && img.naturalWidth) {
            // en la pasada de los cuerpos, sin guardar y restaurar el lienzo por cada rata (drawFoes lo hace una vez)
            ctx.globalAlpha = fade
            const b = foeBase, sx = this.faceLeft ? -1 : 1
            ctx.setTransform(b.a * sx, b.b * sx, b.c, b.d, b.a * cx + b.c * feet + b.e, b.b * cx + b.d * feet + b.f)
            ctx.drawImage(img, frame * cfg.fw, row * cfg.fh, cfg.fw, cfg.fh, Math.round(-cfg.footX * k), Math.round(-cfg.footY * k) - lift, w, h)
            ctx.setTransform(b)
            ctx.globalAlpha = 1
            return
        }
        ctx.save()
        ctx.globalAlpha = fade
        if (img && img.complete && img.naturalWidth) {
            ctx.imageSmoothingEnabled = false
            ctx.translate(cx, feet)
            if (this.faceLeft) ctx.scale(-1, 1)
            ctx.drawImage(img, frame * cfg.fw, row * cfg.fh, cfg.fw, cfg.fh, Math.round(-cfg.footX * k), Math.round(-cfg.footY * k) - lift, w, h)
        } else {
            ctx.fillStyle = `rgb(${rgb})`
            ctx.fillRect(cx - s * 0.35, feet - s * 0.35, s * 0.7, s * 0.35)
        }
        ctx.restore()
        if (pass !== 'all') return
        this.drawRatBar(view, s, cx, feet, u, h, angry)
    }

    drawRatBar(view, s, cx, feet, u, h, angry) {
        if (this.dead) return
        // vida arriba (con muchos en pantalla, solo los heridos, los grandes y los que pegan doble).
        // El elemento no lleva ícono: se nota en el color de la rata.
        const ratio = clamp(this.hp / this.maxHp, 0, 1)
        if (ratio >= 1 && !this.big && !angry && state.enemies.length > 25) return
        const top = feet - Math.round(h * 0.95)
        ctx.fillStyle = 'rgba(0,0,0,.6)'
        ctx.fillRect(cx - 5 * u, top, 10 * u, u)
        ctx.fillStyle = '#e8574a'
        ctx.fillRect(cx - 5 * u, top, Math.round(10 * u * ratio), u)
    }
}

// ================= JEFE DEL MAPA 1: PALADÍN TITÁN =================
// Al final de la partida llega el Paladín Titán: un clon oscuro y gigante de tu propio caballero (la misma hoja de
// sprites de la armadura clásica original, teñida de acero negro), con ojos rojos y aura oscura. Te persigue y ataca con
// golpes que se ven venir: un tajo amplio de espada, una embestida en línea recta y una onda oscura de su escudo.
// Con la mitad de la vida se enfurece. Al derrotarlo ganás la partida y las alas (en la prueba, termina la prueba).

/** La hoja de la armadura clásica original (sin los cambios del paladín, sea cual sea la tuya) pasada a acero negro.
 *  El tono sigue el brillo de cada píxel (con contraste), así se ven las placas, el escudo y la espada. Se hace una vez. */
const TITAN_SHEET = './assets/champions/knight-1.png?v=fk2'
const titanSheet = (() => {
    let canvas = null
    let img = null
    return () => {
        if (canvas) return canvas
        if (!img) {
            img = new Image()
            img.src = TITAN_SHEET
        }
        if (!img.complete || !img.naturalWidth || typeof document === 'undefined') return null
        const c = document.createElement('canvas')
        c.width = img.naturalWidth
        c.height = img.naturalHeight
        const g = c.getContext('2d')
        g.drawImage(img, 0, 0)
        try {
            const data = g.getImageData(0, 0, c.width, c.height)
            const d = data.data
            for (let i = 0; i < d.length; i += 4) {
                if (!d[i + 3]) continue
                const k = ((0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]) / 255) ** 1.3
                d[i] = 10 + k * 125; d[i + 1] = 10 + k * 118; d[i + 2] = 16 + k * 140 // acero negro azulado
            }
            g.putImageData(data, 0, 0)
        } catch (e) {
            // sin acceso a los píxeles: un velo negro encima (se pierde el detalle)
            g.globalCompositeOperation = 'source-atop'
            g.fillStyle = 'rgba(10, 6, 18, 0.85)'
            g.fillRect(0, 0, c.width, c.height)
        }
        canvas = c
        return canvas
    }
})()
/** Tu hoja de sprites (armadura y etapa actuales) pasada a morado oscuro, para la copia oscura. Una vez por hoja. */
const darkSheet = (() => {
    const cache = new Map()
    return (src) => {
        let it = cache.get(src)
        if (!it) {
            it = { img: new Image(), canvas: null }
            it.img.src = src
            cache.set(src, it)
        }
        if (it.canvas) return it.canvas
        const img = it.img
        if (!img.complete || !img.naturalWidth || typeof document === 'undefined') return null
        const c = document.createElement('canvas')
        c.width = img.naturalWidth
        c.height = img.naturalHeight
        const g = c.getContext('2d')
        g.drawImage(img, 0, 0)
        try {
            const data = g.getImageData(0, 0, c.width, c.height)
            const d = data.data
            for (let i = 0; i < d.length; i += 4) {
                if (!d[i + 3]) continue
                const k = ((0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]) / 255) ** 1.2
                d[i] = 22 + k * 120; d[i + 1] = 6 + k * 44; d[i + 2] = 34 + k * 150 // morado oscuro
            }
            g.putImageData(data, 0, 0)
        } catch (e) {
            g.globalCompositeOperation = 'source-atop'
            g.fillStyle = 'rgba(40, 8, 60, 0.85)'
            g.fillRect(0, 0, c.width, c.height)
        }
        it.canvas = c
        return c
    }
})()
// dónde queda la cabeza en cada dirección del cuadro (x, y en píxeles de la hoja), para los ojos rojos.
// De espaldas (5, 6 y 7) no se le ven.
const TITAN_HEAD = [[45, 24], [39, 26], [36, 24], [38, 22], [35, 20], null, null, null]

class Boss extends Foe {
    /** opt (invasión de la demo): invader, id, scale (tamaño) y hpK (vida), respecto del Titán del mapa 1. */
    constructor(spot, now, opt = {}) {
        super('boss', BOSS.level, BOSS.element, spot)
        const ng = ngMods(state.ng || 0)
        const scale = opt.scale || 1
        this.id = opt.id || 'boss'
        this.boss = true
        this.invader = Boolean(opt.invader)
        this.copy = Boolean(opt.copy) // la copia oscura de tu caballero
        this.sheetSrc = opt.sheet || null
        this.reachK = opt.reachK || 1
        this.label = this.copy ? L('your dark copy', 'tu copia oscura') : this.invader ? L('an invading Titan', 'un titán invasor') : BOSS.name
        this.icon = BOSS.icon
        this.size = SIZE * BOSS.sizeK * scale
        this.drawK = BOSS.drawK * scale
        this.pw = powerScale(state.player?.level) // nace con la escala de tu nivel (la de la demo: la del máximo)
        this.maxHp = Math.round(this.pw * BOSS.hp * (opt.hpK || 1) * ng.hp)
        this.hp = this.maxHp
        this.xp = BOSS.killXp
        this.baseSpeed = SPEED * (opt.speedK || BOSS.speedK) * ng.speed
        this.speed = this.baseSpeed
        this.dmg = ng.dmg * (opt.dmgK || 1)
        this.shieldUntil = now + Combat.SHIELD_MS
        this.chargeAt = null
        this.attack = null // ataque que está avisando: { kind, at, angle }
        this.nextAttackAt = now + BOSS.introMs // primero se presenta
        this.nextWaveAt = now + BOSS.introMs + 2000
        this.bornAt = now
        this.face = Math.PI / 2
        this.dir = 2
        this.swingAt = -1e9
        this.castAt = -1e9
    }

    /** Pose de la hoja: tajo, onda, embestida, caminar o quieto (y caer al morir). */
    titanPose(now) {
        const A = SHEET.anims
        const at = (name, t0) => {
            const n = Math.floor((now - t0) / A[name].ms)
            return { row: A[name].row * 8 + this.dir, frame: A[name].loop ? n % SHEET.frames : Math.min(n, SHEET.frames - 1) }
        }
        if (this.dead) return at('die', this.diedAt)
        if (now < (this.lungeUntil || 0)) return { row: A.run.row * 8 + this.dir, frame: Math.floor(now / 45) % SHEET.frames }
        if (now - this.swingAt < A.melee.ms * SHEET.frames) return at('melee', this.swingAt)
        if (now - this.castAt < A.ultimate.ms * SHEET.frames) return at('ultimate', this.castAt)
        if (this.attack) return { row: A.idle.row * 8 + this.dir, frame: 0 } // junta fuerza
        const moving = this.lastX != null && Math.hypot(this.x - this.lastX, this.y - this.lastY) > 0.00005
        return at(moving ? 'run' : 'idle', 0)
    }

    draw(_color, view) {
        const now = view.time
        const s = this.size * view.world
        const cx = Math.round((this.x + this.size / 2) * view.world - view.camX)
        const feet = Math.round((this.y + this.size * 0.95) * view.world - view.camY)
        const h = SIZE * view.world * SPRITE_ZOOM * SHEET.hK * this.drawK // un titán: BOSS.drawK veces tu caballero (los invasores, menos)
        const w = h * (SHEET.frameW / SHEET.frameH)
        if (cx < -w || cx > dom.canvas.width + w || feet < -h * 0.3 || feet - h > dom.canvas.height + h * 0.3) {
            this.lastX = this.x
            this.lastY = this.y
            return
        }
        if (!this.dead && !(now < (this.lungeUntil || 0))) this.dir = dirRow(this.face)
        const pose = this.titanPose(now)
        this.lastX = this.x
        this.lastY = this.y
        const z = h / SHEET.frameH
        const left = cx - w / 2
        const top = feet - h * SHEET.feet
        const fade = this.dead ? clamp(1 - (now - this.diedAt - BOSS.dieMs * 0.55) / (BOSS.dieMs * 0.45), 0, 1) : clamp((now - this.bornAt) / 700, 0, 1)
        if (fade <= 0) return
        const rage = this.enraged ? 1 : 0
        const pulse = 0.5 + 0.5 * Math.sin(now / 220)
        if (!this.dead) this.drawTelegraph(view, cx, feet)
        ctx.save()
        ctx.globalAlpha = fade
        // aura oscura detrás (roja cuando se enfurece) y humo que sube
        const ac = rage ? '150, 20, 40' : this.copy ? '110, 30, 170' : '90, 40, 150'
        const glow = ctx.createRadialGradient(cx, feet - h * 0.35, 0, cx, feet - h * 0.35, h * 0.55)
        glow.addColorStop(0, `rgba(${ac}, ${0.45 + 0.2 * pulse})`)
        glow.addColorStop(1, `rgba(${ac}, 0)`)
        ctx.fillStyle = glow
        ctx.fillRect(cx - h * 0.6, feet - h * 0.95, h * 1.2, h * 1.1)
        const u = Math.max(2, Math.round(h / 60))
        for (let i = 0; i < 14; i++) {
            const t = ((now / 1800 + i / 14) % 1)
            const x = cx + Math.sin(i * 2.3 + now / 900) * w * 0.22
            const y = feet - t * h * 0.8
            ctx.fillStyle = `rgba(${rage ? '60, 8, 20' : '30, 12, 50'}, ${0.55 * (1 - t)})`
            ctx.fillRect(Math.round(x), Math.round(y), u * 2, u * 2)
        }
        // sombra en el piso
        ctx.fillStyle = 'rgba(0,0,0,.45)'
        ctx.beginPath()
        ctx.ellipse(cx, feet, w * 0.28, h * 0.06, 0, 0, Math.PI * 2)
        ctx.fill()
        const sheet = this.sheetSrc ? darkSheet(this.sheetSrc) : titanSheet()
        const shake = now - this.hitAt < 140 ? (Math.floor(now / 40) % 2 ? u : -u) : 0
        if (sheet) {
            ctx.imageSmoothingEnabled = false
            ctx.drawImage(sheet, pose.frame * SHEET.frameW, pose.row * SHEET.frameH, SHEET.frameW, SHEET.frameH, Math.round(left + shake), Math.round(top), Math.round(w), Math.round(h))
        } else {
            ctx.fillStyle = '#120a1c'
            ctx.fillRect(cx - w * 0.15, feet - h * 0.6, w * 0.3, h * 0.6)
        }
        // ojos rojos que brillan
        const head = TITAN_HEAD[this.dir]
        if (head && !this.dead) {
            const hx = left + shake + head[0] * z
            const hy = top + head[1] * z + 1.5 * z
            const side = this.dir === 0 ? 1 : this.dir === 4 ? -1 : 0
            const eyes = side ? [hx + side * 1.2 * z] : [hx - 1.4 * z, hx + 1.4 * z]
            ctx.globalCompositeOperation = 'lighter'
            for (const ex of eyes) {
                const eg = ctx.createRadialGradient(ex, hy, 0, ex, hy, z * (2.4 + pulse))
                eg.addColorStop(0, 'rgba(255, 60, 40, 0.95)')
                eg.addColorStop(1, 'rgba(255, 30, 20, 0)')
                ctx.fillStyle = eg
                ctx.fillRect(ex - z * 4, hy - z * 4, z * 8, z * 8)
                ctx.fillStyle = '#ffd0c0'
                ctx.fillRect(Math.round(ex - z * 0.5), Math.round(hy - z * 0.4), Math.max(2, Math.round(z)), Math.max(2, Math.round(z * 0.8)))
            }
        }
        ctx.restore()
    }

    /** Lo que avisa cada ataque en el piso: zona roja que se llena y, la onda, un aro que crece. */
    drawTelegraph(view, cx, feet) {
        const now = view.time
        const a = this.attack
        const world = view.world
        const ccy = Math.round((this.y + this.size / 2) * world - view.camY)
        ctx.save()
        if (a) {
            const k = clamp(1 - (a.at - now) / a.windMs, 0, 1)
            if (a.kind === 'slash') {
                const r = BOSS.slash.r * (this.reachK || 1) * world
                ctx.fillStyle = `rgba(230, 40, 40, ${0.12 + 0.25 * k})`
                ctx.strokeStyle = `rgba(255, 80, 60, ${0.5 + 0.5 * k})`
                ctx.lineWidth = Math.max(2, world * 0.003)
                ctx.beginPath()
                ctx.moveTo(cx, ccy)
                ctx.arc(cx, ccy, r, a.angle - BOSS.slash.arc / 2, a.angle + BOSS.slash.arc / 2)
                ctx.closePath()
                ctx.fill()
                ctx.stroke()
                ctx.fillStyle = `rgba(255, 60, 40, ${0.35 * k})`
                ctx.beginPath()
                ctx.moveTo(cx, ccy)
                ctx.arc(cx, ccy, r * k, a.angle - BOSS.slash.arc / 2, a.angle + BOSS.slash.arc / 2)
                ctx.closePath()
                ctx.fill()
            } else if (a.kind === 'charge') {
                const len = BOSS.lungeSpeedK * this.speed * (BOSS.lungeForMs / 1000) * world + this.size * world
                const wd = this.size * world * 0.8
                ctx.translate(cx, ccy)
                ctx.rotate(a.angle)
                ctx.fillStyle = `rgba(230, 40, 40, ${0.12 + 0.25 * k})`
                ctx.fillRect(0, -wd / 2, len, wd)
                ctx.fillStyle = `rgba(255, 60, 40, ${0.3 * k})`
                ctx.fillRect(0, -wd / 2, len * k, wd)
                ctx.strokeStyle = `rgba(255, 80, 60, ${0.5 + 0.5 * k})`
                ctx.lineWidth = Math.max(2, world * 0.003)
                ctx.strokeRect(0, -wd / 2, len, wd)
            } else if (a.kind === 'wave') {
                ctx.strokeStyle = `rgba(170, 90, 255, ${0.3 + 0.6 * k})`
                ctx.lineWidth = Math.max(2, world * 0.004 * (1 + k))
                ctx.beginPath()
                ctx.ellipse(cx, ccy, this.size * world * (1.4 - 0.6 * k), this.size * world * (0.7 - 0.3 * k), 0, 0, Math.PI * 2)
                ctx.stroke()
            }
        }
        // la onda oscura: un aro violeta que se agranda desde el titán
        const wv = this.wave
        if (wv && now - wv.at < BOSS.wave.growMs) {
            const t = (now - wv.at) / BOSS.wave.growMs
            const r = t * BOSS.wave.r * (this.reachK || 1) * world
            ctx.strokeStyle = `rgba(150, 70, 255, ${0.85 * (1 - t * 0.6)})`
            ctx.lineWidth = BOSS.wave.band * (this.reachK || 1) * world
            ctx.beginPath()
            ctx.arc(wv.x * world - view.camX, wv.y * world - view.camY, r, 0, Math.PI * 2)
            ctx.stroke()
            ctx.strokeStyle = `rgba(255, 220, 255, ${0.6 * (1 - t)})`
            ctx.lineWidth = Math.max(2, world * 0.003)
            ctx.stroke()
        }
        ctx.restore()
    }
}

function spawnBoss(now) {
    const m = state.match
    m.boss = true
    for (const g of state.gems || []) if (!g.fly) { g.fly = true; g.speed = 0 } // llega el jefe: todas las gemas que quedaron vienen a vos
    sound?.music?.play?.('boss') // llega el jefe: Epic Battle (en loop)
    let spot = null
    for (let i = 0; i < 40 && !spot; i++) {
        const s = spotNear([0.3, 0.42], state.enemies)
        if (Terrain.canStand(s.x, s.y, SIZE * BOSS.sizeK)) spot = s
    }
    const boss = new Boss(spot || Terrain.randomSpot(SIZE * BOSS.sizeK), now)
    boss.team = 'foes'
    state.enemies.push(boss)
    // entrada de jefe: temblor fuerte, destello oscuro y su nombre en grande
    state.bossIntroAt = now
    state.quake = { at: now, ms: 1100, px: 9 }
    state.flash = { at: now, ms: 650, rgb: '60, 10, 90' }
    sound?.titan?.('cry')
    showMapMessage(L(`${BOSS.icon} The ${BOSS.name} is here! Beat it to win`, `${BOSS.icon} ¡Llegó el ${BOSS.name}! Vencelo para ganar`, `${BOSS.icon} ${BOSS.name}が現れた！倒せば勝利`), 5000)
}

/** Golpe de un ataque del titán: saca una parte de tu vida máxima (la rodada lo esquiva). */
function titanHit(b, p, frac, now) {
    if (!Combat.canBeHit(p, now)) return false
    const k = (b.enraged ? BOSS.rage.hit : 1) * (b.dmg || 1) * (1 - gearBonus(p, 'shield')) * (1 - invRed(p)) * (state.demo ? (state.invasion?.active ? DEMO.hurt.tense.titan : DEMO.hurt.titan) : 1)
    const dmg = Math.max(1, Math.round(p.maxHp * frac * k))
    // v0.29 (Andres: que la Demo sea justa): sin piso de vida, el golpe entra entero también en la Demo
    p.hp = Math.max(0, p.hp - dmg)
    p.lastHitAt = now
    p.mercyUntil = now + (state.demo ? FOE.demoMercyMs : FOE.mercyMs)
    const killed = p.hp === 0
    if (killed) p.dead = true
    landHit(p, dmg, killed, b.id, Combat.ADVANTAGE, now)
    state.quake = { at: now, ms: 300, px: 5 }
    return true
}

/** El titán te persigue y elige un ataque según la distancia; cada uno se avisa antes de pegar. */
function bossRules(now) {
    for (const b of state.enemies) if (b.boss && !b.dead) titanRules(b, now)
}

function titanRules(b, now) {
    const p = state.player
    if (!p || p.dead) return
    const from = { x: b.x + b.size / 2, y: b.y + b.size / 2 }
    const to = { x: p.x + p.size / 2, y: p.y + p.size / 2 }
    const dist = Math.hypot(to.x - from.x, to.y - from.y)
    const toward = Math.atan2(to.y - from.y, to.x - from.x)
    const rk = b.reachK || 1 // la copia oscura pega con el alcance de un caballero, no de un titán
    // salida de emergencia: si con un pozo o un arbusto en el medio no se acercó nada en NAV.bossStuckMs, reaparece
    // en otro lado cerca del caballero (como cuando llegan los titanes)
    if (!b.prog || dist < b.prog.d - NAV.bossGain || dist < touchDist(b, p) * 2.5 || !b.navBlocked) b.prog = { d: dist, at: now }
    else if (now - b.prog.at > NAV.bossStuckMs && !b.attack && !(now < (b.lungeUntil || 0))) {
        for (let i = 0; i < 40; i++) {
            const sp = spotNear([0.3, 0.42], state.enemies.filter((e) => e !== b))
            if (Terrain.canStand(sp.x, sp.y, b.size)) { b.x = sp.x; b.y = sp.y; break }
        }
        b.prog = null
        b.navCheckAt = 0
        b.unstuck = (b.unstuck || 0) + 1
        state.quake = { at: now, ms: 500, px: 5 }
        sound?.titan?.('cry')
        return
    }
    if (!b.attack && !(now < (b.lungeUntil || 0))) b.face = toward
    // con la mitad de la vida se enfurece
    if (!b.enraged && b.hp <= b.maxHp * BOSS.rageAt) {
        b.enraged = true
        b.speed = b.baseSpeed * BOSS.rage.speed
        state.quake = { at: now, ms: 900, px: b.invader || b.copy ? 5 : 8 }
        if (!b.invader && !b.copy) state.flash = { at: now, ms: 500, rgb: '160, 20, 30' }
        sound?.titan?.('cry')
        if (b.copy) showMapMessage(L('🌑 Your dark copy is enraged!', '🌑 ¡Tu copia oscura se enfurece!'), 3000)
        else if (!b.invader) showMapMessage(L(`${BOSS.icon} The ${BOSS.name} is enraged!`, `${BOSS.icon} ¡El ${BOSS.name} se enfurece!`, `${BOSS.icon} ${BOSS.name}が怒り狂った！`), 3000)
    }
    const pace = b.enraged ? BOSS.rage.pace : 1
    // la embestida pega una vez si te alcanza
    if (now < (b.lungeUntil || 0)) {
        if (!b.lungeHit && dist < touchDist(b, p) * 1.3 && titanHit(b, p, BOSS.charge.hit, now)) b.lungeHit = true
        return
    }
    // la onda sigue creciendo: pega una vez cuando el aro te pasa por encima
    const wv = b.wave
    if (wv && !wv.hit && now - wv.at < BOSS.wave.growMs) {
        const r = ((now - wv.at) / BOSS.wave.growMs) * BOSS.wave.r * rk
        const d = Math.hypot(to.x - wv.x, to.y - wv.y)
        if (Math.abs(d - r) < BOSS.wave.band * rk + p.size * 0.3 && titanHit(b, p, BOSS.wave.hit, now)) wv.hit = true
    }
    const a = b.attack
    if (a) {
        if (now < a.at) return
        b.attack = null
        if (a.kind === 'slash') {
            b.swingAt = now
            sound?.titan?.('slash')
            const off = Math.abs(((toward - a.angle + Math.PI * 3) % (Math.PI * 2)) - Math.PI)
            if (dist < BOSS.slash.r * rk + p.size * 0.3 && off < BOSS.slash.arc / 2) titanHit(b, p, BOSS.slash.hit, now)
        } else if (a.kind === 'charge') {
            b.lungeAngle = a.angle
            b.face = a.angle
            b.lungeUntil = now + BOSS.lungeForMs
            b.lungeHit = false
            sound?.titan?.('charge')
        } else if (a.kind === 'wave') {
            b.castAt = now
            b.wave = { at: now, x: from.x, y: from.y, hit: false }
            state.quake = { at: now, ms: 350, px: 6 }
            sound?.titan?.('wave')
        }
        return
    }
    if (now < b.nextAttackAt) return
    let kind = null
    if (dist < BOSS.slash.reach * rk) kind = 'slash'
    if (now >= b.nextWaveAt && dist < BOSS.wave.reach * rk && (kind === null || Math.random() < 0.35)) kind = 'wave'
    if (!kind && dist < BOSS.charge.reach * rk) kind = 'charge'
    if (!kind) return
    const cfg = BOSS[kind]
    const windMs = cfg.windMs * (b.enraged ? 0.8 : 1)
    b.attack = { kind, at: now + windMs, windMs, angle: toward }
    b.busyUntil = now + windMs
    b.nextAttackAt = now + windMs + cfg.cdMs * pace
    if (kind === 'wave') b.nextWaveAt = now + BOSS.wave.cdMs * pace
}

/** Jefe derrotado: ganás la partida, con un destello dorado (las alas ya no salen de acá: Inventario, master level 400). */
function bossDefeated(now) {
    const p = state.player
    state.match.bossDoneAt = now - state.match.at
    state.match.winAt = now + MATCH.winHoldMs // unos segundos para festejar y termina
    // New Game+: se desbloquea la vuelta siguiente (es parte del juego completo: la prueba no lo abre)
    if (!state.trial) {
        ngWon = Math.max(ngUnlocked(), (state.ng || 0) + 1)
        try { localStorage.setItem(NG_KEY, String(ngWon)) } catch (e) { /* nada */ }
    }
    if (!p) return
    for (let i = 0; i < 3; i++) state.bursts.push({ id: p.id, element: 'HOLY', at: now + i * 150 })
    state.wingFx = now
    sound?.fanfare()
    sound?.pickup()
    showMapMessage(L(`${BOSS.icon} ${BOSS.name} defeated!`, `${BOSS.icon} ¡Venciste al ${BOSS.name}!`, `${BOSS.icon} ${BOSS.name}を倒した！`), 5000)
    for (const e of state.enemies) if (e.foe && !e.dead) { e.dead = true; e.diedAt = now } // la horda se deshace
}

/** A mitad de la partida: aviso (pantalla que late en morado y el cartel) y después llega la copia oscura. */
function darkCopyRules(now, elapsed) {
    const m = state.match
    if (!m || m.boss || m.darkAt) return
    if (!m.darkWarnAt && elapsed >= DARK.atMs - DARK.warnMs) {
        m.darkWarnAt = now
        sound?.titan?.('warning')
        showMapMessage(L('🌑 Something dark is following you…', '🌑 Algo oscuro te sigue los pasos…'), DARK.warnMs)
    }
    if (!m.darkWarnAt) return
    if (!m.darkVoiced && now - m.darkWarnAt >= DEMO.invasion.voiceMs) {
        m.darkVoiced = true
        sound?.titan?.('voice') // la misma voz del Titán (Andrés) en el aviso de la copia oscura
    }
    if (elapsed < DARK.atMs) {
        const k = clamp((now - m.darkWarnAt) / DARK.warnMs, 0, 1)
        if (!state.quake || now - state.quake.at > state.quake.ms) state.quake = { at: now, ms: 260, px: Math.round(1 + 4 * k) }
        return
    }
    spawnDarkCopy(now)
}

/** Aparece la copia oscura cerca: tu armadura y tu etapa de ahora, en morado oscuro con ojos rojos. */
function spawnDarkCopy(now) {
    const m = state.match
    const p = state.player
    m.darkAt = now
    if (!p) return
    const size = SIZE * BOSS.sizeK * DARK.scale
    let spot = null
    for (let i = 0; i < 40 && !spot; i++) {
        const s = spotNear([0.22, 0.32], state.enemies)
        if (Terrain.canStand(s.x, s.y, size)) spot = s
    }
    const copy = new Boss(spot || Terrain.randomSpot(size), now, {
        copy: true, id: 'dark-copy', scale: DARK.scale, hpK: DARK.hpK, reachK: DARK.reachK, speedK: DARK.speedK, dmgK: DARK.dmgK,
        sheet: p.sheet || sheetOf(lookStage(p.level)), // tu look de ahora (la armadura del Inventario)
    })
    copy.team = 'foes'
    copy.level = p.level
    copy.xp = Math.round(xpToNextNow(p.level) * DARK.xpK)
    state.enemies.push(copy)
    m.darkCopy = copy
    sound?.music?.play?.('boss')
    state.bossIntro = { name: L('Dark copy', 'Copia oscura'), title: L('You have been invaded by a dark copy', 'Te ha invadido una copia oscura') }
    state.bossIntroAt = now
    state.quake = { at: now, ms: 800, px: 6 }
    state.flash = { at: now, ms: 650, rgb: '70, 10, 110' }
    sound?.titan?.('cry')
    showMapMessage(L('🌑 You have been invaded by a dark copy!', '🌑 ¡Te ha invadido una copia oscura!'), 4000)
}

/** Cayó la copia oscura: vuelve la música del mapa (si no llegó el jefe) y festejo. */
function copyDefeated(now) {
    const m = state.match
    if (m) m.darkDoneAt = now
    if (m && !m.boss) sound?.music?.play?.(themeOf(LEVEL_1.map) === 'SHADOW' ? 'dark' : 'level1')
    sound?.fanfare?.()
    showMapMessage(L('🌑 You defeated your dark copy!', '🌑 ¡Venciste a tu copia oscura!'), 4000)
}

/** Aviso de la copia oscura: la pantalla late en morado desde los bordes y el cartel titila arriba. */
function drawDarkWarning(width, height, now) {
    const m = state.match
    if (!m || !m.darkWarnAt || m.darkAt) return
    const k = clamp((now - m.darkWarnAt) / DARK.warnMs, 0, 1)
    const beat = 0.5 + 0.5 * Math.sin((now - m.darkWarnAt) / (260 - 140 * k))
    const a = (0.18 + 0.32 * k) * (0.45 + 0.55 * beat)
    ctx.save()
    const g = ctx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * 0.28, width / 2, height / 2, Math.hypot(width, height) * 0.6)
    g.addColorStop(0, 'rgba(90, 10, 140, 0)')
    g.addColorStop(1, `rgba(90, 10, 140, ${a})`)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, width, height)
    ctx.restore()
    // el texto va en la capa de arriba (Andres: que no lo tapen el caballero, su nombre, su vida ni los números de daño)
    const c = topCtx()
    c.save()
    const big = Math.round(Math.min(width * 0.055, height * 0.08))
    // v0.29: la misma letra pixel que los avisos de titanes, en violeta, con las señales de peligro
    const text = L('A DARK COPY HAS INVADED YOU', '¡TE HA INVADIDO UNA COPIA OSCURA!')
    const px = pixelFit(c, text, Math.round(big * 0.55), width * 0.7)
    c.font = PIXEL_FONT(px)
    const tw = c.measureText(text).width
    const u = Math.max(2, Math.round(px / 6.5))
    const half = tw / 2 + px * 0.4 + u * 9 + px * 0.5
    // debajo del minimapa y la tira de equipo si el texto les pasa por debajo
    const y = Math.max(height * 0.26, topClear(width, height, half) + px * 1.2 + Math.max(8, px * 0.3))
    c.globalAlpha = 0.55 + 0.45 * beat
    const cfg = ALERT_TITLE.DARK
    drawAlertBand(c, width, y - px * 1.2, px * 2.4, cfg.glow, px)
    drawPixelTitle(c, text, width / 2, y, px, cfg, warnArt)
    for (const side of [-1, 1]) drawWarnSign(c, width / 2 + side * (tw / 2 + px * 0.4 + u * 4.5 + px * 0.5), y, u)
    c.restore()
}

/** Destello dorado al ganar las alas: un rayo de luz que sube y plumas que caen. */
function drawWingFx({ world, camX, camY, time }) {
    const p = state.player
    if (!p || !state.wingFx) return
    const t = (time - state.wingFx) / 1600
    if (t < 0 || t > 1) return
    const x = (p.x + p.size / 2) * world - camX
    const y = (p.y + p.size * 0.2) * world - camY
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    const g = ctx.createLinearGradient(x, y - world * 0.35, x, y + world * 0.05)
    g.addColorStop(0, `rgba(255, 214, 120, 0)`)
    g.addColorStop(1, `rgba(255, 214, 120, ${0.55 * (1 - t)})`)
    ctx.fillStyle = g
    const w = world * 0.05 * (1 - t * 0.5)
    ctx.fillRect(x - w / 2, y - world * 0.35, w, world * 0.4)
    ctx.fillStyle = `rgba(255, 240, 200, ${1 - t})`
    const u = Math.max(2, Math.round(world * 0.004))
    for (let i = 0; i < 14; i++) {
        const a = (i / 14) * Math.PI * 2
        const r = world * (0.03 + 0.09 * t)
        ctx.fillRect(Math.round(x + Math.cos(a) * r), Math.round(y + Math.sin(a) * r * 0.7 + world * 0.04 * t), u, u)
    }
    ctx.restore()
}

/**
 * Cartel de entrada del mapa: "Praderas" en grande y "Mapa 1" abajo, con fundido. Va en su propio lienzo, encima de
 * los nombres y las barras de vida (que son del DOM, arriba del mapa), para que tape todo mientras está (Andres).
 */
const introCtx = dom.intro?.getContext?.('2d') || null
/** La capa de arriba del mapa (sobre los sprites, nombres, barras de vida y números de daño); si no está, el mapa. */
function topCtx() {
    if (!introCtx) return ctx
    introShown = true
    return introCtx
}
let introShown = false
/** Deja listo el lienzo de arriba (cartel del mapa y daño recibido): mismo tamaño que el mapa y limpio si se usó. */
function overlayBegin() {
    if (!introCtx) return
    const { width: w, height: h } = dom.canvas
    if (dom.intro.width !== w || dom.intro.height !== h) { dom.intro.width = w; dom.intro.height = h; introShown = true }
    if (introShown) { introCtx.clearRect(0, 0, w, h); introShown = false }
}
function drawMapIntro(key = 'mapIntro') {
    const ic = introCtx || ctx
    const it = state[key]
    if (!it) return
    const cfg = it.cfg || MAP_INTRO[it.map] // el cartel del Nivel Dios trae su nombre y sus colores
    const name = it.name || ARENAS[it.map]?.label
    if (!cfg || !name) return
    const t = performance.now() - it.at
    const total = MAP_INTRO.inMs + MAP_INTRO.holdMs + MAP_INTRO.outMs
    if (t < 0) return
    if (t > total) { state[key] = null; return }
    introShown = true
    const a = t < MAP_INTRO.inMs ? t / MAP_INTRO.inMs : t > MAP_INTRO.inMs + MAP_INTRO.holdMs ? 1 - (t - MAP_INTRO.inMs - MAP_INTRO.holdMs) / MAP_INTRO.outMs : 1
    const { width, height } = dom.canvas
    const big = Math.round(Math.min(width * 0.075, height * 0.1))
    const inK = clamp(t / MAP_INTRO.inMs, 0, 1)
    const outK = clamp((t - MAP_INTRO.inMs - MAP_INTRO.holdMs) / MAP_INTRO.outMs, 0, 1)
    const pop = 1
    const y = height * 0.36
    // Andres: entra deslizándose desde la izquierda (frena al llegar al centro) y se va hacia la derecha; el texto
    // chico llega un poquito después que el nombre
    const slide = (k) => -((1 - k) ** 3) * width * 0.6 + outK ** 2 * width * 0.35
    const subIn = clamp((t - MAP_INTRO.inMs * 0.25) / MAP_INTRO.inMs, 0, 1)
    const font = (px) => `${px}px "Press Start 2P", "TH Japanese", monospace`
    ic.save()
    ic.globalAlpha = clamp(a, 0, 1)
    // banda de fondo teñida con el color del mapa, con filos finos arriba y abajo
    const band = ic.createLinearGradient(0, 0, width, 0)
    band.addColorStop(0, `rgba(${cfg.glow}, 0)`)
    band.addColorStop(0.5, 'rgba(0, 0, 0, .55)')
    band.addColorStop(1, `rgba(${cfg.glow}, 0)`)
    ic.fillStyle = band
    // sin texto chico la banda se achica y queda pareja alrededor del nombre
    const hasSub = !!cfg.sub
    const bandTop = hasSub ? y - big * 1.05 : y - big * 0.8
    const bandH = hasSub ? big * 2.2 : big * 1.6
    ic.fillRect(0, bandTop, width, bandH)
    const edgeLine = ic.createLinearGradient(0, 0, width, 0)
    edgeLine.addColorStop(0, `rgba(${cfg.glow}, 0)`)
    edgeLine.addColorStop(0.5, `rgba(${cfg.glow}, .9)`)
    edgeLine.addColorStop(1, `rgba(${cfg.glow}, 0)`)
    ic.fillStyle = edgeLine
    const hair = Math.max(2, Math.round(big * 0.05))
    ic.fillRect(0, bandTop, width, hair)
    ic.fillRect(0, bandTop + bandH - hair, width, hair)
    // el nombre se arma aparte (degradé, brillo) y se pega con su borde y su sombra
    const px = Math.round(big * pop)
    ic.font = font(px)
    const tw = Math.ceil(ic.measureText(name).width)
    const pad = Math.ceil(px * 0.3)
    const art = mapIntroArt(name, px, tw, pad, cfg, t)
    const x0 = Math.round(width / 2 - art.width / 2 + slide(inK))
    const y0 = Math.round(y - art.height / 2)
    const sh = Math.max(3, Math.round(px * 0.08)) // sombra dura, abajo a la derecha
    ic.save()
    ic.globalAlpha *= 0.85
    ic.drawImage(art.shadow, x0 + sh, y0 + sh)
    ic.restore()
    ic.drawImage(art.canvas, x0, y0)
    // texto chico con rayitas a los costados, en el tono del mapa
    if (!hasSub) { ic.restore(); return }
    const small = Math.max(10, Math.round(big * 0.32))
    const sy = y + big * 0.95
    ic.translate(Math.round(slide(subIn)), 0)
    ic.font = font(small)
    ic.textAlign = 'center'
    ic.textBaseline = 'middle'
    const sw = ic.measureText(cfg.sub).width
    ic.lineWidth = Math.max(2, small * 0.2)
    ic.strokeStyle = cfg.edge
    ic.fillStyle = cfg.subColor
    ic.strokeText(cfg.sub, width / 2, sy)
    ic.fillText(cfg.sub, width / 2, sy)
    const dash = Math.round(small * 2.2 * subIn)
    const gap = Math.round(small * 0.8)
    const lh = Math.max(2, Math.round(small * 0.22))
    ic.fillStyle = cfg.mid
    for (const side of [-1, 1]) {
        const xEdge = width / 2 + side * (sw / 2 + gap)
        ic.fillRect(side < 0 ? xEdge - dash : xEdge, Math.round(sy - lh / 2), dash, lh)
        ic.fillRect(side < 0 ? xEdge - dash - lh * 3 : xEdge + dash + lh * 2, Math.round(sy - lh / 2), lh, lh) // puntito
    }
    ic.restore()
}

// lienzo aparte para el nombre del mapa: degradé en franjas, borde y un brillo que lo cruza una vez
const introArt = { canvas: null, shadow: null }
function mapIntroArt(name, px, tw, pad, cfg, t, store = introArt) {
    const w = tw + pad * 2
    const h = Math.ceil(px * 1.3) + pad * 2
    for (const k of ['canvas', 'shadow']) {
        if (!store[k]) store[k] = document.createElement('canvas')
        if (store[k].width !== w || store[k].height !== h) { store[k].width = w; store[k].height = h }
    }
    const c = store.canvas.getContext('2d')
    const cx = w / 2
    const cy = h / 2
    const top = cy - px / 2
    c.clearRect(0, 0, w, h)
    c.font = `${px}px "Press Start 2P", "TH Japanese", monospace`
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    // letra: tres franjas duras de arriba abajo (claro, medio, oscuro), como el pixel art
    const fill = c.createLinearGradient(0, top, 0, top + px)
    fill.addColorStop(0, cfg.top)
    fill.addColorStop(0.34, cfg.top)
    fill.addColorStop(0.34, cfg.mid)
    fill.addColorStop(0.68, cfg.mid)
    fill.addColorStop(0.68, cfg.low)
    fill.addColorStop(1, cfg.low)
    c.fillStyle = fill
    c.fillText(name, cx, cy)
    // brillo: una franja clara en diagonal cruza las letras una vez, apenas terminan de entrar
    const sweepMs = 900
    const st = (t - MAP_INTRO.inMs * 0.6) / sweepMs
    if (st > 0 && st < 1) {
        const bx = -w * 0.3 + st * w * 1.6
        const shine = c.createLinearGradient(bx - px, 0, bx + px, px * 0.6)
        shine.addColorStop(0, 'rgba(255,255,255,0)')
        shine.addColorStop(0.5, 'rgba(255,255,255,.85)')
        shine.addColorStop(1, 'rgba(255,255,255,0)')
        c.globalCompositeOperation = 'source-atop'
        c.fillStyle = shine
        c.fillRect(0, 0, w, h)
        c.globalCompositeOperation = 'source-over'
    }
    // borde: uno oscuro del tono del mapa por detrás de la letra
    c.globalCompositeOperation = 'destination-over'
    c.lineJoin = 'miter'
    c.lineWidth = Math.max(4, px * 0.2)
    c.strokeStyle = cfg.edge
    c.strokeText(name, cx, cy)
    c.globalCompositeOperation = 'source-over'
    // sombra: la misma silueta, toda del color del borde
    const s = store.shadow.getContext('2d')
    s.clearRect(0, 0, w, h)
    s.drawImage(store.canvas, 0, 0)
    s.globalCompositeOperation = 'source-in'
    s.fillStyle = cfg.edge
    s.fillRect(0, 0, w, h)
    s.globalCompositeOperation = 'source-over'
    return { canvas: store.canvas, shadow: store.shadow, width: w, height: h }
}

// v0.29 (Andres: "que sigan con la estética del juego"): los avisos de titanes usan la misma letra pixel que el cartel
// del mapa, con sus franjas de color, borde y sombra dura (antes Oswald liso). Colores propios de cada aviso.
const PIXEL_FONT = (px) => `${px}px "Press Start 2P", "TH Japanese", monospace`
const ALERT_TITLE = {
    WARN: { top: '#ffe2d6', mid: '#ff4636', low: '#b0101c', edge: '#2a0006', glow: '200, 20, 30' }, // ¡Vienen titanes!
    INVASION: { top: '#f7efff', mid: '#c89bf6', low: '#7a45c4', edge: '#1c0730', glow: '120, 64, 200', subColor: '#ff6a55', subEdge: '#2a0006' }, // entrada de titanes
    DARK: { top: '#f3e2ff', mid: '#c77dff', low: '#7d2fc0', edge: '#1a0026', glow: '120, 30, 170' }, // copia oscura
}
const warnArt = { canvas: null, shadow: null }
const bossArt = { canvas: null, shadow: null }
/** Un título en letra pixel con franjas, borde y sombra dura, centrado en (cx, cy). Devuelve su ancho. */
function drawPixelTitle(c, text, cx, cy, px, cfg, store) {
    c.font = PIXEL_FONT(px)
    const tw = Math.ceil(c.measureText(text).width)
    const art = mapIntroArt(text, px, tw, Math.ceil(px * 0.3), cfg, -1, store)
    const x0 = Math.round(cx - art.width / 2)
    const y0 = Math.round(cy - art.height / 2)
    const sh = Math.max(3, Math.round(px * 0.08))
    c.save()
    c.globalAlpha *= 0.85
    c.drawImage(art.shadow, x0 + sh, y0 + sh)
    c.restore()
    c.drawImage(art.canvas, x0, y0)
    return art.width
}
/** Tamaño de letra pixel para que el texto entre en maxW (la Press Start 2P es ancha: ~1 px de ancho por px por letra). */
const pixelFit = (c, text, want, maxW) => {
    c.font = PIXEL_FONT(want)
    const w = c.measureText(text).width
    return Math.max(8, Math.floor(w > maxW ? want * maxW / w : want))
}
// señal de peligro en pixel art (diseño propio): triángulo amarillo con borde oscuro y el signo de exclamación
const WARN_SIGN = [
    '....o....',
    '...oYo...',
    '...oYo...',
    '..oYkYo..',
    '..oYkYo..',
    '.oYYkYYo.',
    '.oYYYYYo.',
    'oYYYkYYYo',
    'ooooooooo',
]
const WARN_SIGN_COLORS = { o: '#2a0006', Y: '#ffcf3a', k: '#2a0006' }
function drawWarnSign(c, cx, cy, u) {
    for (let r = 0; r < WARN_SIGN.length; r++) {
        for (let col = 0; col < WARN_SIGN[r].length; col++) {
            const ch = WARN_SIGN[r][col]
            if (ch === '.') continue
            c.fillStyle = WARN_SIGN_COLORS[ch]
            c.fillRect(Math.round(cx + (col - 4.5) * u), Math.round(cy + (r - 4.5) * u), u, u)
        }
    }
}
/** Franja de fondo de un aviso: oscura en el medio, teñida a los costados, con filos finos del color del aviso. */
function drawAlertBand(c, width, top, h, glow, px) {
    const band = c.createLinearGradient(0, 0, width, 0)
    band.addColorStop(0, `rgba(${glow}, .25)`)
    band.addColorStop(0.5, 'rgba(0, 0, 0, .6)')
    band.addColorStop(1, `rgba(${glow}, .25)`)
    c.fillStyle = band
    c.fillRect(0, top, width, h)
    const edge = c.createLinearGradient(0, 0, width, 0)
    edge.addColorStop(0, `rgba(${glow}, 0)`)
    edge.addColorStop(0.5, `rgba(${glow}, .95)`)
    edge.addColorStop(1, `rgba(${glow}, 0)`)
    c.fillStyle = edge
    const hair = Math.max(2, Math.round(px * 0.06))
    c.fillRect(0, top, width, hair)
    c.fillRect(0, top + h - hair, width, hair)
}

/** Barra de vida grande del jefe arriba del mapa, con su nombre, la marca de la mitad y su entrada en grande. */
/** Entrada del jefe o de la invasión: su nombre en grande en el medio de la pantalla, en la capa de arriba
    (Andres: el caballero, su nombre, su vida y los números de daño no lo tienen que tapar). */
function drawBossIntro() {
    const now = clock()
    const t = (now - (state.bossIntroAt ?? -1e9)) / BOSS.introMs
    if (t < 0 || t >= 1) return
    const { width, height } = dom.canvas
    const c = topCtx()
    c.save()
    const a = t < 0.15 ? t / 0.15 : t > 0.75 ? (1 - t) / 0.25 : 1
    const big = Math.round(Math.min(width * 0.09, height * 0.12))
    c.globalAlpha = a
    const cfg = ALERT_TITLE.INVASION
    const intro = state.bossIntro || BOSS
    const name = intro.name.toUpperCase()
    const title = intro.title.toUpperCase()
    // v0.29: letra pixel con franjas violetas, borde y sombra, como el cartel del mapa
    const px = pixelFit(c, name, Math.round(big * 0.62), width * 0.86)
    const small = pixelFit(c, title, Math.max(9, Math.round(big * 0.24)), width * 0.8)
    const top = height * 0.34
    const bandH = px * 1.5 + small * 2.4
    drawAlertBand(c, width, top, bandH, cfg.glow, px)
    drawPixelTitle(c, name, width / 2, top + px * 1.0, px, cfg, bossArt)
    c.font = PIXEL_FONT(small)
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.lineJoin = 'miter'
    c.lineWidth = Math.max(3, small * 0.3)
    c.strokeStyle = cfg.subEdge
    c.fillStyle = cfg.subColor
    const sy = top + px * 1.55 + small * 1.0
    c.strokeText(title, width / 2, sy)
    c.fillText(title, width / 2, sy)
    c.restore()
}

function drawBossBar() {
    const b = state.enemies.find((e) => e.boss && !e.copy && !e.dead) || state.enemies.find((e) => e.boss && !e.dead)
    const { width, height } = dom.canvas
    const now = clock()
    drawInvasionWarning(width, height, now)
    drawDarkWarning(width, height, now)
    // destello de pantalla (entrada del jefe, se enfurece)
    const f = state.flash
    if (f && now - f.at < f.ms) {
        ctx.fillStyle = `rgba(${f.rgb}, ${0.55 * (1 - (now - f.at) / f.ms)})`
        ctx.fillRect(0, 0, width, height)
    }
    if (!b) return
    const dpr = state.dpr || 1
    let w = Math.round(Math.min(width * 0.72, 600 * dpr))
    // si el minimapa (ahora más grande) le queda encima, la barra se achica para pasar a su izquierda
    const mm = state.minimapBox
    if (mm && mm.x < (width + w) / 2 + 10 * dpr) {
        const fit = Math.round(2 * (mm.x - 10 * dpr) - width)
        if (fit >= Math.min(width * 0.45, 260 * dpr)) w = fit
    }
    const h = Math.max(10, Math.round(Math.min(width * 0.018, 16 * dpr)))
    const x = Math.round((width - w) / 2)
    // debajo del reloj de la partida y de todo lo fijo de arriba que le quede encima: cartel DEMO/AFK,
    // tira de equipo, minimapa (Andres: que no tape la vida de los titanes)
    const label = Math.max(12, Math.round(h * 1.25))
    const y = Math.round(Math.max(84 * dpr, topClear(width, height, w / 2 + 3) + label + 10 * dpr))
    // en la invasión, una sola barra con la vida que les queda a todos los titanes juntos
    const inv = b.invader ? state.invasion : null
    const ratio = inv
        ? clamp(inv.titans.reduce((a, t) => a + Math.max(0, t.dead ? 0 : t.hp), 0) / (DEMO.invasion.count * b.maxHp), 0, 1)
        : clamp(b.hp / b.maxHp, 0, 1)
    ctx.save()
    ctx.fillStyle = 'rgba(0,0,0,.75)'
    ctx.fillRect(x - 3, y - 3, w + 6, h + 6)
    ctx.strokeStyle = b.enraged ? '#e0473a' : b.copy ? '#b06cff' : '#8a5cd6'
    ctx.lineWidth = 2
    ctx.strokeRect(x - 3, y - 3, w + 6, h + 6)
    const g = ctx.createLinearGradient(x, 0, x + w, 0)
    g.addColorStop(0, '#5b0f1c')
    g.addColorStop(1, b.enraged ? '#e0473a' : '#7a3fd0')
    ctx.fillStyle = g
    ctx.fillRect(x, y, Math.round(w * ratio), h)
    ctx.fillStyle = 'rgba(255,255,255,.18)'
    ctx.fillRect(x, y, Math.round(w * ratio), Math.max(2, Math.round(h * 0.3)))
    ctx.fillStyle = 'rgba(255,255,255,.7)'
    if (!inv) ctx.fillRect(Math.round(x + w * BOSS.rageAt) - 1, y - 2, 2, h + 4) // la mitad: ahí se enfurece
    ctx.font = `bold ${label}px Oswald, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'bottom'
    ctx.fillStyle = '#fff'
    const rage = b.enraged ? L(' · enraged', ' · furioso') : ''
    if (inv) {
        const left = DEMO.invasion.count - inv.titans.filter((t) => t.dead).length
        ctx.fillText(`${BOSS.icon} ${L('TITAN INVASION', 'INVASIÓN DE TITANES')} · ${left}/${DEMO.invasion.count}`, width / 2, y - 5)
    } else if (b.copy) {
        const who = NICK ? L(`DARK COPY OF ${NICK.toUpperCase()}`, `COPIA OSCURA DE ${NICK.toUpperCase()}`, `${NICK.toUpperCase()}のダークコピー`) : L('YOUR DARK COPY', 'TU COPIA OSCURA')
        ctx.fillText(`🌑 ${who} · ${L('Lv.', 'Lv.')} ${b.level}${rage}`, width / 2, y - 5)
    } else {
        ctx.fillText(`${BOSS.icon} ${BOSS.name.toUpperCase()}${rage}`, width / 2, y - 5)
    }
    ctx.restore()
}

// ================= TIEMPO DE LA PARTIDA (modo Play) =================
const fmtTime = (ms) => {
    const sec = Math.max(0, Math.ceil(ms / 1000))
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`
}

/** Reloj de la partida (MATCH_MIN minutos): aviso y llegada del jefe; ganás al derrotarlo y perdés si te matan. */
function matchRules(now) {
    const m = state.match
    if (!m || state.over) return
    const elapsed = now - m.at
    sound?.music?.intensity?.(elapsed / MATCH.bossAt) // la música del nivel suma capas a medida que pasan los minutos
    if (!m.boss && !m.warned && elapsed >= MATCH.bossAt - MATCH.warnMs) {
        m.warned = true
        showMapMessage(L(`${BOSS.icon} The ${BOSS.name} is coming…`, `${BOSS.icon} Se acerca el ${BOSS.name}…`, `${BOSS.icon} ${BOSS.name}が近づいてくる…`), MATCH.warnMs)
    }
    if (!m.boss && elapsed >= MATCH.bossAt) spawnBoss(now)
    darkCopyRules(now, elapsed)
    if (!m.lateSaid && elapsed >= LATE.fromMs + LATE.sayMs) {
        m.lateSaid = true
        showMapMessage(L("🌩️ New powers unlocked: Heaven's Lightning and Radiant Blades. Look for them when you level up!", '🌩️ Nuevos poderes: Rayo celestial y Espadas radiantes. ¡Buscalos al subir de nivel!'), 4000)
    }
    bossRules(now)
    updateMatchTimer(now)
    const p = state.player
    if (p && p.dead && !m.lostAt) m.lostAt = now + 1200 // se ve la caída y termina
    if (m.lostAt && now >= m.lostAt) return endMatch(now, false)
    if (m.winAt && now >= m.winAt) return state.trial ? endTrial(now) : endMatch(now, true)
}

const HUD_EVERY_MS = 200
/** Reloj de la partida: cuenta para arriba hasta el final (cuando llega el jefe) y abajo, las ratas eliminadas. */
function updateMatchTimer(now) {
    const m = state.match
    if (!dom.matchTimer) return
    // v0.33: los números de arriba cambian 5 veces por segundo, no en cada cuadro (en el celular, cada cambio de texto
    // obligaba a acomodar y pintar el cartel de nuevo)
    if (Math.abs(now - (state.hudAt ?? -1e9)) < HUD_EVERY_MS) return
    state.hudAt = now
    // Andres v0.27: la Demo también muestra el reloj (15:00, ver DEMO.matchMs), las ratas y el DPS/XP
    const d = !m && state.demo && !state.demo.manual ? state.demo : null
    if (dom.matchHud) dom.matchHud.hidden = !m && !state.demo
    const t = m ? Math.max(0, now - m.at) : d ? Math.max(0, now - d.startAt) : 0
    const ng = state.ng ? ` · NG+${state.ng > 1 ? state.ng : ''}` : ''
    const text = d ? `⏱ ${fmtTime(Math.min(t, DEMO.matchMs))} / ${fmtTime(DEMO.matchMs)}` : !m ? '' : m.boss ? `${BOSS.icon} ${fmtTime(t)}${ng}` : `⏱ ${fmtTime(Math.min(t, MATCH.bossAt))} / ${fmtTime(MATCH.bossAt)}${ng}`
    if (dom.matchTimer.textContent !== text) dom.matchTimer.textContent = text
    const kills = m || state.demo ? `💀 ${state.kills}` : ''
    if (dom.killCount && dom.killCount.textContent !== kills) dom.killCount.textContent = kills
    // Andres v0.27: DPS promedio desde el principio de la partida (daño total / tiempo jugado, sin pausas), el daño total al lado y la experiencia ganada
    if (dom.runStats) {
        const r = state.run || { dmg: 0, xp: 0 }
        const dps = t >= 1000 ? r.dmg / (t / 1000) : 0
        const stats = m || d ? `⚔ ${fmtNum(dps)} DPS · ${fmtNum(r.dmg)} · ✨ ${fmtNum(r.xp)} XP` : ''
        if (dom.runStats.textContent !== stats) dom.runStats.textContent = stats
    }
}

/** Números del contador: enteros con separador de miles; desde 100 mil, en k (y M), con un decimal. */
function fmtNum(n) {
    const locale = globalThis.I18n?.locale || 'es-UY'
    const v = Math.max(0, Math.round(n || 0))
    if (v < 100000) return v.toLocaleString(locale)
    const [d, u] = v < 1e6 ? [1e3, 'k'] : [1e6, 'M']
    return (v / d).toLocaleString(locale, { maximumFractionDigits: v / d < 100 ? 1 : 0 }) + u
}

/** Botón de prueba ⏩: adelanta el reloj hasta 5 s antes de que llegue el jefe. */
function skipAhead() {
    const m = state.match
    if (!m || state.over || m.boss || !adminOn()) return // truco: solo en el modo admin
    const now = clock()
    const target = MATCH.bossAt - MATCH.skipTo
    if (now - m.at < target) m.at = now - target
}

/** Modo admin: 15 toques seguidos (menos de 1,5 s entre uno y otro) en la versión del menú lo prenden o lo apagan. */
const adminMode = (() => {
    let n = 0
    let last = 0
    const apply = () => document.body.classList.toggle('is-admin', adminOn())
    const toast = (text) => {
        const el = document.createElement('div')
        el.className = 'admin-toast'
        el.setAttribute('role', 'status')
        el.textContent = text
        document.body.appendChild(el)
        setTimeout(() => el.remove(), 2200)
    }
    const flip = () => {
        const on = !adminOn()
        adminMem = on
        try { on ? localStorage.setItem(ADMIN.key, '1') : localStorage.removeItem(ADMIN.key) } catch (e) { /* sin localStorage */ }
        apply()
        toast(on ? L('Admin mode on · test tricks in the match', 'Modo admin activado · trucos de prueba en la partida') : L('Admin mode off', 'Modo admin desactivado'))
    }
    return {
        init() {
            apply()
            const el = document.querySelector('.game-version--logo') // la etiqueta de la versión bajo el logo
            el?.addEventListener('pointerdown', () => {
                const now = performance.now()
                n = now - last < ADMIN.gapMs ? n + 1 : 1
                last = now
                if (n >= ADMIN.taps) { n = 0; flip() }
            })
        },
    }
})()

/** Navidad: muestra el cartel y la nieve del menú solo en fecha (ver XMAS). */
function xmasDecor() {
    const on = xmasOn()
    document.querySelectorAll('[data-xmas]').forEach((el) => { el.hidden = !on })
    const t = document.querySelector('[data-xmas-title]')
    const sub = document.querySelector('[data-xmas-sub]')
    // Andres: arriba, chico, que es una prueba por las fiestas; abajo el saludo grande (el orden lo pone el HTML)
    if (t) t.textContent = L('Merry Christmas!', '¡Feliz Navidad!')
    if (sub) sub.textContent = L('Special holiday test', 'Prueba especial por fiestas')
}

/**
 * Ranking de países por DPS (Andres): una tarjeta a la derecha del menú con banderitas en pixel art propio (no emoji:
 * Windows no dibuja los emoji de banderas). Solo Latinoamérica, Uruguay primero y Argentina segunda. Todavía no hay
 * datos reales (el juego no tiene servidor), así que todos van en 0 y la tarjeta avisa que el online está deshabilitado.
 * Solo se ve en pantallas anchas, donde entra al costado sin tapar el menú; en el celular no aparece.
 */
const rankCard = (() => {
    // banderas de 12x8 en pixel art: cada letra es un color, una fila por línea
    const C = { w: '#f4f4f4', b: '#2b5fbd', s: '#74acdf', y: '#f7c514', r: '#d52b1e', g: '#1f9a4a', k: '#7a4a1e', n: '#0b3a8c' }
    const FLAGS = {
        uy: ['wwwwwwwwwwww', 'wyywbbbbbbbb', 'wyywwwwwwwww', 'wwwwbbbbbbbb', 'wwwwwwwwwwww', 'bbbbbbbbbbbb', 'wwwwwwwwwwww', 'bbbbbbbbbbbb'],
        ar: ['ssssssssssss', 'ssssssssssss', 'ssssssssssss', 'wwwwwyywwwww', 'wwwwwyywwwww', 'ssssssssssss', 'ssssssssssss', 'ssssssssssss'],
        br: ['gggggggggggg', 'gggggyyggggg', 'gggyyyyyyggg', 'gyyyynnyyyyg', 'gyyyynnyyyyg', 'gggyyyyyyggg', 'gggggyyggggg', 'gggggggggggg'],
        cl: ['nnnnwwwwwwww', 'nwwnwwwwwwww', 'nwwnwwwwwwww', 'nnnnwwwwwwww', 'rrrrrrrrrrrr', 'rrrrrrrrrrrr', 'rrrrrrrrrrrr', 'rrrrrrrrrrrr'],
        mx: ['ggggwwwwrrrr', 'ggggwwwwrrrr', 'ggggwwwwrrrr', 'ggggwkkwrrrr', 'ggggwkkwrrrr', 'ggggwwwwrrrr', 'ggggwwwwrrrr', 'ggggwwwwrrrr'],
        co: ['yyyyyyyyyyyy', 'yyyyyyyyyyyy', 'yyyyyyyyyyyy', 'yyyyyyyyyyyy', 'nnnnnnnnnnnn', 'nnnnnnnnnnnn', 'rrrrrrrrrrrr', 'rrrrrrrrrrrr'],
        pe: ['rrrrwwwwrrrr', 'rrrrwwwwrrrr', 'rrrrwwwwrrrr', 'rrrrwwwwrrrr', 'rrrrwwwwrrrr', 'rrrrwwwwrrrr', 'rrrrwwwwrrrr', 'rrrrwwwwrrrr'],
        py: ['rrrrrrrrrrrr', 'rrrrrrrrrrrr', 'rrrrrrrrrrrr', 'wwwwwyywwwww', 'wwwwwyywwwww', 'nnnnnnnnnnnn', 'nnnnnnnnnnnn', 'nnnnnnnnnnnn'],
    }
    // Andres: todos en 0 hasta que exista el online (el orden queda: Uruguay, Argentina y el resto)
    const ROWS = [
        { id: 'uy', es: 'Uruguay', en: 'Uruguay', dps: 0 },
        { id: 'ar', es: 'Argentina', en: 'Argentina', dps: 0 },
        { id: 'br', es: 'Brasil', en: 'Brazil', dps: 0 },
        { id: 'cl', es: 'Chile', en: 'Chile', dps: 0 },
        { id: 'mx', es: 'México', en: 'Mexico', dps: 0 },
        { id: 'co', es: 'Colombia', en: 'Colombia', dps: 0 },
        { id: 'pe', es: 'Perú', en: 'Peru', dps: 0 },
        { id: 'py', es: 'Paraguay', en: 'Paraguay', dps: 0 },
    ]
    const NS = 'http://www.w3.org/2000/svg'
    function flag(id) {
        const svg = document.createElementNS(NS, 'svg')
        svg.setAttribute('viewBox', '0 0 12 8')
        svg.setAttribute('class', 'rank-flag')
        svg.setAttribute('aria-hidden', 'true')
        svg.setAttribute('shape-rendering', 'crispEdges')
        FLAGS[id].forEach((line, y) => {
            for (let x = 0; x < line.length; ) {
                let w = 1
                while (line[x + w] === line[x]) w++
                const r = document.createElementNS(NS, 'rect')
                r.setAttribute('x', x); r.setAttribute('y', y); r.setAttribute('width', w); r.setAttribute('height', 1)
                r.setAttribute('fill', C[line[x]])
                svg.append(r)
                x += w
            }
        })
        return svg
    }
    function fill(list) {
        const locale = globalThis.I18n?.locale || 'es-UY'
        list.replaceChildren(...ROWS.map((row, i) => {
            const li = document.createElement('li')
            li.className = 'rank-row'
            const pos = document.createElement('span'); pos.className = 'rank-pos'; pos.textContent = String(i + 1)
            const name = document.createElement('span'); name.className = 'rank-name'; name.textContent = L(row.en, row.es)
            const dps = document.createElement('span'); dps.className = 'rank-dps'; dps.textContent = row.dps.toLocaleString(locale)
            li.append(pos, flag(row.id), name, dps)
            return li
        }))
    }
    function init() {
        const list = document.querySelector('[data-rank-list]')
        if (!list) return
        fill(list)
        globalThis.I18n?.onChange?.(() => fill(list))
    }
    return { init, ROWS, FLAGS }
})()

/**
 * Tocar el cartel de Navidad (Andres): el cartel rebota, los arbolitos se sacuden y sale una ráfaga de copos y
 * estrellitas de pixel art que caen y se desvanecen, con cascabeles. Con límite: mientras dura no responde y después
 * espera unos segundos; las partículas son siempre las mismas 26. Con movimiento reducido solo brilla.
 */
const xmasBurst = (() => {
    const BURST = { ms: 1500, cooldownMs: 4000, flakes: 18, stars: 8 }
    let busyUntil = 0
    function fire(banner) {
        const now = performance.now()
        if (now < busyUntil || !xmasOn()) return
        busyUntil = now + BURST.ms + BURST.cooldownMs
        globalThis.Sound?.jingle?.()
        banner.classList.remove('is-burst')
        void banner.offsetWidth // reinicia la animación
        banner.classList.add('is-burst')
        setTimeout(() => banner.classList.remove('is-burst'), BURST.ms)
        if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
        const r = banner.getBoundingClientRect()
        const layer = document.createElement('div')
        layer.className = 'xmas-burst'
        layer.setAttribute('aria-hidden', 'true')
        Object.assign(layer.style, { left: `${r.left + r.width / 2}px`, top: `${r.top + r.height / 2}px` })
        for (let i = 0; i < BURST.flakes + BURST.stars; i++) {
            const star = i >= BURST.flakes
            const p = document.createElement('span')
            p.className = star ? 'xmas-bit is-star' : 'xmas-bit'
            const ang = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.5 // hacia arriba y a los costados
            const dist = 50 + Math.random() * 90
            p.style.setProperty('--dx', `${Math.cos(ang) * dist}px`)
            p.style.setProperty('--dy', `${Math.sin(ang) * dist * 0.7}px`)
            p.style.setProperty('--fall', `${60 + Math.random() * 70}px`)
            p.style.setProperty('--d', `${0.9 + Math.random() * 0.6}s`)
            p.style.setProperty('--s', star ? `${4 + Math.round(Math.random() * 2)}px` : `${2 + Math.round(Math.random() * 2)}px`)
            if (star) p.style.background = ['#ffd23f', '#ff5a5a', '#7cf08a'][i % 3]
            layer.appendChild(p)
        }
        document.body.appendChild(layer)
        setTimeout(() => layer.remove(), BURST.ms + 200)
    }
    function init() {
        const banner = document.querySelector('.xmas-banner')
        if (!banner) return
        banner.setAttribute('role', 'button')
        banner.tabIndex = 0
        banner.addEventListener('click', () => fire(banner))
        banner.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fire(banner) } })
    }
    return { init, BURST }
})()

/** El número de la Nueva partida+: nada la primera vez, después 2, 3… */
const ngLabel = (n) => (n > 1 ? String(n) : '')

// Prueba: la partida normal es la prueba. No tiene tope de nivel; el aura del piso sale antes (nivel 15, de regalo)
// y al vencer al Paladín Titán del mapa 1 termina con las gracias y el aviso de comprar el juego. El modo completo
// (apagado por ahora) sigue sin cortes y con el aura desde el 20.
const TRIAL = { ringLevel: 15 }

/** Fin de la prueba (venciste al Paladín Titán): se congela como el fin de partida y pide comprar el juego. */
function endTrial(now) {
    const m = state.match
    state.over = true
    state.picks = 0
    closeGearPick()
    const p = state.player
    dom.endTitle.textContent = NICK ? L(`Thanks so much for playing, ${NICK}!`, `¡Muchas gracias por jugar, ${NICK}!`, `${NICK}さん、遊んでくれて本当にありがとう！`) : L('Thanks so much for playing!', '¡Muchas gracias por jugar!')
    const lines = [
        L("You reached the end of the trial. The full game is in development and not for sale yet.", 'Llegaste al final de la prueba. El juego completo está en desarrollo y todavía no está a la venta.'),
        L(`${BOSS.icon} You beat the ${BOSS.name} at ${fmtTime(m.bossDoneAt || now - m.at)} · Lv ${p.level} · ${state.kills} rats defeated`, `${BOSS.icon} Venciste al ${BOSS.name} a los ${fmtTime(m.bossDoneAt || now - m.at)} · Lv ${p.level} · ${state.kills} ratas eliminadas`, `${BOSS.icon} ${fmtTime(m.bossDoneAt || now - m.at)}で${BOSS.name}を撃破 · Lv ${p.level} · ネズミ${state.kills}匹撃破`),
        masterLine(),
    ]
    dom.endText.replaceChildren(...lines.map((t) => Object.assign(document.createElement('p'), { textContent: t })))
    if (dom.revive) dom.revive.hidden = true
    dom.againButton.disabled = false
    dom.againButton.dataset.revive = ''
    dom.againButton.textContent = L('Play the trial again', 'Jugar la prueba de nuevo')
    dom.againButton.dataset.ng = '0'
    dom.matchEnd.hidden = false
    sound?.fanfare()
    dom.againButton.focus?.()
}

/** Fin de la partida (ganada o perdida): se congela y muestra el resultado. */
function endMatch(now, won) {
    state.bigMap = false
    const m = state.match
    state.over = true
    state.picks = 0
    closeGearPick()
    const p = state.player
    const time = fmtTime((won ? m.bossDoneAt : now - m.at) || 0)
    dom.endTitle.textContent = won ? (NICK ? L(`Victory, ${NICK}!`, `¡Victoria, ${NICK}!`, `${NICK}さん、勝利！`) : L('Victory!', '¡Victoria!')) : NICK ? L(`Defeated, ${NICK}`, `Derrota, ${NICK}`, `${NICK}さん、敗北`) : L('Defeated', 'Derrota')
    const lines = won
        ? [L(`${BOSS.icon} You beat the ${BOSS.name} at ${time}`, `${BOSS.icon} Venciste al ${BOSS.name} a los ${time}`, `${BOSS.icon} ${time}で${BOSS.name}を撃破`), L(`Lv ${p.level} · ${state.kills} rats defeated`, `Lv ${p.level} · ${state.kills} ratas eliminadas`, `Lv ${p.level} · ネズミ${state.kills}匹撃破`), L(`New Game+${ngLabel((state.ng || 0) + 1)} unlocked: tougher hordes`, `Nueva partida+${ngLabel((state.ng || 0) + 1)} desbloqueada: hordas más duras`, `ニューゲーム+${ngLabel((state.ng || 0) + 1)}解放：手ごわい群れ`)]
        : [] // Andres: en la derrota, sin "la horda te atrapó" ni las ratas eliminadas; solo el master level
    lines.push(masterLine())
    dom.endText.replaceChildren(...lines.map((t) => Object.assign(document.createElement('p'), { textContent: t })))
    dom.againButton.textContent = won ? `${L('New Game+', 'Nueva partida+')}${ngLabel((state.ng || 0) + 1)} ✨` : L('Try again', 'Reintentar')
    dom.againButton.dataset.ng = String(won ? (state.ng || 0) + 1 : state.ng || 0)
    reviveOffer(won) // las dos primeras caídas: cofre y Continuar en vez de Reintentar
    dom.matchEnd.hidden = false
    updateNgCard()
    if (won) sound?.fanfare()
    if (dom.revive && !dom.revive.hidden) dom.reviveChest.focus?.()
    else dom.againButton.focus?.()
}

// Revivir en Nueva partida (Andres): arrancás sin vidas de más. Al caer, el cartel muestra un cofre y el
// botón Continuar apagado; tocás el cofre 10 veces, sale un corazón y con Continuar seguís donde caíste. Pasa en
// las dos primeras caídas de la partida; la tercera es derrota de verdad (sin cofre, con Reintentar). Volvés con la vida llena, 3 s sin que te toquen (parpadeando)
// y una onda que espanta a las ratas de alrededor (caen sin dar experiencia). En AFK el caballero toca el cofre
// solo (juega por vos); en la demo no hay cofre (tiene su segundo aire).
const REVIVE = { max: 2, taps: 10, shieldMs: 3000, clear: 0.18, heartMs: 900, tapJitter: 0.15 } // tapJitter: los toques del AFK no son de reloj (±15%)

function reviveOffer(won) {
    if (!dom.revive) return
    const m = state.match
    const can = !won && m && !state.demo && (m.revives || 0) < REVIVE.max
    dom.revive.hidden = !can
    dom.againButton.disabled = false
    dom.againButton.dataset.revive = can ? '1' : ''
    if (!can) return
    // todavía no perdiste: "Caíste" y Continuar apagado hasta sacar el corazón del cofre
    dom.endTitle.textContent = NICK ? L(`You fell, ${NICK}!`, `¡Caíste, ${NICK}!`, `${NICK}さん、倒れた！`) : L('You fell!', '¡Caíste!')
    dom.againButton.textContent = L('Continue', 'Continuar')
    dom.againButton.disabled = true
    m.reviveTaps = 0
    dom.revive.classList.remove('is-open')
    dom.reviveChest.disabled = false
    reviveHint()
}

function reviveHint() {
    const m = state.match
    const need = REVIVE.taps - (m.reviveTaps || 0)
    dom.reviveHint.textContent = m.reviveTaps
        ? L(`${need} more ${need === 1 ? 'tap' : 'taps'}…`, `${need} ${need === 1 ? 'toque más' : 'toques más'}…`, `あと${need}回タップ…`)
        : L(`Tap the chest ${REVIVE.taps} times to get a heart`, `Tocá el cofre ${REVIVE.taps} veces para sacar un corazón`, `宝箱を${REVIVE.taps}回タップしてハートを手に入れよう`)
}

function reviveTap() {
    const m = state.match
    if (!m || !state.over || dom.revive.hidden || dom.reviveChest.disabled) return
    m.reviveTaps = (m.reviveTaps || 0) + 1
    // el cofre se sacude con cada toque (se reinicia la animación)
    dom.reviveChest.classList.remove('is-shaking')
    void dom.reviveChest.offsetWidth
    dom.reviveChest.classList.add('is-shaking')
    if (m.reviveTaps < REVIVE.taps) {
        sound?.pickup?.()
        reviveHint()
        return
    }
    // décimo toque: se abre el cofre, sale el corazón y volvés a la partida
    dom.reviveChest.disabled = true
    dom.revive.classList.add('is-open')
    dom.reviveHint.textContent = L('A heart!', '¡Un corazón!')
    sound?.levelUp?.()
    state.revive = { at: performance.now() + REVIVE.heartMs, match: m } // el corazón sube y se prende Continuar (lo mira el gameLoop)
}

/** El corazón ya salió: se prende Continuar (en AFK sigue solo). */
function reviveReady() {
    dom.reviveHint.textContent = L('You got a heart! Press Continue', '¡Conseguiste un corazón! Tocá Continuar')
    dom.againButton.disabled = false
    dom.againButton.focus?.()
    if (afkOn()) revivePlayer()
}

function revivePlayer() {
    const m = state.match
    const p = state.player
    if (!m || !p || !state.over || dom.againButton.dataset.revive !== '1' || !dom.revive.classList.contains('is-open')) return
    m.revives = (m.revives || 0) + 1
    dom.againButton.dataset.revive = ''
    m.lostAt = null
    hideMatchEnd()
    const now = clock()
    p.dead = false
    p.hp = p.maxHp
    p.shieldUntil = now + REVIVE.shieldMs
    p.lastHitAt = now
    const cx = p.x + p.size / 2
    const cy = p.y + p.size / 2
    for (const e of state.enemies) {
        if (!e.foe || e.boss || e.dead) continue
        if (Math.hypot(e.x + e.size / 2 - cx, e.y + e.size / 2 - cy) > REVIVE.clear) continue
        e.hp = 0
        e.dead = true
        e.diedAt = now
    }
    updateMapStatus()
}

/** Tarjeta "New Game+" del menú: siempre está; bloqueada (con candado) hasta que ganes la partida normal. */
function updateNgCard() {
    const card = document.querySelector('[data-mode="ngplus"]')
    if (!card) return
    const n = ENABLE_FULL_MODE ? ngUnlocked() : 0 // con el juego completo apagado, siempre con candado
    card.hidden = false
    card.disabled = false // con candado igual se puede tocar: recuerda cómo se desbloquea
    card.classList.toggle('is-locked', !n)
    card.setAttribute('aria-disabled', String(!n))
    const set = (sel, text) => { const el = card.querySelector(sel); if (el) el.textContent = text }
    set('.mode-icon', n ? '✨' : '🔒')
    set('.mode-name', `${L('New Game+', 'Nueva partida+')}${ngLabel(n)}`)
    set('.mode-desc', n ? L('Tougher hordes', 'Hordas más duras') : I18n.t('mode.ng.locked'))
}

function hideMatchEnd() {
    state.over = false
    if (dom.matchEnd) dom.matchEnd.hidden = true
}

/** Lugar pisable a la distancia dada del caballero (range: [mín, máx]), lejos de los otros. */
function spotNear(range, others = []) {
    const p = state.player
    for (let i = 0; i < 80; i++) {
        const a = Math.random() * Math.PI * 2
        const r = range[0] + Math.random() * (range[1] - range[0])
        const x = clampX(p.x + Math.cos(a) * r, SIZE)
        const y = clampY(p.y + Math.sin(a) * r, SIZE)
        if (Math.hypot(x - p.x, y - p.y) < range[0] * 0.7) continue // el borde lo acercó demasiado
        if (Terrain.canStand(x, y, SIZE) && others.every((o) => Math.hypot(o.x - x, o.y - y) > 0.06)) return { x, y }
    }
    return Terrain.randomSpot(SIZE)
}

function spawnPack(now) {
    const w = state.waves
    const m = curveMin(now - state.match.at)
    const realMin = (now - state.match.at) / 60000 // murciélagos, slimes y mímicos salen en minutos reales fijos (1, 2 y 3)
    const alive = state.enemies.filter((e) => e.foe && !e.dead).length
    const room = Math.round(HORDE.maxAlive(m) * earlyK(now, EARLY.alive)) - alive
    if (room <= 0) return
    // nivel 1: ratas comunes y, cada tanto, una especial con elemento. Para los próximos niveles queda la mezcla
    // de elementos (un tercio del elemento del escenario).
    const element = levelElement() || (ELEMENTS[arenaElement()] && Math.random() < 0.34 ? arenaElement() : randomOf(ELEMENT_IDS))
    w.specialAt ??= state.match.at + SPECIAL.firstMs
    const special = now >= w.specialAt
    if (special) w.specialAt = now + SPECIAL.every(m)
    const n = Math.min(room, HORDE.pack(m))
    const level = Math.min(Combat.MAX_LEVEL, HORDE.level(m))
    const at = spotNear(spawnRange(), [])
    for (let i = 0; i < n; i++) {
        let spot = { x: at.x + (Math.random() - 0.5) * 0.08, y: at.y + (Math.random() - 0.5) * 0.08 }
        if (!Terrain.canStand(spot.x, spot.y, SIZE)) spot = at
        w.n++
        if (special && i === 0) {
            state.enemies.push(new Foe(w.n, level, randomOf(ELEMENT_IDS), spot, false, true))
            sound?.ratHiss?.() // siseo: llegó una rata especial
        }
        else {
            const tier = ratTier(w.n, realMin)
            state.enemies.push(new Foe(w.n, level, element, spot, tier))
            if (tier === 'elite') sound?.ratHiss?.() // siseo: llegó una rata élite
        }
    }
    w.spawned = (w.spawned || 0) + n
}

/** Elemento de las ratas del nivel: en la pradera, comunes (null: mezclados, para niveles futuros). */
const levelElement = () => (state.match && state.mapId === LEVEL_1.map ? PLAIN : null)

/** Anillo: un círculo de ratas te encierra (hay que abrirse paso con la espada o la rodada). */
function spawnRing(now) {
    const w = state.waves
    const p = state.player
    const m = curveMin(now - state.match.at)
    const alive = state.enemies.filter((e) => e.foe && !e.dead).length
    const n = Math.min(HORDE.ring(m), HORDE.maxAlive(m) + 15 - alive)
    if (n <= 0 || !p) return
    const level = Math.min(Combat.MAX_LEVEL, HORDE.level(m))
    const element = levelElement() || randomOf(ELEMENT_IDS)
    const r = 0.36 / CAMERA_ZOOM
    for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2
        const spot = { x: clampX(p.x + Math.cos(a) * r, SIZE), y: clampY(p.y + Math.sin(a) * r, SIZE) }
        if (!Terrain.canStand(spot.x, spot.y, SIZE)) continue
        w.n++
        state.enemies.push(new Foe(w.n, level, element, spot))
        w.spawned = (w.spawned || 0) + 1
    }
    showMapMessage(L('The horde surrounds you!', '¡La horda te rodea!'), 2000)
}

// ================= MAPA QUE DA LA VUELTA (modo Play) =================
/** v llevado a la copia más cercana de ref en un mapa de largo L (para cruzar el borde por el camino corto). */
const nearCopy = (v, ref, L) => v - Math.round((v - ref) / L) * L

/**
 * Navegación (Andres vio titanes trabados minutos rodeando un pozo de la Oscuridad): un mapa de distancias por la grilla
 * del mapa (búsqueda en anchura desde el objetivo) por cada tamaño de cuerpo. Cuando entre alguien y su objetivo hay un
 * pozo o un arbusto, en vez de ir en línea recta (y quedarse rodeando el borde) sigue las distancias y lo rodea.
 */
const NAV = { range: 0.9, refreshMs: 600, losEveryMs: 350, holdMs: 900, look: 3, bossStuckMs: 8000, bossGain: 0.03 }
const navCache = { pass: new Map(), fields: new Map(), last: new Map() }
function navGrid() {
    const m = Terrain.MAPS[Terrain.currentMap()]
    const rows = m.grid.length
    const cols = m.grid[0].length
    return { rows, cols, cw: m.w / cols, ch: m.h / rows, W: m.w, H: m.h, wrap: Boolean(m.wrap) }
}
const navKey = (size) => (Math.ceil(size / 0.01) * 0.01).toFixed(2) // por tamaños de a 0,01 (redondeando para arriba: nunca cree que pasa por donde no entra)
/** Qué celdas puede pisar un cuerpo de este tamaño (con los pies en el centro de la celda). */
function navPass(size) {
    const b = Terrain.bounds()
    const map = Terrain.currentMap()
    const sk = Math.ceil(size / 0.01)
    const hit = navCache.last.get(sk)
    if (hit && hit.map === map && hit.x0 === b.x0 && hit.y0 === b.y0 && hit.x1 === b.x1 && hit.y1 === b.y1) return hit.res
    const g = navGrid()
    const key = `${map}|${navKey(size)}|${b.x0},${b.y0},${b.x1},${b.y1}`
    let pass = navCache.pass.get(key)
    if (!pass) {
        pass = new Uint8Array(g.rows * g.cols)
        const big = Math.min(Math.ceil(size / 0.01) * 0.01, size <= Terrain.BODY.maxSize ? Terrain.BODY.maxSize : Infinity) // sin pasarse al cuerpo alto de los titanes
        for (let r = 0; r < g.rows; r++)
            for (let c = 0; c < g.cols; c++) {
                const fx = (c + 0.5) * g.cw
                const fy = (r + 0.5) * g.ch
                pass[r * g.cols + c] = Terrain.canStand(fx - big / 2, fy - big * 0.92, big) ? 1 : 0
            }
        if (navCache.pass.size > 16) navCache.pass.delete(navCache.pass.keys().next().value)
        navCache.pass.set(key, pass)
    }
    const res = { g, pass }
    navCache.last.set(sk, { map, x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, res })
    return res
}
const navMod = (v, n) => ((v % n) + n) % n
function navCell(g, x, y) {
    let c = Math.floor(x / g.cw)
    let r = Math.floor(y / g.ch)
    if (g.wrap) return [navMod(c, g.cols), navMod(r, g.rows)]
    return [clamp(c, 0, g.cols - 1), clamp(r, 0, g.rows - 1)]
}
/** ¿Se ve el objetivo en línea recta sin pozos ni arbustos en el medio, para ese tamaño? (pies a pies) */
function navClear(size, x0, y0, x1, y1) {
    const { g, pass } = navPass(size)
    const d = Math.hypot(x1 - x0, y1 - y0)
    const n = Math.ceil(d / (Math.min(g.cw, g.ch) * 0.5))
    for (let i = 1; i < n; i++) {
        const [c, r] = navCell(g, x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n)
        if (!pass[r * g.cols + c]) return false
    }
    return true
}
/** v0.33: arma de a uno por cuadro los mapas de por dónde pasa cada tamaño de rata (se usaban recién al llegar las
 * ratas, en el primer segundo de la partida, y en el celular eso era un tirón). */
const NAV_WARM_SIZES = [0.05, 0.06, 0.07, 0.08, 0.09, 0.1]
function navWarm() {
    try {
        const map = Terrain.currentMap()
        if (navCache.warmMap !== map) { navCache.warmMap = map; navCache.warmI = 0 }
        if (navCache.warmI < NAV_WARM_SIZES.length) navPass(NAV_WARM_SIZES[navCache.warmI++])
    } catch (e) { /* sin mapa todavía */ }
}
/** Mapa de distancias hacia (tx, ty) para un tamaño; se rehace cuando el objetivo cambia de celda (cada NAV.refreshMs).
 * v0.33 (rendimiento): como mucho uno se rehace por cuadro (cada tamaño de rata tiene el suyo y antes se rehacían todos
 * juntos en el mismo cuadro: era el tirón más grande en el celular); los demás usan el anterior un cuadro más. El
 * recorrido es el mismo de siempre, solo que sin crear la cola cada vez ni calcular la vuelta del mapa en cada paso. */
function navField(tag, size, tx, ty, now) {
    const { g, pass } = navPass(size)
    const key = `${tag}|${navKey(size)}`
    const [tc, tr] = navCell(g, tx, ty)
    let f = navCache.fields.get(key)
    if (f && f.pass === pass && ((f.tc === tc && f.tr === tr) || now - f.at < NAV.refreshMs)) return f
    if (f && f.pass === pass && navCache.builtAt === now) return f // ya se rehízo otro en este cuadro
    navCache.builtAt = now
    const { cols, rows, wrap } = g
    const n = rows * cols
    const dist = f?.dist?.length === n ? f.dist : new Int32Array(n)
    dist.fill(-1)
    const q = navCache.queue?.length === n ? navCache.queue : (navCache.queue = new Int32Array(n))
    let head = 0
    let tail = 0
    // el objetivo puede estar en una celda que este cuerpo no pisa (al lado de un pozo): arranca de las pisables de al lado
    for (let rad = 0; rad <= 3 && tail === 0; rad++)
        for (let dr = -rad; dr <= rad; dr++)
            for (let dc = -rad; dc <= rad; dc++) {
                let c = tc + dc
                let r = tr + dr
                if (wrap) { c = navMod(c, cols); r = navMod(r, rows) } else if (c < 0 || r < 0 || c >= cols || r >= rows) continue
                const i = r * cols + c
                if (pass[i] && dist[i] < 0) { dist[i] = 0; q[tail++] = i }
            }
    while (head < tail) {
        const i = q[head++]
        const c = i % cols
        const r = (i - c) / cols
        const d1 = dist[i] + 1
        for (let dr = -1; dr <= 1; dr++) {
            let nr = r + dr
            if (nr < 0) { if (!wrap) continue; nr = rows - 1 } else if (nr >= rows) { if (!wrap) continue; nr = 0 }
            const rowN = nr * cols
            for (let dc = -1; dc <= 1; dc++) {
                if (!dc && !dr) continue
                let nc = c + dc
                if (nc < 0) { if (!wrap) continue; nc = cols - 1 } else if (nc >= cols) { if (!wrap) continue; nc = 0 }
                const j = rowN + nc
                if (!pass[j] || dist[j] >= 0) continue
                if (dc && dr && !(pass[r * cols + nc] && pass[rowN + c])) continue // en diagonal, sin cortar la esquina
                dist[j] = d1
                q[tail++] = j
            }
        }
    }
    f = { pass, dist, tc, tr, at: now, g }
    navCache.fields.set(key, f)
    return f
}
/** Hacia dónde ir (ángulo) para rodear lo que tapa el camino, siguiendo el mapa de distancias; null si no hay camino. */
function navAngle(f, x, y) {
    const { g, dist, pass } = f
    const [c0, r0] = navCell(g, x, y)
    let c = c0
    let r = r0
    let ac = 0
    let ar = 0
    let cur = dist[r * g.cols + c]
    for (let step = 0; step < NAV.look; step++) {
        if (cur === 0) break
        let best = null
        for (let dr = -1; dr <= 1; dr++)
            for (let dc = -1; dc <= 1; dc++) {
                if (!dc && !dr) continue
                let nc = c + dc
                let nr = r + dr
                if (g.wrap) { nc = navMod(nc, g.cols); nr = navMod(nr, g.rows) } else if (nc < 0 || nr < 0 || nc >= g.cols || nr >= g.rows) continue
                const d = dist[nr * g.cols + nc]
                if (d < 0) continue
                if (dc && dr && !(pass[r * g.cols + nc] && pass[nr * g.cols + c])) continue
                if ((cur < 0 || d < cur) && (!best || d < best.d)) best = { d, dc, dr, nc, nr }
            }
        if (!best) break
        ac += best.dc
        ar += best.dr
        c = best.nc
        r = best.nr
        cur = best.d
    }
    if (!ac && !ar) return null
    const xm = g.wrap ? navMod(x, g.W) : x
    const ym = g.wrap ? navMod(y, g.H) : y
    return Math.atan2((r0 + ar + 0.5) * g.ch - ym, (c0 + ac + 0.5) * g.cw - xm)
}
/** Lleva los pies de alguien trabado contra una esquina al centro de su celda pisable más cercana (un paso chico). */
function navCenter(who) {
    const { g, pass } = navPass(who.size)
    const fx = who.x + who.size / 2
    const fy = who.y + who.size * 0.92
    const [c, r] = navCell(g, fx, fy)
    let best = null
    for (let dr = -1; dr <= 1; dr++)
        for (let dc = -1; dc <= 1; dc++) {
            const nc = g.wrap ? navMod(c + dc, g.cols) : c + dc
            const nr = g.wrap ? navMod(r + dr, g.rows) : r + dr
            if (nc < 0 || nr < 0 || nc >= g.cols || nr >= g.rows || !pass[nr * g.cols + nc]) continue
            const xm = g.wrap ? navMod(fx, g.W) : fx
            const ym = g.wrap ? navMod(fy, g.H) : fy
            const ox = (c + dc + 0.5) * g.cw - xm
            const oy = (r + dr + 0.5) * g.ch - ym
            if (!best || Math.hypot(ox, oy) < Math.hypot(best.ox, best.oy)) best = { ox, oy }
        }
    if (!best) return
    const m = Math.min(1, (Math.min(g.cw, g.ch) * 0.35) / (Math.hypot(best.ox, best.oy) || 1))
    const next = Terrain.slide(who.x, who.y, who.x + best.ox * m, who.y + best.oy * m, who.size)
    who.x = next.x
    who.y = next.y
}

/**
 * Para alguien de tamaño `size` con los pies en (x, y) que quiere ir a los pies (tx, ty): null si el camino recto está
 * libre (que siga como siempre); si un pozo o un arbusto lo tapa, el ángulo para rodearlo. `who` recuerda el último
 * vistazo (se mira cada NAV.losEveryMs, no en cada cuadro).
 */
function navSteer(who, tag, size, x, y, tx, ty, now) {
    if (now >= (who.navCheckAt || 0)) {
        who.navCheckAt = now + NAV.losEveryMs * (0.8 + Math.random() * 0.4)
        // lejos (fuera de la pantalla) va derecho como siempre: solo rodea cuando ya está cerca
        who.navBlocked = Math.hypot(tx - x, ty - y) < NAV.range && !navClear(size, x, y, tx, ty)
    }
    if (!who.navBlocked) return null
    return navAngle(navField(tag, size, tx, ty, now), x, y)
}

/**
 * Pradera sin bordes, como Pac-Man: si cruzás un borde aparecés del otro lado. El caballero siempre queda dentro
 * del mapa, y todo lo demás (ratas, disparos, comida, piezas, rayos, números) se lleva a la copia más cercana a él,
 * así las ratas te persiguen por el camino más corto aunque estén del otro lado del borde.
 */
function wrapWorld() {
    const p = state.player
    if (!p || !Terrain.wraps()) return
    const W = Terrain.width()
    const H = Terrain.height()
    p.x = ((p.x % W) + W) % W
    p.y = ((p.y % H) + H) % H
    const fit = (o) => { o.x = nearCopy(o.x, p.x, W); o.y = nearCopy(o.y, p.y, H) }
    state.enemies.forEach(fit)
    state.projectiles.forEach(fit)
    state.food.forEach(fit)
    ;(state.gems || []).forEach(fit)
    ;(state.magnets || []).forEach(fit)
    state.loot.forEach(fit)
    ;(state.strikes || []).forEach(fit)
    // la estela del salto de rayo: se corre entera (las dos puntas) a la copia más cercana
    for (const d of state.dashes || []) {
        const sx = nearCopy(d.x1, p.x, W) - d.x1
        const sy = nearCopy(d.y1, p.y, H) - d.y1
        d.x0 += sx; d.x1 += sx; d.y0 += sy; d.y1 += sy
        for (const g of d.ghosts || []) { g.x += sx; g.y += sy }
    }
    ;(state.floaters || []).forEach(fit)
    if (state.slash) fit(state.slash)
    if (state.angel) { fit(state.angel); if (state.angel.slash) fit(state.angel.slash) }
    ;(state.stabs || []).forEach(fit)
}

/** Ruido de la horda: cada 1 a 2,5 s, chillidos y patitas según cuántas ratas hay cerca del caballero. */
function hordeNoise(now, crowd) {
    const p = state.player
    if (!p || now < (state.chitterAt || 0)) return
    state.chitterAt = now + 1000 + Math.random() * 1500
    let near = 0
    for (const e of crowd) if (!e.boss && Math.hypot(e.x - p.x, e.y - p.y) < 0.45) near++
    if (near >= 3) sound?.chitter?.(Math.min(1, near / 40))
}

/** Oleadas y comida (solo en Play). */
/**
 * v0.31 (rendimiento): grilla de los bichos para la separación. Antes cada bicho se comparaba con todos los demás
 * (con 120 en pantalla, unas 14.000 comparaciones por cuadro); ahora solo con los de su celda y las 8 de al lado.
 * La celda mide lo que el bicho más grande, así nadie que lo pueda empujar queda afuera: se mueven igual que antes.
 */
function crowdGrid(crowd) {
    if (crowd.length < 24) return null // pocos: más rápido compararlos a todos
    // v0.33: la celda mide lo que la rata más grande, sin contar a los titanes (antes un titán agrandaba la celda a su
    // tamaño y en una invasión todos volvían a compararse con todos). Los grandes van aparte y todos los miran.
    const sizes = crowd.map((e) => e.size).sort((a, b) => a - b)
    const typical = sizes[Math.floor(sizes.length * 0.9)]
    let cell = 0
    const big = []
    for (const e of crowd) {
        if (e.size > typical * 1.6) big.push(e)
        else cell = Math.max(cell, e.size)
    }
    if (!cell) return null
    const map = new Map()
    for (const e of crowd) {
        if (e.size > cell) continue
        const k = Math.floor((e.x + e.size / 2) / cell) * 65536 + Math.floor((e.y + e.size / 2) / cell)
        const list = map.get(k)
        if (list) list.push(e)
        else map.set(k, [e])
    }
    return { cell, map, big, out: [] }
}
/** Los que pueden empujar a alguien de tamaño `size` con el centro en (cx, cy): los de su zona y los grandes. */
function crowdNear(crowd, cx, cy, size = 0) {
    const g = crowd.grid
    if (!g || size > g.cell) return crowd // un titán mira a todos (son pocos)
    const ix = Math.floor(cx / g.cell)
    const iy = Math.floor(cy / g.cell)
    const out = g.out
    out.length = 0
    for (let x = ix - 1; x <= ix + 1; x++)
        for (let y = iy - 1; y <= iy + 1; y++) {
            const list = g.map.get(x * 65536 + y)
            if (list) for (const e of list) out.push(e)
        }
    for (const e of g.big) out.push(e)
    return out
}

function waveRules(now, dt) {
    const w = state.waves
    if (!w || (!state.match && !state.demo)) return
    const crowd = state.enemies.filter((e) => e.foe && !e.dead)
    crowd.grid = crowdGrid(crowd) // v0.31: cada bicho solo mira a los de su zona para separarse (antes, a todos)
    for (const e of crowd) e.think(now, dt, crowd)
    hordeNoise(now, crowd)
    // comida: si no la juntás, desaparece; con la vida en rojo puede aparecer un pollo cerca (Play y Demo)
    state.food = state.food.filter((f) => now - f.at < FOOD.lifeMs)
    redFoodRules(now)
    if (state.demo) {
        demoFoodRules(now)
        return demoHorde(now, w, crowd)
    }
    // manadas: cada vez más seguido (la mitad con el jefe en el mapa)
    const m = curveMin(now - state.match.at)
    if (now >= w.nextAt) {
        spawnPack(now)
        const rate = ngMods(state.ng || 0).rate * (state.match.boss ? HORDE.duringBoss : 1)
        w.nextAt = now + HORDE.everyMs(Math.min(m, 10)) / rate
    }
    if (m >= HORDE.ringFrom && !state.match.boss && now >= (w.ringAt ?? (w.ringAt = state.match.at + HORDE.ringFrom * 60000))) {
        w.ringAt = now + HORDE.ringEveryMs
        spawnRing(now)
    }
    // los que quedaron muy lejos vuelven a salir cerca (fuera de la pantalla)
    const p = state.player
    if (p) for (const e of crowd) {
        if (e.boss || Math.hypot(e.x - p.x, e.y - p.y) < FOE.far * spawnK()) continue
        Object.assign(e, spotNear(spawnRange(), []))
    }
    // comida: muy de vez en cuando aparece en el campo; se junta pasando por encima y cura
    if (now >= w.foodAt) {
        w.foodAt = now + FOOD.everyMs
        if (state.food.length < FOOD.max) {
            const spot = spotNear(FOOD.near, state.food.map((f) => ({ x: f.x - SIZE / 2, y: f.y - SIZE / 2 })))
            addFood(spot.x + SIZE / 2, spot.y + SIZE / 2, now)
        }
    }
    if (!p || p.dead) return
    const cx = p.x + p.size / 2
    const cy = p.y + p.size / 2
    const got = state.food.find((f) => Math.hypot(f.x - cx, f.y - cy) < FOOD.pick)
    if (got) {
        state.food = state.food.filter((f) => f !== got)
        eatFood(now)
    }
    // piezas Excellent: se juntan solas al acercarte
    const item = state.loot.find((l) => Math.hypot(l.x - cx, l.y - cy) < EXC.pick)
    if (item) {
        state.loot = state.loot.filter((l) => l !== item)
        p.exc = { ...p.exc, [item.piece]: true }
        sound?.equip?.()
        const pct = Math.round(excChance(p) * 100)
        showMapMessage(L(`✦ ${EXC_SET[item.piece]}! Excellent damage chance: ${pct}%`, `✦ ¡${EXC_SET[item.piece]}! Chance de golpe excelente: ${pct}%`, `✦ ${EXC_SET[item.piece]}！エクセレント攻撃の確率：${pct}%`), 3000)
        updateGearBar()
    }
}

/** Demo: la horda no para. Manadas seguidas y, cada tanto, un anillo entero alrededor del caballero. */
function demoHorde(now, w, crowd) {
    const p = state.player
    if (!p) return
    const kind = () => (Math.random() < DEMO.colored ? randomOf(ELEMENT_IDS) : PLAIN)
    const add = (spot, element) => {
        w.n++
        state.enemies.push(new Foe(w.n, DEMO.foeLevel, element, spot, ratTier(w.n, DEMO.foeMinute)))
    }
    let room = DEMO.horde - crowd.length
    if (now >= w.nextAt && room > 0) {
        w.nextAt = now + DEMO.packEveryMs - (DEMO.packEveryMs - DEMO.pressure.packEveryMs) * demoPressure(now) // más seguido tras una invasión
        const at = spotNear(spawnRange(), [])
        const element = kind()
        for (let i = 0; i < Math.min(room, DEMO.pack); i++) {
            const spot = { x: at.x + (Math.random() - 0.5) * 0.08, y: at.y + (Math.random() - 0.5) * 0.08 }
            add(Terrain.canStand(spot.x, spot.y, SIZE) ? spot : at, element)
        }
        room -= DEMO.pack
    }
    if (now >= (w.ringAt ??= now + DEMO.ringEveryMs) && room > 0) {
        w.ringAt = now + DEMO.ringEveryMs
        const n = Math.min(DEMO.ring, room + 10)
        const element = kind()
        for (let i = 0; i < n; i++) {
            const a = (i / n) * Math.PI * 2
            const r = 0.36 / CAMERA_ZOOM
            const spot = { x: clampX(p.x + Math.cos(a) * r, SIZE), y: clampY(p.y + Math.sin(a) * r, SIZE) }
            if (Terrain.canStand(spot.x, spot.y, SIZE)) add(spot, element)
        }
    }
    // las que quedaron muy lejos vuelven a salir cerca (los titanes no: caminan hacia el caballero)
    for (const e of crowd) if (!e.boss && Math.hypot(e.x - p.x, e.y - p.y) >= FOE.far * spawnK()) Object.assign(e, spotNear(spawnRange(), []))
    invasionRules(now)
    updateMatchTimer(now) // contador de ratas eliminadas
}

// ================= INVASIÓN DE TITANES (solo en la Demo automática) =================
/** Aviso, llegada de a uno y final de la invasión (ver DEMO.invasion). */
function invasionRules(now) {
    const inv = state.invasion
    const cfg = DEMO.invasion
    if (!inv) return
    if (!inv.active) {
        if (inv.warnAt === null && now >= inv.nextAt - cfg.warnMs) {
            // el aviso: cuerno de guerra, tambores, la tierra que tiembla cada vez más y la pantalla que late en rojo
            inv.warnAt = now
            inv.voiced = false
            sound?.titan?.('warning')
            showMapMessage(L('⚠️ The ground shakes… a Titan invasion is coming!', '⚠️ La tierra tiembla… ¡se acerca una invasión de titanes!'), cfg.warnMs)
        }
        if (inv.warnAt !== null && !inv.voiced && now - inv.warnAt >= cfg.voiceMs) {
            inv.voiced = true
            sound?.titan?.('voice') // la voz del Titán (Andrés) entra sobre el cuerno y los tambores
        }
        if (inv.warnAt !== null && now < inv.nextAt) {
            const k = clamp((now - inv.warnAt) / cfg.warnMs, 0, 1)
            if (!state.quake || now - state.quake.at > state.quake.ms) state.quake = { at: now, ms: 260, px: Math.round(2 + 6 * k) }
            return
        }
        if (inv.warnAt !== null && now >= inv.nextAt) {
            inv.active = true
            inv.spawned = 0
            inv.titans = []
            inv.n++
            inv.spawnAt = now
            sound?.music?.play?.('boss') // la invasión pelea con la música del jefe
            state.bossIntro = { name: L('Titan invasion', 'Invasión de titanes'), title: L(`${cfg.count} Titans are coming`, `Llegan ${cfg.count} titanes`, `タイタンが${cfg.count}体やって来る`) }
            state.bossIntroAt = now
            state.flash = { at: now, ms: 650, rgb: '120, 10, 30' }
        }
        return
    }
    // van llegando de a uno, alrededor del caballero
    if (inv.spawned < cfg.count && now >= inv.spawnAt) {
        inv.spawnAt = now + cfg.gapMs
        const size = SIZE * BOSS.sizeK * cfg.scale
        let spot = null
        for (let i = 0; i < 40 && !spot; i++) {
            const s = spotNear([0.3, 0.42], state.enemies)
            if (Terrain.canStand(s.x, s.y, size)) spot = s
        }
        inv.spawned++
        const titan = new Boss(spot || Terrain.randomSpot(size), now, { invader: true, id: `titan-${inv.n}-${inv.spawned}`, scale: cfg.scale, hpK: cfg.hpK })
        titan.team = 'foes'
        state.enemies.push(titan)
        inv.titans.push(titan)
        state.quake = { at: now, ms: 700, px: 7 }
        sound?.titan?.('cry')
    }
    bossRules(now)
}

/** Cayó un titán invasor; con el último termina la invasión y se programa la siguiente. */
function invaderDefeated(now) {
    const inv = state.invasion
    if (!inv || !inv.active || inv.spawned < DEMO.invasion.count || inv.titans.some((t) => !t.dead)) return
    inv.active = false
    inv.warnAt = null
    inv.nextAt = now + DEMO.invasion.everyMs
    inv.pressureAt = now // empieza la presión de después (DEMO.pressure)
    inv.pressureUntil = now + DEMO.pressure.ms
    sound?.music?.play?.(themeOf(DEMO.map) === 'SHADOW' ? 'dark' : 'level1') // vuelve la música de la demo
    sound?.fanfare?.()
    showMapMessage(L('⚔️ Titan invasion repelled!', '⚔️ ¡Invasión de titanes rechazada!'), 4000)
}

/** Aviso de invasión: la pantalla late en rojo desde los bordes y un cartel titila arriba, cada vez más rápido. */
/** Dónde termina (en píxeles del canvas del mapa) el cartel de arriba (DEMO o AFK); 0 si no se ve. */
// Lo fijo de arriba del mapa (cartel DEMO/AFK, tira de equipo, minimapa), en px del canvas
function topBoxes(height, badge = true) {
    const cv = dom.canvas.getBoundingClientRect()
    if (!cv.height) return []
    const k = height / cv.height
    const out = []
    const add = (el) => {
        if (!el || el.hidden) return
        const b = el.getBoundingClientRect()
        if (b.height) out.push({ left: (b.left - cv.left) * k, right: (b.right - cv.left) * k, bottom: (b.bottom - cv.top) * k })
    }
    const badgeEl = document.getElementById('afk-badge')
    if (badge && !badgeEl?.classList.contains('is-bottom')) add(badgeEl) // abajo al centro (Demo) no estorba arriba
    add(dom.gearBar)
    add(dom.matchHud) // reloj, ratas y contador de DPS/XP (v0.27): el cartel AFK y los avisos del titán van debajo
    const m = state.minimapBox
    if (m) out.push({ left: m.x, right: m.x + m.w, bottom: m.y + m.h })
    return out
}

/** Hasta dónde baja lo fijo de arriba que le queda encima a algo centrado de medio ancho halfW (px del canvas). */
function topClear(width, height, halfW) {
    const l = width / 2 - halfW
    const r = width / 2 + halfW
    let y = 0
    for (const b of topBoxes(height)) if (b.right > l && b.left < r) y = Math.max(y, b.bottom)
    return Math.min(height * 0.6, y)
}

/** El cartel DEMO/AFK baja si la tira de equipo o el minimapa le quedan encima (pantallas angostas). */
const BADGE_TOP = 52
let badgeAt = 0
function placeTopBadge(now) {
    if (now - badgeAt < 400) return // v0.33: mide la página (caro en el celular), con 2-3 veces por segundo alcanza
    badgeAt = now
    // la tira de equipo (arriba a la izquierda) no se mete debajo del panel del reloj, que es más ancho con números grandes
    if (dom.matchHud && !dom.matchHud.hidden) {
        const half = `${Math.ceil(dom.matchHud.offsetWidth / 2) + 10}px`
        const host = dom.matchHud.parentElement
        if (host && host.style.getPropertyValue('--hud-half') !== half) host.style.setProperty('--hud-half', half)
        // celular: si al lado del reloj la tira queda demasiado angosta (una columna), va debajo del reloj a lo ancho
        const g = dom.gearBar
        if (g && !g.hidden && host) {
            const hb = dom.matchHud.getBoundingClientRect()
            const hostB = host.getBoundingClientRect()
            const below = hb.left - hostB.left - 18 < 220
            g.classList.toggle('is-below-hud', below)
            const top = below ? `${Math.ceil(hb.bottom - hostB.top) + 6}px` : ''
            if (g.style.top !== top) g.style.top = top
        }
    } else if (dom.gearBar?.classList.contains('is-below-hud')) {
        dom.gearBar.classList.remove('is-below-hud')
        dom.gearBar.style.top = ''
    }
    const el = document.getElementById('afk-badge')
    if (!el || el.hidden) return
    const cv = dom.canvas.getBoundingClientRect()
    if (!cv.height) return
    if (el.classList.contains('afk-badge--demo') && placeDemoBadge(el, cv)) return
    el.classList.remove('is-bottom', 'is-left')
    el.style.left = ''
    const w = el.offsetWidth
    const l = cv.width / 2 - w / 2
    const r = cv.width / 2 + w / 2
    let top = BADGE_TOP
    const k = cv.height / dom.canvas.height // px de pantalla por px del canvas
    for (const b of topBoxes(dom.canvas.height, false)) if (b.right * k > l && b.left * k < r) top = Math.max(top, Math.ceil(b.bottom * k) + 6)
    const px = `${top}px`
    if (el.style.top !== px) el.style.top = px
}

/**
 * Andres v0.27: el cartel DEMO va abajo al centro del mapa, chico y translúcido (arriba quedaba el panel del reloj).
 * Si ahí choca con los controles táctiles (celular), va a la izquierda, debajo de la tira de equipo.
 * Devuelve false si no hay lugar para ninguno de los dos (queda arriba, como el cartel AFK).
 */
function placeDemoBadge(el, cv) {
    const w = el.offsetWidth
    const h = el.offsetHeight
    const box = { left: cv.left + cv.width / 2 - w / 2, right: cv.left + cv.width / 2 + w / 2, top: cv.bottom - 10 - h, bottom: cv.bottom - 10 }
    const hits = (b) => b.width && b.right > box.left && b.left < box.right && b.bottom > box.top && b.top < box.bottom
    const clash = [...document.querySelectorAll('.dpad-btn, #touch-stick')].some((b) => b.offsetParent && hits(b.getBoundingClientRect()))
    if (!clash && w <= cv.width - 16) {
        el.classList.add('is-bottom')
        el.classList.remove('is-left')
        el.style.left = ''
        if (el.style.top) el.style.top = ''
        return true
    }
    const gear = dom.gearBar && !dom.gearBar.hidden ? dom.gearBar.getBoundingClientRect() : null
    const parent = (el.offsetParent || dom.canvas).getBoundingClientRect()
    if (!gear?.height) return false
    el.classList.add('is-left')
    el.classList.remove('is-bottom')
    const top = `${Math.ceil(gear.bottom - parent.top) + 6}px`
    const left = `${Math.round(gear.left - parent.left)}px`
    if (el.style.top !== top) el.style.top = top
    if (el.style.left !== left) el.style.left = left
    return true
}

function drawInvasionWarning(width, height, now) {
    const inv = state.invasion
    if (!inv || inv.active || inv.warnAt === null || now >= inv.nextAt) return
    const k = clamp((now - inv.warnAt) / DEMO.invasion.warnMs, 0, 1)
    const beat = 0.5 + 0.5 * Math.sin((now - inv.warnAt) / (260 - 140 * k)) // late cada vez más rápido
    const a = (0.18 + 0.32 * k) * (0.45 + 0.55 * beat)
    ctx.save()
    const g = ctx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * 0.28, width / 2, height / 2, Math.hypot(width, height) * 0.6)
    g.addColorStop(0, 'rgba(160, 0, 20, 0)')
    g.addColorStop(1, `rgba(160, 0, 20, ${a})`)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, width, height)
    ctx.restore()
    // el texto va en la capa de arriba (Andres: que no lo tapen el caballero, su nombre, su vida ni los números de daño)
    const c = topCtx()
    c.save()
    const big = Math.round(Math.min(width * 0.07, height * 0.09))
    // v0.29 (Andres): letra pixel roja con franjas, borde y sombra, y dos señales de peligro en pixel art a los costados
    const text = L('TITANS INCOMING', '¡VIENEN TITANES!')
    const px = pixelFit(c, text, Math.round(big * 0.62), width * 0.72)
    c.font = PIXEL_FONT(px)
    const tw = c.measureText(text).width
    const u = Math.max(2, Math.round(px / 6.5))
    const half = tw / 2 + px * 0.4 + u * 9 + px * 0.5
    // Andres: el cartel DEMO de arriba no tiene que tapar el aviso: la franja va siempre debajo del cartel
    // (y del minimapa o la tira de equipo si el texto les pasa por debajo)
    const y = Math.max(height * 0.26, topClear(width, height, half) + px * 1.2 + Math.max(8, px * 0.3))
    c.globalAlpha = 0.55 + 0.45 * beat
    const cfg = ALERT_TITLE.WARN
    drawAlertBand(c, width, y - px * 1.2, px * 2.4, cfg.glow, px)
    drawPixelTitle(c, text, width / 2, y, px, cfg, warnArt)
    for (const side of [-1, 1]) drawWarnSign(c, width / 2 + side * (tw / 2 + px * 0.4 + u * 4.5 + px * 0.5), y, u)
    c.restore()
}

/** Muy de vez en cuando, una rata muerta suelta una pieza del set Excellent que todavía no tenés. */
function maybeDropExcellent(victim, now) {
    const p = state.player
    if (!p || !state.waves || !state.match) return
    if (now - state.match.at < EXC.firstMs || (state.excAt && now - state.excAt < EXC.cooldownMs)) return
    const owned = new Set([...Object.keys(p.exc || {}), ...state.loot.map((l) => l.piece)])
    const left = Object.keys(EXC_SET).filter((k) => !owned.has(k))
    if (!left.length || Math.random() >= EXC.drop) return
    state.excAt = now
    state.loot.push({ piece: randomOf(left), x: victim.x + victim.size / 2, y: victim.y + victim.size / 2, at: now, seed: Math.random() * 10 })
}

function addFood(x, y, now) {
    if (state.food.length >= FOOD.max + 1) return
    state.food.push({ x, y, at: now, seed: Math.random() * 10 })
}

/** Una rata muerta por el caballero puede soltar comida: muy rara; un poco más si es especial o grande, o si tenés poca vida. */
function maybeDropFood(victim, now) {
    const p = state.player
    if (!p || !state.waves) return
    let chance = victim.special ? FOOD.dropSpecial : victim.big ? FOOD.dropBig : FOOD.drop
    if (p.hp < p.maxHp * FOOD.lowHp) chance += FOOD.lowBonus
    if (Math.random() < chance) addFood(victim.x + victim.size / 2, victim.y + victim.size / 2, now)
}

/** Comida juntada: cura FOOD.heal de la vida máxima al instante y FOOD.tail de a poco (healTailRules), sin pasarse. */
function eatFood(now, heal = FOOD.heal) {
    const p = state.player
    if (!p) return
    const before = p.hp
    p.hp = Math.min(p.maxHp, p.hp + p.maxHp * heal)
    const healed = Math.round(p.hp - before)
    // lo que queda entra de a poco; si comés otro pollo mientras tanto, se suma al resto que faltaba
    const tail = Math.max(0, Math.min(p.maxHp - p.hp, p.maxHp * FOOD.tail))
    if (tail > 0) {
        const t = p.healTail || { left: 0, total: 0 }
        t.left += tail
        t.total += tail
        t.perS = t.left / (FOOD.tailMs / 1000)
        p.healTail = t
    }
    sound?.pickup()
    if (healed > 0) addHealNumber(p, healed, now)
    const all = healed + Math.round(tail)
    showMapMessage(L(`🍗 Chicken: +${all} HP`, `🍗 Pollo: +${all} de vida`, `🍗 チキン：HP+${all}`), 1800)
}

/** La parte de la curación del pollo que entra de a poco (FOOD.tail en FOOD.tailMs); se corta si morís o termina la partida. */
function healTailRules(now, dt) {
    const p = state.player
    const t = p?.healTail
    if (!t) return
    if (p.dead || state.over) { p.healTail = null; return }
    const step = Math.min(t.left, t.perS * dt, p.maxHp - p.hp)
    p.hp += Math.max(0, step)
    t.left -= Math.max(0, step)
    if (t.left > 0.5 && p.hp < p.maxHp) return
    if (t.total >= 1) addHealNumber(p, Math.round(t.total), now)
    p.healTail = null
}

/** Elemento de las bolas del caballero: luz (no tiene elemento). */
const shotElementOf = (c) => c.element
const armed = (c) => c
/** Multiplicador de daño del caballero: para la espada, la pieza Espada. */
const powerOf = (c, now, kind) => (kind === 'sword' ? 1 + gearBonus(c, 'weapon') : 1) * invDmgK(c) * curseK(c) // × el bono del Inventario y la maldición
/** Rayo de luz que atraviesa (Andres): cada enemigo a su paso recibe power del golpe de antes, una vez por bola. */
const BOLT_PIERCE = { power: 0.5 }
/** Las bolas del rayo de luz pegan lo que sume su pieza. */
function boosted(c, now, balls, kind = 'bolt') {
    if (c !== state.player) return balls
    const k = powerOf(c, now, 'ult') * powerScale(c.level) * (kind === 'bolt' ? 1 + Math.max(0, gearBonus(c, 'bolt') - GEAR_SLOTS.bolt.per) : 1)
    for (const b of balls) b.power = (b.power || 1) * k
    if (kind === 'bolt') {
        // Andres: las bolas de luz del escudo crecen +10% por nivel del rayo de luz (golpe y dibujo), y al máximo
        // (nivel 5, y siempre en la Demo automática) se ven con puntas, anillo y chispas
        const lv = gearLv(c, 'bolt')
        for (const b of balls) {
            // Andres: el rayo de luz sigue de largo y le pega a todos a su paso, con menos daño por enemigo
            b.pierce = true
            b.power *= BOLT_PIERCE.power
            b.radius = Combat.PROJECTILE_RADIUS * (1 + LIGHT_ORB.perLv * lv)
            if (hasFx(c, 'bolt')) { b.fancy = true; b.fx = fxK(c, 'bolt') } // v0.31: desde el 5, con pocas puntas
        }
    }
    return balls
}

// ================= EQUIPO (modo Play) =================
// Cada subida de nivel pausa la partida y ofrece 3 piezas al azar. Cada pieza da una mejora (daño, vida, velocidad,
// recargas) y si ya la tenías, sube de nivel (hasta GEAR_MAX). El rayo de luz es una pieza más: la primera lo desbloquea.


/** Los poderes de late game salen desde el minuto LATE.fromMs de la partida (en la demo, siempre). */
const lateOpen = () => Boolean(state.demo || (state.match && (state.match.boss || clock() - state.match.at >= LATE.fromMs)))

/** 3 piezas distintas, cada una de un elemento distinto. */
function rollGearChoices() {
    const p = state.player
    const late = lateOpen()
    const open = Object.keys(GEAR_SLOTS).filter((slot) => gearLv(p, slot) < GEAR_MAX && (late || !GEAR_SLOTS[slot].late))
    const picks = shuffled(open).slice(0, GEAR_CHOICES)
    // la primera vez que se abren los poderes de late game, uno de los dos aparece seguro
    const lateLeft = open.filter((slot) => GEAR_SLOTS[slot].late)
    const owned = Object.keys(GEAR_SLOTS).some((slot) => GEAR_SLOTS[slot].late && gearLv(p, slot))
    if (lateLeft.length && !owned && !picks.some((slot) => GEAR_SLOTS[slot].late)) picks[picks.length - 1] = shuffled(lateLeft)[0]
    return picks.map((slot) => ({ slot }))
}

/** Suma piezas por elegir (una por nivel ganado) y abre la elección si no está abierta. */
function queueGearPicks(n) {
    if (!state.waves || n <= 0) return
    state.picks += n
    if (!state.choice) openGearPick()
}

function openGearPick() {
    const p = state.player
    if (!state.picks || !p || !dom.gearPick) return
    clearInput()
    state.choice = rollGearChoices()
    dom.gearCards.textContent = ''
    state.choice.forEach((opt, i) => {
        const slot = GEAR_SLOTS[opt.slot]
        const lv = gearLv(p, opt.slot) + 1
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'gear-card'
        btn.style.setProperty('--el-rgb', AURA_COLORS.HOLY)
        btn.innerHTML = `<span class="gear-key">${i + 1}</span>`
            + `<span class="gear-icon">${slot.icon}</span>`
            + `<span class="gear-name">${slot.label} ${lv > 1 ? `Lv ${lv}` : ''}</span>`
            + `<span class="gear-note">${slot.text(gearValue(p, opt.slot, lv), lv)}${lv > 1 ? L(' (upgrade)', ' (mejora)') : L(' (new)', ' (nueva)')}</span>`
        btn.addEventListener('click', () => { if (!afkOn()) pickGear(i) }) // en AFK elige el caballero
        dom.gearCards.appendChild(btn)
    })
    const title = dom.gearPick.querySelector('.gear-pick-title')
    if (title) title.textContent = L(`Level ${p.level}! Pick one${state.picks > 1 ? ` (${state.picks} to pick)` : ''}`, `¡Nivel ${p.level}! Elegí una${state.picks > 1 ? ` (te quedan ${state.picks})` : ''}`, `レベル${p.level}！1つ選んでください${state.picks > 1 ? `（残り${state.picks}回）` : ''}`)
    dom.gearPick.hidden = false
    unrollPick()
    dom.gearCards.firstChild?.focus?.()
}

// v0.30 (Andres: animación más fluida): al abrir, las varillas del pergamino salen desde el medio; el CSS necesita
// saber la mitad del alto del papel para arrancarlas juntas
function unrollPick() {
    const box = dom.gearPick?.querySelector('.gear-pick-box')
    if (box) box.style.setProperty('--half', `${Math.round(box.offsetHeight / 2)}px`)
}

function closeGearPick() {
    state.choice = null
    if (dom.gearPick) { dom.gearPick.hidden = true; dom.gearPick.classList.remove('is-god') }
}

/** Equipa la pieza elegida y sigue la partida (o abre la próxima elección). */
function pickGear(i) {
    const p = state.player
    const opt = state.choice?.[i]
    if (opt?.god) return demoAuto() ? undefined : pickGod(i) // elección de Nivel Dios (en la Demo elige el bot)
    if (!opt || !p) return
    p.gear[opt.slot] = gearLv(p, opt.slot) + 1
    fitGearHp(p)
    state.picks = Math.max(0, state.picks - 1)
    sound?.upgrade?.()
    closeGearPick()
    updateGearBar()
    const slot = GEAR_SLOTS[opt.slot]
    const lv = p.gear[opt.slot]
    showMapMessage(`${slot.text_icon ?? slot.icon} ${slot.label}${lv > 1 ? ` Lv ${lv}` : ''}: ${slot.text(gearValue(p, opt.slot, lv), lv)}`, 3000)
    if (state.picks) openGearPick()
}

/** La armadura suma vida máxima: se ajusta al subir de nivel, al reaparecer y al equiparla (sin perder la proporción). */
function fitGearHp(c) {
    if (!c || c !== state.player || !state.waves) return
    const max = Math.round(Combat.maxHp(c.level) * powerScale(c.level) * (1 + gearBonus(c, 'armor')))
    if (max === c.maxHp) return
    const ratio = c.maxHp ? c.hp / c.maxHp : 1
    c.maxHp = max
    if (!c.dead) c.hp = Math.max(1, Math.round(max * ratio))
}

/** Tira de equipo arriba a la izquierda del mapa: cada pieza con su nivel. */
function updateGearBar() {
    const bar = dom.gearBar
    const p = state.player
    if (!bar) return
    bar.hidden = !state.waves || !p
    if (bar.hidden) return
    bar.innerHTML = Object.entries(GEAR_SLOTS).filter(([id, slot]) => !slot.late || gearLv(p, id)).map(([id, slot]) => {
        const lv = gearLv(p, id)
        return lv
            ? `<span class="gear-slot" title="${slot.label} Lv ${lv}: ${slot.text(gearValue(p, id, lv), lv)}">${slot.icon}<b>${lv}</b></span>`
            : `<span class="gear-slot is-empty" title="${slot.label}">${slot.icon}</span>`
    }).join('') + excBadge(p)
}

/** En la tira de equipo: cuántas piezas Excellent tenés y la chance de daño excelente. */
function excBadge(p) {
    const n = Object.keys(p.exc || {}).length
    const names = Object.keys(p.exc || {}).map((k) => EXC_SET[k]).join(', ') || L('none yet', 'ninguna todavía')
    return `<span class="exc-badge${n ? '' : ' is-empty'}" title="${L(`Excellent set (${n}/5): ${names}. Excellent damage chance`, `Set Excelente (${n}/5): ${names}. Chance de golpe excelente`, `エクセレントセット（${n}/5）：${names}。エクセレント攻撃の確率`)} ${Math.round(excChance(p) * 100)}%">✦${n}/5 · ${Math.round(excChance(p) * 100)}%</span>`
}

// Piezas del set Excellent en pixel art (diseño propio): acero claro con brillo celeste.
// 1 contorno, 2 acero, 3 brillo, 4 sombra, 5 gema/adorno celeste
const EXC_ART = {
    helm: ['...55...', '..1111..', '.122231.', '12222341', '11111111', '12224241', '12424241', '.111111.'],
    armor: ['11....11', '1211112.', '12222221', '12355221', '12255241', '.122224.', '.122241.', '..1111..'],
    gloves: ['.1.1.1..', '121212..', '1222221.', '12222221', '12232241', '.1555541', '.122241.', '..1111..'],
    pants: ['11111111', '15555551', '12222241', '1222.241', '1223.241', '122..241', '122..241', '111..111'],
    boots: ['.1111...', '.1231...', '.1221...', '.1221...', '.12241..', '.1222111', '.1555551', '.1111111'],
}
const EXC_COLORS = { 1: '#16222e', 2: '#b9c9d8', 3: '#f2f8ff', 4: '#6f8396', 5: '#46e0e6' }
function drawLoot(view) {
    const u = Math.max(2, Math.round((SIZE * view.world) / 16))
    for (const l of state.loot) {
        const x = Math.round(l.x * view.world - view.camX)
        const y = Math.round(l.y * view.world - view.camY)
        if (x < -80 || y < -60 || x > dom.canvas.width + 80 || y > dom.canvas.height + 60) continue
        const glow = ctx.createRadialGradient(x, y, 0, x, y, u * 8)
        const pulse = 0.35 + 0.15 * Math.sin(view.time / 250 + l.seed)
        glow.addColorStop(0, `rgba(70, 224, 230, ${pulse})`)
        glow.addColorStop(1, 'rgba(70, 224, 230, 0)')
        ctx.fillStyle = glow
        ctx.fillRect(x - u * 8, y - u * 8, u * 16, u * 16)
        const rows = EXC_ART[l.piece]
        for (let r = 0; r < rows.length; r++) {
            for (let c = 0; c < rows[r].length; c++) {
                const ch = rows[r][c]
                if (ch === '.') continue
                ctx.fillStyle = EXC_COLORS[ch]
                ctx.fillRect(x + (c - 4) * u, y + (r - 4) * u, u, u)
            }
        }
        // nombre en el piso: cartel oscuro y letra celeste, arriba de la pieza
        const name = EXC_SET[l.piece]
        const fs = Math.max(11, Math.round(u * 4.2))
        ctx.save()
        ctx.font = `700 ${fs}px ${DAMAGE_FONT}`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        const w = ctx.measureText(name).width + fs * 0.8
        const ty = y - u * 4 - fs
        ctx.fillStyle = 'rgba(6, 12, 20, 0.72)'
        ctx.fillRect(Math.round(x - w / 2), Math.round(ty - fs * 0.65), Math.round(w), Math.round(fs * 1.3))
        ctx.fillStyle = '#6ff2f6'
        ctx.fillText(name, x, ty)
        ctx.restore()
    }
}

/** Comida en pixel art (diseño propio): una pata de pollo que flota apenas; titila cuando está por desaparecer. */
const FOOD_ART = [
    // pata de pollo: la carne arriba a la izquierda y el hueso, con su punta redonda, abajo a la derecha
    '..1111.......',
    '.122221......',
    '12232221.....',
    '122322221....',
    '1222222221...',
    '.122222221...',
    '..1222221....',
    '...111114.44.',
    '.........4445',
    '.........4455',
    '..........55.',
]
const FOOD_COLORS = { 1: '#5a2a14', 2: '#c0682f', 3: '#f0b07a', 4: '#f2ead8', 5: '#b9ae94' }
function drawFood(view) {
    const u = Math.max(2, Math.round((SIZE * view.world) / 16))
    for (const f of state.food) {
        const x = Math.round(f.x * view.world - view.camX)
        const y = Math.round(f.y * view.world - view.camY)
        if (x < -40 || y < -40 || x > dom.canvas.width + 40 || y > dom.canvas.height + 40) continue
        const left = FOOD.lifeMs - (view.time - f.at)
        if (left < 4000 && Math.floor(view.time / 150) % 2) continue
        const bob = Math.round(Math.sin(view.time / 300 + f.seed) * 1) * u
        const glow = ctx.createRadialGradient(x, y + bob, 0, x, y + bob, u * 7)
        glow.addColorStop(0, 'rgba(140, 255, 120, 0.4)')
        glow.addColorStop(1, 'rgba(140, 255, 120, 0)')
        ctx.fillStyle = glow
        ctx.fillRect(x - u * 7, y + bob - u * 7, u * 14, u * 14)
        ctx.fillStyle = 'rgba(0,0,0,.35)'
        ctx.fillRect(x - u * 3, y + u * 4, u * 6, u)
        for (let r = 0; r < FOOD_ART.length; r++) {
            for (let c = 0; c < FOOD_ART[r].length; c++) {
                const ch = FOOD_ART[r][c]
                if (ch === '.') continue
                ctx.fillStyle = FOOD_COLORS[ch]
                ctx.fillRect(x + (c - 6) * u, y + bob + (r - 6) * u, u, u)
            }
        }
    }
}

/** Pone una arena sin animación (al empezar una partida). */
function setArena(mapId) {
    state.mapId = Terrain.setMap(mapId)
    if (dom.canvas?.width) state.world = worldScale(dom.canvas.width, dom.canvas.height, undefined, state.camK || 1, Boolean(state.camFree)) // misma cámara en todos los mapas y modos
    state.mapTransition = null
    paintFrame(false)
}

/** El marco del mapa toma los colores del elemento de la arena (CSS: .map-wrap[data-arena]). */
function paintFrame(flash) {
    const wrap = document.querySelector('.map-wrap')
    if (!wrap) return
    wrap.dataset.arena = themeOf(state.mapId)
    menuBackground.refresh() // el fondo de la página pasa a ser el mapa de la partida
    wrap.classList.remove('frame-warn')
    delete wrap.dataset.next
    if (!flash) return
    wrap.classList.remove('frame-flash')
    void wrap.offsetWidth // reinicia la animación
    wrap.classList.add('frame-flash')
}

/**
 * Cambia de arena con animación. Quien quede parado en lava/agua/vacío se corre al lugar pisable más cercano.
 * champs: a quién mover.
 */
function changeMap(mapId, now, champs) {
    if (!Terrain.MAPS[mapId] || mapId === state.mapId) return
    const from = state.mapId
    state.mapId = Terrain.setMap(mapId)
    if (dom.canvas?.width) state.world = worldScale(dom.canvas.width, dom.canvas.height, undefined, state.camK || 1, Boolean(state.camFree)) // misma cámara en todos los mapas y modos
    state.mapTransition = { from, to: mapId, at: now }
    paintFrame(true)
    for (const c of champs) {
        if (!c || Terrain.canStand(c.x, c.y, c.size)) continue
        const spot = Terrain.nearestSpot(c.x, c.y, c.size)
        c.x = spot.x
        c.y = spot.y
    }
    const { icon, label } = ARENAS[mapId]
    if (state.demo) return showMapMessage(L(`${icon} ${label} arena`, `${icon} Arena: ${label}`, `${icon} ${label}のアリーナ`), 3000)
    if (state.practice) return showMapMessage(L(`${icon} ${label} arena: ${label} rats deal double damage!`, `${icon} Arena: ${label}. ¡Las ratas de ${label.toLowerCase()} pegan el doble!`, `${icon} ${label}のアリーナ：${label}のネズミのダメージが2倍！`), 3000)
    if (mapId === 'NEUTRAL') return showMapMessage(L(`${icon} Neutral arena: no bonus for anyone.`, `${icon} Arena neutral: nadie tiene ventaja.`, `${icon} 中立のアリーナ：誰にもボーナスなし。`), 4000)
    const mine = state.player?.element === mapId ? L(' Your champion is boosted!', ' ¡Tu campeón sale reforzado!') : ''
    showMapMessage(L(`${icon} ${label} arena! ${label} champions: +${BONUS_PCT}% damage, faster class skill.${mine}`, `${icon} ¡Arena: ${label}! Campeones de ${label.toLowerCase()}: +${BONUS_PCT}% de daño y habilidad de clase más rápida.${mine}`, `${icon} ${label}のアリーナ！${label}の英雄：ダメージ+${BONUS_PCT}%、クラススキルが速くたまる。${mine}`), 4000)
}

/** Las ratas (y el jefe) del elemento del escenario pegan el doble; el caballero nunca. */
/** Rata élite: lleva el aro rojo (antes era la rata del elemento del mapa). */
const hasArenaBonus = (c) => Boolean(c && c.foe && c.elite)

/**
 * Ultimate al máximo (diseño propio): las bolas giran en espiral hacia afuera (sentido horario en pantalla) con
 * estela curva, y la onda de salida suma un remolino. w: giro en radianes por segundo; out: qué parte de la
 * velocidad va hacia afuera (el resto del recorrido es el giro), así barren más terreno sin llegar más lejos.
 */
const ULT_SPIRAL = { w: 2.4, out: 0.8, trailS: 0.22 }
const ultMaxed = (c) => hasFx(c, 'helmet') // v0.31: desde el casco 5; la maldición crece hasta el 10
// Maldición (Andres): la ultimate al máximo suena con un coro épico propio (curse.mp3), el anillo del piso se agranda
// (x2,3, crece y vuelve suave; Andres pidió que se expanda más, solo visual) y brilla más, y todo tu daño sube un 30% por unos segundos. Con el casco en nivel 5
// la ultimate se recarga en 7,5 s, así que la maldición dura 4 s: activa algo más de la mitad del tiempo.
const CURSE = { dmg: 0.3, ms: 4000, grow: 2.3, inMs: 350, outMs: 700 }
const cursed = (c, now = clock()) => c === state.player && now < (c?.curseUntil || 0)
const curseK = (c) => (cursed(c) ? 1 + CURSE.dmg * (0.5 + 0.5 * fxK(c, 'helmet')) : 1) // +15% con el casco 5, +30% en el 10
/** Cuánto se nota la maldición en el anillo: sube en inMs, se queda y baja en los últimos outMs (0 a 1). */
function curseGlow(c, now) {
    if (!cursed(c, now)) return 0
    const since = now - (c.curseUntil - CURSE.ms)
    const left = c.curseUntil - now
    const k = Math.min(1, since / CURSE.inMs, left / CURSE.outMs)
    return 1 - (1 - k) ** 2
}

/** Lanza la ráfaga del ultimate si está cargado. */
function castUltimate(c, now) {
    if (!Combat.canUltimate(c, now)) return false
    const balls = Combat.ultimate(c, now, state.nextProjectileId, arenaElement())
    if (c === state.player) {
        c.ultCd = Math.round(Combat.ULTIMATE_COOLDOWN_MS * (1 - gearBonus(c, 'helmet')))
        c.nextUltimateAt = now + c.ultCd
        state.angelUntil = now + ANGEL.ms // el soldado ángel (Andres v0.25)
        if (!state.angel || state.angel.endAt != null || state.angel.dying) state.angelCall = true // si está muriendo, sale otro después
    }
    state.nextProjectileId += balls.length
    // Andres: con la ultimate al máximo (casco en nivel 5, y siempre en la Demo automática) las bolas salen en
    // espiral: se abren hacia afuera mientras giran en sentido horario alrededor del punto de salida
    if (c === state.player && ultMaxed(c)) {
        for (const b of balls) {
            b.spiral = { ox: b.x, oy: b.y, r: 0, a: Math.atan2(b.vy, b.vx), w: ULT_SPIRAL.w, out: ULT_SPIRAL.out }
            b.fancy = true // el mismo aspecto de las bolas de luz al máximo
        }
        state.bursts.push({ id: c.id, element: c.element, at: now, spiral: true })
        sound?.ultSpin() // el giro: un sonido propio armado con el 400 Sounds Pack (CC0)
        c.curseUntil = now + CURSE.ms // maldición: +30% de daño y el anillo grande (las bolas de esta ultimate ya la llevan)
        sound?.curse()
    }
    state.projectiles.push(...boosted(c, now, balls, 'ult'))
    state.bursts.push({ id: c.id, element: c.element, at: now })
    if (c === state.player) sound?.ultimate()
    c.act('ultimate', now)
    return true
}

/** Tecla Shift o botón 🌀: rodada hacia donde mirás, inmune al daño mientras dura. En la demo automática
 *  rueda solo, y también si tocás 🌀, igual que ⚡ tira la ultimate (Andres: que esté el botón). */
function roll() {
    const p = state.player
    if (!p || p.dead || !inArena() || state.choice || state.options || introHold()) return
    const now = clock()
    if (now < (p.nextRollAt || 0) || hexed(p, 'WATER', now)) return // congelado: no rueda
    if (hasDash(p)) {
        lightningDash(p, p.face ?? Math.PI / 2, now)
        p.rollCd = Math.round(rollCooldown(p.level) * (1 - gearBonus(p, 'pants')))
        p.nextRollAt = now + p.rollCd
        return
    }
    p.rollAngle = p.face ?? Math.PI / 2
    p.rollUntil = now + ROLL.ms
    p.rollCd = Math.round(rollCooldown(p.level) * (1 - gearBonus(p, 'pants')))
    p.nextRollAt = now + p.rollCd
    p.shieldUntil = Math.max(p.shieldUntil || 0, p.rollUntil) // las bolas lo atraviesan
    sound?.roll()
}

// Botón 🌀: se va llenando mientras se recarga
function updateRollButton(now) {
    const btn = dom.rollButton
    const p = state.player
    if (!btn || !p) return
    const left = (p.nextRollAt || 0) - now
    const pct = left > 0 ? `${Math.round((1 - left / (p.rollCd || rollCooldown(p.level))) * 100)}%` : '100%'
    if (btn.style.getPropertyValue('--charge') !== pct) btn.style.setProperty('--charge', pct)
    btn.classList.toggle('is-locked', left > 0)
}

/** Tecla F o botón ⚡: tu ultimate. */
function useUltimate() {
    const p = state.player
    const now = clock()
    if (!p || state.choice || state.options || introHold() || !Combat.canUltimate(p, now)) return
    castUltimate(p, now)
}

// ================= 3. MAPA =================
function resizeCanvas() {
    // el canvas llena todo el alto y ancho libres, sin franjas: debajo de la barra de arriba y encima de la ayuda
    const wrap = dom.canvas.parentElement
    let free = window.innerHeight * 0.74
    if (wrap && wrap.getBoundingClientRect) {
        let below = 0
        for (let el = wrap.nextElementSibling; el; el = el.nextElementSibling) if (!el.hidden) below += el.offsetHeight + 6
        free = window.innerHeight - wrap.getBoundingClientRect().top - below - 12 - 6 // 6: bordes del mapa
    }
    const rk = state.renderK || 1 // ?bench=1: prueba con menos resolución (el lienzo se estira a su tamaño de siempre)
    dom.canvas.height = Math.max(200, Math.floor(free))
    // en la compu, en ventana, el mapa llega hasta las líneas amarillas de Andres (VIEW.maxAspect): más angosto y centrado.
    const wide = Math.floor(window.innerWidth - 30)
    const touch = Boolean(window.matchMedia?.('(pointer: coarse)').matches)
    // en pantalla completa (F11 o el botón) queda como estaba: ahí a Andres le gusta el mapa a lo ancho.
    // Con el zoom del navegador (67%) innerHeight crece en px y parecía pantalla completa: se mira el tamaño de la ventana
    // (outer, que no cambia con el zoom) y el modo de pantalla, nunca innerWidth/innerHeight.
    const full = Boolean(document.fullscreenElement) || Boolean(window.matchMedia?.('(display-mode: fullscreen)').matches)
        || (window.outerHeight >= (window.screen?.height ?? Infinity) - 1 && window.outerWidth >= (window.screen?.width ?? Infinity) - 1)
    dom.canvas.width = Math.max(240, touch || full ? wide : Math.min(wide, Math.round(dom.canvas.height * VIEW.maxAspect)))
    if (rk !== 1) {
        dom.canvas.style.width = `${dom.canvas.width}px`
        dom.canvas.style.height = `${dom.canvas.height}px`
        dom.canvas.width = Math.round(dom.canvas.width * rk)
        dom.canvas.height = Math.round(dom.canvas.height * rk)
    } else if (dom.canvas.style.width) {
        dom.canvas.style.width = ''
        dom.canvas.style.height = ''
    }
    // Andres: en ventana la cámara un poco más lejos, como la veía con el zoom de Chrome al 67% (VIEW.windowK);
    // pantalla completa y celulares quedan igual
    state.cssAt = null // v0.33: la escala de la página se vuelve a medir en el próximo cuadro
    state.camK = touch || full ? 1 : VIEW.windowK
    // en la compu se ve lo mismo del mapa con cualquier zoom del navegador (nadie gana viendo más alejando el zoom)
    state.camFree = !touch
    state.world = worldScale(dom.canvas.width, dom.canvas.height, undefined, state.camK || 1, Boolean(state.camFree))
}

// Un aviso (eliminación, subida de nivel) se muestra unos segundos y luego vuelve el estado normal
function showMapMessage(text, ms = 3000) {
    state.message = { text, until: clock() + ms }
    updateMapStatus()
}

function arenaStatus() {
    const { icon, label } = ARENAS[state.mapId]
    return L(`${icon} ${label} arena`, `${icon} Arena: ${label}`, `${icon} ${label}のアリーナ`)
}

function updateMapStatus() {
    let text
    if (state.message && clock() < state.message.until) {
        text = state.message.text
    } else {
        text = arenaStatus()
    }
    if (dom.mapStatus.textContent !== text) dom.mapStatus.textContent = text
}

function enterMap() {
    showScreen('map')
    resizeCanvas()
    resumeMap()
}

function resumeMap() {
    clearInput()
    state.lastFrame = performance.now()
    cancelAnimationFrame(state.rafId)
    state.rafId = requestAnimationFrame(gameLoop)
}

function pauseMap() {
    cancelAnimationFrame(state.rafId)
    state.rafId = null
    clearInput()
}

function gameLoop(ts) {
    // v0.33: en el celular, como mucho 60 cuadros por segundo (o 30 si no da), parejos (ver QUALITY)
    if (quality.skip(ts)) {
        state.rafId = requestAnimationFrame(gameLoop)
        return
    }
    if (BENCH.on) {
        const t0 = performance.now()
        try { gameStep(ts) } finally { BENCH.frame(ts, performance.now() - t0) }
        return
    }
    gameStep(ts)
}
function gameStep(ts) {
    // eligiendo una pieza: la partida queda quieta (el reloj del juego no avanza) y solo se redibuja
    // cartel del mapa al empezar: igual, quieta hasta que termina (introHold)
    if (state.choice || state.options || state.over || introHold() || ts < (state.hitstopUntil || 0)) {
        if (state.choice?.god && !state.options && demoAuto()) demoGodPick(ts) // Demo: el bot elige la mejora de Nivel Dios
        else if (state.choice && !state.options && afkOn()) afkPick(ts) // AFK: elige la pieza solo (la partida está quieta)
        if (state.over && state.revive && ts >= state.revive.at) {
            const r = state.revive
            state.revive = null
            if (r.match === state.match) reviveReady()
        }
        if (state.over && state.demo?.restartAt) demoCountdown(ts)
        if (introHold()) navWarm() // v0.33: mientras está el cartel del mapa, arma los mapas de caminos de antemano
        if (state.over && afkOn() && dom.revive && !dom.revive.hidden && ts >= (state.afkTapAt || 0)) { // AFK: toca el cofre solo
            // v0.30 (Andres): más rápido cuanto más pericia (tapMs de cada rango), con un poco de desparejo
            state.afkTapAt = ts + afkRankOf(state.afk?.rank).tapMs * (1 + (Math.random() * 2 - 1) * REVIVE.tapJitter)
            reviveTap()
        }
        state.pausedMs += ts - state.lastFrame
        state.lastFrame = ts
        draw()
        state.rafId = requestAnimationFrame(gameLoop)
        return
    }
    const now = ts - state.pausedMs
    quality.frame(ts - state.lastFrame, ts) // v0.31: en el celular, si va lento, baja los brillos (ver QUALITY)
    const dt = Math.min((ts - state.lastFrame) / 1000, 0.05)
    state.lastFrame = ts
    const t0 = PERF.on ? performance.now() : 0

    const p = state.player
    if (afkOn()) afkThink(now) // AFK: aprieta las teclas por vos (después todo sigue como una partida normal)
    // Demo automática (Andres): juega con la IA del AFK Experto, pero se va poniendo torpe y cae a los pocos minutos
    if (state.demo && !state.demo.manual) afkThink(now, state.demo.bot, demoBotCfg(now))
    {
        let dx = (state.pressed.has('right') ? 1 : 0) - (state.pressed.has('left') ? 1 : 0)
        let dy = (state.pressed.has('down') ? 1 : 0) - (state.pressed.has('up') ? 1 : 0)
        let push = 1 // cuánto empujás el joystick táctil (1 con el teclado)
        if (!dx && !dy && state.stick) {
            dx = state.stick.x
            dy = state.stick.y
            push = state.stick.push
        }
        const len = Math.hypot(dx, dy) || 1
        if (dx || dy) p.face = Math.atan2(dy, dx) // recuerda hacia dónde miraste por última vez
        const speed = SPEED * (1 + gearBonus(p, 'boots')) * flightSpeedK(p) * hexSpeed(p, now) * push
        p.vx = (dx / len) * speed
        p.vy = (dy / len) * speed
        // rodando: sale disparado hacia donde miraba y no lo controla hasta terminar
        if (now < (p.rollUntil || 0) && !hexed(p, 'WATER', now)) {
            p.vx = Math.cos(p.rollAngle) * ROLL.speed
            p.vy = Math.sin(p.rollAngle) * ROLL.speed
        }
    }
    dashSteer(p, now) // salto de rayo en curso: manda él
    if (!p.dead) {
        const x0 = p.x
        const y0 = p.y
        const free = p.move(dt)
        dashStep(p, now, x0, y0)
        // pasos: uno cada STEP_MS mientras camina (no rodando)
        const walking = (p.vx || p.vy) && Math.hypot(p.x - x0, p.y - y0) > 0 && now >= (p.rollUntil || 0)
        if (walking && now >= (p.stepAt || 0)) {
            p.stepAt = now + STEP_MS
            sound?.step()
        } else if (!walking) {
            p.stepAt = Math.max(p.stepAt || 0, now + 90) // al arrancar a caminar, el primer paso suena enseguida
        }
        // en la demo, si apenas avanzó (se está arrastrando contra un borde), cuenta como trabado
    }

    wrapWorld()
    waveRules(now, dt)
    healTailRules(now, dt)
    gemRules(now, dt)
    matchRules(now)
    updateCombat(now, dt)
    lowHpRules(now)
    angelRules(now)
    demoDeathRules(now)
    demoGodRules(now)
    if (PERF.on) PERF.add('update', performance.now() - t0)

    draw()
    updateMapStatus()
    updateUltimateButton(now)
    updateXpBar()
    updateRollButton(now)
    state.rafId = requestAnimationFrame(gameLoop)
}

// Barra de experiencia abajo del mapa: un nivel cada DEMO.killsPerLevel eliminaciones; llena en el nivel máximo
function updateXpBar() {
    const p = state.player
    if (!p || !dom.xpBar) return
    const per = xpToNextNow(p.level)
    const max = p.level >= maxLevelNow()
    // la barra toma el color del elemento de la arena activa
    const rgb = ArenaArt.ACCENT[themeOf(state.mapId)] || '255, 196, 77'
    if (dom.xpBar.style.getPropertyValue('--xp-rgb') !== rgb) dom.xpBar.style.setProperty('--xp-rgb', rgb)
    const got = max ? per : Math.min(per, Math.floor(state.xp || 0))
    const pct = Math.round((got / per) * 100)
    const text = max ? `Lv ${p.level} · XP MAX` : L(`Lv ${p.level} · XP ${got}/${per} · next Lv ${p.level + 1}`, `Lv ${p.level} · XP ${got}/${per} · próximo Lv ${p.level + 1}`, `Lv ${p.level} · XP ${got}/${per} · 次は Lv ${p.level + 1}`)
    if (dom.xpText.textContent !== text) {
        dom.xpText.textContent = text
        dom.xpFill.style.width = `${pct}%`
        dom.xpBar.setAttribute('aria-valuenow', String(pct))
        dom.xpBar.classList.toggle('is-max', max)
    }
}

// Botón ⚡ (para el celular): se ve cargando y se ilumina cuando está listo
function updateUltimateButton(now) {
    const p = state.player
    const charge = p ? clamp(1 - ((p.nextUltimateAt || 0) - now) / Combat.ULTIMATE_COOLDOWN_MS, 0, 1) : 0
    const pct = `${Math.round(charge * 100)}%`
    if (dom.ultimateButton.style.getPropertyValue('--charge') !== pct) dom.ultimateButton.style.setProperty('--charge', pct)
    dom.ultimateButton.classList.toggle('is-ready', charge >= 1 && !p.dead)
}

/**
 * Número de daño al estilo de los MMO clásicos: aparece justo arriba de la cabeza de quien recibió
 * el golpe y sube derecho mientras se apaga. mult: 1.5 ventaja, 0.5 desventaja, 1 neutro.
 */
function addDamageNumber(target, damage, mult, excellent = false) {
    if ('hitAt' in target) target.hitAt = clock() // se sacude al recibir el golpe
    if (target === state.player) return addHurtNumber(target, damage)
    const head = target.y + target.size - target.size * (target.scale || 1) * SPRITE_ZOOM * 0.9
    state.floaters.push({
        x: target.x + target.size / 2 + (Math.random() - 0.5) * 0.025, // un poco corrido para que no se encimen
        y: head,
        damage,
        mult,
        hurt: target === state.player, // al caballero: rojo; a los enemigos: amarillo anaranjado
        excellent, // golpe excelente: verde y más grande
        at: clock(),
    })
    if (state.floaters.length > 60) state.floaters.shift()
}

/**
 * Poca vida (Andres): por debajo de 25% suena "Crisis" (el tema de siempre queda en pausa y se reanuda al salir) y los
 * bordes de la pantalla se ponen rojos y laten. Cuanta menos vida, más se cierra el rojo hacia el centro, pero siempre
 * queda un hueco limpio alrededor del caballero. Sale cuando vuelve a más de 40% (y al menos 4 s después de entrar),
 * para que no entre y salga a cada mordida. En todos los modos; la música no cambia con el Paladín Titán del mapa 1
 * ni durante el aviso de una invasión.
 */
const LOW_HP = {
    enter: 0.25, // la barra de vida se pone roja con 25% o menos (Andres: Crisis y el borde rojo van con el color de la barra)
    leave: 0.25, // y deja de ser roja (amarilla) arriba de 25%
    jump: 0.35, // si se cura de golpe (comida) por encima de 35%, sale al toque sin esperar minMs
    minMs: 4000,
    deep: 0.05, // con 5% de vida el rojo llega lo más adentro
    clear: 0.34, // hueco limpio alrededor del caballero (fracción de media pantalla: ~un tercio del alto queda limpio)
    bigHit: 0.12, // un golpe de 12% de la vida o más: destello rojo corto en los bordes
    flashMs: 380,
}
// Soldado ángel (ver angelRules): cada vez que la vida baja a rojo. power: parte del espadazo del caballero que pega
// cada tajo de luz (antes, en la demo, 0,45 cada 0,7 s; Andres: más flojo); guard: solo ataca lo que está cerca del
// caballero; minMs: se queda al menos 3 s aunque una comida lo saque del rojo enseguida (si no, aparecía y se iba
// en medio segundo); againMs: después de irse, espera un poco antes de poder volver.
// Andres (v0.25): el soldado ángel sale con el Ultimate y dura ms (si tirás otro Ultimate mientras está, se queda más).
// Pega power del espadazo del caballero cada everyMs. Flojo a propósito: con el casco al máximo el Ultimate vuelve cada ~7 s.
const ANGEL = { splitMs: 650, fadeMs: 900, everyMs: 900, power: 0.25, guard: 0.3, ms: 4500, speed: SPEED * 1.5, side: 0.07,
    // Andres v0.27: cuando se le acaba el tiempo, muere: dice su frase (la voz de Andrés, celestial), se eleva temblando
    // y se llena de luz (dieMs) y explota en una explosión divina que pega a lo que esté en el círculo. blastPower 1,2
    // es un poco más que la explosión del salto de rayo (1) y casi lo mismo que un espadazo del caballero (1,3)
    dieMs: 800, blastR: 0.13, blastPower: 1.2, blastMs: 1200 }
/**
 * v0.31 (Andres: la explosión y el radio del clon "parecen fuertes" al principio): la fuerza del guardián divino
 * depende del casco, la pieza de la habilidad de clase. Sin casco pega el 35% y su explosión mide el 74% del radio;
 * crece parejo con cada nivel del casco y en el casco 10 (y en la Demo) queda como antes.
 */
const angelK = (p) => (state.demo ? 1 : 0.35 + 0.65 * (gearLv(p, 'helmet') / GEAR_MAX))
function lowHpRules(now) {
    const p = state.player
    const lo = (state.lowHp ??= { on: false, since: 0 })
    const hp = p && !state.over && !p.dead ? p.hp / p.maxHp : 1
    if (!lo.on && hp <= LOW_HP.enter) { lo.on = true; lo.since = now }
    else if (lo.on && (hp > LOW_HP.leave || state.over) && (now - lo.since >= LOW_HP.minMs || hp > LOW_HP.jump || state.over)) lo.on = false
    const music = sound?.music
    if (!music?.crisis) return
    const titan = Boolean(state.match?.boss) // llegó el Paladín Titán del mapa 1 (hasta que termina la partida)
    const warning = state.invasion && !state.invasion.active && state.invasion.warnAt !== null
    const want = lo.on && !titan && !warning && music.track !== 'menu'
    if (want !== music.inCrisis) music.crisis(want)
}
/** Bordes rojos con poca vida: más adentro cuanto menos vida, latiendo (quieto con "reducir movimiento"). */
function drawLowHp({ time }) {
    const p = state.player
    const lo = state.lowHp
    const flash = time - (state.hurtFlashAt ?? -1e9)
    if (!p || (!lo?.on && flash > LOW_HP.flashMs)) return
    const { width, height } = dom.canvas
    const still = ringStill()
    // se dibuja en un óvalo del tamaño de la pantalla (radio 1 = el borde de arriba y los de los costados), así el rojo
    // entra parejo desde los cuatro bordes también en pantallas anchas
    ctx.save()
    ctx.translate(width / 2, height / 2)
    ctx.scale(width / 2, height / 2)
    const paint = (r0, mid, a) => {
        const g = ctx.createRadialGradient(0, 0, r0, 0, 0, Math.SQRT2)
        g.addColorStop(0, 'rgba(150, 0, 15, 0)')
        g.addColorStop(clamp((mid - r0) / (Math.SQRT2 - r0), 0.02, 0.95), `rgba(150, 0, 15, ${a * 0.6})`)
        g.addColorStop(clamp((1 - r0) / (Math.SQRT2 - r0), 0.03, 0.97), `rgba(130, 0, 12, ${a})`)
        g.addColorStop(1, `rgba(110, 0, 10, ${Math.min(0.9, a * 1.3)})`)
        ctx.fillStyle = g
        ctx.fillRect(-1.5, -1.5, 3, 3)
    }
    if (lo?.on) {
        const hp = clamp(p.hp / p.maxHp, 0, 1)
        const d = clamp((LOW_HP.enter - hp) / (LOW_HP.enter - LOW_HP.deep), 0, 1) // 0 con 25% (borde fino), 1 con 5%
        const r0 = Math.max(LOW_HP.clear, 0.82 - (0.82 - LOW_HP.clear) * d) // el rojo empieza cada vez más adentro
        const beatMs = 900 - 420 * d // late más rápido con menos vida
        const beat = still ? 0.6 : 0.5 + 0.5 * Math.sin((time / beatMs) * Math.PI * 2)
        const pulse = still ? 0 : 0.04 * beat * (1 - d * 0.5) // el borde respira un poco hacia adentro
        paint(Math.max(LOW_HP.clear, r0 - pulse), r0 + (1 - r0) * 0.5 - pulse, (0.38 + 0.3 * d) * (0.72 + 0.28 * beat))
    }
    if (flash <= LOW_HP.flashMs) paint(0.7, 0.9, 0.5 * (1 - flash / LOW_HP.flashMs))
    ctx.restore()
}

/**
 * Daño que recibe el caballero (Andres): número rojo chiquito sobre su cuerpo, más chico que el daño que hace. Va en
 * el lienzo de arriba para que no lo tape el sprite. Los golpes muy seguidos se suman en el mismo número.
 */
const HURT = { mergeMs: 260, ms: 750, size: 0.72, rise: 0.035, max: 6 }
function addHurtNumber(target, damage) {
    const now = clock()
    if (target === state.player && damage >= target.maxHp * LOW_HP.bigHit) state.hurtFlashAt = now // golpe fuerte: borde rojo
    const last = state.floaters.findLast?.((f) => f.hurt) || null
    if (last && now - last.at < HURT.mergeMs) {
        last.damage += damage
        last.at = now - 40 // se renueva sin volver a saltar
        return
    }
    if (state.floaters.filter((f) => f.hurt).length >= HURT.max) state.floaters.splice(state.floaters.findIndex((f) => f.hurt), 1)
    state.floaters.push({
        x: target.x + target.size * (0.3 + Math.random() * 0.4),
        y: target.y + target.size * 0.15, // sobre el pecho, debajo del nombre y la barra de vida
        damage,
        mult: 1,
        hurt: true,
        at: now,
    })
}

function drawHurtNumbers({ world, camX, camY, time }) {
    if (!damageFont.ready || !state.floaters?.some((f) => f.hurt)) return
    // v0.30 (Andres: un "-1" quedaba quieto encima del pergamino): esta capa va por encima de todo, así que con la
    // elección de mejoras (o de Nivel Dios) u Opciones abiertas no se dibuja; al seguir la partida sigue de donde estaba
    if (state.choice || state.options) return
    const c = introCtx || ctx
    introShown = true
    const base = Math.max(9, world * 0.0166 * HURT.size)
    c.save()
    c.textAlign = 'center'
    c.textBaseline = 'bottom'
    c.lineJoin = 'round'
    for (const f of state.floaters) {
        if (!f.hurt) continue
        const t = (time - f.at) / HURT.ms
        if (t < 0 || t >= 1) continue
        const pop = t < 0.1 ? 1.2 - (t / 0.1) * 0.2 : 1
        const size = Math.round(base * pop)
        const x = Math.round(f.x * world - camX)
        const y = Math.round((f.y - HURT.rise * t) * world - camY)
        c.globalAlpha = t < 0.5 ? 1 : 1 - (t - 0.5) / 0.5
        c.font = `700 ${size}px ${DAMAGE_FONT}`
        const text = `-${Math.round(f.damage).toLocaleString('en-US')}`
        c.lineWidth = Math.max(2, size * 0.18)
        c.strokeStyle = 'rgba(0, 0, 0, 0.9)'
        c.strokeText(text, x, y)
        c.fillStyle = '#ff3b30'
        c.fillText(text, x, y)
    }
    c.restore()
}

/** Número verde "+N" sobre el caballero al comer. */
function addHealNumber(target, healed, now) {
    const head = target.y + target.size - target.size * (target.scale || 1) * SPRITE_ZOOM * 0.9
    state.floaters.push({ x: target.x + target.size / 2, y: head, damage: `+${healed}`, mult: 1, heal: true, at: now })
    if (state.floaters.length > 60) state.floaters.shift()
}

// Colores al estilo de los MMO clásicos: el daño que hacés es naranja dorado, el excelente verde lima y el que
// recibís rojo. Ventaja: un poco más grande y brillante. Desventaja: más chico y apagado.
const DAMAGE_STYLE = {
    advantage: { size: 1.2, top: '#ffbc3a', bottom: '#ffa82a' },
    neutral: { size: 1, top: '#ffaa2a', bottom: '#ff9a1a' }, // naranja dorado, casi plano
    disadvantage: { size: 0.85, top: '#d49a50', bottom: '#c88a40' },
    hurt: { size: 1, top: '#ff7a5a', bottom: '#d81e1e' },
    excellent: { size: 1.3, top: '#6dff45', bottom: '#14cc1e' }, // daño excelente: verde lima fuerte
}
const FLOAT_MS = 1000
// Fuente de los números de daño: Oswald Bold (propia del repo, SIL OFL). Hasta que cargue no se dibujan números,
// para que no salgan con otra letra; si tarda más de 3 s, se usa la de reserva.
const DAMAGE_FONT = '"Oswald", Impact, "Arial Narrow", sans-serif'
const damageFont = { ready: false }
try {
    if (document.fonts && document.fonts.load) {
        document.fonts.load('700 20px "Oswald"').then(() => { damageFont.ready = true }, () => { damageFont.ready = true })
        setTimeout(() => { damageFont.ready = true }, 3000)
    } else damageFont.ready = true
} catch { damageFont.ready = true }

// v0.31 (rendimiento en el celular): cada número se dibuja una sola vez en un lienzo chico (borde, degradé y el
// cartelito EXCELENTE) y después, cuadro a cuadro, solo se pega esa imagen. Antes cada número escribía su texto con
// borde y degradé en todos los cuadros de su vida (unos 60): con cientos de números en pantalla era lo que más pesaba
// del dibujo. v0.33: se guardan en DMG_CACHE. Se ve igual: mismo tamaño, color, subida y desvanecido.
const dmgCanvas = () => document.createElement('canvas') // v0.33: cada imagen queda en DMG_CACHE (ya no vuelven al pozo)
// v0.33: el mismo número con el mismo color sale muchas veces (cada golpe de una misma fuente pega lo mismo): se
// guarda una imagen por número, color y tamaño y se reusa, en vez de armar un lienzo nuevo por cada número
const DMG_CACHE = new Map()
const DMG_CACHE_MAX = 240
function damageCached(f, style, size) {
    const key = `${f.damage}|${style.top}|${style.bottom}|${size}|${f.excellent ? L('EXCELLENT', 'EXCELENTE') : ''}|${f.heal ? 1 : 0}`
    let b = DMG_CACHE.get(key)
    if (b) { DMG_CACHE.delete(key); DMG_CACHE.set(key, b); return b } // al final: el más usado queda
    b = damageBitmap(f, style, size)
    DMG_CACHE.set(key, b)
    if (DMG_CACHE.size > DMG_CACHE_MAX) DMG_CACHE.delete(DMG_CACHE.keys().next().value)
    return b
}
function damageBitmap(f, style, size) {
    const text = typeof f.damage === 'number' ? f.damage.toLocaleString('en-US') : String(f.damage) // 13,488
    const lw = Math.max(2, size * 0.15) // borde negro fino
    const small = Math.max(8, Math.round(size * 0.42))
    const label = f.excellent ? L('EXCELLENT', 'EXCELENTE') : ''
    const cv = dmgCanvas()
    const g = cv.getContext('2d')
    g.font = `700 ${size}px ${DAMAGE_FONT}`
    let w = g.measureText(text).width + lw * 2
    if (label) { g.font = `700 ${small}px ${DAMAGE_FONT}`; w = Math.max(w, g.measureText(label).width + small * 0.5) }
    const pad = Math.ceil(lw) + 2
    const top = label ? Math.ceil(size * 0.95 + small) : 0 // lugar para el cartelito arriba
    cv.width = Math.ceil(w + pad * 2)
    cv.height = Math.ceil(size * 1.25 + top + pad * 2)
    const x = cv.width / 2
    const y = cv.height - pad // la base del número (textBaseline bottom), como antes
    g.textAlign = 'center'
    g.textBaseline = 'bottom'
    g.lineJoin = 'round'
    g.font = `700 ${size}px ${DAMAGE_FONT}`
    g.lineWidth = lw
    g.strokeStyle = 'rgba(0, 0, 0, 0.9)'
    g.strokeText(text, x, y)
    if (f.heal) g.fillStyle = '#7fe6ff' // curación: celeste
    else {
        const gr = g.createLinearGradient(0, y - size, 0, y)
        gr.addColorStop(0, style.top)
        gr.addColorStop(1, style.bottom)
        g.fillStyle = gr
    }
    g.fillText(text, x, y)
    if (label) { // cartelito chico arriba del número
        g.font = `700 ${small}px ${DAMAGE_FONT}`
        g.lineWidth = Math.max(2, small * 0.25)
        g.strokeText(label, x, y - size * 0.95)
        g.fillStyle = '#9dff7a'
        g.fillText(label, x, y - size * 0.95)
    }
    return { cv, size, ax: x, ay: y }
}
function drawDamageNumbers({ world, camX, camY, time }) {
    const keep = []
    for (const f of state.floaters) {
        if (time - f.at < FLOAT_MS) keep.push(f)
        else f.bmp = null
    }
    state.floaters = keep
    if (!state.floaters.length || !damageFont.ready) return
    const base = Math.max(10, world * 0.0166) // Oswald es angosta y alta; un 17% más chicos que antes (Andres: "solo un poco"), el excelente sigue más grande
    ctx.save()
    ctx.imageSmoothingEnabled = true
    for (const f of state.floaters) {
        if (f.hurt) continue // el daño recibido va aparte, chiquito y arriba del sprite (ver drawHurtNumbers)
        const t = (time - f.at) / FLOAT_MS
        const style = f.hurt ? DAMAGE_STYLE.hurt : f.excellent ? DAMAGE_STYLE.excellent : f.mult > 1 ? DAMAGE_STYLE.advantage : f.mult < 1 ? DAMAGE_STYLE.disadvantage : DAMAGE_STYLE.neutral
        const pop = t < 0.12 ? 1.25 - (t / 0.12) * 0.25 : 1 // aparece un poquito grande y se asienta
        const size = Math.round(base * style.size)
        if (!f.bmp || f.bmp.size !== size) f.bmp = damageCached(f, style, size)
        const b = f.bmp
        const x = Math.round(f.x * world - camX)
        const y = Math.round((f.y - 0.07 * t) * world - camY) // sube derecho
        ctx.globalAlpha = t < 0.55 ? 1 : 1 - (t - 0.55) / 0.45
        if (pop === 1) ctx.drawImage(b.cv, x - b.ax, y - b.ay)
        else ctx.drawImage(b.cv, x - b.ax * pop, y - b.ay * pop, b.cv.width * pop, b.cv.height * pop) // crece desde la base del número
    }
    ctx.restore()
}

// Onda de energía que sale del campeón al tirar el ultimate
function drawBursts({ world, camX, camY, time }) {
    const all = [state.player, ...state.enemies]
    state.bursts = state.bursts.filter((b) => time - b.at < 450)
    for (const b of state.bursts) {
        const c = all.find((x) => x && x.id === b.id)
        if (!c) continue
        const t = (time - b.at) / 450
        const x = (c.x + c.size / 2) * world - camX
        const y = (c.y + c.size * 0.2) * world - camY
        const rgb = AURA_COLORS[b.element] || '255, 255, 255'
        ctx.save()
        ctx.globalCompositeOperation = 'lighter'
        ctx.strokeStyle = `rgba(${rgb}, ${0.9 * (1 - t)})`
        ctx.lineWidth = Math.max(2, world * 0.012 * (1 - t))
        ctx.beginPath()
        ctx.arc(x, y, world * (0.02 + 0.12 * t), 0, Math.PI * 2)
        ctx.stroke()
        if (b.spiral) {
            // remolino: brazos curvos que se abren girando con las bolas
            ctx.lineCap = 'round'
            ctx.lineWidth = Math.max(1.5, world * 0.008 * (1 - t))
            ctx.strokeStyle = `rgba(255, 246, 214, ${0.8 * (1 - t)})`
            const arms = 6
            for (let i = 0; i < arms; i++) {
                const a0 = (i / arms) * Math.PI * 2 + t * ULT_SPIRAL.w * 0.45
                ctx.beginPath()
                for (let j = 0; j <= 8; j++) {
                    const u = j / 8
                    const rad = world * (0.015 + 0.13 * t) * u
                    const ang = a0 - u * 1.4
                    if (j) ctx.lineTo(x + Math.cos(ang) * rad, y + Math.sin(ang) * rad)
                    else ctx.moveTo(x + Math.cos(ang) * rad, y + Math.sin(ang) * rad)
                }
                ctx.stroke()
            }
        }
        ctx.restore()
    }
}

/** Estela curva de una bola en espiral: sigue hacia atrás el mismo giro, del punto actual hasta trailS segundos antes. */
function drawSpiralTrail(pr, r, rgb, world, camX, camY) {
    const sp = pr.spiral
    const n = 10
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    ctx.lineCap = 'round'
    let px = pr.x * world - camX
    let py = pr.y * world - camY
    for (let i = 1; i <= n; i++) {
        const back = (ULT_SPIRAL.trailS * i) / n
        const rr = Math.max(0, sp.r - Combat.PROJECTILE_SPEED * sp.out * back)
        const aa = sp.a - sp.w * back
        const qx = (sp.ox + Math.cos(aa) * rr) * world - camX
        const qy = (sp.oy + Math.sin(aa) * rr) * world - camY
        const k = 1 - i / (n + 1)
        ctx.strokeStyle = `rgba(${rgb}, ${0.55 * k})`
        ctx.lineWidth = r * 1.5 * k + 1
        ctx.beginPath()
        ctx.moveTo(px, py)
        ctx.lineTo(qx, qy)
        ctx.stroke()
        px = qx
        py = qy
        if (rr <= 0) break
    }
    ctx.restore()
}

// Bolas de energía del color de cada elemento, con estela (las del ultimate son más grandes)
function drawProjectiles({ world, camX, camY }) {
    const small = Math.max(3, Combat.PROJECTILE_RADIUS * world)
    const big = Math.max(4, Combat.ULTIMATE_RADIUS * world)
    for (const pr of state.projectiles) {
        const r = pr.big ? big : pr.radius ? Math.max(3, pr.radius * world) : small
        const x = pr.x * world - camX
        const y = pr.y * world - camY
        if (x < -40 || y < -40 || x > dom.canvas.width + 40 || y > dom.canvas.height + 40) continue
        const rgb = AURA_COLORS[pr.element] || '255, 255, 255'
        if (pr.spiral) drawSpiralTrail(pr, r, rgb, world, camX, camY)
        const tx = x - pr.vx * world * 0.08
        const ty = y - pr.vy * world * 0.08
        const trail = ctx.createLinearGradient(tx, ty, x, y)
        trail.addColorStop(0, `rgba(${rgb}, 0)`)
        trail.addColorStop(1, `rgba(${rgb}, 0.55)`)
        ctx.strokeStyle = trail
        ctx.lineWidth = r * 1.4
        ctx.lineCap = 'round'
        ctx.beginPath()
        ctx.moveTo(tx, ty)
        ctx.lineTo(x, y)
        ctx.stroke()
        const glow = ctx.createRadialGradient(x, y, 0, x, y, r * 2.2)
        glow.addColorStop(0, 'rgba(255, 255, 255, 0.95)')
        glow.addColorStop(0.35, `rgba(${rgb}, 0.9)`)
        glow.addColorStop(1, `rgba(${rgb}, 0)`)
        ctx.fillStyle = glow
        ctx.beginPath()
        ctx.arc(x, y, r * 2.2, 0, Math.PI * 2)
        ctx.fill()
        if (pr.fancy) drawLightOrb(pr, x, y, r, rgb)
    }
}

/**
 * Bola de luz al máximo (diseño propio, en la línea del aura con puntas): núcleo blanco que late, ocho puntas que
 * giran (cuatro largas y cuatro cortas), un anillo fino y chispas que quedan atrás. Pocas líneas: no pesa.
 */
const LIGHT_ORB = { perLv: 0.05, spin: 4.2, spikes: 8, long: 3.4, short: 2.2, sparks: 3 }
function drawLightOrb(pr, x, y, r, rgb) {
    const t = clock() / 1000
    const pulse = 0.85 + 0.15 * Math.sin(t * 14 + pr.id)
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    // puntas
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(t * LIGHT_ORB.spin + pr.id)
    ctx.fillStyle = `rgba(${rgb}, 0.75)`
    const fx = pr.fx ?? 1 // v0.31: 2 puntas con el rayo de luz 5, las 8 de la Demo en el 10
    const spikes = Math.max(2, 2 * Math.round(fxCount(LIGHT_ORB.spikes, fx, 2) / 2))
    for (let i = 0; i < spikes; i++) {
        const len = r * (i % 2 ? LIGHT_ORB.short : LIGHT_ORB.long) * pulse
        const w = r * (i % 2 ? 0.28 : 0.38)
        ctx.beginPath()
        ctx.moveTo(r * 0.7, -w)
        ctx.lineTo(len, 0)
        ctx.lineTo(r * 0.7, w)
        ctx.closePath()
        ctx.fill()
        ctx.rotate((Math.PI * 2) / spikes)
    }
    ctx.restore()
    // anillo fino
    ctx.strokeStyle = `rgba(255, 250, 225, ${0.5 * pulse})`
    ctx.lineWidth = Math.max(1, r * 0.18)
    ctx.beginPath()
    ctx.arc(x, y, r * 1.6 * pulse, 0, Math.PI * 2)
    ctx.stroke()
    // núcleo
    ctx.fillStyle = 'rgba(255, 255, 255, 0.95)'
    ctx.beginPath()
    ctx.arc(x, y, r * 0.55 * pulse, 0, Math.PI * 2)
    ctx.fill()
    // chispas que quedan atrás, un poco abiertas
    const sp = Math.hypot(pr.vx, pr.vy) || 1
    const bx = -pr.vx / sp
    const by = -pr.vy / sp
    const sparks = fxCount(LIGHT_ORB.sparks, fx, 1)
    for (let i = 1; i <= sparks; i++) {
        const k = (t * 3 + i / sparks + pr.id * 0.37) % 1
        const side = Math.sin(pr.id * 7 + i * 2.3 + t * 9) * r * 1.2 * k
        const d = r * (1.5 + 4 * k)
        ctx.fillStyle = `rgba(255, 236, 170, ${0.9 * (1 - k)})`
        ctx.fillRect(x + bx * d - by * side - 1.5, y + by * d + bx * side - 1.5, 3, 3)
    }
    ctx.restore()
}

// Puente de tablones sobre la lava (lo agrega el juego para unir los dos lados)
function drawBridge(b, { world, camX, camY }) {
    const x = b.x * world - camX
    const y = b.y * world - camY
    const w = b.w * world
    const h = b.h * world
    ctx.fillStyle = 'rgba(0,0,0,.45)'
    ctx.fillRect(x + 3, y + 5, w, h)
    const planks = Math.max(4, Math.round(w / (h * 0.28)))
    for (let i = 0; i < planks; i++) {
        const px = x + (w / planks) * i
        ctx.fillStyle = i % 2 ? '#6b4a2f' : '#7a5636'
        ctx.fillRect(px, y + h * 0.12, w / planks - 1, h * 0.76)
    }
    ctx.fillStyle = '#3b2716' // barandas
    ctx.fillRect(x, y + h * 0.06, w, h * 0.09)
    ctx.fillRect(x, y + h * 0.85, w, h * 0.09)
    ctx.strokeStyle = '#1a0f08'
    ctx.lineWidth = 2
    ctx.strokeRect(x, y + h * 0.06, w, h * 0.88)
}

function drawArenaFrame(mapId, view) {
    const frames = getArenaFrames(mapId)
    const frame = frames[Math.floor(view.time / ARENA_FRAME_MS) % frames.length]
    const W = view.world * Terrain.width(mapId)
    const H = view.world * Terrain.height(mapId)
    if (!Terrain.wraps(mapId)) return ctx.drawImage(frame, -view.camX, -view.camY, W, H)
    // da la vuelta: el mapa se repite en todas direcciones
    const x0 = (((-view.camX) % W) + W) % W - W
    const y0 = (((-view.camY) % H) + H) % H - H
    for (let y = y0; y < dom.canvas.height; y += H)
        for (let x = x0; x < dom.canvas.width; x += W) ctx.drawImage(frame, Math.round(x), Math.round(y), Math.ceil(W), Math.ceil(H))
}

// Afuera de la arena: piso oscuro con un leve tinte del elemento, para que no queden franjas negras
function drawOutside(view) {
    const { width, height } = dom.canvas
    ctx.fillStyle = '#0d0a12'
    ctx.fillRect(0, 0, width, height)
    // v0.33: los puntitos del vacío salen de un mosaico guardado (un solo dibujo) y no de unos 1.200 cuadraditos por
    // cuadro, que en el celular era de lo que más pesaba; se ven igual
    const step = 24
    const ox = ((-view.camX % step) + step) % step
    const oy = ((-view.camY % step) + step) % step
    const pat = outsideDots(ArenaArt.ACCENT[themeOf(state.mapId)], step)
    if (!pat) return
    ctx.save()
    ctx.translate(ox, oy)
    ctx.fillStyle = pat
    ctx.fillRect(-ox, -oy, width, height)
    ctx.restore()
}
/** Mosaico de los puntitos del vacío: un punto en (0, 0) y otro corrido media celda en la fila de abajo. */
const outsideDotTiles = new Map()
function outsideDots(rgb, step) {
    const key = `${rgb}|${step}`
    if (outsideDotTiles.has(key)) return outsideDotTiles.get(key)
    let pat = null
    try {
        const c = document.createElement('canvas')
        c.width = step
        c.height = step * 2
        const g = c.getContext('2d')
        g.fillStyle = `rgba(${rgb}, 0.07)`
        g.fillRect(0, 0, 6, 6)
        g.fillRect(step / 2, step, 6, 6)
        pat = ctx.createPattern(c, 'repeat')
    } catch (e) { pat = null }
    outsideDotTiles.set(key, pat)
    return pat
}

// Borde de la arena: una línea del color del elemento marca hasta dónde se puede caminar.
// En la pradera, lo que todavía no se abrió queda tapado por una sombra.
function drawArenaEdge(view) {
    if (Terrain.wraps()) return // sin bordes
    const b = Terrain.bounds()
    const fullW = Terrain.width()
    const fullH = Terrain.height()
    if (b.x0 > 0 || b.y0 > 0 || b.x1 < fullW || b.y1 < fullH) {
        const w = view.world
        const X = (x) => x * w - view.camX
        const Y = (y) => y * w - view.camY
        ctx.save()
        ctx.fillStyle = 'rgba(8, 14, 6, 0.78)'
        ctx.fillRect(X(0), Y(0), fullW * w, (b.y0) * w) // arriba
        ctx.fillRect(X(0), Y(b.y1), fullW * w, (fullH - b.y1) * w) // abajo
        ctx.fillRect(X(0), Y(b.y0), b.x0 * w, (b.y1 - b.y0) * w) // izquierda
        ctx.fillRect(X(b.x1), Y(b.y0), (fullW - b.x1) * w, (b.y1 - b.y0) * w) // derecha
        const rgb = ArenaArt.ACCENT[themeOf(state.mapId)]
        const pulse = 0.55
        ctx.strokeStyle = `rgba(${rgb}, ${pulse})`
        ctx.lineWidth = 3
        ctx.shadowColor = `rgba(${rgb}, 0.8)`
        ctx.shadowBlur = 14
        ctx.setLineDash([10, 6])
        ctx.strokeRect(X(b.x0) - 1.5, Y(b.y0) - 1.5, (b.x1 - b.x0) * w + 3, (b.y1 - b.y0) * w + 3)
        ctx.restore()
        return
    }
    ctx.save()
    ctx.strokeStyle = `rgba(${ArenaArt.ACCENT[themeOf(state.mapId)]}, 0.55)`
    ctx.lineWidth = 3
    ctx.shadowColor = `rgba(${ArenaArt.ACCENT[themeOf(state.mapId)]}, 0.6)`
    ctx.shadowBlur = 12
    ctx.strokeRect(-view.camX - 1.5, -view.camY - 1.5, view.world * Terrain.width() + 3, view.world * Terrain.height() + 3)
    ctx.restore()
}

// Arena actual; durante un cambio, la nueva se abre en un círculo que crece desde el centro de la pantalla
function drawArena(view) {
    const { width, height } = dom.canvas
    ctx.imageSmoothingEnabled = false // pixel art: píxeles nítidos al agrandar
    drawArenaFrame(state.mapId, view)
    const t = state.mapTransition
    const k = t ? (view.time - t.at) / MAP_TRANSITION_MS : 1
    if (t && k < 1) {
        const ease = 1 - Math.pow(1 - Math.max(0, k), 3)
        const cx = width / 2
        const cy = height / 2
        const r = Math.hypot(width, height) * 0.55 * ease
        // la arena vieja queda afuera del círculo
        ctx.save()
        ctx.beginPath()
        ctx.rect(0, 0, width, height)
        ctx.arc(cx, cy, r, 0, Math.PI * 2, true)
        ctx.clip('evenodd')
        drawArenaFrame(t.from, view)
        ctx.restore()
        // borde brillante del color del elemento nuevo + destello general
        const rgb = ArenaArt.ACCENT[t.to]
        ctx.save()
        ctx.lineWidth = Math.max(6, width * 0.012)
        ctx.strokeStyle = `rgba(${rgb}, ${0.9 * (1 - ease * 0.5)})`
        ctx.shadowColor = `rgba(${rgb}, 1)`
        ctx.shadowBlur = 24
        ctx.beginPath()
        ctx.arc(cx, cy, r, 0, Math.PI * 2)
        ctx.stroke()
        ctx.restore()
        ctx.fillStyle = `rgba(${rgb}, ${0.25 * (1 - ease)})`
        ctx.fillRect(0, 0, width, height)
    } else if (t) {
        state.mapTransition = null
    }
    ctx.imageSmoothingEnabled = true
}

function draw() {
    state.drawCount = (state.drawCount || 0) + 1 // el contador de FPS cuenta estos (ver fpsMeter)
    const { width, height } = dom.canvas
    const p = state.player
    const world = state.world || worldScale(width, height, undefined, state.camK || 1, Boolean(state.camFree))
    // tu campeón queda siempre en el centro, también en los bordes: afuera de la arena se ve el vacío
    // temblor chiquito cuando cae un rayo del cielo
    const shook = clock() - (state.shakeAt ?? -1e9)
    const q = state.quake
    const quaked = q ? clock() - q.at : 1e9
    const shake = shook >= 0 && shook < 140 ? Math.round(Math.sin(shook * 0.12) * 3)
        : q && quaked >= 0 && quaked < q.ms ? Math.round(Math.sin(quaked * 0.09) * q.px * (1 - quaked / q.ms)) : 0 // temblor fuerte del jefe
    const camX = (p.x + p.size / 2) * world - width / 2
    const camY = (p.y + p.size / 2) * world - height / 2
    const view = {
        world, camX: camX + shake, camY: camY - shake,
        time: clock(),
        frame: ++state.frame,
        cssScale: cssScaleNow(width, performance.now()), // v0.33: medida al cambiar el tamaño y cada 1 s (leerla en cada cuadro obligaba a acomodar la página)
    }
    drawOutside(view)
    drawArena(view)
    drawArenaEdge(view)
    Terrain.MAPS[state.mapId].bridges.forEach((b) => drawBridge(b, view))
    drawFood(view)
    drawGems(view)
    drawLoot(view)
    drawFoes(view)
    drawBlades(view)
    p.draw('#ffd34d', view)
    drawProjectiles(view)
    drawStrikes(view)
    drawShadowKnight(view)
    drawDashes(view)
    drawMelee(view)
    drawStab(view)
    drawBursts(view)
    drawWingFx(view)
    drawBlind(view)
    drawDamageNumbers(view)
    drawLowHp(view) // debajo del minimapa, los carteles y los textos de arriba
    drawMinimap(view)
    placeTopBadge(view.time)
    overlayBegin() // antes de los avisos: sus textos van en la capa de arriba
    drawBossBar()
    drawBossIntro()
    drawHurtNumbers(view)
    drawMapIntro()
    drawMapIntro('godIntro') // Nivel Dios: el mismo cartel, en dorado, sin frenar la partida
    // quita del DOM a los campeones que ya no están en el mapa
    for (const el of [...dom.sprites.children]) {
        if (el._frame !== view.frame) el.remove()
    }
}

// v0.33: las ratas en tres pasadas (sombras, cuerpos, barritas); los jefes y titanes (su propio dibujo), una vez
/** v0.33: px de la página por px del lienzo. Medirlo obliga al navegador a acomodar la página, así que se mide
 *  al cambiar el tamaño (resizeCanvas) y después como mucho una vez por segundo, por si cambió sin avisar. */
function cssScaleNow(width, now) {
    if (state.cssAt == null || now - state.cssAt > 1000 || now < state.cssAt) {
        const cw = dom.canvas.clientWidth
        if (cw) { state.cssScale = cw / width; state.cssAt = now }
    }
    return state.cssScale || 1
}
let foeBase = null // v0.33: la posición del lienzo al empezar la pasada de los cuerpos
let foePass = 'all'
function drawFoes(view) {
    const plain = []
    for (const e of state.enemies) {
        if (e.draw === Foe.prototype.draw) plain.push(e)
    }
    try {
        foePass = 'shadow'
        for (const e of plain) e.draw('#ff8a80', view)
        foePass = 'body'
        ctx.save()
        ctx.imageSmoothingEnabled = false
        foeBase = ctx.getTransform()
        for (const e of state.enemies) e.draw('#ff8a80', view) // los titanes y el jefe van acá, en su orden de siempre
        ctx.restore()
        foePass = 'bar'
        for (const e of plain) e.draw('#ff8a80', view)
    } finally { foePass = 'all' }
}

// Controles
const KEY_DIRS = {
    ArrowUp: 'up', w: 'up', W: 'up',
    ArrowDown: 'down', s: 'down', S: 'down',
    ArrowLeft: 'left', a: 'left', A: 'left',
    ArrowRight: 'right', d: 'right', D: 'right',
}

const isSpace = (e) => e.code === 'Space' || e.key === ' '
const inArena = () => Boolean(state.rafId) && screens.map.classList.contains('is-active')

function setupControls() {
    window.addEventListener('keydown', (e) => {
        // Espacio en la arena: ultimate, sin bajar la página ni "apretar" el botón que tenga el foco
        // Esc: abre o cierra las opciones (la partida se pausa)
        if (e.key === 'Escape' && inArena() && !e.repeat) {
            e.preventDefault()
            if (state.options) closeOptions()
            else openOptions()
            return
        }
        // Tab en la partida: un toque agranda el minimapa y queda; otro toque lo achica (no mueve el foco de la página)
        if (e.key === 'Tab' && inArena() && !state.options && !state.choice) { // con las opciones abiertas, Tab recorre sus botones
            e.preventDefault()
            if (!e.repeat) state.bigMap = !state.bigMap // mantener Tab no lo hace parpadear
            return
        }
        // con las opciones abiertas, las teclas no mueven al caballero
        if (state.options) {
            if (KEY_DIRS[e.key] || isSpace(e)) e.preventDefault()
            return
        }
        // AFK: el caballero juega solo toda la partida; las teclas de juego no hacen nada (Esc sí abre el menú)
        if (afkOn() && inArena() && (KEY_DIRS[e.key] || isSpace(e) || e.key === 'Shift' || /^[1-3]$/.test(e.key))) {
            e.preventDefault()
            return
        }
        if (isSpace(e) && inArena() && !state.choice) {
            e.preventDefault()
            if (!e.repeat) useUltimate()
            return
        }
        // M: sonido sí / no
        if ((e.key === 'm' || e.key === 'M') && !e.repeat && !e.ctrlKey && !e.metaKey) {
            sound?.toggle()
            return
        }
        // Shift: rodada
        if (e.key === 'Shift' && inArena()) {
            e.preventDefault()
            if (!e.repeat) roll()
            return
        }
        // eligiendo una pieza: 1-3 la eligen; el resto de las teclas no mueve al caballero
        if (state.choice) {
            const n = Number(e.key)
            if (!e.repeat && n >= 1 && n <= state.choice.length) pickGear(n - 1)
            if (KEY_DIRS[e.key] || isSpace(e)) e.preventDefault()
            return
        }
        const dir = KEY_DIRS[e.key]
        if (!dir || !state.rafId) return
        e.preventDefault()
        if (introHold()) return // durante el cartel del mapa no se guarda nada para después
        state.pressed.add(dir)
    })
    window.addEventListener('keyup', (e) => {
        if (isSpace(e) && inArena()) e.preventDefault()
        const dir = KEY_DIRS[e.key]
        if (dir) state.pressed.delete(dir)
    })
    window.addEventListener('blur', clearInput)

    dom.ultimateButton.addEventListener('pointerdown', (e) => {
        e.preventDefault() // no toma el foco, así Espacio sigue siendo el ultimate
        if (afkOn()) return // en AFK lo maneja el caballero
        useUltimate()
    })
    dom.ultimateButton.addEventListener('contextmenu', (e) => e.preventDefault())
    if (dom.rollButton) {
        dom.rollButton.addEventListener('pointerdown', (e) => {
            e.preventDefault()
            if (afkOn()) return
            roll()
        })
        dom.rollButton.addEventListener('contextmenu', (e) => e.preventDefault())
    }

    document.querySelectorAll('.dpad-btn[data-dir]').forEach((btn) => {
        const dir = btn.dataset.dir
        const release = () => { state.pressed.delete(dir); btn.classList.remove('is-pressed') }
        btn.addEventListener('pointerdown', (e) => {
            e.preventDefault()
            btn.setPointerCapture(e.pointerId)
            state.pressed.add(dir)
            btn.classList.add('is-pressed')
        })
        btn.addEventListener('pointerup', release)
        btn.addEventListener('pointercancel', release)
        btn.addEventListener('lostpointercapture', release)
        btn.addEventListener('contextmenu', (e) => e.preventDefault())
    })

    window.addEventListener('resize', () => {
        if (screens.map.classList.contains('is-active')) resizeCanvas()
    })
}

// Demo jugable: en el menú se ve bloqueada; con 10 toques seguidos (sin pausas de más de 2,5 s) se abre y arranca.
// Modo completo: igual, con 15 toques, arranca la partida sin el final de la prueba (ver ENABLE_FULL_MODE, arriba).
const SECRET = { taps: 10, gapMs: 2500, openMs: 700 }
const VIP = { taps: 15 }
const secretCard = (mode, need, keys, openIcon) => (() => {
    let taps = 0
    let lastAt = 0
    let back = null // vuelve a decir "Bloqueada" un rato después del último toque
    return {
        tap(btn) {
            const now = performance.now()
            taps = now - lastAt > SECRET.gapMs ? 1 : taps + 1
            lastAt = now
            btn.classList.remove('secret-tap')
            void btn.offsetWidth // reinicia la sacudida
            btn.classList.add('secret-tap')
            const desc = btn.querySelector('.mode-desc')
            clearTimeout(back)
            if (taps < need) {
                // cada toque con el modo bloqueado: el aviso
                if (desc) desc.textContent = I18n.t(`${keys}.buy`)
                back = setTimeout(() => { if (desc) desc.textContent = I18n.t(`${keys}.desc`) }, SECRET.gapMs)
                return
            }
            taps = 0
            btn.classList.add('secret-open')
            const icon = btn.querySelector('.mode-icon')
            if (icon) icon.textContent = openIcon
            if (desc) desc.textContent = I18n.t(`${keys}.open`)
            sound?.fanfare?.()
            setTimeout(() => {
                btn.classList.remove('secret-open', 'secret-tap')
                if (icon) icon.textContent = '🔒'
                if (desc) desc.textContent = I18n.t(`${keys}.desc`)
                startGame(mode)
            }, SECRET.openMs)
        },
    }
})()
const secretDemo = secretCard('demoplay', SECRET.taps, 'mode.demoplay', '🎮')
const secretFull = secretCard('full', VIP.taps, 'mode.full', '👑')

/** Tarjeta que solo avisa algo al tocarla y después vuelve a su texto. */
const noticeCard = (message) => (() => {
    let back = null
    let base = null
    return {
        tap(btn) {
            const desc = btn.querySelector('.mode-desc')
            btn.classList.remove('secret-tap')
            void btn.offsetWidth // reinicia la sacudida
            btn.classList.add('secret-tap')
            if (desc && back === null) base = desc.textContent
            if (desc) desc.textContent = message()
            clearTimeout(back)
            back = setTimeout(() => { if (desc) desc.textContent = base; back = null }, 4000)
        },
    }
})()
// Comprar juego: cuesta 1000 Titan Coins y el saldo es 0, así que abre la ventana con "Saldo insuficiente".
/** v0.32: true dentro de la app de Android de Google Play (lo marca el script del head de index.html). */
const androidApp = () => Boolean(typeof window !== 'undefined' && window.TITAN_ANDROID)
const buyCard = { tap: () => tcDialog.open('buy') }
// Nueva partida+: se ve en el menú, con candado, para dar ganas; al tocarla recuerda cómo se desbloquea.
const ngLockedCard = noticeCard(() => I18n.t('mode.ng.locked'))

// ================= 4. NIVELES =================
// Por ahora no hay enemigos para subir de nivel: en la arena, los botones − y + de la barra de arriba
// (o ?level=30 en la dirección) saltan entre las etapas de la armadura para probarlas.
const levelSteps = () => (state.demo ? [...DEMO.armor, DEMO.maxLevel] : [...PLAY.armor, PLAY.maxLevel])
function testLevel() {
    if (!adminOn()) return 1 // ?level=N es un truco: solo en el modo admin
    const n = Number(new URLSearchParams(location.search).get('level'))
    return Number.isFinite(n) && n >= 1 ? Combat.clampLevel(Math.floor(n)) : 1
}
function stepLevel(delta) {
    const p = state.player
    if (!p || !adminOn()) return // truco: solo en el modo admin
    const steps = levelSteps()
    const next = delta > 0 ? steps.find((l) => l > p.level) : [...steps].reverse().find((l) => l < p.level)
    if (!next) return
    setPlayerLevel(next, next === 1 ? L('Original armor', 'Armadura original') : demoStageText(next))
}

function setPlayerLevel(level, reason) {
    const gained = level - state.player.level
    if (level !== state.player.level) {
        const p = state.player
        const ratio = p.maxHp ? p.hp / p.maxHp : 1
        Combat.levelUp(p, level)
        // en Play subir de nivel no cura: la barra queda en la misma proporción (solo la comida cura)
        if (state.waves && !p.dead) p.hp = Math.max(1, Math.round(p.maxHp * ratio))
        fitGearHp(p)
        state.xp = 0
    }
    showMapMessage(`Lv ${level} · ${reason}`)
    if (gained > 0) sound?.levelUp()
    queueGearPicks(gained) // en Play, una pieza por cada nivel ganado
}

// ================= FONDO DEL MENÚ =================
// Los mapas del juego (la pradera de New Game y la oscuridad de la demo) se turnan con el mismo círculo y
// destello que el cambio de mapa del juego.
// La cámara pasea despacio por el mapa (redibuja a ~30 cuadros por segundo),
// se detiene con la pestaña oculta y durante la partida, y con "reducir movimiento" queda quieta y cambia con un fundido lento.
const menuBackground = (() => {
    const canvas = $('bg-arena')
    // los mapas que se juegan hoy y un pueblito (Andres: adelanto de los Pueblos que vienen); las arenas viejas por elemento ya no
    // Andres: arranca por el pueblo, después Praderas (mapa 1) y después la oscuridad, y vuelve a empezar
    const order = globalThis.VillageArt ? ['VILLAGE', 'MEADOW', 'DARK'] : ['MEADOW', 'DARK']
    const SHOW_MS = 6000
    const SWITCH_MS = 1200
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    let index = 0
    let since = performance.now()
    let raf = null
    let last = ''
    let bg = canvas?.getContext('2d')

    function resize() {
        if (!canvas) return
        // resolución de la pantalla sin multiplicar por la densidad: el pixel art no la necesita y es más liviano
        canvas.width = Math.max(1, Math.round(window.innerWidth))
        canvas.height = Math.max(1, Math.round(window.innerHeight))
        last = ''
        if (inGame()) paintGame()
    }

    // la arena cubre la pantalla como un object-fit: cover. Los mapas grandes que dan la vuelta (pradera y
    // oscuridad) miden WIDE_K veces el de siempre por lado: se muestra el centro, con el zoom del juego.
    // En el menú la cámara pasea despacio por el mapa (drift de -1 a 1 por eje, una fracción del margen que
    // sobra alrededor del centro). Para que no salte de a un pixel del mapa, la parte entera mueve el recorte
    // y el resto se corre en pantalla.
    function paint(mapId, phase, drift = null) {
        const frames = getArenaFrames(mapId)
        const frame = frames[phase % frames.length]
        const { width, height } = canvas
        // mismo zoom de cámara que el juego; el pueblito se ve a la misma escala que la pradera
        const crop = Terrain.MAPS[mapId]?.wrap ? (Terrain.WIDE_K || 3) * CAMERA_ZOOM : mapId === 'VILLAGE' ? VILLAGE_CROP : 1
        const sw = frame.width / crop
        const sh = frame.height / crop
        const k = Math.max(width / sw, height / sh)
        const w = sw * k
        const h = sh * k
        let sx = (frame.width - sw) / 2
        let sy = (frame.height - sh) / 2
        if (!drift || crop <= 1) {
            bg.drawImage(frame, sx, sy, sw, sh, (width - w) / 2, (height - h) / 2, w, h)
            return { ox: (width - w) / 2, oy: (height - h) / 2, sx, sy, k } // pantalla = o + (mapa - s) * k
        }
        sx += drift.x * Math.min(sx - 1, sw * PAN.x)
        sy += drift.y * Math.min(sy - 1, sh * PAN.y)
        const ix = Math.floor(sx)
        const iy = Math.floor(sy)
        const ox = Math.round((width - w) / 2 - (sx - ix) * k)
        const oy = Math.round((height - h) / 2 - (sy - iy) * k)
        bg.drawImage(frame, ix, iy, sw + 1, sh + 1, ox, oy, w + k, h + k)
        return { ox, oy, sx: ix, sy: iy, k }
    }

    // Andres (v0.27): en el pueblo, los vecinos con bandera alientan a su país, de a uno, con un globito. Las frases
    // quedan en su idioma original en los tres idiomas del juego (así se canta en la tribuna). Van en el canvas del
    // fondo, que está detrás del menú: nunca tapan botones ni textos.
    const CHANT_MS = 2800
    const CHANT_GAP_MS = 700
    const chant = { folk: -1, text: '', from: 0, until: 0, lastFolk: -1, said: {} }
    function uiRects() {
        const rects = []
        const active = Object.values(screens).find((el) => el.classList.contains('is-active'))
        const vw = window.innerWidth * window.innerHeight
        for (const el of [...(active?.querySelectorAll(':scope > *, :scope > * > *') || []), document.querySelector('.rank-card')]) {
            const r = el?.getBoundingClientRect?.()
            if (r && r.width > 0 && r.height > 0 && r.width * r.height < vw * 0.6) rects.push(r)
        }
        return rects
    }
    function pickChant(view, now) {
        const folks = VillageArt.FOLKS
        const { width, height } = canvas
        const rects = uiRects()
        const free = (x, y) => x > 40 && x < width - 40 && y > 70 && y < height - 20 &&
            !rects.some((r) => x > r.left - 20 && x < r.right + 20 && y > r.top - 40 && y < r.bottom + 10)
        const options = []
        folks.forEach((f, n) => {
            if (!f.flag || !VillageArt.CHANTS[f.flag] || n === chant.lastFolk) return
            const x = view.ox + (f.x + 2 - view.sx) * view.k
            const y = view.oy + (f.y - 14 - view.sy) * view.k
            if (x > 0 && x < width && y > 0 && y < height) options.push({ n, ok: free(x, y) })
        })
        const best = options.filter((o) => o.ok)
        const list = best.length ? best : options
        if (!list.length) { chant.folk = -1; chant.until = now + 600; return }
        const n = list[Math.floor(Math.random() * list.length)].n
        const lines = VillageArt.CHANTS[folks[n].flag]
        let i = Math.floor(Math.random() * lines.length)
        if (lines.length > 1 && i === chant.said[folks[n].flag]) i = (i + 1) % lines.length
        chant.said[folks[n].flag] = i
        Object.assign(chant, { folk: n, lastFolk: n, text: lines[i], from: now, until: now + CHANT_MS })
    }
    function drawChant(view, now, still) {
        if (!globalThis.VillageArt?.CHANTS || !view) return
        if (now >= chant.until + CHANT_GAP_MS) pickChant(view, now)
        if (chant.folk < 0 || now >= chant.until) return
        const f = VillageArt.FOLKS[chant.folk]
        const { width } = canvas
        const ax = Math.round(view.ox + (f.x + 2 - view.sx) * view.k)
        const ay = Math.round(view.oy + (f.y - 15 - view.sy) * view.k)
        const px = Math.max(9, Math.min(13, Math.round(width / 115)))
        const pop = still ? 1 : Math.min(1, (now - chant.from) / 140)
        const fade = Math.min(1, (chant.until - now) / 220)
        bg.save()
        bg.globalAlpha = fade
        bg.font = `${px}px "Press Start 2P", "TH Japanese", monospace`
        bg.textAlign = 'center'
        bg.textBaseline = 'middle'
        const tw = Math.ceil(bg.measureText(chant.text).width)
        const bw = Math.round((tw + px * 1.6) * (0.6 + 0.4 * pop))
        const bh = Math.round(px * 2.2)
        const tail = Math.round(px * 0.7)
        let bx = Math.round(ax - bw / 2)
        bx = Math.max(8, Math.min(width - bw - 8, bx))
        const by = Math.max(4, ay - bh - tail)
        const u = Math.max(2, Math.round(px / 6)) // el "pixel" del globito
        bg.fillStyle = '#1b1b24'
        bg.fillRect(bx - u, by, bw + u * 2, bh)
        bg.fillRect(bx, by - u, bw, bh + u * 2)
        bg.fillStyle = '#fffaf0'
        bg.fillRect(bx, by, bw, bh)
        bg.fillStyle = '#e6dcc4'
        bg.fillRect(bx, by + bh - u, bw, u)
        // la colita apunta al vecino, hecha de escalones
        const tx = Math.max(bx + u * 2, Math.min(bx + bw - u * 4, ax - u))
        for (let j = 0; j < 3; j++) {
            const ww = u * (3 - j)
            bg.fillStyle = '#1b1b24'
            bg.fillRect(tx - u, by + bh + j * u, ww + u * 2, u + 1)
            bg.fillStyle = j === 0 ? '#e6dcc4' : '#fffaf0'
            if (ww > 0) bg.fillRect(tx, by + bh + j * u - (j === 0 ? u : 0), ww, u + (j === 0 ? u : 0))
        }
        if (pop >= 1) {
            bg.fillStyle = '#2a2230'
            bg.fillText(chant.text, bx + bw / 2, by + bh / 2 + 1)
        }
        bg.restore()
    }

    // paseo de la cámara: dos ondas por eje, para que no se note la vuelta. PAN es cuánto se aleja del centro
    // (fracción de lo que se ve; el mapa deja hasta ~0,77) y PAN_SPEED, qué tan rápido (1 = el paseo lento del principio).
    const PAN = { x: 0.35, y: 0.25 }
    const PAN_SPEED = 1.6
    function driftAt(now) {
        const t = (now / 1000) * PAN_SPEED
        return {
            x: 0.7 * Math.sin(t * 0.09) + 0.3 * Math.sin(t * 0.037 + 1.3),
            y: 0.7 * Math.sin(t * 0.067 + 0.8) + 0.3 * Math.cos(t * 0.029),
        }
    }

    function frame(now) {
        raf = null
        if (!running()) return
        const still = reduced?.matches
        const t = now - since
        if (t >= SHOW_MS + SWITCH_MS) {
            index = (index + 1) % order.length
            since = now
        }
        const k = (now - since - SHOW_MS) / SWITCH_MS // 0..1 durante el cambio
        const switching = k >= 0 && k < 1
        const phase = still ? 0 : Math.floor(now / ARENA_FRAME_MS)
        // con la cámara paseando se redibuja a ~30 cuadros por segundo; con "reducir movimiento", quieta
        const drift = still ? null : driftAt(now)
        const key = switching || drift ? `s${Math.floor(now / 33)}` : `${index}:${phase}:${chant.folk}:${now < chant.until}`
        if (key !== last) {
            last = key
            const { width, height } = canvas
            bg.imageSmoothingEnabled = false
            const view = paint(order[index], phase, drift)
            if (order[index] === 'VILLAGE' && !switching) drawChant(view, now, still)
            else chant.until = Math.min(chant.until, now)
            if (switching) {
                const next = order[(index + 1) % order.length]
                const ease = 1 - Math.pow(1 - k, 3)
                const rgb = ArenaArt.ACCENT[themeOf(next)] || ArenaArt.ACCENT.NEUTRAL
                if (still) {
                    // reducir movimiento: fundido lento, sin círculo ni destello
                    bg.globalAlpha = k
                    paint(next, 0)
                    bg.globalAlpha = 1
                } else {
                    const r = Math.hypot(width, height) * 0.55 * ease
                    bg.save()
                    bg.beginPath()
                    bg.arc(width / 2, height / 2, r, 0, Math.PI * 2)
                    bg.clip()
                    paint(next, phase, drift)
                    bg.restore()
                    bg.save()
                    bg.lineWidth = Math.max(6, width * 0.008)
                    bg.strokeStyle = `rgba(${rgb}, ${0.9 * (1 - ease * 0.5)})`
                    bg.shadowColor = `rgba(${rgb}, 1)`
                    bg.shadowBlur = 24
                    bg.beginPath()
                    bg.arc(width / 2, height / 2, r, 0, Math.PI * 2)
                    bg.stroke()
                    bg.restore()
                    bg.fillStyle = `rgba(${rgb}, ${0.25 * (1 - ease)})`
                    bg.fillRect(0, 0, width, height)
                }
            }
        }
        raf = requestAnimationFrame(frame)
    }

    // quieto con la pestaña oculta y durante la partida (ahí el fondo casi no se ve)
    const inGame = () => screens.map.classList.contains('is-active')
    const running = () => Boolean(bg) && !document.hidden && !inGame()

    // En la partida, lo que asoma alrededor del mapa (arriba y abajo) es el mismo mapa que se juega
    // (pradera en New Game, oscuridad en la demo), quieto, y no la arena del menú que haya quedado.
    function paintGame() {
        if (!bg || !Terrain.MAPS[state.mapId]) return
        bg.imageSmoothingEnabled = false
        paint(state.mapId, 0)
        last = 'game'
    }

    function refresh() {
        if (bg && inGame()) paintGame()
        if (running() && !raf) {
            since = performance.now() - Math.min(performance.now() - since, SHOW_MS - 1500) // al volver no arranca a mitad de un cambio
            raf = requestAnimationFrame(frame)
        }
    }

    function start() {
        if (!canvas || !bg) return
        resize()
        window.addEventListener('resize', resize)
        document.addEventListener('visibilitychange', refresh)
        refresh()
    }

    return { start, refresh }
})()

// ================= SELECTOR DE NIVELES =================
// Después de Nueva partida. Por ahora solo se juega el nivel 1 (la pradera); los demás quedan bloqueados
// como "Próximamente", de verde a rojo: 2 Bosque, 3 Ruinas del desierto, 4 Volcán, y la oscuridad como nivel
// final (donde juega la demo, con todo al máximo). Esos niveles todavía no tienen juego. Cada tarjeta lleva una miniatura del centro de su mapa.
/**
 * Carrusel con auras para las tarjetas de mapa (Andres: la misma lógica que "Elegí tu clase"). El mapa que se juega
 * va al centro y los que vienen a su derecha; tocar uno lo desliza al centro y lo enfoca. Los bloqueados siguen
 * bloqueados: centrarlos no deja jugar. También flechas y deslizar el dedo. Cada tarjeta tiene un aura propia con
 * el color de su mapa, en un canvas detrás de las tarjetas (nunca pasa por debajo de una tarjeta ni deja bordes
 * rectos). Con movimiento reducido no se desliza y el aura queda quieta.
 */
const MAP_AURA = {
    // Praderas: luz verde suave con luciérnagas
    meadow: { blobs: ['120, 210, 90', '210, 255, 150'], alpha: [0.38, 0.3], add: true, mote: '230, 255, 140', motes: 12, rate: 4.5 },
    // Bosque: niebla verde oscura con chispas claras
    forest: { blobs: ['16, 64, 26', '46, 112, 52'], alpha: [0.85, 0.55], add: false, mote: '150, 255, 160', motes: 7, rate: 2.5 },
    // Ruinas del desierto: polvo de arena
    ruins: { blobs: ['232, 190, 120', '196, 146, 78'], alpha: [0.34, 0.3], add: true, mote: '255, 232, 176', motes: 8, rate: 3 },
    // Volcán: brasas que suben
    volcano: { blobs: ['255, 104, 36', '255, 54, 20'], alpha: [0.4, 0.34], add: true, mote: '255, 206, 90', motes: 14, rate: 6 },
    // Oscuridad: niebla violeta, como el cartel del mapa
    dark: { blobs: ['22, 6, 40', '106, 53, 184'], alpha: [0.92, 0.55], add: false, mote: '196, 150, 255', motes: 7, rate: 2.5 },
}
function cardStage({ screen, box, cardSel, canvas, looks, onPick }) {
    const still = () => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    const PAD = 40 // cuánto sobresale el canvas de las tarjetas (igual que en styles.css)
    const cards = () => [...box.querySelectorAll(cardSel)]
    const aura = { list: [], last: 0, box: null, dpr: 1 }
    let focusIdx = 0
    let swallowClick = false
    let raf = 0
    const active = () => screen.classList.contains('is-active')
    function size() {
        const b = box.getBoundingClientRect?.()
        if (!b || !b.width) return false
        const dpr = Math.min(2, window.devicePixelRatio || 1)
        const w = Math.round((b.width + PAD * 2) * dpr), h = Math.round((b.height + PAD * 2) * dpr)
        if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
        aura.dpr = dpr
        aura.box = b
        return true
    }
    // las manchas nacen en un contorno de esquinas bien redondeadas: en las esquinas salen en diagonal, así el aura
    // no dibuja un rectángulo (Andres: se veían bloques rectangulares)
    function edgePoint(st) {
        const { w, h } = st
        const rc = Math.min(w, h) * 0.22
        const sw = Math.max(0, w - 2 * rc), sh = Math.max(0, h - 2 * rc), arc = Math.PI * rc / 2
        let d = Math.random() * (2 * (sw + sh) + 4 * arc)
        const corner = (cx, cy, a0) => {
            const t = a0 + (d / arc) * (Math.PI / 2)
            return { x: cx + Math.cos(t) * rc, y: cy + Math.sin(t) * rc, nx: Math.cos(t), ny: Math.sin(t) }
        }
        if (d < sw) return { x: rc + d, y: 0, nx: 0, ny: -1 }
        d -= sw
        if (d < arc) return corner(w - rc, rc, -Math.PI / 2)
        d -= arc
        if (d < sh) return { x: w, y: rc + d, nx: 1, ny: 0 }
        d -= sh
        if (d < arc) return corner(w - rc, h - rc, 0)
        d -= arc
        if (d < sw) return { x: w - rc - d, y: h, nx: 0, ny: 1 }
        d -= sw
        if (d < arc) return corner(rc, h - rc, Math.PI / 2)
        d -= arc
        if (d < sh) return { x: 0, y: h - rc - d, nx: -1, ny: 0 }
        d -= sh
        return corner(rc, rc, Math.PI)
    }
    // máscara de cada aura: un óvalo de esquinas redondas y borde difuminado alrededor de la tarjeta; lo que sale de
    // ahí se apaga de a poco, así no quedan bordes rectos ni contra el canvas ni contra la tarjeta de al lado
    const masks = new Map()
    function maskFor(w, h, e, dpr) {
        const key = `${Math.round(w)}x${Math.round(h)}x${Math.round(e)}@${dpr}`
        if (masks.has(key)) return masks.get(key)
        const c = document.createElement('canvas')
        c.width = Math.ceil((w + 2 * e) * dpr); c.height = Math.ceil((h + 2 * e) * dpr)
        const m = c.getContext('2d')
        const grow = e * 0.5, R = Math.min(w, h) * 0.2 + grow
        const off = c.width + 64 // la figura se dibuja afuera: solo su sombra (difuminada) cae en la máscara
        m.shadowColor = '#000'
        m.shadowBlur = e * 0.6 * dpr
        m.shadowOffsetX = off
        m.fillStyle = '#000'
        m.setTransform(dpr, 0, 0, dpr, 0, 0)
        m.beginPath()
        const x = e - grow - off / dpr, y = e - grow
        if (m.roundRect) m.roundRect(x, y, w + 2 * grow, h + 2 * grow, R)
        else m.rect(x, y, w + 2 * grow, h + 2 * grow)
        m.fill()
        if (masks.size > 24) masks.clear()
        masks.set(key, c)
        return c
    }
    const layer = document.createElement('canvas')
    function addPuff(st, age) {
        const p = edgePoint(st)
        const sp = 6 + Math.random() * 10
        st.puffs.push({
            x: p.x + p.nx * Math.random() * 3, y: p.y + p.ny * Math.random() * 3,
            vx: p.nx * sp + (Math.random() - 0.5) * 6, vy: p.ny * sp - 2 - Math.random() * 4,
            r: 14 + Math.random() * 14, life: 2.6 + Math.random() * 1.6, age: age || 0, alt: Math.random() < 0.35,
        })
    }
    function paintOne(g, st, now, dt, W, H) {
        const look = looks[st.kind]
        if (!look) return
        const moving = !still()
        // la tarjeta enfocada tiene el aura completa; las otras, más suave
        const dim = st.el.classList.contains('is-focus') ? 1 : 0.55
        const target = Math.round((st.w + st.h) / 3.4)
        if (!st.puffs.length) for (let i = 0; i < target; i++) addPuff(st, Math.random() * 3)
        if (moving) while (st.puffs.length < target) addPuff(st, 0)
        g.save()
        g.translate(st.x, st.y)
        g.globalCompositeOperation = look.add ? 'lighter' : 'source-over'
        const pulse = moving ? 0.85 + 0.15 * Math.sin(now / 900) : 1
        st.puffs = st.puffs.filter((p) => {
            if (moving) { p.age += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.99 }
            const k = p.age / p.life
            if (k >= 1) return false
            const r = p.r * (0.7 + k * 0.9)
            const ax = st.x + p.x, ay = st.y + p.y
            const room = Math.min(ax, ay, W - ax, H - ay)
            const a = Math.sin(Math.PI * k) * look.alpha[p.alt ? 1 : 0] * pulse * dim * Math.max(0, Math.min(1, room / r))
            const col = look.blobs[p.alt ? 1 : 0]
            const grd = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, r)
            grd.addColorStop(0, `rgba(${col}, ${a})`)
            grd.addColorStop(1, `rgba(${col}, 0)`)
            g.fillStyle = grd
            g.beginPath(); g.arc(p.x, p.y, r, 0, Math.PI * 2); g.fill()
            return true
        })
        if (moving && st.motes.length < look.motes && Math.random() < dt * look.rate) {
            const p = edgePoint(st)
            st.motes.push({ x: p.x + p.nx * 6, y: p.y + p.ny * 6, vx: (Math.random() - 0.5) * 8, vy: -10 - Math.random() * 10, age: 0, life: 1.4 + Math.random() })
        }
        st.motes = st.motes.filter((m) => {
            if (moving) { m.age += dt; m.x += m.vx * dt; m.y += m.vy * dt }
            const k = m.age / m.life
            if (k >= 1) return false
            g.fillStyle = `rgba(${look.mote}, ${Math.sin(Math.PI * k) * 0.9 * dim})`
            g.fillRect(Math.round(m.x) - 1, Math.round(m.y) - 1, 2, 2)
            return true
        })
        g.restore()
    }
    function paint(now) {
        if (!size()) return
        const dt = Math.min(0.05, aura.last ? (now - aura.last) / 1000 : 0)
        aura.last = now
        const g = canvas.getContext('2d')
        g.setTransform(aura.dpr, 0, 0, aura.dpr, 0, 0)
        g.clearRect(0, 0, canvas.width, canvas.height)
        const W = aura.box.width + PAD * 2, H = aura.box.height + PAD * 2
        const list = cards()
        // ninguna aura se dibuja debajo de una tarjeta (las bloqueadas son semitransparentes)
        g.save()
        g.beginPath()
        g.rect(0, 0, W, H)
        const live = []
        list.forEach((el) => {
            const r = el.getBoundingClientRect()
            const x = r.left - aura.box.left + PAD, y = r.top - aura.box.top + PAD
            if (g.roundRect) g.roundRect(x + 1, y + 1, r.width - 2, r.height - 2, 13)
            else g.rect(x, y, r.width, r.height)
            if (!el.dataset.aura || r.width <= 0) return
            let st = aura.list.find((a) => a.el === el)
            if (!st) { st = { el, kind: el.dataset.aura, puffs: [], motes: [] }; aura.list.push(st) }
            st.x = x; st.y = y; st.w = r.width; st.h = r.height
            live.push(st)
        })
        g.clip('evenodd')
        // cada aura se pinta aparte, se recorta con su máscara redonda y recién ahí va al canvas
        if (layer.width !== canvas.width || layer.height !== canvas.height) { layer.width = canvas.width; layer.height = canvas.height }
        const lg = layer.getContext('2d')
        const gap = list.length > 1 ? list[1].getBoundingClientRect().left - list[0].getBoundingClientRect().right : PAD
        const e = Math.max(18, Math.min(PAD, gap > 0 ? gap : PAD))
        live.forEach((st) => {
            lg.setTransform(1, 0, 0, 1, 0, 0)
            lg.globalCompositeOperation = 'source-over'
            lg.clearRect(0, 0, layer.width, layer.height)
            lg.setTransform(aura.dpr, 0, 0, aura.dpr, 0, 0)
            paintOne(lg, st, now, dt, W, H)
            lg.globalCompositeOperation = 'destination-in'
            lg.drawImage(maskFor(st.w, st.h, e, aura.dpr), st.x - e, st.y - e, st.w + 2 * e, st.h + 2 * e)
            lg.globalCompositeOperation = 'source-over'
            g.drawImage(layer, 0, 0, W, H)
        })
        g.restore()
        // el borde del canvas se desvanece del todo antes del límite, sin cortes rectos
        const F = PAD * 0.85
        g.globalCompositeOperation = 'destination-out'
        for (const [x0, y0, x1, y1, rx, ry, rw, rh] of [
            [0, 0, F, 0, 0, 0, F, H], [W, 0, W - F, 0, W - F, 0, F, H],
            [0, 0, 0, F, 0, 0, W, F], [0, H, 0, H - F, 0, H - F, W, F],
        ]) {
            const grd = g.createLinearGradient(x0, y0, x1, y1)
            grd.addColorStop(0, 'rgba(0, 0, 0, 1)')
            grd.addColorStop(1, 'rgba(0, 0, 0, 0)')
            g.fillStyle = grd
            g.fillRect(rx, ry, rw, rh)
        }
        g.globalCompositeOperation = 'source-over'
    }
    function loop() {
        if (raf) return
        const tick = (now) => {
            raf = 0
            if (!active()) { aura.last = 0; return } // fuera de la pantalla: se apaga
            paint(now)
            if (!still()) raf = requestAnimationFrame(tick)
        }
        raf = requestAnimationFrame(tick)
    }
    function focus(i, { keyboard = false } = {}) {
        const list = cards()
        if (!list.length) return
        focusIdx = Math.max(0, Math.min(list.length - 1, i))
        const shift = list[focusIdx].offsetLeft - list[0].offsetLeft // sin contar el desplazamiento actual
        box.style.setProperty('--shift', `${shift}px`)
        list.forEach((el, k) => {
            el.classList.toggle('is-focus', k === focusIdx)
            el.setAttribute('aria-current', k === focusIdx ? 'true' : 'false')
        })
        if (keyboard) list[focusIdx].focus?.({ preventScroll: true })
        loop() // el aura sigue a las tarjetas (también con movimiento reducido)
        if (still()) setTimeout(loop, 30)
    }
    function open() {
        focus(0)
        requestAnimationFrame(loop)
    }
    // primero la trae al centro; ya centrada, si se puede jugar la elige (si está bloqueada, no pasa nada)
    box.addEventListener('click', (e) => {
        if (swallowClick) { e.stopPropagation(); e.preventDefault(); return }
        // no se usa closest(cardSel): con ':scope >' el :scope sería la propia tarjeta y nunca coincide
        const list = cards()
        const i = list.findIndex((c) => c.contains(e.target))
        if (i < 0) return
        const card = list[i]
        if (i !== focusIdx) { e.stopPropagation(); e.preventDefault(); focus(i); return }
        if (card.getAttribute('aria-disabled') === 'true') { e.stopPropagation(); e.preventDefault(); return }
        onPick?.(card)
    }, true)
    document.addEventListener('keydown', (e) => {
        if (!active() || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return
        e.preventDefault()
        focus(focusIdx + (e.key === 'ArrowRight' ? 1 : -1), { keyboard: true })
    })
    let sx = null, sy = 0
    box.addEventListener('pointerdown', (e) => { sx = e.clientX; sy = e.clientY })
    box.addEventListener('pointerup', (e) => {
        if (sx === null) return
        const dx = e.clientX - sx, dy = e.clientY - sy
        sx = null
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.3) {
            focus(focusIdx + (dx < 0 ? 1 : -1))
            swallowClick = true // que el soltar no cuente como toque en una tarjeta
            setTimeout(() => { swallowClick = false }, 0)
        }
    })
    window.addEventListener('resize', () => { if (active()) focus(focusIdx) })
    return { open, focus }
}

const levelSelect = (() => {
    let drawn = false

    function drawThumbs() {
        if (drawn) return
        drawn = true
        document.querySelectorAll('[data-level-thumb]').forEach((canvas) => {
            const mapId = canvas.dataset.levelThumb
            if (!Terrain.MAPS[mapId]) return
            const frame = getArenaFrames(mapId)[0]
            const crop = Terrain.MAPS[mapId].wrap ? (Terrain.WIDE_K || 3) : 1
            const sw = frame.width / crop
            const sh = frame.height / crop
            canvas.width = Math.round(sw)
            canvas.height = Math.round(sh)
            const g = canvas.getContext('2d')
            g.imageSmoothingEnabled = false
            g.drawImage(frame, (frame.width - sw) / 2, (frame.height - sh) / 2, sw, sh, 0, 0, canvas.width, canvas.height)
        })
    }

    let stage = null // carrusel con auras (cardStage)
    function open() {
        showScreen('level')
        try { stage?.open() } catch (_) { /* el carrusel es un adorno: si falla, las tarjetas siguen andando */ }
        screens.level?.querySelector('[data-level-start]')?.focus?.({ preventScroll: true })
        requestAnimationFrame(drawThumbs) // primero se ve la pantalla; las miniaturas, un instante después
    }

    function back() {
        runSelect.open() // vuelve a partida nueva / Nueva partida+
    }

    function setup() {
        if (!screens.level) return
        screens.level.querySelectorAll('[data-level-start]').forEach((btn) => btn.addEventListener('click', () => startGame('single')))
        screens.level.querySelector('[data-level-back]')?.addEventListener('click', back)
        const box = screens.level.querySelector('.levels.maps')
        const canvas = screens.level.querySelector('[data-map-aura]')
        try {
            if (box && canvas) stage = cardStage({ screen: screens.level, box, cardSel: ':scope > .level-card', canvas, looks: MAP_AURA })
        } catch (_) { stage = null }
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && screens.level.classList.contains('is-active')) {
                e.preventDefault()
                back()
            }
        })
    }

    return { open, setup }
})()

// Después de Nueva partida (Andres v0.27): partida nueva o Nueva partida+ (con candado hasta que se desbloquee;
// tocarla recuerda cómo). Partida nueva sigue al selector de niveles; la clase ya no se elige acá.
const runSelect = (() => {
    function open() {
        if (!screens.run) return levelSelect.open()
        updateNgCard()
        showScreen('run')
        screens.run.querySelector('[data-run="single"]')?.focus?.({ preventScroll: true })
    }
    function back() {
        showScreen('mode')
        document.querySelector('[data-mode="single"]')?.focus?.()
    }
    function setup() {
        if (!screens.run) return
        screens.run.querySelector('[data-run="single"]')?.addEventListener('click', () => levelSelect.open())
        screens.run.querySelector('[data-run-back]')?.addEventListener('click', back)
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && screens.run.classList.contains('is-active')) {
                e.preventDefault()
                back()
            }
        })
    }
    return { open, setup }
})()

// Selector de clase (la primera vez y desde el botón debajo de tu personaje): por ahora solo el caballero; el hechicero y el
// nigromante se ven bloqueados como Próximamente, con una silueta dibujada acá (sin assets nuevos).
// Pantalla de pericia del AFK: una tarjeta por rango; los bloqueados muestran el master level que piden.
const afkSelect = (() => {
    function draw() {
        const box = screens.afk.querySelector('[data-afk-ranks]')
        box.replaceChildren(...AFK_RANKS.map((r) => {
            const open = master.lv >= r.ml
            const btn = document.createElement('button')
            btn.type = 'button'
            btn.className = `level-card afk-rank${open ? '' : ' is-locked'}${r.id === afkRankChoice ? ' is-current' : ''}`
            btn.dataset.afkRank = r.id
            if (!open) { btn.disabled = true; btn.setAttribute('aria-disabled', 'true') }
            const add = (cls, text) => btn.appendChild(Object.assign(document.createElement('span'), { className: cls, textContent: text }))
            add('afk-rank-icon', r.icon)
            add('level-name', r.name)
            add('level-desc', r.desc)
            if (!open) add('level-soon', L(`🔒 Master level ${r.ml}`, `🔒 Master level ${r.ml}`, `🔒 Master Lv.${r.ml}`))
            return btn
        }))
    }
    function open() {
        draw()
        showScreen('afk')
        ;(screens.afk.querySelector('.afk-rank.is-current:not([disabled])') || screens.afk.querySelector('.afk-rank:not([disabled])'))?.focus?.()
    }
    function back() {
        showScreen('mode')
        document.querySelector('[data-mode="afk"]')?.focus?.()
    }
    function setup() {
        if (!screens.afk) return
        screens.afk.addEventListener('click', (e) => {
            const btn = e.target.closest?.('[data-afk-rank]')
            if (!btn || btn.disabled) return
            afkRankChoice = btn.dataset.afkRank
            try { localStorage.setItem(AFK_RANK_KEY, afkRankChoice) } catch (err) { /* sin guardar */ }
            startGame('afk')
        })
        screens.afk.querySelector('[data-afk-back]')?.addEventListener('click', back)
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && screens.afk.classList.contains('is-active')) {
                e.preventDefault()
                back()
            }
        })
    }
    return { open, setup }
})()

const classSelect = (() => {
    const still = () => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    // Paladín animado (Andres: que no sea estático): respira en guardia y cada tanto tira un espadazo
    const knightImgs = new Map() // canvas -> imagen de la armadura puesta
    function drawKnight(canvas) {
        const img = new Image()
        img.onload = () => {
            canvas.width = SHEET.frameH * 1.4
            canvas.height = SHEET.frameH
            knightImgs.set(canvas, img)
            paintKnight(canvas, img, performance.now())
            loop()
        }
        img.src = sheetOf(equippedArmor().stage) // la armadura que tenés puesta en el Inventario
    }
    const SWING_EVERY = 3200 // ms entre espadazos
    function paintKnight(canvas, img, now) {
        const fw = SHEET.frameW, fh = SHEET.frameH, n = SHEET.frames
        const g = canvas.getContext('2d')
        g.imageSmoothingEnabled = false
        g.clearRect(0, 0, canvas.width, canvas.height)
        let anim = SHEET.anims.idle, frame = 0
        if (!still()) {
            const t = now % SWING_EVERY
            const swingMs = SHEET.anims.melee.ms * n
            if (t < swingMs) { anim = SHEET.anims.melee; frame = Math.floor(t / anim.ms) }
            else frame = Math.floor(now / anim.ms) % n
        }
        const row = anim.row * 8 + 2 // mirando hacia abajo
        g.drawImage(img, Math.min(frame, n - 1) * fw, row * fh, fw, fh, (canvas.width - fw) / 2, 0, fw, fh)
    }
    // Auras propias alrededor de las tarjetas, en un canvas detrás de ellas: manchas que nacen en el borde de la
    // tarjeta, se alejan y se desvanecen, con chispitas. Nigromante: esencia oscura (negro y violeta, chispas verdes
    // como las del libro). Paladín (Andres: igual pero de luz): luz dorada y blanca cálida, chispas doradas.
    // Con movimiento reducido quedan quietas.
    const AURA = {
        dark: { blobs: ['10, 2, 16', '58, 18, 84'], alpha: [0.92, 0.6], mote: '120, 230, 140', add: false, ring: '10, 0, 18' },
        light: { blobs: ['255, 214, 120', '255, 246, 214'], alpha: [0.42, 0.34], mote: '255, 226, 140', add: true, ring: '255, 214, 120' },
    }
    const aura = { canvas: null, list: [], last: 0 }
    const PAD = 40 // cuánto sobresale el canvas de las tarjetas (igual que en styles.css)
    function auraSize() {
        const c = aura.canvas
        const box = c.parentElement.getBoundingClientRect?.()
        if (!box || !box.width) return false
        const dpr = Math.min(2, window.devicePixelRatio || 1)
        const w = Math.round((box.width + PAD * 2) * dpr), h = Math.round((box.height + PAD * 2) * dpr)
        if (c.width !== w || c.height !== h) { c.width = w; c.height = h }
        aura.dpr = dpr
        aura.box = box
        return true
    }
    function auraCards() {
        // cada tarjeta con data-aura, con su rectángulo relativo al canvas
        const out = []
        aura.canvas.parentElement.querySelectorAll('[data-aura]').forEach((el) => {
            const r = el.getBoundingClientRect()
            let st = aura.list.find((a) => a.el === el)
            if (!st) { st = { el, kind: el.dataset.aura, puffs: [], motes: [] }; aura.list.push(st) }
            st.x = r.left - aura.box.left + PAD; st.y = r.top - aura.box.top + PAD; st.w = r.width; st.h = r.height
            if (st.w > 0) out.push(st)
        })
        return out
    }
    function edgePoint(st) {
        const { w, h } = st, per = 2 * (w + h)
        let d = Math.random() * per
        if (d < w) return { x: d, y: 0, nx: 0, ny: -1 }
        d -= w
        if (d < h) return { x: w, y: d, nx: 1, ny: 0 }
        d -= h
        if (d < w) return { x: w - d, y: h, nx: 0, ny: 1 }
        d -= w
        return { x: 0, y: h - d, nx: -1, ny: 0 }
    }
    function addPuff(st, age) {
        const p = edgePoint(st)
        const sp = 6 + Math.random() * 10
        st.puffs.push({
            x: p.x + p.nx * Math.random() * 3, y: p.y + p.ny * Math.random() * 3, // pegada al borde
            vx: p.nx * sp + (Math.random() - 0.5) * 6, vy: p.ny * sp - 2 - Math.random() * 4, // sube un poco
            r: 14 + Math.random() * 14, life: 2.6 + Math.random() * 1.6, age: age || 0,
            alt: Math.random() < 0.35,
        })
    }
    function paintAura(g, st, now, dt) {
        const look = AURA[st.kind] || AURA.dark
        const moving = !still()
        const target = Math.round((st.w + st.h) / 3.4)
        if (!st.puffs.length) for (let i = 0; i < target; i++) addPuff(st, Math.random() * 3)
        if (moving) while (st.puffs.length < target) addPuff(st, 0)
        g.save()
        g.translate(st.x, st.y)
        g.globalCompositeOperation = look.add ? 'lighter' : 'source-over'
        // sin marcos rectos (Andres: se notaban rectángulos): solo manchas redondas que nacen pegadas al borde;
        // el pulso lento cambia un poco su intensidad
        const pulse = moving ? 0.85 + 0.15 * Math.sin(now / 900) : 1
        const W = aura.box.width + PAD * 2, H = aura.box.height + PAD * 2
        st.puffs = st.puffs.filter((p) => {
            if (moving) { p.age += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.99 }
            const k = p.age / p.life
            if (k >= 1) return false
            const r = p.r * (0.7 + k * 0.9)
            // cerca del borde del canvas se desvanece para que no se vea un corte recto
            const ax = st.x + p.x, ay = st.y + p.y
            const room = Math.min(ax, ay, W - ax, H - ay)
            const a = Math.sin(Math.PI * k) * look.alpha[p.alt ? 1 : 0] * pulse * Math.max(0, Math.min(1, room / r))
            const col = look.blobs[p.alt ? 1 : 0]
            const grd = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, r)
            grd.addColorStop(0, `rgba(${col}, ${a})`)
            grd.addColorStop(1, `rgba(${col}, 0)`)
            g.fillStyle = grd
            g.beginPath(); g.arc(p.x, p.y, r, 0, Math.PI * 2); g.fill()
            return true
        })
        // chispitas que suben
        const maxMotes = st.kind === 'light' ? 10 : 6
        if (moving && st.motes.length < maxMotes && Math.random() < dt * (st.kind === 'light' ? 4 : 2.5)) {
            const p = edgePoint(st)
            st.motes.push({ x: p.x + p.nx * 6, y: p.y + p.ny * 6, vy: -10 - Math.random() * 10, age: 0, life: 1.4 + Math.random() })
        }
        st.motes = st.motes.filter((m) => {
            if (moving) { m.age += dt; m.y += m.vy * dt }
            const k = m.age / m.life
            if (k >= 1) return false
            g.fillStyle = `rgba(${look.mote}, ${Math.sin(Math.PI * k) * 0.9})`
            g.fillRect(Math.round(m.x) - 1, Math.round(m.y) - 1, 2, 2)
            return true
        })
        g.restore()
    }
    function paintAuras(now) {
        const c = aura.canvas
        if (!c || !auraSize()) return
        const dt = Math.min(0.05, aura.last ? (now - aura.last) / 1000 : 0)
        aura.last = now
        const g = c.getContext('2d')
        g.setTransform(aura.dpr, 0, 0, aura.dpr, 0, 0)
        g.clearRect(0, 0, c.width, c.height)
        const W = aura.box.width + PAD * 2, H = aura.box.height + PAD * 2
        // ninguna aura se dibuja debajo de una tarjeta (Andres: el humo pasaba sobre la del Paladín y se veía a
        // través de las tarjetas bloqueadas, que son semitransparentes)
        g.save()
        g.beginPath()
        g.rect(0, 0, W, H)
        aura.canvas.parentElement.querySelectorAll('.class-card').forEach((el) => {
            const r = el.getBoundingClientRect()
            const x = r.left - aura.box.left + PAD, y = r.top - aura.box.top + PAD
            if (g.roundRect) g.roundRect(x + 1, y + 1, r.width - 2, r.height - 2, 13) // las esquinas redondeadas de la tarjeta
            else g.rect(x, y, r.width, r.height)
        })
        g.clip('evenodd')
        auraCards().forEach((st) => paintAura(g, st, now, dt))
        g.restore()
        // borde del canvas: se desvanece del todo antes del límite, sin cortes rectos (Andres)
        const F = PAD * 0.85
        g.globalCompositeOperation = 'destination-out'
        for (const [x0, y0, x1, y1, rx, ry, rw, rh] of [
            [0, 0, F, 0, 0, 0, F, H], [W, 0, W - F, 0, W - F, 0, F, H],
            [0, 0, 0, F, 0, 0, W, F], [0, H, 0, H - F, 0, H - F, W, F],
        ]) {
            const grd = g.createLinearGradient(x0, y0, x1, y1)
            grd.addColorStop(0, 'rgba(0, 0, 0, 1)')
            grd.addColorStop(1, 'rgba(0, 0, 0, 0)')
            g.fillStyle = grd
            g.fillRect(rx, ry, rw, rh)
        }
        g.globalCompositeOperation = 'source-over'
    }
    let raf = 0
    function loop() {
        if (raf) return
        const tick = (now) => {
            raf = 0
            if (!screens.cls || !screens.cls.classList.contains('is-active')) { aura.last = 0; return } // fuera de la pantalla: se apaga
            knightImgs.forEach((img, canvas) => paintKnight(canvas, img, now))
            paintAuras(now)
            if (!still()) raf = requestAnimationFrame(tick)
        }
        raf = requestAnimationFrame(tick)
    }
    /** Dibujos propios de las clases bloqueadas: grimorio grande con calavera y una daga (nigromante), o un signo de
     *  pregunta (la tercera clase, que todavía no se dice cuál es). Se dibujan al doble para que queden nítidos. */
    function drawSilhouette(canvas, kind) {
        canvas.width = 218
        canvas.height = 156
        const g = canvas.getContext('2d')
        g.scale(2, 2) // dibujo en una grilla de 109 x 78
        g.lineJoin = 'round'
        g.lineCap = 'round'
        const glowDot = (x, y, r, rgb, a = 0.9) => {
            const gr = g.createRadialGradient(x, y, 0, x, y, r)
            gr.addColorStop(0, `rgba(${rgb}, ${a})`)
            gr.addColorStop(1, `rgba(${rgb}, 0)`)
            g.fillStyle = gr
            g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill()
        }
        if (kind === 'mystery') {
            // clase misteriosa (Andres: signo de pregunta, sin decir cuál es): un ? grande en pixel art que brilla
            glowDot(54, 40, 34, '255, 196, 77', 0.22)
            const Q = ['.####.', '##..##', '....##', '...##.', '..##..', '..##..', '......', '..##..']
            const px = 7, ox = 54 - (Q[0].length * px) / 2, oy = 40 - (Q.length * px) / 2
            for (const [dx, col] of [[2, '#5a2a0a'], [0, '#ffc44d']]) { // sombra y relleno
                g.fillStyle = col
                Q.forEach((row, r) => [...row].forEach((c, k) => { if (c === '#') g.fillRect(ox + k * px + dx, oy + r * px + dx, px, px) }))
            }
            g.fillStyle = '#ffe9a8' // brillo arriba de cada bloque
            Q.forEach((row, r) => [...row].forEach((c, k) => { if (c === '#') g.fillRect(ox + k * px, oy + r * px, px, 1.5) }))
            g.fillStyle = 'rgba(255, 233, 168, 0.8)' // chispitas
            for (const [x, y] of [[22, 16], [88, 22], [84, 62], [26, 60]]) { g.fillRect(x - 0.5, y - 2, 1, 4); g.fillRect(x - 2, y - 0.5, 4, 1) }
        } else {
            // Nigromante (Andres: el libro es lo más importante de la clase, con una daga): grimorio grande y trabajado,
            // con calavera de ojos verdes, runas en el borde, broche, cinta y humo verde; la daga cruzada adelante
            glowDot(42, 42, 38, '120, 230, 140', 0.22)
            // humo verde que sube del libro
            g.strokeStyle = 'rgba(120, 230, 140, .5)'; g.lineWidth = 1.5
            for (const x of [26, 44, 60]) { g.beginPath(); g.moveTo(x, 12); g.bezierCurveTo(x - 6, 6, x + 5, 2, x - 1, -4); g.stroke() }
            // cantos de las hojas (abajo y a la derecha) con rayitas
            g.fillStyle = '#d9cfb4'; g.fillRect(19, 16, 50, 58)
            g.strokeStyle = 'rgba(120, 100, 70, .5)'; g.lineWidth = 0.6
            for (let i = 0; i < 6; i++) { g.beginPath(); g.moveTo(66 + (i % 2), 19 + i * 9); g.lineTo(66 + (i % 2), 24 + i * 9); g.stroke() }
            // tapa de cuero oscuro con lomo
            g.fillStyle = '#2b1a22'
            g.beginPath(); g.roundRect ? g.roundRect(12, 12, 54, 60, 3) : g.rect(12, 12, 54, 60); g.fill()
            g.fillStyle = '#1d1117'; g.fillRect(12, 12, 7, 60) // lomo
            g.fillStyle = '#4a3a2e'; for (const y of [20, 42, 64]) g.fillRect(12, y, 7, 2.5) // nervios del lomo
            // marco grabado con runas
            g.strokeStyle = '#6b5a4a'; g.lineWidth = 1.5
            g.strokeRect(23, 17, 38, 50)
            g.strokeStyle = 'rgba(120, 230, 140, .55)'; g.lineWidth = 1
            for (let i = 0; i < 5; i++) { // runitas arriba y abajo
                const x = 27 + i * 7
                g.beginPath(); g.moveTo(x, 20); g.lineTo(x + 2, 23); g.lineTo(x + 4, 20); g.stroke()
                g.beginPath(); g.moveTo(x, 64); g.lineTo(x + 2, 61); g.lineTo(x + 4, 64); g.stroke()
            }
            // esquineros de metal
            g.fillStyle = '#8c7a5a'
            for (const [x, y, sx, sy] of [[19, 12, 1, 1], [66, 12, -1, 1], [19, 72, 1, -1], [66, 72, -1, -1]]) {
                g.beginPath(); g.moveTo(x, y); g.lineTo(x + 9 * sx, y); g.lineTo(x, y + 9 * sy); g.closePath(); g.fill()
            }
            // broche y correa
            g.fillStyle = '#3a2a22'; g.fillRect(64, 36, 8, 12)
            g.fillStyle = '#c9a24a'; g.fillRect(68, 39, 4, 6)
            glowDot(70, 42, 4, '120, 230, 140', 0.9)
            // cinta de marcapáginas que cuelga
            g.fillStyle = '#7a1d2a'
            g.beginPath(); g.moveTo(52, 72); g.lineTo(56, 72); g.lineTo(56, 78); g.lineTo(54, 76); g.lineTo(52, 78); g.closePath(); g.fill()
            // calavera en la tapa
            glowDot(42, 40, 17, '120, 230, 140', 0.55)
            g.fillStyle = '#e8e2cf'
            g.beginPath(); g.arc(42, 38, 10, 0, Math.PI * 2); g.fill()
            g.fillRect(36, 44, 12, 7)
            g.fillStyle = '#1a1014'
            g.beginPath(); g.arc(38.2, 38, 2.9, 0, Math.PI * 2); g.arc(45.8, 38, 2.9, 0, Math.PI * 2); g.fill()
            g.fillStyle = '#78e68c'; g.fillRect(37.2, 37, 2, 2); g.fillRect(44.8, 37, 2, 2) // ojos verdes
            g.fillStyle = '#1a1014'
            g.beginPath(); g.moveTo(42, 42); g.lineTo(40.2, 45.5); g.lineTo(43.8, 45.5); g.closePath(); g.fill()
            for (let i = 0; i < 5; i++) g.fillRect(36.8 + i * 2.5, 48, 1, 3) // dientes
            g.strokeStyle = 'rgba(26, 16, 20, .6)'; g.lineWidth = 0.8 // grieta
            g.beginPath(); g.moveTo(44, 29); g.lineTo(46, 32); g.lineTo(45, 34); g.stroke()
            // puñal cruzado adelante del libro
            g.save()
            g.translate(76, 52)
            g.rotate(-0.85)
            g.fillStyle = '#cfd8e0'; g.strokeStyle = '#5b6772'; g.lineWidth = 1 // hoja ritual con la punta doblada (Andres)
            g.beginPath(); g.moveTo(0, -4); g.lineTo(24, -3.5); g.quadraticCurveTo(34, -3.5, 40, -11)
            g.quadraticCurveTo(37, -2, 26, 3.5); g.lineTo(0, 4); g.closePath(); g.fill(); g.stroke()
            g.strokeStyle = 'rgba(255,255,255,.7)'; g.beginPath(); g.moveTo(3, -1.5); g.lineTo(24, -1.2); g.quadraticCurveTo(31, -1.5, 36, -6); g.stroke() // filo
            g.strokeStyle = 'rgba(120, 230, 140, .6)'; g.lineWidth = 0.8 // runa grabada en la hoja
            g.beginPath(); g.moveTo(8, 1.5); g.lineTo(10, -1); g.lineTo(12, 1.5); g.moveTo(15, 1.5); g.lineTo(17, -1); g.lineTo(19, 1.5); g.stroke()
            g.fillStyle = '#3a4a2e'; g.fillRect(-3, -9, 4, 18) // guarda
            g.fillStyle = '#78e68c'; g.fillRect(-2.5, -10, 3, 3); g.fillRect(-2.5, 7, 3, 3)
            g.fillStyle = '#3b2412'; g.fillRect(-17, -3, 14, 6) // mango
            g.strokeStyle = '#6b4a2a'; g.lineWidth = 1
            for (let i = 0; i < 4; i++) { g.beginPath(); g.moveTo(-15 + i * 3.4, -3); g.lineTo(-13 + i * 3.4, 3); g.stroke() }
            glowDot(-20, 0, 6, '120, 230, 140', 0.9) // pomo con gema verde
            g.fillStyle = '#5fd27a'; g.beginPath(); g.arc(-20, 0, 3.2, 0, Math.PI * 2); g.fill()
            g.restore()
        }
    }
    let drawn = false
    /** Otra armadura: si la miniatura del caballero ya estaba dibujada, se redibuja con la nueva. */
    function redrawKnight() {
        if (!drawn) return
        document.querySelectorAll('[data-class-thumb="knight"]').forEach(drawKnight)
    }
    function drawThumbs() {
        if (drawn) return
        drawn = true
        document.querySelectorAll('[data-class-thumb]').forEach((canvas) => {
            if (canvas.dataset.classThumb === 'knight') drawKnight(canvas)
            else drawSilhouette(canvas, canvas.dataset.classThumb)
        })
        aura.canvas = document.querySelector('[data-class-aura]')
    }
    // Carrusel (Andres): tocar el Nigromante o "???" desliza esa tarjeta al centro; siguen bloqueadas (no se puede
    // jugar con ellas). Tocar el Paladín cuando no está al centro lo vuelve a centrar; al centro, elige la clase.
    // También flechas del teclado y deslizar el dedo.
    let focusIdx = 0
    let swallowClick = false
    const cards = () => [...(screens.cls?.querySelectorAll('.classes > .class-card') || [])]
    function focusCard(i, { keyboard = false } = {}) {
        const list = cards()
        if (!list.length) return
        focusIdx = Math.max(0, Math.min(list.length - 1, i))
        const box = screens.cls.querySelector('.classes')
        const shift = list[focusIdx].offsetLeft - list[0].offsetLeft // sin contar el desplazamiento actual
        box.style.setProperty('--shift', `${shift}px`)
        list.forEach((el, k) => {
            el.classList.toggle('is-focus', k === focusIdx)
            el.setAttribute('aria-current', k === focusIdx ? 'true' : 'false')
        })
        if (keyboard) list[focusIdx].focus?.({ preventScroll: true })
        loop() // las auras siguen a las tarjetas (también con movimiento reducido)
        if (still()) setTimeout(loop, 30)
    }
    function open() {
        if (!screens.cls) return
        showScreen('cls')
        focusCard(0)
        screens.cls.querySelector('[data-class-start]')?.focus?.({ preventScroll: true })
        requestAnimationFrame(() => { drawThumbs(); loop() })
    }
    function back() {
        showScreen('mode')
        document.querySelector('[data-class-change]')?.focus?.()
    }
    function setup() {
        document.querySelectorAll('[data-class-change]').forEach((btn) => btn.addEventListener('click', open))
        refreshButton()
        if (!screens.cls) return
        screens.cls.querySelectorAll('.classes > .class-card').forEach((card, i) => card.addEventListener('click', (e) => {
            if (i !== focusIdx) { e.preventDefault(); focusCard(i); return } // primero la trae al centro
            if (card.hasAttribute('data-class-start')) { playerClass.set('paladin'); refreshButton(); back() } // solo el Paladín se puede jugar; vuelve al lobby
        }))
        screens.cls.querySelector('[data-class-back]')?.addEventListener('click', back)
        document.addEventListener('keydown', (e) => {
            if (!screens.cls.classList.contains('is-active')) return
            if (e.key === 'Escape') {
                e.preventDefault()
                back()
            } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                e.preventDefault()
                focusCard(focusIdx + (e.key === 'ArrowRight' ? 1 : -1), { keyboard: true })
            }
        })
        // deslizar con el dedo (o arrastrar con el mouse) hacia un lado
        const box = screens.cls.querySelector('.classes')
        let sx = null, sy = 0
        box?.addEventListener('pointerdown', (e) => { sx = e.clientX; sy = e.clientY })
        box?.addEventListener('pointerup', (e) => {
            if (sx === null) return
            const dx = e.clientX - sx, dy = e.clientY - sy
            sx = null
            if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.3) {
                focusCard(focusIdx + (dx < 0 ? 1 : -1))
                swallowClick = true // que el soltar no cuente como toque en una tarjeta
                setTimeout(() => { swallowClick = false }, 0)
            }
        })
        box?.addEventListener('click', (e) => { if (swallowClick) { e.stopPropagation(); e.preventDefault() } }, true)
        window.addEventListener('resize', () => { if (screens.cls.classList.contains('is-active')) focusCard(focusIdx) })
    }
    /** El botón debajo de tu personaje en el lobby: tu clase guardada; tocarlo abre esta pantalla para cambiarla. */
    function refreshButton() {
        const name = I18n.t(`class.${CLASS_THUMB[playerClass.id] || 'knight'}.name`)
        document.querySelectorAll('[data-class-change]').forEach((btn) => {
            btn.textContent = `${name} 🔄` // la letra pixel no tiene ▾
            btn.setAttribute('aria-label', `${I18n.t('class.change')}: ${name.replace(/^\S+\s/u, '')}`)
            btn.title = I18n.t('class.change')
        })
    }
    return { open, setup, redrawKnight, refreshButton }
})()
// clase guardada -> nombre de su tarjeta en la pantalla de clases (data-class-thumb / class.<x>.name)
const CLASS_THUMB = { paladin: 'knight' }

// ================= CABALLERO DEL MENÚ =================
// En la pantalla de inicio (Andres v0.27): tu personaje con el set que tenés puesto en el Inventario y tu clase
// guardada. Alas y vuelo solo si tenés puestas las Wings of Paladin. Sin aura: en la partida tampoco la tiene.
const HERO_ARMOR = () => equippedArmor()
// mismo corte que el CSS: desde ahí el paladín va a la izquierda con su nickname encima
const WIDE_HERO = window.matchMedia?.('(min-width: 1600px) and (min-height: 600px)')
const NICK_CROWN = [[0, 0], [4, 0], [8, 0], [0, 1], [3, 1], [4, 1], [5, 1], [8, 1], [0, 2], [1, 2], [3, 2], [4, 2], [5, 2], [7, 2], [8, 2]]

const heroKnight = (() => {
    const canvas = dom.hero
    const c = canvas?.getContext('2d')
    let img = new Image()
    img.src = sheetOf(HERO_ARMOR().stage)
    let raf = null
    let still = false
    const row = SHEET.anims.idle.row * 8 + 2 // quieto, mirando hacia abajo (S)
    function paint(now) {
        const W = canvas.clientWidth || 260
        const H = canvas.clientHeight || 240
        if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H }
        c.clearRect(0, 0, W, H)
        // con las alas completas el dibujo mide unos 2,2 d de ancho y 1,8 d de alto (de la punta del ala a los pies)
        const d = Math.min(H * 0.46, W * 0.4) // un poco más chico: volando sube
        const h = d * SHEET.hK // alto del cuadro del sprite
        const cx = W / 2
        // Andres: la corona con el master level va debajo de los pies, así que el caballero sube un poco para dejarle lugar
        const showMl = H >= 90
        const mlH = showMl ? mlBadgeSize(d).h : 0
        const feet = showMl ? H - mlH - d * 0.07 - 6 : H * 0.96
        // con las alas puestas vuela sobre su sombra; sin alas, parado en el piso con su sombra
        const wings = wingsOn()
        const lift = wings ? d * (FLIGHT.lift + FLIGHT.bob * Math.sin((now / 1000) * Math.PI * 2 * FLIGHT.hz)) : 0
        if (!wings) {
            c.fillStyle = 'rgba(0,0,0,.32)'
            c.beginPath()
            c.ellipse(cx, feet, d * 0.24, d * 0.06, 0, 0, Math.PI * 2)
            c.fill()
        }
        if (wings) {
            c.fillStyle = 'rgba(0,0,0,.28)'
            c.beginPath()
            c.ellipse(cx, feet, d * 0.3, d * 0.07, 0, 0, Math.PI * 2)
            c.fill()
            drawWings(c, cx, feet - lift - d * 1.35 * 0.43, d, lookWingsMax(), now / 1000)
        }
        if (img.complete && img.naturalWidth) {
            const n = Math.floor(now / SHEET.anims.idle.ms) % SHEET.frames
            const w = h * (SHEET.frameW / SHEET.frameH)
            c.imageSmoothingEnabled = false
            c.filter = knightGlow(HERO_ARMOR().stage) || 'none'
            c.drawImage(img, n * SHEET.frameW, row * SHEET.frameH, SHEET.frameW, SHEET.frameH, cx - w / 2, feet - lift - h * SHEET.feet, w, h)
            c.filter = 'none'
        }
        // Andres: arriba de la cabeza solo el nickname (sube y baja con él); la corona y el master level, quietos
        // debajo de los pies, junto a la sombra
        if (NICK && d >= 45) nickTag(cx, feet - lift - d * (wings ? 1.2 : 0.9), d) // sin alas, más cerca de la cabeza
        if (showMl) mlBadge(cx, Math.round(feet + d * 0.07 + 4), d, W)
    }
    function mlBadgeSize(d) {
        // Andres: más grande (1,6 veces lo de antes)
        const fs2 = Math.round(Math.max(14, Math.min(22, d * 0.104)))
        const k = Math.max(3, Math.round(fs2 / 5))
        return { fs2, k, h: 9 * k }
    }
    function nickTag(cx, y, d) {
        const fs = Math.round(Math.max(10, Math.min(15, d * 0.07)))
        c.save()
        c.textAlign = 'center'
        c.textBaseline = 'alphabetic'
        c.lineJoin = 'round'
        c.font = `${fs}px "Press Start 2P", "TH Japanese", ui-monospace, monospace`
        c.lineWidth = Math.max(3, fs * 0.38)
        c.strokeStyle = 'rgba(12, 4, 8, 0.9)'
        c.fillStyle = '#fff6e0'
        c.strokeText(NICK, cx, y)
        c.fillText(NICK, cx, y)
        c.restore()
    }
    /** Corona en pixel art (la misma que tenía el botón) con el master level, en una cajita oscura. */
    function mlBadge(cx, top, d, W = Infinity) {
        const { k, h } = mlBadgeSize(d)
        let { fs2 } = mlBadgeSize(d)
        // Andres: que diga "Master Lv.7" (igual en los dos idiomas), no solo el número
        const ml = `Master Lv.${master.lv}`
        c.save()
        c.textBaseline = 'alphabetic'
        c.lineJoin = 'round'
        const cw = 9 * k
        const padX = 2 * k
        const font = () => { c.font = `${fs2}px "Press Start 2P", "TH Japanese", ui-monospace, monospace` }
        font()
        let tw = c.measureText(ml).width
        // con Master Lv.1000 o en un celular angosto, la letra achica para que la cajita entre entera
        const room = W - 8 - (padX * 2 + cw + Math.round(fs2 * 0.5))
        if (tw > room && room > 0) { fs2 = Math.max(7, Math.floor(fs2 * room / tw)); font(); tw = c.measureText(ml).width }
        const gap = Math.round(fs2 * 0.5)
        const boxW = Math.round(padX + cw + gap + tw + padX)
        const x0 = Math.round(cx - boxW / 2)
        c.fillStyle = 'rgba(12, 4, 8, 0.82)'
        c.fillRect(x0, top, boxW, h)
        c.strokeStyle = 'rgba(255, 196, 77, 0.55)'
        c.lineWidth = Math.max(1, Math.round(k / 2))
        c.strokeRect(x0 + 0.5, top + 0.5, boxW - 1, h - 1)
        const cx0 = x0 + padX
        const cy0 = top + k
        const px = (x, yy, ww, hh, col) => { c.fillStyle = col; c.fillRect(cx0 + x * k, cy0 + yy * k, ww * k, hh * k) }
        NICK_CROWN.forEach(([x, yy]) => px(x, yy, 1, 1, '#ffc44d'))
        px(0, 3, 9, 4, '#ffc44d')
        px(0, 6, 9, 1, '#b8741a')
        px(4, 4, 1, 1, '#e8433a')
        px(1, 4, 1, 1, '#ffe9a8'); px(7, 4, 1, 1, '#ffe9a8')
        c.fillStyle = '#ffd23f'
        c.textAlign = 'left'
        c.fillText(ml, cx0 + cw + gap, Math.round(cy0 + 7 * k - (7 * k - fs2) / 2))
        c.restore()
    }
    function loop(now) {
        raf = requestAnimationFrame(loop)
        if (!document.hidden && screens.mode.classList.contains('is-active')) paint(now)
    }
    return {
        start() {
            if (!c || raf) return
            // con movimiento reducido queda quieto: un solo dibujo
            if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                still = true
                img.addEventListener('load', () => paint(0))
                WIDE_HERO?.addEventListener?.('change', () => paint(0))
                paint(0)
                return
            }
            raf = requestAnimationFrame(loop)
        },
        /** Otro nickname o master level: con movimiento reducido hay que volver a dibujarlo. */
        repaint() { if (still && c) paint(0) },
        /** Otra armadura: baja la hoja nueva y recién ahí la cambia, así el caballero no desaparece un instante. */
        reload() {
            const next = new Image()
            next.onload = () => {
                img = next
                if (still && c) paint(0)
            }
            next.src = sheetOf(HERO_ARMOR().stage)
        },
    }
})()

// ================= OPCIONES: VOLUMEN =================
/** Los niveladores de música y efectos (en el menú y en las opciones de la partida) van juntos y se recuerdan. */
function setupVolumeSliders() {
    const inputs = [...document.querySelectorAll('input[data-level]')]
    if (!sound?.setLevel) {
        document.querySelectorAll('[data-volumes]').forEach((el) => (el.hidden = true))
        return
    }
    const paint = () => {
        const lv = sound.levels
        for (const input of inputs) {
            const v = Math.round(lv[input.dataset.level] * 100)
            if (Number(input.value) !== v) input.value = String(v)
            input.style.setProperty('--fill', `${v}%`)
        }
        document.querySelectorAll('output[data-level-out]').forEach((out) => {
            out.textContent = `${Math.round(lv[out.dataset.levelOut] * 100)}%`
        })
    }
    for (const input of inputs) {
        input.addEventListener('input', () => {
            sound.setLevel(input.dataset.level, Number(input.value) / 100)
            // mover el de efectos hace sonar uno, para escuchar cómo queda
            if (input.dataset.level === 'sfx') sound.pickup?.()
        })
        input.addEventListener('change', () => input.blur()) // que Espacio siga siendo la ultimate
    }
    sound.onChange(paint)
    paint()
}

/** Opciones en la partida (⚙️ o Esc): pausa y muestra los niveladores de volumen. */
function openOptions() {
    if (!inArena() || state.options || state.over || state.choice) return
    state.options = true
    clearInput()
    dom.options.hidden = false
    dom.options.querySelector('input[data-level]')?.focus()
}

function closeOptions() {
    if (!state.options) return
    state.options = false
    dom.options.hidden = true
    clearInput()
    dom.optionsButton?.blur()
}

function setupOptions() {
    dom.optionsButton?.addEventListener('click', (e) => {
        e.preventDefault()
        if (state.options) closeOptions()
        else openOptions()
    })
    $('options-resume')?.addEventListener('click', closeOptions)
    $('options-leave')?.addEventListener('click', () => dom.leaveButton.click())
    setupVolumeSliders()
}

// ================= INICIO =================
/** Botón 🔊/🔇 arriba a la derecha (en el menú y en la partida); se recuerda entre visitas. */
function setupSoundButton() {
    const btn = $('sound-button')
    if (!btn) return
    if (!sound) {
        btn.hidden = true
        return
    }
    const paint = (muted) => {
        btn.textContent = muted ? '🔇' : '🔊'
        btn.setAttribute('aria-pressed', String(!muted))
        btn.title = muted ? L('Sound off (M)', 'Sonido apagado (M)') : L('Sound on (M)', 'Sonido prendido (M)')
    }
    paint(sound.muted)
    sound.onChange(paint)
    globalThis.I18n?.onChange(() => paint(sound.muted))
    btn.addEventListener('click', (e) => {
        e.preventDefault()
        sound.toggle()
        btn.blur() // que Espacio siga siendo la ultimate
    })
}

/** Selector de idioma ES / EN (menú y Options): cambia todo al instante y queda guardado. */
/**
 * Nickname: al abrir el juego, si todavía no hay uno guardado, lo primero es esta ventana (no se puede saltear).
 * Después se cambia con 👤 en el menú o en Opciones. Se guarda solo en localStorage. La tarjeta "Jugar online"
 * de la derecha está deshabilitada: solo dice Próximamente (no hay nada online).
 */
const nickDialog = (() => {
    let wrap, form, input, error, cancel
    let canCancel = false
    const label = () => `👤 ${NICK || L('Nickname', 'Nickname')} · Master ${master.lv}`
    /** El botón: 👤 nickname (se corta con … si es muy largo). */
    function fillButton(btn) {
        btn.replaceChildren()
        const ico = document.createElement('span')
        ico.className = 'btn-ico'
        ico.textContent = '👤'
        const name = document.createElement('span')
        name.className = 'nick-name'
        name.textContent = NICK || L('Nickname', 'Nickname')
        btn.append(ico, name) // Andres: acá solo el usuario; la corona con el master level está debajo del paladín
    }
    function refresh() {
        document.querySelectorAll('[data-nick-edit]').forEach((btn) => {
            if (btn.replaceChildren && document.createElementNS) fillButton(btn)
            else btn.textContent = label()
            btn.setAttribute('aria-label', label())
            const next = master.lv >= MASTER.max ? L('max level', 'nivel máximo') : `${Math.floor(master.xp)}/${masterNeed(master.lv)} XP`
            btn.title = `${L('Change your nickname', 'Cambiar tu nickname')} · Master level ${master.lv} (${next})`
        })
        updateAfkBadge() // también cambia de idioma
        try { heroKnight.repaint() } catch (_) { /* todavía no existe al arrancar */ }
        try { menuSizes.lock() } catch (_) { /* todavía no existe al arrancar */ }
    }
    function open(editing) {
        if (!wrap) return
        canCancel = Boolean(editing && NICK)
        cancel.hidden = !canCancel
        input.value = NICK
        error.hidden = true
        wrap.hidden = false
        input.focus?.()
        input.select?.()
        try { menuSizes.lock() } catch (_) { /* todavía no existe al arrancar */ }
    }
    function close() {
        if (!wrap) return
        wrap.hidden = true
    }
    function save(e) {
        e?.preventDefault?.()
        const v = cleanNick(input.value)
        if (!validNick(v)) {
            error.textContent = v.length < 3
                ? L('At least 3 characters.', 'Tiene que tener al menos 3 caracteres.')
                : L('Only letters, numbers, space, _, - and dot.', 'Solo letras, números, espacio, _, - y punto.')
            error.hidden = false
            input.focus?.()
            return
        }
        NICK = v
        try { localStorage.setItem(NICK_KEY, v) } catch (err) { /* sin localStorage: vale por esta visita */ }
        if (state.player && !state.demo) state.player.label = v
        const first = !canCancel // primera vez: después del nickname se elige la clase (Andres v0.27)
        refresh()
        close()
        if (first && !playerClass.chosen && screens.mode.classList.contains('is-active')) classSelect.open()
    }
    function init() {
        wrap = $('nick-dialog')
        form = $('nick-form')
        input = $('nick-input')
        error = $('nick-error')
        cancel = $('nick-cancel')
        if (!wrap || !form || !input) return
        form.addEventListener('submit', save)
        cancel?.addEventListener('click', close)
        // mientras escribís, las teclas no mueven al caballero, no silencian (M) ni abren las opciones (Esc)
        input.addEventListener('keydown', (e) => {
            e.stopPropagation()
            if (e.key === 'Escape' && canCancel) { e.preventDefault(); close() }
        })
        input.addEventListener('input', () => { error.hidden = true })
        document.querySelectorAll('[data-nick-edit]').forEach((btn) => btn.addEventListener('click', () => open(true)))
        refresh()
        // v0.31 (Andres: con el link de la Demo, en incógnito, el pedido de nickname salía encima de la Demo andando):
        // con ?demo=1 no se pide; se pide al volver al menú principal, y después se elige la clase, y recién el lobby
        if (!NICK && !demoLink()) open(false)
    }
    return { init, open, refresh }
})()

/**
 * Menú con medidas fijas en los dos idiomas (Andres: al cambiar ES/EN los botones y las tarjetas cambiaban de
 * tamaño). Cada tarjeta de modo y cada botón de abajo toma el alto que necesita el idioma más largo: se arma una
 * copia invisible con los textos del otro idioma, se mide y se fija ese alto como mínimo. Se rehace al cambiar de
 * idioma, de tamaño de ventana, al cargar la letra y al volver al menú. También separa el ícono del texto en los
 * botones de abajo, para dibujarlo más grande.
 */
const menuSizes = (() => {
    const GROUPS = [
        ['.menu-screen .modes', '.mode-card'],
        ['.menu-settings', '.nick-switch, .knight-switch, .howto > summary'],
        ['.nick-options', '.nick-card'], // ventana del nickname: Jugar local / Jugar online
    ]
    const ICON = /^((?:\p{Extended_Pictographic}|[\u2600-\u27BF\u2B50])\uFE0F?(?:\u200D\p{Extended_Pictographic}\uFE0F?)*)\s*(.*)$/u
    /** "⚙️ Opciones" -> <span class="btn-ico">⚙️</span>Opciones (solo en los botones de abajo del menú). */
    function splitIcons(root = document) {
        root.querySelectorAll('.menu-settings .knight-switch, .menu-settings .howto > summary').forEach((el) => {
            if (!el.replaceChildren || el.querySelector('.btn-ico')) return
            const m = (el.textContent || '').match(ICON)
            if (!m) return
            const ico = document.createElement('span')
            ico.className = 'btn-ico'
            ico.setAttribute('aria-hidden', 'true')
            ico.textContent = m[1]
            const txt = document.createElement('span')
            txt.className = 'btn-txt'
            txt.textContent = m[2]
            el.replaceChildren(ico, txt)
        })
    }
    // los otros idiomas (con japonés ya son dos): el botón toma el alto del más alto de todos
    function others() { return (I18n.LANGS || ['es', 'en']).filter((l) => l !== I18n.lang) }
    function lock() {
        if (typeof document === 'undefined' || !document.querySelector) return
        splitIcons()
        for (const [boxSel, itemSel] of GROUPS) {
            const box = document.querySelector(boxSel)
            if (!box || !box.getBoundingClientRect || !box.offsetParent) continue // el menú no está a la vista
            const items = [...box.querySelectorAll(itemSel)]
            items.forEach((el) => { el.style.minHeight = '' })
            const heights = items.map((el) => el.getBoundingClientRect().height)
            for (const lang of others()) {
                const clone = box.cloneNode(true)
                clone.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'))
                clone.setAttribute('aria-hidden', 'true')
                Object.assign(clone.style, { position: 'absolute', left: '0', top: '0', width: `${box.getBoundingClientRect().width}px`, visibility: 'hidden', pointerEvents: 'none', zIndex: '-1' })
                clone.querySelectorAll('[data-i18n]').forEach((el) => {
                    const e = I18n.TEXT[el.dataset.i18n]
                    if (e && e[lang] != null) el.textContent = e[lang]
                })
                box.parentNode.appendChild(clone)
                splitIcons(clone)
                heights.push(...[...clone.querySelectorAll(itemSel)].map((el) => el.getBoundingClientRect().height))
                clone.remove()
            }
            const h = Math.ceil(Math.max(...heights))
            if (h > 0) items.forEach((el) => { el.style.minHeight = `${h}px` })
        }
    }
    let queued = false
    function later() {
        if (queued) return
        queued = true
        requestAnimationFrame(() => { queued = false; lock() })
    }
    function init() {
        I18n.onChange?.(() => { splitIcons(); later() }) // separa el ícono enseguida, sin un cuadro con el texto pegado
        window.addEventListener?.('resize', later)
        document.fonts?.ready?.then?.(later)
        later()
    }
    return { init, lock: later }
})()

/**
 * Inventario (botón 🎒 del menú): por cada lugar (armadura, espada, escudo, alas) la lista de lo que hay, con su bono,
 * el master level que pide y cuánto te falta. Lo desbloqueado se pone o se saca con un toque; queda guardado.
 */
const invDialog = (() => {
    let wrap
    const SLOT_TITLE = {
        armor: () => L('🧥 Armor sets', '🧥 Armaduras'),
        sword: () => L('⚔️ Swords', '⚔️ Espadas'),
        shield: () => L('🛡️ Shields', '🛡️ Escudos'),
        wings: () => L('🪽 Wings', '🪽 Alas'),
    }
    const ICON = { sword: '🗡️', shield: '🛡️', wings: '🪽' }
    const sheetCache = new Map()
    const sheetImg = (it) => {
        const src = sheetOf(it.stage)
        let img = sheetCache.get(src)
        if (!img) {
            img = new Image()
            img.src = src
            img.addEventListener('load', () => { if (still()) paintAll(0) }) // con movimiento reducido, un dibujo al bajar
            sheetCache.set(src, img)
        }
        return img
    }
    // Andres: que se vean animadas. Mientras el Inventario está abierto, cada armadura respira en su cuadro (el
    // caballero quieto con esa hoja), las alas aletean flotando y el caballero de arriba vuela si las tiene puestas.
    // Con movimiento reducido queda todo quieto: un solo dibujo.
    const still = () => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    let painters = []
    let raf = null
    let lastPaint = -1e9
    /** El caballero quieto, mirando hacia abajo, con la hoja de esa armadura (cuadro n de la animación). */
    function drawKnight(g, it, now, x, y, w, h) {
        const img = sheetImg(it)
        if (!img.complete || !img.naturalWidth) return
        const n = Math.floor(now / SHEET.anims.idle.ms) % SHEET.frames
        const row = SHEET.anims.idle.row * 8 + 2
        g.imageSmoothingEnabled = false
        g.filter = knightGlow(it.stage) || 'none'
        g.drawImage(img, n * SHEET.frameW, row * SHEET.frameH, SHEET.frameW, SHEET.frameH, x, y, w, h)
        g.filter = 'none'
    }
    // Andres: que se distingan bien. La miniatura recorta el cuadro al caballero (en la hoja ocupa x 25-52, y 20-66)
    // y lo agranda, en píxeles nítidos.
    const CROP = { x: 16, y: 14, w: 52, h: 58 }
    function armorPainter(canvas, it) {
        const g = canvas.getContext('2d')
        const k = canvas.width / CROP.w
        return (now) => {
            g.clearRect(0, 0, canvas.width, canvas.height)
            drawKnight(g, it, now, -CROP.x * k, -CROP.y * k, SHEET.frameW * k, SHEET.frameH * k)
        }
    }
    /** Las alas solas, aleteando y subiendo y bajando un poco, como cuando vuela. */
    function wingsPainter(canvas) {
        const g = canvas.getContext('2d')
        return (now) => {
            const W = canvas.width
            const H = canvas.height
            g.clearRect(0, 0, W, H)
            const d = W / 2.4
            const bob = d * FLIGHT.bob * Math.sin((now / 1000) * Math.PI * 2 * FLIGHT.hz)
            drawWings(g, W / 2, H * 0.62 - bob, d, lookWingsMax(), now / 1000)
        }
    }
    /** El caballero de arriba: la armadura puesta y, con las alas puestas, volando sobre su sombra. */
    function previewPainter(canvas) {
        const g = canvas.getContext('2d')
        return (now) => {
            const W = canvas.width
            const H = canvas.height
            g.clearRect(0, 0, W, H)
            const d = Math.min(H * 0.5, W * 0.42)
            const h = d * SHEET.hK
            const w = h * (SHEET.frameW / SHEET.frameH)
            const cx = W / 2
            const feet = H * 0.95
            const wings = wingsOn()
            const lift = wings ? d * (FLIGHT.lift + FLIGHT.bob * Math.sin((now / 1000) * Math.PI * 2 * FLIGHT.hz)) : 0
            if (wings) {
                g.fillStyle = 'rgba(0,0,0,.28)'
                g.beginPath()
                g.ellipse(cx, feet, d * 0.3, d * 0.07, 0, 0, Math.PI * 2)
                g.fill()
                drawWings(g, cx, feet - lift - d * 1.35 * 0.43, d, lookWingsMax(), now / 1000)
            }
            drawKnight(g, equippedArmor(), now, cx - w / 2, feet - lift - h * SHEET.feet, w, h)
        }
    }
    function paintAll(now) { for (const p of painters) p(now) }
    function loop(now) {
        raf = null
        if (!wrap || wrap.hidden) return
        raf = requestAnimationFrame(loop)
        if (document.hidden || now - lastPaint < 40) return // unos 25 dibujos por segundo alcanzan (liviano en el celular)
        lastPaint = now
        paintAll(now)
    }
    function animate() {
        if (still()) { paintAll(0); return }
        paintAll(performance.now())
        if (!raf) raf = requestAnimationFrame(loop)
    }
    function equip(slot, id) {
        const it = invItem(slot, id)
        if (!it || !invOpen(it)) return
        if (slot === 'armor') {
            inventory.armor = id
            heroKnight.reload()
            classSelect.redrawKnight()
        } else {
            inventory[slot] = inventory[slot] === id ? null : id // tocar lo que tenés puesto lo saca
            heroKnight.repaint() // las alas en el caballero del lobby
        }
        saveInventory()
        render()
    }
    function render() {
        if (!wrap) return
        const lv = master.lv
        wrap.querySelector('[data-inv-master]').textContent = lv >= MASTER.max
            ? L(`⭐ Master level ${lv} · max`, `⭐ Master level ${lv} · máximo`, `⭐ Master Lv.${lv} · 最大`)
            : L(`⭐ Master level ${lv} · ${Math.floor(master.xp)}/${masterNeed(lv)} XP to the next`, `⭐ Master level ${lv} · ${Math.floor(master.xp)}/${masterNeed(lv)} XP para el siguiente`, `⭐ Master Lv.${lv} · 次まで ${Math.floor(master.xp)}/${masterNeed(lv)} XP`)
        const b = invBonus()
        const total = invBonusText(b) || L('no bonus', 'sin bono')
        const fly = wingsOn() ? L(' · flies, +8% speed', ' · vuela, +8% de velocidad') : ''
        wrap.querySelector('[data-inv-total]').textContent = `${equippedArmor().name}\n${L('Equipped', 'Puesto')}: ${total}${fly}\n${L(`Cap: ${pctOf(INV.cap.dmg)}% each`, `Tope: ${pctOf(INV.cap.dmg)}% cada uno`, `上限：それぞれ${pctOf(INV.cap.dmg)}%`)}`
        painters = [previewPainter(wrap.querySelector('[data-inv-knight]'))]
        const slots = wrap.querySelector('[data-inv-slots]')
        slots.replaceChildren(...INV_SLOTS.map((slot) => {
            const box = document.createElement('section')
            box.className = 'inv-slot'
            const title = document.createElement('p')
            title.className = 'inv-slot-title'
            title.textContent = SLOT_TITLE[slot]()
            const list = document.createElement('ul')
            list.className = 'inv-list'
            for (const it of INV[slot]) {
                const open = invOpen(it)
                const on = inventory[slot] === it.id
                const li = document.createElement('li')
                li.className = `inv-item${on ? ' is-equipped' : ''}${open ? '' : ' is-locked'}`
                const icon = document.createElement('span')
                icon.className = 'inv-icon'
                if (slot === 'armor') {
                    const cv = document.createElement('canvas')
                    cv.width = CROP.w * 2
                    cv.height = CROP.h * 2
                    painters.push(armorPainter(cv, it))
                    icon.append(cv)
                } else if (slot === 'wings') {
                    const cv = document.createElement('canvas')
                    cv.width = 156
                    cv.height = 104
                    painters.push(wingsPainter(cv))
                    icon.classList.add('inv-icon-wings')
                    icon.append(cv)
                } else icon.textContent = ICON[slot]
                const text = document.createElement('span')
                const extra = slot === 'wings' ? L(' · flies, +8% speed', ' · vuela, +8% de velocidad') : ''
                text.append(
                    Object.assign(document.createElement('span'), { className: 'inv-name', textContent: it.name }),
                    Object.assign(document.createElement('span'), { className: 'inv-bonus', textContent: (invBonusText(it) || '—') + extra }),
                    Object.assign(document.createElement('span'), {
                        className: 'inv-req',
                        textContent: open ? `Master level ${it.ml} ✓` : L(`Master level ${it.ml} · ${it.ml - lv} to go`, `Master level ${it.ml} · te faltan ${it.ml - lv}`, `Master Lv.${it.ml} · あと${it.ml - lv}`),
                    }),
                )
                const btn = document.createElement('button')
                btn.type = 'button'
                btn.className = `btn btn-sm ${on ? 'btn-primary' : 'btn-ghost'}`
                if (!open) {
                    btn.textContent = `🔒 ML ${it.ml}`
                    btn.disabled = true
                } else if (on) {
                    btn.textContent = slot === 'armor' ? L('✓ On', '✓ Puesta') : L('Take off', 'Quitar')
                    btn.disabled = slot === 'armor'
                } else btn.textContent = L('Equip', 'Equipar')
                btn.addEventListener('click', () => equip(slot, it.id))
                li.append(icon, text, btn)
                list.append(li)
            }
            box.append(title, list)
            return box
        }))
        animate()
    }
    function open() {
        if (!wrap) return
        render()
        wrap.hidden = false
        // Andres: que abra desde arriba. El foco en Cerrar (al fondo) lo bajaba entero: ahora no mueve la vista.
        const box = wrap.querySelector('.inv-box')
        wrap.querySelector('[data-inv-close]')?.focus?.({ preventScroll: true })
        if (box) box.scrollTop = 0
        wrap.scrollTop = 0
        requestAnimationFrame(() => { if (box) box.scrollTop = 0 })
    }
    function close() { if (wrap) wrap.hidden = true }
    function init() {
        wrap = $('inv-dialog')
        $('inv-button')?.addEventListener('click', open)
        if (!wrap) return
        wrap.querySelector('[data-inv-close]')?.addEventListener('click', close)
        wrap.addEventListener('click', (e) => { if (e.target === wrap) close() })
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && !wrap.hidden) { e.stopPropagation(); close() }
        }, true)
    }
    /** Cambió el idioma: si está abierto, se vuelve a armar. */
    function refresh() { if (wrap && !wrap.hidden) render() }
    return { init, open, refresh, isOpen: () => Boolean(wrap && !wrap.hidden) }
})()

/**
 * Árbol de habilidades (botón 🌳 del menú, v0.23). Andres: un menú de muestra con bonos chicos repartidos en ramas,
 * todo deshabilitado como "Próximamente". Diseño, nombres e íconos propios. No cambia el juego ni guarda nada: los
 * números son lo que darían cuando se habilite. Cada rama tiene una piedra de base y tres filas de dos (se elegiría una).
 */
const SKILL_TREE = [
    {
        id: 'fury', ico: '⚔️', color: '#e0473a',
        name: ['Fury', 'Furia'],
        key: { ico: '🔥', name: ['Oath of Wrath', 'Juramento de Ira'], fx: ['+4% damage', '+4% de daño'] },
        rows: [
            [{ ico: '🗡️', name: ['Keen Edge', 'Filo Templado'], fx: ['+2% damage', '+2% de daño'] },
                { ico: '💨', name: ['Swift Hand', 'Mano Ligera'], fx: ['+3% attack speed', '+3% vel. de ataque'] }],
            [{ ico: '🌙', name: ['Wide Arc', 'Arco Amplio'], fx: ['+4% slash reach', '+4% alcance del tajo'] },
                { ico: '👑', name: ['Giant Slayer', 'Cazagigantes'], fx: ['+3% damage to titans', '+3% de daño a titanes'] }],
            [{ ico: '⚡', name: ['Bright Thrust', 'Estocada Viva'], fx: ['+5% light thrust damage', '+5% de daño de la estocada'] },
                { ico: '💥', name: ['Last Word', 'Última Palabra'], fx: ['+3% class skill damage', '+3% de daño de la habilidad de clase'] }],
        ],
    },
    {
        id: 'bulwark', ico: '🛡️', color: '#6fa8ff',
        name: ['Bulwark', 'Baluarte'],
        key: { ico: '🏰', name: ['Wall of Faith', 'Muralla de Fe'], fx: ['+4% max life', '+4% de vida máxima'] },
        rows: [
            [{ ico: '⛓️', name: ['Iron Skin', 'Piel de Hierro'], fx: ['+2% damage reduction', '+2% menos daño recibido'] },
                { ico: '❤️', name: ['Deep Breath', 'Hondo Aliento'], fx: ['+3% max life', '+3% de vida máxima'] }],
            [{ ico: '🌿', name: ['Second Wind', 'Segundo Aire'], fx: ['+10% life regen', '+10% de regeneración'] },
                { ico: '✨', name: ['Living Shield', 'Escudo Vivo'], fx: ['+4% shield bolt size', '+4% tamaño de los rayos'] }],
            [{ ico: '🪨', name: ['Steady Feet', 'Pie Firme'], fx: ['+2% less damage from titans', '+2% menos daño de titanes'] },
                { ico: '🕯️', name: ['Undying', 'Inquebrantable'], fx: ['+5% life on revive', '+5% de vida al revivir'] }],
        ],
    },
    {
        id: 'path', ico: '🧭', color: '#7bd88f',
        name: ['Pilgrim', 'Peregrino'],
        key: { ico: '🥾', name: ["Pilgrim's Stride", 'Paso del Peregrino'], fx: ['+3% move speed', '+3% de velocidad'] },
        rows: [
            [{ ico: '🧲', name: ['Lodestone', 'Piedra Imán'], fx: ['+5% magnet radius', '+5% radio del imán'] },
                { ico: '💎', name: ['Keen Eye', 'Ojo Atento'], fx: ['+5% gem pickup range', '+5% alcance de gemas'] }],
            [{ ico: '📜', name: ['Scholar', 'Erudito'], fx: ['+3% match XP', '+3% de experiencia'] },
                { ico: '⭐', name: ['Master Path', 'Senda Maestra'], fx: ['+2% Master Lv. XP', '+2% de XP de Master Lv.'] }],
            [{ ico: '🍗', name: ['Hearty Meal', 'Buen Bocado'], fx: ['+5% chicken healing', '+5% de curación del pollo'] },
                { ico: '🌀', name: ['Quick Roll', 'Rodada Ágil'], fx: ['−5% roll cooldown', '−5% de espera de la rodada'] }],
        ],
    },
]

const skillsDialog = (() => {
    let wrap
    const T = (pair) => L(pair[0], pair[1])
    function node(n, cls) {
        const li = document.createElement('li')
        li.className = `skill-node ${cls}`
        li.setAttribute('aria-disabled', 'true')
        const orb = document.createElement('span')
        orb.className = 'skill-orb'
        orb.setAttribute('aria-hidden', 'true')
        const ico = document.createElement('span')
        ico.className = 'skill-ico'
        ico.textContent = n.ico
        const lock = document.createElement('span')
        lock.className = 'skill-pad'
        lock.textContent = '🔒'
        orb.append(ico, lock)
        const name = document.createElement('span')
        name.className = 'skill-name'
        name.textContent = T(n.name)
        const fx = document.createElement('span')
        fx.className = 'skill-fx'
        fx.textContent = T(n.fx)
        li.append(orb, name, fx)
        return li
    }
    function render() {
        const box = wrap?.querySelector('[data-skills-tree]')
        if (!box) return
        box.replaceChildren(...SKILL_TREE.map((b) => {
            const col = document.createElement('section')
            col.className = `skill-branch skill-${b.id}`
            col.style.setProperty('--branch', b.color)
            const head = document.createElement('p')
            head.className = 'skill-head'
            const hi = document.createElement('span')
            hi.className = 'skill-head-ico'
            hi.setAttribute('aria-hidden', 'true')
            hi.textContent = b.ico
            const hn = document.createElement('span')
            hn.textContent = T(b.name)
            head.append(hi, hn)
            const list = document.createElement('ul')
            list.className = 'skill-list'
            list.append(node(b.key, 'is-key'))
            for (const row of b.rows) {
                const li = document.createElement('li')
                li.className = 'skill-row'
                const pair = document.createElement('ul')
                pair.className = 'skill-pair'
                for (const n of row) pair.append(node(n, 'is-minor'))
                li.append(pair)
                list.append(li)
            }
            const pts = document.createElement('p')
            pts.className = 'skill-points'
            pts.textContent = L('0 / 4 points', '0 / 4 puntos')
            col.append(head, list, pts)
            return col
        }))
    }
    function open() {
        if (!wrap) return
        render()
        wrap.hidden = false
        const boxEl = wrap.querySelector('.skills-box')
        wrap.querySelector('[data-skills-close]')?.focus?.({ preventScroll: true })
        if (boxEl) boxEl.scrollTop = 0
    }
    function close() { if (wrap) wrap.hidden = true }
    function init() {
        wrap = $('skills-dialog')
        $('skills-button')?.addEventListener('click', open)
        if (!wrap) return
        wrap.querySelector('[data-skills-close]')?.addEventListener('click', close)
        wrap.addEventListener('click', (e) => { if (e.target === wrap) close() })
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && !wrap.hidden) { e.stopPropagation(); close() }
        }, true)
    }
    function refresh() { if (wrap && !wrap.hidden) render() }
    return { init, open, refresh, isOpen: () => Boolean(wrap && !wrap.hidden) }
})()

/**
 * Wiki de personajes (botón 📖 del menú, v0.26; Andres): una ficha por clase con qué hace, su habilidad de clase y
 * qué gana en su máximo esplendor. El texto sale de los números reales del juego y queda en un solo lugar para que
 * después la Wiki de la landing use el mismo. El Nigromante muestra solo su línea de la tarjeta de clase y "???" no
 * revela nada: los dos quedan con 🔒 Próximamente. No cambia el juego ni guarda nada.
 */
const WIKI = [
    {
        id: 'knight', name: 'class.knight.name',
        // Andres: la cara del paladín oculta en el casco, en sombra, que parezca un guardián divino (dibujo propio)
        portrait: './assets/icons/wiki-clerigo.svg', // Andres v0.27: un clérigo con la cara en la sombra de la capucha
        intro: ['A holy knight. The sword hits the nearest rat by itself and the shield takes the blows up close.',
            'Caballero sagrado. La espada pega sola a la rata más cercana y el escudo aguanta los golpes de cerca.',
            '聖なる騎士。剣は一番近いネズミを自動で攻撃し、盾が近くの攻撃を受け止める。'],
        sections: [
            {
                title: ['How he fights', 'Cómo pelea', '戦い方'],
                items: [
                    ['⚔️', 'Sword: attacks on its own, no button needed. Some hits are excellent ✦: green number and much more damage.',
                        'Espada: ataca sola, sin apretar nada. Algunos golpes son excelentes ✦: número verde y mucho más daño.',
                        '剣：何も押さなくても自動で攻撃。ときどきエクセレント ✦ になり、緑の数字で大ダメージ。'],
                    ['🌀', 'Roll (Shift): you roll where you face and nothing can hurt you while it lasts.',
                        'Rodada (Shift): rodás hacia donde mirás y nada te lastima mientras dura.',
                        'ローリング（Shift）：向いている方向に転がり、その間はダメージを受けない。'],
                    ['✨', 'Light bolt: if you pick it when you level up, it shoots the nearest rat by itself.',
                        'Rayo de luz: si lo elegís al subir de nivel, le dispara solo a la rata más cercana.',
                        '光の矢：レベルアップで選ぶと、一番近いネズミに自動で撃つ。'],
                ],
            },
            {
                title: ['Class skill (Space or ⚡)', 'Habilidad de clase (Espacio o ⚡)', 'クラススキル（Space または ⚡）'],
                items: [
                    ['💥', 'Burst of light: 12 big balls fly out in a circle, each one 1.5 times a normal shot. Recharges in 15 s.',
                        'Ráfaga de luz: 12 bolas grandes salen en círculo, cada una pega 1,5 veces un disparo normal. Se recarga en 15 s.',
                        '光の連射：大きな光の玉12個が円状に飛び、1つ1つが通常の1.5倍のダメージ。チャージは15秒。'],
                    ['👼', 'Divine guardian: each time you use it, a glowing copy of the paladin fights at your side for 4.5 s. Use it again and it stays longer. When its time runs out, it explodes in divine light and hurts everything around.',
                        'Guardián divino: cada vez que la usás aparece una copia luminosa del paladín que pelea a tu lado 4,5 s. Si la volvés a usar, se queda más. Al terminar su tiempo, explota en luz divina y daña todo lo que tenga alrededor.',
                        '聖なる守護者：使うたびに、光り輝くパラディンの分身が4.5秒間となりで戦う。もう一度使うと長く残る。時間が終わると、聖なる光で爆発して周りにダメージを与える。'],
                ],
            },
            {
                title: ['At his full splendor', 'En su máximo esplendor', '最強の姿'],
                items: [
                    ['📈', 'Each piece goes up to Lv 10. Its special effect shows up at Lv 5, small, and grows with each level until Lv 10.',
                        'Cada pieza sube hasta el Lv 10. Su efecto especial aparece en el Lv 5, chico, y crece con cada nivel hasta el Lv 10.',
                        '各装備はLv 10まで上がる。特殊効果はLv 5で小さく現れ、Lv 10までレベルごとに大きくなる。'],
                    ['⚔️', 'Sword Lv 5: the thrust sends lightning gusts from behind you: 2 at first, 12 at Lv 10.',
                        'Espada Lv 5: la estocada suelta ráfagas de rayo desde tu espalda: 2 al principio, 12 en el Lv 10.',
                        '剣 Lv 5：突きで後ろから稲妻が出る。最初は2本、Lv 10で12本。'],
                    ['helm', 'Helmet: each level recharges the class skill faster and makes the divine guardian stronger (hits and explosion). From Lv 5 the balls spiral out and a curse raises your damage for 4 s (+15%, +30% at Lv 10). At Lv 10 it recharges in half the time.',
                        'Casco: cada nivel recarga más rápido la habilidad de clase y hace más fuerte al guardián divino (golpes y explosión). Desde el Lv 5 las bolas salen en espiral y una maldición sube tu daño por 4 s (+15%, +30% en el Lv 10). En el Lv 10 se recarga en la mitad del tiempo.',
                        '兜：レベルごとにクラススキルのチャージが速くなり、聖なる守護者が強くなる（攻撃と爆発）。Lv 5から玉がらせん状に広がり、呪いで4秒間ダメージが上がる（+15%、Lv 10で+30%）。Lv 10でチャージ時間が半分になる。'],
                    ['⚡', 'Pants Lv 5: the roll becomes a lightning dash. You teleport ahead leaving an electric trail, hurt everything in the way and a divine blast goes off where you land. The blast grows until Lv 10.',
                        'Pantalón Lv 5: la rodada se vuelve un salto de rayo. Te teletransportás dejando un rastro eléctrico, lastimás todo lo que hay en el camino y al llegar estalla una explosión divina. La explosión crece hasta el Lv 10.',
                        '脚甲 Lv 5：ローリングが稲妻ダッシュに変わる。電気の跡を残して瞬間移動し、通り道の敵を傷つけ、着地点で聖なる爆発が起きる。爆発はLv 10まで大きくなる。'],
                    ['🥾', 'Boots: +12.5% move speed per level, up to +125% at Lv 10.',
                        'Botas: +12,5% de velocidad al caminar por nivel, hasta +125% en el Lv 10.',
                        'ブーツ：レベルごとに移動速度+12.5%、Lv 10で最大+125%。'],
                    ['🌩️', "From minute 7:30: Heaven's Lightning and Radiant Blades can show up when you level up.",
                        'Desde el minuto 7 y medio: al subir de nivel pueden salir el Rayo celestial y las Espadas radiantes.',
                        '7分30秒から：レベルアップで天の雷と光輝の剣が出ることがある。'],
                    ['🪽', 'Master Lv. 400: the Wings of Paladin, to fly.',
                        'Master Lv. 400: las Wings of Paladin, para volar.',
                        'Master Lv. 400：パラディンの翼で空を飛べる。'],
                ],
            },
        ],
    },
    { id: 'necro', name: 'class.necro.name', intro: 'class.necro.desc', locked: true },
    { id: 'mystery', name: 'class.mystery.name', locked: true },
]

const wikiDialog = (() => {
    let wrap
    let pick = 'knight'
    const T = (t) => L(t[0], t[1], t[2])
    const el = (tag, cls, text) => {
        const e = document.createElement(tag)
        if (cls) e.className = cls
        if (text != null) e.textContent = text
        return e
    }
    function render() {
        if (!wrap) return
        const tabs = wrap.querySelector('[data-wiki-tabs]')
        const page = wrap.querySelector('[data-wiki-page]')
        tabs.replaceChildren(...WIKI.map((c) => {
            const b = el('button', `btn btn-ghost btn-sm wiki-tab${c.locked ? ' is-locked' : ''}${c.id === pick ? ' is-active' : ''}`, I18n.t(c.name))
            b.type = 'button'
            b.setAttribute('role', 'tab')
            b.setAttribute('aria-selected', String(c.id === pick))
            if (c.locked) b.append(el('span', 'wiki-tab-lock', ' 🔒'))
            b.addEventListener('click', () => { pick = c.id; render() })
            return b
        }))
        const c = WIKI.find((w) => w.id === pick) || WIKI[0]
        const head = el('div', 'wiki-head')
        if (c.portrait) {
            const img = el('img', 'wiki-portrait')
            img.src = c.portrait
            img.alt = ''
            img.width = img.height = 96
            head.append(img)
        }
        const hText = el('div', 'wiki-head-txt')
        hText.append(el('h3', 'wiki-name', I18n.t(c.name)))
        if (c.intro) hText.append(el('p', 'wiki-intro', typeof c.intro === 'string' ? I18n.t(c.intro) : T(c.intro)))
        head.append(hText)
        const parts = [head]
        if (c.locked) parts.push(el('p', 'wiki-soon', I18n.t('level.soon')))
        for (const sec of c.sections || []) {
            const box = el('section', 'wiki-sec')
            box.append(el('h4', 'wiki-sec-title', T(sec.title)))
            const ul = el('ul', 'wiki-list')
            for (const [ico, ...txt] of sec.items) {
                const li = el('li', 'wiki-item')
                const icon = el('span', 'wiki-ico', ico === 'helm' ? null : ico)
                if (ico === 'helm') icon.innerHTML = HELM_ICON // el casco de pixel art del juego, igual que en el equipo
                li.append(icon, el('span', 'wiki-txt', T(txt)))
                ul.append(li)
            }
            box.append(ul)
            parts.push(box)
        }
        page.classList.toggle('is-locked', Boolean(c.locked))
        page.replaceChildren(...parts)
    }
    function open() {
        if (!wrap) return
        render()
        wrap.hidden = false
        const boxEl = wrap.querySelector('.wiki-box')
        wrap.querySelector('[data-wiki-close]')?.focus?.({ preventScroll: true })
        if (boxEl) boxEl.scrollTop = 0
    }
    function close() { if (wrap) wrap.hidden = true }
    function init() {
        wrap = $('wiki-dialog')
        $('wiki-button')?.addEventListener('click', open)
        if (!wrap) return
        wrap.querySelector('[data-wiki-close]')?.addEventListener('click', close)
        wrap.addEventListener('click', (e) => { if (e.target === wrap) close() })
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && !wrap.hidden) { e.stopPropagation(); close() }
        }, true)
    }
    function refresh() { if (wrap && !wrap.hidden) render() }
    return { init, open, refresh, isOpen: () => Boolean(wrap && !wrap.hidden) }
})()

// Titan Coins (TC, v0.23; Andres): la moneda del juego, por ahora solo para mostrar. El saldo es siempre 0 y no se
// guarda en ningún lado; la recarga está deshabilitada y Comprar juego (1000 TC) avisa saldo insuficiente.
// Sin precios en plata, sin paquetes y sin pagos.
const TC = Object.freeze({ balance: 0, gamePrice: 1000 })
const tcDialog = (() => {
    let wrap
    let mode = 'topup'
    function render() {
        if (!wrap) return
        const buy = mode === 'buy'
        wrap.querySelector('[data-tc-title]').textContent = I18n.t(buy ? 'tc.title.buy' : 'tc.title.topup')
        wrap.querySelector('[data-tc-buy]').hidden = !buy
        wrap.querySelector('[data-tc-topup]').hidden = !buy
        const alert = wrap.querySelector('[data-tc-alert]')
        alert.textContent = I18n.t(buy ? 'tc.poor' : 'tc.off')
        alert.classList.toggle('is-poor', buy)
        document.querySelectorAll('[data-tc-balance]').forEach((el) => { el.textContent = String(TC.balance) })
    }
    function open(m) {
        if (!wrap || androidApp()) return // v0.32: en la app de Android no se abre (Google Play no acepta pagos por fuera)
        mode = m === 'buy' ? 'buy' : 'topup'
        render()
        wrap.hidden = false
        wrap.querySelector(mode === 'buy' ? '[data-tc-topup]' : '[data-tc-close]')?.focus?.({ preventScroll: true })
    }
    function close() { if (wrap) wrap.hidden = true }
    function init() {
        wrap = $('tc-dialog')
        document.querySelectorAll('[data-tc-open]').forEach((b) => b.addEventListener('click', () => open(b.dataset.tcOpen)))
        if (androidApp()) document.querySelectorAll('[data-tc-open]').forEach((b) => { b.tabIndex = -1; b.setAttribute('aria-disabled', 'true') })
        if (!wrap) return
        wrap.querySelector('[data-tc-close]')?.addEventListener('click', close)
        wrap.querySelector('[data-tc-topup]')?.addEventListener('click', () => open('topup'))
        wrap.addEventListener('click', (e) => { if (e.target === wrap) close() })
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && !wrap.hidden) { e.stopPropagation(); close() }
        }, true)
        render()
    }
    function refresh() { render() }
    return { init, open, refresh, isOpen: () => Boolean(wrap && !wrap.hidden) }
})()

// Borrar progreso (Opciones; Andres): como abrir el juego por primera vez. No hay cuenta en un servidor: borra solo
// lo que el juego guarda en este navegador (claves titanhorde.* y las viejas retroarena.*, que si no se volverían a
// copiar), nada de otros sitios. Seguro: escribir el nickname exacto (o BORRAR si no tiene) y mantener apretado 3 s.
const WIPE = { holdMs: 3000, prefixes: ['titanhorde.', 'retroarena.'] }
function wipeSaved(ls = globalThis.localStorage) {
    if (!ls) return 0
    const keys = []
    for (let i = 0; i < ls.length; i++) {
        const k = ls.key(i)
        if (k && WIPE.prefixes.some((p) => k.startsWith(p))) keys.push(k)
    }
    keys.forEach((k) => ls.removeItem(k))
    return keys.length
}
const wipeDialog = (() => {
    let wrap, input, hold, fill
    let holding = null
    const word = () => (NICK ? NICK : I18n.t('wipe.word'))
    const ok = () => Boolean(input && input.value.trim() === word())
    function render() {
        if (!wrap) return
        wrap.querySelector('[data-wipe-ask]').textContent = I18n.t(NICK ? 'wipe.ask' : 'wipe.askWord')
        hold.disabled = !ok()
    }
    function setFill(k) { fill.style.setProperty('--fill', String(k)) }
    function stop() {
        if (holding) { cancelAnimationFrame(holding.raf); clearTimeout(holding.timer) }
        holding = null
        hold.classList.remove('is-holding')
        setFill(0)
    }
    function start(e) {
        if (!ok() || holding) return
        e?.preventDefault?.()
        hold.classList.add('is-holding')
        const at = performance.now()
        // la barra se dibuja por cuadro; el borrado lo dispara un temporizador, que no depende de que haya cuadros
        const tick = () => {
            if (!holding) return
            setFill(Math.min(1, (performance.now() - at) / WIPE.holdMs))
            holding.raf = requestAnimationFrame(tick)
        }
        holding = {
            raf: requestAnimationFrame(tick),
            timer: setTimeout(() => { if (!holding) return; cancelAnimationFrame(holding.raf); holding = null; setFill(1); done() }, WIPE.holdMs),
        }
    }
    function done() {
        try { wipeSaved() } catch (_) { /* sin localStorage: no hay nada guardado */ }
        markToLobby()
        location.reload()
    }
    function open() {
        if (!wrap) return
        document.querySelectorAll('.howto[open]').forEach((d) => d.removeAttribute('open'))
        input.value = ''
        stop()
        render()
        wrap.hidden = false
        input.focus?.({ preventScroll: true })
    }
    function close() { stop(); if (wrap) wrap.hidden = true }
    function init() {
        wrap = $('wipe-dialog')
        if (!wrap) return
        input = wrap.querySelector('[data-wipe-input]')
        hold = wrap.querySelector('[data-wipe-hold]')
        fill = wrap.querySelector('.wipe-fill')
        document.querySelectorAll('[data-wipe-open]').forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); open() }))
        input.addEventListener('input', () => { stop(); render() })
        hold.addEventListener('pointerdown', (e) => { hold.setPointerCapture?.(e.pointerId); start(e) })
        for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) hold.addEventListener(ev, stop)
        hold.addEventListener('contextmenu', (e) => e.preventDefault()) // mantener el dedo no abre el menú del celular
        hold.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) start(e) })
        hold.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') stop() })
        hold.addEventListener('blur', stop)
        hold.addEventListener('click', (e) => e.preventDefault()) // un clic suelto no borra: hay que mantener
        wrap.querySelector('[data-wipe-cancel]')?.addEventListener('click', close)
        wrap.addEventListener('click', (e) => { if (e.target === wrap) close() })
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && !wrap.hidden) { e.stopPropagation(); close() }
        }, true)
    }
    return { init, refresh: render, isOpen: () => Boolean(wrap && !wrap.hidden) }
})()

function setupLanguage(refresh) {
    const i18n = globalThis.I18n
    if (!i18n) {
        document.querySelectorAll('.lang-switch').forEach((el) => (el.hidden = true))
        return
    }
    // desplegable 🌐 (Andres, v0.24): un botón con el idioma actual que abre la lista Español / English / 日本語
    const drops = [...document.querySelectorAll('[data-lang-drop]')]
    const listOf = (drop) => drop.querySelector('[data-lang-list]')
    const toggleOf = (drop) => drop.querySelector('[data-lang-toggle]')
    const isOpen = (drop) => !listOf(drop).hidden
    function close(drop, focus) {
        if (!isOpen(drop)) return
        listOf(drop).hidden = true
        drop.classList.remove('is-open')
        toggleOf(drop).setAttribute('aria-expanded', 'false')
        if (focus) toggleOf(drop).focus()
    }
    function open(drop) {
        drops.forEach((d) => d !== drop && close(d))
        listOf(drop).hidden = false
        drop.classList.add('is-open')
        toggleOf(drop).setAttribute('aria-expanded', 'true')
        ;(listOf(drop).querySelector('[data-lang].is-active') || listOf(drop).querySelector('[data-lang]'))?.focus()
    }
    drops.forEach((drop) => {
        toggleOf(drop).addEventListener('click', (e) => {
            e.preventDefault()
            if (isOpen(drop)) close(drop); else open(drop)
        })
        drop.addEventListener('keydown', (e) => {
            if (!isOpen(drop)) return
            const items = [...listOf(drop).querySelectorAll('[data-lang]')]
            const at = items.indexOf(document.activeElement)
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                e.stopPropagation()
                const step = e.key === 'ArrowDown' ? 1 : -1
                items[(at + step + items.length) % items.length]?.focus()
            }
        })
    })
    // Esc cierra la lista sin abrir ni cerrar el menú de pausa; tocar afuera también la cierra
    document.addEventListener('keydown', (e) => {
        const drop = drops.find(isOpen)
        if (drop && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(drop, true) }
    }, true)
    document.addEventListener('pointerdown', (e) => { drops.forEach((d) => { if (isOpen(d) && !d.contains(e.target)) close(d) }) })
    document.querySelectorAll('[data-lang]').forEach((btn) => btn.addEventListener('click', (e) => {
        e.preventDefault()
        i18n.set(btn.dataset.lang)
        const drop = btn.closest('[data-lang-drop]')
        if (drop) close(drop)
        btn.blur() // que Espacio siga siendo la ultimate
    }))
    // la letra japonesa se baja sola para el HTML, pero el mapa (canvas) la necesita ya cargada para dibujarla
    const loadJa = () => { if (i18n.lang === 'ja') document.fonts?.load?.('16px "TH Japanese"', '日本語')?.catch?.(() => {}) }
    i18n.onChange(() => { loadJa(); refresh() })
    loadJa()
    i18n.apply()
}

/** Cómo jugar: se abre en una ventana encima del menú; la cierran el botón Cerrar, Esc o tocar afuera. */
function setupHowto() {
    // también los Créditos, que usan la misma ventana
    for (const howto of document.querySelectorAll('.howto')) setupHowtoOne(howto)
    setupCreditsRoll()
}
// Créditos estilo película (Andres): al abrirse, el texto arranca debajo del borde y sube despacio hasta salir
// por arriba, y vuelve a empezar. La velocidad es fija (CREDITS.pxPerSec), así que la duración sale de la altura.
// Lo frenan el mouse sobre un enlace (Andres: en el resto sigue), el foco del teclado o el dedo apoyado.
const CREDITS = { pxPerSec: 38 }
function setupCreditsRoll() {
    const box = document.querySelector('.howto.credits')
    const roll = box?.querySelector('.credits-roll')
    const track = box?.querySelector('.credits-track')
    if (!box || !roll || !track) return
    const start = () => {
        track.classList.remove('is-rolling')
        if (!box.open) return
        const from = roll.clientHeight
        const to = -track.scrollHeight
        track.style.setProperty('--roll-from', `${from}px`)
        track.style.setProperty('--roll-to', `${to}px`)
        track.style.setProperty('--roll-dur', `${Math.max(8, (from - to) / CREDITS.pxPerSec).toFixed(1)}s`)
        void track.offsetWidth // reinicia la animación desde abajo
        track.classList.add('is-rolling')
    }
    box.addEventListener('toggle', start)
    const hold = (on) => () => roll.classList.toggle('is-held', on)
    roll.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') hold(true)() }) // el mouse frena solo sobre un enlace (CSS)
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) roll.addEventListener(ev, hold(false))
}
function setupHowtoOne(howto) {
    const close = () => {
        howto.open = false
        howto.querySelector('summary')?.focus()
    }
    howto.querySelector('.howto-close')?.addEventListener('click', close)
    howto.querySelector('.howto-panel')?.addEventListener('click', (e) => { if (e.target === e.currentTarget) close() })
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && howto.open) {
            e.preventDefault()
            close()
        }
    })
}


// ================= CALIDAD Y RITMO AUTOMÁTICOS (v0.31, v0.33) =================
// Solo en pantallas táctiles (en la compu nunca cambia nada):
// - Ritmo (v0.33): la partida dibuja como mucho 60 cuadros por segundo. En las pantallas de 120 Hz (como el Poco M7
//   Pro de Andres) el juego intentaba 120 y, cuando un cuadro no llegaba a tiempo, el celular saltaba a 60 o a 30:
//   el contador iba de 120 a 60 a 30. Con el tope de 60 va parejo y gasta la mitad.
// - Calidad: si aun así los cuadros tardan en promedio más de 19,5 ms (menos de ~51 por segundo) dos veces seguidas
//   (unos 2 s cada vez), baja un escalón, y así hasta tres: 1) sin brillos difuminados del lienzo (shadowBlur: el aro
//   del caballero, los rayos, los bordes); 2) los rayos de la estocada sin el halo azul ancho y con menos chispas;
//   3) 30 cuadros por segundo parejos, que se ven mejor que saltar entre 30 y 60. Queda así hasta recargar la página.
// ?quality=low o ?quality=high fuerzan la calidad; ?fpscap=0, 30 o 60 fuerzan el tope (también en la compu).
// v0.33 (Andres, Poco): también vuelve a subir. Si anduvo holgado goodMs seguidos (o, en el tope de 30, pasaron probeMs),
// prueba un escalón más arriba; si en trialMs vuelve a ir lento, baja otra vez y espera el doble antes de reintentar
// (hasta maxWaitMs). Al empezar una partida no cuenta graceMs (el cartel del mapa y lo que se carga al principio).
const QUALITY = { sampleMs: 700, minFrames: 8, slowMs: 19.5, verySlowK: 1.8, strikes: 2, capMs: 1000 / 60, lowCapMs: 1000 / 30, slackMs: 3,
    goodK: 1.08, goodMs: 8000, probeMs: 8000, trialMs: 4000, maxWaitMs: 60000, graceMs: 2500 }
const quality = (() => {
    let level = 0
    let sum = 0
    let n = 0
    let strikes = 0
    let lastRun = -1e9
    const q = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams()
    const forced = q.get('quality')
    const bench = /[?&]bench=1\b/.test(typeof location !== 'undefined' ? location.search : '') // medición: sin tope ni escalones
    const forcedCap = q.has('fpscap') ? Number(q.get('fpscap')) : bench ? 0 : null
    const touch = () => Boolean(window.matchMedia?.('(pointer: coarse)').matches)
    function setLow(on = true) {
        // los dibujos siguen pidiendo su brillo, pero el lienzo lo ignora (sin tocar cada función de dibujo)
        for (const c of [ctx, introCtx]) {
            if (!c) continue
            try {
                if (on) Object.defineProperty(c, 'shadowBlur', { configurable: true, get: () => 0, set: () => {} })
                else delete c.shadowBlur // ?bench=1: vuelve al brillo normal para medirlo
            } catch (e) { /* sin cambio */ }
        }
    }
    // v0.33: la página también se entera (html.q-low, html.q-lite) para apagar sus brillos animados (ver styles.css)
    function mark() {
        const html = typeof document !== 'undefined' ? document.documentElement : null
        if (!html?.classList) return
        html.classList.toggle('q-low', level >= 1)
        html.classList.toggle('q-lite', level >= 2)
    }
    function stepTo(lv) {
        if (lv >= 1 && level < 1) setLow()
        level = Math.max(level, lv)
        mark()
    }
    // para volver a subir: cuánto espera cada escalón antes de probar el de arriba (se duplica si la prueba falla)
    const floor = forced === 'low' ? 1 : 0
    const wait = [0, QUALITY.goodMs, QUALITY.goodMs, QUALITY.probeMs]
    let good = 0 // ms seguidos holgado en este escalón
    let trial = null // { from, until }: probando un escalón más arriba
    let probeAt = Infinity // en el tope de 30 no se puede medir si sobra tiempo: se prueba a esta hora
    let graceUntil = 0
    const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())
    function down(lv, now) {
        if (trial && now < trial.until) wait[trial.from] = Math.min(wait[trial.from] * 2, QUALITY.maxWaitMs) // la prueba falló
        trial = null
        stepTo(lv)
        good = 0
        if (level >= 3) probeAt = now + wait[3]
    }
    function up(now) {
        if (level <= floor) return
        const from = level
        level -= 1
        if (level < 1) setLow(false)
        mark()
        trial = { from, until: now + QUALITY.trialMs }
        good = 0
        strikes = 0
        sum = 0
        n = 0
        tickMin = Infinity
    }
    /** Al empezar una partida: unos segundos sin medir (el cartel del mapa y lo que se carga al principio). */
    function grace(now = clock()) { graceUntil = now + QUALITY.graceMs; sum = 0; n = 0; strikes = 0 }
    /** Solo para ?bench=1: pone la calidad en un escalón y puede volver atrás. */
    function benchLevel(lv) {
        if ((lv >= 1) !== (level >= 1)) setLow(lv >= 1)
        level = lv
        mark()
    }
    if (forced === 'low') stepTo(1)
    /** Cada cuántos ms dibuja la partida (0: en cada cuadro de la pantalla, como siempre en la compu). */
    function capMs() {
        if (forcedCap !== null) return forcedCap > 0 ? 1000 / forcedCap : 0
        if (!touch()) return 0
        return level >= 3 ? QUALITY.lowCapMs : QUALITY.capMs
    }
    /** true: este cuadro de la pantalla se saltea (llegó antes de tiempo para el tope). */
    let lastTick = 0
    let tickMin = Infinity // el cuadro más corto de la pantalla en esta muestra: cada cuánto refresca (60, 90, 120 Hz)
    let refreshMs = 1000 / 60
    function skip(ts) {
        const d = ts - lastTick
        lastTick = ts
        if (d > 4 && d < 50) tickMin = Math.min(tickMin, d)
        const cap = capMs()
        if (!cap) return false
        if (ts - lastRun < cap - QUALITY.slackMs) return true
        lastRun = ts
        return false
    }
    /** Lo llama la partida en cada cuadro que avanza, con cuánto tardó desde el anterior. */
    function frame(ms, ts) {
        if (forced === 'high' || bench || ms > 250 || !touch()) return // pestaña en segundo plano o pausa larga: no cuenta
        const now = ts ?? clock() // ts: la hora del cuadro (la misma escala que performance.now)
        if (now < graceUntil) return
        if (level >= 3) { // a 30 los cuadros siempre tardan 33 ms: no se sabe si sobra, así que de vez en cuando prueba 60
            if (now >= probeAt) up(now)
            return
        }
        sum += ms
        // v0.33: muestras por tiempo (0,7 s), no por cantidad de cuadros: a 11 cuadros por segundo, 60 cuadros eran
        // más de 5 s y tardaba demasiado en reaccionar
        if (++n < QUALITY.minFrames || sum < QUALITY.sampleMs) return
        refreshMs = Math.min(refreshMs, tickMin) // el más corto que se vio (con el juego trabado los cuadros llegan tarde)
        tickMin = Infinity
        // lo que tardaría un cuadro si llega a tiempo: con el tope de 60 en una pantalla de 90 Hz son 2 refrescos (22 ms),
        // eso no es lento; lento es pasarse de eso (slowMs es para 60 Hz: 16,7 ms → 19,5 ms)
        const cap = capMs()
        const due = cap ? Math.max(refreshMs, Math.ceil((cap - QUALITY.slackMs) / refreshMs - 0.05) * refreshMs) : refreshMs
        const late = due * (QUALITY.slowMs / (1000 / 60))
        const avg = sum / n
        strikes = avg > late ? strikes + 1 : 0
        const took = sum
        sum = 0
        n = 0
        if (strikes >= QUALITY.strikes) {
            strikes = 0
            // muy lento (más del doble de lo que debería): baja dos escalones de una, pero a 30 solo desde el 2
            down(Math.min(level < 2 && avg > late * QUALITY.verySlowK ? level + 2 : level + 1, level >= 2 ? 3 : 2), now)
            return
        }
        if (trial && now >= trial.until) trial = null // la prueba salió bien: se queda en este escalón
        // holgado: cada cuadro llega a tiempo (con un margen chico); después de wait[level] así, prueba el de arriba
        good = avg <= due * QUALITY.goodK ? good + took : 0
        if (level > floor && good >= wait[level]) up(now)
    }
    const label = () => (level >= 1 ? ` · LOW${level >= 2 ? '+' : ''}` : '') + (capMs() >= QUALITY.lowCapMs - 1 ? ' · 30' : '')
    return { frame, skip, label, benchLevel, grace, get low() { return level >= 1 }, get level() { return level } }
})()
// ================= FPS =================
// Contador de cuadros por segundo, para medir en el celular si el juego anda fluido. Se prende con
// "📈 Mostrar FPS" en Opciones (se recuerda entre visitas) o con ?fps=1 en la dirección. Cuenta los
// cuadros que dibuja el navegador y cada medio segundo muestra los FPS y el cuadro más lento (ms):
// verde desde 50, amarillo de 30 a 49, rojo debajo de 30. Apagado no corre nada.
const FPS_KEY = 'titanhorde.fps'
// Joystick táctil: en el celular apoyás el dedo en cualquier parte del mapa y ahí aparece la base; arrastrando
// te movés hacia ese lado, en cualquier dirección, y más rápido cuanto más lejos del centro (con un margen chico que
// no mueve). Si el dedo se aleja más que el borde, la base lo sigue. Al soltar desaparece. Solo con el dedo o el
// lápiz: con el mouse y el teclado de la PC todo sigue igual.
const STICK = { radius: 56, dead: 0.15, full: 0.65, minPush: 0.35 }
const touchStick = (() => {
    let el = null
    let knob = null
    let wrap = null
    let id = null
    let ox = 0
    let oy = 0
    const place = () => {
        const r = wrap.getBoundingClientRect()
        el.style.left = `${ox - r.left}px`
        el.style.top = `${oy - r.top}px`
    }
    function release() {
        id = null
        state.stick = null
        if (el) {
            el.hidden = true
            if (knob) knob.style.transform = ''
        }
    }
    function move(x, y) {
        let vx = x - ox
        let vy = y - oy
        let d = Math.hypot(vx, vy)
        if (d > STICK.radius) { // la base sigue al dedo
            ox += vx * (1 - STICK.radius / d)
            oy += vy * (1 - STICK.radius / d)
            vx = x - ox
            vy = y - oy
            d = STICK.radius
            place()
        }
        if (knob) knob.style.transform = `translate(${Math.round(vx)}px, ${Math.round(vy)}px)`
        const m = d / STICK.radius
        state.stick = m < STICK.dead ? null : { x: vx / d, y: vy / d, push: stickPush(m) }
    }
    function init() {
        el = typeof document !== 'undefined' ? document.getElementById('touch-stick') : null
        wrap = el?.parentElement
        if (!el || !wrap) return
        knob = el.querySelector('.stick-knob')
        if (window.matchMedia?.('(pointer: coarse)').matches) document.body.classList.add('is-touch')
        wrap.addEventListener('pointerdown', (e) => {
            if (minimapTap(e)) return // tocar el minimapa lo agranda; con el grande abierto, cualquier toque lo cierra
            if (afkOn() || (state.demo && !state.demo.manual)) return // AFK y Demo automática: tocar el mapa no mueve al caballero
            if (e.pointerType === 'mouse') return
            document.body.classList.add('is-touch')
            if (id !== null || !inArena() || state.choice || state.options || state.over) return
            if (state.demo && !state.demo.manual) return
            if (e.target.closest?.('button, a, input, label, select, [role="dialog"]')) return
            e.preventDefault()
            id = e.pointerId
            ox = e.clientX
            oy = e.clientY
            place()
            el.hidden = false
            if (knob) knob.style.transform = ''
            try { wrap.setPointerCapture(e.pointerId) } catch (err) { /* nada */ }
        })
        wrap.addEventListener('pointermove', (e) => {
            if (e.pointerId !== id) return
            e.preventDefault()
            move(e.clientX, e.clientY)
        })
        for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
            wrap.addEventListener(type, (e) => { if (e.pointerId === id) release() })
        }
    }
    return { init, release }
})()
/** Cuánto empuja el joystick (0 a 1) según qué tan lejos del centro está el dedo (0 a 1 del radio). */
function stickPush(m) {
    if (m < STICK.dead) return 0
    return Math.min(1, STICK.minPush + (1 - STICK.minPush) * ((m - STICK.dead) / (STICK.full - STICK.dead)))
}
/** Toque o clic: abre el minimapa grande si fue sobre el minimapa, o lo cierra si ya estaba abierto. */
function minimapTap(e) {
    if (!inArena() || state.options || state.choice || state.over) return false
    if (e.target.closest?.('button, a, input, label, select, [role="dialog"]')) return false
    if (state.bigMap) {
        state.bigMap = false
        e.preventDefault()
        return true
    }
    const box = state.minimapBox
    if (!box) return false
    const r = dom.canvas.getBoundingClientRect()
    const x = ((e.clientX - r.left) * dom.canvas.width) / (r.width || 1)
    const y = ((e.clientY - r.top) * dom.canvas.height) / (r.height || 1)
    if (x < box.x || x > box.x + box.w || y < box.y || y > box.y + box.h) return false
    state.bigMap = true
    e.preventDefault()
    return true
}

/** Suelta todo: teclas apretadas y el joystick táctil (al pausar, elegir pieza, cambiar de pantalla). */
function clearInput() {
    state.bigMap = false
    state.pressed.clear()
    touchStick.release()
}

// ?perf=1 (para medir, no se ve en el juego normal): cuánto tarda en promedio por cuadro la lógica de la partida
// (update) y cada parte del dibujo; el contador de FPS muestra el total y las 4 partes que más pesan.
const PERF = (() => {
    const on = typeof location !== 'undefined' && /[?&]perf=1\b/.test(location.search)
    const sum = new Map()
    const add = (name, ms) => sum.set(name, (sum.get(name) || 0) + ms)
    /** Promedios por cuadro de los últimos `frames` cuadros, y vuelve a cero. */
    function report(frames) {
        if (!frames) return ''
        const draw = sum.get('draw') || 0 // el total del dibujo (las partes van adentro)
        const parts = []
        for (const [k, v] of sum) { if (k !== 'update' && k !== 'draw') parts.push([k, v]) }
        parts.sort((a, b) => b[1] - a[1])
        const f = (v) => (v / frames).toFixed(2)
        const txt = `upd ${f(sum.get('update') || 0)} · draw ${f(draw)} ms | ` + parts.slice(0, 4).map(([k, v]) => `${k} ${f(v)}`).join(' · ')
            + ` | ${state.enemies?.length || 0} bichos · ${dom.sprites?.children.length || 0} DOM`
        sum.clear()
        return txt
    }
    // sin tocar draw(): con ?perf=1 cada función de dibujo se envuelve con un cronómetro (son funciones globales)
    if (on) {
        const names = ['drawOutside', 'drawArena', 'drawArenaEdge', 'drawBridge', 'drawFood', 'drawGems', 'drawLoot', 'drawBlades',
            'drawProjectiles', 'drawStrikes', 'drawShadowKnight', 'drawDashes', 'drawMelee', 'drawStab', 'drawBursts', 'drawWingFx',
            'drawBlind', 'drawDamageNumbers', 'drawLowHp', 'drawMinimap', 'placeTopBadge', 'overlayBegin', 'drawBossBar',
            'drawBossIntro', 'drawHurtNumbers', 'drawMapIntro', 'draw',
            // la lógica de la partida, por partes (van adentro de upd)
            'afkThink', 'wrapWorld', 'waveRules', 'healTailRules', 'gemRules', 'matchRules', 'updateCombat', 'lowHpRules', 'angelRules',
            'demoDeathRules', 'demoGodRules', 'updateMapStatus', 'updateUltimateButton', 'updateXpBar', 'updateRollButton']
        for (const name of names) {
            const fn = globalThis[name]
            if (typeof fn !== 'function') continue
            globalThis[name] = function (...args) {
                const t = performance.now()
                try { return fn.apply(this, args) } finally { add(name, performance.now() - t) }
            }
        }
        for (const [cls, label] of [[Foe, 'enemies'], [Champion, 'player']]) {
            const fn = cls.prototype.draw
            cls.prototype.draw = function (...args) {
                const t = performance.now()
                try { return fn.apply(this, args) } finally { add(label, performance.now() - t) }
            }
        }
    }
    // ?skip=drawWingFx,drawStab (solo para medir): esas funciones de dibujo no hacen nada
    const skip = typeof location !== 'undefined' ? (new URLSearchParams(location.search).get('skip') || '').split(',').filter(Boolean) : []
    for (const name of skip) {
        if (name === 'enemies' || name === 'player') { (name === 'enemies' ? Foe : Champion).prototype.draw = function () {}; continue }
        if (typeof globalThis[name] === 'function') globalThis[name] = function () {}
    }
    return { on, add, report }
})()

// ?bench=1 (solo para medir en un celular): corre la Demo y cada 3 s apaga una parte (efectos, ratas, números, el
// caballero de la página, el piso, los carteles de arriba), con la partida completa entre medio para comparar. Al
// final muestra cuánto tardó el cuadro en cada caso (ms) y cuánto de eso fue JavaScript. Sin tope de cuadros.
const BENCH = (() => {
    const on = typeof location !== 'undefined' && /[?&]bench=1\b/.test(location.search)
    if (!on) return { on }
    const FX = ['drawStab', 'drawDashes', 'drawBursts', 'drawWingFx', 'drawMelee', 'drawStrikes', 'drawProjectiles', 'drawBlades', 'drawShadowKnight']
    const parts = {
        efectos: FX,
        ratas: ['enemies'],
        numeros: ['drawDamageNumbers', 'drawHurtNumbers'],
        piso: ['drawArena', 'drawOutside'],
        caballero: ['dom:sprites'],
        carteles: ['dom:hud'],
        'media resolucion': ['res'],
        'con brillos': ['glow'],
    }
    const order = ['todo', 'efectos', 'todo', 'ratas', 'todo', 'numeros', 'todo', 'caballero', 'todo', 'piso', 'todo', 'carteles', 'todo', 'media resolucion', 'todo', 'con brillos', 'todo']
    const PHASE_MS = 3000
    const SETTLE_MS = 600
    const saved = new Map()
    const res = []
    let i = -1, at = 0, sum = 0, js = 0, n = 0, last = 0
    function hud(off) {
        const wrap = dom.canvas?.parentElement
        if (!wrap) return
        for (const el of wrap.children) {
            if (el === dom.canvas || el.id === 'map-intro' || el.id === 'fps-meter' || el === dom.sprites) continue
            el.style.visibility = off ? 'hidden' : ''
        }
    }
    function apply(name, off) {
        for (const k of parts[name] || []) {
            if (k === 'dom:sprites') { if (dom.sprites) dom.sprites.style.display = off ? 'none' : ''; continue }
            if (k === 'dom:hud') { hud(off); continue }
            if (k === 'res') { state.renderK = off ? 0.5 : 1; resizeCanvas(); continue }
            if (k === 'glow') { quality.benchLevel(off ? 0 : 1); continue }
            if (k === 'enemies') {
                if (off) { saved.set(k, Foe.prototype.draw); Foe.prototype.draw = function () {} } else if (saved.has(k)) Foe.prototype.draw = saved.get(k)
                continue
            }
            if (off) { saved.set(k, globalThis[k]); globalThis[k] = function () {} } else if (saved.has(k)) globalThis[k] = saved.get(k)
        }
    }
    function next(ts) {
        if (i >= 0) {
            apply(order[i], false)
            res.push({ name: order[i], ms: n ? sum / n : 0, js: n ? js / n : 0 })
        }
        i++
        at = 0
        sum = js = n = 0
        if (i === 0) quality.benchLevel(1) // la prueba mide con la calidad que usa un celular que no da (LOW)
        if (i < order.length) apply(order[i], true)
    }
    /** Lo llama la partida en cada cuadro que dibuja: ts (del cuadro) y cuánto JavaScript llevó. */
    // el tiempo de cada parte cuenta solo mientras se juega: si el caballero muere y la Demo vuelve a empezar, la
    // medición se pausa (la caída, el cartel del mapa) y sigue después, con la misma parte apagada
    function frame(ts, jsMs) {
        // durante la medición el caballero no muere (Andres: en el celular moría antes de terminar): si baja de 60% de
        // vida, se cura entero
        const p = state.player
        if (i < order.length && p && !p.dead && p.hp < p.maxHp * 0.6) p.hp = p.maxHp
        const playing = state.demo && !state.over && !introHold() && !state.player?.dead
        if (i >= order.length || !playing) { last = 0; return }
        if (i < 0 || at >= PHASE_MS) next(ts)
        if (i >= order.length) return
        if (last) {
            const d = ts - last
            at += d
            if (at > SETTLE_MS) { sum += d; js += jsMs; n++ }
        }
        last = ts
    }
    function report() {
        if (i < order.length) return `bench ${Math.max(0, i + 1)}/${order.length}: ${order[i] === 'todo' || order[i] === 'media resolucion' || order[i] === 'con brillos' ? order[i] : 'sin ' + order[i]}`
        const base = res.filter((r) => r.name === 'todo')
        const b = base.reduce((a, r) => a + r.ms, 0) / (base.length || 1)
        const bj = base.reduce((a, r) => a + r.js, 0) / (base.length || 1)
        const rows = res.filter((r) => r.name !== 'todo').map((r) => `${r.name === 'media resolucion' || r.name === 'con brillos' ? '' : 'sin '}${r.name}: ${r.ms.toFixed(1)} ms (js ${r.js.toFixed(1)})`)
        return [`BENCH todo (LOW): ${b.toFixed(1)} ms (js ${bj.toFixed(1)})`, ...rows].join('\n')
    }
    return { on, frame, report, get done() { return i >= order.length } }
})()

const fpsMeter = (() => {
    let on = false
    let raf = null
    let frames = 0
    let since = 0
    let prev = 0
    let worst = 0
    const meter = () => document.getElementById('fps-meter')
    let drawn = -1
    function tick(now) {
        raf = requestAnimationFrame(tick)
        // v0.33: en la partida cuenta los cuadros que dibujó el juego (con el tope de 60, una pantalla de 120 Hz
        // dibuja uno de cada dos), no los de la pantalla
        if (state.rafId && state.drawCount === drawn) return
        drawn = state.drawCount
        if (prev) worst = Math.max(worst, now - prev)
        prev = now
        frames++
        if (!since) since = now
        const dt = now - since
        if (dt < 500) return
        const fps = Math.round((frames * 1000) / dt)
        const el = meter()
        if (el) {
            el.textContent = BENCH.on ? `${fps} FPS · ${Math.round(worst)} ms\n${BENCH.report()}` : `${fps} FPS · ${Math.round(worst)} ms` + quality.label() + (PERF.on ? ` · ${PERF.report(frames)}` : '')
            if (BENCH.on) el.style.whiteSpace = 'pre'
            el.classList.toggle('is-mid', fps >= 30 && fps < 50)
            el.classList.toggle('is-low', fps < 30)
        }
        frames = 0
        since = now
        worst = 0
    }
    function set(value, save = true) {
        on = Boolean(value)
        if (save) {
            try { localStorage.setItem(FPS_KEY, on ? 'on' : 'off') } catch (e) { /* sin localStorage */ }
        }
        document.querySelectorAll('[data-fps-toggle]').forEach((box) => (box.checked = on))
        const el = meter()
        if (el) {
            el.hidden = !on
            if (on) el.textContent = '… FPS'
        }
        cancelAnimationFrame(raf)
        raf = null
        frames = 0
        since = 0
        prev = 0
        worst = 0
        if (on) raf = requestAnimationFrame(tick)
    }
    function init() {
        let saved = false
        try { saved = localStorage.getItem(FPS_KEY) === 'on' } catch (e) { /* sin localStorage */ }
        const fromUrl = new URLSearchParams(location.search).get('fps') === '1' || PERF.on || BENCH.on
        document.querySelectorAll('[data-fps-toggle]').forEach((box) => box.addEventListener('change', () => set(box.checked)))
        set(saved || fromUrl, false)
    }
    return { init, set, get on() { return on } }
})()

// ================= PANTALLA COMPLETA Y APP =================
// Botón "⛶ Pantalla completa" (menú y Opciones) con la Fullscreen API. Donde el navegador no la tiene
// (iPhone) o el juego ya abre como app instalada sin barra, el botón no aparece.
const fullscreen = (() => {
    const docEl = document.documentElement
    const supported = () => Boolean(docEl.requestFullscreen || docEl.webkitRequestFullscreen) && (document.fullscreenEnabled ?? document.webkitFullscreenEnabled ?? true) !== false
    const current = () => document.fullscreenElement || document.webkitFullscreenElement || null
    const installed = () => {
        try { return Boolean(navigator.standalone) || matchMedia('(display-mode: standalone)').matches || (matchMedia('(display-mode: fullscreen)').matches && !current()) } catch (e) { return false }
    }
    function paint() {
        const on = Boolean(current())
        const show = supported() && (on || !installed())
        document.querySelectorAll('[data-fullscreen]').forEach((btn) => {
            btn.hidden = !show
            btn.dataset.i18n = on ? 'fullscreen.exit' : 'fullscreen.enter'
            btn.textContent = I18n.t(btn.dataset.i18n)
            btn.setAttribute('aria-pressed', String(on))
        })
    }
    function toggle() {
        try {
            if (current()) {
                const exit = document.exitFullscreen || document.webkitExitFullscreen
                exit?.call(document)?.catch?.(() => {})
            } else {
                const req = docEl.requestFullscreen || docEl.webkitRequestFullscreen
                req?.call(docEl, { navigationUI: 'hide' })?.catch?.(() => {})
            }
        } catch (e) { /* el navegador no dejó: queda como estaba */ }
    }
    function init() {
        document.querySelectorAll('[data-fullscreen]').forEach((btn) => btn.addEventListener('click', toggle))
        document.addEventListener('fullscreenchange', paint)
        document.addEventListener('webkitfullscreenchange', paint)
        I18n.onChange?.(paint)
        paint()
    }
    return { init, toggle, get on() { return Boolean(current()) } }
})()

/** Service worker: hace instalable el juego. No se registra dentro de un marco (vista previa) ni sin https. */
function registerApp() {
    try {
        if (!('serviceWorker' in navigator) || window.top !== window || !window.isSecureContext) return
        navigator.serviceWorker.register('./sw.js').catch(() => { /* sin service worker: el juego anda igual */ })
    } catch (e) { /* nada */ }
}

/**
 * Consejos (Andres v0.27: "quitá ese texto largo, poné un texto que se vaya desplazando con consejos"): abajo del mapa,
 * un consejo por vez entra por la derecha, se queda a la vista (si no entra en la pantalla, se corre despacio para
 * leerlo entero) y sale por la izquierda; después viene el siguiente. Cubren lo que decía la línea de controles.
 */
const TIPS = [
    () => L('Move with the arrows or WASD. On a phone, drag your finger on the map.', 'Movete con las flechas o WASD. En el celular, arrastrá el dedo por el mapa.', '矢印キーかWASDで移動。スマホではマップの上を指でドラッグ。'),
    () => L('The sword hits the nearest rat by itself: you just move.', 'La espada le pega sola a la rata más cercana: vos solo movete.', '剣は一番近いネズミを自動で攻撃。あなたは動くだけ。'),
    () => L('<kbd>Space</kbd> or ⚡: class skill when its bar is full. It calls the divine guardian.', '<kbd>Espacio</kbd> o ⚡: habilidad de clase cuando su barra está llena. Llama al guardián divino.', '<kbd>Space</kbd> か ⚡：ゲージが満タンでクラススキル。聖なる守護者を呼ぶ。'),
    () => L('<kbd>Shift</kbd> or 🌀: roll to get out of a pile of rats.', '<kbd>Shift</kbd> o 🌀: rodá para salir de un montón de ratas.', '<kbd>Shift</kbd> か 🌀：ローリングでネズミの群れから離れる。'),
    () => L('When you level up, pick a gear piece with <kbd>1</kbd>, <kbd>2</kbd> or <kbd>3</kbd>.', 'Al subir de nivel elegís una pieza de equipo con <kbd>1</kbd>, <kbd>2</kbd> o <kbd>3</kbd>.', 'レベルアップしたら <kbd>1</kbd>・<kbd>2</kbd>・<kbd>3</kbd> で装備を選ぶ。'),
    () => L('🍗 Only chicken legs heal you.', '🍗 Solo los muslos de pollo te curan.', '🍗 回復できるのは骨付きチキンだけ。'),
    () => L('Colored rats leave effects: ice freezes you and fire burns you.', 'Las ratas de color dejan efectos: el hielo te congela y el fuego te quema.', '色付きのネズミは効果を残す：氷は凍らせ、炎は燃やす。'),
    () => L('Walk near the gems to collect experience.', 'Pasá cerca de las gemas para juntar experiencia.', '宝石の近くを通って経験値を集める。'),
    () => L('At 15:00 the boss arrives: keep some health for the end.', 'A los 15:00 llega el jefe: guardá vida para el final.', '15:00 でボスが来る：最後のために体力を残そう。'),
    () => L('<kbd>Tab</kbd> opens the big minimap.', '<kbd>Tab</kbd> abre el minimapa grande.', '<kbd>Tab</kbd> で大きなミニマップ。'),
    () => L('<kbd>M</kbd> or 🔊 turns the sound on or off. <kbd>Esc</kbd> opens Options.', '<kbd>M</kbd> o 🔊 prende o apaga el sonido. <kbd>Esc</kbd> abre las Opciones.', '<kbd>M</kbd> か 🔊 でサウンドのオン・オフ。<kbd>Esc</kbd> でオプション。'),
    () => L('Every match adds Master Lv. XP, which unlocks items in the Inventory.', 'Cada partida suma XP de Master Lv., que desbloquea cosas del Inventario.', '毎試合 Master Lv. の経験値が増え、インベントリのアイテムが解放される。'),
]
const TIP = { inMs: 700, holdMs: 4200, readPxS: 55, outMs: 700, gapMs: 400 }
const TIP_EMO = /((?:\p{Extended_Pictographic}|[\u2600-\u27BF\u2B50])\uFE0F?(?:\u200D\p{Extended_Pictographic}\uFE0F?)*)/gu
function startTips() {
    const el = document.getElementById('tips-text')
    const track = el?.parentElement
    if (!el || !track || !el.animate) return
    let i = 0
    let timer = 0
    const calm = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const next = () => {
        clearTimeout(timer)
        const w = track.clientWidth
        if (!w) { timer = setTimeout(next, 1000); return } // la partida no está a la vista: espera
        el.innerHTML = TIPS[i % TIPS.length]().replace(TIP_EMO, '<span class="tips-emo">$1</span>') // íconos más grandes (Andres)
        i++
        const tw = el.scrollWidth
        const rest = tw <= w ? Math.round((w - tw) / 2) : 0 // si entra, queda centrado
        const end = tw <= w ? rest : w - tw // si no entra, se corre hasta mostrar el final
        const tx = (x) => ({ transform: `translate(${x}px, -50%)` })
        el.getAnimations?.().forEach((a) => a.cancel())
        if (calm()) { // sin movimiento: cambia de consejo y listo
            el.style.transform = `translate(${rest}px, -50%)`
            timer = setTimeout(next, TIP.holdMs + 2500)
            return
        }
        const read = (Math.abs(end - rest) / TIP.readPxS) * 1000
        const total = TIP.inMs + TIP.holdMs + read + TIP.outMs
        let t = 0
        const at = (ms) => (t += ms) / total
        const anim = el.animate([
            { ...tx(w), offset: 0, easing: 'ease-out' },
            { ...tx(rest), offset: at(TIP.inMs) },
            { ...tx(rest), offset: at(TIP.holdMs * 0.4) },
            { ...tx(end), offset: at(read) },
            { ...tx(end), offset: at(TIP.holdMs * 0.6), easing: 'ease-in' },
            { ...tx(-tw - 20), offset: 1 },
        ], { duration: total, fill: 'forwards' })
        anim.onfinish = () => { timer = setTimeout(next, TIP.gapMs) }
    }
    next()
}

function init() {
    let ready = null
    try { ready = warmUp() } catch (e) { /* sin precarga: todo se carga cuando aparece, como antes */ } // v0.31: hojas de sprites y arenas, mientras corre la barra de carga
    setupHowto()
    setupSoundButton()
    setupOptions()
    heroKnight.start()
    menuBackground.start()
    setupControls()
    // Nueva partida abre partida nueva / Nueva partida+ (y después los niveles); Demo arranca directo
    dom.modeButtons.forEach((btn) => btn.addEventListener('click', () => (btn.dataset.mode === 'single' ? runSelect.open() : btn.dataset.mode === 'afk' && screens.afk ? afkSelect.open()
        : btn.dataset.mode === 'demoplay' ? (ENABLE_DEMO_PLAY && secretDemo.tap(btn)) : btn.dataset.mode === 'buy' ? buyCard.tap(btn) : btn.dataset.mode === 'ngplus' && btn.classList.contains('is-locked') ? ngLockedCard.tap(btn) : btn.dataset.mode === 'full' && ENABLE_FULL_MODE ? secretFull.tap(btn) : startGame(btn.dataset.mode))))
    levelSelect.setup()
    runSelect.setup()
    classSelect.setup()
    afkSelect.setup()
    dom.levelDown.addEventListener('click', () => stepLevel(-1))
    dom.levelUp.addEventListener('click', () => stepLevel(1))
    dom.leaveButton.addEventListener('click', goToMenu)
    dom.skipButton?.addEventListener('click', skipAhead)
    // Inventario: armaduras, espada, escudo y alas que se desbloquean con el master level (reemplaza al botón Paladín / Clásica)
    invDialog.init()
    try { skillsDialog.init() } catch (_) { /* es solo de muestra: si falla, el menú sigue igual */ }
    try { wikiDialog.init() } catch (_) { /* la Wiki es solo texto: si falla, el menú sigue igual */ }
    try { tcDialog.init() } catch (_) { /* Titan Coins es solo de muestra: si falla, el menú sigue igual */ }
    try { wipeDialog.init() } catch (_) { /* si falla, Opciones sigue igual */ }
    dom.reviveChest?.addEventListener('click', reviveTap)
    dom.againButton?.addEventListener('click', () => dom.againButton.dataset.revive === '1' ? revivePlayer() : state.demo ? startGame(state.demo.manual ? 'demoplay' : 'demo') : startGame(state.afk ? 'afk' : state.full ? 'full' : 'single', Number(dom.againButton.dataset.ng) || 0))
    updateNgCard()
    fpsMeter.init()
    fullscreen.init()
    touchStick.init()
    document.querySelectorAll('[data-version]').forEach((el) => { el.textContent = `v${GAME_VERSION} alpha` })
    adminMode.init()
    xmasDecor()
    xmasBurst.init()
    try { rankCard.init() } catch (_) { /* la tarjeta es un adorno: si falla, el menú sigue igual */ }
    I18n.onChange?.(xmasDecor)
    nickDialog.init()
    menuSizes.init()
    registerApp()
    // idioma: al cambiarlo se vuelven a escribir los textos que arma el juego (los del HTML los cambia I18n)
    setupLanguage(() => {
        updateNgCard()
        invDialog.refresh()
        skillsDialog.refresh()
        wikiDialog.refresh()
        tcDialog.refresh()
        wipeDialog.refresh()
        nickDialog.refresh()
        classSelect.refreshButton()
        if (state.player) updateGearBar()
        state.message = null
        if (inArena()) updateMapStatus()
    })
    dom.menuButton?.addEventListener('click', goToMenu)
    startTips() // consejos que se desplazan abajo del mapa (v0.27)
    // ?demo=1 en la URL arranca la demo directo, sin tocar nada; recién cuando se va la pantalla de "Conectando al
    // servidor" (v0.30, Andres), así la música, el cartel del mapa y el reloj no empiezan detrás de la barra
    if (demoLink()) (window.TitanBoot?.whenShown ?? ((fn) => fn()))(() => startGame('demo'))
    // la primera vez (Andres v0.27): con el nickname ya puesto y sin clase guardada, se elige la clase antes del lobby
    else if (NICK && !playerClass.chosen) classSelect.open()
    return ready // la barra de "Conectando al servidor" espera a que esté todo listo
}

// arranca cuando la persona aprieta "Conectar al servidor" (v0.28, Andres); sin esa pantalla, enseguida
if (window.TitanBoot) window.TitanBoot.start(init)
else init()
