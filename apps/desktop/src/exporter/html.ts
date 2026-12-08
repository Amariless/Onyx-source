import { getSchema } from '@tiptap/core'
import { DOMSerializer, Node as PMNode, type DOMOutputSpec } from '@tiptap/pm/model'
import DOMPurify from 'dompurify'
import { createElement } from 'react'
import {
  Dataset,
  Link,
  TEXT_COLORS,
  displayValue,
  parseBase,
  parseDql,
  runBase,
  runDql,
  type DocNode,
  type OnyxDoc,
  type Value,
} from '@onyx/format'
import type { Lang } from '@onyx/i18n'
import { editorExtensions } from '../editorExtensions'
import { ensureLanguages, languageId, languageName, lowlight } from '../codeLanguages'
import { isImageIcon, loadIconSet, loadPack, lucideName, packSvg, pascalName, type LoadedPack, type PackId, type PageIconData } from '../icons'
import { asideColor, type CalloutType } from '../callouts'
import { asset, hrefTarget, pageTarget, slug, wikiLabel, wikiTarget, type LinkEnv, type Target } from './links'
import { publicProps } from './markdown'
import { EXPORT_CSS } from './style'

/**
 * HTML de las páginas exportadas. El documento se recorre con el mismo
 * esquema del editor (los nodos normales salen como los pinta TipTap) y los
 * propios de Onyx se cambian por HTML corriente: callouts, desplegables
 * (`<details>`), cajas de código resaltadas, fórmulas (MathML, sin fuentes
 * externas), diagramas de Mermaid ya dibujados, tablas de las bases…
 */

type Html = string

// ── utilidades que hay que cargar antes (el recorrido es síncrono) ──────

export interface HtmlKit {
  lang: Lang
  /** SVG de un icono de Lucide por nombre (`Pencil`), o '' */
  lucide: (name: string) => string
  packs: Map<PackId, LoadedPack>
  katex: typeof import('katex').default | null
  /** `lenguaje\ncódigo` → SVG ya dibujado */
  diagrams: Map<string, string>
  dataset: Dataset | null
  callouts: CalloutType[]
  labels: { subpages: string; query: string; pdfFile: string }
}

const diagramKey = (lang: string, code: string) => `${lang}\n${code}`

/** Prepara lo que piden los documentos (iconos, fórmulas, diagramas, datos). */
export async function prepareKit(
  docs: OnyxDoc[],
  icons: (PageIconData | null)[],
  opts: { lang: Lang; callouts: CalloutType[]; dataset: () => Promise<Dataset>; labels: HtmlKit['labels'] },
): Promise<HtmlKit> {
  const [set, server] = await Promise.all([loadIconSet(), import('react-dom/server'), ensureLanguages()])
  const lucideCache = new Map<string, string>()
  const lucide = (name: string) => {
    let svg = lucideCache.get(name)
    if (svg === undefined) {
      const Icon = set[name]
      svg = Icon ? server.renderToStaticMarkup(createElement(Icon, { size: 18, strokeWidth: 1.8 })) : ''
      lucideCache.set(name, svg)
    }
    return svg
  }

  const codes: { lang: string; code: string }[] = []
  let math = false
  let queries = false
  const walk = (nodes: DocNode[] | undefined) => {
    for (const n of nodes ?? []) {
      if (n.type === 'codeBlock') {
        const lang = String(n.attrs?.language ?? '').toLowerCase()
        const code = (n.content ?? []).map((c) => c.text ?? '').join('')
        if (lang === 'mermaid' || lang === 'abc' || lang === 'music-abc') codes.push({ lang, code })
        if (lang === 'base' || lang === 'dataview') queries = true
      }
      if ((n.type === 'rawInline' && n.attrs?.kind === 'inlineMath') || (n.type === 'rawBlock' && n.attrs?.kind === 'math')) math = true
      walk(n.content)
    }
  }
  docs.forEach((d) => walk(d.content))

  const packs = new Map<PackId, LoadedPack>()
  for (const icon of icons) {
    const v = icon?.icon.trim() ?? ''
    const pack: PackId | null = /^Ti[A-Z0-9]/.test(v) ? 'tabler' : /^Ph[A-Z0-9]/.test(v) ? 'phosphor' : /^Si[A-Z0-9]/.test(v) ? 'simple' : null
    if (pack && !packs.has(pack)) packs.set(pack, await loadPack(pack))
  }

  const katex = math ? (await import('katex')).default : null
  const diagrams = await renderDiagrams(codes)
  const dataset = queries ? await opts.dataset().catch(() => null) : null
  return { lang: opts.lang, lucide, packs, katex, diagrams, dataset, callouts: opts.callouts, labels: opts.labels }
}

