/**
 * Arrastre de bloques (desde el asa ⋮⋮) en curso. Mientras dura, una página
 * de la barra lateral, un enlace a una página o una página incrustada en el
 * documento aceptan los bloques: al soltarlos, pasan al final de esa página.
 */
export interface BlockDrag {
  /** Página de donde salen los bloques (no se pueden soltar en ella misma) */
  from: string
  /** ¿Este elemento está dentro de lo que se arrastra? (no se suelta en sí mismo) */
  inside: (el: Element) => boolean
  moveTo: (target: string) => void
}

export const blockDrag: { current: BlockDrag | null } = { current: null }

/** Página a la que lleva un elemento del documento (enlace o página incrustada). */
export function pageTargetAt(el: EventTarget | null): { el: HTMLElement; path: string } | null {
  const hit = (el as Element | null)?.closest?.<HTMLElement>('.wikilink[data-preview], .wiki-embed[data-page]')
  if (!hit) return null
  const path = hit.dataset.preview ?? hit.dataset.page
  return path ? { el: hit, path } : null
}

/** Página destino válida para lo que se está arrastrando (o null). */
export function blockDropTarget(el: EventTarget | null): { el: HTMLElement; path: string } | null {
  const drag = blockDrag.current
  if (!drag) return null
  const t = pageTargetAt(el)
  if (!t || t.path === drag.from || drag.inside(t.el)) return null
  return t
}
