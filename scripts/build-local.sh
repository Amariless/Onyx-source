#!/usr/bin/env bash
# Compila Onyx en modo release y lo instala para uso local, con un único
# lanzador en el menú que siempre apunta a la última build:
#   - con AppImageLauncher: ~/Applications/Onyx_<digest>.AppImage integrada
#     (se desintegra y borra la anterior en cada build);
#   - sin él: ~/.local/opt/onyx/Onyx.AppImage + com.onyx.notes.desktop.
#   ~/.local/bin/onyx enlaza a la instalada (para lanzarla desde la terminal).
# Uso: scripts/build-local.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${ONYX_DEST:-$HOME/.local/opt/onyx}"
APPS="$HOME/.local/share/applications"
APPS_DIR="$HOME/Applications"   # carpeta de integración de AppImageLauncher
cd "$ROOT"

# pnpm puede no estar en el PATH: se usa la versión fijada del proyecto
PNPM=(npx -y pnpm@12.6.0)
command -v pnpm >/dev/null 2>&1 && PNPM=(pnpm)

# linuxdeploy falla al "strip" bibliotecas de distros recientes (Arch/CachyOS)
export NO_STRIP=true
"${PNPM[@]}" -C apps/desktop tauri build --bundles appimage

APPIMAGE="$(ls -t target/release/bundle/appimage/*.AppImage | head -n1)"

if command -v ail-cli >/dev/null 2>&1; then
  # Hay AppImageLauncher: la build se integra con él (un solo lanzador, sin el
  # diálogo de "¿integrar?"). Primero se desintegra y borra la versión anterior.
  for old in "$APPS_DIR"/Onyx*.AppImage; do
    [ -e "$old" ] || continue
    ail-cli unintegrate "$old" >/dev/null 2>&1 || true
    rm -f "$old"
  done
  mkdir -p "$APPS_DIR"
  # Copia completa fuera de la carpeta vigilada y luego mv atómico
  mkdir -p "$HOME/.cache"
  TMP="$(mktemp "$HOME/.cache/onyx-XXXXXX.AppImage")"
  install -m 755 "$APPIMAGE" "$TMP"
  mv -f "$TMP" "$APPS_DIR/Onyx.AppImage"
  # ail-cli la renombra a Onyx_<digest>.AppImage y crea el lanzador
  ail-cli integrate "$APPS_DIR/Onyx.AppImage" >/dev/null
  INSTALLED="$(ls -t "$APPS_DIR"/Onyx*.AppImage | head -n1)"
  rm -f "$APPS/com.onyx.notes.desktop"
  rm -f "$DEST/Onyx.AppImage"; rmdir "$DEST" 2>/dev/null || true
else
  # Sin AppImageLauncher: lanzador propio apuntando a ~/.local/opt/onyx
  mkdir -p "$DEST"
  install -m 755 "$APPIMAGE" "$DEST/Onyx.AppImage"
  INSTALLED="$DEST/Onyx.AppImage"
  ICON_DIR="$HOME/.local/share/icons/hicolor/128x128/apps"
  mkdir -p "$ICON_DIR" "$APPS"
  cp apps/desktop/src-tauri/icons/128x128.png "$ICON_DIR/onyx.png"
  cat > "$APPS/com.onyx.notes.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Onyx
Comment=Notas local-first: bloques tipo Notion, vault Markdown tipo Obsidian
Exec="$INSTALLED" %U
Icon=onyx
Categories=Office;TextEditor;
StartupWMClass=onyx-desktop
Terminal=false
DESKTOP
fi

mkdir -p "$HOME/.local/bin"
ln -sfn "$INSTALLED" "$HOME/.local/bin/onyx"
# Restos de instalaciones anteriores
rm -f "$APPS/onyx.desktop" "$HOME/.local/bin/onyx.bin"
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APPS" || true

echo "Onyx instalado en $INSTALLED ($(git rev-parse --short HEAD))"
