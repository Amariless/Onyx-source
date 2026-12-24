import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Editor } from '@tiptap/core'
import {
  ArrowDown,
  ArrowUp,
  Captions,
  Check,
  ChevronRight,
  Code,
  Copy,
  CornerUpRight,
  Crop as CropIcon,
  FileText,
  Heading1,
  Heading2,
  Heading3,
  Link2,
  List,
  ListChecks,
  ListCollapse,
  ListOrdered,
  MessageCircle,
  MessageSquareText,
  Palette,
  Pilcrow,
  Quote,
  Repeat2,
  Scaling,
  Search,
  Trash2,
  type LucideIcon,
} from 'lucide-react'
import type { I18nKey } from '@onyx/i18n'
import { noteName } from '@onyx/format'
import { deleteBlocks, duplicateBlocks, moveBlocks, turnIntoBlocks, type BlockRef, type TurnInto } from '../blocks'
import { applyColor, ColorPalette } from '../textColor'
import { blockIdOf, ensureBlockId, isMediaLine } from '../blockLinks'
import { MEDIA_ACTION, type MediaAction } from './MediaBlock'
import { keyParts } from '../shortcuts'

export const TURN_INTO: { kind: TurnInto; icon: LucideIcon; label: I18nKey }[] = [
  { kind: 'paragraph', icon: Pilcrow, label: 'block.paragraph' },
  { kind: 'h1', icon: Heading1, label: 'slash.h1' },
  { kind: 'h2', icon: Heading2, label: 'slash.h2' },
  { kind: 'h3', icon: Heading3, label: 'slash.h3' },
  { kind: 'bullet', icon: List, label: 'slash.bullet' },
  { kind: 'ordered', icon: ListOrdered, label: 'slash.ordered' },
  { kind: 'tasks', icon: ListChecks, label: 'slash.tasks' },
  { kind: 'toggle', icon: ListCollapse, label: 'slash.toggle' },
  { kind: 'quote', icon: Quote, label: 'slash.quote' },
  { kind: 'callout', icon: MessageSquareText, label: 'slash.calloutInfo' },
  { kind: 'code', icon: Code, label: 'slash.codebox' },
]

type Tr = (key: I18nKey, vars?: Record<string, string | number>) => string
type Sub = 'turn' | 'color' | 'move'

interface Props {
  editor: Editor
  /** Bloques a los que afecta (se vuelven a leer en cada acción: el documento cambia) */
  targets: () => BlockRef[]
  /** Esquina del menú, relativa al contenedor `wrap` */
  top: number
  left: number
  wrap: HTMLElement
  notePath?: string
  pages: readonly string[]
  onMoveTo?: (blocks: BlockRef[], target: string) => void
  onComment?: (block: BlockRef) => void
  /** Cierra el menú (con `focus`, el cursor vuelve al editor) */
  onClose: (focus?: boolean) => void
  tr: Tr
}

interface Action {
  id: string
  icon: LucideIcon
  label: string
  run?: () => void
  sub?: Sub
  kbd?: string
  danger?: boolean
  group: number
}

const WIDTH = 264
const SUB_WIDTH: Record<Sub, number> = { turn: 230, color: 300, move: 280 }

/** Nombre del tipo de bloque, para la cabecera del menú. */
function kindLabel(block: BlockRef, editor: Editor, tr: Tr): string {
  const { node } = block
  const name = node.type.name
  if (isMediaLine(node)) {
    const kind = (editor.view.nodeDOM(block.pos) as HTMLElement | null)?.querySelector('.media-block')?.getAttribute('data-media')
    return kind === 'image' ? tr('slash.image') : kind === 'pdf' ? 'PDF' : tr('media.file')
  }
  if (name === 'heading') return tr(`slash.h${Math.min(3, Number(node.attrs.level) || 1)}` as I18nKey)
  if (name === 'codeBlock') return tr('slash.codebox')
  if (name === 'callout') return tr('slash.aside')
  if (name === 'blockquote') return tr('slash.quote')
  if (name === 'taskItem') return tr('slash.tasks')
  if (name === 'listItem') return tr('slash.bullet')
  if (name === 'table') return tr('slash.table')
  if (name === 'horizontalRule') return tr('slash.divider')
  return tr('block.paragraph')
}

