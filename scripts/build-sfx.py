#!/usr/bin/env python3
"""Arma los efectos de sonido del juego (muertes de los bichos y ataques) desde cero.

Todo es síntesis propia: osciladores, ruido filtrado, envolventes, saturación suave y una reverb hecha con
ruido que se apaga. No usa grabaciones ni samples de nadie. Cada sonido va en capas: el golpe (transitorio),
el cuerpo y la cola. Sale en mp3 mono a public/assets/sfx/.

Además prepara los sonidos de armas del "400 Sounds Pack" de ci (itch.io, CC0 / dominio público) que se usan en
el juego: los pasa a mono, les saca el silencio del principio (así suenan justo con el golpe), los nivela y los
guarda en mp3. Los .wav originales no van al repo.

Varios sonidos mezclan lo propio con grabaciones del pack (crujidos, chapoteos, madera, metal, tela, piedra):
cada función *_mix dice qué capa es de dónde.

Uso: python3 scripts/build-sfx.py --pack carpeta-del-pack [nombres...]
(la carpeta del pack tiene adentro Weapons, Combat and Gore y Materials; sin nombres arma todo)   (necesita numpy, scipy y ffmpeg)
"""
import os
import subprocess
import sys
import tempfile
import wave

import numpy as np
from scipy.signal import fftconvolve

SR = 44100
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'assets', 'sfx')
rng = np.random.default_rng(1977)  # semilla fija: el script siempre arma los mismos sonidos


# ---------- piezas básicas ----------
def n_of(dur):
    return int(round(dur * SR))


def tt(dur):
    return np.arange(n_of(dur)) / SR


def line(a, b, dur, curve=1.0):
    """Va de a a b en dur segundos (curve > 1 tarda en arrancar, < 1 arranca rápido)."""
    x = np.linspace(0, 1, n_of(dur)) ** curve
    return a + (b - a) * x


def expo(a, b, dur):
    """Glide exponencial de a a b (para tonos, suena natural)."""
    return a * (b / a) ** np.linspace(0, 1, n_of(dur))


def env(dur, attack=0.005, decay=None, hold=0.0, curve=4.0):
    """Envolvente: sube en attack, sostiene hold y cae exponencial hasta el final."""
    n = n_of(dur)
    e = np.ones(n)
    a = max(1, n_of(attack))
    e[:a] = np.linspace(0, 1, a) ** 0.7
    h = a + n_of(hold)
    rest = n - h
    if rest > 0:
        e[h:] = np.exp(-curve * np.linspace(0, 1, rest))
        e[h:] *= np.linspace(1, 0, rest) ** 0.3  # que llegue a cero sin click
    return e


def osc(freq, kind='saw', phase=0.0, harmonics=60):
    """Oscilador con frecuencia que cambia en el tiempo (freq es un array). saw/square aditivos, sin aliasing."""
    ph = phase + 2 * np.pi * np.cumsum(freq) / SR
    if kind == 'sine':
        return np.sin(ph)
    out = np.zeros_like(ph)
    top = SR / 2 / max(1.0, float(np.max(freq)))
    for k in range(1, min(harmonics, int(top)) + 1):
        if kind == 'square' and k % 2 == 0:
            continue
        out += np.sin(k * ph) / k
    return out * (0.6 if kind == 'saw' else 0.8)


def noise(dur):
    return rng.standard_normal(n_of(dur))


def svf(x, cutoff, q=0.7, mode='lp'):
    """Filtro de estado variable con corte que se mueve (cutoff puede ser un número o un array)."""
    n = len(x)
    fc = np.broadcast_to(np.asarray(cutoff, dtype=float), (n,)) if np.ndim(cutoff) else np.full(n, float(cutoff))
    if len(fc) != n:
        fc = np.interp(np.linspace(0, 1, n), np.linspace(0, 1, len(fc)), fc)
    g = np.tan(np.pi * np.clip(fc, 20, SR * 0.45) / SR)
    k = 1.0 / q
    a1 = 1 / (1 + g * (g + k))
    a2 = g * a1
    a3 = g * a2
    lp = np.empty(n); bp = np.empty(n); hp = np.empty(n)
    ic1 = ic2 = 0.0
    for i in range(n):
        v3 = x[i] - ic2
        v1 = a1[i] * ic1 + a2[i] * v3
        v2 = ic2 + a2[i] * ic1 + a3[i] * v3
        ic1 = 2 * v1 - ic1
        ic2 = 2 * v2 - ic2
        lp[i] = v2; bp[i] = v1; hp[i] = x[i] - k * v1 - v2
    return {'lp': lp, 'bp': bp, 'hp': hp}[mode]


def fnoise(dur, f, q=0.7, mode='lp', f2=None):
    """Ruido filtrado; si va f2, el filtro barre de f a f2."""
    cut = f if f2 is None else expo(f, f2, dur)
    return svf(noise(dur), cut, q, mode)


def formant(x, formants):
    """Filtro de formantes (como una boca): suma de pasabandas con su peso."""
    return sum(w * svf(x, f, q, 'bp') for f, q, w in formants)


def sat(x, drive=2.0):
    """Saturación suave: engorda el sonido sin romperlo."""
    return np.tanh(drive * x) / np.tanh(drive)


def metal(dur, freqs, decay=6.0, vol=1.0):
    """Parciales inarmónicos que se apagan a distinto ritmo (acero, monedas, armadura)."""
    t = tt(dur)
    out = np.zeros(len(t))
    for i, f in enumerate(freqs):
        out += np.sin(2 * np.pi * f * t + rng.uniform(0, 6.28)) * np.exp(-t * decay * (1 + i * 0.35)) / (1 + i * 0.4)
    return out * vol


def jitter(dur, amount, rate=40):
    """Temblor aleatorio suave del tono (lo que hace que una voz suene viva)."""
    pts = rng.standard_normal(max(2, int(dur * rate)))
    return 1 + amount * np.interp(np.linspace(0, len(pts) - 1, n_of(dur)), np.arange(len(pts)), pts)


def place(total, at, x):
    """Pone x dentro de total a partir de at segundos."""
    i = n_of(at)
    j = min(len(total), i + len(x))
    total[i:j] += x[: j - i]


