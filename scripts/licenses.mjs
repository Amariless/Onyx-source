#!/usr/bin/env node
// Avisos de licencia de lo que Onyx de escritorio lleva dentro: las crates de
// Rust (dependencias normales de onyx-desktop, todas las plataformas) y los
// paquetes de JavaScript del bundle (dependencias de producción). Escribe
// apps/desktop/public/third-party-licenses.txt, que se ve desde
// *Ajustes › Acerca de*. Volver a ejecutarlo al cambiar de dependencias:
//
//   node scripts/licenses.mjs
//
// Las licencias dobles con MIT se aceptan como MIT (solo se copia ese texto).
// Los textos idénticos se escriben una vez, con todos los paquetes que lo usan.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DESKTOP = join(ROOT, 'apps/desktop')
const OUT = join(DESKTOP, 'public/third-party-licenses.txt')
const LICENSE_FILE = /^(licen[cs]e|copying|notice|unlicense)([-._].*)?$/i

/** Textos de licencia de una carpeta (con MIT elegida si es una opción). */
function licenseTexts(dir, expr) {
  if (!existsSync(dir)) return []
  let files = readdirSync(dir).filter((f) => LICENSE_FILE.test(f) && !/\.(html|rs|js|ts|json)$/i.test(f))
  if (/\bMIT\b/.test(expr) && /\bOR\b|\//i.test(expr)) {
    const mit = files.filter((f) => /mit/i.test(f))
    if (mit.length) files = [...mit, ...files.filter((f) => /notice/i.test(f))]
  }
  // código C/C++ incluido con su propia licencia (UnRAR en unrar_sys)
  const vendor = join(dir, 'vendor')
  if (existsSync(vendor)) {
    for (const sub of readdirSync(vendor)) {
      for (const f of existsSync(join(vendor, sub, 'license.txt')) ? ['license.txt', 'acknow.txt'] : []) {
        if (existsSync(join(vendor, sub, f))) files.push(join('vendor', sub, f))
      }
    }
  }
  return files.sort().map((f) => readFileSync(join(dir, f), 'utf8').replace(/\r\n/g, '\n').trim())
}

/** Crates de Rust: lo que cuelga de onyx-desktop sin contar build ni dev. */
function rustPackages() {
  const meta = JSON.parse(
    execFileSync('cargo', ['metadata', '--format-version', '1', '--manifest-path', join(DESKTOP, 'src-tauri/Cargo.toml')], {
      maxBuffer: 256 * 1024 * 1024,
    }).toString(),
  )
  const byId = new Map(meta.packages.map((p) => [p.id, p]))
  const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]))
  const members = new Set(meta.workspace_members)
  const start = meta.packages.find((p) => p.name === 'onyx-desktop').id
  const seen = new Set([start])
  const queue = [start]
  while (queue.length) {
    const node = nodes.get(queue.pop())
    for (const d of node?.deps ?? []) {
      if (!d.dep_kinds.some((k) => k.kind === null) || seen.has(d.pkg)) continue
      seen.add(d.pkg)
      queue.push(d.pkg)
    }
  }
  return [...seen]
    .filter((id) => !members.has(id))
    .map((id) => byId.get(id))
    .map((p) => ({
      name: p.name,
      version: p.version,
      license: p.license ?? (p.license_file ? 'ver texto' : 'sin declarar'),
      url: p.repository ?? p.homepage ?? '',
      texts: licenseTexts(dirname(p.manifest_path), p.license ?? ''),
    }))
}

/** Paquetes de JavaScript de producción (los que acaban en el bundle). */
function jsPackages() {
  const pnpm = process.env.PNPM ? process.env.PNPM.split(' ') : ['npx', '-y', 'pnpm@12.6.0']
  const out = execFileSync(pnpm[0], [...pnpm.slice(1), 'licenses', 'list', '--prod', '--json'], {
    cwd: DESKTOP,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  }).toString()
  const list = JSON.parse(out.slice(out.indexOf('{')))
  return Object.values(list)
    .flat()
    .filter((p) => !p.name.startsWith('@onyx/'))
    .flatMap((p) =>
      p.versions.map((version, i) => ({
        name: p.name,
        version,
        license: p.license === 'Unknown' ? 'ver texto' : p.license,
        url: p.homepage ?? '',
        texts: licenseTexts(p.paths[i] ?? p.paths[0], p.license),
      })),
    )
}

const groups = new Map()
const add = (kind, p) => {
  const spdx = p.license.split(/\s+OR\s+|\/|[()]/).filter(Boolean)
  const text =
    p.texts.join('\n\n----\n\n') ||
    `(El paquete no incluye el texto de su licencia, ${p.license}. Texto oficial: ${spdx.map((id) => `https://spdx.org/licenses/${id.trim()}.html`).join(' , ')})`
  const key = createHash('sha256').update(text).digest('hex')
  if (!groups.has(key)) groups.set(key, { text, users: [] })
  groups.get(key).users.push(`${p.name} ${p.version} (${kind}, ${p.license})${p.url ? ` — ${p.url}` : ''}`)
}
const rust = rustPackages()
const js = jsPackages()
rust.forEach((p) => add('Rust', p))
js.forEach((p) => add('JS', p))

const sorted = [...groups.values()].sort((a, b) => a.users[0].localeCompare(b.users[0]))
const body = [
  'Onyx — avisos de licencia de terceros / third-party license notices',
  '',
  `Onyx incluye ${rust.length} crates de Rust y ${js.length} paquetes de JavaScript de otros autores.`,
  'Cada bloque lista los paquetes y, debajo, el texto de su licencia.',
  'Onyx bundles software by other authors. Each block lists the packages, then their license text.',
  '',
  'Iconos del editor: Lucide (ISC), Tabler Icons (MIT), Phosphor Icons (MIT), Simple Icons (CC0).',
  'Icono de la app: Magnific (magnific.com).',
  '',
  ...sorted.flatMap((g) => ['='.repeat(78), ...g.users.sort(), '-'.repeat(78), g.text, '']),
].join('\n')

mkdirSync(dirname(OUT), { recursive: true })
writeFileSync(OUT, body)
console.log(`${OUT}: ${rust.length} crates, ${js.length} paquetes JS, ${groups.size} textos, ${(body.length / 1024).toFixed(0)} KB`)
