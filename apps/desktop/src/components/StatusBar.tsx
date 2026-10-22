import type { I18nKey, Lang } from '@onyx/i18n'
import type { EditorStatus } from './NoteEditor'

interface Props {
  status: EditorStatus
  notesCount: number
  indexing: boolean
  theme: 'dark' | 'light'
  onTheme: (t: 'dark' | 'light') => void
  lang: Lang
  onLang: (l: Lang) => void
  onSettings: () => void
  error: string | null
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

export function StatusBar({ status, notesCount, indexing, theme, onTheme, lang, onLang, onSettings, error, tr }: Props) {
  const statusText =
    status === 'saving'
      ? tr('status.saving')
      : status === 'dirty'
        ? tr('status.dirty')
        : status === 'reloaded'
          ? tr('status.reloaded')
          : tr('status.saved')

  return (
    <footer className="statusbar">
      <span className={`status-dot status-${status}`} aria-hidden="true" />
      <span className="status-text">{statusText}</span>
      <span className="status-notes">{tr('status.notes', { count: notesCount })}</span>
      {indexing ? <span className="status-indexing">{tr('search.indexing')}</span> : null}
      {error ? <span className="error-text">{error}</span> : null}
      <span className="status-spacer" />
      <button
        className="btn-ghost btn-small"
        onClick={() => onLang(lang === 'es' ? 'en' : 'es')}
        title={tr('lang.toggle')}
      >
        {lang.toUpperCase()}
      </button>
      <button
        className="btn-ghost btn-small"
        onClick={() => onTheme(theme === 'dark' ? 'light' : 'dark')}
        title={tr('theme.toggle')}
      >
        {theme === 'dark' ? `☀ ${tr('theme.light')}` : `☾ ${tr('theme.dark')}`}
      </button>
      <button className="btn-ghost btn-small" onClick={onSettings} title={tr('settings.title')}>
        ⚙
      </button>
    </footer>
  )
}
