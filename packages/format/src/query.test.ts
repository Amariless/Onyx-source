import { describe, expect, it } from 'vitest'
import {
  addBaseView,
  addCard,
  compare,
  Dataset,
  DateV,
  displayValue,
  editCard,
  equals,
  evaluate,
  Link,
  moveCard,
  newBaseText,
  newKanbanText,
  parseBase,
  parseDql,
  parseDuration,
  parseExpr,
  parseKanban,
  parseTasksQuery,
  renameLane,
  runBase,
  runDql,
  runTasksQuery,
  serializeKanban,
  setBaseIn,
  toggleCard,
  propertyType,
  coerceProperty,
  type NoteRecord,
  type TaskInfo,
  type Value,
} from './index'

const NOW = new Date(2026, 9, 22, 10, 0) // jueves 22 oct 2026

function rec(path: string, frontmatter: Record<string, unknown> = {}, extra: Partial<NoteRecord> = {}): NoteRecord {
  return {
    path,
    size: 100,
    ctime: new Date(2026, 0, 1).getTime(),
    mtime: new Date(2026, 9, 1).getTime(),
    frontmatter,
    fields: [],
    tags: [],
    links: [],
    ...extra,
  }
}

function task(path: string, line: number, text: string, extra: Partial<TaskInfo> = {}): TaskInfo {
  return {
    path,
    line,
    status: ' ',
    done: false,
    text,
    raw: `- [ ] ${text}`,
    due: null,
    scheduled: null,
    start: null,
    created: null,
    done_date: null,
    cancelled_date: null,
    priority: null,
    recurrence: null,
    ...extra,
  }
}

const RECORDS: NoteRecord[] = [
  rec('Libros/Dune.md', { autor: 'Frank Herbert', estado: 'leído', paginas: 600, precio: 30, 'Fecha de inicio': '2026-01-05' }, { tags: ['libro', 'scifi'] }),
  rec('Libros/Neuromante.md', { autor: 'William Gibson', estado: 'pendiente', paginas: 300, precio: 15 }, { tags: ['libro/ciberpunk'] }),
  rec('Libros/Solaris.md', { autor: '[[Stanisław Lem]]', estado: 'leyendo', paginas: 200 }, { tags: ['libro'], links: [{ target: 'Stanisław Lem', path: 'Autores/Stanisław Lem.md', embed: false }] }),
  rec('Autores/Stanisław Lem.md', { nacido: 1921 }),
  rec('Diario/2026-10-21.md', {}, { fields: [{ key: 'Ánimo', value: '7', line: 2 }, { key: 'lectura', value: '[[Dune]]', line: 3 }], links: [{ target: 'Dune', path: 'Libros/Dune.md', embed: false }] }),
  rec('Proyecto.md', { tags: ['proyecto'], due: '2026-10-30' }, { tags: ['proyecto'] }),
  rec('_onyx/assets/images/portada.png', {}, { size: 2048 }),
]

const TASKS: TaskInfo[] = [
  task('Proyecto.md', 3, 'Escribir informe', { due: '2026-10-21', priority: 'high', raw: '- [ ] Escribir informe ⏫ 📅 2026-10-21 #trabajo' }),
  task('Proyecto.md', 4, 'Llamar a Ana', { due: '2026-10-22' }),
  task('Proyecto.md', 5, 'Enviar factura', { status: 'x', done: true, done_date: '2026-10-20', raw: '- [x] Enviar factura ✅ 2026-10-20' }),
  task('Diario/2026-10-21.md', 7, 'Leer capítulo 3', { scheduled: '2026-10-25', recurrence: 'every week' }),
  task('Libros/Dune.md', 1, 'Comprar edición ilustrada', { priority: 'low' }),
]

const data = () => new Dataset(RECORDS, TASKS, { lang: 'es', now: NOW })

function ev(src: string, dialect: 'bases' | 'dql' = 'bases', from = 'Libros/Dune.md', vars: Record<string, Value> = {}): Value {
  const d = data()
  const row = d.byPath.get(from)!
  const scope = row.scope(d.scope(dialect, from), vars)
  return evaluate(parseExpr(src, dialect), scope)
}

