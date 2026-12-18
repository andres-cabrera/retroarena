#!/bin/sh
# Voz del guardián divino al morir (Andres v0.27): su voz grabada, más aguda y etérea, con coro, brillo una octava
# arriba, eco de catedral y una cola que se apaga. Uso: build-clone-voice.sh original.m4a salida.mp3
# v2 (Andres: "disminuyele un poco el ruido"): la reducción de ruido aprende el ruido del silencio antes de la voz y
# saca más, una compuerta corta el ruido entre palabras antes de los efectos, el brillo de arriba ya no sube el siseo
# y otra compuerta limpia la cola del eco.
# v3 (Andres: "agregale un cántico divino de fondo"): debajo va un coro "aah" sintetizado por scripts/build-choir.py
# (sin samples), bajito para no tapar la voz, que se apaga con el eco.
set -e
IN="$1"; OUT="$2"; R=44100
DIR=$(dirname "$0")
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
python3 -I "$DIR/build-choir.py" "$TMP/choir.wav" 2.6
ffmpeg -hide_banner -loglevel error -y -i "$IN" -i "$TMP/choir.wav" -filter_complex "
[0:a]atrim=0:2.05,asetpts=N/SR/TB,highpass=f=120,lowpass=f=7000,
asendcmd=c='0.02 afftdn sn start; 0.38 afftdn sn stop',afftdn=nr=32:nf=-50:tn=1,
afftdn=nr=12:nf=-50,
atrim=0.42,asetpts=N/SR/TB,
agate=threshold=0.035:ratio=6:attack=4:release=120:range=0.03,
aresample=$R,asplit=3[a][b][c];
[a]asetrate=$R*1.19,aresample=$R,atempo=0.92,lowpass=f=7500[main];
[b]asetrate=$R*2.38,aresample=$R,atempo=0.5,atempo=0.92,volume=0.16,highpass=f=1100,lowpass=f=6000[shim];
[c]asetrate=$R*0.89,aresample=$R,atempo=1.23,volume=0.25,lowpass=f=2500[low];
[main][shim][low]amix=inputs=3:normalize=0,
chorus=0.6:0.85:45|62|80:0.45|0.38|0.3:0.3|0.45|0.6:1.8|1.3|2.4,
apad=pad_dur=1.2,
aecho=0.85:0.75:90|170|290|460|700:0.45|0.36|0.28|0.2|0.13,
afade=t=out:st=1.8:d=0.8,atrim=0:2.6[voice];
[1:a]aresample=$R,volume=0.2,aecho=0.8:0.6:120|260:0.3|0.18,atrim=0:2.6[choir];
[voice][choir]amix=inputs=2:normalize=0:duration=first,
loudnorm=I=-16:TP=-1.5:LRA=11,aresample=$R,
agate=threshold=0.006:ratio=3:attack=5:release=300:range=0.1" -ac 1 -c:a libmp3lame -b:a 128k "$OUT"