def mix(dur, *parts):
    out = np.zeros(n_of(dur))
    for at, x in parts:
        place(out, at, x)
    return out


def reverb(x, size=0.6, wet=0.25, tone=4000, pre=0.012):
    """Reverb con un impulso de ruido que se apaga (más size = sala más grande)."""
    ir_t = tt(size * 2.2)
    ir = rng.standard_normal(len(ir_t)) * np.exp(-ir_t * 6.9 / size)
    ir = svf(ir, expo(tone, tone * 0.35, size * 2.2), 0.6, 'lp')
    ir = np.concatenate([np.zeros(n_of(pre)), ir])
    ir /= np.sqrt(np.sum(ir ** 2)) + 1e-9
    tail = fftconvolve(x, ir)
    out = np.zeros(len(tail))
    out[: len(x)] += x
    return out + wet * tail


def finish(x, peak=0.89, fade=0.06, longest=2.6):
    """Recorta el silencio del final, nivela por volumen percibido y limita picos."""
    x = x - np.mean(x)
    thr = np.max(np.abs(x)) * 0.008  # -42 dB: la cola que ya no se oye en el juego
    idx = np.nonzero(np.abs(x) > thr)[0]
    x = x[: idx[-1] + 1] if len(idx) else x
    if len(x) > n_of(longest):  # que la cola no se haga eterna
        x = x[: n_of(longest)]
        fade = min(0.5, longest / 3)
    win = n_of(0.08)
    rms = np.sqrt(np.convolve(x ** 2, np.ones(win) / win, mode='valid').max()) if len(x) > win else np.sqrt(np.mean(x ** 2))
    x = x * (0.22 / (rms + 1e-9))
    x = sat(x / peak, 1.2) * peak  # limitador suave
    f = min(len(x), n_of(fade))
    x[-f:] *= np.linspace(1, 0, f)
    return x


# ---------- voces de bichos ----------
def creature(dur, f0, contour, formants, rasp=0.25, vib=(18, 0.04), jit=0.03, sub=0.0, kind='saw'):
    """Un grito: oscilador con la curva de tono que se le pase, vibrato, temblor, aspereza y formantes."""
    t = tt(dur)
    f = f0 * contour * (1 + vib[1] * np.sin(2 * np.pi * vib[0] * t)) * jitter(dur, jit)
    v = osc(f, kind)
    if sub:
        v += sub * osc(f / 2, 'saw')  # subarmónico: gruñido
    v += rasp * svf(noise(dur), f * 3, 1.2, 'bp') * 3  # aire áspero en la garganta
    return sat(formant(v, formants), 1.8)


def thud(dur=0.25, f=160, f2=48, vol=1.0, click=0.6):
    """Golpe con cuerpo: seno que cae, más un chasquido de ruido al principio."""
    body = np.sin(2 * np.pi * np.cumsum(expo(f, f2, dur)) / SR) * env(dur, 0.002, curve=5)
    hit = fnoise(0.03, 3000, 0.7, 'lp') * env(0.03, 0.0005, curve=6) * click
    return sat(mix(dur, (0, body), (0, hit)) * vol, 1.5)


RAT_FORMANTS = [(2200, 3, 1.0), (3800, 4, 0.45), (1200, 3, 0.55), (750, 2, 0.35)]


def rat_death(seed):
    r = np.random.default_rng(seed)
    d = 0.34 + r.uniform(0, 0.06)
    peak = r.uniform(0.18, 0.32)
    contour = np.concatenate([line(0.75, 1.15, d * peak, 0.6), expo(1.15, 0.38, d * (1 - peak))])[: n_of(d)]
    contour = np.pad(contour, (0, n_of(d) - len(contour)), 'edge')
    cry = creature(d, 1350 * r.uniform(0.92, 1.08), contour, RAT_FORMANTS, rasp=0.25, vib=(r.uniform(20, 30), 0.05), jit=0.04)
    cry *= env(d, 0.01, hold=d * 0.25, curve=3.5)
    squeak2 = creature(0.08, 2600, expo(1.0, 1.3, 0.08), RAT_FORMANTS, rasp=0.1) * env(0.08, 0.004, curve=3) * 0.5
    body = thud(0.2, 210, 70, 0.9)
    splat = fnoise(0.12, 1800, 0.8, 'lp', 300) * env(0.12, 0.002, curve=5) * 0.5
    x = mix(0.55, (0, 0.55 * cry), (0.0, 0.8 * body), (0.005, splat), (d * 0.55, squeak2))
    return reverb(x, 0.35, 0.18)


def big_rat_death(seed):
    r = np.random.default_rng(seed)
    d = 0.6
    contour = np.concatenate([line(0.8, 1.1, 0.12, 0.6), expo(1.1, 0.32, d - 0.12)])
    cry = creature(d, 520 * r.uniform(0.93, 1.07), contour, [(1100, 3, 1.0), (2300, 4, 0.7), (650, 3, 0.6)], rasp=0.5, vib=(14, 0.06), jit=0.05, sub=0.5)
    cry *= env(d, 0.015, hold=0.15, curve=3)
    body = thud(0.4, 140, 40, 1.0, click=0.9)
    debris = fnoise(0.25, 2500, 0.8, 'lp', 250) * env(0.25, 0.002, curve=4) * 0.6
    x = mix(0.9, (0, 0.6 * cry), (0.0, 0.8 * body), (0.01, debris))
    return reverb(x, 0.5, 0.22, tone=3000)


def bat_death():
    d = 0.5
    chirps = np.zeros(n_of(d))
    for at, f, ln in [(0, 5200, 0.06), (0.07, 4700, 0.07), (0.16, 3900, 0.12)]:
        c = creature(ln, f, expo(1.15, 0.7, ln), [(f, 2, 1.0), (f * 1.6, 3, 0.4)], rasp=0.15, vib=(60, 0.03), kind='square')
        place(chirps, at, c * env(ln, 0.003, curve=3))
    flaps = np.zeros(n_of(d))
    for i, at in enumerate([0.02, 0.09, 0.15, 0.22, 0.3]):
        place(flaps, at, fnoise(0.05, 900 - i * 80, 1.2, 'bp') * env(0.05, 0.004, curve=4) * (1 - i * 0.15))
    fall = thud(0.15, 300, 110, 0.5)
    x = mix(0.7, (0, 0.5 * chirps), (0, 1.3 * flaps), (0.36, fall))
    return reverb(x, 0.4, 0.2, tone=6000)


