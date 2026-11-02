#!/usr/bin/env bash
# Pone tope a la caché de compilación de Rust, que crece sin límite: Cargo
# nunca borra lo que ya no usa (sobre todo la caché incremental de las
# compilaciones de prueba). Lo ejecuta scripts/build-local.sh al terminar;
# también a mano: scripts/limpiar-cache.sh
#
# - quita la caché incremental que lleva más de 3 días sin usarse;
# - si target/debug pasa de ONYX_DEBUG_MAX_GB (12 por defecto), la borra
#   entera (la próxima compilación de prueba tarda unos minutos más);
# - borra carpetas target/ sueltas fuera de la raíz (una compilación lanzada
#   desde dentro de un paquete).
# No toca target/release (la build de build-local.sh), Android ni node_modules.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEBUG="$ROOT/target/debug"
MAX_GB="${ONYX_DEBUG_MAX_GB:-12}"

size_gb() { du -s --block-size=1G "$1" 2>/dev/null | cut -f1; }

before="$(size_gb "$ROOT/target" || echo 0)"

if [ -d "$DEBUG/incremental" ]; then
  find "$DEBUG/incremental" -mindepth 1 -maxdepth 1 -type d -mtime +3 -exec rm -rf {} +
fi
if [ -d "$DEBUG" ] && [ "$(size_gb "$DEBUG")" -gt "$MAX_GB" ]; then
  echo "target/debug pasa de ${MAX_GB} GB: se borra (se rehace al compilar)"
  rm -rf "$DEBUG"
fi
for stray in "$ROOT"/apps/*/src-tauri/target "$ROOT"/crates/*/target; do
  [ -d "$stray" ] && rm -rf "$stray"
done

after="$(size_gb "$ROOT/target" || echo 0)"
echo "Caché de compilación: ${before} GB → ${after} GB"
