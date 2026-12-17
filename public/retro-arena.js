'use strict'

// ================= CONFIG =================
const SPEED = 0.125 // fracción del mapa por segundo
const SIZE = 0.05 // tamaño del campeón relativo al mapa (igual que en el servidor)
// Cámara al estilo survivor: tu campeón siempre en el centro de la pantalla y el mundo se mueve alrededor.
// El canvas ocupa todo el espacio libre (vertical u horizontal) y el mundo siempre es más grande que la vista.
const WORLD_MIN = 1000 // px: en un celular la arena mide unas 2,5 pantallas de ancho
const WORLD_MAX = 2600
/** Tamaño en px del ancho del mundo para una vista de w × h. */
const worldScale = (w, h) => Math.round(Math.min(WORLD_MAX, Math.max(WORLD_MIN, Math.min(w, h) * 2.2, w * 1.15, (h / Terrain.MAP_H) * 1.15)))
const SPRITE_ZOOM = 1.84 // los campeones se dibujan más grandes que su caja de colisión; los pies quedan en el mismo lugar

// Ciclo de 4 elementos (en public/combat.js): fuego > naturaleza > rayo > agua > fuego (+50% contra el débil)
// Sombra queda afuera por ahora: se guarda para los jefes.
const ELEMENTS = {
    FIRE: { icon: '🔥', label: 'Fire', beats: Combat.BEATS.FIRE },
    WATER: { icon: '💧', label: 'Water', beats: Combat.BEATS.WATER },
    NATURE: { icon: '🌿', label: 'Nature', beats: Combat.BEATS.NATURE },
    LIGHTNING: { icon: '⚡', label: 'Lightning', beats: Combat.BEATS.LIGHTNING },
}
/** Leyenda chica del ciclo: 🔥›🌿›⚡›💧›🔥 */
const CYCLE_ORDER = ['FIRE', 'NATURE', 'LIGHTNING', 'WATER']
const CYCLE_TEXT = [...CYCLE_ORDER, CYCLE_ORDER[0]].map((e) => ELEMENTS[e].icon).join('›')
const ADV_PCT = Math.round((Combat.ADVANTAGE - 1) * 100)

// Nombres de las arenas: una por elemento y la neutra, donde arranca toda partida (sin bonificación)
const ARENAS = {
    NEUTRAL: { icon: '🏛️', label: 'Neutral' },
    ...Object.fromEntries(Object.entries(ELEMENTS).map(([k, { icon, label }]) => [k, { icon, label }])),
}

// Un solo personaje: el caballero. No tiene elemento (sus bolas son de luz) y no recibe bonificación de arena.
const KNIGHT = { name: 'Knight', element: 'HOLY' }

