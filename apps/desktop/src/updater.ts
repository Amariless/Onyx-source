import { getVersion } from '@tauri-apps/api/app'
import { relaunch } from '@tauri-apps/plugin-process'
import { check, type Update } from '@tauri-apps/plugin-updater'

import { api, type ReleaseInfo } from './api'

export type { Update }

/** ¿`a` es una versión más nueva que `b`? (semver sencillo: 0.2.10 > 0.2.9) */
export function newerThan(a: string, b: string): boolean {
  const pa = a.split(/[.-]/).map((x) => parseInt(x, 10) || 0)
  const pb = b.split(/[.-]/).map((x) => parseInt(x, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0)
  }
  return false
}

/**
 * Compara la versión instalada con la última publicada en el repositorio de
 * builds de GitHub. Sirve donde no hay actualizador integrado (Android) y de
 * respaldo en el escritorio. `null` si estás al día.
 */
export async function findRelease(): Promise<ReleaseInfo | null> {
  const [latest, mine] = await Promise.all([api.latestRelease(), appVersion()])
  return latest.version && newerThan(latest.version, mine) ? latest : null
}

/**
 * Busca una versión nueva (firmada) en el canal de publicación. `null` si
 * estás al día; lanza si la build no tiene canal (compilaciones locales).
 */
export async function findUpdate(): Promise<Update | null> {
  return check({ timeout: 15_000 })
}

/** Windows solo puede sustituir Onyx con la app cerrada. */
const installsOnClose = () => /Windows/.test(navigator.userAgent)

/** Descargada y lista: se aplica al reiniciar (o, en Windows, al cerrar Onyx). */
let pending: Update | null = null

/** Descarga la versión nueva y la deja lista. `onProgress` recibe 0..1 (o null si no se sabe). */
export async function prepareUpdate(update: Update, onProgress: (p: number | null) => void = () => {}): Promise<void> {
  if (pending === update) return
  let total = 0
  let done = 0
  await update.download((ev) => {
    if (ev.event === 'Started') total = ev.data.contentLength ?? 0
    if (ev.event === 'Progress') {
      done += ev.data.chunkLength
      onProgress(total ? done / total : null)
    }
  })
  // Linux: se cambia ya el archivo; la versión nueva sale la próxima vez que se abra
  if (!installsOnClose()) await update.install()
  pending = update
}

/** Reinicia con la versión ya preparada. */
export async function restartUpdated(): Promise<void> {
  if (pending && installsOnClose()) await pending.install()
  else await relaunch()
}

/** Al cerrar Onyx: instala lo que quedó listo, sin volver a abrir la app. */
export async function installOnClose(): Promise<void> {
  if (pending && installsOnClose()) await pending.install({ restartAfterInstall: false })
}

export async function appVersion(): Promise<string> {
  try {
    return await getVersion()
  } catch {
    return '0.0.0'
  }
}

/** Qué hacer con las versiones nuevas: instalarlas solas, avisar o no buscarlas. */
export type UpdateMode = 'auto' | 'ask' | 'off'

const MODE_KEY = 'onyx.updates.mode'

export function updateMode(): UpdateMode {
  try {
    const mode = localStorage.getItem(MODE_KEY)
    if (mode === 'auto' || mode === 'ask' || mode === 'off') return mode
    // antes solo se podía apagar
    return localStorage.getItem('onyx.updates.auto.off') === '1' ? 'off' : 'ask'
  } catch {
    return 'ask'
  }
}

export function setUpdateMode(mode: UpdateMode) {
  try {
    localStorage.setItem(MODE_KEY, mode)
  } catch {
    // sin almacenamiento: dura lo que la sesión
  }
}
