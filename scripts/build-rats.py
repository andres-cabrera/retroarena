#!/usr/bin/env python3
"""Arma las hojas de ratas por elemento a partir del pack "Monsters Creatures Fantasy 2" de luizmelo (CC0).

Uso: python3 scripts/build-rats.py <carpeta Rat del pack> public/assets/foes
Cada hoja tiene 4 filas de cuadros de 70x24 (mirando a la derecha): correr (8), morder (12), golpe (3), muerte (6).
El pelaje toma el tono del elemento, la franja del lomo y los ojos brillan con su color.
La rata común (PLAIN, sin elemento) queda marrón grisácea, con ojitos rojos.
"""
import os
import sys
from PIL import Image

FW, Y0, FH = 70, 22, 24
ROWS = [('run.png', 8), ('attack_bite.png', 12), ('hurt.png', 3), ('rat-death.png', 6)]
ELEMENTS = {
    'FIRE': (255, 106, 43),
    'WATER': (58, 180, 255),
    'NATURE': (95, 224, 107),
    'LIGHTNING': (255, 225, 74),
    'SHADOW': (178, 107, 255),
    'PLAIN': (150, 120, 96),  # rata común: color de rata, sin elemento
}
EYES = {'PLAIN': (214, 52, 44)}
# Tonos originales del pelaje (de oscuro a claro), los ojos rojos
FUR = {(31, 23, 40): 0.2, (47, 35, 61): 0.34, (50, 53, 58): 0.5, (51, 64, 84): 0.85}
EYE = (255, 0, 0)


def mix(a, b, t):
    return tuple(round(a[i] * (1 - t) + b[i] * t) for i in range(3))


def recolor(px, el, eye=None):
    rgb, a = px[:3], px[3]
    if a == 0:
        return px
    if rgb == EYE:
        return (eye or mix(el, (255, 255, 255), 0.45)) + (a,)
    if rgb in FUR:
        k = FUR[rgb]
        tinted = tuple(round(c * k) for c in el)
        return mix(rgb, tinted, 0.9 if k > 0.6 else 0.7) + (a,)
    return px


def main(src, out):
    os.makedirs(out, exist_ok=True)
    cols = max(n for _, n in ROWS)
    for name, el in ELEMENTS.items():
        sheet = Image.new('RGBA', (cols * FW, len(ROWS) * FH), (0, 0, 0, 0))
        for r, (f, n) in enumerate(ROWS):
            im = Image.open(os.path.join(src, f)).convert('RGBA')
            for i in range(n):
                fr = im.crop((i * FW, Y0, i * FW + FW, Y0 + FH))
                fr.putdata([recolor(p, el, EYES.get(name)) for p in (fr.get_flattened_data() if hasattr(fr, "get_flattened_data") else fr.getdata())])
                sheet.paste(fr, (i * FW, r * FH))
        sheet.save(os.path.join(out, f'rat-{name.lower()}.png'), optimize=True)


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
