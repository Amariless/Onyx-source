import { useEffect, useRef, useState } from 'react'
import type { I18nKey } from '@onyx/i18n'

export interface SidebarItem {
  path: string
  title: string
  /** Fragmento con la coincidencia (solo en resultados de búsqueda FTS) */
  snippet?: string
}

/** Categoría asignada a una nota (ruta de carpeta relativa, '' = raíz). */
export type Category = string

interface Props {
  items: SidebarItem[]
  total: number
  query: string
  onQuery: (q: string) => void
  selected: string | null
  onSelect: (path: string) => void
  onNew: () => void
  onDelete: (path: string) => void
  onRename: (path: string) => void
  onHistory: (path: string) => void
  /** Rutas con cambios sin guardar (para el circulito) */
  dirtyPaths: Set<string>
  vaultRoot: string
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/** Agrupa rutas por carpeta contenedora ('' para notas en la raíz). */
function categoryOf(path: string): Category {
  const idx = path.lastIndexOf('/')
  return idx === -1 ? '' : path.slice(0, idx)
}

export function Sidebar(props: Props) {
  const { items, total, query, onQuery, selected, onSelect, onNew, onDelete, onRename, onHistory, dirtyPaths, vaultRoot, tr } =
    props
  const [collapsed, setCollapsed] = useState<Set<Category>>(new Set())
  const [menu, setMenu] = useState<{ x: number; y: number; path: string } | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  // clic fuera cierra el menú contextual
  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    window.addEventListener('click', close)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('blur', close)
    }
  }, [menu])

  // en búsqueda no se agrupa: resultados planos con snippet
  const searching = query.trim().length > 0
  const groups = new Map<Category, SidebarItem[]>()
  for (const item of items) {
    const cat = searching ? '' : categoryOf(item.path)
    const list = groups.get(cat) ?? []
    list.push(item)
    groups.set(cat, list)
  }
  const orderedCats = [...groups.keys()].sort((a, b) => a.localeCompare(b, 'es'))

  const toggleCat = (cat: Category) => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(cat)) next.delete(cat)
      else next.add(cat)
      return next
    })
  }

  const renderItem = (item: SidebarItem) => (
    <button
      key={item.path}
      className={`note-item ${selected === item.path ? 'is-active' : ''}`}
      onClick={() => onSelect(item.path)}
      onContextMenu={(e) => {
        e.preventDefault()
        setMenu({ x: e.clientX, y: e.clientY, path: item.path })
      }}
    >
      <span className="note-item-row">
        {dirtyPaths.has(item.path) ? <span className="dirty-dot" title={tr('status.dirty')} /> : null}
        <span className="note-item-title">{item.title || item.path}</span>
      </span>
      {item.path.includes('/') ? <span className="note-item-path">{item.path.slice(0, item.path.lastIndexOf('/'))}</span> : null}
      {item.snippet ? <Snippet text={item.snippet} /> : null}
    </button>
  )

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
        id="onyx-search"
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
          orderedCats.map((cat) => {
            const list = groups.get(cat) ?? []
            const isCollapsed = collapsed.has(cat)
            return (
              <section key={cat || '__root__'} className="cat-group">
                {!searching ? (
                  <button
                    className="cat-header"
                    onClick={() => toggleCat(cat)}
                    aria-expanded={!isCollapsed}
                  >
                    <span className={`cat-arrow ${isCollapsed ? 'is-collapsed' : ''}`}>▾</span>
                    <span className="cat-name">{cat || tr('sidebar.notes')}</span>
                    <span className="cat-count">{list.length}</span>
                  </button>
                ) : null}
                {!isCollapsed ? list.map(renderItem) : null}
              </section>
            )
          })
        )}
      </nav>

      <footer className="sidebar-footer" title={vaultRoot}>
        {tr('sidebar.results', { count: query ? items.length : total })}
      </footer>

      {menu ? (
        <div
          ref={menuRef}
          className="context-menu"
          style={{ left: menu.x, top: menu.y }}
          role="menu"
        >
          <button
            role="menuitem"
            onClick={() => {
              onRename(menu.path)
              setMenu(null)
            }}
          >
            {tr('menu.rename')}
          </button>
          <button
            role="menuitem"
            onClick={() => {
              onHistory(menu.path)
              setMenu(null)
            }}
          >
            {tr('menu.history')}
          </button>
          <button
            role="menuitem"
            className="is-danger"
            onClick={() => {
              if (window.confirm(tr('menu.confirmDelete'))) onDelete(menu.path)
              setMenu(null)
            }}
          >
            {tr('menu.delete')}
          </button>
        </div>
      ) : null}
    </aside>
  )
}

/**
 * Fragmento de búsqueda: texto plano con la coincidencia entre U+E000/U+E001.
 * Se pinta con elementos React (nunca como HTML): una nota no puede inyectar código.
 */
function Snippet({ text }: { text: string }) {
  const parts = text.split(/([\uE000][^\uE001]*[\uE001])/u)
  return (
    <span className="note-item-snippet">
      {parts.map((part, i) =>
        part.startsWith('\uE000') ? <mark key={i}>{part.slice(1, -1)}</mark> : <span key={i}>{part}</span>,
      )}
    </span>
  )
}
