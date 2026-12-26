import { reducedMotion } from '../appearance'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Minus, Plus, RotateCcw, SlidersHorizontal, X } from 'lucide-react'
import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force'
import type { I18nKey, Lang } from '@onyx/i18n'
import { logInfo } from '../api'
import { loadVaultData } from '../queryData'
import { buildGraph, type GraphNode } from '../graph'
import { useOutsideClose } from './popover'
import { ColorWheel } from './ColorWheel'
import type { FromWorker, ToWorker } from '../graphWorker'

/** A partir de cuántos puntos la simulación va en un worker (la interfaz no se congela). */
const WORKER_FROM = 1500

/** Lo que el grafo usa de la simulación: la de d3 o su doble en un worker. */
interface SimLike {
  alphaTarget(t: number): SimLike
  alpha(): number
  alpha(a: number): SimLike
  restart(): SimLike
  stop(): void
}

type Node = GraphNode & SimulationNodeDatum
/** Sitio de una etiqueta junto a su punto y su estado (se desliza y aparece poco a poco). */
interface Label {
  spot: number
  dx: number
  dy: number
  a: number
  seen: boolean
  /** Fotogramas seguidos sin caber donde está */
  miss: number
  /** Otro sitio donde cabe y cuántos fotogramas lleva cabiendo ahí */
  pend: number
  pendN: number
}
type Link = SimulationLinkDatum<Node>

interface Props {
  seq: number
  lang: Lang
  /** Nota abierta: centro del grafo local */
  current: string | null
  onOpen: (path: string) => void
  onOpenTag: (tag: string) => void
  exclude: (path: string) => boolean
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/**
 * Colores de los parientes del punto señalado, por generación: `up[0]` sus
 * padres, `up[1]` los padres de sus padres…; `down[0]` sus hijas, `down[1]`
 * sus nietas… Se pueden añadir generaciones hacia arriba o hacia abajo.
 */
export interface Generations {
  up: string[]
  down: string[]
}

interface Settings {
  local: boolean
  depth: number
  tags: boolean
  attachments: boolean
  orphans: boolean
  missing: boolean
  subpages: boolean
  gens: Generations
}

/** Paleta por defecto: tonos bien separados entre sí y del morado del punto señalado. */
export const DEFAULT_GENS: Generations = { up: ['#f5a524'], down: ['#2ec4a0', '#4ea8f6'] }
/** Colores para las generaciones que se van añadiendo */
const MORE_UP = ['#ef6f4c', '#e0529c', '#d4a72c', '#b5651d']
const MORE_DOWN = ['#9b8cff', '#7fcf5f', '#e8c547', '#f08fc0']
const MAX_GENS = 5

const DEFAULTS: Settings = {
  local: false,
  depth: 1,
  tags: false,
  attachments: false,
  orphans: true,
  missing: false,
  subpages: true,
  gens: DEFAULT_GENS,
}

function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem('onyx.graph') ?? '{}') as Partial<Settings> & {
      colors?: { parents?: string | null; children?: string | null; grand?: string | null }
    }
    // los colores de antes (padres, hijas, nietas) pasan a generaciones
    const old = saved.colors
    const gens = saved.gens ?? {
      up: [old?.parents || DEFAULT_GENS.up[0]],
      down: [old?.children || DEFAULT_GENS.down[0], old?.grand || DEFAULT_GENS.down[1]],
    }
    const { colors: _old, ...rest } = saved
    return { ...DEFAULTS, ...rest, gens: { up: gens.up.slice(0, MAX_GENS), down: gens.down.slice(0, MAX_GENS) } }
  } catch {
    return DEFAULTS
  }
}

/** Nombre de una generación: -1 padres, -2 abuelos…; 1 hijas, 2 nietas… */
function genLabel(level: number, tr: (key: I18nKey, vars?: Record<string, string | number>) => string): string {
  const named: Record<number, I18nKey> = {
    [-3]: 'graph.greatGrandparents',
    [-2]: 'graph.grandparents',
    [-1]: 'graph.parents',
    1: 'graph.children',
    2: 'graph.grand',
    3: 'graph.greatGrandchildren',
  }
  const key = named[level]
  if (key) return tr(key)
  return tr(level < 0 ? 'graph.levelUp' : 'graph.levelDown', { n: Math.abs(level) })
}

const radius = (n: Node) => 3 + Math.sqrt(n.degree) * 1.6

/**
 * Posiciones de cada punto entre reconstrucciones del grafo (y al volver a
 * la vista): al guardar una nota o refrescar el proyecto el dibujo no se
 * desordena ni vuelve a «explotar».
 */
const positions = new Map<string, { x: number; y: number }>()

/** Colores de los tokens del tema (se releen al cambiar de tema). */
function palette() {
  const css = getComputedStyle(document.documentElement)
  const v = (name: string) => css.getPropertyValue(name).trim()
  return {
    node: v('--onyx-text-dim') || '#999',
    text: v('--onyx-text') || '#ddd',
    edge: v('--onyx-border') || '#444',
    accent: v('--onyx-accent') || '#8b7cf6',
    tag: v('--onyx-green') || '#46a758',
    blue: v('--onyx-blue') || '#4c8bf5',
    file: v('--onyx-orange') || '#f5a623',
    bg: v('--onyx-bg') || '#111',
    font: v('--onyx-font-ui') || 'system-ui, sans-serif',
  }
}

/**
 * Grafo de notas como el de Obsidian: puntos = notas (más grandes cuanto más
 * conectadas), líneas = enlaces. Rueda para acercar, arrastrar el fondo para
 * moverse, arrastrar un punto para recolocarlo, clic para abrir.
 */
