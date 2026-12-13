import { useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, CloudCheck, CloudDownload, CloudOff, CloudUpload, Copy, KeyRound, RefreshCw, SlidersHorizontal, Unlink, type LucideIcon } from 'lucide-react'
import type { I18nKey } from '@onyx/i18n'
import { api } from '../api'
import type { SyncController } from '../useSync'
import { ConfirmDialog, type ConfirmRequest } from './ConfirmDialog'
import { useOutsideClose } from './popover'
import { repoLabel } from './SyncPanel'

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
 * Con un error, el clic abre un menú con el porqué y cómo arreglarlo (antes
 * solo reintentaba y volvía a fallar igual).
 */
export function SyncRow({ sync, onOpen, tr }: Props) {
  /** Menú del error, sobre el botón */
  const [menu, setMenu] = useState<DOMRect | null>(null)
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null)
  const st = sync.info?.status
  if (!st) return null
  let Icon: LucideIcon = CloudCheck
  let label = ''
  let cls = ''
  let badge = 0
  let onClick: (e: React.MouseEvent<HTMLButtonElement>) => void = () => void sync.syncNow()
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
    onClick = (e) => setMenu(menu ? null : e.currentTarget.getBoundingClientRect())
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
        aria-haspopup={sync.error ? 'menu' : undefined}
        aria-expanded={sync.error ? !!menu : undefined}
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
      {menu && sync.error && !sync.busy
        ? createPortal(
            <SyncErrorMenu
              anchor={menu}
              sync={sync}
              tr={tr}
              onClose={() => setMenu(null)}
              onOpen={onOpen}
              onRemove={() =>
                setConfirm({
                  title: tr('sync.disconnectTitle', { name: repoLabel(st.remote ?? '') }),
                  body: tr('sync.disconnectBody'),
                  confirm: tr('sync.remove'),
                  cancel: tr('sync.cancel'),
                  onConfirm: () => void api.syncRemoveRemote().then(sync.setInfo, () => sync.refresh()),
                })
              }
            />,
            document.body,
          )
        : null}
      {confirm ? createPortal(<ConfirmDialog req={confirm} onClose={() => setConfirm(null)} />, document.body) : null}
    </div>
  )
}

/** Arreglos que se proponen para cada error */
const FIXES: Record<string, I18nKey> = {
  sync_auth: 'sync.fix.sync_auth',
  sync_network: 'sync.fix.sync_network',
  sync_ssh: 'sync.fix.sync_ssh',
  sync_busy: 'sync.fix.sync_busy',
  sync_no_remote: 'sync.fix.sync_no_remote',
}

function SyncErrorMenu({
  anchor,
  sync,
  tr,
  onClose,
  onOpen,
  onRemove,
}: {
  anchor: DOMRect
  sync: SyncController
  tr: Props['tr']
  onClose: () => void
  onOpen: () => void
  onRemove: () => void
}) {
  const ref = useOutsideClose<HTMLDivElement>(onClose)
  const code = sync.failure?.code ?? 'io'
  const run = (fn: () => void) => () => {
    onClose()
    fn()
  }
  // la cuenta o la dirección del repositorio se arreglan en el panel
  const viaSettings = code === 'sync_auth' || code === 'sync_ssh' || code === 'sync_no_remote'
  return (
    <div
      ref={ref}
      className="context-menu sync-error-menu"
      role="menu"
      style={{ left: Math.max(8, anchor.left), bottom: Math.max(8, window.innerHeight - anchor.top + 6) }}
    >
      <div className="sync-error-head">
        <AlertTriangle size={16} />
        <strong>{tr('sync.errorTitle')}</strong>
      </div>
      {/* los errores conocidos ya se explican con su arreglo; los demás, con su mensaje */}
      {FIXES[code] ? null : <p className="sync-error-why">{sync.error}</p>}
      <p className="sync-error-fix">{tr(FIXES[code] ?? 'sync.fix.generic')}</p>
      {sync.failure?.detail && sync.failure.detail !== sync.error ? (
        <code className="sync-error-detail">{sync.failure.detail}</code>
      ) : null}
      <div className="context-sep" />
      {viaSettings ? (
        <button type="button" role="menuitem" onClick={run(onOpen)}>
          <KeyRound size={15} />
          {code === 'sync_auth' ? tr('sync.reconnect') : tr('sync.openSettings')}
        </button>
      ) : null}
      <button type="button" role="menuitem" onClick={run(() => void sync.syncNow())}>
        <RefreshCw size={15} />
        {tr('sync.retry')}
      </button>
      {viaSettings ? null : (
        <button type="button" role="menuitem" onClick={run(onOpen)}>
          <SlidersHorizontal size={15} />
          {tr('sync.openSettings')}
        </button>
      )}
      {sync.failure?.detail ? (
        <button type="button" role="menuitem" onClick={run(() => void navigator.clipboard?.writeText(`${sync.error}\n${sync.failure!.detail}`))}>
          <Copy size={15} />
          {tr('sync.copyDetail')}
        </button>
      ) : null}
      <div className="context-sep" />
      <button type="button" role="menuitem" className="is-danger" onClick={run(onRemove)}>
        <Unlink size={15} />
        {tr('sync.remove')}
      </button>
    </div>
  )
}
