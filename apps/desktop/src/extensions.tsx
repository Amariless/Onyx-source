import { InputRule, Node, mergeAttributes, nodePasteRule, type NodeViewProps } from '@tiptap/core'
import { Check, ChevronDown, ChevronRight, Copy, FileText, Paperclip, X } from 'lucide-react'
import { Code } from '@tiptap/extension-code'
import { CodeBlockLowlight } from '@tiptap/extension-code-block-lowlight'
import { HardBreak } from '@tiptap/extension-hard-break'
import Image from '@tiptap/extension-image'
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table'
import { DOMSerializer } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react'
import { BG_COLORS, baseName, COLOR_NAMES, fileKind, noteName, resolveFrom, resolveWiki, splitWikiTarget, TEXT_COLORS, type ColorName } from '@onyx/format'
import { useEffect, useLayoutEffect, useRef, useState, type JSX } from 'react'
import { createPortal } from 'react-dom'
import { asideColor, asideVariant, BUILTIN_CALLOUTS } from './callouts'
import { assetUrl, vaultFileUrl } from './api'
import { EmbeddedBase, QUERY_LANGS, QueryBlockView } from './components/query/QueryBlock'
import { Transclusion } from './components/Transclusion'
import { useEditorEnv } from './editorEnv'
import { DIAGRAM_LANGS, DiagramBlockView, InlineMathView, MathBlockView } from './specialBlocks'
import { usePlugins } from './plugins/host'
import { PageGlyph } from './icons'
import { editorActions } from './editorActions'
import { PluginBlockView } from './plugins/PluginBlock'
import { webEmbedOf } from './webEmbed'
import { AudioPlayer } from './components/AudioPlayer'
import { PdfView } from './components/PdfView'
import { languageId, languageList, languageName, lowlight, rememberLanguage } from './codeLanguages'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    callout: {
      insertCallout: (attrs: { variant: string; title?: string | null; fold?: '+' | '-' | null }) => ReturnType
    }
  }
}


/** El código inline puede convivir con enlaces y negritas (`[`x`](url)`). */
export const OnyxCode = Code.extend({ excludes: '' })

/**
 * Salto de línea. `soft` (por defecto) se guarda como un salto simple, que
 * Obsidian muestra como salto visible; `soft: false` es el `\` de Markdown.
 */
export const OnyxHardBreak = HardBreak.extend({
  addAttributes() {
    return { soft: { default: true, rendered: false } }
  },
})

/**
 * Caja de código estilo Notion: título editable, lenguaje, botón de copiar
 * y resaltado de sintaxis. En disco: ```lang title="x" … ``` (el resto del
 * "meta" se conserva tal cual en `meta`).
 */
export const OnyxCodeBlock = CodeBlockLowlight.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      title: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-title'),
        renderHTML: (attrs) => ({ 'data-title': attrs.title ?? null }),
      },
      meta: { default: null, rendered: false },
      /** Ancho propio en píxeles (null = el de la página) */
      width: { default: null, rendered: false },
    }
  },
  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockView)
  },
}).configure({ lowlight })

/** Consultas (Dataview, Tasks, Bases) muestran su resultado; Mermaid y ABC, su dibujo. */
function CodeBlockView(props: NodeViewProps): JSX.Element {
  const lang = String(props.node.attrs.language ?? '').toLowerCase()
  // los plugins pueden registrar lenguajes después de abrir la nota
  const plugins = usePlugins()
  if (QUERY_LANGS.has(lang)) return <QueryBlockView {...props} />
  if (DIAGRAM_LANGS.has(lang)) return <DiagramBlockView {...props} />
  if (plugins.blocks.has(lang)) return <PluginBlockView {...props} />
  return <PlainCodeView {...props} />
}

/**
 * Caja de código: título (por defecto, el nombre del lenguaje; mientras no se
 * cambie, sigue al lenguaje), selector de lenguaje con búsqueda y copiar.
 */
