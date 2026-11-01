import { useEffect, useState } from 'react'
import { FileArchive, FolderOpen, FolderPlus, Gem, X } from 'lucide-react'
import type { I18nKey } from '@onyx/i18n'
import { api } from '../api'
import { isMobile } from '../platform'

interface Props {
  mode: 'new' | 'clone'
  /** Crea `parent/name` ('' = carpeta por defecto); con `importFrom`, lo llena con ese export de Notion */
  onCreate: (parent: string, name: string, importFrom?: string | null) => Promise<boolean>
  /** Abre como proyecto la carpeta de un vault de Obsidian */
  onUseFolder?: () => void
  /** Clona `url` dentro de `parent` */
  onClone: (url: string, token: string, parent: string) => Promise<boolean>
  onClose: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

type Start = 'empty' | 'notion' | 'obsidian'

/**
 * Proyecto nuevo (vacío, importado de Notion o un vault de Obsidian que ya
 * existe) o clonado desde GitHub en otro equipo.
 */
export function ProjectDialog({ mode, onCreate, onUseFolder, onClone, onClose, tr }: Props) {
  const [start, setStart] = useState<Start>('empty')
  const [source, setSource] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [token, setToken] = useState('')
  const [parent, setParent] = useState('')
  const [fallback, setFallback] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    api
      .defaultVaultsDir()
      .then(setFallback)
      .catch(() => {})
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const where = parent || fallback
  const ready = mode === 'new' ? name.trim().length > 0 && (start !== 'notion' || !!source) : url.trim().length > 0
  const submit = async () => {
    if (!ready || busy) return
    setBusy(true)
    const ok = mode === 'new' ? await onCreate(parent, name.trim(), start === 'notion' ? source : null) : await onClone(url.trim(), token, parent)
    setBusy(false)
    if (ok) onClose()
  }
  return (
    // sin cerrar al hacer clic fuera: se perdería lo escrito (se cierra con la X o Cancelar)
    <div className="dialog-overlay" role="dialog" aria-modal="true" aria-label={tr(mode === 'new' ? 'project.new' : 'project.clone')}>
      <div className="dialog project-dialog">
        <header className="dialog-head">
          <h2>{tr(mode === 'new' ? 'project.new' : 'project.clone')}</h2>
          <button type="button" className="sb-icon-btn" onClick={onClose} aria-label={tr('settings.close')}>
            <X size={18} />
          </button>
        </header>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          {mode === 'new' ? (
            <>
              <div className="project-starts" role="radiogroup" aria-label={tr('project.start')}>
                {(
                  [
                    ['empty', FolderPlus, 'project.startEmpty', 'project.startEmptyDesc'],
                    ['notion', FileArchive, 'project.startNotion', 'project.startNotionDesc'],
                    ...(onUseFolder ? [['obsidian', Gem, 'project.startObsidian', 'project.startObsidianDesc']] : []),
                  ] as [Start, typeof FolderPlus, I18nKey, I18nKey][]
                ).map(([id, Icon, label, desc]) => (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={start === id}
                    className={`project-start ${start === id ? 'is-active' : ''}`}
                    onClick={() => setStart(id)}
                  >
                    <Icon size={18} />
                    <span className="project-start-texts">
                      <span className="project-start-label">{tr(label)}</span>
                      <span className="project-start-desc">{tr(desc)}</span>
                    </span>
                  </button>
                ))}
              </div>
              {start === 'obsidian' ? (
                <div className="dialog-actions">
                  <button type="button" className="btn-primary" onClick={() => onUseFolder?.()}>
                    <FolderOpen size={15} /> {tr('project.openFolder')}
                  </button>
                </div>
              ) : (
                <>
                  {start === 'notion' ? (
                    <div className="field">
                      <span className="field-label">{tr('project.notionFile')}</span>
                      <div className="field-row">
                        <span className="field-path">{source ?? tr('project.notionNone')}</span>
                        <button
                          type="button"
                          className="btn-ghost btn-small"
                          onClick={async () => {
                            const file = await api.chooseArchive()
                            if (file) {
                              setSource(file)
                              if (!name.trim()) setName(file.split(/[\\/]/).pop()!.replace(/\.(zip|rar)$/i, '').replace(/^Export-[0-9a-f-]+$/i, 'Notion'))
                            }
                          }}
                        >
                          <FileArchive size={14} /> {tr('import.zip')}
                        </button>
                      </div>
                    </div>
                  ) : null}
                  <div className="field">
                    <span className="field-label">{tr('project.name')}</span>
                    <input aria-label={tr('project.name')} autoFocus value={name} placeholder={tr('project.namePlaceholder')} onChange={(e) => setName(e.target.value)} />
                  </div>
                </>
              )}
            </>
          ) : (
            <>
              <p className="field-hint">{tr('welcome.cloneDesc')}</p>
              <div className="field">
                <span className="field-label">{tr('project.repoUrl')}</span>
                <input
                  aria-label={tr('project.repoUrl')}
                  autoFocus
                  value={url}
                  placeholder="https://github.com/usuario/notas.git"
                  onChange={(e) => setUrl(e.target.value)}
                  spellCheck={false}
                />
              </div>
              <div className="field">
                <span className="field-label">{tr('welcome.cloneToken')}</span>
                <input aria-label={tr('welcome.cloneToken')} type="password" value={token} onChange={(e) => setToken(e.target.value)} spellCheck={false} autoComplete="off" />
              </div>
            </>
          )}
          <div className="field" hidden={mode === 'new' && start === 'obsidian'}>
            <span className="field-label">{tr('project.location')}</span>
            <div className="field-row">
              <span className="field-path" title={where}>
                {where}
                {mode === 'new' && name.trim() ? <b>/{name.trim()}</b> : null}
              </span>
              {!isMobile() ? (
                <button
                  type="button"
                  className="btn-ghost btn-small"
                  onClick={async () => {
                    const dir = await api.chooseVaultFolder()
                    if (dir) setParent(dir)
                  }}
                >
                  <FolderOpen size={14} /> {tr('project.change')}
                </button>
              ) : null}
            </div>
          </div>
          <div className="dialog-actions">
            <button type="button" className="btn-ghost" onClick={onClose}>
              {tr('rename.cancel')}
            </button>
            <button type="submit" className="btn-primary" disabled={!ready || busy} hidden={mode === 'new' && start === 'obsidian'}>
              {busy ? tr('sync.busy') : tr(mode === 'new' ? 'project.create' : 'welcome.cloneGo')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
