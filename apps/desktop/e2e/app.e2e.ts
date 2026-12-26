import { expect, test, type Page } from '@playwright/test'

/** Abre la app simulada y una nota por su nombre en la barra lateral. */
async function openNote(page: Page, name: string) {
  await page.goto('/dev/mock.html')
  await sidebarItem(page, name).click()
  await expect(page.locator('.note-title-input')).toHaveValue(name, { timeout: 20_000 })
  await expect(page.locator('.editor-wrap.is-ready')).toBeVisible()
}

/** Página del árbol de la barra lateral. */
function sidebarItem(page: Page, name: string) {
  return page.locator('.tree .tree-title', { hasText: new RegExp(`^${name}$`) })
}

const writes = (page: Page) =>
  page.evaluate(() => (window as unknown as { __onyxWrites: { path: string; body: string }[] }).__onyxWrites)

test('abrir una nota no reescribe el archivo y editar solo cambia ese bloque', async ({ page }) => {
  await openNote(page, 'Otra nota')
  await expect(page.locator('.ProseMirror .wikilink').first()).toHaveText('obsidian-completa')
  await page.waitForTimeout(1000)
  expect(await writes(page)).toEqual([])

  await page.locator('.ProseMirror p').first().click()
  await page.keyboard.press('End')
  await page.keyboard.type(' Añadido.')
  await expect.poll(async () => (await writes(page)).length, { timeout: 5000 }).toBeGreaterThan(0)
  const last = (await writes(page)).at(-1)!
  expect(last.path).toBe('Otra nota.md')
  expect(last.body).toContain('sin enlazarlo. Añadido.')
  expect(last.body).toContain('Una frase clave para citar. ^clave')
})

test('menú / inserta columnas y se guardan como multi-column', async ({ page }) => {
  await openNote(page, 'Otra nota')
  await page.locator('.ProseMirror p').last().click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('/columns-2')
  await expect(page.locator('.slash-menu')).toBeVisible()
  await page.keyboard.press('Enter')
  await page.keyboard.type('Izquierda')
  await expect.poll(async () => (await writes(page)).at(-1)?.body ?? '', { timeout: 5000 }).toContain(
    '> [!multi-column]\n> > [!blank]\n> > Izquierda',
  )
  await expect(page.locator('[data-callout="multi-column"] .is-column')).toHaveCount(2)
})

test('fórmulas, diagramas, partituras y transclusión se dibujan', async ({ page }) => {
  await openNote(page, 'Bloques especiales')
  await expect(page.locator('.math-inline .katex').first()).toBeVisible()
  await expect(page.locator('.math-block .katex-display').first()).toBeVisible()
  // las fuentes de KaTeX (solo woff2 en el paquete) llegan a cargarse
  await expect
    .poll(() => page.evaluate(() => [...document.fonts].some((f) => f.family.replace(/"/g, '') === 'KaTeX_Main' && f.status === 'loaded')))
    .toBe(true)
  await expect(page.locator('.mermaid-svg svg').first()).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('.abc-score svg').first()).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('.transclusion').first()).toContainText('Una frase clave para citar.')
  await expect(page.getByText('No se encuentra la sección «Inexistente»').first()).toBeVisible()
})

test('paleta de comandos y grafo', async ({ page }) => {
  await page.goto('/dev/mock.html')
  await expect(sidebarItem(page, 'Otra nota')).toBeVisible()
  await page.keyboard.press('Control+p')
  await expect(page.locator('.palette')).toBeVisible()
  await page.keyboard.type('grafo')
  await page.getByRole('option', { name: /Abrir el grafo/ }).or(page.getByText('Abrir el grafo')).first().click()
  await expect(page.locator('.graph-view canvas')).toBeVisible()
  await expect(page.locator('.graph-count')).toContainText('puntos')
})

test('tablero kanban', async ({ page }) => {
  await page.goto('/dev/mock.html')
  await sidebarItem(page, 'Tablero').click()
  await expect(page.locator('.kanban-lane-head h3')).toHaveText(['Pendiente', 'En curso', 'Hecho'])
})

test('sincronización: conectar con GitHub sin tokens y resolver conflictos', async ({ page }) => {
  await page.goto('/dev/mock.html')
  await page.locator('.sb-bottom .sb-sync').click()
  await page.getByRole('button', { name: 'Conectar con GitHub' }).click()
  await expect(page.getByText('ABCD-1234')).toBeVisible()
  // el código va al portapapeles y se ve que se copió
  await expect(page.getByRole('button', { name: '¡Copiado!' })).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { __onyxCopied?: string }).__onyxCopied)).toBe('ABCD-1234')
  // GitHub confirma en el navegador y el panel sigue solo, con Git ya activado
  await expect(page.getByText('Conectado como')).toBeVisible({ timeout: 8000 })
  await page.getByRole('button', { name: 'Usar un repositorio que ya tengo' }).click()
  await page.getByRole('button', { name: /demo-onyx\/conflicto/ }).click()

  const dialog = page.locator('.conflict-dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Ambos' }).click()
  await dialog.getByRole('button', { name: /foto\.png/ }).click()
  await dialog.getByRole('button', { name: 'Usar el remoto' }).click()
  await dialog.getByRole('button', { name: /Sub nota\.md/ }).click()
  await dialog.getByRole('button', { name: 'Conservar el mío' }).click()
  await dialog.getByRole('button', { name: 'Terminar y sincronizar' }).click()
  await expect(dialog).toBeHidden()

  const resolutions = await page.evaluate(() => (window as unknown as { __onyxResolutions: unknown }).__onyxResolutions)
  expect(resolutions).toEqual([
    {
      path: 'Otra nota.md',
      choice: 'content',
      content:
        '# Otra nota\n\nEnlazada desde aquí, editada en el portátil.\nEnlazada desde el móvil con otro texto.\n\nUna frase clave para citar. ^clave\n',
    },
    { path: '_onyx/assets/images/foto.png', choice: 'theirs', content: null },
    { path: 'Carpeta/Sub nota.md', choice: 'ours', content: null },
  ])
  await expect(page.locator('.sb-sync')).toHaveAttribute('aria-label', /Sincronizado/)
})

test('sincronización con token: crear el repositorio da aviso y deja la automática', async ({ page }) => {
  await page.goto('/dev/mock.html?device=0')
  await page.locator('.sb-bottom .sb-sync').click()
  // sin inicio de sesión por código, el token está en «Avanzado»
  await page.getByText('Avanzado: conectar con un token').click()
  await page.getByPlaceholder('ghp_… / github_pat_…').fill('ghp_prueba_local')
  await page.getByRole('button', { name: 'Conectar', exact: true }).click()
  await expect(page.getByText('Conectado como')).toBeVisible()
  await page.getByRole('button', { name: 'Crear repositorio privado' }).click()
  await expect(page.getByRole('status')).toHaveText(/Sincronizado con GitHub/)
  await expect(page.getByText('demo-onyx/vault-simulado')).toBeVisible()
  await expect(page.getByRole('checkbox', { name: /Sincronizar al abrir/ })).toBeChecked()
})

test('ajustes de sincronización: conectar, crear el repositorio y cerrar sesión sin salir de ajustes', async ({ page }) => {
  await page.goto('/dev/mock.html')
  await expect(sidebarItem(page, 'Otra nota')).toBeVisible()
  await page.getByRole('button', { name: 'Ajustes', exact: true }).click()
  const settings = page.locator('.settings-body')
  await page.locator('.settings-nav').getByRole('button', { name: 'Sincronización' }).click()
  await settings.getByRole('button', { name: 'Conectar con GitHub' }).click()
  await expect(settings.getByRole('button', { name: 'Cerrar sesión' })).toBeVisible({ timeout: 8000 })
  await settings.getByRole('button', { name: 'Crear repositorio privado' }).click()
  await expect(settings.getByRole('status')).toHaveText(/Sincronizado con GitHub/)
  await expect(settings.getByText('demo-onyx/vault-simulado', { exact: true })).toBeVisible()
  await expect(settings.getByRole('checkbox', { name: /Automático/ })).toBeChecked()
  await settings.getByRole('button', { name: 'Cerrar sesión' }).click()
  await expect(settings.getByRole('button', { name: 'Conectar con GitHub' })).toBeVisible()
  // el asistente no se abrió: todo pasó en ajustes
  await expect(page.locator('.sync-panel')).toHaveCount(0)
})

test('repositorio borrado en GitHub: se avisa y se puede elegir otro o desconectarlo', async ({ page }) => {
  await page.goto('/dev/mock.html?gone=1')
  // la nube sincroniza: GitHub dice que el repositorio ya no existe
  await page.locator('.sb-bottom .sb-sync').click()
  await expect(page.locator('.sb-sync')).toHaveAttribute('aria-label', 'El repositorio ya no existe')
  // y entonces la nube abre el panel con qué hacer
  await page.locator('.sb-bottom .sb-sync').click()
  await expect(page.getByRole('alert')).toContainText('«demo-onyx/borrado» ya no está en GitHub')
  await expect(page.getByRole('button', { name: 'Sincronizar ahora' })).toHaveCount(0)
  // uno nuevo con un clic
  await page.getByRole('button', { name: 'Crear repositorio privado' }).click()
  await expect(page.getByRole('status')).toHaveText(/Sincronizado con GitHub/)
  await expect(page.getByRole('alert')).toHaveCount(0)
  // y desconectarlo (pide confirmar)
  await page.getByRole('button', { name: 'Desconectar', exact: true }).click()
  await page.locator('.confirm-dialog').getByRole('button', { name: 'Desconectar' }).click()
  await expect(page.getByRole('button', { name: 'Crear repositorio privado' })).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { __onyxSync: { remote: string | null } }).__onyxSync.remote)).toBeNull()
})

test('inicio: ajustes con la cuenta de GitHub y clonar eligiendo uno de tus repositorios', async ({ page }) => {
  await page.goto('/dev/mock.html')
  await page.locator('.sb-projects').click()
  await expect(page.locator('.launcher')).toBeVisible()
  await page.locator('.launcher-settings').click()
  // sin proyecto: solo los ajustes de la app
  await expect(page.locator('.settings-nav').getByRole('button', { name: 'Plantillas' })).toHaveCount(0)
  await page.locator('.settings-nav').getByRole('button', { name: 'Sincronización' }).click()
  await page.locator('.settings-body').getByRole('button', { name: 'Conectar con GitHub' }).click()
  await expect(page.locator('.settings-body').getByText('Conectado como demo-onyx')).toBeVisible({ timeout: 8000 })
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /Traer un proyecto de GitHub/ }).click()
  await page.getByRole('option', { name: /demo-onyx\/notas/ }).click()
  await expect(page.getByLabel('Dirección del proyecto en GitHub')).toHaveValue('https://github.com/demo-onyx/notas.git')
  await page.getByRole('button', { name: 'Traer y abrir' }).click()
  await expect(page.locator('.launcher')).toHaveCount(0)
})

test('plugins: bloque dibujado en su worker y comando en la paleta', async ({ page }) => {
  await openNote(page, 'Con plugin')
  const block = page.locator('.onyx-query.is-plugin')
  await expect(block.locator('.plugin-output strong')).toHaveText('5 palabras')
  await page.keyboard.press('Control+p')
  await page.keyboard.type('contar notas')
  await page.getByText('Contador: Contar notas del vault').click()
  await expect(page.locator('.toast')).toContainText('Tienes')
  await expect(page.locator('.plugin-status')).toContainText('notas')
})

test('asistente de IA: configurar, pedir sobre la selección e insertar', async ({ page }) => {
  await openNote(page, 'Otra nota')
  await page.keyboard.press('Control+j')
  const dialog = page.locator('.ai-dialog')
  await dialog.getByRole('button', { name: 'Configurar la IA' }).click()
  await page.getByRole('button', { name: 'Ollama (local)' }).click()
  await expect(page.getByText('Todo se queda en tu equipo')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.settings-modal')).toBeHidden()

  // seleccionar la última frase y pedir que la resuma
  await page.locator('.ProseMirror p').last().click({ clickCount: 3 })
  await page.keyboard.press('Control+j')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText(/Sobre la selección/)).toBeVisible()
  await dialog.getByRole('button', { name: /Resumir/ }).click()
  await expect(dialog.locator('.ai-answer')).toContainText('Respuesta simulada')
  await dialog.getByRole('button', { name: /Insertar debajo/ }).click()
  await expect(page.locator('.ProseMirror strong', { hasText: 'Respuesta simulada' })).toBeVisible()
})

test('/página crea una subpágina, deja su enlace y la abre', async ({ page }) => {
  await openNote(page, 'Otra nota')
  await page.locator('.ProseMirror p').last().click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('/página')
  await expect(page.locator('.slash-item').first()).toContainText('Página')
  await page.keyboard.press('Enter')
  // abre la subpágina con el título vacío y el cursor en él
  await expect(page.locator('.crumb')).toHaveText(['Otra nota', 'Sin título'])
  await expect(page.locator('.note-title-input')).toBeFocused()
  await page.keyboard.type('Hija')
  await page.keyboard.press('Enter')
  await expect(page.locator('.crumb').last()).toHaveText('Hija')
  const files = await page.evaluate(() => [...(window as unknown as { __onyxFiles: Map<string, string> }).__onyxFiles.keys()])
  expect(files).toContain('Otra nota/Hija.md')
  const parent = await page.evaluate(() => (window as unknown as { __onyxFiles: Map<string, string> }).__onyxFiles.get('Otra nota.md'))
  // el enlace se crea con el nombre inicial; al renombrar, el núcleo (no este simulador) lo reescribe
  // y el `^clave` del final sigue en su línea
  expect(parent).toContain('Una frase clave para citar. ^clave\n\n[[Sin título]]')
})

