# Onyx

App de notas **local-first**: el editor de bloques WYSIWYG de Notion + el vault
Markdown en texto plano de Obsidian. Tus notas son siempre archivos `.md` tuyos.

> Estado: **fase 7 (plugins, IA y móvil)** del [plan](docs/DECISIONES.md);
> camino a la 1.0 en [`docs/HACIA-1.0.md`](docs/HACIA-1.0.md).

## Características

- Vault local de notas `.md`; **el nombre del archivo es el título** (como
  Obsidian) y renombrar reescribe todos los enlaces del vault
- Editor WYSIWYG: **nunca se ve la sintaxis** (`#`, `**`, `[[…]]`…)
- **Interfaz tipo Notion**: barra lateral plegable (Ctrl+\\) y redimensionable
  con el selector de proyectos arriba, búsqueda (Ctrl+K) por título y texto,
  inicio con el nombre e icono del proyecto (editables), favoritas y recientes,
  ruta de la página (también las carpetas) y Atrás/Adelante (Alt+←/→). Sin
  emojis: iconos libres. Secciones propias en la barra lateral, favoritos y
  páginas nuevas que se nombran en su propia línea (F2 renombra ahí)
- **Proyectos** (como los vaults de Obsidian): cada uno es una carpeta; se
  cambia de proyecto, se cierra, se crea uno nuevo (vacío, desde un export de
  Notion o con un vault de Obsidian) o se clona de GitHub
- **Iconos** para páginas, carpetas y proyectos: más de 10.000 de Lucide,
  Tabler, Phosphor y logos de marcas (Simple Icons), con búsqueda por tema
  (también en español) y color, o imágenes propias (PNG, SVG, ICO…, reducidas
  al subirlas). Formato del plugin Iconize (`icon: LiBookOpen`)
- Como Notion: asa de bloque (arrastrar, convertir en, color, duplicar con
  Ctrl+D, mover con Ctrl+Shift+↑/↓; Ctrl+/ abre el menú), **selección de
  varios bloques** (Esc, Mayús+↑/↓, recuadro desde el margen), botón + y menú
  `/` por categorías (`/página` crea una subpágina), **colores** de texto y
  fondo, **desplegables** y títulos plegables, índice flotante, vista previa
  de los `[[enlaces]]` al pasar el ratón, menú flotante de formato,
  autocompletado de `[[enlaces]]` y paleta de comandos (Ctrl+P)
- **Cajas de código** con selector de lenguaje (más de 50, resaltado completo
  con comentarios), título que sigue al lenguaje, sangría automática, Tab y
  Mayús+Tab, cierre de paréntesis y comillas, Ctrl+/ comenta; recuerda el
  último lenguaje
- Pegar una URL: enlace, **marcador** (tarjeta con título y descripción) o
  incrustar (imágenes, vídeo, YouTube, Vimeo)
- Pegar Markdown (de Obsidian, VS Code…) lo convierte en formato; copiar
  desde Onyx deja Markdown en el portapapeles
- **Portadas** como en Notion: colores, degradados, imágenes propias y galerías
  libres (NASA, Museo Met, Wikimedia Commons), con reposicionado
- **Toda carpeta es una página**; arrastrar al vacío saca una página al primer
  nivel; Atrás/Adelante con los botones del ratón y Alt+flechas
- Zoom con Ctrl+rueda o Ctrl +/−, con zoom aparte para la barra lateral
- Imágenes, **audio con mini reproductor** y **PDF** (en la nota o como
  página) al arrastrar o pegar archivos del equipo
- Árbol de páginas con subpáginas sobre carpetas normales (`Página.md` +
  `Página/`, como Notion y el plugin Folder notes): arrastrar para mover,
  renombrar o borrar una página se lleva sus subpáginas; Supr con la página
  elegida en la barra lateral la manda a la papelera
- Botón «Enlaces» en la barra superior: las páginas que enlazan a la abierta y
  las menciones sin enlazar (un clic las convierte en `[[enlace]]`); panel de
  `#etiquetas`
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
  casilla, fecha, listas, etiquetas) y ejemplos de un clic; son las columnas
  de las bases de datos. Cambiar una solo reescribe esa clave del frontmatter
