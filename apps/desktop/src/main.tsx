import React from 'react'
import ReactDOM from 'react-dom/client'
import { LucideProvider } from 'lucide-react'
import { App } from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { logError } from './api'
import { preloadIconPicker } from './icons'
import { isMobile } from './platform'
import '@fontsource-variable/inter/wght.css'
import '@fontsource-variable/inter/wght-italic.css'
import './styles.css'
import './shell.css'

// Móvil (Android/iOS): sin botones de ventana y con objetivos táctiles grandes
document.documentElement.dataset.platform = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ? 'mobile' : 'desktop'

// Android dibuja de borde a borde: zonas de la barra de estado, la cámara y
// la barra de navegación (las mide MainActivity.kt) → --safe-top… en CSS.
// Los iconos de esas barras, claros u oscuros según el tema de la app.
{
  const bridge = (window as { OnyxAndroid?: { insets(): string; setLightBars(light: boolean): void; haptic?(kind: string): void } }).OnyxAndroid
  if (bridge) {
    const apply = (z: Partial<Record<'top' | 'right' | 'bottom' | 'left' | 'keyboard', number>>) => {
      const root = document.documentElement
      for (const side of ['top', 'right', 'bottom', 'left'] as const) {
        root.style.setProperty(`--safe-${side}`, `${Math.round(z[side] ?? 0)}px`)
      }
      // el teclado: la ventana ya encoge por encima de él (MainActivity.kt);
      // su alto sirve al panel de formato, que ocupa su sitio
      const keyboard = Math.round(z.keyboard ?? 0)
      root.style.setProperty('--keyboard', `${keyboard}px`)
      root.classList.toggle('keyboard-open', keyboard > 0)
    }
    const read = () => {
      try {
        apply(JSON.parse(bridge.insets()))
      } catch {
        // sin medidas: se queda con env(safe-area-inset-*)
      }
    }
    read()
    window.addEventListener('onyx-insets', (e) => apply((e as CustomEvent).detail ?? {}))
    // pulsación larga que abre un menú de Onyx (no la de seleccionar texto,
    // que ya vibra sola): una vibración corta, como en las apps nativas
    window.addEventListener('contextmenu', (e) => {
      if (!e.defaultPrevented) return
      try {
        bridge.haptic?.('long')
      } catch {
        // versión antigua del puente
      }
    })
    window.addEventListener('resize', read)
    const bars = () => {
      try {
        bridge.setLightBars(document.documentElement.dataset.theme === 'light')
      } catch {
        // versión antigua del puente
      }
    }
    bars()
    new MutationObserver(bars).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  }
}

// Onyx usa sus propios menús contextuales: el nativo del webview nunca aparece.
document.addEventListener('contextmenu', (e) => e.preventDefault())

// lo que falla sin que nadie lo recoja, al registro (en Windows no hay consola)
window.addEventListener('error', (e) => logError('error', e.error ?? e.message))
window.addEventListener('unhandledrejection', (e) => logError('promesa rechazada', e.reason))

// webview demasiado antiguo: `public/compat.js` ya lo explica en pantalla
const tooOld = !!(window as { __onyxTooOld?: boolean }).__onyxTooOld
// en el móvil no: son ~16 MB de memoria para un selector que se abre poco
if (!tooOld && !isMobile()) preloadIconPicker()
if (!tooOld) ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {/* iconos de Lucide (ISC): trazo fino y tamaño de la interfaz */}
    <LucideProvider size={16} strokeWidth={1.75}>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </LucideProvider>
  </React.StrictMode>,
)

// El editor va aparte para que la ventana aparezca antes; se trae en cuanto
// la app queda ociosa, así abrir la primera página no espera a nadie.
if (!tooOld) {
  const idle = (fn: () => void) =>
    'requestIdleCallback' in window ? window.requestIdleCallback(fn, { timeout: 2000 }) : setTimeout(fn, 500)
  // y después el grafo (d3): abrirlo por primera vez ya no se traba al cargarlo
  const graph = () => idle(() => void import('./components/GraphView').catch(() => {}))
  idle(() => void import('./components/NoteEditor').then(graph, () => {}))
}
