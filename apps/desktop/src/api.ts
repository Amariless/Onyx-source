import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { open } from '@tauri-apps/plugin-dialog'
import {
  resolveFrom,
  type ChangedNotes,
  type CmdError,
  type IngestResult,
  type MoveOutcome,
  type NoteContent,
  type NoteSummary,
  type RenameResult,
  type SearchHit,
  type Snapshot,
  type VaultInfo,
} from '@onyx/format'
import { t, type I18nKey, type Lang } from '@onyx/i18n'

export type { VaultInfo }

/** Raíz del vault activo, para resolver rutas de assets (se actualiza al abrir). */
let vaultRoot = ''

/** Registra la raíz del vault (llamar al abrir/cambiar de vault). */
export function setVaultRoot(root: string) {
  vaultRoot = root.replaceAll('\\', '/').replace(/\/$/, '')
}

/** URL visible por el webview para un archivo del vault (ruta relativa al vault). */
export function vaultFileUrl(rel: string): string {
  return convertFileSrc(`${vaultRoot}/${rel}`)
}

/**
 * URL para el `src` de un enlace Markdown escrito en `notePath`: relativo a la
 * nota (estándar, funciona en GitHub/Obsidian) o, si es una ruta antigua desde
 * la raíz (`_onyx/…`), desde la raíz del vault.
 */
export function assetUrl(src: string, notePath: string, files?: ReadonlySet<string>): string {
  if (/^(https?:|data:|blob:|asset:)/.test(src)) return src
  const rel = resolveFrom(notePath, src)
  if (rel === null) return src
  if (files && !files.has(rel)) {
    const rooted = resolveFrom('', src)
    if (rooted && files.has(rooted)) return vaultFileUrl(rooted)
  }
  return vaultFileUrl(rel)
}

/** Mensaje traducido para un error de comando. */
export function errorText(lang: Lang, e: unknown): string {
  const err = e as Partial<CmdError> | undefined
  const code = typeof err?.code === 'string' ? err.code : 'io'
  const key = `error.${code}` as I18nKey
  const msg = typeof err?.message === 'string' ? err.message : String(e)
  const out = t(lang, key, { msg })
  return out === key ? t(lang, 'error.generic', { msg }) : out
}

export function isCmdError(e: unknown, code: string): boolean {
  return (e as Partial<CmdError> | undefined)?.code === code
}

/** Puerta única al backend Rust: toda la IPC de la app pasa por aquí. */
export const api = {
  vaultInfo: () => invoke<VaultInfo | null>('vault_info'),
  openVault: (root: string) => invoke<VaultInfo>('open_vault', { path: root }),
  listNotes: () => invoke<NoteSummary[]>('list_notes'),
  listFiles: () => invoke<string[]>('list_files'),
  readNote: (path: string) => invoke<NoteContent>('read_note', { path }),
  writeNote: (path: string, frontmatter: unknown, body: string) =>
    invoke<void>('write_note', { path, frontmatter, body }),
  /** Crea una nota vacía cuyo nombre de archivo es el título. */
  createNote: (title: string, fallback: string, dir = '') =>
    invoke<string>('create_note', { dir, title, fallback }),

  /** Ingresa un archivo al vault con deduplicación por contenido (bytes en crudo, sin base64). */
  ingestAsset: async (file: File, name = file.name): Promise<IngestResult> =>
    invoke<IngestResult>('ingest_asset', new Uint8Array(await file.arrayBuffer()), {
      headers: { 'x-onyx-name': encodeURIComponent(name) },
    }),

  /** Renombra un asset y reescribe todas las referencias del vault. */
  renameAsset: (oldPath: string, newName: string) =>
    invoke<RenameResult>('rename_asset', { oldPath, newName }),

  /** Búsqueda de texto completo (FTS5, por prefijo) con snippets en texto plano. */
  searchNotes: (query: string, limit = 50) => invoke<SearchHit[]>('search_notes', { query, limit }),

  /** Mueve una nota a la papelera del vault (`.trash/`). Devuelve la ruta destino. */
  deleteNote: (path: string) => invoke<string>('delete_note', { path }),

  /** Cambia el título (= nombre de archivo) y reescribe los enlaces que apuntan a la nota. */
  renameNote: (path: string, newTitle: string) => invoke<MoveOutcome>('rename_note', { path, newTitle }),

  /** Resuelve un `[[wikilink]]` (wiki=true) o destino Markdown escrito en `from`. */
  resolveLink: (from: string, target: string, wiki: boolean) =>
    invoke<string | null>('resolve_link', { from, target, wiki }),

  listSnapshots: (path: string) => invoke<Snapshot[]>('list_snapshots', { path }),
  readSnapshot: (path: string, id: string) => invoke<string>('read_snapshot', { path, id }),
  /** Restaura una versión (la actual también queda guardada en el historial). */
  restoreSnapshot: (path: string, id: string) => invoke<void>('restore_snapshot', { path, id }),

  chooseVaultFolder: async (): Promise<string | null> => {
    const sel = await open({ directory: true, multiple: false })
    return typeof sel === 'string' ? sel : null
  },
  onVaultChanged: (cb: (e: ChangedNotes) => void) => listen<ChangedNotes>('vault-changed', (ev) => cb(ev.payload)),
  onIndexReady: (cb: () => void) => listen('index-ready', () => cb()),
}
