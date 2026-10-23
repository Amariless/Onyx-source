import { describe, expect, it } from 'vitest'
import { BG_COLORS, colorName, parseColorStyle, TEXT_COLORS } from './colors'
import { parseMarkdown } from './parse'
import { openMarkdown, serializeMarkdown } from './serialize'
import type { DocNode, OnyxDoc } from './types'

const texts = (doc: OnyxDoc): DocNode[] => doc.content.flatMap((b) => b.content ?? [])

describe('colores de texto y fondo', () => {
  it('<span style> de color pasa a marca y se reescribe idéntico', () => {
    const md = 'antes <span style="color:red">rojo</span> y <span style="background-color: rgba(1, 2, 3, 0.2)">fondo</span>\n'
    const doc = parseMarkdown(md)
    const red = texts(doc).find((n) => n.text === 'rojo')
    expect(red?.marks).toEqual([{ type: 'textColor', attrs: { color: 'red', bg: null, source: '<span style="color:red">' } }])
    expect(serializeMarkdown(doc)).toBe(md)
    const { doc: opened, source } = openMarkdown(md)
    expect(serializeMarkdown(opened, source)).toBe(md)
  })

  it('un color nuevo se escribe con la paleta', () => {
    const doc: OnyxDoc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'hola', marks: [{ type: 'textColor', attrs: { color: TEXT_COLORS.blue, bg: BG_COLORS.yellow } }, { type: 'bold' }] },
          ],
        },
      ],
    }
    const md = serializeMarkdown(doc)
    expect(md).toBe('<span style="color: #337ea9; background-color: rgba(203, 145, 47, 0.2)">**hola**</span>\n')
    const back = texts(parseMarkdown(md))[0]
    expect(back.marks?.map((m) => m.type)).toEqual(['textColor', 'bold'])
    expect(colorName(back.marks?.[0].attrs?.color as string, 'color')).toBe('blue')
    expect(colorName(back.marks?.[0].attrs?.bg as string, 'bg')).toBe('yellow')
  })

  it('cambiar el color descarta la etiqueta original', () => {
    const doc = parseMarkdown('<span style="color:red">x</span>')
    const node = texts(doc)[0]
    node.marks = [{ type: 'textColor', attrs: { ...node.marks![0].attrs, color: TEXT_COLORS.green } }]
    expect(serializeMarkdown(doc)).toBe('<span style="color: #448361">x</span>\n')
  })

  it('otros span (clases, más estilos) se conservan literales', () => {
    for (const md of ['<span class="x">a</span>\n', '<span style="color:red; font-size: 2em">a</span>\n']) {
      const doc = parseMarkdown(md)
      expect(texts(doc).some((n) => n.marks?.some((m) => m.type === 'textColor'))).toBe(false)
      expect(serializeMarkdown(doc)).toBe(md)
    }
  })

  it('parseColorStyle', () => {
    expect(parseColorStyle('color: #fff; background: rgba(0,0,0,.2)')).toEqual({ color: '#fff', bg: 'rgba(0,0,0,.2)' })
    expect(parseColorStyle('background: url(x)')).toBeNull()
    expect(parseColorStyle('color: red" onclick="x')).toBeNull()
    expect(parseColorStyle('')).toBeNull()
  })
})
