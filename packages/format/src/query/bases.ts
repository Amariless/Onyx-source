import { Document, isMap, isSeq, parse, parseDocument } from 'yaml'
import { evaluate, parseExpr, QueryError, type Ast, type Scope } from './expr'
import type { Dataset, Row } from './records'
import { compare, displayValue, equals, Lazy, truthy, type Value } from './values'

/**
 * Archivos `.base` de Obsidian (plugin central Bases): una base de datos cuyas
 * filas son las notas del vault que cumplen sus filtros. El archivo es YAML:
 *
 * ```yaml
 * filters:
 *   and:
 *     - file.hasTag("libro")
 *     - 'estado != "leído"'
 * formulas:
 *   precio_pagina: precio / paginas
 * properties:
 *   note.estado:
 *     displayName: Estado
 * views:
 *   - type: table
 *     name: Pendientes
 *     order: [file.name, estado, formula.precio_pagina]
 *     sort:
 *       - property: file.mtime
 *         direction: DESC
 * ```
 *
 * Onyx lo lee tal cual y, al cambiar la vista desde la interfaz (orden,
 * columnas…), edita solo esas claves conservando el resto del archivo.
 */

export type BaseFilter = string | { and: BaseFilter[] } | { or: BaseFilter[] } | { not: BaseFilter[] }

export interface BaseSort {
  property: string
  direction: 'ASC' | 'DESC'
}

export interface BaseView {
  type: string
  name: string
  filters?: BaseFilter
  order: string[]
  sort: BaseSort[]
  groupBy?: BaseSort
  limit?: number
  /** Vista de tarjetas: propiedad con la imagen de portada */
  image?: string
  columnSize: Record<string, number>
}

export interface BaseConfig {
  filters?: BaseFilter
  formulas: Record<string, string>
  properties: Record<string, { displayName?: string }>
  views: BaseView[]
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function toFilter(v: unknown): BaseFilter | undefined {
  if (v === null || v === undefined) return undefined
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (isRecord(v)) {
    for (const k of ['and', 'or', 'not'] as const) {
      if (k in v) {
        const items = Array.isArray(v[k]) ? (v[k] as unknown[]) : [v[k]]
        return { [k]: items.map(toFilter).filter((x): x is BaseFilter => x !== undefined) } as BaseFilter
      }
    }
  }
  throw new QueryError('filtro inválido: se esperaba un texto o and/or/not')
}

const toSort = (v: unknown): BaseSort | null => {
  if (typeof v === 'string') return { property: v, direction: 'ASC' }
  if (!isRecord(v) || typeof v.property !== 'string') return null
  return { property: v.property, direction: String(v.direction ?? 'ASC').toUpperCase() === 'DESC' ? 'DESC' : 'ASC' }
}

/** Lee un `.base`. Un YAML inválido lanza QueryError con el motivo. */
export function parseBase(text: string): BaseConfig {
  let raw: unknown
  try {
    raw = parse(text) ?? {}
  } catch (e) {
    throw new QueryError(`YAML inválido: ${(e as Error).message.split('\n')[0]}`)
  }
  if (!isRecord(raw)) raw = {}
  const r = raw as Record<string, unknown>
  const formulas: Record<string, string> = {}
  if (isRecord(r.formulas)) for (const [k, v] of Object.entries(r.formulas)) formulas[k] = String(v ?? '')
  const properties: BaseConfig['properties'] = {}
  if (isRecord(r.properties)) {
    for (const [k, v] of Object.entries(r.properties)) {
      properties[k] = isRecord(v) && typeof v.displayName === 'string' ? { displayName: v.displayName } : {}
    }
  }
  const views: BaseView[] = (Array.isArray(r.views) ? r.views : []).filter(isRecord).map((v, i) => ({
    type: typeof v.type === 'string' ? v.type : 'table',
    name: typeof v.name === 'string' ? v.name : `View ${i + 1}`,
    filters: toFilter(v.filters),
    order: Array.isArray(v.order) ? v.order.map(String) : [],
    sort: (Array.isArray(v.sort) ? v.sort : []).map(toSort).filter((s): s is BaseSort => s !== null),
    groupBy: toSort(v.groupBy) ?? undefined,
    limit: typeof v.limit === 'number' ? v.limit : undefined,
    image: typeof v.image === 'string' ? v.image : undefined,
    columnSize: isRecord(v.columnSize)
      ? Object.fromEntries(Object.entries(v.columnSize).filter(([, n]) => typeof n === 'number')) as Record<string, number>
      : {},
  }))
  return { filters: toFilter(r.filters), formulas, properties, views }
}

/** `estado` → `note.estado`; `file.*` y `formula.*` se quedan igual. */
export function propId(id: string): string {
  const s = id.trim()
  return /^(note|file|formula)\./.test(s) ? s : `note.${s}`
}

/** Nombre visible de una columna (`displayName` o el nombre de la propiedad). */
export function propLabel(config: BaseConfig, id: string): string {
  const full = propId(id)
  const bare = full.replace(/^note\./, '')
  return config.properties[full]?.displayName ?? config.properties[bare]?.displayName ?? bare
}

export interface BaseColumn {
  id: string
  label: string
}

export interface BaseRow {
  path: string
  row: Row
  values: Value[]
}

export interface BaseGroup {
  key: Value
  rows: BaseRow[]
}

export interface BaseResult {
  columns: BaseColumn[]
  groups: BaseGroup[]
  /** Filas que cumplen los filtros (antes del límite) */
  total: number
  errors: string[]
}

/** Evaluador de una base sobre el vault (con caché de expresiones). */
class Runner {
  private asts = new Map<string, Ast>()
  readonly errors: string[] = []

