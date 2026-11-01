import { useEffect, useMemo, useRef, useState } from 'react'
import type { NoteSummary } from '@onyx/format'
import type { I18nKey } from '@onyx/i18n'
import { fuzzyFilter } from '../fuzzy'

export interface PaletteCommand {
  id: string
  label: string
  shortcut?: string
  run: () => void
}

interface Props {
  mode: 'notes' | 'commands' | 'templates'
  notes: NoteSummary[]
  /** Notas de la carpeta de plantillas (modo 'templates') */
  templates?: NoteSummary[]
  onPickTemplate?: (path: string) => void
  commands: PaletteCommand[]
  onOpenNote: (path: string) => void
  onCreateNote: (title: string) => void
  onClose: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

interface Row {
  key: string
  label: string
  detail?: string
  positions: number[]
  shortcut?: string
  run: () => void
}

/** Texto con las letras coincidentes resaltadas (sin HTML). */
function Highlighted({ text, positions }: { text: string; positions: number[] }) {
  const set = new Set(positions)
  return (
    <>
      {[...text].map((ch, i) =>
        set.has(i) ? (
          <mark key={i}>{ch}</mark>
        ) : (
          <span key={i}>{ch}</span>
        ),
      )}
    </>
  )
}

/**
 * Selector rápido de notas (Ctrl+O) y paleta de comandos (Ctrl+P), con
 * búsqueda difusa. En el selector, si nada coincide, Enter crea la nota.
 */
export function CommandPalette(props: Props) {
  const { mode, notes, commands, onOpenNote, onCreateNote, onClose, tr, templates = [], onPickTemplate } = props
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  const rows = useMemo<Row[]>(() => {
    if (mode === 'commands') {
      return fuzzyFilter(query, commands, (c) => c.label).map(({ item, positions }) => ({
        key: item.id,
        label: item.label,
        positions,
        shortcut: item.shortcut,
        run: item.run,
      }))
    }
    if (mode === 'templates') {
      return fuzzyFilter(query, templates, (n) => n.title, 60).map(({ item, positions }) => ({
        key: item.path,
        label: item.title,
        detail: item.path.includes('/') ? item.path.slice(0, item.path.lastIndexOf('/')) : undefined,
        positions,
        run: () => onPickTemplate?.(item.path),
      }))
    }
    const hits: Row[] = fuzzyFilter(query, notes, (n) => n.title, 60).map(({ item, positions }) => ({
      key: item.path,
      label: item.title,
      detail: item.path.includes('/') ? item.path.slice(0, item.path.lastIndexOf('/')) : undefined,
      positions,
      run: () => onOpenNote(item.path),
    }))
    const q = query.trim()
    if (q && !notes.some((n) => n.title.toLowerCase() === q.toLowerCase())) {
      hits.push({ key: '__create__', label: tr('palette.create', { name: q }), positions: [], run: () => onCreateNote(q) })
    }
    return hits
  }, [mode, query, notes, commands, onOpenNote, onCreateNote, tr, templates, onPickTemplate])

  useEffect(() => setSelected(0), [query, mode])

  useEffect(() => {
    listRef.current?.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  const choose = (row: Row | undefined) => {
    if (!row) return
    onClose()
    row.run()
  }

  return (
    <div className="palette-overlay" onMouseDown={onClose}>
      <div className="palette" role="dialog" aria-modal="true" aria-label={tr('keys.palette')} onMouseDown={(e) => e.stopPropagation()}>
        <input
          autoFocus
          className="palette-input"
          placeholder={tr(
            mode === 'notes'
              ? 'palette.notesPlaceholder'
              : mode === 'templates'
                ? 'palette.templatesPlaceholder'
                : 'palette.commandsPlaceholder',
          )}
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
        <div className="palette-list" ref={listRef} role="listbox">
          {rows.length === 0 ? (
            <div className="palette-empty">{tr(mode === 'templates' ? 'palette.noTemplates' : 'palette.empty')}</div>
          ) : null}
          {rows.map((row, i) => (
            <button
              key={row.key}
              type="button"
              role="option"
              aria-selected={i === selected}
              className={`palette-row ${i === selected ? 'is-active' : ''} ${row.key === '__create__' ? 'is-create' : ''}`}
              onMouseEnter={() => setSelected(i)}
              onClick={() => choose(row)}
            >
              <span className="palette-label">
                <Highlighted text={row.label} positions={row.positions} />
              </span>
              {row.detail ? <span className="palette-detail">{row.detail}</span> : null}
              {row.shortcut ? <kbd>{row.shortcut}</kbd> : null}
            </button>
          ))}
        </div>
        <div className="palette-hint">{tr('palette.hint')}</div>
      </div>
    </div>
  )
}
