import { Extension } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { commentStyle, indentUnit } from './codeLanguages'

/**
 * Escribir código dentro de una caja como en un editor de código: Intro
 * mantiene la sangría (y la aumenta tras `{`, `(`, `[` o `:` en Python), Tab
 * y Mayús+Tab sangran las líneas, los paréntesis y comillas se cierran solos
 * y Ctrl+/ comenta o descomenta las líneas con la sintaxis del lenguaje.
 */

interface Code {
  /** Posición del primer carácter de la caja */
  start: number
  from: number
  to: number
  text: string
  lang: string | null
}

function codeAt(state: EditorState): Code | null {
  const { $from, $to } = state.selection
  if ($from.parent.type.name !== 'codeBlock' || !$from.sameParent($to)) return null
  return {
    start: $from.start(),
    from: $from.parentOffset,
    to: $to.parentOffset,
    text: $from.parent.textContent,
    lang: ($from.parent.attrs.language as string | null) ?? null,
  }
}

const lineStart = (text: string, at: number) => text.lastIndexOf('\n', at - 1) + 1

/** Inicios de las líneas que toca el rango [from, to]. */
function lineStarts(text: string, from: number, to: number): number[] {
  const out = [lineStart(text, from)]
  for (let i = text.indexOf('\n', from); i !== -1 && i < to; i = text.indexOf('\n', i + 1)) out.push(i + 1)
  return out
}

const PAIRS: Record<string, string> = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'", '`': '`' }
const CLOSERS = new Set([')', ']', '}', '"', "'", '`'])
const COLON_BLOCKS = new Set(['python', 'py', 'yaml', 'yml'])

function dispatchCode(view: EditorView, tr: Transaction, code: Code, from: number, to = from) {
  tr.setSelection(TextSelection.create(tr.doc, code.start + from, code.start + to))
  view.dispatch(tr.scrollIntoView())
}

function enter(view: EditorView): boolean {
  const code = codeAt(view.state)
  if (!code) return false
  const { text, from, to, lang } = code
  const before = text.slice(lineStart(text, from), from)
  // tres Intro seguidos al final: se sale de la caja (lo hace la extensión base)
  if (from === to && from === text.length && before === '' && text.endsWith('\n')) return false
  const indent = /^[ \t]*/.exec(before)![0]
  const unit = indentUnit(lang, text)
  const last = before.trimEnd().slice(-1)
  const opens = '{[('.includes(last) && last !== '' ? true : last === ':' && COLON_BLOCKS.has((lang ?? '').toLowerCase())
  let insert = `\n${indent}${opens ? unit : ''}`
  const caret = insert.length
  // entre `{` y `}`: el cierre baja a su propia línea
  if (opens && PAIRS[last] && text[to] === PAIRS[last]) insert += `\n${indent}`
  const tr = view.state.tr.insertText(insert, code.start + from, code.start + to)
  dispatchCode(view, tr, code, from + caret)
  return true
}

function indent(view: EditorView, out: boolean): boolean {
  const code = codeAt(view.state)
  if (!code) return false
  const { text, from, to, lang } = code
  const unit = indentUnit(lang, text)
  const tr = view.state.tr
  if (!out && from === to) {
    tr.insertText(unit, code.start + from)
    dispatchCode(view, tr, code, from + unit.length)
    return true
  }
  let shiftFrom = 0
  let shiftTo = 0
  // de la última línea a la primera: las posiciones de arriba no cambian
  const starts = lineStarts(text, from, to)
  for (const s of [...starts].reverse()) {
    if (out) {
      const lead = /^[ \t]*/.exec(text.slice(s))![0]
      const cut = lead.startsWith('\t') ? 1 : Math.min(lead.length, unit === '\t' ? 4 : unit.length)
      if (!cut) continue
      tr.delete(code.start + s, code.start + s + cut)
      if (s <= from) shiftFrom -= Math.min(cut, from - s)
      shiftTo -= Math.min(cut, Math.max(0, to - s))
    } else {
      tr.insertText(unit, code.start + s)
      if (s <= from) shiftFrom += unit.length
      shiftTo += unit.length
    }
  }
  dispatchCode(view, tr, code, Math.max(lineStart(text, from), from + shiftFrom), to + shiftTo)
  return true
}

