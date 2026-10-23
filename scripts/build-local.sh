#!/usr/bin/env bash
# Compila Onyx en modo release y lo instala para uso local:
#   ~/Applications/Onyx.AppImage  (se sobrescribe en cada build)
#   ~/.local/share/applications/onyx.desktop (aparece en el menú de apps)
# Uso: scripts/build-local.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${ONYX_DEST:-$HOME/Applications}"
cd "$ROOT"

# pnpm puede no estar en el PATH: se usa la versión fijada del proyecto
PNPM=(npx -y pnpm@12.6.0)
command -v pnpm >/dev/null 2>&1 && PNPM=(pnpm)

# linuxdeploy falla al "strip" bibliotecas de distros recientes (Arch/CachyOS)
export NO_STRIP=true
"${PNPM[@]}" -C apps/desktop tauri build --bundles appimage

APPIMAGE="$(ls -t target/release/bundle/appimage/*.AppImage | head -n1)"
mkdir -p "$DEST"
install -m 755 "$APPIMAGE" "$DEST/Onyx.AppImage"

ICON_DIR="$HOME/.local/share/icons/hicolor/128x128/apps"
mkdir -p "$ICON_DIR" "$HOME/.local/share/applications"
cp apps/desktop/src-tauri/icons/128x128.png "$ICON_DIR/onyx.png"
cat > "$HOME/.local/share/applications/onyx.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Onyx
Comment=Notas local-first: bloques tipo Notion, vault Markdown tipo Obsidian
Exec="$DEST/Onyx.AppImage" %U
Icon=onyx
Categories=Office;TextEditor;
Terminal=false
DESKTOP
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$HOME/.local/share/applications" || true

echo "Onyx instalado en $DEST/Onyx.AppImage ($(git rev-parse --short HEAD))"
