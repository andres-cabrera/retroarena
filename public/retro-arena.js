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
const SEND_MS = 50 // envío de posición en multijugador

// Ciclo de 5 elementos (en public/combat.js, igual que en el servidor): cada uno vence a 2 y pierde contra 2
const ELEMENTS = {
    FIRE: { icon: '🔥', label: 'Fire', beats: Combat.BEATS.FIRE },
    WATER: { icon: '💧', label: 'Water', beats: Combat.BEATS.WATER },
    NATURE: { icon: '🌿', label: 'Nature', beats: Combat.BEATS.NATURE },
    LIGHTNING: { icon: '⚡', label: 'Lightning', beats: Combat.BEATS.LIGHTNING },
    SHADOW: { icon: '🌑', label: 'Shadow', beats: Combat.BEATS.SHADOW },
}

// Nombres de las arenas: una por elemento y la neutra, donde arranca toda partida (sin bonificación)
const ARENAS = {
    NEUTRAL: { icon: '🏛️', label: 'Neutral' },
    ...Object.fromEntries(Object.entries(ELEMENTS).map(([k, { icon, label }]) => [k, { icon, label }])),
}

const CHAMPIONS = {
    Sorceress: { element: 'FIRE' },
    Shaman: { element: 'WATER' },
    Behemoth: { element: 'NATURE' },
    Knight: { element: 'LIGHTNING' },
    Reaper: { element: 'SHADOW' },
}

