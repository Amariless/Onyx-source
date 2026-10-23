import type { Editor } from '@tiptap/core'
import { t, type I18nKey, type Lang } from '@onyx/i18n'
import type { CalloutType } from './callouts'
import { editorActions } from './editorActions'

export interface SlashEntry {
  id: string
  icon: string
  label: I18nKey
  desc: I18nKey
  /** Texto propio en lugar de `label` (callouts definidos por el usuario) */
  text?: string
  keywords: string
  /** Borra el marcador "/…" y aplica la acción. 'pick:*' lo resuelve la vista. */
  apply: (editor: Editor, from: number, to: number) => void | 'pick:image' | 'pick:file'
}

/** Bloque de código con contenido (consultas: ```dataview, ```tasks, ```base). */
function insertBlock(ed: Editor, language: string, text: string) {
  ed.chain()
    .focus()
    .insertContent({ type: 'codeBlock', attrs: { language }, content: [{ type: 'text', text }] })
    .run()
}

export function slashEntries(lang: Lang, callouts: readonly CalloutType[] = []): SlashEntry[] {
  const del = (ed: Editor, f: number, to: number) => ed.chain().focus().deleteRange({ from: f, to }).run()
  const custom: SlashEntry[] = callouts.map((c) => ({
    id: `callout-${c.id}`,
    icon: c.icon,
    label: 'slash.calloutCustom',
    desc: 'slash.calloutCustom',
    text: c.title ?? c.id,
    keywords: `caja callout ${c.id} ${(c.title ?? '').toLowerCase()}`,
    apply: (ed, f, to) => {
      del(ed, f, to)
      ed.chain().focus().insertCallout({ variant: c.id }).run()
    },
  }))
  return [
    {
      id: 'h1',
      icon: 'H1',
      label: 'slash.h1',
      desc: 'slash.h1Desc',
      keywords: 'titulo h1 heading encabezado',
      apply: (ed, f, to) => {
        del(ed, f, to)
        ed.chain().focus().setHeading({ level: 1 }).run()
      },
    },
    {
      id: 'h2',
      icon: 'H2',
      label: 'slash.h2',
      desc: 'slash.h2Desc',
      keywords: 'titulo h2 subtitulo heading',
      apply: (ed, f, to) => {
        del(ed, f, to)
        ed.chain().focus().setHeading({ level: 2 }).run()
      },
    },
    {
      id: 'h3',
      icon: 'H3',
      label: 'slash.h3',
      desc: 'slash.h3Desc',
      keywords: 'titulo h3 heading',
      apply: (ed, f, to) => {
        del(ed, f, to)
        ed.chain().focus().setHeading({ level: 3 }).run()
      },
    },
    {
      id: 'bullet',
      icon: '•',
      label: 'slash.bullet',
      desc: 'slash.bulletDesc',
      keywords: 'lista vineta bullet list',
      apply: (ed, f, to) => {
        del(ed, f, to)
        ed.chain().focus().toggleBulletList().run()
      },
    },
    {
      id: 'ordered',
      icon: '1.',
      label: 'slash.ordered',
      desc: 'slash.orderedDesc',
      keywords: 'lista numerada ordered numbered',
      apply: (ed, f, to) => {
        del(ed, f, to)
        ed.chain().focus().toggleOrderedList().run()
      },
    },
    {
      id: 'tasks',
      icon: '☑',
      label: 'slash.tasks',
      desc: 'slash.tasksDesc',
      keywords: 'tareas checklist todo pendiente task',
      apply: (ed, f, to) => {
        del(ed, f, to)
        ed.chain().focus().toggleTaskList().run()
      },
    },
    {
      id: 'quote',
      icon: '❝',
      label: 'slash.quote',
      desc: 'slash.quoteDesc',
      keywords: 'cita quote blockquote',
      apply: (ed, f, to) => {
        del(ed, f, to)
        ed.chain().focus().toggleBlockquote().run()
      },
    },
    {
      id: 'callout-note',
      icon: '✎',
      label: 'slash.calloutInfo',
      desc: 'slash.calloutInfoDesc',
      keywords: 'caja callout nota info informacion note',
      apply: (ed, f, to) => {
        del(ed, f, to)
        ed.chain().focus().insertCallout({ variant: 'NOTE' }).run()
      },
    },
    {
      id: 'callout-tip',
      icon: '✦',
      label: 'slash.calloutTip',
      desc: 'slash.calloutTipDesc',
      keywords: 'caja callout consejo tip sugerencia idea',
      apply: (ed, f, to) => {
        del(ed, f, to)
        ed.chain().focus().insertCallout({ variant: 'TIP' }).run()
      },
    },
    {
      id: 'callout-warning',
      icon: '⚠',
      label: 'slash.calloutWarning',
      desc: 'slash.calloutWarningDesc',
      keywords: 'caja callout advertencia warning cuidado aviso',
      apply: (ed, f, to) => {
        del(ed, f, to)
        ed.chain().focus().insertCallout({ variant: 'WARNING' }).run()
      },
    },
    {
      id: 'callout-danger',
      icon: '⛔',
      label: 'slash.calloutDanger',
      desc: 'slash.calloutDangerDesc',
      keywords: 'caja callout peligro danger error riesgo',
      apply: (ed, f, to) => {
        del(ed, f, to)
        ed.chain().focus().insertCallout({ variant: 'danger' }).run()
      },
    },
    ...custom,
    {
      id: 'codebox',
      icon: '</>',
      label: 'slash.codebox',
      desc: 'slash.codeboxDesc',
      keywords: 'codigo code caja snippet programar',
      apply: (ed, f, to) => {
        del(ed, f, to)
        ed.chain().focus().setCodeBlock().run()
      },
    },
    {
      id: 'table',
      icon: '▦',
      label: 'slash.table',
      desc: 'slash.tableDesc',
      keywords: 'tabla table grid columnas filas',
      apply: (ed, f, to) => {
        del(ed, f, to)
        ed.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
      },
    },
    {
      id: 'base',
      icon: '▦',
      label: 'slash.base',
      desc: 'slash.baseDesc',
      keywords: 'base datos database tabla notion bases propiedades',
      apply: (ed, f, to) => {
        del(ed, f, to)
        insertBlock(ed, 'base', `filters:\n  and:\n    - file.inFolder(this.file.folder)\n    - file.path != this.file.path\nviews:\n  - type: table\n    name: ${t(lang, 'base.defaultView')}\n    order:\n      - file.name\n      - file.mtime\n`)
      },
    },
    {
      id: 'dataview',
      icon: '⚲',
      label: 'slash.dataview',
      desc: 'slash.dataviewDesc',
      keywords: 'dataview consulta query tabla lista dql',
      apply: (ed, f, to) => {
        del(ed, f, to)
        insertBlock(ed, 'dataview', `TABLE file.mtime AS "${t(lang, 'base.col.file.mtime')}"\nFROM ""\nSORT file.mtime DESC\nLIMIT 10`)
      },
    },
    {
      id: 'tasks-query',
      icon: '☑',
      label: 'slash.tasksQuery',
      desc: 'slash.tasksQueryDesc',
      keywords: 'tareas consulta tasks query pendientes vencidas',
      apply: (ed, f, to) => {
        del(ed, f, to)
        insertBlock(ed, 'tasks', 'not done\ndue before next week\nsort by due')
      },
    },
    {
      id: 'ai',
      icon: '✨',
      label: 'slash.ai',
      desc: 'slash.aiDesc',
      keywords: 'ia ai asistente escribir resumir traducir claude ollama',
      apply: (ed, f, to) => {
        del(ed, f, to)
        editorActions.openAi()
      },
    },
    {
      id: 'math',
      icon: '∑',
      label: 'slash.math',
      desc: 'slash.mathDesc',
      keywords: 'formula ecuacion matematicas math latex katex',
      apply: (ed, f, to) => {
        del(ed, f, to)
        ed.chain().focus().insertContent({ type: 'rawBlock', attrs: { kind: 'math', source: '$$\n\n$$' } }).run()
      },
    },
    {
      id: 'math-inline',
      icon: '𝑥',
      label: 'slash.mathInline',
      desc: 'slash.mathInlineDesc',
      keywords: 'formula linea inline ecuacion matematicas math latex',
      apply: (ed, f, to) => {
        del(ed, f, to)
        ed.chain().focus().insertContent({ type: 'rawInline', attrs: { kind: 'inlineMath', source: '', display: '' } }).run()
      },
    },
    {
      id: 'mermaid',
      icon: '◇',
      label: 'slash.mermaid',
      desc: 'slash.mermaidDesc',
      keywords: 'diagrama mermaid flujo grafico esquema diagram flowchart',
      apply: (ed, f, to) => {
        del(ed, f, to)
        insertBlock(ed, 'mermaid', t(lang, 'slash.mermaidTemplate'))
      },
    },
    {
      id: 'abc',
      icon: '♫',
      label: 'slash.abc',
      desc: 'slash.abcDesc',
      keywords: 'partitura musica abc notas melodia music score',
      apply: (ed, f, to) => {
        del(ed, f, to)
        insertBlock(ed, 'music-abc', `X:1\nT:${t(lang, 'slash.abcTitle')}\nM:4/4\nL:1/8\nQ:1/4=110\nK:C\nCDEF GABc | c2B2 A2G2 | FEDC E2G2 | C8 |]`)
      },
    },
    ...[2, 3].map(
      (n): SlashEntry => ({
        id: `columns-${n}`,
        icon: n === 2 ? '▥' : '▦',
        label: n === 2 ? 'slash.columns2' : 'slash.columns3',
        desc: 'slash.columnsDesc',
        keywords: `columnas columns ${n} lado layout multi`,
        apply: (ed, f, to) => {
          del(ed, f, to)
          const col = { type: 'callout', attrs: { variant: 'blank' }, content: [{ type: 'paragraph' }] }
          ed.chain()
            .focus()
            .insertContent({ type: 'callout', attrs: { variant: 'multi-column' }, content: Array.from({ length: n }, () => col) })
            .run()
          // el cursor va a la primera columna (no al bloque siguiente)
          let target: number | null = null
          ed.state.doc.nodesBetween(Math.max(0, f - 2), Math.min(ed.state.doc.content.size, f + 4), (node, pos) => {
            if (target === null && node.type.name === 'callout' && node.attrs.variant === 'multi-column') target = pos + 3
            return target === null
          })
          if (target !== null) ed.chain().setTextSelection(target).focus().run()
        },
      }),
    ),
    {
      id: 'divider',
      icon: '—',
      label: 'slash.divider',
      desc: 'slash.dividerDesc',
      keywords: 'separador linea hr divider',
      apply: (ed, f, to) => {
        del(ed, f, to)
        ed.chain().focus().setHorizontalRule().run()
      },
    },
    {
      id: 'image',
      icon: '🖼',
      label: 'slash.image',
      desc: 'slash.imageDesc',
      keywords: 'imagen foto picture image',
      apply: () => 'pick:image',
    },
    {
      id: 'attach',
      icon: '📎',
      label: 'slash.attach',
      desc: 'slash.attachDesc',
      keywords: 'archivo adjunto audio video pdf attach',
      apply: () => 'pick:file',
    },
  ]
}

