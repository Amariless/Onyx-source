import { useState } from 'react'
import { formatDate, type NoteSummary, type ResolvedConfig } from '@onyx/format'
import type { I18nKey, Lang } from '@onyx/i18n'

/** Ajustes del vault (se guardan en sus archivos, compatibles con Obsidian). */
export interface VaultSettings {
  dailyFolder: string
  dailyFormat: string
  dailyTemplate: string
  templatesFolder: string
}

interface Props {
  config: ResolvedConfig
  templates: NoteSummary[]
  onSaveVault: (s: VaultSettings) => void
  lang: Lang
  onLang: (l: Lang) => void
  theme: 'dark' | 'light'
  onTheme: (t: 'dark' | 'light') => void
  vaultRoot: string
  onChangeVault: () => void
  onClose: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

export function SettingsMenu(props: Props) {
  const { lang, onLang, theme, onTheme, vaultRoot, onChangeVault, onClose, tr, config, templates, onSaveVault } = props
  const [vs, setVs] = useState<VaultSettings>({
    dailyFolder: config.daily.folder,
    dailyFormat: config.daily.format,
    dailyTemplate: config.daily.template,
    templatesFolder: config.templates.folder,
  })
  const changed =
    vs.dailyFolder !== config.daily.folder ||
    vs.dailyFormat !== config.daily.format ||
    vs.dailyTemplate !== config.daily.template ||
    vs.templatesFolder !== config.templates.folder
  const field = (key: keyof VaultSettings, label: I18nKey, hint?: string) => (
    <label className="settings-field">
      <span className="settings-label">{tr(label)}</span>
      <input value={vs[key]} onChange={(e) => setVs({ ...vs, [key]: e.target.value })} spellCheck={false} />
      {hint ? <span className="settings-hint">{hint}</span> : null}
    </label>
  )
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

        <h3 className="settings-section">
          {tr('settings.dailyAndTemplates')}
          {config.dailySource === 'obsidian' || config.templatesSource === 'obsidian' ? (
            <span className="settings-badge">{tr('settings.fromObsidian')}</span>
          ) : null}
        </h3>
        {field('dailyFolder', 'settings.dailyFolder', vs.dailyFolder ? undefined : tr('settings.root'))}
        {field('dailyFormat', 'settings.dailyFormat', `${formatDate(new Date(), vs.dailyFormat || 'YYYY-MM-DD', lang)}.md`)}
        <label className="settings-field">
          <span className="settings-label">{tr('settings.dailyTemplate')}</span>
          <select value={vs.dailyTemplate} onChange={(e) => setVs({ ...vs, dailyTemplate: e.target.value })}>
            <option value="">{tr('settings.none')}</option>
            {templates.map((t) => (
              <option key={t.path} value={t.path.replace(/\.md$/i, '')}>
                {t.title}
              </option>
            ))}
            {vs.dailyTemplate && !templates.some((t) => t.path.replace(/\.md$/i, '') === vs.dailyTemplate) ? (
              <option value={vs.dailyTemplate}>{vs.dailyTemplate}</option>
            ) : null}
          </select>
        </label>
        {field('templatesFolder', 'settings.templatesFolder', tr('settings.templatesCount', { n: templates.length }))}
        {changed ? (
          <div className="settings-save">
            <button className="btn-primary btn-small" onClick={() => onSaveVault(vs)}>
              {tr('settings.save')}
            </button>
          </div>
        ) : null}

        <div className="dialog-actions">
          <button className="btn-primary" onClick={onClose}>
            {tr('settings.close')}
          </button>
        </div>
      </div>
    </div>
  )
}
