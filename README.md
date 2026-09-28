# Onyx

App de notas **local-first**: el editor de bloques WYSIWYG de Notion + el vault
Markdown en texto plano de Obsidian. Tus notas son siempre archivos `.md` tuyos.

> Estado: **fase 0 (fundaciones)** del [plan maestro](docs/DECISIONES.md).

## Características de esta fase

- Vault local de notas `.md` (elegir carpeta, listar, crear, leer, guardar)
- Editor WYSIWYG: **nunca se ve la sintaxis** (`#`, `**`…); los atajos markdown
  transforman al escribir y desaparecen
- Autoguardado con debounce y escritura atómica en disco
- Watcher: los cambios externos en el vault se recargan solos
- Bloques extendidos ` ```onyx ` (JSON) ya hacen round-trip sin pérdida
- Interfaz ES/EN, tema claro/oscuro con tokens `--onyx-*`
- Tests Rust + TS, CI en Linux y Windows

## Desarrollo

Requisitos: Node ≥ 20, pnpm ≥ 10, Rust stable, y en Linux `webkit2gtk-4.1`.

```bash
pnpm install            # dependencias JS
cargo test --workspace  # tests Rust (además exporta los tipos TS compartidos)
pnpm test               # tests TS (vitest)
pnpm dev                # app de escritorio en desarrollo (tauri dev)
pnpm build              # binarios: AppImage/deb y NSIS/MSI
pnpm check              # todo: tests + fmt + clippy
```

## Estructura

```
apps/desktop    App Tauri 2 (Linux/Windows): shell + UI React
apps/mobile     Shell móvil (fase 7, mismo núcleo)
packages/ui*    (futuro) interfaz compartida escritorio/móvil
packages/format Markdown ↔ documento de bloques (round-trip testeado)
packages/i18n   Diccionarios ES/EN tipados
crates/onyx-core  Vault: fs, frontmatter, watcher
themes/         Temas por defecto (sistema de capas)
```

## Decisiones

Las decisiones de arquitectura y el plan por fases viven en
[`docs/DECISIONES.md`](docs/DECISIONES.md).
