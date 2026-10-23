/**
 * Fechas con los formatos de moment.js (los que usan Obsidian, Daily notes,
 * Templater y Tasks: `YYYY-MM-DD`, `dddd D [de] MMMM`…), sin dependencias.
 * Todo trabaja con fechas locales (medianoche local para los días).
 */

/** Idiomas de los nombres de meses y días (los del diario pueden diferir de la interfaz) */
export type DateLang = 'es' | 'en' | 'pt' | 'fr' | 'de' | 'it'

export const DATE_LANGS: readonly DateLang[] = ['es', 'en', 'pt', 'fr', 'de', 'it']

const MONTHS: Record<DateLang, string[]> = {
  es: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  pt: ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'],
  fr: ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'],
  de: ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'],
  it: ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'],
}
const MONTHS_SHORT: Record<DateLang, string[]> = {
  es: ['ene.', 'feb.', 'mar.', 'abr.', 'may.', 'jun.', 'jul.', 'ago.', 'sept.', 'oct.', 'nov.', 'dic.'],
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  pt: ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'],
  fr: ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'],
  de: ['Jan.', 'Feb.', 'März', 'Apr.', 'Mai', 'Juni', 'Juli', 'Aug.', 'Sep.', 'Okt.', 'Nov.', 'Dez.'],
  it: ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'],
}
const WEEKDAYS: Record<DateLang, string[]> = {
  es: ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'],
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  pt: ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'],
  fr: ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'],
  de: ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'],
  it: ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'],
}
const WEEKDAYS_SHORT: Record<DateLang, string[]> = {
  es: ['dom.', 'lun.', 'mar.', 'mié.', 'jue.', 'vie.', 'sáb.'],
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  pt: ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'],
  fr: ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'],
  de: ['So.', 'Mo.', 'Di.', 'Mi.', 'Do.', 'Fr.', 'Sa.'],
  it: ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'],
}
const WEEKDAYS_MIN: Record<DateLang, string[]> = {
  es: ['do', 'lu', 'ma', 'mi', 'ju', 'vi', 'sá'],
  en: ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'],
  pt: ['do', '2ª', '3ª', '4ª', '5ª', '6ª', 'sá'],
  fr: ['di', 'lu', 'ma', 'me', 'je', 've', 'sa'],
  de: ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'],
  it: ['do', 'lu', 'ma', 'me', 'gi', 've', 'sa'],
}

const TOKEN =
  /\[([^\]]*)\]|YYYY|YY|Q|MMMM|MMM|MM|M|DDDD|DDD|Do|DD|D|dddd|ddd|dd|d|E|WW|W|ww|w|GGGG|gggg|HH|H|hh|h|mm|m|ss|s|A|a|X|x/g

const pad = (n: number, len = 2) => String(Math.abs(Math.trunc(n))).padStart(len, '0')

function ordinal(n: number, lang: DateLang): string {
  if (lang === 'es' || lang === 'pt' || lang === 'it') return `${n}º`
  if (lang === 'de') return `${n}.`
  if (lang === 'fr') return n === 1 ? '1er' : `${n}e`
  const rem100 = n % 100
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
}

/** Semana ISO 8601 y su año. */
export function isoWeek(date: Date): { week: number; year: number } {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))
  const day = d.getUTCDay() || 7
  d.setUTCDate(d.getUTCDate() + 4 - day)
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1)
  return { week: Math.ceil(((d.getTime() - yearStart) / 86400000 + 1) / 7), year: d.getUTCFullYear() }
}

function dayOfYear(date: Date): number {
  const start = Date.UTC(date.getFullYear(), 0, 1)
  return Math.round((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - start) / 86400000) + 1
}

/** Formatea `date` con un patrón de moment.js. */
export function formatDate(date: Date, format: string, lang: DateLang = 'es'): string {
  return format.replace(TOKEN, (tok, literal: string | undefined) => {
    if (literal !== undefined) return literal
    const y = date.getFullYear()
    const mo = date.getMonth()
    const d = date.getDate()
    const wd = date.getDay()
    const h = date.getHours()
    switch (tok) {
      case 'YYYY':
        return String(y).padStart(4, '0')
      case 'YY':
        return pad(y % 100)
      case 'Q':
        return String(Math.floor(mo / 3) + 1)
      case 'MMMM':
        return MONTHS[lang][mo]
      case 'MMM':
        return MONTHS_SHORT[lang][mo]
      case 'MM':
        return pad(mo + 1)
      case 'M':
        return String(mo + 1)
      case 'DDDD':
        return pad(dayOfYear(date), 3)
      case 'DDD':
        return String(dayOfYear(date))
      case 'Do':
        return ordinal(d, lang)
      case 'DD':
        return pad(d)
      case 'D':
        return String(d)
      case 'dddd':
        return WEEKDAYS[lang][wd]
      case 'ddd':
        return WEEKDAYS_SHORT[lang][wd]
      case 'dd':
        return WEEKDAYS_MIN[lang][wd]
      case 'd':
        return String(wd)
      case 'E':
        return String(wd || 7)
      case 'WW':
      case 'ww':
        return pad(isoWeek(date).week)
      case 'W':
      case 'w':
        return String(isoWeek(date).week)
      case 'GGGG':
      case 'gggg':
        return String(isoWeek(date).year)
      case 'HH':
        return pad(h)
      case 'H':
        return String(h)
      case 'hh':
        return pad(h % 12 || 12)
      case 'h':
        return String(h % 12 || 12)
      case 'mm':
        return pad(date.getMinutes())
      case 'm':
        return String(date.getMinutes())
      case 'ss':
        return pad(date.getSeconds())
      case 's':
        return String(date.getSeconds())
      case 'A':
        return h < 12 ? 'AM' : 'PM'
      case 'a':
        return h < 12 ? 'am' : 'pm'
      case 'X':
        return String(Math.floor(date.getTime() / 1000))
      case 'x':
        return String(date.getTime())
      default:
        return tok
    }
  })
}

/** `YYYY-MM-DD` de una fecha local. */
export function isoDate(date: Date): string {
  return `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Fecha local (medianoche) de un `YYYY-MM-DD`; `null` si no es válida. */
export function parseIsoDate(text: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (!m) return null
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return date.getMonth() === Number(m[2]) - 1 ? date : null
}

/** Medianoche local del día de `date`. */
export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, date.getHours(), date.getMinutes())
}

/** Suma meses sin desbordar (31 de enero + 1 mes = 28/29 de febrero). */
export function addMonths(date: Date, months: number): Date {
  const target = new Date(date.getFullYear(), date.getMonth() + months, 1, date.getHours(), date.getMinutes())
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate()
  target.setDate(Math.min(date.getDate(), last))
  return target
}

/** Días enteros de `a` a `b` (ambos se toman como días locales). */
export function daysBetween(a: Date, b: Date): number {
  const ua = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())
  const ub = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate())
  return Math.round((ub - ua) / 86400000)
}
