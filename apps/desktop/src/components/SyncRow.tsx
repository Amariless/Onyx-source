import { AlertTriangle, Cloud, CloudCheck, CloudOff, CloudUpload, MoreHorizontal, RefreshCw } from 'lucide-react'
import type { I18nKey } from '@onyx/i18n'
import type { SyncController } from '../useSync'

interface Props {
  sync: SyncController
  /** Abre el panel de sincronización */
  onOpen: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/**
 * Sincronización en la barra lateral, siempre a la vista: sin configurar
 * invita a conectar GitHub; configurada, clic sincroniza y el botón de la
 * derecha abre el panel. Con conflictos abre el diálogo para resolverlos.
 */
export function SyncRow({ sync, onOpen, tr }: Props) {
  const st = sync.info?.status
  if (!st) return null
  let Icon = Cloud
  let label = ''
  let cls = ''
  let onClick: () => void = () => void sync.syncNow()
  const pending = st.changes + st.ahead + st.behind
  const when = sync.last ? new Date(sync.last.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : null
  if (!st.enabled) {
    Icon = CloudOff
    label = tr('sync.connectGithub')
    cls = 'is-off'
    onClick = onOpen
  } else if (sync.busy) {
    Icon = RefreshCw
    label = tr('sync.busy')
    cls = 'is-busy'
  } else if (st.merging || sync.conflicts) {
    Icon = AlertTriangle
    label = tr('sync.conflicts')
    cls = 'is-warn'
    onClick = sync.openConflicts
  } else if (sync.error) {
    Icon = AlertTriangle
    label = tr('sync.failed')
    cls = 'is-error'
  } else if (!st.remote) {
    Icon = Cloud
    label = tr('sync.localOnly')
    onClick = onOpen
  } else if (pending) {
    Icon = CloudUpload
    label = tr('sync.pending', { n: pending })
  } else {
    Icon = CloudCheck
    label = when ? tr('sync.syncedAt', { when }) : tr('sync.synced')
    cls = 'is-ok'
  }
  const title = [st.remote ?? tr('sync.noRemoteShort'), sync.error, st.enabled ? tr('sync.chipHint') : null]
    .filter(Boolean)
    .join('\n')
  return (
    <div className={`sb-sync ${cls}`}>
      <button type="button" className="sb-item sb-sync-main" onClick={onClick} title={title}>
        <span className="sb-item-icon">
          <Icon size={16} className={sync.busy ? 'spin' : undefined} />
        </span>
        <span className="sb-item-label">{label}</span>
      </button>
      {st.enabled ? (
        <button type="button" className="sb-icon-btn sb-mini" onClick={onOpen} title={tr('sync.title')}>
          <MoreHorizontal size={15} />
        </button>
      ) : null}
    </div>
  )
}
