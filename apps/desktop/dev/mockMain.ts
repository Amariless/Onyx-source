/**
 * Onyx en el navegador con un backend simulado en memoria (sin Tauri).
 * Sirve para ver y probar la UI rápido: `pnpm web:dev` y abrir /dev/mock.html.
 * Las notas de ejemplo son el corpus de pruebas de packages/format.
 * Cada escritura queda en `window.__onyxWrites` para inspeccionarla.
 *
 * Los "hechos" (enlaces, etiquetas, tareas) se calculan con expresiones
 * regulares aproximadas: el de verdad está en Rust (onyx-core/facts.rs).
 */
import { mockConvertFileSrc, mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import { addDays, isoDate, parseTaskLine, parseTaskMeta, resolveWiki } from '@onyx/format'

const fixtures = import.meta.glob('../../../packages/format/fixtures/vault/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

const day = (n: number) => isoDate(addDays(new Date(), n))

const files = new Map<string, string>()
for (const [p, content] of Object.entries(fixtures)) files.set(p.split('/').pop()!, content)
files.set('Otra nota.md', '# Otra nota\n\nEnlazada desde [[obsidian-completa]]. Hablando del Proyecto Onyx sin enlazarlo.\n')
files.set('Carpeta/Sub nota.md', 'Una subnota.\n')
files.set(
  'Proyecto Onyx.md',
  [
    '---',
    'tags: [proyecto]',
    '---',
    'Página principal del proyecto. Ver [[Otra nota]] y ![](_onyx/assets/images/foto.png) #proyecto/onyx',
    '',
    `- [ ] Revisar el diseño ⏫ 📅 ${day(-1)}`,
    `- [ ] Publicar la versión 📅 ${day(0)}`,
    `- [ ] Pagar el hosting 🔁 every month 📅 ${day(3)}`,
    '- [ ] Pensar nombres #idea',
    `- [x] Configurar CI ✅ ${day(-2)}`,
    '',
  ].join('\n'),
)
files.set('Proyecto Onyx/Diseño.md', 'Vuelve a [[Proyecto Onyx]].\n\n- [ ] Elegir colores 🔼\n')
files.set('Proyecto Onyx/Backend.md', 'Rust y SQLite. #idea\n')
files.set('Area/Area.md', 'Nota de carpeta "dentro".\n')
files.set('Area/Hija.md', 'Hija del área.\n')
files.set(
  'Plantillas/Diaria.md',
  '# <% tp.date.now("dddd D [de] MMMM") %>\n\n## Tareas\n- [ ] \n\n## Notas\n<% tp.file.cursor() %>\n',
)
files.set('Plantillas/Reunión.md', '---\ntipo: reunión\n---\n## Reunión del {{date:D/M/YYYY}}\n\nAsistentes: \n\n- [ ] Enviar el acta 📅 {{date}}\n')
files.set(`Diario/${day(-1)}.md`, `# Ayer\n\nNada especial. Mencioné el Proyecto Onyx.\n`)
files.set('_onyx/assets/images/foto.png', '')
files.set('_onyx/assets/docs/viejo.pdf', '')

const writes: { path: string; body: string }[] = []
;(window as unknown as { __onyxWrites: typeof writes; __onyxFiles: typeof files }).__onyxWrites = writes
;(window as unknown as { __onyxFiles: typeof files }).__onyxFiles = files

function split(raw: string) {
  const m = /^---\r?\n[\s\S]*?\r?\n---\r?\n(?:\r?\n)*/.exec(raw)
  return m ? { header: m[0], body: raw.slice(m[0].length) } : { header: '', body: raw }
}

/** YAML mínimo `clave: valor` / `clave: [a, b]` (suficiente para el simulador). */
function yaml(header: string): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const line of header.split('\n')) {
    const m = /^(\w[\w-]*):\s*(.*)$/.exec(line.trim())
    if (!m) continue
    const v = m[2].trim()
    out[m[1]] = v.startsWith('[') ? v.slice(1, -1).split(',').map((x) => x.trim()) : v
  }
  return out
}

