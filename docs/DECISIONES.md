# Decisiones de Onyx

Resumen ejecutivo de las decisiones cerradas con el usuario (2026-09-28).
El plan completo por fases está en la conversación de origen; este documento
recoge lo que condiciona el código de este repositorio.

## Fundacionales

1. **Stack**: Tauri 2 + React + TypeScript (UI) + Rust (núcleo). Objetivo:
   binarios nativos pequeños para Linux (AppImage/deb) y Windows (NSIS/MSI).
2. **Vault en texto plano**: carpeta de archivos `.md`; los bloques que Markdown
   no expresa van como bloques vallados ` ```onyx ` con JSON (degradación
   elegante en otras apps). Índice/SQLite solo como caché, nunca como fuente.
3. **WYSIWYG total (requisito irrenunciable)**: el usuario jamás ve la sintaxis.
   El markup (`#`, `**`, `[[wikilinks]]`…) es metadato invisible que afecta al
   render. Atajos markdown al teclear: sí; sintaxis visible: nunca. Aplica a todo.
4. **i18n ES/EN desde el primer commit**, incluidos nombres de bloques.
5. **Traductor de procedencia**: detectar vaults de Obsidian / exports de Notion
   / Markdown plano y traducirlos a la representación Onyx al abrirlos (fase 3).
6. **Sync = Git/GitHub integrado** (fase 5): OAuth Device Flow, credenciales en
   el llavero del SO, botón Sync, autocommit y resolvedor visual de conflictos
   **a nivel de bloque**. Motor git embebido (git2). Hasta entonces, cualquier
   sync de carpetas (Syncthing/git) funciona tal cual.
7. **Temas por capas**: `variables.css` (tokens `--onyx-*`) → `theme.css`
   (CSS libre: formas, animaciones) → `theme.json` (layout). Solo CSS, sin JS.
8. **Móvil = mismo programa** (fase 7): monorepo, shells desktop/móvil, núcleo
   compartido. Todo lo nuevo debe compilar y diseñarse pensando en móvil.
9. **Bloque partitura nativo** (abcjs, notación ABC con reproducción) en v1.0.
10. **Compatibilidad Obsidian**: CSS/snippets en 1.0; capa para plugins JS
    ("Modo Obsidian", shim del módulo `obsidian`) en 2.x, cobertura máxima
    posible asumiendo que será parcial.
11. **IA (v2)**: conectable, Ollama local y/o API en nube (preferencia abierta).
12. **Adjuntos (assets)**: drop/pegar → carpetas internas por tipo bajo
    `_onyx/assets/` (ocultas en la app); dedup por hash blake3; **F2 renombra
    en contexto** reescribiendo todas las referencias del vault atómicamente;
    biblioteca con búsqueda/previews y arrastrar-como-referencia (fase 1–2).

## Peticiones de UI del usuario (2026-10-02)

| Petición | Fase |
|---|---|
| Desactivar el menú contextual nativo del webview (clic derecho) | pulido fase 1 |
| Título de la nota arriba: placeholder "Sin título" (según idioma) que se sobreescribe al escribir; aviso si otra nota tiene el mismo nombre | fase 2 |
| Clic derecho en archivo del explorador: menú propio (borrar, renombrar, iconos, colores) | fase 2 |
| Menú de configuración: idioma, apariencia, etc. | fase 2 |
| Barra de título custom | fase 2 |
| Categorías de archivos con flecha para contraer | fase 2 |
| Circulito de "sin guardar" por nota + confirmación al cerrar (fuera el "guardado N notas") | fase 2 |
| Páginas dentro de páginas (subpáginas tipo Notion) | fase 3 |

## Fases

| # | Fase |
|---|------|
| 0 | Fundaciones: monorepo, Tauri 2, CI dual, vault, watcher, i18n ← **actual** |
| 1 | Editor WYSIWYG MVP (bloques, slash, cajas) + adjuntos básicos (drop/dedup/F2) |
| 2 | Núcleo conocimiento: backlinks, etiquetas, búsqueda, diario + biblioteca |
| 3 | Cajas personalizadas + temas capa 1 + traductor Obsidian↔Onyx + CSS Obsidian |
| 4 | Databases tipo Notion |
| 5 | Git/GitHub integrado + resolvedor de conflictos a nivel de bloque |
| 6 | Pulido → 1.0 (grafo, import/export, instaladores, auto-update) |
| 7 | Móvil + Modo Obsidian + API de plugins + IA |

## Reglas del repositorio

- El IPC va tipado: los tipos compartidos se exportan con ts-rs
  (`cargo test --workspace` regenera `packages/format/src/generated/`).
- Cambios que toquen Rust: `cargo test --workspace` + `cargo clippy` en verde.
- Cambios que toquen formato/i18n: `pnpm test` en verde (el round-trip del
  formato es la propiedad más valiosa del proyecto: no se rompe jamás).
- Todo se desarrolla móvil-ready: sin dependencias solo-escritorio.
