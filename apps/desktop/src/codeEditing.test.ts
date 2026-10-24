// @vitest-environment jsdom
import { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import { afterEach, describe, expect, it } from 'vitest'
import { parseMarkdown } from '@onyx/format'
import { editorExtensions } from './editorExtensions'
import { commentStyle, languageId, languageName } from './codeLanguages'

let editor: Editor | null = null
afterEach(() => editor?.destroy())

/** Abre una caja de código y pone el cursor en `at` (desplazamiento dentro del código). */
function code(lang: string, text: string, at: number, to = at): Editor {
  editor = new Editor({ extensions: editorExtensions('es'), content: parseMarkdown(`\`\`\`${lang}\n${text}\n\`\`\`\n`) as never })
  const start = 1
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, start + at, start + to)))
  return editor
}

const key = (ed: Editor, k: string, extra: Partial<KeyboardEventInit> = {}) => {
  const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra })
  ed.view.someProp('handleKeyDown', (f) => f(ed.view, ev))
}
const type = (ed: Editor, ch: string) => {
  const { from, to } = ed.state.selection
  const handled = ed.view.someProp('handleTextInput', (f) => f(ed.view, from, to, ch, () => ed.state.tr.insertText(ch, from, to)))
  if (!handled) ed.view.dispatch(ed.state.tr.insertText(ch, from, to))
}
const text = (ed: Editor) => ed.state.doc.firstChild!.textContent
const caret = (ed: Editor) => ed.state.selection.from - 1

describe('cajas de código', () => {
  it('una caja vacía necesita dos Retroceso seguidos para borrarse', () => {
    const ed = code('js', '', 0)
    key(ed, 'Backspace')
    expect(ed.state.doc.firstChild!.type.name).toBe('codeBlock')
    expect(ed.view.dom.querySelector('.is-delete-armed')).not.toBeNull()
    key(ed, 'Backspace')
    expect(ed.state.doc.firstChild!.type.name).toBe('paragraph')
  })

  it('escribir entre los dos Retroceso cancela el aviso', () => {
    const ed = code('js', '', 0)
    key(ed, 'Backspace')
    type(ed, 'x')
    expect(ed.view.dom.querySelector('.is-delete-armed')).toBeNull()
    expect(text(ed)).toBe('x')
  })

  it('Intro conserva la sangría y la aumenta tras «{»', () => {
    const ed = code('js', 'if (x) {}', 8)
    key(ed, 'Enter')
    expect(text(ed)).toBe('if (x) {\n  \n}')
    expect(caret(ed)).toBe(11)
  })

  it('Python sangra 4 espacios tras «:»', () => {
    const ed = code('python', 'def f():', 8)
    key(ed, 'Enter')
    expect(text(ed)).toBe('def f():\n    ')
  })

  it('Tab y Mayús+Tab sangran varias líneas', () => {
    const ed = code('js', 'a\nb', 0, 3)
    key(ed, 'Tab')
    expect(text(ed)).toBe('  a\n  b')
    key(ed, 'Tab', { shiftKey: true })
    expect(text(ed)).toBe('a\nb')
  })

  it('Ctrl+/ comenta y descomenta con la sintaxis del lenguaje', () => {
    const ed = code('python', 'x = 1', 2)
    key(ed, '/', { ctrlKey: true })
    expect(text(ed)).toBe('# x = 1')
    key(ed, '/', { ctrlKey: true })
    expect(text(ed)).toBe('x = 1')
    const css = code('css', 'a { }', 0)
    key(css, '/', { ctrlKey: true })
    expect(text(css)).toBe('/* a { } */')
  })

  it('paréntesis y comillas se cierran solos', () => {
    const ed = code('js', 'f', 1)
    type(ed, '(')
    expect(text(ed)).toBe('f()')
    type(ed, ')')
    expect(text(ed)).toBe('f()')
    expect(caret(ed)).toBe(3)
  })

  it('lenguajes: alias, nombres y comentarios', () => {
    expect(languageId('py')).toBe('python')
    expect(languageName('ts')).toBe('TypeScript')
    expect(languageName(null)).toBe('Texto plano')
    expect(commentStyle('sql')).toEqual({ line: '--' })
    expect(commentStyle('html')).toEqual({ open: '<!--', close: '-->' })
  })
})
