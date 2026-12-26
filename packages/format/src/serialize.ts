import type { BlockContent, List, ListItem, PhrasingContent, Root, RootContent, TableCell, TableRow } from 'mdast'
import { unified } from 'unified'
import remarkStringify from 'remark-stringify'
import remarkGfm from 'remark-gfm'
import { colorSpan, parseColorStyle, type ColorStyle } from './colors'
import { parseWithBlocks } from './parse'
import { MARK_ORDER, type DocNode, type Mark, type OnyxDoc } from './types'

/**
 * Documento Onyx → Markdown.
 *
 * Sin `source`, produce la forma canónica completa. Con `source` (el texto
 * leído de disco), aplica **diff mínimo**: los bloques que no cambiaron se
 * reescriben con su texto original byte a byte (estilo, espacios, CRLF…) y
 * solo los editados se serializan de nuevo. Así una edición pequeña produce
 * un diff pequeño en git y nunca "reformatea" notas creadas en otras apps.
 */
export function serializeMarkdown(doc: OnyxDoc, source?: MarkdownSource): string {
  if (source) return saveMarkdown(doc, source).md
  return joinFresh((doc.content ?? []).filter((n) => !isEmptyParagraph(n)))
}

/**
 * Como `serializeMarkdown` con `source`, y además la fuente de lo que sale:
 * sirve para el siguiente guardado sin volver a leer el archivo entero (en
 * una nota de 10 MB, leerlo costaba segundos en cada autoguardado).
 */
export function saveMarkdown(doc: OnyxDoc, source: MarkdownSource): { md: string; source: MarkdownSource } {
  const nodes = (doc.content ?? []).filter((n) => !isEmptyParagraph(n))
  const { md, blocks } = serializeWithSource(nodes, source)
  return { md, source: { md, blocks, cache: source.cache } }
}

/** Texto original de una nota + sus bloques, para el diff mínimo. */
export interface MarkdownSource {
  md: string
  /**
   * Cada bloque: dónde está en `md`, su JSON (el del documento que lo
   * produjo) y su clave canónica, que se calcula solo cuando hace falta:
   * un bloque con el mismo JSON es el mismo bloque sin calcularla.
   */
  blocks: { start: number; end: number; json: string; key?: string }[]
  /** Caché JSON del bloque → clave, para que el autoguardado sea barato. */
  cache?: Map<string, string>
}

/** Abre Markdown para editar: documento + fuente para guardar con diff mínimo. */
export function openMarkdown(md: string): { doc: OnyxDoc; source: MarkdownSource } {
  const { doc, blocks } = parseWithBlocks(md)
  return {
    doc,
    source: {
      md,
      blocks: blocks.map((b) => ({ start: b.start, end: b.end, json: JSON.stringify(b.node) })),
    },
  }
}

// ── diff mínimo ─────────────────────────────────────────────────────────────

