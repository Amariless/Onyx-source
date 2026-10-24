import { baseName, dirOf } from './paths'

/**
 * Árbol de páginas estilo Notion sobre carpetas normales. Una carpeta con
 * "nota de carpeta" es una página con subpáginas; se reconocen las dos
 * convenciones del plugin Folder notes (y la de las exportaciones de Notion):
 *
 * - fuera:  `Proyecto.md` + `Proyecto/…`  (la que usa Onyx al crear subpáginas)
 * - dentro: `Proyecto/Proyecto.md` + `Proyecto/…`
 */

export interface PageNode {
  /** Nombre visible (título de la nota o nombre de la carpeta) */
  name: string
  /** Nota de la página; `null` para una carpeta sin nota */
  path: string | null
  /** Carpeta con las subpáginas, si la tiene */
  folder: string | null
  children: PageNode[]
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

const stem = (path: string) => baseName(path).replace(/\.(md|base|pdf)$/i, '')
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name)

/**
 * Orden propio de las páginas de cada carpeta (`order` en la configuración
 * del proyecto: carpeta → nombres, '' = primer nivel). Lo que no aparece va
 * después, por orden alfabético.
 */
export type PageOrder = Readonly<Record<string, readonly string[]>>

export function buildPageTree(notes: readonly string[], order: PageOrder = {}): PageNode[] {
  const notesIn = new Map<string, string[]>()
  const subdirs = new Map<string, Set<string>>()
  const lower = new Set(notes.map((n) => n.toLowerCase()))
  for (const note of notes) {
    const dir = dirOf(note)
    notesIn.set(dir, [...(notesIn.get(dir) ?? []), note])
    // registra toda la cadena de carpetas
    let d = dir
    while (d) {
      const parent = dirOf(d)
      const set = subdirs.get(parent) ?? new Set<string>()
      if (set.has(d)) break
      set.add(d)
      subdirs.set(parent, set)
      d = parent
    }
  }

  /** Nota de carpeta de `dir` y si está dentro de la carpeta. */
  const folderNote = (dir: string): { path: string; inside: boolean } | null => {
    const name = baseName(dir)
    const outside = `${join(dirOf(dir), name)}.md`
    if (lower.has(outside.toLowerCase())) return { path: notes.find((n) => n.toLowerCase() === outside.toLowerCase())!, inside: false }
    // una base de datos y la carpeta de sus filas (`Libros.base` + `Libros/`)
    const base = `${join(dirOf(dir), name)}.base`
    if (lower.has(base.toLowerCase())) return { path: notes.find((n) => n.toLowerCase() === base.toLowerCase())!, inside: false }
    const inside = `${dir}/${name}.md`
    if (lower.has(inside.toLowerCase())) return { path: notes.find((n) => n.toLowerCase() === inside.toLowerCase())!, inside: true }
    return null
  }

  const build = (dir: string): PageNode[] => {
    const dirs = [...(subdirs.get(dir) ?? [])]
    const merged = new Set<string>()
    const nodes: PageNode[] = []
    for (const sub of dirs) {
      const fnote = folderNote(sub)
      if (fnote) merged.add(fnote.path)
      nodes.push({
        name: fnote ? stem(fnote.path) : baseName(sub),
        path: fnote?.path ?? null,
        folder: sub,
        children: build(sub),
      })
    }
    const own = folderNote(dir)
    for (const note of notesIn.get(dir) ?? []) {
      if (merged.has(note) || (own?.inside && own.path === note)) continue
      nodes.push({ name: stem(note), path: note, folder: null, children: [] })
    }
    const listed = new Map((order[dir] ?? []).map((n, i) => [n.toLowerCase(), i]))
    const rank = (n: PageNode) => listed.get(n.name.toLowerCase()) ?? Infinity
    return nodes.sort((a, b) => rank(a) - rank(b) || collator.compare(a.name, b.name))
  }
  return build('')
}

/** Carpeta donde van las subpáginas nuevas de una nota (la crea Onyx "fuera"). */
export function childFolderOf(note: string, tree: readonly PageNode[]): string {
  const node = findNode(tree, note)
  if (node?.folder) return node.folder
  return join(dirOf(note), stem(note))
}

export function findNode(tree: readonly PageNode[], path: string): PageNode | null {
  for (const node of tree) {
    if (node.path === path) return node
    const hit = findNode(node.children, path)
    if (hit) return hit
  }
  return null
}

/** Carpetas que hay que desplegar para ver `path` en el árbol. */
export function ancestorsOf(tree: readonly PageNode[], path: string): string[] {
  const walk = (nodes: readonly PageNode[], trail: string[]): string[] | null => {
    for (const node of nodes) {
      if (node.path === path) return trail
      if (node.folder) {
        const hit = walk(node.children, [...trail, node.folder])
        if (hit) return hit
      }
    }
    return null
  }
  return walk(tree, []) ?? []
}
