/**
 * Temas, capa 1: cada tema es un juego de tokens `--onyx-*` (colores), más
 * el acento, el tamaño y la letra del editor y el ancho de página. Solo CSS:
 * un tema nunca ejecuta código. Las capas siguientes (CSS libre, temas de
 * Obsidian) se apoyarán en estos mismos tokens.
 */

export type EditorFont = 'sans' | 'serif' | 'mono'
export type PageWidth = 'narrow' | 'normal' | 'wide' | 'full'

export interface Appearance {
  theme: string
  /** Acento propio; null = el del tema */
  accent: string | null
  fontSize: number
  editorFont: EditorFont
  width: PageWidth
  /** Animaciones al mínimo (además de cuando lo pide el sistema) */
  reduceMotion: boolean
}

export interface ThemeDef {
  id: string
  scheme: 'dark' | 'light'
  tokens: Record<string, string>
  /** Fondo, texto y acento para la muestra en los ajustes */
  preview: [string, string, string]
}

export const THEMES: ThemeDef[] = [
  { id: 'onyx-dark', scheme: 'dark', tokens: {}, preview: ['#0f0f13', '#e9e9ee', '#8b7cf6'] },
  { id: 'onyx-light', scheme: 'light', tokens: {}, preview: ['#fafaf9', '#1b1b20', '#6c5ce7'] },
  {
    id: 'sepia',
    preview: ['#f4ecd8', '#3b3024', '#9c5221'],
    scheme: 'light',
    tokens: {
      '--onyx-bg': '#f4ecd8',
      '--onyx-surface': '#fbf5e6',
      '--onyx-surface-2': '#ede3cc',
      '--onyx-border': '#ddd0b3',
      '--onyx-text': '#3b3024',
      '--onyx-text-dim': '#6e5f4b',
      '--onyx-accent': '#9c5221',
      '--onyx-code-bg': '#efe5cf',
    },
  },
  {
    id: 'nord',
    preview: ['#2e3440', '#eceff4', '#88c0d0'],
    scheme: 'dark',
    tokens: {
      '--onyx-bg': '#2e3440',
      '--onyx-surface': '#3b4252',
      '--onyx-surface-2': '#434c5e',
      '--onyx-border': '#4c566a',
      '--onyx-text': '#eceff4',
      '--onyx-text-dim': '#b0b9c9',
      '--onyx-accent': '#88c0d0',
      '--onyx-accent-contrast': '#2e3440',
      '--onyx-code-bg': '#2b303b',
    },
  },
  {
    id: 'forest',
    preview: ['#111813', '#e3ece4', '#6fbf73'],
    scheme: 'dark',
    tokens: {
      '--onyx-bg': '#111813',
      '--onyx-surface': '#17201a',
      '--onyx-surface-2': '#1e2a22',
      '--onyx-border': '#2a3a2f',
      '--onyx-text': '#e3ece4',
      '--onyx-text-dim': '#93a597',
      '--onyx-accent': '#6fbf73',
      '--onyx-accent-contrast': '#0d140e',
      '--onyx-code-bg': '#0f150f',
    },
  },
  {
    id: 'contrast',
    preview: ['#000000', '#ffffff', '#ffd400'],
    scheme: 'dark',
    tokens: {
      '--onyx-bg': '#000000',
      '--onyx-surface': '#0a0a0a',
      '--onyx-surface-2': '#161616',
      '--onyx-border': '#6a6a6a',
      '--onyx-text': '#ffffff',
      '--onyx-text-dim': '#d6d6d6',
      '--onyx-accent': '#ffd400',
      '--onyx-accent-contrast': '#000000',
      '--onyx-code-bg': '#0d0d0d',
    },
  },
]

export const ACCENTS = ['#8b7cf6', '#4c8bf5', '#19b6c9', '#46a758', '#e8b339', '#f5763b', '#e5484d', '#d6409f']

const FONTS: Record<EditorFont, string> = {
  sans: "'Inter Variable', 'Inter', ui-sans-serif, system-ui, 'Segoe UI', Roboto, sans-serif",
  serif: "'Iowan Old Style', 'Palatino Linotype', Palatino, Georgia, 'Noto Serif', serif",
  mono: "ui-monospace, 'JetBrains Mono', 'Cascadia Code', Menlo, Consolas, monospace",
}

const WIDTHS: Record<PageWidth, string> = { narrow: '640px', normal: '740px', wide: '940px', full: '100%' }

