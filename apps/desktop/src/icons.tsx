import { useEffect, useState, type ComponentType, type CSSProperties } from 'react'
import { FileText, type LucideIcon, type LucideProps } from 'lucide-react'
import { vaultFileUrl } from './api'

/**
 * Iconos de páginas, carpetas y proyectos. En el frontmatter se guardan con
 * el formato del plugin Iconize de Obsidian: prefijo del juego + nombre en
 * PascalCase (`LiBookOpen` = «book-open» de Lucide). Juegos (todos libres):
 *
 * - `Li` Lucide (ISC) · `Ti` Tabler (MIT) · `Ph` Phosphor (MIT)
 * - `Si` Simple Icons (CC0): logos de marcas, con su color
 * - una imagen del proyecto (`_onyx/icons/logo.png`): iconos propios
 *
 * Cada juego se carga aparte y solo cuando hace falta.
 */

/** Iconos de Lucide por nombre (incluye los nombres antiguos, como `AlertTriangle`). */
export type IconSet = Record<string, LucideIcon>

let iconSet: IconSet | null = null
let iconNames: string[] = []
let loading: Promise<IconSet> | null = null

export function loadIconSet(): Promise<IconSet> {
  loading ??= import('lucide-react').then((m) => {
    iconNames = Object.keys(m.icons)
    iconSet = m as unknown as IconSet
    return iconSet
  })
  return loading
}

/** Nombres actuales (sin alias) para el selector; vacío hasta que carga el juego. */
export const allIconNames = () => iconNames

export function useIconSet(): IconSet | null {
  const [set, setSet] = useState<IconSet | null>(iconSet)
  useEffect(() => {
    if (!set) void loadIconSet().then(setSet)
  }, [set])
  return set
}

/** Exportaciones de lucide-react que no son iconos. */
const NOT_ICONS = new Set(['Icon', 'LucideProvider', 'createLucideIcon', 'icons', 'useLucideContext'])

/** `LiBookOpen`, `lucide-book-open`, `book-open` o `BookOpen` → `BookOpen`. */
export function lucideName(value: string): string | null {
  if (PACK_VALUE.test(value.trim()) || isImageIcon(value)) return null
  const name = rawLucideName(value)
  return name && !NOT_ICONS.has(name) ? name : null
}

function rawLucideName(value: string): string | null {
  const v = value.trim()
  if (/^Li[A-Z]/.test(v)) return v.slice(2)
  if (/^[A-Z][A-Za-z0-9]*$/.test(v)) return v
  const kebab = v.replace(/^lucide-/, '')
  if (/^[a-z0-9]+(-[a-z0-9]+)*$/.test(kebab)) {
    return kebab.replace(/(^|-)([a-z0-9])/g, (_, _d: string, c: string) => c.toUpperCase())
  }
  return null
}

/** Valor que se guarda en el frontmatter para un icono de Lucide. */
export const iconValue = (name: string) => `Li${name}`

/** Nombre en kebab-case («book-open»), para buscar. */
export const kebabName = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/([A-Z])([A-Z][a-z])/g, '$1-$2').toLowerCase()

/** `book-open` → `BookOpen` (como Iconize nombra los iconos). */
export const pascalName = (kebab: string) => kebab.replace(/(^|-)([a-z0-9])/g, (_, _d: string, c: string) => c.toUpperCase())

// ── otros juegos (Tabler, Phosphor, marcas) ─────────────────────────────

export type PackId = 'tabler' | 'phosphor' | 'simple'

export const PACKS: { id: PackId; prefix: string; label: string }[] = [
  { id: 'tabler', prefix: 'Ti', label: 'Tabler' },
  { id: 'phosphor', prefix: 'Ph', label: 'Phosphor' },
  { id: 'simple', prefix: 'Si', label: 'Simple Icons' },
]

const PACK_VALUE = /^(Ti|Ph|Si)[A-Z0-9]/

export interface LoadedPack {
  id: PackId
  /** Nombres (kebab-case o slug) */
  names: string[]
  /** [SVG interior, palabras para buscar, color propio] */
  data: Record<string, [string, string] | [string, string, string]>
  byPascal: Map<string, string>
}

const packs = new Map<PackId, LoadedPack>()
const packLoading = new Map<PackId, Promise<LoadedPack>>()
const loaders: Record<PackId, () => Promise<{ default: LoadedPack['data'] }>> = {
  tabler: () => import('virtual:icons/tabler'),
  phosphor: () => import('virtual:icons/phosphor'),
  simple: () => import('virtual:icons/simple'),
}

export function loadPack(id: PackId): Promise<LoadedPack> {
  let p = packLoading.get(id)
  if (!p) {
    p = loaders[id]().then((m) => {
      const names = Object.keys(m.default)
      const pack: LoadedPack = { id, names, data: m.default, byPascal: new Map(names.map((n) => [pascalName(n), n])) }
      packs.set(id, pack)
      return pack
    })
    packLoading.set(id, p)
  }
  return p
}

/**
 * Precarga, con la app ociosa, lo que pide el selector de iconos (menos las
 * marcas): así abrirlo no congela la ventana un instante mientras se leen
 * varios megas de iconos.
 */
