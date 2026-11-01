// @vitest-environment jsdom
import { Editor } from '@tiptap/core'
import { afterEach, describe, expect, it } from 'vitest'
import { parseMarkdown, serializeMarkdown, type OnyxDoc } from '@onyx/format'
import { editorExtensions } from './editorExtensions'
import { findState, replaceAll, replaceCurrent, setFind, stepFind } from './findReplace'

let editor: Editor | null = null
afterEach(() => editor?.destroy())

function open(md: string): Editor {
  editor = new Editor({ extensions: editorExtensions('es'), content: parseMarkdown(md) as never })
  return editor
}

const md = (ed: Editor) => serializeMarkdown(ed.getJSON() as unknown as OnyxDoc)

describe('buscar y reemplazar en la nota', () => {
  it('encuentra el texto aunque cruce formato y salta entre coincidencias', () => {
    const ed = open('Hola **mun**do y mundo.\n\nOtro Mundo con [[Enlace]] mundo.\n')
    setFind(ed.view, 'mundo', false)
    const s = findState(ed.view)
    expect(s.matches.length).toBe(4)
    expect(ed.state.doc.textBetween(s.matches[0].from, s.matches[0].to)).toBe('mundo')
    expect(s.current).toBe(0)
    stepFind(ed.view, -1)
    expect(findState(ed.view).current).toBe(3)
    setFind(ed.view, 'Mundo', true)
    expect(findState(ed.view).matches.length).toBe(1)
  })

  it('reemplaza una o todas sin tocar el resto del archivo', () => {
    const ed = open('Uno gato, dos **gatos**.\n\n- gato\n')
    setFind(ed.view, 'gato', false)
    replaceCurrent(ed.view, 'perro')
    expect(md(ed)).toBe('Uno perro, dos **gatos**.\n\n- gato\n')
    // tras reemplazar, quedan las otras dos
    expect(findState(ed.view).matches.length).toBe(2)
    expect(replaceAll(ed.view, 'perro')).toBe(2)
    expect(md(ed)).toBe('Uno perro, dos **perros**.\n\n- perro\n')
    expect(findState(ed.view).matches.length).toBe(0)
  })

  it('reemplazar por un texto que contiene lo buscado no vuelve sobre él', () => {
    const ed = open('a b a\n')
    setFind(ed.view, 'a', false)
    replaceCurrent(ed.view, 'aa')
    replaceCurrent(ed.view, 'aa')
    expect(md(ed)).toBe('aa b aa\n')
  })
})
