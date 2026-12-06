# Decisiones de Onyx

Resumen de las decisiones cerradas con el usuario (2026-09-28, revisadas el
2026-10-21). Recoge lo que condiciona el código de este repositorio.

**Filosofía:** la experiencia de Notion sobre archivos que son tuyos y que
conviven con Obsidian (y GitHub) sin dañarse nunca.

## Reglas de oro (no negociables)

1. **Los archivos son sagrados.** Onyx nunca pierde lo que no entiende (se
   conserva literal) y nunca reformatea lo que no se editó: **diff mínimo**,
   solo cambian en disco los bloques editados, con su estilo original (`*`,
   `__`, CRLF, frontmatter con su orden y comentarios…).
2. **WYSIWYG total.** El usuario jamás ve sintaxis (`#`, `**`, `[[…]]`,
   `$$`…). El markup es metadato invisible; los atajos markdown al teclear sí
   transforman. Vista fuente solo opcional, nunca por defecto.
3. **El dialecto nativo es el Markdown de Obsidian** (`[[wikilinks]]`,
   `![[embeds]]`, `#etiquetas`, `==resaltado==`, `%%comentarios%%`, callouts
   `> [!tipo]±`, notas al pie, tablas, `$$fórmulas$$`). Los bloques especiales
   son *fences* con lenguaje (` ```mermaid `, ` ```music-abc `, ` ```dataview `).
   ` ```onyx ` (JSON) queda como último recurso para lo que nada más expresa.
4. **El índice es caché desechable** (SQLite en los datos de la app, uno por
   vault). Todo se puede reconstruir desde los archivos.
5. **Red de seguridad:** antes de sobrescribir una nota se guarda una copia
   en el historial local (fuera del vault). Lo que vino de otra app se guarda
   siempre. Toda operación sobre varios archivos es transaccional.

## Fundacionales

1. **Stack**: Tauri 2 + React + TypeScript (UI) + Rust (núcleo). Binarios
   pequeños para Linux (AppImage/deb) y Windows (NSIS/MSI).
2. **Vault en texto plano**: carpeta de `.md`. Papelera en `.trash/` (como
   Obsidian). Carpetas ocultas (`.git`, `.obsidian`) se ignoran.
3. **El nombre del archivo ES el título** (como Obsidian): `Ideas nuevas.md`,
   solo se quitan caracteres prohibidos. Cambiar el título renombra el archivo
   y reescribe los enlaces del vault. Sin frontmatter de relleno.
4. **Enlaces (2026-10-21):** entre notas, `[[wikilinks]]` (resolución como
   Obsidian: carpeta de la nota → raíz → nombre, ruta más corta). Adjuntos
   embebidos con **Markdown estándar y ruta relativa a la nota**
   (`![](<../_onyx/assets/images/Foto.png>)`) para que también se vean en
   GitHub. Git solo ve texto: los wikilinks no causan problemas de sync; en
   github.com se leen como texto. Futuro: exportación "compatible con GitHub"
   que convierta wikilinks a `[texto](ruta.md)`.
5. **i18n ES/EN** de todo, incluidos los errores (los comandos devuelven un
   `code` estable que la UI traduce).
6. **Sync = Git/GitHub integrado** (fase 5): OAuth Device Flow, llavero del
   SO, botón Sync, autocommit, resolvedor visual de conflictos. El diff
   mínimo hace que el merge por líneas ya funcione bien; por bloques es una
   mejora. Evaluar `gix` (Rust puro) frente a `git2` por la compilación móvil.
7. **Temas por capas**: tokens `--onyx-*` → CSS libre → `theme.json` (layout).
   Solo CSS, sin JS. Compatibilidad con temas de Obsidian mapeando sus
   variables CSS (`--background-primary`, `--text-normal`…).
8. **Móvil = mismo programa** (fase 7). Todo lo nuevo, móvil-ready.
9. **Adjuntos**: drop/pegar → `_onyx/assets/{images,audio,video,docs,otros}/`
   con **nombres legibles** (`Foto playa.png`, colisión → `Foto playa 1.png`).
   Dedup por contenido (tamaño + blake3), resistente a renombrados externos.
   F2 renombra en contexto con reescritura transaccional de referencias.
10. **IA (v2)**: conectable, Ollama local y/o API en nube.

## Plugins de Obsidian → funciones nativas (2026-10-21)

No se ejecuta código JS de terceros ("Modo Obsidian" descartado: los plugins
dependen de CodeMirror 6, del DOM interno de Obsidian y de Node/Electron).
En su lugar, **Onyx implementa de forma nativa lo que hacen los plugins más
usados y detecta sus formatos** para aplicarlos directamente al abrir notas:

| Plugin de Obsidian | Formato que Onyx detecta | Equivalente nativo | Fase |
|---|---|---|---|
| Dataview | ` ```dataview `, campos `clave:: valor`, frontmatter | Consultas TABLE/LIST/TASK (sin DataviewJS) | 3 ✓ |
| Bases (core) | archivos `.base` (YAML), ` ```base `, `![[x.base]]` | Bases de datos tipo Notion: filas = notas | 3 ✓ |
| Tasks | `- [ ] … 📅 2026-10-30 ⏫ 🔁` | Tareas con fecha, prioridad, recurrencia y bloques de consulta ` ```tasks ` | 2–3 ✓ |
| Kanban | frontmatter `kanban-plugin: basic` | Vista kanban de la nota (mismo archivo) | 3 ✓ |
| Callouts de los temas | `.callout[data-callout="x"]` en `.obsidian/snippets/*.css` | Callouts propios con icono y color | 3 ✓ |
| Templater / Templates | carpeta de plantillas, `{{date}}`, `<% tp.date.now(…) %>`, `tp.file.*` | Plantillas nativas con variables (sin ejecutar JS) | 2 ✓ |
| Daily notes / Calendar / Periodic | config `.obsidian/daily-notes.json` | Diario y calendario | 2 ✓ |
| Music ABC (abcjs) | ` ```music-abc ` | Bloque partitura con reproducción | 4 ✓ |
| Mermaid / Math (core) | ` ```mermaid `, `$…$`, `$$…$$` | Render nativo (Mermaid, KaTeX) | 4 ✓ |
| Modular CSS Layout (columnas) | `> [!multi-column]` con callouts dentro | Columnas tipo Notion | 4 ✓ |
| Excalidraw | `*.excalidraw.md` | Vista de pizarra (lectura primero) | 6+ |
| Obsidian Git | `.git` | Sync Git integrado | 5 ✓ |
| Style Settings | CSS de temas | Editor visual de temas | 6 |
| Folder notes | `Carpeta.md` + `Carpeta/` o `Carpeta/Carpeta.md` | Subpáginas tipo Notion | 2 ✓ |

Mientras una función no esté implementada, su sintaxis **se conserva intacta**
(regla 1) y se muestra de forma legible. Además, Onyx tendrá su propia API de
plugins (fase 7) con una forma parecida a la de Obsidian para portar fácil.

## Fases (plan revisado 2026-10-21)

| # | Fase |
|---|------|
| 0 | Fundaciones: monorepo, Tauri 2, CI dual, vault, watcher, i18n ✓ |
| 1 | Editor WYSIWYG MVP + adjuntos ✓ |
| 0.5 | Endurecimiento: formato sin pérdidas con diff mínimo, Markdown de Obsidian nativo, nombre = título, enlaces transaccionales, watcher e índice incremental, historial, seguridad (CSP, XSS, scope) ✓ |
| 1.5 | Sensación Notion: asa de bloque (arrastrar, +, convertir en, duplicar, mover, eliminar), menú flotante de formato, autocompletado `[[`/`![[`, paleta de comandos (Ctrl+P), selector de notas (Ctrl+O), pegar Markdown como formato y copiar como Markdown ✓ |
| 2 | Conocimiento: árbol de páginas con subpáginas (folder notes fuera/dentro, arrastrar para mover, renombrar arrastra la carpeta), enlaces entrantes y menciones sin enlazar, etiquetas, diario con calendario (config de Daily notes), plantillas (Templates + Templater básico), tareas formato Tasks (✅ al completar, recurrencia, vista de tareas), biblioteca de adjuntos con huérfanos ✓ |
| 3 | Bases de datos: panel de propiedades (tipos de Obsidian, `types.json`), bases `.base` (tabla, tarjetas, lista; filtros, fórmulas, orden, grupos, celdas editables, incrustadas), consultas Dataview y Tasks, Kanban, callouts personalizados, temas capa 1 ✓ |
| 4 | Bloques especiales: fórmulas KaTeX (`$…$`, `$$…$$`) editables, diagramas Mermaid, partituras ABC con reproducción, transclusión `![[nota#sección]]`/`![[nota#^id]]`, columnas ✓ |
| 5 | Git/GitHub integrado: activar Git en el vault, cuenta de GitHub (código o token, en el llavero del sistema), elegir/crear repositorio, sync automático, fusión en memoria y resolvedor visual de conflictos, clonar el vault en otro equipo ✓ |
| 6 | Pulido → 1.0: grafo global y local, importar desde Notion, instaladores (AppImage/deb, NSIS/MSI) y workflow de publicación, actualizaciones automáticas firmadas, pruebas E2E con Playwright ✓ |
| **7** | **Móvil + API de plugins + IA** ← *actual*: plugins aislados con forma de Obsidian, asistente de IA (Claude, Ollama, compatible con OpenAI), interfaz adaptable y código listo para Android/iOS (ver `docs/MOVIL.md`) ✓ |

## Configuración del vault (2026-10-22)

La configuración que viaja con el vault vive en archivos del propio vault:
si existe la de Obsidian (`.obsidian/daily-notes.json`, `.obsidian/templates.json`,
Templater) Onyx la usa **y la edita** (las dos apps crean las mismas notas en
el mismo sitio); si no, la de Onyx en `_onyx/config.json`. La primera vez
que se usa el diario se fijan los valores por defecto (`Diario/`,
`YYYY-MM-DD`) para que cambiar el idioma de la app no los mueva.

## Propiedades y consultas (2026-10-22)

- **Propiedades**: cambiar una solo reescribe las líneas de esa clave del
  frontmatter (orden, comillas y comentarios del resto intactos). El editor
  guarda el cuerpo sin tocar las propiedades salvo que se editen en el panel.
  Los tipos son los de Obsidian (`.obsidian/types.json` si existe; si no,
  `propertyTypes` en `_onyx/config.json`).
- **Un solo motor de consultas** (TS, `packages/format/src/query/`) para
  Bases y Dataview: intérprete propio, sin `eval` ni JS de terceros. El
  índice (Rust) entrega propiedades, campos en línea, etiquetas y enlaces
  resueltos de cada archivo (`note_records`); las consultas se evalúan en la
  UI, así funcionan igual en móvil.
- Los bloques ` ```dataview `/` ```tasks `/` ```base ` siguen siendo código en
  disco: Obsidian los entiende igual; Onyx muestra el resultado.
- **Kanban**: el modelo guarda el texto original de cada tarjeta; mover o
  editar una tarjeta solo cambia sus líneas.
- **Callouts propios**: `callouts` en `_onyx/config.json` (`id`, `icon`,
  `color`, `title`) más los de los fragmentos CSS activos de Obsidian. Se
  escriben como Obsidian: el contenido justo bajo `> [!tipo] Título`.
- **Temas capa 1**: tokens `--onyx-*` (colores, acento, `--onyx-font-size`,
  `--onyx-font-editor`, `--onyx-page-width`). La apariencia es de la app
  (no del vault). Capa 2 (CSS libre) y temas de Obsidian: fase 6.

## Bloques especiales (2026-10-22)

- **Fórmulas**: `$…$` en línea con la regla de Pandoc que usa Obsidian (sin
  espacio junto a los `$` ni dígito tras el de cierre: "cuesta $5 y $10" es
  texto) y `$$…$$`. En el documento siguen siendo `rawInline`/`rawBlock` con su
  fuente exacta; editarlas solo reescribe esa fórmula (mismos saltos de línea).
- **Mermaid y ABC** son bloques de código (` ```mermaid `, ` ```music-abc `):
  en pantalla el dibujo, el código al pulsar «Editar» o al entrar con el cursor.
  Mermaid con `securityLevel: strict`. La partitura suena con un sintetizador
  WebAudio propio (sin soundfonts de internet). KaTeX, Mermaid y abcjs se
  cargan al primer uso (no engordan el arranque).
- **Transclusión**: `![[Nota]]`, `![[Nota#Título#Subtítulo]]`, `![[Nota#^id]]`
  y `![[#Sección]]` muestran ese trozo de la otra nota, de solo lectura y
  actualizado al guardarse (`noteSection` en `packages/format`). Bucles y más
  de 3 niveles se cortan. Los `^id` de bloque no se ven pero se conservan.
- **Columnas** con el formato de *Modular CSS Layout* (el más usado en
  Obsidian): `> [!multi-column]` cuyos callouts hijos son columnas
  (`[!blank]` = columna sin caja). Sin el snippet se leen como callouts
  apilados; en GitHub, como citas. Con una sola columna se deshacen.

## Sincronización (2026-10-23)

- **El vault es un repositorio Git normal** (`onyx-sync`, con `git2`/libgit2
  compilado dentro: no hace falta tener git instalado). Lo entienden Obsidian
  Git, la terminal y GitHub. `.gitignore` por defecto: papelera y estado de
  ventana de Obsidian.
- **Sincronizar** = commit de todo → traer → avanzar, subir o fusionar → subir.
  La fusión se hace **en memoria** (diff3 por líneas propio, `merge3.rs`): si
  hay conflictos el vault **no cambia** (nunca hay marcadores `<<<<<<<` en una
  nota); el diálogo deja elegir por trozo «el mío / el remoto / ambos» o editar
  el resultado, y para binarios o borrados, qué lado gana. Lo editado mientras
  el diálogo está abierto entra en la fusión. Vaults creados por separado en
  cada equipo (historias sin ancestro común) también se unen.
- El checkout es «seguro»: nunca pisa un archivo con cambios que no estén en un
  commit (si pasa, se reintenta). Antes de sincronizar se guarda el editor.
- **GitHub**: *Device Flow* si la app se compila con `ONYX_GITHUB_CLIENT_ID`
  (id público de una OAuth App con Device Flow activado); si no, token personal
  pegado (permiso `repo`). El token va al llavero del sistema (Secret Service,
  Credential Manager, Keychain); sin llavero, a un archivo `0600` en los datos
  de la app, nunca en el vault. Los remotos SSH de GitHub se usan por HTTPS con
  el token sin cambiar la configuración del repositorio.
- Autosync (por vault, en su caché): al abrir y cada 5/10/30/60 min; sin remoto
  solo guarda versiones locales.

## Pulido 1.0 (2026-10-23)

- **Grafo** (Ctrl+G): notas = puntos (tamaño por conexiones), enlaces =
  líneas, con etiquetas, adjuntos, notas sin crear y huérfanas opcionales;
  modo local alrededor de la nota abierta con profundidad 1–4. Canvas +
  `d3-force`; los datos salen del mismo índice que las consultas.
- **Importar desde Notion** (`onyx-import`): export «Markdown y CSV» en .zip
  (también con zips dentro) o carpeta → carpeta nueva del vault (nunca pisa
  nada). Fuera los ids de los nombres, página con subpáginas = `Página.md` +
  `Página/`, enlaces internos → `[[wikilinks]]` (con ruta y alias si el título
  se repite o ya existía), cada base de datos → `.base` con sus columnas, y las
  propiedades de cada fila → frontmatter tipado (casillas, números, fechas,
  relaciones como enlaces, etiquetas como lista).
  También acepta **.rar** (crate `unrar`, que compila el UnRAR de rarlab: solo
  extrae; rutas con `..` o absolutas se descartan como en el zip) y páginas
  **HTML** (export «HTML» o chats exportados): se pasan a Markdown con `htmd`
  antes de nada y sus enlaces `.html` se reescriben a `.md`. El tipo de
  comprimido se detecta por la firma, no por la extensión.
- **Actualizaciones**: `tauri-plugin-updater` con firma. La clave privada vive
  en `~/.tauri/onyx-updater.key` y nunca sube a GitHub. Onyx busca al abrirse
  (y al volver a él 6 h después) y, si hay una, sale una ventana para actualizar; *Ajustes › Acerca de › Versiones nuevas* elige entre instalar solas,
  avisar (por defecto) o no buscar. En Windows el instalador se ejecuta al
  cerrar. En Linux (AppImage) también vale `onyx update` (`src-tauri/src/cli.rs`).
  En Android descarga el APK y abre el instalador (ver MOVIL.md).
  Al arrancar la versión nueva se borra lo que dejó la actualización
  (`clean_update_leftovers`: el instalador de Windows en `%TEMP%`, el APK).
- **Publicar**: etiqueta `v*` → `.github/workflows/release.yml` crea un
  borrador de release con AppImage/deb y NSIS (ES/EN)/MSI firmados.
- **E2E**: Playwright sobre la UI con el backend simulado (`pnpm e2e`), en CI.

## Plugins, IA y móvil (2026-10-23)

- **Plugins** (`docs/plugins.md`): `.onyx/plugins/<id>/` con `manifest.json`
  y `main.js` (CommonJS, `require('obsidian')`). Cada uno corre en un **Web
  Worker** (sin DOM; la CSP no le deja usar la red) y la app aplica los
  permisos del manifiesto (`vault:read`, `vault:write`) en cada llamada. El
  HTML de sus bloques se sanea con DOMPurify. Los activados van en
  `.onyx/plugins.json` (viajan con el vault).
- **IA**: proveedor a elegir — Claude (API de Anthropic; por defecto
  `claude-opus-5-5` con `fallbacks: "default"`), Ollama local o cualquier
  servidor compatible con OpenAI. Las peticiones salen de Rust (`ai.rs`) y la
  respuesta llega en streaming por un `Channel`; la clave va al llavero. El
  asistente (Ctrl+J, ✨ en la selección, `/ia`) trabaja sobre la selección o
  la nota y su respuesta se inserta como Markdown. Solo se envía lo que el
  usuario pide, y los ajustes lo avisan.
- **Móvil**: mismo programa; interfaz adaptable (cajón ☰ por debajo de
  760 px), punto de entrada móvil, plugins de escritorio y llavero solo en
  escritorio, OpenSSL dentro de git2. Compilar requiere el SDK/NDK de Android
  (`docs/MOVIL.md`).

## Interfaz renovada (2026-10-23)

- **Como Notion**: sin barra de estado ni barra de título; la barra lateral
  (plegable y redimensionable) lleva el proyecto, la búsqueda, el inicio, los
  accesos opcionales (diario, calendario, tareas, grafo) y, abajo, la
  sincronización siempre visible. La barra superior muestra la ruta de la
  página, Atrás/Adelante, el estado del guardado (solo si hay algo pendiente),
  los archivos y el menú «…» de la página.
- **Sin emojis en la interfaz**: iconos de Lucide (ISC). Los símbolos que son
  parte del formato (Tasks: `📅 ⏫ 🔁 ✅`) siguen en el archivo y en pantalla
  se dibujan como iconos; los callouts usan los mismos nombres de Lucide que
  Obsidian (`--callout-icon: lucide-…`).
- **Proyectos** = vaults: `onyx.json` (datos de la app) guarda el abierto y la
  lista de recientes. Los nuevos van a `Documentos/Onyx` (en el móvil, al
  almacenamiento de la app, donde también se clonan).
- **Icono de página**: `icon`/`iconColor` en el frontmatter con el formato de
  Iconize (`LiBookOpen`), así Obsidian con Iconize ve el mismo icono. No se
  muestran como propiedades.
- **Diario opcional**: `onyx.journal` (activado, calendario, idioma de los
  nombres, agrupar por año) y `onyx.sidebar` (tareas, grafo, etiquetas) en
  `_onyx/config.json`. El nombre sigue siendo un formato de moment.js (el de
  Daily notes); «agrupar por año» pone los años pasados en `AAAA/` y las notas
  sueltas se mueven al abrir el proyecto. Reorganizar usa `relocate_notes`:
  una sola operación que reescribe los enlaces y borra las carpetas vacías.
- **Título vacío = «Sin título»**: el archivo necesita nombre, pero en
  pantalla el título se ve vacío con el texto de ayuda, como en Notion.
- **Supr** borra solo la página con el foco en el árbol (al hacer clic en
  cualquier otra cosa, el foco se va y la tecla deja de aplicar).
- **Android**: `gen/android` en el repositorio; la firma de las versiones
  release sale de `keystore.properties` (fuera de Git), que apunta a una
  clave fuera del repositorio. Git por HTTPS en Android usa los certificados
  del sistema (`/system/etc/security/cacerts`) juntados en un archivo.

## Comodidades tipo Notion (2026-10-23)

- **Selección de bloques**: un `Selection` propio (`BlockSelection`, sin
  cursor visible) sobre bloques hermanos; copiar, cortar y borrar funcionan
  como con cualquier selección de ProseMirror y los bloques se pintan con una
  decoración. Esc la crea; el recuadro desde el margen y el clic en ⋮⋮ también.
- **Colores**: marca `textColor` guardada como `<span style="color: …;
  background-color: …">` (Obsidian y GitHub lo muestran). La etiqueta leída se
  reescribe idéntica si el color no cambia; solo se aceptan colores (sin
  `url()` ni otras propiedades). Los de la paleta se pintan con tokens del
  tema; un bloque con todo su texto del mismo fondo se pinta entero.
- **Desplegable** = callout `> [!toggle]+` (Obsidian lo ve como callout
  plegable). **Títulos plegables**: estado de la vista (no del archivo),
  recordado por nota en este equipo.
- **Marcador** = párrafo con solo un enlace web con título:
  `[Título](https://… "Descripción")`; la descripción sale de `<title>`/Open
  Graph (`link_preview`, como mucho 512 KB). Incrustar = `![](url)`; YouTube
  y Vimeo con su dominio sin cookies (CSP `frame-src` solo para esos).
- **Papelera**: `.trash/.onyx-trash.json` guarda la ruta original y el grupo
  (página + carpeta de subpáginas) para restaurar; lo que mande otra app a
  `.trash/` se lista igual y se restaura en la raíz.
- **Favoritos, secciones, iconos de carpetas y del proyecto** viven en
  `_onyx/config.json` (`favorites`, `sections`, `folderIcons`, `project`):
  viajan con la sincronización. Las secciones agrupan páginas de primer nivel;
  quitarlas no borra nada. Al mover o renombrar se actualizan sus rutas.
- **Carpetas**: existen porque el proyecto son archivos normales (Obsidian
  las usa). Tienen vista propia y «Convertir en página» crea `Carpeta.md` al
  lado (página con subpáginas, como en Notion).
- **Iconos**: Lucide (`Li`), Tabler (`Ti`), Phosphor (`Ph`) y Simple Icons
  (`Si`), prefijos de Iconize. Un plugin de Vite compacta cada juego en un
  módulo virtual que se carga al abrir el selector; los que no son Lucide se
  pintan con máscara CSS (toman el color). Los propios van a `_onyx/icons/`
  (las imágenes rasterizadas se reducen a 128 px en PNG antes de guardarse).
- **Código**: lowlight con los lenguajes comunes de highlight.js y otros
  frecuentes; el título por defecto no se guarda (`title` nulo = nombre del
  lenguaje), así sigue al lenguaje hasta que se escribe uno propio.
- **Grafo**: las posiciones se conservan entre reconstrucciones y, si los
  puntos y enlaces no cambiaron, la simulación no se rehace.
- **Cerrar proyecto**: `close_vault` deja la app en la lista de proyectos (y
  así arranca la próxima vez).

## Tercera ronda de correcciones (2026-10-23)

- **Toda carpeta es una página**: abrir una carpeta sin página le crea la suya
  (`Carpeta.md` al lado, el formato de subpáginas de siempre). Ya no hay vista
  de carpeta. Una base `.base` también es la página de su carpeta
  (`Libros.base` + `Libros/`): sus filas son subpáginas, como en Notion; al
  renombrarla se mueven la carpeta y su filtro `file.inFolder(...)`.
- **Historial en el del webview** (`history.pushState`): los botones laterales
  del ratón y Alt+flechas mueven Atrás/Adelante; si el webview no navega solo,
  se navega desde la app (comprobando que no llegó un `popstate`). La ruta de
  arriba conserva tenue la página más honda de la que se volvió.
- **Portadas** con el formato del plugin Banners (`banner`, `banner_y`) más
  colores (`#hex`) y degradados propios (`gradient:id`). Galerías solo de
  dominio público o CC0: NASA Images, la API del Met (v1.1) y Wikimedia
  Commons filtrado por licencia. El Art Institute of Chicago bloquea las
  descargas de su IIIF (Cloudflare); Texturelabs no tiene API. Al elegir una,
  se descarga a `_onyx/covers/`; al cambiarla, la anterior se borra si ninguna
  página la usa (se busca su nombre en el principio de cada nota).
- **Zoom**: el de la página es el nativo del webview (los menús y el editor
  siguen cuadrando); la barra lateral se escala con `transform` compensando el
  nativo, y sus menús van en `document.body` para no quedar dentro del escalado.
- **Kanban en lienzo**: posición y ancho de cada columna en los ajustes del
  plugin (`%% kanban:settings`, clave `onyx-layout`, por título de columna),
  que el plugin conserva. Arrastre de tarjetas con eventos de puntero (no el
  drag and drop de HTML, que daba cursores de «prohibido» e índices imprecisos).
- **PDF con pdf.js** (Linux y Android no los muestran en un iframe): CSP con
  `wasm-unsafe-eval` y `connect-src asset:`.
- **Resaltado**: sobre el resultado de highlight.js se marcan llamadas,
  propiedades, operadores y puntuación en el texto que quedó sin clase.
- **Repositorios**: `Amariless/Onyx` (privado, código) y
  `Amariless/Onyx-releases` (público, builds). La app compara su versión con
  la última release (`latest_release`); en el escritorio el actualizador
  firmado lee `latest.json` de ese repositorio.

## Cuarta ronda: exportar y comodidades del editor (2026-10-24)

- **Exportar como Notion** (menú «⋯» de la página, clic derecho en la barra
  lateral y Ajustes → «Exportar proyecto»), tomando como referencia un export
  real de Notion en sus formatos, con y sin subpáginas:
  - *Markdown y CSV*: `# Título` arriba, las propiedades públicas en
    frontmatter, los `[[enlaces]]` como enlaces normales a la ruta exportada
    (escapada: `Unity%20C%23.md`), los adjuntos copiados en la carpeta de la
    página que los usa, los desplegables como `<details>` y sin comentarios
    `%% %%`. Las bases salen en CSV (la primera vista). Un enlace a una página
    que no se exporta queda como texto (Notion lo deja apuntando a su web).
  - *HTML*: el documento se recorre con el esquema del editor y los nodos de
    Onyx se cambian por HTML corriente (callouts, `<details>`, código
    resaltado, fórmulas en MathML para no depender de fuentes, diagramas de
    Mermaid y partituras ya dibujados, tablas de bases y de Dataview). Estilos
    dentro del archivo. Una página sola es un único `.html` con las imágenes
    incrustadas; con subpáginas, un `.zip` con las carpetas del proyecto.
  - *PDF*: siempre un único archivo con todas las páginas (Notion lo cobra).
    En Linux, WebKitGTK imprime el HTML a archivo sin diálogo: una vista web
    fuera de pantalla, sin GPU (no hay contexto GL) ni JavaScript, y la
    impresora virtual de GTK buscada por capacidades (su nombre va traducido:
    «Imprimir a un archivo»). En Windows se abre el diálogo de imprimir del
    webview («Guardar como PDF»); en el móvil no hay PDF.
  - Los `[[enlaces]]` cuyo nombre lleva `#` (`Unity C#`, de Notion) se
    resuelven probando primero el nombre entero.
- **Cajas de código**: las líneas largas no saltan (desplazamiento
  horizontal). Se ensanchan arrastrando sus bordes, centradas, entre el ancho
  de la página y el de la vista; el ancho se guarda en el meta del bloque
  (```` ```cs width=1000 ````) y el CSS lo limita a la ventana, así que con la
  ventana estrecha se encogen y recuperan su ancho al ampliarla.
- **Clic bajo la última línea**: lleva a una línea vacía al final (se crea
  si la última no lo está).
- **Desplegables**: título algo más grande y en negrilla, y una guía vertical
  bajo la flecha que marca lo que está dentro.

## Quinta ronda: importar de Notion de verdad y comodidades (2026-10-24)

- **`#` en los nombres**: se admite al final de una palabra («Programación
  con Unity C#», «C# avanzado»). En un `[[wikilink]]` el `#` solo separa un
  título si va pegado a más texto: `[[C#]]`, `[[C##Variables]]`,
  `[[Nota#Título]]`. Un `#` pegado a texto en un nombre («Tema #3») se
  quita al nombrar. La regla vive en `splitWikiTarget` (TS) y
  `links::wiki_file_len` (Rust). Los enlaces Markdown escapan el `#` (`%23`).
  Un nombre con puntos («S.O.L.I.D») se resuelve aunque parezca extensión.
- **`\#` no es etiqueta** (como en Obsidian) y el texto que se leería como
  etiqueta se guarda escapado: antes `\#FF5733` se volvía etiqueta y perdía
  la barra.
- **Importar de Notion**:
  - Los nombres salen del título de cada página (`# Título`), no del nombre
    de archivo de Notion, que pierde caracteres; las carpetas, igual.
  - Notion no escapa el `#` de los enlaces: se prueba la ruta entera y luego
    cortando en cada `#`.
  - Cada bloque de Notion con su equivalente: destacado → `> [!aside] 💡`
    (bloque nuevo de Onyx, con color: `[!aside-blue]`), desplegable →
    `> [!toggle]-`, título desplegable → título (se pliega), columnas →
    `[!multi-column]`, colores de texto y fondo, tareas, ecuaciones,
    marcadores, subrayado. Del export Markdown se recuperan los `<aside>` y
    los desplegables (viñeta + línea de espacios + contenido sangrado).
  - Icono y portada de cada página (solo vienen en el export HTML): los
    iconos de Notion se traducen a Lucide con su color.
  - El orden de las subpáginas (el de sus enlaces en la página) se guarda en
    `order` de `_onyx/config.json`; la barra lateral lo respeta y se cambia
    arrastrando una página al borde de arriba o de abajo de otra.
- **Proyectos**: orden manual arrastrando (abrir uno ya no lo sube),
  descripción, «Abrir en carpeta», portada gris sin color y color propio
  aunque el icono sea una imagen.
- **IA**: interruptor general en Ajustes → IA; apagada no aparece en menús,
  atajos ni paleta.
- **Editor**: la carga de la nota no entra en el historial (Ctrl+Z podía
  dejar la página vacía); Ctrl+A dentro del código elige solo el código;
  pegar en el código no añade ```; copiar un trozo de código copia solo el
  texto; «/co» encuentra «Código» (el menú «/» ordena por relevancia); el
  icono de un enlace a página cambia el icono; la vista previa de enlaces ya
  no parpadea.
- **Grafo**: zona de clic mayor, el nombre del punto señalado encima (no
  bajo el ratón), padres e hijas en colores distintos con leyenda, nombres
  que no se pisan y aristas de subpáginas (opción, activa por defecto).
- **Build local**: `~/Documentos/Programas/Onyx/Onyx.AppImage` con su propio
  lanzador (sin AppImageLauncher, que la movería a `~/Applications`).

## Sexta ronda: enlaces, grafo, bloques anidados y multiselección (2026-10-24)

- **Enlaces importados**: una `#` es parte del nombre si va seguida de fin,
  espacio, `#`, `|`, `/`, `.`, `,`, `;`, `:` o `)` (rutas como
  `Prog/Unity C#/Tipos`). Si una ruta ya no existe se reintenta quitando
  carpetas del principio (`A/B/Nota` → `B/Nota` → `Nota`), en TS y en Rust.
  El importador ya no escapa `#` dentro de etiquetas HTML (`<span style>`).
  Importar en la raíz indexa todo al momento (iconos visibles sin reabrir).
- **Grafo**: tercer color para las nietas; colores de rol en las opciones del
  grafo (rueda de color propia). Los nombres guardan su sitio, toleran
  solapes pequeños, se deslizan y aparecen/desaparecen con fundido, esquivan
  los puntos y llevan halo del color de fondo. El resaltado al señalar se
  anima (smoothstep).
- **Bloques dentro de destacados/citas**: tienen su propio asa (+ y ⋮⋮) un
  poco más adentro; el menú de formato incluye «Convertir en» (cambiar el
  tipo de bloque como en Notion).
- **Portadas**: Colores/Subir/Enlace arriba con más contraste, galerías web
  en su fila; color y degradado propios (rueda, HEX, dirección:
  `gradient:135,#a,#b`); miniaturas más pequeñas y `content-visibility`.
- **Barra lateral**: Ctrl/Mayús+clic eligen varias páginas (borrar, mover,
  arrastrar juntas); soltar tiene en cuenta la fila más cercana y el «+
  Añadir una página» de una sección vacía. Borrar un padre ofrece «borrar
  todo» o «solo esta página» (las hijas suben un nivel).
- **Archivos**: en Linux el arrastre de archivos lo recibe Tauri
  (`tauri.linux.conf.json` con `dragDropEnabled`), porque WebKitGTK solo
  entrega la URL como texto; pegar archivos copiados en el explorador lee el
  portapapeles de GTK (`clipboard_files`), ya que la página no ve las rutas.
- **Fallos de dibujo**: `ErrorBoundary` en la raíz; la pantalla negra del
  selector de iconos venía de `e.currentTarget` nulo en un setState diferido.
- **Iconos de Notion**: son propietarios; el importador los traduce a Lucide.
- **Icono de la app**: gema de Magnific (crédito en Ajustes → Acerca de y en
  el README); fuente en `assets/icon.png`, generado con `tauri icon`.

## Séptima ronda: medios como bloques, menú del bloque y generaciones del grafo (2026-10-24)

- **Audio y vídeo**: WebKitGTK no lleva bien los medios servidos por
  `asset://` (pide trozos, falla y puede colgar la ventana). Los del proyecto
  se leen enteros y se reproducen como blob (`usePlayableUrl`).
- **Medios como bloque** (`components/MediaBlock.tsx`): una línea con solo
  una imagen, PDF, vídeo o audio se marca `is-media-line` (centrada, sin
  cursor de texto) y el asa se alinea con el medio. Formato, compatible con
  Obsidian: tamaño en el texto alternativo (`![foto|400](foto.png)`,
  `|700x400` en PDF), recorte no destructivo como fragmento de medios del W3C
  (`foto.png#xywh=percent:x,y,w,h`) y leyenda en el título del enlace
  (`"Leyenda"`). Al soltar un borde cerca del tamaño original se pega a él.
  Al renombrar o mover archivos, el fragmento del enlace se conserva.
- **PDF**: elegir página, ←/→ con el PDF elegido, abrirlo como página, modo
  oscuro (filtro invertido, se recuerda) y Ctrl+rueda que solo amplía el PDF.
- **Archivos** (.docx, .zip…): el enlace lleva un clip y se abre con su
  programa (`open_vault_file`). Un clic en un enlace lo abre: web en el
  navegador, archivo con su programa, nota en Onyx.
- **Menú del bloque (⋮⋮)**: convertir en y color desplegables, leyenda
  (medios y código), recortar, tamaño original, copiar enlace al bloque
  (`^id` de Obsidian; en el código, `id=` en la línea de apertura; abrir
  `[[Nota#^id]]` lleva a ese bloque y lo resalta), mover a otra página,
  comentar (`%%texto%%`), subir/bajar y eliminar.
- **Cajas de código**: «ajustar líneas» (`wrap` en la línea de apertura),
  leyenda (`caption="…"`), bordes de ensanchar finos que engordan al
  pasar por encima, y el resaltado de varias líneas ya no llega al borde.
  Dentro de destacados y citas también se ensanchan: la caja de fuera crece
  con ellas (`has-wide`, hasta el ancho de la vista) y la de dentro no pasa
  del ancho de su padre.
- **Asa dentro de cajas**: en todo el interior de un destacado mandan los
  controles de sus hijos; los de la caja, solo fuera a su izquierda.
- **Grafo**: parientes por generaciones configurables hacia arriba y hacia
  abajo (hasta 5), paleta nueva (ámbar, verde azulado, azul…), leyenda por
  generación; los nombres no cambian de sitio ni desaparecen hasta llevar
  varios fotogramas sin caber, y se deslizan más suave.
- **Barra lateral**: el pie son tres iconos (GitHub, papelera, ajustes);
  GitHub muestra sin sincronizar, sincronizado, cambios sin subir o cambios
  por traer (con número). Volver a pulsar el grafo vuelve a la página.

## Octava ronda: comentarios en el margen, menú tipo Notion y cajas más finas (2026-10-24)

- **Comentarios**: con el ratón en la mitad derecha de un bloque sale, a su
  derecha, el botón de comentar (en la izquierda sigue el asa + ⋮⋮). Los
  bloques con comentarios llevan una burbuja con cuántos tienen en el margen
  derecho; un clic los lista, deja borrarlos y añadir otro. En el archivo
  siguen siendo `%%texto%%` de Obsidian (en una caja de código,
  `comment="…"` en su línea de apertura).
- **Menú ⋮⋮** como el de Notion: buscador de acciones, el tipo de bloque de
  cabecera, grupos con su atajo y submenús (convertir en, color, mover a)
  que se abren al lado al pasar el ratón; flechas, Intro y → lo recorren.
- **Colores**: cada «A» va en su color (una regla más específica las
  pintaba todas igual) y se pueden añadir colores propios con la rueda
  (se guardan en este equipo; clic derecho quita uno).
- **Cajas de código**: barra horizontal propia, fina, que solo se ve con el
  ratón encima, al escribir o con la caja elegida (la nativa de WebKit a
  veces no se pintaba hasta tocar la caja); los bordes se difuminan cuando
  queda código oculto. Más aire a los lados (también al final del scroll) y
  las asas de tamaño van sobre el borde, no encima del código. Pueden ser
  más estrechas que la página, con imán al ancho normal; el tope deja a la
  derecha sitio para los comentarios y el índice (`--wide-gutter`). El asa
  + ⋮⋮ sigue a la caja cuando se ensancha.
- **Imágenes**: solas en su línea pueden agrandarse más allá de la columna,
  como el código. El recorte de una imagen sin ancho guardado la dejaba sin
  tamaño (el marco no tenía de dónde medirse); ahora mide lo que el trozo
  en la imagen original. Tras recortar, el foco vuelve al editor y Ctrl+Z
  lo deshace (y Ctrl+Z con el foco fuera del texto también deshace).
- **Scroll suave**: el zoom con Ctrl+rueda tenía un oyente de la rueda en
  toda la ventana que obligaba a desplazar en el hilo principal (a
  saltos); ahora solo se pone con Ctrl pulsado. En Linux se activa además
  el desplazamiento suave de WebKitGTK, y el índice lee la sección visible
  una vez por fotograma. Las líneas del índice ya no se aprietan.
- **Archivos**: se arrastran tal cual a la página (en su propia línea si es
  un medio); clic derecho abre un menú pequeño con insertar, abrir,
  renombrar, ver detalles y papelera.
- **Renombrar** (menú ⋯ o F2): en la propia ruta de la barra superior, con
  el campo resaltado, en vez de en la barra lateral, lejos del botón.
- **Proyecto**: cambiarle el nombre renombra también su carpeta (se cierra,
  se mueve con su caché y se vuelve a abrir en la ruta nueva).

## Novena ronda: revisión para la 1.0 (2026-11-01)

Análisis completo y lo que falta en [`HACIA-1.0.md`](HACIA-1.0.md).

- **Índice**: `notes_fts` no indexa `path`, así que borrar la versión
  anterior de una nota recorría la tabla entera (indexar era cuadrático: 7,6 s
  con 5.000 notas). Ahora `fts_rows(path → rowid)`: 0,23 s. Si el índice está
  dañado al abrir o al indexar, se borra y se rehace (es caché, regla 4).
- **Guardado**: `atomic_write` hace `sync_all` antes de renombrar y reintenta
  el renombrado si Windows devuelve «acceso denegado» (antivirus, OneDrive);
  también los movimientos de `relocate`.
- **Escritorio**: instancia única (`tauri-plugin-single-instance`) y ventana
  recordada (`tauri-plugin-window-state`, sin visibilidad ni decoraciones; el
  tamaño inicial solo se calcula la primera vez).
- **Buscar en la nota**: Ctrl+F / Ctrl+H (`findReplace.ts`, decoraciones de
  ProseMirror, coincidencias por bloque; reemplazar todas es un solo paso de
  deshacer).
- **Tablas**: barra con filas/columnas a cada lado y borrar
  (`tableEdit.ts`); la alineación GFM de cada columna se desplaza con ella.
- El asa y las burbujas de comentarios siguen a la caja mientras se
  redimensiona (ResizeObserver sobre el bloque).

## Décima ronda: lo que faltaba para la 1.0 (2026-11-01)

- **Registro**: `tauri-plugin-log` a la carpeta de registros del sistema
  (`onyx.log`, 2 MB y una copia anterior). Van los `eprintln!` de antes, los
  errores de disco de los comandos (`code == "io"`; los demás son avisos
  esperables), los pánicos y los errores de la interfaz sin capturar
  (`client_log`). *Acerca de › Abrir registros*.
- **Licencias**: `scripts/licenses.mjs` genera
  `apps/desktop/public/third-party-licenses.txt` (crates normales de
  onyx-desktop en todas las plataformas + paquetes JS de producción; MIT
  elegida en las licencias dobles; textos iguales una sola vez; UnRAR con su
  licencia). `release.sh` lo regenera y se para si cambió sin commitear.
- **Windows en CI**: el workflow *Release* pasa `cargo test --workspace` y
  `pnpm test` en Windows antes de compilar (solo al publicar, para no gastar
  minutos en cada push).
- **Privacidad**: lo que sale a internet, explicado en *Acerca de*; la
  búsqueda de versiones al abrir se puede apagar (`onyx.updates.auto.off`).
- **Atajos**: `shortcuts.ts` (lista a mano: si se añade un atajo, va ahí) y
  *Ajustes › Atajos de teclado*, también desde la paleta.
- **Corrector en Linux**: WebKitGTK lo trae apagado; se activa con el idioma
  del sistema y el inglés (`spell_languages`). Hacen falta los diccionarios
  de hunspell del sistema.
- **Tablas**: alinear la columna (se ve en el editor con decoraciones y se
  guarda como `| :-: |`), mover filas y columnas (la cabecera se queda
  arriba), ordenar por la columna (números como números, vacías al final).
  No hay anchos de columna ni arrastrar: GFM no guarda anchos, y mover desde
  el menú cubre lo de arrastrar sin otro modo de interacción.
- **Barra lateral**: `Sidebar` cambia las funciones que recibe por unas fijas
  (que llaman a la última) y el resto va memorizado; `useSync` devuelve el
  mismo objeto mientras nada cambie. Escribir y guardar ya no la redibuja.
- **Accesibilidad**: foco visible con teclado en todos los controles,
  `prefers-reduced-motion`, nombres en los diálogos y en los botones de
  icono, `aria-level`/`aria-selected` en el árbol. Contraste: sepia y nord
  subidos a 4,5:1; el texto blanco del botón principal del tema oscuro queda
  en 3,3:1 (vale para controles, no para texto pequeño) y no se ha cambiado
  porque cambia el aspecto.

## Correcciones tras la décima ronda (2026-11-03)

- **Desplegables**: `popover.ts` recuerda el botón que abrió cada menú
  (`currentOpener`); un clic en él cierra el menú y se come ese clic
  (`closeOutside`), en vez de cerrarlo y volver a abrirlo. Lo usan
  `useOutsideClose`, el selector de iconos, el menú de propiedades, el ⋯ de
  la barra lateral y el de los destacados.
- El índice de la derecha, desplegado, queda por encima de los botones del
  margen (comentar).
- **Android**: libc++ estática (la app se cerraba al abrir) y comprobación de
  símbolos en `build-android.sh`; iconos regenerados con margen (ver
  `MOVIL.md`). El APK publicado de la 0.2.0 no arranca.
- **Caché de compilación**: `[profile.dev]` sin información de depuración de
  las dependencias y `scripts/limpiar-cache.sh` (tope de 12 GB, lo ejecuta
  `build-local.sh`).

- **Sincronización sin tokens**: el panel es un asistente de dos pasos
  (conectar la cuenta → crear el repositorio privado del proyecto), como un
  GitHub Desktop pequeño. Conectar usa el *Device Flow* de GitHub: Onyx abre
  el navegador con el código ya copiado y el usuario solo pulsa «Authorize».
  Git se activa solo; al elegir el repositorio se activa también la
  sincronización automática; tras sincronizar se dice qué pasó («Sincronizado
  con GitHub», «Versión guardada en este equipo»…). El token, otra URL y
  «solo en este equipo» quedan en *Opciones avanzadas*. Hace falta una app
  OAuth de GitHub con Device Flow: su Client ID es público y va en
  `BUILTIN_CLIENT_ID` (`src-tauri/src/sync.rs`) o en la variable
  `ONYX_GITHUB_CLIENT_ID`; sin él, la build cae al token. El nombre del
  repositorio se limpia (`Diseño & Código` → `Diseno-Codigo`) y si ya existe
  se prueba `-2`, `-3`…
- El asistente solo se abre con el botón de la nube; *Ajustes ›
  Sincronización* tiene los mismos controles en su sitio (estado, cuenta con
  «Cerrar sesión», repositorio con «Abrir en GitHub»/«Cambiar», automática
  y cada cuánto). Botón «Iniciar sesión con GitHub» con el logo (Octicons,
  MIT). El código se copia con el portapapeles del sistema en Linux
  (`copy_text`: WebKitGTK no deja escribir fuera del clic) y el botón dice
  «¡Copiado!» solo si de verdad se copió.
- **Repositorio borrado**: si sincronizar falla contra un remoto de GitHub,
  se le pregunta a la API si existe; si no (borrado o de otra cuenta), el
  error es `sync_remote_gone`: la nube lo marca, la automática para y el
  panel ofrece crear uno nuevo, usar otro tuyo o desconectarlo
  (`sync_remove_remote`, el historial se queda). «Eliminar en GitHub…»
  desconecta y abre los ajustes del repositorio en GitHub: borrarlo desde
  Onyx exigiría pedir el permiso `delete_repo` (borrar cualquier repositorio
  de la cuenta) a todos los usuarios.
- **Inicio**: Ajustes también sin proyecto (solo los de la app: idioma,
  apariencia, cuenta de GitHub, IA, atajos, acerca de). «Clonar desde
  GitHub» lista tus repositorios si la cuenta está conectada (o inicia
  sesión ahí mismo); sin campo de token.

## Reglas del repositorio

- El IPC va tipado: los tipos compartidos se exportan con ts-rs
  (`cargo test --workspace` regenera `packages/format/src/generated/`).
- Cambios que toquen Rust: `cargo test --workspace`, `cargo clippy` y
  `cargo fmt` en verde.
- Cambios que toquen formato/editor: `pnpm test` en verde. El corpus
  `packages/format/fixtures/vault/` (notas reales estilo Obsidian) debe
  abrirse y guardarse **byte a byte idéntico**, también a través del esquema
  real del editor (`apps/desktop/src/editorSchema.test.ts`).
- Probar la UI sin Tauri: `pnpm web:dev` y abrir `/dev/mock.html` (backend
  simulado en memoria con el corpus de notas). `pnpm e2e` la recorre con
  Playwright.
- Todo se desarrolla móvil-ready: sin dependencias solo-escritorio.

## Carpetas de proyecto con nombres repetidos (2026-11-11)

Crear, clonar o renombrar un proyecto hacia una carpeta que ya existe no
falla ni se mezcla: se usa «Nombre 2», «Nombre 3»… (`free_folder` en
`src-tauri/src/lib.rs`) y la app avisa de cómo quedó. Al renombrar, el
proyecto pasa a llamarse como su carpeta, para que nombre y carpeta no se
separen. Si el nombre guardado y la carpeta ya no coinciden (proyectos
renombrados antes de que el nombre moviera la carpeta), confirmar el título
en el inicio la renombra.

