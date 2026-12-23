import { useEffect, useRef } from 'react'

const FOCUSABLE = 'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'

/** ¿Hay un diálogo abierto? (los atajos de la app no actúan por debajo) */
/** Hay un diálogo (o un archivo suelto encima de todo): los atajos de la app esperan. */
export const dialogOpen = () => document.querySelector('.dialog-overlay, .loose-view') !== null

/**
 * Lo que hace todo diálogo: Esc lo cierra, el foco no se escapa a lo de
 * detrás y, al cerrarse, vuelve a donde estaba. La referencia va en el
 * `dialog-overlay`. `onClose` null: ocupado, no se puede cerrar.
 */
export function useDialog(onClose: (() => void) | null) {
  const ref = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const before = document.activeElement as HTMLElement | null
    const items = () => [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null)
    if (!el.contains(before)) {
      el.tabIndex = -1
      el.focus({ preventScroll: true })
    }
    const key = (e: KeyboardEvent) => {
      // solo el diálogo de más arriba
      if ([...document.querySelectorAll('.dialog-overlay')].pop() !== el) return
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault()
        close.current?.()
      } else if (e.key === 'Tab') {
        const list = items()
        const at = list.indexOf(document.activeElement as HTMLElement)
        const next = e.shiftKey ? at <= 0 : at === -1 || at === list.length - 1
        if (!list.length || !next) return
        e.preventDefault()
        list[e.shiftKey ? list.length - 1 : 0].focus()
      }
    }
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('keydown', key)
      if (before?.isConnected) before.focus({ preventScroll: true })
    }
  }, [])
  return ref
}
