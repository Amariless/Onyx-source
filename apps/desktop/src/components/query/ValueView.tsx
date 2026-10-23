import type { JSX } from 'react'
import { DateV, Dur, FileObj, formatDate, formatDuration, isObj, Link, PageObj, displayValue, type DateLang, type Value } from '@onyx/format'

/** Un valor de consulta en pantalla: enlaces clicables, listas como chips, fechas legibles. */
export function ValueView({
  value,
  lang,
  onOpen,
}: {
  value: Value | undefined
  lang: DateLang
  onOpen: (path: string) => void
}): JSX.Element | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'boolean') {
    return <input type="checkbox" className="q-check" checked={value} readOnly tabIndex={-1} aria-label={String(value)} />
  }
  if (typeof value === 'number') return <span className="q-num">{value.toLocaleString(lang, { maximumFractionDigits: 6 })}</span>
  if (value instanceof DateV) {
    return <span className="q-date">{formatDate(value.date, value.time ? 'D MMM YYYY, HH:mm' : 'D MMM YYYY', lang)}</span>
  }
  if (value instanceof Dur) return <span>{formatDuration(value, lang)}</span>
  if (value instanceof Link) return <LinkChip link={value} onOpen={onOpen} />
  if (value instanceof FileObj || value instanceof PageObj) return <LinkChip link={value.row.link()} onOpen={onOpen} />
  if (Array.isArray(value)) {
    return (
      <span className="q-list">
        {value.map((v, i) => (
          <span key={i} className="q-list-item">
            <ValueView value={v} lang={lang} onOpen={onOpen} />
          </span>
        ))}
      </span>
    )
  }
  if (typeof value === 'string') {
    if (/^#[\p{L}\p{N}_/-]+$/u.test(value)) return <span className="tag">{value}</span>
    return <span className="q-text">{value}</span>
  }
  if (isObj(value)) return <span className="q-text">{displayValue(value, lang)}</span>
  return <span className="q-text">{displayValue(value, lang)}</span>
}

function LinkChip({ link, onOpen }: { link: Link; onOpen: (path: string) => void }) {
  return (
    <button
      type="button"
      className={`q-link ${link.path ? '' : 'is-missing'}`}
      onClick={(e) => {
        e.stopPropagation()
        if (link.path) onOpen(link.path)
      }}
      title={link.path ?? link.target}
    >
      {link.label}
    </button>
  )
}
