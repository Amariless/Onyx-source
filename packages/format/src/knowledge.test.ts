import { describe, expect, it } from 'vitest'
import { addMonths, formatDate, isoDate, parseIsoDate } from './dates'
import { expandTemplate } from './templates'
import { hasTasksMeta, nextOccurrence, parseTaskMeta, toggleTaskLine } from './tasks'
import { ancestorsOf, buildPageTree, childFolderOf } from './tree'
import { dailyNotePath, dateOfDailyNote, resolveVaultConfig } from './vaultConfig'

const d = (s: string, h = 0, m = 0) => {
  const x = parseIsoDate(s)!
  x.setHours(h, m)
  return x
}

describe('fechas con formato moment', () => {
  it('tokens habituales en es y en', () => {
    const date = d('2026-10-22', 9, 5)
    expect(formatDate(date, 'YYYY-MM-DD')).toBe('2026-10-22')
    expect(formatDate(date, 'dddd D [de] MMMM [de] YYYY', 'es')).toBe('jueves 22 de octubre de 2026')
    expect(formatDate(date, 'dddd, MMMM Do YYYY', 'en')).toBe('Thursday, October 22nd YYYY'.replace('YYYY', '2026'))
    expect(formatDate(date, 'YYYY/MM/[W]WW', 'es')).toBe('2026/10/W43')
    expect(formatDate(date, 'HH:mm h:mm A ddd MMM YY Q')).toBe('09:05 9:05 AM jue. oct. 26 4')
    expect(formatDate(d('2026-01-01'), 'GGGG-[W]WW')).toBe('2026-W01')
    expect(formatDate(d('2027-01-01'), 'GGGG-[W]WW')).toBe('2026-W53')
  })
  it('sumar meses no desborda', () => {
    expect(isoDate(addMonths(d('2026-01-31'), 1))).toBe('2026-02-28')
    expect(isoDate(addMonths(d('2028-01-31'), 1))).toBe('2028-02-29')
    expect(parseIsoDate('2026-02-30')).toBeNull()
  })
})

describe('plantillas', () => {
  const ctx = { title: 'Reunión', path: 'Trabajo/Reunión.md', now: d('2026-10-22', 14, 30), lang: 'es' as const }
  it('variables de Templates (core)', () => {
    const out = expandTemplate('# {{title}}\n{{date}} {{time}} {{date:dddd}} {{ DATE : YYYY }}', ctx)
    expect(out.text).toBe('# Reunión\n2026-10-22 14:30 jueves 2026')
  })
  it('funciones de Templater sin ejecutar JS', () => {
    const tpl = [
      '<% tp.file.title %>',
      '<% tp.date.now("YYYY-MM-DD", 7) %>',
      '<% tp.date.now("YYYY-MM-DD", "P-1D") %>',
      '<%- tp.date.tomorrow() -%>',
      "<% tp.date.yesterday('D/M') %>",
      '<% tp.date.weekday("YYYY-MM-DD", 0) %>',
      '<% tp.file.folder() %> <% tp.file.folder(true) %> <% tp.file.path(true) %>',
      'antes <% tp.file.cursor() %>después',
      '<%* tR += "js" %> <% tp.system.prompt("x") %> <% tp.date.now(foo) %>',
    ].join('\n')
    const out = expandTemplate(tpl, ctx)
    expect(out.text.split('\n')).toEqual([
      'Reunión',
      '2026-10-29',
      '2026-10-21',
      '2026-10-23',
      '21/10',
      '2026-10-19',
      'Trabajo Trabajo Trabajo/Reunión.md',
      'antes después',
      '<%* tR += "js" %> <% tp.system.prompt("x") %> <% tp.date.now(foo) %>',
    ])
    expect(out.text.slice(out.cursor!)).toMatch(/^después/)
  })
})

