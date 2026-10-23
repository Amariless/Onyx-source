import { describe, expect, it } from 'vitest'
import type { NoteRecord } from '@onyx/format'
import { buildGraph } from './graph'

function rec(path: string, links: [string, string | null][] = [], tags: string[] = []): NoteRecord {
  return {
    path,
    size: 0,
    ctime: 0,
    mtime: 0,
    frontmatter: {},
    fields: [],
    tags,
    links: links.map(([target, p]) => ({ target, path: p, embed: false })),
  }
}

const records = [
  rec('A.md', [['B', 'B.md'], ['foto.png', '_onyx/assets/images/foto.png'], ['Falta', null]], ['idea']),
  rec('B.md', [['A', 'A.md'], ['C', 'C.md']]),
  rec('C.md', [['D', 'D.md']]),
  rec('D.md'),
  rec('Sola.md'),
  rec('Plantillas/P.md', [['A', 'A.md']]),
]
const base = { tags: false, attachments: false, orphans: false, missing: false }

describe('grafo', () => {
  it('notas y enlaces sin repetir aristas (A↔B cuenta una vez)', () => {
    const g = buildGraph(records, { ...base, exclude: (p) => p.startsWith('Plantillas/') })
    expect(g.nodes.map((n) => n.id).sort()).toEqual(['A.md', 'B.md', 'C.md', 'D.md'])
    expect(g.links).toHaveLength(3)
    expect(g.nodes.find((n) => n.id === 'B.md')?.degree).toBe(2)
  })
  it('huérfanas, etiquetas, adjuntos y notas sin crear según las opciones', () => {
    const g = buildGraph(records, { tags: true, attachments: true, orphans: true, missing: true })
    const kinds = Object.fromEntries(g.nodes.map((n) => [n.id, n.kind]))
    expect(kinds['Sola.md']).toBe('note')
    expect(kinds['#idea']).toBe('tag')
    expect(kinds['_onyx/assets/images/foto.png']).toBe('file')
    expect(kinds['missing:falta']).toBe('missing')
  })
  it('grafo local por profundidad', () => {
    const g1 = buildGraph(records, { ...base, local: { path: 'D.md', depth: 1 } })
    expect(g1.nodes.map((n) => n.id).sort()).toEqual(['C.md', 'D.md'])
    const g2 = buildGraph(records, { ...base, local: { path: 'D.md', depth: 2 } })
    expect(g2.nodes.map((n) => n.id).sort()).toEqual(['B.md', 'C.md', 'D.md'])
    const solo = buildGraph(records, { ...base, local: { path: 'Sola.md', depth: 1 } })
    expect(solo.nodes.map((n) => n.id)).toEqual(['Sola.md'])
  })
})