function PlainCodeView({ node, updateAttributes, selected, editor, getPos }: NodeViewProps): JSX.Element {
  const { tr } = useEditorEnv()
  const { language, title, width } = node.attrs as { language: string | null; title: string | null; width: number | null }
  const pos = typeof getPos === 'function' ? getPos() : undefined
  // solo las cajas sueltas en la página se ensanchan (no dentro de listas, callouts o columnas)
  const loose = typeof pos === 'number' && editor.state.doc.resolve(pos).depth === 0
  const resizable = loose && editor.isEditable
  /** Selector de lenguaje abierto, junto a este botón */
  const [picking, setPicking] = useState<DOMRect | null>(null)
  const shown = title ?? languageName(language)
  const pick = (id: string | null) => {
    setPicking(null)
    rememberLanguage(id)
    // un título igual al nombre del lenguaje anterior era el de por defecto: se va con él
    const auto = !title || title === languageName(language)
    updateAttributes({ language: id, ...(auto ? { title: null } : {}) })
    editor.commands.focus()
  }
  return (
    <NodeViewWrapper
      className={`onyx-code ${selected ? 'is-selected' : ''} ${width && loose ? 'has-width' : ''}`}
      data-type="onyx-code"
      style={width ? ({ '--code-w': `${width}px` } as React.CSSProperties) : undefined}
    >
      {resizable ? (
        <>
          <CodeResizeHandle side="left" onResize={(w) => updateAttributes({ width: w })} title={tr('code.resize')} />
          <CodeResizeHandle side="right" onResize={(w) => updateAttributes({ width: w })} title={tr('code.resize')} />
        </>
      ) : null}
      <div className="onyx-code-header" contentEditable={false}>
        <input
          className={`onyx-code-title ${title ? '' : 'is-default'}`}
          type="text"
          placeholder={tr('code.titlePlaceholder')}
          value={shown}
          onChange={(e) => {
            const v = e.target.value
            // escribir el nombre del lenguaje (o vaciarlo) vuelve al título automático
            updateAttributes({ title: v && v !== languageName(language) ? v : null })
          }}
          onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
        />
        <span className="onyx-code-lang-wrap">
          <button
            type="button"
            className={`onyx-code-lang ${picking ? 'is-open' : ''}`}
            title={tr('code.language')}
            data-popover-toggle
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => setPicking(picking ? null : e.currentTarget.getBoundingClientRect())}
          >
            {languageName(language)}
            <ChevronDown size={12} />
          </button>
          {picking ? (
            <LanguagePicker anchor={picking} current={languageId(language)} onPick={pick} onClose={() => setPicking(null)} tr={tr} />
          ) : null}
        </span>
        <CopyButton text={() => node.textContent} title={tr('code.copy')} />
      </div>
      <pre>
        <NodeViewContent className="onyx-code-content" />
      </pre>
    </NodeViewWrapper>
  )
}

/**
 * Borde de una caja de código que se arrastra para ensancharla. La caja crece
 * por los dos lados a la vez (sigue centrada en la página), nunca es más
 * estrecha que la página ni más ancha que la ventana; doble clic la devuelve
 * al ancho normal. Con la ventana estrecha se encoge sola (el CSS limita el
 * ancho guardado) y recupera su ancho al volver a ampliarla.
 */
function CodeResizeHandle({
  side,
  onResize,
  title,
}: {
  side: 'left' | 'right'
  onResize: (width: number | null) => void
  title: string
}): JSX.Element {
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const handle = e.currentTarget
    const box = handle.parentElement
    const page = box?.parentElement
    if (!box || !page) return
    const cs = getComputedStyle(page)
    const column = page.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
    const view = box.closest('.main-view') ?? document.documentElement
    const max = view.clientWidth - 48
    const startX = e.clientX
    const startW = box.getBoundingClientRect().width
    const sign = side === 'right' ? 1 : -1
    let next = startW
    handle.setPointerCapture(e.pointerId)
    box.classList.add('is-resizing')
    const move = (ev: PointerEvent) => {
      next = Math.round(Math.min(max, Math.max(column, startW + 2 * sign * (ev.clientX - startX))))
      box.classList.add('has-width')
      box.style.setProperty('--code-w', `${next}px`)
    }
    const up = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', up)
      box.classList.remove('is-resizing')
      // casi el ancho de la página: vuelve al normal (sin `width` en el archivo)
      onResize(next <= column + 8 ? null : next)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', up)
  }
  return (
    <div
      className={`onyx-code-resize is-${side}`}
      contentEditable={false}
      title={title}
      onPointerDown={down}
      onDoubleClick={() => onResize(null)}
    />
  )
}

/**
 * Lista de lenguajes con búsqueda. Flota sobre la página (fuera de la caja
 * de código: no se recorta ni la desplaza al hacer scroll en la lista).
 */
function LanguagePicker({
  anchor,
  current,
  onPick,
  onClose,
  tr,
}: {
  anchor: DOMRect
  current: string | null
  onPick: (id: string | null) => void
  onClose: () => void
  tr: ReturnType<typeof useEditorEnv>['tr']
}): JSX.Element {
  const [query, setQuery] = useState('')
  const [sel, setSel] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const all = languageList()
  const q = query.trim().toLowerCase()
  const items = q ? all.filter((l) => l.name.toLowerCase().includes(q) || l.id.includes(q)) : all
  useEffect(() => {
    const down = (e: MouseEvent) => {
      const t = e.target as HTMLElement
      if (!box.current?.contains(t) && !t.closest?.('[data-popover-toggle]')) onClose()
    }
    // la página se mueve: la lista (fija en pantalla) se cierra
    const scroll = (e: Event) => {
      if (!box.current?.contains(e.target as globalThis.Node)) onClose()
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('scroll', scroll, true)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('scroll', scroll, true)
    }
  }, [onClose])
  // debajo del botón, o encima si no cabe
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: anchor.bottom + 4, left: Math.max(8, anchor.right - 240) })
  useLayoutEffect(() => {
    const h = box.current?.offsetHeight ?? 320
    const below = anchor.bottom + 4
    const top = below + h > window.innerHeight - 8 ? Math.max(8, anchor.top - h - 4) : below
    setPos({ top, left: Math.max(8, Math.min(anchor.right - 240, window.innerWidth - 248)) })
  }, [anchor])
  useEffect(() => setSel(0), [q])
  // solo las flechas desplazan la lista hasta la opción: con la rueda, el
  // ratón va resaltando opciones y desplazarla también la hacía «engancharse»
  const byKey = useRef(false)
  useEffect(() => {
    if (!byKey.current) return
    byKey.current = false
    box.current?.querySelector('.lang-item.is-active')?.scrollIntoView({ block: 'nearest' })
  }, [sel])
  return createPortal(
    <div className="lang-picker" ref={box} role="listbox" style={pos}>
      <input
        autoFocus
        className="lang-search"
        placeholder={tr('code.searchLanguage')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            byKey.current = true
            setSel((s) => Math.min(items.length - 1, s + 1))
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            byKey.current = true
            setSel((s) => Math.max(0, s - 1))
          } else if (e.key === 'Enter') {
            e.preventDefault()
            if (items[sel]) onPick(items[sel].id)
          } else if (e.key === 'Escape') onClose()
        }}
      />
      <div className="lang-list">
        {items.map((l, i) => (
          <button
            key={l.id}
            type="button"
            role="option"
            aria-selected={l.id === current}
            className={`lang-item ${i === sel ? 'is-active' : ''} ${l.id === current ? 'is-current' : ''}`}
            onMouseEnter={() => setSel(i)}
            onClick={() => onPick(l.id)}
          >
            {l.name}
            {l.id === current ? <Check size={13} /> : null}
          </button>
        ))}
      </div>
    </div>,
    document.body,
  )
}

