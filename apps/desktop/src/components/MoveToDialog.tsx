import { useEffect, useMemo, useRef, useState } from 'react'
import { CornerLeftUp, FolderClosed } from 'lucide-react'
import { childFolderOf, type PageNode } from '@onyx/format'
import type { I18nKey } from '@onyx/i18n'
import { fuzzyFilter } from '../fuzzy'
import { PageGlyph, type PageIconData } from '../icons'

interface Props {
  /** Páginas que se mueven */
  paths: string[]
  tree: PageNode[]
  icons: ReadonlyMap<string, PageIconData>
  /** Carpeta destino ('' = primer nivel) */
  onMove: (toDir: string) => void
  onClose: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

interface Target {
  key: string
  name: string
  /** Ruta de páginas hasta ella («Proyecto › Notas») */
  trail: string
  dir: string
  page: string | null
}

/** Carpeta de una página (`a/b.md` → `a/b`), o la propia carpeta. */
const ownFolder = (path: string) => path.replace(/\.(md|base|pdf)$/i, '')

/**
 * «Mover a…»: elegir dónde va una página (dentro de otra o al primer nivel)
 * buscando por nombre, sin arrastrar (en el móvil, la única forma cómoda).
 */
export function MoveToDialog({ paths, tree, icons, onMove, onClose, tr }: Props) {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  const targets = useMemo(() => {
    const moving = paths.map(ownFolder)
    const out: Target[] = []
    const walk = (nodes: PageNode[], trail: string[]) => {
      for (const n of nodes) {
        // ni dentro de sí misma ni de sus subpáginas
        const at = n.path ? ownFolder(n.path) : (n.folder ?? '')
        if (moving.some((m) => at === m || at.startsWith(`${m}/`))) continue
        if (!n.path || /\.md$/i.test(n.path) || n.folder) {
          const dir = n.path ? childFolderOf(n.path, tree) : (n.folder ?? '')
          out.push({ key: n.path ?? `dir:${n.folder}`, name: n.name, trail: trail.join(' › '), dir, page: n.path })
        }
        walk(n.children, [...trail, n.name])
      }
    }
    walk(tree, [])
    return out
  }, [paths, tree])

  const rows = useMemo<Target[]>(() => {
    const root: Target = { key: '__root__', name: tr('move.root'), trail: '', dir: '', page: null }
    const q = query.trim()
    if (!q) return [root, ...targets]
    return fuzzyFilter(q, targets, (t) => t.name, 60).map((h) => h.item)
  }, [query, targets, tr])

  useEffect(() => setSelected(0), [query])
  useEffect(() => {
    listRef.current?.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  // ya está ahí: no se ofrece como destino útil
  const here = (dir: string) => paths.every((p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '') === dir)
  const choose = (row: Target | undefined) => {
    if (!row || here(row.dir)) return
    onClose()
    onMove(row.dir)
  }

  return (
    <div className="palette-overlay" onMouseDown={onClose}>
      <div className="palette move-dialog" role="dialog" aria-modal="true" aria-label={tr('move.title')} onMouseDown={(e) => e.stopPropagation()}>
        <input
          autoFocus
          className="palette-input"
          placeholder={paths.length > 1 ? tr('move.placeholderMany', { n: paths.length }) : tr('move.placeholder')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setSelected((s) => (rows.length ? (s + 1) % rows.length : 0))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setSelected((s) => (rows.length ? (s - 1 + rows.length) % rows.length : 0))
            } else if (e.key === 'Enter') {
              e.preventDefault()
              choose(rows[selected])
            } else if (e.key === 'Escape') {
              onClose()
            }
          }}
        />
        <div className="palette-list" ref={listRef} role="listbox" aria-label={tr('move.title')}>
          {rows.length === 0 ? <div className="palette-empty">{tr('palette.empty')}</div> : null}
          {rows.map((row, i) => {
            const current = here(row.dir)
            return (
              <button
                key={row.key}
                type="button"
                role="option"
                aria-selected={i === selected}
                aria-disabled={current}
                className={`palette-row move-row ${i === selected ? 'is-active' : ''} ${current ? 'is-current' : ''}`}
                onMouseEnter={() => setSelected(i)}
                onClick={() => choose(row)}
              >
                <span className="move-icon">
                  {row.key === '__root__' ? (
                    <CornerLeftUp size={15} />
                  ) : row.page ? (
                    <PageGlyph icon={icons.get(row.page) ?? null} size={15} />
                  ) : (
                    <FolderClosed size={15} />
                  )}
                </span>
                <span className="palette-label">{row.name}</span>
                {current ? <span className="palette-detail">{tr('move.here')}</span> : row.trail ? <span className="palette-detail">{row.trail}</span> : null}
              </button>
            )
          })}
        </div>
        <div className="palette-hint">{tr('move.hint')}</div>
      </div>
    </div>
  )
}
