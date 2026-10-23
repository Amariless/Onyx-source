import { common, createLowlight } from 'lowlight'
import clojure from 'highlight.js/lib/languages/clojure'
import cmake from 'highlight.js/lib/languages/cmake'
import dart from 'highlight.js/lib/languages/dart'
import dockerfile from 'highlight.js/lib/languages/dockerfile'
import elixir from 'highlight.js/lib/languages/elixir'
import erlang from 'highlight.js/lib/languages/erlang'
import fsharp from 'highlight.js/lib/languages/fsharp'
import groovy from 'highlight.js/lib/languages/groovy'
import haskell from 'highlight.js/lib/languages/haskell'
import julia from 'highlight.js/lib/languages/julia'
import latex from 'highlight.js/lib/languages/latex'
import matlab from 'highlight.js/lib/languages/matlab'
import nginx from 'highlight.js/lib/languages/nginx'
import nix from 'highlight.js/lib/languages/nix'
import ocaml from 'highlight.js/lib/languages/ocaml'
import powershell from 'highlight.js/lib/languages/powershell'
import protobuf from 'highlight.js/lib/languages/protobuf'
import scala from 'highlight.js/lib/languages/scala'
import vim from 'highlight.js/lib/languages/vim'

/**
 * Lenguajes de las cajas de código: los de uso común de highlight.js más
 * otros frecuentes. El nombre que va en el archivo (```python) es el id o
 * cualquiera de sus alias (```py); aquí está su nombre visible, cómo se
 * comenta una línea y cuánto se sangra.
 */
export const lowlight = createLowlight({
  ...common,
  clojure,
  cmake,
  dart,
  dockerfile,
  elixir,
  erlang,
  fsharp,
  groovy,
  haskell,
  julia,
  latex,
  matlab,
  nginx,
  nix,
  ocaml,
  powershell,
  protobuf,
  scala,
  vim,
})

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
