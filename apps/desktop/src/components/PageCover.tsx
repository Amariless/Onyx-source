import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { ArrowRight, Globe, ImageUp, Link2, Loader2, Move, Plus, Search, Trash2, WifiOff } from 'lucide-react'
import type { I18nKey } from '@onyx/i18n'
import { api, errorText, vaultFileUrl, type CoverHit } from '../api'
import { useOutsideClose } from './popover'
import { ColorWheel } from './ColorWheel'

/**
 * Portada de la página (como en Notion). En el frontmatter, con el formato
 * del plugin Banners de Obsidian: `banner` (ruta de la imagen en el
 * proyecto) y `banner_y` (posición vertical, 0–1). Además, Onyx acepta un
 * color (`#rrggbb`) o un degradado propio (`gradient:aurora`).
 */
export const COVER_KEY = 'banner'
export const COVER_Y_KEY = 'banner_y'

export const GRADIENTS: Record<string, string> = {
  aurora: 'linear-gradient(120deg, #1f4e5f 0%, #3a7d7c 45%, #9bd0b7 100%)',
  dusk: 'linear-gradient(120deg, #2b2d5c 0%, #6b3f7a 50%, #e07a5f 100%)',
  peach: 'linear-gradient(120deg, #f6d5b8 0%, #f2a594 50%, #e2798c 100%)',
  ocean: 'linear-gradient(120deg, #0f2027 0%, #203a43 50%, #2c5364 100%)',
  meadow: 'linear-gradient(120deg, #d4e7c5 0%, #9cc59a 50%, #5b8c6a 100%)',
  lilac: 'linear-gradient(120deg, #e6dcf5 0%, #b9a6e3 50%, #8b7cf6 100%)',
  sand: 'linear-gradient(120deg, #f3ead8 0%, #e3cfa6 50%, #c9a66b 100%)',
  ember: 'linear-gradient(120deg, #3a1c1c 0%, #8e2f2f 50%, #f0a04b 100%)',
  slate: 'linear-gradient(120deg, #232526 0%, #414345 100%)',
  sky: 'linear-gradient(180deg, #a8c8ef 0%, #e8f1fb 100%)',
}

/** Degradados del selector (`sky` sigue valiendo en las páginas que ya lo usan). */
const PICKER_GRADIENTS = Object.keys(GRADIENTS).filter((id) => id !== 'sky')

export const SOLIDS = ['#e7e2da', '#d8c9b4', '#e8b4a0', '#e58e8e', '#e8b339', '#9cc59a', '#6fb3b8', '#7aa7e0', '#8b7cf6', '#c19ad8', '#5d5f66']

/** Direcciones del degradado propio (grados de CSS), en el orden de las flechas. */
const ANGLES = [0, 45, 90, 135, 180, 225, 270, 315]

