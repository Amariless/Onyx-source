import { addMonths, formatDate, isoDate, type DateLang } from '../dates'
import { noteName, wikiFile } from '../paths'

/**
 * Valores del motor de consultas (Bases de Obsidian, Dataview y los bloques
 * de Tasks). Son los tipos de las propiedades de una nota: texto, número,
 * booleano, fecha, duración, enlace, lista y objeto.
 */

/** Fecha (con o sin hora), en hora local. */
export class DateV {
  constructor(
    readonly ms: number,
    readonly time: boolean,
  ) {}
  get date(): Date {
    return new Date(this.ms)
  }
}

/** Duración: meses (años y meses van por calendario) + milisegundos. */
export class Dur {
  constructor(
    readonly months: number,
    readonly ms: number,
  ) {}
  /** Milisegundos aproximados (un mes = 30,44 días), para comparar. */
  get approx(): number {
    return this.months * 30.436875 * 86400000 + this.ms
  }
}

/** Enlace a una nota o archivo (`path` es null si no existe). */
export class Link {
  constructor(
    readonly target: string,
    readonly path: string | null,
    readonly display: string | null = null,
    readonly embed = false,
  ) {}
  get label(): string {
    return this.display || noteName(this.path ?? wikiFile(this.target)) || this.target
  }
}

/** Función anónima de Dataview (`(x) => x * 2`). */
export class Fn {
  constructor(readonly call: (args: Value[]) => Value) {}
}

/** Objeto con campos calculados bajo demanda (archivo, página, tarea). */
export abstract class Lazy {
  abstract field(name: string): Value | undefined
  abstract keys(): string[]
}

export type Obj = { [key: string]: Value }
export type Value = null | boolean | number | string | DateV | Dur | Link | Fn | Lazy | Value[] | Obj

export type TypeName =
  | 'null'
  | 'boolean'
  | 'number'
  | 'string'
  | 'date'
  | 'duration'
  | 'link'
  | 'list'
  | 'object'
  | 'function'

export function isObj(v: Value | undefined): v is Obj {
  return (
    v !== null &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    !(v instanceof DateV) &&
    !(v instanceof Dur) &&
    !(v instanceof Link) &&
    !(v instanceof Fn) &&
    !(v instanceof Lazy)
  )
}

export function typeOf(v: Value): TypeName {
  if (v === null || v === undefined) return 'null'
  if (typeof v === 'boolean') return 'boolean'
  if (typeof v === 'number') return 'number'
  if (typeof v === 'string') return 'string'
  if (v instanceof DateV) return 'date'
  if (v instanceof Dur) return 'duration'
  if (v instanceof Link) return 'link'
  if (v instanceof Fn) return 'function'
  if (Array.isArray(v)) return 'list'
  return 'object'
}

export function isEmpty(v: Value): boolean {
  if (v === null || v === undefined) return true
  if (typeof v === 'string') return v.trim() === ''
  if (Array.isArray(v)) return v.length === 0
  if (isObj(v)) return Object.keys(v).length === 0
  return false
}

export function truthy(v: Value): boolean {
  if (v === null || v === undefined) return false
  if (typeof v === 'boolean') return v
  if (typeof v === 'number') return v !== 0 && !Number.isNaN(v)
  if (typeof v === 'string') return v.length > 0
  if (Array.isArray(v)) return v.length > 0
  if (isObj(v)) return Object.keys(v).length > 0
  if (v instanceof Dur) return v.approx !== 0
  return true
}

// ── fechas y duraciones ─────────────────────────────────────────────────────

const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:?\d{2})?)?$/

/** `2026-10-22` o `2026-10-22T09:30` → fecha (local salvo que lleve zona). */
export function parseDate(text: string): DateV | null {
  const m = ISO.exec(text.trim())
  if (!m) return null
  const [, y, mo, d, h, mi, s, frac, zone] = m
  const nums = [Number(y), Number(mo) - 1, Number(d), Number(h ?? 0), Number(mi ?? 0), Number(s ?? 0), Number((frac ?? '0').padEnd(3, '0'))] as const
  if (nums[1] > 11 || nums[2] < 1 || nums[2] > 31) return null
  let ms: number
  if (zone) {
    const utc = Date.UTC(...nums)
    const z = zone === 'Z' ? 0 : (zone[0] === '-' ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(-2)))
    ms = utc - z * 60000
  } else {
    ms = new Date(...nums).getTime()
  }
  if (Number.isNaN(ms)) return null
  return new DateV(ms, h !== undefined)
}

export const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())

