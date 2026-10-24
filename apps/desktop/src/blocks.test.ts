// @vitest-environment jsdom
import { Editor } from '@tiptap/core'
import { afterEach, describe, expect, it } from 'vitest'
import { parseMarkdown, serializeMarkdown, type OnyxDoc } from '@onyx/format'
import {
  blockAt,
  BlockSelection,
  deleteBlock,
  duplicateBlock,
  duplicateBlocks,
  moveBlock,
  moveBlocks,
  selectBlocks,
  selectedBlocks,
  turnInto,
  turnIntoBlocks,
} from './blocks'
import { editorExtensions } from './editorExtensions'

let editor: Editor | null = null
afterEach(() => editor?.destroy())

function open(md: string): Editor {
  editor = new Editor({ extensions: editorExtensions('es'), content: parseMarkdown(md) as never })
  return editor
}

const md = (ed: Editor) => serializeMarkdown(ed.getJSON() as unknown as OnyxDoc)

/** Posición del primer texto `needle` en el documento. */
function posOf(ed: Editor, needle: string): number {
  let found = -1
  ed.state.doc.descendants((n, p) => {
    if (found === -1 && n.isText && n.text?.includes(needle)) found = p + n.text.indexOf(needle)
    return found === -1
  })
  return found
}

describe('bloques', () => {
  it('blockAt: bloque superior o elemento de lista', () => {
    const ed = open('# A\n\n- uno\n- dos\n')
    expect(blockAt(ed.state, posOf(ed, 'A'))?.node.type.name).toBe('heading')
    expect(blockAt(ed.state, posOf(ed, 'dos'))?.node.type.name).toBe('listItem')
  })

  it('blockAt: los bloques dentro de un destacado tienen asa propia', () => {
    const ed = open('> [!aside] 💡\n> uno\n>\n> ```js\n> x\n> ```\n\ndespués\n')
    expect(blockAt(ed.state, posOf(ed, 'uno'))?.node.type.name).toBe('paragraph')
    const code = blockAt(ed.state, posOf(ed, 'x'))!
    expect(code.node.type.name).toBe('codeBlock')
    // y se pueden mover dentro de la caja
    moveBlock(ed, code, -1)
    expect(md(ed)).toBe('> [!aside] 💡\n> ```js\n> x\n> ```\n>\n> uno\n\ndespués\n')
  })

  it('↓ al final de una caja de código (la última de un destacado) abre una línea debajo', () => {
    const ed = open('> [!aside] 💡\n> ```js\n> x\n> ```\n')
    const end = posOf(ed, 'x') + 1
    ed.commands.setTextSelection(end)
    const down = new KeyboardEvent('keydown', { key: 'ArrowDown' })
    ed.view.someProp('handleKeyDown', (f) => f(ed.view, down))
    ed.commands.insertContent('debajo')
    expect(md(ed)).toBe('> [!aside] 💡\n> ```js\n> x\n> ```\n>\n> debajo\n')
  })

  it('convertir en: título, lista, cita, caja, código y vuelta a texto', () => {
    const ed = open('hola\n')
    const at = () => blockAt(ed.state, posOf(ed, 'hola'))!
    turnInto(ed, at(), 'h2')
    expect(md(ed)).toBe('## hola\n')
    turnInto(ed, at(), 'bullet')
    expect(md(ed)).toBe('- hola\n')
    turnInto(ed, at(), 'paragraph')
    expect(md(ed)).toBe('hola\n')
    turnInto(ed, at(), 'callout')
    expect(md(ed)).toBe('> [!NOTE]\n> hola\n')
    turnInto(ed, at(), 'paragraph')
    turnInto(ed, at(), 'code')
    expect(md(ed)).toBe('```\nhola\n```\n')
  })

  it('duplicar, mover y borrar', () => {
    const ed = open('uno\n\ndos\n\ntres\n')
    duplicateBlock(ed, blockAt(ed.state, posOf(ed, 'uno'))!)
    expect(md(ed)).toBe('uno\n\nuno\n\ndos\n\ntres\n')
    moveBlock(ed, blockAt(ed.state, posOf(ed, 'tres'))!, -1)
    expect(md(ed)).toBe('uno\n\nuno\n\ntres\n\ndos\n')
    moveBlock(ed, blockAt(ed.state, posOf(ed, 'tres'))!, 1)
    expect(md(ed)).toBe('uno\n\nuno\n\ndos\n\ntres\n')
    expect(moveBlock(ed, blockAt(ed.state, posOf(ed, 'tres'))!, 1)).toBe(false)
    deleteBlock(ed, blockAt(ed.state, posOf(ed, 'dos'))!)
    expect(md(ed)).toBe('uno\n\nuno\n\ntres\n')
  })

  it('mover elementos dentro de una lista', () => {
    const ed = open('- a\n- b\n- c\n')
    moveBlock(ed, blockAt(ed.state, posOf(ed, 'c'))!, -1)
    expect(md(ed)).toBe('- a\n- c\n- b\n')
  })

  it('selección de varios bloques: duplicar, mover, convertir, copiar y borrar', () => {
    const ed = open('uno\n\ndos\n\ntres\n\ncuatro\n')
    const start = (t: string) => blockAt(ed.state, posOf(ed, t))!.pos
    expect(selectBlocks(ed, start('dos'), start('tres'))).toBe(true)
    expect(ed.state.selection).toBeInstanceOf(BlockSelection)
    expect(selectedBlocks(ed.state).map((b) => b.node.textContent)).toEqual(['dos', 'tres'])
    // copiar: el contenido de la selección son los bloques enteros
    const copied = ed.state.selection.content().content
    expect(copied.childCount).toBe(2)

    duplicateBlocks(ed, selectedBlocks(ed.state))
    expect(md(ed)).toBe('uno\n\ndos\n\ntres\n\ndos\n\ntres\n\ncuatro\n')
    // la copia queda seleccionada
    const sel = ed.state.selection as BlockSelection
    expect(sel.blocks().map((b) => b.pos)).toEqual([sel.from, sel.from + sel.blocks()[0].node.nodeSize])
    expect(sel.from).toBeGreaterThan(start('tres'))

    moveBlocks(ed, selectedBlocks(ed.state), 1)
    expect(md(ed)).toBe('uno\n\ndos\n\ntres\n\ncuatro\n\ndos\n\ntres\n')
    expect(ed.state.selection).toBeInstanceOf(BlockSelection)
    expect(moveBlocks(ed, selectedBlocks(ed.state), 1)).toBe(false)

    turnIntoBlocks(ed, selectedBlocks(ed.state), 'bullet')
    expect(md(ed)).toBe('uno\n\ndos\n\ntres\n\ncuatro\n\n- dos\n- tres\n')

    selectBlocks(ed, start('uno'), start('tres'))
    ed.view.dispatch(ed.state.tr.deleteSelection())
    expect(md(ed)).toBe('cuatro\n\n- dos\n- tres\n')
  })

  it('solo se seleccionan bloques hermanos', () => {
    const ed = open('a\n\n- b\n- c\n')
    const item = blockAt(ed.state, posOf(ed, 'b'))!.pos
    expect(BlockSelection.create(ed.state.doc, 0, item)).toBeNull()
    expect(BlockSelection.create(ed.state.doc, item, blockAt(ed.state, posOf(ed, 'c'))!.pos)).not.toBeNull()
  })

  it('convertir en desplegable', () => {
    const ed = open('hola\n')
    turnInto(ed, blockAt(ed.state, posOf(ed, 'hola'))!, 'toggle')
    expect(md(ed)).toBe('> [!toggle]+\n> hola\n')
  })
})
