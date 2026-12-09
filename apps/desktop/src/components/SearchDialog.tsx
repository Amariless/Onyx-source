import { useEffect, useMemo, useRef, useState } from 'react'
import { Clock, CornerDownLeft, FileText, Plus, Search, Table2 } from 'lucide-react'
import { noteName, stripTaskSigns, type NoteSummary } from '@onyx/format'
import type { I18nKey } from '@onyx/i18n'
import { api } from '../api'
import { fuzzyFilter } from '../fuzzy'
import { PageGlyph, type PageIconData } from '../icons'
import { isMobile } from '../platform'

interface Props {
  /** Rama enfocada en la barra lateral: se busca solo dentro (se puede quitar) */
  scope?: { page: string; dir: string; name: string } | null
  notes: NoteSummary[]
  recent: string[]
  icons: ReadonlyMap<string, PageIconData>
  /** El índice de búsqueda aún se está construyendo */
  indexing: boolean
  /** `find`: lo que coincidió en el contenido (la nota salta ahí) */
  onOpen: (path: string, find?: string) => void
  onCreate: (title: string) => void
  onClose: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

interface Row {
  key: string
  path: string | null
  title: string
  detail?: string
  snippet?: string
  positions?: number[]
  /** Lo que coincidió en el contenido */
  find?: string
}

/** ¿Usa operadores de búsqueda? (ver `SearchIndex::search` en onyx-search) */
const OPERATORS = /(^|\s)(-\S|"|(tag|etiqueta|en|in|path|ruta|carpeta|folder|t[ií]tulo|titulo|title):\S)/i

const dirLabel = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')

/**
 * Búsqueda (Ctrl+K): por título mientras se escribe y, debajo, en el texto
 * de todas las páginas (índice FTS del núcleo). Sin texto, lo visto hace poco.
 */
export function SearchDialog({ scope: scopeProp = null, notes, recent, icons, indexing, onOpen, onCreate, onClose, tr }: Props) {
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState(scopeProp)
  const inScope = (path: string) => !scope || path === scope.page || path.startsWith(`${scope.dir}/`)
  const [content, setContent] = useState<Row[]>([])
  const [selected, setSelected] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  const q = query.trim()

  useEffect(() => {
    if (!q) {
      setContent([])
      return
    }
    const timer = window.setTimeout(async () => {
      try {
        const hits = await api.searchNotes(q, 30)
        setContent(hits.filter((h) => inScope(h.path)).map((h) => ({ key: `c:${h.path}`, path: h.path, title: h.title, detail: dirLabel(h.path), snippet: h.snippet, find: matchOf(h.snippet) })))
      } catch {
        setContent([])
      }
    }, 120)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, scope])

  const rows = useMemo<Row[]>(() => {
    if (!q) {
      const known = new Set(notes.map((n) => n.path))
      return recent
        .filter((p) => known.has(p) && inScope(p))
        .slice(0, 10)
        .map((p) => ({ key: `r:${p}`, path: p, title: noteName(p).replace(/\.base$/i, ''), detail: dirLabel(p) }))
    }
    // con operadores («tag:x», «-palabra», "frase") solo cuenta lo que dice el núcleo
    const advanced = OPERATORS.test(q)
    const titles: Row[] = (advanced ? [] : fuzzyFilter(q, scope ? notes.filter((n) => inScope(n.path)) : notes, (n) => n.title, 8)).map(({ item, positions }) => ({
      key: `t:${item.path}`,
      path: item.path,
      title: item.title,
      detail: dirLabel(item.path),
      positions,
    }))
    const shown = new Set(titles.map((r) => r.path))
    const body = content.filter((r) => !shown.has(r.path))
    const out = [...titles, ...body]
    if (!advanced && !notes.some((n) => n.title.toLowerCase() === q.toLowerCase())) {
      out.push({ key: '__create__', path: null, title: q })
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, notes, recent, content, scope])

  useEffect(() => setSelected(0), [q])
  useEffect(() => {
    listRef.current?.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  const choose = (row: Row | undefined) => {
    if (!row) return
    onClose()
    if (row.path) onOpen(row.path, row.find)
    else onCreate(row.title)
  }

  const titleCount = q ? rows.filter((r) => r.key.startsWith('t:')).length : 0
  return (
    <div className="palette-overlay" onMouseDown={onClose}>
      <div className="palette search-dialog" role="dialog" aria-modal="true" aria-label={tr('search.placeholder')} onMouseDown={(e) => e.stopPropagation()}>
        <div className="search-input-row">
          <Search size={18} />
          <input
            autoFocus
            className="palette-input"
            placeholder={tr('search.placeholder')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setSelected((s) => (rows.length ? (s + 1) % rows.length : 0))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setSelected((s) => (rows.length ? (s - 1 + rows.length) % rows.length : 0))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                choose(rows[selected])
              } else if (e.key === 'Escape') {
                onClose()
              }
            }}
          />
          {scope ? (
            <button type="button" className="search-scope" onClick={() => setScope(null)} title={tr('search.scopeClear')}>
              {tr('search.scope', { name: scope.name })} ×
            </button>
          ) : null}
          {isMobile() ? (
            <button type="button" className="search-cancel" onClick={onClose}>
              {tr('close.cancel')}
            </button>
          ) : null}
        </div>
        <div className="palette-list" ref={listRef} role="listbox">
          {!q && rows.length > 0 ? (
            <div className="menu-label">
              <Clock size={12} /> {tr('home.recent')}
            </div>
          ) : null}
          {q && rows.length === 1 && rows[0].path === null ? <div className="palette-empty">{tr('palette.empty')}</div> : null}
          {rows.map((row, i) => (
            <div key={row.key}>
              {q && i === titleCount && row.path ? <div className="menu-label">{tr('search.inContent')}</div> : null}
              <button
                type="button"
                role="option"
                aria-selected={i === selected}
                className={`palette-row search-row ${i === selected ? 'is-active' : ''} ${row.path ? '' : 'is-create'}`}
                onMouseEnter={() => setSelected(i)}
                onClick={() => choose(row)}
              >
                <span className="search-row-icon">
                  {row.path ? (
                    <PageGlyph icon={icons.get(row.path)} fallback={/\.base$/i.test(row.path) ? Table2 : FileText} />
                  ) : (
                    <Plus size={16} />
                  )}
                </span>
                <span className="search-row-texts">
                  <span className="palette-label">
                    <span className="search-title">
                      {row.path ? <Highlighted text={row.title} positions={row.positions ?? []} /> : tr('palette.create', { name: row.title })}
                    </span>
                    {row.detail ? <span className="palette-detail">{row.detail}</span> : null}
                  </span>
                  {row.snippet ? <Snippet text={row.snippet} /> : null}
                </span>
                {i === selected ? <CornerDownLeft size={14} className="search-enter" /> : null}
              </button>
            </div>
          ))}
        </div>
        {indexing || !q || !isMobile() ? (
          <div className="palette-hint">{indexing ? tr('search.indexing') : !q ? tr('search.operators') : tr('palette.hint')}</div>
        ) : null}
      </div>
    </div>
  )
}

/** Lo primero marcado en el fragmento (entre U+E000 y U+E001). */
function matchOf(snippet: string): string | undefined {
  return /\uE000([^\uE001]+)\uE001/.exec(snippet)?.[1]?.trim() || undefined
}

function Highlighted({ text, positions }: { text: string; positions: number[] }) {
  const set = new Set(positions)
  return <>{[...text].map((ch, i) => (set.has(i) ? <mark key={i}>{ch}</mark> : <span key={i}>{ch}</span>))}</>
}

/**
 * Fragmento de búsqueda: texto plano con la coincidencia entre U+E000/U+E001.
 * Se pinta con elementos React (nunca como HTML): una nota no puede inyectar código.
 */
function Snippet({ text }: { text: string }) {
  const parts = stripTaskSigns(text).split(/([^]*)/u)
  return (
    <span className="search-snippet">
      {parts.map((part, i) => (part.startsWith('') ? <mark key={i}>{part.slice(1, -1)}</mark> : <span key={i}>{part}</span>))}
    </span>
  )
}
