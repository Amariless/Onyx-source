import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ImagePlus, Search } from 'lucide-react'
import type { I18nKey } from '@onyx/i18n'
import {
  allIconNames,
  iconValue,
  kebabName,
  loadPack,
  lucideName,
  MaskIcon,
  PACKS,
  packSvg,
  packValue,
  PageGlyph,
  svgDataUrl,
  useIconSet,
  type LoadedPack,
  type PackId,
  type PageIconData,
} from '../icons'
import { iconScore, searchTerms } from '../iconSearch'

/** Los que se ven sin buscar: los temas habituales de una página. */
const POPULAR = [
  'FileText', 'BookOpen', 'Notebook', 'NotebookPen', 'Lightbulb', 'Star', 'Heart', 'Flag', 'Bookmark', 'Target',
  'Rocket', 'Briefcase', 'GraduationCap', 'FlaskConical', 'Code', 'Terminal', 'Bug', 'Database', 'Server', 'Cpu',
  'Calendar', 'CalendarDays', 'Clock', 'AlarmClock', 'ListChecks', 'ListTodo', 'SquareCheck', 'ClipboardList', 'Kanban', 'Table2',
  'Folder', 'Archive', 'Inbox', 'Mail', 'MessageCircle', 'Users', 'User', 'Contact', 'Phone', 'Globe',
  'House', 'Building2', 'MapPin', 'Plane', 'Car', 'Bike', 'Mountain', 'Trees', 'Sun', 'Moon',
  'Music', 'Headphones', 'Camera', 'Image', 'Film', 'Palette', 'PenTool', 'Brush', 'Gamepad2', 'Trophy',
  'ShoppingCart', 'Wallet', 'PiggyBank', 'Receipt', 'TrendingUp', 'ChartBar', 'ChartPie', 'Coffee', 'UtensilsCrossed', 'Apple',
  'Dumbbell', 'HeartPulse', 'Pill', 'Brain', 'Sparkles', 'Zap', 'Flame', 'Shield', 'Lock', 'Key',
]

const COLORS = ['', '#8b7cf6', '#4c8bf5', '#19b6c9', '#46a758', '#e8b339', '#f5763b', '#e5484d', '#d6409f', '#8a8a96']

/** Cuántos iconos se pintan a la vez (el resto aparece al buscar). */
const LIMIT = 360

type Filter = 'all' | 'lucide' | PackId

/** Etiquetas de Lucide (en inglés), para buscar por tema y no solo por nombre. */
let lucideTags: Record<string, string> | null = null
const loadLucideTags = () =>
  import('lucide-static/tags.json').then((m) => {
    lucideTags ??= Object.fromEntries(Object.entries(m.default as Record<string, string[]>).map(([k, v]) => [k, v.join(' ').toLowerCase()]))
    return lucideTags
  })

interface Item {
  key: string
  value: string
  title: string
  node: ReactNode
}

