import { baseName, fileKind, resolveFrom, resolveWiki, splitWikiTarget } from '@onyx/format'
import { AssetPlacer, hrefOf, relativeTo, type ExportPage } from './plan'

/**
 * A dónde apunta cada enlace de una página exportada: a otra página del
 * resultado, a un adjunto (que se copia junto a la página) o a internet. Lo
 * que apunta a una página que no se exporta se queda como texto.
 */

export interface LinkEnv {
  page: ExportPage
  /** Archivo de esta página dentro del resultado (con extensión) */
  file: string
  /** Archivos del proyecto (notas y adjuntos) */
  files: readonly string[]
  fileSet: ReadonlySet<string>
  /** Página del proyecto → su archivo en el resultado */
  pageFile: ReadonlyMap<string, string>
  assets: AssetPlacer
  /**
   * Un único archivo (HTML suelto o PDF): los adjuntos no se copian, se
   * incrustan; aquí se apuntan y luego se cambian por su contenido.
   */
  inline?: InlineAssets
}

export type Target =
  | { kind: 'page'; href: string; label: string }
  | { kind: 'anchor'; href: string; label?: string }
  | { kind: 'asset'; href: string; file: string; type: ReturnType<typeof fileKind>; label: string }
  | { kind: 'external'; href: string }
  | { kind: 'missing'; label: string }

/** `id` de un título (como los de GitHub: minúsculas y guiones). */
export function slug(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s+/g, '-')
}

/** Nombre visible de un `[[enlace]]`: el alias, o la nota (y el título si apunta a uno). */
export function wikiLabel(target: string, alias: string | null | undefined): string {
  if (alias) return alias
  const [file, sub] = splitWikiTarget(target)
  const name = baseName(file).replace(/\.md$/i, '')
  if (!file) return sub.replace(/^\^/, '')
  return sub && !sub.startsWith('^') ? `${name} > ${sub}` : name
}

function anchorOf(sub: string | undefined): string {
  if (!sub || sub.startsWith('^')) return ''
  return `#${slug(sub)}`
}

/** Un adjunto del proyecto: copiado junto a la página o incrustado. */
export function asset(env: LinkEnv, file: string, label: string): Extract<Target, { kind: 'asset' }> {
  const href = env.inline ? env.inline.token(file) : hrefOf(relativeTo(env.file, env.assets.place(file, env.page.out)))
  return { kind: 'asset', href, file, type: fileKind(file), label }
}

/** Página del proyecto `file` (ya resuelta) → enlace en el resultado. */
export function pageTarget(env: LinkEnv, file: string, sub: string | undefined, label: string): Target {
  const out = env.pageFile.get(file)
  if (out === undefined) return { kind: 'missing', label }
  if (out === env.file) return sub ? { kind: 'anchor', href: anchorOf(sub) || '#' } : { kind: 'anchor', href: '#' }
  // en el PDF todas las páginas van en el mismo documento
  const href = env.inline ? `#page-${slug(out)}` : hrefOf(relativeTo(env.file, out)) + anchorOf(sub)
  return { kind: 'page', href, label }
}

/**
 * Nota y título de un `[[destino]]`. El `#` separa el título, pero hay
 * nombres que lo llevan (`Unity C#`, de Notion): primero se prueba el
 * nombre entero y luego cada `#` desde el final.
 */
export function splitWiki(from: string, target: string, files: readonly string[]): { file: string; sub?: string; hit: string | null } {
  // la regla de siempre (`splitWikiTarget`); si no lleva a nada, se prueban
  // las otras particiones (enlaces escritos a mano o por otras apps)
  const [file, sub] = splitWikiTarget(target)
  const hit = file ? resolveWiki(from, file, files) : null
  if (hit || !file || !target.includes('#')) return { file, sub: sub || undefined, hit }
  const whole = resolveWiki(from, target, files)
  if (whole) return { file: target, hit: whole }
  for (let i = target.lastIndexOf('#'); i > 0; i = target.lastIndexOf('#', i - 1)) {
    const found = resolveWiki(from, target.slice(0, i), files)
    if (found) return { file: target.slice(0, i), sub: target.slice(i + 1), hit: found }
  }
  return { file, sub: sub || undefined, hit: null }
}

/** `[[destino]]` escrito en la página. */
export function wikiTarget(env: LinkEnv, target: string, alias?: string | null): Target {
  const from = env.page.path ?? ''
  const { file, sub, hit } = splitWiki(from, target, env.files)
  const name = baseName(file).replace(/\.md$/i, '')
  const label = alias || (!file ? (sub ?? '').replace(/^\^/, '') : sub && !sub.startsWith('^') ? `${name} > ${sub}` : name)
  if (!file) return { kind: 'anchor', href: anchorOf(sub) || '#', label }
  if (!hit) return { kind: 'missing', label }
  if (/\.(md|base)$/i.test(hit) || (/\.pdf$/i.test(hit) && env.pageFile.has(hit))) return pageTarget(env, hit, sub, label)
  return asset(env, hit, label)
}

/** Enlace o imagen Markdown (`[x](destino)`) escrito en la página. */
export function hrefTarget(env: LinkEnv, href: string, label = ''): Target {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return { kind: 'external', href }
  if (href.startsWith('#')) return { kind: 'anchor', href: `#${slug(decodeURIComponent(href.slice(1)))}` }
  const from = env.page.path ?? ''
  let rel = resolveFrom(from, href)
  // rutas antiguas desde la raíz del proyecto (`_onyx/…`)
  if (rel && !env.fileSet.has(rel)) rel = resolveFrom('', href)
  if (!rel || !env.fileSet.has(rel)) return { kind: 'missing', label: label || href }
  const sub = href.includes('#') ? decodeURIComponent(href.slice(href.indexOf('#') + 1)) : undefined
  if (/\.(md|base)$/i.test(rel) || env.pageFile.has(rel)) return pageTarget(env, rel, sub, label || baseName(rel))
  return asset(env, rel, label || baseName(rel))
}

/**
 * Adjuntos incrustados en un archivo único: mientras se arma el HTML cada
 * uno es una marca; al final se cambian por `data:` con su contenido.
 */
export class InlineAssets {
  private readonly files: string[] = []

  token(file: string): string {
    let i = this.files.indexOf(file)
    if (i < 0) i = this.files.push(file) - 1
    return `onyx-inline:${i}`
  }

  /** Cambia las marcas de `html` por el contenido de cada archivo. */
  async resolve(html: string, read: (file: string) => Promise<string | null>): Promise<string> {
    const urls = await Promise.all(this.files.map((f) => read(f).catch(() => null)))
    return html.replace(/onyx-inline:(\d+)/g, (m, i: string) => urls[Number(i)] ?? m)
  }
}
