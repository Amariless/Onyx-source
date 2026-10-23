import { useMemo } from 'react'
import { parseDql, runDql, type DqlResult } from '@onyx/format'
import { useDataset, type QueryActions } from '../../queryData'
import { TaskRow } from './TaskRow'
import { ValueView } from './ValueView'

/** Resultado de un bloque ` ```dataview ` (TABLE, LIST o TASK). */
export function DataviewView({ source, from, q }: { source: string; from: string; q: QueryActions }) {
  const data = useDataset(q.seq, q.lang)
  const out = useMemo((): { res: DqlResult | null; error: string | null } => {
    if (!data) return { res: null, error: null }
    try {
      return { res: runDql(parseDql(source), data, from), error: null }
    } catch (e) {
      return { res: null, error: (e as Error).message }
    }
  }, [data, source, from])

  if (out.error) return <QueryError label="Dataview" message={out.error} />
  const res = out.res
  if (!res) return <div className="q-loading" />
  const open = q.openNote

  if (res.type === 'list') {
    if (res.items.length === 0) return <p className="q-empty">{q.tr('query.noResults')}</p>
    return (
      <ul className="q-results q-dv-list">
        {res.items.map((item, i) => (
          <li key={i}>
            {item.id !== null ? <ValueView value={item.id} lang={q.lang} onOpen={open} /> : null}
            {item.value !== undefined ? (
              <>
                {item.id !== null ? <span className="q-sep">: </span> : null}
                <ValueView value={item.value} lang={q.lang} onOpen={open} />
              </>
            ) : null}
          </li>
        ))}
      </ul>
    )
  }

  if (res.type === 'task') {
    const total = res.groups.reduce((n, g) => n + g.tasks.length, 0)
    if (total === 0) return <p className="q-empty">{q.tr('query.noResults')}</p>
    return (
      <div className="q-results q-dv-tasks">
        {res.groups.map((g, i) => (
          <section key={i} className="q-group">
            <h4 className="q-group-title">
              {g.path ? (
                <button type="button" className="q-link" onClick={() => open(g.path!)}>
                  {g.path.split('/').pop()!.replace(/\.md$/i, '')}
                </button>
              ) : (
                g.label || q.tr('query.noValue')
              )}
              <span className="q-count">{g.tasks.length}</span>
            </h4>
            <ul className="q-task-list">
              {g.tasks.map((t) => (
                <TaskRow key={`${t.path}:${t.line}`} task={t} lang={q.lang} onToggle={q.toggleTask} onOpen={open} showNote={false} tr={q.tr} />
              ))}
            </ul>
          </section>
        ))}
      </div>
    )
  }

  const idHeader = res.idColumn === 'file' ? q.tr('query.file') : res.idColumn === 'group' ? q.tr('query.group') : null
  return (
    <div className="q-results q-table-wrap">
      <table className="q-table">
        <thead>
          <tr>
            {idHeader ? <th>{idHeader}</th> : null}
            {res.headers.map((h, i) => (
              <th key={i}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {res.rows.map((r, i) => (
            <tr key={i}>
              {idHeader ? (
                <td>
                  <ValueView value={r.id} lang={q.lang} onOpen={open} />
                </td>
              ) : null}
              {r.values.map((v, j) => (
                <td key={j}>
                  <ValueView value={v} lang={q.lang} onOpen={open} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="q-footer">{q.tr('query.rows', { n: res.rows.length })}</div>
    </div>
  )
}

export function QueryError({ label, message }: { label: string; message: string }) {
  return (
    <div className="q-error" role="alert">
      <strong>{label}:</strong> {message}
    </div>
  )
}
