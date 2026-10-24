import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'

/**
 * Juegos de iconos libres para el selector, compactados al compilar en
 * módulos virtuales `virtual:icons/<juego>` (se cargan solo al abrir el
 * selector). Cada icono: `[contenido SVG, palabras para buscar, color?]`.
 *
 * - Tabler (MIT): trazos de 24×24.
 * - Phosphor «regular» (MIT): rellenos de 256×256.
 * - Simple Icons (CC0): logos de marcas de 24×24 con su color.
 */
type Pack = Record<string, [string, string] | [string, string, string]>

const modules = fileURLToPath(new URL('../node_modules', import.meta.url))
const read = (...p: string[]) => readFileSync(join(modules, ...p), 'utf8')
const inner = (svg: string) => svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').replace(/<title>[\s\S]*?<\/title>/, '')

function tabler(): Pack {
  const nodes = JSON.parse(read('@tabler', 'icons', 'tabler-nodes-outline.json')) as Record<string, [string, Record<string, string>][]>
  const meta = JSON.parse(read('@tabler', 'icons', 'icons.json')) as Record<string, { tags?: (string | number)[]; category?: string }>
  const out: Pack = {}
  for (const [name, parts] of Object.entries(nodes)) {
    const svg = parts.map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`).join('')
    const m = meta[name]
    out[name] = [svg, [...(m?.tags ?? []), m?.category ?? ''].join(' ').toLowerCase()]
  }
  return out
}

async function phosphor(): Promise<Pack> {
  const { icons } = (await import('@phosphor-icons/core')) as unknown as { icons: { name: string; tags: string[]; categories: string[] }[] }
  const out: Pack = {}
  for (const icon of icons) {
    let svg: string
    try {
      svg = read('@phosphor-icons', 'core', 'assets', 'regular', `${icon.name}.svg`)
    } catch {
      continue
    }
    const tags = [...icon.tags.filter((t) => !t.startsWith('*')), ...icon.categories]
    out[icon.name] = [inner(svg), tags.join(' ').toLowerCase()]
  }
  return out
}

function simple(): Pack {
  type SimpleIcon = { title: string; hex: string; slug?: string; aliases?: { aka?: string[] } }
  // v16: `data/simple-icons.json` es la lista; antes, `_data/…` con `{ icons }`
  let raw: SimpleIcon[] | { icons: SimpleIcon[] }
  try {
    raw = JSON.parse(read('simple-icons', 'data', 'simple-icons.json'))
  } catch {
    raw = JSON.parse(read('simple-icons', '_data', 'simple-icons.json'))
  }
  const data = { icons: Array.isArray(raw) ? raw : raw.icons }
  const files = new Set(readdirSync(join(modules, 'simple-icons', 'icons')))
  const slugOf = (title: string) =>
    title
      .replace(/\+/g, 'plus')
      .replace(/^\./, 'dot-')
      .replace(/\.$/, '-dot')
      .replace(/\./g, '-dot-')
      .replace(/^&/, 'and-')
      .replace(/&$/, '-and')
      .replace(/&/g, '-and-')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z\d]/gi, '')
      .toLowerCase()
  const out: Pack = {}
  for (const icon of data.icons) {
    const slug = icon.slug ?? slugOf(icon.title)
    if (!files.has(`${slug}.svg`)) continue
    const svg = read('simple-icons', 'icons', `${slug}.svg`)
    out[slug] = [inner(svg), [icon.title, ...(icon.aliases?.aka ?? []), 'marca logo brand'].join(' ').toLowerCase(), `#${icon.hex}`]
  }
  return out
}

export function iconPacks(): Plugin {
  const cache = new Map<string, string>()
  const build: Record<string, () => Pack | Promise<Pack>> = { tabler, phosphor, simple }
  return {
    name: 'onyx-icon-packs',
    resolveId(id) {
      return id.startsWith('virtual:icons/') ? `\0${id}` : null
    },
    async load(id) {
      if (!id.startsWith('\0virtual:icons/')) return null
      const pack = id.slice('\0virtual:icons/'.length)
      if (!cache.has(pack)) {
        const make = build[pack]
        if (!make) throw new Error(`juego de iconos desconocido: ${pack}`)
        cache.set(pack, `export default ${JSON.stringify(await make())}`)
      }
      return cache.get(pack)!
    },
  }
}
