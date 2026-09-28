# Onyx — Plan maestro de implementación

## 1. Qué es
App de notas de escritorio (Linux + Windows, móvil después) que fusiona el editor de bloques WYSIWYG de Notion con el almacenamiento local tipo Obsidian (vault de Markdown en texto plano), más formato propio extendido, traductor de archivos externos, gestor de adjuntos con deduplicación, sync nativa vía GitHub y sistema de temas avanzado.

## 2. Decisiones cerradas
1. **Stack**: Tauri 2 + React + TypeScript (UI) + Rust (núcleo). Binarios nativos ~15 MB: AppImage/.deb (Linux) y NSIS/MSI (Windows).
2. **Editor**: TipTap (ProseMirror), **WYSIWYG total estilo Notion** — requisito irrenunciable: nunca se ve sintaxis (`#`, `**`, ``` ``` ```) en el editor; el markup es metadato invisible que afecta al render. Los atajos markdown al teclear sí transforman (`# ` → título). Wikilinks/etiquetas como chips, frontmatter como panel de propiedades. Vista fuente solo opcional en ajustes, jamás por defecto. Aplica a TODO.
3. **Almacenamiento**: carpeta vault de archivos `.md`; bloques no exprimibles en Markdown van como bloques vallados `​```onyx` con JSON (degradación elegante en otras apps). Índice SQLite FTS5 en datos de la app, nunca junto a las notas.
4. **Traductor de procedencia**: detecta archivos/vaults de Obsidian, exports de Notion y Markdown plano, y los traduce a la representación Onyx al abrirlos.
5. **i18n ES/EN desde el primer commit**, incluidos nombres y descripciones de bloques (slash menu), paleta y settings.
6. **Sync = Git/GitHub integrado en la app**: OAuth Device Flow (+PAT opcional), credenciales en el llavero del SO, botón Sync (pull→merge→push), autocommit configurable, clone al configurar equipo nuevo, y **resolvedor visual de conflictos a nivel de bloque** (cambios en bloques distintos se fusionan solos; conflicto real → panel lado a lado con quedarme la mía/suya/ambas/editar). Motor git embebido (git2), no requiere git instalado. Repo privado recomendado.
7. **Temas avanzados por capas**: paquete de tema = `theme.json` (layout: mover paneles, densidad, pestañas) + `variables.css` (tokens) + `theme.css` (CSS libre: formas de cajas, animaciones) + `fonts/`. Solo CSS, sin JS (un tema nunca puede ser malware). API de theming estable y versionada. Editor visual de temas + gestor con preview en vivo.
8. **Móvil = mismo programa**: monorepo con `apps/desktop` y `apps/mobile` (Tauri 2 soporta iOS/Android); comparten packages/ui, packages/format y los crates Rust (~90% del código). Nace móvil-ready: responsive, sin dependencias solo-desktop, core Rust async. App móvil en fase 7 con el mismo git-sync.
9. **Bloque Partitura nativo**: notación ABC renderizada visualmente con reproducción (abcjs) — cubre el plugin de Obsidian que usabas. Con los bloques especiales (Mermaid, KaTeX) en v1.0.
10. **Compatibilidad Obsidian**: CSS themes/snippets cargables en v1.0; plugins JS ("Modo Obsidian" vía shim del módulo `obsidian`) en v2.x, apuntando a la máxima cobertura posible.
11. **IA (v2)**: conectable — Ollama local y/o API en nube (preferencia por definir; no bloquea).
12. Nombre de trabajo **Onyx**; licencia/open-source por decidir (sin impacto).

13. **Gestor de adjuntos (assets) interno y desduplicado**:
    - Arrastrar/soltar o pegar (incluso capturas de portapapeles) directamente donde va el archivo; la app lo archiva sola en **carpetas internas por tipo**: `_onyx/assets/{images,audio,video,docs,otros}/`. Ocultas del explorador de notas de la app (como pide: no carpetas explícitas estilo Obsidian), pero legibles en disco y con rutas relativas estándar en el Markdown → vault portable.
    - **Deduplicación por hash de contenido (blake3)**: mismo archivo soltado dos veces → se inserta referencia al existente; jamás se guarda una segunda copia.
    - **Renombrado en contexto**: clic en el archivo dentro del editor → F2 (o clic derecho → Renombrar) cambia nombre de archivo y **reescribe todas las referencias del vault** atómicamente desde el núcleo Rust. Auto-nombres: original + hash corto; capturas con fecha; colisión → sufijo.
    - **Biblioteca de archivos**: panel con búsqueda, filtros por tipo, miniaturas, "usado en N notas", y arrastrar-a-cualquier-nota inserta la referencia al mismo archivo. Borrado consciente: avisa si está en uso y ofrece quitar referencias.
    - **Previsualizadores**: imágenes (miniatura + lightbox), audio/vídeo (reproductor integrado), **PDF (visor propio con pdf.js)**, Word (tarjeta elegante + acción "importar como nota" vía mammoth, docx→Markdown).
    - El git-sync de la fase 5 incluye los assets; git-LFS opcional para medios pesados (v2).

## 3. Estructura del monorepo
```
onyx/
├── apps/
│   ├── desktop/        # shell Tauri 2 Linux/Windows (src-tauri)
│   └── mobile/         # shell Tauri 2 iOS/Android (fase 7)
├── packages/
│   ├── ui/             # React: editor, paneles, temas, biblioteca (compartido)
│   ├── format/         # Markdown ↔ documento de bloques (TS, round-trip testeado)
│   └── i18n/           # ES/EN
├── crates/
│   ├── onyx-core/      # vault: fs, watcher (notify), frontmatter
│   ├── onyx-assets/    # ingest + hash dedup, rename atómico con reescritura de refs, índice
│   ├── onyx-git/       # git2: auth, sync, merge a nivel de bloque
│   ├── onyx-search/    # índice SQLite FTS5
│   └── onyx-compat/    # detector/traductor Obsidian↔Onyx
├── themes/             # temas por defecto
└── .github/workflows/  # CI matrix ubuntu+windows desde el commit 1
```
IPC tipada con ts-rs (ceros `any`). Testing: Vitest + Testing Library, casos dorados del traductor, `cargo test`, E2E Playwright. Trunk-based, conventional commits, release-please, canales estable/nightly.

## 4. Funciones por versión (resumen)
- **MVP (alpha)**: bloques básicos (párrafo, H1–H6, cita, divisor, listas, TODO, plegable, código con resaltado y caja estilo Notion), slash menu `/`, atajos markdown invisibles, drag&drop y conversión de bloques, formato inline (negrita/cursiva/código/color/resaltado), cajas predefinidas (info/aviso/éxito/peligro), wikilinks con autocompletado, búsqueda global FTS5, **adjuntos: drop/pegar con auto-organización por tipo + dedup + F2 rename global**, watcher de cambios externos, temas claro/oscuro, autoguardado, quick switcher.
- **1.0 añade**: editor de cajas personalizadas del usuario, databases (tabla/kanban/calendario/galería; propiedades, filtros, vistas guardadas; bloque `onyx-database` en el .md), backlinks + menciones, grafo interactivo, etiquetas + panel, diario y plantillas, subpáginas/columnas/transclusión básica, bloques especiales (**partitura ABC**, Mermaid, KaTeX), **biblioteca de archivos completa (búsqueda, filtros, where-used, previews PDF/docx→nota)**, import/export (Obsidian, Notion, carpeta MD, HTML/PDF), carga de CSS Obsidian, editor visual de temas (capa tokens), papelera + historial de versiones, pestañas y paneles configurables, tipografía/modo foco, i18n completo, instaladores + auto-update.
- **1.x**: capa CSS libre de temas + theme.json de layout + galería de temas, fórmulas/rollups en databases, estadísticas.
- **2.0**: app móvil (mismo monorepo), Modo Obsidian (plugins JS), API de plugins propia, IA conectable, cifrado selectivo para notas sensibles en GitHub, git-LFS opcional, web clipper.

## 5. Fases y estimaciones
| # | Fase | Estimación |
|---|---|---|
| 0 | Fundaciones: monorepo, Tauri 2, CI dual, vault lectura/escritura, watcher, frontmatter, i18n | 1–2 sem |
| 1 | Editor WYSIWYG MVP (bloques, slash, cajas) **+ adjuntos básicos (drop/dedup/F2)** | 3–4 sem |
| 2 | Núcleo conocimiento: backlinks, etiquetas, búsqueda, switcher, diario, temas **+ biblioteca de archivos con previews** | 2–3 sem |
| 3 | Cajas personalizadas + temas capa 1 + traductor Obsidian↔Onyx + CSS Obsidian | 3–5 sem |
| 4 | Databases tipo Notion | 3–4 sem |
| 5 | Git/GitHub integrado con resolvedor de conflictos a nivel de bloque | 3–4 sem |
| 6 | Pulido → release 1.0 (grafo, import/export, instaladores, auto-update) | 2–3 sem |
| 7 | Móvil + Modo Obsidian + API plugins + IA | 4–8 sem |

## 6. Primer ciclo de ejecución (al aprobar)
Fase 0 concreta:
1. Scaffold del monorepo (pnpm + cargo workspace) y app `apps/desktop` Tauri 2 + Vite + React + TS.
2. `packages/format`: tipos del documento de bloques + parser Markdown ida/vuelta con tests (incluye el bloque embed de adjuntos).
3. `crates/onyx-core`: abrir/elegir vault, listar notas, leer/escribir `.md` con frontmatter, watcher con recarga.
4. IPC tipada (ts-rs) + UI mínima: explorador lateral de notas + editor TipTap WYSIWYG (párrafo, títulos con atajo invisible, negrita/cursiva, listas) que guarda en `.md`.
5. `packages/i18n` ES/EN activo.
6. GitHub Actions: build + tests en ubuntu y windows en cada push.

**Criterio de done de la fase 0**: en Linux y en Windows se puede crear/abrir/editar/guardar una nota `.md` con editor 100% limpio (sin sintaxis visible), tests verdes en CI dual. Fases siguientes según §5; la implementación puede orquestarse con workflows de subagentes en paralelo por módulo (core Rust / format / editor UI / assets / temas) cuando convenga.

## 7. Riesgos y mitigación
- Complejidad del editor WYSIWYG → TipTap/ProseMirror, batalla probada; nunca editor desde cero.
- Diferencias WebKitGTK (Linux) vs WebView2 (Windows) → CI dual desde el commit 1.
- Rename atómico de adjuntos con referencias en todo el vault → transacción en el núcleo Rust con reescritura verificada; si algo falla, rollback y aviso.
- Medios pesados en git-sync → warning de tamaño en la UI, git-LFS opcional en v2.
- Merge a nivel de bloque novedoso → fallback a diff por líneas + copia de conflicto preservada: jamás se pierde contenido.
- Cobertura de plugins Obsidian será parcial por diseño (APIs internas/Node) → honesto y declarado; tu caso de uso (partituras) ya es nativo.
- Restricciones de background en iOS → sync al abrir la app, no en segundo plano.