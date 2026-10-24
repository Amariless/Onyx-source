import { wikiFile, type NoteRecord } from '@onyx/format'

/** Nodo del grafo: nota, etiqueta, adjunto o enlace a una nota que no existe. */
export interface GraphNode {
  id: string
  label: string
  kind: 'note' | 'tag' | 'file' | 'missing'
  /** Número de conexiones (tamaño del punto) */
  degree: number
}

export interface GraphLink {
  source: string
  target: string
  /** `source` → `target` (enlace o subpágina); `both`: se enlazan las dos */
  both: boolean
}

export interface GraphOptions {
  tags: boolean
  attachments: boolean
  orphans: boolean
  missing: boolean
  /** Grafo local: solo lo que está a `depth` saltos de `path` */
  local?: { path: string; depth: number }
  /** Rutas que no se muestran (plantillas…) */
  exclude?: (path: string) => boolean
  /** Une cada página con sus subpáginas (`Página.md` → `Página/…`) */
  subpages?: boolean
}

const isPage = (p: string) => /\.(md|base)$/i.test(p)

function title(path: string): string {
  return (path.split('/').pop() ?? path).replace(/\.(md|base)$/i, '')
}

/**
 * Grafo del vault a partir de lo que el índice sabe de cada archivo: enlaces
 * ya resueltos (`links[].path`) y etiquetas. Las aristas no tienen dirección
 * y no se repiten.
 */
export function buildGraph(records: readonly NoteRecord[], opts: GraphOptions): { nodes: GraphNode[]; links: GraphLink[] } {
  const nodes = new Map<string, GraphNode>()
  const edges = new Map<string, GraphLink>()
  const add = (id: string, label: string, kind: GraphNode['kind']) => {
    if (!nodes.has(id)) nodes.set(id, { id, label, kind, degree: 0 })
  }
  /** Arista de `a` hacia `b` (sin repetir; si ya iba de `b` a `a`, pasa a ser de ida y vuelta) */
  const connect = (a: string, b: string) => {
    if (a === b) return
    const key = a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`
    const old = edges.get(key)
    if (!old) edges.set(key, { source: a, target: b, both: false })
    else if (old.source !== a) old.both = true
  }

  const pages = records.filter((r) => isPage(r.path) && !opts.exclude?.(r.path))
  for (const r of pages) add(r.path, title(r.path), 'note')
  if (opts.subpages) {
    // `Carpeta/Página.md` cuelga de `Carpeta.md` (o de `Carpeta.base`)
    for (const r of pages) {
      const dir = r.path.includes('/') ? r.path.slice(0, r.path.lastIndexOf('/')) : ''
      if (!dir) continue
      const parent = nodes.has(`${dir}.md`) ? `${dir}.md` : nodes.has(`${dir}.base`) ? `${dir}.base` : null
      if (parent) connect(parent, r.path)
    }
  }
  for (const r of pages) {
    for (const l of r.links) {
      if (l.path && nodes.has(l.path)) connect(r.path, l.path)
      else if (l.path && !isPage(l.path) && opts.attachments) {
        add(l.path, l.path.split('/').pop() ?? l.path, 'file')
        connect(r.path, l.path)
      } else if (!l.path && opts.missing && !/\.\w{2,5}$/.test(l.target)) {
        const name = wikiFile(l.target).trim()
        if (!name) continue
        const id = `missing:${name.toLowerCase()}`
        add(id, name, 'missing')
        connect(r.path, id)
      }
    }
    if (opts.tags) {
      for (const t of r.tags) {
        const id = `#${t.toLowerCase()}`
        add(id, `#${t}`, 'tag')
        connect(r.path, id)
      }
    }
  }

  let links = [...edges.values()]
  for (const l of links) {
    nodes.get(l.source)!.degree++
    nodes.get(l.target)!.degree++
  }

  let keep: Set<string> | null = null
  if (opts.local && nodes.has(opts.local.path)) {
    const adj = new Map<string, string[]>()
    for (const l of links) {
      adj.set(l.source, [...(adj.get(l.source) ?? []), l.target])
      adj.set(l.target, [...(adj.get(l.target) ?? []), l.source])
    }
    keep = new Set([opts.local.path])
    let frontier = [opts.local.path]
    for (let d = 0; d < opts.local.depth; d++) {
      const next: string[] = []
      for (const id of frontier) {
        for (const n of adj.get(id) ?? []) {
          if (!keep.has(n)) {
            keep.add(n)
            next.push(n)
          }
        }
      }
      frontier = next
    }
  }

  const visible = [...nodes.values()].filter(
    (n) => (keep ? keep.has(n.id) : true) && (opts.orphans || n.degree > 0 || n.id === opts.local?.path),
  )
  const ids = new Set(visible.map((n) => n.id))
  links = links.filter((l) => ids.has(l.source) && ids.has(l.target))
  return { nodes: visible, links }
}
