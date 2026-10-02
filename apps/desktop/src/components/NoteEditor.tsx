import { useCallback, useEffect, useRef, useState } from 'react'
import { EditorContent, useEditor, type Editor, type JSONContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { Highlight } from '@tiptap/extension-highlight'
import { Underline } from '@tiptap/extension-underline'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Placeholder } from '@tiptap/extensions'
import { parseMarkdown, serializeMarkdown, type OnyxDoc } from '@onyx/format'
import { t, type I18nKey, type Lang } from '@onyx/i18n'
import { api } from '../api'
import { Callout, Embed, OnyxCodeBlock, OnyxImage } from '../extensions'
import { OnyxBlockNode } from '../onyxBlock'
import { filterSlash, SlashMenuView, slashEntries, type SlashEntry } from '../slashMenu'
import { Toolbar } from './Toolbar'

export type EditorStatus = 'loading' | 'dirty' | 'saving' | 'saved' | 'reloaded'

const AUTOSAVE_MS = 700

interface Props {
  path: string
  lang: Lang
  /** Se incrementa cuando el watcher detecta cambios externos en esta nota. */
  reloadSeq: number
  onStatus: (s: EditorStatus) => void
}

/**
 * Editor WYSIWYG de la nota: el Markdown es un detalle de almacenamiento.
 * El usuario nunca ve `#` ni `**`; esos "metadatos" solo afectan al render.
 */
