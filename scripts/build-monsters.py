#!/usr/bin/env python3
"""Arma las hojas del murciélago, el slime y el mímico a partir del pack "Monsters Creatures Fantasy 2" de luizmelo (CC0).

Uso: python3 scripts/build-monsters.py "<pack>/Monsters Creatures Fantasy 2" public/assets/foes
Cada hoja tiene 4 filas (mirando a la derecha): moverse, atacar, golpe y muerte. Sin recolorear:
solo se recorta el cuadro alrededor del bicho para que la hoja pese poco.
"""
import os
import sys
from PIL import Image

MONSTERS = {
    # nombre: (carpeta, ancho del cuadro en el pack, recorte x0, x1, y0, y1, filas [(archivo, cuadros)])
    'bat': ('Bat', 87, 0, 87, 14, 76, [('fly.png', 11), ('attack.png', 11), ('hurt.png', 3), ('death.png', 4)]),
    'slime': ('Slime', 156, 40, 120, 48, 90, [('walk.png', 6), ('attack.png', 9), ('hurt.png', 3), ('death.png', 11)]),
    'mimic': ('Mimic', 146, 40, 115, 36, 86, [('walk.png', 6), ('attack_1.png', 12), ('hurt.png', 3), ('death.png', 6)]),
}


def main(src, out):
    os.makedirs(out, exist_ok=True)
    for name, (folder, fw, x0, x1, y0, y1, rows) in MONSTERS.items():
        w, h = x1 - x0, y1 - y0
        cols = max(n for _, n in rows)
        sheet = Image.new('RGBA', (cols * w, len(rows) * h), (0, 0, 0, 0))
        for r, (f, n) in enumerate(rows):
            im = Image.open(os.path.join(src, folder, f)).convert('RGBA')
            for i in range(n):
                sheet.paste(im.crop((i * fw + x0, y0, i * fw + x1, y1)), (i * w, r * h))
        sheet.save(os.path.join(out, f'{name}.png'), optimize=True)
        print(name, sheet.size, 'cuadro', (w, h))


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
