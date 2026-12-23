import { InputRule, Node, mergeAttributes, nodePasteRule, type NodeViewProps } from '@tiptap/core'
import { Check, ChevronDown, ChevronRight, Copy, CornerDownLeft, X } from 'lucide-react'
import { Code } from '@tiptap/extension-code'
import { CodeBlockLowlight } from '@tiptap/extension-code-block-lowlight'
import { HardBreak } from '@tiptap/extension-hard-break'
import Image from '@tiptap/extension-image'
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table'
import { DOMSerializer, type Node as PMNode } from '@tiptap/pm/model'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { NodeSelection, Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react'
import { BG_COLORS, baseName, COLOR_NAMES, fileKind, noteName, relativeTo, resolveFrom, resolveWiki, splitWikiTarget, TEXT_COLORS, type ColorName } from '@onyx/format'
import { useEffect, useLayoutEffect, useRef, useState, type JSX } from 'react'
import { createPortal } from 'react-dom'
import { asideColor, asideVariant, BUILTIN_CALLOUTS } from './callouts'
import { assetUrl, vaultFileUrl } from './api'
import { EmbeddedBase, QUERY_LANGS, QueryBlockView } from './components/query/QueryBlock'
import { Transclusion } from './components/Transclusion'
import { useEditorEnv } from './editorEnv'
import { closeOutside, currentOpener } from './components/popover'
import { DIAGRAM_LANGS, DiagramBlockView, InlineMathView, MathBlockView } from './specialBlocks'
import { usePlugins } from './plugins/host'
import { PageGlyph } from './icons'
import { editorActions } from './editorActions'
import { PluginBlockView } from './plugins/PluginBlock'
import { webEmbedOf } from './webEmbed'
import { MEDIA_ACTION, MediaBlock, type MediaAction, type MediaKind } from './components/MediaBlock'
import { isMediaLine } from './blockLinks'
import { joinAlt, joinCrop, parseSize, sizeText, splitAlt, splitCrop } from './media'
import { wideMax } from './pageLayout'
import { languageId, languageList, languageName, lowlight, onLanguagesLoaded, rememberLanguage } from './codeLanguages'
import { safeNodeView } from './safeNodeView'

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
/** Marca de la transacción que solo repinta el código (no es un cambio). */
export const RELIGHT = 'onyxRelight'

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
    return ReactNodeViewRenderer(safeNodeView(CodeBlockView))
  },
  addProseMirrorPlugins() {
    return [
      ...(this.parent?.() ?? []),
      // las gramáticas llegan después: al llegar, se repinta el código (el
      // resaltado solo se recalcula cuando cambia una caja de código, así que
      // se «toca» la primera sin cambiar nada ni guardarlo en el historial)
      new Plugin({
        key: new PluginKey('onyxRelight'),
        view: (view) => ({
          destroy: onLanguagesLoaded(() => {
            if (view.isDestroyed) return
            let at = -1
            view.state.doc.descendants((node, pos) => {
              if (at < 0 && node.type.name === this.name) at = pos
              return at < 0
            })
            if (at < 0) return
            const node = view.state.doc.nodeAt(at)!
            view.dispatch(view.state.tr.setNodeMarkup(at, undefined, node.attrs).setMeta('addToHistory', false).setMeta(RELIGHT, true))
          }),
        }),
      }),
      // una caja (destacado, cita) con una caja de código ensanchada dentro
      // crece con ella, hasta el ancho de la vista
      new Plugin({
        key: new PluginKey('onyxWideBoxes'),
        state: {
          init: (_, state) => wideBoxDecorations(state.doc),
          apply: (tr, old) => (tr.docChanged ? wideBoxDecorations(tr.doc) : old),
        },
        props: {
          decorations(state) {
            return this.getState(state)
          },
        },
      }),
    ]
  },
}).configure({ lowlight })

/** Cajas que se ensanchan con su contenido (y por dentro de cuáles puede ensancharse una caja de código). */
const WIDE_PARENTS = new Set(['callout', 'blockquote'])

