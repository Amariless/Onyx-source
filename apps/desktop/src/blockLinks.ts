import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import type { EditorState } from '@tiptap/pm/state'
import { blockAt, type BlockRef } from './blocks'

/**
 * Enlaces a un bloque concreto y comentarios, en el formato de Obsidian:
 * `texto ^id` marca el bloque (se enlaza con `[[Nota#^id]]`) y `%%texto%%`
 * es un comentario que no se ve al leer. Las cajas de código, que no pueden
 * llevar ni lo uno ni lo otro dentro, los guardan en su línea de apertura
 * (`id=…`, `comment="…"`).
 */

const MEDIA_NODES = new Set(['image', 'wikiEmbed'])

/** Un párrafo con solo una imagen, PDF, vídeo… (se comporta como un bloque de medio). */
export function isMediaLine(node: PMNode): boolean {
  if (node.type.name !== 'paragraph' || node.childCount === 0) return false
  let media = 0
  let other = false
  node.forEach((child) => {
    if (MEDIA_NODES.has(child.type.name)) media++
    else if (!(child.isText && !child.text?.trim()) && !(child.type.name === 'rawInline' && child.attrs.kind !== 'text')) other = true
  })
  return media > 0 && !other
}

/** Línea de texto donde va el `^id` o el comentario de un bloque (o null si no admite). */
function textTarget(block: BlockRef): BlockRef | null {
  const { node, pos } = block
  if (node.isTextblock) return node.type.spec.code ? null : block
  if (node.type.name === 'listItem' || node.type.name === 'taskItem') {
    const first = node.firstChild
    return first?.isTextblock ? { node: first, pos: pos + 1 } : null
  }
  // en una caja (destacado, cita), su última línea
  let last: BlockRef | null = null
  node.descendants((child, at) => {
    if (child.isTextblock && !child.type.spec.code) last = { node: child, pos: pos + 1 + at }
    return !child.isTextblock
  })
  return last
}

const ID_IN_META = /(?:^|\s)id=([A-Za-z0-9-]+)(?=\s|$)/

/** El `^id` que ya tiene el bloque. */
export function blockIdOf(block: BlockRef): string | null {
  if (block.node.type.name === 'codeBlock') return ID_IN_META.exec(String(block.node.attrs.meta ?? ''))?.[1] ?? null
  const target = textTarget(block)
  let id: string | null = null
  target?.node.forEach((child) => {
    if (child.type.name === 'rawInline' && child.attrs.kind === 'blockId') id = String(child.attrs.source).replace(/^\^/, '')
  })
  return id
}

const newId = () => Math.random().toString(36).slice(2, 8)

/** Da un `^id` al bloque si no lo tiene y lo devuelve (null si el bloque no admite uno). */
export function ensureBlockId(editor: Editor, block: BlockRef): string | null {
  const existing = blockIdOf(block)
  if (existing) return existing
  const id = newId()
  const { state } = editor
  if (block.node.type.name === 'codeBlock') {
    const meta = String(block.node.attrs.meta ?? '').trim()
    editor.view.dispatch(state.tr.setNodeMarkup(block.pos, undefined, { ...block.node.attrs, meta: `${meta} id=${id}`.trim() }))
    return id
  }
  const target = textTarget(block)
  if (!target) return null
  const end = target.pos + target.node.nodeSize - 1
  const raw = state.schema.nodes.rawInline?.create({ kind: 'blockId', source: `^${id}`, display: '' })
  if (!raw) return null
  editor.view.dispatch(state.tr.insert(end, [state.schema.text(' '), raw]))
  return id
}

const CODE_COMMENT = /(?:^|\s)comment="([^"]*)"/g

