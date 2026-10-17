import { useCallback, useEffect, useState } from 'react'
import { api, setVaultRoot, type VaultInfo } from './api'
import { NoteEditor, type EditorStatus } from './components/NoteEditor'
import { Sidebar } from './components/Sidebar'
import { StatusBar } from './components/StatusBar'
import { Welcome } from './components/Welcome'
import { detectLang, t, type I18nKey, type Lang } from '@onyx/i18n'
import type { NoteSummary } from '@onyx/format'
import type { SidebarItem } from './components/Sidebar'

export function App() {
  const [lang, setLang] = useState<Lang>(() => (localStorage.getItem('onyx.lang') as Lang) || detectLang())
  const [theme, setTheme] = useState<'dark' | 'light'>(() => localStorage.getItem('onyx.theme') === 'light' ? 'light' : 'dark')
  const tr = useCallback((key: I18nKey, vars?: Record<string, string | number>) => t(lang, key, vars), [lang])

  // undefined = cargando, null = sin vault configurado
  const [vault, setVault] = useState<VaultInfo | null | undefined>(undefined)
  const [notes, setNotes] = useState<NoteSummary[]>([])
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editorStatus, setEditorStatus] = useState<EditorStatus>('saved')
  const [reloadSeq, setReloadSeq] = useState(0)

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('onyx.theme', theme)
  }, [theme])
  useEffect(() => localStorage.setItem('onyx.lang', lang), [lang])

  const refreshNotes = useCallback(async () => {
    setNotes(await api.listNotes())
  }, [])

  useEffect(() => {
    ;(async () => {
      try {
        const info = await api.vaultInfo()
        if (info) setVaultRoot(info.root)
        setVault(info)
        if (info) await refreshNotes()
      } catch (e) {
        setError(String(e))
        setVault(null)
      }
    })()
  }, [refreshNotes])

  // Cambios externos (otro editor, la propia app en otra ventana): refresca la lista
  // y avisa a la nota abierta para que decida si recarga (solo si no hay cambios sin guardar).
  useEffect(() => {
    const unlisten = api.onVaultChanged(async (e) => {
      await refreshNotes()
      if (selected && e.paths.includes(selected)) setReloadSeq((s) => s + 1)
    })
    return () => {
      unlisten.then((f) => f())
    }
  }, [selected, refreshNotes])

  const chooseVault = useCallback(async () => {
    const dir = await api.chooseVaultFolder()
    if (!dir) return
    try {
      const info = await api.openVault(dir)
      setVaultRoot(info.root)
      setVault(info)
      await refreshNotes()
      setError(null)
    } catch (e) {
      setError(tr('error.vaultOpen', { msg: String(e) }))
    }
  }, [refreshNotes, tr])

  const newNote = useCallback(async () => {
    const stamp = new Date().toLocaleString(lang === 'es' ? 'es-ES' : 'en-US')
    const path = await api.createNote(`${tr('note.newDefault')} — ${stamp}`)
    await refreshNotes()
    setSelected(path)
  }, [lang, refreshNotes, tr])

  // Búsqueda real (FTS5 en el núcleo) con debounce; sin query, lista completa.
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
    }, 150)
    return () => window.clearTimeout(timer)
  }, [query])

  const items: SidebarItem[] = searchResults ?? notes.filter((n) =>
    `${n.title}\n${n.path}`.toLowerCase().includes(query.trim().toLowerCase()),
  ).map((n) => ({ path: n.path, title: n.title }))

  if (vault === undefined) return <div className="boot" aria-busy="true" />

  if (!vault) return <Welcome onChoose={chooseVault} error={error} tr={tr} />

  return (
    <div className="layout">
      <Sidebar
        items={items}
        total={notes.length}
        query={query}
        onQuery={setQuery}
        selected={selected}
        onSelect={setSelected}
        onNew={newNote}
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
        theme={theme}
        onTheme={setTheme}
        lang={lang}
        onLang={setLang}
        error={error}
        tr={tr}
      />
    </div>
  )
}
