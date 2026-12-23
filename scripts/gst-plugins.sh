#!/usr/bin/env bash
# Carpeta con solo los plugins de GStreamer que usa el webview de Onyx para
# reproducir audio y vídeo locales (y WebAudio): el AppImage se lleva estos y
# no los cientos que trae el sistema (cámaras, streaming, WebRTC, NVIDIA…),
# con sus bibliotecas. Imprime la ruta: úsala como GSTREAMER_PLUGINS_DIR.
# Uso: GSTREAMER_PLUGINS_DIR="$(scripts/gst-plugins.sh)"
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="${1:-}"
if [ -z "$SRC" ]; then
  for d in /usr/lib/"$(uname -m)"-linux-gnu/gstreamer-1.0 /usr/lib/gstreamer-1.0 /usr/lib64/gstreamer-1.0; do
    [ -d "$d" ] && SRC="$d" && break
  done
fi
[ -d "$SRC" ] || { echo "No encuentro los plugins de GStreamer" >&2; exit 1; }

KEEP=(
  # tubería y reproducción
  coreelements typefindfunctions playback app autodetect volume
  audioconvert audioresample audiorate audiomixer interleave
  videoconvertscale videoconvert videoscale videofilter videorate rawparse
  opengl gio pbtypes subparse debugutilsbad
  # salida de sonido
  pulseaudio pipewire alsa
  # contenedores y lectores
  isomp4 matroska ogg wavparse audioparsers id3demux apetag videoparsersbad
  # decodificadores (libav: H.264, AAC, HEVC, AV1…)
  libav mpg123 flac opus vorbis theora vpx dav1d openh264 fdkaac
)
OUT="$ROOT/target/gst-plugins"
rm -rf "$OUT"
mkdir -p "$OUT"
for p in "${KEEP[@]}"; do
  f="$SRC/libgst$p.so"
  [ -e "$f" ] && ln -s "$f" "$OUT/"
done
[ -e "$OUT/libgstplayback.so" ] || { echo "Falta libgstplayback.so en $SRC" >&2; exit 1; }
echo "$OUT"
