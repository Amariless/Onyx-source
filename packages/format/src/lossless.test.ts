import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { parseMarkdown } from './parse'
import { openMarkdown, saveMarkdown, serializeMarkdown } from './serialize'
import type { DocNode, OnyxDoc } from './types'

/**
 * La propiedad más valiosa del proyecto: Onyx nunca daña un archivo.
 *  1. Abrir y guardar sin cambios → bytes idénticos (cualquier nota, cualquier estilo).
 *  2. Editar un bloque → solo ese bloque cambia en disco.
 *  3. Lo que Onyx no entiende se conserva literal.
 */

const FIXTURES = join(__dirname, '..', 'fixtures', 'vault')

/** El núcleo Rust separa el frontmatter: el formato solo ve el cuerpo. */
function bodyOf(raw: string): string {
  const m = /^---\r?\n[\s\S]*?\r?\n---\r?\n(?:\r?\n)*/.exec(raw)
  return m ? raw.slice(m[0].length) : raw
}

const fixtures = readdirSync(FIXTURES)
  .filter((f) => f.endsWith('.md'))
  .map((f) => [f, bodyOf(readFileSync(join(FIXTURES, f), 'utf8'))] as const)

describe('corpus de notas reales', () => {
  for (const [name, md] of fixtures) {
    it(`${name}: abrir y guardar sin cambios conserva los bytes`, () => {
      const { doc, source } = openMarkdown(md)
      expect(serializeMarkdown(doc, source)).toBe(md)
    })

    it(`${name}: el documento pasa por JSON (como el editor) sin cambiar el archivo`, () => {
      const { doc, source } = openMarkdown(md)
      const viaJson = JSON.parse(JSON.stringify(doc)) as OnyxDoc
      expect(serializeMarkdown(viaJson, source)).toBe(md)
    })

    it(`${name}: editar el primer bloque solo cambia ese bloque`, () => {
      const { doc, source } = openMarkdown(md)
      const edited: OnyxDoc = {
        ...doc,
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'EDITADO' }] }, ...doc.content.slice(1)],
      }
      const out = serializeMarkdown(edited, source)
      const firstEnd = source.blocks[0].end
      expect(out).toBe(`EDITADO${md.slice(firstEnd)}`)
    })

    it(`${name}: la forma canónica es estable (parse∘serialize idempotente)`, () => {
      const doc1 = parseMarkdown(md)
      const doc2 = parseMarkdown(serializeMarkdown(doc1))
      expect(doc2).toEqual(doc1)
    })
  }
})

describe('nada se pierde', () => {
  const full = fixtures.find(([n]) => n === 'obsidian-completa.md')![1]
  const canonical = serializeMarkdown(parseMarkdown(full))

  it.each([
    '[[Otra nota]]',
    '[[Carpeta/Sub nota|un alias]]',
    '[[Nota#Sección]]',
    '![[diagrama.png]]',
    '![[audio idea.mp3|Idea]]',
    '#proyecto',
    '#area/onyx',
    '> [!tip]- Plegado cerrado',
    '> [!NOTE]',
    '==resaltado==',
    '| Editor |',
    '[^1]: Esta es la nota al pie.',
    'nota al pie[^1]',
    '[por referencia][spec]',
    '[spec]: https://example.com/spec "Especificación"',
    '%%\nComentario oculto de Obsidian\n%%',
    'campo:: valor de Dataview',
    '```dataview',
    '```music-abc',
    '```js {1,3} title="ejemplo.js"',
    '$$\nE = mc^2\n$$',
    '<span style="color:red">HTML inline</span>',
    '[`[código](enlazado)`]',
  ])('incluso reescrito desde cero conserva %s', (needle) => {
    // el último caso comprueba que `…` dentro de texto no se rompe
    if (needle.startsWith('[`')) {
      expect(canonical).toContain('`[código](enlazado)`')
      return
    }
    expect(canonical).toContain(needle)
  })

  it('#2026 (solo números) no es etiqueta', () => {
    const doc = parseMarkdown('un #2026 aquí')
    expect(JSON.stringify(doc)).not.toContain('"tag"')
  })

  it('url#ancla no es etiqueta', () => {
    const doc = parseMarkdown('ver https://x.com/a#ancla')
    expect(JSON.stringify(doc)).not.toContain('"type":"tag"')
  })
})

