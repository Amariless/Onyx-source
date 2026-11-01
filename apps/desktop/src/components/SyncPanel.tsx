import { useEffect, useRef, useState } from 'react'
import { ExternalLink, Globe, Lock } from 'lucide-react'
import type { DeviceCode, GhRepo } from '@onyx/format'
import type { I18nKey, Lang } from '@onyx/i18n'
import { api, errorText } from '../api'
import type { SyncController } from '../useSync'

interface Props {
  sync: SyncController
  /** Nombre de la carpeta del vault (nombre sugerido para el repositorio) */
  vaultName: string
  lang: Lang
  onClose: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

const TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=repo&description=Onyx'

/**
 * Sincronización del vault: Git local, cuenta de GitHub, repositorio remoto
 * y sincronización automática.
 */
export function SyncPanel({ sync, vaultName, lang, onClose, tr }: Props) {
  const { info } = sync
  const [msg, setMsg] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const status = info?.status
  const account = info?.account ?? null

  const act = async (fn: () => Promise<void>) => {
    setWorking(true)
    setMsg(null)
    try {
      await fn()
    } catch (e) {
      setMsg(errorText(lang, e))
    } finally {
      setWorking(false)
    }
  }

  return (
    <div className="dialog-overlay" role="dialog" aria-modal="true" aria-label={tr('sync.title')} onClick={onClose}>
      <div className="dialog settings-dialog sync-panel" onClick={(e) => e.stopPropagation()}>
        <h2>{tr('sync.title')}</h2>
        <p className="dialog-msg">{tr('sync.desc')}</p>

        {!status?.enabled ? (
          <section className="sync-section">
            <p>{tr('sync.enableDesc')}</p>
            <button className="btn-primary" disabled={working} onClick={() => act(async () => sync.setInfo(await api.syncInit()))}>
              {tr('sync.enable')}
            </button>
          </section>
        ) : (
          <>
            <section className="sync-section">
              <h3>{tr('sync.repo')}</h3>
              <div className="sync-facts">
                <span>
                  {tr('sync.branch')}: <b>{status.branch}</b>
                </span>
                <span>{tr('sync.changes', { n: status.changes })}</span>
                {status.last_commit ? (
                  <span>{tr('sync.lastCommit', { when: new Date(status.last_commit).toLocaleString(lang) })}</span>
                ) : null}
              </div>
            </section>

            <section className="sync-section">
              <h3>GitHub</h3>
              {account ? (
                <div className="sync-account">
                  {account.avatar_url ? <img src={account.avatar_url} alt="" className="sync-avatar" /> : null}
                  <span>
                    {tr('sync.connectedAs')} <b>{account.login}</b>
                  </span>
                  <button
                    className="btn-ghost btn-small"
                    disabled={working}
                    onClick={() =>
                      act(async () => {
                        await api.githubLogout()
                        await sync.refresh()
                      })
                    }
                  >
                    {tr('sync.logout')}
                  </button>
                </div>
              ) : (
                <GithubLogin deviceFlow={!!info?.device_flow} onConnected={sync.refresh} lang={lang} tr={tr} />
              )}
            </section>

            <section className="sync-section">
              <h3>{tr('sync.remote')}</h3>
              {status.remote ? (
                <p className="sync-remote">
                  <code>{status.remote}</code>
                </p>
              ) : (
                <p className="settings-hint">{tr('sync.noRemote')}</p>
              )}
              {account ? (
                <RepoPicker
                  vaultName={vaultName}
                  disabled={working}
                  onPick={(repo) =>
                    act(async () => {
                      sync.setInfo(await api.syncSetRemote(repo.clone_url))
                      await sync.syncNow()
                    })
                  }
                  lang={lang}
                  tr={tr}
                />
              ) : null}
              <ManualRemote
                current={status.remote}
                disabled={working}
                onSave={(url) =>
                  act(async () => {
                    sync.setInfo(await api.syncSetRemote(url))
                  })
                }
                tr={tr}
              />
            </section>

            <section className="sync-section">
              <h3>{tr('sync.auto')}</h3>
              <label className="settings-check">
                <input
                  type="checkbox"
                  checked={!!info?.settings.autosync}
                  onChange={(e) =>
                    act(async () =>
                      sync.setInfo(await api.syncSaveSettings({ ...info!.settings, autosync: e.target.checked })),
                    )
                  }
                />
                {tr('sync.autoDesc')}
              </label>
              <div className="settings-options">
                {[5, 10, 30, 60].map((m) => (
                  <button
                    key={m}
                    className={`settings-chip ${info?.settings.interval === m ? 'is-active' : ''}`}
                    disabled={!info?.settings.autosync}
                    onClick={() => act(async () => sync.setInfo(await api.syncSaveSettings({ ...info!.settings, interval: m })))}
                  >
                    {tr('sync.minutes', { n: m })}
                  </button>
                ))}
              </div>
            </section>
          </>
        )}

        {msg || sync.error ? <p className="error-text">{msg ?? sync.error}</p> : null}
        <div className="dialog-actions">
          <button className="btn-ghost" onClick={onClose}>
            {tr('sync.close')}
          </button>
          {status?.enabled ? (
            <button className="btn-primary" disabled={sync.busy || working} onClick={() => void sync.syncNow()}>
              {sync.busy ? tr('sync.busy') : status.remote ? tr('sync.now') : tr('sync.commitNow')}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
}

/** Inicio de sesión: código de dispositivo (si la app tiene OAuth) o token pegado. */
function GithubLogin({
  deviceFlow,
  onConnected,
  lang,
  tr,
}: {
  deviceFlow: boolean
  onConnected: () => Promise<void>
  lang: Lang
  tr: Props['tr']
}) {
  const [code, setCode] = useState<DeviceCode | null>(null)
  const [token, setToken] = useState('')
  const [useToken, setUseToken] = useState(!deviceFlow)
  const [msg, setMsg] = useState<string | null>(null)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])

  const start = async () => {
    setMsg(null)
    try {
      const c = await api.githubDeviceStart()
      setCode(c)
      void api.openUrl(c.verification_uri).catch(() => {})
      let wait = Math.max(5, c.interval)
      const poll = async () => {
        try {
          const r = await api.githubDevicePoll(c.device_code)
          if (r.status === 'done') {
            setCode(null)
            await onConnected()
            return
          }
          if (r.status === 'expired' || r.status === 'denied') {
            setCode(null)
            setMsg(tr(r.status === 'expired' ? 'sync.codeExpired' : 'sync.codeDenied'))
            return
          }
          if (r.status === 'slow_down') wait += 5
        } catch (e) {
          setMsg(errorText(lang, e))
        }
        timer.current = window.setTimeout(() => void poll(), wait * 1000)
      }
      timer.current = window.setTimeout(() => void poll(), wait * 1000)
    } catch (e) {
      setMsg(errorText(lang, e))
    }
  }

  const saveToken = async () => {
    setMsg(null)
    try {
      await api.githubSetToken(token)
      setToken('')
      await onConnected()
    } catch (e) {
      setMsg(errorText(lang, e))
    }
  }

  return (
    <div className="sync-login">
      {code ? (
        <div className="sync-code">
          <p>{tr('sync.enterCode')}</p>
          <div className="sync-code-value">{code.user_code}</div>
          <button type="button" className="btn-ghost btn-small" onClick={() => void api.openUrl(code.verification_uri)}>
            {code.verification_uri} <ExternalLink size={13} />
          </button>
          <p className="settings-hint">{tr('sync.waiting')}</p>
        </div>
      ) : useToken ? (
        <div className="sync-token">
          <p className="settings-hint">
            {tr('sync.tokenDesc')}{' '}
            <button type="button" className="link-button" onClick={() => void api.openUrl(TOKEN_URL)}>
              {tr('sync.tokenCreate')} <ExternalLink size={13} />
            </button>
          </p>
          <div className="sync-inline">
            <input
              type="password"
              value={token}
              placeholder="ghp_… / github_pat_…"
              onChange={(e) => setToken(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && token.trim() && void saveToken()}
              spellCheck={false}
              autoComplete="off"
            />
            <button className="btn-primary btn-small" disabled={!token.trim()} onClick={() => void saveToken()}>
              {tr('sync.connect')}
            </button>
          </div>
          {deviceFlow ? (
            <button type="button" className="link-button" onClick={() => setUseToken(false)}>
              {tr('sync.useCode')}
            </button>
          ) : null}
        </div>
      ) : (
        <div className="sync-inline">
          <button className="btn-primary" onClick={() => void start()}>
            {tr('sync.login')}
          </button>
          <button type="button" className="link-button" onClick={() => setUseToken(true)}>
            {tr('sync.useToken')}
          </button>
        </div>
      )}
      {msg ? <p className="error-text">{msg}</p> : null}
    </div>
  )
}

/** Elegir uno de tus repositorios de GitHub o crear uno privado nuevo. */
function RepoPicker({
  vaultName,
  disabled,
  onPick,
  lang,
  tr,
}: {
  vaultName: string
  disabled: boolean
  onPick: (repo: GhRepo) => void
  lang: Lang
  tr: Props['tr']
}) {
  const [repos, setRepos] = useState<GhRepo[] | null>(null)
  const [filter, setFilter] = useState('')
  const [name, setName] = useState(vaultName.replace(/[^\w.-]+/g, '-'))
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => {
    api
      .githubRepos()
      .then(setRepos)
      .catch((e) => setMsg(errorText(lang, e)))
  }, [lang])

  const shown = (repos ?? []).filter((r) => r.full_name.toLowerCase().includes(filter.toLowerCase())).slice(0, 8)
  return (
    <div className="sync-repos">
      <div className="sync-inline">
        <input value={name} onChange={(e) => setName(e.target.value)} spellCheck={false} />
        <button
          className="btn-primary btn-small"
          disabled={disabled || !name.trim()}
          onClick={async () => {
            setMsg(null)
            try {
              onPick(await api.githubCreateRepo(name, true))
            } catch (e) {
              setMsg(errorText(lang, e))
            }
          }}
        >
          {tr('sync.createRepo')}
        </button>
      </div>
      <input
        className="sync-filter"
        value={filter}
        placeholder={tr('sync.searchRepos')}
        onChange={(e) => setFilter(e.target.value)}
      />
      {repos === null && !msg ? <div className="q-loading" /> : null}
      <ul className="sync-repo-list">
        {shown.map((r) => (
          <li key={r.full_name}>
            <button type="button" disabled={disabled} onClick={() => onPick(r)}>
              {r.private ? <Lock size={14} /> : <Globe size={14} />} {r.full_name}
            </button>
          </li>
        ))}
      </ul>
      {msg ? <p className="error-text">{msg}</p> : null}
    </div>
  )
}

/** Cualquier remoto HTTPS (GitHub, GitLab, Gitea…) escrito a mano. */
function ManualRemote({
  current,
  disabled,
  onSave,
  tr,
}: {
  current: string | null
  disabled: boolean
  onSave: (url: string) => void
  tr: Props['tr']
}) {
  const [open, setOpen] = useState(false)
  const [url, setUrl] = useState(current ?? '')
  if (!open) {
    return (
      <button type="button" className="link-button" onClick={() => setOpen(true)}>
        {tr('sync.manualRemote')}
      </button>
    )
  }
  return (
    <div className="sync-inline">
      <input value={url} placeholder="https://github.com/usuario/notas.git" onChange={(e) => setUrl(e.target.value)} spellCheck={false} />
      <button className="btn-primary btn-small" disabled={disabled || !url.trim()} onClick={() => onSave(url)}>
        {tr('sync.saveRemote')}
      </button>
    </div>
  )
}
