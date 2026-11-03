import { useEffect, useRef } from 'react'

// El último elemento pulsado (y cuándo): al abrirse un menú, es el botón que
// lo abrió. Se escucha en captura antes que nadie.
let lastDown: { el: Element; at: number } | null = null
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', (e) => (lastDown = { el: e.target as Element, at: Date.now() }), true)
}

/**
 * El botón que acaba de abrir un menú: llamarlo al abrirse (en su efecto).
 * Null si se abrió con el teclado o hace rato.
 */
export function currentOpener(): Element | null {
  if (!lastDown || Date.now() - lastDown.at > 1000) return null
  return lastDown.el.closest?.('button, [role="button"], a') ?? null
}

/**
 * Cierra un menú por un clic fuera. Si el clic cae en el botón que lo abrió,
 * además se lo come: si no, ese botón lo volvería a abrir (pulsar otra vez el
 * botón de un desplegable debe cerrarlo).
 */
export function closeOutside(e: Event, opener: Element | null, close: () => void) {
  if (opener?.contains(e.target as Node)) {
    const eat = (ev: Event) => {
      ev.stopPropagation()
      ev.preventDefault()
    }
    opener.addEventListener('click', eat, { capture: true, once: true })
    window.setTimeout(() => opener.removeEventListener('click', eat, true), 800)
  }
  close()
}

/**
 * Cierra un menú flotante con un clic fuera, con Esc o al perder la ventana
 * el foco. Pulsar otra vez el botón que lo abrió lo cierra (ver
 * `closeOutside`); los que llevan `data-popover-toggle` lo hacen ellos mismos.
 *
 * Se escucha en fase de captura: la barra de título (zona de arrastre de la
 * ventana) detiene el evento antes de que llegue a `window` en burbuja.
 */
export function useOutsideClose<T extends HTMLElement>(onClose: () => void, active = true, closeOnBlur = true) {
  const ref = useRef<T>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    if (!active) return
    const opener = currentOpener()
    const down = (e: PointerEvent) => {
      const target = e.target as HTMLElement
      if (ref.current?.contains(target) || target.closest?.('[data-popover-toggle]')) return
      closeOutside(e, opener, () => close.current())
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close.current()
    }
    const blur = () => close.current()
    // el clic que lo abrió no debe cerrarlo
    const timer = window.setTimeout(() => {
      window.addEventListener('pointerdown', down, true)
      // (sin esto si el menú abre diálogos nativos: elegir archivo, color…)
      if (closeOnBlur) window.addEventListener('blur', blur)
    })
    window.addEventListener('keydown', esc, true)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('blur', blur)
      window.removeEventListener('keydown', esc, true)
    }
  }, [active, closeOnBlur])
  return ref
}
