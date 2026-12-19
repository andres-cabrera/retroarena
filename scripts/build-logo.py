# Letras propias del logo TITAN HORDE (v0.34, Andres: "lo más parecido a esto"): pixel art grueso de 10 px de alto,
# con trazos de 3 px y esquinas redondeadas, un degradé de arriba hacia abajo (TITAN amarillo a naranja, HORDE rojo
# claro a rojo oscuro), un brillo en la fila de arriba, borde oscuro de 1 px y sombra corrida 1 px abajo a la derecha.
# Uso: python3 scripts/build-logo.py public/assets/icons
# Sale logo-titan.png y logo-horde.png a tamaño real (1 px = 1 px del dibujo); el CSS los agranda sin suavizar.
import sys
from PIL import Image

G = {
    'T': ["#########", "#########", "#########", "...###...", "...###...", "...###...", "...###...", "...###...", "...###...", "...###..."],
    'I': ["#######", "#######", "..###..", "..###..", "..###..", "..###..", "..###..", "..###..", "#######", "#######"],
    'A': [".#######.", "#########", "###...###", "###...###", "#########", "#########", "###...###", "###...###", "###...###", "###...###"],
    'N': ["####..###", "####..###", "#####.###", "#####.###", "###.#####", "###.#####", "###..####", "###..####", "###...###", "###...###"],
    'H': ["###...###", "###...###", "###...###", "###...###", "#########", "#########", "###...###", "###...###", "###...###", "###...###"],
    'O': [".#######.", "#########", "###...###", "###...###", "###...###", "###...###", "###...###", "###...###", "#########", ".#######."],
    'R': ["########.", "#########", "###...###", "###...###", "#########", "########.", "###.###..", "###..###.", "###...###", "###...###"],
    'D': ["########.", "#########", "###...###", "###...###", "###...###", "###...###", "###...###", "###...###", "#########", "########."],
    'E': ["########", "########", "###.....", "###.....", "#######.", "#######.", "###.....", "###.....", "########", "########"],
}
# degradé por fila (10 filas) y el brillo de la fila de arriba
RAMPS = {
    'titan': [(255, 246, 170), (255, 226, 92), (255, 214, 70), (255, 200, 56), (255, 186, 46), (255, 170, 38), (255, 154, 32), (250, 138, 28), (240, 120, 24), (226, 102, 20)],
    'horde': [(255, 150, 120), (255, 92, 70), (250, 74, 56), (240, 60, 46), (228, 50, 40), (214, 40, 34), (198, 32, 30), (180, 26, 26), (160, 20, 22), (138, 14, 18)],
}
OUTLINE = {'titan': (52, 14, 4), 'horde': (40, 4, 6)}
SHADOW = (12, 2, 2)


def word(text, key):
    cols = []  # máscara de las letras, con 1 px entre letras
    for i, ch in enumerate(text):
        g = G[ch]
        if i:
            cols.append(['.'] * 10)
        for x in range(len(g[0])):
            cols.append([g[y][x] for y in range(10)])
    w, h = len(cols), 10
    on = lambda x, y: 0 <= x < w and 0 <= y < h and cols[x][y] == '#'
    W, H = w + 3, h + 3  # 1 px de borde a cada lado y 1 más de sombra
    img = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    P = img.load()
    near = lambda x, y: any(on(x + dx, y + dy) for dx in (-1, 0, 1) for dy in (-1, 0, 1))
    # sombra: el contorno corrido 1 px
    for y in range(H):
        for x in range(W):
            if near(x - 2, y - 2):
                P[x, y] = SHADOW + (255,)
    for y in range(H):
        for x in range(W):
            if near(x - 1, y - 1):
                P[x, y] = OUTLINE[key] + (255,)
    for y in range(h):
        for x in range(w):
            if on(x, y):
                c = RAMPS[key][y]
                if not on(x, y - 1):
                    c = tuple(min(255, v + 26) for v in RAMPS[key][0])  # brillo en el borde de arriba de cada trazo
                P[x + 1, y + 1] = c + (255,)
    return img


out = sys.argv[1] if len(sys.argv) > 1 else 'public/assets/icons'
for text, key in (('TITAN', 'titan'), ('HORDE', 'horde')):
    im = word(text, key)
    im.save(f'{out}/logo-{key}.png', optimize=True)
    print(key, im.size)
