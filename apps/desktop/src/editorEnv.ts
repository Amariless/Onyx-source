import { createContext, useContext } from 'react'
import type { I18nKey, Lang } from '@onyx/i18n'

/**
 * Contexto de la nota abierta para las vistas de nodo (chips, embeds…):
 * ruta de la nota, archivos del vault y acciones. Los NodeViews de TipTap se
 * renderizan dentro de <EditorContent>, así que heredan este contexto.
 */
export interface EditorEnv {
  notePath: string
  files: readonly string[]
  fileSet: ReadonlySet<string>
  lang: Lang
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
  /** Abre (o crea) la nota de un `[[wikilink]]`. */
  openLink: (target: string) => void
}

export const EditorEnvContext = createContext<EditorEnv>({
  notePath: '',
  files: [],
  fileSet: new Set(),
  lang: 'es',
  tr: (k) => k,
  openLink: () => {},
})

export const useEditorEnv = () => useContext(EditorEnvContext)
