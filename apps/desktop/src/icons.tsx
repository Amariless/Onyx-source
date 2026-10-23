import { useEffect, useState, type ComponentType } from 'react'
import { FileText, type LucideIcon, type LucideProps } from 'lucide-react'

/**
 * Iconos de página: `icon`/`iconColor` en el frontmatter con el formato del
 * plugin Iconize de Obsidian (`LiBookOpen` = icono «book-open» de Lucide), así
 * las dos apps muestran el mismo icono. El juego completo de Lucide (~1.600
 * iconos) se carga aparte y solo cuando hace falta.
 */

/** Iconos por nombre (incluye los nombres antiguos, como `AlertTriangle`). */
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
 * Icono de una página. Un valor que no es de Lucide (p. ej. un carácter que
 * puso otra app) se muestra tal cual: es contenido del usuario.
 */
export function PageGlyph({ icon, fallback: Fallback = FileText, size = 16, className, ...rest }: GlyphProps) {
  const set = useIconSet()
  const name = icon ? lucideName(icon.icon) : null
  const style = icon?.color ? { color: icon.color } : undefined
  if (icon && name) {
    const Icon = set?.[name]
    if (Icon) return <Icon size={size} className={className} style={style} {...rest} />
    // mientras carga (o si el nombre no existe), el de siempre
    return <Fallback size={size} className={className} {...rest} />
  }
  if (icon && !name) {
    return (
      <span className={`page-glyph-text ${className ?? ''}`} style={{ fontSize: Number(size) * 0.95, ...style }}>
        {icon.icon}
      </span>
    )
  }
  return <Fallback size={size} className={className} {...rest} />
}
