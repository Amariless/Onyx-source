import { useEffect, useMemo, useState } from 'react'
import type { AssetUsage } from '@onyx/format'
import type { I18nKey, Lang } from '@onyx/i18n'
import { api, errorText, vaultFileUrl } from '../api'

interface Props {
  seq: number
  lang: Lang
  onOpen: (path: string) => void
  /** Algo cambió en el vault (renombrado/papelera): refrescar listas */
  onChanged: () => Promise<void> | void
  /** Guardar lo pendiente antes de tocar archivos */
  beforeChange: () => Promise<void>
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

type Filter = 'all' | 'images' | 'audio' | 'video' | 'docs' | 'otros' | 'orphans'

const ICON: Record<string, string> = {
  images: '🖼',
  audio: '🎵',
  video: '🎬',
  docs: '📕',
  otros: '📎',
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let n = bytes / 1024
  let u = 0
  while (n >= 1024 && u < units.length - 1) {
    n /= 1024
    u++
  }
  return `${n < 10 ? n.toFixed(1) : Math.round(n)} ${units[u]}`
}

/**
 * Biblioteca de adjuntos: todo lo que no es una nota, con dónde se usa.
 * Los huérfanos (sin ninguna nota que los use) se pueden mandar a la papelera.
 */
export function AssetsView({ seq, lang, onOpen, onChanged, beforeChange, tr }: Props) {
  const [assets, setAssets] = useState<AssetUsage[] | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    api
      .assetLibrary()
      .then((a) => alive && setAssets(a))
      .catch(() => alive && setAssets([]))
    return () => {
      alive = false
    }
  }, [seq])

  const list = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (assets ?? [])
      .filter((a) => (filter === 'all' ? true : filter === 'orphans' ? a.used_by.length === 0 : a.kind === filter))
      .filter((a) => !q || a.path.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  }, [assets, filter, query])

  const orphans = (assets ?? []).filter((a) => a.used_by.length === 0)
  const total = (assets ?? []).reduce((n, a) => n + a.size, 0)
  const current = (assets ?? []).find((a) => a.path === selected) ?? null

  const flash = (text: string) => {
    setMsg(text)
    window.setTimeout(() => setMsg(null), 3000)
  }

  const trash = async (a: AssetUsage) => {
    const ask = a.used_by.length ? tr('assets.confirmTrashUsed', { n: a.used_by.length }) : tr('assets.confirmTrash')
    if (!window.confirm(ask)) return
    try {
      await beforeChange()
      await api.trashPath(a.path)
      setSelected(null)
      await onChanged()
      flash(tr('assets.trashed'))
    } catch (e) {
      flash(errorText(lang, e))
    }
  }

  const rename = async (a: AssetUsage, name: string) => {
    try {
      await beforeChange()
      const res = await api.renameAsset(a.path, name)
      setRenaming(null)
      setSelected(res.asset.path)
      await onChanged()
      flash(tr('rename.done', { n: res.updated.length }))
    } catch (e) {
      flash(errorText(lang, e))
    }
  }

  const chips: [Filter, I18nKey][] = [
    ['all', 'assets.all'],
    ['images', 'assets.images'],
    ['audio', 'assets.audio'],
    ['video', 'assets.video'],
    ['docs', 'assets.docs'],
    ['otros', 'assets.other'],
    ['orphans', 'assets.orphans'],
  ]

  return (
    <div className="view">
      <div className="assets-layout">
        <div className="assets-main">
          <header className="view-header">
            <h1>📎 {tr('assets.title')}</h1>
            <p className="view-sub">
              {tr('assets.summary', {
                n: assets?.length ?? 0,
                size: formatSize(total),
                orphans: orphans.length,
              })}
            </p>
            <div className="view-tools">
              <input
                className="view-filter"
                type="search"
                placeholder={tr('assets.filter')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <div className="view-chips">
              {chips.map(([f, label]) => (
                <button
                  key={f}
                  type="button"
                  className={`settings-chip ${filter === f ? 'is-active' : ''}`}
                  onClick={() => setFilter(f)}
                >
                  {tr(label)}
                </button>
              ))}
            </div>
          </header>

          {assets !== null && list.length === 0 ? <p className="view-empty">{tr('assets.empty')}</p> : null}

          <div className="assets-grid">
            {list.map((a) => (
              <button
                key={a.path}
                type="button"
                className={`asset-card ${selected === a.path ? 'is-active' : ''}`}
                onClick={() => setSelected(selected === a.path ? null : a.path)}
              >
                <span className="asset-thumb">
                  {a.kind === 'images' ? (
                    <img src={vaultFileUrl(a.path)} alt="" loading="lazy" />
                  ) : (
                    <span>{ICON[a.kind] ?? '📎'}</span>
                  )}
                </span>
                <span className="asset-name" title={a.path}>
                  {a.name}
                </span>
                <span className="asset-meta">
                  {formatSize(a.size)} ·{' '}
                  {a.used_by.length === 1 ? (
                    tr('assets.usedInOne')
                  ) : a.used_by.length ? (
                    tr('assets.usedIn', { n: a.used_by.length })
                  ) : (
                    <em>{tr('assets.unused')}</em>
                  )}
                </span>
              </button>
            ))}
          </div>
        </div>

        {current ? (
          <aside className="asset-detail">
            <h3 title={current.path}>{current.name}</h3>
            <p className="asset-path">{current.path}</p>
            {renaming !== null ? (
              <input
                autoFocus
                className="view-filter"
                value={renaming}
                onChange={(e) => setRenaming(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void rename(current, renaming)
                  if (e.key === 'Escape') setRenaming(null)
                }}
                onBlur={() => setRenaming(null)}
              />
            ) : null}
            <div className="asset-actions">
              <button
                type="button"
                className="btn-ghost btn-small"
                onClick={() => setRenaming(current.name.replace(/\.[^.]+$/, ''))}
              >
                {tr('menu.rename')}
              </button>
              <button type="button" className="btn-ghost btn-small is-danger" onClick={() => void trash(current)}>
                {tr('assets.trash')}
              </button>
            </div>
            <h4>{tr('assets.usedBy')}</h4>
            {current.used_by.length === 0 ? <p className="refs-empty">{tr('assets.unused')}</p> : null}
            {current.used_by.map((p) => (
              <button key={p} type="button" className="refs-note" onClick={() => onOpen(p)}>
                📄 {p.split('/').pop()!.replace(/\.md$/i, '')}
              </button>
            ))}
          </aside>
        ) : null}
      </div>
      {msg ? <div className="toast">{msg}</div> : null}
    </div>
  )
}
