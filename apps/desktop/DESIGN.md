---
name: Onyx
description: Notas local-first con la comodidad de Notion sobre archivos Markdown tuyos, compatibles con Obsidian.
colors:
  onyx-night: "#0f0f13"
  slate: "#16161c"
  slate-raised: "#1d1d25"
  seam: "#2a2a35"
  moon-ink: "#e9e9ee"
  ash: "#9a9aa8"
  amethyst: "#8b7cf6"
  amethyst-deep: "#6c5ce7"
  paper: "#fafaf9"
  sheet: "#ffffff"
  linen: "#f1f1ef"
  seam-light: "#e2e2dd"
  ink: "#1b1b20"
  pewter: "#6d6d78"
  ember: "#e5484d"
  ember-deep: "#d33f45"
  signal-blue: "#4c8bf5"
  signal-cyan: "#19b6c9"
  signal-green: "#46a758"
  signal-yellow: "#e8b339"
  signal-orange: "#f5a623"
typography:
  page-title:
    fontFamily: "'Inter Variable', ui-sans-serif, system-ui, 'Segoe UI', Roboto, sans-serif"
    fontSize: "calc(16px * 2.3)"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  body:
    fontFamily: "'Inter Variable', 'Inter', ui-sans-serif, system-ui, 'Segoe UI', Roboto, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.65
  ui:
    fontFamily: "'Inter Variable', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.4
  label:
    fontFamily: "'Inter Variable', ui-sans-serif, system-ui, sans-serif"
    fontSize: "12.5px"
    fontWeight: 500
    lineHeight: 1.3
  code:
    fontFamily: "ui-monospace, 'JetBrains Mono', 'Cascadia Code', Menlo, Consolas, monospace"
    fontSize: "0.88em"
    fontWeight: 400
    lineHeight: 1.55
rounded:
  xs: "4px"
  s: "6px"
  m: "8px"
  l: "10px"
  xl: "14px"
  sheet: "18px"
  pill: "999px"
spacing:
  row: "30px"
  row-touch: "40px"
  page-width: "740px"
  wide-gutter: "96px"
components:
  button-primary:
    backgroundColor: "{colors.amethyst}"
    textColor: "{colors.onyx-night}"
    rounded: "{rounded.s}"
    padding: "10px 18px"
    typography: "{typography.ui}"
  button-primary-light:
    backgroundColor: "{colors.amethyst-deep}"
    textColor: "{colors.sheet}"
    rounded: "{rounded.s}"
    padding: "10px 18px"
  button-ghost:
    textColor: "{colors.ash}"
    rounded: "{rounded.s}"
    padding: "5px 9px"
  button-danger:
    backgroundColor: "{colors.ember}"
    textColor: "{colors.onyx-night}"
    rounded: "{rounded.s}"
    padding: "9px 16px"
  menu:
    backgroundColor: "{colors.slate}"
    rounded: "{rounded.l}"
    padding: "5px"
  dialog:
    backgroundColor: "{colors.slate}"
    rounded: "{rounded.xl}"
    padding: "22px 24px"
  tree-row:
    rounded: "{rounded.s}"
    height: "{spacing.row}"
  mobile-sheet:
    backgroundColor: "{colors.slate}"
    rounded: "{rounded.sheet}"
---

# Design System: Onyx

## Overview

**Creative North Star: "La piedra pulida"**

Onyx se comporta como el mineral que le da nombre: oscuro, sólido y sereno,
con un único brillo de color. La interfaz es la piedra (tonos de grafito y
pizarra que se apartan para que mande el texto) y el acento amatista es la
veta que la atraviesa: aparece donde hay una acción o un estado, nunca de
adorno. Lo pulido se nota en el canto: las superficies elevadas tienen
relieve de verdad, una sombra con caída y un filo de luz arriba, como una
losa tallada sobre otra.

El tema por defecto sigue al sistema (claro u oscuro). El oscuro es la
identidad; el claro es el mismo material bajo luz de día: papel cálido
(`paper`), tinta casi negra y la amatista algo más honda. Los demás temas
(Sepia, Nord, Bosque, alto contraste) cambian solo tokens `--onyx-*`.

