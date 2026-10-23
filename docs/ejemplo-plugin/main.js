// Plugin de ejemplo para Onyx: copia esta carpeta a <vault>/.onyx/plugins/contador/
// y actívalo en Ajustes → Plugins. La API imita la de Obsidian.
const { Plugin, Notice } = require('obsidian')

module.exports = class ContadorPlugin extends Plugin {
  async onload() {
    const status = this.addStatusBarItem()

    // comando en la paleta (Ctrl+P): «Contador: Contar notas del vault»
    this.addCommand({
      id: 'contar-notas',
      name: 'Contar notas del vault',
      callback: async () => {
        const files = await this.app.vault.getMarkdownFiles()
        new Notice(`Tienes ${files.length} notas`)
        status.setText(`📝 ${files.length} notas`)
        await this.saveData({ ultimaCuenta: files.length })
      },
    })

    // bloque ```contador … ``` dentro de las notas
    this.registerMarkdownCodeBlockProcessor('contador', (source, el) => {
      const words = source.trim().split(/\s+/).filter(Boolean).length
      el.createEl('strong', { text: `${words} palabras` })
      el.createEl('p', { text: source.trim(), cls: 'contador-texto' })
    })
  }
}
