#!/usr/bin/env bash
# Pone tope a la caché de compilación de Rust, que crece sin límite: Cargo
# nunca borra lo que ya no usa (sobre todo la caché incremental de las
# compilaciones de prueba). Lo ejecuta scripts/build-local.sh al terminar;
# también a mano: scripts/limpiar-cache.sh
#
# - quita la caché incremental que lleva más de 3 días sin usarse;
# - en target/*/deps borra las compilaciones viejas (más de 7 días) de un
#   paquete que ya tiene otra más nueva: cada cambio de versión o de opciones
#   deja la anterior ahí para siempre (eran ~5 GB). Si alguna hiciera falta,
#   Cargo la vuelve a compilar;
# - si target/debug pasa de ONYX_DEBUG_MAX_GB (8 por defecto), la borra
#   entera (la próxima compilación de prueba tarda unos minutos más);
# - borra carpetas target/ sueltas fuera de la raíz (una compilación lanzada
#   desde dentro de un paquete).
# No toca la build vigente de target/release (la de build-local.sh) ni node_modules.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEBUG="$ROOT/target/debug"
MAX_GB="${ONYX_DEBUG_MAX_GB:-8}"

size_gb() { du -s --block-size=1G "$1" 2>/dev/null | cut -f1; }

before="$(size_gb "$ROOT/target" || echo 0)"

# otra compilación en marcha (p. ej. el APK a la vez que el escritorio): no
# se toca nada, o le borraríamos lo que está usando
if pgrep -x cargo >/dev/null 2>&1 || pgrep -x rustc >/dev/null 2>&1; then
  echo "Hay otra compilación de Rust en marcha: la limpieza de caché se salta esta vez"
  exit 0
fi

if [ -d "$DEBUG/incremental" ]; then
  find "$DEBUG/incremental" -mindepth 1 -maxdepth 1 -type d -mtime +3 -exec rm -rf {} +
fi
# compilaciones superadas (nombre-<hash>.ext con otra igual más nueva)
if command -v python3 >/dev/null; then
  python3 - "$ROOT"/target/*/deps "$ROOT"/target/*/*/deps <<'PY'
import os, re, sys, time
WEEK = 7 * 86400
now = time.time()
for deps in sys.argv[1:]:
    if not os.path.isdir(deps):
        continue
    groups = {}
    for name in os.listdir(deps):
        m = re.match(r'^(.+)-[0-9a-f]{16}(\..*)?$', name)
        path = os.path.join(deps, name)
        if not m or not os.path.isfile(path):
            continue
        groups.setdefault((m.group(1), m.group(2) or ''), []).append((os.path.getmtime(path), path))
    for files in groups.values():
        newest = max(t for t, _ in files)
        for t, path in files:
            # más de una semana y al menos un día más vieja que la última
            if now - t > WEEK and newest - t > 86400:
                os.remove(path)
PY
fi
# restos del staticlib que ya no se compila
rm -f "$ROOT"/target/*/deps/libonyx_desktop_lib.a "$ROOT"/target/*/*/deps/libonyx_desktop_lib.a "$ROOT"/target/*/libonyx_desktop_lib.a "$ROOT"/target/*/*/libonyx_desktop_lib.a

if [ -d "$DEBUG" ] && [ "$(size_gb "$DEBUG")" -gt "$MAX_GB" ]; then
  echo "target/debug pasa de ${MAX_GB} GB: se borra (se rehace al compilar)"
  rm -rf "$DEBUG"
fi
for stray in "$ROOT"/apps/*/src-tauri/target "$ROOT"/crates/*/target; do
  [ -d "$stray" ] && rm -rf "$stray"
done

after="$(size_gb "$ROOT/target" || echo 0)"
echo "Caché de compilación: ${before} GB → ${after} GB"
