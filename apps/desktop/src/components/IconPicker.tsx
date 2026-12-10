import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ImagePlus, Search } from 'lucide-react'
import { ColorWheel } from './ColorWheel'
import { closeOutside, currentOpener } from './popover'
import type { I18nKey } from '@onyx/i18n'
import {
  allIconNames,
  iconValue,
  isImageIcon,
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
import { isMobile } from '../platform'

/** Los primeros sin buscar: los temas habituales de una página. */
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

/** Colores rápidos (el último botón abre la rueda para cualquier otro). */
const COLORS = [
  '', '#8a8a96', '#5d5f66', '#b08968', '#e5484d', '#f5763b', '#e8b339', '#c5d93a', '#46a758', '#1aab8a',
  '#19b6c9', '#4c8bf5', '#3e63dd', '#8b7cf6', '#ab4aba', '#d6409f', '#f28fad',
]

/** Lado de una celda de la cuadrícula (px, con su separación). */
const CELL = 36

/** Etiquetas de Lucide (en inglés), para buscar por tema y no solo por nombre. */
let lucideTags: Record<string, string> | null = null
const loadLucideTags = () =>
  import('lucide-static/tags.json').then((m) => {
    lucideTags ??= Object.fromEntries(Object.entries(m.default as Record<string, string[]>).map(([k, v]) => [k, v.join(' ').toLowerCase()]))
    return lucideTags
  })

/** Un icono de la lista (el dibujo se crea solo para los que se ven). */
interface Item {
  key: string
  value: string
  title: string
  render: (color: string) => ReactNode
}

/** Logos de los otros juegos (Tabler `brand-*`, Phosphor `*-logo`): van con las marcas. */
const isBrand = (pack: PackId, name: string) =>
  pack === 'simple' || (pack === 'tabler' && name.startsWith('brand-')) || (pack === 'phosphor' && name.endsWith('-logo'))

interface Props {
  anchor: DOMRect
  current: PageIconData | null
  /** `stay`: el selector sigue abierto (se cambió el color o se eligió un icono; quitarlo lo cierra) */
  onPick: (icon: PageIconData | null, stay?: boolean) => void
  onClose: () => void
  /** Iconos propios del proyecto (`_onyx/icons/…`); sin ellos, no hay pestaña de imágenes */
  customIcons?: readonly string[]
  /** Sube una imagen como icono propio; devuelve su ruta */
  onUpload?: (file: File) => Promise<string | null>
  /** Solo Lucide (los callouts de Obsidian solo entienden esos) */
  lucideOnly?: boolean
  /** Aviso bajo los colores cuando el icono es una imagen que no se tiñe */
  colorHint?: string
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/**
 * Selector de icono: miles de iconos libres (de Lucide, Tabler y Phosphor,
 * en una sola lista) y, aparte, logos de marcas; se buscan por nombre o tema,
 * también en español. Un color (de la lista o cualquiera con la rueda) e
 * imágenes propias (PNG, SVG, ICO…) que se reducen al subirlas.
 */
export function IconPicker({ anchor, current, onPick, onClose, customIcons = [], onUpload, lucideOnly = false, colorHint, tr }: Props) {
  const set = useIconSet()
  const [tab, setTab] = useState<'icons' | 'brands' | 'mine'>(
    current && /^_onyx\/icons\//.test(current.icon) ? 'mine' : current && /^Si[A-Z0-9]/.test(current.icon) ? 'brands' : 'icons',
  )
  const [query, setQuery] = useState('')
  const [color, setColor] = useState(current?.color ?? '')
  const [wheel, setWheel] = useState(false)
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
    const top = below + r.height > window.innerHeight - 8 ? Math.max(8, Math.min(anchor.top - r.height - 6, window.innerHeight - r.height - 8)) : below
    setPos({ left, top })
  }, [anchor, tab, wheel])

  useEffect(() => {
    const opener = currentOpener()
    const close = (e: MouseEvent) => {
      // los que llevan data-icon-toggle se encargan ellos (otro clic lo cierra)
      if (ref.current?.contains(e.target as Node) || (e.target as Element).closest?.('[data-icon-toggle]')) return
      closeOutside(e, opener, onClose)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('pointerdown', close, true)
    window.addEventListener('keydown', esc, true)
    return () => {
      window.removeEventListener('pointerdown', close, true)
      window.removeEventListener('keydown', esc, true)
    }
  }, [onClose])

  // los juegos se cargan al abrir (cada uno es un módulo aparte)
  useEffect(() => {
    if (lucideOnly) return
    for (const p of PACKS) {
      // las marcas pesan casi 5 MB: solo si se abre su pestaña
      if (p.id === 'simple' && tab !== 'brands') continue
      if (!loaded[p.id]) void loadPack(p.id).then((pack) => setLoaded((prev) => ({ ...prev, [p.id]: pack })))
    }
    if (!tagsReady) void loadLucideTags().then(() => setTagsReady(true))
  }, [loaded, tagsReady, lucideOnly, tab])

  const q = query.trim()
  /** Todos los iconos de la pestaña, ya filtrados y ordenados (sin dibujar). */
  const items = useMemo((): Item[] => {
    if (!set) return []
    const terms = searchTerms(q)
    const scored: (Item & { score: number })[] = []
    const seen = new Set<string>()
    if (tab === 'icons') {
      // primero los populares (sin buscar), luego todo Lucide
      const names = q ? allIconNames() : [...POPULAR.filter((n) => set[n]), ...allIconNames()]
      for (const n of names) {
        const kebab = kebabName(n)
        if (seen.has(kebab)) continue
        const score = q ? iconScore(terms, kebab, lucideTags?.[kebab] ?? '') : 0
        if (score < 0) continue
        const Icon = set[n]
        if (!Icon) continue
        seen.add(kebab)
        scored.push({ key: `li:${n}`, value: iconValue(n), title: kebab, render: (c) => <Icon size={20} style={c ? { color: c } : undefined} />, score: score + 0.2 })
      }
    }
    if (!lucideOnly) {
      for (const pack of PACKS) {
        const data = loaded[pack.id]
        if (!data) continue
        for (const name of data.names) {
          const brand = isBrand(pack.id, name)
          if ((tab === 'brands') !== brand) continue
          // mismo nombre en varios juegos: se queda el primero (Lucide, luego Tabler…)
          const plain = name.replace(/^brand-/, '').replace(/-logo$/, '')
          if (seen.has(plain)) continue
          const [svg, tags, own] = data.data[name]
          const score = q ? iconScore(terms, plain, tags) : 0
          if (score < 0) continue
          seen.add(plain)
          const url = () => svgDataUrl(packSvg(pack.id, svg))
          scored.push({
            key: `${pack.id}:${name}`,
            value: packValue(pack.id, name),
            title: pack.id === 'simple' ? tags.split(' ')[0] : plain,
            render: (c) => <MaskIcon url={url()} size={20} color={c || (own ?? null)} />,
            score,
          })
        }
      }
    }
    if (q) scored.sort((a, b) => b.score - a.score)
    else if (tab === 'brands') scored.sort((a, b) => a.title.localeCompare(b.title))
    return scored
    // tagsReady: las etiquetas de Lucide llegaron
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [set, q, tab, loaded, tagsReady, lucideOnly])

  const waiting = !set || (!lucideOnly && tab === 'brands' && !loaded.simple)
  const currentKey = current ? (lucideName(current.icon) ? iconValue(lucideName(current.icon)!) : current.icon) : null

  /** Color elegido: se ve en la lista y, si ya hay icono, se aplica sin cerrar. */
  const pickColor = (c: string) => {
    setColor(c)
    onPick({ icon: current?.icon ?? iconValue('FileText'), color: c || null }, true)
  }

  const upload = async (file: File) => {
    setBusy(true)
    try {
      const path = onUpload ? await onUpload(file) : null
      if (path) onPick({ icon: path, color: null }, true)
    } finally {
      setBusy(false)
    }
  }

  const custom = color && !COLORS.includes(color)

  return (
    <div className="icon-picker" ref={ref} style={pos} role="dialog" aria-label={tr('icon.change')}>
      <div className="icon-picker-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'icons'} className={tab === 'icons' ? 'is-active' : ''} onClick={() => setTab('icons')}>
          {tr('icon.tabIcons')}
        </button>
        {!lucideOnly ? (
          <button type="button" role="tab" aria-selected={tab === 'brands'} className={tab === 'brands' ? 'is-active' : ''} onClick={() => setTab('brands')}>
            {tr('icon.packBrands')}
          </button>
        ) : null}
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

      <div className="icon-picker-colors" hidden={lucideOnly}>
        {COLORS.map((c) => (
          <button
            key={c || 'auto'}
            type="button"
            className={`icon-color ${color === c && !wheel ? 'is-active' : ''} ${c ? '' : 'is-auto'}`}
            style={c ? { background: c } : undefined}
            title={c || tr('icon.defaultColor')}
            onClick={() => {
              setWheel(false)
              pickColor(c)
            }}
          />
        ))}
        <button
          type="button"
          className={`icon-color is-wheel ${wheel || custom ? 'is-active' : ''}`}
          style={custom ? { background: color } : undefined}
          title={tr('icon.customColor')}
          onClick={() => setWheel((w) => !w)}
        />
      </div>
      {wheel ? <ColorWheel value={color || '#8b7cf6'} onChange={pickColor} /> : null}
      {colorHint && current && isImageIcon(current.icon) && !/\.svg$/i.test(current.icon) ? (
        <p className="icon-picker-hint">{colorHint}</p>
      ) : null}

      {tab !== 'mine' ? (
        <>
          <div className="icon-picker-head">
            <div className="icon-picker-search">
              <Search size={14} />
              <input autoFocus={!isMobile()} value={query} placeholder={tr('icon.search')} onChange={(e) => setQuery(e.target.value)} />
            </div>
            <span className="icon-picker-count">{waiting ? '…' : items.length.toLocaleString()}</span>
          </div>
          {waiting ? <p className="icon-empty">…</p> : null}
          {!waiting && items.length === 0 ? <p className="icon-empty">{tr('icon.none')}</p> : null}
          {!waiting && items.length > 0 ? (
            <VirtualGrid
              key={`${tab}:${q}`}
              items={items}
              color={color}
              currentKey={currentKey}
              onPick={(it) => onPick({ icon: it.value, color: color || null }, true)}
            />
          ) : null}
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
                onClick={() => onPick({ icon: path, color: color || null }, true)}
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
 * Cuadrícula que solo dibuja las filas visibles: así caben los miles de
 * iconos sin que el selector se vuelva lento.
 */
function VirtualGrid({ items, color, currentKey, onPick }: { items: Item[]; color: string; currentKey: string | null; onPick: (it: Item) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ top: 0, height: 300, cols: 10 })
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => setView({ top: el.scrollTop, height: el.clientHeight, cols: Math.max(1, Math.floor((el.clientWidth - 4) / CELL)) })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const rows = Math.ceil(items.length / view.cols)
  const first = Math.max(0, Math.floor(view.top / CELL) - 3)
  const last = Math.min(rows, Math.ceil((view.top + view.height) / CELL) + 3)
  const slice = items.slice(first * view.cols, last * view.cols)
  return (
    <div ref={box} className="icon-grid is-virtual" onScroll={(e) => {
        // se lee ya: en WebKit `currentTarget` vale null cuando React aplica el cambio
        const top = e.currentTarget.scrollTop
        setView((v) => ({ ...v, top }))
      }}>
      <div style={{ height: rows * CELL, position: 'relative' }}>
        <div
          className="icon-grid-rows"
          // las columnas se reparten todo el ancho: sin hueco antes de la barra de scroll
          style={{ transform: `translateY(${first * CELL}px)`, gridTemplateColumns: `repeat(${view.cols}, minmax(0, 1fr))` }}
        >
          {slice.map((it) => (
            <button
              key={it.key}
              type="button"
              className={`icon-cell ${it.value === currentKey ? 'is-active' : ''}`}
              title={it.title}
              onClick={() => onPick(it)}
            >
              {it.render(color)}
            </button>
          ))}
        </div>
      </div>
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
