#!/usr/bin/env python3
"""Arma las dos armaduras extra del Inventario recoloreando hojas del paladín (sin recursos de afuera).

Uso: python3 scripts/build-paladin-extra.py public/assets/champions
- paladin-0.png (Vestidura del Alba, la más básica): paladin-1 apagada, acero gris opaco, ribetes de bronce gastado y
  escudo de madera marrón.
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
s2[m['plate']] = 0.04  # acero gris, sin brillo
v2[m['plate']] = v[m['plate']] * 0.72
h2[m['gold']] = 0.07  # bronce gastado
s2[m['gold']] = s[m['gold']] * 0.55
v2[m['gold']] = v[m['gold']] * 0.62
h2[m['blue']] = 0.07  # escudo de madera
s2[m['blue']] = 0.5
v2[m['blue']] = v[m['blue']] * 0.7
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
