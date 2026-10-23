import { getCurrentWindow } from '@tauri-apps/api/window'
import type { I18nKey } from '@onyx/i18n'

const win = getCurrentWindow()

/** Barra de título propia: la ventana no tiene decoraciones nativas. */
export function TitleBar({ tr, onMenu }: { tr: (key: I18nKey) => string; onMenu?: () => void }) {
  return (
    <div className="titlebar" data-tauri-drag-region>
      {onMenu ? (
        <button className="titlebar-menu" aria-label={tr('titlebar.menu')} onClick={onMenu}>
          ☰
        </button>
      ) : null}
      <span className="titlebar-brand" data-tauri-drag-region>
        <span className="brand-gem" aria-hidden="true">◆</span> Onyx
      </span>
      <span className="titlebar-spacer" data-tauri-drag-region />
      <button className="titlebar-btn" aria-label={tr('titlebar.minimize')} onClick={() => void win.minimize()}>
        —
      </button>
      <button
        className="titlebar-btn"
        aria-label={tr('titlebar.maximize')}
        onClick={() => void win.toggleMaximize()}
      >
        □
      </button>
      <button className="titlebar-btn titlebar-close" aria-label={tr('titlebar.close')} onClick={() => void win.close()}>
        ✕
      </button>
    </div>
  )
}
