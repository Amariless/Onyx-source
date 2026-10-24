import { Extension, type Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import type { Mappable } from '@tiptap/pm/transform'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

/**
 * Operaciones sobre "bloques" estilo Notion. Un bloque es un hijo directo del
 * documento o, dentro de listas, cada elemento de la lista.
 */

const ITEM_TYPES = new Set(['listItem', 'taskItem'])
/** Cajas con bloques dentro (destacados, desplegables, columnas, citas): sus hijos tienen asa propia. */
const CONTAINER_TYPES = new Set(['callout', 'blockquote'])

export interface BlockRef {
  pos: number
  node: PMNode
}

/**
 * Bloque que contiene la posición `pos` del documento. Con `nested`, el de
 * dentro de una caja; sin él, la caja entera (el asa desde el margen).
 */
export function blockAt(state: EditorState, pos: number, inside = -1, nested = true): BlockRef | null {
  const doc = state.doc
  const $pos = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)))
  // desde el margen, una caja se toma entera (aunque tenga listas dentro)
  if (!nested && $pos.depth >= 2) {
    for (let d = 1; d < $pos.depth; d++) {
      if (CONTAINER_TYPES.has($pos.node(d).type.name)) return { pos: $pos.before(1), node: $pos.node(1) }
    }
  }
  // el más profundo: un elemento de lista o un bloque dentro de una caja
  for (let d = $pos.depth; d >= 1; d--) {
    if (ITEM_TYPES.has($pos.node(d).type.name)) return { pos: $pos.before(d), node: $pos.node(d) }
    if (nested && d >= 2 && CONTAINER_TYPES.has($pos.node(d - 1).type.name)) return { pos: $pos.before(d), node: $pos.node(d) }
  }
  if ($pos.depth >= 1) return { pos: $pos.before(1), node: $pos.node(1) }
  // sobre un bloque atómico dentro de una caja (separador, imagen…)
  if (inside >= 0) {
    const $in = doc.resolve(inside)
    const node = doc.nodeAt(inside)
    if (nested && node && $in.depth >= 1 && CONTAINER_TYPES.has($in.parent.type.name)) return { pos: inside, node }
  }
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

// ── selección de bloques (Esc, Mayús+↑/↓, arrastrar desde el margen) ─────

/**
 * Varios bloques hermanos seleccionados enteros, como en Notion: se pintan
 * con fondo y se copian, cortan, borran, duplican o mueven juntos. No es una
 * selección de texto (el cursor no se ve).
 */
export class BlockSelection extends Selection {
  /** Posición (antes del bloque) donde empezó la selección y donde está ahora */
  readonly anchorBlock: number
  readonly headBlock: number

  constructor(doc: PMNode, anchorBlock: number, headBlock: number) {
    const first = Math.min(anchorBlock, headBlock)
    const last = Math.max(anchorBlock, headBlock)
    const end = last + (doc.nodeAt(last)?.nodeSize ?? 0)
    super(doc.resolve(first), doc.resolve(end))
    this.anchorBlock = anchorBlock
    this.headBlock = headBlock
  }

  /** Selección de bloques válida (o null si las posiciones no son hermanas). */
  static create(doc: PMNode, anchorBlock: number, headBlock = anchorBlock): BlockSelection | null {
    const size = doc.content.size
    if (anchorBlock < 0 || headBlock < 0 || anchorBlock >= size || headBlock >= size) return null
    const $a = doc.resolve(anchorBlock)
    const $h = doc.resolve(headBlock)
    if (!$a.sameParent($h) || $a.parent.inlineContent) return null
    if (!$a.nodeAfter || !$h.nodeAfter) return null
    return new BlockSelection(doc, anchorBlock, headBlock)
  }

  /** Los bloques seleccionados, en orden. */
  blocks(): BlockRef[] {
    const out: BlockRef[] = []
    const parent = this.$from.parent
    let pos = this.from
    for (let i = this.$from.index(); i < parent.childCount && pos < this.to; i++) {
      const node = parent.child(i)
      out.push({ pos, node })
      pos += node.nodeSize
    }
    return out
  }

  map(doc: PMNode, mapping: Mappable): Selection {
    const a = mapping.mapResult(this.anchorBlock, 1)
    const h = mapping.mapResult(this.headBlock, 1)
    const next = !a.deleted && !h.deleted ? BlockSelection.create(doc, a.pos, h.pos) : null
    return next ?? Selection.near(doc.resolve(Math.min(mapping.map(this.from), doc.content.size)))
  }

  eq(other: Selection): boolean {
    return other instanceof BlockSelection && other.anchorBlock === this.anchorBlock && other.headBlock === this.headBlock
  }

  toJSON() {
    return { type: 'onyxBlocks', anchor: this.anchorBlock, head: this.headBlock }
  }

  static fromJSON(doc: PMNode, json: { anchor: number; head: number }): Selection {
    return BlockSelection.create(doc, json.anchor, json.head) ?? Selection.atStart(doc)
  }
}
// el cursor nativo no se dibuja: los bloques llevan su propio fondo
;(BlockSelection.prototype as { visible: boolean }).visible = false
Selection.jsonID('onyxBlocks', BlockSelection)

