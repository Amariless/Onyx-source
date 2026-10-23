import { getVersion } from '@tauri-apps/api/app'
import { relaunch } from '@tauri-apps/plugin-process'
import { check, type Update } from '@tauri-apps/plugin-updater'

export type { Update }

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
