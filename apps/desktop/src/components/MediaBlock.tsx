import { useCallback, useEffect, useRef, useState, type JSX } from 'react'
import { Crop as CropIcon, ExternalLink, File, FileArchive, FileWarning, FileSpreadsheet, FileText, Presentation, RotateCcw, Type } from 'lucide-react'
import type { I18nKey } from '@onyx/i18n'
import { api, fileProblem } from '../api'
import { clampCrop, snapWidth, type Crop, type MediaSize } from '../media'
import { wideMax } from '../pageLayout'
import { AudioPlayer, usePlayableUrl } from './AudioPlayer'
import { PdfView } from './PdfView'

export type MediaKind = 'image' | 'audio' | 'video' | 'pdf' | 'file'

/** Acciones que el menú del bloque (⋮⋮) pide a un medio: se envían como evento a su elemento. */
export const MEDIA_ACTION = 'onyx-media-action'
export type MediaAction = 'caption' | 'crop' | 'reset-size'

interface Props {
  kind: MediaKind
  /** URL que ve el webview */
  url: string
  /** Ruta del archivo en el proyecto (para abrirlo con la app del sistema) */
  vaultPath: string | null
  name: string
  size: MediaSize
  crop: Crop | null
  caption: string | null
  selected: boolean
  editable: boolean
  onSize: (size: MediaSize) => void
  onCrop?: (crop: Crop | null) => void
  onCaption?: (text: string | null) => void
  /** PDF: abrirlo como página */
  onOpen?: () => void
  /** Clic en el medio (fuera de sus controles): elegirlo */
  onSelect?: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

const RESIZABLE: ReadonlySet<MediaKind> = new Set(['image', 'pdf', 'video'])
const MIN_W = 80

/**
 * Imagen, PDF, vídeo, audio o archivo dentro de una nota, como bloque de
 * Notion: los bordes se arrastran para cambiar el ancho (y el alto del PDF;
 * cerca del tamaño original se pega a él), las imágenes se recortan sin
 * tocar el archivo y todos admiten una leyenda debajo.
 */
export function MediaBlock(props: Props): JSX.Element {
  const { kind, url, vaultPath, name, size, crop, caption, selected, editable, tr } = props
  const root = useRef<HTMLSpanElement>(null)
  /** Tamaño mientras se arrastra un borde (se guarda al soltar) */
  const [live, setLive] = useState<MediaSize | null>(null)
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null)
  const [cropping, setCropping] = useState(false)
  const [captionOpen, setCaptionOpen] = useState(false)
  const captionRef = useRef<HTMLInputElement>(null)
  /** Por qué no carga el archivo (se pregunta al backend solo si falla) */
  const [problem, setProblem] = useState<Awaited<ReturnType<typeof fileProblem>> | null>(null)
  useEffect(() => setProblem(null), [url])
  const fail = useCallback(() => {
    void fileProblem(url).then(setProblem)
  }, [url])

  // el menú del bloque pide leyenda, recorte o tamaño original
  useEffect(() => {
    const el = root.current
    if (!el) return
    const on = (e: Event) => {
      const action = (e as CustomEvent<MediaAction>).detail
      if (action === 'caption') {
        setCaptionOpen(true)
        window.setTimeout(() => captionRef.current?.focus(), 0)
      } else if (action === 'crop' && kind === 'image') setCropping(true)
      else if (action === 'reset-size') props.onSize({})
    }
    el.addEventListener(MEDIA_ACTION, on)
    return () => el.removeEventListener(MEDIA_ACTION, on)
  })

  const shown = live ?? size
  const sized = !!shown.width && kind !== 'audio' && kind !== 'file'
  const resizable = editable && RESIZABLE.has(kind) && !cropping