/** Bloques sobre los que actúa una orden: los seleccionados o el del cursor. */
export function selectedBlocks(state: EditorState): BlockRef[] {
  if (state.selection instanceof BlockSelection) return state.selection.blocks()
  const block = currentBlock(state)
  return block ? [block] : []
}

/** Selecciona bloques enteros (de `anchor` a `head`, posiciones antes de cada bloque). */
export function selectBlocks(editor: Editor, anchor: number, head = anchor): boolean {
  const sel = BlockSelection.create(editor.state.doc, anchor, head)
  if (!sel) return false
  editor.view.dispatch(editor.state.tr.setSelection(sel))
  return true
}

/** Hermano anterior (-1) o siguiente (+1) de un bloque, si lo hay. */
function sibling(doc: PMNode, pos: number, dir: -1 | 1): number | null {
  const $pos = doc.resolve(pos)
  const index = $pos.index() + dir
  if (index < 0 || index >= $pos.parent.childCount) return null
  return dir === -1 ? pos - $pos.parent.child(index).nodeSize : pos + $pos.parent.child($pos.index()).nodeSize
}

/** Rango que cubren unos bloques hermanos consecutivos. */
function span(blocks: BlockRef[]): { from: number; to: number } {
  const last = blocks[blocks.length - 1]
  return { from: blocks[0].pos, to: last.pos + last.node.nodeSize }
}

/** Tras cambiar el documento: vuelve a seleccionar los bloques o deja el cursor. */
function reselect(tr: Transaction, wasBlocks: boolean, from: number, to: number, cursor: number) {
  const $from = tr.doc.resolve(Math.min(from, tr.doc.content.size))
  const lastStart = (() => {
    let pos = from
    let last = from
    const parent = $from.parent
    for (let i = $from.index(); i < parent.childCount && pos < to; i++) {
      last = pos
      pos += parent.child(i).nodeSize
    }
    return last
  })()
  const blocks = wasBlocks ? BlockSelection.create(tr.doc, from, lastStart) : null
  tr.setSelection(blocks ?? TextSelection.near(tr.doc.resolve(Math.min(cursor, tr.doc.content.size))))
}

// ── convertir, duplicar, mover, borrar ─────────────────────────────────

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
  | 'toggle'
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

/** Última posición de texto dentro del bloque. */
function textEndIn(block: BlockRef): number {
  if (block.node.isTextblock) return block.pos + block.node.nodeSize - 1
  let found = -1
  block.node.descendants((n, p) => {
    if (n.isTextblock) found = block.pos + 1 + p + n.nodeSize - 1
    return true
  })
  return found === -1 ? block.pos + 1 : found
}

/** "Convertir en…": cambia el tipo de los bloques conservando su texto. */
export function turnIntoBlocks(editor: Editor, blocks: BlockRef[], kind: TurnInto): boolean {
  if (blocks.length === 0) return false
  const from = textPosIn(blocks[0])
  const to = textEndIn(blocks[blocks.length - 1])
  const chain = editor.chain().focus().setTextSelection({ from, to }).clearNodes()
  const done = (() => {
    switch (kind) {
      case 'paragraph':
        return chain.setParagraph()
      case 'h1':
        return chain.setHeading({ level: 1 })
      case 'h2':
        return chain.setHeading({ level: 2 })
      case 'h3':
        return chain.setHeading({ level: 3 })
      case 'bullet':
        return chain.toggleBulletList()
      case 'ordered':
        return chain.toggleOrderedList()
      case 'tasks':
        return chain.toggleTaskList()
      case 'quote':
        return chain.setBlockquote()
      case 'callout':
        return chain.wrapIn('callout', { variant: 'NOTE' })
      case 'toggle':
        return chain.wrapIn('callout', { variant: 'toggle', fold: '+' })
      case 'code':
        return chain.setCodeBlock()
    }
  })()
  // el cursor queda al final del texto convertido (sin selección de texto)
  return done
    .command(({ tr }) => {
      tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(tr.mapping.map(to), tr.doc.content.size)), -1))
      return true
    })
    .run()
}

export function turnInto(editor: Editor, block: BlockRef, kind: TurnInto): boolean {
  return turnIntoBlocks(editor, [block], kind)
}

/** Duplica los bloques justo debajo; la copia queda seleccionada. */
export function duplicateBlocks(editor: Editor, blocks: BlockRef[]): boolean {
  if (blocks.length === 0) return false
  const { state, view } = editor
  const { from, to } = span(blocks)
  const offset = Math.max(0, Math.min(state.selection.from, to) - from)
  const tr = state.tr.insert(to, state.doc.slice(from, to).content)
  reselect(tr, state.selection instanceof BlockSelection, to, to + (to - from), to + offset)
  view.dispatch(tr.scrollIntoView())
  view.focus()
  return true
}

