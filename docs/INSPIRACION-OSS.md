# Qué aprender de otros proyectos de código abierto

Diciembre de 2026. Revisé el código (no solo la web) de las apps de notas
abiertas más parecidas a Onyx y lo comparé con el de Onyx. Cada idea dice de
dónde sale, si Onyx ya lo tiene y cuánto costaría.

| Proyecto | Por qué mirarlo |
| --- | --- |
| [Notesnook](https://github.com/streetwriters/notesnook) | TipTap (como Onyx) dentro de un WebView en el móvil |
| [Joplin](https://github.com/laurent22/joplin) | Sincronización, historial y Android maduros |
| [obsidian-git](https://github.com/Vinzent03/obsidian-git) | Sincronizar un vault con Git, como Onyx |
| [AppFlowy Editor](https://github.com/AppFlowy-IO/appflowy-editor) | Editor de bloques pensado de verdad para el móvil |
| [Outline](https://github.com/outline/outline) | ProseMirror muy pulido |
| [Trilium](https://github.com/TriliumNext/Trilium) | Navegar árboles grandes de notas |
| [SiYuan](https://github.com/siyuan-note/siyuan) | Instantáneas y sincronización propias |
| [HelixNotes](https://dev.to/arkhost/why-i-built-helixnotes-a-local-first-markdown-notes-app-3n0f) | Tauri 2 + TipTap 3 + Android, la pila de Onyx |

## 1. Fallos de Onyx que salieron al comparar

**El historial de versiones se pierde al renombrar o mover una página.**
Onyx guarda las copias por ruta (`history/<ruta>.md/…`) y ni renombrar ni
mover las llevan consigo: la página renombrada empieza con el historial vacío
y las copias viejas quedan huérfanas. Joplin las guarda por identificador de
nota, que no cambia. Arreglo: mover la carpeta del historial en `rename_note`
y `move_page` (y en las subpáginas que se mueven con ellas). *Coste: bajo.*

**La sincronización automática solo corre al abrir y cada 10 minutos.** Si
escribes en el teléfono y cierras la app, los cambios no suben hasta la
próxima vez que la abras; si vuelves a la app tras horas, ves lo viejo hasta
que salte el temporizador. obsidian-git sincroniza unos segundos después de
dejar de editar (`autoBackupAfterFileChange`) y recuerda la hora de la
última vez aunque se reinicie; Joplin sincroniza al volver a la app.
Propuesta: sincronizar ~30 s después del último cambio guardado, al volver a
la app y al pasarla a segundo plano (en Android hay unos segundos para
subir). *Coste: bajo.*

## 2. Móvil

**Que el cursor nunca quede detrás del teclado ni de la barra de edición.**
Notesnook tiene una extensión (`KeepInView`) que, cada vez que se mueve el
cursor o cambia el tamaño de la ventana, desplaza la página si la línea
queda a menos de ~90 px del borde de abajo (más si hay un menú abierto).
Onyx deja un hueco bajo la página, pero no persigue al cursor. *Coste: bajo.*

**Retroceso con teclados de Android.** Notesnook documenta que, por cómo
componen texto algunos teclados (Gboard, SwiftKey), el Retroceso a veces
llega «un nodo por detrás» y no borra un bloque vacío (una caja, una tarea);
lo corrigen a mano. Hay que probarlo en el teléfono antes de copiarlo.
*Coste: bajo, tras probar.*

**Menús de formato en el sitio del teclado.** En AppFlowy, al tocar un
botón de la barra de edición (color, títulos, bloques) se esconde el
teclado y el menú ocupa exactamente su hueco, con la altura que tenía; al
cerrarlo vuelve el teclado. No hay saltos ni ventanas flotantes. En la web
se puede hacer igual: `inputmode="none"` en el editor oculta el teclado sin
perder el cursor. *Coste: medio.*

**Capturar sin abrir la app.** Notesnook trae en Android un botón en los
ajustes rápidos (`TileService`), widgets de nota nueva y de notas fijadas, y
«Compartir con Notesnook» desde cualquier app. Para Onyx, por orden:
1. Atajos al mantener pulsado el icono: «Nueva página», «Diario de hoy»,
   «Buscar» (un XML, sin código nativo). *Coste: bajo.*
2. «Compartir con Onyx»: texto, enlaces e imágenes a una página nueva o al
   diario. *Coste: medio.*
3. Botón de ajustes rápidos y widget. *Coste: medio.*

**Usar una carpeta del teléfono** (para Syncthing u Obsidian en el mismo
móvil). Hoy los proyectos viven en el almacenamiento privado de la app. El
plugin `tauri-plugin-android-fs` da el selector de carpetas de Android y
permisos que sobreviven a reinicios, pero trabaja con URIs `content://`, no
con rutas: el núcleo en Rust (índice, Git, watcher) asume rutas normales.
*Coste: alto*; solo si se pide.

## 3. Búsqueda

**Operadores**: `"frase exacta"`, `-excluir`, `tag:`, `en:carpeta`, `tarea:`.
Obsidian y Joplin los tienen; Onyx busca todos los términos por prefijo y ya
ordena bien (pesa más el título, ignora acentos). Se traducen a FTS5 casi
tal cual. *Coste: bajo-medio.*

**Buscar dentro de los PDF** (y más adelante, texto de imágenes). Joplin lo
hace desde la 2.14: la búsqueda dice qué página y qué adjunto coinciden.
Extraer el texto de los PDF en Rust es directo; el OCR de imágenes pesa
bastante más y es mejor dejarlo opcional. *Coste: medio (PDF).*

## 4. Navegar proyectos grandes

**Enfocar una rama** («hoisting» de Trilium): elegir una página y que la
barra lateral, la búsqueda y «nueva página» trabajen solo dentro de ella,
con un botón «Ver todo» para volver. Encaja con «toda carpeta es una
página». *Coste: medio.*

## 5. Lo que Onyx ya hace igual o mejor

- Retroceso justo después de un atajo de Markdown lo deshace (Outline lo
  añade a mano; TipTap ya lo trae).
- Búsqueda con BM25 y sin acentos (Joplin usa algo parecido).
- Historial antes de sobrescribir y papelera (como Joplin y SiYuan; SiYuan
  hace instantáneas con bloques deduplicados, pero con Git, Onyx ya tiene
  historial completo y compartido).
- Guardar al pasar a segundo plano (Joplin y Notesnook también).
- `content-visibility` en las listas largas.

## Estado (2026-12-09)

Hecho:

1. Historial al renombrar o mover: las versiones se van con la página
   (`History::rename`, llamado desde `after_move`).
2. Sincronizar 30 s después del último cambio, al volver a la app (si hace
   más de 2 min) y al dejarla con cambios sin subir (`useSync.ts`).
3. Cursor siempre visible sobre el teclado y la barra de edición
   (`keepCaretInView`, MobileEditBar.tsx).
4. Atajos del icono en Android (Nueva página, Diario de hoy, Buscar), botón
   de ajustes rápidos, widget de la pantalla de inicio y «Compartir con Onyx»
   (texto, enlaces, imágenes, audio, vídeo y PDF a una página nueva). Todo
   pasa por `Launch.kt` → `OnyxAndroid.takeAction()` → `launchActions.ts`.
5. Operadores de búsqueda: `"frase"`, `-palabra`, `tag:`, `en:` y `título:`
   (también excluyendo), en `onyx-search`.
6. Texto de los PDF en la búsqueda (`pdf_text.rs`, en segundo plano).
7. Panel de formato en el sitio del teclado («Aa» en la barra de edición).
8. Enfocar una página: la barra lateral, la búsqueda y «Nueva página» se
   quedan en su rama (menú de la página → «Enfocar esta página»).

Pendiente:

- Retroceso con teclados de Android (Notesnook): solo tiene sentido copiarlo
  si se reproduce el fallo en un teléfono.
- Carpeta del teléfono (Storage Access Framework): el núcleo trabaja con
  rutas y Android da URIs `content://`; es una obra grande, solo si se pide.
- OCR del texto de las imágenes (Joplin lo hace con Tesseract): pesado para
  el móvil; mejor opcional y solo en el escritorio.

## Fuentes

- Notesnook: `packages/editor/src/extensions/keep-in-view`, `…/quirks`,
  `apps/mobile/android/…/NotesnookTileService.java`, `ShareActivity.java`.
- Joplin: `packages/lib/services/RevisionService.ts`;
  [OCR](https://joplinapp.org/help/apps/ocr),
  [versión 2.14](https://joplinapp.org/news/20240301-release-2-14).
- obsidian-git: `src/automaticsManager.ts`, `src/constants.ts`.
- AppFlowy Editor: `lib/src/editor/toolbar/mobile/mobile_toolbar.dart`.
- Outline: `shared/editor/extensions`.
- Trilium: [Note Hoisting](https://docs.triliumnotes.org/user-guide/concepts/navigation/note-hoisting).
- SiYuan: [dejavu](https://github.com/siyuan-note/dejavu).
- [tauri-plugin-android-fs](https://docs.rs/crate/tauri-plugin-android-fs/latest).
