import { scrollBehavior } from '../appearance'
import { useEffect, useState } from 'react'
import type { Editor } from '@tiptap/core'
import type { I18nKey } from '@onyx/i18n'

interface Heading {
  pos: number
  level: number
  text: string
}

/**
 * Índice flotante a la derecha (como Notion): una rayita por título; al
 * pasar el ratón se despliega con sus nombres y un clic lleva a la sección.
 * Solo aparece con dos títulos o más y si hay sitio en el margen.
 */
export function PageOutline({ editor, tr }: { editor: Editor; tr: (key: I18nKey) => string }) {
  const [items, setItems] = useState<Heading[]>([])
  const [active, setActive] = useState<number | null>(null)

  useEffect(() => {
    const read = () => {
      const out: Heading[] = []
      editor.state.doc.forEach((node, pos) => {
        if (node.type.name === 'heading' && node.textContent.trim()) {
          out.push({ pos, level: node.attrs.level as number, text: node.textContent })
        }
      })
      setItems((prev) =>
        prev.length === out.length && prev.every((h, i) => h.pos === out[i].pos && h.text === out[i].text && h.level === out[i].level)
          ? prev
          : out,
      )
    }
    read()
    editor.on('update', read)
    editor.on('create', read)
    return () => {
      editor.off('update', read)
      editor.off('create', read)
    }
  }, [editor])

  // la sección visible: el último título que ya pasó por arriba
  useEffect(() => {
    const scroller = (editor.view.dom as HTMLElement).closest('.editor-content')
    if (!scroller || items.length < 2) return
    // una lectura por fotograma: medir en cada evento de scroll lo traba
    let frame = 0
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure)
    }
    // los títulos van en orden de arriba abajo: búsqueda binaria (con miles de
    // títulos, medirlos todos en cada fotograma trababa el desplazamiento)
    const measure = () => {
      frame = 0
      const top = scroller.getBoundingClientRect().top + 80
      let current = 0
      let lo = 0
      let hi = items.length - 1
      while (lo <= hi) {
        const mid = (lo + hi) >> 1
        const el = editor.view.nodeDOM(items[mid].pos) as HTMLElement | null
        if (el?.getBoundingClientRect && el.getBoundingClientRect().top <= top) {
          current = mid
          lo = mid + 1
        } else hi = mid - 1
      }
      setActive(items[current].pos)
    }
    measure()
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      scroller.removeEventListener('scroll', onScroll)
    }
  }, [editor, items])

  if (items.length < 2) return null
  const minLevel = Math.min(...items.map((h) => h.level))
  const go = (h: Heading) => {
    const el = editor.view.nodeDOM(h.pos) as HTMLElement | null
    el?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' })
    editor.chain().setTextSelection(h.pos + 1 + h.text.length).run()
  }
  return (
    <nav className="page-outline" aria-label={tr('outline.title')}>
      <div className="page-outline-bars" aria-hidden="true">
        {items.map((h) => (
          <span key={h.pos} className={`page-outline-bar ${active === h.pos ? 'is-active' : ''}`} style={{ width: 16 - (h.level - minLevel) * 4 }} />
        ))}
      </div>
      <div className="page-outline-panel">
        {items.map((h) => (
          <button
            key={h.pos}
            type="button"
            className={`page-outline-item ${active === h.pos ? 'is-active' : ''}`}
            style={{ paddingLeft: 10 + (h.level - minLevel) * 12 }}
            onClick={() => go(h)}
          >
            {h.text}
          </button>
        ))}
      </div>
    </nav>
  )
}
