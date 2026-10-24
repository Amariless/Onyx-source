/**
 * Tableros del plugin Kanban de Obsidian: una nota con `kanban-plugin: basic`
 * en el frontmatter, una lista por columna:
 *
 * ```
 * ## Pendiente
 *
 * - [ ] Escribir el capítulo 2
 * - [ ] Revisar [[Notas de clase]]
 *
 * ## Hecho
 *
 * **Complete**
 * - [x] Capítulo 1
 *
 * %% kanban:settings
 * ```{"kanban-plugin":"basic"}```
 * %%
 * ```
 *
 * El modelo guarda el texto original de cada pieza: lo que no se toca se
 * reescribe byte a byte (mover una tarjeta solo mueve sus líneas).
 */

export interface KanbanCard {
  /** Líneas de la tarjeta tal cual (terminan en salto de línea) */
  raw: string
  checked: boolean
  /** Texto Markdown de la tarjeta (sin viñeta ni casilla; varias líneas con \n) */
  text: string
}

export interface KanbanLane {
  /** Línea `## Título` original */
  header: string
  title: string
  /** Líneas entre la cabecera y la primera tarjeta (blancos, `**Complete**`) */
  intro: string
  cards: KanbanCard[]
  /** Líneas tras la última tarjeta */
  outro: string
  /** Columna de terminadas (`**Complete**`): sus tarjetas se marcan */
  complete: boolean
}

export interface KanbanBoard {
  /** Texto antes de la primera columna */
  pre: string
  lanes: KanbanLane[]
  /** Archivo (`***`) y ajustes (`%% kanban:settings`): se conservan tal cual */
  post: string
  nl: string
}

const CARD = /^[-*+] (?:\[(.)\] )?(.*)$/
const LANE = /^#{2}\s+(.*?)\s*$/

/** ¿Las propiedades son las de un tablero Kanban? */
export function isKanban(frontmatter: Record<string, unknown> | null | undefined): boolean {
  return !!frontmatter && frontmatter['kanban-plugin'] !== undefined && frontmatter['kanban-plugin'] !== null
}

function splitLines(text: string): string[] {
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? []
  return lines
}

const bare = (line: string) => line.replace(/\r?\n$/, '')

function parseCard(raw: string): KanbanCard {
  const lines = raw.replace(/\r?\n$/, '').split(/\r?\n/)
  const m = CARD.exec(lines[0].replace(/\r$/, ''))
  const first = m ? m[2] : lines[0]
  const rest = lines.slice(1).map((l) => l.replace(/^(?: {2,4}|\t)/, '').replace(/\r$/, ''))
  return { raw, checked: !!m?.[1] && m[1] !== ' ', text: [first, ...rest].join('\n').replace(/\s+$/, '') }
}

export function parseKanban(body: string): KanbanBoard {
  const nl = body.includes('\r\n') ? '\r\n' : '\n'
  const lines = splitLines(body)
  // el archivo y los ajustes van al final y no se tocan
  let end = lines.findIndex((l) => bare(l).trim() === '***' || bare(l).trim().startsWith('%% kanban:settings'))
  if (end === -1) end = lines.length
  const post = lines.slice(end).join('')
  const main = lines.slice(0, end)

  const board: KanbanBoard = { pre: '', lanes: [], post, nl }
  let i = 0
  while (i < main.length && !LANE.test(bare(main[i]))) board.pre += main[i++]

  while (i < main.length) {
    const header = main[i++]
    const lane: KanbanLane = { header, title: LANE.exec(bare(header))![1], intro: '', cards: [], outro: '', complete: false }
    // intro: blancos y la marca **Complete**
    while (i < main.length && !LANE.test(bare(main[i])) && !CARD.test(bare(main[i]))) {
      if (bare(main[i]).trim() === '**Complete**') lane.complete = true
      lane.intro += main[i++]
    }
    // tarjetas: la línea de la viñeta y lo que la sigue hasta la siguiente
    let pending = ''
    while (i < main.length && !LANE.test(bare(main[i]))) {
      const line = main[i++]
      if (CARD.test(bare(line))) {
        if (lane.cards.length && pending) lane.cards[lane.cards.length - 1].raw += pending
        pending = ''
        lane.cards.push({ raw: line, checked: false, text: '' })
      } else if (bare(line).trim() === '') {
        pending += line
      } else if (lane.cards.length) {
        lane.cards[lane.cards.length - 1].raw += pending + line
        pending = ''
      } else {
        lane.intro += pending + line
        pending = ''
      }
    }
    lane.outro = pending
    lane.cards = lane.cards.map((c) => parseCard(c.raw))
    board.lanes.push(lane)
  }
  return board
}

