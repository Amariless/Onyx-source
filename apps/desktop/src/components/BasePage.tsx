import { useEffect, useRef, useState } from 'react'
import { baseName } from '@onyx/format'
import type { QueryActions } from '../queryData'
import { BaseView } from './query/BaseView'

interface Props {
  path: string
  /** Sube cuando el archivo cambió en disco */
  reloadSeq: number
  q: QueryActions
  onRename: (title: string) => Promise<boolean>
}

/** Un archivo `.base` abierto como página: la base de datos a pantalla completa. */
export function BasePage({ path, reloadSeq, q, onRename }: Props) {
  const [text, setText] = useState<string | null>(null)
  const [title, setTitle] = useState(baseName(path).replace(/\.base$/i, ''))
  const [source, setSource] = useState(false)
  const own = useRef<string | null>(null)
  useEffect(() => setTitle(baseName(path).replace(/\.base$/i, '')), [path])

  useEffect(() => {
    let alive = true
    q.readText(path)
      .then((t) => {
        // lo que acabamos de escribir no se "recarga"
        if (alive && t !== own.current) setText(t)
      })
      .catch(() => alive && setText(''))
    return () => {
      alive = false
    }
    // q cambia con cada guardado; solo importa la ruta y los cambios externos
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, reloadSeq])

  const save = (t: string) => {
    own.current = t
    setText(t)
    void q.writeText(path, t)
  }

  if (text === null) return <div className="view" />
  return (
    <div className="view base-page">
      <header className="view-header">
        <input
          className="note-title-input base-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={async () => {
            const name = title.trim()
            if (!name || name === baseName(path).replace(/\.base$/i, '')) return setTitle(baseName(path).replace(/\.base$/i, ''))
            if (!(await onRename(name))) setTitle(baseName(path).replace(/\.base$/i, ''))
          }}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          aria-label={q.tr('note.untitled')}
        />
        <div className="view-tools">
          <button type="button" className={`btn-ghost btn-small ${source ? 'is-active' : ''}`} onClick={() => setSource((s) => !s)}>
            {'</>'} {q.tr('base.source')}
          </button>
        </div>
      </header>
      {source ? (
        <textarea
          key={text}
          className="base-source"
          spellCheck={false}
          defaultValue={text}
          onBlur={(e) => e.target.value !== text && save(e.target.value)}
        />
      ) : null}
      <BaseView text={text} from={path} q={q} onChangeText={save} storageKey={path} />
    </div>
  )
}
