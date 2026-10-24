import { useMemo, useState, type ReactNode } from 'react'
import { Baseline, ChevronDown, Code, Highlighter, Link, Sparkles } from 'lucide-react'
import type { Editor } from '@tiptap/core'
import { BubbleMenu } from '@tiptap/react/menus'
import type { I18nKey } from '@onyx/i18n'
import { useAiEnabled } from '../ai'
import { editorActions } from '../editorActions'
import { applyColor, ColorPalette, colorsAt } from '../textColor'

/** Solo con texto seleccionado (no imágenes ni chips sueltos), fuera del código. */
const shouldShow = ({ editor: ed, state, from, to }: { editor: Editor; state: Editor['state']; from: number; to: number }) => {
  if (from === to || !ed.isEditable) return false
  if (ed.isActive('codeBlock')) return false
  return state.doc.textBetween(from, to).trim().length > 0
}

interface Props {
  editor: Editor
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/**
 * Menú flotante al seleccionar texto (como Notion): formato inline, color,
 * enlace web y "enlazar a nota" (convierte la selección en `[[wikilink]]`).
 */
export function FormatMenu({ editor, tr }: Props) {
  const [linking, setLinking] = useState<string | null>(null)
  const [palette, setPalette] = useState(false)
  const aiOn = useAiEnabled()
  // opciones estables: si cambian en cada render, el menú se reinstala sin parar
  const options = useMemo(() => ({ placement: 'top' as const, offset: 8, onHide: () => setPalette(false) }), [])

  const mark = (name: string, label: I18nKey, glyph: ReactNode, toggle: () => void, className = '') => (
    <button
      type="button"
      className={`format-btn ${className} ${editor.isActive(name) ? 'is-active' : ''}`}
      title={tr(label)}
      onMouseDown={(e) => e.preventDefault()}
      onClick={toggle}
    >
      {glyph}
    </button>
  )

  const applyLink = () => {
    const href = (linking ?? '').trim()
    const chain = editor.chain().focus().extendMarkRange('link')
    if (href) chain.setLink({ href }).run()
    else chain.unsetLink().run()
    setLinking(null)
  }

  const toWikilink = () => {
    const { from, to } = editor.state.selection
    const text = editor.state.doc.textBetween(from, to, ' ').trim()
    if (!text) return
    editor
      .chain()
      .focus()
      .insertContentAt({ from, to }, { type: 'wikilink', attrs: { target: text, alias: null } })
      .run()
  }

  return (
    <BubbleMenu
      editor={editor}
      className="format-menu"
      shouldShow={shouldShow}
      options={options}
    >
      {linking !== null ? (
        <input
          autoFocus
          className="format-link-input"
          placeholder={tr('bubble.linkPlaceholder')}
          value={linking}
          onChange={(e) => setLinking(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              applyLink()
            }
            if (e.key === 'Escape') {
              setLinking(null)
              editor.commands.focus()
            }
          }}
          onBlur={() => setLinking(null)}
        />
      ) : (
        <>
          {mark('bold', 'toolbar.bold', 'B', () => editor.chain().focus().toggleBold().run(), 'is-bold')}
          {mark('italic', 'toolbar.italic', 'I', () => editor.chain().focus().toggleItalic().run(), 'is-italic')}
          {mark('underline', 'toolbar.underline', 'U', () => editor.chain().focus().toggleUnderline().run(), 'is-underline')}
          {mark('strike', 'toolbar.strike', 'S', () => editor.chain().focus().toggleStrike().run(), 'is-strike')}
          {mark('code', 'toolbar.code', <Code size={15} />, () => editor.chain().focus().toggleCode().run())}
          {mark('highlight', 'toolbar.highlight', <Highlighter size={15} />, () => editor.chain().focus().toggleHighlight().run(), 'is-highlight')}
          <span className="format-color">
            <button
              type="button"
              className={`format-btn format-color-btn ${palette ? 'is-active' : ''}`}
              title={tr('color.title')}
              aria-expanded={palette}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setPalette((p) => !p)}
            >
              <Baseline size={15} />
              <ChevronDown size={12} />
            </button>
            {palette ? (
              <span className="format-color-pop">
                <ColorPalette
                  current={colorsAt(editor)}
                  onPick={(kind, name) => {
                    const { from, to } = editor.state.selection
                    applyColor(editor, from, to, kind, name)
                  }}
                  tr={tr}
                />
              </span>
            ) : null}
          </span>
          <span className="format-sep" />
          {mark('link', 'bubble.link', <Link size={15} />, () =>
            setLinking((editor.getAttributes('link').href as string | undefined) ?? ''),
          )}
          <button
            type="button"
            className="format-btn"
            title={tr('bubble.wikilink')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={toWikilink}
          >
            [[ ]]
          </button>
          {aiOn ? (
            <>
              <span className="format-sep" />
              <button
                type="button"
                className="format-btn"
                title={tr('ai.title')}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editorActions.openAi()}
              >
                <Sparkles size={15} />
              </button>
            </>
          ) : null}
        </>
      )}
    </BubbleMenu>
  )
}
