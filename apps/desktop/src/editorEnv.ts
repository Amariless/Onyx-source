import { createContext, useContext } from 'react'
import type { Extensions } from '@tiptap/core'
import type { I18nKey, Lang } from '@onyx/i18n'
import type { CalloutType } from './callouts'
import type { PageIconData } from './icons'
import { noQueryActions, type QueryActions } from './queryData'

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
  /** Abre (o crea) la nota de un `[[wikilink]]` (con `newTab`, en una pestaña nueva). */
  openLink: (target: string, newTab?: boolean) => void
  /** Datos y acciones de las consultas incrustadas (bases, Dataview, Tasks) */
  query: QueryActions
  /** Tipos de callout propios (configuración y fragmentos CSS de Obsidian) */
  callouts: readonly CalloutType[]
  /** Cuerpo Markdown de otra nota (transclusión `![[nota#sección]]`) */
  readNote: (path: string) => Promise<string>
  /** Notas incrustadas que contienen esta vista (evita bucles) */
  embedChain: readonly string[]
  /** Esquema del editor, para las notas incrustadas de solo lectura */
  extensions: () => Extensions
  /** Iconos de las páginas (los enlaces los muestran) */
  icons: ReadonlyMap<string, PageIconData>
  /**
   * Archivo suelto (sin proyecto): URL de un medio por su ruta relativa a la
   * carpeta de la nota. Sin proyecto no hay renombrar, abrir ni notas incrustadas.
   */
  fileUrl?: (rel: string) => string
}

export const EditorEnvContext = createContext<EditorEnv>({
  notePath: '',
  files: [],
  fileSet: new Set(),
  lang: 'es',
  tr: (k) => k,
  openLink: () => {},
  query: noQueryActions,
  callouts: [],
  readNote: async () => '',
  embedChain: [],
  extensions: () => [],
  icons: new Map(),
})

export const useEditorEnv = () => useContext(EditorEnvContext)
