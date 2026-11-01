import { Extension } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { api } from './api'

/**
 * Marcadores (pegar una URL → «Marcador», como en Notion). En el archivo son
 * Markdown normal: un párrafo que solo tiene un enlace web con título,
 * `[Título de la página](https://… "Descripción")`; Obsidian y GitHub lo
 * muestran como un enlace (la descripción, al pasar el ratón). Onyx lo dibuja
 * como tarjeta: título editable, descripción y dominio.
 */

/** Enlace del párrafo si es un marcador (solo ese enlace, web y con descripción). */
export function bookmarkOf(node: PMNode): { href: string; description: string } | null {
  if (node.type.name !== 'paragraph' || node.childCount === 0) return null
  let link: { href: string; title: string } | null = null
  let ok = true
  node.forEach((child) => {
    const mark = child.marks.find((m) => m.type.name === 'link')
    const href = mark?.attrs.href as string | undefined
    const title = mark?.attrs.title as string | null | undefined
    if (!child.isText || !href || !title || (link && (link.href !== href || link.title !== title))) ok = false
    else link = { href, title }
  })
  if (!ok || !link) return null
  const { href, title } = link as { href: string; title: string }
  return /^https?:\/\//i.test(href) ? { href, description: title } : null
}

function card(href: string, description: string): HTMLElement {
  const box = document.createElement('span')
  box.className = 'bookmark-meta'
  box.contentEditable = 'false'
  const desc = document.createElement('span')
  desc.className = 'bookmark-desc'
  desc.textContent = description
  const url = document.createElement('button')
  url.type = 'button'
  url.className = 'bookmark-url'
  let host = href
  try {
    const u = new URL(href)
    host = u.host + (u.pathname.length > 1 ? u.pathname : '')
    const icon = document.createElement('img')
    icon.src = `${u.origin}/favicon.ico`
    icon.alt = ''
    icon.width = 14
    icon.height = 14
    icon.addEventListener('error', () => icon.remove())
    url.append(icon)
  } catch {
    // URL rara: se muestra tal cual
  }
  url.append(document.createTextNode(host))
  url.title = href
  url.addEventListener('mousedown', (e) => e.preventDefault())
  url.addEventListener('click', () => void api.openUrl(href).catch(() => {}))
  box.append(desc, url)
  return box
}

function bookmarkDecorations(doc: PMNode): DecorationSet {
  const decos: Decoration[] = []
  doc.descendants((node, pos) => {
    if (node.isTextblock) {
      const bm = bookmarkOf(node)
      if (bm) {
        decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'is-bookmark' }))
        decos.push(
          Decoration.widget(pos + node.nodeSize - 1, () => card(bm.href, bm.description), {
            side: 1,
            key: `bm-${bm.href}-${bm.description}`,
            ignoreSelection: true,
          }),
        )
      }
      return false
    }
    return true
  })
  return decos.length ? DecorationSet.create(doc, decos) : DecorationSet.empty
}

export const Bookmarks = Extension.create({
  name: 'bookmarks',

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('onyxBookmarks'),
        // solo se recalculan al cambiar el texto (no al mover el cursor)
        state: {
          init: (_, state) => bookmarkDecorations(state.doc),
          apply: (tr, old) => (tr.docChanged ? bookmarkDecorations(tr.doc) : old),
        },
        props: {
          decorations(state) {
            return this.getState(state)
          },
        },
      }),
    ]
  },
})
