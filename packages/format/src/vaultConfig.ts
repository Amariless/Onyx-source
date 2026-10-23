import type { DateLang } from './dates'
import type { VaultConfig } from './generated/VaultConfig'
import { journalPath } from './journal'

/**
 * Configuración de diario y plantillas. Si el vault ya tiene la de Obsidian
 * (`.obsidian/daily-notes.json`, `.obsidian/templates.json`, Templater) se usa
 * esa, para que las dos apps creen las mismas notas en el mismo sitio. Si no,
 * la de Onyx (`_onyx/config.json`) y, si tampoco, valores por defecto.
 */

export interface DailyConfig {
  folder: string
  /** Formato moment.js del nombre (puede tener `/` para subcarpetas) */
  format: string
  /** Ruta de la plantilla (sin `.md`, como Obsidian) o '' */
  template: string
  /** Idioma de los nombres de meses y días (por defecto, el de la interfaz) */
  lang?: DateLang
  /** Los años pasados se agrupan en una carpeta por año */
  archiveYears?: boolean
}

/** Qué muestra la barra lateral (se guarda en el vault, viaja con él). */
export interface SidebarConfig {
  /** Diario activado: entrada «Diario» y, si se quiere, el calendario */
  journal: boolean
  calendar: boolean
  tasks: boolean
  graph: boolean
  tags: boolean
}

export interface TemplatesConfig {
  folder: string
  dateFormat: string
  timeFormat: string
}

export type ConfigSource = 'obsidian' | 'onyx' | 'default'

export interface ResolvedConfig {
  daily: DailyConfig
  dailySource: ConfigSource
  templates: TemplatesConfig
  templatesSource: ConfigSource
  sidebar: SidebarConfig
  /** Páginas favoritas (sección «Favoritos» de la barra lateral), en su orden */
  favorites: string[]
}

type Json = Record<string, unknown> | null | undefined

const str = (obj: Json, key: string): string | undefined => {
  const v = obj?.[key]
  return typeof v === 'string' ? v : undefined
}
const obj = (o: Json, key: string): Json => {
  const v = o?.[key]
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}
const cleanFolder = (f: string | undefined) => (f ?? '').trim().replace(/^\/+|\/+$/g, '')

export function defaultDaily(lang: DateLang): DailyConfig {
  return { folder: lang === 'es' ? 'Diario' : 'Journal', format: 'YYYY-MM-DD', template: '' }
}

export function defaultTemplatesFolder(lang: DateLang): string {
  return lang === 'es' ? 'Plantillas' : 'Templates'
}

export function resolveVaultConfig(cfg: VaultConfig | null, lang: DateLang): ResolvedConfig {
  const def = defaultDaily(lang)
  const obsDaily = cfg?.daily_notes
  const onyxDaily = obj(cfg?.onyx, 'daily')
  const dailySrc = obsDaily ? 'obsidian' : onyxDaily ? 'onyx' : 'default'
  const dailyJson = obsDaily ?? onyxDaily
  const daily: DailyConfig = dailyJson
    ? {
        // en Obsidian, sin carpeta = raíz y sin formato = YYYY-MM-DD
        folder: cleanFolder(str(dailyJson, 'folder')),
        format: str(dailyJson, 'format')?.trim() || 'YYYY-MM-DD',
        template: (str(dailyJson, 'template') ?? '').trim().replace(/\.md$/i, ''),
      }
    : { ...def }
  const journal = obj(cfg?.onyx, 'journal')
  const journalLang = str(journal, 'lang')
  if (journalLang) daily.lang = journalLang as DateLang
  if (journal?.archiveYears === true) daily.archiveYears = true

  const obsTpl = cfg?.templates
  const templaterFolder = str(cfg?.templater, 'templates_folder')
  const onyxTpl = obj(cfg?.onyx, 'templates')
  const tplFolder = str(obsTpl, 'folder') ?? templaterFolder ?? str(onyxTpl, 'folder')
  const templatesSource: ConfigSource =
    str(obsTpl, 'folder') !== undefined || templaterFolder !== undefined ? 'obsidian' : onyxTpl ? 'onyx' : 'default'
  const templates: TemplatesConfig = {
    folder: tplFolder !== undefined ? cleanFolder(tplFolder) : defaultTemplatesFolder(lang),
    dateFormat: str(obsTpl, 'dateFormat') || str(onyxTpl, 'dateFormat') || 'YYYY-MM-DD',
    timeFormat: str(obsTpl, 'timeFormat') || str(onyxTpl, 'timeFormat') || 'HH:mm',
  }
  const side = obj(cfg?.onyx, 'sidebar')
  const flag = (o: Json, key: string, fallback: boolean) => (typeof o?.[key] === 'boolean' ? (o[key] as boolean) : fallback)
  const sidebar: SidebarConfig = {
    // un vault de Obsidian con su diario configurado lo trae activado
    journal: flag(journal, 'enabled', dailySrc === 'obsidian'),
    calendar: flag(journal, 'calendar', true),
    tasks: flag(side, 'tasks', false),
    graph: flag(side, 'graph', true),
    tags: flag(side, 'tags', true),
  }
  const favs = cfg?.onyx?.favorites
  const favorites = Array.isArray(favs) ? [...new Set(favs.filter((f): f is string => typeof f === 'string' && f.length > 0))] : []
  return { daily, dailySource: dailySrc, templates, templatesSource, sidebar, favorites }
}

/** Ruta de la nota diaria de `date` (p. ej. `Diario/2026-10-22.md`). */
export function dailyNotePath(date: Date, daily: DailyConfig, lang: DateLang, now = new Date()): string {
  return journalPath(date, daily, lang, now)
}

/** Fecha de una nota diaria a partir de su ruta (busca ±5 años alrededor de `around`). */
export function dateOfDailyNote(path: string, daily: DailyConfig, lang: DateLang, around = new Date()): Date | null {
  const lower = path.toLowerCase()
  const base = new Date(around.getFullYear(), around.getMonth(), around.getDate())
  for (let i = 0; i <= 366 * 5; i++) {
    for (const sign of i === 0 ? [1] : [1, -1]) {
      const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + sign * i)
      if (dailyNotePath(d, daily, lang).toLowerCase() === lower) return d
    }
  }
  return null
}

/** ¿Está la nota dentro de la carpeta de plantillas? */
export function isTemplate(path: string, templates: TemplatesConfig): boolean {
  return !!templates.folder && path.toLowerCase().startsWith(`${templates.folder.toLowerCase()}/`)
}
