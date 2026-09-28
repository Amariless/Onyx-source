import { Node, mergeAttributes } from '@tiptap/core'

/**
 * Bloque extendido de Onyx (cajas, embeds, html preservado…).
 * En disco vive como bloque vallado ```onyx con JSON; en el editor es un
 * nodo atómico que la fase 1 convertirá en cajas renderizadas con NodeViews.
 */
export const OnyxBlockNode = Node.create<{
  HTMLAttributes: Record<string, unknown>
}>({
  name: 'onyxBlock',
  group: 'block',
  atom: true,
  draggable: true,

  addOptions() {
    return { HTMLAttributes: {} }
  },

  addAttributes() {
    return {
      kind: { default: 'embed' },
      data: { default: null },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-onyx-block]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    const kind = String(node.attrs.kind ?? 'embed')
    const label = kind === 'html' ? 'HTML' : `Onyx · ${kind}`
    return [
      'div',
      mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, { 'data-onyx-block': kind }),
      label,
    ]
  },
})
