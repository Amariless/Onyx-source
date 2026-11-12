import { lazy, Suspense, type ComponentProps, type ComponentType } from 'react'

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
