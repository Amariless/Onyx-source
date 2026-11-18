import type { I18nKey } from '@onyx/i18n'

/**
 * Los atajos de teclado de Onyx, para *Ajustes › Atajos*. Cada uno es la
 * lista de teclas (varias = alternativas) y su descripción. Si se añade un
 * atajo en el código, va también aquí.
 */
export interface Shortcut {
  keys: string[]
  label: I18nKey
}

export const SHORTCUTS: { group: I18nKey; items: Shortcut[] }[] = [
  {
    group: 'keys.general',
    items: [
      { keys: ['Ctrl+K', 'Ctrl+O', 'Ctrl+Shift+F'], label: 'keys.search' },
      { keys: ['Ctrl+P'], label: 'keys.palette' },
      { keys: ['Ctrl+N'], label: 'keys.newPage' },
      { keys: ['Ctrl+Shift+D'], label: 'keys.today' },
      { keys: ['Ctrl+G'], label: 'keys.graph' },
      { keys: ['Ctrl+J'], label: 'keys.ai' },
      { keys: ['Ctrl+\\'], label: 'keys.sidebar' },
      { keys: ['Alt+←', 'Alt+→'], label: 'keys.backForward' },
      { keys: ['Ctrl+T', 'Ctrl+W', 'Ctrl+Shift+T', 'Ctrl+Tab', 'Ctrl+Shift+Tab'], label: 'keys.tabs' },
      { keys: ['F2'], label: 'keys.rename' },
      { keys: ['Ctrl+Shift+M'], label: 'keys.moveTo' },
      { keys: ['Ctrl++', 'Ctrl+-', 'Ctrl+0'], label: 'keys.zoom' },
    ],
  },
  {
    group: 'keys.page',
    items: [
      { keys: ['Ctrl+F'], label: 'keys.find' },
      { keys: ['Ctrl+H'], label: 'keys.replace' },
      { keys: ['Ctrl+Z', 'Ctrl+Shift+Z'], label: 'keys.undo' },
      { keys: ['/'], label: 'keys.slash' },
      { keys: ['[['], label: 'keys.wikilink' },
      { keys: ['@'], label: 'keys.mention' },
      { keys: ['Ctrl+/'], label: 'keys.blockMenu' },
      { keys: ['Esc'], label: 'keys.selectBlock' },
      { keys: ['Ctrl+D'], label: 'keys.duplicate' },
      { keys: ['Ctrl+Shift+↑', 'Ctrl+Shift+↓'], label: 'keys.moveBlock' },
      { keys: ['Tab', 'Shift+Tab'], label: 'keys.indent' },
    ],
  },
  {
    group: 'keys.format',
    items: [
      { keys: ['Ctrl+B'], label: 'keys.bold' },
      { keys: ['Ctrl+I'], label: 'keys.italic' },
      { keys: ['Ctrl+U'], label: 'keys.underline' },
      { keys: ['Ctrl+Shift+S'], label: 'keys.strike' },
      { keys: ['Ctrl+E'], label: 'keys.code' },
      { keys: ['Ctrl+Shift+H'], label: 'keys.highlight' },
      { keys: ['Ctrl+Alt+1', 'Ctrl+Alt+2', 'Ctrl+Alt+3'], label: 'keys.heading' },
      { keys: ['Ctrl+Shift+8'], label: 'keys.bullets' },
      { keys: ['Ctrl+Shift+7'], label: 'keys.numbered' },
      { keys: ['Ctrl+Shift+9'], label: 'keys.tasks' },
      { keys: ['Ctrl+Shift+B'], label: 'keys.quote' },
    ],
  },
  {
    group: 'keys.codeGroup',
    items: [
      { keys: ['Tab', 'Shift+Tab'], label: 'keys.codeIndent' },
      { keys: ['Ctrl+/'], label: 'keys.codeComment' },
      { keys: ['Ctrl+A'], label: 'keys.codeSelect' },
    ],
  },
  {
    group: 'keys.sidebarGroup',
    items: [
      { keys: ['↑', '↓'], label: 'keys.treeMove' },
      { keys: ['←', '→'], label: 'keys.treeFold' },
      { keys: ['Enter'], label: 'keys.treeOpen' },
      { keys: ['F2'], label: 'keys.treeRename' },
      { keys: ['Delete'], label: 'keys.treeDelete' },
      { keys: ['Ctrl+click', 'Shift+click'], label: 'keys.treePick' },
    ],
  },
]

const ES_KEYS: Record<string, string> = { Enter: 'Intro', Delete: 'Supr', Shift: 'Mayús', click: 'clic' }

/** Las teclas de un atajo, una a una y con su nombre en el idioma (`Ctrl+Shift+S` → Ctrl, Mayús, S). */
export function keyParts(combo: string, lang: string): string[] {
  // `Ctrl++`: la última tecla es el propio +
  const parts = combo.endsWith('++') ? [...combo.slice(0, -2).split('+'), '+'] : combo.split('+')
  return parts.map((k) => (lang === 'es' ? (ES_KEYS[k] ?? k) : k))
}
