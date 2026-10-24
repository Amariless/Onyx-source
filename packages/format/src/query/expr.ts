import { formatDate, isoWeek, type DateLang } from '../dates'
import { splitWikiTarget, wikiFile } from '../paths'
import {
  addDuration,
  compare,
  DateV,
  dayStart,
  displayValue,
  Dur,
  equals,
  Fn,
  isEmpty,
  isObj,
  Lazy,
  Link,
  parseDate,
  parseDuration,
  truthy,
  typeOf,
  type Obj,
  type Value,
} from './values'

/**
 * Lenguaje de expresiones de las consultas. Un único motor entiende los dos
 * dialectos que hay en los vaults de Obsidian:
 *
 * - `bases`: fórmulas y filtros de los archivos `.base` (estilo JavaScript:
 *   `status != "done" && file.hasTag("libro")`, `price / pages`).
 * - `dql`: expresiones de Dataview (`due < date(today) and !completed`,
 *   `contains(file.tags, "#libro")`, campos con guiones como `due-date`).
 *
 * Nunca se ejecuta JavaScript: es un intérprete propio, sin acceso a nada
 * más que a los datos de las notas.
 */

export type Dialect = 'bases' | 'dql'

export class QueryError extends Error {}

// ── tokens ──────────────────────────────────────────────────────────────────

export interface Tok {
  t: 'num' | 'str' | 'id' | 'op' | 'link' | 'tag' | 'eof'
  v: string
  pos: number
}

const OPS = ['==', '!=', '<=', '>=', '=>', '&&', '||', '=', '<', '>', '!', '+', '-', '*', '/', '%', '(', ')', '[', ']', '{', '}', ',', '.', ':', '?']
const ID_START = /[\p{L}_$\p{Extended_Pictographic}]/u
const ID_PART = /[\p{L}\p{N}\p{M}_$\p{Extended_Pictographic}‍️]/u
const TAG_CHAR = /[\p{L}\p{N}_/-]/u
/** Contenido literal de `date(…)`/`dur(…)` en Dataview: `date(2026-10-22)`, `dur(1 day)`. */
const RAW_DATE = /^\s*\d{4}-\d{2}(-\d{2})?([T ][\d:.]+)?(Z|[+-][\d:]+)?\s*$/
const RAW_DUR = /^\s*[+-]?\d+(\.\d+)?\s*[a-zA-Záéíóúñ]+(\s*,?\s*(and\s+|y\s+)?[+-]?\d+(\.\d+)?\s*[a-zA-Záéíóúñ]+)*\s*$/

export function tokenize(src: string, dialect: Dialect): Tok[] {
  const out: Tok[] = []
  let i = 0
  while (i < src.length) {
    const ch = src[i]
    if (/\s/.test(ch)) {
      i++
      continue
    }
    const start = i
    if (/\d/.test(ch)) {
      const m = /^\d+(\.\d+)?/.exec(src.slice(i))!
      out.push({ t: 'num', v: m[0], pos: start })
      i += m[0].length
      continue
    }
    if (ch === '"' || ch === "'") {
      let v = ''
      i++
      while (i < src.length && src[i] !== ch) {
        if (src[i] === '\\' && i + 1 < src.length) {
          const e = src[++i]
          v += e === 'n' ? '\n' : e === 't' ? '\t' : e
        } else v += src[i]
        i++
      }
      if (i >= src.length) throw new QueryError(`texto sin cerrar en la posición ${start}`)
      i++
      out.push({ t: 'str', v, pos: start })
      continue
    }
    if (dialect === 'dql' && src.startsWith('[[', i)) {
      const end = src.indexOf(']]', i)
      if (end === -1) throw new QueryError(`enlace sin cerrar en la posición ${start}`)
      out.push({ t: 'link', v: src.slice(i + 2, end), pos: start })
      i = end + 2
      continue
    }
    if (dialect === 'dql' && ch === '#' && TAG_CHAR.test(src[i + 1] ?? '')) {
      let j = i + 1
      while (j < src.length && TAG_CHAR.test(src[j])) j++
      out.push({ t: 'tag', v: src.slice(i, j), pos: start })
      i = j
      continue
    }
    if (ID_START.test(ch)) {
      let j = i + 1
      while (j < src.length) {
        if (ID_PART.test(src[j])) j++
        else if (dialect === 'dql' && src[j] === '-' && ID_PART.test(src[j + 1] ?? '')) j += 2
        else break
      }
      const word = src.slice(i, j)
      out.push({ t: 'id', v: word, pos: start })
      i = j
      // Dataview acepta `date(2026-10-22)` y `dur(1 day)` sin comillas
      if (dialect === 'dql' && /^(date|dur)$/i.test(word) && src[i] === '(') {
        const close = src.indexOf(')', i)
        const inner = close === -1 ? '' : src.slice(i + 1, close)
        if (close !== -1 && (RAW_DATE.test(inner) || (word.toLowerCase() === 'dur' && RAW_DUR.test(inner)))) {
          out.push({ t: 'op', v: '(', pos: i }, { t: 'str', v: inner.trim(), pos: i + 1 }, { t: 'op', v: ')', pos: close })
          i = close + 1
        }
      }
      continue
    }
    const op = OPS.find((o) => src.startsWith(o, i))
    if (!op) throw new QueryError(`carácter inesperado «${ch}» en la posición ${start}`)
    out.push({ t: 'op', v: op, pos: start })
    i += op.length
  }
  out.push({ t: 'eof', v: '', pos: src.length })
  return out
}

