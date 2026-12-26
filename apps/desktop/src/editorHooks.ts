import { useLayoutEffect, useMemo, useRef } from 'react'
import type { Editor } from '@tiptap/core'
import type { EditorProps } from '@tiptap/pm/view'

/**
 * `editorProps` con identidad fija: cada función llama a la de este render
 * (con su `path` y demás al día). Si cambiaran en cada render, TipTap
 * reconfiguraría la vista entera cada vez (en una nota grande, cientos de ms
 * por tecla).
 */
export function useStableEditorProps(props: EditorProps): EditorProps {
  const latest = useRef(props)
  latest.current = props
  return useMemo(() => {
    const live = latest.current as Record<string, unknown>
    const stable: Record<string, unknown> = {}
    for (const [name, value] of Object.entries(live)) {
      stable[name] =
        typeof value === 'function'
          ? (...args: unknown[]) => ((latest.current as Record<string, unknown>)[name] as (...a: unknown[]) => unknown)(...args)
          : value
    }
    return stable as EditorProps
  }, [])
}

/**
 * Al cerrar la nota, `EditorContent` (al desmontarse) volvía a dibujar la nota
 * entera sin sus vistas de React justo antes de que se destruyera el editor:
 * en una nota de 10 MB, 7 s con la ventana congelada al pasar a otra. Con la
 * marca, el parche de @tiptap/react se lo salta (el editor se destruye al
 * momento igualmente). Va en un efecto de diseño, que corre antes que el
 * desmontaje de los hijos; al volver a montarse (StrictMode) se quita.
 */
export function useQuickClose(editor: Editor | null) {
  useLayoutEffect(() => {
    if (!editor) return
    const marked = editor as Editor & { onyxClosing?: boolean }
    marked.onyxClosing = false
    return () => {
      marked.onyxClosing = true
    }
  }, [editor])
}
