#!/usr/bin/env python3
"""Arma las hojas del paladín iluminado (armadura propia) a partir de las hojas ya procesadas del caballero.

Uso: python3 scripts/build-paladin.py public/assets/champions
Toma la luz y sombra de knight-1.png, los ribetes y la cara del escudo de knight-3.png, y escribe paladin-1..4.png:
placas cada vez más claras y doradas, y un escudo azul con una cruz dorada que brilla más en cada nivel.
"""
import sys
from collections import deque

import numpy as np
from PIL import Image

D = sys.argv[1]
FW, FH = 84, 78
base = np.array(Image.open(f'{D}/knight-1.png').convert('RGBA')).astype(float)
ref = np.array(Image.open(f'{D}/knight-3.png').convert('RGBA')).astype(int)
a = base[..., 3]
lum = (0.3 * base[..., 0] + 0.59 * base[..., 1] + 0.11 * base[..., 2]) / 255
r, g, b = ref[..., 0].astype(float), ref[..., 1].astype(float), ref[..., 2].astype(float)
mx = np.maximum(np.maximum(r, g), b)
mn = np.minimum(np.minimum(r, g), b)
sat = (mx - mn) / np.maximum(mx, 1)
trim = (sat > 0.25) & (r > g) & (g > b) & (a > 200)  # el dorado de la armadura blanca y dorada
body = (a > 200) & (lum > 0.06)


def ramp(stops, t):
    t = np.clip(t, 0, 1)
    xs = np.linspace(0, 1, len(stops))
    out = np.zeros(t.shape + (3,))
    for c in range(3):
        out[..., c] = np.interp(t, xs, [s[c] for s in stops])
    return out


def comps(m):
    seen = np.zeros(m.shape, bool)
    out = []
    H, W = m.shape
    for y in range(H):
        for x in range(W):
            if m[y, x] and not seen[y, x]:
                q = deque([(y, x)])
                seen[y, x] = True
                pts = []
                while q:
                    cy, cx = q.popleft()
                    pts.append((cy, cx))
                    for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                        ny, nx = cy + dy, cx + dx
                        if 0 <= ny < H and 0 <= nx < W and m[ny, nx] and not seen[ny, nx]:
                            seen[ny, nx] = True
                            q.append((ny, nx))
                out.append(pts)
    return out


def shield_face(fr):
    """La cara del escudo: la mancha gris pareja más grande del cuadro, si tiene forma de escudo."""
    d = np.abs(fr[..., :3] - np.array([185, 182, 176])).max(-1)
    cs = comps((d <= 10) & (fr[..., 3] > 200))
    if not cs:
        return None
    big = max(cs, key=len)
    ys = [p[0] for p in big]
    xs = [p[1] for p in big]
    w, h = max(xs) - min(xs) + 1, max(ys) - min(ys) + 1
    if len(big) < 40 or w < 7 or h < 8 or len(big) < 0.45 * w * h:
        return None  # una pierna o un reflejo, no el escudo
    return big


# (placas, ribetes, campo del escudo, cruz, halo de la cruz) por nivel: del acero bruñido al blanco y oro que brilla
STAGES = [
    ([(52, 54, 62), (104, 108, 118), (168, 172, 180), (228, 230, 234)], [(96, 70, 30), (176, 132, 58), (232, 194, 110)],
     (36, 52, 104), (214, 172, 84), None),
    ([(60, 64, 76), (122, 130, 146), (196, 202, 214), (246, 248, 252)], [(120, 84, 24), (206, 158, 56), (255, 220, 120)],
     (34, 56, 120), (240, 200, 96), (120, 120, 150)),
    ([(78, 72, 64), (150, 142, 128), (226, 218, 200), (255, 252, 240)], [(130, 90, 20), (224, 170, 50), (255, 232, 140)],
     (30, 60, 140), (255, 226, 130), (170, 150, 120)),
    ([(96, 84, 60), (178, 164, 130), (246, 238, 212), (255, 255, 248)], [(160, 110, 30), (250, 196, 70), (255, 246, 190)],
     (40, 76, 170), (255, 250, 210), (255, 214, 110)),
]
faces = {}
for row in range(base.shape[0] // FH):
    for col in range(base.shape[1] // FW):
        fr = ref[row * FH:(row + 1) * FH, col * FW:(col + 1) * FW]
        f = shield_face(fr)
        if f:
            faces[(row, col)] = f

for k, (plate, tr, field, cross, halo) in enumerate(STAGES, 1):
    out = base.copy()
    t = np.clip((lum - 0.06) / 0.72, 0, 1) ** 0.85
    pc = ramp(plate, t)
    tc = ramp(tr, t * 1.1)
    m = body & ~trim
    out[m, :3] = pc[m]
    m = body & trim
    out[m, :3] = tc[m]
    for (row, col), pts in faces.items():
        oy, ox = row * FH, col * FW
        ys = [p[0] for p in pts]
        xs = [p[1] for p in pts]
        cy = (min(ys) + max(ys)) // 2 - 1  # la cruz va un poco arriba del centro
        cx = (min(xs) + max(xs)) // 2
        top, bot = min(ys) + 2, max(ys) - 2
        arm = max(2, (max(xs) - min(xs)) // 2 - 2)
        sh = lum[oy:oy + FH, ox:ox + FW]
        for (y, x) in pts:
            s = 0.75 + 0.5 * sh[y, x]
            out[oy + y, ox + x, :3] = [min(255, c * s) for c in field]
        cross_px = {(y, x) for (y, x) in pts if (abs(x - cx) <= 1 and top <= y <= bot) or (abs(y - cy) <= 1 and abs(x - cx) <= arm)}
        if halo:
            for (y, x) in pts:
                if (y, x) in cross_px:
                    continue
                if any((y + dy, x + dx) in cross_px for dy in (-1, 0, 1) for dx in (-1, 0, 1)):
                    out[oy + y, ox + x, :3] = halo
        for (y, x) in cross_px:
            out[oy + y, ox + x, :3] = cross
        if k == 4:  # en el último nivel el centro de la cruz es una chispa blanca
            out[oy + cy, ox + cx, :3] = (255, 255, 255)
    Image.fromarray(out.astype(np.uint8)).quantize(255, method=Image.Quantize.FASTOCTREE).save(f'{D}/paladin-{k}.png', optimize=True)
print('shield faces', len(faces))
