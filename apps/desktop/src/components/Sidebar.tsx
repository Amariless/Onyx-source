import type { I18nKey } from '@onyx/i18n'
import type { NoteSummary } from '@onyx/format'

interface Props {
  notes: NoteSummary[]
  total: number
  query: string
  onQuery: (q: string) => void
  selected: string | null
  onSelect: (path: string) => void
  onNew: () => void
  vaultRoot: string
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

export function Sidebar({ notes, total, query, onQuery, selected, onSelect, onNew, vaultRoot, tr }: Props) {
  return (
    <aside className="sidebar">
      <header className="sidebar-header">
        <span className="brand">
          <span className="brand-gem" aria-hidden="true">◆</span> Onyx
        </span>
        <button className="btn-ghost btn-small" onClick={onNew} title={tr('sidebar.new')}>
          + {tr('sidebar.new')}
        </button>
      </header>

      <input
        className="search"
        type="search"
        placeholder={tr('sidebar.search')}
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        aria-label={tr('sidebar.search')}
      />

      <nav className="note-list" aria-label={tr('sidebar.notes')}>
        {notes.length === 0 ? (
          <p className="note-list-empty">{tr('sidebar.empty')}</p>
        ) : (
          notes.map((note) => (
            <button
              key={note.path}
              className={`note-item ${selected === note.path ? 'is-active' : ''}`}
              onClick={() => onSelect(note.path)}
            >
              <span className="note-item-title">{note.title || note.path}</span>
              <span className="note-item-path">{note.path}</span>
            </button>
          ))
        )}
      </nav>

      <footer className="sidebar-footer" title={vaultRoot}>
        {tr('sidebar.results', { count: query ? notes.length : total })}
      </footer>
    </aside>
  )
}
