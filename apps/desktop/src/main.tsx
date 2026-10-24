import React from 'react'
import ReactDOM from 'react-dom/client'
import { LucideProvider } from 'lucide-react'
import { App } from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import './styles.css'
import './shell.css'

// Móvil (Android/iOS): sin botones de ventana y con objetivos táctiles grandes
document.documentElement.dataset.platform = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ? 'mobile' : 'desktop'

// Onyx usa sus propios menús contextuales: el nativo del webview nunca aparece.
document.addEventListener('contextmenu', (e) => e.preventDefault())

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {/* iconos de Lucide (ISC): trazo fino y tamaño de la interfaz */}
    <LucideProvider size={16} strokeWidth={1.75}>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </LucideProvider>
  </React.StrictMode>,
)
