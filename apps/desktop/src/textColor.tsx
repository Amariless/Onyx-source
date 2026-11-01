import { Extension, Mark, type Editor } from '@tiptap/core'
import type { MarkType, Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { useState } from 'react'
import { Ban, Plus } from 'lucide-react'
import { BG_COLORS, COLOR_NAMES, colorName, parseColorStyle, TEXT_COLORS, type ColorName } from '@onyx/format'
import type { I18nKey } from '@onyx/i18n'
import { ColorWheel, hexToRgb } from './components/ColorWheel'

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

function backgroundDecorations(doc: PMNode): DecorationSet {
  const decos: Decoration[] = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    const bg = blockBackground(node)
    if (bg) decos.push(Decoration.node(pos, pos + node.nodeSize, { class: `block-bg tbg-${bg}` }))
    return false
  })
  return decos.length ? DecorationSet.create(doc, decos) : DecorationSet.empty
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
        // solo se recalcula al cambiar el texto (no al mover el cursor)
        state: {
          init: (_, state) => backgroundDecorations(state.doc),
          apply: (tr, old) => (tr.docChanged ? backgroundDecorations(tr.doc) : old),
        },
        props: {
          decorations(state) {
            return this.getState(state)
          },
        },
      }),
    ]
  },
})

export type ColorKind = 'color' | 'bg'

const isName = (v: string): v is ColorName => (COLOR_NAMES as readonly string[]).includes(v)

/**
 * Pone (o quita, con null) el color o el fondo en un rango, sin tocar la
 * otra mitad: un texto rojo al que se le pone fondo amarillo sigue rojo.
 * `choice` es un color de la paleta (`red`) o uno propio (`#3a7bd5`).
 */
export function applyColor(editor: Editor, from: number, to: number, kind: ColorKind, choice: string | null): boolean {
  const { state, view } = editor
  const type: MarkType | undefined = state.schema.marks.textColor
  if (!type || from >= to) return false
  const value = choice ? (isName(choice) ? (kind === 'color' ? TEXT_COLORS[choice] : BG_COLORS[choice]) : choice) : null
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

/** Color actual del texto en el cursor: el nombre de la paleta o el valor propio. */
export function colorsAt(editor: Editor): { color: string | null; bg: string | null } {
  const attrs = editor.getAttributes('textColor')
  const color = (attrs.color as string | null) ?? null
  const bg = (attrs.bg as string | null) ?? null
  return { color: colorName(color, 'color') ?? color, bg: colorName(bg, 'bg') ?? bg }
}

/** Fondo de un color propio: el mismo tono, translúcido (como los de la paleta). */
export function customBg(hex: string): string {
  const rgb = hexToRgb(hex)
  return rgb ? `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.25)` : hex
}

const CUSTOM_KEY = 'onyx.colors.custom'
const MAX_CUSTOM = 9

function loadCustom(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(CUSTOM_KEY) ?? '[]') as unknown
    return Array.isArray(list) ? list.filter((c): c is string => typeof c === 'string' && !!hexToRgb(c)).slice(0, MAX_CUSTOM) : []
  } catch {
    return []
  }
}

function saveCustom(list: string[]) {
  try {
    localStorage.setItem(CUSTOM_KEY, JSON.stringify(list))
  } catch {
    // sin almacenamiento: solo esta sesión
  }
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

/**
 * Paleta de Notion: color del texto y fondo (en la barra de formato y en el
 * menú del bloque), más los colores propios que se añadan con la rueda (se
 * guardan en este equipo; clic derecho quita uno).
 */
export function ColorPalette({
  current,
  onPick,
  tr,
}: {
  current?: { color: string | null; bg: string | null }
  onPick: (kind: ColorKind, value: string | null) => void
  tr: (key: I18nKey) => string
}) {
  const [custom, setCustom] = useState<string[]>(loadCustom)
  /** Color que se está eligiendo en la rueda (para el texto o el fondo) */
  const [adding, setAdding] = useState<{ kind: ColorKind; hex: string } | null>(null)
  const same = (a: string | null | undefined, b: string) => !!a && a.replace(/\s+/g, '').toLowerCase() === b.replace(/\s+/g, '').toLowerCase()
  const keep = (list: string[]) => {
    setCustom(list)
    saveCustom(list)
  }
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
      {custom.map((hex) => {
        const value = kind === 'color' ? hex : customBg(hex)
        return (
          <button
            key={hex}
            type="button"
            className={`color-swatch is-custom ${same(current?.[kind], value) ? 'is-active' : ''}`}
            style={kind === 'color' ? { color: hex } : { background: value }}
            title={`${hex} · ${tr('color.removeCustom')}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(kind, value)}
            onContextMenu={(e) => {
              e.preventDefault()
              keep(custom.filter((c) => c !== hex))
            }}
          >
            {kind === 'color' ? 'A' : ''}
          </button>
        )
      })}
      {custom.length < MAX_CUSTOM ? (
        <button
          type="button"
          className={`color-swatch is-add ${adding?.kind === kind ? 'is-active' : ''}`}
          title={tr('color.addCustom')}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setAdding(adding?.kind === kind ? null : { kind, hex: adding?.hex ?? '#3a7bd5' })}
        >
          <Plus size={13} />
        </button>
      ) : null}
    </div>
  )
  const wheel = (kind: ColorKind) =>
    adding?.kind === kind ? (
      <div className="color-custom-pick" onMouseDown={(e) => e.target instanceof HTMLInputElement || e.preventDefault()}>
        <ColorWheel value={adding.hex} onChange={(hex) => setAdding({ kind, hex })} />
        <button
          type="button"
          className="btn-primary btn-small"
          onClick={() => {
            const hex = adding.hex.toLowerCase()
            if (!custom.includes(hex)) keep([...custom, hex].slice(-MAX_CUSTOM))
            setAdding(null)
            onPick(kind, kind === 'color' ? hex : customBg(hex))
          }}
        >
          {tr('color.add')}
        </button>
      </div>
    ) : null
  return (
    <div className="color-palette">
      <div className="block-menu-label">{tr('color.text')}</div>
      {row('color')}
      {wheel('color')}
      <div className="block-menu-label">{tr('color.bg')}</div>
      {row('bg')}
      {wheel('bg')}
    </div>
  )
}