def slime_death():
    d = 0.9
    splat = fnoise(0.22, 2600, 1.2, 'lp', 220) * env(0.22, 0.002, curve=4)
    gl = expo(420, 90, 0.3) * (1 + 0.25 * np.sin(2 * np.pi * 26 * tt(0.3)))  # glup que tiembla
    glup = osc(gl, 'sine') * env(0.3, 0.004, curve=3)
    body = formant(osc(expo(190, 70, 0.45), 'saw'), [(500, 4, 1.0), (900, 5, 0.5)]) * env(0.45, 0.01, curve=3.5)
    bubbles = np.zeros(n_of(d))
    for i in range(7):
        at = 0.12 + i * 0.075 + rng.uniform(0, 0.03)
        f = rng.uniform(380, 900)
        ln = rng.uniform(0.04, 0.07)
        place(bubbles, at, osc(expo(f, f * 2.2, ln), 'sine') * env(ln, 0.003, curve=4) * (0.9 - i * 0.09))
    x = mix(d, (0, 0.8 * splat), (0, 0.9 * glup), (0.01, 0.5 * sat(body, 2)), (0, 0.45 * bubbles))
    return reverb(x, 0.45, 0.22, tone=3500)


def mimic_death():
    d = 1.4
    crack = np.zeros(n_of(d))
    for at in [0, 0.05, 0.11]:  # la madera se parte: modos resonantes cortos
        modes = metal(0.12, [rng.uniform(280, 420), rng.uniform(700, 900), rng.uniform(1300, 1700)], decay=28)
        place(crack, at, mix(0.12, (0, modes), (0, fnoise(0.03, 2500, 0.8, 'bp') * env(0.03, 0.0005, curve=6))))
    groan = creature(0.6, 150, expo(1.1, 0.55, 0.6), [(600, 4, 1.0), (1100, 4, 0.6), (300, 3, 0.5)], rasp=0.6, vib=(9, 0.05), jit=0.06, sub=0.6)
    groan *= env(0.6, 0.03, hold=0.15, curve=3)
    lid = thud(0.35, 120, 45, 1.0, click=1.0)  # la tapa cae
    coins = np.zeros(n_of(d))
    for i in range(14):  # monedas que se desparraman
        at = 0.35 + rng.uniform(0, 0.6) * (i / 14) ** 0.7
        f = rng.uniform(2800, 4200)
        place(coins, at, metal(0.18, [f, f * 1.47, f * 2.09], decay=16) * rng.uniform(0.3, 0.8))
    x = mix(d, (0, 0.6 * crack), (0.03, 0.55 * groan), (0.32, 0.9 * lid), (0, 0.22 * coins))
    return reverb(x, 0.55, 0.25, tone=4500)


def titan_roar(d=1.4, f0=95, fall=0.55):
    """Rugido del Titán: varias voces desafinadas con formantes que pasan de "a" a "o" y un subgrave."""
    t = tt(d)
    contour = np.concatenate([line(0.85, 1.05, 0.25, 0.6), expo(1.05, fall, d - 0.25)])
    voices = sum(creature(d, f0 * dt, contour, [(700, 3, 1.0), (1150, 4, 0.7), (2500, 5, 0.3)], rasp=0.7, vib=(6, 0.03), jit=0.04, sub=0.7)
                 for dt in (0.99, 1.0, 1.013))
    o_ness = np.linspace(0, 1, len(t))
    darker = svf(voices, 2600 - 1700 * o_ness, 0.8, 'lp')  # se va cerrando la boca
    return darker * env(d, 0.05, hold=0.3, curve=2.5)


def boss_death():
    d = 3.2
    roar = titan_roar(1.6, 88, 0.4)
    boom = thud(1.2, 70, 24, 1.0, click=1.0)
    crash = fnoise(1.0, 4000, 0.7, 'lp', 120) * env(1.0, 0.002, curve=4)
    armor = np.zeros(n_of(d))
    for i, at in enumerate([0.9, 1.05, 1.18, 1.35, 1.6]):  # la armadura choca contra el piso
        base = rng.uniform(420, 700)
        place(armor, at, metal(0.6, [base, base * 1.58, base * 2.31, base * 3.1, base * 4.2], decay=5) * (1 - i * 0.12))
    fall = thud(0.6, 85, 30, 1.0, click=1.0)
    rumble = fnoise(1.6, 300, 0.7, 'lp', 60) * env(1.6, 0.1, curve=2.5)
    x = mix(d, (0, 0.7 * roar), (0, 0.9 * boom), (0, 0.5 * crash), (0, 0.35 * armor), (0.85, 0.9 * fall), (0.85, 0.5 * rumble))
    return reverb(sat(x, 1.4), 1.3, 0.35, tone=2500)


# ---------- ataques ----------
def swing(seed):
    """Espadazo: el aire cortado (ruido que barre ida y vuelta) y el canto del acero bajito."""
    r = np.random.default_rng(seed)
    d = 0.32
    k = r.uniform(0.9, 1.1)
    sweep = np.concatenate([expo(500 * k, 3600 * k, 0.11), expo(3600 * k, 800 * k, d - 0.11)])
    air = svf(noise(d), sweep, 1.6, 'bp') * np.concatenate([line(0, 1, 0.1, 1.6), expo(1, 0.01, d - 0.1)])
    low = svf(noise(d), sweep * 0.3, 0.9, 'bp') * np.concatenate([line(0, 1, 0.1, 1.5), expo(1, 0.01, d - 0.1)])
    ring_ = metal(0.4, [2350 * k, 3720 * k, 5180 * k, 6900 * k], decay=9) * line(0, 1, 0.4, 0.05)
    x = mix(0.45, (0, 1.0 * air), (0, 0.6 * low), (0.02, 0.06 * ring_))
    return reverb(x, 0.25, 0.12, tone=6000)


