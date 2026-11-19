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

/**
 * Para una vista (la página abierta, el grafo…): si falla, la barra lateral y
 * las pestañas siguen; cambiar de sitio (`resetKey`) lo vuelve a intentar.
 * Sin esto, una página que no se puede dibujar tiraba toda la app y, al
 * reabrirla, volvía a la misma página y a fallar otra vez.
 */
export class ViewBoundary extends Component<{ children: ReactNode; resetKey: string; onHome: () => void }, { error: Error | null; key: string }> {
  state = { error: null as Error | null, key: this.props.resetKey }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  static getDerivedStateFromProps(props: { resetKey: string }, state: { error: Error | null; key: string }) {
    return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Onyx: error en la vista', error, info.componentStack)
    logError('vista', `${error.stack ?? error.message}\n${info.componentStack ?? ''}`)
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <div className="view-crash" role="alert">
        <div className="crash-card">
          <h1>{es ? 'Esta vista no se pudo mostrar' : 'This view couldn’t be shown'}</h1>
          <p>
            {es
              ? 'El archivo sigue intacto en el disco. Puedes ir a otra página o volver a intentarlo.'
              : 'The file is untouched on disk. You can open another page or try again.'}
          </p>
          <pre>{String(error.message || error)}</pre>
          <div className="crash-actions">
            <button type="button" className="btn-primary" onClick={() => this.setState({ error: null })}>
              {es ? 'Reintentar' : 'Try again'}
            </button>
            <button type="button" className="btn-ghost" onClick={this.props.onHome}>
              {es ? 'Ir a Inicio' : 'Go home'}
            </button>
          </div>
        </div>
      </div>
    )
  }
}