/**
 * Callout / caja. En disco: `> [!variante]± Título` (Obsidian; `[!NOTE]`,
 * `[!TIP]`, `[!WARNING]`… además se ven como alertas en GitHub).
 */
export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      variant: { default: 'NOTE' },
      fold: { default: null, rendered: false },
      title: { default: null, rendered: false },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-callout]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-callout': HTMLAttributes.variant ?? 'note' }), 0]
  },

  addCommands() {
    return {
      insertCallout:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: { variant: attrs.variant, title: attrs.title ?? null, fold: attrs.fold ?? null },
            content: [{ type: 'paragraph' }],
          }),
    }
  },

  addNodeView() {
    return ReactNodeViewRenderer(CalloutSwitch)
  },
})

/** `> [!multi-column]` (Modular CSS Layout): sus callouts hijos son columnas. */
const isColumns = (variant: unknown) => String(variant ?? '').toLowerCase() === 'multi-column'

function CalloutSwitch(props: NodeViewProps): JSX.Element {
  return isColumns(props.node.attrs.variant) ? <ColumnsView {...props} /> : <CalloutView {...props} />
}

/** Nueva columna vacía (`> [!blank]`, invisible como en MCL). */
function blankColumn(editor: NodeViewProps['editor']) {
  const { callout, paragraph } = editor.schema.nodes
  return callout.create({ variant: 'blank' }, paragraph.create())
}

function ColumnsView({ node, editor, getPos, selected }: NodeViewProps): JSX.Element {
  const { tr } = useEditorEnv()
  const addColumn = () => {
    const pos = typeof getPos === 'function' ? getPos() : null
    if (typeof pos !== 'number') return
    const at = pos + node.nodeSize - 1
    editor.chain().command(({ tr: t }) => (t.insert(at, blankColumn(editor)), true)).setTextSelection(at + 2).focus().run()
  }
  return (
    <NodeViewWrapper data-callout="multi-column" className={`columns ${selected ? 'is-selected' : ''}`}>
      {editor.isEditable ? (
        <div className="columns-tools" contentEditable={false}>
          <button
            type="button"
            className="btn-ghost btn-small"
            onMouseDown={(e) => e.preventDefault()}
            onClick={addColumn}
            title={tr('columns.add')}
          >
            + {tr('columns.add')}
          </button>
        </div>
      ) : null}
      <NodeViewContent className="callout-body columns-body" />
    </NodeViewWrapper>
  )
}

/**
 * Quita una columna (con su contenido; Ctrl+Z la recupera). Si queda una sola,
 * las columnas desaparecen y su contenido vuelve a ser bloques normales.
 */
function removeColumn(editor: NodeViewProps['editor'], pos: number) {
  const $pos = editor.state.doc.resolve(pos)
  const parent = $pos.parent
  const parentPos = $pos.before()
  const tr = editor.state.tr
  if (parent.childCount <= 2) {
    const other = parent.child($pos.index() === 0 ? 1 : 0)
    tr.replaceWith(parentPos, parentPos + parent.nodeSize, other.attrs.variant === 'blank' ? other.content : other)
  } else {
    tr.delete(pos, pos + parent.child($pos.index()).nodeSize)
  }
  editor.view.dispatch(tr)
}

/** El próximo desplegable que se cree (`/desplegable`) empieza con el cursor en su título. */
export const toggleFocus = { next: false }

/**
 * Destacado (el «callout» de Notion): icono a la izquierda, fondo suave y el
 * contenido al lado, sin título. Un clic en el icono cambia icono y color.
 */
