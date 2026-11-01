// @vitest-environment jsdom
import { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import { afterEach, describe, expect, it } from 'vitest'
import { parseMarkdown, serializeMarkdown, type OnyxDoc } from '@onyx/format'
import { editorExtensions } from './editorExtensions'
import { editTable } from './tableEdit'

let editor: Editor | null = null
afterEach(() => editor?.destroy())

function open(md: string): Editor {
  editor = new Editor({ extensions: editorExtensions('es'), content: parseMarkdown(md) as never })
  return editor
}

const md = (ed: Editor) => serializeMarkdown(ed.getJSON() as unknown as OnyxDoc)

/** Pone el cursor dentro de la celda con ese texto. */
function cursorIn(ed: Editor, text: string) {
  let at = -1
  ed.state.doc.descendants((n, p) => {
    if (at === -1 && n.isText && n.text === text) at = p + 1
    return at === -1
  })
  ed.view.dispatch(ed.state.tr.setSelection(TextSelection.create(ed.state.doc, at)))
}

const TABLE = '| A | B |\n| :-- | --: |\n| 1 | 2 |\n'

describe('barra de la tabla', () => {
  it('añadir y borrar columnas mueve la alineación con ellas', () => {
    const ed = open(TABLE)
    cursorIn(ed, 'A')
    expect(editTable(ed, 'colRight')).toBe(true)
    expect(md(ed)).toMatch(/\| :-+ \| -+ \| -+: \|/)
    cursorIn(ed, 'B')
    editTable(ed, 'deleteCol')
    expect(md(ed)).toMatch(/^\| A +\| +\|\n\| :-+ \| -+ \|/)
  })

  it('añade filas y borra la tabla', () => {
    const ed = open(TABLE)
    cursorIn(ed, '1')
    editTable(ed, 'rowBelow')
    expect(md(ed).trim().split('\n')).toHaveLength(4)
    editTable(ed, 'delete')
    expect(md(ed).trim()).toBe('')
  })
})

describe('mover, ordenar y alinear', () => {
  const NUMS = '| Nombre | Edad |\n| --- | --- |\n| Carla | 30 |\n| ana | 9 |\n|  | 5 |\n| Beto | 100 |\n'
  const body = (ed: Editor) =>
    md(ed)
      .trim()
      .split('\n')
      .slice(2)
      .map((l) => l.split('|')[1].trim())

  it('ordena por la columna del cursor (números como números, vacías al final)', () => {
    const ed = open(NUMS)
    cursorIn(ed, 'Edad')
    expect(editTable(ed, 'sortAsc')).toBe(true)
    expect(body(ed)).toEqual(['', 'ana', 'Carla', 'Beto'])
    cursorIn(ed, 'Nombre')
    editTable(ed, 'sortDesc')
    expect(body(ed)).toEqual(['Carla', 'Beto', 'ana', ''])
  })

  it('mueve filas (no la cabecera) y columnas con su alineación', () => {
    const ed = open(TABLE + '| 3 | 4 |\n')
    cursorIn(ed, '3')
    expect(editTable(ed, 'moveRowUp')).toBe(true)
    expect(md(ed)).toMatch(/\| 3 +\| +4 \|\n\| 1 +\| +2 \|/)
    // el cursor sigue en la celda movida
    expect(ed.state.selection.$from.parent.textContent).toBe('3')
    expect(editTable(ed, 'moveRowUp')).toBe(false)
    cursorIn(ed, 'A')
    expect(editTable(ed, 'moveColRight')).toBe(true)
    expect(md(ed)).toMatch(/^\| +B \| A +\|\n\| -+: \| :-+ \|/)
  })

  it('alinea la columna y, si ya lo estaba, la quita', () => {
    const ed = open(TABLE)
    cursorIn(ed, 'B')
    editTable(ed, 'alignCenter')
    expect(md(ed)).toMatch(/\| :-+ \| :-+: \|/)
    editTable(ed, 'alignCenter')
    expect(md(ed)).toMatch(/\| :-+ \| -+ \|/)
    expect(ed.view.dom.querySelector('td, th')?.getAttribute('style')).toContain('text-align: left')
  })
})
