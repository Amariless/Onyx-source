import { addDays, startOfDay } from '@onyx/format'

/** Una fecha que ofrece el menú `@` (con su nombre: «Hoy», «Lunes»…). */
export interface DateHit {
  date: Date
  /** «Hoy», «Mañana», «Viernes»… o '' si se escribió la fecha */
  label: string
}

type Lang = 'es' | 'en'

const RELATIVE: Record<Lang, [string[], number][]> = {
  es: [
    [['hoy'], 0],
    [['mañana', 'manana'], 1],
    [['ayer'], -1],
    [['pasado mañana', 'pasado manana'], 2],
  ],
  en: [
    [['today'], 0],
    [['tomorrow'], 1],
    [['yesterday'], -1],
  ],
}
const RELATIVE_LABEL: Record<Lang, Record<number, string>> = {
  es: { 0: 'Hoy', 1: 'Mañana', [-1]: 'Ayer', 2: 'Pasado mañana' },
  en: { 0: 'Today', 1: 'Tomorrow', [-1]: 'Yesterday' },
}
const WEEKDAYS: Record<Lang, string[]> = {
  es: ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'],
  en: ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'],
}

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

function validDate(y: number, m: number, d: number): Date | null {
  const date = new Date(y, m - 1, d)
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d ? date : null
}

/**
 * Fechas que encajan con lo escrito tras `@`: vacío → hoy, mañana y ayer;
 * «ma» → mañana; «vie» → el próximo viernes; `2026-11-20`, `20/11`,
 * `20/11/2026` (en inglés, mes/día) → esa fecha.
 */
export function dateHits(query: string, lang: Lang, now = new Date()): DateHit[] {
  const today = startOfDay(now)
  const q = fold(query)
  const rel = (offset: number): DateHit => ({ date: addDays(today, offset), label: RELATIVE_LABEL[lang][offset] })
  if (!q) return [rel(0), rel(1), rel(-1)]

  const out: DateHit[] = []
  for (const [words, offset] of RELATIVE[lang]) {
    if (words.some((w) => fold(w).startsWith(q))) out.push(rel(offset))
  }
  if (q.length >= 2) {
    WEEKDAYS[lang].forEach((name, wd) => {
      if (!fold(name).startsWith(q)) return
      // el próximo (hoy no: para hoy está «Hoy»)
      const ahead = (wd - today.getDay() + 7) % 7 || 7
      out.push({ date: addDays(today, ahead), label: cap(name) })
    })
  }

  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(q)
  if (m) {
    const d = validDate(+m[1], +m[2], +m[3])
    if (d) out.push({ date: d, label: '' })
    return out
  }
  m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2}|\d{4}))?$/.exec(q)
  if (m) {
    const [a, b] = [+m[1], +m[2]]
    const [day, month] = lang === 'en' ? [b, a] : [a, b]
    const year = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : today.getFullYear()
    const d = validDate(year, month, day)
    if (d) out.push({ date: d, label: '' })
  }
  return out
}
