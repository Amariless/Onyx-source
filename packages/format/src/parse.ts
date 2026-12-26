import type { BlockContent, DefinitionContent, PhrasingContent, Root, RootContent, Table } from 'mdast'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { escapedAt, splitOfm, type OfmHtml } from './ofm'
import { parseColorStyle } from './colors'
import { sortMarks, type DocNode, type Mark, type OnyxBlockAttrs, type OnyxDoc } from './types'

/**
 * Markdown → documento Onyx (forma TipTap/ProseMirror).
 *
 * Regla de oro: lo que no se entiende NUNCA se pierde. Cualquier nodo sin
 * equivalente visual se conserva como `rawBlock`/`rawInline` con su texto
 * fuente exacto, y se reescribe tal cual al guardar.
 */
export function parseMarkdown(md: string): OnyxDoc {
  return parseWithBlocks(md).doc
}

/** Un bloque de nivel superior con su posición en el texto original. */
export interface SourceBlock {
  node: DocNode
  start: number
  end: number
}

export function parseWithBlocks(md: string): { doc: OnyxDoc; blocks: SourceBlock[] } {
  const tree = parseTree(md)
  const ctx: Ctx = { src: md }
  const blocks: SourceBlock[] = []
  const children = tree.children
  for (let k = 0; k < children.length; k++) {
    const child = children[k]
    const start = child.position?.start.offset ?? 0
    // comentario de Obsidian que abarca varios bloques: %% … %% (p. ej. la
    // configuración del plugin Kanban) → un único bloque oculto, intacto
    const close = commentBlockEnd(ctx, children, k)
    if (close !== -1) {
      const end = children[close].position?.end.offset ?? start
      blocks.push({ node: { type: 'rawBlock', attrs: { kind: 'comment', source: md.slice(start, end) } }, start, end })
      k = close
      continue
    }
    blocks.push({ node: blockToNode(ctx, child), start, end: child.position?.end.offset ?? 0 })
  }
  return { doc: { type: 'doc', content: blocks.map((b) => b.node) }, blocks }
}

const processor = unified().use(remarkParse).use(remarkGfm).use(remarkMath)

/** Sustituto de un `$` que no abre fórmula (mismo largo: las posiciones no cambian). */
const NOT_MATH = '\uE001'

/**
 * Fórmulas como Obsidian: `$$…$$` en bloque o en línea y `$…$` en línea con
 * la regla de Pandoc (sin espacio tras el `$` de apertura ni antes del de
 * cierre, y sin un dígito justo después), así "cuesta $5 y $10" es texto.
 * Los `$` que remark empareja sin cumplirla se enmascaran y se vuelve a leer.
 */
function parseTree(md: string): Root {
  let src = md
  for (let round = 0; round < 8; round++) {
    const tree = processor.parse(src)
    const bad: number[] = []
    walk(tree, (node) => {
      if (node.type !== 'inlineMath') return
      const start = node.position?.start.offset
      const end = node.position?.end.offset
      if (start === undefined || end === undefined) return
      const text = md.slice(start, end)
      if (text.startsWith('$$')) return
      const inner = text.slice(1, -1)
      if (!inner || /^\s/.test(inner) || /\s$/.test(inner) || /^\d/.test(md[end] ?? '')) bad.push(start)
    })
    if (bad.length === 0) {
      if (round > 0) walk(tree, unmask)
      return tree
    }
    const chars = src.split('')
    for (const at of bad) chars[at] = NOT_MATH
    src = chars.join('')
  }
  const tree = unified().use(remarkParse).use(remarkGfm).use(remarkMath, { singleDollarTextMath: false }).parse(md)
  return tree
}

type AnyNode = { type: string; children?: AnyNode[]; position?: RootContent['position'] } & Record<string, unknown>

function walk(node: AnyNode | Root, fn: (node: AnyNode) => void): void {
  fn(node as AnyNode)
  for (const child of (node as AnyNode).children ?? []) walk(child, fn)
}

function unmask(node: AnyNode): void {
  for (const key of ['value', 'alt', 'url', 'title'] as const) {
    const v = node[key]
    if (typeof v === 'string' && v.includes(NOT_MATH)) node[key] = v.replaceAll(NOT_MATH, '$')
  }
}

/** Si `children[k]` abre un comentario `%%` que se cierra en otro bloque, índice del de cierre. */
function commentBlockEnd(ctx: Ctx, children: RootContent[], k: number): number {
  const first = sliceOf(ctx, children[k])
  if (children[k].type !== 'paragraph' || !first.startsWith('%%') || countMarks(first) % 2 === 0) return -1
  for (let j = k + 1; j < children.length; j++) {
    if (countMarks(sliceOf(ctx, children[j])) % 2 === 1) return j
  }
  return -1
}

