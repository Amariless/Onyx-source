import { dictionaries, t, type I18nKey, type Lang } from '@onyx/i18n'

/**
 * Texto en el idioma de la interfaz para piezas pequeñas que no reciben `tr`
 * (la app pone el idioma en `<html lang>`).
 */
export function uiText(key: I18nKey, vars?: Record<string, string | number>): string {
  const lang = document.documentElement.lang
  return t((lang in dictionaries ? lang : 'en') as Lang, key, vars)
}
