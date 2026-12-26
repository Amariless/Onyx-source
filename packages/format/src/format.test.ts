import { describe, expect, it } from 'vitest'
import { parseMarkdown } from './parse'
import { serializeMarkdown } from './serialize'
import { kanbanLayout, kanbanSettings, laneKeys, parseKanban as pk, serializeKanban as sk, withKanbanSettings } from './kanban'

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

  it('bloques vallados ```onyx con kind embed → nodo embed con attrs planos', () => {
    const md = '```onyx\n{\n  "kind": "embed",\n  "data": { "path": "_onyx/assets/images/foto.png", "type": "image" }\n}\n```'
    const doc = parseMarkdown(md)
    expect(doc.content[0]?.type).toBe('embed')
    expect(doc.content[0]?.attrs).toEqual({
      path: '_onyx/assets/images/foto.png',
      type: 'image',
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

  it('callouts estilo Obsidian: [!variant] con título y cuerpo', () => {
    const doc = parseMarkdown('> [!warning] Cuidado\n> Esto puede **romper** cosas.')
    expect(doc.content[0]?.type).toBe('callout')
    expect(doc.content[0]?.attrs).toEqual({ variant: 'warning', fold: null, title: 'Cuidado' })
    const body = doc.content[0]?.content?.[0]?.content ?? []
    expect(body.some((n) => n.marks?.[0]?.type === 'bold')).toBe(true)
  })

  it('callout sin título deja el cuerpo intacto', () => {
    const doc = parseMarkdown('> [!info]\n> Solo información.')
    expect(doc.content[0]?.attrs).toEqual({ variant: 'info', fold: null, title: null })
    expect(doc.content[0]?.content?.[0]?.content?.[0]?.text).toBe('Solo información.')
  })

  it('blockquote normal NO se convierte en callout', () => {
    const doc = parseMarkdown('> una cita normal')
    expect(doc.content[0]?.type).toBe('blockquote')
  })

  it('caja de código con título en el meta (title="…")', () => {
    const doc = parseMarkdown('```rust title="server.rs"\nfn main() {}\n```')
    expect(doc.content[0]?.type).toBe('codeBlock')
    expect(doc.content[0]?.attrs).toEqual({ language: 'rust', title: 'server.rs', meta: null })
  })

  it('caja de código con ancho propio (width=…) que sobrevive al guardar', () => {
    const md = '```cs title="A.cs" width=1040\nint a = 1;\n```'
    const doc = parseMarkdown(md)
    expect(doc.content[0]?.attrs).toEqual({ language: 'cs', title: 'A.cs', meta: null, width: 1040 })
    expect(serializeMarkdown(doc).trim()).toBe(md)
  })

  it('subrayado <u> y resaltado <mark> como marcas', () => {
    const doc = parseMarkdown('texto con <u>subrayado</u> y <mark>resaltado</mark> tal cual')
    const texts = doc.content[0]?.content ?? []
    const sub = texts.find((n) => n.marks?.some((m) => m.type === 'underline'))
    const hl = texts.find((n) => n.marks?.some((m) => m.type === 'highlight'))
    expect(sub?.text).toBe('subrayado')
    expect(hl?.text).toBe('resaltado')
  })

  it('apertura <u> sin cierre se conserva literal (no se inventa estructura)', () => {
    const doc = parseMarkdown('huérfano <u> sin cerrar')
    const flat = JSON.stringify(doc)
    expect(flat).toContain('<u>')
    expect(doc.content[0]?.content?.some((n) => n.marks?.some((m) => m.type === 'underline'))).toBe(false)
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
    calloutConTitulo: '> [!warning] Cuidado\n> Esto puede romper cosas.',
    calloutSinTitulo: '> [!info]\n> Solo información.\n> Más línea.',
    calloutVacio: '> [!tip]',
    codigoConTitulo: '```rust title="server.rs"\nfn main() {}\n```',
    subrayadoYResaltado: 'normal <u>sub</u> y <mark>alto</mark> y <u><mark>ambos</mark></u>.',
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
      '![idea.webm](_onyx/assets/audio/idea.webm)',
      '',
      'Detalles en [la spec](https://example.com/spec).',
    ].join('\n'),
  }

  for (const [name, md] of Object.entries(samples)) {
    it(`${name}: parse → serialize → parse es idempotente`, () => {
      expectCanonical(md)
    })
  }

  it('el embed antiguo (```onyx) migra a Markdown estándar al reescribirse', () => {
    const legacy = '```onyx\n{"kind":"embed","data":{"path":"_onyx/assets/audio/a b.webm","type":"audio"}}\n```'
    expect(serializeMarkdown(parseMarkdown(legacy))).toBe('![a b.webm](<_onyx/assets/audio/a b.webm>)\n')
    const doc = parseMarkdown('```onyx\n{"kind":"embed","data":{"path":"_onyx/assets/docs/x.docx","type":"docs"}}\n```')
    expect(serializeMarkdown(doc)).toBe('[x.docx](_onyx/assets/docs/x.docx)\n')
  })

  it('el markdown serializado de una nota realista tiene la forma esperada', () => {
    const out = serializeMarkdown(parseMarkdown(samples.notaRealista))
    expect(out).toContain('# Ideas para Onyx')
    expect(out).toContain('- [x] Elegir stack')
    expect(out).toContain('![idea.webm](_onyx/assets/audio/idea.webm)')
    expect(out).toContain('[la spec](https://example.com/spec)')
  })
})


describe('ajustes del tablero Kanban', () => {
  const body = '## A\n\n- [ ] uno\n\n## A\n\n\n%% kanban:settings\n```\n{"kanban-plugin":"basic"}\n```\n%%'
  it('guarda la disposición sin tocar el resto', () => {
    const b = pk(body)
    expect(kanbanSettings(b)).toEqual({ 'kanban-plugin': 'basic' })
    expect(laneKeys(b)).toEqual(['A', 'A#2'])
    const next = withKanbanSettings(b, { 'onyx-layout': { A: { x: 0, y: 0, w: 300 } } })
    const text = sk(next)
    expect(text.startsWith('## A\n\n- [ ] uno\n\n## A\n')).toBe(true)
    expect(text).toContain('{"kanban-plugin":"basic","onyx-layout":{"A":{"x":0,"y":0,"w":300}}}')
    expect(kanbanLayout(pk(text))).toEqual({ A: { x: 0, y: 0, w: 300 } })
  })
  it('crea el bloque de ajustes si no existe', () => {
    const text = sk(withKanbanSettings(pk('## A\n\n- [ ] x\n'), { 'onyx-layout': {} }))
    expect(text).toContain('%% kanban:settings\n```\n{"onyx-layout":{}}\n```\n%%')
  })
})

describe('etiquetas escapadas', () => {
  it('«\\#FF5733» es texto (como en Obsidian) y se guarda escapado', () => {
    const doc = parseMarkdown('- \\#FF5733, FFFFFF y #idea')
    const json = JSON.stringify(doc)
    expect(json).toContain('"tag":"idea"')
    expect(json).not.toContain('"tag":"FF5733"')
    expect(serializeMarkdown(doc)).toBe('- \\#FF5733, FFFFFF y #idea\n')
  })

  // tras el `> ` de una cita o la sangría de una lista, y en el cuerpo de un
  // callout, el escape se perdía: al reescribir el bloque salía una etiqueta
  for (const md of ['> línea\n> \\#no y #si\n', '- uno\n  \\#no #si\n', '> [!note] T\n> \\#no #si\n', '> [!note] T\n> uno\n> \\#no #si\n']) {
    it(`${JSON.stringify(md)}: «\\#no» sigue siendo texto`, () => {
      const doc = parseMarkdown(md)
      expect(JSON.stringify(doc)).not.toContain('"tag":"no"')
      expect(JSON.stringify(doc)).toContain('"tag":"si"')
      expect(serializeMarkdown(doc)).toBe(md)
    })
  }
})