describe('Markdown de Obsidian → nodos visuales', () => {
  const inlineOf = (md: string) => parseMarkdown(md).content[0]?.content ?? []

  it('wikilink con alias y encabezado', () => {
    expect(inlineOf('[[Nota#Parte|alias]]')).toEqual([
      { type: 'wikilink', attrs: { target: 'Nota#Parte', alias: 'alias' } },
    ])
  })

  it('embed de adjunto', () => {
    expect(inlineOf('![[foto.png|300]]')).toEqual([
      { type: 'wikiEmbed', attrs: { target: 'foto.png', alias: '300' } },
    ])
  })

  it('etiqueta anidada', () => {
    expect(inlineOf('#a/b-c')).toEqual([{ type: 'tag', attrs: { tag: 'a/b-c' } }])
  })

  it('==resaltado== que envuelve negrita', () => {
    const nodes = inlineOf('==a **b**==')
    expect(nodes.every((n) => n.marks?.some((m) => m.type === 'highlight'))).toBe(true)
    expect(nodes[1]?.marks?.map((m) => m.type)).toEqual(['highlight', 'bold'])
  })

  it('== sin pareja queda como texto', () => {
    expect(inlineOf('a == b')).toEqual([{ type: 'text', text: 'a == b' }])
  })

  it('tabla con alineación', () => {
    const t = parseMarkdown('| a | b |\n|:-|-:|\n| 1 | 2 |').content[0]
    expect(t?.type).toBe('table')
    expect(t?.attrs?.align).toEqual(['left', 'right'])
    expect(t?.content?.[0]?.content?.[0]?.type).toBe('tableHeader')
    expect(t?.content?.[1]?.content?.[1]?.type).toBe('tableCell')
  })

  it('callout plegado conserva el signo', () => {
    const c = parseMarkdown('> [!faq]- Pregunta\n> respuesta').content[0]
    expect(c?.attrs).toEqual({ variant: 'faq', fold: '-', title: 'Pregunta' })
    expect(serializeMarkdown(parseMarkdown('> [!faq]- Pregunta\n> respuesta'))).toContain('[!faq]- Pregunta')
  })

  it('el contenido del callout va pegado a su marcador (como Obsidian)', () => {
    const doc = parseMarkdown('> [!receta] Tortilla\n> Huevos y patatas.\n>\n> - sal\n')
    const c = doc.content[0]!
    const edited = { ...doc, content: [{ ...c, attrs: { ...c.attrs, variant: 'warning' } }] }
    expect(serializeMarkdown(edited)).toBe('> [!warning] Tortilla\n> Huevos y patatas.\n>\n> - sal\n')
    const nested = parseMarkdown('> [!note] Fuera\n> > [!tip] Dentro\n> > texto\n')
    expect(serializeMarkdown(nested)).toBe('> [!note] Fuera\n> > [!tip] Dentro\n> > texto\n')
  })
})