function AsideView({ node, updateAttributes, selected }: NodeViewProps): JSX.Element {
  const { tr } = useEditorEnv()
  const color = asideColor(String(node.attrs.variant ?? '')) ?? null
  const icon = ((node.attrs.title as string | null) ?? '').trim() || '💡'
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as globalThis.Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', down, true)
    return () => window.removeEventListener('pointerdown', down, true)
  }, [open])
  const style = color ? ({ '--aside-bg': BG_COLORS[color], '--aside-fg': TEXT_COLORS[color] } as React.CSSProperties) : undefined
  return (
    <NodeViewWrapper data-callout="aside" className={`aside-block ${color ? 'has-color' : ''} ${selected ? 'is-selected' : ''}`} style={style}>
      <div className="aside-icon-wrap" contentEditable={false} ref={box}>
        <button
          type="button"
          className="aside-icon"
          title={tr('aside.change')}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setOpen((o) => !o)}
        >
          <PageGlyph icon={{ icon, color: null }} size={20} />
        </button>
        {open ? (
          <div className="aside-menu" role="dialog">
            <input
              className="aside-emoji"
              autoFocus
              value={(node.attrs.title as string | null) ?? ''}
              placeholder="💡"
              aria-label={tr('aside.icon')}
              onChange={(e) => updateAttributes({ title: e.target.value.trim() || null })}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === 'Escape') && setOpen(false)}
            />
            <div className="aside-colors">
              {([null, ...COLOR_NAMES.filter((c) => c !== 'gray')] as (ColorName | null)[]).map((c) => (
                <button
                  key={c ?? 'gray'}
                  type="button"
                  className={`aside-color ${c === color ? 'is-active' : ''}`}
                  style={{ background: c ? BG_COLORS[c] : 'var(--onyx-hover)', borderColor: c ? TEXT_COLORS[c] : undefined }}
                  title={c ?? 'gray'}
                  onClick={() => updateAttributes({ variant: asideVariant(c) })}
                />
              ))}
            </div>
          </div>
        ) : null}
      </div>
      <NodeViewContent className="callout-body aside-body" />
    </NodeViewWrapper>
  )
}

function CalloutView(props: NodeViewProps): JSX.Element {
  return asideColor(String(props.node.attrs.variant ?? '')) !== undefined ? <AsideView {...props} /> : <BoxView {...props} />
}

function BoxView({ node, updateAttributes, selected, editor, getPos }: NodeViewProps): JSX.Element {
  const { tr, callouts } = useEditorEnv()
  const isToggle = String(node.attrs.variant ?? '').toLowerCase() === 'toggle'
  const titleRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (isToggle && toggleFocus.next) {
      toggleFocus.next = false
      titleRef.current?.focus()
    }
    // solo al montar
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  /** Intro en el título: a escribir dentro del desplegable (abierto). */
  const enterBody = () => {
    const at = typeof getPos === 'function' ? getPos() : undefined
    if (typeof at !== 'number') return
    if (fold === '-') updateAttributes({ fold: '+' })
    editor.chain().focus().setTextSelection(at + 2).run()
  }
  const pos = typeof getPos === 'function' ? getPos() : undefined
  const inColumns = typeof pos === 'number' && pos > 0 && isColumns(editor.state.doc.resolve(pos).parent.attrs.variant)
  const blank = String(node.attrs.variant ?? '').toLowerCase() === 'blank'
  const [picking, setPicking] = useState(false)
  const variant = String(node.attrs.variant ?? 'note')
  const custom = callouts.find((c) => c.id === variant.toLowerCase())
  const family = custom ? 'custom' : calloutFamily(variant)
  const fold = node.attrs.fold as string | null
  /** El nuevo tipo respeta el estilo del archivo (`[!NOTE]` de GitHub o `[!note]`). */
  const pick = (id: string) => {
    setPicking(false)
    const upper = variant === variant.toUpperCase() && /[A-Z]/.test(variant)
    updateAttributes({ variant: upper ? id.toUpperCase() : id })
  }
  if (isToggle) {
    return (
      <NodeViewWrapper data-callout="toggle" className={`toggle-block ${selected ? 'is-selected' : ''} ${fold === '-' ? 'is-folded' : ''}`}>
        <div className="callout-header toggle-header" contentEditable={false}>
          <button
            type="button"
            className="toggle-chevron"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => updateAttributes({ fold: fold === '-' ? '+' : '-' })}
            aria-expanded={fold !== '-'}
            title={tr(fold === '-' ? 'toggle.open' : 'toggle.close')}
          >
            <ChevronRight size={16} />
          </button>
          <input
            ref={titleRef}
            className="callout-title toggle-title"
            type="text"
            placeholder={tr('toggle.placeholder')}
            value={(node.attrs.title as string | null) ?? ''}
            onChange={(e) => updateAttributes({ title: e.target.value || null })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                enterBody()
              }
            }}
          />
        </div>
        <NodeViewContent className="callout-body toggle-body" />
      </NodeViewWrapper>
    )
  }
  return (
    <NodeViewWrapper
      data-callout={blank ? 'blank' : family}
      className={`${selected ? 'is-selected' : ''} ${fold === '-' ? 'is-folded' : ''} ${inColumns ? 'is-column' : ''}`}
      style={custom ? ({ '--callout-color': custom.color } as React.CSSProperties) : undefined}
    >
      {inColumns && editor.isEditable ? (
        <button
          type="button"
          className="column-remove btn-ghost btn-small"
          contentEditable={false}
          title={tr('columns.remove')}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            // la posición se lee al pulsar: la del render puede estar desfasada
            const at = typeof getPos === 'function' ? getPos() : undefined
            if (typeof at === 'number') removeColumn(editor, at)
          }}
        >
          <X size={14} />
        </button>
      ) : null}
      <div className={`callout-header ${blank && !node.attrs.title ? 'is-hidden' : ''}`} contentEditable={false}>
        <button type="button" className="callout-icon" title={tr('callout.changeType')} onClick={() => setPicking((x) => !x)}>
          <PageGlyph icon={{ icon: custom?.icon ?? CALLOUT_ICONS[family], color: null }} size={17} />
        </button>
        {picking ? (
          <div className="callout-picker" role="menu" onMouseLeave={() => setPicking(false)}>
            {[
              ...BUILTIN_CALLOUTS.map((c) => ({ ...c, label: c.id, color: null as string | null })),
              ...callouts.map((c) => ({ id: c.id, icon: c.icon, label: c.title ?? c.id, color: c.color as string | null })),
            ].map((c) => (
              <button
                key={c.id}
                type="button"
                role="menuitem"
                data-callout={c.color ? 'custom' : c.id}
                style={c.color ? ({ '--callout-color': c.color } as React.CSSProperties) : undefined}
                className={c.id === variant.toLowerCase() ? 'is-active' : ''}
                onClick={() => pick(c.id)}
              >
                <span className="callout-picker-icon">
                  <PageGlyph icon={{ icon: c.icon, color: null }} size={15} />
                </span>
                {c.label}
              </button>
            ))}
          </div>
        ) : null}
        <input
          className="callout-title"
          type="text"
          placeholder={custom?.title ?? tr('callout.titlePlaceholder')}
          value={(node.attrs.title as string | null) ?? ''}
          onChange={(e) => updateAttributes({ title: e.target.value || null })}
          onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
        />
        {fold ? (
          <button
            type="button"
            className="callout-fold btn-ghost btn-small"
            onClick={() => updateAttributes({ fold: fold === '-' ? '+' : '-' })}
            aria-expanded={fold !== '-'}
          >
            {fold === '-' ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
          </button>
        ) : null}
      </div>
      <NodeViewContent className="callout-body" />
    </NodeViewWrapper>
  )
}

