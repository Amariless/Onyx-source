import { save } from '@tauri-apps/plugin-dialog'
import {
  Dataset,
  displayValue,
  parseBase,
  parseMarkdown,
  runBase,
  type OnyxDoc,
  type PageNode,
} from '@onyx/format'
import type { I18nKey, Lang } from '@onyx/i18n'
import { api, isCmdError, vaultFileUrl } from '../api'
import type { CalloutType } from '../callouts'
import type { PageIconData } from '../icons'
import { coverBackground, coverPath, COVER_KEY, COVER_Y_KEY } from '../components/PageCover'
import { htmlDocument, iconHtml, pageArticle, prepareKit, renderBody, baseTable, type HtmlKit, type PageParts } from './html'
import { asset, InlineAssets, slug, type LinkEnv } from './links'
import { exportMarkdown, toCsv } from './markdown'
import { AssetPlacer, exportPlan, flatten, hrefOf, pageExt, relativeTo, type ExportFormat, type ExportPage } from './plan'

export type { ExportFormat } from './plan'

/**
 * Exportar como en Notion: Markdown (y CSV para las bases), HTML o PDF, con
 * o sin las subpáginas. Una página sola sale como un archivo; con subpáginas
 * o adjuntos, un `.zip` con la misma estructura de carpetas. El PDF es
 * siempre un único archivo con todas las páginas seguidas.
 */

export interface ExportRequest {
  /** Nodos del árbol que se exportan (una página, o las del proyecto entero) */
  roots: PageNode[]
  /** Nombre del archivo que se propone al guardar */
  name: string
  format: ExportFormat
  subpages: boolean
}

export interface ExportDeps {
  lang: Lang
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
  callouts: CalloutType[]
  /** Todos los archivos del proyecto (notas y adjuntos) */
  files: string[]
  icons: ReadonlyMap<string, PageIconData>
}

interface Entry {
  path: string
  text?: string
  source?: string
}

export type ExportOutcome = 'saved' | 'cancelled' | 'printed'

interface Loaded {
  page: ExportPage
  frontmatter: Record<string, unknown>
  body: string
  doc: OnyxDoc | null
  /** Texto del `.base` */
  base: string | null
}

async function load(page: ExportPage): Promise<Loaded> {
  if (page.kind === 'note' && page.path) {
    const n = await api.readNote(page.path)
    return { page, frontmatter: n.frontmatter, body: n.body, doc: parseMarkdown(n.body), base: null }
  }
  if (page.kind === 'base' && page.path) return { page, frontmatter: {}, body: '', doc: null, base: await api.readText(page.path) }
  return { page, frontmatter: {}, body: '', doc: null, base: null }
}

async function dataset(lang: Lang): Promise<Dataset> {
  const [records, tasks] = await Promise.all([api.noteRecords(), api.listTasks()])
  return new Dataset(records, tasks, { lang: lang === 'en' ? 'en' : 'es' })
}

/** `data:` con el contenido de un archivo del proyecto (para incrustarlo). */
async function dataUrl(file: string): Promise<string | null> {
  const res = await fetch(vaultFileUrl(file))
  if (!res.ok) return null
  const blob = await res.blob()
  return new Promise((resolve) => {
    const r = new FileReader()
    r.onload = () => resolve(typeof r.result === 'string' ? r.result : null)
    r.onerror = () => resolve(null)
    r.readAsDataURL(blob)
  })
}