let diagramSeq = 0

async function renderDiagrams(codes: { lang: string; code: string }[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  if (!codes.length) return out
  const mermaidCodes = codes.filter((c) => c.lang === 'mermaid' && c.code.trim())
  if (mermaidCodes.length) {
    const mermaid = (await import('mermaid')).default
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, theme: 'default', fontFamily: 'inherit' })
    for (const { lang, code } of mermaidCodes) {
      const id = `onyx-export-mermaid-${++diagramSeq}`
      try {
        out.set(diagramKey(lang, code), (await mermaid.render(id, code)).svg)
      } catch {
        document.getElementById(id)?.remove()
        document.getElementById(`d${id}`)?.remove()
      }
    }
  }
  const abcCodes = codes.filter((c) => c.lang !== 'mermaid' && c.code.trim())
  if (abcCodes.length) {
    const abcjs = await import('abcjs')
    for (const { lang, code } of abcCodes) {
      // abcjs mide el texto: dibuja en un elemento del documento, fuera de la vista
      const host = document.createElement('div')
      host.style.cssText = 'position:fixed;left:-10000px;top:0;width:720px'
      document.body.appendChild(host)
      try {
        abcjs.renderAbc(host, code, { add_classes: false })
        const svg = host.querySelector('svg')
        if (svg) {
          svg.removeAttribute('style')
          out.set(diagramKey(lang, code), svg.outerHTML)
        }
      } catch {
        // sin partitura: sale como código
      } finally {
        host.remove()
      }
    }
  }
  return out
}

// ── iconos ───────────────────────────────────────────────────────────────

/** Icono de una página como HTML (SVG, imagen incrustada o el carácter tal cual). */
export function iconHtml(kit: HtmlKit, env: LinkEnv, icon: PageIconData | null, fallback = 'FileText'): Html {
  if (!icon?.icon.trim()) return fallback ? kit.lucide(fallback) : ''
  const value = icon.icon.trim()
  const color = icon.color ?? null
  if (isImageIcon(value)) {
    if (!env.fileSet.has(value)) return kit.lucide(fallback)
    return `<img src="${attr(asset(env, value, '').href)}" alt="">`
  }
  const pack = /^(Ti|Ph|Si)[A-Z0-9]/.exec(value)
  if (pack) {
    const id: PackId = pack[1] === 'Ti' ? 'tabler' : pack[1] === 'Ph' ? 'phosphor' : 'simple'
    const loaded = kit.packs.get(id)
    const key = loaded?.byPascal.get(value.slice(2))
    const entry = key ? loaded!.data[key] : null
    if (!entry) return kit.lucide(fallback)
    const tint = color ?? (id === 'simple' ? entry[2] ?? null : null)
    return packSvg(id, entry[0]).replaceAll('#000', tint ?? 'currentColor')
  }
  const name = lucideName(value)
  if (name) {
    const svg = kit.lucide(name) || kit.lucide(pascalName(name))
    if (svg) return color ? svg.replace('<svg', `<svg style="color:${attr(color)}"`) : svg
  }
  return `<span class="link-to-page-icon"${color ? ` style="color:${attr(color)}"` : ''}>${esc(value)}</span>`
}

// ── el documento ─────────────────────────────────────────────────────────

