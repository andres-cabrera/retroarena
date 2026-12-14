'use strict'

// ================= CONFIG =================
const API_BASE = '' // mismo origen que el servidor
const SEARCH_SECONDS = 10
const ATTACKS_PER_BATTLE = 5
const SPEED = 0.35 // fracción del ancho del mapa por segundo
const SYNC_MS = 100 // frecuencia de envío de posición (PvP)
const ATTACK_WAIT_MS = 30000 // tiempo máximo esperando ataques del rival
const CPU_ENEMIES = 3
const SPAWN_GRACE_MS = 1500 // inmunidad a colisiones al entrar al mapa

const ELEMENTS = {
    FIRE: { icon: '🔥', beats: 'EARTH' },
    WATER: { icon: '💧', beats: 'FIRE' },
    EARTH: { icon: '🌱', beats: 'WATER' },
}

const CHAMPIONS = {
    Warrior: { sprite: './assets/warrior1.gif', attacks: ['WATER', 'WATER', 'WATER', 'FIRE', 'EARTH'] },
    Mage: { sprite: './assets/mage1.gif', attacks: ['EARTH', 'EARTH', 'EARTH', 'WATER', 'FIRE'] },
    Rogue: { sprite: './assets/rogue1.gif', attacks: ['FIRE', 'FIRE', 'FIRE', 'WATER', 'EARTH'] },
}