// ── árbol ───────────────────────────────────────────────────────────────────

export type Ast =
  | { k: 'lit'; v: Value }
  | { k: 'id'; name: string }
  | { k: 'mem'; obj: Ast; name: string }
  | { k: 'idx'; obj: Ast; index: Ast }
  | { k: 'call'; fn: Ast; args: Ast[] }
  | { k: 'un'; op: '!' | '-'; x: Ast }
  | { k: 'bin'; op: string; a: Ast; b: Ast }
  | { k: 'list'; items: Ast[] }
  | { k: 'obj'; entries: [string, Ast][] }
  | { k: 'lambda'; params: string[]; body: Ast }
  | { k: 'link'; target: string }

const PREC: Record<string, number> = {
  '||': 1,
  '&&': 2,
  '==': 3,
  '!=': 3,
  '=': 3,
  '<': 4,
  '>': 4,
  '<=': 4,
  '>=': 4,
  '+': 5,
  '-': 5,
  '*': 6,
  '/': 6,
  '%': 6,
}

export class Parser {
  i = 0
  constructor(
    readonly toks: Tok[],
    readonly dialect: Dialect,
  ) {}

  peek(o = 0): Tok {
    return this.toks[Math.min(this.i + o, this.toks.length - 1)]
  }
  next(): Tok {
    return this.toks[Math.min(this.i++, this.toks.length - 1)]
  }
  isOp(v: string, o = 0): boolean {
    const t = this.peek(o)
    return t.t === 'op' && t.v === v
  }
  isWord(word: string, o = 0): boolean {
    const t = this.peek(o)
    return t.t === 'id' && t.v.toLowerCase() === word
  }
  eatOp(v: string): boolean {
    if (!this.isOp(v)) return false
    this.i++
    return true
  }
  expectOp(v: string): void {
    if (!this.eatOp(v)) this.fail(`se esperaba «${v}»`)
  }
  fail(msg: string): never {
    const t = this.peek()
    throw new QueryError(`${msg} ${t.t === 'eof' ? 'al final' : `en «${t.v}» (posición ${t.pos})`}`)
  }

  private binOp(): string | null {
    const t = this.peek()
    if (t.t === 'op' && PREC[t.v]) return t.v
    if (t.t === 'id') {
      const w = t.v.toLowerCase()
      if (w === 'and') return '&&'
      if (w === 'or') return '||'
    }
    return null
  }

  expr(min = 1): Ast {
    let left = this.unary()
    for (;;) {
      const op = this.binOp()
      if (!op || PREC[op] < min) return left
      this.i++
      const right = this.expr(PREC[op] + 1)
      left = { k: 'bin', op: op === '=' ? '==' : op, a: left, b: right }
    }
  }

  private unary(): Ast {
    if (this.eatOp('!')) return { k: 'un', op: '!', x: this.unary() }
    if (this.eatOp('-')) return { k: 'un', op: '-', x: this.unary() }
    return this.postfix(this.primary())
  }

  private postfix(base: Ast): Ast {
    let node = base
    for (;;) {
      if (this.isOp('.') && this.peek(1).t === 'id') {
        this.i++
        node = { k: 'mem', obj: node, name: this.next().v }
      } else if (this.isOp('[')) {
        this.i++
        const index = this.expr()
        this.expectOp(']')
        node = { k: 'idx', obj: node, index }
      } else if (this.isOp('(')) {
        this.i++
        node = { k: 'call', fn: node, args: this.args(')') }
      } else return node
    }
  }

  private args(close: string): Ast[] {
    const out: Ast[] = []
    if (this.eatOp(close)) return out
    do out.push(this.expr())
    while (this.eatOp(','))
    this.expectOp(close)
    return out
  }

  /** `(a, b) =>` por delante: devuelve los parámetros o null. */
  private lambdaParams(): string[] | null {
    let j = 1
    const params: string[] = []
    if (this.peek(j).t === 'op' && this.peek(j).v === ')') {
      j++
    } else {
      for (;;) {
        const t = this.peek(j)
        if (t.t !== 'id') return null
        params.push(t.v)
        j++
        const sep = this.peek(j)
        if (sep.t === 'op' && sep.v === ',') {
          j++
          continue
        }
        if (sep.t === 'op' && sep.v === ')') {
          j++
          break
        }
        return null
      }
    }
    const arrow = this.peek(j)
    if (arrow.t !== 'op' || arrow.v !== '=>') return null
    this.i += j + 1
    return params
  }

