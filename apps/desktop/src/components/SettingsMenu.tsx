import type { I18nKey, Lang } from '@onyx/i18n'

interface Props {
  lang: Lang
  onLang: (l: Lang) => void
  theme: 'dark' | 'light'
  onTheme: (t: 'dark' | 'light') => void
  vaultRoot: string
  onChangeVault: () => void
  onClose: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

export function SettingsMenu({ lang, onLang, theme, onTheme, vaultRoot, onChangeVault, onClose, tr }: Props) {
  return (
    <div className="dialog-overlay" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="dialog settings-dialog" onClick={(e) => e.stopPropagation()}>
        <h2>{tr('settings.title')}</h2>

        <div className="settings-row">
          <span className="settings-label">{tr('settings.language')}</span>
          <div className="settings-options">
            <button
              className={`settings-chip ${lang === 'es' ? 'is-active' : ''}`}
              onClick={() => onLang('es')}
            >
              Español
            </button>
            <button
              className={`settings-chip ${lang === 'en' ? 'is-active' : ''}`}
              onClick={() => onLang('en')}
            >
              English
            </button>
          </div>
        </div>

        <div className="settings-row">
          <span className="settings-label">{tr('settings.theme')}</span>
          <div className="settings-options">
            <button
              className={`settings-chip ${theme === 'dark' ? 'is-active' : ''}`}
              onClick={() => onTheme('dark')}
            >
              ☾ {tr('theme.dark')}
            </button>
            <button
              className={`settings-chip ${theme === 'light' ? 'is-active' : ''}`}
              onClick={() => onTheme('light')}
            >
              ☀ {tr('theme.light')}
            </button>
          </div>
        </div>

        <div className="settings-row">
          <span className="settings-label">{tr('settings.vault')}</span>
          <div className="settings-options">
            <span className="settings-vault-path" title={vaultRoot}>
              {vaultRoot}
            </span>
            <button className="btn-ghost btn-small" onClick={onChangeVault}>
              {tr('welcome.choose')}
            </button>
          </div>
        </div>

        <div className="dialog-actions">
          <button className="btn-primary" onClick={onClose}>
            {tr('settings.close')}
          </button>
        </div>
      </div>
    </div>
  )
}