def hit(seed):
    """El espadazo pega: chasquido, golpe grave con cuerpo, crujido carnoso y un poco de sala."""
    r = np.random.default_rng(seed)
    k = r.uniform(0.9, 1.1)
    snap = fnoise(0.02, 5000, 0.7, 'hp') * env(0.02, 0.0003, curve=7)
    body = thud(0.22, 230 * k, 55, 1.0, click=0.8)
    crunch = svf(noise(0.09), expo(2400 * k, 600, 0.09), 2.5, 'bp') * env(0.09, 0.001, curve=4)
    flesh = fnoise(0.14, 1400, 0.8, 'lp', 250) * env(0.14, 0.002, curve=5)
    x = mix(0.3, (0, 0.3 * snap), (0, 1.0 * body), (0.003, 0.6 * crunch), (0.005, 0.5 * flesh))
    return reverb(sat(x, 1.6), 0.25, 0.15, tone=3000)


def ultimate():
    """Definitiva: golpe que retumba, energía que sube, chispas metálicas y una sala grande."""
    d = 1.6
    boom = thud(0.9, 110, 32, 1.0, click=1.0)
    blast = fnoise(0.3, 3500, 0.7, 'lp', 200) * env(0.3, 0.002, curve=4)
    rise = formant(osc(expo(110, 700, 0.7), 'saw') + 0.6 * osc(expo(111.5, 705, 0.7), 'saw'),
                   [(900, 2, 1.0), (1800, 3, 0.6)]) * line(0.2, 1, 0.7, 1.5) * env(0.7, 0.02, hold=0.5, curve=6)
    swoosh = svf(noise(0.8), expo(600, 7000, 0.8), 1.0, 'bp') * line(0.2, 1, 0.8, 2) * env(0.8, 0.02, hold=0.6, curve=6)
    shimmer = metal(1.0, [1318, 1975, 2637, 3520, 4186], decay=3)
    x = mix(d, (0, 1.0 * boom), (0, 0.7 * blast), (0.04, 0.35 * sat(rise, 2)), (0.05, 0.4 * swoosh), (0.12, 0.12 * shimmer))
    return reverb(x, 1.0, 0.3, tone=4000)


def roll():
    """Rodada: roce de tela y cota de malla, y el golpe del pie al caer."""
    d = 0.5
    cloth = svf(noise(0.3), expo(300, 1500, 0.3), 0.9, 'bp') * np.sin(np.linspace(0, np.pi, n_of(0.3))) ** 1.5
    mail = np.zeros(n_of(0.3))
    for _ in range(22):  # anillos de la cota que tintinean
        f = rng.uniform(4500, 8000)
        place(mail, rng.uniform(0.02, 0.25), metal(0.04, [f, f * 1.3], decay=40) * rng.uniform(0.2, 0.6))
    land = thud(0.15, 150, 55, 1.0, click=0.5)
    scuff = fnoise(0.09, 900, 0.8, 'lp') * env(0.09, 0.002, curve=4)
    x = mix(d, (0, 1.0 * cloth), (0, 0.25 * mail), (0.26, 0.7 * land), (0.26, 0.5 * scuff))
    return reverb(x, 0.25, 0.12)


def dash():
    """Salto de rayo: chispazos que crepitan, zumbido eléctrico, el aire que se corre y un golpe al llegar."""
    d = 0.75
    crackle = np.zeros(n_of(0.3))
    for i in range(16):
        ln = rng.uniform(0.004, 0.018)
        place(crackle, rng.uniform(0, 0.26) * (i / 16) ** 0.6, fnoise(ln, rng.uniform(2500, 6000), 3, 'bp') * env(ln, 0.0005, curve=5) * rng.uniform(0.5, 1))
    buzz = sat(osc(expo(1500, 120, 0.25), 'saw') * (0.6 + 0.4 * np.sign(np.sin(2 * np.pi * 60 * tt(0.25)))), 3) * env(0.25, 0.003, curve=3)
    buzz = svf(buzz, 3500, 0.7, 'lp')
    whoosh = svf(noise(0.25), expo(4000, 700, 0.25), 1.2, 'bp') * env(0.25, 0.01, curve=3)
    boom = thud(0.4, 120, 38, 1.0, click=0.8)
    x = mix(d, (0, 0.9 * crackle), (0, 0.35 * buzz), (0, 0.6 * whoosh), (0.06, 0.8 * boom))
    return reverb(x, 0.45, 0.2, tone=5000)


def bite():
    """Mordida: dos crujidos de dientes, un tirón carnoso y un chillido corto."""
    d = 0.32
    def crunch(f):
        return mix(0.05, (0, svf(noise(0.05), expo(f, f * 0.35, 0.05), 2.5, 'bp') * env(0.05, 0.0008, curve=5)), (0, metal(0.03, [f * 1.3, f * 2.1], decay=60) * 0.3))
    tug = fnoise(0.1, 900, 0.8, 'lp', 250) * env(0.1, 0.004, curve=4)
    squeal = creature(0.09, 1900, expo(1.0, 0.75, 0.09), RAT_FORMANTS, rasp=0.2) * env(0.09, 0.005, curve=3)
    x = mix(d, (0, crunch(2800)), (0.06, 0.9 * crunch(2300)), (0.07, 0.6 * tug), (0.03, 0.25 * squeal))
    return reverb(x, 0.2, 0.1)


def titan_slash():
    """Espadazo del Titán: un aire más grave y pesado, con el acero oscuro que zumba."""
    d = 0.6
    sweep = np.concatenate([expo(200, 1800, 0.2), expo(1800, 300, d - 0.2)])
    air = svf(noise(d), sweep, 1.4, 'bp') * np.concatenate([line(0, 1, 0.18, 1.6), expo(1, 0.01, d - 0.18)])
    hum = osc(expo(90, 60, d), 'saw') * np.concatenate([line(0, 1, 0.18, 1.5), expo(1, 0.01, d - 0.18)])
    hum = svf(hum, 700, 0.8, 'lp')
    ring_ = metal(0.6, [1100, 1730, 2440, 3300], decay=5)
    x = mix(0.8, (0, 1.0 * air), (0, 0.35 * hum), (0.05, 0.06 * ring_))
    return reverb(x, 0.6, 0.2, tone=3000)


