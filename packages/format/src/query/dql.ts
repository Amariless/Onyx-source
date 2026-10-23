import type { TaskInfo } from '../generated/TaskInfo'
import { evaluate, Parser, QueryError, tokenize, type Ast, type Scope } from './expr'
import { TaskObj, type Dataset, type Row } from './records'
import { compare, displayValue, equals, truthy, type Obj, type Value } from './values'

/**
 * Consultas de Dataview (` ```dataview `), sin DataviewJS:
 *
 * ```
 * TABLE autor, estado AS "Estado", file.mtime AS "Editado"
 * FROM #libro AND "Lecturas"
 * WHERE estado != "leído"
 * SORT file.mtime DESC
 * LIMIT 10
 * ```
 *
 * Tipos: TABLE [WITHOUT ID], LIST [WITHOUT ID] [expr], TASK. Cláusulas (en
 * cualquier orden y repetibles, como en Dataview): FROM, WHERE, SORT,
 * GROUP BY, FLATTEN, LIMIT.
 */

export type DqlSource =
  | { k: 'all' }
  | { k: 'tag'; tag: string }
  | { k: 'folder'; path: string }
  | { k: 'link'; target: string; outgoing: boolean }
  | { k: 'and' | 'or'; a: DqlSource; b: DqlSource }
  | { k: 'not'; x: DqlSource }

export type DqlOp =
  | { k: 'where'; ast: Ast }
  | { k: 'sort'; keys: { ast: Ast; desc: boolean }[] }
  | { k: 'group'; ast: Ast; name: string | null }
  | { k: 'flatten'; ast: Ast; name: string }
  | { k: 'limit'; n: number }

export interface DqlQuery {
  type: 'table' | 'list' | 'task' | 'calendar'
  withoutId: boolean
  fields: { ast: Ast; name: string }[]
  from: DqlSource
  ops: DqlOp[]
}

const CLAUSES = ['from', 'where', 'sort', 'group', 'flatten', 'limit']

export function parseDql(src: string): DqlQuery {
  const p = new Parser(tokenize(src, 'dql'), 'dql')
  const head = p.next()
  const type = head.t === 'id' ? head.v.toLowerCase() : ''
  if (!['table', 'list', 'task', 'calendar'].includes(type)) {
    throw new QueryError('la consulta debe empezar por TABLE, LIST o TASK')
  }
  const q: DqlQuery = { type: type as DqlQuery['type'], withoutId: false, fields: [], from: { k: 'all' }, ops: [] }
  if (p.isWord('without') && p.isWord('id', 1)) {
    p.i += 2
    q.withoutId = true
  }
  const atClause = () => p.peek().t === 'eof' || (p.peek().t === 'id' && CLAUSES.includes(p.peek().v.toLowerCase()))
  /** Texto original de la expresión (nombre de columna por defecto). */
  const exprWithText = (): { ast: Ast; text: string } => {
    const start = p.peek().pos
    const ast = p.expr()
    return { ast, text: src.slice(start, p.peek().pos).trim() }
  }
  const alias = (): string | null => {
    if (!p.isWord('as')) return null
    p.i++
    const t = p.next()
    if (t.t !== 'str' && t.t !== 'id') p.fail('se esperaba un nombre tras AS')
    return t.v
  }

  if (q.type === 'table') {
    while (!atClause()) {
      const { ast, text } = exprWithText()
      q.fields.push({ ast, name: alias() ?? text })
      if (!p.eatOp(',')) break
    }
  } else if ((q.type === 'list' || q.type === 'calendar') && !atClause()) {
    const { ast, text } = exprWithText()
    q.fields.push({ ast, name: text })
  }

  while (p.peek().t !== 'eof') {
    const word = p.next()
    const kw = word.t === 'id' ? word.v.toLowerCase() : ''
    switch (kw) {
      case 'from':
        q.from = parseSource(p)
        break
      case 'where':
        q.ops.push({ k: 'where', ast: p.expr() })
        break
      case 'sort': {
        const keys: { ast: Ast; desc: boolean }[] = []
        do {
          const ast = p.expr()
          let desc = false
          if (p.peek().t === 'id' && /^(asc|ascending|desc|descending)$/i.test(p.peek().v)) {
            desc = p.next().v.toLowerCase().startsWith('desc')
          }
          keys.push({ ast, desc })
        } while (p.eatOp(','))
        q.ops.push({ k: 'sort', keys })
        break
      }
      case 'group': {
        if (!p.isWord('by')) p.fail('se esperaba GROUP BY')
        p.i++
        const { ast } = exprWithText()
        q.ops.push({ k: 'group', ast, name: alias() })
        break
      }
      case 'flatten': {
        const { ast, text } = exprWithText()
        q.ops.push({ k: 'flatten', ast, name: alias() ?? text })
        break
      }
      case 'limit': {
        const n = p.next()
        if (n.t !== 'num') p.fail('LIMIT necesita un número')
        q.ops.push({ k: 'limit', n: Number(n.v) })
        break
      }
      default:
        p.i--
        p.fail('cláusula desconocida')
    }
  }
  return q
}