interface Props {
  anchor: DOMRect
  current: PageIconData | null
  onPick: (icon: PageIconData | null) => void
  onClose: () => void
  /** Iconos propios del proyecto (`_onyx/icons/…`); sin ellos, no hay pestaña de imágenes */
  customIcons?: readonly string[]
  /** Sube una imagen como icono propio; devuelve su ruta */
  onUpload?: (file: File) => Promise<string | null>
  /** Solo Lucide (los callouts de Obsidian solo entienden esos) */
  lucideOnly?: boolean
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/**
 * Selector de icono: miles de iconos libres (Lucide, Tabler, Phosphor y
 * logos de marcas) que se buscan por nombre o tema (también en español), un
 * color opcional, e imágenes propias (PNG, SVG, ICO…) que se reducen al
 * subirlas.
 */
export function IconPicker({ anchor, current, onPick, onClose, customIcons = [], onUpload, lucideOnly = false, tr }: Props) {
  const set = useIconSet()
  const [tab, setTab] = useState<'icons' | 'mine'>(current && /^_onyx\/icons\//.test(current.icon) ? 'mine' : 'icons')
  const [filter, setFilter] = useState<Filter>(lucideOnly ? 'lucide' : 'all')
  const [query, setQuery] = useState('')
  const [color, setColor] = useState(current?.color ?? '')
  const [loaded, setLoaded] = useState<Partial<Record<PackId, LoadedPack>>>({})
  const [tagsReady, setTagsReady] = useState(!!lucideTags)
  const [busy, setBusy] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [pos, setPos] = useState({ left: anchor.left, top: anchor.bottom + 6 })

  // dentro de la ventana aunque el ancla esté cerca del borde
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const left = Math.max(8, Math.min(anchor.left, window.innerWidth - r.width - 8))
    const below = anchor.bottom + 6
    const top = below + r.height > window.innerHeight - 8 ? Math.max(8, anchor.top - r.height - 6) : below
    setPos({ left, top })
  }, [anchor, tab])

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', esc, true)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', esc, true)
    }
  }, [onClose])

  // los juegos se cargan cuando hacen falta (al buscar o al elegir uno)
  const q = query.trim()
  useEffect(() => {
    const wanted: PackId[] = filter === 'all' ? (q ? PACKS.map((p) => p.id) : []) : filter === 'lucide' ? [] : [filter]
    for (const id of wanted) {
      if (!loaded[id]) void loadPack(id).then((p) => setLoaded((prev) => ({ ...prev, [id]: p })))
    }
    if (q && !tagsReady) void loadLucideTags().then(() => setTagsReady(true))
  }, [filter, q, loaded, tagsReady])

  const items = useMemo((): Item[] => {
    if (!set) return []
    const terms = searchTerms(q)
    const scored: (Item & { score: number })[] = []
    const lucide = filter === 'all' || filter === 'lucide'
    if (lucide) {
      const names = q || filter === 'lucide' ? allIconNames() : POPULAR.filter((n) => set[n])
      for (const n of names) {
        const kebab = kebabName(n)
        const score = q ? iconScore(terms, kebab, lucideTags?.[kebab] ?? '') : 0
        if (score < 0) continue
        const Icon = set[n]
        if (!Icon) continue
        scored.push({ key: `li:${n}`, value: iconValue(n), title: kebab, node: <Icon size={20} style={color ? { color } : undefined} />, score: score + 0.2 })
      }
    }
    for (const pack of PACKS) {
      if (filter !== 'all' && filter !== pack.id) continue
      const data = loaded[pack.id]
      if (!data || (!q && filter === 'all')) continue
      for (const name of data.names) {
        const [svg, tags, brand] = data.data[name]
        const score = q ? iconScore(terms, name, tags) : 0
        if (score < 0) continue
        scored.push({
          key: `${pack.id}:${name}`,
          value: packValue(pack.id, name),
          title: pack.id === 'simple' ? tags.split(' ')[0] : name,
          node: <MaskIcon url={svgDataUrl(packSvg(pack.id, svg))} size={20} color={color || (brand ?? null)} />,
          score,
        })
        if (!q && scored.length >= LIMIT) break
      }
    }
    if (q) scored.sort((a, b) => b.score - a.score)
    return scored.slice(0, LIMIT)
    // tagsReady: las etiquetas de Lucide llegaron
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [set, q, filter, loaded, color, tagsReady])

  const waiting = filter !== 'all' && filter !== 'lucide' && !loaded[filter]
  const currentKey = current ? (lucideName(current.icon) ? iconValue(lucideName(current.icon)!) : current.icon) : null

  const upload = async (file: File) => {
    setBusy(true)
    try {
      const path = onUpload ? await onUpload(file) : null
      if (path) onPick({ icon: path, color: null })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="icon-picker" ref={ref} style={pos} role="dialog" aria-label={tr('icon.change')}>
      <div className="icon-picker-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'icons'} className={tab === 'icons' ? 'is-active' : ''} onClick={() => setTab('icons')}>
          {tr('icon.tabIcons')}
        </button>
        {onUpload ? (
          <button type="button" role="tab" aria-selected={tab === 'mine'} className={tab === 'mine' ? 'is-active' : ''} onClick={() => setTab('mine')}>
            {tr('icon.tabMine')}
          </button>
        ) : null}
        <span className="icon-picker-spacer" />
        {current ? (
          <button type="button" className="btn-ghost btn-small" onClick={() => onPick(null)}>
            {tr('icon.remove')}
          </button>
        ) : null}
      </div>

      {tab === 'icons' ? (
        <>
          <div className="icon-picker-head">
            <div className="icon-picker-search">
              <Search size={14} />
              <input autoFocus value={query} placeholder={tr('icon.search')} onChange={(e) => setQuery(e.target.value)} />
            </div>
          </div>
          <div className="icon-picker-packs" hidden={lucideOnly}>
            {(['all', 'lucide', ...PACKS.map((p) => p.id)] as Filter[]).map((f) => (
              <button key={f} type="button" className={`icon-pack ${filter === f ? 'is-active' : ''}`} onClick={() => setFilter(f)}>
                {f === 'all' ? tr('icon.packAll') : f === 'lucide' ? 'Lucide' : f === 'simple' ? tr('icon.packBrands') : PACKS.find((p) => p.id === f)!.label}
              </button>
            ))}
          </div>
          <div className="icon-picker-colors">
            {COLORS.map((c) => (
              <button
                key={c || 'auto'}
                type="button"
                className={`icon-color ${color === c ? 'is-active' : ''} ${c ? '' : 'is-auto'}`}
                style={c ? { background: c } : undefined}
                title={c || tr('icon.defaultColor')}
                onClick={() => {
                  setColor(c)
                  if (current) onPick({ icon: current.icon, color: c || null })
                }}
              />
            ))}
          </div>
          {!q && filter === 'all' ? <div className="menu-label">{tr('icon.popular')}</div> : null}
          <div className="icon-grid">
            {!set || waiting ? <p className="icon-empty">…</p> : null}
            {set && !waiting && items.length === 0 ? <p className="icon-empty">{tr('icon.none')}</p> : null}
            {items.map((it) => (
              <button
                key={it.key}
                type="button"
                className={`icon-cell ${it.value === currentKey ? 'is-active' : ''}`}
                title={it.title}
                onClick={() => onPick({ icon: it.value, color: color || null })}
              >
                {it.node}
              </button>
            ))}
          </div>
          {!q && filter === 'all' ? <p className="icon-picker-hint">{tr('icon.searchHint')}</p> : null}
        </>
      ) : (
        <>
          <button type="button" className="icon-upload" disabled={busy} onClick={() => fileRef.current?.click()}>
            <ImagePlus size={16} /> {busy ? tr('icon.uploading') : tr('icon.upload')}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml,image/x-icon,.ico,.svg"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) void upload(file)
            }}
          />
          <p className="icon-picker-hint">{tr('icon.uploadHint')}</p>
          <div className="icon-grid">
            {customIcons.length === 0 ? <p className="icon-empty">{tr('icon.noneMine')}</p> : null}
            {customIcons.map((path) => (
              <button
                key={path}
                type="button"
                className={`icon-cell ${current?.icon === path ? 'is-active' : ''}`}
                title={path.split('/').pop()}
                onClick={() => onPick({ icon: path, color: color || null })}
              >
                <PageGlyph icon={{ icon: path, color: color || null }} size={22} />
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

/**
 * Prepara una imagen para usarla de icono: los SVG se quedan tal cual; las
 * demás (PNG, JPG, ICO…) se reducen a 128 px como máximo y se guardan en PNG,
 * que es lo que más se ve (junto al título de la página).
 */
export async function prepareIconFile(file: File): Promise<{ data: Blob; name: string }> {
  const stem = file.name.replace(/\.[^.]+$/, '') || 'icono'
  if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)) return { data: file, name: `${stem}.svg` }
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('imagen no válida'))
      el.src = url
    })
    const max = 128
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight))
    const w = Math.max(1, Math.round(img.naturalWidth * scale))
    const h = Math.max(1, Math.round(img.naturalHeight * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0, w, h)
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('no se pudo convertir'))), 'image/png'))
    return { data: blob, name: `${stem}.png` }
  } finally {
    URL.revokeObjectURL(url)
  }
}
