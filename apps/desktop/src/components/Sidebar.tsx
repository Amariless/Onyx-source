import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  AppWindow,
  Calendar as CalendarIcon,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  ChevronsLeft,
  Copy,
  CopyPlus,
  FolderInput,
  X,
  FilePlus2,
  FileText,
  FileType2,
  Hash,
  FileDown,
  History,
  House,
  KanbanSquare,
  LayoutGrid,
  LayoutTemplate,
  ListChecks,
  MoreHorizontal,
  Pencil,
  Plus,
  Rows3,
  Search,
  Settings,
  Smile,
  SquarePen,
  Star,
  StarOff,
  Table2,
  Trash2,
  Waypoints,
  Crosshair,
  Undo2,
} from 'lucide-react'
import {
  ancestorsOf,
  baseName,
  childFolderOf,
  findNode,
  type IconChoice,
  type PageNode,
  type SidebarConfig,
  type SidebarSection,
  type TagCount,
} from '@onyx/format'
import type { I18nKey } from '@onyx/i18n'
import { PageGlyph, type PageIconData } from '../icons'
import type { SyncController } from '../useSync'
import { ProjectSwitcher, type ProjectActions } from './ProjectSwitcher'
import { SyncRow } from './SyncRow'
import { closeOutside, currentOpener, useOutsideClose } from './popover'
import { blockDrag } from '../blockDrag'
import { haptic, isMobile } from '../platform'
import { pendingFocus } from '../editorBridge'

export type MainView = 'home' | 'note' | 'tasks' | 'tag' | 'graph' | 'folder'

/** Qué se crea desde el botón «Nuevo» de arriba (además de páginas y secciones). */
export type NewKind = 'base' | 'kanban' | 'template'

/** A quién se le cambia el icono. */
export type IconTarget = { kind: 'page'; path: string } | { kind: 'folder'; path: string } | { kind: 'project' }

