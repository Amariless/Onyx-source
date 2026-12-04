import { Extension } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'

/** Acciones de la app que el editor dispara (las conecta la nota abierta). */
export const editorActions = {
  openTag: (_tag: string) => {},
  /** Abre el asistente de IA sobre la selección o la nota */
  openAi: () => {},
  /** Inserta en la nota abierta una referencia a un archivo del vault (panel de archivos) */
  insertFile: (_vaultPath: string, _at?: number) => {},
  /** Abre el selector de portada de la página abierta */
  openCover: (() => {}) as (() => void) | undefined,
  /** «Añadir propiedad» de la página abierta (`/propiedad`) */
  addProperty: () => {},
  /** Cambia el icono de una página (clic en el icono de un enlace a ella) */
  pickPageIcon: (_path: string, _anchor: DOMRect) => {},
  /** Abre la barra de buscar de la nota abierta con `text` (salta a la primera) */
  find: (_text: string) => {},
  /** Clases de la página (`cssclasses` del frontmatter, como en Obsidian) */
  cssClasses: (() => []) as () => string[],
  /** Pone o quita clases de la página (las de `off` se quitan siempre) */
  setCssClass: (_cls: string, _on: boolean, _off: string[] = []) => {},
  /** ¿Está bloqueada la página abierta? (`locked: true`: solo lectura) */
  locked: () => false,
  setLocked: (_on: boolean) => {},
  /** Palabras y caracteres de la nota abierta (o de la selección, si hay) */
  stats: (() => null) as () => { words: number; chars: number; selection: boolean } | null,
}

/** Búsqueda que la nota `path` abre en cuanto carga (resultado de buscar en el contenido). */
export const pendingFind: { path: string | null; text: string } = { path: null, text: '' }

/** Cuenta palabras y caracteres (sin espacios) de un texto. */
export function textStats(text: string) {
  const words = text.match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu)?.length ?? 0
  return { words, chars: text.replace(/\s/g, '').length }
}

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

/** La próxima página que se abra empieza con el cursor en el texto. */
export const pendingFocus = { body: false }
