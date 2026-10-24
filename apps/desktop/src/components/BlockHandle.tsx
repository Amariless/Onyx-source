import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { Editor } from '@tiptap/core'
import { NodeSelection } from '@tiptap/pm/state'
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Code,
  Copy,
  GripVertical,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListChecks,
  ListCollapse,
  ListOrdered,
  MessageSquareText,
  Palette,
  Pilcrow,
  Plus,
  Quote,
  Trash2,
  type LucideIcon,
} from 'lucide-react'
import type { I18nKey } from '@onyx/i18n'
import {
  BLOCK_MENU_EVENT,
  blockAt,
  BlockSelection,
  deleteBlocks,
  duplicateBlocks,
  moveBlocks,
  selectBlocks,
  selectedBlocks,
  turnIntoBlocks,
  type BlockRef,
  type TurnInto,
} from '../blocks'
import { applyColor, ColorPalette } from '../textColor'

interface Props {
  editor: Editor | null
  /** Contenedor posicionado (relative) donde se dibuja el asa. */
  wrapRef: RefObject<HTMLDivElement | null>
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

interface Hover extends BlockRef {
  top: number
  left: number
  /** Dentro de una caja (destacado, desplegable, columna): el asa va sobre su fondo */
  nested: boolean
}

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

/** Ancho del asa (+ y ⋮⋮) más el aire que la separa del texto. */
const HANDLE_OFFSET = 62
/** Los títulos llevan delante su flecha de plegado: el asa se aparta más. */
const HEADING_EXTRA = 22
/** Dentro de una caja, el asa va pegada al bloque (no hay margen libre). */
const NESTED_OFFSET = 50

/**
 * Asa de bloque estilo Notion: aparece a la izquierda del bloque bajo el
 * ratón. ⋮⋮ se arrastra para mover el bloque (o los bloques seleccionados)
 * o, con un clic, lo selecciona y abre el menú (convertir en, color,
 * duplicar, mover, eliminar); Mayús+clic amplía la selección. + añade un
 * bloque debajo y abre el menú "/". Arrastrar desde el margen de la página
 * selecciona varios bloques con un recuadro.
 */
export function BlockHandle({ editor, wrapRef, tr }: Props) {
  const [hover, setHover] = useState<Hover | null>(null)
  const [menu, setMenu] = useState<Hover | null>(null)
  const [colors, setColors] = useState(false)
  /** Recuadro de selección (coordenadas dentro del contenedor) */
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const dragging = useRef(false)

  /** Posición del asa para un bloque (relativa al contenedor). */
  const place = useCallback(
    (block: BlockRef): Hover | null => {
      const wrap = wrapRef.current
      if (!editor || !wrap) return null
      const el = editor.view.nodeDOM(block.pos) as HTMLElement | null
      if (!el?.getBoundingClientRect) return null
      const r = el.getBoundingClientRect()
      const w = wrap.getBoundingClientRect()
      const name = block.node.type.name
      const lineOffset = block.node.isTextblock || name.endsWith('Item') ? 2 : 0
      const depth = editor.state.doc.resolve(block.pos).depth
      const nested = depth > 0 && !name.endsWith('Item')
      const extra = name === 'heading' && depth === 0 ? HEADING_EXTRA : 0
      const offset = nested ? NESTED_OFFSET : HANDLE_OFFSET + extra
      return { ...block, top: r.top - w.top + lineOffset, left: r.left - w.left - offset, nested }
    },
    [editor, wrapRef],
  )

  const locate = useCallback(
    (clientX: number, clientY: number) => {
      if (!editor || !editor.isEditable) return
      const dom = editor.view.dom as HTMLElement
      const page = dom.getBoundingClientRect()
      const style = getComputedStyle(dom)
      const left = page.left + parseFloat(style.paddingLeft) + 2
      const right = page.right - parseFloat(style.paddingRight) - 2
      // el asa vive a la izquierda del texto: desde el margen se sondea el
      // borde de la columna (el bloque de primer nivel); dentro de la columna,
      // donde está el ratón (los bloques de dentro de una caja)
      const x = Math.min(Math.max(clientX, left), right)
      const hit = editor.view.posAtCoords({ left: x, top: clientY })
      if (!hit) return
      const block = blockAt(editor.state, hit.pos, hit.inside, clientX >= left)
      const at = block ? place(block) : null
      if (at) setHover(at)
    },
    [editor, place],
  )

  useEffect(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    const onMove = (e: MouseEvent) => {
      if (dragging.current || menu || marquee) return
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
  }, [wrapRef, locate, menu, editor, marquee])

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
    window.addEventListener('pointerdown', close, true)
    return () => window.removeEventListener('pointerdown', close, true)
  }, [menu])
  useEffect(() => setColors(false), [menu])

  /** Abre el menú sobre los bloques seleccionados (o el del cursor). */
  const openMenuAt = useCallback(
    (block: BlockRef) => {
      const at = place(block)
      if (!at) return
      setHover(at)
      setMenu(at)
    },
    [place],
  )

  // Ctrl+/ (desde el teclado del editor)
  useEffect(() => {
    if (!editor) return
    const dom = editor.view.dom
    const onMenu = () => {
      const blocks = selectedBlocks(editor.state)
      if (blocks.length === 0) return
      if (!(editor.state.selection instanceof BlockSelection)) selectBlocks(editor, blocks[0].pos)
      openMenuAt(blocks[0])
    }
    dom.addEventListener(BLOCK_MENU_EVENT, onMenu)
    return () => dom.removeEventListener(BLOCK_MENU_EVENT, onMenu)
  }, [editor, openMenuAt])

  // Recuadro de selección: arrastrar desde el margen (fuera del texto)
  useEffect(() => {
    const wrap = wrapRef.current
    if (!wrap || !editor) return
    const onDown = (e: MouseEvent) => {
      if (e.button !== 0 || !editor.isEditable) return
      const target = e.target as HTMLElement
      const dom = editor.view.dom as HTMLElement
      const page = dom.getBoundingClientRect()
      // solo en el fondo de la página: el margen del editor, nunca el texto ni un control
      if (dom.contains(target)) {
        const style = getComputedStyle(dom)
        const inColumn = e.clientX >= page.left + parseFloat(style.paddingLeft) && e.clientX <= page.right - parseFloat(style.paddingRight)
        if (target !== dom || inColumn) return
      } else if (target.closest('button, input, textarea, a, .page-header, .linked-refs, .block-menu, .slash-menu, .block-handle')) {
        return
      }
      if (e.clientY < page.top || e.clientY > page.bottom) return
      e.preventDefault()
      const origin = wrap.getBoundingClientRect()
      const sx = e.clientX
      const sy = e.clientY
      let active = false
      const move = (ev: MouseEvent) => {
        if (!active && Math.abs(ev.clientY - sy) + Math.abs(ev.clientX - sx) < 6) return
        if (!active) {
          active = true
          setHover(null)
          setMenu(null)
        }
        ev.preventDefault()
        const top = Math.min(sy, ev.clientY)
        const bottom = Math.max(sy, ev.clientY)
        setMarquee({
          x: Math.min(sx, ev.clientX) - origin.left,
          y: top - origin.top,
          w: Math.abs(ev.clientX - sx),
          h: bottom - top,
        })
        // bloques de primer nivel que toca el recuadro
        const hit: number[] = []
        editor.state.doc.forEach((_node, pos) => {
          const el = editor.view.nodeDOM(pos) as HTMLElement | null
          const r = el?.getBoundingClientRect?.()
          if (r && r.bottom > top && r.top < bottom) hit.push(pos)
        })
        if (hit.length) selectBlocks(editor, hit[0], hit[hit.length - 1])
      }
      const up = () => {
        window.removeEventListener('mousemove', move)
        window.removeEventListener('mouseup', up)
        setMarquee(null)
        if (active) editor.view.focus()
      }
      window.addEventListener('mousemove', move)
      window.addEventListener('mouseup', up)
    }
    wrap.addEventListener('mousedown', onDown)
    return () => wrap.removeEventListener('mousedown', onDown)
  }, [editor, wrapRef])

  const marqueeBox = marquee ? (
    <div className="block-marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} />
  ) : null

  if (!editor || !hover) return marqueeBox

  const current = (): BlockRef | null => {
    const node = editor.state.doc.nodeAt(hover.pos)
    return node ? { pos: hover.pos, node } : null
  }

  /** Bloques a los que afecta el asa: la selección si los incluye, o el del asa. */
  const targets = (): BlockRef[] => {
    const sel = editor.state.selection
    if (sel instanceof BlockSelection && sel.blocks().some((b) => b.pos === hover.pos)) return sel.blocks()
    const block = current()
    return block ? [block] : []
  }

  const onDragStart = (e: React.DragEvent) => {
    const blocks = targets()
    if (blocks.length === 0) return
    dragging.current = true
    setMenu(null)
    const { view } = editor
    const sel =
      blocks.length > 1
        ? BlockSelection.create(view.state.doc, blocks[0].pos, blocks[blocks.length - 1].pos)!
        : NodeSelection.create(view.state.doc, blocks[0].pos)
    view.dispatch(view.state.tr.setSelection(sel))
    // ProseMirror mueve el contenido al soltar dentro del editor
    ;(view as unknown as { dragging: unknown }).dragging = { slice: sel.content(), move: true, node: blocks.length > 1 ? undefined : sel }
    e.dataTransfer.effectAllowed = 'copyMove'
    e.dataTransfer.setData('text/plain', blocks.map((b) => b.node.textContent).join('\n'))
    const el = view.nodeDOM(blocks[0].pos) as HTMLElement | null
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

  /** Clic en ⋮⋮: selecciona el bloque (Mayús amplía) y abre o cierra el menú. */
  const onGripClick = (e: React.MouseEvent) => {
    const sel = editor.state.selection
    if (e.shiftKey && sel instanceof BlockSelection && selectBlocks(editor, sel.anchorBlock, hover.pos)) {
      setMenu(null)
      return
    }
    if (!(sel instanceof BlockSelection && sel.blocks().some((b) => b.pos === hover.pos))) selectBlocks(editor, hover.pos)
    setMenu(menu ? null : hover)
  }

  const act = (fn: (blocks: BlockRef[]) => void) => () => {
    const blocks = targets()
    setMenu(null)
    setHover(null)
    if (blocks.length) fn(blocks)
  }

  const blocks = targets()
  const textual = blocks.every(
    (b) => b.node.isTextblock || ['listItem', 'taskItem', 'blockquote', 'callout', 'codeBlock'].includes(b.node.type.name),
  )
  const many = blocks.length > 1

  return (
    <>
      {marqueeBox}
      <div className={`block-handle ${hover.nested ? 'is-nested' : ''}`} style={{ top: hover.top, left: hover.left }} contentEditable={false}>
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
          onClick={onGripClick}
        >
          <GripVertical size={16} />
        </button>
      </div>
      {menu ? (
        <div className="block-menu" style={{ top: menu.top + 24, left: menu.left + 24 }} role="menu">
          {many ? <div className="block-menu-label">{tr('block.selected', { n: blocks.length })}</div> : null}
          {textual ? (
            <>
              <div className="block-menu-label">
                {tr('block.turnInto')}
                <kbd>Ctrl+/</kbd>
              </div>
              <div className="block-menu-grid">
                {TURN_INTO.map((t) => (
                  <button key={t.kind} role="menuitem" onClick={act((b) => turnIntoBlocks(editor, b, t.kind))}>
                    <span className="block-menu-icon">
                      <t.icon size={15} />
                    </span>
                    {tr(t.label)}
                  </button>
                ))}
              </div>
              <div className="block-menu-sep" />
              <button role="menuitem" aria-expanded={colors} onClick={() => setColors((c) => !c)}>
                <span className="block-menu-icon">
                  <Palette size={15} />
                </span>
                {tr('block.color')}
                <ChevronRight size={14} className={`block-menu-chevron ${colors ? 'is-open' : ''}`} />
              </button>
              {colors ? (
                <ColorPalette
                  onPick={(kind, name) => {
                    const sel = targets()
                    const first = sel[0]
                    const last = sel[sel.length - 1]
                    applyColor(editor, first.pos, last.pos + last.node.nodeSize, kind, name)
                  }}
                  tr={tr}
                />
              ) : null}
              <div className="block-menu-sep" />
            </>
          ) : null}
          <button role="menuitem" onClick={act((b) => duplicateBlocks(editor, b))}>
            <span className="block-menu-icon">
              <Copy size={15} />
            </span>
            {tr('block.duplicate')}
            <kbd>Ctrl+D</kbd>
          </button>
          <button role="menuitem" onClick={act((b) => moveBlocks(editor, b, -1))}>
            <span className="block-menu-icon">
              <ArrowUp size={15} />
            </span>
            {tr('block.moveUp')}
            <kbd>Ctrl+Shift+↑</kbd>
          </button>
          <button role="menuitem" onClick={act((b) => moveBlocks(editor, b, 1))}>
            <span className="block-menu-icon">
              <ArrowDown size={15} />
            </span>
            {tr('block.moveDown')}
            <kbd>Ctrl+Shift+↓</kbd>
          </button>
          <button role="menuitem" className="is-danger" onClick={act((b) => deleteBlocks(editor, b))}>
            <span className="block-menu-icon">
              <Trash2 size={15} />
            </span>
            {tr('block.delete')}
            <kbd>Supr</kbd>
          </button>
        </div>
      ) : null}
    </>
  )
}