function wideBoxDecorations(doc: PMNode): DecorationSet {
  const decos: Decoration[] = []
  doc.forEach((node, pos) => {
    if (!WIDE_PARENTS.has(node.type.name)) return
    let wide = false
    node.descendants((child, _at, parent) => {
      if (wide) return false
      if (child.type.name === 'codeBlock') {
        if (child.attrs.width && parent && WIDE_PARENTS.has(parent.type.name)) wide = true
        return false
      }
      return WIDE_PARENTS.has(child.type.name)
    })
    if (wide) decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'has-wide' }))
  })
  return DecorationSet.create(doc, decos)
}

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
/** Opciones sueltas de la línea de apertura (` ```js wrap caption="…" `). */
const metaFlag = (meta: string, flag: string) => new RegExp(`(?:^|\\s)${flag}(?=\\s|$)`).test(meta)
const metaCaption = (meta: string) => /(?:^|\s)caption="([^"]*)"/.exec(meta)?.[1] ?? null
function setMetaFlag(meta: string, flag: string, on: boolean): string | null {
  const rest = meta.replace(new RegExp(`(?:^|\\s)${flag}(?=\\s|$)`, 'g'), '').trim()
  return (on ? `${rest} ${flag}` : rest).trim() || null
}
function setMetaCaption(meta: string, caption: string | null): string | null {
  const rest = meta.replace(/(?:^|\s)caption="[^"]*"/g, '').trim()
  const clean = caption?.replaceAll('"', "'").trim()
  return (clean ? `${rest} caption="${clean}"` : rest).trim() || null
}

function PlainCodeView({ node, updateAttributes, selected, editor, getPos }: NodeViewProps): JSX.Element {
  const { tr } = useEditorEnv()
  const { language, title, width } = node.attrs as { language: string | null; title: string | null; width: number | null }
  const meta = String(node.attrs.meta ?? '')
  const wrap = metaFlag(meta, 'wrap')
  const caption = metaCaption(meta)
  const [captionOpen, setCaptionOpen] = useState(false)
  const captionRef = useRef<HTMLInputElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const preRef = useRef<HTMLPreElement>(null)
  // el menú del bloque pide la leyenda
  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    const on = (e: Event) => {
      if ((e as CustomEvent<MediaAction>).detail !== 'caption') return
      setCaptionOpen(true)
      window.setTimeout(() => captionRef.current?.focus(), 0)
    }
    el.addEventListener(MEDIA_ACTION, on)
    return () => el.removeEventListener(MEDIA_ACTION, on)
  }, [])
  const pos = typeof getPos === 'function' ? getPos() : undefined
  // se ensanchan las cajas sueltas en la página o dentro de destacados y citas
  // (que crecen con ellas); no las de listas, columnas o tablas
  let loose = typeof pos === 'number'
  if (typeof pos === 'number') {
    const $pos = editor.state.doc.resolve(pos)
    for (let d = $pos.depth; d > 0; d--) if (!WIDE_PARENTS.has($pos.node(d).type.name)) loose = false
  }
  const resizable = loose && editor.isEditable
  /** Selector de lenguaje abierto, junto a este botón */
  const [picking, setPicking] = useState<DOMRect | null>(null)
  const shown = title ?? languageName(language)
  /** Lo que hay escrito en el título mientras tiene el foco */
  const [draft, setDraft] = useState<string | null>(null)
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
      ref={rootRef}
      className={`onyx-code ${selected ? 'is-selected' : ''} ${width && loose ? 'has-width' : ''} ${wrap ? 'is-wrap' : ''}`}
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
          value={draft ?? shown}
          onFocus={() => setDraft(shown)}
          onBlur={() => setDraft(null)}
          onChange={(e) => {
            const v = e.target.value
            // mientras se escribe, el campo puede quedarse vacío (antes volvía
            // a salir el nombre del lenguaje al borrar la última letra);
            // escribir el nombre del lenguaje (o dejarlo vacío) vuelve al automático
            setDraft(v)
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
        <button
          type="button"
          className={`onyx-code-wrap btn-ghost btn-small ${wrap ? 'is-on' : ''}`}
          title={tr('code.wrap')}
          aria-pressed={wrap}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => updateAttributes({ meta: setMetaFlag(meta, 'wrap', !wrap) })}
        >
          <CornerDownLeft size={14} />
        </button>
        <CopyButton text={() => node.textContent} title={tr('code.copy')} />
      </div>
      <div className="onyx-code-body">
        <pre ref={preRef}>
          <NodeViewContent className="onyx-code-content" />
        </pre>
        {wrap ? null : <CodeScrollBar target={preRef} />}
      </div>
      {caption !== null || captionOpen ? (
        <input
          ref={captionRef}
          className="onyx-code-caption"
          contentEditable={false}
          defaultValue={caption ?? ''}
          key={caption ?? ''}
          placeholder={tr('media.captionPlaceholder')}
          readOnly={!editor.isEditable}
          onBlur={(e) => {
            const v = e.target.value.trim()
            if (v !== (caption ?? '')) updateAttributes({ meta: setMetaCaption(meta, v || null) })
            if (!v) setCaptionOpen(false)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === 'Escape') {
              e.preventDefault()
              ;(e.target as HTMLInputElement).blur()
            }
          }}
        />
      ) : null}
    </NodeViewWrapper>
  )
}

