import { BundleType, getBundleType, getVersion } from '@tauri-apps/api/app'
import { relaunch } from '@tauri-apps/plugin-process'
import { check, type Update } from '@tauri-apps/plugin-updater'

import { api, type ReleaseInfo } from './api'
import { isMobile } from './platform'

/** ¿`a` es una versión más nueva que `b`? (semver sencillo: 0.2.10 > 0.2.9) */
export function newerThan(a: string, b: string): boolean {
  const pa = a.split(/[.-]/).map((x) => parseInt(x, 10) || 0)
  const pb = b.split(/[.-]/).map((x) => parseInt(x, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0)
  }
  return false
}

/** Una versión nueva y cómo se instala en este aparato. */
export interface NewVersion {
  version: string
  notes: string
  /** Escritorio: actualizador firmado */
  update?: Update
  /** Android, o un escritorio que no puede actualizarse solo: la publicada en GitHub */
  release?: ReleaseInfo
}

interface AndroidBridge {
  /** "started" · "permission" (se abrió el ajuste para permitirlo) · "missing" */
  installUpdate?(): string
  canUpdateSilently?(): boolean
  installOnLeave?(on: boolean): void
}
const android = () => (window as { OnyxAndroid?: AndroidBridge }).OnyxAndroid

/** ¿Onyx puede instalarla sin salir de la app? Si no, se abre la página de descarga. */
export const canInstall = (v: NewVersion) => !!v.update || (!!v.release?.download && !!android()?.installUpdate)

/** Lo que va debajo de las novedades en la página de GitHub (descargas, en español o inglés) no pinta nada en el aviso. */
const onlyNews = (notes: string) => notes.split(/\*\*(?:Descargas|Downloads)\*\*/)[0].trim()

/** ¿Instalada con un paquete de la distro (.deb o .rpm)? */
const fromPackage = () => getBundleType().then((t) => t === BundleType.Deb || t === BundleType.Rpm, () => false)

/** Busca una versión más nueva que la instalada. `null` si estás al día. */
export async function findNewVersion(): Promise<NewVersion | null> {
  if (!isMobile()) {
    try {
      const update = await check({ timeout: 15_000 })
      if (!update) return null
      const found = { version: update.version, notes: onlyNews(update.body ?? '') }
      // .deb y .rpm: los cambia el gestor de paquetes, así que solo se avisa y se abre la descarga
      return (await fromPackage()) ? found : { ...found, update }
    } catch {
      // build sin actualizador: al menos se avisa
    }
  }
  const [release, mine] = await Promise.all([api.latestRelease(), appVersion()])
  return release.version && newerThan(release.version, mine) ? { version: release.version, notes: onlyNews(release.notes), release } : null
}

/** Windows solo puede sustituir Onyx con la app cerrada. */
const installsOnClose = () => /Windows/.test(navigator.userAgent)

/** Descargada y lista: se aplica al reiniciar (o, en Windows, al cerrar Onyx). */
let pending: Update | null = null
/** Android: versión ya descargada (si se cancela el instalador, no se baja otra vez) */
let apk = ''

/** Descarga la versión nueva y la deja lista. `onProgress` recibe 0..1 (o null si no se sabe). */
export async function prepareUpdate(v: NewVersion, onProgress: (p: number | null) => void = () => {}): Promise<void> {
  const { update } = v
  if (!update) {
    if (apk !== v.version) await api.downloadUpdate(onProgress)
    apk = v.version
    return
  }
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

/**
 * Aplica la versión ya preparada: reinicia Onyx o, en Android, la instala
 * (Onyx se cierra y vuelve con la nueva). `permission`: antes hay que dejar
 * que Onyx instale apps (se abrió ese ajuste de Android).
 */
export async function applyUpdate(): Promise<'started' | 'permission'> {
  if (apk) {
    const r = android()?.installUpdate?.()
    if (r === 'permission') return 'permission'
    if (r !== 'started') throw new Error('missing')
    return 'started'
  }
  if (pending && installsOnClose()) await pending.install()
  else await relaunch()
  return 'started'
}

/**
 * Android, modo «Instalar solas»: si la versión descargada se instalará sin
 * preguntar, se deja para cuando el usuario salga de Onyx. False si hace
 * falta preguntar (entonces, la ventana de aviso).
 */
export function installWhenLeaving(): boolean {
  const bridge = android()
  if (!apk || !bridge?.canUpdateSilently?.() || !bridge.installOnLeave) return false
  bridge.installOnLeave(true)
  return true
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
    return localStorage.getItem('onyx.updates.auto.off') === '1' ? 'off' : 'auto'
  } catch {
    return 'auto'
  }
}

export function setUpdateMode(mode: UpdateMode) {
  try {
    localStorage.setItem(MODE_KEY, mode)
  } catch {
    // sin almacenamiento: dura lo que la sesión
  }
}
