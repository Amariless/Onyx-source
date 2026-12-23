import { useEffect, useState } from 'react'
import { Check, FolderOpen } from 'lucide-react'
import { langNames, langs, type I18nKey, type Lang } from '@onyx/i18n'
import type { GithubAccount } from '@onyx/format'
import { api, errorText } from '../api'
import { SYSTEM_THEME, type Appearance } from '../appearance'
import { isMobile } from '../platform'
import { GithubLogin } from './SyncPanel'
import { WindowControls } from './Topbar'

/** Marca de «la bienvenida ya se vio» (se salte o se termine) */
export const FIRST_RUN_KEY = 'onyx.firstRun'

export function firstRunPending(projectCount: number): boolean {
  return projectCount === 0 && !localStorage.getItem(FIRST_RUN_KEY)
}

interface Props {
  lang: Lang
  onLang: (lang: Lang) => void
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
 */
export function FirstRun({ lang, onLang, appearance, onAppearance, onDone, tr }: Props) {
  const mobile = isMobile()
  const [dir, setDir] = useState<string | null>(null)
  const [dirChanged, setDirChanged] = useState(false)
  const [gh, setGh] = useState<GithubAccount | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loadGithub = async () => setGh(await api.githubAccount())
  useEffect(() => {
    if (!mobile) void api.defaultVaultsDir().then(setDir, () => {})
    void loadGithub().catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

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
      <main className="first-run-body">
        <div className="first-run-col">
          <h1>{tr('firstRun.title')}</h1>
          <p className="first-run-lead">{tr('firstRun.lead')}</p>

          <section className="first-run-list" aria-label={tr('firstRun.title')}>
            <div className="first-run-row">
              <span className="first-run-label" id="fr-lang">
                {tr('settings.language')}
              </span>
              <div className="seg" role="group" aria-labelledby="fr-lang">
                {langs.map((l) => (
                  <button key={l} type="button" lang={l} aria-pressed={lang === l} className={lang === l ? 'is-active' : ''} onClick={() => onLang(l)}>
                    {langNames[l]}
                  </button>
                ))}
              </div>
            </div>

            <div className="first-run-row">
              <span className="first-run-label" id="fr-theme">
                {tr('firstRun.theme')}
              </span>
              <div className="seg" role="group" aria-labelledby="fr-theme">
                {THEMES.map((t) => (
                  <button key={t.id} type="button" aria-pressed={theme === t.id} className={theme === t.id ? 'is-active' : ''} onClick={() => onAppearance({ theme: t.id })}>
                    {tr(t.label)}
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
      </main>
    </div>
  )
}
