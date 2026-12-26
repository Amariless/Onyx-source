import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { alignLimits, openMarkdown, saveMarkdown, serializeMarkdown, type MarkdownSource } from './serialize'
import type { DocNode, OnyxDoc } from './types'

/**
 * El autoguardado no relee el archivo: usa la fuente que devolvió el guardado
 * anterior. Si esa fuente se desfasara de lo escrito, el diff mínimo copiaría
 * trozos equivocados y estropearía la nota sin avisar. Aquí, cientos de
 * ediciones al azar encadenadas (semilla fija) y en cada paso:
 *  - guardar con la fuente encadenada da lo mismo, byte a byte, que guardar
 *    con el archivo releído (si el documento sobrevive igual a una relectura;
 *    si no, los dos se leen igual: ver `chain`);
 *  - cada bloque de la fuente devuelta apunta justo a su texto (el mismo tramo
 *    que da releer el archivo).
 * Pasa por las dos formas de emparejar bloques (la óptima y la lineal de las
 * notas enormes), con CRLF, frontmatter, listas, tablas, código, HTML y notas
 * de otras apps.
 */

const FIXTURES = join(__dirname, '..', 'fixtures', 'vault')

/** Varias cosas que no salen en el corpus: tablas, código, HTML, listas de todo tipo. */
const MIXTA = [
  '# Título con *énfasis*',
  'Un párrafo con **negrita**, `código`, [enlace](https://example.com) y [[Otra nota|alias]].',
  '- uno\n- dos\n  - dentro\n- tres',
  '* otra lista\n* con asterisco',
  '1. primero\n2. segundo\n10. décimo',
  '- [ ] tarea\n- [x] hecha',
  '| a | b |\n|---|:-:|\n| 1 | 2 |\n| x | y |',
  '```js\nconst a = 1\n\nconst b = 2\n```',
  '~~~\ncon virgulillas\n~~~',
  '<div class="raro">\n  <b>HTML</b> suelto\n</div>',
  '> cita\n> de dos líneas',
  '> [!note] Aviso\n> con cuerpo',
  'Setext\n======',
  '***',
  '$$\nx^2\n$$',
  'Párrafo   con   espacios raros y una línea\nsuave.',
  '    código con sangría',
  '[^1]: una nota al pie',
].join('\n\n') + '\n'

const crlf = (s: string) => s.replace(/\r?\n/g, '\r\n')

const corpus: [string, string][] = [
  ...readdirSync(FIXTURES)
    .filter((f) => f.endsWith('.md'))
    .map((f) => [f, readFileSync(join(FIXTURES, f), 'utf8')] as [string, string]),
  ['mixta', MIXTA],
]
// con CRLF, y el frontmatter tal cual (el núcleo lo separa, pero el formato
// no debe estropear nada aunque le llegue)
const notes: [string, string][] = [...corpus, ...corpus.map(([n, md]) => [`${n} (CRLF)`, crlf(md)] as [string, string])]

/** Bloques de todas las notas, para insertar cosas de verdad. */
const pool: DocNode[] = corpus.flatMap(([, md]) => openMarkdown(md).doc.content ?? [])

function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const textNodes = (node: DocNode, out: DocNode[] = []): DocNode[] => {
  if (node.type === 'text' && typeof node.text === 'string') out.push(node)
  for (const c of node.content ?? []) textNodes(c, out)
  return out
}
const isTextBlock = (n: DocNode | undefined) => !!n && (n.type === 'paragraph' || n.type === 'heading') && !!n.content?.length

type Op = (blocks: DocNode[], r: () => number) => string | null

