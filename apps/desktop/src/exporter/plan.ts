import { baseName, type PageNode } from '@onyx/format'

/**
 * Qué se exporta y dónde va cada cosa dentro del resultado. Igual que
 * Notion: cada página es un archivo y sus subpáginas y adjuntos van en una
 * carpeta con su nombre (`Programación.md` + `Programación/…`), pero sin los
 * identificadores que Notion añade a los nombres.
 */

export type ExportFormat = 'markdown' | 'html' | 'pdf'

export interface ExportPage {
  /** Archivo del proyecto (`null`: carpeta sin página propia) */
  path: string | null
  title: string
  kind: 'note' | 'base' | 'pdf' | 'folder'
  /** Ruta de salida sin extensión (`Programación/Unity`) */
  out: string
  depth: number
  children: ExportPage[]
}

/** Caracteres que no valen en nombres de archivo de Windows (o en zips). */
export function safeName(name: string): string {
  const clean = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
  return clean || 'Sin título'
}

function kindOf(path: string | null): ExportPage['kind'] {
  if (!path) return 'folder'
  if (/\.base$/i.test(path)) return 'base'
  if (/\.pdf$/i.test(path)) return 'pdf'
  return 'note'
}

/**
 * Páginas a exportar a partir de los nodos elegidos del árbol. Sin
 * subpáginas, cada nodo va solo. Los nombres repetidos en una misma carpeta
 * se numeran (`Notas`, `Notas (2)`).
 */
export function exportPlan(roots: readonly PageNode[], withChildren: boolean): ExportPage[] {
  const build = (nodes: readonly PageNode[], dir: string, depth: number): ExportPage[] => {
    const used = new Set<string>()
    return nodes.map((node) => {
      let name = safeName(node.name)
      for (let i = 2; used.has(name.toLowerCase()); i++) name = `${safeName(node.name)} (${i})`
      used.add(name.toLowerCase())
      const out = dir ? `${dir}/${name}` : name
      return {
        path: node.path,
        title: node.name,
        kind: kindOf(node.path),
        out,
        depth,
        children: withChildren ? build(node.children, out, depth + 1) : [],
      }
    })
  }
  return build(roots, '', 0)
}

/** Todas las páginas, en orden de lectura (cada una antes que sus subpáginas). */
export function flatten(pages: readonly ExportPage[]): ExportPage[] {
  return pages.flatMap((p) => [p, ...flatten(p.children)])
}

/** Extensión de una página según el formato. */
export function pageExt(page: ExportPage, format: ExportFormat): string {
  if (page.kind === 'pdf') return 'pdf'
  if (format === 'markdown') return page.kind === 'base' ? 'csv' : 'md'
  return 'html'
}

/** Ruta relativa de `to` vista desde el archivo `from` (los dos, rutas de salida). */
export function relativeTo(from: string, to: string): string {
  const a = from.split('/').slice(0, -1)
  const b = to.split('/')
  let i = 0
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/')
}

/** Ruta para un enlace (Markdown o HTML): cada parte escapada (`C#` → `C%23`). */
export function hrefOf(rel: string): string {
  return rel
    .split('/')
    .map((part) => (part === '..' ? part : encodeURIComponent(part)))
    .join('/')
}

/**
 * Sitio de cada adjunto dentro del resultado: en la carpeta de la primera
 * página que lo usa (como Notion), sin pisar otro con el mismo nombre.
 */
export class AssetPlacer {
  private readonly placed = new Map<string, string>()
  private readonly taken = new Set<string>()

  place(source: string, pageOut: string): string {
    const known = this.placed.get(source)
    if (known) return known
    const file = safeName(baseName(source))
    const dot = file.lastIndexOf('.')
    const [stem, ext] = dot > 0 ? [file.slice(0, dot), file.slice(dot)] : [file, '']
    let out = `${pageOut}/${file}`
    for (let i = 1; this.taken.has(out.toLowerCase()); i++) out = `${pageOut}/${stem} ${i}${ext}`
    this.taken.add(out.toLowerCase())
    this.placed.set(source, out)
    return out
  }

  /** Adjuntos colocados: [ruta en el proyecto, ruta en el resultado] */
  entries(): [string, string][] {
    return [...this.placed.entries()]
  }
}