export function GraphView({ seq, lang, current, onOpen, onOpenTag, exclude, tr }: Props) {
  const [settings, setSettings] = useState<Settings>(loadSettings)
  const [records, setRecords] = useState<Awaited<ReturnType<typeof loadVaultData>>['records'] | null>(null)
  const [filter, setFilter] = useState('')
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    try {
      localStorage.setItem('onyx.graph', JSON.stringify(settings))
    } catch {
      /* sin almacenamiento: solo esta sesión */
    }
  }, [settings])

  useEffect(() => {
    let alive = true
    loadVaultData(seq)
      .then((d) => alive && setRecords(d.records))
      .catch(() => alive && setRecords([]))
    return () => {
      alive = false
    }
  }, [seq, lang])

  const local = settings.local && current ? { path: current, depth: settings.depth } : undefined
  const graph = useMemo(
    () =>
      records
        ? buildGraph(records, {
            tags: settings.tags,
            attachments: settings.attachments,
            orphans: settings.orphans,
            missing: settings.missing,
            subpages: settings.subpages,
            local,
            exclude,
          })
        : null,
    // `local` se recrea en cada render: se compara por sus valores
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [records, settings.tags, settings.attachments, settings.orphans, settings.missing, settings.subpages, local?.path, local?.depth, exclude],
  )

  // si los puntos y las líneas son los mismos, no se rehace la simulación
  const stable = useRef<{ sig: string; graph: typeof graph }>({ sig: '', graph: null })
  const sig = graph ? `${graph.nodes.map((n) => `${n.id}:${n.kind}`).join('|')}#${graph.links.map((l) => `${l.source}>${l.target}${l.both ? '=' : ''}`).join('|')}` : ''
  if (sig !== stable.current.sig) stable.current = { sig, graph }
  const shown = stable.current.graph

  // estado mutable de la vista (no provoca renders)
  const view = useRef({ x: 0, y: 0, k: 1, hover: null as Node | null, filter: '', current: null as string | null })
  view.current.filter = filter.trim().toLowerCase()
  view.current.current = current
  const drawRef = useRef<() => void>(() => {})
  const trRef = useRef(tr)
  trRef.current = tr
  const gensRef = useRef(settings.gens)
  gensRef.current = settings.gens
  // los clics usan siempre las acciones actuales sin rehacer la simulación
  const actions = useRef({ onOpen, onOpenTag })
  actions.current = { onOpen, onOpenTag }

  useEffect(() => {
    const canvas = canvasRef.current
    const wrap = wrapRef.current
    if (!canvas || !wrap || !shown) return
    const graph = shown
    const ctx = canvas.getContext('2d')!
    // los puntos conocidos vuelven a su sitio; los nuevos, cerca del centro
    const nodes: Node[] = graph.nodes.map((n) => ({ ...n, ...positions.get(n.id) }))
    const known = nodes.filter((n) => positions.has(n.id)).length
    const byId = new Map(nodes.map((n) => [n.id, n]))
    const links: Link[] = graph.links.map((l) => ({ source: byId.get(l.source)!, target: byId.get(l.target)! }))
    const neighbors = new Map<string, Set<string>>()
    /** Quién apunta a cada nodo (sus «padres»: lo enlazan o lo tienen de subpágina) */
    const incoming = new Map<string, Set<string>>()
    const outgoing = new Map<string, Set<string>>()
    const addTo = (m: Map<string, Set<string>>, k: string, v: string) => {
      if (!m.has(k)) m.set(k, new Set())
      m.get(k)!.add(v)
    }
    for (const l of graph.links) {
      addTo(neighbors, l.source, l.target)
      addTo(neighbors, l.target, l.source)
      addTo(outgoing, l.source, l.target)
      addTo(incoming, l.target, l.source)
      if (l.both) {
        addTo(outgoing, l.target, l.source)
        addTo(incoming, l.source, l.target)
      }
    }
    let colors = palette()
    let width = 0
    let height = 0
    const v = view.current
    if (!known) {
      v.x = 0
      v.y = 0
      v.k = nodes.length < 20 ? 1.6 : nodes.length > 300 ? 0.6 : 1
    }
    /**
     * Resaltado del punto señalado con transición: `t` va de 0 a 1 al entrar
     * y vuelve a 0 al salir (el punto se queda en `focus` hasta apagarse).
     */
    const hl = { focus: null as Node | null, t: 0, target: 0 }
    /**
     * Sitio de cada etiqueta respecto a su punto: se conserva mientras quepa
     * (no salta de un lado a otro al mover el grafo) y, si cambia, se desliza.
     */
    const labels = new Map<string, Label>()
    /** Generación de cada pariente del punto señalado (se calcula una vez por punto) */
    const levelCache = { key: '', map: new Map<string, number>() }
    const levelsOf = (focus: Node): Map<string, number> => {
      const gens = gensRef.current
      const key = `${focus.id}|${gens.up.length}|${gens.down.length}`
      if (levelCache.key === key) return levelCache.map
      const map = new Map<string, number>([[focus.id, 0]])
      let ups = [focus.id]
      let downs = [focus.id]
      // por distancias: a la misma, un padre manda sobre una hija
      for (let d = 1; d <= Math.max(gens.up.length, gens.down.length); d++) {
        if (d <= gens.up.length) {
          const next: string[] = []
          for (const id of ups) for (const p of incoming.get(id) ?? []) if (!map.has(p)) map.set(p, -d), next.push(p)
          ups = next
        }
        if (d <= gens.down.length) {
          const next: string[] = []
          for (const id of downs) for (const c of outgoing.get(id) ?? []) if (!map.has(c)) map.set(c, d), next.push(c)
          downs = next
        }
      }
      levelCache.key = key
      levelCache.map = map
      return map
    }
    let frame = 0
    /** Un dibujo más en el siguiente fotograma (transiciones en curso). */
    const again = () => {
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0
        draw()
      })
    }

    /**
     * Medida del rendimiento (va al registro solo si hubo tirones): cuánto
     * tarda cada dibujo y cada fotograma mientras la simulación se mueve.
     * Sirve para encontrar lo que traba el grafo en el equipo de cada uno.
     */
    const perf = { opened: performance.now(), first: 0, draws: 0, drawMs: 0, drawMax: 0, frames: 0, slow: 0, worst: 0, lastTick: 0, logged: false }
    /**
     * Con miles de notas, un dibujo tarda cientos de ms: dibujando en cada paso
     * de la simulación la ventana se quedaba a 2-6 fotogramas por segundo unos
     * 10 s. Si el último dibujo fue lento, los pasos siguientes esperan otro
     * tanto (la mitad del tiempo queda libre) y se dibuja el más reciente.
     */
    let busyUntil = 0
    let catchUp = 0
    const draw = () => {
      window.clearTimeout(catchUp)
      catchUp = 0
      const t0 = performance.now()
      paintFrame()
      const ms = performance.now() - t0
      busyUntil = ms > 32 ? performance.now() + ms : 0
      perf.draws++
      perf.drawMs += ms
      perf.drawMax = Math.max(perf.drawMax, ms)
      if (!perf.first) perf.first = performance.now() - perf.opened
    }
    const reportPerf = () => {
      if (perf.logged || perf.frames < 10) return
      perf.logged = true
      if (perf.slow < 5 && perf.first < 400) return
      const avg = perf.drawMs / Math.max(1, perf.draws)
      logInfo(
        `grafo lento: ${perf.slow} de ${perf.frames} fotogramas > 50 ms (peor ${Math.round(perf.worst)} ms); ` +
          `dibujo medio ${avg.toFixed(1)} ms, máx ${Math.round(perf.drawMax)} ms; primer dibujo a ${Math.round(perf.first)} ms; ` +
          `${nodes.length} puntos, ${links.length} líneas, lienzo ${canvas.width}x${canvas.height} (dpr ${window.devicePixelRatio})`,
      )
    }
    const paintFrame = () => {
      const dpr = window.devicePixelRatio || 1
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, width, height)
      let moving = false
      // la transición del resaltado avanza con cada dibujo
      if (hl.t !== hl.target) {
        hl.t = hl.target > hl.t ? Math.min(hl.target, hl.t + 0.16) : Math.max(hl.target, hl.t - 0.12)
        if (hl.t === 0) hl.focus = null
        moving = true
      }
      const ease = hl.t * hl.t * (3 - 2 * hl.t)
      const focus = hl.focus
      const gens = gensRef.current
      const levels = focus ? levelsOf(focus) : null
      const levelOf = (n: Node): number | null => {
        const l = levels?.get(n.id)
        return l === undefined || l === 0 ? null : l
      }
      const colorOf = (level: number) => (level < 0 ? gens.up[-level - 1] : gens.down[level - 1]) ?? colors.node
      const roleOf = (n: Node) => (!focus || n === focus ? null : levelOf(n))
      const roleColor = (n: Node) => {
        const l = roleOf(n)
        return l === null ? null : colorOf(l)
      }
      const lit = (n: Node) => !focus || n === focus || roleOf(n) !== null
      const match = (n: Node) => !!v.filter && n.label.toLowerCase().includes(v.filter)
      /** Opacidad según el resaltado: lo que no tiene que ver se apaga poco a poco. */
      const dim = (n: Node, off: number) => (lit(n) || match(n) ? 1 : 1 - ease * (1 - off))
      // en vaults pequeños se leen todos los nombres
      const labelAll = nodes.length <= 60 && v.k > 0.7

      ctx.save()
      ctx.translate(width / 2 + v.x, height / 2 + v.y)
      ctx.scale(v.k, v.k)
      ctx.lineWidth = 1 / v.k
      for (const l of links) {
        const s = l.source as Node
        const t = l.target as Node
        // la línea entre dos generaciones seguidas toma el color de la más lejana
        const ls = levels?.get(s.id)
        const lt = levels?.get(t.id)
        const chain = ls !== undefined && lt !== undefined && Math.abs(ls - lt) === 1
        const far = chain ? (Math.abs(ls!) > Math.abs(lt!) ? ls! : lt!) : 0
        const near = chain && Math.abs(far) === 1
        ctx.strokeStyle = chain ? colorOf(far) : colors.node
        ctx.globalAlpha = near ? 0.35 + 0.55 * ease : chain ? 0.3 + 0.4 * ease : 0.35 - 0.27 * ease
        ctx.beginPath()
        ctx.moveTo(s.x!, s.y!)
        ctx.lineTo(t.x!, t.y!)
        ctx.stroke()
      }
      for (const n of nodes) {
        // el señalado crece un poco
        const r = radius(n) * (n === focus ? 1 + 0.25 * ease : 1)
        ctx.globalAlpha = dim(n, 0.2)
        ctx.fillStyle =
          n === focus || n.id === v.current || match(n)
            ? colors.accent
            : (roleColor(n) ?? (n.kind === 'tag' ? colors.tag : n.kind === 'file' ? colors.file : colors.node))
        ctx.beginPath()
        ctx.arc(n.x!, n.y!, n.kind === 'missing' ? r * 0.8 : r, 0, Math.PI * 2)
        if (n.kind === 'missing') {
          ctx.strokeStyle = colors.node
          ctx.stroke()
        } else {
          ctx.fill()
        }
        if (n === focus) {
          // anillo: se ve cuál es el señalado aunque haya otros resaltados
          ctx.lineWidth = 2 / v.k
          ctx.strokeStyle = colors.accent
          ctx.globalAlpha = 0.45 * ease
          ctx.beginPath()
          ctx.arc(n.x!, n.y!, r + (2 + 3 * ease) / v.k, 0, Math.PI * 2)
          ctx.stroke()
          ctx.lineWidth = 1 / v.k
        }
      }
      ctx.restore()

      // etiquetas, en pantalla (siempre del mismo tamaño): primero las más
      // importantes, nunca encima de otra ni de otro punto; la del señalado va
      // encima de él (debajo quedaba tapada por el ratón), más grande y con fondo
      const cx = width / 2 + v.x
      const cy = height / 2 + v.y
      type Box = { x0: number; y0: number; x1: number; y1: number; owner?: string }
      // lo ocupado, en una rejilla de casillas de 64 px: con miles de puntos,
      // comparar cada etiqueta con todo lo colocado era lo más caro del dibujo
      const placed = new Map<number, Box[]>()
      const cellsOf = (b: Box, each: (key: number) => void) => {
        for (let gx = Math.floor(b.x0 / 64); gx <= Math.floor(b.x1 / 64); gx++)
          for (let gy = Math.floor(b.y0 / 64); gy <= Math.floor(b.y1 / 64); gy++) each((gx + 4096) * 8192 + gy + 4096)
      }
      const place = (b: Box) =>
        cellsOf(b, (key) => {
          const cell = placed.get(key)
          if (cell) cell.push(b)
          else placed.set(key, [b])
        })
      const overlaps = (b: Box, id: string) => {
        let hit = false
        cellsOf(b, (key) => {
          if (!hit) hit = !!placed.get(key)?.some((o) => o.owner !== id && b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0)
        })
        return hit
      }
      // los puntos también ocupan sitio
      for (const n of nodes) {
        const sx = cx + n.x! * v.k
        const sy = cy + n.y! * v.k
        if (sx < -40 || sy < -40 || sx > width + 40 || sy > height + 40) continue
        const r = radius(n) * v.k + 1
        place({ x0: sx - r, y0: sy - r, x1: sx + r, y1: sy + r, owner: n.id })
      }
      const fits = (b: Box, id: string) =>
        b.x0 > 2 && b.x1 < width - 2 && !overlaps(b, id)
      const rank = (n: Node) => {
        if (n === focus) return 0
        if (n.id === v.current) return 1
        if (match(n)) return 2
        const l = roleOf(n)
        return l !== null ? 2 + Math.abs(l) + (l > 0 ? 0.5 : 0) : 10 - Math.min(4, n.degree / 4)
      }
      const wanted = nodes
        .filter((n) => n === focus || roleOf(n) || match(n) || n.id === v.current || labelAll || v.k > 1.4 || n.degree > 8 / v.k)
        .sort((a, b) => rank(a) - rank(b))
      for (const st of labels.values()) st.seen = false
      ctx.textAlign = 'center'
      ctx.textBaseline = 'top'
      ctx.lineJoin = 'round'
      const paint = (n: Node, st: { dx: number; dy: number; a: number }, size: number, weight: number, isFocus: boolean) => {
        const sx = cx + n.x! * v.k + st.dx
        const sy = cy + n.y! * v.k + st.dy
        ctx.font = `${weight} ${size}px ${colors.font}`
        const alpha = st.a * (lit(n) || match(n) ? 1 : 1 - ease * 0.75)
        if (isFocus) {
          const w = ctx.measureText(n.label).width
          ctx.fillStyle = colors.bg
          ctx.globalAlpha = 0.92 * alpha
          ctx.beginPath()
          if (ctx.roundRect) ctx.roundRect(sx - w / 2 - 8, sy - 3, w + 16, size + 8, 6)
          else ctx.rect(sx - w / 2 - 8, sy - 3, w + 16, size + 8)
          ctx.fill()
        } else {
          // contorno del color del fondo: se lee encima de líneas y puntos
          ctx.globalAlpha = alpha * 0.85
          ctx.strokeStyle = colors.bg
          ctx.lineWidth = 3
          ctx.strokeText(n.label, sx, sy + 1)
        }
        ctx.globalAlpha = alpha
        ctx.fillStyle = isFocus ? colors.text : (roleColor(n) ?? colors.text)
        ctx.fillText(n.label, sx, sy + 1)
      }
      for (const n of wanted) {
        const sx = cx + n.x! * v.k
        const sy = cy + n.y! * v.k
        if (sx < -200 || sy < -60 || sx > width + 200 || sy > height + 60) continue
        const r = radius(n) * v.k * (n === focus ? 1 + 0.25 * ease : 1)
        const isFocus = n === focus
        const size = isFocus ? 14 : 12
        const weight = isFocus ? 650 : roleOf(n) ? 550 : 400
        ctx.font = `${weight} ${size}px ${colors.font}`
        const w = ctx.measureText(n.label).width
        // debajo del punto; si choca, encima o a un lado (desplazamientos desde el punto)
        const spots: [number, number][] = isFocus
          ? [[0, -r - 8 - size - 6]]
          : [
              [0, r + 3],
              [0, -r - 3 - size],
              [r + 6 + w / 2, -size / 2],
              [-r - 6 - w / 2, -size / 2],
            ]
        const boxOf = ([dx, dy]: [number, number]): Box => ({ x0: sx + dx - w / 2 - 3, y0: sy + dy - 1, x1: sx + dx + w / 2 + 3, y1: sy + dy + size + 3 })
        // el sitio actual tolera roces: así no tiembla con cada paso de la simulación
        const shrink = (b: Box, by: number): Box => ({ x0: b.x0 + by, y0: b.y0 + by, x1: b.x1 - by, y1: b.y1 - by })
        const fitsAt = (i: number, tolerant: boolean) => fits(tolerant ? shrink(boxOf(spots[i]), 6) : boxOf(spots[i]), n.id)
        let st = labels.get(n.id)
        let pickSpot: number | undefined
        if (isFocus) pickSpot = 0
        else if (st && st.a > 0.05 && st.spot < spots.length) {
          // ya se ve: se queda donde está mientras quepa; para cambiar de sitio
          // (o desaparecer) tiene que dejar de caber varios fotogramas seguidos
          if (fitsAt(st.spot, true)) {
            pickSpot = st.spot
            st.miss = 0
            st.pend = -1
          } else {
            const alt = [...spots.keys()].find((i) => i !== st!.spot && fitsAt(i, false))
            st.miss++
            if (alt !== undefined) {
              st.pendN = alt === st.pend ? st.pendN + 1 : 1
              st.pend = alt
              pickSpot = st.pendN >= 8 ? alt : st.spot
            } else pickSpot = st.miss < 24 ? st.spot : undefined
          }
        } else pickSpot = [...spots.keys()].find((i) => fitsAt(i, false))
        if (pickSpot === undefined) continue
        const [tx, ty] = spots[pickSpot]
        place(boxOf(spots[pickSpot]))
        if (!st) {
          st = { spot: pickSpot, dx: tx, dy: ty, a: 0, seen: true, miss: 0, pend: -1, pendN: 0 }
          labels.set(n.id, st)
        }
        st.seen = true
        if (st.spot !== pickSpot) {
          st.spot = pickSpot
          st.miss = 0
          st.pend = -1
        }
        // se desliza hasta su sitio (suave) y aparece poco a poco
        st.dx += (tx - st.dx) * 0.16
        st.dy += (ty - st.dy) * 0.16
        if (Math.abs(tx - st.dx) < 0.3 && Math.abs(ty - st.dy) < 0.3) {
          st.dx = tx
          st.dy = ty
        } else moving = true
        if (st.a < 1) {
          st.a = Math.min(1, st.a + 0.12)
          moving = true
        }
        paint(n, st, size, weight, isFocus)
      }
      // las que ya no caben se desvanecen donde estaban
      for (const [id, st] of labels) {
        if (st.seen) continue
        st.a -= 0.1
        const n = byId.get(id)
        if (st.a <= 0 || !n) {
          labels.delete(id)
          continue
        }
        moving = true
        paint(n, st, 12, roleOf(n) ? 550 : 400, false)
      }
      // leyenda mientras se señala un punto con parientes: una entrada por generación
      if (focus && levels && levels.size > 1) {
        const counts = new Map<number, number>()
        for (const l of levels.values()) if (l !== 0) counts.set(l, (counts.get(l) ?? 0) + 1)
        ctx.globalAlpha = ease
        ctx.font = `12px ${colors.font}`
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        let x = 14
        const y = height - 16
        for (const level of [...counts.keys()].sort((a, b) => a - b)) {
          ctx.fillStyle = colorOf(level)
          ctx.beginPath()
          ctx.arc(x + 4, y, 4, 0, Math.PI * 2)
          ctx.fill()
          ctx.fillStyle = colors.text
          const text = `${genLabel(level, trRef.current)} (${counts.get(level)})`
          ctx.fillText(text, x + 13, y)
          x += 13 + ctx.measureText(text).width + 16
        }
      }
      ctx.globalAlpha = 1
      if (moving) again()
    }
    drawRef.current = draw

    const resize = () => {
      const dpr = window.devicePixelRatio || 1
      width = wrap.clientWidth
      height = wrap.clientHeight
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      draw()
    }
    const ro = new ResizeObserver(resize)
    ro.observe(wrap)
    resize()

    const onTick = () => {
      const now = performance.now()
      if (perf.lastTick) {
        const gap = now - perf.lastTick
        perf.frames++
        if (gap > 50) perf.slow++
        perf.worst = Math.max(perf.worst, gap)
      }
      perf.lastTick = now
      for (const n of nodes) positions.set(n.id, { x: n.x!, y: n.y! })
      // un solo dibujo por fotograma (el de una animación pendiente sobra)
      if (frame) {
        cancelAnimationFrame(frame)
        frame = 0
      }
      const wait = busyUntil - performance.now()
      if (wait <= 0) draw()
      else if (!catchUp) catchUp = window.setTimeout(draw, wait)
    }
    const onEnd = () => {
      perf.lastTick = 0
      reportPerf()
    }
    const startAlpha = known >= nodes.length * 0.8 ? 0.08 : 1
    const indexOf = new Map(nodes.map((n, i) => [n, i]))
    /** Fija o suelta un punto (en el worker hay que decírselo; en d3 basta con fx/fy). */
    let pin: (n: Node) => void = () => {}
    let unpin: (n: Node) => void = () => {}
    let sim: SimLike
    let worker: Worker | null = null
    if (nodes.length >= WORKER_FROM) {
      const w = new Worker(new URL('../graphWorker.ts', import.meta.url), { type: 'module' })
      worker = w
      const say = (m: ToWorker) => w.postMessage(m)
      let alpha = startAlpha
      let target = 0
      let latest: Float32Array | null = null
      let pending = 0
      w.onmessage = (e: MessageEvent<FromWorker>) => {
        if (e.data.type === 'end') return onEnd()
        alpha = e.data.alpha
        latest = e.data.pos
        // solo se dibuja la última posición: si el worker va más rápido que el dibujo, no se acumulan
        if (pending) return
        pending = requestAnimationFrame(() => {
          pending = 0
          const pos = latest!
          for (let i = 0; i < nodes.length; i++) {
            nodes[i].x = pos[i * 2]
            nodes[i].y = pos[i * 2 + 1]
          }
          onTick()
        })
      }
      const pos = new Float32Array(nodes.length * 2)
      const radii = new Float32Array(nodes.length)
      nodes.forEach((n, i) => {
        pos[i * 2] = n.x ?? NaN
        pos[i * 2 + 1] = n.y ?? NaN
        radii[i] = radius(n)
      })
      const pairs = new Uint32Array(links.length * 2)
      links.forEach((l, i) => {
        pairs[i * 2] = indexOf.get(l.source as Node)!
        pairs[i * 2 + 1] = indexOf.get(l.target as Node)!
      })
      say({ type: 'init', pos, radius: radii, links: pairs, alpha: startAlpha })
      pin = (n) => say({ type: 'fix', i: indexOf.get(n)!, x: n.fx!, y: n.fy! })
      unpin = (n) => say({ type: 'free', i: indexOf.get(n)!, vx: n.vx ?? 0, vy: n.vy ?? 0 })
      const proxy: SimLike = {
        alphaTarget: (t: number) => {
          target = t
          return proxy
        },
        alpha: ((a?: number) => {
          if (a === undefined) return alpha
          alpha = a
          return proxy
        }) as SimLike['alpha'],
        restart: () => {
          say({ type: 'heat', target, alpha })
          return proxy
        },
        stop: () => {
          cancelAnimationFrame(pending)
          say({ type: 'stop' })
        },
      }
      sim = proxy
    } else {
      sim = forceSimulation(nodes)
        .force('link', forceLink<Node, Link>(links).distance(55).strength(0.4))
        .force('charge', forceManyBody().strength(-140).distanceMax(500))
        // (sin forceCenter: al arrastrar una nota, todo el grafo se desplazaba
        // en sentido contrario, como si la cámara la persiguiera)
        // atracción suave al centro: las notas sueltas no se alejan sin fin
        .force('x', forceX(0).strength(0.07))
        .force('y', forceY(0).strength(0.07))
        .force('collide', forceCollide<Node>((n) => radius(n) + 3).strength(0.8))
        // menos rozamiento: los enlaces actúan como muelles y las notas rebotan
        .velocityDecay(0.26)
        .on('end', onEnd)
        // si casi todo ya estaba colocado, solo se ajusta un poco (sin saltos)
        .alpha(startAlpha)
        .on('tick', onTick) as unknown as SimLike
    }

    // la primera vez, los primeros pasos se calculan antes de mostrarlo: aparece
    // casi colocado en lugar de pasar segundos moviéndose (que es cuando más se
    // nota un equipo lento). Con «Reducir animaciones», casi entero.
    if (known < nodes.length * 0.8) {
      const n = nodes.length
      const warm = n > 1500 ? 0 : reducedMotion() ? 260 : n <= 400 ? 140 : 0
      if (warm && !worker) {
        ;(sim as unknown as Simulation<Node, Link>).tick(warm)
        for (const node of nodes) positions.set(node.id, { x: node.x!, y: node.y! })
        draw()
      }
    }

    // ── interacción ──
    const toWorld = (e: { clientX: number; clientY: number }) => {
      const rect = canvas.getBoundingClientRect()
      return {
        x: (e.clientX - rect.left - width / 2 - v.x) / v.k,
        y: (e.clientY - rect.top - height / 2 - v.y) / v.k,
      }
    }
    const pick = (e: { clientX: number; clientY: number }): Node | null => {
      const p = toWorld(e)
      let best: Node | null = null
      let bestD = Infinity
      for (const n of nodes) {
        const d = Math.hypot(n.x! - p.x, n.y! - p.y)
        // zona generosa alrededor de cada punto (con el cursor de mano cuesta apuntar)
        if (d < Math.max(radius(n) + 9 / v.k, 14 / v.k) && d < bestD) {
          best = n
          bestD = d
        }
      }
      return best
    }
    let drag: { node: Node | null; startX: number; startY: number; ox: number; oy: number; moved: boolean } | null = null
    /** Últimas posiciones del puntero: la velocidad al soltar (inercia). */
    let trail: { x: number; y: number; t: number }[] = []
    let glide = 0
    const stopGlide = () => cancelAnimationFrame(glide)
    const down = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId)
      stopGlide()
      const node = pick(e)
      drag = { node, startX: e.clientX, startY: e.clientY, ox: v.x, oy: v.y, moved: false }
      trail = [{ x: e.clientX, y: e.clientY, t: performance.now() }]
      if (node) {
        node.fx = node.x
        node.fy = node.y
        pin(node)
        sim.alphaTarget(0.18).restart()
      }
    }
    const move = (e: PointerEvent) => {
      if (!drag) {
        const n = pick(e)
        if (n !== v.hover) {
          v.hover = n
          canvas.style.cursor = n ? 'pointer' : 'grab'
          if (n) {
            // de un punto a otro: el resaltado cambia sin apagarse del todo
            if (hl.focus && hl.focus !== n) hl.t = Math.min(hl.t, 0.5)
            hl.focus = n
          }
          hl.target = n ? 1 : 0
          draw()
        }
        return
      }
      if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 3) drag.moved = true
      trail.push({ x: e.clientX, y: e.clientY, t: performance.now() })
      if (trail.length > 6) trail.shift()
      if (drag.node) {
        const p = toWorld(e)
        drag.node.fx = p.x
        drag.node.fy = p.y
        pin(drag.node)
      } else {
        v.x = drag.ox + e.clientX - drag.startX
        v.y = drag.oy + e.clientY - drag.startY
        draw()
      }
    }
    const up = () => {
      if (!drag) return
      const { node, moved } = drag
      drag = null
      // velocidad del puntero en los últimos milisegundos (px/ms)
      const a = trail[0]
      const b = trail[trail.length - 1]
      const dt = b && a ? Math.max(1, b.t - a.t) : 1
      const vx = b && a && b.t - a.t < 160 ? (b.x - a.x) / dt : 0
      const vy = b && a && b.t - a.t < 160 ? (b.y - a.y) / dt : 0
      if (node) {
        node.fx = null
        node.fy = null
        // se suelta con impulso: sale lanzada y los enlaces la devuelven
        // (sin impulso con las animaciones al mínimo)
        const fling = reducedMotion() ? 0 : 16
        node.vx = (vx * fling) / v.k
        node.vy = (vy * fling) / v.k
        unpin(node)
        sim.alphaTarget(0).alpha(Math.max(sim.alpha(), 0.35)).restart()
        if (!moved) {
          if (node.kind === 'note') actions.current.onOpen(node.id)
          else if (node.kind === 'tag') actions.current.onOpenTag(node.label.slice(1))
        }
      } else if (moved && (vx || vy) && !reducedMotion()) {
        // arrastre del lienzo: sigue deslizándose y frena poco a poco
        let sx = vx * 16
        let sy = vy * 16
        const step = () => {
          sx *= 0.9
          sy *= 0.9
          v.x += sx
          v.y += sy
          draw()
          if (Math.hypot(sx, sy) > 0.3) glide = requestAnimationFrame(step)
        }
        glide = requestAnimationFrame(step)
      }
    }
    // zoom suave: la rueda fija un objetivo y la vista se acerca a él
    let zoomTarget = v.k
    let zoomAt = { x: 0, y: 0 }
    let zooming = 0
    const zoomStep = () => {
      const k = v.k + (zoomTarget - v.k) * 0.22
      const done = Math.abs(zoomTarget - k) < 0.002
      const nk = done ? zoomTarget : k
      v.x = zoomAt.x - ((zoomAt.x - v.x) * nk) / v.k
      v.y = zoomAt.y - ((zoomAt.y - v.y) * nk) / v.k
      v.k = nk
      draw()
      zooming = done ? 0 : requestAnimationFrame(zoomStep)
    }
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = canvas.getBoundingClientRect()
      zoomAt = { x: e.clientX - rect.left - width / 2, y: e.clientY - rect.top - height / 2 }
      zoomTarget = Math.min(6, Math.max(0.15, zoomTarget * Math.exp(-e.deltaY * 0.0015)))
      if (!zooming) zooming = requestAnimationFrame(zoomStep)
    }
    const leave = () => {
      v.hover = null
      hl.target = 0
      draw()
    }
    canvas.addEventListener('pointerdown', down)
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerup', up)
    canvas.addEventListener('pointercancel', up)
    canvas.addEventListener('pointerleave', leave)
    canvas.addEventListener('wheel', wheel, { passive: false })
    const themeObs = new MutationObserver(() => {
      colors = palette()
      draw()
    })
    themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] })

    return () => {
      reportPerf()
      sim.stop()
      stopGlide()
      cancelAnimationFrame(frame)
      window.clearTimeout(catchUp)
      cancelAnimationFrame(zooming)
      ro.disconnect()
      themeObs.disconnect()
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerup', up)
      canvas.removeEventListener('pointercancel', up)
      canvas.removeEventListener('pointerleave', leave)
      canvas.removeEventListener('wheel', wheel)
    }
  }, [shown])

  // resaltar al buscar sin rehacer la simulación
  useEffect(() => drawRef.current(), [filter, current, settings.gens])

  const set = (patch: Partial<Settings>) => setSettings((s) => ({ ...s, ...patch }))
  const [options, setOptions] = useState<DOMRect | null>(null)

  return (
    <div className="graph-view">
      <div className="graph-toolbar">
        <div className="graph-modes" role="group">
          <button className={`graph-mode ${!settings.local ? 'is-active' : ''}`} onClick={() => set({ local: false })}>
            {tr('graph.global')}
          </button>
          <button
            className={`graph-mode ${settings.local ? 'is-active' : ''}`}
            disabled={!current}
            title={current ? tr('graph.localDesc') : tr('graph.localHint')}
            onClick={() => set({ local: true })}
          >
            {tr('graph.local')}
          </button>
        </div>
        <input className="graph-search" type="search" value={filter} placeholder={tr('graph.search')} onChange={(e) => setFilter(e.target.value)} />
        <button
          type="button"
          className={`sb-icon-btn graph-options-btn ${options ? 'is-active' : ''}`}
          data-popover-toggle
          title={tr('graph.options')}
          onClick={(e) => setOptions(options ? null : e.currentTarget.getBoundingClientRect())}
        >
          <SlidersHorizontal size={16} />
        </button>
      </div>
      {options ? <GraphOptions anchor={options} settings={settings} set={set} local={!!current} onClose={() => setOptions(null)} tr={tr} /> : null}
      <div className="graph-canvas" ref={wrapRef}>
        <canvas ref={canvasRef} aria-label={tr('graph.title')} />
        {shown && shown.nodes.length === 0 ? <p className="graph-empty">{tr('graph.empty')}</p> : null}
        {shown ? (
          <span className="graph-count">{tr('graph.count', { nodes: shown.nodes.length, links: shown.links.length })}</span>
        ) : null}
      </div>
    </div>
  )
}