function countMarks(text: string): number {
  return text.split('%%').length - 1
}

interface Ctx {
  src: string
}

function sliceOf(ctx: Ctx, node: { position?: { start: { offset?: number }; end: { offset?: number } } }): string {
  const start = node.position?.start.offset
  const end = node.position?.end.offset
  if (start === undefined || end === undefined) return ''
  return ctx.src.slice(start, end)
}

function rawBlock(ctx: Ctx, node: RootContent): DocNode {
  return { type: 'rawBlock', attrs: { kind: node.type, source: sliceOf(ctx, node) } }
}

function blockToNode(ctx: Ctx, node: RootContent | BlockContent | DefinitionContent): DocNode {
  switch (node.type) {
    case 'heading':
      return { type: 'heading', attrs: { level: node.depth }, content: inline(ctx, node.children) }
    case 'paragraph':
      return { type: 'paragraph', content: inline(ctx, node.children) }
    case 'code':
      return codeToNode(node.lang ?? null, node.meta ?? null, node.value)
    case 'list': {
      const anyChecked = node.children.some((item) => item.checked === true || item.checked === false)
      const items = node.children.map((item) =>
        anyChecked
          ? {
              type: 'taskItem',
              attrs: { checked: item.checked === true },
              content: blockChildren(ctx, item.children),
            }
          : { type: 'listItem', content: blockChildren(ctx, item.children) },
      )
      if (node.ordered) {
        // Las listas numeradas con checkboxes son un caso raro: se conservan
        // como lista normal antes que perder el texto.
        return { type: 'orderedList', attrs: { start: node.start ?? 1 }, content: items.map(toListItem) }
      }
      return anyChecked ? { type: 'taskList', content: items } : { type: 'bulletList', content: items }
    }
    case 'blockquote': {
      const callout = tryParseCallout(ctx, node)
      if (callout) return callout
      return { type: 'blockquote', content: blockChildren(ctx, node.children) }
    }
    case 'thematicBreak':
      return { type: 'horizontalRule' }
    case 'html':
      return { type: 'onyxBlock', attrs: { kind: 'html', data: { html: node.value } } satisfies OnyxBlockAttrs }
    case 'table':
      return tableToNode(ctx, node)
    default:
      // footnoteDefinition, definition, math, yaml… → texto exacto, intacto
      return rawBlock(ctx, node as RootContent)
  }
}

function blockChildren(ctx: Ctx, children: (RootContent | BlockContent | DefinitionContent)[]): DocNode[] {
  const out = children.map((c) => blockToNode(ctx, c))
  // ProseMirror exige al menos un bloque en items/citas
  return out.length > 0 ? out : [{ type: 'paragraph', content: [] }]
}

function tableToNode(ctx: Ctx, node: Table): DocNode {
  const rows = node.children.map((row, r) => ({
    type: 'tableRow',
    content: row.children.map((cell) => ({
      type: r === 0 ? 'tableHeader' : 'tableCell',
      content: [{ type: 'paragraph', content: inline(ctx, cell.children) }],
    })),
  }))
  return { type: 'table', attrs: { align: node.align ?? null }, content: rows }
}

/**
 * Callouts estilo Obsidian / alertas de GitHub: blockquote cuyo primer párrafo
 * empieza con `[!variante]` (+ `-`/`+` de plegado y título opcional). La
 * variante conserva su capitalización (`[!NOTE]` es lo que renderiza GitHub).
 */
function tryParseCallout(ctx: Ctx, node: Extract<BlockContent, { type: 'blockquote' }>): DocNode | null {
  const first = node.children[0]
  if (!first || first.type !== 'paragraph') return null
  const firstNode = first.children[0]
  if (!firstNode || firstNode.type !== 'text') return null
  const m = /^\[!([\w-]+)\]([+-]?)[ \t]*([^\n]*)/.exec(firstNode.value)
  if (!m) return null
  const variant = m[1]
  const fold = m[2] || null
  const title = m[3].trim()

  // El cuerpo empieza donde termina la línea del marcador (resto '\n…' o '').
  const remainder = firstNode.value.slice(m[0].length)
  const bodyChildren: PhrasingContent[] = []
  if (remainder.length > 1) {
    // el cuerpo es un trozo del primer texto: sus escapes (`\\#no`) se toman de él
    const skip = m[0].length + 1
    const escaped = new Set([...escapedAt(firstNode, ctx.src)].filter((v) => v >= skip).map((v) => v - skip))
    bodyChildren.push({ type: 'text', value: remainder.slice(1), data: { onyxEscaped: escaped } } as PhrasingContent)
  }
  bodyChildren.push(...first.children.slice(1))

  const content: DocNode[] = []
  if (bodyChildren.length > 0) {
    content.push({ type: 'paragraph', content: inline(ctx, bodyChildren) })
  }
  content.push(...node.children.slice(1).map((c) => blockToNode(ctx, c)))
  if (content.length === 0) content.push({ type: 'paragraph', content: [] })

  return { type: 'callout', attrs: { variant, fold, title: title || null }, content }
}

