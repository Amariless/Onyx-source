import type { DateLang } from '../dates'
import type { NoteRecord } from '../generated/NoteRecord'
import type { TaskInfo } from '../generated/TaskInfo'
import { baseName, dirOf, noteName, resolveWiki, wikiFile } from '../paths'
import { childScope, objField, type Dialect, type EvalCtx, type Scope } from './expr'
import { DateV, fromInline, fromJson, Lazy, Link, parseDate, type Obj, type Value } from './values'

/**
 * El vault visto por las consultas: una fila por archivo con sus propiedades
 * (frontmatter + campos en línea de Dataview) y el objeto `file` (nombre,
 * carpeta, fechas, etiquetas, enlaces…). Se construye una vez por consulta a
 * partir de lo que devuelve el índice; los campos se calculan bajo demanda.
 */

export interface DatasetOptions {
  lang: DateLang
  now?: Date
}

export class Dataset {
  readonly rows: Row[]
  readonly byPath = new Map<string, Row>()
  readonly files: string[]
  readonly now: Date
  readonly lang: DateLang
  private inlinks: Map<string, string[]> | null = null
  private tasksBy: Map<string, TaskInfo[]> | null = null

  constructor(
    records: readonly NoteRecord[],
    readonly tasks: readonly TaskInfo[],
    opts: DatasetOptions,
  ) {
    this.now = opts.now ?? new Date()
    this.lang = opts.lang
    this.files = records.map((r) => r.path)
    this.rows = records.map((r) => new Row(r, this))
    for (const row of this.rows) this.byPath.set(row.path, row)
  }

  /** Notas que enlazan a `path`. */
  backlinks(path: string): string[] {
    if (!this.inlinks) {
      this.inlinks = new Map()
      for (const row of this.rows) {
        for (const l of row.rec.links) {
          if (!l.path || l.path === row.path) continue
          const list = this.inlinks.get(l.path) ?? []
          if (!list.includes(row.path)) list.push(row.path)
          this.inlinks.set(l.path, list)
        }
      }
    }
    return this.inlinks.get(path) ?? []
  }

  tasksOf(path: string): TaskInfo[] {
    if (!this.tasksBy) {
      this.tasksBy = new Map()
      for (const t of this.tasks) this.tasksBy.set(t.path, [...(this.tasksBy.get(t.path) ?? []), t])
    }
    return this.tasksBy.get(path) ?? []
  }

  resolve(target: string, from: string): string | null {
    const clean = wikiFile(target).trim()
    if (!clean) return from || null
    return resolveWiki(from, clean, this.files)
  }

  ctx(dialect: Dialect, from: string): EvalCtx {
    return {
      dialect,
      now: this.now,
      lang: this.lang,
      from,
      resolve: (t, f) => this.resolve(t, f),
      page: (p) => this.byPath.get(p)?.page(dialect) ?? null,
      file: (p) => this.byPath.get(p)?.file(dialect) ?? null,
    }
  }

  /** Ámbito base de una consulta: `this` es la nota donde vive. */
  scope(dialect: Dialect, from: string): Scope {
    const ctx = this.ctx(dialect, from)
    const self = this.byPath.get(from)?.page(dialect) ?? null
    return { ctx, get: (name) => (name === 'this' ? self : undefined) }
  }
}

export class Row {
  private propsCache: Obj | null = null
  private files = new Map<Dialect, FileObj>()
  private pages = new Map<Dialect, PageObj>()

  constructor(
    readonly rec: NoteRecord,
    readonly data: Dataset,
  ) {}

  get path(): string {
    return this.rec.path
  }

  get isNote(): boolean {
    return /\.md$/i.test(this.rec.path)
  }

