import { addDays, formatDate, type DateLang } from './dates'

/**
 * Plantillas: variables del plugin Templates de Obsidian (`{{title}}`,
 * `{{date}}`, `{{time}}`, `{{date:FORMATO}}`) y las funciones más usadas de
 * Templater (`<% tp.date.now("YYYY-MM-DD", 1) %>`, `<% tp.file.title %>`,
 * `<% tp.file.cursor() %>`…). No se ejecuta JavaScript: lo que no se
 * reconoce (incluidos los bloques `<%* … %>`) se deja tal cual.
 */

export interface TemplateContext {
  /** Título de la nota destino */
  title: string
  /** Ruta de la nota destino (relativa al vault) */
  path: string
  now: Date
  lang: DateLang
  dateFormat?: string
  timeFormat?: string
}

export interface ExpandedTemplate {
  text: string
  /** Posición (en `text`) de `tp.file.cursor()`, si la había */
  cursor: number | null
}

const CORE = /\{\{\s*(title|date|time)\s*(?::([^}]*))?\}\}/gi
const TEMPLATER = /<%([-_]?)(?!\*)([\s\S]*?)([-_]?)%>/g

export function expandTemplate(template: string, ctx: TemplateContext): ExpandedTemplate {
  const dateFmt = ctx.dateFormat || 'YYYY-MM-DD'
  const timeFmt = ctx.timeFormat || 'HH:mm'
  let text = template.replace(CORE, (whole, name: string, fmt: string | undefined) => {
    switch (name.toLowerCase()) {
      case 'title':
        return ctx.title
      case 'date':
        return formatDate(ctx.now, fmt?.trim() || dateFmt, ctx.lang)
      case 'time':
        return formatDate(ctx.now, fmt?.trim() || timeFmt, ctx.lang)
      default:
        return whole
    }
  })

  const CURSOR = '\u0000onyx-cursor\u0000'
  text = text.replace(TEMPLATER, (whole, _open: string, expr: string) => {
    const value = evalTp(expr.trim(), ctx, dateFmt)
    if (value === CURSOR_TOKEN) return CURSOR
    return value ?? whole
  })
  const at = text.indexOf(CURSOR)
  return { text: text.split(CURSOR).join(''), cursor: at === -1 ? null : at }
}

const CURSOR_TOKEN = Symbol('cursor')

type Arg = string | number | boolean | undefined

/** Evalúa una expresión `tp.*` conocida; `null` si no se reconoce. */
function evalTp(expr: string, ctx: TemplateContext, dateFmt: string): string | typeof CURSOR_TOKEN | null {
  const call = /^tp\.(\w+)\.(\w+)\s*(?:\(([\s\S]*)\))?$/.exec(expr)
  if (!call) return null
  const [, mod, fn, rawArgs] = call
  const args = rawArgs === undefined ? [] : parseArgs(rawArgs)
  if (!args) return null
  const fmt = (i: number, fallback: string) => (typeof args[i] === 'string' ? (args[i] as string) : fallback)
  if (mod === 'file') {
    switch (fn) {
      case 'title':
        return ctx.title
      case 'cursor':
        return CURSOR_TOKEN
      case 'creation_date':
      case 'last_modified_date':
        return formatDate(ctx.now, fmt(0, 'YYYY-MM-DD HH:mm'), ctx.lang)
      case 'folder': {
        const dir = ctx.path.includes('/') ? ctx.path.slice(0, ctx.path.lastIndexOf('/')) : ''
        return args[0] === true ? dir : dir.split('/').pop() ?? ''
      }
      case 'path':
        return ctx.path
      default:
        return null
    }
  }
  if (mod === 'date') {
    switch (fn) {
      case 'now': {
        const offset = offsetDays(args[1])
        if (offset === null) return null
        return formatDate(addDays(ctx.now, offset), fmt(0, dateFmt), ctx.lang)
      }
      case 'tomorrow':
        return formatDate(addDays(ctx.now, 1), fmt(0, dateFmt), ctx.lang)
      case 'yesterday':
        return formatDate(addDays(ctx.now, -1), fmt(0, dateFmt), ctx.lang)
      case 'weekday': {
        // weekday(formato, n): n = 0 lunes de esta semana, 7 el siguiente…
        if (typeof args[1] !== 'number') return null
        const monday = addDays(ctx.now, -((ctx.now.getDay() + 6) % 7))
        return formatDate(addDays(monday, args[1]), fmt(0, dateFmt), ctx.lang)
      }
      default:
        return null
    }
  }
  return null
}

/** Desplazamiento en días: número o duración ISO 8601 (`P1D`, `P-1W`, `P1M`). */
function offsetDays(arg: Arg): number | null {
  if (arg === undefined) return 0
  if (typeof arg === 'number') return arg
  if (typeof arg !== 'string') return null
  const m = /^P(-?\d+)([DWMY])$/i.exec(arg.trim())
  if (!m) return null
  const n = Number(m[1])
  return { D: n, W: n * 7, M: n * 30, Y: n * 365 }[m[2].toUpperCase() as 'D' | 'W' | 'M' | 'Y']
}

/** Argumentos literales: cadenas, números y booleanos. `null` si hay otra cosa. */
function parseArgs(raw: string): Arg[] | null {
  const out: Arg[] = []
  const re = /\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|(-?\d+(?:\.\d+)?)|(true|false))\s*(,|$)/gy
  if (!raw.trim()) return out
  let m: RegExpExecArray | null
  let last = 0
  while (last < raw.length && (m = re.exec(raw))) {
    if (m[1] !== undefined) out.push(m[1].replace(/\\(.)/g, '$1'))
    else if (m[2] !== undefined) out.push(m[2].replace(/\\(.)/g, '$1'))
    else if (m[3] !== undefined) out.push(Number(m[3]))
    else out.push(m[4] === 'true')
    last = re.lastIndex
    if (m[5] === '') break
  }
  return last >= raw.length ? out : null
}
