import { useMemo, useRef } from 'react'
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

