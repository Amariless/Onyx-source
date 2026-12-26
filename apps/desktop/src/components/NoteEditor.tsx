import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { EditorEvents } from '@tiptap/core'
import { EditorContent, useEditor, type Editor, type JSONContent } from '@tiptap/react'
import { FileText, ImagePlus, LayoutGrid, Lock, TextQuote, SquareKanban } from 'lucide-react'
import {
  baseName,
  fileKind,
  isKanban,
  noteName,
  openMarkdown,
  relativeTo,
  resolveFrom,
  resolveWiki,
  parseMarkdown,
  saveMarkdown,
  serializeMarkdown,
  type IngestResult,
  type MarkdownSource,
  type OnyxDoc,
  type PropType,
} from '@onyx/format'
import { t, type I18nKey, type Lang } from '@onyx/i18n'
import { api, currentVaultRoot, errorText, isCmdError } from '../api'
import { EditorEnvContext, type EditorEnv } from '../editorEnv'
import { editorExtensions } from '../editorExtensions'
import { useQuickClose, useStableEditorProps } from '../editorHooks'
import { RELIGHT } from '../extensions'
import { looksLikeMarkdown } from '../fuzzy'
import { linkSource } from '../linkSuggest'
import { filterSlash, SlashMenuView, slashEntries, type SlashEntry } from '../slashMenu'
import { clickBelowEnd, editorActions, pendingFind, pendingFocus, textStats } from '../editorActions'
import { foldedIndexes, foldKey, setFoldedIndexes } from '../fold'
import { codeEditingLabels, unfence } from '../codeEditing'
import type { CalloutType } from '../callouts'
import type { AiBridge } from '../ai'
import type { QueryActions } from '../queryData'
import { PageGlyph, type PageIconData } from '../icons'
import { BlockHandle } from './BlockHandle'
import { IconPicker } from './IconPicker'
import { TitleField } from './TitleField'
import { FormatMenu } from './FormatMenu'
import { KanbanView } from './KanbanView'
import { LinkHoverPreview } from './LinkPreview'
import { PageOutline } from './PageOutline'
import { CommentRail } from './CommentRail'
import { FILE_DRAG_TYPE } from './FilesPanel'
import { PasteLinkMenu, type PastedLink } from './PasteLinkMenu'
import { FindBar } from './FindBar'
import { MobileEditBar } from './MobileEditBar'
import { usableArea, isMobile } from '../platform'
import { TableControls } from './TableControls'
import { findAnchor } from '../blockLinks'
import { deleteBlocks, type BlockRef } from '../blocks'
import { HIDDEN_PROPS, PropertiesPanel } from './PropertiesPanel'
import { COVER_KEY, COVER_Y_KEY, CoverPicker, PageCover, coverPath } from './PageCover'

/** Alto del menú «/» cuando cabe entero */
const SLASH_H = 340

/**
 * Dónde va el menú «/» del «/» en `from` (relativo al editor): hacia abajo
 * si cabe; si no, hacia el lado con más sitio (en el móvil, el teclado y la
 * barra de edición se comen la mitad de abajo).
 */
function slashPlace(editor: Editor, from: number) {
  const coords = editor.view.coordsAtPos(from)
  const wrap = editor.view.dom.closest('.editor-wrap')
  const rect = wrap?.getBoundingClientRect()
  const area = usableArea(editor.view.dom)
  const below = area.bottom - coords.bottom - 6
  const above = coords.top - 6 - area.top
  const up = below < SLASH_H && above > below && !!rect
  return {
    x: rect ? coords.left - rect.left : coords.left,
    y: coords.bottom - (rect?.top ?? 0) + 6,
    upTo: up && rect ? coords.top - rect.top - 6 : undefined,
    maxHeight: Math.max(120, Math.min(SLASH_H, up ? above : below)),
  }
}

/** Documento ProseMirror (inmutable). */
type PMNode = Editor['state']['doc']

export type EditorStatus = 'loading' | 'dirty' | 'saving' | 'saved' | 'reloaded'

const AUTOSAVE_MS = 700

interface Props {
  path: string
  lang: Lang
  /** Se incrementa cuando esta nota cambió en disco (otra app, renombrados…). */
  reloadSeq: number
  onStatus: (s: EditorStatus) => void
  /** Archivos del vault, para resolver enlaces y adjuntos. */
  files: string[]
  /** Registra el "guardar ya" usado antes de cambiar de nota, renombrar o cerrar. */
  registerFlush?: (fn: () => Promise<void>) => void
  /** Cambia el título (= nombre de archivo). Devuelve false si no se pudo. */
  onRenameTitle: (title: string) => Promise<boolean>
  onOpenLink: (target: string, newTab?: boolean) => void
  /** Tras renombrar un adjunto: notas cuyas referencias se reescribieron. */
  onAssetRenamed: (updated: string[]) => void
  onOpenNote: (path: string) => void
  onOpenTag: (tag: string) => void
  /** Registra la inserción de plantillas en la nota abierta. */
  registerInsert?: (fn: InsertTemplate) => void
  /** La nota se guardó en disco (las consultas vuelven a calcularse). */
  onSaved: () => void
  /** Datos y acciones para las consultas incrustadas */
  query: QueryActions
  /** Cambia el tipo declarado de una propiedad (`types.json`) */
  onSetPropertyType: (key: string, type: PropType) => void
  /** Tipos de callout propios */
  callouts: readonly CalloutType[]
  /** Registra el puente con el asistente de IA */
  registerAi?: (bridge: AiBridge) => void
  /** Iconos de las páginas (el de esta y los de sus enlaces) */
  icons: ReadonlyMap<string, PageIconData>
  /** Cambió el icono de esta página (la app actualiza el árbol al momento) */
  onIconChange: (icon: PageIconData | null) => void
  /** Crea una subpágina de esta (`/página`) y devuelve su ruta */
  onCreateSubpage: () => Promise<string | null>
  /** Recién creada: el cursor empieza en el título */
  focusTitle?: boolean
  /** Sitio de la nota (`^id` o título) al que llevar la vista, al abrirla desde un enlace */
  anchor?: { sub: string; seq: number } | null
  /** Sube una imagen como icono propio (devuelve su ruta) */
  onUploadIcon: (file: File) => Promise<string | null>
  /** No se pudo guardar (`null`: ya se pudo). Se reintenta solo mientras tanto. */
  onSaveError?: (e: unknown | null) => void
  /**
   * La nota cambió en disco mientras había cambios sin guardar aquí: se
   * guardó lo del editor (lo de disco quedó en el historial).
   */
  onKeptOverExternal?: () => void
}

/** Inserta Markdown en el cursor y añade las propiedades que falten. */
export type InsertTemplate = (body: string, frontmatter: Record<string, unknown>) => void

/** Marca de `tp.file.cursor()` dentro del Markdown insertado (uso privado de Unicode). */
export const CURSOR_MARK = '\uE002'

const readNoteBody = (path: string) => api.readNote(path).then((n) => n.body)

