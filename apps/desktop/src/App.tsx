import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { detectLang, t, type I18nKey, type Lang } from '@onyx/i18n'
import {
  addDays,
  buildPageTree,
  childFolderOf,
  dailyNotePath,
  dateOfDailyNote,
  dirOf,
  expandTemplate,
  frontmatterBlock,
  isoDate,
  newBaseText,
  newKanbanText,
  isTemplate,
  noteName,
  resolveVaultConfig,
  resolveWiki,
  toggleTaskLine,
  type MoveOutcome,
  type NoteSummary,
  type PageNode,
  type PropType,
  type ResolvedConfig,
  type TagCount,
  type TaskInfo,
} from '@onyx/format'
import { api, errorText, isCmdError, setVaultRoot, type VaultInfo } from './api'
import { AssetsView } from './components/AssetsView'
import { BasePage } from './components/BasePage'
import { Calendar } from './components/Calendar'
import { CommandPalette, type PaletteCommand } from './components/CommandPalette'
import { HistoryDialog } from './components/HistoryDialog'
import { CURSOR_MARK, NoteEditor, type EditorStatus, type InsertTemplate } from './components/NoteEditor'
import { SettingsMenu, type VaultSettings } from './components/SettingsMenu'
import { Sidebar, type MainView, type SidebarItem } from './components/Sidebar'
import { StatusBar } from './components/StatusBar'
import { SyncPanel } from './components/SyncPanel'
import { ConflictDialog } from './components/ConflictDialog'
import { useSync } from './useSync'
import { GraphView } from './components/GraphView'
import { ImportDialog } from './components/ImportDialog'
import { UpdateBanner } from './components/UpdateBanner'
import { findUpdate, type Update } from './updater'
import { pluginHost, usePlugins } from './plugins/host'
import { AiDialog } from './components/AiDialog'
import type { AiBridge } from './ai'
import { editorActions } from './editorActions'
import { TagView } from './components/TagView'
import { TasksView } from './components/TasksView'
import { TitleBar } from './components/TitleBar'
import { Welcome } from './components/Welcome'
import { applyAppearance, loadAppearance, saveAppearance, themeOf, type Appearance } from './appearance'
import { configCallouts, parseSnippetCallouts, type CalloutType } from './callouts'
import type { QueryActions } from './queryData'

const win = getCurrentWindow()

type Palette = 'notes' | 'commands' | 'templates-insert' | 'templates-new'

