import { useState } from 'react'
import { Calendar, ChevronDown, ChevronsDown, ChevronsUp, ChevronUp, Hourglass, Repeat, type LucideIcon } from 'lucide-react'
import { daysBetween, formatDate, parseIsoDate, type DateLang, type TaskInfo } from '@onyx/format'
import type { I18nKey } from '@onyx/i18n'

/** Prioridades del plugin Tasks (en el archivo siguen siendo sus símbolos). */
export const PRIORITY_ICON: Record<string, LucideIcon> = {
  highest: ChevronsUp,
  high: ChevronsUp,
  medium: ChevronUp,
  low: ChevronDown,
  lowest: ChevronsDown,
}

/** Una tarea con su casilla, prioridad, recurrencia, fecha y nota (vista de tareas y consultas). */
export function TaskRow({
  task: t,
  lang,
  onToggle,
  onOpen,
  showNote = true,
  tr,
}: {
  task: TaskInfo
  lang: DateLang
  onToggle: (task: TaskInfo) => Promise<void>
  onOpen: (path: string) => void
  showNote?: boolean
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}) {
  const [busy, setBusy] = useState(false)
  const today = new Date()
  const when = t.due ?? t.scheduled
  const whenDate = when ? parseIsoDate(when) : null
  const diff = whenDate ? daysBetween(today, whenDate) : null
  const label = () => {
    if (!whenDate || diff === null) return when
    if (diff === 0) return tr('tasks.today')
    if (diff === 1) return tr('tasks.tomorrow')
    if (diff === -1) return tr('tasks.yesterday')
    return formatDate(whenDate, Math.abs(diff) < 180 ? 'D MMM' : 'D MMM YYYY', lang)
  }
  return (
    <li className={`task-row ${t.done ? 'is-done' : ''}`}>
      <input
        type="checkbox"
        checked={t.done}
        disabled={busy}
        onChange={async () => {
          setBusy(true)
          try {
            await onToggle(t)
          } finally {
            setBusy(false)
          }
        }}
        aria-label={t.text}
      />
      <span className="task-text">{t.text || '—'}</span>
      {t.priority && PRIORITY_ICON[t.priority] ? (
        <span className={`task-chip task-priority is-${t.priority}`} title={t.priority}>
          {(() => {
            const Icon = PRIORITY_ICON[t.priority]
            return <Icon size={14} />
          })()}
        </span>
      ) : null}
      {t.recurrence ? (
        <span className="task-chip task-recur" title={t.recurrence}>
          <Repeat size={13} />
        </span>
      ) : null}
      {when && !t.done ? (
        <span className={`task-chip task-date ${diff !== null && diff < 0 ? 'is-overdue' : ''}`}>
          {t.due ? <Calendar size={13} /> : <Hourglass size={13} />} {label()}
        </span>
      ) : null}
      {showNote ? (
        <button type="button" className="task-note" onClick={() => onOpen(t.path)} title={t.path}>
          {t.path.split('/').pop()!.replace(/\.md$/i, '')}
        </button>
      ) : null}
    </li>
  )
}
