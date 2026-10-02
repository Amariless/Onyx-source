import { Node, mergeAttributes } from '@tiptap/core'
import { CodeBlockLowlight } from '@tiptap/extension-code-block-lowlight'
import Image from '@tiptap/extension-image'
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
} from '@tiptap/react'
import { common, createLowlight } from 'lowlight'
import type { JSX } from 'react'
import { assetUrl } from './api'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    callout: {
      insertCallout: (attrs: { variant: string; title?: string | null }) => ReturnType
    }
  }
}

const lowlight = createLowlight(common)

/**
 * Caja de código estilo Notion: título editable, lenguaje, botón de copiar
 * y resaltado de sintaxis. En disco: ```lang title="x" … ```
 */
export const OnyxCodeBlock = CodeBlockLowlight.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      title: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-title'),
        renderHTML: (attrs) => ({ 'data-title': attrs.title ?? null }),
      },
    }
  },
}).configure({ lowlight })

function CodeBlockView({ node, updateAttributes, selected }: any): JSX.Element {
  const { language, title } = node.attrs
  const code = node.content.content?.map((c: any) => c.text).join('') ?? ''
  return (
    <NodeViewWrapper className={`onyx-code ${selected ? 'is-selected' : ''}`} data-type="onyx-code">
      <div className="onyx-code-header" contentEditable={false}>
        <input
          className="onyx-code-title"
          type="text"
          placeholder="título…"
          value={title ?? ''}
          onChange={(e) => updateAttributes({ title: e.target.value })}
          onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
        />
        <span className="onyx-code-lang">{language ?? 'txt'}</span>
        <button
          className="onyx-code-copy btn-ghost btn-small"
          type="button"
          onClick={async (e) => {
            const btn = e.currentTarget
            try {
              await navigator.clipboard.writeText(code)
              btn.textContent = '✓'
              setTimeout(() => (btn.textContent = '⧉'), 1200)
            } catch {
              /* portapapeles no disponible: silencioso */
            }
          }}
        >
          ⧉
        </button>
      </div>
      <pre>
        <NodeViewContent className="onyx-code-content" />
      </pre>
    </NodeViewWrapper>
  )
}

/** Callout / caja personalizada. En disco: `> [!variant] Título`. */
export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',

  addAttributes() {
    return {
      variant: { default: 'info' },
      title: { default: null },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-callout]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-callout': HTMLAttributes.variant ?? 'info' }), 0]
  },

  addCommands() {
    return {
      insertCallout:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: { variant: attrs.variant, title: attrs.title ?? null },
            content: [{ type: 'paragraph' }],
          }),
    }
  },

  addNodeView() {
    return ReactNodeViewRenderer(({ node, updateAttributes, selected }: any) => (
      <NodeViewWrapper data-callout={node.attrs.variant} className={selected ? 'is-selected' : ''}>
        <div className="callout-header" contentEditable={false}>
          <span className="callout-icon">{calloutIcon(node.attrs.variant)}</span>
          <input
            className="callout-title"
            type="text"
            placeholder="Título…"
            value={node.attrs.title ?? ''}
            onChange={(e) => updateAttributes({ title: e.target.value })}
            onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
          />
        </div>
        <NodeViewContent className="callout-body" />
      </NodeViewWrapper>
    ))
  },
})

function calloutIcon(variant: string): string {
  switch (variant) {
    case 'warning':
      return '⚠'
    case 'danger':
    case 'error':
      return '⛔'
    case 'success':
    case 'tip':
      return '✓'
    case 'quote':
      return '❝'
    default:
      return 'ℹ'
  }
}

/** Imagen con ruta relativa del vault en el .md y URL de protocolo en pantalla. */
export const OnyxImage = Image.extend({
  renderHTML({ node, HTMLAttributes }) {
    const src = typeof node.attrs.src === 'string' ? assetUrl(node.attrs.src) : ''
    return ['img', mergeAttributes(HTMLAttributes, { src })]
  },
  // inline es opción del nodo (el método inline() lee this.options): nunca
  // sobreescribir el método con un booleano — TipTap lo invoca y crashea.
}).configure({ inline: true, allowBase64: false })

/**
 * Embed de adjunto (audio/vídeo/pdf/doc/otro). En disco: bloque ```onyx
 * {"kind":"embed","data":{"path","type"}}; en pantalla, reproductor o tarjeta.
 */
export const Embed = Node.create({
  name: 'embed',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      path: { default: null },
      type: { default: 'otros' },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-embed]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-embed': node.attrs.type,
        'data-path': node.attrs.path,
      }),
      node.attrs.path ?? '',
    ]
  },

  addNodeView() {
    return ReactNodeViewRenderer(({ node, selected }: any) => {
      const path: string = node.attrs.path ?? ''
      const type: string = node.attrs.type ?? 'otros'
      const name = path.split('/').pop() ?? path
      const url = assetUrl(path)
      return (
        <NodeViewWrapper className={`embed embed-${type} ${selected ? 'is-selected' : ''}`} data-embed={type}>
          {type === 'audio' ? (
            <div className="embed-card" contentEditable={false}>
              <span className="embed-name">🎵 {name}</span>
              <audio controls src={url} />
            </div>
          ) : type === 'video' ? (
            <div className="embed-card" contentEditable={false}>
              <video controls src={url} />
            </div>
          ) : (
            <div className="embed-card" contentEditable={false}>
              <span className="embed-icon">{type === 'docs' ? '📄' : '📎'}</span>
              <span className="embed-name">{name}</span>
            </div>
          )}
        </NodeViewWrapper>
      )
    })
  },
})
