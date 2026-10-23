import type { I18nKey, Lang } from '@onyx/i18n'
import type { SyncController } from '../useSync'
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
  sync: SyncController
  /** Abre el panel de sincronización */
  onSync: () => void
  /** Textos de la barra de estado de los plugins */
  extra?: string[]
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

export function StatusBar(props: Props) {
  const { status, notesCount, indexing, theme, onTheme, lang, onLang, onSettings, error, sync, onSync, extra, tr } = props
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
      {extra?.map((text, i) => (
        <span key={i} className="status-plugin">
          {text}
        </span>
      ))}
      <SyncChip sync={sync} onOpen={onSync} lang={lang} tr={tr} />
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

/**
 * Estado de la sincronización: clic sincroniza (o abre el panel si aún no
 * está configurada); con conflictos abre el diálogo para resolverlos.
 */
function SyncChip({ sync, onOpen, lang, tr }: { sync: SyncController; onOpen: () => void; lang: Lang; tr: Props['tr'] }) {
  const st = sync.info?.status
  if (!st) return null
  let icon = '⇅'
  let label = tr('sync.chip')
  let cls = ''
  let onClick: () => void = () => void sync.syncNow()
  const pending = st.changes + st.ahead + st.behind
  if (!st.enabled) {
    cls = 'is-off'
    onClick = onOpen
  } else if (sync.busy) {
    icon = '⟳'
    label = tr('sync.busy')
    cls = 'is-busy'
  } else if (st.merging || sync.conflicts) {
    icon = '⚠'
    label = tr('sync.conflicts')
    cls = 'is-warn'
    onClick = sync.openConflicts
  } else if (sync.error) {
    icon = '⚠'
    cls = 'is-error'
  } else if (!st.remote) {
    label = pending ? tr('sync.localChanges', { n: st.changes }) : tr('sync.local')
    if (!pending) onClick = onOpen
  } else if (pending) {
    label = tr('sync.pending', { n: pending })
  } else {
    icon = '✓'
    label = tr('sync.synced')
    cls = 'is-ok'
  }
  const when = sync.last ? new Date(sync.last.at).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' }) : null
  const title = [
    st.remote ?? tr('sync.noRemoteShort'),
    sync.error,
    when ? tr('sync.lastSync', { when }) : null,
    st.enabled ? tr('sync.chipHint') : null,
  ]
    .filter(Boolean)
    .join('\n')
  return (
    <span className="sync-chip-group">
      <button className={`btn-ghost btn-small sync-chip ${cls}`} onClick={onClick} title={title}>
        <span className="sync-icon">{icon}</span> {label}
      </button>
      {st.enabled ? (
        <button className="btn-ghost btn-small sync-more" onClick={onOpen} title={tr('sync.title')}>
          ▾
        </button>
      ) : null}
    </span>
  )
}
