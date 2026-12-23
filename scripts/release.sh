#!/usr/bin/env bash
# Publica una versión de Onyx en el repositorio público de builds
# (Amariless/Onyx): Windows, Linux y Android, más el `latest.json`
# del actualizador del escritorio.
#
#   1. Etiqueta la versión de tauri.conf.json (vX.Y.Z) y la sube: GitHub
#      Actions compila Windows y Linux (workflow «Release»).
#   2. Mientras tanto compila el APK de Android aquí (scripts/build-android.sh).
#   3. Descarga lo compilado, lo firma en local para el actualizador (la clave
#      ~/.tauri/onyx-updater.key nunca sube a GitHub) y escribe latest.json.
#   4. Crea la release pública con todo.
#
# Uso: scripts/release.sh ["notas"]  (sin notas: docs/release-notes/<versión>.md)
# Requisitos: gh (con sesión), la clave del actualizador y lo de Android.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
PUBLIC="Amariless/Onyx"
KEY="${TAURI_SIGNING_KEY_FILE:-$HOME/.tauri/onyx-updater.key}"
NOTES="${1:-}"
PNPM=(npx -y pnpm@12.6.0)
command -v pnpm >/dev/null 2>&1 && PNPM=(pnpm)

VERSION="$(node -p "require('./apps/desktop/src-tauri/tauri.conf.json').version")"
TAG="v$VERSION"
# notas por defecto: docs/release-notes/<versión>.md (en inglés, para usuarios)
if [ -z "$NOTES" ] && [ -f "docs/release-notes/$VERSION.md" ]; then
  NOTES="$(cat "docs/release-notes/$VERSION.md")"
fi
OUT="$ROOT/dist/release/$TAG"
echo "== Onyx $TAG"

# avisos de licencia al día (si cambian, quedan sin commitear y se para aquí)
node scripts/licenses.mjs >/dev/null
if [ -n "$(git status --porcelain)" ]; then
  echo "Hay cambios sin commitear: commitea antes de publicar." >&2
  exit 1
fi
if gh release view "$TAG" --repo "$PUBLIC" >/dev/null 2>&1; then
  echo "La versión $TAG ya está publicada en $PUBLIC (sube la versión en tauri.conf.json)." >&2
  exit 1
fi

# 1. etiqueta → compilación de Windows y Linux en GitHub Actions
git push origin HEAD
if ! git rev-parse "$TAG" >/dev/null 2>&1; then git tag -a "$TAG" -m "Onyx $TAG"; fi
git push origin "$TAG"
sleep 8
RUN_ID="$(gh run list --workflow release.yml --branch "$TAG" --limit 1 --json databaseId -q '.[0].databaseId')"
echo "== Compilación en GitHub: run $RUN_ID"

# 2. Android aquí, en paralelo
scripts/build-android.sh

# 3. lo de GitHub, firmado aquí
gh run watch "$RUN_ID" --exit-status
rm -rf "$OUT" && mkdir -p "$OUT"
gh run download "$RUN_ID" --dir "$OUT/ci"
APPIMAGE_SRC="$(find "$OUT/ci" -name '*.AppImage' | head -n1)"
SETUP_SRC="$(find "$OUT/ci" -name '*-setup.exe' | head -n1)"
APPIMAGE="$OUT/Onyx_${VERSION}_amd64.AppImage"
SETUP="$OUT/Onyx_${VERSION}_x64-setup.exe"
APK="$OUT/Onyx_${VERSION}_android-arm64.apk"
cp "$APPIMAGE_SRC" "$APPIMAGE"
"$ROOT/scripts/check-appimage.sh" "$APPIMAGE"
cp "$SETUP_SRC" "$SETUP"
cp dist/Onyx.apk "$APK"
DEB="$OUT/Onyx_${VERSION}_amd64.deb"
RPM="$OUT/Onyx-${VERSION}-1.x86_64.rpm"
cp "$(find "$OUT/ci" -name '*.deb' | head -n1)" "$DEB"
cp "$(find "$OUT/ci" -name '*.rpm' | head -n1)" "$RPM"
chmod +x "$APPIMAGE"

export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}"
for f in "$APPIMAGE" "$SETUP"; do
  "${PNPM[@]}" -C apps/desktop tauri signer sign -f "$KEY" "$f" >/dev/null
done

BASE="https://github.com/$PUBLIC/releases/download/$TAG"
node - "$OUT" "$VERSION" "$BASE" "$NOTES" <<'JS'
const fs = require('fs')
const path = require('path')
const [out, version, base, notes] = process.argv.slice(2)
const sig = (f) => fs.readFileSync(path.join(out, `${f}.sig`), 'utf8').trim()
const appimage = `Onyx_${version}_amd64.AppImage`
const setup = `Onyx_${version}_x64-setup.exe`
const latest = {
  version,
  notes: notes || `Onyx ${version}`,
  pub_date: new Date().toISOString(),
  platforms: {
    'linux-x86_64': { signature: sig(appimage), url: `${base}/${appimage}` },
    'windows-x86_64': { signature: sig(setup), url: `${base}/${setup}` },
  },
}
fs.writeFileSync(path.join(out, 'latest.json'), JSON.stringify(latest, null, 2))
JS

# 4. release pública
BODY="${NOTES:-Onyx $VERSION}

**Downloads**
- Windows: \`Onyx_${VERSION}_x64-setup.exe\`
- Ubuntu, Debian, Linux Mint: \`Onyx_${VERSION}_amd64.deb\`
- Fedora, openSUSE: \`Onyx-${VERSION}-1.x86_64.rpm\` (on openSUSE: \`sudo zypper install --allow-unsigned-rpm ./Onyx-${VERSION}-1.x86_64.rpm\`)
- Any other Linux: \`Onyx_${VERSION}_amd64.AppImage\` (make it executable first)
- Android 8.0+: \`Onyx_${VERSION}_android-arm64.apk\`

Installed desktop versions update themselves. On Android, the app downloads the update and you only need to accept the install.

Source code: [Amariless/Onyx-source](https://github.com/Amariless/Onyx-source)"
(cd "$OUT" && sha256sum ./*.exe ./*.AppImage ./*.deb ./*.rpm ./*.apk | sed 's#\./##' > SHA256SUMS)
# ONYX_DRAFT=1: se queda en borrador, para probarla antes
gh release create "$TAG" ${ONYX_DRAFT:+--draft} --repo "$PUBLIC" --title "Onyx $VERSION" --notes "$BODY" \
  "$SETUP" "$APPIMAGE" "$DEB" "$RPM" "$APK" "$OUT/SHA256SUMS" "$OUT/latest.json" "$SETUP.sig" "$APPIMAGE.sig"
echo "== Publicado: https://github.com/$PUBLIC/releases/tag/$TAG"
