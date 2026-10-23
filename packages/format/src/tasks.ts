import { addDays, addMonths, daysBetween, isoDate, parseIsoDate } from './dates'

/**
 * Tareas en el formato del plugin Tasks de Obsidian:
 * `- [ ] Pagar luz ⏫ 🔁 every month 📅 2026-10-30`.
 *
 * Al completar una tarea que ya usa este formato se añade `✅ fecha` (como
 * Tasks) y, si es recurrente, se crea la siguiente encima. Una casilla
 * normal (`- [ ] leche`) se deja como está: nada de metadatos de relleno.
 */

export type TaskDateField = 'due' | 'scheduled' | 'start' | 'created' | 'done' | 'cancelled'

export const DATE_SIGNS: Record<string, TaskDateField> = {
  '📅': 'due',
  '📆': 'due',
  '🗓': 'due',
  '⏳': 'scheduled',
  '⌛': 'scheduled',
  '🛫': 'start',
  '➕': 'created',
  '✅': 'done',
  '❌': 'cancelled',
}

export const PRIORITY_SIGNS: Record<string, 'highest' | 'high' | 'medium' | 'low' | 'lowest'> = {
  '🔺': 'highest',
  '⏫': 'high',
  '🔼': 'medium',
  '🔽': 'low',
  '⏬': 'lowest',
}

const SIGNS = '📅📆🗓⏳⌛🛫➕✅❌🔺⏫🔼🔽⏬🔁🆔⛔🏁'

const SIGN_CHARS = new RegExp(`[${SIGNS}]\\uFE0F?\\s?`, 'gu')

/** Texto de una línea sin los símbolos del plugin Tasks (contextos, fragmentos). */
export function stripTaskSigns(text: string): string {
  return text.replace(SIGN_CHARS, '')
}

/**
 * Metadatos de Tasks dentro de un texto, para pintarlos como "chips":
 * fechas (`📅 2026-10-30`), prioridad (`⏫`) y recurrencia (`🔁 every week`).
 */
export const TASK_META = new RegExp(
  `([📅📆🗓⏳⌛🛫➕✅❌])\\uFE0F?\\s*(\\d{4}-\\d{2}-\\d{2})|(🔁)\\uFE0F?\\s*([^${SIGNS}\\n]*[^${SIGNS}\\s])|([🔺⏫🔼🔽⏬])`,
  'gu',
)

/** Prefijo de una línea de tarea: sangría/cita + viñeta + `[`, estado, `]`, resto. */
const TASK_LINE = /^([ \t>]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[)(.)(\])(.*)$/

export interface TaskMeta {
  dates: Partial<Record<TaskDateField, string>>
  priority: string | null
  recurrence: string | null
}

export function parseTaskMeta(text: string): TaskMeta {
  const meta: TaskMeta = { dates: {}, priority: null, recurrence: null }
  for (const m of text.matchAll(TASK_META)) {
    if (m[1]) meta.dates[DATE_SIGNS[m[1]]] ??= m[2]
    else if (m[3]) meta.recurrence ??= m[4].trim()
    else if (m[5]) meta.priority ??= PRIORITY_SIGNS[m[5]]
  }
  return meta
}

/** ¿El texto usa el formato de Tasks (fechas, prioridad o recurrencia)? */
export function hasTasksMeta(text: string): boolean {
  TASK_META.lastIndex = 0
  return new RegExp(TASK_META.source, 'u').test(text)
}

export interface Recurrence {
  every: number
  unit: 'day' | 'week' | 'month' | 'year'
  whenDone: boolean
}

/** Reglas de recurrencia de Tasks: `every [N] day|week|month|year[s] [when done]`, `every weekday`. */
export function parseRecurrence(rule: string): Recurrence | null {
  const m = /^every\s+(?:(\d+)\s+)?(day|week|month|year)s?(\s+when\s+done)?$/i.exec(rule.trim())
  if (!m) return null
  return { every: m[1] ? Number(m[1]) : 1, unit: m[2].toLowerCase() as Recurrence['unit'], whenDone: !!m[3] }
}

function advance(date: Date, r: Recurrence): Date {
  switch (r.unit) {
    case 'day':
      return addDays(date, r.every)
    case 'week':
      return addDays(date, 7 * r.every)
    case 'month':
      return addMonths(date, r.every)
    case 'year':
      return addMonths(date, 12 * r.every)
  }
}

