import { useCallback, useEffect, useRef, useState } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { detectLang, t, type I18nKey, type Lang } from '@onyx/i18n'
import { resolveWiki, type NoteSummary } from '@onyx/format'
import { api, errorText, isCmdError, setVaultRoot, type VaultInfo } from './api'
import { CommandPalette, type PaletteCommand } from './components/CommandPalette'
import { HistoryDialog } from './components/HistoryDialog'
import { NoteEditor, type EditorStatus } from './components/NoteEditor'
import { SettingsMenu } from './components/SettingsMenu'
import { Sidebar, type SidebarItem } from './components/Sidebar'
import { StatusBar } from './components/StatusBar'
import { TitleBar } from './components/TitleBar'
import { Welcome } from './components/Welcome'

const win = getCurrentWindow()

export function App() {
  const [lang, setLang] = useState<Lang>(() => (localStorage.getItem('onyx.lang') as Lang) || detectLang())
  const [theme, setTheme] = useState<'dark' | 'light'>(() =>
    localStorage.getItem('onyx.theme') === 'light' ? 'light' : 'dark',
  )
  const tr = useCallback((key: I18nKey, vars?: Record<string, string | number>) => t(lang, key, vars), [lang])

  // undefined = cargando, null = sin vault configurado
  const [vault, setVault] = useState<VaultInfo | null | undefined>(undefined)
  const [notes, setNotes] = useState<NoteSummary[]>([])
  const [files, setFiles] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editorStatus, setEditorStatus] = useState<EditorStatus>('saved')
  const [reloadSeq, setReloadSeq] = useState(0)
  const [indexing, setIndexing] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [showCloseDialog, setShowCloseDialog] = useState(false)
  const [historyFor, setHistoryFor] = useState<string | null>(null)
  const [palette, setPalette] = useState<'notes' | 'commands' | null>(null)
  const [renaming, setRenaming] = useState<{ path: string; value: string; error?: string } | null>(null)
  /** Rutas con cambios sin guardar (circulito en el sidebar). */
  const [dirtyPaths, setDirtyPaths] = useState<Set<string>>(new Set())
  const flushRef = useRef<() => Promise<void>>(async () => {})
  const selectedRef = useRef<string | null>(null)
  selectedRef.current = selected

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('onyx.theme', theme)
  }, [theme])
  useEffect(() => {
    localStorage.setItem('onyx.lang', lang)
    document.documentElement.lang = lang
  }, [lang])

  const refreshNotes = useCallback(async () => {
    const [n, f] = await Promise.all([api.listNotes(), api.listFiles()])
    setNotes(n)
    setFiles(f)
  }, [])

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
        if (info) await refreshNotes()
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
    const unlistenIndex = api.onIndexReady(() => setIndexing(false))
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

  const selectNote = useCallback(
    async (path: string | null) => {
      if (path === selectedRef.current) return
      await flush()
      setSelected(path)
    },
    [flush],
  )

  const chooseVault = useCallback(async () => {
    const dir = await api.chooseVaultFolder()
    if (!dir) return
    try {
      await flush()
      const info = await api.openVault(dir)
      setVaultRoot(info.root)
      setSelected(null)
      setVault(info)
      setIndexing(true)
      await refreshNotes()
      setError(null)
    } catch (e) {
      setError(tr('error.vaultOpen', { msg: errorText(lang, e) }))
    }
  }, [refreshNotes, tr, lang, flush])

  const newNote = useCallback(
    async (title?: string) => {
      try {
        const untitled = tr('note.untitled')
        const path = await api.createNote(title ?? untitled, untitled)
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
        if (found.toLowerCase().endsWith('.md')) await selectNote(found)
        return
      }
      await newNote(file.split('/').pop() ?? file)
    },
    [files, selectNote, newNote],
  )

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
        if (selectedRef.current === path) setSelected(out.path)
        else if (selectedRef.current && out.updated.includes(selectedRef.current)) setReloadSeq((s) => s + 1)
        await refreshNotes()
        return true
      } catch (e) {
        if (!isCmdError(e, 'exists')) showError(e)
        return false
      }
    },
    [refreshNotes, showError, flush],
  )

  const onAssetRenamed = useCallback(() => void refreshNotes(), [refreshNotes])

  const registerFlush = useCallback((fn: () => Promise<void>) => {
    flushRef.current = fn
  }, [])

  // Búsqueda (FTS5 por prefijo en el núcleo) con debounce; sin query, lista completa.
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
        setSearchResults(null)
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
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [newNote])

  const commands: PaletteCommand[] = [
    { id: 'new', label: tr('cmd.newNote'), shortcut: 'Ctrl+N', run: () => void newNote() },
    { id: 'open', label: tr('cmd.openNote'), shortcut: 'Ctrl+O', run: () => setTimeout(() => setPalette('notes')) },
    {
      id: 'search',
      label: tr('cmd.search'),
      shortcut: 'Ctrl+Shift+F',
      run: () => setTimeout(() => document.getElementById('onyx-search')?.focus()),
    },
    { id: 'theme', label: tr('cmd.toggleTheme'), run: () => setTheme((x) => (x === 'dark' ? 'light' : 'dark')) },
    { id: 'lang', label: tr('cmd.toggleLang'), run: () => setLang((l) => (l === 'es' ? 'en' : 'es')) },
    { id: 'settings', label: tr('cmd.settings'), run: () => setShowSettings(true) },
    { id: 'vault', label: tr('cmd.changeVault'), run: () => void chooseVault() },
    ...(selected
      ? [
          { id: 'history', label: tr('cmd.history'), run: () => setHistoryFor(selected) },
          {
            id: 'rename',
            label: tr('cmd.rename'),
            run: () => setRenaming({ path: selected, value: notes.find((n) => n.path === selected)?.title ?? '' }),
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

  const items: SidebarItem[] =
    searchResults ??
    notes
      .filter((n) => `${n.title}\n${n.path}`.toLowerCase().includes(query.trim().toLowerCase()))
      .map((n) => ({ path: n.path, title: n.title }))

  if (vault === undefined) return <div className="boot" aria-busy="true" />

  if (!vault) return <Welcome onChoose={chooseVault} error={error} tr={tr} />

  return (
    <div className="app-frame">
      <TitleBar tr={tr} />
      <div className="layout">
        <Sidebar
          items={items}
          total={notes.length}
          query={query}
          onQuery={setQuery}
          selected={selected}
          onSelect={(p) => void selectNote(p)}
          onNew={() => void newNote()}
          onDelete={deleteNote}
          onRename={(path) => {
            const current = notes.find((n) => n.path === path)
            setRenaming({ path, value: current?.title ?? path })
          }}
          onHistory={(path) => setHistoryFor(path)}
          dirtyPaths={dirtyPaths}
          vaultRoot={vault.root}
          tr={tr}
        />
        <main className="main">
          {selected ? (
            <NoteEditor
              key={selected}
              path={selected}
              lang={lang}
              reloadSeq={reloadSeq}
              onStatus={setEditorStatus}
              files={files}
              registerFlush={registerFlush}
              onRenameTitle={(title) => renameNote(selected, title)}
              onOpenLink={(target) => void openLink(target)}
              onAssetRenamed={onAssetRenamed}
            />
          ) : (
            <div className="empty-state">
              <p>{tr('sidebar.empty')}</p>
            </div>
          )}
        </main>
        <StatusBar
          status={selected ? editorStatus : 'saved'}
          notesCount={notes.length}
          indexing={indexing}
          theme={theme}
          onTheme={setTheme}
          lang={lang}
          onLang={setLang}
          onSettings={() => setShowSettings(true)}
          error={error}
          tr={tr}
        />
      </div>

      {showSettings ? (
        <SettingsMenu
          lang={lang}
          onLang={setLang}
          theme={theme}
          onTheme={setTheme}
          vaultRoot={vault.root}
          onChangeVault={chooseVault}
          onClose={() => setShowSettings(false)}
          tr={tr}
        />
      ) : null}

      {palette ? (
        <CommandPalette
          mode={palette}
          notes={notes}
          commands={commands}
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
