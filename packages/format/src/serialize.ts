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
    case 'codeBlock':
      return {
        type: 'code',
        lang: (node.attrs?.language as string | null | undefined) ?? null,
        value: textOf(node.content ?? []),
      }
    case 'onyxBlock': {
      const attrs = node.attrs as { kind?: string; data?: { html?: unknown } } | undefined
      if (attrs?.kind === 'html' && typeof attrs.data?.html === 'string') {
        return { type: 'html', value: attrs.data.html }
      }
      return { type: 'code', lang: 'onyx', value: JSON.stringify(node.attrs ?? {}, null, 2) }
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
      out.push(textWithMarks(node.text, [...marks, ...(node.marks ?? [])]))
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

/** Envuelve texto con strong/emphasis/delete/link según las marcas, en orden fijo. */
function textWithMarks(text: string, marks: Mark[]): PhrasingContent {
  if (marks.some((m) => m.type === 'code')) {
    return { type: 'inlineCode', value: text }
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
  return node
}

function textOf(nodes: DocNode[]): string {
  return (nodes ?? []).map((n) => n.text ?? '').join('')
}
