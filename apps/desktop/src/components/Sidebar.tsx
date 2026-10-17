import type { I18nKey } from '@onyx/i18n'

export interface SidebarItem {
  path: string
  title: string
  /** Fragmento con la coincidencia (solo en resultados de búsqueda FTS) */
  snippet?: string
}

interface Props {
  items: SidebarItem[]
  total: number
  query: string
  onQuery: (q: string) => void
  selected: string | null
  onSelect: (path: string) => void
  onNew: () => void
  vaultRoot: string
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

export function Sidebar({ items, total, query, onQuery, selected, onSelect, onNew, vaultRoot, tr }: Props) {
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
        {items.length === 0 ? (
          <p className="note-list-empty">{tr('sidebar.empty')}</p>
        ) : (
          items.map((item) => (
            <button
              key={item.path}
              className={`note-item ${selected === item.path ? 'is-active' : ''}`}
              onClick={() => onSelect(item.path)}
            >
              <span className="note-item-title">{item.title || item.path}</span>
              <span className="note-item-path">{item.path}</span>
              {item.snippet ? (
                <span
                  className="note-item-snippet"
                  // el snippet viene del índice local con <mark> de resaltado
                  dangerouslySetInnerHTML={{ __html: item.snippet }}
                />
              ) : null}
            </button>
          ))
        )}
      </nav>

      <footer className="sidebar-footer" title={vaultRoot}>
        {tr('sidebar.results', { count: query ? items.length : total })}
      </footer>
    </aside>
  )
}
