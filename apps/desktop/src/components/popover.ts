import { useEffect, useRef } from 'react'

/**
 * Cierra un menú flotante con un clic fuera, con Esc o al perder la ventana
 * el foco. Los botones que lo abren llevan `data-popover-toggle`: pulsarlos no
 * cuenta como «fuera», así su propio clic lo cierra (en vez de cerrarlo y
 * volver a abrirlo).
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
    const down = (e: PointerEvent) => {
      const target = e.target as HTMLElement
      if (ref.current?.contains(target) || target.closest?.('[data-popover-toggle]')) return
      close.current()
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
