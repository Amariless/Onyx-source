import type { NodeViewProps } from '@tiptap/core'
import { Puzzle } from 'lucide-react'
import { NodeViewContent, NodeViewWrapper } from '@tiptap/react'
import { useEffect, useState, type JSX } from 'react'
import { useEditorEnv } from '../editorEnv'
import { pluginHost } from './host'

/**
 * Bloque ` ```lenguaje ` que dibuja un plugin: en pantalla su resultado
 * (HTML saneado); el código se edita con «Editar» o al entrar con el cursor.
 */
export function PluginBlockView({ node, editor, getPos, selected }: NodeViewProps): JSX.Element {
  const { tr, notePath } = useEditorEnv()
  const lang = String(node.attrs.language ?? '')
  const source = node.textContent
  const [html, setHtml] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showSource, setShowSource] = useState(false)
  const [cursorInside, setCursorInside] = useState(false)

  useEffect(() => {
    let alive = true
    const id = window.setTimeout(() => {
      pluginHost
        .renderBlock(lang, source, notePath)
        .then((h) => {
          if (!alive) return
          setHtml(h)
          setError(null)
        })
        .catch((e: Error) => alive && setError(e.message))
    }, 250)
    return () => {
      alive = false
      window.clearTimeout(id)
    }
  }, [lang, source, notePath])

  useEffect(() => {
    const check = () => {
      const pos = typeof getPos === 'function' ? getPos() : null
      if (typeof pos !== 'number') return
      const { from, to } = editor.state.selection
      setCursorInside(from > pos && to < pos + node.nodeSize)
    }
    editor.on('selectionUpdate', check)
    return () => {
      editor.off('selectionUpdate', check)
    }
  }, [editor, getPos, node.nodeSize])

  const open = showSource || cursorInside
  const plugin = pluginHost.pluginName(pluginHost.getSnapshot().blocks.get(lang.toLowerCase()) ?? '')
  return (
    <NodeViewWrapper className={`onyx-query is-plugin ${selected ? 'is-selected' : ''}`} data-type="onyx-plugin-block">
      <div className="onyx-query-header" contentEditable={false}>
        <span className="onyx-query-kind">
          <Puzzle size={14} /> {plugin} · {lang}
        </span>
        {editor.isEditable ? (
          <button type="button" className="btn-ghost btn-small" onClick={() => setShowSource((x) => !x)}>
            {open ? tr('diagram.hideSource') : tr('diagram.editSource')}
          </button>
        ) : null}
      </div>
      <pre className={`onyx-query-source ${open ? '' : 'is-hidden'}`}>
        <NodeViewContent className="onyx-code-content" />
      </pre>
      <div className="onyx-query-result plugin-output" contentEditable={false}>
        {error ? <div className="q-error">{error}</div> : null}
        {html !== null ? <div dangerouslySetInnerHTML={{ __html: html }} /> : !error ? <div className="q-loading" /> : null}
      </div>
    </NodeViewWrapper>
  )
}