test('Supr borra la página elegida en la barra lateral, y solo ahí', async ({ page }) => {
  await page.goto('/dev/mock.html')
  await sidebarItem(page, 'estilos-raros').click()
  // con el foco en el texto, Supr edita (no borra la página)
  await page.locator('.ProseMirror p').first().click()
  await page.keyboard.press('Delete')
  await expect(sidebarItem(page, 'estilos-raros')).toHaveCount(1)
  // con subpáginas pregunta; sin ellas, a la papelera (se puede deshacer)
  await sidebarItem(page, 'Proyecto Onyx').click()
  await page.keyboard.press('Delete')
  await expect(page.locator('.confirm-dialog')).toContainText('Proyecto Onyx')
  await page.keyboard.press('Escape')
  await expect(page.locator('.confirm-dialog')).toBeHidden()
  await sidebarItem(page, 'estilos-raros').click()
  await page.keyboard.press('Delete')
  await expect(sidebarItem(page, 'estilos-raros')).toHaveCount(0)
})

test('icono de página: se elige y se guarda como en Iconize', async ({ page }) => {
  await openNote(page, 'Otra nota')
  // sin icono propio se ve el de página; un clic abre el selector
  await page.locator('.page-icon.is-default').click()
  await page.locator('.icon-picker input').fill('star')
  await page.locator('.icon-cell').first().click()
  // elegir no cierra el selector: se puede probar otro al momento
  await expect(page.locator('.icon-picker')).toBeVisible()
  await expect(page.locator('.page-icon .lucide-star')).toBeVisible()
  await page.locator('.icon-picker input').fill('rocket')
  await page.locator('.icon-cell').first().click()
  await expect(page.locator('.icon-picker')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.icon-picker')).toHaveCount(0)
  await expect(page.locator('.page-icon svg')).toBeVisible()
  await expect(page.locator('.tree-row', { hasText: 'Otra nota' }).locator('.lucide-rocket')).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __onyxFiles: Map<string, string> }).__onyxFiles.get('Otra nota.md')))
    .toContain('icon: LiRocket')
})

test('diario configurable: carpeta por mes y notas existentes movidas', async ({ page }) => {
  await page.goto('/dev/mock.html')
  await expect(page.locator('.sb-nav').getByRole('button', { name: 'Diario' })).toHaveCount(0)
  await page.locator('.sb-bottom').getByRole('button', { name: 'Ajustes' }).click()
  await page.locator('.settings-nav').getByText('Diario').click()
  await page.locator('.journal-settings .switch').first().check()
  await page.getByRole('radio', { name: 'Una carpeta por mes' }).click()
  await page.getByRole('radio', { name: 'Día-mes-año' }).click()
  await expect(page.locator('.journal-preview code').first()).toHaveText(/^Diario\/\d\d \p{L}+\/\d\d-\d\d-\d{4}\.md$/u)
  await page.getByRole('button', { name: 'Guardar' }).click()
  await page.keyboard.press('Escape')
  await expect(page.locator('.sb-nav').getByRole('button', { name: 'Diario' })).toBeVisible()
  await expect(page.locator('.sb-nav').getByRole('button', { name: 'Calendario' })).toBeVisible()
  const files = await page.evaluate(() => [...(window as unknown as { __onyxFiles: Map<string, string> }).__onyxFiles.keys()])
  expect(files.filter((f) => f.startsWith('Diario/')).every((f) => /^Diario\/\d\d [^/]+\/\d\d-\d\d-\d{4}\.md$/u.test(f))).toBe(true)
})

test('el + de una sección crea la página en su línea, se nombra ahí y no se abre', async ({ page }) => {
  await page.goto('/dev/mock.html')
  await page.locator('.sb-section', { hasText: 'Páginas' }).locator('.sb-section-add').click()
  const input = page.locator('.tree-rename')
  await expect(input).toBeFocused()
  await input.fill('Lista de la compra')
  await input.press('Enter')
  await expect(sidebarItem(page, 'Lista de la compra')).toBeVisible()
  // sigue en Inicio: la página no se abrió
  await expect(page.locator('.home-title')).toBeVisible()
  // F2 sobre la línea elegida la renombra en su sitio
  await page.locator('.tree-row', { hasText: 'Lista de la compra' }).click({ position: { x: 200, y: 8 } })
  await page.keyboard.press('F2')
  await page.locator('.tree-rename').fill('Compras')
  await page.keyboard.press('Enter')
  await expect(sidebarItem(page, 'Compras')).toBeVisible()
})

test('menú /: las flechas lo recorren y Esc o un clic fuera lo cierran', async ({ page }) => {
  await openNote(page, 'Otra nota')
  await page.locator('.ProseMirror p').last().click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('/')
  const active = page.locator('.slash-item.is-active .slash-label')
  await expect(active).toHaveText('Página')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(active).toHaveText('Título 2')
  await page.keyboard.press('Escape')
  await expect(page.locator('.slash-menu')).toBeHidden()
  await page.keyboard.type('h')
  await expect(page.locator('.slash-menu')).toBeHidden()
  await page.keyboard.type(' /')
  await expect(page.locator('.slash-menu')).toBeVisible()
  await page.locator('.note-title-input').click()
  await expect(page.locator('.slash-menu')).toBeHidden()
})

test('carpetas como páginas: abrirla le crea su página y la ruta recuerda de dónde se volvió', async ({ page }) => {
  await page.goto('/dev/mock.html')
  await page.locator('.tree-row', { hasText: 'Carpeta' }).locator('.tree-chevron-btn').click()
  await sidebarItem(page, 'Sub nota').click()
  await expect(page.locator('.note-title-input')).toHaveValue('Sub nota')
  await page.locator('.crumbs .crumb', { hasText: 'Carpeta' }).click()
  await expect(page.locator('.note-title-input')).toHaveValue('Carpeta')
  await expect(page.locator('.crumbs .crumb.is-dim', { hasText: 'Sub nota' })).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __onyxFiles: Map<string, string> }).__onyxFiles.has('Carpeta.md')))
    .toBe(true)
  // Atrás con Alt+← y con el botón lateral del ratón
  await page.keyboard.press('Alt+ArrowLeft')
  await expect(page.locator('.note-title-input')).toHaveValue('Sub nota')
  await page.keyboard.press('Alt+ArrowRight')
  await expect(page.locator('.note-title-input')).toHaveValue('Carpeta')
  await page.mouse.move(600, 400)
  await page.evaluate(() => {
    document.body.dispatchEvent(new MouseEvent('mouseup', { button: 3, bubbles: true }))
  })
  await expect(page.locator('.note-title-input')).toHaveValue('Sub nota')
})

test('el botón de proyectos vuelve a la lista y borrar un proyecto pide su nombre', async ({ page }) => {
  await page.goto('/dev/mock.html')
  await page.locator('.sb-projects').click()
  await expect(page.locator('.launcher')).toBeVisible()
  const card = page.locator('.project-card', { hasText: 'Trabajo' })
  await card.hover()
  await card.locator('.project-card-more').click()
  await page.getByRole('menuitem', { name: 'Borrar proyecto…' }).click()
  const confirm = page.getByRole('button', { name: 'Borrar proyecto', exact: true })
  await expect(confirm).toBeDisabled()
  await page.locator('.confirm-type input').fill('Trabajo')
  await expect(confirm).toBeEnabled()
  await page.keyboard.press('Escape')
  await page.locator('.project-card', { hasText: 'vault-simulado' }).locator('.project-card-open').click()
  await expect(page.locator('.home-title')).toHaveValue('vault-simulado')
})

test('portada: un degradado de la galería se guarda en el frontmatter', async ({ page }) => {
  await openNote(page, 'Otra nota')
  await page.locator('.page-header').hover()
  await page.getByRole('button', { name: 'Añadir portada' }).click()
  await page.locator('.cover-swatch').first().click()
  await expect(page.locator('.page-cover')).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __onyxFiles: Map<string, string> }).__onyxFiles.get('Otra nota.md')))
    .toContain('banner: gradient:aurora')
})

test('kanban: una tarjeta nueva se crea sin Intro y se queda con un nombre', async ({ page }) => {
  await openNote(page, 'kanban')
  await page.locator('.kanban-lane').first().getByRole('button', { name: 'Añadir tarjeta' }).click()
  const edit = page.locator('.kanban-edit')
  await expect(edit).toBeFocused()
  await page.locator('.kanban-canvas').click({ position: { x: 700, y: 400 } })
  await expect(page.locator('.kanban-lane').first().locator('.kanban-text', { hasText: 'Nueva tarea' })).toBeVisible()
})

test('exportar: una página con sus subpáginas sale en un .zip con su carpeta', async ({ page }) => {
  await page.goto('/dev/mock.html')
  await sidebarItem(page, 'Proyecto Onyx').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Exportar…' }).click()
  const dialog = page.locator('.export-dialog')
  await expect(dialog).toContainText('Exportar «Proyecto Onyx»')
  await dialog.getByRole('radio', { name: /HTML/ }).click()
  await dialog.getByRole('button', { name: 'Exportar', exact: true }).click()
  await expect(dialog).toBeHidden()
  const out = await page.evaluate(
    () => (window as unknown as { __onyxExport: { out: string; entries: { path: string; text?: string }[] } }).__onyxExport,
  )
  expect(out.out).toMatch(/Proyecto Onyx\.zip$/)
  expect(out.entries.map((e) => e.path)).toEqual(
    expect.arrayContaining(['Proyecto Onyx.html', 'Proyecto Onyx/Backend.html', 'Proyecto Onyx/Diseño.html']),
  )
  expect(out.entries.find((e) => e.path === 'Proyecto Onyx/Diseño.html')!.text).toContain('href="../Proyecto%20Onyx.html"')
})

test('clic bajo la última línea: una línea vacía al final, sin duplicarla', async ({ page }) => {
  await openNote(page, 'Otra nota')
  const count = () => page.locator('.ProseMirror > *').count()
  const before = await count()
  const box = (await page.locator('.ProseMirror > *').last().boundingBox())!
  await page.mouse.click(box.x + 40, box.y + box.height + 60)
  await expect.poll(count).toBe(before + 1)
  await page.mouse.click(box.x + 40, box.y + box.height + 90)
  await page.waitForTimeout(150)
  expect(await count()).toBe(before + 1)
  await page.keyboard.type('Al final')
  await expect(page.locator('.ProseMirror > p').last()).toHaveText('Al final')
})