const MIN_CODE_W = 240
const CODE_SNAP = 14

/**
 * Borde de una caja de código que se arrastra para cambiar su ancho. La caja
 * crece o encoge por los dos lados a la vez (sigue centrada en la página),
 * sin pasar del ancho de la vista menos el margen de la derecha (comentarios
 * e índice); cerca del ancho normal se pega a él y doble clic la devuelve a
 * él. Con la ventana estrecha se encoge sola (el CSS limita el ancho
 * guardado) y recupera su ancho al volver a ampliarla.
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
    const pm = box?.closest('.ProseMirror') as HTMLElement | null
    if (!box || !pm) return
    const cs = getComputedStyle(pm)
    const column = pm.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
    // dentro de un destacado o una cita: lo que ocupan sus márgenes, y la caja
    // de fuera, que crece con esta mientras se arrastra
    let pads = 0
    let outer: HTMLElement | null = null
    for (let el = box.parentElement; el && el !== pm; el = el.parentElement) {
      const c = getComputedStyle(el)
      pads += parseFloat(c.paddingLeft) + parseFloat(c.paddingRight) + parseFloat(c.borderLeftWidth) + parseFloat(c.borderRightWidth)
      if (el.parentElement === pm && el !== box.parentElement) outer = el
    }
    const rest = column - pads
    // hasta el ancho de la vista menos el margen de los comentarios y el
    // índice; y más estrecha que la página, hasta un mínimo
    const max = Math.max(rest, wideMax(box) - pads)
    const min = Math.min(rest, MIN_CODE_W)
    const startX = e.clientX
    const startW = box.getBoundingClientRect().width
    const sign = side === 'right' ? 1 : -1
    let next = startW
    try {
      handle.setPointerCapture(e.pointerId)
    } catch {
      // evento sintético
    }
    box.classList.add('is-resizing')
    const hadWide = outer?.classList.contains('has-wide') ?? false
    const move = (ev: PointerEvent) => {
      const raw = Math.min(max, Math.max(min, startW + 2 * sign * (ev.clientX - startX)))
      // cerca del ancho normal se pega a él: fácil volver a dejarla así
      next = Math.round(Math.abs(raw - rest) <= CODE_SNAP ? rest : raw)
      box.classList.add('has-width')
      outer?.classList.toggle('has-wide', next > rest || hadWide)
      box.style.setProperty('--code-w', `${next}px`)
    }
    const up = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', up)
      box.classList.remove('is-resizing')
      // la clase la pone ahora la decoración (según el ancho guardado)
      if (!hadWide) outer?.classList.remove('has-wide')
      // en el ancho normal no se guarda ninguno
      if (next === rest) box.classList.remove('has-width')
      onResize(next === rest ? null : next)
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
 * Barra horizontal propia de una caja de código: fina, sobre el código, y
 * solo se ve con el ratón encima, al escribir en la caja o con ella elegida
 * (la nativa de WebKit a veces no se pintaba hasta tocar la caja). Los bordes
 * se difuminan cuando queda código oculto por ese lado.
 */
