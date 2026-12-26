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
import pluginManifest from '../../../docs/ejemplo-plugin/manifest.json'
import pluginCode from '../../../docs/ejemplo-plugin/main.js?raw'
import { addDays, frontmatterBlock, isoDate, parseTaskLine, parseTaskMeta, parseYamlObject, resolveWiki } from '@onyx/format'

const fixtures = import.meta.glob('../../../packages/format/fixtures/vault/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

const day = (n: number) => isoDate(addDays(new Date(), n))

/** Archivos del vault simulado; `paths()` da la lista sin rehacerla en cada enlace */
class Files extends Map<string, string> {
  private list: string[] | null = null
  set(k: string, v: string) {
    if (!this.has(k)) this.list = null
    return super.set(k, v)
  }
  delete(k: string) {
    this.list = null
    return super.delete(k)
  }
  clear() {
    this.list = null
    super.clear()
  }
  paths(): string[] {
    return (this.list ??= [...this.keys()])
  }
}
const files = new Files()
for (const [p, content] of Object.entries(fixtures)) files.set(p.split('/').pop()!, content)
files.set('Otra nota.md', '# Otra nota\n\nEnlazada desde [[obsidian-completa]]. Hablando del Proyecto Onyx sin enlazarlo.\n\nUna frase clave para citar. ^clave\n')
files.set('Carpeta/Sub nota.md', 'Una subnota.\n')
// una página con icono y portada (la cabecera más alta)
files.set(
  'Con portada.md',
  '---\nicon: "🚀"\nbanner: gradient:aurora\n---\n# Con portada\n\n' + Array.from({ length: 40 }, (_, i) => `Párrafo ${i + 1} de una página larga con portada.`).join('\n\n') + '\n\n## Final\n\nEl final.\n',
)
files.set('Enlaza a portada.md', 'Ir al [[Con portada#Final]].\n')
// ?bulk=5000: un proyecto grande, para ver cómo aguanta la interfaz
const bulk = Number(new URLSearchParams(location.search).get('bulk') ?? 0)
for (let i = 0; i < bulk; i++) {
  files.set(`Masa ${i % 40}/Nota ${i}.md`, `# Nota ${i}\n\nCon [[Nota ${(i + 1) % bulk}]] y #masa${i % 9}.\n`)
}
// ?long=3000: una nota muy larga (bloques variados), para medir el editor
const long = Number(new URLSearchParams(location.search).get('long') ?? 0)
if (long) {
  const kinds = [
    (i: number) => `## Sección ${i}`,
    (i: number) => `Párrafo ${i} con **negrita**, *cursiva*, \`código\` y un [[Otra nota|enlace]] a otra página. ${'Texto de relleno. '.repeat(6)}`,
    (i: number) => `- Elemento ${i}\n- Otro elemento con #etiqueta${i % 7}`,
    (i: number) => `- [ ] Tarea ${i} 📅 2026-11-${String((i % 28) + 1).padStart(2, '0')}`,
    (i: number) => `> Cita ${i}: ${'algo que alguien dijo. '.repeat(3)}`,
    (i: number) => '```js\nconst x' + i + ' = ' + i + '\nconsole.log(x' + i + ')\n```',
  ]
  files.set('Larga.md', Array.from({ length: long }, (_, i) => kinds[i % kinds.length](i)).join('\n\n') + '\n')
}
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
// fase 3: propiedades, bases de datos, consultas, Kanban y callouts propios
files.set('Libros/Dune.md', '---\nautor: Frank Herbert\nestado: leído\npaginas: 600\nnota: 9\nleido: 2026-03-14\ntags:\n  - libro\n  - scifi\n---\n\nUn clásico. Valoración:: excelente\n')
files.set('Libros/Neuromante.md', '---\nautor: William Gibson\nestado: pendiente\npaginas: 300\ntags: [libro]\n---\n\n- [ ] Comprarlo 📅 ' + day(2) + '\n')
files.set('Libros/Solaris.md', '---\nautor: Stanisław Lem\nestado: leyendo\npaginas: 220\nnota: 8\ntags: [libro]\n---\n\nVoy por la mitad. [prestado:: Ana]\n')
files.set(
  'Biblioteca.base',
  '# Mis libros\nfilters:\n  and:\n    - file.hasTag("libro")\nformulas:\n  paginas_dia: paginas / 30\nproperties:\n  note.estado:\n    displayName: Estado\nviews:\n  - type: table\n    name: Todos\n    order:\n      - file.name\n      - autor\n      - estado\n      - paginas\n      - nota\n    sort:\n      - property: paginas\n        direction: DESC\n  - type: cards\n    name: Galería\n    order:\n      - file.name\n      - autor\n',
)
files.set(
  'Panel.md',
  [
    '# Panel',
    '',
    'Libros que no he terminado:',
    '',
    '```dataview',
    'TABLE autor AS "Autor", paginas',
    'FROM #libro',
    'WHERE estado != "leído"',
    'SORT paginas DESC',
    '```',
    '',
    '```tasks',
    'not done',
    'due before in 7 days',
    'sort by due',
    '```',
    '',
    '![[Biblioteca.base]]',
    '',
    '> [!receta] Tortilla',
    '> Huevos y patatas.',
    '',
  ].join('\n'),
)
files.set(
  'Tablero.md',
  '---\n\nkanban-plugin: basic\n\n---\n\n## Pendiente\n\n- [ ] Escribir el capítulo 2\n- [ ] Revisar [[Otra nota]]\n\n## En curso\n\n- [ ] Diseñar la portada #idea\n\n## Hecho\n\n**Complete**\n- [x] Capítulo 1\n\n\n%% kanban:settings\n```\n{"kanban-plugin":"basic"}\n```\n%%',
)
files.set(
  'Bloques especiales.md',
  [
    '# Bloques especiales',
    '',
    'La energía es $E = mc^2$ y cuesta $5 o $10 (eso es texto). También $$\\sum_{i=1}^n i$$ en línea.',
    '',
    '$$',
    '\\int_0^1 x^2\\,dx = \\frac{1}{3}',
    '$$',
    '',
    '```mermaid',
    'graph LR',
    '  A[Idea] --> B{¿Vale?}',
    '  B -->|Sí| C[Nota]',
    '  B -->|No| D[Papelera]',
    '```',
    '',
    '```music-abc',
    'X:1',
    'T:Escala',
    'M:4/4',
    'L:1/8',
    'K:G',
    'GABc defg | gfed cBAG |]',
    '```',
    '',
    '> [!multi-column]',
    '>',
    '>> [!blank]',
    '>> Columna izquierda con **texto**.',
    '>',
    '>> [!tip] Derecha',
    '>> Una caja como columna.',
    '',
    '![[Otra nota]]',
    '',
    '![[Libros/Dune#Inexistente]]',
    '',
    '![[Bloques especiales#Bloques especiales]]',
    '',
    '![[Otra nota#^clave]]',
    '',
  ].join('\n'),
)
files.set('.obsidian/appearance.json', JSON.stringify({ enabledCssSnippets: ['callouts'] }))
files.set('.obsidian/snippets/callouts.css', '.callout[data-callout="receta"] {\n  --callout-color: 232, 89, 12;\n  --callout-icon: lucide-chef-hat;\n}\n')
files.set('_onyx/assets/docs/viejo.pdf', '')
// medios de verdad (dev/fixtures) para probar visores: imagen, PDF, audio
files.set('Medios/doc.pdf', '')
files.set('Medios/foto.png', '')
files.set('Medios/tono.mp3', '')
files.set('Medios/informe.docx', '')
files.set(
  'Medios.md',
  ['# Medios', '', '![foto|400](Medios/foto.png)', '', '![doc](Medios/doc.pdf)', '', '![tono](Medios/tono.mp3)', '', '[informe.docx](Medios/informe.docx)', '', 'Fin.', ''].join('\n'),
)

const writes: { path: string; body: string }[] = []
;(window as unknown as { __onyxWrites: typeof writes; __onyxFiles: typeof files }).__onyxWrites = writes
;(window as unknown as { __onyxFiles: typeof files }).__onyxFiles = files

function split(raw: string) {
  const m = /^---\r?\n[\s\S]*?\r?\n---\r?\n(?:\r?\n)*/.exec(raw)
  return m ? { header: m[0], body: raw.slice(m[0].length) } : { header: '', body: raw }
}

/** Frontmatter de una cabecera `---…---` (el de verdad lo lee Rust con serde_yaml). */
function yaml(header: string): Record<string, unknown> {
  const inner = header.replace(/^---\r?\n/, '').replace(/\r?\n---[\s\S]*$/, '')
  const out = parseYamlObject(inner)
  // como serde_yaml → JSON: las fechas quedan como texto
  for (const [k, v] of Object.entries(out)) if (v instanceof Date) out[k] = v.toISOString().slice(0, 10)
  return out
}

const toYaml = frontmatterBlock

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
  if (l.wiki) return resolveWiki(src, l.target, files.paths())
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

// sync simulado: un remoto cuya URL contiene "conflicto" devuelve conflictos
const sync = {
  enabled: false,
  remote: null as string | null,
  changes: 2,
  merging: false,
  account: null as null | { login: string; name: string; email: null; avatar_url: null },
  settings: { autosync: false, interval: 10 },
}
// `?autosync=1`: proyecto ya sincronizado con GitHub y con autosync
if (new URLSearchParams(location.search).get('autosync') === '1') {
  Object.assign(sync, { enabled: true, remote: 'https://github.com/yo/notas.git', settings: { autosync: true, interval: 10 } })
}
// `?vaultjson=URL`: un vault de verdad volcado a JSON ({ ruta: contenido }),
// para medir con datos reales (solo para pruebas locales)
const vaultJson = new URLSearchParams(location.search).get('vaultjson')
if (vaultJson) {
  const data = (await fetch(vaultJson).then((r) => r.json())) as Record<string, string>
  files.clear()
  for (const [p, content] of Object.entries(data)) files.set(p, content)
}

// `?gone=1`: proyecto sincronizado con un repositorio que se borró en GitHub
if (new URLSearchParams(location.search).get('gone') === '1') {
  Object.assign(sync, {
    enabled: true,
    remote: 'https://github.com/demo-onyx/borrado.git',
    account: { login: 'demo-onyx', name: 'Demo', email: null, avatar_url: null },
  })
}
// `?syncfail=sync_auth` (o `sync_network`…): sincronizar falla con ese error
const syncFail = new URLSearchParams(location.search).get('syncfail')
if (syncFail) {
  Object.assign(sync, {
    enabled: true,
    remote: 'https://github.com/demo-onyx/notas.git',
    account: { login: 'demo-onyx', name: 'Demo', email: null, avatar_url: null },
  })
}
const syncStatus = () => ({
  enabled: sync.enabled,
  branch: 'main',
  remote: sync.remote,
  changes: sync.enabled ? sync.changes : 0,
  ahead: 0,
  behind: 0,
  last_commit: sync.enabled ? Date.now() - 3_600_000 : null,
  merging: sync.merging,
})
// `?device=0`: build sin app OAuth (solo token)
const deviceFlow = new URLSearchParams(location.search).get('device') !== '0'
let devicePolls = 0
const syncInfo = () => ({ status: syncStatus(), account: sync.account, device_flow: deviceFlow, settings: sync.settings })
const sampleConflicts = () => [
  {
    path: 'Otra nota.md',
    kind: 'text',
    deleted_by: null,
    chunks: [
      { kind: 'same', text: '# Otra nota\n\n', ours: '', theirs: '', base: '' },
      {
        kind: 'conflict',
        text: '',
        ours: 'Enlazada desde aquí, editada en el portátil.\n',
        theirs: 'Enlazada desde el móvil con otro texto.\n',
        base: 'Enlazada desde [[obsidian-completa]].\n',
      },
      { kind: 'same', text: '\nUna frase clave para citar. ^clave\n', ours: '', theirs: '', base: '' },
    ],
  },
  { path: '_onyx/assets/images/foto.png', kind: 'binary', deleted_by: null, chunks: [] },
  { path: 'Carpeta/Sub nota.md', kind: 'deleted', deleted_by: 'theirs', chunks: [] },
]
;(window as unknown as { __onyxSync: typeof sync }).__onyxSync = sync

// proyecto abierto (null = pantalla de proyectos)
const firstRunMock = new URLSearchParams(location.search).get('firstrun') === '1'
const vaultsDir = { value: '/home/demo/Documentos/Onyx' }
const vaultOpen: { root: string | null } = { root: new URLSearchParams(location.search).get('welcome') === '1' || firstRunMock ? null : '/vault-simulado' }
if (new URLSearchParams(location.search).get('journal') === '1') files.set('_onyx/config.json', JSON.stringify({ journal: { enabled: true } }))
// `?sections=1`: «Otra nota» fijada en una sección de la barra lateral
if (new URLSearchParams(location.search).get('sections') === '1')
  files.set('_onyx/config.json', JSON.stringify({ sections: [{ id: 's1', name: 'Fijadas', items: ['Otra nota.md'] }] }))
if (new URLSearchParams(location.search).get('project')) files.set('_onyx/config.json', JSON.stringify({ project: { name: new URLSearchParams(location.search).get('project') } }))
/** Orden de la lista de proyectos (vacío = el de siempre) */
const vaultOrder: string[] = []

// papelera: lo borrado guarda sus archivos para poder restaurarlos
const trash = new Map<string, { original: string; deleted: string; group: string | null; files: Map<string, string>; dir: boolean }>()

// plugin de ejemplo (docs/ejemplo-plugin), activado
const plugins = { enabled: new Set(['contador']), data: null as unknown }
const pluginList = () => [
  { id: 'contador', ...pluginManifest, enabled: plugins.enabled.has('contador'), error: null },
]
files.set('Unity C#.md', '# Variables\n\nTexto de C#.\n')
files.set(
  'Importado.md',
  [
    'Ver [[Unity C#]] y [[Unity C##Variables|sus variables]].',
    '',
    '> [!aside] 💡',
    '> En Java las strings son objetos.',
    '',
    '> [!aside-blue] 📌',
    '> Un destacado azul.',
    '>',
    '> ```js',
    "> const unaLineaMuyLargaQueNoCabe = ['uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once']",
    '> ```',
    '',
    '> [!NOTE] Nota',
    '> ```js',
    "> const otraLineaMuyLargaQueTampocoCabe = ['uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez']",
    '> ```',
    '',
    '> [!toggle]+ Desplegable',
    '> ```js',
    "> const yOtraLineaMuyLargaDentroDelDesplegable = ['uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve']",
    '> ```',
    '',
    '> [!multi-column]',
    '> > [!blank]',
    '> > ```js',
    "> > const columnaUnoConUnaLineaMuyLarga = ['uno', 'dos', 'tres', 'cuatro', 'cinco']",
    '> > ```',
    '>',
    '> > [!blank]',
    '> > Segunda columna.',
    '',
    '- \\#FF5733 no es una etiqueta',
    '',
  ].join('\n'),
)
files.set(
  'Código.md',
  [
    'Texto antes.',
    '',
    '```csharp',
    'public class Jugador : MonoBehaviour { [SerializeField] private float velocidad = 5f; private Rigidbody2D cuerpo; void Update() { cuerpo.linearVelocity = new Vector2(Input.GetAxis("Horizontal") * velocidad, cuerpo.linearVelocity.y); } }',
    '    int vida = 3;',
    '    // comentario',
    '```',
    '',
    'Texto después.',
    '',
  ].join('\n'),
)
files.set('Con plugin.md', 'Un bloque dibujado por un plugin:\n\n```contador\nhola mundo desde un plugin\n```\n')

// IA simulada: responde en trozos por el Channel, como el backend real
const ai = { provider: 'none', model: '', base_url: '', has_key: false }
const toChannel = (id: number, index: number, message: unknown) =>
  (window as unknown as { __TAURI_INTERNALS__: { runCallback: (id: number, data: unknown) => void } }).__TAURI_INTERNALS__.runCallback(
    id,
    { index, message },
  )

mockWindows('main')
mockConvertFileSrc('linux')
{
  // los archivos de dev/fixtures se sirven de verdad (Vite); el resto, como onyx://
  const internals = (window as unknown as { __TAURI_INTERNALS__: { convertFileSrc: (p: string, proto?: string) => string } }).__TAURI_INTERNALS__
  const asset = internals.convertFileSrc
  const FIXTURES = ['doc.pdf', 'foto.png', 'tono.mp3']
  internals.convertFileSrc = (p, proto) => {
    const name = p.split('/').pop() ?? ''
    if (/(^|\/)Medios\//.test(p) && FIXTURES.includes(name)) return `/dev/fixtures/${name}`
    // el resto de imágenes del proyecto simulado: una de muestra (no hay archivos de verdad)
    if (proto === 'onyx' && /\.(png|jpe?g|gif|webp)$/i.test(name)) return '/dev/fixtures/foto.png'
    return asset(p, proto)
  }
}
// archivos .md sueltos (loose.rs): `?loose=1` llega uno como al abrirlo con Onyx
const looseFiles = new Map<number, { name: string; path: string; body: string; version: number; readonly: boolean }>()
const loosePending: number[] = []
const addLoose = (id: number, name: string, body: string, readonly = false) => {
  looseFiles.set(id, { name, path: `/home/demo/Descargas/${name}`, body, version: 1, readonly })
}
const looseTarget = (id: number) => {
  const f = looseFiles.get(id)!
  return { id, vault_rel: null, name: f.name, path: f.path }
}
if (new URLSearchParams(location.search).get('loose') === '1') {
  addLoose(1, 'Lista de la compra.md', '# Compra\n\n- [ ] pan\n- [x] café\n\n<div align="center">html</div>\n')
  loosePending.push(1)
}
const looseWrites: { id: number; body: string; base: string | null }[] = []
;(window as unknown as Record<string, unknown>).__onyxLoose = {
  writes: looseWrites,
  closed: [] as number[],
  /** Otro programa cambia (o borra, con `null`) el archivo */
  external: async (id: number, body: string | null) => {
    const f = looseFiles.get(id)!
    if (body === null) looseFiles.delete(id)
    else Object.assign(f, { body, version: f.version + 1 })
    const { emit } = await import('@tauri-apps/api/event')
    await emit('loose-changed', { id, gone: body === null })
  },
  /** Llega uno nuevo desde otra instancia (`onyx otra.md` con Onyx abierto) */
  arrive: async (id: number, name: string, body: string) => {
    addLoose(id, name, body)
    loosePending.push(id)
    const { emit } = await import('@tauri-apps/api/event')
    await emit('loose-open', null)
  },
}
/** Otro programa cambia una nota del proyecto (lo que avisaría el vigilante) */
;(window as unknown as Record<string, unknown>).__onyxExternal = async (path: string, content: string) => {
  files.set(path, content)
  const { emit } = await import('@tauri-apps/api/event')
  await emit('vault-changed', { paths: [path] })
}
// `?many=10000`: un proyecto enorme (medir la interfaz con miles de notas)
{
  const many = Number(new URLSearchParams(location.search).get('many') ?? 0)
  // `&flat`: todas en la raíz, sin carpetas
  const folders = new URLSearchParams(location.search).has('flat') ? [''] : ['Diario/', 'Proyectos/', 'Lecturas/', 'Ideas/', 'Trabajo/Clientes/', 'Trabajo/Reuniones/', 'Personal/', 'Archivo/2025/', 'Archivo/2024/']
  for (let i = 0; i < many; i++) {
    const link = `Nota ${(i * 7919) % many}`
    files.set(`${folders[i % folders.length]}Nota ${i}.md`, `# Nota ${i}\n\nTexto de la nota ${i} con un enlace a [[${link}]] y #etiqueta${i % 40}.\n\n- [ ] tarea ${i}\n`)
  }
}
// colores del escritorio simulados (un KDE con Breeze oscuro)
let systemColors: Record<string, string | null> = { scheme: null, bg: '#202326', surface: '#141618', text: '#fcfcfc', text_dim: '#a1a9b1', accent: '#3daee9', source: 'kde' }
;(window as unknown as Record<string, unknown>).__onyxSystemColors = async (c: Record<string, string | null>) => {
  systemColors = c
  const { emit } = await import('@tauri-apps/api/event')
  await emit('system-colors', c)
}
const newer = new URLSearchParams(location.search).get('update')
mockIPC(
  (cmd, payload) => {
    const a = (payload ?? {}) as Record<string, any>
    try {
      switch (cmd) {
        case 'vault_info':
          return vaultOpen.root ? { root: vaultOpen.root } : null
        case 'loose_pending':
          return loosePending.splice(0).map(looseTarget)
        case 'loose_open_dropped':
          return []
        case 'system_colors':
          return systemColors
        case 'loose_reveal':
          ;((window as unknown as { __onyxLoose: { revealed: number[] } }).__onyxLoose.revealed ??= []).push(a.id)
          return null
        case 'loose_pick':
          addLoose(2, 'Otra nota.md', 'Texto de **otra** nota.\n')
          return [looseTarget(2)]
        case 'loose_read': {
          if (looseFiles.get(a.id)?.name === 'gigante.md') return Promise.reject({ code: 'loose_too_big', message: '80.0 MB' })
          const f = looseFiles.get(a.id)
          if (!f) return Promise.reject({ code: 'loose_missing', message: '' })
          // «enorme.md»: más de lo que aguanta el editor, entero como texto
          if (f.name === 'enorme.md') {
            const line = 'Una línea de un archivo muy grande, con **marcas** que no se interpretan.\n'
            return { body: `---\ntitle: enorme\n---\n${line.repeat(40000)}FIN`, frontmatter: true, readonly: false, hash: `h${f.version}`, large: true }
          }
          return { body: f.body, frontmatter: false, readonly: f.readonly, hash: `h${f.version}`, large: false }
        }
        case 'loose_write': {
          const f = looseFiles.get(a.id)
          if (a.base && !f) return Promise.reject({ code: 'loose_missing', message: '' })
          if (a.base && f && a.base !== `h${f.version}`) return Promise.reject({ code: 'loose_changed', message: '' })
          looseWrites.push({ id: a.id, body: a.body, base: a.base })
          if (f) Object.assign(f, { body: a.body, version: f.version + 1 })
          else addLoose(a.id, 'recuperado.md', a.body)
          return `h${looseFiles.get(a.id)!.version}`
        }
        case 'loose_close':
          ;((window as unknown as { __onyxLoose: { closed: number[] } }).__onyxLoose.closed).push(a.id)
          return null
        case 'open_vault':
        case 'create_vault':
          vaultOpen.root = cmd === 'open_vault' ? a.path : `${a.parent || '/home/demo/Documentos/Onyx'}/${a.name}`
          return { root: vaultOpen.root }
        case 'close_vault':
          vaultOpen.root = null
          return null
        case 'rename_vault':
          // el simulado no mueve nada: solo cuenta la ruta nueva
          ;(window as unknown as { __onyxRenamedVault: unknown }).__onyxRenamedVault = { from: a.root, name: a.name }
          {
            // «Ocupado» ya existe al lado: como el núcleo, «Ocupado 2»
            const parent = String(a.root).replace(/\/[^/]*$/, '')
            vaultOpen.root = `${parent}/${a.name === 'Ocupado' ? 'Ocupado 2' : a.name}`
          }
          return { root: vaultOpen.root }
        case 'list_vaults': {
          const project = (files.has('_onyx/config.json') ? JSON.parse(files.get('_onyx/config.json')!) : {}).project ?? {}
          const all = [
            { root: '/vault-simulado', name: project.name || 'vault-simulado', exists: true, icon: project.icon ?? null, icon_color: project.iconColor ?? null, description: project.description ?? null },
            { root: '/home/demo/Documentos/Onyx/Trabajo', name: 'Trabajo', exists: true, icon: null, icon_color: null, description: 'Notas del trabajo' },
            { root: '/home/demo/Notas viejas', name: 'Notas viejas', exists: false, icon: null, icon_color: null, description: null },
          ]
          // `?firstrun=1`: equipo recién estrenado, sin proyectos (bienvenida de primer uso)
          if (firstRunMock) return []
          return vaultOrder.length ? vaultOrder.map((r) => all.find((v) => v.root === r)!).filter(Boolean) : all
        }
        case 'reorder_vaults':
          vaultOrder.splice(0, vaultOrder.length, ...(a.roots as string[]))
          return null
        case 'open_vault_file':
          ;(window as unknown as { __onyxOpened: string[] }).__onyxOpened = [
            ...((window as unknown as { __onyxOpened?: string[] }).__onyxOpened ?? []),
            a.path,
          ]
          return null
        case 'open_vault_folder':
          ;(window as unknown as { __onyxOpened?: string }).__onyxOpened = a.root
          return null
        case 'forget_vault':
          return [{ root: '/vault-simulado', name: 'vault-simulado', exists: true, icon: null, icon_color: null }]
        case 'set_ui_lang':
          return null
        case 'default_vaults_dir':
          return vaultsDir.value
        case 'set_vaults_dir':
          vaultsDir.value = String(a.path)
          ;(window as unknown as { __onyxVaultsDir: string }).__onyxVaultsDir = vaultsDir.value
          return vaultsDir.value
        case 'index_status':
          return true
        case 'page_icons':
          return notes().flatMap((path) => {
            const fm = yaml(split(files.get(path)!).header)
            const icon = typeof fm.icon === 'string' ? fm.icon : fm['kanban-plugin'] ? 'LiSquareKanban' : null
            return icon ? [{ path, icon, color: typeof fm.iconColor === 'string' ? fm.iconColor : null }] : []
          })
        case 'relocate_notes':
          return applyMoves(a.moves as [string, string][])
        case 'list_notes':
          return notes().map((path) => ({ path, title: title(path), updated: null }))
        case 'list_files':
          return [...files.keys()].filter((f) => !f.startsWith('.')).sort()
        case 'read_note': {
          const raw = files.get(a.path)
          if (raw === undefined) return err('not_found', a.path)
          // las pruebas simulan un archivo que no es texto UTF-8
          if ((window as unknown as { __onyxUnreadable?: string }).__onyxUnreadable === a.path) {
            return Promise.reject({ code: 'not_text', message: `no es texto UTF-8: ${a.path}` })
          }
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
          // las pruebas simulan un disco que falla (lleno, archivo bloqueado…)
          const fail = (window as unknown as { __onyxFailWrites?: number }).__onyxFailWrites ?? 0
          if (fail > 0) {
            ;(window as unknown as { __onyxFailWrites?: number }).__onyxFailWrites = fail - 1
            return Promise.reject({ code: 'io', message: 'disco lleno' })
          }
          // un archivo marcado de solo lectura (chmod 444): no se cambia
          if ((window as unknown as { __onyxReadOnly?: string }).__onyxReadOnly === a.path) return err('read_only', a.path)
          const { header } = split(files.get(a.path) ?? '')
          const same = a.frontmatter === null || JSON.stringify(yaml(header)) === JSON.stringify(a.frontmatter ?? {})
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
          const base = String(a.path).split('/').pop()!
          let name = base
          for (let n = 1; trash.has(name); n++) name = base.replace(/(\.\w+)?$/, (ext) => ` ${n}${ext}`)
          const moved = new Map<string, string>()
          for (const f of [...files.keys()]) {
            if (f === a.path || f.startsWith(`${a.path}/`)) {
              moved.set(f.slice(String(a.path).length), files.get(f)!)
              files.delete(f)
            }
          }
          trash.set(name, { original: a.path, deleted: new Date().toISOString(), group: a.group ?? null, files: moved, dir: cmd === 'trash_path' && !String(a.path).match(/\.(md|base)$/) })
          return `.trash/${name}`
        }
        case 'list_trash':
          return [...trash.entries()]
            .map(([name, t]) => ({
              name,
              original: t.original,
              deleted: t.deleted,
              is_dir: t.dir,
              group: t.group,
              notes: [...t.files.keys()].filter((k) => k.endsWith('.md') || (k === '' && name.endsWith('.md'))).length,
            }))
            .sort((x, y) => y.deleted.localeCompare(x.deleted))
        case 'restore_trash':
          return (a.names as string[]).map((name) => {
            const t = trash.get(name)
            if (!t) throw new Error(name)
            let target = t.original
            for (let n = 1; files.has(target) || [...files.keys()].some((f) => f.startsWith(`${target}/`)); n++) {
              target = t.original.replace(/(\.\w+)?$/, (ext: string) => ` ${n}${ext}`)
            }
            for (const [rest, text] of t.files) files.set(`${target}${rest}`, text)
            trash.delete(name)
            return target
          })
        case 'purge_trash':
          if ((a.names as string[]).length === 0) trash.clear()
          for (const name of a.names as string[]) trash.delete(name)
          return null
        case 'link_preview':
          return { title: 'Ejemplo de página web', description: 'Descripción de la página, leída de sus metadatos.' }
        case 'delete_vault':
          if (a.root === vaultOpen.root) vaultOpen.root = null
          return [{ root: '/home/demo/Documentos/Onyx/Trabajo', name: 'Trabajo', exists: true, icon: null, icon_color: null }]
        case 'reveal_path':
        case 'open_logs':
          return null
        case 'client_log':
          ;(window as unknown as { __onyxLog: unknown[] }).__onyxLog ??= []
          ;(window as unknown as { __onyxLog: unknown[] }).__onyxLog.push(a)
          return null
        case 'plugin:dialog|save': {
          const name = String((a.options as { defaultPath?: string } | undefined)?.defaultPath ?? 'exportado')
          return `/home/demo/Descargas/${name}`
        }
        case 'export_save':
        case 'export_pdf':
          // para las pruebas: lo que se habría escrito
          ;(window as unknown as { __onyxExport: unknown }).__onyxExport = { cmd, ...a }
          return null
        case 'ingest_path': {
          const name = decodeURIComponent(String(a.src).split('/').pop() ?? 'archivo')
          const kind = /\.(png|jpe?g|gif|webp|svg)$/i.test(name) ? 'images' : /\.(mp3|ogg|wav|m4a|flac)$/i.test(name) ? 'audio' : 'docs'
          const path = `_onyx/assets/${kind}/${name}`
          files.set(path, '')
          return { asset: { path, size: 1, kind, name }, deduped: false }
        }
        case 'cover_search': {
          const hue = (i: number) => (i * 47 + String(a.query).length * 13) % 360
          return Array.from({ length: 12 }, (_, i) => {
            const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="200"><defs><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="hsl(${hue(i)},70%,55%)"/><stop offset="1" stop-color="hsl(${hue(i) + 60},70%,40%)"/></linearGradient></defs><rect width="480" height="200" fill="url(#g)"/></svg>`
            const url = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
            return { thumb: url, full: url, title: `${a.query} ${i + 1}`, credit: a.source === 'nasa' ? 'NASA' : a.source === 'met' ? 'The Met' : 'Wikimedia Commons' }
          })
        }
        case 'cover_download':
        case 'cover_save': {
          const path = `_onyx/covers/portada-${files.size}.jpg`
          files.set(path, '')
          return path
        }
        case 'cover_release':
          return true
        case 'latest_release':
          return { version: newer ?? '0.2.0', url: 'https://github.com/Amariless/Onyx/releases', download: newer ? 'https://example.com/Onyx.apk' : null, notes: 'Tareas más claras.\n\n**Descargas**\n- Windows' }
        case 'plugin:app|version':
          return '0.2.0'
        // ?update=9.9.9: hay una versión nueva publicada
        case 'plugin:updater|check':
          return newer ? { rid: 1, currentVersion: '0.2.0', version: newer, body: 'Tareas más claras y títulos largos enteros.', rawJson: {} } : null
        case 'plugin:updater|download':
          a.onEvent.onmessage({ event: 'Started', data: { contentLength: 100 } })
          a.onEvent.onmessage({ event: 'Progress', data: { chunkLength: 40 } })
          return new Promise((done) => setTimeout(() => done(2), 700))
        case 'plugin:updater|install':
        case 'plugin:process|restart':
        case 'download_update':
          ;((window as any).__onyxUpdate ??= []).push(cmd)
          return null
        case 'rename_note': {
          const ext = a.path.endsWith('.base') ? 'base' : 'md'
          const next = `${dirOf(a.path) ? `${dirOf(a.path)}/` : ''}${a.newTitle}.${ext}`
          if (files.has(next) && next.toLowerCase() !== a.path.toLowerCase()) return err('exists', next)
          return applyMoves(pageMoves(a.path, next))
        }
        case 'move_page': {
          const next = `${a.toDir ? `${a.toDir}/` : ''}${a.path.split('/').pop()}`
          return applyMoves(pageMoves(a.path, next))
        }
        case 'resolve_link':
          return resolveWiki(a.from, a.target, files.paths())
        case 'search_notes': {
          const q = String(a.query).toLowerCase()
          return notes()
            .filter((p) => files.get(p)!.toLowerCase().includes(q) || p.toLowerCase().includes(q))
            .map((p) => ({ path: p, title: title(p), snippet: `\uE000${a.query}\uE001…` }))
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
            // como facts::find_mentions: ni [[enlaces]] ni [texto](destino) cuentan
            const masked = body.replace(/\[\[[^\]]*\]\]|\[[^\]]*\]\([^)]*\)/g, (m) => ' '.repeat(m.length)).toLowerCase()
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
            .filter((p) => !isNote(p) && !p.endsWith('.base') && !p.startsWith('.') && p !== '_onyx/config.json')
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
            types: read('.obsidian/types.json'),
            appearance: read('.obsidian/appearance.json'),
          }
        }
        case 'css_snippets': {
          const enabled: string[] = files.has('.obsidian/appearance.json')
            ? (JSON.parse(files.get('.obsidian/appearance.json')!).enabledCssSnippets ?? [])
            : []
          return enabled.filter((n) => files.has(`.obsidian/snippets/${n}.css`)).map((name) => ({ name, css: files.get(`.obsidian/snippets/${name}.css`)! }))
        }
        case 'note_records':
          return [...files.keys()]
            .filter((f) => !f.startsWith('.') && f !== '_onyx/config.json')
            .sort()
            .map((path) => {
              const note = isNote(path)
              const { header, body } = split(files.get(path) ?? '')
              const fields: { key: string; value: string; line: number }[] = []
              if (note) {
                body.split('\n').forEach((line, i) => {
                  const inline = [...line.matchAll(/[[(]([^[\]()]+?)::\s*([^\])]*)[\])]/g)]
                  if (inline.length) for (const m of inline) fields.push({ key: m[1].trim(), value: m[2].trim(), line: i })
                  else {
                    const m = /^(?:[-*+]\s+)?([^:[\]()`#]+?)::\s*(.*)$/.exec(line.replace(/^.*?([\p{L}][\p{L}\s]*::)/u, '$1'))
                    if (m) fields.push({ key: m[1].trim(), value: m[2].trim(), line: i })
                  }
                })
              }
              return {
                path,
                size: (files.get(path) ?? '').length,
                ctime: Date.now() - 86400000 * 30,
                mtime: Date.now() - 86400000 * (path.length % 7),
                frontmatter: note ? yaml(header) : {},
                fields,
                tags: note ? tagsOf(path) : [],
                links: note
                  ? linksOf(path).map((l) => ({ target: l.target, path: resolves(path, l), embed: /!\[/.test(split(files.get(path)!).body.split('\n')[l.line]) }))
                  : [],
              }
            })
        case 'set_property': {
          const { header, body } = split(files.get(a.path) ?? '')
          const fm = yaml(header)
          if (a.remove) delete fm[a.key]
          else fm[a.key] = a.value
          files.set(a.path, toYaml(fm) + body)
          writes.push({ path: a.path, body: `${a.key}=${JSON.stringify(a.value)}` })
          return null
        }
        case 'write_text':
          files.set(a.path, a.content)
          writes.push({ path: a.path, body: a.content })
          return null
        case 'create_file': {
          const base = (a.title || a.fallback).replace(/[\\/:*?"<>|#^[\]]/g, ' ').trim()
          const dir = a.dir ? `${a.dir}/` : ''
          let name = `${dir}${base}.${a.ext}`
          for (let n = 1; files.has(name); n++) name = `${dir}${base} ${n}.${a.ext}`
          files.set(name, a.content ?? '')
          return name
        }
        case 'write_vault_config': {
          // las pruebas simulan un archivo de ajustes que no se puede escribir
          const failConfig = (window as unknown as { __onyxFailConfig?: number }).__onyxFailConfig ?? 0
          if (failConfig > 0) {
            ;(window as unknown as { __onyxFailConfig?: number }).__onyxFailConfig = failConfig - 1
            return Promise.reject({ code: 'io', message: 'sin permiso' })
          }
          const file = {
            onyx: '_onyx/config.json',
            daily_notes: '.obsidian/daily-notes.json',
            templates: '.obsidian/templates.json',
            types: '.obsidian/types.json',
          }[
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
        case 'ai_settings':
          return { ...ai }
        case 'ai_save_settings':
          Object.assign(ai, a.settings)
          if (typeof a.key === 'string') ai.has_key = a.key !== ''
          return { ...ai }
        case 'ai_run': {
          const channel = a.onEvent as { id: number }
          const asked = String(a.messages.at(-1)?.content ?? '').split('\n')[0]
          const words = `**Respuesta simulada** a: ${asked}`.split(' ')
          return new Promise<null>((resolve) => {
            words.forEach((w, i) => setTimeout(() => toChannel(channel.id, i, { type: 'text', text: (i ? ' ' : '') + w }), 20 * i))
            setTimeout(() => {
              toChannel(channel.id, words.length, { type: 'done', stop: 'end_turn' })
              resolve(null)
            }, 20 * words.length + 10)
          })
        }
        case 'ai_cancel':
          return null
        case 'list_plugins':
          return pluginList()
        case 'plugin_source':
          return pluginCode
        case 'set_plugin_enabled':
          if (a.enabled) plugins.enabled.add(a.id)
          else plugins.enabled.delete(a.id)
          return pluginList()
        case 'plugin_data':
          return plugins.data
        case 'save_plugin_data':
          plugins.data = a.data
          return null
        case 'sync_info':
          return syncInfo()
        case 'sync_init':
          sync.enabled = true
          return syncInfo()
        case 'sync_remove_remote':
          sync.remote = null
          return syncInfo()
        case 'github_account':
          return { account: sync.account, device_flow: deviceFlow }
        case 'sync_set_remote':
          sync.remote = a.url
          return syncInfo()
        case 'sync_save_settings':
          sync.settings = a.settings
          return syncInfo()
        case 'sync_now': {
          const w = window as unknown as { __onyxSyncs?: number }
          w.__onyxSyncs = (w.__onyxSyncs ?? 0) + 1
          if (!sync.enabled) return err('sync_not_repo', 'no es un repositorio')
          // un repositorio borrado en GitHub
          if (sync.remote?.includes('borrado')) return err('sync_remote_gone', 'el repositorio remoto ya no existe')
          if (syncFail && sync.remote) return err(syncFail, 'remote: Invalid username or token. Password authentication is not supported for Git operations.')
          if (sync.remote?.includes('conflicto')) {
            sync.merging = true
            return { outcome: 'conflicts', changed: [], conflicts: sampleConflicts(), status: syncStatus() }
          }
          sync.changes = 0
          return { outcome: sync.remote ? 'pushed' : 'committed', changed: [], conflicts: [], status: syncStatus() }
        }
        case 'sync_resolve':
          ;(window as unknown as { __onyxResolutions: unknown }).__onyxResolutions = a.resolutions
          sync.merging = false
          sync.changes = 0
          return { outcome: 'merged', changed: [], conflicts: [], status: syncStatus() }
        case 'sync_abort':
          sync.merging = false
          return syncInfo()
        case 'copy_text':
          ;(window as unknown as { __onyxCopied: string }).__onyxCopied = a.text
          return null
        case 'github_device_start':
          devicePolls = 0
          return { device_code: 'dev-123', user_code: 'ABCD-1234', verification_uri: 'https://github.com/login/device', expires_in: 900, interval: 1 }
        case 'github_device_poll':
          // GitHub confirma en el segundo sondeo
          if (++devicePolls < 2) return { status: 'pending' }
          sync.account = { login: 'demo-onyx', name: 'Demo', email: null, avatar_url: null }
          return { status: 'done' }
        case 'github_set_token':
          if (!String(a.token).startsWith('gh')) return err('sync_auth', 'token no válido')
          sync.account = { login: 'demo-onyx', name: 'Demo', email: null, avatar_url: null }
          return sync.account
        case 'github_logout':
          sync.account = null
          return null
        case 'github_repos':
          return [
            { full_name: 'demo-onyx/notas', clone_url: 'https://github.com/demo-onyx/notas.git', private: true, default_branch: 'main', updated_at: null },
            { full_name: 'demo-onyx/conflicto', clone_url: 'https://github.com/demo-onyx/conflicto.git', private: true, default_branch: 'main', updated_at: null },
            { full_name: 'demo-onyx/web', clone_url: 'https://github.com/demo-onyx/web.git', private: false, default_branch: 'main', updated_at: null },
          ]
        case 'github_create_repo':
          return { full_name: `demo-onyx/${a.name}`, clone_url: `https://github.com/demo-onyx/${a.name}.git`, private: true, default_branch: null, updated_at: null }
        case 'clone_vault':
          return { root: '/vault-simulado' }
        case 'plugin:app|register_listener':
          // el botón Atrás de Android: las pruebas lo «pulsan» con __onyxBack()
          if (a.event === 'back-button') {
            const ch = a.handler as { onmessage: (m: unknown) => void }
            ;(window as unknown as { __onyxBack: () => void }).__onyxBack = () => ch.onmessage({ canGoBack: history.length > 1 })
          }
          return null
        case 'plugin:app|exit':
          ;(window as unknown as { __onyxExited: boolean }).__onyxExited = true
          return null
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
