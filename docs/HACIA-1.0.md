# Hacia Onyx 1.0 (revisión del 2026-11-01)

Análisis de lo que falta para llamar 1.0 a Onyx de escritorio: qué está roto
o es frágil, qué falta que se espera de una app de notas «terminada» y qué
puede esperar a después. Se revisaron el núcleo (guardado, índice, renombrados),
la sincronización, la seguridad, el rendimiento con proyectos grandes y la
publicación, además de usar la app con el backend simulado.

**Veredicto:** en funciones, Onyx ya está a la altura de una 1.0. Tras la
décima ronda (abajo) solo queda probar en un Windows real y publicar: la
última versión pública es la 0.2.0 (24-oct) y las rondas de mejoras
siguientes aún no han llegado a nadie.

## Corregido en esta revisión

| Problema | Qué pasaba | Arreglo |
| --- | --- | --- |
| **Índice lento (grave)** | Abrir por primera vez un proyecto de 5.000 notas tardaba **7,6 s** en indexar; con 20.000, minutos. Mientras tanto no se guardaba ni se buscaba. Cada nota recorría la tabla de búsqueda entera para borrar su versión anterior. | Tabla de filas por ruta: **0,23 s** con 5.000 notas y **1 s** con 20.000. Guardar una nota en un proyecto grande también es más rápido. |
| **Índice dañado** | Si el índice se corrompía (corte de luz), el proyecto no se abría. | El índice es caché: se borra y se rehace solo. |
| **Guardado frágil** | El archivo temporal no se escribía en disco antes de renombrarlo (un apagón podía dejar la nota vacía). En Windows, un antivirus u OneDrive con la nota abierta un instante hacía fallar el guardado o un renombrado. | `sync_all` antes de renombrar; reintentos breves si Windows da «acceso denegado»; el temporal se limpia si algo falla. |
| **Dos Onyx a la vez** | Abrir Onyx otra vez creaba un segundo proceso escribiendo el mismo proyecto. | Instancia única: abrirlo otra vez trae la ventana que ya hay. |
| **Ventana** | Siempre se abría con el mismo tamaño, centrada y sin maximizar. | Recuerda tamaño, posición y si estaba maximizada. |
| **Sin buscar en la nota** | No había Ctrl+F (en Tauri no existe el de un navegador). | **Ctrl+F** busca en la nota (resalta todas y salta con Intro / Mayús+Intro, distingue mayúsculas si se quiere). **Ctrl+H** reemplaza una o todas (un solo Ctrl+Z). |
| **Tablas a medias** | Solo se podían crear; no había forma de añadir columnas ni de borrar filas o columnas. | Barra de la tabla al poner el cursor en ella: filas encima/debajo, columnas a cada lado, borrar fila, columna o tabla. La alineación de cada columna se mueve con ella. |
| **Asa al redimensionar** | El + y los 6 puntos se quedaban en el sitio viejo mientras se ensanchaba una caja de código o una imagen. | Siguen a la caja en vivo (y las burbujas de comentarios también). |
| Pequeño | Los fondos de bloque y los marcadores se recalculaban en cada movimiento del cursor. | Solo al cambiar el texto. |

## Antes de publicar la 1.0 (imprescindible)

1. **Probar en Windows de verdad.** Hecho en el CI: el workflow *Release*
   pasa los tests de Rust y TS en Windows antes de compilar. Falta la pasada
   a mano en un Windows (la build de prueba sale del workflow *Release*
   lanzado a mano, en sus artefactos):
   - instalar encima de la 0.2.0;
   - renombrar el proyecto con su carpeta abierta en el Explorador: debe dar
     un error claro y seguir abierto;
   - arrastrar archivos desde el Explorador y pegar imágenes;
   - sincronizar con GitHub (inicio de sesión, conflicto);
   - nombres raros: `CON`, acentos, rutas largas;
   - abrir Onyx dos veces (debe traer la ventana que ya hay);
   - *Ajustes › Acerca de › Abrir registros* abre la carpeta con `onyx.log`.
2. **Publicar.** Subir la versión a `1.0.0` (`tauri.conf.json`,
   `src-tauri/Cargo.toml`, `package.json`) y ejecutar `scripts/release.sh`.
   Las copias instaladas (Windows y Linux) se actualizan solas: el aviso
   sale unos segundos después de abrir Onyx, o en *Ajustes › Acerca de ›
   Buscar actualizaciones*.
