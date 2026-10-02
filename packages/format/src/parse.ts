import type { BlockContent, DefinitionContent, PhrasingContent, RootContent } from 'mdast'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import type { DocNode, Mark, OnyxBlockAttrs, OnyxDoc } from './types'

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
      return codeToNode(node.lang ?? null, node.meta ?? null, node.value)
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
    case 'blockquote': {
      const callout = tryParseCallout(node)
      if (callout) return callout
      return { type: 'blockquote', content: node.children.map(blockToNode) }
    }
    case 'thematicBreak':
      return { type: 'horizontalRule' }
    case 'html':
      return { type: 'onyxBlock', attrs: { kind: 'html', data: { html: node.value } } satisfies OnyxBlockAttrs }
    default:
      return { type: 'paragraph', content: [] }
  }
}

/**
 * Callouts estilo Obsidian: blockquote cuyo primer párrafo empieza con
 * `[!variante] Título opcional`. Legible en cualquier editor y traducible
 * directo a los callouts de Obsidian en la fase 3.
 */
function tryParseCallout(node: Extract<BlockContent, { type: 'blockquote' }>): DocNode | null {
  const first = node.children[0]
  if (!first || first.type !== 'paragraph') return null
  const firstNode = first.children[0]
  if (!firstNode || firstNode.type !== 'text') return null
  const m = /^\[!([A-Za-z]+)\][ \t]*([^\n]*)/.exec(firstNode.value)
  if (!m) return null
  const variant = m[1].toLowerCase()
  const title = m[2].trim()

  // El cuerpo empieza donde termina la línea del marcador (resto '\n…' o '').
  const remainder = firstNode.value.slice(m[0].length)
  const bodyChildren: PhrasingContent[] = []
  if (remainder.length > 1) bodyChildren.push({ type: 'text', value: remainder.slice(1) })
  bodyChildren.push(...first.children.slice(1))

  const content: DocNode[] = []
  if (bodyChildren.length > 0) {
    content.push({ type: 'paragraph', content: inline(bodyChildren) })
  }
  content.push(...node.children.slice(1).map(blockToNode))
  if (content.length === 0) content.push({ type: 'paragraph', content: [] })

  return { type: 'callout', attrs: { variant, title: title || null }, content }
}

function codeToNode(lang: string | null, meta: string | null, value: string): DocNode {
  if (lang === 'onyx') {
    const attrs = tryParseOnyxBlock(value)
    if (attrs) {
      // embed de adjunto: nodo propio con attrs planos
      if (attrs.kind === 'embed') {
        const data = attrs.data as { path?: unknown; type?: unknown } | undefined
        if (typeof data?.path === 'string') {
          return {
            type: 'embed',
            attrs: { path: data.path, type: typeof data.type === 'string' ? data.type : 'otros' },
          }
        }
      }
      return { type: 'onyxBlock', attrs }
    }
  }
  const title = /(?:^|\s)title="([^"]*)"/.exec(meta ?? '')?.[1] ?? null
  return { type: 'codeBlock', attrs: { language: lang, title }, content: [{ type: 'text', text: value }] }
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
  for (const item of collapseHtml(children)) {
    if ('onyxGroup' in item) {
      const mark: Mark = { type: item.markType }
      out.push(...inline(item.children as PhrasingContent[], pushMark(marks, mark)))
      continue
    }
    const child = item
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
      case 'html':
        out.push({ type: 'text', text: child.value, marks: marks?.length ? [...marks] : undefined })
        break
      default:
        break
    }
  }
  return out
}

/**
 * HTML inline para lo que Markdown no expresa: `<u>` → underline,
 * `<mark>` → highlight. Colapsa pares apertura/cierre (hermanos en mdast)
 * en grupos anidados; aperturas sin cierre u otro HTML se conservan como
 * texto literal para no perder nada jamás.
 */
interface HtmlGroup {
  readonly onyxGroup: true
  readonly tag: string
  readonly markType: 'underline' | 'highlight'
  readonly children: Collapsed[]
}
type Collapsed = PhrasingContent | HtmlGroup

function collapseHtml(children: PhrasingContent[]): Collapsed[] {
  const root: Collapsed[] = []
  const stack: HtmlGroup[] = []
  const target = () => (stack.length > 0 ? stack[stack.length - 1].children : root)
  const literal = (value: string) => target().push({ type: 'html', value })

  for (const child of children) {
    if (child.type !== 'html') {
      target().push(child)
      continue
    }
    const v = child.value.trim()
    const open = /^<(u|mark)\s*>$/i.exec(v)
    if (open) {
      const tag = open[1].toLowerCase()
      stack.push({ onyxGroup: true, tag, markType: tag === 'u' ? 'underline' : 'highlight', children: [] })
      continue
    }
    const close = /^<\/(u|mark)\s*>$/i.exec(v)
    if (close) {
      const closeTag = close[1].toLowerCase()
      let grp: HtmlGroup | undefined
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tag === closeTag) {
          grp = stack[i]
          break
        }
      }
      if (grp) {
        stack.splice(stack.indexOf(grp), 1)
        // lo abierto después del grupo emparejado pero sin cerrar vuelve arriba
        target().push(grp)
      } else {
        literal(v)
      }
      continue
    }
    literal(v)
  }
  // aperturas sin cierre: su contenido se conserva y la etiqueta queda literal
  for (const grp of stack) {
    grp.children.unshift({ type: 'html', value: `<${grp.tag}>` })
    root.push(...grp.children)
  }
  return root
}

function pushMark(marks: DocNode['marks'], mark: NonNullable<DocNode['marks']>[number]): NonNullable<DocNode['marks']> {
  return [...(marks ?? []), mark]
}

function toListItem(node: DocNode): DocNode {
  return node.type === 'taskItem' ? { type: 'listItem', content: node.content } : node
}
