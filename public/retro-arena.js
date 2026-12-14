'use strict'

// ================= CONFIG =================
const ATTACKS_PER_BATTLE = 5
const SPEED = 0.35 // fracción del mapa por segundo
const SIZE = 0.16 // tamaño del campeón relativo al mapa (igual que en el servidor)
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
    attacks: $('attacks-container'),
    score: $('score'),
    playerChampion: $('player-champion'),
    enemyChampion: $('enemy-champion'),
    playerPhoto: $('player-photo'),
    enemyPhoto: $('enemy-photo'),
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

const imageCache = {}
function loadImage(src) {
    if (!imageCache[src]) {
        imageCache[src] = new Image()
        imageCache[src].src = src
    }
    return imageCache[src]
}
const mapBackground = loadImage('./assets/map-lava.jpg')

function showScreen(name) {
    Object.entries(screens).forEach(([key, el]) => el.classList.toggle('is-active', key === name))
    window.scrollTo({ top: 0 })
}

// ================= ENTIDADES =================
// Posiciones normalizadas (0..1): se ven igual en cualquier tamaño de pantalla
class Champion {
    constructor(name, { id = null, label = name, x = Math.random() * 0.8, y = Math.random() * 0.8 } = {}) {
        this.id = id
        this.name = name
        this.label = label
        this.sprite = CHAMPIONS[name].sprite
        this.image = loadImage(this.sprite)
        this.attacks = CHAMPIONS[name].attacks
        this.scale = CHAMPIONS[name].scale || 1 // solo afecta al dibujo, no a la colisión
        this.size = SIZE
        this.x = this.tx = x
        this.y = this.ty = y
        this.vx = 0
        this.vy = 0
        this.inBattle = false
    }

    move(dt) {
        this.x = clamp(this.x + this.vx * dt, 0, 1 - this.size)
        this.y = clamp(this.y + this.vy * dt, 0, 1 - this.size)
    }

    // suaviza el movimiento de jugadores remotos
    interpolate(dt) {
        const k = 1 - Math.exp(-dt * 15)
        this.x += (this.tx - this.x) * k
        this.y += (this.ty - this.y) * k
    }

    draw(color) {
        const w = dom.canvas.width
        const s = this.size * w
        const px = this.x * w
        const py = this.y * dom.canvas.height
        ctx.globalAlpha = this.inBattle ? 0.45 : 1
        ctx.fillStyle = 'rgba(0,0,0,.35)'
        ctx.beginPath()
        ctx.ellipse(px + s / 2, py + s * 0.95, s * 0.35, s * 0.08, 0, 0, Math.PI * 2)
        ctx.fill()
        if (this.image.complete && this.image.naturalWidth) {
            const d = s * this.scale // apoyado en los pies y centrado
            ctx.drawImage(this.image, px + (s - d) / 2, py + s - d, d, d)
        }
        ctx.font = `${Math.max(8, s * 0.11)}px "Press Start 2P", monospace`
        ctx.textAlign = 'center'
        ctx.lineWidth = 3
        ctx.strokeStyle = 'rgba(0,0,0,.8)'
        const text = this.inBattle ? `${this.label} ⚔` : this.label
        const ty = py + s - s * Math.min(this.scale, 1.2) - 4 // el nombre no se aleja del cuerpo
        ctx.strokeText(text, px + s / 2, ty)
        ctx.fillStyle = color
        ctx.fillText(text, px + s / 2, ty)
        ctx.globalAlpha = 1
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
    state.player = new Champion(state.championName, { x: 0.42, y: 0.42, label: 'You' })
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
        } while (++tries < 50 && (enemy.overlaps(state.player) || enemies.some((e) => e.overlaps(enemy))))
        enemy.turnIn = 0
        enemies.push(enemy)
    }
    return enemies
}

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
        e.move(dt)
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
            startBattle(new Champion(msg.opponent.champion, { id: msg.opponent.id, label: msg.opponent.name }))
            break
        case 'opponent-ready':
            if (state.picked.length < ATTACKS_PER_BATTLE) dom.score.textContent = 'Your opponent is ready! Hurry up!'
            break
        case 'battle-result':
            showBattleResult(msg.yourAttacks, msg.enemyAttacks, msg.result)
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
            name.textContent = `${p.name} · ${p.champion}${p.inBattle ? ' ⚔' : ''}`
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
    const size = Math.min(window.innerWidth - 32, window.innerHeight * 0.6, 560)
    dom.canvas.width = Math.max(240, Math.floor(size))
    dom.canvas.height = dom.canvas.width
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

function draw() {
    const { width, height } = dom.canvas
    ctx.imageSmoothingEnabled = false // pixel art nítido
    ctx.clearRect(0, 0, width, height)
    if (mapBackground.complete && mapBackground.naturalWidth) {
        ctx.drawImage(mapBackground, 0, 0, width, height)
    } else {
        ctx.fillStyle = '#2a0c0c'
        ctx.fillRect(0, 0, width, height)
    }
    state.enemies.forEach((e) => e.draw('#ff8a80'))
    state.player.draw('#ffd34d')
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
        if (result === 'win') state.enemies = state.enemies.filter((e) => e !== state.currentEnemy)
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
        // separa al jugador del enemigo para no re-colisionar al instante
        p.x = p.x < 0.5 ? clamp(p.x + 0.3, 0, 1 - p.size) : clamp(p.x - 0.3, 0, 1 - p.size)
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
