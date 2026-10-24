import { useEffect, useState } from 'react'
import type { Content, Editor, EditorEvents } from '@tiptap/core'
import { Bookmark, Link2, Loader2, MonitorPlay } from 'lucide-react'
import type { I18nKey } from '@onyx/i18n'
import { api } from '../api'
import { webEmbedOf } from '../webEmbed'

export interface PastedLink {
  url: string
  /** Posición (antes) del párrafo donde quedó el enlace; x/y en pantalla */
  pos: number
  x: number
  y: number
}

/**
 * Tras pegar una URL en una línea vacía (como Notion): dejarla como enlace,
 * convertirla en marcador (tarjeta con título y descripción de la página) o
 * incrustarla (imagen, vídeo, YouTube…). Escribir o hacer clic fuera la deja
 * como enlace.
 */
export function PasteLinkMenu({
  editor,
  link,
  onClose,
  tr,
}: {
  editor: Editor
  link: PastedLink
  onClose: () => void
  tr: (key: I18nKey) => string
}) {
  const [busy, setBusy] = useState(false)
  const embed = webEmbedOf(link.url)

  useEffect(() => {
    // cualquier otra edición descarta el menú
    const close = ({ transaction }: EditorEvents['transaction']) => {
      if (transaction.docChanged) onClose()
    }
    const outside = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('.paste-link-menu')) onClose()
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    editor.on('transaction', close)
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('keydown', esc, true)
    return () => {
      editor.off('transaction', close)
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('keydown', esc, true)
    }
  }, [editor, onClose])

  /** Sustituye el contenido del párrafo (si sigue siendo el del enlace pegado). */
  const replace = (content: Content) => {
    const node = editor.state.doc.nodeAt(link.pos)
    if (!node || node.type.name !== 'paragraph' || node.textContent.trim() !== link.url) return
    const from = link.pos + 1
    const to = link.pos + node.nodeSize - 1
    editor.chain().focus().insertContentAt({ from, to }, content).run()
  }

  const toBookmark = async () => {
    setBusy(true)
    let title = link.url
    let description = ''
    try {
      const p = await api.linkPreview(link.url)
      title = p.title?.trim() || link.url
      description = p.description?.trim() || ''
    } catch {
      // sin conexión: el marcador queda con la URL
    }
    // la descripción va en el título del enlace (si no hay, el dominio)
    if (!description) {
      try {
        description = new URL(link.url).host
      } catch {
        description = link.url
      }
    }
    replace({ type: 'text', text: title, marks: [{ type: 'link', attrs: { href: link.url, title: description } }] })
    onClose()
  }

  return (
    <div className="paste-link-menu context-menu" style={{ left: link.x, top: link.y }} role="menu">
      <button role="menuitem" onClick={onClose}>
        <Link2 size={15} /> {tr('paste.link')}
      </button>
      <button role="menuitem" disabled={busy} onClick={() => void toBookmark()}>
        {busy ? <Loader2 size={15} className="spin" /> : <Bookmark size={15} />} {tr('paste.bookmark')}
      </button>
      {embed ? (
        <button
          role="menuitem"
          onClick={() => {
            replace({ type: 'image', attrs: { src: link.url, alt: '', title: null } })
            onClose()
          }}
        >
          <MonitorPlay size={15} /> {tr('paste.embed')}
        </button>
      ) : null}
    </div>
  )
}
