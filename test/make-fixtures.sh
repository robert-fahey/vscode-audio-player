#!/bin/sh
# Generates the audio files that test/smoke.js opens. Needs ffmpeg.
set -e
cd "$(dirname "$0")/.."
mkdir -p test-audio
SRC="aevalsrc='0.6*sin(2*PI*220*t)*exp(-mod(t,0.5)*6)|0.6*sin(2*PI*330*t)*exp(-mod(t,0.5)*6)':s=48000:d=20"
ff() { ffmpeg -loglevel error -y -f lavfi -i "$SRC" "$@"; }
ff -sample_fmt s32 -c:a flac -metadata title="FLAC Test" -metadata artist="Tester" test-audio/test.flac
ff -c:a pcm_s24le test-audio/test.wav
ff -c:a pcm_f32le test-audio/test-float.wav
ff -c:a libmp3lame -q:a 2 test-audio/test.mp3
ff -t 10 -c:a libmp3lame -b:a 192k -write_xing 0 -id3v2_version 3 -metadata title="CBR Title" -metadata artist="Some Artist" -metadata album="Alb" test-audio/cbr-id3v23.mp3
ff -t 10 -ac 1 -ar 22050 -c:a libmp3lame -b:a 64k -metadata title="v24 title" test-audio/mono-v24.mp3
ff -t 5 -c:a pcm_s16le -metadata title="Wav title" -metadata artist="Wav artist" test-audio/info.wav
echo "Wrote $(ls test-audio | wc -l | tr -d ' ') files to test-audio/"
