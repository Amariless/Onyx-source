import { useEffect, useRef, useState } from 'react'
import { Loader2, Minus, Plus } from 'lucide-react'
import type { PDFDocumentProxy } from 'pdfjs-dist'

/**
 * Visor de PDF propio (pdf.js): el webview de cada sistema los trata distinto
 * (en Linux y Android no se ven en un iframe), así se ven igual en todos.
 * Las páginas se dibujan al acercarse a la vista.
 */
let pdfjs: Promise<typeof import('pdfjs-dist')> | null = null
function loadPdfjs() {
  pdfjs ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(([lib, worker]) => {
    lib.GlobalWorkerOptions.workerSrc = worker.default
    return lib
  })
  return pdfjs
}

interface Props {
  url: string
  /** Dentro de una nota: alto limitado y con su propio scroll */
  compact?: boolean
  onError?: (msg: string) => void
}

export function PdfView({ url, compact = false, onError }: Props) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [zoom, setZoom] = useState(1)
  const [width, setWidth] = useState(0)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let alive = true
    let loaded: PDFDocumentProxy | null = null
    setDoc(null)
    setError(null)
    loadPdfjs()
      .then((lib) => lib.getDocument({ url }).promise)
      .then((d) => {
        loaded = d
        if (alive) setDoc(d)
        else void d.destroy()
      })
      .catch((e) => {
        if (!alive) return
        const msg = String(e?.message ?? e)
        setError(msg)
        onError?.(msg)
      })
    return () => {
      alive = false
      void loaded?.destroy()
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

  return (
    <div className={`pdf-view ${compact ? 'is-compact' : ''}`} contentEditable={false}>
      <div className="pdf-toolbar">
        <span>{doc ? `${doc.numPages} pág.` : ''}</span>
        <span className="pdf-toolbar-spacer" />
        <button type="button" className="sb-icon-btn sb-mini" onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))} aria-label="−">
          <Minus size={14} />
        </button>
        <span className="pdf-zoom">{Math.round(zoom * 100)} %</span>
        <button type="button" className="sb-icon-btn sb-mini" onClick={() => setZoom((z) => Math.min(3, z + 0.25))} aria-label="+">
          <Plus size={14} />
        </button>
      </div>
      <div ref={box} className="pdf-pages">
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
