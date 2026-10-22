// @vitest-environment jsdom
import { Editor } from '@tiptap/core'
import { afterEach, describe, expect, it } from 'vitest'
import { parseMarkdown, serializeMarkdown, type OnyxDoc } from '@onyx/format'
import { blockAt, deleteBlock, duplicateBlock, moveBlock, turnInto } from './blocks'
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
    expect(md(ed)).toBe('> [!NOTE]\n>\n> hola\n')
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
})
