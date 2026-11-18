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
