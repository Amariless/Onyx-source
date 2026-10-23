import { Fragment, type ReactNode } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { ArrowLeft, ArrowRight, Check, ChevronsRight, Menu, Minus, Square, X } from 'lucide-react'
import type { I18nKey } from '@onyx/i18n'
import { isMobile } from '../platform'
import type { EditorStatus } from './NoteEditor'

const win = getCurrentWindow()

export interface Crumb {
  key: string
  label: string
  icon?: ReactNode
  onClick?: () => void
}

interface Props {
  /** La barra lateral está plegada (o es un cajón en el móvil) */
  sidebarHidden: boolean
  onShowSidebar: () => void
  canBack: boolean
  canForward: boolean
  onBack: () => void
  onForward: () => void
  crumbs: Crumb[]
  /** Estado del guardado de la página abierta (null fuera del editor) */
  status: EditorStatus | null
  /** Botones propios de la vista (archivos, menú de la página…) */
  actions?: ReactNode
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/**
 * Barra superior de la página (como la de Notion): navegación, ruta de la
 * página, estado del guardado, acciones y, en el escritorio, los botones de
 * la ventana (no tiene decoraciones nativas). Se arrastra para mover la ventana.
 */
export function Topbar(props: Props) {
  const { sidebarHidden, onShowSidebar, canBack, canForward, onBack, onForward, crumbs, status, actions, tr } = props
  const mobile = isMobile()
  return (
    <header className="topbar" data-tauri-drag-region>
      {sidebarHidden ? (
        <button type="button" className="sb-icon-btn" onClick={onShowSidebar} title={tr('sidebar.expand')}>
          {mobile ? <Menu size={18} /> : <ChevronsRight size={18} />}
        </button>
      ) : null}
      {!mobile ? (
        <span className="topbar-nav">
          <button type="button" className="sb-icon-btn" disabled={!canBack} onClick={onBack} title={`${tr('nav.back')} (Alt+←)`}>
            <ArrowLeft size={17} />
          </button>
          <button type="button" className="sb-icon-btn" disabled={!canForward} onClick={onForward} title={`${tr('nav.forward')} (Alt+→)`}>
            <ArrowRight size={17} />
          </button>
        </span>
      ) : null}
      <nav className="crumbs" aria-label={tr('nav.path')} data-tauri-drag-region>
        {crumbs.map((c, i) => (
          <Fragment key={c.key}>
            {i > 0 ? <span className="crumb-sep">/</span> : null}
            <button type="button" className="crumb" onClick={c.onClick} disabled={!c.onClick} title={c.label}>
              {c.icon ? <span className="crumb-icon">{c.icon}</span> : null}
              <span className="crumb-label">{c.label}</span>
            </button>
          </Fragment>
        ))}
      </nav>
      <span className="topbar-spacer" data-tauri-drag-region />
      <SaveState status={status} tr={tr} />
      {actions}
      {!mobile ? (
        <span className="window-controls">
          <button type="button" className="window-btn" aria-label={tr('titlebar.minimize')} onClick={() => void win.minimize()}>
            <Minus size={16} />
          </button>
          <button type="button" className="window-btn" aria-label={tr('titlebar.maximize')} onClick={() => void win.toggleMaximize()}>
            <Square size={13} />
          </button>
          <button
            type="button"
            className="window-btn window-close"
            aria-label={tr('titlebar.close')}
            onClick={() => void win.close()}
          >
            <X size={17} />
          </button>
        </span>
      ) : null}
    </header>
  )
}

/**
 * Guardado: la nota se guarda sola en su archivo `.md` al dejar de escribir.
 * Solo se avisa mientras hay algo pendiente; cuando está guardada, una marca discreta.
 */
function SaveState({ status, tr }: { status: EditorStatus | null; tr: Props['tr'] }) {
  if (!status || status === 'loading') return null
  if (status === 'saved')
    return (
      <span className="save-state is-saved" title={tr('status.savedHint')}>
        <Check size={14} />
      </span>
    )
  const label = status === 'saving' ? tr('status.saving') : status === 'dirty' ? tr('status.dirty') : tr('status.reloaded')
  return (
    <span className={`save-state is-${status}`} title={tr('status.savedHint')}>
      {label}
    </span>
  )
}