function parseSource(p: Parser): DqlSource {
  const or = (): DqlSource => {
    let a = and()
    while (p.isWord('or')) {
      p.i++
      a = { k: 'or', a, b: and() }
    }
    return a
  }
  const and = (): DqlSource => {
    let a = not()
    while (p.isWord('and')) {
      p.i++
      a = { k: 'and', a, b: not() }
    }
    return a
  }
  const not = (): DqlSource => {
    if (p.eatOp('-') || p.eatOp('!')) return { k: 'not', x: not() }
    return atom()
  }
  const atom = (): DqlSource => {
    const t = p.next()
    if (t.t === 'tag') return { k: 'tag', tag: t.v.slice(1) }
    if (t.t === 'str') return { k: 'folder', path: t.v }
    if (t.t === 'link') return { k: 'link', target: t.v.split('|')[0].trim(), outgoing: false }
    if (t.t === 'id' && t.v.toLowerCase() === 'outgoing') {
      p.expectOp('(')
      const l = p.next()
      if (l.t !== 'link') p.fail('outgoing() necesita un [[enlace]]')
      p.expectOp(')')
      return { k: 'link', target: l.v.split('|')[0].trim(), outgoing: true }
    }
    if (t.t === 'op' && t.v === '(') {
      const inner = or()
      p.expectOp(')')
      return inner
    }
    p.i--
    p.fail('origen inválido en FROM')
  }
  return or()
}

/** ¿La fila (nota) cumple el origen de FROM? */
function inSource(src: DqlSource, row: Row, data: Dataset, from: string): boolean {
  switch (src.k) {
    case 'all':
      return true
    case 'tag': {
      const want = src.tag.toLowerCase()
      return row.rec.tags.some((t) => t.toLowerCase() === want || t.toLowerCase().startsWith(`${want}/`))
    }
    case 'folder': {
      const path = src.path.replace(/^\/+|\/+$/g, '')
      if (path === '') return true
      const lower = row.path.toLowerCase()
      const want = path.toLowerCase()
      return lower.startsWith(`${want}/`) || lower === want || lower === `${want}.md`
    }
    case 'link': {
      const target = src.target === '#' || src.target === '' ? from : data.resolve(src.target, from)
      if (!target) return false
      if (src.outgoing) return (data.byPath.get(target)?.rec.links ?? []).some((l) => l.path === row.path)
      return row.rec.links.some((l) => l.path === target)
    }
    case 'and':
      return inSource(src.a, row, data, from) && inSource(src.b, row, data, from)
    case 'or':
      return inSource(src.a, row, data, from) || inSource(src.b, row, data, from)
    case 'not':
      return !inSource(src.x, row, data, from)
  }
}

/** Fila de trabajo: una página (o tarea) con variables añadidas (GROUP BY, FLATTEN). */
interface Work {
  row: Row | null
  task: TaskInfo | null
  vars: Obj
}

export type DqlResult =
  | { type: 'table'; idColumn: 'file' | 'group' | null; headers: string[]; rows: { id: Value; path: string | null; values: Value[] }[] }
  | { type: 'list'; items: { id: Value; path: string | null; value: Value | undefined }[] }
  | { type: 'task'; groups: { label: string | null; path: string | null; tasks: TaskInfo[] }[] }

