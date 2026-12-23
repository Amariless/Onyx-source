import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, Check, Copy, ExternalLink, Globe, Lock } from 'lucide-react'
import type { DeviceCode, GhRepo, SyncResult, SyncSettings } from '@onyx/format'
import type { I18nKey, Lang } from '@onyx/i18n'
import { api, errorText } from '../api'
import type { SyncController } from '../useSync'
import { ConfirmDialog, type ConfirmRequest } from './ConfirmDialog'
import { useDialog } from '../dialogs'

type Tr = (key: I18nKey, vars?: Record<string, string | number>) => string

interface Props {
  sync: SyncController
  /** Nombre de la carpeta del vault (nombre sugerido para el repositorio) */
  vaultName: string
  lang: Lang
  onClose: () => void
  tr: Tr
}

const TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=repo&description=Onyx'

/** `https://github.com/usuario/notas.git` → `usuario/notas` (o la URL tal cual). */
export function repoLabel(url: string): string {
  const m = /github\.com[/:]([^/]+\/[^/]+?)(\.git)?$/i.exec(url)
  return m ? m[1] : url
}

/** La página del repositorio en GitHub (o null si el remoto no es de GitHub). */
export function repoPage(url: string): string | null {
  return /github\.com/i.test(url) ? url.replace(/\.git$/, '') : null
}

/**
 * Copia texto al portapapeles. En Linux lo hace el sistema (WebKitGTK no deja
 * escribir fuera del clic que lo pidió); en el resto, el webview.
 */
async function copyText(text: string): Promise<boolean> {
  try {
    await api.copyText(text)
    return true
  } catch {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      return false
    }
  }
}

/** Lo que hacen el asistente y Ajustes › Sincronización (igual en los dos). */
export function useSyncActions(sync: SyncController, lang: Lang, tr: Tr) {
  const [msg, setMsg] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [working, setWorking] = useState(false)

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

  return {
    msg,
    done,
    working,
    act,
    ensureGit,
    syncNow: () =>
      act(async () => {
        await ensureGit()
        const r = await sync.syncNow()
        if (r) setDone(resultText(r))
      }),
    pickRepo: (repo: GhRepo) =>
      act(async () => {
        await ensureGit()
        const next = await api.syncSetRemote(repo.clone_url)
        // con el repositorio elegido, sincroniza sola (se puede quitar)
        sync.setInfo(next.settings.autosync ? next : await api.syncSaveSettings({ ...next.settings, autosync: true }))
        const r = await sync.syncNow()
        if (r) setDone(resultText(r))
      }),
    setRemote: (url: string) =>
      act(async () => {
        await ensureGit()
        sync.setInfo(await api.syncSetRemote(url))
      }),
    saveSettings: (patch: Partial<SyncSettings>) =>
      act(async () => sync.setInfo(await api.syncSaveSettings({ ...sync.info!.settings, ...patch }))),
    /** Deja de sincronizar con el repositorio (sigue en GitHub; las notas, aquí) */
    disconnect: () => act(async () => sync.setInfo(await api.syncRemoveRemote())),
    logout: () =>
      act(async () => {
        await api.githubLogout()
        await sync.refresh()
      }),
    onConnected: async () => {
      await sync.refresh()
      await ensureGit()
    },
  }
}

/** Error o resultado de la última acción, bajo los controles. */
export function SyncFeedback({ msg, done, error }: { msg: string | null; done: string | null; error: string | null }) {
  if (msg || error) return <p className="error-text">{msg ?? error}</p>
  if (!done) return null
  return (
    <p className="sync-done" role="status">
      <Check size={14} /> {done}
    </p>
  )
}

/**
 * Sincronización con GitHub, como un GitHub Desktop pequeño: conectar la
 * cuenta (el navegador pide permiso, sin tokens), crear el repositorio privado
 * del proyecto y listo. Git se activa solo cuando hace falta; lo técnico
 * (token, otra URL, solo en este equipo) queda en «Opciones avanzadas». Se
 * abre desde el botón de la nube; Ajustes tiene los mismos controles.
 */
