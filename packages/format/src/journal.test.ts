import { describe, expect, it } from 'vitest'
import { DEFAULT_LAYOUT, journalFormat, journalMoves, journalPath, parseJournalFormat } from './journal'
import { dateOfDailyNote, resolveVaultConfig, type DailyConfig } from './vaultConfig'

const now = new Date(2026, 9, 23)
const day = (y: number, m: number, d: number) => new Date(y, m - 1, d)

describe('diario', () => {
  it('construye el formato con sus carpetas', () => {
    expect(journalFormat(DEFAULT_LAYOUT)).toBe('DD-MM-YYYY')
    expect(journalFormat({ ...DEFAULT_LAYOUT, order: 'ymd', month: 'long', separator: ' ' })).toBe('YYYY MMMM DD')
    expect(journalFormat({ ...DEFAULT_LAYOUT, structure: 'month', weekday: 'long' })).toBe('MM MMMM/dddd DD-MM-YYYY')
    expect(journalFormat({ ...DEFAULT_LAYOUT, structure: 'year-month', monthFolder: 'name' })).toBe('YYYY/MMMM/DD-MM-YYYY')
  })

  it('reconoce un formato generado y deja los propios', () => {
    const l = { ...DEFAULT_LAYOUT, structure: 'month' as const, month: 'short' as const, order: 'mdy' as const }
    expect(parseJournalFormat(journalFormat(l))).toEqual(l)
    expect(parseJournalFormat('YYYY-MM-DD')).toEqual({ ...DEFAULT_LAYOUT, order: 'ymd' })
    expect(parseJournalFormat('[Diario] YYYY-MM-DD')).toBeNull()
  })

  it('nombres en otro idioma y años pasados agrupados', () => {
    const daily: DailyConfig = { folder: 'Diario', format: 'MM MMMM/DD MMMM YYYY', template: '', lang: 'fr', archiveYears: true }
    expect(journalPath(day(2026, 10, 3), daily, 'es', now)).toBe('Diario/10 octobre/03 octobre 2026.md')
    expect(journalPath(day(2025, 2, 1), daily, 'es', now)).toBe('Diario/2025/02 février/01 février 2025.md')
    expect(dateOfDailyNote('Diario/2025/02 février/01 février 2025.md', daily, 'es', now)).toEqual(day(2025, 2, 1))
  })

  it('reorganiza las notas al cambiar el diseño', () => {
    const before: DailyConfig = { folder: 'Diario', format: 'YYYY-MM-DD', template: '' }
    const after: DailyConfig = { ...before, format: 'MM MMMM/DD-MM-YYYY', archiveYears: true }
    const notes = ['Diario/2026-10-22.md', 'Diario/2024-01-05.md', 'Otra.md', 'Diario/2026-13-40.md']
    expect(journalMoves(notes, before, after, 'es', now)).toEqual([
      { from: 'Diario/2024-01-05.md', to: 'Diario/2024/01 enero/05-01-2024.md' },
      { from: 'Diario/2026-10-22.md', to: 'Diario/10 octubre/22-10-2026.md' },
    ])
    // mismo diseño: solo los meses de años pasados que siguen sueltos
    const kept = ['Diario/10 octubre/22-10-2026.md', 'Diario/12 diciembre/31-12-2025.md']
    expect(journalMoves(kept, after, after, 'es', now)).toEqual([
      { from: 'Diario/12 diciembre/31-12-2025.md', to: 'Diario/2025/12 diciembre/31-12-2025.md' },
    ])
  })

  it('la barra lateral y el diario se leen de la configuración', () => {
    const cfg = resolveVaultConfig(null, 'es')
    expect(cfg.sidebar).toEqual({ journal: false, calendar: true, tasks: false, graph: true, tags: true, pagesName: null, pagesAt: null })
    expect(cfg.project).toEqual({ name: null, icon: null, description: null })
    expect(cfg.sections).toEqual([])
    const own = resolveVaultConfig(
      {
        onyx: { daily: { folder: 'D', format: 'DD-MM-YYYY' }, journal: { enabled: true, lang: 'de', archiveYears: true }, sidebar: { tasks: true } },
        daily_notes: null,
        templates: null,
        templater: null,
        types: null,
      } as never,
      'es',
    )
    expect(own.sidebar.journal && own.sidebar.tasks).toBe(true)
    expect(own.daily).toMatchObject({ folder: 'D', lang: 'de', archiveYears: true })
  })

  it('proyecto, iconos de carpetas, secciones y favoritas', () => {
    const cfg = resolveVaultConfig(
      {
        onyx: {
          project: { name: 'Coso', icon: 'LiRocket', iconColor: '#f00' },
          folderIcons: { Diario: { icon: 'TiCalendar' }, Mal: { icon: '' } },
          sections: [{ id: 's1', name: 'Trabajo', items: ['Plan.md', 3] }, { name: 'sin id' }],
          favorites: ['A.md', 'A.md', 7],
          sidebar: { pagesName: 'Personal' },
        },
        daily_notes: null,
        templates: null,
        templater: null,
        types: null,
      } as never,
      'es',
    )
    expect(cfg.project).toEqual({ name: 'Coso', icon: { icon: 'LiRocket', color: '#f00' }, description: null })
    expect(cfg.folderIcons).toEqual({ Diario: { icon: 'TiCalendar', color: null } })
    expect(cfg.sections).toEqual([{ id: 's1', name: 'Trabajo', items: ['Plan.md'] }])
    expect(cfg.favorites).toEqual(['A.md'])
    expect(cfg.sidebar.pagesName).toBe('Personal')
  })
})