// ================= DOM =================
const $ = (id) => document.getElementById(id)
const screens = {
    select: $('select-champion'),
    search: $('search-opponent'),
    map: $('see-map'),
    battle: $('select-attack'),
}
const dom = {
    cards: $('cards-container'),
    championButton: $('champion-button'),
    timer: $('timer-text'),
    playCpu: $('play-cpu'),
    cancelSearch: $('cancel-search'),
    mapStatus: $('map-status'),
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
    playerId: null,
    mode: null, // 'pvp' | 'cpu'
    championName: null,
    player: null,
    enemies: [],
    currentEnemy: null,
    pressed: new Set(),
    rafId: null,
    lastFrame: 0,
    lastSync: 0,
    syncing: false,
    searchTimer: null,
    searchPoll: null,
    attackPoll: null,
    picked: [],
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

async function api(path, options = {}) {
    const res = await fetch(`${API_BASE}${path}`, {
        ...options,
        headers: { 'Content-Type': 'application/json', ...options.headers },
        body: options.body ? JSON.stringify(options.body) : undefined,
    })
    if (!res.ok) {
        const err = new Error(`HTTP ${res.status}`)
        err.status = res.status
        try { Object.assign(err, await res.json()) } catch { /* sin cuerpo */ }
        throw err
    }
    const type = res.headers.get('content-type') || ''
    return type.includes('application/json') ? res.json() : res.text()
}

function showScreen(name) {
    Object.entries(screens).forEach(([key, el]) => el.classList.toggle('is-active', key === name))
    window.scrollTo({ top: 0 })
}

// ================= ENTIDADES =================
// Las posiciones se guardan normalizadas (0..1) para que funcionen igual
// en pantallas de distinto tamaño.
class Champion {
    constructor(name, { id = null, x = Math.random() * 0.8, y = Math.random() * 0.8 } = {}) {
        this.id = id
        this.name = name
        this.sprite = CHAMPIONS[name].sprite
        this.image = loadImage(this.sprite)
        this.attacks = CHAMPIONS[name].attacks
        this.size = 0.16
        this.x = x
        this.y = y
        this.vx = 0
        this.vy = 0
    }

    move(dt) {
        this.x = clamp(this.x + this.vx * dt, 0, 1 - this.size)
        this.y = clamp(this.y + this.vy * dt, 0, 1 - this.size)
    }

    draw(color) {
        const w = dom.canvas.width
        const s = this.size * w
        const px = this.x * w
        const py = this.y * dom.canvas.height
        ctx.fillStyle = 'rgba(0,0,0,.35)'
        ctx.beginPath()
        ctx.ellipse(px + s / 2, py + s * 0.95, s * 0.35, s * 0.08, 0, 0, Math.PI * 2)
        ctx.fill()
        if (this.image.complete && this.image.naturalWidth) ctx.drawImage(this.image, px, py, s, s)
        ctx.fillStyle = color
        ctx.font = `${Math.max(8, s * 0.12)}px "Press Start 2P", monospace`
        ctx.textAlign = 'center'
        ctx.fillText(this.name, px + s / 2, py - 4)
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

// ================= 1. SELECCIÓN =================
function renderChampionCards() {
    dom.cards.innerHTML = Object.entries(CHAMPIONS)
        .map(([name, { sprite, attacks }]) => `
            <input type="radio" name="champion" id="champ-${name}" value="${name}" />
            <label class="champion-card" for="champ-${name}">
                <img src="${sprite}" alt="${name}" width="120" height="120" />
                <span class="champion-name">${name}</span>
                <span class="champion-attacks">${attacks.map((a) => ELEMENTS[a].icon).join('')}</span>
            </label>`)
        .join('')
}

async function joinGame() {
    try {
        state.playerId = await api('/join')
    } catch (err) {
        console.warn('Server unavailable, CPU mode only', err)
        state.playerId = null
    }
}

async function onSelectChampion() {
    const checked = dom.cards.querySelector('input[name="champion"]:checked')
    if (!checked) {
        dom.cards.classList.remove('shake')
        void dom.cards.offsetWidth // reinicia la animación
        dom.cards.classList.add('shake')
        return
    }
    state.championName = checked.value

    if (!state.playerId) return startMap('cpu')

    try {
        await api(`/champion/${state.playerId}`, { method: 'POST', body: { champion: state.championName } })
        startSearch()
    } catch (err) {
        console.warn('Could not register champion, playing vs CPU', err)
        startMap('cpu')
    }
}

// ================= 2. BÚSQUEDA =================
function startSearch() {
    showScreen('search')
    let remaining = SEARCH_SECONDS
    dom.timer.textContent = remaining

    state.searchTimer = setInterval(() => {
        remaining--
        dom.timer.textContent = Math.max(remaining, 0)
        if (remaining <= 0) {
            stopSearch()
            startMap('cpu')
        }
    }, 1000)

    const poll = async () => {
        try {
            const { opponents } = await api(`/opponents?playerId=${encodeURIComponent(state.playerId)}`)
            if (opponents.length && state.searchPoll) {
                stopSearch()
                startMap('pvp', opponents[0])
            }
        } catch (err) {
            console.warn('Search error', err)
        }
    }
    state.searchPoll = setInterval(poll, 700)
    poll()
}

function stopSearch() {
    clearInterval(state.searchTimer)
    clearInterval(state.searchPoll)
    state.searchTimer = null
    state.searchPoll = null
}

// ================= 3. MAPA =================
function resizeCanvas() {
    const size = Math.min(window.innerWidth - 32, window.innerHeight * 0.6, 560)
    dom.canvas.width = Math.max(240, Math.floor(size))
    dom.canvas.height = dom.canvas.width
}

function spawnCpuEnemies() {
    const names = Object.keys(CHAMPIONS)
    const enemies = []
    for (let i = 0; i < CPU_ENEMIES; i++) {
        let enemy
        do {
            enemy = new Champion(names[i % names.length], { id: `cpu-${i}` })
        } while (enemy.overlaps(state.player) || enemies.some((e) => e.overlaps(enemy)))
        enemy.turnIn = 0
        enemies.push(enemy)
    }
    return enemies
}

function startMap(mode, opponent = null) {
    if (mode === 'cpu') {
        // fuera del matchmaking: nadie debe emparejarse con un jugador vs CPU
        leaveServer()
        state.playerId = null
    }
    state.mode = mode
    state.player = new Champion(state.championName, mode === 'cpu' ? { x: 0.42, y: 0.42 } : pvpSpawn(opponent.id))
    state.enemies = mode === 'cpu' ? spawnCpuEnemies() : []
    state.opponentId = opponent?.id ?? null
    updateMapStatus()
    showScreen('map')
    resizeCanvas()
    resumeMap()
}

// En PvP los jugadores aparecen en esquinas opuestas (decidido por el orden de los IDs)
function pvpSpawn(opponentId) {
    return state.playerId < opponentId ? { x: 0.04, y: 0.04 } : { x: 0.8, y: 0.8 }
}

function updateMapStatus() {
    dom.mapStatus.textContent = state.mode === 'cpu'
        ? `CPU mode · enemies left: ${state.enemies.length}`
        : state.enemies.length ? 'Online · your opponent is on the map!' : 'Online · waiting for opponent position…'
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

    if (state.mode === 'cpu') updateCpuEnemies(dt)
    else if (now - state.lastSync > SYNC_MS) syncPosition(now)

    draw()

    const hit = now > state.safeUntil && state.enemies.find((e) => p.overlaps(e))
    if (hit) return startBattle(hit)

    state.rafId = requestAnimationFrame(gameLoop)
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

async function syncPosition(now, inBattle = false) {
    if (state.syncing && !inBattle) return // evita acumular peticiones
    state.syncing = true
    state.lastSync = now
    try {
        const { enemies, opponentLeft } = await api(`/champion/${state.playerId}/position`, {
            method: 'POST',
            body: { x: state.player.x, y: state.player.y, inBattle },
        })
        if (inBattle || !state.rafId) return // ya estamos en combate
        if (opponentLeft && !enemies.length) return onOpponentLeft()
        state.enemies = enemies
            .filter((e) => CHAMPIONS[e.champion?.name])
            .map((e) => {
                const existing = state.enemies.find((old) => old.id === e.id)
                const enemy = existing || new Champion(e.champion.name, { id: e.id })
                enemy.x = e.x
                enemy.y = e.y
                enemy.inBattle = e.inBattle
                return enemy
            })
        updateMapStatus()
        // si el rival ya chocó contigo, entras al combate aunque tu vista vaya con retraso
        const challenger = state.enemies.find((e) => e.inBattle)
        if (challenger) startBattle(challenger)
    } catch (err) {
        if (err.status === 404) onOpponentLeft()
        else console.warn('Sync error', err)
    } finally {
        state.syncing = false
    }
}

function onOpponentLeft() {
    pauseMap()
    alert('Your opponent left. Switching to CPU mode.')
    startMap('cpu')
}

function draw() {
    const { width, height } = dom.canvas
    ctx.clearRect(0, 0, width, height)
    if (mapBackground.complete && mapBackground.naturalWidth) {
        ctx.drawImage(mapBackground, 0, 0, width, height)
    } else {
        ctx.fillStyle = '#2a0c0c'
        ctx.fillRect(0, 0, width, height)
    }
    state.enemies.forEach((e) => e.draw('#ff6b6b'))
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
        if (!dir || !state.rafId) return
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
    if (state.mode === 'pvp') syncPosition(performance.now(), true) // avisa al rival
    state.currentEnemy = enemy
    state.picked = []

    dom.playerChampion.textContent = state.player.name
    dom.enemyChampion.textContent = enemy.name
    dom.playerPhoto.src = state.player.sprite
    dom.playerPhoto.alt = state.player.name
    dom.enemyPhoto.src = enemy.sprite
    dom.enemyPhoto.alt = enemy.name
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
    if (!btn || btn.disabled || state.picked.length >= ATTACKS_PER_BATTLE) return

    btn.disabled = true
    state.picked.push(btn.dataset.element)
    dom.score.textContent = `${state.picked.length}/${ATTACKS_PER_BATTLE} attacks chosen`

    if (state.picked.length === ATTACKS_PER_BATTLE) {
        if (state.mode === 'cpu') resolveBattle(shuffle(state.currentEnemy.attacks))
        else sendAttacksPvp()
    }
}

async function sendAttacksPvp() {
    dom.score.textContent = 'Waiting for your opponent…'
    try {
        await api(`/champion/${state.playerId}/attacks`, { method: 'POST', body: { attacks: state.picked } })
    } catch (err) {
        return endWithError('Connection lost with your opponent.')
    }

    const startedAt = Date.now()
    let busy = false
    state.attackPoll = setInterval(async () => {
        if (busy) return
        if (Date.now() - startedAt > ATTACK_WAIT_MS) {
            clearInterval(state.attackPoll)
            return endWithError('Your opponent did not answer in time.')
        }
        busy = true
        try {
            const { attacks } = await api(
                `/champion/${state.opponentId}/attacks?playerId=${encodeURIComponent(state.playerId)}`)
            if (attacks.length === ATTACKS_PER_BATTLE) {
                clearInterval(state.attackPoll)
                resolveBattle(attacks)
            }
        } catch (err) {
            clearInterval(state.attackPoll)
            endWithError('Your opponent left the battle.')
        } finally {
            busy = false
        }
    }, 500)
}

function roundResult(mine, theirs) {
    if (mine === theirs) return 'tie'
    return ELEMENTS[mine].beats === theirs ? 'win' : 'lose'
}

function resolveBattle(enemyAttacks) {
    let playerWins = 0
    let enemyWins = 0

    state.picked.forEach((mine, i) => {
        const theirs = enemyAttacks[i]
        const result = roundResult(mine, theirs)
        if (result === 'win') playerWins++
        if (result === 'lose') enemyWins++
        addRound(dom.playerAttacks, mine, result === 'win' ? 'win' : result === 'tie' ? 'tie' : 'lose', i)
        addRound(dom.enemyAttacks, theirs, result === 'lose' ? 'win' : result === 'tie' ? 'tie' : 'lose', i)
    })

    dom.playerWins.textContent = playerWins
    dom.enemyWins.textContent = enemyWins

    if (playerWins > enemyWins) finishBattle('win')
    else if (playerWins < enemyWins) finishBattle('lose')
    else finishBattle('tie')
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
    dom.score.textContent = messages[result]
    dom.score.className = `result result--${result}`

    if (state.mode === 'cpu') {
        if (result === 'win') {
            state.enemies = state.enemies.filter((e) => e !== state.currentEnemy)
            if (!state.enemies.length) {
                dom.score.textContent = 'You cleared the arena! 🏆'
                dom.restartButton.hidden = false
                return
            }
        }
        if (result === 'lose') {
            dom.restartButton.hidden = false
            return
        }
        // victoria parcial o empate: vuelve al mapa lejos del enemigo
        dom.continueButton.hidden = false
        return
    }
    dom.restartButton.hidden = false
}

function endWithError(message) {
    dom.score.textContent = message
    dom.score.className = 'result result--lose'
    dom.restartButton.hidden = false
}

function continueOnMap() {
    // separa al jugador del enemigo para no re-colisionar al instante
    const p = state.player
    p.x = p.x < 0.5 ? clamp(p.x + 0.3, 0, 1 - p.size) : clamp(p.x - 0.3, 0, 1 - p.size)
    updateMapStatus()
    showScreen('map')
    resumeMap()
}

// ================= CICLO DE VIDA =================
function leaveServer() {
    if (state.playerId) navigator.sendBeacon?.(`${API_BASE}/leave/${encodeURIComponent(state.playerId)}`)
}

function restart() {
    leaveServer()
    location.reload()
}

function init() {
    renderChampionCards()
    setupControls()

    dom.championButton.addEventListener('click', onSelectChampion)
    dom.playCpu.addEventListener('click', () => { stopSearch(); startMap('cpu') })
    dom.cancelSearch.addEventListener('click', restart)
    dom.attacks.addEventListener('click', onAttackClick)
    dom.continueButton.addEventListener('click', continueOnMap)
    dom.restartButton.addEventListener('click', restart)
    window.addEventListener('pagehide', leaveServer)

    joinGame()
}

init()
