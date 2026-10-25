import { useCallback, useEffect, useRef, useState } from 'react'
import { getCurrentWebview } from '@tauri-apps/api/webview'

/**
 * Zoom con Ctrl+rueda o Ctrl + / − / 0, como en un navegador. La barra
 * lateral tiene el suyo: lo que se amplía depende de dónde esté el ratón.
 *
 * El de la página es el zoom nativo del webview (las posiciones de los menús
 * y del editor siguen cuadrando); la barra lateral se escala aparte con
 * `transform`, compensando el nativo (escala = su zoom / el de la página).
 */
const STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2]
const KEY = 'onyx.zoom'

type Zooms = { page: number; sidebar: number }

function load(): Zooms {
  try {
    const z = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Zooms>
    const ok = (n: unknown) => (typeof n === 'number' && n >= STEPS[0] && n <= STEPS[STEPS.length - 1] ? n : 1)
    return { page: ok(z.page), sidebar: ok(z.sidebar) }
  } catch {
    return { page: 1, sidebar: 1 }
  }
}

function next(current: number, dir: 1 | -1 | 0): number {
  if (dir === 0) return 1
  // el escalón más cercano al zoom actual, y el siguiente en esa dirección
  const at = STEPS.reduce((best, s, k) => (Math.abs(s - current) < Math.abs(STEPS[best] - current) ? k : best), 0)
  return STEPS[Math.min(STEPS.length - 1, Math.max(0, at + dir))]
}

export function useZoom(onChange: (which: 'page' | 'sidebar', value: number) => void) {
  const [zoom, setZoom] = useState<Zooms>(load)
  const overSidebar = useRef(false)
  const notify = useRef(onChange)
  notify.current = onChange

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(zoom))
    } catch {
      // sin almacenamiento: solo esta sesión
    }
    getCurrentWebview()
      .setZoom(zoom.page)
      .catch(() => {
        // fuera de Tauri (navegador de desarrollo): zoom CSS de toda la página
        document.documentElement.style.setProperty('zoom', String(zoom.page))
      })
  }, [zoom])

  const change = useCallback((dir: 1 | -1 | 0, sidebar: boolean) => {
    setZoom((z) => {
      const which = sidebar ? 'sidebar' : 'page'
      const value = next(z[which], dir)
      if (value === z[which]) return z
      notify.current(which, value)
      return { ...z, [which]: value }
    })
  }, [])

  useEffect(() => {
    const move = (e: PointerEvent) => {
      overSidebar.current = !!(e.target as HTMLElement).closest?.('.sidebar-slot')
    }
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey || e.deltaY === 0) return
      // el PDF tiene su propio zoom
      if ((e.target as HTMLElement).closest?.('.pdf-view')) return
      e.preventDefault()
      change(e.deltaY < 0 ? 1 : -1, !!(e.target as HTMLElement).closest?.('.sidebar-slot'))
    }
    // Un oyente de la rueda que puede cancelarla obliga al webview a desplazar
    // la página en el hilo principal (va a saltos): solo se pone con Ctrl pulsado.
    let armed = false
    const arm = (on: boolean) => {
      if (on === armed) return
      armed = on
      if (on) window.addEventListener('wheel', wheel, { passive: false })
      else window.removeEventListener('wheel', wheel)
    }
    const release = (e: KeyboardEvent) => {
      if (e.key === 'Control' || e.key === 'Meta') arm(false)
    }
    const disarm = () => arm(false)
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Control' || e.key === 'Meta') arm(true)
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      const dir = e.key === '+' || e.key === '=' ? 1 : e.key === '-' || e.key === '_' ? -1 : e.key === '0' ? 0 : null
      if (dir === null) return
      e.preventDefault()
      change(dir, overSidebar.current)
    }
    window.addEventListener('pointermove', move, { passive: true })
    window.addEventListener('keydown', key, true)
    window.addEventListener('keyup', release, true)
    window.addEventListener('blur', disarm)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('keyup', release, true)
      window.removeEventListener('blur', disarm)
      arm(false)
    }
  }, [change])

  return zoom
}
