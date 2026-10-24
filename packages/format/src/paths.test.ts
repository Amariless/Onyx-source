import { describe, expect, it } from 'vitest'
import { relativeTo, resolveFrom, noteName } from './paths'

describe('rutas', () => {
  it('relativa desde la raíz y desde subcarpetas', () => {
    expect(relativeTo('nota.md', '_onyx/assets/images/a.png')).toBe('_onyx/assets/images/a.png')
    expect(relativeTo('sub/nota.md', '_onyx/assets/images/a.png')).toBe('../_onyx/assets/images/a.png')
    expect(relativeTo('a/b/nota.md', 'a/c/x.png')).toBe('../c/x.png')
    expect(relativeTo('a/nota.md', 'a/x.png')).toBe('x.png')
  })

  it('resuelve relativas, codificadas y externas', () => {
    expect(resolveFrom('sub/nota.md', '../_onyx/assets/images/a%20b.png')).toBe('_onyx/assets/images/a b.png')
    expect(resolveFrom('nota.md', '_onyx/x.png')).toBe('_onyx/x.png')
    expect(resolveFrom('sub/n.md', '/_onyx/x.png')).toBe('_onyx/x.png')
    expect(resolveFrom('n.md', 'https://x.com/a.png')).toBeNull()
    expect(resolveFrom('n.md', '../../fuera.png')).toBeNull()
  })

  it('ida y vuelta', () => {
    for (const [note, target] of [
      ['n.md', 'a/b.png'],
      ['x/y/n.md', '_onyx/assets/docs/c d.pdf'],
      ['x/n.md', 'x/z/w.png'],
    ]) {
      expect(resolveFrom(note, relativeTo(note, target))).toBe(target)
    }
  })

  it('nombre de nota', () => {
    expect(noteName('Carpeta/Mi nota.md')).toBe('Mi nota')
  })
})

import { resolveWiki, fileKind } from './paths'

describe('resolveWiki (igual que Rust)', () => {
  const files = ['Nota.md', 'a/Nota.md', 'a/b/Otra.md', '_onyx/assets/images/foto.png']
  it('mismos casos que onyx-core', () => {
    expect(resolveWiki('x.md', 'Nota', files)).toBe('Nota.md')
    expect(resolveWiki('a/y.md', 'Nota', files)).toBe('a/Nota.md')
    expect(resolveWiki('x.md', 'otra', files)).toBe('a/b/Otra.md')
    expect(resolveWiki('x.md', 'b/Otra', files)).toBe('a/b/Otra.md')
    expect(resolveWiki('x.md', 'foto.png', files)).toBe('_onyx/assets/images/foto.png')
    expect(resolveWiki('x.md', 'No existe', files)).toBeNull()
  })
  it('tipo de archivo', () => {
    expect(fileKind('a/b.PNG')).toBe('image')
    expect(fileKind('x.webm')).toBe('video')
    expect(fileKind('Nota')).toBe('note')
    expect(fileKind('t.docx')).toBe('file')
  })
})

describe('wikilinks con # en el nombre', () => {
  it('el # de «C#» es parte del nombre; el que va pegado a texto separa el título', async () => {
    const { splitWikiTarget, resolveWiki } = await import('./paths')
    expect(splitWikiTarget('Unity C#')).toEqual(['Unity C#', ''])
    expect(splitWikiTarget('Unity C##Variables')).toEqual(['Unity C#', 'Variables'])
    expect(splitWikiTarget('C# avanzado#Intro')).toEqual(['C# avanzado', 'Intro'])
    expect(splitWikiTarget('Nota#Título#Sub')).toEqual(['Nota', 'Título#Sub'])
    expect(splitWikiTarget('#Sección')).toEqual(['', 'Sección'])
    expect(resolveWiki('a.md', 'S.O.L.I.D', ['Notas/S.O.L.I.D.md'])).toBe('Notas/S.O.L.I.D.md')
    expect(splitWikiTarget('Prog/Unity C#/Tipos')).toEqual(['Prog/Unity C#/Tipos', ''])
    // la página se movió fuera de `Prog/`: se encuentra quitando carpetas
    expect(resolveWiki('a.md', 'Prog/Unity C#/Tipos', ['Unity C#/Tipos.md', 'Otra/Tipos.md'])).toBe('Unity C#/Tipos.md')
  })
})

describe('orden propio de las páginas', () => {
  it('primero las del orden guardado, después el resto por nombre', async () => {
    const { buildPageTree } = await import('./tree')
    const tree = buildPageTree(['P.md', 'P/Zeta.md', 'P/Alfa.md', 'P/Beta.md', 'P/Gamma.md'], { P: ['Zeta', 'Beta'] })
    expect(tree[0].children.map((c) => c.name)).toEqual(['Zeta', 'Beta', 'Alfa', 'Gamma'])
  })
})
