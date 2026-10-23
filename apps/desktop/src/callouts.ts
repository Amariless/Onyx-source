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

/** Familias de Obsidian: tipo principal, icono y alias que se agrupan. */
export const BUILTIN_CALLOUTS: { id: string; icon: string }[] = [
  { id: 'note', icon: '✎' },
  { id: 'abstract', icon: '☰' },
  { id: 'info', icon: 'ℹ' },
  { id: 'todo', icon: '☑' },
  { id: 'tip', icon: '✦' },
  { id: 'success', icon: '✓' },
  { id: 'question', icon: '?' },
  { id: 'warning', icon: '⚠' },
  { id: 'danger', icon: '⛔' },
  { id: 'bug', icon: '🐞' },
  { id: 'example', icon: '❖' },
  { id: 'quote', icon: '❝' },
]

/** Iconos de Lucide (los que usa Obsidian) → símbolo equivalente. */
const LUCIDE: Record<string, string> = {
  'chef-hat': '🍳',
  utensils: '🍴',
  book: '📖',
  'book-open': '📖',
  bookmark: '🔖',
  pencil: '✏',
  'pen-tool': '✒',
  star: '★',
  heart: '♥',
  check: '✓',
  'check-circle': '✓',
  flame: '🔥',
  lightbulb: '💡',
  calendar: '📅',
  clock: '⏰',
  user: '👤',
  users: '👥',
  link: '🔗',
  music: '🎵',
  code: '</>',
  'alert-triangle': '⚠',
  'alert-circle': '⚠',
  info: 'ℹ',
  quote: '❝',
  flag: '⚑',
  target: '◎',
  map: '🗺',
  'map-pin': '📍',
  home: '⌂',
  trophy: '🏆',
  coffee: '☕',
  leaf: '🌿',
  sun: '☀',
  moon: '☾',
  zap: '⚡',
  brain: '🧠',
  'graduation-cap': '🎓',
  'message-circle': '💬',
  'help-circle': '?',
  list: '☰',
  'list-checks': '☑',
  camera: '📷',
  image: '🖼',
  key: '🔑',
  lock: '🔒',
  gift: '🎁',
  globe: '🌐',
  rocket: '🚀',
  sparkles: '✨',
  'thumbs-up': '👍',
  bug: '🐞',
  skull: '☠',
  swords: '⚔',
  shield: '🛡',
}

function iconOf(raw: string | undefined): string {
  if (!raw) return '◆'
  const name = raw.trim().replace(/^["']|["']$/g, '').replace(/^lucide-/, '')
  return LUCIDE[name] ?? (/^\p{Extended_Pictographic}/u.test(name) ? name : '◆')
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
      icon: typeof c.icon === 'string' && c.icon ? c.icon : '◆',
      color: typeof c.color === 'string' && c.color ? c.color : 'var(--onyx-accent)',
      title: typeof c.title === 'string' && c.title ? c.title : undefined,
      source: 'onyx' as const,
    }))
    .filter((c) => /^[\w-]+$/.test(c.id))
}