Rechazos confirmados: nada que parezca «muy de IA» (degradados morados de
plantilla, tarjetas iguales con icono y título, brillos y cristales de
adorno, textos con gradiente) y nada de emojis en la interfaz.

**Key Characteristics:**
- Grafito y pizarra con un solo acento; el color significa algo.
- Relieve real en lo que flota o se puede coger: sombra con caída + filo de luz.
- Texto de editor grande y aireado (16px, interlineado 1,65); interfaz compacta.
- Inter en todo; monoespaciada solo para código y datos.
- Iconos de trazo fino (Lucide y familia), nunca emojis.

## Colors

Una piedra oscura con una veta amatista; los colores de señal solo para
estados y bloques que los piden.

### Primary
- **Amatista** (#8b7cf6): acento del tema oscuro. Botón principal, foco,
  selección, enlaces activos, chips elegidos. Sobre ella, texto `onyx-night`.
- **Amatista honda** (#6c5ce7): acento del tema claro; sobre ella, texto
  blanco (4,9:1).

### Neutral
- **Noche de ónice** (#0f0f13): fondo del tema oscuro.
- **Pizarra** (#16161c) y **pizarra alzada** (#1d1d25): superficies y
  superficies sobre superficies (menús, celdas de cabecera, código).
- **Veta** (#2a2a35): bordes y divisiones del oscuro.
- **Tinta de luna** (#e9e9ee) y **ceniza** (#9a9aa8): texto y texto
  secundario del oscuro (ceniza sobre noche: 6,9:1).
- **Papel** (#fafaf9), **hoja** (#ffffff), **lino** (#f1f1ef), **veta clara**
  (#e2e2dd), **tinta** (#1b1b20) y **peltre** (#6d6d78): el mismo juego bajo
  luz de día.

### Tertiary (señales)
- **Brasa** (#e5484d oscuro, #d33f45 claro): borrar y errores.
- **Azul, cian, verde, amarillo, naranja** (#4c8bf5, #19b6c9, #46a758,
  #e8b339, #f5a623): callouts, fechas, prioridades y estados. Nunca como
  decoración de la interfaz.

### Named Rules
**La regla de la única veta.** En una pantalla, el acento marca la acción
principal y el estado elegido; si hay más de dos cosas amatista que no son
estado, sobra alguna.

**La regla del texto que se lee.** Todo texto sobre color se elige por
contraste calculado (≥4,5:1): sobre acentos claros, texto oscuro. El acento
propio que elija el usuario recibe el texto que más contraste dé.

## Typography

**UI y editor:** Inter Variable (con las sans del sistema de respaldo). El
editor puede pasar a serif (Iowan Old Style, Palatino, Georgia) o mono desde
Ajustes. **Código:** ui-monospace, JetBrains Mono, Cascadia Code.

### Hierarchy
- **Título de página** (700, 2,3× el tamaño del editor, 28px en el móvil):
  el nombre del archivo, editable.
- **Títulos 1–3 del editor** (650–700, escala desde el tamaño del editor).
- **Cuerpo del editor** (400, 16px por defecto, ajustable; interlineado 1,65;
  ancho de página 740px ≈ 70 caracteres).
- **Interfaz** (400–500, 13–14px): barra lateral, menús, diálogos.
- **Etiquetas** (500–600, 12–12,5px): cabeceras de sección, contadores,
  pistas. Nunca más pequeñas de 11,5px.

## Layout

- Escritorio: barra lateral plegable y redimensionable a la izquierda, barra
  superior con la ruta, página centrada (640/740/940px o completa). Las
  cajas anchas (código, imágenes) salen del ancho con `wide-gutter` (96px).
- Filas de la barra lateral y menús de 30px; en el móvil, 40px.
- Móvil (`data-platform='mobile'`): barra de navegación abajo, menús como
  hojas desde abajo, barra de edición pegada al teclado, contenido dentro de
  la zona segura (`--sa-*`).
- Cortes: 520, 640, 700, 760 (estrecho: la barra lateral pasa a cajón) y
  1100px.

## Elevation & Depth

Relieve claro: cuatro niveles. Lo que está en el plano de la página no lleva
sombra; lo que se apoya encima (tarjetas, listas del tablero, paneles) la
lleva suave; lo que flota (menús, hojas, diálogos) la lleva honda. En el
oscuro, donde la sombra apenas se ve, cada nivel suma un filo de luz arriba.

### Shadow Vocabulary
- **Nivel 1, apoyado** (`--onyx-shadow-1`): tarjetas del Inicio, listas del
  tablero, tarjetas de bases, tarjetas de marcador.
- **Nivel 2, alzado** (`--onyx-shadow-2`): lo mismo al pasar el ratón o al
  cogerlo; paneles fijos.
- **Nivel 3, flotante** (`--onyx-popover-shadow`): menús, desplegables,
  burbuja de formato, sugerencias.
- **Nivel 4, encima de todo** (`--onyx-shadow`): diálogos y hojas.

### Named Rules
**La regla del canto pulido.** En el tema oscuro, toda superficie elevada
lleva su filo de luz arriba (`inset 0 1px 0` blanco muy tenue); sin él, la
sombra se pierde en el fondo y la piedra parece plana.

**La regla de la sombra con caída.** Las sombras siempre caen hacia abajo
con desenfoque suave; nada de halos de color centrados ni sombras duras
desplazadas.

## Shapes

Esquinas suavemente redondeadas: 6px en controles y filas, 8–10px en
tarjetas y menús, 14px en diálogos, 18px arriba en las hojas del móvil,
píldora solo para chips y contadores. Bordes de 1px con `--onyx-divider`
(texto al 9%) en lugar de líneas grises fijas.

## Components

### Botones
Firmes y sobrios.
- **Principal:** fondo acento, texto `--onyx-accent-contrast` (oscuro sobre
  la amatista del tema oscuro), 10px 18px, radio 6px, 600. Hover: más brillo;
  deshabilitado: 50% de opacidad.
- **Fantasma:** sin fondo, texto ceniza; hover con superficie alzada.
- **Secundario:** borde de 1px, texto normal.
- **Peligro:** fondo brasa, texto con el contraste calculado.

### Menús y desplegables
Losas flotantes: pizarra, radio 10px, 5px de relleno, nivel 3. Filas de 30px
(40px en el móvil) con hover tenue (`--onyx-hover`). En el móvil son hojas
desde abajo, con asa.

### Diálogos
Pizarra, radio 14px, nivel 4. En el móvil se desplazan si el teclado no los
deja caber; Ajustes ocupa toda la pantalla.

### Barra lateral
Fondo propio (`--onyx-sidebar-bg`), filas de 30px con icono, título y
acciones que aparecen al pasar. Elegida: acento suave. Foco: anillo interior
amatista.

### Barra de edición (móvil)
Pegada al teclado, 46px, botones de 42×38. Con texto elegido cambia a
formato (negrita, enlace, `[[ ]]`…).

### Callouts y citas
- **Callout:** caja entera teñida de su color (9% sobre la superficie alzada,
  borde de 1px al 28%), radio 6px. Nunca una franja de color a un lado de una
  caja redondeada.
- **Cita:** solo una línea de 3px a la izquierda (texto al 55%) y el texto a
  plena tinta; sin fondo ni radio, para no confundirse con un callout.

### Tablero Kanban
Lienzo con cuadrícula de puntos; listas como tarjetas de nivel 1 que suben a
nivel 2 al moverlas.

## Do's and Don'ts

### Do:
- **Do** usar los tokens `--onyx-*` para todo color; un tema solo cambia
  tokens.
- **Do** calcular el texto sobre cualquier color (≥4,5:1).
- **Do** dar relieve con los niveles de sombra y el filo de luz en oscuro.
- **Do** respetar «reducir movimiento» (del sistema o del ajuste, que pone
  `data-motion="reduce"` en `<html>`) y el tamaño de letra del sistema. En
  JS, `reducedMotion()` y `scrollBehavior()` de `appearance.ts`.
- **Do** usar iconos de Lucide/Tabler/Phosphor con trazo consistente.

### Don't:
- **Don't** usar emojis ni glifos Unicode como iconos.
- **Don't** poner texto blanco sobre la amatista clara (#8b7cf6): 3,3:1.
- **Don't** usar degradados morados, cristal o brillos de adorno («muy de IA»).
- **Don't** repetir en Inicio lo que ya está en la barra de abajo o la lateral.
- **Don't** usar monoespaciada fuera del código y los datos.