def titan_charge():
    """Embestida del Titán: pisadas que retumban, armadura que traquetea y el aire que empuja."""
    d = 0.9
    steps = np.zeros(n_of(d))
    for i, at in enumerate([0, 0.18, 0.34]):
        place(steps, at, thud(0.3, 95, 32, 1.0, click=0.9) * (0.75 + i * 0.12))
    rattle = np.zeros(n_of(d))
    for at in np.arange(0.02, 0.5, 0.045):
        base = rng.uniform(500, 900)
        place(rattle, at + rng.uniform(0, 0.02), metal(0.12, [base, base * 1.6, base * 2.5], decay=20) * rng.uniform(0.3, 0.7))
    push = svf(noise(0.55), expo(250, 1200, 0.55), 0.8, 'bp') * line(0, 1, 0.55, 1.5) * env(0.55, 0.01, hold=0.4, curve=6)
    x = mix(d, (0, 1.0 * steps), (0, 0.18 * rattle), (0, 0.5 * push))
    return reverb(x, 0.6, 0.22, tone=2500)


def titan_wave():
    """Onda del Titán: golpe al piso, temblor grave que se expande y piedras que caen."""
    d = 1.8
    slam = thud(0.8, 80, 26, 1.0, click=1.0)
    crack = fnoise(0.2, 3000, 0.7, 'lp', 400) * env(0.2, 0.001, curve=4)
    quake = svf(noise(1.3), expo(500, 60, 1.3), 0.8, 'lp') * env(1.3, 0.05, hold=0.2, curve=3)
    pebbles = np.zeros(n_of(d))
    for _ in range(18):
        f = rng.uniform(700, 2200)
        ln = rng.uniform(0.02, 0.05)
        place(pebbles, rng.uniform(0.15, 1.1), fnoise(ln, f, 2, 'bp') * env(ln, 0.001, curve=5) * rng.uniform(0.3, 0.9))
    x = mix(d, (0, 1.0 * slam), (0, 0.6 * crack), (0.02, 0.9 * quake), (0, 0.3 * pebbles))
    return reverb(sat(x, 1.3), 1.1, 0.3, tone=2200)


def titan_cry():
    """Grito del Titán al llegar o al enfurecerse, sobre un golpe grave."""
    roar = titan_roar(1.3, 105, 0.7)
    boom = thud(0.8, 90, 28, 1.0, click=0.8)
    return reverb(mix(1.6, (0, 0.8 * roar), (0, 0.7 * boom)), 0.8, 0.28, tone=2500)


def curse_choir():
    """(Primera versión de la maldición, ya no se arma: Andres eligió el hechizo analógico de curse().)
    Maldición: coro fantasmal y épico, propio de punta a punta (síntesis, sin grabaciones).
    Un acorde menor oscuro cantado por un coro de voces (cada una con su vibrato y su temblor) que abre de "uu" a "aa",
    sube medio tono al entrar, un zumbido grave debajo, un soplido que sube y un brillo agudo, con mucha sala.
    Andres pidió el clima de unas voces épicas; no copia ni usa audio de otro juego."""
    d = 2.2
    t = tt(d)
    voices = np.zeros(len(t))
    # re menor con la quinta y la octava arriba (Re2 abajo de todo)
    for f0, w in ((73.42, 0.9), (146.83, 1.0), (174.61, 0.8), (220.0, 0.9), (293.66, 0.55), (349.23, 0.35)):
        for k in range(4):  # cuatro cantantes por nota, cada uno un poco desafinado
            det = 1 + rng.uniform(-0.006, 0.006)
            glide = expo(0.944, 1.0, 0.35)  # entran medio tono abajo y suben
            bend = np.concatenate([glide, np.ones(len(t) - len(glide))])
            vib = 1 + 0.006 * np.sin(2 * np.pi * rng.uniform(4.6, 5.8) * t + rng.uniform(0, 6.28))
            f = f0 * det * bend * vib * jitter(d, 0.004, 12)
            voices += w * osc(f, 'saw', phase=rng.uniform(0, 6.28), harmonics=40) / 4
    voices += 0.06 * svf(noise(d), 1800, 0.8, 'bp')  # aire de las voces
    # la boca del coro va de "uu" a "aa" (formantes que se abren)
    f1 = line(320, 720, d, 0.6)
    f2 = line(800, 1150, d, 0.6)
    f3 = line(2300, 2600, d, 0.6)
    choir = formant(voices, ((f1, 4.0, 1.0), (f2, 5.0, 0.7), (f3, 7.0, 0.35)))
    choir *= env(d, attack=0.32, hold=0.75, curve=3.2)
    # zumbido grave
    drone = (0.7 * np.sin(2 * np.pi * 36.71 * t) + 0.35 * svf(osc(np.full(len(t), 36.71), 'saw'), 160, 0.8)) * env(d, 0.25, hold=0.6, curve=3)
    # soplido que sube (viento oscuro) y brillo agudo que tiembla
    whoosh = fnoise(1.1, 250, 1.6, 'bp', f2=3200) * env(1.1, 0.7, curve=5) * 0.9
    shimmer = sum(np.sin(2 * np.pi * f * t + rng.uniform(0, 6.28)) for f in (1174.7, 1760.0, 2349.3)) / 3
    shimmer *= (0.5 + 0.5 * np.sin(2 * np.pi * 9 * t)) * env(d, 0.5, hold=0.4, curve=4) * 0.12
    x = mix(d, (0, 1.0 * choir), (0, 0.55 * drone), (0.05, whoosh), (0.2, shimmer))
    return reverb(sat(x, 1.3), 1.4, 0.55, tone=3200, pre=0.03)


