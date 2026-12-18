// terrain.js - Zonas transitables del mapa (lo comparten el navegador y el servidor)
// Mapa de 795x555 unidades. Coordenadas normalizadas: x de 0 a 1 y y de 0 a MAP_H
// (las dos en la misma escala, la del ancho). Grilla de 53x37 celdas de 15 unidades:
// '#' = piso de piedra, rocas o puentes; '.' = lava (no se puede pasar).
// El dibujo de la arena (public/arena-art.js) sale de esta misma grilla, así lo que se ve es lo que se pisa.
;(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory()
    else root.Terrain = factory()
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict'

    const IMAGE = { width: 795, height: 555 } // tamaño del mapa en unidades (53x37 celdas de 15)
    const MAP_H = IMAGE.height / IMAGE.width

    // Puentes agregados por el juego (se dibujan sobre la arena): en unidades del mapa
    const BRIDGES = [
        { x: 505, y: 252, w: 60, h: 48 }, // plataforma central <-> lado derecho
    ].map((b) => ({ x: b.x / IMAGE.width, y: b.y / IMAGE.width, w: b.w / IMAGE.width, h: b.h / IMAGE.width }))

    const GRID = [
        '.....................................................',
        '.....................................................',
        '.....................................................',
        '...................###.........###...................',
        '...................###.........###...................',
        '.............#########.........#########.....#..###..',
        '###.........##########.........##########....######.#',
        '####..###.############.........############...####.##',
        '################.......#.............################',
        '#################.##..##.......###...################',
        '######################.#.......###...################',
        '##################################...################',
        '#################.################...################',
        '################.##################..################',
        '################.##################.#################',
        '################...################..################',
        '################...##################################',
        '################...##################################',
        '################...##################################',
        '################...##################################',
        '################...###############...################',
        '################...###############...################',
        '################...###############...################',
        '################..################...################',
        '################...###############...################',
        '################...###############...################',
        '################........##...........################',
        '################...###..#......###...################',
        '################...###.........###...################',
        '########################.....#.######################',
        '########################.....#.######################',
        '########################.....#.######################',
        '########################.....#.######################',
        '########################.....#.######################',
        '#########################...#########################',
        '#########################...#.#######################',
        '#########################...#.#######################',
    ]
    const ROWS = GRID.length
    const COLS = GRID[0].length

    // ---------- Las otras 4 arenas (una por elemento) ----------
    // Se arman con figuras sobre un piso libre: '#' piso, '.' peligro (no se pasa), '=' paso o puente.
    // Al final se quedan solo con la zona caminable más grande, así nadie aparece en un rincón encerrado.
    function buildGrid(paint, cols = COLS, rows = ROWS) {
        const ROWS = rows
        const COLS = cols
        const g = Array.from({ length: ROWS }, () => Array(COLS).fill('#'))
        const set = (c, r, ch) => {
            if (r >= 0 && r < ROWS && c >= 0 && c < COLS) g[r][c] = ch
        }
        const shapes = {
            rect(c0, r0, c1, r1, ch = '.') {
                for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) set(c, r, ch)
            },
            blob(cc, rr, rad, ch = '.') {
                for (let r = rr - rad; r <= rr + rad; r++)
                    for (let c = cc - rad - 1; c <= cc + rad + 1; c++)
                        if (((c - cc) / 1.15) ** 2 + (r - rr) ** 2 <= rad * rad + 0.5) set(c, r, ch)
            },
            set,
        }
        paint(shapes)
        // zona caminable más grande (las demás pasan a ser peligro)
        const seen = Array.from({ length: ROWS }, () => Array(COLS).fill(-1))
        const sizes = []
        for (let r = 0; r < ROWS; r++)
            for (let c = 0; c < COLS; c++) {
                if (g[r][c] === '.' || seen[r][c] >= 0) continue
                const id = sizes.length
                let n = 0
                const stack = [[c, r]]
                seen[r][c] = id
                while (stack.length) {
                    const [x, y] = stack.pop()
                    n++
                    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                        const nx = x + dx
                        const ny = y + dy
                        if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS || g[ny][nx] === '.' || seen[ny][nx] >= 0) continue
                        seen[ny][nx] = id
                        stack.push([nx, ny])
                    }
                }
                sizes.push(n)
            }
        const main = sizes.indexOf(Math.max(...sizes))
        for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (g[r][c] !== '.' && seen[r][c] !== main) g[r][c] = '.'
        return g.map((row) => row.join(''))
    }

    // Agua: un lago arriba, un río que serpentea por el medio con 3 puentes y dos estanques
    const WATER_GRID = buildGrid(({ rect, blob, set }) => {
        rect(0, 0, 52, 3)
        for (const [c, r] of [[4, 4], [5, 4], [17, 4], [18, 4], [19, 4], [33, 4], [34, 4], [47, 4], [48, 4]]) set(c, r, '.')
        for (let c = 0; c < COLS; c++) {
            const mid = Math.round(18 + Math.sin(c / 6) * 3)
            for (let r = mid - 1; r <= mid + 1; r++) set(c, r, [10, 26, 42].includes(c) || [11, 27, 43].includes(c) ? '=' : '.')
        }
        blob(11, 29, 3)
        blob(41, 30, 3)
        blob(26, 33, 2)
    })

    // Naturaleza: matorrales de espinas sueltos y un cerco de espinas con dos huecos
    const NATURE_GRID = buildGrid(({ rect, blob }) => {
        rect(0, 0, 52, 1)
        for (const [c, r, rad] of [[8, 8, 3], [44, 9, 3], [15, 22, 2], [37, 24, 3], [7, 31, 2], [46, 31, 2], [26, 4, 2]]) blob(c, r, rad)
        rect(25, 8, 27, 13)
        rect(25, 17, 27, 25)
        rect(25, 29, 27, 34)
        rect(16, 14, 19, 15)
        rect(33, 26, 36, 27)
    })

    // Rayo: grietas electrificadas en zigzag que cruzan la arena, con huecos para pasar
    const LIGHTNING_GRID = buildGrid(({ set, rect }) => {
        rect(0, 0, 52, 2)
        const crack = (c0, r0, steps, dir, gaps) => {
            let c = c0
            let r = r0
            for (let i = 0; i < steps; i++) {
                if (!gaps.includes(i)) {
                    set(c, r, '.')
                    set(c + 1, r, '.')
                }
                c += dir
                r += i % 4 < 2 ? 1 : 0 // zigzag: baja de a escalones
            }
        }
        crack(3, 6, 30, 1, [9, 10, 20, 21])
        crack(49, 8, 30, -1, [7, 8, 18, 19, 26])
        crack(10, 22, 34, 1, [6, 7, 16, 17, 27, 28])
        rect(22, 16, 30, 16)
        rect(22, 16, 22, 19)
        rect(30, 16, 30, 19)
    })

    // Sombra: pozos de vacío y un borde que se desarma abajo
    const SHADOW_GRID = buildGrid(({ blob, rect, set }) => {
        rect(0, 0, 52, 2)
        for (const [c, r, rad] of [[12, 10, 4], [41, 10, 4], [26, 19, 3], [12, 28, 3], [41, 28, 3]]) blob(c, r, rad)
        rect(0, 35, 52, 36)
        for (let c = 0; c < COLS; c += 3) set(c, 34, '.')
        rect(0, 3, 1, 34)
        rect(51, 3, 52, 34)
    })

    // Neutra (coliseo de arena): donde arranca toda partida, no le da ventaja a nadie.
    // Pozos simétricos y columnas alrededor del centro.
    const NEUTRAL_GRID = buildGrid(({ rect, blob }) => {
        rect(0, 0, 52, 1)
        for (const [c, r] of [[9, 9], [43, 9], [9, 29], [43, 29]]) blob(c, r, 3)
        for (const [c, r] of [[20, 13], [32, 13], [20, 25], [32, 25], [26, 9], [26, 29]]) rect(c, r, c + 1, r + 1)
        rect(25, 19, 27, 19)
    })

    // Pradera (nivel 1 de New Game): campo verde tranquilo con árboles, WIDE_K veces más ancho y más alto que las otras.
    // No tiene bordes: da la vuelta como en Pac-Man (al salir por la derecha entrás por la izquierda, y lo mismo
    // arriba y abajo). '.' acá son los árboles (no se pasa a través); los que caen en un borde siguen del otro lado.
    const WIDE_K = 3
    // separación entre copas del mapa grande: min celdas de pasto entre dos árboles separados (los pies del caballero
    // ocupan 1,6 celdas; v0.30, Andres: "alejar un poco los más pegados", de 2 a 3 para no atascarse), merge celdas
    // compartidas para que cuente como un solo arbusto, nudge cuánto se puede correr
    const TREE_GAP = { min: 3, merge: 3, nudge: 3 }
    // salt: cambia el desorden, así cada mapa grande tiene su propio dibujo (0 la pradera, 1 la oscuridad)
    const wideGrid = (salt) => buildGrid(({ rect }) => {
        const cols = COLS * WIDE_K
        const rows = ROWS * WIDE_K
        // cada celda de árbol se pone "dando la vuelta": lo que sale por un borde entra por el otro
        const cell = (c, r) => {
            const cc = ((c % cols) + cols) % cols
            const rr = ((r % rows) + rows) % rows
            rect(cc, rr, cc, rr)
        }
        // Andres: dos copas casi pegadas (a 0 o 1 celda, o tocándose por una esquina) dejaban ver un hueco fino que no
        // se podía pasar, porque los pies del caballero necesitan casi 2 celdas. Ahora un árbol nuevo o se junta bien
        // con otro (comparte por lo menos TREE_GAP.merge celdas: un solo arbusto grande, como los bosquecitos) o queda
        // a TREE_GAP.min celdas de pasto de todos, así el pasillo que se ve siempre se puede caminar. Si no entra donde
        // le toca, se corre un poco (hasta TREE_GAP.nudge celdas); si tampoco, no se pone.
        const occ = new Int32Array(cols * rows) // 0 pasto; n + 1 la celda es del árbol n
        const parent = [] // árboles que se juntaron en un mismo arbusto (unión de conjuntos)
        const root = (n) => (parent[n] === n ? n : (parent[n] = root(parent[n])))
        const at = (c, r) => (((r % rows) + rows) % rows) * cols + (((c % cols) + cols) % cols)
        const footprint = (c, r, big) => {
            const out = []
            const add = (c0, r0, c1, r1) => { for (let y = r0; y <= r1; y++) for (let x = c0; x <= c1; x++) out.push([x, y]) }
            if (big) {
                add(c - 1, r - 2, c + 1, r + 2)
                add(c - 2, r - 1, c - 2, r + 1)
                add(c + 2, r - 1, c + 2, r + 1)
            } else add(c - 1, r - 1, c + 1, r + 1)
            return out
        }
        // ¿entra el árbol? devuelve los arbustos con los que se junta (vacío si queda suelto) o null si no entra
        const fits = (fp) => {
            let shared = 0
            const joins = new Set()
            for (const [x, y] of fp) {
                const o = occ[at(x, y)]
                if (o) { shared++; joins.add(root(o - 1)) }
            }
            if (shared && shared < TREE_GAP.merge) return null // se tocaría apenas: cuello fino
            const own = new Set(fp.map(([x, y]) => at(x, y)))
            const d = TREE_GAP.min
            for (const [x, y] of fp)
                for (let dy = -d; dy <= d; dy++)
                    for (let dx = -d; dx <= d; dx++) {
                        const k = at(x + dx, y + dy)
                        if (occ[k] && !own.has(k) && !joins.has(root(occ[k] - 1))) return null // otro arbusto demasiado cerca
                    }
            return joins
        }
        const NUDGES = []
        for (let dy = -TREE_GAP.nudge; dy <= TREE_GAP.nudge; dy++)
            for (let dx = -TREE_GAP.nudge; dx <= TREE_GAP.nudge; dx++) NUDGES.push([dx, dy])
        NUDGES.sort((a, b) => Math.hypot(...a) - Math.hypot(...b))
        // un árbol: copa redonda de 5x5 celdas (sin las esquinas) o, si es chico, de 3x3
        const tree = (c, r, big) => {
            // primero donde le toca; si no entra, se corre lo menos posible, mejor a un lugar suelto que pegado a otro
            // (correrlo hasta juntarlo alinea las copas y quedan columnas rectas)
            let pick = null
            for (const [dx, dy] of NUDGES) {
                const fp = footprint(c + dx, r + dy, big)
                const joins = fits(fp)
                if (!joins) continue
                if (!(dx || dy) || !joins.size) { pick = [fp, joins]; break }
                pick ||= [fp, joins]
            }
            if (pick) {
                const [fp, joins] = pick
                const n = parent.length
                parent.push(n)
                for (const j of joins) parent[j] = n
                for (const [x, y] of fp) if (!occ[at(x, y)]) { occ[at(x, y)] = n + 1; cell(x, y) }
            }
        }
        // repaso final: dentro de un mismo arbusto (árboles juntos), el pasto que queda de 1 celda entre dos copas (o
        // donde se tocan solo por una esquina) pasa a ser árbol, así no queda una ranura que parece pasable. Una sola
        // pasada: no se rellena de más.
        const seal = () => {
            {
                const fill = []
                for (let y = 0; y < rows; y++)
                    for (let x = 0; x < cols; x++) {
                        if (occ[at(x, y)]) continue
                        const t = (dx, dy) => occ[at(x + dx, y + dy)] > 0
                        // pasillo de 1 celda (árbol a los dos lados) o esquina con esquina (árbol al costado y abajo,
                        // pasto en la diagonal de abajo)
                        const thin = (t(-1, 0) && t(1, 0)) || (t(0, -1) && t(0, 1)) ||
                            (t(-1, 0) && t(0, 1) && !t(-1, 1)) || (t(1, 0) && t(0, 1) && !t(1, 1)) ||
                            // v0.30 (Andres: que no se atasque): ranura de 2 celdas dentro de un mismo arbusto. Entre
                            // arbustos distintos ya no hay (TREE_GAP.min 3), así que esto solo tapa huecos de un bosquecito
                            (t(-1, 0) && t(2, 0)) || (t(-2, 0) && t(1, 0)) || (t(0, -1) && t(0, 2)) || (t(0, -2) && t(0, 1))
                        if (thin) fill.push([x, y])
                    }
                for (const [x, y] of fill) { occ[at(x, y)] = 1; cell(x, y) }
            }
        }
        const rnd = (i, j, k = 0) => {
            let h = (i * 374761393 + j * 668265263 + (k + salt * 31) * 1442695041) | 0
            h = Math.imul(h ^ (h >>> 13), 1274126177)
            return ((h ^ (h >>> 16)) >>> 0) / 4294967295
        }
        // árboles sueltos en una grilla con desorden fijo (siempre el mismo mapa); el centro, más despejado
        for (let j = 0; j * 7 < rows; j++)
            for (let i = 0; i * 8 < cols; i++) {
                const c = 4 + i * 8 + Math.round((rnd(i, j, 1) - 0.5) * 5)
                const r = 4 + j * 7 + Math.round((rnd(i, j, 2) - 0.5) * 4)
                const center = c > COLS + 4 && c < COLS * 2 - 4 && r > ROWS + 4 && r < ROWS * 2 - 4
                if (rnd(i, j, 3) < (center ? 0.82 : 0.45)) continue
                tree(c, r, rnd(i, j, 4) >= 0.35)
            }
        // bosquecitos: grupos de árboles juntos, lejos del centro
        for (let i = 0; i < 14; i++) {
            const c = 8 + Math.floor(rnd(i, 7, 5) * (cols - 16))
            const r = 8 + Math.floor(rnd(i, 7, 6) * (rows - 16))
            if (c > COLS - 6 && c < COLS * 2 + 6 && r > ROWS - 6 && r < ROWS * 2 + 6) continue
            for (let t = 0; t < 6; t++) tree(c + Math.round((rnd(i, t, 7) - 0.5) * 12), r + Math.round((rnd(i, t, 8) - 0.5) * 9), true)
        }
        seal()
    }, COLS * WIDE_K, ROWS * WIDE_K)
    const MEADOW_GRID = wideGrid(0)
    // Oscuridad grande (la demo): el mismo tipo de mapa que la pradera, pero con pozos de vacío en lugar de árboles
    const DARK_GRID = wideGrid(1)

    const MAPS = {
        NEUTRAL: { grid: NEUTRAL_GRID, bridges: [] },
        FIRE: { grid: GRID, bridges: BRIDGES },
        WATER: { grid: WATER_GRID, bridges: [] },
        NATURE: { grid: NATURE_GRID, bridges: [] },
        LIGHTNING: { grid: LIGHTNING_GRID, bridges: [] },
        SHADOW: { grid: SHADOW_GRID, bridges: [] },
        MEADOW: { grid: MEADOW_GRID, bridges: [], theme: 'MEADOW', w: WIDE_K, h: MAP_H * WIDE_K, wrap: true, tall: true }, // tall: arbustos con altura (chocan con el cuerpo)
        DARK: { grid: DARK_GRID, bridges: [], theme: 'SHADOW', w: WIDE_K, h: MAP_H * WIDE_K, wrap: true },
    }
    for (const m of Object.values(MAPS)) {
        m.w ??= 1 // ancho y alto en unidades del mapa (el de siempre mide 1 × MAP_H)
        m.h ??= MAP_H
        m.theme ??= null
        m.bounds = null // zona habilitada {x0, y0, x1, y1}; null = todo el mapa
        m.wrap ??= false // true: el mapa da la vuelta por los bordes (como Pac-Man)
        m.tall ??= false // true: lo que bloquea tiene altura (arbustos): choca el cuerpo, no solo los pies
    }
    let active = 'NEUTRAL' // toda partida arranca en la arena neutra
    /** Cambia la arena activa (la que usan las colisiones). */
    function setMap(id) {
        if (MAPS[id]) active = id
        return active
    }
    const currentMap = () => active
    /** Ancho y alto de una arena, en unidades del mapa. */
    const width = (mapId = active) => MAPS[mapId].w
    const height = (mapId = active) => MAPS[mapId].h
    /** Limita la zona que se puede pisar (el mapa que se agranda); null la abre entera. */
    function setBounds(mapId, b) {
        MAPS[mapId].bounds = b ? { ...b } : null
    }
    const bounds = (mapId = active) => MAPS[mapId].bounds || { x0: 0, y0: 0, x1: MAPS[mapId].w, y1: MAPS[mapId].h }

    /** ¿La arena da la vuelta por los bordes? */
    const wraps = (mapId = active) => Boolean(MAPS[mapId].wrap)

    /** ¿Se puede pisar el punto (x, y)? */
    function isWalkable(x, y, mapId = active) {
        const m = MAPS[mapId]
        if (m.wrap) { // da la vuelta: cualquier punto cae dentro del mapa
            x = ((x % m.w) + m.w) % m.w
            y = ((y % m.h) + m.h) % m.h
        }
        if (!(x >= 0 && x < m.w && y >= 0 && y < m.h)) return false
        const b = m.bounds
        if (b && !(x >= b.x0 && x < b.x1 && y >= b.y0 && y < b.y1)) return false
        return m.grid[Math.floor((y / m.h) * m.grid.length)][Math.floor((x / m.w) * m.grid[0].length)] !== '.'
    }

    /** ¿Un campeón de tamaño size puede pararse con su esquina en (x, y)? Se miran los pies. En los mapas con arbustos
     *  (tall) también el cuerpo: Andres vio que desde abajo el caballero se metía en el arbusto y parecía parado
     *  encima, y desde los costados entraba un poco. Ahora choca con el cuerpo, no solo con los pies. El cuerpo es
     *  bajo (BODY.up) para que los pasillos de 2 celdas entre arbustos se sigan pudiendo caminar. */
    const BODY = { half: 0.3, up: 0.55, rows: 3, maxSize: 0.075 } // maxSize: los titanes (más grandes) siguen chocando solo con los pies
    function canStand(x, y, size, mapId = active) {
        const fy = y + size * 0.92
        const cx = x + size / 2
        const half = size * BODY.half
        const lines = MAPS[mapId].tall && size <= BODY.maxSize ? BODY.rows : 1
        for (let i = 0; i < lines; i++) {
            const ly = fy - (size * BODY.up * i) / (BODY.rows - 1)
            if (!isWalkable(cx, ly, mapId) || !isWalkable(cx - half, ly, mapId) || !isWalkable(cx + half, ly, mapId)) return false
        }
        return true
    }

    /** Mueve de (x, y) hacia (nx, ny) sin entrar en la lava; si choca, se desliza por el borde. */
    function slide(x, y, nx, ny, size) {
        if (canStand(nx, ny, size)) return { x: nx, y: ny }
        if (canStand(nx, y, size)) return { x: nx, y }
        if (canStand(x, ny, size)) return { x, y: ny }
        return { x, y }
    }

    /** Punto al azar donde se puede parar un campeón. */
    function randomSpot(size, rand) {
        rand = rand || Math.random
        const b = bounds()
        for (let i = 0; i < 500; i++) {
            const x = b.x0 + rand() * (b.x1 - b.x0 - size)
            const y = b.y0 + rand() * (b.y1 - b.y0 - size)
            if (canStand(x, y, size)) return { x, y }
        }
        return nearestSpot(b.x0 + 0.1, b.y0 + 0.4, size)
    }

    /**
     * El punto pisable más cercano a (x, y): sirve para mover a quien quedó encima de un peligro
     * cuando cambia la arena. Busca en anillos cada vez más grandes; es determinista.
     */
    function nearestSpot(x, y, size, mapId = active) {
        if (canStand(x, y, size, mapId)) return { x, y }
        const step = 1 / COLS / 2
        for (let ring = 1; ring < 120; ring++) {
            for (let i = 0; i < ring * 8; i++) {
                const a = (i / (ring * 8)) * Math.PI * 2
                const free = MAPS[mapId].wrap // si da la vuelta, no hay bordes que limiten
                const nx = free ? x + Math.cos(a) * ring * step : Math.min(Math.max(x + Math.cos(a) * ring * step, 0), MAPS[mapId].w - size)
                const ny = free ? y + Math.sin(a) * ring * step : Math.min(Math.max(y + Math.sin(a) * ring * step, 0), MAPS[mapId].h - size)
                if (canStand(nx, ny, size, mapId)) return { x: nx, y: ny }
            }
        }
        return { x, y }
    }

    return {
        IMAGE, MAP_H, BRIDGES, GRID, ROWS, COLS, MAPS, WIDE_K, BODY,
        setMap, currentMap, width, height, setBounds, bounds, wraps, isWalkable, canStand, slide, randomSpot, nearestSpot,
    }
})