interface Props {
  projectName: string
  projectIcon: IconChoice | null
  project: ProjectActions
  tree: PageNode[]
  icons: ReadonlyMap<string, PageIconData>
  folderIcons: Readonly<Record<string, IconChoice>>
  selected: string | null
  view: MainView
  onSelect: (path: string) => void
  onOpenFolder: (folder: string) => void
  /** Página nueva dentro de `dir` ('' = raíz), en la sección `section` (null = «Páginas») */
  onNew: (dir: string, section?: string | null) => void
  onNewKind: (kind: NewKind) => void
  /** Pide borrar (la app confirma) */
  onDelete: (node: PageNode) => void
  /** Igual, con varias páginas elegidas (Ctrl/Mayús + clic) */
  onDeleteMany: (nodes: PageNode[]) => void
  /** Renombra en la propia línea; false si no se pudo (nombre ocupado) */
  onRenamePage: (path: string, title: string) => Promise<boolean>
  /** Igual, para una carpeta sin página */
  onRenameFolder: (folder: string, name: string) => Promise<boolean>
  /** Ruta de una página recién creada: se renombra en su línea */
  renameRequest: string | null
  onRenameRequestDone: () => void
  onHistory: (path: string) => void
  /** «Exportar…» de una página */
  onExport: (node: PageNode) => void
  onMovePage: (path: string, toDir: string) => void
  /** «Mover a…»: elegir el destino en un diálogo */
  onMoveTo: (paths: string[]) => void
  /** Copia de la página junto a ella */
  onDuplicate: (path: string) => void
  /** Abre la página en una pestaña nueva (en el móvil no hay pestañas) */
  onOpenInTab?: (path: string) => void
  onMovePages: (paths: string[], toDir: string) => void
  /** Nuevo orden de las páginas de una carpeta; `move`: páginas que llegan de otra carpeta */
  onReorder: (dir: string, names: string[], move?: string[]) => void
  /** Cambiar el icono de una página o carpeta (abre el selector) */
  onPickIcon: (target: IconTarget, anchor: DOMRect) => void
  onCopyLink: (path: string) => void
  /** Páginas favoritas (sección propia arriba) */
  favorites: string[]
  onToggleFavorite: (path: string) => void
  /** Secciones propias y nombre de la sección por defecto */
  sections: SidebarSection[]
  pagesName: string | null
  /** Lugar de «Páginas» entre las secciones (null = al final) */
  pagesAt: number | null
  onSaveSections: (sections: SidebarSection[], pages?: { name?: string | null; at?: number | null }) => void
  /** Soltar páginas sobre una sección (null = «Páginas») */
  onDropToSection: (paths: string[], section: string | null) => void
  /** Abre la papelera */
  onTrash: () => void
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
  /** Rama enfocada (como «hoisting» en Trilium): solo se ve esta página y lo que cuelga de ella */
  hoisted?: { path: string; name: string; icon: ReactNode } | null
  onHoist?: (path: string | null) => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

const DRAG_TYPE = 'application/x-onyx-page'
/** Arrastrar una sección (para reordenarlas) */
const SECTION_DRAG = 'application/x-onyx-section'
const nodeId = (n: PageNode) => n.path ?? `dir:${n.folder}`

/**
 * Líneas que se pintan de cada nivel del árbol antes de «Mostrar más»: con
 * miles de páginas en una carpeta (o en la raíz) pintarlas todas congelaba la
 * ventana varios segundos y llenaba la memoria.
 */
const TREE_CHUNK = 200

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

/**
 * Línea junto a la que cae algo soltado en un hueco de la barra lateral: la
 * más cercana de su bloque (o de todos, si está cerca), antes o después de ella.
 */
function nearestRow(scroll: HTMLElement, clientY: number, target: HTMLElement): { id: string; side: 'before' | 'after' } | null {
  const block = target.closest('.sb-block')
  const rows = [...(block ?? scroll).querySelectorAll<HTMLElement>('.tree-row[data-node]')]
  let best: { id: string; side: 'before' | 'after'; d: number } | null = null
  for (const row of rows) {
    const r = row.getBoundingClientRect()
    const d = clientY < r.top ? r.top - clientY : clientY > r.bottom ? clientY - r.bottom : 0
    if (!best || d < best.d) best = { id: row.dataset.node!, side: clientY < r.top + r.height / 2 ? 'before' : 'after', d }
  }
  // dentro de un bloque cuenta su línea más cercana; fuera, solo si está al lado
  return best && (block || best.d <= 14) ? { id: best.id, side: best.side } : null
}

/** Carpeta donde caen las páginas soltadas sobre `node`. */
const dropFolder = (node: PageNode, tree: PageNode[]) => (node.path ? childFolderOf(node.path, tree) : node.folder ?? '')

const countPages = (nodes: PageNode[]): number => nodes.reduce((n, c) => n + (c.path ? 1 : 0) + countPages(c.children), 0)

const newSectionId = () => `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

type AnyFn = (...args: unknown[]) => unknown

/**
 * La barra lateral solo se redibuja cuando cambian sus datos (árbol, iconos,
 * página abierta…), no en cada render de la app («Guardando…», «Guardado»):
 * las funciones que recibe se cambian por unas fijas que llaman a la última.
 * Con miles de páginas, redibujarla en cada cambio se notaba al escribir.
 * `tr` no: cambia con el idioma y se usa al dibujar.
 */
export function Sidebar(props: Props) {
  const latest = useRef(props)
  latest.current = props
  const fixed = useRef(new Map<string, AnyFn>()).current
  const fn = (key: string, get: (p: Props) => unknown): AnyFn => {
    let f = fixed.get(key)
    if (!f) {
      f = (...args) => (get(latest.current) as AnyFn)(...args)
      fixed.set(key, f)
    }
    return f
  }
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(props)) {
    out[k] = typeof v === 'function' && k !== 'tr' ? fn(k, (p) => p[k as keyof Props]) : v
  }
  const { current, list } = props.project
  out.project = useMemo(
    () => {
      const p: Record<string, unknown> = { current, list }
      for (const [k, v] of Object.entries(latest.current.project)) {
        if (typeof v === 'function') p[k] = fn(`project.${k}`, (x) => x.project[k as keyof ProjectActions])
      }
      return p
    },
    // las funciones son fijas: solo cuentan los datos
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [current, list],
  )
  return <SidebarView {...(out as unknown as Props)} />
}

const SidebarView = memo(function SidebarView(props: Props) {
  const { projectName, projectIcon, project, tree, icons, folderIcons, selected, view } = props
  const { onSelect, onOpenFolder, onNew, onNewKind, onDelete, onRenamePage, onRenameFolder, renameRequest, onRenameRequestDone } = props
  const { onReorder, onDeleteMany, onMovePages } = props
  const { onHistory, onExport, onMovePage, onMoveTo, onDuplicate, onOpenInTab, onPickIcon, onCopyLink, favorites, onToggleFavorite, sections, pagesName, pagesAt } = props
  const { onSaveSections, onDropToSection, onTrash, vaultRoot, sidebar, onSearch, onHome, onJournal } = props
  const { onTasks, onGraph, calendar, tags, activeTag, onTag, sync, onSync, onSettings, onCollapse, tr } = props
  const treeKey = `onyx.tree:${vaultRoot}`
  const sectionsKey = `onyx.sections:${vaultRoot}`
  const [expanded, setExpanded] = useState<Set<string>>(() => load(treeKey, []))
  /** Cuántas líneas se ven de cada nivel largo (carpeta o sección) */
  const [shown, setShown] = useState<Map<string, number>>(() => new Map())
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(() => load(sectionsKey, ['tags']))
  const [menu, setMenu] = useState<{ x: number; y: number; node: PageNode } | null>(null)
  const [sectionMenu, setSectionMenu] = useState<{ x: number; y: number; id: string | null } | null>(null)
  const [newMenu, setNewMenu] = useState<DOMRect | null>(null)
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  // reordenar: soltar en el borde de arriba o de abajo de una página la deja
  // antes o después de ella (en el centro, dentro, como subpágina)
  const [dropEdge, setDropEdge] = useState<{ id: string; side: 'before' | 'after' } | null>(null)
  const dragging = useRef<string | null>(null)
  /** Páginas elegidas con Ctrl/Mayús + clic (ids de las líneas) */
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const pickAnchor = useRef<string | null>(null)
  /** Todas las que se arrastran (las elegidas, si se arrastra una de ellas) */
  const draggingMany = useRef<string[]>([])
  const pickedNodes = (): PageNode[] => [...picked].map((id) => nodeById(id)).filter((n): n is PageNode => !!n)
  /** Rutas que lleva un arrastre (la soltada y, si era de las elegidas, las demás) */
  const draggedPaths = (e: React.DragEvent): string[] => {
    const path = e.dataTransfer.getData(DRAG_TYPE)
    if (!path) return []
    return draggingMany.current.includes(path) ? draggingMany.current : [path]
  }
  /** Carpeta y hermanas de un nodo del árbol */
  const placeOf = (target: PageNode): { dir: string; siblings: PageNode[] } | null => {
    const walk = (nodes: PageNode[], dir: string): { dir: string; siblings: PageNode[] } | null => {
      if (nodes.includes(target)) return { dir, siblings: nodes }
      for (const n of nodes) {
        const hit = n.children.length ? walk(n.children, n.folder ?? '') : null
        if (hit) return hit
      }
      return null
    }
    return walk(tree, '')
  }
  const reorderAt = (target: PageNode, side: 'before' | 'after', paths: string[]) => {
    const place = placeOf(target)
    // ni junto a sí misma ni entre sus propias subpáginas
    const inside = target.path ?? target.folder ?? ''
    const moving = paths.filter((p) => p !== target.path && !inside.startsWith(`${p.replace(/\.(md|base|pdf)$/i, '')}/`))
    if (!place || moving.length === 0) return
    const nameOf = (p: string) => baseName(p).replace(/\.(md|base|pdf)$/i, '')
    const here = new Set(place.siblings.flatMap((s) => (s.path && moving.includes(s.path) ? [s.name.toLowerCase()] : [])))
    const names = place.siblings.map((s) => s.name).filter((n) => !here.has(n.toLowerCase()))
    const at = names.findIndex((n) => n === target.name)
    names.splice(side === 'before' ? at : at + 1, 0, ...moving.map(nameOf))
    onReorder(
      place.dir,
      names,
      moving.filter((p) => !place.siblings.some((s) => s.path === p)),
    )
    // en el primer nivel, además, pasa a la sección de la página de al lado
    if (place.dir === '') {
      const section = sections.find((s) => s.items.includes(nodeId(target)))?.id ?? null
      const elsewhere = moving.filter((p) => (sections.find((s) => s.items.includes(p))?.id ?? null) !== section)
      if (elsewhere.length) onDropToSection(elsewhere, section)
    }
  }
  /** Sección sobre la que se arrastra otra (y de qué lado caería) */
  const [sectionDrop, setSectionDrop] = useState<{ id: string; side: 'before' | 'after' } | null>(null)
  /** Línea (o sección) que se está renombrando en su sitio */
  const [editing, setEditing] = useState<{ id: string; value: string; error?: boolean } | null>(null)
  /** Calendario abierto: posición (flota a la derecha de la barra lateral) */
  const [calendarAt, setCalendarAt] = useState<{ top: number; left: number } | null>(null)
  const calendarOpen = calendarAt !== null
  const setCalendarOpen = (open: boolean) => setCalendarAt(open ? calendarAt : null)
  const calendarRef = useRef<HTMLDivElement>(null)
  const calendarPopRef = useRef<HTMLDivElement>(null)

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
    // y a la vista (tras desplegar): puede estar también en favoritas
    window.setTimeout(() => {
      const rows = [...document.querySelectorAll<HTMLElement>(`.tree-row[data-node="${CSS.escape(selected)}"]`)]
      const box = rows[0]?.closest('.sb-scroll')?.getBoundingClientRect()
      const seen = (r: DOMRect) => !!box && r.top >= box.top && r.bottom <= box.bottom
      if (box && !rows.some((r) => seen(r.getBoundingClientRect()))) rows.at(-1)?.scrollIntoView({ block: 'center' })
    })
    // solo al cambiar de nota o de árbol
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, tree])

  // Página recién creada: se escribe su nombre en su línea (sin abrirla)
  useEffect(() => {
    const target = renameRequest ? findNode(tree, renameRequest) : null
    if (!renameRequest || !target) return
    const need = ancestorsOf(tree, renameRequest).filter((f) => !expanded.has(f))
    if (need.length) setExpanded((prev) => new Set([...prev, ...need]))
    setEditing({ id: renameRequest, value: target.name })
    onRenameRequestDone()
    // solo cuando llega la petición (y el árbol ya tiene la página)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renameRequest, tree])

  // clic fuera cierra los menús contextuales y el calendario
  useEffect(() => {
    if (!menu && !sectionMenu) return
    const opener = currentOpener()
    const close = () => {
      setMenu(null)
      setSectionMenu(null)
    }
    // en captura: la zona de arrastre de la ventana no deja pasar el evento
    const down = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest('.context-menu')) closeOutside(e, opener, close)
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('click', close)
    window.addEventListener('keydown', esc)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('click', close)
      window.removeEventListener('keydown', esc)
      window.removeEventListener('blur', close)
    }
  }, [menu, sectionMenu])
  useEffect(() => {
    if (!calendarOpen) return
    const close = (e: MouseEvent) => {
      const t = e.target as Node
      if (!calendarRef.current?.contains(t) && !calendarPopRef.current?.contains(t)) setCalendarOpen(false)
    }
    window.addEventListener('pointerdown', close, true)
    return () => window.removeEventListener('pointerdown', close, true)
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

  const dropProps = (id: string, onDropPaths: (paths: string[]) => void) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG_TYPE)) return
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'move'
      setDropEdge(null)
      setDropTarget(id)
    },
    onDragLeave: () => setDropTarget((t) => (t === id ? null : t)),
    onDrop: (e: React.DragEvent) => {
      const paths = draggedPaths(e)
      setDropTarget(null)
      if (paths.length === 0) return
      e.preventDefault()
      e.stopPropagation()
      setPicked(new Set())
      onDropPaths(paths)
    },
  })

  /** Nodo por su id (para el teclado sobre la fila enfocada). */
  const nodeById = (id: string): PageNode | null => {
    const walk = (nodes: PageNode[]): PageNode | null => {
      for (const n of nodes) {
        if (nodeId(n) === id) return n
        const hit = walk(n.children)
        if (hit) return hit
      }
      return null
    }
    return walk(tree)
  }

  /**
   * Móvil: mantener pulsada una página y, sin soltar, moverla la recoloca
   * (antes o después de otra, o dentro si se suelta en su centro). Soltar
   * sin moverse abre su menú, como la pulsación larga de siempre. El
   * arrastrar de HTML no funciona con el dedo en Android.
   */
  const [touchDrag, setTouchDrag] = useState<{ name: string; x: number; y: number } | null>(null)
  /** Hay un dedo sobre una página (su pulsación larga la lleva touchHoldRow) */
  const holding = useRef(false)
  const touchHoldRow = (e: React.PointerEvent<HTMLDivElement>, node: PageNode, id: string) => {
    if (!node.path || editing) return
    const path = node.path
    const sx = e.clientX
    const sy = e.clientY
    const pid = e.pointerId
    const scroll = e.currentTarget.closest<HTMLElement>('.sb-scroll')
    let held = false
    let moved = false
    let target: { id: string; side: 'before' | 'after' | null } | null = null
    let last = { x: sx, y: sy }
    let auto = 0
    holding.current = true
    const own = (n: PageNode) => n.path === path || (n.path ?? n.folder ?? '').startsWith(`${path.replace(/\.(md|base|pdf)$/i, '')}/`)
    const aim = (x: number, y: number) => {
      const row = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('.tree-row[data-node]')
      const n = row ? nodeById(row.dataset.node!) : null
      if (!row || !n || n.path === path) {
        target = null
        setDropEdge(null)
        setDropTarget(null)
        return
      }
      const r = row.getBoundingClientRect()
      const f = (y - r.top) / r.height
      const side = f < 0.3 ? 'before' : f > 0.7 ? 'after' : null
      target = { id: row.dataset.node!, side: own(n) ? null : side }
      if (target.side) {
        setDropTarget(null)
        setDropEdge({ id: target.id, side: target.side })
      } else {
        setDropEdge(null)
        setDropTarget(own(n) ? null : target.id)
      }
    }
    // cerca del borde de arriba o de abajo, la lista se desplaza sola
    const edgeScroll = () => {
      if (!scroll || !moved) return
      const r = scroll.getBoundingClientRect()
      const d = last.y < r.top + 48 ? -8 : last.y > r.bottom - 48 ? 8 : 0
      if (d) {
        scroll.scrollTop += d
        aim(last.x, last.y)
      }
      auto = requestAnimationFrame(edgeScroll)
    }
    const timer = window.setTimeout(() => {
      held = true
      document.body.dataset.rowDrag = '1'
      haptic()
    }, 380)
    // mientras se sostiene, el dedo no desplaza la lista
    const noScroll = (ev: TouchEvent) => {
      if (held) ev.preventDefault()
    }
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pid) return
      last = { x: ev.clientX, y: ev.clientY }
      if (!held) {
        // se movió antes de tiempo: es desplazar la lista, no coger la página
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) > 8) stop()
        return
      }
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return
      if (!moved) {
        moved = true
        auto = requestAnimationFrame(edgeScroll)
      }
      setTouchDrag({ name: node.name, x: ev.clientX, y: ev.clientY })
      aim(ev.clientX, ev.clientY)
    }
    const stop = () => {
      window.clearTimeout(timer)
      cancelAnimationFrame(auto)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', stop)
      window.removeEventListener('touchmove', noScroll)
      holding.current = false
      setTouchDrag(null)
      setDropEdge(null)
      setDropTarget(null)
      // el gesto de cerrar el cajón (App.tsx) mira esto al soltar
      window.setTimeout(() => delete document.body.dataset.rowDrag, 0)
    }
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pid) return
      const drop = target
      stop()
      if (!held) return
      if (!moved) {
        if (!picked.has(id)) setPicked(new Set())
        setMenu({ x: sx, y: sy, node })
        return
      }
      const over = drop ? nodeById(drop.id) : null
      if (!over) return
      setPicked(new Set())
      if (drop!.side) reorderAt(over, drop!.side, [path])
      else {
        const folder = dropFolder(over, tree)
        if (!own(over) && folder !== path.replace(/\.(md|base|pdf)$/i, '')) onMovePages([path], folder)
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', stop)
    window.addEventListener('touchmove', noScroll, { passive: false })
  }

  const startRename = (node: PageNode) => setEditing({ id: nodeId(node), value: node.name })

  /** `refocus` (con Enter): el foco vuelve a la línea; otro Enter abre la página. */
  const commitRename = async (refocus = false) => {
    if (!editing) return
    const value = editing.value.trim()
    if (editing.id.startsWith('section:')) {
      const id = editing.id.slice('section:'.length)
      setEditing(null)
      if (!value) return
      if (id === 'pages') onSaveSections(sections, { name: value })
      else onSaveSections(sections.map((s) => (s.id === id ? { ...s, name: value } : s)))
      return
    }
    const node = nodeById(editing.id)
    const back = (name: string) => {
      if (!refocus || !node?.path) return
      const dir = node.path.includes('/') ? node.path.slice(0, node.path.lastIndexOf('/') + 1) : ''
      const ext = /\.\w+$/.exec(node.path)?.[0] ?? ''
      window.setTimeout(() => document.querySelector<HTMLElement>(`.tree-row[data-node="${CSS.escape(dir + name + ext)}"]`)?.focus())
    }
    if (!node || !value || value === node.name) {
      setEditing(null)
      if (node) back(node.name)
      return
    }
    const ok = node.path ? await onRenamePage(node.path, value) : node.folder ? await onRenameFolder(node.folder, value) : false
    if (ok) {
      setEditing(null)
      back(value)
    } else setEditing({ ...editing, error: true })
  }

  // Supr borra la página de la fila elegida y F2 la renombra; en cuanto el
  // foco va a otra cosa (cualquier clic fuera del árbol), dejan de aplicar.
  const onTreeKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return
    const row = (e.target as HTMLElement).closest<HTMLElement>('[data-node]')
    if (!row) return
    const node = nodeById(row.dataset.node ?? '')
    if (!node) return
    if (e.key === 'Delete') {
      e.preventDefault()
      if (picked.size > 1 && picked.has(nodeId(node))) onDeleteMany(pickedNodes())
      else onDelete(node)
    } else if (e.key === 'Escape' && picked.size) {
      e.preventDefault()
      setPicked(new Set())
    } else if (e.key === 'F2') {
      e.preventDefault()
      startRename(node)
    } else if (e.key === 'Enter' && e.target === row) {
      e.preventDefault()
      if (view === 'note' && node.path === selected) document.querySelector<HTMLElement>('.ProseMirror')?.focus()
      else {
        pendingFocus.body = true
        openNode(node)
      }
    } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && node.folder && node.children.length) {
      const open = expanded.has(node.folder)
      if ((e.key === 'ArrowRight') !== open) toggle(node.folder)
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const scroll = row.closest('.sb-scroll')
      const rows = scroll ? [...scroll.querySelectorAll<HTMLElement>('.tree-row')] : []
      rows[rows.indexOf(row) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus()
    }
  }

  /** Abre lo que hay en la línea: la página (una carpeta sin página estrena la suya). */
  const openNode = (node: PageNode) => {
    if (node.path) onSelect(node.path)
    else if (node.folder) onOpenFolder(node.folder)
  }

  const renderNode = (node: PageNode, depth: number): ReactNode => {
    const id = nodeId(node)
    const open = node.folder ? expanded.has(node.folder) : false
    const hasChildren = node.children.length > 0
    const active = view === 'note' && node.path !== null && node.path === selected
    const folderOf = (p: string) => p.replace(/\.(md|base|pdf)$/i, '')
    const icon = node.path ? icons.get(node.path) : node.folder ? folderIcons[node.folder] : undefined
    const Fallback = node.path && /\.base$/i.test(node.path) ? Table2 : node.path && /\.pdf$/i.test(node.path) ? FileType2 : FileText
    const isEditing = editing?.id === id
    const iconTarget: IconTarget | null =
      node.path && /\.md$/i.test(node.path) ? { kind: 'page', path: node.path } : !node.path && node.folder ? { kind: 'folder', path: node.folder } : null
    return (
      <div key={id} className="tree-branch" role="treeitem" aria-label={node.name} aria-level={depth + 1} aria-selected={active || picked.has(id)} aria-expanded={hasChildren ? open : undefined}>
        <div
          className={`tree-row ${active ? 'is-active' : ''} ${picked.has(id) ? 'is-picked' : ''} ${dropTarget === id ? 'is-drop' : ''} ${dropEdge?.id === id ? `is-drop-${dropEdge.side}` : ''} ${hasChildren ? 'has-children' : ''}`}
          style={{ paddingLeft: 4 + depth * 14 }}
          data-node={id}
          tabIndex={-1}
          draggable={node.path !== null && !isEditing}
          // un clic en cualquier parte de la línea abre la página (y la deja
          // elegida: F2 la renombra, Supr la borra)
          onClick={(e) => {
            if (isEditing || (e.target as HTMLElement).closest('.tree-actions, .tree-glyph-btn, .tree-chevron-btn')) return
            e.currentTarget.focus()
            // Ctrl + clic elige o quita una; Mayús + clic, todas las de en medio
            if (e.ctrlKey || e.metaKey) {
              setPicked((prev) => {
                const next = new Set(prev)
                if (next.has(id)) next.delete(id)
                else next.add(id)
                return next
              })
              pickAnchor.current = id
              return
            }
            if (e.shiftKey) {
              const from = pickAnchor.current ?? selected
              const rows = [...(e.currentTarget.closest('.sb-scroll')?.querySelectorAll<HTMLElement>('.tree-row[data-node]') ?? [])].map((r) => r.dataset.node!)
              const a = from ? rows.indexOf(from) : -1
              const b = rows.indexOf(id)
              if (a !== -1 && b !== -1) {
                setPicked(new Set(rows.slice(Math.min(a, b), Math.max(a, b) + 1)))
                return
              }
            }
            setPicked(new Set())
            pickAnchor.current = id
            openNode(node)
          }}
          onDoubleClick={(e) => {
            if ((e.target as HTMLElement).closest('.tree-actions, .tree-glyph-btn, .tree-chevron-btn')) return
            startRename(node)
          }}
          // clic central: en una pestaña nueva
          onMouseDown={(e) => {
            if (e.button === 1 && node.path && onOpenInTab) e.preventDefault()
          }}
          onAuxClick={(e) => {
            if (e.button === 1 && node.path && onOpenInTab) onOpenInTab(node.path)
          }}
          onDragStart={(e) => {
            if (!node.path) return
            e.dataTransfer.setData(DRAG_TYPE, node.path)
            e.dataTransfer.effectAllowed = 'move'
            dragging.current = node.path
            draggingMany.current =
              picked.size > 1 && picked.has(id) ? pickedNodes().flatMap((n) => (n.path ? [n.path] : [])) : [node.path]
          }}
          onDragEnd={() => {
            dragging.current = null
            draggingMany.current = []
            setDropEdge(null)
            setDropTarget(null)
          }}
          onDragOver={(e: React.DragEvent<HTMLDivElement>) => {
            // bloques arrastrados desde el editor: entran en esta página
            if (blockDrag.current) {
              if (!node.path || !/\.md$/i.test(node.path) || node.path === blockDrag.current.from) return
              e.preventDefault()
              e.stopPropagation()
              e.dataTransfer.dropEffect = 'move'
              setDropEdge(null)
              setDropTarget(id)
              return
            }
            if (!e.dataTransfer.types.includes(DRAG_TYPE)) return
            e.preventDefault()
            e.stopPropagation()
            e.dataTransfer.dropEffect = 'move'
            const r = e.currentTarget.getBoundingClientRect()
            const y = (e.clientY - r.top) / r.height
            const moving = dragging.current
            // una página no se coloca junto a sí misma ni dentro de sus subpáginas
            const own = !!moving && (moving === node.path || (node.path ?? node.folder ?? '').startsWith(`${folderOf(moving)}/`))
            const side = y < 0.3 ? 'before' : y > 0.7 ? 'after' : null
            if (side && !own) {
              setDropTarget(null)
              setDropEdge((d) => (d?.id === id && d.side === side ? d : { id, side }))
            } else {
              setDropEdge((d) => (d?.id === id ? null : d))
              setDropTarget(id)
            }
          }}
          onDragLeave={() => {
            setDropTarget((t) => (t === id ? null : t))
            setDropEdge((d) => (d?.id === id ? null : d))
          }}
          onDrop={(e: React.DragEvent<HTMLDivElement>) => {
            if (blockDrag.current) {
              setDropTarget(null)
              if (!node.path || !/\.md$/i.test(node.path) || node.path === blockDrag.current.from) return
              e.preventDefault()
              e.stopPropagation()
              blockDrag.current.moveTo(node.path)
              return
            }
            const paths = draggedPaths(e)
            const edge = dropEdge?.id === id ? dropEdge.side : null
            setDropTarget(null)
            setDropEdge(null)
            dragging.current = null
            if (paths.length === 0) return
            e.preventDefault()
            e.stopPropagation()
            setPicked(new Set())
            if (edge) {
              reorderAt(node, edge, paths)
              return
            }
            const target = dropFolder(node, tree)
            // ni sobre sí misma ni dentro de sus propias subpáginas
            const ok = paths.filter((p) => p !== node.path && target !== folderOf(p) && !target.startsWith(`${folderOf(p)}/`))
            if (ok.length) onMovePages(ok, target)
          }}
          onPointerDown={(e) => {
            if (e.pointerType === 'touch' && isMobile()) touchHoldRow(e, node, id)
          }}
          onContextMenu={(e) => {
            e.preventDefault()
            // con el dedo, el menú lo abre touchHoldRow al soltar (si no se movió)
            if (holding.current) {
              e.stopPropagation()
              return
            }
            // fuera de las elegidas: el menú es solo de esta
            if (!picked.has(id)) setPicked(new Set())
            setMenu({ x: e.clientX, y: e.clientY, node })
          }}
        >
          <button
            type="button"
            className={`tree-chevron-btn ${hasChildren ? '' : 'is-empty'}`}
            tabIndex={-1}
            onClick={() => hasChildren && node.folder && toggle(node.folder)}
            aria-label={hasChildren ? (open ? tr('tree.collapse') : tr('tree.expand')) : undefined}
            aria-hidden={!hasChildren}
          >
            {hasChildren ? open ? <ChevronDown size={14} /> : <ChevronRight size={14} /> : null}
          </button>
          {/* el icono: un clic abre el selector de iconos */}
          <button
            type="button"
            className="tree-glyph-btn"
            tabIndex={-1}
            title={iconTarget ? tr('icon.change') : undefined}
            aria-label={iconTarget ? tr('icon.change') : node.name}
            onClick={(e) => {
              if (iconTarget) onPickIcon(iconTarget, e.currentTarget.getBoundingClientRect())
              else openNode(node)
            }}
          >
            <PageGlyph icon={icon} fallback={Fallback} size={16} />
          </button>
          {isEditing ? (
            <input
              autoFocus
              className={`tree-rename ${editing.error ? 'is-error' : ''}`}
              value={editing.value}
              placeholder={node.name}
              title={editing.error ? tr('error.exists') : undefined}
              onChange={(e) => setEditing({ id, value: e.target.value })}
              onFocus={(e) => e.currentTarget.select()}
              onBlur={() => void commitRename()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void commitRename(true)
                if (e.key === 'Escape') setEditing(null)
              }}
            />
          ) : (
            <span className="tree-title">
              <span className="tree-name">{node.name}</span>
            </span>
          )}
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
              className="tree-add"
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
        {open && hasChildren ? <div role="group">{renderLevel(`folder:${node.folder ?? id}`, node.children, depth + 1)}</div> : null}
      </div>
    )
  }

  /** Un nivel del árbol: las primeras líneas y «Mostrar más» (la página abierta se ve siempre). */
  const renderLevel = (key: string, list: PageNode[], depth: number): ReactNode => {
    let limit = shown.get(key) ?? TREE_CHUNK
    if (list.length > limit && selected) {
      const at = list.findIndex((n) => n.path === selected || (!!n.folder && selected.startsWith(`${n.folder}/`)))
      if (at >= limit) limit = at + 1
    }
    if (list.length <= limit) return list.map((n) => renderNode(n, depth))
    const rest = list.length - limit
    return (
      <>
        {list.slice(0, limit).map((n) => renderNode(n, depth))}
        <button
          type="button"
          className="tree-more"
          style={{ paddingLeft: 26 + depth * 14 }}
          onClick={() => setShown((m) => new Map(m).set(key, limit + TREE_CHUNK))}
        >
          {tr('tree.showMore', { n: Math.min(TREE_CHUNK, rest), rest })}
        </button>
      </>
    )
  }

  const tagRows = useMemo(() => tags.slice().sort((a, b) => a.tag.localeCompare(b.tag)), [tags])
  // las favoritas que existen (una borrada vuelve a aparecer si se restaura)
  const favoriteNodes = useMemo(
    () => favorites.map((p) => findNode(tree, p)).filter((n): n is PageNode => n !== null && n.path !== null),
    [favorites, tree],
  )
  // páginas de primer nivel repartidas en las secciones propias; el resto, en «Páginas»
  const bySection = useMemo(() => {
    const placed = new Set<string>()
    const out = new Map<string, PageNode[]>()
    for (const s of sections) {
      const nodes = s.items
        .map((key) => tree.find((n) => nodeId(n) === key))
        .filter((n): n is PageNode => !!n && !placed.has(nodeId(n)))
      nodes.forEach((n) => placed.add(nodeId(n)))
      out.set(s.id, nodes)
    }
    out.set(
      'pages',
      tree.filter((n) => !placed.has(nodeId(n))),
    )
    return out
  }, [sections, tree])

  /** Orden de los bloques: las secciones propias con «Páginas» en su sitio. */
  const blockOrder = useMemo(() => {
    const ids = sections.map((x) => x.id)
    ids.splice(Math.min(pagesAt ?? ids.length, ids.length), 0, 'pages')
    return ids
  }, [sections, pagesAt])

  const reorderSections = (moving: string, target: string, side: 'before' | 'after') => {
    if (moving === target) return
    const order = blockOrder.filter((x) => x !== moving)
    const at = order.indexOf(target) + (side === 'after' ? 1 : 0)
    order.splice(at, 0, moving)
    const byId = new Map(sections.map((x) => [x.id, x]))
    onSaveSections(
      order.filter((x) => x !== 'pages').map((x) => byId.get(x)!),
      { at: order.indexOf('pages') },
    )
  }

  const navItem = (icon: ReactNode, label: string, onClick: () => void, active = false, extra?: ReactNode) => (
    <button type="button" className={`sb-item ${active ? 'is-active' : ''}`} onClick={onClick}>
      <span className="sb-item-icon">{icon}</span>
      <span className="sb-item-label">{label}</span>
      {extra}
    </button>
  )

  const sectionHeader = (id: string, label: string, opts: { add?: () => void; editable?: boolean; drop?: ReturnType<typeof dropProps> } = {}) => {
    const collapsed = collapsedSections.has(id)
    const editingThis = editing?.id === `section:${id}`
    const sectionId = id === 'pages' ? null : id
    const reorderable = opts.editable && !editingThis
    return (
      <div
        className={`sb-section ${dropTarget === `section:${id}` ? 'is-drop' : ''} ${sectionDrop?.id === id ? `is-section-drop-${sectionDrop.side}` : ''}`}
        draggable={reorderable}
        onDragStart={
          reorderable
            ? (e) => {
                e.dataTransfer.setData(SECTION_DRAG, id)
                e.dataTransfer.effectAllowed = 'move'
              }
            : undefined
        }
        onDragOver={(e) => {
          if (reorderable && e.dataTransfer.types.includes(SECTION_DRAG)) {
            e.preventDefault()
            const r = e.currentTarget.getBoundingClientRect()
            setSectionDrop({ id, side: e.clientY < r.top + r.height / 2 ? 'before' : 'after' })
            return
          }
          opts.drop?.onDragOver(e)
        }}
        onDragLeave={() => {
          setSectionDrop((d) => (d?.id === id ? null : d))
          opts.drop?.onDragLeave()
        }}
        onDrop={(e) => {
          const moving = e.dataTransfer.getData(SECTION_DRAG)
          if (moving) {
            e.preventDefault()
            const side = sectionDrop?.side ?? 'before'
            setSectionDrop(null)
            reorderSections(moving, id, side)
            return
          }
          opts.drop?.onDrop(e)
        }}
        onContextMenu={
          opts.editable
            ? (e) => {
                e.preventDefault()
                setSectionMenu({ x: e.clientX, y: e.clientY, id: sectionId })
              }
            : undefined
        }
      >
        {editingThis ? (
          <input
            autoFocus
            className="tree-rename sb-section-rename"
            value={editing.value}
            onChange={(e) => setEditing({ id: `section:${id}`, value: e.target.value })}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={() => void commitRename()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void commitRename()
              if (e.key === 'Escape') setEditing(null)
            }}
          />
        ) : (
          <button
            type="button"
            className="sb-section-title"
            onClick={() => toggleSection(id)}
            onDoubleClick={opts.editable ? () => setEditing({ id: `section:${id}`, value: label }) : undefined}
            aria-expanded={!collapsed}
            title={opts.editable ? tr('section.hint') : undefined}
          >
            {label}
            <span className="sb-section-chevron">{collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}</span>
          </button>
        )}
        <span className="sb-section-actions">
          {opts.editable ? (
            <button
              type="button"
              className="sb-icon-btn sb-mini sb-section-more"
              title={tr('section.menu')}
              onClick={(e) => {
                e.stopPropagation()
                const r = e.currentTarget.getBoundingClientRect()
                setSectionMenu({ x: r.left, y: r.bottom + 4, id: sectionId })
              }}
            >
              <MoreHorizontal size={14} />
            </button>
          ) : null}
          {opts.add ? (
            <button type="button" className="sb-icon-btn sb-mini sb-section-add" title={tr('sidebar.new')} onClick={opts.add}>
              <Plus size={14} />
            </button>
          ) : null}
        </span>
      </div>
    )
  }

  /** Bloque de una sección (propia o «Páginas») con su árbol. */
  const sectionBlock = (id: string, label: string, nodes: PageNode[]) => {
    const sectionId = id === 'pages' ? null : id
    return (
      <div key={id} className="sb-block">
        {sectionHeader(id, label, {
          editable: true,
          add: () => onNew('', sectionId),
          drop: dropProps(`section:${id}`, (paths) => onDropToSection(paths, sectionId)),
        })}
        {!collapsedSections.has(id) ? (
          nodes.length === 0 ? (
            <button
              type="button"
              className={`sb-empty ${dropTarget === `empty:${id}` ? 'is-drop' : ''}`}
              onClick={() => onNew('', sectionId)}
              // soltar aquí una página la pasa a esta sección vacía
              {...dropProps(`empty:${id}`, (paths) => onDropToSection(paths, sectionId))}
            >
              <Plus size={14} />{' '}
              {dropTarget === `empty:${id}` ? tr('tree.dropSection') : id === 'pages' && tree.length === 0 ? tr('sidebar.firstPage') : tr('section.empty')}
            </button>
          ) : (
            <div className="tree" role="tree" onKeyDown={onTreeKey}>
              {renderLevel(`section:${id}`, nodes, 0)}
            </div>
          )
        ) : null}
      </div>
    )
  }

  const newMenuRef = useOutsideClose<HTMLDivElement>(() => setNewMenu(null), newMenu !== null)
  const addSection = () => {
    const id = newSectionId()
    onSaveSections([...sections, { id, name: tr('section.untitled'), items: [] }])
    setEditing({ id: `section:${id}`, value: tr('section.untitled') })
  }
  const pick = (fn: () => void) => () => {
    setNewMenu(null)
    fn()
  }

  const menuNode = menu?.node
  return (
    <aside className="sidebar" aria-label={tr('sidebar.label')}>
      <header className="sb-top" data-tauri-drag-region>
        <button type="button" className="sb-icon-btn sb-projects" onClick={project.onCloseProject} title={tr('project.all')}>
          <LayoutGrid size={16} />
        </button>
        <ProjectSwitcher name={projectName} icon={projectIcon} actions={project} tr={tr} />
        <button type="button" className="sb-icon-btn sb-collapse" onClick={onCollapse} title={tr('sidebar.collapse')}>
          <ChevronsLeft size={18} />
        </button>
        <button
          type="button"
          className={`sb-icon-btn ${newMenu ? 'is-active' : ''}`}
          data-popover-toggle
          onClick={(e) => setNewMenu(newMenu ? null : e.currentTarget.getBoundingClientRect())}
          title={tr('sidebar.newMenu')}
        >
          <SquarePen size={17} />
        </button>
      </header>
      {newMenu ? createPortal(
        <div ref={newMenuRef} className="context-menu" style={{ top: newMenu.bottom + 6, left: Math.max(8, newMenu.right - 240) }} role="menu">
          <button role="menuitem" onClick={pick(() => onNew(''))}>
            <FilePlus2 size={15} /> {tr('sidebar.new')}
            <kbd>Ctrl+N</kbd>
          </button>
          <button role="menuitem" onClick={pick(addSection)}>
            <Rows3 size={15} /> {tr('section.new')}
          </button>
          <div className="context-sep" />
          <button role="menuitem" onClick={pick(() => onNewKind('base'))}>
            <Table2 size={15} /> {tr('cmd.newBase')}
          </button>
          <button role="menuitem" onClick={pick(() => onNewKind('kanban'))}>
            <KanbanSquare size={15} /> {tr('cmd.newKanban')}
          </button>
          <button role="menuitem" onClick={pick(() => onNewKind('template'))}>
            <LayoutTemplate size={15} /> {tr('cmd.newFromTemplate')}
          </button>
        </div>,
        document.body,
      ) : null}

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
                {calendarAt
                  ? createPortal(
                      <div ref={calendarPopRef} className="sb-popover" style={calendarAt}>
                        {calendar(() => setCalendarOpen(false))}
                      </div>,
                      document.body,
                    )
                  : null}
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

      {props.hoisted ? (
        <div className="sb-hoist">
          <button type="button" className="sb-hoist-exit" onClick={() => props.onHoist?.(null)} title={tr('hoist.exit')}>
            <Undo2 size={14} /> {tr('hoist.exit')}
          </button>
          <button type="button" className="sb-hoist-page" onClick={() => onSelect(props.hoisted!.path)}>
            {props.hoisted.icon}
            <span>{props.hoisted.name}</span>
          </button>
        </div>
      ) : null}

      <div
        className={`sb-scroll ${dropTarget === 'root' ? 'is-drop-root' : ''}`}
        // soltar en un hueco: junto a la línea más cercana (antes o después de
        // ella); lejos de todas (el final de la lista), al primer nivel
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes(DRAG_TYPE) || (e.target as HTMLElement).closest('.tree-row, .sb-section, .sb-empty')) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          const near = nearestRow(e.currentTarget, e.clientY, e.target as HTMLElement)
          if (near) {
            setDropTarget(null)
            setDropEdge((d) => (d?.id === near.id && d.side === near.side ? d : near))
          } else {
            setDropEdge(null)
            setDropTarget('root')
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) {
            setDropTarget((t) => (t === 'root' ? null : t))
            setDropEdge(null)
          }
        }}
        onDrop={(e) => {
          if ((e.target as HTMLElement).closest('.tree-row, .sb-section, .sb-empty')) return
          const paths = draggedPaths(e)
          const edge = dropEdge
          setDropTarget(null)
          setDropEdge(null)
          if (paths.length === 0) return
          e.preventDefault()
          setPicked(new Set())
          const target = edge ? nodeById(edge.id) : null
          if (edge && target) reorderAt(target, edge.side, paths)
          else {
            const deep = paths.filter((p) => p.includes('/'))
            if (deep.length) onMovePages(deep, '')
          }
        }}
      >
        {favoriteNodes.length > 0 ? (
          <div className="sb-block">
            {sectionHeader('favorites', tr('sidebar.favorites'))}
            {!collapsedSections.has('favorites') ? (
              <div className="tree" role="tree" onKeyDown={onTreeKey}>
                {favoriteNodes.map((n) => renderNode(n, 0))}
              </div>
            ) : null}
          </div>
        ) : null}

        {blockOrder.map((id) =>
          id === 'pages'
            ? sectionBlock('pages', pagesName || tr('sidebar.pages'), bySection.get('pages') ?? [])
            : sectionBlock(id, sections.find((x) => x.id === id)?.name ?? '', bySection.get(id) ?? []),
        )}

        {sidebar.tags && tagRows.length > 0 ? (
          <div className="sb-block">
            {sectionHeader('tags', tr('sidebar.tags'))}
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
          </div>
        ) : null}
        <div className="sb-drop-space">{dropTarget === 'root' ? tr('tree.dropRoot') : null}</div>
      </div>

      <footer className="sb-bottom">
        <SyncRow sync={sync} onOpen={onSync} tr={tr} />
        <button type="button" className="sb-foot-btn" onClick={onTrash} title={tr('trash.title')} aria-label={tr('trash.title')}>
          <Trash2 size={17} />
        </button>
        <button type="button" className="sb-foot-btn" onClick={onSettings} title={tr('settings.title')} aria-label={tr('settings.title')}>
          <Settings size={17} />
        </button>
      </footer>

      {sectionMenu ? createPortal(
        <div className="context-menu" style={{ left: sectionMenu.x, top: sectionMenu.y }} role="menu">
          <button
            role="menuitem"
            onClick={() => {
              const id = sectionMenu.id ?? 'pages'
              const label = sectionMenu.id ? (sections.find((s) => s.id === sectionMenu.id)?.name ?? '') : pagesName || tr('sidebar.pages')
              setEditing({ id: `section:${id}`, value: label })
            }}
          >
            <Pencil size={15} /> {tr('section.rename')}
          </button>
          <button role="menuitem" onClick={() => onNew('', sectionMenu.id)}>
            <Plus size={15} /> {tr('sidebar.new')}
          </button>
          <button role="menuitem" onClick={addSection}>
            <Rows3 size={15} /> {tr('section.new')}
          </button>
          {sectionMenu.id ? (
            <>
              <div className="context-sep" />
              <button
                role="menuitem"
                className="is-danger"
                title={tr('section.removeHint')}
                onClick={() => onSaveSections(sections.filter((s) => s.id !== sectionMenu.id))}
              >
                <Trash2 size={15} /> {tr('section.remove')}
              </button>
            </>
          ) : null}
        </div>,
        document.body,
      ) : null}

      {touchDrag
        ? createPortal(
            <div className="tree-touch-ghost" style={{ left: touchDrag.x, top: touchDrag.y }} aria-hidden>
              {touchDrag.name}
            </div>,
            document.body,
          )
        : null}
      {menu && menuNode && picked.size > 1 && picked.has(nodeId(menuNode)) ? createPortal(
        <div className="context-menu" style={{ left: menu.x, top: Math.min(menu.y, window.innerHeight - 160) }} role="menu">
          <div className="menu-label">{tr('tree.picked', { n: picked.size })}</div>
          {pickedNodes().some((n) => n.path) ? (
            <button
              role="menuitem"
              onClick={() => {
                onMoveTo(pickedNodes().flatMap((n) => (n.path ? [n.path] : [])))
                setPicked(new Set())
              }}
            >
              <FolderInput size={15} /> {tr('move.menu')}
            </button>
          ) : null}
          <button role="menuitem" onClick={() => setPicked(new Set())}>
            <X size={15} /> {tr('tree.unpick')}
          </button>
          <div className="context-sep" />
          <button
            role="menuitem"
            className="is-danger"
            onClick={() => {
              onDeleteMany(pickedNodes())
              setPicked(new Set())
            }}
          >
            <Trash2 size={15} /> {tr('tree.deleteMany', { n: picked.size })}
            <kbd>Supr</kbd>
          </button>
        </div>,
        document.body,
      ) : menu && menuNode ? createPortal(
        <div
          className="context-menu"
          // si no cabe hasta abajo, se desplaza (antes «Mover a la papelera» quedaba fuera)
          style={{ left: menu.x, top: Math.max(8, Math.min(menu.y, window.innerHeight - 380)), maxHeight: window.innerHeight - Math.max(8, Math.min(menu.y, window.innerHeight - 380)) - 8, overflowY: 'auto' }}
          role="menu"
        >
          {menuNode.path && onOpenInTab ? (
            <>
              <button role="menuitem" onClick={() => onOpenInTab(menuNode.path!)}>
                <AppWindow size={15} /> {tr('tabs.openNew')}
              </button>
              <div className="context-sep" />
            </>
          ) : null}
          <button role="menuitem" onClick={() => onNew(dropFolder(menuNode, tree))}>
            <Plus size={15} /> {tr('tree.addChild')}
          </button>
          {menuNode.path ? (
            <button role="menuitem" onClick={() => startRename(menuNode)}>
              <Pencil size={15} /> {tr('menu.rename')}
              <kbd>F2</kbd>
            </button>
          ) : null}
          {!menuNode.path || !/\.base$/i.test(menuNode.path) ? (
            <button
              role="menuitem"
              onClick={(e) =>
                onPickIcon(
                  menuNode.path ? { kind: 'page', path: menuNode.path } : { kind: 'folder', path: menuNode.folder ?? '' },
                  (e.currentTarget as HTMLElement).getBoundingClientRect(),
                )
              }
            >
              <Smile size={15} /> {tr('icon.change')}
            </button>
          ) : null}
          {menuNode.path ? (
            <>
              {props.onHoist && /\.md$/i.test(menuNode.path) && props.hoisted?.path !== menuNode.path ? (
                <button role="menuitem" onClick={() => props.onHoist!(menuNode.path!)}>
                  <Crosshair size={15} /> {tr('hoist.enter')}
                </button>
              ) : null}
              <button role="menuitem" onClick={() => onToggleFavorite(menuNode.path!)}>
                {favorites.includes(menuNode.path) ? <StarOff size={15} /> : <Star size={15} />}
                {tr(favorites.includes(menuNode.path) ? 'favorites.remove' : 'favorites.add')}
              </button>
              <div className="context-sep" />
              <button role="menuitem" onClick={() => onCopyLink(menuNode.path!)}>
                <Copy size={15} /> {tr('menu.copyLink')}
              </button>
              <button role="menuitem" onClick={() => onHistory(menuNode.path!)}>
                <History size={15} /> {tr('menu.history')}
              </button>
              <button role="menuitem" onClick={() => onExport(menuNode)}>
                <FileDown size={15} /> {tr('export.menu')}
              </button>
              {/\.md$/i.test(menuNode.path) ? (
                <button role="menuitem" onClick={() => onDuplicate(menuNode.path!)}>
                  <CopyPlus size={15} /> {tr('page.duplicate')}
                </button>
              ) : null}
              <button role="menuitem" onClick={() => onMoveTo([menuNode.path!])}>
                <FolderInput size={15} /> {tr('move.menu')}
              </button>
            </>
          ) : null}
          <div className="context-sep" />
          <button role="menuitem" className="is-danger" onClick={() => onDelete(menuNode)}>
            <Trash2 size={15} /> {tr('menu.delete')}
            <kbd>Supr</kbd>
          </button>
        </div>,
        document.body,
      ) : null}
    </aside>
  )
})

export { countPages }
