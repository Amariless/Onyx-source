import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ancestorsOf, childFolderOf, type PageNode, type TagCount } from '@onyx/format'
import type { I18nKey } from '@onyx/i18n'

export interface SidebarItem {
  path: string
  title: string
  /** Fragmento con la coincidencia (solo en resultados de búsqueda FTS) */
  snippet?: string
}

export type MainView = 'note' | 'tasks' | 'assets' | 'tag' | 'graph'

interface Props {
  tree: PageNode[]
  /** Resultados de búsqueda (si hay consulta) */
  results: SidebarItem[] | null
  total: number
  query: string
  onQuery: (q: string) => void
  selected: string | null
  onSelect: (path: string) => void
  /** Página nueva dentro de `dir` ('' = raíz) */
  onNew: (dir: string) => void
  onDelete: (node: PageNode) => void
  onRename: (path: string) => void
  onHistory: (path: string) => void
  onMovePage: (path: string, toDir: string) => void
  /** Rutas con cambios sin guardar (para el circulito) */
  dirtyPaths: Set<string>
  vaultRoot: string
  view: MainView
  onToday: () => void
  onTasks: () => void
  onAssets: () => void
  onGraph: () => void
  tags: TagCount[]
  activeTag: string | null
  onTag: (tag: string) => void
  calendar: ReactNode
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

const DRAG_TYPE = 'application/x-onyx-page'

function load(key: string, fallback: string[]): Set<string> {
  try {
    const raw = localStorage.getItem(key)
    return new Set(raw ? (JSON.parse(raw) as string[]) : fallback)
  } catch {
    return new Set(fallback)
  }
}

function save(key: string, value: Set<string>) {
  try {
    localStorage.setItem(key, JSON.stringify([...value]))
  } catch {
    // sin almacenamiento: el estado vive solo en esta sesión
  }
}

/** Carpeta donde caen las páginas soltadas sobre `node`. */
const dropFolder = (node: PageNode, tree: PageNode[]) => (node.path ? childFolderOf(node.path, tree) : node.folder ?? '')

export function Sidebar(props: Props) {
  const { tree, results, total, query, onQuery, selected, onSelect, onNew, onDelete, onRename, onHistory, onMovePage } = props
  const { dirtyPaths, vaultRoot, view, onToday, onTasks, onAssets, onGraph, tags, activeTag, onTag, calendar, tr } = props
  const treeKey = `onyx.tree:${vaultRoot}`
  const sectionsKey = `onyx.sections:${vaultRoot}`
  const [expanded, setExpanded] = useState<Set<string>>(() => load(treeKey, []))
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(() => load(sectionsKey, ['calendar']))
  const [menu, setMenu] = useState<{ x: number; y: number; node: PageNode } | null>(null)
  const [dropTarget, setDropTarget] = useState<string | null>(null)

  useEffect(() => save(treeKey, expanded), [treeKey, expanded])
  useEffect(() => save(sectionsKey, collapsedSections), [sectionsKey, collapsedSections])

  // la página abierta siempre queda visible en el árbol
  useEffect(() => {
    if (!selected) return
    const need = ancestorsOf(tree, selected).filter((f) => !expanded.has(f))
    if (need.length) setExpanded((prev) => new Set([...prev, ...need]))
    // solo al cambiar de nota o de árbol
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, tree])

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

  const toggle = (folder: string) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(folder)) next.delete(folder)
      else next.add(folder)
      return next
    })

  const toggleSection = (id: string) =>
    setCollapsedSections((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const countPages = (nodes: PageNode[]): number => nodes.reduce((n, c) => n + (c.path ? 1 : 0) + countPages(c.children), 0)

  const dropProps = (id: string, toDir: string, isSelf: (p: string) => boolean) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG_TYPE)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      setDropTarget(id)
    },
    onDragLeave: () => setDropTarget((t) => (t === id ? null : t)),
    onDrop: (e: React.DragEvent) => {
      const path = e.dataTransfer.getData(DRAG_TYPE)
      setDropTarget(null)
      if (!path || isSelf(path)) return
      e.preventDefault()
      onMovePage(path, toDir)
    },
  })

  const renderNode = (node: PageNode, depth: number): ReactNode => {
    const id = node.path ?? `dir:${node.folder}`
    const open = node.folder ? expanded.has(node.folder) : false
    const hasChildren = node.children.length > 0
    const active = node.path !== null && node.path === selected
    const folderOf = (p: string) => p.replace(/\.md$/i, '')
    return (
      <div key={id} className="tree-branch">
        <div
          className={`tree-row ${active ? 'is-active' : ''} ${dropTarget === id ? 'is-drop' : ''} ${node.path ? '' : 'is-folder'}`}
          style={{ paddingLeft: 6 + depth * 14 }}
          draggable={node.path !== null}
          onDragStart={(e) => {
            if (!node.path) return
            e.dataTransfer.setData(DRAG_TYPE, node.path)
            e.dataTransfer.effectAllowed = 'move'
          }}
          {...dropProps(id, dropFolder(node, tree), (p) => {
            // ni sobre sí misma ni dentro de sus propias subpáginas
            const target = dropFolder(node, tree)
            return p === node.path || target === folderOf(p) || target.startsWith(`${folderOf(p)}/`)
          })}
          onContextMenu={(e) => {
            e.preventDefault()
            setMenu({ x: e.clientX, y: e.clientY, node })
          }}
        >
          <button
            type="button"
            className={`tree-arrow ${hasChildren ? '' : 'is-empty'} ${open ? 'is-open' : ''}`}
            onClick={() => node.folder && toggle(node.folder)}
            tabIndex={hasChildren ? 0 : -1}
            aria-label={open ? tr('tree.collapse') : tr('tree.expand')}
          >
            ▸
          </button>
          <button
            type="button"
            className="tree-title"
            onClick={() => (node.path ? onSelect(node.path) : node.folder && toggle(node.folder))}
            title={node.path ?? node.folder ?? ''}
          >
            {dirtyPaths.has(node.path ?? '') ? <span className="dirty-dot" title={tr('status.dirty')} /> : null}
            <span className="tree-icon">
              {node.path ? (/\.base$/i.test(node.path) ? '▦' : hasChildren ? '📑' : '📄') : '📁'}
            </span>
            <span className="tree-name">{node.name}</span>
          </button>
          <span className="tree-actions">
            <button
              type="button"
              title={tr('tree.addChild')}
              onClick={() => {
                if (node.folder) setExpanded((prev) => new Set([...prev, node.folder!]))
                onNew(dropFolder(node, tree))
              }}
            >
              +
            </button>
            <button
              type="button"
              title={tr('tree.more')}
              onClick={(e) => {
                e.stopPropagation()
                const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
                setMenu({ x: r.left, y: r.bottom + 4, node })
              }}
            >
              ⋯
            </button>
          </span>
        </div>
        {open && hasChildren ? node.children.map((c) => renderNode(c, depth + 1)) : null}
      </div>
    )
  }

  const tagRows = useMemo(() => tags.slice().sort((a, b) => a.tag.localeCompare(b.tag)), [tags])

  const sectionHeader = (id: string, label: I18nKey, extra?: ReactNode, drop?: ReturnType<typeof dropProps>) => {
    const collapsed = collapsedSections.has(id)
    return (
      <div className={`section-header ${dropTarget === `section:${id}` ? 'is-drop' : ''}`} {...(drop ?? {})}>
        <button type="button" className="cat-header" onClick={() => toggleSection(id)} aria-expanded={!collapsed}>
          <span className={`cat-arrow ${collapsed ? 'is-collapsed' : ''}`}>▾</span>
          <span className="cat-name">{tr(label)}</span>
        </button>
        {extra}
      </div>
    )
  }

  const searching = query.trim().length > 0

  return (
    <aside className="sidebar">
      <header className="sidebar-header">
        <span className="brand">
          <span className="brand-gem" aria-hidden="true">
            ◆
          </span>{' '}
          Onyx
        </span>
        <button className="btn-ghost btn-small" onClick={() => onNew('')} title={tr('sidebar.new')}>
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

      <nav className="quick-nav">
        <button type="button" onClick={onToday}>
          <span>📅</span> {tr('nav.today')}
        </button>
        <button type="button" className={view === 'tasks' ? 'is-active' : ''} onClick={onTasks}>
          <span>☑</span> {tr('nav.tasks')}
        </button>
        <button type="button" className={view === 'assets' ? 'is-active' : ''} onClick={onAssets}>
          <span>📎</span> {tr('nav.assets')}
        </button>
        <button type="button" className={view === 'graph' ? 'is-active' : ''} onClick={onGraph} title={tr('nav.graph')}>
          <span>◎</span> {tr('nav.graph')}
        </button>
      </nav>

      <div className="note-list" aria-label={tr('sidebar.notes')}>
        {searching ? (
          (results ?? []).length === 0 ? (
            <p className="note-list-empty">{tr('sidebar.empty')}</p>
          ) : (
            (results ?? []).map((item) => (
              <button
                key={item.path}
                className={`note-item ${selected === item.path ? 'is-active' : ''}`}
                onClick={() => onSelect(item.path)}
              >
                <span className="note-item-row">
                  <span className="note-item-title">{item.title || item.path}</span>
                </span>
                {item.path.includes('/') ? (
                  <span className="note-item-path">{item.path.slice(0, item.path.lastIndexOf('/'))}</span>
                ) : null}
                {item.snippet ? <Snippet text={item.snippet} /> : null}
              </button>
            ))
          )
        ) : (
          <>
            {sectionHeader('calendar', 'sidebar.calendar')}
            {!collapsedSections.has('calendar') ? calendar : null}

            {sectionHeader(
              'pages',
              'sidebar.pages',
              <button type="button" className="section-add" title={tr('sidebar.new')} onClick={() => onNew('')}>
                +
              </button>,
              dropProps('section:pages', '', (p) => !p.includes('/')),
            )}
            {!collapsedSections.has('pages') ? (
              tree.length === 0 ? (
                <p className="note-list-empty">{tr('sidebar.empty')}</p>
              ) : (
                <div className="tree" role="tree">
                  {tree.map((n) => renderNode(n, 0))}
                </div>
              )
            ) : null}

            {tagRows.length > 0 ? (
              <>
                {sectionHeader('tags', 'sidebar.tags')}
                {!collapsedSections.has('tags') ? (
                  <div className="tag-list">
                    {tagRows.map((t) => (
                      <button
                        key={t.tag}
                        type="button"
                        className={`tag-row ${activeTag === t.tag && view === 'tag' ? 'is-active' : ''}`}
                        onClick={() => onTag(t.tag)}
                      >
                        <span className="tag-name">#{t.tag}</span>
                        <span className="cat-count">{t.count}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </>
            ) : null}
          </>
        )}
      </div>

      <footer className="sidebar-footer" title={vaultRoot}>
        {tr('sidebar.results', { count: searching ? (results ?? []).length : total })}
      </footer>

      {menu ? (
        <div className="context-menu" style={{ left: menu.x, top: menu.y }} role="menu">
          <button role="menuitem" onClick={() => onNew(dropFolder(menu.node, tree))}>
            {tr('tree.addChild')}
          </button>
          {menu.node.path ? (
            <>
              <button role="menuitem" onClick={() => onRename(menu.node.path!)}>
                {tr('menu.rename')}
              </button>
              <button role="menuitem" onClick={() => onHistory(menu.node.path!)}>
                {tr('menu.history')}
              </button>
              {menu.node.path.includes('/') ? (
                <button role="menuitem" onClick={() => onMovePage(menu.node.path!, '')}>
                  {tr('tree.toRoot')}
                </button>
              ) : null}
            </>
          ) : null}
          <button
            role="menuitem"
            className="is-danger"
            onClick={() => {
              const subpages = countPages(menu.node.children)
              const ask = subpages > 0 ? tr('tree.confirmDeleteWithChildren', { n: subpages }) : tr('menu.confirmDelete')
              if (window.confirm(ask)) onDelete(menu.node)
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
  const parts = text.split(/([][^]*[])/u)
  return (
    <span className="note-item-snippet">
      {parts.map((part, i) =>
        part.startsWith('') ? <mark key={i}>{part.slice(1, -1)}</mark> : <span key={i}>{part}</span>,
      )}
    </span>
  )
}