function codeToNode(lang: string | null, meta: string | null, value: string): DocNode {
  if (lang === 'onyx') {
    const attrs = tryParseOnyxBlock(value)
    if (attrs) {
      // embed de adjunto heredado (formato antiguo): nodo propio con attrs planos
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
  let rest = meta ?? ''
  const titleMatch = /(?:^|\s)title="([^"]*)"/.exec(rest)
  const title = titleMatch?.[1] ?? null
  if (titleMatch) rest = rest.replace(titleMatch[0], '')
  // ancho de la caja en píxeles (se ensancha arrastrando sus bordes)
  const widthMatch = /(?:^|\s)width="?(\d{2,5})"?(?=\s|$)/.exec(rest)
  if (widthMatch) rest = rest.replace(widthMatch[0], '')
  rest = rest.trim()
  return {
    type: 'codeBlock',
    attrs: { language: lang, title, meta: rest || null, ...(widthMatch ? { width: Number(widthMatch[1]) } : {}) },
    content: value ? [{ type: 'text', text: value }] : [],
  }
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

function inline(ctx: Ctx, children: PhrasingContent[], marks: Mark[] = []): DocNode[] {
  // los nodos atómicos (wikilinks, etiquetas, imágenes…) también llevan el
  // formato que los rodea: `**[[Nota]]**` sigue en negrita al reescribirse
  const marked = (node: DocNode): DocNode => (marks.length ? { ...node, marks: sortMarks(marks) } : node)
  const out: DocNode[] = []
  for (const item of collapseHtml(splitOfm(children, ctx.src))) {
    if ('onyxGroup' in item) {
      const mark = item.attrs ? { type: item.markType, attrs: item.attrs } : { type: item.markType }
      out.push(...inline(ctx, item.children as PhrasingContent[], pushMark(marks, mark)))
      continue
    }
    const child = item as PhrasingContent | OfmInline
    switch (child.type) {
      case 'text': {
        // Un salto de línea simple dentro del párrafo es un salto visible en
        // Obsidian: se modela como hardBreak "suave" que se reescribe como '\n'.
        child.value.split(/\r?\n/).forEach((part, k) => {
          if (k > 0) out.push(marked({ type: 'hardBreak', attrs: { soft: true } }))
          if (part) out.push({ type: 'text', text: part, marks: marks.length ? sortMarks(marks) : undefined })
        })
        break
      }
      case 'strong':
        out.push(...inline(ctx, child.children, pushMark(marks, { type: 'bold' })))
        break
      case 'emphasis':
        out.push(...inline(ctx, child.children, pushMark(marks, { type: 'italic' })))
        break
      case 'delete':
        out.push(...inline(ctx, child.children, pushMark(marks, { type: 'strike' })))
        break
      case 'inlineCode':
        // el código conserva las marcas que lo envuelven (`[`x`](url)`, `**`x`**`)
        out.push({ type: 'text', text: child.value, marks: sortMarks([...marks, { type: 'code' }]) })
        break
      case 'link':
        out.push(
          ...inline(
            ctx,
            child.children,
            pushMark(marks, { type: 'link', attrs: { href: child.url, title: child.title ?? null } }),
          ),
        )
        break
      case 'break':
        out.push(marked({ type: 'hardBreak', attrs: { soft: false } }))
        break
      case 'image':
        out.push(
          marked({
            type: 'image',
            attrs: { src: child.url, alt: child.alt ?? null, title: child.title ?? null },
          }),
        )
        break
      case 'ofmWikilink':
        out.push(
          marked({
            type: child.embed ? 'wikiEmbed' : 'wikilink',
            attrs: { target: child.target, alias: child.alias },
          }),
        )
        break
      case 'ofmTag':
        out.push(marked({ type: 'tag', attrs: { tag: child.tag } }))
        break
      case 'ofmBlockId':
        out.push({ type: 'rawInline', attrs: { kind: 'blockId', source: `^${child.id}`, display: '' } })
        break
      case 'ofmComment':
        out.push(marked({ type: 'rawInline', attrs: { kind: 'comment', source: child.value, display: '' } }))
        break
      case 'html': {
        // HTML inline que no es <u>/<mark> (o `==` sin pareja): literal, sin escapar
        const source = (child as OfmHtml).ofmSource ?? child.value
        if (source === '==') out.push({ type: 'text', text: source, marks: marks.length ? [...marks] : undefined })
        else out.push(marked({ type: 'rawInline', attrs: { kind: 'html', source, display: '' } }))
        break
      }
      case 'inlineMath':
        out.push(
          marked({ type: 'rawInline', attrs: { kind: 'inlineMath', source: sliceOf(ctx, child), display: child.value } }),
        )
        break
      case 'footnoteReference':
        out.push(
          marked({
            type: 'rawInline',
            attrs: { kind: 'footnoteReference', source: sliceOf(ctx, child), display: child.label ?? child.identifier },
          }),
        )
        break
      default: {
        // linkReference, imageReference… → texto fuente exacto
        const source = sliceOf(ctx, child)
        if (source) out.push(marked({ type: 'rawInline', attrs: { kind: child.type, source, display: plainOf(child) } }))
        break
      }
    }
  }
  return out
}

function plainOf(node: PhrasingContent | OfmInline): string {
  if ('value' in node && typeof node.value === 'string') return node.value
  if ('children' in node && Array.isArray(node.children)) {
    return (node.children as PhrasingContent[]).map(plainOf).join('')
  }
  if ('alt' in node && typeof node.alt === 'string') return node.alt
  return ''
}

/** Nodos inline propios del Markdown de Obsidian (ver ./ofm.ts). */
export type OfmInline =
  | { type: 'ofmWikilink'; embed: boolean; target: string; alias: string | null }
  | { type: 'ofmTag'; tag: string }
  | { type: 'ofmComment'; value: string }
  | { type: 'ofmBlockId'; id: string }

/**
 * HTML inline para lo que Markdown no expresa: `<u>` → underline,
 * `<mark>` (y `==…==`, que ofm.ts traduce a estos marcadores) → highlight,
 * `<span style="color/background-color">` → textColor.
 * Colapsa pares apertura/cierre (hermanos en mdast) en grupos anidados;
 * aperturas sin cierre u otro HTML se conservan como fuente literal.
 */
interface HtmlGroup {
  readonly onyxGroup: true
  readonly tag: string
  readonly markType: 'underline' | 'highlight' | 'textColor'
  /** Color/fondo de un `<span style>` (con su etiqueta original, para reescribirla igual) */
  readonly attrs?: Record<string, unknown>
  readonly opener: PhrasingContent
  readonly children: Collapsed[]
}
type Collapsed = PhrasingContent | OfmInline | HtmlGroup

function collapseHtml(children: (PhrasingContent | OfmInline)[]): Collapsed[] {
  const root: Collapsed[] = []
  const stack: HtmlGroup[] = []
  const target = () => (stack.length > 0 ? stack[stack.length - 1].children : root)

  for (const child of children) {
    if (child.type !== 'html') {
      target().push(child)
      continue
    }
    const v = child.value.trim()
    const open = /^<(u|mark)\s*>$/i.exec(v)
    if (open) {
      const tag = open[1].toLowerCase()
      stack.push({ onyxGroup: true, tag, markType: tag === 'u' ? 'underline' : 'highlight', opener: child, children: [] })
      continue
    }
    const span = /^<span\s+style\s*=\s*"([^"]*)"\s*>$/i.exec(v)
    const color = span ? parseColorStyle(span[1]) : null
    if (color) {
      const attrs = { ...color, source: child.value }
      stack.push({ onyxGroup: true, tag: 'span', markType: 'textColor', attrs, opener: child, children: [] })
      continue
    }
    const close = /^<\/(u|mark|span)\s*>$/i.exec(v)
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
        target().push(grp)
      } else {
        target().push(child)
      }
      continue
    }
    target().push(child)
  }
  // aperturas sin cierre: su contenido se conserva y la etiqueta queda literal
  for (const grp of stack) {
    grp.children.unshift(grp.opener)
    root.push(...grp.children)
  }
  return root
}

function pushMark(marks: Mark[], mark: Mark): Mark[] {
  return [...marks, mark]
}

function toListItem(node: DocNode): DocNode {
  return node.type === 'taskItem' ? { type: 'listItem', content: node.content } : node
}
