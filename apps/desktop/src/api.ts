import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { open } from '@tauri-apps/plugin-dialog'
import type {
  ChangedNotes,
  IngestResult,
  NoteContent,
  NoteSummary,
  RenameResult,
  SearchHit,
} from '@onyx/format'

export interface VaultInfo {
  root: string
}

/** Raíz del vault activo, para resolver rutas de assets (se actualiza al abrir). */
let vaultRoot = ''

/** Convierte una ruta relativa del vault en URL visible por el webview. */
export function assetUrl(relPath: string): string {
  if (/^(https?:|data:|onyx-asset:|asset:|blob:)/.test(relPath)) return relPath
  if (relPath.startsWith('_onyx/')) {
    const abs = `${vaultRoot}/${relPath}`.replaceAll('\\', '/')
    return convertFileSrc(abs)
  }
  return relPath
}

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer()
  let binary = ''
  const chunk = 0x8000
  const bytes = new Uint8Array(buf)
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

/** Puerta única al backend Rust: toda la IPC de la app pasa por aquí. */
export const api = {
  vaultInfo: () => invoke<VaultInfo | null>('vault_info'),
  openVault: (root: string) => invoke<VaultInfo>('open_vault', { path: root }),
  listNotes: () => invoke<NoteSummary[]>('list_notes'),
  readNote: (path: string) => invoke<NoteContent>('read_note', { path }),
  writeNote: (path: string, frontmatter: unknown, body: string) =>
    invoke<void>('write_note', { path, frontmatter, body }),
  createNote: (title: string) => invoke<string>('create_note', { title }),

  /** Ingresa un archivo al vault con deduplicación por contenido. */
  ingestAsset: async (file: File): Promise<IngestResult> =>
    invoke<IngestResult>('ingest_asset', {
      name: file.name,
      b64: await fileToBase64(file),
    }),

  /** Renombra un asset y reescribe todas las referencias del vault. */
  renameAsset: (oldPath: string, newName: string) =>
    invoke<RenameResult>('rename_asset', { oldPath, newName }),

  /** Búsqueda de texto completo (FTS5) con snippets, en el índice del vault. */
  searchNotes: (query: string, limit = 50) =>
    invoke<SearchHit[]>('search_notes', { query, limit }),

  chooseVaultFolder: async (): Promise<string | null> => {
    const sel = await open({ directory: true, multiple: false })
    return typeof sel === 'string' ? sel : null
  },
  onVaultChanged: (cb: (e: ChangedNotes) => void) =>
    listen<ChangedNotes>('vault-changed', (ev) => cb(ev.payload)),
}

/** Registra la raíz del vault (llamar al abrir/cambiar de vault). */
export function setVaultRoot(root: string) {
  vaultRoot = root.replaceAll('\\', '/')
}