3. **Firma del instalador de Windows (decisión tuya).** Sin firma, Windows
   SmartScreen avisa («Windows protegió su PC») en la primera instalación;
   las actualizaciones automáticas no pasan por ese aviso. Opciones: Azure
   Trusted Signing (unos 10 US$/mes) o un certificado OV. Se puede publicar
   la 1.0 sin firma y añadirla después.

## Hecho en la décima ronda

| | Qué hay ahora |
| --- | --- |
| **Registro de errores** | `onyx.log` en la carpeta de registros del sistema (2 MB, con una copia anterior): avisos del núcleo, errores de disco, pánicos y errores de la interfaz. *Acerca de › Abrir registros*. |
| **Licencias de terceros** | `scripts/licenses.mjs` reúne las de 576 crates y 275 paquetes JS (UnRAR incluido) en `third-party-licenses.txt`; se ven y se buscan en *Acerca de*. `release.sh` lo regenera. |
| **Tablas, segunda parte** | Alinear la columna (se ve y se guarda), mover filas y columnas, ordenar por una columna. Sin anchos de columna (GFM no los guarda) ni arrastrar (el menú ⋯ lo cubre). |
| **Barra lateral** | Ya no se redibuja al escribir ni al guardar: solo cuando cambian sus datos. |
| **Atajos de teclado** | *Ajustes › Atajos de teclado*, y en la paleta (Ctrl+P → «Atajos»). |
| **Corrector en Linux** | Activado en WebKitGTK, con el idioma del sistema y el inglés. Necesita los diccionarios (`hunspell-es_es`, `hunspell-en_us` en Arch). |
| **Accesibilidad** | Foco visible con el teclado en todos los controles, animaciones reducidas si el sistema lo pide, diálogos y botones de icono con nombre, árbol con nivel y selección para lectores de pantalla; contraste de sepia y nord corregido. |
| **Privacidad** | *Acerca de* explica cuándo se conecta Onyx a internet; buscar versiones al abrir se puede apagar. Sin telemetría. |

Pendiente a propósito: el botón principal del tema oscuro (blanco sobre
violeta) tiene un contraste de 3,3:1, suficiente para controles pero no para
texto pequeño. Pasarlo a texto oscuro cambia el aspecto; queda a tu elección.

## Auditoría de producto (2026-11-11)

Repaso de todo lo que hay, pensando en un producto terminado: qué falta,
qué sobra y qué cuesta más de lo que debería.

### Hecho en esta ronda