  const startResize = (side: 'left' | 'right' | 'bottom') => (e: React.PointerEvent<HTMLSpanElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const el = root.current
    const line = el?.closest('p, li, td, th, [data-node-view-content], .ProseMirror') as HTMLElement | null
    if (!el || !line) return
    const cs = getComputedStyle(line)
    const column = line.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
    // sola en su línea y suelta en la página: puede salirse de la columna,
    // como una caja de código ensanchada (hasta el margen de los comentarios)
    const loose = line.matches('.ProseMirror > p.is-media-line')
    const max = loose ? Math.max(column, wideMax(line)) : column
    const rect = el.getBoundingClientRect()
    const pages = el.querySelector('.pdf-pages') as HTMLElement | null
    const startW = rect.width
    const startH = pages?.getBoundingClientRect().height ?? rect.height
    const startX = e.clientX
    const startY = e.clientY
    // el ancho sin tamaño guardado: el de la imagen (sin pasar de la página) o la página entera
    const original = kind === 'image' && natural ? Math.min(natural.w, column) : column
    const targets = [original, column, ...(kind === 'image' && natural && natural.w <= max ? [natural.w] : [])]
    const handle = e.currentTarget
    try {
      handle.setPointerCapture(e.pointerId)
    } catch {
      // sin captura (evento sintético): los movimientos llegan igual al asa
    }
    let next: MediaSize = { ...size }
    const move = (ev: PointerEvent) => {
      if (side === 'bottom') {
        next = { ...next, width: next.width ?? size.width, height: Math.round(Math.min(4000, Math.max(160, startH + ev.clientY - startY))) }
      } else {
        const sign = side === 'right' ? 1 : -1
        const raw = Math.min(max, Math.max(MIN_W, startW + 2 * sign * (ev.clientX - startX)))
        next = { ...next, width: Math.round(snapWidth(raw, targets)) }
      }
      setLive(next)
    }
    const up = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', up)
      setLive(null)
      // en el tamaño original no se guarda ningún ancho
      const width = next.width && Math.abs(next.width - original) > 1 ? next.width : undefined
      props.onSize({ ...(width ? { width } : {}), ...(next.height ? { height: next.height } : {}) })
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', up)
  }

  const commitCaption = (text: string) => {
    const clean = text.trim()
    if (clean !== (caption ?? '')) props.onCaption?.(clean || null)
    if (!clean) setCaptionOpen(false)
  }

  let body: JSX.Element
  switch (problem ? 'problem' : kind) {
    case 'problem':
      // el archivo no carga: se dice por qué (antes, un icono roto o «403»)
      body = (
        <span className="media-problem" contentEditable={false} role="status">
          <FileWarning size={18} />
          <span>
            <strong>{name}</strong>
            {tr(`file.${problem}` as I18nKey)}
          </span>
        </span>
      )
      break
    case 'image':
      body = cropping ? (
        <CropEditor
          url={url}
          name={name}
          crop={crop}
          tr={tr}
          onNatural={setNatural}
          onDone={(c) => {
            setCropping(false)
            if (c !== undefined) props.onCrop?.(c)
            // el foco vuelve al editor con la imagen elegida: Ctrl+Z deshace el recorte
            props.onSelect?.()
          }}
        />
      ) : (
        <CroppedImage url={url} name={name} crop={crop} natural={natural} onNatural={setNatural} onFail={fail} />
      )
      break
    case 'pdf':
      body = (
        <span className="embed-pdf" contentEditable={false}>
          <PdfView url={url} compact height={shown.height} active={selected} onOpen={props.onOpen} onError={fail} tr={tr} />
        </span>
      )
      break
    case 'video':
      body = <VideoBox url={url} onFail={fail} />
      break
    case 'audio':
      body = <AudioPlayer url={url} name={name} onFail={fail} />
      break
    default:
      body = <FileCard name={name} vaultPath={vaultPath} tr={tr} />
  }