const UNITS: [RegExp, 'y' | 'M' | 'w' | 'd' | 'h' | 'm' | 's' | 'ms'][] = [
  [/^(y|yr|yrs|years?|años?|a)$/i, 'y'],
  [/^(M|mo|mos|[Mm]onths?|[Mm]es(es)?)$/, 'M'],
  [/^(w|wk|wks|weeks?|semanas?|sem)$/i, 'w'],
  [/^(d|days?|días?|dias?)$/i, 'd'],
  [/^(h|hr|hrs|hours?|horas?)$/i, 'h'],
  [/^(m|min|mins|minutes?|minutos?)$/, 'm'],
  [/^(s|sec|secs|seconds?|segundos?)$/i, 's'],
  [/^(ms|milliseconds?)$/i, 'ms'],
]

/** `1 day`, `2w`, `3 months`, `1h 30m`, `-1d`… → duración. */
export function parseDuration(text: string): Dur | null {
  const src = text.trim()
  if (!src) return null
  const re = /([+-]?\d+(?:\.\d+)?)\s*([a-zA-Záéíóúñ]+)\s*,?\s*(?:and\s+|y\s+)?/gy
  let months = 0
  let ms = 0
  let pos = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) {
    const n = Number(m[1])
    const unit = UNITS.find(([r]) => r.test(m![2]))?.[1]
    if (!unit) return null
    if (unit === 'y') months += 12 * n
    else if (unit === 'M') months += n
    else ms += n * { w: 604800000, d: 86400000, h: 3600000, m: 60000, s: 1000, ms: 1 }[unit]
    pos = re.lastIndex
  }
  if (pos !== src.length) return null
  return new Dur(months, ms)
}

export function addDuration(date: DateV, dur: Dur, sign = 1): DateV {
  let d = date.date
  if (dur.months) {
    const whole = Math.trunc(dur.months)
    const shifted = addMonths(d, sign * whole)
    shifted.setHours(d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds())
    d = shifted
  }
  const extra = (dur.months - Math.trunc(dur.months)) * 30.436875 * 86400000
  return new DateV(d.getTime() + sign * (dur.ms + extra), date.time || dur.ms % 86400000 !== 0)
}

// ── conversión desde el frontmatter ────────────────────────────────────────

const WIKI = /^!?\[\[([^[\]|]+?)(?:\|([^[\]]*))?\]\]$/

/** Valor JSON del frontmatter → valor de consulta (fechas ISO y `[[enlaces]]` incluidos). */
export function fromJson(v: unknown, link: (target: string) => string | null): Value {
  if (v === null || v === undefined) return null
  if (typeof v === 'boolean' || typeof v === 'number') return v
  if (typeof v === 'string') {
    const w = WIKI.exec(v.trim())
    if (w) return new Link(w[1].trim(), link(wikiFile(w[1]).trim()), w[2] ?? null, v.trim().startsWith('!'))
    if (/^\d{4}-\d{2}-\d{2}/.test(v)) return parseDate(v) ?? v
    return v
  }
  if (Array.isArray(v)) return v.map((x) => fromJson(x, link))
  if (typeof v === 'object') {
    const out: Obj = {}
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = fromJson(x, link)
    return out
  }
  return String(v)
}

/** Valor de un campo en línea de Dataview (`clave:: valor`), escrito como texto. */
export function fromInline(raw: string, link: (target: string) => string | null): Value {
  const text = raw.trim()
  if (text === '') return null
  if (/^(true|false)$/i.test(text)) return text.toLowerCase() === 'true'
  if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text)
  if (/^".*"$/.test(text)) return text.slice(1, -1)
  const parts = splitTopLevel(text)
  if (parts.length > 1 && parts.every((p) => WIKI.test(p))) return parts.map((p) => fromJson(p, link))
  const json = fromJson(text, link)
  if (json !== text) return json
  return parseDuration(text) ?? text
}

function splitTopLevel(text: string): string[] {
  const out: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of text) {
    if (ch === '[') depth++
    if (ch === ']') depth--
    if (ch === ',' && depth === 0) {
      out.push(cur.trim())
      cur = ''
    } else cur += ch
  }
  out.push(cur.trim())
  return out.filter(Boolean)
}

/** Valor de consulta → JSON para escribirlo en el frontmatter. */
export function toJson(v: Value): unknown {
  if (v === null || typeof v !== 'object') return v
  if (v instanceof DateV) return v.time ? formatDate(v.date, 'YYYY-MM-DDTHH:mm') : isoDate(v.date)
  if (v instanceof Link) return `[[${v.target}${v.display ? `|${v.display}` : ''}]]`
  if (v instanceof Dur) return displayValue(v, 'en')
  if (Array.isArray(v)) return v.map(toJson)
  if (v instanceof Fn || v instanceof Lazy) return null
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toJson(x)]))
}

// ── comparación ─────────────────────────────────────────────────────────────

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

const RANK: Record<TypeName, number> = {
  null: 0,
  boolean: 1,
  number: 2,
  date: 3,
  duration: 4,
  string: 5,
  link: 6,
  list: 7,
  object: 8,
  function: 9,
}