function serializeWithSource(nodes: DocNode[], source: MarkdownSource): { md: string; blocks: MarkdownSource['blocks'] } {
  const { md, blocks } = source
  const crlf = md.includes('\r\n')
  const eol = (s: string) => (crlf ? s.replace(/\r?\n/g, '\r\n') : s)
  const cache = (source.cache ??= new Map())
  // la caché crece con lo editado; se vacía cuando ya dobla lo que ocupa la nota
  if (cache.size > Math.max(5000, 2 * (nodes.length + blocks.length))) cache.clear()
  const keyOf = (json: string, node: () => DocNode) => {
    let key = cache.get(json)
    if (key === undefined) {
      key = blockKey(node())
      cache.set(json, key)
    }
    return key
  }
  const jsons = nodes.map((node) => JSON.stringify(node))
  const keys: (string | undefined)[] = new Array(nodes.length)
  const newKey = (j: number) => (keys[j] ??= keyOf(jsons[j], () => nodes[j]))
  const origKey = (i: number) => (blocks[i].key ??= keyOf(blocks[i].json, () => JSON.parse(blocks[i].json) as DocNode))
  const match = alignBlocks(blocks.length, nodes.length, (i, j) => blocks[i].json === jsons[j] || origKey(i) === newKey(j), origKey, newKey)

  const replaced = pairReplaced(match, blocks.length)

  const out: string[] = []
  const written: MarkdownSource['blocks'] = []
  let length = 0
  const push = (text: string) => {
    out.push(text)
    length += text.length
  }
  // el último bloque escrito (uno que sale en blanco no se escribe)
  let prevOrig = -1
  let prevText = ''
  let prevNode: DocNode | undefined
  nodes.forEach((node, j) => {
    let i = match[j]
    let text = i !== -1 ? md.slice(blocks[i].start, blocks[i].end) : ''
    // dos listas originales que quedan juntas con el mismo marcador se
    // fusionarían al releer: la segunda se reescribe con otro marcador
    const consecutive = i !== -1 && prevOrig !== -1 && i === prevOrig + 1
    if (i !== -1 && prevNode && !consecutive && sameListMarker(prevNode, prevText, node, text)) {
      i = -1
      match[j] = -1
    }
    // un bloque de código con sangría que queda detrás de otro bloque que no
    // era el suyo (una lista, una nota al pie) pasaría a ser parte de él al
    // releer: se reescribe con vallas
    if (i !== -1 && prevNode && !consecutive && /^( {4}|\t)/.test(text)) {
      i = -1
      match[j] = -1
    }
    if (i === -1) {
      // un bloque editado conserva el estilo de su versión original
      const was = replaced.get(j)
      const style = was !== undefined ? styleOf(md.slice(blocks[was].start, blocks[was].end)) : {}
      // saltos de línea al principio o al final (un párrafo que empieza con
      // uno) no son parte del bloque al releer: la fuente quedaría desfasada
      text = eol(serializeBlock(node, { ...style, ...pickMarkers(node, prevText, prevNode, style) }).replace(/^\n+|\n+$/g, ''))
      // y lo que sale en blanco (un párrafo con solo un salto de línea…) no
      // es un bloque: no se escribe
      if (/^[ \t\r\n]*$/.test(text)) return
    }
    if (!prevNode) {
      if (i === 0) push(md.slice(0, blocks[0].start))
    } else if (i !== -1 && prevOrig !== -1 && i === prevOrig + 1) {
      push(md.slice(blocks[prevOrig].end, blocks[i].start))
    } else {
      push(eol('\n\n'))
    }
    // un bloque nuevo con una línea en blanco dentro (dos Mayús+Intro
    // seguidos) al releerlo son varios: la fuente apunta a cada uno
    const parts = i === -1 && /\n[ \t]*\r?\n/.test(text) ? parseWithBlocks(text).blocks : null
    if (parts && parts.length !== 1) {
      for (const b of parts) written.push({ start: length + b.start, end: length + b.end, json: JSON.stringify(b.node) })
    } else {
      written.push({ start: length, end: length + text.length, json: jsons[j], key: keys[j] ?? (i !== -1 ? blocks[i].key : undefined) })
    }
    push(text)
    prevOrig = i
    prevText = text
    prevNode = node
  })

  if (!prevNode) return { md: '', blocks: [] }
  push(prevOrig === blocks.length - 1 && prevOrig !== -1 ? md.slice(blocks[prevOrig].end) : eol('\n'))
  return { md: out.join(''), blocks: written }
}

/**
 * Tramo central (bloques originales × nuevos) a partir del cual el emparejado
 * óptimo (cuadrático) se cambia por uno lineal. Se puede cambiar solo para
 * que las pruebas pasen por las dos ramas.
 */
export const alignLimits = { lcs: 1_000_000 }

/**
 * Empareja bloques nuevos con originales (subsecuencia común más larga, tras
 * recortar prefijo/sufijo comunes). Devuelve, por bloque nuevo, el índice del
 * original idéntico o -1.
 */