/** Familias de callouts de Obsidian (con sus alias) → estilo e icono. */
const CALLOUT_ALIASES: Record<string, string> = {
  note: 'note',
  abstract: 'abstract', summary: 'abstract', tldr: 'abstract',
  info: 'info',
  todo: 'todo',
  tip: 'tip', hint: 'tip', important: 'tip',
  success: 'success', check: 'success', done: 'success',
  question: 'question', help: 'question', faq: 'question',
  warning: 'warning', caution: 'warning', attention: 'warning',
  failure: 'danger', fail: 'danger', missing: 'danger', danger: 'danger', error: 'danger',
  bug: 'bug',
  example: 'example',
  quote: 'quote', cite: 'quote',
}

const CALLOUT_ICONS: Record<string, string> = Object.fromEntries(BUILTIN_CALLOUTS.map((c) => [c.id, c.icon]))

function calloutFamily(variant: string): string {
  return CALLOUT_ALIASES[variant.toLowerCase()] ?? 'note'
}

/**
 * Imagen/medio Markdown `![alt](ruta)`: la ruta en disco es relativa a la
 * nota (estándar). En pantalla se elige el reproductor por extensión: imagen,
 * audio, vídeo, PDF o tarjeta de archivo.
 */
export const OnyxImage = Image.extend({
  draggable: true,
  addNodeView() {
    return ReactNodeViewRenderer(MediaView)
  },
  // Una imagen (o audio, vídeo, PDF) sola en su línea ocupa la línea entera:
  // lo que se escriba junto a ella va a una línea nueva debajo (o encima,
  // si el cursor está delante).
  addProseMirrorPlugins() {
    const name = this.name
    return [
      new Plugin({
        key: new PluginKey('onyxMediaLine'),
        props: {
          handleTextInput(view, from, to, text) {
            const { $from } = view.state.selection
            const para = $from.parent
            if (para.type.name !== 'paragraph' || para.childCount === 0 || from !== to) return false
            let onlyMedia = true
            para.forEach((child) => {
              if (child.type.name !== name) onlyMedia = false
            })
            if (!onlyMedia) return false
            const before = $from.parentOffset === 0
            const at = before ? $from.before() : $from.after()
            const tr = view.state.tr.insert(at, view.state.schema.nodes.paragraph.create(null, view.state.schema.text(text)))
            tr.setSelection(TextSelection.create(tr.doc, at + 1 + text.length))
            view.dispatch(tr.scrollIntoView())
            return true
          },
        },
      }),
    ]
  },
  // inline es opción del nodo (el método inline() lee this.options): nunca
  // sobreescribir el método con un booleano — TipTap lo invoca y crashea.
}).configure({ inline: true, allowBase64: false })

function MediaView({ node, selected }: NodeViewProps): JSX.Element {
  const env = useEditorEnv()
  const src = String(node.attrs.src ?? '')
  const web = /^https?:/i.test(src) ? webEmbedOf(src) : null
  if (web?.kind === 'frame') {
    return (
      <NodeViewWrapper as="span" className={`media media-frame ${selected ? 'is-selected' : ''}`}>
        <iframe
          src={web.src}
          title={String(node.attrs.alt || web.provider)}
          allow="encrypted-media; picture-in-picture; fullscreen"
          referrerPolicy="strict-origin-when-cross-origin"
          sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
          loading="lazy"
        />
      </NodeViewWrapper>
    )
  }
  const rel = resolveFrom(env.notePath, src)
  const url = assetUrl(src, env.notePath, env.fileSet)
  return (
    <NodeViewWrapper as="span" className={`media ${selected ? 'is-selected' : ''}`}>
      <Media kind={web?.kind ?? fileKind(rel ?? src)} url={url} name={String(node.attrs.alt || baseName(rel ?? src))} />
    </NodeViewWrapper>
  )
}

