import { AlertTriangle, CloudCheck, CloudDownload, CloudOff, CloudUpload, RefreshCw, SlidersHorizontal, type LucideIcon } from 'lucide-react'
import type { I18nKey } from '@onyx/i18n'
import type { SyncController } from '../useSync'

interface Props {
  sync: SyncController
  /** Abre el panel de sincronización */
  onOpen: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/**
 * Botón de GitHub en el pie de la barra lateral. Cuatro estados: sin
 * sincronizar, sincronizado, con cambios sin subir y con cambios por traer
 * (más «sincronizando» y los avisos de conflicto o error). Clic sincroniza
 * (o abre el panel si aún no está configurado); clic derecho abre el panel.
 */
export function SyncRow({ sync, onOpen, tr }: Props) {
  const st = sync.info?.status
  if (!st) return null
  let Icon: LucideIcon = CloudCheck
  let label = ''
  let cls = ''
  let badge = 0
  let onClick: () => void = () => void sync.syncNow()
  const local = st.changes + st.ahead
  const when = sync.last ? new Date(sync.last.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : null
  if (!st.enabled || !st.remote) {
    Icon = CloudOff
    label = st.enabled ? tr('sync.localOnly') : tr('sync.connectGithub')
    cls = 'is-off'
    onClick = onOpen
  } else if (sync.busy) {
    Icon = RefreshCw
    label = tr('sync.busy')
    cls = 'is-busy'
  } else if (sync.gone) {
    // el repositorio se borró en GitHub: el panel ofrece otro o desconectarlo
    Icon = AlertTriangle
    label = tr('sync.goneShort')
    cls = 'is-error'
    onClick = onOpen
  } else if (st.merging || sync.conflicts) {
    Icon = AlertTriangle
    label = tr('sync.conflicts')
    cls = 'is-warn'
    onClick = sync.openConflicts
  } else if (sync.error) {
    Icon = AlertTriangle
    label = tr('sync.failed')
    cls = 'is-error'
  } else if (st.behind) {
    Icon = CloudDownload
    label = tr('sync.behind', { n: st.behind })
    cls = 'is-behind'
    badge = st.behind
  } else if (local) {
    Icon = CloudUpload
    label = tr('sync.ahead', { n: local })
    cls = 'is-ahead'
    badge = local
  } else {
    label = when ? tr('sync.syncedAt', { when }) : tr('sync.synced')
    cls = 'is-ok'
  }
  const title = [label, st.remote, sync.error, st.enabled && st.remote ? tr('sync.chipHint') : null].filter(Boolean).join('\n')
  const configured = st.enabled && !!st.remote
  // con texto: un icono solo no decía que ahí se sube el proyecto a GitHub
  return (
    <div className="sb-sync-row">
      <button
        type="button"
        className={`sb-foot-btn sb-sync ${cls}`}
        onClick={onClick}
        onContextMenu={(e) => {
          e.preventDefault()
          onOpen()
        }}
        title={title}
        aria-label={label}
      >
        <Icon size={17} className={sync.busy ? 'spin' : undefined} />
        <span className="sb-sync-label">{label}</span>
        {badge ? <span className="sb-foot-badge">{badge > 99 ? '99+' : badge}</span> : null}
      </button>
      {configured ? (
        // el panel (repositorio, rama, desconectar…), también sin clic derecho (móvil)
        <button type="button" className="sb-foot-btn" onClick={onOpen} title={tr('sync.title')} aria-label={tr('sync.title')}>
          <SlidersHorizontal size={15} />
        </button>
      ) : null}
    </div>
  )
}