describe('diff mínimo', () => {
  it('insertar un bloque en medio no toca los demás', () => {
    const md = '# A\n\n*cursiva rara*\n\n* lista\n* con asterisco\n'
    const { doc, source } = openMarkdown(md)
    const content = [...doc.content]
    content.splice(1, 0, { type: 'paragraph', content: [{ type: 'text', text: 'nuevo' }] })
    expect(serializeMarkdown({ type: 'doc', content }, source)).toBe(
      '# A\n\nnuevo\n\n*cursiva rara*\n\n* lista\n* con asterisco\n',
    )
  })

  it('borrar un bloque conserva el resto byte a byte', () => {
    const md = 'uno\n\n\n\ndos   \n\ntres\n'
    const { doc, source } = openMarkdown(md)
    const out = serializeMarkdown({ type: 'doc', content: [doc.content[0], doc.content[2]] }, source)
    expect(out).toBe('uno\n\ntres\n')
  })

  it('dos listas vecinas no se fusionan al releer', () => {
    const md = '- a\n- b\n'
    const { doc, source } = openMarkdown(md)
    const extra: DocNode = {
      type: 'bulletList',
      content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'c' }] }] }],
    }
    const out = serializeMarkdown({ type: 'doc', content: [...doc.content, extra] }, source)
    expect(parseMarkdown(out).content).toHaveLength(2)
    expect(out.startsWith('- a\n- b\n\n')).toBe(true)
  })

  it('varias listas numeradas nuevas entre originales nunca se fusionan', () => {
    const ol = (t: string): DocNode => ({
      type: 'orderedList',
      attrs: { start: 1 },
      content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }],
    })
    const { doc, source } = openMarkdown('texto\n\n1. A\n')
    const edited: OnyxDoc = { type: 'doc', content: [ol('x'), ol('y'), ol('z'), doc.content[1]] }
    expect(parseMarkdown(serializeMarkdown(edited, source)).content).toHaveLength(4)
  })

  it('archivo CRLF: los bloques nuevos también usan CRLF', () => {
    const md = 'uno\r\n\r\ndos\r\n'
    const { doc, source } = openMarkdown(md)
    const content = [...doc.content, { type: 'paragraph', content: [{ type: 'text', text: 'tres' }] }]
    expect(serializeMarkdown({ type: 'doc', content }, source)).toBe('uno\r\n\r\ndos\r\n\r\ntres\r\n')
  })

  it('documento vaciado → archivo vacío', () => {
    const { source } = openMarkdown('algo\n')
    expect(serializeMarkdown({ type: 'doc', content: [] }, source)).toBe('')
  })
})

// ── propiedades aleatorias ──────────────────────────────────────────────────

const word = fc.stringMatching(/^[a-zA-Záéñ]{1,8}$/)
const text = fc.array(word, { minLength: 1, maxLength: 5 }).map((ws) => ws.join(' '))
const para = text.map((t): DocNode => ({ type: 'paragraph', content: [{ type: 'text', text: t }] }))
const heading = fc
  .tuple(fc.integer({ min: 1, max: 6 }), text)
  .map(([level, t]): DocNode => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text: t }] }))
const list = fc
  .tuple(fc.constantFrom('bulletList', 'orderedList', 'taskList'), fc.array(text, { minLength: 1, maxLength: 3 }))
  .map(([kind, items]): DocNode => {
    const item = (t: string): DocNode =>
      kind === 'taskList'
        ? { type: 'taskItem', attrs: { checked: t.length % 2 === 0 }, content: [p(t)] }
        : { type: 'listItem', content: [p(t)] }
    return { type: kind, ...(kind === 'orderedList' ? { attrs: { start: 1 } } : {}), content: items.map(item) }
  })
const code = text.map((t): DocNode => ({
  type: 'codeBlock',
  attrs: { language: 'js', title: null, meta: null },
  content: [{ type: 'text', text: t }],
}))
const rule = fc.constant<DocNode>({ type: 'horizontalRule' })
const block = fc.oneof(para, heading, list, code, rule)
const docArb = fc.array(block, { minLength: 1, maxLength: 8 }).map((content): OnyxDoc => ({ type: 'doc', content }))

function p(t: string): DocNode {
  return { type: 'paragraph', content: [{ type: 'text', text: t }] }
}

