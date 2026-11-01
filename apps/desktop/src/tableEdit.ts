import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import { TableMap } from '@tiptap/pm/tables'

export type Align = 'left' | 'right' | 'center' | null

export interface TableAt {
  /** Posición de la tabla en el documento */
  pos: number
  col: number
  row: number
  cols: number
  rows: number
  /** Dónde estaba el cursor dentro de su celda (para dejarlo igual al mover) */
  offset: number
}

/** Tabla, fila y columna del cursor (o null si no está en una tabla). */
export function tableAt(editor: Editor): TableAt | null {
  const { $from } = editor.state.selection
  for (let d = $from.depth; d > 0; d--) {
    const node = $from.node(d)
    if (node.type.name !== 'table') continue
    const start = $from.start(d)
    const map = TableMap.get(node)
    // la celda del cursor: la profundidad justo por debajo de la fila
    const inCell = d + 2 <= $from.depth
    const cellPos = inCell ? $from.before(d + 2) - start : 0
    const cell = map.findCell(cellPos)
    return {
      pos: $from.before(d),
      col: cell.left,
      row: cell.top,
      cols: map.width,
      rows: map.height,
      offset: inCell ? $from.pos - (start + cellPos) : 1,
    }
  }
  return null
}

export type TableEdit =
  | 'rowAbove'
  | 'rowBelow'
  | 'colLeft'
  | 'colRight'
  | 'deleteRow'
  | 'deleteCol'
  | 'delete'
  | 'moveRowUp'
  | 'moveRowDown'
  | 'moveColLeft'
  | 'moveColRight'
  | 'sortAsc'
  | 'sortDesc'
  | 'alignLeft'
  | 'alignCenter'
  | 'alignRight'

/** Cómo cambia la alineación de las columnas (`| :-- |`) con cada orden. */
const COLUMNS: Partial<Record<TableEdit, (align: Align[], col: number) => Align[]>> = {
  colLeft: (a, c) => [...a.slice(0, c), null, ...a.slice(c)],
  colRight: (a, c) => [...a.slice(0, c + 1), null, ...a.slice(c + 1)],
  deleteCol: (a, c) => a.filter((_, i) => i !== c),
}

const ALIGN: Partial<Record<TableEdit, Align>> = { alignLeft: 'left', alignCenter: 'center', alignRight: 'right' }

/** La alineación de cada columna, completa (una por columna). */
function alignOf(table: PMNode, cols: number): Align[] {
  const align = (table.attrs.align as Align[] | null | undefined) ?? []
  return Array.from({ length: cols }, (_, i) => align[i] ?? null)
}

