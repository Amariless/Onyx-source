import { Extension } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'

export { editorActions, pendingFind, pendingFocus, textStats } from './editorBridge'
import { editorActions } from './editorBridge'

/** Clic en un `#tag` → vista de la etiqueta. */
export const ClickActions = Extension.create({
  name: 'onyxClicks',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('onyxClicks'),
        props: {
          handleClickOn: (_view, _pos, node, _nodePos, event, direct) => {
            if (!direct || node.type.name !== 'tag' || event.button !== 0) return false
            editorActions.openTag(String(node.attrs.tag))
            return true
          },
        },
      }),
    ]
  },
})

/**
 * Clic debajo de la última línea de la página: el cursor va a una línea
 * vacía al final. Si la última ya está vacía se usa esa; si no, se añade.
 * Devuelve si el clic era suyo (también lo usa el hueco bajo el editor).
 */
export function clickBelowEnd(view: EditorView, event: MouseEvent): boolean {
  if (event.button !== 0 || event.shiftKey || !view.editable) return false
  const { doc, schema } = view.state
  const last = doc.lastChild
  if (!last) return false
  const dom = view.nodeDOM(doc.content.size - last.nodeSize)
  if (!(dom instanceof HTMLElement)) return false
  const rect = dom.getBoundingClientRect()
  // oculto (bajo un título plegado): lo nuevo también quedaría oculto
  if (!rect.height || event.clientY <= rect.bottom) return false
  event.preventDefault()
  let tr = view.state.tr
  const empty = last.type.name === 'paragraph' && last.content.size === 0
  if (!empty) tr = tr.insert(doc.content.size, schema.nodes.paragraph.create())
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, tr.doc.content.size - 1)).scrollIntoView())
  view.focus()
  return true
}

export const ClickBelowEnd = Extension.create({
  name: 'onyxClickBelowEnd',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('onyxClickBelowEnd'),
        props: {
          handleDOMEvents: {
            mousedown: (view, event) => {
              const page = view.dom.getBoundingClientRect()
              if (event.clientX < page.left || event.clientX > page.right) return false
              return clickBelowEnd(view, event)
            },
          },
        },
      }),
    ]
  },
})

