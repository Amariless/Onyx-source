# Onyx en el móvil: análisis y plan

Diciembre de 2026, versión 0.3.0. La pregunta: ¿la app del móvil está pensada
para el móvil o es la de escritorio encogida?

## Dónde estaba

Hasta la 0.3.0 era, sobre todo, la de escritorio adaptada:

| Parte | Estado en la 0.3.0 |
| --- | --- |
| Navegar | Solo el botón ☰ de arriba a la izquierda, lejos del pulgar. La barra lateral de escritorio dentro de un cajón. |
| Menús | Desplegables de escritorio (filas de 30 px, letra de 13 px) junto a un botón diminuto; opciones sin sentido en el móvil («Ancho completo»). |
| Buscar | La paleta de escritorio flotando, con pistas de teclado («↑↓ moverse · Enter abrir · Esc cerrar»). |
| Inicio | Botones grandes «Nueva página» y «Buscar» (bien), pero eran la única forma rápida de crear o buscar sin abrir el cajón. |
| Editar | Ya tenía cosas propias: barra de edición encima del teclado, mantener pulsado para el menú, botón Atrás de Android que cierra capas. |
| Rendimiento | Cargaba al abrir todo el editor, los colores de 56 lenguajes de código y ~16 MB de iconos que casi nunca se usan. |

## Lo que cambia en esta ronda

1. **Barra de abajo** (Inicio · Páginas · Nueva · Buscar · Tareas). Lo que en
   el escritorio está siempre a la vista en la barra lateral, al alcance del
   pulgar. Se aparta mientras se escribe (el teclado y la barra de edición
   ocupan ese sitio). El ☰ de arriba desaparece en el móvil.
2. **Menús como hojas desde abajo**: el menú «···» de la página, el de
   mantener pulsado en una página, el de proyectos… salen desde el borde de
   abajo, con filas de 48 px y el resto de la pantalla oscurecido (tocarlo
   cierra). Es lo que esperan los dedos en Android.
3. **Buscar a pantalla completa**, con «Cancelar» y sin las pistas de teclado.
4. **Gestos**: deslizar desde el borde izquierdo abre las páginas y deslizar
   hacia la izquierda las cierra. (Con la navegación por gestos de Android, el
   borde lo usa el sistema para «Atrás»: por eso la barra de abajo es la forma
   principal.)
5. **Inicio sin repetir**: «Nueva página» y «Buscar» ya están en la barra de
   abajo; queda «Diario».
6. **Menos memoria y arranque más rápido** (ver más abajo).
7. **Actualizarse sola**: tras aceptar la primera vez, las versiones nuevas
   se instalan al salir de la app, sin pasar por GitHub.

## Ronda Android: el teclado y el emulador

Probado de punta a punta en un emulador Android 15 (Pixel 6, WebView 124).

- **El teclado tapaba diálogos y menús** («/», iconos, `[[`). Desde Android
  15 las apps se dibujan de borde a borde y `adjustResize` ya no encoge la
  ventana; el WebView (antes de Chrome 139) tampoco se entera del teclado.
  Ahora `MainActivity` encoge la vista por encima del teclado y al WebView
  le pasa el teclado a cero (como recomienda Google para el WebView), así que
  para la página la ventana mide lo que queda visible. El alto del teclado
  llega en `OnyxAndroid.insets()` (`keyboard`) → `--keyboard` en CSS.
- **Menús que caben**: el «/» y las sugerencias de `[[`/`@` miden el sitio
  entre la barra de arriba y la de edición (`usableArea`, platform.ts), se
  abren hacia el lado con más hueco y se recolocan si la ventana cambia.
- **Selector de iconos como hoja** desde abajo, sin abrir el teclado él
  solo; con el buscador abierto queda entera encima del teclado.
- **Diálogos** que no caben con el teclado: se desplazan. **Ajustes** a
  pantalla completa dentro de la zona segura (antes se salía por abajo).
- **Atrás**: cerraba el cajón antes que el menú abierto encima de él, y a
  veces dejaba de responder tras navegar (el oyente se daba de baja y de alta
  a cada cambio; ahora es uno solo).
- **Detalles de Android**: vibración corta al abrir un menú con pulsación
  larga (`OnyxAndroid.haptic`), barras de desplazamiento del sistema en vez
  de las de escritorio, el «hover» que se quedaba pegado en los menús, la
  barra de arriba solo con el título de la página, sin «Buscar» repetido en
  el cajón ni «Abrir carpeta…» (no hay selector de carpetas).

Ideas de otras apps (Obsidian, Notion, Markor, Joplin): la barra de edición
pegada al teclado y los menús encima de ella son el patrón común; lo que
falta está en la lista de abajo.

## Lo que queda (por orden de valor)

1. **Probarlo en un teléfono de verdad.** El simulador no cubre el teclado
   real, los gestos del sistema ni la velocidad de un móvil modesto.
2. **El cajón de páginas, más de móvil**: deslizar una página para favoritos
   o borrar, y arrastrar para reordenar con el dedo (hoy se reordena con el
   menú «Mover a…»).
3. **Portada como hoja** desde abajo (el selector de iconos ya lo es).
4. **La barra de formato al seleccionar texto**: en Android compite con el
   menú nativo de copiar y pegar; mejor integrar sus acciones en la barra de
   edición de abajo cuando hay selección.
5. **Tablas y tableros**: desplazamiento horizontal con inercia y columnas
   más estrechas; arrastrar tarjetas del tablero con pulsación larga.
6. **Abrir más rápido en frío**: guardar el árbol de páginas y el Inicio en
   caché para pintarlos antes de que responda el núcleo.
7. **Atrás predictivo** (Android 14+): la animación que deja ver a dónde se
   vuelve antes de soltar el gesto.

## Rendimiento: qué se hizo y qué no

Medido en la app de escritorio con un proyecto real de 93 páginas: el proceso
de la interfaz (WebKit) usa ~275 MB y el núcleo en Rust ~120 MB. Casi todo es
el motor web, no el código de Onyx.

Hecho en esta ronda:

- **El arranque carga la mitad**: el JavaScript que se lee al abrir pasa de
  1,97 MB a 0,95 MB. El editor (TipTap/ProseMirror) se trae aparte, en cuanto
  la app queda ociosa, y los colores de los bloques de código (~200 KB) solo
  cuando una página tiene código.
- **Iconos**: en el móvil ya no se precargan los ~16 MB del selector de
  iconos al abrir; se cargan al abrirlo.
- **katex** estaba dos veces (dos versiones); ahora una.

¿Reescribir partes en Rust? Lo pesado ya está en Rust: índice, búsqueda,
tareas, sincronización con Git, importar y exportar archivos. Lo que queda en
JavaScript es la interfaz y el editor, que tienen que vivir en el motor web
(no hay un editor de texto enriquecido en Rust que pueda sustituir a
ProseMirror dentro de Tauri). El siguiente candidato real sería evaluar las
consultas de las bases en Rust en lugar de en JavaScript, y solo compensa con
proyectos de miles de páginas.