let schemaCache: ReturnType<typeof getSchema> | null = null
const schema = () => (schemaCache ??= getSchema(editorExtensions('es')))

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
export const attr = (s: string) => esc(s).replace(/"/g, '&quot;')

/** Familias de callouts de Obsidian: alias, icono de Lucide y color. */
const FAMILIES: [string[], string, string][] = [
  [['note'], 'Pencil', '#337ea9'],
  [['abstract', 'summary', 'tldr'], 'ClipboardList', '#2a9d8f'],
  [['info'], 'Info', '#337ea9'],
  [['todo'], 'CircleCheck', '#337ea9'],
  [['tip', 'hint', 'important'], 'Flame', '#2a9d8f'],
  [['success', 'check', 'done'], 'Check', '#448361'],
  [['question', 'help', 'faq'], 'CircleHelp', '#cb912f'],
  [['warning', 'caution', 'attention'], 'TriangleAlert', '#d9730d'],
  [['failure', 'fail', 'missing'], 'X', '#d44c47'],
  [['danger', 'error'], 'Zap', '#d44c47'],
  [['bug'], 'Bug', '#d44c47'],
  [['example'], 'List', '#9065b0'],
  [['quote', 'cite'], 'Quote', '#787774'],
]

function calloutLook(kit: HtmlKit, variant: string): { icon: string; color: string; title: string } {
  const v = variant.toLowerCase()
  const custom = kit.callouts.find((c) => c.id === v)
  if (custom) return { icon: kit.lucide(pascalName(custom.icon)), color: custom.color, title: custom.title ?? variant }
  const fam = FAMILIES.find(([ids]) => ids.includes(v)) ?? FAMILIES[0]
  return { icon: kit.lucide(fam[1]), color: fam[2], title: variant.charAt(0).toUpperCase() + variant.slice(1) }
}

/** Fragmento HTML suelto → nodos (saneado: es HTML del usuario, pero no debe ejecutar nada). */
function rawNodes(html: string): DocumentFragment {
  const tpl = document.createElement('template')
  tpl.innerHTML = DOMPurify.sanitize(html)
  return tpl.content
}

function el(tag: string, attrs: Record<string, string | null | undefined> = {}, html?: string): HTMLElement {
  const e = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v)
  if (html !== undefined) e.innerHTML = html
  return e
}

function highlight(code: string, lang: string | null): Html {
  const id = languageId(lang)
  try {
    if (id && lowlight.registered(id)) return hast(lowlight.highlight(id, code) as unknown as HastNode)
  } catch {
    // sin resaltado
  }
  return esc(code)
}

interface HastNode {
  type: string
  value?: string
  tagName?: string
  properties?: { className?: string[] }
  children?: HastNode[]
}

function hast(node: HastNode): Html {
  if (node.type === 'text') return esc(node.value ?? '')
  const inner = (node.children ?? []).map(hast).join('')
  if (node.type === 'element') {
    const cls = node.properties?.className?.join(' ')
    return `<${node.tagName}${cls ? ` class="${attr(cls)}"` : ''}>${inner}</${node.tagName}>`
  }
  return inner
}

function math(kit: HtmlKit, tex: string, display: boolean): Html {
  if (!kit.katex) return esc(tex)
  try {
    return kit.katex.renderToString(tex, { displayMode: display, output: 'mathml', throwOnError: false, strict: 'ignore', trust: false })
  } catch {
    return esc(tex)
  }
}

function linkOrText(target: Target, label: string, cls?: string): HTMLElement {
  if (target.kind === 'missing') return el('span', { class: 'link-missing' }, esc(label))
  const a = el('a', { href: target.href, class: cls }, esc(label))
  if (target.kind === 'external') {
    a.setAttribute('target', '_blank')
    a.setAttribute('rel', 'noopener noreferrer')
  }
  return a
}