test('caja de código: Ctrl+A solo elige su código y pegar no añade ```', async ({ page }) => {
  await openNote(page, 'Código')
  const code = page.locator('.onyx-code [data-node-view-content-react]')
  // las líneas largas no saltan: la caja se desplaza en horizontal
  const pre = page.locator('.onyx-code pre')
  expect(await pre.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)

  await page.locator('.onyx-code .hljs-keyword').first().click()
  // el editor lee la selección del clic un instante después
  await expect
    .poll(() => page.evaluate(() => (document.querySelector('.ProseMirror') as unknown as { editor: { state: { selection: { $from: { parent: { type: { name: string } } } } } } }).editor.state.selection.$from.parent.type.name))
    .toBe('codeBlock')
  await page.keyboard.press('Control+a')
  const selected = await page.evaluate(() => window.getSelection()?.toString() ?? '')
  expect(selected).toContain('public class Jugador')
  expect(selected).not.toContain('Texto antes')
  // pegar un bloque copiado entero: entra solo su contenido
  await page.keyboard.press('End')
  await page.evaluate(() => {
    const data = new DataTransfer()
    data.setData('text/plain', '```csharp\nint extra = 1;\n```')
    document.querySelector('.ProseMirror')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await expect(code).toContainText('int extra = 1;')
  await expect(code).not.toContainText('```')
})

test('enlaces a páginas con # en el nombre y destacados de Notion', async ({ page }) => {
  await openNote(page, 'Importado')
  const links = page.locator('.ProseMirror .wikilink')
  await expect(links.first()).toHaveAttribute('data-preview', 'Unity C#.md')
  await expect(links.nth(1)).toHaveAttribute('data-section', '#Variables')
  await expect(page.locator('.ProseMirror .aside-block')).toHaveCount(2)
  await expect(page.locator('.ProseMirror .tag')).toHaveCount(0)
  // el icono del enlace cambia el icono de la página (no la abre)
  await links.first().locator('.wikilink-icon-btn').click()
  await expect(page.locator('.icon-picker')).toBeVisible()
  await expect(page.locator('.note-title-input')).toHaveValue('Importado')
})

test('Ctrl+F busca en la nota y Ctrl+H reemplaza todas de una vez', async ({ page }) => {
  await openNote(page, 'Otra nota')
  await page.locator('.ProseMirror p').first().click()
  await page.keyboard.press('Control+f')
  await expect(page.locator('.find-input').first()).toBeFocused()
  await page.keyboard.type('nota')
  await expect(page.locator('.ProseMirror .find-match')).not.toHaveCount(0)
  await expect(page.locator('.ProseMirror .find-match.is-current')).toHaveCount(1)
  await page.keyboard.press('Control+h')
  await page.locator('.find-input').nth(1).fill('página')
  await page.getByRole('button', { name: 'Todas' }).click()
  await expect(page.locator('.find-count')).toHaveText('Sin resultados')
  await page.keyboard.press('Escape')
  await expect(page.locator('.find-bar')).toHaveCount(0)
  await expect.poll(async () => (await writes(page)).at(-1)?.body ?? '', { timeout: 5000 }).toContain('Otra página')
})

test('barra de la tabla: alinear y mover columnas se guarda en el Markdown', async ({ page }) => {
  await openNote(page, 'Otra nota')
  await page.locator('.ProseMirror p').last().click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('/tabla')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Uno')
  await page.keyboard.press('Tab')
  await page.keyboard.type('Dos')
  const bar = page.getByRole('toolbar', { name: 'Tabla' })
  await expect(bar).toBeVisible()
  await bar.getByRole('button', { name: 'Centrar la columna' }).click()
  await expect(bar.getByRole('button', { name: 'Centrar la columna' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.ProseMirror th').nth(1)).toHaveCSS('text-align', 'center')
  await bar.getByRole('button', { name: 'Mover y ordenar' }).click()
  await page.getByRole('menuitem', { name: 'Mover la columna a la izquierda' }).click()
  await expect.poll(async () => (await writes(page)).at(-1)?.body ?? '', { timeout: 5000 }).toMatch(/\| +Dos +\| Uno +\|.*\n\| :-+: \| -+ \|/)
})

test('atajos en ajustes y errores de la interfaz al registro', async ({ page }) => {
  await page.goto('/dev/mock.html')
  await expect(sidebarItem(page, 'Otra nota')).toBeVisible()
  await page.keyboard.press('Control+p')
  await page.keyboard.type('Atajos')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Atajos de teclado' })).toBeVisible()
  await expect(page.locator('.keys-row', { hasText: 'Buscar en la página' }).locator('kbd')).toHaveText(['Ctrl', 'F'])
  await page.evaluate(() => setTimeout(() => Promise.reject(new Error('fallo de prueba'))))
  await expect
    .poll(() => page.evaluate(() => JSON.stringify((window as unknown as { __onyxLog?: unknown[] }).__onyxLog ?? [])))
    .toContain('fallo de prueba')
})

test('pulsar otra vez el botón de un desplegable lo cierra (icono de la página y de la barra lateral)', async ({ page }) => {
  await openNote(page, 'Otra nota')
  for (const button of [page.locator('button.page-icon').first(), page.locator('.tree-row', { hasText: 'Otra nota' }).locator('.tree-glyph-btn')]) {
    await button.click()
    await expect(page.locator('.icon-picker')).toBeVisible()
    await button.click()
    await expect(page.locator('.icon-picker')).toHaveCount(0)
  }
})

const fileList = (page: Page) => page.evaluate(() => [...(window as unknown as { __onyxFiles: Map<string, string> }).__onyxFiles.keys()])

test('duplicar una página crea «(copia)» con el mismo contenido y la abre', async ({ page }) => {
  await page.goto('/dev/mock.html')
  await sidebarItem(page, 'Otra nota').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Duplicar' }).click()
  await expect(page.locator('.note-title-input')).toHaveValue('Otra nota (copia)')
  const [copy, orig] = await page.evaluate(() => {
    const files = (window as unknown as { __onyxFiles: Map<string, string> }).__onyxFiles
    return [files.get('Otra nota (copia).md'), files.get('Otra nota.md')]
  })
  expect(copy).toBeTruthy()
  expect(copy).toBe(orig)
  await expect(sidebarItem(page, 'Otra nota \\(copia\\)')).toBeVisible()
})

test('«Mover a…» busca el destino por nombre y mueve la página dentro', async ({ page }) => {
  await page.goto('/dev/mock.html')
  await sidebarItem(page, 'Otra nota').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Mover a…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Mover a' })
  await expect(dialog.getByRole('option', { name: /Primer nivel/ })).toHaveAttribute('aria-disabled', 'true')
  await dialog.getByRole('textbox').fill('Proyecto Onyx')
  await page.keyboard.press('Enter')
  await expect(dialog).toBeHidden()
  await expect.poll(() => fileList(page)).toContain('Proyecto Onyx/Otra nota.md')
  expect(await fileList(page)).not.toContain('Otra nota.md')
  // el aviso dice dónde quedó y «Deshacer» la devuelve
  await expect(page.getByText('«Otra nota» se movió a Proyecto Onyx')).toBeVisible()
  await page.getByRole('button', { name: 'Deshacer' }).click()
  await expect.poll(() => fileList(page)).toContain('Otra nota.md')
  expect(await fileList(page)).not.toContain('Proyecto Onyx/Otra nota.md')
})

test('un resultado del contenido abre la nota con la coincidencia buscada', async ({ page }) => {
  await page.goto('/dev/mock.html')
  await expect(sidebarItem(page, 'Otra nota')).toBeVisible()
  await page.keyboard.press('Control+k')
  await page.getByPlaceholder(/Buscar/).fill('frase clave')
  const hit = page.locator('.search-row', { hasText: 'Otra nota' })
  await expect(hit).toBeVisible()
  await hit.click()
  await expect(page.locator('.note-title-input')).toHaveValue('Otra nota')
  await expect(page.locator('.find-bar input').first()).toHaveValue('frase clave')
  await expect(page.locator('.find-count')).toHaveText('1 de 1')
  await expect(page.locator('.ProseMirror .find-match.is-current')).toBeVisible()
})

test('el menú de la página cuenta palabras y minutos de lectura', async ({ page }) => {
  await openNote(page, 'Otra nota')
  await page.locator('button[data-popover-toggle][title="Más opciones"]').click()
  await expect(page.locator('.page-menu-stats')).toHaveText(/^\d+ palabras · \d+ caracteres · 1 min de lectura$/)
})

test('sincroniza sola poco después de editar, sin esperar al intervalo', async ({ page }) => {
  await page.clock.install()
  await page.goto('/dev/mock.html?autosync=1')
  const syncs = () => page.evaluate(() => (window as unknown as { __onyxSyncs?: number }).__onyxSyncs ?? 0)
  // al abrir (el reloj simulado solo avanza cuando se le pide)
  const tick = (fn: () => Promise<number>) => async () => (await page.clock.runFor(500), fn())
  await expect.poll(tick(syncs), { timeout: 20_000 }).toBe(1)
  await sidebarItem(page, 'Otra nota').click()
  await expect.poll(tick(() => page.locator('.editor-wrap.is-ready').count()), { timeout: 20_000 }).toBe(1)
  await page.locator('.ProseMirror p').first().click()
  await page.keyboard.type(' cambio')
  await expect.poll(tick(async () => (await writes(page)).length)).toBeGreaterThan(0)
  expect(await syncs()).toBe(1)
  await page.clock.runFor(31_000)
  await expect.poll(syncs).toBe(2)
  // sin más cambios no vuelve a sincronizar antes del intervalo
  await page.clock.runFor(60_000)
  expect(await syncs()).toBe(2)
})

test.describe('móvil', () => {
  test.use({ viewport: { width: 375, height: 812 }, userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36', hasTouch: true })

  test('la barra de edición aparece al escribir y no quita el foco', async ({ page }) => {
    await page.goto('/dev/mock.html')
    await page.getByRole('navigation', { name: 'Navegación' }).getByRole('button', { name: 'Buscar' }).click()
    await page.getByPlaceholder(/Buscar/).fill('Otra nota')
    await page.keyboard.press('Enter')
    await expect(page.locator('.editor-wrap.is-ready')).toBeVisible()
    const bar = page.getByRole('toolbar', { name: 'Edición' })
    await expect(bar).toBeHidden()
    await page.locator('.ProseMirror p', { hasText: 'Una frase clave' }).click()
    await expect(bar).toBeVisible()
    await bar.getByRole('button', { name: 'Título (1, 2, 3)' }).click()
    await expect(page.locator('.ProseMirror h1', { hasText: 'Una frase clave' })).toBeVisible()
    await expect(page.locator('.ProseMirror')).toBeFocused()
    await bar.getByRole('button', { name: 'Insertar bloque (/)' }).click()
    await expect(page.locator('.slash-menu')).toBeVisible()
    const menu = await page.locator('.slash-menu').boundingBox()
    expect(menu!.x + menu!.width).toBeLessThanOrEqual(375)
    await bar.getByRole('button', { name: 'Ocultar el teclado' }).click()
    await expect(bar).toBeHidden()
  })

  test('al escribir, la línea del cursor no queda detrás de la barra de edición', async ({ page }) => {
    await page.goto('/dev/mock.html')
    await page.getByRole('navigation', { name: 'Navegación' }).getByRole('button', { name: 'Buscar' }).click()
    await page.getByPlaceholder(/Buscar/).fill('Otra nota')
    await page.keyboard.press('Enter')
    await expect(page.locator('.editor-wrap.is-ready')).toBeVisible()
    await page.locator('.ProseMirror p').last().click()
    await page.keyboard.press('End')
    for (let i = 0; i < 40; i++) await page.keyboard.press('Enter')
    await page.keyboard.type('aquí')
    const bar = page.getByRole('toolbar', { name: 'Edición' })
    await expect
      .poll(async () => {
        const caret = await page.evaluate(() => window.getSelection()!.getRangeAt(0).getBoundingClientRect().bottom)
        return caret <= (await bar.boundingBox())!.y
      })
      .toBe(true)
  })

  test('con el teclado fuera, el menú «/» y el de iconos caben a la vista', async ({ page }) => {
    await page.goto('/dev/mock.html')
    await page.getByRole('navigation', { name: 'Navegación' }).getByRole('button', { name: 'Buscar' }).click()
    await page.getByPlaceholder(/Buscar/).fill('Otra nota')
    await page.keyboard.press('Enter')
    await expect(page.locator('.editor-wrap.is-ready')).toBeVisible()
    await page.locator('.ProseMirror p').last().click()
    await page.keyboard.press('End')
    for (let i = 0; i < 12; i++) await page.keyboard.press('Enter')
    // sale el teclado: Android encoge la ventana (MainActivity.kt)
    await page.setViewportSize({ width: 375, height: 470 })
    await page.keyboard.type('/')
    const menu = page.locator('.slash-menu')
    await expect(menu).toBeVisible()
    const bar = (await page.getByRole('toolbar', { name: 'Edición' }).boundingBox())!
    const m = (await menu.boundingBox())!
    expect(m.y).toBeGreaterThanOrEqual(0)
    expect(m.y + m.height).toBeLessThanOrEqual(bar.y)
    await page.keyboard.press('Escape')
    // el selector de iconos: hoja abajo, sin abrir el teclado él solo
    await page.setViewportSize({ width: 375, height: 812 })
    await page.locator('button.page-icon').first().click()
    const picker = page.locator('.icon-picker')
    await expect(picker).toBeVisible()
    await expect.poll(async () => {
      const b = (await picker.boundingBox())!
      return [Math.round(b.x), Math.round(b.width), Math.round(b.y + b.height)]
    }).toEqual([0, 375, 812])
    await expect(picker.locator('input').first()).not.toBeFocused()
    // la portada, igual: hoja abajo a todo el ancho
    await page.keyboard.press('Escape')
    await expect(picker).toBeHidden()
    await page.getByRole('button', { name: 'Añadir portada' }).click()
    const cover = page.locator('.cover-picker')
    await expect.poll(async () => {
      const b = (await cover.boundingBox())!
      return [Math.round(b.x), Math.round(b.width), Math.round(b.y + b.height)]
    }).toEqual([0, 375, 812])
    await cover.locator('.cover-swatch').first().click()
    await expect(page.locator('.page-cover')).toBeVisible()
  })

  test('al seleccionar texto, la barra de edición da el formato y no sale la burbuja de escritorio', async ({ page }) => {
    await page.goto('/dev/mock.html')
    await page.getByRole('navigation', { name: 'Navegación' }).getByRole('button', { name: 'Buscar' }).click()
    await page.getByPlaceholder(/Buscar/).fill('Otra nota')
    await page.keyboard.press('Enter')
    await expect(page.locator('.editor-wrap.is-ready')).toBeVisible()
    const bar = page.getByRole('toolbar', { name: 'Edición' })
    await page.locator('.ProseMirror p', { hasText: 'Una frase clave' }).click()
    // como una pulsación larga sobre «frase»
    await page.evaluate(() => {
      const p = [...document.querySelectorAll('.ProseMirror p')].find((e) => e.textContent!.startsWith('Una frase clave'))!
      const text = p.firstChild!
      const range = document.createRange()
      range.setStart(text, 4)
      range.setEnd(text, 9)
      getSelection()!.removeAllRanges()
      getSelection()!.addRange(range)
    })
    await expect(bar.getByRole('button', { name: 'Enlace web' })).toBeVisible()
    await expect(bar.getByRole('button', { name: 'Insertar bloque (/)' })).toBeHidden()
    await expect(page.locator('.format-menu')).toBeHidden()
    await bar.getByRole('button', { name: 'Negrita' }).click()
    await expect(page.locator('.ProseMirror p strong', { hasText: 'frase' })).toBeVisible()
    // el enlace se escribe en la propia barra
    await bar.getByRole('button', { name: 'Enlace web' }).click()
    const url = bar.getByPlaceholder(/URL/)
    await expect(url).toBeFocused()
    await url.fill('example.com')
    await bar.getByRole('button', { name: 'Poner el enlace' }).click()
    await expect(page.locator('.ProseMirror a[href="https://example.com"]', { hasText: 'frase' })).toBeVisible()
    await expect(url).toBeHidden()
  })

  test('tablero con el dedo: deslizar mueve el lienzo, mantener coge la tarjeta, dos dedos hacen zoom', async ({ page }) => {
    await page.goto('/dev/mock.html')
    await page.getByRole('navigation', { name: 'Navegación' }).getByRole('button', { name: 'Buscar' }).click()
    await page.getByPlaceholder(/Buscar/).fill('Tablero')
    await page.keyboard.press('Enter')
    await expect(page.locator('.kanban-lane-head h3')).toHaveText(['Pendiente', 'En curso', 'Hecho'])
    const lanes = page.locator('.kanban-lane')
    const firstCard = lanes.nth(0).locator('.kanban-card[data-ci]').first()
    const name = (await firstCard.innerText()).trim()
    const before = await lanes.nth(0).locator('.kanban-card[data-ci]').count()
    // toques con el dedo: punteros de tipo «touch», como en Android
    const touch = (type: string, x: number, y: number, id = 1) =>
      page.evaluate(
        ([type, x, y, id]) => {
          const target = type === 'pointerdown' ? document.elementFromPoint(x as number, y as number)! : window
          target.dispatchEvent(
            new PointerEvent(type as string, { bubbles: true, clientX: x as number, clientY: y as number, pointerId: id as number, pointerType: 'touch', isPrimary: id === 1, button: 0 }),
          )
        },
        [type, x, y, id],
      )
    const world = page.locator('.kanban-world')
    const transform = () => world.evaluate((el) => (el as HTMLElement).style.transform)
    // deslizar sobre una tarjeta mueve el lienzo, no la tarjeta
    let c = (await firstCard.boundingBox())!
    const t0 = await transform()
    await touch('pointerdown', c.x + c.width / 2, c.y + 10)
    for (let i = 1; i <= 5; i++) await touch('pointermove', c.x + c.width / 2 - i * 12, c.y + 10)
    await touch('pointerup', c.x - 40, c.y + 10)
    expect(await transform()).not.toBe(t0)
    await expect(lanes.nth(0).locator('.kanban-card[data-ci]')).toHaveCount(before)
    await expect(page.locator('.kanban-edit')).toHaveCount(0)
    // mantener pulsado y arrastrar la lleva a otra lista
    c = (await firstCard.boundingBox())!
    const target = (await lanes.nth(1).boundingBox())!
    await touch('pointerdown', c.x + c.width / 2, c.y + 10)
    await page.waitForTimeout(500)
    for (let i = 1; i <= 6; i++) {
      await touch('pointermove', c.x + c.width / 2 + ((target.x + 40 - c.x - 20) * i) / 6, c.y + 10 + ((target.y + target.height - 20 - c.y - 10) * i) / 6)
    }
    await touch('pointerup', target.x + 40, target.y + target.height - 20)
    await expect(lanes.nth(0).locator('.kanban-card[data-ci]')).toHaveCount(before - 1)
    await expect(lanes.nth(1).locator('.kanban-card[data-ci]', { hasText: name })).toBeVisible()
    // tocar una tarjeta la edita
    c = (await firstCard.locator('.kanban-text > span').first().boundingBox())!
    await touch('pointerdown', c.x + c.width / 2, c.y + c.height / 2)
    await touch('pointerup', c.x + c.width / 2, c.y + c.height / 2)
    await expect(page.locator('.kanban-edit')).toBeVisible()
    await page.keyboard.press('Escape')
    // dos dedos que se separan acercan el tablero
    const box = (await page.locator('.kanban-canvas').boundingBox())!
    const cy = box.y + box.height / 2
    const k = async () => Number((await transform()).match(/scale\(([\d.]+)\)/)![1])
    const k0 = await k()
    await touch('pointerdown', box.x + 150, cy, 1)
    await touch('pointerdown', box.x + 200, cy, 2)
    for (let i = 1; i <= 5; i++) {
      await touch('pointermove', box.x + 150 - i * 10, cy, 1)
      await touch('pointermove', box.x + 200 + i * 10, cy, 2)
    }
    await touch('pointerup', box.x + 100, cy, 1)
    await touch('pointerup', box.x + 250, cy, 2)
    expect(await k()).toBeGreaterThan(k0 * 1.5)
  })

  test('una tabla ancha se desliza de lado sin sacar la página de su ancho', async ({ page }) => {
    await page.goto('/dev/mock.html')
    await page.getByRole('navigation', { name: 'Navegación' }).getByRole('button', { name: 'Buscar' }).click()
    await page.getByPlaceholder(/Buscar/).fill('Otra nota')
    await page.keyboard.press('Enter')
    await expect(page.locator('.editor-wrap.is-ready')).toBeVisible()
    await page.locator('.ProseMirror p').last().click()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('/tabla')
    await expect(page.locator('.slash-menu')).toBeVisible()
    await page.keyboard.press('Enter')
    for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Añadir columna a la derecha' }).click()
    const wrap = page.locator('.ProseMirror .tableWrapper')
    await expect(page.locator('.ProseMirror table tr').first().locator('th, td')).toHaveCount(7)
    const m = await wrap.evaluate((el) => ({
      scroll: el.scrollWidth > el.clientWidth,
      page: document.documentElement.scrollWidth,
      cell: el.querySelector('td')!.getBoundingClientRect().width,
    }))
    expect(m.scroll).toBe(true)
    expect(m.page).toBeLessThanOrEqual(375)
    expect(m.cell).toBeGreaterThanOrEqual(100)
  })

  test('cajón con el dedo: mantener y soltar abre el menú; mantener y arrastrar reordena', async ({ page }) => {
    await page.goto('/dev/mock.html')
    await page.getByRole('navigation', { name: 'Navegación' }).getByRole('button', { name: 'Páginas' }).click()
    await expect(page.locator('.app-frame.nav-open')).toBeVisible()
    // el cajón entra deslizándose: medir las filas a mitad de camino las deja fuera de la pantalla
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'))
    const touch = (type: string, x: number, y: number) =>
      page.evaluate(
        ([type, x, y]) => {
          const target = type === 'pointerdown' ? document.elementFromPoint(x as number, y as number)! : window
          target.dispatchEvent(new PointerEvent(type as string, { bubbles: true, clientX: x as number, clientY: y as number, pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0 }))
        },
        [type, x, y],
      )
    const row = (node: string) => page.locator(`.tree-row[data-node="${node}"]`)
    // mantener y soltar sin moverse: su menú
    let b = (await row('Código.md').boundingBox())!
    await touch('pointerdown', b.x + b.width / 2, b.y + b.height / 2)
    await page.waitForTimeout(550)
    await touch('pointerup', b.x + b.width / 2, b.y + b.height / 2)
    await expect(page.locator('.context-menu')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('.context-menu')).toHaveCount(0)
    // mantener y llevarla al borde de arriba de la primera: queda antes
    b = (await row('Código.md').boundingBox())!
    const first = (await row('Area/Area.md').boundingBox())!
    await touch('pointerdown', b.x + b.width / 2, b.y + b.height / 2)
    await page.waitForTimeout(550)
    const to = { x: first.x + first.width / 2, y: first.y + 3 }
    for (let i = 1; i <= 6; i++) await touch('pointermove', b.x + b.width / 2, b.y + b.height / 2 + ((to.y - b.y - b.height / 2) * i) / 6)
    await expect(page.locator('.tree-touch-ghost')).toHaveText('Código')
    await expect(row('Area/Area.md')).toHaveClass(/is-drop-before/)
    await touch('pointerup', to.x, to.y)
    await expect(page.locator('.tree-touch-ghost')).toHaveCount(0)
    await expect(page.locator('.tree-row').first()).toHaveAttribute('data-node', 'Código.md')
    // y el cajón sigue abierto
    await expect(page.locator('.app-frame.nav-open')).toBeVisible()
  })

  test('en Android, Atrás sin nada a lo que volver deja la app al fondo en vez de cerrarla', async ({ page }) => {
    await page.addInitScript(() => {
      ;(window as unknown as { OnyxAndroid: object }).OnyxAndroid = {
        insets: () => '{}',
        setLightBars: () => {},
        toBackground: () => ((window as unknown as { __onyxBackground: boolean }).__onyxBackground = true),
      }
    })
    await page.goto('/dev/mock.html')
    await expect(page.locator('.home-title')).toBeVisible()
    await expect.poll(() => page.evaluate(() => typeof (window as unknown as { __onyxBack?: unknown }).__onyxBack)).toBe('function')
    await page.evaluate(() => (window as unknown as { __onyxBack: () => void }).__onyxBack())
    await expect.poll(() => page.evaluate(() => (window as unknown as { __onyxBackground?: boolean }).__onyxBackground)).toBe(true)
    expect(await page.evaluate(() => (window as unknown as { __onyxExited?: boolean }).__onyxExited)).toBeFalsy()
  })

  test('el panel de formato ocupa el sitio del teclado y aplica sin perder el cursor', async ({ page }) => {
    await page.goto('/dev/mock.html')
    await page.getByRole('navigation', { name: 'Navegación' }).getByRole('button', { name: 'Buscar' }).click()
    await page.getByPlaceholder(/Buscar/).fill('Otra nota')
    await page.keyboard.press('Enter')
    await expect(page.locator('.editor-wrap.is-ready')).toBeVisible()
    await page.locator('.ProseMirror p', { hasText: 'Una frase clave' }).click()
    const bar = page.getByRole('toolbar', { name: 'Edición' })
    await bar.getByRole('button', { name: 'Formato' }).click()
    const panel = page.getByRole('group', { name: 'Formato' })
    await expect(panel).toBeVisible()
    // el teclado se esconde (inputmode) pero el editor sigue con el foco
    await expect(page.locator('.ProseMirror')).toHaveAttribute('inputmode', 'none')
    await expect(page.locator('.ProseMirror')).toBeFocused()
    // la barra queda justo encima del panel
    const [b, p] = [(await bar.boundingBox())!, (await panel.boundingBox())!]
    expect(Math.round(b.y + b.height)).toBe(Math.round(p.y))
    await panel.getByRole('button', { name: 'Título 2' }).click()
    await expect(page.locator('.ProseMirror h2', { hasText: 'Una frase clave' })).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Título 2' })).toHaveAttribute('aria-pressed', 'true')
    await bar.getByRole('button', { name: 'Volver al teclado' }).click()
    await expect(panel).toBeHidden()
    await expect(page.locator('.ProseMirror')).not.toHaveAttribute('inputmode', 'none')
    await expect(page.locator('.ProseMirror')).toBeFocused()
  })

  test('barra de abajo: navega, se aparta al escribir y los menús salen desde abajo', async ({ page }) => {
    await page.goto('/dev/mock.html')
    const navBar = page.getByRole('navigation', { name: 'Navegación' })
    await expect(navBar).toBeVisible()
    // Inicio no repite lo que ya está en la barra
    await expect(page.locator('.home').getByRole('button', { name: 'Buscar' })).toBeHidden()
    // Páginas abre el cajón; Tareas lo cierra y abre su vista
    await navBar.getByRole('button', { name: 'Páginas' }).click()
    await expect(page.locator('.app-frame.nav-open')).toBeVisible()
    await navBar.getByRole('button', { name: 'Tareas' }).click()
    await expect(page.locator('.app-frame.nav-open')).toHaveCount(0)
    await expect(navBar.getByRole('button', { name: 'Tareas' })).toHaveAttribute('aria-current', 'page')
    // Nueva: crea una página y la abre; al escribir la barra se aparta
    await navBar.getByRole('button', { name: 'Nueva' }).click()
    await expect(page.locator('.editor-wrap.is-ready')).toBeVisible()
    await page.locator('.ProseMirror').click()
    await expect(navBar).toBeHidden()
    await page.getByRole('toolbar', { name: 'Edición' }).getByRole('button', { name: 'Ocultar el teclado' }).click()
    await expect(navBar).toBeVisible()
    // el menú «…» es una hoja pegada abajo, a todo el ancho
    await page.locator('button[data-popover-toggle][title="Más opciones"]').click()
    const sheet = async () => {
      const b = (await page.locator('.page-menu').boundingBox())!
      return [Math.round(b.x), Math.round(b.width), Math.round(b.y + b.height)]
    }
    // (sube con una animación corta)
    await expect.poll(sheet).toEqual([0, 375, 812])
    await expect(page.getByRole('menuitemcheckbox', { name: 'Ancho completo' })).toHaveCount(0)
  })

  test('Atrás de Android: cierra lo de encima, luego vuelve y al final sale', async ({ page }) => {
    const back = () => page.evaluate(() => (window as unknown as { __onyxBack: () => void }).__onyxBack())
    await page.goto('/dev/mock.html')
    await expect.poll(() => page.evaluate(() => typeof (window as unknown as { __onyxBack?: unknown }).__onyxBack)).toBe('function')
    // un diálogo (la búsqueda) se cierra sin navegar
    await page.getByRole('navigation', { name: 'Navegación' }).getByRole('button', { name: 'Buscar' }).click()
    const search = page.getByPlaceholder(/Buscar/)
    await expect(search).toBeVisible()
    await back()
    await expect(search).toBeHidden()
    await expect(page.locator('.home-title')).toBeVisible()
    // abrir una página; su menú «…» se cierra con Atrás y luego se vuelve a Inicio
    await page.getByRole('navigation', { name: 'Navegación' }).getByRole('button', { name: 'Buscar' }).click()
    await search.fill('Otra nota')
    await page.keyboard.press('Enter')
    await expect(page.locator('.note-title-input')).toHaveValue('Otra nota')
    await page.locator('button[data-popover-toggle][title="Más opciones"]').click()
    const menu = page.locator('.page-menu')
    await expect(menu).toBeVisible()
    await back()
    await expect(menu).toBeHidden()
    await expect(page.locator('.note-title-input')).toHaveValue('Otra nota')
    await back()
    await expect(page.locator('.home-title')).toBeVisible()
    // el menú de una página del cajón está encima del cajón: se cierra antes
    await page.getByRole('navigation', { name: 'Navegación' }).getByRole('button', { name: 'Páginas' }).click()
    await expect(page.locator('.app-frame.nav-open')).toBeVisible()
    await page.locator('.tree-row', { hasText: 'Otra nota' }).click({ button: 'right' })
    await expect(page.locator('.context-menu')).toBeVisible()
    await back()
    await expect(page.locator('.context-menu')).toHaveCount(0)
    await expect(page.locator('.app-frame.nav-open')).toBeVisible()
    await back()
    await expect(page.locator('.app-frame.nav-open')).toHaveCount(0)
    // sin nada que cerrar ni a dónde volver: sale
    await back()
    await expect.poll(() => page.evaluate(() => (window as unknown as { __onyxExited?: boolean }).__onyxExited)).toBe(true)
  })
})

test('un proyecto nuevo empieza con «Primeros pasos» (se puede desmarcar)', async ({ page }) => {
  await page.goto('/dev/mock.html?welcome=1')
  await page.getByRole('button', { name: /Nuevo proyecto/ }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Nuevo proyecto' })
  await expect(dialog.getByRole('checkbox', { name: /Primeros pasos/ })).toBeChecked()
  await dialog.getByRole('textbox', { name: 'Nombre' }).fill('Pruebas')
  await dialog.getByRole('button', { name: 'Crear proyecto' }).click()
  await expect(page.locator('.note-title-input')).toHaveValue('Primeros pasos')
  await expect(page.locator('.ProseMirror [data-callout="tip"]')).toBeVisible()
  await expect(page.locator('.ProseMirror')).toContainText('Escribe [[ para enlazar otra página')
})

test('ancho completo por página: se guarda como cssclasses y ensancha solo esa página', async ({ page }) => {
  await openNote(page, 'Otra nota')
  const narrow = (await page.locator('.ProseMirror').boundingBox())!.width
  await page.locator('button[data-popover-toggle][title="Más opciones"]').click()
  await page.getByRole('menuitemcheckbox', { name: 'Ancho completo' }).click()
  await expect(page.locator('.editor-wrap.wide')).toBeVisible()
  expect((await page.locator('.ProseMirror').boundingBox())!.width).toBeGreaterThan(narrow)
  await expect.poll(async () => (await writes(page)).length).toBeGreaterThan(0)
  const raw = await page.evaluate(() => (window as unknown as { __onyxFiles: Map<string, string> }).__onyxFiles.get('Otra nota.md'))
  expect(raw).toMatch(/^---\ncssclasses:\n {2}- wide\n---\n/)
  await page.locator('button[data-popover-toggle][title="Más opciones"]').click()
  await expect(page.getByRole('menuitemcheckbox', { name: 'Ancho completo' })).toHaveAttribute('aria-checked', 'true')
})

test('bloquear una página la deja en solo lectura y se desbloquea desde su aviso', async ({ page }) => {
  await openNote(page, 'Otra nota')
  await page.locator('button[data-popover-toggle][title="Más opciones"]').click()
  await page.getByRole('menuitemcheckbox', { name: 'Bloquear página' }).click()
  await expect(page.locator('.ProseMirror')).toHaveAttribute('contenteditable', 'false')
  await expect(page.locator('.note-title-input')).toHaveAttribute('readonly', '')
  await expect.poll(async () => (await writes(page)).length).toBeGreaterThan(0)
  const raw = await page.evaluate(() => (window as unknown as { __onyxFiles: Map<string, string> }).__onyxFiles.get('Otra nota.md'))
  expect(raw).toMatch(/^---\nlocked: true\n---\n/)
  await page.locator('.page-locked').click()
  await expect(page.locator('.ProseMirror')).toHaveAttribute('contenteditable', 'true')
  await expect(page.locator('.page-locked')).toBeHidden()
})

test('renombrar el proyecto renombra su carpeta; si ya hay otra, queda «Nombre 2»', async ({ page }) => {
  await page.goto('/dev/mock.html')
  const title = page.locator('.home-title')
  await expect(title).toHaveValue('vault-simulado')
  await title.fill('Programacion')
  await title.press('Enter')
  await expect.poll(() => page.evaluate(() => (window as unknown as { __onyxRenamedVault?: { name: string } }).__onyxRenamedVault?.name)).toBe('Programacion')
  await expect(title).toHaveValue('Programacion')

  await title.fill('Ocupado')
  await title.press('Enter')
  await expect(page.getByText('Ya había una carpeta «Ocupado»: este proyecto se llama «Ocupado 2»')).toBeVisible()
  await expect(title).toHaveValue('Ocupado 2')
})

test('si el nombre del proyecto no coincide con su carpeta, confirmarlo la renombra', async ({ page }) => {
  await page.goto('/dev/mock.html?project=Programacion')
  const title = page.locator('.home-title')
  await expect(title).toHaveValue('Programacion')
  await title.click()
  await title.press('Enter')
  await expect.poll(() => page.evaluate(() => (window as unknown as { __onyxRenamedVault?: { name: string } }).__onyxRenamedVault?.name)).toBe('Programacion')
})

test('@ menciona una página (queda como [[enlace]]) o una fecha', async ({ page }) => {
  await openNote(page, 'Otra nota')
  await page.locator('.ProseMirror p').last().click()
  await page.keyboard.press('End')
  await page.keyboard.type(' @')
  const menu = page.locator('.suggest-menu')
  await expect(menu.getByRole('option').first()).toContainText('Hoy')
  await page.keyboard.type('proyecto on')
  await expect(menu.getByRole('option', { name: /Proyecto Onyx/ }).first()).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.locator('.ProseMirror .wikilink', { hasText: 'Proyecto Onyx' }).last()).toBeVisible()
  await expect.poll(async () => (await writes(page)).at(-1)?.body ?? '').toContain('[[Proyecto Onyx]]')

  // sin diario activado, la fecha queda escrita
  await page.keyboard.type('@mañ')
  await expect(menu.getByRole('option').first()).toContainText('Mañana')
  await page.keyboard.press('Enter')
  const tomorrow = await page.evaluate(() => {
    const d = new Date()
    d.setDate(d.getDate() + 1)
    const months = ['ene.', 'feb.', 'mar.', 'abr.', 'may.', 'jun.', 'jul.', 'ago.', 'sept.', 'oct.', 'nov.', 'dic.']
    return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`
  })
  await expect.poll(async () => (await writes(page)).at(-1)?.body ?? '').toContain(`[[Proyecto Onyx]] ${tomorrow}`)

  // un correo (a@b) no abre el menú
  await page.keyboard.type('ana@correo')
  await expect(menu).toBeHidden()
})

test('con el diario activado, @mañana enlaza a su nota y al abrirla se crea en el diario', async ({ page }) => {
  await page.goto('/dev/mock.html?journal=1')
  await sidebarItem(page, 'Otra nota').click()
  await expect(page.locator('.editor-wrap.is-ready')).toBeVisible()
  await page.locator('.ProseMirror p').last().click()
  await page.keyboard.press('End')
  await page.keyboard.type(' @mañana')
  await expect(page.locator('.suggest-menu').getByRole('option').first()).toContainText('Mañana')
  await page.keyboard.press('Enter')
  const link = page.locator('.ProseMirror .wikilink').last()
  await expect(link).toContainText(/\d/)
  await expect.poll(async () => (await writes(page)).at(-1)?.body ?? '').toMatch(/\[\[Diario\/[^\]|]+\|[^\]]+\]\]/)
  const before = (await fileList(page)).filter((f) => f.startsWith('Diario/')).length
  await link.click()
  await expect.poll(async () => (await fileList(page)).filter((f) => f.startsWith('Diario/')).length).toBe(before + 1)
})

test('pestañas: Ctrl+clic en un enlace abre otra, se cambia, se cierra y Ctrl+T/Ctrl+W', async ({ page }) => {
  await openNote(page, 'Otra nota')
  const tabs = page.getByRole('tablist', { name: 'Pestañas' })
  await expect(tabs).toBeHidden()
  const link = page.locator('.ProseMirror .wikilink', { hasText: 'obsidian-completa' })
  const box = (await link.boundingBox())!
  await link.click({ modifiers: ['Control'], position: { x: box.width - 12, y: box.height / 2 } })
  await expect(page.locator('.note-title-input')).toHaveValue('obsidian-completa')
  await expect(tabs.getByRole('tab')).toHaveText(['Otra nota', 'obsidian-completa'])
  await expect(tabs.getByRole('tab', { name: 'obsidian-completa' })).toHaveAttribute('aria-selected', 'true')

  // volver a la primera conserva su página
  await tabs.getByRole('tab', { name: 'Otra nota' }).click()
  await expect(page.locator('.note-title-input')).toHaveValue('Otra nota')

  // clic central en la barra lateral: otra pestaña
  await sidebarItem(page, 'Panel').click({ button: 'middle' })
  await expect(tabs.getByRole('tab')).toHaveText(['Otra nota', 'Panel', 'obsidian-completa'])
  await expect(page.locator('.note-title-input')).toHaveValue('Panel')

  // Ctrl+Tab pasa a la siguiente; Ctrl+W cierra la activa
  await page.keyboard.press('Control+Tab')
  await expect(page.locator('.note-title-input')).toHaveValue('obsidian-completa')
  await page.keyboard.press('Control+w')
  await expect(tabs.getByRole('tab')).toHaveText(['Otra nota', 'Panel'])
  await expect(page.locator('.note-title-input')).toHaveValue('Panel')
  // Ctrl+Mayús+T la devuelve a su sitio
  await page.keyboard.press('Control+Shift+t')
  await expect(tabs.getByRole('tab')).toHaveText(['Otra nota', 'Panel', 'obsidian-completa'])
  await expect(page.locator('.note-title-input')).toHaveValue('obsidian-completa')
  await page.keyboard.press('Control+w')

  // Ctrl+T: pestaña nueva en Inicio
  await page.keyboard.press('Control+t')
  await expect(tabs.getByRole('tab')).toHaveText(['Otra nota', 'Panel', 'Inicio'])
  await expect(page.locator('.home-title')).toBeVisible()

  // cerrar con la X hasta quedar una: la barra desaparece
  await tabs.getByRole('button', { name: 'Cerrar «Inicio»' }).click()
  await tabs.getByRole('button', { name: 'Cerrar «Otra nota»' }).click()
  await expect(tabs).toBeHidden()
  await expect(page.locator('.note-title-input')).toHaveValue('Panel')
})

test('cada pestaña tiene su propio Atrás/Adelante', async ({ page }) => {
  await openNote(page, 'Otra nota')
  await sidebarItem(page, 'Panel').click()
  await expect(page.locator('.note-title-input')).toHaveValue('Panel')
  const back = page.locator('.topbar button[title^="Atrás"]')
  const forward = page.locator('.topbar button[title^="Adelante"]')
  // una pestaña abierta desde un enlace empieza sin historial
  await sidebarItem(page, 'obsidian-completa').click({ button: 'middle' })
  const tabs = page.getByRole('tablist', { name: 'Pestañas' })
  await expect(tabs.getByRole('tab', { name: 'obsidian-completa' })).toHaveAttribute('aria-selected', 'true')
  await expect(back).toBeDisabled()
  await sidebarItem(page, 'Otra nota').click()
  await expect(page.locator('.note-title-input')).toHaveValue('Otra nota')
  await expect(back).toBeEnabled()
  // la primera conserva el suyo: Atrás va a la página anterior de esa pestaña
  await tabs.getByRole('tab', { name: 'Panel' }).click()
  await expect(page.locator('.note-title-input')).toHaveValue('Panel')
  await page.keyboard.press('Alt+ArrowLeft')
  await expect(page.locator('.note-title-input')).toHaveValue('Otra nota')
  await forward.click()
  await expect(page.locator('.note-title-input')).toHaveValue('Panel')
  // y la segunda, el suyo
  await page.keyboard.press('Control+Tab')
  await expect(page.locator('.note-title-input')).toHaveValue('Otra nota')
  await back.click()
  await expect(page.locator('.note-title-input')).toHaveValue('obsidian-completa')
  await expect(back).toBeDisabled()
})

test('renombrar una página abierta en otra pestaña sigue a la página', async ({ page }) => {
  await openNote(page, 'Otra nota')
  await sidebarItem(page, 'Panel').click({ button: 'middle' })
  const tabs = page.getByRole('tablist', { name: 'Pestañas' })
  await expect(tabs.getByRole('tab')).toHaveText(['Otra nota', 'Panel'])
  await sidebarItem(page, 'Otra nota').click({ button: 'right' })
  await page.getByRole('menuitem', { name: /Renombrar/ }).click()
  await page.keyboard.press('Control+a')
  await page.keyboard.type('Nota renombrada')
  await page.keyboard.press('Enter')
  await expect(tabs.getByRole('tab')).toHaveText(['Nota renombrada', 'Panel'])
  await tabs.getByRole('tab', { name: 'Nota renombrada' }).click()
  await expect(page.locator('.note-title-input')).toHaveValue('Nota renombrada')
})

test('renombrar una página fijada en una sección sin poder guardar la sección lo dice', async ({ page }) => {
  // la sección se actualizaba en segundo plano y, si fallaba, no se enteraba nadie
  await page.goto('/dev/mock.html?sections=1')
  await expect(sidebarItem(page, 'Otra nota').first()).toBeVisible({ timeout: 20_000 })
  await page.evaluate(() => {
    ;(window as unknown as { __onyxFailConfig: number }).__onyxFailConfig = 1
  })
  await sidebarItem(page, 'Otra nota').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: /Renombrar/ }).click()
  await page.keyboard.press('Control+a')
  await page.keyboard.type('Nota renombrada')
  await page.keyboard.press('Enter')
  await expect(page.locator('.error-banner')).toContainText('sin permiso')
})

test('las pestañas vuelven al reabrir el proyecto y se ordenan arrastrando', async ({ page }) => {
  await openNote(page, 'Otra nota')
  await sidebarItem(page, 'Panel').click({ button: 'middle' })
  const tabs = page.getByRole('tablist', { name: 'Pestañas' })
  await expect(tabs.getByRole('tab')).toHaveText(['Otra nota', 'Panel'])

  await tabs.getByRole('tab', { name: 'Panel' }).dragTo(tabs.getByRole('tab', { name: 'Otra nota' }))
  await expect(tabs.getByRole('tab')).toHaveText(['Panel', 'Otra nota'])

  await page.reload()
  await expect(tabs.getByRole('tab')).toHaveText(['Panel', 'Otra nota'])
  await expect(tabs.getByRole('tab', { name: 'Panel' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.note-title-input')).toHaveValue('Panel')
})

test('al reabrir vuelve a la última página, salvo con «Al abrir un proyecto: Inicio»', async ({ page }) => {
  await openNote(page, 'Otra nota')
  await page.reload()
  await expect(page.locator('.note-title-input')).toHaveValue('Otra nota')
  await expect(page.getByRole('tablist', { name: 'Pestañas' })).toBeHidden()

  await page.locator('.sidebar').getByRole('button', { name: /Ajustes/ }).first().click()
  await page.getByRole('button', { name: 'Inicio', exact: true }).last().click()
  await page.keyboard.press('Escape')
  await page.reload()
  await expect(page.locator('.home-title')).toBeVisible()
})

test('un webview demasiado antiguo explica qué actualizar en vez de quedarse en blanco', async ({ page }) => {
  await page.addInitScript(() => {
    delete (Array.prototype as { findLast?: unknown }).findLast
  })
  await page.goto('/dev/mock.html')
  await expect(page.getByRole('alert')).toContainText('demasiado antiguo')
  await expect(page.locator('.sidebar')).toHaveCount(0)
})

test('sin color-mix() la app arranca con un aviso que se puede cerrar', async ({ page }) => {
  await page.addInitScript(() => {
    const supports = CSS.supports.bind(CSS)
    CSS.supports = ((a: string, b?: string) => (String(b ?? a).includes('color-mix') ? false : b === undefined ? supports(a) : supports(a, b))) as typeof CSS.supports
  })
  await page.goto('/dev/mock.html')
  const alert = page.getByRole('alert').filter({ hasText: 'colores' })
  await expect(alert).toBeVisible()
  await expect(page.locator('.sidebar')).toBeVisible()
  await alert.getByRole('button', { name: 'Cerrar' }).click()
  await expect(alert).toHaveCount(0)
})

test('un PDF incrustado se dibuja (pdf.js legacy)', async ({ page }) => {
  await openNote(page, 'Medios')
  const pdf = page.locator('.pdf-view').first()
  await expect(pdf.locator('.pdf-page-total')).not.toHaveText('/ –', { timeout: 15000 })
  await expect(pdf.locator('canvas').first()).toBeVisible()
})

test('si no se puede guardar lo dice y lo reintenta solo hasta que se guarda', async ({ page }) => {
  await openNote(page, 'Otra nota')
  await page.evaluate(() => {
    ;(window as unknown as { __onyxFailWrites: number }).__onyxFailWrites = 1
  })
  await page.locator('.ProseMirror p').last().click()
  await page.keyboard.press('End')
  await page.keyboard.type(' reintento')
  const banner = page.locator('.error-banner')
  await expect(banner).toContainText('No se pudo guardar «Otra nota»: Error de disco: disco lleno')
  // el reintento (a los 2 s) sí entra: el aviso se va y el texto está en disco
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __onyxFiles: Map<string, string> }).__onyxFiles.get('Otra nota.md')), { timeout: 8000 })
    .toContain('reintento')
  await expect(banner).toHaveCount(0)
})

test('una nota de solo lectura: avisa una vez, no reintenta sin fin y lo escrito no se pierde al salir', async ({ page }) => {
  await openNote(page, 'Otra nota')
  await page.evaluate(() => {
    const w = window as unknown as { __onyxReadOnly: string; __onyxTries: number; __TAURI_INTERNALS__: { invoke: (c: string, ...rest: unknown[]) => unknown } }
    w.__onyxReadOnly = 'Otra nota.md'
    // cuenta los intentos de escribirla
    w.__onyxTries = 0
    const invoke = w.__TAURI_INTERNALS__.invoke
    w.__TAURI_INTERNALS__.invoke = (c, ...rest) => {
      if (c === 'write_note') w.__onyxTries++
      return invoke(c, ...rest)
    }
  })
  await page.locator('.ProseMirror p').last().click()
  await page.keyboard.press('End')
  await page.keyboard.type(' sin guardar')
  const banner = page.locator('.error-banner')
  await expect(banner).toContainText('marcado de solo lectura')
  // pasan los reintentos de 2, 4 y 8 s: ni se vuelve a escribir ni a avisar
  await page.waitForTimeout(500)
  await expect(banner).toHaveCount(0, { timeout: 9000 })
  await page.waitForTimeout(6000)
  await expect(banner).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { __onyxTries: number }).__onyxTries)).toBe(1)
  // salir de la nota: la primera vez se queda, con lo escrito, y dice por qué
  await sidebarItem(page, 'Enlaza a portada').click()
  await expect(banner).toContainText('Si vuelves a salir')
  await expect(page.locator('.note-title-input')).toHaveValue('Otra nota')
  await expect(page.locator('.ProseMirror')).toContainText('sin guardar')
  // la segunda vez sí sale
  await sidebarItem(page, 'Enlaza a portada').click()
  await expect(page.locator('.note-title-input')).toHaveValue('Enlaza a portada')
})

/** Otro programa cambia una nota del proyecto (como lo vería el vigilante). */
async function externalEdit(page: Page, path: string, content: string) {
  await page.evaluate(
    ([p, c]) => (window as unknown as { __onyxExternal: (p: string, c: string) => Promise<void> }).__onyxExternal(p, c),
    [path, content],
  )
}

test('un cambio de fuera mientras escribes: se guarda lo tuyo y avisa de que lo otro está en el historial', async ({ page }) => {
  await openNote(page, 'Otra nota')
  // el primer intento de guardar falla: lo escrito sigue sin guardar 2 s
  await page.evaluate(() => {
    ;(window as unknown as { __onyxFailWrites: number }).__onyxFailWrites = 1
  })
  await page.locator('.ProseMirror p').last().click()
  await page.keyboard.press('End')
  await page.keyboard.type(' mío')
  await expect(page.locator('.error-banner')).toBeVisible()
  await externalEdit(page, 'Otra nota.md', '# Otra nota\n\nTexto de otro programa.\n')
  const toast = page.locator('.toast')
  await expect(toast).toContainText('Se guardó lo tuyo', { timeout: 8000 })
  expect(await page.evaluate(() => (window as unknown as { __onyxFiles: Map<string, string> }).__onyxFiles.get('Otra nota.md'))).toContain('mío')
  await toast.getByRole('button', { name: 'Historial de versiones' }).click()
  await expect(page.getByRole('dialog', { name: 'Versiones anteriores' })).toBeVisible()
})

test('un cambio de fuera con lo tuyo deshecho: se carga lo de fuera', async ({ page }) => {
  await openNote(page, 'Otra nota')
  await page.evaluate(() => {
    ;(window as unknown as { __onyxFailWrites: number }).__onyxFailWrites = 1
  })
  await page.locator('.ProseMirror p').last().click()
  await page.keyboard.press('End')
  await page.keyboard.type('x')
  await expect(page.locator('.error-banner')).toBeVisible()
  await externalEdit(page, 'Otra nota.md', '# Otra nota\n\nTexto de otro programa.\n')
  await page.keyboard.press('Control+z')
  await expect(page.locator('.ProseMirror')).toContainText('Texto de otro programa.', { timeout: 8000 })
  await expect(page.locator('.toast')).toHaveCount(0)
})

test('una nota que no es texto UTF-8: se dice por qué y no se escribe nada encima', async ({ page }) => {
  await page.goto('/dev/mock.html')
  await page.evaluate(() => {
    ;(window as unknown as { __onyxUnreadable: string }).__onyxUnreadable = 'Otra nota.md'
  })
  await sidebarItem(page, 'Otra nota').click()
  const alert = page.getByRole('alert')
  await expect(alert).toContainText('No es texto UTF-8')
  await expect(alert).toContainText('El archivo sigue intacto')
  await page.keyboard.type('texto')
  await page.waitForTimeout(1000)
  expect((await writes(page)).filter((w) => w.path === 'Otra nota.md')).toHaveLength(0)
  // con el archivo ya legible, «Reintentar» lo abre
  await page.evaluate(() => {
    ;(window as unknown as { __onyxUnreadable: string }).__onyxUnreadable = ''
  })
  await alert.getByRole('button', { name: 'Reintentar' }).click()
  await expect(page.locator('.editor-wrap.is-ready')).toBeVisible()
})

test('al pasar a segundo plano se guarda sin esperar al autoguardado', async ({ page }) => {
  await openNote(page, 'Otra nota')
  await page.locator('.ProseMirror p').last().click()
  await page.keyboard.press('End')
  await page.keyboard.type(' fondo')
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  // antes de los 700 ms del autoguardado
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __onyxFiles: Map<string, string> }).__onyxFiles.get('Otra nota.md')), { timeout: 500, intervals: [50] })
    .toContain('fondo')
})

test('un bloque que falla al dibujarse se queda en un aviso; el resto de la página sigue', async ({ page }) => {
  // KaTeX roto: cada fórmula lanza un error al dibujarse
  await page.route(/\/katex\.js/, (route) =>
    route.fulfill({ contentType: 'text/javascript', body: 'export default { renderToString() { throw new Error("KaTeX roto") } }' }),
  )
  await openNote(page, 'obsidian-completa')
  await expect(page.locator('.node-crash').first()).toBeVisible()
  await expect(page.locator('.node-crash').first()).toHaveAttribute('title', 'KaTeX roto')
  // la página no se cae: título, barra lateral y edición siguen
  await expect(page.locator('.note-title-input')).toHaveValue('obsidian-completa')
  await expect(page.locator('.crash-screen')).toHaveCount(0)
  await page.locator('.ProseMirror p').last().click()
  await page.keyboard.press('End')
  await page.keyboard.type(' sigue')
  await expect(page.locator('.ProseMirror')).toContainText('sigue')
})

test('una vista que falla deja la barra lateral y se puede volver a Inicio', async ({ page }) => {
  await page.route(/components\/GraphView\.tsx/, (route) => route.abort())
  await page.goto('/dev/mock.html')
  await expect(page.locator('.home-title')).toBeVisible()
  await page.keyboard.press('Control+g')
  const crash = page.locator('.view-crash')
  await expect(crash).toBeVisible()
  await expect(page.locator('.crash-screen')).toHaveCount(0)
  await expect(page.locator('.sidebar')).toBeVisible()
  await crash.getByRole('button', { name: 'Ir a Inicio' }).click()
  await expect(page.locator('.home-title')).toBeVisible()
  // y otra página se abre con normalidad
  await sidebarItem(page, 'Otra nota').click()
  await expect(page.locator('.note-title-input')).toHaveValue('Otra nota')
})

test('la vista previa de un enlace sigue al enlace al hacer scroll', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 500 })
  await openNote(page, 'obsidian-completa')
  const link = page.locator('.ProseMirror .wikilink[data-preview]').first()
  await link.scrollIntoViewIfNeeded()
  await link.hover()
  const preview = page.locator('.link-preview')
  await expect(preview).toBeVisible()
  const before = (await preview.boundingBox())!.y
  const linkBefore = (await link.boundingBox())!.y
  // el contenedor con scroll de la página
  await page.evaluate(() => {
    let el = document.querySelector('.ProseMirror')?.parentElement ?? null
    while (el && !(el.scrollHeight > el.clientHeight && /(auto|scroll)/.test(getComputedStyle(el).overflowY))) el = el.parentElement
    el?.scrollBy(0, 40)
  })
  const linkAfter = (await link.boundingBox())!.y
  expect(linkAfter).toBeLessThan(linkBefore)
  if (linkAfter >= 0) {
    await expect.poll(async () => Math.round((await preview.boundingBox())?.y ?? -999)).toBe(Math.round(before - (linkBefore - linkAfter)))
  } else {
    await expect(preview).toBeHidden()
  }
})

test('abrir de nuevo una página a la que se saltó por un enlace a su sección empieza arriba', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 })
  await openNote(page, 'Enlaza a portada')
  const scrollTop = () => page.evaluate(() => document.querySelector('.editor-content')?.scrollTop ?? -1)
  const link = page.locator('.ProseMirror .wikilink', { hasText: 'Final' })
  const box = (await link.boundingBox())!
  await link.click({ position: { x: box.width - 10, y: box.height / 2 } })
  await expect(page.locator('.note-title-input')).toHaveValue('Con portada')
  await expect.poll(scrollTop).toBeGreaterThan(100)
  // otra vez desde la barra lateral: arriba, con el título y el icono a la vista
  await sidebarItem(page, 'Otra nota').click()
  await expect(page.locator('.note-title-input')).toHaveValue('Otra nota')
  await sidebarItem(page, 'Con portada').click()
  await expect(page.locator('.note-title-input')).toHaveValue('Con portada')
  await page.waitForTimeout(600)
  expect(await scrollTop()).toBe(0)
  await expect(page.locator('.note-title-input')).toBeInViewport()
})

test('arrastrar un bloque a una página (barra lateral o enlace) lo mueve al final de esa página', async ({ page }) => {
  await openNote(page, 'Otra nota')
  const files = () => page.evaluate(() => Object.fromEntries((window as unknown as { __onyxFiles: Map<string, string> }).__onyxFiles))
  // Playwright no maneja el arrastre nativo desde el asa: eventos de arrastre a mano
  const dragBlock = async (block: string, target: string) => {
    await page.locator(block).first().hover({ position: { x: 10, y: 5 } })
    await expect(page.locator('.block-handle-grip')).toBeVisible()
    return page.evaluate(
      async ({ target }) => {
        const dt = new DataTransfer()
        const grip = document.querySelector('.block-handle-grip')!
        const to = document.querySelector(target)!
        grip.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }))
        const over = new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt })
        to.dispatchEvent(over)
        await new Promise((r) => setTimeout(r, 50))
        const lit = (to.closest('.tree-row') ?? to).className
        to.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }))
        grip.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }))
        return { accepted: over.defaultPrevented, lit }
      },
      { target },
    )
  }
  // a una página de la barra lateral (que se marca al pasar por encima)
  const toRow = await dragBlock('.ProseMirror > p:has-text("Una frase clave")', '.tree-row[data-node="Panel.md"]')
  expect(toRow.accepted).toBe(true)
  expect(toRow.lit).toContain('is-drop')
  await expect(page.locator('.ProseMirror > p', { hasText: 'Una frase clave' })).toHaveCount(0)
  await expect.poll(async () => (await files())['Panel.md']).toMatch(/Una frase clave para citar\. \^clave\s*$/)
  // sobre un enlace del documento a otra página
  const toLink = await dragBlock('.ProseMirror > h1', '.ProseMirror .wikilink[data-preview="obsidian-completa.md"]')
  expect(toLink.accepted).toBe(true)
  expect(toLink.lit).toContain('is-block-drop')
  await expect(page.locator('.ProseMirror > h1')).toHaveCount(0)
  await expect.poll(async () => (await files())['obsidian-completa.md']).toMatch(/# Otra nota\s*$/)
  await expect(page.locator('.ProseMirror')).toContainText('Enlazada desde')
  // un bloque no se suelta en un enlace que va dentro de él mismo
  const self = await dragBlock('.ProseMirror > p:has-text("Enlazada desde")', '.ProseMirror .wikilink[data-preview="obsidian-completa.md"]')
  expect(self.lit).not.toContain('is-block-drop')
})

test('una página con el título largo lo enseña entero', async ({ page }) => {
  await openNote(page, 'Otra nota')
  await page.setViewportSize({ width: 390, height: 800 })
  await page.keyboard.press('Control+k')
  await page.keyboard.type('Una página con un título bastante largo que no cabe en una línea')
  await page.keyboard.press('Enter')
  const title = page.locator('.note-title-input')
  await expect(title).toHaveValue(/Una página con un título/)
  // creada desde la búsqueda: se escribe directamente el texto
  await expect(page.locator('.ProseMirror')).toBeFocused()
  expect(await title.evaluate((el) => el.scrollHeight <= el.clientHeight + 1 && el.clientHeight > 60)).toBe(true)
})

test('la búsqueda encuentra las bases de datos por su nombre', async ({ page }) => {
  await openNote(page, 'Otra nota')
  await page.keyboard.press('Control+k')
  await page.keyboard.type('Biblioteca')
  await page.keyboard.press('Enter')
  await expect(page.locator('.base-table')).toBeVisible()
})

test('las fechas de las tareas se leen y el archivo no cambia', async ({ page }) => {
  await openNote(page, 'Proyecto Onyx')
  const when = page.locator('.task-when').first()
  await expect(when).toHaveAttribute('data-label', /ayer|yesterday/)
  await expect(when).toHaveCSS('font-size', '0px')
  await page.locator('.ProseMirror li p').first().click({ position: { x: 5, y: 8 } })
  await expect(when).toHaveCSS('font-size', '13px')
  await page.waitForTimeout(800)
  expect(await writes(page)).toEqual([])
})

test('Esc cierra los diálogos y los atajos no actúan por debajo', async ({ page }) => {
  await openNote(page, 'Otra nota')
  await page.locator('.sb-sync, .sidebar-sync').or(page.getByText('Sincronizar con GitHub')).first().click()
  await expect(page.locator('.dialog-overlay')).toBeVisible()
  await page.keyboard.press('Control+k')
  await expect(page.locator('.dialog-overlay')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page.locator('.dialog-overlay')).toHaveCount(0)
})

for (const [os, steps] of [
  ['Windows NT 10.0; Win64; x64', ['plugin:updater|install']],
  ['X11; Linux x86_64', ['plugin:updater|install', 'plugin:process|restart']],
] as const) {
  test(`al abrir, una versión nueva sale en una ventana y se instala desde ahí (${os.slice(0, 3)})`, async ({ browser }) => {
    const page = await (await browser.newContext({ userAgent: `Mozilla/5.0 (${os}) Chrome/140`, colorScheme: 'dark' })).newPage()
    await page.goto('http://localhost:5174/dev/mock.html?update=9.9.9')
    const box = page.locator('.update-dialog')
    await expect(box).toContainText('Onyx 9.9.9', { timeout: 15_000 })
    await page.screenshot({ path: 'test-results/update-desktop.png' })
    await box.getByRole('button', { name: /Más tarde|Later/ }).click()
    await expect(box).toHaveCount(0)
    await page.reload()
    // «Instalar solas» (lo predeterminado): ya está descargada, solo falta reiniciar
    await expect(box).toContainText('está lista', { timeout: 15_000 })
    await box.locator('.btn-primary').click()
    await expect.poll(() => page.evaluate(() => (window as unknown as { __onyxUpdate?: string[] }).__onyxUpdate)).toEqual(steps)
  })
}

test('en Android la descarga Onyx y abre el instalador del sistema', async ({ browser }) => {
  const page = await (
    await browser.newContext({ userAgent: 'Mozilla/5.0 (Linux; Android 15) Chrome/140 Mobile', viewport: { width: 390, height: 800 } })
  ).newPage()
  await page.addInitScript(() => {
    const calls: string[] = []
    Object.assign(window, {
      __onyxUpdate: calls,
      OnyxAndroid: { insets: () => '{"top":0,"right":0,"bottom":0,"left":0}', setLightBars() {}, installUpdate: () => (calls.push('instalador'), 'started') },
    })
  })
  await page.goto('http://localhost:5174/dev/mock.html?update=9.9.9')
  const box = page.locator('.update-dialog')
  await expect(box).toContainText('Tareas más claras')
  await expect(box).not.toContainText('Descargas')
  await page.screenshot({ path: 'test-results/update-mobile.png' })
  await box.locator('.btn-primary').click()
  await expect(box).toContainText('Onyx se cerrará')
  expect(await page.evaluate(() => (window as unknown as { __onyxUpdate?: string[] }).__onyxUpdate)).toEqual(['download_update', 'instalador'])
})

test('en Android, si no hace falta preguntar, se instala sola al salir de la app', async ({ browser }) => {
  const page = await (
    await browser.newContext({ userAgent: 'Mozilla/5.0 (Linux; Android 15) Chrome/140 Mobile', viewport: { width: 390, height: 800 } })
  ).newPage()
  await page.addInitScript(() => {
    const calls: string[] = []
    Object.assign(window, {
      __onyxUpdate: calls,
      OnyxAndroid: {
        insets: () => '{"top":0,"right":0,"bottom":0,"left":0}',
        setLightBars() {},
        canUpdateSilently: () => true,
        installOnLeave: (on: boolean) => calls.push(`al salir: ${on}`),
        installUpdate: () => (calls.push('instalador'), 'started'),
      },
    })
  })
  await page.goto('http://localhost:5174/dev/mock.html?update=9.9.9')
  await expect(page.getByText('se instalará cuando salgas')).toBeVisible()
  await expect(page.locator('.update-dialog')).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { __onyxUpdate?: string[] }).__onyxUpdate)).toEqual(['download_update', 'al salir: true'])
})

test('Android: «Compartir con Onyx» crea una página con el enlace y la imagen, y los atajos del icono', async ({ browser }) => {
  const page = await (
    await browser.newContext({ userAgent: 'Mozilla/5.0 (Linux; Android 15) Chrome/140 Mobile', viewport: { width: 390, height: 800 } })
  ).newPage()
  await page.addInitScript(() => {
    const queue = [JSON.stringify({ kind: 'share', text: 'https://www.ejemplo.org/articulo', files: ['/cache/shared/foto playa.jpg'] })]
    Object.assign(window, {
      __onyxQueue: queue,
      OnyxAndroid: { insets: () => '{"top":0,"right":0,"bottom":0,"left":0}', setLightBars() {}, takeAction: () => queue.shift() ?? '' },
    })
  })
  await page.goto('http://localhost:5174/dev/mock.html')
  await expect(page.locator('.note-title-input')).toHaveValue('ejemplo.org', { timeout: 20_000 })
  await expect.poll(async () => (await writes(page)).find((w) => w.path === 'ejemplo.org.md')?.body ?? '').toBe(
    '<https://www.ejemplo.org/articulo>\n\n![foto playa.jpg](<_onyx/assets/images/foto playa.jpg>)\n',
  )
  await expect(page.locator('.ProseMirror img[alt="foto playa.jpg"]')).toHaveCount(1)
  // un atajo con la app ya abierta (llega el evento)
  await page.evaluate(() => {
    ;(window as unknown as { __onyxQueue: string[] }).__onyxQueue.push(JSON.stringify({ kind: 'search' }))
    window.dispatchEvent(new CustomEvent('onyx-action'))
  })
  await expect(page.getByPlaceholder(/Buscar/)).toBeVisible()
})

test('enfocar una página: la barra lateral y la búsqueda se quedan en su rama, y se recuerda', async ({ page }) => {
  await page.goto('/dev/mock.html')
  await sidebarItem(page, 'Proyecto Onyx').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Enfocar esta página' }).click()
  const hoist = page.locator('.sb-hoist')
  await expect(hoist).toContainText('Proyecto Onyx')
  await expect(sidebarItem(page, 'Diseño')).toBeVisible()
  await expect(sidebarItem(page, 'Otra nota')).toHaveCount(0)
  // la búsqueda empieza dentro de la rama
  await page.keyboard.press('Control+k')
  const input = page.getByPlaceholder(/Buscar/)
  await input.fill('nota')
  await expect(page.locator('.search-scope')).toHaveText('En Proyecto Onyx ×')
  await expect(page.locator('.search-row', { hasText: 'Otra nota' })).toHaveCount(0)
  await page.locator('.search-scope').click()
  await expect(page.locator('.search-row', { hasText: 'Otra nota' }).first()).toBeVisible()
  await page.keyboard.press('Escape')
  // se recuerda al volver a abrir
  await page.reload()
  await expect(page.locator('.sb-hoist')).toContainText('Proyecto Onyx')
  await page.getByRole('button', { name: 'Ver todo' }).click()
  await expect(page.locator('.sb-hoist')).toHaveCount(0)
  await expect(sidebarItem(page, 'Otra nota')).toBeVisible()
})

test('accesibilidad: «Sistema» sigue el alto contraste del sistema y «Reducir animaciones» se aplica', async ({ page }) => {
  await page.emulateMedia({ contrast: 'more' })
  await page.goto('/dev/mock.html')
  await expect(page.locator('html')).toHaveCSS('--onyx-bg', '#000000')
  // si el sistema deja de pedirlo, vuelve al tema normal sin reiniciar
  await page.emulateMedia({ contrast: 'no-preference' })
  await expect(page.locator('html')).not.toHaveCSS('--onyx-bg', '#000000')
  await page.getByRole('button', { name: 'Ajustes', exact: true }).click()
  await page.locator('.settings-nav').getByRole('button', { name: 'Apariencia' }).click()
  const toggle = page.locator('.settings-body').getByRole('checkbox', { name: /Reducir animaciones/ })
  await expect(toggle).not.toBeChecked()
  await toggle.click()
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduce')
  await expect(page.locator('.settings-body')).toHaveCSS('transition-duration', '1e-05s')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduce')
})

test('los desplegables del menú de formato no tapan el texto elegido', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openNote(page, 'Otra nota')
  const p = page.locator('.ProseMirror p', { hasText: 'Una frase clave' })
  await p.click()
  await page.evaluate(() => {
    const p = [...document.querySelectorAll('.ProseMirror p')].find((e) => e.textContent!.startsWith('Una frase clave'))!
    const range = document.createRange()
    range.setStart(p.firstChild!, 4)
    range.setEnd(p.firstChild!, 9)
    getSelection()!.removeAllRanges()
    getSelection()!.addRange(range)
  })
  const menu = page.locator('.format-menu')
  await expect(menu).toBeVisible()
  const sel = await page.evaluate(() => {
    const r = getSelection()!.getRangeAt(0).getBoundingClientRect()
    return { top: r.top, bottom: r.bottom }
  })
  for (const [button, popup] of [
    ['.format-color-btn', '.format-color-pop'],
    ['.format-turn-btn', '.format-turn-pop'],
  ]) {
    await menu.locator(button).click()
    const box = (await page.locator(popup).boundingBox())!
    // del todo por encima o del todo por debajo de la selección
    expect(box.y + box.height <= sel.top || box.y >= sel.bottom).toBe(true)
    await menu.locator(button).click()
  }
})

test('el título de una caja de código se puede borrar entero para escribir otro', async ({ page }) => {
  await openNote(page, 'Código')
  const title = page.locator('.onyx-code-title').first()
  const auto = await title.inputValue()
  await title.click()
  await title.press('End')
  for (let i = 0; i < auto.length; i++) await title.press('Backspace')
  await expect(title).toHaveValue('')
  await title.pressSequentially('Mi script')
  await expect(title).toHaveValue('Mi script')
  // vacío al salir: vuelve el nombre del lenguaje
  await title.fill('')
  await page.locator('.ProseMirror').first().click()
  await expect(title).toHaveValue(auto)
})

test('si sincronizar falla, el botón explica el porqué y ofrece arreglarlo o quitar la sincronización', async ({ page }) => {
  await page.goto('/dev/mock.html?syncfail=sync_auth')
  const button = page.locator('.sb-bottom .sb-sync')
  await button.click()
  await expect(button).toHaveAttribute('aria-label', 'Error al sincronizar')
  // antes solo volvía a intentarlo; ahora abre un menú
  await button.click()
  const menu = page.locator('.sync-error-menu')
  await expect(menu).toContainText('No se pudo sincronizar')
  await expect(menu).toContainText('GitHub ya no acepta la sesión guardada')
  await expect(menu.locator('.sync-error-detail')).toContainText('Invalid username or token')
  await expect(menu.getByRole('menuitem', { name: 'Volver a conectar con GitHub' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('sync-error.png') })
  // quitarla pide confirmar y deja de sincronizar
  await menu.getByRole('menuitem', { name: 'Quitar la sincronización' }).click()
  await page.locator('.confirm-dialog').getByRole('button', { name: 'Quitar la sincronización' }).click()
  await expect(button).toHaveAttribute('aria-label', /Conectar con GitHub|Solo en este equipo/)
  expect(await page.evaluate(() => (window as unknown as { __onyxSync: { remote: string | null } }).__onyxSync.remote)).toBeNull()
})

test('primer uso: idioma, aspecto y carpeta en una pantalla; se puede saltar y no vuelve', async ({ page }) => {
  await page.goto('/dev/mock.html?firstrun=1')
  await expect(page.getByRole('heading', { name: 'Te damos la bienvenida a Onyx' })).toBeVisible()
  // de fábrica, el idioma del sistema, dicho con su nombre
  await expect(page.getByRole('button', { name: 'Automático (Español)' })).toHaveAttribute('aria-pressed', 'true')
  // se arrastra desde los huecos, no solo desde la barra, y tiene sus botones de ventana
  await expect(page.locator('.first-run-body[data-tauri-drag-region]')).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Cerrar' })).toBeVisible()
  // el idioma cambia al momento
  await page.getByRole('button', { name: 'English' }).click()
  await expect(page.getByRole('heading', { name: 'Welcome to Onyx' })).toBeVisible()
  await page.getByRole('button', { name: 'Light' }).click()
  await expect(page.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.field-path')).toContainText('/home/demo/Documentos/Onyx')
  await expect(page.getByRole('button', { name: 'Connect to GitHub' })).toBeVisible()
  await page.getByRole('button', { name: 'Get started' }).click()
  // después, la pantalla de proyectos (vacía) y la bienvenida ya no vuelve
  await expect(page.getByText('No projects yet')).toBeVisible()
  expect(await page.evaluate(() => [localStorage.getItem('onyx.firstRun'), localStorage.getItem('onyx.lang')])).toEqual(['1', 'en'])
  await page.reload()
  await expect(page.getByText('No projects yet')).toBeVisible()

  // «Saltar» también la cierra para siempre
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await page.getByRole('button', { name: 'Saltar' }).click()
  await expect(page.getByText('Aún no tienes proyectos')).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('onyx.lang'))).toBe('auto')
})

test('archivo .md suelto: se abre solo, sin escribir nada al abrir, y el proyecto sigue debajo', async ({ page }) => {
  await page.goto('/dev/mock.html?loose=1')
  const view = page.locator('.loose-view')
  await expect(view.getByRole('heading', { name: 'Lista de la compra' })).toBeVisible()
  await expect(view.locator('.loose-path')).toContainText('/home/demo/Descargas')
  await expect(view.getByText(/Sin proyecto no hay búsqueda/)).toBeVisible()
  await expect(view.locator('.onyx-page li').first()).toContainText('pan')
  // abrir y esperar: ni un byte escrito
  await page.waitForTimeout(1200)
  type Loose = { writes: { id: number; body: string; base: string | null }[]; closed: number[]; external: (id: number, body: string | null) => Promise<void>; arrive: (id: number, name: string, body: string) => Promise<void> }
  const loose = () => page.evaluate(() => (window as unknown as { __onyxLoose: Loose }).__onyxLoose.writes.length)
  expect(await loose()).toBe(0)
  // los atajos del proyecto de debajo no se disparan (Ctrl+N no crea una página)
  await page.keyboard.press('Control+n')
  await expect(page.locator('.dialog-overlay')).toHaveCount(0)

  // editar: se guarda en su sitio, comprobando que el disco no cambió
  await view.locator('.onyx-page h1').click()
  await page.keyboard.press('End')
  await page.keyboard.type(' semanal')
  await expect(view.getByText('Guardado')).toBeVisible()
  const first = await page.evaluate(() => (window as unknown as { __onyxLoose: Loose }).__onyxLoose.writes[0])
  expect(first.base).toBe('h1')
  expect(first.body).toContain('# Compra semanal')
  expect(first.body).toContain('<div align="center">html</div>')

  // cambiado fuera sin nada pendiente: se recarga solo
  await page.evaluate(() => (window as unknown as { __onyxLoose: Loose }).__onyxLoose.external(1, '# Desde fuera\n'))
  await expect(view.locator('.onyx-page h1')).toHaveText('Desde fuera')

  // los enlaces entre páginas necesitan proyecto: se dice, sin error
  await view.locator('.onyx-page h1').click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('/tabla')
  await expect(page.locator('.slash-menu')).toBeVisible()
  await expect(page.locator('.slash-menu')).not.toContainText('Página')
  await page.keyboard.press('Escape')

  // borrado fuera: se ofrece guardarlo de nuevo
  await page.evaluate(() => (window as unknown as { __onyxLoose: Loose }).__onyxLoose.external(1, null))
  await expect(view.getByText('El archivo se borró o se movió fuera de Onyx.')).toBeVisible()
  await view.getByRole('button', { name: 'Guardarlo de nuevo aquí' }).click()
  await expect(view.getByText('El archivo se borró')).toHaveCount(0)

  // otro desde fuera con Onyx abierto: llega a esta ventana, en otra pestaña
  await page.evaluate(() => (window as unknown as { __onyxLoose: Loose }).__onyxLoose.arrive(3, 'Diario.md', 'Hoy.\n'))
  await expect(view.getByRole('tab', { name: /Diario\.md/ })).toHaveAttribute('aria-selected', 'true')
  await expect(view.getByRole('heading', { name: 'Diario' })).toBeVisible()

  // cerrar los dos: el proyecto sigue abierto debajo, como estaba
  await view.getByRole('button', { name: 'Cerrar Diario.md' }).click()
  await view.getByRole('button', { name: 'Cerrar Lista de la compra.md' }).click()
  await expect(view).toHaveCount(0)
  await expect(page.locator('.sidebar')).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { __onyxLoose: Loose }).__onyxLoose.closed.sort())).toEqual([1, 3])
})

test('archivo .md suelto que no se puede abrir: se dice por qué y no se puede escribir encima', async ({ page }) => {
  await page.goto('/dev/mock.html?welcome=1')
  await page.evaluate(() => (window as unknown as { __onyxLoose: { arrive: (id: number, name: string, body: string) => Promise<void> } }).__onyxLoose.arrive(5, 'gigante.md', 'x'))
  const view = page.locator('.loose-view')
  await expect(view.getByText(/Es demasiado grande para abrirlo aquí \(80.0 MB; hasta 64 MB/)).toBeVisible()
  await expect(view.locator('.ProseMirror')).toBeHidden()
  await view.locator('.editor-content').click({ position: { x: 600, y: 330 } })
  await page.evaluate(() => (document.querySelector('.loose-view .ProseMirror') as HTMLElement | null)?.focus())
  await page.keyboard.type('texto que no debe guardarse')
  await page.waitForTimeout(1000)
  expect(await page.evaluate(() => (window as unknown as { __onyxLoose: { writes: unknown[] } }).__onyxLoose.writes.length)).toBe(0)
  // se cierra y queda la pantalla de proyectos
  await view.getByRole('button', { name: 'Cerrar gigante.md' }).click()
  await expect(page.getByText('Empezar').first()).toBeVisible()
})

test('archivo .md suelto de más de 2 MB: entero como texto, sin cortar y sin escribir encima', async ({ page }) => {
  await page.goto('/dev/mock.html?welcome=1')
  await page.evaluate(() => (window as unknown as { __onyxLoose: { arrive: (id: number, name: string, body: string) => Promise<void> } }).__onyxLoose.arrive(6, 'enorme.md', 'x'))
  const view = page.locator('.loose-view')
  await expect(view.getByText(/Pesa más de 2 MB/)).toBeVisible()
  await expect(view.locator('.ProseMirror')).toBeHidden()
  const text = view.locator('.loose-text')
  // entero: empieza por el frontmatter y acaba en «FIN»; las marcas no se interpretan
  const got = await text.evaluate((el) => el.textContent ?? '')
  expect(got.startsWith('---\ntitle: enorme\n---\nUna línea')).toBe(true)
  expect(got.endsWith('FIN')).toBe(true)
  expect(got.split('\n').length).toBe(40004)
  expect(await text.locator('pre').count()).toBeGreaterThan(50)
  await text.click()
  await page.keyboard.type('nada')
  await page.waitForTimeout(800)
  expect(await page.evaluate(() => (window as unknown as { __onyxLoose: { writes: unknown[] } }).__onyxLoose.writes.length)).toBe(0)
  await view.getByRole('button', { name: 'Mostrar en su carpeta' }).click()
  expect(await page.evaluate(() => (window as unknown as { __onyxLoose: { revealed: number[] } }).__onyxLoose.revealed)).toEqual([6])
})

test('tema «Colores del escritorio»: toma los del sistema, se actualiza solo y el texto se lee', async ({ page }) => {
  await page.goto('/dev/mock.html')
  await page.getByRole('button', { name: 'Ajustes', exact: true }).click()
  await page.locator('.settings-nav').getByRole('button', { name: 'Apariencia' }).click()
  await page.getByRole('button', { name: 'Colores del escritorio' }).click()
  const token = (name: string) => page.evaluate((n) => document.documentElement.style.getPropertyValue(n), name)
  await expect.poll(() => token('--onyx-bg')).toBe('#202326')
  expect(await token('--onyx-accent')).toBe('#3daee9')
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark')
  // el sistema pasa a claro con un texto poco legible: llega solo y el texto se corrige
  await page.evaluate(() =>
    (window as unknown as { __onyxSystemColors: (c: object) => Promise<void> }).__onyxSystemColors({ scheme: 'light', bg: '#ffffff', surface: '#f7f7f7', text: '#b0b0b0', text_dim: null, accent: '#3daee9', source: 'kde' }),
  )
  await expect.poll(() => token('--onyx-bg')).toBe('#ffffff')
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('light')
  const text = await token('--onyx-text')
  expect(text).not.toBe('#b0b0b0')
  // y se guarda como un tema más
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('onyx.appearance') ?? '{}').theme)).toBe('desktop')
})

test('miles de páginas en un nivel: se pintan por tandas y la abierta se ve siempre', async ({ page }) => {
  await page.goto('/dev/mock.html?many=1000&flat')
  const tree = page.locator('.sb-block .tree').first()
  await expect(tree.locator('.tree-more')).toContainText('Mostrar 200 más')
  const rows = await tree.locator(':scope > .tree-branch').count()
  expect(rows).toBeLessThanOrEqual(201)
  await tree.locator('.tree-more').click()
  expect(await tree.locator(':scope > .tree-branch').count()).toBeGreaterThan(rows + 150)
  // una página del fondo, abierta desde la búsqueda: su línea aparece en el árbol
  await page.keyboard.press('Control+k')
  await page.keyboard.type('Nota 997')
  await page.keyboard.press('Enter')
  await expect(page.locator('.tree-row.is-active')).toContainText('Nota 997')
})

test('grafo enorme: la simulación va en un worker y la ventana no se congela', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/dev/mock.html?many=3000')
  const workers: string[] = []
  page.on('worker', (w) => workers.push(w.url()))
  await page.getByRole('button', { name: 'Grafo' }).click()
  await expect(page.locator('canvas')).toBeVisible()
  await expect.poll(() => workers.some((u) => u.includes('graphWorker'))).toBe(true)
  // el hilo de la interfaz sigue respondiendo mientras se coloca
  const worst = await page.evaluate(async () => {
    let worst = 0
    const t0 = performance.now()
    while (performance.now() - t0 < 3000) {
      const a = performance.now()
      await new Promise((r) => setTimeout(r, 0))
      worst = Math.max(worst, performance.now() - a)
    }
    return worst
  })
  expect(worst).toBeLessThan(400)
  expect(errors).toEqual([])
})

test('archivo soltado donde nadie lo recoge: la ventana no navega y en Windows dice cómo abrir el .md', async ({ browser }) => {
  const page = await (await browser.newContext({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140' })).newPage()
  await page.goto('http://localhost:5174/dev/mock.html')
  await expect(page.locator('.sidebar')).toBeVisible({ timeout: 20_000 })
  const prevented = await page.evaluate(() => {
    const dt = new DataTransfer()
    dt.items.add(new File(['# hola'], 'nota.md', { type: 'text/markdown' }))
    const opts = { dataTransfer: dt, bubbles: true, cancelable: true }
    const target = document.querySelector('.sidebar') ?? document.body
    const over = new DragEvent('dragover', opts)
    target.dispatchEvent(over)
    const drop = new DragEvent('drop', opts)
    target.dispatchEvent(drop)
    return [over.defaultPrevented, drop.defaultPrevented]
  })
  expect(prevented).toEqual([true, true])
  const toast = page.locator('.toast')
  await expect(toast).toContainText('doble clic')
  await expect(toast.locator('.toast-action')).toHaveText('Abrir un archivo .md suelto…')
  expect(page.url()).toContain('/dev/mock.html')
})

test('primer uso en un sistema con un idioma que Onyx no tiene: sale en inglés', async ({ browser }) => {
  const page = await (await browser.newContext({ locale: 'ja-JP' })).newPage()
  await page.goto('http://localhost:5174/dev/mock.html?firstrun=1')
  await expect(page.getByRole('heading', { name: 'Welcome to Onyx' })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole('button', { name: 'Automatic (English)' })).toHaveAttribute('aria-pressed', 'true')
})

test('una nota de 1 MB con 13 000 enlaces se abre y se edita sin colgarse', async ({ page }) => {
  // cada enlace es una vista de React; TipTap copiaba la lista entera de
  // vistas al montar cada una (cuadrático): 30 s para 1 MB y una de 4 MB
  // dejaba la app colgada
  test.setTimeout(90_000)
  await page.goto('/dev/mock.html')
  await expect(sidebarItem(page, 'Otra nota')).toBeVisible({ timeout: 20_000 })
  await page.evaluate(async () => {
    let s = '# Enorme\n\n'
    while (s.length < 1024 * 1024) s += 'Una línea de texto bastante normal, con acentos y un [[enlace]] y **negrita**.\n\n'
    await (window as unknown as { __onyxExternal: (p: string, c: string) => Promise<void> }).__onyxExternal('Enorme.md', s + 'FINAL\n')
  })
  const start = Date.now()
  await sidebarItem(page, 'Enorme').click()
  await expect(page.locator('.ProseMirror p').last()).toHaveText('FINAL', { timeout: 60_000 })
  expect(Date.now() - start).toBeLessThan(20_000)
  await page.locator('.ProseMirror p').last().click()
  await page.keyboard.press('End')
  await page.keyboard.type('!')
  await expect.poll(async () => (await writes(page)).at(-1)?.body.endsWith('FINAL!\n') ?? false, { timeout: 20_000 }).toBe(true)
  expect((await writes(page)).at(-1)!.body.match(/\[\[enlace\]\]/g)).toHaveLength(13108)
})
