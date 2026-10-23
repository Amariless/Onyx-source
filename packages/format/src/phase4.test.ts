import { describe, expect, it } from 'vitest'
import { noteSection } from './transclusion'
import { openMarkdown, parseMarkdown, serializeMarkdown } from './index'

const roundTrip = (md: string) => {
  const { doc, source } = openMarkdown(md)
  return serializeMarkdown(doc, source)
}

describe('fórmulas en línea como Obsidian', () => {
  it('$x$ es fórmula', () => {
    const p = parseMarkdown('Sea $x^2 + 1$ y $$y$$.').content[0]
    expect(p.content?.filter((n) => n.type === 'rawInline').map((n) => n.attrs?.source)).toEqual(['$x^2 + 1$', '$$y$$'])
  })
  it('precios y $ sueltos siguen siendo texto', () => {
    for (const md of ['cuesta $5 y $10', 'de $ 3 a $ 4', 'a $x $ b', 'entre $a$1 y']) {
      const p = parseMarkdown(md).content[0]
      expect(p.content?.some((n) => n.type === 'rawInline'), md).toBe(false)
      expect(p.content?.map((n) => n.text).join(''), md).toBe(md)
    }
  })
  it('tras enmascarar un $ el siguiente puede abrir fórmula', () => {
    const p = parseMarkdown('cuesta $5 y luego $z$').content[0]
    expect(p.content?.filter((n) => n.type === 'rawInline').map((n) => n.attrs?.source)).toEqual(['$z$'])
  })
  it('escapes de LaTeX intactos y disco idéntico', () => {
    for (const md of ['Conjunto $\\{a, b\\}$ y $a\\_1$.\n', 'cuesta $5 y $10\n', 'x $$\\frac{1}{2}$$ y\n']) {
      expect(roundTrip(md)).toBe(md)
    }
    expect(parseMarkdown('$\\{a\\}$').content[0].content?.[0].attrs?.display).toBe('\\{a\\}')
  })
})

describe('ids de bloque', () => {
  it('^id al final de un párrafo no se ve pero se conserva', () => {
    const p = parseMarkdown('Una idea importante ^idea-1').content[0]
    expect(p.content?.at(-1)).toEqual({ type: 'rawInline', attrs: { kind: 'blockId', source: '^idea-1', display: '' } })
    expect(roundTrip('Una idea importante ^idea-1\n')).toBe('Una idea importante ^idea-1\n')
  })
  it('x^2 en medio del texto no es un id', () => {
    const p = parseMarkdown('x^2 vale ^ 3').content[0]
    expect(p.content?.some((n) => n.type === 'rawInline')).toBe(false)
  })
})

describe('transclusión ![[nota#sección]]', () => {
  const body = [
    'Intro',
    '',
    '# Uno',
    '',
    'texto uno',
    '',
    '## Uno A',
    '',
    'detalle ^det',
    '',
    '# Dos',
    '',
    '- a',
    '- b ^bb',
    '  - hijo',
    '- c',
    '',
    '| t |',
    '| - |',
    '| x |',
    '',
    '^tabla',
  ].join('\n')
  it('nota entera', () => expect(noteSection(body, '')).toBe(body))
  it('sección hasta el siguiente título de su nivel', () => {
    expect(noteSection(body, 'Uno')).toBe('# Uno\n\ntexto uno\n\n## Uno A\n\ndetalle ^det')
    expect(noteSection(body, 'uno a')).toBe('## Uno A\n\ndetalle ^det')
  })
  it('camino de títulos', () => {
    expect(noteSection(body, 'Uno#Uno A')).toBe('## Uno A\n\ndetalle ^det')
    expect(noteSection(body, 'Dos#Uno A')).toBeNull()
  })
  it('bloques por id', () => {
    expect(noteSection(body, '^det')).toBe('detalle ^det')
    expect(noteSection(body, '^bb')).toBe('- b ^bb\n  - hijo')
    expect(noteSection(body, '^tabla')).toBe('| t |\n| - |\n| x |')
    expect(noteSection(body, '^nada')).toBeNull()
  })
})

describe('columnas (multi-column de MCL)', () => {
  it('se leen como callouts anidados y se reescriben legibles', () => {
    const md = '> [!multi-column]\n>\n>> [!blank]\n>> izquierda\n>\n>> [!note] Derecha\n>> texto\n'
    expect(roundTrip(md)).toBe(md)
    const doc = parseMarkdown(md)
    const cols = doc.content[0]
    expect(cols.type).toBe('callout')
    expect(cols.attrs?.variant).toBe('multi-column')
    expect(cols.content?.map((c) => [c.type, c.attrs?.variant])).toEqual([
      ['callout', 'blank'],
      ['callout', 'note'],
    ])
    const fresh = serializeMarkdown(doc)
    expect(parseMarkdown(fresh)).toEqual(doc)
  })
  it('columnas vacías nuevas sobreviven al guardar', () => {
    const col = { type: 'callout', attrs: { variant: 'blank', fold: null, title: null }, content: [{ type: 'paragraph', content: [] }] }
    const doc = { type: 'doc' as const, content: [{ type: 'callout', attrs: { variant: 'multi-column', fold: null, title: null }, content: [col, col] }] }
    const md = serializeMarkdown(doc)
    expect(parseMarkdown(md).content[0].content?.length).toBe(2)
  })
})