/** Qué muestra el grafo: cada opción con su explicación; la profundidad del local, aparte. */
function GraphOptions({
  anchor,
  settings,
  set,
  local,
  onClose,
  tr,
}: {
  anchor: DOMRect
  settings: Settings
  set: (patch: Partial<Settings>) => void
  local: boolean
  onClose: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}) {
  const ref = useOutsideClose<HTMLDivElement>(onClose)
  const [editing, setEditing] = useState<string | null>(null)
  const toggle = (key: 'tags' | 'attachments' | 'orphans' | 'missing' | 'subpages', label: I18nKey, desc: I18nKey) => (
    <label className="graph-toggle">
      <span className="graph-toggle-texts">
        <span className="graph-toggle-label">{tr(label)}</span>
        <span className="graph-toggle-desc">{tr(desc)}</span>
      </span>
      <input type="checkbox" className="switch" checked={settings[key]} onChange={(e) => set({ [key]: e.target.checked })} />
    </label>
  )
  return (
    <div ref={ref} className="context-menu graph-options" style={{ top: anchor.bottom + 6, right: Math.max(8, window.innerWidth - anchor.right) }}>
      <div className="menu-label">{tr('graph.show')}</div>
      {toggle('tags', 'graph.tags', 'graph.tagsDesc')}
      {toggle('attachments', 'graph.attachments', 'graph.attachmentsDesc')}
      {toggle('missing', 'graph.missing', 'graph.missingDesc')}
      {toggle('orphans', 'graph.orphans', 'graph.orphansDesc')}
      {toggle('subpages', 'graph.subpages', 'graph.subpagesDesc')}
      <div className="context-sep" />
      <div className="menu-label">{tr('graph.depth')}</div>
      <div className={`graph-depth ${local && settings.local ? '' : 'is-off'}`}>
        <span className="graph-toggle-desc">{tr('graph.depthDesc')}</span>
        <span className="graph-stepper">
          <button type="button" disabled={settings.depth <= 1} onClick={() => set({ depth: settings.depth - 1 })} aria-label={tr('graph.depthLess')}>
            <Minus size={14} />
          </button>
          <span>{settings.depth}</span>
          <button type="button" disabled={settings.depth >= 4} onClick={() => set({ depth: settings.depth + 1 })} aria-label={tr('graph.depthMore')}>
            <Plus size={14} />
          </button>
        </span>
      </div>
      <div className="context-sep" />
      <div className="menu-label graph-colors-head">
        {tr('graph.colors')}
        <button type="button" className="sb-icon-btn" title={tr('graph.colorsReset')} onClick={() => set({ gens: DEFAULT_GENS })}>
          <RotateCcw size={13} />
        </button>
      </div>
      <span className="graph-toggle-desc graph-colors-desc">{tr('graph.colorsDesc')}</span>
      {(['up', 'down'] as const).map((dir) => {
        const list = settings.gens[dir]
        const setList = (next: string[]) => set({ gens: { ...settings.gens, [dir]: next } })
        return (
          <div key={dir} className="graph-gens">
            <span className="graph-gens-title">{tr(dir === 'up' ? 'graph.up' : 'graph.down')}</span>
            {list.map((color, i) => {
              const level = dir === 'up' ? -(i + 1) : i + 1
              const id = `${dir}${i}`
              return (
                <div key={id} className="graph-color">
                  <div className="graph-color-row">
                    <button
                      type="button"
                      className={`graph-color-swatch ${editing === id ? 'is-active' : ''}`}
                      style={{ background: color }}
                      aria-label={genLabel(level, tr)}
                      onClick={() => setEditing(editing === id ? null : id)}
                    />
                    <span className="graph-toggle-label">{genLabel(level, tr)}</span>
                    {i === list.length - 1 && list.length > 1 ? (
                      <button type="button" className="sb-icon-btn" title={tr('graph.removeGen')} onClick={() => setList(list.slice(0, -1))}>
                        <X size={13} />
                      </button>
                    ) : null}
                  </div>
                  {editing === id ? <ColorWheel value={color} onChange={(hex) => setList(list.map((c, j) => (j === i ? hex : c)))} /> : null}
                </div>
              )
            })}
            {list.length < MAX_GENS ? (
              <button
                type="button"
                className="graph-gen-add"
                onClick={() => {
                  const more = dir === 'up' ? MORE_UP : MORE_DOWN
                  setList([...list, more[(list.length - 1) % more.length]])
                }}
              >
                <Plus size={13} /> {tr('graph.addGen')}
              </button>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