describe('propiedades (fast-check)', () => {
  it('cualquier edición produce un archivo que significa exactamente el documento editado', () => {
    fc.assert(
      fc.property(docArb, fc.array(fc.tuple(fc.nat(), fc.constantFrom('del', 'ins', 'mod'), block), { maxLength: 4 }), (doc, edits) => {
        const md = serializeMarkdown(doc)
        const opened = openMarkdown(md)
        const content = [...opened.doc.content]
        for (const [pos, op, b] of edits) {
          const at = content.length === 0 ? 0 : pos % content.length
          if (op === 'del' && content.length > 0) content.splice(at, 1)
          else if (op === 'ins') content.splice(at, 0, b)
          else if (content.length > 0) content[at] = b
        }
        const edited: OnyxDoc = { type: 'doc', content }
        const out = serializeMarkdown(edited, opened.source)
        expect(parseMarkdown(out)).toEqual(parseMarkdown(serializeMarkdown(edited)))
      }),
      { numRuns: 300 },
    )
  })

  it('sin ediciones, el archivo nunca cambia', () => {
    fc.assert(
      fc.property(docArb, (doc) => {
        const md = serializeMarkdown(doc)
        const { doc: d, source } = openMarkdown(md)
        expect(serializeMarkdown(d, source)).toBe(md)
      }),
      { numRuns: 300 },
    )
  })
})

describe('espacios', () => {
  it('el espacio final que deja el editor al teclear no se guarda como &#x20;', () => {
    const doc: OnyxDoc = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hola ' }, { type: 'tag', attrs: { tag: 'x' } }, { type: 'text', text: ' ' }] }],
    }
    expect(serializeMarkdown(doc)).toBe('hola #x\n')
    const lines: OnyxDoc = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: ' a ' }, { type: 'hardBreak', attrs: { soft: true } }, { type: 'text', text: ' b' }] }],
    }
    expect(serializeMarkdown(lines)).toBe('a\nb\n')
  })
})

describe('fórmulas', () => {
  it('$$ en bloque se conserva como bloque de fórmula', () => {
    const b = parseMarkdown('$$\nE = mc^2\n$$').content[0]
    expect(b).toEqual({ type: 'rawBlock', attrs: { kind: 'math', source: '$$\nE = mc^2\n$$' } })
  })
  it('un $ suelto (precios) sigue siendo texto', () => {
    expect(parseMarkdown('cuesta $5 y $10').content[0]?.content).toEqual([{ type: 'text', text: 'cuesta $5 y $10' }])
  })
})

describe('saltos donde Markdown no los admite', () => {
  it('un título con salto de línea se guarda en una sola línea (nunca setext)', () => {
    const doc: OnyxDoc = {
      type: 'doc',
      content: [
        {
          type: 'heading',
          attrs: { level: 2 },
          content: [{ type: 'text', text: 'uno' }, { type: 'hardBreak', attrs: { soft: true } }, { type: 'text', text: 'dos' }],
        },
      ],
    }
    expect(serializeMarkdown(doc)).toBe('## uno dos\n')
  })

  it('en celdas de tabla el salto es <br>', () => {
    const cell = (content: DocNode[]): DocNode => ({ type: 'tableCell', content: [{ type: 'paragraph', content }] })
    const doc: OnyxDoc = {
      type: 'doc',
      content: [
        {
          type: 'table',
          attrs: { align: null },
          content: [
            { type: 'tableRow', content: [cell([{ type: 'text', text: 'h' }])] },
            { type: 'tableRow', content: [cell([{ type: 'text', text: 'a' }, { type: 'hardBreak' }, { type: 'text', text: 'b' }])] },
          ],
        },
      ],
    }
    expect(serializeMarkdown(doc)).toContain('| a<br>b |')
  })
})