/** Une tipos comparables: texto ISO con fecha, texto con número. */
function coerce(a: Value, b: Value): [Value, Value] {
  if (a instanceof DateV && typeof b === 'string') return [a, parseDate(b) ?? b]
  if (typeof a === 'string' && b instanceof DateV) return [parseDate(a) ?? a, b]
  if (a instanceof Dur && typeof b === 'string') return [a, parseDuration(b) ?? b]
  if (typeof a === 'string' && b instanceof Dur) return [parseDuration(a) ?? a, b]
  if (a instanceof Dur && typeof b === 'number') return [a.approx, b]
  if (typeof a === 'number' && b instanceof Dur) return [a, b.approx]
  return [a, b]
}

/** Orden total entre valores (para ordenar): null primero, luego por tipo. */
export function compare(x: Value, y: Value): number {
  const [a, b] = coerce(x, y)
  const ta = typeOf(a)
  const tb = typeOf(b)
  if (ta !== tb) return RANK[ta] - RANK[tb]
  switch (ta) {
    case 'null':
      return 0
    case 'boolean':
    case 'number':
      return (a as number) - (b as number) || 0
    case 'string':
      return collator.compare(a as string, b as string)
    case 'date':
      return (a as DateV).ms - (b as DateV).ms
    case 'duration':
      return (a as Dur).approx - (b as Dur).approx
    case 'link':
      return collator.compare((a as Link).label, (b as Link).label)
    case 'list': {
      const la = a as Value[]
      const lb = b as Value[]
      for (let i = 0; i < Math.min(la.length, lb.length); i++) {
        const c = compare(la[i], lb[i])
        if (c) return c
      }
      return la.length - lb.length
    }
    default:
      return collator.compare(displayValue(a, 'en'), displayValue(b, 'en'))
  }
}

/** Igualdad (`==`): exacta para texto; fechas, enlaces y listas por valor. */
export function equals(x: Value, y: Value): boolean {
  const [a, b] = coerce(x, y)
  if (a === b) return true
  if (a === null || b === null || a === undefined || b === undefined) return false
  if (a instanceof DateV && b instanceof DateV) return a.ms === b.ms
  if (a instanceof Dur && b instanceof Dur) return a.approx === b.approx
  if (a instanceof Link && b instanceof Link) {
    if (a.path && b.path) return a.path === b.path
    return a.target.toLowerCase() === b.target.toLowerCase()
  }
  if (a instanceof Link && typeof b === 'string') return equals(a, new Link(b, null))
  if (typeof a === 'string' && b instanceof Link) return equals(new Link(a, null), b)
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => equals(v, b[i]))
  if (isObj(a) && isObj(b)) {
    const ka = Object.keys(a)
    return ka.length === Object.keys(b).length && ka.every((k) => equals(a[k], b[k]))
  }
  return false
}

// ── presentación ────────────────────────────────────────────────────────────

const DUR_WORDS: Partial<Record<DateLang, Record<string, [string, string]>>> & { en: Record<string, [string, string]> } = {
  es: { y: ['año', 'años'], M: ['mes', 'meses'], w: ['semana', 'semanas'], d: ['día', 'días'], h: ['hora', 'horas'], m: ['minuto', 'minutos'], s: ['segundo', 'segundos'] },
  en: { y: ['year', 'years'], M: ['month', 'months'], w: ['week', 'weeks'], d: ['day', 'days'], h: ['hour', 'hours'], m: ['minute', 'minutes'], s: ['second', 'seconds'] },
}

export function formatDuration(d: Dur, lang: DateLang): string {
  const parts: string[] = []
  const words = DUR_WORDS[lang] ?? DUR_WORDS.en
  const push = (n: number, unit: string) => {
    if (n) parts.push(`${n} ${words[unit][Math.abs(n) === 1 ? 0 : 1]}`)
  }
  push(Math.trunc(d.months / 12), 'y')
  push(Math.trunc(d.months % 12), 'M')
  let ms = Math.abs(d.ms)
  const sign = d.ms < 0 ? -1 : 1
  for (const [unit, size] of [['d', 86400000], ['h', 3600000], ['m', 60000], ['s', 1000]] as const) {
    const n = Math.floor(ms / size)
    ms -= n * size
    push(sign * n, unit)
  }
  return parts.join(', ') || `0 ${words.s[1]}`
}

/** Texto legible de un valor (celdas, agrupaciones, `join`…). */
export function displayValue(v: Value, lang: DateLang): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'string') return v
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e6) / 1e6)
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  if (v instanceof DateV) return v.time ? formatDate(v.date, 'YYYY-MM-DD HH:mm', lang) : isoDate(v.date)
  if (v instanceof Dur) return formatDuration(v, lang)
  if (v instanceof Link) return v.label
  if (v instanceof Fn) return '<fn>'
  if (Array.isArray(v)) return v.map((x) => displayValue(x, lang)).join(', ')
  if (v instanceof Lazy) return v.keys().join(', ')
  return Object.entries(v)
    .map(([k, x]) => `${k}: ${displayValue(x, lang)}`)
    .join(', ')
}