  private primary(): Ast {
    const t = this.peek()
    switch (t.t) {
      case 'num':
        this.i++
        return { k: 'lit', v: Number(t.v) }
      case 'str':
        this.i++
        return { k: 'lit', v: t.v }
      case 'link':
        this.i++
        return { k: 'link', target: t.v }
      case 'tag':
        this.i++
        return { k: 'lit', v: t.v }
      case 'id': {
        const w = t.v.toLowerCase()
        if (w === 'true' || w === 'false') {
          this.i++
          return { k: 'lit', v: w === 'true' }
        }
        if (w === 'null' || w === 'undefined') {
          this.i++
          return { k: 'lit', v: null }
        }
        if (this.isOp('=>', 1)) {
          this.i += 2
          return { k: 'lambda', params: [t.v], body: this.expr() }
        }
        this.i++
        return { k: 'id', name: t.v }
      }
      case 'op':
        if (t.v === '(') {
          const params = this.lambdaParams()
          if (params) return { k: 'lambda', params, body: this.expr() }
          this.i++
          const inner = this.expr()
          this.expectOp(')')
          return inner
        }
        if (t.v === '[') {
          this.i++
          return { k: 'list', items: this.args(']') }
        }
        if (t.v === '{') {
          this.i++
          const entries: [string, Ast][] = []
          if (!this.eatOp('}')) {
            do {
              const key = this.next()
              if (key.t !== 'id' && key.t !== 'str') this.fail('clave de objeto inválida')
              this.expectOp(':')
              entries.push([key.v, this.expr()])
            } while (this.eatOp(','))
            this.expectOp('}')
          }
          return { k: 'obj', entries }
        }
        break
    }
    this.fail('expresión inesperada')
  }
}

/** Analiza una expresión completa. */
export function parseExpr(src: string, dialect: Dialect): Ast {
  const p = new Parser(tokenize(src, dialect), dialect)
  const ast = p.expr()
  if (p.peek().t !== 'eof') p.fail('sobra texto')
  return ast
}

// ── evaluación ──────────────────────────────────────────────────────────────

/** Lo que el motor necesita saber del vault. */
export interface EvalCtx {
  dialect: Dialect
  now: Date
  lang: DateLang
  /** Nota donde vive la consulta (`this`, enlaces relativos). */
  from: string
  /** Resuelve un `[[enlace]]` escrito en `from`. */
  resolve: (target: string, from: string) => string | null
  /** Página (propiedades + `file`) de una ruta del vault. */
  page: (path: string) => Lazy | null
  /** Objeto `file` de una ruta del vault. */
  file: (path: string) => Lazy | null
}

export interface Scope {
  get: (name: string) => Value | undefined
  ctx: EvalCtx
}

export function childScope(parent: Scope, vars: Record<string, Value>): Scope {
  return {
    ctx: parent.ctx,
    get: (name) => (Object.prototype.hasOwnProperty.call(vars, name) ? vars[name] : parent.get(name)),
  }
}