- **Bases de datos tipo Notion** con el formato de Obsidian Bases (`.base`):
  tabla, tarjetas y lista; filtros, fórmulas, orden, agrupación y celdas
  editables; también incrustadas (`![[Libros.base]]` o ` ```base `)
- Consultas Dataview (` ```dataview `: TABLE, LIST, TASK, campos
  `clave:: valor`) y bloques ` ```tasks ` del plugin Tasks, sin ejecutar JS
- Tableros Kanban en un **lienzo** (formato del plugin Kanban): listas libres
  con cuadrícula, zoom, selección múltiple y ancho ajustable; arrastrar
  tarjetas solo mueve sus líneas
- Callouts propios (y los definidos en los fragmentos CSS de Obsidian) con
  selector de tipo
- Fórmulas LaTeX (KaTeX) en línea `$x$` y en bloque `$$…$$`, editables con
  vista previa; diagramas Mermaid; partituras ABC que se pueden escuchar
- Transclusión: `![[Nota]]`, `![[Nota#Sección]]` o `![[Nota#^bloque]]` muestran
  ese contenido dentro de la nota, siempre al día
- Columnas tipo Notion (formato `> [!multi-column]` de Modular CSS Layout)
- **Sincronización con Git y GitHub** integrada (sin instalar git): conectar
  la cuenta, elegir o crear un repositorio privado, sync automático (al abrir, poco después de
  cada cambio, al volver y al salir de la app) y un resolvedor visual de conflictos; las notas nunca quedan con marcadores de
  conflicto. Clonar el vault en otro equipo desde la pantalla de inicio
- Grafo de notas (global y local, Ctrl+G) como el de Obsidian, estable al
  refrescar, con sus opciones explicadas en un desplegable
- Importar desde Notion (.zip o .rar, «Markdown y CSV» o «HTML», chats
  incluidos): páginas en su orden, subpáginas, enlaces, imágenes, destacados,
  desplegables, columnas, colores, iconos y portadas, y bases de datos (pasan a
  Bases con sus propiedades); como proyecto nuevo o dentro del abierto
- Exportar como en Notion: Markdown y CSV, HTML o PDF, con o sin subpáginas
  (una página, o el proyecto entero desde Ajustes)
- Actualizaciones firmadas: con un aviso, solas o con `onyx update` (Linux)
- **Asistente de IA** (Ctrl+J o ✨ al seleccionar): mejorar, corregir, resumir,
  traducir o continuar, con Claude, Ollama local o un servidor compatible con
  OpenAI; se puede apagar entera desde Ajustes
- **Plugins** propios con una API parecida a la de Obsidian, aislados y con
  permisos (ver [`docs/plugins.md`](docs/plugins.md))
- **Android** con interfaz propia (barra de abajo, menús desde abajo, panel de
  formato en el sitio del teclado), atajos del icono, widget, botón de ajustes
  rápidos y «Compartir con Onyx»; se actualiza sola ([`docs/MOVIL.md`](docs/MOVIL.md))
- **Compatible con Obsidian**: `[[wikilinks]]`, `![[embeds]]`, `#etiquetas`,
  `==resaltado==`, callouts plegables, tablas, notas al pie, `$$fórmulas$$`
- **Los archivos son sagrados**: abrir y guardar no cambia nada; editar un
  bloque solo cambia ese bloque en disco (diff mínimo); lo que Onyx no
  entiende se conserva literal
- Adjuntos: arrastrar/pegar → carpetas por tipo con nombres legibles, sin
  duplicados; F2 renombra y actualiza todas las referencias
- Historial local de versiones de cada nota; **papelera** `.trash/` con
  vista para restaurar donde estaba o borrar para siempre, y «Deshacer» al borrar
- Búsqueda de texto completo por prefijo (SQLite FTS5, índice incremental),
  también **dentro de los PDF**, con operadores: `"frase exacta"`, `-palabra`,
  `tag:etiqueta`, `en:carpeta` y `título:palabra`
- **Enfocar una página**: la barra lateral y la búsqueda se quedan en su rama
  (como el «hoisting» de Trilium)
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

Publicar una versión: sube la versión en `apps/desktop/src-tauri/tauri.conf.json`
(y en `Cargo.toml`/`package.json`), commitea y ejecuta `scripts/release.sh
"notas"`. GitHub Actions compila Windows y Linux (en el repositorio privado
`Amariless/Onyx`), el script compila Android aquí, firma en local las
actualizaciones con `~/.tauri/onyx-updater.key` (la clave no sube a GitHub)
y publica todo en el repositorio público
[`Amariless/Onyx-releases`](https://github.com/Amariless/Onyx-releases), del
que la app comprueba las versiones nuevas al abrirse.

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

## Créditos

- Icono de la app: diseñado por [Magnific](https://www.magnific.com/).
