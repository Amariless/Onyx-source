import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  ChevronDown,
  ChevronRight,
  CornerDownLeft,
  ExternalLink,
  File,
  FileAudio,
  FileText,
  FileVideo,
  Image as ImageIcon,
  Info,
  Pencil,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { noteName, type AssetUsage, type PageNode } from '@onyx/format'
import type { I18nKey, Lang } from '@onyx/i18n'
import { api, errorText, vaultFileUrl } from '../api'
import { AudioPlayer } from './AudioPlayer'
import { PageGlyph, type PageIconData } from '../icons'
import type { ConfirmRequest } from './ConfirmDialog'
import { isMobile } from '../platform'
import { useDialog } from '../dialogs'

type Kind = 'all' | 'images' | 'audio' | 'video' | 'docs' | 'otros'
type Mode = 'page' | 'all' | 'tree'

/** Tipo de los datos al arrastrar un archivo del panel a una página (lleva su ruta). */
export const FILE_DRAG_TYPE = 'application/x-onyx-file'

const KIND_ICON: Record<string, typeof File> = { images: ImageIcon, audio: FileAudio, video: FileVideo, docs: FileText, otros: File }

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

interface Props {
  /** Página abierta (sus archivos salen en «Esta página») */
  current: string | null
  tree: PageNode[]
  icons: ReadonlyMap<string, PageIconData>
  seq: number
  lang: Lang
  onOpenPage: (path: string) => void
  /** Inserta una referencia al archivo en la página abierta */
  onInsert: ((path: string) => void) | null
  onChanged: () => Promise<void> | void
  beforeChange: () => Promise<void>
  confirm: (req: ConfirmRequest) => void
  onClose: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/**
 * Archivos del proyecto (imágenes, audio, vídeo, documentos…) desde la propia
 * página: los de esta página, todos, o recorriendo las páginas como carpetas
 * desplegables para ver qué archivos usa cada una. Se filtran por tipo.
 */
export function FilesPanel(props: Props) {
  const { current, tree, icons, seq, lang, onOpenPage, onInsert, onChanged, beforeChange, confirm, onClose, tr } = props
  const [assets, setAssets] = useState<AssetUsage[] | null>(null)
  const [mode, setMode] = useState<Mode>('page')
  const [kind, setKind] = useState<Kind>('all')
  const [query, setQuery] = useState('')
  const [preview, setPreview] = useState<{ asset: AssetUsage; renaming?: boolean } | null>(null)
  /** Menú pequeño del clic derecho sobre un archivo */
  const [ctx, setCtx] = useState<{ asset: AssetUsage; x: number; y: number } | null>(null)

  useEffect(() => {
    if (!ctx) return
    const close = (e: Event) => {
      if (!(e.target as HTMLElement).closest?.('.files-ctx')) setCtx(null)
    }
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setCtx(null)
    window.addEventListener('pointerdown', close, true)
    window.addEventListener('scroll', close, true)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointerdown', close, true)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('keydown', key)
    }
  }, [ctx])
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)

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

  const matches = (a: AssetUsage) =>
    (kind === 'all' || a.kind === kind) && (!query.trim() || a.name.toLowerCase().includes(query.trim().toLowerCase()))
  const all = assets ?? []
  const filtered = all.filter(matches)
  const onPage = current ? filtered.filter((a) => a.used_by.includes(current)) : []

  // sin archivos en la página: se empieza por «Todos»
  useEffect(() => {
    if (!current || (assets && !assets.some((a) => a.used_by.includes(current)))) setMode('all')
    // solo al cargar o cambiar de página
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assets === null, current])

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: all.length }
    for (const a of all) c[a.kind] = (c[a.kind] ?? 0) + 1
    return c
  }, [all])

  const byPage = useMemo(() => {
    const m = new Map<string, AssetUsage[]>()
    for (const a of filtered) for (const p of a.used_by) m.set(p, [...(m.get(p) ?? []), a])
    return m
  }, [filtered])

  const fileRow = (a: AssetUsage, depth = 0) => {
    const Icon = KIND_ICON[a.kind] ?? File
    return (
      <button
        key={`${a.path}@${depth}`}
        type="button"
        className="file-row"
        style={{ paddingLeft: 8 + depth * 14 }}
        onClick={() => setPreview({ asset: a })}
        onContextMenu={(e) => {
          e.preventDefault()
          setCtx({ asset: a, x: e.clientX, y: e.clientY })
        }}
        // se arrastra tal cual a la página abierta para insertarlo
        draggable={!!onInsert}
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = 'copy'
          e.dataTransfer.setData(FILE_DRAG_TYPE, a.path)
          e.dataTransfer.setData('text/plain', a.name)
          const thumb = e.currentTarget.querySelector('.file-thumb') as HTMLElement | null
          if (thumb) e.dataTransfer.setDragImage(thumb, 16, 16)
        }}
        title={`${a.path}\n${tr(onInsert ? 'files.dragHint' : 'files.ctxHint')}`}
      >
        <span className="file-thumb">
          {a.kind === 'images' ? <img src={vaultFileUrl(a.path)} alt="" loading="lazy" /> : <Icon size={18} />}
        </span>
        <span className="file-texts">
          <span className="file-name">{a.name}</span>
          <span className="file-meta">
            {formatSize(a.size)} ·{' '}
            {a.used_by.length === 0
              ? tr('assets.unused')
              : a.used_by.length === 1
                ? noteName(a.used_by[0])
                : tr('assets.usedIn', { n: a.used_by.length })}
          </span>
        </span>
      </button>
    )
  }

  /** Total de archivos de una página y sus subpáginas (con el filtro actual). */
  const total = (node: PageNode): number =>
    (node.path ? (byPage.get(node.path)?.length ?? 0) : 0) + node.children.reduce((n, c) => n + total(c), 0)

  const pageNode = (node: PageNode, depth: number): ReactNode => {
    const n = total(node)
    if (n === 0) return null
    const id = node.path ?? `dir:${node.folder}`
    const isOpen = open.has(id)
    const own = node.path ? (byPage.get(node.path) ?? []) : []
    return (
      <div key={id}>
        <button
          type="button"
          className="file-page"
          style={{ paddingLeft: 4 + depth * 14 }}
          onClick={() =>
            setOpen((prev) => {
              const next = new Set(prev)
              if (next.has(id)) next.delete(id)
              else next.add(id)
              return next
            })
          }
        >
          {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <PageGlyph icon={node.path ? icons.get(node.path) : null} size={15} />
          <span className="file-page-name">{node.name}</span>
          <span className="sb-count">{n}</span>
        </button>
        {isOpen ? (
          <>
            {own.map((a) => fileRow(a, depth + 1))}
            {node.children.map((c) => pageNode(c, depth + 1))}
          </>
        ) : null}
      </div>
    )
  }

  const unused = filtered.filter((a) => a.used_by.length === 0)

  const trash = (a: AssetUsage) =>
    confirm({
      title: tr('assets.trash'),
      body: a.used_by.length ? tr('assets.confirmTrashUsed', { n: a.used_by.length }) : tr('assets.confirmTrash'),
      confirm: tr('assets.trash'),
      cancel: tr('rename.cancel'),
      danger: true,
      onConfirm: async () => {
        try {
          await beforeChange()
          await api.trashPath(a.path)
          setPreview(null)
          await onChanged()
        } catch (e) {
          setError(errorText(lang, e))
        }
      },
    })

  const chips: [Kind, I18nKey][] = [
    ['all', 'assets.all'],
    ['images', 'assets.images'],
    ['audio', 'assets.audio'],
    ['video', 'assets.video'],
    ['docs', 'assets.docs'],
    ['otros', 'assets.other'],
  ]

  return (
    <aside className="files-panel" aria-label={tr('files.title')}>
      <header className="files-head">
        <h3>{tr('files.title')}</h3>
        <button type="button" className="sb-icon-btn" onClick={onClose} aria-label={tr('settings.close')}>
          <X size={17} />
        </button>
      </header>
      <div className="seg" role="tablist">
        {current ? (
          <button type="button" role="tab" aria-selected={mode === 'page'} className={mode === 'page' ? 'is-active' : ''} onClick={() => setMode('page')}>
            {tr('files.thisPage')}
          </button>
        ) : null}
        <button type="button" role="tab" aria-selected={mode === 'all'} className={mode === 'all' ? 'is-active' : ''} onClick={() => setMode('all')}>
          {tr('assets.all')}
        </button>
        <button type="button" role="tab" aria-selected={mode === 'tree'} className={mode === 'tree' ? 'is-active' : ''} onClick={() => setMode('tree')}>
          {tr('files.byPage')}
        </button>
      </div>
      <div className="files-search">
        <Search size={14} />
        <input value={query} placeholder={tr('assets.filter')} onChange={(e) => setQuery(e.target.value)} />
      </div>
      <div className="files-chips">
        {chips
          .filter(([k]) => k === 'all' || counts[k])
          .map(([k, label]) => (
            <button key={k} type="button" className={`chip ${kind === k ? 'is-active' : ''}`} onClick={() => setKind(k)}>
              {tr(label)} <span className="chip-count">{counts[k] ?? 0}</span>
            </button>
          ))}
      </div>
      <div className="files-body">
        {error ? <p className="error-text">{error}</p> : null}
        {assets === null ? <p className="files-empty">…</p> : null}
        {assets !== null && mode === 'page' ? (
          onPage.length ? onPage.map((a) => fileRow(a)) : <p className="files-empty">{tr(isMobile() ? 'files.noneHereTouch' : 'files.noneHere')}</p>
        ) : null}
        {assets !== null && mode === 'all' ? (
          filtered.length ? filtered.map((a) => fileRow(a)) : <p className="files-empty">{tr('assets.empty')}</p>
        ) : null}
        {assets !== null && mode === 'tree' ? (
          <>
            {tree.map((n) => pageNode(n, 0))}
            {unused.length ? (
              <div>
                <div className="menu-label">{tr('assets.orphans')}</div>
                {unused.map((a) => fileRow(a))}
              </div>
            ) : null}
            {filtered.length === 0 ? <p className="files-empty">{tr('assets.empty')}</p> : null}
          </>
        ) : null}
      </div>

      {ctx
        ? createPortal(
            <div className="context-menu files-ctx" style={{ left: Math.min(ctx.x, window.innerWidth - 230), top: Math.min(ctx.y, window.innerHeight - 200) }} role="menu">
              {onInsert ? (
                <button role="menuitem" onClick={() => {
                  setCtx(null)
                  onInsert(ctx.asset.path)
                }}>
                  <CornerDownLeft size={15} /> {tr('files.insert')}
                </button>
              ) : null}
              <button
                role="menuitem"
                onClick={() => {
                  setCtx(null)
                  if (/\.pdf$/i.test(ctx.asset.path)) onOpenPage(ctx.asset.path)
                  else void api.openVaultFile(ctx.asset.path).catch((e) => setError(errorText(lang, e)))
                }}
              >
                <ExternalLink size={15} /> {tr('files.open')}
              </button>
              <button role="menuitem" onClick={() => {
                  setCtx(null)
                  setPreview({ asset: ctx.asset, renaming: true })
                }}>
                <Pencil size={15} /> {tr('menu.rename')}
              </button>
              <button role="menuitem" onClick={() => {
                  setCtx(null)
                  setPreview({ asset: ctx.asset })
                }}>
                <Info size={15} /> {tr('files.details')}
              </button>
              <div className="context-sep" />
              <button role="menuitem" className="is-danger" onClick={() => {
                  setCtx(null)
                  trash(ctx.asset)
                }}>
                <Trash2 size={15} /> {tr('assets.trash')}
              </button>
            </div>,
            document.body,
          )
        : null}
      {preview ? (
        <FilePreview
          asset={preview.asset}
          startRenaming={preview.renaming}
          onClose={() => setPreview(null)}
          onInsert={
            onInsert
              ? () => {
                  onInsert(preview.asset.path)
                  setPreview(null)
                }
              : null
          }
          onOpenPage={(p) => {
            setPreview(null)
            onOpenPage(p)
          }}
          onRenamed={async () => {
            setPreview(null)
            await onChanged()
          }}
          beforeChange={beforeChange}
          onTrash={() => trash(preview.asset)}
          lang={lang}
          tr={tr}
        />
      ) : null}
    </aside>
  )
}

