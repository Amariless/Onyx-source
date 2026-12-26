import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { exit as exitApp, onBackButtonPress } from '@tauri-apps/api/app'
import { getCurrentWindow } from '@tauri-apps/api/window'
import {
  ALargeSmall,
  Check,
  Copy,
  CopyPlus,
  FolderInput,
  FileDown,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Hash,
  History,
  House,
  Link2,
  ListChecks,
  Lock,
  MoreHorizontal,
  MoveHorizontal,
  Paperclip,
  Pencil,
  Smile,
  Star,
  StarOff,
  Table2,
  Trash2,
  Waypoints,
} from 'lucide-react'
import { detectLang, langs, t, type I18nKey, type Lang } from '@onyx/i18n'
import type { LangPref } from './components/LangPicker'
import {
  addDays,
  buildPageTree,
  childFolderOf,
  dailyNotePath,
  formatDate,
  dateOfDailyNote,
  dirOf,
  expandTemplate,
  findNode,
  frontmatterBlock,
  isoDate,
  journalMoves,
  newBaseText,
  newKanbanText,
  isTemplate,
  noteName,
  resolveVaultConfig,
  resolveWiki,
  splitWikiTarget,
  toggleTaskLine,
  type Backlink,
  type MoveOutcome,
  type NoteSummary,
  type PageNode,
  type PropType,
  type ResolvedConfig,
  type IconChoice,
  type SidebarConfig,
  type SidebarSection,
  type TagCount,
  type TaskInfo,
} from '@onyx/format'
import { api, errorText, isCmdError, setVaultRoot, vaultFileUrl, type LooseTarget, type ReleaseInfo, type VaultEntry, type VaultInfo } from './api'
import { LooseView, type LooseTab } from './components/LooseView'
import { BasePage } from './components/BasePage'
import { Calendar } from './components/Calendar'
import { CommandPalette, type PaletteCommand } from './components/CommandPalette'
import { ConfirmDialog, type ConfirmRequest } from './components/ConfirmDialog'
import { FilesPanel } from './components/FilesPanel'
import { HomeView } from './components/HomeView'
import { IconPicker, prepareIconFile } from './components/IconPicker'
import type { JournalSave } from './components/JournalSettings'
import type { EditorStatus, InsertTemplate } from './components/NoteEditor'
import { ProjectDialog } from './components/ProjectDialog'
import { SearchDialog } from './components/SearchDialog'
import type { SettingsSection } from './components/SettingsMenu'
import { countPages, Sidebar, type IconTarget, type MainView, type NewKind } from './components/Sidebar'
import { SyncPanel } from './components/SyncPanel'
import { Topbar, type Crumb } from './components/Topbar'
import { useSync } from './useSync'
import { UpdateDialog } from './components/UpdateDialog'
import { canInstall, findNewVersion, installOnClose, installWhenLeaving, prepareUpdate, updateMode, type NewVersion } from './updater'
import { pluginHost, usePlugins } from './plugins/host'
import { aiEnabled, useAiEnabled, type AiBridge } from './ai'
import { editorActions, linkSource, pendingFind, pendingFocus } from './editorBridge'
import { dialogOpen } from './dialogs'
import { firstStepsNote } from './firstSteps'
import { PageGlyph, type PageIconData } from './icons'
import { TagView } from './components/TagView'
import { LinksMenu } from './components/LinksMenu'
import { useOutsideClose } from './components/popover'
import { useZoom } from './zoom'
import { isMobile } from './platform'
import { Welcome } from './components/Welcome'
import { FirstRun, firstRunPending } from './components/FirstRun'
import { applyAppearance, DESKTOP_THEME, loadAppearance, saveAppearance, setDesktopColors, SYSTEM_THEME, systemContrast, systemLight, themeOf, type Appearance } from './appearance'
import { configCallouts, parseSnippetCallouts, type CalloutType } from './callouts'
import type { QueryActions } from './queryData'
import { deferredView, lazyView } from './lazyView'
import { MoveToDialog } from './components/MoveToDialog'
import { MobileNav } from './components/MobileNav'
import { sharedBody, sharedFileLine, sharedTitle, takeLaunchAction, type LaunchAction } from './launchActions'
import { TabBar } from './components/TabBar'
import { ViewBoundary } from './components/ErrorBoundary'

// vistas y diálogos que no hacen falta al abrir: se descargan al usarlos
const NoteEditor = deferredView(() => import('./components/NoteEditor').then((m) => m.NoteEditor))
const PdfView = lazyView(() => import('./components/PdfView').then((m) => m.PdfView))
const HistoryDialog = lazyView(() => import('./components/HistoryDialog').then((m) => m.HistoryDialog))
const SettingsMenu = lazyView(() => import('./components/SettingsMenu').then((m) => m.SettingsMenu))
const ConflictDialog = lazyView(() => import('./components/ConflictDialog').then((m) => m.ConflictDialog))
const GraphView = lazyView(() => import('./components/GraphView').then((m) => m.GraphView))
const ImportDialog = lazyView(() => import('./components/ImportDialog').then((m) => m.ImportDialog))
const ExportDialog = lazyView(() => import('./components/ExportDialog').then((m) => m.ExportDialog))
const AiDialog = lazyView(() => import('./components/AiDialog').then((m) => m.AiDialog))
const TasksView = lazyView(() => import('./components/TasksView').then((m) => m.TasksView))
const TrashDialog = lazyView(() => import('./components/TrashDialog').then((m) => m.TrashDialog))

const win = getCurrentWindow()

type Palette = 'commands' | 'templates-insert' | 'templates-new'

/** Dónde está el usuario (para Atrás/Adelante). */
interface Loc {
  id: number
  view: MainView
  path: string | null
  tag: string | null
}

/** Historial de una pestaña: sus sitios y en cuál está. */
type Nav = { stack: Loc[]; at: number }

/** Una pestaña: dónde está (como un sitio del historial, sin id de historial). */
interface Tab {
  id: number
  view: MainView
  path: string | null
  tag: string | null
}

let locSeq = 0
/** Saltos a un sitio de una página: cada uno con su número, nunca repetido */
let anchorSeq = 0
const newLoc = (l: Omit<Loc, 'id'>): Loc => ({ ...l, id: ++locSeq })

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // sin almacenamiento: solo esta sesión
  }
}

const projectName = (root: string) => root.split(/[\\/]/).filter(Boolean).pop() ?? 'Onyx'

