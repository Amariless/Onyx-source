import { addDays, addMonths, isoDate, startOfDay } from '../dates'
import type { TaskInfo } from '../generated/TaskInfo'
import { baseName, dirOf } from '../paths'

/**
 * Bloques de consulta del plugin Tasks (` ```tasks `): una instrucción por línea.
 *
 * ```
 * not done
 * due before next week
 * path includes Proyectos
 * (priority is high) OR (tag includes #urgente)
 * sort by due
 * group by filename
 * limit 20
 * ```
 *
 * Lo que no se entiende se informa como error (igual que Tasks), sin romper
 * el resto de la consulta.
 */

type Pred = (t: TaskInfo) => boolean

export type TaskSortField =
  | 'status'
  | 'due'
  | 'scheduled'
  | 'start'
  | 'done'
  | 'created'
  | 'cancelled'
  | 'happens'
  | 'priority'
  | 'urgency'
  | 'description'
  | 'path'
  | 'filename'
  | 'tag'
  | 'recurring'

export type TaskGroupField =
  | 'due'
  | 'scheduled'
  | 'start'
  | 'happens'
  | 'done'
  | 'created'
  | 'cancelled'
  | 'path'
  | 'folder'
  | 'filename'
  | 'root'
  | 'priority'
  | 'status'
  | 'recurring'
  | 'tags'

export interface TasksQuery {
  filters: Pred[]
  sorts: { field: TaskSortField; reverse: boolean }[]
  groups: { field: TaskGroupField; reverse: boolean }[]
  limit: number | null
  hide: Set<string>
  shortMode: boolean
  errors: string[]
}

const PRIORITY_RANK: Record<string, number> = { highest: 0, high: 1, medium: 2, none: 3, low: 4, lowest: 5 }
const rank = (t: TaskInfo) => PRIORITY_RANK[t.priority ?? 'none'] ?? 3

type DateField = 'due' | 'scheduled' | 'start' | 'done' | 'created' | 'cancelled' | 'happens'

function dateOf(t: TaskInfo, field: DateField): string | null {
  switch (field) {
    case 'due':
      return t.due
    case 'scheduled':
      return t.scheduled
    case 'start':
      return t.start
    case 'done':
      return t.done_date
    case 'created':
      return t.created
    case 'cancelled':
      return t.cancelled_date
    case 'happens':
      return [t.due, t.scheduled, t.start].filter((d): d is string => !!d).sort()[0] ?? null
  }
}

const statusType = (t: TaskInfo) =>
  t.done ? 'DONE' : t.status === '-' ? 'CANCELLED' : t.status === '/' ? 'IN_PROGRESS' : t.status === ' ' ? 'TODO' : 'TODO'