/** Resultado de una base: tabla con sus columnas (la primera vista). */
function baseTable(kit: HtmlKit, env: LinkEnv, text: string, from: string): Html {
  if (!kit.dataset) return ''
  try {
    const result = runBase(parseBase(text), 0, kit.dataset, from)
    const head = result.columns.map((c) => `<th>${esc(c.label)}</th>`).join('')
    const rows = result.groups
      .flatMap((g) => g.rows)
      .map((r) => `<tr>${r.values.map((v) => `<td>${cell(kit, env, v)}</td>`).join('')}</tr>`)
      .join('')
    return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`
  } catch {
    return ''
  }
}

function cell(kit: HtmlKit, env: LinkEnv, v: Value): Html {
  if (v instanceof Link) {
    const out = v.path ? env.pageFile.get(v.path) : undefined
    if (v.path && out !== undefined) return linkOrText(pageTarget(env, v.path, undefined, v.label), v.label).outerHTML
    return esc(v.label)
  }
  if (Array.isArray(v)) return v.map((x) => cell(kit, env, x)).join(', ')
  return esc(displayValue(v, kit.lang === 'en' ? 'en' : 'es'))
}

function dataviewHtml(kit: HtmlKit, env: LinkEnv, source: string, from: string): Html {
  if (!kit.dataset) return ''
  try {
    const res = runDql(parseDql(source), kit.dataset, from)
    if (res.type === 'table') {
      const head = [...(res.idColumn ? [res.idColumn === 'file' ? 'File' : 'Group'] : []), ...res.headers]
      const rows = res.rows.map((r) => {
        const cells = [...(res.idColumn ? [r.id] : []), ...r.values]
        return `<tr>${cells.map((c) => `<td>${cell(kit, env, c)}</td>`).join('')}</tr>`
      })
      return `<div class="table-wrap"><table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`
    }
    if (res.type === 'list') {
      return `<ul>${res.items.map((i) => `<li>${cell(kit, env, i.id)}${i.value !== undefined ? `: ${cell(kit, env, i.value)}` : ''}</li>`).join('')}</ul>`
    }
    return `<ul data-type="taskList">${res.groups
      .flatMap((g) => g.tasks)
      .map((t) => `<li data-type="taskItem" data-checked="${t.done}"><label><input type="checkbox"${t.done ? ' checked' : ''}></label><div>${esc(t.text)}</div></li>`)
      .join('')}</ul>`
  } catch {
    return ''
  }
}

export interface RenderOpts {
  /** PDF: los desplegables salen abiertos y el código salta de línea */
  print: boolean
}

/** Cuerpo de una página (lo de dentro de `.page-body`). */
export function renderBody(kit: HtmlKit, env: LinkEnv, doc: OnyxDoc, opts: RenderOpts): Html {
  const s = schema()
  let node: PMNode
  try {
    node = PMNode.fromJSON(s, { type: 'doc', content: doc.content.length ? doc.content : [{ type: 'paragraph' }] })
  } catch {
    return `<pre>${esc(JSON.stringify(doc))}</pre>`
  }
  const from = env.page.path ?? ''
  const ids = new Map<string, number>()
  const base = DOMSerializer.fromSchema(s)
  type NodeFn = (n: PMNode) => DOMOutputSpec
  const nodes: Record<string, NodeFn> = {
    ...(base.nodes as Record<string, NodeFn>),
    heading: (n) => {
      let id = slug(n.textContent) || 'h'
      const seen = ids.get(id) ?? 0
      ids.set(id, seen + 1)
      if (seen) id = `${id}-${seen}`
      return [`h${n.attrs.level as number}`, { id }, 0]
    },
    codeBlock: (n) => {
      const lang = String(n.attrs.language ?? '').toLowerCase()
      const code = n.textContent
      const drawn = kit.diagrams.get(diagramKey(lang, code))
      if (drawn) return { dom: el('div', { class: 'diagram' }, drawn) }
      if (lang === 'base' || lang === 'dataview') {
        const table = lang === 'base' ? baseTable(kit, env, code, from) : dataviewHtml(kit, env, code, from)
        if (table) return { dom: el('div', { class: 'query' }, table) }
      }
      const fig = el('figure', { class: `code${opts.print ? ' wrap' : ''}` })
      const title = (n.attrs.title as string | null) ?? (lang ? languageName(lang) : '')
      if (title) fig.append(el('figcaption', {}, esc(title)))
      const pre = el('pre')
      pre.append(el('code', { class: `hljs${lang ? ` language-${attr(lang)}` : ''}` }, highlight(code, lang)))
      fig.append(pre)
      return { dom: fig }
    },
    callout: (n) => {
      const variant = String(n.attrs.variant ?? 'note')
      const v = variant.toLowerCase()
      const title = (n.attrs.title as string | null) ?? ''
      if (v === 'toggle') {
        const details = el('details')
        if (opts.print || n.attrs.fold !== '-') details.setAttribute('open', '')
        details.append(el('summary', {}, esc(title)))
        const body = el('div', { class: 'indented' })
        details.append(body)
        return { dom: details, contentDOM: body }
      }
      if (v === 'multi-column') {
        const cols = el('div', { class: 'columns' })
        return { dom: cols, contentDOM: cols }
      }
      if (v === 'blank' && !title) {
        const box = el('div', { class: 'callout blank' })
        return { dom: box, contentDOM: box }
      }
      const asideTone = asideColor(variant)
      if (asideTone !== undefined) {
        // destacado: el icono va en el título y no hay título que mostrar
        const box = el('aside', { class: 'callout', style: `--c:${asideTone ? TEXT_COLORS[asideTone] : '#787774'}` })
        box.append(el('div', { class: 'callout-icon is-emoji' }, iconHtml(kit, env, { icon: title || '💡', color: null }, 'Lightbulb')))
        const body = el('div', { class: 'callout-content' })
        box.append(body)
        return { dom: box, contentDOM: body }
      }
      const look = calloutLook(kit, variant)
      const aside = el('aside', { class: 'callout', style: `--c:${look.color}` })
      aside.append(el('div', { class: 'callout-icon' }, look.icon))
      const content = el('div', { class: 'callout-content' })
      content.append(el('div', { class: 'callout-title' }, esc(title || look.title)))
      const body = el('div')
      content.append(body)
      aside.append(content)
      return { dom: aside, contentDOM: body }
    },
    wikilink: (n) => {
      const target = String(n.attrs.target ?? '')
      const hit = wikiTarget(env, target, n.attrs.alias as string | null)
      return linkOrText(hit, ('label' in hit && hit.label) || wikiLabel(target, n.attrs.alias as string | null))
    },
    wikiEmbed: (n) => {
      const target = String(n.attrs.target ?? '')
      const hit = wikiTarget(env, target, n.attrs.alias as string | null)
      const label = ('label' in hit && hit.label) || wikiLabel(target, n.attrs.alias as string | null)
      return mediaOrLink(kit, hit, label, n.attrs.alias as string | null)
    },
    image: (n) => {
      const src = String(n.attrs.src ?? '')
      const alt = String(n.attrs.alt ?? '')
      const hit = hrefTarget(env, src, alt)
      if (hit.kind === 'external') {
        const box = el('span', { class: 'image' })
        box.append(el('img', { src: hit.href, alt }))
        return box
      }
      return mediaOrLink(kit, hit, alt || src.split('/').pop() || src, null, n.attrs.width as number | null)
    },
    embed: (n) => {
      const path = String(n.attrs.path ?? '')
      return mediaOrLink(kit, hrefTarget(env, path), path.split('/').pop() ?? path, null)
    },
    tag: (n) => el('span', { class: 'tag' }, esc(`#${String(n.attrs.tag ?? '')}`)),
    rawInline: (n) => {
      const kind = String(n.attrs.kind)
      const source = String(n.attrs.source ?? '')
      if (kind === 'inlineMath') return el('span', { class: 'math' }, math(kit, String(n.attrs.display || source.replace(/^\$+|\$+$/g, '')), false))
      if (kind === 'footnoteReference') return el('sup', { class: 'footnote' }, esc(String(n.attrs.display ?? '')))
      if (kind === 'html') {
        const span = el('span')
        span.append(rawNodes(source))
        return span
      }
      if (kind === 'comment' || kind === 'blockId') return el('span')
      return el('span', {}, esc(String(n.attrs.display || source)))
    },
    rawBlock: (n) => {
      const kind = String(n.attrs.kind)
      const source = String(n.attrs.source ?? '')
      if (kind === 'math') return el('div', { class: 'math-block' }, math(kit, source.replace(/^\s*\$\$|\$\$\s*$/g, '').trim(), true))
      if (kind === 'html') {
        const div = el('div')
        div.append(rawNodes(source))
        return div
      }
      if (kind === 'comment') return el('div')
      if (kind === 'footnoteDefinition') {
        const m = /^\[\^([^\]]+)\]:\s*([\s\S]*)$/.exec(source)
        return el('p', { class: 'footnote-def' }, `<sup>${esc(m?.[1] ?? '')}</sup> ${esc(m?.[2] ?? source)}`)
      }
      return el('pre', {}, esc(source))
    },
    onyxBlock: (n) => {
      const data = n.attrs.data as { html?: unknown } | undefined
      if (n.attrs.kind === 'html' && typeof data?.html === 'string') {
        const div = el('div')
        div.append(rawNodes(data.html))
        return div
      }
      return el('div')
    },
    table: () => {
      const wrap = el('div', { class: 'table-wrap' })
      const table = el('table')
      const body = el('tbody')
      table.append(body)
      wrap.append(table)
      return { dom: wrap, contentDOM: body }
    },
  }
  type MarkFn = (m: import('@tiptap/pm/model').Mark, inline: boolean) => DOMOutputSpec
  const marks: Record<string, MarkFn> = {
    ...(base.marks as Record<string, MarkFn>),
    link: (m) => {
      const hit = hrefTarget(env, String(m.attrs.href ?? ''))
      if (hit.kind === 'missing') return ['span', { class: 'link-missing' }, 0]
      return hit.kind === 'external' ? ['a', { href: hit.href, target: '_blank', rel: 'noopener noreferrer' }, 0] : ['a', { href: hit.href }, 0]
    },
    textColor: (m) => {
      const style = [m.attrs.color ? `color:${m.attrs.color as string}` : '', m.attrs.bg ? `background-color:${m.attrs.bg as string};border-radius:3px` : '']
        .filter(Boolean)
        .join(';')
      return ['span', style ? { style } : {}, 0]
    },
  }
  const serializer = new DOMSerializer(nodes as never, marks as never)
  const holder = document.createElement('div')
  holder.append(serializer.serializeFragment(node.content, { document }))
  // columnas: cada callout hijo de `.columns` es una columna
  holder.querySelectorAll('.columns > aside.callout, .columns > .callout.blank').forEach((c) => c.classList.add('column'))
  return holder.innerHTML
}

