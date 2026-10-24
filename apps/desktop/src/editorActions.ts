import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'

/** Acciones de la app que el editor dispara (las conecta la nota abierta). */
export const editorActions = {
  openTag: (_tag: string) => {},
  /** Abre el asistente de IA sobre la selección o la nota */
  openAi: () => {},
  /** Inserta en la nota abierta una referencia a un archivo del vault (panel de archivos) */
  insertFile: (_vaultPath: string) => {},
  /** Abre el selector de portada de la página abierta */
  openCover: (() => {}) as (() => void) | undefined,
  /** «Añadir propiedad» de la página abierta (`/propiedad`) */
  addProperty: () => {},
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