  return (
    <span
      ref={root}
      className={`media-block is-${kind} ${selected ? 'is-selected' : ''} ${live ? 'is-resizing' : ''} ${cropping ? 'is-cropping' : ''} ${sized ? 'has-width' : ''}`}
      style={sized ? ({ '--media-w': `${shown.width}px` } as React.CSSProperties) : undefined}
      contentEditable={false}
      data-media={kind}
    >
      <span
        className="media-box"
        onMouseDown={(e) => {
          // un clic en el medio (no en sus botones) lo elige, como un bloque
          if ((e.target as HTMLElement).closest('button, input, a, .media-resize, .crop-stage, audio, video')) return
          if (e.button === 0) props.onSelect?.()
        }}
      >
        {body}
        {resizable ? (
          <>
            <span className="media-resize is-left" onPointerDown={startResize('left')} onDoubleClick={() => props.onSize({ ...size, width: undefined })} />
            <span className="media-resize is-right" onPointerDown={startResize('right')} onDoubleClick={() => props.onSize({ ...size, width: undefined })} />
            {kind === 'pdf' ? (
              <span className="media-resize is-bottom" onPointerDown={startResize('bottom')} onDoubleClick={() => props.onSize({ ...size, height: undefined })} />
            ) : null}
          </>
        ) : null}
        {editable && kind === 'image' && !cropping ? (
          <span className="media-tools">
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => setCropping(true)} title={tr('media.crop')}>
              <CropIcon size={14} />
            </button>
            {props.onCaption ? (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setCaptionOpen(true)
                  window.setTimeout(() => captionRef.current?.focus(), 0)
                }}
                title={tr('media.caption')}
              >
                <Type size={14} />
              </button>
            ) : null}
          </span>
        ) : null}
      </span>
      {props.onCaption && (caption || captionOpen) ? (
        <input
          ref={captionRef}
          className="media-caption"
          defaultValue={caption ?? ''}
          key={caption ?? ''}
          placeholder={tr('media.captionPlaceholder')}
          readOnly={!editable}
          onBlur={(e) => commitCaption(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === 'Escape') {
              e.preventDefault()
              ;(e.target as HTMLInputElement).blur()
            }
          }}
        />
      ) : null}
    </span>
  )
}

type Natural = { w: number; h: number }

/**
 * Imagen con su recorte: un marco con la proporción del trozo y la imagen
 * desplazada dentro. Sin ancho guardado, el marco mide lo que el trozo en la
 * imagen original (sin pasar de la página).
 */
function CroppedImage({
  url,
  name,
  crop,
  natural,
  onNatural,
  onFail,
}: {
  url: string
  name: string
  crop: Crop | null
  natural: Natural | null
  onNatural: (n: Natural) => void
  onFail: () => void
}) {
  const onLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget
    if (img.naturalWidth) onNatural({ w: img.naturalWidth, h: img.naturalHeight })
  }
  if (!crop) return <img src={url} alt={name} draggable={false} onLoad={onLoad} onError={onFail} />
  const ratio = natural ? natural.w / natural.h : null
  return (
    <span
      className="media-crop"
      style={ratio && natural ? { aspectRatio: `${ratio * crop.w} / ${crop.h}`, width: Math.round(natural.w * crop.w) } : { width: 1, height: 1 }}
    >
      <img
        src={url}
        alt={name}
        draggable={false}
        onLoad={onLoad}
        onError={onFail}
        style={{ width: `${100 / crop.w}%`, left: `${(-crop.x / crop.w) * 100}%`, top: `${(-crop.y / crop.h) * 100}%` }}
      />
    </span>
  )
}