| | Qué hay ahora |
| --- | --- |
| **Duplicar** | Menú … de la página y clic derecho en la barra lateral: «Nombre (copia)», con el mismo contenido, y se abre. |
| **Mover a…** | Elegir el destino buscando por nombre (o «Primer nivel»), también con varias páginas elegidas. Avisa dónde quedó, con «Deshacer». En el móvil era la única forma cómoda: arrastrar en el árbol no lo es. |
| **Buscar en el contenido** | Abrir un resultado abre la barra de buscar de la nota con lo que coincidió, ya resaltado. Antes se abría la nota arriba del todo. |
| **Palabras y lectura** | El pie del menú … cuenta palabras, caracteres y minutos de lectura; con texto seleccionado, los de la selección. |
| **Barra de edición del móvil** | Encima del teclado: deshacer, rehacer, «/», títulos, negrita, cursiva, tachado, tareas, listas, sangría y ocultar el teclado. No quita el foco (el teclado no parpadea). |
| **Textos del móvil** | Sin «clic derecho» ni «arrastra» donde no se puede: favoritos, archivos, tablero. |
| **Primeros pasos** | Un proyecto vacío empieza con una página para marcar que enseña lo que no se ve (menú /, [[enlaces]], búsqueda, historial, sincronización). Se puede desmarcar al crearlo. |
| **Ancho por página** | Menú … → *Ancho completo* / *Texto pequeño*. Se guarda como `cssclasses` en el frontmatter (como Obsidian), así lo respetan Obsidian y los fragmentos CSS. |
| **Carga** | Diálogos y vistas pesadas (grafo, PDF, historial, ajustes, IA, importar, exportar, tareas, papelera, conflictos) se cargan al abrirlos. Sin sourcemaps en la build (eran ~25 MB dentro del binario). |
| **Bloquear una página** | Menú … → *Bloquear página*: solo lectura (texto, título, asas de bloque, tablas). Se guarda como `locked: true` en el frontmatter (sigue a la página al moverla o sincronizarla); el aviso «Bloqueada» la desbloquea. |
| **Menciones con @** | `@` ofrece fechas (hoy, mañana, ayer, «vie» → el próximo viernes, `24/12`, `2026-12-24`) y páginas. Una página queda como `[[enlace]]`; una fecha, con el diario activado, enlaza a la nota de ese día (al abrirla se crea con su plantilla) y, sin diario, queda escrita. No salta con correos (`ana@correo`). En el móvil, botón @ en la barra de edición. |
| **Paleta y atajos** | En la paleta (Ctrl+P): Mover a…, Duplicar, Bloquear/Desbloquear y Ancho completo. *Mover a…* también con Ctrl+Shift+M; `@` y Ctrl+Shift+M en *Ajustes › Atajos*. |
| **Pestañas** | Ctrl+clic o clic central en un enlace o en la barra lateral (o su menú → *Abrir en una pestaña nueva*) abre otra pestaña. Ctrl+T nueva, Ctrl+W cerrar, Ctrl+Mayús+T reabrir la cerrada, Ctrl+Tab y Ctrl+1…9 para cambiar. La barra solo aparece con dos o más, y no existe en el móvil. Renombrar o mover una página actualiza sus pestañas. Se ordenan arrastrando y cada proyecto las recuerda al reabrirlo. Cada una tiene su Atrás/Adelante (también con Alt+flechas y los botones del ratón); al reabrir una cerrada vuelve con el suyo. |
| **Al abrir un proyecto** | Vuelve a lo último que tenías abierto (pestañas incluidas). *Ajustes › General › Al abrir un proyecto* permite elegir Inicio, como antes. |
| **Errores corregidos** | La barra de buscar decía «Sin resultados» en su primera búsqueda aunque los hubiera. El menú «/» se salía por la derecha y en el móvil movía la página de lado. |

### Siguiente, por orden de valor

1. **Notas muy largas.** Medido (2026-11-18): con ~400 bloques cada tecla
   cuesta 13,5 ms (cabe en un fotograma); crece en línea recta, ~60 ms con
   3.000. El coste está repartido: ~14 ms redibujar el documento, ~16 ms
   otros cálculos y ~30 ms maquetar y estilos. `content-visibility` en los
   bloques lejanos solo quita ~14 ms a 3.000 bloques; lo de verdad sería
   virtualizar el editor, que no compensa para notas tan raras.
2. **highlight.js bajo demanda** (484 KB del paquete principal). El
   resaltado es síncrono dentro del editor: cargarlo después obliga a
   repintar los bloques de código al llegar. Desde el disco local la
   ganancia es pequeña.

## Estabilidad y compatibilidad (2026-11-18)

Revisión pensando en «que no falle en ningún equipo donde se instale».

