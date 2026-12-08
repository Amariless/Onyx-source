import { lazy, Suspense, useEffect, useState, type ComponentProps, type ComponentType } from 'react'

/**
 * Componente que se descarga la primera vez que se muestra (vistas y diálogos
 * que no hacen falta al abrir la app: grafo, ajustes, exportar…). Mientras
 * llega no se dibuja nada en su sitio, sin tocar el resto de la ventana.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyView<T extends ComponentType<any>>(load: () => Promise<T>) {
  const Lazy = lazy(() => load().then((component) => ({ default: component })))
  return function LazyView(props: ComponentProps<T>) {
    return (
      <Suspense fallback={null}>
        <Lazy {...props} />
      </Suspense>
    )
  }
}

/**
 * Como `lazyView`, pero sin Suspense: el componente se monta de forma normal
 * cuando ya está cargado. El editor lo necesita: si Suspense lo «reconecta»,
 * los efectos que miran la vista de ProseMirror corren antes de que exista.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function deferredView<T extends ComponentType<any>>(load: () => Promise<T>) {
  let loaded: T | null = null
  let pending: Promise<T> | null = null
  const get = () => (pending ??= load().then((c) => (loaded = c)))
  return function DeferredView(props: ComponentProps<T>) {
    const [Comp, setComp] = useState<T | null>(() => loaded)
    useEffect(() => {
      if (Comp) return
      let alive = true
      void get().then((c) => alive && setComp(() => c))
      return () => {
        alive = false
      }
    }, [Comp])
    return Comp ? <Comp {...props} /> : null
  }
}
