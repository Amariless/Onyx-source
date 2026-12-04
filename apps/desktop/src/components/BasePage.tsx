import { useEffect, useRef, useState } from 'react'
import { baseName } from '@onyx/format'
import type { QueryActions } from '../queryData'
import { BaseView } from './query/BaseView'
import { TitleField } from './TitleField'

interface Props {
  path: string
  /** Sube cuando el archivo cambió en disco */
  reloadSeq: number
  q: QueryActions
  onRename: (title: string) => Promise<boolean>
}

/** Carpeta de las filas: la del filtro `file.inFolder("…")`, si lo hay. */
const folderOf = (text: string) => /file\.inFolder\("((?:[^"\\]|\\.)*)"\)/.exec(text)?.[1] ?? null

/**
 * Un archivo `.base` abierto como página: la base de datos a pantalla
 * completa. Cada fila es una página (dentro de la carpeta de la base) y
 * cada columna, una de sus propiedades.
 */
export function BasePage({ path, reloadSeq, q, onRename }: Props) {
  const [text, setText] = useState<string | null>(null)
  const [title, setTitle] = useState(baseName(path).replace(/\.base$/i, ''))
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
        <TitleField
          className="base-title"
          value={title}
          onText={setTitle}
          onBlur={async () => {
            const name = title.trim()
            if (!name || name === baseName(path).replace(/\.base$/i, '')) return setTitle(baseName(path).replace(/\.base$/i, ''))
            if (!(await onRename(name))) setTitle(baseName(path).replace(/\.base$/i, ''))
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            e.currentTarget.blur()
          }}
          aria-label={q.tr('note.untitled')}
        />
      </header>
      <BaseView
        emptyHint={q.tr('base.explain', { folder: folderOf(text) ?? baseName(path).replace(/\.base$/i, '') })}
        text={text} from={path} q={q} onChangeText={save} storageKey={path} />
    </div>
  )
}