/** Nombre canónico de Dataview: `Due Date` → `due-date`. */
export function canonical(key: string): string {
  return key
    .trim()
    .toLowerCase()
    .replace(/[*~`]/g, '')
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}\p{Extended_Pictographic}_-]/gu, '')
}

/** Campo de un objeto: exacto, sin mayúsculas o canónico. */
export function objField(o: Obj, name: string): Value | undefined {
  if (Object.prototype.hasOwnProperty.call(o, name)) return o[name]
  const lower = name.toLowerCase()
  const can = canonical(name)
  for (const k of Object.keys(o)) if (k.toLowerCase() === lower) return o[k]
  for (const k of Object.keys(o)) if (canonical(k) === can) return o[k]
  return undefined
}

export function evaluate(ast: Ast, scope: Scope): Value {
  switch (ast.k) {
    case 'lit':
      return ast.v
    case 'link': {
      const bar = ast.target.indexOf('|')
      const target = (bar === -1 ? ast.target : ast.target.slice(0, bar)).trim()
      return new Link(target, scope.ctx.resolve(wikiFile(target), scope.ctx.from), bar === -1 ? null : ast.target.slice(bar + 1))
    }
    case 'id': {
      const v = scope.get(ast.name)
      return v === undefined ? null : v
    }
    case 'mem':
      return member(evaluate(ast.obj, scope), ast.name, scope.ctx)
    case 'idx':
      return index(evaluate(ast.obj, scope), evaluate(ast.index, scope), scope.ctx)
    case 'list':
      return ast.items.map((x) => evaluate(x, scope))
    case 'obj':
      return Object.fromEntries(ast.entries.map(([k, x]) => [k, evaluate(x, scope)]))
    case 'lambda':
      return new Fn((args) => evaluate(ast.body, childScope(scope, Object.fromEntries(ast.params.map((p, i) => [p, args[i] ?? null])))))
    case 'un': {
      const x = evaluate(ast.x, scope)
      if (ast.op === '!') return !truthy(x)
      if (typeof x === 'number') return -x
      if (x instanceof Dur) return new Dur(-x.months, -x.ms)
      return null
    }
    case 'bin':
      return binary(ast.op, ast.a, ast.b, scope)
    case 'call':
      return call(ast, scope)
  }
}

function binary(op: string, ax: Ast, bx: Ast, scope: Scope): Value {
  if (op === '&&') return truthy(evaluate(ax, scope)) && truthy(evaluate(bx, scope))
  if (op === '||') return truthy(evaluate(ax, scope)) || truthy(evaluate(bx, scope))
  const a = evaluate(ax, scope)
  const b = evaluate(bx, scope)
  switch (op) {
    case '==':
      return equals(a, b)
    case '!=':
      return !equals(a, b)
    case '<':
    case '>':
    case '<=':
    case '>=': {
      // un valor vacío nunca es "menor" ni "mayor" que otro
      if (a === null || b === null) return false
      const c = compare(a, b)
      return op === '<' ? c < 0 : op === '>' ? c > 0 : op === '<=' ? c <= 0 : c >= 0
    }
    case '+':
      return add(a, b, scope.ctx)
    case '-':
      return subtract(a, b)
    case '*':
    case '/':
    case '%':
      return arith(op, a, b)
  }
  return null
}

const asDur = (v: Value): Dur | null => (v instanceof Dur ? v : typeof v === 'string' ? parseDuration(v) : null)

function add(a: Value, b: Value, ctx: EvalCtx): Value {
  if (typeof a === 'number' && typeof b === 'number') return a + b
  if (a instanceof DateV) {
    const d = asDur(b)
    if (d) return addDuration(a, d)
    if (typeof b === 'number') return new DateV(a.ms + b, a.time)
  }
  if (b instanceof DateV && a instanceof Dur) return addDuration(b, a)
  if (a instanceof Dur && b instanceof Dur) return new Dur(a.months + b.months, a.ms + b.ms)
  if (Array.isArray(a) && Array.isArray(b)) return [...a, ...b]
  if (typeof a === 'string' || typeof b === 'string') return displayValue(a, ctx.lang) + displayValue(b, ctx.lang)
  return null
}

function subtract(a: Value, b: Value): Value {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (a instanceof DateV) {
    if (b instanceof DateV) return new Dur(0, a.ms - b.ms)
    const d = asDur(b)
    if (d) return addDuration(a, d, -1)
    if (typeof b === 'number') return new DateV(a.ms - b, a.time)
    if (typeof b === 'string') {
      const other = parseDate(b)
      if (other) return new Dur(0, a.ms - other.ms)
    }
  }
  if (a instanceof Dur && b instanceof Dur) return new Dur(a.months - b.months, a.ms - b.ms)
  return null
}

function arith(op: string, a: Value, b: Value): Value {
  const num = (v: Value) => (typeof v === 'number' ? v : v instanceof Dur ? v.approx : typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v)) ? Number(v) : null)
  if (a instanceof Dur && typeof b === 'number') {
    if (op === '*') return new Dur(a.months * b, a.ms * b)
    if (op === '/') return b === 0 ? null : new Dur(a.months / b, a.ms / b)
  }
  const x = num(a)
  const y = num(b)
  if (x === null || y === null) return null
  if (op === '*') return x * y
  if (y === 0) return null
  return op === '/' ? x / y : x % y
}

function index(obj: Value, idx: Value, ctx: EvalCtx): Value {
  if (Array.isArray(obj) && typeof idx === 'number') return obj[idx < 0 ? obj.length + idx : idx] ?? null
  if (typeof obj === 'string' && typeof idx === 'number') return obj[idx < 0 ? obj.length + idx : idx] ?? null
  if (typeof idx === 'string') return member(obj, idx, ctx)
  return null
}

/** `valor.campo`. */
export function member(v: Value, name: string, ctx: EvalCtx): Value {
  if (v === null || v === undefined) return null
  if (v instanceof Lazy) return v.field(name) ?? null
  if (v instanceof DateV) return dateField(v, name)
  if (v instanceof Dur) return durField(v, name)
  if (v instanceof Link) {
    const page = v.path ? ctx.page(v.path) : null
    const f = page?.field(name)
    if (f !== undefined && f !== null) return f
    if (name === 'path') return v.path ?? v.target
    if (name === 'display') return v.display
    if (name === 'embed') return v.embed
    if (name === 'type') return 'file'
    return null
  }
  if (name === 'length' && (typeof v === 'string' || Array.isArray(v))) return v.length
  // Dataview: `rows.file.name` reparte el acceso entre los elementos
  if (Array.isArray(v)) return v.map((x) => member(x, name, ctx))
  if (isObj(v)) return objField(v, name) ?? null
  return null
}

function dateField(d: DateV, name: string): Value {
  const x = d.date
  switch (name) {
    case 'year':
      return x.getFullYear()
    case 'month':
      return x.getMonth() + 1
    case 'day':
      return x.getDate()
    case 'hour':
      return x.getHours()
    case 'minute':
      return x.getMinutes()
    case 'second':
      return x.getSeconds()
    case 'millisecond':
      return x.getMilliseconds()
    case 'weekday':
      return x.getDay() || 7
    case 'week':
    case 'weekNumber':
      return isoWeek(x).week
    case 'quarter':
      return Math.floor(x.getMonth() / 3) + 1
  }
  return null
}

function durField(d: Dur, name: string): Value {
  const total = d.approx
  const per: Record<string, number> = {
    years: 365.2425 * 864e5,
    months: 30.436875 * 864e5,
    weeks: 6048e5,
    days: 864e5,
    hours: 36e5,
    minutes: 6e4,
    seconds: 1e3,
    milliseconds: 1,
  }
  return per[name] ? total / per[name] : null
}

function call(ast: Extract<Ast, { k: 'call' }>, scope: Scope): Value {
  if (ast.fn.k === 'mem') return method(evaluate(ast.fn.obj, scope), ast.fn.name, ast.args, scope)
  if (ast.fn.k === 'id') {
    const local = scope.get(ast.fn.name)
    if (local instanceof Fn) return local.call(ast.args.map((a) => evaluate(a, scope)))
    const name = ast.fn.name.toLowerCase()
    const fn = FUNCS[name]
    if (!fn) throw new QueryError(`función desconocida «${ast.fn.name}»`)
    return fn(ast.args.map((a) => evaluate(a, scope)), scope, ast.args)
  }
  const f = evaluate(ast.fn, scope)
  if (f instanceof Fn) return f.call(ast.args.map((a) => evaluate(a, scope)))
  throw new QueryError('solo se pueden llamar funciones')
}

/** Un argumento evaluado con `value`/`index`/`acc` (filtros de listas de Bases) o una lambda. */
function each(ast: Ast | undefined, scope: Scope, vars: Record<string, Value>): Value {
  if (!ast) return null
  const v = evaluate(ast, childScope(scope, vars))
  if (v instanceof Fn) return v.call(Object.values(vars))
  return v
}

function method(v: Value, name: string, argAsts: Ast[], scope: Scope): Value {
  const ctx = scope.ctx
  const lazyArgs = ['filter', 'map', 'reduce', 'sort', 'sortBy'].includes(name) && Array.isArray(v)
  const args = lazyArgs ? [] : argAsts.map((a) => evaluate(a, scope))
  const str = (i: number) => displayValue(args[i] ?? null, ctx.lang)

  if (v instanceof Lazy && 'method' in v) {
    const out = (v as Lazy & { method: (n: string, a: Value[]) => Value | undefined }).method(name, args)
    if (out !== undefined) return out
  }
  switch (name) {
    case 'isTruthy':
      return truthy(v)
    case 'isEmpty':
      return isEmpty(v)
    case 'isType':
      return typeOf(v) === str(0).toLowerCase() || (str(0) === 'file' && v instanceof Lazy)
    case 'toString':
      return displayValue(v, ctx.lang)
  }
  if (typeof v === 'string') {
    switch (name) {
      case 'contains':
        return v.includes(str(0))
      case 'containsAll':
        return args.every((_, i) => v.includes(str(i)))
      case 'containsAny':
        return args.some((_, i) => v.includes(str(i)))
      case 'startsWith':
        return v.startsWith(str(0))
      case 'endsWith':
        return v.endsWith(str(0))
      case 'lower':
        return v.toLowerCase()
      case 'upper':
        return v.toUpperCase()
      case 'title':
        return v.replace(/\p{L}[\p{L}\p{M}']*/gu, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase())
      case 'trim':
        return v.trim()
      case 'replace':
        return v.split(str(0)).join(str(1))
      case 'repeat':
        return v.repeat(Math.max(0, Number(args[0]) || 0))
      case 'reverse':
        return [...v].reverse().join('')
      case 'slice':
        return v.slice(Number(args[0]) || 0, args[1] === undefined ? undefined : Number(args[1]))
      case 'split': {
        const parts = v.split(str(0))
        return args[1] === undefined ? parts : parts.slice(0, Number(args[1]))
      }
    }
  }
  if (typeof v === 'number') {
    switch (name) {
      case 'abs':
        return Math.abs(v)
      case 'ceil':
        return Math.ceil(v)
      case 'floor':
        return Math.floor(v)
      case 'round': {
        const f = 10 ** (Number(args[0]) || 0)
        return Math.round(v * f) / f
      }
      case 'toFixed':
        return v.toFixed(Number(args[0]) || 0)
    }
  }
  if (v instanceof DateV) {
    switch (name) {
      case 'date':
        return new DateV(dayStart(v.date).getTime(), false)
      case 'time':
        return formatDate(v.date, 'HH:mm:ss')
      case 'format':
        return formatDate(v.date, str(0) || 'YYYY-MM-DD', ctx.lang)
      case 'relative':
        return relative(v, ctx)
    }
  }
  if (Array.isArray(v)) {
    switch (name) {
      case 'contains':
        return v.some((x) => equals(x, args[0] ?? null))
      case 'containsAll':
        return args.every((a) => v.some((x) => equals(x, a)))
      case 'containsAny':
        return args.some((a) => v.some((x) => equals(x, a)))
      case 'filter':
        return v.filter((value, i) => truthy(each(argAsts[0], scope, { value, index: i })))
      case 'map':
        return v.map((value, i) => each(argAsts[0], scope, { value, index: i }))
      case 'reduce': {
        let acc = argAsts[1] ? evaluate(argAsts[1], scope) : null
        v.forEach((value, i) => (acc = each(argAsts[0], scope, { acc, value, index: i })))
        return acc
      }
      case 'sort':
        return argAsts[0]
          ? [...v].sort((x, y) => compare(each(argAsts[0], scope, { value: x }), each(argAsts[0], scope, { value: y })))
          : [...v].sort(compare)
      case 'flat':
        return v.flat(Infinity as 1) as Value[]
      case 'join':
        return v.map((x) => displayValue(x, ctx.lang)).join(args[0] === undefined ? ', ' : str(0))
      case 'reverse':
        return [...v].reverse()
      case 'unique':
        return v.filter((x, i) => v.findIndex((y) => equals(x, y)) === i)
      case 'slice':
        return v.slice(Number(args[0]) || 0, args[1] === undefined ? undefined : Number(args[1]))
      case 'first':
        return v[0] ?? null
      case 'last':
        return v[v.length - 1] ?? null
    }
  }
  if (v instanceof Link) {
    switch (name) {
      case 'asFile':
        return v.path ? ctx.file(v.path) : null
      case 'linksTo': {
        const other = args[0]
        const target = other instanceof Link ? other.path : other instanceof Lazy ? (other.field('path') as string) : null
        const links = v.path ? ctx.file(v.path)?.field('links') : null
        return Array.isArray(links) && links.some((l) => l instanceof Link && l.path === target)
      }
    }
  }
  if (isObj(v)) {
    if (name === 'keys') return Object.keys(v)
    if (name === 'values') return Object.values(v)
  }
  throw new QueryError(`«${name}» no se puede usar con un valor de tipo ${typeOf(v)}`)
}

function relative(d: DateV, ctx: EvalCtx): string {
  const diff = d.ms - ctx.now.getTime()
  const fmt = new Intl.RelativeTimeFormat(ctx.lang, { numeric: 'auto' })
  const abs = Math.abs(diff)
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 365 * 864e5],
    ['month', 30 * 864e5],
    ['week', 7 * 864e5],
    ['day', 864e5],
    ['hour', 36e5],
    ['minute', 6e4],
  ]
  for (const [unit, size] of units) if (abs >= size) return fmt.format(Math.round(diff / size), unit)
  return fmt.format(Math.round(diff / 1000), 'second')
}

// ── funciones globales ──────────────────────────────────────────────────────

type Func = (args: Value[], scope: Scope, raw: Ast[]) => Value

const num = (v: Value): number | null => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v)) ? Number(v) : null)
const flatArgs = (args: Value[]): Value[] => (args.length === 1 && Array.isArray(args[0]) ? args[0] : args)
const text = (v: Value, ctx: EvalCtx) => displayValue(v ?? null, ctx.lang)

/** `date(today)` de Dataview: nombres especiales de fecha. */
function namedDate(name: string, now: Date): DateV | null {
  const day = dayStart(now)
  const at = (d: Date) => new DateV(d.getTime(), false)
  const wd = (day.getDay() + 6) % 7
  switch (name.toLowerCase()) {
    case 'now':
      return new DateV(now.getTime(), true)
    case 'today':
      return at(day)
    case 'tomorrow':
      return at(new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1))
    case 'yesterday':
      return at(new Date(day.getFullYear(), day.getMonth(), day.getDate() - 1))
    case 'sow':
      return at(new Date(day.getFullYear(), day.getMonth(), day.getDate() - wd))
    case 'eow':
      return at(new Date(day.getFullYear(), day.getMonth(), day.getDate() - wd + 6))
    case 'som':
      return at(new Date(day.getFullYear(), day.getMonth(), 1))
    case 'eom':
      return at(new Date(day.getFullYear(), day.getMonth() + 1, 0))
    case 'soy':
      return at(new Date(day.getFullYear(), 0, 1))
    case 'eoy':
      return at(new Date(day.getFullYear(), 11, 31))
  }
  return null
}

function toDate(v: Value, raw: Ast | undefined, ctx: EvalCtx): Value {
  if (v instanceof DateV) return v
  if (v instanceof Link) {
    const day = /(\d{4}-\d{2}-\d{2})/.exec(v.label)?.[1]
    return day ? parseDate(day) : null
  }
  if (typeof v === 'string') return namedDate(v, ctx.now) ?? parseDate(v)
  if (typeof v === 'number') return new DateV(v, true)
  if (v === null && raw?.k === 'id') return namedDate(raw.name, ctx.now)
  return null
}

/** Formato de Luxon (`yyyy-MM-dd`, el de Dataview) → formato de moment. */
function luxonToMoment(fmt: string): string {
  return fmt.replace(/'([^']*)'|yyyy|yy|MMMM|MMM|MM|M|dd|d|EEEE|EEE|HH|H|hh|h|mm|m|ss|s|a|WW|W|kkkk/g, (tok, lit) => {
    if (lit !== undefined) return `[${lit}]`
    const map: Record<string, string> = { yyyy: 'YYYY', yy: 'YY', dd: 'DD', d: 'D', EEEE: 'dddd', EEE: 'ddd', a: 'A', kkkk: 'GGGG' }
    return map[tok] ?? tok
  })
}

function containsDeep(hay: Value, needle: Value, mode: 'sub' | 'exact' | 'ci'): boolean {
  if (Array.isArray(hay)) return hay.some((x) => (mode === 'exact' ? equals(x, needle) : containsDeep(x, needle, mode)))
  if (typeof hay === 'string') {
    const n = displayValue(needle, 'en')
    if (mode === 'exact') return hay === n
    return mode === 'ci' ? hay.toLowerCase().includes(n.toLowerCase()) : hay.includes(n)
  }
  if (isObj(hay)) return typeof needle === 'string' && objField(hay, needle) !== undefined
  if (hay instanceof Lazy) return typeof needle === 'string' && hay.field(needle) !== undefined
  return equals(hay, needle)
}

function regex(src: Value, ctx: EvalCtx, flags = ''): RegExp | null {
  try {
    return new RegExp(text(src, ctx), flags)
  } catch {
    return null
  }
}

export const FUNCS: Record<string, Func> = {
  // fechas y duraciones
  now: (_a, s) => new DateV(s.ctx.now.getTime(), true),
  today: (_a, s) => new DateV(dayStart(s.ctx.now).getTime(), false),
  date: (a, s, raw) => toDate(a[0] ?? null, raw[0], s.ctx),
  duration: (a) => (a[0] instanceof Dur ? a[0] : parseDuration(String(a[0] ?? ''))),
  dur: (a) => (a[0] instanceof Dur ? a[0] : parseDuration(String(a[0] ?? ''))),
  striptime: (a) => (a[0] instanceof DateV ? new DateV(dayStart(a[0].date).getTime(), false) : null),
  dateformat: (a, s) => (a[0] instanceof DateV ? formatDate(a[0].date, luxonToMoment(text(a[1], s.ctx)), s.ctx.lang) : null),
  localtime: (a) => a[0] ?? null,
  // conversión y tipos
  number: (a) => {
    const v = a[0] ?? null
    if (typeof v === 'boolean') return v ? 1 : 0
    if (v instanceof DateV) return v.ms
    if (v instanceof Dur) return v.approx
    if (typeof v === 'string') {
      const m = /-?\d+(\.\d+)?/.exec(v)
      return m ? Number(m[0]) : null
    }
    return num(v)
  },
  string: (a, s) => text(a[0], s.ctx),
  typeof: (a) => typeOf(a[0] ?? null),
  list: (a) => (a.length === 1 && Array.isArray(a[0]) ? a[0] : a),
  array: (a) => a,
  object: (a) => {
    const o: Obj = {}
    for (let i = 0; i + 1 < a.length; i += 2) o[String(a[i])] = a[i + 1]
    return o
  },
  link: (a, s) => {
    const v = a[0] ?? null
    if (v instanceof Link) return a[1] ? new Link(v.target, v.path, String(a[1])) : v
    if (v instanceof Lazy) {
      const path = v.field('path')
      return typeof path === 'string' ? new Link(path, path, a[1] ? text(a[1], s.ctx) : null) : null
    }
    const target = text(v, s.ctx)
    return new Link(target, s.ctx.resolve(target, s.ctx.from), a[1] ? text(a[1], s.ctx) : null)
  },
  elink: (a, s) => text(a[1] ?? a[0], s.ctx),
  file: (a, s) => {
    const v = a[0] ?? null
    const path = v instanceof Link ? v.path : typeof v === 'string' ? (s.ctx.resolve(v, s.ctx.from) ?? v) : null
    return path ? s.ctx.file(path) : null
  },
  image: (a, s) => text(a[0], s.ctx),
  icon: (a, s) => text(a[0], s.ctx),
  html: (a, s) => text(a[0], s.ctx),
  escapehtml: (a, s) => text(a[0], s.ctx),
  meta: (a) => {
    const v = a[0]
    if (!(v instanceof Link)) return null
    return { path: v.path ?? v.target, display: v.display, embed: v.embed, type: 'file', subpath: splitWikiTarget(v.target)[1] || null }
  },
  // lógica
  if: (a) => (truthy(a[0] ?? null) ? (a[1] ?? null) : (a[2] ?? null)),
  choice: (a) => (truthy(a[0] ?? null) ? (a[1] ?? null) : (a[2] ?? null)),
  default: (a) => {
    const v = a[0] ?? null
    if (Array.isArray(v)) return v.map((x) => (x === null ? (a[1] ?? null) : x))
    return v === null ? (a[1] ?? null) : v
  },
  ldefault: (a) => (a[0] === null || a[0] === undefined ? (a[1] ?? null) : a[0]),
  nonnull: (a) => flatArgs(a).filter((x) => x !== null),
  firstvalue: (a) => flatArgs(a).find((x) => x !== null) ?? null,
  all: (a) => (a.length === 2 && a[1] instanceof Fn ? (Array.isArray(a[0]) ? a[0] : []).every((x) => truthy((a[1] as Fn).call([x]))) : flatArgs(a).every(truthy)),
  any: (a) => (a.length === 2 && a[1] instanceof Fn ? (Array.isArray(a[0]) ? a[0] : []).some((x) => truthy((a[1] as Fn).call([x]))) : flatArgs(a).some(truthy)),
  none: (a) => (a.length === 2 && a[1] instanceof Fn ? !(Array.isArray(a[0]) ? a[0] : []).some((x) => truthy((a[1] as Fn).call([x]))) : !flatArgs(a).some(truthy)),
  // números
  min: (a) => flatArgs(a).filter((x) => x !== null).reduce<Value>((m, x) => (m === null || compare(x, m) < 0 ? x : m), null),
  max: (a) => flatArgs(a).filter((x) => x !== null).reduce<Value>((m, x) => (m === null || compare(x, m) > 0 ? x : m), null),
  sum: (a) => flatArgs(a).reduce<number>((t, x) => t + (num(x) ?? 0), 0),
  product: (a) => flatArgs(a).reduce<number>((t, x) => t * (num(x) ?? 1), 1),
  average: (a) => {
    const xs = flatArgs(a).map(num).filter((x): x is number => x !== null)
    return xs.length ? xs.reduce((t, x) => t + x, 0) / xs.length : null
  },
  round: (a) => {
    const x = num(a[0] ?? null)
    const f = 10 ** (num(a[1] ?? null) ?? 0)
    return x === null ? null : Math.round(x * f) / f
  },
  trunc: (a) => (num(a[0] ?? null) === null ? null : Math.trunc(num(a[0])!)),
  floor: (a) => (num(a[0] ?? null) === null ? null : Math.floor(num(a[0])!)),
  ceil: (a) => (num(a[0] ?? null) === null ? null : Math.ceil(num(a[0])!)),
  abs: (a) => (num(a[0] ?? null) === null ? null : Math.abs(num(a[0])!)),
  // listas
  length: (a) => {
    const v = a[0] ?? null
    if (Array.isArray(v) || typeof v === 'string') return v.length
    if (isObj(v)) return Object.keys(v).length
    return v === null ? 0 : 1
  },
  contains: (a) => containsDeep(a[0] ?? null, a[1] ?? null, 'sub'),
  icontains: (a) => containsDeep(a[0] ?? null, a[1] ?? null, 'ci'),
  econtains: (a) => containsDeep(a[0] ?? null, a[1] ?? null, 'exact'),
  containsword: (a, s) => new RegExp(`(^|[^\\p{L}\\p{N}])${text(a[1], s.ctx).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'iu').test(text(a[0], s.ctx)),
  filter: (a) => (Array.isArray(a[0]) && a[1] instanceof Fn ? a[0].filter((x) => truthy((a[1] as Fn).call([x]))) : null),
  map: (a) => (Array.isArray(a[0]) && a[1] instanceof Fn ? a[0].map((x) => (a[1] as Fn).call([x])) : null),
  reduce: (a) => (Array.isArray(a[0]) && a[1] instanceof Fn ? a[0].reduce<Value>((acc, x) => (a[1] as Fn).call([acc, x]), a[2] ?? null) : null),
  flat: (a) => (Array.isArray(a[0]) ? (a[0].flat((num(a[1] ?? null) ?? 1) as 1) as Value[]) : (a[0] ?? null)),
  join: (a, s) => (Array.isArray(a[0]) ? a[0].map((x) => text(x, s.ctx)).join(a[1] === undefined ? ', ' : text(a[1], s.ctx)) : text(a[0], s.ctx)),
  sort: (a) => (Array.isArray(a[0]) ? [...a[0]].sort(a[1] instanceof Fn ? (x, y) => compare((a[1] as Fn).call([x]), (a[1] as Fn).call([y])) : compare) : (a[0] ?? null)),
  reverse: (a) => (Array.isArray(a[0]) ? [...a[0]].reverse() : typeof a[0] === 'string' ? [...a[0]].reverse().join('') : (a[0] ?? null)),
  unique: (a) => (Array.isArray(a[0]) ? a[0].filter((x, i, xs) => xs.findIndex((y) => equals(x, y)) === i) : (a[0] ?? null)),
  slice: (a) => (Array.isArray(a[0]) || typeof a[0] === 'string' ? a[0].slice(num(a[1] ?? null) ?? 0, a[2] === undefined ? undefined : (num(a[2]) ?? undefined)) : null),
  minby: (a) => (Array.isArray(a[0]) && a[1] instanceof Fn ? a[0].reduce<Value>((m, x) => (m === null || compare((a[1] as Fn).call([x]), (a[1] as Fn).call([m])) < 0 ? x : m), null) : null),
  maxby: (a) => (Array.isArray(a[0]) && a[1] instanceof Fn ? a[0].reduce<Value>((m, x) => (m === null || compare((a[1] as Fn).call([x]), (a[1] as Fn).call([m])) > 0 ? x : m), null) : null),
  extract: (a) => {
    const o = a[0]
    if (!isObj(o)) return null
    return Object.fromEntries(a.slice(1).map((k) => [String(k), objField(o, String(k)) ?? null]))
  },
  // texto
  lower: (a, s) => text(a[0], s.ctx).toLowerCase(),
  upper: (a, s) => text(a[0], s.ctx).toUpperCase(),
  replace: (a, s) => text(a[0], s.ctx).split(text(a[1], s.ctx)).join(text(a[2], s.ctx)),
  regextest: (a, s) => regex(a[0] ?? null, s.ctx)?.test(text(a[1], s.ctx)) ?? false,
  regexmatch: (a, s) => {
    const r = regex(a[0] ?? null, s.ctx)
    return r ? new RegExp(`^(?:${r.source})$`).test(text(a[1], s.ctx)) : false
  },
  regexreplace: (a, s) => {
    const r = regex(a[1] ?? null, s.ctx, 'g')
    return r ? text(a[0], s.ctx).replace(r, text(a[2], s.ctx)) : text(a[0], s.ctx)
  },
  startswith: (a, s) => text(a[0], s.ctx).startsWith(text(a[1], s.ctx)),
  endswith: (a, s) => text(a[0], s.ctx).endsWith(text(a[1], s.ctx)),
  split: (a, s) => {
    const r = regex(a[1] ?? null, s.ctx)
    const parts = r ? text(a[0], s.ctx).split(r) : [text(a[0], s.ctx)]
    return a[2] === undefined ? parts : parts.slice(0, num(a[2]) ?? undefined)
  },
  substring: (a, s) => text(a[0], s.ctx).slice(num(a[1] ?? null) ?? 0, a[2] === undefined ? undefined : (num(a[2]) ?? undefined)),
  truncate: (a, s) => {
    const t = text(a[0], s.ctx)
    const n = num(a[1] ?? null) ?? t.length
    const suffix = a[2] === undefined ? '...' : text(a[2], s.ctx)
    return t.length > n ? t.slice(0, Math.max(0, n - suffix.length)) + suffix : t
  },
  padleft: (a, s) => text(a[0], s.ctx).padStart(num(a[1] ?? null) ?? 0, a[2] === undefined ? ' ' : text(a[2], s.ctx)),
  padright: (a, s) => text(a[0], s.ctx).padEnd(num(a[1] ?? null) ?? 0, a[2] === undefined ? ' ' : text(a[2], s.ctx)),
}

/** Atajo para pruebas y fórmulas sueltas. */
export function evalString(src: string, scope: Scope): Value {
  return evaluate(parseExpr(src, scope.ctx.dialect), scope)
}

