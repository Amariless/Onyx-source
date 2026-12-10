import { Fragment, useEffect, useLayoutEffect, useRef } from 'react'
import type { Editor } from '@tiptap/core'
import {
  Code,
  Columns2,
  Columns3,
  Database,
  FilePlus2,
  Flame,
  Heading1,
  Heading2,
  Heading3,
  Image,
  List,
  ListChecks,
  Lightbulb,
  ListCollapse,
  ListOrdered,
  ListPlus,
  PanelTop,
  ListTodo,
  type LucideIcon,
  Minus,
  Music,
  Paperclip,
  Pencil,
  Quote,
  Radical,
  ScanSearch,
  Sigma,
  Sparkles,
  Table,
  TriangleAlert,
  Workflow,
  Zap,
} from 'lucide-react'
import { t, type I18nKey, type Lang } from '@onyx/i18n'
import { aiEnabled } from './ai'
import type { CalloutType } from './callouts'
import { editorActions } from './editorActions'
import { toggleFocus } from './extensions'
import { lastLanguage } from './codeLanguages'
import { PageGlyph } from './icons'

export interface SlashEntry {
  id: string
  /** Icono de Lucide (o su nombre, en los callouts propios) */
  icon: LucideIcon | string
  label: I18nKey
  desc: I18nKey
  /** Texto propio en lugar de `label` (callouts definidos por el usuario) */
  text?: string
  keywords: string
  /** Borra el marcador "/…" y aplica la acción. 'pick:*' lo resuelve la vista. */
  apply: (editor: Editor, from: number, to: number) => void | 'pick:image' | 'pick:file' | 'subpage'
}

/** Bloque de código con contenido (consultas: ```dataview, ```tasks, ```base). */
function insertBlock(ed: Editor, language: string, text: string) {
  ed.chain()
    .focus()
    .insertContent({ type: 'codeBlock', attrs: { language }, content: [{ type: 'text', text }] })
    .run()
}

/** Categorías del menú, en el orden en que se muestran. */
const GROUPS = ['basic', 'lists', 'boxes', 'media', 'data', 'advanced', 'ai'] as const
export type SlashGroup = (typeof GROUPS)[number]

const GROUP_LABEL: Record<SlashGroup, I18nKey> = {
  basic: 'slash.groupBasic',
  lists: 'slash.groupLists',
  boxes: 'slash.groupBoxes',
  media: 'slash.groupMedia',
  data: 'slash.groupData',
  advanced: 'slash.groupAdvanced',
  ai: 'slash.groupAi',
}

const GROUP_OF: Record<string, SlashGroup> = {
  page: 'basic',
  h1: 'basic',
  h2: 'basic',
  h3: 'basic',
  toggle: 'basic',
  quote: 'basic',
  divider: 'basic',
  bullet: 'lists',
  ordered: 'lists',
  tasks: 'lists',
  codebox: 'boxes',
  aside: 'boxes',
  table: 'boxes',
  'columns-2': 'boxes',
  'columns-3': 'boxes',
  image: 'media',
  attach: 'media',
  cover: 'media',
  property: 'data',
  base: 'data',
  dataview: 'data',
  'tasks-query': 'data',
  math: 'advanced',
  'math-inline': 'advanced',
  mermaid: 'advanced',
  abc: 'advanced',
  ai: 'ai',
}

/** Categoría de una entrada (los callouts, propios o no, van con las cajas). */
export const slashGroup = (e: SlashEntry): SlashGroup => GROUP_OF[e.id] ?? (e.id.startsWith('callout-') ? 'boxes' : 'advanced')

export function slashEntries(lang: Lang, callouts: readonly CalloutType[] = []): SlashEntry[] {
  const all = allEntries(lang, callouts).map((e) => ({ ...e, text: e.text ?? t(lang, e.label) }))
  return byGroup(aiEnabled() ? all : all.filter((e) => e.id !== 'ai'))
}