export function serializeKanban(board: KanbanBoard): string {
  return (
    board.pre +
    board.lanes.map((l) => l.header + l.intro + l.cards.map((c) => c.raw).join('') + l.outro).join('') +
    board.post
  )
}

/** Texto en disco de una tarjeta. */
function cardRaw(text: string, checked: boolean, nl: string): string {
  const [first, ...rest] = text.replace(/\s+$/, '').split('\n')
  return `- [${checked ? 'x' : ' '}] ${first}${rest.map((l) => `${nl}    ${l}`).join('')}${nl}`
}

const ensureNl = (raw: string, nl: string) => (raw.endsWith('\n') ? raw : raw + nl)

/** Cambia la casilla de una tarjeta conservando el resto de su texto. */
function withChecked(card: KanbanCard, checked: boolean): KanbanCard {
  if (card.checked === checked) return card
  const m = /^([-*+] )(?:\[(.)\] )?/.exec(card.raw)
  if (!m) return card
  const box = `[${checked ? 'x' : ' '}] `
  return { ...card, checked, raw: m[1] + box + card.raw.slice(m[0].length) }
}

const clone = (b: KanbanBoard): KanbanBoard => ({ ...b, lanes: b.lanes.map((l) => ({ ...l, cards: [...l.cards] })) })

/**
 * Mueve una tarjeta. Al entrar en una columna de terminadas se marca y al
 * salir de ella se desmarca (como el plugin).
 */
export function moveCard(board: KanbanBoard, from: [number, number], to: [number, number]): KanbanBoard {
  const b = clone(board)
  const src = b.lanes[from[0]]
  const dst = b.lanes[to[0]]
  if (!src || !dst) return board
  let [card] = src.cards.splice(from[1], 1)
  if (!card) return board
  card = { ...card, raw: ensureNl(card.raw, b.nl) }
  if (dst.complete && !src.complete) card = withChecked(card, true)
  if (!dst.complete && src.complete) card = withChecked(card, false)
  const at = Math.max(0, Math.min(to[1], dst.cards.length))
  dst.cards.splice(at, 0, card)
  // la columna vacía conserva una línea en blanco antes de la siguiente
  if (src.cards.length === 0 && !src.outro && !src.intro.endsWith(`${b.nl}${b.nl}`)) src.outro = b.nl
  return b
}

export function addCard(board: KanbanBoard, lane: number, text: string, top = false): KanbanBoard {
  const b = clone(board)
  const l = b.lanes[lane]
  if (!l || !text.trim()) return board
  const last = l.cards[l.cards.length - 1]
  if (last) l.cards[l.cards.length - 1] = { ...last, raw: ensureNl(last.raw, b.nl) }
  const card = parseCard(cardRaw(text, l.complete, b.nl))
  if (top) l.cards.unshift(card)
  else l.cards.push(card)
  if (!l.intro.trim() && !l.intro) l.intro = b.nl
  if (!l.outro) l.outro = b.nl
  return b
}

export function editCard(board: KanbanBoard, lane: number, index: number, text: string): KanbanBoard {
  const b = clone(board)
  const card = b.lanes[lane]?.cards[index]
  if (!card || card.text === text) return board
  const ending = /\n+$/.exec(card.raw.replace(/\r/g, ''))?.[0].length ?? 0
  const extra = ending > 1 ? b.nl.repeat(ending - 1) : ''
  b.lanes[lane].cards[index] = parseCard(cardRaw(text, card.checked, b.nl) + extra)
  return b
}

export function toggleCard(board: KanbanBoard, lane: number, index: number): KanbanBoard {
  const b = clone(board)
  const card = b.lanes[lane]?.cards[index]
  if (!card) return board
  b.lanes[lane].cards[index] = withChecked(card, !card.checked)
  return b
}

export function removeCard(board: KanbanBoard, lane: number, index: number): KanbanBoard {
  const b = clone(board)
  b.lanes[lane]?.cards.splice(index, 1)
  return b
}

export function addLane(board: KanbanBoard, title: string): KanbanBoard {
  const b = clone(board)
  const last = b.lanes[b.lanes.length - 1]
  if (last && !last.outro.endsWith(b.nl) && last.cards.length === 0 && !last.intro.endsWith(b.nl)) last.intro += b.nl
  if (last && last.cards.length) {
    const tail = last.cards[last.cards.length - 1]
    last.cards[last.cards.length - 1] = { ...tail, raw: ensureNl(tail.raw, b.nl) }
    if (!last.outro) last.outro = b.nl
  }
  if (!last && b.pre && !b.pre.endsWith(`${b.nl}${b.nl}`)) b.pre = ensureNl(b.pre, b.nl)
  b.lanes.push({ header: `## ${title.trim()}${b.nl}`, title: title.trim(), intro: b.nl, cards: [], outro: b.nl, complete: false })
  return b
}