/** Degradado propio: `gradient:135,#1f4e5f,#9bd0b7` (ángulo y dos colores). */
function customGradient(spec: string): { angle: number; from: string; to: string } | null {
  const m = /^(\d{1,3}),(#[0-9a-f]{3,8}),(#[0-9a-f]{3,8})$/i.exec(spec)
  return m ? { angle: Number(m[1]) % 360, from: m[2], to: m[3] } : null
}
const gradientCss = (g: { angle: number; from: string; to: string }) => `linear-gradient(${g.angle}deg, ${g.from} 0%, ${g.to} 100%)`

/** Galerías en internet (imágenes de dominio público o CC0). */
const COLLECTIONS: { id: string; label: I18nKey; source: 'nasa' | 'met' | 'commons'; query: string }[] = [
  { id: 'textures', label: 'cover.textures', source: 'commons', query: 'paper texture' },
  { id: 'watercolor', label: 'cover.watercolor', source: 'commons', query: 'abstract watercolor painting' },
  { id: 'met', label: 'cover.met', source: 'met', query: 'landscape painting' },
  { id: 'avant', label: 'cover.avant', source: 'commons', query: 'Kandinsky OR Malevich OR Mondrian OR Delaunay painting' },
  { id: 'webb', label: 'cover.webb', source: 'commons', query: 'incategory:"James_Webb_Space_Telescope_images_of_nebulae"' },
  { id: 'artemis', label: 'cover.artemis', source: 'nasa', query: 'Artemis II moon' },
  { id: 'nasa', label: 'cover.nasa', source: 'nasa', query: 'earth from space' },
]

type Tr = (key: I18nKey, vars?: Record<string, string | number>) => string

/** `[[x]]`, `![[x]]` o la ruta tal cual. */
export function coverPath(value: string): string {
  return value.trim().replace(/^!?\[\[(.*?)(\|.*)?\]\]$/, '$1')
}

/** Fondo CSS de una portada (o null si el valor no sirve). */
export function coverBackground(value: string): string | null {
  const v = value.trim()
  if (/^#[0-9a-f]{3,8}$/i.test(v)) return v
  if (v.startsWith('gradient:')) {
    const spec = v.slice('gradient:'.length)
    const own = customGradient(spec)
    return own ? gradientCss(own) : (GRADIENTS[spec] ?? null)
  }
  return null
}

interface Props {
  value: string
  /** 0 (arriba) – 1 (abajo) */
  y: number
  onPick: () => void
  onPosition: (y: number) => void
  tr: Tr
}

/** La portada sobre el título: cambiar, reposicionar (arrastrando) o quitar. */
export function PageCover({ value, y, onPick, onPosition, tr }: Props) {
  const [moving, setMoving] = useState<number | null>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const bg = coverBackground(value)
  const path = bg ? null : coverPath(value)
  const url = path ? (/^https?:/.test(path) ? path : vaultFileUrl(path)) : null
  const shownY = moving ?? y

  const startDrag = (e: React.PointerEvent) => {
    if (moving === null) return
    e.preventDefault()
    const box = boxRef.current
    const img = imgRef.current
    if (!box || !img) return
    // cuánto sobra de imagen por arriba y por abajo a este ancho
    const scaled = (img.naturalHeight / Math.max(1, img.naturalWidth)) * box.clientWidth
    const spare = Math.max(1, scaled - box.clientHeight)
    const startY = e.clientY
    const startPos = moving
    const move = (ev: PointerEvent) => setMoving(Math.min(1, Math.max(0, startPos - (ev.clientY - startY) / spare)))
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  return (
    <div
      ref={boxRef}
      className={`page-cover ${moving !== null ? 'is-moving' : ''}`}
      style={bg ? { background: bg } : undefined}
      onPointerDown={startDrag}
    >
      {url ? (
        <img ref={imgRef} src={url} alt="" draggable={false} style={{ objectPosition: `50% ${Math.round(shownY * 100)}%` }} />
      ) : null}
      {moving !== null ? <div className="page-cover-hint">{tr('cover.dragHint')}</div> : null}
      <div className="page-cover-actions">
        {moving !== null ? (
          <>
            <button
              type="button"
              onClick={() => {
                onPosition(Math.round(moving * 1000) / 1000)
                setMoving(null)
              }}
            >
              {tr('cover.savePosition')}
            </button>
            <button type="button" onClick={() => setMoving(null)}>
              {tr('rename.cancel')}
            </button>
          </>
        ) : (
          <>
            <button type="button" data-popover-toggle onClick={onPick}>
              {tr('cover.change')}
            </button>
            {url ? (
              <button type="button" onClick={() => setMoving(y)}>
                <Move size={13} /> {tr('cover.reposition')}
              </button>
            ) : null}
          </>
        )}
      </div>
    </div>
  )
}

interface PickerProps {
  anchor: DOMRect
  hasCover: boolean
  /** Valor nuevo para `banner` (ruta, color o degradado); null = quitarla */
  onPick: (value: string | null) => void
  onClose: () => void
  lang: Parameters<typeof errorText>[0]
  tr: Tr
}

/**
 * Elegir portada: colores y degradados (sin conexión), galerías libres en
 * internet, una imagen propia o un enlace. Lo de internet se descarga al
 * proyecto al elegirlo.
 */
export function CoverPicker({ anchor, hasCover, onPick, onClose, lang, tr }: PickerProps) {
  const ref = useOutsideClose<HTMLDivElement>(onClose, true, false)
  const [tab, setTab] = useState<string>('colors')
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<CoverHit[] | null>(null)
  const [page, setPage] = useState(1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [link, setLink] = useState('')
  const [downloading, setDownloading] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const collection = COLLECTIONS.find((c) => c.id === tab)
  /** Color o degradado propio que se está preparando */
  const [custom, setCustom] = useState<'solid' | 'gradient' | null>(null)
  const [solid, setSolid] = useState('#4c8bf5')
  const [grad, setGrad] = useState({ angle: 135, from: '#2b2d5c', to: '#e07a5f' })
  const [stop, setStop] = useState<'from' | 'to'>('from')

  useEffect(() => {
    if (!collection) return
    let alive = true
    setBusy(true)
    setError(null)
    if (page === 1) setHits(null)
    api
      .coverSearch(collection.source, query.trim() || collection.query, page)
      .then((list) => alive && setHits((prev) => (page === 1 || !prev ? list : [...prev, ...list])))
      .catch((e) => alive && setError(errorText(lang, e)))
      .finally(() => alive && setBusy(false))
    return () => {
      alive = false
    }
    // la búsqueda se lanza con Intro (ver el formulario), no a cada tecla
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, page, collection?.id])

  const choose = async (hit: CoverHit) => {
    setDownloading(hit.full)
    setError(null)
    try {
      onPick(await api.coverDownload(hit.full))
      onClose()
    } catch (e) {
      setError(errorText(lang, e))
    } finally {
      setDownloading(null)
    }
  }

  const upload = async (file: File) => {
    setBusy(true)
    try {
      onPick(await api.coverSave(file, file.name))
      onClose()
    } catch (e) {
      setError(errorText(lang, e))
    } finally {
      setBusy(false)
    }
  }

  const fromLink = async () => {
    const url = link.trim()
    if (!/^https:\/\//.test(url)) return setError(tr('cover.linkHttps'))
    setBusy(true)
    try {
      onPick(await api.coverDownload(url))
      onClose()
    } catch (e) {
      setError(errorText(lang, e))
    } finally {
      setBusy(false)
    }
  }

  const width = Math.min(560, window.innerWidth - 24)
  const style: CSSProperties = {
    top: Math.max(12, Math.min(anchor.bottom + 6, window.innerHeight - 560)),
    left: Math.max(12, Math.min(anchor.left, window.innerWidth - width - 12)),
    width,
  }

  return createPortal(
    <div ref={ref} className="cover-picker" style={style} role="dialog" aria-label={tr('cover.menu')}>
      <div className="cover-tabs is-main">
        {/* lo propio (sin conexión) va aparte de las galerías de internet */}
        <div className="cover-tabs-own" role="tablist">
          {(
            [
              ['colors', 'cover.colors'],
              ['upload', 'cover.upload'],
              ['link', 'cover.link'],
            ] as const
          ).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'is-active' : ''} onClick={() => setTab(id)}>
              {tr(label)}
            </button>
          ))}
        </div>
        <span className="cover-tabs-spacer" />
        {hasCover ? (
          <button
            type="button"
            className="cover-remove"
            onClick={() => {
              onPick(null)
              onClose()
            }}
          >
            <Trash2 size={13} /> {tr('cover.remove')}
          </button>
        ) : null}
      </div>
      <div className="cover-tabs is-web">
        <Globe size={13} className="cover-tabs-web-icon" aria-label={tr('cover.web')} />
        {COLLECTIONS.map((c) => (
          <button
            key={c.id}
            type="button"
            className={tab === c.id ? 'is-active' : ''}
            onClick={() => {
              setTab(c.id)
              setPage(1)
              setQuery('')
            }}
          >
            {tr(c.label)}
          </button>
        ))}
      </div>

      <div className="cover-body">
        {tab === 'colors' ? (
          <>
            <div className="cover-label">{tr('cover.gradients')}</div>
            <div className="cover-swatches is-wide">
              {PICKER_GRADIENTS.map((id) => (
                <button key={id} type="button" className="cover-swatch" style={{ background: GRADIENTS[id] }} title={id} onClick={() => onPick(`gradient:${id}`)} />
              ))}
              <button
                type="button"
                className={`cover-swatch is-custom ${custom === 'gradient' ? 'is-active' : ''}`}
                style={{ background: gradientCss(grad) }}
                title={tr('cover.customGradient')}
                onClick={() => setCustom(custom === 'gradient' ? null : 'gradient')}
              >
                <Plus size={16} />
              </button>
            </div>
            {custom === 'gradient' ? (
              <div className="cover-custom">
                <div className="cover-custom-side">
                  <div className="cover-custom-preview" style={{ background: gradientCss(grad) }} />
                  <div className="cover-custom-row">
                    {(['from', 'to'] as const).map((k) => (
                      <button
                        key={k}
                        type="button"
                        className={`cover-stop ${stop === k ? 'is-active' : ''}`}
                        onClick={() => setStop(k)}
                      >
                        <span style={{ background: grad[k] }} />
                        {tr(k === 'from' ? 'cover.stopFrom' : 'cover.stopTo')}
                      </button>
                    ))}
                  </div>
                  <div className="cover-label">{tr('cover.direction')}</div>
                  <div className="cover-angles" role="radiogroup" aria-label={tr('cover.direction')}>
                    {ANGLES.map((a) => (
                      <button
                        key={a}
                        type="button"
                        role="radio"
                        aria-checked={grad.angle === a}
                        className={grad.angle === a ? 'is-active' : ''}
                        title={`${a}°`}
                        onClick={() => setGrad((g) => ({ ...g, angle: a }))}
                      >
                        {/* 0° de CSS apunta hacia arriba; la flecha, a la derecha */}
                        <ArrowRight size={14} style={{ transform: `rotate(${a - 90}deg)` }} />
                      </button>
                    ))}
                  </div>
                </div>
                <ColorWheel key={stop} value={grad[stop]} onChange={(hex) => setGrad((g) => ({ ...g, [stop]: hex }))} />
                <button type="button" className="btn-primary btn-small cover-custom-use" onClick={() => onPick(`gradient:${grad.angle},${grad.from},${grad.to}`)}>
                  {tr('cover.useCustom')}
                </button>
              </div>
            ) : null}
            <div className="cover-label">{tr('cover.solids')}</div>
            <div className="cover-swatches">
              {SOLIDS.map((c) => (
                <button key={c} type="button" className="cover-swatch" style={{ background: c }} title={c} onClick={() => onPick(c)} />
              ))}
              <button
                type="button"
                className={`cover-swatch is-custom ${custom === 'solid' ? 'is-active' : ''}`}
                style={{ background: solid }}
                title={tr('cover.customColor')}
                onClick={() => setCustom(custom === 'solid' ? null : 'solid')}
              >
                <Plus size={16} />
              </button>
            </div>
            {custom === 'solid' ? (
              <div className="cover-custom">
                <div className="cover-custom-side">
                  <div className="cover-custom-preview" style={{ background: solid }} />
                </div>
                <ColorWheel value={solid} onChange={setSolid} />
                <button type="button" className="btn-primary btn-small cover-custom-use" onClick={() => onPick(solid)}>
                  {tr('cover.useCustom')}
                </button>
              </div>
            ) : null}
          </>
        ) : null}

        {collection ? (
          <>
            <form
              className="cover-search"
              onSubmit={(e) => {
                e.preventDefault()
                setPage(1)
                setHits(null)
                setBusy(true)
                setError(null)
                api
                  .coverSearch(collection.source, query.trim() || collection.query, 1)
                  .then(setHits)
                  .catch((err) => setError(errorText(lang, err)))
                  .finally(() => setBusy(false))
              }}
            >
              <Search size={14} />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr('cover.searchIn', { name: tr(collection.label) })} />
            </form>
            {error ? (
              <div className="cover-error">
                <WifiOff size={16} /> {error}
                <span className="cover-error-hint">{tr('cover.offline')}</span>
              </div>
            ) : null}
            <div className="cover-grid">
              {(hits ?? []).map((h) => (
                <button
                  key={h.full}
                  type="button"
                  className={`cover-thumb ${downloading === h.full ? 'is-loading' : ''}`}
                  title={`${h.title} — ${h.credit}`}
                  disabled={downloading !== null}
                  onClick={() => void choose(h)}
                >
                  <img src={h.thumb} alt={h.title} loading="lazy" decoding="async" />
                  {downloading === h.full ? (
                    <span className="cover-thumb-busy">
                      <Loader2 size={18} className="spin" />
                    </span>
                  ) : null}
                  <span className="cover-thumb-credit">{h.credit}</span>
                </button>
              ))}
            </div>
            {busy ? (
              <div className="cover-loading">
                <Loader2 size={16} className="spin" />
              </div>
            ) : hits && hits.length > 0 ? (
              <button type="button" className="btn-ghost btn-small cover-more" onClick={() => setPage((p) => p + 1)}>
                {tr('cover.more')}
              </button>
            ) : hits && !error ? (
              <p className="cover-empty">{tr('cover.none')}</p>
            ) : null}
            <p className="cover-note">{tr('cover.license')}</p>
          </>
        ) : null}

        {tab === 'upload' ? (
          <div className="cover-upload">
            <button type="button" className="btn-primary" disabled={busy} onClick={() => fileRef.current?.click()}>
              <ImageUp size={16} /> {tr('cover.uploadButton')}
            </button>
            <p className="cover-note">{tr('cover.uploadHint')}</p>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) void upload(f)
              }}
            />
            {error ? <p className="error-text">{error}</p> : null}
          </div>
        ) : null}

        {tab === 'link' ? (
          <form
            className="cover-link"
            onSubmit={(e) => {
              e.preventDefault()
              void fromLink()
            }}
          >
            <Link2 size={15} />
            <input autoFocus value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://…/imagen.jpg" />
            <button type="submit" className="btn-primary btn-small" disabled={busy}>
              {busy ? <Loader2 size={14} className="spin" /> : tr('cover.useLink')}
            </button>
            {error ? <p className="error-text">{error}</p> : null}
          </form>
        ) : null}
      </div>
    </div>,
    document.body,
  )
}
