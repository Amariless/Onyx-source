import { useEffect, useRef } from 'react'

/**
 * Cierra un menú flotante con un clic fuera o con Esc. Los botones que lo
 * abren llevan `data-popover-toggle`: pulsarlos no cuenta como «fuera», así
 * su propio clic lo cierra (en vez de cerrarlo y volver a abrirlo).
 */
export function useOutsideClose<T extends HTMLElement>(onClose: () => void) {
  const ref = useRef<T>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const down = (e: MouseEvent) => {
      const target = e.target as HTMLElement
      if (ref.current?.contains(target) || target.closest('[data-popover-toggle]')) return
      close.current()
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close.current()
    }
    // el clic que lo abrió no debe cerrarlo
    const timer = window.setTimeout(() => window.addEventListener('mousedown', down))
    window.addEventListener('keydown', esc)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('mousedown', down)
      window.removeEventListener('keydown', esc)
    }
  }, [])
  return ref
}
