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

    /** ¿Se puede pisar el punto (x, y)? */
    function isWalkable(x, y) {
        if (!(x >= 0 && x < 1 && y >= 0 && y < MAP_H)) return false
        return GRID[Math.floor((y / MAP_H) * ROWS)][Math.floor(x * COLS)] === '#'
    }

    /** ¿Un campeón de tamaño size puede pararse con su esquina en (x, y)? Se miran los pies. */
    function canStand(x, y, size) {
        const fy = y + size * 0.92
        const cx = x + size / 2
        const half = size * 0.3
        return isWalkable(cx, fy) && isWalkable(cx - half, fy) && isWalkable(cx + half, fy)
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
        for (let i = 0; i < 500; i++) {
            const x = rand() * (1 - size)
            const y = rand() * (MAP_H - size)
            if (canStand(x, y, size)) return { x, y }
        }
        return { x: 0.1, y: 0.4 } // piedra de la izquierda
    }

    return { IMAGE, MAP_H, BRIDGES, GRID, ROWS, COLS, isWalkable, canStand, slide, randomSpot }
})
