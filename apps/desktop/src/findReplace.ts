import { Extension } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'

export interface FindMatch {
  from: number
  to: number
}

export interface FindState {
  query: string
  caseSensitive: boolean
  matches: FindMatch[]
  /** Índice de la coincidencia actual (-1 si no hay) */
  current: number
  decorations: DecorationSet
}

export const findKey = new PluginKey<FindState>('onyxFind')

const EMPTY: FindState = { query: '', caseSensitive: false, matches: [], current: -1, decorations: DecorationSet.empty }

/**
 * Coincidencias de `query` en el texto de la nota, bloque a bloque (no cruzan
 * de un párrafo a otro). Lo que no es texto (enlaces, etiquetas, saltos de
 * línea) cuenta como un carácter que nunca coincide: así cada carácter es una
 * posición del documento.
 */
export function findMatches(doc: PMNode, query: string, caseSensitive: boolean): FindMatch[] {
  if (!query) return []
  const needle = caseSensitive ? query : query.toLocaleLowerCase()
  const out: FindMatch[] = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    const raw = node.textBetween(0, node.content.size, undefined, '￼')
    const text = caseSensitive ? raw : raw.toLocaleLowerCase()
    // pasar a minúsculas puede cambiar la longitud (raro): entonces no se busca ahí
    if (text.length !== raw.length) return false
    for (let i = text.indexOf(needle); i !== -1; i = text.indexOf(needle, i + needle.length)) {
      out.push({ from: pos + 1 + i, to: pos + 1 + i + needle.length })
    }
    return false
  })
  return out
}

function build(doc: PMNode, query: string, caseSensitive: boolean, near: number): FindState {
  const matches = findMatches(doc, query, caseSensitive)
  // la actual: la primera desde `near` (el cursor o la que había)
  let current = matches.findIndex((m) => m.from >= near)
  if (current === -1) current = matches.length ? 0 : -1
  return { query, caseSensitive, matches, current, decorations: paint(doc, matches, current) }
}

function paint(doc: PMNode, matches: FindMatch[], current: number): DecorationSet {
  if (!matches.length) return DecorationSet.empty
  return DecorationSet.create(
    doc,
    matches.map((m, i) => Decoration.inline(m.from, m.to, { class: i === current ? 'find-match is-current' : 'find-match' })),
  )
}

type FindMeta = { query: string; caseSensitive: boolean } | { step: number } | { close: true } | { near: number }

/** Buscar (y reemplazar) dentro de la nota: Ctrl+F / Ctrl+H. */
export const FindReplace = Extension.create({
  name: 'findReplace',
  addProseMirrorPlugins() {
    return [
      new Plugin<FindState>({
        key: findKey,
        state: {
          init: () => EMPTY,
          apply(tr: Transaction, prev: FindState, _old: EditorState, state: EditorState): FindState {
            const meta = tr.getMeta(findKey) as FindMeta | undefined
            if (meta && 'close' in meta) return EMPTY
            if (meta && 'query' in meta) return build(state.doc, meta.query, meta.caseSensitive, state.selection.from)
            if (meta && 'step' in meta && prev.matches.length) {
              const current = (prev.current + meta.step + prev.matches.length) % prev.matches.length
              return { ...prev, current, decorations: paint(state.doc, prev.matches, current) }
            }
            if (tr.docChanged && prev.query) {
              // tras reemplazar, la siguiente va después del texto nuevo (aunque lo contenga)
              const near =
                meta && 'near' in meta ? meta.near : prev.matches[prev.current] ? tr.mapping.map(prev.matches[prev.current].from) : 0
              return build(state.doc, prev.query, prev.caseSensitive, near)
            }
            return prev
          },
        },
        props: {
          decorations(state) {
            return findKey.getState(state)?.decorations ?? null
          },
        },
      }),
    ]
  },
})

export function findState(view: EditorView): FindState {
  return findKey.getState(view.state) ?? EMPTY
}

export function setFind(view: EditorView, query: string, caseSensitive: boolean) {
  view.dispatch(view.state.tr.setMeta(findKey, { query, caseSensitive }))
}

export function stepFind(view: EditorView, step: number) {
  view.dispatch(view.state.tr.setMeta(findKey, { step }))
}

export function closeFind(view: EditorView) {
  view.dispatch(view.state.tr.setMeta(findKey, { close: true }))
}

/** Reemplaza la coincidencia actual (y pasa a la siguiente). */
export function replaceCurrent(view: EditorView, text: string): boolean {
  const { matches, current } = findState(view)
  const m = matches[current]
  if (!m) return false
  const tr = text ? view.state.tr.insertText(text, m.from, m.to) : view.state.tr.delete(m.from, m.to)
  view.dispatch(tr.setMeta(findKey, { near: m.from + text.length }))
  return true
}

/** Reemplaza todas; devuelve cuántas. Un solo paso de deshacer. */
export function replaceAll(view: EditorView, text: string): number {
  const { matches } = findState(view)
  if (!matches.length) return 0
  const tr = view.state.tr
  for (const m of [...matches].reverse()) {
    if (text) tr.insertText(text, m.from, m.to)
    else tr.delete(m.from, m.to)
  }
  view.dispatch(tr)
  return matches.length
}
