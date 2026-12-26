import { afterEach, describe, expect, it, vi } from 'vitest'
import { detectLang, dictionaries, langs, t } from './index'
import { en } from './en'
import { es } from './es'

describe('i18n', () => {
  it('en cubre exactamente las mismas claves que es', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(es).sort())
  })

  it('todos los diccionarios resuelven todas las claves (nunca devuelven la clave cruda)', () => {
    for (const lang of langs) {
      for (const key of Object.keys(es) as (keyof typeof es)[]) {
        expect(t(lang, key)).not.toBe(key)
        expect(t(lang, key).length).toBeGreaterThan(0)
      }
    }
    expect(Object.keys(dictionaries.es).length).toBeGreaterThan(0)
  })

  it('interpola variables', () => {
    expect(t('es', 'search.scope', { name: 'Diario' })).toBe('En Diario')
    expect(t('en', 'error.generic', { msg: 'boom' })).toBe('Error: boom')
  })

  it('degrada con elegancia ante claves desconocidas', () => {
    // @ts-expect-error clave inexistente a propósito
    expect(t('en', 'no.existe')).toBe('no.existe')
  })
})

describe('detectLang', () => {
  afterEach(() => vi.unstubAllGlobals())
  const system = (...languages: string[]) => vi.stubGlobal('navigator', { languages, language: languages[0] ?? '' })

  it('toma el primer idioma del sistema que Onyx tiene', () => {
    system('es-CO', 'en-US')
    expect(detectLang()).toBe('es')
    system('fr-FR', 'en-GB', 'es-ES')
    expect(detectLang()).toBe('en')
  })

  it('sin un idioma conocido (LANG=C, japonés, sesión en vivo) sale en inglés', () => {
    system('ja-JP')
    expect(detectLang()).toBe('en')
    system('C')
    expect(detectLang()).toBe('en')
    system()
    expect(detectLang()).toBe('en')
  })
})