/** Ordena por categoría conservando el orden dentro de cada una. */
function byGroup(entries: SlashEntry[]): SlashEntry[] {
  return GROUPS.flatMap((g) => entries.filter((e) => slashGroup(e) === g))
}

function allEntries(lang: Lang, callouts: readonly CalloutType[]): SlashEntry[] {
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
  const builtins: SlashEntry[] = [
    {
      id: 'page',
      icon: FilePlus2,
      label: 'slash.page',
      desc: 'slash.pageDesc',
      keywords: 'pagina page subpagina subpage nueva hija',
      apply: () => 'subpage',
    },
    {
      id: 'h1',
      icon: Heading1,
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
      icon: Heading2,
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
      icon: Heading3,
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
      icon: List,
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
      icon: ListOrdered,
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
      icon: ListChecks,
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
      icon: Quote,
      label: 'slash.quote',
      desc: 'slash.quoteDesc',
      keywords: 'cita quote blockquote',
      apply: (ed, f, to) => {
        del(ed, f, to)
        ed.chain().focus().toggleBlockquote().run()
      },
    },
    {
      id: 'toggle',
      icon: ListCollapse,
      label: 'slash.toggle',
      desc: 'slash.toggleDesc',
      keywords: 'desplegable toggle plegable acordeon details resumen',
      apply: (ed, f, to) => {
        del(ed, f, to)
        toggleFocus.next = true
        ed.chain().focus().insertCallout({ variant: 'toggle', fold: '+' }).run()
      },
    },
    {
      id: 'aside',
      icon: Lightbulb,
      label: 'slash.aside',
      desc: 'slash.asideDesc',
      keywords: 'destacado callout notion resaltar aviso nota icono',
      apply: (ed, f, to) => {
        del(ed, f, to)
        ed.chain().focus().insertCallout({ variant: 'aside', title: '💡' }).run()
      },
    },
    {
      id: 'callout-note',
      icon: Pencil,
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
      icon: Flame,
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
      icon: TriangleAlert,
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
      icon: Zap,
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
      icon: Code,
      label: 'slash.codebox',
      desc: 'slash.codeboxDesc',
      keywords: 'codigo code caja snippet programar',
      apply: (ed, f, to) => {
        del(ed, f, to)
        // con el último lenguaje usado (si lo hay)
        const language = lastLanguage()
        ed.chain()
          .focus()
          .setCodeBlock(language ? { language } : undefined)
          .run()
      },
    },
    {
      id: 'table',
      icon: Table,
      label: 'slash.table',
      desc: 'slash.tableDesc',
      keywords: 'tabla table grid columnas filas',
      apply: (ed, f, to) => {
        del(ed, f, to)
        ed.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
      },
    },
    {
      id: 'property',
      icon: ListPlus,
      label: 'slash.property',
      desc: 'slash.propertyDesc',
      keywords: 'propiedad propiedades property properties dato campo estado fecha etiqueta frontmatter',
      apply: (ed, f, to) => {
        del(ed, f, to)
        editorActions.addProperty()
      },
    },
    {
      id: 'base',
      icon: Database,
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
      icon: ScanSearch,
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
      icon: ListTodo,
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
      icon: Sparkles,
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
      icon: Sigma,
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
      icon: Radical,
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
      icon: Workflow,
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
      icon: Music,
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
        icon: n === 2 ? Columns2 : Columns3,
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
      icon: Minus,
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
      icon: Image,
      label: 'slash.image',
      desc: 'slash.imageDesc',
      keywords: 'imagen foto picture image',
      apply: () => 'pick:image',
    },
    {
      id: 'attach',
      icon: Paperclip,
      label: 'slash.attach',
      desc: 'slash.attachDesc',
      keywords: 'archivo adjunto audio video pdf attach',
      apply: () => 'pick:file',
    },
    {
      id: 'cover',
      icon: PanelTop,
      label: 'slash.cover',
      desc: 'slash.coverDesc',
      keywords: 'portada cover banner cabecera imagen fondo header',
      apply: (ed, f, to) => {
        del(ed, f, to)
        editorActions.openCover?.()
      },
    },
  ]
  return builtins
}

