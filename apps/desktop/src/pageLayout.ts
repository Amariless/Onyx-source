import type { EditorView } from '@tiptap/pm/view'

/**
 * Aire que dejan a cada lado de la vista las cajas ensanchadas (código,
 * imágenes): a la derecha van los comentarios y el índice de la página.
 * Es el mismo que `--wide-gutter` en el CSS.
 */
export const WIDE_GUTTER = 96

/** Ancho máximo de una caja ensanchada. */
export function wideMax(el: Element): number {
  const view = el.closest('.main-view') ?? document.documentElement
  return view.clientWidth - 2 * WIDE_GUTTER
}

/** Elemento que se ve de un bloque: la caja de código o el medio, si los hay. */
export function blockBox(view: EditorView, pos: number): HTMLElement | null {
  const dom = view.nodeDOM(pos) as HTMLElement | null
  if (!dom?.getBoundingClientRect) return null
  return (dom.querySelector?.(':scope > .onyx-code, :scope > .react-renderer .media-block') as HTMLElement | null) ?? dom
}

/**
 * Borde derecho (en pantalla) de un bloque para poner algo a su lado: el de
 * la columna de la página o, si el bloque (o su caja de fuera) se sale de
 * ella, el suyo.
 */
export function blockRight(view: EditorView, pos: number): number {
  const page = view.dom as HTMLElement
  const r = page.getBoundingClientRect()
  let right = r.right - parseFloat(getComputedStyle(page).paddingRight)
  const $pos = view.state.doc.resolve(pos)
  const top = $pos.depth > 0 ? $pos.before(1) : pos
  for (const at of new Set([pos, top])) {
    const el = blockBox(view, at)
    if (el) right = Math.max(right, el.getBoundingClientRect().right)
  }
  return right
}
