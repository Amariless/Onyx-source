import { useState } from 'react'
import type { I18nKey } from '@onyx/i18n'
import { prepareUpdate, restartUpdated, type Update } from '../updater'

interface Props {
  update: Update
  /** Ya descargada (se instala sola): solo falta reiniciar */
  ready: boolean
  /** Guarda lo pendiente antes de reiniciar */
  beforeInstall: () => Promise<void>
  onDismiss: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/** Aviso discreto de versión nueva: instalar y reiniciar, o más tarde. */
export function UpdateBanner({ update, ready, beforeInstall, onDismiss, tr }: Props) {
  const [progress, setProgress] = useState<number | null | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const installing = progress !== undefined
  return (
    <div className="update-banner" role="status">
      <span>
        {tr(ready ? 'update.ready' : 'update.available', { version: update.version })}
        {installing && !ready ? ` · ${progress === null ? '…' : `${Math.round(progress * 100)} %`}` : ''}
      </span>
      {error ? <span className="error-text">{error}</span> : null}
      <button
        className="btn-primary btn-small"
        disabled={installing}
        onClick={async () => {
          setError(null)
          setProgress(null)
          try {
            await prepareUpdate(update, setProgress)
            await beforeInstall()
            await restartUpdated()
          } catch (e) {
            setProgress(undefined)
            setError(String(e))
          }
        }}
      >
        {installing ? tr('update.installing') : tr(ready ? 'update.restart' : 'update.install')}
      </button>
      {!installing ? (
        <button className="btn-ghost btn-small" onClick={onDismiss}>
          {tr('update.later')}
        </button>
      ) : null}
    </div>
  )
}