/**
 * Un adjunto incrustado: imagen, audio, vídeo o enlace a la página o al
 * archivo. Son nodos en línea (van dentro de un párrafo): nada de bloques.
 */
function mediaOrLink(kit: HtmlKit, hit: Target, label: string, caption: string | null, width?: number | null): HTMLElement {
  if (hit.kind === 'asset') {
    if (hit.type === 'image') {
      const box = el('span', { class: 'image' })
      box.append(el('img', { src: hit.href, alt: label, style: width ? `width:${width}px` : null }))
      if (caption) box.append(el('span', { class: 'caption' }, esc(caption)))
      return box
    }
    if (hit.type === 'audio') return el('audio', { controls: '', src: hit.href, preload: 'metadata' })
    if (hit.type === 'video') return el('video', { controls: '', src: hit.href, preload: 'metadata' })
    return el('a', { class: 'file', href: hit.href }, `${kit.lucide(hit.type === 'pdf' ? 'FileText' : 'Paperclip')}${esc(label)}`)
  }
  if (hit.kind === 'page') return el('a', { class: 'link-to-page', href: hit.href }, `${kit.lucide('FileText')}${esc(label)}`)
  return linkOrText(hit, label)
}

// ── página completa ──────────────────────────────────────────────────────

export interface PageParts {
  title: string
  icon: PageIconData | null
  frontmatter: Record<string, unknown>
  /** Portada: imagen ya resuelta (`src`) o un fondo CSS */
  cover: { src: string; y: number } | { css: string } | null
  body: Html
  /** Subpáginas que el texto no enlaza: [título, enlace, icono] */
  children: [string, string, Html][]
  /** Ancla de la página (en el PDF, para los enlaces entre páginas) */
  anchor?: string
}