/** ¿Se puede hacer ahora? (mover la primera fila hacia arriba, no, etc.) */
export function canEditTable(at: TableAt, edit: TableEdit): boolean {
  switch (edit) {
    // la primera fila es la cabecera en Markdown: se queda en su sitio
    case 'moveRowUp':
      return at.row > 1
    case 'moveRowDown':
      return at.row > 0 && at.row < at.rows - 1
    case 'moveColLeft':
      return at.col > 0
    case 'moveColRight':
      return at.col < at.cols - 1
    case 'sortAsc':
    case 'sortDesc':
      return at.rows > 2
    default:
      return true
  }
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/**
 * Reordena filas o columnas reconstruyendo la tabla (son tablas GFM: sin
 * celdas combinadas). Devuelve la tabla nueva y dónde queda la celda del
 * cursor, o null si no aplica.
 */
function reorder(table: PMNode, at: TableAt, edit: TableEdit): { table: PMNode; row: number; col: number } | null {
  const rows: PMNode[][] = []
  table.forEach((row) => {
    const cells: PMNode[] = []
    row.forEach((cell) => cells.push(cell))
    rows.push(cells)
  })
  if (rows.some((r) => r.length !== at.cols)) return null
  let { row, col } = at
  let align = alignOf(table, at.cols)
  const swapCols = (a: number, b: number) => {
    for (const r of rows) [r[a], r[b]] = [r[b], r[a]]
    ;[align[a], align[b]] = [align[b], align[a]]
  }
  // las celdas cambian de fila: la cabecera tiene su propio tipo de celda
  const retype = (cells: PMNode[], header: boolean) =>
    cells.map((c) => {
      const type = header ? (c.type.schema.nodes.tableHeader ?? c.type) : (c.type.schema.nodes.tableCell ?? c.type)
      return c.type === type ? c : type.create(c.attrs, c.content, c.marks)
    })
  switch (edit) {
    case 'moveColLeft':
      swapCols(col, col - 1)
      col -= 1
      break
    case 'moveColRight':
      swapCols(col, col + 1)
      col += 1
      break
    case 'moveRowUp':
    case 'moveRowDown': {
      const to = edit === 'moveRowUp' ? row - 1 : row + 1
      ;[rows[row], rows[to]] = [rows[to], rows[row]]
      row = to
      break
    }
    case 'sortAsc':
    case 'sortDesc': {
      const dir = edit === 'sortAsc' ? 1 : -1
      const body = rows.slice(1).map((cells, i) => ({ cells, i }))
      const key = (cells: PMNode[]) => cells[col].textContent.trim()
      body.sort((a, b) => {
        const x = key(a.cells)
        const y = key(b.cells)
        // las vacías, siempre al final
        if (!x || !y) return x ? -1 : y ? 1 : a.i - b.i
        return collator.compare(x, y) * dir || a.i - b.i
      })
      rows.splice(1, body.length, ...body.map((b) => b.cells))
      if (row > 0) row = 1 + body.findIndex((b) => b.i === at.row - 1)
      break
    }
    default:
      return null
  }
  const rowType = table.child(0).type
  const next = table.type.create(
    { ...table.attrs, align: align.some(Boolean) ? align : table.attrs.align },
    rows.map((cells, i) => rowType.create(table.child(0).attrs, retype(cells, i === 0))),
  )
  return { table: next, row, col }
}

/**
 * Cambia la tabla del cursor: filas y columnas a cada lado, borrarlas,
 * moverlas, ordenar por la columna, alinearla o borrar la tabla. La
 * alineación de cada columna se mueve con ella.
 */
export function editTable(editor: Editor, edit: TableEdit): boolean {
  const before = tableAt(editor)
  if (!before || !canEditTable(before, edit)) return false
  const table = editor.state.doc.nodeAt(before.pos)
  if (!table || table.type.name !== 'table') return false

  const align = ALIGN[edit]
  if (align !== undefined) {
    const next = alignOf(table, before.cols)
    // pulsar la que ya tiene la quita (vuelve a la de por defecto)
    next[before.col] = next[before.col] === align ? null : align
    editor.view.dispatch(editor.state.tr.setNodeMarkup(before.pos, undefined, { ...table.attrs, align: next }))
    return true
  }

  const moved = reorder(table, before, edit)
  if (moved) {
    const tr = editor.state.tr.replaceWith(before.pos, before.pos + table.nodeSize, moved.table)
    const map = TableMap.get(moved.table)
    const cell = before.pos + 1 + map.positionAt(moved.row, moved.col, moved.table)
    const size = moved.table.nodeAt(cell - before.pos - 1)?.nodeSize ?? 2
    const at = Math.min(cell + before.offset, cell + size - 2)
    tr.setSelection(TextSelection.near(tr.doc.resolve(at)))
    editor.view.dispatch(tr.scrollIntoView())
    return true
  }

  const c = editor.commands
  const run: Partial<Record<TableEdit, () => boolean>> = {
    rowAbove: () => c.addRowBefore(),
    rowBelow: () => c.addRowAfter(),
    colLeft: () => c.addColumnBefore(),
    colRight: () => c.addColumnAfter(),
    deleteRow: () => c.deleteRow(),
    deleteCol: () => c.deleteColumn(),
    delete: () => c.deleteTable(),
  }
  const done = run[edit]?.() ?? false
  const columns = COLUMNS[edit]
  if (!done || !columns) return done
  const after = editor.state.doc.nodeAt(before.pos)
  const old = after?.attrs.align as Align[] | null | undefined
  if (!after || after.type.name !== 'table' || !old?.length) return done
  const next = columns(alignOf(after, before.cols), before.col)
  editor.view.dispatch(editor.state.tr.setNodeMarkup(before.pos, undefined, { ...after.attrs, align: next }))
  return done
}

/** Alineación de la columna del cursor (para marcar el botón activo). */
export function columnAlign(editor: Editor, at: TableAt): Align {
  const table = editor.state.doc.nodeAt(at.pos)
  return table ? alignOf(table, at.cols)[at.col] : null
}