/** Prepara la exportación, pregunta dónde guardarla y la escribe. */
export async function runExport(req: ExportRequest, deps: ExportDeps, onProgress?: (done: number, total: number) => void): Promise<ExportOutcome> {
  const { format } = req
  const pages = flatten(exportPlan(req.roots, req.subpages))
  if (!pages.length) return 'cancelled'
  const fileSet = new Set(deps.files)
  // el PDF y el HTML de una sola página son un único archivo con todo dentro
  const single = format === 'pdf' || (format === 'html' && pages.length === 1)
  const inline = single ? new InlineAssets() : undefined
  const pageFile = new Map<string, string>()
  for (const p of pages) if (p.path) pageFile.set(p.path, `${p.out}.${pageExt(p, format)}`)
  const fileOf = (p: ExportPage) => `${p.out}.${pageExt(p, format)}`
  const assets = new AssetPlacer()
  const envOf = (p: ExportPage): LinkEnv => ({ page: p, file: fileOf(p), files: deps.files, fileSet, pageFile, assets, inline })
  const anchorOf = (p: ExportPage) => `page-${slug(fileOf(p))}`
  const childHref = (from: ExportPage, child: ExportPage) => (single ? `#${anchorOf(child)}` : hrefOf(relativeTo(fileOf(from), fileOf(child))))

  const loaded: Loaded[] = []
  for (const [i, p] of pages.entries()) {
    loaded.push(await load(p))
    onProgress?.(i + 1, pages.length * 2)
  }
  const iconOf = (p: ExportPage): PageIconData | null => (p.path ? (deps.icons.get(p.path) ?? null) : null)
  const subpagesLabel = deps.tr('export.subpages')

  const entries: Entry[] = []
  let kit: HtmlKit | null = null
  let ds: Dataset | null = null
  const getDataset = async () => (ds ??= await dataset(deps.lang))

  if (format === 'markdown') {
    for (const [i, l] of loaded.entries()) {
      const p = l.page
      const env = envOf(p)
      if (p.kind === 'pdf' && p.path) entries.push({ path: fileOf(p), source: p.path })
      else if (p.kind === 'base' && p.path) {
        const res = runBase(parseBase(l.base ?? ''), 0, await getDataset(), p.path)
        const lang = deps.lang === 'en' ? 'en' : 'es'
        const rows = [res.columns.map((c) => c.label), ...res.groups.flatMap((g) => g.rows).map((r) => r.values.map((v) => displayValue(v, lang)))]
        entries.push({ path: fileOf(p), text: toCsv(rows) })
      } else {
        const children = p.children.map((c) => [c.title, childHref(p, c)] as [string, string])
        entries.push({ path: fileOf(p), text: exportMarkdown(env, p.title, l.frontmatter, l.body, children, subpagesLabel) })
      }
      onProgress?.(pages.length + i + 1, pages.length * 2)
    }
  } else {
    kit = await prepareKit(
      loaded.flatMap((l) => (l.doc ? [l.doc] : [])),
      pages.map(iconOf),
      {
        lang: deps.lang,
        callouts: deps.callouts,
        dataset: getDataset,
        labels: { subpages: subpagesLabel, query: deps.tr('export.query'), pdfFile: deps.tr('export.pdfFile') },
      },
    )
    if (pages.some((p) => p.kind === 'base')) kit.dataset ??= await getDataset()
    const articles: string[] = []
    for (const [i, l] of loaded.entries()) {
      const p = l.page
      const env = envOf(p)
      let body = ''
      if (l.doc) body = renderBody(kit, env, l.doc, { print: format === 'pdf' })
      else if (l.base !== null && p.path) body = baseTable(kit, env, l.base, p.path)
      else if (p.kind === 'pdf' && p.path) {
        const hit = asset(env, p.path, p.title)
        body = `<p><a class="pdf-file file" href="${hit.href}">${kit.lucide('FileText')}${p.title}.pdf</a></p>`
      }
      const children = p.children
        .map((c) => [c.title, childHref(p, c), iconHtml(kit!, env, iconOf(c))] as [string, string, string])
        .filter(([, href]) => !body.includes(`href="${href}"`))
      const parts: PageParts = {
        title: p.title,
        icon: iconOf(p),
        frontmatter: l.frontmatter,
        cover: coverOf(env, l.frontmatter),
        body,
        children,
        anchor: single ? anchorOf(p) : undefined,
      }
      const article = pageArticle(kit, env, parts)
      if (single) articles.push(article)
      else entries.push({ path: fileOf(p), text: htmlDocument(p.title, [article], deps.lang) })
      onProgress?.(pages.length + i + 1, pages.length * 2)
    }
    if (single) {
      const html = await inline!.resolve(htmlDocument(req.name, articles, deps.lang), dataUrl)
      return format === 'pdf' ? savePdf(req.name, html, deps) : saveFiles(req.name, [{ path: `${pages[0].out}.html`, text: html }], deps)
    }
  }
  for (const [source, out] of assets.entries()) entries.push({ path: out, source })
  return saveFiles(req.name, entries, deps)
}

function coverOf(env: LinkEnv, fm: Record<string, unknown>): PageParts['cover'] {
  const raw = typeof fm[COVER_KEY] === 'string' ? (fm[COVER_KEY] as string).trim() : ''
  if (!raw) return null
  const css = coverBackground(raw)
  if (css) return { css }
  const path = coverPath(raw)
  if (/^https?:/i.test(path)) return { src: path, y: coverY(fm) }
  if (!env.fileSet.has(path)) return null
  return { src: asset(env, path, '').href, y: coverY(fm) }
}

function coverY(fm: Record<string, unknown>): number {
  const y = Number(fm[COVER_Y_KEY])
  return Number.isFinite(y) ? Math.min(1, Math.max(0, y)) : 0.5
}

async function saveFiles(name: string, entries: Entry[], deps: ExportDeps): Promise<ExportOutcome> {
  const zip = entries.length > 1
  const ext = zip ? 'zip' : (entries[0].path.split('.').pop() ?? 'md')
  const out = await save({
    defaultPath: `${name}.${ext}`,
    filters: [{ name: zip ? 'ZIP' : ext.toUpperCase(), extensions: [ext] }],
  })
  if (!out) return 'cancelled'
  await api.exportSave(entries, out)
  return 'saved'
}

/** Linux imprime el PDF directamente a un archivo (WebKitGTK); el resto, desde el diálogo de imprimir. */
export const directPdf = () => /Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent)

async function savePdf(name: string, html: string, deps: ExportDeps): Promise<ExportOutcome> {
  if (directPdf()) {
    const out = await save({ defaultPath: `${name}.pdf`, filters: [{ name: 'PDF', extensions: ['pdf'] }] })
    if (!out) return 'cancelled'
    try {
      await api.exportPdf(html, out)
      return 'saved'
    } catch (e) {
      if (!isCmdError(e, 'unsupported')) throw e
    }
  }
  printHtml(html, deps.tr('export.printTitle'))
  return 'printed'
}

/** Otros sistemas: el diálogo de imprimir del webview (con «Guardar como PDF»). */
function printHtml(html: string, title: string) {
  const frame = document.createElement('iframe')
  frame.title = title
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden'
  document.body.appendChild(frame)
  frame.srcdoc = html
  frame.onload = () => {
    frame.contentWindow?.focus()
    frame.contentWindow?.print()
    setTimeout(() => frame.remove(), 60_000)
  }
}
