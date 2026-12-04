import { useEffect, useState } from 'react'
import type { Snapshot } from '@onyx/format'
import type { I18nKey, Lang } from '@onyx/i18n'
import { api, errorText } from '../api'
import { useDialog } from '../dialogs'

interface Props {
  path: string
  lang: Lang
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
  onClose: () => void
  /** Guarda lo pendiente antes de restaurar (la versión actual también queda en el historial). */
  beforeRestore: () => Promise<void>
  onRestored: () => void
}

/** Versiones anteriores de una nota (red de seguridad local, fuera del vault). */
export function HistoryDialog({ path, lang, tr, onClose, beforeRestore, onRestored }: Props) {
  const [list, setList] = useState<Snapshot[] | null>(null)
  const [current, setCurrent] = useState<Snapshot | null>(null)
  const [preview, setPreview] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api
      .listSnapshots(path)
      .then((l) => {
        setList(l)
        setCurrent(l[0] ?? null)
      })
      .catch((e) => setError(errorText(lang, e)))
  }, [path, lang])

  useEffect(() => {
    if (!current) return
    api
      .readSnapshot(path, current.id)
      .then(setPreview)
      .catch((e) => setError(errorText(lang, e)))
  }, [path, current, lang])

  const fmt = new Intl.DateTimeFormat(lang === 'es' ? 'es-ES' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' })

  const dialog = useDialog(onClose)
  return (
    <div ref={dialog} className="dialog-overlay" role="dialog" aria-modal="true" aria-label={tr('history.title')} onClick={onClose}>
      <div className="dialog history-dialog" onClick={(e) => e.stopPropagation()}>
        <h2>{tr('history.title')}</h2>
        {error ? <p className="dialog-msg">{error}</p> : null}
        {list && list.length === 0 ? <p className="dialog-msg">{tr('history.empty')}</p> : null}
        {list && list.length > 0 ? (
          <div className="history-body">
            <ul className="history-list">
              {list.map((s) => (
                <li key={s.id}>
                  <button className={s.id === current?.id ? 'is-active' : ''} onClick={() => setCurrent(s)}>
                    <span>{fmt.format(new Date(s.created))}</span>
                    <span className="history-size">{tr('history.size', { kb: Math.max(1, Math.round(s.size / 1024)) })}</span>
                  </button>
                </li>
              ))}
            </ul>
            <pre className="history-preview">{preview}</pre>
          </div>
        ) : null}
        <div className="dialog-actions">
          <button className="btn-ghost" onClick={onClose}>
            {tr('history.close')}
          </button>
          {current ? (
            <button
              className="btn-primary"
              onClick={async () => {
                try {
                  await beforeRestore()
                  await api.restoreSnapshot(path, current.id)
                  onRestored()
                  onClose()
                } catch (e) {
                  setError(errorText(lang, e))
                }
              }}
            >
              {tr('history.restore')}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
