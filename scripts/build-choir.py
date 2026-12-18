#!/usr/bin/env python3
"""Cántico divino de fondo para la voz del guardián divino (Andres v0.27). Todo sintetizado acá, sin samples:
un coro "aah" (ondas con vibrato pasadas por los formantes de la vocal a), un pad suave y unas campanitas.
Acorde de Re mayor que entra suave, queda detrás de la voz y se apaga con el eco.
Uso: build-choir.py salida.wav [duración en segundos]   (necesita numpy y scipy)"""
import sys
import wave

import numpy as np
from scipy.signal import butter, sosfilt

SR = 44100
OUT = sys.argv[1]
DUR = float(sys.argv[2]) if len(sys.argv) > 2 else 2.6
rng = np.random.default_rng(7)
t = np.arange(int(SR * DUR)) / SR


def voice(f0, detune_cents, vib_rate, vib_depth=0.006):
    """Una voz del coro: sierra suavizada con vibrato lento y un poco de aire."""
    f = f0 * 2 ** (detune_cents / 1200) * (1 + vib_depth * np.sin(2 * np.pi * vib_rate * t + rng.uniform(0, 6.28)))
    ph = 2 * np.pi * np.cumsum(f) / SR
    saw = sum(np.sin(k * ph) / k for k in range(1, 14))  # sierra con pocos armónicos, sin aliasing
    air = rng.normal(0, 0.015, t.size)
    return saw + air


def formant(x, center, q, gain):
    lo, hi = center / (1 + 1 / (2 * q)), center * (1 + 1 / (2 * q))
    return gain * sosfilt(butter(2, [lo, hi], btype='band', fs=SR, output='sos'), x)


def ah(x):
    """Vocal "a": formantes de un coro (F1 800, F2 1150, F3 2900)."""
    return formant(x, 800, 5, 1.0) + formant(x, 1150, 6, 0.6) + formant(x, 2900, 8, 0.18) + 0.08 * x


# Re mayor: Re3, La3, Re4, Fa#4, La4 y un Re5 arriba; tres voces desafinadas por nota, como un coro
notes = [146.83, 220.0, 293.66, 369.99, 440.0, 587.33]
choir = np.zeros_like(t)
for i, f0 in enumerate(notes):
    for d in (-9, 0, 8):
        choir += ah(voice(f0, d + rng.uniform(-2, 2), 4.6 + rng.uniform(-0.6, 0.6))) * (0.7 if f0 > 500 else 1.0)

# pad: senos suaves en las mismas notas, para que el fondo sea más parejo
pad = sum(np.sin(2 * np.pi * f * t + rng.uniform(0, 6.28)) * 0.25 for f in notes[:4])

# campanitas: dos toques altos (La5 y Re6) con decaimiento, a los 0,15 s y a los 0,9 s
bells = np.zeros_like(t)
for at, f in ((0.15, 880.0), (0.9, 1174.66), (1.5, 1479.98)):
    n = t >= at
    tt = t[n] - at
    env = np.exp(-tt * 3.2)
    bells[n] += env * (np.sin(2 * np.pi * f * tt) + 0.35 * np.sin(2 * np.pi * f * 2.76 * tt) + 0.2 * np.sin(2 * np.pi * f * 5.4 * tt))

mix = choir / np.max(np.abs(choir)) + 0.25 * pad / np.max(np.abs(pad)) + 0.18 * bells / np.max(np.abs(bells))
# sube en 0,35 s, queda y se apaga con el eco (desde 1,6 s hasta el final)
env = np.clip(t / 0.35, 0, 1) * np.clip((DUR - t) / (DUR - 1.6), 0, 1) ** 1.5
mix *= env
mix = sosfilt(butter(2, 7000, btype='low', fs=SR, output='sos'), mix)
mix = 0.9 * mix / np.max(np.abs(mix))
with wave.open(OUT, 'wb') as w:
    w.setnchannels(1)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes((mix * 32767).astype('<i2').tobytes())