function alignBlocks(
  origCount: number,
  nextCount: number,
  same: (i: number, j: number) => boolean,
  origKey: (i: number) => string,
  nextKey: (j: number) => string,
): number[] {
  const match = new Array<number>(nextCount).fill(-1)
  let pre = 0
  while (pre < origCount && pre < nextCount && same(pre, pre)) {
    match[pre] = pre
    pre++
  }
  let suf = 0
  while (suf < origCount - pre && suf < nextCount - pre && same(origCount - 1 - suf, nextCount - 1 - suf)) {
    match[nextCount - 1 - suf] = origCount - 1 - suf
    suf++
  }
  const a = origCount - pre - suf
  const b = nextCount - pre - suf
  if (a === 0 || b === 0) return match
  if (a * b > alignLimits.lcs) {
    // tramo enorme (p. ej. se tocaron el primer y el último bloque de una nota
    // de miles): la tabla no cabría en memoria. Cada bloque nuevo, por orden,
    // con el siguiente original igual que quede
    const where = new Map<string, number[]>()
    for (let x = a - 1; x >= 0; x--) {
      const key = origKey(pre + x)
      const list = where.get(key)
      if (list) list.push(pre + x)
      else where.set(key, [pre + x])
    }
    let last = -1
    for (let y = 0; y < b; y++) {
      const list = where.get(nextKey(pre + y))
      while (list?.length && list[list.length - 1] <= last) list.pop()
      if (list?.length) match[pre + y] = last = list.pop()!
    }
    return match
  }
  // LCS clásico sobre el tramo central
  const eq = (x: number, y: number) => same(pre + x, pre + y)
  const dp: number[][] = Array.from({ length: a + 1 }, () => new Array<number>(b + 1).fill(0))
  for (let x = a - 1; x >= 0; x--) {
    for (let y = b - 1; y >= 0; y--) {
      dp[x][y] = eq(x, y) ? dp[x + 1][y + 1] + 1 : Math.max(dp[x + 1][y], dp[x][y + 1])
    }
  }
  let x = 0
  let y = 0
  while (x < a && y < b) {
    if (eq(x, y)) {
      match[pre + y] = pre + x
      x++
      y++
    } else if (dp[x + 1][y] >= dp[x][y + 1]) {
      x++
    } else {
      y++
    }
  }
  return match
}

/**
 * Dos listas seguidas del mismo tipo separadas por línea en blanco se
 * fusionarían al releer. Como CommonMark, se evita con un marcador distinto
 * al de la lista anterior; si la siguiente es original y choca, se reescribe
 * a su vez (en cadena), así nunca quedan dos vecinas con el mismo marcador.
 */
function pickMarkers(node: DocNode, prevText: string, prevNode: DocNode | undefined, style: Markers = {}): Markers {
  if (!isList(node)) return {}
  const ordered = node.type === 'orderedList'
  const sameKind = prevNode && isList(prevNode) && (prevNode.type === 'orderedList') === ordered
  const used = sameKind ? listMarker(prevText) : undefined
  if (ordered) {
    const want = style.bulletOrdered ?? '.'
    return { bulletOrdered: used === want ? (want === '.' ? ')' : '.') : want }
  }
  const want = style.bullet ?? '-'
  return { bullet: used === want ? (want === '-' ? '*' : '-') : want }
}

/**
 * Bloques nuevos que sustituyen a originales (se editó un bloque): en cada
 * hueco entre bloques intactos, el k-ésimo nuevo ↔ el k-ésimo original.
 */
function pairReplaced(match: number[], origCount: number): Map<number, number> {
  const pairs = new Map<number, number>()
  let lastOrig = -1
  let pending: number[] = []
  const flush = (nextOrig: number) => {
    pending.forEach((j, k) => {
      const orig = lastOrig + 1 + k
      if (orig < nextOrig) pairs.set(j, orig)
    })
    pending = []
  }
  match.forEach((i, j) => {
    if (i === -1) {
      pending.push(j)
    } else {
      flush(i)
      lastOrig = i
    }
  })
  flush(origCount)
  return pairs
}

function listMarker(text: string): string | undefined {
  return /^\s*(?:\d+([.)])|([-*+]))/.exec(text)?.slice(1).find(Boolean)
}

