# Onyx móvil (fase 7)

Shell móvil de Onyx. Comparte ~90% del código con escritorio:

- `packages/ui` — interfaz React (adaptaciones táctil cuando llegue el momento)
- `packages/format` — Markdown ↔ documento de bloques
- `crates/*` — núcleo Rust (vault, git-sync, búsqueda)

Se generará con `pnpm tauri android init` / `pnpm tauri ios init` sobre este
mismo monorepo cuando arranque la fase 7 del plan (ver `docs/DECISIONES.md`).