// Modo Play: tu elemento sale de tu equipo (el que más se repite; si empatan, el de la última pieza).
// Sin equipo tirás bolas de luz (neutras). Cada subida de nivel ofrece 3 piezas al azar, cada una de un elemento.
// Los orbes del mapa son un bufo: durante BUFF.ms tus bolas son de ese elemento y pegan +50%, con aura de su color.
// Quien comparte el elemento de la arena (vos o un enemigo) pega Combat.MAP_DAMAGE_BONUS más (+20%):
// para vos cuenta el elemento de tus bolas (el del bufo mientras dure; si no, el de tu equipo).
const PLAYER_ELEMENTS = Object.keys(ELEMENTS)
const BONUS_PCT = Math.round((Combat.MAP_DAMAGE_BONUS - 1) * 100)
const ARENA_WARN_MS = 3000 // el marco titila con el color que viene 3 s antes de que cambie la arena
const BUFF = { ms: 12000, power: 1.5 } // orbe: 12 s de +50% de daño
const BUFF_PCT = Math.round((BUFF.power - 1) * 100)
const GEAR_SLOTS = {
    weapon: { icon: '⚔️', label: 'Sword' },
    shield: { icon: '🛡️', label: 'Shield' },
    helmet: { icon: '⛑️', label: 'Helmet' },
    armor: { icon: '🧥', label: 'Armor' },
    gloves: { icon: '🧤', label: 'Gloves' },
    pants: { icon: '👖', label: 'Pants' },
    boots: { icon: '🥾', label: 'Boots' },
}
const GEAR_CHOICES = 3
// Rodada (Shift o el botón 🌀): se tira por el piso hacia donde mira y es inmune al daño mientras rueda
// La recarga baja con el nivel: 10 s en el nivel 1 y 4 s en el máximo (nivel 10)
const ROLL = { ms: 400, cooldownMs: [10000, 4000], speed: SPEED * 2.6 }
const rollCooldown = (level) => {
    const t = clamp(((level || 1) - 1) / (DEMO.maxLevel - 1), 0, 1)
    return Math.round(ROLL.cooldownMs[0] - (ROLL.cooldownMs[0] - ROLL.cooldownMs[1]) * t)
}
// Sonido (public/audio.js): música tranquila y efectos generados con Web Audio. Si no está, todo sigue sin sonido.
const sound = typeof Sound !== 'undefined' ? Sound : null
// Parry (Espacio o el botón 🛡️): 0,25 s en los que una bola enemiga que te llega se devuelve al enemigo más
// cercano, con +50% de daño. Recarga igual que la rodada: 10 s en el nivel 1, baja parejo hasta 4 s en el 10,
// con una barrita celeste debajo de la amarilla de la rodada.
const PARRY = { ms: 250, reach: 0.075, power: 1.5, hitstopMs: 70, fxMs: 450 }
const parryCooldown = (level) => rollCooldown(level)
const STEP_MS = 300 // un paso cada 0,3 s mientras camina (dos por vuelta de la animación de correr)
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
const SHEET = {
    frameW: 84,
    frameH: 78,
    frames: 8,
    feet: 0.81, // dónde quedan los pies dentro del cuadro (de arriba hacia abajo)
    anims: {
        idle: { row: 0, ms: 110, loop: true },
        run: { row: 1, ms: 75, loop: true },
        attack: { row: 2, ms: 50 }, // al disparar una bola (lanza un hechizo)
        ultimate: { row: 3, ms: 70 }, // al lanzar el ultimate (giro)
        hit: { row: 4, ms: 45 },
        die: { row: 5, ms: 110 },
        roll: { row: 6, ms: 50 }, // rodada del pack (8 cuadros en 0,4 s)
    },
}
// La armadura mejora con el nivel: 1 la original, 2 acero pulido, 3 blanca y dorada (con alas), 4 dorada (alas grandes)
const ARMOR_STAGES = [1, 5, 15, 30] // nivel desde el que se ve cada etapa
const WINGS_FROM = 15
const stageFor = (level) => ARMOR_STAGES.filter((from) => level >= from).length
const sheetOf = (stage) => `./assets/champions/knight-${stage}.png?v=roll` // ?v: que el navegador baje la hoja nueva (con la rodada)
/** Tamaño de las alas: 0 sin alas, 1 al salir (nivel 15), 1,6 con la armadura dorada y un poco más hasta el 40. */
const wingSize = (level) => (level < WINGS_FROM ? 0 : level < ARMOR_STAGES[3] ? 1 + (level - WINGS_FROM) * 0.02 : 1.4 + (Math.min(level, Combat.MAX_LEVEL) - ARMOR_STAGES[3]) * 0.03)
// En la demo la progresión va comprimida hasta el nivel 10 (ver DEMO); en el juego normal, la de arriba
const lookStage = (level) => (state.practice ? DEMO.armor.filter((from) => level >= from).length : stageFor(level))
const lookWings = (level) => {
    if (!state.practice) return wingSize(level)
    if (level < DEMO.wingsFrom) return 0
    const k = Math.min(1, (level - DEMO.wingsFrom) / (DEMO.maxLevel - DEMO.wingsFrom))
    return 1 + k * (wingSize(Combat.MAX_LEVEL) - 1) // de alas chicas en el 5 a las del nivel 40 en el 10
}
const lookWingsMax = () => wingSize(Combat.MAX_LEVEL) // las del nivel máximo (las mismas que en el 10 de la práctica)
const animMs = (name) => SHEET.anims[name].ms * SHEET.frames
/** Ángulo de pantalla (radianes, y hacia abajo) → fila de dirección del pack. */
const dirRow = (angle) => (((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8)

// ================= DOM =================
const $ = (id) => document.getElementById(id)
const screens = {
    mode: $('select-mode'),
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
    elementButton: $('element-button'),
    gearPick: $('gear-pick'),
    gearCards: $('gear-pick-cards'),
    gearBar: $('gear-bar'),
    rollButton: $('roll-button'),
    parryButton: $('parry-button'),
    leaveButton: $('leave-button'),
    canvas: $('map'),
    sprites: $('map-sprites'),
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
    orbs: [], // orbes de bufo para juntar (modo Play)
    picks: 0, // subidas de nivel con pieza por elegir
    choice: null, // piezas que se ofrecen ahora (la partida queda en pausa)
    pausedMs: 0, // tiempo total en pausa (ver clock)
}

// ================= UTILIDADES =================
const clamp = (v, min, max) => Math.min(Math.max(v, min), max)

// Las 5 arenas (una por elemento) se dibujan con código (public/arena-art.js), en pixel art, a partir de
// la grilla de cada mapa en terrain.js. Se arman unos cuadros con la lava/agua/etc. en distintas posiciones.
const ARENA_FRAMES = 4
const ARENA_FRAME_MS = 220
const MAP_TRANSITION_MS = 900
const arenaFramesCache = {}
function getArenaFrames(mapId = state.mapId) {
    let arenaFrames = arenaFramesCache[mapId]
    if (!arenaFrames) {
        arenaFrames = arenaFramesCache[mapId] = []
        for (let phase = 0; phase < ARENA_FRAMES; phase++) {
            const art = ArenaArt.render(Terrain.MAPS[mapId].grid, phase, mapId)
            const canvas = document.createElement('canvas')
            canvas.width = art.width
            canvas.height = art.height
            canvas.getContext('2d').putImageData(new ImageData(art.data, art.width, art.height), 0, 0)
            arenaFrames.push(canvas)
        }
    }
    return arenaFrames
}

function showScreen(name) {
    Object.entries(screens).forEach(([key, el]) => el.classList.toggle('is-active', key === name))
    window.scrollTo({ top: 0 })
    // en la partida la pantalla queda fija (sin scroll); en los menús vuelve el scroll
    document.documentElement.classList.toggle('in-game', name === 'map')
    document.body.classList.toggle('in-game', name === 'map')
    menuBackground.refresh() // durante la partida el fondo se queda quieto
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
        const n = 48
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
const WING_FILL = [[14, 8, 18], [26, 13, 32], [40, 19, 44], [58, 24, 52], [78, 30, 58]]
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
    // qué pluma (la de más arriba) cubre cada píxel
    const label = new Int16Array(w * h).fill(-1)
    for (const f of feathers) {
        f.box = f.pts.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [Infinity, Infinity, -Infinity, -Infinity])
    }
    for (let py = 0; py < h; py++) {
        for (let px = 0; px < w; px++) {
            const x = px + ox + 0.5
            const y = py + oy + 0.5
            for (let f = feathers.length - 1; f >= 0; f--) {
                const [x0, y0, x1, y1] = feathers[f].box
                if (x < x0 || x > x1 || y < y0 || y > y1) continue
                if (inside(feathers[f].pts, x, y)) { label[py * w + px] = f; break }
            }
        }
    }
    const data = new Uint8ClampedArray(w * h * 4)
    const put = (px, py, [r, g, b], a = 255) => {
        if (px < 0 || py < 0 || px >= w || py >= h) return
        const o = (py * w + px) * 4
        data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = a
    }
    const edge = bright ? [226, 58, 80] : [184, 36, 60]
    for (let py = 0; py < h; py++) {
        for (let px = 0; px < w; px++) {
            const f = label[py * w + px]
            if (f < 0) continue
            const n = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => {
                const qx = px + dx
                const qy = py + dy
                return qx < 0 || qy < 0 || qx >= w || qy >= h ? -1 : label[qy * w + qx]
            })
            // contorno de afuera: rojo donde le da la luz (arriba), casi negro en el resto, como el sprite
            if (n[3] === -1) { put(px, py, edge); continue }
            if (n.includes(-1)) { put(px, py, [8, 3, 10]); continue }
            if (n.some((m) => m !== f)) { put(px, py, [10, 4, 12]); continue } // separación entre plumas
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
        for (const [p, q] of [[a, b], [b, c]]) line(p, q, (x, y) => { put(x, y, [16, 8, 20]); put(x + 1, y, [16, 8, 20]); put(x, y + 1, [16, 8, 20]) })
        for (const [p, q] of [[a, b], [b, c]]) line(p, q, (x, y) => put(x, y, bright ? [150, 40, 58] : [118, 30, 48]))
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
function drawWings(c, cx, sy, d, size, t) {
    if (!size) return
    const step = Math.floor(t * WING_FPS) % WING_STEPS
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
    c.drawImage(sprite.canvas, Math.round(cx + sprite.ox * px), Math.round(sy + sprite.oy * px), Math.round(sprite.w * px), Math.round(sprite.h * px))
    c.imageSmoothingEnabled = smooth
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
        const nx = clamp(this.x + this.vx * dt, 0, 1 - this.size)
        const ny = clamp(this.y + this.vy * dt, 0, Terrain.MAP_H - this.size)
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

        // alas detrás del caballero (los hombros quedan a media altura del cuadro de la hoja)
        if (!this.dead) drawWings(ctx, cx, feet - s * vs * 1.35 * 0.43, s * vs, lookWings(this.level), view.time / 1000)

        // en Play el aura aparece solo con el bufo de un orbe, del color de su elemento; en la demo, según el nivel
        const buff = buffOf(this, view.time)
        const aura = this.dead ? 0 : buff ? Math.max(1, auraScale(this.level)) : state.waves && this === state.player ? 0 : auraScale(this.level)
        if (aura) drawEnergyAura(cx, feet, s * vs, aura, AURA_COLORS[buff ? buff.element : this.element], view.time / 1000, this.seed)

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

        ctx.fillStyle = 'rgba(0,0,0,.35)'
        ctx.beginPath()
        ctx.ellipse(cx, feet, s * 0.35, s * 0.08, 0, 0, Math.PI * 2)
        ctx.fill()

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
            const bar = document.createElement('div')
            bar.className = 'hp-bar'
            bar.appendChild(document.createElement('div'))
            const ult = document.createElement('div') // carga del ultimate, debajo de la vida
            ult.className = 'ult-bar'
            ult.appendChild(document.createElement('div'))
            const rollBar = document.createElement('div') // recarga de la rodada, debajo del ultimate
            rollBar.className = 'roll-bar'
            rollBar.appendChild(document.createElement('div'))
            const parryBar = document.createElement('div') // recarga del parry, debajo de la rodada (celeste)
            parryBar.className = 'roll-bar parry-bar'
            parryBar.appendChild(document.createElement('div'))
            tag.append(label, bar, ult, rollBar, parryBar)
            this.el.append(img, tag)
        }
        if (!this.el.isConnected) dom.sprites.appendChild(this.el)
        this.el.dataset.frame = view.frame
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
        // el cuadro de la hoja se escala para que el caballero mida lo mismo que los campeones de antes,
        // con los pies apoyados en el suelo y centrado
        const h = d * 1.35
        const w = h * (SHEET.frameW / SHEET.frameH)
        const z = h / SHEET.frameH // escala de la hoja
        img.style.width = `${w * k}px`
        img.style.height = `${h * k}px`
        img.style.backgroundSize = `${SHEET.frameW * SHEET.frames * z * k}px auto`
        img.style.backgroundPosition = `${-pose.frame * SHEET.frameW * z * k}px ${-pose.row * SHEET.frameH * z * k}px`
        img.style.transform = `translate(${(cx - w / 2) * k}px, ${(py + s * 0.95 - h * SHEET.feet) * k}px)`
        // parpadea mientras tiene el escudo de reaparición
        const rolling = view.time < (this.rollUntil || 0)
        const shielded = !rolling && (this.shielded ?? view.time < this.shieldUntil) && Math.floor(view.time / 120) % 2 === 0
        img.style.opacity = shielded ? 0.4 : 1
        const tag = this.el.lastChild
        tag.hidden = this.dead
        const [label, bar, ult, rollBar, parryBar] = tag.children
        const mine = state.waves && ELEMENTS[this.element] ? ` · ${ELEMENTS[this.element].icon}` : ''
        const buffed = buff ? ` · ${ELEMENTS[buff.element].icon}+${BUFF_PCT}%` : ''
        const text = `${this.label} · Lv${this.level}${mine}${buffed}${hasArenaBonus(this) ? ` · +${BONUS_PCT}%` : ''}`
        if (label.textContent !== text) label.textContent = text
        label.style.color = color
        tag.style.fontSize = `${Math.max(8, s * SPRITE_ZOOM * 0.11) * k}px`
        // barra de vida debajo del nombre: verde, amarilla bajo la mitad, roja bajo un cuarto
        const ratio = clamp(this.hp / this.maxHp, 0, 1)
        bar.firstChild.style.width = `${ratio * 100}%`
        bar.dataset.level = ratio > 0.5 ? 'high' : ratio > 0.25 ? 'mid' : 'low'
        // barrita del ultimate: se carga con el tiempo y brilla cuando está lista (F)
        const charge = clamp(1 - ((this.nextUltimateAt || 0) - view.time) / Combat.ULTIMATE_COOLDOWN_MS, 0, 1)
        ult.firstChild.style.width = `${charge * 100}%`
        ult.classList.toggle('is-ready', charge >= 1)
        // barrita amarilla de la rodada: se va llenando mientras se recarga (no en la demo)
        rollBar.hidden = Boolean(state.demo)
        const rollCd = this.rollCd || rollCooldown(this.level)
        const rollCharge = clamp(1 - ((this.nextRollAt || 0) - view.time) / rollCd, 0, 1)
        rollBar.firstChild.style.width = `${rollCharge * 100}%`
        rollBar.classList.toggle('is-ready', rollCharge >= 1)
        // barrita celeste del parry, igual que la de la rodada
        parryBar.hidden = Boolean(state.demo)
        const parryCd = this.parryCd || parryCooldown(this.level)
        const parryCharge = clamp(1 - ((this.nextParryAt || 0) - view.time) / parryCd, 0, 1)
        parryBar.firstChild.style.width = `${parryCharge * 100}%`
        parryBar.classList.toggle('is-ready', parryCharge >= 1)
        tag.style.transform = `translate(calc(${cx * k}px - 50%), calc(${(py + s - s * SPRITE_ZOOM * Math.min(this.scale, 1.2) - 4) * k}px - 100%))`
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

// ================= 2. PARTIDA =================
// Por ahora tu caballero está solo en la arena: el juego va a pasar a estilo roguelite (enemigos, mapas y mejoras)
function startGame(mode = 'single') {
    setArena('NEUTRAL')
    const demo = mode === 'demo'
    // Play y Demo comparten la progresión hasta el nivel 10 y la arena que rota (con aviso 3 s antes).
    // Demo: muñecos de práctica. Play: oleadas de enemigos con elemento y tu propio elemento.
    state.practice = { arenaAt: null, maxedAt: null, next: null }
    state.player = new Champion(KNIGHT.name, { id: 'you', label: demo ? 'Knight' : 'You', level: demo ? 1 : Math.min(testLevel(), DEMO.maxLevel) })
    state.enemies = []
    state.demo = demo ? { target: null, wander: 1, stuckUntil: 0, dodge: null, maxedAt: null, checkAt: 0, checkX: 0, checkY: 0, stalls: 0 } : null
    state.player.team = 'hero'
    if (demo) for (let i = 0; i < DEMO.dummies; i++) state.enemies.push(new Dummy(i, dummySpot()))
    state.projectiles = []
    state.kills = 0
    state.xp = 0
    state.orbs = []
    state.picks = 0
    closeGearPick()
    state.player.gear = {}
    state.player.buff = null
    const now = clock()
    state.waves = demo ? null : { n: 0, nextAt: now + 1500, orbAt: now + 3000 }
    updateGearBar()
    for (const c of [state.player, ...state.enemies]) {
        c.shieldUntil = now + Combat.SHIELD_MS
        c.nextShotAt = now + Math.random() * Combat.SHOT_EVERY_MS // no disparan todos a la vez
        c.nextUltimateAt = now + Combat.ULTIMATE_COOLDOWN_MS // la barrita arranca en cero
    }
    dom.mapTitle.textContent = demo ? 'Demo' : 'Arena'
    document.body.classList.toggle('is-demo', demo)
    updateMapStatus()
    enterMap()
    if (!demo) showMapMessage(`Level up to pick gear · orbs give +${BUFF_PCT}% damage`, 4500)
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
            if (c.foe) continue // los enemigos de una oleada no reaparecen
            if (now >= c.respawnAt) {
                Object.assign(c, c.dummy ? dummySpot() : respawnSpot(c))
                c.dead = false
                c.maxHp = Combat.maxHp(c.level)
                c.hp = c.maxHp
                c.shieldUntil = now + Combat.SHIELD_MS
                c.nextShotAt = now + Combat.shotEveryMs(c.level)
                c.nextUltimateAt = now + Combat.ULTIMATE_COOLDOWN_MS // al reaparecer, la barrita vuelve a cero
                if (c === state.player) updateMapStatus()
            }
            continue
        }
        if (c.dummy) continue // los muñecos de práctica no disparan
        if (!c.foe) Combat.regen(c, dt, now)
        Combat.chargeUltimate(c, dt, now, state.mapId) // en la arena de su elemento carga más rápido
        // apunta adonde está el rival más cercano a tiro y la bola sigue recta (no persigue: se puede esquivar)
        if (now >= c.nextShotAt) {
            const aimed = Combat.aim(c, all, now)
            // en Play tu disparo sale hacia donde miraste por última vez; la demo y los enemigos apuntan solos
            const angle = aimed !== null && c === state.player && !state.demo ? c.face : aimed
            if (angle !== null) {
                state.projectiles.push(...boosted(c, now, [Combat.fire(armed(c, now), angle, state.nextProjectileId++, false, state.mapId)]))
                if (c === state.player) sound?.shot(shotElementOf(c, now))
                c.act('attack', now, angle)
                c.nextShotAt = now + Combat.shotEveryMs(c.level) * (c.foe ? FOE.shotSlow : 1)
            }
        }
    }

    parryProjectiles(now, dt)
    const res = Combat.step(state.projectiles, all, dt, now, Terrain.MAP_H)
    state.projectiles = res.projectiles
    for (const hit of res.hits) {
        addDamageNumber(hit.target, hit.damage, Combat.multiplier(hit.projectile.element, hit.target.element))
        if (hit.target === state.player) sound?.hurt()
        else if (hit.killed && hit.projectile.owner === state.player?.id) sound?.pop()
        if (!hit.killed) continue
        const victim = hit.target
        const killer = all.find((c) => c.id === hit.projectile.owner)
        victim.respawnAt = now + Combat.RESPAWN_MS
        victim.diedAt = now
        state.projectiles = state.projectiles.filter((pr) => pr.owner !== victim.id)
        if (killer) {
            killer.xp += XP.kill
            const level = levelFromXp(killer.xp)
            if (killer === state.player && state.practice) {
                state.kills++
                let xp = (state.xp || 0) + DEMO.killXp(killer.level)
                let lv = killer.level
                while (lv < DEMO.maxLevel && xp >= DEMO.xpToNext(lv)) { xp -= DEMO.xpToNext(lv); lv++ }
                if (lv !== killer.level) setPlayerLevel(lv, demoStageText(lv))
                state.xp = lv >= DEMO.maxLevel ? 0 : xp
            } else if (killer === state.player) {
                state.kills++
                setPlayerLevel(level, `You defeated ${victim.label}!`)
            } else if (!killer.foe && level !== killer.level) {
                Combat.levelUp(killer, level)
            }
        }
        if (victim === state.player) {
            showMapMessage(`${killer ? killer.label : 'Someone'} defeated you 💀 Back in ${Combat.RESPAWN_MS / 1000} s…`)
        }
    }
    // los enemigos eliminados se van después de su animación
    if (state.waves) state.enemies = state.enemies.filter((e) => !e.foe || !e.dead || now - e.diedAt < FOE.puffMs)
    // la arena sigue al campeón de nivel más alto (si hay empate en el nivel más alto, queda la actual)
    if (state.practice) return // la arena va rotando sola (ver practiceRules)
    const next = Combat.pickMap(all, state.mapId)
    if (next !== state.mapId) changeMap(next, now, all)
}

// ================= DEMO =================
// El caballero juega solo contra muñecos de práctica (solo para mirar: todavía no hay enemigos).
// Sube un nivel por muñeco, pasa por todas las armaduras y las alas, y al rato de llegar al 40 vuelve a empezar.
const DEMO = {
    dummies: 5,
    dummyHp: 30,
    near: [0.12, 0.3], // los muñecos aparecen a esta distancia del caballero, para que se vean en pantalla
    orbit: 0.14, // distancia a la que pelea, dando vueltas alrededor del blanco
    maxLevel: 10, // la demo llega hasta acá y después vuelve a empezar
    // experiencia: del 1 al 2 hacen falta 100 y cada nivel pide 20 más; cada muñeco da 50 en el nivel 1 y un 10% menos por nivel
    xpToNext: (level) => 100 + 20 * (level - 1),
    killXp: (level) => Math.max(5, Math.round(50 * Math.pow(0.9, level - 1))),
    armor: [1, 3, 5, 8], // nivel en que empieza cada armadura: original, acero, blanca y oro, dorada
    wingsFrom: 5, // las alas salen chicas en el 5 y llegan a su tamaño máximo en el 10
    holdMaxMs: 20000, // cuánto se queda en el nivel máximo antes de reiniciar
    arenaMs: 15000, // cada cuánto cambia de arena, para mostrar todos los escenarios
    arenas: ['NEUTRAL', 'FIRE', 'WATER', 'NATURE', 'LIGHTNING'],
}

const demoStageText = (level) => {
    const msg = { 3: 'Polished steel armor!', 5: 'White and gold armor, wings!', 8: 'Golden armor!', 10: 'Max level, full wings!' }
    return msg[level] || 'Level up!'
}

// Cada muñeco tiene un elemento distinto (el quinto, ninguno) para probar ventaja, desventaja y daño neutro
const DUMMY_ELEMENTS = ['FIRE', 'WATER', 'NATURE', 'LIGHTNING', 'NONE']

/** Muñeco de práctica: un poste con una bolsa y una diana, quieto. Solo existe en la demo. */
class Dummy {
    constructor(i, spot) {
        this.id = `dummy-${i}`
        this.element = DUMMY_ELEMENTS[i % DUMMY_ELEMENTS.length]
        this.label = ELEMENTS[this.element] ? `${ELEMENTS[this.element].label} dummy` : 'Dummy'
        this.dummy = true
        this.level = 1
        this.size = SIZE
        this.maxHp = DEMO.dummyHp
        this.hp = this.maxHp
        this.dead = false
        this.respawnAt = 0
        this.shieldUntil = 0
        this.hitAt = -1e9
        this.x = spot.x
        this.y = spot.y
    }

    act() {}

    draw(_color, view) {
        if (this.dead) return
        const s = this.size * view.world
        const px = Math.round(this.x * view.world - view.camX)
        const py = Math.round(this.y * view.world - view.camY)
        const u = Math.max(2, Math.round(s / 12)) // tamaño de un "píxel"
        const cx = px + Math.round(s / 2)
        const feet = py + Math.round(s * 0.95)
        const shake = view.time - this.hitAt < 160 ? (Math.floor(view.time / 40) % 2 ? u : -u) : 0
        const box = (x, y, w, h, color) => { ctx.fillStyle = color; ctx.fillRect(cx + shake + x * u, feet + y * u, w * u, h * u) }
        ctx.fillStyle = 'rgba(0,0,0,.35)'
        ctx.beginPath()
        ctx.ellipse(cx, feet, s * 0.3, s * 0.07, 0, 0, Math.PI * 2)
        ctx.fill()
        box(-1, -16, 2, 16, '#5a3a22') // poste
        box(-6, -13, 12, 2, '#6b4529') // travesaño
        box(-4, -14, 8, 10, '#c9a36b') // bolsa de paja
        box(-4, -14, 8, 1, '#e0c08a')
        box(-4, -5, 8, 1, '#9c7a48')
        box(-2, -12, 4, 4, AURA_COLORS[this.element] ? `rgb(${AURA_COLORS[this.element]})` : '#b8322f') // diana del color de su elemento
        box(-1, -11, 2, 2, '#f3e9d2')
        box(-3, -19, 6, 5, '#d8b77d') // cabeza
        box(-3, -19, 6, 1, '#ead09a')
        // vida
        const ratio = clamp(this.hp / this.maxHp, 0, 1)
        box(-5, -22, 10, 1, 'rgba(0,0,0,.6)')
        ctx.fillStyle = '#e8574a'
        ctx.fillRect(cx + shake - 5 * u, feet - 22 * u, Math.round(10 * u * ratio), u)
        // icono del elemento arriba de la vida
        const info = ELEMENTS[this.element]
        if (info) {
            ctx.save()
            ctx.font = `${Math.max(10, Math.round(u * 5))}px sans-serif`
            ctx.textAlign = 'center'
            ctx.textBaseline = 'bottom'
            ctx.fillText(info.icon, cx + shake, feet - 23 * u)
            ctx.restore()
        }
    }
}

/** Lugar pisable para un muñeco, cerca del caballero (en la demo la acción queda siempre en pantalla). */
function dummySpot() {
    const p = state.player
    const others = state.enemies.filter((d) => !d.dead)
    for (let i = 0; i < 60; i++) {
        const a = Math.random() * Math.PI * 2
        const r = DEMO.near[0] + Math.random() * (DEMO.near[1] - DEMO.near[0])
        const x = clamp(p.x + Math.cos(a) * r, 0, 1 - SIZE)
        const y = clamp(p.y + Math.sin(a) * r, 0, Terrain.MAP_H - SIZE)
        if (Terrain.canStand(x, y, SIZE) && others.every((d) => Math.hypot(d.x - x, d.y - y) > 0.07)) return { x, y }
    }
    return Terrain.randomSpot(SIZE)
}

/** El caballero de la demo chocó contra un borde o un pozo: elige otra dirección para rodearlo. */
function demoBlocked(now) {
    const ai = state.demo
    const p = state.player
    // prueba direcciones empezando de costado respecto de adonde iba, y se queda con la primera que lo deja avanzar
    const heading = Math.atan2(p.vy, p.vx)
    const side = Math.random() < 0.5 ? 1 : -1
    const step = 0.03
    ai.dodge = heading + Math.PI // si nada sirve, para atrás
    for (let i = 0; i < 16; i++) {
        const a = heading + side * (Math.PI / 2 + (i % 2 ? -1 : 1) * Math.ceil(i / 2) * (Math.PI / 8))
        const nx = clamp(p.x + Math.cos(a) * step, 0, 1 - p.size)
        const ny = clamp(p.y + Math.sin(a) * step, 0, Terrain.MAP_H - p.size)
        const next = Terrain.slide(p.x, p.y, nx, ny, p.size)
        if (Math.hypot(next.x - p.x, next.y - p.y) > step * 0.7) { ai.dodge = a; break }
    }
    ai.stuckUntil = now + 450 + Math.random() * 400
    ai.wander = -ai.wander
}

/** La "IA" de la demo: va al muñeco más cercano, pelea dando vueltas a su alrededor y usa el ultimate. */
function demoThink(now) {
    const p = state.player
    const ai = state.demo
    const alive = state.enemies.filter((d) => !d.dead)
    // vigía: si en 1,5 s casi no se movió, cambia de muñeco; si sigue trabado, reaparece en otro lado
    if (now >= ai.checkAt) {
        const moved = Math.hypot(p.x - ai.checkX, p.y - ai.checkY)
        if (ai.checkAt && moved < 0.02) {
            ai.stalls++
            ai.target = alive.filter((d) => d !== ai.target)[Math.floor(Math.random() * Math.max(1, alive.length - 1))] || null
            ai.wander = -ai.wander
            if (ai.stalls >= 3) {
                Object.assign(p, Terrain.randomSpot(p.size))
                p.shieldUntil = now + Combat.SHIELD_MS
                ai.stalls = 0
            }
        } else {
            ai.stalls = 0
        }
        ai.checkAt = now + 1500
        ai.checkX = p.x
        ai.checkY = p.y
    }
    if (!ai.target || ai.target.dead) {
        ai.target = alive.reduce((best, d) => (!best || Math.hypot(d.x - p.x, d.y - p.y) < Math.hypot(best.x - p.x, best.y - p.y) ? d : best), null)
        ai.wander = Math.random() < 0.5 ? 1 : -1 // sentido en el que da vueltas
    }
    let vx = 0
    let vy = 0
    if (now < ai.stuckUntil) {
        // se trabó contra algo que no se pisa: prueba de costado un ratito (ver demoBlocked)
        vx = Math.cos(ai.dodge)
        vy = Math.sin(ai.dodge)
    } else if (ai.target) {
        const dx = ai.target.x - p.x
        const dy = ai.target.y - p.y
        const dist = Math.hypot(dx, dy) || 1
        const towards = clamp((dist - DEMO.orbit) / 0.05, -1, 1) // se acerca o se aleja hasta la distancia de pelea
        vx = (dx / dist) * towards + (-dy / dist) * ai.wander * (1 - Math.abs(towards) * 0.6)
        vy = (dy / dist) * towards + (dx / dist) * ai.wander * (1 - Math.abs(towards) * 0.6)
        // ultimate cuando hay 2 muñecos o más cerca
        const close = alive.filter((d) => Math.hypot(d.x - p.x, d.y - p.y) < 0.2).length
        if (close >= 2 && Combat.canUltimate(p, now)) castUltimate(p, now)
    }
    const len = Math.hypot(vx, vy) || 1
    p.vx = (vx / len) * SPEED * 0.9
    p.vy = (vy / len) * SPEED * 0.9
}

/** Reglas de práctica (Play y Demo): la arena rota sola y, al rato de llegar al nivel máximo, vuelve al 1. */
function practiceRules(now) {
    const r = state.practice
    const p = state.player
    if (!r || !p) return
    if (state.demo && p.level >= DEMO.maxLevel) { // en Play te quedás en el máximo; la demo vuelve a empezar
        r.maxedAt ??= now
        if (now - r.maxedAt > DEMO.holdMaxMs) {
            r.maxedAt = null
            setPlayerLevel(1, state.demo ? 'The demo starts over' : 'Back to level 1')
        }
    } else {
        r.maxedAt = null
    }
    r.arenaAt ??= now + DEMO.arenaMs
    // 3 s antes avisa: el marco titila con el color que viene (Demo: en orden; Play: al azar)
    if (!r.next && now >= r.arenaAt - ARENA_WARN_MS) {
        r.next = state.demo
            ? DEMO.arenas[(DEMO.arenas.indexOf(state.mapId) + 1) % DEMO.arenas.length]
            : randomOf(PLAYER_ELEMENTS.filter((e) => e !== state.mapId))
        warnArena(r.next, now)
    }
    if (now >= r.arenaAt) {
        r.arenaAt = now + DEMO.arenaMs
        const next = r.next
        r.next = null
        changeMap(next, now, [p, ...state.enemies])
    }
    // en la demo las bolas del caballero toman el elemento de la arena (en la neutra, luz: daño neutro)
    if (state.demo) {
        const el = state.mapId === 'NEUTRAL' ? KNIGHT.element : state.mapId
        if (p.element !== el) p.element = el
    }
}

// ================= OLEADAS (modo Play) =================
// Llegan oleadas de enemigos con elemento (2/3 del elemento de la oleada, el resto al azar). Te persiguen,
// se quedan a distancia de tiro y disparan bolas de su elemento. Los del elemento de la arena pegan +20%, igual que vos.
const FOE = {
    speed: SPEED * 0.55,
    keep: [0.1, 0.2], // distancia a la que se quedan para disparar
    spawn: [0.38, 0.55], // aparecen lejos, fuera de la pantalla
    hpFactor: 0.3, // vida relativa a un campeón de su nivel
    shotSlow: 1.7, // disparan más lento que el caballero
    maxAlive: 8,
    pauseMs: 2500, // descanso entre oleadas
    puffMs: 600, // animación al morir
}
const ORB = { every: 7000, max: 3, lifeMs: 20000, near: [0.14, 0.32], warnNear: [0.1, 0.2], pick: 0.045 }

const foeLevel = (wave) => Math.min(DEMO.maxLevel, 1 + Math.floor((wave - 1) / 2))
const rgbShade = (rgb, k) => `rgb(${rgb.split(',').map((v) => Math.round(Math.min(255, Number(v) * k))).join(', ')})`

/** Enemigo de las oleadas: un slime en pixel art del color de su elemento. */
class Foe {
    constructor(i, wave, element, spot) {
        this.id = `foe-${wave}-${i}`
        this.foe = true
        this.team = 'foes'
        this.element = element
        this.label = `${ELEMENTS[element].label} slime`
        this.level = foeLevel(wave)
        this.size = SIZE
        this.maxHp = Math.round(Combat.maxHp(this.level) * FOE.hpFactor)
        this.hp = this.maxHp
        this.dead = false
        this.diedAt = 0
        this.respawnAt = Infinity
        this.shieldUntil = 0
        this.hitAt = -1e9
        this.nextShotAt = 0
        this.nextUltimateAt = Infinity // no tienen ultimate
        this.x = spot.x
        this.y = spot.y
        this.strafe = Math.random() < 0.5 ? 1 : -1
        this.dodge = 0
        this.dodgeUntil = 0
        this.seed = Math.random() * 10
    }

    act() {}

    /** Se acerca hasta tener a tiro al caballero, da vueltas de costado y rodea lo que no se pisa. */
    think(now, dt) {
        const p = state.player
        if (this.dead || !p) return
        let vx = 0
        let vy = 0
        if (now < this.dodgeUntil) {
            vx = Math.cos(this.dodge)
            vy = Math.sin(this.dodge)
        } else if (!p.dead) {
            const dx = p.x - this.x
            const dy = p.y - this.y
            const dist = Math.hypot(dx, dy) || 1
            const want = dist > FOE.keep[1] ? 1 : dist < FOE.keep[0] ? -1 : 0
            vx = (dx / dist) * want + (-dy / dist) * this.strafe * 0.5
            vy = (dy / dist) * want + (dx / dist) * this.strafe * 0.5
        }
        const len = Math.hypot(vx, vy)
        if (!len) return
        const sx = (vx / len) * FOE.speed * dt
        const sy = (vy / len) * FOE.speed * dt
        const nx = clamp(this.x + sx, 0, 1 - this.size)
        const ny = clamp(this.y + sy, 0, Terrain.MAP_H - this.size)
        const next = Terrain.slide(this.x, this.y, nx, ny, this.size)
        const moved = Math.hypot(next.x - this.x, next.y - this.y)
        this.x = next.x
        this.y = next.y
        if (moved < Math.hypot(sx, sy) * 0.4 && now >= this.dodgeUntil) {
            this.dodge = Math.atan2(vy, vx) + this.strafe * (Math.PI / 2 + Math.random() * 0.8)
            this.dodgeUntil = now + 500 + Math.random() * 500
            this.strafe = -this.strafe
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
        if (this.dead) {
            // se deshace en cuadraditos del color de su elemento
            const k = clamp((view.time - this.diedAt) / FOE.puffMs, 0, 1)
            ctx.fillStyle = `rgba(${rgb}, ${1 - k})`
            for (let i = 0; i < 8; i++) {
                const a = (i / 8) * Math.PI * 2 + this.seed
                ctx.fillRect(Math.round(cx + Math.cos(a) * k * 8 * u), Math.round(feet - 5 * u + Math.sin(a) * k * 6 * u), u * 2, u * 2)
            }
            return
        }
        const shake = view.time - this.hitAt < 160 ? (Math.floor(view.time / 40) % 2 ? u : -u) : 0
        const hop = Math.floor((view.time / 260 + this.seed) % 2) // rebota un píxel
        const box = (x, y, w, h, color) => { ctx.fillStyle = color; ctx.fillRect(cx + shake + x * u, feet + (y - hop) * u, w * u, h * u) }
        // anillo que late si la arena es de su elemento (pega +20%)
        if (hasArenaBonus(this)) {
            ctx.strokeStyle = `rgba(${rgb}, ${0.5 + 0.4 * Math.sin(view.time / 120)})`
            ctx.lineWidth = u
            ctx.beginPath()
            ctx.ellipse(cx, feet, s * 0.5, s * 0.14, 0, 0, Math.PI * 2)
            ctx.stroke()
        }
        ctx.fillStyle = 'rgba(0,0,0,.35)'
        ctx.beginPath()
        ctx.ellipse(cx, feet, s * 0.32, s * 0.08, 0, 0, Math.PI * 2)
        ctx.fill()
        const base = `rgb(${rgb})`
        const dark = rgbShade(rgb, 0.45)
        const light = rgbShade(rgb, 1.35)
        box(-6, -2, 12, 2, dark) // base del cuerpo
        box(-6, -6, 12, 4, base)
        box(-5, -8, 10, 2, base)
        box(-3, -9, 6, 1, base)
        box(-7, -5, 1, 4, dark) // contorno de los costados
        box(6, -5, 1, 4, dark)
        box(-4, -8, 2, 1, light) // brillo
        box(-5, -7, 1, 2, light)
        box(-3, -6, 2, 2, '#12080c') // ojos
        box(1, -6, 2, 2, '#12080c')
        box(-3, -6, 1, 1, '#ffffff')
        box(1, -6, 1, 1, '#ffffff')
        box(-1, -3, 2, 1, dark) // boca
        // vida y su elemento arriba
        const ratio = clamp(this.hp / this.maxHp, 0, 1)
        box(-5, -12, 10, 1, 'rgba(0,0,0,.6)')
        ctx.fillStyle = '#e8574a'
        ctx.fillRect(cx + shake - 5 * u, feet - (12 + hop) * u, Math.round(10 * u * ratio), u)
        ctx.save()
        ctx.font = `${Math.max(10, Math.round(u * 4.5))}px sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'bottom'
        ctx.fillText(ELEMENTS[this.element].icon, cx + shake, feet - (13 + hop) * u)
        ctx.restore()
    }
}

/** Lugar pisable a la distancia dada del caballero (range: [mín, máx]), lejos de los otros. */
function spotNear(range, others = []) {
    const p = state.player
    for (let i = 0; i < 80; i++) {
        const a = Math.random() * Math.PI * 2
        const r = range[0] + Math.random() * (range[1] - range[0])
        const x = clamp(p.x + Math.cos(a) * r, 0, 1 - SIZE)
        const y = clamp(p.y + Math.sin(a) * r, 0, Terrain.MAP_H - SIZE)
        if (Math.hypot(x - p.x, y - p.y) < range[0] * 0.7) continue // el borde lo acercó demasiado
        if (Terrain.canStand(x, y, SIZE) && others.every((o) => Math.hypot(o.x - x, o.y - y) > 0.06)) return { x, y }
    }
    return Terrain.randomSpot(SIZE)
}

function spawnWave(now) {
    const w = state.waves
    w.n++
    const main = randomOf(PLAYER_ELEMENTS)
    const count = Math.min(FOE.maxAlive, 1 + w.n)
    const mains = Math.ceil((count * 2) / 3)
    for (let i = 0; i < count; i++) {
        const f = new Foe(i, w.n, i < mains ? main : randomOf(PLAYER_ELEMENTS), spotNear(FOE.spawn, state.enemies))
        f.nextShotAt = now + 1500 + Math.random() * Combat.SHOT_EVERY_MS
        state.enemies.push(f)
    }
    w.nextAt = null
    const { icon, label } = ELEMENTS[main]
    showMapMessage(`Wave ${w.n} · ${icon} ${label} slimes incoming!`, 3500)
}

/** Oleadas y orbes de bufo (solo en Play). */
function waveRules(now, dt) {
    const w = state.waves
    if (!w) return
    for (const e of state.enemies) if (e.foe) e.think(now, dt)
    if (w.nextAt === null && !state.enemies.some((e) => e.foe && !e.dead)) w.nextAt = now + FOE.pauseMs
    if (w.nextAt !== null && now >= w.nextAt) spawnWave(now)
    // orbes: aparecen cada tanto cerca y se juntan pasando por encima (bufo de +50% de ese elemento)
    state.orbs = state.orbs.filter((o) => now - o.at < ORB.lifeMs)
    if (now >= w.orbAt) {
        w.orbAt = now + ORB.every
        if (state.orbs.length < ORB.max) spawnOrb(randomOf(PLAYER_ELEMENTS), now)
    }
    const p = state.player
    if (!p || p.dead) return
    const cx = p.x + p.size / 2
    const cy = p.y + p.size / 2
    const got = state.orbs.find((o) => Math.hypot(o.x - cx, o.y - cy) < ORB.pick)
    if (got) {
        state.orbs = state.orbs.filter((o) => o !== got)
        giveBuff(got.element, now)
    }
}

function spawnOrb(element, now, range = ORB.near) {
    const spot = spotNear(range, state.orbs.map((o) => ({ x: o.x - SIZE / 2, y: o.y - SIZE / 2 })))
    state.orbs.push({ element, x: spot.x + SIZE / 2, y: spot.y + SIZE / 2, at: now, seed: Math.random() * 10 })
}

/** Orbe juntado: durante BUFF.ms tus bolas son de ese elemento y pegan +50%; el aura toma su color. */
function giveBuff(element, now) {
    const p = state.player
    if (!p || !ELEMENTS[element]) return
    p.buff = { element, until: now + BUFF.ms }
    sound?.pickup()
    const { icon, label } = ELEMENTS[element]
    const arena = element === state.mapId ? ` · +${BONUS_PCT}% more in this arena!` : ''
    showMapMessage(`${icon} ${label} buff: +${BUFF_PCT}% damage for ${BUFF.ms / 1000} s${arena}`, 2500)
}

/** El bufo activo del jugador, si tiene uno. */
const buffOf = (c, now) => (c && c.buff && now < c.buff.until ? c.buff : null)
/** Elemento de las bolas: el del bufo mientras dure; si no, el propio. */
const shotElementOf = (c, now) => buffOf(c, now)?.element || c.element
/** Quien dispara: con bufo, una copia con el elemento del bufo (así la bonificación de arena usa ese). */
const armed = (c, now) => (buffOf(c, now) ? Object.assign(Object.create(c), { element: buffOf(c, now).element }) : c)
/** Con bufo, las bolas pegan +50%. */
function boosted(c, now, balls) {
    if (buffOf(c, now)) for (const b of balls) b.power = (b.power || 1) * BUFF.power
    return balls
}

// ================= EQUIPO (modo Play) =================
// Cada subida de nivel pausa la partida y ofrece 3 piezas al azar (escudo, espada, casco, armadura, guantes,
// pantalones o botas), cada una de un elemento distinto. Elegís una; si ya tenías esa pieza, la reemplaza.

/** Elemento que te da el equipo: el que más se repite; si empatan, el de la pieza más nueva. Sin equipo, luz (neutro). */
function gearElementOf(gear) {
    const score = {}
    for (const g of Object.values(gear || {})) {
        const s = (score[g.element] ??= { n: 0, at: 0 })
        s.n++
        s.at = Math.max(s.at, g.at)
    }
    const best = Object.entries(score).sort((a, b) => b[1].n - a[1].n || b[1].at - a[1].at)[0]
    return best ? best[0] : KNIGHT.element
}

/** 3 piezas distintas, cada una de un elemento distinto. */
function rollGearChoices() {
    const elements = shuffled(PLAYER_ELEMENTS)
    return shuffled(Object.keys(GEAR_SLOTS)).slice(0, GEAR_CHOICES).map((slot, i) => ({ slot, element: elements[i % elements.length] }))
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
    state.pressed.clear()
    state.choice = rollGearChoices()
    dom.gearCards.textContent = ''
    state.choice.forEach((opt, i) => {
        const slot = GEAR_SLOTS[opt.slot]
        const el = ELEMENTS[opt.element]
        const had = p.gear[opt.slot]
        const after = gearElementOf({ ...p.gear, [opt.slot]: { element: opt.element, at: Infinity } })
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'gear-card'
        btn.style.setProperty('--el-rgb', AURA_COLORS[opt.element])
        btn.innerHTML = `<span class="gear-key">${i + 1}</span>`
            + `<span class="gear-icon">${slot.icon}<span class="gear-elem">${el.icon}</span></span>`
            + `<span class="gear-name">${el.label} ${slot.label}</span>`
            + `<span class="gear-note">${had ? `replaces ${ELEMENTS[had.element].icon}` : 'new slot'} · you: ${ELEMENTS[after]?.icon || '✨'}</span>`
        btn.addEventListener('click', () => pickGear(i))
        dom.gearCards.appendChild(btn)
    })
    const title = dom.gearPick.querySelector('.gear-pick-title')
    if (title) title.textContent = `Level ${p.level}! Pick one${state.picks > 1 ? ` (${state.picks} to pick)` : ''}`
    dom.gearPick.hidden = false
    dom.gearCards.firstChild?.focus?.()
}

function closeGearPick() {
    state.choice = null
    if (dom.gearPick) dom.gearPick.hidden = true
}

/** Equipa la pieza elegida y sigue la partida (o abre la próxima elección). */
function pickGear(i) {
    const p = state.player
    const opt = state.choice?.[i]
    if (!opt || !p) return
    state.gearAt = (state.gearAt || 0) + 1
    p.gear[opt.slot] = { element: opt.element, at: state.gearAt }
    p.element = gearElementOf(p.gear)
    state.picks = Math.max(0, state.picks - 1)
    sound?.pickup()
    closeGearPick()
    updateGearBar()
    const slot = GEAR_SLOTS[opt.slot]
    const el = ELEMENTS[opt.element]
    const me = ELEMENTS[p.element]
    showMapMessage(`${slot.icon} ${el.icon} ${el.label} ${slot.label} · you are ${me ? `${me.icon} ${me.label}` : '✨ Light'}`, 3000)
    if (state.picks) openGearPick()
}

/** Tira de equipo arriba a la izquierda del mapa: cada pieza con el color de su elemento y la leyenda del ciclo. */
function updateGearBar() {
    const bar = dom.gearBar
    const p = state.player
    if (!bar) return
    bar.hidden = !state.waves || !p
    if (bar.hidden) return
    const me = ELEMENTS[p.element]
    const slots = Object.entries(GEAR_SLOTS).map(([id, slot]) => {
        const g = p.gear?.[id]
        return g
            ? `<span class="gear-slot" style="--el-rgb:${AURA_COLORS[g.element]}" title="${ELEMENTS[g.element].label} ${slot.label}">${slot.icon}</span>`
            : `<span class="gear-slot is-empty" title="${slot.label}">${slot.icon}</span>`
    }).join('')
    bar.innerHTML = `<span class="gear-me">${me ? me.icon : '✨'}</span>${slots}<span class="gear-cycle" title="Each element deals +${ADV_PCT}% to the next one">${CYCLE_TEXT}</span>`
}

// Indicador (antes botón 🔄): muestra tu elemento y, con un orbe, el bufo que se va vaciando
function updateElementButton(now) {
    const btn = dom.elementButton
    const p = state.player
    if (!btn || !p) return
    const buff = buffOf(p, now)
    const el = buff ? buff.element : p.element
    const icon = ELEMENTS[el]?.icon || '✨'
    if (btn.textContent !== icon) btn.textContent = icon
    const pct = buff ? `${Math.round(((buff.until - now) / BUFF.ms) * 100)}%` : '0%'
    if (btn.style.getPropertyValue('--charge') !== pct) btn.style.setProperty('--charge', pct)
    btn.classList.toggle('is-locked', !buff)
    btn.style.setProperty('--el-rgb', AURA_COLORS[el] || AURA_COLORS.HOLY)
}

/** Orbes en pixel art: una gema que flota y brilla; titila cuando está por desaparecer. */
function drawOrbs(view) {
    const u = Math.max(2, Math.round((SIZE * view.world) / 12))
    for (const o of state.orbs) {
        const x = Math.round(o.x * view.world - view.camX)
        const y = Math.round(o.y * view.world - view.camY)
        if (x < -40 || y < -40 || x > dom.canvas.width + 40 || y > dom.canvas.height + 40) continue
        const left = ORB.lifeMs - (view.time - o.at)
        if (left < 3000 && Math.floor(view.time / 150) % 2) continue
        const rgb = AURA_COLORS[o.element]
        const bob = Math.round(Math.sin(view.time / 260 + o.seed) * 1.5) * u
        const glow = ctx.createRadialGradient(x, y + bob, 0, x, y + bob, u * 7)
        glow.addColorStop(0, `rgba(${rgb}, 0.55)`)
        glow.addColorStop(1, `rgba(${rgb}, 0)`)
        ctx.fillStyle = glow
        ctx.fillRect(x - u * 7, y + bob - u * 7, u * 14, u * 14)
        ctx.fillStyle = 'rgba(0,0,0,.35)'
        ctx.fillRect(x - u * 2, y + u * 4, u * 4, u)
        const px = (dx, dy, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x + dx * u, y + bob + dy * u, w * u, h * u) }
        px(-1, -4, 2, 1, rgbShade(rgb, 1.4)) // rombo, de arriba a abajo
        px(-2, -3, 4, 1, `rgb(${rgb})`)
        px(-3, -2, 6, 2, `rgb(${rgb})`)
        px(-2, 0, 4, 1, rgbShade(rgb, 0.7))
        px(-1, 1, 2, 1, rgbShade(rgb, 0.5))
        px(-2, -2, 1, 1, '#ffffff') // brillo
        ctx.save()
        ctx.font = `${Math.max(9, u * 4)}px sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'bottom'
        ctx.fillText(ELEMENTS[o.element].icon, x, y + bob - u * 5)
        ctx.restore()
    }
}

/** Pone una arena sin animación (al empezar una partida). */
function setArena(mapId) {
    state.mapId = Terrain.setMap(mapId)
    state.mapTransition = null
    paintFrame(false)
}

/** El marco del mapa toma los colores del elemento de la arena (CSS: .map-wrap[data-arena]). */
function paintFrame(flash) {
    const wrap = document.querySelector('.map-wrap')
    if (!wrap) return
    wrap.dataset.arena = state.mapId
    wrap.classList.remove('frame-warn')
    delete wrap.dataset.next
    if (!flash) return
    wrap.classList.remove('frame-flash')
    void wrap.offsetWidth // reinicia la animación
    wrap.classList.add('frame-flash')
}

/** Aviso de cambio de arena: el marco titila con el color que viene y, en Play, aparece un orbe de ese elemento cerca. */
function warnArena(next, now) {
    const wrap = document.querySelector('.map-wrap')
    if (wrap) {
        wrap.dataset.next = next
        wrap.classList.remove('frame-flash')
        wrap.classList.add('frame-warn')
    }
    const { icon, label } = ARENAS[next]
    showMapMessage(`⚠️ ${icon} ${label} arena in ${ARENA_WARN_MS / 1000} s`, ARENA_WARN_MS)
    if (state.waves && ELEMENTS[next]) spawnOrb(next, now, ORB.warnNear)
}

/**
 * Cambia de arena con animación. Quien quede parado en lava/agua/vacío se corre al lugar pisable más cercano.
 * champs: a quién mover.
 */
function changeMap(mapId, now, champs) {
    if (!Terrain.MAPS[mapId] || mapId === state.mapId) return
    const from = state.mapId
    state.mapId = Terrain.setMap(mapId)
    state.mapTransition = { from, to: mapId, at: now }
    paintFrame(true)
    for (const c of champs) {
        if (!c || Terrain.canStand(c.x, c.y, c.size)) continue
        const spot = Terrain.nearestSpot(c.x, c.y, c.size)
        c.x = spot.x
        c.y = spot.y
    }
    const { icon, label } = ARENAS[mapId]
    if (state.demo) return showMapMessage(`${icon} ${label} arena`, 3000)
    if (state.practice) {
        const you = state.player && shotElementOf(state.player, now) === mapId ? ' You are boosted!' : ''
        return showMapMessage(`${icon} ${label} arena: ${label} fighters +${BONUS_PCT}% damage.${you}`, 3000)
    }
    if (mapId === 'NEUTRAL') return showMapMessage(`${icon} Neutral arena: no bonus for anyone.`, 4000)
    const mine = state.player?.element === mapId ? ' Your champion is boosted!' : ''
    showMapMessage(`${icon} ${label} arena! ${label} champions: +${BONUS_PCT}% damage, faster ultimate.${mine}`, 4000)
}

const hasArenaBonus = (c) => Boolean(c) && Combat.hasMapBonus({ element: shotElementOf(c, clock()) }, state.mapId)

/** Lanza la ráfaga del ultimate si está cargado. */
function castUltimate(c, now) {
    if (!Combat.canUltimate(c, now)) return false
    const shooter = armed(c, now)
    const balls = Combat.ultimate(shooter, now, state.nextProjectileId, state.mapId)
    c.nextUltimateAt = shooter.nextUltimateAt // armed() puede ser una copia: la recarga queda en el campeón
    state.nextProjectileId += balls.length
    state.projectiles.push(...boosted(c, now, balls))
    state.bursts.push({ id: c.id, element: shooter.element, at: now })
    if (c === state.player) sound?.ultimate()
    c.act('ultimate', now)
    return true
}

/** Tecla Shift o botón 🌀: rodada hacia donde mirás, inmune al daño mientras dura (no en la demo). */
function roll() {
    const p = state.player
    if (state.demo || !p || p.dead || !inArena() || state.choice) return
    const now = clock()
    if (now < (p.nextRollAt || 0)) return
    p.rollAngle = p.face ?? Math.PI / 2
    p.rollUntil = now + ROLL.ms
    p.rollCd = rollCooldown(p.level)
    p.nextRollAt = now + p.rollCd
    p.shieldUntil = Math.max(p.shieldUntil || 0, p.rollUntil) // las bolas lo atraviesan
    sound?.roll()
}

/** Espacio o botón 🛡️: abre la ventana de parry (no en la demo). */
function parry() {
    const p = state.player
    if (state.demo || !p || p.dead || !inArena() || state.choice) return
    const now = clock()
    if (now < (p.nextParryAt || 0)) return
    p.parryUntil = now + PARRY.ms
    p.parried = false
    p.parryCd = parryCooldown(p.level)
    p.nextParryAt = now + p.parryCd
    sound?.swing()
}

/**
 * Durante la ventana de parry, cada bola enemiga que está por pegarte (cerca y viniendo hacia vos) se devuelve:
 * pasa a ser tuya, sale hacia el enemigo más cercano (o rebota para atrás) y pega +50%.
 */
function parryProjectiles(now, dt) {
    const p = state.player
    if (!p || p.dead || now >= (p.parryUntil || 0)) return
    const cx = p.x + p.size / 2
    const cy = p.y + p.size * 0.2
    let got = 0
    for (const pr of state.projectiles) {
        if (pr.owner === p.id || (pr.team && pr.team === p.team)) continue
        const dx = cx - pr.x
        const dy = cy - pr.y
        const dist = Math.hypot(dx, dy)
        const speed = Math.hypot(pr.vx, pr.vy) || 0.0001
        const coming = (pr.vx * dx + pr.vy * dy) / (speed * (dist || 0.0001)) > 0.2
        if (dist > PARRY.reach + speed * dt || !coming) continue
        // hacia el enemigo vivo más cercano; si no hay, de vuelta por donde vino
        const foe = state.enemies.filter((e) => !e.dead && !e.dummy).sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))[0]
        const angle = foe ? Math.atan2(foe.y + foe.size * 0.2 - pr.y, foe.x + foe.size / 2 - pr.x) : Math.atan2(-pr.vy, -pr.vx)
        pr.vx = Math.cos(angle) * speed
        pr.vy = Math.sin(angle) * speed
        pr.owner = p.id
        pr.team = p.team
        pr.level = Math.max(pr.level || 1, p.level)
        pr.power = (pr.power || 1) * PARRY.power
        pr.traveled = 0
        pr.reflected = true
        got++
    }
    if (!got) return
    // salió bien: destello, sonido y una pausa mínima
    p.parried = true
    p.parryUntil = now // una sola vez por ventana
    p.shieldUntil = Math.max(p.shieldUntil || 0, now + 120) // no te come la bola que ya estaba encima
    state.parryFx = { at: now, x: p.x + p.size / 2, y: p.y + p.size / 2, n: got }
    state.hitstopUntil = performance.now() + PARRY.hitstopMs
    sound?.parry()
}