describe('expresiones', () => {
  it('aritmética, precedencia y lógica', () => {
    expect(ev('1 + 2 * 3')).toBe(7)
    expect(ev('(1 + 2) * 3')).toBe(9)
    expect(ev('paginas / 2 > 250 && !false')).toBe(true)
    expect(ev('estado == "leído" || estado == "x"')).toBe(true)
    expect(ev('estado != "leído" and true', 'dql')).toBe(false)
    expect(ev('estado = "leído"', 'dql')).toBe(true)
    expect(ev('10 % 4 - -1')).toBe(3)
  })

  it('propiedades, file.* y métodos de Bases', () => {
    expect(ev('file.name')).toBe('Dune.md')
    expect(ev('file.name', 'dql')).toBe('Dune')
    expect(ev('file.folder')).toBe('Libros')
    expect(ev('file.ext')).toBe('md')
    expect(ev('file.hasTag("libro")')).toBe(true)
    expect(ev('file.hasTag("ciberpunk")')).toBe(false)
    expect(ev('file.inFolder("Libros")')).toBe(true)
    expect(ev('file.hasProperty("autor")')).toBe(true)
    expect(ev('note["Fecha de inicio"].year')).toBe(2026)
    expect(ev('autor.lower().contains("herbert")')).toBe(true)
    expect(ev('autor.split(" ").length')).toBe(2)
    expect(ev('[1, 2, 3].filter(value > 1).map(value * 10)')).toEqual([20, 30])
    expect(ev('[3, 1, 2].sort().reverse().join("-")')).toBe('3-2-1')
    expect(ev('if(paginas > 500, "largo", "corto")')).toBe('largo')
    expect(ev('(precio / paginas).round(3)')).toBe(0.05)
  })

  it('identificadores con guiones y funciones de Dataview', () => {
    const d = data()
    const row = d.byPath.get('Diario/2026-10-21.md')!
    const scope = row.scope(d.scope('dql', row.path))
    const run = (s: string) => evaluate(parseExpr(s, 'dql'), scope)
    expect(run('ánimo')).toBe(7) // campo en línea `Ánimo:: 7`, sin mayúsculas (como Dataview)
    expect(run('lectura.autor')).toBe('Frank Herbert') // el enlace se sigue hasta la nota
    expect(run('contains(list("a", "bc"), "c")')).toBe(true)
    expect(run('econtains(list("a", "bc"), "c")')).toBe(false)
    expect(run('length(filter(list(1, 2, 3, 4), (x) => x > 2))')).toBe(2)
    expect(run('default(nada, "—")')).toBe('—')
    expect(run('round(2.345, 2)')).toBe(2.35)
    expect(run('regexreplace("a1b22", "[0-9]+", "#")')).toBe('a#b#')
    expect(run('file.day')).toEqual(new DateV(new Date(2026, 9, 21).getTime(), false))
  })

  it('fechas y duraciones', () => {
    expect(ev('date(today)', 'dql')).toEqual(new DateV(new Date(2026, 9, 22).getTime(), false))
    expect(ev('date(2026-10-22) - dur(1 day)', 'dql')).toEqual(new DateV(new Date(2026, 9, 21).getTime(), false))
    expect(ev('today() + "1 week"')).toEqual(new DateV(new Date(2026, 9, 29).getTime(), false))
    expect(ev('date("2026-01-31") + "1 month"')).toEqual(new DateV(new Date(2026, 1, 28).getTime(), false))
    expect(ev('date("2026-10-30") > today()')).toBe(true)
    expect(ev('date("2026-10-22").format("dddd D [de] MMMM")')).toBe('jueves 22 de octubre')
    expect(ev('(today() - date("2026-10-20")).days')).toBe(2)
    expect(ev('note["Fecha de inicio"] < "2026-02-01"')).toBe(true)
    // un valor vacío nunca es menor ni mayor
    expect(ev('nada < today()')).toBe(false)
    expect(parseDuration('1h 30m')?.ms).toBe(5400000)
    expect(parseDuration('2 semanas')?.ms).toBe(14 * 86400000)
    expect(parseDuration('3 months')?.months).toBe(3)
    expect(parseDuration('pronto')).toBeNull()
  })

  it('comparación e igualdad de valores', () => {
    const lem = new Link('Stanisław Lem', 'Autores/Stanisław Lem.md')
    expect(equals(lem, new Link('stanisław lem', 'Autores/Stanisław Lem.md'))).toBe(true)
    expect(compare('Nota 2', 'Nota 10')).toBeLessThan(0)
    expect(compare(null, 1)).toBeLessThan(0)
    expect(displayValue([1, 'a', lem], 'es')).toBe('1, a, Stanisław Lem')
    expect(ev('autor', 'bases', 'Libros/Solaris.md')).toEqual(lem)
  })

  it('los errores de sintaxis se explican', () => {
    expect(() => parseExpr('estado ==', 'bases')).toThrow(/al final/)
    expect(() => parseExpr('"sin cerrar', 'bases')).toThrow(/sin cerrar/)
    expect(() => ev('desconocida(1)')).toThrow(/función desconocida/)
  })
})