/** Una URL web sola (lo que se pega para enlazar, marcar o incrustar). */
const WEB_URL = /^https?:\/\/[^\s<>"]+$/i

/** Títulos plegados de cada nota (estado de la vista, en este equipo). */
const foldKeyOf = (path: string) => `onyx.fold:${currentVaultRoot()}:${path}`
function loadFolds(path: string): number[] {
  try {
    const raw = localStorage.getItem(foldKeyOf(path))
    return raw ? (JSON.parse(raw) as number[]) : []
  } catch {
    return []
  }
}
function saveFolds(path: string, folds: number[]) {
  try {
    if (folds.length) localStorage.setItem(foldKeyOf(path), JSON.stringify(folds))
    else localStorage.removeItem(foldKeyOf(path))
  } catch {
    // sin almacenamiento: el plegado dura lo que la sesión
  }
}

/** Nombres genéricos del portapapeles ("image.png") → nombre con fecha. */
function pastedName(file: File, prefix: string): string {
  const generic = !file.name || /^(image|blob|pasted|screenshot)(\.\w+)?$/i.test(file.name)
  if (!generic) return file.name
  const ext = file.name.includes('.') ? file.name.split('.').pop() : (file.type.split('/')[1] ?? 'png')
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}.${pad(d.getSeconds())}`
  return `${prefix} ${stamp}.${ext}`
}

/**
 * Rutas de archivos locales en un texto pegado o soltado: líneas `file://…`
 * o rutas absolutas (`/home/…`, `C:\…`). Si alguna línea no lo es, nada.
 */
export function localPaths(text: string): string[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
  if (lines.length === 0 || lines.length > 20) return []
  const ok = lines.every((l) => /^file:\/\//i.test(l) || /^\/[^\s/][^\n]*\.[A-Za-z0-9]{1,8}$/.test(l) || /^[A-Za-z]:\\[^\n]*\.[A-Za-z0-9]{1,8}$/.test(l))
  return ok ? lines : []
}

/**
 * Editor WYSIWYG de la nota: el Markdown es un detalle de almacenamiento.
 * El usuario nunca ve `#` ni `**`; esos "metadatos" solo afectan al render.
 * Al guardar se aplica diff mínimo: solo cambian en disco los bloques editados.
 */
/** Último salto a un sitio de la página ya hecho (vale para toda la app) */
const usedAnchor = { seq: 0 }

export function NoteEditor(props: Props) {
  const { path, lang, reloadSeq, onStatus, files, registerFlush, onRenameTitle, onOpenLink, onAssetRenamed } = props
  const { onOpenNote, onOpenTag, registerInsert, onSaved, query, onSetPropertyType, callouts, registerAi } = props
  const { icons, onIconChange, onCreateSubpage, focusTitle, onUploadIcon, anchor, onSaveError } = props
  const saveErrorRef = useRef(onSaveError)
  saveErrorRef.current = onSaveError
  const openLinkRef = useRef(onOpenLink)
  openLinkRef.current = onOpenLink
  const [ready, setReady] = useState(false)
  /** No se pudo leer la nota: lo muestra la vista de error (y nada se escribe) */
  const [loadFailure, setLoadFailure] = useState<Error | null>(null)
  const tr = useCallback((key: I18nKey, vars?: Record<string, string | number>) => t(lang, key, vars), [lang])

  /** Estado de guardado: lo leído/escrito en disco y lo pendiente. */
  const disk = useRef<{ frontmatter: unknown; md: string; source: MarkdownSource | null }>({
    frontmatter: {},
    md: '',
    source: null,
  })
  const suppressUpdate = useRef(false)
  const saveTimer = useRef<number | undefined>(undefined)
  const dirty = useRef(false)
  /** Último documento ProseMirror (inmutable): permite guardar aunque el editor ya no exista. */
  const latestDoc = useRef<PMNode | null>(null)
  const saving = useRef<Promise<void>>(Promise.resolve())
  /** Último fallo al guardar (y cuántos seguidos: el reintento espera más cada vez) */
  const saveFailure = useRef<{ error: unknown; count: number } | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  /** Las propiedades cambiaron (panel, plantilla insertada) aunque el cuerpo no. */
  const fmDirty = useRef(false)
  /** Propiedades en pantalla (copia de `disk.current.frontmatter`). */
  const [frontmatter, setFrontmatter] = useState<Record<string, unknown>>({})
  /** Tablero Kanban (`kanban-plugin`): se ve como tablero salvo que se pida el Markdown. */
  const [kanbanBody, setKanbanBody] = useState<string | null>(null)
  const [asMarkdown, setAsMarkdown] = useState(false)
  const [addingProp, setAddingProp] = useState(false)
  const [iconAnchor, setIconAnchor] = useState<DOMRect | null>(null)
  /** Selector de portada abierto (junto a este rectángulo) */
  const [coverAnchor, setCoverAnchor] = useState<DOMRect | null>(null)
  const headerRef = useRef<HTMLDivElement>(null)

  /** Una página «Sin título» (o «Sin título 2»…) se ve con el título vacío, como en Notion. */
  const untitled = t(lang, 'note.untitled')
  const shownTitle = useCallback(
    (p: string) => {
      const name = noteName(p)
      return name === untitled || (name.startsWith(`${untitled} `) && /^\d+$/.test(name.slice(untitled.length + 1))) ? '' : name
    },
    [untitled],
  )
  const [titleInput, setTitleInput] = useState(() => shownTitle(path))
  useEffect(() => setTitleInput(shownTitle(path)), [path, shownTitle])
  const titleRef = useRef<HTMLTextAreaElement>(null)

  // ── Slash menu ────────────────────────────────────────────────────────
  interface SlashState {
    from: number
    to: number
    query: string
    sel: number
    x: number
    y: number
    /** Hacia arriba: dónde queda el borde de abajo del menú (relativo al editor) */
    upTo?: number
    /** Alto que cabe sin quedar bajo el teclado o la barra de arriba */
    maxHeight?: number
  }
  const slashRef = useRef<SlashState | null>(null)
  const [slash, setSlash] = useState<SlashState | null>(null)
  /** Posición de un "/" cuyo menú se cerró (Esc, clic fuera): no se vuelve a abrir */
  const slashDismissed = useRef<number | null>(null)
  const slashEntriesMemo = useCallback(() => slashEntries(lang, callouts), [lang, callouts])
  // el teclado del editor se configura una vez: lee siempre la lista actual
  const slashListRef = useRef(slashEntriesMemo)
  slashListRef.current = slashEntriesMemo
  const setSlashState = useCallback((s: SlashState | null) => {
    slashRef.current = s
    setSlash(s)
  }, [])

  // entrada de archivos (slash "Imagen"/"Adjuntar")
  const fileInputRef = useRef<HTMLInputElement>(null)
  const fileKindRef = useRef<'image' | 'file'>('file')
  const pendingRangeRef = useRef<{ from: number; to: number } | null>(null)

  // renombrado en contexto (F2)
  const [renameTarget, setRenameTarget] = useState<{ rel: string; value: string } | null>(null)
  const [renameMsg, setRenameMsg] = useState<string | null>(null)
  const [titleError, setTitleError] = useState<string | null>(null)

  const editorRef = useRef<Editor | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  /** Bloque al que se va a comentar (lo abre el margen de comentarios) */
  const [composeAt, setComposeAt] = useState<number | null>(null)
  const composeDone = useCallback(() => setComposeAt(null), [])
  /** Barra de buscar en la nota (Ctrl+F; Ctrl+H con reemplazar) */
  /** La carga falló: solo lectura pase lo que pase (ni bloquear/desbloquear la reactiva) */
  const unsafeLoad = useRef(false)
  const [find, setFindBar] = useState<{ replace: boolean; initial: string; seq: number } | null>(null)
  const closeFindBar = useCallback(() => setFindBar(null), [])

  /** URL recién pegada en una línea vacía: menú enlace / marcador / incrustar */
  const [pastedLink, setPastedLink] = useState<PastedLink | null>(null)
  const closePastedLink = useCallback(() => setPastedLink(null), [])

  // ── guardado ───────────────────────────────────────────────────────────

  /** Llegó un cambio de disco con lo de aquí sin guardar (se avisa al guardar) */
  const changedOnDisk = useRef(false)
  const keptRef = useRef(props.onKeptOverExternal)
  keptRef.current = props.onKeptOverExternal
  /** Vuelve a leer la nota de disco (se rellena más abajo) */
  const reloadNow = useRef<() => void>(() => {})

  /** Escribe el documento si difiere de lo que hay en disco. */
  const writeDoc = useCallback(
    async (doc: PMNode) => {
      const json = doc.toJSON() as OnyxDoc
      const saved = disk.current.source ? saveMarkdown(json, disk.current.source) : null
      const md = saved ? saved.md : serializeMarkdown(json)
      if (md === disk.current.md && !fmDirty.current) {
        dirty.current = false
        onStatus('saved')
        // sin nada propio que guardar, lo que cambió en disco se carga
        if (changedOnDisk.current) {
          changedOnDisk.current = false
          reloadNow.current()
        }
        return
      }
      onStatus('saving')
      // las propiedades solo viajan si se tocaron: si no, el disco manda
      const fm = fmDirty.current ? (disk.current.frontmatter as Record<string, unknown>) : null
      fmDirty.current = false
      const external = changedOnDisk.current
      try {
        await api.writeNote(path, fm, md)
        if (external) {
          changedOnDisk.current = false
          keptRef.current?.()
        }
      } catch (e) {
        // en el reintento las propiedades tienen que volver a viajar
        if (fm) fmDirty.current = true
        throw e
      }
      // la próxima comparación se hace contra lo recién escrito
      disk.current.md = md
      disk.current.source = saved ? saved.source : openMarkdown(md).source
      if (latestDoc.current === doc) {
        dirty.current = false
        onStatus('saved')
      }
      onSaved()
    },
    [path, onStatus, onSaved],
  )

  const runSave = useCallback(() => {
    window.clearTimeout(saveTimer.current)
    saveTimer.current = undefined
    const doc = latestDoc.current
    if (!doc || !dirty.current) return saving.current
    saving.current = saving.current
      .then(() => writeDoc(doc))
      .then(() => {
        if (!saveFailure.current) return
        saveFailure.current = null
        saveErrorRef.current?.(null)
      })
      .catch((e) => {
        console.error('onyx: error guardando', e)
        dirty.current = true
        onStatus('dirty')
        const count = (saveFailure.current?.count ?? 0) + 1
        // un archivo de solo lectura no se arregla esperando: se avisa una vez
        // y se vuelve a probar con la siguiente edición (por si le quitaron la marca)
        const readOnly = isCmdError(e, 'read_only')
        const warned = readOnly && isCmdError(saveFailure.current?.error, 'read_only')
        saveFailure.current = { error: e, count }
        if (!warned) saveErrorRef.current?.(e)
        // se reintenta solo (2 s, 4 s, 8 s… hasta 30 s); tras salir de la
        // nota no (podría recrear un archivo ya renombrado): avisa la app
        if (mounted.current && !readOnly) {
          window.clearTimeout(saveTimer.current)
          saveTimer.current = window.setTimeout(() => void runSaveRef.current(), Math.min(30000, 1000 * 2 ** count))
        }
      })
    return saving.current
  }, [writeDoc, onStatus])
  const runSaveRef = useRef(runSave)
  runSaveRef.current = runSave

  /**
   * Guardado inmediato y espera a que termine (cambiar de nota, renombrar,
   * cerrar…). Si no se pudo guardar, lo dice (cerrar la app no sigue).
   */
  const flushNow = useCallback(async () => {
    await runSave()
    if (dirty.current && saveFailure.current) throw saveFailure.current.error
  }, [runSave])

  useEffect(() => {
    registerFlush?.(flushNow)
  }, [registerFlush, flushNow])

  // al desmontar (cambio de nota): nunca se pierde lo pendiente
  useEffect(() => () => void runSave(), [runSave])

  const scheduleSave = useCallback(() => {
    dirty.current = true
    onStatus('dirty')
    window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => void runSave(), AUTOSAVE_MS)
  }, [onStatus, runSave])

  // ── adjuntos ──────────────────────────────────────────────────────────

  /** Inserta la referencia a un adjunto ya guardado en el proyecto. */
  const insertIngested = useCallback(
    (editor: Editor, res: IngestResult, at?: { from: number; to: number }) => {
      // un `#` del nombre iría como fragmento: se escapa
      const rel = relativeTo(path, res.asset.path).replaceAll('#', '%23')
      const kind = fileKind(res.asset.path)
      let chain = editor.chain().focus()
      if (at) chain = chain.deleteRange({ from: at.from, to: at.to })
      if (kind === 'file') {
        chain.insertContent({ type: 'text', text: res.asset.name, marks: [{ type: 'link', attrs: { href: rel } }] }).run()
      } else {
        chain.insertContent({ type: 'image', attrs: { src: rel, alt: res.asset.name, title: null } }).run()
      }
    },
    [path],
  )

  /**
   * Archivos del equipo por su ruta (arrastrados desde el explorador llegan
   * como `file://…`; pegados, como ruta): se copian al proyecto. Devuelve
   * false si ninguno era un archivo.
   */
  const insertPaths = useCallback(
    async (editor: Editor, paths: string[], at?: { from: number; to: number }) => {
      let any = false
      for (const p of paths) {
        try {
          const res = await api.ingestPath(p)
          insertIngested(editor, res, any ? undefined : at)
          any = true
        } catch (e) {
          console.warn('onyx: no se pudo adjuntar', p, e)
        }
      }
      if (any) onAssetRenamed([])
      return any
    },
    [insertIngested, onAssetRenamed],
  )

  /** Ingresa un archivo al vault e inserta su referencia (Markdown estándar, ruta relativa). */
  const insertAssetFile = useCallback(
    async (editor: Editor, file: File, at?: { from: number; to: number }) => {
      try {
        const res = await api.ingestAsset(file, pastedName(file, tr('asset.pasted')))
        insertIngested(editor, res, at)
        onAssetRenamed([])
      } catch (e) {
        console.error('onyx: error al ingresar adjunto', e)
      }
    },
    [tr, insertIngested, onAssetRenamed],
  )

  /** `/página`: crea la subpágina, deja su enlace aquí y la abre (como Notion). */
  const insertSubpage = useCallback(
    async (editor: Editor, range: { from: number; to: number }) => {
      const created = await onCreateSubpage()
      if (!created) return
      const name = noteName(created)
      // con otra nota del mismo nombre, el enlace lleva la ruta
      const same = files.filter((f) => /\.md$/i.test(f) && noteName(f).toLowerCase() === name.toLowerCase()).length
      const target = same > 0 ? created.replace(/\.md$/i, '') : name
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertContent([{ type: 'wikilink', attrs: { target, alias: null } }, { type: 'text', text: ' ' }])
        .run()
      onOpenNote(created)
    },
    [onCreateSubpage, files, onOpenNote],
  )

  const applySlashEntry = useCallback(
    (editor: Editor, state: SlashState, entry: SlashEntry) => {
      const result = entry.apply(editor, state.from, state.to)
      setSlashState(null)
      if (result === 'pick:image' || result === 'pick:file') {
        fileKindRef.current = result === 'pick:image' ? 'image' : 'file'
        pendingRangeRef.current = { from: state.from, to: state.to }
        fileInputRef.current?.click()
      }
      if (result === 'subpage') void insertSubpage(editor, { from: state.from, to: state.to })
    },
    [setSlashState, insertSubpage],
  )

  /** F2 sobre imagen/adjunto: abre el diálogo de renombrado en contexto. */
  const startRename = useCallback(
    (editor: Editor) => {
      const { state } = editor.view
      const { $from, empty } = state.selection
      let node = empty ? null : state.doc.nodeAt($from.pos)
      if (!node && $from.nodeBefore) node = $from.nodeBefore
      if (!node) return false
      let rel: string | null = null
      if (node.type.name === 'image') rel = resolveFrom(path, String(node.attrs.src ?? ''))
      if (node.type.name === 'embed') rel = String(node.attrs.path ?? '')
      if (node.type.name === 'wikiEmbed') rel = resolveWiki(path, String(node.attrs.target ?? ''), files)
      if (!rel || !rel.startsWith('_onyx/assets/')) return false
      if (!files.includes(rel)) {
        const rooted = resolveFrom('', String(node.attrs.src ?? ''))
        if (rooted && files.includes(rooted)) rel = rooted
      }
      setRenameMsg(null)
      setRenameTarget({ rel, value: baseName(rel).replace(/\.[^.]+$/, '') })
      return true
    },
    [path, files],
  )

  const extensions = useMemo(() => editorExtensions(lang), [lang])
  const editorProps = useStableEditorProps({
    attributes: { class: 'onyx-page', spellcheck: 'true' },
    handleKeyDown: (_view, event) => {
      const ed = editorRef.current
      if (!ed) return false
      const s = slashRef.current
      if (s) {
        const filtered = filterSlash(slashListRef.current(), s.query)
        if (event.key === 'ArrowDown' && filtered.length > 0) {
          setSlashState({ ...s, sel: (s.sel + 1) % filtered.length })
          return true
        }
        if (event.key === 'ArrowUp' && filtered.length > 0) {
          setSlashState({ ...s, sel: (s.sel - 1 + filtered.length) % filtered.length })
          return true
        }
        if (event.key === 'Enter') {
          const entry = filtered[s.sel]
          if (entry) {
            applySlashEntry(ed, s, entry)
            return true
          }
        }
        if (event.key === 'Escape') {
          slashDismissed.current = s.from
          setSlashState(null)
          return true
        }
      }
      if (event.key === 'F2') return startRename(ed)
      return false
    },
    // un clic en un enlace lo abre (como en Notion): la web en el navegador,
    // un archivo del proyecto con su programa, una nota en Onyx
    handleClick: (view, _pos, event) => {
      const a = (event.target as HTMLElement).closest?.('a[href]') as HTMLAnchorElement | null
      if (!a || !view.dom.contains(a) || event.button !== 0 || !view.state.selection.empty) return false
      const href = a.getAttribute('href') ?? ''
      if (/^(https?:|mailto:)/i.test(href)) {
        void api.openUrl(href).catch(() => {})
        return true
      }
      if (!href || href.startsWith('#') || /^[a-z][\w+.-]*:/i.test(href)) return false
      let decoded = href
      try {
        decoded = decodeURI(href)
      } catch {
        // un % suelto: tal cual
      }
      const rel = resolveFrom(path, decoded.split('#')[0])
      if (!rel) return false
      openLinkRef.current(rel, event.ctrlKey || event.metaKey)
      return true
    },
    handlePaste: (view, event) => {
      const data = event.clipboardData
      const ed = editorRef.current
      if (!data || !ed) return false
      if (data.files.length > 0) {
        for (const file of Array.from(data.files)) void insertAssetFile(ed, file)
        return true
      }
      const text = data.getData('text/plain')
      // dentro de una caja de código se pega el texto tal cual (sin las ``` de
      // un bloque copiado entero)
      if (view.state.selection.$from.parent.type.spec.code) {
        if (!text) return false
        view.dispatch(view.state.tr.insertText(unfence(text.replace(/\r\n?/g, '\n'))).scrollIntoView())
        return true
      }
      // archivos copiados en el explorador: WebKitGTK anuncia `text/uri-list`
      // pero no deja leerlo; las rutas se piden al sistema
      if (!text && data.types.includes('text/uri-list') && !data.getData('text/uri-list')) {
        const at = { from: view.state.selection.from, to: view.state.selection.to }
        void api
          .clipboardFiles()
          .then((uris) => (uris.length ? insertPaths(ed, uris, at) : false))
          .catch(() => false)
        return true
      }
      // una ruta de archivo del equipo (copiada en el explorador): el archivo
      const paths = localPaths(data.getData('text/uri-list') || text)
      if (paths.length && !view.state.selection.$from.parent.type.spec.code) {
        const at = { from: view.state.selection.from, to: view.state.selection.to }
        void insertPaths(ed, paths, at).then((ok) => {
          if (!ok) ed.chain().focus().insertContent(text).run()
        })
        return true
      }
      const url = text.trim()
      if (WEB_URL.test(url) && !view.state.selection.$from.parent.type.spec.code) {
        const { selection } = view.state
        // con texto seleccionado: ese texto pasa a ser el enlace
        if (!selection.empty) {
          ed.chain().focus().extendMarkRange('link').setLink({ href: url }).run()
          return true
        }
        const $from = selection.$from
        const emptyLine = $from.parent.type.name === 'paragraph' && $from.parent.content.size === 0 && $from.depth >= 1
        const pos = emptyLine ? $from.before() : -1
        ed.chain().focus().insertContent({ type: 'text', text: url, marks: [{ type: 'link', attrs: { href: url } }] }).run()
        if (emptyLine) {
          const coords = view.coordsAtPos(view.state.selection.from)
          setPastedLink({ url, pos, x: coords.left, y: coords.bottom + 6 })
        }
        return true
      }
      // Markdown pegado (de Obsidian, VS Code, un .md…) → bloques con formato real
      const fromCode = data.types.includes('vscode-editor-data') || !data.types.includes('text/html')
      if (text && fromCode && looksLikeMarkdown(text) && !view.state.selection.$from.parent.type.spec.code) {
        ed.chain().focus().insertContent(parseMarkdown(text).content).run()
        return true
      }
      return false
    },
    // copiar desde Onyx deja Markdown en el portapapeles: pegar en Obsidian/GitHub funciona
    clipboardTextSerializer: (slice) => {
      // un trozo de una sola caja de código: su texto, sin ```lenguaje alrededor
      const only = slice.content.childCount === 1 ? slice.content.firstChild : null
      if (only?.type.spec.code && (slice.openStart > 0 || slice.openEnd > 0)) return only.textContent
      return serializeMarkdown({ type: 'doc', content: slice.content.toJSON() ?? [] } as OnyxDoc).replace(/\n$/, '')
    },
    handleDrop: (view, event) => {
      const dropped = event.dataTransfer?.files
      const ed = editorRef.current
      if (!ed) return false
      const coords = view.posAtCoords({ left: event.clientX, top: event.clientY })
      // un archivo arrastrado desde el panel «Archivos» (ya está en el proyecto)
      const fromPanel = event.dataTransfer?.getData(FILE_DRAG_TYPE)
      if (fromPanel) {
        event.preventDefault()
        editorActions.insertFile(fromPanel, coords?.pos)
        return true
      }
      if (!dropped || dropped.length === 0) {
        // del explorador de archivos llega la ruta (`file://…`), no el archivo
        const paths = localPaths(event.dataTransfer?.getData('text/uri-list') ?? '')
        if (paths.length === 0) return false
        event.preventDefault()
        void insertPaths(ed, paths, coords ? { from: coords.pos, to: coords.pos } : undefined)
        return true
      }
      for (const file of Array.from(dropped)) {
        void insertAssetFile(ed, file, coords ? { from: coords.pos, to: coords.pos } : undefined)
      }
      return true
    },
  })
  const editor = useEditor({ extensions, editorProps })
  useQuickClose(editor)

  // Ctrl+Z con el foco fuera del texto (tras pulsar un botón de una imagen,
  // por ejemplo) también deshace en la nota
  useEffect(() => {
    if (!editor) return
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== 'z' || e.defaultPrevented) return
      const t = document.activeElement as HTMLElement | null
      if (t && t !== document.body && !wrapRef.current?.contains(t)) return
      if (t?.closest('input, textarea, select, [contenteditable="true"]')) return
      e.preventDefault()
      if (e.shiftKey) editor.commands.redo()
      else editor.commands.undo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editor])


  useEffect(() => {
    editorRef.current = editor
  }, [editor])

  // Archivos soltados desde el explorador: se atienden antes que el editor
  // (en captura). WebKitGTK no siempre los entrega igual: como archivos, como
  // `text/uri-list` o como texto con la ruta; y si no se sabe dónde caen,
  // van al final. Así nunca se queda la ruta escrita como texto.
  useEffect(() => {
    const wrap = wrapRef.current
    if (!wrap || !editor) return
    const external = (dt: DataTransfer | null) =>
      !!dt && !(editor.view as unknown as { dragging: unknown }).dragging && (dt.types.includes('Files') || dt.types.includes('text/uri-list'))
    const over = (e: DragEvent) => {
      if (!external(e.dataTransfer)) return
      e.preventDefault()
      e.dataTransfer!.dropEffect = 'copy'
    }
    const drop = (e: DragEvent) => {
      const dt = e.dataTransfer
      if (!dt || (editor.view as unknown as { dragging: unknown }).dragging) return
      const files = Array.from(dt.files)
      const paths = files.length ? [] : localPaths(dt.getData('text/uri-list') || dt.getData('text/plain'))
      if (files.length === 0 && paths.length === 0) return
      e.preventDefault()
      e.stopPropagation()
      const hit = editor.view.posAtCoords({ left: e.clientX, top: e.clientY })
      const pos = hit?.pos ?? editor.state.doc.content.size
      const at = { from: pos, to: pos }
      if (files.length) for (const file of files) void insertAssetFile(editor, file, at)
      else void insertPaths(editor, paths, at)
    }
    wrap.addEventListener('dragover', over, true)
    wrap.addEventListener('drop', drop, true)
    // en Linux el sistema se queda el arrastre de archivos y nos da sus rutas
    let alive = true
    let unlisten: (() => void) | null = null
    api
      .onFileDrop((e) => {
        // con un archivo suelto encima, lo soltado no es para esta página
        if (document.querySelector('.loose-view')) return
        const r = wrap.getBoundingClientRect()
        const inside = e.x >= r.left && e.x <= r.right && e.y >= r.top && e.y <= r.bottom
        wrap.classList.toggle('is-file-over', e.type === 'over' && inside)
        if (e.type !== 'drop' || !inside || e.paths.length === 0) return
        const hit = editor.view.posAtCoords({ left: e.x, top: e.y })
        const pos = hit?.pos ?? editor.state.doc.content.size
        void insertPaths(editor, e.paths, { from: pos, to: pos })
      })
      .then((f) => (alive ? (unlisten = f) : f()))
      .catch(() => {
        // fuera de Tauri (navegador de desarrollo): solo el arrastre del webview
      })
    return () => {
      alive = false
      unlisten?.()
      wrap.removeEventListener('dragover', over, true)
      wrap.removeEventListener('drop', drop, true)
    }
  }, [editor, insertAssetFile, insertPaths])

  /** Carga (o recarga) la nota desde disco. */
  const loadFromDisk = useCallback(async () => {
    if (!editor) return
    const note = await api.readNote(path)
    const { doc, source } = openMarkdown(note.body)
    disk.current = { frontmatter: note.frontmatter, md: note.body, source }
    setFrontmatter(note.frontmatter ?? {})
    setKanbanBody(note.body)
    suppressUpdate.current = true
    // fuera del historial: Ctrl+Z nunca «deshace» la carga y deja la página
    // vacía (que luego se guardaría así)
    editor
      .chain()
      .setMeta('addToHistory', false)
      .setContent(doc as unknown as JSONContent)
      .run()
    suppressUpdate.current = false
    latestDoc.current = editor.state.doc
    dirty.current = false
    // Red de seguridad: lo que muestra el editor debe reescribir el archivo
    // idéntico. Si la carga falló por completo, solo lectura (nunca se guarda
    // un documento vacío encima de una nota con contenido).
    const roundTrip = serializeMarkdown(editor.getJSON() as unknown as OnyxDoc, source)
    if (roundTrip !== note.body) {
      console.warn('onyx: el editor no representa fielmente algún bloque de', path)
      if (editor.isEmpty && doc.content.length > 0) {
        unsafeLoad.current = true
        editor.setEditable(false)
      }
    }
  }, [editor, path])

  // Carga inicial
  useEffect(() => {
    if (!editor) return
    loadFromDisk()
      .then(() => {
        onStatus('saved')
        setReady(true)
        const folds = loadFolds(path)
        if (folds.length) setFoldedIndexes(editor.view, folds)
        if (pendingFind.path === path && pendingFind.text) {
          const text = pendingFind.text
          pendingFind.path = null
          editorActions.find(text)
        }
      })
      .catch((e) => {
        console.error('onyx: error leyendo nota', e)
        // nunca se guarda un editor vacío encima de lo que no se pudo leer
        unsafeLoad.current = true
        editor.setEditable(false)
        setLoadFailure(new Error(errorText(lang, e)))
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, loadFromDisk, onStatus])

  /** Páginas del proyecto (destinos de «Mover a» en el menú del bloque) */
  const pages = useMemo(() => files.filter((f) => /\.md$/i.test(f)), [files])
  /** «Mover a»: los bloques pasan al final de otra página (y salen de esta) */
  const moveBlocksTo = useCallback(
    async (blocks: BlockRef[], target: string) => {
      if (!editor || blocks.length === 0) return
      const md = serializeMarkdown({ type: 'doc', content: blocks.map((b) => b.node.toJSON()) } as unknown as OnyxDoc).trim()
      try {
        const note = await api.readNote(target)
        const body = note.body.replace(/\s*$/, '')
        await api.writeNote(target, note.frontmatter ?? null, `${body}${body ? '\n\n' : ''}${md}\n`)
        deleteBlocks(editor, blocks)
        onSaved()
      } catch (e) {
        console.error('onyx: no se pudo mover el bloque', e)
      }
    },
    [editor, onSaved],
  )

  // Abierta desde un enlace a un sitio concreto: la vista va ahí y lo resalta.
  // Una sola vez: abrir luego la misma página (barra lateral, pestaña, Atrás)
  // empieza arriba, con su título e icono a la vista.
  useEffect(() => {
    if (!editor || !ready || !anchor || anchor.seq === usedAnchor.seq) return
    usedAnchor.seq = anchor.seq
    const pos = findAnchor(editor.state.doc, anchor.sub)
    if (pos === null) return
    const el = editor.view.nodeDOM(pos) as HTMLElement | null
    if (!el?.scrollIntoView) return
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el.classList.add('is-anchor-flash')
    const t = window.setTimeout(() => el.classList.remove('is-anchor-flash'), 1800)
    return () => window.clearTimeout(t)
  }, [editor, ready, anchor])

  // Cambios en disco (otra app, renombrados que reescribieron enlaces…).
  // Si hay cambios sin guardar aquí, se conservan (lo de disco queda en el historial).
  const reloadFromDisk = useCallback(() => {
    if (!editor) return
    ;(async () => {
      if (dirty.current) {
        changedOnDisk.current = true
        return
      }
      const note = await api.readNote(path)
      if (note.body === disk.current.md) {
        // solo cambiaron las propiedades (p. ej. desde una base de datos)
        if (!fmDirty.current) {
          disk.current.frontmatter = note.frontmatter
          setFrontmatter(note.frontmatter ?? {})
        }
        return
      }
      await loadFromDisk()
      onStatus('reloaded')
      window.setTimeout(() => onStatus('saved'), 2000)
    })().catch((e) => console.error('onyx: error recargando nota', e))
  }, [editor, path, onStatus, loadFromDisk])
  reloadNow.current = reloadFromDisk
  useEffect(() => {
    if (reloadSeq !== 0) reloadFromDisk()
  }, [reloadSeq, reloadFromDisk])

  // Los títulos plegados se recuerdan (por su orden en la nota)
  useEffect(() => {
    if (!editor) return
    let last = JSON.stringify(foldedIndexes(editor.state))
    const onTx = ({ transaction }: EditorEvents['transaction']) => {
      if (!transaction.getMeta(foldKey) || !ready) return
      const now = foldedIndexes(editor.state)
      const text = JSON.stringify(now)
      if (text === last) return
      last = text
      saveFolds(path, now)
    }
    editor.on('transaction', onTx)
    return () => {
      editor.off('transaction', onTx)
    }
  }, [editor, path, ready])

  // Autoguardado con debounce.
  useEffect(() => {
    if (!editor) return
    const onUpdate = ({ transaction }: EditorEvents['update']) => {
      latestDoc.current = editor.state.doc
      if (suppressUpdate.current || transaction.getMeta(RELIGHT)) return
      scheduleSave()
    }
    editor.on('update', onUpdate)
    return () => {
      editor.off('update', onUpdate)
    }
  }, [editor, scheduleSave])

  // Detección del slash menu: "/consulta" recién tecleada antes del cursor.
  useEffect(() => {
    if (!editor) return
    const detect = ({ transaction }: EditorEvents['transaction']) => {
      if (suppressUpdate.current) return
      // solo cuando cambia el texto o el cursor (los menús flotantes emiten otras)
      if (!transaction.docChanged && !transaction.selectionSet) return
      const { state } = editor.view
      const { $from, empty } = state.selection
      if (!empty) {
        setSlashState(null)
        return
      }
      const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, '￼')
      const m = /(?:^|\s)\/([^\s]*)$/.exec(textBefore)
      if (!m) {
        slashDismissed.current = null
        setSlashState(null)
        return
      }
      const from = $from.pos - m[1].length - 1
      if (slashDismissed.current === from) return
      const prev = slashRef.current
      // misma consulta: se conserva el elemento elegido con las flechas
      if (prev && prev.from === from && prev.query === m[1] && prev.to === $from.pos) return
      setSlashState({ from, to: $from.pos, query: m[1], sel: 0, ...slashPlace(editor, from) })
    }
    // la ventana cambia de alto (sale o se va el teclado): se recoloca, ya
    // con la página desplazada para que se vea el cursor (MobileEditBar)
    let frame = 0
    const resize = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          const s = slashRef.current
          if (s && !editor.isDestroyed) setSlashState({ ...s, ...slashPlace(editor, s.from) })
        })
      })
    }
    editor.on('transaction', detect)
    window.addEventListener('resize', resize)
    window.visualViewport?.addEventListener('resize', resize)
    return () => {
      cancelAnimationFrame(frame)
      editor.off('transaction', detect)
      window.removeEventListener('resize', resize)
      window.visualViewport?.removeEventListener('resize', resize)
    }
  }, [editor, setSlashState])

  // clic fuera del menú "/": se cierra (y no se reabre en ese "/")
  useEffect(() => {
    if (!slash) return
    const outside = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest('.slash-menu')) return
      slashDismissed.current = slashRef.current?.from ?? null
      setSlashState(null)
    }
    window.addEventListener('mousedown', outside, true)
    return () => window.removeEventListener('mousedown', outside, true)
  }, [slash, setSlashState])

  const onFileChosen = useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>) => {
      const chosen = event.target.files
      const range = pendingRangeRef.current
      pendingRangeRef.current = null
      event.target.value = ''
      if (!chosen || chosen.length === 0 || !editor) return
      await insertAssetFile(editor, chosen[0], range ?? undefined)
    },
    [editor, insertAssetFile],
  )

  const confirmRename = useCallback(async () => {
    if (!renameTarget) return
    try {
      // lo pendiente se guarda antes: la reescritura de referencias parte del disco
      await flushNow()
      const res = await api.renameAsset(renameTarget.rel, renameTarget.value)
      setRenameTarget(null)
      if (res.updated.includes(path)) await loadFromDisk()
      onAssetRenamed(res.updated)
      setRenameMsg(tr('rename.done', { n: res.updated.length }))
      window.setTimeout(() => setRenameMsg(null), 3000)
    } catch (e) {
      setRenameMsg(tr('rename.error', { msg: errorText(lang, e) }))
    }
  }, [renameTarget, tr, lang, flushNow, path, loadFromDisk, onAssetRenamed])

  const commitTitle = useCallback(async () => {
    const value = titleInput.trim()
    if (value === shownTitle(path)) {
      setTitleInput(shownTitle(path))
      setTitleError(null)
      return
    }
    // vaciar el título = la página vuelve a llamarse «Sin título» (el archivo necesita nombre)
    if (!value) {
      for (let n = 1; n <= 50; n++) {
        if (await onRenameTitle(n === 1 ? untitled : `${untitled} ${n}`)) return
      }
      setTitleInput(shownTitle(path))
      return
    }
    const ok = await onRenameTitle(value)
    if (!ok) {
      setTitleError(tr('error.exists'))
      setTitleInput(shownTitle(path))
      window.setTimeout(() => setTitleError(null), 3000)
    }
  }, [titleInput, path, onRenameTitle, tr, shownTitle, untitled])

  // página recién creada: se escribe el título directamente
  useEffect(() => {
    if (!ready) return
    if (focusTitle) titleRef.current?.focus()
    // abierta para escribir (recién creada, o Enter en la barra lateral)
    else if (pendingFocus.body) editor?.commands.focus('end')
    pendingFocus.body = false
  }, [ready, focusTitle, editor])

  // plantillas: Markdown en el cursor y propiedades nuevas (sin pisar las que hay)
  useEffect(() => {
    if (!editor) return
    registerInsert?.((body, frontmatter) => {
      const current = (disk.current.frontmatter ?? {}) as Record<string, unknown>
      const added = Object.keys(frontmatter).filter((k) => !(k in current))
      if (added.length > 0) {
        disk.current.frontmatter = { ...current, ...Object.fromEntries(added.map((k) => [k, frontmatter[k]])) }
        setFrontmatter(disk.current.frontmatter as Record<string, unknown>)
        fmDirty.current = true
      }
      const doc = parseMarkdown(body)
      if (doc.content.length > 0) editor.chain().focus().insertContent(doc.content).run()
      // tp.file.cursor(): el cursor va donde estaba la marca
      let mark: number | null = null
      editor.state.doc.descendants((node, pos) => {
        if (mark !== null) return false
        const at = node.isText ? (node.text ?? '').indexOf(CURSOR_MARK) : -1
        if (at !== -1) mark = pos + at
        return true
      })
      if (mark !== null) {
        editor.chain().deleteRange({ from: mark, to: mark + 1 }).setTextSelection(mark).focus().run()
      }
      if (fmDirty.current) scheduleSave()
    })
  }, [editor, registerInsert, scheduleSave])

  // asistente de IA: lee la selección (o la nota) e inserta su respuesta
  useEffect(() => {
    if (!editor) return
    registerAi?.({
      context: () => {
        const sel = editor.state.selection
        // `content()` conserva los bloques que envuelven la selección (con
        // `doc.slice` una selección dentro de un párrafo serían inlines sueltos)
        const selection = sel.empty
          ? ''
          : serializeMarkdown({ type: 'doc', content: sel.content().content.toJSON() ?? [] } as OnyxDoc).trim()
        const note = serializeMarkdown(editor.getJSON() as unknown as OnyxDoc)
        return { selection, note, title: noteName(path) }
      },
      insert: (markdown, mode) => {
        const content = parseMarkdown(markdown).content
        if (content.length === 0) return
        const { selection } = editor.state
        if (mode === 'replace' && !selection.empty) {
          editor.chain().focus().deleteSelection().insertContent(content).run()
          return
        }
        // debajo del bloque donde estaba el cursor (o al final)
        const $to = selection.$to
        const at = $to.depth > 0 ? $to.after(1) : editor.state.doc.content.size
        editor.chain().focus().insertContentAt(at, content).run()
      },
    })
  }, [editor, path, registerAi])

  /** Cambio en el panel de propiedades: se guarda con el resto de la nota. */
  const changeProps = useCallback(
    (next: Record<string, unknown>) => {
      disk.current.frontmatter = next
      setFrontmatter(next)
      fmDirty.current = true
      if (!latestDoc.current && editor) latestDoc.current = editor.state.doc
      scheduleSave()
    },
    [editor, scheduleSave],
  )

  /** El tablero escribe el cuerpo entero (solo cambian las líneas tocadas). */
  const writeKanban = useCallback(
    async (body: string) => {
      try {
        await flushNow()
        onStatus('saving')
        await api.writeNote(path, null, body)
        await loadFromDisk()
        onStatus('saved')
        onSaved()
      } catch (e) {
        console.error('onyx: error guardando el tablero', e)
        onStatus('dirty')
      }
    },
    [path, flushNow, loadFromDisk, onStatus, onSaved],
  )

  const kanban = isKanban(frontmatter) && !asMarkdown && kanbanBody !== null

  // Ctrl+F busca en la nota (con lo seleccionado); Ctrl+H, también reemplaza
  useEffect(() => {
    if (!editor || kanban) return
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return
      const key = e.key.toLowerCase()
      if (key !== 'f' && key !== 'h') return
      e.preventDefault()
      const { from, to } = editor.state.selection
      const picked = editor.state.doc.textBetween(from, to, ' ')
      const initial = picked.length <= 200 && !picked.includes('\n') ? picked : ''
      setFindBar((f) => ({ replace: key === 'h' || !!f?.replace, initial, seq: (f?.seq ?? 0) + 1 }))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editor, kanban])
  useEffect(() => setFindBar(null), [path])
  editorActions.find = (text) => {
    if (!kanban) setFindBar((f) => ({ replace: false, initial: text, seq: (f?.seq ?? 0) + 1 }))
  }

  const hasProps = Object.keys(frontmatter).some((k) => !HIDDEN_PROPS.has(k))
  // `cssclasses` (Obsidian): ancho completo, texto pequeño o lo que defina un fragmento CSS
  const cssClasses = useMemo(() => {
    const v = frontmatter.cssclasses ?? frontmatter.cssclass
    const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[\s,]+/) : []
    return list.map(String).filter((c) => /^[\w-]+$/.test(c))
  }, [frontmatter])
  // página bloqueada (`locked: true`): se lee, no se edita
  const locked = frontmatter.locked === true
  useEffect(() => {
    if (!editor || !ready || unsafeLoad.current) return
    editor.setEditable(!locked)
  }, [editor, ready, locked])
  const pageIcon = useMemo<PageIconData | null>(() => {
    const icon = frontmatter.icon
    if (typeof icon !== 'string' || !icon.trim()) return null
    return { icon, color: typeof frontmatter.iconColor === 'string' ? frontmatter.iconColor : null }
  }, [frontmatter])
  /** El icono vive en el frontmatter (`icon`/`iconColor`, como Iconize). */
  const setPageIcon = (icon: PageIconData | null) => {
    const next: Record<string, unknown> = { ...frontmatter }
    delete next.icon
    delete next.iconColor
    if (icon) {
      next.icon = icon.icon
      if (icon.color) next.iconColor = icon.color
    }
    changeProps(next)
    onIconChange(icon)
  }

  // ── portada ───────────────────────────────────────────────────────────
  const cover = typeof frontmatter[COVER_KEY] === 'string' && (frontmatter[COVER_KEY] as string).trim() ? (frontmatter[COVER_KEY] as string) : null
  const coverYRaw = Number(frontmatter[COVER_Y_KEY])
  const coverY = Number.isFinite(coverYRaw) ? Math.min(1, Math.max(0, coverYRaw)) : 0.5
  /** Cambia (o quita) la portada; la imagen anterior se borra si ya nadie la usa. */
  const setCover = useCallback(
    async (value: string | null) => {
      const old = typeof disk.current.frontmatter === 'object' && disk.current.frontmatter
        ? ((disk.current.frontmatter as Record<string, unknown>)[COVER_KEY] as string | undefined)
        : undefined
      const next: Record<string, unknown> = { ...(disk.current.frontmatter as Record<string, unknown>) }
      if (value) next[COVER_KEY] = value
      else {
        delete next[COVER_KEY]
        delete next[COVER_Y_KEY]
      }
      changeProps(next)
      await flushNow()
      const oldPath = typeof old === 'string' ? coverPath(old) : null
      if (oldPath && oldPath !== value && oldPath.startsWith('_onyx/covers/')) void api.coverRelease(oldPath).catch(() => {})
    },
    [changeProps, flushNow],
  )
  const openCover = useCallback(() => {
    // bajo la portada (si hay) o sobre el título
    const band = wrapRef.current?.querySelector('.page-cover')?.getBoundingClientRect()
    const r = headerRef.current?.getBoundingClientRect()
    if (band) setCoverAnchor(new DOMRect(Math.max(band.left, band.right - 600), band.bottom - 4, 1, 1))
    else if (r) setCoverAnchor(new DOMRect(r.left + 40, r.top + 30, 1, 1))
  }, [])
  editorActions.openCover = openCover
  editorActions.addProperty = () => setAddingProp(true)
  editorActions.cssClasses = () => cssClasses
  editorActions.setCssClass = (cls, on, off = []) => {
    const next = cssClasses.filter((c) => c !== cls && !off.includes(c))
    if (on) next.push(cls)
    const fm = { ...frontmatter }
    delete fm.cssclass
    if (next.length) fm.cssclasses = next
    else delete fm.cssclasses
    changeProps(fm)
  }
  editorActions.locked = () => locked
  editorActions.setLocked = (on) => {
    const fm = { ...frontmatter }
    if (on) fm.locked = true
    else delete fm.locked
    changeProps(fm)
  }
  editorActions.stats = () => {
    const ed = editorRef.current
    if (!ed) return null
    const { from, to, empty } = ed.state.selection
    const text = empty ? ed.state.doc.textBetween(0, ed.state.doc.content.size, '\n', ' ') : ed.state.doc.textBetween(from, to, '\n', ' ')
    return { ...textStats(text), selection: !empty }
  }

  editorActions.openTag = onOpenTag
  editorActions.insertFile = (vaultPath, at) => {
    const ed = editorRef.current
    if (!ed) return
    const rel = relativeTo(path, vaultPath).replaceAll('#', '%23')
    const name = baseName(vaultPath)
    if (fileKind(vaultPath) === 'file') {
      const link = { type: 'text', text: name, marks: [{ type: 'link', attrs: { href: rel } }] }
      if (at === undefined) ed.chain().focus().insertContent(link).run()
      else ed.chain().focus().insertContentAt(at, link).run()
      return
    }
    const image = { type: 'image', attrs: { src: rel, alt: name, title: null } }
    if (at === undefined) {
      ed.chain().focus().insertContent(image).run()
      return
    }
    // soltado sobre la página: en su propia línea, entre los bloques más cercanos
    const $at = ed.state.doc.resolve(Math.min(at, ed.state.doc.content.size))
    let where = at
    if ($at.depth > 0 && $at.parent.isTextblock) {
      const start = $at.start()
      const end = $at.end()
      where = at - start <= end - at ? $at.before() : $at.after()
    }
    ed.chain().focus().insertContentAt(where, { type: 'paragraph', content: [image] }).run()
  }

  const customIcons = useMemo(() => files.filter((f) => f.startsWith('_onyx/icons/')), [files])

  codeEditingLabels.deleteHint = tr('code.deleteHint')

  // fuente del autocompletado de [[ (una sola nota abierta a la vez)
  linkSource.files = files
  linkSource.notePath = path
  linkSource.createLabel = (name) => tr('suggest.create', { name })
  linkSource.emptyLabel = tr('suggest.empty')

  const env = useMemo<EditorEnv>(
    () => ({
      notePath: path,
      files,
      fileSet: new Set(files),
      lang,
      tr,
      openLink: onOpenLink,
      query,
      callouts,
      readNote: readNoteBody,
      embedChain: [path],
      extensions: () => editorExtensions(lang),
      icons,
    }),
    [path, files, lang, tr, onOpenLink, query, callouts, icons],
  )

  if (loadFailure) throw loadFailure

  return (
    <EditorEnvContext.Provider value={env}>
      <div className={`editor-wrap ${ready ? 'is-ready' : ''} ${kanban ? 'is-kanban' : ''} ${locked ? 'is-locked' : ''} ${cssClasses.join(' ')}`} ref={wrapRef}>
        <div
          className="editor-content"
          // el hueco que queda bajo una página corta también lleva a su final
          onMouseDown={(e) => {
            if (editor && !kanban && e.target === e.currentTarget) clickBelowEnd(editor.view, e.nativeEvent)
          }}
        >
          {cover && !kanban ? (
            <PageCover
              value={cover}
              y={coverY}
              onPick={() => (coverAnchor ? setCoverAnchor(null) : openCover())}
              onPosition={(y) => changeProps({ ...(disk.current.frontmatter as Record<string, unknown>), [COVER_Y_KEY]: y })}
              tr={tr}
            />
          ) : null}
          <div ref={headerRef} className={`page-header ${cover && !kanban ? 'has-cover' : ''}`}>
            {locked ? (
              <button type="button" className="page-locked" title={tr('page.unlockHint')} onClick={() => editorActions.setLocked(false)}>
                <Lock size={13} /> {tr('page.lockedBadge')}
              </button>
            ) : null}
            <div className="page-hover-actions">
              {!cover && !locked && !isKanban(frontmatter) ? (
                <button type="button" data-popover-toggle onClick={() => (coverAnchor ? setCoverAnchor(null) : openCover())}>
                  <ImagePlus size={15} /> {tr('cover.add')}
                </button>
              ) : null}
              {isKanban(frontmatter) ? (
                <button type="button" onClick={() => setAsMarkdown((x) => !x)}>
                  {asMarkdown ? <LayoutGrid size={15} /> : <TextQuote size={15} />}
                  {asMarkdown ? tr('kanban.asBoard') : tr('kanban.asMarkdown')}
                </button>
              ) : null}
            </div>
            <div className="page-title-row">
              {/* el icono, junto al título; sin uno propio, el de página (un clic lo cambia) */}
              <button
                type="button"
                className={`page-icon ${pageIcon ? '' : 'is-default'}`}
                title={tr('icon.change')}
                onClick={(e) => setIconAnchor(e.currentTarget.getBoundingClientRect())}
              >
                <PageGlyph icon={pageIcon} fallback={isKanban(frontmatter) ? SquareKanban : FileText} size={40} strokeWidth={1.5} />
              </button>
              <TitleField
                fieldRef={titleRef}
                readOnly={locked}
                placeholder={tr('note.untitled')}
                value={titleInput}
                onText={setTitleInput}
                onBlur={() => void commitTitle()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    editor?.commands.focus('start')
                  }
                  if (e.key === 'Escape') setTitleInput(shownTitle(path))
                }}
                aria-label={tr('note.untitled')}
              />
            </div>
            {titleError ? <p className="note-duplicate">{titleError}</p> : null}
            {isKanban(frontmatter) ? null : (
              <PropertiesPanel
                frontmatter={frontmatter}
                types={query.propertyTypes}
                onChange={changeProps}
                onSetType={onSetPropertyType}
                adding={addingProp}
                setAdding={setAddingProp}
                tr={tr}
              />
            )}
          </div>
          {kanban ? <KanbanView body={kanbanBody} onChange={writeKanban} onOpenLink={onOpenLink} storageKey={path} tr={tr} /> : null}
          <div className="editor-body" style={kanban ? { display: 'none' } : undefined}>
            <EditorContent editor={editor} />
            {editor && ready && !kanban ? <CommentRail editor={editor} compose={composeAt} onComposeDone={composeDone} tr={tr} /> : null}
          </div>
          {editor && !kanban && !locked ? <FormatMenu editor={editor} tr={tr} /> : null}
        </div>
        {kanban || locked ? null : (
          <BlockHandle
            editor={editor}
            wrapRef={wrapRef}
            tr={tr}
            notePath={path}
            pages={pages}
            onMoveTo={(blocks, target) => void moveBlocksTo(blocks, target)}
            onComment={(block) => setComposeAt(block.pos)}
          />
        )}
        {editor && ready && !kanban ? <PageOutline editor={editor} tr={tr} /> : null}
        {editor && ready && !kanban && !locked ? <TableControls editor={editor} wrapRef={wrapRef} tr={tr} /> : null}
        {editor && ready && !kanban && isMobile() ? <MobileEditBar editor={editor} tr={tr} /> : null}
        {editor && find && !kanban ? (
          <FindBar editor={editor} replace={find.replace} initial={find.initial} seq={find.seq} onClose={closeFindBar} tr={tr} />
        ) : null}
        <LinkHoverPreview wrapRef={wrapRef} />
        {pastedLink && editor ? (
          <PasteLinkMenu editor={editor} link={pastedLink} onClose={closePastedLink} tr={tr} />
        ) : null}
        {slash && editor ? (
          <SlashMenuView
            x={slash.x}
            y={slash.y}
            upTo={slash.upTo}
            maxHeight={slash.maxHeight}
            entries={filterSlash(slashEntriesMemo(), slash.query)}
            query={slash.query}
            selected={slash.sel}
            lang={lang}
            onHover={(i) => setSlashState({ ...slash, sel: i })}
            onPick={(entry) => applySlashEntry(editor, slash, entry)}
          />
        ) : null}
        <input
          ref={fileInputRef}
          type="file"
          accept={fileKindRef.current === 'image' ? 'image/*' : undefined}
          style={{ display: 'none' }}
          onChange={onFileChosen}
        />
        {iconAnchor ? (
          <IconPicker
            anchor={iconAnchor}
            current={pageIcon}
            customIcons={customIcons}
            onUpload={onUploadIcon}
            onPick={(icon, stay) => {
              setPageIcon(icon)
              if (!stay || !icon) setIconAnchor(null)
            }}
            onClose={() => setIconAnchor(null)}
            tr={tr}
          />
        ) : null}
        {coverAnchor ? (
          <CoverPicker
            anchor={coverAnchor}
            hasCover={!!cover}
            onPick={(v) => void setCover(v)}
            onClose={() => setCoverAnchor(null)}
            lang={lang}
            tr={tr}
          />
        ) : null}
        {renameMsg && !renameTarget ? <div className="toast" role="status">{renameMsg}</div> : null}
        {renameTarget ? (
          <div className="dialog-overlay" role="dialog" aria-modal="true" aria-label={tr('rename.title')}>
            <div className="dialog">
              <h2>{tr('rename.title')}</h2>
              <div className="dialog-label">
                {tr('rename.label')}
                <input
                  autoFocus
                  type="text"
                  value={renameTarget.value}
                  onChange={(e) => setRenameTarget({ ...renameTarget, value: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void confirmRename()
                    if (e.key === 'Escape') setRenameTarget(null)
                  }}
                />
              </div>
              {renameMsg ? <p className="dialog-msg">{renameMsg}</p> : null}
              <div className="dialog-actions">
                <button className="btn-ghost" onClick={() => setRenameTarget(null)}>
                  {tr('rename.cancel')}
                </button>
                <button className="btn-primary" onClick={() => void confirmRename()}>
                  {tr('rename.confirm')}
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </EditorEnvContext.Provider>
  )
}

