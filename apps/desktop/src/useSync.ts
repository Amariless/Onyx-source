import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Conflict, Resolution, SyncInfo, SyncResult } from '@onyx/format'
import type { Lang } from '@onyx/i18n'
import { api, errorText, isCmdError } from './api'

/** Sincronizar tras este rato sin cambios */
const AFTER_CHANGE_MS = 30_000
/** Al volver a la app, sincronizar si la última vez fue hace más de esto */
const ON_RETURN_MS = 2 * 60_000

/** Estado de la sincronización del vault abierto (Git + GitHub). */
export interface SyncController {
  info: SyncInfo | null
  busy: boolean
  error: string | null
  /** Código del último error (`sync_auth`, `sync_network`…) y su mensaje tal cual */
  failure: { code: string; detail: string } | null
  /** El repositorio de GitHub ya no existe (o la cuenta ya no tiene acceso) */
  gone: boolean
  /** Conflictos esperando decisión (abre el diálogo) */
  conflicts: Conflict[] | null
  /** Último resultado: committed | up_to_date | pushed | pulled | merged | conflicts */
  last: { outcome: string; at: number } | null
  refresh: () => Promise<void>
  setInfo: (info: SyncInfo) => void
  syncNow: () => Promise<SyncResult | null>
  resolve: (resolutions: Resolution[]) => Promise<void>
  abort: () => Promise<void>
  /** Muestra de nuevo el diálogo de conflictos (o los recalcula) */
  openConflicts: () => void
  closeConflicts: () => void
}

interface Options {
  /** Hay un vault abierto */
  active: boolean
  /** Guarda lo pendiente del editor antes de hacer commit */
  flush: () => Promise<void>
  lang: Lang
}

/**
 * Sincronización con autosync: al abrir el vault y cada `interval` minutos
 * (si está activado y hay remoto; sin remoto solo guarda commits locales).
 */
export function useSync({ active, flush, lang }: Options): SyncController {
  const [info, setInfo] = useState<SyncInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [failure, setFailure] = useState<SyncController['failure']>(null)
  const fail = useCallback(
    (e: unknown) => {
      setError(errorText(lang, e))
      const err = e as { code?: unknown; message?: unknown } | undefined
      setFailure({
        code: typeof err?.code === 'string' ? err.code : 'io',
        detail: typeof err?.message === 'string' ? err.message : String(e),
      })
    },
    [lang],
  )
  const [conflicts, setConflicts] = useState<Conflict[] | null>(null)
  const [last, setLast] = useState<SyncController['last']>(null)
  /** Remoto que GitHub dijo que ya no existe (cambiarlo o quitarlo lo olvida) */
  const [goneUrl, setGoneUrl] = useState<string | null>(null)
  const busyRef = useRef(false)
  /** Hay cambios de la app que aún no entraron en un commit */
  const dirtyRef = useRef(false)
  /** Cuándo terminó la última sincronización (ms) */
  const lastAtRef = useRef(0)

  const refresh = useCallback(async () => {
    try {
      setInfo(await api.syncInfo())
    } catch {
      setInfo(null)
    }
  }, [])

  useEffect(() => {
    if (active) void refresh()
    else setInfo(null)
  }, [active, refresh])

  const apply = useCallback((result: SyncResult) => {
    setInfo((i) => (i ? { ...i, status: result.status } : i))
    setLast({ outcome: result.outcome, at: Date.now() })
    setConflicts(result.outcome === 'conflicts' ? result.conflicts : null)
    setError(null)
    setFailure(null)
    setGoneUrl(null)
  }, [])

  const run = useCallback(
    async (op: () => Promise<SyncResult>): Promise<SyncResult | null> => {
      if (busyRef.current) return null
      busyRef.current = true
      setBusy(true)
      try {
        await flush()
        // lo guardado hasta aquí entra en este commit
        dirtyRef.current = false
        const result = await op()
        lastAtRef.current = Date.now()
        apply(result)
        return result
      } catch (e) {
        fail(e)
        if (isCmdError(e, 'sync_remote_gone')) setGoneUrl((await api.syncInfo().catch(() => null))?.status.remote ?? null)
        return null
      } finally {
        busyRef.current = false
        setBusy(false)
      }
    },
    [flush, apply, fail],
  )

  const syncNow = useCallback(() => run(api.syncNow), [run])
  const resolve = useCallback(async (r: Resolution[]) => void (await run(() => api.syncResolve(r))), [run])
  const abort = useCallback(async () => {
    setConflicts(null)
    try {
      setInfo(await api.syncAbort())
    } catch (e) {
      fail(e)
    }
  }, [fail])

  const remote = info?.status.remote ?? null
  const gone = !!goneUrl && goneUrl === remote
  // autosync: al abrir y cada `interval` minutos (no contra un repositorio borrado)
  const enabled = !!info?.status.enabled
  const auto = enabled && !!info?.settings.autosync && !gone
  const minutes = Math.max(1, info?.settings.interval ?? 10)
  const merging = !!info?.status.merging
  useEffect(() => {
    if (!active || !auto || merging) return
    const first = window.setTimeout(() => void syncNow(), 4000)
    const every = window.setInterval(() => void syncNow(), minutes * 60_000)
    return () => {
      window.clearTimeout(first)
      window.clearInterval(every)
    }
  }, [active, auto, minutes, merging, syncNow])

  // Además (como obsidian-git y Joplin): poco después de cada cambio, al
  // volver a la app y al dejarla (en el móvil, cerrar la app no espera al
  // siguiente intervalo para subir lo escrito)
  useEffect(() => {
    if (!active || !auto || merging) return
    let timer = 0
    const later = (ms: number) => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        if (!dirtyRef.current) return
        if (busyRef.current) later(5000)
        else void syncNow()
      }, ms)
    }
    const onChange = () => {
      dirtyRef.current = true
      later(AFTER_CHANGE_MS)
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (dirtyRef.current) void syncNow()
      } else if (Date.now() - lastAtRef.current > ON_RETURN_MS) void syncNow()
    }
    window.addEventListener('onyx-local-change', onChange)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('onyx-local-change', onChange)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [active, auto, merging, syncNow])

  const openConflicts = useCallback(() => {
    if (conflicts) return
    // el backend recuerda la fusión pendiente: se vuelven a pedir los conflictos
    void syncNow()
  }, [conflicts, syncNow])

  const closeConflicts = useCallback(() => setConflicts(null), [])
  // el mismo objeto mientras nada cambie (la barra lateral no se redibuja)
  return useMemo(
    () => ({ info, busy, error: goneUrl && !gone ? null : error, failure: goneUrl && !gone ? null : failure, gone, conflicts, last, refresh, setInfo, syncNow, resolve, abort, openConflicts, closeConflicts }),
    [info, busy, error, failure, gone, goneUrl, conflicts, last, refresh, syncNow, resolve, abort, openConflicts, closeConflicts],
  )
}
