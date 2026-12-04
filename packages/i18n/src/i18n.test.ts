import { describe, expect, it } from 'vitest'
import { dictionaries, langs, t } from './index'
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
    expect(t('es', 'status.notes', { count: 7 })).toBe('7 páginas')
    expect(t('en', 'error.generic', { msg: 'boom' })).toBe('Error: boom')
  })

  it('degrada con elegancia ante claves desconocidas', () => {
    // @ts-expect-error clave inexistente a propósito
    expect(t('en', 'no.existe')).toBe('no.existe')
  })
})
