import { useMemo } from 'react'
import { parseTasksQuery, runTasksQuery } from '@onyx/format'
import { useDataset, type QueryActions } from '../../queryData'
import { QueryError } from './DataviewView'
import { TaskRow } from './TaskRow'

const PRIORITY: Record<string, string> = { highest: '🔺', high: '⏫', medium: '🔼', none: '', low: '🔽', lowest: '⏬' }

/** Resultado de un bloque ` ```tasks ` del plugin Tasks. */
export function TasksQueryView({ source, q }: { source: string; q: QueryActions }) {
  const data = useDataset(q.seq, q.lang)
  const out = useMemo(() => {
    if (!data) return null
    const query = parseTasksQuery(source, data.now)
    return { query, ...runTasksQuery(query, data.tasks) }
  }, [data, source])
  if (!out) return <div className="q-loading" />
  const { query, groups, total } = out
  const title = (t: string) => (t === '' ? q.tr('query.noValue') : PRIORITY[t] !== undefined ? `${PRIORITY[t]} ${t}` : t)
  const hideNote = query.hide.has('backlink') || query.hide.has('backlinks')
  return (
    <div className="q-results q-tasks">
      {query.errors.length ? <QueryError label="Tasks" message={q.tr('query.tasksUnknown', { lines: query.errors.join(' · ') })} /> : null}
      {total === 0 ? <p className="q-empty">{q.tr('query.noResults')}</p> : null}
      {groups.map((g, i) =>
        g.tasks.length ? (
          <section key={i} className="q-group">
            {g.titles.length ? (
              <h4 className="q-group-title">
                {g.titles.map(title).join(' › ')}
                <span className="q-count">{g.tasks.length}</span>
              </h4>
            ) : null}
            <ul className="q-task-list">
              {g.tasks.map((t) => (
                <TaskRow key={`${t.path}:${t.line}`} task={t} lang={q.lang} onToggle={q.toggleTask} onOpen={q.openNote} showNote={!hideNote} tr={q.tr} />
              ))}
            </ul>
          </section>
        ) : null,
      )}
      {query.hide.has('task count') ? null : <div className="q-footer">{q.tr('query.tasks', { n: total })}</div>}
    </div>
  )
}