export function duplicateBlock(editor: Editor, block: BlockRef): boolean {
  return duplicateBlocks(editor, [block])
}

export function deleteBlocks(editor: Editor, blocks: BlockRef[]): boolean {
  if (blocks.length === 0) return false
  const { from, to } = span(blocks)
  const tr = editor.state.tr.delete(from, to)
  tr.setSelection(Selection.near(tr.doc.resolve(Math.min(from, tr.doc.content.size))))
  editor.view.dispatch(tr.scrollIntoView())
  editor.view.focus()
  return true
}

export function deleteBlock(editor: Editor, block: BlockRef): boolean {
  return deleteBlocks(editor, [block])
}

/** Mueve los bloques una posición arriba (-1) o abajo (+1) entre sus hermanos. */
export function moveBlocks(editor: Editor, blocks: BlockRef[], dir: -1 | 1): boolean {
  if (blocks.length === 0) return false
  const { state, view } = editor
  const { from, to } = span(blocks)
  const other = sibling(state.doc, dir === -1 ? from : blocks[blocks.length - 1].pos, dir)
  if (other === null) return false
  const otherSize = state.doc.nodeAt(other)?.nodeSize ?? 0
  const delta = dir === -1 ? -otherSize : otherSize
  // el cursor se queda en el mismo sitio dentro de lo movido
  const offset = Math.max(0, state.selection.from - from)
  const slice = state.doc.slice(from, to).content
  const tr = state.tr.delete(from, to).insert(from + delta, slice)
  reselect(tr, state.selection instanceof BlockSelection, from + delta, to + delta, from + delta + offset)
  view.dispatch(tr.scrollIntoView())
  return true
}

export function moveBlock(editor: Editor, block: BlockRef, dir: -1 | 1): boolean {
  return moveBlocks(editor, [block], dir)
}

/** Pide al asa de bloques que abra su menú (Ctrl+/) sobre la selección. */
export const BLOCK_MENU_EVENT = 'onyx-block-menu'

const selectionKey = new PluginKey('onyxBlockSelection')

/**
 * Atajos de bloques (como Notion): Esc selecciona el bloque; con bloques
 * seleccionados, ↑/↓ cambian de bloque, Mayús+↑/↓ amplían, Supr borra y
 * Intro vuelve a editar. Ctrl+D duplica, Ctrl+Mayús+↑/↓ mueve y Ctrl+/ abre
 * «Convertir en». Prioridad baja: los menús de sugerencias usan Esc antes.
 */
export const BlockShortcuts = Extension.create({
  name: 'blockShortcuts',
  priority: 50,

  addKeyboardShortcuts() {
    const editor = this.editor
    const move = (dir: -1 | 1) => () => moveBlocks(editor, selectedBlocks(editor.state), dir)
    return {
      'Mod-Shift-ArrowUp': move(-1),
      'Mod-Shift-ArrowDown': move(1),
      'Mod-d': () => duplicateBlocks(editor, selectedBlocks(editor.state)),
      'Mod-/': () => {
        editor.view.dom.dispatchEvent(new CustomEvent(BLOCK_MENU_EVENT))
        return true
      },
      Escape: () => {
        if (editor.state.selection instanceof BlockSelection) return false
        const block = currentBlock(editor.state)
        return block ? selectBlocks(editor, block.pos) : false
      },
    }
  },

  addProseMirrorPlugins() {
    const editor = this.editor
    return [
      new Plugin({
        key: selectionKey,
        props: {
          decorations(state) {
            const sel = state.selection
            if (!(sel instanceof BlockSelection)) return null
            return DecorationSet.create(
              state.doc,
              sel.blocks().map((b) => Decoration.node(b.pos, b.pos + b.node.nodeSize, { class: 'is-block-selected' })),
            )
          },
          handleKeyDown(view, event) {
            const sel = view.state.selection
            if (!(sel instanceof BlockSelection)) return false
            const mod = event.ctrlKey || event.metaKey
            if (event.key === 'Escape' || (event.key === 'Enter' && !mod && !event.shiftKey)) {
              // vuelve a escribir al final del último bloque
              const head = sel.blocks().find((b) => b.pos === sel.headBlock) ?? sel.blocks()[0]
              const end = textEndIn(head)
              view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(end), -1)))
              event.preventDefault()
              return true
            }
            if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !mod && !event.altKey) {
              const dir = event.key === 'ArrowUp' ? -1 : 1
              const next = sibling(view.state.doc, sel.headBlock, dir)
              if (next !== null) {
                const created = BlockSelection.create(view.state.doc, event.shiftKey ? sel.anchorBlock : next, next)
                if (created) view.dispatch(view.state.tr.setSelection(created).scrollIntoView())
              }
              event.preventDefault()
              return true
            }
            if (event.key === 'Backspace' || event.key === 'Delete') {
              event.preventDefault()
              return deleteBlocks(editor, sel.blocks())
            }
            return false
          },
        },
      }),
    ]
  },
})
