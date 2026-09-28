import { describe, expect, it } from 'vitest'
import { parseMarkdown } from './parse'
import { serializeMarkdown } from './serialize'

/**
 * La propiedad que garantiza el formato: idempotencia canónica.
 * parse(serialize(parse(md))) === parse(md)
 * Si se cumple, guardar y volver a abrir una nota nunca cambia su significado.
 */
function expectCanonical(md: string): void {
  const doc1 = parseMarkdown(md)
  const doc2 = parseMarkdown(serializeMarkdown(doc1))
  expect(doc2).toEqual(doc1)
}

describe('parseMarkdown', () => {
  it('convierte títulos con nivel', () => {
    const doc = parseMarkdown('# Hola\n\n## Mundo')
    expect(doc.content[0]).toEqual({ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Hola' }] })
    expect(doc.content[1]?.attrs?.level).toBe(2)
  })

  it('convierte formato inline a marcas', () => {
    const doc = parseMarkdown('**negrita** y *cursiva* y `código`')
    const texts = doc.content[0]?.content ?? []
    expect(texts[0]?.marks?.[0]?.type).toBe('bold')
    expect(texts[2]?.marks?.[0]?.type).toBe('italic')
    expect(texts[4]?.marks?.[0]?.type).toBe('code')
  })

  it('anida negrita + cursiva', () => {
    const doc = parseMarkdown('***ambos***')
    const marks = doc.content[0]?.content?.[0]?.marks?.map((m) => m.type)
    expect(marks).toContain('bold')
    expect(marks).toContain('italic')
  })

  it('listas de tareas → taskList/taskItem con checked', () => {
    const doc = parseMarkdown('- [ ] pendiente\n- [x] hecha')
    expect(doc.content[0]?.type).toBe('taskList')
    const items = doc.content[0]?.content ?? []
    expect(items[0]?.type).toBe('taskItem')
    expect(items[0]?.attrs?.checked).toBe(false)
    expect(items[1]?.attrs?.checked).toBe(true)
  })

  it('bloques vallados ```onyx → onyxBlock con kind y data', () => {
    const md = '```onyx\n{\n  "kind": "embed",\n  "data": { "path": "_onyx/assets/images/foto.png", "type": "image" }\n}\n```'
    const doc = parseMarkdown(md)
    expect(doc.content[0]?.type).toBe('onyxBlock')
    expect(doc.content[0]?.attrs).toEqual({
      kind: 'embed',
      data: { path: '_onyx/assets/images/foto.png', type: 'image' },
    })
  })

  it('JSON inválido en ```onyx se conserva como bloque de código (degradación elegante)', () => {
    const doc = parseMarkdown('```onyx\n{esto no es json\n```')
    expect(doc.content[0]?.type).toBe('codeBlock')
    expect(doc.content[0]?.attrs?.language).toBe('onyx')
  })

  it('html en bloque → onyxBlock kind html (se conserva, no se pierde)', () => {
    const doc = parseMarkdown('<div class="algo">\n  contenido\n</div>')
    expect(doc.content[0]?.type).toBe('onyxBlock')
    expect((doc.content[0]?.attrs as { kind: string }).kind).toBe('html')
  })
})

describe('round-trip canónico', () => {
  const samples: Record<string, string> = {
    títulos: '# Uno\n\n## Dos\n\n### Tres\n\n#### Cuatro',
    inline: '**negrita**, *cursiva*, ~~tachado~~, `code`, [enlace](https://example.com) y ***combinado***.',
    listasAnidadas: '- a\n  - a1\n  - a2\n- b\n\n1. uno\n2. dos',
    tareas: '- [ ] pendiente\n- [x] hecha',
    citas: '> primera línea\n>\n> segunda línea',
    codigo: '```rust\nfn main() {\n    println!("hola");\n}\n```',
    separador: 'arriba\n\n---\n\nabajo',
    onyxBlock:
      '```onyx\n{\n  "kind": "callout",\n  "data": { "variant": "warning", "title": "Cuidado" }\n}\n```',
    html: '<div class="nota">texto</div>',
    imagen: '![alt de la imagen](/_onyx/assets/images/foto.png "título")',
    español: '¿Qué tal? ¡Muy bien! — con acentos: áéíóú ñ, y emojis 🎵🎼',
    notaRealista: [
      '# Ideas para Onyx',
      '',
      'Cosas por hacer:',
      '',
      '- [x] Elegir stack',
      '- [ ] Editor WYSIWYG',
      '  - bloques básicos',
      '  - slash menu',
      '',
      '> La simplicidad es el máximo refinamiento.',
      '',
      '```onyx',
      '{',
      '  "kind": "embed",',
      '  "data": { "path": "_onyx/assets/audio/idea.webm", "type": "audio" }',
      '}',
      '```',
      '',
      'Detalles en [la spec](https://example.com/spec).',
    ].join('\n'),
  }

  for (const [name, md] of Object.entries(samples)) {
    it(`${name}: parse → serialize → parse es idempotente`, () => {
      expectCanonical(md)
    })
  }

  it('el markdown serializado de una nota realista tiene la forma esperada', () => {
    const out = serializeMarkdown(parseMarkdown(samples.notaRealista))
    expect(out).toContain('# Ideas para Onyx')
    expect(out).toContain('- [x] Elegir stack')
    expect(out).toContain('```onyx')
    expect(out).toContain('"kind": "embed"')
    expect(out).toContain('[la spec](https://example.com/spec)')
  })
})
