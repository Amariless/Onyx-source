import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Calendar as CalendarIcon,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  ChevronsLeft,
  Copy,
  CornerLeftUp,
  FileText,
  Folder,
  FolderOpen,
  Hash,
  History,
  House,
  ListChecks,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Settings,
  Smile,
  SquarePen,
  Star,
  StarOff,
  Table2,
  Trash2,
  Waypoints,
} from 'lucide-react'
import { ancestorsOf, childFolderOf, findNode, type PageNode, type SidebarConfig, type TagCount } from '@onyx/format'
import type { I18nKey } from '@onyx/i18n'
import { PageGlyph, type PageIconData } from '../icons'
import type { SyncController } from '../useSync'
import { ProjectSwitcher, type ProjectActions } from './ProjectSwitcher'
import { SyncRow } from './SyncRow'

export type MainView = 'home' | 'note' | 'tasks' | 'tag' | 'graph'

interface Props {
  projectName: string
  project: ProjectActions
  tree: PageNode[]
  icons: ReadonlyMap<string, PageIconData>
  selected: string | null
  view: MainView
  onSelect: (path: string) => void
  /** Página nueva dentro de `dir` ('' = raíz) */
  onNew: (dir: string) => void
  /** Pide borrar (la app confirma) */
  onDelete: (node: PageNode) => void
  onRename: (path: string) => void
  onHistory: (path: string) => void
  onMovePage: (path: string, toDir: string) => void
  /** Cambiar el icono de una página (abre el selector) */
  onPickIcon: (path: string, anchor: DOMRect) => void
  onCopyLink: (path: string) => void
  /** Páginas favoritas (sección propia arriba) */
  favorites: string[]
  onToggleFavorite: (path: string) => void
  /** Abre la papelera */
  onTrash: () => void
  /** Rutas con cambios sin guardar (para el circulito) */
  dirtyPaths: Set<string>
  vaultRoot: string
  sidebar: SidebarConfig
  onSearch: () => void
  onHome: () => void
  onJournal: () => void
  onTasks: () => void
  onGraph: () => void
  /** Contenido del calendario (se abre como ventanita) */
  calendar: (close: () => void) => ReactNode
  tags: TagCount[]
  activeTag: string | null
  onTag: (tag: string) => void
  sync: SyncController
  onSync: () => void
  onSettings: () => void
  onCollapse: () => void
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

const countPages = (nodes: PageNode[]): number => nodes.reduce((n, c) => n + (c.path ? 1 : 0) + countPages(c.children), 0)

/** Icono por defecto según el tipo de página. */
function defaultIcon(node: PageNode, open: boolean) {
  if (!node.path) return open ? FolderOpen : Folder
  if (/\.base$/i.test(node.path)) return Table2
  return FileText
}

export function Sidebar(props: Props) {
  const { projectName, project, tree, icons, selected, view, onSelect, onNew, onDelete, onRename, onHistory, onMovePage } = props
  const { onPickIcon, onCopyLink, dirtyPaths, vaultRoot, sidebar, onSearch, onHome, onJournal, onTasks, onGraph, calendar } = props
  const { tags, activeTag, onTag, sync, onSync, onSettings, onCollapse, favorites, onToggleFavorite, onTrash, tr } = props
  const treeKey = `onyx.tree:${vaultRoot}`
  const sectionsKey = `onyx.sections:${vaultRoot}`
  const [expanded, setExpanded] = useState<Set<string>>(() => load(treeKey, []))
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(() => load(sectionsKey, ['tags']))
  const [menu, setMenu] = useState<{ x: number; y: number; node: PageNode } | null>(null)
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  /** Calendario abierto: posición (flota a la derecha de la barra lateral) */
  const [calendarAt, setCalendarAt] = useState<{ top: number; left: number } | null>(null)
  const calendarOpen = calendarAt !== null
  const setCalendarOpen = (open: boolean) => setCalendarAt(open ? calendarAt : null)
  const calendarRef = useRef<HTMLDivElement>(null)

  useEffect(() => save(treeKey, expanded), [treeKey, expanded])
  useEffect(() => save(sectionsKey, collapsedSections), [sectionsKey, collapsedSections])

  // La página abierta queda visible en el árbol, pero solo al abrirla: si
  // después se pliega su carpeta, refrescar la lista no la vuelve a abrir.
  const revealed = useRef<string | null>(null)
  useEffect(() => {
    if (!selected || revealed.current === selected) return
    const need = ancestorsOf(tree, selected)
    // aún no está en el árbol (recién creada): se intenta con el próximo árbol
    if (!need.length && !tree.some((n) => n.path === selected)) return
    revealed.current = selected
    const missing = need.filter((f) => !expanded.has(f))
    if (missing.length) setExpanded((prev) => new Set([...prev, ...missing]))
    // solo al cambiar de nota o de árbol
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, tree])

  // clic fuera cierra el menú contextual y el calendario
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
  useEffect(() => {
    if (!calendarOpen) return
    const close = (e: MouseEvent) => {
      if (!calendarRef.current?.contains(e.target as Node)) setCalendarOpen(false)
    }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [calendarOpen])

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

  /** Nodo por su id (para el teclado sobre la fila enfocada). */
  const nodeById = (id: string): PageNode | null => {
    const walk = (nodes: PageNode[]): PageNode | null => {
      for (const n of nodes) {
        if ((n.path ?? `dir:${n.folder}`) === id) return n
        const hit = walk(n.children)
        if (hit) return hit
      }
      return null
    }
    return walk(tree)
  }

  // Supr borra la página de la fila enfocada; en cuanto el foco va a otra
  // cosa (cualquier clic fuera del árbol), la tecla deja de aplicar.
  const onTreeKey = (e: React.KeyboardEvent) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('[data-node]')
    if (!row) return
    const node = nodeById(row.dataset.node ?? '')
    if (!node) return
    if (e.key === 'Delete') {
      e.preventDefault()
      onDelete(node)
    } else if (e.key === 'F2' && node.path) {
      e.preventDefault()
      onRename(node.path)
    } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && node.folder && node.children.length) {
      const open = expanded.has(node.folder)
      if ((e.key === 'ArrowRight') !== open) toggle(node.folder)
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const rows = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('.tree-title')]
      const at = rows.indexOf(row.querySelector('.tree-title') as HTMLElement)
      rows[at + (e.key === 'ArrowDown' ? 1 : -1)]?.focus()
    }
  }

  const renderNode = (node: PageNode, depth: number): ReactNode => {
    const id = node.path ?? `dir:${node.folder}`
    const open = node.folder ? expanded.has(node.folder) : false
    const hasChildren = node.children.length > 0
    const active = view === 'note' && node.path !== null && node.path === selected
    const folderOf = (p: string) => p.replace(/\.(md|base)$/i, '')
    const icon = node.path ? icons.get(node.path) : undefined
    const Fallback = defaultIcon(node, open)
    return (
      <div key={id} className="tree-branch" role="treeitem" aria-expanded={hasChildren ? open : undefined}>
        <div
          className={`tree-row ${active ? 'is-active' : ''} ${dropTarget === id ? 'is-drop' : ''} ${hasChildren ? 'has-children' : ''}`}
          style={{ paddingLeft: 6 + depth * 14 }}
          data-node={id}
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
            className="tree-toggle"
            tabIndex={-1}
            onClick={() => (hasChildren && node.folder ? toggle(node.folder) : node.path ? onSelect(node.path) : null)}
            aria-label={hasChildren ? (open ? tr('tree.collapse') : tr('tree.expand')) : undefined}
          >
            <span className="tree-glyph">
              <PageGlyph icon={icon} fallback={Fallback} size={16} />
            </span>
            {hasChildren ? (
              <span className="tree-chevron">{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</span>
            ) : null}
          </button>
          <button
            type="button"
            className="tree-title"
            onMouseDown={(e) => e.currentTarget.focus()}
            onClick={() => (node.path ? onSelect(node.path) : node.folder && toggle(node.folder))}
            title={node.path ?? node.folder ?? ''}
          >
            <span className="tree-name">{node.name}</span>
            {dirtyPaths.has(node.path ?? '') ? <span className="dirty-dot" title={tr('status.dirty')} /> : null}
          </button>
          <span className="tree-actions">
            <button
              type="button"
              tabIndex={-1}
              title={tr('tree.more')}
              onClick={(e) => {
                e.stopPropagation()
                const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
                setMenu({ x: r.left, y: r.bottom + 4, node })
              }}
            >
              <MoreHorizontal size={15} />
            </button>
            <button
              type="button"
              tabIndex={-1}
              title={tr('tree.addChild')}
              onClick={() => {
                if (node.folder) setExpanded((prev) => new Set([...prev, node.folder!]))
                onNew(dropFolder(node, tree))
              }}
            >
              <Plus size={15} />
            </button>
          </span>
        </div>
        {open && hasChildren ? <div role="group">{node.children.map((c) => renderNode(c, depth + 1))}</div> : null}
      </div>
    )
  }

  const tagRows = useMemo(() => tags.slice().sort((a, b) => a.tag.localeCompare(b.tag)), [tags])
  // las favoritas que existen (una borrada vuelve a aparecer si se restaura)
  const favoriteNodes = useMemo(
    () => favorites.map((p) => findNode(tree, p)).filter((n): n is PageNode => n !== null && n.path !== null),
    [favorites, tree],
  )

  const navItem = (icon: ReactNode, label: string, onClick: () => void, active = false, extra?: ReactNode) => (
    <button type="button" className={`sb-item ${active ? 'is-active' : ''}`} onClick={onClick}>
      <span className="sb-item-icon">{icon}</span>
      <span className="sb-item-label">{label}</span>
      {extra}
    </button>
  )

  const sectionHeader = (id: string, label: I18nKey, actions?: ReactNode, drop?: ReturnType<typeof dropProps>) => {
    const collapsed = collapsedSections.has(id)
    return (
      <div className={`sb-section ${dropTarget === `section:${id}` ? 'is-drop' : ''}`} {...(drop ?? {})}>
        <button type="button" className="sb-section-title" onClick={() => toggleSection(id)} aria-expanded={!collapsed}>
          {tr(label)}
          <span className="sb-section-chevron">{collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}</span>
        </button>
        <span className="sb-section-actions">{actions}</span>
      </div>
    )
  }

  const menuNode = menu?.node
  return (
    <aside className="sidebar" aria-label={tr('sidebar.label')}>
      <header className="sb-top" data-tauri-drag-region>
        <ProjectSwitcher name={projectName} actions={project} tr={tr} />
        <button type="button" className="sb-icon-btn sb-collapse" onClick={onCollapse} title={tr('sidebar.collapse')}>
          <ChevronsLeft size={18} />
        </button>
        <button type="button" className="sb-icon-btn" onClick={() => onNew('')} title={`${tr('sidebar.new')} (Ctrl+N)`}>
          <SquarePen size={17} />
        </button>
      </header>

      <button type="button" className="sb-search" onClick={onSearch}>
        <Search size={15} />
        <span className="sb-search-label">{tr('sidebar.search')}</span>
        <kbd>Ctrl+K</kbd>
      </button>

      <nav className="sb-nav">
        {/* como en Notion: «Inicio» y, en la misma fila, los accesos opcionales solo con icono */}
        <div className="sb-home-row">
          {navItem(<House size={16} />, tr('nav.home'), onHome, view === 'home')}
          <span className="sb-quick">
            {sidebar.journal ? (
              <button type="button" className="sb-icon-btn" title={tr('nav.journal')} aria-label={tr('nav.journal')} onClick={onJournal}>
                <CalendarDays size={16} />
              </button>
            ) : null}
            {sidebar.journal && sidebar.calendar ? (
              <span className="sb-popover-anchor" ref={calendarRef}>
                <button
                  type="button"
                  className={`sb-icon-btn ${calendarOpen ? 'is-active' : ''}`}
                  title={tr('sidebar.calendar')}
                  aria-label={tr('sidebar.calendar')}
                  onClick={() => {
                    if (calendarOpen) return setCalendarOpen(false)
                    const item = calendarRef.current?.getBoundingClientRect()
                    const side = calendarRef.current?.closest('.sidebar')?.getBoundingClientRect()
                    if (!item || !side) return
                    const narrow = side.right + 280 > window.innerWidth
                    setCalendarAt(narrow ? { top: item.bottom + 4, left: Math.max(8, item.right - 264) } : { top: item.top, left: side.right + 8 })
                  }}
                >
                  <CalendarIcon size={16} />
                </button>
                {calendarAt ? (
                  <div className="sb-popover" style={calendarAt}>
                    {calendar(() => setCalendarOpen(false))}
                  </div>
                ) : null}
              </span>
            ) : null}
            {sidebar.tasks ? (
              <button
                type="button"
                className={`sb-icon-btn ${view === 'tasks' ? 'is-active' : ''}`}
                title={tr('nav.tasks')}
                aria-label={tr('nav.tasks')}
                onClick={onTasks}
              >
                <ListChecks size={16} />
              </button>
            ) : null}
            {sidebar.graph ? (
              <button
                type="button"
                className={`sb-icon-btn ${view === 'graph' ? 'is-active' : ''}`}
                title={`${tr('nav.graph')} (Ctrl+G)`}
                aria-label={tr('nav.graph')}
                onClick={onGraph}
              >
                <Waypoints size={16} />
              </button>
            ) : null}
          </span>
        </div>
      </nav>

      <div className="sb-scroll">
        {favoriteNodes.length > 0 ? (
          <>
            {sectionHeader('favorites', 'sidebar.favorites')}
            {!collapsedSections.has('favorites') ? (
              <div className="tree" role="tree" onKeyDown={onTreeKey}>
                {favoriteNodes.map((n) => renderNode(n, 0))}
              </div>
            ) : null}
          </>
        ) : null}
        {sectionHeader(
          'pages',
          'sidebar.pages',
          <button type="button" className="sb-icon-btn sb-mini" title={tr('sidebar.new')} onClick={() => onNew('')}>
            <Plus size={14} />
          </button>,
          dropProps('section:pages', '', (p) => !p.includes('/')),
        )}
        {!collapsedSections.has('pages') ? (
          tree.length === 0 ? (
            <button type="button" className="sb-empty" onClick={() => onNew('')}>
              <Plus size={14} /> {tr('sidebar.firstPage')}
            </button>
          ) : (
            <div className="tree" role="tree" onKeyDown={onTreeKey}>
              {tree.map((n) => renderNode(n, 0))}
            </div>
          )
        ) : null}

        {sidebar.tags && tagRows.length > 0 ? (
          <>
            {sectionHeader('tags', 'sidebar.tags')}
            {!collapsedSections.has('tags') ? (
              <div className="tag-list">
                {tagRows.map((t) => (
                  <button
                    key={t.tag}
                    type="button"
                    className={`sb-item sb-tag ${activeTag === t.tag && view === 'tag' ? 'is-active' : ''}`}
                    onClick={() => onTag(t.tag)}
                  >
                    <span className="sb-item-icon">
                      <Hash size={14} />
                    </span>
                    <span className="sb-item-label">{t.tag}</span>
                    <span className="sb-count">{t.count}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </>
        ) : null}
      </div>

      <footer className="sb-bottom">
        <SyncRow sync={sync} onOpen={onSync} tr={tr} />
        {navItem(<Trash2 size={16} />, tr('trash.title'), onTrash)}
        {navItem(<Settings size={16} />, tr('settings.title'), onSettings)}
      </footer>

      {menu && menuNode ? (
        <div className="context-menu" style={{ left: menu.x, top: menu.y }} role="menu">
          <button role="menuitem" onClick={() => onNew(dropFolder(menuNode, tree))}>
            <Plus size={15} /> {tr('tree.addChild')}
          </button>
          {menuNode.path ? (
            <>
              <button role="menuitem" onClick={() => onRename(menuNode.path!)}>
                <Pencil size={15} /> {tr('menu.rename')}
                <kbd>F2</kbd>
              </button>
              {!/\.base$/i.test(menuNode.path) ? (
                <button
                  role="menuitem"
                  onClick={(e) => onPickIcon(menuNode.path!, (e.currentTarget as HTMLElement).getBoundingClientRect())}
                >
                  <Smile size={15} /> {tr('icon.change')}
                </button>
              ) : null}
              <button role="menuitem" onClick={() => onToggleFavorite(menuNode.path!)}>
                {favorites.includes(menuNode.path) ? <StarOff size={15} /> : <Star size={15} />}
                {tr(favorites.includes(menuNode.path) ? 'favorites.remove' : 'favorites.add')}
              </button>
              <button role="menuitem" onClick={() => onCopyLink(menuNode.path!)}>
                <Copy size={15} /> {tr('menu.copyLink')}
              </button>
              <button role="menuitem" onClick={() => onHistory(menuNode.path!)}>
                <History size={15} /> {tr('menu.history')}
              </button>
              {menuNode.path.includes('/') ? (
                <button role="menuitem" onClick={() => onMovePage(menuNode.path!, '')}>
                  <CornerLeftUp size={15} /> {tr('tree.toRoot')}
                </button>
              ) : null}
            </>
          ) : null}
          <div className="context-sep" />
          <button role="menuitem" className="is-danger" onClick={() => onDelete(menuNode)}>
            <Trash2 size={15} /> {tr('menu.delete')}
            <kbd>Supr</kbd>
          </button>
        </div>
      ) : null}
    </aside>
  )
}

export { countPages }
