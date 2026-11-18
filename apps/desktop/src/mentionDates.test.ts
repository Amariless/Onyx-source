import { describe, expect, it } from 'vitest'
import { dateHits } from './mentionDates'

// miércoles, 18 de noviembre de 2026
const now = new Date(2026, 10, 18, 15, 30)
const days = (hits: ReturnType<typeof dateHits>) => hits.map((h) => `${h.label}|${h.date.getFullYear()}-${h.date.getMonth() + 1}-${h.date.getDate()}`)

describe('fechas del menú @', () => {
  it('sin escribir nada: hoy, mañana y ayer', () => {
    expect(days(dateHits('', 'es', now))).toEqual(['Hoy|2026-11-18', 'Mañana|2026-11-19', 'Ayer|2026-11-17'])
  })

  it('palabras relativas por su principio, con o sin tilde', () => {
    expect(days(dateHits('man', 'es', now))).toEqual(['Mañana|2026-11-19'])
    expect(days(dateHits('Mañ', 'es', now))).toEqual(['Mañana|2026-11-19'])
    expect(days(dateHits('tom', 'en', now))).toEqual(['Tomorrow|2026-11-19'])
  })

  it('un día de la semana es el próximo, nunca hoy', () => {
    expect(days(dateHits('vie', 'es', now))).toEqual(['Viernes|2026-11-20'])
    expect(days(dateHits('mie', 'es', now))).toEqual(['Miércoles|2026-11-25'])
    expect(days(dateHits('mon', 'en', now))).toEqual(['Monday|2026-11-23'])
  })

  it('fechas escritas: ISO, día/mes (mes/día en inglés), con año o sin él', () => {
    expect(days(dateHits('2026-12-24', 'es', now))).toEqual(['|2026-12-24'])
    expect(days(dateHits('24/12', 'es', now))).toEqual(['|2026-12-24'])
    expect(days(dateHits('12/24', 'en', now))).toEqual(['|2026-12-24'])
    expect(days(dateHits('1.2.27', 'es', now))).toEqual(['|2027-2-1'])
  })

  it('lo que no es una fecha no da nada', () => {
    expect(dateHits('31/02', 'es', now)).toEqual([])
    expect(dateHits('proyecto', 'es', now)).toEqual([])
    expect(dateHits('m', 'es', now).map((h) => h.label)).toEqual(['Mañana'])
  })
})
