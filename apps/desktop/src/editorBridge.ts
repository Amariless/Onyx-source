// Lo que comparten la app y el editor sin depender de TipTap: así la app
// arranca sin cargar el editor, que llega la primera vez que se abre una página.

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

/** La próxima página que se abra empieza con el cursor en el texto. */
export const pendingFocus = { body: false }

/** Fuente de datos: la actualiza el editor de la nota abierta. */
export const linkSource = {
  files: [] as readonly string[],
  notePath: '',
  createLabel: (name: string) => `+ ${name}`,
  emptyLabel: '…',
  lang: 'es' as 'es' | 'en',
  /** Enlace a la nota del diario de ese día (sin `.md`), o null sin diario */
  dailyTarget: (_date: Date): string | null => null,
  /** La fecha como texto («18 nov 2026») */
  dateText: (date: Date) => date.toLocaleDateString(),
}
