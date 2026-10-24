import { COLOR_NAMES, type ColorName } from '@onyx/format'
/**
 * Callouts (`> [!tipo]`): los de Obsidian más los propios del usuario. Los
 * propios se guardan en `_onyx/config.json` (`callouts`) y, si el vault usa
 * Obsidian, también se leen de sus fragmentos CSS activos:
 *
 * ```css
 * .callout[data-callout="receta"] { --callout-color: 232, 89, 12; --callout-icon: lucide-chef-hat; }
 * ```
 */

export interface CalloutType {
  /** Tipo en minúsculas, tal como va en `[!tipo]` */
  id: string
  icon: string
  /** Color CSS (`#e8590c`, `rgb(…)`) */
  color: string
  /** Nombre visible (opcional) */
  title?: string
  source: 'onyx' | 'obsidian'
}

/** Familias de Obsidian: tipo principal e icono de Lucide (los mismos que Obsidian). */
export const BUILTIN_CALLOUTS: { id: string; icon: string }[] = [
  { id: 'note', icon: 'pencil' },
  { id: 'abstract', icon: 'clipboard-list' },
  { id: 'info', icon: 'info' },
  { id: 'todo', icon: 'circle-check' },
  { id: 'tip', icon: 'flame' },
  { id: 'success', icon: 'check' },
  { id: 'question', icon: 'circle-help' },
  { id: 'warning', icon: 'triangle-alert' },
  { id: 'danger', icon: 'zap' },
  { id: 'bug', icon: 'bug' },
  { id: 'example', icon: 'list' },
  { id: 'quote', icon: 'quote' },
]

/** Icono de un callout: nombre de Lucide (`lucide-chef-hat` → `chef-hat`). */
function iconOf(raw: string | undefined): string {
  const name = (raw ?? '').trim().replace(/^["']|["']$/g, '').replace(/^lucide-/, '')
  return name || 'pencil'
}

function colorOf(raw: string | undefined): string {
  const v = (raw ?? '').trim()
  if (/^\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}$/.test(v)) return `rgb(${v})`
  return v || 'var(--onyx-accent)'
}

/** Callouts definidos en un CSS de Obsidian. */
export function parseSnippetCallouts(css: string): CalloutType[] {
  const out: CalloutType[] = []
  const rule = /\.callout\[data-callout\s*=\s*["']?([\w-]+)["']?\]\s*\{([^}]*)\}/g
  for (const m of css.matchAll(rule)) {
    const body = m[2]
    const prop = (name: string) => new RegExp(`--callout-${name}\\s*:\\s*([^;]+)`).exec(body)?.[1]
    if (!prop('color') && !prop('icon')) continue
    out.push({ id: m[1].toLowerCase(), icon: iconOf(prop('icon')), color: colorOf(prop('color')), source: 'obsidian' })
  }
  return out
}

/** Callouts propios guardados en la configuración de Onyx. */
export function configCallouts(raw: unknown): CalloutType[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object' && typeof (c as { id?: unknown }).id === 'string')
    .map((c) => ({
      id: String(c.id).toLowerCase().trim(),
      // antes los iconos eran símbolos: «◆» era el de por defecto
      icon: typeof c.icon === 'string' && c.icon && c.icon !== '◆' ? c.icon : 'diamond',
      color: typeof c.color === 'string' && c.color ? c.color : 'var(--onyx-accent)',
      title: typeof c.title === 'string' && c.title ? c.title : undefined,
      source: 'onyx' as const,
    }))
    .filter((c) => /^[\w-]+$/.test(c.id))
}

/**
 * Destacado de Notion: `> [!aside] 💡` (icono en el título) o con color,
 * `> [!aside-blue] 💡`. Devuelve su color (null = gris, el de por defecto),
 * o undefined si la variante no es un destacado.
 */
export function asideColor(variant: string): ColorName | null | undefined {
  const m = /^aside(?:-([a-z]+))?$/i.exec(variant.trim())
  if (!m) return undefined
  const c = (m[1] ?? '').toLowerCase()
  return (COLOR_NAMES as readonly string[]).includes(c) && c !== 'gray' ? (c as ColorName) : null
}

/** Variante de destacado para un color (null = gris). */
export const asideVariant = (color: ColorName | null) => (color ? `aside-${color}` : 'aside')
