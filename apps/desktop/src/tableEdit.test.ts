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
