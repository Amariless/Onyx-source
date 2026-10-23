import { useState } from 'react'
import type { I18nKey } from '@onyx/i18n'
import { installUpdate, type Update } from '../updater'

interface Props {
  update: Update
  /** Guarda lo pendiente antes de reiniciar */
  beforeInstall: () => Promise<void>
  onDismiss: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/** Aviso discreto de versión nueva: instalar y reiniciar, o más tarde. */
export function UpdateBanner({ update, beforeInstall, onDismiss, tr }: Props) {
  const [progress, setProgress] = useState<number | null | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const installing = progress !== undefined
  return (
    <div className="update-banner" role="status">
      <span>
        {tr('update.available', { version: update.version })}
        {installing ? ` · ${progress === null ? '…' : `${Math.round(progress * 100)} %`}` : ''}
      </span>
      {error ? <span className="error-text">{error}</span> : null}
      <button
        className="btn-primary btn-small"
        disabled={installing}
        onClick={async () => {
          setProgress(null)
          try {
            await beforeInstall()
            await installUpdate(update, setProgress)
          } catch (e) {
            setProgress(undefined)
            setError(String(e))
          }
        }}
      >
        {installing ? tr('update.installing') : tr('update.install')}
      </button>
      {!installing ? (
        <button className="btn-ghost btn-small" onClick={onDismiss}>
          {tr('update.later')}
        </button>
      ) : null}
    </div>
  )
}