/** Claro u oscuro según el sistema. */
export const SYSTEM_THEME = 'system'
/** Los colores del escritorio (fondo, superficie, texto y acento). */
export const DESKTOP_THEME = 'desktop'

/** Lo que dijo el sistema de sus colores (lo rellena la app al elegir el tema). */
export interface DesktopColors {
  scheme?: string | null
  bg?: string | null
  surface?: string | null
  text?: string | null
  text_dim?: string | null
  accent?: string | null
}
let desktopColors: DesktopColors | null = null
export function setDesktopColors(c: DesktopColors | null) {
  desktopColors = c
}

export const DEFAULT_APPEARANCE: Appearance = { theme: SYSTEM_THEME, accent: null, fontSize: 16, editorFont: 'sans', width: 'normal', reduceMotion: false }

const KEY = 'onyx.appearance'
const LITE_KEY = 'onyx.liteChecked'

/**
 * Equipo modesto (2 núcleos o menos, como un portátil de gama baja): ahí las
 * transiciones y el desenfoque se dibujan por CPU y se notan.
 */
export const modestMachine = (): boolean => (navigator.hardwareConcurrency || 4) <= 2

/**
 * Modo ligero automático, una sola vez por equipo: en uno modesto se activa
 * «Reducir animaciones» (se ve en Ajustes y se puede quitar).
 */
function withLiteDefault(a: Appearance): Appearance {
  if (localStorage.getItem(LITE_KEY)) return a
  localStorage.setItem(LITE_KEY, '1')
  return modestMachine() ? { ...a, reduceMotion: true } : a
}

export function loadAppearance(): Appearance {
  try {
    return withLiteDefault(storedAppearance())
  } catch {
    return DEFAULT_APPEARANCE
  }
}

function storedAppearance(): Appearance {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return { ...DEFAULT_APPEARANCE, ...(JSON.parse(raw) as Partial<Appearance>) }
    // antes solo había claro/oscuro
    if (localStorage.getItem('onyx.theme') === 'light') return { ...DEFAULT_APPEARANCE, theme: 'onyx-light' }
  } catch {
    /* sin almacenamiento: valores por defecto */
  }
  return DEFAULT_APPEARANCE
}

export function saveAppearance(a: Appearance) {
  try {
    localStorage.setItem(KEY, JSON.stringify(a))
  } catch {
    /* sin almacenamiento: solo esta sesión */
  }
}

export const systemLight = () => window.matchMedia('(prefers-color-scheme: light)')
/** El sistema pide más contraste (o fuerza sus colores): «Sistema» usa el tema de alto contraste */
export const systemContrast = () => window.matchMedia('(prefers-contrast: more), (forced-colors: active)')
export const systemReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)')

export const themeOf = (id: string): ThemeDef => {
  if (id === DESKTOP_THEME) return desktopTheme(desktopColors)
  const wanted = id !== SYSTEM_THEME ? id : systemContrast().matches ? 'contrast' : systemLight().matches ? 'onyx-light' : 'onyx-dark'
  return THEMES.find((t) => t.id === wanted) ?? THEMES[0]
}

/** ¿Animaciones al mínimo? (por el ajuste de Onyx o por el sistema) */
export const reducedMotion = (): boolean =>
  document.documentElement.dataset.motion === 'reduce' || systemReducedMotion().matches

/** `behavior` de un desplazamiento: suave salvo con las animaciones al mínimo. */
export const scrollBehavior = (): ScrollBehavior => (reducedMotion() ? 'auto' : 'smooth')

function rgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return null
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** Luminancia relativa (WCAG) de un color `#rrggbb`. */
function luminance(c: [number, number, number]): number {
  const [r, g, b] = c.map((v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** Texto legible sobre el acento: el que más contraste dé (casi negro o blanco). */
export function contrastOf(hex: string): string {
  const c = rgb(hex)
  if (!c) return '#ffffff'
  const l = luminance(c)
  // contraste con blanco (L=1) frente a contraste con #0f0f13 (L≈0.0056)
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.0556 ? '#ffffff' : '#0f0f13'
}

/** Contraste WCAG entre dos colores `#rrggbb` (1 a 21). */
export function contrastRatio(a: string, b: string): number {
  const ca = rgb(a)
  const cb = rgb(b)
  if (!ca || !cb) return 1
  const [hi, lo] = [luminance(ca), luminance(cb)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** `a` llevado hacia `b` en la proporción `t` (0 = a, 1 = b). */
function mix(a: string, b: string, t: number): string {
  const ca = rgb(a) ?? [0, 0, 0]
  const cb = rgb(b) ?? [0, 0, 0]
  return `#${ca.map((v, i) => Math.round(v + (cb[i] - v) * t).toString(16).padStart(2, '0')).join('')}`
}

/** Acerca `color` a `toward` hasta que contraste lo pedido con `bg`. */
function readable(color: string, bg: string, toward: string, min: number): string {
  for (let t = 0; t <= 1.0001; t += 0.05) {
    const c = mix(color, toward, t)
    if (contrastRatio(c, bg) >= min) return c
  }
  return toward
}

/** Paleta de Onyx (styles.css) para lo que el sistema no diga. */
const BASE = {
  dark: { bg: '#0f0f13', surface: '#16161c', text: '#e9e9ee', dim: '#9a9aa8', accent: '#8b7cf6' },
  light: { bg: '#fafaf9', surface: '#ffffff', text: '#1b1b20', dim: '#6d6d78', accent: '#6c5ce7' },
}

/**
 * Tema con los colores del escritorio. Lo que falte sale de la paleta de
 * Onyx; el texto contrasta siempre 4,5:1 con el fondo y la superficie, y el
 * acento 3:1 con el fondo.
 */
export function desktopTheme(c: DesktopColors | null): ThemeDef {
  const valid = (v?: string | null) => (v && rgb(v) ? v : null)
  const sysBg = valid(c?.bg)
  const wanted: 'dark' | 'light' =
    c?.scheme === 'dark' || c?.scheme === 'light' ? c.scheme : systemLight().matches ? 'light' : 'dark'
  // si el sistema da un fondo, manda el fondo (un esquema «oscuro» con fondo claro sería ilegible)
  const scheme: 'dark' | 'light' = sysBg ? (luminance(rgb(sysBg)!) > 0.35 ? 'light' : 'dark') : wanted
  const base = BASE[scheme]
  const bg = sysBg ?? base.bg
  const ink = scheme === 'dark' ? '#ffffff' : '#000000'
  const surface = valid(c?.surface) ?? (sysBg ? mix(bg, ink, 0.04) : base.surface)
  const sysText = valid(c?.text)
  const text =
    sysText && contrastRatio(sysText, bg) >= 4.5 && contrastRatio(sysText, surface) >= 4.5
      ? sysText
      : readable(readable(sysText ?? base.text, bg, ink, 4.5), surface, ink, 4.5)
  const dim = readable(valid(c?.text_dim) ?? mix(text, bg, 0.35), bg, text, 4.5)
  const accent = readable(valid(c?.accent) ?? base.accent, bg, ink, 3)
  return {
    id: DESKTOP_THEME,
    scheme,
    preview: [bg, text, accent],
    tokens: {
      '--onyx-bg': bg,
      '--onyx-surface': surface,
      '--onyx-surface-2': mix(bg, text, 0.08),
      '--onyx-border': mix(bg, text, 0.16),
      '--onyx-text': text,
      '--onyx-text-dim': dim,
      '--onyx-accent': accent,
      '--onyx-code-bg': mix(bg, text, 0.05),
    },
  }
}

const APPLIED = new Set<string>()

/** Aplica la apariencia al documento (tokens en línea sobre `<html>`). */
export function applyAppearance(a: Appearance) {
  const root = document.documentElement
  const theme = themeOf(a.theme)
  root.dataset.theme = theme.scheme
  if (a.reduceMotion) root.dataset.motion = 'reduce'
  else delete root.dataset.motion
  for (const k of APPLIED) root.style.removeProperty(k)
  APPLIED.clear()
  const set = (k: string, v: string) => {
    root.style.setProperty(k, v)
    APPLIED.add(k)
  }
  for (const [k, v] of Object.entries(theme.tokens)) set(k, v)
  const accent = a.accent ?? theme.tokens['--onyx-accent']
  const c = accent ? rgb(accent) : null
  if (accent && c) {
    set('--onyx-accent', accent)
    set('--onyx-accent-soft', `rgba(${c.join(', ')}, ${theme.scheme === 'dark' ? 0.16 : 0.13})`)
    if (a.accent || !theme.tokens['--onyx-accent-contrast']) set('--onyx-accent-contrast', contrastOf(accent))
  }
  set('--onyx-font-size', `${a.fontSize}px`)
  set('--onyx-font-editor', FONTS[a.editorFont] ?? FONTS.sans)
  set('--onyx-page-width', WIDTHS[a.width] ?? WIDTHS.normal)
}
