import { useEffect, useState, type ReactNode } from 'react'
import {
  Blocks,
  CalendarDays,
  Cloud,
  Download, FileDown,
  FileStack,
  FolderOpen,
  Info,
  Keyboard,
  MessageSquareQuote,
  Palette,
  PanelLeft,
  Plus,
  Settings2,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { api, errorText } from '../api'
import { appVersion, findNewVersion, setUpdateMode, updateMode, type NewVersion, type UpdateMode } from '../updater'
import { isMobile } from '../platform'
import { keyParts, SHORTCUTS } from '../shortcuts'
import { LicensesDialog } from './LicensesDialog'
import { LangPicker, type LangPref } from './LangPicker'
import { PluginsSettings } from './PluginsSettings'
import { AiSettings } from './AiSettings'
import { setAiEnabled, useAiEnabled } from '../ai'
import { IconPicker } from './IconPicker'
import { JournalSettings, type JournalSave } from './JournalSettings'
import type { NoteSummary, ResolvedConfig, SidebarConfig } from '@onyx/format'
import type { I18nKey, Lang } from '@onyx/i18n'
import { ACCENTS, DESKTOP_THEME, SYSTEM_THEME, THEMES, themeOf, type Appearance, type EditorFont, type PageWidth } from '../appearance'
import type { CalloutType } from '../callouts'
import { PageGlyph } from '../icons'
import { GithubLogin, IntervalChips, ManualRemote, RepoActions, RepoGone, RepoSetup, SyncFeedback, TokenFallback, repoLabel, repoPage, useSyncActions } from './SyncPanel'
import type { GithubAccount } from '@onyx/format'
import type { SyncController } from '../useSync'

export type SettingsSection = 'general' | 'appearance' | 'sidebar' | 'journal' | 'templates' | 'sync' | 'ai' | 'plugins' | 'callouts' | 'shortcuts' | 'about'

interface Props {
  section?: SettingsSection
  config: ResolvedConfig
  notes: NoteSummary[]
  templates: NoteSummary[]
  folders: string[]
  onSaveTemplatesFolder: (folder: string) => void
  onSaveJournal: (j: JournalSave) => void
  onSaveSidebar: (s: SidebarConfig) => void
  lang: Lang
  langPref: LangPref
  onLang: (pref: LangPref) => void
  appearance: Appearance
  /** Cambia parte de la apariencia (se combina con la actual) */
  onAppearance: (patch: Partial<Appearance>) => void
  /** Callouts propios (los de Obsidian vienen marcados y no se editan aquí) */
  callouts: readonly CalloutType[]
  onSaveCallouts: (list: CalloutType[]) => void
  /** null: sin proyecto abierto (pantalla de inicio): solo los ajustes de la app */
  vaultRoot: string | null
  onChangeVault: () => void
  sync: SyncController
  /** Nombre del proyecto (sugerido para el repositorio de GitHub) */
  vaultName: string
  /** Importar desde Notion */
  onImport: () => void
  onExport: () => void
  /** Hay versión nueva: la app muestra el aviso para instalarla */
  onUpdateFound: (u: NewVersion) => void
  /** Se activó o desactivó un plugin */
  onPluginsChanged: () => void
  /** Cambió el proveedor de IA */
  onAiSaved: (configured: boolean) => void
  onClose: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

const SECTIONS: { id: SettingsSection; icon: typeof Settings2; label: I18nKey }[] = [
  { id: 'general', icon: Settings2, label: 'settings.general' },
  { id: 'appearance', icon: Palette, label: 'settings.appearance' },
  { id: 'sidebar', icon: PanelLeft, label: 'settings.sidebar' },
  { id: 'journal', icon: CalendarDays, label: 'nav.journal' },
  { id: 'templates', icon: FileStack, label: 'settings.templates' },
  { id: 'sync', icon: Cloud, label: 'sync.title' },
  { id: 'ai', icon: Sparkles, label: 'ai.title' },
  { id: 'plugins', icon: Blocks, label: 'plugins.title' },
  { id: 'callouts', icon: MessageSquareQuote, label: 'settings.callouts' },
  { id: 'shortcuts', icon: Keyboard, label: 'keys.title' },
  { id: 'about', icon: Info, label: 'settings.about' },
]

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-row-texts">
        <span className="set-row-label">{label}</span>
        {hint ? <span className="field-hint">{hint}</span> : null}
      </div>
      <div className="set-row-control">{children}</div>
    </div>
  )
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="toggle-row">
      <span>
        <span className="toggle-title">{label}</span>
        {hint ? <span className="field-hint">{hint}</span> : null}
      </span>
      <input type="checkbox" className="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  )
}

