import { Extension } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'

/**
 * Títulos plegables (como en Obsidian, o los títulos desplegables de
 * Notion): la flecha a la izquierda de un título oculta todo lo que hay
 * debajo hasta el siguiente título de su nivel o superior. El plegado no se
 * guarda en el archivo: es estado de la vista (NoteEditor lo recuerda).
 */

export const foldKey = new PluginKey<number[]>('onyxHeadingFold')

type FoldMeta = { toggle: number } | { set: number[] }

/** Títulos de primer nivel del documento (posición y nivel). */
function headings(doc: PMNode): { pos: number; level: number }[] {
  const out: { pos: number; level: number }[] = []
  doc.forEach((node, pos) => {
    if (node.type.name === 'heading') out.push({ pos, level: node.attrs.level as number })
  })
  return out
}

/** Índices (n-ésimo título) de los títulos plegados: sobreviven a recargar la nota. */
export function foldedIndexes(state: EditorState): number[] {
  const folded = new Set(foldKey.getState(state) ?? [])
  return headings(state.doc)
    .map((h, i) => (folded.has(h.pos) ? i : -1))
    .filter((i) => i >= 0)
}

/** Pliega los títulos de esos índices (al abrir la nota). */
export function setFoldedIndexes(view: EditorView, indexes: number[]) {
  const all = headings(view.state.doc)
  const set = indexes.map((i) => all[i]?.pos).filter((p): p is number => p !== undefined)
  view.dispatch(view.state.tr.setMeta(foldKey, { set } satisfies FoldMeta))
}

/** Flecha de plegado (SVG de Lucide «chevron-right»; gira al abrirse). */
function chevron(view: EditorView, pos: number, folded: boolean, label: string): HTMLElement {
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = `fold-toggle ${folded ? 'is-folded' : ''}`
  btn.contentEditable = 'false'
  btn.setAttribute('aria-label', label)
  btn.setAttribute('aria-expanded', String(!folded))
  btn.innerHTML =
    '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>'
  btn.addEventListener('mousedown', (e) => e.preventDefault())
  btn.addEventListener('click', (e) => {
    e.preventDefault()
    view.dispatch(view.state.tr.setMeta(foldKey, { toggle: pos } satisfies FoldMeta))
  })
  return btn
}

export const HeadingFold = Extension.create<{ labels: { fold: string; unfold: string } }>({
  name: 'headingFold',

  addOptions() {
    return { labels: { fold: 'Plegar', unfold: 'Desplegar' } }
  },

  addProseMirrorPlugins() {
    const labels = this.options.labels
    return [
      new Plugin<number[]>({
        key: foldKey,
        state: {
          init: () => [],
          apply(tr, value) {
            let next = value
            if (tr.docChanged && next.length) {
              next = next
                .map((p) => tr.mapping.mapResult(p))
                .filter((r) => !r.deleted)
                .map((r) => r.pos)
                .filter((p) => tr.doc.nodeAt(p)?.type.name === 'heading' && tr.doc.resolve(p).depth === 0)
            }
            const meta = tr.getMeta(foldKey) as FoldMeta | undefined
            if (meta && 'set' in meta) next = meta.set
            if (meta && 'toggle' in meta) {
              next = next.includes(meta.toggle) ? next.filter((p) => p !== meta.toggle) : [...next, meta.toggle]
            }
            return next
          },
        },
        props: {
          decorations(state) {
            const folded = new Set(foldKey.getState(state) ?? [])
            const decos: Decoration[] = []
            let hiding = 0 // nivel del título plegado que oculta lo que sigue (0 = nada)
            state.doc.forEach((node, pos) => {
              const isHeading = node.type.name === 'heading'
              const level = isHeading ? (node.attrs.level as number) : 99
              if (hiding && isHeading && level <= hiding) hiding = 0
              if (hiding) {
                decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'is-fold-hidden' }))
                return
              }
              if (!isHeading) return
              const isFolded = folded.has(pos)
              decos.push(
                Decoration.widget(pos + 1, (view) => chevron(view, pos, isFolded, isFolded ? labels.unfold : labels.fold), {
                  side: -1,
                  key: `fold-${pos}-${isFolded ? 1 : 0}`,
                  ignoreSelection: true,
                  stopEvent: () => true,
                }),
              )
              if (isFolded) {
                decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'is-folded' }))
                hiding = level
              }
            })
            return DecorationSet.create(state.doc, decos)
          },
        },
      }),
    ]
  },
})