function toYaml(fm: Record<string, unknown>): string {
  const lines = Object.entries(fm).map(([k, v]) => `${k}: ${Array.isArray(v) ? `[${v.join(', ')}]` : String(v)}`)
  return lines.length ? `---\n${lines.join('\n')}\n---\n\n` : ''
}

const title = (p: string) => p.split('/').pop()!.replace(/\.md$/, '')
const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')
const err = (code: string, message: string) => Promise.reject({ code, message })
const isNote = (p: string) => p.endsWith('.md')
const notes = () => [...files.keys()].filter((p) => isNote(p) && !p.startsWith('_onyx/')).sort()
const plain = (s: string) =>
  s
    .replace(/!?\[\[([^\]|]+)\|?([^\]]*)\]\]/g, (_, a, b) => b || a)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^[\s>]*([-*+]|\d+[.)])\s+(\[.\]\s+)?/, '')
    .replace(/^#+\s+/, '')
    .replace(/[*_`=]/g, '')
    .trim()

function linksOf(src: string): { target: string; line: number; context: string; wiki: boolean }[] {
  const out: { target: string; line: number; context: string; wiki: boolean }[] = []
  split(files.get(src) ?? '').body.split('\n').forEach((line, i) => {
    for (const m of line.matchAll(/!?\[\[([^\]|#]+)[^\]]*\]\]/g)) out.push({ target: m[1].trim(), line: i, context: plain(line), wiki: true })
    for (const m of line.matchAll(/!?\[[^\]]*\]\(<?([^)>]+)>?\)/g)) {
      if (!/^[a-z]+:/i.test(m[1])) out.push({ target: decodeURIComponent(m[1]), line: i, context: plain(line), wiki: false })
    }
  })
  return out
}

function resolves(src: string, l: { target: string; wiki: boolean }): string | null {
  const all = [...files.keys()]
  if (l.wiki) return resolveWiki(src, l.target, all)
  const parts = [...dirOf(src).split('/').filter(Boolean)]
  for (const seg of l.target.split('/')) {
    if (seg === '..') parts.pop()
    else if (seg && seg !== '.') parts.push(seg)
  }
  const rel = parts.join('/')
  return files.has(rel) ? rel : files.has(l.target) ? l.target : null
}

function tagsOf(path: string): string[] {
  const { header, body } = split(files.get(path) ?? '')
  const out = new Set<string>()
  const fm = yaml(header).tags
  for (const t of Array.isArray(fm) ? fm : typeof fm === 'string' ? [fm] : []) out.add(String(t).replace(/^#/, ''))
  for (const m of body.matchAll(/(?:^|\s)#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu)) out.add(m[1])
  return [...out]
}

function tasksOf(path: string) {
  const body = split(files.get(path) ?? '').body
  return body.split('\n').flatMap((raw, line) => {
    const t = parseTaskLine(raw)
    if (!t) return []
    const meta = parseTaskMeta(t.text)
    const text = plain(t.text.replace(/[📅⏳🛫➕✅❌]️?\s*\d{4}-\d{2}-\d{2}|🔁[^📅⏳🛫➕✅❌]*|[🔺⏫🔼🔽⏬]/gu, ''))
    return [
      {
        path,
        line,
        status: t.status,
        done: t.status.toLowerCase() === 'x',
        text,
        raw: raw.replace(/\r$/, ''),
        due: meta.dates.due ?? null,
        scheduled: meta.dates.scheduled ?? null,
        start: meta.dates.start ?? null,
        created: meta.dates.created ?? null,
        done_date: meta.dates.done ?? null,
        cancelled_date: meta.dates.cancelled ?? null,
        priority: meta.priority,
        recurrence: meta.recurrence,
      },
    ]
  })
}

/** Archivos que se mueven con una página (su carpeta "fuera" o "dentro"). */
function pageMoves(path: string, newPath: string): [string, string][] {
  const stem = title(path)
  const outside = `${dirOf(path) ? `${dirOf(path)}/` : ''}${stem}`
  const newStem = title(newPath)
  const newOutside = `${dirOf(newPath) ? `${dirOf(newPath)}/` : ''}${newStem}`
  const moves: [string, string][] = [[path, newPath]]
  for (const f of files.keys()) if (f.startsWith(`${outside}/`)) moves.push([f, `${newOutside}${f.slice(outside.length)}`])
  return moves
}

function applyMoves(moves: [string, string][]) {
  for (const [, to] of moves) if (files.has(to) && !moves.some(([f]) => f === to)) throw { code: 'exists', message: to }
  const contents = moves.map(([from]) => files.get(from) ?? '')
  for (const [from] of moves) files.delete(from)
  moves.forEach(([, to], i) => files.set(to, contents[i]))
  return { path: moves[0][1], updated: [], moved: moves.map(([from, to]) => ({ from, to })) }
}

mockWindows('main')
mockConvertFileSrc('linux')
mockIPC(
  (cmd, payload) => {
    const a = (payload ?? {}) as Record<string, any>
    try {
      switch (cmd) {
        case 'vault_info':
          return { root: '/vault-simulado' }
        case 'list_notes':
          return notes().map((path) => ({ path, title: title(path), updated: null }))
        case 'list_files':
          return [...files.keys()].filter((f) => !f.startsWith('.')).sort()
        case 'read_note': {
          const raw = files.get(a.path)
          if (raw === undefined) return err('not_found', a.path)
          const { header, body } = split(raw)
          return { path: a.path, frontmatter: yaml(header), body }
        }
        case 'read_text': {
          const raw = files.get(a.path)
          return raw === undefined ? err('not_found', a.path) : raw
        }
        case 'parse_frontmatter': {
          const { header, body } = split(a.raw)
          return { path: '', frontmatter: yaml(header), body }
        }
        case 'write_note': {
          const { header } = split(files.get(a.path) ?? '')
          const same = JSON.stringify(yaml(header)) === JSON.stringify(a.frontmatter ?? {})
          files.set(a.path, (same ? header : toYaml(a.frontmatter ?? {})) + a.body)
          writes.push({ path: a.path, body: a.body })
          console.info('[mock] write_note', a.path)
          return null
        }
        case 'create_note': {
          const base = (a.title || a.fallback).replace(/[\\/:*?"<>|#^[\]]/g, ' ').trim()
          const dir = a.dir ? `${a.dir}/` : ''
          let name = `${dir}${base}.md`
          for (let n = 1; files.has(name); n++) name = `${dir}${base} ${n}.md`
          files.set(name, a.content ?? '')
          return name
        }
        case 'delete_note':
        case 'trash_path': {
          for (const f of [...files.keys()]) if (f === a.path || f.startsWith(`${a.path}/`)) files.delete(f)
          return `.trash/${a.path}`
        }
        case 'rename_note': {
          const next = `${dirOf(a.path) ? `${dirOf(a.path)}/` : ''}${a.newTitle}.md`
          if (files.has(next) && next.toLowerCase() !== a.path.toLowerCase()) return err('exists', next)
          return applyMoves(pageMoves(a.path, next))
        }
        case 'move_page': {
          const next = `${a.toDir ? `${a.toDir}/` : ''}${a.path.split('/').pop()}`
          return applyMoves(pageMoves(a.path, next))
        }
        case 'resolve_link':
          return resolveWiki(a.from, a.target, [...files.keys()])
        case 'search_notes': {
          const q = String(a.query).toLowerCase()
          return notes()
            .filter((p) => files.get(p)!.toLowerCase().includes(q) || p.toLowerCase().includes(q))
            .map((p) => ({ path: p, title: title(p), snippet: `${a.query}…` }))
        }
        case 'backlinks': {
          const out: { path: string; title: string; lines: { line: number; context: string }[] }[] = []
          for (const src of notes()) {
            if (src === a.path) continue
            const hits = linksOf(src).filter((l) => resolves(src, l) === a.path)
            if (hits.length) out.push({ path: src, title: title(src), lines: hits.map(({ line, context }) => ({ line, context })) })
          }
          return out
        }
        case 'unlinked_mentions': {
          const name = title(a.path).toLowerCase()
          const out = []
          for (const src of notes()) {
            if (src === a.path) continue
            const body = split(files.get(src)!).body
            const masked = body.replace(/\[\[[^\]]*\]\]/g, (m) => ' '.repeat(m.length)).toLowerCase()
            let at = masked.indexOf(name)
            while (at !== -1) {
              const line = body.slice(0, at).split('\n').length - 1
              out.push({ path: src, title: title(src), line, context: plain(body.split('\n')[line]), start: at, end: at + name.length })
              at = masked.indexOf(name, at + 1)
            }
          }
          return out
        }
        case 'link_mention': {
          const { header, body } = split(files.get(a.src)!)
          const found = body.slice(a.start, a.end)
          const name = title(a.target)
          files.set(a.src, `${header}${body.slice(0, a.start)}[[${name}${found === name ? '' : `|${found}`}]]${body.slice(a.end)}`)
          return null
        }
        case 'list_tags': {
          const counts = new Map<string, number>()
          for (const p of notes()) for (const t of tagsOf(p)) counts.set(t, (counts.get(t) ?? 0) + 1)
          return [...counts].map(([tag, count]) => ({ tag, count })).sort((x, y) => x.tag.localeCompare(y.tag))
        }
        case 'notes_with_tag': {
          const tag = String(a.tag).toLowerCase()
          return notes().filter((p) => tagsOf(p).some((t) => t.toLowerCase() === tag || t.toLowerCase().startsWith(`${tag}/`)))
        }
        case 'list_tasks':
          return notes().flatMap(tasksOf)
        case 'asset_library':
          return [...files.keys()]
            .filter((p) => !isNote(p) && !p.startsWith('.') && p !== '_onyx/config.json')
            .map((p) => {
              const name = p.split('/').pop()!
              const used_by = notes().filter((n) => linksOf(n).some((l) => resolves(n, l) === p))
              const kind = /\.(png|jpe?g|gif|webp|svg)$/i.test(name) ? 'images' : /\.pdf$/i.test(name) ? 'docs' : 'otros'
              return { path: p, name, kind, size: 2048, used_by }
            })
        case 'read_vault_config': {
          const read = (f: string) => (files.has(f) ? JSON.parse(files.get(f)!) : null)
          return {
            onyx: read('_onyx/config.json'),
            daily_notes: read('.obsidian/daily-notes.json'),
            templates: read('.obsidian/templates.json'),
            templater: null,
          }
        }
        case 'write_vault_config': {
          const file = { onyx: '_onyx/config.json', daily_notes: '.obsidian/daily-notes.json', templates: '.obsidian/templates.json' }[
            a.kind as 'onyx'
          ]
          const current = files.has(file) ? JSON.parse(files.get(file)!) : {}
          files.set(file, JSON.stringify({ ...current, ...a.patch }, null, 2))
          return null
        }
        case 'ingest_asset': {
          const path = `_onyx/assets/otros/archivo-${files.size}.bin`
          files.set(path, '')
          return { asset: { path, size: 0, kind: 'otros', name: path.split('/').pop() }, deduped: false }
        }
        case 'list_snapshots':
          return []
        default:
          if (cmd.startsWith('plugin:')) return null
          console.warn('[mock] comando sin simular', cmd, a)
          return null
      }
    } catch (e) {
      return Promise.reject(e)
    }
  },
  { shouldMockEvents: true },
)

await import('../src/main')
