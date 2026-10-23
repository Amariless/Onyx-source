import { useEffect, useState } from 'react'
import { appVersion, findUpdate, type Update } from '../updater'
import { PluginsSettings } from './PluginsSettings'
import { AiSettings } from './AiSettings'
import { formatDate, type NoteSummary, type ResolvedConfig } from '@onyx/format'
import type { I18nKey, Lang } from '@onyx/i18n'
import { ACCENTS, THEMES, themeOf, type Appearance, type EditorFont, type PageWidth } from '../appearance'
import type { CalloutType } from '../callouts'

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
  appearance: Appearance
  /** Cambia parte de la apariencia (se combina con la actual) */
  onAppearance: (patch: Partial<Appearance>) => void
  /** Callouts propios (los de Obsidian vienen marcados y no se editan aquí) */
  callouts: readonly CalloutType[]
  onSaveCallouts: (list: CalloutType[]) => void
  vaultRoot: string
  onChangeVault: () => void
  /** Abre el panel de sincronización (Git/GitHub) */
  onOpenSync: () => void
  /** Importar desde Notion */
  onImport: () => void
  /** Hay versión nueva: la app muestra el aviso para instalarla */
  onUpdateFound: (u: Update) => void
  /** Se activó o desactivó un plugin */
  onPluginsChanged: () => void
  /** Cambió el proveedor de IA */
  onAiSaved: (configured: boolean) => void
  onClose: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

