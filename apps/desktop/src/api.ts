import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { open } from '@tauri-apps/plugin-dialog'
import type { ChangedNotes, NoteContent, NoteSummary } from '@onyx/format'

export interface VaultInfo {
  root: string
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
  chooseVaultFolder: async (): Promise<string | null> => {
    const sel = await open({ directory: true, multiple: false })
    return typeof sel === 'string' ? sel : null
  },
  onVaultChanged: (cb: (e: ChangedNotes) => void) =>
    listen<ChangedNotes>('vault-changed', (ev) => cb(ev.payload)),
}