export function App() {
  const [lang, setLang] = useState<Lang>(() => (localStorage.getItem('onyx.lang') as Lang) || detectLang())
  const [appearance, setAppearance] = useState<Appearance>(loadAppearance)
  const theme = themeOf(appearance.theme).scheme
  /** Claro/oscuro rápido (barra de estado, paleta): el tema Onyx de ese esquema. */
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
  const [notes, setNotes] = useState<NoteSummary[]>([])
  const [files, setFiles] = useState<string[]>([])
  const [tags, setTags] = useState<TagCount[]>([])
  const [config, setConfig] = useState<ResolvedConfig>(() => resolveVaultConfig(null, lang))
  /** Sube cada vez que el vault cambia: las vistas vuelven a pedir sus datos. */
  const [dataSeq, setDataSeq] = useState(0)
  /** Sube con cada guardado propio: las consultas incrustadas se recalculan. */
  const [savedSeq, setSavedSeq] = useState(0)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [view, setView] = useState<MainView>('note')
  const [activeTag, setActiveTag] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [editorStatus, setEditorStatus] = useState<EditorStatus>('saved')
  const [reloadSeq, setReloadSeq] = useState(0)
  const [indexing, setIndexing] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [showCloseDialog, setShowCloseDialog] = useState(false)
  const [historyFor, setHistoryFor] = useState<string | null>(null)
  const [palette, setPalette] = useState<Palette | null>(null)
  const [renaming, setRenaming] = useState<{ path: string; value: string; error?: string } | null>(null)
  /** Rutas con cambios sin guardar (circulito en el sidebar). */
  const [dirtyPaths, setDirtyPaths] = useState<Set<string>>(new Set())
  const flushRef = useRef<() => Promise<void>>(async () => {})
  const insertRef = useRef<InsertTemplate | null>(null)
  const selectedRef = useRef<string | null>(null)
  selectedRef.current = selected

  useEffect(() => {
    applyAppearance(appearance)
    saveAppearance(appearance)
  }, [appearance])
  useEffect(() => {
    localStorage.setItem('onyx.lang', lang)
    document.documentElement.lang = lang
  }, [lang])

  const flash = useCallback((text: string) => {
    setToast(text)
    window.setTimeout(() => setToast(null), 3500)
  }, [])

  const refreshNotes = useCallback(async () => {
    const [n, f, tg] = await Promise.all([api.listNotes(), api.listFiles(), api.listTags().catch(() => [])])
    setNotes(n)
    setFiles(f)
    setTags(tg)
    setDataSeq((s) => s + 1)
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

  useEffect(() => {
    ;(async () => {
      try {
        const info = await api.vaultInfo()
        if (info) {
          setVaultRoot(info.root)
          setIndexing(true)
        }
        setVault(info)
        if (info) await Promise.all([refreshNotes(), refreshConfig()])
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
    return () => {
      unlisten.then((f) => f())
      unlistenIndex.then((f) => f())
    }
  }, [refreshNotes])

  /** Guarda lo pendiente del editor; siempre antes de cambiar de nota o tocar archivos. */
  const flush = useCallback(async () => {
    try {
      await flushRef.current()
    } catch (e) {
      console.error('onyx: error al guardar', e)
    }
  }, [])

  const sync = useSync({ active: !!vault, flush, lang })
  /** Pantallas estrechas (móvil): la barra lateral es un cajón */
  const [navOpen, setNavOpen] = useState(false)
  /** Nota en la que se centra el grafo local (la última abierta) */
  const [graphCenter, setGraphCenter] = useState<string | null>(null)
  useEffect(() => {
    if (selected) setGraphCenter(selected)
  }, [selected])
  const [showSync, setShowSync] = useState(false)
  const [showImport, setShowImport] = useState(false)
  // plugins del vault: se cargan al abrirlo (cada uno en su worker)
  const plugins = usePlugins()
  const openLinkRef = useRef<(target: string) => unknown>(() => {})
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

  // asistente de IA (Ctrl+J, ✨ en la selección, /ia)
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
  editorActions.openAi = () => setShowAi(true)

  // actualizaciones: se buscan en segundo plano poco después de abrir
  const [update, setUpdate] = useState<Update | null>(null)
  useEffect(() => {
    if (!vault) return
    const timer = window.setTimeout(() => {
      findUpdate()
        .then(setUpdate)
        .catch(() => {}) // build sin canal de actualizaciones
    }, 8000)
    return () => window.clearTimeout(timer)
  }, [vault])

  const selectNote = useCallback(
    async (path: string | null) => {
      setView('note')
      setNavOpen(false)
      if (path === selectedRef.current) return
      await flush()
      setSelected(path)
    },
    [flush],
  )

  /** Abre `open()` como vault actual (elegido o recién clonado). */
  const switchVault = useCallback(
    async (open: () => Promise<VaultInfo>, errorKey: 'error.vaultOpen' | 'error.vaultClone') => {
      try {
        await flush()
        const info = await open()
        setVaultRoot(info.root)
        setSelected(null)
        setView('note')
        setVault(info)
        setIndexing(true)
        await Promise.all([refreshNotes(), refreshConfig()])
        setError(null)
      } catch (e) {
        setError(tr(errorKey, { msg: errorText(lang, e) }))
      }
    },
    [refreshNotes, refreshConfig, tr, lang, flush],
  )

  const chooseVault = useCallback(async () => {
    const dir = await api.chooseVaultFolder()
    if (dir) await switchVault(() => api.openVault(dir), 'error.vaultOpen')
  }, [switchVault])

  /** Otro equipo: clona el vault de GitHub (u otro remoto) en una carpeta elegida. */
  const cloneVault = useCallback(
    async (url: string, token: string) => {
      const parent = await api.chooseVaultFolder()
      if (!parent) return
      await switchVault(async () => {
        if (token.trim()) await api.githubSetToken(token)
        return api.cloneVault(url, parent)
      }, 'error.vaultClone')
    },
    [switchVault],
  )

  const newNote = useCallback(
    async (title?: string, dir = '', content?: string) => {
      try {
        const untitled = tr('note.untitled')
        const path = await api.createNote(title ?? untitled, untitled, dir, content)
        await refreshNotes()
        await selectNote(path)
        return path
      } catch (e) {
        showError(e)
        return null
      }
    },
    [refreshNotes, selectNote, tr, showError],
  )

  /** `[[wikilink]]`: abre la nota; si no existe, la crea (como Obsidian). */
  const openLink = useCallback(
    async (target: string) => {
      const file = target.split('#')[0].trim()
      const from = selectedRef.current ?? ''
      if (!file) return
      const found = resolveWiki(from, file, files)
      if (found) {
        if (/\.(md|base)$/i.test(found)) await selectNote(found)
        return
      }
      await newNote(file.split('/').pop() ?? file)
    },
    [files, selectNote, newNote],
  )
  openLinkRef.current = openLink

  // el estado del editor alimenta el circulito de "sin guardar" del sidebar
  useEffect(() => {
    setDirtyPaths((prev) => {
      const next = new Set(prev)
      const dirty = editorStatus === 'dirty' || editorStatus === 'saving'
      if (selected && dirty) next.add(selected)
      else next.delete(selected ?? '')
      return next
    })
  }, [editorStatus, selected])

  // cierre de la app: si hay cambios pendientes, se pregunta primero
  useEffect(() => {
    const unlistenP = win.onCloseRequested(async (event) => {
      if (dirtyPaths.size === 0) return
      event.preventDefault()
      setShowCloseDialog(true)
    })
    return () => {
      unlistenP.then((f) => f())
    }
  }, [dirtyPaths])

  const closeAndExit = useCallback(
    async (save: boolean) => {
      if (save) await flush()
      setShowCloseDialog(false)
      setDirtyPaths(new Set())
      await win.destroy()
    },
    [flush],
  )

  /** Tras mover/renombrar: la nota abierta sigue abierta en su ruta nueva. */
  const followMove = useCallback((out: MoveOutcome) => {
    const current = selectedRef.current
    if (!current) return
    const moved = out.moved.find((m) => m.from === current)
    if (moved) setSelected(moved.to)
    else if (out.updated.includes(current)) setReloadSeq((s) => s + 1)
  }, [])

  /** Borra una página (y sus subpáginas) moviéndolas a la papelera. */
  const deletePage = useCallback(
    async (node: PageNode) => {
      try {
        await flush()
        const current = selectedRef.current
        const inside = node.path && node.folder === dirOf(node.path)
        const gone = (p: string) => p === node.path || (!!node.folder && p.startsWith(`${node.folder}/`))
        if (current && gone(current)) setSelected(null)
        if (node.path && !inside) await api.deleteNote(node.path)
        if (node.folder) await api.trashPath(node.folder)
        await refreshNotes()
      } catch (e) {
        showError(e)
      }
    },
    [refreshNotes, showError, flush],
  )

  const deleteNote = useCallback(
    async (path: string) => {
      try {
        if (selectedRef.current === path) {
          await flush()
          setSelected(null)
        }
        await api.deleteNote(path)
        await refreshNotes()
      } catch (e) {
        showError(e)
      }
    },
    [refreshNotes, showError, flush],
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
      } catch (e) {
        if (isCmdError(e, 'exists')) flash(tr('error.exists'))
        else showError(e)
      }
    },
    [flush, followMove, refreshNotes, showError, flash, tr],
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
        const text = out.cursor === null ? out.text : out.text.slice(0, out.cursor) + CURSOR_MARK + out.text.slice(out.cursor)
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

  const dailyPaths = useMemo(() => new Set(notes.map((n) => n.path.toLowerCase())), [notes])
  const currentDay = useMemo(
    () =>
      selected && (!config.daily.folder || selected.startsWith(`${config.daily.folder}/`))
        ? dateOfDailyNote(selected, config.daily, lang)
        : null,
    [selected, config, lang],
  )

  const saveVaultSettings = useCallback(
    async (s: VaultSettings) => {
      try {
        const daily = { folder: s.dailyFolder, format: s.dailyFormat || 'YYYY-MM-DD', template: s.dailyTemplate }
        if (config.dailySource === 'obsidian') await api.writeVaultConfig('daily_notes', daily)
        else await api.writeVaultConfig('onyx', { daily })
        if (config.templatesSource === 'obsidian') await api.writeVaultConfig('templates', { folder: s.templatesFolder })
        else await api.writeVaultConfig('onyx', { templates: { folder: s.templatesFolder } })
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

  const openTag = useCallback(
    async (tag: string) => {
      await flush()
      setActiveTag(tag)
      setView('tag')
    },
    [flush],
  )

  const openView = useCallback(
    async (v: MainView) => {
      await flush()
      setNavOpen(false)
      setView(v)
    },
    [flush],
  )

  /** Las plantillas no cuentan como notas (tareas, grafo). */
  const excludeTemplates = useCallback((p: string) => isTemplate(p, config.templates), [config.templates])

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
        const path = await api.createFile(tr('base.untitled'), tr('base.untitled'), dir, 'base', newBaseText(tr('base.defaultView'), dir || undefined))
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

  // Búsqueda (FTS5 por prefijo en el núcleo) con debounce; sin query, el árbol.
  const [searchResults, setSearchResults] = useState<SidebarItem[] | null>(null)
  useEffect(() => {
    const q = query.trim()
    if (!q) {
      setSearchResults(null)
      return
    }
    const timer = window.setTimeout(async () => {
      try {
        const hits = await api.searchNotes(q)
        setSearchResults(hits.map((h) => ({ path: h.path, title: h.title, snippet: h.snippet })))
      } catch {
        setSearchResults([])
      }
    }, 120)
    return () => window.clearTimeout(timer)
  }, [query, indexing])

  // Atajos globales (como Notion/Obsidian)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey
      if (!mod || e.altKey) return
      const key = e.key.toLowerCase()
      if (key === 'p' && !e.shiftKey) setPalette('commands')
      else if (key === 'o' && !e.shiftKey) setPalette('notes')
      else if (key === 'n' && !e.shiftKey) void newNote()
      else if (key === 'f' && e.shiftKey) document.getElementById('onyx-search')?.focus()
      else if (key === 'd' && e.shiftKey) void openDaily()
      else if (key === 'g' && !e.shiftKey) void openView('graph')
      else if (key === 'j' && !e.shiftKey) setShowAi(true)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [newNote, openDaily, openView])

  const tree = useMemo(
    () =>
      buildPageTree([
        ...notes.map((n) => n.path),
        ...files.filter((f) => /\.base$/i.test(f) && !f.startsWith('_onyx/')),
      ]),
    [notes, files],
  )

  const later = (fn: () => void) => () => setTimeout(fn)
  const commands: PaletteCommand[] = [
    { id: 'new', label: tr('cmd.newNote'), shortcut: 'Ctrl+N', run: () => void newNote() },
    { id: 'open', label: tr('cmd.openNote'), shortcut: 'Ctrl+O', run: later(() => setPalette('notes')) },
    {
      id: 'search',
      label: tr('cmd.search'),
      shortcut: 'Ctrl+Shift+F',
      run: later(() => document.getElementById('onyx-search')?.focus()),
    },
    { id: 'today', label: tr('cmd.today'), shortcut: 'Ctrl+Shift+D', run: () => void openDaily() },
    { id: 'yesterday', label: tr('cmd.yesterday'), run: () => void openDaily(addDays(new Date(), -1)) },
    { id: 'tomorrow', label: tr('cmd.tomorrow'), run: () => void openDaily(addDays(new Date(), 1)) },
    { id: 'tasks', label: tr('cmd.tasks'), run: () => void openView('tasks') },
    { id: 'assets', label: tr('cmd.assets'), run: () => void openView('assets') },
    { id: 'graph', label: tr('cmd.graph'), shortcut: 'Ctrl+G', run: () => void openView('graph') },
    { id: 'newFromTemplate', label: tr('cmd.newFromTemplate'), run: later(() => setPalette('templates-new')) },
    { id: 'newBase', label: tr('cmd.newBase'), run: () => void newBase() },
    { id: 'newKanban', label: tr('cmd.newKanban'), run: () => void newKanban() },
    { id: 'theme', label: tr('cmd.toggleTheme'), run: () => setTheme((x) => (x === 'dark' ? 'light' : 'dark')) },
    { id: 'lang', label: tr('cmd.toggleLang'), run: () => setLang((l) => (l === 'es' ? 'en' : 'es')) },
    { id: 'settings', label: tr('cmd.settings'), run: () => setShowSettings(true) },
    { id: 'vault', label: tr('cmd.changeVault'), run: () => void chooseVault() },
    { id: 'syncNow', label: tr('cmd.syncNow'), run: () => void sync.syncNow() },
    { id: 'syncPanel', label: tr('cmd.syncPanel'), run: () => setShowSync(true) },
    { id: 'importNotion', label: tr('cmd.importNotion'), run: () => setShowImport(true) },
    { id: 'ai', label: tr('cmd.ai'), shortcut: 'Ctrl+J', run: () => setShowAi(true) },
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
          {
            id: 'rename',
            label: tr('cmd.rename'),
            run: () => setRenaming({ path: selected, value: noteName(selected) }),
          },
          {
            id: 'delete',
            label: tr('cmd.delete'),
            run: () => {
              if (window.confirm(tr('menu.confirmDelete'))) void deleteNote(selected)
            },
          },
        ]
      : []),
  ]

  if (vault === undefined) return <div className="boot" aria-busy="true" />

  if (!vault) return <Welcome onChoose={chooseVault} onClone={cloneVault} error={error} tr={tr} />

  const main = () => {
    if (view === 'tasks') {
      return (
        <TasksView
          seq={dataSeq}
          lang={lang}
          onOpen={(p) => void selectNote(p)}
          onToggle={toggleTask}
          exclude={excludeTemplates}
          tr={tr}
        />
      )
    }
    if (view === 'assets') {
      return (
        <AssetsView
          seq={dataSeq}
          lang={lang}
          onOpen={(p) => void selectNote(p)}
          onChanged={async () => {
            await refreshNotes()
            if (selectedRef.current) setReloadSeq((s) => s + 1)
          }}
          beforeChange={flush}
          tr={tr}
        />
      )
    }
    if (view === 'graph') {
      return (
        <GraphView
          seq={dataSeq + savedSeq}
          lang={lang}
          current={graphCenter}
          onOpen={(p) => void selectNote(p)}
          onOpenTag={(tag) => void openTag(tag)}
          exclude={excludeTemplates}
          tr={tr}
        />
      )
    }
    if (view === 'tag' && activeTag) {
      return <TagView tag={activeTag} seq={dataSeq} onOpen={(p) => void selectNote(p)} tr={tr} />
    }
    if (!selected) {
      return (
        <div className="empty-state">
          <p>{notes.length ? tr('main.empty') : tr('sidebar.empty')}</p>
        </div>
      )
    }
    if (/\.base$/i.test(selected)) {
      return (
        <BasePage
          key={selected}
          path={selected}
          reloadSeq={reloadSeq}
          q={queryActions}
          onRename={(title) => renameNote(selected, title)}
        />
      )
    }
    return (
      <NoteEditor
        key={selected}
        path={selected}
        lang={lang}
        reloadSeq={reloadSeq}
        onStatus={setEditorStatus}
        files={files}
        registerFlush={registerFlush}
        registerInsert={registerInsert}
        onRenameTitle={(title) => renameNote(selected, title)}
        onOpenLink={(target) => void openLink(target)}
        onAssetRenamed={onAssetRenamed}
        refsSeq={dataSeq}
        onOpenNote={(p) => void selectNote(p)}
        onOpenTag={(tag) => void openTag(tag)}
        onVaultTouched={() => void refreshNotes()}
        onSaved={bumpSaved}
        query={queryActions}
        onSetPropertyType={(key, type) => void setPropertyType(key, type)}
        callouts={callouts}
        registerAi={registerAi}
      />
    )
  }

  return (
    <div className="app-frame">
      <TitleBar tr={tr} onMenu={() => setNavOpen((o) => !o)} />
      <div className={`layout ${navOpen ? 'nav-open' : ''}`}>
        {navOpen ? <div className="nav-backdrop" onClick={() => setNavOpen(false)} /> : null}
        <Sidebar
          tree={tree}
          results={searchResults}
          total={notes.length}
          query={query}
          onQuery={setQuery}
          selected={view === 'note' ? selected : null}
          onSelect={(p) => void selectNote(p)}
          onNew={(dir) => void newNote(undefined, dir)}
          onDelete={(node) => void deletePage(node)}
          onRename={(path) => setRenaming({ path, value: noteName(path) })}
          onHistory={(path) => setHistoryFor(path)}
          onMovePage={(path, toDir) => void movePage(path, toDir)}
          dirtyPaths={dirtyPaths}
          vaultRoot={vault.root}
          view={view}
          onToday={() => void openDaily()}
          onTasks={() => void openView('tasks')}
          onAssets={() => void openView('assets')}
          onGraph={() => void openView('graph')}
          tags={tags}
          activeTag={activeTag}
          onTag={(tag) => void openTag(tag)}
          calendar={
            <Calendar
              lang={lang}
              current={currentDay}
              hasNote={(d) => dailyPaths.has(dailyNotePath(d, config.daily, lang).toLowerCase())}
              onPick={(d) => void openDaily(d)}
              tr={tr}
            />
          }
          tr={tr}
        />
        <main className="main">{main()}</main>
        <StatusBar
          status={selected && view === 'note' ? editorStatus : 'saved'}
          notesCount={notes.length}
          indexing={indexing}
          theme={theme}
          onTheme={setTheme}
          lang={lang}
          onLang={setLang}
          onSettings={() => setShowSettings(true)}
          error={error}
          sync={sync}
          onSync={() => setShowSync(true)}
          extra={plugins.statuses}
          tr={tr}
        />
      </div>

      {toast ? <div className="toast">{toast}</div> : null}

      {showSettings ? (
        <SettingsMenu
          lang={lang}
          onLang={setLang}
          appearance={appearance}
          onAppearance={(patch) => setAppearance((a) => ({ ...a, ...patch }))}
          callouts={callouts}
          onSaveCallouts={(list) => void saveCallouts(list)}
          vaultRoot={vault.root}
          onChangeVault={chooseVault}
          onOpenSync={() => {
            setShowSettings(false)
            setShowSync(true)
          }}
          onImport={() => {
            setShowSettings(false)
            setShowImport(true)
          }}
          onUpdateFound={(u) => {
            setShowSettings(false)
            setUpdate(u)
          }}
          onPluginsChanged={() => void pluginHost.load()}
          onAiSaved={setAiConfigured}
          onClose={() => setShowSettings(false)}
          config={config}
          templates={templates}
          onSaveVault={saveVaultSettings}
          tr={tr}
        />
      ) : null}

      {showSync ? (
        <SyncPanel
          sync={sync}
          vaultName={vault.root.split(/[\\/]/).filter(Boolean).pop() ?? 'notas'}
          lang={lang}
          onClose={() => setShowSync(false)}
          tr={tr}
        />
      ) : null}

      {showAi ? (
        <AiDialog
          bridge={selected && view === 'note' ? aiBridge.current : null}
          configured={aiConfigured}
          lang={lang}
          onOpenSettings={() => {
            setShowAi(false)
            setShowSettings(true)
            window.setTimeout(() => document.getElementById('settings-ai')?.scrollIntoView({ block: 'start' }), 100)
          }}
          onClose={() => setShowAi(false)}
          tr={tr}
        />
      ) : null}

      {update ? (
        <UpdateBanner update={update} beforeInstall={flush} onDismiss={() => setUpdate(null)} tr={tr} />
      ) : null}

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

      {showCloseDialog ? (
        <div className="dialog-overlay" role="dialog" aria-modal="true">
          <div className="dialog">
            <h2>{tr('close.unsavedTitle')}</h2>
            <p className="dialog-msg">{tr('close.unsavedBody')}</p>
            <div className="dialog-actions">
              <button className="btn-ghost" onClick={() => setShowCloseDialog(false)}>
                {tr('close.cancel')}
              </button>
              <button className="btn-ghost" onClick={() => void closeAndExit(false)}>
                {tr('close.discard')}
              </button>
              <button className="btn-primary" onClick={() => void closeAndExit(true)}>
                {tr('close.save')}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {renaming ? (
        <div className="dialog-overlay" role="dialog" aria-modal="true">
          <div className="dialog">
            <h2>{tr('rename.noteTitle')}</h2>
            <label className="dialog-label">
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
            </label>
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
    </div>
  )
}