  /** Propiedades: frontmatter y campos en línea (las repetidas forman lista). */
  props(): Obj {
    if (this.propsCache) return this.propsCache
    const link = (t: string) => this.data.resolve(t, this.path)
    const out: Obj = {}
    for (const [k, v] of Object.entries(this.rec.frontmatter ?? {})) out[k] = fromJson(v, link)
    for (const f of this.rec.fields) {
      const value = fromInline(f.value, link)
      const key = Object.keys(out).find((k) => k.toLowerCase() === f.key.toLowerCase()) ?? f.key
      if (key in out) {
        const prev = out[key]
        out[key] = Array.isArray(prev) ? [...prev, value] : [prev, value]
      } else out[key] = value
    }
    this.propsCache = out
    return out
  }

  prop(name: string): Value | undefined {
    return objField(this.props(), name)
  }

  file(dialect: Dialect): FileObj {
    let f = this.files.get(dialect)
    if (!f) this.files.set(dialect, (f = new FileObj(this, dialect)))
    return f
  }

  page(dialect: Dialect): PageObj {
    let p = this.pages.get(dialect)
    if (!p) this.pages.set(dialect, (p = new PageObj(this, dialect)))
    return p
  }

  link(display: string | null = null): Link {
    return new Link(this.path.replace(/\.md$/i, ''), this.path, display)
  }

  /** Ámbito para evaluar expresiones sobre esta fila. */
  scope(base: Scope, extra?: Obj): Scope {
    const dialect = base.ctx.dialect
    const page = this.page(dialect)
    const s: Scope = {
      ctx: base.ctx,
      get: (name) => {
        if (name === 'file') return this.file(dialect)
        if (name === 'this') return base.get('this')
        if (name === 'note') return page
        const own = this.prop(name)
        if (own !== undefined) return own
        return base.get(name)
      },
    }
    return extra ? childScope(s, extra) : s
  }
}

const tagList = (row: Row, expand: boolean): string[] => {
  const out: string[] = []
  for (const t of row.rec.tags) {
    const parts = t.split('/')
    const forms = expand ? parts.map((_, i) => parts.slice(0, i + 1).join('/')) : [t]
    for (const f of forms) if (!out.includes(`#${f}`)) out.push(`#${f}`)
  }
  return out
}

/** El objeto `file` de una fila (`file.name`, `file.hasTag("x")`…). */
export class FileObj extends Lazy {
  constructor(
    readonly row: Row,
    readonly dialect: Dialect,
  ) {
    super()
  }

  keys(): string[] {
    return ['name', 'basename', 'path', 'folder', 'ext', 'size', 'ctime', 'mtime', 'tags', 'links']
  }

  field(name: string): Value | undefined {
    const r = this.row.rec
    const data = this.row.data
    switch (name) {
      case 'name':
        return this.dialect === 'dql' ? noteName(r.path) : baseName(r.path)
      case 'basename':
        return baseName(r.path).replace(/\.[^.]+$/, '')
      case 'path':
        return r.path
      case 'folder':
        return dirOf(r.path)
      case 'ext':
        return /\.([^./]+)$/.exec(r.path)?.[1] ?? ''
      case 'size':
        return r.size
      case 'ctime':
        return new DateV(r.ctime, true)
      case 'mtime':
        return new DateV(r.mtime, true)
      case 'cday':
        return dayOf(r.ctime)
      case 'mday':
        return dayOf(r.mtime)
      case 'day': {
        const m = /(\d{4}-\d{2}-\d{2})/.exec(baseName(r.path))
        return m ? parseDate(m[1]) : null
      }
      case 'tags':
        return tagList(this.row, this.dialect === 'dql')
      case 'etags':
        return tagList(this.row, false)
      case 'links':
        return r.links.filter((l) => !l.embed).map((l) => new Link(l.target, l.path))
      case 'embeds':
        return r.links.filter((l) => l.embed).map((l) => new Link(l.target, l.path, null, true))
      case 'outlinks':
        return r.links.map((l) => new Link(l.target, l.path, null, l.embed))
      case 'backlinks':
      case 'inlinks':
        return data.backlinks(r.path).map((p) => data.byPath.get(p)!.link())
      case 'link':
        return this.row.link()
      case 'properties':
      case 'frontmatter': {
        const link = (t: string) => data.resolve(t, r.path)
        return fromJson(r.frontmatter ?? {}, link)
      }
      case 'aliases': {
        const a = this.row.prop('aliases')
        return Array.isArray(a) ? a : a ? [a] : []
      }
      case 'tasks':
        return data.tasksOf(r.path).map((t) => new TaskObj(t, this.row, this.dialect))
      case 'starred':
        return false
    }
    return undefined
  }

