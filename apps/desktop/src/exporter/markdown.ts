import { frontmatterBlock, parseMarkdown, serializeMarkdown, type DocNode, type Mark } from '@onyx/format'
import { hrefTarget, wikiLabel, wikiTarget, type LinkEnv, type Target } from './links'

/**
 * Markdown para llevar a otra app: el de Onyx (Obsidian) sin lo que solo
 * entiende Obsidian. Los `[[enlaces]]` pasan a enlaces normales con la ruta
 * del archivo exportado, las imágenes apuntan a su copia junto a la página,
 * los desplegables son `<details>` (GitHub los muestra) y los comentarios
 * `%% … %%` no salen. El título va arriba como `# Título`, como en Notion.
 */

/** Propiedades internas de Onyx (icono, portada, tablero): no salen. */
export const INTERNAL_PROPS = new Set(['icon', 'iconColor', 'banner', 'banner_y', 'kanban-plugin', 'cssclasses'])

export function publicProps(frontmatter: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(frontmatter).filter(([k]) => !INTERNAL_PROPS.has(k)))
}

const text = (value: string, marks?: Mark[]): DocNode => ({ type: 'text', text: value, ...(marks?.length ? { marks } : {}) })
const linked = (value: string, href: string, marks: Mark[] = []): DocNode =>
  text(value, [{ type: 'link', attrs: { href } }, ...marks.filter((m) => m.type !== 'link')])

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Un `[[enlace]]` o `![[incrustado]]` como Markdown estándar. */
function wikiNode(env: LinkEnv, node: DocNode, embed: boolean): DocNode {
  const target = String(node.attrs?.target ?? '')
  const alias = (node.attrs?.alias as string | null | undefined) ?? null
  const hit = wikiTarget(env, target, alias)
  return targetNode(hit, ('label' in hit && hit.label) || wikiLabel(target, alias), embed, node.marks)
}

function targetNode(hit: Target, label: string, embed: boolean, marks?: Mark[]): DocNode {
  switch (hit.kind) {
    case 'asset':
      // las imágenes se ven; el resto de adjuntos es un enlace a su copia
      return embed && hit.type === 'image'
        ? { type: 'image', attrs: { src: hit.href, alt: label, title: null } }
        : linked(label, hit.href, marks)
    case 'missing':
      return text(label, marks)
    default:
      return linked(label, hit.href, marks)
  }
}

/** Contenido inline: enlaces e imágenes con su ruta en el resultado. */
function inline(env: LinkEnv, nodes: DocNode[]): DocNode[] {
  const out: DocNode[] = []
  for (const node of nodes) {
    if (node.type === 'wikilink') out.push(wikiNode(env, node, false))
    else if (node.type === 'wikiEmbed') out.push(wikiNode(env, node, true))
    else if (node.type === 'rawInline' && node.attrs?.kind === 'comment') continue
    else if (node.type === 'image') {
      const src = String(node.attrs?.src ?? '')
      const hit = hrefTarget(env, src, String(node.attrs?.alt ?? ''))
      out.push(hit.kind === 'asset' || hit.kind === 'page' ? { ...node, attrs: { ...node.attrs, src: hit.href } } : node)
    } else if (node.type === 'text' && node.marks?.some((m) => m.type === 'link')) {
      const link = node.marks.find((m) => m.type === 'link')!
      const hit = hrefTarget(env, String(link.attrs?.href ?? ''), node.text)
      if (hit.kind === 'external') out.push(node)
      else if (hit.kind === 'missing') out.push(text(node.text ?? '', node.marks.filter((m) => m.type !== 'link')))
      else out.push(linked(node.text ?? '', hit.href, node.marks))
    } else out.push(node)
  }
  return out
}

function blocks(env: LinkEnv, nodes: DocNode[]): DocNode[] {
  const out: DocNode[] = []
  for (const node of nodes) {
    if (node.type === 'rawBlock' && node.attrs?.kind === 'comment') continue
    if (node.type === 'callout' && String(node.attrs?.variant ?? '').toLowerCase() === 'toggle') {
      const title = String(node.attrs?.title ?? '')
      const open = node.attrs?.fold === '-' ? '' : ' open'
      out.push({ type: 'rawBlock', attrs: { kind: 'html', source: `<details${open}>\n<summary>${escapeHtml(title)}</summary>` } })
      out.push(...blocks(env, node.content ?? []))
      out.push({ type: 'rawBlock', attrs: { kind: 'html', source: '</details>' } })
      continue
    }
    if (node.type === 'embed') {
      const hit = hrefTarget(env, String(node.attrs?.path ?? ''))
      out.push({ type: 'paragraph', content: [targetNode(hit, String(node.attrs?.path ?? '').split('/').pop() ?? '', true)] })
      continue
    }
    if (node.type === 'codeBlock') {
      // el ancho de la caja es cosa de Onyx
      const { width: _width, ...attrs } = node.attrs ?? {}
      out.push({ ...node, attrs })
      continue
    }
    const content = node.content
    if (!content) out.push(node)
    else if (content.some((c) => c.type === 'text' || isInlineNode(c))) out.push({ ...node, content: inline(env, content) })
    else out.push({ ...node, content: blocks(env, content) })
  }
  return out
}

const INLINE = new Set(['text', 'wikilink', 'wikiEmbed', 'image', 'hardBreak', 'tag', 'rawInline'])
const isInlineNode = (n: DocNode) => INLINE.has(n.type)

/** Páginas hijas para la lista del final: [título, enlace]. */
export type ChildLink = [string, string]

/**
 * El Markdown exportado de una nota: `# Título`, sus propiedades (si tiene)
 * y el cuerpo; al final, las subpáginas que el texto no enlaza ya.
 */
export function exportMarkdown(
  env: LinkEnv,
  title: string,
  frontmatter: Record<string, unknown>,
  body: string,
  children: ChildLink[],
  subpagesLabel: string,
): string {
  const doc = parseMarkdown(body)
  const content = blocks(env, doc.content)
  let md = serializeMarkdown({ type: 'doc', content }).trim()
  const pending = children.filter(([, href]) => !md.includes(`](${href})`))
  if (pending.length) {
    const list = pending.map(([name, href]) => `- [${name.replace(/[[\]]/g, '\\$&')}](${href})`).join('\n')
    md = `${md}${md ? '\n\n' : ''}## ${subpagesLabel}\n\n${list}`
  }
  const head = frontmatterBlock(publicProps(frontmatter))
  return `${head}# ${title}\n${md ? `\n${md}\n` : ''}`
}

/** CSV (como el de Notion para las bases de datos): cabecera y filas. */
export function toCsv(rows: readonly (readonly string[])[]): string {
  const cell = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
  // BOM: Excel abre bien los acentos
  return `\uFEFF${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`
}