  constructor(
    readonly config: BaseConfig,
    readonly base: Scope,
  ) {}

  ast(src: string): Ast | null {
    let a = this.asts.get(src)
    if (!a) {
      try {
        a = parseExpr(src, 'bases')
      } catch (e) {
        this.error(`${src}: ${(e as Error).message}`)
        return null
      }
      this.asts.set(src, a)
    }
    return a
  }

  error(msg: string) {
    if (!this.errors.includes(msg)) this.errors.push(msg)
  }

  /** Ámbito de una fila, con `formula.x` calculado bajo demanda. */
  scope(row: Row): Scope {
    const memo = new Map<string, Value>()
    const busy = new Set<string>()
    let scope: Scope
    const formulas = new FormulaObj((name) => {
      if (memo.has(name)) return memo.get(name)!
      const src = this.config.formulas[name]
      if (src === undefined || busy.has(name)) return null
      busy.add(name)
      const v = this.eval(src, scope)
      busy.delete(name)
      memo.set(name, v)
      return v
    }, Object.keys(this.config.formulas))
    scope = row.scope(this.base, { formula: formulas })
    return scope
  }

  eval(src: string, scope: Scope): Value {
    const a = this.ast(src)
    if (!a) return null
    try {
      return evaluate(a, scope)
    } catch (e) {
      this.error(`${src}: ${(e as Error).message}`)
      return null
    }
  }

  test(filter: BaseFilter | undefined, scope: Scope): boolean {
    if (filter === undefined) return true
    if (typeof filter === 'string') return filter.trim() === '' || truthy(this.eval(filter, scope))
    if ('and' in filter) return filter.and.every((f) => this.test(f, scope))
    if ('or' in filter) return filter.or.length === 0 || filter.or.some((f) => this.test(f, scope))
    return !filter.not.some((f) => this.test(f, scope))
  }

