#!/usr/bin/env bash
# Compila Onyx en modo release y lo instala para uso local, con un único
# lanzador en el menú que siempre apunta a la última build:
#   ~/Documentos/Programas/Onyx/Onyx.AppImage (+ icon.png), como el resto de
#   programas propios, y ~/.local/share/applications/com.onyx.notes.desktop.
#   ~/.local/bin/onyx la lanza desde la terminal.
# Las instalaciones antiguas (~/Applications con AppImageLauncher,
# ~/.local/opt/onyx) se quitan.
# Uso: scripts/build-local.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${ONYX_DEST:-$HOME/Documentos/Programas/Onyx}"
APPS="$HOME/.local/share/applications"
OLD_AIL_DIR="$HOME/Applications"   # instalaciones antiguas con AppImageLauncher
OLD_DEST="$HOME/.local/opt/onyx"
cd "$ROOT"

# pnpm puede no estar en el PATH: se usa la versión fijada del proyecto
PNPM=(npx -y pnpm@12.6.0)
command -v pnpm >/dev/null 2>&1 && PNPM=(pnpm)

# linuxdeploy falla al "strip" bibliotecas de distros recientes (Arch/CachyOS)
export NO_STRIP=true

# El plugin de GStreamer (audio y vídeo dentro del AppImage) necesita
# patchelf; si el sistema no lo tiene, se usa el que trae linuxdeploy
if ! command -v patchelf >/dev/null 2>&1; then
  TOOLS="$ROOT/target/tools"
  LD_APPIMAGE="$(ls "$HOME"/.cache/tauri/linuxdeploy-x86_64.AppImage 2>/dev/null | head -n1)"
  if [ ! -x "$TOOLS/patchelf" ] && [ -n "$LD_APPIMAGE" ]; then
    mkdir -p "$TOOLS"
    (cd "$TOOLS" && "$LD_APPIMAGE" --appimage-extract usr/bin/patchelf >/dev/null 2>&1 \
      && mv squashfs-root/usr/bin/patchelf . && rm -rf squashfs-root)
  fi
  export PATH="$TOOLS:$PATH"
fi
# solo los plugins de GStreamer que hacen falta (ver gst-plugins.sh)
GSTREAMER_PLUGINS_DIR="$(scripts/gst-plugins.sh)"
export GSTREAMER_PLUGINS_DIR
# la carpeta del AppImage anterior no debe colar plugins que ya no van
rm -rf target/release/bundle/appimage/Onyx.AppDir
"${PNPM[@]}" -C apps/desktop tauri build --bundles appimage

APPIMAGE="$(ls -t target/release/bundle/appimage/*.AppImage | head -n1)"
scripts/check-appimage.sh "$APPIMAGE"

# Restos de instalaciones anteriores (AppImageLauncher, ~/.local/opt)
for old in "$OLD_AIL_DIR"/Onyx*.AppImage; do
  [ -e "$old" ] || continue
  command -v ail-cli >/dev/null 2>&1 && ail-cli unintegrate "$old" >/dev/null 2>&1 || true
  rm -f "$old"
done
rm -f "$OLD_DEST/Onyx.AppImage"; rmdir "$OLD_DEST" 2>/dev/null || true

# Copia completa a un temporal y luego mv atómico (la app puede estar abierta)
mkdir -p "$DEST" "$APPS"
TMP="$(mktemp "$DEST/.Onyx-XXXXXX.AppImage")"
install -m 755 "$APPIMAGE" "$TMP"
mv -f "$TMP" "$DEST/Onyx.AppImage"
INSTALLED="$DEST/Onyx.AppImage"
cp apps/desktop/src-tauri/icons/128x128.png "$DEST/icon.png"
# el icono va al tema por nombre y el lanzador por PATH: así la entrada del
# menú no lleva la ruta de la carpeta personal (con el nombre de usuario, que
# hacía que el buscador de apps la encontrara al escribir ese nombre)
ICONS="$HOME/.local/share/icons/hicolor/128x128/apps"
mkdir -p "$ICONS"
cp apps/desktop/src-tauri/icons/128x128.png "$ICONS/com.onyx.notes.png"
# MimeType: Onyx sale en «Abrir con» de los .md, sin hacerse el predeterminado
# (eso lo decide quien usa el equipo; aquí no se toca mimeapps.list)
# APPIMAGELAUNCHER_DISABLE: AppImageLauncher no pregunta si «integrarla»
# (la movería a ~/Applications)
cat > "$APPS/com.onyx.notes.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Onyx
Comment=Notas y páginas en archivos Markdown, siempre tuyas
Comment[en]=Notes and pages kept as Markdown files you own
Keywords=notas;páginas;markdown;wiki;notes;pages;
Exec=onyx %F
Icon=com.onyx.notes
Categories=Office;TextEditor;
StartupWMClass=com.onyx.notes
Terminal=false
MimeType=text/markdown;
DESKTOP

mkdir -p "$HOME/.local/bin"
rm -f "$HOME/.local/bin/onyx"
cat > "$HOME/.local/bin/onyx" <<LAUNCHER
#!/bin/sh
APPIMAGELAUNCHER_DISABLE=1 exec "$INSTALLED" "\$@"
LAUNCHER
chmod 755 "$HOME/.local/bin/onyx"
# Restos de instalaciones anteriores
rm -f "$APPS/onyx.desktop" "$HOME/.local/bin/onyx.bin" "$ICONS/onyx.png"
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APPS" || true

echo "Onyx instalado en $INSTALLED ($(git rev-parse --short HEAD))"

# la caché de compilación de prueba, con tope (crecía hasta decenas de GB)
"$ROOT/scripts/limpiar-cache.sh"
