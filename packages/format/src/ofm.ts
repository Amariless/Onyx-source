import type { Html, PhrasingContent } from 'mdast'
import type { OfmInline } from './parse'

/**
 * Markdown de Obsidian (OFM) dentro del texto: `[[wikilinks]]`, `![[embeds]]`,
 * `#etiquetas`, `%%comentarios%%`, `==resaltado==` e ids de bloque (`texto ^id`).
 *
 * remark no conoce esta sintaxis: llega como texto plano. Aquí se trocean los
 * nodos de texto y los `==` emparejados se traducen a marcadores `<mark>` que
 * `collapseHtml` agrupa igual que el HTML real (pueden envolver negritas, etc.).
 */

/** HTML sintético con la fuente original (`==`) para reescribirlo idéntico. */
export interface OfmHtml extends Html {
  ofmSource?: string
}

type Piece = PhrasingContent | OfmInline | Marker

interface Marker {
  type: 'ofmMarker'
  canOpen: boolean
  canClose: boolean
}

const TOKEN = /(!?)\[\[([^[\]\n]+?)\]\]|%%[\s\S]*?%%|#([\p{L}\p{N}_/-]+)|\^([A-Za-z0-9-]+)(?=\r?\n|$)|==/gu

export function splitOfm(children: PhrasingContent[], src?: string): (PhrasingContent | OfmInline)[] {
  const pieces: Piece[] = []
  children.forEach((child, idx) => {
    if (child.type !== 'text') {
      pieces.push(child)
      return
    }
    const prev = children[idx - 1]
    const next = children[idx + 1]
    tokenizeText(child.value, prev, next, pieces, escapedAt(child, src))
  })
  pairMarkers(pieces)
  return mergeText(pieces as (PhrasingContent | OfmInline)[])
}

/**
 * Posiciones del texto que en el archivo iban escapadas con `\` (remark quita
 * la barra): un `\#etiqueta` es texto, no una etiqueta (como en Obsidian).
 * Se recorren a la vez el original y el texto leído: lo que solo está en el
 * original (el `> ` de una cita, la sangría de una lista) se salta.
 */
export function escapedAt(node: PhrasingContent, src: string | undefined): Set<number> {
  const known = (node.data as { onyxEscaped?: Set<number> } | undefined)?.onyxEscaped
  if (known) return known
  const out = new Set<number>()
  const start = node.position?.start.offset
  const end = node.position?.end.offset
  if (!src || start === undefined || end === undefined || node.type !== 'text') return out
  const raw = src.slice(start, end)
  if (!raw.includes('\\')) return out
  const value = node.value
  for (let r = 0, v = 0; r < raw.length && v < value.length; ) {
    if (raw[r] === '\\' && /[!-/:-@[-`{-~]/.test(raw[r + 1] ?? '') && value[v] === raw[r + 1]) {
      out.add(v)
      r += 2
      v++
    } else {
      if (raw[r] === value[v]) v++
      r++
    }
  }
  return out
}

function tokenizeText(
  value: string,
  prev: PhrasingContent | undefined,
  next: PhrasingContent | undefined,
  out: Piece[],
  escaped: Set<number> = new Set(),
): void {
  let last = 0
  const push = (text: string) => {
    if (text) out.push({ type: 'text', value: text })
  }
  for (const m of value.matchAll(TOKEN)) {
    const at = m.index ?? 0
    const tok = m[0]
    const before = at > 0 ? value[at - 1] : prevBoundaryChar(prev)
    const after = at + tok.length < value.length ? value[at + tok.length] : next ? 'x' : ''

    if (tok.startsWith('[[') || tok.startsWith('![[')) {
      push(value.slice(last, at))
      const inner = m[2]
      const bar = inner.indexOf('|')
      out.push({
        type: 'ofmWikilink',
        embed: m[1] === '!',
        target: (bar === -1 ? inner : inner.slice(0, bar)).trim(),
        alias: bar === -1 ? null : inner.slice(bar + 1),
      })
      last = at + tok.length
    } else if (tok.startsWith('%%')) {
      push(value.slice(last, at))
      out.push({ type: 'ofmComment', value: tok })
      last = at + tok.length
    } else if (tok.startsWith('^')) {
      // id de bloque de Obsidian: al final de la línea, tras un espacio
      const atEnd = at + tok.length < value.length || !next
      if (/[ \t]/.test(before) && atEnd) {
        push(value.slice(last, at))
        out.push({ type: 'ofmBlockId', id: m[4] })
        last = at + tok.length
      }
    } else if (tok.startsWith('#')) {
      // etiqueta: tras inicio/espacio/paréntesis y no puramente numérica
      const tag = m[3]
      if ((before === '' || /[\s(]/.test(before)) && /[^\d]/.test(tag) && !escaped.has(at)) {
        push(value.slice(last, at))
        out.push({ type: 'ofmTag', tag })
        last = at + tok.length
      }
    } else {
      // '==': candidato a resaltado
      push(value.slice(last, at))
      out.push({
        type: 'ofmMarker',
        canOpen: after !== '' && !/\s|=/.test(after) && before !== '=',
        canClose: before !== '' && !/\s|=/.test(before) && after !== '=',
      })
      last = at + tok.length
    }
  }
  push(value.slice(last))
}

/** Carácter "anterior" cuando el texto empieza justo tras otro nodo inline. */
function prevBoundaryChar(prev: PhrasingContent | undefined): string {
  if (!prev || prev.type === 'break') return ''
  if (prev.type === 'text') return prev.value.slice(-1) || ''
  return 'x'
}

function pairMarkers(pieces: Piece[]): void {
  let open = -1
  pieces.forEach((p, i) => {
    if (p.type !== 'ofmMarker') return
    if (open === -1) {
      if (p.canOpen) open = i
      return
    }
    if (p.canClose) {
      pieces[open] = { type: 'html', value: '<mark>', ofmSource: '==' } as OfmHtml
      pieces[i] = { type: 'html', value: '</mark>', ofmSource: '==' } as OfmHtml
      open = -1
    }
  })
  // los '==' sin pareja vuelven a ser texto
  pieces.forEach((p, i) => {
    if (p.type === 'ofmMarker') pieces[i] = { type: 'text', value: '==' }
  })
}

function mergeText(pieces: (PhrasingContent | OfmInline)[]): (PhrasingContent | OfmInline)[] {
  const out: (PhrasingContent | OfmInline)[] = []
  for (const p of pieces) {
    const prev = out[out.length - 1]
    if (p.type === 'text' && prev?.type === 'text') {
      out[out.length - 1] = { type: 'text', value: prev.value + p.value }
    } else {
      out.push(p)
    }
  }
  return out
}