  /** Valor de una columna: `note.x` y `formula.x` admiten nombres con espacios. */
  value(id: string, scope: Scope, row: Row): Value {
    const full = propId(id)
    if (full.startsWith('note.')) return row.prop(full.slice(5)) ?? null
    if (full.startsWith('formula.')) return (scope.get('formula') as Lazy | undefined)?.field(full.slice(8)) ?? null
    return this.eval(full, scope)
  }
}

class FormulaObj extends Lazy {
  constructor(
    private readonly get: (name: string) => Value,
    private readonly names: string[],
  ) {
    super()
  }
  field(name: string): Value | undefined {
    return this.names.includes(name) ? this.get(name) : undefined
  }
  keys(): string[] {
    return this.names
  }
}

/** Ejecuta la vista `viewIndex` de la base vista desde la nota `from`. */
export function runBase(config: BaseConfig, viewIndex: number, data: Dataset, from: string): BaseResult {
  const view = config.views[viewIndex] ?? { type: 'table', name: '', order: [], sort: [], columnSize: {} }
  const runner = new Runner(config, data.scope('bases', from))
  const order = view.order.length ? view.order : ['file.name']
  const columns = order.map((id) => ({ id: propId(id), label: propLabel(config, id) }))

  const matched: { row: Row; scope: Scope }[] = []
  for (const row of data.rows) {
    const scope = runner.scope(row)
    if (runner.test(config.filters, scope) && runner.test(view.filters, scope)) matched.push({ row, scope })
  }

  // orden: las claves de `sort`; los vacíos siempre al final
  const sortKeys = view.sort.map((s) => ({ id: propId(s.property), desc: s.direction === 'DESC' }))
  const keyed = matched.map((m) => ({ ...m, keys: sortKeys.map((k) => runner.value(k.id, m.scope, m.row)) }))
  keyed.sort((a, b) => {
    for (let i = 0; i < sortKeys.length; i++) {
      const x = a.keys[i]
      const y = b.keys[i]
      if (x === null && y === null) continue
      if (x === null) return 1
      if (y === null) return -1
      const c = compare(x, y)
      if (c) return sortKeys[i].desc ? -c : c
    }
    return 0
  })
  const total = keyed.length
  const limited = view.limit && view.limit > 0 ? keyed.slice(0, view.limit) : keyed

  const toRow = (m: (typeof keyed)[number]): BaseRow => ({
    path: m.row.path,
    row: m.row,
    values: columns.map((c) => runner.value(c.id, m.scope, m.row)),
  })

  let groups: BaseGroup[]
  if (view.groupBy) {
    const gid = propId(view.groupBy.property)
    const buckets: BaseGroup[] = []
    for (const m of limited) {
      const key = runner.value(gid, m.scope, m.row)
      const bucket = buckets.find((b) => equals(b.key, key))
      if (bucket) bucket.rows.push(toRow(m))
      else buckets.push({ key, rows: [toRow(m)] })
    }
    const dir = view.groupBy.direction === 'DESC' ? -1 : 1
    buckets.sort((a, b) => (a.key === null ? 1 : b.key === null ? -1 : dir * compare(a.key, b.key)))
    groups = buckets
  } else {
    groups = [{ key: null, rows: limited.map(toRow) }]
  }
  return { columns, groups, total, errors: runner.errors }
}

/** Texto de la clave de un grupo. */
export function groupLabel(key: Value, lang: 'es' | 'en'): string {
  return displayValue(key, lang)
}

// ── edición del archivo ─────────────────────────────────────────────────────

/**
 * Cambia (o borra, con `undefined`) un valor del `.base` conservando el resto
 * del archivo: comentarios, orden de claves y formato de lo no tocado.
 */
export function setBaseIn(text: string, path: (string | number)[], value: unknown): string {
  const doc = baseDoc(text)
  if (value === undefined) doc.deleteIn(path)
  else doc.setIn(path, doc.createNode(value))
  return doc.toString({ lineWidth: 0 })
}

/** Documento YAML de un `.base` (uno vacío o que no es un mapa empieza de cero). */
function baseDoc(text: string): Document {
  if (!text.trim()) return new Document({})
  const doc = parseDocument(text)
  if (doc.errors.length) throw new QueryError(`YAML inválido: ${doc.errors[0].message.split('\n')[0]}`)
  return isMap(doc.contents) ? doc : new Document({})
}

/** Añade una vista al final. */
export function addBaseView(text: string, view: { type: string; name: string; order?: string[] }): string {
  const doc = baseDoc(text)
  const views = doc.get('views')
  const node = doc.createNode({ type: view.type, name: view.name, ...(view.order ? { order: view.order } : {}) })
  if (isSeq(views)) views.add(node)
  else doc.set('views', doc.createNode([node]))
  return doc.toString({ lineWidth: 0 })
}

/** Quita la vista `index`. */
export function removeBaseView(text: string, index: number): string {
  const doc = baseDoc(text)
  const views = doc.get('views')
  if (isSeq(views)) views.delete(index)
  return doc.toString({ lineWidth: 0 })
}

/** Contenido de una base nueva (una tabla con el nombre de las notas). */
export function newBaseText(viewName: string, folder?: string, columns: readonly string[] = []): string {
  const filters = folder ? `filters:\n  and:\n    - file.inFolder("${folder.replace(/"/g, '\\"')}")\n` : ''
  const order = ['file.name', ...columns].map((c) => `      - ${c}\n`).join('')
  const name = /^[\w ñÑáéíóúÁÉÍÓÚüÜ.-]+$/.test(viewName) && !/^\s/.test(viewName) ? viewName : JSON.stringify(viewName)
  return `${filters}views:\n  - type: table\n    name: ${name}\n    order:\n${order}`
}
