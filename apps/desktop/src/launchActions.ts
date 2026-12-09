import { fileKind, relativeTo } from '@onyx/format'

/**
 * Lo que se le pide a Onyx desde fuera en Android (MainActivity / Launch.kt):
 * los atajos del icono, el botón de ajustes rápidos y «Compartir con Onyx».
 */
export type LaunchAction =
  | { kind: 'new' | 'today' | 'search' }
  | { kind: 'share'; subject?: string; text?: string; files?: string[] }

/** Recoge (una sola vez) lo pedido al abrir la app o al volver a ella. */
export function takeLaunchAction(): LaunchAction | null {
  const bridge = (window as { OnyxAndroid?: { takeAction?: () => string } }).OnyxAndroid
  const raw = bridge?.takeAction?.()
  if (!raw) return null
  try {
    return JSON.parse(raw) as LaunchAction
  } catch {
    return null
  }
}

const URL_ONLY = /^\s*(https?:\/\/\S+)\s*$/i

/** Título de la página de lo compartido: el asunto, la primera línea o null (sin título). */
export function sharedTitle(a: { subject?: string; text?: string }): string | null {
  const first = (a.subject ?? a.text ?? '').split('\n').find((l) => l.trim())?.trim() ?? ''
  if (!first) return null
  const url = URL_ONLY.exec(first)
  if (url) {
    try {
      return new URL(url[1]).hostname.replace(/^www\./, '')
    } catch {
      return null
    }
  }
  return first.length > 60 ? `${first.slice(0, 60).trimEnd()}…` : first
}

/** Texto compartido como Markdown: una URL sola queda como enlace. */
export function sharedBody(text: string | undefined): string {
  if (!text) return ''
  const url = URL_ONLY.exec(text)
  return url ? `<${url[1]}>` : text.trim()
}

/** Referencia Markdown a un archivo ya copiado al proyecto, desde la página `note`. */
export function sharedFileLine(note: string, asset: { path: string; name: string }): string {
  const rel = relativeTo(note, asset.path).replaceAll('#', '%23')
  const label = asset.name.replace(/[[\]]/g, '')
  return fileKind(asset.path) === 'file' ? `[${label}](<${rel}>)` : `![${label}](<${rel}>)`
}