/** Anillo de la ventana de parry y destello con "PARRY!" cuando sale bien. */
function drawParry(view) {
    const p = state.player
    if (!p) return
    const s = p.size * view.world
    const cx = Math.round((p.x + p.size / 2) * view.world - view.camX)
    const cy = Math.round((p.y + p.size * 0.35) * view.world - view.camY)
    const u = Math.max(2, Math.round(s / 12))
    if (!p.dead && view.time < (p.parryUntil || 0)) {
        const k = 1 - (p.parryUntil - view.time) / PARRY.ms
        ctx.save()
        ctx.strokeStyle = `rgba(255, 244, 200, ${0.85 - k * 0.5})`
        ctx.lineWidth = u
        ctx.setLineDash([u * 2, u])
        ctx.beginPath()
        ctx.arc(cx, cy, PARRY.reach * view.world * (0.8 + k * 0.2), 0, Math.PI * 2)
        ctx.stroke()
        ctx.restore()
    }
    const fx = state.parryFx
    if (!fx) return
    const t = (view.time - fx.at) / PARRY.fxMs
    if (t >= 1) {
        state.parryFx = null
        return
    }
    const x = Math.round(fx.x * view.world - view.camX)
    const y = Math.round(fx.y * view.world - view.camY)
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    ctx.strokeStyle = `rgba(255, 255, 255, ${1 - t})`
    ctx.lineWidth = u * 2
    ctx.beginPath()
    ctx.arc(x, y, s * (0.6 + t * 1.6), 0, Math.PI * 2)
    ctx.stroke()
    // chispas en cruz
    ctx.fillStyle = `rgba(255, 230, 140, ${1 - t})`
    for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2
        const r = s * (0.5 + t * 1.3)
        ctx.fillRect(Math.round(x + Math.cos(a) * r - u), Math.round(y + Math.sin(a) * r - u), u * 2, u * 2)
    }
    ctx.restore()
    ctx.save()
    ctx.font = `${Math.max(10, Math.round(s * 0.32))}px "Press Start 2P", monospace`
    ctx.textAlign = 'center'
    ctx.fillStyle = `rgba(0, 0, 0, ${1 - t})`
    ctx.fillText('PARRY!', x + 2, y - s * (0.9 + t * 0.4) + 2)
    ctx.fillStyle = `rgba(255, 244, 200, ${1 - t})`
    ctx.fillText('PARRY!', x, y - s * (0.9 + t * 0.4))
    ctx.restore()
}