export function SyncPanel({ sync, vaultName, lang, onClose, tr }: Props) {
  const { info } = sync
  const a = useSyncActions(sync, lang, tr)
  const status = info?.status
  const account = info?.account ?? null
  const remote = status?.remote ?? null
  const page = remote ? repoPage(remote) : null

  const dialog = useDialog(onClose)
  return (
    <div ref={dialog} className="dialog-overlay" role="dialog" aria-modal="true" aria-label={tr('sync.title')} onClick={onClose}>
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
                <button className="btn-ghost btn-small" disabled={a.working} onClick={() => void a.logout()}>
                  {tr('sync.logout')}
                </button>
              </div>
            ) : (
              <GithubLogin deviceFlow={!!info?.device_flow} onConnected={a.onConnected} lang={lang} tr={tr} />
            )}
          </div>
        </section>

        <section className={`sync-step ${account || remote ? '' : 'is-later'}`}>
          <span className={`sync-step-num ${remote && !sync.gone ? 'is-done' : ''}`}>{remote && !sync.gone ? <Check size={13} /> : 2}</span>
          <div className="sync-step-body">
            <h3>{tr('sync.step2')}</h3>
            {remote && sync.gone ? (
              <RepoGone remote={remote} account={!!account} vaultName={vaultName} actions={a} lang={lang} tr={tr} />
            ) : remote ? (
              <>
                <div className="sync-repo-row">
                  <Lock size={14} />
                  <b>{repoLabel(remote)}</b>
                  {page ? (
                    <button type="button" className="link-button" onClick={() => void api.openUrl(page)}>
                      {tr('sync.openRepo')} <ExternalLink size={13} />
                    </button>
                  ) : null}
                </div>
                <RepoActions remote={remote} actions={a} tr={tr} />
              </>
            ) : account ? (
              <RepoSetup vaultName={vaultName} disabled={a.working} onPick={a.pickRepo} lang={lang} tr={tr} />
            ) : (
              <p className="settings-hint">{tr('sync.repoDesc')}</p>
            )}
            {remote && status?.last_commit ? (
              <p className="settings-hint">{tr('sync.lastCommit', { when: new Date(status.last_commit).toLocaleString(lang) })}</p>
            ) : null}
          </div>
        </section>

        {remote && !sync.gone ? (
          <label className="settings-check sync-auto">
            <input type="checkbox" checked={!!info?.settings.autosync} onChange={(e) => void a.saveSettings({ autosync: e.target.checked })} />
            {tr('sync.autoDesc')}
          </label>
        ) : null}

        <details className="sync-advanced">
          <summary>{tr('sync.advanced')}</summary>
          {remote ? <IntervalChips sync={sync} onPick={(m) => void a.saveSettings({ interval: m })} tr={tr} /> : null}
          {status?.enabled ? (
            <div className="sync-facts">
              <span>
                {tr('sync.branch')}: <b>{status.branch}</b>
              </span>
              <span>{tr('sync.changes', { n: status.changes })}</span>
            </div>
          ) : (
            <button type="button" className="link-button" disabled={a.working} onClick={() => void a.act(a.ensureGit)}>
              {tr('sync.localOnlyEnable')}
            </button>
          )}
          {!account && info?.device_flow ? <TokenFallback onConnected={a.onConnected} lang={lang} tr={tr} /> : null}
          <ManualRemote current={remote} disabled={a.working} onSave={(url) => void a.setRemote(url)} tr={tr} />
        </details>

        <SyncFeedback msg={a.msg} done={a.done} error={sync.gone ? null : sync.error} />
        <div className="dialog-actions">
          <button className="btn-ghost" onClick={onClose}>
            {tr('sync.close')}
          </button>
          {(remote && !sync.gone) || (status?.enabled && !account) ? (
            <button className="btn-primary" disabled={sync.busy || a.working} onClick={() => void a.syncNow()}>
              {sync.busy ? tr('sync.busy') : remote ? tr('sync.now') : tr('sync.commitNow')}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
}

type SyncActions = ReturnType<typeof useSyncActions>

/**
 * Dejar de usar el repositorio: desconectarlo (sigue en GitHub) o borrarlo.
 * Borrar lo hace GitHub en su página (abajo, «Delete this repository»): para
 * hacerlo desde aquí Onyx tendría que pedir permiso para borrar cualquier
 * repositorio de la cuenta, y eso no lo necesita para nada más.
 */
export function RepoActions({ remote, actions, tr }: { remote: string; actions: SyncActions; tr: Tr }) {
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null)
  const page = repoPage(remote)
  const name = repoLabel(remote)
  return (
    <div className="sync-repo-actions">
      <button
        type="button"
        className="link-button"
        disabled={actions.working}
        onClick={() =>
          setConfirm({
            title: tr('sync.disconnectTitle', { name }),
            body: tr('sync.disconnectBody'),
            confirm: tr('sync.disconnect'),
            cancel: tr('sync.cancel'),
            onConfirm: () => void actions.disconnect(),
          })
        }
      >
        {tr('sync.disconnect')}
      </button>
      {page ? (
        <button
          type="button"
          className="link-button is-danger"
          disabled={actions.working}
          onClick={() =>
            setConfirm({
              title: tr('sync.deleteTitle', { name }),
              body: tr('sync.deleteBody'),
              confirm: tr('sync.deleteGo'),
              cancel: tr('sync.cancel'),
              danger: true,
              onConfirm: () => {
                void actions.disconnect()
                void api.openUrl(`${page}/settings`)
              },
            })
          }
        >
          {tr('sync.delete')}
        </button>
      ) : null}
      {confirm ? createPortal(<ConfirmDialog req={confirm} onClose={() => setConfirm(null)} />, document.body) : null}
    </div>
  )
}

