import { useEffect, useState } from 'react'
import { ListChecks, ScanSearch, Table2 } from 'lucide-react'
import type { NodeViewProps } from '@tiptap/core'
import { Fragment } from '@tiptap/pm/model'
import { NodeViewContent, NodeViewWrapper } from '@tiptap/react'
import { useEditorEnv } from '../../editorEnv'
import { BaseView } from './BaseView'
import { DataviewView } from './DataviewView'
import { TasksQueryView } from './TasksQueryView'

/** Lenguajes de bloque que se muestran como resultado de una consulta. */
export const QUERY_LANGS = new Set(['dataview', 'tasks', 'base'])

/**
 * Bloque ` ```dataview `, ` ```tasks ` o ` ```base `: en disco sigue siendo un
 * bloque de código (Obsidian lo entiende igual); en pantalla se ve el
 * resultado. La consulta se edita al pulsar «Editar» o al entrar con el cursor.
 */
export function QueryBlockView({ node, editor, getPos, selected }: NodeViewProps) {
  const env = useEditorEnv()
  const q = env.query
  const kind = String(node.attrs.language ?? '').toLowerCase()
  const [showSource, setShowSource] = useState(false)
  const [cursorInside, setCursorInside] = useState(false)
  const source = node.textContent

  // con el cursor dentro, la consulta se ve (nunca se escribe a ciegas)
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

  /** La vista de la base cambió su configuración: se reescribe el bloque. */
  const setSource = (text: string) => {
    const pos = typeof getPos === 'function' ? getPos() : null
    if (typeof pos !== 'number') return
    const tr = editor.state.tr.replaceWith(pos + 1, pos + node.nodeSize - 1, text ? editor.schema.text(text) : Fragment.empty)
    editor.view.dispatch(tr)
  }

  const open = showSource || cursorInside
  const label = kind === 'dataview' ? 'Dataview' : kind === 'tasks' ? q.tr('query.tasksLabel') : q.tr('query.baseLabel')
  return (
    <NodeViewWrapper className={`onyx-query is-${kind} ${selected ? 'is-selected' : ''}`} data-type="onyx-query">
      <div className="onyx-query-header" contentEditable={false}>
        <span className="onyx-query-kind">
          {kind === 'base' ? <Table2 size={14} /> : kind === 'tasks' ? <ListChecks size={14} /> : <ScanSearch size={14} />} {label}
        </span>
        <button type="button" className="btn-ghost btn-small" onClick={() => setShowSource((x) => !x)}>
          {open ? q.tr('query.hideSource') : q.tr('query.editSource')}
        </button>
      </div>
      <pre className={`onyx-query-source ${open ? '' : 'is-hidden'}`}>
        <NodeViewContent className="onyx-code-content" />
      </pre>
      <div className="onyx-query-result" contentEditable={false}>
        {kind === 'dataview' ? (
          <DataviewView source={source} from={env.notePath} q={q} />
        ) : kind === 'tasks' ? (
          <TasksQueryView source={source} q={q} />
        ) : (
          <BaseView text={source} from={env.notePath} q={q} onChangeText={setSource} embedded />
        )}
      </div>
    </NodeViewWrapper>
  )
}

/** `![[Libros.base]]` o `![[Libros.base#Vista]]` dentro de una nota. */
export function EmbeddedBase({ path, view }: { path: string; view?: string }) {
  const env = useEditorEnv()
  const q = env.query
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    q.readText(path)
      .then((t) => alive && setText(t))
      .catch(() => alive && setText(''))
    return () => {
      alive = false
    }
  }, [path, q])
  if (text === null) return <div className="q-loading" />
  return (
    <div className="onyx-query is-base is-embed" contentEditable={false}>
      <div className="onyx-query-header">
        <button type="button" className="q-link" onClick={() => q.openNote(path)}>
          <Table2 size={14} /> {path.split('/').pop()!.replace(/\.base$/i, '')}
        </button>
      </div>
      <BaseView
        text={text}
        from={env.notePath}
        q={q}
        initialView={view}
        storageKey={`${path}@${env.notePath}`}
        onChangeText={(t) => {
          setText(t)
          void q.writeText(path, t)
        }}
        embedded
      />
    </div>
  )
}