// Botón 🛡️: se va llenando mientras se recarga el parry
function updateParryButton(now) {
    const btn = dom.parryButton
    const p = state.player
    if (!btn || !p) return
    const left = (p.nextParryAt || 0) - now
    const pct = left > 0 ? `${Math.round((1 - left / (p.parryCd || parryCooldown(p.level))) * 100)}%` : '100%'
    if (btn.style.getPropertyValue('--charge') !== pct) btn.style.setProperty('--charge', pct)
    btn.classList.toggle('is-locked', left > 0)
    btn.classList.toggle('is-active', now < (p.parryUntil || 0))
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
    if (!p || state.choice || !Combat.canUltimate(p, now)) return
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
    dom.canvas.width = Math.max(240, Math.floor(window.innerWidth - 30))
    dom.canvas.height = Math.max(200, Math.floor(free))
    state.world = worldScale(dom.canvas.width, dom.canvas.height)
}

// Un aviso (eliminación, subida de nivel) se muestra unos segundos y luego vuelve el estado normal
function showMapMessage(text, ms = 3000) {
    state.message = { text, until: clock() + ms }
    updateMapStatus()
}

function arenaStatus() {
    const { icon, label } = ARENAS[state.mapId]
    // solo el elemento y, entre paréntesis, su efecto: +20% de daño para quien es de ese elemento
    return ELEMENTS[state.mapId] ? `${icon} ${label} (+${BONUS_PCT}% damage for ${label})` : `${icon} ${label} (no bonus)`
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
    state.pressed.clear()
    state.lastFrame = performance.now()
    cancelAnimationFrame(state.rafId)
    state.rafId = requestAnimationFrame(gameLoop)
}

