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

# sin rutas de esta máquina dentro de la biblioteca: los mensajes de pánico
# llevan la ruta de cada archivo fuente (~/.cargo/registry/…) y el OpenSSL que
# va dentro guarda su carpeta de instalación y la línea del compilador (con la
# del NDK). Por eso se compila fuera de la carpeta personal (/var/tmp, en disco)
# con el NDK enlazado allí, y lo demás se reescribe con --remap-path-prefix.
BUILD_DIR="${ONYX_ANDROID_BUILD_DIR:-/var/tmp/onyx-android}"
mkdir -p "$BUILD_DIR"
ln -sfn "$NDK_HOME" "$BUILD_DIR/ndk"
export NDK_HOME="$BUILD_DIR/ndk" CARGO_TARGET_DIR="$BUILD_DIR/target"
export RUSTFLAGS="${RUSTFLAGS:-} --remap-path-prefix=$HOME=/build"
"${PNPM[@]}" -C apps/desktop tauri android build --apk --target aarch64

APK="$(ls -t apps/desktop/src-tauri/gen/android/app/build/outputs/apk/*/release/*.apk | head -n1)"

# Comprobación: la biblioteca nativa no puede necesitar nada que Android no
# tenga en la versión mínima (minSdk). Si falta un símbolo, Android la rechaza
# y la app se cierra nada más abrirla (pasó con la libc++ de UnRAR).
MIN_SDK="$(grep -oP 'minSdk = \K[0-9]+' apps/desktop/src-tauri/gen/android/app/build.gradle.kts)"
LLVM="$NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64"
SYSLIB="$LLVM/sysroot/usr/lib/aarch64-linux-android/$MIN_SDK"
CHECK="$(mktemp -d)"
unzip -q -o "$APK" 'lib/arm64-v8a/*.so' -d "$CHECK"
for lib in "$SYSLIB"/lib{c,m,dl,log,android,z}.so; do
  "$LLVM/bin/llvm-nm" -D --defined-only "$lib" | awk '{print $3}'
done | sed 's/@.*//' | sort -u >"$CHECK/system.txt"
"$LLVM/bin/llvm-nm" -D --undefined-only "$CHECK"/lib/arm64-v8a/*.so | awk '$1 == "U" {print $2}' | sed 's/@.*//' | sort -u >"$CHECK/needed.txt"
for so in "$CHECK"/lib/arm64-v8a/*.so; do
  "$LLVM/bin/llvm-nm" -D --defined-only "$so" | awk '{print $3}'
done | sed 's/@.*//' | sort -u >"$CHECK/bundled.txt"
MISSING="$(comm -23 "$CHECK/needed.txt" "$CHECK/system.txt" | comm -23 - "$CHECK/bundled.txt")"
rm -rf "$CHECK"
if [ -n "$MISSING" ]; then
  echo "El APK no arrancaría en Android $MIN_SDK+: faltan estos símbolos nativos:" >&2
  echo "$MISSING" | head -20 >&2
  exit 1
fi

mkdir -p dist
cp "$APK" dist/Onyx.apk
echo "APK: $ROOT/dist/Onyx.apk"

if [ "${1:-}" = "--install" ]; then
  adb install -r dist/Onyx.apk
fi
