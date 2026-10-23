import { formatDate, type DateLang } from './dates'
import type { DailyConfig } from './vaultConfig'

/**
 * Diario: el nombre y las carpetas de cada nota se describen con un formato
 * de moment.js (el mismo que usa el plugin Daily notes de Obsidian, con `/`
 * para las subcarpetas). Los ajustes eligen piezas sencillas y de ahí sale el
 * formato; un formato escrito a mano también vale.
 */

/** Todas juntas, una carpeta por mes, o una por año con sus meses dentro. */
export type JournalStructure = 'flat' | 'month' | 'year-month'
export type JournalOrder = 'dmy' | 'mdy' | 'ymd'
export type JournalSeparator = '-' | '.' | '_' | ' '
export type MonthStyle = 'number' | 'short' | 'long'
export type WeekdayStyle = 'none' | 'short' | 'long'
/** Nombre de la carpeta del mes: `10 octubre`, `octubre` o `10` */
export type MonthFolderStyle = 'number-name' | 'name' | 'number'

export interface JournalLayout {
  structure: JournalStructure
  order: JournalOrder
  separator: JournalSeparator
  month: MonthStyle
  weekday: WeekdayStyle
  monthFolder: MonthFolderStyle
}

export const DEFAULT_LAYOUT: JournalLayout = {
  structure: 'flat',
  order: 'dmy',
  separator: '-',
  month: 'number',
  weekday: 'none',
  monthFolder: 'number-name',
}

const MONTH_TOKEN: Record<MonthStyle, string> = { number: 'MM', short: 'MMM', long: 'MMMM' }
const FOLDER_TOKEN: Record<MonthFolderStyle, string> = { 'number-name': 'MM MMMM', name: 'MMMM', number: 'MM' }

/** Formato moment.js de un diseño de diario (carpetas incluidas). */
export function journalFormat(l: JournalLayout): string {
  const parts = { d: 'DD', m: MONTH_TOKEN[l.month], y: 'YYYY' }
  const date = [...l.order].map((k) => parts[k as 'd' | 'm' | 'y']).join(l.separator)
  const name = l.weekday === 'none' ? date : `${l.weekday === 'long' ? 'dddd' : 'ddd'} ${date}`
  const month = FOLDER_TOKEN[l.monthFolder]
  if (l.structure === 'month') return `${month}/${name}`
  if (l.structure === 'year-month') return `YYYY/${month}/${name}`
  return name
}

const STRUCTURES: JournalStructure[] = ['flat', 'month', 'year-month']
const ORDERS: JournalOrder[] = ['dmy', 'mdy', 'ymd']
const SEPARATORS: JournalSeparator[] = ['-', '.', '_', ' ']
const MONTHS: MonthStyle[] = ['number', 'short', 'long']
const WEEKDAYS: WeekdayStyle[] = ['none', 'short', 'long']
const FOLDERS: MonthFolderStyle[] = ['number-name', 'name', 'number']

/** El diseño que produce `format`, o `null` si es un formato propio. */
export function parseJournalFormat(format: string): JournalLayout | null {
  for (const structure of STRUCTURES)
    for (const monthFolder of structure === 'flat' ? (['number-name'] as const) : FOLDERS)
      for (const order of ORDERS)
        for (const separator of SEPARATORS)
          for (const month of MONTHS)
            for (const weekday of WEEKDAYS) {
              const l: JournalLayout = { structure, order, separator, month, weekday, monthFolder }
              if (journalFormat(l) === format) return l
            }
  return null
}

/** Ruta (sin carpeta del diario ni `.md`) de la nota de `date`. */
function relName(date: Date, daily: DailyConfig, lang: DateLang, now: Date): string {
  const name = formatDate(date, daily.format, daily.lang ?? lang)
  // con «agrupar por año», los meses de años pasados viven en la carpeta del año
  return daily.archiveYears && date.getFullYear() < now.getFullYear() ? `${date.getFullYear()}/${name}` : name
}

export function journalPath(date: Date, daily: DailyConfig, lang: DateLang, now = new Date()): string {
  const name = relName(date, daily, lang, now)
  return `${daily.folder ? `${daily.folder}/` : ''}${name}.md`
}

export interface JournalMove {
  from: string
  to: string
}

/**
 * Notas que hay que mover al pasar del diseño `before` a `after` (o, con el
 * mismo diseño, las de años pasados que aún no están en la carpeta de su año).
 * Solo se miran los días de los últimos `years` años y el año que viene.
 */
export function journalMoves(
  notes: readonly string[],
  before: DailyConfig,
  after: DailyConfig,
  lang: DateLang,
  now = new Date(),
  years = 15,
): JournalMove[] {
  const byLower = new Map(notes.map((n) => [n.toLowerCase(), n]))
  const out: JournalMove[] = []
  const end = new Date(now.getFullYear() + 1, 11, 31)
  // sin agrupar: así está escrito cualquier año antes de agruparlo
  const flatBefore = { ...before, archiveYears: false }
  for (let d = new Date(now.getFullYear() - years, 0, 1); d <= end; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    const to = journalPath(d, after, lang, now)
    for (const from of new Set([journalPath(d, before, lang, now), journalPath(d, flatBefore, lang, now)])) {
      const found = byLower.get(from.toLowerCase())
      if (found && found.toLowerCase() !== to.toLowerCase() && !out.some((m) => m.from === found)) out.push({ from: found, to })
    }
  }
  return out
}
