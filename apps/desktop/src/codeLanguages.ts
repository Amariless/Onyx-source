import { createLowlight } from 'lowlight'

/**
 * Lenguajes de las cajas de código: los de uso común de highlight.js más
 * otros frecuentes. El nombre que va en el archivo (```python) es el id o
 * cualquiera de sus alias (```py); aquí está su nombre visible, cómo se
 * comenta una línea y cuánto se sangra.
 *
 * Las gramáticas (~250 KB) se cargan la primera vez que una página tiene
 * código: hasta entonces el código se ve sin colores y, al llegar, se
 * vuelve a pintar (ver `onLanguagesLoaded`).
 */
const base = createLowlight()

let loading: Promise<void> | null = null
const loadedListeners = new Set<() => void>()

/** Carga las gramáticas (una sola vez). */
export function ensureLanguages(): Promise<void> {
  loading ??= import('./codeGrammars').then(({ grammars }) => {
    base.register(grammars)
    for (const fn of loadedListeners) fn()
  })
  return loading
}

/** Avisa cuando llegan las gramáticas; devuelve cómo dejar de escuchar. */
export function onLanguagesLoaded(fn: () => void): () => void {
  loadedListeners.add(fn)
  return () => loadedListeners.delete(fn)
}

const languagesReady = () => base.listLanguages().length > 0

// ── resaltado más completo ──────────────────────────────────────────────
//
// highlight.js marca las definiciones (funciones, clases) pero no las
// llamadas, los accesos a propiedades ni los operadores. Sobre su resultado,
// el texto que quedó sin marcar (fuera de comentarios y cadenas) se repasa.

type HastText = { type: 'text'; value: string }
type HastElement = { type: 'element'; tagName: string; properties: { className?: string[] }; children: HastNode[] }
type HastNode = HastText | HastElement | { type: string; children?: HastNode[] }
type HastRoot = { type: 'root'; children: HastNode[]; data?: unknown }

/** Dentro de estos no se toca nada. */
const OPAQUE = new Set(['hljs-comment', 'hljs-string', 'hljs-regexp', 'hljs-doctag', 'hljs-meta', 'hljs-quote', 'hljs-code', 'hljs-formula', 'hljs-template-variable', 'hljs-title', 'hljs-number', 'hljs-keyword', 'hljs-built_in', 'hljs-literal', 'hljs-attr', 'hljs-property', 'hljs-name', 'hljs-tag', 'hljs-selector-tag'])
/** Lenguajes de texto (sin «llamadas» ni operadores). */
const PROSE = new Set(['markdown', 'plaintext', 'text', 'latex', 'diff', 'csv'])

