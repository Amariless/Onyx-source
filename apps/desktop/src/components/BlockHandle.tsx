import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { Editor } from '@tiptap/core'
import { NodeSelection } from '@tiptap/pm/state'
import {
  ArrowDown,
  ArrowUp,
  Code,
  Copy,
  GripVertical,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListChecks,
  ListOrdered,
  MessageSquareText,
  Pilcrow,
  Plus,
  Quote,
  Trash2,
  type LucideIcon,
} from 'lucide-react'
import type { I18nKey } from '@onyx/i18n'
import { blockAt, deleteBlock, duplicateBlock, moveBlock, turnInto, type BlockRef, type TurnInto } from '../blocks'

interface Props {
  editor: Editor | null
  /** Contenedor posicionado (relative) donde se dibuja el asa. */
  wrapRef: RefObject<HTMLDivElement | null>
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

interface Hover extends BlockRef {
  top: number
  left: number
}

const TURN_INTO: { kind: TurnInto; icon: LucideIcon; label: I18nKey }[] = [
  { kind: 'paragraph', icon: Pilcrow, label: 'block.paragraph' },
  { kind: 'h1', icon: Heading1, label: 'slash.h1' },
  { kind: 'h2', icon: Heading2, label: 'slash.h2' },
  { kind: 'h3', icon: Heading3, label: 'slash.h3' },
  { kind: 'bullet', icon: List, label: 'slash.bullet' },
  { kind: 'ordered', icon: ListOrdered, label: 'slash.ordered' },
  { kind: 'tasks', icon: ListChecks, label: 'slash.tasks' },
  { kind: 'quote', icon: Quote, label: 'slash.quote' },
  { kind: 'callout', icon: MessageSquareText, label: 'slash.calloutInfo' },
  { kind: 'code', icon: Code, label: 'slash.codebox' },
]

/** Ancho del asa (+ y ⋮⋮) más el aire que la separa del texto. */
const HANDLE_OFFSET = 54

/**
 * Asa de bloque estilo Notion: aparece a la izquierda del bloque bajo el
 * ratón. ⋮⋮ se arrastra para mover el bloque o, con un clic, abre el menú
 * (convertir en, duplicar, mover, eliminar); + añade un bloque debajo y abre
 * el menú "/".
 */
export function BlockHandle({ editor, wrapRef, tr }: Props) {
  const [hover, setHover] = useState<Hover | null>(null)
  const [menu, setMenu] = useState<Hover | null>(null)
  const dragging = useRef(false)

  const locate = useCallback(
    (clientX: number, clientY: number) => {
      const wrap = wrapRef.current
      if (!editor || !wrap || !editor.isEditable) return
      const dom = editor.view.dom as HTMLElement
      const page = dom.getBoundingClientRect()
      const style = getComputedStyle(dom)
      const left = page.left + parseFloat(style.paddingLeft) + 2
      const right = page.right - parseFloat(style.paddingRight) - 2
      // el asa vive a la izquierda del texto: se sondea dentro de la columna
      const x = Math.min(Math.max(clientX, left), right)
      const hit = editor.view.posAtCoords({ left: x, top: clientY })
      if (!hit) return
      const block = blockAt(editor.state, hit.pos, hit.inside)
      if (!block) return
      const el = editor.view.nodeDOM(block.pos) as HTMLElement | null
      if (!el?.getBoundingClientRect) return
      const r = el.getBoundingClientRect()
      const w = wrap.getBoundingClientRect()
      const lineOffset = block.node.isTextblock || block.node.type.name.endsWith('Item') ? 2 : 0
      setHover({ ...block, top: r.top - w.top + lineOffset, left: r.left - w.left - HANDLE_OFFSET })
    },
    [editor, wrapRef],
  )

  useEffect(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    const onMove = (e: MouseEvent) => {
      if (dragging.current || menu) return
      if ((e.target as HTMLElement).closest('.block-handle')) return
      locate(e.clientX, e.clientY)
    }
    const onLeave = () => !menu && setHover(null)
    // al hacer scroll o escribir, la posición deja de ser válida
    const scroller = wrap.querySelector('.editor-content')
    const hide = () => {
      setHover(null)
      setMenu(null)
    }
    wrap.addEventListener('mousemove', onMove)
    wrap.addEventListener('mouseleave', onLeave)
    scroller?.addEventListener('scroll', hide)
    editor?.on('update', hide)
    return () => {
      wrap.removeEventListener('mousemove', onMove)
      wrap.removeEventListener('mouseleave', onLeave)
      scroller?.removeEventListener('scroll', hide)
      editor?.off('update', hide)
    }
  }, [wrapRef, locate, menu, editor])