describe('Bases (.base)', () => {
  const BASE = `# Biblioteca
filters:
  and:
    - file.hasTag("libro")
    - 'file.ext == "md"'
formulas:
  precio_pagina: precio / paginas
properties:
  note.estado:
    displayName: Estado
views:
  - type: table
    name: Todos
    order:
      - file.name
      - estado
      - formula.precio_pagina
    sort:
      - property: paginas
        direction: DESC
  - type: table
    name: Sin leer
    filters:
      not:
        - estado == "leído"
    groupBy:
      property: estado
      direction: ASC
  - type: cards
    name: Pocos
    limit: 1
`

  it('filtros, fórmulas, columnas y orden', () => {
    const cfg = parseBase(BASE)
    expect(cfg.views.map((v) => v.name)).toEqual(['Todos', 'Sin leer', 'Pocos'])
    const res = runBase(cfg, 0, data(), 'Biblioteca.base')
    expect(res.errors).toEqual([])
    expect(res.columns.map((c) => c.label)).toEqual(['file.name', 'Estado', 'formula.precio_pagina'])
    const rows = res.groups[0].rows
    expect(rows.map((r) => r.path)).toEqual(['Libros/Dune.md', 'Libros/Neuromante.md', 'Libros/Solaris.md'])
    expect(rows[0].values).toEqual(['Dune.md', 'leído', 0.05])
    expect(rows[2].values[2]).toBeNull() // Solaris no tiene precio
  })

  it('agrupación, not y límite', () => {
    const cfg = parseBase(BASE)
    const grouped = runBase(cfg, 1, data(), 'Biblioteca.base')
    expect(grouped.groups.map((g) => g.key)).toEqual(['leyendo', 'pendiente'])
    const limited = runBase(cfg, 2, data(), 'Biblioteca.base')
    expect(limited.total).toBe(3)
    expect(limited.groups[0].rows).toHaveLength(1)
  })

  it('sin filtros entran todos los archivos; los errores no rompen la vista', () => {
    const all = runBase(parseBase('views:\n  - type: table\n    name: T\n'), 0, data(), '')
    expect(all.groups[0].rows).toHaveLength(RECORDS.length)
    const bad = runBase(parseBase('filters: "estado =="\nviews:\n  - type: table\n    name: T\n'), 0, data(), '')
    expect(bad.groups[0].rows).toHaveLength(0)
    expect(bad.errors[0]).toMatch(/estado ==/)
    expect(() => parseBase('views: [a')).toThrow(/YAML inválido/)
  })

  it('this es la nota que incrusta la base', () => {
    const cfg = parseBase('filters: file.hasLink(this.file)\nviews:\n  - type: list\n    name: L\n')
    const res = runBase(cfg, 0, data(), 'Libros/Dune.md')
    expect(res.groups[0].rows.map((r) => r.path)).toEqual(['Diario/2026-10-21.md'])
  })

  it('editar la vista conserva comentarios y el resto del archivo', () => {
    let text = setBaseIn(BASE, ['views', 0, 'sort'], [{ property: 'file.name', direction: 'ASC' }])
    expect(text.startsWith('# Biblioteca\nfilters:\n  and:\n    - file.hasTag("libro")\n')).toBe(true)
    expect(parseBase(text).views[0].sort).toEqual([{ property: 'file.name', direction: 'ASC' }])
    text = addBaseView(text, { type: 'table', name: 'Nueva' })
    expect(parseBase(text).views.map((v) => v.name)).toEqual(['Todos', 'Sin leer', 'Pocos', 'Nueva'])
    const fresh = newBaseText('Tabla', 'Libros')
    expect(runBase(parseBase(fresh), 0, data(), '').groups[0].rows).toHaveLength(3)
    expect(setBaseIn('', ['views'], [])).toBe('views: []\n')
  })
})