function CodeScrollBar({ target }: { target: React.RefObject<HTMLPreElement | null> }): JSX.Element {
  const track = useRef<HTMLDivElement>(null)
  const [bar, setBar] = useState<{ w: number; x: number } | null>(null)
  useEffect(() => {
    const pre = target.current
    if (!pre) return
    let frame = 0
    const update = () => {
      frame = 0
      const { scrollWidth, clientWidth, scrollLeft } = pre
      const over = scrollWidth - clientWidth
      pre.style.setProperty('--fade-l', scrollLeft > 1 ? '28px' : '0px')
      pre.style.setProperty('--fade-r', over - scrollLeft > 1 ? '28px' : '0px')
      if (over <= 1) return setBar(null)
      const w = clientWidth / scrollWidth
      setBar({ w, x: (scrollLeft / over) * (1 - w) })
    }
    const queue = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    update()
    pre.addEventListener('scroll', queue, { passive: true })
    const ro = new ResizeObserver(queue)
    ro.observe(pre)
    if (pre.firstElementChild) ro.observe(pre.firstElementChild)
    return () => {
      cancelAnimationFrame(frame)
      pre.removeEventListener('scroll', queue)
      ro.disconnect()
    }
  }, [target])
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    const pre = target.current
    const el = track.current
    if (!pre || !el || e.button !== 0 || !bar) return
    e.preventDefault()
    e.stopPropagation()
    const r = el.getBoundingClientRect()
    const thumb = e.target !== el
    // clic en la pista: salta ahí; en la barra: la arrastra
    if (!thumb) pre.scrollLeft = ((e.clientX - r.left) / r.width - bar.w / 2) * pre.scrollWidth
    const startX = e.clientX
    const startLeft = pre.scrollLeft
    const handle = e.currentTarget
    try {
      handle.setPointerCapture(e.pointerId)
    } catch {
      // evento sintético
    }
    handle.classList.add('is-dragging')
    const move = (ev: PointerEvent) => {
      pre.scrollLeft = startLeft + ((ev.clientX - startX) / r.width) * pre.scrollWidth
    }
    const up = () => {
      handle.classList.remove('is-dragging')
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', up)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', up)
  }
  return (
    <div ref={track} className={`onyx-code-hbar ${bar ? '' : 'is-none'}`} contentEditable={false} onPointerDown={drag} aria-hidden="true">
      {bar ? <div className="onyx-code-hbar-thumb" style={{ width: `${bar.w * 100}%`, left: `${bar.x * 100}%` }} /> : null}
    </div>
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
    return ReactNodeViewRenderer(safeNodeView(CalloutSwitch))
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
    const opener = currentOpener()
    const down = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as globalThis.Node)) closeOutside(e, opener, () => setOpen(false))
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
            aria-label={tr(fold === '-' ? 'tree.expand' : 'tree.collapse')}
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
    return ReactNodeViewRenderer(safeNodeView(MediaView))
  },
  // Una imagen (o audio, vídeo, PDF) sola en su línea ocupa la línea entera:
  // lo que se escriba junto a ella va a una línea nueva debajo (o encima,
  // si el cursor está delante).
  addProseMirrorPlugins() {
    const name = this.name
    return [
      // las líneas con solo un medio se marcan (centradas, sin cursor de texto)
      new Plugin({
        key: new PluginKey('onyxMediaLineClass'),
        state: {
          init: (_, state) => mediaLineDecorations(state.doc),
          apply: (tr, old) => (tr.docChanged ? mediaLineDecorations(tr.doc) : old),
        },
        props: {
          decorations(state) {
            return this.getState(state)
          },
        },
      }),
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

function mediaLineDecorations(doc: PMNode): DecorationSet {
  const decos: Decoration[] = []
  doc.descendants((node, pos) => {
    if (node.type.name !== 'paragraph') return !node.isTextblock
    if (isMediaLine(node)) decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'is-media-line' }))
    return false
  })
  return DecorationSet.create(doc, decos)
}

