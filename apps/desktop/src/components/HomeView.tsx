import { useEffect, useMemo, useState } from 'react'
import { CalendarDays, Clock, FileText, ListChecks, Plus, Search, Star, Table2 } from 'lucide-react'
import { isoDate, noteName, type DateLang, type IconChoice, type NoteSummary, type TaskInfo } from '@onyx/format'
import type { I18nKey, Lang } from '@onyx/i18n'
import { api } from '../api'
import { TaskRow } from './query/TaskRow'
import { PageGlyph, type PageIconData } from '../icons'
import { ProjectTile } from './ProjectSwitcher'
import { isMobile } from '../platform'

interface Props {
  projectName: string
  /** Nombre de la carpeta del proyecto (si no coincide, confirmar el título la renombra) */
  projectFolder?: string
  projectIcon: IconChoice | null
  /** Cambia el nombre visible del proyecto (no el de su carpeta) */
  onRenameProject: (name: string) => void
  /** Descripción corta (se ve en la lista de proyectos) */
  projectDescription: string | null
  onDescribeProject: (text: string) => void
  onPickProjectIcon: (anchor: DOMRect) => void
  notes: NoteSummary[]
  /** Páginas abiertas hace poco (la más reciente primero) */
  recent: string[]
  favorites: string[]
  icons: ReadonlyMap<string, PageIconData>
  lang: Lang & DateLang
  onOpen: (path: string) => void
  onNew: () => void
  onSearch: () => void
  /** Cambia al cambiar las notas (para releer las tareas) */
  seq: number
  onToggleTask: (task: TaskInfo) => Promise<void>
  onAllTasks: () => void
  /** Notas cuyas tareas no cuentan (plantillas) */
  exclude: (path: string) => boolean
  /** Solo si el diario está activado */
  onJournal?: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

const dirLabel = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')

/**
 * Inicio del proyecto: su nombre e icono (editables), las páginas favoritas y
 * las recientes (abiertas o editadas hace poco, una sola lista).
 */
export function HomeView(props: Props) {
  const { projectName, projectFolder, projectIcon, onRenameProject, onPickProjectIcon, projectDescription, onDescribeProject, notes, recent, favorites, icons, lang } = props
  const { onOpen, onNew, onSearch, onJournal, seq, onToggleTask, onAllTasks, exclude, tr } = props
  /** Sin hacer y con fecha de hoy o anterior */
  const [due, setDue] = useState<TaskInfo[]>([])
  useEffect(() => {
    let alive = true
    const today = isoDate(new Date())
    api
      .listTasks()
      .then((all) => {
        if (!alive) return
        const when = (t: TaskInfo) => t.due ?? t.scheduled ?? ''
        setDue(
          all
            .filter((t) => !t.done && t.status !== '-' && when(t) && when(t) <= today && !exclude(t.path))
            .sort((a, b) => when(b).localeCompare(when(a))),
        )
      })
      .catch(() => {})
    return () => {
      alive = false
    }
    // `exclude` solo cambia con la configuración, que ya trae un `seq` nuevo
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seq])
  const [name, setName] = useState(projectName)
  useEffect(() => setName(projectName), [projectName])
  const [desc, setDesc] = useState(projectDescription ?? '')
  useEffect(() => setDesc(projectDescription ?? ''), [projectDescription])

  const byPath = useMemo(() => new Map(notes.map((n) => [n.path, n])), [notes])
  const favs = favorites.filter((p) => byPath.has(p))
  // recientes: primero lo abierto hace poco, luego lo último editado
  const recents = useMemo(() => {
    const out: string[] = []
    for (const p of recent) if (byPath.has(p) && !out.includes(p)) out.push(p)
    const edited = notes
      .filter((n) => n.updated)
      .sort((a, b) => (b.updated ?? '').localeCompare(a.updated ?? ''))
      .map((n) => n.path)
    for (const p of edited) if (!out.includes(p)) out.push(p)
    return out.slice(0, 12)
  }, [recent, notes, byPath])

  const when = (iso: string | null | undefined) => {
    if (!iso) return ''
    const d = new Date(iso)
    const same = d.toDateString() === new Date().toDateString()
    return same
      ? d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })
      : d.toLocaleDateString(lang, { day: 'numeric', month: 'short' })
  }
  const title = (path: string) => noteName(path).replace(/\.base$/i, '')
  const glyph = (path: string, size = 16) => (
    <PageGlyph icon={icons.get(path)} fallback={/\.base$/i.test(path) ? Table2 : FileText} size={size} />
  )
  const commit = () => {
    const value = name.trim()
    if (value && (value !== projectName || (projectFolder !== undefined && value !== projectFolder))) onRenameProject(value)
    else setName(projectName)
  }

  return (
    <div className="home">
      <div className="home-inner">
        <div className="home-head">
          <button
            type="button"
            className="home-project-icon"
            title={tr('project.icon')}
            onClick={(e) => onPickProjectIcon(e.currentTarget.getBoundingClientRect())}
          >
            <ProjectTile name={projectName} size={48} icon={projectIcon} />
          </button>
          <div className="home-head-texts">
          <input
            className="home-title"
            value={name}
            aria-label={tr('project.name')}
            title={tr('project.renameHint')}
            onChange={(e) => setName(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key === 'Escape') {
                setName(projectName)
                e.currentTarget.blur()
              }
            }}
          />
          <input
            className="home-desc"
            value={desc}
            placeholder={tr('project.descPlaceholder')}
            aria-label={tr('project.description')}
            onChange={(e) => setDesc(e.target.value)}
            onBlur={() => {
              const v = desc.trim()
              if (v !== (projectDescription ?? '')) onDescribeProject(v)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key === 'Escape') {
                setDesc(projectDescription ?? '')
                e.currentTarget.blur()
              }
            }}
          />
          </div>
        </div>

        <div className="home-actions">
          <button type="button" className="home-action is-in-mobile-nav" onClick={onNew}>
            <Plus size={18} />
            <span>{tr('sidebar.new')}</span>
          </button>
          <button type="button" className="home-action is-in-mobile-nav" onClick={onSearch}>
            <Search size={18} />
            <span>{tr('sidebar.search')}</span>
          </button>
          {onJournal ? (
            <button type="button" className="home-action" onClick={onJournal}>
              <CalendarDays size={18} />
              <span>{tr('nav.journal')}</span>
            </button>
          ) : null}
        </div>

        {due.length > 0 ? (
          <section className="home-section">
            <h2>
              <ListChecks size={14} /> {tr('home.today')}
            </h2>
            <ul className="task-list">
              {due.slice(0, 6).map((t) => (
                <TaskRow key={`${t.path}:${t.line}`} task={t} lang={lang} onToggle={onToggleTask} onOpen={onOpen} tr={tr} />
              ))}
            </ul>
            {due.length > 6 ? (
              <button type="button" className="btn-ghost btn-small" onClick={onAllTasks}>
                {tr('home.allTasks', { n: due.length })}
              </button>
            ) : null}
          </section>
        ) : null}

        <section className="home-section">
          <h2>
            <Star size={14} /> {tr('sidebar.favorites')}
          </h2>
          {favs.length > 0 ? (
            <div className="home-cards">
              {favs.map((p) => (
                <button key={p} type="button" className="home-card" onClick={() => onOpen(p)}>
                  <span className="home-card-icon">{glyph(p, 22)}</span>
                  <span className="home-card-title">{title(p)}</span>
                  <span className="home-card-path">{dirLabel(p) || projectName}</span>
                </button>
              ))}
            </div>
          ) : (
            <p className="home-hint">{tr(isMobile() ? 'home.favoritesHintTouch' : 'home.favoritesHint')}</p>
          )}
        </section>

        {recents.length > 0 ? (
          <section className="home-section">
            <h2>
              <Clock size={14} /> {tr('home.recent')}
            </h2>
            <div className="home-list">
              {recents.map((p) => (
                <button key={p} type="button" className="home-row" onClick={() => onOpen(p)}>
                  <span className="home-row-icon">{glyph(p)}</span>
                  <span className="home-row-title">{title(p)}</span>
                  <span className="home-row-path">{dirLabel(p)}</span>
                  <span className="home-row-when">{when(byPath.get(p)?.updated)}</span>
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
