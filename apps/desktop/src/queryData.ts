import { useEffect, useState } from 'react'
import { Dataset, type DateLang, type NoteRecord, type TaskInfo } from '@onyx/format'
import type { I18nKey, Lang } from '@onyx/i18n'
import { api } from './api'

/**
 * Datos del vault para las consultas (bases, Dataview, Tasks). Se piden una
 * vez por "versión" del vault (`seq` sube con cada cambio guardado) y todas
 * las vistas abiertas comparten la misma copia.
 */

interface VaultData {
  records: NoteRecord[]
  tasks: TaskInfo[]
}

let cache: { seq: number; data: Promise<VaultData> } | null = null

export function loadVaultData(seq: number): Promise<VaultData> {
  if (!cache || cache.seq !== seq) {
    const data = Promise.all([api.noteRecords(), api.listTasks()]).then(([records, tasks]) => ({ records, tasks }))
    cache = { seq, data }
    data.catch(() => {
      if (cache?.data === data) cache = null
    })
  }
  return cache.data
}

/** Dataset listo para consultar (null mientras carga). */
export function useDataset(seq: number, lang: DateLang): Dataset | null {
  const [data, setData] = useState<Dataset | null>(null)
  useEffect(() => {
    let alive = true
    loadVaultData(seq)
      .then((d) => alive && setData(new Dataset(d.records, d.tasks, { lang })))
      .catch(() => alive && setData(new Dataset([], [], { lang })))
    return () => {
      alive = false
    }
  }, [seq, lang])
  return data
}

/** Acciones que las vistas de consulta necesitan de la app. */
export interface QueryActions {
  /** Versión de los datos del vault: cambia cuando algo se guarda */
  seq: number
  lang: Lang
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
  openNote: (path: string) => void
  toggleTask: (task: TaskInfo) => Promise<void>
  setProperty: (path: string, key: string, value: unknown, remove?: boolean) => Promise<void>
  /** Crea una nota con propiedades iniciales; devuelve su ruta */
  createNote: (title: string, dir: string, frontmatter?: Record<string, unknown>) => Promise<string | null>
  /** Tipos de propiedades declarados (`.obsidian/types.json`) */
  propertyTypes: Record<string, string>
  /** Lee y guarda archivos `.base` */
  readText: (path: string) => Promise<string>
  writeText: (path: string, text: string) => Promise<void>
}

export const noQueryActions: QueryActions = {
  seq: 0,
  lang: 'es',
  tr: (k) => k,
  openNote: () => {},
  toggleTask: async () => {},
  setProperty: async () => {},
  createNote: async () => null,
  propertyTypes: {},
  readText: async () => '',
  writeText: async () => {},
}
