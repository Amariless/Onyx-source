import { Component, type ErrorInfo, type ReactNode } from 'react'
import { logError } from '../api'

const es = !/^en\b/i.test(navigator.language)

/**
 * Último recurso: un error al dibujar ya no deja la ventana vacía (sin barra
 * de título ni nada). Se ve qué pasó y se puede seguir o recargar; lo guardado
 * en disco no se toca.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Onyx: error de la interfaz', error, info.componentStack)
    logError('pantalla de error', `${error.stack ?? error.message}\n${info.componentStack ?? ''}`)
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <div className="crash-screen" data-tauri-drag-region>
        <div className="crash-card">
          <h1>{es ? 'Algo falló al dibujar esta vista' : 'Something went wrong drawing this view'}</h1>
          <p>{es ? 'Tus páginas están a salvo: lo guardado no se ha tocado.' : 'Your pages are safe: nothing saved was touched.'}</p>
          <pre>{String(error.message || error)}</pre>
          <div className="crash-actions">
            <button type="button" className="btn-primary" onClick={() => this.setState({ error: null })}>
              {es ? 'Seguir' : 'Continue'}
            </button>
            <button type="button" className="btn-ghost" onClick={() => location.reload()}>
              {es ? 'Recargar' : 'Reload'}
            </button>
          </div>
        </div>
      </div>
    )
  }
}