export function App() {
  // «auto» (de fábrica): el idioma del sistema, y lo sigue si cambia
  const [langPref, setLangPref] = useState<LangPref>(() => langs.find((l) => l === localStorage.getItem('onyx.lang')) ?? 'auto')
  const [systemLang, setSystemLang] = useState<Lang>(() => detectLang())
  useEffect(() => {
    const on = () => setSystemLang(detectLang())
    window.addEventListener('languagechange', on)
    return () => window.removeEventListener('languagechange', on)
  }, [])
  const lang: Lang = langPref === 'auto' ? systemLang : langPref
  const [appearance, setAppearance] = useState<Appearance>(loadAppearance)
  /** Claro/oscuro rápido (paleta de comandos): el tema Onyx de ese esquema. */
  const setTheme = useCallback(
    (next: 'dark' | 'light' | ((t: 'dark' | 'light') => 'dark' | 'light')) =>
      setAppearance((a) => {
        const scheme = typeof next === 'function' ? next(themeOf(a.theme).scheme) : next
        return { ...a, theme: scheme === 'dark' ? 'onyx-dark' : 'onyx-light' }
      }),
    [],
  )
  const tr = useCallback((key: I18nKey, vars?: Record<string, string | number>) => t(lang, key, vars), [lang])

  // undefined = cargando, null = sin vault configurado
  const [vault, setVault] = useState<VaultInfo | null | undefined>(undefined)
  const [projects, setProjects] = useState<VaultEntry[]>([])
  /** Bienvenida de primer uso; null hasta saber si hay proyectos */
  const [firstRun, setFirstRun] = useState<boolean | null>(null)
  const [notes, setNotes] = useState<NoteSummary[]>([])
  const [files, setFiles] = useState<string[]>([])
  const filesRef = useRef(files)
  filesRef.current = files
  const [tags, setTags] = useState<TagCount[]>([])
  const [icons, setIcons] = useState<Map<string, PageIconData>>(new Map())
  const [config, setConfig] = useState<ResolvedConfig>(() => resolveVaultConfig(null, lang))
  /** Sube cada vez que el vault cambia: las vistas vuelven a pedir sus datos. */
  const [dataSeq, setDataSeq] = useState(0)
  /** Sube con cada guardado propio: las consultas incrustadas se recalculan. */
  const [savedSeq, setSavedSeq] = useState(0)
  const [selected, setSelected] = useState<string | null>(null)
  const [view, setView] = useState<MainView>('home')
  const [activeTag, setActiveTag] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** Cerrar no pudo guardar: la próxima vez se cierra sin más */
  const closeFailed = useRef(false)
  /** Aviso breve abajo; con `action`, un botón (p. ej. «Deshacer») */
  const [toast, setToast] = useState<{ text: string; action?: { label: string; run: () => void } } | null>(null)
  const toastTimer = useRef<number | undefined>(undefined)
  const [showTrash, setShowTrash] = useState(false)
  const [editorStatus, setEditorStatus] = useState<EditorStatus>('saved')
  const [reloadSeq, setReloadSeq] = useState(0)
  const [indexing, setIndexing] = useState(false)
  const [settings, setSettings] = useState<SettingsSection | null>(null)
  const [historyFor, setHistoryFor] = useState<string | null>(null)
  /** Páginas que se van a mover con «Mover a…» */
  const [moveFor, setMoveFor] = useState<string[] | null>(null)
  const [palette, setPalette] = useState<Palette | null>(null)
  const [showSearch, setShowSearch] = useState(false)
  const [renaming, setRenaming] = useState<{ path: string; value: string; error?: string } | null>(null)
  const [confirmReq, setConfirmReq] = useState<ConfirmRequest | null>(null)
  const [projectDialog, setProjectDialog] = useState<'new' | 'clone' | null>(null)
  const [filesOpen, setFilesOpen] = useState(false)
  const [iconPick, setIconPick] = useState<{ target: IconTarget; anchor: DOMRect } | null>(null)
  /** Página recién creada desde la barra lateral: se nombra en su línea */
  const [renameInTree, setRenameInTree] = useState<string | null>(null)
  /** Página que se está renombrando en la ruta de la barra superior */
  const [crumbRename, setCrumbRename] = useState<string | null>(null)
  const [pageMenu, setPageMenu] = useState<DOMRect | null>(null)
  /** Desplegable «Enlaces» (páginas que enlazan aquí y menciones) */
  const [linksMenu, setLinksMenu] = useState<DOMRect | null>(null)
  const [backlinks, setBacklinks] = useState<Backlink[]>([])
  const flushRef = useRef<() => Promise<void>>(async () => {})
  const insertRef = useRef<InsertTemplate | null>(null)
  const selectedRef = useRef<string | null>(null)
  selectedRef.current = selected

  // barra lateral: plegada o no, y su ancho (preferencias de este equipo)
  const [collapsed, setCollapsed] = useState<boolean>(() => readJson('onyx.sidebar.collapsed', false))
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => readJson('onyx.sidebar.width', 260))
  useEffect(() => writeJson('onyx.sidebar.collapsed', collapsed), [collapsed])
  useEffect(() => writeJson('onyx.sidebar.width', sidebarWidth), [sidebarWidth])
  /** Rama enfocada en la barra lateral (como «hoisting» en Trilium), por proyecto */
  const [hoist, setHoist] = useState<string | null>(null)
  const hoistKey = vault?.root ? `onyx.hoist:${vault.root}` : null
  useEffect(() => setHoist(hoistKey ? localStorage.getItem(hoistKey) : null), [hoistKey])
  const hoistTo = useCallback(
    (path: string | null) => {
      setHoist(path)
      if (!hoistKey) return
      if (path) localStorage.setItem(hoistKey, path)
      else localStorage.removeItem(hoistKey)
    },
    [hoistKey],
  )
  /** Pantallas estrechas (móvil): la barra lateral es un cajón */
  const [navOpen, setNavOpen] = useState(false)
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 760px)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 760px)')
    const on = () => setNarrow(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  const sidebarHidden = narrow ? !navOpen : collapsed

  useEffect(() => {
    applyAppearance(appearance)
    saveAppearance(appearance)
    // «Sistema»: si cambia a claro u oscuro (o pide más contraste) con Onyx
    // abierto, le sigue
    if (appearance.theme !== SYSTEM_THEME) return
    const mqs = [systemLight(), systemContrast()]
    const on = () => applyAppearance(appearance)
    for (const mq of mqs) mq.addEventListener('change', on)
    return () => {
      for (const mq of mqs) mq.removeEventListener('change', on)
    }
  }, [appearance])
  // «Colores del escritorio»: se leen al elegirlo y llegan solos si cambian
  useEffect(() => {
    if (appearance.theme !== DESKTOP_THEME) return
    let live = true
    const use = (c: Parameters<typeof setDesktopColors>[0]) => {
      if (!live) return
      setDesktopColors(c)
      applyAppearance(appearance)
    }
    void api.systemColors().then(use, () => {})
    const off = api.onSystemColors(use)
    // sin datos de color del sistema, el claro/oscuro del webview manda
    const mq = systemLight()
    const onScheme = () => applyAppearance(appearance)
    mq.addEventListener('change', onScheme)
    return () => {
      live = false
      mq.removeEventListener('change', onScheme)
      void off.then((f) => f())
    }
  }, [appearance])
  useEffect(() => {
    localStorage.setItem('onyx.lang', langPref)
    document.documentElement.lang = lang
    void api.setUiLang(lang).catch(() => {})
  }, [lang, langPref])

  const flash = useCallback((text: string, action?: { label: string; run: () => void }) => {
    setToast({ text, action })
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), action ? 7000 : 3500)
  }, [])

  // zoom (Ctrl+rueda, Ctrl +/−/0): el de la página y, aparte, el de la barra lateral
  const zoom = useZoom((which, value) =>
    flash(tr(which === 'sidebar' ? 'zoom.sidebar' : 'zoom.page', { n: Math.round(value * 100) })),
  )
  // borde de la ventana: solo cuando no está maximizada
  useEffect(() => {
    const sync = () =>
      void win
        .isMaximized()
        .then((m) => document.documentElement.classList.toggle('is-maximized', m))
        .catch(() => {})
    sync()
    const un = win.onResized(sync)
    return () => void un.then((f) => f())
  }, [])

  const refreshNotes = useCallback(async () => {
    const [n, f, tg, ic] = await Promise.all([
      api.listNotes(),
      api.listFiles(),
      api.listTags().catch(() => []),
      api.pageIcons().catch(() => []),
    ])
    setNotes(n)
    setFiles(f)
    setTags(tg)
    setIcons(new Map(ic.map((i) => [i.path, { icon: i.icon, color: i.color }])))
    setDataSeq((s) => s + 1)
    return f
  }, [])

  const refreshProjects = useCallback(async () => {
    try {
      const list = await api.listVaults()
      setProjects(list)
      setFirstRun((f) => f ?? firstRunPending(list.length))
    } catch {
      setProjects([])
      setFirstRun((f) => f ?? false)
    }
  }, [])

  const rawConfig = useRef<Awaited<ReturnType<typeof api.readVaultConfig>> | null>(null)
  const [callouts, setCallouts] = useState<CalloutType[]>([])
  const refreshConfig = useCallback(async () => {
    try {
      rawConfig.current = await api.readVaultConfig()
    } catch {
      rawConfig.current = null
    }
    setConfig(resolveVaultConfig(rawConfig.current, lang))
    // callouts propios: los de Onyx mandan sobre los de los fragmentos de Obsidian
    const own = configCallouts(rawConfig.current?.onyx?.callouts)
    let fromCss: CalloutType[] = []
    try {
      fromCss = (await api.cssSnippets()).flatMap((s) => parseSnippetCallouts(s.css))
    } catch {
      fromCss = []
    }
    setCallouts([...own, ...fromCss.filter((c) => !own.some((o) => o.id === c.id))])
  }, [lang])

  useEffect(() => {
    setConfig(resolveVaultConfig(rawConfig.current, lang))
  }, [lang])

  const showError = useCallback((e: unknown) => setError(errorText(lang, e)), [lang])
  /** La página abierta no se pudo guardar (se reintenta sola); `null`: ya se guardó. */
  const saveErrorText = useRef<string | null>(null)
  const onSaveError = useCallback(
    (e: unknown | null) => {
      if (e === null) {
        closeFailed.current = false
        const shown = saveErrorText.current
        saveErrorText.current = null
        setError((cur) => (cur === shown ? null : cur))
        return
      }
      const name = noteName(selectedRef.current ?? '') ?? ''
      const msg = isCmdError(e, 'read_only') ? t(lang, 'error.saveReadOnly', { name }) : t(lang, 'error.save', { name, msg: errorText(lang, e) })
      saveErrorText.current = msg
      setError(msg)
    },
    [lang],
  )
  useEffect(() => {
    if (!error) return
    const timer = window.setTimeout(() => setError(null), 8000)
    return () => window.clearTimeout(timer)
  }, [error])

  /** El índice de búsqueda terminó (si el evento llegó antes que la UI, se pregunta). */
  const checkIndex = useCallback(() => {
    api
      .indexStatus()
      .then((ready) => ready && setIndexing(false))
      .catch(() => setIndexing(false))
  }, [])

  useEffect(() => {
    ;(async () => {
      try {
        const info = await api.vaultInfo()
        if (info) {
          setVaultRoot(info.root)
          setIndexing(true)
        }
        setVault(info)
        void refreshProjects()
        if (info) {
          const [known] = await Promise.all([refreshNotes(), refreshConfig()])
          restoreTabsRef.current(info.root, known)
        }
      } catch (e) {
        showError(e)
        setVault(null)
      }
    })()
    // solo al arrancar
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Cambios en disco hechos fuera de la app: refresca la lista y avisa a la
  // nota abierta (que solo recarga si no tiene cambios sin guardar).
  useEffect(() => {
    const unlisten = api.onVaultChanged(async (e) => {
      await refreshNotes()
      if (selectedRef.current && e.paths.includes(selectedRef.current)) setReloadSeq((s) => s + 1)
    })
    const unlistenIndex = api.onIndexReady(() => {
      setIndexing(false)
      void refreshNotes()
    })
    // el evento pudo llegar antes de escucharlo
    void unlistenIndex.then(checkIndex)
    return () => {
      unlisten.then((f) => f())
      unlistenIndex.then((f) => f())
    }
  }, [refreshNotes, checkIndex])

  /** Guarda lo pendiente del editor; siempre antes de cambiar de nota o tocar archivos. */
  const flush = useCallback(async () => {
    try {
      await flushRef.current()
    } catch (e) {
      console.error('onyx: error al guardar', e)
    }
  }, [])

  /**
   * Antes de salir de la página abierta: si lo escrito no se pudo guardar
   * (archivo de solo lectura, disco lleno…), la primera vez se queda en ella
   * y lo dice; la segunda sale, para no quedar atrapado (como al cerrar).
   */
  const leaveBlocked = useRef<string | null>(null)
  const leaveNote = useCallback(async () => {
    try {
      await flushRef.current()
    } catch (e) {
      console.error('onyx: error al guardar', e)
      const here = selectedRef.current
      if (here && leaveBlocked.current !== here) {
        leaveBlocked.current = here
        setError(tr('error.saveOnLeave', { name: noteName(here) ?? '' }))
        return false
      }
    }
    leaveBlocked.current = null
    return true
  }, [tr])

  const sync = useSync({ active: !!vault, flush, lang })
  /** Nota en la que se centra el grafo local (la última abierta) */
  const [graphCenter, setGraphCenter] = useState<string | null>(null)
  useEffect(() => {
    if (selected) setGraphCenter(selected)
  }, [selected])
  const [showSync, setShowSync] = useState(false)
  const [showImport, setShowImport] = useState(false)
  /** «Exportar…»: una página (y sus subpáginas) o el proyecto entero */
  const [exportReq, setExportReq] = useState<{ roots: PageNode[]; name: string; project?: boolean } | null>(null)
  // plugins del vault: se cargan al abrirlo (cada uno en su worker)
  const plugins = usePlugins()
  const openLinkRef = useRef<(target: string) => unknown>(() => {})
  /** `openDaily` se define más abajo; los enlaces a una fecha la usan */
  const openDailyRef = useRef<(date?: Date) => Promise<void>>(async () => {})
  pluginHost.env = {
    activePath: () => selectedRef.current,
    openLink: (target) => void openLinkRef.current(target),
    notice: (text) => flash(text),
    touched: (path) => {
      void refreshNotes()
      if (path === selectedRef.current) setReloadSeq((s) => s + 1)
    },
  }
  useEffect(() => {
    if (!vault) return
    void pluginHost.load()
    return () => pluginHost.unloadAll()
  }, [vault])

  // asistente de IA (Ctrl+J, botón en la selección, /ia)
  const aiBridge = useRef<AiBridge | null>(null)
  const registerAi = useCallback((b: AiBridge) => {
    aiBridge.current = b
  }, [])
  const [showAi, setShowAi] = useState(false)
  const [aiConfigured, setAiConfigured] = useState(false)
  useEffect(() => {
    if (!vault) return
    api
      .aiSettings()
      .then((s) => setAiConfigured(s.provider !== 'none'))
      .catch(() => {})
  }, [vault])
  const aiOn = useAiEnabled()
  // otro clic en el mismo icono lo cierra
  editorActions.pickPageIcon = (path, anchor) =>
    setIconPick((prev) => (prev?.target.kind === 'page' && prev.target.path === path ? null : { target: { kind: 'page', path }, anchor }))
  editorActions.openAi = () => {
    if (aiOn) setShowAi(true)
  }

  // actualizaciones: se buscan al abrir Onyx (y al volver a él horas después,
  // que en el móvil es lo mismo); si hay una, sale la ventana de aviso
  const [update, setUpdate] = useState<NewVersion | null>(null)
  /** Se descargó sola: el aviso solo pide reiniciar */
  const [updateReady, setUpdateReady] = useState(false)
  useEffect(() => {
    let last = 0
    const look = async () => {
      const mode = updateMode()
      if (mode === 'off' || document.hidden || Date.now() - last < 6 * 3600_000) return
      last = Date.now()
      const found = await findNewVersion()
      if (!found) return
      // «Instalar solas»: se descarga ya; si no se puede (p. ej. sin permiso de escritura), el aviso de siempre
      const ready = mode === 'auto' && canInstall(found) && (await prepareUpdate(found).then(() => true, () => false))
      // Android: si no hace falta preguntar, se instala al salir de Onyx, sin ventana
      if (ready && found.release && installWhenLeaving()) {
        flash(tr('update.onLeave', { version: found.version }))
        return
      }
      setUpdateReady(ready)
      setUpdate(found)
    }
    const run = () =>
      void look().catch(() => {
        last = 0 // sin internet: se prueba otra vez al volver
      })
    const first = window.setTimeout(() => {
      run()
      window.addEventListener('focus', run)
      document.addEventListener('visibilitychange', run)
    }, 1500)
    return () => {
      window.clearTimeout(first)
      window.removeEventListener('focus', run)
      document.removeEventListener('visibilitychange', run)
    }
    // solo al abrir: flash y tr no cambian de forma que importe
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ── navegación (Atrás/Adelante) y páginas recientes ──────────────────

  const recentKey = vault ? `onyx.recent:${vault.root}` : ''
  const [recent, setRecent] = useState<string[]>([])
  useEffect(() => {
    setRecent(recentKey ? readJson<string[]>(recentKey, []) : [])
  }, [recentKey])
  const remember = useCallback(
    (path: string) =>
      setRecent((prev) => {
        const next = [path, ...prev.filter((p) => p !== path)].slice(0, 30)
        if (recentKey) writeJson(recentKey, next)
        return next
      }),
    [recentKey],
  )

  // Pestañas: cada una recuerda dónde está; la activa sigue a la vista actual.
  const [tabs, setTabs] = useState<Tab[]>(() => [{ id: 1, view: 'home', path: null, tag: null }])
  const tabsRef = useRef(tabs)
  tabsRef.current = tabs
  const [activeTab, setActiveTabState] = useState(1)
  const activeTabRef = useRef(1)
  const tabSeq = useRef(1)
  /** Vuelve a abrir las pestañas que tenía el proyecto (se define más abajo) */
  const restoreTabsRef = useRef<(root: string, known: string[]) => void>(() => {})
  const setActiveTab = useCallback((id: number) => {
    activeTabRef.current = id
    setActiveTabState(id)
  }, [])

  // El historial vive también en el del webview (`history.pushState`): así
  // Atrás/Adelante del ratón y Alt+flechas, que el webview ya entiende, mueven
  // el de la app (llega un `popstate`). Cada sitio lleva un id.
  // Cada pestaña tiene su historial: el de la activa es `nav`; los de las
  // demás esperan en `tabNavs`. Del webview solo se usa hacia dónde se movió
  // (cada sitio lleva su posición, `i`): así sirve para cualquier pestaña.
  const [nav, setNav] = useState<Nav>(() => ({ stack: [newLoc({ view: 'home', path: null, tag: null })], at: 0 }))
  const navRef = useRef(nav)
  navRef.current = nav
  const tabNavs = useRef(new Map<number, Nav>())
  /** Posición en el historial del webview y la última que hay hacia delante */
  const web = useRef({ at: 0, top: 0 })
  const setNavNow = useCallback((n: Nav) => {
    navRef.current = n
    setNav(n)
  }, [])
  useEffect(() => {
    try {
      history.replaceState({ onyx: navRef.current.stack[0].id, i: 0 }, '')
    } catch {
      // sin historial (no debería pasar): solo los botones de la barra
    }
  }, [])
  /**
   * Página más honda de la ruta actual: al volver (Atrás, o un clic en la
   * ruta) a una de sus páginas padre, la ruta la sigue mostrando, tenue.
   */
  const [trail, setTrail] = useState<string | null>(null)
  const apply = useCallback(
    (loc: Loc) => {
      setView(loc.view)
      setSelected(loc.path)
      setActiveTag(loc.tag)
      if (loc.view === 'note' && loc.path) remember(loc.path)
    },
    [remember],
  )
  const go = useCallback(
    async (target: Omit<Loc, 'id'>) => {
      setNavOpen(false)
      setPageMenu(null)
      if (!(await leaveNote())) return
      const n = navRef.current
      const cur = n.stack[n.at]
      if (cur && cur.view === target.view && cur.path === target.path && cur.tag === target.tag) {
        apply(cur)
        return
      }
      const loc = newLoc(target)
      apply(loc)
      const stack = [...n.stack.slice(0, n.at + 1), loc]
      setNavNow({ stack, at: stack.length - 1 })
      try {
        const i = web.current.at + 1
        history.pushState({ onyx: loc.id, i }, '')
        web.current = { at: i, top: i }
      } catch {
        // sin historial del webview
      }
    },
    [leaveNote, apply, setNavNow],
  )
  /** Historial nuevo (otro proyecto): empieza en Inicio. */
  const resetNav = useCallback(() => {
    // otro proyecto: una sola pestaña, en Inicio
    closedTabs.current = []
    tabNavs.current.clear()
    tabSeq.current += 1
    setTabs([{ id: tabSeq.current, view: 'home', path: null, tag: null }])
    setActiveTab(tabSeq.current)
    const next = { stack: [newLoc({ view: 'home', path: null, tag: null })], at: 0 }
    setNavNow(next)
    web.current.top = web.current.at
    try {
      history.replaceState({ onyx: next.stack[0].id, i: web.current.at }, '')
    } catch {
      // sin historial del webview
    }
  }, [setActiveTab, setNavNow])
  /** Se mueve `delta` sitios en el historial de la pestaña activa. */
  const move = useCallback(
    async (delta: number) => {
      const n = navRef.current
      const at = Math.max(0, Math.min(n.stack.length - 1, n.at + delta))
      if (at === n.at) return
      if (!(await leaveNote())) return
      apply(n.stack[at])
      setNavNow({ ...navRef.current, at })
    },
    [leaveNote, apply, setNavNow],
  )
  /**
   * Atrás (-1) / Adelante (+1): por el historial del webview si tiene hacia
   * dónde (lo sigue el `popstate`); si no (otra pestaña tiene más), aquí.
   */
  const step = useCallback(
    (delta: number) => {
      const n = navRef.current
      if (!n.stack[n.at + delta]) return
      const w = web.current
      if (delta < 0 ? w.at > 0 : w.at < w.top) history.go(delta)
      else void move(delta)
    },
    [move],
  )
  const navOpenRef = useRef(navOpen)
  navOpenRef.current = navOpen
  // Móvil: deslizar desde el borde izquierdo abre las páginas; hacia la
  // izquierda, las cierra (como el cajón de cualquier app de Android)
  useEffect(() => {
    if (!narrow || !isMobile()) return
    let start: { x: number; y: number; open: boolean } | null = null
    const down = (e: TouchEvent) => {
      const t = e.touches[0]
      if (e.touches.length !== 1 || !t) return
      const open = navOpenRef.current
      start = open || t.clientX < 24 ? { x: t.clientX, y: t.clientY, open } : null
    }
    const up = (e: TouchEvent) => {
      const t = e.changedTouches[0]
      // se estaba llevando una página del cajón con el dedo (Sidebar)
      if (document.body.dataset.rowDrag) start = null
      if (!start || !t) return
      const dx = t.clientX - start.x
      const dy = Math.abs(t.clientY - start.y)
      if (dy < Math.abs(dx) * 0.7) {
        if (!start.open && dx > 60) setNavOpen(true)
        else if (start.open && dx < -60) setNavOpen(false)
      }
      start = null
    }
    window.addEventListener('touchstart', down, { passive: true })
    window.addEventListener('touchend', up, { passive: true })
    return () => {
      window.removeEventListener('touchstart', down)
      window.removeEventListener('touchend', up)
    }
  }, [narrow])
  const backRef = useRef({ move, flush })
  backRef.current = { move, flush }
  // Botón Atrás de Android: primero cierra lo que esté encima (barra lateral,
  // diálogo, menú); si no, vuelve a la página anterior; si no queda nada,
  // guarda y sale. Sin esto, con un diálogo abierto se navegaba por debajo.
  useEffect(() => {
    if (!isMobile()) return
    const closeTopLayer = (): boolean => {
      const shown = (el: Element) => (el as HTMLElement).offsetParent !== null || getComputedStyle(el).position === 'fixed'
      const layers = [...document.querySelectorAll('.dialog-overlay, [role="dialog"], [role="menu"], .slash-menu, .suggest-menu, .context-menu')].filter(shown)
      // un menú abierto desde el cajón está encima de él: se cierra antes
      if (!layers.length) {
        if (!navOpenRef.current) return false
        setNavOpen(false)
        return true
      }
      // los menús y casi todos los diálogos se cierran con Escape
      const focus = document.activeElement instanceof HTMLElement ? document.activeElement : document.body
      focus.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))
      // los que no, como al tocar fuera (el fondo del diálogo)
      const overlay = [...document.querySelectorAll<HTMLElement>('.dialog-overlay')].pop()
      if (overlay) {
        window.setTimeout(() => {
          if (!overlay.isConnected) return
          for (const type of ['mousedown', 'click']) overlay.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }))
        }, 60)
      }
      return true
    }
    // Un solo oyente en toda la sesión: darlo de baja y de alta al navegar
    // (cambian `move` y `flush`) dejaba a veces Atrás sin nadie que lo
    // atendiera (las altas y bajas de Tauri son asíncronas y se cruzaban).
    const registered = onBackButtonPress(() => {
      if (closeTopLayer()) return
      if (navRef.current.at > 0) return void backRef.current.move(-1)
      void backRef.current.flush().then(() => {
        // Android: al fondo (se abre al instante al volver); si no, salir
        const bridge = (window as { OnyxAndroid?: { toBackground?(): void } }).OnyxAndroid
        if (bridge?.toBackground) bridge.toBackground()
        else void exitApp(0)
      })
    }).catch(() => null)
    return () => {
      void registered.then((l) => l?.unregister())
    }
  }, [])

  const popCount = useRef(0)
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      popCount.current++
      const i = (e.state as { i?: number } | null)?.i
      if (typeof i !== 'number') return
      const delta = i - web.current.at
      web.current.at = i
      if (delta) void move(delta)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [move])
  // Botones laterales del ratón y Alt+flechas: si el webview no navega por
  // su cuenta (no llega `popstate` enseguida), se navega desde aquí.
  useEffect(() => {
    const later = (delta: number) => {
      const before = popCount.current
      window.setTimeout(() => {
        if (popCount.current === before) step(delta)
      }, 90)
    }
    const onMouse = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return
      e.preventDefault()
      if (e.type === 'mouseup') later(e.button === 3 ? -1 : 1)
    }
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
      if (document.querySelector('.loose-view')) return
      e.preventDefault()
      e.stopPropagation()
      later(e.key === 'ArrowLeft' ? -1 : 1)
    }
    window.addEventListener('mousedown', onMouse, true)
    window.addEventListener('mouseup', onMouse, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousedown', onMouse, true)
      window.removeEventListener('mouseup', onMouse, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [step])

  const selectNote = useCallback(
    async (path: string | null) => {
      if (path === selectedRef.current && view === 'note') {
        setNavOpen(false)
        return
      }
      await go(path ? { view: 'note', path, tag: null } : { view: 'home', path: null, tag: null })
    },
    [go, view],
  )

  // ── archivos .md sueltos (abiertos con Onyx, sin proyecto; ver loose.rs) ──
  const [loose, setLoose] = useState<LooseTab[]>([])
  const [looseActive, setLooseActive] = useState(0)
  const receiveLoose = useCallback(
    (targets: LooseTarget[]) => {
      const free = targets.filter((t): t is LooseTab => t.id !== null)
      // del proyecto abierto: se abre dentro de él, con sus enlaces y búsqueda
      const inside = targets.find((t) => t.vault_rel)
      if (inside?.vault_rel && !free.length) void selectNote(inside.vault_rel)
      if (!free.length) return
      setLoose((list) => [...list, ...free.filter((f) => !list.some((l) => l.id === f.id))])
      setLooseActive(free[free.length - 1].id)
    },
    [selectNote],
  )
  const booted = vault !== undefined
  useEffect(() => {
    if (!booted) return
    const take = () => void api.loosePending().then(receiveLoose).catch(() => {})
    take()
    const off = api.onLooseOpen(take)
    return () => void off.then((f) => f()).catch(() => {})
  }, [booted, receiveLoose])
  // un .md soltado en la ventana, fuera de una página abierta (en ella se adjunta)
  useEffect(() => {
    if (isMobile()) return
    let unlisten: (() => void) | null = null
    let alive = true
    api
      .onFileDrop((e) => {
        if (e.type !== 'drop') return
        const md = e.paths.filter((p) => /\.(md|markdown)$/i.test(p))
        if (!md.length || md.length !== e.paths.length) return
        const over = document.elementFromPoint(e.x, e.y)
        if (over?.closest('.editor-wrap:not(.loose-editor)') && !document.querySelector('.loose-view')) return
        void api.looseOpenDropped(md).then(receiveLoose).catch(() => {})
      })
      .then((f) => (alive ? (unlisten = f) : f()))
      .catch(() => {})
    return () => {
      alive = false
      unlisten?.()
    }
  }, [receiveLoose])
  const pickLoose = useCallback(() => void api.loosePick().then(receiveLoose).catch(showError), [receiveLoose, showError])
  // un archivo soltado donde nadie lo recoge no debe hacer navegar al webview
  // (en Windows el arrastre nativo va apagado y WebView2 abriría el archivo en
  // lugar de la interfaz); allí, además, se dice cómo abrir un .md suelto
  useEffect(() => {
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
    const over = (e: DragEvent) => {
      if (hasFiles(e) && !e.defaultPrevented) {
        e.preventDefault()
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'
      }
    }
    const drop = (e: DragEvent) => {
      if (!hasFiles(e) || e.defaultPrevented) return
      e.preventDefault()
      const md = [...(e.dataTransfer?.files ?? [])].some((f) => /\.(md|markdown)$/i.test(f.name))
      if (md && /Windows/.test(navigator.userAgent) && !isMobile()) {
        flash(tr('loose.dropHint'), { label: tr('loose.openFile'), run: pickLoose })
      }
    }
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
    }
  }, [flash, tr, pickLoose])
  const closeLoose = useCallback((id: number) => {
    void api.looseClose(id).catch(() => {})
    setLoose((list) => {
      const next = list.filter((f) => f.id !== id)
      setLooseActive((a) => (a === id ? (next[next.length - 1]?.id ?? 0) : a))
      return next
    })
  }, [])
  const looseLayer = loose.length ? (
    <LooseView
      files={loose}
      active={looseActive}
      onActivate={setLooseActive}
      onClose={closeLoose}
      onOpenMore={isMobile() ? undefined : pickLoose}
      projectName={vault ? config.project.name || projectName(vault.root) : null}
      lang={lang}
      tr={tr}
    />
  ) : null

  // ── pestañas ──────────────────────────────────────────────────────────

  // la pestaña activa sigue a lo que se ve
  useEffect(() => {
    setTabs((ts) =>
      ts.map((t) =>
        t.id !== activeTabRef.current || (t.view === view && t.path === selected && t.tag === activeTag) ? t : { ...t, view, path: selected, tag: activeTag },
      ),
    )
  }, [view, selected, activeTag])

  /**
   * Deja delante la pestaña `t` con su historial (o uno nuevo que empieza
   * donde está). El de la que estaba delante se guarda antes.
   */
  const showTab = useCallback(
    async (t: Tab) => {
      setNavOpen(false)
      setPageMenu(null)
      await flush()
      // la página ya no existe (borrada fuera): Inicio
      const gone = t.view === 'note' && t.path && !filesRef.current.includes(t.path)
      const target = gone ? { view: 'home' as const, path: null, tag: null } : { view: t.view, path: t.path, tag: t.tag }
      let n = tabNavs.current.get(t.id)
      tabNavs.current.delete(t.id)
      const cur = n?.stack[n.at]
      if (!n || !cur || cur.view !== target.view || cur.path !== target.path || cur.tag !== target.tag) {
        const loc = newLoc(target)
        n = n ? { stack: [...n.stack.slice(0, n.at + 1), loc], at: n.at + 1 } : { stack: [loc], at: 0 }
      }
      apply(n.stack[n.at])
      setNavNow(n)
    },
    [flush, apply, setNavNow],
  )
  /** Guarda el historial de la pestaña activa (antes de dejarla). */
  const parkNav = useCallback(() => {
    tabNavs.current.set(activeTabRef.current, navRef.current)
  }, [])
  /** Pestaña nueva junto a la activa, en `target`, con su propio historial. */
  const addTab = useCallback(
    (target: Omit<Loc, 'id'>) => {
      parkNav()
      const tab: Tab = { id: ++tabSeq.current, ...target }
      setTabs((ts) => {
        const i = ts.findIndex((t) => t.id === activeTabRef.current)
        return [...ts.slice(0, i + 1), tab, ...ts.slice(i + 1)]
      })
      setActiveTab(tab.id)
      void showTab(tab)
    },
    [setActiveTab, showTab, parkNav],
  )
  const switchTab = useCallback(
    (id: number) => {
      const t = tabsRef.current.find((x) => x.id === id)
      if (!t || id === activeTabRef.current) return
      parkNav()
      setActiveTab(id)
      void showTab(t)
    },
    [setActiveTab, showTab, parkNav],
  )
  const closeTab = useCallback(
    (id: number) => {
      const ts = tabsRef.current
      const i = ts.findIndex((t) => t.id === id)
      if (i < 0 || ts.length === 1) return
      const rest = ts.filter((t) => t.id !== id)
      const active = id === activeTabRef.current
      const nav = active ? navRef.current : tabNavs.current.get(id)
      tabNavs.current.delete(id)
      closedTabs.current = [...closedTabs.current.slice(-19), { tab: ts[i], at: i, nav }]
      setTabs(rest)
      if (active) {
        const next = rest[Math.min(i, rest.length - 1)]
        setActiveTab(next.id)
        void showTab(next)
      }
    },
    [setActiveTab, showTab],
  )
  // cada proyecto recuerda sus pestañas (si eran dos o más, vuelven al abrirlo)
  const tabsRoot = useRef<string | null>(null)
  const restoreTabs = useCallback(
    (root: string, known: string[]) => {
      tabsRoot.current = root
      // Ajustes › General › «Al abrir un proyecto»: lo último que había abierto, o Inicio
      if (readJson<'last' | 'home'>('onyx.startup', 'last') === 'home') return
      const saved = readJson<{ tabs?: Omit<Tab, 'id'>[]; active?: number } | null>(`onyx.tabs:${root}`, null)
      const exists = new Set(known)
      let list = (saved?.tabs ?? []).filter((t) => t && (t.view !== 'note' || (t.path && exists.has(t.path))))
      // en el móvil no hay pestañas: solo la que estaba delante
      if (isMobile() && list.length) list = [list[Math.min(Math.max(saved?.active ?? 0, 0), list.length - 1)]]
      if (!list.length) return
      const restored = list.map((t) => ({ id: ++tabSeq.current, view: t.view, path: t.path ?? null, tag: t.tag ?? null }))
      setTabs(restored)
      const act = restored[isMobile() ? 0 : Math.min(Math.max(saved?.active ?? 0, 0), restored.length - 1)]
      setActiveTab(act.id)
      void go({ view: act.view, path: act.path, tag: act.tag })
    },
    [go, setActiveTab],
  )
  restoreTabsRef.current = restoreTabs
  useEffect(() => {
    const root = tabsRoot.current
    if (!root || root !== vault?.root) return
    writeJson(`onyx.tabs:${root}`, {
      tabs: tabs.map(({ view, path, tag }) => ({ view, path, tag })),
      active: Math.max(0, tabs.findIndex((t) => t.id === activeTab)),
    })
  }, [tabs, activeTab, vault])

  /** Ctrl+Mayús+T: vuelve la última pestaña cerrada, en su sitio. */
  const closedTabs = useRef<{ tab: Tab; at: number; nav?: Nav }[]>([])
  const reopenTab = useCallback(() => {
    const last = closedTabs.current.pop()
    if (!last) return
    parkNav()
    const tab = { ...last.tab, id: ++tabSeq.current }
    // vuelve con su historial
    if (last.nav) tabNavs.current.set(tab.id, last.nav)
    setTabs((ts) => [...ts.slice(0, last.at), tab, ...ts.slice(last.at)])
    setActiveTab(tab.id)
    void showTab(tab)
  }, [setActiveTab, showTab, parkNav])

  /** Abre `path` en una pestaña nueva (Ctrl+clic, clic central, menú). */
  const openInTab = useCallback(
    (path: string) => {
      if (isMobile()) return void selectNote(path)
      addTab({ view: 'note', path, tag: null })
    },
    [addTab, selectNote],
  )

  // ── proyectos ─────────────────────────────────────────────────────────

  /** Abre `open()` como proyecto actual (elegido, creado o recién clonado). */
  const switchVault = useCallback(
    async (open: () => Promise<VaultInfo>, errorKey: 'error.vaultOpen' | 'error.vaultClone'): Promise<boolean> => {
      try {
        await flush()
        const info = await open()
        setVaultRoot(info.root)
        setSelected(null)
        setView('home')
        resetNav()
        setFilesOpen(false)
        setVault(info)
        setIndexing(true)
        const [known] = await Promise.all([refreshNotes(), refreshConfig(), refreshProjects()])
        restoreTabsRef.current(info.root, known)
        checkIndex()
        setError(null)
        return true
      } catch (e) {
        setError(tr(errorKey, { msg: errorText(lang, e) }))
        return false
      }
    },
    [refreshNotes, refreshConfig, refreshProjects, checkIndex, tr, lang, flush, resetNav],
  )

  const chooseVault = useCallback(async () => {
    const dir = await api.chooseVaultFolder()
    if (dir) await switchVault(() => api.openVault(dir), 'error.vaultOpen')
  }, [switchVault])

  /** Proyecto nuevo; con `importFrom`, se llena con ese export de Notion (en su raíz). */
  const createVault = useCallback(
    async (parent: string, name: string, importFrom?: string | null, guide?: boolean) => {
      let folder = name
      const ok = await switchVault(async () => {
        const info = await api.createVault(parent, name)
        folder = projectName(info.root)
        return info
      }, 'error.vaultOpen')
      if (ok && folder !== name.trim() && /^.+ \d+$/.test(folder)) flash(tr('project.nameTaken', { name: name.trim(), folder }))
      if (ok && guide) {
        try {
          const { title, body } = firstStepsNote(lang, isMobile())
          const path = await api.createNote(title, title, '', body)
          await refreshNotes()
          await selectNote(path)
        } catch (e) {
          showError(e)
        }
      }
      if (ok && importFrom) {
        try {
          const r = await api.importNotion(importFrom, '')
          await refreshNotes()
          flash(tr('import.doneProject', { notes: r.notes, bases: r.bases, files: r.files }))
        } catch (e) {
          showError(e)
        }
      }
      return ok
    },
    [switchVault, refreshNotes, selectNote, flash, tr, showError, lang],
  )

  /** Otro equipo: clona el proyecto de GitHub (u otro remoto). */
  const cloneVault = useCallback(
    (url: string, parent: string) => switchVault(() => api.cloneVault(url, parent), 'error.vaultClone'),
    [switchVault],
  )

  /** Página recién creada sin título: abre con el cursor en el título */
  const [fresh, setFresh] = useState<string | null>(null)
  const newNote = useCallback(
    async (title?: string, dir = '', content?: string, open = true) => {
      try {
        const untitled = tr('note.untitled')
        const path = await api.createNote(title ?? untitled, untitled, dir, content)
        if (title === undefined) setFresh(path)
        await refreshNotes()
        if (open) await selectNote(path)
        return path
      } catch (e) {
        showError(e)
        return null
      }
    },
    [refreshNotes, selectNote, tr, showError],
  )

  /** `[[wikilink]]`: abre la nota; si no existe, la crea (como Obsidian). */
  /** Sitio de la nota al que lleva un enlace (`#^id`, `#Título`): el editor va ahí al abrirse */
  const [anchor, setAnchor] = useState<{ path: string; sub: string; seq: number } | null>(null)
  const openLink = useCallback(
    async (target: string, newTab = false) => {
      const [rawFile, sub] = splitWikiTarget(target)
      const file = rawFile.trim()
      const from = selectedRef.current ?? ''
      // `[[#^id]]`: un sitio de la propia nota
      if (!file) {
        if (from && sub.trim()) setAnchor({ path: from, sub, seq: ++anchorSeq })
        return
      }
      const found = resolveWiki(from, file, files)
      if (found) {
        if (/\.(md|base|pdf)$/i.test(found)) {
          if (newTab && found !== from) openInTab(found)
          else await selectNote(found)
          if (sub.trim() && /\.md$/i.test(found)) setAnchor({ path: found, sub, seq: ++anchorSeq })
        } else {
          // un .docx, .zip…: con su programa
          void api.openVaultFile(found).catch(showError)
        }
        return
      }
      // una fecha (`@mañana`) cuya nota del diario aún no existe: se crea con su plantilla
      const cfg = config
      if (cfg.sidebar.journal && (!cfg.daily.folder || file.startsWith(`${cfg.daily.folder}/`))) {
        const day = dateOfDailyNote(`${file}.md`, cfg.daily, lang)
        if (day) {
          await openDailyRef.current(day)
          return
        }
      }
      await newNote(file.split('/').pop() ?? file)
    },
    [files, selectNote, newNote, showError, config, lang, openInTab],
  )
  openLinkRef.current = openLink

  // Cierre de la app: lo pendiente se guarda solo (unos segundos como mucho);
  // mientras tanto la barra de título dice «Guardando…» y luego se cierra.
  // Si no se pudo guardar, no se cierra (se dice por qué); cerrar otra vez
  // sí sale, para no quedar atrapado.
  const [closing, setClosing] = useState(false)
  useEffect(() => {
    const unlistenP = win.onCloseRequested(async (event) => {
      event.preventDefault()
      setClosing(true)
      try {
        if (!closeFailed.current) {
          let timer = 0
          await Promise.race([
            flushRef.current(),
            new Promise((_, reject) => {
              timer = window.setTimeout(() => reject(new Error(tr('error.saveSlow'))), 15000)
            }),
          ]).finally(() => window.clearTimeout(timer))
        }
      } catch (e) {
        closeFailed.current = true
        setClosing(false)
        setError(tr('error.saveOnClose', { msg: errorText(lang, e) }))
        return
      }
      await installOnClose().catch(() => {})
      await win.destroy()
    })
    return () => {
      unlistenP.then((f) => f())
    }
  }, [tr, lang])

  // Al pasar a segundo plano (Android puede cerrar la app sin avisar) o al
  // dejar la ventana: lo pendiente se guarda ya, sin esperar al autoguardado.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flush()
    }
    const onBlur = () => void flush()
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', onBlur)
    window.addEventListener('blur', onBlur)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', onBlur)
      window.removeEventListener('blur', onBlur)
    }
  }, [flush])

  /** Última edición de la página abierta (para «Editado hace…»). */
  const [editedAt, setEditedAt] = useState<number | null>(null)
  const lastStatus = useRef<EditorStatus>('saved')
  useEffect(() => {
    if (editorStatus === 'saved' && lastStatus.current === 'saving') setEditedAt(Date.now())
    lastStatus.current = editorStatus
  }, [editorStatus])
  useEffect(() => {
    const updated = selected ? notes.find((n) => n.path === selected)?.updated : null
    setEditedAt(updated ? Date.parse(updated) : null)
    // solo al cambiar de página: la lista se refresca tras cada guardado
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected])

  /** Favoritas (en la configuración del proyecto: viajan con la sincronización). */
  const saveFavorites = useCallback(
    async (next: string[]) => {
      try {
        await api.writeVaultConfig('onyx', { favorites: next })
        await refreshConfig()
      } catch (e) {
        showError(e)
      }
    },
    [refreshConfig, showError],
  )
  const toggleFavorite = useCallback(
    (path: string) => {
      const favs = config.favorites
      void saveFavorites(favs.includes(path) ? favs.filter((p) => p !== path) : [...favs, path])
    },
    [config.favorites, saveFavorites],
  )

  /** Tras mover/renombrar: la nota abierta sigue abierta en su ruta nueva. */
  const followMove = useCallback(
    (out: MoveOutcome) => {
      const fix = (p: string | null) => (p ? (out.moved.find((m) => m.from === p)?.to ?? p) : p)
      if (config.favorites.some((f) => out.moved.some((m) => m.from === f))) void saveFavorites(config.favorites.map((f) => fix(f) ?? f))
      if (config.sections.some((s) => s.items.some((i) => out.moved.some((m) => m.from === i)))) {
        void api
          .writeVaultConfig('onyx', { sections: config.sections.map((s) => ({ ...s, items: s.items.map((i) => fix(i) ?? i) })) })
          .then(refreshConfig)
          .catch(showError)
      }
      const fixNav = (n: Nav): Nav => ({ ...n, stack: n.stack.map((l) => ({ ...l, path: fix(l.path) })) })
      setNavNow(fixNav(navRef.current))
      for (const [id, n] of tabNavs.current) tabNavs.current.set(id, fixNav(n))
      setTabs((ts) => ts.map((t) => ({ ...t, path: fix(t.path) })))
      setRecent((prev) => {
        const next = prev.map((p) => fix(p) ?? p)
        if (recentKey) writeJson(recentKey, next)
        return next
      })
      const current = selectedRef.current
      if (!current) return
      const moved = out.moved.find((m) => m.from === current)
      if (moved) setSelected(moved.to)
      else if (out.updated.includes(current)) setReloadSeq((s) => s + 1)
    },
    [recentKey, config.favorites, config.sections, saveFavorites, refreshConfig, setNavNow, showError],
  )

  /** Devuelve cosas de la papelera a su sitio (Deshacer, vista de la papelera). */
  const restoreTrash = useCallback(
    async (names: string[]) => {
      try {
        const paths = await api.restoreTrash(names)
        await refreshNotes()
        flash(tr('trash.restored', { n: paths.length }))
        return paths
      } catch (e) {
        showError(e)
        return []
      }
    },
    [refreshNotes, flash, tr, showError],
  )

  /**
   * Borra páginas (y sus subpáginas) moviéndolas a la papelera; se puede
   * deshacer. Con `keepChildren`, las subpáginas suben un nivel y solo se
   * borra la página.
   */
  const deletePages = useCallback(
    async (nodes: PageNode[], keepChildren = false) => {
      if (nodes.length === 0) return
      // una página dentro de otra que también se borra ya va con ella
      const roots = nodes.filter((n) => !nodes.some((o) => o !== n && o.folder && (n.path ?? n.folder ?? '').startsWith(`${o.folder}/`)))
      try {
        await flush()
        const current = selectedRef.current
        const gone = (p: string) =>
          roots.some((node) => p === node.path || (!keepChildren && !!node.folder && p.startsWith(`${node.folder}/`)))
        if (current && gone(current)) await go({ view: 'home', path: null, tag: null })
        // la página y su carpeta van juntas: se restauran juntas
        const group = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
        const trashed: string[] = []
        for (const node of roots) {
          const inside = node.path && node.folder === dirOf(node.path)
          if (keepChildren && node.folder) {
            // las subpáginas salen de la carpeta, a donde está la página
            const up = inside ? dirOf(node.folder) : node.path ? dirOf(node.path) : dirOf(node.folder)
            const folder = node.folder
            const moves = (await api.listFiles())
              .filter((f) => f.startsWith(`${folder}/`) && f !== node.path)
              .map((f): [string, string] => [f, up ? `${up}/${f.slice(folder.length + 1)}` : f.slice(folder.length + 1)])
            if (moves.length) await api.relocateNotes(moves)
          }
          if (node.path && !inside) trashed.push(await api.deleteNote(node.path, group))
          else if (node.path && keepChildren) trashed.push(await api.trashPath(node.folder!, group))
          if (node.folder && !keepChildren) trashed.push(await api.trashPath(node.folder, group))
        }
        await refreshNotes()
        const names = trashed.map((t) => t.replace(/^\.trash\//, ''))
        const label = roots.length === 1 ? tr('tree.trashed', { name: roots[0].name }) : tr('tree.trashedMany', { n: roots.length })
        flash(label, {
          label: tr('trash.undo'),
          run: () =>
            void restoreTrash(names).then((paths) => {
              if (current && gone(current) && paths.length) void selectNote(current)
            }),
        })
      } catch (e) {
        showError(e)
      }
    },
    [refreshNotes, showError, flush, go, flash, tr, restoreTrash, selectNote],
  )

  /**
   * Pide confirmación antes de mandar a la papelera (Supr, menú, comando).
   * Una página con subpáginas puede irse con ellas o sola (suben un nivel).
   */
  const requestDelete = useCallback(
    (node: PageNode) => {
      const subpages = countPages(node.children)
      // una sola página: va a la papelera y el aviso deja deshacerlo
      if (subpages === 0 && node.path) return void deletePages([node])
      setConfirmReq({
        title: tr('tree.deleteTitle', { name: node.name }),
        body: subpages > 0 ? tr('tree.confirmDeleteWithChildren', { n: subpages }) : tr('tree.deleteBody'),
        confirm: subpages > 0 ? tr('tree.deleteAll', { n: subpages }) : tr('menu.delete'),
        cancel: tr('rename.cancel'),
        danger: true,
        onConfirm: () => void deletePages([node]),
        ...(subpages > 0 && node.path ? { alternative: { label: tr('tree.deleteOnlyParent'), run: () => void deletePages([node], true) } } : {}),
      })
    },
    [tr, deletePages],
  )

  /** Varias páginas elegidas en la barra lateral (Ctrl/Mayús + clic). */
  const requestDeleteMany = useCallback(
    (nodes: PageNode[]) => {
      if (nodes.length === 1) return requestDelete(nodes[0])
      const subpages = nodes.reduce((n, node) => n + countPages(node.children), 0)
      setConfirmReq({
        title: tr('tree.deleteManyTitle', { n: nodes.length }),
        body: subpages > 0 ? tr('tree.confirmDeleteWithChildren', { n: subpages }) : tr('tree.deleteBody'),
        confirm: tr('menu.delete'),
        cancel: tr('rename.cancel'),
        danger: true,
        onConfirm: () => void deletePages(nodes),
      })
    },
    [tr, deletePages, requestDelete],
  )

  /**
   * Cambia el título (= nombre del archivo) y reescribe los enlaces del
   * vault. Devuelve false si no se pudo (p. ej. el nombre ya existe).
   */
  const renameNote = useCallback(
    async (path: string, newTitle: string): Promise<boolean> => {
      try {
        await flush()
        const out = await api.renameNote(path, newTitle)
        followMove(out)
        await refreshNotes()
        return true
      } catch (e) {
        if (!isCmdError(e, 'exists')) showError(e)
        return false
      }
    },
    [refreshNotes, showError, flush, followMove],
  )

  const movePage = useCallback(
    async (path: string, toDir: string) => {
      try {
        await flush()
        const out = await api.movePage(path, toDir)
        followMove(out)
        await refreshNotes()
        return out.moved.find((m) => m.from === path)?.to ?? path
      } catch (e) {
        if (isCmdError(e, 'exists')) flash(tr('error.exists'))
        else showError(e)
        return null
      }
    },
    [flush, followMove, refreshNotes, showError, flash, tr],
  )

  /** Icono de una página que no está abierta (menú del árbol): directo al frontmatter. */
  const setIconOf = useCallback(
    async (path: string, icon: PageIconData | null) => {
      setIcons((prev) => {
        const next = new Map(prev)
        if (icon) next.set(path, icon)
        else next.delete(path)
        return next
      })
      try {
        if (selectedRef.current === path) await flush()
        await api.setProperty(path, 'icon', icon?.icon ?? null, !icon)
        await api.setProperty(path, 'iconColor', icon?.color ?? null, !icon?.color)
        if (selectedRef.current === path) setReloadSeq((s) => s + 1)
      } catch (e) {
        showError(e)
      }
    },
    [flush, showError],
  )

  /** Guarda una parte de la configuración del proyecto y la vuelve a leer. */
  const saveOnyx = useCallback(
    async (patch: Record<string, unknown>) => {
      try {
        await api.writeVaultConfig('onyx', patch)
        await refreshConfig()
      } catch (e) {
        showError(e)
      }
    },
    [refreshConfig, showError],
  )

  /** Copia de una página junto a ella («Nota (copia)»), con sus propiedades, y la abre. */
  const duplicatePage = useCallback(
    async (path: string) => {
      try {
        if (selectedRef.current === path) await flush()
        const raw = await api.readText(path)
        const title = noteName(path)
        const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
        const copy = await api.createNote(tr('page.copyOf', { name: title }), title, dir, raw)
        await refreshNotes()
        await selectNote(copy)
        flash(tr('page.duplicated', { name: noteName(copy) }))
      } catch (e) {
        showError(e)
      }
    },
    [flush, refreshNotes, selectNote, flash, showError, tr],
  )

  /** Mueve varias páginas a la vez (una tras otra: cada una reescribe enlaces). */
  const movePages = useCallback(
    async (paths: string[], toDir: string) => {
      for (const p of paths) await movePage(p, toDir)
    },
    [movePage],
  )

  /** «Mover a…»: mueve y avisa dónde, con «Deshacer» (vuelven a su carpeta). */
  const moveWithUndo = useCallback(
    async (paths: string[], toDir: string) => {
      const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')
      const done: { to: string; from: string }[] = []
      for (const p of paths) {
        const to = await movePage(p, toDir)
        if (to && to !== p) done.push({ to, from: dirOf(p) })
      }
      if (!done.length) return
      const where = toDir ? (noteName(`${toDir}.md`) ?? toDir) : tr('move.root')
      flash(done.length === 1 ? tr('move.done', { name: noteName(done[0].to), where }) : tr('move.doneMany', { n: done.length, where }), {
        label: tr('trash.undo'),
        run: () =>
          void (async () => {
            for (const d of done) await movePage(d.to, d.from)
          })(),
      })
    },
    [movePage, flash, tr],
  )

  /** Orden propio de las páginas de una carpeta (arrastrando en la barra lateral). */
  const reorderPages = useCallback(
    async (dir: string, names: string[], move: string[] = []) => {
      for (const p of move) await movePage(p, dir)
      await saveOnyx({ order: { ...config.order, [dir]: names } })
    },
    [movePage, saveOnyx, config.order],
  )

  /** Icono de una carpeta (en la configuración: las carpetas no tienen frontmatter). */
  const setFolderIcon = useCallback(
    (folder: string, icon: IconChoice | null) => {
      const next = { ...config.folderIcons }
      if (icon) next[folder] = icon
      else delete next[folder]
      const raw = Object.fromEntries(Object.entries(next).map(([k, v]) => [k, { icon: v.icon, ...(v.color ? { iconColor: v.color } : {}) }]))
      void saveOnyx({ folderIcons: raw })
    },
    [config.folderIcons, saveOnyx],
  )

  /** Nombre visible e icono del proyecto (`project` en su configuración). */
  const saveProject = useCallback(
    async (patch: { name?: string | null; icon?: IconChoice | null; description?: string | null }) => {
      const cur = config.project
      const name = patch.name !== undefined ? patch.name : cur.name
      const icon = patch.icon !== undefined ? patch.icon : cur.icon
      const description = patch.description !== undefined ? patch.description : cur.description
      await saveOnyx({
        project: {
          ...(name ? { name } : {}),
          ...(icon ? { icon: icon.icon, ...(icon.color ? { iconColor: icon.color } : {}) } : {}),
          ...(description ? { description } : {}),
        },
      })
      void refreshProjects()
    },
    [config.project, saveOnyx, refreshProjects],
  )

  /**
   * Nombre nuevo del proyecto: se guarda en su configuración y su carpeta se
   * renombra igual (el proyecto se vuelve a abrir en la ruta nueva).
   */
  const renameProject = useCallback(
    async (name: string) => {
      const wanted = name.trim()
      const root = vault?.root
      if (!root || projectName(root) === wanted) {
        await saveProject({ name: wanted })
        return
      }
      // primero la carpeta; si ya había otra con ese nombre queda «Nombre 2»
      // y el proyecto pasa a llamarse igual que su carpeta
      let folder = wanted
      const ok = await switchVault(async () => {
        const info = await api.renameVault(root, wanted)
        folder = projectName(info.root)
        return info
      }, 'error.vaultOpen')
      if (!ok) return
      const taken = folder.startsWith(`${wanted} `) && /^\d+$/.test(folder.slice(wanted.length + 1))
      await saveProject({ name: taken ? folder : wanted })
      if (taken) flash(tr('project.nameTaken', { name: wanted, folder }))
    },
    [saveProject, vault, switchVault, flash, tr],
  )

  /** Secciones de la barra lateral (y el nombre y el lugar de «Páginas»). */
  const saveSections = useCallback(
    (sections: SidebarSection[], pages?: { name?: string | null; at?: number | null }) =>
      void saveOnyx({
        sections,
        ...(pages
          ? {
              sidebar: {
                ...(rawConfig.current?.onyx?.sidebar as object),
                ...(pages.name !== undefined ? { pagesName: pages.name } : {}),
                ...(pages.at !== undefined ? { pagesAt: pages.at } : {}),
              },
            }
          : {}),
      }),
    [saveOnyx],
  )

  /** Pone una página (de primer nivel) en una sección; null = «Páginas». */
  const assignSection = useCallback(
    (path: string, section: string | null) => {
      const next = config.sections.map((s) => ({ ...s, items: s.items.filter((i) => i !== path) }))
      const target = next.find((s) => s.id === section)
      if (target) target.items.push(path)
      saveSections(next)
    },
    [config.sections, saveSections],
  )

  /** Soltar una página en una sección: si estaba dentro de otra, pasa a primer nivel. */
  const dropToSection = useCallback(
    async (path: string, section: string | null) => {
      let target = path
      if (path.includes('/')) {
        try {
          await flush()
          const out = await api.movePage(path, '')
          followMove(out)
          await refreshNotes()
          target = out.moved.find((m) => m.from === path)?.to ?? path
        } catch (e) {
          if (isCmdError(e, 'exists')) flash(tr('error.exists'))
          else showError(e)
          return
        }
      }
      assignSection(target, section)
    },
    [flush, followMove, refreshNotes, assignSection, flash, tr, showError],
  )

  /** Imagen propia como icono: se reduce y se guarda en `_onyx/icons/`. */
  const uploadIcon = useCallback(
    async (file: File) => {
      try {
        const { data, name } = await prepareIconFile(file)
        const path = await api.saveIcon(data, name)
        await refreshNotes()
        return path
      } catch (e) {
        showError(e)
        return null
      }
    },
    [refreshNotes, showError],
  )

  const copyLink = useCallback(
    (path: string) => {
      void navigator.clipboard
        .writeText(`[[${noteName(path)}]]`)
        .then(() => flash(tr('menu.linkCopied')))
        .catch(() => {})
    },
    [flash, tr],
  )

  const onAssetRenamed = useCallback(() => void refreshNotes(), [refreshNotes])

  const registerFlush = useCallback((fn: () => Promise<void>) => {
    flushRef.current = fn
  }, [])
  const registerInsert = useCallback((fn: InsertTemplate) => {
    insertRef.current = fn
  }, [])

  // ── plantillas y diario ──────────────────────────────────────────────

  const templates = useMemo(() => notes.filter((n) => isTemplate(n.path, config.templates)), [notes, config])

  /** Texto de una plantilla con sus variables resueltas para la nota `path`. */
  const renderTemplate = useCallback(
    async (tplPath: string, path: string, now = new Date()) => {
      const raw = await api.readText(tplPath)
      return expandTemplate(raw, {
        title: noteName(path),
        path,
        now,
        lang,
        dateFormat: config.templates.dateFormat,
        timeFormat: config.templates.timeFormat,
      })
    },
    [lang, config],
  )

  const insertTemplate = useCallback(
    async (tplPath: string) => {
      const path = selectedRef.current
      if (!path || !insertRef.current) return
      try {
        const out = await renderTemplate(tplPath, path)
        const text = out.cursor === null ? out.text : out.text.slice(0, out.cursor) + '\uE002' + out.text.slice(out.cursor)
        const parsed = await api.parseFrontmatter(text)
        insertRef.current(parsed.body, parsed.frontmatter)
      } catch (e) {
        showError(e)
      }
    },
    [renderTemplate, showError],
  )

  const newFromTemplate = useCallback(
    async (tplPath: string) => {
      const title = tr('note.untitled')
      try {
        const out = await renderTemplate(tplPath, `${title}.md`)
        await newNote(title, '', out.text)
      } catch (e) {
        showError(e)
      }
    },
    [renderTemplate, newNote, tr, showError],
  )

  /** Abre (o crea, con su plantilla) la nota diaria de `date`. */
  const openDaily = useCallback(
    async (date = new Date()) => {
      const daily = config.daily
      const path = dailyNotePath(date, daily, lang)
      const existing = notes.find((n) => n.path.toLowerCase() === path.toLowerCase())
      if (existing) {
        await selectNote(existing.path)
        return
      }
      try {
        // la primera vez se fija la configuración: cambiar de idioma no la mueve
        if (config.dailySource === 'default') {
          await api.writeVaultConfig('onyx', { daily: { folder: daily.folder, format: daily.format, template: '' } })
          await refreshConfig()
        }
        let content = ''
        const tpl = daily.template ? resolveWiki('', daily.template, files) : null
        if (tpl) content = (await renderTemplate(tpl, path, date)).text
        await newNote(noteName(path), dirOf(path), content)
      } catch (e) {
        showError(e)
      }
    },
    [config, lang, notes, files, selectNote, newNote, renderTemplate, refreshConfig, showError],
  )

  // Android: atajos del icono, botón de ajustes rápidos y «Compartir con Onyx»
  const launchRef = useRef<(a: LaunchAction) => Promise<void>>(async () => {})
  launchRef.current = async (a: LaunchAction) => {
    setNavOpen(false)
    if (a.kind !== 'share') {
      if (a.kind === 'new') await newNote()
      else if (a.kind === 'today') await openDaily()
      else setShowSearch(true)
      return
    }
    // lo compartido va a una página nueva, que se abre
    const untitled = tr('note.untitled')
    const path = await newNote(sharedTitle(a) ?? untitled, '', sharedBody(a.text), false)
    if (!path) return
    const lines: string[] = []
    for (const f of a.files ?? []) {
      try {
        lines.push(sharedFileLine(path, (await api.ingestPath(f)).asset))
      } catch (e) {
        showError(e)
      }
    }
    if (lines.length) {
      const body = [sharedBody(a.text), ...lines].filter(Boolean).join('\n\n') + '\n'
      await api.writeNote(path, null, body).catch(showError)
    }
    await selectNote(path)
  }
  const vaultRoot = vault?.root ?? null
  useEffect(() => {
    if (!vaultRoot || !isMobile()) return
    const run = () => {
      const a = takeLaunchAction()
      if (a) void launchRef.current(a)
    }
    run()
    window.addEventListener('onyx-action', run)
    return () => window.removeEventListener('onyx-action', run)
  }, [vaultRoot])

  openDailyRef.current = openDaily

  // menú `@`: fechas con el idioma de la app y, con el diario, enlazadas a su nota
  linkSource.lang = lang === 'en' ? 'en' : 'es'
  linkSource.dateText = (d) => formatDate(d, lang === 'en' ? 'MMM D, YYYY' : 'D MMM YYYY', lang)
  linkSource.dailyTarget = config.sidebar.journal ? (d) => dailyNotePath(d, config.daily, lang).replace(/\.md$/i, '') : () => null

  const dailyPaths = useMemo(() => new Set(notes.map((n) => n.path.toLowerCase())), [notes])
  const currentDay = useMemo(
    () =>
      selected && (!config.daily.folder || selected.startsWith(`${config.daily.folder}/`))
        ? dateOfDailyNote(selected, config.daily, lang)
        : null,
    [selected, config, lang],
  )

  /** Mueve varias notas (reorganizar el diario) y sigue la nota abierta. */
  const relocate = useCallback(
    async (moves: [string, string][]) => {
      if (moves.length === 0) return
      await flush()
      const out = await api.relocateNotes(moves)
      followMove(out)
    },
    [flush, followMove],
  )

  // Diario agrupado por años: al abrir el proyecto (o al cambiar de año), los
  // meses de años pasados que siguen sueltos pasan a la carpeta de su año.
  const archivedFor = useRef<string>('')
  useEffect(() => {
    if (!vault || !config.sidebar.journal || !config.daily.archiveYears || notes.length === 0) return
    const key = `${vault.root}:${new Date().getFullYear()}:${config.daily.format}`
    if (archivedFor.current === key) return
    archivedFor.current = key
    const moves = journalMoves(
      notes.map((n) => n.path),
      config.daily,
      config.daily,
      lang,
    )
    if (moves.length === 0) return
    void relocate(moves.map((m) => [m.from, m.to]))
      .then(async () => {
        await refreshNotes()
        flash(tr('journal.archived', { n: moves.length }))
      })
      .catch(showError)
  }, [vault, config, notes, lang, relocate, refreshNotes, flash, tr, showError])

  const saveJournal = useCallback(
    async (j: JournalSave) => {
      try {
        const { folder, format, template, lang: dateLang, archiveYears } = j.daily
        const daily = { folder, format, template }
        if (config.dailySource === 'obsidian') await api.writeVaultConfig('daily_notes', daily)
        else await api.writeVaultConfig('onyx', { daily })
        await api.writeVaultConfig('onyx', {
          journal: { enabled: j.enabled, calendar: j.calendar, lang: dateLang ?? lang, archiveYears: !!archiveYears },
        })
        if (j.moves.length) {
          await relocate(j.moves)
          flash(j.moves.length === 1 ? tr('journal.movedOne') : tr('journal.moved', { n: j.moves.length }))
        } else flash(tr('settings.saved'))
        await Promise.all([refreshConfig(), refreshNotes()])
      } catch (e) {
        showError(e)
      }
    },
    [config, lang, relocate, refreshConfig, refreshNotes, flash, tr, showError],
  )

  const saveSidebar = useCallback(
    async (s: SidebarConfig) => {
      try {
        await api.writeVaultConfig('onyx', { sidebar: { ...(rawConfig.current?.onyx?.sidebar as object), tasks: s.tasks, graph: s.graph, tags: s.tags } })
        await refreshConfig()
      } catch (e) {
        showError(e)
      }
    },
    [refreshConfig, showError],
  )

  const saveTemplatesFolder = useCallback(
    async (folder: string) => {
      try {
        if (config.templatesSource === 'obsidian') await api.writeVaultConfig('templates', { folder })
        else await api.writeVaultConfig('onyx', { templates: { folder } })
        await refreshConfig()
        flash(tr('settings.saved'))
      } catch (e) {
        showError(e)
      }
    },
    [config, refreshConfig, flash, tr, showError],
  )

  const saveCallouts = useCallback(
    async (list: CalloutType[]) => {
      try {
        await api.writeVaultConfig('onyx', {
          callouts: list.map(({ id, icon, color, title }) => ({ id, icon, color, ...(title ? { title } : {}) })),
        })
        await refreshConfig()
        flash(tr('settings.saved'))
      } catch (e) {
        showError(e)
      }
    },
    [refreshConfig, flash, tr, showError],
  )

  // ── tareas ───────────────────────────────────────────────────────────

  /** Marca/desmarca una tarea desde la vista de tareas (edita solo su línea). */
  const toggleTask = useCallback(
    async (task: TaskInfo) => {
      try {
        if (selectedRef.current === task.path) await flush()
        const note = await api.readNote(task.path)
        const lines = note.body.split('\n')
        const line = lines[task.line]
        if (line === undefined || line.replace(/\r$/, '') !== task.raw) {
          flash(tr('tasks.changed'))
          await refreshNotes()
          return
        }
        lines.splice(task.line, 1, ...toggleTaskLine(line, isoDate(new Date())))
        await api.writeNote(task.path, null, lines.join('\n'))
        if (selectedRef.current === task.path) setReloadSeq((s) => s + 1)
        await refreshNotes()
      } catch (e) {
        showError(e)
      }
    },
    [flush, refreshNotes, showError, flash, tr],
  )

  const openTag = useCallback((tag: string) => void go({ view: 'tag', path: selectedRef.current, tag }), [go])
  /** Abre una vista (grafo, tareas…); pedirla otra vez estando en ella vuelve a donde se estaba. */
  const openView = useCallback(
    (v: MainView) => {
      const n = navRef.current
      if (n.stack[n.at]?.view === v) {
        const prev = n.stack[n.at - 1]
        if (prev && prev.view !== v) step(-1)
        else void go({ view: selectedRef.current ? 'note' : 'home', path: selectedRef.current, tag: null })
        return
      }
      void go({ view: v, path: selectedRef.current, tag: null })
    },
    [go, step],
  )

  /** Las plantillas no cuentan como notas (tareas, grafo). */
  const templatesFolder = config.templates.folder
  const excludeTemplates = useCallback((p: string) => isTemplate(p, { ...config.templates, folder: templatesFolder }), [templatesFolder])

  // ── bases de datos y consultas ───────────────────────────────────────

  const bumpSaved = useCallback(() => setSavedSeq((s) => s + 1), [])

  const propertyTypes = useMemo((): Record<string, string> => {
    const obs = rawConfig.current?.types?.types
    const onyx = rawConfig.current?.onyx?.propertyTypes
    const pick = obs && typeof obs === 'object' ? obs : onyx && typeof onyx === 'object' ? onyx : {}
    return Object.fromEntries(Object.entries(pick as Record<string, unknown>).filter(([, v]) => typeof v === 'string')) as Record<
      string,
      string
    >
    // la configuración cruda cambia junto con `config`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config])

  /** Tipo de una propiedad: en `.obsidian/types.json` si el vault lo usa; si no, en la config de Onyx. */
  const setPropertyType = useCallback(
    async (key: string, type: PropType) => {
      try {
        const next = { ...propertyTypes, [key]: type }
        if (rawConfig.current?.types) await api.writeVaultConfig('types', { types: next })
        else await api.writeVaultConfig('onyx', { propertyTypes: next })
        await refreshConfig()
      } catch (e) {
        showError(e)
      }
    },
    [propertyTypes, refreshConfig, showError],
  )

  const queryActions = useMemo<QueryActions>(
    () => ({
      seq: dataSeq + savedSeq,
      lang,
      tr,
      openNote: (p) => void selectNote(p),
      toggleTask,
      setProperty: async (path, key, value, remove = false) => {
        try {
          if (selectedRef.current === path) await flush()
          await api.setProperty(path, key, value, remove)
          if (selectedRef.current === path) setReloadSeq((s) => s + 1)
          bumpSaved()
        } catch (e) {
          showError(e)
        }
      },
      createNote: async (title, dir, frontmatter) => {
        try {
          const path = await api.createNote(title, tr('note.untitled'), dir, frontmatterBlock(frontmatter ?? {}))
          await refreshNotes()
          flash(tr('base.created', { name: noteName(path) }))
          return path
        } catch (e) {
          showError(e)
          return null
        }
      },
      propertyTypes,
      readText: (path) => api.readText(path),
      writeText: async (path, text) => {
        try {
          await api.writeText(path, text)
          bumpSaved()
        } catch (e) {
          showError(e)
        }
      },
    }),
    [dataSeq, savedSeq, lang, tr, selectNote, toggleTask, flush, bumpSaved, showError, refreshNotes, flash, propertyTypes],
  )

  /** Base de datos nueva (`.base`, formato de Obsidian Bases). */
  const newBase = useCallback(
    async (dir = '') => {
      try {
        // como en Notion: la base es una página y sus filas, páginas dentro de
        // ella (en la carpeta del mismo nombre, que es lo que la base filtra)
        const path = await api.createFile(tr('base.untitled'), tr('base.untitled'), dir, 'base', '')
        const folder = path.replace(/\.base$/i, '')
        await api.writeText(path, newBaseText(tr('base.defaultView'), folder, ['tags']))
        await refreshNotes()
        await selectNote(path)
      } catch (e) {
        showError(e)
      }
    },
    [tr, refreshNotes, selectNote, showError],
  )

  /** Tablero Kanban nuevo (formato del plugin Kanban). */
  const newKanban = useCallback(async () => {
    const lanes = [tr('kanban.todo'), tr('kanban.doing'), tr('kanban.done')]
    await newNote(tr('kanban.untitled'), '', newKanbanText(lanes, lanes[2]))
  }, [tr, newNote])

  const tree = useMemo(
    () =>
      buildPageTree([
        ...notes.map((n) => n.path),
        // bases y PDF fuera de `_onyx/`: se abren como páginas
        ...files.filter((f) => /\.(base|pdf)$/i.test(f) && !f.startsWith('_onyx/')),
      ], config.order),
    [notes, files, config.order],
  )
  // la página enfocada ya no existe (borrada, renombrada): se vuelve a ver todo
  useEffect(() => {
    if (hoist && notes.length && !findNode(tree, hoist)) hoistTo(null)
  }, [hoist, tree, notes.length, hoistTo])
  useEffect(() => {
    if (view !== 'note' || !selected) return
    setTrail((prev) => (prev && prev !== selected && chainOf(tree, prev).some((n) => n.path === selected) ? prev : selected))
  }, [view, selected, tree])
  /** Páginas para buscar y para Inicio: las notas y también las bases de datos. */
  const pageList = useMemo(
    () => [
      ...notes,
      ...files.filter((f) => /\.base$/i.test(f) && !f.startsWith('_onyx/')).map((path) => ({ path, title: noteName(path).replace(/\.base$/i, ''), updated: null })),
    ],
    [notes, files],
  )
  const folders = useMemo(() => {
    const out = new Set<string>()
    for (const n of notes) {
      let d = dirOf(n.path)
      while (d) {
        out.add(d)
        d = dirOf(d)
      }
    }
    return [...out].filter((f) => !f.startsWith('_onyx')).sort((a, b) => a.localeCompare(b))
  }, [notes])

  /**
   * Página nueva sin abrirla: aparece en su línea de la barra lateral para
   * escribirle el nombre (como Notion). Con la barra oculta, se abre.
   */
  const createPage = useCallback(
    async (dir = '', section: string | null = null) => {
      if (sidebarHidden) {
        await newNote(undefined, dir)
        return
      }
      const path = await newNote(undefined, dir, undefined, false)
      if (!path) return
      if (section && !dir) assignSection(path, section)
      setRenameInTree(path)
    },
    [sidebarHidden, newNote, assignSection],
  )

  /**
   * Toda carpeta es una página: abrir una carpeta sin página le crea la suya
   * (`Carpeta.md` al lado, el formato de las subpáginas) y la abre, con el
   * icono que tuviera la carpeta.
   */
  const openFolder = useCallback(
    async (folder: string) => {
      const node = findFolder(tree, folder)
      if (node?.path) return selectNote(node.path)
      const name = folder.split('/').pop() ?? folder
      const path = await newNote(name, dirOf(folder))
      if (path && config.folderIcons[folder]) void setIconOf(path, config.folderIcons[folder])
    },
    [tree, selectNote, newNote, config.folderIcons, setIconOf],
  )

  /** Renombrar una carpeta sin página: estrena su página con el nombre nuevo (se lleva la carpeta). */
  const renameFolder = useCallback(
    async (folder: string, name: string) => {
      const path = await newNote(folder.split('/').pop() ?? folder, dirOf(folder), undefined, false)
      if (!path) return false
      if (config.folderIcons[folder]) await setIconOf(path, config.folderIcons[folder])
      return renameNote(path, name)
    },
    [newNote, config.folderIcons, setIconOf, renameNote],
  )

  /** Cierra el proyecto: vuelve a la pantalla de proyectos. */
  const closeProject = useCallback(async () => {
    try {
      await flush()
      await api.closeVault()
      setSelected(null)
      setView('home')
      resetNav()
      setVault(null)
      void refreshProjects()
    } catch (e) {
      showError(e)
    }
  }, [flush, refreshProjects, showError, resetNav])

  /** Borrar un proyecto del disco: hay que escribir su nombre para confirmar. */
  const requestDeleteProject = useCallback(
    (root: string) => {
      const name = projects.find((p) => p.root === root)?.name ?? projectName(root)
      setConfirmReq({
        title: tr('project.deleteTitle', { name }),
        body: tr('project.deleteBody', { path: root.replace(/^\/home\/[^/]+/, '~') }),
        confirm: tr('project.deleteConfirm'),
        cancel: tr('rename.cancel'),
        danger: true,
        typeToConfirm: { text: name, label: tr('project.deleteType') },
        onConfirm: () =>
          void (async () => {
            try {
              const isOpen = vault?.root === root
              if (isOpen) await flush()
              setProjects(await api.deleteVault(root))
              if (isOpen) {
                setSelected(null)
                setView('home')
                resetNav()
                setVault(null)
              }
              flash(tr('project.deleted', { name }))
            } catch (e) {
              showError(e)
            }
          })(),
      })
    },
    [projects, vault, tr, flush, resetNav, flash, showError],
  )

  /** Lo que se crea desde el menú «Nuevo» de la barra lateral. */
  const newKind = (kind: NewKind) => {
    if (kind === 'base') void newBase()
    else if (kind === 'kanban') void newKanban()
    else setPalette('templates-new')
  }

  /** Subpágina de la nota abierta (`/página`, comando): se crea sin abrirla. */
  const createSubpage = useCallback(async () => {
    const parent = selectedRef.current
    if (!parent) return null
    await flush()
    return newNote(undefined, childFolderOf(parent, tree), undefined, false)
  }, [flush, newNote, tree])

  /**
   * Renombrar la página abierta: en la propia ruta de la barra superior,
   * junto al menú ⋯ (lejos, en la barra lateral, no se veía); fuera de la
   * vista de la página, en un diálogo.
   */
  const renameCurrent = useCallback(() => {
    const path = selectedRef.current
    if (!path) return
    if (view === 'note') setCrumbRename(path)
    else setRenaming({ path, value: noteName(path) })
  }, [view])
  useEffect(() => {
    // en burbuja: el editor se queda F2 si hay un adjunto elegido (lo renombra él)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'F2' || e.defaultPrevented || (e.target as HTMLElement).closest?.('.tree, .dialog') || document.querySelector('.loose-view')) return
      if (view !== 'note' || !selectedRef.current) return
      e.preventDefault()
      renameCurrent()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [view, renameCurrent])

  // Atajos globales (como Notion/Obsidian)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey
      if (!mod || e.altKey || dialogOpen()) return
      const key = e.key.toLowerCase()
      if (key === 't' && e.shiftKey && !isMobile()) reopenTab()
      else if (key === 't' && !e.shiftKey && !isMobile()) {
        addTab({ view: 'home', path: null, tag: null })
      } else if (key === 'w' && !e.shiftKey && tabsRef.current.length > 1) closeTab(activeTabRef.current)
      else if (key === 'tab' && tabsRef.current.length > 1) {
        const ts = tabsRef.current
        const i = ts.findIndex((t) => t.id === activeTabRef.current)
        switchTab(ts[(i + (e.shiftKey ? -1 : 1) + ts.length) % ts.length].id)
      } else if (/^[1-9]$/.test(key) && !e.shiftKey && tabsRef.current.length > 1) {
        const ts = tabsRef.current
        const t = key === '9' ? ts[ts.length - 1] : ts[Number(key) - 1]
        if (!t) return
        switchTab(t.id)
      } else if (key === 'p' && !e.shiftKey) setPalette('commands')
      else if ((key === 'k' || key === 'o') && !e.shiftKey) setShowSearch(true)
      else if (key === 'n' && !e.shiftKey) void createPage()
      else if (key === 'f' && e.shiftKey) setShowSearch(true)
      else if (key === 'm' && e.shiftKey && selectedRef.current && view === 'note') setMoveFor([selectedRef.current])
      else if (key === 'd' && e.shiftKey && config.sidebar.journal) void openDaily()
      else if (key === 'g' && !e.shiftKey) openView('graph')
      else if (key === 'j' && !e.shiftKey && aiEnabled()) setShowAi(true)
      else if (key === '\\' && !e.shiftKey) setCollapsed((c) => !c)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [createPage, openDaily, openView, config.sidebar.journal, view, addTab, go, closeTab, switchTab, reopenTab])

  // páginas que enlazan a la abierta (contador del botón «Enlaces»)
  // (el desplegable solo se cierra al cambiar de página: guardar al abrirlo
  // —el editor pierde el foco— no debe cerrarlo)
  useEffect(() => setLinksMenu(null), [selected, view])
  useEffect(() => {
    if (view !== 'note' || !selected) return setBacklinks([])
    let alive = true
    api
      .backlinks(selected)
      .then((b) => alive && setBacklinks(b))
      .catch(() => alive && setBacklinks([]))
    return () => {
      alive = false
    }
  }, [selected, view, dataSeq, savedSeq])

  const later = (fn: () => void) => () => setTimeout(fn)
  const selectedNode = selected ? findNode(tree, selected) : null
  const commands: PaletteCommand[] = [
    { id: 'new', label: tr('cmd.newNote'), shortcut: 'Ctrl+N', run: () => void createPage() },
    { id: 'search', label: tr('cmd.search'), shortcut: 'Ctrl+K', run: later(() => setShowSearch(true)) },
    { id: 'home', label: tr('nav.home'), run: () => void go({ view: 'home', path: null, tag: null }) },
    ...(config.sidebar.journal
      ? [
          { id: 'today', label: tr('cmd.today'), shortcut: 'Ctrl+Shift+D', run: () => void openDaily() },
          { id: 'yesterday', label: tr('cmd.yesterday'), run: () => void openDaily(addDays(new Date(), -1)) },
          { id: 'tomorrow', label: tr('cmd.tomorrow'), run: () => void openDaily(addDays(new Date(), 1)) },
        ]
      : []),
    { id: 'tasks', label: tr('cmd.tasks'), run: () => openView('tasks') },
    { id: 'files', label: tr('cmd.files'), run: () => setFilesOpen(true) },
    { id: 'graph', label: tr('cmd.graph'), shortcut: 'Ctrl+G', run: () => openView('graph') },
    { id: 'sidebar', label: tr('cmd.toggleSidebar'), shortcut: 'Ctrl+\\', run: () => setCollapsed((c) => !c) },
    ...(!isMobile()
      ? [
          {
            id: 'newTab',
            label: tr('tabs.new'),
            shortcut: 'Ctrl+T',
            run: () => {
              addTab({ view: 'home', path: null, tag: null })
            },
          },
          ...(tabs.length > 1 ? [{ id: 'closeTab', label: tr('tabs.closeCurrent'), shortcut: 'Ctrl+W', run: () => closeTab(activeTabRef.current) }] : []),
        ]
      : []),
    { id: 'newFromTemplate', label: tr('cmd.newFromTemplate'), run: later(() => setPalette('templates-new')) },
    { id: 'newBase', label: tr('cmd.newBase'), run: () => void newBase() },
    { id: 'newKanban', label: tr('cmd.newKanban'), run: () => void newKanban() },
    { id: 'theme', label: tr('cmd.toggleTheme'), run: () => setTheme((x) => (x === 'dark' ? 'light' : 'dark')) },
    { id: 'lang', label: tr('cmd.toggleLang'), run: () => setLangPref(langs[(langs.indexOf(lang) + 1) % langs.length]) },
    { id: 'settings', label: tr('cmd.settings'), run: () => setSettings('general') },
    { id: 'shortcuts', label: tr('keys.title'), run: () => setSettings('shortcuts') },
    { id: 'newProject', label: tr('project.new'), run: () => setProjectDialog('new') },
    { id: 'vault', label: tr('cmd.changeVault'), run: () => void chooseVault() },
    { id: 'syncNow', label: tr('cmd.syncNow'), run: () => void sync.syncNow() },
    { id: 'syncPanel', label: tr('cmd.syncPanel'), run: () => setShowSync(true) },
    { id: 'importNotion', label: tr('cmd.importNotion'), run: () => setShowImport(true) },
    ...(selectedNode ? [{ id: 'exportPage', label: tr('export.menu'), run: () => setExportReq({ roots: [selectedNode], name: selectedNode.name }) }] : []),
    { id: 'closeProject', label: tr('project.close'), run: () => void closeProject() },
    { id: 'trash', label: tr('trash.title'), run: () => setShowTrash(true) },
    ...(aiOn ? [{ id: 'ai', label: tr('cmd.ai'), shortcut: 'Ctrl+J', run: () => setShowAi(true) }] : []),
    ...plugins.commands.map((c) => ({
      id: `plugin:${c.pluginId}:${c.id}`,
      label: `${c.pluginName}: ${c.name}`,
      run: () => pluginHost.runCommand(c.pluginId, c.id),
    })),
    ...(selected && view === 'note'
      ? [
          { id: 'insertTemplate', label: tr('cmd.insertTemplate'), run: later(() => setPalette('templates-insert')) },
          {
            id: 'subpage',
            label: tr('cmd.subpage'),
            run: () => void newNote(undefined, childFolderOf(selected, tree)),
          },
          { id: 'history', label: tr('cmd.history'), run: () => setHistoryFor(selected) },
          { id: 'rename', label: tr('cmd.rename'), shortcut: 'F2', run: () => renameCurrent() },
          { id: 'moveTo', label: tr('move.menu'), shortcut: 'Ctrl+Shift+M', run: later(() => setMoveFor([selected])) },
          ...(/\.md$/i.test(selected)
            ? [
                { id: 'duplicate', label: tr('page.duplicate'), run: () => void duplicatePage(selected) },
                {
                  id: 'lock',
                  label: tr(editorActions.locked() ? 'cmd.unlock' : 'page.lock'),
                  run: () => editorActions.setLocked(!editorActions.locked()),
                },
                {
                  id: 'fullWidth',
                  label: tr('page.fullWidth'),
                  run: () => {
                    const cls = editorActions.cssClasses()
                    editorActions.setCssClass('wide', !(cls.includes('wide') || cls.includes('wide-page')), ['wide-page'])
                  },
                },
              ]
            : []),
          ...(selectedNode ? [{ id: 'delete', label: tr('cmd.delete'), run: () => requestDelete(selectedNode) }] : []),
        ]
      : []),
  ]

  /** Aviso de versión nueva (también en la pantalla de proyectos). */
  const updates = update ? (
    <UpdateDialog key={update.version} found={update} ready={updateReady} beforeInstall={flush} onClose={() => setUpdate(null)} tr={tr} />
  ) : null

  // Ajustes: también en la pantalla de inicio (sin proyecto), solo los de la app
  const projectLabel = vault ? config.project.name || projectName(vault.root) : ''
  const settingsMenu = settings ? (
    <SettingsMenu
      section={settings}
      lang={lang}
      langPref={langPref}
      onLang={setLangPref}
      appearance={appearance}
      onAppearance={(patch) => setAppearance((a) => ({ ...a, ...patch }))}
      callouts={callouts}
      onSaveCallouts={(list) => void saveCallouts(list)}
      vaultRoot={vault?.root ?? null}
      onChangeVault={chooseVault}
      sync={sync}
      vaultName={projectLabel}
      onImport={() => {
        setSettings(null)
        setShowImport(true)
      }}
      onExport={() => {
        setSettings(null)
        setExportReq({ roots: tree, name: projectLabel, project: true })
      }}
      onUpdateFound={(u) => {
        setSettings(null)
        setUpdateReady(false)
        setUpdate(u)
      }}
      onPluginsChanged={() => void pluginHost.load()}
      onAiSaved={setAiConfigured}
      onClose={() => setSettings(null)}
      config={config}
      notes={notes}
      templates={templates}
      folders={folders}
      onSaveTemplatesFolder={(f) => void saveTemplatesFolder(f)}
      onSaveJournal={(j) => void saveJournal(j)}
      onSaveSidebar={(s) => void saveSidebar(s)}
      tr={tr}
    />
  ) : null

  if (vault === undefined || (!vault && firstRun === null)) return <div className="boot" aria-busy="true" />

  if (!vault && firstRun)
    return (
      <div className="app-frame is-welcome">
        <FirstRun
          lang={lang}
          langPref={langPref}
          onLang={setLangPref}
          appearance={appearance}
          onAppearance={(patch) => setAppearance((a) => ({ ...a, ...patch }))}
          onDone={() => setFirstRun(false)}
          tr={tr}
        />
        {looseLayer}
      </div>
    )

  if (!vault)
    return (
      <div className="app-frame is-welcome">
        <Welcome
          projects={projects}
          onOpen={(root) => void switchVault(() => api.openVault(root), 'error.vaultOpen')}
          onChoose={chooseVault}
          onCreate={createVault}
          onClone={cloneVault}
          onSettings={() => setSettings('general')}
          lang={lang}
          onForget={(root) =>
            void api
              .forgetVault(root)
              .then(setProjects)
              .catch(showError)
          }
          onDelete={requestDeleteProject}
          onReorder={(roots) => {
            setProjects((list) => roots.flatMap((r) => list.filter((p) => p.root === r)))
            void api.reorderVaults(roots).catch(showError)
          }}
          onOpenFolder={(root) => void api.openVaultFolder(root).catch(showError)}
          onOpenFile={pickLoose}
          error={error}
          tr={tr}
        />
        {settingsMenu}
        {confirmReq ? <ConfirmDialog req={confirmReq} onClose={() => setConfirmReq(null)} /> : null}
        {updates}
        {toast ? (
          <div className="toast" role="status">
            <span>{toast.text}</span>
          </div>
        ) : null}
        {looseLayer}
      </div>
    )

  const name = config.project.name || projectName(vault.root)
  const pageGlyph = (path: string, size = 15) => (
    <PageGlyph icon={icons.get(path)} fallback={/\.base$/i.test(path) ? Table2 : FileText} size={size} />
  )
  // rama enfocada: la barra lateral, «nueva página» y la búsqueda se quedan dentro
  const hoistNode = hoist ? findNode(tree, hoist) : null
  const hoistDir = hoistNode?.path ? hoistNode.path.replace(/\.md$/i, '') : null

  /** Ruta de la página abierta: sus páginas padre (las que existen) y ella. */
  /** Nombre e icono de una pestaña. */
  const tabLook = (t: Tab): { label: string; icon: React.ReactNode; title?: string } => {
    if (t.view === 'note' && t.path) return { label: noteName(t.path), icon: pageGlyph(t.path), title: t.path }
    if (t.view === 'tasks') return { label: tr('nav.tasks'), icon: <ListChecks size={14} /> }
    if (t.view === 'graph') return { label: tr('nav.graph'), icon: <Waypoints size={14} /> }
    if (t.view === 'tag') return { label: `#${t.tag ?? ''}`, icon: <Hash size={14} /> }
    if (t.view === 'folder' && t.path) return { label: t.path.split('/').pop() ?? t.path, icon: <FolderOpen size={14} /> }
    return { label: tr('nav.home'), icon: <House size={14} /> }
  }

  const crumbs = (): Crumb[] => {
    if (view === 'home') return [{ key: 'home', label: tr('nav.home'), icon: <House size={15} /> }]
    if (view === 'tasks') return [{ key: 'tasks', label: tr('nav.tasks'), icon: <ListChecks size={15} /> }]
    if (view === 'graph') return [{ key: 'graph', label: tr('nav.graph'), icon: <Waypoints size={15} /> }]
    if (view === 'tag') return [{ key: 'tag', label: activeTag ?? '', icon: <Hash size={15} /> }]
    if (!selected) return []
    // con un sitio más hondo del que se volvió, la ruta sigue mostrándolo (tenue)
    const chain = chainOf(tree, selected)
    const deeper = trail && trail !== selected ? chainOf(tree, trail) : null
    const full = deeper && deeper.some((n) => n.path === selected) ? deeper : chain
    const at = full.findIndex((n) => n.path === selected)
    const out: Crumb[] = full.map((n, i) => ({
      key: n.path ?? `dir:${n.folder}`,
      label: n.name,
      icon: n.path ? pageGlyph(n.path) : <PageGlyph icon={n.folder ? config.folderIcons[n.folder] : undefined} fallback={FileText} size={15} />,
      dim: i > at,
      onClick: n.path ? (n.path !== selected ? () => void selectNote(n.path!) : undefined) : n.folder ? () => openFolder(n.folder!) : undefined,
    }))
    if (!out.length) out.push({ key: selected, label: noteName(selected), icon: pageGlyph(selected) })
    if (crumbRename === selected) {
      const own = out.find((c) => c.key === selected)
      if (own) {
        own.label = noteName(selected)
        own.rename = {
          onCommit: async (name) => {
            const ok = await renameNote(selected, name)
            if (ok) setCrumbRename(null)
            return ok
          },
          onCancel: () => setCrumbRename(null),
        }
      }
    }
    return out
  }

  const isNote = view === 'note' && !!selected && /\.md$/i.test(selected)
  const topActions = (
    <>
      {view === 'note' || view === 'home' ? (
        <button
          type="button"
          className={`sb-icon-btn ${filesOpen ? 'is-active' : ''}`}
          onClick={() => setFilesOpen((o) => !o)}
          title={tr('files.title')}
        >
          <Paperclip size={17} />
        </button>
      ) : null}
      {isNote ? (
        <button
          type="button"
          className={`sb-icon-btn links-btn ${linksMenu ? 'is-active' : ''}`}
          data-popover-toggle
          onClick={(e) => setLinksMenu(linksMenu ? null : e.currentTarget.getBoundingClientRect())}
          title={tr('refs.title')}
        >
          <Link2 size={16} />
          {backlinks.length ? <span className="links-count">{backlinks.length}</span> : null}
        </button>
      ) : null}
      {view === 'note' && selected ? (
        <button
          type="button"
          className={`sb-icon-btn ${pageMenu ? 'is-active' : ''}`}
          data-popover-toggle
          onClick={(e) => setPageMenu(pageMenu ? null : e.currentTarget.getBoundingClientRect())}
          title={tr('page.menu')}
        >
          <MoreHorizontal size={18} />
        </button>
      ) : null}
    </>
  )

  const main = () => {
    if (view === 'tasks') {
      return (
        <TasksView seq={dataSeq} lang={lang} onOpen={(p) => void selectNote(p)} onToggle={toggleTask} exclude={excludeTemplates} tr={tr} />
      )
    }
    if (view === 'graph') {
      return (
        <GraphView
          seq={dataSeq + savedSeq}
          lang={lang}
          current={graphCenter}
          onOpen={(p) => void selectNote(p)}
          onOpenTag={(tag) => openTag(tag)}
          exclude={excludeTemplates}
          tr={tr}
        />
      )
    }
    if (view === 'tag' && activeTag) {
      return <TagView tag={activeTag} seq={dataSeq} onOpen={(p) => void selectNote(p)} tr={tr} />
    }
    if (view === 'home' || !selected) {
      return (
        <HomeView
          projectName={name}
          projectFolder={projectName(vault.root)}
          projectIcon={config.project.icon}
          onRenameProject={(n) => void renameProject(n)}
          projectDescription={config.project.description}
          onDescribeProject={(d) => void saveProject({ description: d || null })}
          onPickProjectIcon={(anchor) => setIconPick({ target: { kind: 'project' }, anchor })}
          notes={pageList}
          recent={recent}
          favorites={config.favorites}
          icons={icons}
          lang={lang}
          onOpen={(p) => void selectNote(p)}
          onNew={() => void createPage()}
          onSearch={() => setShowSearch(true)}
          seq={dataSeq}
          onToggleTask={toggleTask}
          onAllTasks={() => openView('tasks')}
          exclude={excludeTemplates}
          onJournal={config.sidebar.journal ? () => void openDaily() : undefined}
          tr={tr}
        />
      )
    }
    if (/\.pdf$/i.test(selected)) {
      return (
        <div className="view pdf-page-view">
          <h1 className="pdf-title">{noteName(selected).replace(/\.pdf$/i, '')}</h1>
          <PdfView key={selected} url={vaultFileUrl(selected)} active tr={tr} />
        </div>
      )
    }
    if (/\.base$/i.test(selected)) {
      return <BasePage key={selected} path={selected} reloadSeq={reloadSeq} q={queryActions} onRename={(title) => renameNote(selected, title)} />
    }
    return (
      <NoteEditor
        key={selected}
        path={selected}
        anchor={anchor?.path === selected ? anchor : null}
        lang={lang}
        reloadSeq={reloadSeq}
        onStatus={setEditorStatus}
        files={files}
        registerFlush={registerFlush}
        registerInsert={registerInsert}
        onRenameTitle={(title) => renameNote(selected, title)}
        onOpenLink={(target, newTab) => void openLink(target, newTab)}
        onAssetRenamed={onAssetRenamed}
        onOpenNote={(p) => void selectNote(p)}
        onOpenTag={(tag) => openTag(tag)}
        onSaved={bumpSaved}
        onSaveError={onSaveError}
        onKeptOverExternal={() => flash(tr('status.keptMine'), { label: tr('menu.history'), run: () => setHistoryFor(selected) })}
        query={queryActions}
        onSetPropertyType={(key, type) => void setPropertyType(key, type)}
        callouts={callouts}
        registerAi={registerAi}
        icons={icons}
        onIconChange={(icon) =>
          setIcons((prev) => {
            const next = new Map(prev)
            if (icon) next.set(selected, icon)
            else next.delete(selected)
            return next
          })
        }
        onCreateSubpage={createSubpage}
        focusTitle={fresh === selected}
        onUploadIcon={uploadIcon}
      />
    )
  }

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault()
    const startX = e.clientX
    const startW = sidebarWidth
    const scale = zoom.sidebar / zoom.page
    const move = (ev: PointerEvent) =>
      setSidebarWidth(Math.round(Math.min(440, Math.max(200, startW + (ev.clientX - startX) / scale))))
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.classList.remove('is-resizing')
    }
    document.body.classList.add('is-resizing')
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  return (
    <div
      className={`app-frame ${sidebarHidden ? 'sidebar-hidden' : ''} ${narrow ? 'is-narrow' : ''} ${navOpen ? 'nav-open' : ''} ${zoom.sidebar !== zoom.page ? 'sb-zoomed' : ''}`}
      style={{ '--sidebar-width': `${sidebarWidth}px`, '--sb-scale': zoom.sidebar / zoom.page } as React.CSSProperties}
    >
      {narrow && navOpen ? <div className="nav-backdrop" onClick={() => setNavOpen(false)} /> : null}
      <div className="sidebar-slot" inert={sidebarHidden}>
        <Sidebar
          projectName={name}
          projectIcon={config.project.icon}
          project={{
            current: vault.root,
            list: projects,
            onOpenMenu: () => void refreshProjects(),
            onSwitch: (root) => void switchVault(() => api.openVault(root), 'error.vaultOpen'),
            onNew: () => setProjectDialog('new'),
            onOpenFolder: () => void chooseVault(),
            onClone: () => setProjectDialog('clone'),
            onForget: (root) =>
              void api
                .forgetVault(root)
                .then(setProjects)
                .catch(showError),
            onCloseProject: () => void closeProject(),
            onDelete: requestDeleteProject,
          }}
          tree={hoistNode ? hoistNode.children : tree}
          hoisted={hoistNode?.path ? { path: hoistNode.path, name: hoistNode.name, icon: pageGlyph(hoistNode.path) } : null}
          onHoist={hoistTo}
          icons={icons}
          folderIcons={config.folderIcons}
          selected={selected}
          view={view}
          onSelect={(p) => void selectNote(p)}
          onOpenFolder={(f) => void openFolder(f)}
          onNew={(dir, section) => void createPage(dir || (hoistDir ?? ''), section ?? null)}
          onNewKind={newKind}
          onDelete={requestDelete}
          onDeleteMany={requestDeleteMany}
          onRenamePage={renameNote}
          onRenameFolder={renameFolder}
          renameRequest={renameInTree}
          onRenameRequestDone={() => setRenameInTree(null)}
          onHistory={(path) => setHistoryFor(path)}
          onExport={(node) => setExportReq({ roots: [node], name: node.name })}
          onMovePage={(path, toDir) => void movePage(path, toDir)}
          onMoveTo={setMoveFor}
          onDuplicate={(path) => void duplicatePage(path)}
          onOpenInTab={isMobile() ? undefined : openInTab}
          onMovePages={(paths, toDir) => void movePages(paths, toDir)}
          onReorder={(dir, names, move) => void reorderPages(dir, names, move)}
          onPickIcon={(target, anchor) => setIconPick({ target, anchor })}
          sections={config.sections}
          pagesName={config.sidebar.pagesName}
          pagesAt={config.sidebar.pagesAt}
          onSaveSections={saveSections}
          onDropToSection={(paths, section) =>
            void (async () => {
              for (const p of paths) await dropToSection(p, section)
            })()
          }
          onCopyLink={copyLink}
          favorites={config.favorites}
          onToggleFavorite={toggleFavorite}
          onTrash={() => setShowTrash(true)}
          vaultRoot={vault.root}
          sidebar={config.sidebar}
          onSearch={() => setShowSearch(true)}
          onHome={() => void go({ view: 'home', path: null, tag: null })}
          onJournal={() => void openDaily()}
          onTasks={() => openView('tasks')}
          onGraph={() => openView('graph')}
          calendar={(close) => (
            <Calendar
              lang={config.daily.lang ?? lang}
              current={currentDay}
              hasNote={(d) => dailyPaths.has(dailyNotePath(d, config.daily, lang).toLowerCase())}
              onPick={(d) => {
                close()
                void openDaily(d)
              }}
              tr={tr}
            />
          )}
          tags={tags}
          activeTag={activeTag}
          onTag={(tag) => openTag(tag)}
          sync={sync}
          onSync={() => setShowSync(true)}
          onSettings={() => setSettings('general')}
          onCollapse={() => (narrow ? setNavOpen(false) : setCollapsed(true))}
          tr={tr}
        />
        {!narrow ? <div className="sidebar-resizer" onPointerDown={startResize} onDoubleClick={() => setSidebarWidth(260)} /> : null}
      </div>
      <main className="main">
        <Topbar
          // en el móvil la barra de abajo ya lleva a las páginas
          sidebarHidden={sidebarHidden && !(narrow && isMobile())}
          onShowSidebar={() => (narrow ? setNavOpen(true) : setCollapsed(false))}
          canBack={nav.at > 0}
          canForward={nav.at < nav.stack.length - 1}
          onBack={() => void step(-1)}
          onForward={() => void step(1)}
          crumbs={crumbs()}
          saveInfo={closing ? 'closing' : isNote ? editedAt : null}
          lang={lang}
          actions={topActions}
          tr={tr}
        />
        {tabs.length > 1 && !isMobile() ? (
          <TabBar
            tabs={tabs.map((t) => ({ id: t.id, ...tabLook(t) }))}
            active={activeTab}
            onSelect={switchTab}
            onClose={closeTab}
            onMove={(id, to) =>
              setTabs((ts) => {
                const from = ts.findIndex((t) => t.id === id)
                if (from < 0) return ts
                const next = ts.filter((t) => t.id !== id)
                next.splice(to, 0, ts[from])
                return next
              })
            }
            onNew={() => {
              addTab({ view: 'home', path: null, tag: null })
            }}
            tr={tr}
          />
        ) : null}
        <div className="main-body">
          <div className="main-view">
            <ViewBoundary resetKey={`${view}:${selected ?? ''}:${activeTag ?? ''}`} onHome={() => void go({ view: 'home', path: null, tag: null })}>
              {main()}
            </ViewBoundary>
          </div>
          {filesOpen ? (
            <FilesPanel
              current={view === 'note' ? selected : null}
              tree={tree}
              icons={icons}
              seq={dataSeq}
              lang={lang}
              onOpenPage={(p) => void selectNote(p)}
              onInsert={isNote ? (p) => editorActions.insertFile(p) : null}
              onChanged={async () => {
                await refreshNotes()
                if (selectedRef.current) setReloadSeq((s) => s + 1)
              }}
              beforeChange={flush}
              confirm={setConfirmReq}
              onClose={() => setFilesOpen(false)}
              tr={tr}
            />
          ) : null}
        </div>
        {error ? (
          <div className="error-banner" role="alert" onClick={() => setError(null)}>
            {error}
          </div>
        ) : null}
        {plugins.statuses.length ? (
          <div className="plugin-status">
            {plugins.statuses.map((text, i) => (
              <span key={i}>{text}</span>
            ))}
          </div>
        ) : null}
      </main>
      {narrow && isMobile() ? (
        <MobileNav
          active={navOpen ? 'pages' : view === 'home' ? 'home' : view === 'tasks' ? 'tasks' : null}
          onHome={() => {
            setNavOpen(false)
            void go({ view: 'home', path: null, tag: null })
          }}
          onPages={() => setNavOpen((o) => !o)}
          onNew={() => {
            setNavOpen(false)
            void newNote(undefined, hoistDir ?? '')
          }}
          onSearch={() => {
            setNavOpen(false)
            setShowSearch(true)
          }}
          onTasks={() => {
            setNavOpen(false)
            openView('tasks')
          }}
          tr={tr}
        />
      ) : null}

      {toast ? (
        <div className={`toast ${toast.action ? 'has-action' : ''}`} role="status">
          <span>{toast.text}</span>
          {toast.action ? (
            <button
              type="button"
              className="toast-action"
              onClick={() => {
                const run = toast.action!.run
                setToast(null)
                run()
              }}
            >
              {toast.action.label}
            </button>
          ) : null}
        </div>
      ) : null}

      {showTrash ? (
        <TrashDialog
          lang={lang}
          onRestored={(paths) => {
            void refreshNotes()
            flash(tr('trash.restored', { n: paths.length }))
          }}
          confirm={setConfirmReq}
          onClose={() => setShowTrash(false)}
          tr={tr}
        />
      ) : null}

      {pageMenu && selected ? (
        <PageMenu
          anchor={pageMenu}
          onClose={() => setPageMenu(null)}
          footer={
            <>
              {isNote ? <PageStats tr={tr} lang={lang} /> : null}
              {editedAt ? <span>{tr('status.edited', { when: new Date(editedAt).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' }) })}</span> : null}
              <span className="page-menu-path" title={selected}>
                {'\u200E'}
                {selected}
              </span>
            </>
          }
          items={[
            { icon: <Pencil size={15} />, label: tr('menu.rename'), kbd: 'F2', run: () => renameCurrent() },
            ...(isNote
              ? [
                  { icon: <Smile size={15} />, label: tr('icon.change'), run: () => setIconPick({ target: { kind: 'page', path: selected }, anchor: pageMenu }) },
                  { icon: <ImageIcon size={15} />, label: tr('cover.menu'), run: () => editorActions.openCover?.() },
                ]
              : []),
            config.favorites.includes(selected)
              ? { icon: <StarOff size={15} />, label: tr('favorites.remove'), run: () => toggleFavorite(selected) }
              : { icon: <Star size={15} />, label: tr('favorites.add'), run: () => toggleFavorite(selected) },
            ...(isNote
              ? (() => {
                  const cls = editorActions.cssClasses()
                  const wide = cls.includes('wide') || cls.includes('wide-page')
                  const small = cls.includes('small-text')
                  const locked = editorActions.locked()
                  return [
                    'sep' as const,
                    { icon: <Lock size={15} />, label: tr('page.lock'), checked: locked, run: () => editorActions.setLocked(!locked) },
                    // en el móvil la página ya ocupa todo el ancho
                    ...(isMobile() ? [] : [{ icon: <MoveHorizontal size={15} />, label: tr('page.fullWidth'), checked: wide, run: () => editorActions.setCssClass('wide', !wide, ['wide-page']) }]),
                    { icon: <ALargeSmall size={15} />, label: tr('page.smallText'), checked: small, run: () => editorActions.setCssClass('small-text', !small) },
                  ]
                })()
              : []),
            'sep',
            ...(isNote ? [{ icon: <CopyPlus size={15} />, label: tr('page.duplicate'), run: () => void duplicatePage(selected) }] : []),
            { icon: <FolderInput size={15} />, label: tr('move.menu'), run: () => setMoveFor([selected]) },
            'sep',
            { icon: <Copy size={15} />, label: tr('menu.copyLink'), run: () => copyLink(selected) },
            { icon: <History size={15} />, label: tr('menu.history'), run: () => setHistoryFor(selected) },
            ...(selectedNode ? [{ icon: <FileDown size={15} />, label: tr('export.menu'), run: () => setExportReq({ roots: [selectedNode], name: selectedNode.name }) }] : []),
            ...(!isMobile()
              ? [{ icon: <FolderOpen size={15} />, label: tr('menu.reveal'), run: () => void api.revealPath(selected).catch(showError) }]
              : []),
            ...(selectedNode
              ? (['sep', { icon: <Trash2 size={15} />, label: tr('menu.delete'), danger: true, run: () => requestDelete(selectedNode) }] as const)
              : []),
          ]}
        />
      ) : null}

      {moveFor ? (
        <MoveToDialog paths={moveFor} tree={tree} icons={icons} onMove={(dir) => void moveWithUndo(moveFor, dir)} onClose={() => setMoveFor(null)} tr={tr} />
      ) : null}

      {linksMenu && selected && isNote ? (
        <LinksMenu
          path={selected}
          links={backlinks}
          anchor={linksMenu}
          icons={icons}
          onOpen={(p) => void selectNote(p)}
          onChanged={() => void refreshNotes()}
          onClose={() => setLinksMenu(null)}
          tr={tr}
        />
      ) : null}

      {iconPick ? (
        <IconPicker
          anchor={iconPick.anchor}
          current={
            iconPick.target.kind === 'page'
              ? (icons.get(iconPick.target.path) ?? null)
              : iconPick.target.kind === 'folder'
                ? (config.folderIcons[iconPick.target.path] ?? null)
                : config.project.icon
          }
          onPick={(icon, stay) => {
            const t = iconPick.target
            if (t.kind === 'page') void setIconOf(t.path, icon)
            else if (t.kind === 'folder') setFolderIcon(t.path, icon)
            else void saveProject({ icon })
            // elegir un icono deja el selector abierto (para probar otros); quitarlo lo cierra
            if (!stay || !icon) setIconPick(null)
          }}
          onClose={() => setIconPick(null)}
          customIcons={files.filter((f) => f.startsWith('_onyx/icons/'))}
          onUpload={uploadIcon}
          colorHint={iconPick.target.kind === 'project' ? tr('project.colorHint') : undefined}
          tr={tr}
        />
      ) : null}

      {settingsMenu}

      {showSync ? <SyncPanel sync={sync} vaultName={name} lang={lang} onClose={() => setShowSync(false)} tr={tr} /> : null}

      {showAi && aiOn ? (
        <AiDialog
          bridge={isNote ? aiBridge.current : null}
          configured={aiConfigured}
          lang={lang}
          onOpenSettings={() => {
            setShowAi(false)
            setSettings('ai')
          }}
          onClose={() => setShowAi(false)}
          tr={tr}
        />
      ) : null}

      {updates}

      {showImport ? (
        <ImportDialog
          lang={lang}
          onDone={(r) => {
            void refreshNotes()
            flash(tr('import.done', { notes: r.notes, bases: r.bases, files: r.files, folder: r.folder }))
          }}
          onClose={() => setShowImport(false)}
          tr={tr}
        />
      ) : null}

      {exportReq ? (
        <ExportDialog
          roots={exportReq.roots}
          name={exportReq.name}
          project={exportReq.project}
          deps={{ lang, tr, callouts, files: [...new Set([...notes.map((n) => n.path), ...files])], icons }}
          onDone={(outcome) => {
            setExportReq(null)
            if (outcome === 'saved') flash(tr('export.done'))
          }}
          onClose={() => setExportReq(null)}
          tr={tr}
        />
      ) : null}

      {projectDialog ? (
        <ProjectDialog
          mode={projectDialog}
          onCreate={createVault}
          onUseFolder={() => {
            setProjectDialog(null)
            void chooseVault()
          }}
          onClone={cloneVault}
          onClose={() => setProjectDialog(null)}
          lang={lang}
          tr={tr}
        />
      ) : null}

      {sync.conflicts ? (
        <ConflictDialog
          key={sync.conflicts.map((c) => c.path).join('|')}
          conflicts={sync.conflicts}
          busy={sync.busy}
          onResolve={(r) => void sync.resolve(r)}
          onAbort={() => void sync.abort()}
          onClose={sync.closeConflicts}
          tr={tr}
        />
      ) : null}

      {showSearch ? (
        <SearchDialog
          scope={hoistNode?.path && hoistDir ? { page: hoistNode.path, dir: hoistDir, name: hoistNode.name } : null}
          notes={pageList}
          recent={recent}
          icons={icons}
          indexing={indexing}
          onOpen={(p, find) => {
            if (find && p === selected) editorActions.find(find)
            else if (find) Object.assign(pendingFind, { path: p, text: find })
            void selectNote(p)
          }}
          onCreate={(title) => {
            pendingFocus.body = true
            void newNote(title)
          }}
          onClose={() => setShowSearch(false)}
          tr={tr}
        />
      ) : null}

      {palette ? (
        <CommandPalette
          mode={palette === 'templates-insert' || palette === 'templates-new' ? 'templates' : palette}
          notes={notes}
          commands={commands}
          templates={templates}
          onPickTemplate={(p) => void (palette === 'templates-insert' ? insertTemplate(p) : newFromTemplate(p))}
          onOpenNote={(path) => void selectNote(path)}
          onCreateNote={(title) => void newNote(title)}
          onClose={() => setPalette(null)}
          tr={tr}
        />
      ) : null}

      {historyFor ? (
        <HistoryDialog
          path={historyFor}
          lang={lang}
          tr={tr}
          onClose={() => setHistoryFor(null)}
          beforeRestore={flush}
          onRestored={() => {
            if (selectedRef.current === historyFor) setReloadSeq((s) => s + 1)
            void refreshNotes()
          }}
        />
      ) : null}

      {confirmReq ? <ConfirmDialog req={confirmReq} onClose={() => setConfirmReq(null)} /> : null}

      {renaming ? (
        <div className="dialog-overlay" role="dialog" aria-modal="true" aria-label={tr('rename.noteTitle')} onMouseDown={() => setRenaming(null)}>
          <div className="dialog" onMouseDown={(e) => e.stopPropagation()}>
            <h2>{tr('rename.noteTitle')}</h2>
            <div className="dialog-label">
              {tr('rename.label')}
              <input
                autoFocus
                type="text"
                value={renaming.value}
                onChange={(e) => setRenaming({ ...renaming, value: e.target.value, error: undefined })}
                onKeyDown={async (e) => {
                  if (e.key === 'Enter') {
                    const ok = await renameNote(renaming.path, renaming.value)
                    if (ok) setRenaming(null)
                    else setRenaming({ ...renaming, error: tr('error.exists') })
                  }
                  if (e.key === 'Escape') setRenaming(null)
                }}
              />
            </div>
            {renaming.error ? <p className="dialog-msg">{renaming.error}</p> : null}
            <div className="dialog-actions">
              <button className="btn-ghost" onClick={() => setRenaming(null)}>
                {tr('rename.cancel')}
              </button>
              <button
                className="btn-primary"
                onClick={async () => {
                  const ok = await renameNote(renaming.path, renaming.value)
                  if (ok) setRenaming(null)
                  else setRenaming({ ...renaming, error: tr('error.exists') })
                }}
              >
                {tr('rename.confirm')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {looseLayer}
    </div>
  )
}

/** Palabras, caracteres y minutos de lectura (de la selección, si la hay). */
function PageStats({ tr, lang }: { tr: (key: I18nKey, vars?: Record<string, string | number>) => string; lang: Lang }) {
  const [stats] = useState(() => editorActions.stats())
  if (!stats) return null
  const fmt = new Intl.NumberFormat(lang)
  const vars = { words: fmt.format(stats.words), chars: fmt.format(stats.chars), min: Math.max(1, Math.round(stats.words / 220)) }
  return <span className="page-menu-stats">{tr(stats.selection ? 'page.statsSelection' : 'page.stats', vars)}</span>
}

/** Menú «…» de la página (barra superior); `'sep'` separa grupos. */
type PageMenuItem = { icon: React.ReactNode; label: string; kbd?: string; danger?: boolean; checked?: boolean; run: () => void } | 'sep'

function PageMenu({ anchor, items, footer, onClose }: { anchor: DOMRect; items: readonly PageMenuItem[]; footer?: React.ReactNode; onClose: () => void }) {
  const ref = useOutsideClose<HTMLDivElement>(onClose)
  return (
    <div
      ref={ref}
      className="context-menu page-menu"
      style={{ top: anchor.bottom + 6, right: Math.max(8, window.innerWidth - anchor.right) }}
      role="menu"
    >
      {items.map((it, i) =>
        it === 'sep' ? (
          <div key={i} className="context-sep" />
        ) : (
          <button
            key={i}
            role={it.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
            aria-checked={it.checked}
            className={it.danger ? 'is-danger' : ''}
            onClick={() => {
              onClose()
              it.run()
            }}
          >
            {it.icon} {it.label}
            {it.kbd ? <kbd>{it.kbd}</kbd> : null}
            {it.checked ? <Check size={14} className="menu-check" /> : null}
          </button>
        ),
      )}
      {footer ? <div className="page-menu-footer">{footer}</div> : null}
    </div>
  )
}

/** La página `path` y las que tiene encima en el árbol (de la raíz hacia abajo). */
function chainOf(tree: readonly PageNode[], path: string): PageNode[] {
  const walk = (nodes: readonly PageNode[], trail: PageNode[]): PageNode[] | null => {
    for (const n of nodes) {
      if (n.path === path) return [...trail, n]
      const hit = walk(n.children, [...trail, n])
      if (hit) return hit
    }
    return null
  }
  return walk(tree, []) ?? []
}

/** Nodo del árbol de una carpeta (carpeta suelta o página con subpáginas). */
function findFolder(tree: readonly PageNode[], folder: string): PageNode | null {
  for (const n of tree) {
    if (n.folder === folder) return n
    const hit = findFolder(n.children, folder)
    if (hit) return hit
  }
  return null
}
