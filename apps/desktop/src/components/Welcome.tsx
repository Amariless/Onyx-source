import { useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { ArrowRight, FileText, FolderOpen, GitBranch, MoreHorizontal, Plus, Settings, Trash2, X } from 'lucide-react'
import type { I18nKey, Lang } from '@onyx/i18n'
import type { VaultEntry } from '../api'
import { isMobile } from '../platform'
import { useOutsideClose } from './popover'
import { ProjectDialog } from './ProjectDialog'
import { ProjectTile } from './ProjectSwitcher'
import { WindowControls } from './Topbar'

interface Props {
  projects: VaultEntry[]
  onOpen: (root: string) => void
  onChoose: () => void
  onCreate: (parent: string, name: string, importFrom?: string | null, guide?: boolean) => Promise<boolean>
  /** Clona un proyecto remoto (con la cuenta de GitHub si está conectada) */
  onClone: (url: string, parent: string) => Promise<boolean>
  /** Ajustes de la app (sin proyecto: idioma, apariencia, cuenta de GitHub…) */
  onSettings: () => void
  /** Quita el proyecto de la lista (sus archivos no se tocan) */
  onForget: (root: string) => void
  /** Borra el proyecto del disco (la app pide escribir su nombre) */
  onDelete: (root: string) => void
  /** Nuevo orden de la lista (arrastrando las tarjetas) */
  onReorder: (roots: string[]) => void
  /** Abre la carpeta del proyecto en el explorador */
  onOpenFolder: (root: string) => void
  /** Abre un archivo .md suelto, sin proyecto (solo escritorio) */
  onOpenFile?: () => void
  error: string | null
  lang: Lang
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/** Portada de un proyecto sin color propio: el de la app. */
const NO_COLOR = 'var(--onyx-accent)'

/**
 * Pantalla de inicio de la app (sin proyecto abierto): los proyectos de
 * este equipo como tarjetas, y a un lado cómo empezar otro.
 */
export function Welcome({ projects, onOpen, onChoose, onCreate, onClone, onSettings, onForget, onDelete, onReorder, onOpenFolder, onOpenFile, error, lang, tr }: Props) {
  const [dialog, setDialog] = useState<'new' | 'clone' | null>(null)
  const [menu, setMenu] = useState<{ root: string; at: DOMRect } | null>(null)
  const mobile = isMobile()
  const available = projects.filter((p) => p.exists)
  const missing = projects.filter((p) => !p.exists)
  // arrastrar tarjetas para ordenar la lista (el orden se guarda; abrir un
  // proyecto ya no lo sube al principio)
  const [dragging, setDragging] = useState<string | null>(null)
  const [dropAt, setDropAt] = useState<{ root: string; after: boolean } | null>(null)
  const drop = () => {
    if (dragging && dropAt && dragging !== dropAt.root) {
      const roots = projects.map((p) => p.root).filter((r) => r !== dragging)
      const i = roots.indexOf(dropAt.root)
      roots.splice(dropAt.after ? i + 1 : i, 0, dragging)
      onReorder(roots)
    }
    setDragging(null)
    setDropAt(null)
  }

  const card = (v: VaultEntry) => {
    const style = { '--card-tint': v.icon_color || NO_COLOR } as CSSProperties
    const mark = dropAt?.root === v.root && dragging !== v.root ? (dropAt.after ? 'drop-after' : 'drop-before') : ''
    return (
      <div
        key={v.root}
        className={`project-card ${v.exists ? '' : 'is-missing'} ${dragging === v.root ? 'is-dragging' : ''} ${mark}`}
        style={style}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData('text/plain', v.name)
          setDragging(v.root)
        }}
        onDragOver={(e) => {
          if (!dragging) return
          e.preventDefault()
          const r = e.currentTarget.getBoundingClientRect()
          const after = e.clientX > r.left + r.width / 2
          if (dropAt?.root !== v.root || dropAt.after !== after) setDropAt({ root: v.root, after })
        }}
        onDrop={(e) => {
          e.preventDefault()
          drop()
        }}
        onDragEnd={() => {
          setDragging(null)
          setDropAt(null)
        }}
      >
        <button
          type="button"
          className="project-card-open"
          disabled={!v.exists}
          onClick={() => onOpen(v.root)}
          title={v.root}
        >
          <span className="project-card-band" aria-hidden="true" />
          <ProjectTile name={v.name} size={42} icon={v.icon ? { icon: v.icon, color: v.icon_color } : null} />
          <span className="project-card-name">{v.name}</span>
          {v.description ? <span className="project-card-desc">{v.description}</span> : null}
          <span className="project-card-path">{v.exists ? v.root.replace(/^\/home\/[^/]+/, '~') : tr('project.missing')}</span>
          {v.exists ? (
            <span className="project-card-go" aria-hidden="true">
              <ArrowRight size={15} />
            </span>
          ) : null}
        </button>
        <button
          type="button"
          className="sb-icon-btn project-card-more"
          data-popover-toggle
          title={tr('tree.more')}
          onClick={(e) => setMenu(menu?.root === v.root ? null : { root: v.root, at: e.currentTarget.getBoundingClientRect() })}
        >
          <MoreHorizontal size={16} />
        </button>
      </div>
    )
  }

  return (
    <div className="launcher">
      <header className="launcher-bar" data-tauri-drag-region>
        <span className="launcher-brand" data-tauri-drag-region>
          <span className="brand-mark" aria-hidden="true" />
          Onyx
        </span>
        <span className="topbar-spacer" data-tauri-drag-region />
        <button type="button" className="sb-icon-btn launcher-settings" onClick={onSettings} title={tr('settings.title')} aria-label={tr('settings.title')}>
          <Settings size={18} />
        </button>
        {!mobile ? <WindowControls tr={tr} /> : null}
      </header>
      <div className="launcher-body">
        <aside className="launcher-side">
          <h1>{tr('welcome.title')}</h1>
          <div className="launcher-actions">
            <button type="button" className="launcher-action is-primary" onClick={() => setDialog('new')}>
              <span className="launcher-action-icon">
                <Plus size={18} />
              </span>
              <span className="launcher-action-texts">
                <span className="launcher-action-title">{tr('project.new')}</span>
                <span className="launcher-action-hint">{tr('welcome.newHint')}</span>
              </span>
            </button>
            {!mobile ? (
              <button type="button" className="launcher-action" onClick={onChoose}>
                <span className="launcher-action-icon">
                  <FolderOpen size={18} />
                </span>
                <span className="launcher-action-texts">
                  <span className="launcher-action-title">{tr('project.openFolder')}</span>
                  <span className="launcher-action-hint">{tr('welcome.openHint')}</span>
                </span>
              </button>
            ) : null}
            <button type="button" className="launcher-action" onClick={() => setDialog('clone')}>
              <span className="launcher-action-icon">
                <GitBranch size={18} />
              </span>
              <span className="launcher-action-texts">
                <span className="launcher-action-title">{tr('project.clone')}</span>
                <span className="launcher-action-hint">{tr('welcome.cloneHint')}</span>
              </span>
            </button>
          </div>
          {!mobile && onOpenFile ? (
            <button type="button" className="link-button launcher-file" onClick={onOpenFile}>
              <FileText size={14} /> {tr('loose.openFile')}
            </button>
          ) : null}
          {error ? <p className="error-text">{error}</p> : null}
          <p className="launcher-desc">{tr('welcome.desc')}</p>
        </aside>
        <main className="launcher-main">
          {projects.length === 0 ? (
            <div className="launcher-empty">
              <div className="launcher-empty-art" aria-hidden="true" />
              <h2>{tr('welcome.emptyTitle')}</h2>
              <p>{tr('welcome.emptyBody')}</p>
              <button type="button" className="btn-primary" onClick={() => setDialog('new')}>
                <Plus size={16} /> {tr('project.new')}
              </button>
            </div>
          ) : (
            <>
              <div className="launcher-head">
                <h2>{tr('project.list')}</h2>
                <span className="launcher-count">{available.length}</span>
              </div>
              <div className="project-grid">{available.map(card)}</div>
              {missing.length ? (
                <>
                  <div className="launcher-head is-sub">
                    <h3>{tr('welcome.missing')}</h3>
                  </div>
                  <div className="project-grid">{missing.map(card)}</div>
                </>
              ) : null}
            </>
          )}
        </main>
      </div>
      {menu ? (
        <ProjectCardMenu
          at={menu.at}
          exists={projects.find((p) => p.root === menu.root)?.exists ?? false}
          onClose={() => setMenu(null)}
          onForget={() => onForget(menu.root)}
          onDelete={() => onDelete(menu.root)}
          onOpenFolder={() => onOpenFolder(menu.root)}
          tr={tr}
        />
      ) : null}
      {dialog ? (
        <ProjectDialog
          mode={dialog}
          onCreate={onCreate}
          onUseFolder={mobile ? undefined : onChoose}
          onClone={onClone}
          onClose={() => setDialog(null)}
          lang={lang}
          tr={tr}
        />
      ) : null}
    </div>
  )
}

function ProjectCardMenu(props: {
  at: DOMRect
  exists: boolean
  onClose: () => void
  onForget: () => void
  onDelete: () => void
  onOpenFolder: () => void
  tr: Props['tr']
}) {
  const { at, exists, onClose, onForget, onDelete, onOpenFolder, tr } = props
  const ref = useOutsideClose<HTMLDivElement>(onClose)
  const run = (fn: () => void) => () => {
    onClose()
    fn()
  }
  return createPortal(
    <div ref={ref} className="context-menu" role="menu" style={{ top: at.bottom + 4, left: Math.max(8, at.right - 220) }}>
      {exists && !isMobile() ? (
        <button role="menuitem" onClick={run(onOpenFolder)}>
          <FolderOpen size={15} /> {tr('project.showFolder')}
        </button>
      ) : null}
      <button role="menuitem" onClick={run(onForget)}>
        <X size={15} /> {tr('project.forget')}
      </button>
      {exists ? (
        <>
          <div className="context-sep" />
          <button role="menuitem" className="is-danger" onClick={run(onDelete)}>
            <Trash2 size={15} /> {tr('project.delete')}
          </button>
        </>
      ) : null}
    </div>,
    document.body,
  )
}