function propValue(v: unknown): Html {
  if (v === null || v === undefined) return ''
  if (Array.isArray(v)) return v.map(propValue).join(', ')
  if (typeof v === 'object') return esc(JSON.stringify(v))
  const s = String(v)
  const wiki = /^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/.exec(s)
  return esc(wiki ? wikiLabel(wiki[1], wiki[2]) : s)
}

/** `<article>` de una página: portada, icono, título, propiedades, cuerpo y subpáginas. */
export function pageArticle(kit: HtmlKit, env: LinkEnv, p: PageParts): Html {
  const props = Object.entries(publicProps(p.frontmatter))
  const cover = !p.cover
    ? ''
    : 'src' in p.cover
      ? `<div class="cover"><img src="${attr(p.cover.src)}" alt="" style="object-position:center ${Math.round(p.cover.y * 100)}%"></div>`
      : `<div class="cover" style="background:${attr(p.cover.css)}"></div>`
  const icon = p.icon ? `<div class="page-icon">${iconHtml(kit, env, p.icon, '')}</div>` : ''
  const table = props.length
    ? `<table class="properties"><tbody>${props.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${propValue(v)}</td></tr>`).join('')}</tbody></table>`
    : ''
  const subpages = p.children.length
    ? `<nav class="subpages"><h2>${esc(kit.labels.subpages)}</h2><ul>${p.children
        .map(([name, href, ic]) => `<li><a class="link-to-page" href="${attr(href)}">${ic}${esc(name)}</a></li>`)
        .join('')}</ul></nav>`
    : ''
  const id = p.anchor ? ` id="${attr(p.anchor)}"` : ''
  return `<article class="page"${id}>${cover}<header>${icon}<h1 class="page-title">${esc(p.title)}</h1>${table}</header><div class="page-body">${p.body}</div>${subpages}</article>`
}

/** Documento HTML completo con los estilos dentro. */
export function htmlDocument(title: string, articles: Html[], lang: Lang): Html {
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Onyx">
<title>${esc(title)}</title>
<style>${EXPORT_CSS}</style>
</head>
<body>
${articles.join('\n')}
</body>
</html>
`
}

export { baseTable }
