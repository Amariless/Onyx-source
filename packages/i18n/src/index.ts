import { en } from './en'
import { es } from './es'

export type I18nKey = keyof typeof es
export type Dict = Record<I18nKey, string>

/**
 * Idiomas de la app. Añadir uno = un archivo como `en.ts` (TypeScript avisa
 * de cada clave que falte) y una línea aquí y en `langNames`; el selector de
 * idioma, la detección del sistema y el cambio rápido salen de esta lista.
 */
export const dictionaries = { es, en } satisfies Record<string, Dict>
export type Lang = keyof typeof dictionaries
export const langs = Object.keys(dictionaries) as Lang[]

/** Nombre de cada idioma en su propia lengua (así lo reconoce quien lo habla) */
export const langNames: Record<Lang, string> = { es: 'Español', en: 'English' }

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
  for (const wanted of navigator.languages?.length ? navigator.languages : [navigator.language]) {
    const base = wanted.toLowerCase().split('-')[0]
    const hit = langs.find((l) => l === base)
    if (hit) return hit
  }
  return fallback
}
