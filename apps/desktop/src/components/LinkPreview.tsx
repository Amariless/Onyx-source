import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { noteName, noteSection } from '@onyx/format'
import { useEditorEnv } from '../editorEnv'
import { PageGlyph } from '../icons'
import { EmbeddedNote } from './Transclusion'

interface Target {
  path: string
  section: string
  /** El enlace: la ventanita lo sigue si la página se mueve (scroll, edición) */
  el: HTMLElement
}

const SHOW_MS = 450
const HIDE_MS = 250

/**
 * Vista previa de una página enlazada al pasar el ratón por su `[[enlace]]`
 * (como la de Obsidian): su contenido, de solo lectura, en una ventanita. Un
 * clic en el título la abre; salir de enlace y ventanita la cierra.
 */
export function LinkHoverPreview({ wrapRef }: { wrapRef: RefObject<HTMLElement | null> }) {
  const env = useEditorEnv()
  const [target, setTarget] = useState<Target | null>(null)
  const [body, setBody] = useState<string | null>(null)
  const showTimer = useRef<number | undefined>(undefined)
  const hideTimer = useRef<number | undefined>(undefined)

  // la vista se queda quieta mientras el ratón siga en el mismo enlace: los
  // `mouseover` de sus partes (icono, texto) y los re-renders del editor no la
  // vuelven a cargar (antes parpadeaba sin parar)
  const shown = useRef<string | null>(null)
  const envRef = useRef(env)
  envRef.current = env

  const hide = () => {
    shown.current = null
    setTarget(null)
  }

  useEffect(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    const keyOf = (link: HTMLElement) => `${link.dataset.preview}#${link.dataset.section ?? ''}`
    const over = (e: MouseEvent) => {
      const link = (e.target as HTMLElement).closest<HTMLElement>('.wikilink[data-preview]')
      // con un botón pulsado (seleccionando, arrastrando) no se abre
      if (!link || e.buttons !== 0) return
      window.clearTimeout(hideTimer.current)
      if (shown.current === keyOf(link)) return
      window.clearTimeout(showTimer.current)
      showTimer.current = window.setTimeout(() => {
        shown.current = keyOf(link)
        setTarget({ path: link.dataset.preview!, section: link.dataset.section ?? '', el: link })
      }, SHOW_MS)
    }
    const out = (e: MouseEvent) => {
      const link = (e.target as HTMLElement).closest('.wikilink[data-preview]')
      if (!link) return
      // de una parte del enlace a otra: sigue dentro
      if (e.relatedTarget instanceof Node && link.contains(e.relatedTarget)) return
      window.clearTimeout(showTimer.current)
      hideTimer.current = window.setTimeout(hide, HIDE_MS)
    }
    const down = () => {
      window.clearTimeout(showTimer.current)
      hide()
    }
    wrap.addEventListener('mouseover', over)
    wrap.addEventListener('mouseout', out)
    wrap.addEventListener('mousedown', down)
    return () => {
      wrap.removeEventListener('mouseover', over)
      wrap.removeEventListener('mouseout', out)
      wrap.removeEventListener('mousedown', down)
      window.clearTimeout(showTimer.current)
      window.clearTimeout(hideTimer.current)
    }
  }, [wrapRef])

  // Sigue al enlace: al hacer scroll (o moverse el renglón al editar) la
  // ventanita se recoloca; si el enlace sale de la vista o desaparece, se cierra
  const [rect, setRect] = useState<DOMRect | null>(null)
  const el = target?.el
  // antes de pintar: nunca se ve un instante en el sitio del enlace anterior
  useLayoutEffect(() => {
    if (!el) return
    let frame = 0
    const place = () => {
      frame = 0
      if (!el.isConnected) return hide()
      const r = el.getBoundingClientRect()
      if (r.bottom < 0 || r.top > window.innerHeight || (r.width === 0 && r.height === 0)) return hide()
      setRect((prev) => (prev && prev.top === r.top && prev.left === r.left && prev.bottom === r.bottom ? prev : r))
    }
    const later = () => {
      if (!frame) frame = requestAnimationFrame(place)
    }
    place()
    window.addEventListener('scroll', later, true)
    window.addEventListener('resize', later)
    // el texto alrededor cambia (se escribe encima): el enlace puede moverse
    const obs = new MutationObserver(later)
    const host = el.closest('.ProseMirror') ?? el.parentElement
    if (host) obs.observe(host, { childList: true, subtree: true, characterData: true })
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', later, true)
      window.removeEventListener('resize', later)
      obs.disconnect()
    }
  }, [el])

  const path = target?.path
  useEffect(() => {
    if (!path) return
    let alive = true
    setBody(null)
    envRef.current
      .readNote(path)
      .then((b) => alive && setBody(b))
      .catch(() => alive && setBody(''))
    return () => {
      alive = false
    }
  }, [path])

  if (!target || !rect) return null
  const md = body === null ? null : (noteSection(body, target.section) ?? body)
  const width = 420
  const below = rect.bottom + 8 + 320 < window.innerHeight
  const style = {
    left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
    ...(below ? { top: rect.bottom + 6 } : { bottom: window.innerHeight - rect.top + 6 }),
    width,
  }
  return (
    <div
      className="link-preview"
      style={style}
      onMouseEnter={() => window.clearTimeout(hideTimer.current)}
      onMouseLeave={() => {
        hideTimer.current = window.setTimeout(hide, HIDE_MS)
      }}
    >
      <button
        type="button"
        className="link-preview-title"
        onClick={() => {
          hide()
          env.query.openNote(target.path)
        }}
      >
        <PageGlyph icon={env.icons.get(target.path)} size={16} />
        {noteName(target.path)}
      </button>
      <div className="link-preview-body">
        {md === null ? <span className="q-loading" /> : md.trim() ? <EmbeddedNote md={md} path={target.path} /> : null}
      </div>
    </div>
  )
}
