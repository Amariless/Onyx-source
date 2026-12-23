#!/usr/bin/env bash
# Comprueba que un AppImage de Onyx no lleve bibliotecas que deben venir del
# sistema. libwayland-client empaquetada no casa con el compositor del equipo
# y la ventana se queda en negro (les pasó a Sonora y Atelier).
# Uso: scripts/check-appimage.sh Onyx.AppImage
set -euo pipefail
APPIMAGE="$(realpath "$1")"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
(cd "$TMP" && "$APPIMAGE" --appimage-extract >/dev/null 2>&1)
FORBIDDEN=(libwayland-client.so)
bad=0
for lib in "${FORBIDDEN[@]}"; do
  found="$(find "$TMP/squashfs-root" -name "$lib*" -printf '%P\n' | head -n3)"
  if [ -n "$found" ]; then
    echo "El AppImage lleva $lib (debe venir del sistema):" >&2
    echo "$found" >&2
    bad=1
  fi
done
# sin los plugins de GStreamer no se reproduce ningún audio ni vídeo
if [ -z "$(find "$TMP/squashfs-root/usr/lib" -path '*gstreamer-1.0*' -name 'libgstplayback.so' | head -n1)" ]; then
  echo "El AppImage no trae los plugins de GStreamer (sin audio ni vídeo)" >&2
  bad=1
fi
[ "$bad" = 0 ] && echo "AppImage revisado: sin bibliotecas que choquen con el sistema"
exit "$bad"
