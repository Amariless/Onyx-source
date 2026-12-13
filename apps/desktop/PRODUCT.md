# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

(Una sola interfaz React dentro de Tauri 2: ventana de escritorio en Linux y
Windows y WebView en Android, con adaptaciones propias del móvil: barra de
abajo, hojas desde abajo, barra de edición sobre el teclado.)

## Users

El dueño del proyecto y gente como él: personas que vienen de Notion u
Obsidian y quieren sus notas en archivos propios, sincronizadas con GitHub.
Se manejan bien con la tecnología, pero no quieren pelearse con ella: ni
configurar plugins, ni ver sintaxis, ni resolver conflictos de Git a mano.
Escriben, organizan y consultan sus notas a diario, en el ordenador y en el
teléfono Android. La interfaz está en español e inglés.

## Product Purpose

Onyx es una app de notas local-first: el editor de bloques WYSIWYG de Notion
sobre un vault de Markdown en texto plano compatible con Obsidian. Existe
para que no haya que elegir entre comodidad y propiedad de los datos. Tiene
éxito cuando se escribe y organiza como en Notion y, aun así, cada nota es un
`.md` legible, editable con cualquier otra app y versionado en GitHub sin
estropearse nunca.

## Positioning

Dos ideas que pesan lo mismo:

- **Notion sobre tus archivos.** La experiencia de Notion (bloques, menú `/`,
  bases de datos, portadas, iconos), pero las notas son archivos `.md` tuyos
  que conviven con Obsidian y GitHub: diff mínimo, lo que no se entiende se
  conserva literal, nada se pierde.
- **Obsidian sin configurar.** Lo que hacen los plugins populares de Obsidian
  (Dataview, Tasks, Kanban, Templater, Daily notes, Iconize, Bases…) ya viene
  hecho de forma nativa, leyendo sus formatos, y sin ver nunca la sintaxis.

## Operating Context

- Escritorio (Linux con AppImage, Windows con instalador) y Android (APK que
  se actualiza solo). Mismo programa en los dos.
- Cada proyecto es una carpeta (un vault de Obsidian vale tal cual). Se abre
  a la vez con Obsidian, VS Code o GitHub; los cambios externos se recargan.
- Sincronización con Git/GitHub integrada (sin instalar git), automática, con
  un resolvedor visual de conflictos.
- Importa exports de Notion (Markdown+CSV o HTML) y exporta como Notion.

## Capabilities and Constraints

- **Reglas de oro** (`docs/DECISIONES.md`): los archivos son sagrados (diff
  mínimo, nada se reformatea); WYSIWYG total (el usuario jamás ve `#`, `**`,
  `[[…]]`); el dialecto nativo es el Markdown de Obsidian; el índice es caché
  desechable; copia en el historial antes de sobrescribir.
- El nombre del archivo es el título. Toda carpeta es una página. Crear una
  página la nombra en su propia línea de la barra lateral (F2 renombra).
- Papelera en `.trash/` (el texto la nombra así). Inicio muestra favoritos,
  sin listas redundantes.
- Sin emojis en la interfaz: iconos libres (Lucide, Tabler, Phosphor, Simple
  Icons) o imágenes propias.
- Temas solo con CSS y tokens `--onyx-*` (Onyx claro/oscuro, Sepia, Nord,
  Bosque, alto contraste), color de acento, letra y ancho de página; capa de
  compatibilidad con variables de temas de Obsidian.
- Plugins propios aislados en Web Worker con permisos; no se ejecuta JS de
  plugins de Obsidian.
- IA opcional (Claude, Ollama local u OpenAI-compatible) que se puede apagar
  entera.
- **Pendiente de decidir:** la firma del instalador; publicar 0.3.1 y 1.0.0.
  (El botón principal del tema oscuro ya está decidido: texto oscuro.)

## Brand Commitments

- Nombre: **Onyx**. Icono: una gema diseñada por Magnific (crédito
  obligatorio en Ajustes → Acerca de y en el README).
- Voz: español claro y cercano, frases cortas, sin jerga técnica cuando no
  hace falta (en los textos de la app se habla de «páginas» y «proyectos»).
- Evitar diseños que parezcan «muy de IA» (genéricos, de plantilla).

## Evidence on Hand

- `README.md` (lista completa de funciones), `docs/DECISIONES.md`,
  `docs/HACIA-1.0.md`, `docs/MOVIL.md`, `docs/ANALISIS-MOVIL.md`,
  `docs/INSPIRACION-OSS.md`.
- Vault simulado para probar la interfaz: `apps/desktop/dev/mock.html`
  (`?welcome=1`, `?bulk=5000`) con archivos reales en `dev/fixtures/`.
- Releases públicas en `Amariless/Onyx-releases`. No hay testimonios,
  métricas de uso ni prensa: no inventarlos.

## Product Principles

1. **Los archivos mandan.** Ninguna función justifica tocar en disco lo que
   el usuario no editó.
2. **Sin sintaxis a la vista.** Si algo exige ver Markdown para usarse, está
   sin terminar.
3. **Ya viene hecho.** Lo que en Obsidian pide un plugin y configurarlo, en
   Onyx funciona al abrirlo.
4. **Un solo programa, dos manos.** Todo lo nuevo funciona con ratón y
   teclado en el escritorio y con el dedo en Android.
5. **Sin ruido.** Inicio, menús y barras muestran lo útil; nada repetido ni
   decorativo.

## Accessibility & Inclusion

- Ofrecer opciones de accesibilidad propias en Ajustes (tema de alto
  contraste, tamaño de letra, «Reducir animaciones», zoom de página y de
  barra lateral con Ctrl + / −…).
- Respetar lo que venga del sistema: «reducir movimiento», tamaño de letra
  del sistema (en Android ya se aplica al WebView), modo claro/oscuro y alto
  contraste: con el tema «Sistema», `prefers-contrast: more` o
  `forced-colors` pasan al tema de alto contraste.
- Todo usable con teclado en escritorio (atajos en Ajustes › Atajos) y con
  objetivos táctiles grandes en el móvil.