export function NoteEditor({ path, lang, reloadSeq, onStatus }: Props) {
  const [ready, setReady] = useState(false)
  const suppressUpdate = useRef(false)
  const saveTimer = useRef<number | undefined>(undefined)
  const meta = useRef<{ frontmatter: unknown; lastSavedMd: string }>({ frontmatter: {}, lastSavedMd: '' })
  const tr = useCallback((key: I18nKey, vars?: Record<string, string | number>) => t(lang, key, vars), [lang])

  // ── Slash menu ────────────────────────────────────────────────────────
  interface SlashState {
    from: number
    to: number
    query: string
    sel: number
    x: number
    y: number
  }
  const slashRef = useRef<SlashState | null>(null)
  const [slash, setSlash] = useState<SlashState | null>(null)
  const slashEntriesMemo = useCallback(() => slashEntries(lang), [lang])
  const setSlashState = useCallback((s: SlashState | null) => {
    slashRef.current = s
    setSlash(s)
  }, [])

  // entrada de archivos (slash "Imagen"/"Adjuntar" y pegar/soltar)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const fileKindRef = useRef<'image' | 'file'>('file')
  const pendingRangeRef = useRef<{ from: number; to: number } | null>(null)

  // renombrado en contexto (F2)
  const [renameTarget, setRenameTarget] = useState<{ rel: string; value: string } | null>(null)
  const [renameMsg, setRenameMsg] = useState<string | null>(null)

  /** Ingresa un archivo al vault e inserta imagen o tarjeta de adjunto. */
  const insertAssetFile = useCallback(
    async (editor: Editor, file: File, at?: { from: number; to: number }) => {
      try {
        const res = await api.ingestAsset(file)
        const isImage = res.asset.kind === 'images'
        let chain = editor.chain().focus()
        if (at) chain = chain.deleteRange({ from: at.from, to: at.to })
        chain
          .insertContent(
            isImage
              ? { type: 'image', attrs: { src: res.asset.path, alt: file.name, title: file.name } }
              : { type: 'embed', attrs: { path: res.asset.path, type: res.asset.kind } },
          )
          .run()
      } catch (e) {
        console.error('onyx: error al ingresar adjunto', e)
      }
    },
    [],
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
    },
    [setSlashState],
  )

  /** F2 sobre imagen/adjunto: abre el diálogo de renombrado en contexto. */
  const startRename = useCallback((editor: Editor) => {
    const { state } = editor.view
    const { $from, empty } = state.selection
    let node = empty ? null : state.doc.nodeAt($from.pos)
    if (!node && $from.nodeBefore) node = $from.nodeBefore
    if (!node && $from.parent.type.name === 'embed') node = $from.parent
    if (!node) return false
    const rel =
      node.type.name === 'embed'
        ? (node.attrs.path as string | null)
        : node.type.name === 'image'
          ? (node.attrs.src as string | null)
          : null
    if (!rel || !rel.startsWith('_onyx/')) return false
    const name = rel.split('/').pop() ?? rel
    setRenameMsg(null)
    setRenameTarget({ rel, value: name })
    return true
  }, [])

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3, 4, 5, 6] },
        codeBlock: false,
      }),
      Underline,
      Highlight,
      OnyxImage,
      TaskList,
      TaskItem.configure({ nested: true }),
      OnyxCodeBlock,
      Callout,
      Embed,
      OnyxBlockNode,
      Placeholder.configure({ placeholder: t(lang, 'editor.placeholder') }),
    ],
    editorProps: {
      attributes: {
        class: 'onyx-page',
        spellcheck: 'true',
      },
      handleKeyDown: (view, event) => {
        const ed = editorRef.current
        if (!ed) return false
        const s = slashRef.current
        if (s) {
          const filtered = filterSlash(slashEntriesMemo(), s.query)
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
            setSlashState(null)
            return true
          }
        }
        if (event.key === 'F2') return startRename(ed)
        return false
      },
      handlePaste: (view, event) => {
        const files = event.clipboardData?.files
        const ed = editorRef.current
        if (!files || files.length === 0 || !ed) return false
        for (const file of Array.from(files)) {
          void insertAssetFile(ed, file)
        }
        return true
      },
      handleDrop: (view, event) => {
        const files = event.dataTransfer?.files
        const ed = editorRef.current
        if (!files || files.length === 0 || !ed) return false
        const coords = view.posAtCoords({ left: event.clientX, top: event.clientY })
        for (const file of Array.from(files)) {
          void insertAssetFile(
            ed,
            file,
            coords ? { from: coords.pos, to: coords.pos } : undefined,
          )
        }
        return true
      },
    },
  })

  // Carga inicial de la nota desde disco.
  useEffect(() => {
    if (!editor) return
    ;(async () => {
      const note = await api.readNote(path)
      const doc = parseMarkdown(note.body)
      meta.current = { frontmatter: note.frontmatter, lastSavedMd: serializeMarkdown(doc) }
      suppressUpdate.current = true
      editor.commands.setContent(doc as unknown as JSONContent)
      onStatus('saved')
      setReady(true)
    })().catch((e) => console.error('onyx: error leyendo nota', e))
  }, [editor, path, onStatus])

  // Cambios externos: recarga solo si el disco difiere de lo último guardado aquí.
  useEffect(() => {
    if (!editor || reloadSeq === 0) return
    ;(async () => {
      const note = await api.readNote(path)
      const diskMd = serializeMarkdown(parseMarkdown(note.body))
      if (diskMd === meta.current.lastSavedMd) return
      meta.current = { frontmatter: note.frontmatter, lastSavedMd: diskMd }
      suppressUpdate.current = true
      editor.commands.setContent(parseMarkdown(note.body) as unknown as JSONContent)
      onStatus('reloaded')
      setTimeout(() => onStatus('saved'), 2000)
    })().catch((e) => console.error('onyx: error recargando nota', e))
  }, [reloadSeq, editor, path, onStatus])

  // Autoguardado con debounce: serializa a Markdown y escribe en el vault.
  useEffect(() => {
    if (!editor) return
    const onUpdate = () => {
      if (suppressUpdate.current) {
        suppressUpdate.current = false
        return
      }
      onStatus('dirty')
      window.clearTimeout(saveTimer.current)
      saveTimer.current = window.setTimeout(async () => {
        const md = serializeMarkdown(editor.getJSON() as unknown as OnyxDoc)
        if (md === meta.current.lastSavedMd) {
          onStatus('saved')
          return
        }
        onStatus('saving')
        try {
          await api.writeNote(path, meta.current.frontmatter, md)
          meta.current.lastSavedMd = md
          onStatus('saved')
        } catch (e) {
          console.error('onyx: error guardando', e)
          onStatus('dirty')
        }
      }, AUTOSAVE_MS)
    }
    editor.on('update', onUpdate)
    return () => {
      editor.off('update', onUpdate)
      window.clearTimeout(saveTimer.current)
    }
  }, [editor, path, onStatus])

  const wrapRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<Editor | null>(null)

  useEffect(() => {
    editorRef.current = editor
  }, [editor])

  // Detección del slash menu: "/consulta" recién tecleada antes del cursor.
  useEffect(() => {
    if (!editor) return
    editorRef.current = editor
    const detect = () => {
      if (suppressUpdate.current) return
      const { state } = editor.view
      const { $from, empty } = state.selection
      if (!empty) {
        setSlashState(null)
        return
      }
      const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc')
      const m = /(?:^|\s)\/([^\s]*)$/.exec(textBefore)
      if (!m) {
        setSlashState(null)
        return
      }
      const from = $from.pos - m[1].length - 1
      const coords = editor.view.coordsAtPos(from)
      const rect = wrapRef.current?.getBoundingClientRect()
      setSlashState({
        from,
        to: $from.pos,
        query: m[1],
        sel: 0,
        x: rect ? coords.left - rect.left : coords.left,
        y: rect ? coords.bottom - rect.top + 6 : coords.bottom + 6,
      })
    }
    editor.on('transaction', detect)
    return () => {
      editor.off('transaction', detect)
    }
  }, [editor, setSlashState])

  const onFileChosen = useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>) => {
      const files = event.target.files
      const range = pendingRangeRef.current
      pendingRangeRef.current = null
      event.target.value = ''
      if (!files || files.length === 0 || !editor) return
      const file = files[0]
      await insertAssetFile(editor, file, range ?? undefined)
    },
    [editor, insertAssetFile],
  )

  const confirmRename = useCallback(async () => {
    if (!renameTarget) return
    try {
      const res = await api.renameAsset(renameTarget.rel, renameTarget.value)
      setRenameTarget(null)
      setRenameMsg(tr('rename.done', { n: res.updated_files }))
      window.setTimeout(() => setRenameMsg(null), 3000)
    } catch (e) {
      setRenameMsg(tr('rename.error', { msg: String(e) }))
    }
  }, [renameTarget, tr])

  return (
    <div className={`editor-wrap ${ready ? 'is-ready' : ''}`} ref={wrapRef}>
      <Toolbar editor={editor} tr={tr} />
      <EditorContent editor={editor} className="editor-content" />
      {slash && editor ? (
        <SlashMenuView
          x={slash.x}
          y={slash.y}
          entries={filterSlash(slashEntriesMemo(), slash.query)}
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
      {renameTarget ? (
        <div className="dialog-overlay" role="dialog" aria-modal="true">
          <div className="dialog">
            <h2>{tr('rename.title')}</h2>
            <label className="dialog-label">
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
            </label>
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
  )
}
