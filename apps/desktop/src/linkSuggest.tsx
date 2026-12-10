import { forwardRef, useEffect, useImperativeHandle, useState } from 'react'
import { CalendarDays, FileText, Film, Image as ImageIcon, Music, Paperclip, Plus } from 'lucide-react'
import { Extension, type Editor, type Range } from '@tiptap/core'
import { PluginKey } from '@tiptap/pm/state'
import { ReactRenderer } from '@tiptap/react'
import Suggestion, { type SuggestionOptions, type SuggestionProps } from '@tiptap/suggestion'
import { computePosition, flip, offset, shift, size } from '@floating-ui/dom'
import { usableArea } from './platform'
import { baseName, fileKind, noteName } from '@onyx/format'
import { fuzzyFilter } from './fuzzy'
import { dateHits } from './mentionDates'

/**
 * Autocompletado de `[[`: lista las notas del vault (búsqueda difusa) y, tras
 * `![[`, también los adjuntos. Si no existe, ofrece "Crear «…»" (el enlace
 * queda apuntando a una nota nueva, como en Obsidian).
 */

export { linkSource } from './editorBridge'
import { linkSource } from './editorBridge'

interface Item {
  kind: 'note' | 'file' | 'create' | 'date'
  /** Para `date`: el día */
  date?: Date
  /** Lo que se escribe dentro de [[…]] */
  target: string
  label: string
  detail: string
}

function itemsFor(query: string, embed: boolean): Item[] {
  const q = query.trim()
  const notes = linkSource.files.filter((f) => f.toLowerCase().endsWith('.md') && f !== linkSource.notePath)
  const assets = embed ? linkSource.files.filter((f) => !f.toLowerCase().endsWith('.md')) : []
  const pool = [...notes, ...assets]
  const hits = fuzzyFilter(q, pool, (f) => (f.endsWith('.md') ? noteName(f) : baseName(f)), 30)
  const items: Item[] = hits.map(({ item }) => {
    const isNote = item.toLowerCase().endsWith('.md')
    const name = isNote ? noteName(item) : baseName(item)
    // nombre corto si es único en el vault; si no, la ruta (como Obsidian)
    const dupes = pool.filter((f) => (f.endsWith('.md') ? noteName(f) : baseName(f)).toLowerCase() === name.toLowerCase())
    const target = dupes.length > 1 ? item.replace(/\.md$/i, '') : name
    const dir = item.includes('/') ? item.slice(0, item.lastIndexOf('/')) : ''
    return { kind: isNote ? 'note' : 'file', target, label: name, detail: dir }
  })
  if (q && !items.some((i) => i.label.toLowerCase() === q.toLowerCase())) {
    items.push({ kind: 'create', target: q, label: linkSource.createLabel(q), detail: '' })
  }
  return items
}

/** `@`: primero las fechas que encajan, luego las páginas (y crear una). */
function mentionItems(query: string): Item[] {
  const dates: Item[] = dateHits(query, linkSource.lang).map((h) => {
    const text = linkSource.dateText(h.date)
    return { kind: 'date', date: h.date, target: text, label: h.label || text, detail: h.label ? text : '' }
  })
  // una mención no adjunta archivos, y no se ofrece crear con una consulta vacía
  return [...dates, ...itemsFor(query, false).slice(0, dates.length ? 6 : 8)]
}

interface ListHandle {
  onKeyDown: (event: KeyboardEvent) => boolean
}

const SuggestList = forwardRef<ListHandle, SuggestionProps<Item>>(function SuggestList(props, ref) {
  const [selected, setSelected] = useState(0)
  useEffect(() => setSelected(0), [props.items])

  const pick = (i: number) => {
    const item = props.items[i]
    if (item) props.command(item)
  }

  useImperativeHandle(ref, () => ({
    onKeyDown: (event) => {
      const n = props.items.length
      if (event.key === 'ArrowDown') {
        setSelected((s) => (n ? (s + 1) % n : 0))
        return true
      }
      if (event.key === 'ArrowUp') {
        setSelected((s) => (n ? (s - 1 + n) % n : 0))
        return true
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        if (!n) return false
        pick(selected)
        return true
      }
      return false
    },
  }))

  if (props.items.length === 0) {
    return <div className="suggest-menu suggest-empty">{linkSource.emptyLabel}</div>
  }
  return (
    <div className="suggest-menu" role="listbox">
      {props.items.map((item, i) => (
        <button
          key={`${item.kind}:${item.target}`}
          type="button"
          role="option"
          aria-selected={i === selected}
          className={`suggest-item ${i === selected ? 'is-active' : ''} suggest-${item.kind}`}
          onMouseEnter={() => setSelected(i)}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => pick(i)}
        >
          <span className="suggest-icon">
            {item.kind === 'note' ? (
              <FileText size={15} />
            ) : item.kind === 'create' ? (
              <Plus size={15} />
            ) : item.kind === 'date' ? (
              <CalendarDays size={15} />
            ) : (
              <FileIcon path={item.target} />
            )}
          </span>
          <span className="suggest-label">{item.label}</span>
          {item.detail ? <span className="suggest-detail">{item.detail}</span> : null}
        </button>
      ))}
    </div>
  )
})

