import { useEffect, useState, type ReactNode } from 'react'
import type { Editor } from '@tiptap/core'
import { AtSign, Bold, Heading, IndentDecrease, IndentIncrease, Italic, KeyboardOff, List, ListTodo, Redo2, Slash, Strikethrough, Undo2 } from 'lucide-react'
import type { I18nKey } from '@onyx/i18n'

interface Props {
  editor: Editor
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/** Lo que tapa el teclado por abajo (con `adjustResize` ya es 0). */
function keyboardInset() {
  const vv = window.visualViewport
  return vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0
}

/** Elemento de lista en el que está el cursor (para sangrar). */
function listItemType(editor: Editor) {
  return editor.isActive('taskItem') ? 'taskItem' : editor.isActive('listItem') ? 'listItem' : null
}

/**
 * Barra de edición del móvil, encima del teclado mientras se escribe: lo que
 * en el escritorio son atajos (deshacer, «/», formato, listas, sangría).
 * Los botones no quitan el foco al editor (el teclado no se cierra).
 */
export function MobileEditBar({ editor, tr }: Props) {
  const [focused, setFocused] = useState(editor.isFocused)
  const [inset, setInset] = useState(keyboardInset)
  const [, redraw] = useState(0)

  useEffect(() => {
    const onFocus = () => setFocused(true)
    // al tocar un botón el foco no se va; si se va de verdad, se oculta
    const onBlur = () => setFocused(false)
    const update = () => redraw((n) => n + 1)
    editor.on('focus', onFocus)
    editor.on('blur', onBlur)
    editor.on('transaction', update)
    return () => {
      editor.off('focus', onFocus)
      editor.off('blur', onBlur)
      editor.off('transaction', update)
    }
  }, [editor])

  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const onResize = () => setInset(keyboardInset())
    vv.addEventListener('resize', onResize)
    vv.addEventListener('scroll', onResize)
    return () => {
      vv.removeEventListener('resize', onResize)
      vv.removeEventListener('scroll', onResize)
    }
  }, [])

  // hueco bajo la página: lo último escrito no queda detrás de la barra
  useEffect(() => {
    document.documentElement.classList.toggle('has-edit-bar', focused)
    return () => document.documentElement.classList.remove('has-edit-bar')
  }, [focused])

  if (!focused || !editor.isEditable) return null

  const item = listItemType(editor)
  const can = editor.can()
  const buttons: { icon: ReactNode; label: string; active?: boolean; disabled?: boolean; run: () => void }[] = [
    { icon: <Undo2 size={19} />, label: tr('mobile.undo'), disabled: !can.undo(), run: () => editor.chain().focus().undo().run() },
    { icon: <Redo2 size={19} />, label: tr('mobile.redo'), disabled: !can.redo(), run: () => editor.chain().focus().redo().run() },
    {
      icon: <Slash size={19} />,
      label: tr('mobile.insert'),
      run: () => {
        // el menú «/» se abre al principio de una línea o tras un espacio
        const { $from } = editor.state.selection
        const before = $from.parent.textBetween(Math.max(0, $from.parentOffset - 1), $from.parentOffset, undefined, '￼')
        editor.chain().focus().insertContent(before && !/\s/.test(before) ? ' /' : '/').run()
      },
    },
    {
      icon: <AtSign size={19} />,
      label: tr('mobile.mention'),
      run: () => {
        const { $from } = editor.state.selection
        const before = $from.parent.textBetween(Math.max(0, $from.parentOffset - 1), $from.parentOffset, undefined, '￼')
        editor.chain().focus().insertContent(before && !/\s/.test(before) ? ' @' : '@').run()
      },
    },
    {
      icon: <Heading size={19} />,
      label: tr('mobile.heading'),
      active: editor.isActive('heading'),
      run: () => {
        // párrafo → título 1 → 2 → 3 → párrafo
        const level = [1, 2, 3].find((l) => editor.isActive('heading', { level: l }))
        const chain = editor.chain().focus()
        if (level === 3) chain.setParagraph().run()
        else chain.setHeading({ level: ((level ?? 0) + 1) as 1 | 2 | 3 }).run()
      },
    },
    { icon: <Bold size={19} />, label: tr('toolbar.bold'), active: editor.isActive('bold'), run: () => editor.chain().focus().toggleBold().run() },
    { icon: <Italic size={19} />, label: tr('toolbar.italic'), active: editor.isActive('italic'), run: () => editor.chain().focus().toggleItalic().run() },
    { icon: <Strikethrough size={19} />, label: tr('toolbar.strike'), active: editor.isActive('strike'), run: () => editor.chain().focus().toggleStrike().run() },
    { icon: <ListTodo size={19} />, label: tr('mobile.task'), active: editor.isActive('taskList'), run: () => editor.chain().focus().toggleTaskList().run() },
    { icon: <List size={19} />, label: tr('toolbar.bullet'), active: editor.isActive('bulletList'), run: () => editor.chain().focus().toggleBulletList().run() },
    {
      icon: <IndentIncrease size={19} />,
      label: tr('mobile.indent'),
      disabled: !item || !can.sinkListItem(item),
      run: () => item && editor.chain().focus().sinkListItem(item).run(),
    },
    {
      icon: <IndentDecrease size={19} />,
      label: tr('mobile.outdent'),
      disabled: !item || !can.liftListItem(item),
      run: () => item && editor.chain().focus().liftListItem(item).run(),
    },
  ]

  return (
    <div className="mobile-edit-bar" role="toolbar" aria-label={tr('mobile.toolbar')} style={{ bottom: inset }}>
      <div className="mobile-edit-scroll">
        {buttons.map((b) => (
          <button
            key={b.label}
            type="button"
            className={b.active ? 'is-active' : ''}
            aria-label={b.label}
            aria-pressed={b.active}
            disabled={b.disabled}
            // sin esto el editor pierde el foco y el teclado se cierra
            onPointerDown={(e) => e.preventDefault()}
            onMouseDown={(e) => e.preventDefault()}
            onClick={b.run}
          >
            {b.icon}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="mobile-edit-done"
        aria-label={tr('mobile.hideKeyboard')}
        onPointerDown={(e) => e.preventDefault()}
        onClick={() => {
          editor.commands.blur()
          ;(document.activeElement as HTMLElement | null)?.blur?.()
        }}
      >
        <KeyboardOff size={19} />
      </button>
    </div>
  )
}
