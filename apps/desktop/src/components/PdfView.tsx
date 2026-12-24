import { scrollBehavior } from '../appearance'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Loader2, Maximize2, Minus, Moon, Plus, Sun } from 'lucide-react'
import type { I18nKey } from '@onyx/i18n'
import type { PDFDocumentProxy } from 'pdfjs-dist'

/**
 * Visor de PDF propio (pdf.js): el webview de cada sistema los trata distinto
 * (en Linux y Android no se ven en un iframe), así se ven igual en todos.
 * Las páginas se dibujan al acercarse a la vista.
 */
// La build «legacy» trae lo que falta en webviews no tan nuevos (WebKitGTK
// antiguo, Android sin actualizar): la normal exige Promise.withResolvers…
let pdfjs: Promise<typeof import('pdfjs-dist/legacy/build/pdf.mjs')> | null = null
function loadPdfjs() {
  pdfjs ??= Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')]).then(([lib, worker]) => {
    lib.GlobalWorkerOptions.workerSrc = worker.default
    return lib
  })
  return pdfjs
}

interface Props {
  url: string
  /** Dentro de una nota: alto limitado y con su propio scroll */
  compact?: boolean
  /** Alto propio del área de páginas (en una nota; se cambia arrastrando el borde) */
  height?: number
  /** Elegido (o abierto como página): ←/→ y Re Pág/Av Pág pasan de página */
  active?: boolean
  /** Botón para abrirlo como una página (solo con el PDF) */
  onOpen?: () => void
  onError?: (msg: string) => void
  tr?: (key: I18nKey) => string
}

const DARK_KEY = 'onyx.pdf.dark'
const readDark = () => {
  try {
    return localStorage.getItem(DARK_KEY) === '1'
  } catch {
    return false
  }
}

