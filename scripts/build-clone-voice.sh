#!/bin/sh
# Voz del guardián divino al morir (Andres v0.27): su voz grabada, más aguda y etérea, con coro, brillo una octava
# arriba, eco de catedral y una cola que se apaga. Uso: build-clone-voice.sh original.m4a salida.mp3
set -e
IN="$1"; OUT="$2"; R=44100
ffmpeg -hide_banner -loglevel error -y -i "$IN" -filter_complex "
[0:a]atrim=0.42:2.05,asetpts=N/SR/TB,afftdn=nf=-38:nr=18,highpass=f=110,lowpass=f=9000,aresample=$R,asplit=3[a][b][c];
[a]asetrate=$R*1.19,aresample=$R,atempo=0.92[main];
[b]asetrate=$R*2.38,aresample=$R,atempo=0.5,atempo=0.92,volume=0.22,highpass=f=900[shim];
[c]asetrate=$R*0.89,aresample=$R,atempo=1.23,volume=0.25,lowpass=f=2500[low];
[main][shim][low]amix=inputs=3:normalize=0,
chorus=0.6:0.85:45|62|80:0.45|0.38|0.3:0.3|0.45|0.6:1.8|1.3|2.4,
apad=pad_dur=1.2,
aecho=0.85:0.75:90|170|290|460|700:0.45|0.36|0.28|0.2|0.13,
afade=t=out:st=1.8:d=0.8,atrim=0:2.6,
loudnorm=I=-16:TP=-1.5:LRA=11,aresample=$R" -ac 1 -c:a libmp3lame -b:a 128k "$OUT"
