# Onyx

App de notas **local-first**: el editor de bloques WYSIWYG de Notion + el vault
Markdown en texto plano de Obsidian. Tus notas son siempre archivos `.md` tuyos.

> Estado: **fase 7 (plugins, IA y móvil)** del [plan](docs/DECISIONES.md).

## Características

- Vault local de notas `.md`; **el nombre del archivo es el título** (como
  Obsidian) y renombrar reescribe todos los enlaces del vault
- Editor WYSIWYG: **nunca se ve la sintaxis** (`#`, `**`, `[[…]]`…)
- **Interfaz tipo Notion**: barra lateral plegable (Ctrl+\\) y redimensionable
  con el selector de proyectos arriba, búsqueda (Ctrl+K) por título y texto,
  inicio con lo visto y editado hace poco, ruta de la página y Atrás/Adelante
  (Alt+←/→) en la barra superior. Sin emojis: iconos de Lucide (ISC)
- **Proyectos** (como los vaults de Obsidian): cada uno es una carpeta; se
  cambia de proyecto, se crea uno nuevo o se clona de GitHub desde la barra lateral
- **Icono por página** (Lucide, con color), guardado como el plugin Iconize
  (`icon: LiBookOpen` en el frontmatter)
- Como Notion: asa de bloque (arrastrar, convertir en, duplicar, mover con
  Ctrl+Shift+↑/↓), botón + y menú `/` (`/página` crea una subpágina dentro de
  la actual), menú flotante de formato al seleccionar, autocompletado de
  `[[enlaces]]` y paleta de comandos (Ctrl+P)
- Pegar Markdown (de Obsidian, VS Code…) lo convierte en formato; copiar
  desde Onyx deja Markdown en el portapapeles
- Árbol de páginas con subpáginas sobre carpetas normales (`Página.md` +
  `Página/`, como Notion y el plugin Folder notes): arrastrar para mover,
  renombrar o borrar una página se lleva sus subpáginas; Supr con la página
  elegida en la barra lateral la manda a la papelera
- Al pie de cada página, las páginas que la enlazan y las menciones sin
  enlazar (un clic las convierte en `[[enlace]]`); panel de `#etiquetas`
- **Diario opcional** y configurable: carpeta propia o existente, todo junto,
  por mes (al acabar el año los meses pasan a la carpeta del año) o por año y
  mes; orden de la fecha, mes en número o nombre (abreviado o completo) en
  seis idiomas, día de la semana… Cambiarlo mueve las notas que ya existen.
  Calendario opcional; usa la configuración de Daily notes si existe
- Plantillas con variables de Templates y Templater (sin ejecutar JS)
- Tareas con el formato del plugin Tasks (`📅`, `⏫`, `🔁 every week`): al
  completar se añade `✅ fecha` y se crea la siguiente repetición; vista de
  todas las tareas (vencidas, hoy, próximas…)
- Panel de **archivos** desde la propia página: los de esta página, todos o
  recorriendo las páginas como carpetas; filtro por tipo (imagen, audio,
  vídeo, documentos), vista previa, insertar, renombrar y papelera
- Propiedades bajo el título, con tipos como Obsidian (texto, número,
  casilla, fecha, listas, etiquetas); cambiar una solo reescribe esa clave
  del frontmatter
