/**
 * Tamaño y recorte de imágenes, PDF y vídeos, guardados como Obsidian:
 *
 * - tamaño en el texto alternativo: `![foto|400](foto.png)` o `|400x300`
 *   (en `![[foto.png|400]]`, en el alias);
 * - recorte (no destructivo) como fragmento de medios del W3C en la ruta:
 *   `foto.png#xywh=percent:10,5,80,90` (los demás programas lo ignoran);
 * - leyenda en el título del enlace: `![foto](foto.png "Leyenda")`.
 */

export interface MediaSize {
  width?: number
  height?: number
}

/** Recorte en fracciones (0–1) de la imagen original. */
export interface Crop {
  x: number
  y: number
  w: number
  h: number
}

const SIZE = /^(\d{2,5})(?:x(\d{2,5}))?$/

/** `400` o `400x300` → tamaño (o null si no es un tamaño). */
export function parseSize(text: string | null | undefined): MediaSize | null {
  const m = SIZE.exec((text ?? '').trim())
  if (!m) return null
  return { width: Number(m[1]), ...(m[2] ? { height: Number(m[2]) } : {}) }
}

export function sizeText(size: MediaSize): string {
  if (!size.width && !size.height) return ''
  // sin ancho propio, el de la página (Obsidian pide un número delante de la x)
  const w = Math.round(size.width ?? 0)
  return size.height ? `${w}x${Math.round(size.height)}` : String(w)
}

/** `foto|400` → texto `foto` y tamaño 400. */
export function splitAlt(alt: string | null | undefined): { label: string; size: MediaSize } {
  const text = alt ?? ''
  const bar = text.lastIndexOf('|')
  const size = bar >= 0 ? parseSize(text.slice(bar + 1)) : null
  return size ? { label: text.slice(0, bar), size } : { label: text, size: {} }
}

export function joinAlt(label: string, size: MediaSize): string {
  const s = sizeText(size)
  return s ? `${label}|${s}` : label
}

const CROP = /#xywh=percent:([\d.]+),([\d.]+),([\d.]+),([\d.]+)$/

export function splitCrop(src: string): { path: string; crop: Crop | null } {
  const m = CROP.exec(src)
  if (!m) return { path: src, crop: null }
  const [x, y, w, h] = m.slice(1, 5).map((n) => Number(n) / 100)
  if (!(w > 0 && h > 0)) return { path: src.slice(0, m.index), crop: null }
  return { path: src.slice(0, m.index), crop: { x, y, w, h } }
}

const pct = (n: number) => String(Math.round(n * 10000) / 100)

export function joinCrop(path: string, crop: Crop | null): string {
  if (!crop || (crop.x <= 0.001 && crop.y <= 0.001 && crop.w >= 0.999 && crop.h >= 0.999)) return path
  return `${path}#xywh=percent:${pct(crop.x)},${pct(crop.y)},${pct(crop.w)},${pct(crop.h)}`
}

/** Mantiene el recorte dentro de la imagen y con un tamaño mínimo. */
export function clampCrop(c: Crop, min = 0.05): Crop {
  const w = Math.min(1, Math.max(min, c.w))
  const h = Math.min(1, Math.max(min, c.h))
  return { x: Math.min(1 - w, Math.max(0, c.x)), y: Math.min(1 - h, Math.max(0, c.y)), w, h }
}

/**
 * Ancho al soltar un borde: cerca del tamaño original (o del de la página)
 * se pega a él, como en Notion.
 */
export function snapWidth(width: number, targets: number[], distance = 14): number {
  for (const t of targets) if (t > 0 && Math.abs(width - t) <= distance) return t
  return width
}