const at = (r: () => number, n: number) => Math.floor(r() * n)
const ops: Record<string, Op> = {
  insertar(b, r) {
    const i = at(r, b.length + 1)
    b.splice(i, 0, structuredClone(pool[at(r, pool.length)]))
    return `insertar en ${i}`
  },
  borrar(b, r) {
    if (!b.length) return null
    const i = at(r, b.length)
    b.splice(i, 1)
    return `borrar ${i}`
  },
  mover(b, r) {
    if (b.length < 2) return null
    const i = at(r, b.length)
    const [n] = b.splice(i, 1)
    const j = at(r, b.length + 1)
    b.splice(j, 0, n)
    return `mover ${i}→${j}`
  },
  partir(b, r) {
    const cand = b.map((n, i) => (isTextBlock(n) ? i : -1)).filter((i) => i >= 0)
    if (!cand.length) return null
    const i = cand[at(r, cand.length)]
    const content = b[i].content!
    const k = 1 + at(r, Math.max(1, content.length))
    const first: DocNode = { ...b[i], content: content.slice(0, k) }
    let rest = content.slice(k)
    if (!rest.length) {
      // un solo trozo de texto: se parte por dentro
      const t = content[content.length - 1]
      if (t.type !== 'text' || !t.text || t.text.length < 2) return null
      const cut = 1 + at(r, t.text.length - 1)
      first.content = [...content.slice(0, -1), { ...t, text: t.text.slice(0, cut) }]
      rest = [{ ...t, text: t.text.slice(cut) }]
    }
    b.splice(i, 1, first, { type: 'paragraph', content: rest })
    return `partir ${i}`
  },
  juntar(b, r) {
    const cand = b.map((n, i) => (isTextBlock(n) && isTextBlock(b[i + 1]) ? i : -1)).filter((i) => i >= 0)
    if (!cand.length) return null
    const i = cand[at(r, cand.length)]
    b.splice(i, 2, { ...b[i], content: [...b[i].content!, ...b[i + 1].content!] })
    return `juntar ${i}+${i + 1}`
  },
  duplicar(b, r) {
    if (!b.length) return null
    const i = at(r, b.length)
    const copies = 1 + at(r, 3)
    b.splice(i + 1, 0, ...Array.from({ length: copies }, () => structuredClone(b[i])))
    return `duplicar ${i} ×${copies}`
  },
  escribir(b, r) {
    const cand = b.flatMap((n) => textNodes(n))
    if (!cand.length) return null
    const t = cand[at(r, cand.length)]
    const words = [' más', 'x', ' *no*', ' #etiqueta', ' ñandú 😀', ' `a`', ' 1.', ' - ', ' \\']
    // lo que no sobrevive igual a una relectura, de vez en cuando: espacios en
    // los bordes de una línea (se recortan) y [[ ]] escrito como texto (al
    // releerlo es un enlace, como en Obsidian)
    const odd = [' ', '\u00a0', '\t', ' [[enlace]]']
    const pos = at(r, t.text!.length + 1)
    let w = r() < 0.05 ? odd[at(r, odd.length)] : words[at(r, words.length)]
    if (!odd.includes(w) && pos === 0) w = w.trimStart() + ' '
    if (!odd.includes(w) && pos === t.text!.length) w = w.trimEnd()
    t.text = t.text!.slice(0, pos) + w + t.text!.slice(pos)
    return `escribir «${w}»`
  },
  vaciarBloque(b, r) {
    if (!b.length) return null
    const i = at(r, b.length)
    b.splice(i, 1, { type: 'paragraph' })
    return `vaciar ${i}`
  },
  vaciarNota(b, r) {
    if (r() > 0.1) return null
    b.length = 0
    return 'vaciar la nota'
  },
}
const names = Object.keys(ops)

/** El tramo de `a` donde empieza a diferir de `b` (para que el fallo se lea). */
function around(a: string, b: string): string {
  let d = 0
  while (d < a.length && a[d] === b[d]) d++
  return a.slice(Math.max(0, d - 200), d + 200)
}

const slices = (md: string, s: MarkdownSource) => s.blocks.map((b) => md.slice(b.start, b.end))

/** Como el editor (ProseMirror): trozos de texto seguidos con las mismas marcas van juntos. */
function normalize(node: DocNode): DocNode {
  if (!node.content) return node
  const content: DocNode[] = []
  for (const c of node.content.map(normalize)) {
    const last = content[content.length - 1]
    if (c.type === 'text' && !c.text) continue
    if (c.type === 'text' && last?.type === 'text' && JSON.stringify(last.marks ?? []) === JSON.stringify(c.marks ?? [])) {
      content[content.length - 1] = { ...last, text: last.text! + c.text! }
    } else content.push(c)
  }
  return { ...node, content }
}

const blank = (n: DocNode) =>
  n.type === 'paragraph' &&
  (n.content ?? []).every((c) => (c.type === 'text' && /^[ \t\r\n]*$/.test(c.text ?? '')) || (c.type === 'hardBreak' && c.attrs?.soft === true))
const written = (doc: OnyxDoc) => JSON.stringify((doc.content ?? []).filter((n) => !blank(n)))
/** Una referencia (`[texto][id]`, `[^1]`) como el texto que es: si lo es o no depende de que la nota tenga su definición. */
const refsAsText = (node: DocNode): DocNode =>
  node.type === 'rawInline' && /^(link|footnote)Reference$/.test(String(node.attrs?.kind))
    ? { type: 'text', text: String(node.attrs?.source) }
    : node.content
      ? normalize({ ...node, content: node.content.map(refsAsText) })
      : node