  method(name: string, args: Value[]): Value | undefined {
    const r = this.row.rec
    switch (name) {
      case 'asLink':
        return this.row.link(args[0] === undefined || args[0] === null ? null : String(args[0]))
      case 'hasProperty':
        return args.length > 0 && this.row.prop(String(args[0])) !== undefined
      case 'hasTag': {
        const mine = r.tags.map((t) => t.toLowerCase())
        return args.some((a) => {
          const want = String(a).replace(/^#/, '').toLowerCase()
          return mine.some((t) => t === want || t.startsWith(`${want}/`))
        })
      }
      case 'inFolder': {
        const folder = String(args[0] ?? '').replace(/^\/+|\/+$/g, '').toLowerCase()
        const own = dirOf(r.path).toLowerCase()
        return folder === '' || own === folder || own.startsWith(`${folder}/`)
      }
      case 'hasLink': {
        const other = args[0]
        const target =
          other instanceof Link
            ? other.path
            : other instanceof FileObj || other instanceof PageObj
              ? other.row.path
              : typeof other === 'string'
                ? this.row.data.resolve(other, r.path)
                : null
        return !!target && r.links.some((l) => l.path === target)
      }
    }
    return undefined
  }
}

const dayOf = (ms: number) => {
  const d = new Date(ms)
  return new DateV(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(), false)
}

/** Una página: sus propiedades más `file` (`this.status`, `[[Nota]].estado`…). */
export class PageObj extends Lazy {
  constructor(
    readonly row: Row,
    readonly dialect: Dialect,
  ) {
    super()
  }
  keys(): string[] {
    return ['file', ...Object.keys(this.row.props())]
  }
  field(name: string): Value | undefined {
    if (name === 'file') return this.row.file(this.dialect)
    return this.row.prop(name)
  }
}

/** Una tarea como valor de Dataview (`text`, `completed`, `due`…), con la página detrás. */
export class TaskObj extends Lazy {
  constructor(
    readonly task: TaskInfo,
    readonly row: Row,
    readonly dialect: Dialect,
  ) {
    super()
  }
  keys(): string[] {
    return ['text', 'status', 'completed', 'checked', 'due', 'scheduled', 'start', 'created', 'completion', 'priority', 'line', 'path']
  }
  field(name: string): Value | undefined {
    const t = this.task
    const date = (s: string | null) => (s ? parseDate(s) : null)
    switch (name) {
      case 'text':
        return t.text
      case 'status':
        return t.status
      case 'completed':
      case 'fullyCompleted':
        return t.done
      case 'checked':
        return t.status !== ' '
      case 'due':
        return date(t.due)
      case 'scheduled':
        return date(t.scheduled)
      case 'start':
        return date(t.start)
      case 'created':
        return date(t.created)
      case 'completion':
        return date(t.done_date)
      case 'cancelled':
        return date(t.cancelled_date)
      case 'priority':
        return t.priority
      case 'recurrence':
        return t.recurrence
      case 'line':
        return t.line
      case 'path':
        return t.path
      case 'link':
        return this.row.link()
      case 'tags':
        return [...t.raw.matchAll(/(?:^|\s)(#[\p{L}\p{N}_/-]+)/gu)].map((m) => m[1])
      case 'file':
        return this.row.file(this.dialect)
    }
    return this.row.prop(name)
  }
}
