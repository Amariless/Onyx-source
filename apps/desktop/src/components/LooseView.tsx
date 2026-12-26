import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { EditorEvents } from '@tiptap/core'
import { EditorContent, useEditor, type Editor, type JSONContent } from '@tiptap/react'
import { FileText, FolderOpen, Lock, Plus, X } from 'lucide-react'
import { openMarkdown, parseMarkdown, resolveFrom, saveMarkdown, serializeMarkdown, type MarkdownSource, type OnyxDoc } from '@onyx/format'
import type { I18nKey, Lang } from '@onyx/i18n'
import { api, errorText, isCmdError, looseFileUrl, type LooseTarget } from '../api'
import { EditorEnvContext, type EditorEnv } from '../editorEnv'
import { editorExtensions } from '../editorExtensions'
import { useQuickClose, useStableEditorProps } from '../editorHooks'
import { RELIGHT } from '../extensions'
import { linkSource } from '../linkSuggest'
import { looksLikeMarkdown } from '../fuzzy'
import { noQueryActions } from '../queryData'
import { filterSlash, SlashMenuView, slashEntries, type SlashEntry } from '../slashMenu'
import { clickBelowEnd } from '../editorActions'
import { FormatMenu } from './FormatMenu'
import { FindBar } from './FindBar'
import { TableControls } from './TableControls'
import { WindowControls } from './Topbar'
import { isMobile } from '../platform'

type Tr = (key: I18nKey, vars?: Record<string, string | number>) => string

/** Lo que necesita un proyecto: fuera del menú «/» de un archivo suelto. */
const PROJECT_ONLY = new Set(['page', 'property', 'base', 'dataview', 'tasks-query', 'image', 'attach', 'cover', 'ai'])

const AUTOSAVE_MS = 700

export type LooseTab = LooseTarget & { id: number }

type Status = 'loading' | 'saved' | 'dirty' | 'saving'
/** Algo que pide decidir: cambió fuera con cambios sin guardar, o se borró */
type Problem = 'changed' | 'gone' | null

/**
 * Archivos .md sueltos (ver loose.rs): se editan y se guardan en su sitio,
 * encima de lo que hubiera abierto (el proyecto sigue ahí debajo, intacto).
 * Sin proyecto no hay búsqueda, enlaces entre páginas ni sincronización:
 * se dice una vez arriba y los enlaces a otras páginas lo recuerdan al pulsarlos.
 */
export function LooseView({
  files,
  active,
  onActivate,
  onClose,
  onOpenMore,
  projectName,
  lang,
  tr,
}: {
  files: LooseTab[]
  active: number
  onActivate: (id: number) => void
  onClose: (id: number) => void
  onOpenMore?: () => void
  /** Proyecto abierto debajo (se vuelve a él al cerrar el último) */
  projectName: string | null
  lang: Lang
  tr: Tr
}) {
  const file = files.find((f) => f.id === active) ?? files[0]
  const flushes = useRef(new Map<number, () => Promise<void>>())
  const [notice, setNotice] = useState<string | null>(null)
  useEffect(() => {
    if (!notice) return
    const t = window.setTimeout(() => setNotice(null), 4000)
    return () => window.clearTimeout(t)
  }, [notice])

  const close = async (id: number) => {
    try {
      await flushes.current.get(id)?.()
    } catch {
      // no se pudo guardar: el editor ya lo dice; no se cierra
      return
    }
    onClose(id)
  }

  // Ctrl+W cierra el archivo; Ctrl+O abre otro
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return
      const key = e.key.toLowerCase()
      if (key === 'w') void close(file.id)
      else if (key === 'o' && onOpenMore) onOpenMore()
      else return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  return (
    <div className="loose-view" role="region" aria-label={tr('loose.region')}>
      <header className="loose-bar" data-tauri-drag-region>
        <div className="loose-tabs" role="tablist">
          {files.map((f) => (
            <div
              key={f.id}
              role="tab"
              tabIndex={0}
              aria-selected={f.id === file.id}
              className={`tab ${f.id === file.id ? 'is-active' : ''}`}
              aria-description={f.path}
              onClick={() => onActivate(f.id)}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onActivate(f.id)}
              onAuxClick={(e) => e.button === 1 && void close(f.id)}
            >
              <span className="tab-icon">
                <FileText size={14} />
              </span>
              <span className="tab-label">{f.name}</span>
              <button
                type="button"
                className="tab-close"
                aria-label={tr('loose.close', { name: f.name })}
                onClick={(e) => {
                  e.stopPropagation()
                  void close(f.id)
                }}
              >
                <X size={13} />
              </button>
            </div>
          ))}
          {onOpenMore ? (
            <button type="button" className="sb-icon-btn loose-more" title={tr('loose.openFile')} aria-label={tr('loose.openFile')} onClick={onOpenMore}>
              <Plus size={15} />
            </button>
          ) : null}
        </div>
        <span className="topbar-spacer" data-tauri-drag-region />
        {projectName ? (
          <span className="loose-under" data-tauri-drag-region>
            {tr('loose.under', { name: projectName })}
          </span>
        ) : null}
        {!isMobile() ? <WindowControls tr={tr} /> : null}
      </header>
      <LooseEditor
        key={file.id}
        file={file}
        lang={lang}
        tr={tr}
        onNotice={setNotice}
        registerFlush={(fn) => flushes.current.set(file.id, fn)}
        onClose={() => void close(file.id)}
      />
      {notice ? (
        <div className="toast" role="status">
          <span>{notice}</span>
        </div>
      ) : null}
    </div>
  )
}

