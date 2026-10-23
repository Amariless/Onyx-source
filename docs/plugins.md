# Plugins de Onyx

Un plugin es una carpeta dentro del vault, en `.onyx/plugins/<id>/`, con dos
archivos (como en Obsidian):

- `manifest.json`: `name`, `version`, `description`, `author` y `permissions`.
- `main.js`: módulo CommonJS que exporta una clase que extiende `Plugin`.

Se activan en **Ajustes → Plugins**. Activarlos viaja con el vault
(`.onyx/plugins.json`), así que si sincronizas con Git aparecen en tus otros
equipos. Hay un ejemplo completo en [`ejemplo-plugin/`](ejemplo-plugin/).

## Seguridad

Cada plugin se ejecuta en su propio **Web Worker**: no ve la interfaz ni el
DOM, no puede usar internet (la política de seguridad de la app lo bloquea) y
solo llega a tus notas a través de la API, con los permisos que declara:

| Permiso | Qué permite |
|---|---|
| (ninguno) | añadir comandos, dibujar bloques, avisos, barra de estado, guardar sus datos |
| `vault:read` | listar y leer notas |
| `vault:write` | crear y modificar notas |

El HTML que devuelven los bloques se sanea (DOMPurify) antes de mostrarse.

## API (subconjunto de la de Obsidian)

```js
const { Plugin, Notice } = require('obsidian') // también require('onyx')

module.exports = class MiPlugin extends Plugin {
  async onload() {
    this.addCommand({ id: 'saludar', name: 'Saludar', callback: () => new Notice('¡Hola!') })

    // ```mi-bloque … ``` dentro de una nota
    this.registerMarkdownCodeBlockProcessor('mi-bloque', (source, el, ctx) => {
      el.createEl('h4', { text: 'Resultado' })
      el.createDiv({ cls: 'algo' }).setText(source.toUpperCase())
      // o devolver directamente un texto HTML
    })

    const notas = await this.app.vault.getMarkdownFiles() // [{ path, basename, … }]
    const texto = await this.app.vault.read(notas[0])     // texto completo (con frontmatter)
    await this.app.vault.modify(notas[0], texto + '\n')    // necesita vault:write
    await this.app.vault.create('Carpeta/Nueva.md', 'hola')
    const activa = await this.app.workspace.getActiveFile()
    await this.app.workspace.openLinkText('Otra nota')

    const datos = (await this.loadData()) ?? {}
    await this.saveData({ ...datos, veces: (datos.veces ?? 0) + 1 })

    this.addStatusBarItem().setText('🧩 listo')
  }
}
```

Diferencias con Obsidian: las funciones de `app` son **asíncronas** (devuelven
promesas), el `el` de los bloques es un mini-DOM (`createEl`, `createDiv`,
`createSpan`, `setText`, `addClass`, `setAttr`, `innerHTML`) y no hay acceso a
la interfaz (`Modal`, `Setting`, vistas) ni a Node/Electron.
