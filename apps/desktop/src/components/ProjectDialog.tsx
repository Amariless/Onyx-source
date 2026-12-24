import { useEffect, useState } from 'react'
import { FileArchive, FolderOpen, FolderPlus, Gem, Globe, Lock, X } from 'lucide-react'
import type { GhRepo, GithubAccount } from '@onyx/format'
import type { I18nKey, Lang } from '@onyx/i18n'
import { api, errorText } from '../api'
import { isMobile } from '../platform'
import { GithubLogin } from './SyncPanel'

interface Props {
  mode: 'new' | 'clone'
  /** Crea `parent/name` ('' = carpeta por defecto); con `importFrom`, lo llena con ese export de Notion; con `guide`, añade «Primeros pasos» */
  onCreate: (parent: string, name: string, importFrom?: string | null, guide?: boolean) => Promise<boolean>
  /** Abre como proyecto la carpeta de un vault de Obsidian */
  onUseFolder?: () => void
  /** Clona `url` dentro de `parent` (con la cuenta de GitHub conectada si la hay) */
  onClone: (url: string, parent: string) => Promise<boolean>
  onClose: () => void
  lang: Lang
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

type Start = 'empty' | 'notion' | 'obsidian'

/**
 * Proyecto nuevo (vacío, importado de Notion o un vault de Obsidian que ya
 * existe) o clonado desde GitHub en otro equipo.
 */
export function ProjectDialog({ mode, onCreate, onUseFolder, onClone, onClose, lang, tr }: Props) {
  const [start, setStart] = useState<Start>('empty')
  const [source, setSource] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [parent, setParent] = useState('')
  const [fallback, setFallback] = useState('')
  const [busy, setBusy] = useState(false)
  const [guide, setGuide] = useState(true)
  useEffect(() => {
    api
      .defaultVaultsDir(lang)
      .then(setFallback)
      .catch(() => {})
  }, [lang])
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
    const ok = mode === 'new' ? await onCreate(parent, name.trim(), start === 'notion' ? source : null, start === 'empty' && guide) : await onClone(url.trim(), parent)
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
                        <span className="field-path">{'\u200E'}{source ?? tr('project.notionNone')}</span>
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
                  {start === 'empty' ? (
                    <label className="field-check">
                      <input type="checkbox" checked={guide} onChange={(e) => setGuide(e.target.checked)} />
                      <span>{tr('project.guide')}</span>
                    </label>
                  ) : null}
                </>
              )}
            </>
          ) : (
            <>
              <CloneSource url={url} onUrl={setUrl} lang={lang} tr={tr} />
            </>
          )}
          <div className="field" hidden={mode === 'new' && start === 'obsidian'}>
            <span className="field-label">{tr('project.location')}</span>
            <div className="field-row">
              <span className="field-path" title={where}>
                {/* marca LTR: con `direction: rtl` (para recortar por la izquierda) la «/» inicial saltaba al final */}
                {'\u200E'}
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

/**
 * De dónde se clona: con la cuenta de GitHub conectada, la lista de tus
 * repositorios (un clic); si no, iniciar sesión aquí mismo. Siempre se puede
 * pegar otra URL (un repositorio público no necesita cuenta).
 */
function CloneSource({ url, onUrl, lang, tr }: { url: string; onUrl: (url: string) => void; lang: Lang; tr: Props['tr'] }) {
  const [gh, setGh] = useState<GithubAccount | null>(null)
  const [repos, setRepos] = useState<GhRepo[] | null>(null)
  const [filter, setFilter] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const load = async () => {
    const account = await api.githubAccount()
    setGh(account)
    if (account.account) setRepos(await api.githubRepos())
  }
  useEffect(() => {
    load().catch((e) => setMsg(errorText(lang, e)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const shown = (repos ?? []).filter((r) => r.full_name.toLowerCase().includes(filter.toLowerCase())).slice(0, 30)
  return (
    <>
      <p className="field-hint">{tr('welcome.cloneDesc')}</p>
      {gh?.account ? (
        <div className="field">
          <span className="field-label">{tr('welcome.cloneYours', { user: gh.account.login })}</span>
          <input className="sync-filter" value={filter} placeholder={tr('sync.searchRepos')} aria-label={tr('sync.searchRepos')} onChange={(e) => setFilter(e.target.value)} spellCheck={false} />
          {repos === null && !msg ? <div className="q-loading" /> : null}
          <ul className="sync-repo-list clone-repo-list" role="listbox" aria-label={tr('welcome.cloneYours', { user: gh.account.login })}>
            {shown.map((r) => (
              <li key={r.full_name}>
                <button type="button" role="option" aria-selected={url === r.clone_url} className={url === r.clone_url ? 'is-active' : ''} onClick={() => onUrl(r.clone_url)}>
                  {r.private ? <Lock size={14} /> : <Globe size={14} />} {r.full_name}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : gh ? (
        <div className="field">
          <p className="field-hint">{tr('welcome.cloneLogin')}</p>
          <GithubLogin deviceFlow={gh.device_flow} onConnected={load} lang={lang} tr={tr} />
        </div>
      ) : null}
      <div className="field">
        <span className="field-label">{tr(gh?.account ? 'welcome.cloneOther' : 'project.repoUrl')}</span>
        <input aria-label={tr('project.repoUrl')} value={url} placeholder="https://github.com/usuario/notas" onChange={(e) => onUrl(e.target.value)} spellCheck={false} />
        {gh?.account ? null : <span className="field-hint">{tr('welcome.clonePublic')}</span>}
      </div>
      {msg ? <p className="error-text">{msg}</p> : null}
    </>
  )
}
