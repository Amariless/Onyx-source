#!/usr/bin/env bash
# Compila el APK de Android (arm64, el de casi todos los teléfonos actuales),
# firmado con la clave de keystore.properties, y lo deja en dist/Onyx.apk.
# Requisitos (una vez): JDK 17, Android SDK + NDK (ver docs/MOVIL.md).
# Uso: scripts/build-android.sh            → dist/Onyx.apk
#      scripts/build-android.sh --install  → además lo instala por USB (adb)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

export JAVA_HOME="${JAVA_HOME:-$HOME/.local/opt/jdk-17}"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}"
export NDK_HOME="${NDK_HOME:-$(ls -d "$ANDROID_HOME"/ndk/* | sort -V | tail -n1)}"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"

PNPM=(npx -y pnpm@12.6.0)
command -v pnpm >/dev/null 2>&1 && PNPM=(pnpm)

if [ ! -f apps/desktop/src-tauri/gen/android/keystore.properties ]; then
  echo "Falta apps/desktop/src-tauri/gen/android/keystore.properties (firma); ver docs/MOVIL.md" >&2
  exit 1
fi

"${PNPM[@]}" -C apps/desktop tauri android build --apk --target aarch64

mkdir -p dist
APK="$(ls -t apps/desktop/src-tauri/gen/android/app/build/outputs/apk/*/release/*.apk | head -n1)"
cp "$APK" dist/Onyx.apk
echo "APK: $ROOT/dist/Onyx.apk"

if [ "${1:-}" = "--install" ]; then
  adb install -r dist/Onyx.apk
fi
