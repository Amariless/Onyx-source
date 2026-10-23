import { useEffect, useState } from 'react'
import { FileText } from 'lucide-react'
import type { I18nKey } from '@onyx/i18n'
import { api } from '../api'

interface Props {
  tag: string
  seq: number
  onOpen: (path: string) => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/** Notas con una etiqueta (incluye las anidadas: `#proyecto` muestra `#proyecto/onyx`). */
export function TagView({ tag, seq, onOpen, tr }: Props) {
  const [paths, setPaths] = useState<string[] | null>(null)
  useEffect(() => {
    let alive = true
    api
      .notesWithTag(tag)
      .then((p) => alive && setPaths(p))
      .catch(() => alive && setPaths([]))
    return () => {
      alive = false
    }
  }, [tag, seq])

  return (
    <div className="view">
      <header className="view-header">
        <h1>
          <span className="view-tag">#{tag}</span>
        </h1>
        <p className="view-sub">{paths?.length === 1 ? tr('tags.one') : tr('tags.notes', { n: paths?.length ?? 0 })}</p>
      </header>
      <ul className="tag-notes">
        {(paths ?? []).map((p) => (
          <li key={p}>
            <button type="button" className="refs-note" onClick={() => onOpen(p)}>
              <FileText size={15} /> {p.split('/').pop()!.replace(/\.md$/i, '')}
              {p.includes('/') ? <span className="tag-note-dir">{p.slice(0, p.lastIndexOf('/'))}</span> : null}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
