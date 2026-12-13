/**
 * Rutas dentro del vault (siempre con '/'). Los adjuntos se enlazan con rutas
 * relativas a la nota (`../_onyx/assets/…`) para que GitHub, Obsidian y
 * cualquier visor de Markdown los encuentren.
 */

/** Carpeta de una ruta del vault ('' para la raíz). */
export function dirOf(path: string): string {
  const i = path.lastIndexOf('/')
  return i === -1 ? '' : path.slice(0, i)
}

/** Ruta relativa desde la carpeta de `fromNote` hasta `target` (ambas del vault). */
export function relativeTo(fromNote: string, target: string): string {
  const from = dirOf(fromNote).split('/').filter(Boolean)
  const to = target.split('/').filter(Boolean)
  let common = 0
  while (common < from.length && common < to.length - 1 && from[common] === to[common]) common++
  const ups = from.slice(common).map(() => '..')
  return [...ups, ...to.slice(common)].join('/')
}

/**
 * Resuelve el destino de un enlace Markdown escrito en `fromNote` a una ruta
 * del vault. Devuelve null para URLs externas o rutas que escapan del vault.
 */
export function resolveFrom(fromNote: string, href: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#')) return null
  let clean = href.split('#')[0].split('?')[0]
  try {
    // decodeURIComponent: también `%23` (un `#` del nombre del archivo)
    clean = decodeURIComponent(clean)
  } catch {
    /* %XX inválido: se usa tal cual */
  }
  const parts = clean.startsWith('/') ? [] : dirOf(fromNote).split('/').filter(Boolean)
  for (const seg of clean.split('/')) {
    if (seg === '' || seg === '.') continue
    if (seg === '..') {
      if (parts.length === 0) return null
      parts.pop()
    } else {
      parts.push(seg)
    }
  }
  return parts.join('/')
}

/** Nombre de archivo de una ruta. */
export function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

/** Nombre de nota (sin .md) a partir de su ruta. */
export function noteName(path: string): string {
  return baseName(path).replace(/\.md$/i, '')
}

/**
 * Resuelve un wikilink como Obsidian (misma lógica que `onyx_core::links::resolve_wiki`):
 * carpeta de la nota → ruta desde la raíz → por nombre (misma carpeta primero,
 * luego la ruta más corta). Sin distinguir mayúsculas.
 */
export function resolveWiki(from: string, target: string, files: readonly string[]): string | null {
  const absolute = target.trim().startsWith('/')
  const clean = target.trim().replace(/^\/+/, '')
  const found = (name: string) => {
    const ext = /\.([^./]+)$/.exec(name)?.[1]
    // «S.O.L.I.D» parece tener extensión, pero es la nota `S.O.L.I.D.md`
    return (ext ? resolveName(from, name, files, absolute) : null) ?? resolveName(from, `${name}.md`, files, absolute)
  }
  let rest = clean
  let hit = found(rest)
  // ruta que ya no existe (la página se movió por fuera de Onyx): se prueba
  // quitando carpetas del principio, `A/B/Nota` → `B/Nota` → `Nota`
  while (!hit && rest.includes('/')) {
    rest = rest.slice(rest.indexOf('/') + 1)
    hit = found(rest)
  }
  return hit
}

/**
 * `Nota#Título` → `['Nota', 'Título']`. Un `#` es parte del nombre si va al
 * final o seguido de un espacio, otro `#`, `|`, la `/` de una ruta o un signo
 * de puntuación («C#», «C# avanzado», `Unity C#/Tipos`, `C##Título`); el
 * primero seguido de otra cosa separa el título.
 */
export function splitWikiTarget(target: string): [string, string] {
  for (let i = 0; i < target.length; i++) {
    if (target[i] !== '#') continue
    const next = target[i + 1]
    if (next === undefined || /[\s#|/.,;:)]/.test(next)) continue
    return [target.slice(0, i), target.slice(i + 1)]
  }
  return [target, '']
}

/** Nombre (sin `#Título`) de un destino de wikilink. */
export const wikiFile = (target: string): string => splitWikiTarget(target)[0]

interface NameIndex {
  /** ruta en minúsculas → el primer archivo con esa ruta */
  byPath: Map<string, string>
  /** nombre en minúsculas → archivos con ese nombre, en el orden de la lista */
  byName: Map<string, string[]>
}

/**
 * Índice por lista de archivos: resolver miles de enlaces sin recorrerla
 * entera en cada uno. Va por identidad del array: las listas de archivos no
 * se modifican en el sitio (cada cambio del vault trae una lista nueva).
 */
const indexes = new WeakMap<readonly string[], NameIndex>()

function nameIndex(files: readonly string[]): NameIndex {
  let idx = indexes.get(files)
  if (idx) return idx
  idx = { byPath: new Map(), byName: new Map() }
  for (const f of files) {
    const lower = f.toLowerCase()
    if (!idx.byPath.has(lower)) idx.byPath.set(lower, f)
    const name = baseName(lower)
    const same = idx.byName.get(name)
    if (same) same.push(f)
    else idx.byName.set(name, [f])
  }
  indexes.set(files, idx)
  return idx
}

function resolveName(from: string, wanted: string, files: readonly string[], absolute: boolean): string | null {
  const { byPath, byName } = nameIndex(files)
  const lower = wanted.toLowerCase()
  const fromDir = dirOf(from)
  // `[[/Nota]]`: desde la raíz del vault, sin mirar la carpeta de la nota
  if (fromDir && !absolute) {
    const hit = byPath.get(`${fromDir.toLowerCase()}/${lower}`)
    if (hit) return hit
  }
  const exact = byPath.get(lower)
  if (exact) return exact
  const sameName = byName.get(baseName(lower)) ?? []
  const candidates = wanted.includes('/') ? sameName.filter((f) => f.toLowerCase().endsWith(`/${lower}`)) : sameName
  if (candidates.length === 0) return null
  const depth = (f: string) => f.split('/').length - 1
  return [...candidates].sort(
    (a, b) =>
      Number(dirOf(a) !== fromDir) - Number(dirOf(b) !== fromDir) || depth(a) - depth(b) || a.length - b.length,
  )[0]
}

/** Tipo de archivo por extensión, para decidir cómo mostrar un embed. */
export function fileKind(path: string): 'image' | 'audio' | 'video' | 'pdf' | 'note' | 'file' {
  const ext = (/\.([^./]+)$/.exec(path)?.[1] ?? '').toLowerCase()
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif', 'ico'].includes(ext)) return 'image'
  if (['mp3', 'wav', 'ogg', 'oga', 'flac', 'm4a', 'opus', 'aac', '3gp'].includes(ext)) return 'audio'
  if (['mp4', 'mkv', 'mov', 'avi', 'm4v', 'ogv', 'webm'].includes(ext)) return 'video'
  if (ext === 'pdf') return 'pdf'
  if (ext === 'md' || ext === '') return 'note'
  return 'file'
}