def curse():
    """Maldición (ultimate al máximo): un hechizo de sintetizador analógico, propio (síntesis, sin grabaciones).
    Andres mandó de referencia un hechizo de otro pack; de ahí se tomó solo la idea general: un hechizo en etapas que
    arranca grave, tira chispas agudas, da un golpe y termina en un brillo alto que tiembla y sube. Las notas, los
    tiempos, los timbres y la mezcla son nuestros.
    1) carga: zumbido grave que se abre con aire que sube; 2) chispas: bips cuadrados en una escala de re menor que
    saltan rápido, con un eco corto; 3) golpe grave con un soplido que baja; 4) brillo: acorde agudo desafinado que
    sube un tono, con trémolo de unos 6 Hz, y se apaga."""
    d = 3.1
    # 1) carga
    c1 = 0.55
    t1 = tt(c1)
    hum = osc(expo(55, 82.4, c1), 'saw', harmonics=30) + 0.5 * osc(expo(55.3, 82.9, c1), 'saw', harmonics=30)
    hum = svf(hum, expo(200, 1600, c1), 1.4) * env(c1, 0.3, curve=2.5)
    air = fnoise(c1, 600, 1.2, 'bp', f2=4200) * env(c1, 0.45, curve=3) * 0.5
    charge = hum * 0.8 + air
    # 2) chispas: 13 bips por segundo, notas de re menor pentatónica, dos octavas arriba
    scale = [587.3, 698.5, 784.0, 880.0, 1046.5, 1174.7, 1396.9, 1568.0]
    spark = np.zeros(n_of(1.3))
    step = 1 / 13
    for i in range(14):
        f = scale[int(rng.integers(len(scale)))] * (2 if i > 8 else 1)
        bl = 0.07
        b = osc(np.full(n_of(bl), f * (1 + rng.uniform(-0.004, 0.004))), 'square', harmonics=9)
        b = svf(b, 5200, 0.9) * env(bl, 0.003, curve=5)
        place(spark, i * step, b * (0.55 + 0.45 * (i / 13)))
    echo = np.zeros(len(spark) + n_of(0.18))
    echo[: len(spark)] += spark
    echo[n_of(0.11): n_of(0.11) + len(spark)] += 0.35 * spark  # eco corto
    # 3) golpe grave con soplido que baja
    hit = thud(0.6, 120, 38, 1.0, click=0.3) + fnoise(0.6, 3000, 0.9, 'bp', f2=300) * env(0.6, 0.01, curve=4) * 0.5
    # 4) brillo: acorde agudo (re, la, re) desafinado que sube un tono, con trémolo
    s4 = 1.75
    t4 = tt(s4)
    glide = expo(1.0, 1.122, s4)
    trem = 0.62 + 0.38 * np.sin(2 * np.pi * 6.2 * t4)
    shine = np.zeros(len(t4))
    for f0, w in ((1174.7, 1.0), (1760.0, 0.7), (2349.3, 0.45)):
        for det in (0.997, 1.004):
            shine += w * osc(f0 * det * glide, 'saw', harmonics=6)
    shine = svf(shine, expo(1800, 7000, s4), 0.8) * trem * env(s4, 0.35, hold=0.6, curve=3.2) * 0.4
    body = np.sin(2 * np.pi * np.cumsum(expo(98, 110, s4)) / SR) * env(s4, 0.25, curve=5) * 0.45
    x = mix(d, (0, charge), (0.42, 0.55 * echo), (1.05, 0.9 * hit), (1.15, shine), (1.15, body))
    return reverb(sat(x, 1.2), 0.9, 0.32, tone=6000, pre=0.02)


# ---------- mezclas: lo propio más grabaciones del 400 Sounds Pack (CC0) ----------
PACK_ROOT = None  # la carpeta del pack, con sus subcarpetas (Weapons, Combat and Gore, Materials...)


def pk(name, start=None, length=None, gain=1.0):
    """Un sonido del pack: mono, sin el silencio del principio, al pico 1 (start y length en segundos, opcionales)."""
    if not PACK_ROOT:
        sys.exit('Falta --pack: la carpeta del 400 Sounds Pack (con Weapons, Combat and Gore y Materials)')
    x = read_any(os.path.join(PACK_ROOT, name))
    if start is None:
        start = max(0, int(np.argmax(np.abs(x) > np.max(np.abs(x)) * 0.03)) - n_of(0.003)) / SR
    x = x[n_of(start):]
    if length:
        x = x[: n_of(length)]
        f = min(len(x), n_of(0.03))
        x[-f:] *= np.linspace(1, 0, f)
    return x / (np.max(np.abs(x)) + 1e-9) * gain


def hybrid(dur, *parts, room=0.25, wet=0.12):
    """Junta capas (at, sonido) y le pone una sala corta a todo, para que suenen en el mismo lugar."""
    return reverb(mix(dur, *parts), room, wet)


FLESH = ['Combat and Gore/crunch_quick.wav', 'Combat and Gore/splat_quick.wav', 'Combat and Gore/crunch_splat_2.wav']


def rat_death_mix(i):
    """La rata: su chillido (propio) encima de un crujido carnoso de verdad."""
    return hybrid(0.9, (0, 0.75 * rat_death(11 * (i + 1))), (0.0, 0.7 * pk(FLESH[i], length=0.45)))


def big_rat_death_mix(i):
    """Rata grande: gruñido propio, crujido con splat y un golpe seco de peso."""
    flesh = ['Combat and Gore/crunch_splat.wav', 'Combat and Gore/crunch_splat_2.wav'][i]
    return hybrid(1.2, (0, 0.75 * big_rat_death(44 + 11 * i)), (0.0, 0.75 * pk(flesh, length=0.6)),
                  (0.0, 0.5 * pk('Combat and Gore/punch_3.wav', length=0.25)))


def bat_death_mix():
    """Murciélago: chillidos y aleteo propios, y un splat chico cuando cae."""
    return hybrid(0.9, (0, 0.9 * bat_death()), (0.34, 0.45 * pk('Combat and Gore/splat_quick.wav', length=0.3)))


def slime_death_mix():
    """Slime: chapoteo de verdad, un splat doble y el glup con burbujas propio."""
    return hybrid(1.0, (0, 0.8 * pk('Combat and Gore/squelching_3.wav')), (0, 0.6 * pk('Combat and Gore/splat_double_quick.wav')),
                  (0.02, 0.55 * slime_death()))