type Grip = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
const GRIPS: Grip[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']

/** Recorte: la imagen entera con un recuadro que se mueve y se estira por sus bordes. */
function CropEditor({
  url,
  name,
  crop,
  onDone,
  onNatural,
  tr,
}: {
  url: string
  name: string
  crop: Crop | null
  /** El recorte nuevo (null = sin recorte) o undefined si se cancela */
  onDone: (crop: Crop | null | undefined) => void
  onNatural: (n: Natural) => void
  tr: Props['tr']
}) {
  const [box, setBox] = useState<Crop>(crop ?? { x: 0.1, y: 0.1, w: 0.8, h: 0.8 })
  const stage = useRef<HTMLSpanElement>(null)

  const drag = (grip: Grip) => (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const r = stage.current?.getBoundingClientRect()
    if (!r) return
    const start = box
    const sx = e.clientX
    const sy = e.clientY
    const target = e.currentTarget as HTMLElement
    try {
      target.setPointerCapture(e.pointerId)
    } catch {
      // sin captura (evento sintético)
    }
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - sx) / r.width
      const dy = (ev.clientY - sy) / r.height
      let { x, y, w, h } = start
      if (grip === 'move') {
        x += dx
        y += dy
      } else {
        if (grip.includes('w')) {
          const nx = Math.min(x + w - 0.05, Math.max(0, x + dx))
          w += x - nx
          x = nx
        }
        if (grip.includes('e')) w = Math.min(1 - x, Math.max(0.05, w + dx))
        if (grip.includes('n')) {
          const ny = Math.min(y + h - 0.05, Math.max(0, y + dy))
          h += y - ny
          y = ny
        }
        if (grip.includes('s')) h = Math.min(1 - y, Math.max(0.05, h + dy))
      }
      setBox(clampCrop({ x, y, w, h }))
    }
    const up = () => {
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', up)
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
  }

  // Intro aplica, Esc cancela
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onDone(undefined)
      } else if (e.key === 'Enter') {
        e.preventDefault()
        e.stopPropagation()
        onDone(box)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [box, onDone])

  return (
    <span className="crop-wrap">
      <span ref={stage} className="crop-stage">
        <img
          src={url}
          alt={name}
          draggable={false}
          onLoad={(e) => e.currentTarget.naturalWidth && onNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
        />
        <span
          className="crop-rect"
          style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }}
          onPointerDown={drag('move')}
        >
          {GRIPS.map((g) => (
            <span key={g} className={`crop-grip is-${g}`} onPointerDown={drag(g)} />
          ))}
        </span>
      </span>
      <span className="crop-actions">
        <button type="button" className="btn-ghost btn-small" onClick={() => onDone(null)}>
          <RotateCcw size={13} /> {tr('media.cropReset')}
        </button>
        <span className="crop-spacer" />
        <button type="button" className="btn-ghost btn-small" onClick={() => onDone(undefined)}>
          {tr('media.cropCancel')}
        </button>
        <button type="button" className="btn-primary btn-small" onClick={() => onDone(box)}>
          {tr('media.cropApply')}
        </button>
      </span>
    </span>
  )
}

function VideoBox({ url, onFail }: { url: string; onFail: () => void }) {
  const src = usePlayableUrl(url)
  useEffect(() => {
    if (src === '') onFail()
  }, [src, onFail])
  return <span className="embed-card embed-video">{src ? <video controls src={src} preload="metadata" /> : null}</span>
}

const fileIcon = (name: string) => {
  const ext = (/\.([^.]+)$/.exec(name)?.[1] ?? '').toLowerCase()
  if (['doc', 'docx', 'odt', 'rtf', 'txt', 'md', 'pdf'].includes(ext)) return FileText
  if (['xls', 'xlsx', 'ods', 'csv'].includes(ext)) return FileSpreadsheet
  if (['ppt', 'pptx', 'odp', 'key'].includes(ext)) return Presentation
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return FileArchive
  return File
}

/** Archivo que no se ve en la nota (un .docx, un .zip…): se abre con su programa. */
export function FileCard({ name, vaultPath, tr }: { name: string; vaultPath: string | null; tr: Props['tr'] }) {
  const Icon = fileIcon(name)
  const open = () => vaultPath && void api.openVaultFile(vaultPath).catch(() => {})
  return (
    <span className="embed-card file-card" role="button" tabIndex={-1} title={tr('media.openFile')} onClick={open}>
      <span className="embed-icon">
        <Icon size={18} />
      </span>
      <span className="embed-name">{name}</span>
      {vaultPath ? <ExternalLink size={14} className="file-card-open" /> : null}
    </span>
  )
}
