import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronsUpDown, FolderOpen, GitBranch, LayoutGrid, Plus, Trash2, X } from 'lucide-react'
import type { I18nKey } from '@onyx/i18n'
import type { VaultEntry } from '../api'
import { PageGlyph } from '../icons'
import { isMobile } from '../platform'

/** Lo que se puede hacer con los proyectos (vaults) desde la barra lateral. */
export interface ProjectActions {
  current: string
  list: VaultEntry[]
  /** Se abre el menú: buena ocasión para refrescar la lista */
  onOpenMenu: () => void
  onSwitch: (root: string) => void
  onNew: () => void
  onOpenFolder: () => void
  onClone: () => void
  onForget: (root: string) => void
  /** Cierra el proyecto y vuelve a la lista de proyectos */
  onCloseProject: () => void
  /** Borra el proyecto del disco (la app pide escribir su nombre) */
  onDelete: (root: string) => void
}

/** Icono del proyecto o, si no tiene, su inicial sobre el color del acento (como el espacio de Notion). */
export function ProjectTile({ name, size = 22, icon }: { name: string; size?: number; icon?: { icon: string; color: string | null } | null }) {
  const letter = [...name.trim()][0]?.toUpperCase() ?? 'O'
  if (icon?.icon) {
    return (
      <span className="project-tile has-icon" style={{ width: size, height: size }} aria-hidden="true">
        <PageGlyph icon={icon} size={Math.round(size * 0.8)} />
      </span>
    )
  }
  return (
    <span className="project-tile" style={{ width: size, height: size, fontSize: size * 0.55 }} aria-hidden="true">
      {letter}
    </span>
  )
}

export function ProjectSwitcher({
  name,
  icon,
  actions,
  tr,
}: {
  name: string
  icon?: { icon: string; color: string | null } | null
  actions: ProjectActions
  tr: (k: I18nKey) => string
}) {
  const [at, setAt] = useState<{ top: number; left: number; width: number } | null>(null)
  const open = at !== null
  const setOpen = (on: boolean) => {
    const r = ref.current?.getBoundingClientRect()
    setAt(on && r ? { top: r.bottom + 4, left: r.left, width: Math.max(r.width, 300) } : null)
  }
  const ref = useRef<HTMLDivElement>(null)
  /** El menú va en `body`: la barra lateral puede tener su propio zoom */
  const menuRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      const t = e.target as Node
      if (!ref.current?.contains(t) && !menuRef.current?.contains(t)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('pointerdown', close, true)
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('pointerdown', close, true)
      window.removeEventListener('keydown', esc)
    }
  }, [open])
  const run = (fn: () => void) => () => {
    setOpen(false)
    fn()
  }
  return (
    <div className="project-switcher" ref={ref}>
      <button
        type="button"
        className={`project-button ${open ? 'is-open' : ''}`}
        data-popover-toggle
        onClick={() => {
          if (!open) actions.onOpenMenu()
          setOpen(!open)
        }}
        title={actions.current}
      >
        <ProjectTile name={name} icon={icon} />
        <span className="project-name">{name}</span>
        <ChevronsUpDown size={14} className="project-chevron" />
      </button>
      {open ? createPortal(
        <div ref={menuRef} className="project-menu" role="menu" style={at ?? undefined}>
          <div className="menu-label">{tr('project.list')}</div>
          {actions.list.map((v) => {
            const isCurrent = v.root === actions.current
            return (
              <div key={v.root} className={`project-row ${v.exists ? '' : 'is-missing'}`}>
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={isCurrent}
                  className="project-item"
                  disabled={!v.exists}
                  onClick={run(() => !isCurrent && actions.onSwitch(v.root))}
                  title={v.exists ? v.root : `${v.root} (${tr('project.missing')})`}
                >
                  <ProjectTile name={v.name} size={20} icon={v.icon ? { icon: v.icon, color: v.icon_color } : null} />
                  <span className="project-item-texts">
                    <span className="project-item-name">{v.name}</span>
                    <span className="project-item-path">{v.exists ? v.root.replace(/^\/home\/[^/]+/, '~') : tr('project.missing')}</span>
                  </span>
                  {isCurrent ? <Check size={15} className="project-check" /> : null}
                </button>
                {!isCurrent ? (
                  <button
                    type="button"
                    className="sb-icon-btn sb-mini project-forget"
                    title={tr('project.forget')}
                    onClick={() => actions.onForget(v.root)}
                  >
                    <X size={14} />
                  </button>
                ) : null}
              </div>
            )
          })}
          <div className="context-sep" />
          <button type="button" role="menuitem" className="menu-item" onClick={run(actions.onCloseProject)}>
            <LayoutGrid size={15} /> {tr('project.all')}
          </button>
          <button type="button" role="menuitem" className="menu-item" onClick={run(actions.onNew)}>
            <Plus size={15} /> {tr('project.new')}
          </button>
          {!isMobile() ? (
            <button type="button" role="menuitem" className="menu-item" onClick={run(actions.onOpenFolder)}>
              <FolderOpen size={15} /> {tr('project.openFolder')}
            </button>
          ) : null}
          <button type="button" role="menuitem" className="menu-item" onClick={run(actions.onClone)}>
            <GitBranch size={15} /> {tr('project.clone')}
          </button>
          <div className="context-sep" />
          <button type="button" role="menuitem" className="menu-item is-danger" onClick={run(() => actions.onDelete(actions.current))}>
            <Trash2 size={15} /> {tr('project.delete')}
          </button>
        </div>,
        document.body,
      ) : null}
    </div>
  )
}
