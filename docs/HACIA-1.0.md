# Hacia Onyx 1.0 (revisión del 2026-11-01)

Análisis de lo que falta para llamar 1.0 a Onyx de escritorio: qué está roto
o es frágil, qué falta que se espera de una app de notas «terminada» y qué
puede esperar a después. Se revisaron el núcleo (guardado, índice, renombrados),
la sincronización, la seguridad, el rendimiento con proyectos grandes y la
publicación, además de usar la app con el backend simulado.

**Veredicto:** en funciones, Onyx ya está a la altura de una 1.0. Lo que la
separa es sobre todo publicar y probar: la última versión pública es la
0.2.0 (24-oct) y las seis rondas de mejoras siguientes no han llegado a
nadie, y Windows nunca ha pasado los tests.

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

1. **Publicar.** Subir la versión a `1.0.0` (`tauri.conf.json`,
   `src-tauri/Cargo.toml`, `package.json`) y ejecutar `scripts/release.sh`.
   Las copias instaladas (Windows y Linux) se actualizan solas: el aviso
   sale unos segundos después de abrir Onyx, o en *Ajustes › Acerca de ›
   Buscar actualizaciones*.
2. **Probar en Windows de verdad.** El CI solo prueba en Linux y el workflow
   de publicación solo *compila* Windows: los tests de Rust nunca han corrido
   en Windows. Propuesta: añadir `cargo test --workspace` en `windows-latest`
   al workflow *Release* (solo gasta minutos al publicar). Y una pasada a mano
   en un Windows:
   - instalar y actualizar desde la 0.2.0;
   - renombrar el proyecto con su carpeta abierta en el Explorador: debe dar
     un error claro y seguir abierto;
   - arrastrar archivos desde el Explorador y pegar imágenes;
   - sincronizar con GitHub (inicio de sesión, conflicto);
   - nombres raros: `CON`, acentos, rutas largas.
3. **Registro de errores en un archivo.** En Windows la app no tiene consola:
   los avisos internos (`eprintln!`) se pierden. Si un proyecto no se reabre
   o falla el índice, no queda rastro. Propuesta: `tauri-plugin-log` a la
   carpeta de registros y un botón «Abrir registros» en *Ajustes › Acerca de*.
4. **Licencias de terceros.** *Acerca de* acredita los iconos, pero una 1.0
   distribuida debe incluir los avisos de licencia de lo que lleva dentro:
   - TipTap, KaTeX, Mermaid, abcjs, Tabler y Phosphor (MIT); Lucide (ISC);
     Simple Icons (CC0);
   - las crates de Rust;
   - UnRAR, que tiene licencia propia: permite extraer, no crear RAR.

   Se pueden generar con `cargo about` y `license-checker` y enlazarlos desde
   *Acerca de*.
5. **Firma del instalador de Windows (decisión tuya).** Sin firma, Windows
   SmartScreen avisa («Windows protegió su PC») en la primera instalación;
   las actualizaciones automáticas no pasan por ese aviso. Opciones: Azure
   Trusted Signing (unos 10 US$/mes) o un certificado OV. Se puede publicar
   la 1.0 sin firma y añadirla después.

## Muy recomendable (1.0 o 1.0.x)

- **Tablas, segunda parte:**
  - alinear columnas desde la interfaz;
  - mover filas y columnas arrastrando;
  - redimensionar columnas (hoy desactivado porque GFM no guarda anchos);
  - ordenar por una columna.
- **Barra lateral con proyectos grandes:** con 5.000 páginas, cada cambio
  del estado de guardado («Guardando…», «Guardado») redibuja la barra lateral
  entera. Son unos 50 ms en modo desarrollo; la build real tarda menos, pero
  en equipos lentos se notará al escribir. Arreglo: filas del árbol
  memorizadas (`React.memo` y funciones estables) o árbol virtual.
- **Lista de atajos de teclado:** hay muchos (Ctrl+K, Ctrl+P, Ctrl+/,
  Ctrl+D, Ctrl+Shift+↑/↓, F2, Ctrl+J, Ctrl+G, Ctrl+F/H…) y ninguna pantalla
  los muestra. Añadir *Ajustes › Atajos* y un comando en la paleta.
- **Corrector ortográfico en Linux:** el editor lo pide (`spellcheck`) y en
  Windows funciona, pero WebKitGTK necesita activarlo y elegir idiomas
  (`set_spell_checking_enabled` y `set_spell_checking_languages`). Sin
  comprobar en tu equipo.
- **Accesibilidad:** el menú del bloque y la paleta van bien con teclado;
  falta una auditoría de verdad (foco visible en todos los controles, lector
  de pantalla en la barra lateral y los diálogos, contraste de cada tema).
  No la he hecho a fondo.
- **Privacidad, en un sitio:**
  - las vistas previas de enlaces y las portadas de galerías salen a
    internet;
  - todo lo demás es local y no hay telemetría.

  Conviene decirlo en *Acerca de* y permitir apagar las vistas previas.

## Después de la 1.0

- Exportación «compatible con GitHub» (wikilinks → `[texto](ruta.md)`),
  prevista desde el principio.
- Menciones con `@` (páginas y fechas, como en Notion).
- Vista fuente opcional (regla de oro 2: nunca por defecto).
- Fusión por bloques en la sincronización (hoy por líneas, que ya funciona
  bien con el diff mínimo).
- Android sigue siendo una beta: misma app, sin la pasada de pruebas del
  escritorio. Para la 1.0, presentarla como «vista previa».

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