function sameListMarker(prev: DocNode, prevText: string, node: DocNode, text: string): boolean {
  if (!isList(prev) || !isList(node)) return false
  if ((prev.type === 'orderedList') !== (node.type === 'orderedList')) return false
  return listMarker(prevText) === listMarker(text)
}

function isList(node: DocNode): boolean {
  return node.type === 'bulletList' || node.type === 'orderedList' || node.type === 'taskList'
}

/**
 * Un párrafo sin nada, o solo con espacios y saltos de línea (escribir un
 * espacio en una línea vacía): en Markdown es una línea en blanco, así que no se escribe. Si se
 * escribiera, quedaría una línea en blanco de más y un bloque que al releer
 * el archivo no existe.
 */
function isEmptyParagraph(node: DocNode): boolean {
  return (
    node.type === 'paragraph' &&
    (node.content ?? []).every((c) => (c.type === 'text' && /^[ \t\r\n]*$/.test(c.text ?? '')) || (c.type === 'hardBreak' && c.attrs?.soft === true))
  )
}

// ── serialización de bloques ───────────────────────────────────────────────

/** Estilo de escritura de un bloque (se hereda del original al reescribirlo). */
interface Markers {
  bullet?: '-' | '*' | '+'
  bulletOrdered?: '.' | ')'
  emphasis?: '*' | '_'
  strong?: '*' | '_'
  fence?: '`' | '~'
}

/** Estilo que usaba el autor en un bloque original. */
function styleOf(text: string): Markers {
  const style: Markers = {}
  const marker = listMarker(text)
  if (marker === '*' || marker === '+' || marker === '-') style.bullet = marker
  if (marker === ')' || marker === '.') style.bulletOrdered = marker
  if (/__[^_\s]/.test(text) && !/\*\*[^*\s]/.test(text)) style.strong = '_'
  if (/(^|[^_\w])_[^_\s][^_]*_(?!\w)/.test(text.replace(/__/g, '')) && !/(^|[^*])\*[^*\s]/.test(text.replace(/\*\*/g, '')))
    style.emphasis = '_'
  if (/^\s*~~~/m.test(text)) style.fence = '~'
  return style
}

/** Clave de igualdad de un bloque: su Markdown canónico. */
function blockKey(node: DocNode): string {
  return serializeBlock(node, {})
}

function serializeBlock(node: DocNode, markers: Markers): string {
  const tree = { type: 'root', children: [nodeToBlock(node)] } as Root
  return stringify(tree, markers).replace(/\n+$/, '')
}

function joinFresh(nodes: DocNode[]): string {
  const tree = { type: 'root', children: nodes.map(nodeToBlock) } as Root
  return nodes.length === 0 ? '' : stringify(tree, {})
}

const processors = new Map<string, ReturnType<typeof makeProcessor>>()

function makeProcessor(markers: Markers) {
  return unified()
    .use(remarkGfm)
    .use(remarkStringify, {
      bullet: markers.bullet ?? '-',
      bulletOrdered: markers.bulletOrdered ?? '.',
      emphasis: markers.emphasis ?? '*',
      strong: markers.strong ?? '*',
      fence: markers.fence ?? '`',
      fences: true,
      listItemIndent: 'one',
      rule: '-',
      // un `#` de texto que se leería como etiqueta va escapado (`\#FF5733`):
      // si fuera una etiqueta sería un nodo `tag`, no texto
      unsafe: [
        { character: '#', before: '[\\s(]', after: '[^\\s#]', inConstruct: 'phrasing' },
        { character: '#', atBreak: true, after: '[^\\s#]', inConstruct: 'phrasing' },
      ],
    })
    .freeze()
}

function stringify(tree: Root, markers: Markers): string {
  const id = [markers.bullet, markers.bulletOrdered, markers.emphasis, markers.strong, markers.fence].map((m) => m ?? '').join('|')
  let proc = processors.get(id)
  if (!proc) {
    proc = makeProcessor(markers)
    processors.set(id, proc)
  }
  const out = proc.stringify(tree)
  return out.includes('[!') ? tightCallouts(out) : out
}

