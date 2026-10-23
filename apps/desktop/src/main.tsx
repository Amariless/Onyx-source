import React from 'react'
import ReactDOM from 'react-dom/client'
import { App } from './App'
import './styles.css'

// Móvil (Android/iOS): sin botones de ventana y con objetivos táctiles grandes
document.documentElement.dataset.platform = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ? 'mobile' : 'desktop'

// Onyx usa sus propios menús contextuales: el nativo del webview nunca aparece.
document.addEventListener('contextmenu', (e) => e.preventDefault())

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
