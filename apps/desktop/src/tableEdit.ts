import type { Editor } from '@tiptap/core'
import { TableMap } from '@tiptap/pm/tables'

type Align = 'left' | 'right' | 'center' | null

/** Tabla y columna del cursor (o null si no está en una tabla). */
export function tableAt(editor: Editor): { pos: number; col: number; cols: number } | null {
  const { $from } = editor.state.selection
  for (let d = $from.depth; d > 0; d--) {
    const node = $from.node(d)
    if (node.type.name !== 'table') continue
    const start = $from.start(d)
    const map = TableMap.get(node)
    // la celda del cursor: la profundidad justo por debajo de la fila
    const cellPos = d + 2 <= $from.depth ? $from.before(d + 2) - start : 0
    const col = map.colCount(cellPos)
    return { pos: $from.before(d), col, cols: map.width }
  }
  return null
}

export type TableEdit = 'rowAbove' | 'rowBelow' | 'colLeft' | 'colRight' | 'deleteRow' | 'deleteCol' | 'delete'

/** Cómo cambia la alineación de las columnas (`| :-- |`) con cada orden. */
const COLUMNS: Partial<Record<TableEdit, (align: Align[], col: number) => Align[]>> = {
  colLeft: (a, c) => [...a.slice(0, c), null, ...a.slice(c)],
  colRight: (a, c) => [...a.slice(0, c + 1), null, ...a.slice(c + 1)],
  deleteCol: (a, c) => a.filter((_, i) => i !== c),
}

/**
 * Cambia la tabla del cursor: filas y columnas a cada lado, borrarlas o
 * borrar la tabla. La alineación de cada columna se mueve con ella.
 */
export function editTable(editor: Editor, edit: TableEdit): boolean {
  const before = tableAt(editor)
  if (!before) return false
  const c = editor.commands
  const done = {
    rowAbove: () => c.addRowBefore(),
    rowBelow: () => c.addRowAfter(),
    colLeft: () => c.addColumnBefore(),
    colRight: () => c.addColumnAfter(),
    deleteRow: () => c.deleteRow(),
    deleteCol: () => c.deleteColumn(),
    delete: () => c.deleteTable(),
  }[edit]()
  const columns = COLUMNS[edit]
  if (!done || !columns) return done
  const table = editor.state.doc.nodeAt(before.pos)
  const align = table?.attrs.align as Align[] | null | undefined
  if (!table || table.type.name !== 'table' || !align?.length) return done
  const next = columns(Array.from({ length: before.cols }, (_, i) => align[i] ?? null), before.col)
  editor.view.dispatch(editor.state.tr.setNodeMarkup(before.pos, undefined, { ...table.attrs, align: next }))
  return done
}
