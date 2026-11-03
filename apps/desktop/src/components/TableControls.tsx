import { useEffect, useState, type RefObject } from 'react'
import type { Editor } from '@tiptap/core'
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowDownAZ,
  ArrowDownZA,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BetweenHorizontalEnd,
  BetweenHorizontalStart,
  BetweenVerticalEnd,
  BetweenVerticalStart,
  Ellipsis,
  TableColumnsSplit,
  TableRowsSplit,
  Trash2,
} from 'lucide-react'
import type { I18nKey } from '@onyx/i18n'
import { canEditTable, columnAlign, editTable, tableAt, type TableAt, type TableEdit } from '../tableEdit'

interface Props {
  editor: Editor
  /** Contenedor posicionado (relative) donde se dibuja la barra. */
  wrapRef: RefObject<HTMLDivElement | null>
  tr: (key: I18nKey) => string
}

interface Btn {
  icon: React.ReactNode
  edit: TableEdit
  title: I18nKey
  danger?: boolean
}

const ADD: Btn[] = [
  { icon: <BetweenHorizontalStart size={15} />, edit: 'rowAbove', title: 'table.rowAbove' },
  { icon: <BetweenHorizontalEnd size={15} />, edit: 'rowBelow', title: 'table.rowBelow' },
  { icon: <BetweenVerticalStart size={15} />, edit: 'colLeft', title: 'table.colLeft' },
  { icon: <BetweenVerticalEnd size={15} />, edit: 'colRight', title: 'table.colRight' },
]
const ALIGN: (Btn & { align: string })[] = [
  { icon: <AlignLeft size={15} />, edit: 'alignLeft', title: 'table.alignLeft', align: 'left' },
  { icon: <AlignCenter size={15} />, edit: 'alignCenter', title: 'table.alignCenter', align: 'center' },
  { icon: <AlignRight size={15} />, edit: 'alignRight', title: 'table.alignRight', align: 'right' },
]
const DELETE: Btn[] = [
  { icon: <TableRowsSplit size={15} />, edit: 'deleteRow', title: 'table.deleteRow', danger: true },
  { icon: <TableColumnsSplit size={15} />, edit: 'deleteCol', title: 'table.deleteCol', danger: true },
  { icon: <Trash2 size={15} />, edit: 'delete', title: 'table.delete', danger: true },
]
/** En el menú ⋯: mover y ordenar */
const MORE: Btn[] = [
  { icon: <ArrowUp size={15} />, edit: 'moveRowUp', title: 'table.moveRowUp' },
  { icon: <ArrowDown size={15} />, edit: 'moveRowDown', title: 'table.moveRowDown' },
  { icon: <ArrowLeft size={15} />, edit: 'moveColLeft', title: 'table.moveColLeft' },
  { icon: <ArrowRight size={15} />, edit: 'moveColRight', title: 'table.moveColRight' },
  { icon: <ArrowDownAZ size={15} />, edit: 'sortAsc', title: 'table.sortAsc' },
  { icon: <ArrowDownZA size={15} />, edit: 'sortDesc', title: 'table.sortDesc' },
]

/**
 * Barra de la tabla del cursor (como en Notion): añadir filas y columnas a
 * cada lado, alinear la columna, moverlas, ordenar por la columna, borrarlas
 * o borrar la tabla. La alineación de cada columna (`| :-- |` en el archivo)
 * se mueve con ella.
 */
export function TableControls({ editor, wrapRef, tr }: Props) {
  const [at, setAt] = useState<{ top: number; left: number; table: TableAt } | null>(null)
  const [more, setMore] = useState(false)

  useEffect(() => {
    const update = () => {
      const t = editor.isEditable && editor.isFocused ? tableAt(editor) : null
      const wrap = wrapRef.current
      const dom = t ? (editor.view.nodeDOM(t.pos) as HTMLElement | null) : null
      if (!t || !wrap || !dom?.getBoundingClientRect) {
        setMore(false)
        return setAt(null)
      }
      const box = (dom.querySelector('table') ?? dom).getBoundingClientRect()
      const w = wrap.getBoundingClientRect()
      setAt({ top: box.top - w.top - 36, left: box.left - w.left, table: t })
    }
    update()
    editor.on('selectionUpdate', update)
    editor.on('update', update)
    editor.on('blur', update)
    editor.on('focus', update)
    const scroller = wrapRef.current?.querySelector('.editor-content')
    scroller?.addEventListener('scroll', update)
    return () => {
      editor.off('selectionUpdate', update)
      editor.off('update', update)
      editor.off('blur', update)
      editor.off('focus', update)
      scroller?.removeEventListener('scroll', update)
    }
  }, [editor, wrapRef])

  // el menú ⋯ se cierra con un clic fuera o Esc (su botón ya lo alterna)
  useEffect(() => {
    if (!more) return
    const down = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.('.table-controls-more')) setMore(false)
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setMore(false)
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', esc, true)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('keydown', esc, true)
    }
  }, [more])

  if (!at) return null

  const keep = (e: React.MouseEvent) => e.preventDefault()
  const run = (edit: TableEdit) => {
    editTable(editor, edit)
    editor.commands.focus()
  }
  const current = columnAlign(editor, at.table)
  const button = (b: Btn, extra = '', pressed?: boolean) => (
    <button
      key={b.edit}
      type="button"
      className={`table-controls-btn ${b.danger ? 'is-danger' : ''} ${pressed ? 'is-on' : ''} ${extra}`}
      title={tr(b.title)}
      aria-label={tr(b.title)}
      aria-pressed={pressed}
      onMouseDown={keep}
      onClick={() => run(b.edit)}
    >
      {b.icon}
    </button>
  )

  return (
    <div className="table-controls" style={{ top: Math.max(4, at.top), left: at.left }} contentEditable={false} role="toolbar" aria-label={tr('table.tools')}>
      {ADD.map((b) => button(b))}
      {ALIGN.map((b, i) => button(b, i === 0 ? 'has-sep' : '', current === b.align))}
      <span className="table-controls-more has-sep">
        <button
          type="button"
          className={`table-controls-btn ${more ? 'is-on' : ''}`}
          title={tr('table.more')}
          aria-label={tr('table.more')}
          aria-haspopup="menu"
          aria-expanded={more}
          onMouseDown={keep}
          onClick={() => setMore((v) => !v)}
        >
          <Ellipsis size={15} />
        </button>
        {more ? (
          <div className="table-controls-menu context-menu" role="menu">
            {MORE.map((b) => (
              <button
                key={b.edit}
                type="button"
                role="menuitem"
                disabled={!canEditTable(at.table, b.edit)}
                onMouseDown={keep}
                onClick={() => {
                  setMore(false)
                  run(b.edit)
                }}
              >
                {b.icon} {tr(b.title)}
              </button>
            ))}
          </div>
        ) : null}
      </span>
      {DELETE.map((b, i) => button(b, i === 0 ? 'has-sep' : ''))}
    </div>
  )
}