export function PdfView({ url, compact = false, height, active = false, onOpen, onError, tr }: Props) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [zoom, setZoom] = useState(1)
  const [width, setWidth] = useState(0)
  const [page, setPage] = useState(1)
  const [pageText, setPageText] = useState('1')
  const [dark, setDark] = useState(readDark)
  const root = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const t = (key: I18nKey, fallback: string) => (tr ? tr(key) : fallback)

  useEffect(() => {
    let alive = true
    let loaded: PDFDocumentProxy | null = null
    setDoc(null)
    setError(null)
    setPage(1)
    loadPdfjs()
      .then((lib) => lib.getDocument({ url }).promise)
      .then((d) => {
        loaded = d
        if (alive) setDoc(d)
        else void d.loadingTask.destroy()
      })
      .catch((e) => {
        if (!alive) return
        const msg = String(e?.message ?? e)
        setError(msg)
        onError?.(msg)
      })
    return () => {
      alive = false
      void loaded?.loadingTask.destroy()
    }
    // onError es solo un aviso
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url])

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [])

  useEffect(() => setPageText(String(page)), [page])

  const pages = doc?.numPages ?? 0
  /** Lleva la página `n` arriba del todo */
  const goTo = useCallback(
    (n: number) => {
      const el = box.current
      if (!el || !pages) return
      const target = Math.min(pages, Math.max(1, Math.round(n)))
      const node = el.querySelectorAll<HTMLElement>('.pdf-page')[target - 1]
      if (node) el.scrollTo({ top: node.offsetTop - 12, behavior: scrollBehavior() })
      setPage(target)
    },
    [pages],
  )

  // la página que se ve: la última cuyo borde de arriba ya pasó
  const onScroll = () => {
    const el = box.current
    if (!el || !pages) return
    const nodes = Array.from(el.querySelectorAll<HTMLElement>('.pdf-page'))
    const top = el.scrollTop + 40
    let current = 1
    nodes.forEach((n, i) => {
      if (n.offsetTop <= top) current = i + 1
    })
    setPage(current)
  }

  // ←/→ con el PDF elegido
  useEffect(() => {
    if (!active || !pages) return
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest?.('input, textarea')) return
      const delta = e.key === 'ArrowRight' || e.key === 'PageDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'PageUp' ? -1 : 0
      if (!delta) return
      e.preventDefault()
      e.stopPropagation()
      goTo(page + delta)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [active, pages, page, goTo])

  // Ctrl + rueda encima del PDF: zoom solo del PDF (no de la ventana)
  useEffect(() => {
    const el = root.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey || e.deltaY === 0) return
      e.preventDefault()
      e.stopPropagation()
      setZoom((z) => Math.round(Math.min(3, Math.max(0.5, z + (e.deltaY < 0 ? 0.1 : -0.1))) * 100) / 100)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const toggleDark = () => {
    setDark((d) => {
      try {
        localStorage.setItem(DARK_KEY, d ? '0' : '1')
      } catch {
        // sin almacenamiento: solo esta vez
      }
      return !d
    })
  }

  const stop = (e: React.MouseEvent) => e.preventDefault()
  return (
    <div ref={root} className={`pdf-view ${compact ? 'is-compact' : ''} ${dark ? 'is-dark' : ''}`} contentEditable={false}>
      <div className="pdf-toolbar">
        <button type="button" className="sb-icon-btn sb-mini" disabled={page <= 1} onMouseDown={stop} onClick={() => goTo(page - 1)} title={t('pdf.prev', '←')}>
          <ChevronLeft size={14} />
        </button>
        <input
          className="pdf-page-input"
          value={pageText}
          inputMode="numeric"
          aria-label={t('pdf.page', 'Página')}
          onChange={(e) => setPageText(e.target.value.replace(/\D/g, ''))}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              goTo(Number(pageText) || page)
              ;(e.target as HTMLInputElement).blur()
            }
          }}
          onBlur={() => setPageText(String(page))}
          onFocus={(e) => e.target.select()}
        />
        <span className="pdf-page-total">/ {pages || '–'}</span>
        <button type="button" className="sb-icon-btn sb-mini" disabled={page >= pages} onMouseDown={stop} onClick={() => goTo(page + 1)} title={t('pdf.next', '→')}>
          <ChevronRight size={14} />
        </button>
        <span className="pdf-toolbar-spacer" />
        <button type="button" className="sb-icon-btn sb-mini" onMouseDown={stop} onClick={() => setZoom((z) => Math.max(0.5, Math.round((z - 0.25) * 100) / 100))} aria-label={t('pdf.zoomOut', 'Alejar')}>
          <Minus size={14} />
        </button>
        <button type="button" className="pdf-zoom" onMouseDown={stop} onClick={() => setZoom(1)} title={t('pdf.zoomReset', '100 %')}>
          {Math.round(zoom * 100)} %
        </button>
        <button type="button" className="sb-icon-btn sb-mini" onMouseDown={stop} onClick={() => setZoom((z) => Math.min(3, Math.round((z + 0.25) * 100) / 100))} aria-label={t('pdf.zoomIn', 'Acercar')}>
          <Plus size={14} />
        </button>
        <button
          type="button"
          className={`sb-icon-btn sb-mini ${dark ? 'is-on' : ''}`}
          onMouseDown={stop}
          onClick={toggleDark}
          title={t('pdf.dark', 'Modo oscuro')}
          aria-pressed={dark}
        >
          {dark ? <Sun size={14} /> : <Moon size={14} />}
        </button>
        {onOpen ? (
          <button type="button" className="sb-icon-btn sb-mini" onMouseDown={stop} onClick={onOpen} title={t('pdf.open', 'Abrir como página')}>
            <Maximize2 size={14} />
          </button>
        ) : null}
      </div>
      <div ref={box} className="pdf-pages" onScroll={onScroll} style={height ? { height, maxHeight: 'none' } : undefined}>
        {error ? <p className="pdf-error">{error}</p> : null}
        {!doc && !error ? (
          <div className="pdf-loading">
            <Loader2 size={18} className="spin" />
          </div>
        ) : null}
        {doc && width
          ? Array.from({ length: doc.numPages }, (_, i) => <PdfPage key={i} doc={doc} index={i + 1} width={Math.max(200, (width - 24) * zoom)} />)
          : null}
      </div>
    </div>
  )
}

function PdfPage({ doc, index, width }: { doc: PDFDocumentProxy; index: number; width: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const holder = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(index <= 2)
  const [ratio, setRatio] = useState(1.414)

  useEffect(() => {
    const el = holder.current
    if (!el || visible) return
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setVisible(true), { rootMargin: '600px' })
    io.observe(el)
    return () => io.disconnect()
  }, [visible])

  useEffect(() => {
    if (!visible) return
    let task: { cancel: () => void; promise: Promise<unknown> } | null = null
    let alive = true
    void doc.getPage(index).then((page) => {
      if (!alive || !canvas.current) return
      const base = page.getViewport({ scale: 1 })
      setRatio(base.height / base.width)
      const dpr = window.devicePixelRatio || 1
      const viewport = page.getViewport({ scale: (width / base.width) * dpr })
      const c = canvas.current
      c.width = Math.floor(viewport.width)
      c.height = Math.floor(viewport.height)
      task = page.render({ canvas: c, canvasContext: c.getContext('2d')!, viewport })
      task.promise.catch(() => {})
    })
    return () => {
      alive = false
      task?.cancel()
    }
  }, [doc, index, width, visible])

  return (
    <div ref={holder} className="pdf-page" style={{ width, height: width * ratio }}>
      <canvas ref={canvas} style={{ width: '100%', height: '100%' }} />
    </div>
  )
}