export function SettingsMenu(props: Props) {
  const { lang, onLang, appearance, onAppearance, vaultRoot, onChangeVault, onClose, tr, config, templates, onSaveVault } = props
  const { callouts, onSaveCallouts, onOpenSync, onImport, onUpdateFound, onPluginsChanged, onAiSaved } = props
  const [version, setVersion] = useState('')
  const [updateMsg, setUpdateMsg] = useState<string | null>(null)
  useEffect(() => {
    void appVersion().then(setVersion)
  }, [])
  const checkUpdates = async () => {
    setUpdateMsg(tr('update.checking'))
    try {
      const u = await findUpdate()
      if (u) onUpdateFound(u)
      else setUpdateMsg(tr('update.upToDate'))
    } catch {
      setUpdateMsg(tr('update.noChannel'))
    }
  }
  const own = callouts.filter((c) => c.source === 'onyx')
  const [draft, setDraft] = useState<CalloutType[]>(own)
  const calloutsChanged = JSON.stringify(draft) !== JSON.stringify(own)
  const set = onAppearance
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

        <div className="settings-row">
          <span className="settings-label">{tr('sync.title')}</span>
          <div className="settings-options">
            <button className="btn-ghost btn-small" onClick={onOpenSync}>
              ⇅ {tr('sync.configure')}
            </button>
          </div>
        </div>

        <div className="settings-row">
          <span className="settings-label">{tr('update.label')}</span>
          <div className="settings-options">
            <span className="settings-hint">Onyx {version}</span>
            <button className="btn-ghost btn-small" onClick={() => void checkUpdates()}>
              {tr('update.check')}
            </button>
          </div>
        </div>
        {updateMsg ? <p className="settings-hint settings-update-msg">{updateMsg}</p> : null}

        <div className="settings-row">
          <span className="settings-label">{tr('import.label')}</span>
          <div className="settings-options">
            <button className="btn-ghost btn-small" onClick={onImport}>
              ⤓ {tr('import.title')}…
            </button>
          </div>
        </div>

        <h3 className="settings-section" id="settings-ai">✨ {tr('ai.title')}</h3>
        <AiSettings lang={lang} onSaved={(s) => onAiSaved(s.provider !== 'none')} tr={tr} />

        <h3 className="settings-section">{tr('plugins.title')}</h3>
        <PluginsSettings lang={lang} onChanged={onPluginsChanged} tr={tr} />

        <h3 className="settings-section">{tr('settings.appearance')}</h3>
        <div className="settings-row settings-row-top">
          <span className="settings-label">{tr('settings.themeLabel')}</span>
          <div className="settings-themes">
            {THEMES.map((t) => {
              const [bg, text, accent] = t.preview
              return (
                <button
                  key={t.id}
                  type="button"
                  className={`settings-theme ${appearance.theme === t.id ? 'is-active' : ''}`}
                  data-scheme={t.scheme}
                  style={{
                    background: bg,
                    color: text,
                    borderColor: appearance.theme === t.id ? 'var(--onyx-accent)' : undefined,
                  }}
                  onClick={() => set({ theme: t.id })}
                >
                  <span className="settings-theme-dot" style={{ background: accent }} />
                  {tr(`theme.${t.id}` as I18nKey)}
                </button>
              )
            })}
          </div>
        </div>
        <div className="settings-row">
          <span className="settings-label">{tr('settings.accent')}</span>
          <div className="settings-options">
            <button
              type="button"
              className={`settings-swatch is-auto ${appearance.accent === null ? 'is-active' : ''}`}
              title={tr(`theme.${themeOf(appearance.theme).id}` as I18nKey)}
              onClick={() => set({ accent: null })}
            >
              A
            </button>
            {ACCENTS.map((c) => (
              <button
                key={c}
                type="button"
                className={`settings-swatch ${appearance.accent === c ? 'is-active' : ''}`}
                style={{ background: c }}
                aria-label={c}
                onClick={() => set({ accent: c })}
              />
            ))}
            <input
              type="color"
              className="settings-color"
              value={appearance.accent ?? '#8b7cf6'}
              onChange={(e) => set({ accent: e.target.value })}
              aria-label={tr('settings.accent')}
            />
          </div>
        </div>
        <div className="settings-row">
          <span className="settings-label">{tr('settings.fontSize')}</span>
          <div className="settings-options">
            <input
              type="range"
              min={13}
              max={20}
              step={0.5}
              value={appearance.fontSize}
              onChange={(e) => set({ fontSize: Number(e.target.value) })}
            />
            <span className="settings-hint">{appearance.fontSize}px</span>
          </div>
        </div>
        <div className="settings-row">
          <span className="settings-label">{tr('settings.editorFont')}</span>
          <div className="settings-options">
            {(['sans', 'serif', 'mono'] as EditorFont[]).map((f) => (
              <button
                key={f}
                className={`settings-chip font-${f} ${appearance.editorFont === f ? 'is-active' : ''}`}
                onClick={() => set({ editorFont: f })}
              >
                {tr(`font.${f}` as I18nKey)}
              </button>
            ))}
          </div>
        </div>
        <div className="settings-row">
          <span className="settings-label">{tr('settings.pageWidth')}</span>
          <div className="settings-options">
            {(['narrow', 'normal', 'wide', 'full'] as PageWidth[]).map((w) => (
              <button key={w} className={`settings-chip ${appearance.width === w ? 'is-active' : ''}`} onClick={() => set({ width: w })}>
                {tr(`width.${w}` as I18nKey)}
              </button>
            ))}
          </div>
        </div>

        <h3 className="settings-section">{tr('settings.callouts')}</h3>
        <p className="settings-hint settings-desc">{tr('settings.calloutsDesc')}</p>
        {callouts
          .filter((c) => c.source === 'obsidian')
          .map((c) => (
            <div key={`obs-${c.id}`} className="settings-callout is-readonly">
              <span className="settings-callout-icon" style={{ color: c.color }}>
                {c.icon}
              </span>
              <code>{c.id}</code>
              <span className="settings-badge">{tr('settings.calloutFromObsidian')}</span>
            </div>
          ))}
        {draft.map((c, i) => {
          const update = (patch: Partial<CalloutType>) => setDraft(draft.map((x, j) => (j === i ? { ...x, ...patch } : x)))
          return (
            <div key={i} className="settings-callout">
              <input
                className="settings-callout-emoji"
                value={c.icon}
                maxLength={4}
                onChange={(e) => update({ icon: e.target.value })}
                aria-label="icon"
              />
              <input
                className="settings-callout-id"
                value={c.id}
                placeholder={tr('settings.calloutId')}
                onChange={(e) => update({ id: e.target.value.toLowerCase().replace(/[^\p{L}\p{N}_-]/gu, '') })}
                spellCheck={false}
              />
              <input
                value={c.title ?? ''}
                placeholder={tr('settings.calloutTitle')}
                onChange={(e) => update({ title: e.target.value || undefined })}
              />
              <input
                type="color"
                className="settings-color"
                value={/^#[0-9a-f]{6}$/i.test(c.color) ? c.color : '#8b7cf6'}
                onChange={(e) => update({ color: e.target.value })}
                aria-label="color"
              />
              <button type="button" className="btn-ghost btn-small" onClick={() => setDraft(draft.filter((_, j) => j !== i))}>
                {tr('settings.calloutRemove')}
              </button>
            </div>
          )
        })}
        <div className="settings-save settings-save-left">
          <button
            type="button"
            className="btn-ghost btn-small"
            onClick={() => setDraft([...draft, { id: '', icon: '◆', color: '#e8590c', source: 'onyx' }])}
          >
            + {tr('settings.calloutAdd')}
          </button>
          {calloutsChanged ? (
            <button className="btn-primary btn-small" onClick={() => onSaveCallouts(draft.filter((c) => c.id))}>
              {tr('settings.save')}
            </button>
          ) : null}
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
