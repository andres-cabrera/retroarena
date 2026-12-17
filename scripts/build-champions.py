#!/usr/bin/env python3
"""
Arma los sprites de los 5 campeones a partir del pack "2D HD Character Knight" (Small Scale Interactive,
licencia comercial estándar: se puede modificar, recolorear y re-exportar para el propio juego, pero NO se
pueden redistribuir los archivos originales). Por eso el repo guarda solo el resultado: hojas recortadas,
achicadas y recoloreadas por elemento. El pack original no se sube.

Uso:  python3 scripts/build-champions.py "<carpeta del pack>/Spritesheets/With shadows"
Necesita Pillow y numpy.

Cada hoja original: 15 cuadros x 8 direcciones, celdas de 128 px.
Filas del pack: 0 E, 1 SE, 2 S, 3 SW, 4 W, 5 NW, 6 N, 7 NE (y hacia abajo).
Salida (public/assets/champions/<elemento>.png): una fila por animación y dirección, 8 cuadros por fila,
en el orden de ANIMS; y <elemento>-card.png para la pantalla de selección.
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
]
# colores de los elementos (los mismos de las auras del juego)
ELEMENTS = {
    'fire': (255, 106, 43),
    'water': (58, 180, 255),
    'nature': (95, 224, 107),
    'lightning': (255, 225, 74),
    'shadow': (178, 107, 255),
}


def tint(rgba, color):
    """Pinta la armadura (grises) y el escudo con el color del elemento; deja la piel y la sombra."""
    a = rgba.astype(np.float32) / 255
    rgb, alpha = a[..., :3], a[..., 3:]
    mx = rgb.max(axis=-1, keepdims=True)
    mn = rgb.min(axis=-1, keepdims=True)
    lum = rgb @ np.array([0.299, 0.587, 0.114], dtype=np.float32)
    lum = lum[..., None]
    sat = (mx - mn) / np.maximum(mx, 1e-6)
    r, g, b = rgb[..., 0:1], rgb[..., 1:2], rgb[..., 2:3]
    skin = (r > g) & (g > b) & (sat > 0.18) & (sat < 0.5) & (lum > 0.45)  # cabeza y manos
    shadow = lum < 0.1
    c = np.array(color, dtype=np.float32) / 255
    # color del elemento con la luz del original (armadura con brillo y sombra propios)
    painted = np.clip(lum * c * 1.55 + (lum ** 3) * 0.35, 0, 1)
    k = np.where(skin | shadow, 0.0, np.clip((lum - 0.1) * 3, 0, 0.8))
    out = rgb * (1 - k) + painted * k
    return (np.concatenate([out, alpha], axis=-1) * 255 + 0.5).astype(np.uint8)


def main():
    if not SRC or not os.path.isdir(SRC):
        sys.exit(__doc__)
    w = round((CROP[2] - CROP[0]) * SCALE)
    h = round((CROP[3] - CROP[1]) * SCALE)
    sheets = {name: np.array(Image.open(os.path.join(SRC, f + '.png')).convert('RGBA')) for name, f in ANIMS}
    os.makedirs(OUT, exist_ok=True)
    for element, color in ELEMENTS.items():
        sheet = Image.new('RGBA', (w * len(FRAMES), h * 8 * len(ANIMS)), (0, 0, 0, 0))
        for ai, (name, _) in enumerate(ANIMS):
            src = tint(sheets[name], color)
            for d in range(8):
                for fi, f in enumerate(FRAMES):
                    x0, y0 = f * CELL + CROP[0], d * CELL + CROP[1]
                    cell = Image.fromarray(src[y0:y0 + CROP[3] - CROP[1], x0:x0 + CROP[2] - CROP[0]])
                    cell = cell.resize((w, h), Image.LANCZOS)
                    sheet.paste(cell, (fi * w, (ai * 8 + d) * h))
        q = sheet.quantize(colors=256, method=Image.Quantize.FASTOCTREE)
        q.save(os.path.join(OUT, f'{element}.png'), optimize=True)
        # carta de selección: quieto, mirando al frente (fila S), sin achicar
        # tarjeta: cuadro quieto en diagonal abajo-derecha (fila 1), la vista de tres cuartos
        card = tint(sheets['idle'], color)[1 * CELL + CROP[1]:1 * CELL + CROP[3], CROP[0]:CROP[2]]
        Image.fromarray(card).save(os.path.join(OUT, f'{element}-card.png'), optimize=True)
    meta = {'frameW': w, 'frameH': h, 'frames': len(FRAMES), 'anims': [n for n, _ in ANIMS]}
    print(json.dumps(meta))


if __name__ == '__main__':
    main()
