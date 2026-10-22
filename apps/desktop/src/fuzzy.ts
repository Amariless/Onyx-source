/**
 * Búsqueda difusa para el selector de notas y la paleta de comandos:
 * "pyonx" encuentra "Proyecto Onyx". Sin acentos ni mayúsculas; premia
 * coincidencias al inicio de palabra y seguidas.
 */

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()

export interface FuzzyHit<T> {
  item: T
  score: number
  /** Índices (en el texto original) de los caracteres que coinciden */
  positions: number[]
}

/** Puntuación de `query` contra `text`, o null si no coincide. */
export function fuzzyScore(query: string, text: string): { score: number; positions: number[] } | null {
  const q = fold(query).replace(/\s+/g, '')
  if (!q) return { score: 0, positions: [] }
  const t = fold(text)
  // coincidencia contigua: es la que el usuario espera ver resaltada
  const at = t.indexOf(q)
  if (at !== -1) {
    const wordStart = at === 0 || /[\s/_\-.([]/.test(t[at - 1])
    const score = q.length * 5 + (wordStart ? 6 : 0) + (at === 0 ? 6 : 0) - Math.min(t.length, 60) * 0.02
    return { score, positions: [...Array(q.length).keys()].map((k) => at + k) }
  }
  const positions: number[] = []
  let score = 0
  let ti = 0
  let prev = -2
  for (const ch of q) {
    const found = t.indexOf(ch, ti)
    if (found === -1) return null
    const wordStart = found === 0 || /[\s/_\-.([]/.test(t[found - 1])
    score += 1
    if (found === prev + 1) score += 3 // seguidas
    if (wordStart) score += 4 // inicio de palabra
    positions.push(found)
    prev = found
    ti = found + 1
  }
  // bonus si el texto empieza por la consulta y por textos cortos
  if (t.startsWith(q)) score += 6
  score -= Math.min(t.length, 60) * 0.02
  return { score, positions }
}

/** Filtra y ordena por puntuación (mejor primero). */
export function fuzzyFilter<T>(query: string, items: readonly T[], text: (item: T) => string, limit = 50): FuzzyHit<T>[] {
  const hits: FuzzyHit<T>[] = []
  for (const item of items) {
    const r = fuzzyScore(query, text(item))
    if (r) hits.push({ item, ...r })
  }
  hits.sort((a, b) => b.score - a.score)
  return hits.slice(0, limit)
}

/**
 * ¿Parece Markdown con estructura? (para convertirlo al pegar). Una sola
 * línea de texto normal NO: se pega tal cual dentro del párrafo.
 */
export function looksLikeMarkdown(text: string): boolean {
  if (/^(#{1,6}\s|[-*+]\s|\d+[.)]\s|>\s|```|~~~|\|.+\||- \[[ xX]\]\s|\$\$)/m.test(text)) return true
  return text.includes('\n') && /\*\*[^*\n]+\*\*|\[\[[^\]\n]+\]\]|\[[^\]\n]+\]\([^)\n]+\)|==[^=\n]+==/.test(text)
}