export function renameLane(board: KanbanBoard, lane: number, title: string): KanbanBoard {
  const b = clone(board)
  const l = b.lanes[lane]
  if (!l || !title.trim() || l.title === title.trim()) return board
  const ending = /\r?\n$/.exec(l.header)?.[0] ?? b.nl
  b.lanes[lane] = { ...l, title: title.trim(), header: `## ${title.trim()}${ending}` }
  return b
}

export function removeLane(board: KanbanBoard, lane: number): KanbanBoard {
  const b = clone(board)
  b.lanes.splice(lane, 1)
  return b
}

export function moveLane(board: KanbanBoard, from: number, to: number): KanbanBoard {
  const b = clone(board)
  const [lane] = b.lanes.splice(from, 1)
  if (!lane) return board
  // la columna que pasa a ser la última conserva su espacio final
  b.lanes.splice(Math.max(0, Math.min(to, b.lanes.length)), 0, lane)
  for (const l of b.lanes) {
    const last = l.cards[l.cards.length - 1]
    if (last) l.cards[l.cards.length - 1] = { ...last, raw: ensureNl(last.raw, b.nl) }
    if (!l.outro && !(l.cards.length === 0 && l.intro.endsWith(b.nl))) l.outro = b.nl
  }
  return b
}

/** Nota nueva con un tablero (mismo formato que crea el plugin). */
export function newKanbanText(lanes: string[], completeLane?: string): string {
  const body = lanes
    .map((t) => `## ${t}\n\n${t === completeLane ? '**Complete**\n' : ''}\n\n`)
    .join('')
  return `---\n\nkanban-plugin: basic\n\n---\n\n${body}\n%% kanban:settings\n\`\`\`\n{"kanban-plugin":"basic"}\n\`\`\`\n%%`
}

// ── ajustes del tablero (`%% kanban:settings`) ──────────────────────────

const SETTINGS = /(%% kanban:settings\r?\n```\r?\n)([\s\S]*?)(\r?\n```\r?\n%%)/

/** Ajustes JSON del tablero (los del plugin y los propios de Onyx). */
export function kanbanSettings(board: KanbanBoard): Record<string, unknown> {
  const m = SETTINGS.exec(board.post)
  if (!m) return {}
  try {
    const v = JSON.parse(m[2])
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** Cambia claves de los ajustes (null borra); el resto del archivo no se toca. */
export function withKanbanSettings(board: KanbanBoard, patch: Record<string, unknown>): KanbanBoard {
  const next = { ...kanbanSettings(board) }
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === undefined) delete next[k]
    else next[k] = v
  }
  const json = JSON.stringify(next)
  const nl = board.nl
  const post = SETTINGS.test(board.post)
    ? board.post.replace(SETTINGS, (_, a: string, _b: string, c: string) => `${a}${json}${c}`)
    : `${board.post}${board.post && !board.post.endsWith(nl) ? nl : ''}${nl}%% kanban:settings${nl}\`\`\`${nl}${json}${nl}\`\`\`${nl}%%`
  return { ...board, post }
}

/** Posición y ancho de una columna en el lienzo de Onyx. */
export interface LaneBox {
  x: number
  y: number
  w: number
}

/** Clave de cada columna en la disposición: su título (y `#2`… si se repite). */
export function laneKeys(board: KanbanBoard): string[] {
  const seen = new Map<string, number>()
  return board.lanes.map((l) => {
    const n = (seen.get(l.title) ?? 0) + 1
    seen.set(l.title, n)
    return n === 1 ? l.title : `${l.title}#${n}`
  })
}

/** Disposición guardada (`onyx-layout`): columna → caja. */
export function kanbanLayout(board: KanbanBoard): Record<string, LaneBox> {
  const raw = kanbanSettings(board)['onyx-layout']
  if (!raw || typeof raw !== 'object') return {}
  const out: Record<string, LaneBox> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const b = v as Partial<LaneBox>
    if (typeof b?.x === 'number' && typeof b.y === 'number') out[k] = { x: b.x, y: b.y, w: typeof b.w === 'number' ? b.w : 280 }
  }
  return out
}