/**
 * Callouts como los escribe Obsidian: el contenido va justo debajo de la
 * línea `> [!tipo] Título`, sin la línea `>` vacía que pone remark entre el
 * marcador y el primer bloque.
 */
function tightCallouts(md: string): string {
  return md.replace(/^((?:> ?)*> )(\[![^\]\n]+\][^\n]*)\n((?:> ?)*>)[ \t]*\n/gm, (all, prefix: string, marker: string, blank: string) =>
    blank === prefix.trimEnd() ? `${prefix}${marker}\n` : all,
  )
}

const raw = (value: string) => ({ type: 'html', value }) as RootContent & BlockContent & PhrasingContent

function nodeToBlock(node: DocNode): BlockContent {
  switch (node.type) {
    case 'heading':
      // un título Markdown ocupa una sola línea: los saltos pasan a espacio
      return {
        type: 'heading',
        depth: ((node.attrs?.level as number | undefined) ?? 1) as 1 | 2 | 3 | 4 | 5 | 6,
        children: inlineToMdast(replaceBreaks(node.content ?? [], { type: 'text', text: ' ' })),
      }
    case 'paragraph':
      return { type: 'paragraph', children: inlineToMdast(node.content ?? []) }
    case 'codeBlock': {
      const lang = (node.attrs?.language as string | null | undefined) ?? null
      const title = node.attrs?.title as string | null | undefined
      const rest = (node.attrs?.meta as string | null | undefined) ?? ''
      const width = node.attrs?.width as number | null | undefined
      const meta = [rest, title ? `title="${title.replaceAll('"', "'")}"` : '', width ? `width=${Math.round(width)}` : '']
        .filter(Boolean)
        .join(' ')
      return { type: 'code', lang, meta: meta || null, value: textOf(node.content ?? []) }
    }
    case 'callout': {
      const variant = String(node.attrs?.variant ?? 'note')
      const fold = (node.attrs?.fold as string | null | undefined) ?? ''
      const title = (node.attrs?.title as string | null | undefined) ?? ''
      const marker = `[!${variant}]${fold}${title ? ` ${title}` : ''}`
      const children = (node.content ?? []).filter((n) => !isEmptyParagraph(n)).map(nodeToBlock)
      // El marcador va como html crudo: remark no debe escapar el '['.
      children.unshift({ type: 'paragraph', children: [raw(marker)] })
      return { type: 'blockquote', children } as BlockContent
    }
    case 'onyxBlock': {
      const attrs = node.attrs as { kind?: string; data?: { html?: unknown } } | undefined
      if (attrs?.kind === 'html' && typeof attrs.data?.html === 'string') return raw(attrs.data.html)
      return { type: 'code', lang: 'onyx', value: JSON.stringify(node.attrs ?? {}, null, 2) }
    }
    case 'rawBlock':
      return raw(String(node.attrs?.source ?? ''))
    case 'embed': {
      // formato antiguo (```onyx embed) → Markdown estándar, visible en GitHub y Obsidian
      const path = String(node.attrs?.path ?? '')
      const name = decodeURI(path.split('/').pop() ?? path)
      const embeddable = ['images', 'image', 'audio', 'video'].includes(String(node.attrs?.type)) || /\.pdf$/i.test(path)
      return {
        type: 'paragraph',
        children: [
          embeddable
            ? { type: 'image', url: path, alt: name, title: null }
            : { type: 'link', url: path, title: null, children: [{ type: 'text', value: name }] },
        ],
      }
    }
    case 'table':
      return tableToMdast(node)
    case 'bulletList':
      return listToMdast(node, false)
    case 'orderedList':
      return listToMdast(node, true)
    case 'taskList':
      return listToMdast(node, false, true)
    case 'blockquote':
      return { type: 'blockquote', children: (node.content ?? []).map(nodeToBlock) }
    case 'horizontalRule':
      return { type: 'thematicBreak' }
    default:
      return { type: 'paragraph', children: inlineToMdast(node.content ?? []) }
  }
}