describe('Dataview (DQL)', () => {
  const run = (src: string, from = 'Consultas.md') => runDql(parseDql(src), data(), from)

  it('TABLE con alias, FROM etiqueta, WHERE y SORT', () => {
    const res = run('TABLE autor AS "Autor", paginas\nFROM #libro\nWHERE paginas > 250\nSORT paginas DESC')
    if (res.type !== 'table') throw new Error()
    expect(res.headers).toEqual(['Autor', 'paginas'])
    expect(res.idColumn).toBe('file')
    expect(res.rows.map((r) => r.path)).toEqual(['Libros/Dune.md', 'Libros/Neuromante.md'])
    expect(res.rows[0].values).toEqual(['Frank Herbert', 600])
  })

  it('FROM carpeta, enlaces y combinaciones', () => {
    const paths = (src: string) => {
      const r = run(src)
      return r.type === 'list' ? r.items.map((i) => i.path) : []
    }
    expect(paths('LIST FROM "Libros" AND -#scifi')).toEqual(['Libros/Neuromante.md', 'Libros/Solaris.md'])
    expect(paths('LIST FROM [[Dune]]')).toEqual(['Diario/2026-10-21.md'])
    expect(paths('LIST FROM outgoing([[Solaris]])')).toEqual(['Autores/Stanisław Lem.md'])
    expect(paths('LIST FROM #proyecto OR "Autores"')).toEqual(['Autores/Stanisław Lem.md', 'Proyecto.md'])
  })

  it('LIST con expresión, WITHOUT ID, GROUP BY y FLATTEN', () => {
    const list = run('LIST autor FROM #libro WHERE autor SORT file.name')
    if (list.type !== 'list') throw new Error()
    expect(list.items.map((i) => displayValue(i.value!, 'es'))).toEqual(['Frank Herbert', 'William Gibson', 'Stanisław Lem'])
    const g = run('TABLE WITHOUT ID key AS "Estado", length(rows) AS "N", rows.file.name FROM #libro GROUP BY estado')
    if (g.type !== 'table') throw new Error()
    expect(g.idColumn).toBeNull()
    expect(g.rows.map((r) => r.values[0])).toEqual(['leído', 'leyendo', 'pendiente'])
    expect(g.rows[0].values.slice(1)).toEqual([1, ['Dune']])
    const f = run('LIST t FROM "Libros/Dune.md" FLATTEN file.tags AS t')
    if (f.type !== 'list') throw new Error()
    expect(f.items.map((i) => i.value)).toEqual(['#libro', '#scifi'])
  })

  it('TASK agrupa por nota y filtra por campos de la tarea', () => {
    const res = run('TASK WHERE !completed AND due <= date(today)')
    if (res.type !== 'task') throw new Error()
    expect(res.groups).toHaveLength(1)
    expect(res.groups[0].path).toBe('Proyecto.md')
    expect(res.groups[0].tasks.map((t) => t.text)).toEqual(['Escribir informe', 'Llamar a Ana'])
  })

  it('errores claros', () => {
    expect(() => parseDql('SELECT * FROM x')).toThrow(/TABLE, LIST o TASK/)
    expect(() => parseDql('LIST WHERE')).toThrow()
    expect(() => run('CALENDAR file.ctime')).toThrow(/CALENDAR/)
  })
})

describe('consultas de Tasks', () => {
  const run = (src: string) => {
    const q = parseTasksQuery(src, NOW)
    return { q, ...runTasksQuery(q, TASKS) }
  }
  const texts = (src: string) => run(src).groups.flatMap((g) => g.tasks.map((t) => t.text))

  it('estado, fechas y orden por defecto', () => {
    expect(texts('not done\ndue before tomorrow')).toEqual(['Escribir informe', 'Llamar a Ana'])
    expect(texts('done')).toEqual(['Enviar factura'])
    expect(texts('not done\nhappens this week')).toEqual(['Escribir informe', 'Llamar a Ana', 'Leer capítulo 3'])
    expect(texts('due on 2026-10-22')).toEqual(['Llamar a Ana'])
    expect(texts('not done\nno due date')).toEqual(['Leer capítulo 3', 'Comprar edición ilustrada'])
  })

  it('texto, etiquetas, prioridad y booleanos', () => {
    expect(texts('path includes libros')).toEqual(['Comprar edición ilustrada'])
    expect(texts('tag includes #trabajo')).toEqual(['Escribir informe'])
    expect(texts('priority is above medium')).toEqual(['Escribir informe'])
    expect(texts('(priority is low) OR (is recurring)')).toEqual(['Leer capítulo 3', 'Comprar edición ilustrada'])
    expect(texts('NOT (path includes Proyecto)')).toEqual(['Leer capítulo 3', 'Comprar edición ilustrada'])
    expect(texts('description regex matches /^L/')).toEqual(['Llamar a Ana', 'Leer capítulo 3'])
  })

  it('sort, group, limit y errores', () => {
    expect(texts('not done\nsort by description reverse\nlimit 2')).toEqual(['Llamar a Ana', 'Leer capítulo 3'])
    const g = run('not done\ngroup by filename')
    expect(g.groups.map((x) => x.titles[0])).toEqual(['2026-10-21', 'Dune', 'Proyecto'])
    expect(g.total).toBe(4)
    const bad = run('due someday\nnot done')
    expect(bad.q.errors).toEqual(['due someday'])
    expect(bad.total).toBe(4)
  })
})