def mimic_death_mix():
    """Mímico: la madera que se parte, su gruñido propio, la tapa que cae y las monedas propias."""
    return hybrid(1.4, (0, 0.7 * pk('Materials/wood_small_hollow.wav', length=0.3)), (0.06, 0.5 * pk('Materials/wood_small_drop.wav', length=0.4)),
                  (0, 0.7 * mimic_death()), (0.3, 0.6 * pk('Materials/ceramic_jar_close.wav', length=0.25)), room=0.35, wet=0.14)


def boss_death_mix():
    """Titán: rugido y derrumbe propios, con la armadura que choca contra el piso y el cuerpo que cae."""
    return hybrid(3.0, (0, 0.85 * boss_death()), (0.88, 0.35 * pk('Materials/metal_clang.wav')),
                  (1.12, 0.25 * pk('Materials/metal_blunt_tap.wav')), (0.85, 0.7 * pk('Materials/clothing_thud.wav', length=0.4)),
                  (0.9, 0.5 * pk('Materials/pottery_clang.wav', length=0.4)), room=0.6, wet=0.15)


def hit_mix(i):
    """El espadazo pega: un golpe de verdad (puñetazo o patada) con el grave propio para el peso."""
    punch = ['Combat and Gore/punch_2.wav', 'Combat and Gore/punch_3.wav', 'Combat and Gore/kick.wav'][i]
    return hybrid(0.4, (0, 0.9 * pk(punch, length=0.3)), (0, 0.55 * thud(0.2, 200, 50, 1.0, click=0.2)),
                  (0.004, 0.25 * pk('Combat and Gore/crunch_quick.wav', length=0.12)))


def bite_mix():
    """Mordida: el crujido de dientes de verdad y un chillido corto propio."""
    squeal = creature(0.09, 1900, expo(1.0, 0.75, 0.09), RAT_FORMANTS, rasp=0.2) * env(0.09, 0.005, curve=3)
    return hybrid(0.4, (0, pk('Combat and Gore/crunch_quick.wav', length=0.3)), (0.03, 0.2 * squeal))


def roll_mix():
    """Rodada: roce de tela de verdad, el tintineo de la cota (propio) y el cuerpo que cae."""
    return hybrid(0.7, (0, 0.6 * pk('Materials/clothing_1.wav', start=0.3, length=0.32)), (0, 0.5 * roll()),
                  (0.26, 0.7 * pk('Materials/clothing_thud.wav', length=0.3)))


def titan_charge_mix():
    """Embestida del Titán: pisadas y traqueteo propios, con piedra que se arrastra bajo los pies."""
    return hybrid(1.1, (0, titan_charge()), (0, 0.5 * pk('Materials/stone_push_short.wav', length=0.7)), room=0.5, wet=0.15)


def titan_wave_mix():
    """Onda del Titán: el golpe al piso propio y la piedra que raspa y se rompe."""
    return hybrid(1.8, (0, titan_wave()), (0.02, 0.6 * pk('Materials/concrete_scrape.wav', length=0.8)),
                  (0, 0.4 * pk('Materials/pottery_clang.wav', length=0.4)), room=0.6, wet=0.15)


def war_horn(d, f, swell=1.0):
    """Cuerno de guerra (propio): tres sierras desafinadas con un filtro que se abre al soplar y un leve vibrato."""
    t = tt(d)
    vib = 1 + 0.006 * np.sin(2 * np.pi * 4.5 * t) * line(0, 1, d)
    bend = np.concatenate([expo(0.94, 1.0, 0.18), np.ones(n_of(d) - n_of(0.18))])  # el soplido entra un poco bajo
    v = sum(osc(f * dt * vib * bend, 'saw') for dt in (0.995, 1.0, 1.006)) + 0.35 * osc(2 * f * vib * bend, 'saw')
    open_ = np.concatenate([line(260, 1500 * swell, d * 0.45, 0.6), line(1500 * swell, 900, d - n_of(d * 0.45) / SR)])
    v = svf(v, open_, 1.1, 'lp')
    v += 0.25 * svf(noise(d), open_ * 1.5, 1.5, 'bp')  # aire del soplido
    return sat(v * env(d, 0.12, hold=d * 0.55, curve=2.2), 1.6)


def titan_warning():
    """Aviso de invasión de titanes, unos 5 s: cuerno de guerra lejano dos veces, tambores de guerra que se
    aceleran, la tierra que retumba y, al final, el rugido de los titanes a lo lejos. Lo propio va con piedra
    arrastrándose, golpes graves de verdad y armaduras que chocan (400 Sounds Pack)."""
    d = 5.4
    horn = mix(d, (0.0, war_horn(1.7, 73.4)), (2.0, 1.1 * war_horn(2.3, 65.4, 1.2)))  # re grave, después do: baja y preocupa
    horn = reverb(horn, 1.6, 0.6, tone=1800, pre=0.05)  # lejos: mucha sala, sin agudos
    drums = np.zeros(n_of(d))
    beats = [0.35, 1.15, 1.85, 2.45, 2.95, 3.35, 3.65, 3.9, 4.1, 4.28, 4.44]
    for i, at in enumerate(beats):
        k = 0.55 + 0.45 * i / (len(beats) - 1)  # cada vez más cerca
        place(drums, at, k * thud(0.55, 95, 38, 1.0, click=0.3))
        place(drums, at, k * 0.6 * svf(pk('Combat and Gore/kick.wav', length=0.3), 900, 0.7, 'lp'))
    drums = reverb(drums, 0.9, 0.35, tone=1500)
    rumble = svf(pk('Materials/stone_push_long.wav'), 700, 0.7, 'lp')[: n_of(d)]
    rumble = rumble * np.interp(np.arange(len(rumble)), [0, len(rumble)], [0.2, 1.0])
    quake = fnoise(d, 90, 0.8, 'lp') * line(0.1, 1.0, d, 1.6) * 3
    armor = np.zeros(n_of(d))
    for at in (2.7, 3.5, 4.2):  # armaduras que marchan, lejos
        place(armor, at, svf(pk('Materials/metal_clang.wav', length=0.6), 2200, 0.7, 'lp') * 0.35)
    roar = reverb(svf(titan_roar(1.5, 80, 0.5), 1100, 0.7, 'lp'), 1.4, 0.5, tone=1600, pre=0.04)
    return mix(d, (0, 0.6 * horn), (0, 0.9 * drums), (0, 0.35 * rumble), (0, 0.3 * quake), (0, armor), (3.9, 0.75 * roar))


