import { useEffect, useState } from 'react'
import { isMobile } from '../platform'
import type { I18nKey } from '@onyx/i18n'
import { api } from '../api'
import { useDialog } from '../dialogs'
import { appVersion, applyUpdate, canInstall, prepareUpdate, type NewVersion } from '../updater'

interface Props {
  found: NewVersion
  /** Ya descargada (se instala sola): solo falta reiniciar */
  ready: boolean
  /** Guarda lo pendiente antes de reiniciar */
  beforeInstall: () => Promise<void>
  onClose: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/** Ventana de versión nueva, al abrir Onyx: actualizar ahora o más tarde. */
export function UpdateDialog({ found, ready, beforeInstall, onClose, tr }: Props) {
  const [mine, setMine] = useState('')
  useEffect(() => void appVersion().then(setMine), [])
  /** undefined: parada · null: sin saber cuánto falta · 0..1 */
  const [progress, setProgress] = useState<number | null | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  /** Android: en qué va la instalación */
  const [android, setAndroid] = useState<'permission' | 'started' | 'confirm' | null>(null)
  useEffect(() => {
    const on = (e: Event) => {
      const { status, message } = (e as CustomEvent<{ status: string; message: string }>).detail ?? {}
      if (status === 'confirm') setAndroid('confirm')
      else if (status === 'cancelled' || status === 'pending') setAndroid(null)
      else if (status === 'failed') {
        setAndroid(null)
        setError(message || 'error')
      }
    }
    window.addEventListener('onyx-update', on)
    return () => window.removeEventListener('onyx-update', on)
  }, [])
  const busy = progress !== undefined
  const dialog = useDialog(busy ? null : onClose)
  const own = canInstall(found)
  const page = found.release ? (found.release.download ?? found.release.url) : 'https://github.com/Amariless/Onyx-releases/releases/latest'

  const go = async () => {
    if (!own) {
      void api.openUrl(page)
      onClose()
      return
    }
    setError(null)
    setProgress(null)
    try {
      await prepareUpdate(found, setProgress)
      await beforeInstall()
      setAndroid(found.release ? await applyUpdate() : null)
      if (!found.release) await applyUpdate()
    } catch (e) {
      setError(e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e))
    }
    setProgress(undefined)
  }

  return (
    <div ref={dialog} className="dialog-overlay" role="dialog" aria-modal="true" aria-label={tr('update.title')}>
      <div className="dialog update-dialog">
        <h2>{tr(ready ? 'update.titleReady' : 'update.title')}</h2>
        <p className="update-versions">{tr('update.versions', { version: found.version, mine: mine || '…' })}</p>
        {found.notes ? <p className="update-notes">{found.notes}</p> : null}
        {busy && !ready ? (
          <div className="update-progress">
            <progress aria-label={tr('update.downloading')} value={progress ?? undefined} max={1} />
            <span>{progress === null ? tr('update.downloading') : `${Math.round(progress * 100)} %`}</span>
          </div>
        ) : null}
        {android ? (
          <p className="update-notes" role="status">
            {tr(android === 'permission' ? 'update.androidPermission' : android === 'confirm' ? 'update.androidConfirm' : 'update.androidInstalling')}
          </p>
        ) : null}
        {error ? (
          <p className="error-text" role="alert">
            {tr('update.failed', { error })}{' '}
            <button type="button" className="btn-ghost btn-small" onClick={() => void api.openUrl(page)}>
              {tr('update.byHand')}
            </button>
          </p>
        ) : null}
        <div className="dialog-actions">
          <button type="button" className="btn-ghost" disabled={busy} onClick={onClose}>
            {tr('update.later')}
          </button>
          <button type="button" className="btn-primary" disabled={busy || android === 'started'} autoFocus onClick={() => void go()}>
            {tr(busy || android === 'started' ? 'update.installing' : ready && !isMobile() ? 'update.restart' : own ? 'update.install' : 'update.download')}
          </button>
        </div>
      </div>
    </div>
  )
}