// Sprites: el caballero del pack "2D HD Character Knight" (Small Scale Interactive, licencia comercial),
// recoloreado por elemento con scripts/build-champions.py. Una hoja por elemento: una fila por animación
// y dirección, 8 cuadros por fila. Direcciones del pack: SE, S, SW, W, NW, N, NE, E.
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
    },
}
const sheetOf = (element) => `./assets/champions/${element.toLowerCase()}.png`
const cardOf = (element) => `./assets/champions/${element.toLowerCase()}-card.png`
const animMs = (name) => SHEET.anims[name].ms * SHEET.frames
/** Ángulo de pantalla (radianes, y hacia abajo) → fila de dirección del pack. */
const dirRow = (angle) => (((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8)

// ================= DOM =================
const $ = (id) => document.getElementById(id)
const screens = {
    mode: $('select-mode'),
    select: $('select-champion'),
    map: $('see-map'),
}
const dom = {
    modeButtons: document.querySelectorAll('[data-mode]'),
    selectSubtitle: $('select-subtitle'),
    nameField: $('name-field'),
    nameInput: $('player-name'),
    cards: $('cards-container'),
    championButton: $('champion-button'),
    backButton: $('back-button'),
    selectError: $('select-error'),
    mapTitle: $('title-map'),
    mapStatus: $('map-status'),
    ultimateButton: $('ultimate-button'),
    lanInfo: $('lan-info'),
    lanUrl: $('lan-url'),
    copyLink: $('copy-link'),
    scoreboard: $('scoreboard'),
    leaveButton: $('leave-button'),
    canvas: $('map'),
    sprites: $('map-sprites'),
}
const ctx = dom.canvas.getContext('2d')

// ================= ESTADO =================
const state = {
    mode: null, // 'single' | 'multi'
    championName: null,
    player: null,
    enemies: [], // CPU: enemigos; multi: otros jugadores
    pressed: new Set(),
    rafId: null,
    lastFrame: 0,
    projectiles: [], // bolas en vuelo
    projectilesAt: 0, // multi: cuándo llegaron del servidor (para extrapolar)
    nextProjectileId: 1,
    bursts: [], // ondas del ultimate
    floaters: [], // números de daño que saltan al pegar
    kills: 0,
    // multijugador
    ws: null,
    myId: null,
    lastSent: 0,
    sentX: null,
    sentY: null,
    camera: { x: 0, y: 0 },
    frame: 0,
    mapId: 'NEUTRAL', // arena activa: arranca neutra; después, la del campeón que quedó solo arriba en nivel
    mapTransition: null, // { from, to, at } mientras se dibuja el cambio de arena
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
}

/** Fuerza del aura: 0 en nivel 1, 1 en nivel 2 y crece parejo hasta 2,9 en el nivel 40 (el máximo). */
const auraScale = (level) => (level < 2 ? 0 : 1 + (Math.min(level, Combat.MAX_LEVEL) - 2) * 0.05)

/**
 * Aura de energía que envuelve al campeón: llamas que suben desde los pies y titilan.
 * Se dibuja con formas al vuelo (no usa imágenes). k = auraScale(nivel).
 */
function drawEnergyAura(cx, feet, d, k, rgb, t, seed) {
    const w = d * (0.24 + 0.05 * (k - 1)) // medio ancho: apenas más que el cuerpo en nivel 2
    const h = d * (0.8 + 0.14 * (k - 1)) // alto desde los pies
    const cy = feet - h * 0.42
    const ry = h * 0.5
    const shape = (scale, phase) => {
        ctx.beginPath()
        const n = 48
        for (let i = 0; i <= n; i++) {
            const a = (i / n) * Math.PI * 2
            const up = Math.max(0, -Math.sin(a)) // 1 arriba, 0 en los costados y abajo
            // borde que titila + lenguas de fuego que suben por arriba
            const flicker = 1 + 0.07 * Math.sin(a * 6 + t * 9 + seed + phase) + 0.05 * Math.sin(a * 11 - t * 14 + seed)
            const tongues = up ** 2 * (0.32 + 0.22 * Math.sin(a * 8 + t * 11 + seed * 2 + phase))
            const x = cx + Math.cos(a) * w * scale * flicker * (1 - 0.25 * up)
            const y = cy + Math.sin(a) * ry * scale * (Math.sin(a) > 0 ? 0.85 : flicker + tongues)
            if (i) ctx.lineTo(x, y)
            else ctx.moveTo(x, y)
        }
        ctx.closePath()
    }
    const top = cy - ry * 1.6
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    // capa exterior del color del elemento
    let g = ctx.createLinearGradient(0, feet, 0, top)
    g.addColorStop(0, `rgba(${rgb}, 0.55)`)
    g.addColorStop(0.6, `rgba(${rgb}, 0.3)`)
    g.addColorStop(1, `rgba(${rgb}, 0)`)
    ctx.fillStyle = g
    shape(1, 0)
    ctx.fill()
    // núcleo más claro
    g = ctx.createLinearGradient(0, feet, 0, top)
    g.addColorStop(0, 'rgba(255, 255, 255, 0.35)')
    g.addColorStop(0.5, `rgba(${rgb}, 0.25)`)
    g.addColorStop(1, `rgba(${rgb}, 0)`)
    ctx.fillStyle = g
    shape(0.68, 2)
    ctx.fill()
    // chispas que suben
    const sparks = 2 + Math.round(k)
    for (let i = 0; i < sparks; i++) {
        const life = (t * 0.9 + i / sparks + seed) % 1
        const sx = cx + Math.sin(i * 2.4 + seed + t * 3) * w * 0.8
        const sy = feet - life * h * 1.15
        ctx.fillStyle = `rgba(${rgb}, ${0.8 * (1 - life)})`
        ctx.beginPath()
        ctx.arc(sx, sy, Math.max(1.2, d * 0.018), 0, Math.PI * 2)
        ctx.fill()
    }
    ctx.restore()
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
        this.element = CHAMPIONS[name].element
        this.sheet = sheetOf(this.element)
        this.scale = 1 // solo afecta al dibujo, no a la colisión
        this.dir = 2 // mirando hacia abajo (fila S)
        this.movingUntil = 0
        this.attackAt = -1e9 // cuándo disparó, lanzó el ultimate o recibió un golpe (para animar)
        this.castAt = -1e9
        this.hitAt = -1e9
        this.deadSince = null
        this.lastX = null
        this.lastY = null
        this.size = SIZE
        this.x = this.tx = x
        this.y = this.ty = y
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

    // suaviza el movimiento de jugadores remotos
    interpolate(dt) {
        const k = 1 - Math.exp(-dt * 15)
        this.x += (this.tx - this.x) * k
        this.y += (this.ty - this.y) * k
    }

    // Sombra y aura van en el canvas (debajo); el caballero (hoja de sprites) va en el DOM, encima
    /** Qué animación toca ahora y en qué cuadro va. */
    pose(now) {
        // hacia dónde mira: hacia donde se mueve (sirve también para los jugadores remotos)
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

        const aura = this.dead ? 0 : auraScale(this.level)
        if (aura) drawEnergyAura(cx, feet, s * vs, aura, AURA_COLORS[this.element], view.time / 1000, this.seed)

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
            tag.append(label, bar, ult)
            this.el.append(img, tag)
        }
        if (!this.el.isConnected) dom.sprites.appendChild(this.el)
        this.el.dataset.frame = view.frame
        const d = s * vs // tamaño de referencia del personaje
        const k = view.cssScale
        const img = this.el.firstChild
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
        const shielded = (this.shielded ?? view.time < this.shieldUntil) && Math.floor(view.time / 120) % 2 === 0
        img.style.opacity = shielded ? 0.4 : 1
        const tag = this.el.lastChild
        tag.hidden = this.dead
        const [label, bar, ult] = tag.children
        const text = `${this.label} · Lv${this.level}${hasArenaBonus(this) ? ' · +10%' : ''}`
        if (label.textContent !== text) label.textContent = text
        label.style.color = color
        tag.style.fontSize = `${Math.max(8, s * SPRITE_ZOOM * 0.11) * k}px`
        // barra de vida debajo del nombre: verde, amarilla bajo la mitad, roja bajo un cuarto
        const ratio = clamp(this.hp / this.maxHp, 0, 1)
        bar.firstChild.style.width = `${ratio * 100}%`
        bar.dataset.level = ratio > 0.5 ? 'high' : ratio > 0.25 ? 'mid' : 'low'
        // barrita del ultimate: se carga con el tiempo y brilla cuando está lista (Espacio)
        const charge = clamp(1 - ((this.nextUltimateAt || 0) - view.time) / Combat.ULTIMATE_COOLDOWN_MS, 0, 1)
        ult.firstChild.style.width = `${charge * 100}%`
        ult.classList.toggle('is-ready', charge >= 1)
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

// ================= 1. MODO Y CAMPEÓN =================
function chooseMode(mode) {
    state.mode = mode
    const multi = mode === 'multi'
    dom.nameField.hidden = !multi
    dom.selectSubtitle.textContent = multi ? 'Multiplayer · choose your champion' : '1 Player · choose your champion'
    dom.selectError.textContent = ''
    showScreen('select')
    if (multi) dom.nameInput.focus()
}

function renderChampionCards() {
    dom.cards.innerHTML = Object.entries(CHAMPIONS)
        .map(([name, { element }]) => `
            <input type="radio" name="champion" id="champ-${name}" value="${name}" />
            <label class="champion-card" for="champ-${name}" data-element="${element}">
                <img src="${cardOf(element)}" alt="${name}" width="120" height="111" />
                <span class="champion-name">${name}</span>
                <span class="champion-element">${ELEMENTS[element].icon} ${ELEMENTS[element].label}</span>
                <span class="champion-matchup is-strong" title="Deals ×1.5 damage to these">Strong vs ${strongAgainst(element).map(icons).join(' ')}</span>
                <span class="champion-matchup is-weak" title="Takes ×1.5 damage from these">Weak vs ${weakAgainst(element).map(icons).join(' ')}</span>
            </label>`)
        .join('')
}

// Contra quién es fuerte (le hace ×1,5) y contra quién es débil (recibe ×1,5) cada elemento
const strongAgainst = (element) => ELEMENTS[element].beats
const weakAgainst = (element) => Object.keys(ELEMENTS).filter((k) => ELEMENTS[k].beats.includes(element))
const icons = (key) => `<span title="${ELEMENTS[key].label}">${ELEMENTS[key].icon}</span>`

// Tabla de reglas: qué vence a qué
function renderRules() {
    const entries = Object.values(ELEMENTS)
    // una fila por elemento: [elemento] beats [víctima 1] [víctima 2]
    const chip = (key) => `<span class="rule-chip" data-element="${key}">${ELEMENTS[key].icon} ${ELEMENTS[key].label}</span>`
    const full = Object.keys(ELEMENTS)
        .map((key) => `
            <li>${chip(key)}<span class="rule-verb">×1.5 vs</span>
            <span class="rule-targets">${ELEMENTS[key].beats.map(chip).join('')}</span></li>`)
        .join('')
    const compact = entries
        .map(({ icon, label, beats }) => `<li title="${label} beats ${beats.map((b) => ELEMENTS[b].label).join(' and ')}">
            ${icon}<span class="rule-arrow">›</span>${beats.map((b) => ELEMENTS[b].icon).join('')}</li>`)
        .join('')
    document.querySelectorAll('.rules').forEach((el) => {
        el.innerHTML = el.classList.contains('rules--compact') ? compact : full
    })
}

function onSelectChampion() {
    const checked = dom.cards.querySelector('input[name="champion"]:checked')
    if (!checked) {
        dom.cards.classList.remove('shake')
        void dom.cards.offsetWidth // reinicia la animación
        dom.cards.classList.add('shake')
        return
    }
    state.championName = checked.value
    try { localStorage.setItem('retroarena:name', dom.nameInput.value) } catch { /* sin storage */ }

    if (state.mode === 'single') startSinglePlayer()
    else connectMultiplayer()
}

// ================= 2A. UN JUGADOR (CPU) =================
function startSinglePlayer() {
    setArena('NEUTRAL')
    state.player = new Champion(state.championName, { id: 'you', label: 'You' })
    state.enemies = spawnCpuEnemies()
    state.projectiles = []
    state.kills = 0
    const now = performance.now()
    for (const c of [state.player, ...state.enemies]) {
        c.shieldUntil = now + Combat.SHIELD_MS
        c.nextShotAt = now + Math.random() * Combat.SHOT_EVERY_MS // no disparan todos a la vez
        c.nextUltimateAt = now + Combat.ULTIMATE_COOLDOWN_MS // la barrita arranca en cero
    }
    dom.mapTitle.textContent = 'Survive the arena'
    dom.lanInfo.hidden = true
    dom.scoreboard.hidden = true
    updateMapStatus()
    enterMap()
}

// Un enemigo por cada campeón distinto al tuyo
function spawnCpuEnemies() {
    const names = Object.keys(CHAMPIONS).filter((n) => n !== state.championName)
    const enemies = []
    for (const [i, name] of names.entries()) {
        let enemy
        let tries = 0
        do {
            enemy = new Champion(name, { id: `cpu-${i}`, label: name })
        } while (++tries < 50 && (tooClose(enemy, state.player) || enemies.some((e) => e.overlaps(enemy))))
        enemy.turnIn = 0
        enemies.push(enemy)
    }
    return enemies
}

// Los enemigos aparecen lejos de vos para no chocarlos al instante
const tooClose = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < 0.16

function updateCpuEnemies(dt) {
    state.enemies.forEach((e) => {
        if (e.dead) return
        e.turnIn -= dt
        if (e.turnIn <= 0) {
            const angle = Math.random() * Math.PI * 2
            const speed = Math.random() < 0.3 ? 0 : SPEED * 0.35
            e.vx = Math.cos(angle) * speed
            e.vy = Math.sin(angle) * speed
            e.turnIn = 0.8 + Math.random() * 1.5
        }
        if (!e.move(dt)) e.turnIn = 0 // chocó con la lava: cambia de rumbo
    })
}

/** Punto para reaparecer: pisable y lejos de los demás campeones vivos. */
function respawnSpot(champ) {
    const others = [state.player, ...state.enemies].filter((c) => c !== champ && !c.dead)
    let spot
    let tries = 0
    do spot = Terrain.randomSpot(champ.size)
    while (++tries < 50 && others.some((c) => tooClose(c, spot)))
    return spot
}

// Combate en tiempo real contra la CPU (mismas reglas que el servidor, en public/combat.js)
function updateSingleCombat(now, dt) {
    const all = [state.player, ...state.enemies]
    for (const c of all) {
        if (c.dead) {
            if (now >= c.respawnAt) {
                Object.assign(c, respawnSpot(c))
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
        Combat.regen(c, dt, now)
        Combat.chargeUltimate(c, dt, now, state.mapId) // en la arena de su elemento carga más rápido
        // apunta adonde está el rival más cercano a tiro y la bola sigue recta (no persigue: se puede esquivar)
        if (now >= c.nextShotAt) {
            const angle = Combat.aim(c, all, now)
            if (angle !== null) {
                state.projectiles.push(Combat.fire(c, angle, state.nextProjectileId++, false, state.mapId))
                c.act('attack', now, angle)
                c.nextShotAt = now + Combat.shotEveryMs(c.level)
            }
        }
        // la CPU tira su ultimate cuando está cargado y tiene a alguien cerca
        if (c !== state.player && Combat.cpuWantsUltimate(c, all, now)) castUltimate(c, now)
    }

    const res = Combat.step(state.projectiles, all, dt, now, Terrain.MAP_H)
    state.projectiles = res.projectiles
    for (const hit of res.hits) {
        addDamageNumber(hit.target, hit.damage, Combat.multiplier(hit.projectile.element, hit.target.element))
        if (!hit.killed) continue
        const victim = hit.target
        const killer = all.find((c) => c.id === hit.projectile.owner)
        victim.respawnAt = now + Combat.RESPAWN_MS
        state.projectiles = state.projectiles.filter((pr) => pr.owner !== victim.id)
        if (killer) {
            killer.xp += XP.kill
            const level = levelFromXp(killer.xp)
            if (killer === state.player) {
                state.kills++
                setPlayerLevel(level, `You defeated ${victim.label}!`)
            } else if (level !== killer.level) {
                Combat.levelUp(killer, level)
            }
        }
        if (victim === state.player) {
            showMapMessage(`${killer ? killer.label : 'Someone'} defeated you 💀 Back in ${Combat.RESPAWN_MS / 1000} s…`)
        }
    }
    // la arena sigue al campeón de nivel más alto (si hay empate en el nivel más alto, queda la actual)
    const next = Combat.pickMap(all, state.mapId)
    if (next !== state.mapId) changeMap(next, now, all)
}

/** Pone una arena sin animación (al empezar una partida o entrar al servidor). */
function setArena(mapId) {
    state.mapId = Terrain.setMap(mapId)
    state.mapTransition = null
}

/**
 * Cambia de arena con animación. Quien quede parado en lava/agua/vacío se corre al lugar pisable más cercano.
 * champs: a quién mover (un jugador: todos; multijugador: solo a vos, al resto lo mueve el servidor).
 */
function changeMap(mapId, now, champs) {
    if (!Terrain.MAPS[mapId] || mapId === state.mapId) return
    const from = state.mapId
    state.mapId = Terrain.setMap(mapId)
    state.mapTransition = { from, to: mapId, at: now }
    for (const c of champs) {
        if (!c || Terrain.canStand(c.x, c.y, c.size)) continue
        const spot = Terrain.nearestSpot(c.x, c.y, c.size)
        c.x = spot.x
        c.y = spot.y
    }
    const { icon, label } = ARENAS[mapId]
    if (mapId === 'NEUTRAL') return showMapMessage(`${icon} Neutral arena: no bonus for anyone.`, 4000)
    const mine = state.player?.element === mapId ? ' Your champion is boosted!' : ''
    showMapMessage(`${icon} ${label} arena! ${label} champions: +10% damage, faster ultimate.${mine}`, 4000)
}

const hasArenaBonus = (c) => Boolean(c) && Combat.hasMapBonus(c, state.mapId)

/** Lanza la ráfaga del ultimate si está cargado (en un jugador lo calcula el navegador). */
function castUltimate(c, now) {
    const balls = Combat.ultimate(c, now, state.nextProjectileId, state.mapId)
    if (!balls) return false
    state.nextProjectileId += balls.length
    state.projectiles.push(...balls)
    state.bursts.push({ id: c.id, element: c.element, at: now })
    c.act('ultimate', now)
    return true
}

// Multijugador: cada bola nueva que manda el servidor anima a quien la tiró (hechizo o giro del ultimate)
const seenShots = new Set()
function animateNewShots(projectiles, now) {
    const champs = [state.player, ...state.enemies]
    const current = new Set()
    for (const pr of projectiles) {
        current.add(pr.id)
        if (seenShots.has(pr.id)) continue
        const owner = champs.find((c) => c && c.id === pr.owner)
        if (!owner) continue
        if (pr.big) {
            if (now - owner.castAt > 500) owner.act('ultimate', now)
        } else {
            owner.act('attack', now, Math.atan2(pr.vy, pr.vx))
        }
    }
    seenShots.clear()
    for (const id of current) seenShots.add(id)
}

/** Tecla Espacio o botón ⚡: tu ultimate. En multijugador lo pide al servidor, que decide. */
function useUltimate() {
    const p = state.player
    const now = performance.now()
    if (!p || !Combat.canUltimate(p, now)) return
    if (state.mode === 'single') {
        castUltimate(p, now)
        return
    }
    wsSend({ type: 'ultimate' })
    p.nextUltimateAt = now + Combat.ULTIMATE_COOLDOWN_MS // el próximo estado del servidor lo corrige
    state.bursts.push({ id: p.id, element: p.element, at: now })
    p.act('ultimate', now)
}

// ================= 2B. MULTIJUGADOR (LAN, WebSocket) =================
function connectMultiplayer() {
    dom.selectError.textContent = 'Connecting…'
    dom.championButton.disabled = true

    const protocol = location.protocol === 'https:' ? 'wss' : 'ws'
    let ws
    try {
        ws = new WebSocket(`${protocol}://${location.host}/ws`)
    } catch {
        return onConnectFailed()
    }
    state.ws = ws
    let welcomed = false

    ws.addEventListener('open', () => {
        ws.send(JSON.stringify({ type: 'join', name: dom.nameInput.value, champion: state.championName }))
    })
    ws.addEventListener('message', (e) => {
        let msg
        try { msg = JSON.parse(e.data) } catch { return }
        if (msg.type === 'welcome') welcomed = true
        handleServerMessage(msg)
    })
    ws.addEventListener('close', () => {
        state.ws = null
        if (!welcomed) return onConnectFailed()
        onDisconnected()
    })
}

function onConnectFailed() {
    dom.championButton.disabled = false
    dom.selectError.textContent = 'Could not reach the game server. Open the link shown by "npm start" or play 1 Player.'
}

function onDisconnected() {
    pauseMap()
    dom.mapStatus.textContent = 'Disconnected from the server.'
}

function wsSend(msg) {
    if (state.ws?.readyState === WebSocket.OPEN) state.ws.send(JSON.stringify(msg))
}

function handleServerMessage(msg) {
    switch (msg.type) {
        case 'welcome':
            state.myId = msg.id
            dom.championButton.disabled = false
            dom.selectError.textContent = ''
            setArena(Terrain.MAPS[msg.map] ? msg.map : 'NEUTRAL')
            state.player = new Champion(state.championName, { id: msg.id, x: msg.x, y: msg.y, label: dom.nameInput.value || 'You' })
            state.enemies = []
            state.projectiles = []
            syncPlayers(msg.players)
            dom.mapTitle.textContent = 'Multiplayer arena'
            dom.lanInfo.hidden = false
            dom.scoreboard.hidden = false
            loadLanInfo()
            enterMap()
            break
        case 'state':
            if (msg.map && msg.map !== state.mapId) changeMap(msg.map, performance.now(), [state.player])
            syncPlayers(msg.players)
            state.projectiles = msg.projectiles || []
            state.projectilesAt = performance.now()
            animateNewShots(state.projectiles, state.projectilesAt)
            for (const h of msg.hits || []) {
                const target = [state.player, ...state.enemies].find((c) => c && c.id === h.target)
                addDamageNumber(target || { x: h.x, y: h.y, size: 0, scale: 0 }, h.damage, h.mult)
            }
            break
        case 'kill':
            setPlayerLevel(msg.level, `You defeated ${msg.victim}!`)
            break
        case 'eliminated':
            showMapMessage(`${msg.by || 'Someone'} defeated you 💀 Back in ${Math.round((msg.respawnMs || 3000) / 1000)} s…`)
            break
        case 'relocate': // cambió la arena y estabas sobre algo que no se pisa
        case 'respawn':
            state.player.x = msg.x
            state.player.y = msg.y
            state.sentX = msg.x
            state.sentY = msg.y
            updateMapStatus()
            break
        case 'error':
            if (!state.myId) {
                dom.championButton.disabled = false
                dom.selectError.textContent = msg.error
            } else {
                console.warn('Server error:', msg.error)
            }
            break
    }
}

function syncPlayers(players) {
    const me = players.find((p) => p.id === state.myId)
    if (me && state.player) {
        state.player.label = me.name
        applyServerStats(state.player, me)
        if (me.level) state.player.level = me.level
    }
    state.enemies = players
        .filter((p) => p.id !== state.myId && CHAMPIONS[p.champion])
        .map((p) => {
            const existing = state.enemies.find((e) => e.id === p.id)
            const enemy = existing || new Champion(p.champion, { id: p.id, x: p.x, y: p.y })
            enemy.label = p.name
            // al reaparecer salta directo al punto nuevo en vez de deslizarse por el mapa
            if (enemy.dead && !p.dead) {
                enemy.x = p.x
                enemy.y = p.y
            }
            enemy.tx = p.x
            enemy.ty = p.y
            enemy.level = p.level || 1
            applyServerStats(enemy, p)
            return enemy
        })
    renderScoreboard(players)
    updateMapStatus()
}

// En multijugador la vida, las muertes y el escudo los decide el servidor
function applyServerStats(champ, p) {
    if (typeof p.hp === 'number') champ.hp = p.hp
    if (typeof p.maxHp === 'number') champ.maxHp = p.maxHp
    champ.dead = Boolean(p.dead)
    champ.shielded = Boolean(p.shielded)
    if (typeof p.ultimateIn === 'number') champ.nextUltimateAt = performance.now() + p.ultimateIn
}

function renderScoreboard(players) {
    dom.scoreboard.replaceChildren(...[...players]
        .sort((a, b) => b.wins - a.wins)
        .map((p) => {
            const li = document.createElement('li')
            li.className = p.id === state.myId ? 'is-me' : ''
            const name = document.createElement('span')
            name.textContent = `${p.name} · ${p.champion} · Lv${p.level || 1}${p.dead ? ' 💀' : ''}`
            const wins = document.createElement('strong')
            wins.textContent = `${p.wins} 🏆`
            li.append(name, wins)
            return li
        }))
}

async function loadLanInfo() {
    let url = location.origin
    try {
        const { lanUrls } = await (await fetch('/info')).json()
        // si abriste "localhost", comparte la IP de la red en su lugar
        if (/^(localhost|127\.)/.test(location.hostname) && lanUrls.length) url = lanUrls[0]
    } catch { /* se usa location.origin */ }
    dom.lanUrl.textContent = url
}

function sendPosition(now) {
    const p = state.player
    if (now - state.lastSent < SEND_MS) return
    if (p.dead || (p.x === state.sentX && p.y === state.sentY)) return
    state.lastSent = now
    state.sentX = p.x
    state.sentY = p.y
    wsSend({ type: 'move', x: p.x, y: p.y })
}

function leaveMultiplayer() {
    state.ws?.close()
    location.reload()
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
    state.message = { text, until: performance.now() + ms }
    updateMapStatus()
}

function arenaStatus() {
    const { icon, label } = ARENAS[state.mapId]
    return `Arena: ${icon} ${label}${hasArenaBonus(state.player) ? ' (+10% damage for you)' : ''}`
}

function updateMapStatus() {
    let text
    if (state.message && performance.now() < state.message.until) {
        text = state.message.text
    } else if (state.mode === 'single') {
        text = `Defeated: ${state.kills} · Level ${state.player?.level || 1} · ${arenaStatus()}`
    } else {
        const others = state.enemies.length
        text = others
            ? `${others + 1} players online · ${arenaStatus()}`
            : 'You are alone in the arena. Share the link below!'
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

function gameLoop(now) {
    const dt = Math.min((now - state.lastFrame) / 1000, 0.05)
    state.lastFrame = now

    const p = state.player
    const dx = (state.pressed.has('right') ? 1 : 0) - (state.pressed.has('left') ? 1 : 0)
    const dy = (state.pressed.has('down') ? 1 : 0) - (state.pressed.has('up') ? 1 : 0)
    const len = Math.hypot(dx, dy) || 1
    p.vx = (dx / len) * SPEED
    p.vy = (dy / len) * SPEED
    if (!p.dead) p.move(dt)

    if (state.mode === 'single') {
        updateCpuEnemies(dt)
        updateSingleCombat(now, dt)
    } else {
        state.enemies.forEach((e) => e.interpolate(dt))
        sendPosition(now)
    }

    draw()
    updateMapStatus()
    updateUltimateButton(now)
    state.rafId = requestAnimationFrame(gameLoop)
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
    if (target instanceof Champion) target.hitAt = performance.now() // se sacude al recibir el golpe
    const head = target.y + target.size - target.size * (target.scale || 1) * SPRITE_ZOOM * 0.9
    state.floaters.push({
        x: target.x + target.size / 2 + (Math.random() - 0.5) * 0.025, // un poco corrido para que no se encimen
        y: head,
        damage,
        mult,
        at: performance.now(),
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
    const ahead = state.mode === 'multi' ? Math.min((performance.now() - state.projectilesAt) / 1000, 0.1) : 0
    const small = Math.max(3, Combat.PROJECTILE_RADIUS * world)
    const big = Math.max(4, Combat.ULTIMATE_RADIUS * world)
    for (const pr of state.projectiles) {
        const r = pr.big ? big : small
        const x = (pr.x + pr.vx * ahead) * world - camX
        const y = (pr.y + pr.vy * ahead) * world - camY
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
        time: performance.now(),
        frame: ++state.frame,
        cssScale: dom.canvas.clientWidth / width || 1,
    }
    drawOutside(view)
    drawArena(view)
    drawArenaEdge(view)
    Terrain.MAPS[state.mapId].bridges.forEach((b) => drawBridge(b, view))
    state.enemies.forEach((e) => e.draw('#ff8a80', view))
    p.draw('#ffd34d', view)
    drawProjectiles(view)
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
        // Espacio en la arena: ultimate, sin bajar la página ni "apretar" el botón que tenga el foco
        if (isSpace(e) && inArena() && e.target !== dom.nameInput) {
            e.preventDefault()
            if (!e.repeat) useUltimate()
            return
        }
        const dir = KEY_DIRS[e.key]
        if (!dir || !state.rafId || e.target === dom.nameInput) return
        e.preventDefault()
        state.pressed.add(dir)
    })
    window.addEventListener('keyup', (e) => {
        if (isSpace(e) && inArena() && e.target !== dom.nameInput) e.preventDefault()
        const dir = KEY_DIRS[e.key]
        if (dir) state.pressed.delete(dir)
    })
    window.addEventListener('blur', () => state.pressed.clear())

    dom.ultimateButton.addEventListener('pointerdown', (e) => {
        e.preventDefault() // no toma el foco, así Espacio sigue siendo el ultimate
        useUltimate()
    })
    dom.ultimateButton.addEventListener('contextmenu', (e) => e.preventDefault())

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
function setPlayerLevel(level, reason) {
    const up = level > state.player.level
    if (level !== state.player.level) Combat.levelUp(state.player, level)
    showMapMessage(up ? `${reason} Level up: Lv ${level}! ⬆` : reason)
}

// ================= FONDO DEL MENÚ =================
// Las 5 arenas pasan una tras otra con el mismo círculo y destello que el cambio de mapa del juego.
// Liviano: solo redibuja cuando cambia el cuadro de la animación (o durante el cambio de arena),
// se detiene con la pestaña oculta y durante la partida, y con "reducir movimiento" pasa a un fundido lento.
const menuBackground = (() => {
    const canvas = $('bg-arena')
    const order = ['NEUTRAL', 'FIRE', 'WATER', 'NATURE', 'LIGHTNING', 'SHADOW']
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

// ================= INICIO =================
function init() {
    renderChampionCards()
    renderRules()
    menuBackground.start()
    setupControls()
    try { dom.nameInput.value = localStorage.getItem('retroarena:name') || '' } catch { /* sin storage */ }

    dom.modeButtons.forEach((btn) => btn.addEventListener('click', () => chooseMode(btn.dataset.mode)))
    dom.backButton.addEventListener('click', () => showScreen('mode'))
    dom.championButton.addEventListener('click', onSelectChampion)
    dom.nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') onSelectChampion() })
    dom.leaveButton.addEventListener('click', () => (state.mode === 'multi' ? leaveMultiplayer() : location.reload()))
    dom.copyLink.addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText(dom.lanUrl.textContent)
            dom.copyLink.textContent = 'Copied!'
        } catch {
            dom.copyLink.textContent = 'Copy failed'
        }
        setTimeout(() => { dom.copyLink.textContent = 'Copy' }, 1500)
    })
}

init()
