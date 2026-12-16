// arena-art.js - Arena de fuego dibujada con código, en pixel art (diseño propio, sin imágenes de terceros).
// Sale de la misma grilla de terrain.js, así lo que se ve coincide con lo que se puede pisar:
// cada celda de la grilla son 5x5 píxeles del dibujo. Lo usa el navegador (dibuja la arena)
// y Node (scripts/build-arena-art.js genera el PNG de portada del video).
;(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory()
    else root.ArenaArt = factory()
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict'

    const CELL = 5 // píxeles del dibujo por celda de la grilla

    // Paletas (de oscuro a claro)
    const LAVA = [[70, 8, 4], [128, 20, 6], [196, 52, 10], [240, 100, 18], [255, 168, 48], [255, 226, 120]]
    const ROCK = [[26, 18, 20], [38, 27, 29], [52, 38, 38], [66, 49, 46], [82, 62, 56], [100, 78, 68]]
    const CRUST = [48, 14, 8] // costra oscura de la lava junto a la piedra
    const RIM = [[255, 140, 40], [214, 82, 22]] // borde de la piedra calentado por la lava
    const CLIFF = [[30, 20, 22], [44, 30, 31]] // cara del barranco donde la piedra cae a la lava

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

    /**
     * Píxeles RGBA de la arena. phase (0, 1, 2…) mueve las vetas de la lava para animarla.
     * @returns {{ width: number, height: number, data: Uint8ClampedArray }}
     */
    function render(terrain, phase = 0) {
        const cols = terrain.COLS
        const rows = terrain.ROWS
        const width = cols * CELL
        const height = rows * CELL
        const data = new Uint8ClampedArray(width * height * 4)
        const rock = (x, y) => {
            if (x < 0 || y < 0 || x >= width || y >= height) return true // el borde del mapa cuenta como piedra
            return terrain.GRID[Math.floor(y / CELL)][Math.floor(x / CELL)] === '#'
        }
        // distancia (en píxeles, hasta 3) a la lava más cercana, para los bordes
        const lavaNear = (x, y, r) => {
            for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (!rock(x + dx, y + dy)) return true
            return false
        }
        const rockNear = (x, y, r) => {
            for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (x + dx >= 0 && y + dy >= 0 && x + dx < width && y + dy < height && rock(x + dx, y + dy)) return true
            return false
        }

        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                let c
                if (rock(x, y)) {
                    // losas de piedra: ruido grande + grietas oscuras entre losas
                    const n = noise(x, y, 9, 1) * 0.7 + noise(x, y, 3, 2) * 0.3
                    let t = 0.2 + n * 0.65
                    const slabX = (x + Math.floor(noise(x, y, 6, 3) * 3)) % 10
                    const slabY = (y + Math.floor(noise(x, y, 6, 4) * 3) + (Math.floor(x / 10) % 2) * 5) % 10
                    if (slabX === 0 || slabY === 0) t -= 0.35 // grieta
                    else if (slabX === 1 || slabY === 1) t += 0.12 // canto iluminado de la losa
                    if (hash(x, y, 5) > 0.97) t -= 0.25 // piedritas
                    c = pick(ROCK, t)
                    // la piedra que cae a la lava: cara del barranco abajo, borde caliente alrededor
                    if (!rock(x, y + 1) || !rock(x, y + 2)) c = CLIFF[!rock(x, y + 1) ? 0 : 1]
                    if (lavaNear(x, y, 1)) c = RIM[(x + y + phase) % 3 === 0 ? 0 : 1]
                } else {
                    // lava: ruido que fluye + vetas brillantes que se mueven con phase
                    const flow = phase * 3
                    const n = noise(x + flow, y, 12, 7) * 0.6 + noise(x - flow, y + flow, 5, 8) * 0.4
                    const vein = Math.abs(Math.sin((x + y * 0.6) * 0.18 + noise(x, y, 14, 9) * 7 + phase * 0.9))
                    let t = 0.15 + n * 0.55
                    if (vein < 0.12) t = 0.85 + (0.12 - vein) // veta brillante
                    else if (vein < 0.25) t += 0.2
                    c = pick(LAVA, t)
                    if (rockNear(x, y, 1)) c = CRUST // costra junto a la orilla
                    else if (rockNear(x, y, 2) && hash(x, y, 11 + phase) > 0.5) c = LAVA[1]
                    // burbujas que aparecen y se van con la animación
                    if (hash(x, y, 20 + phase) > 0.996) c = LAVA[5]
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

    return { CELL, render }
})
