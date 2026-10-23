import { useEffect, useState } from 'react'
import { FolderOpen, GitBranch, Plus } from 'lucide-react'
import type { I18nKey } from '@onyx/i18n'
import { api, type VaultEntry } from '../api'
import { isMobile } from '../platform'
import { ProjectDialog } from './ProjectDialog'
import { ProjectTile } from './ProjectSwitcher'

interface Props {
  onOpen: (root: string) => void
  onChoose: () => void
  onCreate: (parent: string, name: string, importFrom?: string | null) => Promise<boolean>
  /** Clona un proyecto remoto (URL HTTPS; token solo para repos privados) */
  onClone: (url: string, token: string, parent: string) => Promise<boolean>
  error: string | null
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/** Sin proyecto abierto: los que ya se usaron en este equipo y cómo empezar otro. */
export function Welcome({ onOpen, onChoose, onCreate, onClone, error, tr }: Props) {
  const [list, setList] = useState<VaultEntry[]>([])
  const [dialog, setDialog] = useState<'new' | 'clone' | null>(null)
  useEffect(() => {
    api
      .listVaults()
      .then(setList)
      .catch(() => setList([]))
  }, [])
  return (
    <div className="welcome" data-tauri-drag-region>
      <div className="welcome-card">
        <div className="welcome-logo" aria-hidden="true" />
        <h1>{tr('welcome.title')}</h1>
        <p className="welcome-desc">{tr('welcome.desc')}</p>
        <div className="welcome-actions">
          <button type="button" className="btn-primary" onClick={() => setDialog('new')}>
            <Plus size={16} /> {tr('project.new')}
          </button>
          {!isMobile() ? (
            <button type="button" className="btn-ghost" onClick={onChoose}>
              <FolderOpen size={16} /> {tr('project.openFolder')}
            </button>
          ) : null}
          <button type="button" className="btn-ghost" onClick={() => setDialog('clone')}>
            <GitBranch size={16} /> {tr('project.clone')}
          </button>
        </div>
        {list.length > 0 ? (
          <div className="welcome-projects">
            <div className="menu-label">{tr('project.list')}</div>
            {list.map((v) => (
              <button key={v.root} type="button" className="project-item" disabled={!v.exists} onClick={() => onOpen(v.root)} title={v.root}>
                <ProjectTile name={v.name} size={26} icon={v.icon ? { icon: v.icon, color: v.icon_color } : null} />
                <span className="project-item-texts">
                  <span className="project-item-name">{v.name}</span>
                  <span className="project-item-path">{v.exists ? v.root.replace(/^\/home\/[^/]+/, '~') : tr('project.missing')}</span>
                </span>
              </button>
            ))}
          </div>
        ) : null}
        {error ? <p className="error-text">{error}</p> : null}
      </div>
      {dialog ? (
        <ProjectDialog
          mode={dialog}
          onCreate={onCreate}
          onUseFolder={isMobile() ? undefined : onChoose}
          onClone={onClone}
          onClose={() => setDialog(null)}
          tr={tr}
        />
      ) : null}
    </div>
  )
}
