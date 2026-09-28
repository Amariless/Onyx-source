import { en } from './en'
import { es } from './es'

export type Lang = 'es' | 'en'
export type I18nKey = keyof typeof es
export type Dict = Record<I18nKey, string>

export const langs: readonly Lang[] = ['es', 'en']
export const dictionaries: Record<Lang, Dict> = { es, en }

/**
 * Traduce una clave con interpolación `{variable}`.
 * Si faltara una clave, degrada a es y por último a la propia clave.
 */
export function t(lang: Lang, key: I18nKey, vars?: Record<string, string | number>): string {
  let out = dictionaries[lang][key] ?? dictionaries.es[key] ?? key
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      out = out.replaceAll(`{${name}}`, String(value))
    }
  }
  return out
}

export function detectLang(fallback: Lang = 'es'): Lang {
  if (typeof navigator === 'undefined') return fallback
  const nav = navigator.language.toLowerCase()
  if (nav.startsWith('es')) return 'es'
  if (nav.startsWith('en')) return 'en'
  return fallback
}
