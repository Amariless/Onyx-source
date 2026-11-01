import { useEffect, useMemo, useState } from 'react'
import { Search, X } from 'lucide-react'
import type { I18nKey } from '@onyx/i18n'

interface Props {
  onClose: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/** Separa el archivo en su cabecera y un bloque por texto de licencia. */
function split(text: string): { head: string; blocks: string[] } {
  const [head, ...blocks] = text.split(/^={78}$/m)
  return { head: head.trim(), blocks: blocks.map((b) => b.trim()) }
}

/**
 * Avisos de licencia de lo que Onyx lleva dentro (generados con
 * `scripts/licenses.mjs`), con un buscador por paquete.
 */
export function LicensesDialog({ onClose, tr }: Props) {
  const [text, setText] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [query, setQuery] = useState('')

  useEffect(() => {
    fetch('/third-party-licenses.txt')
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then(setText)
      .catch(() => setFailed(true))
  }, [])

  // Esc cierra solo esto (no los ajustes de debajo)
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', esc, true)
    return () => window.removeEventListener('keydown', esc, true)
  }, [onClose])

  const parts = useMemo(() => (text ? split(text) : null), [text])
  const shown = useMemo(() => {
    if (!parts) return []
    const q = query.trim().toLowerCase()
    // se busca en la lista de paquetes de cada bloque, no en el texto legal
    return q ? parts.blocks.filter((b) => b.split(/^-{78}$/m)[0].toLowerCase().includes(q)) : parts.blocks
  }, [parts, query])

  return (
    <div className="dialog-overlay" role="dialog" aria-modal="true" aria-label={tr('about.licenses')} onMouseDown={onClose}>
      <div className="dialog licenses-dialog" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dialog-head">
          <h2>{tr('about.licenses')}</h2>
          <button type="button" className="sb-icon-btn" onClick={onClose} aria-label={tr('sync.close')}>
            <X size={16} />
          </button>
        </div>
        <label className="trash-search">
          <Search size={15} />
          <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr('about.licensesSearch')} aria-label={tr('about.licensesSearch')} />
        </label>
        <div className="licenses-body" tabIndex={0}>
          {failed ? (
            <p className="field-hint">{tr('about.licensesMissing')}</p>
          ) : !parts ? (
            <span className="q-loading" />
          ) : (
            <>
              {query ? null : <pre className="licenses-head">{parts.head}</pre>}
              {shown.map((b, i) => (
                <pre key={i} className="licenses-block">
                  {b}
                </pre>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