function tableToMdast(node: DocNode): BlockContent {
  const rows: TableRow[] = (node.content ?? []).map((row) => ({
    type: 'tableRow',
    children: (row.content ?? []).map(
      (cell): TableCell => ({
        type: 'tableCell',
        // GFM solo admite contenido inline por celda: los párrafos se unen con <br>
        children: (cell.content ?? []).flatMap((block, k) => [
          ...(k > 0 ? [raw('<br>')] : []),
          ...inlineToMdast(replaceBreaks(block.content ?? [], { type: 'rawInline', attrs: { source: '<br>' } })),
        ]),
      }),
    ),
  }))
  const align = (node.attrs?.align as ('left' | 'right' | 'center' | null)[] | null | undefined) ?? null
  return { type: 'table', align, children: rows }
}

/** Sustituye los saltos de línea (donde Markdown no los admite). */
function replaceBreaks(nodes: DocNode[], by: DocNode): DocNode[] {
  return nodes.map((n) => (n.type === 'hardBreak' ? by : n))
}

function listToMdast(node: DocNode, ordered: boolean, tasks = false): List {
  const children: ListItem[] = (node.content ?? []).map((item) => {
    const blocks = (item.content ?? []).map(nodeToBlock)
    if (item.type === 'taskItem' || tasks) {
      return { type: 'listItem', checked: item.attrs?.checked === true, spread: false, children: blocks }
    }
    return { type: 'listItem', spread: false, children: blocks }
  })
  const list: List = { type: 'list', ordered, spread: false, children }
  if (ordered) list.start = (node.attrs?.start as number | null | undefined) ?? 1
  return list
}


interface Frame {
  mark: Mark
  children: PhrasingContent[]
}

/**
 * TipTap guarda las marcas planas en cada nodo de texto; Markdown las anida.
 * Se reconstruye el árbol con una pila de marcas abiertas: los nodos vecinos
 * que comparten marcas quedan dentro del mismo `**…**`/`==…==` (nunca
 * `==a====b==`, que sería ambiguo al releer).
 */
function inlineToMdast(input: DocNode[]): PhrasingContent[] {
  const nodes = trimLineEdges(input)
  const root: PhrasingContent[] = []
  const stack: Frame[] = []
  const top = () => (stack.length > 0 ? stack[stack.length - 1].children : root)
  const closeTo = (depth: number) => {
    while (stack.length > depth) {
      const frame = stack.pop()!
      top().push(...wrap(frame.mark, frame.children))
    }
  }

  for (const node of nodes) {
    const leaf = leafOf(node)
    if (!leaf) continue
    const marks = (node.marks ?? [])
      .filter((m) => m.type !== 'code' && MARK_ORDER.includes(m.type))
      .sort((a, b) => MARK_ORDER.indexOf(a.type) - MARK_ORDER.indexOf(b.type))
    let k = 0
    while (k < stack.length && k < marks.length && sameMark(stack[k].mark, marks[k])) k++
    closeTo(k)
    for (const mark of marks.slice(k)) stack.push({ mark, children: [] })
    top().push(leaf)
  }
  closeTo(0)
  return mergeRaw(root)
}

/**
 * Los espacios al principio/fin de una línea no significan nada en Markdown y
 * remark los conservaría como `&#x20;`: se recortan (como Notion y Obsidian).
 */
function trimLineEdges(nodes: DocNode[]): DocNode[] {
  const out = nodes.map((n) => ({ ...n }))
  const isBreak = (n: DocNode | undefined) => n === undefined || n.type === 'hardBreak'
  out.forEach((n, i) => {
    if (n.type !== 'text' || !n.text) return
    if (isBreak(out[i - 1])) n.text = n.text.replace(/^[ \t]+/, '')
    if (isBreak(out[i + 1])) n.text = n.text.replace(/[ \t]+$/, '')
  })
  return out
}

/**
 * remark convierte en espacio un salto entre dos nodos html vecinos: se unen
 * los html consecutivos en uno solo (el texto resultante es idéntico).
 */