function FilePreview(props: {
  asset: AssetUsage
  /** Abrir ya con el nombre para cambiarlo (desde el clic derecho) */
  startRenaming?: boolean
  onClose: () => void
  onInsert: (() => void) | null
  onOpenPage: (path: string) => void
  onRenamed: () => Promise<void>
  beforeChange: () => Promise<void>
  onTrash: () => void
  lang: Lang
  tr: Props['tr']
}) {
  const { asset: a, onClose, onInsert, onOpenPage, onRenamed, beforeChange, onTrash, lang, tr } = props
  const [renaming, setRenaming] = useState<string | null>(props.startRenaming ? a.name.replace(/\.[^.]+$/, '') : null)
  const [msg, setMsg] = useState<string | null>(null)
  const url = vaultFileUrl(a.path)
  const rename = async (name: string) => {
    try {
      await beforeChange()
      await api.renameAsset(a.path, name)
      await onRenamed()
    } catch (e) {
      setMsg(errorText(lang, e))
    }
  }
  const Icon = KIND_ICON[a.kind] ?? File
  const dialog = useDialog(onClose)
  return (
    <div ref={dialog} className="dialog-overlay" role="dialog" aria-modal="true" aria-label={tr('files.title')} onMouseDown={onClose}>
      <div className="dialog file-preview" onMouseDown={(e) => e.stopPropagation()}>
        <header className="dialog-head">
          <h2 title={a.path}>{a.name}</h2>
          <button type="button" className="sb-icon-btn" onClick={onClose} aria-label={tr('settings.close')}>
            <X size={18} />
          </button>
        </header>
        <div className="file-preview-media">
          {a.kind === 'images' ? <img src={url} alt={a.name} /> : null}
          {a.kind === 'audio' ? <AudioPlayer url={url} name={a.name} /> : null}
          {a.kind === 'video' ? <video src={url} controls /> : null}
          {/\.pdf$/i.test(a.path) ? (
            <button type="button" className="btn-primary" onClick={() => onOpenPage(a.path)}>
              {tr('files.openPdf')}
            </button>
          ) : null}
          {a.kind !== 'images' && a.kind !== 'audio' && a.kind !== 'video' && !/\.pdf$/i.test(a.path) ? (
            <span className="file-preview-icon">
              <Icon size={48} />
            </span>
          ) : null}
        </div>
        <p className="file-preview-meta">
          {formatSize(a.size)} · {a.path}
        </p>
        {renaming !== null ? (
          <input
            autoFocus
            className="text-input"
            value={renaming}
            onChange={(e) => setRenaming(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void rename(renaming)
              if (e.key === 'Escape') setRenaming(null)
            }}
          />
        ) : null}
        {msg ? <p className="error-text">{msg}</p> : null}
        <div className="file-preview-actions">
          {onInsert ? (
            <button type="button" className="btn-primary btn-small" onClick={onInsert}>
              <CornerDownLeft size={14} /> {tr('files.insert')}
            </button>
          ) : null}
          <button type="button" className="btn-ghost btn-small" onClick={() => setRenaming(a.name.replace(/\.[^.]+$/, ''))}>
            <Pencil size={14} /> {tr('menu.rename')}
          </button>
          <button type="button" className="btn-ghost btn-small is-danger" onClick={onTrash}>
            <Trash2 size={14} /> {tr('assets.trash')}
          </button>
        </div>
        <h4 className="file-preview-label">{tr('assets.usedBy')}</h4>
        {a.used_by.length === 0 ? <p className="files-empty">{tr('assets.unused')}</p> : null}
        <div className="file-preview-pages">
          {a.used_by.map((p) => (
            <button key={p} type="button" className="file-page" onClick={() => onOpenPage(p)}>
              <FileText size={15} />
              <span className="file-page-name">{noteName(p)}</span>
              <ExternalLink size={13} />
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
