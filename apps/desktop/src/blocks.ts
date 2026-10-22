import { Extension, type Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { TextSelection, type EditorState } from '@tiptap/pm/state'

/**
 * Operaciones sobre "bloques" estilo Notion. Un bloque es un hijo directo del
 * documento o, dentro de listas, cada elemento de la lista.
 */

const ITEM_TYPES = new Set(['listItem', 'taskItem'])

export interface BlockRef {
  pos: number
  node: PMNode
}

/** Bloque que contiene la posición `pos` del documento. */
export function blockAt(state: EditorState, pos: number, inside = -1): BlockRef | null {
  const doc = state.doc
  const $pos = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)))
  for (let d = $pos.depth; d >= 1; d--) {
    if (ITEM_TYPES.has($pos.node(d).type.name)) return { pos: $pos.before(d), node: $pos.node(d) }
  }
  if ($pos.depth >= 1) return { pos: $pos.before(1), node: $pos.node(1) }
  // entre bloques o sobre un bloque atómico (separador, bloque conservado…)
  if (inside >= 0) {
    const node = doc.nodeAt(inside)
    if (node && doc.resolve(inside).depth === 0) return { pos: inside, node }
  }
  const after = $pos.nodeAfter
  return after ? { pos: $pos.pos, node: after } : null
}

/** Bloque de la selección actual. */
export function currentBlock(state: EditorState): BlockRef | null {
  return blockAt(state, state.selection.from)
}

export type TurnInto =
  | 'paragraph'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'bullet'
  | 'ordered'
  | 'tasks'
  | 'quote'
  | 'callout'
  | 'code'

/** Primera posición de texto dentro del bloque (para colocar el cursor). */
function textPosIn(block: BlockRef): number {
  if (block.node.isTextblock) return block.pos + 1
  let found = -1
  block.node.descendants((n, p) => {
    if (found !== -1) return false
    if (n.isTextblock) {
      found = block.pos + 1 + p + 1
      return false
    }
    return true
  })
  return found === -1 ? block.pos + 1 : found
}

/** "Convertir en…": cambia el tipo del bloque conservando su texto. */
export function turnInto(editor: Editor, block: BlockRef, kind: TurnInto): boolean {
  const chain = editor.chain().focus().setTextSelection(textPosIn(block)).clearNodes()
  switch (kind) {
    case 'paragraph':
      return chain.setParagraph().run()
    case 'h1':
      return chain.setHeading({ level: 1 }).run()
    case 'h2':
      return chain.setHeading({ level: 2 }).run()
    case 'h3':
      return chain.setHeading({ level: 3 }).run()
    case 'bullet':
      return chain.toggleBulletList().run()
    case 'ordered':
      return chain.toggleOrderedList().run()
    case 'tasks':
      return chain.toggleTaskList().run()
    case 'quote':
      return chain.setBlockquote().run()
    case 'callout':
      return chain.wrapIn('callout', { variant: 'NOTE' }).run()
    case 'code':
      return chain.setCodeBlock().run()
  }
}

export function duplicateBlock(editor: Editor, block: BlockRef): boolean {
  return editor
    .chain()
    .focus()
    .insertContentAt(block.pos + block.node.nodeSize, block.node.toJSON())
    .run()
}

export function deleteBlock(editor: Editor, block: BlockRef): boolean {
  return editor
    .chain()
    .focus()
    .deleteRange({ from: block.pos, to: block.pos + block.node.nodeSize })
    .run()
}

/** Mueve el bloque una posición arriba (-1) o abajo (+1) entre sus hermanos. */
export function moveBlock(editor: Editor, block: BlockRef, dir: -1 | 1): boolean {
  const { state, view } = editor
  const $pos = state.doc.resolve(block.pos)
  const sibling = $pos.index() + dir
  if (sibling < 0 || sibling >= $pos.parent.childCount) return false
  const other = $pos.parent.child(sibling)
  const target = dir === -1 ? block.pos - other.nodeSize : block.pos + other.nodeSize
  // el cursor se queda en el mismo sitio dentro del bloque movido
  const offset = Math.max(0, state.selection.from - block.pos)
  const tr = state.tr.delete(block.pos, block.pos + block.node.nodeSize).insert(target, block.node)
  const $sel = tr.doc.resolve(Math.min(target + offset, tr.doc.content.size))
  view.dispatch(tr.setSelection(TextSelection.near($sel)).scrollIntoView())
  return true
}

/** Atajos: Ctrl/Cmd+Shift+↑/↓ mueven el bloque actual (como Notion). */
export const BlockShortcuts = Extension.create({
  name: 'blockShortcuts',
  addKeyboardShortcuts() {
    const move = (dir: -1 | 1) => () => {
      const block = currentBlock(this.editor.state)
      return block ? moveBlock(this.editor, block, dir) : false
    }
    return {
      'Mod-Shift-ArrowUp': move(-1),
      'Mod-Shift-ArrowDown': move(1),
    }
  },
})
