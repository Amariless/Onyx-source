import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { formatDate, isoDate, type DateLang } from '@onyx/format'
import type { I18nKey } from '@onyx/i18n'

interface Props {
  lang: DateLang
  /** ¿Hay nota diaria para ese día? */
  hasNote: (date: Date) => boolean
  onPick: (date: Date) => void
  /** Día de la nota abierta (si es una nota diaria) */
  current: Date | null
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/** Calendario del diario: los días con nota llevan un punto; clic abre o crea. */
export function Calendar({ lang, hasNote, onPick, current, tr }: Props) {
  const today = new Date()
  const [month, setMonth] = useState(() => new Date((current ?? today).getFullYear(), (current ?? today).getMonth(), 1))
  const first = new Date(month.getFullYear(), month.getMonth(), 1)
  // semanas de lunes a domingo
  const offset = (first.getDay() + 6) % 7
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  const cells: (Date | null)[] = [
    ...Array.from({ length: offset }, () => null),
    ...Array.from({ length: days }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1)),
  ]
  while (cells.length % 7) cells.push(null)
  const weekdays = Array.from({ length: 7 }, (_, i) => formatDate(new Date(2024, 0, 1 + i), 'dd', lang))
  const todayIso = isoDate(today)
  const currentIso = current ? isoDate(current) : ''
  const shift = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1))

  return (
    <div className="calendar">
      <div className="calendar-head">
        <button type="button" className="calendar-nav" onClick={() => shift(-1)} aria-label={tr('calendar.prev')}>
          <ChevronLeft size={16} />
        </button>
        <button
          type="button"
          className="calendar-title"
          onClick={() => setMonth(new Date(today.getFullYear(), today.getMonth(), 1))}
          title={tr('calendar.today')}
        >
          {formatDate(month, 'MMMM YYYY', lang)}
        </button>
        <button type="button" className="calendar-nav" onClick={() => shift(1)} aria-label={tr('calendar.next')}>
          <ChevronRight size={16} />
        </button>
      </div>
      <div className="calendar-grid" role="grid">
        {weekdays.map((w) => (
          <span key={w} className="calendar-wd">
            {w}
          </span>
        ))}
        {cells.map((d, i) =>
          d ? (
            <button
              key={i}
              type="button"
              className={[
                'calendar-day',
                isoDate(d) === todayIso ? 'is-today' : '',
                isoDate(d) === currentIso ? 'is-current' : '',
                hasNote(d) ? 'has-note' : '',
              ].join(' ')}
              onClick={() => onPick(d)}
              title={formatDate(d, lang === 'es' ? 'dddd D [de] MMMM' : 'dddd, MMMM D', lang)}
            >
              {d.getDate()}
            </button>
          ) : (
            <span key={i} />
          ),
        )}
      </div>
    </div>
  )
}
