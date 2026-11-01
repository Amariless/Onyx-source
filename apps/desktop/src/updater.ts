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

/** Descarga, instala y reinicia. `onProgress` recibe 0..1 (o null si no se sabe). */
export async function installUpdate(update: Update, onProgress: (p: number | null) => void): Promise<void> {
  let total = 0
  let done = 0
  await update.downloadAndInstall((ev) => {
    if (ev.event === 'Started') total = ev.data.contentLength ?? 0
    if (ev.event === 'Progress') {
      done += ev.data.chunkLength
      onProgress(total ? done / total : null)
    }
  })
  await relaunch()
}

export async function appVersion(): Promise<string> {
  try {
    return await getVersion()
  } catch {
    return '0.0.0'
  }
}

const AUTO_OFF_KEY = 'onyx.updates.auto.off'

/** ¿Se buscan versiones nuevas al abrir Onyx? (sí, salvo que se apague en Acerca de) */
export function autoUpdateCheck(): boolean {
  try {
    return localStorage.getItem(AUTO_OFF_KEY) !== '1'
  } catch {
    return true
  }
}

export function setAutoUpdateCheck(on: boolean) {
  try {
    if (on) localStorage.removeItem(AUTO_OFF_KEY)
    else localStorage.setItem(AUTO_OFF_KEY, '1')
  } catch {
    // sin almacenamiento: dura lo que la sesión
  }
}
