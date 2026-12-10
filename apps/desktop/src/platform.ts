/** Móvil (Android/iOS): sin botones de ventana, sin selector de carpetas y con objetivos táctiles grandes. */
export const isMobile = () => document.documentElement.dataset.platform === 'mobile'

/**
 * Zona en la que un menú flotante se ve entero: bajo la barra de arriba de
 * la página y por encima del teclado y de la barra de edición del móvil.
 */
export function usableArea(from?: Element | null): { top: number; bottom: number } {
  const vv = window.visualViewport
  let bottom = vv ? vv.offsetTop + vv.height : window.innerHeight
  const bar = document.querySelector('.mobile-edit-bar')
  if (bar) bottom = Math.min(bottom, bar.getBoundingClientRect().top)
  const view = from?.closest('.main-view > .view')
  const top = Math.max(vv?.offsetTop ?? 0, view?.getBoundingClientRect().top ?? 0)
  return { top: top + 8, bottom: bottom - 8 }
}

/** Vibración corta de Android (sin efecto en escritorio). `tick` es más suave. */
export function haptic(kind: 'long' | 'tick' = 'long') {
  try {
    ;(window as { OnyxAndroid?: { haptic?(kind: string): void } }).OnyxAndroid?.haptic?.(kind)
  } catch {
    // versión antigua del puente
  }
}