function Media({ kind, url, name, width }: { kind: string; url: string; name: string; width?: number }): JSX.Element {
  switch (kind) {
    case 'image':
      return <img src={url} alt={name} draggable={false} style={width ? { width } : undefined} />
    case 'audio':
      return <AudioPlayer url={url} name={name} />
    case 'pdf':
      return (
        <span className="embed-pdf" contentEditable={false}>
          <PdfView url={url} compact />
        </span>
      )
    case 'video':
      return (
        <span className="embed-card embed-video" contentEditable={false}>
          <video controls src={url} preload="metadata" style={width ? { width } : undefined} />
        </span>
      )
    default:
      return (
        <span className="embed-card" contentEditable={false}>
          <span className="embed-icon">{kind === 'pdf' ? <FileText size={18} /> : <Paperclip size={18} />}</span>
          <span className="embed-name">{name}</span>
        </span>
      )
  }
}

/** Embed heredado del formato antiguo (```onyx embed): se migra al reescribirse. */
export const Embed = Node.create({
  name: 'embed',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return { path: { default: null }, type: { default: 'otros' } }
  },

  parseHTML() {
    return [{ tag: 'div[data-embed]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-embed': node.attrs.type }), node.attrs.path ?? '']
  },

  addNodeView() {
    return ReactNodeViewRenderer(({ node, selected }: NodeViewProps) => {
      const env = useEditorEnv()
      const path = String(node.attrs.path ?? '')
      return (
        <NodeViewWrapper className={`embed ${selected ? 'is-selected' : ''}`}>
          <Media kind={fileKind(path)} url={assetUrl(path, env.notePath, env.fileSet)} name={baseName(path)} />
        </NodeViewWrapper>
      )
    })
  },
})

// ── Markdown de Obsidian ────────────────────────────────────────────────────

/** `[[Nota#sección|alias]]` como chip: clic abre la nota (o la crea si no existe). */
export const Wikilink = Node.create({
  name: 'wikilink',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return { target: { default: '' }, alias: { default: null } }
  },

  parseHTML() {
    return [{ tag: 'span[data-wikilink]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { 'data-wikilink': node.attrs.target }), linkLabel(node.attrs)]
  },

  renderText({ node }) {
    return linkLabel(node.attrs)
  },

  addNodeView() {
    return ReactNodeViewRenderer(WikilinkView)
  },

  addPasteRules() {
    // texto pegado con [[enlaces]] (sin el ! de los embeds)
    return [nodePasteRule({ find: /(?<!!)\[\[([^[\]\n]+)\]\]/g, type: this.type, getAttributes: wikiAttrs })]
  },

  addInputRules() {
    return [
      new InputRule({
        find: /(!?)\[\[([^[\]\n]+)\]\]$/,
        handler: ({ state, range, match }) => {
          const attrs = wikiAttrs([match[0], match[2]] as unknown as RegExpMatchArray)
          const type = state.schema.nodes[match[1] ? 'wikiEmbed' : 'wikilink']
          state.tr.replaceWith(range.from, range.to, type.create(attrs))
        },
      }),
    ]
  },
})

function wikiAttrs(match: RegExpMatchArray) {
  const inner = match[1]
  const bar = inner.indexOf('|')
  return {
    target: (bar === -1 ? inner : inner.slice(0, bar)).trim(),
    alias: bar === -1 ? null : inner.slice(bar + 1),
  }
}

/** Texto visible de un enlace: su alias o el nombre de la página (sin la ruta). */
function linkLabel(attrs: Record<string, unknown>): string {
  const alias = attrs.alias as string | null
  if (alias) return alias
  const target = String(attrs.target ?? '')
  const [rawFile, sub] = splitWikiTarget(target)
  const file = rawFile.replace(/\.md$/i, '')
  const name = file.split('/').pop() ?? file
  const section = sub.replace(/#/g, ' › ')
  return section ? (name ? `${name} › ${section}` : section) : name
}

function WikilinkView({ node, selected }: NodeViewProps): JSX.Element {
  const env = useEditorEnv()
  const target = String(node.attrs.target ?? '')
  const [file, section] = splitWikiTarget(target)
  const resolved = file ? resolveWiki(env.notePath, file, env.files) : env.notePath
  return (
    <NodeViewWrapper
      as="span"
      className={`wikilink ${resolved ? '' : 'is-missing'} ${selected ? 'is-selected' : ''}`}
      // las notas enlazadas se previsualizan al pasar el ratón (NoteEditor)
      data-preview={resolved && /\.md$/i.test(resolved) && resolved !== env.notePath ? resolved : undefined}
      data-section={section ? `#${section}` : undefined}
      title={resolved ? undefined : env.tr('link.create', { name: file })}
      onClick={(e: React.MouseEvent) => {
        e.preventDefault()
        env.openLink(target)
      }}
    >
      {resolved && /\.md$/i.test(resolved) && resolved !== env.notePath ? (
        // el icono es un botón aparte: cambia el icono de la página (como en Notion)
        <span
          className="wikilink-icon-btn"
          data-icon-toggle
          title={env.tr('icon.change')}
          onMouseDown={(e) => {
            e.preventDefault()
            e.stopPropagation()
          }}
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
            editorActions.pickPageIcon(resolved, e.currentTarget.getBoundingClientRect())
          }}
        >
          <PageGlyph icon={env.icons.get(resolved)} size={14} className="wikilink-icon" />
        </span>
      ) : null}
      {linkLabel(node.attrs)}
    </NodeViewWrapper>
  )
}