/**
 * Ajustes › Sincronización: lo mismo que el asistente de la nube, como
 * ajustes (cuenta, repositorio, automática), sin abrir otro diálogo.
 */
function SyncSettings({ sync, vaultName, lang, tr }: { sync: SyncController; vaultName: string; lang: Lang; tr: Props['tr'] }) {
  const a = useSyncActions(sync, lang, tr)
  const [changeRepo, setChangeRepo] = useState(false)
  const info = sync.info
  const st = info?.status
  const account = info?.account ?? null
  const remote = st?.remote ?? null
  const page = remote ? repoPage(remote) : null
  const when = sync.last ? new Date(sync.last.at).toLocaleString(lang) : st?.last_commit ? new Date(st.last_commit).toLocaleString(lang) : null
  return (
    <>
      <p className="field-hint set-desc">{tr('sync.explain')}</p>
      <Row
        label={st?.enabled ? (remote ? tr('sync.withRemote') : tr('sync.localOnly')) : tr('sync.off')}
        hint={when ? tr('sync.lastSync', { when }) : undefined}
      >
        {(remote && !sync.gone) || (st?.enabled && !account) ? (
          <button type="button" className="btn-primary btn-small" disabled={sync.busy || a.working} onClick={() => void a.syncNow()}>
            {sync.busy ? tr('sync.busy') : remote ? tr('sync.now') : tr('sync.commitNow')}
          </button>
        ) : null}
      </Row>

      <h3 className="set-subtitle">{tr('sync.account')}</h3>
      {account ? (
        <Row label={`${tr('sync.connectedAs')} ${account.login}`} hint={tr('sync.logoutHint')}>
          <button type="button" className="btn-ghost btn-small" disabled={a.working} onClick={() => void a.logout()}>
            {tr('sync.logout')}
          </button>
        </Row>
      ) : (
        <GithubLogin deviceFlow={!!info?.device_flow} onConnected={a.onConnected} lang={lang} tr={tr} />
      )}

      <h3 className="set-subtitle">{tr('sync.repo')}</h3>
      {remote && sync.gone ? (
        <RepoGone remote={remote} account={!!account} vaultName={vaultName} actions={a} lang={lang} tr={tr} />
      ) : remote ? (
        <Row label={repoLabel(remote)} hint={remote}>
          {page ? (
            <button type="button" className="btn-ghost btn-small" onClick={() => void api.openUrl(page)}>
              {tr('sync.openRepo')}
            </button>
          ) : null}
          {account ? (
            <button type="button" className="btn-ghost btn-small" aria-expanded={changeRepo} onClick={() => setChangeRepo((v) => !v)}>
              {tr('sync.changeRepo')}
            </button>
          ) : null}
        </Row>
      ) : !account ? (
        <p className="field-hint">{tr('sync.noRemote')}</p>
      ) : null}
      {remote && !sync.gone ? <RepoActions remote={remote} actions={a} tr={tr} /> : null}
      {account && (!remote || changeRepo) && !sync.gone ? (
        <RepoSetup
          vaultName={vaultName}
          disabled={a.working}
          onPick={(r) => {
            setChangeRepo(false)
            void a.pickRepo(r)
          }}
          lang={lang}
          tr={tr}
        />
      ) : null}

      {remote && !sync.gone ? (
        <>
          <Toggle label={tr('sync.auto')} hint={tr('sync.autoDesc')} checked={!!info?.settings.autosync} onChange={(v) => void a.saveSettings({ autosync: v })} />
          {info?.settings.autosync ? (
            <Row label={tr('sync.interval')}>
              <IntervalChips sync={sync} onPick={(m) => void a.saveSettings({ interval: m })} tr={tr} />
            </Row>
          ) : null}
        </>
      ) : null}

      <SyncFeedback msg={a.msg} done={a.done} error={sync.gone ? null : sync.error} />

      <details className="sync-advanced">
        <summary>{tr('sync.advanced')}</summary>
        {st?.enabled ? (
          <div className="sync-facts">
            <span>
              {tr('sync.branch')}: <b>{st.branch}</b>
            </span>
            <span>{tr('sync.changes', { n: st.changes })}</span>
          </div>
        ) : (
          <button type="button" className="link-button" disabled={a.working} onClick={() => void a.act(a.ensureGit)}>
            {tr('sync.localOnlyEnable')}
          </button>
        )}
        {!account && info?.device_flow ? <TokenFallback onConnected={a.onConnected} lang={lang} tr={tr} /> : null}
        <ManualRemote current={remote} disabled={a.working} onSave={(url) => void a.setRemote(url)} tr={tr} />
      </details>
    </>
  )
}

