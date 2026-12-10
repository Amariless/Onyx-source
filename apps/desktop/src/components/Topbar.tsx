import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { ArrowLeft, ArrowRight, ChevronsRight, Loader2, Menu, Minus, Square, X } from 'lucide-react'
import type { I18nKey, Lang } from '@onyx/i18n'
import { isMobile } from '../platform'

const win = getCurrentWindow()

export interface Crumb {
  key: string
  label: string
  icon?: ReactNode
  onClick?: () => void
  /** Sitio del que se volvió (Atrás o subir): tenue, se puede volver con un clic */
  dim?: boolean
  /** Cambiando el nombre aquí mismo (Renombrar del menú ⋯ o F2) */
  rename?: { onCommit: (name: string) => Promise<boolean>; onCancel: () => void }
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
  /**
   * Última edición de la página abierta (ms) o `'closing'` mientras se
   * guarda lo pendiente antes de cerrar la app; null fuera del editor.
   */
  saveInfo: number | 'closing' | null
  lang: Lang
  /** Botones propios de la vista (archivos, menú de la página…) */
  actions?: ReactNode
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/**
 * Nombre de la página escrito en la propia ruta de arriba (junto al menú ⋯
 * desde el que se pidió): Intro o salir del campo lo guarda, Esc lo deja.
 */
function CrumbRename({
  value,
  onCommit,
  onCancel,
  label,
}: {
  value: string
  onCommit: (name: string) => Promise<boolean>
  onCancel: () => void
  label: string
}) {
  const [text, setText] = useState(value)
  const [bad, setBad] = useState(false)
  const done = useRef(false)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])
  const commit = async () => {
    if (done.current) return
    const name = text.trim()
    if (!name || name === value) {
      done.current = true
      return onCancel()
    }
    done.current = true
    if (!(await onCommit(name))) {
      // ya existe otra con ese nombre: se queda para corregirlo
      done.current = false
      setBad(true)
      ref.current?.focus()
    }
  }
  return (
    <input
      ref={ref}
      className={`crumb-input ${bad ? 'is-bad' : ''}`}
      aria-label={label}
      value={text}
      size={Math.max(6, text.length + 1)}
      onChange={(e) => {
        setText(e.target.value)
        setBad(false)
      }}
      onBlur={() => void commit()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          void commit()
        } else if (e.key === 'Escape') {
          e.preventDefault()
          done.current = true
          onCancel()
        }
      }}
    />
  )
}

/**
 * Barra superior de la página (como la de Notion): navegación, ruta de la
 * página, estado del guardado, acciones y, en el escritorio, los botones de
 * la ventana (no tiene decoraciones nativas). Se arrastra para mover la ventana.
 */
export function Topbar(props: Props) {
  const { sidebarHidden, onShowSidebar, canBack, canForward, onBack, onForward, crumbs, saveInfo, lang, actions, tr } = props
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
        {/* en el móvil no cabe la ruta: solo la página (lo de arriba, en el cajón) */}
        {(mobile ? crumbs.slice(-1) : crumbs).map((c, i) => (
          <Fragment key={c.key}>
            {i > 0 ? <span className={`crumb-sep ${c.dim ? 'is-dim' : ''}`}>/</span> : null}
            {c.rename ? (
              <span className="crumb is-renaming">
                {c.icon ? <span className="crumb-icon">{c.icon}</span> : null}
                <CrumbRename value={c.label} {...c.rename} label={tr('menu.rename')} />
              </span>
            ) : (
              <button type="button" className={`crumb ${c.dim ? 'is-dim' : ''}`} onClick={c.onClick} disabled={!c.onClick} title={c.label}>
                {c.icon ? <span className="crumb-icon">{c.icon}</span> : null}
                <span className="crumb-label">{c.label}</span>
              </button>
            )}
          </Fragment>
        ))}
      </nav>
      <span className="topbar-spacer" data-tauri-drag-region />
      {/* «Editado hace…» le quita sitio al título en el móvil (está en el menú «…»);
          el aviso al cerrar con cambios sin guardar sí se muestra */}
      {!mobile || saveInfo === 'closing' ? <SaveState info={saveInfo} lang={lang} tr={tr} /> : null}
      {actions}
      {!mobile ? <WindowControls tr={tr} /> : null}
    </header>
  )
}

/** Minimizar, maximizar y cerrar: la ventana no tiene decoraciones nativas. */
export function WindowControls({ tr }: { tr: Props['tr'] }) {
  return (
    <span className="window-controls">
      <button type="button" className="window-btn" aria-label={tr('titlebar.minimize')} onClick={() => void win.minimize()}>
        <Minus size={16} />
      </button>
      <button type="button" className="window-btn" aria-label={tr('titlebar.maximize')} onClick={() => void win.toggleMaximize()}>
        <Square size={13} />
      </button>
      <button type="button" className="window-btn window-close" aria-label={tr('titlebar.close')} onClick={() => void win.close()}>
        <X size={17} />
      </button>
    </span>
  )
}

/**
 * Las páginas se guardan solas al dejar de escribir: no hay nada que
 * confirmar. Se muestra cuándo se editó por última vez («ahora mismo» dura un
 * minuto, para no cambiar mientras se escribe) y, al cerrar la app con algo
 * pendiente, «Guardando…».
 */
function SaveState({ info, lang, tr }: { info: number | 'closing' | null; lang: Lang; tr: Props['tr'] }) {
  const [, setTick] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => setTick((n) => n + 1), 30_000)
    return () => window.clearInterval(timer)
  }, [])
  if (info === null) return null
  if (info === 'closing')
    return (
      <span className="save-state is-saving">
        <Loader2 size={13} className="spin" /> {tr('status.saving')}
      </span>
    )
  return (
    <span className="save-state" title={`${tr('status.savedHint')}\n${new Date(info).toLocaleString(lang)}`}>
      {tr('status.edited', { when: relativeTime(info, lang, tr) })}
    </span>
  )
}

/** «ahora mismo», «hace 5 min», «hace 2 h», «el 3 de oct.» */
function relativeTime(at: number, lang: Lang, tr: Props['tr']): string {
  const sec = (Date.now() - at) / 1000
  if (sec < 60) return tr('status.justNow')
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto', style: 'short' })
  if (sec < 3600) return rtf.format(-Math.round(sec / 60), 'minute')
  if (sec < 86400) return rtf.format(-Math.round(sec / 3600), 'hour')
  if (sec < 86400 * 7) return rtf.format(-Math.round(sec / 86400), 'day')
  return new Date(at).toLocaleDateString(lang, { day: 'numeric', month: 'short' })
}