function pauseMap() {
    cancelAnimationFrame(state.rafId)
    state.rafId = null
    state.pressed.clear()
}

function gameLoop(ts) {
    // eligiendo una pieza: la partida queda quieta (el reloj del juego no avanza) y solo se redibuja
    if (state.choice || ts < (state.hitstopUntil || 0)) {
        state.pausedMs += ts - state.lastFrame
        state.lastFrame = ts
        draw()
        state.rafId = requestAnimationFrame(gameLoop)
        return
    }
    const now = ts - state.pausedMs
    const dt = Math.min((ts - state.lastFrame) / 1000, 0.05)
    state.lastFrame = ts

    const p = state.player
    practiceRules(now)
    if (state.demo) {
        demoThink(now)
    } else {
        const dx = (state.pressed.has('right') ? 1 : 0) - (state.pressed.has('left') ? 1 : 0)
        const dy = (state.pressed.has('down') ? 1 : 0) - (state.pressed.has('up') ? 1 : 0)
        const len = Math.hypot(dx, dy) || 1
        if (dx || dy) p.face = Math.atan2(dy, dx) // recuerda hacia dónde miraste por última vez
        p.vx = (dx / len) * SPEED
        p.vy = (dy / len) * SPEED
        // rodando: sale disparado hacia donde miraba y no lo controla hasta terminar
        if (now < (p.rollUntil || 0)) {
            p.vx = Math.cos(p.rollAngle) * ROLL.speed
            p.vy = Math.sin(p.rollAngle) * ROLL.speed
        }
    }
    if (!p.dead) {
        const x0 = p.x
        const y0 = p.y
        const free = p.move(dt)
        // pasos: uno cada STEP_MS mientras camina (no rodando)
        const walking = (p.vx || p.vy) && Math.hypot(p.x - x0, p.y - y0) > 0 && now >= (p.rollUntil || 0)
        if (walking && now >= (p.stepAt || 0)) {
            p.stepAt = now + STEP_MS
            sound?.step()
        } else if (!walking) {
            p.stepAt = Math.max(p.stepAt || 0, now + 90) // al arrancar a caminar, el primer paso suena enseguida
        }
        // en la demo, si apenas avanzó (se está arrastrando contra un borde), cuenta como trabado
        if (state.demo && (!free || Math.hypot(p.x - x0, p.y - y0) < Math.hypot(p.vx, p.vy) * dt * 0.4)) demoBlocked(now)
    }

    waveRules(now, dt)
    updateCombat(now, dt)

    draw()
    updateMapStatus()
    updateUltimateButton(now)
    updateElementButton(now)
    updateXpBar()
    updateRollButton(now)
    updateParryButton(now)
    state.rafId = requestAnimationFrame(gameLoop)
}