/** Ejecuta una consulta escrita en la nota `from`. */
export function runDql(q: DqlQuery, data: Dataset, from: string): DqlResult {
  if (q.type === 'calendar') throw new QueryError('CALENDAR aún no está disponible en Onyx')
  const base = data.scope('dql', from)
  const scopeOf = (w: Work): Scope => {
    if (w.row) {
      const s = w.row.scope(base, w.vars)
      if (!w.task) return s
      const task = new TaskObj(w.task, w.row, 'dql')
      return { ctx: s.ctx, get: (name) => (name in w.vars ? w.vars[name] : (task.field(name) ?? s.get(name))) }
    }
    return { ctx: base.ctx, get: (name) => (name in w.vars ? w.vars[name] : base.get(name)) }
  }
  const valueOf = (w: Work): Value => (w.task && w.row ? new TaskObj(w.task, w.row, 'dql') : w.row ? w.row.page('dql') : w.vars)
  const ev = (ast: Ast, w: Work): Value => evaluate(ast, scopeOf(w))

  const pages = data.rows.filter((r) => r.isNote && inSource(q.from, r, data, from))
  let work: Work[] =
    q.type === 'task'
      ? pages.flatMap((r) => data.tasksOf(r.path).map((task) => ({ row: r, task, vars: {} })))
      : pages.map((r) => ({ row: r, task: null, vars: {} }))
  let grouped = false

  for (const op of q.ops) {
    switch (op.k) {
      case 'where':
        work = work.filter((w) => truthy(ev(op.ast, w)))
        break
      case 'sort': {
        const keyed = work.map((w) => ({ w, keys: op.keys.map((k) => ev(k.ast, w)) }))
        keyed.sort((a, b) => {
          for (let i = 0; i < op.keys.length; i++) {
            const c = compare(a.keys[i], b.keys[i])
            if (c) return op.keys[i].desc ? -c : c
          }
          return 0
        })
        work = keyed.map((k) => k.w)
        break
      }
      case 'group': {
        const groups: { key: Value; items: Work[] }[] = []
        for (const w of work) {
          const key = ev(op.ast, w)
          const g = groups.find((x) => equals(x.key, key))
          if (g) g.items.push(w)
          else groups.push({ key, items: [w] })
        }
        groups.sort((a, b) => compare(a.key, b.key))
        work = groups.map((g) => ({
          row: null,
          task: null,
          vars: { key: g.key, rows: g.items.map(valueOf), ...(op.name ? { [op.name]: g.key } : {}) },
          items: g.items,
        })) as Work[]
        grouped = true
        break
      }
      case 'flatten':
        work = work.flatMap((w) => {
          const v = ev(op.ast, w)
          const items = Array.isArray(v) ? v : [v]
          return items.map((item) => ({ ...w, vars: { ...w.vars, [op.name]: item } }))
        })
        break
      case 'limit':
        work = work.slice(0, op.n)
        break
    }
  }

  const idOf = (w: Work): Value => (grouped ? (w.vars.key ?? null) : w.row ? w.row.link() : null)

  if (q.type === 'task') {
    if (grouped) {
      return {
        type: 'task',
        groups: work.map((w) => ({
          label: displayValue(w.vars.key ?? null, data.lang),
          path: null,
          tasks: ((w as Work & { items?: Work[] }).items ?? []).map((x) => x.task!).filter(Boolean),
        })),
      }
    }
    const groups: { label: string | null; path: string | null; tasks: TaskInfo[] }[] = []
    for (const w of work) {
      if (!w.task) continue
      const last = groups[groups.length - 1]
      if (last && last.path === w.task.path) last.tasks.push(w.task)
      else groups.push({ label: null, path: w.task.path, tasks: [w.task] })
    }
    return { type: 'task', groups }
  }

  if (q.type === 'list') {
    const expr = q.fields[0]
    return {
      type: 'list',
      items: work.map((w) => ({
        id: q.withoutId ? null : idOf(w),
        path: w.row?.path ?? null,
        value: expr ? ev(expr.ast, w) : undefined,
      })),
    }
  }

  return {
    type: 'table',
    idColumn: q.withoutId ? null : grouped ? 'group' : 'file',
    headers: q.fields.map((f) => f.name),
    rows: work.map((w) => ({
      id: q.withoutId ? null : idOf(w),
      path: w.row?.path ?? null,
      values: q.fields.map((f) => ev(f.ast, w)),
    })),
  }
}