function MediaView({ node, selected, updateAttributes, editor, getPos }: NodeViewProps): JSX.Element {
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
  const { path, crop } = splitCrop(src)
  const { label, size } = splitAlt(node.attrs.alt as string | null)
  const rel = resolveFrom(env.notePath, path)
  const kind = (web?.kind ?? fileKind(rel ?? path)) as string
  // en un archivo suelto, lo de fuera de su carpeta llega al backend y este
  // lo rechaza (se explica por qué en lugar de un «no se pudo abrir»)
  const external = /^[a-z][\w+.-]*:/i.test(path)
  const url = env.fileUrl && !external ? env.fileUrl(rel ?? path) : assetUrl(path, env.notePath, env.fileSet)
  const vaultPath = env.fileUrl ? null : rel && env.fileSet.has(rel) ? rel : (resolveFrom('', path) ?? rel)
  return (
    <NodeViewWrapper as="span" className={`media ${selected ? 'is-selected' : ''}`}>
      <MediaBlock
        kind={(kind === 'note' ? 'file' : kind) as MediaKind}
        url={url}
        vaultPath={vaultPath}
        name={label || baseName(rel ?? path)}
        size={size}
        crop={crop}
        caption={(node.attrs.title as string | null) || null}
        selected={selected}
        editable={editor.isEditable}
        onSize={(next) => updateAttributes({ alt: joinAlt(label, next) })}
        onCrop={(next) => updateAttributes({ src: joinCrop(path, next) })}
        onCaption={(text) => updateAttributes({ title: text })}
        onOpen={vaultPath && kind === 'pdf' ? () => env.openLink(vaultPath) : undefined}
        onSelect={() => selectNodeAt(editor, getPos)}
        tr={env.tr}
      />
    </NodeViewWrapper>
  )
}

/** Elige el nodo de una vista (clic en una imagen, un PDF…). */
function selectNodeAt(editor: NodeViewProps['editor'], getPos: NodeViewProps['getPos']) {
  const pos = typeof getPos === 'function' ? getPos() : undefined
  if (typeof pos !== 'number') return
  editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos)))
  editor.view.focus()
}

/** Adjunto del formato antiguo (sin tamaño ni leyenda). */
function Media({ kind, url, name, vaultPath }: { kind: string; url: string; name: string; vaultPath: string | null }): JSX.Element {
  const env = useEditorEnv()
  return (
    <MediaBlock
      kind={(kind === 'note' ? 'file' : kind) as MediaKind}
      url={url}
      vaultPath={vaultPath}
      name={name}
      size={{}}
      crop={null}
      caption={null}
      selected={false}
      editable={false}
      onSize={() => {}}
      tr={env.tr}
    />
  )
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
    return ReactNodeViewRenderer(safeNodeView(function EmbedView({ node, selected }: NodeViewProps) {
      const env = useEditorEnv()
      const path = String(node.attrs.path ?? '')
      return (
        <NodeViewWrapper className={`embed ${selected ? 'is-selected' : ''}`}>
          <Media
            kind={fileKind(path)}
            url={env.fileUrl ? env.fileUrl(path) : assetUrl(path, env.notePath, env.fileSet)}
            name={baseName(path)}
            vaultPath={env.fileUrl ? null : path}
          />
        </NodeViewWrapper>
      )
    }))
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
    return ReactNodeViewRenderer(safeNodeView(WikilinkView))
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
        env.openLink(target, e.ctrlKey || e.metaKey)
      }}
      // clic central: en una pestaña nueva
      onMouseDown={(e: React.MouseEvent) => {
        if (e.button === 1) e.preventDefault()
      }}
      onAuxClick={(e: React.MouseEvent) => {
        if (e.button !== 1) return
        e.preventDefault()
        env.openLink(target, true)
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
    return ReactNodeViewRenderer(safeNodeView(WikiEmbedView))
  },

  addPasteRules() {
    return [nodePasteRule({ find: /!\[\[([^[\]\n]+)\]\]/g, type: this.type, getAttributes: wikiAttrs })]
  },
})

