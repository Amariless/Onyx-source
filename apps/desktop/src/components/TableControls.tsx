import { useEffect, useState, type RefObject } from 'react'
import type { Editor } from '@tiptap/core'
import {
  BetweenHorizontalEnd,
  BetweenHorizontalStart,
  BetweenVerticalEnd,
  BetweenVerticalStart,
  TableColumnsSplit,
  TableRowsSplit,
  Trash2,
} from 'lucide-react'
import type { I18nKey } from '@onyx/i18n'
import { editTable, tableAt, type TableEdit } from '../tableEdit'

interface Props {
  editor: Editor
  /** Contenedor posicionado (relative) donde se dibuja la barra. */
  wrapRef: RefObject<HTMLDivElement | null>
  tr: (key: I18nKey) => string
}

/**
 * Barra de la tabla del cursor (como en Notion): añadir filas y columnas a
 * cada lado, borrarlas o borrar la tabla. La alineación de cada columna
 * (`| :-- |` en el archivo) se mueve con ella.
 */
export function TableControls({ editor, wrapRef, tr }: Props) {
  const [at, setAt] = useState<{ top: number; left: number } | null>(null)

  useEffect(() => {
    const update = () => {
      const t = editor.isEditable && editor.isFocused ? tableAt(editor) : null
      const wrap = wrapRef.current
      const dom = t ? (editor.view.nodeDOM(t.pos) as HTMLElement | null) : null
      if (!t || !wrap || !dom?.getBoundingClientRect) return setAt(null)
      const box = (dom.querySelector('table') ?? dom).getBoundingClientRect()
      const w = wrap.getBoundingClientRect()
      setAt({ top: box.top - w.top - 36, left: box.left - w.left })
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

  if (!at) return null

  const keep = (e: React.MouseEvent) => e.preventDefault()

  const buttons: { icon: React.ReactNode; edit: TableEdit; title: I18nKey; danger?: boolean }[] = [
    { icon: <BetweenHorizontalStart size={15} />, edit: 'rowAbove', title: 'table.rowAbove' },
    { icon: <BetweenHorizontalEnd size={15} />, edit: 'rowBelow', title: 'table.rowBelow' },
    { icon: <BetweenVerticalStart size={15} />, edit: 'colLeft', title: 'table.colLeft' },
    { icon: <BetweenVerticalEnd size={15} />, edit: 'colRight', title: 'table.colRight' },
    { icon: <TableRowsSplit size={15} />, edit: 'deleteRow', title: 'table.deleteRow', danger: true },
    { icon: <TableColumnsSplit size={15} />, edit: 'deleteCol', title: 'table.deleteCol', danger: true },
    { icon: <Trash2 size={15} />, edit: 'delete', title: 'table.delete', danger: true },
  ]

  return (
    <div className="table-controls" style={{ top: Math.max(4, at.top), left: at.left }} contentEditable={false} role="toolbar" aria-label={tr('table.tools')}>
      {buttons.map((b, i) => (
        <button
          key={b.title}
          type="button"
          className={`table-controls-btn ${b.danger ? 'is-danger' : ''} ${i === 4 ? 'has-sep' : ''}`}
          title={tr(b.title)}
          aria-label={tr(b.title)}
          onMouseDown={keep}
          onClick={() => {
            editTable(editor, b.edit)
            editor.commands.focus()
          }}
        >
          {b.icon}
        </button>
      ))}
    </div>
  )
}