/** Texto del aviso al vaciar una caja (lo pone la nota abierta, en su idioma). */
export const codeEditingLabels = { deleteHint: 'Pulsa Retroceso otra vez para borrar la caja' }

const armKey = new PluginKey<number | null>('onyxCodeDeleteArm')

/**
 * En una caja vacía, el primer Retroceso solo avisa (la caja se marca) y el
 * segundo, seguido, la borra: vaciarla del todo no la elimina sin querer.
 */
function backspaceEmpty(view: EditorView, code: Code): boolean {
  const pos = code.start - 1
  const armed = armKey.getState(view.state)
  if (armed === pos) {
    const node = view.state.doc.nodeAt(pos)
    if (!node) return false
    const para = view.state.schema.nodes.paragraph.create()
    const tr = view.state.tr.replaceWith(pos, pos + node.nodeSize, para)
    tr.setSelection(TextSelection.create(tr.doc, pos + 1)).setMeta(armKey, null)
    view.dispatch(tr.scrollIntoView())
    return true
  }
  view.dispatch(view.state.tr.setMeta(armKey, pos))
  // el aviso caduca solo
  window.setTimeout(() => {
    if (armKey.getState(view.state) === pos) view.dispatch(view.state.tr.setMeta(armKey, null))
  }, 2500)
  return true
}

function backspace(view: EditorView): boolean {
  const code = codeAt(view.state)
  if (!code || code.from !== code.to) return false
  if (code.text === '') return backspaceEmpty(view, code)
  const { text, from, lang } = code
  // entre un par vacío «(|)»: se borran los dos
  if (PAIRS[text[from - 1]] && PAIRS[text[from - 1]] === text[from]) {
    dispatchCode(view, view.state.tr.delete(code.start + from - 1, code.start + from + 1), code, from - 1)
    return true
  }
  const before = text.slice(lineStart(text, from), from)
  const unit = indentUnit(lang, text)
  if (unit !== '\t' && before.length > 0 && /^ +$/.test(before)) {
    const cut = before.length % unit.length || unit.length
    dispatchCode(view, view.state.tr.delete(code.start + from - cut, code.start + from), code, from - cut)
    return true
  }
  return false
}

function toggleComment(view: EditorView): boolean {
  const code = codeAt(view.state)
  if (!code) return false
  const style = commentStyle(code.lang)
  if (!style) return true // sin comentarios conocidos: no hace nada (ni abre otro menú)
  const { text, from, to } = code
  const starts = lineStarts(text, from, to)
  const lineOf = (s: number) => text.slice(s, text.indexOf('\n', s) === -1 ? text.length : text.indexOf('\n', s))
  const lines = starts.map((s) => ({ s, line: lineOf(s) })).filter((l) => l.line.trim())
  if (lines.length === 0) return true
  const open = 'line' in style ? style.line : style.open
  const close = 'line' in style ? '' : style.close
  const commented = lines.every(({ line }) => line.trimStart().startsWith(open))
  const minIndent = Math.min(...lines.map(({ line }) => /^[ \t]*/.exec(line)![0].length))
  const tr = view.state.tr
  let delta = 0
  for (const { s, line } of [...lines].reverse()) {
    const lead = /^[ \t]*/.exec(line)![0].length
    if (commented) {
      const body = line.slice(lead + open.length)
      const sp = body.startsWith(' ') ? 1 : 0
      const endCut = close && line.trimEnd().endsWith(close) ? close.length + (line.trimEnd().endsWith(` ${close}`) ? 1 : 0) : 0
      if (endCut) {
        const end = s + line.trimEnd().length
        tr.delete(code.start + end - endCut, code.start + end)
      }
      tr.delete(code.start + s + lead, code.start + s + lead + open.length + sp)
      delta -= open.length + sp + endCut
    } else {
      if (close) tr.insertText(` ${close}`, code.start + s + line.length)
      tr.insertText(`${open} `, code.start + s + minIndent)
      delta += open.length + 1 + (close ? close.length + 1 : 0)
    }
  }
  const single = lines.length === 1 && from === to
  dispatchCode(view, tr, code, single ? Math.max(0, from + (commented ? -(open.length + 1) : open.length + 1)) : lineStart(text, from), single ? Math.max(0, from + (commented ? -(open.length + 1) : open.length + 1)) : to + delta)
  return true
}

