import { useEffect, useRef, useState } from 'react'
import { Check, Copy, ExternalLink, Globe, Lock } from 'lucide-react'
import type { DeviceCode, GhRepo, SyncResult } from '@onyx/format'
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

/** `https://github.com/usuario/notas.git` → `usuario/notas` (o la URL tal cual). */
function repoLabel(url: string): string {
  const m = /github\.com[/:]([^/]+\/[^/]+?)(\.git)?$/i.exec(url)
  return m ? m[1] : url
}

/**
 * Sincronización con GitHub, como un GitHub Desktop pequeño: conectar la
 * cuenta (el navegador pide permiso, sin tokens), crear el repositorio privado
 * del proyecto y listo. Git se activa solo cuando hace falta; lo técnico
 * (token, otra URL, solo en este equipo) queda en «Opciones avanzadas».
 */
export function SyncPanel({ sync, vaultName, lang, onClose, tr }: Props) {
  const { info } = sync
  const [msg, setMsg] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const status = info?.status
  const account = info?.account ?? null
  const remote = status?.remote ?? null

  const act = async (fn: () => Promise<void>) => {
    setWorking(true)
    setMsg(null)
    setDone(null)
    try {
      await fn()
    } catch (e) {
      setMsg(errorText(lang, e))
    } finally {
      setWorking(false)
    }
  }

  /** Git en el proyecto: se activa solo, la primera vez que hace falta. */
  const ensureGit = async () => {
    if (!sync.info?.status.enabled) sync.setInfo(await api.syncInit())
  }

  const resultText = (r: SyncResult) =>
    r.outcome === 'committed'
      ? tr('sync.result.committed')
      : r.outcome === 'up_to_date'
        ? tr('sync.result.upToDate')
        : r.outcome === 'conflicts'
          ? null
          : tr('sync.result.synced')

  const syncNow = () =>
    act(async () => {
      await ensureGit()
      const r = await sync.syncNow()
      if (r) setDone(resultText(r))
    })

  const useRepo = (repo: GhRepo) =>
    act(async () => {
      await ensureGit()
      const next = await api.syncSetRemote(repo.clone_url)
      // con el repositorio elegido, sincroniza sola (se puede quitar abajo)
      sync.setInfo(next.settings.autosync ? next : await api.syncSaveSettings({ ...next.settings, autosync: true }))
      const r = await sync.syncNow()
      if (r) setDone(resultText(r))
    })

  return (
    <div className="dialog-overlay" role="dialog" aria-modal="true" aria-label={tr('sync.title')} onClick={onClose}>
      <div className="dialog settings-dialog sync-panel" onClick={(e) => e.stopPropagation()}>
        <h2>{tr('sync.title')}</h2>
        <p className="dialog-msg">{tr('sync.explain')}</p>

        <section className="sync-step">
          <span className={`sync-step-num ${account ? 'is-done' : ''}`}>{account ? <Check size={13} /> : 1}</span>
          <div className="sync-step-body">
            <h3>{tr('sync.step1')}</h3>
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
              <GithubLogin
                deviceFlow={!!info?.device_flow}
                onConnected={async () => {
                  await sync.refresh()
                  await ensureGit()
                }}
                lang={lang}
                tr={tr}
              />
            )}
          </div>
        </section>

        <section className={`sync-step ${account || remote ? '' : 'is-later'}`}>
          <span className={`sync-step-num ${remote ? 'is-done' : ''}`}>{remote ? <Check size={13} /> : 2}</span>
          <div className="sync-step-body">
            <h3>{tr('sync.step2')}</h3>
            {remote ? (
              <div className="sync-repo-row">
                <Lock size={14} />
                <b>{repoLabel(remote)}</b>
                {/github\.com/i.test(remote) ? (
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => void api.openUrl(remote.replace(/\.git$/, ''))}
                  >
                    {tr('sync.openRepo')} <ExternalLink size={13} />
                  </button>
                ) : null}
              </div>
            ) : account ? (
              <RepoSetup vaultName={vaultName} disabled={working} onPick={useRepo} lang={lang} tr={tr} />
            ) : (
              <p className="settings-hint">{tr('sync.repoDesc')}</p>
            )}
            {remote && status?.last_commit ? (
              <p className="settings-hint">{tr('sync.lastCommit', { when: new Date(status.last_commit).toLocaleString(lang) })}</p>
            ) : null}
          </div>
        </section>

        {remote ? (
          <label className="settings-check sync-auto">
            <input
              type="checkbox"
              checked={!!info?.settings.autosync}
              onChange={(e) => act(async () => sync.setInfo(await api.syncSaveSettings({ ...info!.settings, autosync: e.target.checked })))}
            />
            {tr('sync.autoDesc')}
          </label>
        ) : null}

        <details className="sync-advanced">
          <summary>{tr('sync.advanced')}</summary>
          {remote ? (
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
          ) : null}
          {status?.enabled ? (
            <div className="sync-facts">
              <span>
                {tr('sync.branch')}: <b>{status.branch}</b>
              </span>
              <span>{tr('sync.changes', { n: status.changes })}</span>
            </div>
          ) : (
            <button type="button" className="link-button" disabled={working} onClick={() => act(ensureGit)}>
              {tr('sync.localOnlyEnable')}
            </button>
          )}
          {!account && info?.device_flow ? <TokenLogin onConnected={sync.refresh} lang={lang} tr={tr} /> : null}
          <ManualRemote
            current={remote}
            disabled={working}
            onSave={(url) =>
              act(async () => {
                await ensureGit()
                sync.setInfo(await api.syncSetRemote(url))
              })
            }
            tr={tr}
          />
        </details>

        {msg || sync.error ? <p className="error-text">{msg ?? sync.error}</p> : null}
        {done && !msg && !sync.error ? (
          <p className="sync-done" role="status">
            <Check size={14} /> {done}
          </p>
        ) : null}
        <div className="dialog-actions">
          <button className="btn-ghost" onClick={onClose}>
            {tr('sync.close')}
          </button>
          {remote || (status?.enabled && !account) ? (
            <button className="btn-primary" disabled={sync.busy || working} onClick={() => void syncNow()}>
              {sync.busy ? tr('sync.busy') : remote ? tr('sync.now') : tr('sync.commitNow')}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
}

/**
 * Conectar la cuenta: Onyx abre GitHub en el navegador con un código ya
 * copiado; al aceptar allí, queda conectada (Device Flow, sin tokens). Si la
 * build no tiene app OAuth, se conecta con un token.
 */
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
  const [copied, setCopied] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])

  if (!deviceFlow) return <TokenLogin onConnected={onConnected} lang={lang} tr={tr} />

  const copy = (c: DeviceCode) =>
    navigator.clipboard
      ?.writeText(c.user_code)
      .then(() => setCopied(true))
      .catch(() => setCopied(false))

  const start = async () => {
    setMsg(null)
    try {
      const c = await api.githubDeviceStart()
      setCode(c)
      await copy(c)
      void api.openUrl(c.verification_uri).catch(() => {})
      let wait = Math.max(1, c.interval)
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

  const cancel = () => {
    window.clearTimeout(timer.current)
    setCode(null)
  }

  return (
    <div className="sync-login">
      {code ? (
        <div className="sync-code">
          <p>{tr(copied ? 'sync.codeCopied' : 'sync.enterCode')}</p>
          <div className="sync-code-row">
            <span className="sync-code-value">{code.user_code}</span>
            <button type="button" className="sb-icon-btn" title={tr('sync.copyCode')} aria-label={tr('sync.copyCode')} onClick={() => void copy(code)}>
              {copied ? <Check size={15} /> : <Copy size={15} />}
            </button>
          </div>
          <p className="settings-hint">{tr('sync.waiting')}</p>
          <div className="sync-inline">
            <button type="button" className="btn-ghost btn-small" onClick={() => void api.openUrl(code.verification_uri)}>
              {tr('sync.openGithub')} <ExternalLink size={13} />
            </button>
            <button type="button" className="link-button" onClick={cancel}>
              {tr('sync.cancel')}
            </button>
          </div>
        </div>
      ) : (
        <>
          <p className="settings-hint">{tr('sync.loginDesc')}</p>
          <button className="btn-primary" onClick={() => void start()}>
            {tr('sync.login')}
          </button>
        </>
      )}
      {msg ? <p className="error-text">{msg}</p> : null}
    </div>
  )
}

/** Conectar pegando un token personal de GitHub (opción avanzada). */
function TokenLogin({ onConnected, lang, tr }: { onConnected: () => Promise<void>; lang: Lang; tr: Props['tr'] }) {
  const [token, setToken] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setMsg(null)
    setBusy(true)
    try {
      await api.githubSetToken(token)
      setToken('')
      await onConnected()
    } catch (e) {
      setMsg(errorText(lang, e))
    } finally {
      setBusy(false)
    }
  }
  return (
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
          aria-label={tr('sync.tokenDesc')}
          onChange={(e) => setToken(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && token.trim() && void save()}
          spellCheck={false}
          autoComplete="off"
        />
        <button className="btn-primary btn-small" disabled={!token.trim() || busy} onClick={() => void save()}>
          {tr('sync.connect')}
        </button>
      </div>
      {msg ? <p className="error-text">{msg}</p> : null}
    </div>
  )
}

/**
 * Dónde se guardan las notas: un repositorio privado nuevo con el nombre del
 * proyecto (un clic) o uno que ya tengas.
 */
function RepoSetup({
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
  const [existing, setExisting] = useState(false)
  const [repos, setRepos] = useState<GhRepo[] | null>(null)
  const [filter, setFilter] = useState('')
  const [name, setName] = useState(vaultName)
  const [msg, setMsg] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  useEffect(() => {
    if (!existing || repos) return
    api
      .githubRepos()
      .then(setRepos)
      .catch((e) => setMsg(errorText(lang, e)))
  }, [existing, repos, lang])

  const create = async () => {
    setMsg(null)
    setCreating(true)
    try {
      onPick(await api.githubCreateRepo(name.trim() || vaultName, true))
    } catch (e) {
      setMsg(errorText(lang, e))
    } finally {
      setCreating(false)
    }
  }

  const shown = (repos ?? []).filter((r) => r.full_name.toLowerCase().includes(filter.toLowerCase())).slice(0, 8)
  return (
    <div className="sync-repos">
      <p className="settings-hint">{tr('sync.repoDesc')}</p>
      <div className="sync-inline">
        <input value={name} onChange={(e) => setName(e.target.value)} spellCheck={false} aria-label={tr('sync.repoName')} />
        <button className="btn-primary btn-small" disabled={disabled || creating || !name.trim()} onClick={() => void create()}>
          <Lock size={13} /> {tr('sync.createRepo')}
        </button>
      </div>
      {existing ? (
        <>
          <input className="sync-filter" value={filter} placeholder={tr('sync.searchRepos')} onChange={(e) => setFilter(e.target.value)} />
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
        </>
      ) : (
        <button type="button" className="link-button" onClick={() => setExisting(true)}>
          {tr('sync.useExisting')}
        </button>
      )}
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
