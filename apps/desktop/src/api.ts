import { Channel, convertFileSrc, invoke as rawInvoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { open } from '@tauri-apps/plugin-dialog'
import { openUrl } from '@tauri-apps/plugin-opener'
import {
  resolveFrom,
  type AssetUsage,
  type Backlink,
  type CssSnippet,
  type NoteRecord,
  type ChangedNotes,
  type MentionHit,
  type TagCount,
  type TaskInfo,
  type VaultConfig,
  type DeviceCode,
  type DevicePoll,
  type GhRepo,
  type GhUser,
  type Resolution,
  type GithubAccount,
  type SyncInfo,
  type SyncResult,
  type SyncSettings,
  type ImportReport,
  type PluginInfo,
  type AiEvent,
  type AiMessage,
  type AiSettings,
  type CmdError,
  type IngestResult,
  type MoveOutcome,
  type NoteContent,
  type NoteSummary,
  type RenameResult,
  type SearchHit,
  type Snapshot,
  type VaultInfo,
  type VaultEntry,
  type PageIcon,
  type TrashEntry,
  type LooseTarget,
  type LooseDoc,
  type SystemColors,
  type LooseChanged,
} from '@onyx/format'
import { t, type I18nKey, type Lang } from '@onyx/i18n'

/** Órdenes que cambian el contenido del proyecto (las que la sincronización tiene que subir). */
const WRITES = new Set([
  'cover_save', 'create_file', 'create_note', 'delete_note', 'import_notion', 'ingest_asset', 'ingest_path',
  'link_mention', 'move_page', 'purge_trash', 'relocate_notes', 'rename_asset', 'rename_note', 'restore_snapshot',
  'restore_trash', 'save_icon', 'set_property', 'trash_path', 'write_note', 'write_text', 'write_vault_config',
])

/** Avisa (evento `onyx-local-change`) cuando la app cambió algo del proyecto. */
const invoke: typeof rawInvoke = (cmd, args, options) =>
  rawInvoke(cmd, args, options).then((result) => {
    if (WRITES.has(cmd)) window.dispatchEvent(new Event('onyx-local-change'))
    return result
  }) as never


export type { VaultInfo, VaultEntry, PageIcon, TrashEntry, LooseTarget, LooseDoc, LooseChanged, SystemColors }

/** Lo que se sabe de una página web enlazada (ver `link_preview.rs`). */
export interface LinkPreview {
  title: string | null
  description: string | null
}

/** Una imagen de una galería de portadas (ver `covers.rs`). */
export interface CoverHit {
  thumb: string
  full: string
  title: string
  credit: string
}

/** Última versión publicada (repositorio de builds en GitHub). */
export interface ReleaseInfo {
  version: string
  url: string
  download: string | null
  notes: string
}

/** Raíz del vault activo, para resolver rutas de assets (se actualiza al abrir). */
let vaultRoot = ''

/** Registra la raíz del vault (llamar al abrir/cambiar de vault). */
/** Raíz del vault abierto (para claves por proyecto, p. ej. en localStorage). */
export const currentVaultRoot = () => vaultRoot

export function setVaultRoot(root: string) {
  vaultRoot = root.replaceAll('\\', '/').replace(/\/$/, '')
}

/** Marca del proyecto abierto en las URL: la caché del webview no confunde
 * `foto.png` de un proyecto con la de otro. */
const vaultTag = () => {
  let h = 0
  for (const c of vaultRoot) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0
  return (h >>> 0).toString(36)
}

/**
 * URL visible por el webview para un archivo del vault (ruta relativa al
 * vault). La sirve el protocolo `onyx://` del backend, que solo entrega
 * archivos del proyecto abierto (vault_files.rs).
 */
export function vaultFileUrl(rel: string): string {
  return `${convertFileSrc(rel.replace(/^\/+/, ''), 'onyx')}?p=${vaultTag()}`
}

/**
 * URL de un medio que enlaza un archivo suelto (`rel`, relativo a su carpeta):
 * el backend solo sirve los que la nota enlaza dentro de esa carpeta (loose.rs).
 */
export function looseFileUrl(id: number, rel: string): string {
  return `${convertFileSrc(rel.replace(/^\/+/, ''), 'onyx')}?loose=${id}`
}

/** URL servida por `onyx://` (un archivo del proyecto). */
export const isVaultFileUrl = (url: string) => /^(onyx:|https?:\/\/onyx\.localhost)/i.test(url)

/** Por qué no carga un archivo del proyecto, para decirlo con palabras (no «403»). */
export async function fileProblem(url: string): Promise<'missing' | 'outside' | 'unreadable' | 'looseMissing' | 'looseOutside'> {
  if (!isVaultFileUrl(url)) return 'unreadable'
  const loose = /[?&]loose=/.test(url)
  try {
    const r = await fetch(url, { method: 'HEAD' })
    if (r.status === 404) return loose ? 'looseMissing' : 'missing'
    if (r.status === 403) return loose ? 'looseOutside' : 'outside'
  } catch {
    /* sin respuesta */
  }
  return 'unreadable'
}

/**
 * URL para el `src` de un enlace Markdown escrito en `notePath`: relativo a la
 * nota (estándar, funciona en GitHub/Obsidian) o, si es una ruta antigua desde
 * la raíz (`_onyx/…`), desde la raíz del vault.
 */
export function assetUrl(src: string, notePath: string, files?: ReadonlySet<string>): string {
  if (/^(https?:|data:|blob:|onyx:)/.test(src)) return src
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
  /** Archivos .md pedidos al arrancar o desde otra instancia (ver loose.rs) */
  loosePending: () => invoke<LooseTarget[]>('loose_pending'),
  /** Abre como archivos sueltos los .md soltados en la ventana */
  looseOpenDropped: (paths: string[]) => invoke<LooseTarget[]>('loose_open_dropped', { paths }),
  /** Elige archivos .md con el diálogo del sistema */
  loosePick: () => invoke<LooseTarget[]>('loose_pick'),
  looseReveal: (id: number) => invoke<void>('loose_reveal', { id }),
  looseRead: (id: number) => invoke<LooseDoc>('loose_read', { id }),
  /** Guarda; con `base`, solo si el disco no cambió desde entonces. Devuelve la huella nueva */
  looseWrite: (id: number, body: string, base: string | null) => invoke<string>('loose_write', { id, body, base }),
  looseClose: (id: number) => invoke<void>('loose_close', { id }),
  onLooseOpen: (cb: () => void) => listen('loose-open', () => cb()),
  onLooseChanged: (cb: (e: LooseChanged) => void) => listen<LooseChanged>('loose-changed', (ev) => cb(ev.payload)),
  /** Colores del escritorio; la primera llamada empieza a vigilar sus cambios (evento `system-colors`) */
  systemColors: () => invoke<SystemColors>('system_colors'),
  onSystemColors: (cb: (c: SystemColors) => void) => listen<SystemColors>('system-colors', (ev) => cb(ev.payload)),
  openVault: (root: string) => invoke<VaultInfo>('open_vault', { path: root }),
  /** Proyectos abiertos alguna vez en este equipo (el actual primero) */
  listVaults: () => invoke<VaultEntry[]>('list_vaults'),
  forgetVault: (root: string) => invoke<VaultEntry[]>('forget_vault', { root }),
  /** Guarda el orden de la lista de proyectos */
  reorderVaults: (roots: string[]) => invoke<VaultEntry[]>('reorder_vaults', { roots }),
  /** Abre la carpeta del proyecto en el explorador de archivos */
  openVaultFolder: (root: string) => invoke<void>('open_vault_folder', { root }),
  /** Borra el proyecto del disco (carpeta y caché); no se puede deshacer */
  deleteVault: (root: string) => invoke<VaultEntry[]>('delete_vault', { root }),
  /** Cierra el proyecto abierto (vuelve a la lista de proyectos) */
  closeVault: () => invoke<void>('close_vault'),
  /** Carpeta de los proyectos nuevos; `lang` nombra la de fábrica si aún no existe */
  defaultVaultsDir: (lang: string) => invoke<string>('default_vaults_dir', { lang }),
  /** Idioma de la interfaz, para lo que el backend crea de fábrica */
  setUiLang: (lang: string) => invoke<void>('set_ui_lang', { lang }),
  /** Carpeta donde se crean y clonan los proyectos */
  setVaultsDir: (path: string) => invoke<string>('set_vaults_dir', { path }),
  /** Proyecto nuevo en `parent/name` ('' = la carpeta de proyectos por defecto) */
  createVault: (parent: string, name: string) => invoke<VaultInfo>('create_vault', { parent, name }),
  /** Cambia el nombre de la carpeta del proyecto (lo cierra y lo vuelve a abrir si es el abierto) */
  renameVault: (root: string, name: string) => invoke<VaultInfo>('rename_vault', { root, name }),
  indexStatus: () => invoke<boolean>('index_status'),
  pageIcons: () => invoke<PageIcon[]>('page_icons'),
  listNotes: () => invoke<NoteSummary[]>('list_notes'),
  listFiles: () => invoke<string[]>('list_files'),
  readNote: (path: string) => invoke<NoteContent>('read_note', { path }),
  /** Escribe el cuerpo; `frontmatter: null` conserva las propiedades de disco tal cual. */
  writeNote: (path: string, frontmatter: Record<string, unknown> | null, body: string) =>
    invoke<void>('write_note', { path, frontmatter, body }),
  /** Cambia (o quita) una propiedad sin tocar el resto de la nota. */
  setProperty: (path: string, key: string, value: unknown, remove = false) =>
    invoke<void>('set_property', { path, key, value, remove }),
  /** Escribe un archivo de texto que no es nota (bases `.base`). */
  writeText: (path: string, content: string) => invoke<void>('write_text', { path, content }),
  /** Crea un archivo (`md` o `base`) cuyo nombre es el título. */
  createFile: (title: string, fallback: string, dir: string, ext: 'md' | 'base', content = '') =>
    invoke<string>('create_file', { dir, title, fallback, ext, content }),
  /** Archivos del vault con propiedades, etiquetas y enlaces (para las consultas). */
  noteRecords: () => invoke<NoteRecord[]>('note_records'),
  cssSnippets: () => invoke<CssSnippet[]>('css_snippets'),
  /** Crea una nota (vacía o con `content`) cuyo nombre de archivo es el título. */
  createNote: (title: string, fallback: string, dir = '', content?: string) =>
    invoke<string>('create_note', { dir, title, fallback, content: content ?? null }),

  /** Ingresa un archivo al vault con deduplicación por contenido (bytes en crudo, sin base64). */
  ingestAsset: async (file: File, name = file.name): Promise<IngestResult> =>
    invoke<IngestResult>('ingest_asset', new Uint8Array(await file.arrayBuffer()), {
      headers: { 'x-onyx-name': encodeURIComponent(name) },
    }),

  /** Copia al proyecto un archivo del equipo (arrastrado o pegado como ruta / `file://`). */
  ingestPath: (src: string) => invoke<IngestResult>('ingest_path', { src }),
  /** Abre el explorador del sistema con ese archivo (ruta del proyecto) seleccionado */
  revealPath: (path: string) => invoke<void>('reveal_path', { path }),
  /** Abre un archivo del proyecto con la app del sistema */
  openVaultFile: (path: string) => invoke<void>('open_vault_file', { path }),

  // ── portadas ──
  coverSearch: (source: 'nasa' | 'met' | 'commons', query: string, page = 1) =>
    invoke<CoverHit[]>('cover_search', { source, query, page }),
  /** Descarga una imagen a `_onyx/covers/` y devuelve su ruta */
  coverDownload: (url: string) => invoke<string>('cover_download', { url }),
  coverSave: async (file: Blob, name: string): Promise<string> =>
    invoke<string>('cover_save', new Uint8Array(await file.arrayBuffer()), {
      headers: { 'x-onyx-name': encodeURIComponent(name) },
    }),
  /** La portada dejó de usarse aquí: se borra si ninguna otra página la usa */
  coverRelease: (path: string) => invoke<boolean>('cover_release', { path }),
  latestRelease: () => invoke<ReleaseInfo>('latest_release'),
  /** Android: descarga la última versión (progreso de 0 a 1) para instalarla */
  downloadUpdate: (progress: (p: number) => void) => {
    const onProgress = new Channel<number>()
    onProgress.onmessage = progress
    return invoke<void>('download_update', { onProgress })
  },
  /** Abre la carpeta de los registros (`onyx.log`) */
  openLogs: () => invoke<void>('open_logs'),

  // ── exportar ──
  /** Escribe la exportación: un archivo suelto o, si `out` es `.zip`, todo dentro */
  exportSave: (entries: { path: string; text?: string; source?: string }[], out: string) =>
    invoke<void>('export_save', { entries, out }),
  /** Imprime el HTML a un PDF (solo Linux; en el resto da `unsupported`) */
  exportPdf: (html: string, out: string) => invoke<void>('export_pdf', { html, out }),

  /** Renombra un asset y reescribe todas las referencias del vault. */
  renameAsset: (oldPath: string, newName: string) =>
    invoke<RenameResult>('rename_asset', { oldPath, newName }),

  /** Búsqueda de texto completo (FTS5, por prefijo) con snippets en texto plano. */
  searchNotes: (query: string, limit = 50) => invoke<SearchHit[]>('search_notes', { query, limit }),

  /** Mueve una nota a la papelera del vault (`.trash/`). Devuelve la ruta destino. */
  deleteNote: (path: string, group?: string) => invoke<string>('delete_note', { path, group: group ?? null }),

  /** Cambia el título (= nombre de archivo) y reescribe los enlaces que apuntan a la nota. */
  renameNote: (path: string, newTitle: string) => invoke<MoveOutcome>('rename_note', { path, newTitle }),

  /** Resuelve un `[[wikilink]]` (wiki=true) o destino Markdown escrito en `from`. */
  resolveLink: (from: string, target: string, wiki: boolean) =>
    invoke<string | null>('resolve_link', { from, target, wiki }),

  /** Mueve una página (y su carpeta de subpáginas) dentro de `toDir` ('' = raíz). */
  movePage: (path: string, toDir: string) => invoke<MoveOutcome>('move_page', { path, toDir }),
  /** Varias notas a la vez (de → a), con los enlaces reescritos y sin dejar carpetas vacías */
  relocateNotes: (moves: [string, string][]) => invoke<MoveOutcome>('relocate_notes', { moves }),
  /** Mueve a la papelera cualquier archivo o carpeta. */
  trashPath: (path: string, group?: string) => invoke<string>('trash_path', { path, group: group ?? null }),
  /** Papelera del vault: listar, restaurar (a su ruta original) y borrar para siempre. */
  listTrash: () => invoke<TrashEntry[]>('list_trash'),
  restoreTrash: (names: string[]) => invoke<string[]>('restore_trash', { names }),
  /** `names` vacío = vaciar la papelera */
  purgeTrash: (names: string[]) => invoke<void>('purge_trash', { names }),
  /** Guarda un icono propio en `_onyx/icons/` y devuelve su ruta */
  saveIcon: async (data: Blob, name: string): Promise<string> =>
    invoke<string>('save_icon', new Uint8Array(await data.arrayBuffer()), {
      headers: { 'x-onyx-name': encodeURIComponent(name) },
    }),
  /** Título y descripción de una página web (para los marcadores) */
  linkPreview: (url: string) => invoke<LinkPreview>('link_preview', { url }),

  backlinks: (path: string) => invoke<Backlink[]>('backlinks', { path }),
  unlinkedMentions: (path: string) => invoke<MentionHit[]>('unlinked_mentions', { path }),
  /** Convierte una mención en `[[enlace]]` a `target`. */
  linkMention: (m: MentionHit, target: string) =>
    invoke<void>('link_mention', { src: m.path, start: m.start, end: m.end, target }),
  listTags: () => invoke<TagCount[]>('list_tags'),
  notesWithTag: (tag: string) => invoke<string[]>('notes_with_tag', { tag }),
  listTasks: () => invoke<TaskInfo[]>('list_tasks'),
  assetLibrary: () => invoke<AssetUsage[]>('asset_library'),
  readText: (path: string) => invoke<string>('read_text', { path }),
  parseFrontmatter: (raw: string) => invoke<NoteContent>('parse_frontmatter', { raw }),
  readVaultConfig: () => invoke<VaultConfig>('read_vault_config'),
  writeVaultConfig: (kind: 'onyx' | 'daily_notes' | 'templates' | 'types', patch: Record<string, unknown>) =>
    invoke<void>('write_vault_config', { kind, patch }),

  listSnapshots: (path: string) => invoke<Snapshot[]>('list_snapshots', { path }),
  readSnapshot: (path: string, id: string) => invoke<string>('read_snapshot', { path, id }),
  /** Restaura una versión (la actual también queda guardada en el historial). */
  restoreSnapshot: (path: string, id: string) => invoke<void>('restore_snapshot', { path, id }),

  // ── sync (Git) y GitHub ──
  syncInfo: () => invoke<SyncInfo>('sync_info'),
  /** Convierte el vault en repositorio Git (primer commit). */
  syncInit: () => invoke<SyncInfo>('sync_init'),
  syncSetRemote: (url: string) => invoke<SyncInfo>('sync_set_remote', { url }),
  syncSaveSettings: (settings: SyncSettings) => invoke<SyncInfo>('sync_save_settings', { settings }),
  /** Commit + traer + fusionar + subir. Con conflictos el vault no cambia. */
  syncNow: () => invoke<SyncResult>('sync_now'),
  syncResolve: (resolutions: Resolution[]) => invoke<SyncResult>('sync_resolve', { resolutions }),
  syncAbort: () => invoke<SyncInfo>('sync_abort'),
  githubDeviceStart: () => invoke<DeviceCode>('github_device_start'),
  githubDevicePoll: (deviceCode: string) => invoke<DevicePoll>('github_device_poll', { deviceCode }),
  githubSetToken: (token: string) => invoke<GhUser>('github_set_token', { token }),
  githubLogout: () => invoke<void>('github_logout'),
  /** La cuenta de GitHub del equipo (sin proyecto abierto) */
  githubAccount: () => invoke<GithubAccount>('github_account'),
  /** Deja de sincronizar con el repositorio (las notas y su historial se quedan) */
  syncRemoveRemote: () => invoke<SyncInfo>('sync_remove_remote'),
  githubRepos: () => invoke<GhRepo[]>('github_repos'),
  githubCreateRepo: (name: string, isPrivate: boolean) =>
    invoke<GhRepo>('github_create_repo', { name, private: isPrivate }),
  /** Clona un vault en `parent/<repo>` y lo abre. */
  cloneVault: (url: string, parent: string) => invoke<VaultInfo>('clone_vault', { url, parent }),
  openUrl: (url: string) => openUrl(url),

  // ── asistente de IA ──
  aiSettings: () => invoke<AiSettings>('ai_settings'),
  /** `key`: nueva clave, '' para borrarla, undefined para no tocarla. */
  aiSaveSettings: (settings: AiSettings, key?: string) =>
    invoke<AiSettings>('ai_save_settings', { settings, key: key ?? null }),
  /** Respuesta en streaming: `onEvent` recibe los trozos, el final o el error. */
  aiRun: (id: string, system: string, messages: AiMessage[], onEvent: (e: AiEvent) => void) => {
    const channel = new Channel<AiEvent>()
    channel.onmessage = onEvent
    return invoke<void>('ai_run', { id, system, messages, onEvent: channel })
  },
  aiCancel: (id: string) => invoke<void>('ai_cancel', { id }),

  // ── plugins (`.onyx/plugins/<id>/`) ──
  listPlugins: () => invoke<PluginInfo[]>('list_plugins'),
  pluginSource: (id: string) => invoke<string>('plugin_source', { id }),
  setPluginEnabled: (id: string, enabled: boolean) => invoke<PluginInfo[]>('set_plugin_enabled', { id, enabled }),
  pluginData: (id: string) => invoke<unknown>('plugin_data', { id }),
  savePluginData: (id: string, data: unknown) => invoke<void>('save_plugin_data', { id, data }),

  /** Importa un export de Notion (.zip, .rar o carpeta) en una carpeta nueva del vault. */
  importNotion: (source: string, folder: string) => invoke<ImportReport>('import_notion', { source, folder }),
  chooseArchive: async (): Promise<string | null> => {
    const sel = await open({ multiple: false, filters: [{ name: 'Notion (.zip, .rar)', extensions: ['zip', 'rar'] }] })
    return typeof sel === 'string' ? sel : null
  },

  chooseVaultFolder: async (): Promise<string | null> => {
    const sel = await open({ directory: true, multiple: false })
    return typeof sel === 'string' ? sel : null
  },
  onVaultChanged: (cb: (e: ChangedNotes) => void) => listen<ChangedNotes>('vault-changed', (ev) => cb(ev.payload)),
  onIndexReady: (cb: () => void) => listen('index-ready', () => cb()),

  /** Archivos copiados en el explorador (Linux; ver `clipboard_files`). */
  clipboardFiles: () => invoke<string[]>('clipboard_files'),
  /** Copia texto con el portapapeles del sistema (Linux; si no, falla). */
  copyText: (text: string) => invoke<void>('copy_text', { text }),
  /**
   * Archivos arrastrados desde el explorador (en Linux los recibe el sistema
   * con su ruta, ver `tauri.linux.conf.json`). Posición en píxeles CSS.
   */
  onFileDrop: (cb: (e: FileDrop) => void) => {
    const webview = getCurrentWebview()
    // píxeles físicos por píxel CSS (escala de pantalla y zoom de la página)
    let ratio = window.devicePixelRatio || 1
    return webview.onDragDropEvent((ev) => {
      const p = ev.payload
      if (p.type === 'leave') return cb({ type: 'leave', paths: [], x: 0, y: 0 })
      if (p.type === 'enter') {
        void webview
          .size()
          .then((s) => {
            if (s.width && window.innerWidth) ratio = s.width / window.innerWidth
          })
          .catch(() => {})
      }
      cb({ type: p.type === 'drop' ? 'drop' : 'over', paths: 'paths' in p ? p.paths : [], x: p.position.x / ratio, y: p.position.y / ratio })
    })
  },
}

export interface FileDrop {
  type: 'over' | 'drop' | 'leave'
  paths: string[]
  x: number
  y: number
}

/**
 * Apunta un error de la interfaz en el registro (`onyx.log`). Nunca falla: si
 * no hay backend (navegador, pruebas), no hace nada.
 */
/** Una línea informativa en el registro de Onyx (para diagnosticar). */
export function logInfo(message: string) {
  invoke('client_log', { level: 'info', message }).catch(() => {})
}

export function logError(context: string, err: unknown) {
  const detail = err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err)
  invoke('client_log', { level: 'error', message: `${context}: ${detail}` }).catch(() => {})
}
