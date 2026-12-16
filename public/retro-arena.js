'use strict'

// ================= CONFIG =================
const ATTACKS_PER_BATTLE = 5
const SPEED = 0.125 // fracción del mapa por segundo
const SIZE = 0.05 // tamaño del campeón relativo al mapa (igual que en el servidor)
const ZOOM = 1.6 // la arena mide 1.6 pantallas de alto; la cámara sigue a tu campeón
const SPRITE_ZOOM = 1.84 // los campeones se dibujan más grandes que su caja de colisión; los pies quedan en el mismo lugar
const SEND_MS = 50 // envío de posición en multijugador
const SPAWN_GRACE_MS = 1500

// Ciclo de 5 elementos (igual que config.js del servidor): cada uno vence a 2 y pierde contra 2
const ELEMENTS = {
    FIRE: { icon: '🔥', label: 'Fire', beats: ['NATURE', 'SHADOW'] },
    WATER: { icon: '💧', label: 'Water', beats: ['FIRE', 'SHADOW'] },
    NATURE: { icon: '🌿', label: 'Nature', beats: ['WATER', 'LIGHTNING'] },
    LIGHTNING: { icon: '⚡', label: 'Lightning', beats: ['WATER', 'FIRE'] },
    SHADOW: { icon: '🌑', label: 'Shadow', beats: ['NATURE', 'LIGHTNING'] },
}

// 3 ataques de su elemento + 2 que cubren sus debilidades
const CHAMPIONS = {
    Sorceress: { sprite: './assets/champions/sorceress.gif', element: 'FIRE', scale: 1.6, attacks: ['FIRE', 'FIRE', 'FIRE', 'NATURE', 'SHADOW'] },
    Shaman: { sprite: './assets/champions/shaman.gif', element: 'WATER', scale: 1.15, attacks: ['WATER', 'WATER', 'WATER', 'SHADOW', 'FIRE'] },
    Behemoth: { sprite: './assets/champions/behemoth.gif', element: 'NATURE', attacks: ['NATURE', 'NATURE', 'NATURE', 'WATER', 'LIGHTNING'] },
    Knight: { sprite: './assets/champions/knight.gif', element: 'LIGHTNING', scale: 1.15, attacks: ['LIGHTNING', 'LIGHTNING', 'LIGHTNING', 'FIRE', 'WATER'] },
    Reaper: { sprite: './assets/champions/reaper.gif', element: 'SHADOW', scale: 1.4, attacks: ['SHADOW', 'SHADOW', 'SHADOW', 'LIGHTNING', 'NATURE'] },
}

// ================= DOM =================
const $ = (id) => document.getElementById(id)
const screens = {
    mode: $('select-mode'),
    select: $('select-champion'),
    map: $('see-map'),
    battle: $('select-attack'),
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
    lanInfo: $('lan-info'),
    lanUrl: $('lan-url'),
    copyLink: $('copy-link'),
    scoreboard: $('scoreboard'),
    leaveButton: $('leave-button'),
    canvas: $('map'),
    sprites: $('map-sprites'),
    attacks: $('attacks-container'),
    score: $('score'),
    playerChampion: $('player-champion'),
    enemyChampion: $('enemy-champion'),
    playerPhoto: $('player-photo'),
    enemyPhoto: $('enemy-photo'),
    playerLevel: $('player-level'),
    enemyLevel: $('enemy-level'),
    playerAura: $('player-aura'),
    enemyAura: $('enemy-aura'),
    playerWins: $('player-wins'),
    enemyWins: $('enemy-wins'),
    playerAttacks: $('player-attacks'),
    enemyAttacks: $('enemy-attacks'),
    continueButton: $('continue-button'),
    restartButton: $('restart-button'),
}
const ctx = dom.canvas.getContext('2d')