def ult_spin_mix():
    """Ultimate al máximo, cuando las bolas empiezan a girar (Andres): cuatro "fush" del swipe del pack que suben de tono
    uno tras otro (se siente el giro) y un brillo de vidrio estirado que queda sonando. Propio, armado con el pack."""
    swipe = pk('Combat and Gore/swipe.wav')
    ping = pk('Materials/glass_ping_big.wav')

    def rate(x, k):  # más rápido = más agudo
        idx = np.arange(0, len(x) - 1, k)
        return np.interp(idx, np.arange(len(x)), x)

    parts = []
    for i, (k, g) in enumerate([(0.92, 0.55), (1.04, 0.65), (1.16, 0.75), (1.3, 0.85)]):
        parts.append((0.0 + i * 0.1, g * rate(swipe, k)))
    parts.append((0.06, 0.5 * rate(ping, 0.8)))
    parts.append((0.3, 0.3 * rate(ping, 1.2)))
    return reverb(mix(1.6, *parts), 0.7, 0.3, tone=5000)


SOUNDS = {
    'death-rat-1': lambda: rat_death_mix(0),
    'death-rat-2': lambda: rat_death_mix(1),
    'death-rat-3': lambda: rat_death_mix(2),
    'death-rat-big-1': lambda: big_rat_death_mix(0),
    'death-rat-big-2': lambda: big_rat_death_mix(1),
    'death-bat': bat_death_mix,
    'death-slime': slime_death_mix,
    'death-mimic': mimic_death_mix,
    'death-boss': boss_death_mix,
    'hit-1': lambda: hit_mix(0),
    'hit-2': lambda: hit_mix(1),
    'hit-3': lambda: hit_mix(2),
    'ultimate': ultimate,
    'roll': roll_mix,
    'dash': dash,
    'bite': bite_mix,
    'titan-slash': titan_slash,
    'titan-charge': titan_charge_mix,
    'titan-wave': titan_wave_mix,
    'titan-cry': titan_cry,
    'titan-warning': titan_warning,
    'ult-spin': ult_spin_mix,
    'curse': curse,  # maldición de la ultimate al máximo
}


# sonidos del pack CC0 que usa el juego: archivo del pack -> nombre en el juego
PACK = {
    'Weapons/sword_light.wav': 'sword-light',  # espadazo
    'Weapons/sword_slice.wav': 'sword-slice',  # espadazo
    'Weapons/sword_clash.wav': 'sword-clash-1',  # el filo pega en la armadura del Titán / parry
    'Weapons/sword_clash_2.wav': 'sword-clash-2',
    'Weapons/harsh_thud.wav': 'harsh-thud',  # te pegan
    'Weapons/weapon_upgrade.wav': 'weapon-upgrade',  # mejorás una pieza del equipo
    'Weapons/weapon_equip_short.wav': 'weapon-equip',  # juntás una pieza Excellent
    'Weapons/sword_unsheath.wav': 'sword-unsheath',  # arranca la partida
    'Retro/coin_2.wav': 'gem',  # el imán trae todas las gemas: la cadena que sube de tono (Andres lo eligió del pack)
    'Retro/menu_blip.wav': 'gem-soft',  # juntás una gema normal: un toque cortito, fijo y bajito
}


def read_any(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '1', '-ar', str(SR), '-f', 's16le', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.int16) / 32768.0


def import_pack(folder):
    for src, name in PACK.items():
        x = read_any(os.path.join(folder, src))
        start = int(np.argmax(np.abs(x) > np.max(np.abs(x)) * 0.03))  # primer sonido que se oye
        x = x[max(0, start - n_of(0.004)):]
        x = finish(x, longest=SHORT.get(name, 2.6))
        dst = write_mp3(name, x)
        print(f'{name:16s} {len(x) / SR:5.2f} s  {os.path.getsize(dst) // 1024:3d} KB  (400 Sounds Pack, CC0)')


# los que suenan muy seguido: cola corta, así no se amontonan
SHORT = {'hit-1': 0.32, 'hit-2': 0.32, 'hit-3': 0.32, 'bite': 0.3, 'gem': 0.24, 'gem-soft': 0.1}
# los largos: el aviso de la invasión dura más que el resto
LONG = {'titan-warning': 6.0, 'curse': 3.2}

def write_mp3(name, x):
    pcm = (np.clip(x, -1, 1) * 32767).astype(np.int16)
    with tempfile.NamedTemporaryFile(suffix='.wav', delete=False) as f:
        tmp = f.name
    with wave.open(tmp, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
    dst = os.path.join(OUT, name + '.mp3')
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', tmp, '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '80k', dst], check=True)
    os.remove(tmp)
    if os.environ.get('SFX_WAV'):
        os.makedirs(os.environ['SFX_WAV'], exist_ok=True)
        with wave.open(os.path.join(os.environ['SFX_WAV'], name + '.wav'), 'wb') as w:
            w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
    return dst


if __name__ == '__main__':
    args = sys.argv[1:]
    os.makedirs(OUT, exist_ok=True)
    if '--pack' in args:
        i = args.index('--pack')
        PACK_ROOT = args[i + 1]
        args = args[:i] + args[i + 2:]
        if not args:
            import_pack(PACK_ROOT)
    only = set(args)
    for name, make in SOUNDS.items():
        if only and name not in only:
            continue
        x = finish(make(), longest=SHORT.get(name, LONG.get(name, 2.6)))
        dst = write_mp3(name, x)
        print(f'{name:16s} {len(x) / SR:5.2f} s  {os.path.getsize(dst) // 1024:3d} KB')
