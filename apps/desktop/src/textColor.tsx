import { Extension, Mark, type Editor } from '@tiptap/core'
import type { MarkType, Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { Ban } from 'lucide-react'
import { BG_COLORS, COLOR_NAMES, colorName, parseColorStyle, TEXT_COLORS, type ColorName } from '@onyx/format'
import type { I18nKey } from '@onyx/i18n'

/**
 * Color de texto y de fondo (`<span style>` en el archivo, ver
 * `@onyx/format/colors`). Los colores de la paleta se pintan con los del
 * tema (`.tc-red`, `.tbg-red`); cualquier otro, con su valor tal cual.
 */
export const TextColor = Mark.create({
  name: 'textColor',

  addAttributes() {
    return {
      color: { default: null, rendered: false },
      bg: { default: null, rendered: false },
      // etiqueta original del archivo (se reescribe igual si no cambia)
      source: { default: null, rendered: false },
    }
  },

  parseHTML() {
    return [
      {
        tag: 'span[data-text-color]',
        getAttrs: (el) => {
          const { color, bg } = (el as HTMLElement).dataset
          const style = parseColorStyle([color ? `color: ${color}` : '', bg ? `background-color: ${bg}` : ''].filter(Boolean).join(';'))
          return style ? { color: style.color, bg: style.bg } : false
        },
      },
    ]
  },

  renderHTML({ mark }) {
    const color = mark.attrs.color as string | null
    const bg = mark.attrs.bg as string | null
    const cn = colorName(color, 'color')
    const bn = colorName(bg, 'bg')
    const style = [color && !cn ? `color: ${color}` : '', bg && !bn ? `background-color: ${bg}` : ''].filter(Boolean).join('; ')
    const cls = [cn ? `tc-${cn}` : '', bn ? `tbg-${bn}` : ''].filter(Boolean).join(' ')
    return [
      'span',
      {
        'data-text-color': '',
        ...(color ? { 'data-color': color } : {}),
        ...(bg ? { 'data-bg': bg } : {}),
        ...(cls ? { class: cls } : {}),
        ...(style ? { style } : {}),
      },
      0,
    ]
  },
})

/** Fondo de la paleta común a todo el texto de un bloque (o null). */
function blockBackground(node: PMNode): ColorName | null {
  if (!node.isTextblock || node.childCount === 0) return null
  let name: ColorName | null | undefined
  node.forEach((child) => {
    const bg = colorName(child.marks.find((m) => m.type.name === 'textColor')?.attrs.bg as string | null, 'bg')
    name = name === undefined || name === bg ? bg : null
  })
  return name ?? null
}

/**
 * Un bloque con todo su texto del mismo fondo se pinta entero (como el
 * «color de fondo» de bloque de Notion); en el archivo sigue siendo el
 * `<span>` del texto.
 */
export const BlockBackground = Extension.create({
  name: 'blockBackground',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('onyxBlockBackground'),
        props: {
          decorations(state) {
            const decos: Decoration[] = []
            state.doc.descendants((node, pos) => {
              if (!node.isTextblock) return true
              const bg = blockBackground(node)
              if (bg) decos.push(Decoration.node(pos, pos + node.nodeSize, { class: `block-bg tbg-${bg}` }))
              return false
            })
            return decos.length ? DecorationSet.create(state.doc, decos) : null
          },
        },
      }),
    ]
  },
})

export type ColorKind = 'color' | 'bg'

/**
 * Pone (o quita, con null) el color o el fondo en un rango, sin tocar la
 * otra mitad: un texto rojo al que se le pone fondo amarillo sigue rojo.
 */
export function applyColor(editor: Editor, from: number, to: number, kind: ColorKind, name: ColorName | null): boolean {
  const { state, view } = editor
  const type: MarkType | undefined = state.schema.marks.textColor
  if (!type || from >= to) return false
  const value = name ? (kind === 'color' ? TEXT_COLORS[name] : BG_COLORS[name]) : null
  const tr = state.tr
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isInline) return true
    const start = Math.max(from, pos)
    const end = Math.min(to, pos + node.nodeSize)
    const current = node.marks.find((m) => m.type === type)
    const attrs = {
      color: (current?.attrs.color as string | null) ?? null,
      bg: (current?.attrs.bg as string | null) ?? null,
      source: null,
      [kind]: value,
    }
    tr.removeMark(start, end, type)
    if (attrs.color || attrs.bg) tr.addMark(start, end, type.create(attrs))
    return false
  })
  if (!tr.docChanged) return false
  view.dispatch(tr)
  return true
}

/** Color actual (de la paleta) del texto en `pos`. */
export function colorsAt(editor: Editor): { color: ColorName | null; bg: ColorName | null } {
  const attrs = editor.getAttributes('textColor')
  return { color: colorName(attrs.color as string | null, 'color'), bg: colorName(attrs.bg as string | null, 'bg') }
}

const LABELS: Record<ColorName, I18nKey> = {
  gray: 'color.gray',
  brown: 'color.brown',
  orange: 'color.orange',
  yellow: 'color.yellow',
  green: 'color.green',
  blue: 'color.blue',
  purple: 'color.purple',
  pink: 'color.pink',
  red: 'color.red',
}

/** Paleta de Notion: color del texto y fondo (en la barra de formato y en el menú del bloque). */
export function ColorPalette({
  current,
  onPick,
  tr,
}: {
  current?: { color: ColorName | null; bg: ColorName | null }
  onPick: (kind: ColorKind, name: ColorName | null) => void
  tr: (key: I18nKey) => string
}) {
  const row = (kind: ColorKind) => (
    <div className="color-row" role="group" aria-label={tr(kind === 'color' ? 'color.text' : 'color.bg')}>
      <button
        type="button"
        className={`color-swatch is-default ${current && !current[kind] ? 'is-active' : ''}`}
        title={tr('color.default')}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => onPick(kind, null)}
      >
        {kind === 'color' ? 'A' : <Ban size={13} />}
      </button>
      {COLOR_NAMES.map((name) => (
        <button
          key={name}
          type="button"
          className={`color-swatch ${kind === 'color' ? `tc-${name}` : `tbg-${name}`} ${current?.[kind] === name ? 'is-active' : ''}`}
          title={tr(LABELS[name])}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(kind, name)}
        >
          {kind === 'color' ? 'A' : ''}
        </button>
      ))}
    </div>
  )
  return (
    <div className="color-palette">
      <div className="block-menu-label">{tr('color.text')}</div>
      {row('color')}
      <div className="block-menu-label">{tr('color.bg')}</div>
      {row('bg')}
    </div>
  )
}