describe('Kanban', () => {
  const BOARD = `## Pendiente

- [ ] Escribir el capítulo 2
- [ ] Revisar [[Notas de clase]]
    con calma

## En curso

## Hecho

**Complete**
- [x] Capítulo 1


%% kanban:settings
\`\`\`
{"kanban-plugin":"basic"}
\`\`\`
%%`

  it('se lee y se reescribe byte a byte', () => {
    const b = parseKanban(BOARD)
    expect(b.lanes.map((l) => l.title)).toEqual(['Pendiente', 'En curso', 'Hecho'])
    expect(b.lanes[0].cards.map((c) => c.text)).toEqual(['Escribir el capítulo 2', 'Revisar [[Notas de clase]]\ncon calma'])
    expect(b.lanes[2].complete).toBe(true)
    expect(b.lanes[2].cards[0].checked).toBe(true)
    expect(serializeKanban(b)).toBe(BOARD)
    const crlf = BOARD.replace(/\n/g, '\r\n')
    expect(serializeKanban(parseKanban(crlf))).toBe(crlf)
  })

  it('mover a la columna de terminadas marca la tarjeta; solo cambian sus líneas', () => {
    const moved = serializeKanban(moveCard(parseKanban(BOARD), [0, 0], [2, 1]))
    expect(moved).toContain('- [x] Capítulo 1\n- [x] Escribir el capítulo 2\n')
    expect(moved.startsWith('## Pendiente\n\n- [ ] Revisar [[Notas de clase]]\n    con calma\n\n## En curso')).toBe(true)
    expect(moved.endsWith('%% kanban:settings\n```\n{"kanban-plugin":"basic"}\n```\n%%')).toBe(true)
    const back = serializeKanban(moveCard(parseKanban(moved), [2, 1], [1, 0]))
    expect(back).toContain('## En curso\n\n- [ ] Escribir el capítulo 2\n')
  })

  it('añadir, editar, marcar y renombrar', () => {
    let b = addCard(parseKanban(BOARD), 1, 'Nueva idea')
    b = editCard(b, 0, 1, 'Revisar apuntes')
    b = toggleCard(b, 0, 0)
    b = renameLane(b, 1, 'Haciendo')
    const out = serializeKanban(b)
    expect(out).toContain('## Haciendo\n\n- [ ] Nueva idea\n')
    expect(out).toContain('- [x] Escribir el capítulo 2\n- [ ] Revisar apuntes\n\n## Haciendo')
    const fresh = newKanbanText(['Pendiente', 'Hecho'], 'Hecho')
    const body = fresh.slice(fresh.indexOf('---\n\n', 4) + 5)
    expect(parseKanban(body).lanes.map((l) => [l.title, l.complete])).toEqual([
      ['Pendiente', false],
      ['Hecho', true],
    ])
  })
})

describe('propiedades', () => {
  it('tipos como Obsidian y conversión', () => {
    expect(propertyType('tags', 'x')).toBe('tags')
    expect(propertyType('fecha', '2026-10-22')).toBe('date')
    expect(propertyType('hora', '2026-10-22T10:00')).toBe('datetime')
    expect(propertyType('hecho', true)).toBe('checkbox')
    expect(propertyType('n', 3)).toBe('number')
    expect(propertyType('lista', ['a'])).toBe('multitext')
    expect(propertyType('fecha', '2026-10-22', { fecha: 'text' })).toBe('text')
    expect(coerceProperty('a, b', 'multitext')).toEqual(['a', 'b'])
    expect(coerceProperty(['x', 'y'], 'text')).toBe('x, y')
    expect(coerceProperty('12', 'number')).toBe(12)
    expect(coerceProperty('2026-10-22T09:00', 'date')).toBe('2026-10-22')
  })
})