// ================= ESTADO =================
const state = {
    mode: null, // 'single' | 'multi'
    championName: null,
    player: null,
    enemies: [], // CPU: enemigos; multi: otros jugadores
    currentEnemy: null,
    pressed: new Set(),
    rafId: null,
    lastFrame: 0,
    safeUntil: 0,
    picked: [],
    battleOpen: false,
    // multijugador
    ws: null,
    myId: null,
    lastSent: 0,
    sentX: null,
    sentY: null,
    pendingSpawn: null,
    camera: { x: 0, y: 0 },
    frame: 0,
}

// ================= UTILIDADES =================
const random = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min
const clamp = (v, min, max) => Math.min(Math.max(v, min), max)
const shuffle = (arr) => {
    const a = [...arr]
    for (let i = a.length - 1; i > 0; i--) {
        const j = random(0, i)
        ;[a[i], a[j]] = [a[j], a[i]]
    }
    return a
}

// La arena de fuego se dibuja con código (public/arena-art.js), en pixel art, a partir de la grilla
// de terrain.js. Se arman unos cuadros con la lava en distintas posiciones para que fluya.
const ARENA_FRAMES = 4
const ARENA_FRAME_MS = 220
let arenaFrames = null
function getArenaFrames() {
    if (!arenaFrames) {
        arenaFrames = []
        for (let phase = 0; phase < ARENA_FRAMES; phase++) {
            const art = ArenaArt.render(Terrain, phase)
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

/** Radio del aura relativo al tamaño del campeón: 0 en nivel 1, crece con cada nivel. */
const auraScale = (level) => (level < 2 ? 0 : Math.min(0.85 + (level - 2) * 0.4, 3))

// Experiencia: ganar da 2 puntos y empatar 1 (dos empates = una victoria); un nivel cada 2 puntos
const XP = { win: 2, tie: 1, lose: 0 }
const levelFromXp = (xp) => 1 + Math.floor(xp / 2)

class Champion {
    constructor(name, { id = null, label = name, x, y, level = 1 } = {}) {
        if (x === undefined || y === undefined) ({ x, y } = Terrain.randomSpot(SIZE))
        this.id = id
        this.name = name
        this.label = label
        this.level = level
        this.element = CHAMPIONS[name].element
        this.sprite = CHAMPIONS[name].sprite
        this.attacks = CHAMPIONS[name].attacks
        this.scale = CHAMPIONS[name].scale || 1 // solo afecta al dibujo, no a la colisión
        this.size = SIZE
        this.x = this.tx = x
        this.y = this.ty = y
        this.vx = 0
        this.vy = 0
        this.inBattle = false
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

    // Sombra y aura van en el canvas (debajo); el GIF va en el DOM para que siga animado
    draw(color, view) {
        const s = this.size * view.world
        const vs = this.scale * SPRITE_ZOOM // tamaño dibujado, relativo a la caja de colisión
        const px = this.x * view.world - view.camX
        const py = this.y * view.world - view.camY
        const cx = px + s / 2
        const feet = py + s * 0.95

        const aura = auraScale(this.level)
        if (aura) {
            const rgb = AURA_COLORS[this.element]
            const pulse = 1 + Math.sin(view.time / 260 + this.x * 10) * 0.08
            const r = s * vs * (0.55 + 0.45 * aura) * pulse // relativo al sprite dibujado
            const cy = py + s - (s * vs) / 2 // centro del cuerpo dibujado
            const glow = ctx.createRadialGradient(cx, cy, r * 0.15, cx, cy, r)
            glow.addColorStop(0, `rgba(${rgb}, 0.55)`)
            glow.addColorStop(0.6, `rgba(${rgb}, 0.22)`)
            glow.addColorStop(1, `rgba(${rgb}, 0)`)
            ctx.globalAlpha = this.inBattle ? 0.45 : 1
            ctx.fillStyle = glow
            ctx.beginPath()
            ctx.arc(cx, cy, r, 0, Math.PI * 2)
            ctx.fill()
            ctx.strokeStyle = `rgba(${rgb}, 0.7)`
            ctx.lineWidth = 2
            ctx.setLineDash([6, 8])
            ctx.lineDashOffset = -view.time / 40
            ctx.beginPath()
            ctx.ellipse(cx, feet, r * 0.8, r * 0.28, 0, 0, Math.PI * 2)
            ctx.stroke()
            ctx.setLineDash([])
        }

        ctx.globalAlpha = this.inBattle ? 0.45 : 1
        ctx.fillStyle = 'rgba(0,0,0,.35)'
        ctx.beginPath()
        ctx.ellipse(cx, feet, s * 0.35, s * 0.08, 0, 0, Math.PI * 2)
        ctx.fill()
        ctx.globalAlpha = 1

        // GIF animado y nombre (DOM encima del canvas)
        if (!this.el) {
            this.el = document.createElement('div')
            this.el.className = 'map-sprite'
            const img = document.createElement('img')
            img.src = this.sprite
            img.alt = ''
            const tag = document.createElement('span')
            this.el.append(img, tag)
        }
        if (!this.el.isConnected) dom.sprites.appendChild(this.el)
        this.el.dataset.frame = view.frame
        const d = s * vs // apoyado en los pies y centrado
        const k = view.cssScale
        const img = this.el.firstChild
        img.style.width = img.style.height = `${d * k}px`
        img.style.transform = `translate(${(px + (s - d) / 2) * k}px, ${(py + s - d) * k}px)`
        img.style.opacity = this.inBattle ? 0.45 : 1
        const tag = this.el.lastChild
        const text = `${this.label} · Lv${this.level}${this.inBattle ? ' ⚔' : ''}`
        if (tag.textContent !== text) tag.textContent = text
        tag.style.color = color
        tag.style.fontSize = `${Math.max(8, s * SPRITE_ZOOM * 0.11) * k}px`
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
        .map(([name, { sprite, element, attacks, scale = 1 }]) => `
            <input type="radio" name="champion" id="champ-${name}" value="${name}" />
            <label class="champion-card" for="champ-${name}" data-element="${element}">
                <img src="${sprite}" alt="${name}" width="120" height="120" style="scale:${Math.min(scale, 1.3)}" />
                <span class="champion-name">${name}</span>
                <span class="champion-element">${ELEMENTS[element].icon} ${ELEMENTS[element].label}</span>
                <span class="champion-attacks" aria-label="Attacks">${attacks.map((a) => ELEMENTS[a].icon).join('')}</span>
            </label>`)
        .join('')
}

// Tabla de reglas: qué vence a qué
function renderRules() {
    const entries = Object.values(ELEMENTS)
    // una fila por elemento: [elemento] beats [víctima 1] [víctima 2]
    const chip = (key) => `<span class="rule-chip" data-element="${key}">${ELEMENTS[key].icon} ${ELEMENTS[key].label}</span>`
    const full = Object.keys(ELEMENTS)
        .map((key) => `
            <li>${chip(key)}<span class="rule-verb">beats</span>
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
    state.player = new Champion(state.championName, { label: 'You' })
    state.enemies = spawnCpuEnemies()
    dom.mapTitle.textContent = 'Defeat the champions'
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
    if (state.battleOpen) {
        endBattle('Connection lost.', 'lose')
        dom.continueButton.hidden = true
        dom.restartButton.hidden = false
    }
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
            state.player = new Champion(state.championName, { x: msg.x, y: msg.y, label: dom.nameInput.value || 'You' })
            state.player.level = msg.players.find((p) => p.id === msg.id)?.level || 1
            state.enemies = []
            syncPlayers(msg.players)
            dom.mapTitle.textContent = 'Multiplayer arena'
            dom.lanInfo.hidden = false
            dom.scoreboard.hidden = false
            loadLanInfo()
            enterMap()
            break
        case 'state':
            syncPlayers(msg.players)
            break
        case 'battle-start':
            startBattle(new Champion(msg.opponent.champion, {
                id: msg.opponent.id, label: msg.opponent.name, level: msg.opponent.level || 1, x: 0, y: 0,
            }))
            break
        case 'opponent-ready':
            if (state.picked.length < ATTACKS_PER_BATTLE) dom.score.textContent = 'Your opponent is ready! Hurry up!'
            break
        case 'battle-result':
            showBattleResult(msg.yourAttacks, msg.enemyAttacks, msg.result)
            if (msg.yourLevel) setPlayerLevel(msg.yourLevel)
            break
        case 'battle-cancel':
            endBattle(msg.reason, 'tie')
            break
        case 'respawn':
            state.pendingSpawn = { x: msg.x, y: msg.y }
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
        state.player.inBattle = me.inBattle
        if (me.level) state.player.level = me.level
    }
    state.enemies = players
        .filter((p) => p.id !== state.myId && CHAMPIONS[p.champion])
        .map((p) => {
            const existing = state.enemies.find((e) => e.id === p.id)
            const enemy = existing || new Champion(p.champion, { id: p.id, x: p.x, y: p.y })
            enemy.label = p.name
            enemy.tx = p.x
            enemy.ty = p.y
            enemy.inBattle = p.inBattle
            enemy.level = p.level || 1
            return enemy
        })
    renderScoreboard(players)
    updateMapStatus()
}

function renderScoreboard(players) {
    dom.scoreboard.replaceChildren(...[...players]
        .sort((a, b) => b.wins - a.wins)
        .map((p) => {
            const li = document.createElement('li')
            li.className = p.id === state.myId ? 'is-me' : ''
            const name = document.createElement('span')
            name.textContent = `${p.name} · ${p.champion} · Lv${p.level || 1}${p.inBattle ? ' ⚔' : ''}`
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
    if (p.x === state.sentX && p.y === state.sentY) return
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
    // la escala del mundo sale del alto disponible, así los campeones mantienen su tamaño;
    // el ancho usa toda la ventana para ver más arena a los costados
    const base = Math.max(240, Math.floor(Math.min(window.innerWidth - 40, (window.innerHeight * 0.74) / Terrain.MAP_H, 980)))
    state.worldBase = base
    dom.canvas.height = Math.round(base * Terrain.MAP_H)
    dom.canvas.width = Math.max(240, Math.floor(Math.min(window.innerWidth - 40, base * ZOOM, 1600)))
}

function updateMapStatus() {
    if (state.mode === 'single') {
        dom.mapStatus.textContent = `Enemies left: ${state.enemies.length}`
        return
    }
    const others = state.enemies.length
    dom.mapStatus.textContent = others
        ? `${others + 1} players online · touch someone to battle!`
        : 'You are alone in the arena. Share the link below!'
}

function enterMap() {
    showScreen('map')
    resizeCanvas()
    resumeMap()
}

function resumeMap() {
    state.pressed.clear()
    state.lastFrame = performance.now()
    state.safeUntil = state.lastFrame + SPAWN_GRACE_MS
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
    p.move(dt)

    if (state.mode === 'single') {
        updateCpuEnemies(dt)
    } else {
        state.enemies.forEach((e) => e.interpolate(dt))
        sendPosition(now)
    }

    draw()

    // En un jugador la colisión se calcula aquí; en multijugador la decide el servidor
    if (state.mode === 'single' && now > state.safeUntil) {
        const hit = state.enemies.find((e) => p.overlaps(e))
        if (hit) return startBattle(hit)
    }

    state.rafId = requestAnimationFrame(gameLoop)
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

function draw() {
    const { width, height } = dom.canvas
    const p = state.player
    const world = (state.worldBase || width) * ZOOM
    // la cámara sigue a tu campeón sin salirse del mapa
    const camX = clamp((p.x + p.size / 2) * world - width / 2, 0, Math.max(0, world - width))
    const camY = clamp((p.y + p.size / 2) * world - height / 2, 0, Math.max(0, world * Terrain.MAP_H - height))
    const view = {
        world, camX, camY,
        time: performance.now(),
        frame: ++state.frame,
        cssScale: dom.canvas.clientWidth / width || 1,
    }
    ctx.clearRect(0, 0, width, height)
    const frames = getArenaFrames()
    ctx.imageSmoothingEnabled = false // pixel art: píxeles nítidos al agrandar
    ctx.drawImage(frames[Math.floor(view.time / ARENA_FRAME_MS) % frames.length], -camX, -camY, world, world * Terrain.MAP_H)
    ctx.imageSmoothingEnabled = true
    Terrain.BRIDGES.forEach((b) => drawBridge(b, view))
    state.enemies.forEach((e) => e.draw('#ff8a80', view))
    p.draw('#ffd34d', view)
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

function setupControls() {
    window.addEventListener('keydown', (e) => {
        const dir = KEY_DIRS[e.key]
        if (!dir || !state.rafId || e.target === dom.nameInput) return
        e.preventDefault()
        state.pressed.add(dir)
    })
    window.addEventListener('keyup', (e) => {
        const dir = KEY_DIRS[e.key]
        if (dir) state.pressed.delete(dir)
    })
    window.addEventListener('blur', () => state.pressed.clear())

    document.querySelectorAll('.dpad-btn').forEach((btn) => {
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

// ================= 4. COMBATE =================
function startBattle(enemy) {
    pauseMap()
    state.currentEnemy = enemy
    state.picked = []
    state.battleOpen = true

    dom.playerChampion.textContent = state.player.label
    dom.enemyChampion.textContent = enemy.label
    dom.playerPhoto.src = state.player.sprite
    dom.playerPhoto.alt = state.player.name
    dom.enemyPhoto.src = enemy.sprite
    dom.enemyPhoto.alt = enemy.name
    dom.playerPhoto.style.scale = state.player.scale
    dom.enemyPhoto.style.scale = enemy.scale
    renderFighterLevel(dom.playerLevel, dom.playerAura, state.player)
    renderFighterLevel(dom.enemyLevel, dom.enemyAura, enemy)
    dom.playerWins.textContent = '0'
    dom.enemyWins.textContent = '0'
    dom.playerAttacks.innerHTML = ''
    dom.enemyAttacks.innerHTML = ''
    dom.score.textContent = 'Good luck!'
    dom.score.className = ''
    dom.continueButton.hidden = true
    dom.restartButton.hidden = true

    dom.attacks.innerHTML = state.player.attacks
        .map((el, i) => `<button class="attack-button" type="button" data-index="${i}" data-element="${el}"
            aria-label="${el.toLowerCase()} attack">${ELEMENTS[el].icon}</button>`)
        .join('')

    showScreen('battle')
}

function renderFighterLevel(levelEl, auraEl, champ) {
    levelEl.textContent = `Lv ${champ.level}`
    const aura = auraScale(champ.level)
    auraEl.hidden = !aura
    auraEl.style.setProperty('--aura', aura)
    auraEl.style.setProperty('--aura-rgb', AURA_COLORS[champ.element])
}

function setPlayerLevel(level) {
    if (level === state.player.level) return
    state.player.level = level
    renderFighterLevel(dom.playerLevel, dom.playerAura, state.player)
    dom.playerLevel.classList.remove('level-up')
    void dom.playerLevel.offsetWidth
    dom.playerLevel.classList.add('level-up')
}

function onAttackClick(e) {
    const btn = e.target.closest('.attack-button')
    if (!btn || btn.disabled || !state.battleOpen || state.picked.length >= ATTACKS_PER_BATTLE) return

    btn.disabled = true
    state.picked.push(btn.dataset.element)
    dom.score.textContent = `${state.picked.length}/${ATTACKS_PER_BATTLE} attacks chosen`

    if (state.picked.length < ATTACKS_PER_BATTLE) return
    if (state.mode === 'single') {
        showBattleResult(state.picked, shuffle(state.currentEnemy.attacks))
    } else {
        dom.score.textContent = 'Waiting for your opponent…'
        wsSend({ type: 'attacks', attacks: state.picked })
    }
}

function roundResult(mine, theirs) {
    if (mine === theirs) return 'tie'
    return ELEMENTS[mine].beats.includes(theirs) ? 'win' : 'lose'
}

function showBattleResult(mine, theirs) {
    let playerWins = 0
    let enemyWins = 0
    dom.attacks.querySelectorAll('button').forEach((b) => { b.disabled = true })

    mine.forEach((m, i) => {
        const result = roundResult(m, theirs[i])
        if (result === 'win') playerWins++
        if (result === 'lose') enemyWins++
        const opposite = { win: 'lose', lose: 'win', tie: 'tie' }[result]
        addRound(dom.playerAttacks, m, result, i)
        addRound(dom.enemyAttacks, theirs[i], opposite, i)
    })

    dom.playerWins.textContent = playerWins
    dom.enemyWins.textContent = enemyWins
    const result = playerWins > enemyWins ? 'win' : playerWins < enemyWins ? 'lose' : 'tie'
    finishBattle(result)
}

function addRound(list, element, result, index) {
    const li = document.createElement('li')
    li.className = `round round--${result}`
    li.style.animationDelay = `${index * 120}ms`
    li.textContent = ELEMENTS[element].icon
    li.title = `${element} (${result})`
    list.appendChild(li)
}

function finishBattle(result) {
    const messages = { win: 'Victory! 🏆', lose: 'Defeat… 💀', tie: "It's a tie!" }
    endBattle(messages[result], result)

    if (state.mode === 'single') {
        const before = state.player.level
        state.player.xp = (state.player.xp || 0) + XP[result]
        setPlayerLevel(levelFromXp(state.player.xp))
        const levelUp = state.player.level > before ? ` Level up: Lv ${state.player.level}!` : ''
        if (result === 'win') {
            state.enemies = state.enemies.filter((e) => e !== state.currentEnemy)
            dom.score.textContent = `Victory! 🏆${levelUp}`
        } else if (result === 'tie') {
            dom.score.textContent = `It's a tie! +½ level.${levelUp}`
        }
        if (result === 'win' && !state.enemies.length) {
            dom.score.textContent = 'You cleared the arena! 🏆'
            dom.continueButton.hidden = true
            dom.restartButton.hidden = false
        } else if (result === 'lose') {
            dom.continueButton.hidden = true
            dom.restartButton.hidden = false
        }
    }
}

function endBattle(message, result) {
    state.battleOpen = false
    dom.score.textContent = message
    dom.score.className = `result result--${result}`
    dom.continueButton.hidden = false
    dom.restartButton.hidden = state.mode === 'multi' ? false : true
    dom.restartButton.textContent = state.mode === 'multi' ? 'Leave arena' : 'Play again'
}

function continueOnMap() {
    const p = state.player
    if (state.mode === 'multi' && state.pendingSpawn) {
        // el servidor nos recoloca lejos del rival
        p.x = state.pendingSpawn.x
        p.y = state.pendingSpawn.y
        state.pendingSpawn = null
    } else {
        // reaparece en las rocas, lejos de los enemigos, para no re-colisionar al instante
        let spot
        let tries = 0
        do spot = Terrain.randomSpot(p.size)
        while (++tries < 50 && state.enemies.some((e) => tooClose(e, spot)))
        p.x = spot.x
        p.y = spot.y
    }
    updateMapStatus()
    if (state.mode === 'multi' && !state.ws) return onDisconnected()
    enterMap()
}

// ================= INICIO =================
function init() {
    renderChampionCards()
    renderRules()
    setupControls()
    try { dom.nameInput.value = localStorage.getItem('retroarena:name') || '' } catch { /* sin storage */ }

    dom.modeButtons.forEach((btn) => btn.addEventListener('click', () => chooseMode(btn.dataset.mode)))
    dom.backButton.addEventListener('click', () => showScreen('mode'))
    dom.championButton.addEventListener('click', onSelectChampion)
    dom.nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') onSelectChampion() })
    dom.attacks.addEventListener('click', onAttackClick)
    dom.continueButton.addEventListener('click', continueOnMap)
    dom.restartButton.addEventListener('click', () => (state.mode === 'multi' ? leaveMultiplayer() : location.reload()))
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