// Barra de experiencia abajo del mapa: un nivel cada DEMO.killsPerLevel eliminaciones; llena en el nivel máximo
function updateXpBar() {
    const p = state.player
    if (!p || !dom.xpBar) return
    const per = DEMO.xpToNext(p.level)
    const max = p.level >= DEMO.maxLevel
    // la barra toma el color del elemento de la arena activa
    const rgb = ArenaArt.ACCENT[state.mapId] || '255, 196, 77'
    if (dom.xpBar.style.getPropertyValue('--xp-rgb') !== rgb) dom.xpBar.style.setProperty('--xp-rgb', rgb)
    const got = max ? per : Math.min(per, Math.floor(state.xp || 0))
    const pct = Math.round((got / per) * 100)
    const text = max ? `Lv ${p.level} · XP MAX` : `Lv ${p.level} · XP ${got}/${per} · next Lv ${p.level + 1}`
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
function addDamageNumber(target, damage, mult) {
    if ('hitAt' in target) target.hitAt = clock() // se sacude al recibir el golpe
    const head = target.y + target.size - target.size * (target.scale || 1) * SPRITE_ZOOM * 0.9
    state.floaters.push({
        x: target.x + target.size / 2 + (Math.random() - 0.5) * 0.025, // un poco corrido para que no se encimen
        y: head,
        damage,
        mult,
        at: clock(),
    })
    if (state.floaters.length > 60) state.floaters.shift()
}

// Ventaja: dorado y apenas más grande. Desventaja: gris y algo más chico. Neutro: blanco.
const DAMAGE_STYLE = {
    advantage: { size: 1.2, color: '#ffd84a' },
    neutral: { size: 1, color: '#ffffff' },
    disadvantage: { size: 0.85, color: '#a9a9b8' },
}
const FLOAT_MS = 1000

function drawDamageNumbers({ world, camX, camY, time }) {
    state.floaters = state.floaters.filter((f) => time - f.at < FLOAT_MS)
    if (!state.floaters.length) return
    const base = Math.max(10, world * 0.017)
    ctx.save()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'bottom'
    ctx.lineJoin = 'round'
    for (const f of state.floaters) {
        const t = (time - f.at) / FLOAT_MS
        const style = f.mult > 1 ? DAMAGE_STYLE.advantage : f.mult < 1 ? DAMAGE_STYLE.disadvantage : DAMAGE_STYLE.neutral
        const pop = t < 0.12 ? 1.25 - (t / 0.12) * 0.25 : 1 // aparece un poquito grande y se asienta
        const size = Math.round(base * style.size * pop)
        const x = Math.round(f.x * world - camX)
        const y = Math.round((f.y - 0.07 * t) * world - camY) // sube derecho
        ctx.globalAlpha = t < 0.55 ? 1 : 1 - (t - 0.55) / 0.45
        ctx.font = `bold ${size}px "Press Start 2P", monospace`
        const text = String(f.damage)
        ctx.lineWidth = Math.max(3, size * 0.32)
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.9)'
        ctx.strokeText(text, x, y)
        ctx.fillStyle = style.color
        ctx.fillText(text, x, y)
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
        ctx.restore()
    }
}