const TOKEN = /([A-Za-z_$][\w$]*)(?=\s*\()|\.([A-Za-z_$][\w$]*)|(=>|[=!<>]=?=?|&&|\|\||[+\-*/%^~?:|&]=?)|([{}()[\];,.])/g

const span = (cls: string[], value: string): HastElement => ({
  type: 'element',
  tagName: 'span',
  properties: { className: cls },
  children: [{ type: 'text', value }],
})

function enrichText(value: string): HastNode[] {
  const out: HastNode[] = []
  let last = 0
  for (const m of value.matchAll(TOKEN)) {
    const at = m.index ?? 0
    if (at > last) out.push({ type: 'text', value: value.slice(last, at) })
    if (m[1]) out.push(span(['hljs-title', 'function_', 'is-call'], m[1]))
    else if (m[2]) {
      out.push(span(['hljs-punctuation'], '.'))
      out.push(span(['hljs-property'], m[2]))
    } else if (m[3]) out.push(span(['hljs-operator'], m[3]))
    else out.push(span(['hljs-punctuation'], m[4]))
    last = at + m[0].length
  }
  if (last === 0) return [{ type: 'text', value }]
  if (last < value.length) out.push({ type: 'text', value: value.slice(last) })
  return out
}

function enrich(nodes: HastNode[]): HastNode[] {
  return nodes.flatMap((n) => {
    if (n.type === 'text') return enrichText((n as HastText).value)
    if (n.type === 'element') {
      const el = n as HastElement
      if ((el.properties.className ?? []).some((c) => OPAQUE.has(c))) return [el]
      return [{ ...el, children: enrich(el.children) }]
    }
    return [n]
  })
}

const enriched = <T extends HastRoot>(tree: T, language: string | undefined): T =>
  language && PROSE.has(language) ? tree : { ...tree, children: enrich(tree.children) }

const plain = (value: string) => ({ type: 'root', children: [{ type: 'text', value }], data: {} }) as unknown as HastRoot

export const lowlight: typeof base = {
  ...base,
  highlight: ((language: string, value: string, options?: unknown) => {
    if (!languagesReady()) return void ensureLanguages(), plain(value)
    return enriched(base.highlight(language, value, options as never) as unknown as HastRoot, base.registered(language) ? language : undefined)
  }) as unknown as typeof base.highlight,
  highlightAuto: ((value: string, options?: unknown) => {
    if (!languagesReady()) return void ensureLanguages(), plain(value)
    const tree = base.highlightAuto(value, options as never) as unknown as HastRoot & { data?: { language?: string } }
    return enriched(tree, tree.data?.language)
  }) as unknown as typeof base.highlightAuto,
  registered: (language: string) => KNOWN.has(language) || base.registered(language),
  listLanguages: () => [...KNOWN],
}

/** Nombres visibles (los que no están aquí se muestran tal cual). */
const NAMES: Record<string, string> = {
  arduino: 'Arduino',
  bash: 'Bash',
  c: 'C',
  clojure: 'Clojure',
  cmake: 'CMake',
  cpp: 'C++',
  csharp: 'C#',
  css: 'CSS',
  dart: 'Dart',
  diff: 'Diff',
  dockerfile: 'Dockerfile',
  elixir: 'Elixir',
  erlang: 'Erlang',
  fsharp: 'F#',
  go: 'Go',
  graphql: 'GraphQL',
  groovy: 'Groovy',
  haskell: 'Haskell',
  ini: 'INI / TOML',
  java: 'Java',
  javascript: 'JavaScript',
  json: 'JSON',
  julia: 'Julia',
  kotlin: 'Kotlin',
  latex: 'LaTeX',
  less: 'Less',
  lua: 'Lua',
  makefile: 'Makefile',
  markdown: 'Markdown',
  matlab: 'MATLAB',
  nginx: 'Nginx',
  nix: 'Nix',
  objectivec: 'Objective-C',
  ocaml: 'OCaml',
  perl: 'Perl',
  php: 'PHP',
  'php-template': 'PHP (plantilla)',
  plaintext: 'Texto plano',
  powershell: 'PowerShell',
  protobuf: 'Protocol Buffers',
  python: 'Python',
  'python-repl': 'Python (consola)',
  r: 'R',
  ruby: 'Ruby',
  rust: 'Rust',
  scala: 'Scala',
  scss: 'SCSS',
  shell: 'Consola',
  sql: 'SQL',
  swift: 'Swift',
  typescript: 'TypeScript',
  vbnet: 'VB.NET',
  vim: 'Vim script',
  wasm: 'WebAssembly',
  xml: 'HTML / XML',
  yaml: 'YAML',
}

/** Todos los lenguajes que hay (los mismos que registra `codeGrammars`). */
const KNOWN = new Set(Object.keys(NAMES))

/** Alias habituales en Markdown → id del lenguaje. */
const ALIASES: Record<string, string> = {
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  py: 'python',
  sh: 'bash',
  zsh: 'bash',
  console: 'shell',
  html: 'xml',
  svg: 'xml',
  vue: 'xml',
  rb: 'ruby',
  rs: 'rust',
  kt: 'kotlin',
  cs: 'csharp',
  'c++': 'cpp',
  h: 'c',
  hpp: 'cpp',
  yml: 'yaml',
  md: 'markdown',
  toml: 'ini',
  ps1: 'powershell',
  tex: 'latex',
  docker: 'dockerfile',
  golang: 'go',
  txt: 'plaintext',
  text: 'plaintext',
}

/** Id del lenguaje para lo que pone el archivo (o null si no se reconoce). */
export function languageId(raw: string | null | undefined): string | null {
  const v = (raw ?? '').trim().toLowerCase()
  if (!v) return null
  const id = ALIASES[v] ?? v
  return lowlight.registered(id) ? id : null
}

/** Nombre visible de un lenguaje («python» → «Python»). */
export function languageName(raw: string | null | undefined): string {
  const id = languageId(raw)
  if (!id) return raw?.trim() || NAMES.plaintext
  return NAMES[id] ?? id
}

/** Todos los lenguajes, por nombre visible. */
export function languageList(): { id: string; name: string }[] {
  return lowlight
    .listLanguages()
    .map((id) => ({ id, name: NAMES[id] ?? id }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** Cómo se comenta una línea: prefijo, o apertura y cierre. */
export type CommentStyle = { line: string } | { open: string; close: string }

const SLASH = new Set([
  'arduino', 'c', 'cpp', 'csharp', 'dart', 'fsharp', 'go', 'groovy', 'java', 'javascript', 'kotlin',
  'less', 'objectivec', 'php', 'protobuf', 'rust', 'scala', 'scss', 'swift', 'typescript',
])
const HASH = new Set([
  'bash', 'shell', 'python', 'python-repl', 'ruby', 'perl', 'r', 'yaml', 'makefile', 'dockerfile', 'cmake', 'elixir',
  'julia', 'nginx', 'nix', 'powershell', 'graphql',
])

export function commentStyle(raw: string | null | undefined): CommentStyle | null {
  const id = languageId(raw)
  if (!id || id === 'plaintext') return null
  if (SLASH.has(id)) return { line: '//' }
  if (HASH.has(id)) return { line: '#' }
  if (id === 'sql' || id === 'lua' || id === 'haskell') return { line: '--' }
  if (id === 'latex' || id === 'erlang' || id === 'matlab') return { line: '%' }
  if (id === 'ini' || id === 'clojure') return { line: ';' }
  if (id === 'vim') return { line: '"' }
  if (id === 'vbnet') return { line: "'" }
  if (id === 'css') return { open: '/*', close: '*/' }
  if (id === 'xml' || id === 'markdown' || id === 'php-template') return { open: '<!--', close: '-->' }
  if (id === 'ocaml') return { open: '(*', close: '*)' }
  return null
}

/** Sangría de un nivel: la del propio código si ya usa tabuladores; si no, la habitual del lenguaje. */
export function indentUnit(raw: string | null | undefined, code: string): string {
  if (/^\t/m.test(code)) return '\t'
  const id = languageId(raw)
  if (id === 'go' || id === 'makefile') return '\t'
  const four = new Set(['python', 'java', 'csharp', 'c', 'cpp', 'rust', 'php', 'kotlin', 'swift', 'scala', 'objectivec', 'vbnet', 'powershell', 'julia'])
  return id && four.has(id) ? '    ' : '  '
}

const LAST_KEY = 'onyx.code.lastLanguage'

/** Último lenguaje elegido: las cajas nuevas empiezan con él. */
export function lastLanguage(): string | null {
  try {
    return localStorage.getItem(LAST_KEY)
  } catch {
    return null
  }
}

export function rememberLanguage(id: string | null) {
  try {
    if (id) localStorage.setItem(LAST_KEY, id)
  } catch {
    // sin almacenamiento: las cajas nuevas empiezan sin lenguaje
  }
}