function mergeRaw(nodes: PhrasingContent[]): PhrasingContent[] {
  const out: PhrasingContent[] = []
  for (const node of nodes) {
    if ('children' in node && Array.isArray(node.children)) {
      ;(node as { children: PhrasingContent[] }).children = mergeRaw(node.children as PhrasingContent[])
    }
    const prev = out[out.length - 1]
    if (node.type === 'html' && prev?.type === 'html') out[out.length - 1] = raw(prev.value + node.value)
    else out.push(node)
  }
  return out
}

function leafOf(node: DocNode): PhrasingContent | null {
  switch (node.type) {
    case 'text':
      if (!node.text) return null
      return node.marks?.some((m) => m.type === 'code')
        ? { type: 'inlineCode', value: node.text }
        : { type: 'text', value: node.text }
    case 'hardBreak':
      // los saltos suaves (y los creados con Shift+Enter) se guardan como en Obsidian
      return node.attrs?.soft === false ? { type: 'break' } : raw('\n')
    case 'image':
      return {
        type: 'image',
        url: (node.attrs?.src as string | undefined) ?? '',
        title: (node.attrs?.title as string | undefined) ?? null,
        alt: (node.attrs?.alt as string | null | undefined) ?? '',
      }
    case 'wikilink':
    case 'wikiEmbed': {
      const target = String(node.attrs?.target ?? '')
      const alias = node.attrs?.alias as string | null | undefined
      const bang = node.type === 'wikiEmbed' ? '!' : ''
      return raw(`${bang}[[${target}${alias != null ? `|${alias}` : ''}]]`)
    }
    case 'tag':
      return raw(`#${String(node.attrs?.tag ?? '')}`)
    case 'rawInline':
      return raw(String(node.attrs?.source ?? ''))
    default:
      return null
  }
}

function sameMark(a: Mark, b: Mark): boolean {
  if (a.type !== b.type) return false
  if (a.type === 'textColor') return (a.attrs?.color ?? null) === (b.attrs?.color ?? null) && (a.attrs?.bg ?? null) === (b.attrs?.bg ?? null)
  if (a.type !== 'link') return true
  return a.attrs?.href === b.attrs?.href && (a.attrs?.title ?? null) === (b.attrs?.title ?? null)
}

/**
 * Envuelve hijos con la sintaxis de la marca. El resaltado usa `==…==`
 * (Obsidian) y el subrayado `<u>…</u>`, como HTML crudo para que remark no
 * los escape.
 */
function wrap(mark: Mark, children: PhrasingContent[]): PhrasingContent[] {
  switch (mark.type) {
    case 'bold':
      return [{ type: 'strong', children }]
    case 'italic':
      return [{ type: 'emphasis', children }]
    case 'strike':
      return [{ type: 'delete', children }]
    case 'link':
      return [
        {
          type: 'link',
          url: (mark.attrs?.href as string | undefined) ?? '',
          title: (mark.attrs?.title as string | null | undefined) ?? null,
          children,
        },
      ]
    case 'highlight':
      return [raw('=='), ...children, raw('==')]
    case 'underline':
      return [raw('<u>'), ...children, raw('</u>')]
    case 'textColor': {
      const style: ColorStyle = { color: (mark.attrs?.color as string | null) ?? null, bg: (mark.attrs?.bg as string | null) ?? null }
      if (!style.color && !style.bg) return children
      // la etiqueta leída del archivo se reescribe igual si el color no cambió
      const source = mark.attrs?.source as string | null | undefined
      const parsed = source ? parseColorStyle(/style\s*=\s*"([^"]*)"/i.exec(source)?.[1] ?? '') : null
      const same = parsed && parsed.color === style.color && parsed.bg === style.bg
      return [raw(same ? source! : colorSpan(style)), ...children, raw('</span>')]
    }
    default:
      return children
  }
}

function textOf(nodes: DocNode[]): string {
  return (nodes ?? []).map((n) => n.text ?? '').join('')
}
