import { useEffect, useMemo, useState } from 'react'
import { daysBetween, formatDate, parseIsoDate, type DateLang, type TaskInfo } from '@onyx/format'
import type { I18nKey } from '@onyx/i18n'
import { api } from '../api'

interface Props {
  seq: number
  lang: DateLang
  onOpen: (path: string) => void
  onToggle: (task: TaskInfo) => Promise<void>
  /** Notas cuyas tareas no cuentan (las plantillas son moldes, no tareas) */
  exclude: (path: string) => boolean
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

type Group = 'overdue' | 'today' | 'soon' | 'later' | 'nodate' | 'done'

const PRIORITY_ICON: Record<string, string> = { highest: '🔺', high: '⏫', medium: '🔼', low: '🔽', lowest: '⏬' }
const PRIORITY_RANK: Record<string, number> = { highest: 0, high: 1, medium: 2, low: 4, lowest: 5 }

/** Fecha que manda para agrupar: vencimiento o, si no, la programada. */
const whenOf = (t: TaskInfo) => t.due ?? t.scheduled

function groupOf(t: TaskInfo, today: Date): Group {
  if (t.done || t.status === '-') return 'done'
  const when = whenOf(t)
  const d = when ? parseIsoDate(when) : null
  if (!d) return 'nodate'
  const diff = daysBetween(today, d)
  if (diff < 0) return 'overdue'
  if (diff === 0) return 'today'
  if (diff <= 7) return 'soon'
  return 'later'
}

/**
 * Todas las tareas del vault (equivalente nativo de las consultas del plugin
 * Tasks): vencidas, hoy, próximos 7 días, más adelante y sin fecha.
 */
export function TasksView({ seq, lang, onOpen, onToggle, exclude, tr }: Props) {
  const [tasks, setTasks] = useState<TaskInfo[] | null>(null)
  const [filter, setFilter] = useState('')
  const [showDone, setShowDone] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    api
      .listTasks()
      .then((t) => alive && setTasks(t.filter((x) => !exclude(x.path))))
      .catch(() => alive && setTasks([]))
    return () => {
      alive = false
    }
    // `exclude` solo cambia con la configuración, que ya trae un `seq` nuevo
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seq])

  const today = new Date()
  const groups = useMemo(() => {
    const out: Record<Group, TaskInfo[]> = { overdue: [], today: [], soon: [], later: [], nodate: [], done: [] }
    const q = filter.trim().toLowerCase()
    for (const t of tasks ?? []) {
      if (q && !`${t.text}\n${t.path}`.toLowerCase().includes(q)) continue
      out[groupOf(t, today)].push(t)
    }
    const rank = (t: TaskInfo) => PRIORITY_RANK[t.priority ?? ''] ?? 3
    for (const list of Object.values(out)) {
      list.sort((a, b) => (whenOf(a) ?? '9999').localeCompare(whenOf(b) ?? '9999') || rank(a) - rank(b))
    }
    out.done.sort((a, b) => (b.done_date ?? '').localeCompare(a.done_date ?? ''))
    return out
    // `today` cambia en cada render pero solo importa el día
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, filter])

  const label = (date: string) => {
    const d = parseIsoDate(date)
    if (!d) return date
    const diff = daysBetween(today, d)
    if (diff === 0) return tr('tasks.today')
    if (diff === 1) return tr('tasks.tomorrow')
    if (diff === -1) return tr('tasks.yesterday')
    return formatDate(d, Math.abs(diff) < 180 ? 'D MMM' : 'D MMM YYYY', lang)
  }

  const title = (path: string) => path.split('/').pop()!.replace(/\.md$/i, '')

  const row = (t: TaskInfo) => {
    const id = `${t.path}:${t.line}`
    const when = whenOf(t)
    return (
      <li key={id} className={`task-row ${t.done ? 'is-done' : ''}`}>
        <input
          type="checkbox"
          checked={t.done}
          disabled={busy === id}
          onChange={async () => {
            setBusy(id)
            try {
              await onToggle(t)
            } finally {
              setBusy(null)
            }
          }}
          aria-label={t.text}
        />
        <span className="task-text">{t.text || '—'}</span>
        {t.priority ? <span className="task-chip task-priority">{PRIORITY_ICON[t.priority]}</span> : null}
        {t.recurrence ? (
          <span className="task-chip task-recur" title={t.recurrence}>
            🔁
          </span>
        ) : null}
        {when && !t.done ? (
          <span className={`task-chip task-date ${groupOf(t, today) === 'overdue' ? 'is-overdue' : ''}`}>
            {t.due ? '📅' : '⏳'} {label(when)}
          </span>
        ) : null}
        <button type="button" className="task-note" onClick={() => onOpen(t.path)} title={t.path}>
          {title(t.path)}
        </button>
      </li>
    )
  }

  const section = (g: Group, name: I18nKey) =>
    groups[g].length > 0 ? (
      <section key={g} className={`tasks-group is-${g}`}>
        <h3>
          {tr(name)} <span className="tasks-count">{groups[g].length}</span>
        </h3>
        <ul>{groups[g].map(row)}</ul>
      </section>
    ) : null

  const open = (tasks ?? []).filter((t) => !t.done && t.status !== '-').length

  return (
    <div className="view">
      <header className="view-header">
        <h1>☑ {tr('tasks.title')}</h1>
        <p className="view-sub">{tr('tasks.summary', { open, total: tasks?.length ?? 0 })}</p>
        <div className="view-tools">
          <input
            className="view-filter"
            type="search"
            placeholder={tr('tasks.filter')}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <label className="view-check">
            <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} />
            {tr('tasks.showDone')}
          </label>
        </div>
      </header>
      {tasks === null ? null : tasks.length === 0 ? (
        <p className="view-empty">{tr('tasks.empty')}</p>
      ) : (
        <>
          {section('overdue', 'tasks.overdue')}
          {section('today', 'tasks.groupToday')}
          {section('soon', 'tasks.soon')}
          {section('later', 'tasks.later')}
          {section('nodate', 'tasks.nodate')}
          {showDone ? section('done', 'tasks.done') : null}
        </>
      )}
    </div>
  )
}