/** Ctrl+A dentro de una caja: todo su código (la segunda vez, la página). */
function selectCode(view: EditorView): boolean {
  const { $from, $to } = view.state.selection
  if (!$from.parent.type.spec.code || !$from.sameParent($to)) return false
  const start = $from.start()
  const end = $from.end()
  if ($from.pos === start && $to.pos === end) return false
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, start, end)))
  return true
}

export const CodeEditing = Extension.create({
  name: 'codeEditing',
  // antes que los atajos de bloque (Ctrl+/) y que los de la caja de código base
  priority: 200,

  addKeyboardShortcuts() {
    const view = () => this.editor.view
    return {
      Enter: () => enter(view()),
      Tab: () => indent(view(), false),
      'Shift-Tab': () => indent(view(), true),
      Backspace: () => backspace(view()),
      'Mod-/': () => toggleComment(view()),
      'Mod-a': () => selectCode(view()),
    }
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<number | null>({
        key: armKey,
        state: {
          init: () => null,
          apply: (tr, prev) => {
            const meta = tr.getMeta(armKey)
            if (meta !== undefined) return meta as number | null
            // cualquier otra cosa (escribir, mover el cursor) cancela el aviso
            return tr.docChanged || tr.selectionSet ? null : prev
          },
        },
        props: {
          decorations(state) {
            const pos = armKey.getState(state)
            const node = pos === null || pos === undefined ? null : state.doc.nodeAt(pos)
            if (pos === null || pos === undefined || !node) return null
            return DecorationSet.create(state.doc, [
              Decoration.node(pos, pos + node.nodeSize, { class: 'is-delete-armed', 'data-hint': codeEditingLabels.deleteHint }),
            ])
          },
        },
      }),
      new Plugin({
        key: new PluginKey('onyxCodePairs'),
        props: {
          handleTextInput(view, _from, _to, typed) {
            const code = codeAt(view.state)
            if (!code || typed.length !== 1) return false
            const { text, from, to } = code
            const next = text[to] ?? ''
            // escribir el cierre que ya está delante: solo se avanza
            if (from === to && CLOSERS.has(typed) && next === typed) {
              dispatchCode(view, view.state.tr, code, from + 1)
              return true
            }
            const closer = PAIRS[typed]
            if (!closer) return false
            const prev = text[from - 1] ?? ''
            const isQuote = typed === closer
            // las comillas no se duplican pegadas a una palabra (it's, l'agua)
            if (isQuote && /\w/.test(prev)) return false
            if (from === to && next && !/\s/.test(next) && !CLOSERS.has(next)) return false
            const tr = view.state.tr
            if (from !== to) {
              // con texto elegido: se rodea
              tr.insertText(closer, code.start + to).insertText(typed, code.start + from)
              dispatchCode(view, tr, code, from + 1, to + 1)
            } else {
              tr.insertText(typed + closer, code.start + from)
              dispatchCode(view, tr, code, from + 1)
            }
            return true
          },
        },
      }),
    ]
  },
})

/** «```lang\n…\n```» → «…» (un bloque de código copiado entero). */
export function unfence(text: string): string {
  const m = /^\s*(`{3,}|~{3,})[^\n`]*\n([\s\S]*?)\n?\1\s*$/.exec(text)
  return m ? m[2] : text
}

