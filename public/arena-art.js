// arena-art.js - Arena de fuego dibujada con código, en pixel art (diseño propio, sin imágenes de terceros).
// Hay una arena por elemento. Sale de la misma grilla de terrain.js, así lo que se ve coincide con lo que se puede pisar:
// cada celda de la grilla son 5x5 píxeles del dibujo. Lo usa el navegador (dibuja la arena)
// y Node (scripts/build-arena-art.js genera el PNG de portada).
;(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory()
    else root.ArenaArt = factory()
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict'

    const CELL = 5 // píxeles del dibujo por celda de la grilla

    // Ruido de valor determinista: siempre dibuja la misma arena
    function hash(x, y, seed) {
        let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0
        h = Math.imul(h ^ (h >>> 13), 1274126177)
        return ((h ^ (h >>> 16)) >>> 0) / 4294967295
    }
    function noise(x, y, scale, seed) {
        const fx = x / scale
        const fy = y / scale
        const x0 = Math.floor(fx)
        const y0 = Math.floor(fy)
        const sx = fx - x0
        const sy = fy - y0
        const u = sx * sx * (3 - 2 * sx)
        const v = sy * sy * (3 - 2 * sy)
        const a = hash(x0, y0, seed) + (hash(x0 + 1, y0, seed) - hash(x0, y0, seed)) * u
        const b = hash(x0, y0 + 1, seed) + (hash(x0 + 1, y0 + 1, seed) - hash(x0, y0 + 1, seed)) * u
        return a + (b - a) * v
    }

    const pick = (palette, t) => palette[Math.max(0, Math.min(palette.length - 1, Math.floor(t * palette.length)))]

    // Losas de piedra (las usan varias arenas): ruido grande + grietas entre losas + piedritas
    function slabs(palette, x, y, size = 10) {
        const n = noise(x, y, 9, 1) * 0.7 + noise(x, y, 3, 2) * 0.3
        let t = 0.2 + n * 0.65
        const half = size / 2
        const sx = (x + Math.floor(noise(x, y, 6, 3) * 3)) % size
        const sy = (y + Math.floor(noise(x, y, 6, 4) * 3) + (Math.floor(x / size) % 2) * half) % size
        if (sx === 0 || sy === 0) t -= 0.35
        else if (sx === 1 || sy === 1) t += 0.12
        if (hash(x, y, 5) > 0.97) t -= 0.25
        return pick(palette, t)
    }

    // Vetas que se mueven con la animación (lava, olas, rayos, remolinos)
    const vein = (x, y, k, phase, speed, seed = 9) => Math.abs(Math.sin((x + y * k) * 0.18 + noise(x, y, 14, seed) * 7 + phase * speed))

    // Cada arena: cómo se pinta el piso, el peligro y sus bordes. Diseños propios.
    const THEMES = {
        // Neutra: coliseo de arena con pozos oscuros y borde de piedra clara
        NEUTRAL: {
            ground: (x, y) => slabs([[120, 98, 62], [142, 118, 76], [164, 138, 90], [184, 158, 106], [204, 180, 126], [222, 200, 148]], x, y, 14),
            hazard(x, y, phase) {
                const PIT = [[10, 9, 8], [18, 16, 14], [28, 25, 22], [40, 36, 31], [54, 49, 42]]
                const dust = vein(x, y, 0.5, phase, 0.4, 71)
                return pick(PIT, 0.1 + noise(x, y, 12, 72) * 0.5 + (dust < 0.15 ? 0.3 : 0))
            },
            shore: [16, 14, 12],
            shore2: [28, 25, 22],
            rim: [[236, 230, 214], [176, 168, 150]], // borde de piedra clara
            cliff: [[70, 64, 56], [92, 84, 72]],
        },
        FIRE: {
            ground: (x, y) => slabs([[26, 18, 20], [38, 27, 29], [52, 38, 38], [66, 49, 46], [82, 62, 56], [100, 78, 68]], x, y),
            hazard(x, y, phase) {
                const LAVA = [[70, 8, 4], [128, 20, 6], [196, 52, 10], [240, 100, 18], [255, 168, 48], [255, 226, 120]]
                const flow = phase * 3
                const n = noise(x + flow, y, 12, 7) * 0.6 + noise(x - flow, y + flow, 5, 8) * 0.4
                const v = vein(x, y, 0.6, phase, 0.9)
                let t = 0.15 + n * 0.55
                if (v < 0.12) t = 0.85 + (0.12 - v)
                else if (v < 0.25) t += 0.2
                return hash(x, y, 20 + phase) > 0.996 ? LAVA[5] : pick(LAVA, t)
            },
            shore: [48, 14, 8], // costra oscura junto a la orilla
            shore2: [128, 20, 6],
            rim: [[255, 140, 40], [214, 82, 22]], // borde de piedra calentado por la lava
            cliff: [[30, 20, 22], [44, 30, 31]],
        },
        WATER: {
            ground: (x, y) => slabs([[40, 56, 50], [54, 72, 62], [68, 88, 74], [84, 104, 86], [102, 122, 98], [124, 142, 112]], x, y, 8),
            hazard(x, y, phase) {
                const SEA = [[8, 24, 64], [12, 46, 110], [20, 76, 150], [34, 108, 186], [80, 160, 222], [210, 238, 255]]
                const n = noise(x + phase * 2, y, 14, 31) * 0.7 + noise(x, y - phase, 5, 32) * 0.3
                const wave = Math.abs(Math.sin(y * 0.85 + Math.sin(x * 0.14 + phase * 0.8) * 2.2 + noise(x, y, 10, 33) * 3))
                let t = 0.12 + n * 0.5
                if (wave < 0.1 && hash(x, y, 34) > 0.25) t = 0.85 // cresta de ola
                else if (wave < 0.22) t += 0.15
                return hash(x, y, 40 + phase) > 0.997 ? SEA[5] : pick(SEA, t)
            },
            shore: [52, 130, 196], // agua baja junto a la orilla
            shore2: [34, 108, 186],
            rim: [[230, 244, 255], [170, 214, 240]], // espuma
            cliff: [[30, 42, 38], [44, 58, 52]],
            crossing(x, y) {
                // puente de tablones de madera
                const WOOD = [[70, 42, 22], [96, 60, 30], [122, 80, 42], [146, 100, 56]]
                if (y % 4 === 0) return [44, 26, 14]
                return pick(WOOD, 0.3 + noise(x, y, 4, 35) * 0.6 - (x % 6 === 0 ? 0.25 : 0))
            },
        },
        NATURE: {
            ground(x, y) {
                const GRASS = [[28, 60, 26], [36, 76, 30], [46, 94, 36], [58, 112, 42], [74, 132, 50], [100, 156, 62]]
                const n = noise(x, y, 8, 41) * 0.75 + noise(x, y, 2, 42) * 0.25
                let c = pick(GRASS, 0.15 + n * 0.75)
                const h = hash(x, y, 43)
                if (h > 0.995) c = [250, 220, 90] // flores
                else if (h > 0.99) c = [240, 130, 170]
                else if (h > 0.94 && y % 2 === 0) c = GRASS[5] // matas de pasto
                return c
            },
            hazard(x, y, phase) {
                const BRAMBLE = [[12, 22, 10], [20, 36, 16], [30, 52, 22], [42, 68, 28], [58, 86, 34]]
                const v = Math.abs(Math.sin((x - y) * 0.45 + noise(x, y, 6, 44) * 6) * Math.sin((x + y) * 0.38 + noise(x, y, 7, 45) * 5))
                let c = pick(BRAMBLE, 0.1 + v * 0.9)
                const h = hash(x, y, 46)
                if (h > 0.93) c = [214, 206, 170] // espinas
                if (h > 0.995) c = (phase % 2) ? [200, 30, 50] : [170, 20, 40] // bayas
                return c
            },
            shore: [10, 18, 8],
            shore2: [20, 36, 16],
            rim: [[86, 60, 32], [110, 78, 40]], // borde de tierra
            cliff: [[52, 36, 22], [70, 50, 30]],
        },
        LIGHTNING: {
            ground(x, y) {
                const METAL = [[32, 36, 46], [42, 48, 60], [54, 60, 74], [68, 76, 92], [86, 94, 110], [108, 116, 132]]
                let t = 0.3 + noise(x, y, 12, 51) * 0.35
                const px = x % 12
                const py = y % 12
                if (px === 0 || py === 0) t = 0.02 // juntas de las placas
                else if (px === 1 || py === 1) t += 0.25
                if ((px === 2 || px === 10) && (py === 2 || py === 10)) t = 0.95 // remaches
                return pick(METAL, t)
            },
            hazard(x, y, phase) {
                const PIT = [[6, 6, 14], [10, 10, 24], [16, 18, 40], [26, 30, 64]]
                const n = noise(x, y, 10, 52)
                let c = pick(PIT, 0.1 + n * 0.8)
                // arcos eléctricos que saltan distinto en cada cuadro
                const arc = Math.abs(Math.sin(x * 0.55 + noise(x, y + phase * 7, 4, 53 + phase) * 9))
                if (arc < 0.07) c = [255, 250, 170]
                else if (arc < 0.16) c = [120, 170, 255]
                return c
            },
            shore: [20, 20, 40],
            shore2: [16, 18, 40],
            rim: [[255, 228, 80], [210, 170, 40]], // borde electrificado
            cliff: [[20, 22, 30], [28, 30, 40]],
        },
        SHADOW: {
            ground: (x, y) => slabs([[30, 24, 40], [40, 32, 54], [52, 42, 68], [64, 52, 82], [78, 64, 98], [96, 80, 118]], x, y, 12),
            hazard(x, y, phase) {
                const VOID = [[4, 2, 8], [8, 4, 16], [14, 6, 26], [24, 10, 42], [44, 18, 74]]
                const swirl = vein(x, y, -0.8, phase, 0.6, 61)
                let c = pick(VOID, 0.05 + noise(x, y, 16, 62) * 0.45 + (swirl < 0.2 ? 0.45 : 0))
                const h = hash(x, y, 63)
                if (h > 0.994) c = (hash(x, y, 64 + phase) > 0.4) ? [220, 190, 255] : [90, 60, 140] // estrellas que titilan
                return c
            },
            shore: [8, 4, 14],
            shore2: [14, 6, 26],
            rim: [[176, 96, 255], [112, 52, 184]], // borde violeta
            cliff: [[20, 16, 28], [28, 22, 38]],
        },
    }

    /**
     * Píxeles RGBA de una arena. grid: la grilla de terrain.js ('#' piso, '.' peligro, '=' puente).
     * phase (0, 1, 2…) anima la lava, el agua, los rayos o el vacío. theme: el elemento de la arena.
     * @returns {{ width: number, height: number, data: Uint8ClampedArray }}
     */
    function render(grid, phase = 0, theme = 'FIRE') {
        if (grid && grid.GRID) grid = grid.GRID // también acepta el módulo Terrain (arena de fuego)
        const th = THEMES[theme] || THEMES.FIRE
        const rows = grid.length
        const cols = grid[0].length
        const width = cols * CELL
        const height = rows * CELL
        const data = new Uint8ClampedArray(width * height * 4)
        const cell = (x, y) => grid[Math.floor(y / CELL)][Math.floor(x / CELL)]
        const solid = (x, y) => {
            if (x < 0 || y < 0 || x >= width || y >= height) return true // el borde del mapa cuenta como piso
            return cell(x, y) !== '.'
        }
        const hazardNear = (x, y, r) => {
            for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (!solid(x + dx, y + dy)) return true
            return false
        }
        const solidNear = (x, y, r) => {
            for (let dy = -r; dy <= r; dy++)
                for (let dx = -r; dx <= r; dx++) {
                    const nx = x + dx
                    const ny = y + dy
                    if (nx >= 0 && ny >= 0 && nx < width && ny < height && solid(nx, ny)) return true
                }
            return false
        }

        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                let c
                if (solid(x, y)) {
                    if (cell(x, y) === '=' && th.crossing) c = th.crossing(x, y)
                    else {
                        c = th.ground(x, y, phase)
                        // donde el piso cae al peligro: cara del barranco abajo y borde alrededor
                        if (!solid(x, y + 1) || !solid(x, y + 2)) c = th.cliff[!solid(x, y + 1) ? 0 : 1]
                        if (hazardNear(x, y, 1)) c = th.rim[(x + y + phase) % 3 === 0 ? 0 : 1]
                    }
                } else {
                    c = th.hazard(x, y, phase)
                    if (solidNear(x, y, 1)) c = th.shore
                    else if (solidNear(x, y, 2) && hash(x, y, 11 + phase) > 0.5) c = th.shore2
                }
                const i = (y * width + x) * 4
                data[i] = c[0]
                data[i + 1] = c[1]
                data[i + 2] = c[2]
                data[i + 3] = 255
            }
        }
        return { width, height, data }
    }

    /** Colores principales de cada arena, para la transición y los avisos. */
    const ACCENT = { NEUTRAL: '236, 226, 200', FIRE: '255, 120, 40', WATER: '90, 180, 255', NATURE: '110, 220, 90', LIGHTNING: '255, 228, 80', SHADOW: '178, 107, 255' }

    return { CELL, THEMES: Object.keys(THEMES), ACCENT, render }
})
