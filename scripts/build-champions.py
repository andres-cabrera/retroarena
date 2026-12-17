#!/usr/bin/env python3
"""
Arma los sprites del caballero a partir del pack "2D HD Character Knight" (Small Scale Interactive,
licencia comercial estándar: se puede modificar, recolorear y re-exportar para el propio juego, pero NO se
pueden redistribuir los archivos originales). Por eso el repo guarda solo el resultado: hojas recortadas,
achicadas y, desde la etapa 2, recoloreadas. El pack original no se sube.

Uso:  python3 scripts/build-champions.py "<carpeta del pack>/Spritesheets/With shadows"
Necesita Pillow y numpy.

Cada hoja original: 15 cuadros x 8 direcciones, celdas de 128 px.
Filas del pack: 0 E, 1 SE, 2 S, 3 SW, 4 W, 5 NW, 6 N, 7 NE (y hacia abajo).
Salida (public/assets/champions/knight-<etapa>.png): una fila por animación y dirección, 8 cuadros por
fila, en el orden de ANIMS.
La armadura mejora por etapas a medida que el caballero sube de nivel (ver STAGES).
"""
import json
import os
import sys

import numpy as np
from PIL import Image

SRC = sys.argv[1] if len(sys.argv) > 1 else None
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'assets', 'champions')

CELL = 128
CROP = (8, 20, 120, 124)  # zona del cuadro con el personaje (x0, y0, x1, y1)
SCALE = 0.75
FRAMES = list(range(0, 15, 2))  # 8 de los 15 cuadros
# animación del juego -> hoja del pack
ANIMS = [
    ('idle', 'Idle'),
    ('run', 'Run'),
    ('attack', 'CastSpell'),  # al disparar una bola
    ('ultimate', 'MeleeSpin'),  # al lanzar el ultimate
    ('hit', 'TakeDamage'),
    ('die', 'Die'),
    ('roll', 'Rolling'),  # rodada con Shift
    ('melee', 'Melee2'),  # espadazo: tajo de espada de arriba abajo
]
# En estas animaciones el personaje se corre dentro del cuadro; el juego ya lo mueve, así que cada cuadro
# se centra en horizontal y se apoya en la misma línea que el primero (sin que se corte en los bordes)
RECENTER = {'roll'}


def recenter(src, d):
    """Devuelve una copia de la fila d de la hoja con cada cuadro centrado y apoyado en la línea del primero."""
    out = src.copy()
    rows = slice(d * CELL, (d + 1) * CELL)
    base = None
    for f in range(src.shape[1] // CELL):
        cols = slice(f * CELL, (f + 1) * CELL)
        cell = src[rows, cols]
        ys, xs = np.nonzero(cell[..., 3] > 8)
        if not len(xs):
            continue
        if base is None:
            base = ys.max()
        dx = CELL // 2 - (xs.min() + xs.max()) // 2
        dy = base - ys.max()
        moved = np.zeros_like(cell)
        y0, y1 = max(0, dy), min(CELL, CELL + dy)
        x0, x1 = max(0, dx), min(CELL, CELL + dx)
        moved[y0:y1, x0:x1] = cell[y0 - dy:y1 - dy, x0 - dx:x1 - dx]
        out[rows, cols] = moved
    return out
# Etapas de la armadura (paleta genérica de caballero sagrado):
#   1 la original del pack · 2 acero pulido · 3 blanca con ribetes dorados · 4 dorada
STAGES = [1, 2, 3, 4]


def stage(rgba, n):
    """Pinta la armadura y el escudo según la etapa; deja la piel, el pelo y la sombra."""
    if n == 1:
        return rgba
    a = rgba.astype(np.float32) / 255
    rgb, alpha = a[..., :3], a[..., 3:]
    mx = rgb.max(axis=-1, keepdims=True)
    mn = rgb.min(axis=-1, keepdims=True)
    lum = (rgb @ np.array([0.299, 0.587, 0.114], dtype=np.float32))[..., None]
    sat = (mx - mn) / np.maximum(mx, 1e-6)
    r, g, b = rgb[..., 0:1], rgb[..., 1:2], rgb[..., 2:3]
    skin = (r > g) & (g > b) & (sat > 0.18) & (sat < 0.5) & (lum > 0.45)  # cabeza y manos
    keep = skin | (lum < 0.1)
    if n == 2:  # acero pulido, un poco frío
        painted = np.clip(lum * np.array([1.2, 1.32, 1.55]) + lum ** 3 * 0.35, 0, 1)
        k = 0.85
    elif n == 3:  # blanca, con dorado en las partes oscuras (ribetes y pliegues)
        white = np.clip(lum * np.array([1.6, 1.58, 1.52]) + 0.12, 0, 1)
        gold = np.clip(lum * np.array([3.0, 2.3, 0.8]) + 0.05, 0, 1)
        t = np.clip((lum - 0.3) / 0.1, 0, 1)
        painted = gold * (1 - t) + white * t
        k = 0.85
    else:  # dorada, con brillos claros
        painted = np.clip(lum * np.array([1.9, 1.55, 0.7]) + lum ** 3 * np.array([0.6, 0.6, 0.8]), 0, 1)
        k = 0.9
    w = np.where(keep, 0.0, np.clip((lum - 0.1) * 4, 0, k))
    out = rgb * (1 - w) + painted * w
    return (np.concatenate([out, alpha], axis=-1) * 255 + 0.5).astype(np.uint8)


def main():
    if not SRC or not os.path.isdir(SRC):
        sys.exit(__doc__)
    w = round((CROP[2] - CROP[0]) * SCALE)
    h = round((CROP[3] - CROP[1]) * SCALE)
    sheets = {name: np.array(Image.open(os.path.join(SRC, f + '.png')).convert('RGBA')) for name, f in ANIMS}
    os.makedirs(OUT, exist_ok=True)
    for n in STAGES:
        sheet = Image.new('RGBA', (w * len(FRAMES), h * 8 * len(ANIMS)), (0, 0, 0, 0))
        for ai, (name, _) in enumerate(ANIMS):
            src = stage(sheets[name], n)
            for d in range(8):
                if name in RECENTER:
                    src = recenter(src, d)
                for fi, f in enumerate(FRAMES):
                    x0, y0 = f * CELL + CROP[0], d * CELL + CROP[1]
                    cell = Image.fromarray(src[y0:y0 + CROP[3] - CROP[1], x0:x0 + CROP[2] - CROP[0]])
                    cell = cell.resize((w, h), Image.LANCZOS)
                    sheet.paste(cell, (fi * w, (ai * 8 + d) * h))
        q = sheet.quantize(colors=256, method=Image.Quantize.FASTOCTREE)
        q.save(os.path.join(OUT, f'knight-{n}.png'), optimize=True)
    meta = {'frameW': w, 'frameH': h, 'frames': len(FRAMES), 'anims': [a for a, _ in ANIMS], 'stages': STAGES}
    print(json.dumps(meta))


if __name__ == '__main__':
    main()