const isOpen = (t: TaskInfo) => statusType(t) === 'TODO' || statusType(t) === 'IN_PROGRESS'
const tagsOf = (t: TaskInfo) => [...t.raw.matchAll(/(?:^|\s)#([\p{L}\p{N}_/-]+)/gu)].map((m) => `#${m[1]}`)

const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, ten: 10 }

/** Expresión de fecha de Tasks → rango [desde, hasta] (ISO, inclusivo). */
export function dateRange(text: string, today: Date): [string, string] | null {
  const s = text.trim().toLowerCase()
  const day = startOfDay(today)
  const one = (d: Date): [string, string] => [isoDate(d), isoDate(d)]
  const iso = /^(\d{4}-\d{2}-\d{2})(?:\s+(\d{4}-\d{2}-\d{2}))?$/.exec(s)
  if (iso) return [iso[1], iso[2] ?? iso[1]]
  if (s === 'today') return one(day)
  if (s === 'tomorrow') return one(addDays(day, 1))
  if (s === 'yesterday') return one(addDays(day, -1))
  const rel = /^(?:in\s+)?(\d+|an?|one|two|three|four|five|six|seven|ten)\s+(day|week|month|year)s?(\s+ago)?$/.exec(s)
  if (rel) {
    const n = (Number(rel[1]) || NUMBERS[rel[1]] || 1) * (rel[3] ? -1 : 1)
    const d = rel[2] === 'day' ? addDays(day, n) : rel[2] === 'week' ? addDays(day, 7 * n) : addMonths(day, rel[2] === 'month' ? n : 12 * n)
    return one(d)
  }
  const period = /^(last|this|next)\s+(week|month|quarter|year)$/.exec(s)
  if (period) {
    const shift = period[1] === 'last' ? -1 : period[1] === 'next' ? 1 : 0
    if (period[2] === 'week') {
      const monday = addDays(day, -((day.getDay() + 6) % 7) + 7 * shift)
      return [isoDate(monday), isoDate(addDays(monday, 6))]
    }
    if (period[2] === 'month') {
      const first = new Date(day.getFullYear(), day.getMonth() + shift, 1)
      return [isoDate(first), isoDate(new Date(first.getFullYear(), first.getMonth() + 1, 0))]
    }
    if (period[2] === 'quarter') {
      const q = Math.floor(day.getMonth() / 3) + shift
      const first = new Date(day.getFullYear(), q * 3, 1)
      return [isoDate(first), isoDate(new Date(first.getFullYear(), first.getMonth() + 3, 0))]
    }
    const y = day.getFullYear() + shift
    return [`${y}-01-01`, `${y}-12-31`]
  }
  return null
}

const DATE_FIELD = /^(due|scheduled|start|starts|done|created|cancelled|happens)\s+(on or before|on or after|before|after|on|in)?\s*(.+)$/

function textFilter(field: string, op: string, value: string): Pred | null {
  const get = (t: TaskInfo): string[] => {
    switch (field) {
      case 'description':
        return [t.text]
      case 'path':
        return [t.path.replace(/\.md$/i, '')]
      case 'filename':
        return [baseName(t.path)]
      case 'folder':
        return [`${dirOf(t.path)}/`]
      case 'root':
        return [`${t.path.split('/')[0]}/`]
      case 'tag':
      case 'tags':
        return tagsOf(t)
      case 'recurrence':
        return [t.recurrence ?? '']
      case 'status.name':
        return [statusType(t).toLowerCase()]
    }
    return []
  }
  if (op.startsWith('regex')) {
    const m = /^\/(.*)\/([a-z]*)$/.exec(value.trim())
    let re: RegExp
    try {
      re = m ? new RegExp(m[1], m[2]) : new RegExp(value.trim())
    } catch {
      return null
    }
    const neg = op.includes('not')
    return (t) => get(t).some((s) => re.test(s)) !== neg
  }
  const neg = /not/.test(op)
  const needle = value.trim().toLowerCase()
  const tagMode = field === 'tag' || field === 'tags'
  const want = tagMode ? needle.replace(/^#/, '') : needle
  return (t) => {
    const hit = get(t).some((s) => {
      const hay = s.toLowerCase()
      return tagMode ? hay.replace(/^#/, '').includes(want) : hay.includes(want)
    })
    return hit !== neg
  }
}

/** Una instrucción de filtro (sin AND/OR) → predicado, o null si no se entiende. */
function simpleFilter(line: string, today: Date): Pred | null {
  const s = line.trim().replace(/\s+/g, ' ').toLowerCase()
  if (s === 'done') return (t) => t.done
  if (s === 'not done') return isOpen
  if (s === 'is recurring') return (t) => !!t.recurrence
  if (s === 'is not recurring') return (t) => !t.recurrence
  if (s === 'exclude sub-items') return () => true
  const has = /^(no|has) (due|scheduled|start|done|created|cancelled|happens) date$/.exec(s)
  if (has) {
    const field = has[2] as DateField
    return has[1] === 'no' ? (t) => !dateOf(t, field) : (t) => !!dateOf(t, field)
  }
  const st = /^status\.type (is|is not) (todo|done|in_progress|cancelled|non_task)$/.exec(s)
  if (st) return (t) => (statusType(t) === st[2].toUpperCase()) === (st[1] === 'is')
  const pr = /^priority is (above |below |not )?(highest|high|medium|none|low|lowest)$/.exec(s)
  if (pr) {
    const r = PRIORITY_RANK[pr[2]]
    const mod = pr[1]?.trim()
    if (mod === 'above') return (t) => rank(t) < r
    if (mod === 'below') return (t) => rank(t) > r
    if (mod === 'not') return (t) => rank(t) !== r
    return (t) => rank(t) === r
  }
  const tx = /^(description|path|filename|folder|root|tags?|recurrence|status\.name) (includes|include|does not include|do not include|regex matches|regex does not match) (.+)$/.exec(s)
  if (tx) {
    // el valor conserva mayúsculas para las expresiones regulares
    const value = line.trim().replace(/\s+/g, ' ').slice(s.length - tx[3].length)
    return textFilter(tx[1], tx[2], value)
  }
  const df = DATE_FIELD.exec(s)
  if (df) {
    const field = (df[1] === 'starts' ? 'start' : df[1]) as DateField
    const range = dateRange(df[3], today)
    if (!range) return null
    const [from, to] = range
    const op = df[2] ?? 'on'
    return (t) => {
      const d = dateOf(t, field)
      if (!d) return false
      switch (op) {
        case 'before':
          return d < from
        case 'after':
          return d > to
        case 'on or before':
          return d <= to
        case 'on or after':
          return d >= from
        default:
          return d >= from && d <= to
      }
    }
  }
  return null
}

/** Divide por un operador booleano a nivel 0 de paréntesis. */
function splitTop(s: string, op: string): string[] | null {
  const parts: string[] = []
  let depth = 0
  let last = 0
  const re = new RegExp(`\\s${op}\\s`, 'gi')
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '(') depth++
    else if (s[i] === ')') depth--
    else if (depth === 0) {
      re.lastIndex = i
      const m = re.exec(s)
      if (m && m.index === i) {
        parts.push(s.slice(last, i))
        last = i + m[0].length
        i = last - 1
      }
    }
  }
  if (parts.length === 0) return null
  parts.push(s.slice(last))
  return parts
}

function boolFilter(line: string, today: Date): Pred | null {
  const s = line.trim()
  for (const op of ['OR', 'XOR', 'AND']) {
    const parts = splitTop(s, op)
    if (!parts) continue
    const preds = parts.map((p) => boolFilter(p, today))
    if (preds.some((p) => p === null)) return null
    const ps = preds as Pred[]
    if (op === 'OR') return (t) => ps.some((p) => p(t))
    if (op === 'AND') return (t) => ps.every((p) => p(t))
    return (t) => ps.filter((p) => p(t)).length % 2 === 1
  }
  const not = /^NOT\s*(\(.*\))$/i.exec(s)
  if (not) {
    const inner = boolFilter(not[1], today)
    return inner ? (t) => !inner(t) : null
  }
  if (s.startsWith('(') && s.endsWith(')')) return boolFilter(s.slice(1, -1), today)
  if (s.startsWith('"') && s.endsWith('"')) return boolFilter(s.slice(1, -1), today)
  return simpleFilter(s, today)
}

const SORTS = ['status', 'due', 'scheduled', 'start', 'done', 'created', 'cancelled', 'happens', 'priority', 'urgency', 'description', 'path', 'filename', 'tag', 'recurring']
const GROUPS = ['due', 'scheduled', 'start', 'happens', 'done', 'created', 'cancelled', 'path', 'folder', 'filename', 'root', 'priority', 'status', 'recurring', 'tags']

export function parseTasksQuery(src: string, today: Date): TasksQuery {
  const q: TasksQuery = { filters: [], sorts: [], groups: [], limit: null, hide: new Set(), shortMode: false, errors: [] }
  for (const raw of src.split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const lower = line.toLowerCase().replace(/\s+/g, ' ')
    const sort = /^sort by (\S+)( reverse)?$/.exec(lower)
    if (sort) {
      const field = sort[1] === 'status.type' ? 'status' : sort[1]
      if (SORTS.includes(field)) q.sorts.push({ field: field as TaskSortField, reverse: !!sort[2] })
      else q.errors.push(line)
      continue
    }
    const group = /^group by (\S+)( reverse)?$/.exec(lower)
    if (group) {
      const field = group[1] === 'status.type' || group[1] === 'status.name' ? 'status' : group[1]
      if (GROUPS.includes(field)) q.groups.push({ field: field as TaskGroupField, reverse: !!group[2] })
      else q.errors.push(line)
      continue
    }
    const limit = /^limit (?:to )?(\d+)(?: tasks?)?$/.exec(lower)
    if (limit) {
      q.limit = Number(limit[1])
      continue
    }
    if (/^limit groups/.test(lower)) continue
    const hide = /^(hide|show) (.+)$/.exec(lower)
    if (hide) {
      if (hide[1] === 'hide') q.hide.add(hide[2])
      else q.hide.delete(hide[2])
      continue
    }
    if (lower === 'short mode') {
      q.shortMode = true
      continue
    }
    if (['full mode', 'explain', 'ignore global query'].includes(lower)) continue
    const pred = boolFilter(line, today)
    if (pred) q.filters.push(pred)
    else q.errors.push(line)
  }
  return q
}

function sortValue(t: TaskInfo, field: TaskSortField): string | number {
  switch (field) {
    case 'status':
      return isOpen(t) ? 0 : 1
    case 'priority':
      return rank(t)
    case 'urgency':
      // aproximación del orden por defecto de Tasks: vencidas y prioritarias primero
      return (dateOf(t, 'due') ?? '9999-99-99') + String(rank(t))
    case 'description':
      return t.text.toLowerCase()
    case 'path':
      return `${t.path}\u0000${String(t.line).padStart(6, '0')}`
    case 'filename':
      return baseName(t.path).toLowerCase()
    case 'tag':
      return tagsOf(t)[0]?.toLowerCase() ?? '￿'
    case 'recurring':
      return t.recurrence ? 0 : 1
    default:
      return dateOf(t, field) ?? '9999-99-99'
  }
}

/** Título de un grupo (`null` = sin valor; la interfaz lo traduce). */
function groupKey(t: TaskInfo, field: TaskGroupField): string[] {
  switch (field) {
    case 'path':
      return [t.path.replace(/\.md$/i, '')]
    case 'folder':
      return [`${dirOf(t.path)}/`]
    case 'filename':
      return [baseName(t.path).replace(/\.md$/i, '')]
    case 'root':
      return [`${t.path.split('/')[0]}/`]
    case 'priority':
      return [t.priority ?? 'none']
    case 'status':
      return [statusType(t)]
    case 'recurring':
      return [t.recurrence ? 'recurring' : 'not recurring']
    case 'tags': {
      const tags = tagsOf(t)
      return tags.length ? tags : ['']
    }
    default:
      return [dateOf(t, field) ?? '']
  }
}

export interface TaskGroup {
  /** Títulos anidados (uno por `group by`); '' = sin valor */
  titles: string[]
  tasks: TaskInfo[]
}

export function runTasksQuery(q: TasksQuery, tasks: readonly TaskInfo[]): { groups: TaskGroup[]; total: number } {
  let list = tasks.filter((t) => q.filters.every((f) => f(t)))
  const sorts = q.sorts.length
    ? q.sorts
    : [
        { field: 'status' as const, reverse: false },
        { field: 'urgency' as const, reverse: false },
        { field: 'path' as const, reverse: false },
      ]
  list = [...list].sort((a, b) => {
    for (const s of sorts) {
      const x = sortValue(a, s.field)
      const y = sortValue(b, s.field)
      if (x !== y) return (x < y ? -1 : 1) * (s.reverse ? -1 : 1)
    }
    return 0
  })
  const total = list.length
  if (q.limit !== null) list = list.slice(0, q.limit)
  if (q.groups.length === 0) return { groups: [{ titles: [], tasks: list }], total }

  const groups: TaskGroup[] = []
  for (const t of list) {
    let keys: string[][] = [[]]
    for (const g of q.groups) keys = keys.flatMap((k) => groupKey(t, g.field).map((v) => [...k, v]))
    for (const titles of keys) {
      const hit = groups.find((g) => g.titles.join('\u0000') === titles.join('\u0000'))
      if (hit) hit.tasks.push(t)
      else groups.push({ titles, tasks: [t] })
    }
  }
  groups.sort((a, b) => {
    for (let i = 0; i < q.groups.length; i++) {
      const x = a.titles[i]
      const y = b.titles[i]
      if (x === y) continue
      // los grupos "sin valor" van al final
      const c = x === '' ? 1 : y === '' ? -1 : x.localeCompare(y, undefined, { numeric: true })
      return q.groups[i].reverse ? -c : c
    }
    return 0
  })
  return { groups, total }
}