/**
 * Menú del bloque (⋮⋮), como el de Notion: buscador de acciones arriba, el
 * tipo de bloque, las acciones por grupos con su atajo y submenús (convertir
 * en, color, mover a) que se abren al lado al pasar el ratón.
 */
export function BlockMenu({ editor, targets, top, left, wrap, notePath, pages, onMoveTo, onComment, onClose, tr }: Props) {
  const menuRef = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [sub, setSub] = useState<{ kind: Sub; top: number } | null>(null)
  const [copied, setCopied] = useState(false)
  const [pos, setPos] = useState({ top, left })

  const blocks = targets()
  const many = blocks.length > 1
  const first = blocks[0]
  const media = !many && first && isMediaLine(first.node) ? first : null
  const code = !many && first?.node.type.name === 'codeBlock' ? first : null
  const textual = !media && blocks.every((b) => b.node.isTextblock || ['listItem', 'taskItem', 'blockquote', 'callout', 'codeBlock'].includes(b.node.type.name))
  const mediaEl = (): HTMLElement | null => {
    const at = media ?? code
    if (!at) return null
    const dom = editor.view.nodeDOM(at.pos) as HTMLElement | null
    return (dom?.querySelector('.media-block, .onyx-code') as HTMLElement | null) ?? dom
  }
  const mediaKind = mediaEl()?.getAttribute('data-media') ?? null
  const linkable = !many && first ? blockIdOf(first) !== null || first.node.isTextblock || ['codeBlock', 'listItem', 'taskItem', 'callout', 'blockquote'].includes(first.node.type.name) : false

  const act = (fn: (blocks: BlockRef[]) => void) => () => {
    const sel = targets()
    onClose(true)
    if (sel.length) fn(sel)
  }
  const askMedia = (action: MediaAction) => () => {
    const el = mediaEl()
    onClose()
    el?.dispatchEvent(new CustomEvent(MEDIA_ACTION, { detail: action }))
  }
  const copyLink = () => {
    const block = targets()[0]
    if (!block || !notePath) return
    const id = ensureBlockId(editor, block)
    if (!id) return
    void navigator.clipboard?.writeText(`[[${noteName(notePath)}#^${id}]]`).catch(() => {})
    setCopied(true)
    window.setTimeout(() => onClose(true), 650)
  }

  const actions: Action[] = [
    ...(textual ? [{ id: 'turn', icon: Repeat2, label: tr('block.turnInto'), sub: 'turn' as Sub, group: 0 }] : []),
    ...(textual && !code ? [{ id: 'color', icon: Palette, label: tr('block.color'), sub: 'color' as Sub, group: 0 }] : []),
    ...(media || code ? [{ id: 'caption', icon: Captions, label: tr('media.caption'), run: askMedia('caption'), group: 1 }] : []),
    ...(media && mediaKind === 'image' ? [{ id: 'crop', icon: CropIcon, label: tr('media.crop'), run: askMedia('crop'), group: 1 }] : []),
    ...(media && mediaKind && mediaKind !== 'audio' && mediaKind !== 'file'
      ? [{ id: 'size', icon: Scaling, label: tr('media.originalSize'), run: askMedia('reset-size'), group: 1 }]
      : []),
    ...(linkable && notePath
      ? [{ id: 'link', icon: copied ? Check : Link2, label: copied ? tr('block.linkCopied') : tr('block.copyLink'), run: copyLink, group: 2 }]
      : []),
    { id: 'dup', icon: Copy, label: tr('block.duplicate'), run: act((b) => duplicateBlocks(editor, b)), kbd: 'Ctrl+D', group: 2 },
    ...(onMoveTo ? [{ id: 'move', icon: CornerUpRight, label: tr('block.moveTo'), sub: 'move' as Sub, group: 2 }] : []),
    ...(linkable && onComment
      ? [
          {
            id: 'comment',
            icon: MessageCircle,
            label: tr('block.comment'),
            run: () => {
              const block = targets()[0]
              onClose()
              if (block) onComment(block)
            },
            group: 3,
          },
        ]
      : []),
    { id: 'up', icon: ArrowUp, label: tr('block.moveUp'), run: act((b) => moveBlocks(editor, b, -1)), kbd: 'Ctrl+Shift+↑', group: 4 },
    { id: 'down', icon: ArrowDown, label: tr('block.moveDown'), run: act((b) => moveBlocks(editor, b, 1)), kbd: 'Ctrl+Shift+↓', group: 4 },
    { id: 'delete', icon: Trash2, label: tr('block.delete'), run: act((b) => deleteBlocks(editor, b)), kbd: 'Delete', danger: true, group: 5 },
  ]

  // al buscar, también los tipos a los que convertir
  const q = query.trim().toLowerCase()
  const shown: Action[] = q
    ? [
        ...actions.filter((a) => !a.sub && a.label.toLowerCase().includes(q)),
        ...(textual
          ? TURN_INTO.filter((t) => tr(t.label).toLowerCase().includes(q) || tr('block.turnInto').toLowerCase().includes(q)).map((t) => ({
              id: `turn-${t.kind}`,
              icon: t.icon,
              label: `${tr('block.turnInto')} › ${tr(t.label)}`,
              run: act((b) => turnIntoBlocks(editor, b, t.kind)),
              group: 0,
            }))
          : []),
      ]
    : actions
  useEffect(() => setActive(0), [q])

  // dentro del contenedor: si no cabe debajo, sube
  useLayoutEffect(() => {
    const el = menuRef.current
    if (!el) return
    const room = wrap.clientHeight - 8
    const t = Math.max(8, Math.min(top, room - el.offsetHeight))
    const l = Math.max(8, Math.min(left, wrap.clientWidth - WIDTH - 8))
    setPos((p) => (p.top === t && p.left === l ? p : { top: t, left: l }))
  }, [top, left, wrap, shown.length, sub])

  const openSub = (kind: Sub, row: HTMLElement) => setSub({ kind, top: row.offsetTop - 6 })
  const runAt = (i: number) => {
    const a = shown[i]
    if (!a) return
    if (a.sub) {
      const row = menuRef.current?.querySelector<HTMLElement>(`[data-action="${a.id}"]`)
      if (row) openSub(a.sub, row)
    } else a.run?.()
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setSub(null)
      setActive((i) => (shown.length ? (i + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length : 0))
    } else if (e.key === 'Enter' || (e.key === 'ArrowRight' && shown[active]?.sub)) {
      e.preventDefault()
      runAt(active)
    } else if (e.key === 'ArrowLeft' && sub) {
      e.preventDefault()
      setSub(null)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (sub) setSub(null)
      else onClose(true)
    }
  }

  // el submenú, al lado del menú (a la izquierda si no cabe a la derecha)
  const subWidth = sub ? SUB_WIDTH[sub.kind] : 0
  const subLeft = pos.left + WIDTH + 4 + subWidth > wrap.clientWidth - 8 ? pos.left - subWidth - 4 : pos.left + WIDTH + 4
  let subBody: ReactNode = null
  if (sub?.kind === 'turn') {
    subBody = (
      <>
        <div className="block-menu-label">{tr('block.turnInto')}</div>
        {TURN_INTO.map((t) => (
          <button key={t.kind} role="menuitem" className="block-menu-item" onClick={act((b) => turnIntoBlocks(editor, b, t.kind))}>
            <span className="block-menu-icon">
              <t.icon size={16} />
            </span>
            <span className="block-menu-text">{tr(t.label)}</span>
          </button>
        ))}
      </>
    )
  } else if (sub?.kind === 'color') {
    subBody = (
      <ColorPalette
        onPick={(kind, value) => {
          const sel = targets()
          const a = sel[0]
          const b = sel[sel.length - 1]
          if (a && b) applyColor(editor, a.pos, b.pos + b.node.nodeSize, kind, value)
        }}
        tr={tr}
      />
    )
  } else if (sub?.kind === 'move' && onMoveTo) {
    subBody = (
      <MoveToPicker
        pages={pages.filter((p) => p !== notePath)}
        tr={tr}
        onPick={(target) => {
          const sel = targets()
          onClose()
          onMoveTo(sel, target)
        }}
      />
    )
  }

  return (
    <>
      <div ref={menuRef} className="block-menu" style={{ top: pos.top, left: pos.left, width: WIDTH }} role="menu" onKeyDown={onKey}>
        <label className="block-menu-search">
          <Search size={14} />
          <input autoFocus value={query} placeholder={tr('block.searchActions')} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <div className="block-menu-label">{many ? tr('block.selected', { n: blocks.length }) : first ? kindLabel(first, editor, tr) : ''}</div>
        {shown.map((a, i) => (
          <div key={a.id} className="block-menu-group-wrap">
            {i > 0 && shown[i - 1].group !== a.group && !q ? <div className="block-menu-sep" /> : null}
            <button
              role="menuitem"
              data-action={a.id}
              className={`block-menu-item ${a.danger ? 'is-danger' : ''} ${i === active ? 'is-active' : ''} ${sub?.kind === a.sub && a.sub ? 'is-open' : ''}`}
              aria-haspopup={a.sub ? 'menu' : undefined}
              onMouseEnter={(e) => {
                setActive(i)
                if (a.sub) openSub(a.sub, e.currentTarget)
                else if (sub?.kind !== 'move') setSub(null)
              }}
              onClick={(e) => (a.sub ? openSub(a.sub, e.currentTarget) : a.run?.())}
            >
              <span className="block-menu-icon">
                <a.icon size={16} />
              </span>
              <span className="block-menu-text">{a.label}</span>
              {a.kbd ? <span className="block-menu-kbd">{keyParts(a.kbd, document.documentElement.lang).join('+')}</span> : null}
              {a.sub ? <ChevronRight size={15} className="block-menu-chevron" /> : null}
            </button>
          </div>
        ))}
        {shown.length === 0 ? <div className="block-menu-empty">{tr('block.noActions')}</div> : null}
      </div>
      {sub && subBody ? (
        <div
          className={`block-menu block-menu-flyout is-${sub.kind}`}
          style={{ top: Math.max(8, Math.min(pos.top + sub.top, wrap.clientHeight - 380)), left: Math.max(8, subLeft), width: subWidth }}
          role="menu"
          onKeyDown={(e) => {
            if (e.key === 'Escape' || e.key === 'ArrowLeft') {
              e.preventDefault()
              e.stopPropagation()
              setSub(null)
              menuRef.current?.querySelector('input')?.focus()
            }
          }}
        >
          {subBody}
        </div>
      ) : null}
    </>
  )
}

