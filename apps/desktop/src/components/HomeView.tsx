import { useMemo } from 'react'
import { CalendarDays, Clock, Download, FileText, Plus, Search, Table2 } from 'lucide-react'
import { noteName, type NoteSummary } from '@onyx/format'
import type { I18nKey, Lang } from '@onyx/i18n'
import { PageGlyph, type PageIconData } from '../icons'
import { ProjectTile } from './ProjectSwitcher'

interface Props {
  projectName: string
  notes: NoteSummary[]
  /** Páginas abiertas hace poco (la más reciente primero) */
  recent: string[]
  icons: ReadonlyMap<string, PageIconData>
  lang: Lang
  onOpen: (path: string) => void
  onNew: () => void
  onSearch: () => void
  onImport: () => void
  /** Solo si el diario está activado */
  onJournal?: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

const dirLabel = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')

/** Inicio del proyecto: lo visto hace poco, lo último editado y accesos rápidos. */
export function HomeView({ projectName, notes, recent, icons, lang, onOpen, onNew, onSearch, onImport, onJournal, tr }: Props) {
  const exists = useMemo(() => new Set(notes.map((n) => n.path)), [notes])
  const seen = recent.filter((p) => exists.has(p)).slice(0, 8)
  const edited = useMemo(
    () =>
      notes
        .filter((n) => n.updated)
        .sort((a, b) => (b.updated ?? '').localeCompare(a.updated ?? ''))
        .slice(0, 8),
    [notes],
  )
  const hour = new Date().getHours()
  const greeting = tr(hour < 6 ? 'home.night' : hour < 13 ? 'home.morning' : hour < 20 ? 'home.afternoon' : 'home.night')
  const when = (iso: string | null) => {
    if (!iso) return ''
    const d = new Date(iso)
    const today = new Date()
    const same = d.toDateString() === today.toDateString()
    return same
      ? d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })
      : d.toLocaleDateString(lang, { day: 'numeric', month: 'short' })
  }
  const glyph = (path: string, size = 16) => (
    <PageGlyph icon={icons.get(path)} fallback={/\.base$/i.test(path) ? Table2 : FileText} size={size} />
  )

  return (
    <div className="home">
      <div className="home-inner">
        <div className="home-head">
          <ProjectTile name={projectName} size={40} />
          <div>
            <h1>{greeting}</h1>
            <p className="home-sub">{projectName}</p>
          </div>
        </div>

        <div className="home-actions">
          <button type="button" className="home-action" onClick={onNew}>
            <Plus size={18} />
            <span>{tr('sidebar.new')}</span>
          </button>
          <button type="button" className="home-action" onClick={onSearch}>
            <Search size={18} />
            <span>{tr('sidebar.search')}</span>
          </button>
          {onJournal ? (
            <button type="button" className="home-action" onClick={onJournal}>
              <CalendarDays size={18} />
              <span>{tr('nav.journal')}</span>
            </button>
          ) : null}
          <button type="button" className="home-action" onClick={onImport}>
            <Download size={18} />
            <span>{tr('import.title')}</span>
          </button>
        </div>

        {seen.length > 0 ? (
          <section className="home-section">
            <h2>
              <Clock size={14} /> {tr('home.recent')}
            </h2>
            <div className="home-cards">
              {seen.map((p) => (
                <button key={p} type="button" className="home-card" onClick={() => onOpen(p)}>
                  <span className="home-card-icon">{glyph(p, 22)}</span>
                  <span className="home-card-title">{noteName(p)}</span>
                  <span className="home-card-path">{dirLabel(p) || projectName}</span>
                </button>
              ))}
            </div>
          </section>
        ) : null}

        {edited.length > 0 ? (
          <section className="home-section">
            <h2>{tr('home.edited')}</h2>
            <div className="home-list">
              {edited.map((n) => (
                <button key={n.path} type="button" className="home-row" onClick={() => onOpen(n.path)}>
                  <span className="home-row-icon">{glyph(n.path)}</span>
                  <span className="home-row-title">{n.title}</span>
                  <span className="home-row-path">{dirLabel(n.path)}</span>
                  <span className="home-row-when">{when(n.updated)}</span>
                </button>
              ))}
            </div>
          </section>
        ) : notes.length === 0 ? (
          <button type="button" className="home-empty" onClick={onNew}>
            <Plus size={16} /> {tr('sidebar.firstPage')}
          </button>
        ) : null}
      </div>
    </div>
  )
}
