import { useEffect, useState } from 'react'
import { FolderOpen, X } from 'lucide-react'
import type { I18nKey } from '@onyx/i18n'
import { api } from '../api'
import { isMobile } from '../platform'

interface Props {
  mode: 'new' | 'clone'
  /** Crea `parent/name` ('' = carpeta por defecto) */
  onCreate: (parent: string, name: string) => Promise<boolean>
  /** Clona `url` dentro de `parent` */
  onClone: (url: string, token: string, parent: string) => Promise<boolean>
  onClose: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/** Proyecto nuevo (carpeta vacía) o clonado desde GitHub en otro equipo. */
export function ProjectDialog({ mode, onCreate, onClone, onClose, tr }: Props) {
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
  const where = parent || fallback
  const ready = mode === 'new' ? name.trim().length > 0 : url.trim().length > 0
  const submit = async () => {
    if (!ready || busy) return
    setBusy(true)
    const ok = mode === 'new' ? await onCreate(parent, name.trim()) : await onClone(url.trim(), token, parent)
    setBusy(false)
    if (ok) onClose()
  }
  return (
    <div className="dialog-overlay" role="dialog" aria-modal="true" onMouseDown={onClose}>
      <div className="dialog project-dialog" onMouseDown={(e) => e.stopPropagation()}>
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
            <label className="field">
              <span className="field-label">{tr('project.name')}</span>
              <input autoFocus value={name} placeholder={tr('project.namePlaceholder')} onChange={(e) => setName(e.target.value)} />
            </label>
          ) : (
            <>
              <p className="field-hint">{tr('welcome.cloneDesc')}</p>
              <label className="field">
                <span className="field-label">{tr('project.repoUrl')}</span>
                <input
                  autoFocus
                  value={url}
                  placeholder="https://github.com/usuario/notas.git"
                  onChange={(e) => setUrl(e.target.value)}
                  spellCheck={false}
                />
              </label>
              <label className="field">
                <span className="field-label">{tr('welcome.cloneToken')}</span>
                <input type="password" value={token} onChange={(e) => setToken(e.target.value)} spellCheck={false} autoComplete="off" />
              </label>
            </>
          )}
          <div className="field">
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
            <button type="submit" className="btn-primary" disabled={!ready || busy}>
              {busy ? tr('sync.busy') : tr(mode === 'new' ? 'project.create' : 'welcome.cloneGo')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
