/**
 * Colores de texto y de fondo (como los de Notion). En Markdown se guardan
 * como `<span style="color: …; background-color: …">`, que Obsidian y GitHub
 * muestran tal cual; Onyx reconoce los de esta paleta y los pinta con los
 * colores de su tema (claro u oscuro).
 */

export const COLOR_NAMES = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'] as const
export type ColorName = (typeof COLOR_NAMES)[number]

/** Color de texto de cada nombre (tonos medios: se leen en fondo claro y oscuro). */
export const TEXT_COLORS: Record<ColorName, string> = {
  gray: '#787774',
  brown: '#9f6b53',
  orange: '#d9730d',
  yellow: '#cb912f',
  green: '#448361',
  blue: '#337ea9',
  purple: '#9065b0',
  pink: '#c14c8a',
  red: '#d44c47',
}

/** Fondo de cada nombre: el mismo tono, translúcido (sirve en los dos temas). */
export const BG_COLORS: Record<ColorName, string> = Object.fromEntries(
  COLOR_NAMES.map((name) => {
    const hex = TEXT_COLORS[name]
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
    return [name, `rgba(${r}, ${g}, ${b}, 0.2)`]
  }),
) as Record<ColorName, string>

const squash = (v: string) => v.toLowerCase().replace(/\s+/g, '')

/** Nombre de la paleta para un valor CSS (o null si es otro color). */
export function colorName(value: string | null | undefined, kind: 'color' | 'bg'): ColorName | null {
  if (!value) return null
  const table = kind === 'color' ? TEXT_COLORS : BG_COLORS
  const v = squash(value)
  return COLOR_NAMES.find((n) => squash(table[n]) === v || n === v) ?? null
}

export interface ColorStyle {
  color: string | null
  bg: string | null
}

/**
 * `style` de un `<span>` que solo pone color y/o fondo. Cualquier otra
 * propiedad (o un valor raro) devuelve null: ese HTML se conserva literal.
 */
export function parseColorStyle(style: string): ColorStyle | null {
  const out: ColorStyle = { color: null, bg: null }
  const decls = style
    .split(';')
    .map((d) => d.trim())
    .filter(Boolean)
  if (decls.length === 0) return null
  for (const decl of decls) {
    const m = /^([a-z-]+)\s*:\s*([^;]+)$/i.exec(decl)
    if (!m) return null
    const prop = m[1].toLowerCase()
    const value = m[2].trim()
    // solo colores: nada de url(), expresiones ni comillas
    if (!/^[#\w(),.\s%-]+$/.test(value) || /url\s*\(/i.test(value)) return null
    if (prop === 'color') out.color = value
    else if (prop === 'background-color' || prop === 'background') out.bg = value
    else return null
  }
  return out
}

/** Etiqueta de apertura para un color (la de cierre es `</span>`). */
export function colorSpan(style: ColorStyle): string {
  const decls = [style.color ? `color: ${style.color}` : '', style.bg ? `background-color: ${style.bg}` : ''].filter(Boolean)
  return `<span style="${decls.join('; ')}">`
}
