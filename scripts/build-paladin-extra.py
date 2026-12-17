#!/usr/bin/env python3
"""Arma las dos armaduras extra del Inventario recoloreando hojas del paladín (sin recursos de afuera).

Uso: python3 scripts/build-paladin-extra.py public/assets/champions
- paladin-0.png (Vestidura del Alba, la más básica): paladin-1 con acero claro, ribetes de bronce y escudo de madera;
  sencilla pero no opaca (Andres).
- paladin-5.png (Armadura del Sol Carmesí, la mejor): paladin-4 encendida, oro más cálido y escudo carmesí.
"""
import colorsys
import sys

import numpy as np
from PIL import Image

D = sys.argv[1]
to_hsv = np.vectorize(colorsys.rgb_to_hsv)
to_rgb = np.vectorize(colorsys.hsv_to_rgb)


def load(name):
    src = np.array(Image.open(f'{D}/{name}.png').convert('RGBA')).astype(float) / 255
    h, s, v = to_hsv(src[..., 0], src[..., 1], src[..., 2])
    a = src[..., 3]
    return a, h, s, v, dict(
        blue=(a > 0.5) & (s > 0.15) & (h > 0.45) & (h < 0.8),  # escudo y ribetes azules
        gold=(a > 0.5) & (s > 0.2) & (h > 0.06) & (h < 0.18),  # dorado
        plate=(a > 0.5) & (s <= 0.2) & (v > 0.45),  # placas claras
    )


def save(name, a, h, s, v):
    r, g, b = to_rgb(h % 1, np.clip(s, 0, 1), np.clip(v, 0, 1))
    out = np.stack([r, g, b, a], -1)
    img = Image.fromarray((np.clip(out, 0, 1) * 255).round().astype(np.uint8), 'RGBA')
    img.quantize(256, method=Image.Quantize.FASTOCTREE).save(f'{D}/{name}.png', optimize=True)
    print(name)


# la más básica
a, h, s, v, m = load('paladin-1')
h2, s2, v2 = h.copy(), s.copy(), v.copy()
s2[m['plate']] = 0.06  # acero claro con un tinte frío, por debajo de la Aurora pero no opaco (Andres)
h2[m['plate']] = 0.6
v2[m['plate']] = np.clip((v[m['plate']] - 0.55) * 1.25 + 0.55, 0, 1) * 0.95  # más contraste: sombras y reflejos
h2[m['gold']] = 0.075  # bronce pulido, menos gastado
s2[m['gold']] = s[m['gold']] * 0.8
v2[m['gold']] = v[m['gold']] * 0.88
h2[m['blue']] = 0.075  # escudo de madera con vida
s2[m['blue']] = 0.58
v2[m['blue']] = np.clip(v[m['blue']] * 0.95, 0, 1)
save('paladin-0', a, h2, s2, v2)

# la mejor
a, h, s, v, m = load('paladin-4')
h2, s2, v2 = h.copy(), s.copy(), v.copy()
h2[m['blue']] = 0.985  # carmesí
s2[m['blue']] = s[m['blue']] * 1.15
v2[m['blue']] = v[m['blue']] * 1.05
h2[m['gold']] = h[m['gold']] - 0.02  # oro más cálido
s2[m['gold']] = s[m['gold']] * 1.1
v2[m['gold']] = v[m['gold']] * 1.12
h2[m['plate']] = 0.12  # placas blancas con un toque de oro
s2[m['plate']] = s[m['plate']] + 0.1
v2[m['plate']] = v[m['plate']] * 1.08
save('paladin-5', a, h2, s2, v2)
