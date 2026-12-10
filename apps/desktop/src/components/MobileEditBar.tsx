import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Editor } from '@tiptap/core'
import {
  AtSign,
  Check,
  Bold,
  Code,
  Heading,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  IndentDecrease,
  IndentIncrease,
  Info,
  Italic,
  Keyboard,
  Link,
  KeyboardOff,
  List,
  ListOrdered,
  ListTodo,
  Pilcrow,
  Quote,
  Redo2,
  Slash,
  Sparkles,
  SquareCode,
  Strikethrough,
  Type,
  Underline,
  Undo2,
  X,
} from 'lucide-react'
import type { I18nKey } from '@onyx/i18n'
import { useAiEnabled } from '../ai'
import { BlockSelection } from '../blocks'
import { editorActions } from '../editorActions'
import { linkHref } from '../linkHref'
import { applyColor, ColorPalette, colorsAt } from '../textColor'

interface Props {
  editor: Editor
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/** Lo que tapa el teclado por abajo (en Android la ventana ya encoge: 0). */
function keyboardInset() {
  const vv = window.visualViewport
  return vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0
}

/**
 * Alto del teclado, para que el panel de formato ocupe su hueco exacto (como
 * AppFlowy). Con `adjustResize` la ventana encoge al salir el teclado: el alto
 * es lo que encogió respecto a la ventana sin teclado.
 */
let fullHeight = 0
let keyboardHeight = 0
function measureKeyboard() {
  // en Android lo dice el sistema (MainActivity.kt → --keyboard)
  const native = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--keyboard'))
  if (native > 150) keyboardHeight = native
  const h = window.visualViewport?.height ?? window.innerHeight
  if (h > fullHeight) fullHeight = h
  const kb = fullHeight - h
  if (kb > 150) keyboardHeight = kb
}
const panelHeight = () => Math.min(Math.max(keyboardHeight || 280, 220), Math.round(window.innerHeight * 0.55))

/** El primer antepasado que se desplaza (la página). */
function scroller(el: Element | null): HTMLElement | null {
  for (let n = el?.parentElement ?? null; n; n = n.parentElement) {
    const { overflowY } = getComputedStyle(n)
    if ((overflowY === 'auto' || overflowY === 'scroll') && n.scrollHeight > n.clientHeight) return n
  }
  return null
}

/**
 * Como Notesnook (`KeepInView`): la línea en la que se escribe no queda
 * nunca detrás de la barra de edición ni del teclado, ni bajo la barra de
 * arriba. Se desplaza lo justo, sin animación (se está escribiendo).
 */
function keepCaretInView(editor: Editor, bar: HTMLElement | null) {
  if (!editor.view || editor.isDestroyed || !editor.isFocused) return
  const view = editor.view
  let caret: { top: number; bottom: number }
  try {
    caret = view.coordsAtPos(editor.state.selection.head)
  } catch {
    return
  }
  const box = scroller(view.dom)
  if (!box) return
  const vv = window.visualViewport
  const bottom = (bar?.getBoundingClientRect().top ?? (vv ? vv.height + vv.offsetTop : window.innerHeight)) - MARGIN
  const top = box.getBoundingClientRect().top + MARGIN
  if (caret.bottom > bottom) box.scrollTop += caret.bottom - bottom
  else if (caret.top < top) box.scrollTop -= top - caret.top
}
const MARGIN = 24

/**
 * Texto seleccionado (no bloques enteros ni código): la barra cambia a lo que
 * en el escritorio hace el menú flotante, que en el móvil no se usa (taparía
 * el de copiar y pegar de Android).
 */
function hasTextSelection(editor: Editor) {
  const { selection, doc } = editor.state
  if (selection.empty || selection instanceof BlockSelection || editor.isActive('codeBlock')) return false
  return doc.textBetween(selection.from, selection.to).trim().length > 0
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
  /** Escribiendo la dirección de un enlace (el foco está en su campo, no en el editor) */
  const [linking, setLinking] = useState<string | null>(null)
  const aiOn = useAiEnabled()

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
  // panel de formato en el sitio del teclado: el editor conserva el foco y
  // el cursor, pero con `inputmode="none"` Android esconde el teclado
  const [panel, setPanel] = useState(false)
  useEffect(() => {
    const dom = editor.view.dom as HTMLElement
    if (!panel) return
    dom.inputMode = 'none'
    return () => {
      dom.inputMode = ''
    }
  }, [editor, panel])
  useEffect(() => {
    if (!focused) setPanel(false)
  }, [focused])
  useEffect(() => {
    measureKeyboard()
    const vv = window.visualViewport
    vv?.addEventListener('resize', measureKeyboard)
    window.addEventListener('resize', measureKeyboard)
    return () => {
      vv?.removeEventListener('resize', measureKeyboard)
      window.removeEventListener('resize', measureKeyboard)
    }
  }, [])

  // el cursor, siempre a la vista
  const barRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!focused) return
    let frame = 0
    const keep = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => keepCaretInView(editor, barRef.current))
    }
    editor.on('selectionUpdate', keep)
    editor.on('update', keep)
    window.visualViewport?.addEventListener('resize', keep)
    window.addEventListener('resize', keep)
    keep()
    return () => {
      cancelAnimationFrame(frame)
      editor.off('selectionUpdate', keep)
      editor.off('update', keep)
      window.visualViewport?.removeEventListener('resize', keep)
      window.removeEventListener('resize', keep)
    }
  }, [editor, focused])

  const shown = focused || linking !== null
  useEffect(() => {
    document.documentElement.classList.toggle('has-edit-bar', shown)
    return () => document.documentElement.classList.remove('has-edit-bar')
  }, [shown])

  if (!shown || !editor.isEditable) return null

  const selected = hasTextSelection(editor)
  const applyLink = () => {
    const href = linkHref(linking ?? '')
    const chain = editor.chain().focus().extendMarkRange('link')
    if (href) chain.setLink({ href }).run()
    else chain.unsetLink().run()
    setLinking(null)
  }
  const toWikilink = () => {
    const { from, to } = editor.state.selection
    const text = editor.state.doc.textBetween(from, to, ' ').trim()
    if (text) editor.chain().focus().insertContentAt({ from, to }, { type: 'wikilink', attrs: { target: text, alias: null } }).run()
  }

  const item = listItemType(editor)
  const can = editor.can()
  const buttons: { icon: ReactNode; label: string; active?: boolean; disabled?: boolean; run: () => void }[] = [
    { icon: <Undo2 size={19} />, label: tr('mobile.undo'), disabled: !can.undo(), run: () => editor.chain().focus().undo().run() },
    { icon: <Redo2 size={19} />, label: tr('mobile.redo'), disabled: !can.redo(), run: () => editor.chain().focus().redo().run() },
    {
      icon: panel ? <Keyboard size={19} /> : <Type size={19} />,
      label: tr(panel ? 'mobile.keyboard' : 'mobile.format'),
      active: panel,
      run: () => {
        if (!panel) return setPanel(true)
        setPanel(false)
        // vuelve el teclado: Android lo enseña al volver a enfocar
        const dom = editor.view.dom as HTMLElement
        dom.inputMode = ''
        dom.blur()
        editor.commands.focus()
      },
    },
    ...(selected ? selectionButtons() : typingButtons()),
  ]
  function selectionButtons(): typeof buttons {
    return [
      { icon: <Bold size={19} />, label: tr('toolbar.bold'), active: editor.isActive('bold'), run: () => editor.chain().focus().toggleBold().run() },
      { icon: <Italic size={19} />, label: tr('toolbar.italic'), active: editor.isActive('italic'), run: () => editor.chain().focus().toggleItalic().run() },
      { icon: <Underline size={19} />, label: tr('toolbar.underline'), active: editor.isActive('underline'), run: () => editor.chain().focus().toggleUnderline().run() },
      { icon: <Strikethrough size={19} />, label: tr('toolbar.strike'), active: editor.isActive('strike'), run: () => editor.chain().focus().toggleStrike().run() },
      { icon: <Highlighter size={19} />, label: tr('toolbar.highlight'), active: editor.isActive('highlight'), run: () => editor.chain().focus().toggleHighlight().run() },
      { icon: <Code size={19} />, label: tr('toolbar.code'), active: editor.isActive('code'), run: () => editor.chain().focus().toggleCode().run() },
      {
        icon: <Link size={19} />,
        label: tr('bubble.link'),
        active: editor.isActive('link'),
        run: () => setLinking((editor.getAttributes('link').href as string | undefined) ?? ''),
      },
      { icon: <span className="mobile-edit-wiki">[[ ]]</span>, label: tr('bubble.wikilink'), run: toWikilink },
      ...(aiOn ? [{ icon: <Sparkles size={19} />, label: tr('ai.title'), run: () => editorActions.openAi() }] : []),
    ]
  }
  function typingButtons(): typeof buttons {
    return [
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
  }

  const kinds: { icon: ReactNode; label: string; active: boolean; run: () => void }[] = [
    // «Texto» es texto sin más: fuera de listas, citas y títulos
    {
      icon: <Pilcrow size={20} />,
      label: tr('mobile.text'),
      active: editor.isActive('paragraph') && !['bulletList', 'orderedList', 'taskList', 'blockquote'].some((n) => editor.isActive(n)),
      run: () => editor.chain().focus().clearNodes().run(),
    },
    ...([1, 2, 3] as const).map((level) => ({
      icon: [<Heading1 size={20} key={1} />, <Heading2 size={20} key={2} />, <Heading3 size={20} key={3} />][level - 1],
      label: tr(`toolbar.h${level}`),
      active: editor.isActive('heading', { level }),
      run: () => editor.chain().focus().toggleHeading({ level }).run(),
    })),
    { icon: <List size={20} />, label: tr('toolbar.bullet'), active: editor.isActive('bulletList'), run: () => editor.chain().focus().toggleBulletList().run() },
    { icon: <ListOrdered size={20} />, label: tr('toolbar.ordered'), active: editor.isActive('orderedList'), run: () => editor.chain().focus().toggleOrderedList().run() },
    { icon: <ListTodo size={20} />, label: tr('slash.tasks'), active: editor.isActive('taskList'), run: () => editor.chain().focus().toggleTaskList().run() },
    { icon: <Quote size={20} />, label: tr('toolbar.quote'), active: editor.isActive('blockquote'), run: () => editor.chain().focus().toggleBlockquote().run() },
    { icon: <SquareCode size={20} />, label: tr('slash.codebox'), active: editor.isActive('codeBlock'), run: () => editor.chain().focus().toggleCodeBlock().run() },
    { icon: <Info size={20} />, label: tr('slash.calloutInfo'), active: false, run: () => editor.chain().focus().insertCallout({ variant: 'note' }).run() },
  ]
  const marks: { icon: ReactNode; label: string; active: boolean; run: () => void }[] = [
    { icon: <Bold size={19} />, label: tr('toolbar.bold'), active: editor.isActive('bold'), run: () => editor.chain().focus().toggleBold().run() },
    { icon: <Italic size={19} />, label: tr('toolbar.italic'), active: editor.isActive('italic'), run: () => editor.chain().focus().toggleItalic().run() },
    { icon: <Underline size={19} />, label: tr('toolbar.underline'), active: editor.isActive('underline'), run: () => editor.chain().focus().toggleUnderline().run() },
    { icon: <Strikethrough size={19} />, label: tr('toolbar.strike'), active: editor.isActive('strike'), run: () => editor.chain().focus().toggleStrike().run() },
    { icon: <Code size={19} />, label: tr('toolbar.code'), active: editor.isActive('code'), run: () => editor.chain().focus().toggleCode().run() },
    { icon: <Highlighter size={19} />, label: tr('toolbar.highlight'), active: editor.isActive('highlight'), run: () => editor.chain().focus().toggleHighlight().run() },
  ]
  const keep = { onPointerDown: (e: React.PointerEvent) => e.preventDefault(), onMouseDown: (e: React.MouseEvent) => e.preventDefault() }
  const height = panel ? panelHeight() : 0

  return (
    <>
    {panel ? (
      <div className="mobile-format-panel" role="group" aria-label={tr('mobile.format')} style={{ height }}>
        <div className="mfp-marks">
          {marks.map((m) => (
            <button key={m.label} type="button" className={m.active ? 'is-active' : ''} aria-label={m.label} aria-pressed={m.active} {...keep} onClick={m.run}>
              {m.icon}
            </button>
          ))}
        </div>
        {selected ? (
          <div className="mfp-colors">
            <ColorPalette
              current={colorsAt(editor)}
              onPick={(kind, name) => {
                const { from, to } = editor.state.selection
                applyColor(editor, from, to, kind, name)
              }}
              tr={tr}
            />
          </div>
        ) : null}
        <div className="mfp-kinds">
          {kinds.map((k) => (
            <button key={k.label} type="button" className={k.active ? 'is-active' : ''} aria-pressed={k.active} {...keep} onClick={k.run}>
              {k.icon}
              <span>{k.label}</span>
            </button>
          ))}
        </div>
      </div>
    ) : null}
    <div ref={barRef} className="mobile-edit-bar" role="toolbar" aria-label={tr('mobile.toolbar')} style={{ bottom: panel ? height : inset }}>
      {linking !== null ? (
        <form
          className="mobile-edit-link"
          // sin la validación del navegador: «example.com» es válido (linkHref)
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            applyLink()
          }}
        >
          <input
            autoFocus
            type="url"
            inputMode="url"
            value={linking}
            placeholder={tr('bubble.linkPlaceholder')}
            aria-label={tr('bubble.link')}
            onChange={(e) => setLinking(e.target.value)}
          />
          <button type="submit" aria-label={tr('mobile.linkApply')} onPointerDown={(e) => e.preventDefault()}>
            <Check size={19} />
          </button>
          <button
            type="button"
            aria-label={tr('rename.cancel')}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => {
              setLinking(null)
              editor.commands.focus()
            }}
          >
            <X size={19} />
          </button>
        </form>
      ) : (
      <>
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
      </>
      )}
    </div>
    </>
  )
}
