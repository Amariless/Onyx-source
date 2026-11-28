import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { Editor } from '@tiptap/core'
import { NodeSelection } from '@tiptap/pm/state'
import { GripVertical, MessageCirclePlus, Plus } from 'lucide-react'
import type { I18nKey } from '@onyx/i18n'
import { BLOCK_MENU_EVENT, blockAt, BlockSelection, selectBlocks, selectedBlocks, type BlockRef } from '../blocks'
import { commentThreads } from '../blockLinks'
import { blockDrag, blockDropTarget } from '../blockDrag'
import { blockBox, blockRight } from '../pageLayout'
import { BlockMenu } from './BlockMenu'

interface Props {
  editor: Editor | null
  /** Contenedor posicionado (relative) donde se dibuja el asa. */
  wrapRef: RefObject<HTMLDivElement | null>
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
  /** Nota abierta (para el enlace a un bloque) */
  notePath?: string
  /** Páginas del proyecto (destinos de «Mover a») */
  pages?: readonly string[]
  /** Mueve los bloques al final de otra página */
  onMoveTo?: (blocks: BlockRef[], target: string) => void
  /** Abre los comentarios del bloque para escribir uno */
  onComment?: (block: BlockRef) => void
}

interface Hover extends BlockRef {
  top: number
  left: number
  /** Donde va el botón de comentar (a la derecha del bloque) */
  right: number
  /** Dentro de una caja (destacado, desplegable, columna): el asa va sobre su fondo */
  nested: boolean
  /** El ratón está en la mitad derecha: se ofrece comentar en vez del asa */
  side: 'left' | 'right'
}

export { TURN_INTO } from './BlockMenu'

/** Cajas con bloques dentro: sus hijos tienen asa propia. */
const CONTAINERS = new Set(['callout', 'blockquote'])

/** Ancho del asa (+ y ⋮⋮) más el aire que la separa del texto. */
const HANDLE_OFFSET = 62
/** Los títulos llevan delante su flecha de plegado: el asa se aparta más. */
const HEADING_EXTRA = 22
/** Dentro de una caja, el asa va pegada al bloque (no hay margen libre). */
const NESTED_OFFSET = 50

/**
 * Asa de bloque estilo Notion: con el ratón en la mitad izquierda de un
 * bloque aparece a su izquierda. ⋮⋮ se arrastra para mover el bloque (o los
 * bloques seleccionados) o, con un clic, lo selecciona y abre su menú;
 * Mayús+clic amplía la selección. + añade un bloque debajo y abre el menú
 * "/". Con el ratón en la mitad derecha sale, a la derecha del bloque, el
 * botón de comentarlo. Arrastrar desde el margen de la página selecciona
 * varios bloques con un recuadro.
 */
