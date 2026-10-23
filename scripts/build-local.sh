#!/usr/bin/env bash
# Compila Onyx en modo release y lo instala para uso local:
#   ~/.local/opt/onyx/Onyx.AppImage  (se sobrescribe en cada build)
#   ~/.local/bin/onyx                (enlace para lanzarlo desde la terminal)
#   ~/.local/share/applications/com.onyx.notes.desktop (único lanzador del menú)
# No se instala en ~/Applications: AppImageLauncher vigila esa carpeta y crea
# su propio lanzador duplicado ("Onyx (1)").
# Uso: scripts/build-local.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${ONYX_DEST:-$HOME/.local/opt/onyx}"
APPS="$HOME/.local/share/applications"
cd "$ROOT"

# pnpm puede no estar en el PATH: se usa la versión fijada del proyecto
PNPM=(npx -y pnpm@12.6.0)
command -v pnpm >/dev/null 2>&1 && PNPM=(pnpm)

# linuxdeploy falla al "strip" bibliotecas de distros recientes (Arch/CachyOS)
export NO_STRIP=true
"${PNPM[@]}" -C apps/desktop tauri build --bundles appimage

APPIMAGE="$(ls -t target/release/bundle/appimage/*.AppImage | head -n1)"
mkdir -p "$DEST" "$HOME/.local/bin"
install -m 755 "$APPIMAGE" "$DEST/Onyx.AppImage"
ln -sfn "$DEST/Onyx.AppImage" "$HOME/.local/bin/onyx"

# Restos de instalaciones anteriores (lanzadores duplicados y binario viejo)
rm -f "$APPS/onyx.desktop" "$HOME/.local/bin/onyx.bin"
if [ -f "$HOME/Applications/Onyx.AppImage" ]; then
  rm -f "$HOME/Applications/Onyx.AppImage"
  rm -f "$APPS"/appimagekit_*-Onyx.desktop
  find "$HOME/.local/share/icons" -name 'appimagekit_*_onyx-desktop.*' -delete 2>/dev/null || true
fi

ICON_DIR="$HOME/.local/share/icons/hicolor/128x128/apps"
mkdir -p "$ICON_DIR" "$APPS"
cp apps/desktop/src-tauri/icons/128x128.png "$ICON_DIR/onyx.png"
cat > "$APPS/com.onyx.notes.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Onyx
Comment=Notas local-first: bloques tipo Notion, vault Markdown tipo Obsidian
Exec="$DEST/Onyx.AppImage" %U
Icon=onyx
Categories=Office;TextEditor;
StartupWMClass=onyx-desktop
Terminal=false
DESKTOP
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APPS" || true

echo "Onyx instalado en $DEST/Onyx.AppImage ($(git rev-parse --short HEAD))"