/** Sin acentos ni mayúsculas: «/página» y «/pagina» encuentran lo mismo. */
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/**
 * Entradas que coinciden con lo escrito tras «/», de mejor a peor: primero
 * las que empiezan por ello (en el nombre visible o en una de sus palabras),
 * luego el resto. Así «/co» deja «Código» arriba.
 */
export function filterSlash(entries: SlashEntry[], query: string): SlashEntry[] {
  const q = fold(query.trim())
  if (!q) return entries
  const score = (e: SlashEntry): number => {
    const label = fold(e.text ?? '')
    const words = `${label} ${fold(e.keywords)}`.split(/[\s/·-]+/)
    if (label.startsWith(q)) return 0
    if (e.id.startsWith(q)) return 1
    if (words.some((w) => w.startsWith(q))) return 2
    if (label.includes(q) || e.id.includes(q) || fold(e.keywords).includes(q)) return 3
    return -1
  }
  return entries
    .map((e, i) => ({ e, i, s: score(e) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => a.s - b.s || a.i - b.i)
    .map((x) => x.e)
}

/** Vista tonta del menú: la posición y el teclado los maneja el editor. */
export function SlashMenuView(props: {
  x: number
  y: number
  /**
   * Si se da, el menú se abre hacia arriba: su borde de abajo queda en esta
   * altura (relativa al editor, como `y`). Se ancla por arriba midiendo el
   * menú: anclado por abajo se movía si el editor cambiaba de alto.
   */
  upTo?: number
  /** Alto máximo (lo que cabe a la vista) */
  maxHeight?: number
  entries: SlashEntry[]
  /** Con texto tras «/» la lista va por relevancia, sin categorías */
  query?: string
  selected: number
  lang: Lang
  onHover: (i: number) => void
  onPick: (entry: SlashEntry) => void
}) {
  const { x, y, upTo, maxHeight, entries, query, selected, lang, onHover, onPick } = props
  const ref = useRef<HTMLDivElement>(null)
  // la opción elegida con las flechas siempre queda a la vista
  useEffect(() => {
    ref.current?.querySelector('.slash-item.is-active')?.scrollIntoView({ block: 'nearest' })
  }, [selected])
  // sin salirse de la ventana por la derecha (en el móvil movería la página de lado)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.left = `${x}px`
    const over = el.getBoundingClientRect().right - (window.innerWidth - 8)
    if (over > 0) el.style.left = `${Math.max(8 - (el.offsetParent?.getBoundingClientRect().left ?? 0), x - over)}px`
    el.style.top = `${upTo === undefined ? y : upTo - el.offsetHeight}px`
  }, [x, y, upTo, maxHeight, entries.length, query])
  if (entries.length === 0) return null
  return (
    <div className="slash-menu" style={{ left: x, top: upTo === undefined ? y : upTo, maxHeight }} role="listbox" ref={ref}>
      {entries.map((entry, i) => {
        const group = slashGroup(entry)
        const header = !query?.trim() && (i === 0 || slashGroup(entries[i - 1]) !== group)
        return (
          <Fragment key={entry.id}>
            {header ? <div className="slash-group">{t(lang, GROUP_LABEL[group])}</div> : null}
            <button
              type="button"
              role="option"
              aria-selected={i === selected}
              className={`slash-item ${i === selected ? 'is-active' : ''}`}
              onMouseEnter={() => onHover(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onPick(entry)}
            >
              <span className="slash-icon">
                {typeof entry.icon === 'string' ? <PageGlyph icon={{ icon: entry.icon, color: null }} size={18} /> : <entry.icon size={18} />}
              </span>
              <span className="slash-texts">
                <span className="slash-label">{entry.text ?? t(lang, entry.label)}</span>
                <span className="slash-desc">{t(lang, entry.desc)}</span>
              </span>
            </button>
          </Fragment>
        )
      })}
    </div>
  )
}