- **Bases de datos tipo Notion** con el formato de Obsidian Bases (`.base`):
  tabla, tarjetas y lista; filtros, fórmulas, orden, agrupación y celdas
  editables; también incrustadas (`![[Libros.base]]` o ` ```base `)
- Consultas Dataview (` ```dataview `: TABLE, LIST, TASK, campos
  `clave:: valor`) y bloques ` ```tasks ` del plugin Tasks, sin ejecutar JS
- Tableros Kanban sobre la nota (formato del plugin Kanban): arrastrar
  tarjetas solo mueve sus líneas
- Callouts propios (y los definidos en los fragmentos CSS de Obsidian) con
  selector de tipo
- Fórmulas LaTeX (KaTeX) en línea `$x$` y en bloque `$$…$$`, editables con
  vista previa; diagramas Mermaid; partituras ABC que se pueden escuchar
- Transclusión: `![[Nota]]`, `![[Nota#Sección]]` o `![[Nota#^bloque]]` muestran
  ese contenido dentro de la nota, siempre al día
- Columnas tipo Notion (formato `> [!multi-column]` de Modular CSS Layout)
- **Sincronización con Git y GitHub** integrada (sin instalar git): conectar
  la cuenta, elegir o crear un repositorio privado, sync automático y un
  resolvedor visual de conflictos; las notas nunca quedan con marcadores de
  conflicto. Clonar el vault en otro equipo desde la pantalla de inicio
- Grafo de notas (global y local, Ctrl+G) como el de Obsidian
- Importar desde Notion (export «Markdown y CSV»): páginas, subpáginas,
  enlaces, imágenes y bases de datos (pasan a Bases con sus propiedades)
- Actualizaciones automáticas firmadas en las versiones publicadas
- **Asistente de IA** (Ctrl+J o ✨ al seleccionar): mejorar, corregir, resumir,
  traducir o continuar, con Claude, Ollama local o un servidor compatible con
  OpenAI
- **Plugins** propios con una API parecida a la de Obsidian, aislados y con
  permisos (ver [`docs/plugins.md`](docs/plugins.md))
- **Android**: APK instalable (`scripts/build-android.sh`); la interfaz se
  adapta a pantallas estrechas ([`docs/MOVIL.md`](docs/MOVIL.md))
- **Compatible con Obsidian**: `[[wikilinks]]`, `![[embeds]]`, `#etiquetas`,
  `==resaltado==`, callouts plegables, tablas, notas al pie, `$$fórmulas$$`
- **Los archivos son sagrados**: abrir y guardar no cambia nada; editar un
  bloque solo cambia ese bloque en disco (diff mínimo); lo que Onyx no
  entiende se conserva literal
- Adjuntos: arrastrar/pegar → carpetas por tipo con nombres legibles, sin
  duplicados; F2 renombra y actualiza todas las referencias
- Historial local de versiones de cada nota; papelera `.trash/`
- Búsqueda de texto completo por prefijo (SQLite FTS5, índice incremental)
- Watcher: los cambios hechos con otras apps se recargan solos
- Interfaz ES/EN; temas (Onyx claro/oscuro, Sepia, Nord, Bosque, alto
  contraste), color de acento, letra y ancho de página, todo con tokens `--onyx-*`
- Tests Rust + TS (incluido un corpus de notas reales y tests de propiedades),
  CI en Linux y Windows

## Desarrollo

Requisitos: Node ≥ 20, pnpm 12, Rust stable, y en Linux `webkit2gtk-4.1`.

```bash
pnpm install            # dependencias JS
cargo test --workspace  # tests Rust (además exporta los tipos TS compartidos)
pnpm test               # tests TS (vitest)
pnpm e2e                # pruebas E2E de la interfaz (Playwright + backend simulado)
pnpm dev                # app de escritorio en desarrollo (tauri dev)
pnpm web:dev            # UI en el navegador: abrir /dev/mock.html (backend simulado)
pnpm build              # binarios: AppImage/deb y NSIS/MSI
pnpm check              # todo: tests + fmt + clippy
scripts/build-local.sh  # build release instalada e integrada con AppImageLauncher (un solo lanzador)
```

Para iniciar sesión en GitHub con un código (Device Flow), compila con el
`client_id` de una OAuth App de GitHub con *Device Flow* activado:
`ONYX_GITHUB_CLIENT_ID=Iv1.xxxx scripts/build-local.sh`. Sin él, la app pide
un token personal con permiso `repo`.

Publicar una versión: sube una etiqueta `vX.Y.Z`; el workflow `Release` crea
el borrador con los instaladores firmados. Necesita el secreto
`TAURI_SIGNING_PRIVATE_KEY` (contenido de `~/.tauri/onyx-updater.key`).

## Estructura

```
apps/desktop    App Tauri 2 (Linux/Windows): shell + UI React
apps/mobile     (móvil = la misma app de apps/desktop, ver docs/MOVIL.md)
packages/ui*    (futuro) interfaz compartida escritorio/móvil
packages/format Markdown ↔ documento de bloques (round-trip testeado)
packages/i18n   Diccionarios ES/EN tipados
crates/onyx-core    Vault: fs, frontmatter, enlaces, historial
crates/onyx-assets  Adjuntos: ingest con dedup, renombrado en contexto
crates/onyx-search  Índice FTS5 (caché por vault)
crates/onyx-sync    Sync Git (fusión en memoria, diff3), GitHub y llavero
crates/onyx-import  Importar desde Notion (zip/rar/carpeta, Markdown o HTML → notas, Bases)
themes/         Temas por defecto (sistema de capas)
```

## Decisiones

Las decisiones de arquitectura y el plan por fases viven en
[`docs/DECISIONES.md`](docs/DECISIONES.md).