/** `![[archivo.png|300]]`: imagen, audio, vídeo o nota incrustada. */
export const WikiEmbed = Node.create({
  name: 'wikiEmbed',
  group: 'inline',
  inline: true,
  atom: true,
  draggable: true,

  addAttributes() {
    return { target: { default: '' }, alias: { default: null } }
  },

  parseHTML() {
    return [{ tag: 'span[data-wiki-embed]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { 'data-wiki-embed': node.attrs.target })]
  },

  addNodeView() {
    return ReactNodeViewRenderer(WikiEmbedView)
  },

  addPasteRules() {
    return [nodePasteRule({ find: /!\[\[([^[\]\n]+)\]\]/g, type: this.type, getAttributes: wikiAttrs })]
  },
})

function WikiEmbedView({ node, selected }: NodeViewProps): JSX.Element {
  const env = useEditorEnv()
  const target = String(node.attrs.target ?? '')
  const alias = node.attrs.alias as string | null
  const [file, subpath] = splitWikiTarget(target)
  // `![[#Sección]]`: sección de la propia nota
  const resolved = file.trim() ? resolveWiki(env.notePath, file, env.files) : env.notePath
  const width = alias && /^\d+(x\d+)?$/.test(alias) ? Number(alias.split('x')[0]) : undefined
  let body: JSX.Element
  if (!resolved) {
    body = <span className="embed-missing">{env.tr('embed.missing', { name: target })}</span>
  } else if (/\.base$/i.test(resolved)) {
    body = <EmbeddedBase path={resolved} view={subpath.trim() || undefined} />
  } else if (fileKind(resolved) === 'note') {
    body = <Transclusion path={resolved} subpath={subpath} label={alias && !width ? alias : null} />
  } else {
    body = (
      <Media
        kind={fileKind(resolved)}
        url={vaultFileUrl(resolved)}
        name={alias && !width ? alias : baseName(resolved)}
        width={width}
      />
    )
  }
  return (
    <NodeViewWrapper as="span" className={`media wiki-embed ${selected ? 'is-selected' : ''}`}>
      {body}
    </NodeViewWrapper>
  )
}

/** `#etiqueta` como chip. */
export const Tag = Node.create({
  name: 'tag',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return { tag: { default: '' } }
  },

  parseHTML() {
    return [{ tag: 'span[data-tag]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { 'data-tag': node.attrs.tag, class: 'tag' }), `#${node.attrs.tag}`]
  },

  renderText({ node }) {
    return `#${node.attrs.tag}`
  },

  addPasteRules() {
    return [
      nodePasteRule({
        find: /(?<=^|\s)#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu,
        type: this.type,
        getAttributes: (m) => ({ tag: m[1] }),
      }),
    ]
  },

  addInputRules() {
    return [
      new InputRule({
        // "#palabra" + espacio, tras inicio o espacio, no solo números
        find: /(?:^|\s)(#([\p{L}\p{N}_/-]+))\s$/u,
        handler: ({ state, range, match }) => {
          const tag = match[2]
          if (!/[^\d]/.test(tag)) return null
          const start = range.from + match[0].lastIndexOf(match[1])
          state.tr.replaceWith(start, start + match[1].length, state.schema.nodes.tag.create({ tag }))
          state.tr.insertText(' ')
        },
      }),
    ]
  },
})

/**
 * Inline que Onyx no edita pero NUNCA pierde (comentarios `%%…%%`,
 * referencias a notas al pie, HTML inline, enlaces por referencia…).
 */
export const RawInline = Node.create({
  name: 'rawInline',
  group: 'inline',
  inline: true,
  atom: true,

  addKeyboardShortcuts() {
    // Fin deja el cursor antes del `^id` del final; Intro ahí partiría el
    // párrafo y se llevaría el id a la línea nueva: el id se queda donde estaba.
    const skipTrailingIds = () => {
      const { state } = this.editor
      const { $from, empty } = state.selection
      if (!empty || !$from.parent.isTextblock) return false
      let end = $from.pos
      for (let i = $from.index(); i < $from.parent.childCount; i++) {
        const child = $from.parent.child(i)
        if (child.type.name !== 'rawInline' || child.attrs.kind !== 'blockId') {
          if (!(child.isText && !child.text?.trim())) return false
        }
        end += child.nodeSize
      }
      if (end === $from.pos) return false
      this.editor.commands.setTextSelection(end)
      return false
    }
    return { Enter: skipTrailingIds }
  },

  addAttributes() {
    return {
      kind: { default: 'html', rendered: false },
      source: { default: '', rendered: false },
      display: { default: '', rendered: false },
    }
  },

  parseHTML() {
    return [{ tag: 'span[data-raw-inline]' }]
  },

  renderHTML({ node }) {
    const kind = String(node.attrs.kind)
    const source = String(node.attrs.source)
    if (kind === 'comment') {
      return ['span', { 'data-raw-inline': kind, class: 'raw-comment', title: source.slice(2, -2).trim() }, ['span', { class: 'ico ico-comment' }]]
    }
    if (kind === 'footnoteReference') {
      return ['sup', { 'data-raw-inline': kind, class: 'raw-footnote' }, String(node.attrs.display)]
    }
    if (kind === 'inlineMath') {
      return ['span', { 'data-raw-inline': kind, class: 'raw-math', title: source }, String(node.attrs.display)]
    }
    if (kind === 'blockId') {
      // `^id` de Obsidian: destino de `[[nota#^id]]`, invisible en pantalla
      return ['span', { 'data-raw-inline': kind, class: 'raw-blockid', title: source }, '']
    }
    if (kind === 'html') {
      // la etiqueta sigue en el archivo; en pantalla solo una marca discreta
      return ['span', { 'data-raw-inline': kind, class: 'raw-html', title: source }, '']
    }
    const display = String(node.attrs.display || '') || source
    return ['span', { 'data-raw-inline': kind, class: `raw-inline raw-${kind}`, title: source }, display]
  },

  addNodeView() {
    const math = ReactNodeViewRenderer(InlineMathView)
    return (props) => (props.node.attrs.kind === 'inlineMath' ? math(props) : staticView(props.node))
  },

  addInputRules() {
    // `$x$` y `$$x$$` al teclear (regla de Pandoc/Obsidian: sin espacios junto a los `$`)
    const make = (find: RegExp) =>
      new InputRule({
        find,
        handler: ({ state, range, match }) => {
          const start = range.from + match[0].length - match[1].length
          state.tr.replaceWith(
            start,
            range.to,
            this.type.create({ kind: 'inlineMath', source: match[1], display: match[2] }),
          )
        },
      })
    return [make(/(?:^|[^$\\\w])(\$([^\s$](?:[^$]*[^\s$])?)\$)$/), make(/(?:^|[^$\\])(\$\$([^$]+)\$\$)$/)]
  },
})

/** Vista sin React para los nodos que solo se muestran (lo que da `renderHTML`). */
function staticView(node: NodeViewProps['node']) {
  return DOMSerializer.renderSpec(document, node.type.spec.toDOM!(node)) as { dom: HTMLElement }
}

/**
 * Bloque que Onyx aún no edita visualmente pero conserva byte a byte
 * (definiciones de notas al pie, enlaces por referencia, matemáticas…).
 */
export const RawBlock = Node.create({
  name: 'rawBlock',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      kind: { default: 'unknown', rendered: false },
      source: { default: '', rendered: false },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-raw-block]' }]
  },

  renderHTML({ node }) {
    const kind = String(node.attrs.kind)
    const source = String(node.attrs.source)
    if (kind === 'footnoteDefinition') {
      const m = /^\[\^([^\]]+)\]:\s*([\s\S]*)$/.exec(source)
      return ['div', { 'data-raw-block': kind, class: 'raw-footnote-def' }, ['sup', m?.[1] ?? ''], ` ${m?.[2] ?? source}`]
    }
    if (kind === 'definition') {
      const m = /^\[([^\]]+)\]:\s*(\S+)/.exec(source)
      return ['div', { 'data-raw-block': kind, class: 'raw-definition' }, ['span', { class: 'ico ico-link' }], ` ${m?.[1] ?? ''} → ${m?.[2] ?? source}`]
    }
    if (kind === 'comment') {
      // comentario oculto de Obsidian: solo una marca discreta con su primera línea
      const label = source.replace(/^%%/, '').split('\n')[0].trim()
      return ['div', { 'data-raw-block': kind, class: 'raw-comment-block', title: source }, ['span', { class: 'ico ico-comment' }], ` ${label || '…'}`]
    }
    if (kind === 'math') {
      const formula = source.replace(/^\$\$\s*/, '').replace(/\s*\$\$$/, '')
      return ['div', { 'data-raw-block': kind, class: 'raw-math-block', title: source }, formula]
    }
    return ['pre', { 'data-raw-block': kind, class: `raw-block raw-${kind}` }, source]
  },

  addNodeView() {
    const math = ReactNodeViewRenderer(MathBlockView)
    return (props) => (props.node.attrs.kind === 'math' ? math(props) : staticView(props.node))
  },
})

/** Tablas GFM (`| a | b |`) con la alineación de columnas conservada. */
export const OnyxTable = Table.extend({
  addAttributes() {
    return { ...this.parent?.(), align: { default: null, rendered: false } }
  },
}).configure({ resizable: false })

export { TableCell, TableHeader, TableRow }

/** Copiar al portapapeles con confirmación breve. */
function CopyButton({ text, title }: { text: () => string; title: string }): JSX.Element {
  const [copied, setCopied] = useState(false)
  return (
    <button
      className="onyx-code-copy btn-ghost btn-small"
      type="button"
      title={title}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text())
          setCopied(true)
          setTimeout(() => setCopied(false), 1200)
        } catch {
          /* portapapeles no disponible: silencioso */
        }
      }}
    >
      {copied ? <Check size={14} /> : <Copy size={14} />}
    </button>
  )
}
