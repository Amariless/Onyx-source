// @vitest-environment jsdom
import { writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseMarkdown, type PageNode } from '@onyx/format'
import { htmlDocument, pageArticle, prepareKit, renderBody } from './html'
import { InlineAssets, type LinkEnv } from './links'
import { exportMarkdown, toCsv } from './markdown'
import { AssetPlacer, exportPlan, flatten, hrefOf, relativeTo, safeName } from './plan'

const tree: PageNode[] = [
  {
    name: 'Programación',
    path: 'Programación.md',
    folder: 'Programación',
    children: [
      { name: 'Unity C#', path: 'Programación/Unity C#.md', folder: null, children: [] },
      { name: 'Notas: viejas', path: 'Programación/Notas viejas.md', folder: null, children: [] },
    ],
  },
]
const files = ['Programación.md', 'Programación/Unity C#.md', 'Programación/Notas viejas.md', 'Otra.md', '_onyx/assets/images/foto.png']

function envFor(path: string, inline = false): LinkEnv {
  const pages = flatten(exportPlan(tree, true))
  const pageFile = new Map(pages.map((p) => [p.path!, `${p.out}.md`]))
  const page = pages.find((p) => p.path === path)!
  return { page, file: `${page.out}.md`, files, fileSet: new Set(files), pageFile, assets: new AssetPlacer(), inline: inline ? new InlineAssets() : undefined }
}

describe('plan de exportación', () => {
  it('carpetas como en el proyecto y nombres válidos en cualquier sistema', () => {
    const pages = flatten(exportPlan(tree, true))
    expect(pages.map((p) => p.out)).toEqual(['Programación', 'Programación/Unity C#', 'Programación/Notas- viejas'])
    expect(flatten(exportPlan(tree, false))).toHaveLength(1)
    expect(safeName('a/b:c?')).toBe('a-b-c-')
  })

  it('rutas relativas escapadas para los enlaces', () => {
    expect(relativeTo('Programación.md', 'Programación/Unity C#.md')).toBe('Programación/Unity C#.md')
    expect(relativeTo('Programación/Unity C#.md', 'Programación.md')).toBe('../Programación.md')
    expect(hrefOf('Programación/Unity C#.md')).toBe('Programaci%C3%B3n/Unity%20C%23.md')
  })

  it('cada adjunto va una vez, junto a la primera página que lo usa', () => {
    const placer = new AssetPlacer()
    expect(placer.place('_onyx/a/foto.png', 'Programación')).toBe('Programación/foto.png')
    expect(placer.place('_onyx/a/foto.png', 'Otra')).toBe('Programación/foto.png')
    expect(placer.place('_onyx/b/foto.png', 'Programación')).toBe('Programación/foto 1.png')
  })
})

describe('Markdown exportado', () => {
  it('título, propiedades públicas, enlaces normales, imágenes copiadas y desplegables como <details>', () => {
    const env = envFor('Programación.md')
    const body = [
      'Ver [[Unity C#]], [[Otra]] y [[Unity C##Variables|las variables]].',
      '',
      '![[foto.png]]',
      '',
      '> [!toggle]+ Más',
      '> Dentro del desplegable',
      '',
      'Un comentario %%oculto%% aquí.',
      '',
      '```cs width=900',
      'int a;',
      '```',
    ].join('\n')
    const md = exportMarkdown(env, 'Programación', { icon: 'LiCode', banner: 'x.png', tags: ['c'] }, body, [
      ['Unity C#', 'Programaci%C3%B3n/Unity%20C%23.md'],
      ['Notas: viejas', 'Programaci%C3%B3n/Notas-%20viejas.md'],
    ], 'Subpáginas')
    expect(md.startsWith('---\ntags:\n  - c\n---\n\n# Programación\n')).toBe(true)
    expect(md).not.toContain('icon')
    expect(md).toContain('[Unity C#](Programaci%C3%B3n/Unity%20C%23.md)')
    expect(md).toContain('[las variables](Programaci%C3%B3n/Unity%20C%23.md#variables)')
    // una página que no se exporta queda como texto
    expect(md).toContain(', Otra y')
    expect(md).toContain('![foto.png](Programaci%C3%B3n/foto.png)')
    expect(env.assets.entries()).toEqual([['_onyx/assets/images/foto.png', 'Programación/foto.png']])
    expect(md).toContain('<details open>\n<summary>Más</summary>\n\nDentro del desplegable\n\n</details>')
    expect(md).not.toContain('oculto')
    expect(md).toContain('```cs\nint a;')
    // la subpágina ya enlazada no se repite al final
    expect(md).toContain('## Subpáginas\n\n- [Notas: viejas](Programaci%C3%B3n/Notas-%20viejas.md)')
    expect(md.match(/Unity%20C%23\.md\)/g)?.length).toBe(1)
  })

  it('CSV con comillas cuando hace falta', () => {
    expect(toCsv([['Nombre', 'Notas'], ['a, b', 'dijo "hola"']])).toBe('﻿Nombre,Notas\r\n"a, b","dijo ""hola"""\r\n')
  })
})

