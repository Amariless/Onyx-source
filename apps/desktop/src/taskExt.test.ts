// @vitest-environment jsdom
import { Editor } from '@tiptap/core'
import { afterEach, describe, expect, it } from 'vitest'
import { parseMarkdown, serializeMarkdown, type OnyxDoc } from '@onyx/format'
import { editorExtensions } from './editorExtensions'
import { afterTaskToggle } from './taskExt'

let editor: Editor | null = null
afterEach(() => editor?.destroy())

function open(md: string): Editor {
  editor = new Editor({ extensions: editorExtensions('es'), content: parseMarkdown(md) as never })
  return editor
}

const md = (ed: Editor) => serializeMarkdown(ed.getJSON() as unknown as OnyxDoc)

/** Marca/desmarca la tarea n-ésima como lo hace la casilla y aplica la lógica de Tasks. */
function toggle(ed: Editor, index: number, today = '2026-10-22') {
  let pos = -1
  let seen = 0
  ed.state.doc.descendants((n, p) => {
    if (pos !== -1) return false
    if (n.type.name === 'taskItem' && seen++ === index) pos = p
    return true
  })
  const node = ed.state.doc.nodeAt(pos)!
  ed.view.dispatch(ed.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, checked: !node.attrs.checked }))
  const tr = afterTaskToggle(ed.state, pos, today)
  if (tr) ed.view.dispatch(tr)
}

describe('tareas con formato Tasks en el editor', () => {
  it('una casilla normal no cambia de texto', () => {
    const ed = open('- [ ] leche\n')
    toggle(ed, 0)
    expect(md(ed)).toBe('- [x] leche\n')
  })

  it('completar añade ✅ y desmarcar lo quita (con formato dentro)', () => {
    const ed = open('- [ ] Ver **[[Informe]]** 📅 2026-10-25\n')
    toggle(ed, 0)
    expect(md(ed)).toBe('- [x] Ver **[[Informe]]** 📅 2026-10-25 ✅ 2026-10-22\n')
    toggle(ed, 0)
    expect(md(ed)).toBe('- [ ] Ver **[[Informe]]** 📅 2026-10-25\n')
  })

  it('una recurrente deja la siguiente encima, sin subtareas', () => {
    const ed = open('- [ ] Luz 🔁 every week 📅 2026-10-20\n  - [ ] sub\n- [ ] otra\n')
    toggle(ed, 0)
    expect(md(ed)).toBe(
      '- [ ] Luz 🔁 every week 📅 2026-10-27\n- [x] Luz 🔁 every week 📅 2026-10-20 ✅ 2026-10-22\n  - [ ] sub\n- [ ] otra\n',
    )
  })
})
