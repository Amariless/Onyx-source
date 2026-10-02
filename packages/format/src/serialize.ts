import type { BlockContent, List, ListItem, PhrasingContent, Root } from 'mdast'
import { unified } from 'unified'
import remarkStringify from 'remark-stringify'
import remarkGfm from 'remark-gfm'
import type { DocNode, Mark, OnyxDoc } from './types'

/**
 * Documento Onyx → Markdown. Los bloques que Markdown no sabe expresar
 * (onyxBlock) se escriben como `​```onyx` + JSON.
 */
export function serializeMarkdown(doc: OnyxDoc): string {
  const tree = docToMdast(doc)
  return unified()
    .use(remarkGfm)
    .use(remarkStringify, {
      bullet: '-',
      fences: true,
      listItemIndent: 'one',
    })
    .stringify(tree)
}

function docToMdast(doc: OnyxDoc): Root {
  return { type: 'root', children: (doc.content ?? []).map(nodeToBlock).filter(Boolean) } as Root
}

function nodeToBlock(node: DocNode): BlockContent {
  switch (node.type) {
    case 'heading':
      return {
        type: 'heading',
        depth: (((node.attrs?.level as number | undefined) ?? 1) as 1 | 2 | 3 | 4 | 5 | 6),
        children: inlineToMdast(node.content ?? []),
      }
    case 'paragraph':
      return { type: 'paragraph', children: inlineToMdast(node.content ?? []) }
    case 'codeBlock': {
      const lang = (node.attrs?.language as string | null | undefined) ?? null
      const title = node.attrs?.title as string | null | undefined
      const meta = title ? ` title="${title.replaceAll('"', '\\"')}"` : ''
      return {
        type: 'code',
        lang: lang ?? null,
        meta: meta || null,
        value: textOf(node.content ?? []),
      }
    }
    case 'callout': {
      const variant = String(node.attrs?.variant ?? 'info')
      const title = (node.attrs?.title as string | null | undefined) ?? ''
      const marker = `[!${variant}]${title ? ` ${title}` : ''}`
      const children = (node.content ?? []).map(nodeToBlock).filter(Boolean)
      if (children.length === 0) children.push({ type: 'paragraph', children: [] })
      // El marcador va en línea propia y como nodo html crudo: remark no debe
      // escapar el '[' (rompería la sintaxis de callout al re-leer) ni fundir
      // el título con el cuerpo sin separación.
      children.unshift({ type: 'paragraph', children: [{ type: 'html', value: marker }] })
      return { type: 'blockquote', children } as BlockContent
    }
    case 'onyxBlock': {
      const attrs = node.attrs as { kind?: string; data?: { html?: unknown } } | undefined
      if (attrs?.kind === 'html' && typeof attrs.data?.html === 'string') {
        return { type: 'html', value: attrs.data.html }
      }
      return { type: 'code', lang: 'onyx', value: JSON.stringify(node.attrs ?? {}, null, 2) }
    }
    case 'embed':
      return {
        type: 'code',
        lang: 'onyx',
        value: JSON.stringify(
          { kind: 'embed', data: { path: node.attrs?.path ?? '', type: node.attrs?.type ?? 'otros' } },
          null,
          2,
        ),
      }
    case 'bulletList':
      return listToMdast(node, false)
    case 'orderedList':
      return listToMdast(node, true)
    case 'taskList':
      return listToMdast(node, false, true)
    case 'blockquote':
      return { type: 'blockquote', children: (node.content ?? []).map(nodeToBlock).filter(Boolean) }
    case 'horizontalRule':
      return { type: 'thematicBreak' }
    default:
      return { type: 'paragraph', children: inlineToMdast(node.content ?? []) }
  }
}

function listToMdast(node: DocNode, ordered: boolean, tasks = false): List {
  const children: ListItem[] = (node.content ?? []).map((item) => {
    const blocks = (item.content ?? []).map(nodeToBlock).filter(Boolean)
    if (item.type === 'taskItem') {
      return { type: 'listItem', checked: item.attrs?.checked === true, spread: false, children: blocks }
    }
    return { type: 'listItem', spread: false, children: blocks }
  })
  const list: List = { type: 'list', ordered, spread: false, children }
  if (tasks) list.ordered = false
  return list
}

function inlineToMdast(nodes: DocNode[], marks: Mark[] = []): PhrasingContent[] {
  const out: PhrasingContent[] = []
  for (const node of nodes) {
    if (node.type === 'text') {
      if (!node.text) continue
      // Modelo plano de TipTap: las marcas viven en el propio nodo de texto.
      out.push(...textWithMarks(node.text, [...marks, ...(node.marks ?? [])]))
    } else if (node.type === 'hardBreak') {
      out.push({ type: 'break' })
    } else if (node.type === 'image') {
      out.push({
        type: 'image',
        url: (node.attrs?.src as string | undefined) ?? '',
        title: (node.attrs?.title as string | undefined) ?? null,
        alt: (node.attrs?.alt as string | null | undefined) ?? '',
      })
    } else if (node.content) {
      out.push(...inlineToMdast(node.content, [...marks, ...(node.marks ?? [])]))
    }
  }
  return out
}

/**
 * Serializa texto con sus marcas. Las marcas con sintaxis Markdown envuelven
 * (strong/emphasis/delete/link); underline/highlight se expresan como HTML
 * inline: secuencia [html('<u>'), contenido, html('</u>')].
 */
function textWithMarks(text: string, marks: Mark[]): PhrasingContent[] {
  if (marks.some((m) => m.type === 'code')) {
    return [{ type: 'inlineCode', value: text }]
  }
  let node: PhrasingContent = { type: 'text', value: text }
  for (const mark of marks) {
    switch (mark.type) {
      case 'strike':
        node = { type: 'delete', children: [node] }
        break
      case 'italic':
        node = { type: 'emphasis', children: [node] }
        break
      case 'bold':
        node = { type: 'strong', children: [node] }
        break
      case 'link':
        node = {
          type: 'link',
          url: (mark.attrs?.href as string | undefined) ?? '',
          title: (mark.attrs?.title as string | null | undefined) ?? null,
          children: [node],
        }
        break
      default:
        break
    }
  }
  const open: string[] = []
  const close: string[] = []
  if (marks.some((m) => m.type === 'underline')) {
    open.push('<u>')
    close.unshift('</u>')
  }
  if (marks.some((m) => m.type === 'highlight')) {
    open.push('<mark>')
    close.unshift('</mark>')
  }
  if (open.length === 0) return [node]
  return [
    ...open.map((value) => ({ type: 'html', value }) as PhrasingContent),
    node,
    ...close.map((value) => ({ type: 'html', value }) as PhrasingContent),
  ]
}

function textOf(nodes: DocNode[]): string {
  return (nodes ?? []).map((n) => n.text ?? '').join('')
}
