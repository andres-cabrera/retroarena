#!/usr/bin/env python3
"""Arma public/assets/fonts/dotgothic16-ja.woff2, la letra japonesa del juego (v0.24).

DotGothic16 es de The DotGothic16 Project Authors, con licencia SIL Open Font License 1.1 (sin nombre reservado,
así que se puede recortar). El archivo completo pesa 2 MB: este script deja solo los kanji que usa el juego,
más todo el hiragana, el katakana y los signos japoneses, y lo guarda en woff2 (unos 60 KB).

Uso (hace falta fonttools y brotli: python3 -m pip install fonttools brotli):
    python3 scripts/build-ja-font.py /ruta/a/DotGothic16-Regular.ttf
El .ttf se baja de https://github.com/google/fonts/tree/main/ofl/dotgothic16 y no se sube al repo.
Hay que volver a correrlo cada vez que la traducción use un kanji nuevo (un test avisa si falta alguno).
"""
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent / 'public'
SOURCES = ['i18n-ja.js', 'retro-arena.js', 'index.html']
OUT = ROOT / 'assets' / 'fonts' / 'dotgothic16-ja.woff2'
LIST = ROOT / 'assets' / 'fonts' / 'dotgothic16-ja.kanji.txt'  # los kanji que quedaron adentro (lo mira un test)
# hiragana, katakana, signos japoneses y letras de ancho completo: siempre enteros
RANGES = 'U+3000-303F,U+3040-30FF,U+FF00-FFEF'


def kanji_in_use():
    text = ''.join((ROOT / name).read_text(encoding='utf8') for name in SOURCES)
    return ''.join(sorted({c for c in text if 0x4E00 <= ord(c) <= 0x9FFF}))


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    kanji = kanji_in_use()
    tmp = pathlib.Path('/tmp/titanhorde-kanji.txt')
    tmp.write_text(kanji, encoding='utf8')
    subprocess.run([
        sys.executable, '-m', 'fontTools.subset', sys.argv[1],
        f'--text-file={tmp}', f'--unicodes={RANGES}', '--flavor=woff2', f'--output-file={OUT}',
        '--layout-features=*', '--no-hinting',
    ], check=True)
    LIST.write_text(kanji + '\n', encoding='utf8')
    print(f'{len(kanji)} kanji -> {OUT} ({OUT.stat().st_size // 1024} KB)')


if __name__ == '__main__':
    main()
