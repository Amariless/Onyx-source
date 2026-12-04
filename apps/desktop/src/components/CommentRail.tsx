import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { MessageCircle, Trash2 } from 'lucide-react'
import type { I18nKey } from '@onyx/i18n'
import { addComment, commentThreads, removeComment, type CommentThread } from '../blockLinks'
import { blockBox, blockRight } from '../pageLayout'

interface Props {
  editor: Editor
  /** Bloque al que se le va a añadir un comentario (desde el asa o el menú ⋮⋮) */
  compose: number | null
  onComposeDone: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

interface Spot {
  pos: number
  top: number
  left: number
}

/**
 * Comentarios en el margen derecho, como en Notion: junto a cada bloque con
 * comentarios sale una burbuja con cuántos tiene; un clic los muestra, deja
 * borrarlos y añadir otro. En el archivo son `%%texto%%` de Obsidian (las
 * cajas de código, `comment="…"` en su línea de apertura).
 */
export function CommentRail({ editor, compose, onComposeDone, tr }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const [threads, setThreads] = useState<CommentThread[]>(() => commentThreads(editor.state.doc))
  const [spots, setSpots] = useState<Spot[]>([])
  /** Bloque con los comentarios abiertos */
  const [open, setOpen] = useState<number | null>(null)

  useEffect(() => {
    const read = () => setThreads(commentThreads(editor.state.doc))
    editor.on('update', read)
    return () => {
      editor.off('update', read)
    }
  }, [editor])

  useEffect(() => {
    if (compose === null) return
    setOpen(compose)
    onComposeDone()
  }, [compose, onComposeDone])

  /** Burbuja (o hueco para escribir) de cada bloque, relativa al contenedor */
  const measure = useCallback(() => {
    const box = root.current?.parentElement
    if (!box) return
    const origin = box.getBoundingClientRect()
    const wanted = new Set(threads.map((t) => t.block.pos))
    if (open !== null) wanted.add(open)
    const out: Spot[] = []
    for (const pos of wanted) {
      const node = editor.state.doc.nodeAt(pos)
      const el = node ? blockBox(editor.view, pos) : null
      const r = el?.getBoundingClientRect()
      if (!node || !r || r.height === 0) continue
      const line = node.isTextblock || node.type.name.endsWith('Item') ? 0 : 2
      const left = blockRight(editor.view, pos) - origin.left + 10
      // sin margen a la derecha (móvil): dentro de la pantalla, algo por encima de la línea
      const max = origin.width - 44
      out.push({ pos, top: r.top - origin.top + (left > max ? line - 14 : line), left: Math.min(left, max) })
    }
    setSpots(out)
  }, [editor, threads, open])

  useLayoutEffect(() => {
    measure()
    const box = root.current?.parentElement
    if (!box) return
    const ro = new ResizeObserver(() => measure())
    ro.observe(box)
    ro.observe(editor.view.dom)
    // las cajas ensanchadas se salen de la columna sin cambiar su tamaño:
    // se vigila también cada bloque con comentarios
    for (const t of threads) {
      const el = blockBox(editor.view, t.block.pos)
      if (el) ro.observe(el)
    }
    window.addEventListener('resize', measure)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [measure, editor, threads])

  // clic fuera o Esc cierra
  useEffect(() => {
    if (open === null) return
    const down = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest?.('.comment-pop, .comment-rail-btn, .block-comment-btn')) setOpen(null)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(null)
        editor.commands.focus()
      }
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('keydown', key)
    }
  }, [open, editor])

  const threadAt = (pos: number) => threads.find((t) => t.block.pos === pos)
  const openSpot = open !== null ? spots.find((s) => s.pos === open) : undefined
  const openThread = open !== null ? threadAt(open) : undefined

  return (
    <div ref={root} className="comment-rail" contentEditable={false}>
      {spots.map((s) => {
        const t = threadAt(s.pos)
        if (!t) return null
        return (
          <button
            key={s.pos}
            type="button"
            className={`comment-rail-btn ${open === s.pos ? 'is-open' : ''}`}
            style={{ top: s.top, left: s.left }}
            title={tr('comment.show', { n: t.comments.length })}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setOpen(open === s.pos ? null : s.pos)}
          >
            <MessageCircle size={14} />
            <span>{t.comments.length}</span>
          </button>
        )
      })}
      {open !== null && openSpot ? (
        <CommentPop
          key={open}
          top={openSpot.top + 30}
          right={openSpot.left + 30}
          thread={openThread}
          tr={tr}
          onAdd={(text) => {
            const node = editor.state.doc.nodeAt(open)
            if (node) addComment(editor, { pos: open, node }, text)
          }}
          onRemove={(i) => {
            const t = commentThreads(editor.state.doc).find((x) => x.block.pos === open)
            if (t?.comments[i]) removeComment(editor, t.block, t.comments[i])
            if (t && t.comments.length <= 1) setOpen(null)
          }}
        />
      ) : null}
    </div>
  )
}

function CommentPop({
  top,
  right,
  thread,
  onAdd,
  onRemove,
  tr,
}: {
  top: number
  right: number
  thread: CommentThread | undefined
  onAdd: (text: string) => void
  onRemove: (index: number) => void
  tr: Props['tr']
}) {
  const [text, setText] = useState('')
  const save = () => {
    if (!text.trim()) return
    onAdd(text)
    setText('')
  }
  return (
    <div className="comment-pop" style={{ top, left: Math.max(8, right - 300) }} role="dialog" aria-label={tr('block.comment')}>
      {thread?.comments.map((c, i) => (
        <div key={`${c.at}-${i}`} className="comment-item">
          <MessageCircle size={13} className="comment-item-icon" />
          <p>{c.text}</p>
          <button type="button" className="comment-item-del" title={tr('comment.delete')} onClick={() => onRemove(i)}>
            <Trash2 size={13} />
          </button>
        </div>
      ))}
      <textarea
        autoFocus
        className="comment-input"
        rows={2}
        value={text}
        placeholder={thread ? tr('comment.reply') : tr('block.commentPlaceholder')}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            save()
          }
        }}
      />
      <div className="comment-pop-foot">
        <span>{tr('comment.hint')}</span>
        <button type="button" className="btn-primary btn-small" disabled={!text.trim()} onClick={save}>
          {tr('block.commentSave')}
        </button>
      </div>
    </div>
  )
}