export function preloadIconPicker(): void {
  const idle = (fn: () => void) =>
    'requestIdleCallback' in window ? window.requestIdleCallback(fn, { timeout: 8000 }) : setTimeout(fn, 3000)
  setTimeout(
    () =>
      idle(() => {
        void loadIconSet()
          .then(() => loadPack('tabler'))
          .then(() => loadPack('phosphor'))
          .catch(() => {})
      }),
    4000,
  )
}

export function usePack(id: PackId | null): LoadedPack | null {
  const [pack, setPack] = useState<LoadedPack | null>(id ? (packs.get(id) ?? null) : null)
  useEffect(() => {
    if (!id) return setPack(null)
    const ready = packs.get(id)
    if (ready) return setPack(ready)
    let alive = true
    void loadPack(id).then((p) => alive && setPack(p))
    return () => {
      alive = false
    }
  }, [id])
  return pack
}

/** Valor del frontmatter para un icono de un juego (`TiHome`, `SiGithub`). */
export const packValue = (pack: PackId, name: string) => `${PACKS.find((p) => p.id === pack)!.prefix}${pascalName(name)}`

/** `TiHome` → { pack: 'tabler', pascal: 'Home' }. */
function parsePackValue(value: string): { pack: PackId; pascal: string } | null {
  const v = value.trim()
  if (!PACK_VALUE.test(v)) return null
  const pack = PACKS.find((p) => v.startsWith(p.prefix))!
  return { pack: pack.id, pascal: v.slice(pack.prefix.length) }
}

/** SVG completo de un icono de juego (en negro: se usa como máscara y toma el color del texto). */
export function packSvg(pack: PackId, inner: string): string {
  const body = inner.replace(/currentColor/g, '#000')
  if (pack === 'tabler') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`
  }
  if (pack === 'phosphor') return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" fill="#000">${body}</svg>`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="#000">${body}</svg>`
}

/** Icono pintado con una máscara: el color sale de `color` (o del texto). */
export function MaskIcon({ url, size, color, className }: { url: string; size: number | string; color?: string | null; className?: string }) {
  const style: CSSProperties = {
    width: size,
    height: size,
    WebkitMaskImage: `url("${url}")`,
    maskImage: `url("${url}")`,
    backgroundColor: color || 'currentColor',
  }
  return <span className={`mask-icon ${className ?? ''}`} style={style} aria-hidden="true" />
}

export const svgDataUrl = (svg: string) => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`

// ── iconos propios (imágenes del proyecto) ──────────────────────────────

const IMAGE_ICON = /\.(png|svg|ico|jpe?g|webp|gif)$/i
export const isImageIcon = (value: string) => IMAGE_ICON.test(value.trim())

export interface PageIconData {
  icon: string
  color: string | null
}

interface GlyphProps extends Omit<LucideProps, 'ref'> {
  /** Icono de la página (valor del frontmatter), si tiene */
  icon?: PageIconData | null
  /** Icono si la página no tiene uno propio */
  fallback?: ComponentType<LucideProps>
}

/**
 * Icono de una página, carpeta o proyecto. Un valor que no es de ningún
 * juego ni una imagen (p. ej. un carácter que puso otra app) se muestra tal
 * cual: es contenido del usuario.
 */
export function PageGlyph({ icon, fallback: Fallback = FileText, size = 16, className, ...rest }: GlyphProps) {
  const set = useIconSet()
  const value = icon?.icon.trim() ?? ''
  const fromPack = icon ? parsePackValue(value) : null
  const pack = usePack(fromPack?.pack ?? null)
  const name = icon && !fromPack && !isImageIcon(value) ? lucideName(value) : null
  const style = icon?.color ? { color: icon.color } : undefined
  if (icon && isImageIcon(value)) {
    const url = vaultFileUrl(value)
    // un SVG propio se pinta como los demás (toma el color); el resto, tal cual
    return /\.svg$/i.test(value) ? (
      <MaskIcon url={url} size={size} color={icon.color} className={className} />
    ) : (
      <img className={`image-icon ${className ?? ''}`} src={url} alt="" width={Number(size)} height={Number(size)} draggable={false} />
    )
  }
  if (fromPack) {
    const key = pack?.byPascal.get(fromPack.pascal)
    const entry = key ? pack!.data[key] : null
    if (!entry) return <Fallback size={size} className={className} {...rest} />
    // las marcas llevan su color si no se eligió otro
    const color = icon?.color ?? (fromPack.pack === 'simple' ? entry[2] : null)
    return <MaskIcon url={svgDataUrl(packSvg(fromPack.pack, entry[0]))} size={size} color={color} className={className} />
  }
  if (icon && name) {
    const Icon = set?.[name]
    if (Icon) return <Icon size={size} className={className} style={style} {...rest} />
    // mientras carga (o si el nombre no existe), el de siempre
    return <Fallback size={size} className={className} {...rest} />
  }
  if (icon && value) {
    return (
      <span className={`page-glyph-text ${className ?? ''}`} style={{ fontSize: Number(size) * 0.95, ...style }}>
        {icon.icon}
      </span>
    )
  }
  return <Fallback size={size} className={className} {...rest} />
}