/**
 * Ajustes › Sincronización sin proyecto abierto (pantalla de inicio): la
 * cuenta de GitHub del equipo, para clonar y para los proyectos.
 */
function GithubAccountSettings({ lang, tr }: { lang: Lang; tr: Props['tr'] }) {
  const [gh, setGh] = useState<GithubAccount | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const load = async () => setGh(await api.githubAccount())
  useEffect(() => {
    void load().catch(() => {})
  }, [])
  const logout = async () => {
    setMsg(null)
    try {
      await api.githubLogout()
      await load()
    } catch (e) {
      setMsg(errorText(lang, e))
    }
  }
  if (!gh) return null
  return (
    <>
      <p className="field-hint set-desc">{tr('sync.accountDesc')}</p>
      <h3 className="set-subtitle">{tr('sync.account')}</h3>
      {gh.account ? (
        <Row label={`${tr('sync.connectedAs')} ${gh.account.login}`} hint={tr('sync.logoutHint')}>
          <button type="button" className="btn-ghost btn-small" onClick={() => void logout()}>
            {tr('sync.logout')}
          </button>
        </Row>
      ) : (
        <GithubLogin deviceFlow={gh.device_flow} onConnected={load} lang={lang} tr={tr} />
      )}
      {msg ? <p className="error-text">{msg}</p> : null}
    </>
  )
}

/** Secciones que tienen sentido sin proyecto abierto (pantalla de inicio). */
const APP_SECTIONS: SettingsSection[] = ['general', 'appearance', 'sync', 'ai', 'shortcuts', 'about']