describe('tareas (formato Tasks)', () => {
  const today = '2026-10-22'
  it('lee los metadatos', () => {
    const m = parseTaskMeta('Pagar ⏫ 🔁 every month 📅 2026-10-30 ⏳ 2026-10-28')
    expect(m).toEqual({ dates: { due: '2026-10-30', scheduled: '2026-10-28' }, priority: 'high', recurrence: 'every month' })
    expect(hasTasksMeta('leche')).toBe(false)
    expect(hasTasksMeta('leche 🔼')).toBe(true)
  })
  it('una casilla normal no recibe metadatos', () => {
    expect(toggleTaskLine('- [ ] leche', today)).toEqual(['- [x] leche'])
    expect(toggleTaskLine('- [x] leche', today)).toEqual(['- [ ] leche'])
  })
  it('completar añade ✅ y desmarcar lo quita', () => {
    expect(toggleTaskLine('  - [ ] Informe 📅 2026-10-25', today)).toEqual(['  - [x] Informe 📅 2026-10-25 ✅ 2026-10-22'])
    expect(toggleTaskLine('> - [x] Informe 📅 2026-10-25 ✅ 2026-10-22\r', today)).toEqual(['> - [ ] Informe 📅 2026-10-25\r'])
  })
  it('una recurrente crea la siguiente encima', () => {
    expect(toggleTaskLine('- [ ] Luz 🔁 every month 📅 2026-01-31 ⏳ 2026-01-29', today)).toEqual([
      '- [ ] Luz 🔁 every month 📅 2026-02-28 ⏳ 2026-02-28'.replace('⏳ 2026-02-28', '⏳ 2026-02-28'),
      '- [x] Luz 🔁 every month 📅 2026-01-31 ⏳ 2026-01-29 ✅ 2026-10-22',
    ])
    expect(nextOccurrence('Regar 🔁 every 3 days when done 📅 2026-10-01 ➕ 2026-09-01', today)).toBe(
      'Regar 🔁 every 3 days when done 📅 2026-10-25 ➕ 2026-10-22',
    )
    expect(nextOccurrence('Raro 🔁 every full moon 📅 2026-10-01', today)).toBeNull()
  })
})

describe('árbol de páginas', () => {
  const notes = [
    'Proyecto.md',
    'Proyecto/Tarea 2.md',
    'Proyecto/Tarea 10.md',
    'Area/Area.md',
    'Area/Hija.md',
    'Suelta/x.md',
    'Inbox.md',
  ]
  const tree = buildPageTree(notes)
  it('fusiona carpetas con su nota (fuera y dentro)', () => {
    const shape = (nodes: ReturnType<typeof buildPageTree>): unknown =>
      nodes.map((n) => (n.children.length ? { [`${n.name}${n.path ? '' : '/'}`]: shape(n.children) } : n.name))
    expect(shape(tree)).toEqual([
      { Area: ['Hija'] },
      'Inbox',
      { Proyecto: ['Tarea 2', 'Tarea 10'] },
      { 'Suelta/': ['x'] },
    ])
  })
  it('una base de datos es la página de su carpeta de filas', () => {
    const t = buildPageTree(['Libros.base', 'Libros/Dune.md', 'Manual.pdf'])
    expect(t.map((n) => [n.name, n.path, n.children.map((c) => c.name)])).toEqual([
      ['Libros', 'Libros.base', ['Dune']],
      ['Manual', 'Manual.pdf', []],
    ])
  })
  it('carpeta de subpáginas y ancestros', () => {
    expect(childFolderOf('Proyecto.md', tree)).toBe('Proyecto')
    expect(childFolderOf('Area/Area.md', tree)).toBe('Area')
    expect(childFolderOf('Inbox.md', tree)).toBe('Inbox')
    expect(childFolderOf('Area/Hija.md', tree)).toBe('Area/Hija')
    expect(ancestorsOf(tree, 'Proyecto/Tarea 2.md')).toEqual(['Proyecto'])
  })
})

describe('configuración del vault', () => {
  it('Obsidian manda; si no, Onyx; si no, por defecto', () => {
    const none = resolveVaultConfig(null, 'es')
    expect(none.daily).toEqual({ folder: 'Diario', format: 'YYYY-MM-DD', template: '' })
    expect(none.templates.folder).toBe('Plantillas')
    const obs = resolveVaultConfig(
      {
        onyx: { daily: { folder: 'X' } },
        daily_notes: { folder: '/Journal/', format: 'YYYY/MM/DD', template: 'Templates/Daily.md' },
        templates: null,
        templater: { templates_folder: 'tpl' },
        types: null,
        appearance: null,
      },
      'es',
    )
    expect(obs.daily).toEqual({ folder: 'Journal', format: 'YYYY/MM/DD', template: 'Templates/Daily' })
    expect(obs.dailySource).toBe('obsidian')
    expect(obs.templates.folder).toBe('tpl')
    const onyx = resolveVaultConfig({ onyx: { daily: { folder: 'D' } }, daily_notes: null, templates: null, templater: null, types: null, appearance: null }, 'en')
    expect(onyx.daily.folder).toBe('D')
    expect(onyx.dailySource).toBe('onyx')
  })
  it('ruta de la nota diaria y su fecha', () => {
    const cfg = { folder: 'Diario', format: 'YYYY/MM/dddd D', template: '' }
    const path = dailyNotePath(d('2026-10-22'), cfg, 'es')
    expect(path).toBe('Diario/2026/10/jueves 22.md')
    expect(isoDate(dateOfDailyNote(path, cfg, 'es', d('2026-12-01'))!)).toBe('2026-10-22')
    expect(dateOfDailyNote('Otra.md', cfg, 'es')).toBeNull()
  })
})
