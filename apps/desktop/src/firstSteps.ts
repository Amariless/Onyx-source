import type { Lang } from '@onyx/i18n'

/**
 * Página de «Primeros pasos» de un proyecto nuevo: una lista para marcar
 * que enseña lo que no se ve a simple vista (el menú «/», los enlaces, la
 * búsqueda, la sincronización). Es una nota normal: se puede borrar.
 */
export function firstStepsNote(lang: Lang, mobile: boolean): { title: string; body: string } {
  if (lang === 'en') {
    return {
      title: 'Getting started',
      body: `Welcome to Onyx! Your pages are plain Markdown files in a folder of your own. They also open in Obsidian or any other editor.

> [!tip] Tick them off as you go
> This page is a normal page: delete it whenever you like.

## Writing
- [ ] Type ${mobile ? '**/** (or tap the **/** button above the keyboard)' : '**/**'} at the start of a line to insert headings, lists, tables, callouts, code, images…
- [ ] Markdown shortcuts work as you type: \`# \` heading, \`- \` list, \`[ ] \` task, \`> \` quote
- [ ] Select text to format it, add a link or a colour

## Connecting ideas
- [ ] Type **[[** to link another page. If it doesn't exist yet, it's created
- [ ] Open the links panel to see which pages mention this one
- [ ] Pages can have subpages: ${mobile ? 'long-press a page in the sidebar → **Move to…**' : 'drag one onto another in the sidebar, or use **Move to…**'}

## Finding things
- [ ] ${mobile ? 'Use **Search** on the home page' : 'Press **Ctrl+K**'} to search page names and the text inside them
${mobile ? '' : '- [ ] Press **Ctrl+P** for every command, and **Ctrl+F** to search within a page\n'}- [ ] Tags like \`#idea\` gather pages by topic

## Keeping it safe
- [ ] Every page keeps its history: **…** menu → **Version history**
- [ ] Deleted pages go to the trash for a while
- [ ] Use the cloud button at the bottom of the sidebar to sync with GitHub across your devices
`,
    }
  }
  return {
    title: 'Primeros pasos',
    body: `¡Te damos la bienvenida a Onyx! Tus páginas son archivos Markdown normales en una carpeta tuya: funcionan con Obsidian y con cualquier otro editor.

> [!tip] Márcalas según las pruebes
> Esta es una página como cualquier otra: bórrala cuando quieras.

## Escribir
- [ ] Escribe ${mobile ? '**/** (o toca el botón **/** encima del teclado)' : '**/**'} al principio de una línea para insertar títulos, listas, tablas, avisos, código, imágenes…
- [ ] Los atajos de Markdown funcionan al escribir: \`# \` título, \`- \` lista, \`[ ] \` tarea, \`> \` cita
- [ ] Selecciona texto para darle formato, un enlace o un color

## Conectar ideas
- [ ] Escribe **[[** para enlazar otra página; si aún no existe, se crea
- [ ] Abre el panel de enlaces para ver qué páginas mencionan esta
- [ ] Las páginas pueden tener subpáginas: ${mobile ? 'mantén pulsada una página en la barra lateral → **Mover a…**' : 'arrastra una sobre otra en la barra lateral, o usa **Mover a…**'}

## Encontrar
- [ ] ${mobile ? 'Usa **Buscar** en la página de inicio' : 'Pulsa **Ctrl+K**'} para buscar por nombre y en el texto de las páginas
${mobile ? '' : '- [ ] **Ctrl+P** muestra todos los comandos y **Ctrl+F** busca dentro de la página\n'}- [ ] Las etiquetas como \`#idea\` reúnen páginas por tema

## Que no se pierda nada
- [ ] Cada página guarda su historial: menú **…** → **Historial de versiones**
- [ ] Lo que borras va a la papelera durante un tiempo
- [ ] El botón de la nube, abajo en la barra lateral, sincroniza con GitHub entre tus equipos
`,
  }
}
