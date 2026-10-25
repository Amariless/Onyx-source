// @vitest-environment jsdom
import { Editor } from '@tiptap/core'
import { afterEach, describe, expect, it } from 'vitest'
import { parseMarkdown, serializeMarkdown, type OnyxDoc } from '@onyx/format'
import { addComment, commentThreads, ensureBlockId, findAnchor, isMediaLine, removeComment } from './blockLinks'
import { blockAt } from './blocks'
import { editorExtensions } from './editorExtensions'

let editor: Editor | null = null
afterEach(() => editor?.destroy())

function open(md: string): Editor {
  editor = new Editor({ extensions: editorExtensions('es'), content: parseMarkdown(md) as never })
  return editor
}

const md = (ed: Editor) => serializeMarkdown(ed.getJSON() as unknown as OnyxDoc)

function blockWith(ed: Editor, needle: string) {
  let pos = -1
  ed.state.doc.descendants((n, p) => {
    if (pos === -1 && n.isText && n.text?.includes(needle)) pos = p
    return pos === -1
  })
  return blockAt(ed.state, pos)!
}

describe('enlaces a bloques y comentarios', () => {
  it('copiar el enlace da al bloque un ^id de Obsidian y se puede volver a encontrar', () => {
    const ed = open('# Título\n\nPrimer párrafo.\n\nSegundo párrafo.\n')
    const id = ensureBlockId(ed, blockWith(ed, 'Segundo'))
    expect(id).toMatch(/^[a-z0-9]{4,8}$/)
    expect(md(ed)).toBe(`# Título\n\nPrimer párrafo.\n\nSegundo párrafo. ^${id}\n`)
    // pedirlo otra vez no añade otro
    expect(ensureBlockId(ed, blockWith(ed, 'Segundo'))).toBe(id)
    const at = findAnchor(ed.state.doc, `^${id}`)
    expect(ed.state.doc.nodeAt(at!)?.textContent).toContain('Segundo')
    expect(ed.state.doc.nodeAt(findAnchor(ed.state.doc, 'título')!)?.type.name).toBe('heading')
  })

  it('una caja de código guarda su id en la línea de apertura', () => {
    const ed = open('```js\nlet a = 1\n```\n')
    const id = ensureBlockId(ed, blockAt(ed.state, 1)!)
    expect(md(ed)).toBe(`\`\`\`js id=${id}\nlet a = 1\n\`\`\`\n`)
    expect(findAnchor(ed.state.doc, `^${id}`)).toBe(0)
  })

  it('el comentario va al final del bloque, delante de su ^id', () => {
    const ed = open('Texto ^abc\n')
    addComment(ed, blockWith(ed, 'Texto'), 'revisar esto')
    expect(md(ed)).toBe('Texto %%revisar esto%% ^abc\n')
  })

  it('los comentarios se listan por bloque y se borran sin dejar espacios', () => {
    const ed = open('Uno %%a%% y %%b%%\n\n- Dos %%c%%\n\n```js\nlet x\n```\n')
    addComment(ed, blockAt(ed.state, ed.state.doc.content.size - 3)!, 'mira "esto"')
    const threads = commentThreads(ed.state.doc)
    expect(threads.map((t) => [t.block.node.type.name, t.comments.map((c) => c.text)])).toEqual([
      ['paragraph', ['a', 'b']],
      ['listItem', ['c']],
      ['codeBlock', ["mira 'esto'"]],
    ])
    expect(md(ed)).toContain('```js comment="mira \'esto\'"\n')
    removeComment(ed, threads[0].block, threads[0].comments[1])
    // las posiciones cambian al borrar: se vuelven a leer
    const code = commentThreads(ed.state.doc)[2]
    removeComment(ed, code.block, code.comments[0])
    expect(md(ed)).toBe('Uno %%a%% y\n\n- Dos %%c%%\n\n```js\nlet x\n```\n')
  })

  it('una línea con solo una imagen o un PDF es un bloque de medio', () => {
    const ed = open('![foto|300](foto.png)\n\n![[doc.pdf]]\n\nTexto con ![i](i.png) dentro\n')
    const kinds: boolean[] = []
    ed.state.doc.forEach((n) => kinds.push(isMediaLine(n)))
    expect(kinds).toEqual([true, true, false])
  })
})
