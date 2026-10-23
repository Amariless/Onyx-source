import { parseWithBlocks } from './parse'
import type { DocNode } from './types'

/**
 * Transclusión de Obsidian: `![[Nota]]`, `![[Nota#Título]]`,
 * `![[Nota#Título#Subtítulo]]` y `![[Nota#^id]]`. Devuelve el trozo de
 * Markdown del cuerpo que se incrusta, o null si la sección no existe.
 */
export function noteSection(body: string, subpath: string): string | null {
  const parts = subpath.split('#').map((p) => p.trim()).filter(Boolean)
  if (parts.length === 0) return body
  const { blocks } = parseWithBlocks(body)
  const last = parts[parts.length - 1]
  if (last.startsWith('^')) return blockById(body, blocks, last.slice(1))

  // cada parte del camino se busca dentro de la sección anterior
  let from = 0
  let to = blocks.length
  let found = -1
  for (const part of parts) {
    const want = normalize(part)
    found = -1
    for (let i = from; i < to; i++) {
      const node = blocks[i].node
      if (node.type === 'heading' && normalize(plainText(node)) === want) {
        found = i
        break
      }
    }
    if (found === -1) return null
    from = found + 1
    to = sectionEnd(blocks, found)
  }
  return body.slice(blocks[found].start, blocks[to - 1].end)
}

type Block = ReturnType<typeof parseWithBlocks>['blocks'][number]

/** Índice (exclusivo) donde termina la sección del título `i`. */
function sectionEnd(blocks: Block[], i: number): number {
  const level = Number(blocks[i].node.attrs?.level ?? 1)
  for (let j = i + 1; j < blocks.length; j++) {
    const n = blocks[j].node
    if (n.type === 'heading' && Number(n.attrs?.level ?? 1) <= level) return j
  }
  return blocks.length
}

/**
 * Bloque con `^id` al final: el párrafo entero o, en una lista, el elemento
 * con sus hijos (como Obsidian).
 */
function blockById(body: string, blocks: Block[], id: string): string | null {
  const marker = new RegExp(`[ \\t]\\^${escapeRe(id)}[ \\t]*$`, 'm')
  // `^id` en su propia línea tras un bloque (tablas, citas…) apunta al anterior
  const alone = new RegExp(`^\\^${escapeRe(id)}[ \\t]*$`)
  for (let i = 0; i < blocks.length; i++) {
    const text = body.slice(blocks[i].start, blocks[i].end)
    if (alone.test(text.trim()) && i > 0) return body.slice(blocks[i - 1].start, blocks[i - 1].end)
    const m = marker.exec(text)
    if (!m) continue
    const node = blocks[i].node
    if (node.type !== 'bulletList' && node.type !== 'orderedList' && node.type !== 'taskList') return text
    return listItemAt(text, m.index)
  }
  return null
}

/** Elemento de lista que contiene la posición `at` (con sus líneas más sangradas). */
function listItemAt(text: string, at: number): string {
  const lines = text.split('\n')
  let offset = 0
  let row = 0
  for (; row < lines.length; row++) {
    if (offset + lines[row].length >= at) break
    offset += lines[row].length + 1
  }
  // sube hasta la línea con marcador de lista
  let start = row
  while (start > 0 && !/^\s*(?:[-*+]|\d+[.)])\s/.test(lines[start])) start--
  const indent = /^\s*/.exec(lines[start])![0].length
  let end = start + 1
  while (end < lines.length && (lines[end].trim() === '' || /^\s*/.exec(lines[end])![0].length > indent)) end++
  while (end > start + 1 && lines[end - 1].trim() === '') end--
  return lines
    .slice(start, end)
    .map((l) => l.slice(Math.min(indent, /^\s*/.exec(l)![0].length)))
    .join('\n')
}

function plainText(node: DocNode): string {
  if (node.text) return node.text
  if (node.type === 'wikilink') return String(node.attrs?.alias ?? node.attrs?.target ?? '')
  if (node.type === 'tag') return `#${String(node.attrs?.tag ?? '')}`
  return (node.content ?? []).map(plainText).join('')
}

/** Obsidian compara títulos sin distinguir mayúsculas ni espacios repetidos. */
function normalize(s: string): string {
  return s.replace(/\s+/g, ' ').trim().toLowerCase()
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