/** Icono según el tipo de archivo (imagen, audio, vídeo, PDF u otro). */
export function FileIcon({ path, size = 15 }: { path: string; size?: number }) {
  switch (fileKind(path)) {
    case 'image':
      return <ImageIcon size={size} />
    case 'audio':
      return <Music size={size} />
    case 'video':
      return <Film size={size} />
    case 'pdf':
      return <FileText size={size} />
    default:
      return <Paperclip size={size} />
  }
}

function isEmbed(editor: Editor, range: Range): boolean {
  return range.from > 1 && editor.state.doc.textBetween(range.from - 1, range.from) === '!'
}

/** Menú flotante de una sugerencia (`[[`, `@`) junto al cursor. */
function suggestRender(List: typeof SuggestList): SuggestionOptions<Item>['render'] {
  return () => {
    let renderer: ReactRenderer<ListHandle, SuggestionProps<Item>> | null = null
    const place = (props: SuggestionProps<Item>) => {
      const rect = props.clientRect?.()
      const el = renderer?.element as HTMLElement | undefined
      if (!rect || !el) return
      const virtual = { getBoundingClientRect: () => rect }
      // sin quedar bajo el teclado ni la barra de edición del móvil
      const area = usableArea(props.editor.view.dom)
      const padding = { top: area.top, bottom: window.innerHeight - area.bottom, left: 8, right: 8 }
      void computePosition(virtual, el, {
        placement: 'bottom-start',
        middleware: [
          offset(6),
          flip({ padding }),
          shift({ padding: 8 }),
          size({
            padding,
            apply: ({ availableHeight }) => {
              el.style.maxHeight = `${Math.max(120, Math.min(300, availableHeight))}px`
            },
          }),
        ],
      }).then(({ x, y }) => {
        el.style.left = `${x}px`
        el.style.top = `${y}px`
      })
    }
    return {
      onStart: (props) => {
        renderer = new ReactRenderer(List, { props, editor: props.editor })
        const el = renderer.element as HTMLElement
        el.style.position = 'fixed'
        el.style.zIndex = '150'
        document.body.appendChild(el)
        place(props)
      },
      onUpdate: (props) => {
        renderer?.updateProps(props)
        place(props)
      },
      onKeyDown: ({ event }) => {
        if (event.key === 'Escape') {
          renderer?.destroy()
          renderer?.element.remove()
          renderer = null
          return true
        }
        return renderer?.ref?.onKeyDown(event) ?? false
      },
      onExit: () => {
        renderer?.destroy()
        renderer?.element.remove()
        renderer = null
      },
    }
  }
}

export const LinkSuggest = Extension.create({
  name: 'linkSuggest',

  addProseMirrorPlugins() {
    return [
      Suggestion<Item>({
        editor: this.editor,
        pluginKey: new PluginKey('linkSuggest'),
        char: '[[',
        allowSpaces: true,
        allowedPrefixes: null,
        items: ({ query, editor }) => {
          const { from } = editor.state.selection
          const start = from - query.length - 2
          const embed = start > 1 && editor.state.doc.textBetween(start - 1, start) === '!'
          return itemsFor(query, embed)
        },
        command: ({ editor, range, props }) => {
          const embed = isEmbed(editor, range)
          // también se consume el "]]" si el usuario ya lo había escrito
          const after = editor.state.doc.textBetween(range.to, Math.min(range.to + 2, editor.state.doc.content.size))
          const to = after === ']]' ? range.to + 2 : range.to
          editor
            .chain()
            .focus()
            .insertContentAt(
              { from: embed ? range.from - 1 : range.from, to },
              [
                { type: embed ? 'wikiEmbed' : 'wikilink', attrs: { target: props.target, alias: null } },
                { type: 'text', text: ' ' },
              ],
            )
            .run()
        },
        render: suggestRender(SuggestList),
      }),
    ]
  },
})

/** Sin coincidencias, el menú de `@` no se muestra (se sigue escribiendo normal). */
const MentionList = forwardRef<ListHandle, SuggestionProps<Item>>(function MentionList(props, ref) {
  return props.items.length ? <SuggestList {...props} ref={ref} /> : null
})

/**
 * Menciones con `@` (como en Notion): una página (queda como `[[enlace]]`) o
 * una fecha: con el diario activado, enlace a la nota de ese día; si no, la
 * fecha escrita.
 */
export const MentionSuggest = Extension.create({
  name: 'mentionSuggest',

  addProseMirrorPlugins() {
    return [
      Suggestion<Item>({
        editor: this.editor,
        pluginKey: new PluginKey('mentionSuggest'),
        char: '@',
        allowSpaces: true,
        items: ({ query }) => (query.length > 40 || /\s{2}/.test(query) ? [] : mentionItems(query)),
        command: ({ editor, range, props }) => {
          let node: Record<string, unknown>
          if (props.kind === 'date' && props.date) {
            const target = linkSource.dailyTarget(props.date)
            const alias = target && target.split('/').pop() !== props.target ? props.target : null
            node = target ? { type: 'wikilink', attrs: { target, alias } } : { type: 'text', text: props.target }
          } else {
            node = { type: 'wikilink', attrs: { target: props.target, alias: null } }
          }
          editor
            .chain()
            .focus()
            .insertContentAt(range, [node, { type: 'text', text: ' ' }])
            .run()
        },
        render: suggestRender(MentionList as unknown as typeof SuggestList),
      }),
    ]
  },
})