/** El repositorio ya no está en GitHub: otro (nuevo o uno tuyo) o desconectarlo. */
export function RepoGone({
  remote,
  account,
  vaultName,
  actions,
  lang,
  tr,
}: {
  remote: string
  account: boolean
  vaultName: string
  actions: SyncActions
  lang: Lang
  tr: Tr
}) {
  return (
    <div className="sync-gone" role="alert">
      <p className="sync-gone-title">
        <AlertTriangle size={15} /> {tr('sync.goneTitle', { name: repoLabel(remote) })}
      </p>
      <p className="settings-hint">{tr('sync.goneBody')}</p>
      {account ? <RepoSetup vaultName={vaultName} disabled={actions.working} onPick={actions.pickRepo} lang={lang} tr={tr} /> : null}
      <button type="button" className="btn-ghost btn-small" disabled={actions.working} onClick={() => void actions.disconnect()}>
        {tr('sync.goneDisconnect')}
      </button>
    </div>
  )
}

/** Cada cuánto sincroniza la automática. */
export function IntervalChips({ sync, onPick, tr }: { sync: SyncController; onPick: (minutes: number) => void; tr: Tr }) {
  const settings = sync.info?.settings
  return (
    <div className="settings-options">
      {[5, 10, 30, 60].map((m) => (
        <button
          key={m}
          type="button"
          className={`settings-chip ${settings?.interval === m ? 'is-active' : ''}`}
          disabled={!settings?.autosync}
          onClick={() => onPick(m)}
        >
          {tr('sync.minutes', { n: m })}
        </button>
      ))}
    </div>
  )
}

/** El logo de GitHub (Octicons «mark-github», MIT). */
export function GithubMark({ size = 18 }: { size?: number }) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} fill="currentColor" aria-hidden="true">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
    </svg>
  )
}

/**
 * Conectar la cuenta: Onyx abre GitHub en el navegador con un código ya
 * copiado; al aceptar allí, queda conectada (Device Flow, sin tokens). Si la
 * build no tiene app OAuth, se conecta con un token.
 */
export function GithubLogin({
  deviceFlow,
  onConnected,
  lang,
  tr,
}: {
  deviceFlow: boolean
  onConnected: () => Promise<void>
  lang: Lang
  tr: Tr
}) {
  const [code, setCode] = useState<DeviceCode | null>(null)
  /** Veces que se copió (cambia la clave y repite el destello) o -1 si falló */
  const [copies, setCopies] = useState(0)
  const [msg, setMsg] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])

  // sin inicio de sesión por código (compilación sin app de GitHub): el token,
  // escondido en «Avanzado» (pedir un token asusta a quien no programa)
  if (!deviceFlow)
    return (
      <details className="sync-advanced">
        <summary>{tr('sync.tokenAdvanced')}</summary>
        <TokenLogin onConnected={onConnected} lang={lang} tr={tr} />
      </details>
    )

  const copy = async (c: DeviceCode) => {
    const ok = await copyText(c.user_code)
    setCopies((n) => (ok ? Math.max(0, n) + 1 : -1))
  }

  const start = async () => {
    setMsg(null)
    setStarting(true)
    try {
      const c = await api.githubDeviceStart()
      setCopies(0)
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
    } finally {
      setStarting(false)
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
          <p>{tr('sync.enterCode')}</p>
          <span key={copies} className={`sync-code-value ${copies > 0 ? 'is-copied' : ''}`}>
            {code.user_code}
          </span>
          <div>
            <button type="button" className={`sync-copy ${copies > 0 ? 'is-copied' : ''}`} onClick={() => void copy(code)}>
              {copies > 0 ? <Check size={15} /> : <Copy size={15} />} {tr(copies > 0 ? 'sync.copied' : 'sync.copyCode')}
            </button>
          </div>
          {copies < 0 ? <p className="error-text">{tr('sync.copyFailed')}</p> : null}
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
          <button type="button" className="github-btn" disabled={starting} onClick={() => void start()}>
            <GithubMark size={20} />
            {tr('sync.login')}
          </button>
        </>
      )}
      {msg ? <p className="error-text">{msg}</p> : null}
    </div>
  )
}

/** Conectar pegando un token personal de GitHub (opción avanzada). */
/**
 * El token como último recurso (redes que bloquean el inicio de sesión con
 * código): escondido tras un enlace, para que nadie crea que hace falta.
 */
export function TokenFallback({ onConnected, lang, tr }: { onConnected: () => Promise<void>; lang: Lang; tr: Tr }) {
  const [open, setOpen] = useState(false)
  if (!open)
    return (
      <button type="button" className="link-button" onClick={() => setOpen(true)}>
        {tr('sync.useToken')}
      </button>
    )
  return <TokenLogin onConnected={onConnected} lang={lang} tr={tr} />
}

export function TokenLogin({ onConnected, lang, tr }: { onConnected: () => Promise<void>; lang: Lang; tr: Tr }) {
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
export function RepoSetup({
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
  tr: Tr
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
export function ManualRemote({
  current,
  disabled,
  onSave,
  tr,
}: {
  current: string | null
  disabled: boolean
  onSave: (url: string) => void
  tr: Tr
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
