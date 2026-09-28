import type { BlockContent, DefinitionContent, PhrasingContent, RootContent } from 'mdast'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import type { DocNode, OnyxBlockAttrs, OnyxDoc } from './types'

/**
 * Markdown → documento Onyx (forma TipTap/ProseMirror).
 * La correspondencia inversa vive en ./serialize.ts; juntas garantizan que
 * parse(serialize(parse(md))) === parse(md) (forma canónica estable).
 */
export function parseMarkdown(md: string): OnyxDoc {
  const tree = unified().use(remarkParse).use(remarkGfm).parse(md)
  const content = tree.children.map(blockToNode)
  return { type: 'doc', content }
}

function blockToNode(node: RootContent | BlockContent | DefinitionContent): DocNode {
  switch (node.type) {
    case 'heading':
      return { type: 'heading', attrs: { level: node.depth }, content: inline(node.children) }
    case 'paragraph':
      return { type: 'paragraph', content: inline(node.children) }
    case 'code':
      return codeToNode(node.lang ?? null, node.value)
    case 'list': {
      const anyChecked = node.children.some((item) => item.checked === true)
      const items = node.children.map((item) =>
        anyChecked
          ? { type: 'taskItem', attrs: { checked: item.checked === true }, content: item.children.map(blockToNode) }
          : { type: 'listItem', content: item.children.map(blockToNode) },
      )
      if (node.ordered) {
        // Las listas numeradas con checkboxes son un caso raro: se conservan
        // como lista normal (fase 0) antes que perder el texto.
        return { type: 'orderedList', attrs: { start: node.start ?? null }, content: items.map(toListItem) }
      }
      return anyChecked ? { type: 'taskList', content: items } : { type: 'bulletList', content: items }
    }
    case 'blockquote':
      return { type: 'blockquote', content: node.children.map(blockToNode) }
    case 'thematicBreak':
      return { type: 'horizontalRule' }
    case 'html':
      return { type: 'onyxBlock', attrs: { kind: 'html', data: { html: node.value } } satisfies OnyxBlockAttrs }
    default:
      return { type: 'paragraph', content: [] }
  }
}

function codeToNode(lang: string | null, value: string): DocNode {
  if (lang === 'onyx') {
    const attrs = tryParseOnyxBlock(value)
    if (attrs) return { type: 'onyxBlock', attrs }
  }
  return { type: 'codeBlock', attrs: { language: lang }, content: [{ type: 'text', text: value }] }
}

function tryParseOnyxBlock(value: string): OnyxBlockAttrs | null {
  try {
    const parsed: unknown = JSON.parse(value)
    if (typeof parsed === 'object' && parsed !== null && typeof (parsed as OnyxBlockAttrs).kind === 'string') {
      return parsed as OnyxBlockAttrs
    }
    return null
  } catch {
    return null
  }
}

function inline(children: PhrasingContent[], marks: DocNode['marks'] = []): DocNode[] {
  const out: DocNode[] = []
  for (const child of children) {
    switch (child.type) {
      case 'text': {
        if (child.value.length === 0) break
        const code = marks?.find((m) => m.type === 'code')
        if (code) {
          out.push({ type: 'text', text: child.value, marks: [code] })
        } else {
          out.push({ type: 'text', text: child.value, marks: marks?.length ? [...marks] : undefined })
        }
        break
      }
      case 'strong':
        out.push(...inline(child.children, pushMark(marks, { type: 'bold' })))
        break
      case 'emphasis':
        out.push(...inline(child.children, pushMark(marks, { type: 'italic' })))
        break
      case 'delete':
        out.push(...inline(child.children, pushMark(marks, { type: 'strike' })))
        break
      case 'inlineCode':
        out.push({ type: 'text', text: child.value, marks: [{ type: 'code' }] })
        break
      case 'link':
        out.push(
          ...inline(child.children, pushMark(marks, { type: 'link', attrs: { href: child.url, title: child.title ?? null } })),
        )
        break
      case 'break':
        out.push({ type: 'hardBreak' })
        break
      case 'image':
        out.push({
          type: 'image',
          attrs: { src: child.url, alt: child.alt ?? null, title: child.title ?? null },
        })
        break
      default:
        break
    }
  }
  return out
}

function pushMark(marks: DocNode['marks'], mark: NonNullable<DocNode['marks']>[number]): NonNullable<DocNode['marks']> {
  return [...(marks ?? []), mark]
}

function toListItem(node: DocNode): DocNode {
  return node.type === 'taskItem' ? { type: 'listItem', content: node.content } : node
}