  // Al soltar, ProseMirror mueve el bloque y el asa se desmonta antes de su
  // `dragend`: el fin del arrastre se escucha en la ventana para que vuelva.
  useEffect(() => {
    const end = () => {
      if (!dragging.current) return
      dragging.current = false
      setHover(null)
    }
    window.addEventListener('dragend', end, true)
    window.addEventListener('drop', end, true)
    window.addEventListener('mouseup', end, true)
    return () => {
      window.removeEventListener('dragend', end, true)
      window.removeEventListener('drop', end, true)
      window.removeEventListener('mouseup', end, true)
    }
  }, [])

  // clic fuera cierra el menú
  useEffect(() => {
    if (!menu) return
    const close = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('.block-menu, .block-handle')) setMenu(null)
    }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [menu])

  if (!editor || !hover) return null

  const current = (): BlockRef | null => {
    const node = editor.state.doc.nodeAt(hover.pos)
    return node ? { pos: hover.pos, node } : null
  }

  const onDragStart = (e: React.DragEvent) => {
    const block = current()
    if (!block) return
    dragging.current = true
    setMenu(null)
    const { view } = editor
    const sel = NodeSelection.create(view.state.doc, block.pos)
    view.dispatch(view.state.tr.setSelection(sel))
    // ProseMirror mueve el contenido al soltar dentro del editor
    ;(view as unknown as { dragging: unknown }).dragging = { slice: sel.content(), move: true, node: sel }
    e.dataTransfer.effectAllowed = 'copyMove'
    e.dataTransfer.setData('text/plain', block.node.textContent)
    const el = view.nodeDOM(block.pos) as HTMLElement | null
    if (el) e.dataTransfer.setDragImage(el, 0, 0)
  }

  const onDragEnd = () => {
    dragging.current = false
    setHover(null)
  }

  const addBelow = () => {
    const block = current()
    if (!block) return
    const end = block.pos + block.node.nodeSize
    const isItem = block.node.type.name.endsWith('Item')
    const para = { type: 'paragraph', content: [{ type: 'text', text: '/' }] }
    const content = isItem
      ? { type: block.node.type.name, ...(block.node.type.name === 'taskItem' ? { attrs: { checked: false } } : {}), content: [para] }
      : para
    // tras insertar, el cursor queda después de la "/": se abre el menú de bloques
    editor
      .chain()
      .insertContentAt(end, content)
      .setTextSelection(end + (isItem ? 3 : 2))
      .focus()
      .run()
  }

  const act = (fn: (block: BlockRef) => void) => () => {
    const block = current()
    setMenu(null)
    setHover(null)
    if (block) fn(block)
  }

  const textual = hover.node.isTextblock || ['listItem', 'taskItem', 'blockquote', 'callout', 'codeBlock'].includes(hover.node.type.name)

  return (
    <>
      <div className="block-handle" style={{ top: hover.top, left: hover.left }} contentEditable={false}>
        <button type="button" className="block-handle-btn" title={tr('block.add')} onClick={addBelow}>
          <Plus size={16} />
        </button>
        <button
          type="button"
          className="block-handle-btn block-handle-grip"
          title={tr('block.drag')}
          draggable
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onClick={() => setMenu(menu ? null : hover)}
        >
          <GripVertical size={16} />
        </button>
      </div>
      {menu ? (
        <div className="block-menu" style={{ top: menu.top + 24, left: menu.left + 24 }} role="menu">
          {textual ? (
            <>
              <div className="block-menu-label">{tr('block.turnInto')}</div>
              <div className="block-menu-grid">
                {TURN_INTO.map((t) => (
                  <button key={t.kind} role="menuitem" onClick={act((b) => turnInto(editor, b, t.kind))}>
                    <span className="block-menu-icon">
                      <t.icon size={15} />
                    </span>
                    {tr(t.label)}
                  </button>
                ))}
              </div>
              <div className="block-menu-sep" />
            </>
          ) : null}
          <button role="menuitem" onClick={act((b) => duplicateBlock(editor, b))}>
            <span className="block-menu-icon"><Copy size={15} /></span>
            {tr('block.duplicate')}
          </button>
          <button role="menuitem" onClick={act((b) => moveBlock(editor, b, -1))}>
            <span className="block-menu-icon"><ArrowUp size={15} /></span>
            {tr('block.moveUp')}
            <kbd>Ctrl+Shift+↑</kbd>
          </button>
          <button role="menuitem" onClick={act((b) => moveBlock(editor, b, 1))}>
            <span className="block-menu-icon"><ArrowDown size={15} /></span>
            {tr('block.moveDown')}
            <kbd>Ctrl+Shift+↓</kbd>
          </button>
          <button role="menuitem" className="is-danger" onClick={act((b) => deleteBlock(editor, b))}>
            <span className="block-menu-icon"><Trash2 size={15} /></span>
            {tr('block.delete')}
          </button>
        </div>
      ) : null}
    </>
  )
}