describe('un bloque editado conserva su estilo', () => {
  const edit = (md: string, mutate: (doc: OnyxDoc) => void) => {
    const { doc, source } = openMarkdown(md)
    mutate(doc)
    return serializeMarkdown(doc, source)
  }
  const firstText = (doc: OnyxDoc): DocNode => {
    let node: DocNode | undefined = doc.content[0]
    while (node?.content && node.type !== 'paragraph') node = node.content[0]
    return node!.content![0]
  }

  it('viñetas con * o + y numeración con )', () => {
    expect(edit('* a\n* b\n', (d) => (firstText(d).text = 'A'))).toBe('* A\n* b\n')
    expect(edit('+ a\n', (d) => (firstText(d).text = 'A'))).toBe('+ A\n')
    expect(edit('1) a\n2) b\n', (d) => (firstText(d).text = 'A'))).toBe('1) A\n2) b\n')
  })

  it('_cursiva_ y __negrita__', () => {
    expect(edit('_hola_ y __mundo__\n', (d) => d.content[0].content!.push({ type: 'text', text: '!' }))).toBe(
      '_hola_ y __mundo__!\n',
    )
  })

  it('vallas ~~~', () => {
    expect(edit('~~~js\nx\n~~~\n', (d) => (d.content[0].content![0].text = 'y'))).toBe('~~~js\ny\n~~~\n')
  })
})

describe('comentarios de Obsidian', () => {
  it('%% que abarca varios bloques (ajustes de Kanban) es un solo bloque oculto', () => {
    const md = 'antes\n\n%% kanban:settings\n```\n{"kanban-plugin":"basic"}\n```\n%%\n\ndespués\n'
    const { doc, source } = openMarkdown(md)
    expect(doc.content.map((n) => n.type)).toEqual(['paragraph', 'rawBlock', 'paragraph'])
    expect(doc.content[1].attrs?.kind).toBe('comment')
    doc.content[2].content![0].text = 'cambiado'
    expect(serializeMarkdown(doc, source)).toBe(md.replace('después', 'cambiado'))
  })
})

describe('formato alrededor de nodos atómicos', () => {
  // sin `source`: se reescribe todo, como cuando se edita el bloque
  it.each([
    'Ver **[[Informe]]** hoy\n',
    'Una *#etiqueta* y ==![[foto.png]]==\n',
    '**negrita con\nsalto suave**\n',
    '*cursiva con %%nota%% dentro*\n',
    '~~tachado [^1] y $x$~~\n\n[^1]: nota\n',
  ])('%j se reescribe idéntico', (md) => {
    expect(serializeMarkdown(parseMarkdown(md))).toBe(md)
  })
})

describe('guardar seguido sin releer el archivo', () => {
  const para = (text: string): DocNode => ({ type: 'paragraph', content: [{ type: 'text', text }] })

  for (const [name, md] of fixtures) {
    it(`${name}: la fuente de lo guardado da lo mismo que releerlo`, () => {
      const { doc, source } = openMarkdown(md)
      const first: OnyxDoc = { ...doc, content: [para('EDITADO'), ...doc.content.slice(1)] }
      const saved = saveMarkdown(first, source)
      expect(saved.md).toBe(serializeMarkdown(first, openMarkdown(md).source))
      // segundo guardado: otro bloque editado, con la fuente devuelta o con el archivo releído
      const second: OnyxDoc = { ...first, content: [...first.content.slice(0, -1), para('FINAL')] }
      expect(saveMarkdown(second, saved.source).md).toBe(serializeMarkdown(second, openMarkdown(saved.md).source))
      // y sin tocar nada, lo escrito se reescribe idéntico
      expect(saveMarkdown(first, saved.source).md).toBe(saved.md)
    })
  }

  it('una nota de miles de bloques con el primero y el último tocados se guarda al momento', () => {
    // el emparejado óptimo hacía una tabla de 8000×8000 (y con más bloques no cabía en memoria)
    const md = Array.from({ length: 8000 }, (_, i) => `Párrafo ${i} con *estilo* propio.`).join('\n\n') + '\n'
    const { doc, source } = openMarkdown(md)
    const edited: OnyxDoc = { ...doc, content: [para('primero'), ...doc.content.slice(1, -1), para('último')] }
    const lines = md.split('\n\n')
    expect(serializeMarkdown(edited, source)).toBe(['primero', ...lines.slice(1, -1), 'último\n'].join('\n\n'))
  }, 3000)
})