function WikiEmbedView({ node, selected, updateAttributes, editor, getPos }: NodeViewProps): JSX.Element {
  const env = useEditorEnv()
  const target = String(node.attrs.target ?? '')
  const alias = node.attrs.alias as string | null
  const [file, subpath] = splitWikiTarget(target)
  // `![[#Sección]]`: sección de la propia nota. En un archivo suelto (sin
  // proyecto) solo se resuelven medios, por su ruta junto a la nota
  const resolved = !file.trim()
    ? env.notePath
    : env.fileUrl
      ? fileKind(file) === 'note'
        ? null
        : file.trim()
      : resolveWiki(env.notePath, file, env.files)
  const size = parseSize(alias)
  let body: JSX.Element
  if (!resolved) {
    body = <span className="embed-missing">{env.tr('embed.missing', { name: target })}</span>
  } else if (/\.base$/i.test(resolved)) {
    body = <EmbeddedBase path={resolved} view={subpath.trim() || undefined} />
  } else if (fileKind(resolved) === 'note') {
    body = <Transclusion path={resolved} subpath={subpath} label={alias && !size ? alias : null} />
  } else {
    const kind = fileKind(resolved) as MediaKind
    const name = alias && !size ? alias : baseName(resolved)
    /** Recorte o leyenda: pasa a enlace Markdown (`![[…]]` no los admite) */
    const toImage = (attrs: { src?: string; title?: string | null }) => {
      const pos = typeof getPos === 'function' ? getPos() : undefined
      if (typeof pos !== 'number') return
      const rel = relativeTo(env.notePath, resolved).replaceAll('%', '%25').replaceAll(' ', '%20').replaceAll('#', '%23')
      const image = editor.schema.nodes.image.create({ src: attrs.src ?? rel, alt: joinAlt(name, size ?? {}), title: attrs.title ?? null })
      editor.view.dispatch(editor.state.tr.replaceWith(pos, pos + node.nodeSize, image))
    }
    const encoded = relativeTo(env.notePath, resolved).replaceAll('%', '%25').replaceAll(' ', '%20').replaceAll('#', '%23')
    body = (
      <MediaBlock
        kind={kind === ('note' as MediaKind) ? 'file' : kind}
        url={env.fileUrl ? env.fileUrl(resolved) : vaultFileUrl(resolved)}
        vaultPath={env.fileUrl ? null : resolved}
        name={name}
        size={size ?? {}}
        crop={null}
        caption={null}
        selected={selected}
        editable={editor.isEditable}
        onSize={(next) => {
          const text = sizeText(next)
          updateAttributes({ alias: text || (alias && !size ? alias : null) })
        }}
        onCrop={(crop) => toImage({ src: joinCrop(encoded, crop) })}
        onCaption={(text) => text && toImage({ title: text })}
        onOpen={kind === 'pdf' ? () => env.openLink(resolved) : undefined}
        onSelect={() => selectNodeAt(editor, getPos)}
        tr={env.tr}
      />
    )
  }
  return (
    <NodeViewWrapper
      as="span"
      className={`media wiki-embed ${selected ? 'is-selected' : ''}`}
      // destino al arrastrar bloques dentro de una página (blockDrag)
      data-page={resolved && /\.md$/i.test(resolved) && resolved !== env.notePath ? resolved : undefined}
    >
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
    const math = ReactNodeViewRenderer(safeNodeView(InlineMathView))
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
    const math = ReactNodeViewRenderer(safeNodeView(MathBlockView))
    return (props) => (props.node.attrs.kind === 'math' ? math(props) : staticView(props.node))
  },
})

/** Celdas alineadas según la columna (`| :-: |`): decoraciones, solo al cambiar el texto. */
function tableAlignDecorations(doc: PMNode): DecorationSet {
  const decos: Decoration[] = []
  doc.descendants((node, pos) => {
    if (node.type.name !== 'table') return !node.isTextblock
    const align = node.attrs.align as (string | null)[] | null
    if (!align?.some(Boolean)) return false
    node.forEach((row, rowOffset) => {
      row.forEach((cell, cellOffset, i) => {
        const a = align[i]
        const at = pos + 1 + rowOffset + 1 + cellOffset
        if (a) decos.push(Decoration.node(at, at + cell.nodeSize, { style: `text-align: ${a}` }))
      })
    })
    return false
  })
  return decos.length ? DecorationSet.create(doc, decos) : DecorationSet.empty
}

const tableAlignKey = new PluginKey<DecorationSet>('onyxTableAlign')

/** Tablas GFM (`| a | b |`) con la alineación de columnas conservada (y visible). */
export const OnyxTable = Table.extend({
  addAttributes() {
    return { ...this.parent?.(), align: { default: null, rendered: false } }
  },
  addProseMirrorPlugins() {
    return [
      ...(this.parent?.() ?? []),
      new Plugin<DecorationSet>({
        key: tableAlignKey,
        state: {
          init: (_, state) => tableAlignDecorations(state.doc),
          apply: (tr, prev) => (tr.docChanged ? tableAlignDecorations(tr.doc) : prev),
        },
        props: {
          decorations: (state) => tableAlignKey.getState(state),
        },
      }),
    ]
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