interface SlashState {
  from: number
  to: number
  query: string
  sel: number
  x: number
  y: number
}

function LooseEditor({
  file,
  lang,
  tr,
  onNotice,
  registerFlush,
  onClose,
}: {
  file: LooseTab
  lang: Lang
  tr: Tr
  onNotice: (text: string) => void
  registerFlush: (fn: () => Promise<void>) => void
  onClose: () => void
}) {
  const disk = useRef<{ md: string; source: MarkdownSource | null; hash: string | null }>({ md: '', source: null, hash: null })
  const [status, setStatus] = useState<Status>('loading')
  const [readonly, setReadonly] = useState(false)
  const [frontmatter, setFrontmatter] = useState(false)
  const [problem, setProblem] = useState<Problem>(null)
  const [error, setError] = useState<string | null>(null)
  const [fatal, setFatal] = useState<string | null>(null)
  /** Demasiado grande para el editor: el archivo entero, como texto */
  const [large, setLarge] = useState<string | null>(null)
  const [find, setFind] = useState<{ replace: boolean; initial: string; seq: number } | null>(null)
  const [slash, setSlashRaw] = useState<SlashState | null>(null)
  const slashRef = useRef<SlashState | null>(null)
  const setSlash = useCallback((s: SlashState | null) => {
    slashRef.current = s
    setSlashRaw(s)
  }, [])
  const dirty = useRef(false)
  const suppress = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  const saving = useRef<Promise<void>>(Promise.resolve())
  const problemRef = useRef<Problem>(null)
  problemRef.current = problem
  const wrapRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<Editor | null>(null)
  const entries = useCallback(() => slashEntries(lang, []).filter((e) => !PROJECT_ONLY.has(e.id)), [lang])

  const applySlash = (ed: Editor, s: SlashState, entry: SlashEntry) => {
    entry.apply(ed, s.from, s.to)
    setSlash(null)
  }

  const extensions = useMemo(() => editorExtensions(lang), [lang])
  const editorProps = useStableEditorProps({
    attributes: { class: 'onyx-page', spellcheck: 'true' },
    handleKeyDown: (_view, event) => {
      const ed = editorRef.current
      const s = slashRef.current
      if (!ed || !s) return false
      const list = filterSlash(entries(), s.query)
      if (event.key === 'ArrowDown' && list.length) setSlash({ ...s, sel: (s.sel + 1) % list.length })
      else if (event.key === 'ArrowUp' && list.length) setSlash({ ...s, sel: (s.sel - 1 + list.length) % list.length })
      else if (event.key === 'Enter' && list[s.sel]) applySlash(ed, s, list[s.sel])
      else if (event.key === 'Escape') setSlash(null)
      else return false
      return true
    },
    handleClick: (view, _pos, event) => {
      const a = (event.target as HTMLElement).closest?.('a[href]') as HTMLAnchorElement | null
      if (!a || !view.dom.contains(a) || event.button !== 0 || !view.state.selection.empty) return false
      const href = a.getAttribute('href') ?? ''
      if (/^(https?:|mailto:)/i.test(href)) {
        void api.openUrl(href).catch(() => {})
        return true
      }
      if (!href || href.startsWith('#')) return false
      onNotice(tr('loose.noLinks'))
      return true
    },
    handlePaste: (view, event) => {
      const data = event.clipboardData
      const ed = editorRef.current
      if (!data || !ed) return false
      // sin proyecto no hay dónde guardar imágenes o archivos pegados
      if (data.files.length > 0) {
        onNotice(tr('loose.noAttach'))
        return true
      }
      const text = data.getData('text/plain')
      const fromCode = data.types.includes('vscode-editor-data') || !data.types.includes('text/html')
      if (text && fromCode && looksLikeMarkdown(text) && !view.state.selection.$from.parent.type.spec.code) {
        ed.chain().focus().insertContent(parseMarkdown(text).content).run()
        return true
      }
      return false
    },
    handleDrop: (_view, event) => {
      if (!event.dataTransfer?.files.length) return false
      event.preventDefault()
      onNotice(tr('loose.noAttach'))
      return true
    },
    clipboardTextSerializer: (slice) => serializeMarkdown({ type: 'doc', content: slice.content.toJSON() ?? [] } as OnyxDoc).replace(/\n$/, ''),
  })
  const editor = useEditor({ extensions, editorProps })
  useQuickClose(editor)
  editorRef.current = editor

  // ── leer ─────────────────────────────────────────────────────────────
  const load = useCallback(async () => {
    if (!editor) return
    const doc = await api.looseRead(file.id)
    if (doc.large) {
      // demasiado grande para el editor: entero como texto, y nada se guarda encima
      disk.current = { md: doc.body, source: null, hash: null }
      editor.setEditable(false)
      dirty.current = false
      setLarge(doc.body)
      setReadonly(doc.readonly)
      setFrontmatter(false)
      setProblem(null)
      setError(null)
      setStatus('saved')
      return
    }
    setLarge(null)
    const { doc: content, source } = openMarkdown(doc.body)
    disk.current = { md: doc.body, source, hash: doc.hash }
    suppress.current = true
    editor.chain().setMeta('addToHistory', false).setContent(content as unknown as JSONContent).run()
    suppress.current = false
    dirty.current = false
    setReadonly(doc.readonly)
    setFrontmatter(doc.frontmatter)
    editor.setEditable(!doc.readonly)
    setProblem(null)
    setError(null)
    setStatus('saved')
  }, [editor, file.id])

  useEffect(() => {
    if (!editor) return
    // hasta que se lea bien, nada se puede escribir (ni guardar encima)
    editor.setEditable(false)
    load()
      .then(() => window.setTimeout(() => editor.commands.focus('start'), 0))
      .catch((e) => setFatal(errorText(lang, e)))
  }, [editor, load, lang])

  // ── guardar ──────────────────────────────────────────────────────────
  const write = useCallback(
    async (force: boolean) => {
      if (!editor) return
      // nunca leído (no se pudo abrir): no hay nada que guardar encima
      if (disk.current.hash === null) return
      const json = editor.getJSON() as unknown as OnyxDoc
      const saved = disk.current.source ? saveMarkdown(json, disk.current.source) : null
      const md = saved ? saved.md : serializeMarkdown(json)
      // sin cambios de verdad: no se escribe nada (ni un byte)
      if (md === disk.current.md && !force) {
        dirty.current = false
        setStatus('saved')
        return
      }
      setStatus('saving')
      try {
        const hash = await api.looseWrite(file.id, md, force ? null : disk.current.hash)
        disk.current = { md, source: saved ? saved.source : openMarkdown(md).source, hash }
        if (serializeMarkdown(editor.getJSON() as unknown as OnyxDoc, disk.current.source ?? undefined) === md) {
          dirty.current = false
          setStatus('saved')
        }
        setProblem(null)
        setError(null)
      } catch (e) {
        setStatus('dirty')
        if (isCmdError(e, 'loose_changed')) setProblem('changed')
        else if (isCmdError(e, 'loose_missing')) setProblem('gone')
        else if (isCmdError(e, 'loose_readonly')) {
          setReadonly(true)
          setError(tr('loose.readonlyNow'))
        } else setError(errorText(lang, e))
        throw e
      }
    },
    [editor, file.id, lang, tr],
  )

  const save = useCallback(
    (force = false) => {
      window.clearTimeout(timer.current)
      if (!dirty.current && !force) return saving.current
      // con algo que decidir, nada se guarda solo
      if (problemRef.current && !force) return saving.current
      saving.current = saving.current.then(() => write(force)).catch(() => {})
      return saving.current
    },
    [write],
  )

  const flush = useCallback(async () => {
    await save()
    if (dirty.current && !readonly) throw new Error('unsaved')
  }, [save, readonly])
  useEffect(() => {
    registerFlush(flush)
  }, [registerFlush, flush])
  useEffect(() => () => void save(), [save])

  useEffect(() => {
    if (!editor) return
    const onUpdate = ({ transaction }: EditorEvents['update']) => {
      if (suppress.current || transaction.getMeta(RELIGHT) || !transaction.docChanged) return
      dirty.current = true
      setStatus('dirty')
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => void save(), AUTOSAVE_MS)
    }
    editor.on('update', onUpdate)
    return () => {
      editor.off('update', onUpdate)
    }
  }, [editor, save])

  // ── cambios de fuera ────────────────────────────────────────────────
  useEffect(() => {
    const off = api.onLooseChanged((e) => {
      if (e.id !== file.id) return
      if (e.gone) setProblem('gone')
      else if (dirty.current) setProblem('changed')
      else
        void load()
          .then(() => onNotice(tr('loose.reloaded')))
          .catch((err) => setError(errorText(lang, err)))
    })
    return () => void off.then((f) => f())
  }, [file.id, load, lang, tr, onNotice])

  // ── menú «/» ────────────────────────────────────────────────────────
  useEffect(() => {
    if (!editor) return
    const detect = ({ transaction }: EditorEvents['transaction']) => {
      if (suppress.current || (!transaction.docChanged && !transaction.selectionSet)) return
      const { $from, empty } = editor.state.selection
      const m = empty ? /(?:^|\s)\/([^\s]*)$/.exec($from.parent.textBetween(0, $from.parentOffset, undefined, '￼')) : null
      if (!m) return setSlash(null)
      const from = $from.pos - m[1].length - 1
      const prev = slashRef.current
      if (prev && prev.from === from && prev.query === m[1]) return
      const c = editor.view.coordsAtPos(from)
      const r = wrapRef.current?.getBoundingClientRect()
      setSlash({ from, to: $from.pos, query: m[1], sel: 0, x: c.left - (r?.left ?? 0), y: c.bottom - (r?.top ?? 0) + 6 })
    }
    editor.on('transaction', detect)
    return () => {
      editor.off('transaction', detect)
    }
  }, [editor, setSlash])

  // buscar en el archivo
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      const key = e.key.toLowerCase()
      if (key !== 'f' && key !== 'h') return
      e.preventDefault()
      const ed = editorRef.current
      const sel = ed ? ed.state.doc.textBetween(ed.state.selection.from, ed.state.selection.to, ' ') : ''
      setFind((f) => ({ replace: key === 'h', initial: sel, seq: (f?.seq ?? 0) + 1 }))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // el autocompletado de [[ no ofrece páginas: no hay proyecto
  linkSource.files = []
  linkSource.notePath = file.name

  const env = useMemo<EditorEnv>(
    () => ({
      notePath: file.name,
      files: [file.name],
      fileSet: new Set([file.name]),
      lang,
      tr,
      openLink: () => onNotice(tr('loose.noLinks')),
      query: noQueryActions,
      callouts: [],
      readNote: async () => '',
      embedChain: [file.name],
      extensions: () => editorExtensions(lang),
      icons: new Map(),
      fileUrl: (rel) => {
        const clean = resolveFrom(file.name, rel) ?? rel
        return looseFileUrl(file.id, clean)
      },
    }),
    [file.id, file.name, lang, tr, onNotice],
  )

  const statusText = status === 'saving' ? tr('loose.saving') : status === 'dirty' ? tr('loose.unsaved') : status === 'saved' ? tr('loose.saved') : ''
  const dir = file.path.slice(0, Math.max(0, file.path.length - file.name.length - 1))

  return (
    <EditorEnvContext.Provider value={env}>
      <div className="editor-wrap is-ready loose-editor" ref={wrapRef}>
        <div className="editor-content" onMouseDown={(e) => editor && e.target === e.currentTarget && clickBelowEnd(editor.view, e.nativeEvent)}>
          <div className="loose-head">
            <h1 className="loose-title">{file.name.replace(/\.(md|markdown)$/i, '')}</h1>
            <p className="loose-path" title={file.path}>
              <FolderOpen size={13} />{' '}
              <span>
                {'\u200E'}
                {dir}
              </span>
            </p>
            {large === null ? (
              <p className="loose-scope">
                {tr('loose.scope')} {frontmatter ? tr('loose.frontmatter') : ''}
                {statusText && !readonly ? <span className={`loose-status is-${status}`}> · {statusText}</span> : null}
              </p>
            ) : null}
            {large !== null ? (
              <div className="loose-banner" role="status">
                <FileText size={14} />
                <span>{tr('loose.large')}</span>
                <button type="button" className="btn-ghost btn-small" onClick={() => void api.looseReveal(file.id).catch((e) => setError(errorText(lang, e)))}>
                  {tr('loose.reveal')}
                </button>
              </div>
            ) : readonly ? (
              <p className="loose-banner" role="status">
                <Lock size={14} /> {tr('loose.readonly')}
              </p>
            ) : null}
            {problem === 'changed' ? (
              <div className="loose-banner is-warning" role="alert">
                <span>{tr('loose.changed')}</span>
                <button type="button" className="btn-ghost btn-small" onClick={() => void load().catch((e) => setError(errorText(lang, e)))}>
                  {tr('loose.takeDisk')}
                </button>
                <button type="button" className="btn-primary btn-small" onClick={() => void save(true)}>
                  {tr('loose.keepMine')}
                </button>
              </div>
            ) : null}
            {problem === 'gone' ? (
              <div className="loose-banner is-warning" role="alert">
                <span>{tr('loose.gone')}</span>
                <button type="button" className="btn-primary btn-small" onClick={() => void save(true)}>
                  {tr('loose.saveAgain')}
                </button>
                <button type="button" className="btn-ghost btn-small" onClick={onClose}>
                  {tr('loose.closeFile')}
                </button>
              </div>
            ) : null}
            {error ? <p className="error-text">{error}</p> : null}
            {fatal ? <p className="error-text">{fatal}</p> : null}
          </div>
          <div className="editor-body" hidden={!!fatal || large !== null}>
            <EditorContent editor={editor} />
          </div>
          {large !== null ? <LooseText text={large} label={file.name} /> : null}
          {editor && !readonly && large === null ? <FormatMenu editor={editor} tr={tr} /> : null}
        </div>
        {editor && !readonly && large === null ? <TableControls editor={editor} wrapRef={wrapRef} tr={tr} /> : null}
        {editor && find && large === null ? <FindBar editor={editor} replace={find.replace} initial={find.initial} seq={find.seq} onClose={() => setFind(null)} tr={tr} /> : null}
        {slash && editor ? (
          <SlashMenuView
            x={slash.x}
            y={slash.y}
            entries={filterSlash(entries(), slash.query)}
            query={slash.query}
            selected={slash.sel}
            lang={lang}
            onHover={(i) => setSlash({ ...slash, sel: i })}
            onPick={(entry) => applySlash(editor, slash, entry)}
          />
        ) : null}
      </div>
    </EditorEnvContext.Provider>
  )
}

/**
 * Un archivo demasiado grande para el editor, entero y sin editar. Va en
 * trozos con `content-visibility: auto`: el navegador solo maqueta y pinta
 * los que se ven, así que abrir decenas de MB no congela la ventana.
 */
function LooseText({ text, label }: { text: string; label: string }) {
  const chunks = useMemo(() => {
    const out: string[] = []
    const size = 32_000
    for (let at = 0; at < text.length; ) {
      let end = Math.min(text.length, at + size)
      if (end < text.length) {
        const nl = text.indexOf('\n', end)
        end = nl === -1 ? text.length : nl + 1
      }
      out.push(text.slice(at, end))
      at = end
    }
    return out
  }, [text])
  return (
    <div className="loose-text" tabIndex={0} role="document" aria-label={label}>
      {chunks.map((c, i) => (
        <pre key={i} className="loose-text-chunk">
          {c}
        </pre>
      ))}
    </div>
  )
}
