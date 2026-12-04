import { Extension } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import {
  DATE_SIGNS,
  PRIORITY_SIGNS,
  TASK_META,
  daysBetween,
  hasTasksMeta,
  isoDate,
  nextOccurrence,
  parseIsoDate,
  parseTaskMeta,
  rewriteTaskDates,
} from '@onyx/format'

/**
 * Tareas con el formato del plugin Tasks dentro del editor:
 * - los metadatos (`📅 2026-10-30`, `⏫`, `🔁 every week`) se pintan como
 *   etiquetas de color (vencida, hoy, pronto) sin cambiar el texto;
 * - al marcar una tarea que usa el formato se añade `✅ hoy` y, si es
 *   recurrente, se crea la siguiente encima; al desmarcar se quita el `✅`.
 */

const key = new PluginKey('onyxTasks')

function dueState(date: string, today: Date): string {
  const d = parseIsoDate(date)
  if (!d) return ''
  const diff = daysBetween(today, d)
  if (diff < 0) return 'is-overdue'
  if (diff === 0) return 'is-today'
  if (diff <= 7) return 'is-soon'
  return ''
}

/** «hoy», «mañana», «hace 3 días»… y, más lejos, «30 oct». */
function dateLabel(date: string, today: Date): string {
  const d = parseIsoDate(date)
  if (!d) return date
  const lang = document.documentElement.lang || undefined
  const diff = daysBetween(today, d)
  if (Math.abs(diff) <= 7) return new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }).format(diff, 'day')
  return d.toLocaleDateString(lang, { day: 'numeric', month: 'short', ...(d.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) })
}

/** La tarea donde está el cursor enseña su fecha tal cual, para poder editarla. */
function editing(state: EditorState): Decoration[] {
  const { $head } = state.selection
  for (let d = $head.depth; d > 1; d--) {
    if ($head.node(d).isTextblock && $head.node(d - 1).type.name === 'taskItem')
      return [Decoration.node($head.before(d), $head.after(d), { class: 'task-editing' })]
  }
  return []
}

function decorate(doc: PMNode): DecorationSet {
  const today = new Date()
  const decos: Decoration[] = []
  doc.descendants((node, pos) => {
    if (node.type.name !== 'taskItem') return true
    const para = node.firstChild
    if (!para?.isTextblock) return true
    const checked = !!node.attrs.checked
    para.forEach((child, offset) => {
      if (!child.isText || !child.text) return
      const start = pos + 2 + offset
      for (const m of child.text.matchAll(TASK_META)) {
        const from = start + (m.index ?? 0)
        const to = from + m[0].length
        let cls = 'task-chip'
        let icon = ''
        if (m[1]) {
          const field = DATE_SIGNS[m[1]]
          cls += ` task-date is-${field}`
          icon = field
          if (!checked && (field === 'due' || field === 'scheduled')) cls += ` ${dueState(m[2], today)}`
        } else if (m[3]) {
          cls += ' task-recur'
          icon = 'recur'
        } else if (m[5]) {
          icon = PRIORITY_SIGNS[m[5]]
          cls += ` task-priority is-${icon}`
        }
        decos.push(Decoration.inline(from, to, { class: cls.trim() }))
        // el símbolo (emoji de Tasks) se ve como icono; el texto del archivo no cambia
        const sign = /^\p{Extended_Pictographic}\uFE0F?/u.exec(m[0])?.[0].length ?? 0
        if (!sign || !icon) continue
        decos.push(Decoration.inline(from, from + sign, { class: `task-sign ico-${icon}` }))
        if (from + sign === to) continue
        // el icono va en el trozo del texto: así la etiqueta no se parte entre dos líneas
        decos.push(Decoration.inline(from + sign, to, { class: `task-body ico-${icon}` }))
        if (m[1]) decos.push(Decoration.inline(from + sign, to, { class: 'task-when', 'data-label': dateLabel(m[2], today), title: m[2] }))
      }
    })
    return true
  })
  return DecorationSet.create(doc, decos)
}

