import { useEffect, useState } from 'react'
import { Check, CheckSquare, FileText, FolderOpen, Square } from 'lucide-react'
import type { I18nKey, Lang } from '@onyx/i18n'
import type { GithubAccount } from '@onyx/format'
import { api, errorText } from '../api'
import { SYSTEM_THEME, type Appearance } from '../appearance'
import { isMobile } from '../platform'
import { GithubLogin } from './SyncPanel'
import { WindowControls } from './Topbar'
import { LangPicker, type LangPref } from './LangPicker'

/** Marca de «la bienvenida ya se vio» (se salte o se termine) */
export const FIRST_RUN_KEY = 'onyx.firstRun'

export function firstRunPending(projectCount: number): boolean {
  return projectCount === 0 && !localStorage.getItem(FIRST_RUN_KEY)
}

interface Props {
  lang: Lang
  langPref: LangPref
  onLang: (pref: LangPref) => void
  appearance: Appearance
  onAppearance: (patch: Partial<Appearance>) => void
  onDone: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

const THEMES = [
  { id: SYSTEM_THEME, label: 'firstRun.themeSystem' },
  { id: 'onyx-dark', label: 'firstRun.themeDark' },
  { id: 'onyx-light', label: 'firstRun.themeLight' },
] as const

/**
 * Primera vez que se abre Onyx en este equipo (sin proyectos): idioma,
 * aspecto, dónde guardar los proyectos y, si se quiere, la cuenta de
 * GitHub. Una sola pantalla; todo se puede saltar y cambiar luego en Ajustes.
 * Va dentro de la ventana, con sus botones, y se arrastra desde cualquier
 * hueco (no solo desde la barra).
 */
export function FirstRun({ lang, langPref, onLang, appearance, onAppearance, onDone, tr }: Props) {
  const mobile = isMobile()
  const [dir, setDir] = useState<string | null>(null)
  const [dirChanged, setDirChanged] = useState(false)
  const [gh, setGh] = useState<GithubAccount | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loadGithub = async () => setGh(await api.githubAccount())
  useEffect(() => {
    void loadGithub().catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // la carpeta de fábrica sigue al idioma elegido (si aún no se cambió a mano)
  useEffect(() => {
    if (!mobile && !dirChanged) void api.defaultVaultsDir(lang).then(setDir, () => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang])

  const finish = async (save: boolean) => {
    setError(null)
    if (save && dirChanged && dir) {
      setBusy(true)
      try {
        await api.setVaultsDir(dir)
      } catch (e) {
        setBusy(false)
        setError(errorText(lang, e))
        return
      }
    }
    localStorage.setItem(FIRST_RUN_KEY, '1')
    onDone()
  }

  const theme = THEMES.some((t) => t.id === appearance.theme) ? appearance.theme : null

  return (
    <div className="launcher first-run">
      <header className="launcher-bar" data-tauri-drag-region>
        <span className="launcher-brand" data-tauri-drag-region>
          <span className="brand-mark" aria-hidden="true" />
          Onyx
        </span>
        <span className="topbar-spacer" data-tauri-drag-region />
        {!mobile ? <WindowControls tr={tr} /> : null}
      </header>
      <main className="first-run-body" data-tauri-drag-region>
        <div className="first-run-col" data-tauri-drag-region>
          <h1>{tr('firstRun.title')}</h1>
          <p className="first-run-lead">{tr('firstRun.lead')}</p>

          <section className="first-run-list" aria-label={tr('firstRun.title')} data-tauri-drag-region>
            <div className="first-run-row">
              <span className="first-run-label" id="fr-lang">
                {tr('settings.language')}
              </span>
              <LangPicker pref={langPref} onPick={onLang} tr={tr} labelledBy="fr-lang" />
            </div>

            <div className="first-run-row is-stacked">
              <span className="first-run-label" id="fr-theme">
                {tr('firstRun.theme')}
              </span>
              <div className="fr-swatches" role="group" aria-labelledby="fr-theme">
                {THEMES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={theme === t.id}
                    className={`fr-swatch is-${t.id === SYSTEM_THEME ? 'system' : t.id} ${theme === t.id ? 'is-active' : ''}`}
                    onClick={() => onAppearance({ theme: t.id })}
                  >
                    <span className="fr-swatch-art" aria-hidden="true">
                      <span className="fr-swatch-page">
                        <i />
                        <i />
                        <i />
                      </span>
                    </span>
                    <span className="fr-swatch-name">
                      {theme === t.id ? <Check size={13} /> : null}
                      {tr(t.label)}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {!mobile ? (
              <div className="first-run-row is-stacked">
                <div className="first-run-texts">
                  <span className="first-run-label">{tr('firstRun.folder')}</span>
                  <span className="field-hint">{tr('firstRun.folderHint')}</span>
                </div>
                <div className="field-row">
                  <span className="field-path" title={dir ?? ''}>
                    {'\u200E'}
                    {dir ?? '…'}
                  </span>
                  <button
                    type="button"
                    className="btn-ghost btn-small"
                    onClick={async () => {
                      const picked = await api.chooseVaultFolder()
                      if (picked) {
                        setDir(picked)
                        setDirChanged(true)
                      }
                    }}
                  >
                    <FolderOpen size={14} /> {tr('project.change')}
                  </button>
                </div>
              </div>
            ) : null}

            <div className="first-run-row is-stacked">
              <div className="first-run-texts">
                <span className="first-run-label">
                  {tr('firstRun.github')} <span className="first-run-optional">{tr('firstRun.optional')}</span>
                </span>
                {gh?.account ? null : <span className="field-hint">{tr('firstRun.githubHint')}</span>}
              </div>
              {gh?.account ? (
                <p className="first-run-done" role="status">
                  <Check size={15} /> {tr('firstRun.githubDone', { user: gh.account.login })}
                </p>
              ) : gh ? (
                <GithubLogin deviceFlow={gh.device_flow} onConnected={loadGithub} lang={lang} tr={tr} />
              ) : null}
            </div>
          </section>

          {error ? <p className="error-text">{error}</p> : null}

          <div className="first-run-actions">
            <button type="button" className="btn-ghost" onClick={() => void finish(false)}>
              {tr('firstRun.skip')}
            </button>
            <button type="button" className="btn-primary" disabled={busy} onClick={() => void finish(true)}>
              {tr('firstRun.start')}
            </button>
          </div>
        </div>
        {!mobile ? <Stage tr={tr} /> : null}
      </main>
    </div>
  )
}

/**
 * Lo que Onyx es, a la vista: una página con bloques (en el idioma y el
 * aspecto elegidos, que cambian al momento) y debajo el archivo Markdown
 * que queda en la carpeta.
 */
function Stage({ tr }: { tr: Props['tr'] }) {
  const title = tr('firstRun.sampleTitle')
  const lead = tr('firstRun.sampleLead')
  const t1 = tr('firstRun.sampleTask1')
  const t2 = tr('firstRun.sampleTask2')
  return (
    <aside className="fr-stage" aria-hidden="true" data-tauri-drag-region>
      <div className="fr-slab">
        <div className="fr-slab-side">
          <span className="fr-slab-brand" />
          <i className="is-active" />
          <i />
          <i />
        </div>
        <div className="fr-slab-page">
          <span className="fr-slab-title">{title}</span>
          <span className="fr-slab-text">{lead}</span>
          <span className="fr-slab-task is-done">
            <CheckSquare size={15} /> {t1}
          </span>
          <span className="fr-slab-task">
            <Square size={15} /> {t2}
          </span>
        </div>
      </div>
      <div className="fr-file">
        <span className="fr-file-name">
          <FileText size={13} /> {title}.md
        </span>
        <pre>{`# ${title}\n\n${lead}\n\n- [x] ${t1}\n- [ ] ${t2}`}</pre>
      </div>
      <p className="fr-stage-caption">{tr('firstRun.sampleCaption')}</p>
    </aside>
  )
}