/** «Mover a»: buscar una página y mandar ahí los bloques. */
function MoveToPicker({ pages, onPick, tr }: { pages: readonly string[]; onPick: (path: string) => void; tr: Tr }) {
  const [query, setQuery] = useState('')
  const [sel, setSel] = useState(0)
  const hits = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = q ? pages.filter((p) => p.toLowerCase().includes(q)) : pages
    return list.slice(0, 8)
  }, [pages, query])
  useEffect(() => setSel(0), [query])
  return (
    <div className="block-menu-pick">
      <label className="block-menu-search">
        <Search size={14} />
        <input
          autoFocus
          placeholder={tr('block.moveToSearch')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              e.stopPropagation()
              setSel((i) => (hits.length ? (i + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length : 0))
            } else if (e.key === 'Enter' && hits[sel]) {
              e.preventDefault()
              e.stopPropagation()
              onPick(hits[sel])
            }
          }}
        />
      </label>
      {hits.map((p, i) => (
        <button key={p} role="menuitem" className={`block-menu-item ${i === sel ? 'is-active' : ''}`} onMouseEnter={() => setSel(i)} onClick={() => onPick(p)}>
          <span className="block-menu-icon">
            <FileText size={15} />
          </span>
          <span className="block-menu-page">
            {noteName(p)}
            {p.includes('/') ? <small>{p.slice(0, p.lastIndexOf('/'))}</small> : null}
          </span>
        </button>
      ))}
      {hits.length === 0 ? <div className="block-menu-empty">{tr('block.moveToNone')}</div> : null}
    </div>
  )
}