describe('HTML exportado', () => {
  it('callouts, desplegables, código resaltado y enlaces', async () => {
    const env = envFor('Programación.md')
    const md = [
      '# Tipos de datos',
      '',
      'Con [[Unity C#]] y `código`.',
      '',
      '```csharp title="Jugador.cs"',
      'public class Jugador { int vida = 3; } // comentario',
      '```',
      '',
      '> [!toggle]- Variables',
      '> Contenedores de valores.',
      '',
      '> [!tip] Consejo',
      '> Usa `readonly`.',
      '',
      '| Tipo | Rango |',
      '|---|---|',
      '| byte | 0-255 |',
      '',
      '- [x] hecha',
      '- [ ] pendiente',
    ].join('\n')
    const doc = parseMarkdown(md)
    const kit = await prepareKit([doc], [], {
      lang: 'es',
      callouts: [],
      dataset: () => Promise.reject(new Error('sin datos')),
      labels: { subpages: 'Subpáginas', query: 'Consulta', pdfFile: 'PDF' },
    })
    const body = renderBody(kit, env, doc, { print: false })
    expect(body).toContain('<h1 id="tipos-de-datos">Tipos de datos</h1>')
    expect(body).toContain('<a href="Programaci%C3%B3n/Unity%20C%23.md">Unity C#</a>')
    expect(body).toContain('<figcaption>Jugador.cs</figcaption>')
    expect(body).toMatch(/<span class="hljs-keyword">public<\/span>/)
    expect(body).toContain('<details><summary>Variables</summary><div class="indented">')
    expect(body).toContain('class="callout"')
    expect(body).toContain('<div class="callout-title">Consejo</div>')
    expect(body).toContain('<table>')
    expect(body).toContain('data-checked="true"')
    // en el PDF, los desplegables abiertos
    expect(renderBody(kit, env, doc, { print: true })).toContain('<details open="">')

    const article = pageArticle(kit, env, {
      title: 'Programación',
      icon: { icon: 'LiCode', color: '#448361' },
      frontmatter: { tags: ['csharp'], icon: 'LiCode' },
      cover: { css: 'linear-gradient(120deg, #1f4e5f 0%, #9bd0b7 100%)' },
      body,
      children: [['Notas: viejas', 'Programaci%C3%B3n/Notas-%20viejas.md', '']],
    })
    expect(article).toContain('<h1 class="page-title">Programación</h1>')
    expect(article).toContain('<th>tags</th><td>csharp</td>')
    expect(article).not.toContain('<th>icon</th>')
    expect(article).toContain('lucide-code')
    expect(article).toContain('class="subpages"')
    const html = htmlDocument('Programación', [article], 'es')
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true)
    // muestra para revisar a mano (p. ej. imprimirla a PDF)
    if (process.env.ONYX_EXPORT_SAMPLE) writeFileSync(process.env.ONYX_EXPORT_SAMPLE, html)
  })

  it('archivo único: los adjuntos se incrustan', async () => {
    const env = envFor('Programación.md', true)
    const doc = parseMarkdown('![[foto.png]]')
    const kit = await prepareKit([doc], [], {
      lang: 'es',
      callouts: [],
      dataset: () => Promise.reject(new Error('sin datos')),
      labels: { subpages: '', query: '', pdfFile: '' },
    })
    const body = renderBody(kit, env, doc, { print: true })
    expect(body).toContain('src="onyx-inline:0"')
    const resolved = await env.inline!.resolve(body, async () => 'data:image/png;base64,AAAA')
    expect(resolved).toContain('src="data:image/png;base64,AAAA"')
    expect(env.assets.entries()).toEqual([])
  })
})
