import { useCallback, useEffect, useRef, useState } from 'react'
import { EditorContent, useEditor, type JSONContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { Image } from '@tiptap/extension-image'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Placeholder } from '@tiptap/extensions'
import { parseMarkdown, serializeMarkdown, type OnyxDoc } from '@onyx/format'
import { t, type I18nKey, type Lang } from '@onyx/i18n'
import { api } from '../api'
import { OnyxBlockNode } from '../onyxBlock'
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

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3, 4, 5, 6] },
        // Los saltos markdown ("# ", "- ", "1. ") transforman al escribir y desaparecen:
        // exactamente el comportamiento WYSIWYG que define a Onyx.
      }),
      Image.configure({ inline: true, allowBase64: true }),
      TaskList,
      TaskItem.configure({ nested: true }),
      OnyxBlockNode,
      Placeholder.configure({ placeholder: t(lang, 'editor.placeholder') }),
    ],
    editorProps: {
      attributes: {
        class: 'onyx-page',
        spellcheck: 'true',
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

  return (
    <div className={`editor-wrap ${ready ? 'is-ready' : ''}`}>
      <Toolbar editor={editor} tr={tr} />
      <EditorContent editor={editor} className="editor-content" />
    </div>
  )
}