// Bolas de energía del color de cada elemento, con estela (las del ultimate son más grandes)
function drawProjectiles({ world, camX, camY }) {
    const small = Math.max(3, Combat.PROJECTILE_RADIUS * world)
    const big = Math.max(4, Combat.ULTIMATE_RADIUS * world)
    for (const pr of state.projectiles) {
        const r = pr.big ? big : small
        const x = pr.x * world - camX
        const y = pr.y * world - camY
        if (x < -40 || y < -40 || x > dom.canvas.width + 40 || y > dom.canvas.height + 40) continue
        const rgb = AURA_COLORS[pr.element] || '255, 255, 255'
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
    }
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
    ctx.drawImage(frame, -view.camX, -view.camY, view.world, view.world * Terrain.MAP_H)
}

// Afuera de la arena: piso oscuro con un leve tinte del elemento, para que no queden franjas negras
function drawOutside(view) {
    const { width, height } = dom.canvas
    ctx.fillStyle = '#0d0a12'
    ctx.fillRect(0, 0, width, height)
    ctx.fillStyle = `rgba(${ArenaArt.ACCENT[state.mapId]}, 0.07)`
    const step = 24
    const ox = ((-view.camX % step) + step) % step
    const oy = ((-view.camY % step) + step) % step
    for (let y = oy - step; y < height; y += step)
        for (let x = ox - step + ((Math.round((y - oy) / step) & 1) * step) / 2; x < width; x += step) ctx.fillRect(x, y, 6, 6)
}

