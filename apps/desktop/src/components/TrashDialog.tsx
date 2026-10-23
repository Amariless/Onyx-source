import { useCallback, useEffect, useMemo, useState } from 'react'
import { FileText, Folder, RotateCcw, Search, Trash2, X } from 'lucide-react'
import type { I18nKey, Lang } from '@onyx/i18n'
import { api, errorText, type TrashEntry } from '../api'
import type { ConfirmRequest } from './ConfirmDialog'

interface Props {
  lang: Lang
  /** Se restauró algo: la app refresca la lista (y puede abrirlo) */
  onRestored: (paths: string[]) => void
  confirm: (req: ConfirmRequest) => void
  onClose: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/** Lo que se borró a la vez (una página y su carpeta de subpáginas) se muestra y restaura junto. */
interface Item {
  key: string
  names: string[]
  label: string
  /** Carpeta donde estaba */
  from: string
  deleted: string | null
  isDir: boolean
  subpages: number
}

function group(entries: TrashEntry[]): Item[] {
  const byKey = new Map<string, TrashEntry[]>()
  for (const e of entries) {
    const key = e.group ? `g:${e.group}` : `n:${e.name}`
    byKey.set(key, [...(byKey.get(key) ?? []), e])
  }
  // en el orden de la lista (lo más reciente primero)
  return [...byKey.values()].map(itemOf)
}

function itemOf(list: TrashEntry[]): Item {
  // la página manda sobre su carpeta de subpáginas
  const main = list.find((e) => !e.is_dir) ?? list[0]
  const original = main.original ?? main.name
  const slash = original.lastIndexOf('/')
  const subpages = list.filter((e) => e.is_dir).reduce((n, e) => n + e.notes, 0)
  return {
    key: list.map((e) => e.name).join('|'),
    names: list.map((e) => e.name),
    label: original.slice(slash + 1).replace(/\.(md|base)$/i, ''),
    from: slash > 0 ? original.slice(0, slash) : '',
    deleted: main.deleted,
    isDir: main.is_dir,
    subpages,
  }
}

/** Papelera del proyecto (`.trash/`, la misma que usa Obsidian): restaurar o borrar para siempre. */
export function TrashDialog({ lang, onRestored, confirm, onClose, tr }: Props) {
  const [entries, setEntries] = useState<TrashEntry[] | null>(null)
  const [query, setQuery] = useState('')
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    api
      .listTrash()
      .then(setEntries)
      .catch((e) => {
        setEntries([])
        setError(errorText(lang, e))
      })
  }, [lang])
  useEffect(load, [load])

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onClose])

  const items = useMemo(() => {
    const all = group(entries ?? [])
    const q = query.trim().toLowerCase()
    return q ? all.filter((i) => i.label.toLowerCase().includes(q) || i.from.toLowerCase().includes(q)) : all
  }, [entries, query])

  const when = (iso: string | null) => {
    if (!iso) return ''
    const d = new Date(iso)
    const days = Math.round((Date.now() - d.getTime()) / 86_400_000)
    if (days < 1) return d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })
    if (days < 7) return new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }).format(-days, 'day')
    return d.toLocaleDateString(lang, { day: 'numeric', month: 'short', year: 'numeric' })
  }

  const restore = async (item: Item) => {
    try {
      const paths = await api.restoreTrash(item.names)
      load()
      onRestored(paths)
    } catch (e) {
      setError(errorText(lang, e))
    }
  }

  const purge = (names: string[], title: string) =>
    confirm({
      title,
      body: tr('trash.purgeBody'),
      confirm: tr('trash.purge'),
      cancel: tr('rename.cancel'),
      danger: true,
      onConfirm: () =>
        void api
          .purgeTrash(names)
          .then(load)
          .catch((e) => setError(errorText(lang, e))),
    })

  return (
    <div className="dialog-overlay" role="dialog" aria-modal="true" aria-label={tr('trash.title')} onMouseDown={onClose}>
      <div className="dialog trash-dialog" onMouseDown={(e) => e.stopPropagation()}>
        <div className="trash-head">
          <h2>{tr('trash.title')}</h2>
          <button type="button" className="sb-icon-btn" onClick={onClose} title={tr('sync.close')}>
            <X size={16} />
          </button>
        </div>
        <label className="trash-search">
          <Search size={15} />
          <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr('trash.search')} />
        </label>
        <div className="trash-list">
          {entries === null ? (
            <span className="q-loading" />
          ) : items.length === 0 ? (
            <p className="trash-empty">{query ? tr('palette.empty') : tr('trash.empty')}</p>
          ) : (
            items.map((it) => (
              <div key={it.key} className="trash-row">
                <span className="trash-icon">{it.isDir ? <Folder size={16} /> : <FileText size={16} />}</span>
                <span className="trash-texts">
                  <span className="trash-name">{it.label}</span>
                  <span className="trash-detail">
                    {[it.from || tr('trash.root'), it.subpages ? tr('trash.subpages', { n: it.subpages }) : '', when(it.deleted)]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <button type="button" className="sb-icon-btn" title={tr('trash.restore')} onClick={() => void restore(it)}>
                  <RotateCcw size={15} />
                </button>
                <button
                  type="button"
                  className="sb-icon-btn is-danger"
                  title={tr('trash.purge')}
                  onClick={() => purge(it.names, tr('trash.purgeTitle', { name: it.label }))}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))
          )}
        </div>
        {error ? <p className="error-text">{error}</p> : null}
        <div className="trash-foot">
          <span className="trash-hint">{tr('trash.hint')}</span>
          {entries && entries.length > 0 ? (
            <button type="button" className="btn-ghost btn-small is-danger" onClick={() => purge([], tr('trash.emptyTitle'))}>
              {tr('trash.emptyAll')}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