export function BlockHandle({ editor, wrapRef, tr, notePath, pages = [], onMoveTo, onComment }: Props) {
  const [hover, setHover] = useState<Hover | null>(null)
  const [menu, setMenu] = useState<Hover | null>(null)
  /** Recuadro de selección (coordenadas dentro del contenedor) */
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const dragging = useRef(false)

  /** Posición del asa para un bloque (relativa al contenedor). */
  const place = useCallback(
    (block: BlockRef, side: Hover['side'] = 'left'): Hover | null => {
      const wrap = wrapRef.current
      if (!editor || !wrap) return null
      // la caja que se ve: la de código (ensanchada o no) o el medio de una
      // línea con solo un medio (no la línea vacía de encima)
      const el = blockBox(editor.view, block.pos)
      if (!el) return null
      const r = el.getBoundingClientRect()
      const w = wrap.getBoundingClientRect()
      const name = block.node.type.name
      const lineOffset = block.node.isTextblock || name.endsWith('Item') ? 2 : 0
      const depth = editor.state.doc.resolve(block.pos).depth
      const nested = depth > 0 && !name.endsWith('Item')
      const extra = name === 'heading' && depth === 0 ? HEADING_EXTRA : 0
      const offset = nested ? NESTED_OFFSET : HANDLE_OFFSET + extra
      const right = blockRight(editor.view, block.pos) - w.left + 10
      return { ...block, top: r.top - w.top + lineOffset, left: r.left - w.left - offset, right, nested, side }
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
      const inside = clientX >= left
      let block = blockAt(editor.state, hit.pos, hit.inside, inside)
      // dentro de una caja (también en su margen izquierdo) mandan sus hijos:
      // se vuelve a sondear a la altura del ratón, ya dentro del texto de la caja
      for (let i = 0; inside && block && CONTAINERS.has(block.node.type.name) && i < 4; i++) {
        const el = editor.view.nodeDOM(block.pos) as HTMLElement | null
        const content = (el?.querySelector('[data-node-view-content]') as HTMLElement | null) ?? el
        if (!content) break
        const box = content.getBoundingClientRect()
        if (clientY < box.top || clientY > box.bottom) break
        const probe = editor.view.posAtCoords({ left: Math.max(x, box.left + parseFloat(getComputedStyle(content).paddingLeft) + 6), top: clientY })
        const inner = probe ? blockAt(editor.state, probe.pos, probe.inside, true) : null
        if (!inner || inner.pos === block.pos) break
        block = inner
      }
      // mitad izquierda: el asa; mitad derecha: comentar
      const side = clientX > (left + right) / 2 ? 'right' : 'left'
      const at = block ? place(block, side) : null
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

  // Mientras se ensancha o estrecha el bloque (caja de código, imagen), el
  // asa y el botón de comentar lo siguen: no hay ratón que los recoloque
  const hoverPos = hover?.pos
  const hoverSide = hover?.side
  useEffect(() => {
    if (!editor || hoverPos === undefined || !hoverSide) return
    const el = blockBox(editor.view, hoverPos)
    if (!el) return
    let frame = 0
    const follow = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const node = editor.state.doc.nodeAt(hoverPos)
        const at = node ? place({ pos: hoverPos, node }, hoverSide) : null
        if (!at) return
        setHover((h) => (h && h.pos === hoverPos ? at : h))
        setMenu((m) => (m && m.pos === hoverPos ? at : m))
      })
    }
    const ro = new ResizeObserver(follow)
    ro.observe(el)
    return () => {
      ro.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [editor, hoverPos, hoverSide, place])

  // Al soltar, ProseMirror mueve el bloque y el asa se desmonta antes de su
  // `dragend`: el fin del arrastre se escucha en la ventana para que vuelva.
  useEffect(() => {
    const end = () => {
      // después de que la página de destino (barra lateral) atienda el soltar
      if (blockDrag.current) setTimeout(() => (blockDrag.current = null))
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

  // Soltar bloques sobre un enlace a una página o una página incrustada: pasan
  // al final de esa página (en vez de colocarse junto al enlace)
  useEffect(() => {
    const wrap = wrapRef.current
    if (!wrap || !editor) return
    let lit: HTMLElement | null = null
    const light = (el: HTMLElement | null) => {
      if (lit === el) return
      lit?.classList.remove('is-block-drop')
      lit = el
      lit?.classList.add('is-block-drop')
    }
    const over = (e: DragEvent) => {
      const t = blockDropTarget(e.target)
      light(t?.el ?? null)
      if (!t) return
      e.preventDefault()
      e.stopPropagation()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
    }
    const leave = (e: DragEvent) => {
      if (lit && !lit.contains(e.relatedTarget as Node | null)) light(null)
    }
    const drop = (e: DragEvent) => {
      const t = blockDropTarget(e.target)
      light(null)
      if (!t) return
      e.preventDefault()
      e.stopPropagation()
      ;(editor.view as unknown as { dragging: unknown }).dragging = null
      blockDrag.current?.moveTo(t.path)
    }
    const done = () => light(null)
    wrap.addEventListener('dragover', over, true)
    wrap.addEventListener('dragleave', leave, true)
    wrap.addEventListener('drop', drop, true)
    window.addEventListener('dragend', done, true)
    return () => {
      wrap.removeEventListener('dragover', over, true)
      wrap.removeEventListener('dragleave', leave, true)
      wrap.removeEventListener('drop', drop, true)
      window.removeEventListener('dragend', done, true)
    }
  }, [editor, wrapRef])

  // clic fuera cierra el menú
  useEffect(() => {
    if (!menu) return
    const close = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('.block-menu, .block-handle')) setMenu(null)
    }
    window.addEventListener('pointerdown', close, true)
    return () => window.removeEventListener('pointerdown', close, true)
  }, [menu])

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
      const up = (ev: MouseEvent) => {
        window.removeEventListener('mousemove', move)
        window.removeEventListener('mouseup', up)
        setMarquee(null)
        if (active) {
          editor.view.focus()
          return
        }
        // un clic suelto en el margen quita la selección: el cursor va a la
        // línea de esa altura (al principio o al final, según el lado)
        const style = getComputedStyle(dom)
        const left = page.left + parseFloat(style.paddingLeft) + 2
        const right = page.right - parseFloat(style.paddingRight) - 2
        const hit = editor.view.posAtCoords({ left: Math.min(Math.max(ev.clientX, left), right), top: ev.clientY })
        if (!hit) return
        const $pos = editor.state.doc.resolve(hit.pos)
        const at = $pos.parent.inlineContent ? (ev.clientX < left ? $pos.start() : ev.clientX > right ? $pos.end() : hit.pos) : hit.pos
        editor.chain().setTextSelection(at).focus().run()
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
    // también se pueden soltar dentro de otra página (barra lateral, enlaces)
    if (notePath && onMoveTo) {
      blockDrag.current = {
        from: notePath,
        inside: (el) => blocks.some((b) => (view.nodeDOM(b.pos) as Node | null)?.contains(el)),
        moveTo: (target) => {
          ;(view as unknown as { dragging: unknown }).dragging = null
          onMoveTo(blocks, target)
        },
      }
    }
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

  const closeMenu = (focus?: boolean) => {
    setMenu(null)
    setHover(null)
    if (focus) editor.commands.focus()
  }

  const hasComments = hover.side === 'right' && commentThreads(editor.state.doc).some((t) => t.block.pos === hover.pos)

  return (
    <>
      {marqueeBox}
      {hover.side === 'left' || menu ? (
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
      ) : onComment && !hasComments ? (
        <button
          type="button"
          className="block-comment-btn"
          style={{ top: hover.top, left: hover.right }}
          title={tr('block.comment')}
          contentEditable={false}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            const block = current()
            setHover(null)
            if (block) onComment(block)
          }}
        >
          <MessageCirclePlus size={15} />
        </button>
      ) : null}
      {menu && wrapRef.current ? (
        <BlockMenu
          editor={editor}
          targets={targets}
          top={menu.top + 26}
          left={menu.left + 24}
          wrap={wrapRef.current}
          notePath={notePath}
          pages={pages}
          onMoveTo={onMoveTo}
          onComment={onComment}
          onClose={closeMenu}
          tr={tr}
        />
      ) : null}
    </>
  )
}