/** Añade un comentario (`%%texto%%`) al final del bloque. */
export function addComment(editor: Editor, block: BlockRef, text: string): boolean {
  const clean = text.replace(/%%/g, '%').trim()
  if (clean && block.node.type.name === 'codeBlock') {
    const meta = String(block.node.attrs.meta ?? '').trim()
    const entry = `comment="${clean.replace(/\s*\n\s*/g, ' ').replaceAll('"', "'")}"`
    editor.view.dispatch(editor.state.tr.setNodeMarkup(block.pos, undefined, { ...block.node.attrs, meta: `${meta} ${entry}`.trim() }))
    return true
  }
  const target = textTarget(block)
  const raw = editor.schema.nodes.rawInline
  if (!clean || !target || !raw) return false
  // delante del `^id`, que debe ir al final de la línea (tras un espacio)
  const lineEnd = target.pos + target.node.nodeSize - 1
  let end = lineEnd
  target.node.forEach((child, offset) => {
    if (child.type.name === 'rawInline' && child.attrs.kind === 'blockId') end = Math.min(end, target.pos + 1 + offset)
  })
  const { doc, schema } = editor.state
  const before = doc.textBetween(Math.max(target.pos + 1, end - 1), end, '', ' ')
  const node = raw.create({ kind: 'comment', source: `%%${clean}%%`, display: '' })
  const parts = [...(before && !/\s/.test(before) ? [schema.text(' ')] : []), node, ...(end < lineEnd ? [schema.text(' ')] : [])]
  editor.view.dispatch(editor.state.tr.insert(end, parts))
  return true
}

export interface BlockComment {
  text: string
  /** Posición del `%%…%%` o, en una caja de código, su número en la línea de apertura */
  at: number
}

/** Comentarios de un bloque. */
export interface CommentThread {
  block: BlockRef
  comments: BlockComment[]
}

/** Todos los comentarios de la nota, por bloque (en orden). */
export function commentThreads(doc: PMNode): CommentThread[] {
  const threads = new Map<number, CommentThread>()
  const add = (block: BlockRef, comment: BlockComment) => {
    const thread = threads.get(block.pos) ?? { block, comments: [] }
    thread.comments.push(comment)
    threads.set(block.pos, thread)
  }
  const state = { doc } as EditorState
  doc.descendants((node, pos) => {
    if (node.type.name === 'codeBlock') {
      let i = 0
      for (const m of String(node.attrs.meta ?? '').matchAll(CODE_COMMENT)) add(blockAt(state, pos + 1) ?? { node, pos }, { text: m[1], at: i++ })
      return false
    }
    if (node.type.name === 'rawInline' && node.attrs.kind === 'comment') {
      const block = blockAt(state, pos)
      if (block) add(block, { text: String(node.attrs.source).replace(/^%%|%%$/g, '').trim(), at: pos })
    }
    return true
  })
  return [...threads.values()]
}

/** Borra un comentario (y el espacio que lo separaba del texto). */
export function removeComment(editor: Editor, block: BlockRef, comment: BlockComment): boolean {
  const { state } = editor
  if (block.node.type.name === 'codeBlock') {
    let i = 0
    const meta = String(block.node.attrs.meta ?? '')
      .replace(CODE_COMMENT, (m) => (i++ === comment.at ? '' : m))
      .trim()
    editor.view.dispatch(state.tr.setNodeMarkup(block.pos, undefined, { ...block.node.attrs, meta: meta || null }))
    return true
  }
  const node = state.doc.nodeAt(comment.at)
  if (node?.type.name !== 'rawInline' || node.attrs.kind !== 'comment') return false
  const from = state.doc.textBetween(Math.max(0, comment.at - 1), comment.at, '', '') === ' ' ? comment.at - 1 : comment.at
  editor.view.dispatch(state.tr.delete(from, comment.at + node.nodeSize))
  return true
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')

/**
 * Posición del bloque al que apunta `#^id` o `#Título` en el documento (para
 * llevar ahí la vista al abrir un enlace), o null.
 */
export function findAnchor(doc: PMNode, sub: string): number | null {
  const wanted = sub.replace(/^#/, '').trim()
  if (!wanted) return null
  let found: number | null = null
  if (wanted.startsWith('^')) {
    const id = wanted.slice(1)
    doc.descendants((node, pos) => {
      if (found !== null) return false
      if (node.type.name === 'codeBlock' && ID_IN_META.exec(String(node.attrs.meta ?? ''))?.[1] === id) {
        found = pos
        return false
      }
      if (node.type.name === 'rawInline' && node.attrs.kind === 'blockId' && node.attrs.source === `^${id}`) {
        const $pos = doc.resolve(pos)
        found = $pos.before($pos.depth)
        return false
      }
      return true
    })
    return found
  }
  // el último trozo de `Título#Subtítulo`
  const title = norm(wanted.split('#').pop() ?? wanted)
  doc.descendants((node, pos) => {
    if (found !== null) return false
    if (node.type.name === 'heading' && norm(node.textContent) === title) found = pos
    return found === null && !node.isTextblock
  })
  return found
}
