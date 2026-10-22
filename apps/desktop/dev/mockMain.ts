/**
 * Onyx en el navegador con un backend simulado en memoria (sin Tauri).
 * Sirve para ver y probar la UI rápido: `pnpm web:dev` y abrir /dev/mock.html.
 * Las notas de ejemplo son el corpus de pruebas de packages/format.
 * Cada escritura queda en `window.__onyxWrites` para inspeccionarla.
 */
import { mockConvertFileSrc, mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import { resolveWiki } from '@onyx/format'

const fixtures = import.meta.glob('../../../packages/format/fixtures/vault/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

const files = new Map<string, string>()
for (const [p, content] of Object.entries(fixtures)) files.set(p.split('/').pop()!, content)
files.set('Otra nota.md', '# Otra nota\n\nEnlazada desde [[obsidian-completa]].\n')
files.set('Carpeta/Sub nota.md', 'Una subnota.\n')

const writes: { path: string; body: string }[] = []
;(window as unknown as { __onyxWrites: typeof writes; __onyxFiles: typeof files }).__onyxWrites = writes
;(window as unknown as { __onyxFiles: typeof files }).__onyxFiles = files

function split(raw: string) {
  const m = /^---\r?\n[\s\S]*?\r?\n---\r?\n(?:\r?\n)*/.exec(raw)
  return m ? { header: m[0], body: raw.slice(m[0].length) } : { header: '', body: raw }
}

const title = (p: string) => p.split('/').pop()!.replace(/\.md$/, '')
const err = (code: string, message: string) => Promise.reject({ code, message })

mockWindows('main')
mockConvertFileSrc('linux')
mockIPC(
  (cmd, payload) => {
    const a = (payload ?? {}) as Record<string, any>
    const notes = () => [...files.keys()].filter((p) => p.endsWith('.md')).sort()
    switch (cmd) {
      case 'vault_info':
        return { root: '/vault-simulado' }
      case 'list_notes':
        return notes().map((path) => ({ path, title: title(path), updated: null }))
      case 'list_files':
        return [...files.keys()].sort()
      case 'read_note': {
        const raw = files.get(a.path)
        if (raw === undefined) return err('not_found', a.path)
        return { path: a.path, frontmatter: {}, body: split(raw).body }
      }
      case 'write_note': {
        const { header } = split(files.get(a.path) ?? '')
        files.set(a.path, header + a.body)
        writes.push({ path: a.path, body: a.body })
        console.info('[mock] write_note', a.path)
        return null
      }
      case 'create_note': {
        const base = (a.title || a.fallback).replace(/[\\/:*?"<>|#^[\]]/g, ' ').trim()
        let name = `${base}.md`
        for (let n = 1; files.has(name); n++) name = `${base} ${n}.md`
        files.set(name, '')
        return name
      }
      case 'delete_note':
        files.delete(a.path)
        return `.trash/${a.path}`
      case 'rename_note': {
        const dir = a.path.includes('/') ? a.path.slice(0, a.path.lastIndexOf('/') + 1) : ''
        const next = `${dir}${a.newTitle}.md`
        if (files.has(next)) return err('exists', next)
        files.set(next, files.get(a.path) ?? '')
        files.delete(a.path)
        return { path: next, updated: [] }
      }
      case 'resolve_link':
        return resolveWiki(a.from, a.target, [...files.keys()])
      case 'search_notes': {
        const q = String(a.query).toLowerCase()
        return notes()
          .filter((p) => files.get(p)!.toLowerCase().includes(q) || p.toLowerCase().includes(q))
          .map((p) => ({ path: p, title: title(p), snippet: `${a.query}…` }))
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
  },
  { shouldMockEvents: true },
)

await import('../src/main')