/** Ajustes de la app y del proyecto, por secciones (como los de Notion). */
export function SettingsMenu(props: Props) {
  const { lang, langPref, onLang, appearance, onAppearance, vaultRoot, onChangeVault, onClose, tr, config, templates } = props
  const { callouts, onSaveCallouts, vaultName, onImport, onExport, onUpdateFound, onPluginsChanged, onAiSaved, sync } = props
  const [section, setSection] = useState<SettingsSection>(props.section ?? 'general')
  const aiOn = useAiEnabled()
  const [version, setVersion] = useState('')
  const [updateMsg, setUpdateMsg] = useState<string | null>(null)
  const [updates, setUpdates] = useState(updateMode)
  const [licenses, setLicenses] = useState(false)
  useEffect(() => {
    void appVersion().then(setVersion)
  }, [])
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && onClose()
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onClose])
  const checkUpdates = async () => {
    setUpdateMsg(tr('update.checking'))
    try {
      const u = await findNewVersion()
      if (u) onUpdateFound(u)
      else setUpdateMsg(tr('update.upToDate'))
    } catch {
      setUpdateMsg(tr('update.noChannel'))
    }
  }
  const own = callouts.filter((c) => c.source === 'onyx')
  const [draft, setDraft] = useState<CalloutType[]>(own)
  const [iconFor, setIconFor] = useState<{ index: number; anchor: DOMRect } | null>(null)
  const calloutsChanged = JSON.stringify(draft) !== JSON.stringify(own)
  const set = onAppearance
  const [tplFolder, setTplFolder] = useState(config.templates.folder)
  const side = config.sidebar
  const st = sync.info?.status

  const content = () => {
    switch (section) {
      case 'general':
        return (
          <>
            <Row label={tr('settings.language')}>
              <LangPicker pref={langPref} onPick={onLang} tr={tr} className="seg seg-inline" />
            </Row>
            <StartupRow tr={tr} />
            {vaultRoot ? (
              <>
                <Row label={tr('settings.vault')} hint={vaultRoot}>
                  {/* en el móvil no hay selector de carpetas: los proyectos viven en los datos de Onyx */}
                  {!isMobile() ? (
                    <button type="button" className="btn-ghost btn-small" onClick={onChangeVault}>
                      <FolderOpen size={14} /> {tr('project.openFolder')}
                    </button>
                  ) : null}
                </Row>
                <Row label={tr('import.label')} hint={tr('import.hint')}>
                  <button type="button" className="btn-ghost btn-small" onClick={onImport}>
                    <Download size={14} /> {tr('import.title')}
                  </button>
                </Row>
                <Row label={tr('export.label')} hint={tr('export.hint')}>
                  <button type="button" className="btn-ghost btn-small" onClick={onExport}>
                    <FileDown size={14} /> {tr('export.projectButton')}
                  </button>
                </Row>
              </>
            ) : null}
          </>
        )
      case 'appearance':
        return (
          <>
            <div className="set-block">
              <span className="set-row-label">{tr('settings.themeLabel')}</span>
              <div className="settings-themes">
                <button
                  type="button"
                  className={`settings-theme is-system ${appearance.theme === SYSTEM_THEME ? 'is-active' : ''}`}
                  onClick={() => set({ theme: SYSTEM_THEME })}
                  title={tr('settings.systemContrast')}
                >
                  <span className="settings-theme-dot" />
                  {tr('theme.system')}
                </button>
                {!isMobile() ? (
                  <button
                    type="button"
                    className={`settings-theme is-desktop ${appearance.theme === DESKTOP_THEME ? 'is-active' : ''}`}
                    onClick={() => set({ theme: DESKTOP_THEME })}
                    title={tr('settings.desktopColors')}
                  >
                    <span className="settings-theme-dot" />
                    {tr('theme.desktop')}
                  </button>
                ) : null}
                {THEMES.map((t) => {
                  const [bg, text, accent] = t.preview
                  return (
                    <button
                      key={t.id}
                      type="button"
                      className={`settings-theme ${appearance.theme === t.id ? 'is-active' : ''}`}
                      data-scheme={t.scheme}
                      style={{ background: bg, color: text, borderColor: appearance.theme === t.id ? 'var(--onyx-accent)' : undefined }}
                      onClick={() => set({ theme: t.id })}
                    >
                      <span className="settings-theme-dot" style={{ background: accent }} />
                      {tr(`theme.${t.id}` as I18nKey)}
                    </button>
                  )
                })}
              </div>
            </div>
            <Row label={tr('settings.accent')}>
              <div className="swatches">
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
            </Row>
            <Row label={tr('settings.fontSize')} hint={`${appearance.fontSize}px`}>
              <input type="range" aria-label={tr('settings.fontSize')} min={13} max={20} step={0.5} value={appearance.fontSize} onChange={(e) => set({ fontSize: Number(e.target.value) })} />
            </Row>
            <Row label={tr('settings.editorFont')}>
              <div className="seg seg-inline">
                {(['sans', 'serif', 'mono'] as EditorFont[]).map((f) => (
                  <button key={f} type="button" className={`font-${f} ${appearance.editorFont === f ? 'is-active' : ''}`} onClick={() => set({ editorFont: f })}>
                    {tr(`font.${f}` as I18nKey)}
                  </button>
                ))}
              </div>
            </Row>
            <Row label={tr('settings.pageWidth')}>
              <div className="seg seg-inline">
                {(['narrow', 'normal', 'wide', 'full'] as PageWidth[]).map((w) => (
                  <button key={w} type="button" className={appearance.width === w ? 'is-active' : ''} onClick={() => set({ width: w })}>
                    {tr(`width.${w}` as I18nKey)}
                  </button>
                ))}
              </div>
            </Row>
            <Toggle
              label={tr('settings.reduceMotion')}
              hint={tr('settings.reduceMotionHint')}
              checked={appearance.reduceMotion}
              onChange={(v) => set({ reduceMotion: v })}
            />
          </>
        )
      case 'sidebar':
        return (
          <>
            <p className="field-hint set-desc">{tr('settings.sidebarDesc')}</p>
            <Toggle
              label={tr('nav.tasks')}
              hint={tr('settings.sidebarTasks')}
              checked={side.tasks}
              onChange={(v) => props.onSaveSidebar({ ...side, tasks: v })}
            />
            <Toggle
              label={tr('nav.graph')}
              hint={tr('settings.sidebarGraph')}
              checked={side.graph}
              onChange={(v) => props.onSaveSidebar({ ...side, graph: v })}
            />
            <Toggle
              label={tr('sidebar.tags')}
              hint={tr('settings.sidebarTags')}
              checked={side.tags}
              onChange={(v) => props.onSaveSidebar({ ...side, tags: v })}
            />
            <Row label={tr('nav.journal')} hint={tr(side.journal ? 'settings.journalOn' : 'settings.journalOff')}>
              <button type="button" className="btn-ghost btn-small" onClick={() => setSection('journal')}>
                {tr('settings.configure')}
              </button>
            </Row>
          </>
        )
      case 'journal':
        return (
          <JournalSettings
            config={config}
            notes={props.notes}
            templates={templates}
            folders={props.folders}
            lang={lang}
            onSave={props.onSaveJournal}
            tr={tr}
          />
        )
      case 'templates':
        return (
          <>
            <div className="field">
              <span className="field-label">{tr('settings.templatesFolder')}</span>
              <input aria-label={tr('settings.templatesFolder')} className="text-input" value={tplFolder} onChange={(e) => setTplFolder(e.target.value)} spellCheck={false} />
              <span className="field-hint">{tr('settings.templatesCount', { n: templates.length })}</span>
            </div>
            {tplFolder !== config.templates.folder ? (
              <div className="settings-save">
                <button type="button" className="btn-primary btn-small" onClick={() => props.onSaveTemplatesFolder(tplFolder)}>
                  {tr('settings.save')}
                </button>
              </div>
            ) : null}
          </>
        )
      case 'sync':
        return vaultRoot ? <SyncSettings sync={sync} vaultName={vaultName} lang={lang} tr={tr} /> : <GithubAccountSettings lang={lang} tr={tr} />
      case 'ai':
        return (
          <>
            <Toggle label={tr('ai.enable')} hint={tr('ai.enableHint')} checked={aiOn} onChange={setAiEnabled} />
            {aiOn ? <AiSettings lang={lang} onSaved={(s) => onAiSaved(s.provider !== 'none')} tr={tr} /> : null}
          </>
        )
      case 'plugins':
        return <PluginsSettings lang={lang} onChanged={onPluginsChanged} tr={tr} />
      case 'callouts':
        return (
          <>
            <p className="field-hint set-desc">{tr('settings.calloutsDesc')}</p>
            {callouts
              .filter((c) => c.source === 'obsidian')
              .map((c) => (
                <div key={`obs-${c.id}`} className="settings-callout is-readonly">
                  <span className="settings-callout-icon" style={{ color: c.color }}>
                    <PageGlyph icon={{ icon: c.icon, color: null }} />
                  </span>
                  <code>{c.id}</code>
                  <span className="settings-badge">{tr('settings.calloutFromObsidian')}</span>
                </div>
              ))}
            {draft.map((c, i) => {
              const update = (patch: Partial<CalloutType>) => setDraft(draft.map((x, j) => (j === i ? { ...x, ...patch } : x)))
              return (
                <div key={i} className="settings-callout">
                  <button
                    type="button"
                    className="settings-callout-icon"
                    style={{ color: c.color }}
                    title={tr('icon.change')}
                    onClick={(e) => setIconFor({ index: i, anchor: e.currentTarget.getBoundingClientRect() })}
                  >
                    <PageGlyph icon={{ icon: c.icon, color: null }} />
                  </button>
                  <input
                    className="text-input settings-callout-id"
                    value={c.id}
                    placeholder={tr('settings.calloutId')}
                    onChange={(e) => update({ id: e.target.value.toLowerCase().replace(/[^\p{L}\p{N}_-]/gu, '') })}
                    spellCheck={false}
                  />
                  <input
                    className="text-input"
                    value={c.title ?? ''}
                    placeholder={tr('settings.calloutTitle')}
                    onChange={(e) => update({ title: e.target.value || undefined })}
                  />
                  <input
                    type="color"
                    className="settings-color"
                    value={/^#[0-9a-f]{6}$/i.test(c.color) ? c.color : '#8b7cf6'}
                    onChange={(e) => update({ color: e.target.value })}
                    aria-label={tr('settings.calloutColor')}
                  />
                  <button type="button" className="sb-icon-btn" title={tr('settings.calloutRemove')} onClick={() => setDraft(draft.filter((_, j) => j !== i))}>
                    <Trash2 size={15} />
                  </button>
                </div>
              )
            })}
            <div className="settings-save settings-save-left">
              <button
                type="button"
                className="btn-ghost btn-small"
                onClick={() => setDraft([...draft, { id: '', icon: 'diamond', color: '#e8590c', source: 'onyx' }])}
              >
                <Plus size={14} /> {tr('settings.calloutAdd')}
              </button>
              {calloutsChanged ? (
                <button type="button" className="btn-primary btn-small" onClick={() => onSaveCallouts(draft.filter((c) => c.id))}>
                  {tr('settings.save')}
                </button>
              ) : null}
            </div>
            {iconFor ? (
              <IconPicker
                lucideOnly
                anchor={iconFor.anchor}
                current={{ icon: draft[iconFor.index]?.icon ?? 'diamond', color: null }}
                onPick={(icon) => {
                  const name = icon?.icon.replace(/^Li/, '').replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase() ?? 'diamond'
                  setDraft(draft.map((x, j) => (j === iconFor.index ? { ...x, icon: name } : x)))
                  // como en el resto: elegir deja el selector abierto; quitar el icono lo cierra
                  if (!icon) setIconFor(null)
                }}
                onClose={() => setIconFor(null)}
                tr={tr}
              />
            ) : null}
          </>
        )
      case 'shortcuts':
        return (
          <>
            {SHORTCUTS.map((g) => (
              <div key={g.group} className="keys-group">
                <h3 className="set-subtitle">{tr(g.group)}</h3>
                {g.items.map((it) => (
                  <div key={it.label} className="keys-row">
                    <span>{tr(it.label)}</span>
                    <span className="keys-combos">
                      {it.keys.map((combo, i) => (
                        <span key={combo} className="keys-combo">
                          {i ? <span className="keys-or">·</span> : null}
                          {keyParts(combo, lang).map((k, j) => (
                            <kbd key={j}>{k}</kbd>
                          ))}
                        </span>
                      ))}
                    </span>
                  </div>
                ))}
              </div>
            ))}
          </>
        )
      case 'about':
        return (
          <>
            <Row label="Onyx" hint={version ? `v${version}` : undefined}>
              <button type="button" className="btn-ghost btn-small" onClick={() => void checkUpdates()}>
                {tr('update.check')}
              </button>
            </Row>
            {updateMsg ? <p className="field-hint">{updateMsg}</p> : null}
            <Row label={tr('about.updates')} hint={tr(isMobile() && updates === 'auto' ? 'about.updatesHintMobile' : `about.updatesHint.${updates}`)}>
              <div className="seg seg-inline">
                {(['auto', 'ask', 'off'] as UpdateMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={updates === m ? 'is-active' : ''}
                    aria-pressed={updates === m}
                    onClick={() => {
                      setUpdateMode(m)
                      setUpdates(m)
                    }}
                  >
                    {tr(`about.updates.${m}`)}
                  </button>
                ))}
              </div>
            </Row>
            {isMobile() ? null : (
              <Row label={tr('about.logs')} hint={tr('about.logsHint')}>
                <button type="button" className="btn-ghost btn-small" onClick={() => void api.openLogs().catch(() => {})}>
                  <FolderOpen size={14} /> {tr('about.openLogs')}
                </button>
              </Row>
            )}
            <Row label={tr('about.licenses')} hint={tr('about.licensesHint')}>
              <button type="button" className="btn-ghost btn-small" onClick={() => setLicenses(true)}>
                {tr('about.viewLicenses')}
              </button>
            </Row>
            <h3 className="set-subtitle">{tr('about.privacy')}</h3>
            <p className="field-hint set-desc">{tr('about.privacyLocal')}</p>
            <ul className="field-hint about-online">
              <li>{tr('about.onlineUpdates')}</li>
              <li>{tr('about.onlineOnDemand')}</li>
              <li>{tr('about.onlineEmbeds')}</li>
              <li>{tr('about.onlineSync')}</li>
            </ul>
            <h3 className="set-subtitle">{tr('about.credits')}</h3>
            <p className="field-hint set-desc">{tr('settings.iconsCredit')}</p>
            <p className="field-hint set-desc">
              {tr('settings.appIconCredit')} (
              <a
                href="https://www.magnific.com/"
                onClick={(e) => {
                  e.preventDefault()
                  void api.openUrl('https://www.magnific.com/')
                }}
              >
                magnific.com
              </a>
              )
            </p>
          </>
        )
    }
  }

  const current = SECTIONS.find((s) => s.id === section)!
  return (
    <div className="dialog-overlay" role="dialog" aria-modal="true" aria-label={tr('settings.title')} onMouseDown={onClose}>
      <div className="settings-modal" onMouseDown={(e) => e.stopPropagation()}>
        <nav className="settings-nav">
          <div className="settings-nav-title">{tr('settings.title')}</div>
          {SECTIONS.filter((s) => vaultRoot || APP_SECTIONS.includes(s.id)).map((s) => (
            <button key={s.id} type="button" className={`sb-item ${s.id === section ? 'is-active' : ''}`} onClick={() => setSection(s.id)}>
              <span className="sb-item-icon">
                <s.icon size={16} />
              </span>
              <span className="sb-item-label">{tr(s.label)}</span>
            </button>
          ))}
        </nav>
        <section className="settings-body">
          <header className="settings-head">
            <h2>{tr(current.label)}</h2>
            <button type="button" className="sb-icon-btn" onClick={onClose} aria-label={tr('settings.close')}>
              <X size={18} />
            </button>
          </header>
          <div className="settings-content" key={section}>
            {content()}
          </div>
        </section>
        {licenses ? <LicensesDialog onClose={() => setLicenses(false)} tr={tr} /> : null}
      </div>
    </div>
  )
}

/** Qué se ve al abrir un proyecto: lo que estaba abierto (pestañas incluidas) o Inicio. */
function StartupRow({ tr }: { tr: (key: I18nKey, vars?: Record<string, string | number>) => string }) {
  const [mode, setMode] = useState<'last' | 'home'>(() => {
    try {
      return localStorage.getItem('onyx.startup') === '"home"' ? 'home' : 'last'
    } catch {
      return 'last'
    }
  })
  const pick = (m: 'last' | 'home') => {
    setMode(m)
    try {
      localStorage.setItem('onyx.startup', JSON.stringify(m))
    } catch {
      // sin almacenamiento: solo esta sesión
    }
  }
  return (
    <Row label={tr('settings.startup')}>
      <div className="seg seg-inline">
        <button type="button" className={mode === 'last' ? 'is-active' : ''} onClick={() => pick('last')}>
          {tr('settings.startupLast')}
        </button>
        <button type="button" className={mode === 'home' ? 'is-active' : ''} onClick={() => pick('home')}>
          {tr('settings.startupHome')}
        </button>
      </div>
    </Row>
  )
}