| Riesgo | Qué pasaba | Ahora |
|---|---|---|
| **Guardar falla** (disco lleno, archivo bloqueado) | Solo un mensaje en la consola: se seguía escribiendo sin que llegara al disco. | Aviso con el motivo y reintento solo (2 s, 4 s… hasta 30 s). |
| **Cerrar con algo sin guardar** | Si el guardado fallaba, se cerraba igual. | No se cierra y dice por qué (también si el disco no responde en 15 s); cerrar otra vez sí sale. |
| **Android mata la app en segundo plano** | Lo escrito en los últimos 0,7 s podía perderse. | Se guarda al pasar a segundo plano o al dejar la ventana. |
| **Atrás de Android** | Con un diálogo abierto se navegaba por debajo. | Cierra lo de encima (barra lateral, diálogo, menú), luego vuelve y al final sale. |
| **Un bloque o una vista que falla al dibujarse** | Tiraba toda la app; al reabrir volvía a la misma página y a fallar. | El bloque queda en un aviso con su texto; la vista, con la barra lateral y «Ir a Inicio». |
| **Cerrojos envenenados** (Rust) | Un pánico con el índice bloqueado dejaba inutilizadas las búsquedas hasta reiniciar. | `parking_lot`: sin envenenamiento. 20 000 textos al azar no hacen entrar en pánico al análisis de notas. |
| **Vigilancia de archivos** | Tras un error (cola desbordada) dejaba de ver cambios de fuera para toda la sesión; si no podía empezar, el proyecto no abría. | Sigue y repasa el vault; sin vigilancia, el proyecto abre igual. |
| **Carpeta sin permiso** | La lista de páginas salía vacía (p. ej. `System Volume Information` en la raíz de un disco). | Se salta esa carpeta. |
| **Mayúsculas** | En Linux se podían crear «Nota» y «nota»; en Windows y macOS son el mismo archivo y al sincronizar una tapaba a la otra. | Se tratan como el mismo nombre. |
| **Git en Windows** | Con Git para Windows instalado (`core.autocrlf=true`) cada nota parecía cambiada; las rutas de Notion > 260 caracteres fallaban. | Cada vault fija `core.autocrlf=false` y `core.longpaths=true`. |
| **Git en USB o carpetas de red** | libgit2 se negaba a abrir un repositorio cuyo «dueño» no es el usuario (FAT, exFAT, red). | Sin esa comprobación (la carpeta la elige el usuario). |
| **Red colgada** | La sincronización podía esperar para siempre. | 15 s para conectar, 60 s sin datos. |
| **Certificados en Android 14+** | Se leían los de fábrica. | Los actualizables (módulo de Conscrypt). |
| **Índice dañado en Windows** | Rehacerlo no podía borrar el archivo abierto. | Se cierra antes. |
| **Webview antiguo** (Android sin actualizar, WebKitGTK viejo) | Pantalla en blanco sin explicación; los PDF fallaban (pdf.js exige APIs muy nuevas). | `compat.js` dice qué actualizar; pdf.js «legacy»; `-webkit-backdrop-filter`. |

Ya estaba bien: escritura atómica con reintentos en Windows, nombres
prohibidos y reservados, índice dañado al abrir, NVIDIA + Wayland, AppImage
sin `libfuse2`, WebView2 (el instalador lo descarga si falta), tiempos
límite de las peticiones HTTP, sin consolas en Windows.

## Pulido de uso (2026-11-27)

- Android 15+ dibuja de borde a borde: `MainActivity.kt` mide barras y
  cámara y las pasa a la página (`OnyxAndroid.insets()`, evento
  `onyx-insets` → `--safe-*`). Icono adaptable con degradado.
- «Todos los proyectos» en el selector de proyecto (salir de uno en el móvil);
  la sincronización muestra su nombre y un acceso a sus ajustes.
- Vista previa de enlaces pegada al enlace al hacer scroll; el salto a una
  sección se consume una vez (abrir la página de nuevo empieza arriba).
- Selección de bloques con un solo tinte, también sobre tarjetas y medios.
- Arrastrar bloques (asa ⋮⋮) a una página de la barra lateral, a un enlace
  o a una página incrustada los mueve al final de esa página (`blockDrag.ts`).
- Selector de iconos: no se cierra al elegir; las marcas (≈5 MB) solo en su
  pestaña; el resto se precarga con la app ociosa.
- `target/`: sin `staticlib` (solo iOS) y `limpiar-cache.sh` borra
  compilaciones superadas (11 GB → 6 GB).
- Pendiente de comprobar en un teléfono real: márgenes, icono y Atrás.

## Diseño y actualizaciones (2026-12-04)

- Actualizaciones: aviso, instalación sola o `onyx update` (ver DECISIONES).
- Tareas: casilla propia, fechas legibles («mañana»; con el cursor en la tarea,
  la fecha escrita) y hechas tachadas. El archivo no cambia.
- Títulos de varias líneas, letra Inter incluida, tema «Sistema» por defecto.
- Diálogos: Esc, foco dentro y vuelta al cerrar (`dialogs.ts`).
- La búsqueda encuentra las bases de datos; Intro tras nombrar una página la abre.
- Móvil: un «…» grande por fila, menú de formato y comentarios dentro de la pantalla.
- Inicio enseña las tareas de hoy y las vencidas; los tableros tienen su icono;
  el título va a la misma altura y tamaño en todas las pantallas.
