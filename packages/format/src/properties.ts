import { parse, stringify } from 'yaml'

/**
 * Propiedades (frontmatter) con los tipos de Obsidian: el panel de
 * propiedades bajo el título y las celdas de las bases de datos los usan
 * para elegir el editor. Si el vault tiene `.obsidian/types.json`, manda.
 */

export type PropType = 'text' | 'multitext' | 'number' | 'checkbox' | 'date' | 'datetime' | 'tags' | 'aliases'

export const PROP_TYPES: PropType[] = ['text', 'multitext', 'number', 'checkbox', 'date', 'datetime', 'tags', 'aliases']

const DATE = /^\d{4}-\d{2}-\d{2}$/
const DATETIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/

/** Tipo de una propiedad: el declarado en `types.json` o el que sugiere su valor. */
export function propertyType(key: string, value: unknown, types?: Record<string, string> | null): PropType {
  const declared = types?.[key]
  if (declared && (PROP_TYPES as string[]).includes(declared)) return declared as PropType
  const k = key.toLowerCase()
  if (k === 'tags' || k === 'tag') return 'tags'
  if (k === 'aliases' || k === 'alias') return 'aliases'
  if (typeof value === 'boolean') return 'checkbox'
  if (typeof value === 'number') return 'number'
  if (Array.isArray(value)) return 'multitext'
  if (typeof value === 'string') {
    if (DATE.test(value)) return 'date'
    if (DATETIME.test(value)) return 'datetime'
  }
  return 'text'
}

/** Convierte un valor al cambiar el tipo de la propiedad (sin perder el texto). */
export function coerceProperty(value: unknown, type: PropType): unknown {
  const asList = (v: unknown): string[] =>
    Array.isArray(v) ? v.map(String) : v === null || v === undefined || v === '' ? [] : String(v).split(',').map((s) => s.trim()).filter(Boolean)
  switch (type) {
    case 'multitext':
    case 'tags':
    case 'aliases':
      return asList(value)
    case 'number': {
      const n = Number(Array.isArray(value) ? value[0] : value)
      return Number.isFinite(n) ? n : null
    }
    case 'checkbox':
      return value === true || value === 'true' || value === 1
    case 'date': {
      const s = String(Array.isArray(value) ? (value[0] ?? '') : (value ?? ''))
      return DATE.test(s.slice(0, 10)) ? s.slice(0, 10) : null
    }
    case 'datetime': {
      const s = String(Array.isArray(value) ? (value[0] ?? '') : (value ?? ''))
      return DATETIME.test(s) ? s : DATE.test(s) ? `${s}T00:00` : null
    }
    default:
      if (Array.isArray(value)) return value.join(', ')
      return value === null || value === undefined ? '' : String(value)
  }
}

/** Valor vacío de cada tipo (propiedad nueva). */
export function emptyProperty(type: PropType): unknown {
  return type === 'checkbox' ? false : type === 'number' || type === 'date' || type === 'datetime' ? null : type === 'text' ? '' : []
}

/** Bloque de frontmatter (`---` … `---`) para una nota nueva con estas propiedades. */
export function frontmatterBlock(props: Record<string, unknown>): string {
  if (Object.keys(props).length === 0) return ''
  return `---\n${stringify(props, { lineWidth: 0 })}---\n\n`
}

/** YAML de un frontmatter (sin los `---`) → objeto; vacío si no es un mapa válido. */
export function parseYamlObject(text: string): Record<string, unknown> {
  try {
    const v = parse(text)
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}