/** Lo que se lee, sin distinguir CRLF (el código de una nota CRLF se lee con `\r\n`) ni referencias de su texto. */
const content = (doc: OnyxDoc) => written({ ...doc, content: (doc.content ?? []).map(refsAsText) }).replace(/\\r\\n/g, '\\n')

/**
 * Devuelve cuántos pasos se compararon byte a byte. La fuente encadenada
 * guarda el bloque del editor que produjo cada texto; la releída, el que sale
 * de leerlo. Solo son iguales si el documento sobrevive a una relectura (casi
 * siempre: no lo hace con un espacio al final de una línea, por ejemplo). Si
 * no, los dos guardados pueden elegir distinto qué texto conservar (la
 * encadenada reutiliza más, porque reconoce el bloque que el editor no
 * tocó), y entonces se exige lo que importa: los dos se leen igual que el
 * documento escrito desde cero.
 */
function chain(name: string, md: string, seed: number, steps: number): number {
  const r = rng(seed)
  let { doc, source } = openMarkdown(md)
  let prev = md
  let exact = written(doc) === written(openMarkdown(md).doc)
  let strict = 0
  const history: string[] = []
  for (let step = 0; step < steps; step++) {
    let blocks = structuredClone(doc.content ?? [])
    let what: string | null = null
    // a veces dos ediciones entre guardado y guardado
    for (let n = r() < 0.3 ? 2 : 1; n > 0; n--) {
      // la nota no crece sin fin (cada paso relee el archivo entero)
      for (let tries = 0; !what && tries < 10; tries++) what = ops[blocks.length > 60 ? 'borrar' : names[at(r, names.length)]](blocks, r)
      if (what) history.push(what)
      what = null
    }
    blocks = blocks.map(normalize)
    doc = { ...doc, content: blocks } as OnyxDoc
    const chained = saveMarkdown(doc, source)
    const reread = saveMarkdown(doc, openMarkdown(prev).source)
    const where = () => `${name}, semilla ${seed}, paso ${step}; últimas ediciones: ${history.slice(-5).join(', ')}`
    if (exact) {
      strict++
      if (chained.md !== reread.md) expect(chained.md, `guardado distinto (${where()})`).toBe(reread.md)
    } else {
      const fresh = content(openMarkdown(serializeMarkdown(doc)).doc)
      for (const [which, out] of [['encadenada', chained.md], ['releída', reread.md]]) {
        const got = content(openMarkdown(out).doc)
        if (got !== fresh) expect(around(got, fresh), `con la fuente ${which} se lee otra cosa (${where()})`).toBe(around(fresh, got))
      }
    }
    const mine = slices(chained.md, chained.source)
    const again = slices(chained.md, openMarkdown(chained.md).source)
    if (mine.join('\0') !== again.join('\0')) expect(mine, `bloques desfasados (${where()})`).toEqual(again)
    source = chained.source
    prev = chained.md
    // a veces se cierra y se vuelve a abrir la nota (el editor parte de lo leído)
    if (r() < 0.15) ({ doc, source } = openMarkdown(prev))
    exact = written(doc) === written(openMarkdown(chained.md).doc)
  }
  return strict
}

const STEPS = 200
const EXTRA = Number(process.env.ONYX_SEMILLAS ?? 1)

describe('guardar muchas veces seguidas sin releer el archivo', () => {
  afterEach(() => {
    alignLimits.lcs = 1_000_000
  })

  const run = (base: number) => {
    let strict = 0
    // ONYX_SEMILLAS=15 explora 15 veces más (unos 5 minutos); en CI, una
    for (let e = 0; e < EXTRA; e++) notes.forEach(([name, md], k) => (strict += chain(name, md, base + k + e * 100, STEPS)))
    // casi todos los pasos se comparan byte a byte
    expect(strict).toBeGreaterThan(notes.length * STEPS * 0.5 * EXTRA)
  }

  it('cientos de ediciones al azar: la fuente encadenada nunca se desfasa', () => run(1000), 60_000 * EXTRA)

  it('lo mismo por el emparejado lineal (el de las notas enormes)', () => {
    alignLimits.lcs = 0
    run(2000)
  }, 60_000 * EXTRA)
})
