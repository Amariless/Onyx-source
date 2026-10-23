import { useEffect, useMemo, useState, type JSX } from 'react'
import { FileText } from 'lucide-react'
import { EditorContent, useEditor, type JSONContent } from '@tiptap/react'
import { noteName, noteSection, parseMarkdown } from '@onyx/format'
import { EditorEnvContext, useEditorEnv } from '../editorEnv'

/** Profundidad máxima de notas incrustadas dentro de notas incrustadas. */
const MAX_DEPTH = 3

/**
 * `![[Nota]]`, `![[Nota#Sección]]` o `![[Nota#^id]]`: el contenido de la otra
 * nota se ve aquí, de solo lectura, y se actualiza cuando esa nota cambia.
 */
export function Transclusion({ path, subpath, label }: { path: string; subpath: string; label: string | null }): JSX.Element {
  const env = useEditorEnv()
  const [body, setBody] = useState<string | null>(null)
  const loop = env.embedChain.includes(path) && !subpath
  const tooDeep = env.embedChain.length >= MAX_DEPTH

  useEffect(() => {
    if (loop || tooDeep) return
    let alive = true
    env
      .readNote(path)
      .then((b) => alive && setBody(b))
      .catch(() => alive && setBody(''))
    return () => {
      alive = false
    }
    // `seq` cambia cuando algo del vault se guarda: la incrustación se refresca
  }, [path, env.readNote, env.query.seq, loop, tooDeep])

  const md = body === null ? null : noteSection(body, subpath)
  const title = label ?? `${noteName(path)}${subpath ? ` › ${subpath.replaceAll('#', ' › ')}` : ''}`
  return (
    <span className="transclusion" contentEditable={false}>
      <button type="button" className="transclusion-head" onClick={() => env.query.openNote(path)}>
        <span className="embed-icon">
          <FileText size={15} />
        </span>{' '}
        {title}
      </button>
      {loop || tooDeep ? (
        <span className="transclusion-note">{env.tr('embed.tooDeep')}</span>
      ) : body === null ? (
        <span className="q-loading" />
      ) : md === null ? (
        <span className="transclusion-note">{env.tr('embed.noSection', { name: subpath })}</span>
      ) : (
        <EmbeddedNote md={md} path={path} />
      )}
    </span>
  )
}

export function EmbeddedNote({ md, path }: { md: string; path: string }): JSX.Element {
  const env = useEditorEnv()
  const doc = useMemo(() => parseMarkdown(md), [md])
  const editor = useEditor(
    { extensions: env.extensions(), editable: false, content: doc as unknown as JSONContent },
    [doc],
  )
  // enlaces y adjuntos se resuelven desde la nota incrustada
  const inner = useMemo(() => ({ ...env, notePath: path, embedChain: [...env.embedChain, path] }), [env, path])
  return (
    <EditorEnvContext.Provider value={inner}>
      <EditorContent editor={editor} className="transclusion-body" />
    </EditorEnvContext.Provider>
  )
}
