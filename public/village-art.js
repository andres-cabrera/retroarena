// village-art.js - Pueblito para el fondo del menú (v0.23), adelanto de los Pueblos que vienen más adelante.
// Pixel art dibujado con código, diseño propio (sin imágenes de terceros): casas con techo de tejas, plaza de piedra
// con pozo, puestos de mercado, faroles, árboles, una huerta y algunos vecinos. Cada píxel del dibujo es un píxel del
// mapa, a la misma escala que la pradera. Lo usa el navegador (fondo del menú) y Node (los tests).
;(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory()
    else root.VillageArt = factory()
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict'

    const W = 520
    const H = 360

    function hash(x, y, seed) {
        let h = (x * 374761393 + y * 668265263 + seed * 982451653) | 0
        h = Math.imul(h ^ (h >>> 13), 1274126177)
        return ((h ^ (h >>> 16)) >>> 0) / 4294967296
    }
    function noise(x, y, s, seed) {
        const fx = x / s
        const fy = y / s
        const x0 = Math.floor(fx)
        const y0 = Math.floor(fy)
        const tx = fx - x0
        const ty = fy - y0
        const a = hash(x0, y0, seed)
        const b = hash(x0 + 1, y0, seed)
        const c = hash(x0, y0 + 1, seed)
        const d = hash(x0 + 1, y0 + 1, seed)
        const sx = tx * tx * (3 - 2 * tx)
        const sy = ty * ty * (3 - 2 * ty)
        return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy
    }
    const pick = (pal, t) => pal[Math.max(0, Math.min(pal.length - 1, Math.floor(t * pal.length)))]

    // ---- plano del pueblo ----
    const PLAZA = { x: 260, y: 190, r: 52 }
    const ROAD_H = { y0: 182, y1: 198 } // calle que cruza de lado a lado
    const ROAD_V = { x0: 252, x1: 268 } // calle de arriba a abajo
    const ROOF = {
        red: [[150, 52, 40], [178, 70, 50], [204, 92, 62], [226, 122, 80]],
        brown: [[96, 60, 38], [120, 78, 46], [146, 98, 58], [172, 122, 72]],
        slate: [[62, 74, 96], [80, 94, 120], [102, 118, 146], [132, 148, 172]],
    }
    const HOUSES = [
        { x: 120, y: 70, w: 64, h: 62, roof: 'red', chimney: true },
        { x: 40, y: 110, w: 52, h: 54, roof: 'slate' },
        { x: 330, y: 60, w: 70, h: 66, roof: 'brown', chimney: true },
        { x: 430, y: 105, w: 56, h: 56, roof: 'red' },
        { x: 95, y: 235, w: 66, h: 62, roof: 'brown', chimney: true },
        { x: 20, y: 272, w: 50, h: 50, roof: 'red' },
        { x: 350, y: 240, w: 62, h: 60, roof: 'slate', chimney: true },
        { x: 450, y: 276, w: 52, h: 54, roof: 'brown' },
    ]
    const TREES = [[22, 34, 13], [212, 44, 12], [486, 40, 14], [300, 20, 10], [210, 330, 13], [312, 338, 11], [506, 214, 12], [14, 222, 10], [412, 228, 9], [176, 310, 9]]
    const LANTERNS = [[42, 177], [150, 177], [362, 177], [470, 177], [96, 204], [420, 204], [247, 42], [247, 300], [273, 112], [273, 330]]
    const FOLKS = [
        { x: 232, y: 176, body: [70, 110, 170], hair: [60, 36, 22] },
        { x: 290, y: 206, body: [170, 70, 80], hair: [210, 170, 90] },
        { x: 236, y: 226, body: [90, 140, 80], hair: [30, 24, 20] },
        { x: 380, y: 200, body: [150, 110, 60], hair: [120, 70, 40] },
        { x: 150, y: 172, body: [120, 80, 150], hair: [80, 50, 30], flag: 'cl' },
        // Andres: algunos vecinos con banderas, donde pasa la cámara (plaza, pozo, puestos); Uruguay la más vista
        { x: 302, y: 164, body: [60, 120, 120], hair: [40, 28, 20], flag: 'mx' },
        { x: 198, y: 226, body: [200, 160, 70], hair: [90, 56, 30], flag: 'uy' },
        { x: 322, y: 186, body: [90, 90, 150], hair: [150, 100, 50], flag: 'co' },
        { x: 262, y: 240, body: [200, 90, 60], hair: [50, 34, 24], flag: 'uy' },
    ]
    FOLKS[0].flag = 'uy'; FOLKS[1].flag = 'ar'; FOLKS[2].flag = 'br'; FOLKS[3].flag = 'py'
    // banderas de 12x8, las mismas que dibuja la tarjeta del ranking (pixel art propio): una letra por color
    const FLAG_C = { w: [244, 244, 244], b: [43, 95, 189], s: [116, 172, 223], y: [247, 197, 20], r: [213, 43, 30], g: [31, 154, 74], k: [122, 74, 30], n: [11, 58, 140] }
    const FLAGS = {
        uy: ['wwwwwwwwwwww', 'wyywbbbbbbbb', 'wyywwwwwwwww', 'wwwwbbbbbbbb', 'wwwwwwwwwwww', 'bbbbbbbbbbbb', 'wwwwwwwwwwww', 'bbbbbbbbbbbb'],
        ar: ['ssssssssssss', 'ssssssssssss', 'ssssssssssss', 'wwwwwyywwwww', 'wwwwwyywwwww', 'ssssssssssss', 'ssssssssssss', 'ssssssssssss'],
        br: ['gggggggggggg', 'gggggyyggggg', 'gggyyyyyyggg', 'gyyyynnyyyyg', 'gyyyynnyyyyg', 'gggyyyyyyggg', 'gggggyyggggg', 'gggggggggggg'],
        cl: ['nnnnwwwwwwww', 'nwwnwwwwwwww', 'nwwnwwwwwwww', 'nnnnwwwwwwww', 'rrrrrrrrrrrr', 'rrrrrrrrrrrr', 'rrrrrrrrrrrr', 'rrrrrrrrrrrr'],
        mx: ['ggggwwwwrrrr', 'ggggwwwwrrrr', 'ggggwwwwrrrr', 'ggggwkkwrrrr', 'ggggwkkwrrrr', 'ggggwwwwrrrr', 'ggggwwwwrrrr', 'ggggwwwwrrrr'],
        co: ['yyyyyyyyyyyy', 'yyyyyyyyyyyy', 'yyyyyyyyyyyy', 'yyyyyyyyyyyy', 'nnnnnnnnnnnn', 'nnnnnnnnnnnn', 'rrrrrrrrrrrr', 'rrrrrrrrrrrr'],
        py: ['rrrrrrrrrrrr', 'rrrrrrrrrrrr', 'rrrrrrrrrrrr', 'wwwwwyywwwww', 'wwwwwyywwwww', 'nnnnnnnnnnnn', 'nnnnnnnnnnnn', 'nnnnnnnnnnnn'],
    }

    // Andres (v0.27): lo que grita cada hincha, en el idioma de su país. Aliento amistoso, sin meterse con nadie.
    const CHANTS = {
        uy: ['¡Vamo arriba la celeste!', '¡Soy celeste!', '¡Uruguay nomá!'],
        ar: ['¡Vamos, Argentina!', '¡Dale, campeón!'],
        br: ['Vai, Brasil!', 'Pra frente, Brasil!'],
        cl: ['¡Chi chi chi, le le le!', '¡Vamos, Chile!'],
        mx: ['¡Viva México!', '¡Sí se puede!'],
        co: ['¡Vamos, Colombia!', '¡Arriba mi Selección!'],
        py: ['¡Vamos, Paraguay!', '¡Arriba la Albirroja!'],
    }

    function draw(c, phase = 0, opts = {}) {
        const img = c.createImageData(W, H)
        const d = img.data
        const set = (x, y, col, a = 1) => {
            x |= 0; y |= 0
            if (x < 0 || y < 0 || x >= W || y >= H) return
            const i = (y * W + x) * 4
            if (a >= 1) { d[i] = col[0]; d[i + 1] = col[1]; d[i + 2] = col[2] } else {
                d[i] += (col[0] - d[i]) * a; d[i + 1] += (col[1] - d[i + 1]) * a; d[i + 2] += (col[2] - d[i + 2]) * a
            }
            d[i + 3] = 255
        }
        const rect = (x, y, w, h, col, a = 1) => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) set(x + i, y + j, col, a) }
        const disc = (cx, cy, r, col, a = 1) => {
            for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r + r * 0.6) set(cx + x, cy + y, col, a)
        }

        // ---- suelo: pasto como la pradera, tierra en las calles y piedras en la plaza ----
        const GRASS = [[62, 118, 46], [72, 134, 52], [84, 150, 58], [98, 166, 64], [116, 182, 72], [140, 198, 86]]
        const DIRT = [[112, 84, 54], [132, 100, 64], [150, 118, 78], [168, 136, 92], [186, 156, 108]]
        const STONE = [[120, 112, 100], [140, 132, 118], [158, 150, 134], [176, 168, 150]]
        const wob = (v, s) => Math.round((noise(v, 0, 18, s) - 0.5) * 6)
        for (let y = 0; y < H; y++) {
            for (let x = 0; x < W; x++) {
                const pd = Math.hypot(x - PLAZA.x, y - PLAZA.y)
                const onH = y >= ROAD_H.y0 + wob(x, 3) && y < ROAD_H.y1 + wob(x, 4)
                const onV = x >= ROAD_V.x0 + wob(y, 5) && x < ROAD_V.x1 + wob(y, 6)
                let col
                if (pd < PLAZA.r) {
                    // adoquines en hileras corridas, con junta oscura
                    const row = Math.floor((y - PLAZA.y + 200) / 4)
                    const off = (row % 2) * 3
                    const sx = (x + off + 200) % 6
                    const sy = (y + 200) % 4
                    if (sx === 0 || sy === 0) col = [92, 84, 74]
                    else col = pick(STONE, 0.15 + hash(Math.floor((x + off) / 6), row, 31) * 0.7 + (sx === 1 || sy === 1 ? 0.2 : 0))
                    if (pd > PLAZA.r - 2) col = [96, 86, 72] // cordón de la plaza
                } else if (onH || onV) {
                    const n = noise(x, y, 4, 21) * 0.6 + noise(x, y, 11, 22) * 0.4
                    col = pick(DIRT, 0.1 + n * 0.8)
                    if (hash(x, y, 23) > 0.985) col = [196, 182, 156] // piedritas
                    // huellas de carreta en la calle larga
                    if (onH && (y === ROAD_H.y0 + 4 + wob(x, 3) || y === ROAD_H.y1 - 5 + wob(x, 4)) && hash(x, 1, 24) > 0.3) col = DIRT[0]
                } else {
                    const n = noise(x, y, 10, 81) * 0.7 + noise(x, y, 3, 82) * 0.3
                    col = pick(GRASS, 0.12 + n * 0.8)
                    const h = hash(x, y, 83)
                    if (h > 0.996) col = [250, 236, 120]
                    else if (h > 0.992) col = [246, 246, 236]
                    else if (h > 0.989) col = [214, 120, 190]
                    else if (h > 0.93 && y % 2 === 0) col = GRASS[5]
                    // borde del pasto junto a la calle, un poco más oscuro
                    const nearRoad = (y >= ROAD_H.y0 - 2 + wob(x, 3) && y < ROAD_H.y1 + 2 + wob(x, 4)) || (x >= ROAD_V.x0 - 2 + wob(y, 5) && x < ROAD_V.x1 + 2 + wob(y, 6))
                    if (nearRoad) col = GRASS[0]
                }
                set(x, y, col)
            }
        }

        // ---- huerta con cerco ----
        const farm = { x: 150, y: 140, w: 44, h: 26 }
        rect(farm.x, farm.y, farm.w, farm.h, [104, 72, 44])
        for (let j = 2; j < farm.h - 2; j += 4) {
            rect(farm.x + 2, farm.y + j, farm.w - 4, 1, [80, 54, 32])
            for (let i = 3; i < farm.w - 3; i += 3) {
                set(farm.x + i, farm.y + j + 1, [96, 170, 70])
                set(farm.x + i, farm.y + j, [126, 196, 86])
                if (hash(i, j, 41) > 0.75) set(farm.x + i, farm.y + j - 1, [230, 120, 50]) // zanahorias / calabazas
            }
        }
        for (let i = -2; i < farm.w + 2; i += 4) { rect(farm.x + i, farm.y - 4, 2, 5, [120, 84, 50]); rect(farm.x + i, farm.y + farm.h - 1, 2, 5, [120, 84, 50]) }
        rect(farm.x - 2, farm.y - 3, farm.w + 4, 1, [160, 118, 72]); rect(farm.x - 2, farm.y + farm.h, farm.w + 4, 1, [160, 118, 72])

        // ---- árboles (sombra, copa redonda con luz arriba a la izquierda) ----
        const LEAF = [[20, 62, 28], [28, 80, 34], [38, 100, 40], [54, 122, 48], [80, 148, 60]]
        for (const [tx, ty, r] of TREES) {
            disc(tx + 3, ty + 5, r, [20, 40, 18], 0.45)
            rect(tx - 1, ty + r - 3, 3, 5, [86, 56, 32])
            for (let y = -r; y <= r; y++)
                for (let x = -r; x <= r; x++) {
                    const dd = x * x + y * y
                    if (dd > r * r + r * 0.6) continue
                    const lit = (-x - y) / (r * 1.6)
                    let t = 0.3 + noise(tx * 3 + x + (phase % 2), ty * 3 + y, 2.5, 84) * 0.45 + lit * 0.35
                    if (dd > (r - 1.4) * (r - 1.4)) t = 0
                    set(tx + x, ty + y, pick(LEAF, t))
                }
        }

        // ---- casas: sombra, pared con vigas, puerta, ventanas con luz, techo de tejas y chimenea con humo ----
        for (const hs of HOUSES) {
            const pal = ROOF[hs.roof]
            const roofH = Math.round(hs.h * 0.58)
            const wallY = hs.y + roofH
            const wallH = hs.h - roofH
            rect(hs.x + 3, hs.y + 4, hs.w, hs.h, [16, 30, 14], 0.42) // sombra
            // pared
            rect(hs.x + 2, wallY, hs.w - 4, wallH, [226, 206, 168])
            for (let j = 0; j < wallH; j++) for (let i = 2; i < hs.w - 2; i++) if (hash(hs.x + i, wallY + j, 51) > 0.9) set(hs.x + i, wallY + j, [210, 188, 150])
            const BEAM = [96, 62, 38]
            rect(hs.x + 2, wallY, 2, wallH, BEAM); rect(hs.x + hs.w - 4, wallY, 2, wallH, BEAM)
            rect(hs.x + 2, wallY + wallH - 2, hs.w - 4, 2, [84, 70, 58]) // zócalo de piedra
            rect(Math.round(hs.x + hs.w / 2) - 1, wallY, 2, wallH - 2, BEAM)
            // puerta (a un costado del medio) y ventanas
            const dx = Math.round(hs.x + hs.w * 0.3) - 4
            rect(dx, wallY + wallH - 14, 9, 12, [70, 42, 24])
            rect(dx + 1, wallY + wallH - 13, 7, 11, [112, 72, 40])
            rect(dx + 4, wallY + wallH - 13, 1, 11, [88, 54, 30])
            set(dx + 6, wallY + wallH - 7, [230, 200, 90])
            rect(dx - 1, wallY + wallH - 2, 11, 2, [150, 140, 124]) // escalón
            for (const wx of [Math.round(hs.x + hs.w * 0.62), Math.round(hs.x + hs.w * 0.82) - 3]) {
                if (wx + 7 > hs.x + hs.w - 3) continue
                rect(wx - 1, wallY + 4, 9, 8, [70, 46, 28])
                const glow = 0.85 + 0.15 * hash(wx, phase, 52)
                rect(wx, wallY + 5, 7, 6, [Math.round(255 * glow), Math.round(214 * glow), Math.round(120 * glow)])
                rect(wx + 3, wallY + 5, 1, 6, [70, 46, 28]); rect(wx, wallY + 7, 7, 1, [70, 46, 28])
                rect(wx - 1, wallY + 12, 9, 1, [120, 84, 50]) // repisa
                if (hash(wx, 7, 53) > 0.4) { set(wx, wallY + 11, [220, 70, 90]); set(wx + 3, wallY + 11, [250, 220, 90]); set(wx + 5, wallY + 11, [220, 70, 90]) } // macetas
            }
            // techo visto de arriba en tres cuartos: tejas en hileras, cumbrera arriba, alero abajo
            for (let j = 0; j < roofH; j++) {
                const row = Math.floor(j / 3)
                for (let i = 0; i < hs.w; i++) {
                    let t = 1 - j / roofH * 0.55 - i / hs.w * 0.3
                    if (j % 3 === 2) t -= 0.35 // sombra de la hilera
                    if ((i + row * 2) % 5 === 0) t -= 0.2 // junta entre tejas
                    if (hash(hs.x + i, hs.y + row, 54) > 0.93) t -= 0.25
                    set(hs.x + i, hs.y + j, pick(pal, t))
                }
            }
            rect(hs.x, hs.y, hs.w, 2, pal[3]) // cumbrera
            rect(hs.x, hs.y, hs.w, 1, [250, 236, 210], 0.35)
            rect(hs.x - 1, wallY - 2, hs.w + 2, 2, pal[0]) // alero
            rect(hs.x - 1, wallY, hs.w + 2, 1, [30, 20, 16], 0.5) // sombra del alero sobre la pared
            if (hs.chimney) {
                const cx = hs.x + hs.w - 16
                const cy = hs.y + 3
                rect(cx, cy, 7, 10, [110, 104, 96]); rect(cx, cy, 7, 2, [150, 142, 130]); rect(cx + 5, cy + 2, 2, 8, [86, 80, 74])
                rect(cx + 1, cy, 5, 1, [40, 34, 30])
                // humo: bolitas que suben y se corren con el viento (cambian con el cuadro)
                for (let k = 0; k < 4; k++) {
                    const s = (k + phase * 0.5) % 4
                    const px = cx + 3 + Math.round(s * 2.2 + Math.sin(s * 1.7) * 1.5)
                    const py = cy - 4 - Math.round(s * 6)
                    disc(px, py, 2 + Math.floor(s / 1.5), [230, 228, 222], 0.55 - s * 0.11)
                }
            }
            // Navidad: nieve en la cumbrera y guirnalda de foquitos en el alero
            if (opts.lights) {
                for (let i = 0; i < hs.w; i++) if (hash(hs.x + i, 3, 55) > 0.25) set(hs.x + i, hs.y + (hash(hs.x + i, 4, 56) > 0.6 ? 2 : 1), [244, 248, 255])
                const COL = [[255, 70, 70], [80, 220, 110], [255, 214, 80], [90, 170, 255]]
                for (let i = 1; i < hs.w; i += 3) {
                    const sag = Math.round(Math.sin((i / hs.w) * Math.PI * 3) * 1)
                    const col = COL[(i / 3 + hs.x) % 4 | 0]
                    const on = hash(hs.x + i, phase, 57) < 0.75
                    set(hs.x + i, wallY - 1 + sag, col, on ? 1 : 0.45)
                    if (on) { set(hs.x + i, wallY + sag, col, 0.35); set(hs.x + i + 1, wallY - 1 + sag, col, 0.25) }
                }
                disc(dx + 4, wallY + wallH - 16, 2, [40, 120, 50]); set(dx + 4, wallY + wallH - 14, [220, 40, 40]) // corona en la puerta
            }
        }

        // ---- pozo en el medio de la plaza ----
        const wl = { x: PLAZA.x, y: PLAZA.y + 2 }
        disc(wl.x + 2, wl.y + 3, 10, [40, 36, 30], 0.35)
        disc(wl.x, wl.y, 9, [118, 110, 100])
        disc(wl.x, wl.y, 7, [150, 142, 128])
        disc(wl.x, wl.y, 5, [28, 52, 78])
        set(wl.x - 2, wl.y - 2, [120, 170, 220]); set(wl.x - 1 + (phase % 2), wl.y - 1, [90, 140, 200])
        rect(wl.x - 9, wl.y - 16, 2, 16, [96, 62, 38]); rect(wl.x + 7, wl.y - 16, 2, 16, [96, 62, 38])
        rect(wl.x - 11, wl.y - 20, 22, 5, ROOF.red[1]); rect(wl.x - 11, wl.y - 20, 22, 1, ROOF.red[3]); rect(wl.x - 11, wl.y - 16, 22, 1, ROOF.red[0])
        rect(wl.x - 7, wl.y - 13, 14, 1, [150, 118, 78]) // eje de la soga
        rect(wl.x, wl.y - 12, 1, 6, [200, 184, 150]); rect(wl.x - 2, wl.y - 7, 4, 3, [110, 76, 44]) // balde

        // ---- puestos de mercado: toldo a rayas, mostrador con fruta y cajones ----
        const stalls = [{ x: 278, y: 146, w: 30, a: [200, 56, 56] }, { x: 212, y: 208, w: 28, a: [60, 110, 190] }]
        for (const st of stalls) {
            rect(st.x + 2, st.y + 4, st.w, 20, [30, 26, 20], 0.35)
            rect(st.x + 1, st.y + 8, 2, 14, [96, 62, 38]); rect(st.x + st.w - 3, st.y + 8, 2, 14, [96, 62, 38])
            rect(st.x, st.y + 14, st.w, 8, [140, 96, 56]); rect(st.x, st.y + 14, st.w, 1, [176, 128, 76])
            for (let i = 2; i < st.w - 2; i += 2) {
                const fruit = [[220, 50, 40], [250, 150, 40], [120, 190, 60], [240, 220, 80]][Math.floor(hash(st.x + i, 2, 61) * 4)]
                set(st.x + i, st.y + 13, fruit); set(st.x + i + 1, st.y + 13, fruit)
                if (hash(st.x + i, 3, 62) > 0.5) set(st.x + i, st.y + 12, fruit)
            }
            for (let i = 0; i < st.w; i++) {
                const stripe = Math.floor(i / 4) % 2 ? [244, 236, 214] : st.a
                rect(st.x + i, st.y, 1, 8, stripe)
                if (i % 4 === 1) set(st.x + i, st.y + 8, stripe) // flecos
            }
            rect(st.x, st.y, st.w, 1, [255, 255, 255], 0.25)
            rect(st.x + st.w + 2, st.y + 16, 7, 6, [150, 104, 60]); rect(st.x + st.w + 2, st.y + 16, 7, 1, [186, 140, 86]) // cajón
        }

        // ---- Navidad: un pino decorado en la plaza ----
        if (opts.lights) {
            const pt = { x: 300, y: 222 }
            disc(pt.x + 2, pt.y + 4, 7, [30, 26, 20], 0.35)
            rect(pt.x - 1, pt.y + 2, 3, 4, [86, 56, 32])
            for (let j = 0; j < 18; j++) {
                const half = Math.round((j % 6) * 0.9 + j * 0.28)
                for (let i = -half; i <= half; i++) set(pt.x + i, pt.y - 16 + j, i < 0 ? [34, 110, 50] : [24, 84, 40])
            }
            const ORN = [[255, 70, 70], [255, 214, 80], [90, 170, 255]]
            for (let k = 0; k < 9; k++) {
                const j = 4 + Math.floor(hash(k, 1, 63) * 13)
                const half = Math.round((j % 6) * 0.9 + j * 0.28)
                const i = Math.round((hash(k, 2, 64) * 2 - 1) * half)
                set(pt.x + i, pt.y - 16 + j, ORN[k % 3], hash(k, phase, 65) < 0.7 ? 1 : 0.5)
            }
            set(pt.x, pt.y - 18, [255, 236, 120]); set(pt.x - 1, pt.y - 17, [255, 236, 120]); set(pt.x + 1, pt.y - 17, [255, 236, 120]); set(pt.x, pt.y - 17, [255, 255, 220])
        }

        // ---- faroles: poste, farol con luz que titila y un halo en el piso ----
        for (const [lx, ly] of LANTERNS) {
            const flick = 0.75 + 0.25 * hash(lx, ly + phase, 71)
            disc(lx, ly - 7, 9, [255, 200, 110], 0.12 * flick)
            disc(lx, ly - 7, 5, [255, 210, 120], 0.16 * flick)
            rect(lx + 1, ly - 8, 2, 10, [30, 26, 22], 0.35)
            rect(lx, ly - 10, 2, 12, [52, 44, 40])
            rect(lx - 2, ly - 14, 6, 5, [44, 36, 32])
            rect(lx - 1, ly - 13, 4, 3, [255, Math.round(200 + 40 * flick), Math.round(110 + 60 * flick)])
            rect(lx - 2, ly - 15, 6, 1, [70, 60, 54])
        }

        // ---- vecinos: chiquitos, de pie, se mecen un píxel ----
        for (const [n, f] of FOLKS.entries()) {
            const bob = (phase + n) % 4 < 2 ? 0 : 1
            const x = f.x
            const y = f.y - bob
            rect(x - 1, f.y + 8, 6, 2, [20, 30, 16], 0.4) // sombra
            rect(x, y + 7, 1, 2, [50, 40, 34]); rect(x + 3, y + 7, 1, 2, [50, 40, 34]) // piernas
            rect(x, y + 3, 4, 4, f.body); rect(x, y + 3, 4, 1, f.body.map((v) => Math.min(255, v + 40)))
            rect(x, y, 4, 3, [236, 196, 160]) // cara
            rect(x, y - 1, 4, 1, f.hair); set(x, y, f.hair); set(x + 3, y, f.hair)
            set(x + 1, y + 1, [40, 30, 26]); set(x + 2, y + 1, [40, 30, 26])
            if (opts.lights && n % 2 === 0) { rect(x, y - 2, 4, 1, [220, 40, 40]); set(x + 3, y - 3, [250, 250, 250]) } // gorrito
            if (f.flag && FLAGS[f.flag]) {
                // mástil en la mano derecha y la bandera flameando (con movimiento reducido queda quieta: phase 0)
                const px = x + 5, top = y - 12
                rect(px - 1, y + 3, 1, 2, [236, 196, 160]) // brazo
                rect(px, top, 1, 18, [92, 64, 40])
                set(px, top - 1, [230, 200, 90])
                FLAGS[f.flag].forEach((line, fy) => {
                    for (let fx = 0; fx < line.length; fx++) {
                        const wave = Math.round(Math.sin((phase + n) * Math.PI / 2 + fx * 0.6) * (fx / 11) * 1.4)
                        const shade = 1 - 0.12 * Math.max(0, Math.sin((phase + n) * Math.PI / 2 + fx * 0.6))
                        set(px + 1 + fx, top + fy + wave, FLAG_C[line[fx]].map((v) => Math.round(v * shade)))
                    }
                })
            }
        }
        c.putImageData(img, 0, 0)
    }

    return { W, H, PLAZA, ROAD_H, ROAD_V, HOUSES, FOLKS, FLAGS, CHANTS, draw }
})
