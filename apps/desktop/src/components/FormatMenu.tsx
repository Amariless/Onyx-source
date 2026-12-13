import { useMemo, useState, type ReactNode } from 'react'
import { Baseline, ChevronDown, Code, Highlighter, Link, Sparkles } from 'lucide-react'
import type { Editor } from '@tiptap/core'
import type { EditorState } from '@tiptap/pm/state'
import { blockAt, BlockSelection, turnIntoBlocks, type BlockRef, type TurnInto } from '../blocks'
import { TURN_INTO } from './BlockHandle'
import { BubbleMenu } from '@tiptap/react/menus'
import type { I18nKey } from '@onyx/i18n'
import { useAiEnabled } from '../ai'
import { editorActions } from '../editorActions'
import { linkHref } from '../linkHref'
import { applyColor, ColorPalette, colorsAt } from '../textColor'
import { isMobile } from '../platform'

/** Solo con texto seleccionado (no imágenes ni chips sueltos), fuera del código. */
const shouldShow = ({ editor: ed, state, from, to }: { editor: Editor; state: Editor['state']; from: number; to: number }) => {
  // en el móvil lo hace la barra de edición (ver MobileEditBar): este menú
  // taparía el de copiar y pegar de Android
  if (from === to || !ed.isEditable || isMobile()) return false
  // bloques enteros elegidos (⋮⋮, recuadro): tienen su propio menú
  if (state.selection instanceof BlockSelection) return false
  if (ed.isActive('codeBlock')) return false
  return state.doc.textBetween(from, to).trim().length > 0
}

/** Tipo del bloque donde está la selección (para «Convertir en»). */
function kindAt(state: EditorState): TurnInto {
  const $from = state.selection.$from
  for (let d = $from.depth; d >= 1; d--) {
    const node = $from.node(d)
    const name = node.type.name
    if (name === 'heading') return (['h1', 'h2', 'h3'] as const)[Math.min(3, Number(node.attrs.level)) - 1] ?? 'h3'
    if (name === 'codeBlock') return 'code'
    if (name === 'taskItem') return 'tasks'
    if (name === 'bulletList') return 'bullet'
    if (name === 'orderedList') return 'ordered'
    if (name === 'blockquote') return 'quote'
    if (name === 'callout') return String(node.attrs.variant).toLowerCase() === 'toggle' ? 'toggle' : 'callout'
  }
  return 'paragraph'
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
  const [turning, setTurning] = useState(false)
  /** Hacia dónde abren los desplegables y cuánto pueden medir */
  const [pop, setPop] = useState<{ up: boolean; max: number }>({ up: true, max: 320 })
  /**
   * Los desplegables se abren hacia el lado contrario al texto elegido (antes
   * bajaban sobre él y no se veía cómo quedaba el color o el formato). Si de
   * ese lado no caben, se encogen con desplazamiento; solo con muy poco
   * sitio se abren hacia el texto.
   */
  const aim = (button: HTMLElement) => {
    const menu = button.closest('.format-menu')?.getBoundingClientRect()
    if (!menu) return
    const sel = editor.view.coordsAtPos(editor.state.selection.from)
    const above = menu.bottom <= sel.top + 4
    const room = above ? menu.top - 12 : window.innerHeight - menu.bottom - 12
    const other = above ? window.innerHeight - menu.bottom - 12 : menu.top - 12
    const away = room >= 160 || room >= other
    setPop({ up: away === above, max: Math.max(120, Math.min(360, away ? room : other)) })
  }
  const aiOn = useAiEnabled()
  // opciones estables: si cambian en cada render, el menú se reinstala sin parar
  const options = useMemo(
    () => ({
      placement: 'top' as const,
      offset: 8,
      onHide: () => {
        setPalette(false)
        setTurning(false)
      },
    }),
    [],
  )
  const kind = kindAt(editor.state)
  const kindInfo = TURN_INTO.find((t) => t.kind === kind) ?? TURN_INTO[0]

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
    const href = linkHref(linking ?? '')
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
          {/* «Convertir en» del bloque (como el / de Notion): texto, títulos, listas, código… */}
          <span className="format-color">
            <button
              type="button"
              className={`format-btn format-turn-btn ${turning ? 'is-active' : ''}`}
              title={tr('block.turnInto')}
              aria-expanded={turning}
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                aim(e.currentTarget)
                setPalette(false)
                setTurning((t) => !t)
              }}
            >
              <kindInfo.icon size={15} />
              <span className="format-turn-label">{tr(kindInfo.label)}</span>
              <ChevronDown size={12} />
            </button>
            {turning ? (
              <span className={`format-turn-pop ${pop.up ? 'is-up' : ''}`} role="menu" style={{ maxHeight: pop.max }}>
                <span className="block-menu-label">{tr('block.turnInto')}</span>
                {TURN_INTO.map((t) => (
                  <button
                    key={t.kind}
                    type="button"
                    role="menuitem"
                    className={t.kind === kind ? 'is-active' : ''}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setTurning(false)
                      // del primer al último bloque que toca la selección
                      const { from, to } = editor.state.selection
                      const blocks = [blockAt(editor.state, from), blockAt(editor.state, to)].filter((b): b is BlockRef => !!b)
                      turnIntoBlocks(editor, blocks, t.kind)
                    }}
                  >
                    <t.icon size={15} />
                    {tr(t.label)}
                  </button>
                ))}
              </span>
            ) : null}
          </span>
          <span className="format-sep" />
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
              onClick={(e) => {
                aim(e.currentTarget)
                setTurning(false)
                setPalette((p) => !p)
              }}
            >
              <Baseline size={15} />
              <ChevronDown size={12} />
            </button>
            {palette ? (
              <span className={`format-color-pop ${pop.up ? 'is-up' : ''}`} style={{ maxHeight: pop.max }}>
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