/** Sustituye la fecha de un campo (todas las variantes de su emoji). */
function replaceDate(text: string, field: TaskDateField, value: (old: string) => string | null): string {
  return text.replace(
    new RegExp(`(\\s*)([📅📆🗓⏳⌛🛫➕✅❌])(\\uFE0F?\\s*)(\\d{4}-\\d{2}-\\d{2})`, 'gu'),
    (whole, space: string, sign: string, gap: string, date: string) => {
      if (DATE_SIGNS[sign] !== field) return whole
      const next = value(date)
      return next === null ? '' : `${space}${sign}${gap}${next}`
    },
  )
}

/** Texto de la siguiente repetición (`null` si la regla no se entiende). */
export function nextOccurrence(text: string, today: string): string | null {
  const meta = parseTaskMeta(text)
  const rule = meta.recurrence ? parseRecurrence(meta.recurrence) : null
  if (!rule) return null
  const ref = meta.dates.due ?? meta.dates.scheduled ?? meta.dates.start
  const refDate = ref ? parseIsoDate(ref) : null
  const todayDate = parseIsoDate(today)
  if (!todayDate) return null
  let next = text
  next = replaceDate(next, 'done', () => null)
  next = replaceDate(next, 'cancelled', () => null)
  next = replaceDate(next, 'created', () => today)
  if (!refDate) return next
  // "when done": la siguiente se cuenta desde hoy; si no, desde la fecha de referencia
  const base = rule.whenDone ? todayDate : refDate
  const shift = daysBetween(refDate, advance(base, rule))
  for (const field of ['due', 'scheduled', 'start'] as const) {
    next = replaceDate(next, field, (old) => {
      const d = parseIsoDate(old)
      if (!d) return old
      // meses y años se suman en el calendario (31 ene → 28 feb), no en días
      if (!rule.whenDone && (rule.unit === 'month' || rule.unit === 'year')) return isoDate(advance(d, rule))
      return isoDate(addDays(d, shift))
    })
  }
  return next
}

export interface TaskLine {
  prefix: string
  status: string
  close: string
  text: string
}

export function parseTaskLine(line: string): TaskLine | null {
  const cr = line.endsWith('\r') ? '\r' : ''
  const m = TASK_LINE.exec(cr ? line.slice(0, -1) : line)
  if (!m) return null
  return { prefix: m[1], status: m[2], close: m[3], text: m[4] + cr }
}

const isDone = (status: string) => status === 'x' || status === 'X'

/** Texto al completar: `✅ hoy` si la tarea usa el formato Tasks. */
export function completedText(text: string, today: string): string {
  if (!hasTasksMeta(text)) return text
  const cr = text.endsWith('\r') ? '\r' : ''
  const body = replaceDate(cr ? text.slice(0, -1) : text, 'done', () => null).replace(/\s+$/, '')
  return `${body} ✅ ${today}${cr}`
}

/** Texto al desmarcar: se quita el `✅ fecha`. */
export function uncompletedText(text: string): string {
  return replaceDate(text, 'done', () => null)
}

/**
 * Marca o desmarca la tarea de una línea. Devuelve las líneas que la
 * sustituyen: al completar una recurrente, la siguiente va encima (como Tasks).
 */
export function toggleTaskLine(line: string, today: string): string[] {
  const t = parseTaskLine(line)
  if (!t) return [line]
  if (isDone(t.status)) {
    return [`${t.prefix} ${t.close}${uncompletedText(t.text)}`]
  }
  const done = `${t.prefix}x${t.close}${completedText(t.text, today)}`
  const next = nextOccurrence(t.text, today)
  return next === null ? [done] : [`${t.prefix} ${t.close}${next}`, done]
}

/** Cambia (o quita, con `null`) las fechas indicadas, conservando el resto del texto. */
export function rewriteTaskDates(text: string, dates: Partial<Record<TaskDateField, string | null>>): string {
  let out = text
  for (const [field, value] of Object.entries(dates) as [TaskDateField, string | null | undefined][]) {
    if (value === undefined) continue
    out = replaceDate(out, field, () => value)
  }
  return out
}
