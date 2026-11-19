import { Component, type ComponentType, type ErrorInfo, type ReactNode } from 'react'
import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import { logError } from './api'

const es = !/^en\b/i.test(navigator.language)

class NodeBoundary extends Component<{ children: ReactNode; props: NodeViewProps }, { error: Error | null }> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Onyx: error en un bloque', error, info.componentStack)
    logError('bloque', `${this.props.props.node.type.name}: ${error.stack ?? error.message}`)
  }

  componentDidUpdate(prev: { props: NodeViewProps }) {
    // el bloque cambió (se editó su texto): se vuelve a intentar
    if (this.state.error && prev.props.node !== this.props.props.node) this.setState({ error: null })
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    const { node } = this.props.props
    const message = String(error.message || error)
    if (node.type.isInline) {
      return (
        <NodeViewWrapper as="span" className="node-crash is-inline" title={message}>
          {node.textContent || String(node.attrs.target ?? node.attrs.source ?? '⚠')}
        </NodeViewWrapper>
      )
    }
    return (
      <NodeViewWrapper className="node-crash" title={message}>
        <div className="node-crash-note" contentEditable={false}>
          {es ? 'Este bloque no se pudo mostrar' : 'This block couldn’t be shown'}: {message}
        </div>
        {/* con contenido editable (código, aviso): sigue ahí, como texto */}
        {node.isLeaf ? node.textContent ? <pre>{node.textContent}</pre> : null : <NodeViewContent className="node-crash-content" />}
      </NodeViewWrapper>
    )
  }
}

/**
 * Un bloque que falla al dibujarse (un diagrama, una consulta, una fórmula)
 * se queda en un aviso con su texto; el resto de la página sigue editable.
 */
export function safeNodeView<P extends NodeViewProps>(View: ComponentType<P>) {
  function Safe(props: P) {
    return (
      <NodeBoundary props={props}>
        <View {...props} />
      </NodeBoundary>
    )
  }
  Safe.displayName = `Safe(${View.displayName ?? View.name ?? 'NodeView'})`
  return Safe
}