export function filterSlash(entries: SlashEntry[], query: string): SlashEntry[] {
  const q = query.toLowerCase()
  if (!q) return entries
  return entries.filter((e) => e.id.includes(q) || e.keywords.includes(q))
}

/** Vista tonta del menú: la posición y el teclado los maneja el editor. */
export function SlashMenuView(props: {
  x: number
  y: number
  entries: SlashEntry[]
  selected: number
  lang: Lang
  onHover: (i: number) => void
  onPick: (entry: SlashEntry) => void
}) {
  const { x, y, entries, selected, lang, onHover, onPick } = props
  if (entries.length === 0) return null
  return (
    <div className="slash-menu" style={{ left: x, top: y }} role="listbox">
      {entries.map((entry, i) => (
        <button
          key={entry.id}
          type="button"
          role="option"
          aria-selected={i === selected}
          className={`slash-item ${i === selected ? 'is-active' : ''}`}
          onMouseEnter={() => onHover(i)}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(entry)}
        >
          <span className="slash-icon">{entry.icon}</span>
          <span className="slash-texts">
            <span className="slash-label">{entry.text ?? t(lang, entry.label)}</span>
            <span className="slash-desc">{t(lang, entry.desc)}</span>
          </span>
        </button>
      ))}
    </div>
  )
}