// Borde de la arena: una línea del color del elemento marca hasta dónde se puede caminar
function drawArenaEdge(view) {
    ctx.save()
    ctx.strokeStyle = `rgba(${ArenaArt.ACCENT[state.mapId]}, 0.55)`
    ctx.lineWidth = 3
    ctx.shadowColor = `rgba(${ArenaArt.ACCENT[state.mapId]}, 0.6)`
    ctx.shadowBlur = 12
    ctx.strokeRect(-view.camX - 1.5, -view.camY - 1.5, view.world + 3, view.world * Terrain.MAP_H + 3)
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
    const { width, height } = dom.canvas
    const p = state.player
    const world = state.world || worldScale(width, height)
    // tu campeón queda siempre en el centro, también en los bordes: afuera de la arena se ve el vacío
    const camX = (p.x + p.size / 2) * world - width / 2
    const camY = (p.y + p.size / 2) * world - height / 2
    const view = {
        world, camX, camY,
        time: clock(),
        frame: ++state.frame,
        cssScale: dom.canvas.clientWidth / width || 1,
    }
    drawOutside(view)
    drawArena(view)
    drawArenaEdge(view)
    Terrain.MAPS[state.mapId].bridges.forEach((b) => drawBridge(b, view))
    drawOrbs(view)
    state.enemies.forEach((e) => e.draw('#ff8a80', view))
    p.draw('#ffd34d', view)
    drawProjectiles(view)
    drawParry(view)
    drawBursts(view)
    drawDamageNumbers(view)
    // quita del DOM a los campeones que ya no están en el mapa
    for (const el of [...dom.sprites.children]) {
        if (el.dataset.frame !== String(view.frame)) el.remove()
    }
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
        // Espacio en la arena: parry, sin bajar la página ni "apretar" el botón que tenga el foco
        if (isSpace(e) && inArena() && !state.choice) {
            e.preventDefault()
            if (!e.repeat) parry()
            return
        }
        // F: ultimate
        if ((e.key === 'f' || e.key === 'F') && inArena() && !state.choice) {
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
        state.pressed.add(dir)
    })
    window.addEventListener('keyup', (e) => {
        if (isSpace(e) && inArena()) e.preventDefault()
        const dir = KEY_DIRS[e.key]
        if (dir) state.pressed.delete(dir)
    })
    window.addEventListener('blur', () => state.pressed.clear())

    dom.ultimateButton.addEventListener('pointerdown', (e) => {
        e.preventDefault() // no toma el foco, así Espacio sigue siendo el parry
        useUltimate()
    })
    dom.ultimateButton.addEventListener('contextmenu', (e) => e.preventDefault())
    if (dom.parryButton) {
        dom.parryButton.addEventListener('pointerdown', (e) => {
            e.preventDefault()
            parry()
        })
        dom.parryButton.addEventListener('contextmenu', (e) => e.preventDefault())
    }
    if (dom.rollButton) {
        dom.rollButton.addEventListener('pointerdown', (e) => {
            e.preventDefault()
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

// ================= 4. NIVELES =================
// Por ahora no hay enemigos para subir de nivel: en la arena, los botones − y + de la barra de arriba
// (o ?level=30 en la dirección) saltan entre las etapas de la armadura para probarlas.
const LEVEL_STEPS = [...DEMO.armor, DEMO.maxLevel]
function testLevel() {
    const n = Number(new URLSearchParams(location.search).get('level'))
    return Number.isFinite(n) && n >= 1 ? Combat.clampLevel(Math.floor(n)) : 1
}
function stepLevel(delta) {
    const p = state.player
    if (!p) return
    const next = delta > 0 ? LEVEL_STEPS.find((l) => l > p.level) : [...LEVEL_STEPS].reverse().find((l) => l < p.level)
    if (!next) return
    setPlayerLevel(next, next === 1 ? 'Original armor' : demoStageText(next))
}

function setPlayerLevel(level, reason) {
    const gained = level - state.player.level
    if (level !== state.player.level) {
        Combat.levelUp(state.player, level)
        state.xp = 0
    }
    showMapMessage(`Lv ${level} · ${reason}`)
    if (gained > 0) sound?.levelUp()
    queueGearPicks(gained) // en Play, una pieza por cada nivel ganado
}

// ================= FONDO DEL MENÚ =================
// Las 5 arenas pasan una tras otra con el mismo círculo y destello que el cambio de mapa del juego.
// Liviano: solo redibuja cuando cambia el cuadro de la animación (o durante el cambio de arena),
// se detiene con la pestaña oculta y durante la partida, y con "reducir movimiento" pasa a un fundido lento.
const menuBackground = (() => {
    const canvas = $('bg-arena')
    const order = ['NEUTRAL', 'FIRE', 'WATER', 'NATURE', 'LIGHTNING']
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
    }

    // la arena cubre la pantalla como un object-fit: cover
    function paint(mapId, phase) {
        const frames = getArenaFrames(mapId)
        const frame = frames[phase % frames.length]
        const { width, height } = canvas
        const k = Math.max(width / frame.width, height / frame.height)
        const w = frame.width * k
        const h = frame.height * k
        bg.drawImage(frame, (width - w) / 2, (height - h) / 2, w, h)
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
        const key = switching ? `s${Math.floor(now / 33)}` : `${index}:${phase}`
        if (key !== last) {
            last = key
            const { width, height } = canvas
            bg.imageSmoothingEnabled = false
            paint(order[index], phase)
            if (switching) {
                const next = order[(index + 1) % order.length]
                const ease = 1 - Math.pow(1 - k, 3)
                const rgb = ArenaArt.ACCENT[next]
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
                    paint(next, phase)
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
    const running = () => Boolean(bg) && !document.hidden && !screens.map.classList.contains('is-active')

    function refresh() {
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

// ================= CABALLERO DEL MENÚ =================
// En la pantalla de inicio: el caballero en su evolución completa (armadura dorada y alas), quieto y respirando
const heroKnight = (() => {
    const canvas = dom.hero
    const c = canvas?.getContext('2d')
    const img = new Image()
    img.src = sheetOf(ARMOR_STAGES.length)
    let raf = null
    const row = SHEET.anims.idle.row * 8 + 2 // quieto, mirando hacia abajo (S)
    function paint(now) {
        const W = canvas.clientWidth || 260
        const H = canvas.clientHeight || 240
        if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H }
        c.clearRect(0, 0, W, H)
        // con las alas completas el dibujo mide unos 2,2 d de ancho y 1,8 d de alto (de la punta del ala a los pies)
        const d = Math.min(H * 0.5, W * 0.42)
        const h = d * 1.35 // alto del cuadro del sprite
        const cx = W / 2
        const feet = H * 0.96
        // igual que el caballero en su nivel máximo en combate: alas completas y aura de luz animada
        drawWings(c, cx, feet - h * 0.43, d, lookWingsMax(), now / 1000)
        drawEnergyAura(cx, feet, d, auraScale(DEMO.maxLevel), AURA_COLORS.HOLY, now / 1000, 1.7, c)
        if (img.complete && img.naturalWidth) {
            const n = Math.floor(now / SHEET.anims.idle.ms) % SHEET.frames
            const w = h * (SHEET.frameW / SHEET.frameH)
            c.imageSmoothingEnabled = false
            c.drawImage(img, n * SHEET.frameW, row * SHEET.frameH, SHEET.frameW, SHEET.frameH, cx - w / 2, feet - h * SHEET.feet, w, h)
        }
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
                img.addEventListener('load', () => paint(0))
                paint(0)
                return
            }
            raf = requestAnimationFrame(loop)
        },
    }
})()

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
        btn.title = muted ? 'Sound off (M)' : 'Sound on (M)'
    }
    paint(sound.muted)
    sound.onChange(paint)
    btn.addEventListener('click', (e) => {
        e.preventDefault()
        sound.toggle()
        btn.blur() // que Espacio siga siendo el parry
    })
}

function init() {
    setupSoundButton()
    heroKnight.start()
    menuBackground.start()
    setupControls()
    dom.modeButtons.forEach((btn) => btn.addEventListener('click', () => startGame(btn.dataset.mode)))
    dom.levelDown.addEventListener('click', () => stepLevel(-1))
    dom.levelUp.addEventListener('click', () => stepLevel(1))
    dom.leaveButton.addEventListener('click', () => (state.demo && location.search ? (location.search = '') : location.reload()))
    // ?demo=1 en la URL arranca la demo directo, sin tocar nada
    if (new URLSearchParams(location.search).has('demo')) startGame('demo')
}

init()
