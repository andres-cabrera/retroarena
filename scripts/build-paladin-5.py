#!/usr/bin/env python3
"""Arma paladin-5.png (la quinta armadura del Inventario, Gloria del Sol Eterno) recoloreando paladin-4.png.

Uso: python3 scripts/build-paladin-5.py public/assets/champions
Sin recursos de afuera: las mismas placas doradas del paladín, más claras y encendidas, y el escudo y los ribetes
azules pasados a carmesí, como un sol poniente.
"""
import colorsys
import sys

import numpy as np
from PIL import Image

D = sys.argv[1]
src = np.array(Image.open(f'{D}/paladin-4.png').convert('RGBA')).astype(float) / 255
rgb = src[..., :3]
a = src[..., 3]
out = rgb.copy()
H, W = a.shape
hsv = np.vectorize(colorsys.rgb_to_hsv)
h, s, v = hsv(rgb[..., 0], rgb[..., 1], rgb[..., 2])
blue = (a > 0.5) & (s > 0.15) & (h > 0.45) & (h < 0.8)  # escudo y ribetes azules
gold = (a > 0.5) & (s > 0.2) & (h > 0.06) & (h < 0.18)  # dorado
plate = (a > 0.5) & (s <= 0.2) & (v > 0.45)  # placas claras
h2, s2, v2 = h.copy(), s.copy(), v.copy()
h2[blue] = 0.985  # carmesí
s2[blue] = np.clip(s[blue] * 1.15, 0, 1)
v2[blue] = np.clip(v[blue] * 1.05, 0, 1)
h2[gold] = h[gold] - 0.02  # oro más cálido
s2[gold] = np.clip(s[gold] * 1.1, 0, 1)
v2[gold] = np.clip(v[gold] * 1.12, 0, 1)
h2[plate] = 0.12  # placas blancas con un toque de oro
s2[plate] = np.clip(s[plate] + 0.1, 0, 1)
v2[plate] = np.clip(v[plate] * 1.08, 0, 1)
to = np.vectorize(colorsys.hsv_to_rgb)
r, g, b = to(h2 % 1, s2, v2)
out = np.stack([r, g, b, a], -1)
Image.fromarray((np.clip(out, 0, 1) * 255).round().astype(np.uint8), 'RGBA').quantize(256, method=Image.Quantize.FASTOCTREE).save(f'{D}/paladin-5.png', optimize=True)
print('paladin-5.png', int(blue.sum()), int(gold.sum()), int(plate.sum()))