- Estados de las bases de datos con color; galería sin huecos vacíos; diagramas
  con los colores del tema; panel de archivos por encima si hay poco ancho.
- Borrar una página sin subpáginas no pregunta: va a la papelera y se deshace.
- Los textos dicen «proyecto», «página» y «borrar» (antes también vault, nota y eliminar).
- No se cambia: abrir una carpeta crea su página (las carpetas son páginas).
- Pendiente: probar la actualización en un teléfono real.

## Revisión final para la 1.0 (2026-12-23)

Repaso de lo que puede costar notas: guardado, cambios de fuera de Onyx,
importación de Notion, historial, papelera y `.md` sueltos. También la
actualización desde la 0.4.0 publicada, Android y el tema oscuro.

| Riesgo | Qué pasaba | Ahora |
|---|---|---|
| **Nota que no es UTF-8** (Latin-1 de otro programa) | Fallaba al leerse y el editor quedaba vacío, invisible pero editable: lo tecleado la sustituía, sin pasar por el historial (que solo guarda texto). | La vista dice que no es UTF-8 y que el archivo sigue intacto, con «Reintentar». `write_note`/`write_text` no escriben encima de un archivo que no es UTF-8. Si la carga falla, por la causa que sea, solo lectura. |
| **Cambio de fuera mientras se escribe** | Se guardaba lo del editor encima (lo de fuera sí quedaba en el historial) sin decir nada. Si se deshacía lo propio, la página no se recargaba. | Aviso con un botón al historial; con nada propio que guardar, se carga lo de fuera. |
| **Nota que es un enlace simbólico** | El guardado atómico sustituía el enlace por una copia; el original no cambiaba. | Se escribe en el destino y se conservan los permisos. |
| **Importar de Notion** | Un `_onyx/config.json` que no era JSON válido se sustituía por uno nuevo (solo con el orden de lo importado). | No se toca; se pierde solo el orden de lo importado. Escritura atómica. |
| **Textos** | Etiquetas de accesibilidad fijas en español o con símbolos (volumen, brillo, zoom del PDF, profundidad del grafo, quitar un valor) y teclas «Mayús»/«Supr» en inglés. | En el idioma de la interfaz. |

Ya estaba bien: escritura atómica con `sync_all`, historial forzado cuando
lo de disco vino de fuera, papelera con índice y restauración a su sitio,
renombrados que reescriben enlaces de forma transaccional, `.md` sueltos que
comprueban la huella antes de guardar y conservan BOM, CRLF y permisos, y la
importación de Notion sin pisar nada del proyecto. El tema oscuro se repasó
pantalla a pantalla (editor, bloques especiales, tablero, grafo, ajustes,
diálogos) sin nada que corregir.

Para la 1.0 se decide: la pasada a mano en un Windows real no se puede hacer
ahora y no bloquea (el CI pasa las pruebas en Windows; las notas de la
versión lo dicen). Android sale como «vista previa».

## Después de la 1.0

- Vista fuente opcional (regla de oro 2: nunca por defecto).
- Fusión por bloques en la sincronización (hoy por líneas, que ya funciona
  bien con el diff mínimo).
- Android sigue siendo una beta: misma app, sin la pasada de pruebas del
  escritorio. Para la 1.0, presentarla como «vista previa».
- La exportación «compatible con GitHub» ya existe: *Exportar › Markdown*
  pasa los `[[enlaces]]` a enlaces normales con la ruta del archivo.

## Medidas (2026-11-01)

Núcleo en Rust (`--release`), proyecto generado con notas de unos 2 KB, en
50 carpetas, con enlaces, etiquetas y tareas:

| | 5.000 notas | 20.000 notas |
| --- | --- | --- |
| Listar notas | 7 ms | 25 ms |
| Indexado inicial (antes) | 7,6 s | ≈ 2 min (estimado) |
| Indexado inicial (ahora) | 0,23 s | 1,0 s |
| Reabrir sin cambios | 1,4 ms | 5,8 ms |
| Buscar | 4 ms | 14 ms |
| Renombrar una nota (reescribe enlaces) | 24 ms | 92 ms |

Interfaz (backend simulado con `?bulk=5000`): escribir cuesta 1,2 ms por
tecla. La barra lateral solo dibuja las carpetas abiertas (unas 120 filas).