/** Reescribe las fechas de los nodos de texto del primer párrafo de una tarea. */
function rewriteParagraph(tr: Transaction, paraPos: number, para: PMNode, dates: Parameters<typeof rewriteTaskDates>[1]) {
  const edits: { from: number; to: number; node: PMNode | null }[] = []
  para.forEach((child, offset) => {
    if (!child.isText || !child.text) return
    const next = rewriteTaskDates(child.text, dates)
    if (next === child.text) return
    const from = paraPos + 1 + offset
    edits.push({ from, to: from + child.nodeSize, node: next ? child.type.schema.text(next, child.marks) : null })
  })
  for (const e of edits.reverse()) {
    if (e.node) tr.replaceWith(e.from, e.to, e.node)
    else tr.delete(e.from, e.to)
  }
}

/** Aplica la lógica de Tasks tras marcar/desmarcar la tarea en `itemPos`. */
export function afterTaskToggle(state: EditorState, itemPos: number, today = isoDate(new Date())): Transaction | null {
  const item = state.doc.nodeAt(itemPos)
  const para = item?.firstChild
  if (!item || item.type.name !== 'taskItem' || !para?.isTextblock) return null
  const text = para.textContent
  if (!hasTasksMeta(text)) return null
  const tr = state.tr
  const paraPos = itemPos + 1
  if (!item.attrs.checked) {
    rewriteParagraph(tr, paraPos, para, { done: null })
    return tr.docChanged ? tr : null
  }
  // completar: quita un ✅ viejo y añade el de hoy al final del párrafo
  rewriteParagraph(tr, paraPos, para, { done: null })
  const paraNow = tr.doc.nodeAt(paraPos)!
  const end = paraPos + paraNow.nodeSize - 1
  const trailing = /\s$/.test(paraNow.textContent)
  tr.insertText(`${trailing ? '' : ' '}✅ ${today}`, end)

  const next = nextOccurrence(text, today)
  if (next !== null) {
    // la siguiente repetición va encima, con las fechas nuevas y sin ✅/❌
    const meta = parseTaskMeta(next)
    const copy = buildCopy(item, para, {
      due: meta.dates.due,
      scheduled: meta.dates.scheduled,
      start: meta.dates.start,
      created: meta.dates.created,
      done: null,
      cancelled: null,
    })
    tr.insert(itemPos, copy)
  }
  return tr
}

/** Copia sin marcar de la tarea (solo su línea, sin subtareas) con las fechas cambiadas. */
function buildCopy(item: PMNode, para: PMNode, dates: Parameters<typeof rewriteTaskDates>[1]): PMNode {
  const children: PMNode[] = []
  para.forEach((child) => {
    if (child.isText && child.text) {
      const text = rewriteTaskDates(child.text, dates)
      if (text) children.push(child.type.schema.text(text, child.marks))
    } else {
      children.push(child)
    }
  })
  return item.type.create({ ...item.attrs, checked: false }, para.type.create(para.attrs, children))
}

function itemPosFromDom(view: EditorView, target: HTMLElement): number | null {
  const li = target.closest('ul[data-type="taskList"] > li')
  if (!li) return null
  const inside = view.posAtDOM(li, 0)
  const $pos = view.state.doc.resolve(Math.min(inside, view.state.doc.content.size))
  for (let d = $pos.depth; d >= 0; d--) {
    if ($pos.node(d).type.name === 'taskItem') return $pos.before(d)
  }
  const after = view.state.doc.nodeAt(inside)
  return after?.type.name === 'taskItem' ? inside : null
}

export const TasksFormat = Extension.create({
  name: 'onyxTasks',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key,
        state: {
          init: (_, state) => decorate(state.doc),
          apply: (tr, old) => (tr.docChanged ? decorate(tr.doc) : old),
        },
        props: {
          decorations: (state) => (key.getState(state) as DecorationSet).add(state.doc, editing(state)),
          handleDOMEvents: {
            // la casilla de TipTap ya cambió el estado cuando el evento llega aquí
            change: (view, event) => {
              const target = event.target as HTMLElement
              if (!(target instanceof HTMLInputElement) || target.type !== 'checkbox') return false
              const pos = itemPosFromDom(view, target)
              if (pos === null) return false
              const tr = afterTaskToggle(view.state, pos)
              if (tr) view.dispatch(tr)
              return false
            },
          },
        },
      }),
    ]
  },
})
